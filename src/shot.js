// Screenshot helpers with no extra packages (Node's zlib only):
//  - readPng: decode the phone's screencap PNG (8 bit RGB or RGBA, not interlaced)
//  - smallJpeg: shrink to a long edge of about 1280 px and encode as a quality 72 JPEG (about 80 KB instead of 1 MB)
//  - signature / changedShare: a coarse grey sample, to tell when the screen has stopped changing
import zlib from 'node:zlib';

export function readPng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let pos = 8, w = 0, h = 0, type = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), kind = buf.toString('ascii', pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (kind === 'IHDR') {
      w = body.readUInt32BE(0); h = body.readUInt32BE(4); type = body[9];
      if (body[8] !== 8 || ![2, 6].includes(type) || body[12] !== 0) throw new Error('unsupported PNG');
    } else if (kind === 'IDAT') idat.push(body);
    else if (kind === 'IEND') break;
    pos += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bpp = type === 6 ? 4 : 3, stride = w * bpp;
  const px = Buffer.alloc(w * h * 4);
  let prev = Buffer.alloc(stride), cur = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let p;
      if (f === 0) p = 0;
      else if (f === 1) p = a;
      else if (f === 2) p = b;
      else if (f === 3) p = (a + b) >> 1;
      else { const q = a + b - c, qa = Math.abs(q - a), qb = Math.abs(q - b), qc = Math.abs(q - c); p = qa <= qb && qa <= qc ? a : qb <= qc ? b : c; }
      cur[i] = (line[i] + p) & 255;
    }
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4, s = x * bpp;
      px[o] = cur[s]; px[o + 1] = cur[s + 1]; px[o + 2] = cur[s + 2]; px[o + 3] = 255;
    }
    [prev, cur] = [cur, prev];
  }
  return { w, h, data: px };
}

// Box downscale by a whole number so the long edge is at most maxEdge.
function shrink(img, maxEdge) {
  const f = Math.max(1, Math.ceil(Math.max(img.w, img.h) / maxEdge));
  if (f === 1) return img;
  const w = Math.floor(img.w / f), h = Math.floor(img.h / f), out = Buffer.alloc(w * h * 4), n = f * f;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0;
    for (let dy = 0; dy < f; dy++) {
      let i = ((y * f + dy) * img.w + x * f) * 4;
      for (let dx = 0; dx < f; dx++, i += 4) { r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2]; }
    }
    const j = (y * w + x) * 4;
    out[j] = r / n; out[j + 1] = g / n; out[j + 2] = b / n; out[j + 3] = 255;
  }
  return { w, h, data: out };
}

// ---- Baseline JPEG encoder (4:4:4, standard tables)
const ZZ = (() => { // zigzag position -> natural index
  const z = [];
  for (let s = 0; s < 15; s++) for (let i = 0; i <= s; i++) {
    const r = s % 2 ? i : s - i, c = s - r;
    if (r < 8 && c < 8) z.push(r * 8 + c);
  }
  return z;
})();
const LUM = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const CHR = Array.from({ length: 64 }, (_, i) => {
  const r = i >> 3, c = i & 7, top = [[17, 18, 24, 47], [18, 21, 26, 66], [24, 26, 56, 99], [47, 66, 99, 99]];
  return r < 4 && c < 4 ? top[r][c] : 99;
});
const scaleQ = (t, q) => { const s = q < 50 ? 5000 / q : 200 - 2 * q; return t.map(v => Math.min(255, Math.max(1, Math.floor((v * s + 50) / 100)))); };
const DC_BITS = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0], DC_VALS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const AC_BITS = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 125];
const AC_VALS = (() => { // the usual order for the short codes, then every other run/size symbol
  const head = [0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08,
    0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a];
  const rest = [];
  for (let r = 0; r < 16; r++) for (let s = 1; s <= 10; s++) { const v = (r << 4) | s; if (!head.includes(v)) rest.push(v); }
  return [...head, ...rest];
})();
function huffCodes(bits, vals) {
  const map = new Map();
  let code = 0, k = 0;
  for (let len = 1; len <= 16; len++) { for (let i = 0; i < bits[len - 1]; i++) map.set(vals[k++], [code++, len]); code <<= 1; }
  return map;
}
const DC = huffCodes(DC_BITS, DC_VALS), AC = huffCodes(AC_BITS, AC_VALS);
const COS = Array.from({ length: 64 }, (_, i) => { const u = i >> 3, x = i & 7; return (u ? 0.5 : 0.5 / Math.SQRT2) * Math.cos((2 * x + 1) * u * Math.PI / 16); });

