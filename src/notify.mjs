// Gửi thông báo tùy chọn qua Telegram Bot hoặc Discord Webhook

export async function sendNotification(title, body) {
  const results = [];
  const text = `🪂 **${title}**\n${body}`;

  const tgToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const tgChat = process.env.TELEGRAM_CHAT_ID?.trim();
  if (tgToken && tgChat) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          chat_id: tgChat,
          text: `🪂 ${title}\n${body}`,
          disable_web_page_preview: true,
        }),
      });
      results.push({ channel: 'telegram', ok: res.ok, status: res.status });
    } catch (err) {
      results.push({ channel: 'telegram', ok: false, error: err?.message || 'Failed' });
    }
  }

  const discordUrl = process.env.DISCORD_WEBHOOK_URL?.trim();
  if (discordUrl) {
    try {
      const res = await fetch(discordUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content: text.slice(0, 1900) }),
      });
      results.push({ channel: 'discord', ok: res.ok, status: res.status });
    } catch (err) {
      results.push({ channel: 'discord', ok: false, error: err?.message || 'Failed' });
    }
  }

  return results;
}
