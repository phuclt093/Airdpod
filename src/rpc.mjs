// Read-only JSON-RPC helpers cho EVM & Solana (không cần private key, 0 dependency ngoài)

export function isValidEvmAddress(addr) {
  return typeof addr === 'string' && /^0x[a-fA-F0-9]{40}$/.test(addr.trim());
}

export function isValidSolanaAddress(addr) {
  return typeof addr === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(addr.trim());
}

export function formatUnits(hexOrBigInt, decimals = 18, precision = 5) {
  const value = typeof hexOrBigInt === 'bigint' ? hexOrBigInt : BigInt(hexOrBigInt || '0x0');
  const base = 10n ** BigInt(decimals);
  const whole = value / base;
  const frac = value % base;
  if (frac === 0n) return whole.toString();
  const fracStr = frac.toString().padStart(decimals, '0').slice(0, precision).replace(/0+$/, '');
  return fracStr ? `${whole.toString()}.${fracStr}` : whole.toString();
}

export async function jsonRpcCall(rpcUrl, method, params = [], timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    if (data.error) {
      throw new Error(data.error.message || `RPC error ${data.error.code}`);
    }
    return data.result;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchEvmWalletStats(address, network) {
  if (!isValidEvmAddress(address)) {
    return {
      networkId: network.id,
      networkName: network.name,
      symbol: network.symbol || 'ETH',
      ok: false,
      error: 'Địa chỉ EVM không hợp lệ',
      checkedAt: new Date().toISOString(),
    };
  }
  const started = Date.now();
  try {
    const [balHex, txHex] = await Promise.all([
      jsonRpcCall(network.rpcUrl, 'eth_getBalance', [address, 'latest']),
      jsonRpcCall(network.rpcUrl, 'eth_getTransactionCount', [address, 'latest']),
    ]);
    return {
      networkId: network.id,
      networkName: network.name,
      symbol: network.symbol || 'ETH',
      ok: true,
      balance: formatUnits(balHex, 18, 5),
      txCount: Number(BigInt(txHex || '0x0')),
      latencyMs: Date.now() - started,
      explorerAddressUrl: network.explorerUrl
        ? `${network.explorerUrl.replace(/\/+$/, '')}/address/${address}`
        : '',
      checkedAt: new Date().toISOString(),
    };
  } catch (err) {
    return {
      networkId: network.id,
      networkName: network.name,
      symbol: network.symbol || 'ETH',
      ok: false,
      error: err?.name === 'AbortError' ? 'Timeout RPC' : (err?.message || 'Lỗi RPC'),
      latencyMs: Date.now() - started,
      checkedAt: new Date().toISOString(),
    };
  }
}

export async function fetchSolanaWalletStats(address, network) {
  if (!isValidSolanaAddress(address)) {
    return {
      networkId: network.id,
      networkName: network.name,
      symbol: network.symbol || 'SOL',
      ok: false,
      error: 'Địa chỉ Solana không hợp lệ',
      checkedAt: new Date().toISOString(),
    };
  }
  const started = Date.now();
  try {
    const [balRes, sigs] = await Promise.all([
      jsonRpcCall(network.rpcUrl, 'getBalance', [address]),
      jsonRpcCall(network.rpcUrl, 'getSignaturesForAddress', [address, { limit: 100 }]),
    ]);
    const lamports = BigInt(balRes?.value ?? 0);
    return {
      networkId: network.id,
      networkName: network.name,
      symbol: network.symbol || 'SOL',
      ok: true,
      balance: formatUnits(lamports, 9, 4),
      txCount: Array.isArray(sigs) ? sigs.length : 0,
      txCountNote: Array.isArray(sigs) && sigs.length >= 100 ? '100+' : '',
      latencyMs: Date.now() - started,
      explorerAddressUrl: `https://explorer.solana.com/address/${address}${network.rpcUrl.includes('devnet') ? '?cluster=devnet' : ''}`,
      checkedAt: new Date().toISOString(),
    };
  } catch (err) {
    return {
      networkId: network.id,
      networkName: network.name,
      symbol: network.symbol || 'SOL',
      ok: false,
      error: err?.name === 'AbortError' ? 'Timeout RPC' : (err?.message || 'Lỗi RPC'),
      latencyMs: Date.now() - started,
      checkedAt: new Date().toISOString(),
    };
  }
}

export async function scanWalletAcrossNetworks(wallet, networks) {
  const matching = networks.filter((n) => n.enabled !== false && n.kind === wallet.kind);
  const results = await Promise.all(
    matching.map((net) =>
      wallet.kind === 'solana'
        ? fetchSolanaWalletStats(wallet.address, net)
        : fetchEvmWalletStats(wallet.address, net),
    ),
  );
  const map = {};
  for (const r of results) {
    map[r.networkId] = r;
  }
  return map;
}
