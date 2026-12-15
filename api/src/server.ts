import 'dotenv/config';
import { createApp } from './app.js';
import { personalInfoKey } from './lib/personal-info.js';
import { prisma } from './db.js';

personalInfoKey();
const port = Number(process.env.PORT ?? 4000);

async function main() {
  if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET is required.');
  await prisma.$connect();
  createApp().listen(port, () => {
    console.log(`API listening on http://localhost:${port}`);
  });
}

main().catch((err) => {
  console.error('The API could not start:', err);
  process.exit(1);
});
