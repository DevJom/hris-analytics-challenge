import 'dotenv/config';
import { defineConfig } from 'prisma/config';

const databaseUrl = process.env.DATABASE_URL;
const key = process.env.PII_ENCRYPTION_KEY;
// Fail before Prisma records a failed migration, even on an empty database.
if (process.argv.includes('migrate') && process.argv.includes('deploy') && !key) {
  throw new Error('PII_ENCRYPTION_KEY is required before migrate deploy.');
}
let migrationUrl = databaseUrl;
if (key && !/^[0-9a-fA-F]{64}$/.test(key)) throw new Error('PII_ENCRYPTION_KEY must be 64 hex characters.');
if (databaseUrl && key) {
  const url = new URL(databaseUrl);
  const options = url.searchParams.get('options');
  url.searchParams.set('options', [options, `-c hris.pii_key=${key}`].filter(Boolean).join(' '));
  migrationUrl = url.toString();
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: migrationUrl ?? '',
  },
});
