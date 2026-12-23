import fs from 'fs';
import path from 'path';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import {
  ROOT_DIR,
  FFMPEG_BIN,
  ensureYtDlpBinary,
  inspectVideoInfo,
  downloadBiliOrDouyin,
} from './downloader.js';
import {
  getMediaDuration,
  getVideoDimensions,
  extractThumbnailFrames,
  extractSingleFrameAt,
  splitLongVideoIntoEpisodes,
  cutCustomClip,
} from './media-tools.js';

const PORT = Number(process.env.PORT || 3688);
const DOWNLOADS_DIR = path.join(ROOT_DIR, 'downloads');
const UPLOADS_DIR = path.join(ROOT_DIR, 'uploads');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

for (const d of [DOWNLOADS_DIR, UPLOADS_DIR, PUBLIC_DIR]) {
  fs.mkdirSync(d, { recursive: true });
}

const app = express();
app.use(cors());
app.use(express.json({ limit: '30mb' }));
app.use(express.static(PUBLIC_DIR));
app.use('/downloads', express.static(DOWNLOADS_DIR));

const upload = multer({
  dest: UPLOADS_DIR,
  limits: { fileSize: 25 * 1024 * 1024 * 1024 }, // Up to 25GB for 7-10h long movies
});

// ---------------- Real-time SSE Progress Hub ----------------
const sseClients = new Set();
app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  sseClients.add(res);
  req.on('close', () => sseClients.delete(res));
});

function createLogger(jobId = '') {
  const send = (level, message, pct = null) => {
    const payload = JSON.stringify({
      jobId,
      level,
      message,
      pct,
      ts: new Date().toLocaleTimeString('vi-VN', { hour12: false }),
    });
    for (const client of sseClients) {
      try { client.write(`data: ${payload}\n\n`); } catch {}
    }
  };
  return {
    info: (m, p) => send('info', m, p),
    ok: (m, p) => send('ok', m, p),
    warn: (m, p) => send('warn', m, p),
    err: (m, p) => send('err', m, p),
    stream: (m, p) => send('stream', m, p),
    done: (m) => send('done', m, 100),
  };
}

function slugify(str) {
  return String(str || 'video')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 42) || 'video';
}

function toDownloadUrl(absPath) {
  const rel = path.relative(DOWNLOADS_DIR, absPath).split(path.sep).join('/');
  return `/downloads/${encodeURI(rel)}`;
}

function resolveSafeDownloadPath(relFolder = '') {
  const clean = String(relFolder || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean || clean.includes('..')) return null;
  const abs = path.resolve(DOWNLOADS_DIR, clean);
  if (!abs.startsWith(path.resolve(DOWNLOADS_DIR))) return null;
  return { rel: clean, abs };
}

function makeDownloadDir(prefix = 'dl') {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const folder = `${slugify(prefix)}_${stamp}`;
  const dir = path.join(DOWNLOADS_DIR, folder);
  fs.mkdirSync(dir, { recursive: true });
  return { folder, dir };
}

// ---------------- 1. Health & Tool Status ----------------
app.get('/api/status', async (req, res) => {
  try {
    const ytdlpPath = await ensureYtDlpBinary();
    res.json({
      ok: true,
      ffmpeg: Boolean(FFMPEG_BIN && fs.existsSync(FFMPEG_BIN)),
      ytdlp: Boolean(ytdlpPath && fs.existsSync(ytdlpPath)),
      downloadsDir: DOWNLOADS_DIR,
    });
  } catch (err) {
    res.json({ ok: false, error: err.message, downloadsDir: DOWNLOADS_DIR });
  }
});

