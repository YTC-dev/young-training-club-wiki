require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const { createClient } = require('redis');
const promClient = require('prom-client');
const GameResult = require('./models/GameResult');
const PlayerProgress = require('./models/PlayerProgress');
const createPageViewModel = require('./models/PageView');
const createAnalyticsSnapshotModel = require('./models/AnalyticsSnapshot');
const createSiteRatingModel = require('./models/SiteRating');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const API_RATE_LIMIT = Number(process.env.API_RATE_LIMIT) > 0 ? Number(process.env.API_RATE_LIMIT) : 120;
const PAGE_VIEWS_FLUSH_INTERVAL_MS = Number(process.env.PAGE_VIEWS_FLUSH_INTERVAL_MS) > 0 ? Number(process.env.PAGE_VIEWS_FLUSH_INTERVAL_MS) : 5000;
const allowedOrigins = (process.env.CORS_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
const pageViewsConnection = mongoose.createConnection();
const PageView = createPageViewModel(pageViewsConnection);
const AnalyticsSnapshot = createAnalyticsSnapshotModel(pageViewsConnection);
const SiteRating = createSiteRatingModel(pageViewsConnection);
const redisClient = process.env.REDIS_URL ? createClient({ url: process.env.REDIS_URL }) : null;
let redisReady = false;
promClient.collectDefaultMetrics({ prefix: 'ytc_' });
const httpRequestsTotal = new promClient.Counter({
  name: 'ytc_http_requests_total',
  help: 'Total number of HTTP requests handled by the API.',
  labelNames: ['method', 'status_code']
});
const httpRequestDuration = new promClient.Histogram({
  name: 'ytc_http_request_duration_seconds',
  help: 'HTTP request duration in seconds.',
  labelNames: ['method', 'status_code'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5]
});
const redisReadyGauge = new promClient.Gauge({
  name: 'ytc_redis_ready',
  help: 'Whether the Redis page-view buffer is connected (1 or 0).'
});
const pageViewFlushesTotal = new promClient.Counter({
  name: 'ytc_pageview_flushes_total',
  help: 'Number of page-view batches flushed from Redis to MongoDB.'
});
redisReadyGauge.set(0);
const REDIS_COUNTER_KEY = 'ytc:pageviews:v1:counters';
const REDIS_DIRTY_KEY = 'ytc:pageviews:v1:dirty';
const REDIS_LAST_VIEWED_KEY = 'ytc:pageviews:v1:last-viewed';

app.disable('x-powered-by');
app.use(helmet());
app.use(cors({ origin(origin, callback) {
  // Allow command-line tools and local file previews without an Origin header.
  if (!origin || allowedOrigins.length === 0 || allowedOrigins.includes(origin)) return callback(null, true);
  return callback(new Error('Origin is not allowed by CORS'));
} }));
app.use(express.json({ limit: '16kb' }));
app.use('/api/', rateLimit({ windowMs: 60 * 1000, limit: API_RATE_LIMIT, standardHeaders: 'draft-7', legacyHeaders: false }));

app.use((req, res, next) => {
  if (req.path === '/metrics') return next();
  const startedAt = process.hrtime.bigint();
  res.on('finish', () => {
    const statusCode = String(res.statusCode);
    const labels = { method: req.method, status_code: statusCode };
    httpRequestsTotal.inc(labels);
    httpRequestDuration.observe(labels, Number(process.hrtime.bigint() - startedAt) / 1e9);
  });
  return next();
});

app.get('/health', (_req, res) => {
  const gameDatabaseEnabled = Boolean(String(process.env.MONGO_URI || '').trim());
  const database = gameDatabaseEnabled
    ? (mongoose.connection.readyState === 1 ? 'connected' : 'disconnected')
    : 'disabled';
  const pageViewsDatabase = pageViewsConnection.readyState === 1 ? 'connected' : 'disconnected';
  const redis = redisReady ? 'connected' : 'disabled-or-disconnected';
  const ok = pageViewsDatabase === 'connected'
    && (!gameDatabaseEnabled || database === 'connected')
    && (!redisClient || redis === 'connected');
  return res.status(ok ? 200 : 503).json({ ok, database, pageViewsDatabase, redis });
});
app.get('/metrics', async (_req, res, next) => {
  try {
    res.set('Content-Type', promClient.register.contentType);
    return res.end(await promClient.register.metrics());
  } catch (error) { return next(error); }
});

function normalizePage(value) {
  const page = String(value || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!page || page.length > 240 || page.includes('..') || !/^[A-Za-z0-9._~%/?=&-]+$/.test(page)) return null;
  return page;
}

async function getPendingCounters() {
  if (!redisReady) return new Map();
  const counters = await redisClient.hGetAll(REDIS_COUNTER_KEY);
  return new Map(Object.entries(counters).map(([page, hits]) => [page, Number(hits) || 0]));
}

async function incrementPageView(page) {
  if (!redisReady) {
    const view = await PageView.findOneAndUpdate(
      { page },
      { $inc: { hits: 1 }, $set: { lastViewedAt: new Date() }, $setOnInsert: { page } },
      { upsert: true, new: true, setDefaultsOnInsert: true, lean: true }
    );
    return { total: view.hits, buffered: false };
  }

  try {
    await redisClient.multi()
      .hIncrBy(REDIS_COUNTER_KEY, page, 1)
      .sAdd(REDIS_DIRTY_KEY, page)
      .hSet(REDIS_LAST_VIEWED_KEY, page, String(Date.now()))
      .exec();
  } catch (error) {
    redisReady = false;
    console.error('Redis page views write lỗi; fallback MongoDB:', error.message);
    const view = await PageView.findOneAndUpdate(
      { page },
      { $inc: { hits: 1 }, $set: { lastViewedAt: new Date() }, $setOnInsert: { page } },
      { upsert: true, new: true, setDefaultsOnInsert: true, lean: true }
    );
    return { total: view.hits, buffered: false };
  }

  try {
    const [persisted, pending] = await Promise.all([
      PageView.findOne({ page }, { _id: 0, hits: 1 }).lean(),
      redisClient.hGet(REDIS_COUNTER_KEY, page)
    ]);
    return { total: (persisted ? Number(persisted.hits) : 0) + (Number(pending) || 0), buffered: true };
  } catch (error) {
    console.error('Redis page views read lỗi sau khi đã buffer hit:', error.message);
    return { total: null, buffered: true };
  }
}

const TAKE_COUNTER_SCRIPT = `
  local value = redis.call('HGET', KEYS[1], ARGV[1]) or '0'
  local lastViewed = redis.call('HGET', KEYS[3], ARGV[1]) or ''
  redis.call('HDEL', KEYS[1], ARGV[1])
  redis.call('HDEL', KEYS[3], ARGV[1])
  redis.call('SREM', KEYS[2], ARGV[1])
  return { value, lastViewed }
`;

async function flushPageViewCounters() {
  if (!redisReady) return;
  const pages = await redisClient.sMembers(REDIS_DIRTY_KEY);
  for (const page of pages) {
    const result = await redisClient.eval(TAKE_COUNTER_SCRIPT, {
      keys: [REDIS_COUNTER_KEY, REDIS_DIRTY_KEY, REDIS_LAST_VIEWED_KEY],
      arguments: [page]
    });
    const delta = Number(result && result[0]) || 0;
    if (!delta) continue;
    try {
      await PageView.findOneAndUpdate(
        { page },
        { $inc: { hits: delta }, $set: { lastViewedAt: result[1] ? new Date(Number(result[1])) : new Date() }, $setOnInsert: { page } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
    } catch (error) {
      await redisClient.multi()
        .hIncrBy(REDIS_COUNTER_KEY, page, delta)
        .sAdd(REDIS_DIRTY_KEY, page)
        .hSet(REDIS_LAST_VIEWED_KEY, page, result[1] || String(Date.now()))
        .exec();
      throw error;
    }
    pageViewFlushesTotal.inc();
  }
}

// Page views use a separate Atlas database/connection from quiz data.
app.post('/api/page-views', async (req, res, next) => {
  try {
    const page = normalizePage(req.body && req.body.page);
    if (!page) return res.status(400).json({ error: 'page không hợp lệ.' });
    const result = await incrementPageView(page);
    return res.status(201).json({ ok: true, page, total_hits: result.total, buffered: result.buffered });
  } catch (error) { return next(error); }
});

app.get('/api/page-views', async (req, res, next) => {
  try {
    if (req.query.all === '1') {
      const [summary] = await PageView.aggregate([{ $group: { _id: null, total_hits: { $sum: '$hits' } } }]);
      const pending = await getPendingCounters();
      const pendingTotal = Array.from(pending.values()).reduce((total, value) => total + value, 0);
      return res.json({ total_hits: (summary ? summary.total_hits : 0) + pendingTotal, buffered: redisReady });
    }
    if (req.query.top) {
      const limit = Math.min(Math.max(parseInt(req.query.top, 10) || 50, 1), 200);
      const views = await PageView.find({}, { _id: 0, page: 1, hits: 1, lastViewedAt: 1 })
        .sort({ hits: -1, lastViewedAt: -1, page: 1 })
        .limit(Math.max(limit, redisReady ? limit * 2 : limit))
        .lean();
      const pending = await getPendingCounters();
      const pendingTimes = redisReady ? await redisClient.hGetAll(REDIS_LAST_VIEWED_KEY) : {};
      const merged = new Map(views.map(view => [view.page, { ...view, hits: Number(view.hits) || 0 }]));
      for (const [page, delta] of pending) {
        const existing = merged.get(page) || { page, hits: 0, lastViewedAt: null };
        merged.set(page, { ...existing, hits: existing.hits + delta, lastViewedAt: pendingTimes[page] ? new Date(Number(pendingTimes[page])) : existing.lastViewedAt });
      }
      return res.json({ views: Array.from(merged.values()).sort((a, b) => b.hits - a.hits || String(a.page).localeCompare(String(b.page))).slice(0, limit), buffered: redisReady });
    }
    const page = normalizePage(req.query.page);
    if (!page) return res.status(400).json({ error: 'page không hợp lệ.' });
    const view = await PageView.findOne({ page }, { _id: 0, page: 1, hits: 1, lastViewedAt: 1 }).lean();
    const pending = redisReady ? Number(await redisClient.hGet(REDIS_COUNTER_KEY, page)) || 0 : 0;
    const pendingLastViewed = redisReady ? await redisClient.hGet(REDIS_LAST_VIEWED_KEY, page) : null;
    return res.json({ page, total_hits: (view ? view.hits : 0) + pending, lastViewedAt: pendingLastViewed ? new Date(Number(pendingLastViewed)) : (view ? view.lastViewedAt : null), buffered: redisReady });
  } catch (error) { return next(error); }
});

// Site ratings use their own collection in the shared page-views database.
function normalizeRatingPage(value) {
  const page = String(value || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!page || page.length > 240 || page.includes('..') || !/^[A-Za-z0-9._~%/?=&-]+$/.test(page)) return null;
  return page;
}
async function getRatingSummary(page) {
  const rows = await SiteRating.aggregate([{ $match: { page } }, { $group: { _id: '$rating', count: { $sum: 1 } } }]);
  const distribution = [1, 2, 3, 4, 5].map(rating => ({ rating, count: (rows.find(row => row._id === rating) || {}).count || 0 }));
  const count = distribution.reduce((sum, item) => sum + item.count, 0);
  const weighted = distribution.reduce((sum, item) => sum + item.rating * item.count, 0);
  return { average: count ? Math.round(weighted / count * 100) / 100 : 0, count, distribution };
}
const RATING_COOLDOWN_MS = 24 * 60 * 60 * 1000;
async function getNextRatingAt(page, visitorId) {
  if (!visitorId) return null;
  const latest = await SiteRating.findOne({ page, visitorId }, { createdAt: 1, updatedAt: 1, _id: 0 }).sort({ updatedAt: -1, createdAt: -1 }).lean();
  if (!latest) return null;
  const lastActivityAt = Math.max(new Date(latest.createdAt).getTime(), new Date(latest.updatedAt || latest.createdAt).getTime());
  const nextAt = new Date(lastActivityAt + RATING_COOLDOWN_MS);
  return nextAt.getTime() > Date.now() ? nextAt : null;
}
app.get('/api/ratings', async (req, res, next) => {
  try {
    const page = normalizeRatingPage(req.query.page);
    if (!page) return res.status(400).json({ error: 'page không hợp lệ.' });
    const visitorId = String(req.query.visitorId || '').trim();
    if (visitorId && !/^[A-Za-z0-9-]{16,64}$/.test(visitorId)) return res.status(400).json({ error: 'visitorId không hợp lệ.' });
    const requestedLimit = Number.parseInt(req.query.limit, 10);
    const limit = Number.isInteger(requestedLimit) ? Math.min(100, Math.max(1, requestedLimit)) : 100;
    const [summary, reviews, nextReviewAt] = await Promise.all([
      getRatingSummary(page),
      SiteRating.find({ page }, { rating: 1, comment: 1, createdAt: 1, _id: 0 })
        .sort({ createdAt: -1, _id: -1 }).limit(limit).lean(),
      getNextRatingAt(page, visitorId)
    ]);
    return res.json({ page, summary, reviews, nextReviewAt });
  } catch (error) { return next(error); }
});
app.post('/api/ratings', async (req, res, next) => {
  try {
    const body = req.body || {};
    const page = normalizeRatingPage(body.page);
    const rating = Number(body.rating);
    const visitorId = String(body.visitorId || '').trim();
    if (!page) return res.status(400).json({ error: 'page không hợp lệ.' });
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return res.status(400).json({ error: 'rating phải là số nguyên từ 1 đến 5.' });
    if (!/^[A-Za-z0-9-]{16,64}$/.test(visitorId)) return res.status(400).json({ error: 'visitorId không hợp lệ.' });
    const comment = String(body.comment || '').trim();
    if (comment.length > 1000) return res.status(400).json({ error: 'comment không được vượt quá 1000 ký tự.' });
    const nextReviewAt = await getNextRatingAt(page, visitorId);
    if (nextReviewAt) {
      const retryAfterSeconds = Math.ceil((nextReviewAt.getTime() - Date.now()) / 1000);
      return res.status(429).json({ error: 'Bạn có thể gửi đánh giá tiếp theo sau khi hết 24 giờ.', nextReviewAt, retryAfterSeconds });
    }
    await SiteRating.create({ page, visitorId, rating, comment, createdAt: new Date(), updatedAt: new Date() });
    const [summary, reviews, nextAt] = await Promise.all([
      getRatingSummary(page),
      SiteRating.find({ page }, { rating: 1, comment: 1, createdAt: 1, _id: 0 })
        .sort({ createdAt: -1, _id: -1 }).limit(100).lean(),
      getNextRatingAt(page, visitorId)
    ]);
    return res.status(201).json({ ok: true, page, summary, reviews, nextReviewAt: nextAt });
  } catch (error) {
    if (error && error.code === 11000) return res.status(409).json({ error: 'Đánh giá đang được cập nhật. Vui lòng thử lại.' });
    return next(error);
  }
});

// GoatCounter analytics are stored separately from page_views in the same page-views database.
app.get('/api/analytics/top-events', async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 5, 1), 20);
    const snapshot = await AnalyticsSnapshot.findOne({ source: 'goatcounter' }).sort({ updatedAt: -1 }).lean();
    return res.json({
      source: 'mongodb',
      updatedAt: snapshot ? snapshot.updatedAt : null,
      period: snapshot ? { from: snapshot.periodFrom, to: snapshot.periodTo } : null,
      metrics: snapshot ? snapshot.metrics : { pageviews: 0, visitors: 0 },
      events: snapshot ? snapshot.events.slice(0, limit) : []
    });
  } catch (error) { return next(error); }
});

