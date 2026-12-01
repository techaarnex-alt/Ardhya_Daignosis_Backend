const ParameterConfiguration = require('../models/ParameterConfiguration');
const Formula = require('../models/Formula');
const { matchFormulaTarget } = require('../utils/formulaTargets');
const { selectorMatches, sameContext } = require('./dependencyCandidates.service');
const { calculate } = require('./formula.service');
const ApiError = require('../utils/ApiError');
const ERROR_CODES = require('../constants/errorCodes');
const { getResultFlag } = require('../utils/referenceRange');

async function snapshotConfigurations(laboratoryId, rows, session, { formulasOnly = false } = {}) {
  const configs = await ParameterConfiguration.find({
    laboratoryId, testId: { $in: rows.flatMap((row) => [row.bookableTestId, row.testId].filter(Boolean).map(String)) }, approved: { $exists: true },
  }).session(session).lean();
  const byId = new Map(configs.map((config) => [JSON.stringify([config.testId, config.parameterId]), config.approved]));
  const formulas = await Formula.find({
    laboratoryId, _id: { $in: configs.map((config) => config.approved.formula?.formulaId).filter(Boolean) },
  }).session(session).lean();
  const byFormulaId = new Map(formulas.map((formula) => [String(formula._id), formula]));
  let applied = 0;
  for (const row of rows) {
    if (formulasOnly && (row.formulaSnapshot || row.resultConfig || row.value?.trim())) continue;
    const config = byId.get(JSON.stringify([row.bookableTestId, row.parameterDefId || 'primary'])) ||
      (row.parameterDefId === row.bookableTestId ? byId.get(JSON.stringify([row.bookableTestId, 'primary'])) : null);
    const inherited = row.testId && byId.get(JSON.stringify([String(row.testId), 'primary']));
    const result = config?.result || (inherited?.result?.control !== 'calculated' ? inherited?.result : undefined);
    const formula = config?.formula && byFormulaId.get(config.formula.formulaId);
    const version = formula?.versions.find((item) => item.number === config.formula.version && item.approvedAt);
    const active = version && formula.activeVersion === config.formula.version;
    if (formulasOnly && !active) continue;
    if (!result && !config?.formula) continue;
    applied++;
    row.resultConfig = result;
    row.optional = result ? !result.required : row.optional;
    row.value = '';
    if (config?.formula) {
      row.formulaSnapshot = { ...config.formula, definition: version?.definition,
        disabled: !version || formula.activeVersion !== config.formula.version };
      if (version && !row.unitSnapshot?.trim()) row.unitSnapshot = version.definition.outputUnit;
    }
  }
  return applied;
}

function setObservedValue(row, input) {
  if (input.value === undefined && input.optionIds === undefined) return;
  if (row.formulaSnapshot || row.resultConfig?.control === 'calculated') {
    throw new ApiError(422, 'Calculated values are written by the server.', ERROR_CODES.INVALID_INPUT);
  }
  const config = row.resultConfig;
  const value = input.value?.trim() || '';
  if (['select', 'radio', 'multi-select'].includes(config?.control)) {
    const ids = input.optionIds ?? (value ? [value] : []);
    const options = ids.map((id) => config.options.find((option) => option.id === id && option.isActive));
    if (options.some((option) => !option) || new Set(ids).size !== ids.length ||
        (config.control !== 'multi-select' && ids.length > 1)) {
      throw new ApiError(422, 'Invalid result option.', ERROR_CODES.INVALID_INPUT);
    }
    row.selectedOptions = options;
    row.value = options.map((option) => option.value).join(', ');
    row.resultDisplay = options.map((option) => option.reportLabel || option.label).join(', ');
    row.resultFlag = options.some((option) => option.interpretation === 'abnormal') ? 'A' : '';
    return;
  }
  if (input.optionIds !== undefined) throw new ApiError(422, 'This field does not accept option IDs.', ERROR_CODES.INVALID_INPUT);
  if (value && ['numeric', 'integer', 'decimal'].includes(config?.control) &&
      (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) || !Number.isFinite(Number(value)) ||
      (config.control === 'integer' && !Number.isInteger(Number(value))))) {
    throw new ApiError(422, 'Enter a valid numeric result.', ERROR_CODES.INVALID_INPUT);
  }
  row.value = value;
  if (config) row.resultDisplay = value;
}

