import { config } from '../src/config.js';
import { getHistory } from '../src/db.js';

export default async function handler(req, res) {
  try {
    const days = Math.min(config.retentionDays, Math.max(1, parseInt(req.query?.days, 10) || 30));
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
    res.status(200).json(await getHistory(days));
  } catch (e) {
    console.error('[api/history]', e);
    res.status(500).json({ error: 'Database unavailable' });
  }
}
