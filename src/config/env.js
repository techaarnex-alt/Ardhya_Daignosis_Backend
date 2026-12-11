const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const env = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  PORT: parseInt(process.env.PORT, 10) || 5000,
  MONGODB_URI: process.env.MONGODB_URI || 'mongodb://localhost:27017/cell_cited',
  JWT_SECRET: process.env.JWT_SECRET || 'cell_cited_fallback_secret_key_change_in_production',
  SESSION_IDLE_MS: Number(process.env.SESSION_IDLE_MINUTES || 30) * 60 * 1000,
  CLIENT_URL: process.env.CLIENT_URL ? process.env.CLIENT_URL.split(',').map((url) => url.trim()) : ['http://localhost:5173', 'http://localhost:3000'],
  EMAILJS_SERVICE_ID: process.env.EMAILJS_SERVICE_ID || '',
  EMAILJS_TEMPLATE_ID: process.env.EMAILJS_TEMPLATE_ID || '',
  EMAILJS_PUBLIC_KEY: process.env.EMAILJS_PUBLIC_KEY || process.env.EMAILJS_USER_ID || '',
  EMAILJS_PRIVATE_KEY: process.env.EMAILJS_PRIVATE_KEY || process.env.EMAILJS_ACCESS_TOKEN || '',
  ADL_LABORATORY_ID: process.env.ADL_LABORATORY_ID || '6b0ff9a78fcd3b977bb94e4c',
  CATALOGUE_LABORATORY_ID: process.env.CATALOGUE_LABORATORY_ID || '6afea89e3c0b9ae4477e9de8',
};

if (env.NODE_ENV === 'production' && (!process.env.JWT_SECRET || env.JWT_SECRET.length < 32)) {
  throw new Error('JWT_SECRET must contain at least 32 characters in production');
}
if (!Number.isSafeInteger(env.SESSION_IDLE_MS) || env.SESSION_IDLE_MS <= 0) {
  throw new Error('SESSION_IDLE_MINUTES must specify a positive duration');
}

module.exports = env;