function encodeJpeg({ w, h, data }, quality) {
  const qt = [scaleQ(LUM, quality), scaleQ(CHR, quality)];
  const bytes = [];
  let acc = 0, nbits = 0;
  const put = (code, len) => {
    acc = (acc << len) | code; nbits += len;
    while (nbits >= 8) { const b = (acc >> (nbits - 8)) & 255; bytes.push(b); if (b === 255) bytes.push(0); nbits -= 8; }
    acc &= (1 << nbits) - 1;
  };
  const cat = v => { let a = Math.abs(v), n = 0; while (a) { n++; a >>= 1; } return n; };
  const bitsOf = (v, n) => (v < 0 ? v + (1 << n) - 1 : v);
  const blk = new Float64Array(64), tmp = new Float64Array(64), pred = [0, 0, 0];
  const comp = [
    (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b - 128,
    (r, g, b) => -0.168736 * r - 0.331264 * g + 0.5 * b,
    (r, g, b) => 0.5 * r - 0.418688 * g - 0.081312 * b,
  ];
  for (let by = 0; by < h; by += 8) for (let bx = 0; bx < w; bx += 8) for (let c = 0; c < 3; c++) {
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const i = (Math.min(by + y, h - 1) * w + Math.min(bx + x, w - 1)) * 4;
      blk[y * 8 + x] = comp[c](data[i], data[i + 1], data[i + 2]);
    }
    for (let y = 0; y < 8; y++) for (let u = 0; u < 8; u++) { let s = 0; for (let x = 0; x < 8; x++) s += COS[u * 8 + x] * blk[y * 8 + x]; tmp[y * 8 + u] = s; }
    for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) { let s = 0; for (let y = 0; y < 8; y++) s += COS[v * 8 + y] * tmp[y * 8 + u]; blk[v * 8 + u] = s; }
    const q = qt[c ? 1 : 0];
    const zz = ZZ.map(n => Math.round(blk[n] / q[n]));
    const diff = zz[0] - pred[c]; pred[c] = zz[0];
    const dn = cat(diff), dc = DC.get(dn);
    put(dc[0], dc[1]); if (dn) put(bitsOf(diff, dn), dn);
    let run = 0;
    for (let k = 1; k < 64; k++) {
      if (!zz[k]) { run++; continue; }
      while (run > 15) { const z = AC.get(0xf0); put(z[0], z[1]); run -= 16; }
      const n = cat(zz[k]), code = AC.get((run << 4) | n);
      put(code[0], code[1]); put(bitsOf(zz[k], n), n); run = 0;
    }
    if (run) { const e = AC.get(0); put(e[0], e[1]); }
  }
  if (nbits) put((1 << (8 - nbits)) - 1, 8 - nbits);
  const seg = (marker, body) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
  const head = [0xff, 0xd8,
    ...seg(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    ...seg(0xdb, [0, ...ZZ.map(n => qt[0][n]), 1, ...ZZ.map(n => qt[1][n])]),
    ...seg(0xc0, [8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1]),
    ...seg(0xc4, [0x00, ...DC_BITS, ...DC_VALS, 0x10, ...AC_BITS, ...AC_VALS]),
    ...seg(0xda, [3, 1, 0, 2, 0, 3, 0, 0, 63, 0])];
  return Buffer.concat([Buffer.from(head), Buffer.from(bytes), Buffer.from([0xff, 0xd9])]);
}

