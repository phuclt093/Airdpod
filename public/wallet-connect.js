// Kết nối ví MetaMask / Rabby / OKX / EIP-6963 + EIP-1193 — 0 dependency ngoài, không bao giờ chạm tới Private Key

const KNOWN_CHAINS = {
  1: 'Ethereum',
  10: 'Optimism',
  130: 'Unichain',
  4221: 'GenLayer Testnet',
  91342: 'GIWA Sepolia',
  5042002: 'Arc Testnet',
  1301: 'Unichain Sepolia',
  1868: 'Soneium',
  1946: 'Soneium Minato',
  2741: 'Abstract',
  8453: 'Base',
  11124: 'Abstract Sepolia',
  42161: 'Arbitrum',
  42793: 'Etherlink',
  57073: 'Ink Mainnet',
  84532: 'Base Sepolia',
  421614: 'Arbitrum Sepolia',
  763373: 'Ink Sepolia',
  11155111: 'Sepolia',
  11155420: 'OP Sepolia',
};

// Danh sách mạng Testnet (0$) & Mainnet L2 đã xác minh RPC sống — bấm 1 nút là tự thêm vào MetaMask (không cần Private Key)
export const CHAIN_PRESETS = [
  // ---- TESTNETS (FREE 0$) ----
  { key: 'arc_testnet', name: 'Arc Testnet', group: 'testnet', chainId: 5042002, symbol: 'USDC', rpcUrl: 'https://rpc.testnet.arc.io', explorerUrl: 'https://explorer.testnet.arc.io', aliases: ['arc testnet', 'arc (circle)', 'tn_arc_testnet', 'circle'] },
  { key: 'giwa_sepolia', name: 'GIWA Sepolia', group: 'testnet', chainId: 91342, symbol: 'ETH', rpcUrl: 'https://sepolia-rpc.giwa.io', explorerUrl: 'https://sepolia-explorer.giwa.io', aliases: ['giwa', 'giwa sepolia', 'tn_giwa_sepolia', 'upbit'] },
  { key: 'genlayer_testnet', name: 'GenLayer Testnet', group: 'testnet', chainId: 4221, symbol: 'GEN', rpcUrl: 'https://rpc.testnet-chain.genlayer.com', explorerUrl: 'https://scan.testnet-chain.genlayer.com', aliases: ['genlayer testnet', 'genlayer (season 2)', 'genlayer', 'tn_genlayer_testnet'] },
  { key: 'ink_sepolia', name: 'Ink Sepolia', group: 'testnet', chainId: 763373, symbol: 'ETH', rpcUrl: 'https://rpc-gel-sepolia.inkonchain.com', explorerUrl: 'https://explorer-sepolia.inkonchain.com', aliases: ['ink sepolia', 'tn_ink_sepolia'] },
  { key: 'base_sepolia', name: 'Base Sepolia', group: 'testnet', chainId: 84532, symbol: 'ETH', rpcUrl: 'https://sepolia.base.org', explorerUrl: 'https://sepolia.basescan.org', aliases: ['base sepolia', 'tn_base_sepolia'] },
  { key: 'unichain_sepolia', name: 'Unichain Sepolia', group: 'testnet', chainId: 1301, symbol: 'ETH', rpcUrl: 'https://sepolia.unichain.org', explorerUrl: 'https://sepolia.uniscan.xyz', aliases: ['unichain sepolia', 'tn_unichain_sepolia'] },
  { key: 'soneium_minato', name: 'Soneium Minato', group: 'testnet', chainId: 1946, symbol: 'ETH', rpcUrl: 'https://rpc.minato.soneium.org', explorerUrl: 'https://soneium-minato.blockscout.com', aliases: ['soneium minato', 'soneium testnet'] },
  { key: 'op_sepolia', name: 'OP Sepolia', group: 'testnet', chainId: 11155420, symbol: 'ETH', rpcUrl: 'https://sepolia.optimism.io', explorerUrl: 'https://sepolia-optimism.etherscan.io', aliases: ['op sepolia', 'optimism sepolia', 'tn_op_sepolia'] },
  { key: 'arb_sepolia', name: 'Arbitrum Sepolia', group: 'testnet', chainId: 421614, symbol: 'ETH', rpcUrl: 'https://sepolia-rollup.arbitrum.io/rpc', explorerUrl: 'https://sepolia.arbiscan.io', aliases: ['arbitrum sepolia', 'arb sepolia', 'tn_arb_sepolia'] },
  { key: 'eth_sepolia', name: 'Ethereum Sepolia', group: 'testnet', chainId: 11155111, symbol: 'ETH', rpcUrl: 'https://ethereum-sepolia-rpc.publicnode.com', explorerUrl: 'https://sepolia.etherscan.io', aliases: ['ethereum sepolia', 'sepolia', 'tn_eth_sepolia'] },
  // ---- MAINNETS L2 ----
  { key: 'ink', name: 'Ink Mainnet', group: 'mainnet', chainId: 57073, symbol: 'ETH', rpcUrl: 'https://rpc-gel.inkonchain.com', explorerUrl: 'https://explorer.inkonchain.com', aliases: ['ink', 'tydro'] },
  { key: 'base', name: 'Base Mainnet', group: 'mainnet', chainId: 8453, symbol: 'ETH', rpcUrl: 'https://mainnet.base.org', explorerUrl: 'https://basescan.org', aliases: ['base'] },
  { key: 'soneium', name: 'Soneium Mainnet', group: 'mainnet', chainId: 1868, symbol: 'ETH', rpcUrl: 'https://rpc.soneium.org', explorerUrl: 'https://soneium.blockscout.com', aliases: ['soneium'] },
  // Abstract đóng cửa 15/12/2026 — chỉ giữ để rút tiền ra trước hạn
  { key: 'abstract', name: 'Abstract (đóng 15/12 – rút tiền)', group: 'mainnet', chainId: 2741, symbol: 'ETH', rpcUrl: 'https://api.mainnet.abs.xyz', explorerUrl: 'https://abscan.org', aliases: ['abstract'] },
  { key: 'unichain', name: 'Unichain Mainnet', group: 'mainnet', chainId: 130, symbol: 'ETH', rpcUrl: 'https://mainnet.unichain.org', explorerUrl: 'https://uniscan.xyz', aliases: ['unichain'] },
  { key: 'etherlink', name: 'Etherlink Mainnet', group: 'mainnet', chainId: 42793, symbol: 'XTZ', rpcUrl: 'https://node.mainnet.etherlink.com', explorerUrl: 'https://explorer.etherlink.com', aliases: ['etherlink'] },
];

