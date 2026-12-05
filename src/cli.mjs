#!/usr/bin/env node
import { loadEnvFile } from './store.mjs';
import { listTools, runTool, scaffoldTool, subscribeEvents } from './runner.mjs';

await loadEnvFile();

const [, , cmd, ...rest] = process.argv;

function printHelp() {
  console.log(`
Airdpod CLI — Chạy & tạo tool săn airdrop nhanh từ terminal

Cách dùng:
  npm run cli -- list                       Liệt kê toàn bộ tool trong thư mục tools/
  npm run cli -- run <tool-id> [k=v ...]    Chạy trực tiếp 1 tool và in log realtime
  npm run cli -- new <slug> [kind]          Tạo khung tool mới (kind: checker | testnet-rpc | alert)
`);
}

if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
  printHelp();
  process.exit(0);
}

if (cmd === 'list') {
  const tools = await listTools();
  console.log(`\nDanh sách tool (${tools.length}):\n`);
  for (const t of tools) {
    console.log(`  • ${t.id.padEnd(24)} [${t.category}] ${t.name}`);
    if (t.description) console.log(`    ${t.description}`);
  }
  console.log('');
  process.exit(0);
}

if (cmd === 'new') {
  const slug = rest[0];
  const kind = rest[1] || 'checker';
  if (!slug) {
    console.error('Thiếu tên tool. Ví dụ: npm run cli -- new monad-check testnet-rpc');
    process.exit(1);
  }
  const created = await scaffoldTool({ slug, name: slug, kind });
  console.log(`Đã tạo tool mới: tools/${created.file}`);
  process.exit(0);
}

if (cmd === 'run') {
  const toolId = rest[0];
  if (!toolId) {
    console.error('Thiếu tool-id. Dùng "npm run cli -- list" để xem danh sách.');
    process.exit(1);
  }
  const params = {};
  for (const arg of rest.slice(1)) {
    const idx = arg.indexOf('=');
    if (idx > 0) params[arg.slice(0, idx)] = arg.slice(idx + 1);
  }
  const unsub = subscribeEvents((ev) => {
    if (ev.type === 'log') {
      const time = ev.entry.ts.slice(11, 19);
      console.log(`[${time}] [${ev.entry.level.toUpperCase()}] ${ev.entry.message}`);
    }
  });
  try {
    const res = await runTool(toolId, params);
    unsub();
    process.exit(res.status === 'ok' ? 0 : 1);
  } catch (err) {
    unsub();
    console.error('Lỗi:', err?.message || err);
    process.exit(1);
  }
}

console.error(`Lệnh không hỗ trợ: ${cmd}`);
printHelp();
process.exit(1);
