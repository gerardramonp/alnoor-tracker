// npm run update  → runs a single manual update and exits.
import { hasCredentials } from './config.js';
import { runUpdate } from './updater.js';

if (!hasCredentials()) {
  console.error('BLIZZARD_CLIENT_ID / BLIZZARD_CLIENT_SECRET missing from .env');
  process.exit(1);
}
try {
  await runUpdate();
} catch {
  process.exitCode = 1;
}
