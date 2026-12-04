const Laboratory = require('../models/Laboratory');
const ApiError = require('../utils/ApiError');
const ERROR_CODES = require('../constants/errorCodes');
const { logAuditEvent } = require('./audit.service');

const findPrimaryLaboratory = async (lean = false) => {
  const query = { isActive: true };
  const preferred = await (lean
    ? Laboratory.findOne({ ...query, code: { $ne: 'CCPL' } }).sort({ createdAt: 1 }).lean()
    : Laboratory.findOne({ ...query, code: { $ne: 'CCPL' } }).sort({ createdAt: 1 }));
  if (preferred) return preferred;
  return lean
    ? Laboratory.findOne(query).sort({ createdAt: 1 }).lean()
    : Laboratory.findOne(query).sort({ createdAt: 1 });
};

const getLaboratoryProfile = async (laboratoryId) => {
  let lab = laboratoryId ? await Laboratory.findById(laboratoryId).lean() : null;
  if (!lab) {
    lab = await findPrimaryLaboratory(true);
  }
  if (!lab) {
    throw ApiError.notFound('Laboratory profile not found', ERROR_CODES.NOT_FOUND);
  }
  return lab;
};

const updateLaboratoryProfile = async (laboratoryId, data, actor = null, req = null) => {
  let lab = laboratoryId ? await Laboratory.findById(laboratoryId) : null;
  if (!lab) {
    lab = await findPrimaryLaboratory(false);
  }
  if (!lab) {
    throw ApiError.notFound('Laboratory profile not found', ERROR_CODES.NOT_FOUND);
  }

  const beforeJson = lab.toObject();

  const allowedFields = [
    'name',
    'code',
    'tagline',
    'address',
    'phones',
    'email',
    'medicalCertificate',
    'authorisedSignatory',
    'signatory',
    'technicians',
    'services',
    'registrationDetails',
    'letterheadAssetUrl',
    'watermarkAssetUrl',
    'timezone',
  ];

  for (const field of allowedFields) {
    if (data[field] !== undefined) {
      lab[field] = data[field];
    }
  }

  await lab.save();

  await logAuditEvent({
    laboratoryId: lab._id,
    actorId: actor?._id,
    actorRole: actor?.role,
    entityType: 'Laboratory',
    entityId: lab._id,
    action: 'UPDATE',
    beforeJson,
    afterJson: lab.toObject(),
    req,
  });

  return lab;
};

module.exports = {
  getLaboratoryProfile,
  updateLaboratoryProfile,
};