export function findChainPreset(text = '', preferTestnet = false) {
  const hay = String(text || '').toLowerCase();
  if (!hay) return null;
  const ordered = preferTestnet
    ? [...CHAIN_PRESETS.filter((c) => c.group === 'testnet'), ...CHAIN_PRESETS.filter((c) => c.group === 'mainnet')]
    : CHAIN_PRESETS;
  // Khớp chính xác alias dài nhất trước (vd "ink sepolia" trước "ink")
  const sorted = [...ordered].sort((a, b) => {
    const maxLen = (x) => Math.max(...x.aliases.map((s) => s.length));
    return maxLen(b) - maxLen(a);
  });
  for (const preset of sorted) {
    if (preset.aliases.some((a) => hay.includes(a))) {
      return preset;
    }
  }
  return null;
}

const discoveredWallets = new Map(); // rdns/key -> { info, provider }
let eip6963Started = false;
let activeProvider = null;

function startEip6963Discovery(onFound) {
  if (typeof window === 'undefined') return;
  if (!eip6963Started) {
    eip6963Started = true;
    window.addEventListener('eip6963:announceProvider', (event) => {
      const detail = event?.detail;
      if (!detail?.provider) return;
      const key = detail.info?.rdns || detail.info?.uuid || detail.info?.name || `wallet_${discoveredWallets.size}`;
      discoveredWallets.set(key, {
        key,
        name: detail.info?.name || 'EVM Wallet',
        rdns: detail.info?.rdns || '',
        icon: detail.info?.icon || '',
        provider: detail.provider,
      });
      onFound?.();
    });
  }
  try {
    window.dispatchEvent(new Event('eip6963:requestProvider'));
  } catch {
    // ignore
  }
}

