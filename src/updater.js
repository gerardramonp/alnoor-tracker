import { config, slugify } from './config.js';
import {
  getGuildRoster, getCharacter, getProfessions, parseProfessions, getAchievementStatistics, parseDeaths,
} from './blizzard.js';
import {
  loadLastState, characterStatements, professionStatements, deathStatements, leftGuildStatement,
  pruneStatements, setMetaStmt, writeBatch,
} from './db.js';

let running = false;

/** Runs fn over items with at most `limit` requests in flight. */
async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      try {
        results[idx] = await fn(items[idx]);
      } catch (e) {
        results[idx] = { error: e };
      }
    }
  });
  await Promise.all(workers);
  return results;
}

const fullName = (name, surname) => [name, surname].filter(Boolean).join(' ');

/**
 * Fetches the guild from the Blizzard API and stores the result.
 * All API calls happen first; then every database write goes out in a single batch
 * (one round trip to Turso).
 */
export async function runUpdate() {
  if (running) return { skipped: true };
  running = true;
  const started = Date.now();
  try {
    // 1) Guild members
    const roster = await getGuildRoster(config.guildName);
    if (!roster) {
      throw new Error(`Guild "${config.guildName}" not found (slug "${slugify(config.guildName)}"). Check GUILD_NAME.`);
    }
    const targets = (roster.members || [])
      .map((m) => ({
        id: m.character.id,
        slug: m.character.slug || slugify(fullName(m.character.name, m.character.surname)),
        name: fullName(m.character.name, m.character.surname),
        level: m.character.level,
        classId: m.character.playable_class?.id,
        guildRank: m.rank,
      }))
      .filter((t) => (t.level ?? 0) >= config.minLevel);

    // 2) Extra characters (outside the guild): "name-surname"
    for (const slug of config.extraCharacters) {
      if (!targets.some((t) => t.slug === slug.toLowerCase())) targets.push({ slug: slug.toLowerCase(), name: slug });
    }

    // 3) Profile + professions for each one (API only, no DB yet)
    const [last, fetched] = await Promise.all([
      loadLastState(),
      mapLimit(targets, 5, async (t) => {
        const [profile, profData, statsData] = await Promise.all([
          getCharacter(t.slug),
          getProfessions(t.slug),
          // Statistics are optional: a failure here must not drop the whole character.
          getAchievementStatistics(t.slug).catch(() => null),
        ]);
        // No profile (private / not indexed yet): fall back to the guild roster data.
        const id = profile?.id ?? t.id;
        const level = profile?.level ?? t.level;
        if (!id || level == null) return { missing: t.name };
        if (level < config.minLevel) return { skipped: t.name };
        return {
          ok: t.name,
          noProfile: !profile,
          character: {
            id,
            name: profile ? fullName(profile.name, profile.surname) : t.name,
            realmSlug: t.slug,
            classId: profile?.character_class?.id ?? t.classId,
            className: profile?.character_class?.name,
            raceName: profile?.race?.name,
            guildRank: t.guildRank,
            level,
            experience: profile?.experience,
            lastLogin: profile?.last_login_timestamp,
            inGuild: true,
          },
          professions: profData ? parseProfessions(profData) : null,
          deaths: parseDeaths(statsData),
        };
      }),
    ]);

    // 4) Build every write and send them together
    const now = Date.now();
    const statements = [];
    const seen = [];
    for (const r of fetched) {
      if (!r?.ok) continue;
      seen.push(r.character.id);
      statements.push(...characterStatements(r.character, now, last));
      if (r.professions) statements.push(...professionStatements(r.character.id, r.professions, now, last));
      if (r.deaths != null) statements.push(...deathStatements(r.character.id, r.deaths, now, last));
    }
    if (seen.length) statements.push(leftGuildStatement(seen));
    statements.push(...pruneStatements(config.retentionDays));

    const noProfile = fetched.filter((r) => r?.noProfile).map((r) => r.ok);
    const missing = fetched.filter((r) => r?.missing).map((r) => r.missing);
    const errors = fetched.filter((r) => r?.error).map((r) => r.error.message);
    statements.push(setMetaStmt('last_update', now), setMetaStmt('last_error', errors[0] || ''));

    await writeBatch(statements);

    console.log(
      `[update] ${seen.length}/${targets.length} characters updated in ${((Date.now() - started) / 1000).toFixed(1)}s` +
      (noProfile.length ? ` · roster data only (profile unavailable): ${noProfile.join(', ')}` : '') +
      (missing.length ? ` · skipped: ${missing.join(', ')}` : '') +
      (errors.length ? ` · ${errors.length} errors (e.g. ${errors[0]})` : ''),
    );
    return { updated: seen.length, total: targets.length, noProfile, missing, errors, ms: Date.now() - started };
  } catch (e) {
    console.error('[update] Error:', e.message);
    try {
      await writeBatch([setMetaStmt('last_error', e.message)]);
    } catch {
      // ignore: the database itself may be the problem
    }
    throw e;
  } finally {
    running = false;
  }
}
