import {
  FIRESTORE_RULES_SNIPPET,
  getSavedFirebaseConfig,
  parseFirebaseConfigInput,
  saveLocalFirebaseConfig,
  clearLocalFirebaseConfig,
  createCloudSync,
} from './cloud-sync.js?v=20261205k';
import { runWebTool, stopWebRun, browserRpc } from './web-runner.js?v=20261206a';
import { getToolCapabilities, toolExecutionState } from './tool-capabilities.js?v=20261206a';

let asentumAddress = '';
import {
  CHAIN_PRESETS,
  findChainPreset,
  createWalletConnector,
  getEthereumProvider,
  formatShortAddress,
  switchOrAddNetwork,
} from './wallet-connect.js?v=20261205k';
import {
  parseRepoSlug,
  normalizePrivateKey,
  generateRandomTestnetWallet,
  deriveWalletAddress,
  checkCloudSecrets,
  uploadCloudSecrets,
  triggerCloudFarmWorkflow,
  fetchRecentCloudRuns,
  getClassicTokenUrl,
  getFineGrainedTokenUrl,
} from './cloud-setup.js?v=20261205k';

const LS_KEY = 'airdpod_pages_state_v1';
const LS_REPO = 'airdpod_gh_repo';

const state = {
  mode: 'local', // 'local' (Node server) | 'pages' (GitHub Pages static)
  data: null,
  radarFeed: { generatedAt: null, items: [], faucets: [], sources: [] },
  tgeStatus: { generatedAt: null, items: [] },
  farmStatus: null,
  cloudRuns: { loaded: false, loading: false, runs: [], error: '' },
  activeTab: 'radar',
  activeToolId: '',
  toolStatsCache: {},
  cloud: { configured: false, status: 'unconfigured', user: null, message: '' },
  mm: { available: false, connected: false, address: '', chainId: 0, chainName: '' },
};

let cloudSync = null;
let walletConn = null;

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function localUid(prefix = 'id') {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), 3400);
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { 'content-type': 'application/json', ...(opts.headers || {}) },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ---- STATIC GITHUB PAGES FALLBACK STORAGE (localStorage) ----
function loadPagesLocalState(feed) {
  const today = todayStr();
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
  } catch {
    saved = null;
  }
  const base = saved || {
    airdrops: [],
    wallets: [],
    networks: [
      { id: 'net_sepolia', name: 'Ethereum Sepolia', kind: 'evm', chainId: 11155111, symbol: 'ETH', rpcUrl: 'https://ethereum-sepolia-rpc.publicnode.com', explorerUrl: 'https://sepolia.etherscan.io', faucetUrl: 'https://cloud.google.com/application/web3/faucet/ethereum/sepolia' },
      { id: 'net_base_sepolia', name: 'Base Sepolia', kind: 'evm', chainId: 84532, symbol: 'ETH', rpcUrl: 'https://sepolia.base.org', explorerUrl: 'https://sepolia.basescan.org', faucetUrl: 'https://www.alchemy.com/faucets/base-sepolia' },
      { id: 'net_arb_sepolia', name: 'Arbitrum Sepolia', kind: 'evm', chainId: 421614, symbol: 'ETH', rpcUrl: 'https://sepolia-rollup.arbitrum.io/rpc', explorerUrl: 'https://sepolia.arbiscan.io', faucetUrl: 'https://www.alchemy.com/faucets/arbitrum-sepolia' },
      { id: 'net_ink_mainnet', name: 'Ink Mainnet', kind: 'evm', chainId: 57073, symbol: 'ETH', rpcUrl: 'https://rpc-gel.inkonchain.com', explorerUrl: 'https://explorer.inkonchain.com', faucetUrl: 'https://inkonchain.com/faucet' },
      { id: 'net_sol_devnet', name: 'Solana Devnet', kind: 'solana', chainId: 0, symbol: 'SOL', rpcUrl: 'https://api.devnet.solana.com', explorerUrl: 'https://explorer.solana.com/?cluster=devnet', faucetUrl: 'https://faucet.solana.com/' },
    ],
    completions: {},
    toolProposals: [],
  };
  const streak = computeLocalStreak(base.completions || {});
  return {
    today,
    streak,
    airdrops: base.airdrops || [],
    wallets: base.wallets || [],
    networks: base.networks || [],
    completions: base.completions || {},
    completionsToday: (base.completions || {})[today] || {},
    tools: [],
    toolRuns: [],
    toolProposals: base.toolProposals || [],
    faucets: feed?.faucets || [],
    radarFeed: feed,
    notifyConfigured: false,
  };
}

function savePagesLocalState() {
  if (state.mode !== 'pages' || !state.data) return;
  const payload = {
    airdrops: state.data.airdrops,
    wallets: state.data.wallets,
    networks: state.data.networks,
    completions: state.data.completions || { [state.data.today]: state.data.completionsToday || {} },
    toolProposals: state.data.toolProposals || [],
  };
  localStorage.setItem(LS_KEY, JSON.stringify(payload));
}

function computeLocalStreak(completions) {
  let streak = 0;
  const cur = new Date();
  const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (!Object.keys(completions[fmt(cur)] || {}).length) cur.setDate(cur.getDate() - 1);
  for (let i = 0; i < 365; i++) {
    if (Object.keys(completions[fmt(cur)] || {}).length > 0) {
      streak++;
      cur.setDate(cur.getDate() - 1);
    } else break;
  }
  return streak;
}

// ---- DANH MỤC FAUCET DÙNG CHUNG (config/faucets.json → public/data/faucets.json) ----
const LS_FAUCET_CLAIMS = 'airdpod_faucet_claims_v1';
async function loadFaucetRegistry() {
  try {
    const r = await fetch(`./data/faucets.json?t=${Date.now()}`);
    if (r.ok) state.faucetRegistry = await r.json();
  } catch {
    // giữ danh mục cũ
  }
}
const faucetList = () => state.faucetRegistry?.faucets || [];
const faucetsForChainId = (chainId) => faucetList().filter((f) => f.chainId !== null && Number(f.chainId) === Number(chainId));
function faucetClaims() {
  try { return JSON.parse(localStorage.getItem(LS_FAUCET_CLAIMS) || '{}'); } catch { return {}; }
}
function markFaucetClaimed(id) {
  const all = faucetClaims();
  all[id] = new Date().toISOString();
  localStorage.setItem(LS_FAUCET_CLAIMS, JSON.stringify(all));
}
/** Còn bao lâu nữa mới xin lại được (ms, 0 = xin được ngay) — tính theo lần bấm gần nhất trên máy này */
function faucetCooldownLeft(f) {
  const last = Date.parse(faucetClaims()[f.id] || '');
  if (!Number.isFinite(last)) return 0;
  return Math.max(0, last + (Number(f.cooldownHours) || 24) * 3600_000 - Date.now());
}
const fmtLeft = (ms) => { const m = Math.ceil(ms / 60000); return m >= 60 ? `${Math.floor(m / 60)}g${String(m % 60).padStart(2, '0')}p` : `${m}p`; };

function faucetButton(f, { small = true, short = false } = {}) {
  const left = faucetCooldownLeft(f);
  const cls = `btn ${left ? 'btn-secondary' : 'btn-primary'}${small ? ' btn-sm' : ''}`;
  const label = f.auto?.type === 'rpc-method'
    ? (short ? '⚡ Nhận tự động' : `⚡ ${f.name}: nhận tự động`)
    : (short ? '💧 Xin 1-bấm' : `💧 ${f.name}`);
  return `<button type="button" class="${cls}" data-faucet-assist="${esc(f.id)}" title="${esc(f.steps || '')}">${esc(label)}${left ? ` · ⏳ ${fmtLeft(left)}` : ''}</button>`;
}

// ---- BOOT / REFRESH ----
async function refreshState() {
  if (!state.faucetRegistry) await loadFaucetRegistry();
  if (state.mode === 'pages') {
    state.data.streak = computeLocalStreak(state.data.completions || {});
    renderAll();
    return;
  }
  try {
    state.data = await api('/api/state');
    state.radarFeed = state.data.radarFeed || state.radarFeed;
    state.tgeStatus = state.data.tgeStatus || state.tgeStatus;
    state.mode = 'local';
    renderAll();
  } catch {
    // Fallback sang chế độ GitHub Pages static!
    state.mode = 'pages';
    let feed = { generatedAt: null, items: [], faucets: [], sources: [] };
    let toolsManifest = { tools: [] };
    let tge = { generatedAt: null, items: [] };
    let farm = null;
    try {
      const [rFeed, rTools, rTge, rFarm] = await Promise.all([
        fetch(`./data/radar-feed.json?t=${Date.now()}`),
        fetch(`./data/tools-manifest.json?t=${Date.now()}`),
        fetch(`./data/tge-status.json?t=${Date.now()}`),
        fetch(`./data/farm-status.json?t=${Date.now()}`),
      ]);
      if (rFeed.ok) feed = await rFeed.json();
      if (rTools.ok) toolsManifest = await rTools.json();
      if (rTge.ok) tge = await rTge.json();
      if (rFarm.ok) farm = await rFarm.json();
    } catch {
      // ignore
    }
    state.radarFeed = feed;
    state.tgeStatus = tge;
    state.farmStatus = farm;
    state.data = loadPagesLocalState(feed);
    state.data.tools = toolsManifest.tools || [];
    renderAll();
  }
}