export function listDetectedWallets() {
  const list = [...discoveredWallets.values()];
  if (typeof window !== 'undefined' && window.ethereum) {
    const rawList = Array.isArray(window.ethereum.providers) && window.ethereum.providers.length
      ? window.ethereum.providers
      : [window.ethereum];
    for (const p of rawList) {
      if (!p) continue;
      if (list.some((w) => w.provider === p)) continue;
      const name = p.isRabby
        ? 'Rabby Wallet'
        : p.isMetaMask
          ? 'MetaMask'
          : p.isOkxWallet || p.isOKExWallet
            ? 'OKX Wallet'
            : p.isCoinbaseWallet
              ? 'Coinbase Wallet'
              : p.isPhantom
                ? 'Phantom (EVM)'
                : 'Browser EVM Wallet';
      list.push({
        key: `legacy_${name.toLowerCase().replace(/\s+/g, '_')}`,
        name,
        rdns: '',
        icon: '',
        provider: p,
      });
    }
  }
  // Ưu tiên MetaMask / Rabby lên đầu
  list.sort((a, b) => {
    const score = (w) => (/metamask/i.test(w.name) ? 0 : /rabby/i.test(w.name) ? 1 : 2);
    return score(a) - score(b);
  });
  return list;
}

export function getEthereumProvider(preferredKey = '') {
  const all = listDetectedWallets();
  if (preferredKey) {
    const found = all.find((w) => w.key === preferredKey);
    if (found) return found.provider;
  }
  if (activeProvider) return activeProvider;
  if (all.length) return all[0].provider;
  return typeof window !== 'undefined' ? window.ethereum || null : null;
}

export function formatShortAddress(addr) {
  if (!addr || addr.length < 12) return addr || '';
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

export function chainNameFromId(chainId) {
  const num = typeof chainId === 'string' ? parseInt(chainId, 16) : Number(chainId || 0);
  if (!num) return '';
  return KNOWN_CHAINS[num] || `Chain #${num}`;
}

export function toHexChainId(chainId) {
  const num = Number(chainId);
  if (!Number.isInteger(num) || num <= 0) throw new Error('Chain ID không hợp lệ.');
  return `0x${num.toString(16)}`;
}

export async function switchOrAddNetwork(network) {
  const eth = getEthereumProvider();
  if (!eth) throw new Error('Chưa phát hiện ví MetaMask/Rabby trên trình duyệt này.');
  if (!network?.chainId) throw new Error(`Mạng "${network?.name || ''}" chưa có Chain ID.`);

  const chainIdHex = toHexChainId(network.chainId);
  try {
    await eth.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: chainIdHex }],
    });
    return { action: 'switched', chainId: network.chainId };
  } catch (err) {
    if (err?.code === 4902 || /unrecognized chain|not been added/i.test(err?.message || '')) {
      const addParams = {
        chainId: chainIdHex,
        chainName: network.name,
        rpcUrls: [network.rpcUrl],
        nativeCurrency: {
          name: network.symbol || 'ETH',
          symbol: network.symbol || 'ETH',
          decimals: 18,
        },
      };
      if (network.explorerUrl) {
        addParams.blockExplorerUrls = [network.explorerUrl];
      }
      await eth.request({
        method: 'wallet_addEthereumChain',
        params: [addParams],
      });
      return { action: 'added', chainId: network.chainId };
    }
    throw err;
  }
}

