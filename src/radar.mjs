// Radar săn kèo free: quét danh sách giao thức chưa ra token từ DeFiLlama API công khai + danh mục faucet

let radarCache = { fetchedAt: 0, items: [] };
const CACHE_TTL_MS = 15 * 60 * 1000;

export const FREE_FAUCETS = [
  {
    name: 'Google Cloud Web3 Faucet (Sepolia)',
    chain: 'Ethereum Sepolia',
    url: 'https://cloud.google.com/application/web3/faucet/ethereum/sepolia',
    note: 'Miễn phí, cần tài khoản Google',
  },
  {
    name: 'Alchemy Multi-Testnet Faucet',
    chain: 'Sepolia / Base / Arbitrum',
    url: 'https://www.alchemy.com/faucets',
    note: 'Hỗ trợ nhiều mạng EVM Testnet phổ biến',
  },
  {
    name: 'Optimism Superchain Faucet',
    chain: 'OP / Base / Mode Sepolia',
    url: 'https://console.optimism.io/faucet',
    note: 'Claim testnet ETH cho hệ Superchain',
  },
  {
    name: 'Solana Devnet Faucet',
    chain: 'Solana Devnet',
    url: 'https://faucet.solana.com/',
    note: 'Claim SOL Devnet miễn phí',
  },
  {
    name: 'Chainlist (Testnets)',
    chain: 'Multi-EVM',
    url: 'https://chainlist.org/?testnets=true',
    note: 'Thêm nhanh RPC & ChainID các mạng testnet vào ví',
  },
  {
    name: 'DeFiLlama Airdrops Directory',
    chain: 'Multi-chain',
    url: 'https://defillama.com/airdrops',
    note: 'Danh sách công khai các dự án chưa phát hành token',
  },
];

export async function fetchTokenlessProtocols({ force = false, limit = 40, minTvl = 1_000_000, chain = '' } = {}) {
  const now = Date.now();
  if (!force && radarCache.items.length > 0 && now - radarCache.fetchedAt < CACHE_TTL_MS) {
    return filterRadar(radarCache.items, { limit, minTvl, chain });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch('https://api.llama.fi/protocols', {
      headers: { accept: 'application/json', 'user-agent': 'Airdpod/1.0' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`DeFiLlama HTTP ${res.status}`);
    const list = await res.json();
    const cleaned = [];
    for (const p of Array.isArray(list) ? list : []) {
      const sym = (p.symbol || '').trim();
      const isTokenless = !sym || sym === '-' || sym.toLowerCase() === 'none';
      const tvl = Number(p.tvl || 0);
      if (!isTokenless) continue;
      if (tvl <= 0) continue;
      if (p.category === 'CEX' || p.category === 'Chain') continue;
      cleaned.push({
        slug: p.slug || '',
        name: p.name || 'Unknown',
        category: p.category || 'DeFi',
        tvl,
        change7d: typeof p.change_7d === 'number' ? Number(p.change_7d.toFixed(2)) : null,
        chains: Array.isArray(p.chains) ? p.chains.slice(0, 6) : [],
        url: p.url || (p.slug ? `https://defillama.com/protocol/${p.slug}` : ''),
        twitter: p.twitter ? `https://x.com/${p.twitter}` : '',
        description: (p.description || '').slice(0, 180),
        listedAt: p.listedAt ? new Date(p.listedAt * 1000).toISOString().slice(0, 10) : '',
      });
    }
    cleaned.sort((a, b) => b.tvl - a.tvl);
    radarCache = { fetchedAt: now, items: cleaned };
    return filterRadar(cleaned, { limit, minTvl, chain });
  } finally {
    clearTimeout(timer);
  }
}

function filterRadar(items, { limit, minTvl, chain }) {
  const cLower = (chain || '').trim().toLowerCase();
  return items
    .filter((it) => {
      if (it.tvl < minTvl) return false;
      if (cLower && !it.chains.some((c) => c.toLowerCase().includes(cLower))) return false;
      return true;
    })
    .slice(0, limit);
}
