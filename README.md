# Bilibili_Tool — Bilibili & Douyin HD Video Downloader + Thumbnail Studio

Bộ công cụ Web App chạy **100% trên máy cá nhân (Localhost, Không cần API Key, Không tốn phí)** chuyên dụng cho nhà sáng tạo nội dung làm video từ **Bilibili (`bilibili.com`, `b23.tv`)** và **Douyin (`douyin.com`, `v.douyin.com`)**.

---

## ✨ Tính năng nổi bật

### 1. ⬇️ Tải Video Bilibili & Douyin HD Không Logo (Đơn & Hàng Loạt)
- **Bilibili Direct HD Engine**: Tự động tải theo từng gói `4MB HTTP Range` (`206 Partial Content`) + ghép Lossless bằng FFmpeg (`-c copy`) → chống lỗi chặn `403` từ CDN Akamai, giữ nguyên 100% chất lượng gốc (`720p` / `1080p` / `4K` hoặc tách `MP3 320kbps`), tự lưu kèm ảnh bìa gốc (`cover_original.jpg`) và phụ đề (`.srt` nếu có).
- **Douyin No-Watermark 1080p Engine (Không cần Cookie)**:
  - Hỗ trợ dán trực tiếp link `douyin.com/video/...`, link `modal_id=...`, link rút gọn `v.douyin.com/...` hoặc dán nguyên câu văn bản chia sẻ tiếng Trung từ app Douyin (VD: `7.41 复制打开抖音... https://v.douyin.com/...`).
  - Tự bóc trực tiếp luồng **1080p / 720p sạch không dính watermark**, xem trước tiêu đề + ảnh bìa ngay lập tức **không cần đăng nhập hay đọc Cookie trình duyệt**.
- **Hỗ trợ Cookie tùy chọn (Mở khóa VIP / Bitrate cao)**: Hỗ trợ `cookies.txt` (khuyên dùng trên Windows) hoặc đọc từ trình duyệt (`Firefox`, `Edge`, `Chrome`). Nếu Chrome/Edge đang mở bị Windows khóa file Cookie, tool sẽ tự động bỏ qua và thử tải lại không cần Cookie.

### 2. 🖼️ Xưởng Cắt Ảnh & Thiết Kế Thumbnail CTR Cao
- **Cắt khung hình siêu nét**: Tự động trích **6 khung hình HD** rải đều toàn video, hoặc phát video trực tiếp và bấm **`📸 Chụp Đúng Khung Đang Xem`**, hoặc nạp thẳng **ảnh bìa gốc** (`cover_original.jpg`) hay ảnh/video MP4 bất kỳ từ máy tính.
- **Nút 1-Click `✨ Tự Zoom Che Logo Góc & Phụ Đề Đáy`**: Phóng to & căn khung thông minh để che sạch logo Bilibili/Douyin ở góc trên và phụ đề cứng ở đáy; hỗ trợ kéo thả chuột trực tiếp trên khung ảnh + chỉnh độ sáng, tương phản, độ rực màu.
- **Thiết kế chữ Hook 2 dòng chuẩn YouTube / Shorts / TikTok**: Font tiếng Việt đậm nét không lỗi dấu (*Be Vietnam Pro, Montserrat, Anton, Oswald*), viền đen + đổ bóng sâu + lớp phủ gradient điện ảnh, Badge góc trái (`FULL HD • PHẦN 1`), Tag kênh góc phải (để trống nếu chỉ muốn xuất ảnh sạch).
- Xuất ảnh chuẩn **`1280×720` (YouTube)**, **`1920×1080` (Full HD)** hoặc **`1080×1920` (TikTok / Shorts / Reels 9:16)** dưới dạng `JPG` / `PNG` (tải về máy hoặc lưu thẳng vào thư mục video).

