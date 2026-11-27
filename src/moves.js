// Play moves shared by every GD tool. Each takes P, the tool's phone (Android or iPhone), with:
//   grab() -> { w, h, data (RGBA) }   tap(x, y)   rapid(x, y, n)   swipe(x1, y1, x2, y2, ms)   hold(x1, y1, x2, y2, ms)
//   path(points, ms, maxStepPx, { fling })
// Coordinates are screen pixels. Changing a move here changes it in all tools at their next start (see README).
import { signature, changedShare, sheet, colourAt, findColour } from './shot.js';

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
export async function dragBatch(P, pts, { ms, fling = false, times = 1, stepPx = 40, w, h }) {
  let ref = null, at = pts[0], followed = 0;
  if (times > 1) { try { ref = colourAt(await P.grab(), pts[0][0], pts[0][1]); } catch {} }
  for (let i = 0; i < times; i++) {
    let path = pts;
    if (i) {
      await sleep(fling ? 800 : 400); // the object lands before the next repeat
      if (ref) {
        try {
          const p = findColour(await P.grab(), ref, { near: at });
          if (p) {
            const dx = p.x - pts[0][0], dy = p.y - pts[0][1];
            path = pts.map(([x, y]) => [Math.min(w - 1, Math.max(0, x + dx)), Math.min(h - 1, Math.max(0, y + dy))]);
            at = [p.x, p.y];
            followed++;
          }
        } catch {}
      }
    }
    await P.path(path, ms, fling ? Infinity : stepPx, { fling });
  }
  return {
    followed,
    said: times > 1 ? `Batch of ${times}: ${followed} of the ${times - 1} after the first were aimed at where the object was found again (by its colour); the rest from your first spot.` : null,
  };
}

// Parse the drag arguments shared by all tools: points (fractions), an optional ms, "fling", "times=N", "tip tx ty".
// Returns { pts (pixels), ms, fling, times, stroke } or { error }.
export function parseDrag(rest, { w, h }) {
  const num = (v, lo, hi) => { const n = Number(v); if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`bad number ${v}, use ${lo} to ${hi}`); return n; };
  const clamp01 = q => Math.max(0, Math.min(1, q));
  const fling = rest.some(a => /^fling$/i.test(a));
  const timesArg = rest.find(a => /^times=\d+$/i.test(a));
  const times = timesArg ? Math.min(8, Math.max(1, Number(timesArg.slice(6)))) : 1;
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