// ---- Baseline JPEG decoder (for re-reading saved frames through an accessibility filter)
export function readJpeg(buf) {
  const qt = [], dc = [], ac = [], comps = [];
  let w = 0, h = 0, restart = 0, pos = 2, progressive = false;
  const u16 = p => (buf[p] << 8) | buf[p + 1];
  const huff = (bits, vals) => { // per length: first code, last code, index of its first value
    const t = { min: [], max: [], ptr: [], vals };
    let code = 0, k = 0;
    for (let len = 1; len <= 16; len++) {
      t.ptr[len] = k; t.min[len] = code; code += bits[len - 1]; k += bits[len - 1];
      t.max[len] = bits[len - 1] ? code - 1 : -1; code <<= 1;
    }
    return t;
  };
  while (pos < buf.length) {
    if (buf[pos] !== 0xff) { pos++; continue; }
    const m = buf[pos + 1];
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) { pos += m === 0xff ? 1 : 2; continue; }
    if (m === 0xd9) break;
    const len = u16(pos + 2), seg = pos + 4, end = pos + 2 + len;
    if (m === 0xdb) {
      for (let p = seg; p < end;) {
        const pq = buf[p] >> 4, tq = buf[p] & 15; p++;
        const t = new Array(64);
        for (let k = 0; k < 64; k++) { t[ZZ[k]] = pq ? u16(p) : buf[p]; p += pq ? 2 : 1; }
        qt[tq] = t;
      }
    } else if (m === 0xc0 || m === 0xc1 || m === 0xc2) {
      progressive = m === 0xc2;
      h = u16(seg + 1); w = u16(seg + 3);
      for (let i = 0, n = buf[seg + 5]; i < n; i++) {
        const b = seg + 6 + i * 3;
        comps.push({ id: buf[b], h: buf[b + 1] >> 4, v: buf[b + 1] & 15, tq: buf[b + 2] });
      }
    } else if (m === 0xc4) {
      for (let p = seg; p < end;) {
        const tc = buf[p] >> 4, th = buf[p] & 15, bits = [...buf.subarray(p + 1, p + 17)];
        const n = bits.reduce((a, b) => a + b, 0);
        (tc ? ac : dc)[th] = huff(bits, [...buf.subarray(p + 17, p + 17 + n)]);
        p += 17 + n;
      }
    } else if (m === 0xdd) restart = u16(seg);
    else if (m === 0xda) {
      if (progressive) throw new Error('progressive JPEG not supported');
      const ns = buf[seg];
      if (ns !== comps.length) throw new Error('multi-scan JPEG not supported');
      for (let i = 0; i < ns; i++) { const c = comps.find(x => x.id === buf[seg + 1 + i * 2]); c.td = buf[seg + 2 + i * 2] >> 4; c.ta = buf[seg + 2 + i * 2] & 15; }
      pos = decodeScan(buf, end, { w, h, comps, qt, dc, ac, restart });
      continue;
    }
    pos = end;
  }
  if (!comps.length || !comps[0].plane) throw new Error('no image data');
  const hmax = Math.max(...comps.map(c => c.h)), vmax = Math.max(...comps.map(c => c.v));
  const data = Buffer.alloc(w * h * 4);
  const at = (c, x, y) => c.plane[Math.floor(y * c.v / vmax) * c.pw + Math.floor(x * c.h / hmax)];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4;
    if (comps.length >= 3) {
      const Y = at(comps[0], x, y), cb = at(comps[1], x, y) - 128, cr = at(comps[2], x, y) - 128;
      data[o] = clamp(Y + 1.402 * cr); data[o + 1] = clamp(Y - 0.344136 * cb - 0.714136 * cr); data[o + 2] = clamp(Y + 1.772 * cb);
    } else { const Y = at(comps[0], x, y); data[o] = data[o + 1] = data[o + 2] = Y; }
    data[o + 3] = 255;
  }
  return { w, h, data };
}
const clamp = v => v < 0 ? 0 : v > 255 ? 255 : Math.round(v);

