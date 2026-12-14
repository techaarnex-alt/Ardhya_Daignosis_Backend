const assert = require('node:assert/strict');
const { test } = require('node:test');
const { selectCbcParameters } = require('../src/services/cbcBooking');

test('CBC keeps calculated rows and inputs while omitting unchecked rows only from CBC', () => {
  const service = { serviceId: 'cbc', name: 'Complete Blood Count', parameterDefIds: ['a','b','c'] };
  const items = service.parameterDefIds.map(parameterDefId => ({ bookedServiceId: 'cbc', parameterDefId }));
  items[2].formulaSnapshot = { definition: { dependencies: [{variable:'x'}] }, bindings: [{variable:'x', parameterId:'a'}] };
  items.push({ bookedServiceId: 'other', parameterDefId: 'b' });
  for (const ids of [['a'], ['c'], ['a','c','unknown']]) {
    assert.throws(() => selectCbcParameters(ids, [service], items), /CBC selection/);
  }
  selectCbcParameters(['a','c'], [service], items);
  assert.deepEqual(items.map(row => row.parameterDefId), ['a','c','b']);
  assert.deepEqual(service.parameterDefIds, ['a','c']);
  assert.equal(service.parameterCount, 2);
});
