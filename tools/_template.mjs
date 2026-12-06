// File mẫu (bắt đầu bằng dấu "_" nên Airdpod sẽ bỏ qua khi quét).
// Copy file này hoặc dùng nút "+ Tạo Tool mới" trên giao diện / lệnh "npm run new-tool <ten-keo>".

export default {
  id: 'my-airdrop-tool',
  name: 'Tên hiển thị của Tool',
  category: 'Checker', // 'On-chain' | 'Radar' | 'Checker' | 'Automation'
  description: 'Mô tả ngắn công dụng của tool này.',
  // Ví ký: 'evm' | 'asentum' | 'none'. Tool đọc public address dùng 'none'.
  // Chỉ bật localSchedule nếu Node chạy không cần extension; cloudFarm cần backend riêng đã có.
  capabilities: { wallet: 'none', localSchedule: false },
  params: [
    { key: 'sampleText', label: 'Tham số chữ', type: 'text', default: 'hello' },
    { key: 'sampleNum', label: 'Tham số số', type: 'number', default: 10 },
    { key: 'sampleFlag', label: 'Bật tùy chọn', type: 'boolean', default: false },
  ],
  async run(ctx) {
    const { params, log, ok, sleep } = ctx;
    log(`Đang chạy với params: ${JSON.stringify(params)}`);
    await sleep(300);
    ok('Xử lý xong!');
    return { summary: 'Thành công' };
  },
};
