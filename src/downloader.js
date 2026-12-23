import fs from 'fs';
import path from 'path';
import https from 'https';
import { fileURLToPath } from 'url';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import ffmpegStatic from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..');
export const BIN_DIR = path.join(ROOT_DIR, 'bin');

export const FFMPEG_BIN = ffmpegStatic;
export const FFPROBE_BIN = ffprobeStatic.path;

const execFileAsync = promisify(execFile);
const IS_WIN = process.platform === 'win32';
const LOCAL_YTDLP = path.join(BIN_DIR, IS_WIN ? 'yt-dlp.exe' : 'yt-dlp');

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1';

// HTTPS agent tolerant of clock skew / corporate TLS proxies
const relaxedHttpsAgent = new https.Agent({ rejectUnauthorized: false });

export async function runCmd(bin, args, opts = {}) {
  try {
    return await execFileAsync(bin, args, {
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true,
      ...opts,
    });
  } catch (err) {
    const detail = err.stderr || err.stdout || err.message;
    throw new Error(`${path.basename(bin)} failed: ${String(detail).slice(-800)}`);
  }
}

export function runCmdStream(bin, args, opts = {}, onLine = null) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true, ...opts });
    let tail = '';
    const handleChunk = (buf) => {
      const str = buf.toString('utf8');
      tail = (tail + str).slice(-2500);
      if (onLine) {
        for (const raw of str.split(/[\r\n]+/)) {
          const line = raw.trim();
          if (line) onLine(line);
        }
      }
    };
    child.stdout?.on('data', handleChunk);
    child.stderr?.on('data', handleChunk);
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) return resolve({ code });
      reject(new Error(`${path.basename(bin)} exited ${code}: ${tail.slice(-700)}`));
    });
  });
}

function downloadFileFollowingRedirects(url, destPath) {
  return new Promise((resolve, reject) => {
    const request = (targetUrl, depth = 0) => {
      if (depth > 8) return reject(new Error('Quá nhiều lần chuyển hướng khi tải yt-dlp.'));
      https
        .get(
          targetUrl,
          {
            agent: relaxedHttpsAgent,
            headers: { 'User-Agent': DESKTOP_UA },
          },
          (res) => {
            if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
              res.resume();
              const nextUrl = new URL(res.headers.location, targetUrl).toString();
              return request(nextUrl, depth + 1);
            }
            if (res.statusCode !== 200) {
              res.resume();
              return reject(new Error(`HTTP ${res.statusCode} khi tải yt-dlp`));
            }
            const file = fs.createWriteStream(destPath);
            res.pipe(file);
            file.on('finish', () => file.close(() => resolve(destPath)));
            file.on('error', reject);
          }
        )
        .on('error', reject);
    };
    request(url);
  });
}

let cachedYtDlpBin = null;

/**
 * Resolve yt-dlp binary automatically:
 * 1) ./bin/yt-dlp(.exe)
 * 2) system PATH yt-dlp
 * 3) auto-download official standalone yt-dlp binary from GitHub Releases into ./bin/!
 */
export async function ensureYtDlpBinary(logger = null) {
  if (cachedYtDlpBin && fs.existsSync(cachedYtDlpBin)) return cachedYtDlpBin;

  if (fs.existsSync(LOCAL_YTDLP) && fs.statSync(LOCAL_YTDLP).size > 1_000_000) {
    cachedYtDlpBin = LOCAL_YTDLP;
    return cachedYtDlpBin;
  }

  try {
    const cmd = IS_WIN ? 'where' : 'which';
    const { stdout } = await execFileAsync(cmd, ['yt-dlp'], { windowsHide: true });
    const first = String(stdout || '').split(/[\r\n]+/).map((s) => s.trim()).find(Boolean);
    if (first && fs.existsSync(first)) {
      cachedYtDlpBin = first;
      return cachedYtDlpBin;
    }
  } catch {}

  fs.mkdirSync(BIN_DIR, { recursive: true });
  const dlUrl = IS_WIN
    ? 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe'
    : process.platform === 'darwin'
    ? 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos'
    : 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp';

  logger?.info('⚙️ Lần đầu khởi chạy: Đang tự động tải công cụ yt-dlp chính thức vào thư mục bin/...', 5);
  await downloadFileFollowingRedirects(dlUrl, LOCAL_YTDLP);
  if (!IS_WIN) fs.chmodSync(LOCAL_YTDLP, 0o755);
  logger?.ok('✅ Đã cài đặt xong yt-dlp tự động!', 10);
  cachedYtDlpBin = LOCAL_YTDLP;
  return cachedYtDlpBin;
}

