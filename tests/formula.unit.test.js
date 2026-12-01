const test = require('node:test');
const assert = require('node:assert/strict');
const drafts = require('../src/constants/formulaDrafts');
const { calculate } = require('../src/services/formula.service');
const draft = (key) => drafts.find((item) => item.key === key);

for (const definition of drafts) {
  test(definition.key + ' draft arithmetic', () => {
    const { values, expected } = definition.sample;
    const result = calculate(definition, values);
    assert.equal(result.status, 'CALCULATED', result.message);
    assert.equal(typeof expected === 'number' ? Number(result.value) : result.value, expected);
  });
}
test('missing, zero denominator, and incompatible units are distinct', () => {
  assert.equal(calculate(draft('mcv'), { hct: 0, rbc: '' }).status, 'PENDING_INPUTS');
  assert.equal(calculate(draft('mcv'), { hct: 30, rbc: 0 }).status, 'DIVISION_BY_ZERO');
  assert.equal(calculate(draft('mcv'), { hct: { value: 30, unit: 'g/dL' }, rbc: 4 }).status, 'INVALID_UNIT');
});
test('method cutoffs and approved conversions', () => {
  for (const key of ['ldl', 'vldl']) {
    const calculateTG = (tg) => calculate(draft(key), { tc: 200, hdl: 50, tg }).status;
    assert.equal(calculateTG(399), 'CALCULATED');
    assert.equal(calculateTG(400), 'METHOD_NOT_APPLICABLE');
    assert.equal(calculateTG(401), 'METHOD_NOT_APPLICABLE');
  }
  assert.equal(calculate(draft('egfr'), { creatinine: 0.9, age: 17, female: 0 }).status, 'INVALID_INPUT');
  assert.equal(calculate(draft('uacr'), { albumin: 30, creatinine: { value: 1, unit: 'g/L' } }).raw, 30);
  assert.equal(calculate(draft('anc'), { tlc: { value: 5, unit: 'thou/mm3' }, neutrophil: 20 }).raw, 1000);
});
test('expression grammar rejects arbitrary access and calls', () => {
  for (const expression of ['globalThis.process', 'constructor(1)', 'x;2', 'unknown+1']) {
    assert.equal(calculate({ ...draft('mcv'), expression }, {}).status, 'INVALID_INPUT');
  }
});

test('eGFR category boundaries use the raw filtration estimate', () => {
  for (const [egfr, expected] of [[90, 'G1'], [89.99, 'G2'], [60, 'G2'], [59.99, 'G3a'],
    [45, 'G3a'], [44.99, 'G3b'], [30, 'G3b'], [29.99, 'G4'], [15, 'G4'], [14.99, 'G5']]) {
    assert.equal(calculate(draft('egfr-category'), { egfr }).value, expected);
  }
});

test('result processing uses the configured option ID and stored clinical interpretation', () => {
  const { setObservedValue } = require('../src/services/parameterConfiguration.service');
  const row = { resultConfig: { control: 'select', options: [
    { id: 'neg', value: 'negative', label: 'Negative', reportLabel: 'Absent', isActive: true, interpretation: 'abnormal' },
    { id: 'pos', value: 'positive', label: 'Positive', isActive: false },
  ] } };
  assert.throws(() => setObservedValue(row, { optionIds: ['pos'] }), /Invalid result option/);
  setObservedValue(row, { optionIds: ['neg'] });
  assert.equal(row.value, 'negative');
  assert.equal(row.resultDisplay, 'Absent');
  assert.equal(row.resultFlag, 'A');
});

test('report calculations chain within one booked service and clear on missing input', () => {
  const { recalculate } = require('../src/services/parameterConfiguration.service');
  const item = (id, unit, value, bookedServiceId = 'booked-1') =>
    ({ _id: id, parameterDefId: id, unitSnapshot: unit, value, bookedServiceId });
  const calculated = (id, unit, key, bindings) => ({
    ...item(id, unit, ''), formulaSnapshot: {
      definition: draft(key), bindings: Object.entries(bindings).map(([variable, parameterId]) => ({ variable, parameterId })),
    },
  });
  const protein = item('protein', 'g/dL', '7.2');
  const albumin = item('albumin', 'g/dL', '4.2');
  const unrelated = item('albumin', 'g/dL', '99', 'booked-2');
  const globulin = calculated('globulin', 'g/dL', 'globulin', { protein: 'protein', albumin: 'albumin' });
  const ratio = calculated('ratio', '', 'ag-ratio', { albumin: 'albumin', globulin: 'globulin' });
  const report = { items: [ratio, unrelated, globulin, albumin, protein] };
  recalculate(report);
  assert.equal(ratio.value, '1.40');
  assert.equal(globulin.value, '3.00');
  albumin.value = '';
  recalculate(report);
  assert.equal(ratio.value, '');
  assert.equal(globulin.calculation.status, 'PENDING_INPUTS');
});

