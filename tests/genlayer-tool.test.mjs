import test from 'node:test';
import assert from 'node:assert/strict';
import tool from '../tools/genlayer-testnet-farm.mjs';
import { formatUnits } from '../src/rpc.mjs';

const ME = '0x19cb000000000000000000000000000000acd6ab';
const DEPLOYED_COUNTER = '0x422100000000000000000000000000000000c0de';

function fakeWallet({ gas = 5n * 10n ** 18n } = {}) {
  let chain = '0x1';
  let added = false;
  let n = 0;
  const sent = [];
  const ethereum = {
    async request({ method, params }) {
      switch (method) {
        case 'eth_requestAccounts':
          return [ME];
        case 'wallet_switchEthereumChain':
          if (!added) {
            const e = new Error('Unrecognized chain ID');
            e.code = 4902;
            throw e;
          }
          chain = params[0].chainId;
          return null;
        case 'wallet_addEthereumChain':
          assert.equal(params[0].chainId, '0x107d');
          assert.equal(params[0].rpcUrls[0], 'https://rpc.testnet-chain.genlayer.com');
          assert.equal(params[0].nativeCurrency.symbol, 'GEN');
          added = true;
          chain = params[0].chainId;
          return null;
        case 'eth_chainId':
          return chain;
        case 'eth_getBalance':
          return '0x' + (typeof gas === 'function' ? gas() : gas).toString(16);
        case 'eth_getTransactionCount':
          return '0x5';
        case 'eth_sendTransaction': {
          const tx = params[0];
          sent.push(tx);
          return '0x' + String(++n).padStart(64, '0');
        }
        case 'eth_getTransactionReceipt': {
          const last = sent.at(-1);
          return last && !last.to ? { status: '0x1', contractAddress: DEPLOYED_COUNTER } : { status: '0x1' };
        }
        default:
          throw new Error('unexpected ' + method);
      }
    },
  };
  return { ethereum, sent };
}

function ctxFor(ethereum, params = {}) {
  const logs = [];
  const p = { minActions: 2, maxActions: 4, maxDelaySec: 3, allowDeploy: true, counterAddress: '', waitFaucetSec: 0, ...params };
  return {
    logs,
    ctx: {
      params: p,
      ethereum,
      rpc: { formatUnits },
      sleep: async () => {},
      log: (m) => logs.push(['info', m]),
      ok: (m) => logs.push(['ok', m]),
      warn: (m) => logs.push(['warn', m]),
      error: (m) => logs.push(['error', m]),
    },
  };
}

test('Tool GenLayer: tự thêm mạng 4221, làm 2–4 giao dịch đa dạng (gửi GEN, memo, deploy & gọi Counter)', async () => {
  const kinds = new Set();
  for (let run = 0; run < 50; run++) {
    const w = fakeWallet();
    const { ctx } = ctxFor(w.ethereum);
    const out = await tool.run(ctx);
    assert.ok(w.sent.length >= 2 && w.sent.length <= 4, `số tx ${w.sent.length}`);
    assert.match(out.summary, /GenLayer Testnet \(S2\): xong \d\/\d giao dịch/);
    for (const tx of w.sent) {
      assert.equal(tx.from, ME);
      if (!tx.to) {
        assert.ok(tx.data.startsWith('0x6012600c'));
        kinds.add('deployCounter');
      } else if (tx.to === DEPLOYED_COUNTER) {
        assert.equal(tx.value, '0x0');
        kinds.add('callCounter');
      } else if (tx.to === ME && tx.data) {
        assert.ok(BigInt(tx.value) > 0n);
        kinds.add('memoPing');
      } else {
        assert.equal(tx.to, ME, `gửi tới địa chỉ lạ ${tx.to}`);
        assert.ok(BigInt(tx.value) > 0n);
        kinds.add('nativeSelf');
      }
    }
  }
  for (const k of ['nativeSelf', 'memoPing', 'deployCounter', 'callCounter']) {
    assert.ok(kinds.has(k), `chưa thấy loại hành động ${k}`);
  }
});

test('Tool GenLayer: thiếu GEN → chờ faucet về rồi tự farm tiếp', async () => {
  let reads = 0;
  const w = fakeWallet({ gas: () => (++reads >= 3 ? 10n ** 18n : 0n) });
  const { ctx, logs } = ctxFor(w.ethereum, { waitFaucetSec: 120 });
  const out = await tool.run(ctx);
  assert.ok(w.sent.length >= 2);
  assert.ok(logs.some(([lv, m]) => lv === 'ok' && m.includes('Đã nhận GEN từ faucet')));
  assert.match(out.summary, /xong/);
});

test('Tool GenLayer: hết gas và tắt chờ thì dừng, báo đúng link faucet chính thức', async () => {
  const w = fakeWallet({ gas: 10n ** 14n });
  const { ctx, logs } = ctxFor(w.ethereum, { waitFaucetSec: 0 });
  const out = await tool.run(ctx);
  assert.equal(w.sent.length, 0);
  assert.match(out.summary, /Thiếu GEN testnet/);
  assert.ok(logs.some(([lv, m]) => lv === 'warn' && m.includes('testnet-faucet.genlayer.foundation')));
});

test('Tool GenLayer: tắt allowDeploy thì không deploy contract mới', async () => {
  for (let run = 0; run < 30; run++) {
    const w = fakeWallet();
    const { ctx } = ctxFor(w.ethereum, { allowDeploy: false });
    await tool.run(ctx);
    assert.ok(w.sent.every((tx) => tx.to === ME));
  }
});
