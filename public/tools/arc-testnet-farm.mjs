// Tool Auto-Farm cho kèo: Arc (Circle) — Arc Testnet (Free 0$, Chain ID 5042002)
// Chạy trên Web bằng MetaMask/Rabby (0 Private Key). Gas trên Arc trả bằng USDC testnet (faucet.circle.com).
// Mỗi lần chạy làm 2–4 hành động NGẪU NHIÊN: gửi USDC cho chính mình, chuyển USDC/EURC (ERC-20),
// approve, thỉnh thoảng deploy contract nhỏ. Có chờ xác nhận từng giao dịch và nghỉ ngẫu nhiên giữa chừng.
// Không vượt captcha, không gửi tiền tới địa chỉ lạ — mọi giao dịch đều về chính ví của bạn.

const ARC = {
  name: 'Arc Testnet',
  chainId: 5042002,
  chainIdHex: '0x4cef52',
  rpcUrl: 'https://rpc.testnet.arc.io',
  explorer: 'https://explorer.testnet.arc.io',
  faucet: 'https://faucet.circle.com',
  docs: 'https://docs.arc.io/integrate/connect-to-arc',
  // Native USDC dùng 18 decimals cho gas; giao diện ERC-20 của USDC dùng 6 decimals
  usdc: { address: '0x3600000000000000000000000000000000000000', decimals: 6 },
  eurc: { address: '0x89B50855Aa3bE2F677cD6303Cec089B5F319D72a', decimals: 6 },
};
// Contract siêu nhỏ: gọi gì cũng trả về 42 — để có giao dịch "deploy contract"
const TINY_CONTRACT = '0x600a600c600039600a6000f3602a60005260206000f3';

const SEL = { transfer: 'a9059cbb', approve: '095ea7b3', balanceOf: '70a08231' };
const pad32 = (hexNo0x) => hexNo0x.padStart(64, '0');
const addrArg = (a) => pad32(a.toLowerCase().replace(/^0x/, ''));
const toUnits = (amount, decimals) => {
  const [w, f = ''] = Number(amount).toFixed(decimals).split('.');
  return BigInt(w + f.padEnd(decimals, '0').slice(0, decimals));
};
const hex = (big) => `0x${big.toString(16)}`;
const randFloat = (a, b) => a + Math.random() * (b - a);
const randInt = (a, b) => Math.floor(a + Math.random() * (b - a + 1));
const shuffle = (arr) => arr.map((v) => [Math.random(), v]).sort((x, y) => x[0] - y[0]).map((x) => x[1]);

async function switchToArc(ethereum, log) {
  try {
    await ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: ARC.chainIdHex }] });
  } catch (err) {
    if (err?.code === 4902 || /unrecognized chain|not been added/i.test(err?.message || '')) {
      log('Chưa có Arc Testnet trong ví — đang tự thêm mạng...');
      await ethereum.request({
        method: 'wallet_addEthereumChain',
        params: [{
          chainId: ARC.chainIdHex,
          chainName: ARC.name,
          rpcUrls: [ARC.rpcUrl],
          nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
          blockExplorerUrls: [ARC.explorer],
        }],
      });
    } else {
      throw err;
    }
  }
  const cur = await ethereum.request({ method: 'eth_chainId' });
  if (Number(BigInt(cur)) !== ARC.chainId) throw new Error(`Ví đang ở chain ${Number(BigInt(cur))}, cần ${ARC.chainId} (Arc Testnet).`);
}

