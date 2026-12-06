// Tool Auto-Farm cho kèo: GenLayer (Season 2) — GenLayer Testnet (Chain ID 4221, gas: GEN)
// ⚠️ CHI PHÍ: 🟡 Free có điều kiện — faucet GEN chỉ cấp 100 GEN/7 ngày cho ví đang GIỮ ≥ 0.01 ETH trên Ethereum mainnet
// (không bị trừ). Không có ETH mainnet thì làm Season 2 qua GenLayer Studio (Studionet, miễn phí) thay cho tool này.
// Chạy trực tiếp trên Web bằng MetaMask/Rabby (0 Private Key) + đã tích hợp Cloud Cron hằng ngày.
// Mỗi lần chạy làm 2–4 giao dịch NGẪU NHIÊN: gửi GEN cho chính mình, self-ping kèm calldata memo,
// deploy EVM Counter contract siêu nhỏ (30 bytes) và gọi tăng counter on-chain.
// Không vượt CAPTCHA, không gửi tài sản tới địa chỉ lạ — mọi giao dịch đều về chính ví của bạn.

const GENLAYER = {
  name: 'GenLayer Testnet',
  chainId: 4221,
  chainIdHex: '0x107d',
  rpcUrl: 'https://rpc.testnet-chain.genlayer.com',
  explorer: 'https://scan.testnet-chain.genlayer.com',
  faucet: 'https://testnet-faucet.genlayer.foundation',
  portal: 'https://portal.genlayer.foundation',
  studio: 'https://studio.genlayer.com',
  symbol: 'GEN',
};

// EVM Counter contract siêu nhỏ (30 bytes): mỗi lần gọi tăng biến đếm ở storage slot 0 và trả về giá trị mới
const COUNTER_CONTRACT_BYTECODE = '0x6012600c60003960126000f36000546001018060005560005260206000f3';

const toWeiHex = (amountGen) => {
  const [w, f = ''] = Number(amountGen).toFixed(18).split('.');
  const wei = BigInt(w + f.padEnd(18, '0').slice(0, 18));
  return `0x${wei.toString(16)}`;
};
const utf8ToHex = (text) =>
  '0x' + Array.from(new TextEncoder().encode(text), (b) => b.toString(16).padStart(2, '0')).join('');
const randFloat = (a, b) => a + Math.random() * (b - a);
const randInt = (a, b) => Math.floor(a + Math.random() * (b - a + 1));
const shuffle = (arr) => arr.map((v) => [Math.random(), v]).sort((x, y) => x[0] - y[0]).map((x) => x[1]);
const isAddress = (v) => /^0x[0-9a-fA-F]{40}$/.test(String(v || '').trim());

async function switchToGenLayer(ethereum, log) {
  try {
    await ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: GENLAYER.chainIdHex }] });
  } catch (err) {
    if (err?.code === 4902 || /unrecognized chain|not been added/i.test(err?.message || '')) {
      log('Chưa có GenLayer Testnet trong ví — đang tự thêm mạng (Chain ID 4221)...');
      await ethereum.request({
        method: 'wallet_addEthereumChain',
        params: [{
          chainId: GENLAYER.chainIdHex,
          chainName: GENLAYER.name,
          rpcUrls: [GENLAYER.rpcUrl],
          nativeCurrency: { name: 'GEN', symbol: GENLAYER.symbol, decimals: 18 },
          blockExplorerUrls: [GENLAYER.explorer],
        }],
      });
    } else {
      throw err;
    }
  }
  const cur = await ethereum.request({ method: 'eth_chainId' });
  if (Number(BigInt(cur)) !== GENLAYER.chainId) {
    throw new Error(`Ví đang ở chain ${Number(BigInt(cur))}, cần ${GENLAYER.chainId} (${GENLAYER.name}).`);
  }
}

async function waitReceipt(ethereum, hash, sleep, timeoutMs = 90_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const rc = await ethereum.request({ method: 'eth_getTransactionReceipt', params: [hash] });
    if (rc) return rc;
    await sleep(1500);
  }
  return null;
}