function decodeScan(buf, start, { w, h, comps, qt, dc, ac, restart }) {
  let pos = start, bitBuf = 0, bitCnt = 0, hitMarker = false;
  const bit = () => {
    if (!bitCnt) {
      if (hitMarker || pos >= buf.length) return 0;
      let b = buf[pos];
      if (b === 0xff) {
        const nx = buf[pos + 1];
        if (nx === 0) pos += 2;
        else { hitMarker = true; return 0; }
      } else pos++;
      bitBuf = b; bitCnt = 8;
    }
    bitCnt--;
    return (bitBuf >> bitCnt) & 1;
  };
  const receive = n => { let v = 0; for (let i = 0; i < n; i++) v = (v << 1) | bit(); return v; };
  const extend = (v, n) => (n && v < 1 << (n - 1) ? v - (1 << n) + 1 : v);
  const decode = t => {
    let code = 0;
    for (let len = 1; len <= 16; len++) {
      code = (code << 1) | bit();
      if (t.max[len] >= code && code >= t.min[len]) return t.vals[t.ptr[len] + code - t.min[len]];
    }
    return 0;
  };
  const hmax = Math.max(...comps.map(c => c.h)), vmax = Math.max(...comps.map(c => c.v));
  const mcux = Math.ceil(w / (8 * hmax)), mcuy = Math.ceil(h / (8 * vmax));
  for (const c of comps) { c.pw = mcux * c.h * 8; c.plane = new Uint8ClampedArray(c.pw * mcuy * c.v * 8); c.pred = 0; }
  const coef = new Float64Array(64), tmp = new Float64Array(64);
  const block = (c, bx, by) => {
    coef.fill(0);
    const q = qt[c.tq];
    const s = decode(dc[c.td]);
    c.pred += extend(receive(s), s);
    coef[0] = c.pred * q[0];
    for (let k = 1; k < 64;) {
      const rs = decode(ac[c.ta]), r = rs >> 4, n = rs & 15;
      if (!n) { if (r === 15) { k += 16; continue; } break; }
      k += r;
      if (k > 63) break;
      coef[ZZ[k]] = extend(receive(n), n) * q[ZZ[k]];
      k++;
    }
    for (let v = 0; v < 8; v++) for (let x = 0; x < 8; x++) { let t = 0; for (let u = 0; u < 8; u++) t += COS[u * 8 + x] * coef[v * 8 + u]; tmp[v * 8 + x] = t; }
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      let t = 0; for (let v = 0; v < 8; v++) t += COS[v * 8 + y] * tmp[v * 8 + x];
      c.plane[(by * 8 + y) * c.pw + bx * 8 + x] = t + 128;
    }
  };
  let n = 0;
  for (let my = 0; my < mcuy; my++) for (let mx = 0; mx < mcux; mx++) {
    if (restart && n && n % restart === 0) { // byte-align, skip the RSTn marker, reset predictions
      bitCnt = 0; hitMarker = false;
      while (pos < buf.length && !(buf[pos] === 0xff && buf[pos + 1] >= 0xd0 && buf[pos + 1] <= 0xd7)) pos++;
      pos += 2;
      for (const c of comps) c.pred = 0;
    }
    for (const c of comps) for (let v = 0; v < c.v; v++) for (let u = 0; u < c.h; u++) block(c, mx * c.h + u, my * c.v + v);
    n++;
  }
  while (pos < buf.length && !(buf[pos] === 0xff && buf[pos + 1] !== 0 && !(buf[pos + 1] >= 0xd0 && buf[pos + 1] <= 0xd7))) pos++;
  return pos;
}

export const readImage = buf => (buf[0] === 0x89 ? readPng(buf) : readJpeg(buf));

