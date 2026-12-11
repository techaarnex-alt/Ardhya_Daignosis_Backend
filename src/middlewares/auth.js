const ApiError = require('../utils/ApiError');
const ERROR_CODES = require('../constants/errorCodes');
const sessions = require('../services/session.service');

const COOKIE_NAME = 'aradhya_refresh';

const parseCookies = (cookieHeader = '') => {
  const cookies = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }
  return cookies;
};

const extractToken = (req) => {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.split(' ')[1];
    if (bearer && bearer !== 'null' && bearer !== 'undefined') return bearer;
  }
  return null;
};

const authenticateRequest = async (req, res, next, touch) => {
  try {
    const token = extractToken(req);

    if (!token) {
      return next(ApiError.unauthorized('Authentication token is required', ERROR_CODES.UNAUTHORIZED));
    }

    const { user, session } = await sessions.authenticate(token, touch);
    req.user = user;
    req.authSession = session;
    req.laboratoryId = user.laboratoryId;
    res.set('Cache-Control', 'no-store');
    next();
  } catch (error) {
    next(error);
  }
};

const authenticate = (req, res, next) => authenticateRequest(req, res, next, true);
const authenticatePassive = (req, res, next) => authenticateRequest(req, res, next, false);

const authorize = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user) {
      return next(ApiError.unauthorized('User not authenticated'));
    }

    if (allowedRoles.length && !allowedRoles.includes(req.user.role)) {
      return next(
        ApiError.forbidden(
          `User with role '${req.user.role}' is not authorized to access this resource`,
          ERROR_CODES.FORBIDDEN
        )
      );
    }

    next();
  };
};

const optionalAuth = (req, res, next) =>
  extractToken(req) ? authenticate(req, res, next) : next();

module.exports = {
  COOKIE_NAME,
  parseCookies,
  extractToken,
  authenticate,
  authenticatePassive,
  authorize,
  optionalAuth,
};
