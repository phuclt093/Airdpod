// Tool 1-Bấm cài sẵn hàng loạt mạng Testnet (0$) & Mainnet L2 vào MetaMask — 0 Private Key, 0 nhập RPC tay!

const PRESETS = [
  // Testnets (0$)
  { key: 'arc_testnet', group: 'testnet', name: 'Arc Testnet', chainId: 5042002, symbol: 'USDC', rpcUrl: 'https://rpc.testnet.arc.io', explorerUrl: 'https://explorer.testnet.arc.io' },
  { key: 'giwa_sepolia', group: 'testnet', name: 'GIWA Sepolia', chainId: 91342, symbol: 'ETH', rpcUrl: 'https://sepolia-rpc.giwa.io', explorerUrl: 'https://sepolia-explorer.giwa.io' },
  { key: 'ink_sepolia', group: 'testnet', name: 'Ink Sepolia Testnet', chainId: 763373, symbol: 'ETH', rpcUrl: 'https://rpc-gel-sepolia.inkonchain.com', explorerUrl: 'https://explorer-sepolia.inkonchain.com' },
  { key: 'base_sepolia', group: 'testnet', name: 'Base Sepolia Testnet', chainId: 84532, symbol: 'ETH', rpcUrl: 'https://sepolia.base.org', explorerUrl: 'https://sepolia.basescan.org' },
  { key: 'unichain_sepolia', group: 'testnet', name: 'Unichain Sepolia Testnet', chainId: 1301, symbol: 'ETH', rpcUrl: 'https://sepolia.unichain.org', explorerUrl: 'https://sepolia.uniscan.xyz' },
  { key: 'soneium_minato', group: 'testnet', name: 'Soneium Minato Testnet', chainId: 1946, symbol: 'ETH', rpcUrl: 'https://rpc.minato.soneium.org', explorerUrl: 'https://soneium-minato.blockscout.com' },
  { key: 'op_sepolia', group: 'testnet', name: 'OP Sepolia Testnet', chainId: 11155420, symbol: 'ETH', rpcUrl: 'https://sepolia.optimism.io', explorerUrl: 'https://sepolia-optimism.etherscan.io' },
  { key: 'arb_sepolia', group: 'testnet', name: 'Arbitrum Sepolia Testnet', chainId: 421614, symbol: 'ETH', rpcUrl: 'https://sepolia-rollup.arbitrum.io/rpc', explorerUrl: 'https://sepolia.arbiscan.io' },
  { key: 'eth_sepolia', group: 'testnet', name: 'Ethereum Sepolia Testnet', chainId: 11155111, symbol: 'ETH', rpcUrl: 'https://ethereum-sepolia-rpc.publicnode.com', explorerUrl: 'https://sepolia.etherscan.io' },
  // Mainnets L2
  { key: 'ink', group: 'mainnet', name: 'Ink Mainnet', chainId: 57073, symbol: 'ETH', rpcUrl: 'https://rpc-gel.inkonchain.com', explorerUrl: 'https://explorer.inkonchain.com' },
  { key: 'base', group: 'mainnet', name: 'Base Mainnet', chainId: 8453, symbol: 'ETH', rpcUrl: 'https://mainnet.base.org', explorerUrl: 'https://basescan.org' },
  { key: 'soneium', group: 'mainnet', name: 'Soneium Mainnet', chainId: 1868, symbol: 'ETH', rpcUrl: 'https://rpc.soneium.org', explorerUrl: 'https://soneium.blockscout.com' },
  { key: 'abstract', group: 'mainnet', name: 'Abstract (đóng 15/12/2026 – chỉ để rút tiền)', chainId: 2741, symbol: 'ETH', rpcUrl: 'https://api.mainnet.abs.xyz', explorerUrl: 'https://abscan.org' },
  { key: 'unichain', group: 'mainnet', name: 'Unichain Mainnet', chainId: 130, symbol: 'ETH', rpcUrl: 'https://mainnet.unichain.org', explorerUrl: 'https://uniscan.xyz' },
  { key: 'etherlink', group: 'mainnet', name: 'Etherlink Mainnet', chainId: 42793, symbol: 'XTZ', rpcUrl: 'https://node.mainnet.etherlink.com', explorerUrl: 'https://explorer.etherlink.com' },
];

