import 'dotenv/config';

const int = (name, def) => {
  const v = process.env[name];
  if (v === undefined || v === '') return def;
  const n = Number.parseInt(v, 10);
  if (Number.isNaN(n)) throw new Error(`${name} must be a number`);
  return n;
};
const str = (name, def = '') => (process.env[name] ?? def).trim();
const list = (name) => str(name).split(',').map((s) => s.trim()).filter(Boolean);

export const config = {
  port: int('PORT', 3000),
  dbPath: str('DB_PATH', './data/sms.db'),
  trustProxy: str('TRUST_PROXY', '0'),

  otpSecret: str('OTP_SECRET'),
  otpLength: int('OTP_LENGTH', 6),
  otpTtlSeconds: int('OTP_TTL_SECONDS', 300),
  otpMaxAttempts: int('OTP_MAX_ATTEMPTS', 5),
  otpResendCooldownSeconds: int('OTP_RESEND_COOLDOWN_SECONDS', 60),
  otpMaxPerPhonePerHour: int('OTP_MAX_PER_PHONE_PER_HOUR', 5),
  otpMaxPerIpPerHour: int('OTP_MAX_PER_IP_PER_HOUR', 10),

  defaultCountryCode: str('DEFAULT_COUNTRY_CODE').replace(/^\+/, ''),
  allowedCountryCodes: list('ALLOWED_COUNTRY_CODES').map((c) => c.replace(/^\+/, '')),

  gateway: str('GATEWAY', 'console'),
  gatewayUrl: str('GATEWAY_URL').replace(/\/+$/, ''),
  gatewayUsername: str('GATEWAY_USERNAME'),
  gatewayPassword: str('GATEWAY_PASSWORD'),
  gatewayTimeoutMs: int('GATEWAY_TIMEOUT_MS', 15000),

  sendIntervalMs: int('SEND_INTERVAL_MS', 3000),
  queuePollMs: int('QUEUE_POLL_MS', 1000),
  maxSendAttempts: int('MAX_SEND_ATTEMPTS', 3),
  maxMessageLength: int('MAX_MESSAGE_LENGTH', 480),
  rateLimitPerMinute: int('RATE_LIMIT_PER_MINUTE', 120),
  messageRetentionDays: int('MESSAGE_RETENTION_DAYS', 30),

  publicUrl: str('PUBLIC_URL').replace(/\/+$/, ''),
  webhookToken: str('WEBHOOK_TOKEN'),
  adminToken: str('ADMIN_TOKEN'),
};

if (!config.otpSecret || config.otpSecret.length < 16) {
  throw new Error('OTP_SECRET is missing or too short (use at least 32 random characters). See .env.example');
}
if (config.adminToken && config.adminToken.length < 24) {
  throw new Error('ADMIN_TOKEN must be at least 24 random characters');
}
if (config.otpLength < 4 || config.otpLength > 8) throw new Error('OTP_LENGTH must be between 4 and 8');
