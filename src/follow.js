// Follow: the tool steers a runner at game speed, Claude only plans. Claude needs seconds per move and a runner does
// not wait, so it hits what it already saw. Here the tool looks many times a second and swipes to the clearest lane at
// once, like a player's reflexes. Two ways to see the track:
//   screen: a live stream of small frames from the phone (mobilecli screencapture). Claude marks the lanes once
//           (lanes: where they are just ahead of the character and further up); the colours of the empty track are
//           learned from that frame, and anything else in a lane counts as something in the way.
//   code:   With code builds of QA Autopilot ask the game itself (the QA helper's runner command): the character's lane
//           and every obstacle ahead with its lane and distance. Exact, and it sees moving obstacles too.
// Both use decide() below. Lane games only (a swipe moves one lane), which is most hyper-casual runners.
import * as mcli from './mobilecli.js';
import { readJpeg, smallJpeg, sheet } from './shot.js';
import { spawn } from 'node:child_process';
import { spawnAdb, adbPath } from './android.js';

// ------------------------------------------------------------------ the decision
// clear: for each lane, how far it is free ahead: 0 = blocked right in front, 1 = free as far as we look.
// Stay while the lane is free far enough (trigger). Otherwise go one lane towards the clearest lane, but never into a
// lane that is blocked closer than ours (a swipe takes a moment, and two lanes is two swipes).
export function decide(clear, cur, { trigger = 0.55, margin = 0.12 } = {}) {
  if (!(cur >= 0 && cur < clear.length) || clear[cur] >= trigger) return cur;
  let best = cur;
  clear.forEach((c, i) => {
    if (c > clear[best] + 1e-9 || (Math.abs(c - clear[best]) < 1e-9 && Math.abs(i - cur) < Math.abs(best - cur))) best = i;
  });
  if (best === cur || clear[best] < clear[cur] + margin) return cur;
  const step = cur + Math.sign(best - cur);
  return clear[step] >= clear[cur] ? step : cur;
}

