/*
 * GoatCounter click tracking example for YTC static HTML pages.
 *
 * 1) Add the official GoatCounter tracker once in <head> (replace the site):
 *    <script data-goatcounter="https://YOUR-SITE.goatcounter.com/count"
 *      async src="//gc.zgo.at/count.js"></script>
 *
 * 2) Add data attributes to every article/MV link button:
 *    <a href="https://example.com/article"
 *       class="event-card__link"
 *       data-ytc-goatcounter-click
 *       data-ytc-content-type="article"
 *       data-ytc-content-id="nexus-2026"
 *       data-ytc-content-title="The Nexus 2026">
 *      Xem bài viết
 *    </a>
 *
 *    For an MV, use data-ytc-content-type="mv".
 *
 * 3) Include this file before </body> on every page containing those links:
 *    <script src="Asset/goatcounter-click-tracking.example.js" defer></script>
 *
 * Events are stored as GoatCounter paths, for example:
 *   event/article/nexus-2026
 *   event/mv/one-take-2026
 *
 * The event path is what fetch_goatcounter_analytics.py can aggregate from
 * /api/v0/stats/hits. Do not put the GoatCounter API token in browser code.
 */
(function installYtcGoatCounterClickTracking() {
  'use strict';

  // Asset/script.js installs the shared listener on normal YTC pages.
  // Keep this example file compatible without double-counting clicks.
  if (window.__YTC_GOATCOUNTER_CLICK_TRACKING_INSTALLED__) return;
  window.__YTC_GOATCOUNTER_CLICK_TRACKING_INSTALLED__ = true;

  function normaliseSegment(value) {
    return String(value || '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80);
  }

  function eventPath(link) {
    var card = link.closest('[id^="global-search-activity-"]');
    var type = normaliseSegment(link.dataset.ytcContentType) || 'article';
    var id = normaliseSegment(link.dataset.ytcContentId);
    if (card) {
      id = normaliseSegment(card.id.replace(/^global-search-activity-/, ''));
      type = link.classList.contains('event-card__link--media') ? 'mv' : 'article';
    }
    if (!id) {
      id = normaliseSegment(link.getAttribute('href')) || 'unknown';
    }
    // GoatCounter event names must not start with '/'.
    return 'event/' + type + '/' + id;
  }

  function eventTitle(link) {
    var cardTitle = link.closest('[id^="global-search-activity-"]')?.querySelector('.event-card__title');
    return (cardTitle ? cardTitle.textContent : link.dataset.ytcContentTitle || link.textContent).trim();
  }

  function sendGoatCounterEvent(link) {
    var counter = window.goatcounter;
    if (!counter || typeof counter.count !== 'function') {
      // Tracking must never block navigation when the tracker is unavailable.
      return;
    }

    var path = eventPath(link);
    var title = eventTitle(link);

    counter.count({
      path: path,
      title: title || path,
      event: true,
      // Count every click instead of deduplicating repeated clicks in one session.
      no_session: true,
      callback: function noop() {}
    });
  }

  document.addEventListener('click', function onDocumentClick(event) {
    var link = event.target.closest('[data-ytc-goatcounter-click]');
    if (!link) return;

    // Send asynchronously; do not preventDefault, so external article/MV links
    // continue opening normally, including links with target="_blank".
    sendGoatCounterEvent(link);
  }, { passive: true });
})();
