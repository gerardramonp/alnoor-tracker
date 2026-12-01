// Runs the Blizzard → database update. Called hourly by GitHub Actions (and daily by Vercel Cron).
// Requires "Authorization: Bearer <CRON_SECRET>"; Vercel Cron sends this header automatically.
import { timingSafeEqual } from 'node:crypto';
import { config, hasCredentials } from '../src/config.js';
import { runUpdate } from '../src/updater.js';

function authorized(req) {
  if (!config.cronSecret) return false;
  const got = Buffer.from(String(req.headers?.authorization || ''));
  const want = Buffer.from(`Bearer ${config.cronSecret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!config.cronSecret) return res.status(503).json({ error: 'CRON_SECRET is not configured' });
  if (!authorized(req)) return res.status(401).json({ error: 'Unauthorized' });
  if (!hasCredentials()) return res.status(503).json({ error: 'Blizzard credentials are not configured' });

  try {
    const result = await runUpdate();
    res.status(200).json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}
