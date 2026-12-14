import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

// Compare fingerprints before the loader can truncate any tables.
const key = process.env.PII_ENCRYPTION_KEY;
if (!key || !/^[a-fA-F0-9]{64}$/.test(key)) throw new Error('Expected a 64-character hex PII_ENCRYPTION_KEY.');
const api = spawnSync('docker', [
  'compose', 'exec', '-T', 'api', 'node', '-p',
  "require('node:crypto').createHash('sha256').update(process.env.PII_ENCRYPTION_KEY || '').digest('hex')",
], { encoding: 'utf8' });
if (api.error) throw api.error;
if (api.status !== 0) throw new Error('Start the API before loading the seed.');
if (api.stdout.trim() !== createHash('sha256').update(key).digest('hex')) {
  throw new Error('The seed key differs from the running API key. Check the shell environment and API configuration.');
}

const result = spawnSync('docker', [
  'compose', 'exec', '-T', '-e', 'PII_ENCRYPTION_KEY', 'db', 'sh', '/seed/load.sh',
], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
