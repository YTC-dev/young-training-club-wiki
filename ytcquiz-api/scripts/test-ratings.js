'use strict';

const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const createSiteRatingModel = require('../models/SiteRating');

const apiBase = String(process.env.RATING_TEST_BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const mongoUri = process.env.PAGE_VIEWS_MONGO_URI;
const page = `rating-test-${Date.now()}.html`;
const visitorId = require('node:crypto').randomUUID();
const connection = mongoose.createConnection();
const SiteRating = createSiteRatingModel(connection);

async function requestRating(rating) {
  const response = await fetch(`${apiBase}/api/ratings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ page, visitorId, rating })
  });
  const body = await response.json().catch(() => ({}));
  assert.ok(response.ok, `POST /api/ratings failed (${response.status}): ${body.error || 'no error detail'}`);
  return { status: response.status, body };
}

async function verifyApiSummary(expectedRating) {
  const response = await fetch(`${apiBase}/api/ratings?page=${encodeURIComponent(page)}`, { cache: 'no-store' });
  assert.equal(response.status, 200, `GET /api/ratings returned ${response.status}`);
  const data = await response.json();
  const { summary } = data;
  assert.equal(summary.count, expectedRating.length, 'API summary should count every test rating');
  const average = expectedRating.reduce((sum, rating) => sum + rating, 0) / expectedRating.length;
  assert.equal(summary.average, Math.round(average * 100) / 100, 'API average should match saved ratings');
  assert.equal(data.reviews.length, expectedRating.length, 'API should return each saved review');
}

async function main() {
  if (!mongoUri) throw new Error('Missing PAGE_VIEWS_MONGO_URI. Set it in ytcquiz-api/.env; this test verifies the MongoDB record directly.');
  await connection.openUri(mongoUri, { serverSelectionTimeoutMS: 10000 });
  console.log(`Testing ratings API at ${apiBase}`);
  try {
    const first = await requestRating(5);
    assert.equal(first.status, 201, 'First rating should create a document (201)');
    await requestRating(5);
    await requestRating(5);
    await requestRating(4);
    assert.equal(await SiteRating.countDocuments({ page, visitorId }), 4, 'Repeated submissions should create four documents');
    assert.deepEqual((await SiteRating.find({ page, visitorId }).distinct('rating')).sort((a, b) => a - b), [4, 5]);
    await verifyApiSummary([5, 5, 5, 4]);
    console.log('PASS: repeated create, review list, summary, and MongoDB persistence verified.');
  } finally {
    await SiteRating.deleteMany({ page, visitorId });
    await connection.close();
    console.log('Test document cleaned up.');
  }
}

main().catch(error => {
  console.error(`FAIL: ${error.message}`);
  connection.close().catch(() => {});
  process.exitCode = 1;
});
