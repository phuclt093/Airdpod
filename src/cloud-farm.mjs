// Cloud Auto-Farm testnet — mỗi ngày làm vài giao dịch nhỏ, ĐA DẠNG và NGẪU NHIÊN trên các testnet đã xác minh.
// Cách làm học từ tool LT_AirdropTracker: nhiều loại hành động, số lượng/khối lượng/thời điểm ngẫu nhiên,
// có ngày nghỉ, thử lại 1 lần, ngưỡng gas riêng từng mạng, báo Telegram khi sắp hết gas.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ethers } from 'ethers';
import { ROOT_DIR, loadEnvFile } from './store.mjs';
import { loadFreeTestnetsConfig } from './token-watcher.mjs';
import { sendNotification } from './notify.mjs';

export const FARM_STATUS_PATH = path.join(ROOT_DIR, 'public', 'data', 'farm-status.json');

// Chỉ cho phép chạy trên các testnet chainId đã xác minh — chặn tuyệt đối Mainnet!
export const ALLOWED_TESTNET_IDS = new Set([
  5042002, // Arc Testnet
  91342, // GIWA Sepolia
  763373, // Ink Sepolia
  84532, // Base Sepolia
  1946, // Soneium Minato
  11124, // Abstract Sepolia
  1301, // Unichain Sepolia
  11155420, // OP Sepolia
  421614, // Arbitrum Sepolia
  11155111, // Ethereum Sepolia
]);

const WETH_ABI = [
  'function deposit() payable',
  'function withdraw(uint256 wad)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function balanceOf(address owner) view returns (uint256)',
];
const ERC20_ABI = [
  'function transfer(address to, uint256 amount) returns (bool)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function balanceOf(address owner) view returns (uint256)',
];
// Contract siêu nhỏ (gọi gì cũng trả 42) — để có giao dịch "deploy contract"
export const TINY_CONTRACT = '0x600a600c600039600a6000f3602a60005260206000f3';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const maskAddress = (a) => (a && a.length >= 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a || '');
const num = (v, d) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));

export function makeRng(rand = Math.random) {
  return {
    rand,
    float: (a, b) => a + rand() * (b - a),
    int: (a, b) => Math.floor(a + rand() * (b - a + 1)),
    shuffle: (arr) => arr.map((v) => [rand(), v]).sort((x, y) => x[0] - y[0]).map((x) => x[1]),
  };
}

export function readFarmOptions(env = process.env) {
  return {
    minActions: num(env.FARM_MIN_ACTIONS, 2),
    maxActions: num(env.FARM_MAX_ACTIONS, 4),
    minDelaySec: num(env.FARM_MIN_DELAY_SEC, 20),
    maxDelaySec: num(env.FARM_MAX_DELAY_SEC, 120),
    skipChance: num(env.FARM_SKIP_CHANCE, 0.12), // xác suất nghỉ 1 mạng trong ngày, cho giống người thật
    startDelayMaxMin: num(env.FARM_START_DELAY_MAX_MIN, 0), // trễ ngẫu nhiên đầu job (workflow đặt ~150 phút)
    fast: env.FARM_FAST === '1',
    circleApiKey: String(env.CIRCLE_API_KEY || '').trim(), // tuỳ chọn: tự xin USDC/EURC cho Arc qua API chính thức
  };
}

/** Chọn mạng sẽ chạy: lọc chainId hợp lệ, theo FARM_TESTNET_IDS nếu có, không thì theo cờ cloudFarm. */
export function selectTestnets(testnets = [], targetIds = '') {
  const filter = new Set(String(targetIds || '').split(',').map((s) => s.trim()).filter(Boolean));
  return testnets.filter((t) => {
    if (!ALLOWED_TESTNET_IDS.has(Number(t.chainId))) return false;
    if (filter.size > 0) return filter.has(t.id) || filter.has(String(t.chainId));
    return t.cloudFarm !== false;
  });
}

/**
 * Lập kế hoạch hành động cho 1 mạng. Thuần, không gọi mạng — để test được.
 * state: { wethBal: số WETH đang có (đơn vị ether), tokenBal: số dư ERC-20 }
 */
