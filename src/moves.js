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
  let kills = 0, shots = 0, ref0 = aimImg; const turn = [0, 0]; // all finger turns of this command (normal-view px)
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
  const clampF0 = (v, lim) => Math.max(5, Math.min(lim - 5, v));
  for (let ti = 0; ti < targets.length; ti++) {
    let now = await P.grab();
    let t = [...targets[ti]];
    // The view has moved since Claude's screenshot (earlier shots of this command): move the point along with it.
    let red = 0, tries = 0, drags = [], anyRed = false;
    // Later targets: after a kill the camera may go back to the start view, after a miss the view
    // stays turned. Try both: Claude's point, the point moved by the measured view shift (against Claude's own picture,
    // not one taken after the shot), and the point moved back by every finger turn so far. Keep the one where the
    // target's colour is found nearest.
    if (ti > 0) {
      const sx = now.w / w, cands = [[...t]];
      const sh = viewShift(greyBand(aimImg, 0.25, 0.55), greyBand(now, 0.25, 0.55));
      if (sh) cands.push([t[0] + sh[0] * w / aimImg.w, t[1] + sh[1] * w / aimImg.w]);
      if (Math.hypot(turn[0], turn[1]) > w * 0.02) cands.push([t[0] - turn[0], t[1] - turn[1]]);
      let best = null;
      if (refs[ti]) for (const c of cands) {
        const f = findNear(now, refs[ti], [c[0] * sx, c[1] * sx], now.w * 0.07);
        if (!f) continue;
        const dd = Math.hypot(f[0] / sx - c[0], f[1] / sx - c[1]);
        if (!best || dd < best.dd) best = { dd, p: [f[0] / sx, f[1] / sx] };
      }
      t = best ? best.p : cands[cands.length > 1 && sh ? 1 : 0];
      drags.push(best ? `found again at ${(t[0] / w).toFixed(2)},${(t[1] / h).toFixed(2)}` : 'not found again, Claude point');
    }
    // Try 1: drag exactly to Claude's point (a colour "refine" in the normal view pulled it onto police lights).
    // Not red: the scope picture shows the target big and clear; its distance from the middle / zoomK is the next drag
    // in the normal view. Lift (lifting does not fire), drag again. Never step inside the scope (4x swings, slid onto a cop).
    // A walking or running target: read its line first. Two normal-view looks 0.4 s apart give its speed; aim at the
    // point on its line where it will be when the scope is up, and wait there: red makes the game fire by itself.
    // Ambush: watch the walker for about 0.8 s (4 looks), fit a straight line and a speed,
    // and if the walk is steady, park the crosshair on the point of that line where it will be ARRIVE_S after the
    // press. Then hold still: the scope is up and settled by then, and the red ring fires the moment it walks in.
    // Not steady (turns, stops): no ambush, the tracking loop below follows it instead.
    const ARRIVE_S = 1.0;
    let ambush = false, ambushMs = 0;
    if (refs[ti]) {
      const pts = [];
      let last = [t[0], t[1]], img = now;
      for (let k = 0; k < 4; k++) {
        if (k) { await sleep(120); img = await P.grab(); }
        const s = img.w / w, f = findNear(img, refs[ti], [last[0] * s, last[1] * s], img.w * (k ? 0.05 : 0.06));
        if (!f) break;
        last = [f[0] / s, f[1] / s];
        pts.push({ t: Date.now(), p: last });
      }
      if (pts.length >= 3) {
        // Least squares line through the looks: speed v (px/s) and how far each look is off the line.
        const t0 = pts[0].t, ts = pts.map(q => (q.t - t0) / 1000), mt = ts.reduce((a, b) => a + b) / ts.length;
        const fit = i => {
          const ps = pts.map(q => q.p[i]), mp = ps.reduce((a, b) => a + b) / ps.length;
          let num = 0, den = 0;
          ts.forEach((tt, j) => { num += (tt - mt) * (ps[j] - mp); den += (tt - mt) ** 2; });
          const v = den ? num / den : 0;
          return { v, off: Math.max(...ps.map((p, j) => Math.abs(p - (mp + v * (ts[j] - mt))))) };
        };
        const fx = fit(0), fy = fit(1), v = [fx.v, fy.v], sp = Math.hypot(v[0], v[1]);
        const pos = pts[pts.length - 1].p;
        const steady = Math.max(fx.off, fy.off) < Math.max(w * 0.012, sp * 0.08);
        if (sp > w * 0.03 && steady) {
          const lag = (Date.now() - pts[pts.length - 1].t) / 1000;
          t = [pos[0] + v[0] * (ARRIVE_S + lag), pos[1] + v[1] * (ARRIVE_S + lag)]; ambush = true; ambushMs = ARRIVE_S * 1000 + 350;
          drags.push(`walks ${v.map(Math.round)} px/s steady, ambush ${ARRIVE_S} s ahead`);
        } else {
          t = pos;
          if (sp > w * 0.03) drags.push(`walks ${v.map(Math.round)} px/s, not steady: track`);
        }
      } else if (pts.length) t = pts[pts.length - 1].p;
    }
    let d = [t[0] - cross[0], t[1] - cross[1]];
    for (; tries < maxDrags; tries++) {
      drags.push(d.map(Math.round).join(','));
      const a = [clampX(w * 0.6 - d[0] / 2), clampY(h * 0.62 - d[1] / 2)], b = [a[0] + d[0], a[1] + d[1]];
      // Few, quick moves: the game auto-fires on ANY person under the crosshair (a cop too), so the drag must not linger.
      const steps = [1, 2, 3].map(s => `input motionevent MOVE ${Math.round(a[0] + d[0] * s / 3)} ${Math.round(a[1] + d[1] * s / 3)}`).join('; ');
      const tDown = Date.now();
      await P.shell(`input motionevent DOWN ${Math.round(a[0])} ${Math.round(a[1])}; sleep 0.3; ${steps}; sleep 0.25`);
      let z = null, seen = null, fin = [...b], prev = null, moves = 0, misses = 0, redRun = 0, scopeRef = null;
      // Tracking: while holding (under about 2 s: a longer hold fires on lifting even on green), look at
      // EVERY scope frame. The target's place in the world = where it is seen + how far our own finger moves turned the
      // view (move m turns the view zoomK*m). Its speed comes from the last few world places; aim where it will be
      // LEAD_S from now (look + move + the game's own reaction), in small steps, and let the red ring fire.
      // Hard stop: a look can take 0.3 s, and a hold over about 2 s fires on LIFTING even off target (it wasted the only
      // only bullet once). No new look after 1.45 s, so the lift comes before about 1.8 s.
      // zk: how far the scope view moves per finger px. Not fixed: another weapon can zoom much less
      // than 4x). Start from zoomK, then measure it from each move (seen before minus seen after, over the move).
      const LEAD_S = 0.35, hist = [], viewOff = [0, 0];
      let zk = zoomK, lastM = null, lastSeen = null;
      let swept = false;
      while (Date.now() - tDown < (ambush && tries === 0 ? Math.max(1450, ambushMs) : 1450)) {
        // Sweep: the colour can be an object next to the enemy, and enemies step into cover. No red
        // after 0.7 s: circle the finger around the aim in two small rings (0.025 and 0.045 of the width, finger px =
        // normal-view px), one quick shell call. The game fires the moment the crosshair crosses an enemy. Small, so a
        // bystander a step away is not reached.
        if (!swept && !(ambush && tries === 0) && Date.now() - tDown > 600) {
          swept = true;
          const pts = [];
          for (const [rr, n] of [[w * 0.025, 3], [w * 0.045, 5]]) for (let k = 0; k < n; k++) {
            const an = (k / n) * Math.PI * 2 + (rr > w * 0.03 ? 0.5 : 0);
            pts.push([clampF0(fin[0] + rr * Math.cos(an), w), clampF0(fin[1] + rr * Math.sin(an), h)]);
          }
          pts.push([...fin]);
          await P.shell(pts.map(q => `input motionevent MOVE ${Math.round(q[0])} ${Math.round(q[1])}`).join('; '));
          drags.push('sweep');
        }
        z = await P.grab();
        const tz = Date.now();
        red = redRing(z);
        // Red must show on 2 looks in a row: one red look was flashing lights once, it
        // lifted and the game had not fired. On the first red look, hold still and look again.
        if (red >= 12) { redRun++; if (onLook) { try { onLook(z, null); } catch {} } anyRed = true; if (redRun >= 2) break; red = 0; continue; }
        redRun = 0;
        if (ambush && tries === 0 && tz - tDown < ambushMs) { lastM = null; continue; } // parked on its line: wait for it to walk in (red fires)
        const zs = z.w / w;
        // In the scope the target is 4x bigger and its colour from the small normal view matches other things (once the target
        // stood 0.07 left of the crosshair and the old colour was found 0.05 RIGHT, so every move pushed it away). On the first scope look of each hold, take the target's colour again: the most colourful
        // spot near the crosshair (the drag aimed at him), skipping the scope's own green ring in the middle.
        if (!scopeRef) {
          let best = null;
          const cx = cross[0] * zs, cy = cross[1] * zs, r = z.w * 0.16, st = Math.max(1, Math.round(z.w / 270));
          for (let y = Math.round(cy - r); y < cy + r; y += st) for (let x = Math.round(cx - r); x < cx + r; x += st) {
            const dd = Math.hypot(x - cx, y - cy); if (dd > r || dd < z.w * 0.05 || x < 1 || y < 1 || x >= z.w - 1 || y >= z.h - 1) continue;
            const i = (y * z.w + x) * 4, c = [z.data[i], z.data[i + 1], z.data[i + 2]];
            // (No colour is skipped: a target can wear green. The scope's green ring is inside the skipped middle.)
            // Only a colour like the target's from the normal view (a wall or a crate next to a missed drag is not it).
            if (refs[ti] && Math.abs(c[0] - refs[ti][0]) + Math.abs(c[1] - refs[ti][1]) + Math.abs(c[2] - refs[ti][2]) > 150) continue;
            const sat = Math.max(...c) - Math.min(...c) - dd / r * 30;
            if (!best || sat > best.s) best = { s: sat, x, y };
          }
          if (best && best.s > 80) { try { scopeRef = mainColour(z, best.x, best.y, Math.max(2, Math.round(z.w / 200))); } catch {} }
          drags.push(scopeRef ? `scope colour ${scopeRef.map(Math.round)} at ${(best.x / z.w).toFixed(2)},${(best.y / z.h).toFixed(2)}` : 'no scope colour');
        }
        const useRef = scopeRef || refs[ti];
        const g = useRef ? findNear(z, useRef, [cross[0] * zs, cross[1] * zs], z.w * 0.33) : null;
        seen = g ? [g[0] / zs, g[1] / zs] : null;
        if (onLook) { try { onLook(z, seen); } catch {} }
        if (!seen) { if (++misses >= 2) break; continue; }
        misses = 0;
        if (lastM && lastSeen) {
          const i = Math.abs(lastM[0]) >= Math.abs(lastM[1]) ? 0 : 1;
          if (Math.abs(lastM[i]) >= 6) {
            const kk = (lastSeen[i] - seen[i]) / lastM[i];
            if (kk > 0.5 && kk < 10) { zk = (zk + kk) / 2; hist.length = 0; viewOff[0] = viewOff[1] = 0; } // new scale: speed from here
          }
        }
        hist.push({ t: tz, p: [seen[0] + viewOff[0], seen[1] + viewOff[1]] });
        if (hist.length > 4) hist.shift();
        let vel = [0, 0];
        if (hist.length >= 2) {
          const a0 = hist[0], a1 = hist[hist.length - 1], dt = (a1.t - a0.t) / 1000;
          if (dt >= 0.15) vel = [0, 1].map(i => Math.max(-w * 1.2, Math.min(w * 1.2, (a1.p[i] - a0.p[i]) / dt)));
        }
        const err = [0, 1].map(i => seen[i] + vel[i] * LEAD_S - cross[i]);
        if (Math.abs(err[0]) < w * 0.012 && Math.abs(err[1]) < w * 0.02) { prev = seen; drags.push('hold on aim'); continue; } // on it: wait for red
        // Gain 0.8 and at most 0.05 of the width a step: no big swings past the target onto a bystander.
        const m = err.map(e => Math.max(-w * 0.05, Math.min(w * 0.05, e / zk * 0.8)));
        const n = [fin[0] + m[0], fin[1] + m[1]];
        await P.shell(`input motionevent MOVE ${Math.round((fin[0] + n[0]) / 2)} ${Math.round((fin[1] + n[1]) / 2)}; input motionevent MOVE ${Math.round(n[0])} ${Math.round(n[1])}; sleep 0.06`);
        viewOff[0] += m[0] * zk; viewOff[1] += m[1] * zk;
        prev = [seen[0] - m[0] * zk, seen[1] - m[1] * zk];
        lastM = m; lastSeen = seen;
        fin = n; moves++; seen = null;
        drags.push(`move ${m.map(Math.round)} v=${vel.map(Math.round)} zk=${zk.toFixed(1)}`);
      }
      turn[0] += fin[0] - a[0]; turn[1] += fin[1] - a[1];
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
      d = seen ? [(seen[0] - cross[0]) / zk, (seen[1] - cross[1]) / zk] : [(prev[0] - cross[0]) / zk, (prev[1] - cross[1]) / zk];
      await sleep(400);
    }
    trace.push(`target ${ti + 1}: drags ${drags.join(' / ')}, ${red >= 12 ? 'RED (fired)' : anyRed ? 'red seen once only (check the ammo: it may have fired)' : 'never red'}`);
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

// Aim line math (kick, slingshot and throw games that draw a short dotted path while you hold): find the white dots,
// fit the flight curve (y = a x^2 + b x + c on the screen: gravity) and extend it past where the game stops drawing.
// One Kick Zibo Level 7: the dots stop in mid-air long before the goal, so Claude guessed the landing; with the
// curve drawn to the end it can see where the ball goes. Draws the extension into img (magenta dots) and returns
// { dots, at(x) -> y, said } or null when fewer than 5 dots are found. Ignores obstacles: the ball still bounces off walls.
export function aimPath(img, { from = null } = {}) {
  const { w, h, data } = img, seen = new Uint8Array(w * h);
  const white = i => data[i * 4] >= 238 && data[i * 4 + 1] >= 238 && data[i * 4 + 2] >= 238;
  const minR = w * 0.004, maxR = w * 0.022, blobs = [];
  const y0 = Math.floor(h * 0.15), y1 = Math.floor(h * 0.95); // skip the HUD
  for (let y = y0; y < y1; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (seen[i] || !white(i)) continue;
    let n = 0, sx = 0, sy = 0, x0 = x, x1 = x, ya = y, yb = y;
    const stack = [i]; seen[i] = 1;
    while (stack.length && n < 4000) {
      const j = stack.pop(), jx = j % w, jy = (j - jx) / w;
      n++; sx += jx; sy += jy;
      if (jx < x0) x0 = jx; if (jx > x1) x1 = jx; if (jy < ya) ya = jy; if (jy > yb) yb = jy;
      for (const k of [j - 1, j + 1, j - w, j + w]) if (k >= 0 && k < w * h && !seen[k] && white(k)) { seen[k] = 1; stack.push(k); }
    }
    const bw = x1 - x0 + 1, bh = yb - ya + 1;
    if (n >= 4000 || bw < minR * 2 || bw > maxR * 2 || bh > maxR * 2 || bw / bh > 1.6 || bh / bw > 1.6) continue;
    if (n < 0.55 * bw * bh) continue; // a filled round dot, not a thin outline or text
    blobs.push({ x: sx / n, y: sy / n, r: bw / 2 });
  }
  if (blobs.length < 5) return null;
  // Keep the longest chain of dots with even spacing (the aim line), not stray white spots.
  blobs.sort((p, q) => p.x - q.x);
  const near = (p, q) => Math.hypot(p.x - q.x, p.y - q.y) < w * 0.06;
  let best = [];
  for (let s = 0; s < blobs.length; s++) {
    const chain = [blobs[s]];
    for (let t = s + 1; t < blobs.length; t++) if (near(chain.at(-1), blobs[t])) chain.push(blobs[t]);
    if (chain.length > best.length) best = chain;
  }
  if (best.length < 5) return null;
  // least squares for y = a x^2 + b x + c (x scaled to 0..1 for stability)
  const X = best.map(p => p.x / w), Y = best.map(p => p.y / h);
  const S = k => X.reduce((s, x) => s + x ** k, 0), T = k => X.reduce((s, x, i) => s + x ** k * Y[i], 0);
  const M = [[S(4), S(3), S(2)], [S(3), S(2), S(1)], [S(2), S(1), best.length]], V = [T(2), T(1), T(0)];
  const det = m => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(M);
  if (!D) return null;
  const col = k => M.map((row, r) => row.map((v, c) => (c === k ? V[r] : v)));
  const [a, b, c] = [0, 1, 2].map(k => det(col(k)) / D);
  const at = x => a * x * x + b * x + c;
  // which way the ball flies: away from where the finger pressed (or from the lowest dot end)
  const first = from ? (Math.abs(from[0] - X[0]) < Math.abs(from[0] - X.at(-1)) ? 0 : 1) : (Y[0] > Y.at(-1) ? 0 : 1);
  const dir = first === 0 ? 1 : -1, xEnd = dir > 0 ? X.at(-1) : X[0];
  const r = Math.max(3, Math.round(best[0].r)), pts = [];
  for (let x = xEnd + dir * 0.02; x > 0 && x < 1; x += dir * 0.02) {
    const y = at(x);
    if (y > 0.97) break;
    pts.push([x, y]);
    const cx = Math.round(x * w), cy = Math.round(y * h);
    for (let yy = -r; yy <= r; yy++) for (let xx = -r; xx <= r; xx++) {
      if (xx * xx + yy * yy > r * r) continue;
      const px = cx + xx, py = cy + yy;
      if (px < 0 || py < 0 || px >= w || py >= h) continue;
      const j = (py * w + px) * 4; data[j] = 255; data[j + 1] = 0; data[j + 2] = 255;
    }
  }
  const apex = a > 0 ? -b / (2 * a) : null;
  const tbl = [];
  for (let k = 1; k <= 9; k++) { const x = k / 10; if (dir > 0 ? x > xEnd : x < xEnd) { const y = at(x); if (y > 0 && y < 1) tbl.push(`x ${x.toFixed(1)}: y ${y.toFixed(2)}`); } }
  const endPt = dir > 0 ? [X.at(-1), Y.at(-1)] : [X[0], Y[0]];
  const said = `Aim math: ${best.length} white dots found. The WHITE dots end at ${endPt[0].toFixed(2)} ${endPt[1].toFixed(2)}: many games stop drawing where the ball first HITS something, so look at what is there. If an obstacle, character or moving part is at that end, the ball hits it and the magenta part is NOT where it goes. `
    + 'The MAGENTA dots continue the curve by maths only where nothing is in the way (they ignore walls and obstacles). '
    + (apex !== null && apex > 0 && apex < 1 ? `Highest point at x ${apex.toFixed(2)}, y ${at(apex).toFixed(2)}. ` : '')
    + (tbl.length ? `Where the curve goes: ${tbl.join(', ')}. ` : '')
    + 'Compare with the goal opening and the obstacles: the curve must pass over them and drop into the goal. Farther finger = bigger curve.';
  const start = dir > 0 ? [X[0], Y[0]] : [X.at(-1), Y.at(-1)];
  return { dots: best.length, a, b, c, at, said, pts, start };
}

// A small yellow target ring drawn where Claude put the imaginary dot.
export function drawTarget(img, x, y) {
  const { w, data } = img, R = Math.max(8, Math.round(w * 0.018)), cx = Math.round(x * img.w), cy = Math.round(y * img.h);
  for (let yy = -R; yy <= R; yy++) for (let xx = -R; xx <= R; xx++) {
    const d = Math.hypot(xx, yy);
    if (d > R || d < R - 4) continue;
    const px = cx + xx, py = cy + yy;
    if (px < 0 || py < 0 || px >= w || py >= img.h) continue;
    const j = (py * w + px) * 4; data[j] = 255; data[j + 1] = 220; data[j + 2] = 0;
  }
}

// A yellow target marker (a small gold diamond or ring, often with a distance like "37m" and an arrow beside it) that
// games draw over the world to show where to go. Returns { x, y } (0 to 1) of the best one, or null. Gold pixels are
// grouped into blobs; a marker is small, about square and hollow (an outline), and a row of several same-height
// blobs is text, not a marker. prev (the last marker) picks the nearest one when there are several.
export function findMarker(img, { prev = null, top = 0.1 } = {}) {
  const { w, h, data } = img, ch = data.length / (w * h);
  const S = Math.max(1, Math.round(w / 585)), W = Math.floor(w / S), H = Math.floor(h / S);
  const m = new Uint8Array(W * H);
  for (let y = Math.floor(H * top); y < H; y++) for (let x = 0; x < W; x++) {
    const o = ((y * S) * w + x * S) * ch, r = data[o], g = data[o + 1], b = data[o + 2];
    if (r > 215 && g > 140 && g < 225 && b < 110 && r - b > 140 && r - g < 90) m[y * W + x] = 1;
  }
  const seen = new Uint8Array(W * H), blobs = [];
  for (let i = 0; i < W * H; i++) if (m[i] && !seen[i]) {
    let n = 0, x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1; const st = [i]; seen[i] = 1;
    while (st.length) {
      const j = st.pop(), x = j % W, y = (j / W) | 0; n++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const k = yy * W + xx; if (m[k] && !seen[k]) { seen[k] = 1; st.push(k); }
      }
    }
    if (n < 8) continue;
    blobs.push({ x: (x0 + x1 + 1) / 2 / W, y: (y0 + y1 + 1) / 2 / H, bw: (x1 - x0 + 1) / W, bh: (y1 - y0 + 1) * S / w, fill: n / ((x1 - x0 + 1) * (y1 - y0 + 1)), n });
  }
  let c = blobs.filter(b => b.bw >= 0.014 && b.bw <= 0.036 && b.bh >= 0.014 && b.bh <= 0.036 && b.bw / b.bh > 0.7 && b.bw / b.bh < 1.45 && b.fill >= 0.22 && b.fill <= 0.5);
  c = c.filter(b => blobs.filter(o => o.n > 10 && Math.abs(o.y - b.y) < 0.012).length < 3); // a row of letters is text
  if (!c.length) return null;
  if (prev) c.sort((a, b) => Math.hypot(a.x - prev.x, a.y - prev.y) - Math.hypot(b.x - prev.x, b.y - prev.y));
  else { // the flying prop itself sits near the middle (the camera follows it): a yellow prop there is not the marker
    const onProp = b => Math.abs(b.x - 0.5) < 0.06 && b.y > 0.25 && b.y < 0.55;
    c.sort((a, b) => (onProp(a) - onProp(b)) || (b.n - a.n));
  }
  return { x: c[0].x, y: c[0].y };
}

