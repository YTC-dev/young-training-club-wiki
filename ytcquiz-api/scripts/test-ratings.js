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
  const { summary } = await response.json();
  assert.equal(summary.count, 1, 'API summary should count exactly one test rating');
  assert.equal(summary.average, expectedRating, 'API average should match the saved rating');
  assert.equal(summary.distribution.find(row => row.rating === expectedRating)?.count, 1, 'API distribution should include the saved rating');
}

async function main() {
  if (!mongoUri) throw new Error('Missing PAGE_VIEWS_MONGO_URI. Set it in ytcquiz-api/.env; this test verifies the MongoDB record directly.');
  await connection.openUri(mongoUri, { serverSelectionTimeoutMS: 10000 });
  console.log(`Testing ratings API at ${apiBase}`);
  try {
    const first = await requestRating(5);
    assert.equal(first.status, 201, 'First rating should create a document (201)');
    assert.equal(first.body.updated, false);
    let record = await SiteRating.findOne({ page, visitorId }).lean();
    assert.ok(record, 'MongoDB document was not created');
    assert.equal(record.rating, 5);
    await verifyApiSummary(5);

    const second = await requestRating(2);
    assert.equal(second.status, 200, 'Second rating from same visitor/page should update (200)');
    assert.equal(second.body.updated, true);
    record = await SiteRating.findOne({ page, visitorId }).lean();
    assert.ok(record, 'MongoDB document disappeared after update');
    assert.equal(record.rating, 2, 'MongoDB document should contain the updated rating');
    assert.equal(await SiteRating.countDocuments({ page, visitorId }), 1, 'Upsert should not create duplicate documents');
    await verifyApiSummary(2);
    console.log('PASS: create, read, update, summary, and MongoDB persistence verified.');
  } finally {
    await SiteRating.deleteOne({ page, visitorId });
    await connection.close();
    console.log('Test document cleaned up.');
  }
}

main().catch(error => {
  console.error(`FAIL: ${error.message}`);
  connection.close().catch(() => {});
  process.exitCode = 1;
});