function switchTab(name) {
  state.activeTab = name;
  $$('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  $$('.panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${name}`));
  if (name === 'tools') {
    if (state.activeToolId && !state.toolStatsCache[state.activeToolId]) {
      refreshActiveToolStats().catch(() => {});
    }
    if (!state.cloudRuns.loaded && !state.cloudRuns.loading) {
      refreshCloudRunsStatus().catch(() => {});
    }
  }
}

async function refreshCloudRunsStatus() {
  const repo = parseRepoSlug(localStorage.getItem(LS_REPO) || 'phuclt093/Airdpod');
  state.cloudRuns = { ...state.cloudRuns, loading: true, error: '' };
  try {
    const [res, fsRes] = await Promise.all([
      fetchRecentCloudRuns(repo),
      fetch(`./data/farm-status.json?t=${Date.now()}`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    if (fsRes) state.farmStatus = fsRes;
    state.cloudRuns = { loaded: true, loading: false, runs: res.runs || [], error: '' };
  } catch (err) {
    state.cloudRuns = { loaded: true, loading: false, runs: state.cloudRuns.runs || [], error: err?.message || '' };
  }
  if (state.data && state.activeToolId) {
    const t = (state.data.tools || []).find((x) => x.id === state.activeToolId);
    if (t) renderActiveToolWorkspace(t);
  }
}

function renderAll() {
  if (!state.data) return;
  const isPages = state.mode === 'pages';
  $('#modeBadge').textContent = isPages ? '☁️ GitHub Pages' : '🟢 Local Server';
  $('#modeBadge').className = `pill ${isPages ? 'badge-primary' : 'badge-ok'}`;
  $('#todayBadge').textContent = `📅 ${state.data.today}`;
  $('#streakBadge').textContent = `🔥 Streak ${state.data.streak} ngày`;

  if (isPages) {
    $('#btnAutoDiscover').textContent = '⟳ Tải lại Feed mới nhất';
    if ($('#btnReloadTools')) $('#btnReloadTools').style.display = 'none';
    if ($('#btnOpenNewTool')) $('#btnOpenNewTool').style.display = 'none';
    if ($('#sseStatus')) $('#sseStatus').textContent = 'Live Terminal (Web)';
  }

  renderTgeTracker();
  renderRadar();
  renderFaucets();
  renderDaily();
  renderAirdrops();
  renderWallets();
  renderProposals();
  renderTools();
}

function renderTgeTracker() {
  const tge = state.tgeStatus || { generatedAt: null, items: [] };
  const grid = $('#tgeGrid');
  if (!grid) return;
  if (tge.generatedAt) {
    $('#tgeMeta').textContent = `Cập nhật lúc ${new Date(tge.generatedAt).toLocaleString('vi-VN')} · ${tge.publishedCount || 0} đã publish · ${tge.confirmedCount || 0} xác nhận chờ TGE`;
  }
  const items = tge.items || [];
  if (!items.length) {
    grid.innerHTML = `<p class="muted">Chưa có dữ liệu TGE — bấm <strong>⟳ Kiểm tra TGE</strong> hoặc chờ GitHub Actions cập nhật.</p>`;
    return;
  }
  grid.innerHTML = items
    .map((it) => {
      const dead = it.tgeState === 'dead';
      const stCls = dead ? 'badge-err' : it.tgeState === 'published' ? 'badge-ok' : it.tgeState === 'confirmed' ? 'badge-warn' : 'badge-primary';
      const costBadge = dead
        ? '<span class="badge badge-err">☠️ Đóng cửa</span>'
        : it.costType === 'free-testnet'
          ? '<span class="badge badge-ok">🆓 Free Testnet</span>'
          : '<span class="badge">💵 Mainnet</span>';
      const preset = findChainPreset(it.name, it.costType === 'free-testnet');
      return `
        <div class="radar-card">
          <div class="row between gap-8">
            <strong>${esc(it.name)}</strong>
            ${costBadge}
          </div>
          <div class="row gap-8 wrap">
            <span class="badge ${stCls}">${esc(it.tgeLabel)}</span>
            ${it.announcedDate ? `<span class="badge">📅 Công bố: ${esc(it.announcedDate)}</span>` : ''}
          </div>
          ${it.tvl > 0 ? `<div class="muted">TVL: $${(it.tvl / 1e6).toFixed(1)}M</div>` : ''}
          ${it.tgeNote ? `<p class="muted">${esc(it.tgeNote)}</p>` : ''}
          <div class="card-foot wrap">
            <div class="links-row">
              ${it.appUrl ? `<a href="${esc(it.appUrl)}" target="_blank" rel="noreferrer">App ↗</a>` : ''}
              ${it.faucetUrl ? `<a href="${esc(it.faucetUrl)}" target="_blank" rel="noreferrer">Faucet ↗</a>` : ''}
              ${it.announcementUrl ? `<a href="${esc(it.announcementUrl)}" target="_blank" rel="noreferrer">X ↗</a>` : ''}
            </div>
            <div class="row gap-8 wrap">
              ${preset ? `<button class="btn btn-secondary btn-sm" data-add-preset-net="${esc(preset.key)}" title="Thêm mạng ${esc(preset.name)} vào MetaMask (0 Private Key)">🦊 + ${esc(preset.name)}</button>` : ''}
              ${dead ? '' : `<button class="btn btn-primary btn-sm" data-propose-tge="${esc(it.id)}">🛠️ Đề xuất Farm</button>`}
            </div>
          </div>
        </div>
      `;
    })
    .join('');
}

// ---- TAB 5: TOOL STUDIO 4 BƯỚC & PROPOSALS ----
const TOOL_META_HINTS = {
  'arc-testnet-farm': {
    presetKey: 'arc_testnet',
    faucet: 'https://faucet.circle.com',
    faucetSteps: 'Ô Network chọn "Arc Testnet" → thẻ USDC → dán địa chỉ (đã copy sẵn) → bấm Send. Xin thêm thẻ EURC để có nhiều loại giao dịch hơn.',
    minGas: 1,
    actionLabel: '▶ Farm Arc Testnet ngay',
    group: 'farm',
  },
  'genlayer-testnet-farm': {
    presetKey: 'genlayer_testnet',
    faucet: 'https://testnet-faucet.genlayer.foundation',
    faucetSteps: 'Đăng nhập GitHub trên trang Faucet chính thức của GenLayer → dán địa chỉ ví (đã copy sẵn) → bấm nhận GEN. Kết hợp nộp đóng góp thật tại portal.genlayer.foundation.',
    minGas: 0.002,
    actionLabel: '▶ Farm GenLayer Testnet ngay',
    group: 'farm',
  },
  'ink-sepolia-farm': {
    presetKey: 'ink_sepolia',
    faucet: 'https://inkonchain.com/faucet',
    actionLabel: '▶ Farm Ink Sepolia ngay',
    group: 'farm',
  },
  'base-sepolia-farm': {
    presetKey: 'base_sepolia',
    faucet: 'https://www.alchemy.com/faucets/base-sepolia',
    actionLabel: '▶ Farm Base Sepolia ngay',
    group: 'farm',
  },
  'testnet-daily-farm-web': {
    presetKey: 'ink_sepolia',
    faucet: 'https://inkonchain.com/faucet',
    actionLabel: '▶ Farm Testnet ngay',
    group: 'farm',
  },
  'tydro-ink-checker': {
    presetKey: 'ink',
    faucet: '',
    actionLabel: '▶ Kiểm tra Tydro Points',
    group: 'check',
  },
  'evm-testnet-health': {
    presetKey: 'base_sepolia',
    faucet: 'https://www.alchemy.com/faucets/base-sepolia',
    actionLabel: '▶ Quét số dư & Tx tất cả ví',
    group: 'check',
  },
  'defillama-radar': {
    presetKey: '',
    faucet: '',
    actionLabel: '▶ Quét Radar DeFiLlama',
    group: 'check',
  },
  'daily-briefing': {
    presetKey: '',
    faucet: '',
    actionLabel: '▶ Xem báo cáo hôm nay',
    group: 'check',
  },
  'auto-discover-airdrops': {
    presetKey: '',
    faucet: '',
    actionLabel: '▶ Chạy Auto Dò Kèo',
    group: 'check',
  },
  'metamask-network-setup': {
    presetKey: 'ink_sepolia',
    faucet: '',
    actionLabel: '🦊 Cài gói mạng vào MetaMask',
    group: 'util',
  },
};

function getToolHint(tool) {
  return TOOL_META_HINTS[tool?.id] || {
    presetKey: '',
    faucet: '',
    actionLabel: '▶ Chạy ngay',
    group: tool?.category === 'Auto-Farm' ? 'farm' : tool?.category === 'MetaMask' ? 'util' : 'check',
  };
}

function activeWalletForTools() {
  if (state.mm.connected && state.mm.address) return state.mm.address;
  const firstEvm = (state.data?.wallets || []).find((w) => w.kind === 'evm');
  return firstEvm?.address || '';
}

async function refreshActiveToolStats() {
  const tool = (state.data?.tools || []).find((t) => t.id === state.activeToolId);
  if (!tool) return;
  const hint = getToolHint(tool);
  const preset = CHAIN_PRESETS.find((c) => c.key === hint.presetKey);
  const addr = activeWalletForTools();
  if (!preset || !addr) return;
  state.toolStatsCache[tool.id] = { loading: true };
  renderActiveToolWorkspace(tool);
  const st = await browserRpc.fetchEvmWalletStats(addr, {
    id: preset.key,
    name: preset.name,
    symbol: preset.symbol,
    rpcUrl: preset.rpcUrl,
    explorerUrl: preset.explorerUrl,
  });
  state.toolStatsCache[tool.id] = { loading: false, addr, preset, ...st };
  renderActiveToolWorkspace(tool);
}

// Sau khi mở faucet: tự kiểm tra số dư mỗi 8 giây (tối đa 5 phút) cho tới khi token về
async function watchFaucetArrival({ chainId, toolId }) {
  const preset = CHAIN_PRESETS.find((c) => Number(c.chainId) === Number(chainId));
  const addr = activeWalletForTools();
  if (!preset || !addr) return;
  const tool = (state.data.tools || []).find((x) => x.id === toolId) || { id: toolId };
  const net = { id: preset.key, name: preset.name, symbol: preset.symbol, rpcUrl: preset.rpcUrl, explorerUrl: preset.explorerUrl };
  const before = Number((await browserRpc.fetchEvmWalletStats(addr, net)).balance || 0);
  const token = Symbol('watch');
  state.faucetWatch = { toolId: tool.id, token };
  if (state.activeToolId === tool.id && tool.name) renderActiveToolWorkspace(tool);
  const deadline = Date.now() + 5 * 60_000;
  while (Date.now() < deadline && state.faucetWatch?.token === token) {
    await new Promise((r) => setTimeout(r, 8000));
    const st = await browserRpc.fetchEvmWalletStats(addr, net);
    if (st.ok && Number(st.balance) > before) {
      state.faucetWatch = null;
      if (tool.name) state.toolStatsCache[tool.id] = { loading: false, addr, preset, ...st };
      if (state.activeToolId === tool.id && tool.name) renderActiveToolWorkspace(tool);
      toast(`💧 Đã nhận ${(Number(st.balance) - before).toFixed(4)} ${preset.symbol}! Bấm "Chạy ngay" để farm.`);
      return;
    }
  }
  if (state.faucetWatch?.token === token) {
    state.faucetWatch = null;
    if (state.activeToolId === tool.id && tool.name) renderActiveToolWorkspace(tool);
    toast('Chưa thấy token về sau 5 phút — kiểm tra lại faucet rồi bấm ↻ Làm mới số liệu.');
  }
}

function renderProposals() {
  const list = state.data.toolProposals || [];
  if ($('#proposalsCount')) $('#proposalsCount').textContent = String(list.length);
  if ($('#ghRepoInput')) $('#ghRepoInput').value = localStorage.getItem(LS_REPO) || '';
  if (!list.length) {
    $('#proposalsList').innerHTML = `<p class="muted">Chưa có đề xuất nào. Qua tab <strong>Radar</strong> bấm <strong>"🛠️ Đề xuất Tool"</strong> ở kèo bạn muốn viết tool!</p>`;
    return;
  }
  $('#proposalsList').innerHTML = list
    .map((p) => {
      const done = p.status === 'Đã viết tool';
      return `
        <div class="proposal-card">
          <div class="row between wrap gap-8">
            <div class="row gap-8 wrap">
              <strong>${esc(p.projectName)}</strong>
              ${p.chain ? `<span class="badge">${esc(p.chain)}</span>` : ''}
              <span class="badge ${done ? 'badge-ok' : 'badge-warn'}">${esc(p.status)}</span>
            </div>
            <div class="row gap-8">
              <button class="btn btn-primary btn-sm" data-copy-prop="${esc(p.id)}">📋 Copy Prompt</button>
              <button class="btn btn-secondary btn-sm" data-toggle-prop="${esc(p.id)}">${done ? 'Mở lại' : '✓ Đã xong'}</button>
              <button class="btn btn-danger btn-sm" data-del-prop="${esc(p.id)}">Xóa</button>
            </div>
          </div>
          <div class="muted">🎯 ${esc(p.goal)}${p.url ? ` · <a href="${esc(p.url)}" target="_blank" rel="noreferrer">Link ↗</a>` : ''}</div>
          ${p.notes ? `<div class="muted">📝 ${esc(p.notes)}</div>` : ''}
        </div>
      `;
    })
    .join('');
}

function renderTools() {
  const { tools, toolRuns } = state.data;
  const isPages = state.mode === 'pages';
  if ($('#runsCount')) $('#runsCount').textContent = String((toolRuns || []).length);

  if (!tools || !tools.length) {
    $('#toolsList').innerHTML = `<p class="muted">Chưa có tool nào trong <code>tools/</code>.</p>`;
    return;
  }

  // Mặc định chọn tool Auto-Farm đầu tiên cho gọn
  if (!state.activeToolId || !tools.some((t) => t.id === state.activeToolId)) {
    const preferred = tools.find((t) => t.id === 'ink-sepolia-farm')
      || tools.find((t) => t.category === 'Auto-Farm')
      || tools[0];
    state.activeToolId = preferred.id;
  }

  const groups = [
    { key: 'farm', label: '🚜 Tool Farm Kèo' },
    { key: 'check', label: '🔍 Kiểm tra & Radar' },
    { key: 'util', label: '🦊 Tiện ích MetaMask' },
  ];

  let navHtml = '';
  for (const g of groups) {
    const items = tools.filter((t) => getToolHint(t).group === g.key);
    if (!items.length) continue;
    navHtml += `<div class="tool-nav-group">${g.label}</div>`;
    navHtml += items
      .map((t) => {
        const active = t.id === state.activeToolId ? 'active' : '';
        const tag = isPages ? (t.web ? '🌐 Web' : '💻 Local') : (t.schedule?.enabled ? '⏰ Auto' : t.category);
        return `
          <button type="button" class="tool-nav-item ${active}" data-select-tool="${esc(t.id)}">
            <span class="tool-nav-title">${esc(t.name.replace(/^[🚜🦊]\s*/, ''))}</span>
            <span class="tool-nav-sub"><span>${esc(t.file)}</span><span>${esc(tag)}</span></span>
          </button>
        `;
      })
      .join('');
  }
  $('#toolsList').innerHTML = navHtml;

  const activeTool = tools.find((t) => t.id === state.activeToolId) || tools[0];
  renderActiveToolWorkspace(activeTool);

  $('#runsHistory').innerHTML = (toolRuns || []).length
    ? toolRuns
        .map((r) => {
          const badge = r.status === 'ok' ? 'badge-ok' : r.status === 'stopped' ? 'badge-warn' : 'badge-err';
          return `
            <div class="run-row" data-view-run="${esc(r.runId)}">
              <div>
                <strong>${esc(r.toolName)}</strong> · <span class="muted">${esc(r.summary)}</span>
              </div>
              <div class="row gap-8">
                <span class="muted">${esc((r.startedAt || '').slice(11, 19))}</span>
                <span class="badge ${badge}">${esc(r.status)}</span>
              </div>
            </div>
          `;
        })
        .join('')
    : `<p class="muted">Chưa có lịch sử chạy tool nào.</p>`;
}

function renderActiveToolWorkspace(t) {
  if (!t) return;
  const isPages = state.mode === 'pages';
  const execution = toolExecutionState(t, { mode: state.mode, evmConnected: state.mm.connected, asentumProvider: window.asentum, asentumAddress });
  const canRunHere = execution.canRun;
  const hint = getToolHint(t);
  const preset = execution.wallet === 'asentum' ? null : CHAIN_PRESETS.find((c) => c.key === hint.presetKey);
  const addr = execution.wallet === 'asentum' ? asentumAddress : activeWalletForTools();
  const cached = state.toolStatsCache[t.id];

  // Hero header
  $('#activeToolName').textContent = t.name;
  $('#activeToolDesc').textContent = t.description || '';
  $('#activeToolBadges').innerHTML = [
    `<span class="badge badge-primary">${esc(t.category)}</span>`,
    execution.browser
      ? (t.web !== false ? '<span class="badge badge-ok">🌐 Chạy trực tiếp trên Web</span>' : '<span class="badge">💻 Chỉ Local</span>')
      : '<span class="badge badge-ok">🟢 Local Server</span>',
    `<code>tools/${esc(t.file)}</code>`,
  ].join(' ');

  // ---- BƯỚC 1: KẾT NỐI VÍ ----
  $('#stepCard1').classList.toggle('hidden', execution.wallet === 'none');
  const step1Done = execution.walletConnected;
  $('#stepCard1').classList.toggle('done', step1Done);
  $('#step1Hint').textContent = execution.wallet === 'asentum'
    ? 'Cần Asentum Wallet, không dùng MetaMask. Mỗi giao dịch đều cần bạn duyệt popup.'
    : 'Dùng ví EVM phụ/testnet — không nhập Private Key trên web. Mỗi giao dịch cần duyệt ví.';
  if (execution.wallet === 'asentum') {
    $('#step1Body').innerHTML = `
      <div class="row gap-8 wrap">
        ${execution.walletConnected ? `<code>${esc(asentumAddress)}</code><span class="badge badge-ok">Asentum Wallet · tài khoản đã kết nối</span>` : ''}
        ${execution.walletInstalled
          ? '<button type="button" class="btn btn-primary btn-sm" id="btnConnectAsentum">Kết nối / Làm mới ví Asentum</button>'
          : `<span class="badge badge-warn">Chưa phát hiện Asentum Wallet</span><button type="button" class="btn btn-secondary btn-sm" id="btnDetectAsentum">Kiểm tra lại extension</button>`}
        ${execution.walletDocs ? `<a class="btn btn-secondary btn-sm" href="${esc(execution.walletDocs)}" target="_blank" rel="noreferrer">Hướng dẫn cài ví ↗</a>` : ''}
        ${execution.faucet ? `<a class="btn btn-secondary btn-sm" href="${esc(execution.faucet)}" target="_blank" rel="noreferrer">Faucet / Dashboard ↗</a>` : ''}
      </div>
      <p class="muted">${execution.walletInstalled ? 'Kiểm tra testnet chain 1423, địa chỉ và phí trong từng popup. Nhãn kết nối không xác nhận mạng ký của ví.' : 'Sau khi cài, cho phép extension truy cập trang Airdpod và tải lại trang. MetaMask đã kết nối không thay thế được ví này.'}</p>`;
  } else if (state.mm.connected) {
    $('#step1Body').innerHTML = `
      <div class="row between wrap gap-8">
        <div>
          <code>${esc(state.mm.address)}</code>
          <span class="badge badge-ok" style="margin-left:6px">🦊 ${esc(state.mm.walletName || 'MetaMask')}${state.mm.chainName ? ` · ${esc(state.mm.chainName)}` : ''}</span>
        </div>
        <div class="row gap-8">
          <button type="button" class="btn btn-secondary btn-sm" id="btnStep1Copy">📋 Copy địa chỉ</button>
          <button type="button" class="btn btn-secondary btn-sm" id="btnStep1OpenMm">Đổi ví / Mạng</button>
        </div>
      </div>
    `;
  } else if (addr) {
    $('#step1Body').innerHTML = `
      <div class="row between wrap gap-8">
        <div><code>${esc(addr)}</code> <span class="badge">Ví đã lưu (chỉ đọc)</span></div>
        <button type="button" class="btn btn-primary btn-sm" id="btnStep1ConnectMm">🦊 Kết nối MetaMask để bấm Farm</button>
      </div>
    `;
  } else {
    $('#step1Body').innerHTML = `
      <div class="row gap-8 wrap">
        <button type="button" class="btn btn-primary" id="btnStep1ConnectMm">🦊 Kết nối ví MetaMask phụ</button>
        <span class="muted">Chỉ dùng ví phụ/testnet — không bao giờ hỏi Seed Phrase.</span>
      </div>
    `;
  }

  // ---- BƯỚC 2: CÀI MẠNG, XIN GAS & KIỂM TRA ----
  if (!preset) {
    $('#stepCard2').classList.add('hidden');
  } else {
    $('#stepCard2').classList.remove('hidden');
    const expAddr = addr && preset.explorerUrl ? `${preset.explorerUrl.replace(/\/+$/, '')}/address/${addr}` : '';
    const onRightChain = state.mm.connected && Number(state.mm.chainId) === Number(preset.chainId);
    // Faucet lấy từ danh mục chung theo chainId (thêm kèo mới chỉ cần sửa config/faucets.json)
    const chainFaucets = faucetsForChainId(preset.chainId).length
      ? faucetsForChainId(preset.chainId)
      : hint.faucet ? [{ id: `legacy-${t.id}`, name: 'Faucet', url: hint.faucet, steps: hint.faucetSteps || '', cooldownHours: 24 }] : [];
    const faucetSteps = chainFaucets.map((f) => (f.steps ? `<br/>👉 <b>${esc(f.name)}</b>: ${esc(f.steps)}` : '')).join('');
    $('#step2Actions').innerHTML = `
      <button type="button" class="btn ${onRightChain ? 'btn-secondary' : 'btn-primary'} btn-sm" data-add-preset-net="${esc(preset.key)}">
        ${onRightChain ? `✅ Đang ở ${esc(preset.name)}` : `🦊 Thêm / Chuyển sang ${esc(preset.name)}`}
      </button>
      ${chainFaucets.length
        ? (addr
          ? chainFaucets.map((f) => faucetButton(f)).join('')
          : chainFaucets.map((f) => `<a class="btn btn-secondary btn-sm" href="${esc(f.url)}" target="_blank" rel="noreferrer">💧 ${esc(f.name)} ↗</a>`).join(''))
        : ''}
      <button type="button" class="btn btn-secondary btn-sm" data-step2-refresh="1">↻ Làm mới số liệu</button>
      ${expAddr ? `<a class="btn btn-secondary btn-sm" href="${esc(expAddr)}" target="_blank" rel="noreferrer">Xem ví trên Explorer ↗</a>` : ''}
    `;

    if (!addr) {
      $('#step2Stats').innerHTML = '';
      $('#step2Msg').innerHTML = `<div class="muted">Kết nối ví ở Bước 1 trước để kiểm tra số dư &amp; số giao dịch trên ${esc(preset.name)}.</div>`;
      $('#stepCard2').classList.remove('done');
    } else if (cached?.loading) {
      $('#step2Stats').innerHTML = '';
      $('#step2Msg').innerHTML = `<div class="muted">Đang đọc số liệu on-chain từ ${esc(preset.name)}…</div>`;
    } else if (cached && cached.ok && cached.addr === addr) {
      const hasGas = Number(cached.balance) >= (hint.minGas ?? 0.0002);
      $('#stepCard2').classList.toggle('done', hasGas);
      $('#step2Stats').innerHTML = `
        <div class="step-stat"><b>${esc(cached.balance)} ${esc(cached.symbol)}</b><span>Số dư trên ${esc(preset.name)}</span></div>
        <div class="step-stat"><b>${cached.txCount}</b><span>Giao dịch đã gửi (tx)</span></div>
        <div class="step-stat"><b>${cached.latencyMs}ms</b><span>Độ trễ RPC</span></div>
      `;
      const watching = state.faucetWatch && state.faucetWatch.toolId === t.id;
      $('#step2Msg').innerHTML = watching
        ? `<div class="warn-box">⏳ Đang chờ ${esc(preset.symbol)} từ faucet về ví… (tự kiểm tra mỗi 8 giây, tối đa 5 phút). Làm xong trên tab faucet là được, không cần quay lại bấm gì.${faucetSteps}</div>`
        : !hasGas && chainFaucets.length
          ? `<div class="warn-box">⚠️ Số dư thấp — bấm nút <strong>💧 faucet</strong> ở trên: địa chỉ ví được copy sẵn, faucet mở ở tab mới, bạn chỉ cần dán + giải captcha, web tự nhận biết khi token về.${faucetSteps}</div>`
          : '';
    } else if (cached && !cached.ok && cached.addr === addr) {
      $('#stepCard2').classList.remove('done');
      $('#step2Stats').innerHTML = '';
      $('#step2Msg').innerHTML = `<div class="warn-box">⚠️ Chưa đọc được RPC ${esc(preset.name)}: ${esc(cached.error || 'lỗi kết nối')}</div>`;
    } else {
      $('#stepCard2').classList.remove('done');
      $('#step2Stats').innerHTML = '';
      $('#step2Msg').innerHTML = `<div class="muted">Bấm <strong>↻ Làm mới số liệu</strong> để xem số dư &amp; tx hiện tại trên ${esc(preset.name)}.</div>`;
    }
  }

  // ---- BƯỚC 3: CHẠY NGAY + THAM SỐ GẬP GỌN ----
  const lastRunForTool = (state.data.toolRuns || []).find((r) => r.toolId === t.id && r.status === 'ok');
  $('#stepCard3').classList.toggle('done', Boolean(lastRunForTool));
  $('#step3Title').textContent = hint.group === 'farm' ? 'Chạy Farm ngay' : 'Chạy Tool ngay';

  $('#step3Actions').innerHTML = t.runningRunId
    ? `<button type="button" class="btn btn-danger" data-stop-run="${esc(t.runningRunId)}">■ Dừng đang chạy</button>`
    : canRunHere
      ? `
          <button type="button" class="btn btn-go" data-run-tool="${esc(t.id)}">${esc(hint.actionLabel)}</button>
          ${execution.dryRun ? `<button type="button" class="btn btn-secondary" data-dry-tool="${esc(t.id)}">Chạy thử (xem kế hoạch)</button>` : ''}
        `
      : `<button type="button" class="btn btn-secondary" disabled>${execution.walletInstalled ? 'Tool này chỉ chạy ở Local (npm start)' : 'Cần cài Asentum Wallet trước khi chạy'}</button>`;

  const paramsList = t.params || [];
  if (paramsList.length && canRunHere) {
    $('#step3ParamsDetails').classList.remove('hidden');
    $('#step3Params').setAttribute('data-tool-card', t.id);
    $('#step3Params').innerHTML = paramsList
      .map((p) => {
        const val = t.schedule?.params?.[p.key] ?? p.default ?? '';
        if (p.type === 'boolean') {
          return `<label class="row gap-8" style="flex-direction:row;align-items:center">
            <input type="checkbox" data-param="${esc(p.key)}" ${val ? 'checked' : ''} />
            <span>${esc(p.label)}</span>
          </label>`;
        }
        const isWalletParam = /wallet|address/i.test(p.key);
        return `<label>${esc(p.label)}
          <div class="row gap-8">
            <input class="input" type="${p.type === 'number' ? 'number' : 'text'}" data-param="${esc(p.key)}" value="${esc(val)}" />
            ${isWalletParam && execution.wallet !== 'asentum' && state.mm.connected ? `<button type="button" class="btn btn-secondary btn-sm" data-fill-mm="${esc(t.id)}" data-fill-key="${esc(p.key)}">🦊 Điền</button>` : ''}
          </div>
        </label>`;
      })
      .join('');
  } else {
    $('#step3ParamsDetails').classList.add('hidden');
    $('#step3Params').innerHTML = '';
  }

  // ---- BƯỚC 4: CHỈ HIỆN KHẢ NĂNG TOOL THỰC SỰ HỖ TRỢ ----
  $('#step4Hint').textContent = execution.cloudFarm
    ? 'Cloud dùng ví EVM riêng và backend Cloud Auto-Farm, không dùng extension đang kết nối.'
    : execution.localSchedule ? 'Có thể đặt lịch Local khi server đang chạy.' : 'Tool cần duyệt extension không hỗ trợ chạy không giám sát trên Node/Cloud.';
  if (!execution.cloudFarm) {
    const schedOn = !isPages && execution.localSchedule && Boolean(t.schedule?.enabled);
    $('#stepCard4').classList.toggle('done', schedOn);
    $('#step4Body').innerHTML = execution.localSchedule
      ? isPages ? '<p class="muted">Mở Airdpod bằng Local Server (npm start) để đặt lịch tool này. Không có backend Cloud cho tool.</p>'
        : `<div class="row gap-8 wrap">
            <button type="button" class="btn btn-secondary btn-sm" data-quick-sched="${esc(t.id)}" data-sched-val="1">Bật Local</button>
            <button type="button" class="btn btn-secondary btn-sm" data-quick-sched="${esc(t.id)}" data-sched-val="0">Tắt Local</button>
            <input type="number" min="5" class="input input-xs" id="step4Mins" value="${esc(t.schedule?.intervalMinutes || 60)}" />
            <span class="muted">phút · ${schedOn ? 'Local đang bật' : 'Local đang tắt'}</span>
          </div>`
      : '<p class="muted">Không hỗ trợ Auto-Run cho tool này. Chạy trực tiếp trong trình duyệt và duyệt từng yêu cầu ví; không tải private key lên web để thay thế.</p>';
    return;
  }
  const repo = parseRepoSlug(localStorage.getItem(LS_REPO) || 'phuclt093/Airdpod');
  const fs = state.farmStatus;
  const runs = state.cloudRuns?.runs || [];
  const latestRun = runs[0] || null;
  const isCloudRunning = latestRun && (latestRun.status === 'queued' || latestRun.status === 'in_progress');
  const cloudLive = Boolean(fs && fs.mode === 'live');
  const latestOk = latestRun && latestRun.status === 'completed' && latestRun.conclusion === 'success';

  const cloudRunsHtml = runs.length
    ? `<div class="row gap-8 wrap" style="margin-top:6px;font-size:12px">
        <span class="muted">Lịch sử Cloud gần nhất:</span>
        ${runs.slice(0, 3).map((r) => {
          const icon = r.status !== 'completed' ? '🟡' : r.conclusion === 'success' ? '🟢' : '🔴';
          const cls = r.status !== 'completed' ? 'badge-warn' : r.conclusion === 'success' ? 'badge-ok' : 'badge-err';
          const timeTxt = r.createdAt ? new Date(r.createdAt).toLocaleString('vi-VN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
          return `<a class="badge ${cls}" href="${esc(r.htmlUrl)}" target="_blank" rel="noreferrer" style="text-decoration:none">${icon} #${r.runNumber} (${esc(timeTxt)}) ↗</a>`;
        }).join('')}
      </div>`
    : '';

  if (!isPages && execution.localSchedule) {
    const schedOn = Boolean(t.schedule?.enabled);
    const mins = t.schedule?.intervalMinutes || 60;
    $('#stepCard4').classList.toggle('done', schedOn || cloudLive);
    $('#step4Body').innerHTML = `
      <div class="row gap-8 wrap">
        <button type="button" class="btn btn-primary btn-sm" id="btnOpenAutoSetup">☁️ Tự động cài Cloud (1 bấm)</button>
        <button type="button" class="btn btn-secondary btn-sm" data-quick-sched="${esc(t.id)}" data-sched-val="1">Bật Local</button>
        <button type="button" class="btn btn-secondary btn-sm" data-quick-sched="${esc(t.id)}" data-sched-val="0">Tắt Local</button>
        <input type="number" min="5" class="input input-xs" id="step4Mins" value="${esc(mins)}" />
        <span class="muted">phút</span>
        <span class="badge ${schedOn ? 'badge-ok' : ''}">${schedOn ? `✅ Local (${mins}p)` : 'Local tắt'}</span>
      </div>
      ${cloudRunsHtml}
    `;
  } else {
    $('#stepCard4').classList.toggle('done', Boolean(cloudLive || latestOk));
    const badgeCls = isCloudRunning ? 'badge-warn' : (cloudLive || latestOk) ? 'badge-ok' : 'badge-primary';
    const badgeTxt = isCloudRunning
      ? '🟡 Cloud đang chạy...'
      : cloudLive
        ? `✅ Cloud Live (${fs.totalTxs || 0} tx)`
        : latestOk
          ? '🟢 Cloud đã kích hoạt'
          : '☁️ Chưa bật Cloud (0$ GitHub Actions)';
    const statusLine = fs?.ranAt
      ? `Báo cáo gần nhất: ${new Date(fs.ranAt).toLocaleString('vi-VN')} · Chế độ: ${fs.mode} · ${fs.totalTxs || 0} tx${fs.walletMasked ? ` · Ví ${fs.walletMasked}` : ''}`
      : 'Cài 1 lần duy nhất ngay trên web — không cần mở máy tính, Cloud tự chạy 08:00–10:30 sáng mỗi ngày (0$).';
    const lowList = (fs?.lowBalance || [])
      .map((l) => `<a href="${esc(l.faucetUrl || '#')}" target="_blank" rel="noreferrer">${esc(l.name)} ↗</a>`)
      .join(' · ');
    $('#step4Body').innerHTML = `
      <div class="row gap-8 wrap">
        <button type="button" class="btn btn-primary btn-sm" id="btnOpenAutoSetup">☁️ Tự động cài Cloud (1 bấm)</button>
        <button type="button" class="btn btn-secondary btn-sm" id="btnRefreshCloudRuns">${state.cloudRuns.loading ? '⟳ Đang tải...' : '↻ Cập nhật Cloud'}</button>
        <a class="btn btn-secondary btn-sm" href="https://github.com/${esc(repo)}/actions/workflows/daily-farm.yml" target="_blank" rel="noreferrer">GitHub Actions ↗</a>
        <span class="badge ${badgeCls}">${esc(badgeTxt)}</span>
      </div>
      <div class="muted">${esc(statusLine)}</div>
      ${cloudRunsHtml}
      ${lowList ? `<div class="muted">⚠️ Sắp hết gas trên ví Cloud, xin faucet: ${lowList}</div>` : ''}
    `;
  }
}

// ---- TAB 1: KÈO & DÒ KÈO — 1 danh sách kèo thống nhất (testnet + làm tay + chờ TGE) ----
const CURATED_SOURCES = new Set(['free-testnet', 'watch', 'tge']);
const COST_BADGE = {
  free: ['badge-ok', '🟢 Free 0$'],
  condition: ['badge-warn', '🟡 Free có điều kiện'],
  capital: ['badge-err', '🔴 Cần vốn'],
  unknown: ['', '❔ Chưa rõ chi phí'],
  dead: ['badge-err', '☠️ Đã đóng'],
};
const costBadge = (cost) => {
  const [cls, label] = COST_BADGE[cost?.level] || COST_BADGE.unknown;
  return `<span class="badge ${cls}">${label}</span>`;
};
const faucetsForKeo = (it) => faucetList().filter((f) => f.network === it.network || (it.chainId && f.chainId !== null && Number(f.chainId) === Number(it.chainId)));
const liveTgeLabel = (it) => (state.tgeStatus?.items || []).find((x) => x.id === it.tgeId)?.tgeLabel || it.tgeLabel || '';

function keoMatches(it, filter, q) {
  if (q && !`${it.name} ${it.category} ${it.description} ${(it.howTo || []).join(' ')}`.toLowerCase().includes(q)) return false;
  const level = it.cost?.level || 'unknown';
  if (filter === 'tge') return it.source === 'tge' || level === 'capital';
  if (level === 'dead' || it.source === 'tge') return false; // các bộ lọc còn lại chỉ hiện kèo đang chạy
  if (filter === 'fresh') return Boolean(it.startedAt) && it.ageDays <= 120;
  if (filter === 'free') return level === 'free';
  if (filter === 'tool') return Boolean(it.tool) || Boolean(it.cloudFarm);
  return true;
}

function renderKeoCard(it) {
  const tool = it.tool ? (state.data.tools || []).find((t) => t.id === it.tool) : null;
  const preset = it.chainId ? CHAIN_PRESETS.find((c) => Number(c.chainId) === Number(it.chainId)) : null;
  const faucets = faucetsForKeo(it);
  const tge = liveTgeLabel(it);
  const need = it.cost?.need || [];
  return `
    <div class="radar-card keo-card ${it.cost?.level === 'dead' ? 'keo-dead' : ''}">
      <div class="row between gap-8">
        <strong>${esc(it.name)}</strong>
        ${costBadge(it.cost)}
      </div>
      <div class="row gap-8 wrap">
        ${it.startedAt ? `<span class="badge ${it.ageDays <= 90 ? 'badge-ok' : it.ageDays > 365 ? 'badge-err' : ''}">🚀 Mở ${esc(it.startedAt)} (${it.ageDays} ngày)</span>` : ''}
        ${tge ? `<span class="badge">${esc(tge)}</span>` : ''}
        ${it.tool ? '<span class="badge badge-primary">🚜 Có tool</span>' : it.cloudFarm ? '<span class="badge badge-primary">☁️ Cloud tự farm</span>' : ''}
        ${it.unverified ? '<span class="badge badge-warn">❓ Chưa xác minh nguồn</span>' : ''}
        ${it.status === 'between-seasons' ? '<span class="badge badge-warn">⏸️ Giữa 2 mùa – chờ phase mới</span>' : ''}
        ${it.stale ? '<span class="badge badge-warn">⚠️ Dữ liệu cũ</span>' : ''}
      </div>
      ${need.length ? `<div class="warn-box">${it.cost.level === 'condition' ? '🟡 <b>Điều kiện:</b>' : it.cost.level === 'capital' ? '🔴 <b>Cần vốn:</b>' : '❔'} ${need.map(esc).join(' · ')}</div>` : ''}
      ${(it.missing || []).length ? `<div class="muted">⚠️ Còn thiếu: ${it.missing.map(esc).join(', ')}</div>` : ''}
      <details class="keo-details">
        <summary>📖 Cách làm${(it.howTo || []).length ? ` (${it.howTo.length} bước)` : ''} & ghi chú</summary>
        ${(it.howTo || []).length ? `<ol class="keo-steps">${it.howTo.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : ''}
        ${it.description ? `<p class="muted">${esc(it.description)}</p>` : ''}
        ${it.tgeNote && it.tgeNote !== it.description ? `<p class="muted">🚀 ${esc(it.tgeNote)}</p>` : ''}
      </details>
      ${faucets.length ? `<div class="row gap-8 wrap">${faucets.map((f) => faucetButton(f)).join('')}</div>` : ''}
      <div class="card-foot wrap">
        <div class="links-row">
          ${it.url ? `<a href="${esc(it.url)}" target="_blank" rel="noreferrer">Website ↗</a>` : ''}
          ${it.twitter ? `<a href="${esc(it.twitter)}" target="_blank" rel="noreferrer">X ↗</a>` : ''}
        </div>
        <div class="row gap-8 wrap">
          ${preset && it.cost?.level !== 'dead' ? `<button class="btn btn-secondary btn-sm" data-add-preset-net="${esc(preset.key)}" title="Thêm mạng ${esc(preset.name)} vào MetaMask">🦊 + Mạng</button>` : ''}
          ${tool ? `<button class="btn btn-primary btn-sm" data-open-tool="${esc(tool.id)}">🚜 Mở tool</button>` : ''}
          <button class="btn btn-secondary btn-sm" data-track-radar="${esc(it.id)}">+ Theo dõi</button>
          ${!tool && it.cost?.level !== 'dead' ? `<button class="btn btn-secondary btn-sm" data-propose-radar="${esc(it.id)}">🛠️ Đề xuất tool</button>` : ''}
        </div>
      </div>
    </div>`;
}

function renderScanCard(it) {
  const tierCls = it.tier === 'S' ? 'tier-s' : it.tier === 'A' ? 'tier-a' : 'tier-b';
  const money = [];
  if (it.raisedMillions > 0) money.push(`<span class="badge badge-warn">💰 $${it.raisedMillions}M${it.round ? ` · ${esc(it.round)}` : ''}</span>`);
  if (it.tvl > 0) money.push(`<span class="badge">TVL $${(it.tvl / 1e6).toFixed(1)}M</span>`);
  if (typeof it.change7d === 'number') money.push(`<span class="badge ${it.change7d >= 0 ? 'badge-ok' : 'badge-err'}">7d: ${it.change7d >= 0 ? '+' : ''}${it.change7d}%</span>`);
  return `
    <div class="radar-card">
      <div class="row between gap-8">
        <strong>${esc(it.name)}</strong>
        <span class="badge ${tierCls}">Tier ${esc(it.tier)} · ${it.score}đ</span>
      </div>
      <div class="row gap-8 wrap">
        <span class="badge badge-err">🔴 Thường cần vốn</span>
        <span class="badge badge-primary">${esc(it.category)}</span>
        ${money.join('')}
        ${(it.chains || []).slice(0, 3).map((c) => `<span class="badge">${esc(c)}</span>`).join('')}
      </div>
      ${(it.reasons || []).length ? `<ul class="reasons-list">${it.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
      ${it.description ? `<p class="muted">${esc(it.description)}</p>` : ''}
      <div class="card-foot wrap">
        <div class="links-row">
          ${it.url ? `<a href="${esc(it.url)}" target="_blank" rel="noreferrer">Website ↗</a>` : ''}
          ${it.twitter ? `<a href="${esc(it.twitter)}" target="_blank" rel="noreferrer">X ↗</a>` : ''}
        </div>
        <div class="row gap-8 wrap">
          <button class="btn btn-secondary btn-sm" data-track-radar="${esc(it.id)}">+ Theo dõi</button>
          <button class="btn btn-secondary btn-sm" data-propose-radar="${esc(it.id)}">🛠️ Đề xuất tool</button>
        </div>
      </div>
    </div>`;
}

function renderRadar() {
  const feed = state.radarFeed || { items: [], generatedAt: null };
  const q = ($('#radarSearch').value || '').trim().toLowerCase();
  const filter = $('#radarTagFilter').value;
  const all = feed.items || [];
  const curated = all.filter((it) => CURATED_SOURCES.has(it.source));
  const scanned = all.filter((it) => !CURATED_SOURCES.has(it.source));

  const running = curated.filter((it) => it.source !== 'tge' && it.cost?.level !== 'dead');
  const count = (lv) => running.filter((it) => it.cost?.level === lv).length;
  $('#keoMeta').textContent = feed.generatedAt
    ? `${running.length} kèo đang chạy · ${count('free')} Free 0$ · ${count('condition')} có điều kiện · ${running.filter((it) => (it.missing || []).length).length} còn thiếu thông tin · cập nhật ${new Date(feed.generatedAt).toLocaleString('vi-VN')}`
    : 'Chưa có dữ liệu — bấm ⟳ Cập nhật.';

  const items = curated.filter((it) => keoMatches(it, filter, q)).sort((a, b) => b.score - a.score);
  $('#radarResults').innerHTML = items.length
    ? items.map(renderKeoCard).join('')
    : `<p class="muted">Không có kèo nào khớp bộ lọc này. Thử chọn <strong>📋 Tất cả kèo đang chạy</strong>.</p>`;

  // Phần dò tự động DeFiLlama (gập lại mặc định)
  const sq = ($('#scanSearch')?.value || '').trim().toLowerCase();
  const scanItems = scanned.filter((it) => !sq || `${it.name} ${it.category} ${(it.chains || []).join(' ')}`.toLowerCase().includes(sq));
  if ($('#scanCount')) $('#scanCount').textContent = String(scanned.length);
  if ($('#radarMeta')) $('#radarMeta').textContent = feed.generatedAt ? `Quét từ DeFiLlama lúc ${new Date(feed.generatedAt).toLocaleString('vi-VN')} — dự án chưa có token, xếp theo điểm.` : '';
  if ($('#scanResults')) $('#scanResults').innerHTML = scanItems.map(renderScanCard).join('') || '<p class="muted">Không có dự án nào.</p>';
}

function renderFaucets() {
  const reg = faucetList();
  if (reg.length) {
    const addr = activeWalletForTools();
    const netName = (f) =>
      (state.radarFeed?.items || []).find((i) => i.id === `rad_${f.network}`)?.name
      || CHAIN_PRESETS.find((c) => Number(c.chainId) === Number(f.chainId))?.name
      || f.network;
    const sorted = reg.slice().sort((a, b) => faucetCooldownLeft(a) - faucetCooldownLeft(b) || netName(a).localeCompare(netName(b)));
    const ready = reg.filter((f) => !faucetCooldownLeft(f)).length;
    $('#faucetsGrid').innerHTML = `
      <div class="muted" style="grid-column:1/-1">
        ${addr ? `Ví nhận: <code>${esc(addr)}</code> · ` : '⚠️ Kết nối MetaMask để nút faucet tự copy địa chỉ & tự theo dõi tiền về · '}
        <b>${ready}/${reg.length}</b> faucet đang xin được. Đếm ngược tính từ lần bấm gần nhất trên máy này.
      </div>
      ${sorted.map((f) => {
        const left = faucetCooldownLeft(f);
        return `
        <div class="radar-card">
          <div class="row between gap-8">
            <strong>${esc(f.name)}</strong>
            <span class="badge ${left ? '' : 'badge-ok'}">${left ? `⏳ Xin lại sau ${fmtLeft(left)}` : '✅ Xin được'}</span>
          </div>
          <div class="row gap-8 wrap">
            <span class="badge badge-primary">${esc(netName(f))}</span>
            ${f.amount ? `<span class="badge">${esc(f.amount)}</span>` : ''}
            <span class="badge">⏱ ${esc(String(f.cooldownHours))}h/lần</span>
            ${f.auto?.type === 'rpc-method' ? '<span class="badge badge-ok">⚡ Tự động, không captcha</span>'
              : f.auto ? '<span class="badge badge-warn">🤖 Cloud tự xin (cần key)</span>'
                : f.captcha ? '<span class="badge">🧩 Có captcha – xin tay</span>' : ''}
          </div>
          ${f.requirement ? `<div class="${/ETH|mainnet|GPU|mã mời/i.test(f.requirement) ? 'warn-box' : 'muted'}">📋 Điều kiện: ${esc(f.requirement)}</div>` : ''}
          ${f.steps ? `<p class="muted">${esc(f.steps)}</p>` : ''}
          <div class="card-foot wrap">
            <a href="${esc(f.url)}" target="_blank" rel="noreferrer">Mở trang ↗</a>
            ${faucetButton(f, { short: true })}
          </div>
        </div>`;
      }).join('')}`;
    return;
  }
  const faucets = state.data.faucets || state.radarFeed?.faucets || [];
  $('#faucetsGrid').innerHTML = faucets
    .map(
      (f) => `
      <div class="radar-card">
        <div class="row between gap-8">
          <strong>${esc(f.name)}</strong>
          <span class="badge badge-primary">${esc(f.chain)}</span>
        </div>
        <p class="muted">${esc(f.note)}</p>
        <a href="${esc(f.url)}" target="_blank" rel="noreferrer">Mở trang Faucet ↗</a>
      </div>`,
    )
    .join('');
}

// ---- TAB 2: DAILY ----
function renderDaily() {
  const { airdrops, completionsToday, wallets, tools, streak, toolProposals } = state.data;
  const activeAirdrops = airdrops.filter((a) => a.status === 'Đang cày');
  const allTasks = activeAirdrops.flatMap((a) =>
    (a.tasks || []).map((t) => ({ ...t, airdropId: a.id, airdropName: a.name, done: Boolean(completionsToday[t.id]) })),
  );
  const doneCount = allTasks.filter((t) => t.done).length;
  const pct = allTasks.length ? Math.round((doneCount / allTasks.length) * 100) : 0;

  $('#kpiGrid').innerHTML = `
    <div class="kpi">
      <div class="kpi-label">Kèo đang cày</div>
      <div class="kpi-val">${activeAirdrops.length}</div>
      <div class="kpi-sub">Tổng ${airdrops.length} kèo đã lưu</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Tiến độ hôm nay</div>
      <div class="kpi-val">${doneCount} / ${allTasks.length}</div>
      <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Chuỗi chăm chỉ (Streak)</div>
      <div class="kpi-val">🔥 ${streak} ngày</div>
      <div class="kpi-sub">Giữ đều mỗi ngày 1–2 tx thật</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Đề xuất Tool & Plugin</div>
      <div class="kpi-val">${(toolProposals || []).length} đề xuất · ${tools.length} tool</div>
      <div class="kpi-sub">${wallets.length} ví phụ đang theo dõi</div>
    </div>
  `;

  const filter = $('#dailyFilter').value;
  const container = $('#dailyList');
  if (!activeAirdrops.length) {
    container.innerHTML = `<p class="muted">Chưa có kèo nào ở trạng thái "Đang cày". Qua tab <strong>Radar</strong> bấm <strong>+ Theo dõi</strong> hoặc bấm <strong>+ Thêm kèo</strong>!</p>`;
    return;
  }

  let html = '';
  for (const air of activeAirdrops) {
    const tasks = (air.tasks || [])
      .map((t) => ({ ...t, done: Boolean(completionsToday[t.id]) }))
      .filter((t) => (filter === 'all' ? true : filter === 'done' ? t.done : !t.done));
    if (!tasks.length) continue;

    html += `
      <div class="daily-group">
        <div class="daily-group-head">
          <div class="row gap-8 wrap">
            <strong>${esc(air.name)}</strong>
            <span class="badge badge-primary">${esc(air.category)}</span>
            <span class="badge">${esc(air.chain)}</span>
          </div>
          <div class="links-row">
            ${air.appUrl ? `<a href="${esc(air.appUrl)}" target="_blank" rel="noreferrer">Mở App ↗</a>` : ''}
            ${air.faucetUrl ? `<a href="${esc(air.faucetUrl)}" target="_blank" rel="noreferrer">Faucet ↗</a>` : ''}
          </div>
        </div>
        ${tasks
          .map(
            (t) => `
          <div class="task-item ${t.done ? 'done' : ''}">
            <label class="task-left">
              <input type="checkbox" data-toggle-task="${esc(t.id)}" ${t.done ? 'checked' : ''} />
              <span class="task-title">${esc(t.title)}</span>
              <span class="badge">${t.frequency === 'weekly' ? 'Tuần' : t.frequency === 'once' ? '1 lần' : 'Hằng ngày'}</span>
            </label>
            ${t.url ? `<a class="btn btn-secondary btn-sm" href="${esc(t.url)}" target="_blank" rel="noreferrer">Làm ngay ↗</a>` : ''}
          </div>`,
          )
          .join('')}
      </div>
    `;
  }

  container.innerHTML = html || `<p class="muted">🎉 Không còn nhiệm vụ nào trong bộ lọc này!</p>`;
}

// ---- TAB 3: AIRDROPS ----
function renderAirdrops() {
  const q = ($('#airdropSearch').value || '').trim().toLowerCase();
  const stFilter = $('#airdropStatusFilter').value;
  const list = state.data.airdrops.filter((a) => {
    if (stFilter !== 'all' && a.status !== stFilter) return false;
    if (q && !`${a.name} ${a.chain} ${a.category} ${a.notes}`.toLowerCase().includes(q)) return false;
    return true;
  });

  if (!list.length) {
    $('#airdropsGrid').innerHTML = `<p class="muted">Chưa có kèo nào. Bạn có thể chọn nhanh từ tab <strong>Radar</strong> hoặc bấm <strong>+ Thêm kèo mới</strong>.</p>`;
    return;
  }

  $('#airdropsGrid').innerHTML = list
    .map((a) => {
      const prioCls = a.priority === 'Cao' ? 'badge-warn' : a.priority === 'Vui' ? 'badge-primary' : '';
      const stCls = a.status === 'Đang cày' ? 'badge-ok' : a.status === 'Đã Claim' ? 'badge-primary' : '';
      return `
        <div class="airdrop-card">
          <div class="row between gap-8">
            <h3>${esc(a.name)}</h3>
            <span class="badge ${stCls}">${esc(a.status)}</span>
          </div>
          <div class="row gap-8 wrap">
            <span class="badge badge-primary">${esc(a.category)}</span>
            <span class="badge">${esc(a.chain)}</span>
            <span class="badge ${prioCls}">Ưu tiên: ${esc(a.priority)}</span>
            <span class="badge">${esc(a.cost || 'Free')}</span>
          </div>
          ${a.notes ? `<p class="muted">${esc(a.notes)}</p>` : ''}
          <div class="muted">📋 ${(a.tasks || []).length} nhiệm vụ</div>
          <div class="links-row">
            ${a.appUrl ? `<a href="${esc(a.appUrl)}" target="_blank" rel="noreferrer">App ↗</a>` : ''}
            ${a.faucetUrl ? `<a href="${esc(a.faucetUrl)}" target="_blank" rel="noreferrer">Faucet ↗</a>` : ''}
            ${a.docsUrl ? `<a href="${esc(a.docsUrl)}" target="_blank" rel="noreferrer">Docs/X ↗</a>` : ''}
          </div>
          <div class="card-foot wrap">
            <button class="btn btn-primary btn-sm" data-propose-airdrop="${esc(a.id)}">🛠️ Đề xuất Tool</button>
            <div class="row gap-8">
              <button class="btn btn-secondary btn-sm" data-edit-airdrop="${esc(a.id)}">Sửa</button>
              <button class="btn btn-danger btn-sm" data-del-airdrop="${esc(a.id)}">Xóa</button>
            </div>
          </div>
        </div>
      `;
    })
    .join('');
}

// ---- TAB 4: WALLETS & NETWORKS ----
async function browserRpcScan(wallet, networks) {
  const matching = networks.filter((n) => n.enabled !== false && n.kind === wallet.kind);
  const stats = {};
  for (const net of matching) {
    const started = Date.now();
    try {
      const rpcReq = async (method, params) => {
        const res = await fetch(net.rpcUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        });
        const j = await res.json();
        if (j.error) throw new Error(j.error.message || 'RPC error');
        return j.result;
      };
      if (wallet.kind === 'solana') {
        const bal = await rpcReq('getBalance', [wallet.address]);
        const sigs = await rpcReq('getSignaturesForAddress', [wallet.address, { limit: 100 }]);
        stats[net.id] = {
          networkId: net.id,
          networkName: net.name,
          symbol: net.symbol || 'SOL',
          ok: true,
          balance: (Number(bal?.value || 0) / 1e9).toFixed(4),
          txCount: Array.isArray(sigs) ? sigs.length : 0,
          latencyMs: Date.now() - started,
          explorerAddressUrl: `https://explorer.solana.com/address/${wallet.address}?cluster=devnet`,
        };
      } else {
        const [balHex, txHex] = await Promise.all([
          rpcReq('eth_getBalance', [wallet.address, 'latest']),
          rpcReq('eth_getTransactionCount', [wallet.address, 'latest']),
        ]);
        stats[net.id] = {
          networkId: net.id,
          networkName: net.name,
          symbol: net.symbol || 'ETH',
          ok: true,
          balance: (Number(BigInt(balHex || '0x0')) / 1e18).toFixed(5),
          txCount: Number(BigInt(txHex || '0x0')),
          latencyMs: Date.now() - started,
          explorerAddressUrl: net.explorerUrl ? `${net.explorerUrl.replace(/\/+$/, '')}/address/${wallet.address}` : '',
        };
      }
    } catch (err) {
      stats[net.id] = {
        networkId: net.id,
        networkName: net.name,
        symbol: net.symbol || 'ETH',
        ok: false,
        error: err?.message || 'CORS / Lỗi RPC',
        latencyMs: Date.now() - started,
      };
    }
  }
  return stats;
}

