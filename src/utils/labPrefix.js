const Laboratory = require('../models/Laboratory');

const getLabCode = async (laboratoryId, session = null) => {
  if (!laboratoryId) return 'ADL';
  const query = Laboratory.findById(laboratoryId).select('code').lean();
  if (session) query.session(session);
  const lab = await query;
  return (lab?.code || 'ADL').trim().toUpperCase();
};

const generateSequentialNumber = async (Model, laboratoryId, field, prefix, padLength = 4, session = null) => {
  let seq = (await Model.countDocuments({ laboratoryId }).session(session)) + 1;
  while (true) {
    const candidate = `${prefix}${String(seq).padStart(padLength, '0')}`;
    const existing = await Model.exists({ laboratoryId, [field]: candidate }).session(session);
    if (!existing) return candidate;
    seq += 1;
  }
};

module.exports = {
  getLabCode,
  generateSequentialNumber,
};
