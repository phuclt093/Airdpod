// 100% Browser-Direct GitHub Cloud Auto-Setup (Zero local scripts, zero manual secret typing)
// Uses GitHub official REST API + libsodium sealed-box encryption (X25519 + BLAKE2b-24 + XSalsa20-Poly1305)
// SECURITY: Never writes Private Keys or GitHub Tokens to localStorage, sessionStorage, or Firebase.

const GH_API = 'https://api.github.com';
const GH_HEADERS = {
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
};

let cryptoLibsPromise = null;
let ethersPromise = null;

async function importWithFallback(urls) {
  let lastErr = null;
  for (const url of urls) {
    try {
      return await import(url);
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(`Không tải được thư viện mã hóa từ CDN: ${lastErr?.message || 'mất kết nối mạng'}`);
}

async function loadCryptoLibs() {
  if (!cryptoLibsPromise) {
    cryptoLibsPromise = (async () => {
      const [naclMod, blakeMod] = await Promise.all([
        importWithFallback([
          'https://cdn.jsdelivr.net/npm/tweetnacl@1.0.3/+esm',
          'https://esm.sh/tweetnacl@1.0.3',
        ]),
        importWithFallback([
          'https://cdn.jsdelivr.net/npm/blakejs@1.2.1/+esm',
          'https://esm.sh/blakejs@1.2.1',
        ]),
      ]);
      const nacl = naclMod.default || naclMod;
      const blake2b = blakeMod.blake2b || blakeMod.default?.blake2b;
      if (!nacl?.box?.keyPair || typeof blake2b !== 'function') {
        throw new Error('Thư viện mã hóa sealed-box không tương thích.');
      }
      if (typeof nacl.setPRNG === 'function' && globalThis.crypto?.getRandomValues) {
        nacl.setPRNG((x, n) => globalThis.crypto.getRandomValues(x.subarray(0, n)));
      }
      return { nacl, blake2b };
    })().catch((err) => {
      cryptoLibsPromise = null;
      throw err;
    });
  }
  return cryptoLibsPromise;
}

async function loadEthers() {
  if (!ethersPromise) {
    ethersPromise = importWithFallback([
      'https://cdn.jsdelivr.net/npm/ethers@6.13.5/+esm',
      'https://esm.sh/ethers@6.13.5',
    ]).catch((err) => {
      ethersPromise = null;
      throw err;
    });
  }
  return ethersPromise;
}

export function base64ToBytes(b64) {
  const clean = String(b64 || '').trim();
  if (typeof atob === 'function') {
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(clean, 'base64'));
}

export function bytesToBase64(bytes) {
  if (typeof btoa === 'function') {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  return Buffer.from(bytes).toString('base64');
}

export function parseRepoSlug(raw, fallback = 'phuclt093/Airdpod') {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(cleaned)) return cleaned;
  return fallback;
}

export function normalizePrivateKey(raw) {
  const s = String(raw || '').trim();
  if (!s) return { ok: false, key: '', error: '' };
  if (s.split(/\s+/).length >= 11) {
    return {
      ok: false,
      key: '',
      error: 'Đây là Seed Phrase (12–24 từ), KHÔNG phải Private Key! Không bao giờ dán Seed Phrase.',
    };
  }
  const compact = s.replace(/\s+/g, '');
  const hex = compact.startsWith('0x') || compact.startsWith('0X') ? `0x${compact.slice(2)}` : `0x${compact}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(hex)) {
    return {
      ok: false,
      key: '',
      error: `Private Key chưa đủ chuẩn (hiện ${Math.max(0, hex.length - 2)}/64 ký tự hex).`,
    };
  }
  if (/^0x0{64}$/.test(hex)) {
    return { ok: false, key: '', error: 'Private Key toàn số 0 không hợp lệ.' };
  }
  return { ok: true, key: hex, error: '' };
}

/**
 * Pure libsodium crypto_box_seal implementation compatible with GitHub Actions Secrets API.
 * sealed = ephemeralPK (32B) || nacl.box(message, blake2b(ephemeralPK || recipientPK, 24B), recipientPK, ephemeralSK)
 */
export function sealBoxWithPrimitives(recipientPublicKeyBytes, messageBytes, { nacl, blake2b }) {
  if (!(recipientPublicKeyBytes instanceof Uint8Array) || recipientPublicKeyBytes.length !== 32) {
    throw new Error('Public key GitHub không hợp lệ (cần đúng 32 bytes).');
  }
  const epkPair = nacl.box.keyPair();
  const nonceInput = new Uint8Array(64);
  nonceInput.set(epkPair.publicKey, 0);
  nonceInput.set(recipientPublicKeyBytes, 32);
  const nonce = blake2b(nonceInput, null, 24);
  const cipher = nacl.box(messageBytes, nonce, recipientPublicKeyBytes, epkPair.secretKey);
  epkPair.secretKey.fill(0);
  const sealed = new Uint8Array(epkPair.publicKey.length + cipher.length);
  sealed.set(epkPair.publicKey, 0);
  sealed.set(cipher, epkPair.publicKey.length);
  return sealed;
}

export async function sealGitHubSecret(publicKeyBase64, secretValue) {
  const { nacl, blake2b } = await loadCryptoLibs();
  const pkBytes = base64ToBytes(publicKeyBase64);
  const msgBytes = new TextEncoder().encode(String(secretValue));
  const sealed = sealBoxWithPrimitives(pkBytes, msgBytes, { nacl, blake2b });
  return bytesToBase64(sealed);
}

export async function generateRandomTestnetWallet() {
  const { Wallet } = await loadEthers();
  const w = Wallet.createRandom();
  return {
    privateKey: w.privateKey,
    address: w.address,
  };
}

export async function deriveWalletAddress(privateKey) {
  const check = normalizePrivateKey(privateKey);
  if (!check.ok) throw new Error(check.error || 'Private Key không hợp lệ.');
  const { Wallet } = await loadEthers();
  return new Wallet(check.key).address;
}

function explainGitHubError(status, bodyMessage, actionLabel) {
  if (status === 401) {
    return 'GitHub Token không hợp lệ hoặc đã hết hạn (401). Hãy tạo token mới rồi dán lại.';
  }
  if (status === 403 || status === 404) {
    if (/secret/i.test(actionLabel)) {
      return `Token thiếu quyền ghi GitHub Secrets (${status}). Nếu dùng Classic Token hãy tích "repo"; nếu dùng Fine-grained Token hãy chọn repo Airdpod và bật "Secrets: Read and write" + "Actions: Read and write".`;
    }
    if (/workflow|dispatch/i.test(actionLabel)) {
      return `Token thiếu quyền chạy GitHub Actions (${status}). Hãy tích thêm quyền "workflow" (Classic) hoặc "Actions: Read and write" (Fine-grained).`;
    }
    return `Không có quyền truy cập repo (${status}): ${bodyMessage || 'kiểm tra lại tên repo và quyền token.'}`;
  }
  return `Lỗi GitHub API (${status}): ${bodyMessage || 'thử lại sau ít giây.'}`;
}

async function ghApiFetch(path, { token = '', method = 'GET', body = null, actionLabel = '' } = {}) {
  const headers = { ...GH_HEADERS };
  if (token) headers.Authorization = `Bearer ${token.trim()}`;
  if (body != null) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${GH_API}${path}`, {
    method,
    headers,
    body: body != null ? JSON.stringify(body) : undefined,
  });

  if (res.status === 204) return { ok: true, status: 204, data: null };
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(explainGitHubError(res.status, data?.message, actionLabel || path));
  }
  return { ok: true, status: res.status, data };
}

