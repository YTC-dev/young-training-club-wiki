function initGallery({ trackId, wrapperId, dotsId, prevId, nextId }) {
  const track = document.getElementById(trackId);
  const wrapper = document.getElementById(wrapperId);
  const progressHost = document.getElementById(dotsId);
  const prevBtn = document.getElementById(prevId);
  const nextBtn = document.getElementById(nextId);
  if (!track || !wrapper) return;

  const items = Array.from(track.querySelectorAll('.gallery-item'));
  const total = items.length;
  if (!total) return;

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
  const pad = n => String(n).padStart(2, '0');

  const ICON = {
    left: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>',
    right: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>'
  };

  // ===== Thanh điều khiển: [←] progress + đếm [→] =====
  let fillEl = null, counterEl = null, controlsEl = null;
  if (prevBtn && nextBtn && progressHost) {
    const nav = prevBtn.parentElement;
    const controls = document.createElement('div');
    controls.className = 'gallery-controls';
    controlsEl = controls;
    nav.parentNode.insertBefore(controls, nav);

    prevBtn.className = 'gallery-arrow';
    nextBtn.className = 'gallery-arrow';
    prevBtn.innerHTML = ICON.left;
    nextBtn.innerHTML = ICON.right;

    progressHost.className = 'gallery-progress-wrap';
    progressHost.innerHTML =
      '<div class="gallery-progress"><span class="gallery-progress-fill"></span></div>' +
      '<span class="gallery-counter" aria-live="polite"></span>';
    fillEl = progressHost.querySelector('.gallery-progress-fill');
    counterEl = progressHost.querySelector('.gallery-counter');

    controls.append(prevBtn, progressHost, nextBtn);
    if (!nav.children.length) nav.remove();

    // Bấm vào thanh tiến trình để nhảy tới vị trí tương ứng
    progressHost.querySelector('.gallery-progress').addEventListener('click', e => {
      const r = e.currentTarget.getBoundingClientRect();
      userGoTo(Math.round(((e.clientX - r.left) / r.width) * maxIndex));
    });
  }

  // ===== Trạng thái & đo kích thước =====
  let current = 0, perView = 1, step = 0, maxIndex = 0, maxShift = 0, itemW = 0;

  function measure() {
    const gap = parseFloat(getComputedStyle(track).columnGap) || 0;
    const viewW = wrapper.clientWidth;
    itemW = items[0].offsetWidth;
    step = itemW + gap;
    perView = Math.max(1, Math.floor((viewW + gap) / step + 0.05));
    maxShift = Math.max(0, total * itemW + (total - 1) * gap - viewW);
    maxIndex = maxShift <= 1 ? 0 : Math.max(0, Math.ceil((maxShift - 1) / step));
    if (controlsEl) controlsEl.hidden = maxIndex === 0;   // đủ chỗ hiện hết thì ẩn điều khiển
  }

  const shiftFor = i => Math.min(i * step, maxShift);
  const setX = px => track.style.setProperty('--x', `${-px}px`);

  function render() {
    const shift = shiftFor(current);
    const viewW = wrapper.clientWidth;
    items.forEach(it => it.classList.remove('is-active'));
    items.forEach((it, i) => {
      const left = i * step;
      it.classList.toggle('is-active', left >= shift - 4 && left + itemW <= shift + viewW + 4);
    });
    if (fillEl) fillEl.style.setProperty('--p', `${((current + 1) / (maxIndex + 1)) * 100}%`);
    if (counterEl) counterEl.textContent = `${pad(current + 1)} / ${pad(maxIndex + 1)}`;
  }

  function goTo(i, instant) {
    current = clamp(i, 0, maxIndex);
    if (instant) {
      track.classList.add('is-dragging');
      setX(shiftFor(current));
      void track.offsetWidth;
      track.classList.remove('is-dragging');
    } else {
      setX(shiftFor(current));
    }
    render();
  }

  function userGoTo(i) {
    goTo(i);
    stopAuto(); startAuto();
  }

  const wrapNext = () => (current >= maxIndex ? 0 : current + 1);
  const wrapPrev = () => (current <= 0 ? maxIndex : current - 1);
  prevBtn && prevBtn.addEventListener('click', () => userGoTo(wrapPrev()));
  nextBtn && nextBtn.addEventListener('click', () => userGoTo(wrapNext()));

  // ===== Kéo / vuốt bám theo ngón tay, có quán tính =====
  let drag = null, suppressClick = false;

  wrapper.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    drag = {
      id: e.pointerId, x: e.clientX, base: shiftFor(current),
      moved: false, lastX: e.clientX, lastT: performance.now(), v: 0
    };
  });

  window.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved) {
      if (Math.abs(dx) < 6) return;
      drag.moved = true;
      track.classList.add('is-dragging');
      wrapper.classList.add('is-grabbing');
      setHold('drag', true);
    }
    const now = performance.now();
    drag.v = (e.clientX - drag.lastX) / Math.max(1, now - drag.lastT);
    drag.lastX = e.clientX; drag.lastT = now;

    let target = drag.base - dx;
    // Kéo quá mép thì có lực cản (rubber-band)
    if (target < 0) target *= 0.35;
    else if (target > maxShift) target = maxShift + (target - maxShift) * 0.35;
    setX(target);
  });

  function endDrag(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    if (!d.moved) return;
    track.classList.remove('is-dragging');
    wrapper.classList.remove('is-grabbing');
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 60);

    const dx = (e.clientX ?? d.lastX) - d.x;
    const projected = d.base - dx - d.v * 180;            // thêm quán tính
    const idx = clamp(Math.round(projected / step), current - perView, current + perView);
    goTo(idx);
    setHold('drag', false);
  }
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);

  // Chặn click mở lightbox sau khi vừa kéo
  wrapper.addEventListener('click', e => {
    if (suppressClick) { e.stopPropagation(); e.preventDefault(); }
  }, true);

  // Focus bằng phím Tab không được làm lệch khung
  wrapper.addEventListener('scroll', () => { wrapper.scrollLeft = 0; });

  // ===== Tự chạy: tạm dừng khi hover / tab ẩn / ngoài màn hình / mở lightbox =====
  let timer = null;
  const holds = new Set(['offscreen']);

  function startAuto() {
    if (reduceMotion || timer || holds.size || maxIndex === 0) return;
    timer = setInterval(() => goTo(wrapNext()), 4500);
  }
  function stopAuto() { clearInterval(timer); timer = null; }
  function setHold(key, on) {
    on ? holds.add(key) : holds.delete(key);
    holds.size ? stopAuto() : startAuto();
  }

  wrapper.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') setHold('hover', true); });
  wrapper.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') setHold('hover', false); });
  document.addEventListener('visibilitychange', () => setHold('hidden', document.hidden));
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([en]) => setHold('offscreen', !en.isIntersecting), { threshold: 0.2 })
      .observe(wrapper);
  } else {
    holds.delete('offscreen');
  }

  // ===== Tải ảnh: hiện dần, báo lỗi gọn =====
  items.forEach((item, i) => {
    const img = item.querySelector('img');
    if (!img) { item.classList.add('is-placeholder'); return; }   // giữ nguyên SVG "Đang cập nhật"
    item.tabIndex = 0;
    item.setAttribute('role', 'button');
    item.setAttribute('aria-label', `Xem ảnh ${i + 1}/${total}`);
    img.loading = 'lazy';
    img.decoding = 'async';
    img.draggable = false;
    const ok = () => item.classList.add('is-loaded');
    const bad = () => item.classList.add('is-broken');
    if (img.complete) (img.naturalWidth ? ok() : bad());
    else { img.addEventListener('load', ok, { once: true }); img.addEventListener('error', bad, { once: true }); }

    item.addEventListener('focus', () => {
      if (i < current) goTo(i);
      else if (i >= current + perView) goTo(i - perView + 1);
    });
  });

  // ===== Responsive =====
  let rafId = 0;
  window.addEventListener('resize', () => {
    cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      measure();
      goTo(current, true);
      stopAuto(); startAuto();
    });
  });

  // ===== LIGHTBOX =====
  const overlay = document.createElement('div');
  overlay.className = 'lightbox-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Xem ảnh phóng to');
  overlay.innerHTML = `
    <div class="lightbox-topbar">
      <span class="lightbox-counter"></span>
      <button class="lightbox-close" aria-label="Đóng">${ICON.close}</button>
    </div>
    <button class="lightbox-nav lightbox-prev" aria-label="Ảnh trước">${ICON.left}</button>
    <figure class="lightbox-stage">
      <img src="" alt="" id="lightboxImg">
      <figcaption class="lightbox-caption" id="lightboxCaption"></figcaption>
    </figure>
    <button class="lightbox-nav lightbox-next" aria-label="Ảnh tiếp">${ICON.right}</button>
  `;
  document.body.appendChild(overlay);

  const lbImg = overlay.querySelector('#lightboxImg');
  const lbCaption = overlay.querySelector('#lightboxCaption');
  const lbCounter = overlay.querySelector('.lightbox-counter');
  const lbStage = overlay.querySelector('.lightbox-stage');
  const lbClose = overlay.querySelector('.lightbox-close');
  const lbPrev = overlay.querySelector('.lightbox-prev');
  const lbNext = overlay.querySelector('.lightbox-next');

  let lbList = [], lbIndex = 0, lbToken = 0, lastFocus = null;
  const isOpen = () => overlay.classList.contains('active');

  function showLb(i, dir = 0) {
    const n = lbList.length;
    lbIndex = (i + n) % n;
    const item = lbList[lbIndex];
    const img = item.querySelector('img');
    const cap = item.querySelector('.gallery-caption');
    const src = img.currentSrc || img.src;
    const token = ++lbToken;

    lbCounter.textContent = `${pad(lbIndex + 1)} / ${pad(n)}`;
    if (dir) {
      lbImg.style.setProperty('--out', `${-dir * 28}px`);
      lbImg.classList.add('is-out');
    }

    const loaded = new Promise(res => {
      const pre = new Image();
      pre.onload = pre.onerror = res;
      pre.src = src;
    });
    const wait = new Promise(res => setTimeout(res, dir && !reduceMotion ? 170 : 0));

    Promise.all([loaded, wait]).then(() => {
      if (token !== lbToken) return;
      lbImg.style.transition = 'none';
      lbImg.style.setProperty('--out', `${dir * 28}px`);
      lbImg.src = src;
      lbImg.alt = img.alt || '';
      lbCaption.textContent = cap ? cap.textContent : '';
      void lbImg.offsetWidth;
      lbImg.style.transition = '';
      lbImg.classList.remove('is-out');

      // Tải trước ảnh kế bên để chuyển ảnh không bị khựng
      [1, -1].forEach(s => {
        const nb = lbList[(lbIndex + s + n) % n].querySelector('img');
        if (nb) new Image().src = nb.currentSrc || nb.src;
      });
    });
  }

  function openLightbox(item) {
    lbList = items.filter(it => it.querySelector('img') && !it.classList.contains('is-broken'));
    const idx = lbList.indexOf(item);
    if (idx < 0) return;
    lastFocus = document.activeElement;
    lbImg.classList.remove('is-out');
    showLb(idx);
    overlay.classList.add('active');
    document.body.style.overflow = 'hidden';
    setHold('lightbox', true);
    lbClose.focus({ preventScroll: true });
  }

  function closeLightbox() {
    if (!isOpen()) return;
    overlay.classList.remove('active');
    document.body.style.overflow = '';
    // Đưa gallery về đúng ảnh vừa xem
    const idx = items.indexOf(lbList[lbIndex]);
    if (idx >= 0) {
      if (idx < current) goTo(idx);
      else if (idx >= current + perView) goTo(idx - perView + 1);
    }
    setHold('lightbox', false);
    if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
  }

  items.forEach(item => {
    if (!item.querySelector('img')) return;
    item.addEventListener('click', () => openLightbox(item));
    item.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openLightbox(item); }
    });
  });

  lbClose.addEventListener('click', closeLightbox);
  lbPrev.addEventListener('click', e => { e.stopPropagation(); showLb(lbIndex - 1, -1); });
  lbNext.addEventListener('click', e => { e.stopPropagation(); showLb(lbIndex + 1, 1); });
  overlay.addEventListener('click', e => {
    if (e.target === overlay || e.target === lbStage) closeLightbox();
  });

  document.addEventListener('keydown', e => {
    if (!isOpen()) return;
    if (e.key === 'Escape') closeLightbox();
    else if (e.key === 'ArrowLeft') showLb(lbIndex - 1, -1);
    else if (e.key === 'ArrowRight') showLb(lbIndex + 1, 1);
    else if (e.key === 'Tab') {
      const f = [lbClose, lbPrev, lbNext];
      const i = f.indexOf(document.activeElement);
      e.preventDefault();
      f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
    }
  });

  let lbTouchX = 0;
  overlay.addEventListener('touchstart', e => { lbTouchX = e.touches[0].clientX; }, { passive: true });
  overlay.addEventListener('touchend', e => {
    const diff = lbTouchX - e.changedTouches[0].clientX;
    if (Math.abs(diff) > 50) diff > 0 ? showLb(lbIndex + 1, 1) : showLb(lbIndex - 1, -1);
  });

  // ===== Khởi tạo =====
  measure();
  goTo(0, true);
  window.addEventListener('load', () => { measure(); goTo(current, true); });
}


