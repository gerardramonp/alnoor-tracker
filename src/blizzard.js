import { config, slugify } from './config.js';

let token = null;
let tokenExpiresAt = 0;

async function getToken() {
  if (token && Date.now() < tokenExpiresAt - 60_000) return token;
  const basic = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64');
  const res = await fetch('https://oauth.battle.net/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  if (!res.ok) {
    throw new Error(`Could not get an OAuth token (${res.status}). Check BLIZZARD_CLIENT_ID / BLIZZARD_CLIENT_SECRET.`);
  }
  const data = await res.json();
  token = data.access_token;
  tokenExpiresAt = Date.now() + data.expires_in * 1000;
  return token;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Calls the API. kind = 'profile' | 'dynamic' | 'static'.
 * Returns null on 404/403 (hidden character, no data, etc.).
 */
export async function api(path, kind = 'profile', attempt = 0) {
  const namespace = `${kind}-${config.flavor}-${config.region}`;
  const url = new URL(`https://${config.region}.api.blizzard.com${path}`);
  url.searchParams.set('namespace', namespace);
  url.searchParams.set('locale', config.locale);

  const res = await fetch(url, { headers: { Authorization: `Bearer ${await getToken()}` } });

  if (res.status === 404 || res.status === 403) return null;
  if (res.status === 401 && attempt === 0) {
    token = null;
    return api(path, kind, attempt + 1);
  }
  if ((res.status === 429 || res.status >= 500) && attempt < 3) {
    await sleep(1000 * 2 ** attempt);
    return api(path, kind, attempt + 1);
  }
  if (!res.ok) throw new Error(`Blizzard API ${res.status} at ${path}`);
  return res.json();
}

// In WoW Forever the routes have NO realm: characters are identified by
// "name-surname" (e.g. yeri-mahasaptilan) and guilds only by their slug.
const charPath = (slug) => `/profile/wow/character/${encodeURIComponent(slug.toLowerCase())}`;

export const getGuildRoster = (guildName) =>
  api(`/data/wow/guild/${encodeURIComponent(slugify(guildName))}/roster`);

export const getCharacter = (slug) => api(charPath(slug));

export const getProfessions = (slug) => api(`${charPath(slug)}/professions`);

/**
 * Normalises the /professions response. Supports the "classic" shape
 * (skill_points directly) and the retail/Forever shape (tiers).
 */
export function parseProfessions(data) {
  const out = [];
  if (!data) return out;
  for (const kind of ['primaries', 'secondaries']) {
    for (const p of data[kind] || []) {
      const name = p.profession?.name;
      if (!name) continue;
      let skill = p.skill_points;
      let max = p.max_skill_points;
      if (skill == null && Array.isArray(p.tiers) && p.tiers.length) {
        const best = p.tiers.reduce((a, b) => ((b.max_skill_points || 0) > (a.max_skill_points || 0) ? b : a));
        skill = best.skill_points;
        max = best.max_skill_points;
      }
      out.push({ name, skill: skill ?? 0, max: max ?? 0, primary: kind === 'primaries' });
    }
  }
  return out;
}

export const getAchievementStatistics = (slug) => api(`${charPath(slug)}/achievements/statistics`);

// "Total deaths" statistic id (stable across locales). Fallback: match by name inside the "Deaths" category.
const TOTAL_DEATHS_ID = 60;

/**
 * Extracts the lifetime death count from the /achievements/statistics response.
 * Returns null when the statistic is not present (no data yet, or the endpoint shape differs).
 */
export function parseDeaths(data) {
  if (!data) return null;
  const all = [];
  const walk = (cats, inDeaths) => {
    for (const cat of cats || []) {
      const deathsCat = inDeaths || /death/i.test(cat.name || '');
      for (const s of cat.statistics || []) all.push({ ...s, deathsCat });
      walk(cat.sub_categories, deathsCat);
    }
  };
  walk(data.categories, false);
  const stat = all.find((s) => s.id === TOTAL_DEATHS_ID)
    || all.find((s) => s.deathsCat && /^total deaths$/i.test(s.name || ''));
  const q = stat?.quantity;
  return Number.isFinite(q) ? Math.round(q) : null;
}
