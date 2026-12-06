// Trình chạy Tool Plugin ngay trên trình duyệt (GitHub Pages) — tương thích cùng giao diện ctx của Node Tool Runner

const activeWebRuns = new Map();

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

async function jsonRpcCall(rpcUrl, method, params = [], timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data.error) throw new Error(data.error.message || `RPC error ${data.error.code}`);
    return data.result;
  } finally {
    clearTimeout(timer);
  }
}

export const browserRpc = {
  isValidEvmAddress,
  isValidSolanaAddress,
  formatUnits,
  jsonRpcCall,
  async fetchEvmWalletStats(address, network) {
    if (!isValidEvmAddress(address)) {
      return { networkId: network.id, networkName: network.name, symbol: network.symbol || 'ETH', ok: false, error: 'Địa chỉ EVM không hợp lệ' };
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
        explorerAddressUrl: network.explorerUrl ? `${network.explorerUrl.replace(/\/+$/, '')}/address/${address}` : '',
        checkedAt: new Date().toISOString(),
      };
    } catch (err) {
      return {
        networkId: network.id,
        networkName: network.name,
        symbol: network.symbol || 'ETH',
        ok: false,
        error: err?.name === 'AbortError' ? 'Timeout RPC' : (err?.message || 'CORS / Lỗi RPC'),
        latencyMs: Date.now() - started,
      };
    }
  },
  async fetchSolanaWalletStats(address, network) {
    if (!isValidSolanaAddress(address)) {
      return { networkId: network.id, networkName: network.name, symbol: network.symbol || 'SOL', ok: false, error: 'Địa chỉ Solana không hợp lệ' };
    }
    const started = Date.now();
    try {
      const [balRes, sigs] = await Promise.all([
        jsonRpcCall(network.rpcUrl, 'getBalance', [address]),
        jsonRpcCall(network.rpcUrl, 'getSignaturesForAddress', [address, { limit: 100 }]),
      ]);
      return {
        networkId: network.id,
        networkName: network.name,
        symbol: network.symbol || 'SOL',
        ok: true,
        balance: formatUnits(BigInt(balRes?.value ?? 0), 9, 4),
        txCount: Array.isArray(sigs) ? sigs.length : 0,
        txCountNote: Array.isArray(sigs) && sigs.length >= 100 ? '100+' : '',
        latencyMs: Date.now() - started,
        explorerAddressUrl: `https://explorer.solana.com/address/${address}${network.rpcUrl.includes('devnet') ? '?cluster=devnet' : ''}`,
      };
    } catch (err) {
      return {
        networkId: network.id,
        networkName: network.name,
        symbol: network.symbol || 'SOL',
        ok: false,
        error: err?.name === 'AbortError' ? 'Timeout RPC' : (err?.message || 'CORS / Lỗi RPC'),
        latencyMs: Date.now() - started,
      };
    }
  },
  async scanWalletAcrossNetworks(wallet, networks) {
    const matching = networks.filter((n) => n.enabled !== false && n.kind === wallet.kind);
    const results = await Promise.all(
      matching.map((net) =>
        wallet.kind === 'solana'
          ? browserRpc.fetchSolanaWalletStats(wallet.address, net)
          : browserRpc.fetchEvmWalletStats(wallet.address, net),
      ),
    );
    const map = {};
    for (const r of results) map[r.networkId] = r;
    return map;
  },
};

