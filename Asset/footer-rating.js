(() => {
  const dialog = document.getElementById('ytc-rating-dialog');
  const trigger = document.querySelector('.footer-rating-trigger');
  if (!dialog || !trigger) return;
  const apiBase = String(window.YTC_PAGE_VIEWS_API_BASE_URL || window.YTC_QUIZ_API_BASE_URL || (location.hostname === 'localhost' || location.hostname === '127.0.0.1' ? 'http://localhost:3000' : 'https://young-training-club-wiki-pmuy.onrender.com')).replace(/\/+$/, '');
  const choices = [...dialog.querySelectorAll('[data-rating]')];
  const submit = dialog.querySelector('.ytc-rating-submit');
  const status = dialog.querySelector('.ytc-rating-status');
  const cooldownLabel = document.getElementById('ytc-rating-cooldown');
  let selected = 0;
  let countdownTimer = null;
  let nextAllowedAt = 0;
  const page = 'index.html';
  let visitorId;
  try {
    visitorId = localStorage.getItem('ytc-rating-visitor-v1');
    if (!/^[a-f0-9-]{36}$/i.test(visitorId || '')) {
      visitorId = crypto.randomUUID();
      localStorage.setItem('ytc-rating-visitor-v1', visitorId);
    }
  } catch (_) {
    visitorId = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
  }
  trigger.addEventListener('click', () => {
    if (trigger.disabled) return;
    selected = 0;
    status.textContent = '';
    choices.forEach(item => { item.classList.remove('is-selected'); item.setAttribute('aria-checked', 'false'); });
    submit.disabled = true;
    dialog.showModal();
  });
  dialog.querySelector('.ytc-rating-close').addEventListener('click', event => { event.preventDefault(); dialog.close(); });
  choices.forEach((button, index) => {
    button.addEventListener('click', () => {
      selected = Number(button.dataset.rating);
      choices.forEach(item => { item.classList.toggle('is-selected', Number(item.dataset.rating) <= selected); item.setAttribute('aria-checked', String(item === button)); });
      dialog.querySelector('.ytc-rating-hint').textContent = `${selected} / 5 sao`;
      submit.disabled = Date.now() < nextAllowedAt;
    });
    button.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      choices[(index + (event.key === 'ArrowRight' ? 1 : 4)) % 5].focus();
    });
  });
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.querySelector('form').addEventListener('submit', async event => {
    event.preventDefault();
    if (!selected || submit.disabled) return;
    submit.disabled = true;
    status.textContent = 'Đang gửi…';
    try {
      const response = await fetch(`${apiBase}/api/ratings`, {
        method: 'POST', mode: 'cors', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ page, rating: selected, visitorId })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 429) setNextReviewCountdown(data.nextReviewAt);
        throw new Error(data.error || `Máy chủ trả về ${response.status}`);
      }
      status.textContent = 'Đã gửi đánh giá. Cảm ơn bạn!';
      render(data.summary);
      setNextReviewCountdown(data.nextReviewAt);
      setTimeout(() => dialog.close(), 900);
    } catch (error) {
      status.textContent = `Chưa gửi được: ${error.message || 'lỗi kết nối'}. Bạn thử lại nhé.`;
      submit.disabled = Date.now() < nextAllowedAt || !selected;
    }
  });
  function render(summary) {
    if (!summary || !Number.isFinite(Number(summary.count))) return;
    const panel = document.getElementById('ytc-rating-summary');
    if (!panel) return;
    panel.hidden = false;
    panel.querySelector('[data-rating-average]').textContent = summary.count ? Number(summary.average).toFixed(1) : '—';
    panel.querySelector('[data-rating-count]').textContent = summary.count ? `${new Intl.NumberFormat('vi-VN').format(summary.count)} đánh giá` : 'Chưa có đánh giá';
    const bars = panel.querySelector('.footer-rating-bars');
    bars.replaceChildren();
    const dist = Array.isArray(summary.distribution) ? summary.distribution : [];
    const max = Math.max(1, ...dist.map(item => Number(item.count) || 0));
    [5, 4, 3, 2, 1].forEach(stars => {
      const count = Number((dist.find(item => Number(item.rating) === stars) || {}).count) || 0;
      const pct = summary.count ? Math.round(count / summary.count * 100) : 0;
      const li = document.createElement('li');
      li.className = 'footer-rating-row';
      li.setAttribute('aria-label', `${stars} sao: ${count} đánh giá, ${pct}%`);
      const label = document.createElement('span'); label.textContent = `${stars} ★`;
      const bar = document.createElement('span'); bar.className = 'footer-rating-bar';
      const fill = document.createElement('i'); fill.style.setProperty('--rating-progress', String(count / max)); bar.append(fill);
      const percent = document.createElement('span'); percent.textContent = `${pct}%`;
      li.append(label, bar, percent); bars.append(li);
    });
    panel.classList.remove('is-visible');
    requestAnimationFrame(() => panel.classList.add('is-visible'));
  }
  function setNextReviewCountdown(nextReviewAt) {
    if (countdownTimer) clearInterval(countdownTimer);
    const nextAt = nextReviewAt ? new Date(nextReviewAt).getTime() : 0;
    nextAllowedAt = Number.isFinite(nextAt) ? nextAt : 0;
    const update = () => {
      const remaining = Math.max(0, nextAt - Date.now());
      trigger.disabled = remaining > 0;
      submit.disabled = remaining > 0 || !selected;
      if (cooldownLabel) {
        cooldownLabel.hidden = remaining <= 0;
        if (remaining > 0) {
          const totalSeconds = Math.ceil(remaining / 1000);
          const hours = Math.floor(totalSeconds / 3600);
          const minutes = Math.floor((totalSeconds % 3600) / 60);
          const seconds = totalSeconds % 60;
          cooldownLabel.textContent = `Bạn đã đánh giá. Có thể đánh giá tiếp sau: ${hours} giờ ${minutes} phút ${seconds} giây`;
        }
      }
      if (remaining <= 0 && countdownTimer) {
        clearInterval(countdownTimer);
        countdownTimer = null;
      }
    };
    update();
    if (nextAt > Date.now()) countdownTimer = setInterval(update, 1000);
  }
  fetch(`${apiBase}/api/ratings?${new URLSearchParams({ page, visitorId })}`, { mode: 'cors', cache: 'no-store' })
    .then(response => { if (!response.ok) throw new Error('unavailable'); return response.json(); })
    .then(data => { render(data.summary); setNextReviewCountdown(data.nextReviewAt); })
    .catch(() => {});
})();