async function tokenBalance(ethereum, token, owner) {
  try {
    const out = await ethereum.request({
      method: 'eth_call',
      params: [{ to: token.address, data: `0x${SEL.balanceOf}${addrArg(owner)}` }, 'latest'],
    });
    return BigInt(out && out !== '0x' ? out : '0x0');
  } catch {
    return 0n;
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
  id: 'arc-testnet-farm',
  name: '🚜 Arc Testnet (Circle) — Auto Farm On-chain (MetaMask)',
  category: 'Auto-Farm',
  capabilities: { wallet: 'evm', browserOnly: true, cloudFarm: true },
  description:
    'Tự thêm/chuyển MetaMask sang Arc Testnet (gas bằng USDC, Free 0$), rồi làm 2–4 giao dịch ngẫu nhiên: gửi USDC cho chính mình, chuyển USDC/EURC, approve, thỉnh thoảng deploy contract nhỏ. Cloud Cron hằng ngày đã có sẵn trong workflow Cloud Auto-Farm.',
  params: [
    { key: 'minActions', label: 'Số giao dịch tối thiểu mỗi lần chạy', type: 'number', default: 2 },
    { key: 'maxActions', label: 'Số giao dịch tối đa mỗi lần chạy', type: 'number', default: 4 },
    { key: 'maxDelaySec', label: 'Nghỉ ngẫu nhiên tối đa giữa 2 giao dịch (giây)', type: 'number', default: 20 },
    { key: 'allowDeploy', label: 'Cho phép thỉnh thoảng deploy contract nhỏ (~20% số lần)', type: 'boolean', default: true },
    { key: 'waitFaucetSec', label: 'Thiếu gas: chờ token từ faucet về rồi farm tiếp (giây, 0 = không chờ)', type: 'number', default: 300 },
  ],

  async run(ctx) {
    const { params, ethereum, rpc, log, ok, warn, sleep } = ctx;
    if (!ethereum) throw new Error('Hãy mở web trên trình duyệt có MetaMask/Rabby và bấm "🦊 Kết nối MetaMask" trước.');

    const accounts = await ethereum.request({ method: 'eth_requestAccounts' });
    const me = accounts?.[0];
    if (!me) throw new Error('Không lấy được địa chỉ ví.');
    log(`Ví: ${me.slice(0, 8)}…${me.slice(-6)} | Mục tiêu: ${ARC.name} (Chain ID ${ARC.chainId})`);

    await switchToArc(ethereum, log);
    ok(`Đã sẵn sàng trên ${ARC.name}.`);

    const readGas = async () => Number(rpc.formatUnits(await ethereum.request({ method: 'eth_getBalance', params: [me, 'latest'] }), 18, 6));
    let gas = await readGas();
    if (gas < 1) {
      const waitSec = Math.max(0, Math.min(900, Number(params.waitFaucetSec) || 0));
      warn(`Sắp hết USDC testnet (${gas}). Xin miễn phí tại ${ARC.faucet} → Network "Arc Testnet" → thẻ USDC → dán địa chỉ ${me} → Send.`);
      if (!waitSec) return { summary: `Thiếu USDC testnet trên Arc (${gas} USDC)` };
      log(`Tip: bấm "💧 Xin gas 1-bấm" ở Bước 2 (copy ví + mở faucet). Tool sẽ tự chờ tối đa ${waitSec}s, token về là farm luôn.`);
      const deadline = Date.now() + waitSec * 1000;
      let n = 0;
      while (gas < 1 && Date.now() < deadline) {
        await sleep(6000);
        gas = await readGas();
        if (++n % 5 === 0) log(`… vẫn đang chờ faucet (${Math.round((deadline - Date.now()) / 1000)}s còn lại, số dư ${gas} USDC)`);
      }
      if (gas < 1) return { summary: `Thiếu USDC testnet trên Arc (${gas} USDC) — chưa thấy faucet về sau ${waitSec}s` };
      ok(`💧 Đã nhận USDC từ faucet (số dư ${gas}) — bắt đầu farm!`);
    }

    const [nonceHex, usdcRaw, eurcRaw] = await Promise.all([
      ethereum.request({ method: 'eth_getTransactionCount', params: [me, 'latest'] }),
      tokenBalance(ethereum, ARC.usdc, me),
      tokenBalance(ethereum, ARC.eurc, me),
    ]);
    const eurc = Number(rpc.formatUnits(eurcRaw, 6, 4));
    const usdc20 = Number(rpc.formatUnits(usdcRaw, 6, 4));
    const txBefore = Number(BigInt(nonceHex || '0x0'));
    log(`Gas USDC: ${gas} | USDC (ERC-20): ${usdc20} | EURC: ${eurc} | Tổng tx trước khi farm: ${txBefore}`);
    if (eurc <= 0.05) log(`Mẹo: xin thêm EURC ở ${ARC.faucet} để tool có thêm loại giao dịch chuyển EURC.`);

    const actions = {
      nativeSelf: {
        label: 'Gửi USDC cho chính mình',
        tx: () => ({ from: me, to: me, value: hex(toUnits(randFloat(0.001, 0.02), 18)) }),
      },
      usdcSelf: {
        label: 'Chuyển USDC (ERC-20) cho chính mình',
        enabled: usdc20 > 0.05,
        tx: () => ({ from: me, to: ARC.usdc.address, value: '0x0', data: `0x${SEL.transfer}${addrArg(me)}${pad32(toUnits(randFloat(0.01, Math.min(0.2, usdc20 / 4)), 6).toString(16))}` }),
      },
      usdcApprove: {
        label: 'Approve USDC',
        tx: () => ({ from: me, to: ARC.usdc.address, value: '0x0', data: `0x${SEL.approve}${addrArg(ARC.eurc.address)}${pad32(toUnits(randFloat(0.1, 1), 6).toString(16))}` }),
      },
      eurcSelf: {
        label: 'Chuyển EURC cho chính mình',
        enabled: eurc > 0.05,
        tx: () => ({ from: me, to: ARC.eurc.address, value: '0x0', data: `0x${SEL.transfer}${addrArg(me)}${pad32(toUnits(randFloat(0.01, Math.min(0.5, eurc / 2)), 6).toString(16))}` }),
      },
      deploy: {
        label: 'Deploy contract nhỏ',
        enabled: params.allowDeploy && Math.random() < 0.2,
        tx: () => ({ from: me, data: TINY_CONTRACT }),
      },
    };

    const weights = ['nativeSelf', 'nativeSelf', 'usdcSelf', 'usdcSelf', 'usdcApprove', 'eurcSelf', 'eurcSelf', 'deploy'];
    const pool = weights.filter((k) => actions[k].enabled !== false);
    const lo = Math.max(1, Math.min(6, Number(params.minActions) || 2));
    const hi = Math.max(lo, Math.min(6, Number(params.maxActions) || 4));
    const count = randInt(lo, hi);
    const plan = [];
    for (const k of shuffle(pool)) {
      if (plan.length >= count) break;
      if (!plan.includes(k) || k === 'nativeSelf' || k === 'usdcSelf') plan.push(k);
    }
    log(`Kế hoạch hôm nay (${plan.length} giao dịch): ${plan.map((k) => actions[k].label).join(' → ')}`);

    let done = 0;
    for (let i = 0; i < plan.length; i++) {
      const a = actions[plan[i]];
      log(`${i + 1}/${plan.length} Mở ví xác nhận: ${a.label}...`);
      const hash = await ethereum.request({ method: 'eth_sendTransaction', params: [a.tx()] });
      const rc = await waitReceipt(ethereum, hash, sleep);
      if (rc && rc.status === '0x1') {
        done++;
        ok(`✓ ${a.label}: ${ARC.explorer}/tx/${hash}`);
      } else {
        warn(`✗ ${a.label} ${rc ? 'bị revert' : 'chưa xác nhận sau 90s'}: ${ARC.explorer}/tx/${hash}`);
        break;
      }
      if (i < plan.length - 1) {
        const w = randInt(3, Math.max(3, Number(params.maxDelaySec) || 20));
        log(`… nghỉ ${w}s cho giống người thật`);
        await sleep(w * 1000);
      }
    }

    return { summary: `Arc Testnet: xong ${done}/${plan.length} giao dịch (tổng ~${txBefore + done} tx).` };
  },
};