/**
 * Extract & clean URL from raw Bilibili or Douyin share text!
 * Handles:
 * - Douyin copy text: "7.41 复制打开抖音，看看【某某的作品】... https://v.douyin.com/iABC123/ 03/15"
 * - Douyin modal links: "https://www.douyin.com/jingxuan?modal_id=7348123456789012345"
 * - Bilibili share text: "【动画】 https://b23.tv/abcdefg" or "bilibili.com/video/BV.../?spm_id_from=..."
 */
export function extractAndNormalizeUrl(rawInput) {
  const str = String(rawInput || '').trim();
  const urlMatch = str.match(/https?:\/\/[^\s"'<>，。！？、【】]+/i);
  let url = urlMatch ? urlMatch[0].replace(/[),.，。！]+$/, '') : str;

  // Douyin ?modal_id=XXXXX -> canonical /video/XXXXX
  if (/douyin\.com/i.test(url)) {
    const modalMatch = url.match(/[?&]modal_id=(\d{15,22})/i);
    if (modalMatch) {
      url = `https://www.douyin.com/video/${modalMatch[1]}`;
    }
  }

  // Bilibili BV / av cleanup (strip tracking query params, preserve ?p=N)
  const biliMatch = url.match(/bilibili\.com\/(?:[^/]+\/)*video\/(BV[0-9A-Za-z]+|av\d+)/i);
  if (biliMatch) {
    const partMatch = url.match(/[?&](p=\d+)/i);
    url = `https://www.bilibili.com/video/${biliMatch[1]}/${partMatch ? '?' + partMatch[1] : ''}`;
  }
  return url;
}

export function detectPlatform(url) {
  if (/bilibili\.com|b23\.tv/i.test(url)) return 'bilibili';
  if (/douyin\.com|iesdouyin\.com/i.test(url)) return 'douyin';
  if (/tiktok\.com/i.test(url)) return 'tiktok';
  if (/youtube\.com|youtu\.be/i.test(url)) return 'youtube';
  return 'other';
}

export function vttToSrt(vttText) {
  const lines = String(vttText || '').replace(/\r\n/g, '\n').split('\n');
  const cues = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (line.includes('-->')) {
      const [rawStart, rawEndRest] = line.split('-->');
      const start = rawStart.trim().replace('.', ',');
      const end = rawEndRest.trim().split(/\s+/)[0].replace('.', ',');
      const norm = (t) => (t.split(':').length === 2 ? `00:${t}` : t);
      i++;
      const textLines = [];
      while (i < lines.length && lines[i].trim() !== '') {
        const cleaned = lines[i].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim();
        if (cleaned) textLines.push(cleaned);
        i++;
      }
      const joined = textLines.join('\n').trim();
      if (joined && (!cues.length || cues[cues.length - 1].text !== joined)) {
        cues.push({ start: norm(start), end: norm(end), text: joined });
      }
    }
    i++;
  }
  return cues.map((c, idx) => `${idx + 1}\n${c.start} --> ${c.end}\n${c.text}`).join('\n\n') + '\n';
}

/**
 * Bounded 4MB HTTP Range downloader (prevents Bilibili Akamai CDN 403 on full-file GET!)
 */
