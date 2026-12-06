// Tool Auto-Farm cho kèo: Asentum (Season 1 Incentivized Testnet) — chain 1423, gas: ASE test
// ⚠️ Asentum ký giao dịch bằng Dilithium3 (ML-DSA-65) → MetaMask KHÔNG ký được. Tool dùng ví "Asentum Wallet"
//    (extension chính thức, inject window.asentum). Mỗi giao dịch vẫn phải bấm duyệt trên popup của ví.
// CHI PHÍ: 🟡 Free có điều kiện — không tốn tiền, nhưng faucet trong dashboard cần đăng nhập + liên kết X (5 ASE / 6 giờ).
// Không vượt captcha, không gửi tài sản tới địa chỉ lạ: mặc định chỉ chuyển cho CHÍNH ví mình
// (hoặc ví phụ thứ 2 của bạn nếu điền vào ô "Ví nhận").
// API ví lấy từ SDK chính thức @asentum/connect: connect(), getAddress(), sendTransfer({to, amount}),
// callContract({to, method, args, value}), deployContract({source}). Đọc số dư/receipt qua REST công khai.

const ASENTUM = {
  name: 'Asentum Testnet',
  chainId: 1423,
  rest: 'https://testnet.asentum.com', // gateway công khai (~25 req/s/IP), có CORS
  explorer: 'https://explorer.asentum.com',
  dashboard: 'https://airdrop.asentum.com',
  walletDocs: 'https://www.asentum.com/docs/getting-started/chrome-extension',
  symbol: 'ASE',
};
const WEI = 10n ** 18n; // 1 ASE = 10^18 wei (theo docs SDK)

// Contract JS tối giản (định dạng object-literal của Asentum): bộ đếm, ai cũng gọi bump() được
const COUNTER_SOURCE = `({
  bump() {
    const next = BigInt(storage.get('n') || '0') + 1n;
    storage.set('n', next.toString());
    return next.toString();
  },
  get() {
    return storage.get('n') || '0';
  }
})`;

const randFloat = (a, b) => a + Math.random() * (b - a);
const randInt = (a, b) => Math.floor(a + Math.random() * (b - a + 1));
const shuffle = (arr) => arr.map((v) => [Math.random(), v]).sort((x, y) => x[0] - y[0]).map((x) => x[1]);
const aseToWei = (ase) => {
  const value = String(ase);
  if (!/^\d+(\.\d{1,18})?$/.test(value)) throw new Error('Số ASE phải là số thập phân dương, tối đa 18 chữ số lẻ.');
  const [w, f = ''] = value.split('.');
  return (BigInt(w) * WEI + BigInt(f.padEnd(18, '0'))).toString();
};
const weiToAse = (wei) => Number(BigInt(wei || '0') * 10000n / WEI) / 10000;
// Bech32 ase1: xác minh checksum + payload 20 byte trước khi dùng với RPC/ví.
const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const addressHex = (value) => {
  const s = String(value || '').trim();
  if (/^0x[0-9a-fA-F]{40}$/.test(s)) return s.toLowerCase();
  if (s !== s.toLowerCase() && s !== s.toUpperCase()) return null;
  const lower = s.toLowerCase();
  if (!/^ase1.{38}$/.test(lower)) return null;
  const words = [...lower.slice(4)].map((c) => CHARSET.indexOf(c));
  if (words.some((n) => n < 0)) return null;
  let chk = 1;
  const generators = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  for (const n of [3, 3, 3, 0, 1, 19, 5, ...words]) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ n;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= generators[i];
  }
  if ((chk >>> 0) !== 1) return null;
  let bits = 0, acc = 0;
  const bytes = [];
  for (const n of words.slice(0, -6)) {
    acc = ((acc << 5) | n) & 0xffff;
    bits += 5;
    if (bits >= 8) { bits -= 8; bytes.push((acc >>> bits) & 255); }
  }
  if (bytes.length !== 20 || bits !== 0) return null;
  return '0x' + bytes.map((n) => n.toString(16).padStart(2, '0')).join('');
};
const isAddr = (v) => addressHex(v) !== null;
const short = (a) => (a ? `${a.slice(0, 10)}…${a.slice(-6)}` : '');

function checkStopped(signal) {
  if (signal?.aborted) throw new Error('Đã dừng bởi người dùng');
}