// ---- Accessibility views: how the screen looks to a player with that vision
const toLin = Array.from({ length: 256 }, (_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const fromLin = v => { v = v <= 0 ? 0 : v >= 1 ? 1 : v; return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)); };
// Machado, Oliveira and Fernandes (2009), full deuteranopia: the most common red-green colour blindness.
const DEUTAN = [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.011820, 0.042940, 0.968881];
function mapLinear(img, fn) {
  const out = Buffer.from(img.data);
  for (let i = 0; i < out.length; i += 4) {
    const [r, g, b] = fn(toLin[out[i]], toLin[out[i + 1]], toLin[out[i + 2]]);
    out[i] = fromLin(r); out[i + 1] = fromLin(g); out[i + 2] = fromLin(b);
  }
  return { ...img, data: out };
}
function boxBlur(img, r) {
  const { w, h } = img;
  let src = Buffer.from(img.data);
  for (const horizontal of [true, false]) {
    const dst = Buffer.alloc(src.length);
    const [outer, inner] = horizontal ? [h, w] : [w, h];
    for (let a = 0; a < outer; a++) {
      const idx = b => (horizontal ? a * w + b : b * w + a) * 4;
      for (let ch = 0; ch < 3; ch++) {
        let sum = 0;
        for (let b = -r; b <= r; b++) sum += src[idx(Math.min(inner - 1, Math.max(0, b))) + ch];
        for (let b = 0; b < inner; b++) {
          dst[idx(b) + ch] = sum / (2 * r + 1);
          sum += src[idx(Math.min(inner - 1, b + r + 1)) + ch] - src[idx(Math.max(0, b - r)) + ch];
        }
      }
      for (let b = 0; b < inner; b++) dst[idx(b) + 3] = 255;
    }
    src = dst;
  }
  return { ...img, data: src };
}
export const VIEWS = {
  colorblind_rg: img => mapLinear(img, (r, g, b) => [DEUTAN[0] * r + DEUTAN[1] * g + DEUTAN[2] * b, DEUTAN[3] * r + DEUTAN[4] * g + DEUTAN[5] * b, DEUTAN[6] * r + DEUTAN[7] * g + DEUTAN[8] * b]),
  greyscale: img => mapLinear(img, (r, g, b) => { const y = 0.2126 * r + 0.7152 * g + 0.0722 * b; return [y, y, y]; }),
  // Moderate low vision: blurred (about 20/200 acuity at arm's length on a phone) and lower contrast.
  lowvision: img => {
    const r = Math.max(2, Math.round(img.w / 180));
    const blurred = boxBlur(boxBlur(img, r), r);
    const d = blurred.data;
    for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) d[i + c] = 128 + (d[i + c] - 128) * 0.6;
    return blurred;
  },
};

// A faint grid on Claude's copy of the screen: a line every 0.1, numbered 1 to 9 on the top and left edges.
// Without it Claude misjudged heights on tall phone screens by 0.05 to 0.1 (worst near the bottom, where trays are).
// Only Claude's copy gets it; the phone and the reports are untouched.
const DIGITS = {
  0: ['111', '101', '101', '101', '111'],
  1: ['010', '110', '010', '010', '111'], 2: ['111', '001', '111', '100', '111'], 3: ['111', '001', '111', '001', '111'],
  4: ['101', '101', '111', '001', '001'], 5: ['111', '100', '111', '001', '111'], 6: ['111', '100', '111', '101', '111'],
  7: ['111', '001', '010', '010', '010'], 8: ['111', '101', '111', '101', '111'], 9: ['111', '101', '111', '001', '111'],
};
export function withGrid(img) {
  const { w, h } = img, buf = Buffer.from(img.data);
  const blend = (x, y, rgb, a) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const j = (y * w + x) * 4;
    for (let c = 0; c < 3; c++) buf[j + c] = Math.round(buf[j + c] * (1 - a) + rgb[c] * a);
  };
  const S = 3;
  for (let k = 1; k <= 9; k++) {
    const a = k === 5 ? 0.55 : 0.35, gy = Math.round(h * k / 10), gx = Math.round(w * k / 10);
    for (let x = 0; x < w; x++) blend(x, gy, [255, 0, 200], a);
    for (let y = 0; y < h; y++) blend(gx, y, [255, 0, 200], a);
    for (const [ox, oy] of [[2, gy + 2], [gx + 2, 2]]) {
      for (let y = -1; y < 5 * S + 1; y++) for (let x = -1; x < 3 * S + 1; x++) blend(ox + x, oy + y, [0, 0, 0], 0.6);
      DIGITS[k].forEach((row, ry) => [...row].forEach((on, rx) => {
        if (on === '1') for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) blend(ox + rx * S + x, oy + ry * S + y, [255, 255, 255], 1);
      }));
    }
  }
  return { ...img, data: buf };
}

