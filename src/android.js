// Android device helpers over adb. Works with a USB phone (USB debugging on) or an emulator.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync, spawn } from 'node:child_process';
import * as mcli from './mobilecli.js';
import { readJpeg } from './shot.js';

// adb from ADB_PATH in .env, the copy setup.js downloads to ~/.gd-tools, the default Android SDK folders, or PATH.
export function adbPath() {
  const exe = process.platform === 'win32' ? 'adb.exe' : 'adb';
  const candidates = [
    process.env.ADB_PATH,
    path.join(process.env.GD_TOOLS_DIR || path.join(os.homedir(), '.gd-tools'), 'platform-tools', exe),
    path.join(os.homedir(), 'Library/Android/sdk/platform-tools/adb'),
    path.join(os.homedir(), 'AppData/Local/Android/Sdk/platform-tools/adb.exe'),
    path.join(os.homedir(), 'Android/Sdk/platform-tools/adb'),
  ].filter(Boolean);
  const found = candidates.find(p => fs.existsSync(p));
  if (found) return found;
  try { execFileSync('adb', ['version'], { stdio: 'ignore' }); return 'adb'; } catch { return null; }
}

const ADB = adbPath();
mcli.setAdb(ADB);

// mobilecli (mobilecli.js) for screenshots, taps and swipes when it is there; adb otherwise.
// fastEngine.prepare(): download it (setup, start of a run). fastEngine.stop(): hand the phone back. fastEngine.status().
export const fastEngine = { prepare: mcli.ensure, stop: mcli.stop, status: mcli.status, usable: mcli.usable };

// Phones that refuse input from the computer. "adb shell input ..." still ends with success there: the refusal is only
// in its text, so a tap silently did nothing. Learned on a Xiaomi (HyperOS, Android 16): taps, swipes and pm clear all
// need "USB debugging (Security settings)", and that switch needs a SIM card in the phone.
export const INPUT_BLOCKED = 'The phone does not allow taps from the computer, so it cannot be tested this way. On Xiaomi, Redmi and POCO phones: Settings, Additional settings, Developer options, turn on "USB debugging (Security settings)" (it needs a SIM card in the phone and a Mi account), then unplug the phone and plug it back in. Without it, use another phone, or I play.';
export const CLEAR_BLOCKED = 'The phone does not allow clearing a game\'s data from the computer. On Xiaomi, Redmi and POCO phones turn on "USB debugging (Security settings)" in Developer options (it needs a SIM card in the phone), or turn off "Start as a new player".';
const blocked = (text, code) => Object.assign(new Error(text), { code });
const INPUT_REFUSED = /INJECT_EVENTS|Injecting input events requires/i;
// Only commands that send input are checked: other output can name the permission too (dumpsys package lists
// android.permission.INJECT_EVENTS), which once made reading the installed games fail on every phone.
const SENDS_INPUT = /(^|[;&|]\s*|\bdo\s+)input\s/;

