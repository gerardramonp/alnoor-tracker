const CLASS_COLORS = {
  1: '#C69B6D', 2: '#F48CBA', 3: '#AAD372', 4: '#FFF468', 5: '#FFFFFF', 6: '#C41E3A', 7: '#0070DD',
  8: '#3FC7EB', 9: '#8788EE', 10: '#00FF98', 11: '#FF7C0A', 12: '#A330C9', 13: '#33937F',
};
const colorOf = (c) => CLASS_COLORS[c.classId] || '#e8e4d8';

const state = {
  days: 7,
  sort: { key: 'level', dir: -1 },
  search: '',
  classFilter: '',
  status: null,
  chars: [],
  history: [],
};

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

function timeAgo(ms) {
  if (!ms) return '—';
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

async function getJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

async function load() {
  const [status, chars, history] = await Promise.all([
    getJSON('/api/status'),
    getJSON(`/api/summary?days=${state.days}`),
    getJSON(`/api/history?days=30`),
  ]);
  state.status = status;
  state.chars = chars;
  state.history = history;
  render();
}

async function reloadSummary() {
  state.chars = await getJSON(`/api/summary?days=${state.days}`);
  renderKpis();
  renderRows();
  renderDeaths();
}

// ---------- Render ----------

function render() {
  renderHeader();
  renderKpis();
  renderClassFilter();
  renderRows();
  renderChart();
  renderDeaths();
  renderProfessions();
}

function renderHeader() {
  const s = state.status;
  $('guild').textContent = s.guild;
  $('realm').textContent = `WoW Forever · ${s.realm}`;
  document.title = `${s.guild} · Tracker`;
  const err = s.lastError;
  $('status').innerHTML =
    `<span class="dot${err ? ' warn' : ''}"></span>` +
    (s.updating ? 'Updating…' : `Updated ${timeAgo(s.lastUpdate)}`) +
    `<br>Every ${s.updateIntervalMinutes} min`;

  const banner = $('banner');
  banner.hidden = true;
  banner.className = 'banner';
  if (s.demo) {
    banner.hidden = false;
    banner.textContent = 'Demo mode: the characters and data shown are fictional. Run "npm start" with your .env to see the real guild.';
  } else if (!s.configured) {
    banner.hidden = false;
    banner.textContent = 'BLIZZARD_CLIENT_ID and BLIZZARD_CLIENT_SECRET are not set in the server .env file.';
  } else if (err) {
    banner.hidden = false;
    banner.classList.add('error');
    banner.textContent = `Last API error: ${err}`;
  }
}

function renderKpis() {
  const cs = state.chars;
  const label = { 1: '24 h', 7: '7 days', 30: '30 days' }[state.days];
  const avg = cs.length ? (cs.reduce((a, c) => a + c.level, 0) / cs.length).toFixed(1) : '—';
  const totalGained = cs.reduce((a, c) => a + Math.max(0, c.gained), 0);
  const top = [...cs].sort((a, b) => b.gained - a.gained)[0];
  const maxed = cs.filter((c) => c.level >= state.status.maxLevel).length;
  const deathsGained = cs.reduce((a, c) => a + Math.max(0, c.deathsGained || 0), 0);
  const clumsiest = [...cs].sort((a, b) => (b.deathsGained || 0) - (a.deathsGained || 0))[0];
  const hasDeaths = cs.some((c) => c.deaths != null);
  $('kpis').innerHTML = [
    kpi('Members', cs.length, `${maxed} at level ${state.status.maxLevel}`),
    kpi('Average level', avg, cs.length ? `Highest: ${Math.max(...cs.map((c) => c.level))}` : ''),
    kpi(`Levels gained (${label})`, totalGained, 'Across the whole guild'),
    kpi(`Top climber (${label})`, top && top.gained > 0 ? `<span style="color:${colorOf(top)}">${esc(top.name)}</span>` : '—',
      top && top.gained > 0 ? `+${top.gained} levels` : 'No changes yet'),
    hasDeaths && kpi(`Deaths (${label})`, deathsGained,
      clumsiest && clumsiest.deathsGained > 0 ? `Most: ${clumsiest.name} (${clumsiest.deathsGained})` : 'Everyone survived'),
  ].filter(Boolean).join('');
}

const kpi = (label, value, sub) =>
  `<div class="kpi"><div class="label">${esc(label)}</div><div class="value">${value}</div><div class="sub">${esc(sub)}</div></div>`;

function renderClassFilter() {
  const classes = [...new Map(state.chars.filter((c) => c.className).map((c) => [c.className, c])).keys()].sort();
  const sel = $('classFilter');
  sel.innerHTML = '<option value="">All classes</option>' +
    classes.map((n) => `<option ${n === state.classFilter ? 'selected' : ''}>${esc(n)}</option>`).join('');
}

function filteredSorted() {
  const q = state.search.trim().toLowerCase();
  const { key, dir } = state.sort;
  return state.chars
    .filter((c) => !q || c.name.toLowerCase().includes(q))
    .filter((c) => !state.classFilter || c.className === state.classFilter)
    .sort((a, b) => {
      const va = a[key] ?? 0;
      const vb = b[key] ?? 0;
      if (typeof va === 'string') return va.localeCompare(vb) * dir;
      return (va - vb) * dir || b.level - a.level || a.name.localeCompare(b.name);
    });
}

function renderRows() {
  const rows = filteredSorted();
  const max = state.status.maxLevel;
  document.querySelectorAll('.roster th[data-sort]').forEach((th) => {
    th.classList.toggle('sorted', th.dataset.sort === state.sort.key);
    th.classList.toggle('asc', th.dataset.sort === state.sort.key && state.sort.dir === 1);
  });

  if (!rows.length) {
    $('rows').innerHTML = `<tr><td colspan="6" class="empty">${state.chars.length ? 'No one matches the filter.' : 'No data yet. The first update takes a few seconds.'}</td></tr>`;
    return;
  }

  $('rows').innerHTML = rows.map((c, i) => {
    const pct = Math.min(100, (c.level / max) * 100);
    const gain = c.gained > 0
      ? `<span class="gain up">+${c.gained}</span>`
      : '<span class="gain zero">—</span>';
    const profs = c.professions.length
      ? `<div class="chips">${c.professions.map((p) =>
          `<span class="chip${p.primary ? '' : ' secondary'}" title="${esc(p.name)}: ${p.skill}/${p.max}">${esc(p.name)} <b>${p.skill}</b>` +
          (p.gained > 0 ? `<span class="plus">+${p.gained}</span>` : '') + '</span>').join('')}</div>`
      : '<span class="none">No data</span>';
    const sub = [c.raceName, c.className].filter(Boolean).join(' ');
    return `<tr>
      <td class="rank${i < 3 && state.sort.key !== 'name' ? ' top' : ''}">${i + 1}</td>
      <td><div class="char-name" style="color:${colorOf(c)}">${esc(c.name)}</div><div class="char-sub">${esc(sub)}</div></td>
      <td><div class="lvl"><b>${c.level}</b><div class="bar"><span style="width:${pct}%"></span></div></div></td>
      <td>${gain}</td>
      <td>${profs}</td>
      <td class="char-sub">${timeAgo(c.lastLogin)}</td>
    </tr>`;
  }).join('');
}

let chart;
function renderChart() {
  const byId = new Map(state.chars.map((c) => [c.id, c]));
  const series = new Map();
  for (const p of state.history) {
    if (!byId.has(p.id)) continue;
    if (!series.has(p.id)) series.set(p.id, []);
    series.get(p.id).push({ x: p.ts, y: p.level });
  }
  const now = Date.now();
  // Sorted by level; if there are many, show the top 10 and hide the rest.
  const ordered = [...series.entries()].sort((a, b) => byId.get(b[0]).level - byId.get(a[0]).level);
  const datasets = ordered.map(([id, pts], idx) => {
    const c = byId.get(id);
    const last = pts[pts.length - 1];
    const data = [...pts, { x: now, y: last.y }];
    return {
      label: c.name,
      data,
      cubicInterpolationMode: 'monotone',
      tension: 0.35,
      borderColor: colorOf(c),
      backgroundColor: colorOf(c),
      borderWidth: 2,
      pointRadius: 0,
      pointHoverRadius: 4,
      hidden: idx >= 10,
    };
  });

  const minTs = Math.min(now - 7 * 86_400_000, ...state.history.map((p) => p.ts));
  const fmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
  const fmtFull = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  if (chart) chart.destroy();
  if (!window.Chart) {
    $('chart').replaceWith(Object.assign(document.createElement('p'), { className: 'empty', textContent: 'Could not load Chart.js.' }));
    return;
  }
  chart = new Chart($('chart'), {
    type: 'line',
    data: { datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'nearest', intersect: false },
      parsing: false,
      scales: {
        x: {
          type: 'linear',
          min: minTs,
          max: now,
          ticks: { color: '#9a9688', callback: (v) => fmt.format(v), maxTicksLimit: 8 },
          grid: { color: 'rgba(255,255,255,.05)' },
        },
        y: {
          ticks: { color: '#9a9688', precision: 0 },
          grid: { color: 'rgba(255,255,255,.07)' },
          title: { display: true, text: 'Level', color: '#9a9688' },
        },
      },
      plugins: {
        legend: { labels: { color: '#e8e4d8', boxWidth: 12, boxHeight: 12, usePointStyle: true } },
        tooltip: {
          callbacks: {
            title: (items) => fmtFull.format(items[0].parsed.x),
            label: (it) => ` ${it.dataset.label}: level ${it.parsed.y}`,
          },
        },
      },
    },
  });
}

