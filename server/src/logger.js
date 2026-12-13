import pino from 'pino';
import { loadConfig } from './config.js';

export const logger = pino({
  level: loadConfig().logLevel,
  redact: { paths: ['req.headers.cookie', 'req.headers.authorization', 'req.headers["x-csrf-token"]', '*.password', '*.password_hash', '*.token'], censor: '[redacted]' },
});