export function buildPlan(net, state = {}, opts = readFarmOptions(), rng = makeRng()) {
  const hasWeth = Boolean(net.wethAddress);
  const hasToken = Boolean(net.erc20?.address);
  const pool = [];
  const add = (k, w) => { for (let i = 0; i < w; i++) pool.push(k); };
  add('selfSend', 2);
  if (hasWeth) { add('wrap', 2); add('unwrap', 1); add('approve', 1); }
  if (hasToken && (state.tokenBal ?? 1) > 0) { add('tokenSelf', 2); if (!hasWeth) add('approve', 1); }
  if (rng.rand() < 0.2) add('deploy', 1);

  const repeatable = new Set(['selfSend', 'tokenSelf']);
  const count = rng.int(opts.minActions, Math.max(opts.minActions, opts.maxActions));
  const plan = [];
  for (const k of rng.shuffle(pool)) {
    if (plan.length >= count) break;
    if (!plan.includes(k) || repeatable.has(k)) plan.push(k);
  }
  // Unwrap cần có WETH: nếu chưa có thì chèn 1 lần wrap trước nó
  const ui = plan.indexOf('unwrap');
  if (ui >= 0 && !(state.wethBal > 0) && !plan.slice(0, ui).includes('wrap')) plan.splice(ui, 0, 'wrap');
  return plan;
}

/**
 * Xin token testnet qua API faucet CHÍNH THỨC của Circle (không phải vượt captcha trang web).
 * Cần CIRCLE_API_KEY của tài khoản Circle Developer — Circle chỉ mở API này cho tài khoản đã nâng cấp mainnet.
 * Docs: https://developers.circle.com/api-reference/wallets/programmable-wallets/request-testnet-tokens
 */
export async function requestCircleDrip({ apiKey, address, blockchain, usdc = true, eurc = true, fetchImpl = fetch }) {
  if (!apiKey) return { ok: false, skipped: true, message: 'Chưa gắn CIRCLE_API_KEY' };
  try {
    const res = await fetchImpl('https://api.circle.com/v1/faucet/drips', {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ address, blockchain, usdc, eurc }),
    });
    if (res.ok) return { ok: true, message: `Đã xin USDC${eurc ? ' + EURC' : ''} qua Circle Faucet API` };
    let detail = '';
    try { detail = (await res.json())?.message || ''; } catch { /* bỏ qua */ }
    const why = res.status === 401 ? 'API key sai/hết hạn'
      : res.status === 403 ? 'tài khoản Circle chưa được mở quyền faucet API (cần nâng cấp mainnet)'
        : res.status === 429 ? 'đã xin quá giới hạn, thử lại sau'
          : `HTTP ${res.status}`;
    return { ok: false, status: res.status, message: `Circle Faucet API từ chối: ${why}${detail ? ` (${detail})` : ''}` };
  } catch (err) {
    return { ok: false, message: `Không gọi được Circle Faucet API: ${err?.message || err}` };
  }
}

const LABELS = {
  selfSend: 'Gửi cho chính mình',
  wrap: 'Wrap → WETH',
  unwrap: 'Unwrap WETH',
  approve: 'Approve token',
  tokenSelf: 'Chuyển token ERC-20 cho chính mình',
  deploy: 'Deploy contract nhỏ',
};

