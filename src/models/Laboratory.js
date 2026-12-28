const mongoose = require('mongoose');

const laboratorySchema = new mongoose.Schema(
  {
    interpretationDefaults: { type: mongoose.Schema.Types.Mixed, select: false },
    name: {
      type: String,
      required: [true, 'Laboratory name is required'],
      trim: true,
      maxlength: 120,
    },
    code: {
      type: String,
      required: [true, 'Laboratory code is required'],
      unique: true,
      uppercase: true,
      trim: true,
      default: 'ADL',
    },
    tagline: {
      type: String,
      trim: true,
      default: '',
    },
    address: {
      type: String,
      required: [true, 'Laboratory address is required'],
      trim: true,
    },
    phones: {
      type: [String],
      default: [],
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      default: '',
    },
    medicalCertificate: {
      type: String,
      trim: true,
      default: '',
    },
    authorisedSignatory: {
      type: String,
      trim: true,
      default: '',
    },
    signatory: {
      name: { type: String, trim: true, default: '' },
      degrees: { type: String, trim: true, default: '' },
      designation: { type: String, trim: true, default: '' },
    },
    technicians: {
      type: [
        new mongoose.Schema(
          {
            name: { type: String, trim: true, required: true },
            qualification: { type: String, trim: true, default: '' },
            registration: { type: String, trim: true, default: '' },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
    services: {
      type: String,
      trim: true,
      default: '',
    },
    registrationDetails: {
      type: String,
      trim: true,
      default: '',
    },
    letterheadAssetUrl: {
      type: String,
      default: '/report-letterhead.jpg',
    },
    watermarkAssetUrl: {
      type: String,
      default: '/report-watermark.png',
    },
    timezone: {
      type: String,
      default: 'Asia/Kolkata',
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

laboratorySchema.index({ code: 1, isActive: 1 });

const Laboratory = mongoose.model('Laboratory', laboratorySchema);

module.exports = Laboratory;
