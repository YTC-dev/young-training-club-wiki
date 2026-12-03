(() => {
  const counter = document.querySelector('[data-profile-view-counter]');
  if (!counter) return;

  const number = counter.querySelector('[data-profile-view-count]');
  if (!number) return;

  const format = value => new Intl.NumberFormat('vi-VN').format(value);
  const apiBase = String(window.YTC_PAGE_VIEWS_API_BASE_URL || window.YTC_QUIZ_API_BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const configuredEndpoint = counter.dataset.hitsEndpoint || '';
  const endpoint = configuredEndpoint.startsWith('http') && !configuredEndpoint.includes('hitscounter.dev')
    ? configuredEndpoint
    : `${apiBase}/api/page-views`;

  let page = counter.dataset.pageSlug || window.location.pathname || '/';
  try {
    const url = new URL(page, window.location.origin);
    page = url.pathname;
  } catch (_) {}
  page = page.replace(/^\/+/, '').replace(/^young-training-club-wiki\//, '');
  if (!page) page = 'index.html';

  number.textContent = '…';
  fetch(endpoint, {
    method: 'POST',
    mode: 'cors',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ page })
  })
    .then(response => {
      if (!response.ok) throw new Error(`Page view API returned ${response.status}`);
      return response.json();
    })
    .then(data => {
      const total = Number(data.total_hits);
      if (!Number.isFinite(total) || total < 0) throw new Error('Invalid page view count');
      number.textContent = format(total);
      counter.classList.remove('is-unavailable');
    })
    .catch(() => {
      number.textContent = '—';
      counter.classList.add('is-unavailable');
    });
})();