async function downloadRangeStreamToFile(url, headers, destPath, label, logger, pctStart, pctEnd) {
  const CHUNK_SIZE = 4 * 1024 * 1024;
  const out = fs.createWriteStream(destPath);
  let start = 0;
  let totalBytes = 0;
  const startedAt = Date.now();

  try {
    while (true) {
      const end = totalBytes > 0 ? Math.min(totalBytes - 1, start + CHUNK_SIZE - 1) : start + CHUNK_SIZE - 1;
      let resp = null;
      let lastErr = null;
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          resp = await fetch(url, {
            headers: {
              'User-Agent': DESKTOP_UA,
              ...(headers || {}),
              Range: `bytes=${start}-${end}`,
            },
          });
          if (resp.status === 206 || resp.status === 200) break;
          lastErr = new Error(`HTTP ${resp.status}`);
        } catch (err) {
          lastErr = err;
        }
        await new Promise((r) => setTimeout(r, 400 * attempt));
      }

      if (!resp || (resp.status !== 206 && resp.status !== 200)) {
        throw new Error(`HTTP ${resp?.status || 'ERR'} khi tải ${label}: ${lastErr?.message || ''}`);
      }

      if (totalBytes === 0) {
        const cr = resp.headers.get('content-range');
        const m = cr && cr.match(/\/(\d+)$/);
        totalBytes = m ? Number(m[1]) : Number(resp.headers.get('content-length') || 0);
      }

      const buf = Buffer.from(await resp.arrayBuffer());
      out.write(buf);
      start += buf.length;

      if (logger && totalBytes > 0) {
        const ratio = Math.min(1, start / totalBytes);
        const pct = Math.round(pctStart + ratio * (pctEnd - pctStart));
        const elapsedSec = Math.max(0.2, (Date.now() - startedAt) / 1000);
        const speedMb = (start / 1048576 / elapsedSec).toFixed(2);
        logger.stream(
          `⬇️ ${label}: ${(ratio * 100).toFixed(1)}% (${(start / 1048576).toFixed(1)}/${(totalBytes / 1048576).toFixed(1)} MB • ${speedMb} MB/s)`,
          pct
        );
      }

      if (resp.status === 200 || (totalBytes > 0 && start >= totalBytes) || buf.length === 0) break;
    }
  } finally {
    await new Promise((resolve, reject) => {
      out.on('finish', resolve);
      out.on('error', reject);
      out.end();
    });
  }
  return destPath;
}

/**
 * Fallback watermark-free Douyin resolver via mobile share page (iesdouyin.com) + TikWM public API fallback
 * when Douyin blocks cookieless desktop requests!
 */