const browserRadar = {
  async fetchTokenlessProtocols({ limit = 20, minTvl = 1_000_000, chain = '' } = {}) {
    const res = await fetch('https://api.llama.fi/protocols', { headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`DeFiLlama HTTP ${res.status}`);
    const list = await res.json();
    const cLower = (chain || '').trim().toLowerCase();
    return (Array.isArray(list) ? list : [])
      .filter((p) => {
        const sym = (p.symbol || '').trim();
        const isTokenless = !sym || sym === '-' || sym.toLowerCase() === 'none';
        const tvl = Number(p.tvl || 0);
        if (!isTokenless || tvl < minTvl) return false;
        if (p.category === 'CEX' || p.category === 'Chain') return false;
        if (cLower && !(p.chains || []).some((c) => c.toLowerCase().includes(cLower))) return false;
        return true;
      })
      .sort((a, b) => Number(b.tvl || 0) - Number(a.tvl || 0))
      .slice(0, limit)
      .map((p) => ({
        slug: p.slug || '',
        name: p.name || 'Unknown',
        category: p.category || 'DeFi',
        tvl: Number(p.tvl || 0),
        change7d: typeof p.change_7d === 'number' ? Number(p.change_7d.toFixed(2)) : null,
        chains: Array.isArray(p.chains) ? p.chains.slice(0, 6) : [],
        url: p.url || '',
      }));
  },
};

export function stopWebRun(runId) {
  const ac = activeWebRuns.get(runId);
  if (!ac) return false;
  ac.abort();
  return true;
}

export async function runWebTool(toolMeta, rawParams, { db, saveDb, todayKey, computeStreak, onLog, onStart, onFinish, connectedWallet = '', ethereum = null }) {
  if (!toolMeta.web) {
    throw new Error('Tool này cần chạy trên Local Server (npm start) hoặc GitHub Actions.');
  }
  const runId = `webrun_${Math.random().toString(36).slice(2, 9)}`;
  const ac = new AbortController();
  activeWebRuns.set(runId, ac);
  const startedAt = new Date().toISOString();
  const logs = [];

  const pushLog = (level, message) => {
    const entry = { ts: new Date().toISOString(), level, message: String(message) };
    logs.push(entry);
    onLog?.(entry);
  };

  // Chuẩn hóa params theo schema của tool
  const params = {};
  for (const p of toolMeta.params || []) {
    const v = rawParams[p.key] !== undefined && rawParams[p.key] !== '' ? rawParams[p.key] : p.default;
    if (p.type === 'number') params[p.key] = Number(v ?? 0);
    else if (p.type === 'boolean') params[p.key] = v === true || v === 'true' || v === '1';
    else params[p.key] = v ?? '';
  }

  const sleep = (ms) =>
    new Promise((resolve, reject) => {
      if (ac.signal.aborted) return reject(new Error('Đã dừng bởi người dùng'));
      const t = setTimeout(resolve, ms);
      ac.signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('Đã dừng bởi người dùng')); }, { once: true });
    });

  pushLog('info', `Bắt đầu chạy trên Web: "${toolMeta.name}" (${toolMeta.file})`);

  let status = 'ok';
  let summary = 'Hoàn tất';
  try {
    onStart?.(runId);
    if (ac.signal.aborted) throw new Error('Đã dừng bởi người dùng');
    const mod = await import(`./tools/${toolMeta.file}?v=${encodeURIComponent(toolMeta.updatedAt || '1')}`);
    const def = mod.default;
    if (!def || typeof def.run !== 'function') throw new Error('Plugin không hợp lệ.');

    const rawEth = ethereum || (typeof window !== 'undefined' ? window.ethereum || null : null);
    // Bọc provider để tự xử lý lỗi 4100 (ví yêu cầu xác nhận lại quyền kết nối tài khoản)
    const wrappedEth = rawEth
      ? {
          on: typeof rawEth.on === 'function' ? rawEth.on.bind(rawEth) : undefined,
          removeListener: typeof rawEth.removeListener === 'function' ? rawEth.removeListener.bind(rawEth) : undefined,
          async request(args) {
            try {
              return await rawEth.request(args);
            } catch (err) {
              const is4100 = err?.code === 4100 || /not been authorized/i.test(err?.message || '');
              if (is4100 && args?.method === 'eth_sendTransaction') {
                pushLog('warn', 'Ví báo chưa cấp quyền giao dịch (4100) — đang yêu cầu mở lại quyền kết nối ví...');
                const accs = await rawEth.request({ method: 'eth_requestAccounts' });
                if (Array.isArray(accs) && accs[0] && Array.isArray(args.params) && args.params[0]) {
                  const tx = { ...args.params[0], from: accs[0] };
                  return await rawEth.request({ method: 'eth_sendTransaction', params: [tx] });
                }
              }
              throw err;
            }
          },
        }
      : null;

    const ctx = {
      runId,
      params,
      signal: ac.signal,
      db,
      todayKey,
      computeStreak,
      saveDb: async () => saveDb?.(),
      rpc: browserRpc,
      radar: browserRadar,
      ethereum: wrappedEth,
      asentum: typeof window !== 'undefined' ? window.asentum : null,
      connectedWallet,
      notify: async () => {
        pushLog('warn', 'Thông báo Telegram/Discord chỉ gửi được khi chạy Local (npm start) để giữ bí mật token.');
        return [];
      },
      sleep,
      log: (m) => pushLog('info', m),
      ok: (m) => pushLog('ok', m),
      warn: (m) => pushLog('warn', m),
      error: (m) => pushLog('error', m),
    };

    const out = await def.run(ctx);
    summary = out && typeof out === 'object' ? (out.summary || 'Hoàn tất') : (typeof out === 'string' ? out : 'Hoàn tất');
    pushLog('ok', `Hoàn tất: ${summary}`);
  } catch (err) {
    status = ac.signal.aborted ? 'stopped' : 'error';
    const rawMsg = err?.message || String(err);
    const is4100 = err?.code === 4100 || /not been authorized/i.test(rawMsg);
    summary = is4100
      ? 'Ví chưa cấp quyền ký giao dịch (lỗi 4100). Hãy bấm icon MetaMask 🦊 góc phải → kiểm tra đang chọn đúng tài khoản đã kết nối với trang này (hoặc bấm Ngắt rồi Kết nối lại ví).'
      : rawMsg;
    pushLog(status === 'stopped' ? 'warn' : 'error', `Kết thúc (${status}): ${summary}`);
  } finally {
    activeWebRuns.delete(runId);
    onFinish?.();
  }

  return {
    runId,
    toolId: toolMeta.id,
    toolName: toolMeta.name,
    status,
    summary,
    startedAt,
    finishedAt: new Date().toISOString(),
    logs: logs.slice(-200),
  };
}
