import test from 'node:test';
import assert from 'node:assert/strict';
import tool from '../tools/asentum-testnet-farm.mjs';

const ME = '0x4242424242424242424242424242424242424242';
// Địa chỉ ví dụ công khai trong tài liệu SDK Asentum.
const ASE1 = 'ase1424242424242424242424242424242426ymt48';
const COUNTER = '0x1111111111111111111111111111111111111111';
const HASH = '0x' + 'ab'.repeat(32);
function fixture(options = {}, params = {}) {
  const sent = [], logs = [], reads = [];
  const controller = new AbortController();
  let balanceReads = 0;
  const wallet = {
    connect: async () => ({ address: options.address || ME }),
    getAddress: async () => options.active || options.address || ME,
    sendTransfer: async (p) => { sent.push(['transfer', p]); return { txHash: HASH }; },
    deployContract: async (p) => { sent.push(['deploy', p]); return { txHash: HASH, contractAddress: COUNTER }; },
    callContract: async (p) => { sent.push(['call', p]); return { txHash: HASH }; },
    ...options.wallet,
  };
  const ctx = {
    params: Object.fromEntries(tool.params.map((p) => [p.key, p.default])),
    asentum: wallet, signal: controller.signal,
    fetch: async (url, init) => {
      reads.push(url);
      assert.ok(init.signal);
      let result;
      if (url.endsWith('/chain')) result = { chainId: options.chain || '1423' };
      else if (url.includes('/balance/')) result = { balance: String(options.balance?.(++balanceReads) ?? 5n * 10n ** 18n), nonce: 3 };
      else if (url.includes('/receipts/')) result = options.receipt || { blockNumber: '123', success: true };
      else throw Error('Unexpected URL ' + url);
      return { ok: true, json: async () => result };
    },
    sleep: async () => { if (controller.signal.aborted) throw Error('Đã dừng bởi người dùng'); },
    log: (m) => logs.push(['info', m]), ok: (m) => logs.push(['ok', m]), warn: (m) => logs.push(['warn', m]),
  };
  Object.assign(ctx.params, { waitFaucetSec: 0 }, params);
  return { ctx, sent, logs, reads, controller, wallet };
}

test('Asentum: mặc định chỉ tự gửi ASE test qua ví, không dùng EVM provider', async () => {
  const f = fixture();
  const r = await tool.run(f.ctx);
  assert.ok(f.sent.length >= 2 && f.sent.length <= 4);
  for (const [kind, p] of f.sent) {
    assert.equal(kind, 'transfer'); assert.equal(p.to, ME);
    assert.match(p.amount, /^\d+$/);
    assert.ok(BigInt(p.amount) >= 10n ** 15n && BigInt(p.amount) <= 10n ** 17n);
  }
  assert.match(r.summary, /xong [2-4]\/[2-4]/);
});
test('Asentum: địa chỉ ase1 phải đúng checksum và chuyển về hex khi đọc RPC', async () => {
  const f = fixture({ address: ASE1 }, { minActions: 1, maxActions: 1 });
  await tool.run(f.ctx);
  assert.match(f.sent[0][1].to, /^0x[0-9a-f]{40}$/);
  assert.ok(f.reads.some((url) => url.endsWith('/balance/' + f.sent[0][1].to)));
  const bad = fixture({}, { recipient: ASE1.slice(0, -1) + 'q' });
  await assert.rejects(tool.run(bad.ctx), /không hợp lệ/);
});
test('Asentum: không dùng được ví EVM thay Asentum Wallet', async () => {
  const f = fixture(); delete f.ctx.asentum;
  f.ctx.ethereum = { request: () => assert.fail('Không được gọi EVM wallet') };
  await assert.rejects(tool.run(f.ctx), /Chưa thấy ví Asentum/);
});
test('Asentum: sai chain hoặc sai địa chỉ phải dừng trước kết nối/ký', async () => {
  for (const params of [{ recipient: 'ase1bad' }, { counterAddress: 'not-an-address' }]) {
    const f = fixture({}, params);
    f.wallet.connect = () => assert.fail('Không được mở ví với input sai');
    await assert.rejects(tool.run(f.ctx), /không hợp lệ/); assert.equal(f.sent.length, 0);
  }
  const f = fixture({ chain: '1' });
  await assert.rejects(tool.run(f.ctx), /chain 1423/); assert.equal(f.sent.length, 0);
});
test('Asentum: receipt thiếu success hoặc success=false không được tính thành công', async () => {
  for (const receipt of [{ blockNumber: '5' }, { blockNumber: '5', success: false }]) {
    const f = fixture({ receipt }); const r = await tool.run(f.ctx);
    assert.equal(f.sent.length, 1); assert.match(r.summary, /xong 0\//);
    assert.equal(f.logs.filter(([level]) => level === 'ok').length, 0);
  }
});
test('Asentum: giữ mức dự phòng, thiếu gas không gửi; số dư giảm thì dừng', async () => {
  const empty = fixture({ balance: () => 0n });
  assert.match((await tool.run(empty.ctx)).summary, /Thiếu ASE/); assert.equal(empty.sent.length, 0);
  const f = fixture({ balance: (n) => n <= 2 ? 5n * 10n ** 18n : 0n }, { minActions: 4, maxActions: 4 });
  const r = await tool.run(f.ctx); assert.equal(f.sent.length, 1); assert.match(r.summary, /xong 1\/4/);
});
test('Asentum: deploy/call không vượt giới hạn giao dịch kể cả input số lẻ', async () => {
  const random = Math.random;
  Math.random = () => 0; // đưa deploy vào pool, kế hoạch deterministic
  try {
    for (const count of [1, 2, 4, 6, 6.9]) {
      const f = fixture({}, { minActions: count, maxActions: count, allowDeploy: true });
      await tool.run(f.ctx); assert.equal(f.sent.length, Math.floor(count));
      if (count >= 4) assert.ok(f.sent.some(([k]) => k === 'deploy'));
      if (count >= 6) assert.ok(f.sent.some(([k]) => k === 'call'));
    }
  } finally { Math.random = random; }
});
test('Asentum: không gọi counter nhận từ receipt.recipient', async () => {
  const f = fixture({ wallet: { deployContract: async () => ({ txHash: HASH }) }, receipt: { blockNumber: 1, success: true, recipient: COUNTER } }, { minActions: 6, maxActions: 6, allowDeploy: true });
  const random = Math.random; Math.random = () => 0;
  try { await tool.run(f.ctx); assert.ok(!f.sent.some(([k]) => k === 'call')); }
  finally { Math.random = random; }
});
test('Asentum: dừng khi đổi tài khoản, không gửi đến địa chỉ cũ', async () => {
  const f = fixture({ active: COUNTER });
  await assert.rejects(tool.run(f.ctx), /Tài khoản ví đã thay đổi/); assert.equal(f.sent.length, 0);
});
test('Asentum: hủy khi đang chờ popup trả về ngay, không gửi tiếp', async () => {
  const f = fixture({ wallet: { connect: () => new Promise(() => {}) } });
  const running = tool.run(f.ctx);
  setTimeout(() => f.controller.abort(), 10);
  await assert.rejects(running, /Đã dừng/); assert.equal(f.sent.length, 0);
});
test('Asentum: signal hủy sẵn không kết nối ví hoặc gọi mạng', async () => {
  const f = fixture(); f.controller.abort();
  await assert.rejects(tool.run(f.ctx), /Đã dừng/); assert.equal(f.reads.length, 0);
});