async function tryDouyinDirectNoWatermark(rawUrl, jobDir, logger = null) {
  // Step 1: Resolve shortlink (v.douyin.com/...) to extract aweme video ID
  let resolvedUrl = rawUrl;
  try {
    const r = await fetch(rawUrl, {
      redirect: 'follow',
      headers: { 'User-Agent': MOBILE_UA },
    });
    if (r.url) resolvedUrl = r.url;
  } catch {}

  const idMatch =
    resolvedUrl.match(/\/(?:video|note)\/(\d{15,22})/) ||
    resolvedUrl.match(/[?&]modal_id=(\d{15,22})/);
  const videoId = idMatch ? idMatch[1] : '';

  // Tier A: Mobile iesdouyin share HTML (_ROUTER_DATA JSON embedded directly in mobile share page)
  if (videoId) {
    try {
      logger?.info(`📱 Douyin Direct: Đang bóc link gốc không logo cho ID ${videoId}...`, 22);
      const shareRes = await fetch(`https://www.iesdouyin.com/share/video/${videoId}/`, {
        headers: {
          'User-Agent': MOBILE_UA,
          Referer: 'https://www.douyin.com/',
        },
      });
      const html = await shareRes.text();
      const routerMatch = html.match(/window\._ROUTER_DATA\s*=\s*(\{[\s\S]*?\})<\/script>/);
      if (routerMatch) {
        const routerJson = JSON.parse(routerMatch[1]);
        const loader = routerJson?.loaderData || {};
        const pageKey = Object.keys(loader).find((k) => k.includes('video_') || k.includes('note_'));
        const item = loader[pageKey]?.videoInfoRes?.item_list?.[0];
        const rawPlayUrl = item?.video?.play_addr?.url_list?.[0];
        if (rawPlayUrl) {
          const noWmUrl = rawPlayUrl.replace('/playwm/', '/play/');
          const title = item?.desc || `douyin_${videoId}`;
          const author = item?.author?.nickname || 'Douyin';
          const cover = item?.video?.cover?.url_list?.[0] || '';
          const duration = Math.round(Number(item?.video?.duration || 0) / 1000) || 0;
          const outMp4 = path.join(jobDir, 'source.mp4');
          await downloadRangeStreamToFile(
            noWmUrl,
            { 'User-Agent': MOBILE_UA, Referer: 'https://www.iesdouyin.com/' },
            outMp4,
            'Douyin HD (Không Watermark)',
            logger,
            28,
            94
          );
          if (fs.existsSync(outMp4) && fs.statSync(outMp4).size > 20_000) {
            return {
              meta: { title, duration, uploader: author, thumbnail: cover, platform: 'douyin', videoId },
              videoPath: outMp4,
              srtPath: null,
            };
          }
        }
      }
    } catch {}
  }

  // Tier B: Public Douyin/TikTok no-watermark resolver fallback
  try {
    logger?.info('🌐 Douyin Resolver dự phòng: Đang lấy luồng HD không logo...', 30);
    const apiRes = await fetch(`https://www.tikwm.com/api/?url=${encodeURIComponent(rawUrl)}&hd=1`, {
      headers: { 'User-Agent': DESKTOP_UA },
    });
    const apiJson = await apiRes.json();
    const d = apiJson?.data;
    const playUrl = d?.hdplay || d?.play;
    if (apiJson?.code === 0 && playUrl) {
      const fullPlayUrl = playUrl.startsWith('http') ? playUrl : `https://www.tikwm.com${playUrl}`;
      const outMp4 = path.join(jobDir, 'source.mp4');
      await downloadRangeStreamToFile(fullPlayUrl, { 'User-Agent': DESKTOP_UA }, outMp4, 'Douyin HD', logger, 35, 95);
      if (fs.existsSync(outMp4) && fs.statSync(outMp4).size > 20_000) {
        return {
          meta: {
            title: d.title || `douyin_${d.id || Date.now()}`,
            duration: Number(d.duration || 0),
            uploader: d.author?.nickname || 'Douyin',
            thumbnail: d.origin_cover || d.cover || '',
            platform: 'douyin',
          },
          videoPath: outMp4,
          srtPath: null,
        };
      }
    }
  } catch {}

  return null;
}

function buildCookieArgs(cookieBrowser = '') {
  const b = String(cookieBrowser || '').trim().toLowerCase();
  if (['edge', 'chrome', 'firefox', 'brave', 'opera'].includes(b)) {
    return ['--cookies-from-browser', b];
  }
  const cookieTxt = path.join(ROOT_DIR, 'cookies.txt');
  if (b === 'file' && fs.existsSync(cookieTxt)) {
    return ['--cookies', cookieTxt];
  }
  return [];
}

/**
 * Inspect video metadata (title, cover thumbnail, duration, uploader, platform) before downloading
 */