app.post('/api/analytics/snapshot', async (req, res, next) => {
  try {
    const expectedToken = String(process.env.ANALYTICS_INGEST_TOKEN || '').trim();
    const suppliedToken = String(req.get('x-analytics-ingest-token') || '').trim();
    if (!expectedToken || suppliedToken !== expectedToken) return res.status(401).json({ error: 'Unauthorized.' });

    const body = req.body || {};
    const period = body.period || {};
    const from = typeof period.from === 'string' ? period.from.slice(0, 10) : '';
    const to = typeof period.to === 'string' ? period.to.slice(0, 10) : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
      return res.status(400).json({ error: 'period.from and period.to must be YYYY-MM-DD.' });
    }
    if (body.source !== 'goatcounter') return res.status(400).json({ error: 'source must be goatcounter.' });

    const events = (Array.isArray(body.clickRankings?.events) ? body.clickRankings.events : [])
      .filter(item => item && typeof item === 'object')
      .map(item => ({
        id: String(item.id || '').slice(0, 160),
        name: String(item.name || item.id || 'Unnamed event').slice(0, 240),
        meta: String(item.meta || '').slice(0, 120),
        clicks: Math.max(0, Number(item.clicks) || 0),
        views: Math.max(0, Number(item.clicks) || 0),
        url: String(item.url || `news.html#global-search-activity-${item.id || ''}`).slice(0, 320),
        eventPath: String(item.eventPath || '').slice(0, 240)
      }))
      .filter(item => item.id)
      .sort((a, b) => b.clicks - a.clicks || a.id.localeCompare(b.id))
      .slice(0, 100);
    const metrics = body.metrics || {};
    const updatedAt = body.updatedAt && !Number.isNaN(Date.parse(body.updatedAt)) ? new Date(body.updatedAt) : new Date();
    const saved = await AnalyticsSnapshot.findOneAndUpdate(
      { source: body.source, periodFrom: from, periodTo: to },
      {
        $set: {
          updatedAt,
          events,
          metrics: {
            pageviews: Math.max(0, Number(metrics.pageviews) || 0),
            visitors: Math.max(0, Number(metrics.visitorsYesterday ?? metrics.visitors) || 0)
          }
        },
        $setOnInsert: { source: body.source, periodFrom: from, periodTo: to }
      },
      { upsert: true, new: true, setDefaultsOnInsert: true, lean: true }
    );
    return res.status(201).json({ ok: true, id: saved._id, period: { from, to }, events: events.length });
  } catch (error) { return next(error); }
});