// A ring of any colour at x y (0 to 1), for pictures that show what a tool saw.
export function drawRing(img, x, y, rgb = [0, 255, 255], r = 0.022) {
  const { w, data } = img, ch = data.length / (w * img.h), R = Math.max(8, Math.round(w * r)), cx = Math.round(x * w), cy = Math.round(y * img.h);
  for (let yy = -R; yy <= R; yy++) for (let xx = -R; xx <= R; xx++) {
    const d = Math.hypot(xx, yy);
    if (d > R || d < R - Math.max(3, R / 6)) continue;
    const px = cx + xx, py = cy + yy;
    if (px < 0 || py < 0 || px >= w || py >= img.h) continue;
    const j = (py * w + px) * ch; data[j] = rgb[0]; data[j + 1] = rgb[1]; data[j + 2] = rgb[2];
  }
}

// Gate runners (pick the right gate of each pair): the gate panels ahead and the runner's x.
// Panels are bright green (the right choice in Build A Doll) or bright red (wrong); each is a big blob of one of
// those colours. Returns [{ x, x0, x1, bottom, top, good }] in 0 to 1, nearest first.
export function findGates(img, { top = 0.2, bottom = 0.75 } = {}) {
  const { w, h, data } = img, ch = data.length / (w * h);
  const S = Math.max(1, Math.round(w / 270)), W = Math.floor(w / S), H = Math.floor(h / S);
  const m = new Uint8Array(W * H); // 1 green panel, 2 red panel
  for (let y = Math.floor(H * top); y < Math.floor(H * bottom); y++) for (let x = 0; x < W; x++) {
    const o = ((y * S) * w + x * S) * ch, r = data[o], g = data[o + 1], b = data[o + 2];
    if (g > 200 && r < 130 && b < 150 && g - r > 110 && g - b > 90) m[y * W + x] = 1;
    else if (r > 215 && g < 85 && b < 95) m[y * W + x] = 2;
  }
  const seen = new Uint8Array(W * H), out = [];
  for (let i = 0; i < W * H; i++) if (m[i] && !seen[i]) {
    const c = m[i]; let n = 0, x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1; const st = [i]; seen[i] = 1;
    while (st.length) {
      const j = st.pop(), x = j % W, y = (j / W) | 0; n++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const k of [j - 1, j + 1, j - W, j + W]) if (k >= 0 && k < W * H && m[k] === c && !seen[k]) { seen[k] = 1; st.push(k); }
    }
    const bw = (x1 - x0 + 1) / W;
    if (bw < 0.05 || n < 12) continue; // cash notes and specks
    out.push({ x: (x0 + x1 + 1) / 2 / W, x0: x0 / W, x1: (x1 + 1) / W, top: y0 / H, bottom: (y1 + 1) / H, good: c === 1 });
  }
  return out.sort((a, b) => b.bottom - a.bottom);
}

