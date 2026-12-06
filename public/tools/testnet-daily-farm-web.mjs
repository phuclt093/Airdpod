// Tool Farm 1-Bấm ngay trên Web (GitHub Pages) bằng MetaMask — 0 Private Key, chỉ chạy trên TESTNET 0$!
// Gọi trực tiếp Smart Contract WETH9: deposit() [0xd0e30db0] và withdraw(uint256) [0x2e1a7d4d].

const TESTNETS = {
  ink_sepolia: {
    name: 'Ink Sepolia Testnet',
    chainId: 763373,
    rpcUrl: 'https://rpc-gel-sepolia.inkonchain.com',
    weth: '0x4200000000000000000000000000000000000006',
    explorer: 'https://explorer-sepolia.inkonchain.com',
    faucet: 'https://inkonchain.com/faucet',
  },
  base_sepolia: {
    name: 'Base Sepolia Testnet',
    chainId: 84532,
    rpcUrl: 'https://sepolia.base.org',
    weth: '0x4200000000000000000000000000000000000006',
    explorer: 'https://sepolia.basescan.org',
    faucet: 'https://www.alchemy.com/faucets/base-sepolia',
  },
  unichain_sepolia: {
    name: 'Unichain Sepolia Testnet',
    chainId: 1301,
    rpcUrl: 'https://sepolia.unichain.org',
    weth: '0x4200000000000000000000000000000000000006',
    explorer: 'https://sepolia.uniscan.xyz',
    faucet: 'https://console.optimism.io/faucet',
  },
  op_sepolia: {
    name: 'OP Sepolia Testnet',
    chainId: 11155420,
    rpcUrl: 'https://sepolia.optimism.io',
    weth: '0x4200000000000000000000000000000000000006',
    explorer: 'https://sepolia-optimism.etherscan.io',
    faucet: 'https://console.optimism.io/faucet',
  },
  arb_sepolia: {
    name: 'Arbitrum Sepolia Testnet',
    chainId: 421614,
    rpcUrl: 'https://sepolia-rollup.arbitrum.io/rpc',
    weth: '0x980B62Da83eFf3D4576C647993b0c1D7faf17c73',
    explorer: 'https://sepolia.arbiscan.io',
    faucet: 'https://www.alchemy.com/faucets/arbitrum-sepolia',
  },
  eth_sepolia: {
    name: 'Ethereum Sepolia Testnet',
    chainId: 11155111,
    rpcUrl: 'https://ethereum-sepolia-rpc.publicnode.com',
    weth: '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14',
    explorer: 'https://sepolia.etherscan.io',
    faucet: 'https://cloud.google.com/application/web3/faucet/ethereum/sepolia',
  },
};

function ethToWeiHex(amountEth) {
  const num = Number(amountEth);
  if (!Number.isFinite(num) || num <= 0 || num > 0.05) {
    throw new Error('Số lượng ETH test phải trong khoảng 0.00001 đến 0.05 ETH.');
  }
  const wei = BigInt(Math.round(num * 1e9)) * 1_000_000_000n;
  return { wei, hex: `0x${wei.toString(16)}` };
}

function encodeWithdraw(wei) {
  // withdraw(uint256) selector = 0x2e1a7d4d + 32-byte big-endian uint256
  return `0x2e1a7d4d${wei.toString(16).padStart(64, '0')}`;
}

