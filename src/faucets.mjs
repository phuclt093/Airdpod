// Engine faucet dùng chung: đọc config/faucets.json, gom key provider từ 1 secret duy nhất (FAUCET_KEYS),
// và tự xin token qua kênh CHÍNH THỨC (RPC công khai / API của provider). Không bao giờ vượt captcha.
import fs from 'node:fs/promises';
import path from 'node:path';
import { ROOT_DIR } from './store.mjs';

export const FAUCETS_PATH = path.join(ROOT_DIR, 'config', 'faucets.json');

export async function loadFaucetRegistry(p = FAUCETS_PATH) {
  return JSON.parse(await fs.readFile(p, 'utf8'));
}

export function faucetsForChain(registry, chainId) {
  return (registry?.faucets || []).filter((f) => f.chainId !== null && Number(f.chainId) === Number(chainId));
}

/**
 * Key provider nằm chung trong 1 secret JSON: FAUCET_KEYS='{"circle":"..."}'.
 * Vẫn đọc CIRCLE_API_KEY cũ để không làm hỏng cấu hình đã có.
 */
export function parseFaucetKeys(env = process.env) {
  let keys = {};
  const raw = String(env.FAUCET_KEYS || '').trim();
  if (raw) {
    try {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === 'object') keys = Object.fromEntries(Object.entries(obj).map(([k, v]) => [k.toLowerCase(), String(v || '').trim()]));
    } catch {
      // Cho phép dạng "circle=xxx,alchemy=yyy" nếu lỡ không gõ JSON
      for (const part of raw.split(/[,\n]/)) {
        const i = part.indexOf('=');
        if (i > 0) keys[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim();
      }
    }
  }
  if (!keys.circle && env.CIRCLE_API_KEY) keys.circle = String(env.CIRCLE_API_KEY).trim();
  return keys;
}

/** API faucet chính thức của Circle — https://developers.circle.com/api-reference/wallets/programmable-wallets/request-testnet-tokens */
export async function requestCircleDrip({ apiKey, address, blockchain, usdc = true, eurc = true, fetchImpl = fetch }) {
  if (!apiKey) return { ok: false, skipped: true, message: 'Chưa có key Circle trong FAUCET_KEYS' };
  try {
    const res = await fetchImpl('https://api.circle.com/v1/faucet/drips', {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ address, blockchain, usdc, eurc }),
    });
    if (res.ok) return { ok: true, message: `Đã xin USDC${eurc ? ' + EURC' : ''} qua Circle Faucet API` };
    let detail = '';
    try { detail = (await res.json())?.message || ''; } catch { /* bỏ qua */ }
    const why = res.status === 401 ? 'API key sai/hết hạn'
      : res.status === 403 ? 'tài khoản Circle chưa được mở quyền faucet API (cần nâng cấp mainnet)'
        : res.status === 429 ? 'đã xin quá giới hạn, thử lại sau'
          : `HTTP ${res.status}`;
    return { ok: false, status: res.status, message: `Circle Faucet API từ chối: ${why}${detail ? ` (${detail})` : ''}` };
  } catch (err) {
    return { ok: false, message: `Không gọi được Circle Faucet API: ${err?.message || err}` };
  }
}

/** Gọi RPC method faucet công khai (vd Tempo: tempo_fundAddress) — không cần key. */
export async function requestRpcFaucet({ rpcUrl, method, params = ['{address}'], address, fetchImpl = fetch }) {
  try {
    const res = await fetchImpl(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: params.map((p) => (p === '{address}' ? address : p)) }),
    });
    const j = await res.json();
    if (j?.error) return { ok: false, message: `${method} lỗi: ${j.error.message || j.error.code}` };
    return { ok: true, result: j?.result, message: `Đã xin token qua ${method}` };
  } catch (err) {
    return { ok: false, message: `Không gọi được ${method}: ${err?.message || err}` };
  }
}

/** Tự xin 1 faucet có cấu hình `auto`. Faucet không có `auto` (web + captcha) → bỏ qua, chỉ làm tay. */
export async function autoClaim({ faucet, address, keys = {}, fetchImpl = fetch }) {
  const a = faucet?.auto;
  if (!a) return { ok: false, skipped: true, message: `${faucet?.name || 'Faucet'}: chỉ xin tay được (có captcha)` };
  if (a.type === 'rpc-method') return requestRpcFaucet({ rpcUrl: a.rpcUrl, method: a.method, params: a.params, address, fetchImpl });
  if (a.type === 'circle-api') {
    return requestCircleDrip({ apiKey: keys[a.provider || 'circle'], address, blockchain: a.blockchain, usdc: a.usdc !== false, eurc: Boolean(a.eurc), fetchImpl });
  }
  return { ok: false, skipped: true, message: `Kiểu auto "${a.type}" chưa hỗ trợ` };
}

/** Thử lần lượt mọi faucet tự động của 1 mạng, dừng ở cái đầu tiên thành công. */
export async function autoClaimForChain({ registry, chainId, address, keys, fetchImpl = fetch }) {
  const tried = [];
  for (const f of faucetsForChain(registry, chainId).filter((x) => x.auto)) {
    const r = await autoClaim({ faucet: f, address, keys, fetchImpl });
    tried.push({ id: f.id, ...r });
    if (r.ok) return { ok: true, message: r.message, tried };
  }
  return { ok: false, message: tried.map((t) => t.message).join(' | ') || 'Mạng này không có faucet tự động', tried };
}
