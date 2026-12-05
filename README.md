# 🪂 Airdpod — Trung tâm Săn & Cày Airdrop Free

**Airdpod** là công cụ chạy cục bộ (local-first, 0 dependency ngoài, chạy trực tiếp bằng Node.js >= 20) giúp bạn săn kèo airdrop free (Testnet, Points, Quest, DePIN), quản lý nhiệm vụ hằng ngày, theo dõi hoạt động ví on-chain và tích hợp khung viết **Tool Plugin** riêng cho từng kèo.

## Tính năng chính
- **Daily Checklist & Streak:** Nhắc nhiệm vụ hằng ngày/tuần, tự reset sang ngày mới, mở hàng loạt link chưa làm chỉ với 1 bấm.
- **Quản lý kèo Airdrop:** Lưu chi tiết kèo, độ ưu tiên, link App / Faucet / Docs, danh sách task theo từng dự án.
- **Ví & On-chain (Read-only):** Theo dõi số dư và tổng số giao dịch (`tx count`) của ví phụ/testnet trên nhiều mạng EVM Testnet & Solana Devnet qua JSON-RPC công khai. Cho phép tự thêm bất kỳ RPC Testnet mới nào.
- **Tool Runner (`tools/*.mjs`):**
  - Tự động quét & hot-reload mọi plugin `.mjs` đặt trong thư mục `tools/`.
  - Giao diện tự sinh form nhập tham số, chạy realtime có **Live Log Terminal (SSE)**, dừng chạy giữa chừng và hẹn giờ tự chạy định kỳ.
  - Tạo nhanh khung tool mới cho từng kèo trực tiếp từ Web UI hoặc CLI.
- **Radar Kèo Free:** Quét dự án chưa phát hành token (tokenless) từ DeFiLlama API + danh mục Faucet testnet miễn phí.

## Khởi chạy nhanh
```bash
cd Airdpod
npm start
```
Sau đó mở trình duyệt tại: **http://127.0.0.1:3737**

## Dùng CLI & Tạo Tool mới cho từng kèo
```bash
# Xem danh sách tool hiện có
npm run cli -- list

# Chạy 1 tool từ terminal
npm run cli -- run daily-briefing

# Tạo nhanh file plugin mới trong tools/<slug>.mjs
# kind: checker | testnet-rpc | alert
npm run new-tool -- monad-check testnet-rpc
```

Mỗi file trong `tools/*.mjs` có cấu trúc cực gọn:
```js
export default {
  id: 'my-tool',
  name: 'Tên hiển thị',
  category: 'Checker',
  description: 'Mô tả ngắn',
  params: [
    { key: 'url', label: 'API URL', type: 'text', default: 'https://...' }
  ],
  async run(ctx) {
    ctx.log('Đang chạy...');
    ctx.ok('Xong!');
    return { summary: 'Hoàn tất' };
  }
};
```

## Thông báo Telegram / Discord (tùy chọn)
Copy `.env.example` thành `.env` rồi điền `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` hoặc `DISCORD_WEBHOOK_URL`.

## Tích hợp Auto Dò Kèo trên GitHub Pages (Miễn phí 0$)
Dự án đã có sẵn workflow [`.github/workflows/pages.yml`](.github/workflows/pages.yml):
1. Đẩy thư mục `Airdpod` lên một repo GitHub nhánh `main`.
2. Vào **Settings → Pages → Build and deployment → Source** chọn **GitHub Actions**.
3. Workflow sẽ tự động chạy `npm run discover` **mỗi 6 giờ** (hoặc bấm **Run workflow** bất cứ lúc nào) để quét các dự án chưa ra token + dự án vừa gọi vốn, chấm điểm **Tier S / A / B**, xuất ra `public/data/radar-feed.json` và deploy thẳng lên GitHub Pages.

Trên trang GitHub Pages, bạn có thể mở bằng máy tính hoặc điện thoại để:
- Xem bảng **Radar & Auto Dò Kèo** tự cập nhật 6 giờ/lần.
- Theo dõi danh sách kèo & Daily Checklist (lưu cục bộ trên trình duyệt `localStorage`, xuất backup JSON được).
- Bấm **"🛠️ Đề xuất Tool"** ở bất kỳ kèo nào để copy sẵn **Prompt chuẩn** (gửi cho AI viết ngay plugin `tools/<slug>.mjs`) hoặc mở **GitHub Issue** 1 bấm.

