// Play moves shared by every GD tool. Each takes P, the tool's phone (Android or iPhone), with:
//   grab() -> { w, h, data (RGBA) }   tap(x, y)   rapid(x, y, n)   swipe(x1, y1, x2, y2, ms)   hold(x1, y1, x2, y2, ms)
//   path(points, ms, maxStepPx, { fling })   down(x, y) move(x, y) up(x, y) (one finger held across calls; Android)
// Coordinates are screen pixels. Changing a move here changes it in all tools at their next start (see README).
import { signature, changedShare, sheet, colourAt, mainColour, findColour, findMoving } from './shot.js';

export const sleep = ms => new Promise(r => setTimeout(r, ms));
const pct = r => `${Math.round(r * 100)}%`;

// try: a control Claude does not know yet. Tap, rapid, swipe, fling and hold on one spot, one after another.
// Returns { tried: { no_input, results }, sheetJpg, said }. sheetJpg: ONE picture of the 5 results, numbered 1 to 5.
export async function tryInputs(P, { x, y, x2, y2 }) {
  const moves = [
    ['tap', () => P.tap(x, y)],
    ['rapid', () => P.rapid(x, y, 8)],
    ['swipe', () => P.swipe(x, y, x2, y2, 250)],
    ['fling', () => P.path([[x, y], [(x + x2) / 2, (y + y2) / 2], [x2, y2]], 120, Infinity, { fling: true })],
    ['hold', () => P.hold(x, y, x, y, 1200)],
  ];
  const top = sig => sig.slice(0, Math.ceil(sig.length * 0.15)); // bars and counters live near the top
  let before = await P.grab();
  await sleep(1200);
  let now = await P.grab();
  const noise = changedShare(signature(before), signature(now)); // the screen moving with no input at all
  const results = [], imgs = [];
  for (const [input, fn] of moves) {
    before = now;
    await fn();
    await sleep(1200);
    now = await P.grab();
    const a = signature(before), b = signature(now);
    results.push({ input, screen_changed: pct(changedShare(a, b)), top_changed: pct(changedShare(top(a), top(b))) });
    imgs.push(now);
  }
  return {
    tried: { no_input: pct(noise), results },
    sheetJpg: sheet(imgs, [1, 2, 3, 4, 5], { cols: 5, cellW: 216, bottom: 0.92 }),
    said: 'try: 1 tap, 2 rapid, 3 swipe, 4 fling, 5 hold. no_input is how much the screen changes by itself; compare each input with it. Read the sheet (picture n is just after input n): look for a hit, an effect, a bar or a number moving, the hint going away. Then learn what works.',
    count: moves.length,
  };
}

// drag (and drag ... fling, a throw), done `times` times as one move. Before each repeat the object is found again by
// the colour under the first point, and the whole path moves with it: a ragdoll gets up and walks away between
// throws, so a batch from one fixed spot grabs empty floor (Crazy Roommate: the KO bar went from stuck at 14% to 52%
// in three batches once batches followed him).
// aimImg: the screenshot Claude aimed on ({ w, h, data }, any size). Claude's screenshot is 5 to 20 s old when the move
// runs and a character keeps walking, so a throw or batch first finds the colour under the first point again in a
// fresh screenshot and starts there.
export async function dragBatch(P, pts, { ms, fling = false, times = 1, stepPx = 40, w, h, aimImg = null }) {
  const shift = (p0, p) => pts.map(([x, y]) => [Math.min(w - 1, Math.max(0, x + p.x - p0[0])), Math.min(h - 1, Math.max(0, y + p.y - p0[1]))]);
  const near = (a, b) => Math.hypot(a.x - b[0], a.y - b[1]) < w * 0.3;
  let aimRef = null, aimed = false;
  if (aimImg && (fling || times > 1)) {
    try { aimRef = mainColour(aimImg, pts[0][0] * aimImg.w / w, pts[0][1] * aimImg.h / h, 8); } catch {}
  }
  if (times <= 1) {
    let path = pts;
    if (aimRef) { try { const p = findMoving(await P.grab(), aimImg, aimRef, { near: pts[0] }); if (p && near(p, pts[0])) { path = shift(pts[0], p); aimed = true; } } catch {} }
    await P.path(path, ms, fling ? Infinity : stepPx, { fling });
    return { followed: 0, said: aimed ? 'Aimed at where the object was found just before the move (by its colour).' : null };
  }
  // Did a throw grab anything? The spot under the finger changes when the object leaves it. A first throw that grabbed
  // nothing means the colour under it is the floor, not the object: following that colour wastes the whole batch
  // (Crazy Roommate: batches of 8 gave either +20 to 30% or exactly 0).
  const moved = (pre, post, [x, y]) => {
    const a = colourAt(pre, x, y, 10), b = colourAt(post, x, y, 10);
    return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) > 45;
  };
  let pre = await P.grab();
  let path = pts, at = pts[0];
  if (aimRef) {
    // Only where his colour AND the screen changed since Claude's screenshot: a still sofa of the same colour drops out.
    // Not found: he has not moved, so Claude's point is still right.
    const p = findMoving(pre, aimImg, aimRef, { near: pts[0] });
    if (p && near(p, pts[0])) { path = shift(pts[0], p); at = [p.x, p.y]; aimed = true; }
  }
  const ref = aimRef || mainColour(pre, path[0][0], path[0][1], 8);
  let followed = 0, hits = 0, misses = 0, done = 0, stop = null;
  for (let i = 0; i < times; i++) {
    await P.path(path, ms, fling ? Infinity : stepPx, { fling });
    done++;
    await sleep(fling ? 550 : 400); // the object lands before the next repeat (800 ms was slow: a ragdoll is grabbable sooner)
    const post = await P.grab();
    if (moved(pre, post, path[0])) { hits++; misses = 0; }
    else {
      misses++;
      if (i === 0) { stop = 'the first one grabbed nothing (the screen under your first point did not change), so the batch stopped: start ON the object, in the middle of its body'; break; }
      if (misses >= 2) { stop = 'two in a row grabbed nothing, so the batch stopped: look where the object is now and start there'; break; }
    }
    if (i === times - 1) break;
    const p = findMoving(post, pre, ref, { near: at }); // not the plain colour: a sofa of his colour sits next to him
    if (p && near(p, at)) {
      path = shift(pts[0], p);
      at = [p.x, p.y];
      followed++;
    }
    pre = post;
  }
  return {
    followed, hits, done,
    said: `Batch: ${done} of ${times} done, ${hits} grabbed the object${aimed ? ', the first aimed where it was just before' : ''}${followed ? `, ${followed} aimed where it was found again (by its colour)` : ''}.${stop ? ` ${stop[0].toUpperCase()}${stop.slice(1)}.` : ''}`,
  };
}