export function adb(args, { binary = false, timeout = 30_000 } = {}) {
  if (!ADB) throw new Error('Phone tools (adb) are missing. Close the tool and open it again with the launcher; it downloads them.');
  const serial = process.env.ANDROID_SERIAL && args[0] !== '-s' ? ['-s', process.env.ANDROID_SERIAL] : [];
  // spawnSync rather than execFileSync: stderr is read on success too (where a phone writes a refused input).
  const r = spawnSync(ADB, [...serial, ...args], { timeout, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.error) throw r.error; // not started, or the timeout (code ETIMEDOUT), as before
  const err = r.stderr?.length ? r.stderr.toString() : '';
  if (args[0] === 'shell' && !binary && SENDS_INPUT.test(args.slice(1).join(' ')) && INPUT_REFUSED.test(`${err}\n${r.stdout}`)) throw blocked(INPUT_BLOCKED, 'INPUT_BLOCKED');
  if (r.status !== 0) { // stderr kept on the error, never printed
    const e = new Error(`Command failed: ${ADB} ${[...serial, ...args].join(' ')}\n${err}`);
    throw Object.assign(e, { status: r.status, signal: r.signal, stderr: r.stderr, stdout: r.stdout });
  }
  return binary ? r.stdout : r.stdout.toString().trim();
}

// Before Claude plays: may the computer send taps? { ok, message }. Xiaomi keeps the switch in a system property, so
// it is read without touching the screen; other phones get one key press that does nothing (KEYCODE_UNKNOWN).
export function inputCheck() {
  try {
    const flag = adb(['shell', 'getprop', 'persist.security.adbinput'], { timeout: 10_000 });
    if (flag === '0') return { ok: false, message: INPUT_BLOCKED };
    adb(['shell', 'input', 'keyevent', '0'], { timeout: 10_000 });
    return { ok: true };
  } catch (e) {
    if (e.code === 'INPUT_BLOCKED') return { ok: false, message: INPUT_BLOCKED };
    return { ok: true, note: e.message }; // could not check (a busy phone, an old Android): play and see
  }
}

// All attached devices with their state: device (ready), unauthorized (accept the prompt on the phone), offline.
export function allDevices() {
  return adb(['devices']).split('\n').slice(1).map(l => l.trim().split(/\s+/)).filter(p => p[0]).map(([serial, state]) => ({ serial, state }));
}
export const devices = () => allDevices().filter(d => d.state === 'device').map(d => d.serial);

export function screenSize() {
  const m = /(\d+)x(\d+)/.exec(adb(['shell', 'wm', 'size']).split('\n').pop());
  return { w: Number(m[1]), h: Number(m[2]) };
}

export const isInstalled = pkg => adb(['shell', 'pm', 'list', 'packages', pkg]).split('\n').some(l => l.trim() === `package:${pkg}`);

// Package currently in front (e.g. the game, com.android.vending = Play Store, a browser).
export function foreground() {
  const out = adb(['shell', 'dumpsys', 'window']);
  const m = /mCurrentFocus=Window\{[^ ]+ [^ ]+ ([^/}\s]+)/.exec(out) || /mFocusedApp=.*? ([a-zA-Z0-9_.]+)\//.exec(out);
  return m ? m[1] : null;
}

export const screencap = () => {
  const png = adb(['exec-out', 'screencap', '-p'], { binary: true, timeout: 15_000 });
  if (!png || png.length < 100) throw new Error('empty screenshot');
  return png;
};
// One screenshot as { w, h, data (RGBA) }. The raw format is about twice as fast as PNG (the phone does not compress:
// about 1 s instead of 2 s on a Samsung A36). Raw header: width, height, pixel format (1 = RGBA_8888), and on newer
// Android a colour space, 4 bytes each. Anything unexpected falls back to PNG.
// With mobilecli: a quality 90 JPEG, about 0.3 s instead of 1 s (decoding included). Same size and orientation.
export function fastShot() {
  const jpg = mcli.run(['screenshot', '-f', 'jpeg', '-q', '90', '-o', '-'], { binary: true });
  if (!jpg || jpg.length < 100) return null;
  try { return readJpeg(jpg); } catch { return null; }
}
export function grab(readPng) {
  const fast = fastShot();
  if (fast) return fast;
  try {
    const raw = adb(['exec-out', 'screencap'], { binary: true, timeout: 15_000 });
    const w = raw.readUInt32LE(0), h = raw.readUInt32LE(4), fmt = raw.readUInt32LE(8), head = raw.length - w * h * 4;
    if (fmt === 1 && w > 0 && h > 0 && (head === 12 || head === 16)) return { w, h, data: raw.subarray(head) };
  } catch (e) { if (/device .*not found|no devices|offline|unauthorized/i.test(`${e.message} ${e.stderr || ''}`)) throw e; }
  return readPng(screencap());
}
export function screenshot(file) {
  fs.writeFileSync(file, screencap());
  return file;
}

// The window in front as "package/activity" (for example com.game/com.applovin.adview.AppLovinFullscreenActivity).
export function focusedWindow() {
  const m = /mCurrentFocus=Window\{[^ ]+ [^ ]+ ([^}\s]+)/.exec(adb(['shell', 'dumpsys', 'window'], { timeout: 10_000 }));
  return m ? m[1] : null;
}
export const forceStop = pkg => adb(['shell', 'am', 'force-stop', pkg]);
// Wipe the game's data so it starts like a fresh install (tutorial and first-launch screens show again). Progress is lost.
export function clearData(pkg) {
  let out;
  try { out = adb(['shell', 'pm', 'clear', pkg], { timeout: 60_000 }); }
  catch (e) { if (/CLEAR_APP_USER_DATA/.test(`${e.message} ${e.stderr || ''}`)) throw blocked(CLEAR_BLOCKED, 'CLEAR_BLOCKED'); throw e; }
  if (/CLEAR_APP_USER_DATA/.test(out)) throw blocked(CLEAR_BLOCKED, 'CLEAR_BLOCKED');
  if (!/Success/i.test(out)) throw new Error('the game data could not be cleared');
}
// Installed version name, for example "1.0.2". Null when it cannot be read.
export function appVersion(pkg) {
  try { return /versionName=(\S+)/.exec(adb(['shell', 'dumpsys', 'package', pkg], { timeout: 15_000 }))?.[1] || null; } catch { return null; }
}
// Screen on and unlocked? Play needs both: the game pauses when the screen goes off.
export function screenState() {
  const power = adb(['shell', 'dumpsys', 'power'], { timeout: 10_000 });
  const win = adb(['shell', 'dumpsys', 'window'], { timeout: 10_000 });
  return { awake: !/mWakefulness=(Asleep|Dozing)/.test(power), locked: /isKeyguardShowing=true|mDreamingLockscreen=true|mShowingLockscreen=true/.test(win) };
}
// "Stay awake while charging" (Developer options). Turned on for a run, then put back as it was.
export const getStayOn = () => adb(['shell', 'settings', 'get', 'global', 'stay_on_while_plugged_in']).trim();
export const setStayOn = value => adb(['shell', 'settings', 'put', 'global', 'stay_on_while_plugged_in', String(value)]);
export const wake = () => adb(['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP']);

export const tap = (x, y) => {
  if (mcli.run(['io', 'tap', `${Math.round(x)},${Math.round(y)}`]) !== null) return '';
  return adb(['shell', 'input', 'tap', String(Math.round(x)), String(Math.round(y))]);
};
// n quick taps on one spot in one shell call (about 60 ms each), for "tap 9 times fast" spots such as hidden dev panels.
// Learned in GD Analytics Autopilot: 8 taps 300 ms apart were too slow to open a dev panel; this opens it in 0.6 s.
export const rapidTap = (x, y, n) => adb(['shell', `for i in ${Array.from({ length: n }, (_, i) => i + 1).join(' ')}; do input tap ${Math.round(x)} ${Math.round(y)}; done`]);
export const swipe = (x1, y1, x2, y2, ms = 300) => {
  const pts = [x1, y1, x2, y2].map(v => String(Math.round(v)));
  if (mcli.run(['io', 'swipe', pts.join(','), '--duration', String(Math.round(ms))], { timeout: ms + 15_000 }) !== null) return '';
  return adb(['shell', 'input', 'swipe', ...pts, String(ms)]);
};
// One finger kept down across several calls, so a move can look (screenshots) while it holds: aim, then fire on
// release. Each is one shell call (about 0.1 to 0.2 s). Always end with touchUp.
export const touchDown = (x, y) => adb(['shell', `input motionevent DOWN ${Math.round(x)} ${Math.round(y)}`]);
export const touchMove = (x, y) => adb(['shell', `input motionevent MOVE ${Math.round(x)} ${Math.round(y)}`]);
export const touchUp = (x, y) => adb(['shell', `input motionevent UP ${Math.round(x)} ${Math.round(y)}`]);
// Press at x1,y1, drag to x2,y2, keep holding for ms, then release. For joysticks and press-and-hold controls.
// Runs on the phone in one shell call so the hold time is accurate. Falls back to a slow swipe on old Android.
export function hold(x1, y1, x2, y2, ms) {
  const [a, b, c, e] = [x1, y1, x2, y2].map(v => String(Math.round(v)));
  const mid = [Math.round((x1 + x2) / 2), Math.round((y1 + y2) / 2)].join(' ');
  const script = `input motionevent DOWN ${a} ${b}; input motionevent MOVE ${mid}; input motionevent MOVE ${c} ${e}; sleep ${(ms / 1000).toFixed(2)}; input motionevent UP ${c} ${e}`;
  try { adb(['shell', script], { timeout: ms + 20_000 }); }
  catch (e) { if (e.code === 'INPUT_BLOCKED') throw e; swipe(x1, y1, x2, y2, ms); }
}
// Press at the first point, move through all the points without lifting, release. One shell call, so the finger
// stays down the whole time. Each "input motionevent" takes the phone about MOVE_MS, so the path is cut into
// about ms / MOVE_MS steps, spread over the segments by their length (even speed).
const MOVE_MS = 60;
// maxStepPx: the longest jump between two touch points. Many games only mark where a touch point lands (cream, lip
// gloss, thin brushes), so long jumps leave gaps: a full-face scrub at 350 px per point left half the scars without
// cream. When the path needs more points than ms allows, it takes longer.
// fling: let go while still moving (throw, flick), with no hold before the release.
export function pressPath(pts, ms, maxStepPx = Infinity, { fling = false } = {}) {
  const r = v => String(Math.round(v));
  const seg = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); seg.push(l); total += l; }
  const steps = Math.min(400, Math.max(pts.length - 1, Math.round(ms / MOVE_MS), Math.ceil(total / maxStepPx)));
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const n = Math.max(1, Math.round(steps * (total ? seg[i - 1] / total : 1 / seg.length)));
    for (let k = 1; k <= n; k++) out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k / n, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k / n]);
  }
  const last = out.at(-1);
  // A short hold after pressing and before releasing, as in ios.js: a finger that lets go while moving flings
  // physics objects, and some games pick an object up on touch, not on the first move.
  const script = [`input motionevent DOWN ${r(out[0][0])} ${r(out[0][1])}`, 'sleep 0.12',
    ...out.slice(1).map(([x, y]) => `input motionevent MOVE ${r(x)} ${r(y)}`),
    ...(fling ? [] : ['sleep 0.3']), `input motionevent UP ${r(last[0])} ${r(last[1])}`].join('; ');
  try { adb(['shell', script], { timeout: out.length * MOVE_MS * 3 + 30_000 }); }
  catch (e) {
    if (e.code === 'INPUT_BLOCKED') throw e;
    const each = Math.max(100, Math.round(ms / (pts.length - 1)));
    for (let i = 1; i < pts.length; i++) swipe(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], each);
  }
}
// Real multi-touch: two or more fingers at once (gas held while steering, two-thumb controls). "input" has one
// finger only and raw /dev/input writes are blocked on most phones, so a small helper (android-helper/MultiTouch.java,
// built to src/gd-multitouch.dex) runs like "input" does, as the adb shell user, and injects MotionEvents with several
// pointers. Returns false when the helper cannot run (the caller falls back), else a promise.
const MT_DEX = '/data/local/tmp/gd-multitouch.dex';
let mtReady;
function multiTouchHelper() {
  if (mtReady !== undefined) return mtReady;
  mtReady = false;
  try {
    const local = new URL('./gd-multitouch.dex', import.meta.url).pathname;
    if (!fs.existsSync(local)) return mtReady;
    const size = fs.statSync(local).size;
    const there = adb(['shell', `stat -c %s ${MT_DEX} 2>/dev/null || echo 0`]);
    if (Number(there) !== size) adb(['push', local, MT_DEX]);
    mtReady = true;
  } catch {}
  return mtReady;
}
// fingers: [[[x, y, ms], [x, y, ms], ...], ...]: each finger presses at its first point at that time (ms from the
// start), moves in straight lines through its points and lifts at the last one. Screen pixels in the orientation the
// game is shown in. [x, y, ms, 'up'] lifts the finger there; its next point presses it again.
export function multiTouch(fingers, stepMs = 60) {
  if (!multiTouchHelper()) return false;
  const end = Math.max(...fingers.map(f => f.at(-1)[2]));
  const times = new Set(fingers.flatMap(f => f.map(p => p[2])));
  for (let k = 0; k <= end; k += stepMs) times.add(k);
  const ticks = [...times].sort((a, b) => a - b);
  const where = (f, ms) => { // the finger's spot at ms, or null when it is up
    for (let i = 0; i < f.length; i++) {
      const p = f[i], q = f[i + 1];
      if (ms < p[2]) return null;
      if (!q) return ms === p[2] && p[3] !== 'up' ? [p[0], p[1]] : null;
      if (p[3] === 'up') { if (ms < q[2]) return null; continue; }
      if (ms <= q[2]) { const a = q[2] === p[2] ? 1 : (ms - p[2]) / (q[2] - p[2]); return [p[0] + (q[0] - p[0]) * a, p[1] + (q[1] - p[1]) * a]; }
    }
    return null;
  };
  const state = fingers.map(() => null), cmds = [];
  let prev = 0;
  for (const ms of ticks) {
    if (ms > prev) cmds.push(`s ${Math.round(ms - prev)}`);
    prev = ms;
    fingers.forEach((f, id) => {
      const at = where(f, ms), s = state[id];
      if (at) {
        const [x, y] = at.map(Math.round);
        if (!s) cmds.push(`d ${id} ${x} ${y}`); else if (s[0] !== x || s[1] !== y) cmds.push(`m ${id} ${x} ${y}`);
        state[id] = [x, y];
      } else if (s && ms > f[0][2]) { cmds.push(`u ${id}`); state[id] = null; }
    });
  }
  // Not blocking, so act.js can take screenshots while the fingers are down. Resolves true when done.
  return new Promise((resolve, reject) => {
    const p = spawnAdb(['shell', `CLASSPATH=${MT_DEX} app_process / MultiTouch "${cmds.join(';')}"`]);
    const timer = setTimeout(() => p.kill(), end + 60_000);
    p.on('error', e => { clearTimeout(timer); reject(e); });
    p.on('close', () => { clearTimeout(timer); resolve(true); });
  });
}
// Rub: press on the tool at x,y, then back and forth over the box, release. Side to side in rows, or with
// vertical = true up and down in columns. Returns { pts, maxStep }: pass maxStep to pressPath().
//  - maxStep: the longest jump between touch points, about a sixth of the box's short side, 25 to 120 px
//    (lips 25 px, a face 120 px). Fine tools need close points; big soft tools do not mind.
//  - The path fits the time at that spacing: as many lines as fit (SCRUB_GAP_PX apart on big areas, down to 15 px on
//    small ones), then as many passes as fit. Every second pass is shifted by half a line, so passes fill the gaps.
const SCRUB_GAP_PX = 80;
export function scrubPoints(x, y, x1, y1, x2, y2, seconds, vertical = false) {
  const [lx, hx] = [Math.min(x1, x2), Math.max(x1, x2)], [ly, hy] = [Math.min(y1, y2), Math.max(y1, y2)];
  const bw = hx - lx, bh = hy - ly;
  const span = vertical ? bw : bh, lineLen = Math.max(1, vertical ? bh : bw);
  const maxStep = Math.max(25, Math.min(120, Math.min(bw, bh) / 6));
  const budget = (seconds * 1000 / MOVE_MS) * maxStep; // path length that fits the time
  let lines = Math.max(Math.min(8, Math.floor(span / 15) + 1), 3, Math.min(22, Math.round(span / SCRUB_GAP_PX) + 1));
  if (lines * lineLen > budget) lines = Math.max(3, Math.floor(budget / lineLen));
  const passes = Math.max(1, Math.min(6, Math.floor(budget / (lines * lineLen))));
  const pts = [[x, y]];
  for (let p = 0; p < passes; p++) {
    const shift = p % 2 ? 0.5 : 0;
    for (let i = 0; i < lines; i++) {
      const k = p % 2 ? lines - 1 - i : i; // one way, then back, so the passes join without a jump
      const f = Math.min(1, (k + 0.25 + shift * 0.5) / (lines - 0.5));
      const flip = (i + p) % 2;
      if (vertical) { const cx = lx + bw * f; pts.push([cx, flip ? hy : ly], [cx, flip ? ly : hy]); }
      else { const ry = ly + bh * f; pts.push([flip ? hx : lx, ry], [flip ? lx : hx, ry]); }
    }
  }
  return { pts, maxStep };
}
// Runner steering: ONE held press at height y that slides to each x in turn and stays there. legs: [[x, ms], ...]
// in pixels. Drag-to-move runners follow the finger while it is down; lifting it can stop or reset the steering.
// One shell call, so the timing on the phone is right. Each slide is 3 small moves (about 0.2 s).
// opts.resume: the game's launcher activity. The game is reopened from freeze IN THE SAME shell call, so the finger
// goes down as soon as it is in front (reopening from node first let the crowd run about 1 s with no finger).
// opts.freezeFile: a file on the phone. The screenshot is taken there while the finger is still down, then the
// finger lifts and Home pauses the game at once (a screenshot after lifting let it run unsteered for about 1 s).
export function steer(y, legs, opts = {}) {
  const r = Math.round, script = [];
  if (opts.resume) script.push(`am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n ${opts.resume} >/dev/null 2>&1`);
  script.push(`input motionevent DOWN ${r(legs[0][0])} ${r(y)}`);
  let x = legs[0][0], total = 0;
  legs.forEach(([nx, ms], i) => {
    const moves = i === 0 ? [x + 2] : [1, 2, 3].map(k => x + (nx - x) * k / 3); // the first leg: a tiny move starts the drag
    for (const mx of moves) script.push(`input motionevent MOVE ${r(mx)} ${r(y)}`);
    x = i === 0 ? x + 2 : nx;
    const rest = Math.max(0, ms - moves.length * MOVE_MS);
    if (rest) script.push(`sleep ${(rest / 1000).toFixed(2)}`);
    total += ms;
  });
  if (opts.freezeFile) script.push(`screencap ${opts.freezeFile}`);
  script.push(`input motionevent UP ${r(x)} ${r(y)}`);
  if (opts.freezeFile) script.push('input keyevent KEYCODE_HOME');
  // Not blocking, so act.js can take screenshots while the finger is down.
  return new Promise((resolve, reject) => {
    const p = spawnAdb(['shell', script.join('; ')]);
    const timer = setTimeout(() => p.kill(), total + 30_000);
    p.on('error', e => { clearTimeout(timer); reject(e); });
    p.on('close', () => { clearTimeout(timer); resolve(); });
  });
}
export const back = () => adb(['shell', 'input', 'keyevent', 'KEYCODE_BACK']);
// Reopen the game from freeze and run one input command (tap, swipe) in the same shell call: no unsteered gap.
export const resumeThen = (activity, input) => adb(['shell', `am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n ${activity} >/dev/null 2>&1; ${input}`], { timeout: 30_000 });
// freeze without a steer: screenshot and Home in one shell call, so the game is paused as soon as it is captured.
export const freezeNow = file => adb(['shell', `screencap ${file}; input keyevent KEYCODE_HOME`], { timeout: 20_000 });
// A raw screenshot saved on the phone (steer freezeFile, freezeNow) as { w, h, data (RGBA) }, like grab().
export function pullRaw(file) {
  const raw = adb(['exec-out', 'cat', file], { binary: true, timeout: 15_000 });
  const w = raw.readUInt32LE(0), h = raw.readUInt32LE(4), fmt = raw.readUInt32LE(8), head = raw.length - w * h * 4;
  if (fmt === 1 && w > 0 && h > 0 && (head === 12 || head === 16)) return { w, h, data: raw.subarray(head) };
  throw new Error('frozen screenshot unreadable');
}
// The activity the launcher opens (am start needs it): "com.game/.SplashActivity".
export function launcherActivity(pkg) {
  const out = adb(['shell', 'cmd', 'package', 'resolve-activity', '--brief', '-c', 'android.intent.category.LAUNCHER', pkg]);
  return out.split('\n').map(l => l.trim()).filter(l => l.startsWith(`${pkg}/`)).pop() || null;
}
export const launch = pkg => adb(['shell', 'monkey', '-p', pkg, '-c', 'android.intent.category.LAUNCHER', '1']);
// -p com.android.vending: open Google Play directly (Samsung phones otherwise ask "Open with Galaxy Store or Play Store").
export const openStorePage = pkg => adb(['shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', `market://details?id=${pkg}`, '-p', 'com.android.vending']);