function renderDeaths() {
  const label = { 1: '24 h', 7: '7 days', 30: '30 days' }[state.days];
  $('deathsHint').textContent = `Lifetime deaths · +N in the last ${label}`;
  const list = state.chars.filter((c) => c.deaths != null)
    .sort((a, b) => b.deaths - a.deaths || b.deathsGained - a.deathsGained || a.name.localeCompare(b.name));
  if (!list.length) {
    $('deaths').innerHTML = '<p class="empty">No death statistics yet. They appear after the next update.</p>';
    return;
  }
  const max = list[0].deaths || 1;
  $('deaths').innerHTML = `<div class="death-list">${list.map((c, i) => `<div class="death-row">
      <span class="death-rank">${i < 3 ? ['💀', '☠️', '⚰️'][i] : i + 1}</span>
      <span class="death-name" style="color:${colorOf(c)}" title="${esc(c.name)}">${esc(c.name)}</span>
      <div class="bar death-bar"><span style="width:${(c.deaths / max) * 100}%"></span></div>
      <span class="num"><b>${c.deaths}</b></span>
      <span class="gain ${c.deathsGained > 0 ? 'bad' : 'zero'}">${c.deathsGained > 0 ? `+${c.deathsGained}` : '—'}</span>
    </div>`).join('')}</div>`;
}