// ===== Khoi tao cac gallery =====
initGallery({
  trackId:   'galleryTrack-design',
  wrapperId: 'galleryWrapper-design',
  dotsId:    'galleryDots-design',
  prevId:    'galPrev-design',
  nextId:    'galNext-design'
});

initGallery({
  trackId:   'galleryTrack-moments',
  wrapperId: 'galleryWrapper-moments',
  dotsId:    'galleryDots-moments',
  prevId:    'galPrev-moments',
  nextId:    'galNext-moments'
});

// =========================
// BADGE SPARKLE EFFECT
// =========================
function initBadgeSparkle(selector = '.profile-hero .golden-badge') {
  const badges = document.querySelectorAll(selector);

  badges.forEach(badge => {
    if (getComputedStyle(badge).position === 'static') {
      badge.style.position = 'relative';
    }
    badge.style.overflow = 'visible';

    function createSparkle() {
      const sparkle = document.createElement('span');
      sparkle.className = 'badge-sparkle';

      const x = Math.random() * 100; // %
      const y = Math.random() * 100; // %
      const size = 3 + Math.random() * 3; // size

      // Hướng toả ra ngẫu nhiên (để tia bay ra xa tâm 1 chút)
      const angle = Math.random() * 360;
      const distance = 8 + Math.random() * 5; // px toả ra xa bao nhiêu
      const dx = Math.cos(angle * Math.PI / 180) * distance;
      const dy = Math.sin(angle * Math.PI / 180) * distance;

      const duration = 1200 + Math.random() * 800; // 1.2s - 2s

      sparkle.style.cssText = `
        position: absolute;
        top: ${y}%;
        left: ${x}%;
        width: ${size}px;
        height: ${size}px;
        background: radial-gradient(circle, #fff8e1 0%, #ffcd4e 60%, transparent 100%);
        border-radius: 50%;
        pointer-events: none;
        box-shadow: 0 0 6px rgba(255, 216, 73, 0.9);
        --dx: ${dx}px;
        --dy: ${dy}px;
        animation: sparkle-drift ${duration}ms ease-out forwards;
      `;

      badge.appendChild(sparkle);
      setTimeout(() => sparkle.remove(), duration);
    }

    setInterval(() => {
      createSparkle();
      if (Math.random() > 0.6) createSparkle();
    }, 700);
  });
}

initBadgeSparkle();

function initBlueBadgeAnimation() {
  document.querySelectorAll('.profile-hero .blue-badge').forEach((badge) => {
    badge.tabIndex = 0;
    badge.setAttribute('role', 'button');
    badge.setAttribute('aria-pressed', 'false');
    badge.setAttribute('aria-label', 'Tạm dừng hiệu ứng huy hiệu');

    // Thêm cặp chấm sáng thứ 2 (lệch pha 1/4 và 3/4 chu kỳ so với cặp gốc)
    if (!badge.querySelector('.badge-dot')) {
      const dotC = document.createElement('span');
      dotC.className = 'badge-dot badge-dot--c';
      const dotD = document.createElement('span');
      dotD.className = 'badge-dot badge-dot--d';
      badge.appendChild(dotC);
      badge.appendChild(dotD);
    }

    const toggleAnimation = () => {
      const isPaused = badge.dataset.animationPaused !== 'true';
      badge.dataset.animationPaused = String(isPaused);
      badge.style.setProperty('--blue-badge-play-state', isPaused ? 'paused' : 'running');
      badge.setAttribute('aria-pressed', String(isPaused));
      badge.setAttribute(
        'aria-label',
        isPaused ? 'Tiếp tục hiệu ứng huy hiệu' : 'Tạm dừng hiệu ứng huy hiệu'
      );
    };

    badge.addEventListener('click', toggleAnimation);
    badge.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      toggleAnimation();
    });
  });
}

function initJadeAchievementDialog() {
  const badges = document.querySelectorAll('.profile-hero .jade-badge');
  if (!badges.length) return;

  const dialog = document.createElement('dialog');
  dialog.className = 'jade-achievement-dialog';
  dialog.id = 'jade-achievement-dialog';
  dialog.setAttribute('aria-labelledby', 'jade-achievement-title');
  dialog.innerHTML = `
    <div class="jade-achievement-dialog__content">
      <p class="jade-achievement-dialog__eyebrow">Thành tựu ẩn</p>
      <h2 id="jade-achievement-title"></h2>
      <p class="jade-achievement-dialog__description"></p>
      <button class="jade-achievement-dialog__close" type="button">Đóng</button>
    </div>
  `;
  document.body.appendChild(dialog);

  if (typeof dialog.showModal !== 'function') {
    throw new Error('Trình duyệt không hỗ trợ hộp thoại thành tựu Jade.');
  }

  const title = dialog.querySelector('#jade-achievement-title');
  const description = dialog.querySelector('.jade-achievement-dialog__description');
  const closeButton = dialog.querySelector('.jade-achievement-dialog__close');

  badges.forEach(badge => {
    if (badge.tagName !== 'BUTTON') {
      badge.setAttribute('role', 'button');
      badge.tabIndex = 0;
    }
    badge.setAttribute('aria-haspopup', 'dialog');
    badge.setAttribute('aria-controls', dialog.id);

    const openDialog = () => {
      title.textContent = badge.dataset.achievementTitle || badge.textContent.trim();
      description.textContent = badge.dataset.achievementDescription || 'Thông tin thành tựu đang được cập nhật.';
      dialog.showModal();
    };

    badge.addEventListener('click', openDialog);
    if (badge.tagName !== 'BUTTON') {
      badge.addEventListener('keydown', event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        openDialog();
      });
    }
  });

  closeButton.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });
}

initJadeAchievementDialog();
// ===== COPY PROFILE LINK =====
function initProfileLinkCopy() {
  const profileHero = document.querySelector('.profile-hero');
  if (!profileHero || profileHero.querySelector('.profile-copy-btn')) return;

  const host = profileHero.querySelector('.social-row') || profileHero.querySelector('.profile-actions-row') || profileHero;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'profile-copy-btn';
  button.setAttribute('aria-label', 'Sao chép liên kết hồ sơ thành viên');
  button.innerHTML = '<svg class="profile-copy-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l2-2a5 5 0 0 0-7.07-7.07l-1.15 1.15"/><path d="M14 11a5 5 0 0 0-7.54-.54l-2 2a5 5 0 0 0 7.07 7.07l1.15-1.15"/></svg> Copy Profile Link';

  button.addEventListener('click', async () => {
    const original = button.innerHTML;
    try {
      const url = window.location.href;
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(url);
      } else {
        const area = document.createElement('textarea');
        area.value = url;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        if (!document.execCommand('copy')) throw new Error('copy failed');
        area.remove();
      }
      button.classList.add('is-copied');
      button.textContent = 'Đã sao chép';
      setTimeout(() => {
        button.innerHTML = original;
        button.classList.remove('is-copied');
      }, 1800);
    } catch (error) {
      button.textContent = 'Không thể sao chép';
      setTimeout(() => { button.innerHTML = original; }, 1800);
    }
  });

  host.appendChild(button);
}

initProfileLinkCopy();