function renderWallets() {
  const { wallets, networks } = state.data;
  if (!wallets.length) {
    $('#walletsList').innerHTML = `<p class="muted">Chưa có ví nào. Nhập địa chỉ ví public ở trên để bắt đầu theo dõi.</p>`;
  } else {
    $('#walletsList').innerHTML = wallets
      .map((w) => {
        const statsEntries = Object.values(w.stats || {});
        return `
          <div class="wallet-card">
            <div class="row between wrap gap-8">
              <div>
                <strong>${esc(w.label)}</strong>
                <span class="badge badge-primary">${w.kind.toUpperCase()}</span>
                <div class="muted"><code>${esc(w.address)}</code></div>
              </div>
              <div class="row gap-8">
                <button class="btn btn-secondary btn-sm" data-scan-wallet="${esc(w.id)}">⟳ Quét On-chain</button>
                <button class="btn btn-danger btn-sm" data-del-wallet="${esc(w.id)}">Xóa</button>
              </div>
            </div>
            <div class="wallet-stats">
              ${
                statsEntries.length
                  ? statsEntries
                      .map((st) =>
                        st.ok
                          ? `<div class="stat-chip">
                              <div class="row between"><strong>${esc(st.networkName)}</strong><span class="badge badge-ok">${st.latencyMs}ms</span></div>
                              <div style="margin-top:4px">💰 <strong>${esc(st.balance)} ${esc(st.symbol)}</strong> · 🧾 <strong>${st.txCount}${esc(st.txCountNote || '')} tx</strong></div>
                              ${st.explorerAddressUrl ? `<a href="${esc(st.explorerAddressUrl)}" target="_blank" rel="noreferrer">Xem Explorer ↗</a>` : ''}
                            </div>`
                          : `<div class="stat-chip">
                              <div class="row between"><strong>${esc(st.networkName)}</strong><span class="badge badge-err">Lỗi</span></div>
                              <div class="muted" style="margin-top:4px">${esc(st.error)}</div>
                            </div>`,
                      )
                      .join('')
                  : `<div class="muted">Chưa quét dữ liệu on-chain. Bấm "Quét On-chain" để kiểm tra.</div>`
              }
            </div>
          </div>
        `;
      })
      .join('');
  }

  $('#networksList').innerHTML = networks
    .map(
      (n) => `
      <div class="net-card">
        <div style="flex:1">
          <strong>${esc(n.name)}</strong> <span class="badge">${n.kind.toUpperCase()}</span>${n.chainId ? ` <span class="badge">ID ${n.chainId}</span>` : ''}
          <div class="muted" style="word-break:break-all;margin:3px 0">${esc(n.rpcUrl)}</div>
          <div class="row gap-8 wrap" style="margin-top:4px">
            ${n.kind === 'evm' && n.chainId ? `<button class="btn btn-secondary btn-sm" data-add-mm-net="${esc(n.id)}">🦊 Thêm/Đổi trên MetaMask</button>` : ''}
            ${n.faucetUrl ? `<a href="${esc(n.faucetUrl)}" target="_blank" rel="noreferrer">Faucet ↗</a>` : ''}
          </div>
        </div>
        <button class="icon-btn" title="Xóa mạng" data-del-net="${esc(n.id)}">✕</button>
      </div>`,
    )
    .join('');
}

