import pg from 'pg';

// Creates a clean test database from scratch and applies every migration, so each test run
// also proves that a brand-new install works.
export default async function setup() {
  const testUrl = process.env.TEST_DATABASE_URL || 'postgres://postgres:postgres@127.0.0.1:5432/autoparts_test';
  const adminUrl = process.env.ADMIN_DATABASE_URL || testUrl.replace(/\/[^/]+$/, '/postgres');
  const dbName = new URL(testUrl).pathname.slice(1);
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  await admin.query(`CREATE DATABASE "${dbName}"`);
  await admin.end();
  process.env.DATABASE_URL = testUrl;
  const { migrate } = await import('../src/scripts/migrate.js');
  await migrate({ log: () => {} });
  const { closePool } = await import('../src/db.js');
  await closePool();
}
