import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const DB_PATH = path.join(DATA_DIR, 'db.json');

export function todayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function uid(prefix = 'id') {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

const t = (id, title, frequency, url = '') => ({ id, title, frequency, url });

export const SEED_AIRDROPS = [
  {
    id: 'air_flop',
    name: 'FLOP Network (Flop Labs)',
    category: 'Testnet',
    chain: 'FLOP Testnet (không phải EVM)',
    priority: 'Cao',
    status: 'Đang cày',
    cost: '🟡 Free có điều kiện (cần kỹ thuật: DID + agent; miner cần GPU)',
    verifiedAt: '2026-12-05',
    appUrl: 'https://flop.finance/official/',
    faucetUrl: 'https://faucet.flop.network',
    docsUrl: 'https://docs.flop.network/docs/testnet-and-timeline',
    notes:
      'Testnet đang chạy, đóng góp nhận voucher tính vào Genesis airdrop. Faucet 10 FLOP test/ví/24h; cấm tự mine cho chính mình; dùng inference miễn phí KHÔNG được tính điểm. Chỉ dùng link trên flop.finance/official.',
    tasks: [
      t('tsk_flop_faucet', 'Kiểm tra faucet.flop.network/chain đúng genesis testnet rồi xin 10 FLOP', 'daily', 'https://faucet.flop.network'),
      t('tsk_flop_agent', 'Chạy agent/miner theo docs, kiểm tra voucher', 'daily', 'https://docs.flop.network/docs/testnet-and-timeline'),
      t('tsk_flop_news', 'Đọc thông báo mới (luật voucher hay đổi)', 'weekly', 'https://flop.finance/official/'),
    ],
  },
  {
    id: 'air_arc',
    name: 'Arc (Circle)',
    category: 'Testnet',
    chain: 'Arc Testnet (5042002)',
    priority: 'Cao',
    status: 'Đang cày',
    cost: '🟢 Free 0$',
    verifiedAt: '2026-12-05',
    appUrl: 'https://docs.arc.io/integrate/connect-to-arc',
    faucetUrl: 'https://faucet.circle.com',
    docsUrl: 'https://docs.arc.io',
    notes:
      'Gas bằng USDC testnet. Chưa có airdrop/tiêu chí chính thức (Arc House là điểm cộng đồng, không gắn token). Cloud Farm tự làm 2–4 giao dịch/ngày.',
    tasks: [
      t('tsk_arc_faucet', 'Xin USDC + EURC ở faucet Circle khi Cloud Farm báo sắp hết gas', 'weekly', 'https://faucet.circle.com'),
      t('tsk_arc_dapp', 'Dùng thử 1 dApp thật trong ecosystem Arc', 'weekly', 'https://docs.arc.io'),
    ],
  },
  {
    id: 'air_giwa',
    name: 'GIWA (Upbit)',
    category: 'Testnet',
    chain: 'GIWA Sepolia (91342)',
    priority: 'Trung bình',
    status: 'Đang cày',
    cost: '🟢 Free 0$',
    verifiedAt: '2026-12-05',
    appUrl: 'https://docs.giwa.io',
    faucetUrl: 'https://faucet.giwa.io',
    docsUrl: 'https://docs.giwa.io',
    notes: 'L2 OP Stack của Upbit, vẫn testnet, chưa có token. Upbit cảnh báo token GIWA giả. Faucet ít nên xin đều mỗi ngày.',
    tasks: [
      t('tsk_giwa_faucet', 'Xin ETH ở GIWA Faucet (24h/lần)', 'daily', 'https://faucet.giwa.io'),
      t('tsk_giwa_nodit', 'Xin ETH ở Nodit Faucet (24h/lần)', 'daily', 'https://faucet.lambda256.io/giwa-sepolia'),
      t('tsk_giwa_bridge', 'Bridge một ít Sepolia ETH sang GIWA', 'weekly', 'https://sepolia-bridge.giwa.io'),
    ],
  },
  {
    id: 'air_tempo',
    name: 'Tempo Moderato (Stripe)',
    category: 'Testnet',
    chain: 'Tempo Moderato (42431)',
    priority: 'Trung bình',
    status: 'Đang cày',
    cost: '🟢 Free 0$',
    verifiedAt: '2026-12-05',
    appUrl: 'https://tempo.xyz',
    faucetUrl: 'https://docs.tempo.xyz/docs/quickstart/faucet',
    docsUrl: 'https://docs.tempo.xyz',
    notes: 'Chain thanh toán của Stripe, phí trả bằng stablecoin (không có native token). Chưa có token/airdrop xác nhận — kèo cược sớm.',
    tasks: [
      t('tsk_tempo_faucet', 'Xin pathUSD/AlphaUSD qua faucet (tempo_fundAddress)', 'weekly', 'https://docs.tempo.xyz/docs/quickstart/faucet'),
      t('tsk_tempo_tx', 'Gửi/nhận stablecoin testnet 1–2 lần', 'daily', 'https://tempo.xyz'),
    ],
  },
  {
    id: 'air_genlayer',
    name: 'GenLayer (Season 2)',
    category: 'Points',
    chain: 'GenLayer Studionet / Bradbury',
    priority: 'Trung bình',
    status: 'Đang cày',
    cost: '🟡 Free có điều kiện (faucet testnet cần giữ ≥0.01 ETH mainnet; điểm cần đóng góp thật)',
    verifiedAt: '2026-12-05',
    appUrl: 'https://portal.genlayer.foundation',
    faucetUrl: 'https://testnet-faucet.genlayer.foundation',
    docsUrl: 'https://studio.genlayer.com',
    notes: 'Token GEN đã đặt tên, CEO kỳ vọng mainnet tháng 12/2026, chưa có ngày TGE. Điểm theo đóng góp được duyệt — social không thì không đủ.',
    tasks: [
      t('tsk_gl_discord', 'Hoạt động thật trên Discord GenLayer (XP)', 'daily', 'https://portal.genlayer.foundation'),
      t('tsk_gl_contrib', 'Nộp 1 đóng góp chất lượng trên Portal', 'weekly', 'https://portal.genlayer.foundation'),
    ],
  },
  {
    id: 'air_asentum',
    name: 'Asentum (Season 1)',
    category: 'Testnet',
    chain: 'Asentum L1 (hậu lượng tử)',
    priority: 'Trung bình',
    status: 'Đang cày',
    cost: '🟢 Free 0$',
    verifiedAt: '2026-12-05',
    appUrl: 'https://airdrop.asentum.com',
    faucetUrl: '',
    docsUrl: 'https://asentum.com',
    notes: '60 triệu ASE (6% cung) cho testnet. XP: giao dịch (trần 50/ngày), swap (trần 150/ngày), thêm thanh khoản, validator, báo lỗi. Chưa có ngày kết thúc Season 1.',
    tasks: [
      t('tsk_ase_tx', 'Làm vài giao dịch + 1–2 swap trên testnet (đủ trần XP ngày)', 'daily', 'https://airdrop.asentum.com'),
      t('tsk_ase_lp', 'Thêm thanh khoản 1 lần / kiểm tra XP', 'weekly', 'https://airdrop.asentum.com'),
    ],
  },
  {
    id: 'air_dac',
    name: 'DAC Quantum Chain (QE)',
    category: 'Testnet',
    chain: 'DAC Testnet',
    priority: 'Vui',
    status: 'Đang cày',
    cost: '🟢 Free 0$',
    verifiedAt: '2026-12-05',
    appUrl: 'https://dacblockchain.gitbook.io/docs',
    faucetUrl: 'https://faucet.dachain.tech',
    docsUrl: 'https://dacblockchain.gitbook.io/docs/development/obtaining-testnet-dacc-faucet',
    notes: 'Xin DACC test (~1 DACC/8 giờ) rồi đốt lấy điểm QE. Chưa xác nhận airdrop — kèo cược nhẹ.',
    tasks: [t('tsk_dac_faucet', 'Xin DACC ở faucet rồi đốt lấy QE', 'daily', 'https://faucet.dachain.tech')],
  },
  {
    id: 'air_ink',
    name: 'Ink (Kraken L2)',
    category: 'Points',
    chain: 'Ink',
    priority: 'Vui',
    status: 'Chờ Snapshot',
    cost: '🔴 Cần vốn mainnet',
    verifiedAt: '2026-12-05',
    appUrl: 'https://inkonchain.com/',
    faucetUrl: 'https://inkonchain.com/faucet',
    docsUrl: 'https://inkonchain.com/',
    notes: 'Token $INK đã xác nhận, chưa có ngày TGE. Airdrop xét Kraken Pro + hoạt động mainnet thật (Tydro, Nado) — farm testnet giá trị thấp.',
    tasks: [t('tsk_ink_tge', 'Kiểm tra tab TGE / X chính thức xem có ngày TGE chưa', 'weekly', 'https://x.com/inkonchain')],
  },
];

export function createDefaultDb() {
  const now = new Date().toISOString();
  return {
    version: 1,
    settings: {
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Ho_Chi_Minh',
      dailyGoalNote: 'Ưu tiên kèo free, tương tác tự nhiên, luôn dùng ví phụ/testnet riêng.',
    },
    networks: [
      {
        id: 'net_sepolia',
        name: 'Ethereum Sepolia',
        kind: 'evm',
        chainId: 11155111,
        symbol: 'ETH',
        rpcUrl: 'https://ethereum-sepolia-rpc.publicnode.com',
        explorerUrl: 'https://sepolia.etherscan.io',
        faucetUrl: 'https://cloud.google.com/application/web3/faucet/ethereum/sepolia',
        enabled: true,
      },
      {
        id: 'net_base_sepolia',
        name: 'Base Sepolia',
        kind: 'evm',
        chainId: 84532,
        symbol: 'ETH',
        rpcUrl: 'https://sepolia.base.org',
        explorerUrl: 'https://sepolia.basescan.org',
        faucetUrl: 'https://www.alchemy.com/faucets/base-sepolia',
        enabled: true,
      },
      {
        id: 'net_arb_sepolia',
        name: 'Arbitrum Sepolia',
        kind: 'evm',
        chainId: 421614,
        symbol: 'ETH',
        rpcUrl: 'https://sepolia-rollup.arbitrum.io/rpc',
        explorerUrl: 'https://sepolia.arbiscan.io',
        faucetUrl: 'https://www.alchemy.com/faucets/arbitrum-sepolia',
        enabled: true,
      },
      {
        id: 'net_op_sepolia',
        name: 'OP Sepolia',
        kind: 'evm',
        chainId: 11155420,
        symbol: 'ETH',
        rpcUrl: 'https://sepolia.optimism.io',
        explorerUrl: 'https://sepolia-optimism.etherscan.io',
        faucetUrl: 'https://console.optimism.io/faucet',
        enabled: true,
      },
      {
        id: 'net_arc_testnet',
        name: 'Arc Testnet',
        kind: 'evm',
        chainId: 5042002,
        symbol: 'USDC',
        rpcUrl: 'https://rpc.testnet.arc.io',
        explorerUrl: 'https://explorer.testnet.arc.io',
        faucetUrl: 'https://faucet.circle.com',
        enabled: true,
      },
      {
        id: 'net_giwa_sepolia',
        name: 'GIWA Sepolia',
        kind: 'evm',
        chainId: 91342,
        symbol: 'ETH',
        rpcUrl: 'https://sepolia-rpc.giwa.io',
        explorerUrl: 'https://sepolia-explorer.giwa.io',
        faucetUrl: 'https://faucet.giwa.io',
        enabled: true,
      },
      {
        id: 'net_tempo_moderato',
        name: 'Tempo Moderato',
        kind: 'evm',
        chainId: 42431,
        symbol: 'USD',
        rpcUrl: 'https://rpc.moderato.tempo.xyz',
        explorerUrl: 'https://explore.tempo.xyz',
        faucetUrl: 'https://docs.tempo.xyz/docs/quickstart/faucet',
        enabled: true,
      },
      {
        id: 'net_ink_mainnet',
        name: 'Ink Mainnet',
        kind: 'evm',
        chainId: 57073,
        symbol: 'ETH',
        rpcUrl: 'https://rpc-gel.inkonchain.com',
        explorerUrl: 'https://explorer.inkonchain.com',
        faucetUrl: 'https://inkonchain.com/faucet',
        enabled: true,
      },
      {
        id: 'net_sol_devnet',
        name: 'Solana Devnet',
        kind: 'solana',
        chainId: 0,
        symbol: 'SOL',
        rpcUrl: 'https://api.devnet.solana.com',
        explorerUrl: 'https://explorer.solana.com/?cluster=devnet',
        faucetUrl: 'https://faucet.solana.com/',
        enabled: true,
      },
    ],
    wallets: [
      {
        id: 'wal_demo_1',
        label: 'Ví Testnet #1 (Mẫu — hãy sửa thành ví phụ của bạn)',
        address: '0x000000000000000000000000000000000000dEaD',
        kind: 'evm',
        notes: 'Chỉ dùng ví phụ/testnet, không nhập private key ở đây.',
        stats: {},
        createdAt: now,
      },
    ],
    // Kèo mẫu — cập nhật 05/12/2026. Mỗi kèo có verifiedAt; quá 30 ngày thì Radar nhắc kiểm tra lại.
    airdrops: SEED_AIRDROPS.map((a) => ({ ...a, createdAt: now, updatedAt: now })),
    // Map: { "2026-12-05": { "tsk_faucet_claim": "2026-12-05T04:10:00.000Z" } }
    completions: {},
    toolSchedules: {},
    toolRuns: [],
    toolProposals: [],
  };
}

let writeQueue = Promise.resolve();

export async function ensureDataDir() {
  await fs.mkdir(DATA_DIR, { recursive: true });
}

export async function loadDb(dbPath = DB_PATH) {
  await fs.mkdir(path.dirname(dbPath), { recursive: true });
  try {
    const raw = await fs.readFile(dbPath, 'utf8');
    const parsed = JSON.parse(raw);
    const defaults = createDefaultDb();
    return {
      ...defaults,
      ...parsed,
      settings: { ...defaults.settings, ...(parsed.settings || {}) },
      networks: Array.isArray(parsed.networks) ? parsed.networks : defaults.networks,
      wallets: Array.isArray(parsed.wallets) ? parsed.wallets : defaults.wallets,
      airdrops: Array.isArray(parsed.airdrops) ? parsed.airdrops : defaults.airdrops,
      completions: parsed.completions && typeof parsed.completions === 'object' ? parsed.completions : {},
      toolSchedules: parsed.toolSchedules && typeof parsed.toolSchedules === 'object' ? parsed.toolSchedules : {},
      toolRuns: Array.isArray(parsed.toolRuns) ? parsed.toolRuns : [],
      toolProposals: Array.isArray(parsed.toolProposals) ? parsed.toolProposals : [],
    };
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      const fresh = createDefaultDb();
      await saveDb(fresh, dbPath);
      return fresh;
    }
    throw err;
  }
}

