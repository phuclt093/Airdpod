import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadDb, saveDb, computeStreak, todayKey } from '../src/store.mjs';
import { isValidEvmAddress, isValidSolanaAddress, formatUnits } from '../src/rpc.mjs';
import { listTools, runTool, scaffoldTool } from '../src/runner.mjs';
import { scoreOpportunity } from '../src/auto-discover.mjs';
import { parseFirebaseConfigInput } from '../public/cloud-sync.js';
import { normalizeAndValidatePrivateKey, upsertEnvVars } from '../src/setup-auto.mjs';
import { createAppServer } from '../src/server.mjs';

test('RPC validation and unit formatting', () => {
  assert.equal(isValidEvmAddress('0x000000000000000000000000000000000000dEaD'), true);
  assert.equal(isValidEvmAddress('0x123'), false);
  assert.equal(isValidSolanaAddress('11111111111111111111111111111111'), true);
  assert.equal(isValidSolanaAddress('invalid!@#'), false);
  assert.equal(formatUnits('0xde0b6b3a7640000', 18, 4), '1');
  assert.equal(formatUnits(1500000000n, 9, 4), '1.5');
});

test('Store persistence and streak calculation', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'airdpod-store-'));
  const dbPath = path.join(tmpDir, 'db.json');
  try {
    const db = await loadDb(dbPath);
    assert.ok(db.airdrops.length >= 1);
    const today = todayKey();
    const yest = new Date();
    yest.setDate(yest.getDate() - 1);
    db.completions[today] = { tsk_1: new Date().toISOString() };
    db.completions[todayKey(yest)] = { tsk_1: yest.toISOString() };
    await saveDb(db, dbPath);

    const reloaded = await loadDb(dbPath);
    assert.equal(computeStreak(reloaded.completions), 2);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Tool discovery, scaffold, and execution', async () => {
  const tools = await listTools();
  const ids = tools.map((t) => t.id);
  assert.ok(ids.includes('daily-briefing'));
  assert.ok(ids.includes('evm-testnet-health'));
  assert.ok(ids.includes('defillama-radar'));

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'airdpod-tools-'));
  const dbPath = path.join(tmpDir, 'db.json');
  try {
    const created = await scaffoldTool({ name: 'Test Alert Tool', slug: 'test-alert', kind: 'alert' }, tmpDir);
    assert.equal(created.file, 'test-alert.mjs');
    const customTools = await listTools(tmpDir);
    assert.equal(customTools.length, 1);
    const run = await runTool('test-alert', { sendNotify: false }, { toolsDir: tmpDir, dbPath });
    assert.equal(run.status, 'ok');
    assert.ok(run.logs.length >= 2);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('HTTP server API & static UI end-to-end', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'airdpod-http-'));
  const dbPath = path.join(tmpDir, 'db.json');
  const server = createAppServer({ dbPath });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const htmlRes = await fetch(`${base}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('Airdpod'));

    const stRes = await fetch(`${base}/api/state`);
    assert.equal(stRes.status, 200);
    const st = await stRes.json();
    assert.ok(Array.isArray(st.airdrops));
    assert.ok(st.tools.length >= 3);

    const createRes = await fetch(`${base}/api/airdrops`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Monad Testnet',
        category: 'Testnet',
        chain: 'Monad',
        tasks: [{ title: 'Claim faucet', frequency: 'daily', url: 'https://example.com' }],
      }),
    });
    assert.equal(createRes.status, 201);
    const { item } = await createRes.json();
    assert.equal(item.name, 'Monad Testnet');

    const toggleRes = await fetch(`${base}/api/tasks/toggle`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ taskId: item.tasks[0].id, done: true }),
    });
    assert.equal(toggleRes.status, 200);
    const toggled = await toggleRes.json();
    assert.equal(toggled.done, true);
    assert.equal(toggled.streak, 1);

    const runRes = await fetch(`${base}/api/tools/daily-briefing/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ params: { sendNotify: false } }),
    });
    assert.equal(runRes.status, 200);
    const { run } = await runRes.json();
    assert.equal(run.status, 'ok');

    // Kiểm tra chấm điểm Auto-Discover & API đề xuất viết Tool
    const scored = scoreOpportunity({
      raisedMillions: 25,
      tvl: 20_000_000,
      change7d: 30,
      ageDays: 40,
      chains: ['Base'],
      source: 'protocol+raise',
    });
    assert.equal(scored.tier, 'S');
    assert.ok(scored.score >= 75);

    const propRes = await fetch(`${base}/api/proposals`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        projectName: 'Monad Testnet',
        chain: 'Monad',
        goal: 'Quét On-chain Testnet',
        prompt: 'Viết tool cho Monad Testnet',
      }),
    });
    assert.equal(propRes.status, 201);
    const { proposal } = await propRes.json();
    assert.equal(proposal.projectName, 'Monad Testnet');

    // Kiểm tra parse firebaseConfig JS snippet & API sync/import
    const fb = parseFirebaseConfigInput(`
      const firebaseConfig = {
        apiKey: "AIzaSyTest123",
        authDomain: "airdpod-demo.firebaseapp.com",
        projectId: "airdpod-demo",
        appId: "1:123:web:abc"
      };
    `);
    assert.equal(fb.projectId, 'airdpod-demo');

    const syncRes = await fetch(`${base}/api/sync/import`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        airdrops: [{ id: 'air_sync', name: 'Synced Airdrop', status: 'Đang cày', tasks: [] }],
        toolProposals: [{ id: 'prop_sync', projectName: 'Tydro', status: 'Chờ viết tool' }],
      }),
    });
    assert.equal(syncRes.status, 200);
    const stAfter = await (await fetch(`${base}/api/state`)).json();
    assert.equal(stAfter.airdrops[0].name, 'Synced Airdrop');
    assert.equal(stAfter.toolProposals[0].projectName, 'Tydro');

    // Kiểm tra normalizeAndValidatePrivateKey (chặn seed phrase, tự thêm 0x) & upsertEnvVars
    assert.throws(() => normalizeAndValidatePrivateKey('word1 word2 word3 word4 word5 word6 word7 word8 word9 word10 word11 word12'), /Seed Phrase/);
    const pkOk = normalizeAndValidatePrivateKey('11'.repeat(32));
    assert.equal(pkOk.privateKey, '0x' + '11'.repeat(32));
    assert.ok(/^0x[0-9a-fA-F]{40}$/.test(pkOk.address));
    const envTestPath = path.join(tmpDir, '.env.test');
    await upsertEnvVars({ TESTNET_PRIVATE_KEY: pkOk.privateKey }, envTestPath);
    const envRaw = await fs.readFile(envTestPath, 'utf8');
    assert.ok(envRaw.includes(`TESTNET_PRIVATE_KEY=${pkOk.privateKey}`));

    // 100% Cloud browser setup helpers
    const cloudSetup = await import('../public/cloud-setup.js');
    assert.equal(cloudSetup.parseRepoSlug('https://github.com/phuclt093/Airdpod.git'), 'phuclt093/Airdpod');
    assert.equal(cloudSetup.parseRepoSlug('bad-slug', 'phuclt093/Airdpod'), 'phuclt093/Airdpod');
    assert.equal(cloudSetup.normalizePrivateKey('word1 word2 word3 word4 word5 word6 word7 word8 word9 word10 word11 word12').ok, false);
    assert.equal(cloudSetup.normalizePrivateKey('00'.repeat(32)).ok, false);
    assert.equal(cloudSetup.normalizePrivateKey('ab'.repeat(32)).key, '0x' + 'ab'.repeat(32));
    const b64 = cloudSetup.bytesToBase64(new Uint8Array([1, 2, 3, 4]));
    assert.deepEqual([...cloudSetup.base64ToBytes(b64)], [1, 2, 3, 4]);
    const mockPub = new Uint8Array(32).fill(7);
    const mockEpk = new Uint8Array(32).fill(9);
    const mockEsk = new Uint8Array(32).fill(5);
    const sealedMock = cloudSetup.sealBoxWithPrimitives(mockPub, new Uint8Array([10, 20, 30]), {
      nacl: {
        box: Object.assign(
          (msg, nonce, pk, sk) => {
            assert.equal(nonce.length, 24);
            assert.equal(pk.length, 32);
            assert.equal(sk.length, 32);
            return new Uint8Array(16 + msg.length).fill(42);
          },
          { keyPair: () => ({ publicKey: mockEpk, secretKey: mockEsk }) },
        ),
      },
      blake2b: (input, key, outLen) => {
        assert.equal(input.length, 64);
        assert.equal(key, null);
        assert.equal(outLen, 24);
        return new Uint8Array(24).fill(3);
      },
    });
    assert.equal(sealedMock.length, 32 + 16 + 3);
    assert.equal(mockEsk.every((b) => b === 0), true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