// A screen from the phone (PNG buffer or { w, h, data }) -> { jpg, view, seen, w, h }:
//   jpg: the real screen (reports), view: through an accessibility view (when one is given),
//   seen: what Claude sees (the view if any, plus the grid when grid is on), w and h: the full-size screen (taps use it).
export function smallJpeg(src, { maxEdge = 1280, quality = 72, view = null, grid = false } = {}) {
  const img = Buffer.isBuffer(src) ? readPng(src) : src, small = shrink(img, maxEdge);
  const viewed = view && VIEWS[view] ? VIEWS[view](small) : null;
  const jpg = encodeJpeg(small, quality), viewJpg = viewed ? encodeJpeg(viewed, quality) : null;
  const seen = grid ? encodeJpeg(withGrid(viewed || small), quality) : viewJpg || jpg;
  return { jpg, view: viewJpg, seen, w: img.w, h: img.h, small };
}

// Where a scrub or drag really changed the screen, compared with the screenshot before it.
// area: [x1, y1, x2, y2] in fractions, where the stroke went (without the pick-up point). Only changes within 0.12 of
// it count, so a tip drawn 0.04 to 0.1 away from the finger is found but the game's idle animation elsewhere is not.
// The top bar (y < 0.09) and a bottom banner (y > 0.9) are left out. The box is the middle 80% of the changed points.
// Both screenshots are the saved JPEGs, so compression noise is the same on both sides.
export function changedBox(prevBuf, curBuf, area) {
  let prev, cur;
  try { prev = readImage(prevBuf); cur = readImage(curBuf); } catch { return null; }
  if (prev.w !== cur.w || prev.h !== cur.h) return null;
  const { w, h } = cur, xs = [], ys = [];
  let total = 0;
  const M = 0.12, [ax1, ay1, ax2, ay2] = area;
  const top = Math.max(0.09, ay1 - M), bottom = Math.min(0.9, ay2 + M), left = Math.max(0, ax1 - M), right = Math.min(1, ax2 + M);
  for (let y = Math.floor(h * top); y < h * bottom; y += 4) for (let x = Math.floor(w * left); x < w * right; x += 4) {
    const i = (y * w + x) * 4;
    total++;
    const dl = (Math.abs(cur.data[i] - prev.data[i]) + Math.abs(cur.data[i + 1] - prev.data[i + 1]) + Math.abs(cur.data[i + 2] - prev.data[i + 2])) / 3;
    if (dl >= 40) { xs.push(x); ys.push(y); }
  }
  const n = xs.length, f = v => Math.round(v * 100) / 100;
  if (n < 3) return 'nothing changed: this move had no effect, try another action or another spot';
  if (n / total > 0.5) return 'most of the screen changed (a new step, screen or animation)';
  const q = (arr, p) => { const s = [...arr].sort((u, v) => u - v); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
  return `x ${f(q(xs, 0.1) / w)} to ${f(q(xs, 0.9) / w)}, y ${f(q(ys, 0.1) / h)} to ${f(q(ys, 0.9) / h)}, centre ${f(q(xs, 0.5) / w)} ${f(q(ys, 0.5) / h)}`;
}
// A saved frame (PNG or JPEG) seen through an accessibility view, as a JPEG.
export function viewOf(fileBuf, view, { maxEdge = 1280, quality = 72 } = {}) {
  return encodeJpeg(VIEWS[view](shrink(readImage(fileBuf), maxEdge)), quality);
}

// Grey value of every 20th pixel (PNG buffer or { w, h, data }).
export function signature(src) {
  const { w, h, data } = Buffer.isBuffer(src) ? readPng(src) : src, out = [];
  for (let y = 0; y < h; y += 20) for (let x = 0; x < w; x += 20) { const i = (y * w + x) * 4; out.push((data[i] + data[i + 1] + data[i + 2]) / 3); }
  return out;
}
// Share of sample points that changed clearly (more than 12 out of 255).
export function changedShare(a, b) {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 12) n++;
  return n / a.length;
}