async function farmOneNetwork(net, wallet, opts, rng, row) {
  const provider = wallet.provider;
  const me = wallet.address;
  const decimals = 18;
  let bal = Number(ethers.formatUnits(await provider.getBalance(me), decimals));
  row.balance = Number(bal.toFixed(6));
  const minBal = num(net.minBalance, 0.0004);
  // Mạng có faucet API chính thức (Arc → Circle): tự xin khi sắp hết gas, rồi chờ token về
  if (bal < minBal && net.circleFaucet && opts.circleApiKey) {
    const drip = await requestCircleDrip({ apiKey: opts.circleApiKey, address: me, blockchain: net.circleFaucet });
    row.faucet = drip.message;
    if (drip.ok) {
      for (let i = 0; i < 15 && bal < minBal; i++) {
        await sleep(opts.fast ? 50 : 6000);
        bal = Number(ethers.formatUnits(await provider.getBalance(me), decimals));
      }
      row.balance = Number(bal.toFixed(6));
    }
  }
  if (bal < minBal) {
    row.ok = true; row.lowBalance = true;
    row.note = `Sắp hết gas (${row.balance} ${net.symbol}, cần ≥ ${minBal}) — xin faucet: ${net.faucetUrl}${row.faucet ? ` | ${row.faucet}` : ''}`;
    return;
  }

  const weth = net.wethAddress ? new ethers.Contract(net.wethAddress, WETH_ABI, wallet) : null;
  const token = net.erc20?.address ? new ethers.Contract(net.erc20.address, ERC20_ABI, wallet) : null;
  let wethBal = 0, tokenBal = 0;
  if (weth) { try { wethBal = Number(ethers.formatEther(await weth.balanceOf(me))); } catch { /* bỏ qua */ } }
  if (token) { try { tokenBal = Number(ethers.formatUnits(await token.balanceOf(me), net.erc20.decimals ?? 18)); } catch { /* bỏ qua */ } }

  const plan = buildPlan(net, { wethBal, tokenBal }, opts, rng);
  row.plan = plan;
  const [lo, hi] = Array.isArray(net.amountRange) ? net.amountRange : [0.00002, 0.00008];
  const amount = () => ethers.parseUnits(rng.float(lo, Math.min(hi, bal / 20)).toFixed(6), decimals);
  let wrapped = 0n;

  const actions = {
    selfSend: () => wallet.sendTransaction({ to: me, value: amount() }),
    wrap: () => { const v = amount(); wrapped += v; return weth.deposit({ value: v }); },
    unwrap: async () => {
      const have = await weth.balanceOf(me);
      const v = wrapped > 0n && wrapped <= have ? wrapped : have / 2n;
      wrapped = 0n;
      return weth.withdraw(v > 0n ? v : have);
    },
    approve: () => {
      const c = weth || token;
      const d = weth ? 18 : net.erc20.decimals ?? 18;
      return c.approve(me, ethers.parseUnits(rng.float(0.1, 1).toFixed(2), d));
    },
    tokenSelf: () => {
      const d = net.erc20.decimals ?? 18;
      const v = Math.min(rng.float(0.01, 0.2), tokenBal / 4);
      return token.transfer(me, ethers.parseUnits(v.toFixed(Math.min(6, d)), d));
    },
    deploy: () => wallet.sendTransaction({ data: TINY_CONTRACT }),
  };

  const explorer = String(net.explorerUrl || '').replace(/\/+$/, '');
  for (let i = 0; i < plan.length; i++) {
    const k = plan[i];
    try {
      let tx;
      try { tx = await actions[k](); }
      catch (e1) { await sleep(opts.fast ? 500 : 8000); tx = await actions[k](); } // thử lại 1 lần
      const rc = await tx.wait(1, 120_000);
      row.txs.push({ action: LABELS[k], hash: tx.hash, ok: rc?.status === 1, explorerUrl: `${explorer}/tx/${tx.hash}` });
    } catch (err) {
      row.txs.push({ action: LABELS[k], ok: false, error: String(err?.shortMessage || err?.message || err).slice(0, 160) });
      break; // lỗi thì dừng mạng này, không cố tiếp
    }
    if (i < plan.length - 1) await sleep(opts.fast ? 300 : rng.int(opts.minDelaySec, opts.maxDelaySec) * 1000);
  }
  const done = row.txs.filter((t) => t.ok).length;
  row.ok = done === plan.length;
  row.note = row.ok ? `${row.faucet ? `💧 ${row.faucet}. ` : ''}Xong ${done} giao dịch: ${plan.map((k) => LABELS[k]).join(', ')}` : `Dừng sau ${done}/${plan.length} giao dịch (lỗi: ${row.txs.at(-1)?.error || '?'})`;
}

