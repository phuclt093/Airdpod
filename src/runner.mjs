import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT_DIR, uid, loadDb, saveDb, todayKey, computeStreak } from './store.mjs';
import * as rpc from './rpc.mjs';
import * as radar from './radar.mjs';
import { sendNotification } from './notify.mjs';
import { getToolCapabilities } from '../public/tool-capabilities.js';

export const TOOLS_DIR = path.join(ROOT_DIR, 'tools');

const runningJobs = new Map(); // runId -> { abortController, toolId, startedAt }
const listeners = new Set(); // fn(event)
const scheduleTimers = new Map(); // toolId -> Timeout/Interval

export function subscribeEvents(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emitEvent(event) {
  for (const fn of listeners) {
    try {
      fn(event);
    } catch {
      // ignore subscriber errors
    }
  }
}

export async function listTools(toolsDir = TOOLS_DIR) {
  await fs.mkdir(toolsDir, { recursive: true });
  const entries = await fs.readdir(toolsDir, { withFileTypes: true });
  const list = [];
  for (const ent of entries) {
    if (!ent.isFile() || !ent.name.endsWith('.mjs') || ent.name.startsWith('_')) continue;
    const fullPath = path.join(toolsDir, ent.name);
    try {
      const stat = await fs.stat(fullPath);
      const url = `${pathToFileURL(fullPath).href}?t=${Math.floor(stat.mtimeMs)}`;
      const mod = await import(url);
      const def = mod.default;
      if (!def || typeof def.run !== 'function') continue;
      const id = def.id || ent.name.replace(/\.mjs$/, '');
      list.push({
        id,
        file: ent.name,
        fullPath,
        name: def.name || id,
        category: def.category || 'Custom',
        description: def.description || '',
        params: Array.isArray(def.params) ? def.params : [],
        web: def.web,
        capabilities: getToolCapabilities(def),
        updatedAt: stat.mtime.toISOString(),
        _run: def.run,
      });
    } catch (err) {
      list.push({
        id: ent.name.replace(/\.mjs$/, ''),
        file: ent.name,
        fullPath,
        name: ent.name,
        category: 'Error',
        description: `Lỗi nạp tool: ${err?.message || err}`,
        params: [],
        loadError: err?.message || String(err),
        _run: null,
      });
    }
  }
  list.sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  return list;
}

export function serializeTool(t, db) {
  const sched = db?.toolSchedules?.[t.id] || { enabled: false, intervalMinutes: 60 };
  const activeRun = [...runningJobs.values()].find((r) => r.toolId === t.id);
  return {
    id: t.id,
    file: t.file,
    name: t.name,
    category: t.category,
    description: t.description,
    params: t.params,
    web: t.web,
    capabilities: t.capabilities,
    updatedAt: t.updatedAt,
    loadError: t.loadError || null,
    schedule: sched,
    runningRunId: activeRun ? activeRun.runId : null,
  };
}

export function stopRun(runId) {
  const job = runningJobs.get(runId);
  if (!job) return false;
  job.abortController.abort();
  return true;
}

export async function runTool(toolId, rawParams = {}, { toolsDir = TOOLS_DIR, dbPath } = {}) {
  const tools = await listTools(toolsDir);
  const tool = tools.find((t) => t.id === toolId);
  if (!tool) throw new Error(`Không tìm thấy tool "${toolId}"`);
  if (!tool._run) throw new Error(tool.loadError || `Tool "${toolId}" không hợp lệ`);
  if (getToolCapabilities(tool).browserOnly) throw new Error('Tool này cần ví extension; chạy trực tiếp trong trình duyệt, không chạy bằng Node/Actions.');

  const runId = uid('run');
  const abortController = new AbortController();
  const startedAt = new Date().toISOString();
  const logs = [];

  runningJobs.set(runId, { runId, toolId, abortController, startedAt });

  const pushLog = (level, message) => {
    const entry = { ts: new Date().toISOString(), level, message: String(message) };
    logs.push(entry);
    emitEvent({ type: 'log', runId, toolId, entry });
  };

  // Merge default params
  const params = {};
  for (const p of tool.params || []) {
    const v = rawParams[p.key] !== undefined && rawParams[p.key] !== '' ? rawParams[p.key] : p.default;
    if (p.type === 'number') params[p.key] = Number(v ?? 0);
    else if (p.type === 'boolean') params[p.key] = v === true || v === 'true' || v === '1';
    else params[p.key] = v ?? '';
  }
  for (const [k, v] of Object.entries(rawParams || {})) {
    if (!(k in params)) params[k] = v;
  }

  emitEvent({ type: 'run:start', runId, toolId, toolName: tool.name, startedAt });
  pushLog('info', `Bắt đầu chạy "${tool.name}" (${tool.file})`);

  const db = await loadDb(dbPath);

  const sleep = (ms) =>
    new Promise((resolve, reject) => {
      if (abortController.signal.aborted) return reject(new Error('Đã dừng bởi người dùng'));
      const t = setTimeout(resolve, ms);
      abortController.signal.addEventListener(
        'abort',
        () => {
          clearTimeout(t);
          reject(new Error('Đã dừng bởi người dùng'));
        },
        { once: true },
      );
    });

  let status = 'ok';
  let summary = '';
  let resultData = null;

  try {
    const ctx = {
      runId,
      params,
      signal: abortController.signal,
      db,
      todayKey,
      computeStreak,
      saveDb: () => saveDb(db, dbPath),
      rpc,
      radar,
      notify: sendNotification,
      sleep,
      log: (msg) => pushLog('info', msg),
      ok: (msg) => pushLog('ok', msg),
      warn: (msg) => pushLog('warn', msg),
      error: (msg) => pushLog('error', msg),
    };
    const out = await tool._run(ctx);
    if (out && typeof out === 'object') {
      summary = out.summary || 'Hoàn tất';
      resultData = out.data ?? null;
    } else if (typeof out === 'string') {
      summary = out;
    } else {
      summary = 'Hoàn tất';
    }
    pushLog('ok', `Hoàn tất: ${summary}`);
  } catch (err) {
    status = abortController.signal.aborted ? 'stopped' : 'error';
    summary = err?.message || String(err);
    pushLog(status === 'stopped' ? 'warn' : 'error', `Kết thúc (${status}): ${summary}`);
  } finally {
    runningJobs.delete(runId);
  }

  const finishedAt = new Date().toISOString();
  const record = {
    runId,
    toolId,
    toolName: tool.name,
    status,
    summary,
    startedAt,
    finishedAt,
    logs: logs.slice(-200),
  };

  const freshDb = await loadDb(dbPath);
  freshDb.toolRuns = [record, ...(freshDb.toolRuns || [])].slice(0, 40);
  await saveDb(freshDb, dbPath);

  emitEvent({ type: 'run:end', runId, toolId, status, summary, finishedAt });
  return { ...record, data: resultData };
}

export async function refreshSchedulers(dbPath) {
  for (const timer of scheduleTimers.values()) {
    clearInterval(timer);
  }
  scheduleTimers.clear();
  const db = await loadDb(dbPath);
  const tools = await listTools();
  for (const [toolId, cfg] of Object.entries(db.toolSchedules || {})) {
    const tool = tools.find((t) => t.id === toolId);
    if (!tool || !getToolCapabilities(tool).localSchedule) continue;
    const mins = Math.max(5, Number(cfg?.intervalMinutes || 60));
    if (!cfg?.enabled) continue;
    const timer = setInterval(() => {
      const alreadyRunning = [...runningJobs.values()].some((j) => j.toolId === toolId);
      if (!alreadyRunning) {
        runTool(toolId, cfg.params || {}, { dbPath }).catch(() => {});
      }
    }, mins * 60 * 1000);
    timer.unref?.();
    scheduleTimers.set(toolId, timer);
  }
}

export function sanitizeSlug(input) {
  return String(input || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

export async function scaffoldTool({ slug, name, kind = 'checker', description = '' }, toolsDir = TOOLS_DIR) {
  const cleanSlug = sanitizeSlug(slug || name);
  if (!cleanSlug) throw new Error('Tên tool không hợp lệ (hãy dùng chữ cái/số).');
  await fs.mkdir(toolsDir, { recursive: true });
  const filePath = path.join(toolsDir, `${cleanSlug}.mjs`);
  try {
    await fs.access(filePath);
    throw new Error(`File tools/${cleanSlug}.mjs đã tồn tại.`);
  } catch (err) {
    if (err && err.code !== 'ENOENT') throw err;
  }

  const displayName = (name || cleanSlug).replace(/'/g, "\\'");
  const desc = (description || `Tool tùy chỉnh cho kèo ${name || cleanSlug}`).replace(/'/g, "\\'");

  let template = '';
  if (kind === 'testnet-rpc') {
    template = `// Tool On-chain Testnet cho kèo: ${displayName}
// Lưu ý: chỉ dùng ví phụ / ví testnet riêng.

export default {
  id: '${cleanSlug}',
  name: '${displayName}',
  category: 'On-chain',
  description: '${desc}',
  params: [
    { key: 'rpcUrl', label: 'RPC URL Testnet', type: 'text', default: 'https://sepolia.base.org' },
    { key: 'delayMs', label: 'Nghỉ giữa mỗi ví (ms)', type: 'number', default: 800 },
  ],
  async run(ctx) {
    const { params, db, rpc, log, ok, warn, sleep, signal } = ctx;
    const wallets = db.wallets.filter((w) => w.kind === 'evm');
    if (wallets.length === 0) {
      warn('Chưa có ví EVM nào trong tab Ví & On-chain.');
      return { summary: 'Chưa có ví EVM để kiểm tra' };
    }

    log(\`Đang kiểm tra \${wallets.length} ví trên RPC: \${params.rpcUrl}\`);
    const net = { id: '${cleanSlug}', name: '${displayName}', kind: 'evm', symbol: 'ETH', rpcUrl: params.rpcUrl };
    let success = 0;

    for (const w of wallets) {
      if (signal.aborted) throw new Error('Đã dừng bởi người dùng');
      const st = await rpc.fetchEvmWalletStats(w.address, net);
      if (st.ok) {
        success++;
        ok(\`\${w.label}: \${st.balance} ETH | \${st.txCount} tx (\${st.latencyMs}ms)\`);
      } else {
        warn(\`\${w.label}: Lỗi \${st.error}\`);
      }
      if (params.delayMs > 0) await sleep(params.delayMs);
    }

    return { summary: \`Kiểm tra xong \${success}/\${wallets.length} ví\` };
  },
};
`;
  } else if (kind === 'alert') {
    template = `// Tool Tổng hợp & Cảnh báo cho kèo: ${displayName}

export default {
  id: '${cleanSlug}',
  name: '${displayName}',
  category: 'Automation',
  description: '${desc}',
  params: [
    { key: 'sendNotify', label: 'Gửi Telegram/Discord (nếu có .env)', type: 'boolean', default: false },
  ],
  async run(ctx) {
    const { params, db, todayKey, log, ok, notify } = ctx;
    const today = todayKey();
    const doneMap = db.completions[today] || {};
    const allTasks = db.airdrops.flatMap((a) => (a.tasks || []).map((t) => ({ airdrop: a.name, ...t })));
    const pending = allTasks.filter((t) => !doneMap[t.id]);

    log(\`Ngày \${today}: còn \${pending.length}/\${allTasks.length} task chưa hoàn thành.\`);
    for (const t of pending.slice(0, 10)) {
      log(\` - [\${t.airdrop}] \${t.title}\`);
    }

    if (params.sendNotify) {
      const msg = pending.length
        ? pending.map((t) => \`• [\${t.airdrop}] \${t.title}\`).join('\\n')
        : 'Đã hoàn thành 100% task hôm nay!';
      await notify('${displayName}', msg);
      ok('Đã gửi thông báo.');
    }

    return { summary: \`Còn \${pending.length}/\${allTasks.length} task hôm nay\` };
  },
};
`;
  } else {
    template = `// Tool Checker API / Points cho kèo: ${displayName}
// Lưu ý: chỉ gọi API công khai hợp lệ; không vượt CAPTCHA / anti-bot.

export default {
  id: '${cleanSlug}',
  name: '${displayName}',
  category: 'Checker',
  description: '${desc}',
  params: [
    { key: 'apiUrl', label: 'Endpoint API công khai', type: 'text', default: 'https://api.llama.fi/protocols' },
    { key: 'keyword', label: 'Từ khóa lọc (tùy chọn)', type: 'text', default: '' },
  ],
  async run(ctx) {
    const { params, log, ok, warn } = ctx;
    log(\`Đang gọi API: \${params.apiUrl}\`);
    const res = await fetch(params.apiUrl, { headers: { accept: 'application/json' } });
    if (!res.ok) {
      warn(\`API trả về HTTP \${res.status}\`);
      throw new Error(\`HTTP \${res.status}\`);
    }
    const data = await res.json();
    const count = Array.isArray(data) ? data.length : Object.keys(data || {}).length;
    ok(\`Nhận phản hồi thành công (\${count} mục).\`);

    if (params.keyword && Array.isArray(data)) {
      const kw = params.keyword.toLowerCase();
      const matched = data.filter((x) => JSON.stringify(x).toLowerCase().includes(kw)).slice(0, 10);
      log(\`Tìm thấy \${matched.length} mục khớp từ khóa "\${params.keyword}".\`);
      for (const item of matched) {
        log(\` • \${item.name || item.title || item.id || JSON.stringify(item).slice(0, 80)}\`);
      }
      return { summary: \`Khớp \${matched.length} mục với "\${params.keyword}"\` };
    }

    return { summary: \`Đã kiểm tra API (\${count} mục)\` };
  },
};
`;
  }

  await fs.writeFile(filePath, template, 'utf8');
  return { id: cleanSlug, file: `${cleanSlug}.mjs`, fullPath: filePath };
}