function renderProfessions() {
  const byProf = new Map();
  for (const c of state.chars) {
    for (const p of c.professions) {
      if (!byProf.has(p.name)) byProf.set(p.name, { primary: p.primary, list: [] });
      byProf.get(p.name).list.push({ c, p });
    }
  }
  if (!byProf.size) {
    $('profGrid').innerHTML = '<p class="empty">No profession data yet.</p>';
    return;
  }
  const profs = [...byProf.entries()].sort((a, b) =>
    (b[1].primary - a[1].primary) || b[1].list.length - a[1].list.length || a[0].localeCompare(b[0]));

  $('profGrid').innerHTML = profs.map(([name, { list }]) => {
    list.sort((a, b) => b.p.skill - a.p.skill);
    return `<div class="prof">
      <h3>${esc(name)} <span>${list.length} ${list.length === 1 ? 'member' : 'members'}</span></h3>
      ${list.map(({ c, p }) => `<div class="prof-row">
        <span style="color:${colorOf(c)}">${esc(c.name)}</span>
        <div class="bar"><span style="width:${p.max ? (p.skill / p.max) * 100 : 0}%"></span></div>
        <span class="num"><b>${p.skill}</b>/${p.max}</span>
      </div>`).join('')}
    </div>`;
  }).join('');
}

// ---------- Events ----------

$('search').addEventListener('input', (e) => { state.search = e.target.value; renderRows(); });
$('classFilter').addEventListener('change', (e) => { state.classFilter = e.target.value; renderRows(); });
$('period').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  state.days = Number(b.dataset.days);
  $('period').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
  reloadSummary();
});
document.querySelectorAll('.roster th[data-sort]').forEach((th) => th.addEventListener('click', () => {
  const key = th.dataset.sort;
  state.sort = state.sort.key === key ? { key, dir: -state.sort.dir } : { key, dir: key === 'name' ? 1 : -1 };
  renderRows();
}));

load().catch((e) => {
  $('status').textContent = 'Failed to load';
  $('banner').hidden = false;
  $('banner').className = 'banner error';
  $('banner').textContent = `Could not reach the server: ${e.message}`;
});
setInterval(() => load().catch(() => {}), 5 * 60_000);