// ===== EXPORT MINI PROFILE =====
function initMiniProfileExport() {
  const profileHero = document.querySelector('.profile-hero');
  if (!profileHero || document.querySelector('.mini-profile-trigger')) return;

  const host = profileHero.querySelector('.social-row') || profileHero.querySelector('.profile-actions-row') || profileHero;
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'profile-copy-btn mini-profile-trigger';
  trigger.innerHTML = '<svg class="profile-copy-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 18v3h14v-3"/></svg> Lưu mini profile';
  trigger.setAttribute('aria-haspopup', 'dialog');

  const fontOptionsHtml = Object.entries(MINI_PROFILE_FONTS).map(([key, font]) => {
    const cssFont = getMiniProfileFontStack(font).replace(/"/g, "'");
    const isDefault = key === 'inter';
    return `
          <label class="mini-profile-font">
            <input type="radio" name="mini-profile-font" value="${key}"${isDefault ? ' checked' : ''}>
            <span class="mini-profile-font__sample" style="font-family: ${cssFont}">Aa</span>
            <span class="mini-profile-font__meta">
              <strong style="font-family: ${cssFont}">${font.label}</strong>
              <small>${font.description}</small>
            </span>
          </label>`;
  }).join('');

  const dialog = document.createElement('dialog');
  dialog.className = 'mini-profile-dialog';
  dialog.setAttribute('aria-labelledby', 'mini-profile-title');
  dialog.innerHTML = `
    <form class="mini-profile-dialog__content">
      <div class="mini-profile-dialog__header">
        <div>
          <p class="mini-profile-dialog__eyebrow">YOUNG TRAINING CLUB</p>
          <h2 id="mini-profile-title">Lưu mini profile</h2>
        </div>
        <button class="mini-profile-dialog__close" type="button" aria-label="Đóng">×</button>
      </div>
      <p class="mini-profile-dialog__intro">Chọn bố cục, phông chữ và định dạng tệp bạn muốn lưu.</p>
      <fieldset class="mini-profile-dialog__layouts">
        <legend>Bố cục</legend>
        <label class="mini-profile-layout">
          <input type="radio" name="mini-profile-layout" value="portrait" checked>
          <span class="mini-profile-layout__preview mini-profile-layout__preview--portrait" aria-hidden="true"></span>
          <span><strong>Dọc 9:16</strong><small>Logo, badge và ảnh ở trên</small></span>
        </label>
        <label class="mini-profile-layout">
          <input type="radio" name="mini-profile-layout" value="landscape">
          <span class="mini-profile-layout__preview mini-profile-layout__preview--landscape" aria-hidden="true"></span>
          <span><strong>Ngang 16:9</strong><small>Thông tin ở bên phải</small></span>
        </label>
      </fieldset>
      <fieldset class="mini-profile-dialog__fonts">
        <legend>Phông chữ</legend>
        <div class="mini-profile-font-grid">${fontOptionsHtml}
        </div>
      </fieldset>
      <label class="mini-profile-dialog__format" for="mini-profile-format">
        Định dạng tệp
        <select id="mini-profile-format" name="format">
          <option value="png">PNG — chất lượng cao</option>
          <option value="jpg">JPG — dung lượng gọn</option>
          <option value="pdf">PDF — dễ in và chia sẻ</option>
        </select>
      </label>
      <p class="mini-profile-dialog__status" role="status" aria-live="polite"></p>
      <footer class="mini-profile-dialog__actions">
        <button class="mini-profile-dialog__cancel" type="button">Hủy</button>
        <button class="mini-profile-dialog__save" type="submit">Tiếp tục lưu</button>
      </footer>
    </form>`;

  document.body.appendChild(dialog);
  host.appendChild(trigger);

  const form = dialog.querySelector('form');
  const saveButton = dialog.querySelector('.mini-profile-dialog__save');
  const status = dialog.querySelector('.mini-profile-dialog__status');
  const closeDialog = () => dialog.close();

  trigger.addEventListener('click', () => {
    status.textContent = '';
    Object.values(MINI_PROFILE_FONTS).forEach(font => {
      ensureMiniProfileFontStylesheet(font);
    });
    dialog.showModal();
  });
  dialog.querySelector('.mini-profile-dialog__close').addEventListener('click', closeDialog);
  dialog.querySelector('.mini-profile-dialog__cancel').addEventListener('click', closeDialog);
  dialog.addEventListener('click', event => {
    if (event.target === dialog) closeDialog();
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const layout = form.elements['mini-profile-layout'].value;
    const fontKey = form.elements['mini-profile-font'].value || 'inter';
    const format = form.elements.format.value;
    const extension = format === 'jpg' ? 'jpg' : format;
    const name = profileHero.querySelector('h1')?.textContent.trim() || 'ytc-member';
    const fileName = `${name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/\s+/g, '-')}-mini-profile.${extension}`;
    const pickerTypes = {
      png: [{ description: 'PNG image', accept: { 'image/png': ['.png'] } }],
      jpg: [{ description: 'JPEG image', accept: { 'image/jpeg': ['.jpg'] } }],
      pdf: [{ description: 'PDF document', accept: { 'application/pdf': ['.pdf'] } }]
    };

    saveButton.disabled = true;
    status.textContent = 'Đang chuẩn bị mini profile…';
    try {
      let fileHandle = null;
      if (typeof window.showSaveFilePicker === 'function' && window.isSecureContext) {
        fileHandle = await window.showSaveFilePicker({
          suggestedName: fileName,
          types: pickerTypes[format],
          excludeAcceptAllOption: false
        });
      }

      const blob = await createMiniProfileBlob(profileHero, layout, format, fontKey);
      if (fileHandle) {
        const writable = await fileHandle.createWritable();
        await writable.write(blob);
        await writable.close();
        status.textContent = 'Đã lưu mini profile thành công.';
      } else {
        downloadMiniProfile(blob, fileName);
        status.textContent = 'Tệp đã được tải xuống. Nếu chưa thấy hộp thoại lưu, hãy kiểm tra thư mục Tải xuống hoặc cài đặt trình duyệt.';
      }
    } catch (error) {
      if (error.name === 'AbortError') {
        status.textContent = 'Đã hủy lưu tệp.';
      } else {
        console.error('Không thể tạo mini profile:', error);
        status.textContent = 'Không thể tạo tệp. Vui lòng thử lại.';
      }
    } finally {
      saveButton.disabled = false;
    }
  });
}

function downloadMiniProfile(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const MINI_PROFILE_FONTS = {
  system: {
    id: 'mini-profile-system-font',
    label: 'Segoe UI',
    description: 'Mặc định trên web',
    weights: [],
    cssUrl: null,
    alias: null,
    stack: "'Segoe UI', system-ui, -apple-system, BlinkMacSystemFont, Roboto, sans-serif"
  },
  inter: {
    id: 'mini-profile-inter-font',
    label: 'Inter',
    familyName: 'Inter',
    alias: 'YTC Card Inter',
    description: 'Hiện đại, sắc nét',
    weights: [400, 500, 600, 700, 800],
    cssUrl: 'https://fonts.googleapis.com/css2?family=Inter:wght@400..800&display=swap',
    stack: "'YTC Card Inter', 'Segoe UI', system-ui, -apple-system, sans-serif"
  },
  playfair: {
    id: 'mini-profile-playfair-font',
    label: 'Playfair Display',
    familyName: 'Playfair Display',
    alias: 'YTC Card Playfair Display',
    description: 'Thanh lịch, có chân',
    weights: [400, 500, 600, 700, 800],
    cssUrl: 'https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400..800&display=swap',
    stack: "'YTC Card Playfair Display', Georgia, 'Times New Roman', serif"
  },
  quicksand: {
    id: 'mini-profile-quicksand-font',
    label: 'Quicksand',
    familyName: 'Quicksand',
    alias: 'YTC Card Quicksand',
    description: 'Trẻ trung, bo tròn',
    weights: [400, 500, 600, 700],
    cssUrl: 'https://fonts.googleapis.com/css2?family=Quicksand:wght@400..700&display=swap',
    stack: "'YTC Card Quicksand', 'Segoe UI', system-ui, -apple-system, sans-serif"
  }
};

function getMiniProfileFontStack(fontConfig = MINI_PROFILE_FONTS.inter) {
  return fontConfig.stack;
}

const miniProfileFontPromises = new Map();

function ensureMiniProfileFontStylesheet(fontConfig = MINI_PROFILE_FONTS.inter) {
  if (!fontConfig.cssUrl || !fontConfig.alias) return Promise.resolve();
  if (miniProfileFontPromises.has(fontConfig.id)) {
    return miniProfileFontPromises.get(fontConfig.id);
  }
  const promise = (async () => {
    try {
      const response = await fetch(fontConfig.cssUrl);
      if (!response.ok) throw new Error(`Font CSS HTTP ${response.status}`);
      const cssText = await response.text();
      // Rewrite font-family to an isolated alias so the page's own CSS ('Inter', system-ui, ...) never changes
      const escapedFamily = fontConfig.familyName.replace(/[.*+?^${}()|[\]\\]/g, ch => '\\' + ch);
      const isolatedCss = cssText.replace(
        new RegExp(`font-family\\s*:\\s*(['"]?)${escapedFamily}\\1`, 'g'),
        () => `font-family: '${fontConfig.alias}'`
      );
      const style = document.createElement('style');
      style.id = fontConfig.id;
      style.textContent = isolatedCss;
      document.head.appendChild(style);
    } catch (error) {
      console.warn('Không thể tải font mini profile:', fontConfig.label, error);
      miniProfileFontPromises.delete(fontConfig.id);
    }
  })();
  miniProfileFontPromises.set(fontConfig.id, promise);
  return promise;
}

async function ensureMiniProfileFontsLoaded(fontConfig = MINI_PROFILE_FONTS.inter) {
  if (!fontConfig.cssUrl || !fontConfig.alias) return;
  const loadFonts = async () => {
    await ensureMiniProfileFontStylesheet(fontConfig);
    if (!document.fonts) return;
    const tasks = [];
    if (typeof document.fonts.load === 'function') {
      const sampleText = 'YTC Tiếng Việt Đăâêôơư 0123';
      for (const weight of fontConfig.weights) {
        tasks.push(document.fonts.load(`${weight} 16px '${fontConfig.alias}'`, sampleText).catch(() => []));
      }
    }
    if (typeof document.fonts.ready?.then === 'function') {
      tasks.push(document.fonts.ready.catch(() => undefined));
    }
    if (tasks.length) await Promise.allSettled(tasks);
  };
  await Promise.race([
    loadFonts(),
    new Promise(resolve => setTimeout(resolve, 3500))
  ]);
}

async function createMiniProfileBlob(profileHero, layout, format, fontKey = 'inter') {
  const fontConfig = MINI_PROFILE_FONTS[fontKey] || MINI_PROFILE_FONTS.inter;
  const width = layout === 'portrait' ? 1080 : 1920;
  const height = layout === 'portrait' ? 1920 : 1080;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas 2D context is unavailable.');

  await ensureMiniProfileFontsLoaded(fontConfig);

  const logo = await loadMiniProfileImage('../Image/YTC_Long_Logo.png');
  const avatarElement = profileHero.querySelector('.profile-avatar img');
  if (!avatarElement) throw new Error('Member avatar is missing.');
  const avatar = await loadMiniProfileImage(avatarElement.currentSrc || avatarElement.src);
  const memberName = profileHero.querySelector('h1')?.textContent.trim() || '';
  const subtitle = profileHero.querySelector('.subtitle')?.textContent.trim() || '';
  const badgeSelector = '.badge, .golden-badge, .blue-badge, .purple-badge, .cyan-badge, .orange-badge, .jade-badge';
  const badges = [...profileHero.querySelectorAll(badgeSelector)]
    .map(badge => ({
      label: badge.textContent.replace(/\s+/g, ' ').trim(),
      variant: ['golden-badge', 'blue-badge', 'purple-badge', 'cyan-badge', 'orange-badge', 'jade-badge']
        .find(cls => badge.classList.contains(cls)) || 'default'
    }))
    .filter(item => item.label);
  const info = [...document.querySelectorAll('.info-card .info-row')].map(row => {
    const label = row.querySelector('.label')?.textContent.trim() || '';
    const value = extractMiniProfileInfoValue(row.querySelector('.value'), label);
    return { label, value };
  }).filter(item => item.label && item.value && !['họ tên', 'họ và tên', 'lớp', 'tên lớp'].includes(item.label.toLocaleLowerCase('vi'))).slice(0, 7);
  const introduction = [...document.querySelectorAll('.main-content .bio-text')]
    .map(paragraph => paragraph.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' ');
  const profileUrl = getMiniProfileUrl();
  const qrMatrix = buildMiniProfileQrMatrix(profileUrl);

  const cardData = { width, height, logo, avatar, memberName, subtitle, badges, info, introduction, profileUrl, qrMatrix };
  const previousFont = MINI_PROFILE_FONT;
  MINI_PROFILE_FONT = getMiniProfileFontStack(fontConfig);
  try {
    if (layout === 'portrait') {
      drawPortraitMiniProfile(context, cardData);
    } else {
      drawLandscapeMiniProfile(context, cardData);
    }
  } finally {
    MINI_PROFILE_FONT = previousFont;
  }

  const mimeType = format === 'jpg' || format === 'pdf' ? 'image/jpeg' : 'image/png';
  const imageBlob = await new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Canvas export failed.')), mimeType, 0.95);
  });
  return format === 'pdf' ? createMiniProfilePdf(imageBlob, width, height) : imageBlob;
}

let MINI_PROFILE_FONT = MINI_PROFILE_FONTS.inter.stack;