// Store only explicitly allowed fields; never accept MongoDB operators or arbitrary documents.
app.post('/api/results', async (req, res, next) => {
  try {
    const b = req.body || {};
    const recordId = typeof b.recordId === 'string' ? b.recordId.trim().slice(0, 120) : '';
    if (recordId.length < 8) return res.status(400).json({ error: 'recordId không hợp lệ.' });
    const playerId = typeof b.playerId === 'string' ? b.playerId.trim().slice(0, 40) : '';
    const playerName = typeof b.playerName === 'string' ? b.playerName.trim().replace(/\s+/g, ' ').slice(0, 60) : '';
    if (!/^[A-Za-z0-9_-]{3,40}$/.test(playerId)) return res.status(400).json({ error: 'playerId không hợp lệ.' });
    if (playerName.length < 2) return res.status(400).json({ error: 'playerName cần ít nhất 2 ký tự.' });
    for (const key of ['score', 'step', 'correct', 'total']) {
      if (!Number.isInteger(b[key]) || b[key] < 0 || b[key] > 1000000) return res.status(400).json({ error: `${key} không hợp lệ.` });
    }
    if (!['classic', 'expert', 'vs'].includes(b.mode)) return res.status(400).json({ error: 'mode phải là classic, expert hoặc vs.' });
    const maxStep = b.mode === 'expert' ? 70 : 50;
    if (b.step > maxStep || b.correct > b.total || b.total > 500) return res.status(400).json({ error: 'Số liệu kết quả không hợp lệ.' });

    const record = {
      recordId,
      playerId, playerName, score: b.score, step: b.step, correct: b.correct, total: b.total,
      mode: b.mode, reachedFinish: Boolean(b.reachedFinish),
      playedAt: b.playedAt && !Number.isNaN(Date.parse(b.playedAt)) ? new Date(b.playedAt) : new Date(),
      botScore: Number.isInteger(b.botScore) ? b.botScore : undefined,
      botCorrect: Number.isInteger(b.botCorrect) ? b.botCorrect : undefined,
      stealCorrect: Number.isInteger(b.stealCorrect) ? b.stealCorrect : undefined,
      stealOpportunities: Number.isInteger(b.stealOpportunities) ? b.stealOpportunities : undefined,
      botStealCorrect: Number.isInteger(b.botStealCorrect) ? b.botStealCorrect : undefined,
      botStealOpportunities: Number.isInteger(b.botStealOpportunities) ? b.botStealOpportunities : undefined,
      companions: Array.isArray(b.companions) ? b.companions.filter(x => typeof x === 'string').slice(0, 10).map(x => x.slice(0, 40)) : [],
      botCompanion: typeof b.botCompanion === 'string' ? b.botCompanion.slice(0, 40) : undefined,
      botCompanions: Array.isArray(b.botCompanions) ? b.botCompanions.filter(x => typeof x === 'string').slice(0, 10).map(x => x.slice(0, 40)) : []
    };
    const saved = await GameResult.findOneAndUpdate(
      { recordId: record.recordId },
      { $setOnInsert: record },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    return res.status(201).json({ ok: true, result: saved });
  } catch (error) { return next(error); }
});

app.get('/api/results', async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100);
    const view = String(req.query.view || '').trim();
    if (['leaderboard', 'regular-leaderboard', 'expert-leaderboard', 'all-leaderboard'].includes(view)) {
      let match = {};
      if (view === 'expert-leaderboard' || req.query.mode === 'expert') {
        match = { mode: 'expert' };
      } else if (view === 'all-leaderboard' || req.query.mode === 'all') {
        match = {};
      } else {
        // 'regular-leaderboard' hoặc 'leaderboard' mặc định chỉ gồm chế độ classic và vs
        match = { mode: { $in: ['classic', 'vs'] } };
      }
      const leaderboard = await GameResult.aggregate([
        { $match: match },
        { $sort: { playedAt: -1, _id: 1 } },
        { $group: {
          _id: '$playerId',
          playerName: { $first: '$playerName' },
          maxScore: { $max: '$score' },
          totalGamesPlayed: { $sum: 1 }
        } },
        { $sort: { maxScore: -1, playerName: 1, _id: 1 } },
        { $limit: limit },
        { $project: { _id: 0, playerId: '$_id', playerName: 1, maxScore: 1, totalGamesPlayed: 1 } }
      ]);
      return res.json({ leaderboard });
    }
    const results = await GameResult.find().sort({ score: -1, playedAt: -1 }).limit(limit).lean();
    return res.json({ results });
  } catch (error) { return next(error); }
});

