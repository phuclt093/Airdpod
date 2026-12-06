// Tool Plugin cho kèo: Tydro (Lending trên hệ Ink — Chain ID 57073)
// Nguồn dữ liệu 100% công khai & hợp lệ:
//  1) DeFiLlama API: TVL & Borrowed realtime của Tydro trên Ink
//  2) Merkl v4 API: Chiến dịch TydroInkPoints đang chạy + điểm TydroInkPoints / rewards của từng ví
//  3) Ink Public RPC & Blockscout v2 API: Số dư ETH, tx count và vị thế token aInk/Tydro trên Ink
// Lưu ý: chỉ dùng ví phụ, read-only (không cần private key, không bypass CAPTCHA).

const INK_CHAIN_ID = 57073;
const INK_DEFAULT_RPC = 'https://rpc-gel.inkonchain.com';
const INK_EXPLORER = 'https://explorer.inkonchain.com';

async function fetchJson(url, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export default {
  id: 'tydro-ink-checker',
  name: 'Tydro (Ink) — Kiểm tra Points & Vị thế',
  category: 'Checker',
  capabilities: { wallet: 'none', localSchedule: true },
  description:
    'Kiểm tra các pool đang phát TydroInkPoints trên Merkl, xem điểm/phần thưởng claimable, vị thế aInk và tx count trên mạng Ink (read-only).',
  params: [
    {
      key: 'walletAddress',
      label: 'Địa chỉ ví 0x... (để trống = quét tất cả ví EVM đã lưu)',
      type: 'text',
      default: '',
    },
    {
      key: 'rpcUrl',
      label: 'Ink RPC URL',
      type: 'text',
      default: INK_DEFAULT_RPC,
    },
    {
      key: 'showCampaigns',
      label: 'Hiển thị danh sách pool đang phát TydroInkPoints',
      type: 'boolean',
      default: true,
    },
    {
      key: 'sendNotify',
      label: 'Gửi báo cáo về Telegram/Discord (nếu cấu hình .env)',
      type: 'boolean',
      default: false,
    },
  ],

  async run(ctx) {
    const { params, db, rpc, log, ok, warn, sleep, signal, notify } = ctx;
    const rpcUrl = (params.rpcUrl || INK_DEFAULT_RPC).trim();

    // 1. Tổng quan TVL Tydro từ DeFiLlama
    log('1/3 Đang lấy tổng quan Tydro (Ink) từ DeFiLlama...');
    let tydroTvlM = null;
    let tydroBorrowedM = null;
    try {
      const proto = await fetchJson('https://api.llama.fi/protocol/tydro');
      const tvl = Number(proto?.currentChainTvls?.Ink || 0);
      const borrowed = Number(proto?.currentChainTvls?.['Ink-borrowed'] || 0);
      tydroTvlM = (tvl / 1e6).toFixed(2);
      tydroBorrowedM = (borrowed / 1e6).toFixed(2);
      ok(`Tydro trên Ink — TVL: $${tydroTvlM}M | Đang vay (Borrowed): $${tydroBorrowedM}M | App: https://tydro.com/`);
    } catch (err) {
      warn(`Không đọc được DeFiLlama Tydro: ${err?.message || err}`);
    }

    if (signal.aborted) throw new Error('Đã dừng bởi người dùng');

    // 2. Danh sách pool Tydro đang phát TydroInkPoints / APR trên Merkl v4
    let liveCampaigns = [];
    if (params.showCampaigns) {
      log('2/3 Đang quét các chiến dịch TydroInkPoints đang mở trên Merkl (Ink)...');
      try {
        const opps = await fetchJson(
          `https://api.merkl.xyz/v4/opportunities?chainId=${INK_CHAIN_ID}&mainProtocolId=tydro&status=LIVE&items=25`,
        );
        if (Array.isArray(opps) && opps.length > 0) {
          liveCampaigns = opps;
          ok(`Tìm thấy ${opps.length} chiến dịch Tydro đang LIVE trên Ink:`);
          for (const o of opps) {
            const tvlStr = `$${(Number(o.tvl || 0) / 1e6).toFixed(2)}M`;
            const aprStr = Number(o.apr || 0) > 0 ? `${Number(o.apr).toFixed(2)}% APR` : 'Points';
            const rwds = (o.rewardsRecord?.breakdowns || [])
              .map((b) => {
                const sym = b.token?.symbol || 'Reward';
                const val = Number(b.value || 0);
                return val > 0 ? `${sym} (${val.toFixed(1)}/ngày)` : sym;
              })
              .join(', ');
            log(`  • ${o.name} [${o.action || 'POOL'}] — TVL ${tvlStr} | ${aprStr}${rwds ? ` | Thưởng: ${rwds}` : ''}`);
          }
        } else {
          warn('Hiện không thấy chiến dịch Merkl nào đang LIVE cho Tydro.');
        }
      } catch (err) {
        warn(`Lỗi đọc Merkl opportunities: ${err?.message || err}`);
      }
    }

    if (signal.aborted) throw new Error('Đã dừng bởi người dùng');

    // 3. Kiểm tra điểm Points, Rewards & vị thế On-chain cho từng ví
    const targetWallets = [];
    const customAddr = (params.walletAddress || '').trim();
    if (customAddr) {
      if (!rpc.isValidEvmAddress(customAddr)) {
        throw new Error(`Địa chỉ ví không hợp lệ: ${customAddr}`);
      }
      targetWallets.push({ label: 'Ví nhập tay', address: customAddr });
    } else {
      for (const w of db.wallets.filter((x) => x.kind === 'evm')) {
        targetWallets.push({ label: w.label, address: w.address });
      }
    }

    if (targetWallets.length === 0) {
      warn('Chưa có ví EVM nào. Nhập địa chỉ ví vào ô tham số hoặc thêm ở tab "Ví & On-chain".');
      return {
        summary: `Tydro TVL $${tydroTvlM ?? '?'}M | ${liveCampaigns.length} pool LIVE (chưa có ví để quét)`,
      };
    }

    log(`3/3 Đang kiểm tra ${targetWallets.length} ví trên Ink (RPC + Merkl Points + Blockscout)...`);
    const inkNet = {
      id: 'net_ink_mainnet',
      name: 'Ink Mainnet',
      kind: 'evm',
      chainId: INK_CHAIN_ID,
      symbol: 'ETH',
      rpcUrl,
      explorerUrl: INK_EXPLORER,
    };

    const walletReports = [];
    let totalTydroPoints = 0;

    for (const w of targetWallets) {
      if (signal.aborted) throw new Error('Đã dừng bởi người dùng');
      const shortAddr = `${w.address.slice(0, 8)}...${w.address.slice(-6)}`;
      log(`▶ Ví: ${w.label} (${shortAddr})`);

      // 3a. Số dư ETH & tx count trên Ink
      const onchain = await rpc.fetchEvmWalletStats(w.address, inkNet);
      if (onchain.ok) {
        log(`  • Ink On-chain: ${onchain.balance} ETH | ${onchain.txCount} tx (${onchain.latencyMs}ms)`);
      } else {
        warn(`  • Ink RPC lỗi: ${onchain.error}`);
      }

      // 3b. Merkl Rewards & TydroInkPoints trên Ink (chainId 57073)
      let tydroPts = 0;
      const merklRows = [];
      try {
        const userRewards = await fetchJson(
          `https://api.merkl.xyz/v4/users/${w.address}/rewards?chainId=${INK_CHAIN_ID}`,
        );
        const rewards = Array.isArray(userRewards)
          ? userRewards.flatMap((entry) => (Array.isArray(entry.rewards) ? entry.rewards : []))
          : [];

        if (rewards.length === 0) {
          log('  • Merkl Points / Rewards (Ink): Chưa có điểm ghi nhận.');
        } else {
          for (const r of rewards) {
            const sym = r.token?.symbol || 'UNKNOWN';
            const dec = Number(r.token?.decimals ?? 18);
            const totalRaw = BigInt(r.amount || '0');
            const claimedRaw = BigInt(r.claimed || '0');
            const pendingRaw = BigInt(r.pending || '0');
            const claimableRaw = totalRaw > claimedRaw ? totalRaw - claimedRaw : 0n;

            const totalFmt = rpc.formatUnits(totalRaw, dec, 4);
            const claimableFmt = rpc.formatUnits(claimableRaw, dec, 4);
            const pendingFmt = rpc.formatUnits(pendingRaw, dec, 4);

            merklRows.push({ symbol: sym, total: totalFmt, claimable: claimableFmt, pending: pendingFmt });

            if (/tydro|ink/i.test(sym)) {
              const numVal = Number(totalFmt);
              if (Number.isFinite(numVal) && /tydro/i.test(sym)) {
                tydroPts += numVal;
                totalTydroPoints += numVal;
              }
              ok(`  ★ ${sym}: Tổng ${totalFmt} | Claimable: ${claimableFmt} | Pending: ${pendingFmt}`);
            } else {
              log(`  • [Ink Merkl] ${sym}: Tổng ${totalFmt} | Claimable: ${claimableFmt}`);
            }
          }
        }
      } catch (err) {
        warn(`  • Không đọc được Merkl rewards: ${err?.message || err}`);
      }

      // 3c. Kiểm tra vị thế token aInk / Tydro qua Ink Blockscout API v2
      const tydroPositions = [];
      try {
        const bs = await fetchJson(
          `${INK_EXPLORER}/api/v2/addresses/${w.address}/tokens?type=ERC-20`,
        );
        const items = Array.isArray(bs?.items) ? bs.items : [];
        for (const it of items) {
          const sym = it?.token?.symbol || '';
          const name = it?.token?.name || '';
          if (/^aInk|variableDebtInk|tydro/i.test(sym) || /tydro/i.test(name)) {
            const dec = Number(it?.token?.decimals ?? 18);
            const bal = rpc.formatUnits(BigInt(it.value || '0'), dec, 4);
            tydroPositions.push({ symbol: sym, balance: bal });
          }
        }
        if (tydroPositions.length > 0) {
          ok(
            `  • Vị thế Tydro (aInk/Debt): ${tydroPositions.map((p) => `${p.balance} ${p.symbol}`).join(' | ')}`,
          );
        } else {
          log('  • Vị thế Tydro (aInk/Debt): Chưa phát hiện token vị thế Tydro trong ví.');
        }
      } catch (err) {
        warn(`  • Không đọc được Blockscout tokens: ${err?.message || err}`);
      }

      walletReports.push({
        label: w.label,
        address: w.address,
        txCount: onchain.ok ? onchain.txCount : null,
        ethBalance: onchain.ok ? onchain.balance : null,
        tydroPoints: tydroPts,
        merklRows,
        tydroPositions,
      });

      if (targetWallets.length > 1) await sleep(350);
    }

    const summary = `Tydro TVL $${tydroTvlM ?? '?'}M | ${liveCampaigns.length} pool LIVE | Đã quét ${walletReports.length} ví (TydroPoints: ${totalTydroPoints.toFixed(2)})`;

    if (params.sendNotify) {
      const lines = [
        `TVL Tydro (Ink): $${tydroTvlM ?? '?'}M | Pool LIVE: ${liveCampaigns.length}`,
        ...walletReports.map(
          (r) =>
            `• ${r.label}: ${r.txCount ?? '?'} tx Ink | TydroPoints: ${r.tydroPoints.toFixed(2)} | Vị thế: ${
              r.tydroPositions.length ? r.tydroPositions.map((p) => `${p.balance} ${p.symbol}`).join(', ') : 'Chưa có'
            }`,
        ),
      ];
      await notify('Airdpod — Báo cáo Tydro (Ink)', lines.join('\n'));
      ok('Đã gửi thông báo báo cáo Tydro.');
    }

    return {
      summary,
      data: { tydroTvlM, tydroBorrowedM, liveCampaignsCount: liveCampaigns.length, wallets: walletReports },
    };
  },
};
