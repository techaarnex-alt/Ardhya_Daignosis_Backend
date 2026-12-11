const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const mongoose = require('mongoose');
const request = require('supertest');
const jwt = require('jsonwebtoken');

const productionCookies = process.env.AUTH_TEST_PRODUCTION === '1';
process.env.NODE_ENV = productionCookies ? 'production' : 'test';
if (productionCookies) process.env.JWT_SECRET = randomUUID() + randomUUID();
process.env.CLIENT_URL = 'http://localhost:5173';
const app = require('../src/app');
const env = require('../src/config/env');
const AuthSession = require('../src/models/AuthSession');
const Laboratory = require('../src/models/Laboratory');
const User = require('../src/models/User');
const Patient = require('../src/models/Patient');
const Report = require('../src/models/Report');
const Invoice = require('../src/models/Invoice');
const TestGroup = require('../src/models/TestGroup');

const mongoUri = process.env.AUTH_TEST_MONGO_URI;
const path = '/api/v1/auth';
const credentials = { username: 'session-test', password: 'test-password-123' };
const origin = 'http://localhost:5173';
const cookieOf = (response) => response.headers['set-cookie']
  .find((cookie) => cookie.startsWith('aradhya_refresh=')).split(';')[0];
const bearer = (token) => 'Bearer ' + token;
const expire = (token) => {
  const { id, sid, type } = jwt.decode(token);
  return jwt.sign({ id, sid, type }, env.JWT_SECRET, { expiresIn: -1 });
};