function extractMiniProfileInfoValue(valueElement, label) {
  if (!valueElement) return '';
  const clone = valueElement.cloneNode(true);
  const normalize = text => text.replace(/\s+/g, ' ').trim();

  // Split adjacent block elements (<p>, <div>, <li>) and <br> so multiple clubs/roles never concatenate
  const blockTags = new Set(['P', 'DIV', 'LI', 'BR']);
  const parts = [];
  let buffer = '';
  const flush = () => {
    const cleaned = normalize(buffer);
    if (cleaned) parts.push(cleaned);
    buffer = '';
  };
  const walk = node => {
    if (node.nodeType === 3) {
      buffer += node.nodeValue || '';
      return;
    }
    if (node.nodeType !== 1) return;
    if (node.tagName === 'BR') {
      flush();
      return;
    }
    const isBlock = blockTags.has(node.tagName);
    if (isBlock) flush();
    node.childNodes.forEach(walk);
    if (isBlock) flush();
  };
  clone.childNodes.forEach(walk);
  flush();

  if (!parts.length) return normalize(clone.textContent || '');
  if (parts.length === 1) return parts[0];

  const isClubRow = /liên kết clb/i.test(label || '');
  const hasDashBullets = parts.some(part => /^[-–•]/.test(part));
  if (isClubRow) return parts.join('  •  ');
  if (hasDashBullets) return parts.join('  ');
  return parts.join('  •  ');
}

function getMiniProfileUrl() {
  const canonical = document.querySelector('meta[property="og:url"]')?.content?.trim();
  if (canonical && /^https?:\/\//i.test(canonical)) return canonical;
  return window.location.href;
}

function getMiniProfileShortUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.host.replace(/^www\./i, '');
  } catch {
    return 'YTC Wiki';
  }
}

