import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const TEST_DB = process.env.TEST_DATABASE_URL || 'postgres://postgres:postgres@127.0.0.1:5432/autoparts_test';
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test-setup.js'],
    globalSetup: ['../server/tests/globalSetup.js'],
    include: ['src/**/*.test.{js,jsx}'],
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 30000,
    css: false,
    env: { NODE_ENV: 'test', DATABASE_URL: TEST_DB, LOGIN_RATE_LIMIT: '1000', APP_URL: 'http://localhost:5173', BACKUP_DIR: './.test-backups' },
  },
});
