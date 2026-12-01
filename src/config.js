const env = process.env;

const int = (v, d) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : d;
};

export const config = {
  clientId: env.BLIZZARD_CLIENT_ID || '',
  clientSecret: env.BLIZZARD_CLIENT_SECRET || '',
  region: (env.REGION || 'eu').toLowerCase(),
  flavor: env.NAMESPACE_FLAVOR || 'forever',
  locale: env.LOCALE || 'en_GB',
  guildName: env.GUILD_NAME || 'Alnoor kebabish',
  realm: env.REALM || 'EU PVP',
  extraCharacters: (env.EXTRA_CHARACTERS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  minLevel: int(env.MIN_LEVEL, 10),
  maxLevel: int(env.MAX_LEVEL, 60),
  updateIntervalMinutes: Math.max(10, int(env.UPDATE_INTERVAL_MINUTES, 60)),
  retentionDays: Math.max(1, int(env.RETENTION_DAYS, 30)),
  port: int(env.PORT, 3000),
  // libSQL / Turso. Locally defaults to a SQLite file; on Vercel use libsql://... + token.
  databaseUrl: env.TURSO_DATABASE_URL || 'file:data/tracker.db',
  databaseToken: env.TURSO_AUTH_TOKEN || '',
  // Shared secret that protects /api/update (sent as "Authorization: Bearer <secret>").
  cronSecret: env.CRON_SECRET || '',
};

export const hasCredentials = () => Boolean(config.clientId && config.clientSecret);

/** "Alnoor kebabish" -> "alnoor-kebabish" */
export function slugify(s) {
  return String(s)
    .trim()
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/\s+/g, '-');
}
