const jwt = require('jsonwebtoken');
const env = require('../config/env');
const ApiError = require('../utils/ApiError');
const ERROR_CODES = require('../constants/errorCodes');
const User = require('../models/User');

const COOKIE_NAME = 'aradhya_token';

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
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[COOKIE_NAME]) return cookies[COOKIE_NAME];
  return null;
};

const authenticate = async (req, res, next) => {
  try {
    const token = extractToken(req);

    if (!token) {
      return next(ApiError.unauthorized('Authentication token is required', ERROR_CODES.UNAUTHORIZED));
    }

    let decoded;
    try {
      decoded = jwt.verify(token, env.JWT_SECRET);
    } catch (err) {
      if (err.name === 'TokenExpiredError') {
        return next(ApiError.unauthorized('Token has expired, please log in again', ERROR_CODES.UNAUTHORIZED));
      }
      return next(ApiError.unauthorized('Invalid authentication token', ERROR_CODES.UNAUTHORIZED));
    }

    const user = await User.findById(decoded.id).select('+password');
    if (!user || !user.isActive) {
      return next(ApiError.unauthorized('User account not found or deactivated', ERROR_CODES.UNAUTHORIZED));
    }

    req.user = user;
    req.laboratoryId = user.laboratoryId;
    next();
  } catch (error) {
    next(error);
  }
};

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

const optionalAuth = async (req, res, next) => {
  try {
    const token = extractToken(req);
    if (token) {
      const decoded = jwt.verify(token, env.JWT_SECRET);
      const user = await User.findById(decoded.id);
      if (user && user.isActive) {
        req.user = user;
        req.laboratoryId = user.laboratoryId;
      }
    }
  } catch (_) {
    // Proceed without throwing for optional auth (e.g., logout with expired token)
  }
  next();
};

module.exports = {
  COOKIE_NAME,
  extractToken,
  authenticate,
  authorize,
  optionalAuth,
};
