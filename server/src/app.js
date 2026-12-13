import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import pinoHttp from 'pino-http';
import { loadConfig } from './config.js';
import { logger } from './logger.js';
import { AppError, fromPgError } from './errors.js';
import { query } from './db.js';
import { loadSession, csrfGuard, requireAuth } from './middleware/auth.js';
import authRoutes from './routes/auth.js';
import teamRoutes from './routes/team.js';
import settingsRoutes from './routes/settings.js';
import auditRoutes from './routes/audit.js';
import productRoutes from './routes/products.js';
import categoryRoutes from './routes/categories.js';
import stockRoutes from './routes/stock.js';
import customerRoutes from './routes/customers.js';
import supplierRoutes from './routes/suppliers.js';
import saleRoutes from './routes/sales.js';
import purchaseRoutes from './routes/purchases.js';
import returnRoutes from './routes/returns.js';
import reportRoutes from './routes/reports.js';
import backupRoutes from './routes/backup.js';
import paymentRoutes from './routes/payments.js';

// Express 4 does not catch rejected promises from async handlers; wrap every handler once.
function wrapAsync(router) {
  for (const layer of router.stack ?? []) {
    if (layer.route) for (const l of layer.route.stack) { const h = l.handle; if (h.length <= 3) l.handle = (req, res, next) => Promise.resolve(h(req, res, next)).catch(next); }
    else if (layer.handle?.stack) wrapAsync(layer.handle);
  }
  return router;
}

export function mountRoutes(api) {
  const mods = [
    ['/auth', authRoutes], ['/team', teamRoutes], ['/settings', settingsRoutes], ['/audit', auditRoutes],
    ['/products', productRoutes], ['/categories', categoryRoutes], ['/stock', stockRoutes], ['/customers', customerRoutes],
    ['/suppliers', supplierRoutes], ['/sales', saleRoutes], ['/purchases', purchaseRoutes], ['/returns', returnRoutes],
    ['/reports', reportRoutes], ['/backup', backupRoutes], ['/payments', paymentRoutes],
  ];
  for (const [p, router] of mods) api.use(p, wrapAsync(router));
}

export async function createApp() {
  const cfg = loadConfig();
  const app = express();
  if (cfg.trustProxy) app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:'], fontSrc: ["'self'", 'data:'], objectSrc: ["'none'"], frameAncestors: ["'none'"] } } }));
  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/api/health' }, customLogLevel: (_r, res, err) => (err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info') }));
  app.use(cookieParser());
  app.use(express.json({ limit: '1mb', type: (req) => !req.url.startsWith('/api/backup/restore') && /json/.test(req.headers['content-type'] || '') }));

  const api = express.Router();
  api.get('/health', async (_req, res) => { await query('SELECT 1'); res.json({ ok: true }); });
  api.use(loadSession);
  api.use(csrfGuard);
  // everything except the public auth endpoints requires a session
  api.use((req, res, next) => {
    const open = ['/auth/login', '/auth/accept', '/auth/logout', '/auth/me'];
    if (open.includes(req.path) || req.path.startsWith('/auth/invite/')) return next();
    return requireAuth(req, res, next);
  });
  mountRoutes(api);
  api.use((_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found' } }));
  app.use('/api', api);

  if (cfg.serveClient) {
    const dist = cfg.clientDist ? path.resolve(cfg.clientDist) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');
    if (!fs.existsSync(path.join(dist, 'index.html'))) logger.error(`SERVE_CLIENT is on but ${dist}/index.html does not exist. Run "npm run build" first.`);
    else {
      app.use(express.static(dist, { index: false, maxAge: '1h' }));
      app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
    }
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    const e = err instanceof AppError ? err : fromPgError(err) || (err.type === 'entity.parse.failed' ? new AppError(400, 'BAD_JSON', 'Invalid request body') : null);
    if (e) {
      if (e.status >= 500) req.log?.error({ err }, 'request failed');
      return res.status(e.status).json({ error: { code: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) } });
    }
    req.log?.error({ err }, 'unhandled error');
    res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.' } });
  });
  return app;
}