app.get('/api/results/player/:playerId', async (req, res, next) => {
  try {
    const playerId = String(req.params.playerId || '').trim();
    if (!/^[A-Za-z0-9_-]{3,40}$/.test(playerId)) return res.status(400).json({ error: 'playerId không hợp lệ.' });
    const results = await GameResult.find({ playerId }).sort({ playedAt: -1 }).limit(100).lean();
    return res.json({ results });
  } catch (error) { return next(error); }
});

function validPlayerId(value) { return /^[A-Za-z0-9_-]{3,40}$/.test(String(value || '').trim()); }

// EXP progress is stored as a replaceable snapshot. The browser remains local-first;
// this endpoint makes the same progress available across devices and for the leaderboard.
app.post('/api/exp/progress', async (req, res, next) => {
  try {
    const b = req.body || {};
    const playerId = typeof b.playerId === 'string' ? b.playerId.trim().slice(0, 40) : '';
    const playerName = typeof b.playerName === 'string' ? b.playerName.trim().replace(/\s+/g, ' ').slice(0, 60) : '';
    if (!validPlayerId(playerId) || playerName.length < 2) return res.status(400).json({ error: 'Thông tin tài khoản không hợp lệ.' });
    const exp = Number.isInteger(b.exp) && b.exp >= 0 ? b.exp : 0;
    const totalExp = Number.isInteger(b.totalExp) && b.totalExp >= exp ? b.totalExp : exp;

    const existing = await PlayerProgress.findOne({ playerId }).lean();
    if (existing && Number(existing.totalExp || 0) > totalExp) {
      return res.status(200).json({ ok: true, progress: existing });
    }

    const progress = { playerId, playerName, exp, totalExp, stats: b.stats && typeof b.stats === 'object' ? b.stats : {}, achievements: b.achievements && typeof b.achievements === 'object' ? b.achievements : {}, hiddenAchievements: Array.isArray(b.hiddenAchievements) ? b.hiddenAchievements.slice(0, 20) : [], daily: b.daily && typeof b.daily === 'object' ? b.daily : {}, updatedAt: new Date() };
    const saved = await PlayerProgress.findOneAndUpdate({ playerId }, { $set: progress }, { upsert: true, new: true, setDefaultsOnInsert: true }).lean();
    return res.status(201).json({ ok: true, progress: saved });
  } catch (error) { return next(error); }
});

