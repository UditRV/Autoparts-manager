import { defineConfig } from 'vitest/config';

const TEST_DB = process.env.TEST_DATABASE_URL || 'postgres://postgres:postgres@127.0.0.1:5432/autoparts_test';
export default defineConfig({
  test: {
    environment: 'node',
    globalSetup: ['./tests/globalSetup.js'],
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 30000,
    env: { NODE_ENV: 'test', DATABASE_URL: TEST_DB, LOGIN_RATE_LIMIT: '1000', APP_URL: 'http://localhost:5173', BACKUP_DIR: './tests/.backups' },
  },
});