// Dừng chờ popup không thể thu hồi giao dịch đã ký: không tự retry lệnh ghi.
async function walletRequest(action, signal) {
  checkStopped(signal);
  let onAbort;
  try {
    return await Promise.race([
      Promise.resolve().then(() => { checkStopped(signal); return action(); }),
      new Promise((_, reject) => {
        onAbort = () => reject(new Error('Đã dừng chờ ví. Hãy từ chối popup còn mở; giao dịch đã gửi không thể thu hồi.'));
        signal?.addEventListener('abort', onAbort, { once: true });
      }),
    ]);
  } finally { signal?.removeEventListener('abort', onAbort); }
}

async function restGet(path, signal, fetchImpl = fetch) {
  checkStopped(signal);
  const timeout = AbortSignal.timeout(10_000);
  const res = await fetchImpl(`${ASENTUM.rest}${path}`, {
    headers: { accept: 'application/json' }, signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!res.ok) throw new Error(`${path} -> HTTP ${res.status}`);
  return res.json();
}

async function readBalance(addr, signal, fetchImpl) {
  const j = await restGet(`/balance/${addressHex(addr)}`, signal, fetchImpl);
  if (j.error) throw new Error(`Không đọc được số dư: ${j.error}`);
  return { wei: String(j.balance ?? '0'), nonce: Number(j.nonce ?? 0) };
}

// Receipt chỉ "có thật" khi có blockNumber; success=false nghĩa là đã vào block nhưng chạy lỗi
async function waitReceipt(hash, sleep, signal, fetchImpl, timeoutMs = 90_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const j = await restGet(`/receipts/${encodeURIComponent(hash)}`, signal, fetchImpl);
      if (j && j.blockNumber != null && /^\d+$/.test(String(j.blockNumber))) return j;
    } catch {
      checkStopped(signal);
      // mạng chập chờn → thử lại trong giới hạn chờ receipt
    }
    await sleep(1500);
  }
  return null;
}