function appendTerminalLog(entry) {
  const term = $('#logTerminal');
  const div = document.createElement('div');
  div.className = `log-line log-${entry.level || 'info'}`;
  const ts = (entry.ts || new Date().toISOString()).slice(11, 19);
  div.innerHTML = `<span class="log-ts">[${esc(ts)}]</span>${esc(entry.message)}`;
  term.appendChild(div);
  term.scrollTop = term.scrollHeight;
}

function readToolParams(toolId) {
  const card = document.querySelector(`[data-tool-card="${CSS.escape(toolId)}"]`);
  if (!card) return {};
  const params = {};
  card.querySelectorAll('[data-param]').forEach((inp) => {
    params[inp.dataset.param] = inp.type === 'checkbox' ? inp.checked : inp.value;
  });
  return params;
}

// ---- PROPOSAL MODAL ----
function buildProposalPrompt(f) {
  const name = f.elements.projectName.value.trim() || '<Tên kèo>';
  const chain = f.elements.chain.value.trim() || 'EVM';
  const cat = f.elements.category.value.trim() || 'Testnet';
  const url = f.elements.url.value.trim();
  const goal = f.elements.goal.value;
  const notes = f.elements.notes.value.trim();
  return [
    `📁 Airdpod — Đề xuất viết tool plugin mới cho kèo: ${name}`,
    `- Phân loại / Chain: ${cat} | ${chain}`,
    url ? `- Link dự án: ${url}` : null,
    `- Mục tiêu tool: ${goal}`,
    notes ? `- Ghi chú thêm:\n${notes}` : null,
    `Yêu cầu bắt buộc về CHI PHÍ: tool phải giữ đúng mức chi phí ghi ở trên. Kèo "🟢 Free 0$" thì tool KHÔNG được yêu cầu nạp, giữ hay tiêu tài sản mainnet. Kèo "🟡 có điều kiện" thì tool phải kiểm tra điều kiện trước và ghi rõ trong log/mô tả (vd "faucet cần ví giữ ≥ 0.01 ETH mainnet"), đồng thời gợi ý cách làm miễn phí nếu có. Không âm thầm thêm bước tốn phí. Nếu phát hiện kèo thực ra cần vốn thì dừng lại và báo mình thay vì viết tool.`,
    `Hãy giúp mình tạo file plugin trong Airdpod/tools/ tương thích với Airdpod Tool Runner (không bypass CAPTCHA, chỉ dùng ví phụ/testnet), cập nhật config/free-testnets.json (cost, howTo, tool) và config/faucets.json (kèm requirement).`,
  ]
    .filter(Boolean)
    .join('\n');
}