// ------------------------------------------------------------------ screen: lanes and what is in them
// cfg: { lanes, near, far, xNear: [x per lane], xFar: [x per lane], half, track: [[r, g, b], ...], tol, start }
// near: the screen height (0 to 1) just in front of the character; far: how far up to look (the track further ahead).
// xNear and xFar: each lane's centre at those two heights (lanes get narrower up the screen). half: half a lane's width
// at near, as a share of the screen width (default: 0.35 of the lane spacing, so the strip stays inside its lane).
const ROWS = 14, BLOCKED = 0.3;
function geometry(cfg) {
  const n = cfg.lanes, spacing = xs => (xs.length > 1 ? (xs[xs.length - 1] - xs[0]) / (xs.length - 1) : 0.2);
  const hwNear = cfg.half || spacing(cfg.xNear) * 0.35;
  const hwFar = hwNear * (n > 1 ? spacing(cfg.xFar) / spacing(cfg.xNear) : 0.6);
  return (i, t) => ({ x: cfg.xNear[i] + (cfg.xFar[i] - cfg.xNear[i]) * t, y: cfg.near + (cfg.far - cfg.near) * t, hw: hwNear + (hwFar - hwNear) * t });
}
// Every sampled pixel of every lane strip: fn(lane, row t, r, g, b).
function eachSample(img, cfg, fn) {
  const at = geometry(cfg);
  for (let i = 0; i < cfg.lanes; i++) for (let k = 0; k < ROWS; k++) {
    const t = k / (ROWS - 1), g = at(i, t);
    const x0 = Math.max(0, Math.round((g.x - g.hw) * img.w)), x1 = Math.min(img.w - 1, Math.round((g.x + g.hw) * img.w));
    const step = Math.max(1, Math.round((x1 - x0) / 12));
    for (const dy of [0, 2]) {
      const y = Math.min(img.h - 1, Math.max(0, Math.round(g.y * img.h) + dy));
      for (let x = x0; x <= x1; x += step) { const j = (y * img.w + x) * 4; fn(i, k, img.data[j], img.data[j + 1], img.data[j + 2]); }
    }
  }
}
// The colours of the empty track, from a frame where the lanes are free: the most common colours in the strips.
export function learnTrack(img, cfg) {
  const buckets = new Map();
  let total = 0;
  eachSample(img, cfg, (i, k, r, g, b) => {
    const key = (r >> 4) << 8 | (g >> 4) << 4 | (b >> 4);
    const s = buckets.get(key) || { n: 0, r: 0, g: 0, b: 0 };
    s.n++; s.r += r; s.g += g; s.b += b; buckets.set(key, s); total++;
  });
  const top = [...buckets.values()].sort((a, b) => b.n - a.n), track = [];
  let covered = 0;
  for (const s of top) { if (track.length >= 6 || covered / total >= 0.8) break; track.push([s.r / s.n, s.g / s.n, s.b / s.n].map(Math.round)); covered += s.n; }
  return { track, covered: Math.round(covered / total * 100) / 100 };
}
// How far each lane is free (0 to 1), and how much of what we look at is track at all (a popup or ad covers it).
export function clearance(img, cfg) {
  const tol2 = (cfg.tol || 48) ** 2, track = cfg.track;
  const hits = Array.from({ length: cfg.lanes }, () => new Array(ROWS).fill(0)), counts = Array.from({ length: cfg.lanes }, () => new Array(ROWS).fill(0));
  let onTrack = 0, all = 0;
  eachSample(img, cfg, (i, k, r, g, b) => {
    let best = Infinity;
    for (const c of track) { const d = (r - c[0]) ** 2 + (g - c[1]) ** 2 + (b - c[2]) ** 2; if (d < best) best = d; }
    counts[i][k]++; all++;
    if (best > tol2) hits[i][k]++; else onTrack++;
  });
  const clear = hits.map((row, i) => { const k = row.findIndex((h, j) => h / counts[i][j] > BLOCKED); return k < 0 ? 1 : k / (ROWS - 1); });
  return { clear, trackShare: all ? onTrack / all : 0 };
}
// The lanes drawn on the screenshot, so Claude can check them: green where a lane is free, red from where it is not.
export function overlay(img, cfg, clear = null) {
  const out = { w: img.w, h: img.h, data: Buffer.from(img.data) }, at = geometry(cfg);
  const dot = (x, y, c) => {
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const px = Math.round(x * img.w) + dx, py = Math.round(y * img.h) + dy;
      if (px < 0 || py < 0 || px >= img.w || py >= img.h) continue;
      const j = (py * img.w + px) * 4; out.data[j] = c[0]; out.data[j + 1] = c[1]; out.data[j + 2] = c[2];
    }
  };
  for (let i = 0; i < cfg.lanes; i++) for (let s = 0; s <= 60; s++) {
    const t = s / 60, g = at(i, t), c = clear && t >= clear[i] ? [255, 40, 40] : [40, 230, 60];
    dot(g.x, g.y, c);
    if (s % 3 === 0) { dot(g.x - g.hw, g.y, [255, 255, 255]); dot(g.x + g.hw, g.y, [255, 255, 255]); }
  }
  return smallJpeg(out, { maxEdge: 1000, quality: 75 }).jpg;
}

// ------------------------------------------------------------------ input and the screen stream
// A one-lane swipe that does not wait (the stream keeps running): mobilecli, else adb.
function swipeNow(x1, y1, x2, y2, ms) {
  const pts = [x1, y1, x2, y2].map(v => String(Math.round(v)));
  const p = mcli.start(['io', 'swipe', pts.join(','), '--duration', String(ms)]);
  if (p) { p.on('error', () => {}); return; }
  try { spawnAdb(['shell', 'input', 'swipe', ...pts, String(ms)]).on('error', () => {}); } catch {}
}
const SOI = Buffer.from([0xff, 0xd8]), EOI = Buffer.from([0xff, 0xd9]);
// Small JPEG frames from the phone as fast as it sends them; onFrame gets only the newest (no lag builds up).
export function stream({ scale = 0.3, fps = 20 } = {}, onFrame) {
  const p = mcli.start(['screencapture', '--format', 'mjpeg', '--scale', String(scale), '--fps', String(fps)]);
  if (!p) return null;
  let buf = Buffer.alloc(0);
  p.on('error', () => {});
  p.stdout.on('data', c => {
    buf = buf.length ? Buffer.concat([buf, c]) : c;
    let last = null;
    for (;;) {
      const s = buf.indexOf(SOI);
      if (s < 0) { buf = Buffer.alloc(0); break; }
      const e = buf.indexOf(EOI, s + 2);
      if (e < 0) { buf = buf.subarray(s); break; }
      last = buf.subarray(s, e + 2); buf = buf.subarray(e + 2);
    }
    if (last) onFrame(Buffer.from(last));
  });
  return p;
}