export default {
  id: 'metamask-network-setup',
  name: '🦊 Cài nhanh mạng Testnet / Mainnet vào MetaMask',
  category: 'MetaMask',
  capabilities: { wallet: 'evm', browserOnly: true },
  description:
    'Tự động thêm sẵn các mạng Testnet (0$) hoặc Mainnet L2 (Arc, GIWA, Ink, Base, Soneium, Unichain…) vào MetaMask chỉ bằng 1 bấm — không cần nhập RPC hay Private Key!',
  params: [
    {
      key: 'pack',
      label: 'Gói mạng (testnets | mainnets | all | hoặc tên lẻ như ink_sepolia, soneium, abstract)',
      type: 'text',
      default: 'testnets',
    },
  ],

  async run(ctx) {
    const { params, ethereum, log, ok, warn, signal } = ctx;
    if (!ethereum) {
      throw new Error('Tool này chạy trên trình duyệt có MetaMask/Rabby. Hãy mở web và kết nối MetaMask trước.');
    }

    const pack = String(params.pack || 'testnets').trim().toLowerCase();
    let targets = [];
    if (pack === 'testnets' || pack === 'testnet') {
      targets = PRESETS.filter((p) => p.group === 'testnet');
    } else if (pack === 'mainnets' || pack === 'mainnet') {
      targets = PRESETS.filter((p) => p.group === 'mainnet');
    } else if (pack === 'all') {
      targets = PRESETS;
    } else {
      const keys = pack.split(',').map((s) => s.trim()).filter(Boolean);
      targets = PRESETS.filter((p) => keys.includes(p.key) || keys.some((k) => p.name.toLowerCase().includes(k)));
    }

    if (!targets.length) {
      throw new Error(`Không khớp gói "${pack}". Dùng: testnets, mainnets, all hoặc ${PRESETS.map((p) => p.key).join(', ')}`);
    }

    await ethereum.request({ method: 'eth_requestAccounts' });
    log(`Chuẩn bị thêm/kiểm tra ${targets.length} mạng vào MetaMask (chỉ cần bấm Approve trên popup MetaMask)...`);

    let addedOrReady = 0;
    for (const net of targets) {
      if (signal.aborted) throw new Error('Đã dừng bởi người dùng');
      const chainIdHex = `0x${net.chainId.toString(16)}`;
      try {
        await ethereum.request({
          method: 'wallet_switchEthereumChain',
          params: [{ chainId: chainIdHex }],
        });
        addedOrReady++;
        ok(`✓ ${net.name} (ID ${net.chainId}) — Đã có sẵn trong MetaMask.`);
      } catch (err) {
        if (err?.code === 4902 || /unrecognized chain|not been added/i.test(err?.message || '')) {
          try {
            await ethereum.request({
              method: 'wallet_addEthereumChain',
              params: [
                {
                  chainId: chainIdHex,
                  chainName: net.name,
                  rpcUrls: [net.rpcUrl],
                  nativeCurrency: { name: net.symbol, symbol: net.symbol, decimals: 18 },
                  blockExplorerUrls: [net.explorerUrl],
                },
              ],
            });
            addedOrReady++;
            ok(`✓ Đã thêm mới ${net.name} (ID ${net.chainId}) vào MetaMask!`);
          } catch (addErr) {
            warn(`✗ Bỏ qua ${net.name}: ${addErr?.message || addErr}`);
          }
        } else if (err?.code === 4001) {
          warn(`✗ Bạn đã bấm bỏ qua mạng ${net.name}.`);
        } else {
          warn(`✗ Lỗi ${net.name}: ${err?.message || err}`);
        }
      }
    }

    return {
      summary: `Hoàn tất ${addedOrReady}/${targets.length} mạng trên MetaMask!`,
    };
  },
};
