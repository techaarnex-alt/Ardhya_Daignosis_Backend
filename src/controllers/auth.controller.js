const catchAsync = require('../utils/catchAsync');
const { sendSuccess } = require('../utils/response');
const authService = require('../services/auth.service');
const env = require('../config/env');
const { COOKIE_NAME, parseCookies } = require('../middlewares/auth');
const sessions = require('../services/session.service');

const cookieOptions = {
  httpOnly: true,
  sameSite: 'lax',
  secure: env.NODE_ENV === 'production',
  path: '/api/v1/auth',
};
const refreshCookie = (req) => parseCookies(req.headers.cookie)[COOKIE_NAME];

const sendSession = (res, message, result) => {
  const { refreshToken, expiresAt, ...body } = result;
  res.set('Cache-Control', 'no-store');
  res.cookie(COOKIE_NAME, refreshToken, {
    ...cookieOptions,
    maxAge: Math.max(0, expiresAt.getTime() - Date.now()),
  });
  return sendSuccess(res, 200, message, body);
};

const login = catchAsync(async (req, res) => {
  const { username, email, password, expectedAccount } = req.body;
  const identifier = username || email;
  const result = await authService.login(identifier, password, req, expectedAccount);
  await sessions.revoke(refreshCookie(req));
  res.clearCookie('aradhya_token', { ...cookieOptions, path: '/' });
  return sendSession(res, 'Login successful', result);
});

const getMe = catchAsync(async (req, res) => {
  const result = await authService.getMe(req.user._id);
  return sendSuccess(res, 200, 'User profile retrieved successfully', result);
});

const updateProfile = catchAsync(async (req, res) => {
  const result = await authService.updateProfile(req.user._id, req.body, req);
  return sendSuccess(res, 200, 'User profile updated successfully', result);
});

const forgetPassword = catchAsync(async (req, res) => {
  const { email, username } = req.body;
  const result = await authService.forgetPassword({ email, username }, req);
  return sendSuccess(res, 200, 'Password reset OTP generated and sent successfully', result);
});

const resetPassword = catchAsync(async (req, res) => {
  const { oldPassword, newPassword, confirmPassword, email, username, otp } = req.body;

  if (oldPassword || (req.user && !otp)) {
    const result = await authService.resetPasswordLoggedIn({
      oldPassword,
      newPassword,
      confirmPassword,
      reqUser: req.user,
    }, req);
    return sendSuccess(res, 200, 'Password has been reset successfully.', result);
  }

  // Otherwise, fallback to OTP-based reset (forget password flow)
  const result = await authService.resetPassword({ email, username, otp, newPassword }, req);
  return sendSuccess(res, 200, 'Password has been reset successfully. You can now login with your new password.', result);
});

const refresh = catchAsync(async (req, res) =>
  sendSession(res, 'Session refreshed', await sessions.refresh(refreshCookie(req), {
    touch: req.body?.background !== true,
    expectedAccount: req.body?.expectedAccount,
  })));

const session = catchAsync(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  return sendSuccess(res, 200, 'Session active', {
    expiresAt: req.authSession.expiresAt,
    user: await authService.getMe(req.user._id),
  });
});

const logout = catchAsync(async (req, res) => {
  const user = await sessions.revoke(refreshCookie(req));
  const result = await authService.logout(user, req);
  res.clearCookie(COOKIE_NAME, cookieOptions);
  return sendSuccess(res, 200, 'Logged out successfully', result);
});

const logoutAll = catchAsync(async (req, res) => {
  await sessions.revokeAll(req.user._id);
  res.clearCookie(COOKIE_NAME, cookieOptions);
  return sendSuccess(res, 200, 'Logged out on all devices', {});
});

module.exports = {
  login, refresh, logout, logoutAll, getMe, session, updateProfile, forgetPassword, resetPassword,
};