// ------------------------------------------------------------------ the runs
// How a lane change is made:
//   swipe: one quick sideways swipe per lane (games where a swipe hops a lane).
//   drag:  the finger stays down for the whole run (games that only move while you hold, like Hospital Run) and slides
//          sideways by dx per lane. The touches go through ONE adb shell kept open, so they arrive in order and fast.
const R = Math.round;
function controller(mode, w, h, sw = {}) {
  const y = (sw.y ?? 0.75) * h, dx = (sw.dx ?? 0.25) * w;
  if (mode !== 'drag') return { start() {}, move(dir) { swipeNow(w / 2, y, w / 2 + dir * dx, y, sw.ms ?? 80); }, stop() {} };
  const serial = process.env.ANDROID_SERIAL ? ['-s', process.env.ANDROID_SERIAL] : [];
  let sh = null, fx = w / 2;
  const send = lines => { try { sh?.stdin.write(`${lines.join('\n')}\n`); } catch {} };
  return {
    start() {
      try { sh = spawn(adbPath(), [...serial, 'shell'], { stdio: ['pipe', 'ignore', 'ignore'] }); sh.on('error', () => {}); sh.stdin.on('error', () => {}); } catch { sh = null; }
      send([`input motionevent DOWN ${R(fx)} ${R(y)}`, `input motionevent MOVE ${R(fx + 3)} ${R(y)}`]);
    },
    move(dir) {
      let nx = fx + dir * dx;
      const lines = [];
      if (nx < w * 0.06 || nx > w * 0.94) { // no room for the finger: lift and press again nearer the middle (a short stop)
        const back = w / 2 - dir * dx / 2;
        lines.push(`input motionevent UP ${R(fx)} ${R(y)}`, `input motionevent DOWN ${R(back)} ${R(y)}`);
        fx = back; nx = fx + dir * dx;
      }
      lines.push(`input motionevent MOVE ${R(fx + (nx - fx) / 2)} ${R(y)}`, `input motionevent MOVE ${R(nx)} ${R(y)}`);
      fx = nx; send(lines);
    },
    stop() { send([`input motionevent UP ${R(fx)} ${R(y)}`, 'exit']); setTimeout(() => { try { sh?.kill(); } catch {} }, 1500); },
  };
}

// Steer by the screen for `seconds`. dir: a folder for a frame every second (Claude sees them as one sheet).
// Returns what happened: swipes, how many frames a second it saw, and why it ended.
export function runScreen({ cfg, seconds, w, h, dir, swipe = {}, onEvent = () => {} }) {
  return new Promise(resolve => {
    const t0 = Date.now(), events = [], saved = [];
    // camera follows (most 3D runners): the character stays in the middle of the screen and the track slides under
    // it, so the lanes on screen are "left of me, mine, right of me" and mine is always the middle one.
    const follows = cfg.camera !== 'fixed', mid = Math.floor(cfg.lanes / 2);
    let cur = follows ? mid : Number.isInteger(cfg.start) ? cfg.start : mid;
    const ctl = controller(cfg.control, w, h, swipe), cooldown = cfg.cooldown || (follows ? 450 : 300);
    let frames = 0, swipes = 0, lastSwipe = 0, lowSince = 0, lastSave = -1, ended = null, done = false, side = 0, lastDir = 0, mineBlocked = 0;
    const finish = why => {
      if (done) return; done = true; ended = ended || why;
      clearTimeout(timer); clearTimeout(firstFrame);
      try { p?.kill(); } catch {}
      ctl.stop();
      const secs = (Date.now() - t0) / 1000;
      let sheetJpg = null;
      try { if (saved.length) sheetJpg = sheet(saved.map(s => readJpeg(s.jpg)), saved.map(s => s.t), { cols: Math.min(6, saved.length), bottom: 1 }); } catch {}
      // The character's own lane blocked right in front on most frames: near is on the character, not above it.
      const warning = frames > 20 && mineBlocked / frames > 0.6 ? 'Your own lane read as blocked right in front on most frames: near is probably on the character. Run lanes again with near higher up (a smaller number), just above its head.' : null;
      resolve({ ok: frames > 0, mode: 'screen', ...(warning ? { warning } : {}), seconds: Math.round(secs * 10) / 10, fps: Math.round(frames / secs * 10) / 10, swipes, lane: follows ? `${side > 0 ? '+' : ''}${side} from the start` : cur, ended, events: events.slice(-25), sheet: sheetJpg });
    };
    const p = stream({ scale: cfg.scale || 0.3, fps: cfg.fps || 20 }, jpg => {
      if (done) return;
      let img;
      try { img = readJpeg(jpg); } catch { return; }
      frames++;
      const now = Date.now(), t = Math.round((now - t0) / 100) / 10;
      const { clear, trackShare } = clearance(img, cfg);
      if (Math.floor(t) > lastSave) { lastSave = Math.floor(t); saved.push({ t: Math.floor(t), jpg: dir ? overlay(img, cfg, clear) : jpg }); }
      // Mostly not track for over 1.5 s: a fail screen, a popup or an ad. Stop and let Claude look.
      if (trackShare < 0.25) { lowSince = lowSince || now; if (now - lowSince > 1500) { ended = `the track was covered at ${t} s (a fail screen, popup or ad?)`; return finish(); } }
      else lowSince = 0;
      if (clear[cur] < 0.1) mineBlocked++;
      if (now - lastSwipe < cooldown) return; // the move (and the camera) is still settling
      const to = decide(clear, cur, cfg);
      if (to !== cur) {
        const dirn = Math.sign(to - cur);
        // No zig-zag: going straight back the way it just came needs the other side to be clearly better.
        if (dirn === -lastDir && now - lastSwipe < 1500 && clear[to] - clear[cur] < 0.4) return;
        lastDir = dirn;
        ctl.move(dirn);
        events.push({ t, from: cur, to, clear: clear.map(c => Math.round(c * 100) / 100) });
        onEvent(events[events.length - 1]);
        side += dirn; if (!follows) cur = to;
        lastSwipe = now; swipes++;
      }
    });
    if (p) ctl.start();
    if (!p) { resolve({ ok: false, error: 'The fast phone engine (mobilecli) is not available, and follow needs its screen stream. Close the tool and open it again with the launcher.' }); return; }
    p.on('close', () => finish('the screen stream stopped'));
    const timer = setTimeout(() => finish(`time up (${seconds} s)`), seconds * 1000);
    const firstFrame = setTimeout(() => { if (!frames) finish('no frames from the phone in 8 s'); }, 8000);
  });
}