function openProposalModal(prefill = {}) {
  const f = $('#proposalForm');
  f.reset();
  f.elements.projectName.value = prefill.projectName || '';
  f.elements.chain.value = prefill.chain || '';
  f.elements.category.value = prefill.category || '';
  f.elements.url.value = prefill.url || '';
  if (prefill.goal) f.elements.goal.value = prefill.goal;
  f.elements.notes.value = prefill.notes || '';
  $('#proposalPromptPreview').value = buildProposalPrompt(f);
  $('#proposalModal').classList.remove('hidden');
}

// ---- AIRDROP MODAL ----
function addTaskRow(task = { title: '', frequency: 'daily', url: '' }) {
  const row = document.createElement('div');
  row.className = 'task-edit-row';
  row.innerHTML = `
    <input class="input" data-task-id="${esc(task.id || '')}" data-task-title placeholder="Tên nhiệm vụ (vd: Swap testnet)" value="${esc(task.title || '')}" />
    <select class="input input-xs" data-task-freq>
      <option value="daily" ${task.frequency === 'daily' ? 'selected' : ''}>Hằng ngày</option>
      <option value="weekly" ${task.frequency === 'weekly' ? 'selected' : ''}>Hằng tuần</option>
      <option value="once" ${task.frequency === 'once' ? 'selected' : ''}>1 lần</option>
    </select>
    <input class="input" data-task-url placeholder="Link task (tùy chọn)" value="${esc(task.url || '')}" />
    <button type="button" class="icon-btn" title="Xóa dòng">✕</button>
  `;
  row.querySelector('.icon-btn').addEventListener('click', () => row.remove());
  $('#taskRows').appendChild(row);
}

function openAirdropModal(airdrop = null) {
  const form = $('#airdropForm');
  form.reset();
  $('#taskRows').innerHTML = '';
  $('#airdropModalTitle').textContent = airdrop ? `Sửa kèo: ${airdrop.name}` : 'Thêm kèo Airdrop mới';
  form.elements.id.value = airdrop?.id || '';
  form.elements.name.value = airdrop?.name || '';
  form.elements.category.value = airdrop?.category || 'Testnet';
  form.elements.chain.value = airdrop?.chain || 'EVM';
  form.elements.priority.value = airdrop?.priority || 'Trung bình';
  form.elements.status.value = airdrop?.status || 'Đang cày';
  form.elements.cost.value = airdrop?.cost || 'Free (0$)';
  form.elements.appUrl.value = airdrop?.appUrl || '';
  form.elements.faucetUrl.value = airdrop?.faucetUrl || '';
  form.elements.docsUrl.value = airdrop?.docsUrl || '';
  form.elements.notes.value = airdrop?.notes || '';
  const tasks = airdrop?.tasks?.length ? airdrop.tasks : [{ title: 'Tương tác / check-in hằng ngày', frequency: 'daily', url: airdrop?.appUrl || '' }];
  tasks.forEach(addTaskRow);
  $('#airdropModal').classList.remove('hidden');
}

// ---- SSE REALTIME (Local mode only) ----
function connectSSE() {
  if (state.mode !== 'local') return;
  const es = new EventSource('/api/events');
  es.onopen = () => {
    $('#sseStatus').textContent = '🟢 Đã kết nối luồng log realtime';
  };
  es.onerror = () => {
    if (state.mode === 'local') {
      $('#sseStatus').textContent = '🟠 Đang thử kết nối lại luồng log...';
    } else {
      es.close();
    }
  };
  es.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'log' && msg.entry) appendTerminalLog(msg.entry);
      else if (msg.type === 'run:start' || msg.type === 'run:end') refreshState().catch(() => {});
    } catch {
      // ignore
    }
  };
}

function triggerCloudPush() {
  if (cloudSync && cloudSync.isSignedIn()) {
    cloudSync.schedulePush();
  }
}

async function applyImportedSnapshot(cloudData) {
  if (!state.data) return;
  const normalized = {
    airdrops: Array.isArray(cloudData.airdrops) ? cloudData.airdrops : state.data.airdrops,
    wallets: Array.isArray(cloudData.wallets) ? cloudData.wallets : state.data.wallets,
    networks: Array.isArray(cloudData.networks) ? cloudData.networks : state.data.networks,
    completions: cloudData.completions && typeof cloudData.completions === 'object' ? cloudData.completions : (state.data.completions || {}),
    toolProposals: Array.isArray(cloudData.toolProposals) ? cloudData.toolProposals : (state.data.toolProposals || []),
  };

  if (state.mode === 'pages') {
    state.data.airdrops = normalized.airdrops;
    state.data.wallets = normalized.wallets;
    state.data.networks = normalized.networks;
    state.data.completions = normalized.completions;
    state.data.completionsToday = normalized.completions[state.data.today] || {};
    state.data.toolProposals = normalized.toolProposals;
    state.data.streak = computeLocalStreak(normalized.completions);
    savePagesLocalState();
    renderAll();
  } else {
    await api('/api/sync/import', { method: 'POST', body: JSON.stringify(normalized) });
    await refreshState();
  }
}

function renderCloudUi() {
  const c = state.cloud;
  const btn = $('#btnCloudSync');
  const { config, source } = getSavedFirebaseConfig();

  if (c.user) {
    const shortName = c.user.displayName.split(' ')[0].slice(0, 14);
    const icon = c.status === 'syncing' ? '⟳' : c.status === 'error' ? '⚠️' : '☁️';
    btn.textContent = `${icon} ${shortName}`;
    btn.classList.toggle('synced', c.status === 'synced');
    $('#cloudUserTitle').textContent = `Đã đăng nhập: ${c.user.displayName} (${c.user.email})`;
    $('#cloudStatusMsg').textContent = c.updatedAt
      ? `${c.message} · Lần cuối: ${new Date(c.updatedAt).toLocaleTimeString('vi-VN')}`
      : c.message;
    $('#cloudSignedInActions').classList.remove('hidden');
    $('#cloudSignedOutActions').classList.add('hidden');
    $('#cloudSetupBox').classList.add('hidden');
  } else if (config) {
    btn.textContent = '☁️ Đăng nhập Google';
    btn.classList.remove('synced');
    $('#cloudUserTitle').textContent = `Firebase đã sẵn sàng (${config.projectId} · ${source === 'file' ? 'từ firebase-config.js' : 'từ trình duyệt'})`;
    $('#cloudStatusMsg').textContent = c.message || 'Bấm nút bên dưới để đăng nhập Google và tự động đồng bộ đa máy.';
    $('#cloudSignedInActions').classList.add('hidden');
    $('#cloudSignedOutActions').classList.remove('hidden');
    $('#cloudSetupBox').classList.add('hidden');
  } else {
    btn.textContent = '☁️ Đồng bộ Google';
    btn.classList.remove('synced');
    $('#cloudUserTitle').textContent = 'Chưa kết nối Firebase (Google Sync)';
    $('#cloudStatusMsg').textContent = 'Làm 4 bước miễn phí bên dưới để bật đăng nhập Google 1 bấm trên mọi máy.';
    $('#cloudSignedInActions').classList.add('hidden');
    $('#cloudSignedOutActions').classList.add('hidden');
    $('#cloudSetupBox').classList.remove('hidden');
  }
}

function initCloudSyncModule() {
  $('#firestoreRulesBox').textContent = FIRESTORE_RULES_SNIPPET;
  cloudSync = createCloudSync({
    getLocalSnapshot: () => ({
      airdrops: state.data?.airdrops || [],
      wallets: state.data?.wallets || [],
      networks: state.data?.networks || [],
      completions: state.data?.completions || { [state.data?.today || todayStr()]: state.data?.completionsToday || {} },
      toolProposals: state.data?.toolProposals || [],
    }),
    applyCloudSnapshot: applyImportedSnapshot,
    onStatusChange: (next) => {
      state.cloud = { ...state.cloud, ...next };
      renderCloudUi();
    },
  });
  renderCloudUi();
  if (getSavedFirebaseConfig().config) {
    cloudSync.init().catch((err) => {
      state.cloud = { ...state.cloud, status: 'error', message: err?.message || String(err) };
      renderCloudUi();
    });
  }
}

function renderMetaMaskUi() {
  const m = state.mm;
  const btn = $('#btnMetaMask');
  if (!btn) return;
  if (m.connected) {
    btn.textContent = `🦊 ${formatShortAddress(m.address)}`;
    btn.classList.add('connected');
    $('#mmStatusTitle').textContent = `Đã kết nối (${m.walletName || 'Ví EVM'}): ${formatShortAddress(m.address)}${m.chainName ? ` · ${m.chainName}` : ''}`;
    $('#mmStatusSub').textContent = m.address;
    $('#mmDisconnectedBox').classList.add('hidden');
    $('#mmWalletPicker').classList.add('hidden');
    $('#mmConnectedBox').classList.remove('hidden');
    const testnets = CHAIN_PRESETS.filter((n) => n.group === 'testnet');
    const mainnets = CHAIN_PRESETS.filter((n) => n.group === 'mainnet');
    const renderPresetBtn = (n) =>
      `<button type="button" class="btn btn-secondary btn-sm" data-add-preset-net="${esc(n.key)}">${
        Number(n.chainId) === Number(m.chainId) ? '🟢 ' : ''
      }${esc(n.name)}</button>`;
    $('#mmQuickNetworks').innerHTML = `
      <div style="width:100%">
        <div class="muted" style="margin-bottom:5px;font-size:11px">🆓 Testnet Free (0$):</div>
        <div class="row gap-8 wrap" style="margin-bottom:8px">${testnets.map(renderPresetBtn).join('')}</div>
        <div class="muted" style="margin-bottom:5px;font-size:11px">🌐 Mainnet L2:</div>
        <div class="row gap-8 wrap">${mainnets.map(renderPresetBtn).join('')}</div>
      </div>
    `;
  } else {
    btn.textContent = m.available ? '🦊 Kết nối MetaMask' : '🦊 MetaMask';
    btn.classList.remove('connected');
    $('#mmStatusTitle').textContent = m.available ? `Phát hiện ${m.wallets?.length || 1} ví trình duyệt` : 'Chưa phát hiện extension MetaMask';
    $('#mmStatusSub').textContent = m.available
      ? 'Bấm nút bên dưới để kết nối ví phụ, thêm nhanh mạng Ink/Sepolia và tự điền địa chỉ vào tool.'
      : 'Cài extension MetaMask hoặc Rabby trên trình duyệt (hoặc bật extension trên trang này), sau đó tải lại trang.';
    $('#mmDisconnectedBox').classList.remove('hidden');
    $('#mmConnectedBox').classList.add('hidden');
    const picker = $('#mmWalletPicker');
    if (picker) {
      if ((m.wallets || []).length > 1) {
        picker.classList.remove('hidden');
        picker.innerHTML = m.wallets
          .map((w) => `<button type="button" class="btn btn-secondary btn-sm" data-connect-wallet-key="${esc(w.key)}">Kết nối ${esc(w.name)}</button>`)
          .join('');
      } else {
        picker.classList.add('hidden');
      }
    }
  }
}

async function saveConnectedMetaMaskWallet() {
  if (!state.mm.connected) {
    await walletConn.connect();
  }
  const addr = state.mm.address;
  if (!addr) return;
  const exists = (state.data?.wallets || []).some((w) => w.address.toLowerCase() === addr.toLowerCase());
  if (exists) {
    toast('Ví MetaMask này đã có trong danh sách theo dõi rồi!');
    return;
  }
  const payload = {
    label: `MetaMask (${formatShortAddress(addr)})`,
    kind: 'evm',
    address: addr,
  };
  if (state.mode === 'pages') {
    state.data.wallets.push({ id: localUid('wal'), ...payload, stats: {} });
    savePagesLocalState();
  } else {
    await api('/api/wallets', { method: 'POST', body: JSON.stringify(payload) });
  }
  toast(`Đã lưu ví ${formatShortAddress(addr)} vào danh sách theo dõi!`);
  await refreshState();
  triggerCloudPush();
}

function initMetaMaskModule() {
  walletConn = createWalletConnector({
    onChange: (next) => {
      state.mm = next;
      renderMetaMaskUi();
      if (state.data) renderTools();
    },
  });
  walletConn.initSilent();
}

