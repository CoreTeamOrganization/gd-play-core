// gd-play-core loader. Copied into each GD tool as src/play-core.js by gd-play-core/tool/sync.mjs; it is the one part
// that is NOT updated by itself, so keep it small and stable.
//
// Where the play code comes from, first that works:
//   1. GD_PLAY_CORE_DIR (set by the tool for a run, so one run always uses one version)
//   2. the newest version downloaded from GitHub (~/.gd-tools/play-core/current.json)
//   3. the copy bundled with the tool (core-bundled/, made by sync.mjs), so it also works offline
// updateCore() checks GitHub (a public repo, no login) and downloads a newer version. The tools call it when they start
// and before each run, never during one.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = 'CoreTeamOrganization/gd-play-core';
const BRANCH = 'main';
const API = 1; // the core's api number this tool was built for (core.json "api"); a different one is not used
const HOME = path.join(process.env.GD_TOOLS_DIR || path.join(os.homedir(), '.gd-tools'), 'play-core');
const CURRENT = path.join(HOME, 'current.json');
const BUNDLED = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'core-bundled');

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const fits = dir => !!dir && readJson(path.join(dir, 'core.json'))?.api === API && fs.existsSync(path.join(dir, 'src', 'index.js'));

// The newer of the downloaded and the bundled core (by commit date): a new tool release brings a newer bundled core
// than an old download.
const when = d => Date.parse(d || '') || 0;
export function coreDir() {
  if (fits(process.env.GD_PLAY_CORE_DIR)) return process.env.GD_PLAY_CORE_DIR;
  const cur = readJson(CURRENT);
  const bundledDate = readJson(path.join(BUNDLED, 'core.json'))?.date;
  if (cur && fits(cur.dir) && (!fits(BUNDLED) || when(cur.date) >= when(bundledDate))) return cur.dir;
  return BUNDLED;
}
export function coreInfo() {
  const dir = coreDir();
  const c = readJson(path.join(dir, 'core.json')) || {};
  const cur = readJson(CURRENT);
  return { dir, version: c.version || '?', sha: (cur?.dir === dir ? cur.sha : null) || c.sha || 'bundled', date: (cur?.dir === dir ? cur.date : null) || c.date || null, bundled: dir === BUNDLED };
}
export const load = file => import(pathToFileURL(path.join(coreDir(), 'src', file)).href);

// A .tar.gz from GitHub into dir, without its top folder.
function untar(gz, dir) {
  const buf = zlib.gunzipSync(gz);
  for (let o = 0; o + 512 <= buf.length;) {
    const h = buf.subarray(o, o + 512);
    if (h.every(b => b === 0)) break;
    const str = (a, b) => h.subarray(a, b).toString('utf8').replace(/\0.*$/s, '');
    const size = parseInt(str(124, 136).trim() || '0', 8);
    const type = String.fromCharCode(h[156] || 48);
    const name = [str(345, 500), str(0, 100)].filter(Boolean).join('/');
    o += 512;
    const rel = name.split('/').slice(1).join('/');
    if (rel && !rel.split('/').includes('..')) {
      const to = path.join(dir, rel);
      if (type === '5') fs.mkdirSync(to, { recursive: true });
      else if (type === '0' || type === '\0') { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, buf.subarray(o, o + size)); }
    }
    o += Math.ceil(size / 512) * 512;
  }
}

async function get(url, timeoutMs) {
  const r = await fetch(url, { headers: { 'User-Agent': 'gd-tools' }, signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`${r.status} from ${url}`);
  return r;
}

// Returns { updated, sha } or { error }. Checks at most every maxAgeMs; never throws.
// One check at a time: a Start pressed while the check from opening the tool still runs waits for that same check
// (two at once wrote into the same temporary folder).
let running = null;
export function updateCore(opts) {
  if (!running) running = checkAndDownload(opts).finally(() => { running = null; });
  return running;
}
async function checkAndDownload({ maxAgeMs = 10 * 60_000, timeoutMs = 15_000 } = {}) {
  try {
    const cur = readJson(CURRENT) || {};
    if (cur.checkedAt && Date.now() - cur.checkedAt < maxAgeMs) return { updated: false, sha: cur.sha || null };
    const commit = await (await get(`https://api.github.com/repos/${REPO}/commits/${BRANCH}`, timeoutMs)).json();
    const sha = commit.sha, date = commit.commit?.committer?.date || null;
    if (!/^[0-9a-f]{40}$/.test(sha || '')) throw new Error('no commit id from GitHub');
    fs.mkdirSync(HOME, { recursive: true });
    const save = extra => fs.writeFileSync(CURRENT, JSON.stringify({ ...cur, ...extra, checkedAt: Date.now() }, null, 2));
    if (cur.sha === sha && fits(cur.dir)) { save({ date: cur.date || date }); return { updated: false, sha }; }
    const gz = Buffer.from(await (await get(`https://codeload.github.com/${REPO}/tar.gz/${sha}`, timeoutMs * 2)).arrayBuffer());
    const tmp = path.join(HOME, `.${sha}-${process.pid}`);
    fs.rmSync(tmp, { recursive: true, force: true });
    untar(gz, tmp);
    if (readJson(path.join(tmp, 'core.json'))?.api !== API) { fs.rmSync(tmp, { recursive: true, force: true }); save({}); return { updated: false, sha: cur.sha || null, note: 'the newest core needs a newer tool' }; }
    // It must load before it is used (a broken push falls back to the version before).
    execFileSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(path.join(tmp, 'src', 'index.js')).href)})`], { timeout: 30_000, stdio: 'ignore' });
    const dir = path.join(HOME, sha);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.renameSync(tmp, dir);
    save({ sha, dir, date });
    // Keep the newest 3 versions (a running test may still use an older one).
    const old = fs.readdirSync(HOME).filter(n => /^[0-9a-f]{40}$/.test(n) && n !== sha)
      .map(n => ({ n, t: fs.statSync(path.join(HOME, n)).mtimeMs })).sort((a, b) => b.t - a.t).slice(2);
    for (const { n } of old) fs.rmSync(path.join(HOME, n), { recursive: true, force: true });
    return { updated: true, sha };
  } catch (e) {
    return { updated: false, error: e.message };
  }
}