// Native UI elements (works for the Play Store, not inside Unity games).
export function uiNodes() {
  mcli.stop(); // its phone helper holds the UI reader; uiautomator fails while it runs
  adb(['shell', 'uiautomator', 'dump', '/sdcard/hf-ui.xml'], { timeout: 20_000 });
  const xml = adb(['exec-out', 'cat', '/sdcard/hf-ui.xml']);
  return [...xml.matchAll(/<node [^>]*?text="([^"]*)"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)]
    .map(m => ({ text: m[1], x: (+m[2] + +m[4]) / 2, y: (+m[3] + +m[5]) / 2 }));
}

export function info(serial) {
  const prop = k => adb(['-s', serial, 'shell', 'getprop', k]);
  return {
    model: `${prop('ro.product.manufacturer')} ${prop('ro.product.model')}`,
    android: prop('ro.build.version.release'),
    size: adb(['-s', serial, 'shell', 'wm', 'size']).split('\n').pop().replace(/.*: /, ''),
    playStore: adb(['-s', serial, 'shell', 'pm', 'list', 'packages', 'com.android.vending']).includes('com.android.vending'),
  };
}

export const sleep = ms => new Promise(r => setTimeout(r, ms));

// aapt from the Android SDK build-tools (newest version), or AAPT_PATH in .env. Reads an APK's package and name.
export function aaptPath() {
  if (process.env.AAPT_PATH && fs.existsSync(process.env.AAPT_PATH)) return process.env.AAPT_PATH;
  for (const sdk of [path.join(os.homedir(), 'Library/Android/sdk'), path.join(os.homedir(), 'AppData/Local/Android/Sdk'), path.join(os.homedir(), 'Android/Sdk')]) {
    const bt = path.join(sdk, 'build-tools');
    if (!fs.existsSync(bt)) continue;
    const versions = fs.readdirSync(bt).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const v of versions) for (const exe of ['aapt', 'aapt.exe']) if (fs.existsSync(path.join(bt, v, exe))) return path.join(bt, v, exe);
  }
  return null;
}

