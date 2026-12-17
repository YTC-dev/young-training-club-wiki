const mongoose = require('mongoose');
const ratingSchema = new mongoose.Schema({
  page: { type: String, required: true, maxlength: 240 },
  visitorId: { type: String, required: true, maxlength: 64 },
  rating: { type: Number, required: true, min: 1, max: 5 },
  comment: { type: String, trim: true, maxlength: 1000, default: '' },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
}, { collection: 'site_ratings', versionKey: false });
ratingSchema.index({ page: 1, createdAt: -1 }, { name: 'site_ratings_page_created' });
ratingSchema.index({ page: 1, rating: 1 }, { name: 'site_ratings_page_rating' });
module.exports = connection => connection.model('SiteRating', ratingSchema);