function loadMiniProfileImage(source) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Unable to load image: ${source}`));
    image.src = source;
    if (image.complete && image.naturalWidth) resolve(image);
  });
}

function drawMiniProfileHeroBackdrop(context, x, y, w, h, centerX, centerY) {
  context.save();
  context.beginPath();
  context.rect(x, y, w, h);
  context.clip();

  // Multi-stop premium deep royal blue → sapphire → electric cyan gradient
  const baseGrad = context.createLinearGradient(x, y, x + w * 0.92, y + h);
  baseGrad.addColorStop(0, '#020d2e');
  baseGrad.addColorStop(0.32, '#052369');
  baseGrad.addColorStop(0.66, '#084cb8');
  baseGrad.addColorStop(1, '#12a8e8');
  context.fillStyle = baseGrad;
  context.fillRect(x, y, w, h);

  // Aurora radial blooms for depth
  const bloom1 = context.createRadialGradient(x + w * 0.86, y + h * 0.14, 10, x + w * 0.86, y + h * 0.14, w * 0.68);
  bloom1.addColorStop(0, 'rgba(0, 232, 255, 0.36)');
  bloom1.addColorStop(0.45, 'rgba(14, 165, 255, 0.14)');
  bloom1.addColorStop(1, 'rgba(0, 212, 255, 0)');
  context.fillStyle = bloom1;
  context.fillRect(x, y, w, h);

  const bloom2 = context.createRadialGradient(x + w * 0.1, y + h * 0.88, 10, x + w * 0.1, y + h * 0.88, w * 0.6);
  bloom2.addColorStop(0, 'rgba(56, 132, 255, 0.32)');
  bloom2.addColorStop(0.55, 'rgba(4, 16, 78, 0.12)');
  bloom2.addColorStop(1, 'rgba(4, 16, 78, 0)');
  context.fillStyle = bloom2;
  context.fillRect(x, y, w, h);

  // Focal spotlight behind avatar & member name
  const spotlight = context.createRadialGradient(centerX, centerY, 20, centerX, centerY, Math.max(w, h) * 0.48);
  spotlight.addColorStop(0, 'rgba(110, 225, 255, 0.28)');
  spotlight.addColorStop(0.48, 'rgba(16, 132, 255, 0.1)');
  spotlight.addColorStop(1, 'rgba(16, 132, 255, 0)');
  context.fillStyle = spotlight;
  context.fillRect(x, y, w, h);

  // Diagonal subtle glass light streak
  context.save();
  context.translate(x + w * 0.14, y);
  context.rotate(Math.PI / 6.5);
  const beamGrad = context.createLinearGradient(0, 0, w * 0.26, 0);
  beamGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
  beamGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.07)');
  beamGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  context.fillStyle = beamGrad;
  context.fillRect(0, -h * 0.5, w * 0.26, h * 2);
  context.restore();

  // Concentric orbital wireframe rings framing the avatar
  context.strokeStyle = 'rgba(165, 232, 255, 0.18)';
  context.lineWidth = 1.5;
  [195, 268, 355].forEach((r, idx) => {
    context.beginPath();
    context.globalAlpha = idx === 0 ? 0.24 : idx === 1 ? 0.14 : 0.08;
    context.arc(centerX, centerY, r, 0, Math.PI * 2);
    context.stroke();
  });
  context.globalAlpha = 1;

  // Dot-grid texture matching .profile-hero::before
  context.fillStyle = 'rgba(255, 255, 255, 0.09)';
  const step = 42;
  for (let gx = x + step / 2; gx < x + w; gx += step) {
    for (let gy = y + step / 2; gy < y + h; gy += step) {
      context.beginPath();
      context.arc(gx, gy, 1.35, 0, Math.PI * 2);
      context.fill();
    }
  }

  // Subtle corner diamond sparkles
  const stars = [
    [x + w * 0.11, y + h * 0.23, 6.5],
    [x + w * 0.88, y + h * 0.27, 7.5],
    [x + w * 0.17, y + h * 0.72, 5.5],
    [x + w * 0.85, y + h * 0.66, 6]
  ];
  stars.forEach(([sx, sy, sr]) => drawMiniProfileSparkle(context, sx, sy, sr, 'rgba(205, 245, 255, 0.55)'));

  context.restore();
}

function drawMiniProfileSparkle(context, cx, cy, size, color) {
  context.save();
  context.fillStyle = color;
  context.beginPath();
  context.moveTo(cx, cy - size);
  context.quadraticCurveTo(cx + size * 0.2, cy - size * 0.2, cx + size, cy);
  context.quadraticCurveTo(cx + size * 0.2, cy + size * 0.2, cx, cy + size);
  context.quadraticCurveTo(cx - size * 0.2, cy + size * 0.2, cx - size, cy);
  context.quadraticCurveTo(cx - size * 0.2, cy - size * 0.2, cx, cy - size);
  context.closePath();
  context.fill();
  context.restore();
}

function drawMiniProfileBodyBackdrop(context, x, y, w, h) {
  const bodyGrad = context.createLinearGradient(x, y, x, y + h);
  bodyGrad.addColorStop(0, '#f4f9ff');
  bodyGrad.addColorStop(0.55, '#eaf3ff');
  bodyGrad.addColorStop(1, '#ddeeff');
  context.fillStyle = bodyGrad;
  context.fillRect(x, y, w, h);

  const cornerGlow = context.createRadialGradient(x + w * 0.92, y + h * 0.18, 20, x + w * 0.92, y + h * 0.18, Math.max(w, h) * 0.5);
  cornerGlow.addColorStop(0, 'rgba(12, 164, 245, 0.09)');
  cornerGlow.addColorStop(1, 'rgba(12, 164, 245, 0)');
  context.fillStyle = cornerGlow;
  context.fillRect(x, y, w, h);
}

function drawMiniProfileOuterFrame(context, width, height) {
  const frameGrad = context.createLinearGradient(0, 0, width, height);
  frameGrad.addColorStop(0, 'rgba(0, 238, 255, 0.55)');
  frameGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.26)');
  frameGrad.addColorStop(1, 'rgba(12, 118, 236, 0.45)');
  context.save();
  context.strokeStyle = frameGrad;
  context.lineWidth = 4;
  drawMiniProfileRoundRectPath(context, 14, 14, width - 28, height - 28, 28);
  context.stroke();
  context.restore();
}

function drawMiniProfileMemberNameBlock(context, memberName, subtitle, centerX, nameY, maxWidth, baseFontSize) {
  const safeName = memberName || 'Thành viên YTC';

  // Auto-scale name cleanly instead of distorting horizontally
  let fontSize = baseFontSize;
  while (fontSize > 28) {
    context.font = `700 ${fontSize}px ${MINI_PROFILE_FONT}`;
    if (context.measureText(safeName).width <= maxWidth - 24) break;
    fontSize -= 2;
  }

  // Luminous radial spotlight directly behind the name
  context.save();
  const glowCY = nameY - fontSize * 0.32;
  context.translate(centerX, glowCY);
  context.scale(2.1, 0.62);
  const glowR = Math.min(maxWidth * 0.24, 155);
  const nameGlow = context.createRadialGradient(0, 0, 8, 0, 0, glowR);
  nameGlow.addColorStop(0, 'rgba(0, 238, 255, 0.3)');
  nameGlow.addColorStop(0.55, 'rgba(56, 164, 255, 0.1)');
  nameGlow.addColorStop(1, 'rgba(0, 212, 255, 0)');
  context.fillStyle = nameGlow;
  context.beginPath();
  context.arc(0, 0, glowR, 0, Math.PI * 2);
  context.fill();
  context.restore();

  // Subtle metallic ice-white → sky-blue text gradient with crisp shadow & highlight stroke
  context.save();
  context.textAlign = 'center';
  context.font = `700 ${fontSize}px ${MINI_PROFILE_FONT}`;
  const textGrad = context.createLinearGradient(centerX, nameY - fontSize, centerX, nameY + 10);
  textGrad.addColorStop(0, '#ffffff');
  textGrad.addColorStop(0.58, '#eef8ff');
  textGrad.addColorStop(1, '#b6e8ff');
  context.shadowColor = 'rgba(2, 12, 48, 0.58)';
  context.shadowBlur = 22;
  context.shadowOffsetY = 6;
  context.fillStyle = textGrad;
  context.fillText(safeName, centerX, nameY);

  context.shadowColor = 'transparent';
  context.lineWidth = 0.4;
  context.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  context.strokeText(safeName, centerX, nameY);
  context.restore();

  // Signature glowing accent bar + central diamond spark
  const lineY = nameY + 30;
  const halfLine = Math.min(maxWidth * 0.28, 175);
  const accentGrad = context.createLinearGradient(centerX - halfLine, lineY, centerX + halfLine, lineY);
  accentGrad.addColorStop(0, 'rgba(0, 240, 255, 0)');
  accentGrad.addColorStop(0.28, 'rgba(110, 232, 255, 0.9)');
  accentGrad.addColorStop(0.5, '#ffffff');
  accentGrad.addColorStop(0.72, 'rgba(110, 232, 255, 0.9)');
  accentGrad.addColorStop(1, 'rgba(0, 240, 255, 0)');

  context.save();
  context.shadowColor = 'rgba(0, 240, 255, 0.72)';
  context.shadowBlur = 14;
  context.fillStyle = accentGrad;
  drawMiniProfileRoundRectPath(context, centerX - halfLine, lineY - 2, halfLine * 2, 4, 2);
  context.fill();
  drawMiniProfileSparkle(context, centerX, lineY, 8.5, '#e8fcff');
  context.restore();

  // Frosted royal-glass class / subtitle pill badge
  if (subtitle) {
    const pillFontSize = Math.max(19, Math.round(baseFontSize * 0.4));
    const pillHeight = pillFontSize + 18;
    context.save();
    context.font = `700 ${pillFontSize}px ${MINI_PROFILE_FONT}`;
    if ('letterSpacing' in context) context.letterSpacing = '1.8px';
    const textWidth = context.measureText(subtitle).width;
    const pillWidth = Math.min(maxWidth - 20, textWidth + 50);
    const pillX = centerX - pillWidth / 2;
    const pillY = lineY + 18;

    const pillFill = context.createLinearGradient(pillX, pillY, pillX + pillWidth, pillY + pillHeight);
    pillFill.addColorStop(0, 'rgba(3, 20, 68, 0.5)');
    pillFill.addColorStop(1, 'rgba(8, 86, 190, 0.44)');
    drawMiniProfileRoundRect(context, pillX, pillY, pillWidth, pillHeight, pillHeight / 2, pillFill, 'rgba(126, 224, 255, 0.65)', 1.5);

    context.fillStyle = '#e8f9ff';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(subtitle, centerX, pillY + pillHeight / 2 + 1);
    context.restore();
    return pillY + pillHeight;
  }

  return lineY + 12;
}

function drawPortraitMiniProfile(context, card) {
  const { width, height, logo, avatar, memberName, subtitle, badges, info, introduction, profileUrl, qrMatrix } = card;
  const heroHeight = 810;

  drawMiniProfileBodyBackdrop(context, 0, 0, width, height);
  drawMiniProfileHeroBackdrop(context, 0, 0, width, heroHeight, width / 2, 425);

  // Elegant curved wave transition separating hero and body
  context.save();
  context.beginPath();
  context.moveTo(0, heroHeight - 40);
  context.quadraticCurveTo(width / 2, heroHeight + 48, width, heroHeight - 40);
  context.lineTo(width, heroHeight + 42);
  context.lineTo(0, heroHeight + 42);
  context.closePath();
  context.fillStyle = '#f4f9ff';
  context.fill();

  context.beginPath();
  context.moveTo(0, heroHeight - 40);
  context.quadraticCurveTo(width / 2, heroHeight + 48, width, heroHeight - 40);
  const waveGrad = context.createLinearGradient(0, heroHeight, width, heroHeight);
  waveGrad.addColorStop(0, 'rgba(0, 212, 255, 0.14)');
  waveGrad.addColorStop(0.5, 'rgba(0, 232, 255, 0.78)');
  waveGrad.addColorStop(1, 'rgba(0, 212, 255, 0.14)');
  context.strokeStyle = waveGrad;
  context.lineWidth = 4;
  context.stroke();
  context.restore();

  // Floating logo card
  context.save();
  context.shadowColor = 'rgba(2, 16, 58, 0.34)';
  context.shadowBlur = 28;
  context.shadowOffsetY = 10;
  drawMiniProfileRoundRect(context, 325, 38, 430, 126, 26, 'rgba(255, 255, 255, 0.96)', 'rgba(180, 234, 255, 0.85)', 2);
  context.restore();
  drawMiniProfileLogo(context, logo, 350, 50, 380, 102);

  // Authentic colored badges, balanced and centered per row
  const badgeEndY = drawMiniProfileBadges(context, badges, 64, 186, width - 128, 38, 19, true, 2);
  const avatarRadius = 140;
  const avatarCenterY = Math.max(418, badgeEndY + avatarRadius + 28);
  drawAvatar(context, avatar, width / 2, avatarCenterY, avatarRadius);

  // Highlighted member name + glowing accent + class pill
  drawMiniProfileMemberNameBlock(context, memberName, subtitle, width / 2, avatarCenterY + avatarRadius + 106, 920, 54);

  // Elevated Info Card
  const cardX = 64;
  const cardWidth = width - 128;
  const infoCardY = 852;
  const infoCellHeight = 76;
  const infoGapY = 10;
  const infoGridHeight = measureMiniProfileInfoGridHeight(context, info, cardWidth - 80, 18, 23, infoCellHeight, infoGapY);
  const infoCardHeight = Math.min(548, 98 + infoGridHeight + 22);

  drawMiniProfileSurfaceCard(context, cardX, infoCardY, cardWidth, infoCardHeight, 26);
  drawMiniProfileSectionTitle(context, 'THÔNG TIN THÀNH VIÊN', cardX + 40, infoCardY + 56, cardWidth - 80);
  drawMiniProfileInfoGrid(context, info, cardX + 40, infoCardY + 96, cardWidth - 80, 18, 23, infoCellHeight, infoGapY, infoCardY + infoCardHeight - 18);

  // Bottom brand + QR card
  const footerCardHeight = 212;
  const footerCardY = height - footerCardHeight - 36;

  // Elevated Introduction Card filling the space cleanly between Info and QR Footer
  const introCardY = infoCardY + infoCardHeight + 24;
  const introCardHeight = Math.max(200, footerCardY - introCardY - 24);

  drawMiniProfileSurfaceCard(context, cardX, introCardY, cardWidth, introCardHeight, 26);
  drawMiniProfileSectionTitle(context, 'GIỚI THIỆU', cardX + 40, introCardY + 56, cardWidth - 80);
  drawFullMiniProfileText(
    context,
    introduction || 'Thành viên CLB Đào tạo Kỹ năng Trẻ.',
    cardX + 40,
    introCardY + 98,
    cardWidth - 80,
    introCardY + introCardHeight - 26,
    24
  );

  drawPortraitQrFooter(context, cardX, footerCardY, cardWidth, footerCardHeight, profileUrl, qrMatrix);
  drawMiniProfileOuterFrame(context, width, height);
}

function drawLandscapeMiniProfile(context, card) {
  const { width, height, logo, avatar, memberName, subtitle, badges, info, introduction, profileUrl, qrMatrix } = card;
  const leftWidth = 696;

  drawMiniProfileBodyBackdrop(context, leftWidth, 0, width - leftWidth, height);
  drawMiniProfileHeroBackdrop(context, 0, 0, leftWidth, height, leftWidth / 2, 355);

  // Luminous cyan vertical accent divider between hero panel and content panel
  const dividerGrad = context.createLinearGradient(leftWidth, 0, leftWidth, height);
  dividerGrad.addColorStop(0, '#00e8ff');
  dividerGrad.addColorStop(0.5, '#0983fe');
  dividerGrad.addColorStop(1, '#042a8f');
  context.fillStyle = dividerGrad;
  context.fillRect(leftWidth - 5, 0, 10, height);

  // Floating logo card
  context.save();
  context.shadowColor = 'rgba(2, 16, 58, 0.34)';
  context.shadowBlur = 28;
  context.shadowOffsetY = 10;
  drawMiniProfileRoundRect(context, 128, 38, 440, 134, 24, 'rgba(255, 255, 255, 0.96)', 'rgba(180, 234, 255, 0.85)', 2);
  context.restore();
  drawMiniProfileLogo(context, logo, 152, 50, 392, 110);

  // Avatar with luminous ring
  const avatarRadius = 138;
  drawAvatar(context, avatar, leftWidth / 2, 348, avatarRadius);

  // Highlighted member name + accent + class pill
  const nameBottom = drawMiniProfileMemberNameBlock(context, memberName, subtitle, leftWidth / 2, 584, leftWidth - 84, 46);

  // Authentic colored badges centered nicely
  drawMiniProfileBadges(context, badges, 44, Math.max(684, nameBottom + 22), leftWidth - 88, 36, 17, true, 2);

  // Frosted QR Card at bottom of royal-blue panel
  drawLandscapeQrCard(context, 52, 852, leftWidth - 104, 176, profileUrl, qrMatrix);

  // Right panel: Info card + Introduction card + Footer
  const contentX = 752;
  const contentWidth = width - contentX - 58;
  const infoCardY = 52;
  const infoCellHeight = 72;
  const infoGapY = 12;
  const infoGridHeight = measureMiniProfileInfoGridHeight(context, info, contentWidth - 80, 17, 22, infoCellHeight, infoGapY);
  const infoCardHeight = Math.min(532, 96 + infoGridHeight + 20);

  drawMiniProfileSurfaceCard(context, contentX, infoCardY, contentWidth, infoCardHeight, 26);
  drawMiniProfileSectionTitle(context, 'THÔNG TIN THÀNH VIÊN', contentX + 40, infoCardY + 54, contentWidth - 80);
  drawMiniProfileInfoGrid(context, info, contentX + 40, infoCardY + 94, contentWidth - 80, 17, 22, infoCellHeight, infoGapY, infoCardY + infoCardHeight - 16);

  const introCardY = infoCardY + infoCardHeight + 24;
  const introCardHeight = Math.max(240, height - introCardY - 82);
  drawMiniProfileSurfaceCard(context, contentX, introCardY, contentWidth, introCardHeight, 26);
  drawMiniProfileSectionTitle(context, 'GIỚI THIỆU', contentX + 40, introCardY + 54, contentWidth - 80);
  drawFullMiniProfileText(
    context,
    introduction || 'Thành viên CLB Đào tạo Kỹ năng Trẻ.',
    contentX + 40,
    introCardY + 98,
    contentWidth - 80,
    introCardY + introCardHeight - 26,
    24
  );

  drawMiniProfileFooter(context, contentX, width - 58, height - 38, getMiniProfileShortUrl(profileUrl));
  drawMiniProfileOuterFrame(context, width, height);
}

function drawMiniProfileSurfaceCard(context, x, y, width, height, radius) {
  context.save();
  context.shadowColor = 'rgba(5, 32, 98, 0.09)';
  context.shadowBlur = 32;
  context.shadowOffsetY = 12;
  drawMiniProfileRoundRect(context, x, y, width, height, radius, 'rgba(255, 255, 255, 0.96)', 'rgba(14, 128, 232, 0.16)', 2);
  context.restore();

  // Subtle top cyan accent shimmer line inside card
  context.save();
  const topLineGrad = context.createLinearGradient(x + radius, y, x + width - radius, y);
  topLineGrad.addColorStop(0, 'rgba(0, 212, 255, 0)');
  topLineGrad.addColorStop(0.5, 'rgba(0, 198, 255, 0.45)');
  topLineGrad.addColorStop(1, 'rgba(0, 212, 255, 0)');
  context.fillStyle = topLineGrad;
  context.fillRect(x + radius + 16, y + 1, width - (radius + 16) * 2, 3);
  context.restore();
}

function buildMiniProfileInfoLayout(context, info, maxWidth, valueSize) {
  const items = info.slice(0, 7);
  const gapX = 24;
  const colWidth = (maxWidth - gapX) / 2;
  const rows = [];
  let rowBuffer = [];

  const isLong = item => {
    context.font = `700 ${valueSize}px ${MINI_PROFILE_FONT}`;
    return item.value.length > 28 || context.measureText(item.value).width > colWidth - 46;
  };

  items.forEach(item => {
    if (isLong(item)) {
      if (rowBuffer.length) {
        rowBuffer[0].full = rowBuffer.length === 1;
        rows.push(rowBuffer);
        rowBuffer = [];
      }
      rows.push([{ item, full: true }]);
    } else {
      rowBuffer.push({ item, full: false });
      if (rowBuffer.length === 2) {
        rows.push(rowBuffer);
        rowBuffer = [];
      }
    }
  });
  if (rowBuffer.length) {
    if (rowBuffer.length === 1) rowBuffer[0].full = true;
    rows.push(rowBuffer);
  }
  return { rows, gapX, colWidth };
}

function measureMiniProfileInfoGridHeight(context, info, maxWidth, _labelSize, valueSize, cellHeight, gapY) {
  const { rows } = buildMiniProfileInfoLayout(context, info, maxWidth, valueSize);
  return rows.length * cellHeight + Math.max(0, rows.length - 1) * gapY;
}

function drawMiniProfileInfoGrid(context, info, x, y, maxWidth, labelSize, valueSize, cellHeight, gapY, maxBottomY) {
  const { rows, gapX, colWidth } = buildMiniProfileInfoLayout(context, info, maxWidth, valueSize);
  let cursorY = y;

  rows.forEach(row => {
    if (cursorY + cellHeight > maxBottomY + 6) return;
    row.forEach((entry, colIndex) => {
      const cellX = entry.full ? x : x + colIndex * (colWidth + gapX);
      const cellW = entry.full ? maxWidth : colWidth;

      const cellFill = context.createLinearGradient(cellX, cursorY, cellX + cellW, cursorY + cellHeight);
      cellFill.addColorStop(0, '#f4f9ff');
      cellFill.addColorStop(1, '#e8f3ff');
      drawMiniProfileRoundRect(context, cellX, cursorY, cellW, cellHeight, 14, cellFill, 'rgba(9, 131, 254, 0.14)', 1.5);

      const barGrad = context.createLinearGradient(cellX, cursorY + 12, cellX, cursorY + cellHeight - 12);
      barGrad.addColorStop(0, '#00c8ff');
      barGrad.addColorStop(1, '#0852ba');
      context.fillStyle = barGrad;
      drawMiniProfileRoundRectPath(context, cellX + 12, cursorY + 14, 4, cellHeight - 28, 2);
      context.fill();

      context.save();
      context.textAlign = 'left';
      context.fillStyle = '#4c6d94';
      context.font = `700 ${Math.max(14, labelSize - 3)}px ${MINI_PROFILE_FONT}`;
      if ('letterSpacing' in context) context.letterSpacing = '0.9px';
      context.fillText(entry.item.label.toUpperCase(), cellX + 26, cursorY + 26);
      context.restore();

      context.textAlign = 'left';
      context.fillStyle = '#0c2652';
      context.font = `700 ${valueSize}px ${MINI_PROFILE_FONT}`;
      wrapMiniProfileText(context, entry.item.value, cellX + 26, cursorY + 26 + valueSize + 8, cellW - 42, valueSize + 4, 1);
    });
    cursorY += cellHeight + gapY;
  });
}

function drawAvatar(context, image, centerX, centerY, radius) {
  context.save();
  context.beginPath();
  context.arc(centerX, centerY, radius + 10, 0, Math.PI * 2);
  context.fillStyle = 'rgba(4, 18, 66, 0.35)';
  context.shadowColor = 'rgba(2, 12, 48, 0.52)';
  context.shadowBlur = 36;
  context.shadowOffsetY = 12;
  context.fill();
  context.restore();

  // Translucent cyan aura halo
  context.save();
  context.beginPath();
  context.arc(centerX, centerY, radius + 21, 0, Math.PI * 2);
  context.strokeStyle = 'rgba(100, 232, 255, 0.36)';
  context.lineWidth = 4;
  context.stroke();
  context.restore();

  // Metallic white → cyan gradient ring
  context.save();
  const ringGrad = context.createLinearGradient(centerX - radius, centerY - radius, centerX + radius, centerY + radius);
  ringGrad.addColorStop(0, '#ffffff');
  ringGrad.addColorStop(0.35, '#8ee8ff');
  ringGrad.addColorStop(0.65, '#00c8ff');
  ringGrad.addColorStop(1, '#ffffff');
  context.beginPath();
  context.arc(centerX, centerY, radius + 9, 0, Math.PI * 2);
  context.strokeStyle = ringGrad;
  context.lineWidth = 9;
  context.stroke();
  context.restore();

  // Circular-clipped portrait photo
  context.save();
  context.beginPath();
  context.arc(centerX, centerY, radius, 0, Math.PI * 2);
  context.fillStyle = '#ffffff';
  context.fill();
  context.clip();
  const scale = Math.max((radius * 2) / image.width, (radius * 2) / image.height);
  const imageWidth = image.width * scale;
  const imageHeight = image.height * scale;
  context.drawImage(image, centerX - imageWidth / 2, centerY - imageHeight / 2, imageWidth, imageHeight);
  context.restore();

  context.save();
  context.beginPath();
  context.arc(centerX, centerY, radius + 1.5, 0, Math.PI * 2);
  context.strokeStyle = 'rgba(255, 255, 255, 0.92)';
  context.lineWidth = 3;
  context.stroke();
  context.restore();
}

function drawMiniProfileLogo(context, image, x, y, maxWidth, maxHeight) {
  const scale = Math.min(maxWidth / image.width, maxHeight / image.height);
  const imageWidth = image.width * scale;
  const imageHeight = image.height * scale;
  context.drawImage(image, x + (maxWidth - imageWidth) / 2, y + (maxHeight - imageHeight) / 2, imageWidth, imageHeight);
}

function getMiniProfileBadgeTheme(context, variant, x, y, w, h) {
  if (variant === 'golden-badge') {
    const fill = context.createLinearGradient(x, y, x, y + h);
    fill.addColorStop(0, '#ffe875');
    fill.addColorStop(0.55, '#ffc933');
    fill.addColorStop(1, '#f4a914');
    return { fill, stroke: '#fff099', text: '#562900', shadow: 'rgba(255, 200, 50, 0.45)' };
  }
  if (variant === 'purple-badge') {
    const fill = context.createLinearGradient(x, y, x + w, y + h);
    fill.addColorStop(0, '#d8ccff');
    fill.addColorStop(0.5, '#f2e8ff');
    fill.addColorStop(1, '#cfbfff');
    return { fill, stroke: 'rgba(139, 92, 246, 0.55)', text: '#42007a', shadow: 'rgba(139, 92, 246, 0.3)' };
  }
  if (variant === 'blue-badge') {
    const fill = context.createLinearGradient(x, y, x + w, y + h);
    fill.addColorStop(0, '#061a66');
    fill.addColorStop(1, '#0d5cc7');
    return { fill, stroke: '#7cdbff', text: '#ffffff', shadow: 'rgba(0, 212, 255, 0.42)' };
  }
  if (variant === 'cyan-badge') {
    const fill = context.createLinearGradient(x, y, x, y + h);
    fill.addColorStop(0, '#62faff');
    fill.addColorStop(1, '#3bcaff');
    return { fill, stroke: '#c7fbff', text: '#002080', shadow: 'rgba(56, 224, 255, 0.42)' };
  }
  if (variant === 'orange-badge') {
    const fill = context.createLinearGradient(x, y, x + w, y);
    fill.addColorStop(0, '#ea3c00');
    fill.addColorStop(0.5, '#ff8e00');
    fill.addColorStop(1, '#ff5900');
    return { fill, stroke: '#ffd18c', text: '#ffffff', shadow: 'rgba(255, 118, 0, 0.4)' };
  }
  if (variant === 'jade-badge') {
    const fill = context.createLinearGradient(x, y, x + w, y + h);
    fill.addColorStop(0, '#064e3b');
    fill.addColorStop(0.55, '#059669');
    fill.addColorStop(1, '#58e2ab');
    return { fill, stroke: '#a7f3d0', text: '#ffffff', shadow: 'rgba(16, 185, 129, 0.4)' };
  }
  return { fill: 'rgba(255, 255, 255, 0.18)', stroke: 'rgba(255, 255, 255, 0.62)', text: '#ffffff', shadow: 'rgba(3, 18, 64, 0.25)' };
}

function drawMiniProfileBadges(context, badges, x, y, maxWidth, height, fontSize, center = false, maxRows = 2) {
  if (!badges.length) return y;
  const gapX = 10;
  const gapY = 10;
  const padX = 26;
  context.font = `700 ${fontSize}px ${MINI_PROFILE_FONT}`;

  // Group into balanced wrapped rows first so EVERY row centers properly
  const rows = [];
  let currentRow = [];
  let currentWidth = 0;

  badges.forEach(item => {
    const badgeWidth = Math.min(maxWidth, context.measureText(item.label).width + padX);
    const nextWidth = currentRow.length ? currentWidth + gapX + badgeWidth : badgeWidth;
    if (currentRow.length && nextWidth > maxWidth) {
      rows.push({ items: currentRow, width: currentWidth });
      currentRow = [{ item, width: badgeWidth }];
      currentWidth = badgeWidth;
    } else {
      currentRow.push({ item, width: badgeWidth });
      currentWidth = nextWidth;
    }
  });
  if (currentRow.length) rows.push({ items: currentRow, width: currentWidth });

  const visibleRows = rows.slice(0, maxRows);
  let cursorY = y;

  visibleRows.forEach(row => {
    let cursorX = center ? x + (maxWidth - row.width) / 2 : x;
    row.items.forEach(({ item, width: badgeWidth }) => {
      const theme = getMiniProfileBadgeTheme(context, item.variant, cursorX, cursorY, badgeWidth, height);
      context.save();
      context.shadowColor = theme.shadow;
      context.shadowBlur = 12;
      context.shadowOffsetY = 4;
      drawMiniProfileRoundRect(context, cursorX, cursorY, badgeWidth, height, height / 2, theme.fill, theme.stroke, 1.5);
      context.restore();

      context.save();
      context.fillStyle = theme.text;
      context.font = `700 ${fontSize}px ${MINI_PROFILE_FONT}`;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(item.label, cursorX + badgeWidth / 2, cursorY + height / 2 + 1, badgeWidth - 16);
      context.restore();

      cursorX += badgeWidth + gapX;
    });
    cursorY += height + gapY;
  });

  return cursorY - gapY;
}

function drawMiniProfileSectionTitle(context, title, x, y, width) {
  context.save();
  const barGrad = context.createLinearGradient(x, y - 22, x, y + 4);
  barGrad.addColorStop(0, '#00cfff');
  barGrad.addColorStop(1, '#0748a8');
  context.fillStyle = barGrad;
  drawMiniProfileRoundRectPath(context, x, y - 22, 8, 26, 4);
  context.fill();

  context.textAlign = 'left';
  context.fillStyle = '#073580';
  context.font = `800 24px ${MINI_PROFILE_FONT}`;
  if ('letterSpacing' in context) context.letterSpacing = '1.4px';
  context.fillText(title, x + 22, y);

  const lineX = x + 22 + context.measureText(title).width + 20;
  if (lineX < x + width - 20) {
    const lineGrad = context.createLinearGradient(lineX, y - 8, x + width, y - 8);
    lineGrad.addColorStop(0, 'rgba(9, 131, 254, 0.28)');
    lineGrad.addColorStop(1, 'rgba(9, 131, 254, 0)');
    context.fillStyle = lineGrad;
    context.fillRect(lineX, y - 9, x + width - lineX, 3);
  }
  context.restore();
}

function drawPortraitQrFooter(context, x, y, width, height, profileUrl, qrMatrix) {
  drawMiniProfileQrBanner(context, x, y, width, height, profileUrl, qrMatrix, {
    qrOnRight: true,
    compact: false
  });
}

function drawLandscapeQrCard(context, x, y, width, height, profileUrl, qrMatrix) {
  drawMiniProfileQrBanner(context, x, y, width, height, profileUrl, qrMatrix, {
    qrOnRight: false,
    compact: true
  });
}

function drawMiniProfileQrBanner(context, x, y, width, height, profileUrl, qrMatrix, options) {
  const { qrOnRight, compact } = options;
  const radius = compact ? 24 : 26;
  const footerGrad = context.createLinearGradient(x, y, x + width, y + height);
  footerGrad.addColorStop(0, '#03123d');
  footerGrad.addColorStop(0.58, '#073791');
  footerGrad.addColorStop(1, '#0e78e0');

  context.save();
  context.shadowColor = compact ? 'rgba(2, 12, 48, 0.34)' : 'rgba(4, 22, 82, 0.2)';
  context.shadowBlur = compact ? 26 : 28;
  context.shadowOffsetY = compact ? 8 : 10;
  drawMiniProfileRoundRect(context, x, y, width, height, radius, footerGrad, 'rgba(110, 224, 255, 0.55)', 2);
  context.restore();

  const qrBoxSize = height - (compact ? 24 : 28);
  const qrBoxX = qrOnRight ? x + width - qrBoxSize - 18 : x + 12;
  const qrBoxY = y + (compact ? 12 : 14);

  const glowCenterX = qrBoxX + qrBoxSize / 2;
  const glowCenterY = y + height / 2;
  context.save();
  drawMiniProfileRoundRectPath(context, x, y, width, height, radius);
  context.clip();
  const qrGlow = context.createRadialGradient(glowCenterX, glowCenterY, 12, glowCenterX, glowCenterY, compact ? 130 : 155);
  qrGlow.addColorStop(0, 'rgba(0, 228, 255, 0.32)');
  qrGlow.addColorStop(1, 'rgba(0, 228, 255, 0)');
  context.fillStyle = qrGlow;
  context.fillRect(x, y, width, height);
  context.restore();

  const textX = qrOnRight ? x + 44 : qrBoxX + qrBoxSize + 30;
  const textMaxW = qrOnRight
    ? qrBoxX - textX - 24
    : x + width - textX - 22;

  context.save();
  context.textAlign = 'left';
  context.fillStyle = '#7fe4ff';
  context.font = `700 ${compact ? 14 : 17}px ${MINI_PROFILE_FONT}`;
  if ('letterSpacing' in context) context.letterSpacing = compact ? '1.8px' : '2.4px';
  context.fillText('YOUNG TRAINING CLUB', textX, y + (compact ? 50 : 62), textMaxW);

  context.fillStyle = '#ffffff';
  context.font = `700 ${compact ? 28 : 32}px ${MINI_PROFILE_FONT}`;
  if ('letterSpacing' in context) context.letterSpacing = '0px';
  context.fillText('Quét mã xem hồ sơ', textX, y + (compact ? 94 : 110), textMaxW);

  const barY = y + (compact ? 112 : 126);
  const barW = compact ? 104 : 128;
  const subGrad = context.createLinearGradient(textX, barY, textX + barW, barY);
  subGrad.addColorStop(0, '#00f0ff');
  subGrad.addColorStop(1, 'rgba(0, 240, 255, 0)');
  context.fillStyle = subGrad;
  drawMiniProfileRoundRectPath(context, textX, barY, barW, 4, 2);
  context.fill();

  context.fillStyle = 'rgba(216, 241, 255, 0.9)';
  context.font = `500 ${compact ? 16 : 20}px ${MINI_PROFILE_FONT}`;
  context.fillText(`${getMiniProfileShortUrl(profileUrl)}  •  YTC Wiki`, textX, y + (compact ? 142 : 162), textMaxW);
  context.restore();

  drawMiniProfileQrCard(context, qrMatrix, qrBoxX, qrBoxY, qrBoxSize);
}

function drawMiniProfileQrCard(context, matrix, x, y, size) {
  context.save();
  context.shadowColor = 'rgba(2, 18, 66, 0.25)';
  context.shadowBlur = 16;
  context.shadowOffsetY = 4;
  drawMiniProfileRoundRect(context, x, y, size, size, 16, '#ffffff', 'rgba(195, 235, 255, 0.92)', 1.5);
  context.restore();

  if (!matrix || !matrix.length) return;
  const count = matrix.length;
  const quietModules = 3;
  const pad = Math.max(4, Math.round(size * 0.03));
  const innerSize = size - pad * 2;
  const cell = innerSize / (count + quietModules * 2);
  const startX = x + pad + quietModules * cell;
  const startY = y + pad + quietModules * cell;

  // High-contrast deep royal-blue gradient on crisp white background for instant scanning
  const qrGrad = context.createLinearGradient(startX, startY, startX + count * cell, startY + count * cell);
  qrGrad.addColorStop(0, '#04174a');
  qrGrad.addColorStop(0.55, '#07358a');
  qrGrad.addColorStop(1, '#095ec4');
  context.fillStyle = qrGrad;

  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (matrix[row][col]) {
        context.fillRect(
          startX + col * cell - 0.15,
          startY + row * cell - 0.15,
          cell + 0.3,
          cell + 0.3
        );
      }
    }
  }
}

function drawMiniProfileFooter(context, startX, endX, y, hostLabel) {
  const centerX = (startX + endX) / 2;
  context.save();
  context.textAlign = 'center';
  context.fillStyle = '#53739a';
  context.font = `600 18px ${MINI_PROFILE_FONT}`;
  if ('letterSpacing' in context) context.letterSpacing = '1.8px';
  context.fillText(`YOUNG TRAINING CLUB  •  ${hostLabel || 'YTC'}`, centerX, y);
  context.restore();
}

function wrapMiniProfileText(context, text, x, y, maxWidth, lineHeight, maxLines) {
  const words = text.split(/\s+/);
  let line = '';
  let lineCount = 0;
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    const candidate = line ? `${line} ${word}` : word;
    if (context.measureText(candidate).width > maxWidth && line) {
      if (lineCount === maxLines - 1) {
        while (line && context.measureText(`${line}…`).width > maxWidth) line = line.slice(0, -1);
        context.fillText(`${line}…`, x, y + lineCount * lineHeight);
        return maxLines;
      }
      context.fillText(line, x, y + lineCount * lineHeight);
      lineCount += 1;
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line && lineCount < maxLines) {
    context.fillText(line, x, y + lineCount * lineHeight);
    lineCount += 1;
  }
  return lineCount;
}

function drawFullMiniProfileText(context, text, x, y, maxWidth, bottomY, preferredFontSize) {
  const words = text.trim().split(/\s+/);
  const availableHeight = Math.max(1, bottomY - y);
  let fontSize = preferredFontSize;
  let lines = [];
  let lineHeight = 0;

  while (fontSize >= 14) {
    context.font = `400 ${fontSize}px ${MINI_PROFILE_FONT}`;
    lines = [];
    let line = '';
    words.forEach(word => {
      const candidate = line ? `${line} ${word}` : word;
      if (line && context.measureText(candidate).width > maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = candidate;
      }
    });
    if (line) lines.push(line);
    lineHeight = Math.ceil(fontSize * 1.48);
    if ((lines.length - 1) * lineHeight + fontSize <= availableHeight || fontSize === 14) break;
    fontSize -= 1;
  }

  context.fillStyle = '#253f61';
  context.textAlign = 'left';
  context.font = `400 ${fontSize}px ${MINI_PROFILE_FONT}`;
  lines.forEach((line, index) => context.fillText(line, x, y + index * lineHeight, maxWidth));
}

function drawMiniProfileRoundRectPath(context, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + r, y);
  context.lineTo(x + width - r, y);
  context.quadraticCurveTo(x + width, y, x + width, y + r);
  context.lineTo(x + width, y + height - r);
  context.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  context.lineTo(x + r, y + height);
  context.quadraticCurveTo(x, y + height, x, y + height - r);
  context.lineTo(x, y + r);
  context.quadraticCurveTo(x, y, x + r, y);
  context.closePath();
}

function drawMiniProfileRoundRect(context, x, y, width, height, radius, fill, stroke, lineWidth = 1) {
  drawMiniProfileRoundRectPath(context, x, y, width, height, radius);
  context.fillStyle = fill;
  context.fill();
  if (stroke) {
    context.strokeStyle = stroke;
    context.lineWidth = lineWidth;
    context.stroke();
  }
}

// ===== PURE-JS QR CODE GENERATOR (ISO/IEC 18004, Byte Mode, ECC Level M, V1–V10) =====
function buildMiniProfileQrMatrix(text) {
  const bytes = Array.from(new TextEncoder().encode(String(text || 'https://ytc-dev.github.io/young-training-club-wiki/')));
  // [version, dataCodewords, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data, alignCenters]
  const specs = [
    [1, 16, 10, 1, 16, 0, 0, []],
    [2, 28, 16, 1, 28, 0, 0, [6, 18]],
    [3, 44, 26, 1, 44, 0, 0, [6, 22]],
    [4, 64, 18, 2, 32, 0, 0, [6, 26]],
    [5, 86, 24, 2, 43, 0, 0, [6, 30]],
    [6, 108, 16, 4, 27, 0, 0, [6, 34]],
    [7, 124, 18, 4, 31, 0, 0, [6, 22, 38]],
    [8, 154, 22, 2, 38, 2, 39, [6, 24, 42]],
    [9, 182, 22, 3, 36, 2, 37, [6, 26, 46]],
    [10, 216, 26, 4, 43, 1, 44, [6, 28, 50]]
  ];

  const spec = specs.find(item => {
    const countBits = item[0] <= 9 ? 8 : 16;
    const totalBits = 4 + countBits + bytes.length * 8;
    return totalBits <= item[1] * 8;
  });
  if (!spec) {
    throw new Error('URL quá dài để tạo mã QR (vượt quá phiên bản 10).');
  }

  const [version, totalDataCw, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data, alignCenters] = spec;
  const countBits = version <= 9 ? 8 : 16;
  const bits = [];
  const pushBits = (value, length) => {
    for (let i = length - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1);
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, countBits);
  bytes.forEach(byte => pushBits(byte, 8));

  const maxBits = totalDataCw * 8;
  pushBits(0, Math.min(4, maxBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const dataCw = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let b = 0; b < 8; b += 1) byte = (byte << 1) | bits[i + b];
    dataCw.push(byte);
  }
  const padBytes = [0xec, 0x11];
  for (let p = 0; dataCw.length < totalDataCw; p += 1) {
    dataCw.push(padBytes[p % 2]);
  }

  // GF(256) exp/log tables with primitive polynomial 0x11D
  const gfExp = new Uint8Array(512);
  const gfLog = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    gfExp[i] = x;
    gfLog[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) gfExp[i] = gfExp[i - 255];

  const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : gfExp[gfLog[a] + gfLog[b]]);
  const rsGenerator = degree => {
    let poly = [1];
    for (let i = 0; i < degree; i += 1) {
      const next = new Array(poly.length + 1).fill(0);
      for (let j = 0; j < poly.length; j += 1) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], gfExp[i]);
      }
      poly = next;
    }
    return poly;
  };
  const rsCompute = (data, ecLen) => {
    const gen = rsGenerator(ecLen);
    const rem = new Array(ecLen).fill(0);
    for (let i = 0; i < data.length; i += 1) {
      const factor = data[i] ^ rem.shift();
      rem.push(0);
      for (let j = 0; j < ecLen; j += 1) rem[j] ^= gfMul(gen[j + 1], factor);
    }
    return rem;
  };

  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (let i = 0; i < g1Blocks; i += 1) {
    const block = dataCw.slice(offset, offset + g1Data);
    offset += g1Data;
    dataBlocks.push(block);
    ecBlocks.push(rsCompute(block, ecPerBlock));
  }
  for (let i = 0; i < g2Blocks; i += 1) {
    const block = dataCw.slice(offset, offset + g2Data);
    offset += g2Data;
    dataBlocks.push(block);
    ecBlocks.push(rsCompute(block, ecPerBlock));
  }

  const finalBytes = [];
  const maxDataLen = Math.max(g1Data, g2Data);
  for (let i = 0; i < maxDataLen; i += 1) {
    dataBlocks.forEach(block => { if (i < block.length) finalBytes.push(block[i]); });
  }
  for (let i = 0; i < ecPerBlock; i += 1) {
    ecBlocks.forEach(block => finalBytes.push(block[i]));
  }

  const size = version * 4 + 17;
  const createGrid = () => Array.from({ length: size }, () => new Array(size).fill(false));
  const modules = createGrid();
  const reserved = createGrid();

  const setFunction = (r, c, dark) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    modules[r][c] = dark;
    reserved[r][c] = true;
  };

  const drawFinder = (top, left) => {
    for (let r = -1; r <= 7; r += 1) {
      for (let c = -1; c <= 7; c += 1) {
        const inBounds = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        const dark = inBounds && (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
        setFunction(top + r, left + c, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  alignCenters.forEach(ar => {
    alignCenters.forEach(ac => {
      if ((ar === 6 && ac === 6) || (ar === 6 && ac === size - 7) || (ar === size - 7 && ac === 6)) return;
      for (let r = -2; r <= 2; r += 1) {
        for (let c = -2; c <= 2; c += 1) {
          const dark = Math.max(Math.abs(r), Math.abs(c)) !== 1;
          setFunction(ar + r, ac + c, dark);
        }
      }
    });
  });

  for (let i = 8; i < size - 8; i += 1) {
    const dark = i % 2 === 0;
    if (!reserved[6][i]) setFunction(6, i, dark);
    if (!reserved[i][6]) setFunction(i, 6, dark);
  }

  setFunction(size - 8, 8, true);
  for (let i = 0; i < 9; i += 1) {
    if (!reserved[8][i]) setFunction(8, i, false);
    if (!reserved[i][8]) setFunction(i, 8, false);
  }
  for (let i = 0; i < 8; i += 1) {
    if (!reserved[8][size - 1 - i]) setFunction(8, size - 1 - i, false);
    if (!reserved[size - 1 - i][8]) setFunction(size - 1 - i, 8, false);
  }

  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i += 1) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const verBits = (version << 12) | rem;
    for (let i = 0; i < 18; i += 1) {
      const dark = ((verBits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunction(a, b, dark);
      setFunction(b, a, dark);
    }
  }

  const dataBits = [];
  finalBytes.forEach(byte => {
    for (let i = 7; i >= 0; i -= 1) dataBits.push((byte >>> i) & 1);
  });
  let bitIdx = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (let lr = 0; lr < 2; lr += 1) {
        const col = right - lr;
        if (!reserved[row][col]) {
          modules[row][col] = bitIdx < dataBits.length ? dataBits[bitIdx] === 1 : false;
          bitIdx += 1;
        }
      }
    }
    upward = !upward;
  }

  const maskCondition = (mask, r, c) => {
    switch (mask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    }
  };

  const applyFormatInfo = (grid, mask) => {
    const data = mask; // ECC Level M = 00
    let rem = data;
    for (let i = 0; i < 10; i += 1) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const fmt = ((data << 10) | rem) ^ 0x5412;
    const bit = i => ((fmt >>> (14 - i)) & 1) === 1;

    for (let i = 0; i <= 5; i += 1) grid[8][i] = bit(i);
    grid[8][7] = bit(6);
    grid[8][8] = bit(7);
    grid[7][8] = bit(8);
    for (let i = 9; i < 15; i += 1) grid[14 - i][8] = bit(i);

    for (let i = 0; i < 7; i += 1) grid[size - 1 - i][8] = bit(i);
    for (let i = 7; i < 15; i += 1) grid[8][size - 15 + i] = bit(i);
    grid[size - 8][8] = true;
  };

  const scoreMask = grid => {
    let penalty = 0;
    for (let r = 0; r < size; r += 1) {
      let runLen = 1;
      for (let c = 1; c < size; c += 1) {
        if (grid[r][c] === grid[r][c - 1]) runLen += 1;
        else {
          if (runLen >= 5) penalty += 3 + (runLen - 5);
          runLen = 1;
        }
      }
      if (runLen >= 5) penalty += 3 + (runLen - 5);
    }
    for (let c = 0; c < size; c += 1) {
      let runLen = 1;
      for (let r = 1; r < size; r += 1) {
        if (grid[r][c] === grid[r - 1][c]) runLen += 1;
        else {
          if (runLen >= 5) penalty += 3 + (runLen - 5);
          runLen = 1;
        }
      }
      if (runLen >= 5) penalty += 3 + (runLen - 5);
    }
    for (let r = 0; r < size - 1; r += 1) {
      for (let c = 0; c < size - 1; c += 1) {
        const v = grid[r][c];
        if (grid[r][c + 1] === v && grid[r + 1][c] === v && grid[r + 1][c + 1] === v) penalty += 3;
      }
    }
    const checkPattern = arr => {
      const p1 = [true, false, true, true, true, false, true, false, false, false, false];
      const p2 = [false, false, false, false, true, false, true, true, true, false, true];
      for (let i = 0; i <= arr.length - 11; i += 1) {
        let m1 = true;
        let m2 = true;
        for (let j = 0; j < 11; j += 1) {
          if (arr[i + j] !== p1[j]) m1 = false;
          if (arr[i + j] !== p2[j]) m2 = false;
          if (!m1 && !m2) break;
        }
        if (m1 || m2) penalty += 40;
      }
    };
    for (let r = 0; r < size; r += 1) checkPattern(grid[r]);
    for (let c = 0; c < size; c += 1) {
      const col = [];
      for (let r = 0; r < size; r += 1) col.push(grid[r][c]);
      checkPattern(col);
    }
    let darkCount = 0;
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) if (grid[r][c]) darkCount += 1;
    }
    const percent = (darkCount * 100) / (size * size);
    penalty += Math.floor(Math.abs(percent - 50) / 5) * 10;
    return penalty;
  };

  let bestGrid = null;
  let bestPenalty = Infinity;
  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = modules.map((row, r) =>
      row.map((val, c) => (!reserved[r][c] && maskCondition(mask, r, c) ? !val : val))
    );
    applyFormatInfo(candidate, mask);
    const penalty = scoreMask(candidate);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestGrid = candidate;
    }
  }
  return bestGrid;
}

async function createMiniProfilePdf(imageBlob, width, height) {
  const imageBytes = new Uint8Array(await imageBlob.arrayBuffer());
  const encoder = new TextEncoder();
  const pageWidth = (width / 3).toFixed(2);
  const pageHeight = (height / 3).toFixed(2);
  const content = `q ${pageWidth} 0 0 ${pageHeight} 0 0 cm /Im0 Do Q`;
  const objects = [
    encoder.encode('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'),
    encoder.encode('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n'),
    encoder.encode(`3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`),
    null,
    encoder.encode(`5 0 obj\n<< /Length ${encoder.encode(content).length} >>\nstream\n${content}\nendstream\nendobj\n`)
  ];
  objects[3] = [
    encoder.encode(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${imageBytes.length} >>\nstream\n`),
    imageBytes,
    encoder.encode('\nendstream\nendobj\n')
  ];

  const parts = [encoder.encode('%PDF-1.4\n')];
  const offsets = [0];
  let byteLength = parts[0].length;
  objects.forEach((object, index) => {
    offsets.push(byteLength);
    const segments = Array.isArray(object) ? object : [object];
    segments.forEach(segment => {
      parts.push(segment);
      byteLength += segment.length;
    });
  });
  const xrefOffset = byteLength;
  let xref = `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  offsets.slice(1).forEach(offset => { xref += `${String(offset).padStart(10, '0')} 00000 n \n`; });
  parts.push(encoder.encode(`${xref}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`));
  return new Blob(parts, { type: 'application/pdf' });
}

initMiniProfileExport();

// ===== BIRTHDAY CELEBRATION =====
function initBirthdayCelebration() {
  const birthdayRow = [...document.querySelectorAll('.info-row')].find(row => {
    const label = row.querySelector('.label');
    return label && label.textContent.trim().toLowerCase() === 'ngày sinh';
  });
  if (!birthdayRow) return;

  const value = birthdayRow.querySelector('.value');
  const match = value?.textContent.trim().match(/^(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2,4}))?$/);
  if (!match) return;

  const day = Number(match[1]);
  const month = Number(match[2]);
  const rawYear = match[3] ? Number(match[3]) : null;
  const year = rawYear && rawYear < 100 ? 2000 + rawYear : rawYear;
  if (day < 1 || day > 31 || month < 1 || month > 12) return;

  // Chuẩn hóa phần hiển thị về DD/MM/YYYY (hoặc DD/MM nếu không có năm)
  if (value) {
    value.textContent = year
      ? `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`
      : `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}`;
  }

  const today = new Date();
  const urlParams = new URLSearchParams(window.location.search);
  const isPreview = urlParams.has('birthday') || window.location.hash === '#birthday';

  if (!isPreview && (today.getDate() !== day || today.getMonth() + 1 !== month)) return;

  const hero = document.querySelector('.profile-hero');
  if (!hero || hero.querySelector('.birthday-celebration')) return;

  document.body.classList.add('is-birthday');
  const banner = document.createElement('div');
  banner.className = 'birthday-celebration';
  banner.setAttribute('role', 'status');
  banner.setAttribute('aria-live', 'polite');
  banner.innerHTML = `
    <div class="birthday-celebration__confetti" aria-hidden="true">
      <span></span><span></span><span></span><span></span><span></span><span></span>
    </div>
    <div class="birthday-celebration__icon" aria-hidden="true">
      <img src="Image/birthday-cake.png" alt="Bánh sinh nhật" class="birthday-celebration__cake-img" width="56" height="54" loading="eager" decoding="async" />
    </div>
    <div class="birthday-celebration__copy">
      <strong>Hôm nay là sinh nhật!</strong>
      <span>Hãy gửi lời chúc tốt đẹp nhất nha!</span>
    </div>
  `;
  hero.appendChild(banner);
  playBirthdayBurst();
}

function playBirthdayBurst() {
  const bursts = [
    { className: '', delay: 0 },
    { className: 'birthday-burst--left', delay: 280 },
    { className: 'birthday-burst--right', delay: 520 }
  ];

  bursts.forEach(({ className, delay }) => {
    window.setTimeout(() => {
      const burst = document.createElement('div');
      burst.className = `birthday-burst ${className}`.trim();
      burst.setAttribute('aria-hidden', 'true');
      burst.innerHTML = Array.from({ length: 32 }, (_, index) => `<i style="--i:${index}"></i>`).join('');
      document.body.appendChild(burst);
      window.setTimeout(() => burst.remove(), 4200);
    }, delay);
  });
}

initBirthdayCelebration();