// { pkg, label } of an APK file, or null if aapt is not available or the file is not a readable APK.
export function apkInfo(file) {
  const aapt = aaptPath();
  if (!aapt) return null;
  try {
    const out = execFileSync(aapt, ['dump', 'badging', file], { maxBuffer: 64 * 1024 * 1024, timeout: 60_000 }).toString();
    const pkg = /package: name='([^']+)'/.exec(out)?.[1];
    return pkg ? { pkg, label: /application-label:'([^']*)'/.exec(out)?.[1] || null } : null;
  } catch { return null; }
}

export const packages = () => adb(['shell', 'pm', 'list', 'packages']).split('\n').map(l => l.trim().replace(/^package:/, '')).filter(Boolean);

// ---------------------------------------------------------------- QA additions (GD QA Autopilot)

// A long-running adb command (logcat), on the phone in ANDROID_SERIAL.
export function spawnAdb(args) {
  if (!ADB) throw new Error('Phone tools (adb) are missing.');
  const serial = process.env.ANDROID_SERIAL ? ['-s', process.env.ANDROID_SERIAL] : [];
  return spawn(ADB, [...serial, ...args], { stdio: ['ignore', 'pipe', 'ignore'] });
}

// Process ids of the game (empty when it is not running).
export function gamePids(pkg) {
  try { return adb(['shell', 'pidof', pkg], { timeout: 10_000 }).split(/\s+/).filter(Boolean).map(Number); } catch { return []; }
}

