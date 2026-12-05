#!/usr/bin/env node
// Trình tự động cài đặt Auto-Farm cho Airdpod (0 gõ sai tên biến!):
// - Tự tạo mới hoặc kiểm tra/chuẩn hóa Private Key ví Testnet phụ (chặn nhầm Seed Phrase 12 từ)
// - Tự ghi vào .env đúng tên biến TESTNET_PRIVATE_KEY
// - Tự bật lịch chạy mỗi ngày trên Windows (Task Scheduler) / Linux (systemd)
// - Hoặc tự đẩy Secret lên GitHub Actions (nếu có gh CLI) / mở đúng trang New Secret
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline/promises';
import { execFileSync, spawnSync } from 'node:child_process';
import { ethers } from 'ethers';
import { ROOT_DIR, loadEnvFile } from './store.mjs';
import { sendNotification } from './notify.mjs';

const ENV_PATH = path.join(ROOT_DIR, '.env');
const TASK_NAME = 'Airdpod-Daily-Testnet-Farm';
const isWin = process.platform === 'win32';

export function normalizeAndValidatePrivateKey(raw) {
  const s = String(raw || '').trim();
  if (!s) throw new Error('Bạn chưa nhập Private Key.');
  if (s.split(/\s+/).length >= 11) {
    throw new Error('Đây là Seed Phrase (12–24 từ), KHÔNG phải Private Key! Tuyệt đối không dán Seed Phrase.');
  }
  const hex = s.startsWith('0x') || s.startsWith('0X') ? `0x${s.slice(2)}` : `0x${s}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error('Private Key không hợp lệ (cần đúng 64 ký tự hex, có hoặc không có 0x ở đầu).');
  }
  const wallet = new ethers.Wallet(hex);
  return { privateKey: hex, address: wallet.address };
}

export async function upsertEnvVars(updates, envPath = ENV_PATH) {
  let content = '';
  try {
    content = await fs.readFile(envPath, 'utf8');
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
  }
  const lines = content ? content.split(/\r?\n/) : ['# Cấu hình Airdpod — tạo tự động bởi npm run setup:auto (KHÔNG commit file này!)'];
  const seen = new Set();
  const nextLines = lines.map((line) => {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=/);
    if (m && Object.prototype.hasOwnProperty.call(updates, m[1])) {
      seen.add(m[1]);
      return `${m[1]}=${updates[m[1]]}`;
    }
    return line;
  });
  for (const [k, v] of Object.entries(updates)) {
    if (!seen.has(k)) nextLines.push(`${k}=${v}`);
  }
  await fs.writeFile(envPath, nextLines.join('\n').replace(/\n+$/, '\n'), 'utf8');
  if (!isWin) {
    try { await fs.chmod(envPath, 0o600); } catch {}
  }
}

function installLocalSchedule() {
  const nodeExe = process.execPath;
  const scriptPath = path.join(ROOT_DIR, 'src', 'cloud-farm.mjs');
  if (isWin) {
    execFileSync(
      'schtasks',
      ['/Create', '/F', '/SC', 'DAILY', '/ST', '08:00', '/TN', TASK_NAME, '/TR', `"${nodeExe}" "${scriptPath}"`],
      { stdio: 'inherit' },
    );
    return `Đã bật Windows Task Scheduler (${TASK_NAME}): tự chạy mỗi ngày lúc 08:00 sáng.`;
  }
  const unitDir = path.join(os.homedir(), '.config', 'systemd', 'user');
  execFileSync('mkdir', ['-p', unitDir]);
  const svc = `[Unit]\nDescription=Airdpod Daily Testnet Farm\nWants=network-online.target\nAfter=network-online.target\n\n[Service]\nType=oneshot\nWorkingDirectory=${ROOT_DIR}\nExecStart="${nodeExe}" "${scriptPath}"\nNice=10\n`;
  const tmr = `[Unit]\nDescription=Airdpod Daily Testnet Farm Timer\n\n[Timer]\nOnCalendar=*-*-* 08:00:00 Asia/Ho_Chi_Minh\nRandomizedDelaySec=2h\nPersistent=true\n\n[Install]\nWantedBy=timers.target\n`;
  fs.writeFile(path.join(unitDir, 'airdpod-farm.service'), svc);
  fs.writeFile(path.join(unitDir, 'airdpod-farm.timer'), tmr);
  execFileSync('systemctl', ['--user', 'daemon-reload']);
  execFileSync('systemctl', ['--user', 'enable', '--now', 'airdpod-farm.timer']);
  return 'Đã bật systemd user timer (airdpod-farm.timer): tự chạy mỗi ngày 08:00–10:00.';
}

function removeLocalSchedule() {
  if (isWin) {
    try { execFileSync('schtasks', ['/Delete', '/F', '/TN', TASK_NAME], { stdio: 'inherit' }); } catch {}
    return `Đã tắt Windows Task Scheduler (${TASK_NAME}).`;
  }
  try { execFileSync('systemctl', ['--user', 'disable', '--now', 'airdpod-farm.timer'], { stdio: 'ignore' }); } catch {}
  return 'Đã tắt systemd user timer (airdpod-farm.timer).';
}

function trySetGitHubSecret(secretName, secretValue) {
  const check = spawnSync('gh', ['auth', 'status'], { stdio: 'ignore' });
  if (check.status !== 0) return { ok: false, reason: 'no-gh' };
  const res = spawnSync('gh', ['secret', 'set', secretName], {
    cwd: ROOT_DIR,
    input: secretValue,
    encoding: 'utf8',
  });
  return { ok: res.status === 0, reason: res.stderr || '' };
}

async function main() {
  await loadEnvFile();

  if (process.argv.includes('--off')) {
    console.log(removeLocalSchedule());
    return;
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log('\n🪂 Airdpod — Tự động Cài đặt Auto-Farm (0 gõ sai tên biến)\n');
    console.log('⚠️  CHỈ DÙNG VÍ TESTNET PHỤ RIÊNG (0$ TIỀN THẬT). Tuyệt đối không dùng ví chính!\n');

    let keyInfo = null;
    if (process.env.TESTNET_PRIVATE_KEY) {
      try {
        keyInfo = normalizeAndValidatePrivateKey(process.env.TESTNET_PRIVATE_KEY);
        console.log(`Đã thấy ví Testnet trong .env: ${keyInfo.address}`);
        const keep = (await rl.question('Giữ nguyên ví này? (Y/n): ')).trim().toLowerCase();
        if (keep === 'n' || keep === 'no') keyInfo = null;
      } catch {
        keyInfo = null;
      }
    }

    if (!keyInfo) {
      console.log('Chọn cách thiết lập ví Testnet phụ:');
      console.log('  1. Tự tạo 1 ví Testnet phụ mới hoàn toàn (khuyên dùng — an toàn nhất)');
      console.log('  2. Dán Private Key của ví phụ có sẵn');
      const choice = (await rl.question('Chọn (1 hoặc 2, mặc định 1): ')).trim() || '1';

      if (choice === '1') {
        const fresh = ethers.Wallet.createRandom();
        keyInfo = { privateKey: fresh.privateKey, address: fresh.address };
        console.log('\n✅ Đã tạo ví Testnet phụ mới:');
        console.log(`   Địa chỉ công khai (dùng để xin Faucet): ${keyInfo.address}`);
        console.log('   (Private Key đã được tự động lưu vào file .env cục bộ — không commit lên Git)\n');
      } else {
        while (!keyInfo) {
          const raw = await rl.question('Dán Private Key ví phụ (64 ký tự hex): ');
          try {
            keyInfo = normalizeAndValidatePrivateKey(raw);
            console.log(`✅ Hợp lệ! Địa chỉ ví: ${keyInfo.address}\n`);
          } catch (err) {
            console.log(`❌ ${err.message}\n`);
          }
        }
      }
    }

    const envUpdates = { TESTNET_PRIVATE_KEY: keyInfo.privateKey };

    const wantTg = (await rl.question('Cài thêm báo cáo Telegram mỗi sáng? (y/N): ')).trim().toLowerCase();
    if (wantTg === 'y' || wantTg === 'yes') {
      const tgToken = (await rl.question('  Telegram Bot Token (từ @BotFather): ')).trim();
      const tgChat = (await rl.question('  Telegram Chat ID: ')).trim();
      if (tgToken && tgChat) {
        envUpdates.TELEGRAM_BOT_TOKEN = tgToken;
        envUpdates.TELEGRAM_CHAT_ID = tgChat;
      }
    }

    await upsertEnvVars(envUpdates);
    console.log('✅ Đã tự động ghi đúng tên biến vào file .env cục bộ.');

    if (envUpdates.TELEGRAM_BOT_TOKEN && envUpdates.TELEGRAM_CHAT_ID) {
      process.env.TELEGRAM_BOT_TOKEN = envUpdates.TELEGRAM_BOT_TOKEN;
      process.env.TELEGRAM_CHAT_ID = envUpdates.TELEGRAM_CHAT_ID;
      await sendNotification('Airdpod Setup OK', `Đã kết nối ví Testnet ${keyInfo.address}`);
      console.log('✅ Đã gửi tin nhắn thử tới Telegram.');
    }

    console.log('\nChọn nơi chạy tự động hằng ngày:');
    console.log('  1. Tự chạy trên máy này (Windows Task Scheduler / Linux systemd — 0 cần GitHub Secrets)');
    console.log('  2. Tự đẩy Secret lên GitHub Actions Cloud (chạy 08:00 ngay cả khi tắt máy)');
    console.log('  3. Cả hai');
    console.log('  0. Chỉ lưu .env, chưa bật lịch');
    const mode = (await rl.question('Chọn (mặc định 1): ')).trim() || '1';

    if (mode === '1' || mode === '3') {
      console.log(installLocalSchedule());
    }
    if (mode === '2' || mode === '3') {
      const ghRes = trySetGitHubSecret('TESTNET_PRIVATE_KEY', keyInfo.privateKey);
      if (ghRes.ok) {
        console.log('✅ Đã tự động cài TESTNET_PRIVATE_KEY lên GitHub Actions Secrets!');
        if (envUpdates.TELEGRAM_BOT_TOKEN) trySetGitHubSecret('TELEGRAM_BOT_TOKEN', envUpdates.TELEGRAM_BOT_TOKEN);
        if (envUpdates.TELEGRAM_CHAT_ID) trySetGitHubSecret('TELEGRAM_CHAT_ID', envUpdates.TELEGRAM_CHAT_ID);
      } else {
        console.log('ℹ️  Máy chưa cài/đăng nhập GitHub CLI (gh), nên bạn mở link này để dán 1 lần:');
        console.log('   https://github.com/phuclt093/Airdpod/settings/secrets/actions/new');
        console.log('   - Name:   TESTNET_PRIVATE_KEY');
        console.log(`   - Secret: (lấy dòng TESTNET_PRIVATE_KEY trong file .env)`);
      }
    }

    console.log(`\n🎉 Hoàn tất! Nhớ xin 1 ít ETH/USDC test ở Faucet cho địa chỉ: ${keyInfo.address}`);
    console.log('   Chạy thử ngay bất cứ lúc nào: npm run farm:cloud\n');
  } finally {
    rl.close();
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (isMain) {
  await main();
}