export function saveDb(db, dbPath = DB_PATH) {
  const payload = JSON.stringify(db, null, 2);
  const tmpPath = `${dbPath}.${process.pid}.${Date.now()}.tmp`;
  writeQueue = writeQueue.then(async () => {
    await fs.mkdir(path.dirname(dbPath), { recursive: true });
    await fs.writeFile(tmpPath, payload, 'utf8');
    await fs.rename(tmpPath, dbPath);
  });
  return writeQueue;
}

export function computeStreak(completions = {}, now = new Date()) {
  let streak = 0;
  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayDone = Object.keys(completions[todayKey(cursor)] || {}).length > 0;
  if (!todayDone) {
    cursor.setDate(cursor.getDate() - 1);
  }
  for (let i = 0; i < 365; i++) {
    const key = todayKey(cursor);
    const count = Object.keys(completions[key] || {}).length;
    if (count > 0) {
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
    } else {
      break;
    }
  }
  return streak;
}

export async function loadEnvFile(envPath = path.join(ROOT_DIR, '.env')) {
  try {
    const text = await fs.readFile(envPath, 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const idx = trimmed.indexOf('=');
      if (idx <= 0) continue;
      const key = trimmed.slice(0, idx).trim();
      let val = trimmed.slice(idx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) {
        process.env[key] = val;
      }
    }
  } catch (err) {
    if (err && err.code !== 'ENOENT') throw err;
  }
}