## Đồng bộ đa máy bằng tài khoản Google (Firebase — 0$)
Bấm nút **☁️ Đồng bộ Google** ở góc phải thanh tiêu đề để xem hướng dẫn 4 bước hoặc dán sẵn vào `public/firebase-config.js`:
1. Tạo project miễn phí tại [Firebase Console](https://console.firebase.google.com/).
2. Bật **Authentication → Google** và thêm domain GitHub Pages (`<username>.github.io`) vào **Authorized domains**.
3. Tạo **Firestore Database** và dán nội dung [`firestore.rules`](firestore.rules) vào tab **Rules → Publish**.
4. Copy `firebaseConfig` vào `public/firebase-config.js` (hoặc dán thẳng trên giao diện web) → bấm **Đăng nhập Google** để đồng bộ realtime giữa Windows, Linux và điện thoại!

## Cloud Auto-Farm Testnet (Miễn phí trên GitHub Actions) & Theo dõi Publish Token (TGE)
- **Theo dõi Publish Token (TGE):** Workflow `pages.yml` chạy `npm run watch:tge` mỗi 6 giờ để kiểm tra các dự án trong [`config/free-testnets.json`](config/free-testnets.json) (Ink, Base, Soneium, Abstract, Arc, GIWA, Tydro…). Khi phát hiện dự án chuyển từ chưa có token sang **đã Publish Token**, hệ thống cập nhật trực tiếp lên tab Radar và gửi cảnh báo Telegram/Discord nếu bạn đã gắn secret.
- **Cloud Auto-Farm Testnet hằng ngày (08:00–10:30 sáng VN, giờ ngẫu nhiên):** Workflow [`.github/workflows/daily-farm.yml`](.github/workflows/daily-farm.yml) chạy `npm run farm:cloud` mỗi ngày:
  - Mặc định farm các mạng có `cloudFarm: true` trong `config/free-testnets.json`: **Arc Testnet, GIWA Sepolia, Ink Sepolia, Base Sepolia**. Muốn chạy mạng khác thì điền ID vào ô `testnet_ids` khi bấm Run workflow. Chỉ cho phép chainId testnet đã xác minh, **chặn tuyệt đối Mainnet**.
  - Mỗi mạng làm **2–4 hành động ngẫu nhiên** (gửi cho chính mình, wrap/unwrap WETH, approve, chuyển ERC-20, thỉnh thoảng deploy contract nhỏ), số tiền và thời gian nghỉ giữa các giao dịch đều ngẫu nhiên, khoảng 12% số ngày tự nghỉ từng mạng, mỗi giao dịch thử lại 1 lần. Mạng nào sắp hết gas sẽ được báo kèm link faucet (Telegram + trên web).
  - **Faucet cấu hình 1 chỗ — `config/faucets.json`:** mọi faucet của mọi kèo nằm trong file này (link, lượng nhận, bao lâu xin lại, có captcha không, cách tự xin nếu có). Web (💧 Faucet Hub trên tab Radar + bước 2 của Tool Studio) và Cloud Farm đều đọc chung file này. **Thêm kèo mới = thêm 1 mục vào file, không sửa code, không thêm secret.**
  - **Faucet tự động:** faucet có RPC công khai (vd Tempo `tempo_fundAddress`) nhận thẳng bằng nút ⚡, không captcha, không key. Faucet có API chính thức của provider (vd Circle cho Arc) thì Cloud Farm tự xin khi sắp hết gas, chỉ cần **1 secret duy nhất `FAUCET_KEYS`** dạng JSON, vd `{"circle":"<API key>"}` — 1 key provider dùng cho mọi mạng của provider đó (secret `CIRCLE_API_KEY` cũ vẫn được đọc). Circle chỉ mở API faucet cho tài khoản đã nâng cấp mainnet. Faucet có captcha thì vẫn xin tay — nút 💧 tự copy địa chỉ ví, mở trang, theo dõi tới khi token về và đếm ngược tới lần xin tiếp theo. Không tool nào vượt captcha.
  - Tinh chỉnh bằng biến môi trường: `FARM_MIN_ACTIONS`, `FARM_MAX_ACTIONS`, `FARM_MIN_DELAY_SEC`, `FARM_MAX_DELAY_SEC`, `FARM_SKIP_CHANCE`, `FARM_START_DELAY_MAX_MIN`.
- **Ưu tiên kèo mới mở:** mỗi kèo có `startedAt` (ngày chương trình/testnet bắt đầu). Radar cộng điểm kèo mở ≤ 30 ngày (🆕) và ≤ 90 ngày (🌱), trừ mạnh kèo đã chạy > 1 năm (🧓). Bộ lọc mặc định của Radar là **"Kèo free MỚI MỞ (≤ 4 tháng)"**.
- **Độ tươi của dữ liệu kèo:** mỗi kèo trong `config/free-testnets.json` có `verifiedAt`. Quá 30 ngày chưa kiểm tra lại thì Radar gắn cờ ⚠️ và hạ điểm. Kèo đang chạy nhưng chưa có tool (FLOP, Tempo, GenLayer…) nằm ở mục `watchOnly` và vẫn hiện trên Radar.
  - Để kích hoạt chạy thật trên Cloud: vào **GitHub Repo → Settings → Secrets and variables → Actions** → thêm secret `TESTNET_PRIVATE_KEY` của **1 ví Testnet phụ riêng (không để tiền thật)** (và tùy chọn `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` để nhận báo cáo mỗi sáng).

## Lưu ý bảo mật
- Luôn dùng **ví phụ / ví testnet riêng**, không dùng ví chính chứa tài sản thật.
- Không commit file `.env` hoặc `data/db.json` lên Git (đã được chặn sẵn trong `.gitignore`).
- Tool chỉ phục vụ theo dõi on-chain, kiểm tra API công khai và nhắc việc hợp lệ — không dùng để vượt CAPTCHA hay anti-bot.
