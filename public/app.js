const $ = (id) => document.getElementById(id);

let libraryItems = [];
let thumbBgImg = null;
let isDraggingCanvas = false;
let dragStartX = 0;
let dragStartY = 0;
let dragStartPanX = 0;
let dragStartPanY = 0;

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function switchTab(name) {
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${name}`));
  if (name === 'library' || name === 'thumbnail' || name === 'splitter') {
    loadLibrary();
  }
  if (name === 'thumbnail') {
    renderThumbCanvas();
  }
}

function appendLog(msg, level = 'info', pct = null) {
  const box = $('logBox');
  if (box) {
    const color =
      level === 'err' ? '#fca5a5' : level === 'ok' || level === 'done' ? '#86efac' : level === 'warn' ? '#fde047' : '#cbd5e1';
    const div = document.createElement('div');
    div.style.color = color;
    div.textContent = `[${new Date().toLocaleTimeString('vi-VN', { hour12: false })}] ${msg}`;
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
  }
  if (pct !== null && Number.isFinite(Number(pct))) {
    const p = Math.max(0, Math.min(100, Math.round(Number(pct))));
    if ($('progFill')) $('progFill').style.width = `${p}%`;
    if ($('progPct')) $('progPct').textContent = `${p}%`;
  }
  if ($('progLabel') && msg) {
    $('progLabel').textContent = msg.slice(0, 95);
  }
}

// Connect SSE real-time stream
function initSse() {
  const es = new EventSource('/api/events');
  es.onmessage = (ev) => {
    try {
      const d = JSON.parse(ev.data);
      appendLog(d.message, d.level, d.pct);
    } catch {}
  };
}

async function checkStatus() {
  try {
    const r = await fetch('/api/status');
    const d = await r.json();
    const badge = $('badgeTools');
    if (d.ok && d.ffmpeg && d.ytdlp) {
      badge.textContent = '✅ FFmpeg + yt-dlp Sẵn Sàng';
      badge.classList.add('ok');
    } else {
      badge.textContent = '⚠️ Đang chuẩn bị công cụ...';
    }
    if ($('libPathLabel') && d.downloadsDir) {
      $('libPathLabel').textContent = `Đường dẫn lưu trên máy: ${d.downloadsDir}`;
    }
  } catch {}
}

function parseLinesToUrls(rawText) {
  return String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /https?:\/\//i.test(l));
}

// ---------------- TAB 1: INSPECT & DOWNLOAD ----------------
async function inspectFirstUrl() {
  const urls = parseLinesToUrls($('dlUrls').value);
  if (!urls.length) return alert('Hãy dán ít nhất 1 link Bilibili hoặc Douyin!');
  const btn = $('btnInspect');
  btn.disabled = true;
  btn.textContent = '⏳ Đang kiểm tra...';
  try {
    const r = await fetch('/api/video/inspect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: urls[0],
        cookieBrowser: $('dlCookie').value,
      }),
    });
    const d = await r.json();
    if (!d.ok) throw new Error(d.error || 'Không đọc được thông tin video');
    const info = d.info;
    const box = $('inspectBox');
    box.classList.remove('hidden');
    const mins = Math.floor((info.duration || 0) / 60);
    const secs = Math.round((info.duration || 0) % 60);
    const proxyThumb = info.thumbnail ? `/api/proxy-image?url=${encodeURIComponent(info.thumbnail)}` : '';
    box.innerHTML = `
      ${proxyThumb ? `<img src="${esc(proxyThumb)}" alt="cover" />` : ''}
      <div style="flex:1;min-width:0">
        <div style="font-size:0.74rem;color:#38bdf8;font-weight:800;text-transform:uppercase">${esc(info.platform)} • ${mins}p${secs}s ${info.uploader ? '• ' + esc(info.uploader) : ''}</div>
        <div style="font-weight:800;margin:4px 0;word-break:break-word">${esc(info.title)}</div>
        <div class="muted">Độ phân giải hỗ trợ: ${info.resolutions?.length ? info.resolutions.map((h) => h + 'p').join(', ') : 'HD Auto'}</div>
        ${proxyThumb ? `<button class="btn secondary mt-8" style="padding:4px 10px;font-size:0.76rem" onclick="useExternalCoverInThumb('${esc(proxyThumb)}')">🖼️ Đưa Ảnh Bìa Này Sang Xưởng Thumbnail</button>` : ''}
      </div>
    `;
  } catch (err) {
    alert('Lỗi kiểm tra link: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '🔍 Xem Trước Thông Tin & Ảnh Bìa';
  }
}

function useExternalCoverInThumb(imgUrl) {
  const srcUrl = /^https?:\/\//i.test(imgUrl)
    ? `/api/proxy-image?url=${encodeURIComponent(imgUrl)}`
    : imgUrl;
  const img = new Image();
  img.onload = () => {
    thumbBgImg = img;
    switchTab('thumbnail');
    renderThumbCanvas();
  };
  img.onerror = () => alert('Không nạp được ảnh bìa — hãy thử bấm Tải Video để lưu sẵn cover_original.jpg!');
  img.src = srcUrl;
}

async function startBatchDownload() {
  const urls = parseLinesToUrls($('dlUrls').value);
  if (!urls.length) return alert('Vui lòng dán ít nhất 1 link Bilibili hoặc Douyin (có http/https)!');

  const btn = $('btnDownload');
  btn.disabled = true;
  $('logBox').innerHTML = '';
  const qualityVal = $('dlQuality').value;
  const audioOnly = qualityVal === 'audio';
  const maxHeight = audioOnly ? 1080 : Number(qualityVal || 1080);
  const cookieBrowser = $('dlCookie').value;
  const customName = $('dlCustomName').value.trim();

  const recentBox = $('recentDownloads');
  if (recentBox.querySelector('.muted')) recentBox.innerHTML = '';

  for (let i = 0; i < urls.length; i++) {
    const u = urls[i];
    btn.textContent = `⏳ Đang tải (${i + 1}/${urls.length})...`;
    appendLog(`🚀 [${i + 1}/${urls.length}] Bắt đầu tải: ${u}`, 'info', 5);
    try {
      const r = await fetch('/api/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: u,
          maxHeight,
          audioOnly,
          cookieBrowser,
          customName: urls.length === 1 ? customName : customName ? `${customName}_${i + 1}` : '',
        }),
      });
      const d = await r.json();
      if (!d.ok) throw new Error(d.error || 'Tải thất bại');

      const card = document.createElement('div');
      card.className = 'inspect-card';
      card.style.marginTop = '0';
      card.innerHTML = `
        ${d.coverUrl ? `<img src="${d.coverUrl}" alt="cover" />` : ''}
        <div style="flex:1;min-width:0">
          <div style="font-weight:800;font-size:0.9rem;word-break:break-word">✅ ${esc(d.meta?.title || d.folder)}</div>
          <div class="muted">Thư mục: <code>${esc(d.folder)}</code></div>
          <div class="btn-row mt-8">
            <a class="btn primary" style="padding:5px 10px;font-size:0.76rem" href="${d.videoUrl}" download>⬇️ Tải File</a>
            <button class="btn pink" style="padding:5px 10px;font-size:0.76rem" onclick="openInThumbnailStudio('${esc(d.folder)}')">🖼️ Cắt &amp; Làm Thumbnail</button>
            <button class="btn secondary" style="padding:5px 10px;font-size:0.76rem" onclick="openInSplitter('${esc(d.folder)}')">✂️ Cắt Tập / Clip</button>
            ${d.coverUrl ? `<a class="file-chip" href="${d.coverUrl}" download>🖼️ Ảnh bìa gốc</a>` : ''}
            ${d.srtUrl ? `<a class="file-chip" href="${d.srtUrl}" download>📝 Phụ đề .SRT</a>` : ''}
          </div>
        </div>
      `;
      recentBox.prepend(card);
    } catch (err) {
      appendLog(`❌ [${i + 1}/${urls.length}] Lỗi: ${err.message}`, 'err');
    }
  }

  btn.disabled = false;
  btn.textContent = '⬇️ Tải Ngay Về Máy';
  await loadLibrary();
}

// ---------------- LIBRARY & FOLDER SELECTORS ----------------
async function loadLibrary() {
  try {
    const r = await fetch('/api/library');
    const d = await r.json();
    if (!d.ok) return;
    libraryItems = d.items || [];
    if ($('libCount')) $('libCount').textContent = libraryItems.length;

    // Populate dropdowns
    const videoFolders = libraryItems.filter((x) => x.hasVideo);
    for (const selId of ['thFolderSelect', 'spFolderSelect', 'clFolderSelect']) {
      const sel = $(selId);
      if (!sel) continue;
      const prev = sel.value;
      sel.innerHTML =
        `<option value="">-- Chọn video trong downloads/ (${videoFolders.length}) --</option>` +
        videoFolders.map((it) => `<option value="${esc(it.folder)}">${esc(it.title)} (${esc(it.folder)})</option>`).join('');
      if (prev && videoFolders.some((x) => x.folder === prev)) sel.value = prev;
    }

    // Render Library Grid
    const grid = $('libGrid');
    if (!grid) return;
    if (!libraryItems.length) {
      grid.innerHTML = '<div class="muted">Kho chưa có video hay ảnh nào. Hãy tải link Bilibili / Douyin ở Tab 1!</div>';
      return;
    }
    grid.innerHTML = libraryItems
      .map((it) => {
        const mins = it.duration ? `${Math.floor(it.duration / 60)}p${Math.round(it.duration % 60)}s` : '';
        return `<div class="lib-item">
          ${
            it.coverUrl
              ? `<img class="lib-cover" src="${it.coverUrl}" alt="cover" />`
              : it.mainVideoUrl
              ? `<video class="lib-cover" src="${it.mainVideoUrl}" muted preload="metadata"></video>`
              : `<div class="lib-cover"></div>`
          }
          <div class="lib-body">
            <div class="lib-title">${esc(it.title)}</div>
            <div class="muted">${it.platform ? `<b>${esc(it.platform.toUpperCase())}</b> • ` : ''}${mins} • <code>${esc(it.folder)}</code></div>
            <div class="btn-row">
              ${it.hasVideo ? `<button class="btn pink" style="padding:5px 10px;font-size:0.75rem" onclick="openInThumbnailStudio('${esc(it.folder)}')">🖼️ Làm Thumbnail</button>` : ''}
              ${it.hasVideo ? `<button class="btn secondary" style="padding:5px 10px;font-size:0.75rem" onclick="openInSplitter('${esc(it.folder)}')">✂️ Cắt Tập/Clip</button>` : ''}
              <button class="btn danger" style="padding:5px 10px;font-size:0.75rem;margin-left:auto" onclick="deleteLibraryFolder('${esc(it.folder)}')">🗑️ Xóa</button>
            </div>
            <div class="btn-row" style="margin-top:4px">
              ${it.files
                .slice(0, 8)
                .map((f) => `<a class="file-chip" href="${f.url}" download title="${f.sizeKb} KB">⬇️ ${esc(f.name)}</a>`)
                .join('')}
            </div>
          </div>
        </div>`;
      })
      .join('');
  } catch {}
}

async function deleteLibraryFolder(folder) {
  if (!confirm(`Xóa vĩnh viễn thư mục "${folder}"?`)) return;
  await fetch('/api/library/delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ folder }),
  });
  await loadLibrary();
}

function openInThumbnailStudio(folder) {
  switchTab('thumbnail');
  setTimeout(async () => {
    await loadLibrary();
    $('thFolderSelect').value = folder;
    onThumbVideoChange();
    extractAutoFrames();
  }, 60);
}

function openInSplitter(folder) {
  switchTab('splitter');
  setTimeout(async () => {
    await loadLibrary();
    $('spFolderSelect').value = folder;
    $('clFolderSelect').value = folder;
  }, 60);
}

// ---------------- TAB 2: THUMBNAIL STUDIO ----------------
function onThumbVideoChange() {
  const folder = $('thFolderSelect').value;
  const item = libraryItems.find((x) => x.folder === folder);
  const wrap = $('thVideoPlayerWrap');
  const vid = $('thVideoPlayer');
  if (item && item.mainVideoUrl) {
    wrap.classList.remove('hidden');
    vid.src = item.mainVideoUrl;
  } else {
    wrap.classList.add('hidden');
    vid.removeAttribute('src');
  }
}

function getSelectedAspectRatio() {
  return $('thAspect').value === '1080x1920' ? '9:16' : '16:9';
}

function onThumbAspectChange() {
  const [w, h] = $('thAspect').value.split('x').map(Number);
  const canvas = $('thumbCanvas');
  canvas.width = w;
  canvas.height = h;
  renderThumbCanvas();
}

async function extractAutoFrames() {
  const folder = $('thFolderSelect').value;
  if (!folder) return alert('Hãy chọn 1 video trong kho hoặc tải file MP4 từ máy ở ô bên dưới!');
  const strip = $('thFramesStrip');
  strip.innerHTML = '<div class="muted">⏳ FFmpeg đang trích xuất 6 khung hình HD sắc nét...</div>';
  try {
    const fd = new FormData();
    fd.append('folder', folder);
    fd.append('count', '6');
    fd.append('aspectRatio', getSelectedAspectRatio());
    const r = await fetch('/api/thumbnail/frames', { method: 'POST', body: fd });
    const d = await r.json();
    if (!d.ok) throw new Error(d.error);
    renderFramesStrip(d.frames || []);
  } catch (err) {
    strip.innerHTML = `<div style="color:#fca5a5;font-size:0.8rem">❌ ${esc(err.message)}</div>`;
  }
}

function renderFramesStrip(frames) {
  const strip = $('thFramesStrip');
  if (!frames.length) {
    strip.innerHTML = '';
    return;
  }
  strip.innerHTML = frames
    .map(
      (f, idx) => `<div class="frame-thumb ${idx === 0 ? 'active' : ''}" onclick="selectFrameUrl('${f.url}', this)">
        <img src="${f.url}" alt="frame" />
        <span>${Math.round(f.sec)}s</span>
      </div>`
    )
    .join('');
  selectFrameUrl(frames[0].url, strip.querySelector('.frame-thumb'));
}

function selectFrameUrl(url, el) {
  document.querySelectorAll('.frame-thumb').forEach((x) => x.classList.remove('active'));
  if (el) el.classList.add('active');
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    thumbBgImg = img;
    renderThumbCanvas();
  };
  img.src = url;
}

function captureCurrentVideoFrame() {
  const vid = $('thVideoPlayer');
  if (!vid || !vid.videoWidth) return alert('Hãy bấm Play/tua video tới cảnh đẹp cần chụp trước!');
  const off = document.createElement('canvas');
  off.width = vid.videoWidth;
  off.height = vid.videoHeight;
  off.getContext('2d').drawImage(vid, 0, 0, off.width, off.height);
  const img = new Image();
  img.onload = () => {
    thumbBgImg = img;
    renderThumbCanvas();
  };
  img.src = off.toDataURL('image/jpeg', 0.96);
}

function loadOriginalCoverIntoCanvas() {
  const folder = $('thFolderSelect').value;
  const item = libraryItems.find((x) => x.folder === folder);
  if (!item?.coverUrl) return alert('Video này không có file ảnh bìa gốc (cover_original.jpg).');
  selectFrameUrl(item.coverUrl, null);
}

async function handleLocalThumbFile(input) {
  const file = input.files?.[0];
  if (!file) return;
  if (file.type.startsWith('image/')) {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        thumbBgImg = img;
        renderThumbCanvas();
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  } else {
    // Upload local video to extract 6 HD frames
    const strip = $('thFramesStrip');
    strip.innerHTML = '<div class="muted">⏳ Đang cắt 6 khung HD từ video máy tính...</div>';
    const fd = new FormData();
    fd.append('video', file);
    fd.append('count', '6');
    fd.append('aspectRatio', getSelectedAspectRatio());
    const r = await fetch('/api/thumbnail/frames', { method: 'POST', body: fd });
    const d = await r.json();
    if (!d.ok) return alert(d.error);
    await loadLibrary();
    $('thFolderSelect').value = d.folder;
    onThumbVideoChange();
    renderFramesStrip(d.frames || []);
  }
}

function applySmartHideLogoZoom() {
  $('thZoom').value = '126';
  $('thPanX').value = '-5';
  $('thPanY').value = '-4';
  $('thContrast').value = '112';
  $('thSat').value = '116';
  renderThumbCanvas();
}

function resetZoomAndColor() {
  $('thZoom').value = '100';
  $('thPanX').value = '0';
  $('thPanY').value = '0';
  $('thContrast').value = '110';
  $('thSat').value = '115';
  $('thBright').value = '102';
  renderThumbCanvas();
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function renderThumbCanvas() {
  const canvas = $('thumbCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;

  const zoom = Number($('thZoom').value || 100) / 100;
  const panX = Number($('thPanX').value || 0) / 100;
  const panY = Number($('thPanY').value || 0) / 100;
  const contrast = Number($('thContrast').value || 110);
  const sat = Number($('thSat').value || 115);
  const bright = Number($('thBright').value || 102);

  $('lblZoom').textContent = Math.round(zoom * 100);
  $('lblPanX').textContent = Math.round(panX * 100);
  $('lblPanY').textContent = Math.round(panY * 100);
  $('lblContrast').textContent = contrast;
  $('lblSat').textContent = sat;
  $('lblBright').textContent = bright;
  $('lblFontSize').textContent = $('thFontSize').value;
  $('lblTextY').textContent = $('thTextY').value;

  ctx.save();
  ctx.clearRect(0, 0, W, H);

  // 1. Background image with Zoom + Pan + Color Grade
  if (thumbBgImg) {
    ctx.filter = `contrast(${contrast}%) saturate(${sat}%) brightness(${bright}%)`;
    const iw = thumbBgImg.width;
    const ih = thumbBgImg.height;
    const baseScale = Math.max(W / iw, H / ih) * zoom;
    const dw = iw * baseScale;
    const dh = ih * baseScale;
    const dx = (W - dw) / 2 + panX * W * 0.5;
    const dy = (H - dh) / 2 + panY * H * 0.5;
    ctx.drawImage(thumbBgImg, dx, dy, dw, dh);
    ctx.filter = 'none';
  } else {
    const bgGrad = ctx.createLinearGradient(0, 0, W, H);
    bgGrad.addColorStop(0, '#0f172a');
    bgGrad.addColorStop(1, '#1e1b4b');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.font = '700 28px "Be Vietnam Pro", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Chọn video để cắt khung hình hoặc tải ảnh lên', W / 2, H / 2 - 20);
  }

  const line1 = $('thLine1').value.trim();
  const line2 = $('thLine2').value.trim();

  // 2. Cinematic bottom shadow gradient ONLY when headline text is present
  if (line1 || line2) {
    const grad = ctx.createLinearGradient(0, H * 0.44, 0, H);
    grad.addColorStop(0, 'rgba(4, 8, 18, 0)');
    grad.addColorStop(0.55, 'rgba(4, 8, 18, 0.58)');
    grad.addColorStop(1, 'rgba(4, 8, 18, 0.90)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, H * 0.44, W, H * 0.56);
  }

  const scaleFactor = W / 1280;
  const fontFamily = `"${$('thFont').value}", "Segoe UI", sans-serif`;

  // 3. Top-Left Episode Badge
  const badgeLeft = $('thBadgeLeft').value.trim();
  if (badgeLeft) {
    const bfSize = Math.round(32 * scaleFactor);
    ctx.font = `900 ${bfSize}px ${fontFamily}`;
    const tw = ctx.measureText(badgeLeft).width;
    const bx = Math.round(34 * scaleFactor);
    const by = Math.round(28 * scaleFactor);
    const bw = tw + Math.round(42 * scaleFactor);
    const bh = bfSize + Math.round(24 * scaleFactor);

    drawRoundedRect(ctx, bx, by, bw, bh, Math.round(13 * scaleFactor));
    ctx.fillStyle = 'rgba(185, 28, 28, 0.94)';
    ctx.fill();
    ctx.lineWidth = Math.max(2, Math.round(3 * scaleFactor));
    ctx.strokeStyle = '#facc15';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeLeft, bx + Math.round(21 * scaleFactor), by + bh / 2 + 1);
  }

  // 4. Top-Right Channel Brand Tag
  const badgeRight = $('thBadgeRight').value.trim();
  if (badgeRight) {
    const rfSize = Math.round(23 * scaleFactor);
    ctx.font = `800 ${rfSize}px ${fontFamily}`;
    const tw = ctx.measureText(badgeRight).width;
    const bw = tw + Math.round(34 * scaleFactor);
    const bh = rfSize + Math.round(20 * scaleFactor);
    const bx = W - bw - Math.round(28 * scaleFactor);
    const by = Math.round(28 * scaleFactor);

    drawRoundedRect(ctx, bx, by, bw, bh, Math.round(10 * scaleFactor));
    ctx.fillStyle = 'rgba(8, 13, 26, 0.82)';
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, Math.round(2 * scaleFactor));
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.78)';
    ctx.stroke();

    ctx.fillStyle = '#facc15';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeRight, bx + Math.round(17 * scaleFactor), by + bh / 2 + 1);
  }

  // 5. Big Bold 2-Line High-CTR Headline
  const baseSize = Math.round(Number($('thFontSize').value || 86) * scaleFactor);
  const yPct = Number($('thTextY').value || 78) / 100;
  const align = $('thAlign').value;
  const xAnchor = align === 'center' ? W / 2 : Math.round(48 * scaleFactor);

  const drawHeadline = (txt, sizePx, yPos, color) => {
    if (!txt) return;
    ctx.font = `900 ${sizePx}px ${fontFamily}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;

    // Deep drop shadow
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.92)';
    ctx.shadowBlur = Math.round(18 * scaleFactor);
    ctx.shadowOffsetX = Math.round(4 * scaleFactor);
    ctx.shadowOffsetY = Math.round(6 * scaleFactor);
    ctx.lineWidth = Math.max(6, Math.round(sizePx * 0.16));
    ctx.strokeStyle = '#07090f';
    ctx.strokeText(txt, xAnchor, yPos);
    ctx.restore();

    // Crisp outline + vibrant fill
    ctx.lineWidth = Math.max(5, Math.round(sizePx * 0.14));
    ctx.strokeStyle = '#07090f';
    ctx.strokeText(txt, xAnchor, yPos);
    ctx.fillStyle = color;
    ctx.fillText(txt, xAnchor, yPos);
  };

  const y1 = line2 ? H * yPct - baseSize * 0.58 : H * yPct;
  const y2 = H * yPct + baseSize * 0.56;
  drawHeadline(line1, baseSize, y1, $('thColor1').value);
  drawHeadline(line2, Math.round(baseSize * 0.87), y2, $('thColor2').value);

  ctx.restore();
}

