import fs from 'fs';
import path from 'path';
import { FFMPEG_BIN, FFPROBE_BIN, runCmd, runCmdStream } from './downloader.js';

export async function getMediaDuration(filePath) {
  try {
    const { stdout } = await runCmd(FFPROBE_BIN, [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      filePath,
    ]);
    const dur = parseFloat(String(stdout).trim());
    return Number.isFinite(dur) && dur > 0 ? dur : 0;
  } catch {
    return 0;
  }
}

export async function getVideoDimensions(filePath) {
  try {
    const { stdout } = await runCmd(FFPROBE_BIN, [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width,height',
      '-of',
      'csv=p=0:s=x',
      filePath,
    ]);
    const [w, h] = String(stdout).trim().split('x').map(Number);
    if (w > 0 && h > 0) return { width: w, height: h };
  } catch {}
  return { width: 1280, height: 720 };
}

/**
 * Extract N (default 6) sharp, high-contrast HD candidate frames evenly spaced across a video!
 * Preserves full native framing cleanly so the interactive Thumbnail Studio Canvas can zoom/pan freely
 * to hide Bilibili/Douyin corner watermarks & bottom hardcoded subtitles!
 */
export async function extractThumbnailFrames(
  videoPath,
  outDir,
  { count = 6, aspectRatio = '16:9', autoZoomHideLogo = false } = {}
) {
  fs.mkdirSync(outDir, { recursive: true });
  const dur = Math.max(2, await getMediaDuration(videoPath));
  const { width: srcW, height: srcH } = await getVideoDimensions(videoPath);
  const srcIsVertical = srcH > srcW;
  const targetIsVertical = aspectRatio === '9:16';
  const targetW = targetIsVertical ? 1080 : 1280;
  const targetH = targetIsVertical ? 1920 : 720;

  const n = Math.max(2, Math.min(12, Number(count || 6)));
  const fractions = [];
  for (let i = 0; i < n; i++) {
    fractions.push(0.08 + (0.82 * i) / Math.max(1, n - 1));
  }
  const times = [...new Set(fractions.map((f) => Math.min(Math.max(0.5, +(dur * f).toFixed(1)), Math.max(0.5, +(dur - 0.5).toFixed(1)))))];

  const frames = [];
  for (let i = 0; i < times.length; i++) {
    const sec = times[i];
    const fileName = `frame_${i + 1}_${targetIsVertical ? '916' : '169'}_${Math.round(sec)}s.jpg`;
    const outPath = path.join(outDir, fileName);
    await extractSingleFrameAt(videoPath, outPath, {
      sec,
      targetW,
      targetH,
      srcIsVertical,
      targetIsVertical,
      autoZoomHideLogo,
    });
    frames.push({ index: i + 1, sec, fileName, outputPath: outPath });
  }
  return { duration: dur, srcWidth: srcW, srcHeight: srcH, frames };
}

/**
 * Extract 1 ultra-crisp frame at an exact timestamp (sec)
 */
export async function extractSingleFrameAt(
  videoPath,
  outPath,
  { sec = 5, targetW = 1280, targetH = 720, srcIsVertical = null, targetIsVertical = null, autoZoomHideLogo = false } = {}
) {
  if (srcIsVertical === null || targetIsVertical === null) {
    const dims = await getVideoDimensions(videoPath);
    srcIsVertical = dims.height > dims.width;
    targetIsVertical = targetH > targetW;
  }

  const args = ['-y', '-ss', String(Math.max(0, Number(sec || 0))), '-i', videoPath];
  // Optional pre-crop to hide top-right Bilibili/Douyin watermark + bottom hardcoded Chinese subtitle bar
  const preCrop = autoZoomHideLogo ? 'crop=iw*0.86:ih*0.74:iw*0.04:ih*0.10,' : '';

  if (srcIsVertical !== targetIsVertical) {
    const fc = [
      `[0:v]${preCrop}split=2[bg0][fg0]`,
      `[bg0]scale=${targetW}:${targetH}:force_original_aspect_ratio=increase:flags=lanczos,crop=${targetW}:${targetH},boxblur=22:4,eq=brightness=-0.12[bg]`,
      `[fg0]scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease:flags=lanczos,unsharp=3:3:0.45[fg]`,
      `[bg][fg]overlay=(W-w)/2:(H-h)/2[out]`,
    ].join(';');
    args.push('-filter_complex', fc, '-map', '[out]');
  } else {
    const vf = `${preCrop}scale=${targetW}:${targetH}:force_original_aspect_ratio=increase:flags=lanczos,crop=${targetW}:${targetH},unsharp=3:3:0.45`;
    args.push('-vf', vf);
  }

  args.push('-frames:v', '1', '-q:v', '2', outPath);
  await runCmd(FFMPEG_BIN, args);
  return outPath;
}

/**
 * Lossless Fast Multi-Episode Splitter (FFmpeg stream-copy: splits even 7-10 hour 25GB movies in seconds!)
 */