export default {
  id: 'testnet-daily-farm-web',
  name: '🚜 Farm Testnet 1-Bấm (Qua MetaMask)',
  category: 'Auto-Farm',
  capabilities: { wallet: 'evm', browserOnly: true, dryRun: 'wrap-unwrap' },
  description:
    'Tự động chuyển mạng Testnet trên MetaMask và thực hiện 2 giao dịch on-chain thật (Wrap ETH → WETH + Unwrap WETH → ETH) để tăng tx count & active days (Free 0$).',
  params: [
    {
      key: 'networkKey',
      label: 'Mạng Testnet (ink_sepolia | base_sepolia | unichain_sepolia | op_sepolia | arb_sepolia | eth_sepolia)',
      type: 'text',
      default: 'ink_sepolia',
    },
    {
      key: 'amountEth',
      label: 'Số lượng ETH test mỗi lệnh (vd: 0.00005)',
      type: 'number',
      default: 0.00005,
    },
    {
      key: 'doUnwrap',
      label: 'Tự động Unwrap trả lại ETH về ví ngay sau khi Wrap',
      type: 'boolean',
      default: true,
    },
  ],

  async run(ctx) {
    const { params, ethereum, rpc, log, ok, warn, sleep } = ctx;
    if (!ethereum) {
      throw new Error('Tool này cần ví MetaMask/Rabby trên trình duyệt! Hãy mở web và bấm "🦊 Kết nối MetaMask".');
    }

    const key = String(params.networkKey || 'ink_sepolia').trim().toLowerCase();
    const net = TESTNETS[key];
    if (!net) {
      throw new Error(`Mạng "${key}" không hợp lệ. Dùng 1 trong: ${Object.keys(TESTNETS).join(', ')}`);
    }

    // 1. Lấy tài khoản MetaMask
    const accounts = await ethereum.request({ method: 'eth_requestAccounts' });
    const from = accounts?.[0];
    if (!from) throw new Error('Không lấy được địa chỉ ví MetaMask.');
    log(`Ví MetaMask: ${from.slice(0, 8)}…${from.slice(-6)} | Đích: ${net.name} (Chain ID ${net.chainId})`);

    // 2. Chuyển hoặc thêm mạng Testnet vào MetaMask
    const chainIdHex = `0x${net.chainId.toString(16)}`;
    try {
      await ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: chainIdHex }] });
    } catch (err) {
      if (err?.code === 4902 || /unrecognized chain|not been added/i.test(err?.message || '')) {
        log(`Đang thêm mạng ${net.name} vào MetaMask...`);
        await ethereum.request({
          method: 'wallet_addEthereumChain',
          params: [
            {
              chainId: chainIdHex,
              chainName: net.name,
              rpcUrls: [net.rpcUrl],
              nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 },
              blockExplorerUrls: [net.explorer],
            },
          ],
        });
      } else {
        throw err;
      }
    }
    ok(`Đã chuyển MetaMask sang ${net.name}.`);

    // 3. Kiểm tra số dư gas testnet
    const balHex = await ethereum.request({ method: 'eth_getBalance', params: [from, 'latest'] });
    const balStr = rpc.formatUnits(balHex, 18, 6);
    log(`Số dư hiện tại trên ${net.name}: ${balStr} ETH`);
    if (Number(balStr) < Number(params.amountEth || 0.00005) + 0.0001) {
      warn(`Số dư ETH Testnet chưa đủ gas! Hãy lấy token test miễn phí tại Faucet: ${net.faucet}`);
      return { summary: `Thiếu ETH test trên ${net.name} (${balStr} ETH)` };
    }

    const { wei, hex: valueHex } = ethToWeiHex(params.amountEth || 0.00005);

    // 4. Gửi lệnh Wrap ETH -> WETH (deposit())
    log(`1/${params.doUnwrap ? 2 : 1} Đang mở popup MetaMask xác nhận Wrap ${params.amountEth} ETH → WETH...`);
    const tx1 = await ethereum.request({
      method: 'eth_sendTransaction',
      params: [
        {
          from,
          to: net.weth,
          value: valueHex,
          data: '0xd0e30db0',
        },
      ],
    });
    ok(`✓ Wrap thành công! Tx: ${net.explorer}/tx/${tx1}`);

    let txCount = 1;
    if (params.doUnwrap) {
      log('Chờ 4 giây để giao dịch Wrap được xác nhận trên mạng...');
      await sleep(4000);
      log(`2/2 Đang mở popup MetaMask xác nhận Unwrap ${params.amountEth} WETH → ETH...`);
      const tx2 = await ethereum.request({
        method: 'eth_sendTransaction',
        params: [
          {
            from,
            to: net.weth,
            value: '0x0',
            data: encodeWithdraw(wei),
          },
        ],
      });
      txCount = 2;
      ok(`✓ Unwrap thành công! Tx: ${net.explorer}/tx/${tx2}`);
    }

    return {
      summary: `Đã farm ${txCount} giao dịch thật trên ${net.name}!`,
    };
  },
};
