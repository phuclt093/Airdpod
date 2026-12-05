// Kết nối ví MetaMask / Rabby (chuẩn EIP-1193 window.ethereum) — 0 dependency ngoài, không bao giờ chạm tới Private Key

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

export function getEthereumProvider() {
  if (typeof window === 'undefined') return null;
  const eth = window.ethereum;
  if (!eth) return null;
  // Nếu cài nhiều ví cùng lúc (vd MetaMask + Coinbase), ưu tiên MetaMask nếu có
  if (Array.isArray(eth.providers) && eth.providers.length) {
    return eth.providers.find((p) => p.isMetaMask) || eth.providers[0];
  }
  return eth;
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
    // 4902 = mạng chưa tồn tại trong ví → gọi wallet_addEthereumChain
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
  let bound = false;

  const emit = () => {
    onChange?.({
      available: Boolean(getEthereumProvider()),
      connected: Boolean(address),
      address,
      chainId,
      chainName: chainNameFromId(chainId),
    });
  };

  function bindProviderEvents() {
    if (bound) return;
    const eth = getEthereumProvider();
    if (!eth || typeof eth.on !== 'function') return;
    bound = true;
    eth.on('accountsChanged', (accs) => {
      address = Array.isArray(accs) && accs[0] ? accs[0] : '';
      emit();
    });
    eth.on('chainChanged', (hexId) => {
      chainId = hexId ? parseInt(hexId, 16) : 0;
      emit();
    });
  }

  async function initSilent() {
    const eth = getEthereumProvider();
    bindProviderEvents();
    if (!eth) {
      emit();
      return;
    }
    try {
      const [accs, hexId] = await Promise.all([
        eth.request({ method: 'eth_accounts' }),
        eth.request({ method: 'eth_chainId' }),
      ]);
      address = Array.isArray(accs) && accs[0] ? accs[0] : '';
      chainId = hexId ? parseInt(hexId, 16) : 0;
    } catch {
      // ignore silent check errors
    }
    emit();
  }

  async function connect() {
    const eth = getEthereumProvider();
    if (!eth) {
      throw new Error('Không tìm thấy extension MetaMask/Rabby. Hãy cài MetaMask trên trình duyệt trước.');
    }
    bindProviderEvents();
    const accs = await eth.request({ method: 'eth_requestAccounts' });
    const hexId = await eth.request({ method: 'eth_chainId' });
    address = Array.isArray(accs) && accs[0] ? accs[0] : '';
    chainId = hexId ? parseInt(hexId, 16) : 0;
    emit();
    return { address, chainId };
  }

  function disconnectLocal() {
    address = '';
    emit();
  }

  return {
    initSilent,
    connect,
    disconnectLocal,
    getState: () => ({
      available: Boolean(getEthereumProvider()),
      connected: Boolean(address),
      address,
      chainId,
      chainName: chainNameFromId(chainId),
    }),
  };
}
