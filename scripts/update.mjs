// Finds the newest goals video on each YouTube channel and writes public/data.json.
// No API key needed: it reads each channel's public RSS feed (latest 15 uploads, with descriptions)
// and the watch page for the video's length. If nothing newer is found, the old entry is kept.
// Usage: node scripts/update.mjs            (writes public/data.json)
//        node scripts/update.mjs --dry      (prints the result only)
import { readFile, writeFile } from 'node:fs/promises';

export const SOURCES = {
  pl: {
    label: 'Premier League',
    channel: 'UCG5qGWdu8nIRZqJ_GgDwQ-w',
    // e.g. "EVERY Goal From The Weekend's Matches | 2026/27 Premier League Highlights"
    match: /every goal from .*premier league highlights/i,
  },
  cl: {
    label: 'Champions League',
    channel: 'UCyGa1YEx9ST66rYrJTGIKOw',
    // e.g. "EVERY Champions League Goal From Matchday 6 | Highlights"
    match: /every champions league goal from/i,
  },
};

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = s => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) =>
  e[0] === '#' ? String.fromCodePoint(parseInt(e.slice(1).replace(/^x/i, ''), e[1].toLowerCase() === 'x' ? 16 : 10)) : ENT[e] ?? m);

// Feed XML -> [{id, title, published, description}]
export function parseFeed(xml) {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => ({
    id: (e.match(/<yt:videoId>([^<]+)</) || [])[1],
    title: unxml((e.match(/<title>([^<]*)</) || [, ''])[1]),
    published: (e.match(/<published>([^<]+)</) || [])[1],
    description: unxml((e.match(/<media:description>([\s\S]*?)<\/media:description>/) || [, ''])[1]),
  })).filter(v => v.id);
}

const toSec = ts => ts.split(':').reduce((a, n) => a * 60 + +n, 0);

// Description -> chapters. "1:31 Arsenal 4-1 Bournemouth" becomes a match; any other "m:ss Text" a plain chapter.
export function parseChapters(desc) {
  const out = [];
  for (const line of desc.split('\n')) {
    const m = line.trim().match(/^(\d{1,2}(?::\d{2}){1,2})\s+(.+)$/);
    if (!m) continue;
    const t = toSec(m[1]), text = m[2].trim();
    const s = text.match(/^(.+?)\s+(\d+)\s*[-–]\s*(\d+)\s+(.+)$/);
    out.push(s ? { t, h: s[1], hs: +s[2], as: +s[3], a: s[4] } : { t, title: text });
  }
  // YouTube only treats it as chapters if they start at 0:00 and go up.
  return out.length && out[0].t === 0 && out.every((c, i) => !i || c.t > out[i - 1].t) ? out : [];
}

