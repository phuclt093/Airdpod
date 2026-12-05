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
    airdrops: [
      {
        id: 'air_sepolia_starter',
        name: 'EVM Testnet Starter Pack',
        category: 'Testnet',
        chain: 'EVM',
        priority: 'Cao',
        status: 'Đang cày',
        cost: 'Free (0$)',
        appUrl: 'https://sepolia.basescan.org',
        faucetUrl: 'https://www.alchemy.com/faucets/base-sepolia',
        docsUrl: 'https://chainlist.org/?testnets=true',
        notes: 'Bộ nhiệm vụ mẫu để luyện giữ tx count đều hằng tuần trên các mạng EVM Testnet.',
        tasks: [
          {
            id: 'tsk_faucet_claim',
            title: 'Claim faucet ETH Testnet (Sepolia / Base Sepolia)',
            frequency: 'daily',
            url: 'https://www.alchemy.com/faucets/base-sepolia',
          },
          {
            id: 'tsk_testnet_tx',
            title: 'Thực hiện 1–2 giao dịch swap/bridge trên mạng testnet',
            frequency: 'daily',
            url: 'https://superbridge.app/base-sepolia',
          },
          {
            id: 'tsk_check_stats',
            title: 'Chạy tool "Kiểm tra ví EVM Testnet" để xem tx count',
            frequency: 'weekly',
            url: '',
          },
        ],
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'air_defillama_hunt',
        name: 'Săn dự án Tokenless (DeFiLlama)',
        category: 'Points',
        chain: 'Multi-chain',
        priority: 'Trung bình',
        status: 'Đang cày',
        cost: 'Free / Testnet',
        appUrl: 'https://defillama.com/airdrops',
        faucetUrl: '',
        docsUrl: 'https://defillama.com/',
        notes: 'Quét các dự án chưa có token trên tab Radar để chọn 2–3 kèo free chất lượng nhất theo dõi mỗi tuần.',
        tasks: [
          {
            id: 'tsk_scan_radar',
            title: 'Quét Radar DeFiLlama tìm dự án chưa ra token mới nổi',
            frequency: 'weekly',
            url: 'https://defillama.com/airdrops',
          },
        ],
        createdAt: now,
        updatedAt: now,
      },
    ],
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