export async function inspectVideoInfo(rawInput, { cookieBrowser = '' } = {}) {
  const url = extractAndNormalizeUrl(rawInput);
  const platform = detectPlatform(url);
  const ytdlp = await ensureYtDlpBinary();
  const cookieArgs = buildCookieArgs(cookieBrowser);

  try {
    const { stdout } = await runCmd(ytdlp, [
      '--no-check-certificates',
      '--user-agent',
      DESKTOP_UA,
      ...cookieArgs,
      '--dump-single-json',
      '--no-playlist',
      url,
    ]);
    const info = JSON.parse(stdout);
    const heights = [
      ...new Set(
        (info.formats || [])
          .map((f) => f.height)
          .filter((h) => Number.isFinite(h) && h >= 240)
      ),
    ].sort((a, b) => b - a);

    return {
      url,
      platform,
      title: info.title || 'video',
      duration: Number(info.duration || 0),
      uploader: info.uploader || info.channel || '',
      thumbnail: info.thumbnail || '',
      resolutions: heights,
      webpageUrl: info.webpage_url || url,
    };
  } catch (err) {
    // If Douyin blocked cookieless yt-dlp inspect, try lightweight mobile/API inspect
    if (platform === 'douyin') {
      try {
        const apiRes = await fetch(`https://www.tikwm.com/api/?url=${encodeURIComponent(url)}&hd=1`, {
          headers: { 'User-Agent': DESKTOP_UA },
        });
        const j = await apiRes.json();
        if (j?.code === 0 && j.data) {
          return {
            url,
            platform,
            title: j.data.title || 'Douyin Video',
            duration: Number(j.data.duration || 0),
            uploader: j.data.author?.nickname || 'Douyin',
            thumbnail: j.data.origin_cover || j.data.cover || '',
            resolutions: [1080, 720],
            webpageUrl: url,
          };
        }
      } catch {}
    }
    throw err;
  }
}

/**
 * Download original cover image (Bilibili / Douyin thumbnail) straight into jobDir/cover_original.jpg
 */
async function saveOriginalCoverImage(thumbnailUrl, jobDir) {
  if (!thumbnailUrl) return null;
  try {
    const r = await fetch(thumbnailUrl, {
      headers: { 'User-Agent': DESKTOP_UA, Referer: 'https://www.bilibili.com/' },
    });
    if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 2000) return null;
    const coverPath = path.join(jobDir, 'cover_original.jpg');
    fs.writeFileSync(coverPath, buf);
    return coverPath;
  } catch {
    return null;
  }
}

/**
 * Master Downloader for Bilibili, Douyin (No Watermark), TikTok & YouTube
 */