export default {
  id: 'genlayer-testnet-farm',
  name: '🚜 GenLayer Testnet (Season 2) — Auto Farm On-chain (MetaMask)',
  category: 'Auto-Farm',
  capabilities: { wallet: 'evm', browserOnly: true, cloudFarm: true },
  description:
    '🟡 Free có điều kiện: cần GEN testnet, mà faucet chỉ cấp 100 GEN/7 ngày cho ví đang giữ ≥ 0.01 ETH mainnet (không bị trừ). Tool tự thêm/chuyển MetaMask sang GenLayer Testnet (Chain ID 4221) rồi làm 2–4 giao dịch ngẫu nhiên: gửi GEN cho chính mình, self-ping kèm memo, deploy & gọi EVM Counter contract. Không có ETH mainnet → làm Season 2 trên GenLayer Studio (miễn phí). Điểm Season 2 chủ yếu đến từ đóng góp thật trên Portal.',
  params: [
    { key: 'minActions', label: 'Số giao dịch tối thiểu mỗi lần chạy', type: 'number', default: 2 },
    { key: 'maxActions', label: 'Số giao dịch tối đa mỗi lần chạy', type: 'number', default: 4 },
    { key: 'maxDelaySec', label: 'Nghỉ ngẫu nhiên tối đa giữa 2 giao dịch (giây)', type: 'number', default: 20 },
    { key: 'allowDeploy', label: 'Cho phép deploy & gọi EVM Counter contract nhỏ', type: 'boolean', default: true },
    { key: 'counterAddress', label: 'Địa chỉ Counter contract đã deploy trước đó (tùy chọn, để trống tự tạo)', type: 'text', default: '' },
    { key: 'waitFaucetSec', label: 'Thiếu gas GEN: chờ faucet về rồi farm tiếp (giây, 0 = không chờ)', type: 'number', default: 300 },
  ],

  async run(ctx) {
    const { params, ethereum, rpc, log, ok, warn, sleep } = ctx;
    if (!ethereum) throw new Error('Hãy mở web trên trình duyệt có MetaMask/Rabby và bấm "🦊 Kết nối MetaMask" trước.');

    const accounts = await ethereum.request({ method: 'eth_requestAccounts' });
    const me = accounts?.[0];
    if (!me) throw new Error('Không lấy được địa chỉ ví.');
    log(`Ví: ${me.slice(0, 8)}…${me.slice(-6)} | Mục tiêu: ${GENLAYER.name} (Chain ID ${GENLAYER.chainId} · Season 2)`);

    await switchToGenLayer(ethereum, log);
    ok(`Đã sẵn sàng trên ${GENLAYER.name}.`);

    const minGas = 0.002;
    const readGas = async () => Number(rpc.formatUnits(await ethereum.request({ method: 'eth_getBalance', params: [me, 'latest'] }), 18, 6));
    let gas = await readGas();
    if (gas < minGas) {
      const waitSec = Math.max(0, Math.min(900, Number(params.waitFaucetSec) || 0));
      warn(`Sắp hết GEN testnet (${gas} GEN, cần ≥ ${minGas}). Xin tại ${GENLAYER.faucet}: 100 GEN / 7 ngày, ví ${me} phải đang GIỮ ≥ 0.01 ETH trên Ethereum mainnet (không bị trừ).`);
      log(`Không có ETH mainnet? Làm Season 2 miễn phí trên ${GENLAYER.studio} (Studionet, không cần token) và nộp đóng góp ở ${GENLAYER.portal} — đó mới là phần ra điểm.`);
      if (!waitSec) return { summary: `Thiếu GEN testnet trên GenLayer (${gas} GEN)` };
      log(`Tip: bấm nút "💧 GenLayer Faucet" ở Bước 2 (địa chỉ đã copy sẵn). Tool tự chờ tối đa ${waitSec}s, GEN về là farm luôn.`);
      const deadline = Date.now() + waitSec * 1000;
      let n = 0;
      while (gas < minGas && Date.now() < deadline) {
        await sleep(6000);
        gas = await readGas();
        if (++n % 5 === 0) log(`… vẫn đang chờ faucet (${Math.round((deadline - Date.now()) / 1000)}s còn lại, số dư ${gas} GEN)`);
      }
      if (gas < minGas) return { summary: `Thiếu GEN testnet trên GenLayer (${gas} GEN) — chưa thấy faucet về sau ${waitSec}s` };
      ok(`💧 Đã nhận GEN từ faucet (số dư ${gas} GEN) — bắt đầu farm!`);
    }

    const nonceHex = await ethereum.request({ method: 'eth_getTransactionCount', params: [me, 'latest'] });
    const txBefore = Number(BigInt(nonceHex || '0x0'));
    log(`Số dư GEN: ${gas} GEN | Tổng tx GenLayer trước khi farm: ${txBefore}`);

    let activeCounter = isAddress(params.counterAddress) ? String(params.counterAddress).trim() : '';
    const today = new Date().toISOString().slice(0, 10);

    const lo = Math.max(1, Math.min(6, Number(params.minActions) || 2));
    const hi = Math.max(lo, Math.min(6, Number(params.maxActions) || 4));
    const count = randInt(lo, hi);

    // Xây kế hoạch đa dạng: nếu chưa có counterAddress & allowDeploy=true thì có cơ hội deploy → gọi counter ngay sau đó
    const wantDeploy = Boolean(params.allowDeploy) && (!activeCounter || Math.random() < 0.25);
    const basePool = ['nativeSelf', 'nativeSelf', 'memoPing', 'memoPing'];
    if (activeCounter) basePool.push('callCounter', 'callCounter');
    else if (wantDeploy) basePool.push('deployCounter');

    const plan = [];
    for (const k of shuffle(basePool)) {
      if (plan.length >= count) break;
      if (!plan.includes(k) || k === 'nativeSelf' || k === 'memoPing') plan.push(k);
    }
    // Nếu kế hoạch có deployCounter và còn chỗ (hoặc chưa có callCounter), chèn callCounter ngay sau deploy để tạo tương tác contract thật
    const deployIdx = plan.indexOf('deployCounter');
    if (deployIdx >= 0 && !plan.includes('callCounter')) {
      if (plan.length < hi) plan.splice(deployIdx + 1, 0, 'callCounter');
      else if (deployIdx < plan.length - 1) plan[deployIdx + 1] = 'callCounter';
    }

    const LABELS = {
      nativeSelf: 'Gửi GEN cho chính mình',
      memoPing: 'Self-ping kèm memo Season 2',
      deployCounter: 'Deploy EVM Counter contract nhỏ',
      callCounter: 'Gọi tăng Counter contract (+1 on-chain)',
    };
    log(`Kế hoạch hôm nay (${plan.length} giao dịch): ${plan.map((k) => LABELS[k]).join(' → ')}`);

    let done = 0;
    for (let i = 0; i < plan.length; i++) {
      const step = plan[i];
      if (step === 'callCounter' && !activeCounter) {
        log(`${i + 1}/${plan.length} Bỏ qua gọi Counter vì chưa có địa chỉ contract.`);
        continue;
      }

      let txParams;
      if (step === 'nativeSelf') {
        const amt = Math.min(randFloat(0.0001, 0.002), gas / 20);
        txParams = { from: me, to: me, value: toWeiHex(Math.max(0.00001, amt)) };
      } else if (step === 'memoPing') {
        const amt = Math.min(randFloat(0.00005, 0.0005), gas / 40);
        const memo = `genlayer:s2:${today}:${randInt(1000, 9999)}`;
        txParams = { from: me, to: me, value: toWeiHex(Math.max(0.00001, amt)), data: utf8ToHex(memo) };
      } else if (step === 'deployCounter') {
        txParams = { from: me, data: COUNTER_CONTRACT_BYTECODE };
      } else {
        txParams = { from: me, to: activeCounter, value: '0x0', data: '0x' };
      }

      log(`${i + 1}/${plan.length} Mở ví xác nhận: ${LABELS[step]}...`);
      const hash = await ethereum.request({ method: 'eth_sendTransaction', params: [txParams] });
      const rc = await waitReceipt(ethereum, hash, sleep);
      if (rc && rc.status === '0x1') {
        done++;
        if (step === 'deployCounter' && isAddress(rc.contractAddress)) {
          activeCounter = rc.contractAddress;
          ok(`✓ ${LABELS[step]} (${activeCounter}): ${GENLAYER.explorer}/tx/${hash}`);
        } else {
          ok(`✓ ${LABELS[step]}: ${GENLAYER.explorer}/tx/${hash}`);
        }
      } else {
        warn(`✗ ${LABELS[step]} ${rc ? 'bị revert' : 'chưa xác nhận sau 90s'}: ${GENLAYER.explorer}/tx/${hash}`);
        break;
      }

      if (i < plan.length - 1) {
        const w = randInt(3, Math.max(3, Number(params.maxDelaySec) || 20));
        log(`… nghỉ ${w}s cho giống người thật`);
        await sleep(w * 1000);
      }
    }

    log(`💡 Nhắc Season 2: Ngoài tx on-chain hằng ngày, nhớ liên kết ví & nộp đóng góp thật (Intelligent Contract / bài viết) tại ${GENLAYER.portal} và ${GENLAYER.studio}.`);
    return {
      summary: `GenLayer Testnet (S2): xong ${done}/${plan.length} giao dịch (tổng ~${txBefore + done} tx)${activeCounter ? ` · Counter ${activeCounter.slice(0, 10)}…` : ''}.`,
    };
  },
};
