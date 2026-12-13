import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { logger } from './logger.js';
import { migrate } from './scripts/migrate.js';
import { closePool } from './db.js';

const cfg = loadConfig();
if (process.env.AUTO_MIGRATE !== 'false') await migrate({ log: (m) => logger.info(m) });
const app = await createApp();
const server = app.listen(cfg.port, () => logger.info(`AutoParts Manager API listening on :${cfg.port} (${cfg.nodeEnv})`));

const stop = (sig) => () => {
  logger.info(`${sig} received, shutting down`);
  server.close(async () => { await closePool(); process.exit(0); });
  setTimeout(() => process.exit(1), 10_000).unref();
};
process.on('SIGTERM', stop('SIGTERM'));
process.on('SIGINT', stop('SIGINT'));
process.on('unhandledRejection', (e) => logger.error({ err: e }, 'unhandledRejection'));
