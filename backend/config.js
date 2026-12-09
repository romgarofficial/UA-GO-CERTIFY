export class ConfigError extends Error {}

export function getConfig() {
  const { MONGODB_URI, APP_SECRET, APP_ORIGIN } = process.env;
  const required = ['MONGODB_URI', 'APP_SECRET', 'APP_ORIGIN'];
  const missing = required
    .filter((name) => !process.env[name]);
  if (missing.length) {
    throw new ConfigError(`Missing server configuration: ${missing.join(', ')}`);
  }
  if (Buffer.byteLength(APP_SECRET) < 32) {
    throw new ConfigError('APP_SECRET must be at least 32 bytes.');
  }
  let origin;
  try {
    origin = new URL(APP_ORIGIN);
  } catch {
    throw new ConfigError('APP_ORIGIN must be a valid origin URL.');
  }
  if (!['http:', 'https:'].includes(origin.protocol) || origin.origin !== APP_ORIGIN) {
    throw new ConfigError('APP_ORIGIN must be an HTTP(S) origin without a path or trailing slash.');
  }
  if (process.env.NODE_ENV === 'production' && origin.protocol !== 'https:') {
    throw new ConfigError('APP_ORIGIN must use HTTPS in production.');
  }
  return {
    mongoUri: MONGODB_URI,
    secret: APP_SECRET,
    origin: APP_ORIGIN,
    secureCookie: process.env.NODE_ENV === 'production',
  };
}