app.get('/api/exp/progress/:playerId', async (req, res, next) => {
  try {
    const playerId = String(req.params.playerId || '').trim();
    if (!validPlayerId(playerId)) return res.status(400).json({ error: 'playerId không hợp lệ.' });
    const progress = await PlayerProgress.findOne({ playerId }).lean();
    return res.json({ progress: progress || null });
  } catch (error) { return next(error); }
});

app.get('/api/exp', async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
    if (req.query.view !== 'leaderboard') return res.json({ progress: await PlayerProgress.find().sort({ exp: -1 }).limit(limit).lean() });
    const leaderboard = await PlayerProgress.find({}, { _id: 0, playerId: 1, playerName: 1, exp: 1, totalExp: 1 }).sort({ exp: -1, playerName: 1 }).limit(limit).lean();
    return res.json({ leaderboard: leaderboard.map(x => ({ ...x, level: levelForExp(x.exp) })) });
  } catch (error) { return next(error); }
});

function levelForExp(exp) {
  let level = 0, threshold = 0;
  while (Number(exp) >= threshold + 100 + level * 50) { threshold += 100 + level * 50; level++; }
  return level;
}

app.use((err, _req, res, _next) => {
  console.error(err.message);
  if (err.message === 'Origin is not allowed by CORS') return res.status(403).json({ error: 'Origin không được phép.' });
  return res.status(500).json({ error: 'Lỗi máy chủ.' });
});