// First prose paragraphs of the description, before links, hashtags and calls to action.
export function parseNotes(desc) {
  const paras = desc.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
  const notes = [];
  for (const p of paras) {
    if (/https?:\/\/|^#|subscribe|follow us|let us know|^\d{1,2}:\d{2}/i.test(p)) break;
    notes.push(p.replace(/\s+/g, ' '));
  }
  return notes.slice(0, 3);
}

async function get(url) {
  const r = await fetch(url, { headers: { 'accept-language': 'en-GB,en;q=0.8', 'user-agent': 'Mozilla/5.0 highlights-updater' } });
  if (!r.ok) throw new Error(`${r.status} for ${url}`);
  return r.text();
}

async function videoLength(id) {
  try {
    const html = await get(`https://www.youtube.com/watch?v=${id}`);
    const m = html.match(/"lengthSeconds":"(\d+)"/);
    return m ? +m[1] : null;
  } catch { return null; }
}

export async function findLatest(key) {
  const src = SOURCES[key];
  const feed = parseFeed(await get(`https://www.youtube.com/feeds/videos.xml?channel_id=${src.channel}`));
  const v = feed.filter(x => src.match.test(x.title)).sort((a, b) => b.published.localeCompare(a.published))[0];
  if (!v) return null;
  return {
    competition: src.label,
    vid: v.id,
    title: v.title,
    published: v.published,
    len: await videoLength(v.id),
    chapters: parseChapters(v.description),
    notes: parseNotes(v.description),
  };
}

// ---- Tables, form and fixtures ----
// These read the same public JSON the official league websites use for their own tables.
// They are not documented APIs, so they can change without notice; if one fails, the old table is kept.
const PL_API = 'https://sdp-prem-prod.premier-league-prod.pulselive.com/api/';
const UEFA_STANDINGS = 'https://standings.uefa.com/v1/standings';
const UEFA_MATCHES = 'https://match.uefa.com/v5/matches';
const json = async url => JSON.parse(await get(url));
const res = (mine, theirs) => mine > theirs ? 'W' : mine < theirs ? 'L' : 'D';
// Season start year: August onwards counts as the new season.
export const seasonStart = (d = new Date()) => d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;

export async function plTable(season = seasonStart()) {
  const st = await json(`${PL_API}v5/competitions/8/seasons/${season}/standings?live=false`);
  const tf = await json(`${PL_API}v1/competitions/8/seasons/${season}/teamform`);
  const formById = {};
  for (const t of tf) {
    const form = [...t.form].sort((a, b) => a.kickoff.localeCompare(b.kickoff)).map(m => {
      const home = m.homeTeam.id === t.id;
      return res(home ? m.homeTeam.score : m.awayTeam.score, home ? m.awayTeam.score : m.homeTeam.score);
    }).join('');
    const n = t.next;
    formById[t.id] = { form, next: n ? { opp: (n.homeTeam.id === t.id ? n.awayTeam : n.homeTeam).shortName, home: n.homeTeam.id === t.id, date: n.kickoff.slice(0, 10) } : null };
  }
  return {
    round: `Matchweek ${st.matchweek}`,
    zones: [{ from: 1, to: 4, label: 'Champions League places' }, { from: 18, to: 20, label: 'Relegation' }],
    rows: st.tables[0].entries.map(e => ({
      pos: e.overall.position, team: e.team.shortName, p: e.overall.played, w: e.overall.won, d: e.overall.drawn, l: e.overall.lost,
      gf: e.overall.goalsFor, ga: e.overall.goalsAgainst, pts: e.overall.points, ...formById[e.team.id],
    })),
  };
}

export async function clTable(seasonYear = seasonStart() + 1) {
  const st = await json(`${UEFA_STANDINGS}?competitionId=1&seasonYear=${seasonYear}`);
  const ms = await json(`${UEFA_MATCHES}?competitionId=1&seasonYear=${seasonYear}&limit=300&offset=0&order=ASC&phase=TOURNAMENT`);
  const done = ms.filter(m => m.status === 'FINISHED').sort((a, b) => a.kickOffTime.dateTime.localeCompare(b.kickOffTime.dateTime));
  const form = {}, next = {};
  for (const m of done) {
    const h = m.homeTeam.internationalName, a = m.awayTeam.internationalName, s = m.score.total;
    (form[h] ??= []).push(res(s.home, s.away)); (form[a] ??= []).push(res(s.away, s.home));
  }
  for (const m of ms.filter(m => m.status === 'UPCOMING').sort((a, b) => a.kickOffTime.dateTime.localeCompare(b.kickOffTime.dateTime))) {
    const h = m.homeTeam?.internationalName, a = m.awayTeam?.internationalName, date = m.kickOffTime.date;
    if (h && a) { next[h] ??= { opp: a, home: true, date }; next[a] ??= { opp: h, home: false, date }; }
  }
  const mdName = m => m.matchday?.longName || m.matchday?.name || '';
  const lastMd = done.length ? mdName(done.at(-1)) : '';
  const rows = st[0].items.map(i => ({
    pos: i.rank, team: i.team.internationalName, p: i.played, w: i.won, d: i.drawn, l: i.lost,
    gf: i.goalsFor, ga: i.goalsAgainst, pts: i.points, form: (form[i.team.internationalName] || []).slice(-5).join(''),
    next: next[i.team.internationalName] || null,
  }));
  return {
    round: lastMd,
    zones: [{ from: 1, to: 8, label: 'Straight to the last 16' }, { from: 9, to: 24, label: 'Knockout play-offs' }, { from: 25, to: 36, label: 'Out' }],
    rows,
    results: done.filter(m => mdName(m) === lastMd).map(m => ({ date: m.kickOffTime.date, h: m.homeTeam.internationalName, hs: m.score.total.home, as: m.score.total.away, a: m.awayTeam.internationalName })),
  };
}

const TABLES = { pl: plTable, cl: clTable };

async function main() {
  const path = new URL('../public/data.json', import.meta.url);
  let data = { comps: {} };
  try { data = JSON.parse(await readFile(path, 'utf8')); } catch {}
  let changed = false;
  for (const key of Object.keys(SOURCES)) {
    try {
      const latest = await findLatest(key);
      const old = data.comps[key];
      if (!latest) { console.log(`${key}: no goals video in the feed right now, keeping ${old?.vid ?? 'nothing'}`); continue; }
      if (old && old.published >= latest.published && old.len) { console.log(`${key}: up to date (${old.vid})`); continue; }
      data.comps[key] = latest; changed = true;
      console.log(`${key}: ${latest.vid} "${latest.title}", ${latest.chapters.length} chapters`);
    } catch (e) {
      console.error(`${key}: failed, keeping the old entry: ${e.message}`);
    }
  }
  data.tables ??= {};
  for (const [key, fn] of Object.entries(TABLES)) {
    try {
      const t = await fn();
      if (JSON.stringify(t) !== JSON.stringify(data.tables[key])) { data.tables[key] = t; changed = true; console.log(`${key} table: updated (${t.round})`); }
      else console.log(`${key} table: unchanged`);
    } catch (e) {
      console.error(`${key} table: failed, keeping the old one: ${e.message}`);
    }
  }
  if (!changed) return console.log('No changes.');
  data.updated = new Date().toISOString();
  const json = JSON.stringify(data, null, 1) + '\n';
  if (process.argv.includes('--dry')) return console.log(json);
  await writeFile(path, json);
  console.log('Wrote public/data.json');
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e); process.exit(1); });