test('HTTP authentication lifecycle with MongoDB', { skip: !mongoUri }, async (t) => {
  const dbName = 'aradhya_auth_test_' + randomUUID().replaceAll('-', '');
  await mongoose.connect(mongoUri, { dbName, serverSelectionTimeoutMS: 3000 });
  t.after(async () => {
    try {
      await mongoose.connection.dropDatabase();
    } finally {
      await mongoose.disconnect();
    }
  });
  await AuthSession.createIndexes();
  const lab = await Laboratory.create({ name: 'Session Test Lab', code: 'TEST', address: 'Test' });
  const user = await User.create({ ...credentials, name: 'Session Test', laboratoryId: lab._id, role: 'technician' });

  const login = () => request(app).post(path + '/login').set('Origin', origin)
    .set('X-Session-Request', '1').send(credentials).expect(200);
  const refresh = (cookie, body = {}) => request(app).post(path + '/refresh')
    .set('Origin', origin).set('X-Session-Request', '1').set('Cookie', cookie).send(body);
  const getSession = (token) => request(app).get(path + '/session').set('Authorization', bearer(token));

  await request(app).post(path + '/login').set('Origin', 'https://untrusted.invalid')
    .set('X-Session-Request', '1').send(credentials).expect(403);
  await request(app).post(path + '/login').set('Origin', origin).send(credentials).expect(403);
  const first = await login();
  assert.equal(first.headers['access-control-allow-origin'], origin);
  const cookieHeader = first.headers['set-cookie'].find((cookie) => cookie.startsWith('aradhya_refresh='));
  assert.match(cookieHeader, /Path=\/api\/v1\/auth/);
  assert.match(cookieHeader, /HttpOnly/);
  assert.match(cookieHeader, /SameSite=Lax/);
  assert.equal(cookieHeader.includes('; Secure'), productionCookies);
  assert.equal(first.body.data.refreshToken, undefined);
  const token = first.body.data.token;
  const { sid, exp, iat } = jwt.decode(token);
  assert.equal(exp - iat, 900);
  const stored = await AuthSession.findById(sid);
  assert.match(stored.refreshHash, /^[0-9a-f]{64}$/);
  assert.equal(await AuthSession.countDocuments({ refreshHash: cookieOf(first).split('=')[1] }), 0);
  await getSession(token).expect(200);
  await request(app).get(path + '/me').set('Cookie', cookieOf(first)).expect(401);
  await request(app).patch('/api/v1/laboratory').set('Authorization', bearer(token)).send({}).expect(403);

  const expired = expire(token);
  await getSession(expired).expect(401).expect((res) => {
    assert.equal(res.body.error.code, 'ACCESS_TOKEN_EXPIRED');
  });
  const beforePassive = (await AuthSession.findById(sid)).lastActivityAt;
  const restored = await refresh(cookieOf(first), { background: true }).expect(200);
  assert.deepEqual((await AuthSession.findById(sid)).lastActivityAt, beforePassive);
  assert.notEqual(cookieOf(first), cookieOf(restored));
  await getSession(restored.body.data.token).expect(200);
  const patient = await Patient.create({
    laboratoryId: lab._id, patientNumber: 'TEST-P1', name: 'Test Patient', age: 30, gender: 'Other',
  });
  const report = await Report.create({
    laboratoryId: lab._id, patientId: patient._id, reportNumber: 'TEST-R1',
    patientSnapshot: { name: patient.name, age: patient.age, gender: patient.gender },
    items: [{ testNameSnapshot: 'Test Result' }], fee: 100,
  });
  const saveDraft = (accessToken) => request(app).patch('/api/v1/reports/' + report.id + '/results')
    .set('Authorization', bearer(accessToken))
    .send({ expectedVersion: 1, items: [{ reportItemId: report.items[0].id, value: '41' }] });
  await saveDraft(expired).expect(401);
  assert.equal((await Report.findById(report.id)).version, 1);
  await saveDraft(restored.body.data.token).expect(200);
  const saved = await Report.findById(report.id);
  assert.equal(saved.version, 2);
  assert.equal(saved.items[0].value, '41');
  await refresh(cookieOf(first)).expect(401);
  await getSession(restored.body.data.token).expect(401);

  const idle = await login();
  const idleId = jwt.decode(idle.body.data.token).sid;
  await AuthSession.updateOne({ _id: idleId }, { lastActivityAt: new Date(Date.now() - env.SESSION_IDLE_MS - 1000) });
  await refresh(cookieOf(idle)).expect(401);
  const ended = await login();
  await AuthSession.updateOne({ _id: jwt.decode(ended.body.data.token).sid }, { expiresAt: new Date(Date.now() - 1000) });
  await refresh(cookieOf(ended)).expect(401);

  const one = await login();
  const two = await login();
  await request(app).post(path + '/logout').set('Cookie', cookieOf(one)).expect(200);
  await getSession(one.body.data.token).expect(401);
  await getSession(two.body.data.token).expect(200);
  const three = await login();
  await request(app).post(path + '/logout-all').set('Authorization', bearer(two.body.data.token)).expect(200);
  await getSession(three.body.data.token).expect(401);

  const changed = await login();
  await User.updateOne({ _id: user._id }, { role: 'administrator' });
  await refresh(cookieOf(changed)).expect(401);
  assert.ok((await AuthSession.findById(jwt.decode(changed.body.data.token).sid)).revokedAt);

  const admin = await login();
  const createInvoice = (accessToken) => request(app).post('/api/v1/invoices')
    .set('Authorization', bearer(accessToken)).send({ reportId: report.id });
  await createInvoice(expire(admin.body.data.token)).expect(401);
  assert.equal(await Invoice.countDocuments({ reportId: report.id }), 0);
  const renewed = await refresh(cookieOf(admin)).expect(200);
  const invoice = await createInvoice(renewed.body.data.token).expect(201);
  const repeatedInvoice = await createInvoice(renewed.body.data.token).expect(201);
  assert.equal(invoice.body.data._id, repeatedInvoice.body.data._id);
  assert.equal(await Invoice.countDocuments({ reportId: report.id }), 1);

  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  await t.test('booking and payment are executed once after refresh', { skip: !hello.setName }, async () => {
    await TestGroup.create({
      laboratoryId: lab._id,
      name: 'Test Category',
      tests: [{ id: 'test-investigation', name: 'Test Investigation', testType: 'single_parameter',
        orderable: true, status: 'matched', rate: 100 }],
    });
    const book = (accessToken) => request(app).post('/api/v1/reports')
      .set('Authorization', bearer(accessToken))
      .send({ patientId: patient.id, bookableTestIds: ['test-investigation'] });
    const payment = (accessToken) => request(app).post('/api/v1/invoices/' + invoice.body.data._id + '/payments')
      .set('Authorization', bearer(accessToken)).send({ amount: 25 });
    await book(expire(renewed.body.data.token)).expect(401);
    await payment(expire(renewed.body.data.token)).expect(401);
    assert.equal(await Report.countDocuments({ patientId: patient.id }), 1);
    assert.equal((await Invoice.findById(invoice.body.data._id)).paid, 0);
    const fresh = await refresh(cookieOf(renewed)).expect(200);
    await book(fresh.body.data.token).expect(201);
    await payment(fresh.body.data.token).expect(201);
    assert.equal(await Report.countDocuments({ patientId: patient.id }), 2);
    assert.equal((await Invoice.findById(invoice.body.data._id)).paid, 25);
  });
});