// ---- EVENTS ----
function bindEvents() {
  $('#navTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.tab');
    if (btn) switchTab(btn.dataset.tab);
  });

  $$('[data-close]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const id = btn.dataset.close;
      $(`#${id}`).classList.add('hidden');
      if (id === 'cloudAutoSetupModal') wipeCloudSetupSensitiveInputs();
    }),
  );

  $('#radarSearch').addEventListener('input', renderRadar);
  $('#radarTagFilter').addEventListener('change', renderRadar);
  $('#scanSearch')?.addEventListener('input', renderRadar);
  $('#dailyFilter').addEventListener('change', renderDaily);
  $('#airdropSearch').addEventListener('input', renderAirdrops);
  $('#airdropStatusFilter').addEventListener('change', renderAirdrops);

  $('#ghRepoInput').addEventListener('change', (e) => {
    localStorage.setItem(LS_REPO, e.target.value.trim());
    toast('Đã lưu GitHub repo.');
  });

  $('#btnQuickAddAirdrop').addEventListener('click', () => openAirdropModal(null));
  $('#btnNewAirdrop').addEventListener('click', () => openAirdropModal(null));
  $('#btnAddTaskRow').addEventListener('click', () => addTaskRow());
  $('#btnManualProposal').addEventListener('click', () => openProposalModal({}));

  const doExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      airdrops: state.data.airdrops,
      wallets: state.data.wallets,
      networks: state.data.networks,
      completions: state.data.completions || { [state.data.today]: state.data.completionsToday || {} },
      toolProposals: state.data.toolProposals || [],
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `airdpod-backup-${state.data.today}.json`;
    a.click();
    toast('Đã xuất file backup JSON.');
  };

  $('#btnExportData').addEventListener('click', doExportJson);
  $('#btnCloudExportJson').addEventListener('click', doExportJson);

  // ---- METAMASK / RABBY EVENTS ----
  $('#btnMetaMask').addEventListener('click', () => {
    renderMetaMaskUi();
    $('#metamaskModal').classList.remove('hidden');
  });

  $('#btnMmConnect').addEventListener('click', async () => {
    const btn = $('#btnMmConnect');
    btn.disabled = true;
    $('#mmStatusSub').textContent = 'Đang mở popup MetaMask… (nếu không hiện, hãy bấm icon con cáo 🦊 ở góc phải thanh trình duyệt)';
    try {
      await walletConn.connect();
      toast(`Đã kết nối ví ${formatShortAddress(state.mm.address)}!`);
      renderMetaMaskUi();
    } catch (err) {
      const msg = err?.message || 'Không thể kết nối ví.';
      $('#mmStatusSub').textContent = `⚠️ ${msg}`;
      toast(msg);
    } finally {
      btn.disabled = false;
    }
  });

  $('#btnMmSaveWallet').addEventListener('click', async () => {
    try {
      await saveConnectedMetaMaskWallet();
    } catch (err) {
      toast(err?.message || 'Lỗi lưu ví.');
    }
  });

  $('#btnImportMetaMaskWallet').addEventListener('click', async () => {
    try {
      await saveConnectedMetaMaskWallet();
    } catch (err) {
      toast(err?.message || 'Lỗi kết nối MetaMask.');
    }
  });

  $('#btnMmCopyAddr').addEventListener('click', async () => {
    if (!state.mm.address) return;
    await navigator.clipboard.writeText(state.mm.address);
    toast('Đã copy địa chỉ ví MetaMask!');
  });

  $('#btnMmDisconnect').addEventListener('click', () => {
    walletConn.disconnectLocal();
    toast('Đã ngắt hiển thị ví trên web.');
  });

  // ---- 100% CLOUD WEB AUTO-SETUP (DIRECT GITHUB SECRETS API) ----
  let validatedCleanPk = '';
  let derivedCloudAddr = '';
  let pkDeriveSeq = 0;

  function wipeCloudSetupSensitiveInputs() {
    validatedCleanPk = '';
    if ($('#autoSetupPkInput')) {
      $('#autoSetupPkInput').value = '';
      $('#autoSetupPkInput').type = 'password';
    }
    if ($('#autoSetupGhToken')) $('#autoSetupGhToken').value = '';
    if ($('#autoSetupTgToken')) $('#autoSetupTgToken').value = '';
    if ($('#autoSetupFaucetKeys')) $('#autoSetupFaucetKeys').value = '';
  }

  function appendAutoSetupLog(htmlLine) {
    const box = $('#autoSetupLog');
    if (!box) return;
    box.classList.remove('hidden');
    const div = document.createElement('div');
    div.innerHTML = htmlLine;
    box.appendChild(div);
  }

  function resetAutoSetupLog() {
    const box = $('#autoSetupLog');
    if (!box) return;
    box.innerHTML = '';
    box.classList.add('hidden');
  }

  const validateAutoSetupPk = async (raw) => {
    const seq = ++pkDeriveSeq;
    const msg = $('#autoSetupPkMsg');
    const box = $('#autoSetupDerivedBox');
    validatedCleanPk = '';
    derivedCloudAddr = '';
    if (box) box.classList.add('hidden');

    const res = normalizePrivateKey(raw);
    if (!String(raw || '').trim()) {
      msg.innerHTML = 'Chỉ dùng <strong>ví phụ Testnet (0$ tiền thật)</strong>. Để trống nếu bạn chỉ muốn kích hoạt chạy Cloud bằng ví đã cài sẵn trước đó.';
      msg.className = 'muted';
      return;
    }
    if (!res.ok) {
      msg.textContent = `❌ ${res.error}`;
      msg.className = 'badge badge-err';
      return;
    }
    validatedCleanPk = res.key;
    msg.textContent = '⏳ Private Key hợp lệ — đang tính địa chỉ ví Testnet...';
    msg.className = 'badge badge-primary';
    try {
      const addr = await deriveWalletAddress(res.key);
      if (seq !== pkDeriveSeq) return;
      derivedCloudAddr = addr;
      msg.textContent = '✅ Private Key hợp lệ (0x + 64 ký tự hex) — sẵn sàng đẩy tự động lên Cloud!';
      msg.className = 'badge badge-ok';
      if (box) {
        $('#autoSetupDerivedAddr').textContent = addr;
        box.classList.remove('hidden');
      }
    } catch (err) {
      if (seq !== pkDeriveSeq) return;
      msg.textContent = `✅ Key hợp lệ (chưa tính được địa chỉ: ${err?.message || 'lỗi mạng'})`;
      msg.className = 'badge badge-ok';
    }
  };

  $('#autoSetupPkInput')?.addEventListener('input', (e) => {
    validateAutoSetupPk(e.target.value);
  });

  $('#btnTogglePkVis')?.addEventListener('click', () => {
    const inp = $('#autoSetupPkInput');
    if (!inp) return;
    inp.type = inp.type === 'password' ? 'text' : 'password';
  });

  $('#btnGenRandomPk')?.addEventListener('click', async () => {
    const btn = $('#btnGenRandomPk');
    btn.disabled = true;
    btn.textContent = '⏳ Đang tạo ví...';
    try {
      const w = await generateRandomTestnetWallet();
      $('#autoSetupPkInput').value = w.privateKey;
      validatedCleanPk = w.privateKey;
      derivedCloudAddr = w.address;
      $('#autoSetupPkMsg').textContent = '✅ Đã tạo ví Testnet phụ mới (0$)! Nhớ xin gas Faucet cho địa chỉ ví bên dưới.';
      $('#autoSetupPkMsg').className = 'badge badge-ok';
      $('#autoSetupDerivedAddr').textContent = w.address;
      $('#autoSetupDerivedBox').classList.remove('hidden');
      toast(`Đã tạo ví Testnet mới: ${formatShortAddress(w.address)}`);
    } catch (err) {
      toast(`Lỗi tạo ví: ${err?.message || err}`);
    } finally {
      btn.disabled = false;
      btn.textContent = '🎲 Tự tạo ví Testnet mới';
    }
  });

  $('#btnAutoCopyAddr')?.addEventListener('click', async () => {
    if (!derivedCloudAddr) return;
    await navigator.clipboard.writeText(derivedCloudAddr);
    toast(`Đã copy địa chỉ ví Cloud: ${formatShortAddress(derivedCloudAddr)}`);
  });

  $('#btnAutoSaveWallet')?.addEventListener('click', async () => {
    if (!derivedCloudAddr) return;
    const exists = (state.data?.wallets || []).some((w) => w.address.toLowerCase() === derivedCloudAddr.toLowerCase());
    if (exists) {
      toast('Ví Cloud này đã có trong danh sách theo dõi rồi!');
      return;
    }
    const payload = {
      label: `Cloud Auto-Farm (${formatShortAddress(derivedCloudAddr)})`,
      kind: 'evm',
      address: derivedCloudAddr,
    };
    if (state.mode === 'pages') {
      state.data.wallets.push({ id: localUid('wal'), ...payload, stats: {} });
      savePagesLocalState();
    } else {
      await api('/api/wallets', { method: 'POST', body: JSON.stringify(payload) });
    }
    toast(`Đã lưu ví Cloud ${formatShortAddress(derivedCloudAddr)} vào danh sách Ví!`);
    await refreshState();
    triggerCloudPush();
  });

  $('#btnAutoOpenFaucet')?.addEventListener('click', async () => {
    if (derivedCloudAddr) {
      try {
        await navigator.clipboard.writeText(derivedCloudAddr);
      } catch {
        // ignore
      }
    }
    $('#cloudAutoSetupModal').classList.add('hidden');
    switchTab('radar');
    $('#faucetsGrid')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast('Đã copy địa chỉ ví Cloud! Chọn 1 faucet bên dưới để xin gas 0$.');
  });

  $('#btnCheckCloudSecrets')?.addEventListener('click', async () => {
    const token = ($('#autoSetupGhToken')?.value || '').trim();
    const repo = parseRepoSlug(localStorage.getItem(LS_REPO) || 'phuclt093/Airdpod');
    const stEl = $('#autoSetupSecretsStatus');
    if (!token) {
      toast('Hãy dán GitHub Token trước rồi bấm Kiểm tra Cloud.');
      return;
    }
    stEl.textContent = '⏳ Đang kiểm tra Secrets hiện có trên GitHub Cloud...';
    stEl.className = 'muted';
    try {
      const info = await checkCloudSecrets({ repo, token });
      const parts = [
        info.hasTestnetKey ? '✅ TESTNET_PRIVATE_KEY' : '⚪ Chưa có TESTNET_PRIVATE_KEY',
        info.hasTelegram ? '✅ Telegram' : '⚪ Chưa có Telegram',
        info.hasFaucetKeys ? '✅ FAUCET_KEYS' : '⚪ Chưa có FAUCET_KEYS',
      ];
      stEl.textContent = `Cloud (${info.repo}): ${parts.join(' · ')}`;
      stEl.className = info.hasTestnetKey ? 'badge badge-ok' : 'badge badge-warn';
    } catch (err) {
      stEl.textContent = `❌ ${err.message}`;
      stEl.className = 'badge badge-err';
    }
  });

  async function runCloudSetupFlow({ saveSecrets, triggerRun }) {
    const repo = parseRepoSlug(localStorage.getItem(LS_REPO) || 'phuclt093/Airdpod');
    const token = ($('#autoSetupGhToken')?.value || '').trim();
    if (!token) {
      toast('Hãy bấm "🔑 Lấy nhanh GitHub Token" rồi dán token vào ô Bước 2.');
      $('#autoSetupGhToken')?.focus();
      return;
    }

    const rawPk = ($('#autoSetupPkInput')?.value || '').trim();
    const tgToken = ($('#autoSetupTgToken')?.value || '').trim();
    const tgChat = ($('#autoSetupTgChat')?.value || '').trim();
    const faucetKeysRaw = ($('#autoSetupFaucetKeys')?.value || '').trim();

    const secretsToUpload = {};
    if (saveSecrets) {
      if (rawPk) {
        const pkCheck = normalizePrivateKey(rawPk);
        if (!pkCheck.ok) {
          toast(pkCheck.error);
          return;
        }
        secretsToUpload.TESTNET_PRIVATE_KEY = pkCheck.key;
      }
      if (tgToken) secretsToUpload.TELEGRAM_BOT_TOKEN = tgToken;
      if (tgChat) secretsToUpload.TELEGRAM_CHAT_ID = tgChat;
      if (faucetKeysRaw) {
        try {
          const parsed = JSON.parse(faucetKeysRaw);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('Phải là JSON object dạng {"circle":"..."}');
          }
          secretsToUpload.FAUCET_KEYS = JSON.stringify(parsed);
        } catch (err) {
          toast(`FAUCET_KEYS chưa đúng định dạng JSON: ${err.message}`);
          return;
        }
      }
      if (!Object.keys(secretsToUpload).length && !triggerRun) {
        toast('Bạn chưa nhập Private Key hoặc cấu hình nào để cài lên Cloud.');
        return;
      }
    }

    const btns = ['#btnCloudOneClickDeploy', '#btnCloudSaveSecretsOnly', '#btnCloudTriggerOnly'].map((s) => $(s)).filter(Boolean);
    btns.forEach((b) => { b.disabled = true; });
    resetAutoSetupLog();

    try {
      if (saveSecrets && Object.keys(secretsToUpload).length) {
        const names = Object.keys(secretsToUpload);
        appendAutoSetupLog(`🔐 Đang mã hóa đầu-cuối (${esc(names.join(', '))}) bằng Public Key của <code>${esc(repo)}</code>...`);
        const up = await uploadCloudSecrets({ repo, token, secrets: secretsToUpload });
        for (const r of up.results) {
          appendAutoSetupLog(`✅ Đã tự động cài Secret <code>${esc(r.name)}</code> lên GitHub Cloud (${r.created ? 'tạo mới' : 'cập nhật'}).`);
        }
      }

      if (triggerRun) {
        appendAutoSetupLog('🚀 Đang kích hoạt Cloud Auto-Farm (<code>daily-farm.yml</code>)...');
        const trig = await triggerCloudFarmWorkflow({ repo, token, dryRun: false });
        appendAutoSetupLog(`✅ <strong>Cloud Auto-Farm đã bắt đầu chạy!</strong> <a href="${esc(trig.actionsUrl)}" target="_blank" rel="noreferrer">Xem tiến trình trực tiếp trên GitHub Actions ↗</a>`);
        appendAutoSetupLog('⏰ Từ ngày mai, Cloud sẽ tự động chạy mỗi sáng lúc <strong>08:00–10:30</strong> hoàn toàn miễn phí — không cần bật máy tính.');
      }

      // Tự động lưu địa chỉ ví công khai vào danh sách Ví theo dõi (nếu mới tạo/dán)
      if (derivedCloudAddr) {
        const exists = (state.data?.wallets || []).some((w) => w.address.toLowerCase() === derivedCloudAddr.toLowerCase());
        if (!exists) {
          const payload = {
            label: `Cloud Auto-Farm (${formatShortAddress(derivedCloudAddr)})`,
            kind: 'evm',
            address: derivedCloudAddr,
          };
          if (state.mode === 'pages') {
            state.data.wallets.push({ id: localUid('wal'), ...payload, stats: {} });
            savePagesLocalState();
          } else {
            await api('/api/wallets', { method: 'POST', body: JSON.stringify(payload) }).catch(() => {});
          }
          triggerCloudPush();
          appendAutoSetupLog(`👛 Đã tự thêm địa chỉ ví công khai <code>${esc(derivedCloudAddr)}</code> vào tab Ví theo dõi.`);
        }
      }

      // Xóa sạch Private Key & Token khỏi DOM/RAM sau khi đẩy thành công
      wipeCloudSetupSensitiveInputs();
      toast('🎉 Đã hoàn tất cài đặt Cloud 100%!');
      setTimeout(() => refreshCloudRunsStatus().catch(() => {}), 3500);
      if (state.mode === 'pages') renderAll();
    } catch (err) {
      appendAutoSetupLog(`❌ <span style="color:#f87171">${esc(err?.message || String(err))}</span>`);
      toast(err?.message || 'Lỗi cài đặt Cloud.');
    } finally {
      btns.forEach((b) => { b.disabled = false; });
    }
  }

  $('#btnCloudOneClickDeploy')?.addEventListener('click', () => runCloudSetupFlow({ saveSecrets: true, triggerRun: true }));
  $('#btnCloudSaveSecretsOnly')?.addEventListener('click', () => runCloudSetupFlow({ saveSecrets: true, triggerRun: false }));
  $('#btnCloudTriggerOnly')?.addEventListener('click', () => runCloudSetupFlow({ saveSecrets: false, triggerRun: true }));

  // ---- CLOUD SYNC (FIREBASE GOOGLE) EVENTS ----
  $('#btnCloudSync').addEventListener('click', () => {
    renderCloudUi();
    $('#cloudModal').classList.remove('hidden');
  });

  $('#btnCopyRules').addEventListener('click', async () => {
    await navigator.clipboard.writeText(FIRESTORE_RULES_SNIPPET);
    toast('Đã copy Firestore Rules!');
  });

  $('#btnCloudEditCfg').addEventListener('click', () => {
    $('#cloudSetupBox').classList.toggle('hidden');
  });

  $('#firebaseConfigForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const cfg = parseFirebaseConfigInput($('#rawFirebaseConfig').value);
      saveLocalFirebaseConfig(cfg);
      toast(`Đã lưu cấu hình Firebase (${cfg.projectId})!`);
      await cloudSync.init();
      renderCloudUi();
    } catch (err) {
      toast(err.message);
    }
  });

  $('#btnClearFbCfg').addEventListener('click', () => {
    clearLocalFirebaseConfig();
    toast('Đã xóa cấu hình Firebase lưu trong trình duyệt. Tải lại trang để áp dụng.');
    renderCloudUi();
  });

  $('#btnCloudSignIn').addEventListener('click', async () => {
    try {
      await cloudSync.signInGoogle();
      toast('Đang đăng nhập Google...');
    } catch (err) {
      toast(`Lỗi đăng nhập Google: ${err?.message || err}`);
    }
  });

  $('#btnCloudSignOut').addEventListener('click', async () => {
    await cloudSync.signOutGoogle();
    toast('Đã đăng xuất tài khoản Google.');
  });

  $('#btnCloudPush').addEventListener('click', async () => {
    const ok = await cloudSync.pushNow();
    toast(ok ? 'Đã đẩy dữ liệu lên Google Cloud!' : 'Chưa thể đẩy lên Cloud.');
  });

  $('#btnCloudPull').addEventListener('click', async () => {
    const ok = await cloudSync.pullNow();
    toast(ok ? 'Đã tải dữ liệu mới nhất từ Google Cloud!' : 'Chưa có dữ liệu trên Cloud.');
  });

  $('#importJsonFile').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      await applyImportedSnapshot(parsed);
      triggerCloudPush();
      toast('Đã nhập dữ liệu backup thành công!');
    } catch (err) {
      toast(`File JSON không hợp lệ: ${err.message}`);
    } finally {
      e.target.value = '';
    }
  });

  $('#proposalForm').addEventListener('input', (e) => {
    $('#proposalPromptPreview').value = buildProposalPrompt(e.currentTarget);
  });

  $('#btnCopyProposal').addEventListener('click', async () => {
    const text = $('#proposalPromptPreview').value;
    await navigator.clipboard.writeText(text);
    toast('Đã copy Prompt! Dán vào chat để mình viết tool nhé.');
  });

  $('#btnOpenGhIssue').addEventListener('click', () => {
    const repo = (localStorage.getItem(LS_REPO) || $('#ghRepoInput').value || '').trim().replace(/^https?:\/\/github\.com\//, '').replace(/\/+$/, '');
    if (!repo || !repo.includes('/')) {
      toast('Hãy nhập tên GitHub repo dạng "username/Airdpod" ở tab Tool Runner & Đề xuất trước.');
      return;
    }
    const f = $('#proposalForm');
    const title = encodeURIComponent(`[Tool Request] ${f.elements.projectName.value.trim()}`);
    const body = encodeURIComponent($('#proposalPromptPreview').value);
    window.open(`https://github.com/${repo}/issues/new?title=${title}&body=${body}`, '_blank', 'noopener');
  });

  $('#proposalForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const prompt = buildProposalPrompt(f);
    const payload = {
      projectName: f.elements.projectName.value.trim(),
      chain: f.elements.chain.value.trim(),
      category: f.elements.category.value.trim(),
      url: f.elements.url.value.trim(),
      goal: f.elements.goal.value,
      notes: f.elements.notes.value.trim(),
      prompt,
    };

    if (state.mode === 'pages') {
      state.data.toolProposals.unshift({
        id: localUid('prop'),
        ...payload,
        status: 'Chờ viết tool',
        createdAt: new Date().toISOString(),
      });
      savePagesLocalState();
    } else {
      await api('/api/proposals', { method: 'POST', body: JSON.stringify(payload) });
    }
    try {
      await navigator.clipboard.writeText(prompt);
    } catch {
      // clipboard optional
    }
    $('#proposalModal').classList.add('hidden');
    toast('Đã lưu đề xuất & copy sẵn Prompt vào Clipboard!');
    await refreshState();
    triggerCloudPush();
  });

  $('#btnRefreshTge')?.addEventListener('click', async (e) => {
    const btn = e.target;
    btn.disabled = true;
    try {
      if (state.mode === 'pages') {
        const r = await fetch(`./data/tge-status.json?t=${Date.now()}`);
        if (r.ok) state.tgeStatus = await r.json();
      } else {
        state.tgeStatus = await api('/api/tge/check', { method: 'POST' });
      }
      renderTgeTracker();
      toast('Đã cập nhật trạng thái Publish Token (TGE)!');
    } catch (err) {
      toast(`Lỗi kiểm tra TGE: ${err.message}`);
    } finally {
      btn.disabled = false;
    }
  });

  $('#btnAutoDiscover').addEventListener('click', async (e) => {
    const btn = e.target;
    btn.disabled = true;
    const orig = btn.textContent;
    btn.textContent = 'Đang quét Radar...';
    try {
      if (state.mode === 'pages') {
        const res = await fetch(`./data/radar-feed.json?t=${Date.now()}`);
        if (!res.ok) throw new Error('Không tải được radar-feed.json');
        state.radarFeed = await res.json();
        renderRadar();
        toast(`Đã tải ${state.radarFeed.items.length} kèo từ GitHub Pages feed.`);
      } else {
        state.radarFeed = await api('/api/radar/discover', { method: 'POST' });
        renderRadar();
        toast(`Auto dò xong ${state.radarFeed.items.length} kèo tiềm năng!`);
      }
    } catch (err) {
      toast(`Lỗi dò kèo: ${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  });

  $('#btnOpenPendingLinks').addEventListener('click', () => {
    const { airdrops, completionsToday } = state.data;
    const urls = [];
    for (const a of airdrops.filter((x) => x.status === 'Đang cày')) {
      for (const t of a.tasks || []) {
        if (!completionsToday[t.id] && t.url) urls.push(t.url);
      }
    }
    const unique = [...new Set(urls)].slice(0, 8);
    if (!unique.length) return toast('Không có link task nào chưa làm.');
    unique.forEach((u) => window.open(u, '_blank', 'noopener'));
    toast(`Đã mở ${unique.length} trang nhiệm vụ.`);
  });

  document.body.addEventListener('click', async (e) => {
    const propTgeId = e.target.closest('[data-propose-tge]')?.dataset.proposeTge;
    if (propTgeId) {
      const it = (state.tgeStatus.items || []).find((x) => x.id === propTgeId);
      if (it) {
        openProposalModal({
          projectName: it.name,
          chain: it.name,
          category: it.costType === 'free-testnet' ? 'Testnet Free 0$' : 'Mainnet',
          url: it.faucetUrl || it.appUrl,
          notes: `${it.tgeLabel}. ${it.tgeNote || ''}`.trim(),
        });
      }
      return;
    }

    const openToolId = e.target.closest('[data-open-tool]')?.dataset.openTool;
    if (openToolId) {
      state.activeToolId = openToolId;
      switchTab('tools');
      renderTools();
      refreshActiveToolStats().catch(() => {});
      return;
    }

    const propRadarId = e.target.closest('[data-propose-radar]')?.dataset.proposeRadar;
    if (propRadarId) {
      const it = (state.radarFeed.items || []).find((x) => x.id === propRadarId);
      if (it) {
        const costLine = it.cost
          ? `Chi phí: ${(COST_BADGE[it.cost.level] || COST_BADGE.unknown)[1]}${(it.cost.need || []).length ? ` — ${it.cost.need.join('; ')}` : ''}`
          : 'Chi phí: 🔴 thường cần vốn (dự án DeFi mainnet)';
        openProposalModal({
          projectName: it.name,
          chain: it.chainId ? `${(it.chains || [])[0] || it.name} (Chain ID ${it.chainId})` : (it.chains || []).join(', '),
          category: it.category,
          url: it.url,
          notes: [costLine, ...(it.howTo || []).map((s, i) => `Bước ${i + 1}: ${s}`), ...(it.reasons || [])].join('\n'),
          cost: it.cost,
        });
      }
      return;
    }

    const propAirId = e.target.closest('[data-propose-airdrop]')?.dataset.proposeAirdrop;
    if (propAirId) {
      const a = state.data.airdrops.find((x) => x.id === propAirId);
      if (a) {
        openProposalModal({
          projectName: a.name,
          chain: a.chain,
          category: a.category,
          url: a.appUrl || a.faucetUrl || a.docsUrl,
          notes: a.notes,
        });
      }
      return;
    }

    const trackRadarId = e.target.closest('[data-track-radar]')?.dataset.trackRadar;
    if (trackRadarId) {
      const it = (state.radarFeed.items || []).find((x) => x.id === trackRadarId);
      if (!it) return;
      const costLabel = it.cost ? (COST_BADGE[it.cost.level] || COST_BADGE.unknown)[1] : '🔴 Thường cần vốn';
      const steps = (it.howTo || []).slice(0, 4);
      const newAirdrop = {
        name: it.name,
        category: it.source === 'free-testnet' ? 'Testnet' : (it.category || 'Points'),
        chain: (it.chains || []).slice(0, 2).join(', ') || 'Multi-chain',
        priority: it.tier === 'S' ? 'Cao' : 'Trung bình',
        status: 'Đang cày',
        cost: `${costLabel}${(it.cost?.need || []).length ? ` — ${it.cost.need[0]}` : ''}`,
        appUrl: it.url,
        faucetUrl: it.faucetUrl || '',
        docsUrl: it.twitter,
        notes: [it.description, ...(it.cost?.need || []).map((n) => `Điều kiện: ${n}`)].filter(Boolean).join('\n'),
        tasks: steps.length
          ? steps.map((s, i) => ({ id: localUid('tsk'), title: s, frequency: i === 0 || /mỗi ngày|hằng ngày|\/ngày|24h/i.test(s) ? 'daily' : 'weekly', url: it.url }))
          : [{ id: localUid('tsk'), title: `Theo dõi kèo ${it.name}`, frequency: 'weekly', url: it.url }],
      };
      if (state.mode === 'pages') {
        state.data.airdrops.unshift({ id: localUid('air'), ...newAirdrop });
        savePagesLocalState();
      } else {
        await api('/api/airdrops', { method: 'POST', body: JSON.stringify(newAirdrop) });
      }
      toast(`Đã thêm "${it.name}" vào danh sách kèo!`);
      await refreshState();
      triggerCloudPush();
      return;
    }

    const copyPropId = e.target.closest('[data-copy-prop]')?.dataset.copyProp;
    if (copyPropId) {
      const p = (state.data.toolProposals || []).find((x) => x.id === copyPropId);
      if (p) {
        await navigator.clipboard.writeText(p.prompt || `Viết tool cho kèo ${p.projectName}`);
        toast('Đã copy Prompt đề xuất!');
      }
      return;
    }

    const togglePropId = e.target.closest('[data-toggle-prop]')?.dataset.toggleProp;
    if (togglePropId) {
      const p = (state.data.toolProposals || []).find((x) => x.id === togglePropId);
      if (!p) return;
      const nextStatus = p.status === 'Đã viết tool' ? 'Chờ viết tool' : 'Đã viết tool';
      if (state.mode === 'pages') {
        p.status = nextStatus;
        savePagesLocalState();
      } else {
        await api(`/api/proposals/${togglePropId}`, { method: 'PATCH', body: JSON.stringify({ status: nextStatus }) });
      }
      await refreshState();
      triggerCloudPush();
      return;
    }

    const delPropId = e.target.closest('[data-del-prop]')?.dataset.delProp;
    if (delPropId) {
      if (state.mode === 'pages') {
        state.data.toolProposals = state.data.toolProposals.filter((x) => x.id !== delPropId);
        savePagesLocalState();
      } else {
        await api(`/api/proposals/${delPropId}`, { method: 'DELETE' });
      }
      toast('Đã xóa đề xuất.');
      await refreshState();
      triggerCloudPush();
      return;
    }

    const editId = e.target.closest('[data-edit-airdrop]')?.dataset.editAirdrop;
    if (editId) {
      const item = state.data.airdrops.find((a) => a.id === editId);
      if (item) openAirdropModal(item);
      return;
    }

    const delAir = e.target.closest('[data-del-airdrop]')?.dataset.delAirdrop;
    if (delAir) {
      if (!confirm('Xóa kèo airdrop này?')) return;
      if (state.mode === 'pages') {
        state.data.airdrops = state.data.airdrops.filter((a) => a.id !== delAir);
        savePagesLocalState();
      } else {
        await api(`/api/airdrops/${delAir}`, { method: 'DELETE' });
      }
      toast('Đã xóa kèo.');
      await refreshState();
      triggerCloudPush();
      return;
    }

    const scanWal = e.target.closest('[data-scan-wallet]')?.dataset.scanWallet;
    if (scanWal) {
      const btn = e.target.closest('[data-scan-wallet]');
      btn.disabled = true;
      btn.textContent = 'Đang quét...';
      try {
        if (state.mode === 'pages') {
          const w = state.data.wallets.find((x) => x.id === scanWal);
          if (w) {
            w.stats = await browserRpcScan(w, state.data.networks);
            savePagesLocalState();
          }
        } else {
          await api(`/api/wallets/${scanWal}/scan`, { method: 'POST' });
        }
        toast('Đã cập nhật dữ liệu On-chain!');
        await refreshState();
      } catch (err) {
        toast(`Lỗi quét: ${err.message}`);
      }
      return;
    }

    const delWal = e.target.closest('[data-del-wallet]')?.dataset.delWallet;
    if (delWal) {
      if (!confirm('Xóa ví này khỏi danh sách theo dõi?')) return;
      if (state.mode === 'pages') {
        state.data.wallets = state.data.wallets.filter((w) => w.id !== delWal);
        savePagesLocalState();
      } else {
        await api(`/api/wallets/${delWal}`, { method: 'DELETE' });
      }
      toast('Đã xóa ví.');
      await refreshState();
      triggerCloudPush();
      return;
    }

    const delNet = e.target.closest('[data-del-net]')?.dataset.delNet;
    if (delNet) {
      if (state.mode === 'pages') {
        state.data.networks = state.data.networks.filter((n) => n.id !== delNet);
        savePagesLocalState();
      } else {
        await api(`/api/networks/${delNet}`, { method: 'DELETE' });
      }
      toast('Đã xóa mạng RPC.');
      await refreshState();
      triggerCloudPush();
      return;
    }

    if (e.target.closest('#btnOpenAutoSetup')) {
      const repo = parseRepoSlug(localStorage.getItem(LS_REPO) || 'phuclt093/Airdpod');
      if ($('#autoSetupRepoLabel')) $('#autoSetupRepoLabel').textContent = repo;
      if ($('#btnGetClassicToken')) $('#btnGetClassicToken').href = getClassicTokenUrl();
      if ($('#btnGetFineToken')) $('#btnGetFineToken').href = getFineGrainedTokenUrl();
      wipeCloudSetupSensitiveInputs();
      resetAutoSetupLog();
      if ($('#autoSetupSecretsStatus')) $('#autoSetupSecretsStatus').textContent = '';
      validateAutoSetupPk('');
      $('#cloudAutoSetupModal').classList.remove('hidden');
      return;
    }

    if (e.target.closest('#btnRefreshCloudRuns')) {
      refreshCloudRunsStatus()
        .then(() => toast('Đã cập nhật trạng thái Cloud Auto-Farm!'))
        .catch(() => {});
      return;
    }

    const selectToolId = e.target.closest('[data-select-tool]')?.dataset.selectTool;
    if (selectToolId) {
      state.activeToolId = selectToolId;
      renderTools();
      refreshActiveToolStats().catch(() => {});
      return;
    }

    if (e.target.closest('#btnDetectAsentum')) {
      renderTools();
      return;
    }
    if (e.target.closest('#btnConnectAsentum')) {
      try {
        if (typeof window.asentum?.connect !== 'function') throw new Error('Chưa phát hiện Asentum Wallet. Cài extension và tải lại trang.');
        const result = await window.asentum.connect();
        const address = result?.address || await window.asentum.getAddress();
        if (typeof address !== 'string' || !address.trim()) throw new Error('Ví không trả địa chỉ.');
        asentumAddress = address;
        toast('Đã kết nối Asentum Wallet. Kiểm tra mạng testnet trong ví trước khi ký.');
      } catch (err) { asentumAddress = ''; toast(err?.message || 'Không kết nối được Asentum Wallet.'); }
      renderTools();
      return;
    }
    if (e.target.closest('#btnStep1Copy')) {
      const addr = activeWalletForTools();
      if (addr) {
        await navigator.clipboard.writeText(addr);
        toast('Đã copy địa chỉ ví!');
      }
      return;
    }

    if (e.target.closest('#btnStep1OpenMm')) {
      renderMetaMaskUi();
      $('#metamaskModal').classList.remove('hidden');
      return;
    }

    if (e.target.closest('#btnStep1ConnectMm')) {
      try {
        await walletConn.connect();
        toast(`Đã kết nối ví ${formatShortAddress(state.mm.address)}!`);
        renderTools();
        refreshActiveToolStats().catch(() => {});
      } catch (err) {
        toast(err?.message || 'Không thể kết nối MetaMask.');
      }
      return;
    }

    const faucetId = e.target.closest('[data-faucet-assist]')?.dataset.faucetAssist;
    if (faucetId) {
      const tool = (state.data.tools || []).find((x) => x.id === state.activeToolId);
      const legacyHint = getToolHint(tool);
      const f = faucetList().find((x) => x.id === faucetId)
        || (legacyHint.faucet ? { id: faucetId, name: 'Faucet', url: legacyHint.faucet, chainId: CHAIN_PRESETS.find((c) => c.key === legacyHint.presetKey)?.chainId ?? null } : null);
      if (!f) return;
      const addr = activeWalletForTools();
      if (f.auto?.type === 'rpc-method') {
        // Faucet có RPC công khai (vd Tempo): gọi thẳng, không cần mở trang hay giải captcha
        if (!addr) { toast('Kết nối ví MetaMask trước đã.'); return; }
        try {
          const res = await fetch(f.auto.rpcUrl, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: f.auto.method, params: (f.auto.params || ['{address}']).map((p) => (p === '{address}' ? addr : p)) }),
          });
          const j = await res.json();
          if (j.error) throw new Error(j.error.message || `RPC ${j.error.code}`);
          markFaucetClaimed(f.id);
          toast(`⚡ ${f.name}: đã gửi yêu cầu nhận ${f.token || 'token'} về ví!`);
        } catch (err) {
          toast(`${f.name} lỗi: ${err?.message || err}`);
        }
        renderAll();
        return;
      }
      // Faucet web (có captcha): mở tab NGAY trong cú bấm (tránh bị chặn popup), copy địa chỉ, rồi tự theo dõi số dư
      window.open(f.url, '_blank', 'noopener');
      markFaucetClaimed(f.id);
      if (addr) {
        try { await navigator.clipboard.writeText(addr); toast(`Đã copy địa chỉ ví — dán vào ${f.name} là xong!`); } catch { toast(`Địa chỉ ví: ${addr}`); }
        if (f.chainId) watchFaucetArrival({ chainId: f.chainId, toolId: tool?.id || '' }).catch(() => {});
      }
      renderAll();
      return;
    }

    if (e.target.closest('[data-step2-refresh]')) {
      await refreshActiveToolStats();
      toast('Đã làm mới số liệu ví!');
      return;
    }

    const dryToolId = e.target.closest('[data-dry-tool]')?.dataset.dryTool;
    if (dryToolId) {
      const t = (state.data.tools || []).find((x) => x.id === dryToolId);
      if (getToolCapabilities(t).dryRun !== 'wrap-unwrap') return toast('Tool này chưa hỗ trợ xem kế hoạch.');
      const hint = getToolHint(t);
      const preset = CHAIN_PRESETS.find((c) => c.key === hint.presetKey);
      const params = readToolParams(dryToolId);
      const addr = activeWalletForTools() || '(chưa kết nối ví)';
      appendTerminalLog({ level: 'info', message: `--- Chạy thử (Dry-run): ${t?.name || dryToolId} ---` });
      appendTerminalLog({ level: 'info', message: `Ví: ${addr} | Mạng: ${preset?.name || params.networkKey || 'Testnet'}` });
      appendTerminalLog({ level: 'ok', message: `Kế hoạch giao dịch: 1) Wrap ${params.amountEth || 0.00005} ETH → WETH${params.doUnwrap !== false ? '  2) Unwrap WETH → ETH (trả lại gas)' : ''}${params.doSelfPing ? '  3) Tự ping vi mô' : ''}` });
      appendTerminalLog({ level: 'warn', message: 'Chế độ Chạy thử không gửi giao dịch nào. Bấm nút xanh ở Bước 3 để farm thật!' });
      return;
    }

    const quickSchedId = e.target.closest('[data-quick-sched]')?.dataset.quickSched;
    if (quickSchedId) {
      const enabled = e.target.closest('[data-quick-sched]').dataset.schedVal === '1';
      const intervalMinutes = Number($('#step4Mins')?.value || 60);
      const params = readToolParams(quickSchedId);
      await api(`/api/tools/${quickSchedId}/schedule`, {
        method: 'PUT',
        body: JSON.stringify({ enabled, intervalMinutes, params }),
      });
      toast(enabled ? `Đã bật tự chạy mỗi ${intervalMinutes} phút.` : 'Đã tắt lịch tự chạy.');
      return refreshState();
    }

    const connectKey = e.target.closest('[data-connect-wallet-key]')?.dataset.connectWalletKey;
    if (connectKey) {
      $('#mmStatusSub').textContent = 'Đang gửi yêu cầu kết nối tới ví…';
      try {
        await walletConn.connect(connectKey);
        toast(`Đã kết nối ví ${formatShortAddress(state.mm.address)}!`);
        renderMetaMaskUi();
      } catch (err) {
        const msg = err?.message || 'Không thể kết nối ví.';
        $('#mmStatusSub').textContent = `⚠️ ${msg}`;
        toast(msg);
      }
      return;
    }

    const presetKey = e.target.closest('[data-add-preset-net]')?.dataset.addPresetNet;
    if (presetKey) {
      const preset = CHAIN_PRESETS.find((n) => n.key === presetKey);
      if (!preset) return;
      try {
        if (!state.mm.connected) await walletConn.connect();
        const res = await switchOrAddNetwork(preset);
        toast(res.action === 'added' ? `Đã thêm mạng ${preset.name} vào MetaMask!` : `Đã chuyển MetaMask sang ${preset.name}!`);
        await walletConn.initSilent();
      } catch (err) {
        toast(`MetaMask: ${err?.message || err}`);
      }
      return;
    }

    const addMmNetId = e.target.closest('[data-add-mm-net]')?.dataset.addMmNet;
    if (addMmNetId) {
      const net = (state.data.networks || []).find((n) => n.id === addMmNetId);
      if (!net) return;
      try {
        const res = await switchOrAddNetwork(net);
        toast(res.action === 'added' ? `Đã thêm mạng ${net.name} vào MetaMask!` : `Đã chuyển MetaMask sang ${net.name}!`);
        await walletConn.initSilent();
      } catch (err) {
        toast(`MetaMask: ${err?.message || err}`);
      }
      return;
    }

    const fillMmBtn = e.target.closest('[data-fill-mm]');
    if (fillMmBtn) {
      if (!state.mm.connected) return toast('Hãy kết nối MetaMask trước.');
      const card = document.querySelector(`[data-tool-card="${CSS.escape(fillMmBtn.dataset.fillMm)}"]`);
      const inp = card?.querySelector(`[data-param="${CSS.escape(fillMmBtn.dataset.fillKey)}"]`);
      if (inp) {
        inp.value = state.mm.address;
        toast(`Đã điền ví ${formatShortAddress(state.mm.address)}!`);
      }
      return;
    }

    const runToolId = e.target.closest('[data-run-tool]')?.dataset.runTool;
    if (runToolId) {
      const params = readToolParams(runToolId);
      if (state.mm.connected && 'walletAddress' in params && !String(params.walletAddress || '').trim() && !(state.data.wallets || []).length) {
        params.walletAddress = state.mm.address;
      }
      switchTab('tools');
      appendTerminalLog({ level: 'info', message: `--- Chạy tool: ${runToolId} ---` });
      try {
        const toolMeta = (state.data.tools || []).find((t) => t.id === runToolId);
        if (!toolMeta) throw new Error('Không tìm thấy tool.');
        const execution = toolExecutionState(toolMeta, { mode: state.mode, asentumProvider: window.asentum, asentumAddress });
        if (!execution.canRun) throw new Error(execution.walletInstalled ? 'Tool này không chạy trong trình duyệt.' : 'Cần cài Asentum Wallet và tải lại trang.');
        if (execution.browser) {
          const rec = await runWebTool({ ...toolMeta, web: toolMeta.web !== false }, params, {
            db: state.data,
            saveDb: () => {
              savePagesLocalState();
              triggerCloudPush();
            },
            todayKey: todayStr,
            computeStreak: computeLocalStreak,
            onLog: appendTerminalLog,
            onStart: (runId) => { toolMeta.runningRunId = runId; renderTools(); },
            onFinish: () => { toolMeta.runningRunId = null; renderTools(); },
            connectedWallet: state.mm.address,
            ethereum: getEthereumProvider(),
          });
          state.data.toolRuns = [rec, ...(state.data.toolRuns || [])].slice(0, 20);
          toast(`Tool "${runToolId}": ${rec.summary}`);
          renderAll();
        } else {
          const res = await api(`/api/tools/${runToolId}/run`, {
            method: 'POST',
            body: JSON.stringify({ params }),
          });
          toast(`Tool "${runToolId}": ${res.run.summary}`);
          await refreshState();
        }
      } catch (err) {
        appendTerminalLog({ level: 'error', message: err.message });
        toast(`Lỗi: ${err.message}`);
      }
      return;
    }

    const stopRunId = e.target.closest('[data-stop-run]')?.dataset.stopRun;
    if (stopRunId) {
      const tool = (state.data.tools || []).find((t) => t.runningRunId === stopRunId);
      if (state.mode === 'pages' || getToolCapabilities(tool).browserOnly) {
        stopWebRun(stopRunId);
      } else {
        await api(`/api/runs/${stopRunId}/stop`, { method: 'POST' });
      }
      toast('Đã gửi lệnh dừng tool.');
      return;
    }

    const saveSchedId = e.target.closest('[data-save-sched]')?.dataset.saveSched;
    if (saveSchedId) {
      const card = document.querySelector(`[data-tool-card="${CSS.escape(saveSchedId)}"]`);
      const enabled = card.querySelector('[data-sched-enabled]').checked;
      const intervalMinutes = Number(card.querySelector('[data-sched-mins]').value || 60);
      const params = readToolParams(saveSchedId);
      await api(`/api/tools/${saveSchedId}/schedule`, {
        method: 'PUT',
        body: JSON.stringify({ enabled, intervalMinutes, params }),
      });
      toast(enabled ? `Đã bật lịch tự chạy mỗi ${intervalMinutes} phút.` : 'Đã tắt lịch tự chạy.');
      return refreshState();
    }

    const viewRunId = e.target.closest('[data-view-run]')?.dataset.viewRun;
    if (viewRunId) {
      const run = (state.data.toolRuns || []).find((r) => r.runId === viewRunId);
      if (run) {
        $('#logTerminal').innerHTML = '';
        (run.logs || []).forEach(appendTerminalLog);
      }
    }
  });

  document.body.addEventListener('change', async (e) => {
    const taskId = e.target.dataset?.toggleTask;
    if (taskId) {
      if (state.mode === 'pages') {
        const key = state.data.today;
        if (!state.data.completions[key]) state.data.completions[key] = {};
        if (e.target.checked) state.data.completions[key][taskId] = new Date().toISOString();
        else delete state.data.completions[key][taskId];
        state.data.completionsToday = state.data.completions[key];
        state.data.streak = computeLocalStreak(state.data.completions);
        savePagesLocalState();
        renderAll();
      } else {
        const res = await api('/api/tasks/toggle', {
          method: 'POST',
          body: JSON.stringify({ taskId, done: e.target.checked }),
        });
        state.data.completionsToday = res.completionsToday;
        if (!state.data.completions) state.data.completions = {};
        state.data.completions[state.data.today] = res.completionsToday;
        state.data.streak = res.streak;
        renderAll();
      }
      triggerCloudPush();
    }
  });

  $('#airdropForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const tasks = [...$('#taskRows').querySelectorAll('.task-edit-row')]
      .map((row) => ({
        id: row.querySelector('[data-task-title]').dataset.taskId || localUid('tsk'),
        title: row.querySelector('[data-task-title]').value.trim(),
        frequency: row.querySelector('[data-task-freq]').value,
        url: row.querySelector('[data-task-url]').value.trim(),
      }))
      .filter((t) => t.title);

    const payload = {
      name: f.elements.name.value.trim(),
      category: f.elements.category.value,
      chain: f.elements.chain.value.trim(),
      priority: f.elements.priority.value,
      status: f.elements.status.value,
      cost: f.elements.cost.value.trim(),
      appUrl: f.elements.appUrl.value.trim(),
      faucetUrl: f.elements.faucetUrl.value.trim(),
      docsUrl: f.elements.docsUrl.value.trim(),
      notes: f.elements.notes.value.trim(),
      tasks,
    };

    const id = f.elements.id.value;
    if (state.mode === 'pages') {
      if (id) {
        const idx = state.data.airdrops.findIndex((a) => a.id === id);
        if (idx >= 0) state.data.airdrops[idx] = { ...state.data.airdrops[idx], ...payload };
      } else {
        state.data.airdrops.unshift({ id: localUid('air'), ...payload });
      }
      savePagesLocalState();
    } else if (id) {
      await api(`/api/airdrops/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
    } else {
      await api('/api/airdrops', { method: 'POST', body: JSON.stringify(payload) });
    }
    toast(id ? 'Đã cập nhật kèo!' : 'Đã thêm kèo mới!');
    $('#airdropModal').classList.add('hidden');
    await refreshState();
    triggerCloudPush();
  });

  $('#walletForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const payload = {
      label: f.elements.label.value.trim(),
      kind: f.elements.kind.value,
      address: f.elements.address.value.trim(),
    };
    try {
      if (state.mode === 'pages') {
        state.data.wallets.push({ id: localUid('wal'), ...payload, stats: {} });
        savePagesLocalState();
      } else {
        await api('/api/wallets', { method: 'POST', body: JSON.stringify(payload) });
      }
      f.reset();
      toast('Đã thêm ví!');
      await refreshState();
      triggerCloudPush();
    } catch (err) {
      toast(err.message);
    }
  });

  $('#btnScanAllWallets').addEventListener('click', async (e) => {
    const btn = e.target;
    btn.disabled = true;
    btn.textContent = 'Đang quét tất cả...';
    try {
      if (state.mode === 'pages') {
        for (const w of state.data.wallets) {
          w.stats = await browserRpcScan(w, state.data.networks);
        }
        savePagesLocalState();
      } else {
        await api('/api/wallets/scan-all', { method: 'POST' });
      }
      toast('Đã quét xong tất cả ví!');
      await refreshState();
    } catch (err) {
      toast(`Lỗi: ${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = '⟳ Quét tất cả On-chain';
    }
  });

  $('#networkForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const payload = {
      name: f.elements.name.value.trim(),
      kind: f.elements.kind.value,
      symbol: f.elements.symbol.value.trim() || 'ETH',
      chainId: Number(f.elements.chainId.value || 0),
      rpcUrl: f.elements.rpcUrl.value.trim(),
      explorerUrl: f.elements.explorerUrl.value.trim(),
    };
    try {
      if (state.mode === 'pages') {
        state.data.networks.push({ id: localUid('net'), ...payload, enabled: true });
        savePagesLocalState();
      } else {
        await api('/api/networks', { method: 'POST', body: JSON.stringify(payload) });
      }
      f.reset();
      toast('Đã thêm mạng RPC!');
      await refreshState();
      triggerCloudPush();
    } catch (err) {
      toast(err.message);
    }
  });

  $('#btnReloadTools').addEventListener('click', async () => {
    await refreshState();
    toast('Đã tải lại danh sách tool từ thư mục tools/.');
  });

  $('#btnOpenNewTool').addEventListener('click', () => {
    $('#newToolForm').reset();
    $('#newToolModal').classList.remove('hidden');
  });

  $('#newToolForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      const res = await api('/api/tools/new', {
        method: 'POST',
        body: JSON.stringify({
          name: f.elements.name.value.trim(),
          slug: f.elements.slug.value.trim(),
          kind: f.elements.kind.value,
          description: f.elements.description.value.trim(),
        }),
      });
      $('#newToolModal').classList.add('hidden');
      toast(`Đã tạo file tools/${res.created.file}!`);
      await refreshState();
    } catch (err) {
      toast(err.message);
    }
  });

  $('#btnClearLog').addEventListener('click', () => {
    $('#logTerminal').innerHTML = '';
  });
}

bindEvents();
initMetaMaskModule();
refreshState().then(() => {
  if (state.mode === 'local') connectSSE();
  initCloudSyncModule();
  renderMetaMaskUi();
});
