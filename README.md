# Bilibili_Tool — Bilibili & Douyin HD Video Downloader + Thumbnail Studio

Bộ công cụ Web App chạy **100% trên máy cá nhân (Localhost, Không cần API Key, Không tốn phí)** chuyên dụng cho nhà sáng tạo nội dung làm video từ **Bilibili (`bilibili.com`, `b23.tv`)** và **Douyin (`douyin.com`, `v.douyin.com`)**:

## ✨ Tính năng nổi bật

1. **⬇️ Tải Video Bilibili & Douyin HD Không Logo (Đơn & Hàng Loạt)**
   - **Bilibili Direct HD Engine**: Tự động tải theo từng luồng 4MB HTTP Range (`206 Partial Content`) + ghép Lossless bằng FFmpeg (`-c copy`) → chống lỗi chặn `403` từ CDN Akamai, giữ nguyên 100% chất lượng gốc (`1080p` / `4K`), kèm ảnh bìa gốc (`cover_original.jpg`) và phụ đề (`.srt` nếu có).
   - **Douyin No-Watermark Engine**: Dán nguyên câu văn bản chia sẻ tiếng Trung từ app Douyin (VD: `7.41 复制打开抖音... https://v.douyin.com/...`), tự nhận diện và tải bản **HD sạch không dính watermark**.
   - **Hỗ trợ Cookie Trình duyệt tùy chọn** (`Edge`, `Chrome`, `Firefox`, hoặc `cookies.txt`) để mở khóa luồng bitrate cao / VIP hoặc các link Douyin yêu cầu đăng nhập.

2. **🖼️ Xưởng Cắt Ảnh & Thiết Kế Thumbnail CTR Cao**
   - **Tự động trích xuất 6 khung hình HD sắc nét** rải đều toàn video, hoặc **xem video trực tiếp và bấm `📸 Chụp đúng khung đang xem`**, hoặc lấy thẳng **ảnh bìa gốc** của Bilibili/Douyin.
   - **Nút 1-Click `✨ Tự Zoom Che Logo Góc & Phụ Đề Đáy`**: Phóng to & căn khung thông minh để loại bỏ sạch logo Bilibili/Douyin ở góc trên cùng dòng chữ phụ đề cứng ở đáy; hỗ trợ kéo thả chuột trực tiếp trên ảnh để căn khung.
   - **Thiết kế chữ Hook 2 dòng chuẩn YouTube / TikTok Cover**: Font tiếng Việt đậm nét không lỗi dấu (*Be Vietnam Pro, Montserrat, Anton, Oswald*), viền đen + đổ bóng sâu + nền gradient điện ảnh, Badge tập góc trái (`TẬP 1 • VIETSUB`), Tag thương hiệu góc phải.
   - Xuất ảnh chuẩn **`1280×720` (YouTube)**, **`1920×1080` (Full HD)** hoặc **`1080×1920` (TikTok / Shorts / Reels 9:16)**.

3. **✂️ Tách Phim Dài (Tới 25GB / 7–10 Tiếng) & Cắt Clip Dọc 9:16**
   - **Tách phim dài thành nhiều tập nhỏ** (`1–180 phút/tập`) bằng FFmpeg `stream-copy` chỉ trong vài chục giây, không giảm 1% chất lượng.
   - **Cắt trích đoạn tùy chọn (`mm:ss → mm:ss`)**: Xuất nguyên khung ngang `16:9` siêu tốc hoặc chuyển sang khung dọc `9:16` nền mờ viền vàng sẵn sàng đăng Shorts / Reels / TikTok.

---

## 🚀 Cài đặt & Chạy ngay trong 1 phút

### Yêu cầu duy nhất
- Đã cài **[Node.js](https://nodejs.org/)** (bản `18+` trở lên).
- **Không cần cài sẵn FFmpeg hay Python**: `ffmpeg` đi kèm tự động qua `npm install`, và `yt-dlp` sẽ được tool tự động tải bản chính thức vào thư mục `bin/` ngay lần chạy đầu tiên!

### Cách 1: Chạy 1-Click trên Windows
Nhấp đúp vào file **`start.bat`** — tool sẽ tự cài thư viện (lần đầu) và mở trình duyệt tại `http://localhost:3688`.

### Cách 2: Chạy bằng dòng lệnh (Windows / macOS / Linux)
```bash
git clone https://github.com/PhamQuang138/Bilibili_Tool.git
cd Bilibili_Tool
npm install
npm start
```
Sau đó mở trình duyệt truy cập: **`http://localhost:3688`**

---

## 📁 Cấu trúc thư mục
```text
Bilibili_Tool/
├── public/
│   ├── index.html       # Giao diện 4 Tab (Tải Video, Xưởng Thumbnail, Cắt Tập/Clip, Kho Lưu Trữ)
│   ├── styles.css       # Giao diện Dark Mode hiện đại
│   └── app.js           # Canvas Thumbnail Designer + SSE Live Progress
├── src/
│   ├── downloader.js    # Bilibili 4MB-Range HD + Douyin No-Watermark + Auto yt-dlp bootstrapper
│   ├── media-tools.js   # FFmpeg Frame Extractor, Multi-Episode Splitter & 9:16 Clip Cutter
│   └── server.js        # Express Local Server (http://localhost:3688)
├── downloads/           # (Tự tạo) Nơi lưu toàn bộ video, tập phim & ảnh thumbnail
├── start.bat            # File chạy nhanh 1-click trên Windows
└── package.json
```
