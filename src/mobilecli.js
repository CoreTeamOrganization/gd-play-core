// mobilecli (github.com/mobile-next/mobilecli): a faster way to take screenshots and send taps on Android.
// Measured on a Samsung (Android 16), in games:
//   screenshot   raw adb 1.1 s (PNG 3 s)   ->  mobilecli JPEG 0.25 s
//   tap          adb 0.11 s                 ->  mobilecli 0.05 s
// Everything else (holds, paths, steering, two fingers, installs) stays on adb.
//
// It is optional and never in the way:
//   - One fixed version, downloaded once to ~/.gd-tools/mobilecli/<version>/ and checked against the npm checksum.
//     The tools' setup downloads it; a tool that has not got it yet starts the download in the background on first
//     use and plays with adb meanwhile.
//   - GD_PHONE_ENGINE=adb turns it off.
//   - Any failure falls back to adb. Two failures in a row pause it for 10 minutes, for every process (the pause is a
//     file: each Claude move is a new act.js process).
//   - Its daemon on the computer stays up between moves (that is what makes it fast). Its helper on the phone holds the
//     phone's UI reader, so "uiautomator dump" fails while it runs. stop() hands the phone back: uiNodes() calls it
//     first, and a tool calls it when a run ends. The helper also exits by itself after 5 minutes without requests.
// Nothing here sends data anywhere; DO_NOT_TRACK is set anyway.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';

export const VERSION = '1.0.23';
// dist.integrity of @mobilenext/mobilecli-<platform>@VERSION on registry.npmjs.org
const PACKAGES = {
  'darwin-arm64': 'sha512-3IlJfFqD+xEdWjCof9UrTIsPJiWSMd3A1Kf6UmO+EuTY61Chd1aw1eI4bSgtRCWjM65Qo8sNPh0QBQUKNcI7Ag==',
  'darwin-amd64': 'sha512-XZP1oyxYPIe5nS1T0xjpdKIrTHBjvHeN+WwslWlQAdZRgWuVt4QDHVbmAOrs8EN0YrcPLbNzsmRYH/hSrC5/Sw==',
  'windows-amd64': 'sha512-n1PbH/1t58UZ+raMrk+BhUIbVbRqVuGCe/ALtltwHsL2TqsdK44JtnyqtFQaOAze07/s0ykhsX5sTIV1BhX4UA==',
  'windows-arm64': 'sha512-sB7vRsc6jIazABxf6rB1z7YeNGm9WnRUEtiLRDNj9OdNXkYI22Ne37vkdpuRWbL5YsqYHs0tRnwEZC2iWEJVyQ==',
  'linux-amd64': 'sha512-nIwtx1v1cDLXXsUHX2KzJiUY1f5vd0b/Pzt9wIcKucREUEDX9fBfadXLhB3gF37lAMvd/+fzZ19+v7kCPUZQ+w==',
  'linux-arm64': 'sha512-aAyGT0/94UAs7rRC30vzpfLruVtpqYYVc/kwoNyez1mxrXGc8Wir5tWGCkiv42A1dc9QvN4gw6IgEJrY2s9hgQ==',
};
const GD = process.env.GD_TOOLS_DIR || path.join(os.homedir(), '.gd-tools');
const PLATFORM = `${{ darwin: 'darwin', win32: 'windows', linux: 'linux' }[process.platform]}-${{ arm64: 'arm64', x64: 'amd64' }[process.arch]}`;
const EXE = `mobilecli-${PLATFORM}${process.platform === 'win32' ? '.exe' : ''}`;
const DIR = path.join(GD, 'mobilecli', VERSION);
export const binPath = () => path.join(DIR, EXE);
// Its daemon listens on a socket in this folder; the path must stay under about 100 characters.
const HOME_DIR = path.join(GD, 'mcli');

const off = () => /^adb$/i.test(process.env.GD_PHONE_ENGINE || '');
export const installed = () => fs.existsSync(binPath());

// ------------------------------------------------------------------ download (setup, or in the background)
// A .tgz from npm (one top folder, "package/") into dir.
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
    if (rel && !rel.split('/').includes('..') && (type === '0' || type === '\0')) {
      const to = path.join(dir, rel);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, buf.subarray(o, o + size));
    }
    o += Math.ceil(size / 512) * 512;
  }
}

