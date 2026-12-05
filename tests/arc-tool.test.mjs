import test from 'node:test';
import assert from 'node:assert/strict';
import { Interface } from 'ethers';
import tool from '../tools/arc-testnet-farm.mjs';
import { formatUnits } from '../src/rpc.mjs';

const ME = '0x19cb000000000000000000000000000000acd6ab';
const USDC = '0x3600000000000000000000000000000000000000';
const EURC = '0x89B50855Aa3bE2F677cD6303Cec089B5F319D72a';
const erc20 = new Interface(['function transfer(address,uint256)', 'function approve(address,uint256)', 'function balanceOf(address) view returns (uint256)']);

// Ví MetaMask giả: lần đầu switch báo 4902 (chưa có mạng), sau đó add → switch OK
function fakeWallet({ gas = 25n * 10n ** 18n, eurc = 5_000_000n, usdc = 25_000_000n } = {}) {
  let chain = '0x1', added = false, n = 0;
  const sent = [], calls = [];
  const ethereum = {
    async request({ method, params }) {
      calls.push(method);
      switch (method) {
        case 'eth_requestAccounts': return [ME];
        case 'wallet_switchEthereumChain':
          if (!added) { const e = new Error('Unrecognized chain ID'); e.code = 4902; throw e; }
          chain = params[0].chainId; return null;
        case 'wallet_addEthereumChain':
          assert.equal(params[0].chainId, '0x4cef52');
          assert.equal(params[0].rpcUrls[0], 'https://rpc.testnet.arc.io');
          assert.equal(params[0].nativeCurrency.decimals, 18);
          added = true; chain = params[0].chainId; return null;
        case 'eth_chainId': return chain;
        case 'eth_getBalance': return '0x' + (typeof gas === 'function' ? gas() : gas).toString(16);
        case 'eth_getTransactionCount': return '0x7';
        case 'eth_call': {
          const [{ to, data }] = params;
          const [owner] = erc20.decodeFunctionData('balanceOf', data);
          assert.equal(owner.toLowerCase(), ME);
          return '0x' + (to.toLowerCase() === EURC.toLowerCase() ? eurc : usdc).toString(16).padStart(64, '0');
        }
        case 'eth_sendTransaction': sent.push(params[0]); return '0x' + String(++n).padStart(64, '0');
        case 'eth_getTransactionReceipt': return { status: '0x1' };
        default: throw new Error('unexpected ' + method);
      }
    },
  };
  return { ethereum, sent, calls };
}

function ctxFor(ethereum, params = {}) {
  const logs = [];
  const p = { minActions: 2, maxActions: 4, maxDelaySec: 3, allowDeploy: true, waitFaucetSec: 0, ...params };
  return {
    logs,
    ctx: {
      params: p, ethereum, rpc: { formatUnits },
      sleep: async () => {}, log: (m) => logs.push(['info', m]), ok: (m) => logs.push(['ok', m]),
      warn: (m) => logs.push(['warn', m]), error: (m) => logs.push(['error', m]),
    },
  };
}

test('Tool Arc: tự thêm mạng, làm 2–4 giao dịch hợp lệ, mọi giao dịch đều về chính ví', async () => {
  const kinds = new Set();
  for (let run = 0; run < 60; run++) {
    const w = fakeWallet();
    const { ctx } = ctxFor(w.ethereum);
    const out = await tool.run(ctx);
    assert.ok(w.sent.length >= 2 && w.sent.length <= 4, `số tx ${w.sent.length}`);
    assert.match(out.summary, /xong \d\/\d giao dịch/);
    for (const tx of w.sent) {
      assert.equal(tx.from, ME);
      if (!tx.to) { assert.ok(tx.data.startsWith('0x600a')); kinds.add('deploy'); continue; }
      if (tx.to === ME) { assert.ok(BigInt(tx.value) > 0n); kinds.add('nativeSelf'); continue; }
      assert.ok([USDC, EURC].includes(tx.to), `gửi tới địa chỉ lạ ${tx.to}`);
      const parsed = erc20.parseTransaction({ data: tx.data });
      if (parsed.name === 'transfer') {
        assert.equal(parsed.args[0].toLowerCase(), ME, 'transfer phải về chính ví');
        assert.ok(parsed.args[1] > 0n && parsed.args[1] <= 500_000n, `số lượng ${parsed.args[1]}`);
        kinds.add(tx.to === USDC ? 'usdcSelf' : 'eurcSelf');
      } else {
        assert.equal(parsed.name, 'approve');
        kinds.add('approve');
      }
    }
  }
  for (const k of ['nativeSelf', 'usdcSelf', 'eurcSelf', 'approve', 'deploy']) assert.ok(kinds.has(k), `chưa thấy ${k}`);
});

test('Tool Arc: thiếu gas → chờ faucet, token về giữa chừng thì tự farm tiếp', async () => {
  let reads = 0;
  const w = fakeWallet({ gas: () => (++reads >= 4 ? 20n * 10n ** 18n : 0n) }); // lần đọc thứ 4 mới có tiền
  const { ctx, logs } = ctxFor(w.ethereum, { waitFaucetSec: 300 });
  const out = await tool.run(ctx);
  assert.ok(w.sent.length >= 2, 'phải farm sau khi faucet về');
  assert.ok(logs.some(([lv, m]) => lv === 'ok' && m.includes('Đã nhận USDC từ faucet')));
  assert.match(out.summary, /xong/);
});

test('Tool Arc: hết gas và tắt chờ thì dừng, không gửi giao dịch và chỉ link faucet', async () => {
  const w = fakeWallet({ gas: 10n ** 17n });
  const { ctx, logs } = ctxFor(w.ethereum, { waitFaucetSec: 0 });
  const out = await tool.run(ctx);
  assert.equal(w.sent.length, 0);
  assert.match(out.summary, /Thiếu USDC/);
  assert.ok(logs.some(([lv, m]) => lv === 'warn' && m.includes('faucet.circle.com')));
});

test('Tool Arc: không có EURC thì không chuyển EURC; tắt deploy thì không deploy', async () => {
  for (let run = 0; run < 40; run++) {
    const w = fakeWallet({ eurc: 0n });
    const { ctx } = ctxFor(w.ethereum, { allowDeploy: false });
    await tool.run(ctx);
    assert.ok(w.sent.every((tx) => tx.to !== EURC && tx.to));
  }
});
