// Fictional data to preview the site without credentials: npm run demo
import { getMeta, setMetaStmt, writeBatch, characterStatements, professionStatements, deathStatements } from './db.js';

const SECONDARY = ['Cooking', 'First Aid', 'Fishing'];

const DEMO = [
  { name: 'Gerard', classId: 8, className: 'Mage', raceName: 'Gnome', start: 34, rate: 1.4, profs: [['Tailoring', 1.0], ['Enchanting', 0.9], ['Cooking', 0.6]] },
  { name: 'Brisa', classId: 11, className: 'Druid', raceName: 'Night Elf', start: 31, rate: 1.1, profs: [['Herbalism', 1.1], ['Alchemy', 0.9], ['First Aid', 0.7]] },
  { name: 'Kebabmaster', classId: 1, className: 'Warrior', raceName: 'Human', start: 28, rate: 1.6, profs: [['Mining', 1.2], ['Blacksmithing', 1.0], ['Fishing', 0.5]] },
  { name: 'Shawarmita', classId: 4, className: 'Rogue', raceName: 'Dwarf', start: 25, rate: 1.3, profs: [['Skinning', 1.1], ['Leatherworking', 0.9], ['Cooking', 0.8]] },
  { name: 'Falafel', classId: 5, className: 'Priest', raceName: 'Human', start: 22, rate: 0.9, profs: [['Tailoring', 0.8], ['Enchanting', 0.7]] },
  { name: 'Durumlord', classId: 2, className: 'Paladin', raceName: 'Dwarf', start: 19, rate: 1.0, profs: [['Mining', 0.9], ['Engineering', 0.8], ['First Aid', 1.0]] },
  { name: 'Yogurtsauce', classId: 9, className: 'Warlock', raceName: 'Gnome', start: 15, rate: 1.2, profs: [['Herbalism', 1.0], ['Alchemy', 0.7]] },
  { name: 'Pitabread', classId: 3, className: 'Hunter', raceName: 'Night Elf', start: 12, rate: 0.7, profs: [['Skinning', 0.8], ['Leatherworking', 0.6], ['Fishing', 1.1]] },
];

export async function seedDemo() {
  if (await getMeta('demo_seeded')) return;
  const DAY = 86_400_000;
  const now = Date.now();
  const days = 21;
  const last = { levels: new Map(), profs: new Map(), deaths: new Map() };
  const statements = [];

  DEMO.forEach((c, i) => {
    const id = 900000 + i;
    let lvl = c.start;
    let deaths = Math.round(c.start * (0.8 + (i % 4) * 0.6));
    for (let d = days; d >= 0; d--) {
      const ts = now - d * DAY - (i * 37 % 11) * 3_600_000;
      const t = days - d;
      if (t > 0) lvl = Math.min(60, lvl + c.rate * Math.abs(Math.sin(t * 1.7 + i)) * 1.6);
      const level = Math.floor(lvl);
      statements.push(...characterStatements({
        id, name: c.name, realmSlug: c.name.toLowerCase(), classId: c.classId, className: c.className, raceName: c.raceName,
        guildRank: i === 0 ? 0 : 1 + (i % 3), level, lastLogin: now - (i * 5 + 1) * 3_600_000, inGuild: true,
      }, ts, last));
      const profs = c.profs.map(([name, k]) => {
        const skill = Math.min(300, Math.floor((level * 4.2 + t * 2) * k));
        const max = skill < 75 ? 75 : skill < 150 ? 150 : skill < 225 ? 225 : 300;
        return { name, skill, max, primary: !SECONDARY.includes(name) };
      });
      statements.push(...professionStatements(id, profs, ts, last));
      deaths += Math.floor(Math.abs(Math.sin(t * 2.3 + i * 1.3)) * (1 + (i % 4)));
      statements.push(...deathStatements(id, deaths, ts, last));
    }
  });
  statements.push(setMetaStmt('demo_seeded', 1), setMetaStmt('last_update', now));
  await writeBatch(statements);
}