export default {
  id: 'asentum-testnet-farm',
  name: '🚜 Asentum Testnet (Season 1) — Auto Farm On-chain (Asentum Wallet)',
  category: 'Auto-Farm',
  capabilities: {
    wallet: 'asentum',
    browserOnly: true,
    walletDocs: ASENTUM.walletDocs,
    faucet: ASENTUM.dashboard,
  },
  description:
    '🟡 Free có điều kiện. Asentum dùng chữ ký hậu lượng tử nên KHÔNG dùng MetaMask: cần cài ví Asentum Wallet (extension chính thức). Tool kết nối ví, kiểm tra số dư ASE test rồi làm 2–4 giao dịch ngẫu nhiên (chuyển ASE cho chính mình / ví phụ, thỉnh thoảng deploy & gọi contract đếm nhỏ). Faucet 5 ASE / 6 giờ trong dashboard (cần đăng nhập + liên kết X). Swap/thanh khoản làm tay trên dashboard; tool không bảo đảm XP hoặc airdrop. Chạy trong trình duyệt có extension, không chạy ví bằng Node/Actions.',
  params: [
    { key: 'minActions', label: 'Số giao dịch tối thiểu mỗi lần chạy', type: 'number', default: 2 },
    { key: 'maxActions', label: 'Số giao dịch tối đa mỗi lần chạy', type: 'number', default: 4 },
    { key: 'maxDelaySec', label: 'Nghỉ ngẫu nhiên tối đa giữa 2 giao dịch (giây)', type: 'number', default: 20 },
    { key: 'recipient', label: 'Ví nhận (để trống = gửi cho chính mình; có thể điền ví phụ thứ 2 CỦA BẠN, dạng ase1… hoặc 0x…)', type: 'text', default: '' },
    { key: 'allowDeploy', label: 'Thử deploy contract đếm nhỏ (bật nếu muốn có giao dịch deploy/call)', type: 'boolean', default: false },
    { key: 'counterAddress', label: 'Địa chỉ contract đếm đã deploy trước đó (tuỳ chọn)', type: 'text', default: '' },
    { key: 'waitFaucetSec', label: 'Thiếu ASE: chờ faucet về rồi farm tiếp (giây, 0 = không chờ)', type: 'number', default: 300 },
  ],

  async run(ctx) {
    const { params, log, ok, warn, sleep, signal } = ctx;
    const fetchImpl = ctx.fetch || fetch;
    const read = (addr) => readBalance(addr, signal, fetchImpl);
    const request = (action) => walletRequest(action, signal);
    checkStopped(signal);
    const wallet = ctx.asentum || (typeof window !== 'undefined' ? window.asentum : undefined);
    if (!wallet) {
      throw new Error(`Chưa thấy ví Asentum Wallet. Asentum KHÔNG dùng được MetaMask (chữ ký hậu lượng tử). Cài extension theo ${ASENTUM.walletDocs}, tạo ví, rồi chạy lại.`);
    }

    if (params.recipient && !isAddr(params.recipient)) throw new Error('Ví nhận không hợp lệ (kiểm tra cả checksum ase1). Chưa gửi giao dịch.');
    if (params.counterAddress && !isAddr(params.counterAddress)) throw new Error('Địa chỉ contract không hợp lệ. Chưa gửi giao dịch.');
    const chain = await restGet('/chain', signal, fetchImpl);
    if (String(chain.chainId) !== String(ASENTUM.chainId)) throw new Error('RPC không phải Asentum testnet chain 1423.');
    warn('Chỉ dùng ASE test. Kiểm tra mạng, tài khoản, đích nhận và phí trên từng popup ví; tool không đọc được mạng ký hiện tại của extension.');
    log('Đang mở ví Asentum Wallet để kết nối (popup duyệt lần đầu cho trang này)...');
    let me = '';
    try { me = (await request(() => wallet.connect()))?.address || ''; } catch (err) { throw new Error(`Ví Asentum từ chối kết nối: ${err?.message || err}`); }
    if (!me) { try { me = await request(() => wallet.getAddress()); } catch { checkStopped(signal); } }
    if (!isAddr(me)) throw new Error('Không lấy được địa chỉ ví Asentum hợp lệ.');
    log(`Ví Asentum: ${short(me)} | Mạng: ${ASENTUM.name} (chain ${ASENTUM.chainId})`);

    const recipient = params.recipient ? addressHex(params.recipient) : addressHex(me);

    const minGas = 0.5;
    let bal = await read(me);
    let ase = weiToAse(bal.wei);
    if (ase < minGas) {
      const waitSec = Math.max(0, Math.min(900, Number(params.waitFaucetSec) || 0));
      warn(`Số dư thấp (${ase} ASE, cần ≥ ${minGas}). Xin faucet: đăng nhập ${ASENTUM.dashboard} → liên kết X + liên kết ví → bấm "Faucet drip" (5 ASE / 6 giờ).`);
      if (!waitSec) return { summary: `Thiếu ASE test (${ase} ASE)` };
      log(`Tool tự chờ tối đa ${waitSec}s, ASE về là farm luôn.`);
      const deadline = Date.now() + waitSec * 1000;
      let n = 0;
      while (ase < minGas && Date.now() < deadline) {
        await sleep(6000);
        bal = await read(me);
        ase = weiToAse(bal.wei);
        if (++n % 5 === 0) log(`… vẫn đang chờ faucet (${Math.round((deadline - Date.now()) / 1000)}s còn lại, số dư ${ase} ASE)`);
      }
      if (ase < minGas) return { summary: `Thiếu ASE test (${ase} ASE) — chưa thấy faucet về sau ${waitSec}s` };
      ok(`💧 Đã nhận ASE từ faucet (số dư ${ase} ASE) — bắt đầu farm!`);
    }
    log(`Số dư: ${ase} ASE | Số giao dịch đã gửi (nonce): ${bal.nonce}`);

    let counter = isAddr(params.counterAddress) ? String(params.counterAddress).trim() : '';
    const pool = ['transfer', 'transfer', 'transfer'];
    if (counter) pool.push('bump', 'bump');
    else if (params.allowDeploy && Math.random() < 0.5) pool.push('deploy');

    const boundedInt = (value, fallback, min, max) => Number.isFinite(Number(value)) ? Math.max(min, Math.min(max, Math.floor(Number(value)))) : fallback;
    const lo = boundedInt(params.minActions ?? 2, 2, 1, 6);
    const hi = Math.max(lo, boundedInt(params.maxActions ?? 4, 4, 1, 6));
    const count = randInt(lo, hi);
    const plan = [];
    for (const k of shuffle(pool)) {
      if (plan.length >= count) break;
      if (k === 'transfer' || k === 'bump' || !plan.includes(k)) plan.push(k);
    }
    while (plan.length < count) plan.push('transfer');
    const di = plan.indexOf('deploy');
    if (di >= 0 && !plan.includes('bump') && di + 1 < count) plan[di + 1] = 'bump';

    const LABELS = {
      transfer: recipient === addressHex(me) ? 'Chuyển ASE cho chính mình' : `Chuyển ASE sang ví phụ ${short(recipient)}`,
      deploy: 'Deploy contract đếm nhỏ (JS)',
      bump: 'Gọi contract đếm bump() (+1)',
    };
    log(`Kế hoạch hôm nay (${plan.length} giao dịch): ${plan.map((k) => LABELS[k]).join(' → ')}`);

    let done = 0;
    for (let i = 0; i < plan.length; i++) {
      checkStopped(signal);
      const active = await request(() => wallet.getAddress());
      if (addressHex(active) !== addressHex(me)) throw new Error('Tài khoản ví đã thay đổi. Dừng trước khi gửi thêm.');
      bal = await read(me);
      ase = weiToAse(bal.wei);
      if (ase < minGas) { warn('Số dư không còn đủ mức dự phòng 0.5 ASE; dừng gửi thêm.'); break; }
      const step = plan[i];
      if (step === 'bump' && !counter) { log(`${i + 1}/${plan.length} Bỏ qua gọi contract vì chưa có địa chỉ.`); continue; }
      log(`${i + 1}/${plan.length} Mở ví Asentum duyệt: ${LABELS[step]}...`);
      let hash = '';
      try {
        if (step === 'transfer') {
          const amt = Math.min(randFloat(0.01, 0.1), ase / 20);
          hash = (await request(() => wallet.sendTransfer({ to: recipient, amount: aseToWei(Math.max(0.001, amt).toFixed(6)) })))?.txHash || '';
        } else if (step === 'deploy') {
          const r = await request(() => wallet.deployContract({ source: COUNTER_SOURCE }));
          hash = r?.txHash || '';
          if (isAddr(r?.contractAddress)) counter = r.contractAddress;
        } else {
          hash = (await request(() => wallet.callContract({ to: addressHex(counter), method: 'bump', args: [], value: '0' })))?.txHash || '';
        }
      } catch (err) {
        checkStopped(signal);
        warn(`✗ ${LABELS[step]}: ${err?.message || err}`);
        break;
      }
      if (!hash) { warn(`✗ ${LABELS[step]}: ví không trả về mã giao dịch.`); break; }
      if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) { warn('Ví trả mã giao dịch không hợp lệ. Dừng, không tự gửi lại.'); break; }
      log(`Đã gửi, đang chờ receipt: ${ASENTUM.explorer}/tx/${hash}`);
      const rc = await waitReceipt(hash, sleep, signal, fetchImpl);
      checkStopped(signal);
      if (rc?.success === true) {
        done++;
        if (step === 'deploy' && !counter && isAddr(rc.contractAddress)) counter = rc.contractAddress;
        ok(`✓ ${LABELS[step]}${step === 'deploy' && counter ? ` (${counter})` : ''}: ${ASENTUM.explorer}/tx/${hash}`);
      } else {
        warn(`✗ ${LABELS[step]} ${rc ? `chạy lỗi: ${rc.error || 'success=false'}` : 'chưa vào block sau 90s'}: ${ASENTUM.explorer}/tx/${hash}`);
        break;
      }
      if (i < plan.length - 1) {
        const w = randInt(3, boundedInt(params.maxDelaySec ?? 20, 20, 3, 300));
        log(`… nghỉ ${w}s giữa các giao dịch`);
        await sleep(w * 1000);
      }
    }

    log(`Xem nhiệm vụ và điều kiện XP hiện hành trên ${ASENTUM.dashboard}. Tool không bảo đảm XP/airdrop; self-transfer có thể không được tính.`);
    if (counter && !isAddr(params.counterAddress)) log(`Lưu lại địa chỉ contract để lần sau gọi bump(): ${counter}`);
    return { summary: `Asentum (S1): xong ${done}/${plan.length} giao dịch${counter ? ` · contract ${short(counter)}` : ''}.` };
  },
};
