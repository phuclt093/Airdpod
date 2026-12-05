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

  // 0) Danh sách Kèo Testnet FREE 0$ CHƯA RA TOKEN (loại bỏ các mạng đã có token như ARB / OP / ETH!)
  try {
    const freeCfg = await loadFreeTestnetsConfig();
    for (const tn of freeCfg.testnets || []) {
      if (tn.tgeHint === 'published' || tn.tgeHint === 'dead') continue; // Đã ra token / chain đã chết -> không đưa vào Radar
      let rpcLive = false;
      try {
        const res = await fetch(tn.rpcUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
        });
        const j = await res.json();
        rpcLive = Boolean(j?.result);
      } catch {
        rpcLive = false;
      }
      const isConfirmed = tn.tgeHint === 'confirmed';
      const stale = isStale(tn.verifiedAt, nowMs);
      // Testnet bị tắt cloudFarm = giá trị farm thấp (airdrop xét mainnet) → hạ hạng
      const fresh = programFreshness(tn.startedAt, nowMs);
      let score = (tn.cloudFarm === false ? 62 : isConfirmed ? 84 : 80) + fresh.delta;
      if (stale) score -= 15;
      score = Math.max(10, Math.min(99, score));
      const tier = tierOf(score);
      candidates.push({
        id: `rad_${tn.id}`,
        slug: tn.id,
        name: tn.name,
        category: 'Testnet Free 0$',
        chains: [tn.name.replace(' Testnet', '')],
        tvl: 0,
        change7d: null,
        raisedMillions: 0,
        round: '',
        ageDays: fresh.ageDays ?? 999,
        startedAt: tn.startedAt || '',
        freshness: fresh.bucket,
        announcedDate: tn.startedAt || tn.announcedDate || '',
        listedAt: tn.startedAt || tn.announcedDate || '',
        url: tn.appUrl || tn.faucetUrl,
        faucetUrl: tn.faucetUrl || '',
        twitter: '',
        description: tn.note,
        source: 'free-testnet',
        costType: 'free-testnet',
        tgeHint: tn.tgeHint || 'unreleased',
        expectedSymbol: tn.expectedSymbol || '',
        suggestedToolKind: 'testnet-rpc',
        score,
        tier,
        verifiedAt: tn.verifiedAt || '',
        stale,
        tags: [
          fresh.tag,
          '🆓 Free 0$ Testnet',
          tn.cloudFarm === false ? '💤 Giá trị farm thấp' : '🚜 Hỗ trợ Auto-Farm',
          isConfirmed ? `🟡 Xác nhận Token ($${tn.expectedSymbol})` : '🪙 Chưa ra Token',
          freshnessTag(tn.verifiedAt, nowMs),
        ],
        reasons: [
          tn.cloudFarm === false
            ? 'Airdrop (nếu có) xét hoạt động mainnet — testnet chỉ để luyện tay'
            : 'Miễn phí 0$ — chạy được cả Farm 1-bấm MetaMask & Cloud Cron hằng ngày',
          `RPC ${rpcLive ? 'đang hoạt động tốt' : 'không phản hồi'} (Chain ID ${tn.chainId})`,
        ],
      });
    }

    // Kèo đang chạy nhưng chưa có tool tự farm (FLOP, Tempo, GenLayer...) — làm tay theo hướng dẫn
    for (const w of freeCfg.watchOnly || []) {
      const stale = isStale(w.verifiedAt, nowMs);
      const unverified = w.status === 'unverified';
      const fresh = programFreshness(w.startedAt, nowMs);
      let score = (unverified ? 58 : 82) + fresh.delta;
      if (stale) score -= 15;
      score = Math.max(10, Math.min(99, score));
      candidates.push({
        id: `rad_${w.id}`,
        slug: w.id,
        name: w.name,
        category: w.kind || 'Kèo đang chạy',
        chains: [],
        tvl: 0,
        change7d: null,
        raisedMillions: 0,
        round: '',
        ageDays: fresh.ageDays ?? 999,
        startedAt: w.startedAt || '',
        freshness: fresh.bucket,
        announcedDate: w.startedAt || '',
        listedAt: w.startedAt || '',
        url: w.appUrl || w.docsUrl || '',
        faucetUrl: w.faucetUrl || '',
        twitter: '',
        description: w.note || '',
        source: 'watch',
        costType: 'free',
        verifiedAt: w.verifiedAt || '',
        stale,
        suggestedToolKind: 'checker',
        score,
        tier: tierOf(score),
        tags: [
          fresh.tag,
          unverified ? '❓ Chưa xác minh nguồn chính thức' : '🔥 Đang chạy',
          '✋ Làm tay (chưa có tool)',
          freshnessTag(w.verifiedAt, nowMs),
        ],
        reasons: [unverified ? 'Chỉ thấy trên trang tổng hợp — đừng kết nối ví' : 'Đã đối chiếu docs/nguồn chính thức'],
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
  const curated = candidates.filter((c) => c.source === 'free-testnet' || c.source === 'watch');
  const scanned = candidates.filter((c) => c.source !== 'free-testnet' && c.source !== 'watch');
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
