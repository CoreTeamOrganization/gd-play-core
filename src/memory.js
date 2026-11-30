// What GD tools remember about each game between runs. ONE memory per game on each computer, shared by all tools, so
// what QA Autopilot learned about a game also helps Analytics Autopilot and Game Probe, and the other way round:
//   ~/.gd-tools/game-memory/<pkg>.json
//   learned   what Claude found out about playing it (controls, what fills a bar, what unlocks later), from "learn"
//   notBugs   things the tester said are not bugs (QA only), so the next QA run does not log them again
// The next run of the same game gets these as a block in Claude's instructions. claude -p itself forgets everything.
//
// This repo is PUBLIC: it holds the memory CODE only. Game notes never go in here. They travel in each tool's zip
// (game-memory/ in the tool, written by exportGames() at build time, read by mergeShipped() when the tool starts).
// Older tool versions kept one memory per tool (~/.gd-tools/<tool>-memory/); those are merged in by themselves.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAX = 40;
const TOOLS = ['qa', 'probe', 'analytics'];
const key = s => String(s).toLowerCase().replace(/\W+/g, ' ').trim();
const same = (a, b) => key(a) === key(b);
const today = () => new Date().toISOString().slice(0, 10);
const root = () => process.env.GD_TOOLS_DIR || path.join(os.homedir(), '.gd-tools');
const sharedDir = () => path.join(root(), 'game-memory');
const safe = pkg => String(pkg).replace(/[^\w.-]/g, '_');
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.part`, JSON.stringify(obj, null, 2));
  fs.renameSync(`${file}.part`, file);
}

// base + extra, no repeats (the later copy of a line is kept). extraFirst: extra is older (notes shipped in a zip), so
// this computer's own notes stay after it and win.
function mix(base = [], extra = [], f, extraFirst) {
  const [older, newer] = extraFirst ? [extra, base] : [base, extra];
  const out = [];
  for (const x of [...older, ...newer]) {
    const i = out.findIndex(y => same(y[f], x[f]));
    if (i >= 0) out.splice(i, 1);
    out.push(x);
  }
  return out.slice(-MAX);
}

// Merge one memory (an old per-tool file, or one shipped in a zip) into the shared one, once per version of it.
function mergeIn(pkg, src, from, extraFirst) {
  if (!src?.updated) return false;
  const file = path.join(sharedDir(), `${safe(pkg)}.json`);
  const m = { learned: [], notBugs: [], merged: {}, ...(readJson(file) || {}) };
  if (m.merged?.[from] === src.updated) return false;
  m.learned = mix(m.learned, src.learned || [], 'text', extraFirst);
  m.notBugs = mix(m.notBugs, src.notBugs || [], 'title', extraFirst);
  m.ads = mix(m.ads || [], src.ads || [], 'k', extraFirst);
  m.events = mix(m.events || [], src.events || [], 'k', extraFirst);
  if (src.name && !m.name) m.name = src.name;
  if (src.type && (!m.type || extraFirst === false)) m.type = src.type;
  m.merged = { ...(m.merged || {}), [from]: src.updated };
  m.updated ||= src.updated;
  writeJson(file, m);
  return true;
}

// The old per-tool memories of one game (an older tool version may still write there).
function adoptOld(pkg) {
  for (const t of TOOLS) {
    const f = path.join(root(), `${t}-memory`, `${safe(pkg)}.json`);
    const src = readJson(f);
    if (src) { try { mergeIn(pkg, { ...src, learned: (src.learned || []).map(x => ({ tool: t, ...x })) }, `old-${t}`, false); } catch {} }
  }
}

// Every game this computer has a memory for (shared or old per-tool).
function allPkgs() {
  const names = new Set();
  for (const d of [sharedDir(), ...TOOLS.map(t => path.join(root(), `${t}-memory`))]) {
    try { for (const n of fs.readdirSync(d)) if (n.endsWith('.json') && !n.startsWith('.')) names.add(n.slice(0, -5)); } catch {}
  }
  return [...names];
}

// When a tool starts: merge the game notes that came in its zip (dir: the tool's game-memory/). Returns how many.
export function mergeShipped(dir) {
  let n = 0;
  let names = [];
  try { names = fs.readdirSync(dir).filter(x => x.endsWith('.json') && x !== 'source.json'); } catch { return 0; }
  for (const x of names) {
    try { if (mergeIn(x.slice(0, -5), readJson(path.join(dir, x)), 'shipped', true)) n++; } catch {}
  }
  return n;
}

// At build time: write every game this computer knows into dir (the tool's game-memory/), to ship in the zip.
// Returns the package names written.
export function exportGames(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const out = [];
  for (const pkg of allPkgs()) {
    adoptOld(pkg);
    const m = readJson(path.join(sharedDir(), `${safe(pkg)}.json`));
    if (!m || (!m.learned?.length && !m.notBugs?.length && !m.ads?.length && !m.events?.length)) continue;
    const { merged, ...keep } = m; // which files were merged is about this computer only
    fs.writeFileSync(path.join(dir, `${safe(pkg)}.json`), JSON.stringify(keep, null, 2) + '\n');
    out.push(pkg);
  }
  return out;
}

// The games this computer has a memory for, for a "Known games" list and to fill in the genre:
// [{ pkg, name, type, notes }], newest first.
export function knownGames() {
  const out = [];
  for (const pkg of allPkgs()) {
    try { adoptOld(pkg); } catch {}
    const m = readJson(path.join(sharedDir(), `${safe(pkg)}.json`));
    if (!m || (!m.learned?.length && !m.ads?.length)) continue;
    out.push({ pkg, name: m.name || null, type: m.type || null, notes: m.learned?.length || 0, ads: m.ads?.length || 0, events: m.events?.length || 0, updated: m.updated || null });
  }
  return out.sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
}
export const knownGame = pkg => knownGames().find(g => g.pkg === safe(pkg)) || null;

// Game memory from a link (the tools' private Drive file: { updated, games: { pkg: memory } }), merged like a zip's
// notes. The link lives in each tool (game-memory/source.json), never in this public repo. Checks at most every
// maxAgeMs; never throws. Returns { merged } or { error }.
export async function updateMemory(url, { maxAgeMs = 10 * 60_000, timeoutMs = 15_000 } = {}) {
  if (!url) return { merged: 0 };
  const drive = String(url).match(/drive\.google\.com\/(?:file\/d\/|open\?id=)([\w-]{20,})/);
  if (drive) url = `https://drive.google.com/uc?export=download&id=${drive[1]}`; // a Drive share link: the file itself
  const stamp = path.join(sharedDir(), '.download.json');
  try {
    const last = readJson(stamp) || {};
    if (last.url === url && last.checkedAt && Date.now() - last.checkedAt < maxAgeMs) return { merged: 0 };
    const r = await fetch(url, { headers: { 'User-Agent': 'gd-tools' }, signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) throw new Error(`${r.status} from the memory link`);
    const bundle = JSON.parse(await r.text());
    let merged = 0;
    for (const [pkg, m] of Object.entries(bundle?.games || {})) { try { if (mergeIn(pkg, m, 'shipped', true)) merged++; } catch {} }
    writeJson(stamp, { url, checkedAt: Date.now(), updated: bundle?.updated || null });
    return { merged };
  } catch (e) {
    return { merged: 0, error: e.message };
  }
}