// Steer from the game's own data (With code builds). poll() returns the helper's runner reply:
// { ok, lanes, lane, speed?, range?, running?, ahead: [{ lane, dist, kind }] } (dist in the game's units, metres).
// Pickups (kind pickup, coin, gate) are not obstacles. range: how far ahead counts (default speed x 1.5 s, or 20).
export async function runCode({ poll, seconds, w, h, swipe = {}, control = 'swipe', trigger, margin, onEvent = () => {} }) {
  const t0 = Date.now(), events = [], ctl = controller(control, w, h, swipe);
  ctl.start();
  let polls = 0, swipes = 0, lastSwipe = 0, ended = null, lane = null, lanes = 0, misses = 0;
  while (Date.now() - t0 < seconds * 1000) {
    const r = await poll();
    if (!r?.ok) { if (++misses >= 20) { ended = `the game stopped answering (${r?.error || 'no answer'})`; break; } await new Promise(res => setTimeout(res, 50)); continue; }
    misses = 0; polls++;
    if (r.running === false) { ended = `the run ended in the game at ${Math.round((Date.now() - t0) / 100) / 10} s`; break; }
    lanes = r.lanes; lane = r.lane;
    if (!(lanes > 1) || !Number.isInteger(lane)) { ended = 'the game gives no lanes (follow works with lane runners)'; break; }
    const range = r.range || (r.speed ? r.speed * 1.5 : 20);
    const clear = new Array(lanes).fill(1);
    for (const o of r.ahead || []) {
      if (/pickup|coin|gem|gate|bonus/i.test(o.kind || '')) continue;
      if (o.lane >= 0 && o.lane < lanes && o.dist >= 0) clear[o.lane] = Math.min(clear[o.lane], o.dist / range);
    }
    const to = decide(clear, lane, { trigger, margin });
    const now = Date.now();
    if (to !== lane && now - lastSwipe > 250) {
      ctl.move(Math.sign(to - lane));
      const t = Math.round((now - t0) / 100) / 10;
      events.push({ t, from: lane, to, clear: clear.map(c => Math.round(c * 100) / 100) });
      onEvent(events[events.length - 1]);
      lastSwipe = now; swipes++;
    }
    await new Promise(res => setTimeout(res, 40));
  }
  ctl.stop();
  const secs = (Date.now() - t0) / 1000;
  return { ok: polls > 0, mode: 'code', seconds: Math.round(secs * 10) / 10, checksPerSecond: Math.round(polls / secs * 10) / 10, swipes, lane, ended: ended || `time up (${seconds} s)`, events: events.slice(-25) };
}