// Runner scouting: many frames in ONE picture (a "long screenshot"), left to right, top to bottom, each cropped to
// the part of the screen where the track ahead is (top 0 to bottom 0.72 by default) and numbered with its second.
// One image for a whole run costs Claude far fewer tokens than 20 screenshots, and shows the level as a strip.
export function sheet(frames, labels, { cols = 6, cellW = 210, top = 0, bottom = 0.72, quality = 70 } = {}) {
  const cells = frames.map(f => {
    const img = Buffer.isBuffer(f) ? readPng(f) : f;
    const y0 = Math.floor(img.h * top), y1 = Math.floor(img.h * bottom);
    const crop = { w: img.w, h: y1 - y0, data: img.data.subarray(y0 * img.w * 4, y1 * img.w * 4) };
    const f2 = Math.max(1, Math.ceil(crop.w / cellW));
    return shrink(crop, Math.max(crop.w, crop.h) / f2 + 1);
  });
  const cw = Math.max(...cells.map(c => c.w)), ch = Math.max(...cells.map(c => c.h)), gap = 4;
  const rows = Math.ceil(cells.length / cols), W = cols * cw + (cols - 1) * gap, H = rows * ch + (rows - 1) * gap;
  const data = Buffer.alloc(W * H * 4, 255);
  cells.forEach((c, i) => {
    const ox = (i % cols) * (cw + gap), oy = Math.floor(i / cols) * (ch + gap);
    for (let y = 0; y < c.h; y++) c.data.copy(data, ((oy + y) * W + ox) * 4, y * c.w * 4, (y + 1) * c.w * 4);
    // the label: white digits on a black box in the top left corner of the cell
    const text = String(labels[i] ?? i + 1), S = 3;
    for (let y = 0; y < 5 * S + 4; y++) for (let x = 0; x < text.length * 4 * S + 4; x++) {
      const j = ((oy + y) * W + ox + x) * 4; data[j] = data[j + 1] = data[j + 2] = 0;
    }
    [...text].forEach((d, k) => (DIGITS[d] || []).forEach((row, ry) => [...row].forEach((on, rx) => {
      if (on !== '1') return;
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const j = ((oy + 2 + ry * S + y) * W + ox + 2 + k * 4 * S + rx * S + x) * 4; data[j] = data[j + 1] = data[j + 2] = 255;
      }
    })));
  });
  return encodeJpeg({ w: W, h: H, data }, quality);
}