export async function downloadBiliOrDouyin(
  rawInput,
  jobDir,
  { maxHeight = 1080, audioOnly = false, cookieBrowser = '', downloadSubs = true, logger = null } = {}
) {
  fs.mkdirSync(jobDir, { recursive: true });
  const url = extractAndNormalizeUrl(rawInput);
  const platform = detectPlatform(url);
  const ytdlp = await ensureYtDlpBinary(logger);
  const cookieArgs = buildCookieArgs(cookieBrowser);

  const commonArgs = [
    '--no-check-certificates',
    '--user-agent',
    DESKTOP_UA,
    ...cookieArgs,
  ];

  // For Douyin without browser cookies: try fast Direct No-Watermark engine first, or fall back to yt-dlp
  if (platform === 'douyin' && !audioOnly && !cookieArgs.length) {
    const directDouyin = await tryDouyinDirectNoWatermark(url, jobDir, logger);
    if (directDouyin) {
      const coverPath = await saveOriginalCoverImage(directDouyin.meta.thumbnail, jobDir);
      logger?.ok(`✅ Đã tải xong video Douyin HD không logo: "${directDouyin.meta.title}"`, 99);
      return { ...directDouyin, coverPath };
    }
  }

  let meta = { title: 'video', duration: 0, uploader: '', thumbnail: '', platform };
  let parsedInfo = null;
  logger?.info(`🔍 Đang phân tích luồng tải (${platform.toUpperCase()}): ${url}`, 10);
  try {
    const { stdout } = await runCmd(ytdlp, [...commonArgs, '--dump-single-json', '--no-playlist', url]);
    parsedInfo = JSON.parse(stdout);
    meta = {
      title: parsedInfo.title || 'video',
      duration: Number(parsedInfo.duration || 0),
      uploader: parsedInfo.uploader || parsedInfo.channel || '',
      thumbnail: parsedInfo.thumbnail || '',
      platform,
    };
    logger?.ok(`📄 Tìm thấy: "${meta.title}" (${Math.round(meta.duration)}s)`, 16);
  } catch (e) {
    if (platform === 'douyin') {
      const fallbackDouyin = await tryDouyinDirectNoWatermark(url, jobDir, logger);
      if (fallbackDouyin) {
        const coverPath = await saveOriginalCoverImage(fallbackDouyin.meta.thumbnail, jobDir);
        return { ...fallbackDouyin, coverPath };
      }
    }
    logger?.warn(`⚠️ Không đọc trước được JSON (${String(e.message).slice(0, 90)}), chuyển sang tải trực tiếp...`, 16);
  }

  // Audio-only MP3 extraction mode
  if (audioOnly) {
    const outAudioTpl = path.join(jobDir, 'audio.%(ext)s');
    await runCmdStream(
      ytdlp,
      [
        ...commonArgs,
        '--newline',
        '--no-playlist',
        '--ffmpeg-location',
        path.dirname(FFMPEG_BIN),
        '-x',
        '--audio-format',
        'mp3',
        '--audio-quality',
        '0',
        '-o',
        outAudioTpl,
        url,
      ],
      {},
      (line) => {
        const m = line.match(/\[download\]\s+(\d+(?:\.\d+)?)%.*?at\s+(\S+)/);
        if (m) logger?.stream(`🎵 Đang tải Audio: ${m[1]}% (${m[2]})`, Math.min(94, 20 + Math.round(Number(m[1]) * 0.7)));
      }
    );
    const mp3 = fs.readdirSync(jobDir).find((f) => f.endsWith('.mp3'));
    if (!mp3) throw new Error('Không xuất được file MP3.');
    const coverPath = await saveOriginalCoverImage(meta.thumbnail, jobDir);
    return { meta, videoPath: path.join(jobDir, mp3), srtPath: null, coverPath };
  }

  // Bilibili Akamai-403-proof 4MB Range Direct HD Downloader + Lossless FFmpeg Mux!
  if (platform === 'bilibili' && parsedInfo?.formats?.length) {
    const hCap = Number(maxHeight || 1080);
    const fmts = parsedInfo.formats;
    const videoCandidates = fmts
      .filter((f) => f.vcodec && f.vcodec !== 'none' && (!f.acodec || f.acodec === 'none') && (f.height || 0) <= hCap && f.url)
      .sort((a, b) => {
        const hDiff = (b.height || 0) - (a.height || 0);
        if (hDiff !== 0) return hDiff;
        const aAvc = String(a.vcodec).startsWith('avc') ? 1 : 0;
        const bAvc = String(b.vcodec).startsWith('avc') ? 1 : 0;
        if (bAvc !== aAvc) return bAvc - aAvc;
        return (b.tbr || 0) - (a.tbr || 0);
      });
    const audioCandidates = fmts
      .filter((f) => f.acodec && f.acodec !== 'none' && (!f.vcodec || f.vcodec === 'none') && f.url)
      .sort((a, b) => (b.abr || b.tbr || 0) - (a.abr || a.tbr || 0));

    const bestV = videoCandidates[0];
    const bestA = audioCandidates[0];
    if (bestV && bestA) {
      logger?.info(`⚡ Bilibili Direct HD: Luồng ${bestV.height || ''}p (${bestV.format_id}) + Audio (${bestA.format_id})`, 19);
      const rawV = path.join(jobDir, '_bili_v.m4s');
      const rawA = path.join(jobDir, '_bili_a.m4s');
      const finalMp4 = path.join(jobDir, 'source.mp4');

      await downloadRangeStreamToFile(
        bestV.url,
        { Referer: 'https://www.bilibili.com/', ...(bestV.http_headers || {}) },
        rawV,
        `Bilibili Video ${bestV.height || ''}p`,
        logger,
        20,
        78
      );
      await downloadRangeStreamToFile(
        bestA.url,
        { Referer: 'https://www.bilibili.com/', ...(bestA.http_headers || {}) },
        rawA,
        'Bilibili Audio HD',
        logger,
        79,
        90
      );

      logger?.info('🔧 FFmpeg đang ghép Video + Audio (lossless copy, 0% giảm chất lượng)...', 92);
      await runCmd(FFMPEG_BIN, ['-y', '-i', rawV, '-i', rawA, '-c', 'copy', '-movflags', '+faststart', finalMp4]);
      try { fs.unlinkSync(rawV); } catch {}
      try { fs.unlinkSync(rawA); } catch {}

      const coverPath = await saveOriginalCoverImage(meta.thumbnail, jobDir);
      logger?.ok(`✅ Đã tải & ghép xong Bilibili ${bestV.height || ''}p HD!`, 99);
      return { meta, videoPath: finalMp4, srtPath: null, coverPath };
    }
  }

  // Standard yt-dlp stream download + FFmpeg merge
  const hCap = Number(maxHeight || 1080);
  const outTemplate = path.join(jobDir, 'source.%(ext)s');
  const subArgs = downloadSubs
    ? ['--write-subs', '--write-auto-subs', '--sub-langs', 'vi.*,zh.*,en.*,vi,zh,en', '--sub-format', 'vtt/srt']
    : [];

  try {
    await runCmdStream(
      ytdlp,
      [
        ...commonArgs,
        '--newline',
        '--progress',
        '--no-playlist',
        '--ignore-errors',
        '--ffmpeg-location',
        path.dirname(FFMPEG_BIN),
        '-f',
        `bestvideo[height<=${hCap}]+bestaudio/best[height<=${hCap}]/best`,
        '--merge-output-format',
        'mp4',
        ...subArgs,
        '-o',
        outTemplate,
        url,
      ],
      {},
      (line) => {
        const m = line.match(/\[download\]\s+(\d+(?:\.\d+)?)%.*?at\s+(\S+).*?ETA\s+(\S+)/);
        if (m) {
          const pct = Math.min(95, 18 + Math.round(parseFloat(m[1]) * 0.74));
          logger?.stream(`⬇️ Đang tải: ${m[1]}% • ${m[2]} • Còn ${m[3]}`, pct);
        }
      }
    );
  } catch (err) {
    if (platform === 'douyin') {
      const fallbackDouyin = await tryDouyinDirectNoWatermark(url, jobDir, logger);
      if (fallbackDouyin) {
        const coverPath = await saveOriginalCoverImage(fallbackDouyin.meta.thumbnail, jobDir);
        return { ...fallbackDouyin, coverPath };
      }
    }
    throw err;
  }

  const files = fs.readdirSync(jobDir);
  const videoFile = files.find((f) => f.startsWith('source') && /\.(mp4|mkv|webm|mov)$/i.test(f));
  if (!videoFile) {
    if (platform === 'douyin') {
      const fallbackDouyin = await tryDouyinDirectNoWatermark(url, jobDir, logger);
      if (fallbackDouyin) {
        const coverPath = await saveOriginalCoverImage(fallbackDouyin.meta.thumbnail, jobDir);
        return { ...fallbackDouyin, coverPath };
      }
    }
    throw new Error('Không tìm thấy file video sau khi tải. Nếu link Douyin yêu cầu đăng nhập, hãy chọn Cookie trình duyệt (Edge/Chrome).');
  }

  const subFile = files.find((f) => f.endsWith('.srt')) || files.find((f) => f.endsWith('.vtt'));
  let srtPath = null;
  if (subFile) {
    const raw = fs.readFileSync(path.join(jobDir, subFile), 'utf8');
    srtPath = path.join(jobDir, 'source.srt');
    fs.writeFileSync(srtPath, subFile.endsWith('.vtt') ? vttToSrt(raw) : raw, 'utf8');
  }

  const coverPath = await saveOriginalCoverImage(meta.thumbnail, jobDir);
  return { meta, videoPath: path.join(jobDir, videoFile), srtPath, coverPath };
}
