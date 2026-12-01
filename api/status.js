import { config, hasCredentials } from '../src/config.js';
import { getMeta } from '../src/db.js';

export default async function handler(_req, res) {
  try {
    const [lastUpdate, lastError] = await Promise.all([getMeta('last_update'), getMeta('last_error')]);
    const demo = process.env.DEMO === '1';
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
    res.status(200).json({
      guild: config.guildName,
      realm: config.realm,
      maxLevel: config.maxLevel,
      retentionDays: config.retentionDays,
      updateIntervalMinutes: config.updateIntervalMinutes,
      lastUpdate: Number(lastUpdate) || null,
      lastError: lastError || null,
      updating: false,
      demo,
      configured: demo || hasCredentials(),
    });
  } catch (e) {
    console.error('[api/status]', e);
    res.status(500).json({ error: 'Database unavailable' });
  }
}