function recalculate(report) {
  const results = new Map();
  const visiting = new Set();
  function derive(row) {
    const key = String(row._id);
    if (results.has(key)) return results.get(key);
    if (visiting.has(key)) return { status: 'REVIEW_REQUIRED', message: 'Circular calculation.' };
    const snapshot = row.formulaSnapshot;
    if (!snapshot) return null;
    if (snapshot.disabled) return { status: 'DISABLED', message: 'Formula was inactive when booked.' };
    visiting.add(key);
    const values = Object.create(null);
    const sourceIds = {};
    for (const dependency of snapshot.definition.dependencies) {
      const binding = snapshot.bindings.find((item) => item.variable === dependency.variable);
      if (binding?.constant != null) {
        values[dependency.variable] = { value: binding.constant, unit: dependency.requiredUnit };
        continue;
      }
      const external = binding?.sourceType && binding.sourceType !== 'local';
      if (external) {
        if (!row.specimenContext) continue;
        const matches = binding.sourceType === 'required-measurement' ? [] : report.items.filter((candidate) =>
          String(candidate._id) !== key && (candidate.formulaSnapshot || candidate.value?.trim()) && selectorMatches(binding, candidate) &&
          sameContext(row.specimenContext, candidate.specimenContext) &&
          ((candidate.laboratoryId && row.laboratoryId ? String(candidate.laboratoryId) === String(row.laboratoryId) : true) &&
          (candidate.reportId && row.reportId ? String(candidate.reportId) === String(row.reportId) : true)));
        const selected = row.calculationSourceSelections?.[dependency.variable];
        const compatible = selected ? matches.filter((candidate) => String(candidate._id) === selected) : matches;
        if (selected && !compatible.length) continue;
        const evidence = (report.calculationInputs || []).find((entry) => String(entry.outputItemId) === key &&
          entry.variable === dependency.variable && sameContext(row.specimenContext, entry.specimenContext));
        if (compatible.length > 1) {
          const ambiguous = { status: 'AMBIGUOUS_INPUT', message: 'Multiple compatible observations for ' + dependency.variable + '.',
            variable: dependency.variable, candidates: compatible.map((candidate) => String(candidate._id)), value: '' };
          visiting.delete(key);
          results.set(key, ambiguous);
          return ambiguous;
        }
        if (compatible.length === 1) {
          const [candidate] = compatible;
          const upstream = resolve(candidate);
          if (upstream && ['AMBIGUOUS_INPUT', 'REVIEW_REQUIRED'].includes(upstream.status)) {
            visiting.delete(key);
            results.set(key, upstream);
            return upstream;
          }
          sourceIds[dependency.variable] = String(candidate._id);
          values[dependency.variable] = { value: upstream ? upstream.raw : candidate.value,
            unit: candidate.unitSnapshot, label: candidate.testNameSnapshot, parameterId: candidate.parameterDefId };
        } else if (evidence) {
          sourceIds[dependency.variable] = String(evidence._id);
          values[dependency.variable] = { value: evidence.value, unit: evidence.unit,
            label: binding.sourceName, parameterId: binding.parameterId || binding.masterTestId };
        }
        continue;
      }
      // Historical local bindings stay scoped to their booked service.
      const candidates = report.items.filter((candidate) => row.bookedServiceId &&
        candidate.bookedServiceId === row.bookedServiceId && candidate.parameterDefId === binding?.parameterId);
      if (candidates.length !== 1) continue;
      const [candidate] = candidates;
      const upstream = resolve(candidate);
      if (upstream?.status === 'REVIEW_REQUIRED' && upstream.message === 'Circular calculation.') {
        visiting.delete(key);
        results.set(key, upstream);
        return upstream;
      }
      sourceIds[dependency.variable] = String(candidate._id);
      values[dependency.variable] = {
        value: upstream ? upstream.raw : candidate.value, unit: candidate.unitSnapshot, label: candidate.testNameSnapshot, parameterId: candidate.parameterDefId,
      };
    }
    const result = { ...calculate(snapshot.definition, values), inputs: values, sourceIds };
    results.set(key, result);
    visiting.delete(key);
    return result;
  }
  function resolve(row) {
    const calculated = derive(row);
    if (!row.calculationOverride) return calculated;
    const { value, inputSignature } = row.calculationOverride;
    const signature = JSON.stringify([calculated?.inputs, calculated?.sourceIds]);
    if (inputSignature != null && inputSignature !== signature) {
      return { ...calculated, status: 'REVIEW_REQUIRED', message: 'Calculation inputs changed after override. Review the override.', value: '', raw: undefined };
    }
    if (inputSignature == null) row.calculationOverride = { ...row.calculationOverride, inputSignature: signature };
    return { ...calculated, status: 'OVERRIDDEN', value, unit: row.unitSnapshot,
      raw: row.formulaSnapshot.definition.outputType === 'numeric' ? Number(value) : value };
  }
  for (const row of report.items) {
    const result = resolve(row);
    if (result) {
      row.calculation = result;
      row.value = result.value || '';
      row.resultDisplay = row.value;
    }
    if (!['select', 'radio', 'multi-select'].includes(row.resultConfig?.control)) {
      row.resultFlag = getResultFlag(row.value, row.rangeSnapshot, row.alertableSnapshot, report.patientSnapshot?.gender);
    }
    row.isOutOfRange = Boolean(row.resultFlag);
  }
}