// Follow a moving object (a ragdoll that gets up and walks away between throws): the colour under the finger at the
// first grab, then where that colour is now. Returns { x, y } in pixels, or null when the colour is not found clearly.
export function colourAt(img, x, y, r = 6) {
  let R = 0, G = 0, B = 0, n = 0;
  for (let yy = Math.max(0, Math.round(y - r)); yy <= Math.min(img.h - 1, Math.round(y + r)); yy++)
    for (let xx = Math.max(0, Math.round(x - r)); xx <= Math.min(img.w - 1, Math.round(x + r)); xx++) {
      const i = (yy * img.w + xx) * 4; R += img.data[i]; G += img.data[i + 1]; B += img.data[i + 2]; n++;
    }
  return [R / n, G / n, B / n];
}
// The main colour of a patch: the most common one, not the average (a bruised yellow body averages to brown, which
// matched an orange sofa in Crazy Roommate).
export function mainColour(img, x, y, r = 14) {
  const buckets = new Map();
  for (let yy = Math.max(0, Math.round(y - r)); yy <= Math.min(img.h - 1, Math.round(y + r)); yy += 2)
    for (let xx = Math.max(0, Math.round(x - r)); xx <= Math.min(img.w - 1, Math.round(x + r)); xx += 2) {
      const i = (yy * img.w + xx) * 4, c = [img.data[i], img.data[i + 1], img.data[i + 2]];
      const k = (c[0] >> 5) * 64 + (c[1] >> 5) * 8 + (c[2] >> 5);
      const b = buckets.get(k) || { n: 0, s: [0, 0, 0] };
      b.n++; b.s[0] += c[0]; b.s[1] += c[1]; b.s[2] += c[2];
      buckets.set(k, b);
    }
  let best = null;
  for (const b of buckets.values()) if (!best || b.n > best.n) best = b;
  return best ? best.s.map(v => v / best.n) : colourAt(img, x, y, r);
}
export function findColour(img, ref, { near = null, tol = 60, top = 0.12, bottom = 0.9 } = {}) {
  const step = Math.max(4, Math.round(img.w / 135)), cell = step * 8, pts = [], cells = new Map();
  for (let y = Math.floor(img.h * top); y < img.h * bottom; y += step)
    for (let x = 0; x < img.w; x += step) {
      const i = (y * img.w + x) * 4;
      if (Math.abs(img.data[i] - ref[0]) + Math.abs(img.data[i + 1] - ref[1]) + Math.abs(img.data[i + 2] - ref[2]) > tol) continue;
      pts.push([x, y]);
      const k = `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
      cells.set(k, (cells.get(k) || 0) + 1);
    }
  if (!pts.length) return null;
  // The densest area (the object), nearest to where it was when two are alike.
  let best = null;
  for (const [k, c] of cells) {
    const [cx, cy] = k.split(',').map(v => (Number(v) + 0.5) * cell);
    const score = c - (near ? Math.hypot(cx - near[0], cy - near[1]) / (img.w * 0.25) * 8 : 0);
    if (!best || score > best.score) best = { cx, cy, score };
  }
  const around = pts.filter(([x, y]) => Math.hypot(x - best.cx, y - best.cy) < cell * 2);
  if (around.length < 12) return null;
  return { x: around.reduce((s, p) => s + p[0], 0) / around.length, y: around.reduce((s, p) => s + p[1], 0) / around.length };
}

// Find a moving object: pixels of its colour that ALSO changed since an earlier screenshot (prev, any size). A sofa of
// nearly the same colour does not move, so it drops out. near: where it was. Returns { x, y } or null.
export function findMoving(img, prev, ref, { near = null, tol = 70, diff = 70, top = 0.12, bottom = 0.9, maxDist = 0.35 } = {}) {
  const step = Math.max(4, Math.round(img.w / 135)), cell = step * 8, pts = [], cells = new Map();
  const sx = prev.w / img.w, sy = prev.h / img.h;
  for (let y = Math.floor(img.h * top); y < img.h * bottom; y += step)
    for (let x = 0; x < img.w; x += step) {
      const i = (y * img.w + x) * 4;
      if (Math.abs(img.data[i] - ref[0]) + Math.abs(img.data[i + 1] - ref[1]) + Math.abs(img.data[i + 2] - ref[2]) > tol) continue;
      const j = (Math.min(prev.h - 1, Math.round(y * sy)) * prev.w + Math.min(prev.w - 1, Math.round(x * sx))) * 4;
      if (Math.abs(img.data[i] - prev.data[j]) + Math.abs(img.data[i + 1] - prev.data[j + 1]) + Math.abs(img.data[i + 2] - prev.data[j + 2]) < diff) continue;
      if (near && Math.hypot(x - near[0], y - near[1]) > img.w * maxDist * 2) continue;
      pts.push([x, y]);
      const k = `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
      cells.set(k, (cells.get(k) || 0) + 1);
    }
  let best = null;
  for (const [k, c] of cells) {
    const [cx, cy] = k.split(',').map(v => (Number(v) + 0.5) * cell);
    const score = c - (near ? Math.hypot(cx - near[0], cy - near[1]) / (img.w * 0.25) * 4 : 0);
    if (!best || score > best.score) best = { cx, cy, score };
  }
  if (!best) return null;
  const around = pts.filter(([x, y]) => Math.hypot(x - best.cx, y - best.cy) < cell * 2);
  if (around.length < 8) return null;
  return { x: around.reduce((t, p) => t + p[0], 0) / around.length, y: around.reduce((t, p) => t + p[1], 0) / around.length };
}