### 3. ✂️ Tách Phim Dài (Tới 25GB / 7–10 Tiếng) & Cắt Clip Dọc 9:16
- **Tách phim dài thành nhiều tập nhỏ** (`1–180 phút/tập`) bằng FFmpeg `stream-copy` (`-c copy`) siêu tốc, giữ nguyên 100% chất lượng gốc.
- **Cắt trích đoạn tùy chọn (`mm:ss → mm:ss`)**: Xuất nguyên khung ngang `16:9` không encode lại, hoặc tự động dựng khung dọc `9:16` nền mờ sẵn sàng đăng Shorts / Reels / TikTok.

### 4. 📚 Kho Lưu Trữ Trực Quan
- Quản lý toàn bộ video, ảnh thumbnail, tập phim đã cắt trong thư mục `downloads/` với nút chuyển nhanh sang Xưởng Thumbnail, Chia Tập hoặc xóa dọn ổ cứng.

---

## 🚀 Cài đặt & Chạy ngay trong 1 phút

### Yêu cầu duy nhất
- Đã cài **[Node.js](https://nodejs.org/)** (bản `18+` trở lên).
- **Không cần cài sẵn FFmpeg hay Python**: `ffmpeg` đi kèm tự động qua `npm install`, và `yt-dlp` sẽ được tool tự động tải bản chính thức vào thư mục `bin/` ngay lần chạy đầu tiên.

### Cách 1: Chạy 1-Click trên Windows
Nhấp đúp vào file **`start.bat`** — tool sẽ tự cài thư viện (ở lần đầu), khởi động máy chủ và tự mở trình duyệt tại `http://localhost:3688`.

### Cách 2: Chạy bằng dòng lệnh (Windows / macOS / Linux)
```bash
git clone https://github.com/PhamQuang138/Bilibili_Tool.git
cd Bilibili_Tool
npm install
npm start
```
Sau đó mở trình duyệt truy cập: **`http://localhost:3688`**

### Cập nhật bản mới nhất
```bash
git pull origin main
npm install
```

---

## 🛠️ Lưu ý & Xử lý lỗi thường gặp

- **Để mặc định mục Cookie là `🔓 Không cần (Mặc định)`**: Cả **Bilibili 1080p** và **Douyin 1080p không logo** đều xem trước và tải mượt mà không cần Cookie.
- **Lỗi `Could not copy Chrome/Edge cookie database` trên Windows**:
  - Do Windows khóa file SQLite Cookie khi Chrome/Edge đang mở.
  - **Cách xử lý**: Đổi mục Cookie về **`🔓 Không cần (Mặc định)`** (khuyên dùng). Nếu bạn thực sự cần tải video Bilibili VIP/4K yêu cầu tài khoản, hãy dùng tiện ích *Get cookies.txt LOCALLY* xuất ra file **`cookies.txt`** đặt ngay trong thư mục gốc `Bilibili_Tool/` rồi chọn **`📄 File cookies.txt trong thư mục tool`** (hoặc tắt hẳn Chrome/Edge trước khi tải).
- **Đổi cổng chạy**: Mặc định tool chạy ở cổng `3688`. Có thể đổi qua biến môi trường `PORT=xxxx npm start`.

---

## 📁 Cấu trúc thư mục
```text
Bilibili_Tool/
├── public/
│   ├── index.html       # Giao diện 4 Tab (Tải Video, Xưởng Thumbnail, Cắt Tập/Clip, Kho Lưu Trữ)
│   ├── styles.css       # Giao diện Dark Mode hiện đại
│   └── app.js           # Canvas Thumbnail Designer + SSE Live Progress
├── src/
│   ├── downloader.js    # Bilibili 4MB-Range HD + Douyin 1080p No-Watermark + Auto yt-dlp
│   ├── media-tools.js   # FFmpeg Frame Extractor, Multi-Episode Splitter & 9:16 Clip Cutter
│   └── server.js        # Express Local Server (http://localhost:3688)
├── bin/                 # (Tự tạo) Chứa yt-dlp.exe tự tải ở lần chạy đầu
├── downloads/           # (Tự tạo) Nơi lưu toàn bộ video, tập phim & ảnh thumbnail
├── start.bat            # File chạy nhanh 1-click trên Windows
└── package.json
```