async function getFormulaPreviews(laboratoryId, rows) {
  const candidates = rows.filter((row) => !row.formulaSnapshot && row.testNameSnapshot);
  if (!candidates.length) return {};
  const records = await Formula.find({
    $or: [{ laboratoryId, 'versions.0': { $exists: true } },
      { laboratoryId: null, status: 'draft', approvalStatus: 'pending', isActive: false, expression: { $type: 'string' } }],
  }).lean();
  const configurations = await ParameterConfiguration.find({ laboratoryId,
    testId: { $in: candidates.map((row) => row.bookableTestId).filter(Boolean) },
  }).lean();
  const { adaptFormula } = require('./labSeed.service');
  const byKey = new Map();
  for (const record of records) {
    const version = record.versions?.find((item) => item.number === record.activeVersion) || record.versions?.at(-1);
    const seed = version ? null : adaptFormula(record);
    const key = seed?.key || record.key;
    if (!byKey.has(key) || record.laboratoryId) {
      byKey.set(key, { record, key, version, definition: version?.definition || seed.definition });
    }
  }
  const entries = [...byKey.values()];
  const previews = {};
  for (const row of candidates) {
    const match = matchFormulaTarget(row.testNameSnapshot, entries);
    if (!match) continue;
    const { record, version, definition } = match;
    const config = configurations.find((item) => item.testId === row.bookableTestId &&
      item.parameterId === (row.parameterDefId || 'primary'));
    const active = version?.approvedAt && version.number === record.activeVersion;
    const assignmentMessage = !active ? 'Approve and enable this formula in Formula Management.'
      : !config?.draft?.formula ? 'Assign this formula to this parameter and approve the configuration.'
      : !config.approved?.formula ? 'The formula assignment is saved as a draft and needs approval.'
      : row.value?.trim() ? 'This draft already has a manual result. Use a new booking to test calculation.'
      : 'The current formula assignment has not loaded into this report. Reopen Result Entry.';
    previews[String(row._id)] = { formulaId: String(record._id), version: version?.number || 1,
      definition, pendingAssignment: true, assignmentMessage,
      testId: row.bookableTestId, parameterId: row.parameterDefId, category: row.categorySnapshot };
  }
  return previews;
}

module.exports = { getFormulaPreviews, snapshotConfigurations, setObservedValue, recalculate };
