import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ROOT_DIR,
  DB_PATH,
  uid,
  todayKey,
  computeStreak,
  loadDb,
  saveDb,
  loadEnvFile,
} from './store.mjs';
import {
  isValidEvmAddress,
  isValidSolanaAddress,
  scanWalletAcrossNetworks,
} from './rpc.mjs';
import { FREE_FAUCETS, fetchTokenlessProtocols } from './radar.mjs';
import { runAutoDiscovery, readCachedFeed } from './auto-discover.mjs';
import { runTokenPublishWatcher, TGE_STATUS_PATH } from './token-watcher.mjs';
import {
  TOOLS_DIR,
  listTools,
  serializeTool,
  runTool,
  stopRun,
  scaffoldTool,
  subscribeEvents,
  refreshSchedulers,
} from './runner.mjs';

const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 2 * 1024 * 1024) throw new Error('Body quá lớn');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

export function createAppServer({ dbPath = DB_PATH, toolsDir = TOOLS_DIR } = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = decodeURIComponent(url.pathname);
      const method = (req.method || 'GET').toUpperCase();

      // ---- SSE realtime stream cho Tool Runner ----
      if (method === 'GET' && pathname === '/api/events') {
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache',
          connection: 'keep-alive',
        });
        res.write(`data: ${JSON.stringify({ type: 'connected', ts: new Date().toISOString() })}\n\n`);
        const unsub = subscribeEvents((ev) => {
          res.write(`data: ${JSON.stringify(ev)}\n\n`);
        });
        const hb = setInterval(() => {
          res.write(': ping\n\n');
        }, 20000);
        req.on('close', () => {
          clearInterval(hb);
          unsub();
        });
        return;
      }

      // ---- Đồng bộ dữ liệu từ Google Cloud (Firestore) / Import JSON về db cục bộ ----
      if (method === 'POST' && pathname === '/api/sync/import') {
        const body = await readJsonBody(req);
        const db = await loadDb(dbPath);
        if (Array.isArray(body.airdrops)) db.airdrops = body.airdrops;
        if (Array.isArray(body.wallets)) db.wallets = body.wallets;
        if (Array.isArray(body.networks)) db.networks = body.networks;
        if (body.completions && typeof body.completions === 'object') db.completions = body.completions;
        if (Array.isArray(body.toolProposals)) db.toolProposals = body.toolProposals;
        await saveDb(db, dbPath);
        const today = todayKey();
        return sendJson(res, 200, {
          ok: true,
          today,
          streak: computeStreak(db.completions),
          completionsToday: db.completions[today] || {},
        });
      }

      // ---- State tổng hợp ----
      if (method === 'GET' && pathname === '/api/state') {
        const db = await loadDb(dbPath);
        const tools = await listTools(toolsDir);
        const today = todayKey();
        return sendJson(res, 200, {
          today,
          streak: computeStreak(db.completions),
          settings: db.settings,
          airdrops: db.airdrops,
          wallets: db.wallets,
          networks: db.networks,
          completions: db.completions || {},
          completionsToday: db.completions[today] || {},
          tools: tools.map((t) => serializeTool(t, db)),
          toolRuns: (db.toolRuns || []).slice(0, 20),
          toolProposals: db.toolProposals || [],
          faucets: FREE_FAUCETS,
          radarFeed: await readCachedFeed(),
          tgeStatus: await fs.readFile(TGE_STATUS_PATH, 'utf8').then(JSON.parse).catch(() => ({ generatedAt: null, items: [] })),
          notifyConfigured: Boolean(
            (process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID) ||
              process.env.DISCORD_WEBHOOK_URL,
          ),
        });
      }

      // ---- Airdrops CRUD ----
      if (method === 'POST' && pathname === '/api/airdrops') {
        const body = await readJsonBody(req);
        if (!body.name || !String(body.name).trim()) {
          return sendJson(res, 400, { error: 'Thiếu tên dự án airdrop' });
        }
        const db = await loadDb(dbPath);
        const now = new Date().toISOString();
        const tasks = Array.isArray(body.tasks)
          ? body.tasks
              .filter((t) => t && String(t.title || '').trim())
              .map((t) => ({
                id: t.id || uid('tsk'),
                title: String(t.title).trim(),
                frequency: t.frequency === 'weekly' || t.frequency === 'once' ? t.frequency : 'daily',
                url: String(t.url || '').trim(),
              }))
          : [];
        const item = {
          id: uid('air'),
          name: String(body.name).trim(),
          category: String(body.category || 'Testnet').trim(),
          chain: String(body.chain || 'EVM').trim(),
          priority: String(body.priority || 'Trung bình').trim(),
          status: String(body.status || 'Đang cày').trim(),
          cost: String(body.cost || 'Free (0$)').trim(),
          appUrl: String(body.appUrl || '').trim(),
          faucetUrl: String(body.faucetUrl || '').trim(),
          docsUrl: String(body.docsUrl || '').trim(),
          notes: String(body.notes || '').trim(),
          tasks,
          createdAt: now,
          updatedAt: now,
        };
        db.airdrops.unshift(item);
        await saveDb(db, dbPath);
        return sendJson(res, 201, { item });
      }

      const airdropMatch = pathname.match(/^\/api\/airdrops\/([^/]+)$/);
      if (airdropMatch && method === 'PUT') {
        const id = airdropMatch[1];
        const body = await readJsonBody(req);
        const db = await loadDb(dbPath);
        const idx = db.airdrops.findIndex((a) => a.id === id);
        if (idx === -1) return sendJson(res, 404, { error: 'Không tìm thấy dự án' });
        const cur = db.airdrops[idx];
        const tasks = Array.isArray(body.tasks)
          ? body.tasks
              .filter((t) => t && String(t.title || '').trim())
              .map((t) => ({
                id: t.id || uid('tsk'),
                title: String(t.title).trim(),
                frequency: t.frequency === 'weekly' || t.frequency === 'once' ? t.frequency : 'daily',
                url: String(t.url || '').trim(),
              }))
          : cur.tasks;
        db.airdrops[idx] = {
          ...cur,
          name: body.name !== undefined ? String(body.name).trim() : cur.name,
          category: body.category !== undefined ? String(body.category).trim() : cur.category,
          chain: body.chain !== undefined ? String(body.chain).trim() : cur.chain,
          priority: body.priority !== undefined ? String(body.priority).trim() : cur.priority,
          status: body.status !== undefined ? String(body.status).trim() : cur.status,
          cost: body.cost !== undefined ? String(body.cost).trim() : cur.cost,
          appUrl: body.appUrl !== undefined ? String(body.appUrl).trim() : cur.appUrl,
          faucetUrl: body.faucetUrl !== undefined ? String(body.faucetUrl).trim() : cur.faucetUrl,
          docsUrl: body.docsUrl !== undefined ? String(body.docsUrl).trim() : cur.docsUrl,
          notes: body.notes !== undefined ? String(body.notes).trim() : cur.notes,
          tasks,
          updatedAt: new Date().toISOString(),
        };
        await saveDb(db, dbPath);
        return sendJson(res, 200, { item: db.airdrops[idx] });
      }

      if (airdropMatch && method === 'DELETE') {
        const id = airdropMatch[1];
        const db = await loadDb(dbPath);
        db.airdrops = db.airdrops.filter((a) => a.id !== id);
        await saveDb(db, dbPath);
        return sendJson(res, 200, { ok: true });
      }

      // ---- Toggle task completion hôm nay ----
      if (method === 'POST' && pathname === '/api/tasks/toggle') {
        const body = await readJsonBody(req);
        const taskId = String(body.taskId || '').trim();
        if (!taskId) return sendJson(res, 400, { error: 'Thiếu taskId' });
        const db = await loadDb(dbPath);
        const key = todayKey();
        if (!db.completions[key]) db.completions[key] = {};
        const done = body.done !== undefined ? Boolean(body.done) : !db.completions[key][taskId];
        if (done) db.completions[key][taskId] = new Date().toISOString();
        else delete db.completions[key][taskId];
        await saveDb(db, dbPath);
        return sendJson(res, 200, {
          today: key,
          done,
          completionsToday: db.completions[key],
          streak: computeStreak(db.completions),
        });
      }

      // ---- Wallets CRUD & On-chain Scan ----
      if (method === 'POST' && pathname === '/api/wallets') {
        const body = await readJsonBody(req);
        const kind = body.kind === 'solana' ? 'solana' : 'evm';
        const address = String(body.address || '').trim();
        if (kind === 'evm' && !isValidEvmAddress(address)) {
          return sendJson(res, 400, { error: 'Địa chỉ EVM không hợp lệ (phải bắt đầu bằng 0x và dài 42 ký tự)' });
        }
        if (kind === 'solana' && !isValidSolanaAddress(address)) {
          return sendJson(res, 400, { error: 'Địa chỉ Solana không hợp lệ' });
        }
        const db = await loadDb(dbPath);
        const wallet = {
          id: uid('wal'),
          label: String(body.label || `Ví ${db.wallets.length + 1}`).trim(),
          address,
          kind,
          notes: String(body.notes || '').trim(),
          stats: {},
          createdAt: new Date().toISOString(),
        };
        db.wallets.push(wallet);
        await saveDb(db, dbPath);
        return sendJson(res, 201, { wallet });
      }

      const walletMatch = pathname.match(/^\/api\/wallets\/([^/]+)$/);
      if (walletMatch && method === 'DELETE') {
        const id = walletMatch[1];
        const db = await loadDb(dbPath);
        db.wallets = db.wallets.filter((w) => w.id !== id);
        await saveDb(db, dbPath);
        return sendJson(res, 200, { ok: true });
      }

      const walletScanMatch = pathname.match(/^\/api\/wallets\/([^/]+)\/scan$/);
      if (walletScanMatch && method === 'POST') {
        const id = walletScanMatch[1];
        const db = await loadDb(dbPath);
        const w = db.wallets.find((x) => x.id === id);
        if (!w) return sendJson(res, 404, { error: 'Không tìm thấy ví' });
        w.stats = await scanWalletAcrossNetworks(w, db.networks);
        await saveDb(db, dbPath);
        return sendJson(res, 200, { wallet: w });
      }

      if (method === 'POST' && pathname === '/api/wallets/scan-all') {
        const db = await loadDb(dbPath);
        for (const w of db.wallets) {
          w.stats = await scanWalletAcrossNetworks(w, db.networks);
        }
        await saveDb(db, dbPath);
        return sendJson(res, 200, { wallets: db.wallets });
      }

      // ---- Networks / Custom RPC ----
      if (method === 'POST' && pathname === '/api/networks') {
        const body = await readJsonBody(req);
        if (!body.name || !body.rpcUrl) {
          return sendJson(res, 400, { error: 'Cần nhập tên mạng và RPC URL' });
        }
        const db = await loadDb(dbPath);
        const net = {
          id: uid('net'),
          name: String(body.name).trim(),
          kind: body.kind === 'solana' ? 'solana' : 'evm',
          chainId: Number(body.chainId || 0),
          symbol: String(body.symbol || 'ETH').trim(),
          rpcUrl: String(body.rpcUrl).trim(),
          explorerUrl: String(body.explorerUrl || '').trim(),
          faucetUrl: String(body.faucetUrl || '').trim(),
          enabled: true,
        };
        db.networks.push(net);
        await saveDb(db, dbPath);
        return sendJson(res, 201, { network: net });
      }

      const netMatch = pathname.match(/^\/api\/networks\/([^/]+)$/);
      if (netMatch && method === 'DELETE') {
        const id = netMatch[1];
        const db = await loadDb(dbPath);
        db.networks = db.networks.filter((n) => n.id !== id);
        await saveDb(db, dbPath);
        return sendJson(res, 200, { ok: true });
      }

      // ---- Tools Runner & Scaffold ----
      if (method === 'GET' && pathname === '/api/tools') {
        const db = await loadDb(dbPath);
        const tools = await listTools(toolsDir);
        return sendJson(res, 200, {
          tools: tools.map((t) => serializeTool(t, db)),
          runs: (db.toolRuns || []).slice(0, 20),
        });
      }

      if (method === 'POST' && pathname === '/api/tools/new') {
        const body = await readJsonBody(req);
        const created = await scaffoldTool(
          {
            slug: body.slug,
            name: body.name,
            kind: body.kind || 'checker',
            description: body.description || '',
          },
          toolsDir,
        );
        return sendJson(res, 201, { created });
      }

      const toolRunMatch = pathname.match(/^\/api\/tools\/([^/]+)\/run$/);
      if (toolRunMatch && method === 'POST') {
        const toolId = toolRunMatch[1];
        const body = await readJsonBody(req);
        const record = await runTool(toolId, body.params || {}, { toolsDir, dbPath });
        return sendJson(res, 200, { run: record });
      }

      const runStopMatch = pathname.match(/^\/api\/runs\/([^/]+)\/stop$/);
      if (runStopMatch && method === 'POST') {
        const stopped = stopRun(runStopMatch[1]);
        return sendJson(res, 200, { stopped });
      }

      const toolSchedMatch = pathname.match(/^\/api\/tools\/([^/]+)\/schedule$/);
      if (toolSchedMatch && method === 'PUT') {
        const toolId = toolSchedMatch[1];
        const body = await readJsonBody(req);
        const tool = (await listTools(toolsDir)).find((t) => t.id === toolId);
        if (body.enabled && !tool?.capabilities?.localSchedule) return sendJson(res, 400, { error: 'Tool này không hỗ trợ lịch Local không giám sát.' });
        const db = await loadDb(dbPath);
        db.toolSchedules[toolId] = {
          enabled: Boolean(body.enabled),
          intervalMinutes: Math.max(5, Number(body.intervalMinutes || 60)),
          params: body.params || {},
        };
        await saveDb(db, dbPath);
        await refreshSchedulers(dbPath);
        return sendJson(res, 200, { schedule: db.toolSchedules[toolId] });
      }

      // ---- Radar kèo free (DeFiLlama tokenless + Auto-Discovery Feed) ----
      if (method === 'GET' && pathname === '/api/radar/feed') {
        const feed = await readCachedFeed();
        return sendJson(res, 200, feed);
      }

      if (method === 'POST' && pathname === '/api/radar/discover') {
        const feed = await runAutoDiscovery({ writeToFile: true, maxItems: 60 });
        const tgeStatus = await runTokenPublishWatcher({ writeToFile: true, notifyOnLaunch: false });
        return sendJson(res, 200, { ...feed, tgeStatus });
      }

      if (method === 'POST' && pathname === '/api/tge/check') {
        const tgeStatus = await runTokenPublishWatcher({ writeToFile: true, notifyOnLaunch: false });
        return sendJson(res, 200, tgeStatus);
      }

      if (method === 'GET' && pathname === '/api/radar') {
        const force = url.searchParams.get('force') === '1';
        const chain = url.searchParams.get('chain') || '';
        const minTvl = Number(url.searchParams.get('minTvl') || 1_000_000);
        const limit = Math.min(80, Math.max(5, Number(url.searchParams.get('limit') || 36)));
        const items = await fetchTokenlessProtocols({ force, limit, minTvl, chain });
        return sendJson(res, 200, { items, faucets: FREE_FAUCETS });
      }

      // ---- Hàng chờ Đề xuất viết Tool (Tool Proposals) ----
      if (method === 'GET' && pathname === '/api/proposals') {
        const db = await loadDb(dbPath);
        return sendJson(res, 200, { proposals: db.toolProposals || [] });
      }

      if (method === 'POST' && pathname === '/api/proposals') {
        const body = await readJsonBody(req);
        if (!body.projectName || !String(body.projectName).trim()) {
          return sendJson(res, 400, { error: 'Thiếu tên dự án cần đề xuất tool' });
        }
        const db = await loadDb(dbPath);
        const item = {
          id: uid('prop'),
          projectName: String(body.projectName).trim(),
          chain: String(body.chain || '').trim(),
          category: String(body.category || '').trim(),
          url: String(body.url || '').trim(),
          goal: String(body.goal || 'checker').trim(),
          notes: String(body.notes || '').trim(),
          prompt: String(body.prompt || '').trim(),
          status: 'Chờ viết tool',
          createdAt: new Date().toISOString(),
        };
        db.toolProposals = [item, ...(db.toolProposals || [])].slice(0, 100);
        await saveDb(db, dbPath);
        return sendJson(res, 201, { proposal: item });
      }

      const propMatch = pathname.match(/^\/api\/proposals\/([^/]+)$/);
      if (propMatch && method === 'PATCH') {
        const id = propMatch[1];
        const body = await readJsonBody(req);
        const db = await loadDb(dbPath);
        const found = (db.toolProposals || []).find((p) => p.id === id);
        if (!found) return sendJson(res, 404, { error: 'Không tìm thấy đề xuất' });
        if (body.status) found.status = String(body.status);
        if (body.notes !== undefined) found.notes = String(body.notes);
        await saveDb(db, dbPath);
        return sendJson(res, 200, { proposal: found });
      }

      if (propMatch && method === 'DELETE') {
        const id = propMatch[1];
        const db = await loadDb(dbPath);
        db.toolProposals = (db.toolProposals || []).filter((p) => p.id !== id);
        await saveDb(db, dbPath);
        return sendJson(res, 200, { ok: true });
      }

      // ---- Static UI files ----
      const reqFile = pathname === '/' ? '/index.html' : pathname;
      const safePath = path.normalize(reqFile).replace(/^(\.\.[/\\])+/, '');
      const filePath = path.join(PUBLIC_DIR, safePath);
      if (!filePath.startsWith(PUBLIC_DIR)) {
        res.writeHead(403);
        return res.end('Forbidden');
      }
      try {
        const content = await fs.readFile(filePath);
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, {
          'content-type': MIME[ext] || 'application/octet-stream',
          'cache-control': 'no-cache',
        });
        return res.end(content);
      } catch {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        return res.end('Not Found');
      }
    } catch (err) {
      return sendJson(res, 500, { error: err?.message || 'Internal Server Error' });
    }
  });

  return server;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await loadEnvFile();
  await loadDb();
  await refreshSchedulers();
  const port = Number(process.env.PORT || 3737);
  const host = process.env.HOST || '127.0.0.1';
  const server = createAppServer();
  server.listen(port, host, () => {
    console.log(`\n  🪂 Airdpod đang chạy tại: http://${host}:${port}`);
    console.log(`  📁 Thư mục plugin tool:  ${TOOLS_DIR}`);
    console.log(`  🛑 Nhấn Ctrl+C để dừng.\n`);
  });
}