// Mouse drag on Thumbnail Canvas to pan X/Y smoothly
function initCanvasDrag() {
  const canvas = $('thumbCanvas');
  if (!canvas) return;
  canvas.addEventListener('pointerdown', (e) => {
    isDraggingCanvas = true;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    dragStartPanX = Number($('thPanX').value || 0);
    dragStartPanY = Number($('thPanY').value || 0);
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!isDraggingCanvas) return;
    const rect = canvas.getBoundingClientRect();
    const dxPct = ((e.clientX - dragStartX) / Math.max(1, rect.width)) * 90;
    const dyPct = ((e.clientY - dragStartY) / Math.max(1, rect.height)) * 90;
    $('thPanX').value = String(Math.max(-45, Math.min(45, Math.round(dragStartPanX + dxPct))));
    $('thPanY').value = String(Math.max(-45, Math.min(45, Math.round(dragStartPanY + dyPct))));
    renderThumbCanvas();
  });
  const stop = () => { isDraggingCanvas = false; };
  canvas.addEventListener('pointerup', stop);
  canvas.addEventListener('pointercancel', stop);
}

function downloadThumbnail(fmt = 'jpeg') {
  const canvas = $('thumbCanvas');
  const mime = fmt === 'png' ? 'image/png' : 'image/jpeg';
  const ext = fmt === 'png' ? 'png' : 'jpg';
  const dataUrl = canvas.toDataURL(mime, 0.94);
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = `thumbnail_CTR_${Date.now()}.${ext}`;
  a.click();
}

