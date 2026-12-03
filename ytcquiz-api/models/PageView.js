const mongoose = require('mongoose');

const pageViewSchema = new mongoose.Schema(
  {
    page: { type: String, required: true, unique: true, index: true, maxlength: 240 },
    hits: { type: Number, required: true, default: 0, min: 0 },
    lastViewedAt: { type: Date, default: Date.now }
  },
  { collection: 'page_views', versionKey: false }
);

// Phục vụ GET /api/page-views?top=200 mà không phải sort toàn collection.
pageViewSchema.index(
  { hits: -1, lastViewedAt: -1, page: 1 },
  { name: 'page_views_top_hits' }
);

module.exports = pageViewsConnection => pageViewsConnection.model('PageView', pageViewSchema);