export async function runCloudTestnetFarm({
  privateKey = process.env.TESTNET_PRIVATE_KEY || '',
  targetIds = process.env.FARM_TESTNET_IDS || '',
  dryRun = process.env.FARM_DRY_RUN === '1',
  writeStatus = true,
  opts = readFarmOptions(),
  rng = makeRng(),
} = {}) {
  const cfg = await loadFreeTestnetsConfig();
  const testnets = rng.shuffle(selectTestnets(cfg.testnets || [], targetIds));
  const cleanKey = String(privateKey || '').trim();
  const isDry = dryRun || !cleanKey;
  const walletAddress = isDry ? '' : new ethers.Wallet(cleanKey).address;

  if (!isDry && opts.startDelayMaxMin > 0) {
    const m = rng.int(0, opts.startDelayMaxMin);
    console.log(`[Cloud Farm] Nghỉ ngẫu nhiên ${m} phút trước khi bắt đầu (giờ farm không cố định mỗi ngày)`);
    await sleep(m * 60_000);
  }

  const results = [];
  for (let n = 0; n < testnets.length; n++) {
    const net = testnets[n];
    const row = { id: net.id, name: net.name, chainId: net.chainId, mode: isDry ? 'dry-run' : 'live', ok: false, balance: null, symbol: net.symbol, plan: [], txs: [], note: '' };
    try {
      const provider = new ethers.JsonRpcProvider(net.rpcUrl, net.chainId, { staticNetwork: true });
      const real = Number((await provider.getNetwork()).chainId);
      if (real !== Number(net.chainId)) throw new Error(`RPC trả về chainId ${real}, cần ${net.chainId}`);
      if (isDry) {
        row.ok = true;
        row.plan = buildPlan(net, {}, opts, rng);
        row.note = `Dry-run OK (block #${await provider.getBlockNumber()}) — kế hoạch: ${row.plan.map((k) => LABELS[k]).join(', ')}`;
      } else if (rng.rand() < opts.skipChance) {
        row.ok = true; row.skipped = true; row.note = 'Hôm nay nghỉ mạng này (ngẫu nhiên, cho giống người thật)';
      } else {
        await farmOneNetwork(net, new ethers.Wallet(cleanKey, provider), opts, rng, row);
      }
    } catch (err) {
      row.ok = false;
      row.note = err?.shortMessage || err?.message || String(err);
    }
    results.push(row);
    if (!isDry && n < testnets.length - 1 && !row.skipped) await sleep(opts.fast ? 300 : rng.int(30, 150) * 1000);
  }

  const totalTxs = results.reduce((s, r) => s + r.txs.filter((t) => t.ok).length, 0);
  const report = {
    ranAt: new Date().toISOString(),
    mode: isDry ? 'dry-run' : 'live',
    walletMasked: walletAddress ? maskAddress(walletAddress) : 'Chưa gắn TESTNET_PRIVATE_KEY',
    totalTxs,
    networksChecked: results.length,
    lowBalance: results.filter((r) => r.lowBalance).map((r) => ({ name: r.name, faucetUrl: (testnets.find((t) => t.id === r.id) || {}).faucetUrl })),
    results,
  };

  if (writeStatus) {
    await fs.mkdir(path.dirname(FARM_STATUS_PATH), { recursive: true });
    await fs.writeFile(FARM_STATUS_PATH, JSON.stringify(report, null, 2), 'utf8');
  }

  if (!isDry) {
    const lines = [
      `Ví: ${report.walletMasked} | Tổng: ${totalTxs} giao dịch`,
      ...results.map((r) => `${r.ok ? (r.skipped ? '💤' : r.lowBalance ? '⚠️' : '✅') : '❌'} ${r.name}: ${r.note}`),
    ];
    await sendNotification(report.lowBalance.length ? '🚜 Cloud Farm — có mạng sắp hết gas' : '🚜 Cloud Farm hoàn tất', lines.join('\n'));
  }
  return report;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await loadEnvFile();
  const report = await runCloudTestnetFarm({ writeStatus: true });
  console.log(`[Airdpod Cloud Farm] ${report.mode.toUpperCase()} | Ví: ${report.walletMasked} | Tổng tx: ${report.totalTxs}`);
  for (const r of report.results) {
    console.log(`  - ${r.name.padEnd(28)} ${r.ok ? 'OK ' : 'LỖI'} | ${r.note}`);
    for (const tx of r.txs) console.log(`      ↳ ${tx.ok ? '✓' : '✗'} ${tx.action}${tx.explorerUrl ? ': ' + tx.explorerUrl : ''}`);
  }
}