// Download and check it. Returns { ok: true } or { ok: false, error }. Never throws. One download at a time.
let downloading = null;
export function ensure({ timeoutMs = 120_000 } = {}) {
  if (installed()) return Promise.resolve({ ok: true, version: VERSION });
  if (!downloading) downloading = download(timeoutMs).finally(() => { downloading = null; });
  return downloading;
}
async function download(timeoutMs) {
  try {
    const want = PACKAGES[PLATFORM];
    if (!want) return { ok: false, error: `no mobilecli for ${PLATFORM}` };
    const name = `mobilecli-${PLATFORM}`;
    const r = await fetch(`https://registry.npmjs.org/@mobilenext/${name}/-/${name}-${VERSION}.tgz`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return { ok: false, error: `download failed (${r.status})` };
    const gz = Buffer.from(await r.arrayBuffer());
    const got = `sha512-${crypto.createHash('sha512').update(gz).digest('base64')}`;
    if (got !== want) return { ok: false, error: 'the download does not match its checksum, not used' };
    const tmp = `${DIR}.tmp-${process.pid}`;
    fs.rmSync(tmp, { recursive: true, force: true });
    untar(gz, tmp);
    const exe = path.join(tmp, EXE);
    if (!fs.existsSync(exe)) { fs.rmSync(tmp, { recursive: true, force: true }); return { ok: false, error: 'the download has no program in it' }; }
    if (process.platform !== 'win32') fs.chmodSync(exe, 0o755);
    execFileSync(exe, ['--version'], { timeout: 20_000, stdio: 'ignore' }); // it must start
    fs.rmSync(DIR, { recursive: true, force: true });
    fs.renameSync(tmp, DIR);
    return { ok: true, version: VERSION };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// ------------------------------------------------------------------ running it
let adbDir = null;
export function setAdb(adbFile) { adbDir = adbFile && adbFile !== 'adb' ? path.dirname(adbFile) : null; }

let fails = 0, used = false, note = null;
const PAUSE_FILE = path.join(HOME_DIR, 'paused-until');
const pausedUntil = () => { try { return Number(fs.readFileSync(PAUSE_FILE, 'utf8')) || 0; } catch { return 0; } };
// Ready to use right now? Starts the download in the background when it is missing.
export function usable() {
  if (off() || Date.now() < pausedUntil()) return false;
  if (!installed()) { ensure().catch(() => {}); return false; }
  return true;
}
// mobilecli calls adb from PATH: the tool's adb first (ADB_PATH can be set after this module loaded).
function adbFolder() {
  if (adbDir) return adbDir;
  if (process.env.ADB_PATH && fs.existsSync(process.env.ADB_PATH)) return path.dirname(process.env.ADB_PATH);
  const own = path.join(GD, 'platform-tools');
  return fs.existsSync(own) ? own : null;
}
function env() {
  const dir = adbFolder();
  return {
    ...process.env,
    PATH: dir ? `${dir}${path.delimiter}${process.env.PATH || ''}` : process.env.PATH,
    MOBILECLI_HOME: HOME_DIR,
    MOBILECLI_DEVICE_SERVER_IDLE_TIMEOUT: '5m',
    DO_NOT_TRACK: '1',
  };
}
// One command. Returns its output, or null after a failure (the caller then uses adb).
export function run(args, { binary = false, timeout = 15_000 } = {}) {
  if (!usable()) return null;
  const device = process.env.ANDROID_SERIAL ? ['--device', process.env.ANDROID_SERIAL] : [];
  try {
    fs.mkdirSync(HOME_DIR, { recursive: true });
    const out = execFileSync(binPath(), [...args, ...device], { env: env(), timeout, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
    fails = 0; used = true;
    return binary ? out : out.toString();
  } catch (e) {
    fails++;
    note = String(e.stderr || e.message).split('\n').find(Boolean)?.slice(0, 200) || 'failed';
    if (fails >= 2) {
      fails = 0;
      try { fs.writeFileSync(PAUSE_FILE, String(Date.now() + 10 * 60_000)); } catch {}
      console.warn(`[mobilecli] paused for 10 minutes, using adb: ${note}`);
    }
    return null;
  }
}

// Start a long-running command (the screen stream for follow) or a quick one without blocking (swipes while the
// stream runs). Returns the child process, or null when mobilecli is not usable.
export function start(args) {
  if (!usable()) return null;
  const device = process.env.ANDROID_SERIAL ? ['--device', process.env.ANDROID_SERIAL] : [];
  try { return spawn(binPath(), [...args, ...device], { env: env(), stdio: ['ignore', 'pipe', 'pipe'] }); } catch { return null; }
}

// Hand the phone back (its UI reader) and stop the daemon. Safe to call any time.
export function stop() {
  if (!installed() || !fs.existsSync(HOME_DIR)) return;
  used = false;
  try { execFileSync(binPath(), ['daemon', 'stop'], { env: env(), timeout: 15_000, stdio: 'ignore' }); } catch {}
}

// For reports and the setup page.
export function status() {
  return { version: VERSION, installed: installed(), off: off(), paused: Date.now() < pausedUntil(), used, lastError: note };
}
