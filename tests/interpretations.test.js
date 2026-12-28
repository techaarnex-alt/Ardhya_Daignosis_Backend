const test = require('node:test');
const assert = require('node:assert/strict');
const Report = require('../src/models/Report');
const Laboratory = require('../src/models/Laboratory');
const TestGroup = require('../src/models/TestGroup');
const validateFinalResults = require('../src/services/finalResults');
const { applyNotes, keyFor, master, snapshots } = require('../src/services/interpretations');
const { clean } = require('../src/utils/interpretationHtml');

test('bookings snapshot a default and keep patient and catalogue edits independent', () => {
  const catalogue = { [keyFor('test')]: { templates: [{
    templateId: 'template', heading: 'Interpretation', order: 0, value: 'Original\ntext', visible: true,
  }] } };
  const book = serviceId => new Report({ interpretations: snapshots(catalogue, {
    serviceId, bookableTestId: 'test', name: 'Example',
  }) });
  const first = book('first');
  const second = book('second');
  assert.notEqual(String(first.interpretations[0]._id), String(second.interpretations[0]._id));
  const note = { reportItemId: String(first.interpretations[0]._id), value: '<p><strong>Edited</strong></p>',
    contentFormat: 'html', reviewed: false, showTextRemark: true };
  assert.throws(() => applyNotes(first, [note]), /Refresh/);
  assert.throws(() => applyNotes(second, [note], 1), /does not belong/);
  applyNotes(first, [note], 1);
  assert.throws(() => validateFinalResults(first), /Review visible/);
  applyNotes(first, [{ ...note, reviewed: true }], 1);
  validateFinalResults(first);
  assert.equal(second.interpretations[0].value, 'Original\ntext');
  catalogue[keyFor('test')].templates[0].value = 'Future default';
  assert.equal(book('third').interpretations[0].value, 'Future default');
  assert.equal(first.interpretations[0].value, note.value);
});

test('interpretation sanitizer retains safe tables and removes unsafe or empty content', () => {
  assert.equal(clean('<script>alert(1)</script><p>&nbsp;</p>', 'html'), '');
  const html = clean('<table><tr><td onclick="bad()">Text<a href="javascript:bad()">Link</a></td></tr></table>', 'html');
  assert.match(html, /<table><tr><td>Text<a>Link<\/a><\/td><\/tr><\/table>/);
  assert.throws(() => clean('<table><tr><td colspan="33">Text</td></tr></table>', 'html'), /Invalid interpretation table/);
  assert.throws(() => clean('é'.repeat(100001), 'plain'), /exceeds 200 KB/);
});

test('catalogue defaults reuse the server template ID and reject stale revisions', async context => {
  const labId = '507f1f77bcf86cd799439011';
  const testId = 'example';
  let stored = {};
  const key = keyFor(testId);
  context.mock.method(TestGroup, 'find', () => ({
    lean: async () => [{ tests: [{ id: testId, name: 'Example' }] }],
  }));
  context.mock.method(Laboratory, 'findById', id => {
    assert.equal(id, labId);
    const query = { select: () => query, session: () => query, lean: async () => ({ interpretationDefaults: stored }) };
    return query;
  });
  context.mock.method(Laboratory, 'updateOne', async (query, update) => {
    assert.equal(query._id, labId);
    assert.deepEqual(query[`interpretationDefaults.${key}.revision`], stored[key]?.revision || { $exists: false });
    stored = { ...stored, [key]: update.$set[`interpretationDefaults.${key}`] };
    return { modifiedCount: 1 };
  });
  const created = await master(labId, testId, {
    revision: 0, templates: [{ heading: 'A note', value: 'Original', visible: true }],
  });
  const updated = await master(labId, testId, {
    ...created, templates: [{ ...created.templates[0], value: 'New default' }],
  });
  assert.equal(updated.templates[0].templateId, created.templates[0].templateId);
  assert.equal((await master(labId, testId)).templates[0].value, 'New default');
  await assert.rejects(master(labId, testId, created), /Interpretation defaults changed/);
});
