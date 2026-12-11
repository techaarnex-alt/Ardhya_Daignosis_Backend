const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  laboratoryId: { type: mongoose.Schema.Types.ObjectId, required: true },
  role: { type: String, required: true },
  passwordVersion: { type: String, required: true },
  refreshHash: { type: String, required: true, unique: true },
  previousHashes: { type: [String], default: [], index: true },
  lastActivityAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true, expires: 0 },
  revokedAt: { type: Date, default: null },
});

module.exports = mongoose.model('AuthSession', schema);