export function createWalletConnector({ onChange }) {
  let address = '';
  let chainId = 0;
  let walletName = '';
  const boundProviders = new WeakSet();

  const emit = () => {
    const wallets = listDetectedWallets();
    onChange?.({
      available: wallets.length > 0,
      wallets: wallets.map((w) => ({ key: w.key, name: w.name })),
      walletName,
      connected: Boolean(address),
      address,
      chainId,
      chainName: chainNameFromId(chainId),
    });
  };

  function bindProviderEvents(eth) {
    if (!eth || typeof eth.on !== 'function' || boundProviders.has(eth)) return;
    boundProviders.add(eth);
    eth.on('accountsChanged', (accs) => {
      if (activeProvider && eth !== activeProvider) return;
      address = Array.isArray(accs) && accs[0] ? accs[0] : '';
      emit();
    });
    eth.on('chainChanged', (hexId) => {
      if (activeProvider && eth !== activeProvider) return;
      chainId = hexId ? parseInt(hexId, 16) : 0;
      emit();
    });
  }

  async function initSilent() {
    startEip6963Discovery(() => emit());
    const eth = getEthereumProvider();
    if (!eth) {
      emit();
      // Thử lại sau 600ms phòng extension inject chậm
      setTimeout(() => {
        startEip6963Discovery(() => emit());
        emit();
      }, 600);
      return;
    }
    bindProviderEvents(eth);
    try {
      const [accs, hexId] = await Promise.all([
        eth.request({ method: 'eth_accounts' }),
        eth.request({ method: 'eth_chainId' }),
      ]);
      if (Array.isArray(accs) && accs[0]) {
        activeProvider = eth;
        address = accs[0];
        chainId = hexId ? parseInt(hexId, 16) : 0;
        const found = listDetectedWallets().find((w) => w.provider === eth);
        walletName = found?.name || 'MetaMask';
      }
    } catch {
      // ignore silent check errors
    }
    emit();
  }

  async function connect(preferredKey = '') {
    startEip6963Discovery(() => emit());
    const wallets = listDetectedWallets();
    const chosen = preferredKey
      ? wallets.find((w) => w.key === preferredKey) || wallets[0]
      : wallets[0];
    const eth = chosen?.provider || getEthereumProvider();
    if (!eth) {
      throw new Error('Không tìm thấy extension MetaMask/Rabby. Hãy kiểm tra đã cài & bật extension rồi tải lại trang.');
    }
    activeProvider = eth;
    walletName = chosen?.name || 'MetaMask';
    bindProviderEvents(eth);
    try {
      const accs = await eth.request({ method: 'eth_requestAccounts' });
      const hexId = await eth.request({ method: 'eth_chainId' });
      address = Array.isArray(accs) && accs[0] ? accs[0] : '';
      chainId = hexId ? parseInt(hexId, 16) : 0;
      emit();
      return { address, chainId, walletName };
    } catch (err) {
      if (err?.code === -32002) {
        throw new Error('MetaMask đang có popup chờ xác nhận — hãy bấm icon con cáo 🦊 ở góc trên trình duyệt để mở khóa/xác nhận!');
      }
      if (err?.code === 4001) {
        throw new Error('Bạn đã bấm Hủy kết nối trên MetaMask.');
      }
      throw err;
    }
  }

  function disconnectLocal() {
    address = '';
    walletName = '';
    activeProvider = null;
    emit();
  }

  return {
    initSilent,
    connect,
    disconnectLocal,
    getState: () => ({
      available: listDetectedWallets().length > 0,
      wallets: listDetectedWallets().map((w) => ({ key: w.key, name: w.name })),
      walletName,
      connected: Boolean(address),
      address,
      chainId,
      chainName: chainNameFromId(chainId),
    }),
  };
}