test('RFT and KFT independently calculate BUN using their own Blood Urea parameter IDs', () => {
  const { parameterId, resolveParameterUnit } = require('../src/services/catalogueParameters.service');
  const { recalculate } = require('../src/services/parameterConfiguration.service');
  const definition = { ...draft('bun'), expression: 'serumUrea * 0.467',
    dependencies: [{ variable: 'serumUrea', requiredUnit: 'mg/dL' }] };
  const panels = ['rft', 'kft'].map((panel) => {
    const parameter = { id: panel + '-urea', testId: 'shared-master', unit: panel === 'rft' ? '' : ' mg/dl ' };
    const source = { _id: panel + '-input', bookedServiceId: panel, parameterDefId: parameterId(parameter),
      testNameSnapshot: 'Blood Urea', unitSnapshot: resolveParameterUnit(parameter.unit, 'mg/dL'), value: '40' };
    const output = { _id: panel + '-bun', bookedServiceId: panel, unitSnapshot: 'mg/dL', formulaSnapshot: {
      definition, bindings: [{ variable: 'serumUrea', parameterId: parameterId(parameter) }],
    } };
    return { source, output };
  });
  const report = { items: panels.flatMap(({ source, output }) => [source, output]) };
  recalculate(report);
  assert.deepEqual(panels.map(({ output }) => output.value), ['18.68', '18.68']);
  panels[0].source.value = '50';
  recalculate(report);
  assert.deepEqual(panels.map(({ output }) => output.value), ['23.35', '18.68']);
  panels[1].source.unitSnapshot = resolveParameterUnit('g/dL', 'mg/dL');
  recalculate(report);
  assert.equal(panels[1].output.calculation.status, 'INVALID_UNIT');
  assert.match(panels[1].output.calculation.message, /g\/dL.*mg\/dL.*Blood Urea.*kft-urea/);
});

test('unit validation normalizes Unicode without changing concentration scale', () => {
  const { convert } = require('../src/services/formula.service');
  assert.equal(convert(40, ' ｍｇ ∕ ｄＬ ', 'mg/dl', { variable: 'urea' }), 40);
  assert.throws(() => convert(40, 'g/dL', 'mg/dL', { variable: 'urea' }), /actual g\/dL, expected mg\/dL/);
});

test('standalone A/G uses measured inputs without creating report or invoice items', () => {
  const { recalculate } = require('../src/services/parameterConfiguration.service');
  const specimenContext = { specimenId: 'S1', specimenType: 'serum', collectedAt: '2026-01-01T00:00:00Z', method: 'lab-method' };
  const output = { _id: 'ag', bookedServiceId: 'ag-service', specimenContext,
    formulaSnapshot: { definition: draft('ag-ratio'), bindings: [
      { variable: 'albumin', sourceType: 'master', masterTestId: 'master-albumin' },
      { variable: 'globulin', sourceType: 'master', masterTestId: 'master-globulin' },
    ] } };
  const report = { items: [output], bookedServices: [{ serviceId: 'ag-service', rateSnapshot: 400 }],
    calculationInputs: [
      { _id: 'A', outputItemId: 'ag', variable: 'albumin', value: '4.2', unit: 'g/dL', specimenContext },
      { _id: 'G', outputItemId: 'ag', variable: 'globulin', value: '3.0', unit: 'g/dL', specimenContext },
    ] };
  recalculate(report);
  assert.equal(output.value, '1.40');
  assert.equal(report.items.length, 1);
  assert.equal(report.bookedServices.length, 1);
  report.calculationInputs[0].specimenContext = { ...specimenContext, specimenId: 'S2' };
  recalculate(report);
  assert.equal(output.calculation.status, 'PENDING_INPUTS');
  assert.equal(output.value, '');
});

test('cross-service reuse requires exact specimen and method and flags multiple matches', () => {
  const { recalculate } = require('../src/services/parameterConfiguration.service');
  const specimenContext = { specimenId: 'S1', specimenType: 'serum', collectedAt: '2026-01-01T00:00:00Z', method: 'lab-method' };
  const source = { _id: 'urea', bookedServiceId: 'kft', testId: 'urea-master', specimenContext, unitSnapshot: 'mg/dL', value: '40' };
  const output = { _id: 'bun', bookedServiceId: 'bun-only', specimenContext,
    formulaSnapshot: { definition: draft('bun'), bindings: [
      { variable: 'urea', sourceType: 'master', masterTestId: 'urea-master' },
    ] } };
  const report = { items: [output, source] };
  recalculate(report);
  assert.equal(output.value, '18.68');
  report.items.push({ ...source, _id: 'urea2', bookedServiceId: 'rft' });
  recalculate(report);
  assert.equal(output.calculation.status, 'AMBIGUOUS_INPUT');
  assert.equal(output.value, '');
  output.calculationSourceSelections = { urea: 'urea' };
  recalculate(report);
  assert.equal(output.value, '18.68');
  output.calculationSourceSelections = {};
  report.items[2].specimenContext = { ...specimenContext, method: 'other' };
  recalculate(report);
  assert.equal(output.value, '18.68');
});

test('recursive cross-service bindings stop a calculation cycle', () => {
  const { recalculate } = require('../src/services/parameterConfiguration.service');
  const specimenContext = { specimenId: 'S', specimenType: 'serum', collectedAt: '2026-01-01T00:00:00Z', method: 'M' };
  const row = (id, next) => ({ _id: id, bookedServiceId: id, testId: id, unitSnapshot: 'mg/dL', specimenContext,
    formulaSnapshot: { definition: draft('bun'), bindings: [{ variable: 'urea', sourceType: 'master', masterTestId: next }] } });
  const report = { items: [row('first', 'second'), row('second', 'first')] };
  recalculate(report);
  assert.ok(report.items.every((item) => item.calculation.status === 'REVIEW_REQUIRED' && !item.value));
});