export const home = () => adb(['shell', 'input', 'keyevent', 'KEYCODE_HOME']);
export const screenOff = () => adb(['shell', 'input', 'keyevent', 'KEYCODE_SLEEP']);
// Wake, and swipe the lock screen away when it has no PIN.
export async function screenOn() {
  wake();
  await sleep(800);
  try { if (screenState().locked) { const { w, h } = screenSize(); swipe(w / 2, h * 0.8, w / 2, h * 0.3, 250); await sleep(800); } } catch {}
  return screenState();
}

// Internet off or on: Wi-Fi and mobile data. Returns true when the phone really is offline (or online) afterwards.
export function setOnline(on) {
  for (const what of ['wifi', 'data']) { try { adb(['shell', 'svc', what, on ? 'enable' : 'disable']); } catch {} }
}
export function isOnline() {
  try { return !/Active default network: none/.test(adb(['shell', 'dumpsys', 'connectivity'], { timeout: 15_000 })); } catch { return null; }
}

// Clock change for timers. Needs a rooted phone or an emulator: Android does not let adb set the time otherwise.
// Returns null when done, or why it could not be done.
export function shiftClock(hours) {
  try { adb(['shell', 'settings', 'put', 'global', 'auto_time', '0']); } catch {}
  const phoneNow = () => Number(adb(['shell', 'date', '+%s'])) || 0;
  const target = new Date(((phoneNow() || Math.floor(Date.now() / 1000)) + Math.round(hours * 3600)) * 1000);
  const p2 = n => String(n).padStart(2, '0');
  // toybox date: MMDDhhmmCCYY.ss, here in UTC (-u).
  const stamp = `${p2(target.getUTCMonth() + 1)}${p2(target.getUTCDate())}${p2(target.getUTCHours())}${p2(target.getUTCMinutes())}${target.getUTCFullYear()}.${p2(target.getUTCSeconds())}`;
  for (const cmd of [['shell', 'su', '0', 'date', '-u', stamp], ['shell', 'date', '-u', stamp]]) {
    try { adb(cmd); } catch { continue; }
    if (Math.abs(phoneNow() - target.getTime() / 1000) < 120) return null;
  }
  try { adb(['shell', 'settings', 'put', 'global', 'auto_time', '1']); } catch {}
  return 'This phone does not allow changing the clock over USB (it needs a rooted phone or an emulator).';
}
export function restoreClock() { try { adb(['shell', 'settings', 'put', 'global', 'auto_time', '1']); } catch {} }

