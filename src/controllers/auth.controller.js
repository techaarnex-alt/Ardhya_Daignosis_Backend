const catchAsync = require('../utils/catchAsync');
const { sendSuccess } = require('../utils/response');
const authService = require('../services/auth.service');
const env = require('../config/env');
const { COOKIE_NAME } = require('../middlewares/auth');

const parseJwtMaxAgeMs = (expiresIn = '1d') => {
  if (typeof expiresIn === 'number') return expiresIn * 1000;
  const match = String(expiresIn).trim().match(/^(\d+)([smhd])$/i);
  if (!match) return 24 * 60 * 60 * 1000;
  const num = Number(match[1]);
  const unit = match[2].toLowerCase();
  const multipliers = { s: 1000, m: 60 * 1000, h: 3600 * 1000, d: 24 * 3600 * 1000 };
  return num * (multipliers[unit] || 24 * 3600 * 1000);
};

const cookieOptions = (withMaxAge = true) => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: env.NODE_ENV === 'production',
  path: '/',
  ...(withMaxAge ? { maxAge: parseJwtMaxAgeMs(env.JWT_EXPIRES_IN) } : {}),
});

const login = catchAsync(async (req, res) => {
  const { username, email, password } = req.body;
  const identifier = username || email;
  const result = await authService.login(identifier, password, req);
  res.cookie(COOKIE_NAME, result.token, cookieOptions(true));
  return sendSuccess(res, 200, 'Login successful', result);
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
  const authHeader = req.headers.authorization;
  const { oldPassword, newPassword, confirmPassword, email, username, otp } = req.body;

  // If user is already logged in (cookie/token present or oldPassword provided without OTP)
  if (oldPassword || (req.user && !otp) || (authHeader && authHeader.startsWith('Bearer ') && !otp)) {
    const result = await authService.resetPasswordLoggedIn({
      authHeader,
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

const logout = catchAsync(async (req, res) => {
  const result = await authService.logout(req.user, req);
  res.clearCookie(COOKIE_NAME, cookieOptions(false));
  return sendSuccess(res, 200, 'Logged out successfully', result);
});

module.exports = {
  login,
  logout,
  getMe,
  updateProfile,
  forgetPassword,
  resetPassword,
};