export async function checkCloudSecrets({ repo, token }) {
  const slug = parseRepoSlug(repo);
  const { data } = await ghApiFetch(`/repos/${slug}/actions/secrets`, {
    token,
    actionLabel: 'secrets',
  });
  const secrets = Array.isArray(data?.secrets) ? data.secrets : [];
  const names = secrets.map((s) => s.name);
  const updatedAtByName = Object.fromEntries(secrets.map((s) => [s.name, s.updated_at]));
  return {
    repo: slug,
    total: secrets.length,
    names,
    updatedAtByName,
    hasTestnetKey: names.includes('TESTNET_PRIVATE_KEY'),
    hasTelegram: names.includes('TELEGRAM_BOT_TOKEN') && names.includes('TELEGRAM_CHAT_ID'),
    hasFaucetKeys: names.includes('FAUCET_KEYS'),
  };
}

export async function uploadCloudSecrets({ repo, token, secrets }) {
  const slug = parseRepoSlug(repo);
  const entries = Object.entries(secrets || {}).filter(([, val]) => String(val ?? '').trim().length > 0);
  if (!entries.length) {
    throw new Error('Chưa có giá trị nào để cài lên Cloud.');
  }

  // 1. Lấy Public Key mã hóa của repo từ GitHub
  const { data: pub } = await ghApiFetch(`/repos/${slug}/actions/secrets/public-key`, {
    token,
    actionLabel: 'secrets public-key',
  });
  if (!pub?.key || !pub?.key_id) {
    throw new Error('Không lấy được public key mã hóa từ GitHub.');
  }

  // 2. Mã hóa bằng sealed-box ngay trong trình duyệt & PUT thẳng vào GitHub Secrets
  const results = [];
  for (const [name, rawVal] of entries) {
    const encrypted_value = await sealGitHubSecret(pub.key, String(rawVal).trim());
    const r = await ghApiFetch(`/repos/${slug}/actions/secrets/${encodeURIComponent(name)}`, {
      token,
      method: 'PUT',
      body: { encrypted_value, key_id: pub.key_id },
      actionLabel: `secret ${name}`,
    });
    results.push({ name, ok: true, created: r.status === 201 });
  }
  return { repo: slug, results };
}

export async function triggerCloudFarmWorkflow({ repo, token, testnetIds = '', dryRun = false }) {
  const slug = parseRepoSlug(repo);
  await ghApiFetch(`/repos/${slug}/actions/workflows/daily-farm.yml/dispatches`, {
    token,
    method: 'POST',
    body: {
      ref: 'main',
      inputs: {
        testnet_ids: String(testnetIds || ''),
        dry_run: dryRun ? '1' : '0',
      },
    },
    actionLabel: 'workflow dispatch',
  });
  return {
    ok: true,
    repo: slug,
    actionsUrl: `https://github.com/${slug}/actions/workflows/daily-farm.yml`,
  };
}

export async function fetchRecentCloudRuns(repo, token = '') {
  const slug = parseRepoSlug(repo);
  const { data } = await ghApiFetch(`/repos/${slug}/actions/workflows/daily-farm.yml/runs?per_page=5`, {
    token,
    actionLabel: 'workflow runs',
  });
  const runs = (data?.workflow_runs || []).map((r) => ({
    id: r.id,
    runNumber: r.run_number,
    status: r.status, // queued | in_progress | completed
    conclusion: r.conclusion, // success | failure | cancelled | null
    event: r.event, // schedule | workflow_dispatch
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    htmlUrl: r.html_url,
  }));
  return { ok: true, repo: slug, runs };
}

export function getClassicTokenUrl() {
  return 'https://github.com/settings/tokens/new?scopes=repo,workflow&description=Airdpod+Cloud+Auto-Setup';
}

export function getFineGrainedTokenUrl() {
  return 'https://github.com/settings/personal-access-tokens/new';
}
