// Tool mẫu 1: Kiểm tra sức khỏe (số dư & số giao dịch) các ví trên toàn bộ mạng Testnet đã bật

export default {
  id: 'evm-testnet-health',
  name: 'Kiểm tra ví On-chain (Testnet)',
  category: 'On-chain',
  capabilities: { wallet: 'none', localSchedule: true },
  description: 'Quét số dư & tx count của toàn bộ ví đã lưu qua RPC công khai và cập nhật vào bảng Ví.',
  params: [
    { key: 'delayMs', label: 'Nghỉ giữa mỗi ví (ms)', type: 'number', default: 400 },
  ],
  async run(ctx) {
    const { db, saveDb, rpc, params, log, ok, warn, sleep, signal } = ctx;
    if (!db.wallets.length) {
      warn('Chưa có ví nào. Hãy thêm địa chỉ ví public ở tab "Ví & On-chain".');
      return { summary: 'Chưa có ví để quét' };
    }

    let okCount = 0;
    let totalChecks = 0;

    for (const w of db.wallets) {
      if (signal.aborted) throw new Error('Đã dừng bởi người dùng');
      log(`Quét ví: ${w.label} (${w.address.slice(0, 8)}...${w.address.slice(-6)})`);
      const stats = await rpc.scanWalletAcrossNetworks(w, db.networks);
      w.stats = stats;

      for (const st of Object.values(stats)) {
        totalChecks++;
        if (st.ok) {
          okCount++;
          ok(`  ↳ ${st.networkName}: ${st.balance} ${st.symbol} | ${st.txCount}${st.txCountNote || ''} tx (${st.latencyMs}ms)`);
        } else {
          warn(`  ↳ ${st.networkName}: ${st.error}`);
        }
      }
      if (params.delayMs > 0) await sleep(params.delayMs);
    }

    await saveDb();
    return { summary: `Đã quét ${db.wallets.length} ví (${okCount}/${totalChecks} RPC OK)` };
  },
};
