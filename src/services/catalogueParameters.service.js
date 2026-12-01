const mongoose = require('mongoose');
const Test = require('../models/Test');

const referenceId = (value) => String(value?.$oid || value || '');
const parameterId = (parameter) => referenceId(parameter?.id || parameter?._id);

function resolveParameterUnit(unit, masterUnit) {
  return typeof unit === 'string' && unit.trim() ? unit : masterUnit || '';
}

async function loadLinkedMasters(laboratoryId, references, session = null) {
  const ids = [...new Set(references.map(referenceId).filter((id) => mongoose.isValidObjectId(id)))];
  if (!ids.length) return new Map();
  const records = await Test.find({ _id: { $in: ids },
    $or: [{ laboratoryId }, { laboratoryId: null }],
  }).session(session).lean();
  return new Map(records.map((record) => [String(record._id), record]));
}

async function withEffectiveParameterUnits(laboratoryId, parameters, session = null) {
  const masters = await loadLinkedMasters(laboratoryId, parameters.map((parameter) => parameter.testId), session);
  return parameters.map((parameter) => ({
    ...parameter,
    unit: resolveParameterUnit(parameter.unit, masters.get(referenceId(parameter.testId))?.unit),
  }));
}

module.exports = { referenceId, parameterId, loadLinkedMasters, resolveParameterUnit, withEffectiveParameterUnits };
