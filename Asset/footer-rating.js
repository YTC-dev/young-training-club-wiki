(() => {
  const dialog = document.getElementById('ytc-rating-dialog');
  const trigger = document.querySelector('.footer-rating-trigger');
  if (!dialog || !trigger) return;
  const apiBase = String(window.YTC_PAGE_VIEWS_API_BASE_URL || window.YTC_QUIZ_API_BASE_URL || (location.hostname === 'localhost' || location.hostname === '127.0.0.1' ? 'http://localhost:3000' : 'https://young-training-club-wiki-1.onrender.com')).replace(/\/+$/, '');
  const choices = [...dialog.querySelectorAll('[data-rating]')];
  const submit = dialog.querySelector('.ytc-rating-submit');
  const status = dialog.querySelector('.ytc-rating-status');
  let selected = 0;
  // Footer rating evaluates YTC as a whole, so every route shares one site-wide rating bucket.
  const page = 'index.html';
  let visitorId;
  try { visitorId = localStorage.getItem('ytc-rating-visitor-v1'); if (!/^[a-f0-9-]{36}$/i.test(visitorId || '')) { visitorId = crypto.randomUUID(); localStorage.setItem('ytc-rating-visitor-v1', visitorId); } }
  catch (_) { visitorId = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`; }
  trigger.addEventListener('click', () => { selected = 0; status.textContent = ''; choices.forEach(item => { item.classList.remove('is-selected'); item.setAttribute('aria-checked', 'false'); }); submit.disabled = true; dialog.showModal(); });
  dialog.querySelector('.ytc-rating-close').addEventListener('click', event => { event.preventDefault(); dialog.close(); });
  choices.forEach((button, index) => {
    button.addEventListener('click', () => { selected = Number(button.dataset.rating); choices.forEach(item => { item.classList.toggle('is-selected', Number(item.dataset.rating) <= selected); item.setAttribute('aria-checked', String(item === button)); }); dialog.querySelector('.ytc-rating-hint').textContent = `${selected} / 5 sao`; submit.disabled = false; });
    button.addEventListener('keydown', event => { if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return; event.preventDefault(); choices[(index + (event.key === 'ArrowRight' ? 1 : 4)) % 5].focus(); });
  });
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.querySelector('form').addEventListener('submit', async event => {
    event.preventDefault(); if (!selected || submit.disabled) return; submit.disabled = true; status.textContent = 'Đang gửi…';
    try {
      const response = await fetch(`${apiBase}/api/ratings`, { method: 'POST', mode: 'cors', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ page, rating: selected, visitorId }) });
      const data = await response.json().catch(() => ({})); if (!response.ok) throw new Error(data.error || `Máy chủ trả về ${response.status}`);
      status.textContent = data.updated ? 'Đã cập nhật đánh giá của bạn. Cảm ơn bạn!' : 'Đã gửi đánh giá. Cảm ơn bạn!'; render(data.summary); setTimeout(() => dialog.close(), 900);
    } catch (error) { status.textContent = `Chưa gửi được: ${error.message || 'lỗi kết nối'}. Bạn thử lại nhé.`; submit.disabled = false; }
  });
  function render(data) {
    if (!data || !Number.isFinite(Number(data.count))) return;
    const panel = document.getElementById('ytc-rating-summary'); panel.hidden = false;
    panel.querySelector('[data-rating-average]').textContent = data.count ? Number(data.average).toFixed(1) : '—';
    panel.querySelector('[data-rating-count]').textContent = data.count ? `${new Intl.NumberFormat('vi-VN').format(data.count)} đánh giá` : 'Chưa có đánh giá';
    const bars = panel.querySelector('.footer-rating-bars'); bars.replaceChildren(); const dist = Array.isArray(data.distribution) ? data.distribution : []; const max = Math.max(1, ...dist.map(item => Number(item.count) || 0));
    [5,4,3,2,1].forEach(stars => { const count = Number((dist.find(item => Number(item.rating) === stars) || {}).count) || 0; const pct = data.count ? Math.round(count / data.count * 100) : 0; const li = document.createElement('li'); li.className = 'footer-rating-row'; li.setAttribute('aria-label', `${stars} sao: ${count} đánh giá, ${pct}%`); const label = document.createElement('span'); label.textContent = `${stars} ★`; const bar = document.createElement('span'); bar.className = 'footer-rating-bar'; const fill = document.createElement('i'); fill.style.setProperty('--rating-progress', String(count / max)); bar.append(fill); const percent = document.createElement('span'); percent.textContent = `${pct}%`; li.append(label, bar, percent); bars.append(li); });
    panel.classList.remove('is-visible'); requestAnimationFrame(() => panel.classList.add('is-visible'));
  }
  fetch(`${apiBase}/api/ratings?${new URLSearchParams({ page })}`, { mode: 'cors', cache: 'no-store' }).then(response => { if (!response.ok) throw new Error('unavailable'); return response.json(); }).then(data => render(data.summary)).catch(() => {});
})();
