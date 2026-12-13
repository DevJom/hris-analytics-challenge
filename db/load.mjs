import { spawnSync } from 'node:child_process';

const result = spawnSync('docker', [
  'compose', 'exec', '-T', '-e', 'PII_ENCRYPTION_KEY', 'db', 'sh', '/seed/load.sh',
], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
