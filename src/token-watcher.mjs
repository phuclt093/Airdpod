import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT_DIR, loadEnvFile } from './store.mjs';
import { sendNotification } from './notify.mjs';

export const WATCHLIST_PATH = path.join(ROOT_DIR, 'config', 'free-testnets.json');
export const TGE_STATUS_PATH = path.join(ROOT_DIR, 'public', 'data', 'tge-status.json');

async function fetchJson(url, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { accept: 'application/json', 'user-agent': 'Airdpod-TGE/1.0' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function norm(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export async function loadFreeTestnetsConfig(cfgPath = WATCHLIST_PATH) {
  const raw = await fs.readFile(cfgPath, 'utf8');
  return JSON.parse(raw);
}

export async function runTokenPublishWatcher({ writeToFile = true, notifyOnLaunch = true } = {}) {
  const cfg = await loadFreeTestnetsConfig();
  const watchlist = Array.isArray(cfg.tgeWatchlist) ? cfg.tgeWatchlist : [];

  // Đọc trạng thái trước đó để phát hiện dự án MỚI publish token
  let prevMap = new Map();
  try {
    const prev = JSON.parse(await fs.readFile(TGE_STATUS_PATH, 'utf8'));
    for (const it of prev.items || []) prevMap.set(it.id, it);
  } catch {
    // chưa có cache cũ
  }

  let chains = [];
  let protocols = [];
  try {
    const [cRes, pRes] = await Promise.all([
      fetchJson('https://api.llama.fi/v2/chains'),
      fetchJson('https://api.llama.fi/protocols'),
    ]);
    if (Array.isArray(cRes)) chains = cRes;
    if (Array.isArray(pRes)) protocols = pRes;
  } catch {
    // tiếp tục với dữ liệu fallback
  }

  const chainByKey = new Map(chains.map((c) => [norm(c.name), c]));
  const protoBySlug = new Map(protocols.map((p) => [String(p.slug || '').toLowerCase(), p]));
  const protoByKey = new Map(protocols.map((p) => [norm(p.name), p]));

  const results = [];
  const newlyPublished = [];

  for (const w of watchlist) {
    const cMatch = w.llamaChain ? chainByKey.get(norm(w.llamaChain)) : null;
    const pMatch = (w.llamaSlug && protoBySlug.get(w.llamaSlug.toLowerCase())) || protoByKey.get(norm(w.name));

    const chainSym = String(cMatch?.tokenSymbol || '').trim();
    const protoSym = String(pMatch?.symbol || '').trim();
    const validSym = (s) => Boolean(s && s !== '-' && s.toLowerCase() !== 'none');

    let published = false;
    let detectedSymbol = '';
    let geckoId = pMatch?.gecko_id || cMatch?.gecko_id || '';
    let tvl = Number(pMatch?.tvl || cMatch?.tvl || 0);

    if (w.kind === 'chain' && validSym(chainSym)) {
      published = true;
      detectedSymbol = chainSym;
    } else if (w.kind !== 'chain' && validSym(protoSym)) {
      published = true;
      detectedSymbol = protoSym;
    }

    // Xác định trạng thái TGE trực quan
    let tgeState = 'unreleased'; // unreleased | confirmed | published
    let tgeLabel = '⚪ Chưa ra Token (Đang farm sớm)';
    if (w.tgeHint === 'dead') {
      tgeState = 'dead';
      tgeLabel = '☠️ Đã đóng cửa — không có airdrop';
    } else if (published) {
      tgeState = 'published';
      tgeLabel = `🟢 ĐÃ PUBLISH TOKEN ($${detectedSymbol})`;
    } else if (w.tgeHint === 'confirmed') {
      tgeState = 'confirmed';
      tgeLabel = `🟡 Đã xác nhận có Token${w.expectedSymbol ? ` ($${w.expectedSymbol})` : ''} — Chờ TGE`;
    }

    const prev = prevMap.get(w.id);
    const justPublished = published && tgeState === 'published' && prev && prev.tgeState !== 'published';

    const item = {
      id: w.id,
      name: w.name,
      kind: w.kind || 'chain',
      costType: w.costType || 'free-testnet',
      announcedDate: w.announcedDate || '',
      tgeState,
      tgeLabel,
      published,
      symbol: detectedSymbol || w.expectedSymbol || '',
      geckoId,
      tvl,
      tgeNote: w.tgeNote || '',
      appUrl: w.appUrl || '',
      faucetUrl: w.faucetUrl || '',
      announcementUrl: w.announcementUrl || '',
      checkedAt: new Date().toISOString(),
    };
    results.push(item);

    if (justPublished) newlyPublished.push(item);
  }

  // Sắp xếp: vừa publish lên đầu -> đã xác nhận sắp TGE -> chưa ra token
  const order = { published: 0, confirmed: 1, unreleased: 2, dead: 3 };
  results.sort((a, b) => (order[a.tgeState] ?? 9) - (order[b.tgeState] ?? 9) || b.tvl - a.tvl);

  const output = {
    generatedAt: new Date().toISOString(),
    publishedCount: results.filter((r) => r.published).length,
    confirmedCount: results.filter((r) => r.tgeState === 'confirmed').length,
    items: results,
  };

  if (writeToFile) {
    await fs.mkdir(path.dirname(TGE_STATUS_PATH), { recursive: true });
    await fs.writeFile(TGE_STATUS_PATH, JSON.stringify(output, null, 2), 'utf8');
  }

  if (notifyOnLaunch && newlyPublished.length > 0) {
    const lines = newlyPublished.map((it) => `• ${it.name} đã PUBLISH TOKEN ($${it.symbol})! ${it.appUrl}`);
    await sendNotification('🚀 CẢNH BÁO TGE — DỰ ÁN VỪA PUBLISH TOKEN!', lines.join('\n'));
  }

  return output;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await loadEnvFile();
  const res = await runTokenPublishWatcher({ writeToFile: true, notifyOnLaunch: true });
  console.log(
    `[Airdpod TGE Watcher] Đã kiểm tra ${res.items.length} dự án (${res.publishedCount} đã publish, ${res.confirmedCount} xác nhận chờ TGE) -> public/data/tge-status.json`,
  );
  for (const it of res.items) {
    console.log(`  - ${it.name.padEnd(22)} ${it.tgeLabel}`);
  }
}