// Where a colour is now, near where it should be: the densest patch of that colour within `radius` px of `near`.
// For aim, where the whole view turns, so "changed since" (findMoving) does not single the target out.
function findNear(img, ref, near, radius, tol = 55) {
  const step = Math.max(3, Math.round(img.w / 180)), cell = step * 6, pts = [], cells = new Map();
  const [x0, x1] = [Math.max(0, near[0] - radius), Math.min(img.w - 1, near[0] + radius)];
  const [y0, y1] = [Math.max(0, near[1] - radius), Math.min(img.h - 1, near[1] + radius)];
  for (let y = Math.floor(y0); y <= y1; y += step)
    for (let x = Math.floor(x0); x <= x1; x += step) {
      const i = (y * img.w + x) * 4;
      if (Math.abs(img.data[i] - ref[0]) + Math.abs(img.data[i + 1] - ref[1]) + Math.abs(img.data[i + 2] - ref[2]) > tol) continue;
      pts.push([x, y]);
      const k = `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
      cells.set(k, (cells.get(k) || 0) + 1);
    }
  let best = null;
  for (const [k, c] of cells) {
    const [cx, cy] = k.split(',').map(v => (Number(v) + 0.5) * cell);
    const score = c - Math.hypot(cx - near[0], cy - near[1]) / radius * 6;
    if (!best || score > best.score) best = { cx, cy, score };
  }
  if (!best) return null;
  const around = pts.filter(([x, y]) => Math.hypot(x - best.cx, y - best.cy) < cell * 1.5);
  if (around.length < 5) return null;
  return [around.reduce((s, p) => s + p[0], 0) / around.length, around.reduce((s, p) => s + p[1], 0) / around.length];
}

// aim: shooters and bows where you press (an aim button, or anywhere), drag to turn the view so the target comes under
// a fixed crosshair, and release to fire. Claude's screenshot is 5 to 20 s old and a walking enemy is gone by then
// (a third-person shooter: swipes to aim, then a hold to fire, always hit the empty wall where the enemy had been). Here the
// finger stays down while the move looks about once a second and moves the finger until the target is on the
// crosshair, then releases.
// Where the target is: how far the whole view shifted (a band of the picture, matched shift by shift) moves it along;
// then its colour, looked for only close to there, corrects for the enemy walking. Colour alone locked onto things
// that do not turn with the view (the player's own character at the screen edge), and the view keeps sliding a moment
// after the finger stops, so each look waits for it to settle.
// How far the view turns per finger pixel (and which way) differs per game and aim speed: measured on the way.
// button, target, cross: [x, y] pixels. aimImg: the screenshot Claude aimed on. minHoldMs: a bow needs time to draw.
const REG_W = 135;
function greyBand(img, top = 0.2, bottom = 0.52) { // below the top bar (health, ammo), above the player and buttons
  const s = img.w / REG_W, W = REG_W, y0 = Math.floor(img.h * top / s), y1 = Math.floor(img.h * bottom / s), H = y1 - y0;
  const g = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (Math.min(img.h - 1, Math.round((y + y0) * s)) * img.w + Math.min(img.w - 1, Math.round(x * s))) * 4;
    g[y * W + x] = img.data[i] * 0.3 + img.data[i + 1] * 0.59 + img.data[i + 2] * 0.11;
  }
  return { g, W, H, s };
}
// How far the picture moved from a to b, in screen pixels [dx, dy]; null when no shift fits clearly.
function viewShift(a, b, maxX = 60, maxY = 25) {
  const { W, H, s } = a;
  let best = null, second = Infinity;
  for (let dy = -maxY; dy <= maxY; dy++) for (let dx = -maxX; dx <= maxX; dx++) {
    let sum = 0, n = 0;
    for (let y = Math.max(0, -dy); y < Math.min(H, H - dy); y += 2) for (let x = Math.max(0, -dx); x < Math.min(W, W - dx); x += 2) {
      sum += Math.abs(a.g[y * W + x] - b.g[(y + dy) * W + x + dx]); n++;
    }
    if (n < (W * H) / 16) continue;
    const c = sum / n;
    if (!best || c < best.c) { if (best) second = best.c; best = { c, dx, dy }; } else if (c < second) second = c;
  }
  if (!best || best.c > 40) return null;
  // Finer than one cell (8 px on a 1080 px screen): a parabola through the costs either side of the best shift.
  const cost = (dx, dy) => {
    let sum = 0, n = 0;
    for (let y = Math.max(0, -dy); y < Math.min(H, H - dy); y += 2) for (let x = Math.max(0, -dx); x < Math.min(W, W - dx); x += 2) {
      sum += Math.abs(a.g[y * W + x] - b.g[(y + dy) * W + x + dx]); n++;
    }
    return n ? sum / n : Infinity;
  };
  const sub = (m, c0, p) => { const d = m + p - 2 * c0; return d > 0 ? Math.max(-0.5, Math.min(0.5, (m - p) / (2 * d))) : 0; };
  const fx = sub(cost(best.dx - 1, best.dy), best.c, cost(best.dx + 1, best.dy));
  const fy = sub(cost(best.dx, best.dy - 1), best.c, cost(best.dx, best.dy + 1));
  return [(best.dx + fx) * s, (best.dy + fy) * s];
}
// k0: [kx, ky] from the last aim in this game (the turn per finger pixel stays the same), so no test move is needed.
// On target: within 0.02 of the width sideways and 0.045 up or down (a body is taller than it is wide).
export async function aimAt(P, { button, target, cross, w, h, aimImg, maxSteps = 7, tolPx = null, minHoldMs = 1200, k0 = null }) {
  if (!P.down) return { said: 'aim works on Android phones only.' };
  const tol = tolPx || w * 0.02;
  let ref = null;
  try { ref = mainColour(aimImg, target[0] * aimImg.w / w, target[1] * aimImg.h / h, Math.max(3, Math.round(aimImg.w / 110))); } catch {}
  const t0 = Date.now(), trace = [];
  const finger = [...button];
  const k = Array.isArray(k0) && k0.length === 2 ? k0.map(v => (Number.isFinite(v) && Math.abs(v) > 0.05 ? v : null)) : [null, null]; // view px per finger px (negative: the view moves the other way)
  const clampF = (v, i) => Math.max(5, Math.min((i ? h : w) - 5, v));
  const near = (img, t, r) => (ref ? findNear(img, ref, t, r) : null);
  let t = [...target], steps = 0, onTarget = false, edge = false;
  // Test moves while k is not known: they grow until the view turns (many games ignore small drags).
  const probe = [w * 0.04, w * 0.04];
  await P.down(finger[0], finger[1]);
  try {
    await sleep(400); // aiming often zooms in or raises the gun
    let img = await P.grab();
    const f0 = near(img, t, w * 0.06); // a short walk since Claude's screenshot
    if (f0) t = f0;
    let band = greyBand(img);
    for (; steps < maxSteps; steps++) {
      const err = [t[0] - cross[0], t[1] - cross[1]];
      trace.push(`t=${t.map(Math.round)} err=${err.map(Math.round)} k=${k.map(v => v === null ? '-' : v.toFixed(2))}`);
      if (Math.abs(err[0]) < tol && Math.abs(err[1]) < tol * 2.2) { onTarget = true; break; }
      // Unknown k: a small first move (0.04 of the width) the way that usually works (finger right turns the view
      // right, so the target slides left toward the crosshair).
      const mv = err.map((e, i) => {
        if (Math.abs(e) < tol * (i ? 1.1 : 0.5)) return 0;
        if (k[i] === null) return Math.sign(e) * Math.min(Math.abs(e), probe[i]);
        return Math.max(-w * 0.2, Math.min(w * 0.2, -e / k[i] * 0.9));
      });
      const from = [...finger];
      finger[0] = clampF(finger[0] + mv[0], 0); finger[1] = clampF(finger[1] + mv[1], 1);
      const moved = [finger[0] - from[0], finger[1] - from[1]];
      if (Math.abs(moved[0]) < 2 && Math.abs(moved[1]) < 2) { edge = true; break; } // the finger is at the screen edge
      await P.move(finger[0], finger[1]);
      await sleep(250); // the view keeps sliding a moment after the finger stops
      img = await P.grab();
      const nb = greyBand(img);
      let sh = viewShift(band, nb);
      band = nb;
      // A shift far from what k predicts is a wrong match (dark or plain picture): use the prediction instead.
      const pred = k.map((kk, i) => (kk === null ? null : kk * moved[i]));
      if (sh && [0, 1].some(i => pred[i] !== null && Math.abs(sh[i] - pred[i]) > Math.max(w * 0.12, Math.abs(pred[i]) * 1.2))) sh = null;
      const used = sh || pred.map(v => v ?? 0);
      t = [t[0] + used[0], t[1] + used[1]];
      if (sh) for (const i of [0, 1]) {
        if (Math.abs(moved[i]) < 6) continue;
        if (Math.abs(sh[i]) < 3) { if (k[i] === null) probe[i] = Math.min(w * 0.16, probe[i] * 2); continue; }
        const kk = sh[i] / moved[i];
        k[i] = Math.max(-25, Math.min(25, k[i] === null ? kk : (k[i] + kk) / 2));
      }
      const f = near(img, t, w * 0.05);
      if (f) t = f;
      trace.push(`moved ${moved.map(Math.round)} shift=${sh ? sh.map(Math.round) : 'none'} colour=${f ? 'yes' : 'no'}`);
    }
    const left = minHoldMs - (Date.now() - t0);
    if (left > 0) await sleep(left);
  } finally {
    await P.up(finger[0], finger[1]);
  }
  const off = Math.round(Math.hypot(t[0] - cross[0], t[1] - cross[1]) / w * 100) / 100;
  return {
    onTarget, steps, trace, k,
    said: onTarget
      ? `Aim: target on the crosshair after ${steps + 1} looks, released (fired). Check the hit in the screenshot.`
      : edge ? `Aim: the finger reached the screen edge with the target still ${off} of the width away; released. Aim again from the new view.`
        : `Aim: released after ${steps} looks, the target was still about ${off} of the width from the crosshair. Aim again from the new view.`,
  };
}

// ---------------------------------------------------------------- shoot
// Shooters where enemies are marked by a colour (red boxes, outlines, health bars) and the gun fires at a fixed
// crosshair: drag the view to put a target under the crosshair, then tap a fire button. Claude's look-think-move takes
// 5 to 7 s while the view and the enemies keep moving (Gunship Air Strike: 10 missions, no hit). Here the tool looks
// about once a second, aims, checks, fires one round only when on target, and reports back. Ammo is limited, so:
// one tap per shot, never blind, a shot budget, groups first (explosive rounds), stop after 2 misses in a row.
// Works on Android and iPhone: separate drags and taps, no finger held across looks.

// Colour presets for marks. A mark is a small patch (box, outline, dot), not big text or a bar.
const MARKS = {
  red: ([r, g, b]) => r >= 170 && g <= 95 && b <= 95,
  green: ([r, g, b]) => g >= 150 && g - r >= 45 && g - b >= 40,
  yellow: ([r, g, b]) => r >= 180 && g >= 170 && b <= 90,
  blue: ([r, g, b]) => b >= 170 && r <= 100 && b - g >= 40,
  orange: ([r, g, b]) => r >= 200 && g >= 90 && g <= 170 && b <= 80,
};
export function markTest(name) {
  if (!name || name === 'none') return null;
  if (MARKS[name]) return MARKS[name];
  const m = /^#?([0-9a-f]{6})$/i.exec(name);
  if (!m) return null;
  const ref = [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16));
  return ([r, g, b]) => Math.abs(r - ref[0]) + Math.abs(g - ref[1]) + Math.abs(b - ref[2]) <= 70;
}
// Small patches of a colour, as screen fractions [{ x, y, size }]. Big ones (text, bars) and specks are left out.
// skip: [[x1, y1, x2, y2], ...] fractions to ignore (fire button, ammo counter).
export function findMarks(img, test, { skip = [], minFrac = 0.006, maxFrac = 0.09 } = {}) {
  const step = Math.max(2, Math.round(img.w / 400)), cell = step * 3;
  const gw = Math.ceil(img.w / cell), gh = Math.ceil(img.h / cell), grid = new Uint16Array(gw * gh);
  const skipped = (x, y) => skip.some(([a, b, c, d]) => x >= a && x <= c && y >= b && y <= d);
  for (let y = 0; y < img.h; y += step)
    for (let x = 0; x < img.w; x += step) {
      const i = (y * img.w + x) * 4;
      if (test([img.data[i], img.data[i + 1], img.data[i + 2]])) grid[Math.floor(y / cell) * gw + Math.floor(x / cell)]++;
    }
  const seen = new Uint8Array(gw * gh), out = [];
  out.big = []; // patches wider than maxFrac: text or a bar (an end screen's "MISSION FAILED")
  for (let s = 0; s < grid.length; s++) {
    if (!grid[s] || seen[s]) continue;
    const stack = [s]; seen[s] = 1;
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1, n = 0;
    while (stack.length) {
      const c = stack.pop(), cx = c % gw, cy = (c - cx) / gw;
      n += grid[c]; x0 = Math.min(x0, cx); x1 = Math.max(x1, cx); y0 = Math.min(y0, cy); y1 = Math.max(y1, cy);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = cx + dx, ny = cy + dy, k = ny * gw + nx;
        if (nx >= 0 && ny >= 0 && nx < gw && ny < gh && grid[k] && !seen[k]) { seen[k] = 1; stack.push(k); }
      }
    }
    const bw = (x1 - x0 + 1) * cell / img.w, bh = (y1 - y0 + 1) * cell / img.w; // both as fractions of the width
    if (n >= 12 && bw > 0.09) out.big.push({ x: (x0 + x1 + 1) / 2 * cell / img.w, y: (y0 + y1 + 1) / 2 * cell / img.h, size: bw });
    if (n < 3 || Math.max(bw, bh) < minFrac || Math.max(bw, bh) > maxFrac) continue;
    const fx = (x0 + x1 + 1) / 2 * cell / img.w, fy = (y0 + y1 + 1) / 2 * cell / img.h;
    if (!skipped(fx, fy)) out.push({ x: fx, y: fy, size: Math.max(bw, bh) });
  }
  return out;
}
// The best target: the middle of a group (explosive rounds hit several), nearest the thing to protect, never near it.
// Distances in widths (dy scaled by h/w), so they are the same both ways on a landscape screen.
export function pickTarget(marks, { avoid = [], near = null, cross, aspect, group = 0.07, keepOff = 0.06 }) {
  const dist = (a, b) => Math.hypot(a.x - b.x, (a.y - b.y) * aspect);
  let best = null;
  for (const m of marks) {
    const members = marks.filter(o => dist(o, m) <= group);
    const c = { x: members.reduce((s, o) => s + o.x, 0) / members.length, y: members.reduce((s, o) => s + o.y, 0) / members.length };
    if (avoid.some(a => dist(a, c) < keepOff)) continue;
    const toward = near ? dist(c, near) : dist(c, cross);
    const score = members.length * 0.25 - toward;
    if (!best || score > best.score) best = { ...c, members: members.length, score };
  }
  return best;
}
// k: [kx, ky], how far the view moves per finger pixel (negative: the other way). Measured on the first drags,
// from the whole picture's shift, and passed back so the next shoot (and the next test) starts with it.
export async function shoot(P, { w, h, fire, mark = 'red', avoid = 'green', cross = [0.5, 0.5], seconds = 20, shots = 8,
  k0 = null, skip = null, tol = 0.028, settleMs = 250, afterShotMs = 700 }) {
  const isMark = markTest(mark), isAvoid = markTest(avoid);
  if (!isMark) return { said: `shoot: unknown colour "${mark}". Use red, green, yellow, blue, orange or a hex colour like #ff3030.` };
  if (!fire) return { said: 'shoot needs the fire button: fire=x,y' };
  const aspect = h / w;
  // Not looked at: the fire button, and the screen edges where games put their buttons and counters. Marks that stay
  // put while the view moves are buttons too: they join this list on the way (hud).
  const noGo = skip || [[fire[0] - 0.09, fire[1] - 0.16, fire[0] + 0.09, fire[1] + 0.16],
    [0, 0, 0.12, 1], [0.9, 0, 1, 1], [0, 0, 1, 0.07]];
  const hud = [], skipAll = () => [...noGo, ...hud];
  const sameSpot = (a, b) => Math.abs(a.x - b.x) < 0.012 && Math.abs(a.y - b.y) < 0.02;
  const k = Array.isArray(k0) && k0.length === 2 ? k0.map(v => (Number.isFinite(v) && Math.abs(v) > 0.1 ? v : null)) : [null, null];
  const t0 = Date.now(), trace = [];
  let fired = 0, hits = 0, missRow = 0, empty = 0, looks = 0, stuck = 0, lastErr = null, stop = null;
  let dead = 0; // the game's dead zone (screen fraction): small drags below it do nothing. Found on the way.
  let lock = null; // the target being aimed at, followed from look to look (re-picking each look made the aim swing)
  const sx = v => v * w, sy = v => v * h, c01 = v => Math.max(0.05, Math.min(0.95, v));
  while (!stop) {
    if (Date.now() - t0 > seconds * 1000) { stop = 'time is up'; break; }
    if (fired >= shots) { stop = `the ${shots} shot budget is used`; break; }
    const img = await P.grab(); looks++;
    const marks = findMarks(img, isMark, { skip: skipAll() });
    if (marks.big.some(b => b.size > 0.1)) { stop = `big ${mark} text on screen (an end or result screen?)`; break; }
    const friends = isAvoid ? findMarks(img, isAvoid, { skip: [...skipAll(), [0, 0, 1, 0.1]] }) : [];
    if (!marks.length) {
      if (++empty >= 3) { stop = `no ${mark} marks on screen for 3 looks`; break; }
      await sleep(400); continue;
    }
    empty = 0;
    let tgt = null;
    if (lock) { // the locked target: the marks around the one nearest where it should be now
      const near = marks.map(m => ({ m, d: Math.hypot(m.x - lock.x, (m.y - lock.y) * aspect) })).sort((a, b) => a.d - b.d)[0];
      if (near && near.d < 0.1) tgt = pickTarget(marks.filter(m => Math.hypot(m.x - near.m.x, (m.y - near.m.y) * aspect) <= 0.07), { avoid: friends, cross: { x: near.m.x, y: near.m.y }, aspect });
    }
    if (!tgt) tgt = pickTarget(marks, { avoid: friends, near: friends[0] || null, cross: { x: cross[0], y: cross[1] }, aspect });
    if (!tgt) { stop = `every ${mark} mark is next to the ${avoid} one: not firing`; break; }
    lock = { x: tgt.x, y: tgt.y };
    const err = [tgt.x - cross[0], tgt.y - cross[1]];
    const off = Math.hypot(err[0], err[1] * aspect);
    if (off <= tol) {
      // On target. Never with the friendly one under the crosshair.
      if (friends.some(f => Math.hypot(f.x - cross[0], (f.y - cross[1]) * aspect) < 0.06)) { await sleep(300); continue; }
      await P.tap(sx(fire[0]), sy(fire[1]));
      fired++; stuck = 0; lastErr = null; lock = null;
      await sleep(afterShotMs);
      const after = findMarks(await P.grab(), isMark, { skip: skipAll() });
      looks++;
      const left = after.filter(m => Math.hypot(m.x - tgt.x, (m.y - tgt.y) * aspect) <= 0.08).length;
      const hit = left < tgt.members;
      trace.push(`shot ${fired}: ${tgt.members} mark(s) there, ${left} left${hit ? ' (hit)' : ' (miss)'}`);
      if (hit) { hits++; missRow = 0; } else if (++missRow >= 2) { stop = '2 misses in a row'; break; }
      continue;
    }
    // Aiming that never brings the target closer: it is not in the game view (text on an end screen) or the view
    // does not move this way.
    if (lastErr !== null && off > lastErr * 0.8) { if (++stuck >= 3) { stop = 'aiming does not bring the marks closer (an end screen, or the view does not move by dragging)'; break; } }
    else stuck = 0;
    lastErr = off;
    // Aim: move the finger so the target moves onto the crosshair. Unknown k: a probe the way a map drags (k = 1),
    // then measured. At most 0.3 of the screen per drag, inside the play area.
    // 70% of the way: the view keeps moving a little after the drag, and overshooting made the aim swing.
    const want = err.map((e, i) => Math.max(-0.3, Math.min(0.3, k[i] === null ? -e * 0.5 : -0.7 * e / k[i])));
    const start = [Math.max(0.2, Math.min(0.8, 0.5 - want[0] / 2)), Math.max(0.25, Math.min(0.8, 0.55 - want[1] / 2))];
    const end = [c01(start[0] + want[0]), c01(start[1] + want[1])];
    const mv = [end[0] - start[0], end[1] - start[1]];
    const band = greyBand(img);
    const len = Math.hypot(mv[0], mv[1]);
    if (dead > 0 && len > 0 && P.path) {
      // Use up the dead zone first, then the real move: press, move dead in the same direction, then mv further.
      const u = [mv[0] / len, mv[1] / len], pre = [c01(start[0] - u[0] * dead), c01(start[1] - u[1] * dead)];
      await P.path([[sx(pre[0]), sy(pre[1])], [sx(start[0]), sy(start[1])], [sx(end[0]), sy(end[1])]], 320, Infinity);
    } else await P.swipe(sx(start[0]), sy(start[1]), sx(end[0]), sy(end[1]), 220);
    await sleep(settleMs);
    const img2 = await P.grab(); looks++;
    const sh = viewShift(band, greyBand(img2)); // pixels of img2
    const now = findMarks(img2, isMark, { skip: skipAll() });
    // The view moved: marks still on the same spot are buttons or labels, not things in the game world.
    if (sh && Math.hypot(sh[0] / img2.w, sh[1] / img2.h) > 0.03)
      for (const a of marks) if (now.some(b => sameSpot(a, b))) hud.push([a.x - 0.02, a.y - 0.035, a.x + 0.02, a.y + 0.035]);
    // How far the view moved per finger fraction, per axis. First from the target itself: where did it go? (The whole
    // picture's shift misses turns: a gunship that orbits turns sideways instead of sliding, Gunship Air Strike gave
    // x 0.02 while the target moved 2 times the finger.) The guess for where it went: the known k, else the other
    // axis's k, else either way (the nearest mark wins).
    const guess = i => (k[i] !== null ? [k[i]] : k[1 - i] !== null ? [k[1 - i]] : [-1.5, 1.5]);
    let seen = null;
    for (const gx of guess(0)) for (const gy of guess(1)) {
      const px = tgt.x + gx * mv[0], py = tgt.y + gy * mv[1];
      for (const m of now) {
        const d = Math.hypot(m.x - px, (m.y - py) * aspect);
        if (d < 0.12 && (!seen || d < seen.d)) seen = { d, m };
      }
    }
    const obs = [null, null];
    if (seen) for (const i of [0, 1]) {
      const moved = i ? seen.m.y - tgt.y : seen.m.x - tgt.x;
      if (Math.abs(mv[i]) >= 0.03 && Math.abs(moved) >= 0.01) obs[i] = moved / mv[i];
    }
    if (sh) for (const i of [0, 1]) {
      if (obs[i] !== null) continue;
      const finger = mv[i] * (i ? h : w), moved = sh[i] * (i ? h / img2.h : w / img2.w);
      if (Math.abs(finger) >= w * 0.02 && Math.abs(moved) >= 3) obs[i] = moved / finger;
    }
    // A small drag (with k known) that moved the target far less than expected: the game ignores small drags.
    if (!dead && len < 0.05 && k[0] !== null && seen) {
      const want = Math.hypot(k[0] * mv[0], (k[1] ?? k[0]) * mv[1] * aspect);
      const got = Math.hypot(seen.m.x - tgt.x, (seen.m.y - tgt.y) * aspect);
      if (want > 0.02 && got < want * 0.35) { dead = 0.03; trace.push('small drags do nothing here: using a dead zone of 0.03'); }
    }
    for (const i of [0, 1]) if (obs[i] !== null && !(len < 0.05 && dead)) {
      const kk = Math.max(-6, Math.min(6, obs[i]));
      k[i] = k[i] === null ? kk : (k[i] * 2 + kk) / 3;
    }
    // Look controls move the same both ways: use the larger reading for both (a turn reads smaller, never larger).
    if (k[0] !== null || k[1] !== null) {
      const big = [k[0], k[1]].filter(v => v !== null).sort((a, b) => Math.abs(b) - Math.abs(a))[0];
      if (Math.abs(big) >= 0.3) { k[0] = big; k[1] = big; }
    }
    if (lock) lock = { x: tgt.x + (k[0] ?? 0) * mv[0], y: tgt.y + (k[1] ?? 0) * mv[1] }; // where the target should be now
    trace.push(`aim: target ${tgt.x.toFixed(2)} ${tgt.y.toFixed(2)} (${tgt.members}), drag ${mv.map(v => v.toFixed(2)).join(' ')}, k ${k.map(v => (v === null ? '-' : v.toFixed(2))).join(' ')}`);
  }
  const secs = Math.round((Date.now() - t0) / 1000);
  return {
    fired, hits, k, trace, stop, looks,
    said: `shoot: ${secs} s, ${looks} looks, ${fired} shot(s), ${hits} hit(s). Stopped: ${stop}.`
      + (k[0] !== null || k[1] !== null ? ` The view moves ${k.map(v => (v === null ? '?' : v.toFixed(2))).join(' / ')} per finger pixel (x / y; minus: the other way).` : ''),
  };
}

// snipe: sniper games (Sniper Hunt and similar) where a press zooms the scope, a drag while holding turns the view, and
// the game fires by itself when the crosshair is on an enemy (the circle turns red). No fire button; lifting does not fire. Measured on Sniper Hunt (2026-12-03, by hand on the phone):
// - without zoom, the target's distance from the plus pointer IS the finger drag: press, drag the finger that same
//   distance toward the target, and the scope opens with the target in the middle (the view follows the finger 1:1
//   in screen px of the normal view);
// - inside the scope the picture is zoomed about 4x: 1 finger px moves the view about 4 scope px, the finger's way;
// - the circle in the middle of the scope turns RED on an enemy and the game auto-fires (tester): hold until red;
// - after the first shot the enemies shoot back and the health bar empties in about 10 s, so ALL the targets of a
//   level are shot in this one command, about 2 s each (Claude's 10 s per step was too slow).
// targets: [[x, y], ...] pixels in aimImg (Claude's screenshot); cross: the plus pointer.
export async function swipeAim(P, { targets, cross, w, h, aimImg, fire = true, maxDrags = 3, zoomK = 4, onLook = null }) {
  if (!P.shell || !P.up) return { said: 'snipe works on Android phones only.' };
  const trace = [];
  let kills = 0, shots = 0, ref0 = aimImg;
  // Claude's point is often a little off the body (on the pavement by the feet), and the colour there would be chased in
  // the scope. Near the point, take the most colourful spot (an orange suit, a red cap, a green shirt): that is the
  // target, and its colour is what to look for.
  const vivid = (img, px, py, r) => {
    let best = null;
    const st = Math.max(1, Math.round(img.w / 270));
    for (let y = Math.max(1, Math.round(py - r)); y < Math.min(img.h - 1, py + r); y += st)
      for (let x = Math.max(1, Math.round(px - r)); x < Math.min(img.w - 1, px + r); x += st) {
        let s = 0;
        for (const [ox, oy] of [[0, 0], [st, 0], [-st, 0], [0, st], [0, -st]]) {
          const i = ((y + oy) * img.w + x + ox) * 4, c = [img.data[i], img.data[i + 1], img.data[i + 2]];
          s += Math.max(...c) - Math.min(...c);
        }
        s = s / 5 - Math.hypot(x - px, y - py) / r * 25; // nearer wins a tie
        if (!best || s > best.s) best = { s, x, y };
      }
    return best && best.s > 70 ? [best.x, best.y] : null;
  };
  const refs = targets.map((t, i) => {
    try {
      const sx = aimImg.w / w, v = vivid(aimImg, t[0] * sx, t[1] * sx, aimImg.w * 0.045); // small: a red TARGET arrow sits above the head
      if (v) targets[i] = [v[0] / sx, v[1] / sx];
      return mainColour(aimImg, targets[i][0] * sx, targets[i][1] * sx, Math.max(2, Math.round(aimImg.w / 180)));
    } catch { return null; }
  });
  // Red pixels on the ring around the middle of the scope: the game marks a target under the crosshair that way.
  const redRing = img => {
    // The ring itself: pure red (an orange suit has too much green) and all the way round (at least 5 of 8 sides),
    // not a red or orange patch of the target next to the middle (that fooled it once and it lifted without firing).
    const sx = img.w / w, cx = cross[0] * sx, cy = cross[1] * sx, r0 = w * 0.026 * sx, r1 = w * 0.044 * sx;
    const sect = new Array(8).fill(0);
    for (let y = Math.floor(cy - r1); y <= cy + r1; y++) for (let x = Math.floor(cx - r1); x <= cx + r1; x++) {
      const d = Math.hypot(x - cx, y - cy); if (d < r0 || d > r1) continue;
      const i = (y * img.w + x) * 4, r = img.data[i], g = img.data[i + 1], b = img.data[i + 2];
      if (r > 170 && g < 70 && b < 70 && r - g > 120) sect[Math.floor(((Math.atan2(y - cy, x - cx) + Math.PI) / (2 * Math.PI)) * 8) % 8]++;
    }
    const sides = sect.filter(c => c >= 2).length;
    return sides >= 5 ? 12 + sides : sides;
  };
  const clampX = v => Math.max(w * 0.14, Math.min(w * 0.86, v)), clampY = v => Math.max(h * 0.3, Math.min(h * 0.78, v));
  for (let ti = 0; ti < targets.length; ti++) {
    let now = await P.grab();
    let t = [...targets[ti]];
    // The view has moved since Claude's screenshot (earlier shots of this command): move the point along with it.
    if (ti > 0) { const sh = viewShift(greyBand(ref0, 0.25, 0.55), greyBand(now, 0.25, 0.55)); if (sh) t = [t[0] + sh[0] * w / ref0.w, t[1] + sh[1] * w / ref0.w]; }
    let red = 0, tries = 0, drags = [];
    // Try 1: drag exactly to Claude's point (a colour "refine" in the normal view pulled it onto police lights).
    // Not red: the scope picture shows the target big and clear; its distance from the middle / zoomK is the next drag
    // in the normal view. Lift (lifting does not fire), drag again. Never step inside the scope (4x swings, slid onto a cop).
    if (ti > 0 && refs[ti]) { const sx = now.w / w, f = findNear(now, refs[ti], [t[0] * sx, t[1] * sx], now.w * 0.04); if (f) t = [f[0] / sx, f[1] / sx]; }
    // A walking or running target: read its line first. Two normal-view looks 0.4 s apart give its speed; aim at the
    // point on its line where it will be when the scope is up, and wait there: red makes the game fire by itself.
    let ambush = false;
    if (refs[ti]) {
      const sx0 = now.w / w, p1 = findNear(now, refs[ti], [t[0] * sx0, t[1] * sx0], now.w * 0.06);
      if (p1) {
        const t1 = Date.now(); await sleep(400);
        const im2 = await P.grab(), sx2 = im2.w / w, p2 = findNear(im2, refs[ti], [p1[0] / sx0 * sx2, p1[1] / sx0 * sx2], im2.w * 0.05);
        if (p2) {
          const dt = (Date.now() - t1) / 1000, v = [(p2[0] / sx2 - p1[0] / sx0) / dt, (p2[1] / sx2 - p1[1] / sx0) / dt];
          const pos = [p2[0] / sx2, p2[1] / sx2];
          if (Math.hypot(v[0], v[1]) > w * 0.03) { // really running: over about 32 px a second (standing still reads up to 30 from noise)
            t = [pos[0] + v[0] * 1.3, pos[1] + v[1] * 1.3]; ambush = true;
            drags.push(`runs ${v.map(Math.round)} px/s, aim ahead`);
          } else t = pos;
        }
      }
    }
    let d = [t[0] - cross[0], t[1] - cross[1]];
    for (; tries < maxDrags; tries++) {
      drags.push(d.map(Math.round).join(','));
      const a = [clampX(w * 0.6 - d[0] / 2), clampY(h * 0.62 - d[1] / 2)], b = [a[0] + d[0], a[1] + d[1]];
      // Few, quick moves: the game auto-fires on ANY person under the crosshair (a cop too), so the drag must not linger.
      const steps = [1, 2, 3].map(s => `input motionevent MOVE ${Math.round(a[0] + d[0] * s / 3)} ${Math.round(a[1] + d[1] * s / 3)}`).join('; ');
      const tDown = Date.now();
      await P.shell(`input motionevent DOWN ${Math.round(a[0])} ${Math.round(a[1])}; sleep 0.3; ${steps}; sleep 0.25`);
      let z = null, seen = null, fin = [...b], prev = null, prevT = 0, moves = 0, lastMove = [0, 0];
      // While holding (under about 2 s: a longer hold fires on lifting even on green): look; not red but the target is
      // in the scope: ONE direct move to it (scope gap / zoomK, plus where a runner will be), look again. At most 2.
      while (Date.now() - tDown < 1900) {
        z = await P.grab();
        red = redRing(z);
        if (red >= 12) break;
        if (ambush && tries === 0) continue; // waiting on its line for it to walk in
        const zs = z.w / w;
        const g = refs[ti] ? findNear(z, refs[ti], [cross[0] * zs, cross[1] * zs], z.w * 0.33) : null;
        seen = g ? [g[0] / zs, g[1] / zs] : null;
        if (onLook) { try { onLook(z, seen); } catch {} }
        if (!seen || moves >= 2) break;
        const now2 = Date.now();
        let lead = [0, 0];
        if (prev) { const dt = Math.max(150, now2 - prevT); lead = [0, 1].map(i => Math.max(-w * 0.08, Math.min(w * 0.08, (seen[i] - prev[i]) / dt * 450))); }
        const m = [0, 1].map(i => (seen[i] - cross[i] + lead[i]) / zoomK);
        if (Math.hypot(m[0], m[1]) < 2) { m[1] -= 3; }
        const n = [fin[0] + m[0], fin[1] + m[1]];
        await P.shell(`input motionevent MOVE ${Math.round((fin[0] + n[0]) / 2)} ${Math.round((fin[1] + n[1]) / 2)}; input motionevent MOVE ${Math.round(n[0])} ${Math.round(n[1])}; sleep 0.12`);
        // After the move the target sits about zoomK x move nearer the middle: remember that, for its speed.
        prev = [seen[0] - m[0] * zoomK, seen[1] - m[1] * zoomK]; prevT = Date.now();
        fin = n; moves++; lastMove = m; seen = null;
        drags.push(`move ${m.map(Math.round)}`);
      }
      if (red >= 12) { await sleep(400); await P.up(fin[0], fin[1]); break; } // red: the game fires by itself
      await P.up(fin[0], fin[1]);
      if (!seen && !prev) {
        // Waited on its line and it did not come, or it was not found in the scope: measure again in the normal view.
        if (tries + 1 >= maxDrags || !refs[ti]) { drags.push('not seen in the scope'); break; }
        await sleep(350);
        const im = await P.grab(), s3 = im.w / w;
        const exp = [cross[0] + (t[0] - cross[0]) - d[0], cross[1] + (t[1] - cross[1]) - d[1]];
        const q = findNear(im, refs[ti], [exp[0] * s3, exp[1] * s3], im.w * 0.12);
        if (!q) { drags.push('lost it'); break; }
        t = [q[0] / s3, q[1] / s3]; ambush = false;
        d = [t[0] - cross[0], t[1] - cross[1]];
        drags.push('measured again');
        continue;
      }
      // Next drag from the normal view: the last gap seen in the scope / zoomK (if the hold ended on a move, that move
      // already closed it, so use where the target was expected after it).
      d = seen ? [(seen[0] - cross[0]) / zoomK, (seen[1] - cross[1]) / zoomK] : [(prev[0] - cross[0]) / zoomK, (prev[1] - cross[1]) / zoomK];
      await sleep(400);
    }
    trace.push(`target ${ti + 1}: drags ${drags.join(' / ')}, ${red >= 12 ? 'RED (fired)' : 'never red'}`);
    if (!fire) break;
    shots++;
    if (red >= 12) kills++;
    await sleep(red >= 12 ? 3500 : 800); // the bullet camera plays after a hit
    ref0 = await P.grab();
  }
  return {
    trace, shots, kills,
    said: `Snipe: ${shots} shot(s), ${kills} with the red mark on the target (likely hits). Take a shot and check the kill counter.`,
  };
}

// Parse the drag arguments shared by all tools: points (fractions), an optional ms, "fling", "times=N", "tip tx ty".
// Returns { pts (pixels), ms, fling, times, stroke } or { error }.
export function parseDrag(rest, { w, h }) {
  const num = (v, lo, hi) => { const n = Number(v); if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`bad number ${v}, use ${lo} to ${hi}`); return n; };
  const clamp01 = q => Math.max(0, Math.min(1, q));
  const fling = rest.some(a => /^fling$/i.test(a));
  const timesArg = rest.find(a => /^times=\d+$/i.test(a));
  const times = timesArg ? Math.min(20, Math.max(1, Number(timesArg.slice(6)))) : 1;
  let args = rest.filter(a => !/^fling$/i.test(a) && a !== timesArg);
  let tip = null;
  const ti = args.findIndex(a => /^tip$/i.test(a));
  if (ti >= 0) { tip = [num(args[ti + 1], 0, 1), num(args[ti + 2], 0, 1)]; args = [...args.slice(0, ti), ...args.slice(ti + 3)]; }
  const odd = args.length % 2 === 1;
  const ms = odd ? num(args.at(-1), fling ? 100 : 300, 8000) : fling ? 250 : 1500;
  const v = (odd ? args.slice(0, -1) : args).map(a => num(a, 0, 1));
  if (v.length < 4 || v.length > 24) return { error: 'drag needs 2 to 12 x y points, then an optional time in ms (add fling to throw, times=N to repeat)' };
  // tip: where the tool's working end is now. The finger moves by (grab - tip) so the TIP follows the points.
  const [dx, dy] = tip ? [v[0] - tip[0], v[1] - tip[1]] : [0, 0];
  const pts = [[v[0] * w, v[1] * h]];
  for (let i = 2; i < v.length; i += 2) pts.push([clamp01(v[i] + dx) * w, clamp01(v[i + 1] + dy) * h]);
  const rest2 = v.length > 4 ? v.slice(2) : v;
  const xs = rest2.filter((_, i) => i % 2 === 0), ys = rest2.filter((_, i) => i % 2 === 1);
  return { pts, ms, fling, times, stroke: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
}

// Same as wait, but returns early once the screen has settled (checked about once a second):
//  - still: under 2% of the sample points change, twice in a row (a menu, an end card, a 2D game at rest), or
//  - steady: the changed share stays within 3 points for 3 checks, after at least 3 s (3D games that always move).
// Returns the seconds waited.
export async function waitUntil(P, max) {
  const t0 = Date.now();
  let prev = null, lastShare = null, still = 0, steady = 0;
  await sleep(1000);
  while (Date.now() - t0 < max * 1000) {
    let sig = null;
    try { sig = signature(await P.grab()); } catch {}
    if (sig && prev && sig.length === prev.length) {
      const share = changedShare(sig, prev);
      still = share < 0.02 ? still + 1 : 0;
      steady = lastShare !== null && Math.abs(share - lastShare) <= 0.03 ? steady + 1 : 0;
      lastShare = share;
      if (still >= 2 || (steady >= 3 && Date.now() - t0 >= 3000)) break;
    }
    prev = sig; // a grab takes about a second, so no extra pause
  }
  return Math.round((Date.now() - t0) / 1000);
}
