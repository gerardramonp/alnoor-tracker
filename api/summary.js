import { config } from '../src/config.js';
import { getSummary } from '../src/db.js';

export default async function handler(req, res) {
  try {
    const days = Math.min(config.retentionDays, Math.max(1, parseInt(req.query?.days, 10) || 7));
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(await getSummary(days));
  } catch (e) {
    console.error('[api/summary]', e);
    res.status(500).json({ error: 'Database unavailable' });
  }
}
