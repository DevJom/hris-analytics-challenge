import 'dotenv/config';
import { defineConfig } from 'prisma/config';

const databaseUrl = process.env.DATABASE_URL;
const key = process.env.PII_ENCRYPTION_KEY;
let migrationUrl = databaseUrl;
if (databaseUrl && key) {
  if (!/^[0-9a-fA-F]{64}$/.test(key)) throw new Error('PII_ENCRYPTION_KEY must be 64 hex characters.');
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