// All game files in dir as one bundle (what goes on Drive).
export function bundleOf(dir) {
  const games = {};
  let names = [];
  try { names = fs.readdirSync(dir).filter(x => x.endsWith('.json') && !x.startsWith('.') && x !== 'source.json'); } catch {}
  for (const x of names) { const m = readJson(path.join(dir, x)); if (m?.learned) games[x.slice(0, -5)] = m; }
  const updated = Object.values(games).map(m => m.updated || '').sort().at(-1) || null;
  return { updated, games };
}

export function memoryFor(tool) {
  const file = pkg => path.join(sharedDir(), `${safe(pkg)}.json`);

  function readMemory(pkg) {
    try { adoptOld(pkg); } catch {}
    return { learned: [], notBugs: [], ads: [], events: [], ...(readJson(file(pkg)) || {}) };
  }
  function save(pkg, fn) {
    if (!pkg) return;
    const m = readMemory(pkg);
    fn(m);
    m.learned = m.learned.slice(-MAX);
    m.notBugs = m.notBugs.slice(-MAX);
    m.ads = m.ads.slice(-MAX);
    m.events = m.events.slice(-MAX);
    m.updated = new Date().toISOString();
    writeJson(file(pkg), m);
  }

  // items: strings or { text } (newest kept when the list is full).
  function rememberLearned(pkg, items, version) {
    const list = (items || []).map(x => String(x?.text ?? x).trim()).filter(Boolean);
    if (!list.length) return;
    save(pkg, m => {
      for (const text of list) {
        m.learned = m.learned.filter(x => !same(x.text, text));
        m.learned.push({ text: text.slice(0, 300), version: version || null, at: today(), tool });
      }
    });
  }
  function rememberNotBug(pkg, bug, why, version) {
    save(pkg, m => {
      m.notBugs = m.notBugs.filter(x => !same(x.title, bug.title));
      m.notBugs.push({ title: String(bug.title).slice(0, 200), why: String(why || '').slice(0, 300), version: version || null, at: today() });
    });
  }
  // The game's name and genre (the genre the tester picked or the tool found), so the next run of any tool fills it in.
  function rememberGame(pkg, { name, type } = {}) {
    if (!pkg || (!name && !type)) return;
    save(pkg, m => { if (name) m.name = String(name).slice(0, 100); if (type) m.type = String(type).slice(0, 40); });
  }
  // The ad map (Analytics Autopilot, from the ad SDK logs of a test): [{ type, placement, trigger, count }]. type:
  // interstitial, rewarded, banner, appopen. trigger: what was on screen or done just before it showed. A newer test
  // replaces an older line of the same ad and placement, but keeps the old trigger when the new one has none.
  function rememberAds(pkg, ads, version) {
    const list = (ads || []).filter(a => a?.type);
    if (!list.length) return;
    save(pkg, m => {
      for (const a of list) {
        const k = `${a.type} ${a.placement || ''}`.trim();
        const old = m.ads.find(x => same(x.k, k));
        m.ads = m.ads.filter(x => !same(x.k, k));
        m.ads.push({ k, type: String(a.type).slice(0, 20), placement: a.placement ? String(a.placement).slice(0, 80) : null,
          trigger: String(a.trigger || old?.trigger || '').slice(0, 200) || null, count: Number(a.count) || 0, version: version || null, at: today() });
      }
    });
  }
  // Events and what fires them (Analytics Autopilot): [{ name, trigger }], same rules as rememberAds.
  function rememberEvents(pkg, events, version) {
    const list = (events || []).filter(e => e?.name);
    if (!list.length) return;
    save(pkg, m => {
      for (const e of list) {
        const k = String(e.name).slice(0, 80);
        const old = m.events.find(x => same(x.k, k));
        m.events = m.events.filter(x => !same(x.k, k));
        m.events.push({ k, name: k, trigger: String(e.trigger || old?.trigger || '').slice(0, 200) || null, version: version || null, at: today() });
      }
    });
  }
  const forgetNotBug = (pkg, title) => save(pkg, m => { m.notBugs = m.notBugs.filter(x => !same(x.title, title)); });

  // The block for Claude's instructions, or ''. Not-bugs are for QA only (the other tools do not log bugs).
  function memoryBlock(pkg) {
    const m = readMemory(pkg);
    const notBugs = tool === 'qa' ? m.notBugs : [];
    if (!m.learned.length && !notBugs.length && !m.ads.length && !m.events.length) return '';
    const out = ['# What earlier runs of this game learned (on this computer, or shipped with the tool)', ''];
    if (m.learned.length) {
      out.push('How to play it, found out in earlier runs, oldest first. Start from this instead of finding it out again, but check',
        'it: a new version can change things. When two lines disagree, the LATER one wins (it was learned after). When',
        'something here turned out wrong, learn the right way.');
      for (const x of m.learned) out.push(`- ${x.at ? `(${x.at}${x.version ? `, v${x.version}` : ''}) ` : ''}${x.text}`);
      out.push('');
    }
    if (m.ads.length) {
      out.push('Ads seen in earlier tests (from the ad SDK logs), with what came just before each. Use it to reach each ad',
        'quickly; an ad that no longer shows where it used to may be a change in this build:');
      for (const a of m.ads) out.push(`- ${a.type}${a.placement ? `, placement ${a.placement}` : ''}${a.trigger ? `: ${a.trigger}` : ''}${a.at ? ` (${a.at}${a.version ? `, v${a.version}` : ''})` : ''}`);
      out.push('');
    }
    if (m.events.length) {
      out.push('Events seen in earlier tests and what fired them:');
      for (const e of m.events) out.push(`- ${e.name}${e.trigger ? `: ${e.trigger}` : ''}`);
      out.push('');
    }
    if (notBugs.length) {
      out.push('The tester said these are NOT bugs. Do not log them again (log it only if it is clearly worse than this):');
      for (const x of notBugs) out.push(`- ${x.title}${x.why ? ` (tester: ${x.why})` : ''}`);
      out.push('');
    }
    return out.join('\n') + '\n';
  }

  return { readMemory, rememberLearned, rememberNotBug, forgetNotBug, rememberGame, rememberAds, rememberEvents, memoryBlock };
}
