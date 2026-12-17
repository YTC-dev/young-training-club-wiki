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
  return { status: response.status, body };
}

async function verifyApiSummary(expectedRatings) {
  const params = new URLSearchParams({ page, visitorId });
  const response = await fetch(`${apiBase}/api/ratings?${params}`, { cache: 'no-store' });
  assert.equal(response.status, 200, `GET /api/ratings returned ${response.status}`);
  const data = await response.json();
  const { summary } = data;
  assert.equal(summary.count, expectedRatings.length, 'API summary should count every saved rating');
  const average = expectedRatings.reduce((sum, rating) => sum + rating, 0) / expectedRatings.length;
  assert.equal(summary.average, Math.round(average * 100) / 100, 'API average should match saved ratings');
  assert.equal(data.reviews.length, expectedRatings.length, 'API should return each saved review');
  assert.ok(data.nextReviewAt, 'API should return the cooldown end time for this visitor');
}

async function main() {
  if (!mongoUri) throw new Error('Missing PAGE_VIEWS_MONGO_URI. Set it in ytcquiz-api/.env; this test verifies MongoDB persistence.');
  await connection.openUri(mongoUri, { serverSelectionTimeoutMS: 10000 });
  console.log(`Testing ratings API at ${apiBase}`);
  try {
    const first = await requestRating(5);
    assert.equal(first.status, 201, 'First rating should create a document (201)');
    assert.ok(first.body.nextReviewAt, 'Successful response should include nextReviewAt');

    const blocked = await requestRating(4);
    assert.equal(blocked.status, 429, 'A second rating inside 24 hours should be blocked');
    assert.ok(blocked.body.retryAfterSeconds > 0, 'Blocked response should include remaining seconds');
    assert.equal(await SiteRating.countDocuments({ page, visitorId }), 1, 'Blocked submission must not create a document');

    await SiteRating.updateOne(
      { page, visitorId },
      { $set: {
        createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000 - 1000),
        updatedAt: new Date(Date.now() - 24 * 60 * 60 * 1000 - 1000)
      } }
    );
    const afterCooldown = await requestRating(4);
    assert.equal(afterCooldown.status, 201, 'A rating after the cooldown should create a new document');
    assert.equal(await SiteRating.countDocuments({ page, visitorId }), 2, 'Each allowed rating should have its own document');
    await verifyApiSummary([5, 4]);
    console.log('PASS: 24-hour cooldown, new review creation, summary, and MongoDB persistence verified.');
  } finally {
    await SiteRating.deleteMany({ page, visitorId });
    await connection.close();
    console.log('Test documents cleaned up.');
  }
}

main().catch(error => {
  console.error(`FAIL: ${error.message}`);
  connection.close().catch(() => {});
  process.exitCode = 1;
});
