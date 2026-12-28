const mongoose = require('mongoose');
const Laboratory = require('../models/Laboratory');
const Test = require('../models/Test');
const TestGroup = require('../models/TestGroup');
const ApiError = require('../utils/ApiError');
const { buildCatalogueLabFilter } = require('../utils/catalogueLabScope');
const { clean } = require('../utils/interpretationHtml');

const keyFor = id => Buffer.from(String(id)).toString('hex');

async function defaultsFor(laboratoryId, session) {
  const lab = await Laboratory.findById(laboratoryId).select('+interpretationDefaults').session(session || null).lean();
  return lab?.interpretationDefaults || {};
}

async function master(laboratoryId, id, input) {
  const groups = await TestGroup.find(buildCatalogueLabFilter(laboratoryId)).lean();
  const service = groups.flatMap(group => [
    ...(group.tests || []), ...(group.panels || []),
    ...(group.recordType === 'panel' ? [group] : []),
  ]).find(test => String(test.id || test._id) === id)
    || (mongoose.isValidObjectId(id) && await Test.findOne(buildCatalogueLabFilter(laboratoryId, { _id: id })).lean());
  if (!service) throw ApiError.notFound('Test not found in catalogue.');
  const key = keyFor(id);
  const current = (await defaultsFor(laboratoryId))[key] || { revision: 0, templates: [] };
  if (!input) return { id, name: service.name, ...current };
  if (input.revision !== current.revision) throw ApiError.conflict('Interpretation defaults changed. Reopen the test and try again.');
  if (!Array.isArray(input.templates) || input.templates.length > 50) throw ApiError.badRequest('Invalid interpretation templates.');
  const ids = new Set(current.templates.map(template => template.templateId));
  const used = new Set();
  const templates = input.templates.map((template, order) => {
    const heading = template?.heading?.trim?.();
    if (!heading || heading.length > 160 || typeof template.visible !== 'boolean') {
      throw ApiError.badRequest('Enter a heading and report visibility for each interpretation.');
    }
    const templateId = template.templateId || String(new mongoose.Types.ObjectId());
    if ((template.templateId && !ids.has(templateId)) || used.has(templateId)) throw ApiError.badRequest('Invalid interpretation template ID.');
    used.add(templateId);
    const contentFormat = template.contentFormat ?? 'plain';
    return { templateId, heading, order, contentFormat, value: clean(template.value, contentFormat), visible: template.visible };
  });
  const interpretationOnly = input.interpretationOnly === true;
  if (interpretationOnly && (!templates.length || service.parameters?.length || service.testNames?.length || service.panels?.length)) {
    throw ApiError.badRequest('Interpretation-only tests require a template and no regular parameters.');
  }
  const path = 'interpretationDefaults.' + key;
  const next = { revision: current.revision + 1, templates, interpretationOnly };
  const result = await Laboratory.updateOne({
    _id: laboratoryId,
    [path + '.revision']: current.revision || { $exists: false },
  }, { $set: { [path]: next } });
  if (!result.modifiedCount) throw ApiError.conflict('Interpretation defaults changed. Reopen the test and try again.');
  return { id, name: service.name, ...next };
}

function snapshots(defaults, service) {
  return (defaults[keyFor(service.bookableTestId)]?.templates || []).map(template => ({
    ...template,
    bookedServiceId: service.serviceId,
    bookableTestId: service.bookableTestId,
    serviceName: service.name,
    reviewed: false,
  }));
}

function applyNotes(report, notes, expectedVersion) {
  if (!notes?.length) return;
  if (expectedVersion == null) throw ApiError.conflict('Refresh the report before saving interpretations.');
  for (const input of notes) {
    const note = report.interpretations.id(input.reportItemId);
    if (!note) throw ApiError.badRequest('Interpretation does not belong to this report.');
    const value = clean(input.value, input.contentFormat);
    const edited = note.edited || value !== note.value || input.contentFormat !== (note.contentFormat || 'plain');
    note.set({ value, edited, contentFormat: input.contentFormat, visible: input.showTextRemark, reviewed: input.reviewed });
  }
}

function reviewedNotes(report) {
  const visible = (report.interpretations || []).filter(note => note.visible && clean(note.value, note.contentFormat || 'plain'));
  if (visible.some(note => !note.reviewed)) throw ApiError.badRequest('Review visible interpretations before finalising.');
  return visible;
}

module.exports = { master, defaultsFor, snapshots, keyFor, applyNotes, reviewedNotes };
