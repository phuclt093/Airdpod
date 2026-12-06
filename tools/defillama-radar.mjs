// Tool mẫu 2: Quét dự án chưa phát hành token (Tokenless) TVL cao trên DeFiLlama

export default {
  id: 'defillama-radar',
  name: 'Radar DeFiLlama (Chưa có Token)',
  category: 'Radar',
  capabilities: { wallet: 'none', localSchedule: true },
  description: 'Lấy top giao thức chưa ra token trên DeFiLlama có TVL tốt để tìm ý tưởng săn airdrop.',
  params: [
    { key: 'minTvl', label: 'TVL tối thiểu (USD)', type: 'number', default: 10000000 },
    { key: 'chain', label: 'Lọc theo Chain (để trống = tất cả)', type: 'text', default: '' },
    { key: 'limit', label: 'Số lượng kết quả', type: 'number', default: 15 },
  ],
  async run(ctx) {
    const { radar, params, log, ok } = ctx;
    log(`Đang quét DeFiLlama (minTVL=$${params.minTvl.toLocaleString('en-US')}, chain="${params.chain || 'all'}")...`);
    const items = await radar.fetchTokenlessProtocols({
      force: true,
      minTvl: params.minTvl,
      chain: params.chain,
      limit: Math.min(50, Math.max(1, params.limit || 15)),
    });

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const tvlM = (it.tvl / 1e6).toFixed(1);
      const ch7 = it.change7d !== null ? `${it.change7d >= 0 ? '+' : ''}${it.change7d}% (7d)` : '';
      ok(`#${i + 1} ${it.name} [${it.category}] — TVL $${tvlM}M ${ch7} | Chains: ${it.chains.join(', ')}`);
    }

    return {
      summary: `Tìm thấy ${items.length} dự án chưa ra token`,
      data: items,
    };
  },
};
