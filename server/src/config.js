const env = process.env;

function required(name) {
  const v = env[name];
  if (!v) throw new Error(`Missing required environment variable ${name}`);
  return v;
}

export function loadConfig() {
  const nodeEnv = env.NODE_ENV || 'development';
  const isProd = nodeEnv === 'production';
  return {
    nodeEnv,
    isProd,
    port: Number(env.PORT || 4000),
    // No default on purpose: the app must never silently connect with a built-in password.
    databaseUrl: required('DATABASE_URL'),
    appUrl: (env.APP_URL || 'http://localhost:5173').replace(/\/$/, ''),
    timezone: env.APP_TIMEZONE || 'Asia/Kolkata',
    cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : isProd,
    trustProxy: env.TRUST_PROXY === 'true',
    sessionIdleHours: Number(env.SESSION_IDLE_HOURS || 12),
    sessionAbsoluteDays: Number(env.SESSION_ABSOLUTE_DAYS || 7),
    inviteHours: Number(env.INVITE_HOURS || 72),
    backupDir: env.BACKUP_DIR || './backups',
    logLevel: env.LOG_LEVEL || (nodeEnv === 'test' ? 'silent' : 'info'),
    serveClient: env.SERVE_CLIENT ? env.SERVE_CLIENT === 'true' : isProd,
    clientDist: env.CLIENT_DIST || null,
    loginRateLimit: Number(env.LOGIN_RATE_LIMIT || 20),
  };
}
