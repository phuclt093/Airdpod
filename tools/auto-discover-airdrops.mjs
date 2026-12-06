// Tool mẫu 4: Auto dò kèo đa nguồn (DeFiLlama Protocols + Raises) & ghi ra public/data/radar-feed.json
import { runAutoDiscovery } from '../src/auto-discover.mjs';

export default {
  id: 'auto-discover-airdrops',
  name: 'Auto Dò Kèo Airdrop (Đa nguồn)',
  category: 'Radar',
  capabilities: { wallet: 'none', localSchedule: true },
  description: 'Tự động quét dự án chưa có token + dự án vừa gọi vốn, chấm điểm Tier S/A/B và cập nhật feed Radar.',
  params: [
    { key: 'minScore', label: 'Điểm tối thiểu báo log (0-99)', type: 'number', default: 65 },
    { key: 'sendNotify', label: 'Gửi Telegram/Discord nếu có kèo Tier S', type: 'boolean', default: false },
  ],
  async run(ctx) {
    const { params, log, ok, warn, notify } = ctx;
    log('Đang quét tự động DeFiLlama Protocols + Raises...');
    const feed = await runAutoDiscovery({ writeToFile: true, maxItems: 60 });

    for (const s of feed.sources) {
      if (s.ok) log(`  ✓ Nguồn ${s.name}: ${s.count} bản ghi`);
      else warn(`  ✗ Nguồn ${s.name}: ${s.error}`);
    }

    const top = feed.items.filter((i) => i.score >= (params.minScore || 65));
    ok(`Đã xuất ${feed.items.length} kèo vào public/data/radar-feed.json (${top.length} kèo đạt ≥ ${params.minScore} điểm).`);

    for (const item of top.slice(0, 12)) {
      const money = item.raisedMillions ? `Gọi vốn $${item.raisedMillions}M` : `TVL $${(item.tvl / 1e6).toFixed(1)}M`;
      ok(`  [Tier ${item.tier} · ${item.score}đ] ${item.name} (${item.category}) — ${money} | ${item.tags.join(' ')}`);
    }

    const tierS = feed.items.filter((i) => i.tier === 'S').slice(0, 6);
    if (params.sendNotify && tierS.length > 0) {
      const body = tierS
        .map((i) => `• [${i.score}đ] ${i.name} (${i.category}) — ${i.reasons[0] || ''} ${i.url}`)
        .join('\n');
      await notify(`Airdpod Radar: ${tierS.length} kèo Tier S nổi bật`, body);
      ok('Đã gửi thông báo kèo Tier S.');
    }

    return {
      summary: `${feed.items.length} kèo đã cập nhật (${tierS.length} Tier S)`,
      data: feed.items.slice(0, 20),
    };
  },
};
