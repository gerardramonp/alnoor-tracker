import { createClient } from '@libsql/client';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { config } from './config.js';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS characters (
    id            INTEGER PRIMARY KEY,   -- Blizzard character id
    name          TEXT NOT NULL,
    realm_slug    TEXT NOT NULL,         -- in Forever: the name-surname slug
    class_id      INTEGER,
    class_name    TEXT,
    race_name     TEXT,
    guild_rank    INTEGER,
    level         INTEGER NOT NULL,
    experience    INTEGER,
    last_login    INTEGER,               -- ms epoch
    in_guild      INTEGER NOT NULL DEFAULT 1,
    updated_at    INTEGER NOT NULL
  )`,
  // One row each time level/experience changes
  `CREATE TABLE IF NOT EXISTS level_snapshots (
    character_id  INTEGER NOT NULL,
    ts            INTEGER NOT NULL,
    level         INTEGER NOT NULL,
    experience    INTEGER
  )`,
  'CREATE INDEX IF NOT EXISTS idx_level_snap ON level_snapshots(character_id, ts)',
  // Current profession state
  `CREATE TABLE IF NOT EXISTS professions (
    character_id  INTEGER NOT NULL,
    name          TEXT NOT NULL,
    skill         INTEGER NOT NULL,
    max_skill     INTEGER NOT NULL,
    is_primary    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL,
    PRIMARY KEY (character_id, name)
  )`,
  // One row each time a profession skill changes
  `CREATE TABLE IF NOT EXISTS profession_snapshots (
    character_id  INTEGER NOT NULL,
    name          TEXT NOT NULL,
    ts            INTEGER NOT NULL,
    skill         INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS idx_prof_snap ON profession_snapshots(character_id, name, ts)',
  // One row each time a character's lifetime death count changes (from /achievements/statistics)
  `CREATE TABLE IF NOT EXISTS death_snapshots (
    character_id  INTEGER NOT NULL,
    ts            INTEGER NOT NULL,
    deaths        INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS idx_death_snap ON death_snapshots(character_id, ts)',
  'CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)',
];

let urlOverride = null;
let client = null;
let ready = null;

/** Point the app at a different database (used by demo mode). Call before the first query. */
export function useDatabase(url) {
  urlOverride = url;
}

/** Returns a connected client with the schema in place. Reused across requests in the same instance. */
async function db() {
  if (!client) {
    const url = urlOverride || config.databaseUrl;
    if (url.startsWith('file:')) mkdirSync(dirname(url.slice('file:'.length)), { recursive: true });
    client = createClient({ url, authToken: config.databaseToken || undefined });
    ready = client.batch(SCHEMA, 'write').catch((e) => {
      client = null; // retry on the next call
      throw e;
    });
  }
  await ready;
  return client;
}

const n = (v) => (v === undefined ? null : v);
const stmt = (sql, ...args) => ({ sql, args: args.map(n) });

export async function query(sql, ...args) {
  return (await (await db()).execute(stmt(sql, ...args))).rows;
}

export async function writeBatch(statements) {
  if (statements.length) await (await db()).batch(statements, 'write');
}

// ---------- Meta ----------

export const setMetaStmt = (key, value) =>
  stmt('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    key, value == null ? null : String(value));

export async function getMeta(key) {
  return (await query('SELECT value FROM meta WHERE key = ?', key))[0]?.value ?? null;
}

// ---------- Writes (built as statements, sent in one batch) ----------

/** Latest level snapshot and latest skill per profession, used to only store changes. */
export async function loadLastState() {
  const [levels, profs, deaths] = await Promise.all([
    query(`SELECT character_id, level, experience FROM level_snapshots s
           WHERE ts = (SELECT MAX(ts) FROM level_snapshots WHERE character_id = s.character_id)`),
    query(`SELECT character_id, name, skill FROM profession_snapshots s
           WHERE ts = (SELECT MAX(ts) FROM profession_snapshots WHERE character_id = s.character_id AND name = s.name)`),
    query(`SELECT character_id, deaths FROM death_snapshots s
           WHERE ts = (SELECT MAX(ts) FROM death_snapshots WHERE character_id = s.character_id)`),
  ]);
  return {
    levels: new Map(levels.map((r) => [Number(r.character_id), { level: r.level, experience: r.experience }])),
    profs: new Map(profs.map((r) => [`${r.character_id}|${r.name}`, r.skill])),
    deaths: new Map(deaths.map((r) => [Number(r.character_id), r.deaths])),
  };
}

/** Statements to upsert a character and add a level snapshot if it changed. Updates `last` in place. */
export function characterStatements(c, now, last) {
  const out = [stmt(`
    INSERT INTO characters (id, name, realm_slug, class_id, class_name, race_name, guild_rank, level, experience, last_login, in_guild, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name, realm_slug = excluded.realm_slug, class_id = excluded.class_id,
      class_name = COALESCE(excluded.class_name, characters.class_name),
      race_name = COALESCE(excluded.race_name, characters.race_name),
      guild_rank = excluded.guild_rank, level = excluded.level, experience = excluded.experience,
      last_login = COALESCE(excluded.last_login, characters.last_login),
      in_guild = excluded.in_guild, updated_at = excluded.updated_at`,
  c.id, c.name, c.realmSlug, c.classId, c.className, c.raceName,
  c.guildRank, c.level, c.experience, c.lastLogin, c.inGuild ? 1 : 0, now)];

  const prev = last.levels.get(c.id);
  if (!prev || prev.level !== c.level || (c.experience != null && prev.experience !== c.experience)) {
    out.push(stmt('INSERT INTO level_snapshots (character_id, ts, level, experience) VALUES (?, ?, ?, ?)',
      c.id, now, c.level, c.experience));
    last.levels.set(c.id, { level: c.level, experience: c.experience ?? null });
  }
  return out;
}

/** Statements to replace a character's professions and snapshot the ones that changed. Updates `last` in place. */
export function professionStatements(characterId, profs, now, last) {
  const out = [stmt('DELETE FROM professions WHERE character_id = ?', characterId)];
  for (const p of profs) {
    out.push(stmt(
      'INSERT INTO professions (character_id, name, skill, max_skill, is_primary, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      characterId, p.name, p.skill, p.max, p.primary ? 1 : 0, now,
    ));
    const key = `${characterId}|${p.name}`;
    if (last.profs.get(key) !== p.skill) {
      out.push(stmt('INSERT INTO profession_snapshots (character_id, name, ts, skill) VALUES (?, ?, ?, ?)',
        characterId, p.name, now, p.skill));
      last.profs.set(key, p.skill);
    }
  }
  return out;
}

/** Statement to snapshot a character's lifetime death count if it changed. Updates `last` in place. */
export function deathStatements(characterId, deaths, now, last) {
  if (last.deaths.get(characterId) === deaths) return [];
  last.deaths.set(characterId, deaths);
  return [stmt('INSERT INTO death_snapshots (character_id, ts, deaths) VALUES (?, ?, ?)', characterId, now, deaths)];
}

/** Marks everyone not in `ids` as no longer in the guild (their history is kept). */
export function leftGuildStatement(ids) {
  return stmt(`UPDATE characters SET in_guild = 0 WHERE id NOT IN (${ids.map(() => '?').join(',')})`, ...ids);
}

/** Deletes history older than the retention window, but keeps each character's latest point. */
export function pruneStatements(retentionDays) {
  const cutoff = Date.now() - retentionDays * 86_400_000;
  return [
    stmt(`DELETE FROM level_snapshots WHERE ts < ? AND ts < (
      SELECT MAX(ts) FROM level_snapshots s2 WHERE s2.character_id = level_snapshots.character_id)`, cutoff),
    stmt(`DELETE FROM profession_snapshots WHERE ts < ? AND ts < (
      SELECT MAX(ts) FROM profession_snapshots s2
      WHERE s2.character_id = profession_snapshots.character_id AND s2.name = profession_snapshots.name)`, cutoff),
    stmt(`DELETE FROM death_snapshots WHERE ts < ? AND ts < (
      SELECT MAX(ts) FROM death_snapshots s2 WHERE s2.character_id = death_snapshots.character_id)`, cutoff),
  ];
}

// ---------- Reads for the HTTP API ----------

export async function getSummary(days) {
  const since = Date.now() - days * 86_400_000;
  const [chars, profs] = await Promise.all([
    query(`
      SELECT c.*,
        COALESCE(
          (SELECT level FROM level_snapshots s WHERE s.character_id = c.id AND s.ts <= ? ORDER BY ts DESC LIMIT 1),
          (SELECT level FROM level_snapshots s WHERE s.character_id = c.id ORDER BY ts ASC LIMIT 1)
        ) AS level_before,
        (SELECT deaths FROM death_snapshots s WHERE s.character_id = c.id ORDER BY ts DESC LIMIT 1) AS deaths,
        COALESCE(
          (SELECT deaths FROM death_snapshots s WHERE s.character_id = c.id AND s.ts <= ? ORDER BY ts DESC LIMIT 1),
          (SELECT deaths FROM death_snapshots s WHERE s.character_id = c.id ORDER BY ts ASC LIMIT 1)
        ) AS deaths_before
      FROM characters c
      WHERE c.in_guild = 1
      ORDER BY c.level DESC, c.name ASC`, since, since),
    query(`
      SELECT p.*,
        COALESCE(
          (SELECT skill FROM profession_snapshots s WHERE s.character_id = p.character_id AND s.name = p.name AND s.ts <= ? ORDER BY ts DESC LIMIT 1),
          (SELECT skill FROM profession_snapshots s WHERE s.character_id = p.character_id AND s.name = p.name ORDER BY ts ASC LIMIT 1)
        ) AS skill_before
      FROM professions p
      ORDER BY p.is_primary DESC, p.skill DESC`, since),
  ]);

  const byChar = new Map();
  for (const p of profs) {
    const id = Number(p.character_id);
    if (!byChar.has(id)) byChar.set(id, []);
    byChar.get(id).push({
      name: p.name,
      skill: p.skill,
      max: p.max_skill,
      primary: Boolean(p.is_primary),
      gained: p.skill - (p.skill_before ?? p.skill),
    });
  }

  return chars.map((c) => ({
    id: Number(c.id),
    name: c.name,
    classId: c.class_id,
    className: c.class_name,
    raceName: c.race_name,
    guildRank: c.guild_rank,
    level: c.level,
    gained: c.level - (c.level_before ?? c.level),
    deaths: c.deaths ?? null,
    deathsGained: c.deaths == null ? 0 : c.deaths - (c.deaths_before ?? c.deaths),
    lastLogin: c.last_login,
    updatedAt: c.updated_at,
    professions: byChar.get(Number(c.id)) || [],
  }));
}

export async function getHistory(days) {
  const since = Date.now() - days * 86_400_000;
  // Include the last point before the window so each line starts at the right level.
  const rows = await query(`
    SELECT s.character_id AS id, s.ts, s.level
    FROM level_snapshots s
    JOIN characters c ON c.id = s.character_id AND c.in_guild = 1
    WHERE s.ts >= ? OR s.ts = (
      SELECT MAX(ts) FROM level_snapshots s2 WHERE s2.character_id = s.character_id AND s2.ts < ?
    )
    ORDER BY s.ts ASC`, since, since);
  return rows.map((r) => ({ id: Number(r.id), ts: r.ts, level: r.level }));
}
