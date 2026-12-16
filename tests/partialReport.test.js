const test = require('node:test');
const assert = require('node:assert/strict');
const validate = require('../src/services/finalResults');
const { recalculate } = require('../src/services/parameterConfiguration.service');
const definitions = require('../src/constants/formulaDrafts');
const definition = (key) => definitions.find((entry) => entry.key === key);

test('only valid observations count, and optional omissions alone are complete', () => {
  const report = { items: [null, undefined, ' ', [], ['']].map((value, _id) => ({ value, _id, remark: 'note' })) };
  assert.throws(() => validate(report, true), /at least one/);
  report.items.push({ _id: 'zero', value: 0 });
  assert.throws(() => validate(report), /Missing required/);
  validate(report, true);
  assert.deepEqual(report.finalResultIds, ['zero']);
  for (const row of report.items) row.optional = true;
  validate(report, true);
  assert.equal(report.isPartial, false);
});

test('reverse-order calculations omit only proven missing sources', () => {
  const item = (_id, value = '') => ({ _id, parameterDefId: _id, value, bookedServiceId: 'a', unitSnapshot: 'g/dL' });
  const calculated = (key, variables) => ({ ...item(key), formulaSnapshot: {
    definition: definition(key), bindings: variables.map((variable) => ({ variable, parameterId: variable })),
  } });
  const ratio = { ...calculated('ag-ratio', ['albumin', 'globulin']), unitSnapshot: '' };
  const protein = item('protein');
  const albumin = item('albumin', '4.2');
  const report = { items: [ratio, calculated('globulin', ['protein', 'albumin']), albumin, protein] };
  recalculate(report);
  validate(report, true);
  assert.deepEqual(report.finalResultIds, ['albumin']);
  albumin.value = 'invalid';
  recalculate(report);
  assert.throws(() => validate(report, true), /Review/);
  albumin.value = '4.2';
  protein.value = '7.2';
  recalculate(report);
  validate(report, true);
  assert.equal(ratio.value, '1.40');
  assert.equal(report.isPartial, false);
  protein.value = '4.2';
  recalculate(report);
  assert.throws(() => validate(report, true), /Review/);
});

test('cross-service blank needs unique compatible identity, unit and specimen', () => {
  const specimenContext = { specimenId: 'S', specimenType: 'serum', collectedAt: '2026-01-01T00:00:00Z', method: 'lab' };
  const source = { _id: 'u', bookedServiceId: 'a', testId: 'master', specimenContext, unitSnapshot: 'mg/dL', value: '' };
  const output = { _id: 'b', bookedServiceId: 'b', specimenContext, formulaSnapshot: {
    definition: definition('bun'), bindings: [{ variable: 'urea', sourceType: 'master', masterTestId: 'master' }],
  } };
  const report = { items: [output, source, { _id: 'other', value: 'Negative' }] };
  const run = () => { recalculate(report); validate(report, true); };
  run();
  assert.deepEqual(report.finalResultIds, ['other']);
  report.items.push({ ...source, _id: 'u2' });
  assert.throws(run, /Review/);
  report.items.pop();
  source.unitSnapshot = '%';
  assert.throws(run, /Review/);
  source.specimenContext = { ...specimenContext, specimenId: 'other' };
  assert.throws(run, /Review/);
});

test('mocked draft, final, amendment, reopen and completion preserve all rows and billing', async (t) => {
  const Report = require('../src/models/Report');
  const AuditEvent = require('../src/models/AuditEvent');
  const service = require('../src/services/report.service');
  const actor = { role: 'administrator', _id: '0123456789abcdef01234567' };
  const report = new Report({ laboratoryId: actor._id, status: 'Draft', fee: 500, version: 1,
    items: Array.from({ length: 20 }, (_, i) => ({ testNameSnapshot: 'Synthetic ' + i, value: '' })) });
  t.mock.method(Report, 'findOne', async () => report);
  t.mock.method(AuditEvent, 'create', async () => ({}));
  t.mock.method(report, 'save', async () => report);
  const items = report.items.map((row, i) => ({ reportItemId: String(row._id), value: i < 5 ? String(i) : '' }));
  const args = [actor._id, String(report._id)];
  await service.updateResults(...args, { items, expectedVersion: 1 }, actor);
  assert.equal(report.items.length, 20);
  await assert.rejects(service.finalizeReport(...args, { expectedVersion: 1 }, actor), /version/);
  await assert.rejects(service.finalizeReport(...args, {}, actor), /Missing/);
  await assert.rejects(service.finalizeReport(...args, { allowPartial: true }, actor), /Refresh/);
  await assert.rejects(service.finalizeReport(...args, { allowPartial: true, expectedVersion: 2 }, { role: 'technician' }), /authorized/);
  await service.finalizeReport(...args, { allowPartial: true, expectedVersion: 2 }, actor);
  assert.equal(report.finalResultIds.length, 5);
  assert.equal(report.items[0].value, '0');
  const amend = (changes) => service.updateReport(...args, { amendFinalized: true, amendmentReason: 'Correction',
    expectedVersion: report.version, allowPartial: true, items: changes }, actor);
  await amend(items.slice(5, 8).map((entry) => ({ ...entry, value: '9' })));
  assert.equal(report.finalResultIds.length, 8);
  await amend([{ ...items[0], value: '' }]);
  assert.equal(report.finalResultIds.length, 7);
  assert.equal(report.finalizedRevisions[0].finalResultIds.length, 5);
  assert.equal(report.finalizedRevisions[1].items[0].value, '0');
  await service.reopenReport(...args, { reason: 'Review' }, actor);
  assert.equal(report.finalizedRevisions[2].isPartial, true);
  assert.equal(report.finalResultIds, undefined);
  await service.finalizeReport(...args, { items: items.map((entry) => ({ ...entry, value: '1' })) }, actor);
  assert.equal(report.isPartial, false);
  assert.equal(report.finalResultIds.length, 20);
  assert.equal(report.fee, 500);
});
