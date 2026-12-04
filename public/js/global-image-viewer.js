/**
 * Global Image Viewer – fully featured, reusable full‑screen viewer
 * 
 * Usage:
 *   openImageViewer(images, index, {
 *     playerName: 'John',
 *     might: '1000',
 *     building: 'Citadel',
 *     onDelete: async (imageData) => { ... },   // optional delete callback
 *     onDownload: (imageData) => { ... }        // optional download callback
 *   });
 */
(function() {
  // ---- Inject missing CSS (keyframes, cursor classes, responsive styles) ----
  const style = document.createElement('style');
  style.textContent = `
    /* ---- Global viewer styles (injected) ---- */
    @keyframes skeletonWave {
      0% { background-position: -200% 0; }
      100% { background-position: 200% 0; }
    }
    @keyframes spin {
      to { transform: rotate(360deg); }
    }

    .global-viewer-img.zoom-in-cursor { cursor: zoom-in; }
    .global-viewer-img.zoom-out-cursor { cursor: zoom-out; }
    .global-viewer-img.grab-cursor { cursor: grab; }
    .global-viewer-img.dragging { cursor: grabbing; }

    .global-viewer-thumb {
      flex: 0 0 56px;
      height: 56px;
      border-radius: 6px;
      overflow: hidden;
      cursor: pointer;
      border: 2px solid transparent;
      transition: border-color 0.15s, transform 0.15s;
      opacity: 0.5;
    }
    .global-viewer-thumb:hover {
      transform: scale(1.05);
      opacity: 0.85;
    }
    .global-viewer-thumb.active {
      border-color: var(--accent-cyan, #4fd1ff);
      opacity: 1;
    }
    .global-viewer-thumb img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }

    .global-viewer-close:hover {
      background: rgba(255, 50, 50, 0.25) !important;
      transform: scale(1.05) !important;
    }

    .global-viewer-nav:hover {
      transform: translateY(-50%) scale(1.05) !important;
    }

    /* ---- Responsive (mobile) ---- */
    @media (max-width: 600px) {
      .global-viewer-close {
        width: 40px !important;
        height: 40px !important;
        font-size: 1.6rem !important;
      }
      .global-viewer-nav {
        width: 36px !important;
        height: 36px !important;
        font-size: 1.6rem !important;
      }
      .global-viewer-nav.prev {
        left: max(8px, env(safe-area-inset-left, 8px)) !important;
      }
      .global-viewer-nav.next {
        right: max(8px, env(safe-area-inset-right, 8px)) !important;
      }
      .global-viewer-info {
        font-size: 0.7rem !important;
        padding: 6px 12px !important;
        gap: 6px 12px !important;
        border-radius: 24px !important;
        margin: 4px 8px !important;
      }
      .global-viewer-info .info-item i {
        font-size: 0.7rem !important;
      }
      .global-viewer-thumb {
        flex: 0 0 44px !important;
        height: 44px !important;
      }
      .global-viewer-controls button {
        width: 28px !important;
        height: 28px !important;
        font-size: 0.9rem !important;
      }
      .global-viewer-controls {
        padding: 4px 10px !important;
        gap: 4px !important;
      }
      .global-viewer-controls .zoom-level {
        font-size: 0.6rem !important;
        min-width: 28px !important;
      }
    }
  `;
  document.head.appendChild(style);

  // ---- DOM elements (created once) ----
  const viewer = document.createElement('div');
  viewer.id = 'globalImageViewer';
  viewer.style.cssText = `
    display: none;
    position: fixed;
    inset: 0;
    background: linear-gradient(180deg, var(--bg-1, #0d1117), var(--bg-2, #161b22));
    backdrop-filter: blur(24px);
    -webkit-backdrop-filter: blur(24px);
    z-index: 999999;
    justify-content: center;
    align-items: center;
    padding: 0;
    box-sizing: border-box;
    opacity: 0;
    transition: opacity 0.3s ease;
    touch-action: none;
    user-select: none;
  `;

  viewer.innerHTML = `
    <button class="global-viewer-close" style="
      position: fixed !important;
      top: max(16px, env(safe-area-inset-top, 16px)) !important;
      right: max(16px, env(safe-area-inset-right, 16px)) !important;
      background: var(--glass, rgba(255,255,255,0.08)) !important;
      border: 1px solid var(--glass-border, rgba(255,255,255,0.12)) !important;
      color: var(--text-primary, #fff) !important;
      font-size: 2rem !important;
      width: 48px !important;
      height: 48px !important;
      border-radius: 50% !important;
      cursor: pointer !important;
      z-index: 999999999 !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      transition: background 0.2s, transform 0.15s !important;
      backdrop-filter: blur(4px) !important;
      line-height: 1 !important;
      padding: 0 !important;
      border: none !important;
      overflow: visible !important;
    ">&times;</button>

    <button class="global-viewer-nav prev" style="
      position: fixed !important;
      top: 50% !important;
      transform: translateY(-50%) !important;
      left: max(12px, env(safe-area-inset-left, 12px)) !important;
      right: auto !important;
      background: var(--glass, rgba(255,255,255,0.08)) !important;
      border: 1px solid var(--glass-border, rgba(255,255,255,0.12)) !important;
      color: var(--text-primary, #fff) !important;
      font-size: 2.2rem !important;
      width: 48px !important;
      height: 48px !important;
      border-radius: 50% !important;
      cursor: pointer !important;
      z-index: 99999 !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      transition: background 0.2s, transform 0.15s !important;
      backdrop-filter: blur(4px) !important;
      line-height: 1 !important;
      padding: 0 !important;
      border: none !important;
      overflow: visible !important;
    " disabled>‹</button>

    <button class="global-viewer-nav next" style="
      position: fixed !important;
      top: 50% !important;
      transform: translateY(-50%) !important;
      right: max(12px, env(safe-area-inset-right, 12px)) !important;
      left: auto !important;
      background: var(--glass, rgba(255,255,255,0.08)) !important;
      border: 1px solid var(--glass-border, rgba(255,255,255,0.12)) !important;
      color: var(--text-primary, #fff) !important;
      font-size: 2.2rem !important;
      width: 48px !important;
      height: 48px !important;
      border-radius: 50% !important;
      cursor: pointer !important;
      z-index: 99999 !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      transition: background 0.2s, transform 0.15s !important;
      backdrop-filter: blur(4px) !important;
      line-height: 1 !important;
      padding: 0 !important;
      border: none !important;
      overflow: visible !important;
    " disabled>›</button>

    <div class="global-viewer-modal" style="
      display: grid;
      grid-template-rows: 1fr auto auto auto;
      width: 100vw;
      height: 100vh;
      max-width: 100vw;
      max-height: 100vh;
      background: transparent;
      overflow: hidden;
      place-items: center;
      position: relative;
    ">
      <div class="global-viewer-img-wrap" style="
        position: relative;
        display: flex;
        align-items: center;
        justify-content: center;
        width: 100%;
        height: 100%;
        min-height: 0;
        background: transparent;
        touch-action: none;
        will-change: transform, opacity;
      ">
        <div class="global-viewer-loading" style="
          position: absolute;
          top: 50%;
          left: 50%;
          transform: translate(-50%, -50%);
          z-index: 5;
          color: var(--text-muted, #8b949e);
          text-align: center;
          display: none;
          flex-direction: column;
          align-items: center;
          gap: 12px;
          pointer-events: none;
          width: 200px;
        ">
          <div class="skeleton" style="
            background: linear-gradient(90deg, var(--glass, rgba(255,255,255,0.04)) 25%, var(--glass-strong, rgba(255,255,255,0.12)) 50%, var(--glass, rgba(255,255,255,0.04)) 75%);
            background-size: 200% 100%;
            animation: skeletonWave 1.4s ease infinite;
            border-radius: 8px;
            height: 12px;
            width: 100%;
          "></div>
          <div class="skeleton" style="width: 60%;"></div>
          <span style="font-size:0.9rem;">Loading Hero…</span>
        </div>
        <img class="global-viewer-img" style="
          width: 100%;
          height: 100%;
          object-fit: contain;
          will-change: transform;
          transition: transform 0.1s ease, opacity 0.3s ease;
          touch-action: none;
          cursor: default;
          display: block;
          opacity: 1;
          border-radius: 4px;
          box-shadow: 0 8px 40px rgba(0,0,0,0.2);
        " src="" alt="" draggable="false" />
      </div>

      <div class="global-viewer-info" style="
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: center;
        gap: 8px 16px;
        background: var(--glass, rgba(255,255,255,0.06));
        border: 1px solid var(--glass-border, rgba(255,255,255,0.08));
        backdrop-filter: blur(12px);
        padding: 6px 14px;
        border-radius: 30px;
        margin: 4px 12px;
        color: var(--text-primary, #fff);
        font-size: 0.75rem;
        width: auto;
        max-width: 95vw;
      ">
        <span class="info-item" style="display:flex; align-items:center; gap:4px; white-space:nowrap;">
          <i class="bi bi-person" style="font-size:0.8rem;"></i> <span id="gInfoPlayerName" style="font-weight:500;">—</span>
        </span>
        <span class="info-item" style="display:flex; align-items:center; gap:4px; white-space:nowrap;">
          <i class="bi bi-shield" style="font-size:0.8rem;"></i> <span id="gInfoMight">—</span>
        </span>
        <span class="info-item" style="display:flex; align-items:center; gap:4px; white-space:nowrap;">
          <i class="bi bi-building" style="font-size:0.8rem;"></i> <span id="gInfoBuilding">—</span>
        </span>
        <span class="info-item" style="display:flex; align-items:center; gap:4px; white-space:nowrap;">
          <i class="bi bi-calendar" style="font-size:0.8rem;"></i> <span id="gInfoDate">—</span>
        </span>
        <span class="counter" style="
          font-weight: 600;
          background: rgba(255,255,255,0.08);
          padding: 1px 10px;
          border-radius: 20px;
          font-size:0.7rem;
        " id="gCounter">1 / 1</span>
      </div>

      <div class="global-viewer-thumbs" style="
        display: flex;
        gap: 6px;
        overflow-x: auto;
        padding: 4px 10px;
        max-width: 95vw;
        margin: 2px 0;
        flex-shrink: 0;
        scroll-behavior: smooth;
        -webkit-overflow-scrolling: touch;
        scrollbar-width: thin;
      "></div>

      <div class="global-viewer-controls" style="
        display: flex !important;
        gap: 4px !important;
        align-items: center !important;
        background: var(--glass, rgba(255,255,255,0.06)) !important;
        border: 1px solid var(--glass-border, rgba(255,255,255,0.08)) !important;
        backdrop-filter: blur(12px) !important;
        padding: 4px 10px !important;
        border-radius: 30px !important;
        margin: 2px 0 8px;
        flex-shrink: 0;
      ">
        <button data-action="zoomIn" style="
          background: transparent !important;
          border: none !important;
          color: var(--text-primary, #fff) !important;
          font-size: 1rem !important;
          width: 30px !important;
          height: 30px !important;
          border-radius: 50% !important;
          cursor: pointer !important;
          transition: background 0.2s !important;
          display: flex !important;
          align-items: center !important;
          justify-content: center !important;
          padding: 0 !important;
          position: relative !important;
          overflow: visible !important;
        ">+</button>
        <button data-action="zoomOut">−</button>
        <button data-action="zoomReset">⟲</button>
        <span class="zoom-level" style="
          color: var(--text-primary, #fff);
          font-size: 0.65rem;
          min-width: 32px;
          text-align: center;
          font-family: var(--font-mono, monospace);
        ">100%</span>
        <span class="divider" style="width:1px; height:18px; background:var(--glass-border, rgba(255,255,255,0.08));"></span>
        <button data-action="fullscreen">⤢</button>
        <button data-action="download">⬇</button>
        <button data-action="delete" id="globalViewerDelete" style="color: var(--danger, #f85149) !important;">🗑</button>
      </div>
    </div>
  `;

  document.body.appendChild(viewer);

  // ---- DOM refs ----
  const img = viewer.querySelector('.global-viewer-img');
  const imgWrap = viewer.querySelector('.global-viewer-img-wrap');
  const loading = viewer.querySelector('.global-viewer-loading');
  const counter = viewer.querySelector('#gCounter');
  const infoPlayer = viewer.querySelector('#gInfoPlayerName');
  const infoMight = viewer.querySelector('#gInfoMight');
  const infoBuilding = viewer.querySelector('#gInfoBuilding');
  const infoDate = viewer.querySelector('#gInfoDate');
  const thumbsContainer = viewer.querySelector('.global-viewer-thumbs');
  const zoomLevel = viewer.querySelector('.zoom-level');
  const prevBtn = viewer.querySelector('.global-viewer-nav.prev');
  const nextBtn = viewer.querySelector('.global-viewer-nav.next');
  const closeBtn = viewer.querySelector('.global-viewer-close');
  const deleteBtn = viewer.querySelector('[data-action="delete"]');

  // ---- State ----
  let images = [];
  let currentIndex = 0;
  let viewerZoom = 1;
  let viewerPanX = 0, viewerPanY = 0;
  let isDragging = false;
  let dragStartX = 0, dragStartY = 0;
  let lastPanX = 0, lastPanY = 0;
  let touchStartDist = 0;
  let startZoom = 1;
  let currentLoadId = 0;
  let isOpen = false;
  let touchStartX = 0, touchStartY = 0;
  let options = {};
  const ZOOM_LEVELS = [1, 2, 4];

  // ---- Helpers ----
  function getEventPos(e) {
    if (e.touches && e.touches.length > 0) {
      return { x: e.touches[0].clientX, y: e.touches[0].clientY };
    }
    return { x: e.clientX, y: e.clientY };
  }

  function clampPan() {
    if (!img.complete || img.naturalWidth === 0) return;
    const naturalWidth = img.offsetWidth;
    const naturalHeight = img.offsetHeight;
    const sw = naturalWidth * viewerZoom;
    const sh = naturalHeight * viewerZoom;
    const wrapRect = imgWrap.getBoundingClientRect();
    const cw = wrapRect.width;
    const ch = wrapRect.height;
    if (sw > cw) {
      const maxX = (sw - cw) / 2;
      viewerPanX = Math.max(-maxX, Math.min(maxX, viewerPanX));
    } else {
      viewerPanX = 0;
    }
    if (sh > ch) {
      const maxY = (sh - ch) / 2;
      viewerPanY = Math.max(-maxY, Math.min(maxY, viewerPanY));
    } else {
      viewerPanY = 0;
    }
  }

  function updateViewerTransform() {
    img.style.transform = `translate(${viewerPanX}px, ${viewerPanY}px) scale(${viewerZoom})`;
    zoomLevel.textContent = Math.round(viewerZoom * 100) + '%';
    updateCursor();
  }

  function updateCursor() {
    img.classList.remove('zoom-in-cursor', 'zoom-out-cursor', 'grab-cursor', 'dragging');
    if (isDragging) {
      img.classList.add('dragging');
    } else if (viewerZoom > 1.05) {
      img.classList.add('zoom-out-cursor');
    } else if (viewerZoom < 0.95) {
      img.classList.add('zoom-in-cursor');
    } else {
      img.classList.add('grab-cursor');
    }
  }

  function resetViewerTransform() {
    viewerZoom = 1;
    viewerPanX = 0;
    viewerPanY = 0;
    clampPan();
    updateViewerTransform();
  }

  // ---- startPan (for touch drag) ----
  function startPan(e) {
    if (viewerZoom <= 1.01) return;
    isDragging = true;
    const pos = getEventPos(e);
    dragStartX = pos.x; dragStartY = pos.y;
    lastPanX = viewerPanX; lastPanY = viewerPanY;
    e.preventDefault();
  }

  // ---- Load image ----
  function loadViewerImage(index) {
    if (index < 0 || index >= images.length) return;
    currentLoadId++;
    const loadId = currentLoadId;
    currentIndex = index;
    const src = images[index].image_path || images[index];
    counter.textContent = `${index+1} / ${images.length}`;

    loading.style.display = 'flex';
    img.style.display = 'none';

    // Preload neighbours
    const preload = (idx) => {
      if (idx >= 0 && idx < images.length) {
        const p = new Image();
        p.src = images[idx].image_path || images[idx];
      }
    };
    preload(index - 1);
    preload(index + 1);

    const preloader = new Image();
    preloader.onload = function() {
      if (loadId !== currentLoadId) return;
      img.src = preloader.src;
      img.style.display = 'block';
      loading.style.display = 'none';
      resetViewerTransform();
      // Update info
      const data = images[index];
      if (data.created_at) {
        infoDate.textContent = formatDate(data.created_at);
      }
      // Update thumbs
      thumbsContainer.querySelectorAll('.global-viewer-thumb').forEach((el, i) => {
        el.classList.toggle('active', i === index);
      });
      const activeThumb = thumbsContainer.querySelector('.global-viewer-thumb.active');
      if (activeThumb) activeThumb.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      prevBtn.disabled = images.length <= 1 || index === 0;
      nextBtn.disabled = images.length <= 1 || index === images.length - 1;
    };
    preloader.onerror = function() {
      if (loadId !== currentLoadId) return;
      loading.style.display = 'none';
      if (window.showToast) window.showToast('warning', 'Failed to load image.');
    };
    preloader.src = src;
  }

  // ---- Format date (if global formatter exists) ----
  function formatDate(dateStr) {
    if (typeof window.formatDateTime === 'function') {
      try { return window.formatDateTime(dateStr); } catch { return dateStr; }
    }
    const d = new Date(dateStr);
    return isNaN(d) ? dateStr : d.toLocaleString();
  }

  // ---- Build thumbnails ----
  function buildThumbnails() {
    thumbsContainer.innerHTML = '';
    images.forEach((imgData, idx) => {
      const thumb = document.createElement('div');
      thumb.className = 'global-viewer-thumb' + (idx === currentIndex ? ' active' : '');
      const thumbImg = document.createElement('img');
      thumbImg.src = imgData.image_path || imgData;
      thumbImg.loading = 'lazy';
      thumb.appendChild(thumbImg);
      thumb.addEventListener('click', () => {
        if (idx !== currentIndex) {
          currentIndex = idx;
          loadViewerImage(idx);
        }
      });
      thumbsContainer.appendChild(thumb);
    });
  }

  // ---- Open viewer ----
  function openImageViewer(imageList, initialIndex = 0, opts = {}) {
    if (!imageList || imageList.length === 0) return;
    images = imageList;
    currentIndex = Math.min(initialIndex, images.length - 1);
    options = opts;
    isOpen = true;
    viewer.style.display = 'flex';
    requestAnimationFrame(() => {
      viewer.style.opacity = '1';
    });
    document.body.style.overflow = 'hidden';

    // Set info
    infoPlayer.textContent = opts.playerName || '—';
    infoMight.textContent = opts.might || '—';
    infoBuilding.textContent = opts.building || '—';

    buildThumbnails();
    loadViewerImage(currentIndex);
  }

  // ---- Close viewer ----
  function closeImageViewer() {
    if (!isOpen) return;
    isOpen = false;
    viewer.classList.add('closing');
    viewer.style.opacity = '0';
    setTimeout(() => {
      viewer.classList.remove('closing');
      viewer.style.display = 'none';
      document.body.style.overflow = '';
      resetViewerTransform();
    }, 300);
  }

  // ---- Zoom controls ----
  function zoomIn() {
    viewerZoom = Math.min(viewerZoom * 1.3, 10);
    clampPan();
    updateViewerTransform();
  }
  function zoomOut() {
    viewerZoom = Math.max(viewerZoom / 1.3, 0.5);
    clampPan();
    updateViewerTransform();
  }
  function resetZoom() { resetViewerTransform(); }

  // ---- Double-tap zoom cycle ----
  function onDoubleTap() {
    let nextZoom = 1;
    for (const level of ZOOM_LEVELS) {
      if (viewerZoom < level - 0.01) {
        nextZoom = level;
        break;
      }
    }
    viewerZoom = Math.min(nextZoom, 10);
    clampPan();
    updateViewerTransform();
  }

  // ---- Navigation ----
  function goPrev() {
    if (currentIndex > 0) {
      currentIndex--;
      loadViewerImage(currentIndex);
    }
  }
  function goNext() {
    if (currentIndex < images.length - 1) {
      currentIndex++;
      loadViewerImage(currentIndex);
    }
  }

  // ---- Fullscreen ----
  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  }

  // ---- Download (uses callback or API route) ----
  function downloadCurrent() {
    const imgData = images[currentIndex];
    if (!imgData) return;
    if (options.onDownload && typeof options.onDownload === 'function') {
      options.onDownload(imgData);
      return;
    }
    // Fallback: use API download route if id exists
    if (imgData.id) {
      const link = document.createElement('a');
      link.href = '/api/warboard/heroes/download/' + imgData.id;
      link.download = '';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } else {
      // Direct fallback
      const link = document.createElement('a');
      link.href = imgData.image_path || imgData;
      link.download = (imgData.image_path || imgData).split('/').pop() || 'image';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
  }

  // ---- Delete current (uses callback) ----
  function deleteCurrent() {
    const imgData = images[currentIndex];
    if (!imgData) return;
    if (options.onDelete && typeof options.onDelete === 'function') {
      options.onDelete(imgData);
    } else {
      if (window.showToast) window.showToast('warning', 'Delete not implemented.');
    }
  }

  // ---- Event listeners ----
  closeBtn.addEventListener('click', closeImageViewer);
  prevBtn.addEventListener('click', goPrev);
  nextBtn.addEventListener('click', goNext);

  viewer.querySelector('[data-action="zoomIn"]').addEventListener('click', zoomIn);
  viewer.querySelector('[data-action="zoomOut"]').addEventListener('click', zoomOut);
  viewer.querySelector('[data-action="zoomReset"]').addEventListener('click', resetZoom);
  viewer.querySelector('[data-action="fullscreen"]').addEventListener('click', toggleFullscreen);
  viewer.querySelector('[data-action="download"]').addEventListener('click', downloadCurrent);
  deleteBtn.addEventListener('click', deleteCurrent);

  // ---- Keyboard shortcuts ----
  document.addEventListener('keydown', (e) => {
    if (!isOpen) return;
    switch (e.key) {
      case 'Escape': closeImageViewer(); e.preventDefault(); break;
      case 'ArrowLeft': case 'a': case 'A': goPrev(); e.preventDefault(); break;
      case 'ArrowRight': case 'd': case 'D': goNext(); e.preventDefault(); break;
      case '+': zoomIn(); e.preventDefault(); break;
      case '-': zoomOut(); e.preventDefault(); break;
      case '0': resetZoom(); e.preventDefault(); break;
      case 'f': case 'F': toggleFullscreen(); e.preventDefault(); break;
      case 'Delete': case 'Backspace': deleteCurrent(); e.preventDefault(); break;
    }
  });

  // ---- Mouse drag ----
  img.addEventListener('mousedown', (e) => {
    if (viewerZoom <= 1.01) return;
    isDragging = true;
    const pos = getEventPos(e);
    dragStartX = pos.x; dragStartY = pos.y;
    lastPanX = viewerPanX; lastPanY = viewerPanY;
    e.preventDefault();
  });
  document.addEventListener('mousemove', (e) => {
    if (!isDragging) return;
    const pos = getEventPos(e);
    const dx = pos.x - dragStartX;
    const dy = pos.y - dragStartY;
    viewerPanX = lastPanX + dx;
    viewerPanY = lastPanY + dy;
    clampPan();
    updateViewerTransform();
    e.preventDefault();
  });
  document.addEventListener('mouseup', () => {
    if (isDragging) {
      isDragging = false;
      updateCursor();
    }
  });

  // ---- Touch events ----
  img.addEventListener('touchstart', (e) => {
    if (e.touches.length === 1) {
      if (viewerZoom <= 1.01) {
        // Swipe detection
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
      } else {
        startPan(e);
      }
    }
    if (e.touches.length === 2) {
      const t = e.touches;
      touchStartDist = Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
      startZoom = viewerZoom;
    }
  }, { passive: true });

  document.addEventListener('touchmove', (e) => {
    if (e.touches.length === 1 && viewerZoom > 1.01) {
      const pos = getEventPos(e);
      if (isDragging) {
        const dx = pos.x - dragStartX;
        const dy = pos.y - dragStartY;
        viewerPanX = lastPanX + dx;
        viewerPanY = lastPanY + dy;
        clampPan();
        updateViewerTransform();
        e.preventDefault();
      } else {
        // Start drag if moved enough
        const dx = pos.x - touchStartX;
        const dy = pos.y - touchStartY;
        if (Math.hypot(dx, dy) > 10) {
          startPan(e);
        }
      }
    }
    if (e.touches.length === 2) {
      const t = e.touches;
      const dist = Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
      if (touchStartDist > 0 && dist > 0) {
        const scale = dist / touchStartDist;
        viewerZoom = Math.min(Math.max(startZoom * scale, 0.5), 10);
        clampPan();
        updateViewerTransform();
        e.preventDefault();
      }
    }
  }, { passive: false });

  document.addEventListener('touchend', (e) => {
    if (viewerZoom <= 1.01 && e.changedTouches.length === 1) {
      const dx = e.changedTouches[0].clientX - touchStartX;
      const dy = e.changedTouches[0].clientY - touchStartY;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) {
        if (dx > 0) goPrev();
        else goNext();
      }
    }
    if (isDragging) {
      isDragging = false;
      updateCursor();
    }
    touchStartDist = 0;
  });

  viewer.addEventListener('click', (e) => {
    if (e.target === viewer) closeImageViewer();
  });

  // ---- Wheel zoom ----
  img.addEventListener('wheel', (e) => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? -0.1 : 0.1;
    viewerZoom = Math.min(Math.max(viewerZoom + delta, 0.5), 10);
    clampPan();
    updateViewerTransform();
  }, { passive: false });

  // ---- Double-click to cycle zoom ----
  img.addEventListener('dblclick', (e) => {
    e.preventDefault();
    onDoubleTap();
  });

  // ---- Resize observer ----
  const ro = new ResizeObserver(() => {
    if (isOpen) clampPan();
  });
  ro.observe(imgWrap);

  // ---- Expose globally ----
  window.openImageViewer = openImageViewer;
  window.closeImageViewer = closeImageViewer;
})();