export function uninstall(pkg) { try { adb(['uninstall', pkg], { timeout: 120_000 }); } catch {} }

// Install an APK. update = true keeps the app's data (install over it). Throws a plain message on failure;
// e.code is 'signature' when the phone has the app signed with another key.
export function installApk(file, { update = true } = {}) {
  try { adb(['install', ...(update ? ['-r'] : []), '-g', file], { timeout: 600_000 }); }
  catch (e) {
    const msg = String(e.stderr || e.message);
    let err;
    if (/UPDATE_INCOMPATIBLE|signatures do not match/i.test(msg)) { err = new Error('the phone has this game signed with a different key'); err.code = 'signature'; }
    else if (/VERSION_DOWNGRADE/i.test(msg)) { err = new Error('the new build has a lower version code than the old one'); err.code = 'downgrade'; }
    else if (/NO_MATCHING_ABIS/i.test(msg)) err = new Error('this APK does not support the phone\'s processor type');
    else if (/OLDER_SDK/i.test(msg)) err = new Error('this APK needs a newer Android version than the phone has');
    else err = new Error(`APK install failed: ${msg.split('\n').find(l => /Failure|Error/i.test(l)) || msg.slice(0, 200)}`);
    throw err;
  }
}
export function versionCode(pkg) {
  try { return /versionCode=(\d+)/.exec(adb(['shell', 'dumpsys', 'package', pkg], { timeout: 15_000 }))?.[1] || null; } catch { return null; }
}