export async function splitLongVideoIntoEpisodes({
  videoPath,
  outRootDir,
  baseName = 'bili_movie',
  segmentMinutes = 20,
  logger = null,
}) {
  const segSec = Math.max(30, Math.min(10800, Math.round(Number(segmentMinutes || 20) * 60)));
  const totalDur = await getMediaDuration(videoPath);
  const estCount = Math.max(1, Math.ceil((totalDur || segSec) / segSec));

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const parentFolder = `${baseName}_BO_${stamp}`;
  const parentDir = path.join(outRootDir, parentFolder);
  const tmpDir = path.join(parentDir, `_tmp_${Date.now()}`);
  fs.mkdirSync(tmpDir, { recursive: true });

  logger?.info(
    `✂️ Đang cắt video dài (${Math.round(totalDur / 60)} phút) thành ~${estCount} tập × ${segmentMinutes} phút (FFmpeg stream-copy giữ 100% độ nét gốc)...`,
    18
  );

  try {
    await runCmdStream(
      FFMPEG_BIN,
      [
        '-y',
        '-i',
        videoPath,
        '-map',
        '0:v:0',
        '-map',
        '0:a:0?',
        '-c',
        'copy',
        '-f',
        'segment',
        '-segment_time',
        String(segSec),
        '-reset_timestamps',
        '1',
        path.join(tmpDir, 'part_%03d.mp4'),
      ],
      {},
      (line) => {
        const m = line.match(/time=(\d+:\d+:\d+\.\d+).*?speed=\s*(\S+)/);
        if (m) logger?.stream(`✂️ FFmpeg đang tách tập: tới mốc ${m[1]} (tốc độ ${m[2]})`, 65);
      }
    );

    const parts = fs
      .readdirSync(tmpDir)
      .filter((f) => f.startsWith('part_') && f.endsWith('.mp4'))
      .sort();

    const episodes = [];
    for (let i = 0; i < parts.length; i++) {
      const partPath = path.join(tmpDir, parts[i]);
      const dur = await getMediaDuration(partPath);
      if (i > 0 && dur < 5) {
        try { fs.unlinkSync(partPath); } catch {}
        continue;
      }
      const epNum = String(episodes.length + 1).padStart(2, '0');
      const epFile = `${baseName}_Tap${epNum}.mp4`;
      const finalMp4 = path.join(parentDir, epFile);
      fs.renameSync(partPath, finalMp4);
      episodes.push({
        episode: episodes.length + 1,
        fileName: epFile,
        folder: parentFolder,
        mp4Path: finalMp4,
        durationSec: Math.round(dur),
      });
    }
    return { totalDurationSec: Math.round(totalDur), parentFolder, parentDir, episodes };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

/**
 * Cut a specific [startSec .. endSec] clip from a video:
 * - mode 'copy_169': blazing-fast lossless stream copy
 * - mode 'vertical_916': blurred ambient 9:16 vertical Short/Reels frame with golden border
 */
export async function cutCustomClip({
  videoPath,
  outDir,
  startSec = 0,
  endSec = 60,
  mode = 'copy_169',
  outputName = '',
  logger = null,
}) {
  fs.mkdirSync(outDir, { recursive: true });
  const totalDur = await getMediaDuration(videoPath);
  const s = Math.max(0, Number(startSec || 0));
  const e = totalDur > 0 ? Math.min(totalDur, Number(endSec || s + 60)) : Number(endSec || s + 60);
  const dur = Math.max(1, +(e - s).toFixed(2));

  const stamp = Math.round(s) + 's_' + Math.round(s + dur) + 's';
  const fileName = outputName || (mode === 'vertical_916' ? `clip_916_${stamp}.mp4` : `clip_${stamp}.mp4`);
  const outPath = path.join(outDir, fileName);

  if (mode === 'vertical_916') {
    logger?.info(`📱 Đang xuất clip dọc 9:16 (${s}s → ${(s + dur).toFixed(1)}s = ${dur}s)...`, 25);
    const fc = [
      `[0:v]split=2[bg0][fg0]`,
      `[bg0]scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:1920,gblur=sigma=22:steps=2,eq=brightness=-0.12:saturation=1.12[bg]`,
      `[fg0]scale=1300:732:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:732:(iw-1080)/2:(ih-732)/2,pad=1080:736:0:2:color=0xEAB308[fg]`,
      `[bg][fg]overlay=0:592[vout]`,
    ].join(';');
    await runCmdStream(
      FFMPEG_BIN,
      [
        '-y',
        '-ss',
        String(s),
        '-t',
        String(dur),
        '-i',
        videoPath,
        '-filter_complex',
        fc,
        '-map',
        '[vout]',
        '-map',
        '0:a?',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '20',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-movflags',
        '+faststart',
        outPath,
      ],
      {},
      (line) => {
        const m = line.match(/time=(\d+:\d+:\d+\.\d+).*?speed=\s*(\S+)/);
        if (m) logger?.stream(`📱 FFmpeg 9:16: ${m[1]} (${m[2]})`, 70);
      }
    );
  } else {
    logger?.info(`✂️ Đang cắt nhanh clip gốc (${s}s → ${(s + dur).toFixed(1)}s = ${dur}s, giữ 100% chất lượng)...`, 30);
    await runCmd(FFMPEG_BIN, [
      '-y',
      '-ss',
      String(s),
      '-t',
      String(dur),
      '-i',
      videoPath,
      '-c',
      'copy',
      '-movflags',
      '+faststart',
      outPath,
    ]);
  }

  return { outputPath: outPath, fileName, startSec: s, durationSec: dur };
}