async function saveThumbnailToFolder() {
  const canvas = $('thumbCanvas');
  const folder = $('thFolderSelect').value;
  const dataUrl = canvas.toDataURL('image/jpeg', 0.95);
  const r = await fetch('/api/thumbnail/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      folder,
      dataUrl,
      fileName: `thumbnail_CTR_${Date.now()}.jpg`,
    }),
  });
  const d = await r.json();
  if (!d.ok) return alert(d.error);
  $('thSaveStatus').innerHTML = `✅ Đã lưu vào <code>downloads/${esc(d.folder)}/${esc(d.fileName)}</code> — <a href="${d.url}" download style="color:#38bdf8">Tải về ngay</a>`;
  await loadLibrary();
}

// ---------------- TAB 3: SPLITTER & CLIP CUTTER ----------------
function parseTimeInput(str) {
  const s = String(str || '').trim();
  if (!s) return 0;
  if (s.includes(':')) {
    const parts = s.split(':').map(Number);
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
  }
  return Number(s) || 0;
}

async function runSplitEpisodes() {
  const btn = $('btnSplit');
  const out = $('spResult');
  const localPath = $('spLocalPath').value.trim();
  const folder = $('spFolderSelect').value;
  const file = $('spUploadFile').files?.[0];
  if (!localPath && !folder && !file) {
    return alert('Hãy dán đường dẫn file phim, chọn video trong kho, hoặc upload file MP4!');
  }

  btn.disabled = true;
  btn.textContent = '⏳ FFmpeg đang cắt tập siêu tốc...';
  out.innerHTML = '<div class="muted">Đang tách tập bằng FFmpeg stream-copy (giữ 100% chất lượng)...</div>';

  try {
    const fd = new FormData();
    if (file) fd.append('video', file);
    if (localPath) fd.append('localPath', localPath);
    if (folder) fd.append('folder', folder);
    fd.append('baseName', $('spBaseName').value.trim());
    fd.append('segmentMinutes', $('spMinutes').value || '20');

    const r = await fetch('/api/split', { method: 'POST', body: fd });
    const d = await r.json();
    if (!d.ok) throw new Error(d.error);

    out.innerHTML = `
      <div style="color:#86efac;font-weight:700;margin-bottom:8px">✅ Đã tách xong ${d.episodes.length} tập trong <code>downloads/${esc(d.parentFolder)}</code>:</div>
      <div class="btn-row">
        ${d.episodes.map((ep) => `<a class="file-chip" href="${ep.url}" download>🎬 Tập ${ep.episode} (${Math.round(ep.durationSec / 60)}p)</a>`).join('')}
      </div>
    `;
    await loadLibrary();
  } catch (err) {
    out.innerHTML = `<div style="color:#fca5a5">❌ ${esc(err.message)}</div>`;
  } finally {
    btn.disabled = false;
    btn.textContent = '✂️ Bắt Đầu Tách Thành Các Tập Nhỏ';
  }
}