// Apps a tester could test: installed by the user (not system), with a launcher icon, minus well-known non-game apps.
// Newest install or update first. Each: { pkg, name, versionName, versionCode, updated (ms), installer }.
const NOT_GAMES = /^(com\.(samsung|sec|google|android|microsoft|facebook\.(katana|orca)|whatsapp|instagram\.android|twitter\.android|zhiliaoapp|snapchat|spotify|netflix|amazon|linkedin|skype|adobe|dropbox|opera|brave|duckduckgo|mozilla|truecaller|viber|discord|slack|zoom|anydesk|teamviewer|oneplus|miui|xiaomi|huawei|oppo|vivo|coloros|realme|motorola|lge|sonymobile|qualcomm)|org\.(mozilla|telegram)|us\.zoom|tv\.twitch|net\.whatsapp)/;
export function installedApps() {
  const third = new Set(adb(['shell', 'pm', 'list', 'packages', '-3']).split('\n').map(l => l.trim().replace(/^package:/, '')).filter(Boolean));
  let launch = null;
  try { launch = new Set([...adb(['shell', 'cmd', 'package', 'query-activities', '--brief', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER']).matchAll(/^\s+([\w.]+)\//gm)].map(m => m[1])); } catch {}
  const dump = adb(['shell', 'dumpsys', 'package', 'packages'], { timeout: 60_000 });
  const apps = [];
  for (const block of dump.split(/\n  Package \[/).slice(1)) {
    const pkg = block.slice(0, block.indexOf(']'));
    if (!third.has(pkg) || (launch && !launch.has(pkg)) || NOT_GAMES.test(pkg)) continue;
    const get = re => re.exec(block)?.[1] || null;
    const updated = Date.parse((get(/lastUpdateTime=([\d-]+ [\d:]+)/) || '').replace(' ', 'T')) || 0;
    apps.push({ pkg, versionName: get(/versionName=(\S+)/), versionCode: Number(get(/versionCode=(\d+)/)) || null, updated, installer: get(/installerPackageName=(\S+)/) });
  }
  // App names: adb cannot read them, mobilecli can (one call for all apps). Without it, name stays null.
  try {
    const names = Object.fromEntries((JSON.parse(mcli.run(['apps', 'list'], { timeout: 30_000 }) || '{}').data || []).map(a => [a.packageName, a.appName]));
    for (const a of apps) a.name = names[a.pkg] || null;
  } catch {}
  return apps.sort((a, b) => b.updated - a.updated);
}

// The game's vibrations the phone remembers (Android keeps a short history in dumpsys). Lines that name the game's
// package or uid, oldest first. Formats differ by Android version, so this only matches, never parses fields.
export function vibrationLines(pkg) {
  let uid = '';
  try { uid = /userId=(\d+)/.exec(adb(['shell', 'dumpsys', 'package', pkg]))?.[1] || ''; } catch {}
  let text = '';
  for (const svc of ['vibrator_manager', 'vibrator']) {
    try { text = adb(['shell', 'dumpsys', svc]); } catch { continue; }
    if (/vibrat/i.test(text) && !/Can't find service/i.test(text)) break;
  }
  const uidRe = uid ? new RegExp(`\\buid[=: ]+${uid}\\b`) : null;
  return text.split('\n').map(l => l.trim()).filter(l => l.includes(pkg) || (uidRe && uidRe.test(l)));
}
