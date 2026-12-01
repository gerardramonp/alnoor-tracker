// Local server: serves public/ and the same handlers Vercel runs from api/.
import express from 'express';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { config, hasCredentials } from './config.js';
import { useDatabase, getMeta } from './db.js';
import { runUpdate } from './updater.js';
import { seedDemo } from './demo.js';
import status from '../api/status.js';
import summary from '../api/summary.js';
import history from '../api/history.js';
import update from '../api/update.js';

const demo = process.argv.includes('--demo');
const root = dirname(dirname(fileURLToPath(import.meta.url)));

if (demo) {
  process.env.DEMO = '1';
  useDatabase('file:data/demo.db');
  await seedDemo();
}

const app = express();
app.use(express.static(join(root, 'public')));
app.get('/api/status', status);
app.get('/api/summary', summary);
app.get('/api/history', history);
app.all('/api/update', update);

app.listen(config.port, () => {
  console.log(`WoW Forever tracker at http://localhost:${config.port}${demo ? '  (DEMO MODE, fictional data)' : ''}`);
  console.log(`Database: ${demo ? 'file:data/demo.db' : config.databaseUrl.replace(/\?.*$/, '')}`);
});

// Optional local scheduler (on Vercel the hourly job calls /api/update instead).
if (!demo && process.env.LOCAL_SCHEDULER !== 'off') {
  if (!hasCredentials()) {
    console.warn('BLIZZARD_CLIENT_ID / BLIZZARD_CLIENT_SECRET missing from .env: the API will not be queried.');
  } else {
    const intervalMs = config.updateIntervalMinutes * 60_000;
    const last = Number(await getMeta('last_update')) || 0;
    const tick = () => runUpdate().catch(() => {});
    // On startup, update right away if the data is older than the interval.
    setTimeout(tick, Math.max(0, last + intervalMs - Date.now()));
    setInterval(tick, intervalMs);
  }
}
