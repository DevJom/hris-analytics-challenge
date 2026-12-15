import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it.each(['', 'invalid'])('rejects a missing or malformed key before listening', (key) => {
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    env: { ...process.env, PII_ENCRYPTION_KEY: key, JWT_SECRET: 'test-only', PORT: '0' },
    timeout: 8000, encoding: 'utf8',
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Personal information key is missing or invalid');
  expect(result.stdout).not.toContain('API listening');
}, 10000);

it.each(['', 'invalid'])('rejects invalid key "%s" before migration connects', (key) => {
  const result = spawnSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: 'postgresql://localhost:1/test', PII_ENCRYPTION_KEY: key },
    timeout: 8000, encoding: 'utf8',
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(key ? 'PII_ENCRYPTION_KEY must be 64 hex' : 'PII_ENCRYPTION_KEY is required');
}, 10000);
