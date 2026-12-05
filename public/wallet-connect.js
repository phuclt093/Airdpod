// Kết nối ví MetaMask / Rabby / OKX / EIP-6963 + EIP-1193 — 0 dependency ngoài, không bao giờ chạm tới Private Key

const KNOWN_CHAINS = {
  1: 'Ethereum',
  10: 'Optimism',
  8453: 'Base',
  42161: 'Arbitrum',
  57073: 'Ink Mainnet',
  11155111: 'Sepolia',
  84532: 'Base Sepolia',
  421614: 'Arbitrum Sepolia',
  11155420: 'OP Sepolia',
  763373: 'Ink Sepolia',
};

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
