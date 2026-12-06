// Tool Auto-Farm chuyên biệt cho kèo: Ink (Kraken L2 — xác nhận token $INK) trên Ink Sepolia Testnet (Free 0$, Chain ID 763373)
// Chạy trực tiếp trên Web bằng MetaMask (0 Private Key): tự thêm/chuyển mạng Ink Sepolia -> Wrap ETH -> Unwrap WETH -> Ping active day.

const INK_SEPOLIA = {
  name: 'Ink Sepolia Testnet',
  chainId: 763373,
  chainIdHex: '0xba5ed',
  rpcUrl: 'https://rpc-gel-sepolia.inkonchain.com',
  weth: '0x4200000000000000000000000000000000000006',
  explorer: 'https://explorer-sepolia.inkonchain.com',
  faucet: 'https://inkonchain.com/faucet',
};

function toWei(amountEth) {
  const num = Number(amountEth);
  if (!Number.isFinite(num) || num <= 0 || num > 0.05) {
    throw new Error('Số lượng ETH test phải trong khoảng 0.00001 đến 0.05 ETH.');
  }
  const wei = BigInt(Math.round(num * 1e9)) * 1_000_000_000n;
  return { wei, hex: `0x${wei.toString(16)}` };
}

function encodeWithdraw(wei) {
  return `0x2e1a7d4d${wei.toString(16).padStart(64, '0')}`;
}

export default {
  id: 'ink-sepolia-farm',
  name: '🚜 Ink Sepolia ($INK) — Auto Farm On-chain (MetaMask)',
  category: 'Auto-Farm',
  capabilities: { wallet: 'evm', browserOnly: true, dryRun: 'wrap-unwrap', cloudFarm: true },
  description:
    'Tự động thêm/chuyển MetaMask sang Ink Sepolia (Free 0$ — kèo $INK đã xác nhận token), kiểm tra tx count & chạy Wrap/Unwrap WETH giữ active hằng ngày.',
  params: [
    { key: 'amountEth', label: 'Số lượng ETH test mỗi lệnh (vd: 0.00005)', type: 'number', default: 0.00005 },
    { key: 'doUnwrap', label: 'Tự động Unwrap trả ETH về ví ngay sau khi Wrap', type: 'boolean', default: true },
    { key: 'doSelfPing', label: 'Thêm 1 lệnh chuyển vi mô tự ping (đa dạng tx)', type: 'boolean', default: false },
  ],

  async run(ctx) {
    const { params, ethereum, rpc, log, ok, warn, sleep } = ctx;
    if (!ethereum) {
      throw new Error('Hãy mở web có extension MetaMask/Rabby và bấm "🦊 Kết nối MetaMask" trước.');
    }

    const accounts = await ethereum.request({ method: 'eth_requestAccounts' });
    const from = accounts?.[0];
    if (!from) throw new Error('Không lấy được địa chỉ ví MetaMask.');
    log(`Ví: ${from.slice(0, 8)}…${from.slice(-6)} | Mục tiêu: ${INK_SEPOLIA.name} (Chain ID ${INK_SEPOLIA.chainId} — $INK TGE Confirmed)`);

    // Tự chuyển hoặc thêm mạng Ink Sepolia vào MetaMask
    try {
      await ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: INK_SEPOLIA.chainIdHex }] });
    } catch (err) {
      if (err?.code === 4902 || /unrecognized chain|not been added/i.test(err?.message || '')) {
        log('Chưa có Ink Sepolia trong MetaMask — đang tự động thêm mạng...');
        await ethereum.request({
          method: 'wallet_addEthereumChain',
          params: [
            {
              chainId: INK_SEPOLIA.chainIdHex,
              chainName: INK_SEPOLIA.name,
              rpcUrls: [INK_SEPOLIA.rpcUrl],
              nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 },
              blockExplorerUrls: [INK_SEPOLIA.explorer],
            },
          ],
        });
      } else {
        throw err;
      }
    }
    ok(`Đã sẵn sàng trên ${INK_SEPOLIA.name}.`);

    const [balHex, txHex] = await Promise.all([
      ethereum.request({ method: 'eth_getBalance', params: [from, 'latest'] }),
      ethereum.request({ method: 'eth_getTransactionCount', params: [from, 'latest'] }),
    ]);
    const balStr = rpc.formatUnits(balHex, 18, 6);
    const txBefore = Number(BigInt(txHex || '0x0'));
    log(`Số dư hiện tại: ${balStr} ETH | Tổng tx Ink Sepolia trước khi farm: ${txBefore}`);

    const amountEth = Number(params.amountEth || 0.00005);
    if (Number(balStr) < amountEth + 0.0001) {
      warn(`Ví chưa đủ ETH Testnet trên Ink Sepolia! Hãy claim miễn phí tại: ${INK_SEPOLIA.faucet}`);
      return { summary: `Thiếu ETH test trên Ink Sepolia (${balStr} ETH)` };
    }

    const { wei, hex: valueHex } = toWei(amountEth);
    let sent = 0;

    // 1. Wrap ETH -> WETH
    log(`Bước 1: Mở MetaMask xác nhận Wrap ${amountEth} ETH → WETH (Ink Sepolia)...`);
    const tx1 = await ethereum.request({
      method: 'eth_sendTransaction',
      params: [{ from, to: INK_SEPOLIA.weth, value: valueHex, data: '0xd0e30db0' }],
    });
    sent++;
    ok(`✓ Wrap OK: ${INK_SEPOLIA.explorer}/tx/${tx1}`);

    // 2. Unwrap WETH -> ETH
    if (params.doUnwrap) {
      log('Nghỉ 3.5 giây chờ xác nhận khối...');
      await sleep(3500);
      log(`Bước 2: Mở MetaMask xác nhận Unwrap ${amountEth} WETH → ETH...`);
      const tx2 = await ethereum.request({
        method: 'eth_sendTransaction',
        params: [{ from, to: INK_SEPOLIA.weth, value: '0x0', data: encodeWithdraw(wei) }],
      });
      sent++;
      ok(`✓ Unwrap OK: ${INK_SEPOLIA.explorer}/tx/${tx2}`);
    }

    // 3. Tùy chọn tự ping vi mô 0.000001 ETH
    if (params.doSelfPing) {
      await sleep(2500);
      const pingWei = toWei(0.000001).hex;
      log('Bước 3: Mở MetaMask xác nhận gửi tự ping 0.000001 ETH giữ active day...');
      const tx3 = await ethereum.request({
        method: 'eth_sendTransaction',
        params: [{ from, to: from, value: pingWei }],
      });
      sent++;
      ok(`✓ Self-Ping OK: ${INK_SEPOLIA.explorer}/tx/${tx3}`);
    }

    return {
      summary: `Ink Sepolia ($INK): đã farm ${sent} giao dịch thật (tổng ~${txBefore + sent} tx)!`,
    };
  },
};
