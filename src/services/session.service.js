const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const env = require('../config/env');
const AuthSession = require('../models/AuthSession');
const Laboratory = require('../models/Laboratory');
const User = require('../models/User');
const ApiError = require('../utils/ApiError');
const { ALL_ROLES } = require('../constants/roles');

const lifetimeMs = 7 * 24 * 60 * 60 * 1000;
const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('base64url');
const passwordVersion = (user) => crypto.createHmac('sha256', env.JWT_SECRET).update(user.password).digest('hex');
const expired = () => ApiError.unauthorized('Your session has expired. Sign in again.', 'SESSION_EXPIRED');
const validSession = (now) => ({
  revokedAt: null,
  expiresAt: { $gt: now },
  lastActivityAt: { $gt: new Date(now.getTime() - env.SESSION_IDLE_MS) },
});
const revokeReusedToken = (refreshHash, now) =>
  AuthSession.updateOne({ previousHashes: refreshHash, revokedAt: null }, { $set: { revokedAt: now } });

const accountAllowed = (user) => user?.isActive && ALL_ROLES.includes(user.role) &&
  Laboratory.exists({ _id: user.laboratoryId, isActive: true });
const accountKey = (user) => [user._id, user.laboratoryId?._id || user.laboratoryId, user.role].join(':');

const issue = (user, session, refreshToken) => ({
  token: jwt.sign({ id: String(user._id), sid: String(session._id), type: 'access' },
    env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '15m', jwtid: crypto.randomUUID() }),
  accountKey: accountKey(user),
  refreshToken,
  expiresAt: session.expiresAt,
});

async function create(user) {
  if (!await accountAllowed(user)) throw expired();
  const refreshToken = newToken();
  const now = new Date();
  const session = await AuthSession.create({
    userId: user._id,
    laboratoryId: user.laboratoryId,
    role: user.role,
    passwordVersion: passwordVersion(user),
    refreshHash: hash(refreshToken),
    lastActivityAt: now,
    expiresAt: new Date(now.getTime() + lifetimeMs),
  });
  return issue(user, session, refreshToken);
}

async function validateAccount(session) {
  const user = await User.findById(session.userId).select('+password');
  if (!await accountAllowed(user) || user.role !== session.role ||
      String(user.laboratoryId) !== String(session.laboratoryId) ||
      passwordVersion(user) !== session.passwordVersion) {
    await AuthSession.updateOne({ _id: session._id }, { $set: { revokedAt: new Date() } });
    throw expired();
  }
  return user;
}

async function authenticate(token, touch = true) {
  let claims;
  try {
    claims = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      throw ApiError.unauthorized('Access token expired', 'ACCESS_TOKEN_EXPIRED');
    }
    throw expired();
  }
  if (claims.type !== 'access' || !claims.sid || !claims.id) throw expired();
  const now = new Date();
  const filter = { _id: claims.sid, userId: claims.id, ...validSession(now) };
  const session = await AuthSession.findOne(filter);
  if (!session) throw expired();
  const user = await validateAccount(session);
  if (touch) {
    const updated = await AuthSession.updateOne(filter, { $max: { lastActivityAt: now } });
    if (!updated.matchedCount) throw expired();
  }
  return { user, session };
}

async function refresh(token, { touch = true, expectedAccount } = {}) {
  if (!token) throw expired();
  const now = new Date();
  const refreshHash = hash(token);
  const session = await AuthSession.findOne({ refreshHash, ...validSession(now) });
  if (!session) {
    await revokeReusedToken(refreshHash, now);
    throw expired();
  }
  const user = await validateAccount(session);
  if (expectedAccount && accountKey(user) !== expectedAccount) throw expired();
  const nextToken = newToken();
  const updated = await AuthSession.findOneAndUpdate(
    { _id: session._id, refreshHash, ...validSession(now) },
    { $set: { refreshHash: hash(nextToken) }, $push: { previousHashes: refreshHash },
      ...(touch ? { $max: { lastActivityAt: now } } : {}) },
    { returnDocument: 'after' }
  );
  if (!updated) {
    await revokeReusedToken(refreshHash, now);
    throw expired();
  }
  return issue(user, updated, nextToken);
}

async function revoke(token) {
  if (!token) return null;
  const tokenHash = hash(token);
  const session = await AuthSession.findOneAndUpdate(
    { $or: [{ refreshHash: tokenHash }, { previousHashes: tokenHash }], revokedAt: null },
    { $set: { revokedAt: new Date() } }
  );
  return session ? User.findById(session.userId) : null;
}

const revokeAll = (userId) =>
  AuthSession.updateMany({ userId, revokedAt: null }, { $set: { revokedAt: new Date() } });

module.exports = { accountKey, create, authenticate, refresh, revoke, revokeAll };