async function start() {
  if (!process.env.PAGE_VIEWS_MONGO_URI) throw new Error('Thiếu PAGE_VIEWS_MONGO_URI trong file .env (database page views riêng)');
  try {
    const gameMongoUri = String(process.env.MONGO_URI || '').trim();
    if (gameMongoUri) {
      await mongoose.connect(gameMongoUri, { serverSelectionTimeoutMS: 10000 });
    } else {
      console.warn('MONGO_URI chưa cấu hình; database minigame bị tắt, service chỉ phục vụ thống kê.');
    }
    await pageViewsConnection.openUri(process.env.PAGE_VIEWS_MONGO_URI, { serverSelectionTimeoutMS: 10000 });
    await PageView.createIndexes();
    await AnalyticsSnapshot.createIndexes();
    // Remove the old one-review-per-visitor constraint; keep existing documents intact.
    try { await SiteRating.collection.dropIndex('site_ratings_page_visitor_unique'); }
    catch (error) { if (error.code !== 27 && error.codeName !== 'IndexNotFound') throw error; }
    await SiteRating.createIndexes();
    if (redisClient) {
      redisClient.on('ready', () => { redisReady = true; redisReadyGauge.set(1); console.log('Đã kết nối Redis page views'); });
      redisClient.on('end', () => { redisReady = false; redisReadyGauge.set(0); console.warn('Redis page views đã ngắt kết nối; fallback MongoDB trực tiếp'); });
      redisClient.on('error', error => { redisReady = false; redisReadyGauge.set(0); console.error('Redis page views:', error.message); });
      try {
        await redisClient.connect();
      } catch (error) {
        redisReady = false;
        redisReadyGauge.set(0);
        console.warn('Không kết nối được Redis; page views fallback MongoDB trực tiếp:', error.message);
      }
    }
    if (redisClient) {
      const flushTimer = setInterval(() => flushPageViewCounters().catch(error => console.error('Flush page views thất bại:', error.message)), PAGE_VIEWS_FLUSH_INTERVAL_MS);
      flushTimer.unref();
    }
    console.log(`Đã kết nối MongoDB thống kê; database minigame: ${gameMongoUri ? 'bật' : 'tắt'}; page views cache: ${redisReady ? 'Redis' : 'MongoDB trực tiếp'}`);
    app.listen(PORT, '0.0.0.0', () => console.log(`YTC Quiz API chạy tại http://0.0.0.0:${PORT}`));
  } catch (error) {
    if (error.message && error.message.toLowerCase().includes('bad auth')) {
      console.error('\n❌ Lỗi xác thực MongoDB Atlas (bad auth: authentication failed)');
      console.error('👉 Nguyên nhân: Username hoặc Password trong MONGO_URI (.env) không trùng khớp với Database User trên Atlas.');
      console.error('👉 Cách khắc phục: Vào Atlas -> Database Access -> Chọn user (hoặc Add User mới) -> Đặt lại Password -> Cập nhật URI vào .env.\n');
    }
    throw error;
  }
}
if (require.main === module) {
  start().catch(error => { console.error('Không khởi động được API:', error.message); process.exit(1); });
}

module.exports = { app, start };
