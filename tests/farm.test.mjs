import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan, selectTestnets, makeRng, ALLOWED_TESTNET_IDS, readFarmOptions, requestCircleDrip } from '../src/cloud-farm.mjs';
import { isStale, programFreshness } from '../src/auto-discover.mjs';
import { parseFaucetKeys, loadFaucetRegistry, autoClaimForChain, faucetsForChain } from '../src/faucets.mjs';
import { loadFreeTestnetsConfig } from '../src/token-watcher.mjs';
import { SEED_AIRDROPS } from '../src/store.mjs';

// RNG có seed để test lặp lại được
function seeded(seed) {
  let a = seed >>> 0; // mulberry32
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const opts = { ...readFarmOptions({}), minActions: 2, maxActions: 4 };

test('Kế hoạch farm: đúng số lượng, đa dạng, unwrap luôn có WETH trước', () => {
  const net = { wethAddress: '0x4200000000000000000000000000000000000006' };
  const kinds = new Set();
  for (let seed = 1; seed <= 400; seed++) {
    const plan = buildPlan(net, { wethBal: 0 }, opts, makeRng(seeded(seed)));
    assert.ok(plan.length >= 2 && plan.length <= 5, `độ dài ${plan.length}`); // +1 nếu phải chèn wrap
    const ui = plan.indexOf('unwrap');
    if (ui >= 0) assert.ok(plan.slice(0, ui).includes('wrap'), `unwrap không có wrap trước: ${plan}`);
    plan.forEach((k) => kinds.add(k));
  }
  for (const k of ['selfSend', 'wrap', 'unwrap', 'approve', 'deploy']) assert.ok(kinds.has(k), `thiếu loại ${k}`);
});

test('Kế hoạch farm: mạng không có WETH (Arc) không bao giờ wrap/unwrap', () => {
  const arc = { wethAddress: '', erc20: { address: '0x3600000000000000000000000000000000000000', decimals: 6 } };
  const kinds = new Set();
  for (let seed = 1; seed <= 300; seed++) buildPlan(arc, { tokenBal: 5 }, opts, makeRng(seeded(seed))).forEach((k) => kinds.add(k));
  assert.ok(!kinds.has('wrap') && !kinds.has('unwrap'));
  assert.ok(kinds.has('tokenSelf') && kinds.has('selfSend'));
});

test('Kế hoạch farm: kế hoạch thay đổi giữa các ngày (không lặp 1 mẫu)', () => {
  const net = { wethAddress: '0x4200000000000000000000000000000000000006' };
  const rng = makeRng(seeded(7));
  const plans = new Set();
  for (let i = 0; i < 30; i++) plans.add(buildPlan(net, {}, opts, rng).join(','));
  assert.ok(plans.size >= 10, `chỉ có ${plans.size} mẫu khác nhau`);
});

test('Chọn mạng: chặn mainnet, theo cloudFarm, ghi đè bằng FARM_TESTNET_IDS', () => {
  const nets = [
    { id: 'a', chainId: 5042002, cloudFarm: true },
    { id: 'b', chainId: 1946, cloudFarm: false },
    { id: 'main', chainId: 1, cloudFarm: true },
  ];
  assert.deepEqual(selectTestnets(nets).map((n) => n.id), ['a']);
  assert.deepEqual(selectTestnets(nets, 'b').map((n) => n.id), ['b']);
  assert.deepEqual(selectTestnets(nets, 'main,1').map((n) => n.id), []); // mainnet bị chặn kể cả khi chỉ định
});

test('Config kèo: chainId hợp lệ, có ngày kiểm tra, mạng farm có faucet + explorer', async () => {
  const cfg = await loadFreeTestnetsConfig();
  for (const t of cfg.testnets) {
    assert.ok(ALLOWED_TESTNET_IDS.has(t.chainId), `${t.id} có chainId ngoài danh sách cho phép`);
    assert.ok(t.verifiedAt, `${t.id} thiếu verifiedAt`);
    assert.ok(/^https:\/\//.test(t.rpcUrl) && /^https:\/\//.test(t.explorerUrl), `${t.id} thiếu RPC/explorer`);
    if (t.cloudFarm) assert.ok(t.faucetUrl && t.minBalance > 0, `${t.id} bật cloudFarm nhưng thiếu faucet/minBalance`);
  }
  for (const w of [...(cfg.watchOnly || []), ...(cfg.tgeWatchlist || [])]) assert.ok(w.verifiedAt, `${w.id} thiếu verifiedAt`);
  assert.ok(selectTestnets(cfg.testnets).length >= 2);
});

test('Độ mới kèo: mới mở được cộng điểm, chạy > 1 năm bị trừ mạnh, config đủ startedAt', async () => {
  const now = Date.parse('2026-12-05T00:00:00Z');
  assert.equal(programFreshness('2026-11-24', now).bucket, 'new');
  assert.equal(programFreshness('2026-09-17', now).bucket, 'early');
  assert.equal(programFreshness('2023-08-09', now).bucket, 'old');
  assert.equal(programFreshness('', now).bucket, 'unknown');
  assert.ok(programFreshness('2026-11-24', now).delta > programFreshness('2025-10-28', now).delta);
  const cfg = await loadFreeTestnetsConfig();
  for (const t of [...cfg.testnets, ...cfg.watchOnly]) assert.ok('startedAt' in t, `${t.id} thiếu trường startedAt`);
});

test('Circle Faucet API: gửi đúng request, báo rõ lỗi 403, không key thì bỏ qua', async () => {
  let seen;
  const okFetch = async (url, init) => { seen = { url, init }; return { ok: true, status: 201, json: async () => ({}) }; };
  const r = await requestCircleDrip({ apiKey: 'TEST_KEY', address: '0xabc', blockchain: 'ARC-TESTNET', fetchImpl: okFetch });
  assert.equal(r.ok, true);
  assert.equal(seen.url, 'https://api.circle.com/v1/faucet/drips');
  assert.equal(seen.init.headers.authorization, 'Bearer TEST_KEY');
  assert.deepEqual(JSON.parse(seen.init.body), { address: '0xabc', blockchain: 'ARC-TESTNET', usdc: true, eurc: true });

  const denied = await requestCircleDrip({ apiKey: 'K', address: '0xabc', blockchain: 'ARC-TESTNET',
    fetchImpl: async () => ({ ok: false, status: 403, json: async () => ({ message: 'Forbidden' }) }) });
  assert.equal(denied.ok, false);
  assert.match(denied.message, /nâng cấp mainnet/);

  const none = await requestCircleDrip({ apiKey: '', address: '0xabc', blockchain: 'ARC-TESTNET', fetchImpl: async () => { throw new Error('không được gọi'); } });
  assert.equal(none.skipped, true);

});

test('Danh mục faucet: 1 secret FAUCET_KEYS cho mọi kèo, tự xin qua RPC/API, mọi faucet hợp lệ', async () => {
  // Đọc key: JSON, dạng a=b, và tương thích CIRCLE_API_KEY cũ
  assert.deepEqual(parseFaucetKeys({ FAUCET_KEYS: '{"Circle":"K1"}' }), { circle: 'K1' });
  assert.deepEqual(parseFaucetKeys({ FAUCET_KEYS: 'circle=K2, alchemy=K3' }), { circle: 'K2', alchemy: 'K3' });
  assert.deepEqual(parseFaucetKeys({ CIRCLE_API_KEY: 'OLD' }), { circle: 'OLD' });

  const reg = await loadFaucetRegistry();
  const ids = new Set();
  for (const f of reg.faucets) {
    assert.ok(!ids.has(f.id), `trùng id ${f.id}`); ids.add(f.id);
    assert.ok(/^https:\/\//.test(f.url) && f.name && 'chainId' in f && f.cooldownHours > 0, `faucet ${f.id} thiếu thông tin`);
    if (f.auto?.type === 'circle-api') assert.ok(reg.providers[f.auto.provider], `${f.id} dùng provider chưa khai báo`);
    if (f.auto?.type === 'rpc-method') assert.ok(f.auto.rpcUrl && f.auto.method && f.captcha === false);
  }
  // Mọi mạng Cloud Farm chạy đều có ít nhất 1 faucet trong danh mục
  const cfg = await loadFreeTestnetsConfig();
  for (const t of selectTestnets(cfg.testnets)) assert.ok(faucetsForChain(reg, t.chainId).length > 0, `${t.id} chưa có faucet trong danh mục`);

  // Tempo: tự xin qua RPC công khai, không cần key
  let body;
  const rpcFetch = async (url, init) => { body = JSON.parse(init.body); return { json: async () => ({ result: ['0xhash'] }) }; };
  const tempo = await autoClaimForChain({ registry: reg, chainId: 42431, address: '0xME', keys: {}, fetchImpl: rpcFetch });
  assert.equal(tempo.ok, true);
  assert.deepEqual({ method: body.method, params: body.params }, { method: 'tempo_fundAddress', params: ['0xME'] });

  // Arc: không có key → báo rõ, không gọi mạng; có key → gọi Circle API
  const noKey = await autoClaimForChain({ registry: reg, chainId: 5042002, address: '0xME', keys: {}, fetchImpl: async () => { throw new Error('không được gọi'); } });
  assert.equal(noKey.ok, false);
  assert.match(noKey.message, /FAUCET_KEYS/);
  let url;
  const arc = await autoClaimForChain({ registry: reg, chainId: 5042002, address: '0xME', keys: { circle: 'K' }, fetchImpl: async (u) => { url = u; return { ok: true, status: 201 }; } });
  assert.equal(arc.ok, true);
  assert.equal(url, 'https://api.circle.com/v1/faucet/drips');
});

test('Chi phí kèo: mọi kèo có mức chi phí, "có điều kiện" phải ghi rõ điều kiện, tool trỏ tới file có thật', async () => {
  const fsp = await import('node:fs/promises');
  const cfg = await loadFreeTestnetsConfig();
  const LEVELS = new Set(['free', 'condition', 'capital', 'unknown', 'dead']);
  for (const k of [...cfg.testnets, ...cfg.watchOnly]) {
    assert.ok(LEVELS.has(k.cost?.level), `${k.id} thiếu cost.level hợp lệ`);
    if (k.cost.level === 'condition' || k.cost.level === 'capital') assert.ok(k.cost.need.length > 0, `${k.id} là "${k.cost.level}" nhưng không ghi điều kiện`);
    if (k.cost.level === 'free') assert.equal(k.cost.need.length, 0, `${k.id} free nhưng lại có điều kiện`);
    assert.ok(Array.isArray(k.howTo), `${k.id} thiếu howTo`);
    if (k.tool) await fsp.access(new URL(`../tools/${k.tool}.mjs`, import.meta.url));
  }
  // GenLayer: faucet cần giữ ETH mainnet → KHÔNG được gắn Free 0$
  assert.equal(cfg.testnets.find((t) => t.id === 'tn_genlayer_testnet').cost.level, 'condition');
  // Faucet nào yêu cầu ETH mainnet thì kèo của mạng đó không được là "free"
  const reg = await loadFaucetRegistry();
  for (const f of reg.faucets) {
    assert.ok('requirement' in f, `faucet ${f.id} thiếu requirement`);
    if (/mainnet/i.test(f.requirement)) {
      const k = [...cfg.testnets, ...cfg.watchOnly].find((x) => x.id === f.network);
      const others = reg.faucets.filter((g) => g.network === f.network && !/mainnet/i.test(g.requirement));
      if (k && !others.length) assert.notEqual(k.cost.level, 'free', `${k.id} chỉ có faucet cần ETH mainnet mà vẫn gắn Free 0$`);
    }
  }
});

test('Cảnh báo dữ liệu cũ sau 30 ngày; kèo mẫu đều có ngày kiểm tra', () => {
  const now = Date.parse('2026-12-05T00:00:00Z');
  assert.equal(isStale('2026-11-20', now), false);
  assert.equal(isStale('2026-10-01', now), true);
  assert.equal(isStale('', now), true);
  for (const a of SEED_AIRDROPS) assert.ok(a.verifiedAt && a.tasks.length > 0, `${a.id} thiếu verifiedAt/tasks`);
});
