import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT_DIR } from './store.mjs';
import { FREE_FAUCETS } from './radar.mjs';
import { loadFreeTestnetsConfig } from './token-watcher.mjs';

export const FEED_PATH = path.join(ROOT_DIR, 'public', 'data', 'radar-feed.json');

const IGNORED_CATEGORIES = new Set([
  'CEX',
  'Chain',
  'Canonical Bridge',
  'Algo-Stables',
  'Reserve Currency',
  'Uncollateralized Lending',
]);

async function fetchJson(url, timeoutMs = 18000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { accept: 'application/json', 'user-agent': 'Airdpod-Radar/1.0' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function normName(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function daysSince(unixSec, nowMs = Date.now()) {
  if (!unixSec) return 9999;
  return Math.max(0, Math.floor((nowMs - unixSec * 1000) / (86400 * 1000)));
}

/** Thông tin kèo quá `days` ngày chưa kiểm tra lại → coi là cũ, cần xác minh trước khi farm. */
export function isStale(verifiedAt, nowMs = Date.now(), days = 30) {
  const t = Date.parse(verifiedAt || '');
  if (!Number.isFinite(t)) return true;
  return nowMs - t > days * 86400 * 1000;
}

/**
 * Độ mới của kèo theo ngày chương trình/testnet bắt đầu (startedAt).
 * Kèo vừa mở được cộng điểm, kèo đã chạy > 1 năm bị trừ mạnh (người vào trước đã farm quá lâu).
 */
export function programFreshness(startedAt, nowMs = Date.now()) {
  const t = Date.parse(startedAt || '');
  if (!Number.isFinite(t)) return { ageDays: null, delta: -10, tag: '❔ Chưa rõ ngày mở', bucket: 'unknown' };
  const ageDays = Math.max(0, Math.floor((nowMs - t) / 86400000));
  if (ageDays <= 30) return { ageDays, delta: 12, tag: `🆕 Mới mở ${ageDays} ngày`, bucket: 'new' };
  if (ageDays <= 90) return { ageDays, delta: 6, tag: `🌱 Còn sớm (${ageDays} ngày)`, bucket: 'early' };
  if (ageDays <= 180) return { ageDays, delta: 0, tag: `⏳ Đã chạy ${Math.round(ageDays / 30)} tháng`, bucket: 'mid' };
  if (ageDays <= 365) return { ageDays, delta: -15, tag: `🐢 Đã chạy ${Math.round(ageDays / 30)} tháng`, bucket: 'old' };
  return { ageDays, delta: -25, tag: `🧓 Đã chạy ${(ageDays / 365).toFixed(1)} năm`, bucket: 'old' };
}

const tierOf = (s) => (s >= 75 ? 'S' : s >= 60 ? 'A' : 'B');

// Mức chi phí thống nhất cho mọi kèo — hiện giống nhau trên Radar, Tool Runner và prompt viết tool
export const COST_LEVELS = {
  free: { label: '🟢 Free 0$', delta: 0 },
  condition: { label: '🟡 Free có điều kiện', delta: -6 },
  capital: { label: '🔴 Cần vốn', delta: -20 },
  unknown: { label: '❔ Chưa rõ chi phí', delta: -4 },
  dead: { label: '☠️ Đã đóng', delta: -60 },
};
export function costInfo(cost) {
  const level = COST_LEVELS[cost?.level] ? cost.level : 'unknown';
  return { level, label: COST_LEVELS[level].label, need: Array.isArray(cost?.need) ? cost.need : [], delta: COST_LEVELS[level].delta };
}

/** Liệt kê thông tin còn thiếu của 1 kèo đang chạy — hiện cờ ⚠️ trên Radar để biết cần bổ sung gì. */
export function missingInfo(k) {
  const miss = [];
  if (!k.startedAt) miss.push('ngày mở');
  if (!k.cost || k.cost.level === 'unknown') miss.push('chi phí/điều kiện');
  if (!Array.isArray(k.howTo) || !k.howTo.length) miss.push('cách làm');
  if (!k.appUrl) miss.push('link chính thức');
  if (!k.x) miss.push('X chính thức');
  return miss;
}

function tgeBrief(tge) {
  if (!tge) return '';
  if (tge.tgeHint === 'dead') return '☠️ Đã đóng cửa';
  if (tge.tgeHint === 'published') return `🟢 Đã có token${tge.expectedSymbol ? ` $${tge.expectedSymbol}` : ''}`;
  if (tge.tgeHint === 'confirmed') return `🟡 Xác nhận token${tge.expectedSymbol ? ` $${tge.expectedSymbol}` : ''} – chờ TGE`;
  return '⚪ Chưa có token';
}

function freshnessTag(verifiedAt, nowMs) {
  return isStale(verifiedAt, nowMs)
    ? `⚠️ Dữ liệu cũ (kiểm tra ${verifiedAt || 'chưa rõ'}) — xác minh lại`
    : `✔️ Đã kiểm tra ${verifiedAt}`;
}

export function scoreOpportunity(item) {
  let score = 40;
  const reasons = [];
  const tags = [];

  if (item.source === 'tokenless-chain') {
    score += 22;
    tags.push('⛓️ Chain chưa có Token');
    reasons.push('Mạng L1/L2 chưa phát hành token — thường có đợt airdrop hệ sinh thái / bridge / tx');
  } else {
    tags.push('🪙 dApp chưa có Token');
  }

  if (item.tvl >= 100_000_000) {
    score += 20;
    reasons.push(`TVL rất lớn ($${(item.tvl / 1e6).toFixed(1)}M)`);
  } else if (item.tvl >= 20_000_000) {
    score += 14;
    reasons.push(`TVL cao ($${(item.tvl / 1e6).toFixed(1)}M)`);
  } else if (item.tvl >= 3_000_000) {
    score += 8;
    reasons.push(`TVL tốt ($${(item.tvl / 1e6).toFixed(1)}M)`);
  }

  if (typeof item.change7d === 'number' && item.change7d >= 20) {
    score += 16;
    tags.push('📈 TVL bùng nổ');
    reasons.push(`TVL 7 ngày tăng mạnh +${item.change7d}%`);
  } else if (typeof item.change7d === 'number' && item.change7d >= 5) {
    score += 8;
    reasons.push(`TVL 7 ngày tăng +${item.change7d}%`);
  }

  if (item.ageDays <= 90) {
    score += 14;
    tags.push('🆕 Dự án mới');
    reasons.push(`Mới xuất hiện (${item.ageDays} ngày trước)`);
  } else if (item.ageDays <= 180) {
    score += 7;
    reasons.push(`Dự án còn sớm (${item.ageDays} ngày)`);
  }

  if (item.raisedMillions > 0) {
    score += item.raisedMillions >= 15 ? 18 : 10;
    tags.push('💰 Có quỹ đầu tư');
    reasons.push(`Gọi vốn $${item.raisedMillions.toFixed(1)}M`);
  }

  const hotChains = [
    'base', 'ink', 'soneium', 'abstract', 'monad', 'megaeth', 'berachain',
    'solana', 'hyperliquid', 'sui', 'aptos', 'linea', 'scroll', 'sonic', 'unichain',
  ];
  const matchedHot = (item.chains || []).filter((c) => hotChains.includes(String(c).toLowerCase()));
  if (matchedHot.length && item.source !== 'tokenless-chain') {
    score += 7;
    reasons.push(`Nằm trên hệ nóng: ${matchedHot.slice(0, 2).join(', ')}`);
  }

  const finalScore = Math.max(10, Math.min(99, Math.round(score)));
  const tier = finalScore >= 75 ? 'S' : finalScore >= 60 ? 'A' : 'B';

  return {
    score: finalScore,
    tier,
    tags: [...new Set(tags)],
    reasons: reasons.slice(0, 4),
  };
}

export async function runAutoDiscovery({ writeToFile = true, maxItems = 60 } = {}) {
  const nowMs = Date.now();
  const sourcesStatus = [];

  let protocols = [];
  try {
    const raw = await fetchJson('https://api.llama.fi/protocols');
    if (Array.isArray(raw)) protocols = raw;
    sourcesStatus.push({ name: 'DeFiLlama Protocols (Tokenless dApps)', ok: true, count: protocols.length });
  } catch (err) {
    sourcesStatus.push({ name: 'DeFiLlama Protocols', ok: false, error: err?.message || String(err) });
  }

  let chains = [];
  try {
    const raw = await fetchJson('https://api.llama.fi/v2/chains');
    if (Array.isArray(raw)) chains = raw;
    sourcesStatus.push({ name: 'DeFiLlama Chains (Tokenless L1/L2)', ok: true, count: chains.length });
  } catch (err) {
    sourcesStatus.push({ name: 'DeFiLlama Chains', ok: false, error: err?.message || String(err) });
  }

  const seenKeys = new Set();
  const candidates = [];

  // 0) KÈO TUYỂN CHỌN (config/free-testnets.json): testnet + kèo làm tay + dự án chờ TGE — 1 mô hình thống nhất
  try {
    const freeCfg = await loadFreeTestnetsConfig();
    const tgeById = new Map((freeCfg.tgeWatchlist || []).map((t) => [t.id, t]));
    const linkedTge = new Set();

    const rpcAlive = async (url) => {
      if (!url) return null;
      try {
        const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }) });
        return Boolean((await res.json())?.result);
      } catch {
        return false;
      }
    };

    const pushKeo = async (k, kind) => {
      const tge = k.tgeId ? tgeById.get(k.tgeId) : null;
      if (tge) linkedTge.add(tge.id);
      const cost = costInfo(k.cost);
      const fresh = programFreshness(k.startedAt, nowMs);
      const stale = isStale(k.verifiedAt, nowMs);
      const unverified = k.status === 'unverified';
      const live = kind === 'testnet' ? await rpcAlive(k.rpcUrl) : null;
      let score = (kind === 'testnet' ? (k.cloudFarm === false ? 66 : 80) : unverified ? 58 : k.status === 'between-seasons' ? 60 : 82)
        + (k.tgeHint === 'confirmed' || tge?.tgeHint === 'confirmed' ? 4 : 0) + fresh.delta + cost.delta + (k.tool ? 3 : 0);
      if (stale) score -= 15;
      score = Math.max(10, Math.min(99, score));
      const missing = cost.level === 'dead' ? [] : missingInfo({ ...k, x: k.x || tge?.announcementUrl || '' });
      candidates.push({
        id: `rad_${k.id}`,
        slug: k.id,
        network: k.id,
        chainId: k.chainId ?? null,
        name: k.name,
        category: kind === 'testnet' ? 'Testnet' : k.kind || 'Kèo đang chạy',
        chains: kind === 'testnet' ? [k.name.replace(/ Testnet.*$/, '')] : [],
        tvl: 0,
        change7d: null,
        raisedMillions: 0,
        round: '',
        ageDays: fresh.ageDays ?? 999,
        startedAt: k.startedAt || '',
        freshness: fresh.bucket,
        announcedDate: k.startedAt || '',
        listedAt: k.startedAt || '',
        url: k.appUrl || k.docsUrl || '',
        faucetUrl: k.faucetUrl || '',
        twitter: k.x || tge?.announcementUrl || '',
        description: k.note || '',
        source: kind === 'testnet' ? 'free-testnet' : 'watch',
        costType: cost.level === 'free' ? 'free-testnet' : cost.level,
        cost,
        howTo: k.howTo || [],
        tool: k.tool || '',
        cloudFarm: kind === 'testnet' ? k.cloudFarm !== false : false,
        tgeId: tge?.id || '',
        tgeLabel: tgeBrief(tge || (k.tgeHint ? k : null)),
        tgeNote: tge?.tgeNote || '',
        tgeHint: tge?.tgeHint || k.tgeHint || 'unreleased',
        expectedSymbol: tge?.expectedSymbol || k.expectedSymbol || '',
        unverified,
        status: k.status || '',
        missing,
        verifiedAt: k.verifiedAt || '',
        stale,
        suggestedToolKind: kind === 'testnet' ? 'testnet-rpc' : 'checker',
        score,
        tier: tierOf(score),
        tags: [fresh.tag, freshnessTag(k.verifiedAt, nowMs)],
        reasons: [
          live === null ? null : `RPC ${live ? 'đang hoạt động' : 'không phản hồi'} (Chain ID ${k.chainId})`,
          k.tool ? 'Có tool tự động trong Tool Runner' : k.cloudFarm ? 'Cloud Farm tự chạy hằng ngày' : 'Làm tay theo các bước bên dưới',
        ].filter(Boolean),
      });
    };

    for (const tn of freeCfg.testnets || []) {
      if (tn.tgeHint === 'published' || tn.tgeHint === 'dead') continue; // đã có token / đã chết → không phải kèo
      await pushKeo(tn, 'testnet');
    }
    for (const w of freeCfg.watchOnly || []) await pushKeo(w, 'watch');

    // Dự án chỉ có trong TGE watchlist (vd Tydro, Abstract) → vẫn hiện chung danh sách, nhóm "Chờ TGE / cần vốn"
    for (const t of freeCfg.tgeWatchlist || []) {
      if (linkedTge.has(t.id)) continue;
      const cost = costInfo(t.cost);
      candidates.push({
        id: `rad_${t.id}`, slug: t.id, network: t.id, chainId: null, name: t.name,
        category: t.kind === 'protocol' ? 'Giao thức mainnet' : 'Chain mainnet',
        chains: t.llamaChain ? [t.llamaChain] : [], tvl: 0, change7d: null, raisedMillions: 0, round: '',
        ageDays: 999, startedAt: '', freshness: 'unknown', announcedDate: t.announcedDate || '', listedAt: t.announcedDate || '',
        url: t.appUrl || '', faucetUrl: t.faucetUrl || '', twitter: t.announcementUrl || '', description: t.tgeNote || '',
        source: 'tge', costType: cost.level, cost, howTo: [], tool: '', cloudFarm: false,
        tgeId: t.id, tgeLabel: tgeBrief(t), tgeNote: t.tgeNote || '', tgeHint: t.tgeHint || 'unreleased', expectedSymbol: t.expectedSymbol || '',
        unverified: false, missing: [], verifiedAt: t.verifiedAt || '', stale: isStale(t.verifiedAt, nowMs),
        suggestedToolKind: 'checker', score: Math.max(10, 60 + cost.delta), tier: tierOf(Math.max(10, 60 + cost.delta)),
        tags: [freshnessTag(t.verifiedAt, nowMs)], reasons: [],
      });
    }
  } catch {
    // ignore missing config
  }

  // 1) Các mạng L1/L2 chưa phát hành token (Base, Ink, Soneium, Abstract, ...)
  for (const ch of chains) {
    const sym = String(ch.tokenSymbol || '').trim();
    const isTokenless = !sym || sym === '-' || sym.toLowerCase() === 'none';
    const tvl = Number(ch.tvl || 0);
    if (!isTokenless || tvl < 500_000) continue;
    const key = normName(ch.name);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);

    const slug = encodeURIComponent(ch.name);
    const base = {
      id: `rad_chain_${key}`,
      slug: key,
      name: `${ch.name} (Chain)`,
      category: 'L1 / L2 Chain',
      chains: [ch.name],
      tvl,
      change7d: null,
      raisedMillions: 0,
      round: '',
      ageDays: 999,
      listedAt: '',
      url: `https://defillama.com/chain/${slug}`,
      twitter: '',
      description: `Hệ sinh thái ${ch.name} chưa phát hành token gốc — có thể theo dõi cầu nối, dApp testnet & hoạt động on-chain.`,
      source: 'tokenless-chain',
      suggestedToolKind: 'testnet-rpc',
    };
    candidates.push({ ...base, ...scoreOpportunity(base) });
  }

  // 2) Các giao thức / dApp chưa phát hành token trên DeFiLlama
  for (const p of protocols) {
    const sym = String(p.symbol || '').trim();
    const isTokenless = !sym || sym === '-' || sym.toLowerCase() === 'none';
    if (!isTokenless) continue;
    const tvl = Number(p.tvl || 0);
    if (tvl < 1_000_000) continue;
    if (IGNORED_CATEGORIES.has(p.category)) continue;

    const key = normName(p.name);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);

    const ageDays = daysSince(p.listedAt, nowMs);

    const base = {
      id: `rad_${p.slug || key}`,
      slug: p.slug || key,
      name: p.name,
      category: p.category || 'DeFi',
      chains: Array.isArray(p.chains) ? p.chains.slice(0, 5) : [],
      tvl,
      change7d: typeof p.change_7d === 'number' ? Number(p.change_7d.toFixed(1)) : null,
      raisedMillions: 0,
      round: '',
      ageDays,
      announcedDate: p.listedAt ? new Date(p.listedAt * 1000).toISOString().slice(0, 10) : '',
      listedAt: p.listedAt ? new Date(p.listedAt * 1000).toISOString().slice(0, 10) : '',
      url: p.url || (p.slug ? `https://defillama.com/protocol/${p.slug}` : ''),
      twitter: p.twitter ? `https://x.com/${p.twitter}` : '',
      description: String(p.description || '').slice(0, 200),
      source: 'protocol',
      suggestedToolKind: 'checker',
    };
    candidates.push({ ...base, ...scoreOpportunity(base) });
  }

  candidates.sort((a, b) => b.score - a.score || b.tvl - a.tvl);

  // Kèo tuyển chọn (testnet free + kèo đang chạy) luôn hiện đủ; giới hạn maxItems chỉ áp cho kèo quét tự động từ DeFiLlama
  const CURATED = new Set(['free-testnet', 'watch', 'tge']);
  const curated = candidates.filter((c) => CURATED.has(c.source));
  const scanned = candidates.filter((c) => !CURATED.has(c.source));
  const feed = {
    generatedAt: new Date(nowMs).toISOString(),
    totalCandidates: candidates.length,
    sources: sourcesStatus,
    faucets: FREE_FAUCETS,
    items: [...curated, ...scanned.slice(0, Math.max(0, maxItems - curated.length))].sort((a, b) => b.score - a.score || b.tvl - a.tvl),
  };

  if (writeToFile) {
    await fs.mkdir(path.dirname(FEED_PATH), { recursive: true });
    await fs.writeFile(FEED_PATH, JSON.stringify(feed, null, 2), 'utf8');
  }

  return feed;
}

export async function readCachedFeed(feedPath = FEED_PATH) {
  try {
    const raw = await fs.readFile(feedPath, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return {
        generatedAt: null,
        totalCandidates: 0,
        sources: [],
        faucets: FREE_FAUCETS,
        items: [],
      };
    }
    throw err;
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const feed = await runAutoDiscovery({ writeToFile: true, maxItems: 60 });
  console.log(
    `[Airdpod Auto-Discover] Đã quét xong ${feed.items.length} kèo tiềm năng (từ ${feed.totalCandidates} ứng viên) -> public/data/radar-feed.json`,
  );
  for (const s of feed.sources) {
    console.log(`  - ${s.name}: ${s.ok ? `OK (${s.count})` : `LỖI (${s.error})`}`);
  }
}
