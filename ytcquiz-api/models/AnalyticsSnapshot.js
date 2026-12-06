const mongoose = require('mongoose');

const eventSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, maxlength: 160 },
    name: { type: String, required: true, maxlength: 240 },
    meta: { type: String, default: '', maxlength: 120 },
    clicks: { type: Number, required: true, min: 0 },
    views: { type: Number, required: true, min: 0 },
    url: { type: String, required: true, maxlength: 320 },
    eventPath: { type: String, default: '', maxlength: 240 }
  },
  { _id: false }
);

const analyticsSnapshotSchema = new mongoose.Schema(
  {
    source: { type: String, required: true, default: 'goatcounter', maxlength: 40 },
    periodFrom: { type: String, required: true, maxlength: 10 },
    periodTo: { type: String, required: true, maxlength: 10 },
    updatedAt: { type: Date, required: true, default: Date.now },
    events: { type: [eventSchema], default: [] },
    metrics: {
      pageviews: { type: Number, default: 0, min: 0 },
      visitors: { type: Number, default: 0, min: 0 }
    }
  },
  { collection: 'analytics_snapshots', versionKey: false }
);

analyticsSnapshotSchema.index(
  { source: 1, periodFrom: 1, periodTo: 1 },
  { unique: true, name: 'analytics_snapshot_period' }
);
analyticsSnapshotSchema.index({ source: 1, updatedAt: -1 }, { name: 'analytics_snapshot_latest' });

module.exports = pageViewsConnection => pageViewsConnection.model('AnalyticsSnapshot', analyticsSnapshotSchema);
