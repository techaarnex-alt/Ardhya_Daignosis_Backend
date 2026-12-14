const ApiError = require('../utils/ApiError');

const isCbc = (test) => /^(cbc|complete blood count(?:\s*\(cbc\))?)$/i.test(test.name?.trim());

function bookingLocks(rows) {
  const locks = new Map();
  for (const row of rows) {
    const formula = row.formulaSnapshot;
    if (!formula && row.resultConfig?.control !== 'calculated') {
      if (row.resultConfig?.required || row.required) locks.set(row.parameterDefId, 'Required');
      continue;
    }
    locks.set(row.parameterDefId, 'Calculated');
    const bindings = formula?.bindings || [];
    for (const binding of bindings) {
      if (binding.parameterId) locks.set(String(binding.parameterId), 'Required');
    }
    if (!formula?.definition || formula.definition.dependencies?.some((dep) =>
      dep.source !== 'constant' && dep.sourceType !== 'constant' &&
      !bindings.some((b) => b.variable === dep.variable &&
        (b.parameterId || ['cross-service', 'required-measurement'].includes(b.sourceType)))
    )) {
      for (const item of rows) if (!locks.has(item.parameterDefId)) locks.set(item.parameterDefId, 'Required');
    }
  }
  return locks;
}

function selectCbcParameters(ids, services, items) {
  if (!ids) return;
  const service = services.find(isCbc);
  const rows = items.filter((row) => row.bookedServiceId === service?.serviceId);
  const selected = new Set(ids);
  if (!service || !selected.size || ids.some((id) => !service.parameterDefIds.includes(id)) ||
      [...bookingLocks(rows).keys()].some((id) => !selected.has(id))) {
    throw ApiError.badRequest('CBC selection is invalid or missing required parameters. Refresh and select CBC again.');
  }
  service.parameterDefIds = service.parameterDefIds.filter((id) => selected.has(id));
  service.parameterCount = service.parameterDefIds.length;
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].bookedServiceId === service.serviceId && !selected.has(items[i].parameterDefId)) items.splice(i, 1);
  }
  items.forEach((item, index) => { item.displayOrder = index; });
}

module.exports = { isCbc, bookingLocks, selectCbcParameters };
