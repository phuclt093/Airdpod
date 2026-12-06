// Tool mẫu 3: Báo cáo tiến độ Daily Checklist hôm nay & gửi Telegram/Discord nếu cấu hình

export default {
  id: 'daily-briefing',
  name: 'Báo cáo Daily & Nhắc việc',
  category: 'Automation',
  capabilities: { wallet: 'none', localSchedule: true },
  description: 'Tổng hợp số task đã xong / còn thiếu hôm nay, streak hiện tại và tùy chọn gửi Telegram/Discord.',
  params: [
    { key: 'sendNotify', label: 'Gửi qua Telegram / Discord (nếu đã cài .env)', type: 'boolean', default: false },
  ],
  async run(ctx) {
    const { db, todayKey, computeStreak, params, log, ok, warn, notify } = ctx;
    const today = todayKey();
    const doneMap = db.completions[today] || {};
    const streak = computeStreak(db.completions);

    const activeAirdrops = db.airdrops.filter((a) => a.status === 'Đang cày');
    const allTasks = activeAirdrops.flatMap((a) =>
      (a.tasks || []).map((t) => ({ airdrop: a.name, ...t, done: Boolean(doneMap[t.id]) })),
    );
    const doneCount = allTasks.filter((t) => t.done).length;
    const pending = allTasks.filter((t) => !t.done);

    log(`📅 Ngày ${today} | 🔥 Streak: ${streak} ngày | ✅ Tiến độ: ${doneCount}/${allTasks.length}`);
    if (pending.length === 0) {
      ok('Tuyệt vời! Bạn đã hoàn thành toàn bộ task hôm nay.');
    } else {
      warn(`Còn ${pending.length} nhiệm vụ chưa hoàn thành:`);
      for (const t of pending) {
        log(`  • [${t.airdrop}] ${t.title}${t.url ? ` (${t.url})` : ''}`);
      }
    }

    if (params.sendNotify) {
      const lines = [
        `Ngày: ${today} | Streak: ${streak} ngày`,
        `Tiến độ: ${doneCount}/${allTasks.length} task`,
        pending.length ? `\nCòn lại:\n${pending.slice(0, 10).map((t) => `• [${t.airdrop}] ${t.title}`).join('\n')}` : '\nĐã xong hết hôm nay!',
      ];
      const res = await notify('Airdpod Daily Briefing', lines.join('\n'));
      if (res.length === 0) {
        warn('Chưa cấu hình TELEGRAM_BOT_TOKEN / DISCORD_WEBHOOK_URL trong file .env.');
      } else {
        for (const r of res) {
          if (r.ok) ok(`Đã gửi thông báo qua ${r.channel}.`);
          else warn(`Gửi ${r.channel} thất bại: ${r.error || `HTTP ${r.status}`}`);
        }
      }
    }

    return { summary: `${doneCount}/${allTasks.length} task xong | Streak ${streak} ngày` };
  },
};