// The runner's x in a band (default 0.45 to 0.66 of the height): the median of pixels that are not the pale track,
// grey road, sky or a gate panel. Returns null when too few.
export function findRunnerX(img, { y0 = 0.45, y1 = 0.66, track = null } = {}) {
  const { w, h, data } = img, ch = data.length / (w * h), xs = [];
  const S = Math.max(1, Math.round(w / 270));
  let tr = track;
  if (!tr) { const o = (Math.floor(h * 0.8) * w + Math.floor(w * 0.5)) * ch; tr = [data[o], data[o + 1], data[o + 2]]; } // the track below the runner
  for (let y = Math.floor(h * y0); y < h * y1; y += S) for (let x = Math.floor(w * 0.08); x < w * 0.95; x += S) {
    const o = (y * w + x) * ch, r = data[o], g = data[o + 1], b = data[o + 2];
    if (Math.abs(r - tr[0]) + Math.abs(g - tr[1]) + Math.abs(b - tr[2]) < 60) continue;
    if (g >= r + 12 && g - r < 60 && b >= r - 5 && g > 140) continue; // the pale track's own shades (stripes, shadow)
    if (Math.abs(r - g) < 14 && Math.abs(g - b) < 14) continue; // grey road, white
    if (b > 190 && r < 120) continue; // sky, water
    if ((g > 200 && r < 130 && b < 150) || (r > 215 && g < 85 && b < 95)) continue; // gate panels
    xs.push(x / w);
  }
  if (xs.length < 40) return null;
  xs.sort((a, b) => a - b);
  return xs[xs.length >> 1];
}