async function runCutClip() {
  const folder = $('clFolderSelect').value;
  if (!folder) return alert('Hãy chọn 1 video nguồn trong kho!');
  const startSec = parseTimeInput($('clStart').value);
  const endSec = parseTimeInput($('clEnd').value);
  if (endSec <= startSec) return alert('Thời gian kết thúc phải lớn hơn thời gian bắt đầu!');

  const btn = $('btnClip');
  const out = $('clResult');
  btn.disabled = true;
  btn.textContent = '⏳ Đang cắt clip...';
  try {
    const r = await fetch('/api/clip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        folder,
        startSec,
        endSec,
        mode: $('clMode').value,
      }),
    });
    const d = await r.json();
    if (!d.ok) throw new Error(d.error);
    out.innerHTML = `
      <div style="color:#86efac;font-weight:700;margin-bottom:8px">✅ Đã xuất clip <code>${esc(d.fileName)}</code> (${d.durationSec}s):</div>
      <video controls src="${d.url}" style="width:100%;max-height:260px;border-radius:10px;background:#000"></video>
      <div class="btn-row mt-8">
        <a class="btn primary" href="${d.url}" download>⬇️ Tải Clip MP4</a>
      </div>
    `;
    await loadLibrary();
  } catch (err) {
    out.innerHTML = `<div style="color:#fca5a5">❌ ${esc(err.message)}</div>`;
  } finally {
    btn.disabled = false;
    btn.textContent = '🎬 Xuất Đoạn Clip Ngay';
  }
}

window.addEventListener('DOMContentLoaded', () => {
  initSse();
  initCanvasDrag();
  checkStatus();
  loadLibrary();
  document.fonts?.ready?.then(() => renderThumbCanvas());
  renderThumbCanvas();
});
