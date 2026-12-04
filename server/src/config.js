// All runtime configuration lives here. Every value can be overridden with an
// environment variable, and tests pass overrides straight into createApp().
const env = process.env;
const isProd = env.NODE_ENV === 'production';

export const defaultConfig = {
  env: env.NODE_ENV || 'development',
  port: Number(env.PORT) || 4000,
  dbFile: env.DB_FILE || './data/crm.db',
  // Sessions: sliding idle timeout plus a hard absolute lifetime.
  sessionIdleMs: (Number(env.SESSION_IDLE_MIN) || 30) * 60_000,
  sessionAbsoluteMs: (Number(env.SESSION_ABSOLUTE_HOURS) || 8) * 3_600_000,
  cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : isProd,
  // Extra browser origins allowed to call the API (same-origin is always allowed).
  allowedOrigins: (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
  trustProxy: env.TRUST_PROXY === 'true',
  // Login brute-force protection.
  maxFailedLogins: 5,
  lockoutMs: 15 * 60_000,
  rateLimit: env.NODE_ENV !== 'test',
  loginRateLimitPerWindow: 100,
  apiRateLimitPerMinute: 900,
  // scrypt cost (N). Stored inside every hash, so it can be raised later without breaking old hashes.
  scryptN: Number(env.SCRYPT_N) || 16384,
  serveClient: true,
  reportTzName: env.REPORT_TZ_NAME || 'Asia/Kolkata',
  reportTzOffsetMin: env.REPORT_TZ_OFFSET_MIN !== undefined ? Number(env.REPORT_TZ_OFFSET_MIN) : 330,
};
