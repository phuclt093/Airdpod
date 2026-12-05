import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ethers } from 'ethers';
import { ROOT_DIR, loadEnvFile } from './store.mjs';
import { loadFreeTestnetsConfig } from './token-watcher.mjs';
import { sendNotification } from './notify.mjs';

export const FARM_STATUS_PATH = path.join(ROOT_DIR, 'public', 'data', 'farm-status.json');

const WETH_ABI = [
  'function deposit() payable',
  'function withdraw(uint256 wad)',
  'function balanceOf(address owner) view returns (uint256)',
];

// Chỉ cho phép chạy Cloud Auto-Farm trên danh sách Testnet chainId đã xác minh (chặn tuyệt đối Mainnet!)
const ALLOWED_TESTNET_IDS = new Set([763373, 84532, 1946, 1301, 11155420, 421614, 11155111]);

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function randomBetween(min, max) {
  return min + Math.random() * (max - min);
}

function maskAddress(addr) {
  if (!addr || addr.length < 12) return addr || '';
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

export async function runCloudTestnetFarm({
  privateKey = process.env.TESTNET_PRIVATE_KEY || '',
  targetIds = process.env.FARM_TESTNET_IDS || '',
  dryRun = process.env.FARM_DRY_RUN === '1',
  writeStatus = true,
} = {}) {
  const cfg = await loadFreeTestnetsConfig();
  const filterSet = new Set(
    String(targetIds || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

  const testnets = (cfg.testnets || []).filter((t) => {
    if (!ALLOWED_TESTNET_IDS.has(Number(t.chainId))) return false;
    if (filterSet.size > 0 && !filterSet.has(t.id) && !filterSet.has(String(t.chainId))) return false;
    return true;
  });

  const cleanKey = String(privateKey || '').trim();
  const isDry = dryRun || !cleanKey;

  let walletAddress = '';
  if (!isDry) {
    const tmp = new ethers.Wallet(cleanKey);
    walletAddress = tmp.address;
  }

  const results = [];
  let totalTxs = 0;

  for (const net of testnets) {
    const row = {
      id: net.id,
      name: net.name,
      chainId: net.chainId,
      mode: isDry ? 'dry-run' : 'live',
      ok: false,
      balanceEth: null,
      txs: [],
      note: '',
    };

    try {
      const provider = new ethers.JsonRpcProvider(net.rpcUrl, net.chainId, { staticNetwork: true });
      const blockNumber = await provider.getBlockNumber();

      if (isDry) {
        row.ok = true;
        row.note = `Dry-Run OK (Block #${blockNumber}) — chưa gắn TESTNET_PRIVATE_KEY trong GitHub Secrets`;
        results.push(row);
        continue;
      }

      const wallet = new ethers.Wallet(cleanKey, provider);
      const bal = await provider.getBalance(wallet.address);
      const balEth = Number(ethers.formatEther(bal));
      row.balanceEth = Number(balEth.toFixed(6));

      // Cần ít nhất 0.0004 ETH testnet để làm Wrap + Unwrap an toàn
      if (balEth < 0.0004) {
        row.ok = true;
        row.note = `Số dư thấp (${row.balanceEth} ETH) — hãy claim Faucet trước: ${net.faucetUrl}`;
        results.push(row);
        continue;
      }

      const weth = new ethers.Contract(net.wethAddress, WETH_ABI, wallet);
      // Chọn số lượng ngẫu nhiên nhỏ (0.00002 -> 0.00008 ETH) cho giống giao dịch tự nhiên
      const amountEth = randomBetween(0.00002, 0.00008).toFixed(6);
      const amountWei = ethers.parseEther(amountEth);

      // Bước 1: Wrap ETH -> WETH
      const tx1 = await weth.deposit({ value: amountWei });
      await tx1.wait(1);
      totalTxs += 1;
      row.txs.push({
        action: `Wrap ${amountEth} ETH → WETH`,
        hash: tx1.hash,
        explorerUrl: `${net.explorerUrl.replace(/\/+$/, '')}/tx/${tx1.hash}`,
      });

      // Nghỉ ngẫu nhiên 2–5 giây trước khi Unwrap
      await sleep(Math.round(randomBetween(2000, 5000)));

      // Bước 2: Unwrap WETH -> ETH (trả lại nguyên gas test về ví)
      const tx2 = await weth.withdraw(amountWei);
      await tx2.wait(1);
      totalTxs += 1;
      row.txs.push({
        action: `Unwrap ${amountEth} WETH → ETH`,
        hash: tx2.hash,
        explorerUrl: `${net.explorerUrl.replace(/\/+$/, '')}/tx/${tx2.hash}`,
      });

      row.ok = true;
      row.note = `Farm xong 2 giao dịch (Wrap + Unwrap ${amountEth} ETH)`;
    } catch (err) {
      row.ok = false;
      row.note = err?.shortMessage || err?.message || String(err);
    }

    results.push(row);
  }

  const report = {
    ranAt: new Date().toISOString(),
    mode: isDry ? 'dry-run' : 'live',
    walletMasked: walletAddress ? maskAddress(walletAddress) : 'Chưa gắn TESTNET_PRIVATE_KEY',
    totalTxs,
    networksChecked: results.length,
    results,
  };

  if (writeStatus) {
    await fs.mkdir(path.dirname(FARM_STATUS_PATH), { recursive: true });
    await fs.writeFile(FARM_STATUS_PATH, JSON.stringify(report, null, 2), 'utf8');
  }

  if (!isDry && totalTxs > 0) {
    const lines = [
      `Ví Testnet: ${report.walletMasked} | Tổng giao dịch hôm nay: ${totalTxs} tx`,
      ...results
        .filter((r) => r.txs.length > 0)
        .map((r) => `• ${r.name}: ${r.note}`),
    ];
    await sendNotification('🚜 Airdpod Cloud Auto-Farm Hoàn Tất', lines.join('\n'));
  }

  return report;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await loadEnvFile();
  const report = await runCloudTestnetFarm({ writeStatus: true });
  console.log(
    `[Airdpod Cloud Farm] Chế độ: ${report.mode.toUpperCase()} | Ví: ${report.walletMasked} | Tổng tx: ${report.totalTxs}`,
  );
  for (const r of report.results) {
    console.log(`  - ${r.name.padEnd(26)} ${r.ok ? 'OK' : 'LỖI'} | ${r.note}`);
    for (const tx of r.txs) {
      console.log(`      ↳ ${tx.action}: ${tx.explorerUrl}`);
    }
  }
}
