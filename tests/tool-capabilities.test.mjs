import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { getToolCapabilities, toolExecutionState } from '../public/tool-capabilities.js';
import { listTools, serializeTool, runTool } from '../src/runner.mjs';
import { syncWebTools } from '../src/sync-web-tools.mjs';
import { createAppServer } from '../src/server.mjs';
import { runWebTool, stopWebRun } from '../public/web-runner.js';

const tools = await listTools();
const asentum = tools.find((t) => t.id === 'asentum-testnet-farm');
const arc = tools.find((t) => t.id === 'arc-testnet-farm');
const radar = tools.find((t) => t.id === 'defillama-radar');

test('capabilities: mọi tool khai báo loại ví, không suy từ category', () => {
  for (const tool of tools) assert.ok(tool.capabilities, tool.id);
  assert.equal(getToolCapabilities({ category: 'Auto-Farm' }).wallet, 'none');
  const c = getToolCapabilities({ capabilities: { wallet: 'asentum', localSchedule: true, cloudFarm: true } });
  assert.equal(c.localSchedule, false); assert.equal(c.cloudFarm, false);
  assert.equal(getToolCapabilities({ capabilities: { walletDocs: 'javascript:alert(1)' } }).walletDocs, '');
});
test('capabilities: MetaMask không làm Asentum connected/run-ready, thiếu extension chặn chạy', () => {
  const unavailable = toolExecutionState(asentum, { evmConnected: true });
  assert.equal(unavailable.walletConnected, false); assert.equal(unavailable.canRun, false);
  const ready = toolExecutionState(asentum, { mode: 'local', asentumProvider: { connect() {}, getAddress() {} }, asentumAddress: 'ase1example' });
  assert.equal(ready.browser, true); assert.equal(ready.canRun, true); assert.equal(ready.walletConnected, true);
});
test('capabilities: EVM dùng browser cả trên Local, radar chạy Node không cần ví', () => {
  assert.equal(toolExecutionState(arc, { mode: 'local', evmConnected: true }).browser, true);
  assert.equal(toolExecutionState(arc).cloudFarm, true);
  assert.equal(toolExecutionState(radar, { mode: 'local' }).browser, false);
  assert.equal(toolExecutionState(radar).localSchedule, true);
});
test('runner: không chạy Node cho tool extension', async () => {
  for (const t of [asentum, arc]) await assert.rejects(runTool(t.id), /trình duyệt/);
});
test('API: không bật lịch Local cho tool ví extension, vẫn cho tắt lịch cũ', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'airdpod-schedule-'));
  const server = createAppServer({ dbPath: path.join(dir, 'db.json') });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/api/tools/${asentum.id}/schedule`;
    const enable = await fetch(url, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: true }) });
    assert.equal(enable.status, 400);
    const disable = await fetch(url, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: false }) });
    assert.equal(disable.status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  }
});
test('web-runner: xuất run id cho nút Dừng, cleanup trạng thái khi kết thúc', async () => {
  let started = '', finished = false;
  const result = await runWebTool({ ...asentum, web: true }, {}, {
    db: {}, onStart(id) { started = id; assert.equal(stopWebRun(id), true); },
    onFinish() { finished = true; },
  });
  assert.equal(result.runId, started); assert.equal(result.status, 'stopped');
  assert.equal(finished, true); assert.equal(stopWebRun(started), false);
});
test('metadata: giữ capabilities qua API serialize và manifest web', async () => {
  assert.deepEqual(serializeTool(asentum, {}).capabilities, asentum.capabilities);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'airdpod-cap-'));
  try {
    const manifest = await syncWebTools({ outDir: path.join(dir, 'tools'), manifestPath: path.join(dir, 'tools.json') });
    const entry = manifest.tools.find((t) => t.id === asentum.id);
    assert.equal(entry.web, true); assert.deepEqual(entry.capabilities, asentum.capabilities);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

// Chạy renderer thật với DOM tối thiểu; không kết nối mạng hoặc extension thật.
const appSource = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
const renderer = appSource.slice(appSource.indexOf('function renderActiveToolWorkspace(t) {'), appSource.indexOf('// ---- TAB 1: KÈO & DÒ KÈO'));
function render(tool, options = {}) {
  const elements = new Map();
  const $ = (selector) => {
    if (!elements.has(selector)) {
      const classes = new Set();
      elements.set(selector, { innerHTML: '', textContent: '', setAttribute() {}, classList: {
        add: (s) => classes.add(s), remove: (s) => classes.delete(s),
        toggle: (s, on) => on ? classes.add(s) : classes.delete(s), contains: (s) => classes.has(s),
      } });
    }
    return elements.get(selector);
  };
  const state = { mode: options.mode || 'pages', mm: { connected: true, address: '0xMetaMask', chainName: 'Arc' }, toolStatsCache: {}, cloudRuns: { runs: [], loading: false }, data: { toolRuns: [] } };
  vm.runInNewContext(`${renderer}\nrenderActiveToolWorkspace(tool);`, {
    $, tool: { ...tool, web: true }, state, getToolCapabilities, toolExecutionState,
    window: { asentum: options.provider }, asentumAddress: options.address || '',
    getToolHint: () => ({ group: tool.category === 'Auto-Farm' ? 'farm' : 'check', actionLabel: 'Run' }),
    CHAIN_PRESETS: [], activeWalletForTools: () => state.mm.address, esc: (s) => String(s ?? ''),
    localStorage: { getItem: () => null }, LS_REPO: 'repo', parseRepoSlug: () => 'owner/repo',
  });
  return $;
}
test('UI Asentum: không hiện MetaMask, Cloud, hay kế hoạch wrap ETH giả', () => {
  const $ = render(asentum);
  assert.match($('#step1Body').innerHTML, /Chưa phát hiện Asentum Wallet/);
  assert.doesNotMatch($('#step1Body').innerHTML, /0xMetaMask/);
  assert.match($('#step3Actions').innerHTML, /disabled/);
  assert.doesNotMatch($('#step3Actions').innerHTML, /data-dry-tool/);
  assert.doesNotMatch($('#step4Body').innerHTML, /btnOpenAutoSetup|Cloud Live/);
  assert.match($('#step4Body').innerHTML, /Không hỗ trợ Auto-Run/);
});
test('UI Asentum: extension có mặt cho phép chạy nhưng không dùng EVM network preset', () => {
  const $ = render(asentum, { provider: { connect() {}, getAddress() {} }, address: 'ase1mine' });
  assert.match($('#step1Body').innerHTML, /ase1mine/);
  assert.match($('#step3Actions').innerHTML, /data-run-tool/);
  assert.equal($('#stepCard2').classList.contains('hidden'), true);
});
test('UI EVM: giữ nút Cloud cho backend có hỗ trợ, dry-run chỉ tool wrap/unwrap', () => {
  const $ = render(arc);
  assert.match($('#step1Body').innerHTML, /0xMetaMask/);
  assert.match($('#step4Body').innerHTML, /btnOpenAutoSetup/);
  assert.doesNotMatch($('#step3Actions').innerHTML, /data-dry-tool/);
  const base = render(tools.find((t) => t.id === 'base-sepolia-farm'));
  assert.match(base('#step3Actions').innerHTML, /data-dry-tool/);
});
test('UI read-only: không bắt kết nối ví ký hoặc hiện Cloud farm', () => {
  const $ = render(radar);
  assert.equal($('#stepCard1').classList.contains('hidden'), true);
  assert.doesNotMatch($('#step4Body').innerHTML, /btnOpenAutoSetup/);
  const local = render(radar, { mode: 'local' });
  assert.match(local('#step4Body').innerHTML, /data-quick-sched/);
});