// ---------------- 2. Inspect Bilibili / Douyin Link ----------------
app.post('/api/video/inspect', async (req, res) => {
  try {
    const { url, cookieBrowser = '' } = req.body || {};
    if (!url || !String(url).trim()) {
      return res.status(400).json({ ok: false, error: 'Vui lòng dán link Bilibili hoặc Douyin.' });
    }
    const info = await inspectVideoInfo(url, { cookieBrowser });
    res.json({ ok: true, info });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ---------------- 2B. Same-Origin Cover Image Proxy (Fixes CORS in Thumbnail Canvas) ----------------
app.get('/api/proxy-image', async (req, res) => {
  try {
    const rawUrl = String(req.query.url || '').trim();
    if (!/^https?:\/\//i.test(rawUrl)) {
      return res.status(400).send('Invalid image URL');
    }
    const referer = /hdslb\.com|bilibili\.com/i.test(rawUrl)
      ? 'https://www.bilibili.com/'
      : /douyin|byteimg|snssdk/i.test(rawUrl)
      ? 'https://www.douyin.com/'
      : undefined;
    const resp = await fetch(rawUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        ...(referer ? { Referer: referer } : {}),
      },
    });
    if (!resp.ok) return res.status(resp.status).send('Upstream image fetch failed');
    const ctype = resp.headers.get('content-type') || 'image/jpeg';
    const buf = Buffer.from(await resp.arrayBuffer());
    res.setHeader('Content-Type', ctype);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(buf);
  } catch (err) {
    res.status(502).send(err.message);
  }
});

// ---------------- 3. Download Bilibili / Douyin Video ----------------
app.post('/api/download', async (req, res) => {
  const {
    url,
    maxHeight = 1080,
    audioOnly = false,
    cookieBrowser = '',
    downloadSubs = true,
    customName = '',
    jobId = '',
  } = req.body || {};
  const logger = createLogger(jobId);
  try {
    if (!url || !String(url).trim()) {
      return res.status(400).json({ ok: false, error: 'Vui lòng dán link video Bilibili hoặc Douyin.' });
    }
    const { folder, dir } = makeDownloadDir(customName || 'bili_douyin');
    const dl = await downloadBiliOrDouyin(url, dir, {
      maxHeight: Number(maxHeight || 1080),
      audioOnly: Boolean(audioOnly),
      cookieBrowser,
      downloadSubs: Boolean(downloadSubs),
      logger,
    });

    // Rename folder nicely using video title if customName wasn't set
    let finalFolder = folder;
    let finalDir = dir;
    let finalVideoPath = dl.videoPath;
    const niceSlug = slugify(customName || dl.meta?.title || '');
    if (niceSlug && niceSlug !== 'video' && !customName) {
      const stamp = folder.slice(-19);
      const targetFolder = `${niceSlug}_${stamp}`;
      const targetDir = path.join(DOWNLOADS_DIR, targetFolder);
      if (!fs.existsSync(targetDir)) {
        try {
          fs.renameSync(dir, targetDir);
          finalFolder = targetFolder;
          finalDir = targetDir;
          finalVideoPath = path.join(targetDir, path.basename(dl.videoPath));
        } catch {}
      }
    }

    const metaToSave = {
      ...dl.meta,
      downloadedAt: new Date().toISOString(),
      sourceInput: String(url).slice(0, 300),
    };
    fs.writeFileSync(path.join(finalDir, 'meta.json'), JSON.stringify(metaToSave, null, 2), 'utf8');
    logger.done(`🎉 Đã tải thành công "${dl.meta.title}" vào downloads/${finalFolder}!`);

    const coverFile = path.join(finalDir, 'cover_original.jpg');
    const srtFile = path.join(finalDir, 'source.srt');
    res.json({
      ok: true,
      folder: finalFolder,
      meta: metaToSave,
      videoUrl: toDownloadUrl(finalVideoPath),
      coverUrl: fs.existsSync(coverFile) ? toDownloadUrl(coverFile) : null,
      srtUrl: fs.existsSync(srtFile) ? toDownloadUrl(srtFile) : null,
    });
  } catch (err) {
    logger.err(`❌ Lỗi tải video: ${err.message}`);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ---------------- 4. Library Listing & Delete ----------------
app.get('/api/library', (req, res) => {
  try {
    const buildEntry = (relFolder, absDir) => {
      const allFiles = fs.readdirSync(absDir).filter((f) => {
        try { return fs.statSync(path.join(absDir, f)).isFile(); } catch { return false; }
      });
      let meta = {};
      const metaPath = path.join(absDir, 'meta.json');
      if (fs.existsSync(metaPath)) {
        try { meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')); } catch {}
      }
      const videos = allFiles.filter((f) => /\.(mp4|mkv|webm|mov|mp3)$/i.test(f));
      const images = allFiles.filter((f) => /\.(jpg|jpeg|png|webp)$/i.test(f));
      const mainVideo = videos.find((f) => f === 'source.mp4') || videos[0] || null;
      const mtimeMs = fs.statSync(absDir).mtimeMs;

      return {
        folder: relFolder,
        title: meta.title || relFolder,
        platform: meta.platform || '',
        duration: meta.duration || 0,
        uploader: meta.uploader || '',
        mtimeMs,
        hasVideo: Boolean(mainVideo),
        mainVideoFile: mainVideo,
        mainVideoUrl: mainVideo ? toDownloadUrl(path.join(absDir, mainVideo)) : null,
        coverUrl: images.includes('cover_original.jpg')
          ? toDownloadUrl(path.join(absDir, 'cover_original.jpg'))
          : images[0]
          ? toDownloadUrl(path.join(absDir, images[0]))
          : null,
        files: allFiles
          .filter((f) => /\.(mp4|mkv|webm|mov|mp3|srt|jpg|jpeg|png|webp)$/i.test(f))
          .map((f) => ({
            name: f,
            url: toDownloadUrl(path.join(absDir, f)),
            sizeKb: Math.round(fs.statSync(path.join(absDir, f)).size / 1024),
          })),
      };
    };

    const dirs = fs
      .readdirSync(DOWNLOADS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('_tmp'))
      .map((d) => buildEntry(d.name, path.join(DOWNLOADS_DIR, d.name)))
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    res.json({ ok: true, downloadsDir: DOWNLOADS_DIR, items: dirs });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/library/delete', (req, res) => {
  try {
    const resolved = resolveSafeDownloadPath(req.body?.folder);
    if (!resolved || !fs.existsSync(resolved.abs)) {
      return res.status(404).json({ ok: false, error: 'Không tìm thấy thư mục.' });
    }
    fs.rmSync(resolved.abs, { recursive: true, force: true });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ---------------- 5. Thumbnail Frame Extractor & Saver ----------------
app.post('/api/thumbnail/frames', upload.single('video'), async (req, res) => {
  const body = req.body || {};
  const logger = createLogger(body.jobId);
  try {
    const aspectRatio = body.aspectRatio === '9:16' ? '9:16' : '16:9';
    const count = Math.max(2, Math.min(12, Number(body.count || 6)));
    const autoZoomHideLogo = String(body.autoZoomHideLogo) === 'true';

    let videoPath = '';
    let outDir = '';
    let folder = '';

    if (req.file) {
      const created = makeDownloadDir(path.basename(req.file.originalname || 'upload', path.extname(req.file.originalname || '.mp4')));
      folder = created.folder;
      outDir = created.dir;
      videoPath = path.join(outDir, 'source.mp4');
      fs.renameSync(req.file.path, videoPath);
    } else if (body.folder) {
      const resolved = resolveSafeDownloadPath(body.folder);
      if (!resolved || !fs.existsSync(resolved.abs)) {
        return res.status(404).json({ ok: false, error: 'Không tìm thấy thư mục video đã chọn.' });
      }
      folder = resolved.rel;
      outDir = resolved.abs;
      const vidFile = body.videoFile
        ? path.basename(body.videoFile)
        : fs.readdirSync(outDir).find((f) => f === 'source.mp4') ||
          fs.readdirSync(outDir).find((f) => /\.(mp4|mkv|webm|mov)$/i.test(f));
      if (!vidFile) return res.status(404).json({ ok: false, error: 'Không có file video trong thư mục này.' });
      videoPath = path.join(outDir, vidFile);
    } else {
      return res.status(400).json({ ok: false, error: 'Hãy chọn video đã tải hoặc upload file MP4.' });
    }

    logger.info(`🖼️ Đang trích xuất ${count} khung hình HD sắc nét (${aspectRatio})...`, 30);
    const extracted = await extractThumbnailFrames(videoPath, outDir, {
      count,
      aspectRatio,
      autoZoomHideLogo,
    });
    logger.done(`✅ Đã cắt xong ${extracted.frames.length} khung hình HD!`);

    res.json({
      ok: true,
      folder,
      duration: extracted.duration,
      frames: extracted.frames.map((f) => ({
        index: f.index,
        sec: f.sec,
        fileName: f.fileName,
        url: toDownloadUrl(f.outputPath) + `?t=${Date.now()}`,
      })),
    });
  } catch (err) {
    logger.err(`❌ Lỗi cắt khung hình: ${err.message}`);
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/thumbnail/frame-at', async (req, res) => {
  try {
    const { folder, videoFile = '', sec = 5, aspectRatio = '16:9', autoZoomHideLogo = false } = req.body || {};
    const resolved = resolveSafeDownloadPath(folder);
    if (!resolved || !fs.existsSync(resolved.abs)) {
      return res.status(404).json({ ok: false, error: 'Không tìm thấy thư mục video.' });
    }
    const outDir = resolved.abs;
    const vid = videoFile
      ? path.basename(videoFile)
      : fs.readdirSync(outDir).find((f) => f === 'source.mp4') ||
        fs.readdirSync(outDir).find((f) => /\.(mp4|mkv|webm|mov)$/i.test(f));
    if (!vid) return res.status(404).json({ ok: false, error: 'Không tìm thấy video.' });

    const targetIsVertical = aspectRatio === '9:16';
    const fileName = `capture_${targetIsVertical ? '916' : '169'}_${Math.round(Number(sec || 0) * 10) / 10}s.jpg`;
    const outPath = path.join(outDir, fileName);
    await extractSingleFrameAt(path.join(outDir, vid), outPath, {
      sec: Number(sec || 0),
      targetW: targetIsVertical ? 1080 : 1280,
      targetH: targetIsVertical ? 1920 : 720,
      autoZoomHideLogo: Boolean(autoZoomHideLogo),
    });

    res.json({
      ok: true,
      sec: Number(sec || 0),
      fileName,
      url: toDownloadUrl(outPath) + `?t=${Date.now()}`,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/thumbnail/save', (req, res) => {
  try {
    const { folder = '', dataUrl = '', fileName = '' } = req.body || {};
    const m = String(dataUrl || '').match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/);
    if (!m) return res.status(400).json({ ok: false, error: 'Dữ liệu ảnh không hợp lệ.' });

    const ext = m[1] === 'png' ? 'png' : 'jpg';
    const buf = Buffer.from(m[2], 'base64');
    let targetDir = DOWNLOADS_DIR;
    let targetFolder = '';
    if (folder) {
      const resolved = resolveSafeDownloadPath(folder);
      if (resolved && fs.existsSync(resolved.abs)) {
        targetDir = resolved.abs;
        targetFolder = resolved.rel;
      }
    }
    if (!targetFolder) {
      const created = makeDownloadDir('thumbnails');
      targetDir = created.dir;
      targetFolder = created.folder;
    }

    const safeName = (slugify(path.basename(fileName || 'thumbnail_CTR', path.extname(fileName || ''))) || 'thumbnail_CTR') + `.${ext}`;
    const outPath = path.join(targetDir, safeName);
    fs.writeFileSync(outPath, buf);

    res.json({
      ok: true,
      folder: targetFolder,
      fileName: safeName,
      url: toDownloadUrl(outPath) + `?t=${Date.now()}`,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ---------------- 6. Long-Video Splitter & Custom Clip Cutter ----------------
app.post('/api/split', upload.single('video'), async (req, res) => {
  const body = req.body || {};
  const logger = createLogger(body.jobId);
  const cleanupUpload = () => {
    if (req.file?.path && fs.existsSync(req.file.path)) {
      try { fs.unlinkSync(req.file.path); } catch {}
    }
  };
  try {
    const segmentMinutes = Math.max(0.5, Math.min(180, Number(body.segmentMinutes || 20)));
    let videoPath = '';
    let baseName = slugify(body.baseName || '');

    const localPath = String(body.localPath || '').trim().replace(/^["']|["']$/g, '');
    if (req.file) {
      videoPath = req.file.path;
      if (!baseName || baseName === 'video') baseName = slugify(path.basename(req.file.originalname, path.extname(req.file.originalname)));
    } else if (localPath) {
      if (!fs.existsSync(localPath) || !fs.statSync(localPath).isFile()) {
        return res.status(404).json({ ok: false, error: 'Không tìm thấy file video tại đường dẫn đã nhập.' });
      }
      videoPath = localPath;
      if (!baseName || baseName === 'video') baseName = slugify(path.basename(localPath, path.extname(localPath)));
    } else if (body.folder) {
      const resolved = resolveSafeDownloadPath(body.folder);
      if (!resolved || !fs.existsSync(resolved.abs)) {
        return res.status(404).json({ ok: false, error: 'Không tìm thấy thư mục video đã chọn.' });
      }
      const vid =
        fs.readdirSync(resolved.abs).find((f) => f === 'source.mp4') ||
        fs.readdirSync(resolved.abs).find((f) => /\.(mp4|mkv|webm|mov)$/i.test(f));
      if (!vid) return res.status(404).json({ ok: false, error: 'Không tìm thấy file video trong thư mục.' });
      videoPath = path.join(resolved.abs, vid);
      if (!baseName || baseName === 'video') baseName = slugify(resolved.rel);
    } else {
      return res.status(400).json({ ok: false, error: 'Hãy chọn video đã tải, dán đường dẫn file trên máy, hoặc upload MP4.' });
    }

    const result = await splitLongVideoIntoEpisodes({
      videoPath,
      outRootDir: DOWNLOADS_DIR,
      baseName: baseName || 'phim',
      segmentMinutes,
      logger,
    });
    cleanupUpload();
    logger.done(`✅ Đã cắt xong ${result.episodes.length} tập vào downloads/${result.parentFolder}!`);

    res.json({
      ok: true,
      parentFolder: result.parentFolder,
      totalDurationSec: result.totalDurationSec,
      episodes: result.episodes.map((ep) => ({
        ...ep,
        url: toDownloadUrl(ep.mp4Path),
      })),
    });
  } catch (err) {
    cleanupUpload();
    logger.err(`❌ Lỗi cắt tập: ${err.message}`);
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/clip', async (req, res) => {
  const { folder, videoFile = '', startSec = 0, endSec = 60, mode = 'copy_169', jobId = '' } = req.body || {};
  const logger = createLogger(jobId);
  try {
    const resolved = resolveSafeDownloadPath(folder);
    if (!resolved || !fs.existsSync(resolved.abs)) {
      return res.status(404).json({ ok: false, error: 'Hãy chọn một thư mục video có sẵn.' });
    }
    const vid = videoFile
      ? path.basename(videoFile)
      : fs.readdirSync(resolved.abs).find((f) => f === 'source.mp4') ||
        fs.readdirSync(resolved.abs).find((f) => /\.(mp4|mkv|webm|mov)$/i.test(f));
    if (!vid) return res.status(404).json({ ok: false, error: 'Không tìm thấy video.' });

    const out = await cutCustomClip({
      videoPath: path.join(resolved.abs, vid),
      outDir: resolved.abs,
      startSec: Number(startSec || 0),
      endSec: Number(endSec || 60),
      mode,
      logger,
    });
    logger.done(`✅ Đã xuất xong clip ${out.fileName} (${out.durationSec}s)!`);

    res.json({
      ok: true,
      folder: resolved.rel,
      fileName: out.fileName,
      durationSec: out.durationSec,
      url: toDownloadUrl(out.outputPath),
    });
  } catch (err) {
    logger.err(`❌ Lỗi cắt clip: ${err.message}`);
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.use((err, req, res, next) => {
  res.status(err.status || 500).json({ ok: false, error: err.message || 'Server error' });
});

const server = app.listen(PORT, '127.0.0.1', () => {
  console.log(`\n🚀 Bilibili & Douyin Video + Thumbnail Tool đang chạy tại: http://localhost:${PORT}`);
  console.log(`   📂 Thư mục lưu video & ảnh: ${DOWNLOADS_DIR}\n`);
});
server.timeout = 0;
server.requestTimeout = 0;
server.keepAliveTimeout = 0;
