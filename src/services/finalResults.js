const ApiError = require('../utils/ApiError');
const ERROR_CODES = require('../constants/errorCodes');
const { reviewedNotes } = require('./interpretations');

const present = (value) => Array.isArray(value) ? value.some(present) : String(value ?? '').trim() !== '';
const calculated = (row) => row.formulaSnapshot || row.resultConfig?.control === 'calculated';

module.exports = function validateFinalResults(report, allowPartial = false) {
  const notes = reviewedNotes(report);
  const filled = report.items.filter((row) => present(row.value));
  const blanks = report.items.filter((row) => !present(row.value));
  const required = blanks.filter((row) => !row.optional || row.resultConfig?.required);
  const omitted = new Set(blanks.filter((row) => !calculated(row)).map((row) => String(row._id)));
  // Only follow edges resolved by the specimen-aware calculation graph.
  let previous;
  do {
    previous = omitted.size;
    for (const row of blanks) {
      const calc = row.calculation;
      if (!row.formulaSnapshot || calc?.status !== 'PENDING_INPUTS' || calc.dependencyIssues?.length) continue;
      const missing = row.formulaSnapshot.definition.dependencies.filter(({ variable }) =>
        !present(calc.inputs?.[variable]?.value));
      if (missing.length && missing.every(({ variable }) => omitted.has(calc.sourceIds?.[variable]))) {
        omitted.add(String(row._id));
      }
    }
  } while (previous !== omitted.size);

  const blocked = report.items.filter((row) => {
    if (!calculated(row)) return false;
    if (present(row.value)) return !['CALCULATED', 'OVERRIDDEN'].includes(row.calculation?.status);
    if (allowPartial) return !omitted.has(String(row._id));
    return row.optional && !present(row.remark);
  });
  if (blocked.length) {
    throw ApiError.badRequest('Review calculations before finalising. ' + blocked.map((row) =>
      row.testNameSnapshot + ' (' + (row.calculation?.message || 'Approved calculation or reason required') + ')').join(', '));
  }
  if (!filled.length && !notes.length) throw ApiError.badRequest('Enter at least one result before finalising.');
  if (required.length && !allowPartial) {
    const missingTests = required.map((row) => row.testNameSnapshot);
    throw new ApiError(400, 'Missing required results for ' + missingTests.join(', '), ERROR_CODES.INCOMPLETE_REPORT, { missingTests });
  }
  report.finalResultIds = filled.map((row) => String(row._id));
  report.isPartial = required.length > 0;
};
