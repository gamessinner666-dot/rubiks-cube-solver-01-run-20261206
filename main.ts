// Rubik's cube solver: a two-phase (Kociemba) answer for every cube, then an
// optimal IDA* search whose lower bound is the two-phase heuristic taken over
// many cube views (24 rotations of the cube and of its inverse). Everything is
// deterministic: search effort is capped by node counts, never by the clock,
// so two runs on one set write the same bytes.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// ---------------------------------------------------------------- cube model

const FACES = 'URFDLB';
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six quarter turns: cp/co/ep/eo exactly as make.fun's shared cubie model.
const BASE = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

/** a then b. */
function compose(a, b) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = a.cp[b.cp[i]]; co[i] = (a.co[b.cp[i]] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = a.ep[b.ep[i]]; eo[i] = (a.eo[b.ep[i]] + b.eo[i]) % 2; }
  return { cp, co, ep, eo };
}

// The 18 moves: face * 3 + power, power 0 a quarter turn, 1 a half, 2 a counter-quarter.
const MOVES = [];
for (let f = 0; f < 6; f++) {
  let m = { cp: [...BASE[f].cp], co: [...BASE[f].co], ep: [...BASE[f].ep], eo: [...BASE[f].eo] };
  for (let p = 0; p < 3; p++) { MOVES.push(m); m = compose(m, BASE[f]); }
}

function cloneCube(c) { return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() }; }

function applyMove(c, m) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = c.cp[m.cp[i]]; co[i] = (c.co[m.cp[i]] + m.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = c.ep[m.ep[i]]; eo[i] = (c.eo[m.ep[i]] + m.eo[i]) % 2; }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
  return c;
}

function applySeq(c, seq) { const d = cloneCube(c); for (const m of seq) applyMove(d, MOVES[m]); return d; }

function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

function fromFacelets(s) {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = { cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12) };
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ----------------------------------------------------------- coordinates

const POW3 = [1, 3, 9, 27, 81, 243, 729];
function twistOf(co) { let r = 0; for (let i = 0; i < 7; i++) r += co[i] * POW3[i]; return r; }
function flipOf(eo) { let r = 0; for (let i = 0; i < 11; i++) r |= eo[i] << i; return r; }
const BINOM = [];
for (let n = 0; n <= 12; n++) {
  BINOM[n] = [];
  for (let k = 0; k <= 4; k++) BINOM[n][k] = k === 0 ? 1 : n === 0 ? 0 : (BINOM[n - 1][k - 1] || 0) + (BINOM[n - 1][k] || 0);
}

function sliceOf(ep) {
  let idx = 494, k = 0;
  for (let p = 0; p < 12; p++) if (ep[p] >= 8) { idx -= BINOM[p][k + 1]; k++; }
  return idx;
}
const SLICE_POS = new Int8Array(495 * 4);
for (let i = 0; i < 495; i++) {
  let rem = 494 - i, lo = 11;
  for (let k = 3; k >= 0; k--) {
    let p = lo;
    while (BINOM[p][k + 1] > rem) p--;
    SLICE_POS[i * 4 + k] = p;
    rem -= BINOM[p][k + 1];
    lo = p - 1;
  }
}

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function permEncode(perm) {
  const n = perm.length;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (perm[j] < perm[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
function permDecode(idx, n) {
  const perm = new Array(n);
  const av = [];
  for (let i = 0; i < n; i++) av.push(i);
  for (let i = 0; i < n; i++) { const f = FACT[n - 1 - i]; const k = (idx / f) | 0; idx -= k * f; perm[i] = av[k]; av.splice(k, 1); }
  return perm;
}

// ----------------------------------------------------------- move tables

const twistMove = new Int16Array(2187 * 18);
const flipMove = new Int16Array(2048 * 18);
const sliceMove = new Int16Array(495 * 18);
{
  const co = new Array(8), eo = new Array(12), mask = new Array(12);
  for (let t = 0; t < 2187; t++) {
    let sum = 0;
    for (let i = 0; i < 7; i++) { co[i] = ((t / POW3[i]) | 0) % 3; sum += co[i]; }
    co[7] = (3 - (sum % 3)) % 3;
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      let out = 0;
      for (let i = 6; i >= 0; i--) out = out * 3 + ((co[mv.cp[i]] + mv.co[i]) % 3);
      twistMove[t * 18 + m] = out;
    }
  }
  for (let f = 0; f < 2048; f++) {
    let par = 0;
    for (let i = 0; i < 11; i++) { eo[i] = (f >> i) & 1; par ^= eo[i]; }
    eo[11] = par;
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      let out = 0;
      for (let i = 10; i >= 0; i--) out = out * 2 + ((eo[mv.ep[i]] + mv.eo[i]) & 1);
      flipMove[f * 18 + m] = out;
    }
  }
  for (let s = 0; s < 495; s++) {
    for (let i = 0; i < 12; i++) mask[i] = 0;
    for (let k = 0; k < 4; k++) mask[SLICE_POS[s * 4 + k]] = 1;
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      let idx = 494, k = 0;
      for (let p = 0; p < 12; p++) if (mask[mv.ep[p]]) { idx -= BINOM[p][k + 1]; k++; }
      sliceMove[s * 18 + m] = idx;
    }
  }
}

// Phase-2 coordinates: corner permutation, UD-edge permutation, slice-edge permutation.
// Phase-2 moves: U, U2, U', D, D2, D', R2, F2, L2, B2.
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];
const P2_FACE = P2_MOVES.map((m) => (m / 3) | 0);
const cpMove = new Int32Array(40320 * 10);
const epMove = new Int32Array(40320 * 10);
const spMove = new Int8Array(24 * 10);
{
  const perm = new Array(8);
  for (let s = 0; s < 40320; s++) {
    const p = permDecode(s, 8);
    for (let j = 0; j < 10; j++) {
      const mv = MOVES[P2_MOVES[j]];
      for (let i = 0; i < 8; i++) perm[i] = p[mv.cp[i]];
      cpMove[s * 10 + j] = permEncode(perm);
      for (let i = 0; i < 8; i++) perm[i] = p[mv.ep[i]];
      epMove[s * 10 + j] = permEncode(perm);
    }
  }
  for (let s = 0; s < 24; s++) {
    const p = permDecode(s, 4);
    const q = new Array(4);
    for (let j = 0; j < 10; j++) {
      const mv = MOVES[P2_MOVES[j]];
      for (let i = 0; i < 4; i++) q[i] = p[mv.ep[8 + i] - 8];
      spMove[s * 10 + j] = permEncode(q);
    }
  }
}

// ----------------------------------------------------------- pruning tables

const pruneTS = new Uint8Array(2187 * 495);
const pruneFS = new Uint8Array(2048 * 495);
const pruneCP = new Uint8Array(40320 * 24);
const pruneEP = new Uint8Array(40320 * 24);

function bfs(prune, n, count, next) {
  prune.fill(255);
  prune[0] = 0;
  const queue = new Int32Array(n);
  let head = 0, tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const d = prune[s] + 1;
    for (let m = 0; m < count; m++) {
      const t = next(s, m);
      if (prune[t] === 255) { prune[t] = d; queue[tail++] = t; }
    }
  }
}
bfs(pruneTS, 2187 * 495, 18, (s, m) => twistMove[((s / 495) | 0) * 18 + m] * 495 + sliceMove[(s % 495) * 18 + m]);
bfs(pruneFS, 2048 * 495, 18, (s, m) => flipMove[((s / 495) | 0) * 18 + m] * 495 + sliceMove[(s % 495) * 18 + m]);
bfs(pruneCP, 40320 * 24, 10, (s, j) => cpMove[((s / 24) | 0) * 10 + j] * 24 + spMove[(s % 24) * 10 + j]);
bfs(pruneEP, 40320 * 24, 10, (s, j) => epMove[((s / 24) | 0) * 10 + j] * 24 + spMove[(s % 24) * 10 + j]);

// ----------------------------------------------------------- views

function cubeKey(c) { return c.cp.join(',') + '|' + c.co.join(',') + '|' + c.ep.join(',') + '|' + c.eo.join(','); }

function inverseCube(c) {
  const inv = { cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12) };
  for (let i = 0; i < 8; i++) { inv.cp[c.cp[i]] = i; inv.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { inv.ep[c.ep[i]] = i; inv.eo[c.ep[i]] = c.eo[i]; }
  return inv;
}

// The 24 whole-cube rotations as cubie permutations (x = R L', y = U D', z = F B').
const ROTATIONS = [];
{
  const gens = [compose(MOVES[3], MOVES[14]), compose(MOVES[0], MOVES[11]), compose(MOVES[6], MOVES[17])];
  const seen = new Map();
  const start = cloneCube({ cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] });
  const queue = [start];
  seen.set(cubeKey(start), true);
  while (queue.length) {
    const c = queue.shift();
    ROTATIONS.push(c);
    for (const g of gens) {
      const n = applyMove(cloneCube(c), g);
      const k = cubeKey(n);
      if (!seen.has(k)) { seen.set(k, true); queue.push(n); }
    }
  }
}

function moveIndexOf(c) {
  const k = cubeKey(c);
  for (let m = 0; m < 18; m++) if (cubeKey(MOVES[m]) === k) return m;
  return -1;
}

// A view is a rotation of the cube or of its inverse; moveMap maps each move
// into the view's frame.
const VIEWS = [];
for (const inv of [false, true]) {
  for (const r of ROTATIONS) {
    const moveMap = new Int8Array(18);
    for (let m = 0; m < 18; m++) {
      const mm = inv ? (m - (m % 3) + (2 - (m % 3))) : m;
      // conjugate by the rotation: r . mm . r^-1
      const rInv = inverseCube(r);
      moveMap[m] = moveIndexOf(compose(compose(r, MOVES[mm]), rInv));
    }
    VIEWS.push({ rot: r, inv, moveMap });
  }
}

// ----------------------------------------------------------- search state

let nodes = 0;
let nodeLimit = 0;
let budgetHit = false;
let bestLen = 0;
let bestSeq = null;

const p1Path = new Int8Array(32);
const p2Path = new Int8Array(32);
const orderM = new Int8Array(24 * 18);
const orderH = new Uint8Array(24 * 18);
const orderT = new Int16Array(24 * 18);
const orderF = new Int16Array(24 * 18);
const orderS = new Int16Array(24 * 18);

function h1At(tw, fl, sl) {
  const a = pruneTS[tw * 495 + sl], b = pruneFS[fl * 495 + sl];
  return a > b ? a : b;
}

// ----------------------------------------------------------- two-phase

function p1First(tw, fl, sl, h, cap) {
  const path = [];
  let local = 0;
  let stop = false;
  const dfs = (tw2, fl2, sl2, togo, last) => {
    if (togo === 0) return tw2 === 0 && fl2 === 0 && sl2 === 0;
    local++;
    if (local > cap) { stop = true; return false; }
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (face === last || face === last - 3) continue;
      const nt = twistMove[tw2 * 18 + m], nf = flipMove[fl2 * 18 + m], ns = sliceMove[sl2 * 18 + m];
      if (h1At(nt, nf, ns) > togo - 1) continue;
      path.push(m);
      if (dfs(nt, nf, ns, togo - 1, face)) return true;
      path.pop();
      if (stop) return false;
    }
    return false;
  };
  for (let d = h; d <= 14; d++) { if (dfs(tw, fl, sl, d, -1)) return path; if (stop) return null; }
  return null;
}

function p2search(cp, ep, sp, maxLen, cap) {
  // IDA* inside G1; returns the shortest move list <= maxLen, or null.
  const bound = Math.max(pruneCP[cp * 24 + sp], pruneEP[ep * 24 + sp]);
  let local = 0;
  let stop = false;
  const dfs = (cp2, ep2, sp2, togo, last, depth) => {
    if (togo === 0) return cp2 === 0 && ep2 === 0 && sp2 === 0;
    local++;
    if (local > cap) { stop = true; return false; }
    for (let j = 0; j < 10; j++) {
      const face = P2_FACE[j];
      if (face === last || face === last - 3) continue;
      const ncp = cpMove[cp2 * 10 + j], nsp = spMove[sp2 * 10 + j];
      if (pruneCP[ncp * 24 + nsp] > togo - 1) continue;
      const nep = epMove[ep2 * 10 + j];
      if (pruneEP[nep * 24 + nsp] > togo - 1) continue;
      p2Path[depth] = j;
      if (dfs(ncp, nep, nsp, togo - 1, face, depth + 1)) return true;
      if (stop) return false;
    }
    return false;
  };
  for (let d = bound; d <= maxLen; d++) {
    if (stop) return null;
    if (dfs(cp, ep, sp, d, -1, 0)) {
      const out = [];
      for (let i = 0; i < d; i++) out.push(P2_MOVES[p2Path[i]]);
      return out;
    }
  }
  return null;
}

// ----------------------------------------------------------- optimal search

const NV = VIEWS.length;
const MOVE_MAP = new Int8Array(NV * 18);
for (let v = 0; v < NV; v++) MOVE_MAP.set(VIEWS[v].moveMap, v * 18);
const MAXD = 24;
// [depth][view][twist, flip, slice]
const SST = new Int16Array(MAXD * NV * 3);
// [depth] full cubie state for the identity view: cp(8) co(8) ep(12) eo(12)
const ST = new Uint8Array(MAXD * 40);
const optPath = new Int8Array(MAXD);

function optimalSearch(cube, maxDepth) {
  // IDA* to the first solution depth <= maxDepth. Returns a move list or null.
  for (let v = 0; v < NV; v++) {
    const view = VIEWS[v];
    let c = view.inv ? inverseCube(cube) : cloneCube(cube);
    c = applyMove(c, view.rot);
    SST[v * 3] = twistOf(c.co);
    SST[v * 3 + 1] = flipOf(c.eo);
    SST[v * 3 + 2] = sliceOf(c.ep);
  }
  for (let i = 0; i < 8; i++) { ST[i] = cube.cp[i]; ST[8 + i] = cube.co[i]; }
  for (let i = 0; i < 12; i++) { ST[16 + i] = cube.ep[i]; ST[28 + i] = cube.eo[i]; }
  let rootH = 0;
  for (let v = 0; v < NV; v++) {
    const h = h1At(SST[v * 3], SST[v * 3 + 1], SST[v * 3 + 2]);
    if (h > rootH) rootH = h;
  }

  const solvedAt = (depth) => {
    const o = depth * 40;
    for (let i = 0; i < 8; i++) if (ST[o + i] !== i || ST[o + 8 + i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (ST[o + 16 + i] !== i || ST[o + 28 + i] !== 0) return false;
    return true;
  };

  const dfs = (togo, last, depth) => {
    if (togo === 0) return solvedAt(depth);
    nodes++;
    if (nodes > nodeLimit) { budgetHit = true; return true; }
    const base = depth * NV * 3, nbase = base + NV * 3;
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (face === last || face === last - 3) continue;
      let hmax = 0;
      for (let v = 0; v < NV; v++) {
        const mm = MOVE_MAP[v * 18 + m];
        const i = base + v * 3, j = nbase + v * 3;
        const t = twistMove[SST[i] * 18 + mm];
        const f = flipMove[SST[i + 1] * 18 + mm];
        const s = sliceMove[SST[i + 2] * 18 + mm];
        SST[j] = t; SST[j + 1] = f; SST[j + 2] = s;
        const a = pruneTS[t * 495 + s], b = pruneFS[f * 495 + s];
        if (a > hmax) hmax = a;
        if (b > hmax) hmax = b;
      }
      if (hmax > togo - 1) continue;
      const o = depth * 40, q = o + 40;
      const mv = MOVES[m];
      for (let i = 0; i < 8; i++) { ST[q + i] = ST[o + mv.cp[i]]; ST[q + 8 + i] = (ST[o + 8 + mv.cp[i]] + mv.co[i]) % 3; }
      for (let i = 0; i < 12; i++) { ST[q + 16 + i] = ST[o + 16 + mv.ep[i]]; ST[q + 28 + i] = (ST[o + 28 + mv.ep[i]] + mv.eo[i]) & 1; }
      optPath[depth] = m;
      if (dfs(togo - 1, face, depth + 1)) return true;
      if (budgetHit) return true;
    }
    return false;
  };

  for (let d = rootH; d <= maxDepth; d++) {
    if (dfs(d, -1, 0)) {
      if (budgetHit) return null;
      const out = [];
      for (let i = 0; i < d; i++) out.push(optPath[i]);
      return out;
    }
    if (budgetHit) return null;
  }
  return null;
}

// ----------------------------------------------------------- driver

const NODE_BUDGET = 3000000;

mkdirSync(OUTPUT, { recursive: true });
function invertSeq(seq) {
  const out = [];
  for (let i = seq.length - 1; i >= 0; i--) { const m = seq[i]; out.push(m - (m % 3) + (2 - (m % 3))); }
  return out;
}

/** Solves one cube view with a node budget; returns the best move list found. */
function solveCube(cube, budget) {  const tw0 = twistOf(cube.co), fl0 = flipOf(cube.eo), sl0 = sliceOf(cube.ep);

  // 1. A two-phase answer first, so every cube is answered no matter what.
  nodes = 0;
  budgetHit = false;
  nodeLimit = 1e9;
  let best = null;
  {
    const seq = p1First(tw0, fl0, sl0, h1At(tw0, fl0, sl0), 400000);
    if (seq) {
      const c2 = applySeq(cube, seq);
      const p2 = p2search(permEncode(c2.cp), permEncode(c2.ep.slice(0, 8)), permEncode(c2.ep.slice(8)), 30, 400000);
      if (p2) best = seq.concat(p2);
    }
  }
  if (!best) {
    // Last resort: grow the caps until a full search fits.
    for (let cap = 2000000; !best && cap <= 32000000; cap *= 4) {
      const seq = p1First(tw0, fl0, sl0, h1At(tw0, fl0, sl0), cap) ?? [];
      const c2 = applySeq(cube, seq);
      const p2 = p2search(permEncode(c2.cp), permEncode(c2.ep.slice(0, 8)), permEncode(c2.ep.slice(8)), 30, cap);
      if (p2) best = seq.concat(p2);
    }
    if (!best) return null;
  }

  // 2. Spend the node budget improving the answer: enumerate phase-1 solutions
  //    by depth and solve phase 2 under the current best bound.
  const fallback = best;
  nodes = 0;
  budgetHit = false;
  nodeLimit = budget;
  bestLen = best.length;
  bestSeq = best;
  const visit = (depth) => {
    if (depth >= bestLen) return;
    const p1 = Array.from(p1Path.subarray(0, depth));
    const c2 = applySeq(cube, p1);
    const p2 = p2search(permEncode(c2.cp), permEncode(c2.ep.slice(0, 8)), permEncode(c2.ep.slice(8)), bestLen - depth - 1, 200000);
    if (p2 && depth + p2.length < bestLen) { bestLen = depth + p2.length; bestSeq = p1.concat(p2); }
  };
  const dfs1 = (tw2, fl2, sl2, togo, last, depth) => {
    if (budgetHit) return;
    if (togo === 0) { if (tw2 === 0 && fl2 === 0 && sl2 === 0) visit(depth); return; }
    nodes++;
    if (nodes > nodeLimit) { budgetHit = true; return; }
    const h = h1At(tw2, fl2, sl2);
    if (h > togo) return;
    if (depth + h >= bestLen) return;
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (face === last || face === last - 3) continue;
      const nt = twistMove[tw2 * 18 + m], nf = flipMove[fl2 * 18 + m], ns = sliceMove[sl2 * 18 + m];
      if (h1At(nt, nf, ns) > togo - 1) continue;
      p1Path[depth] = m;
      dfs1(nt, nf, ns, togo - 1, face, depth + 1);
      if (budgetHit) return;
    }
  };
  for (let d = h1At(tw0, fl0, sl0); d <= 14 && !budgetHit; d++) {
    if (d >= bestLen) break;
    dfs1(tw0, fl0, sl0, d, -1, 0);
  }
  return bestSeq ?? fallback;
}

for (const id of readdirSync(INPUT).sort()) {
  let text;
  try { text = readFileSync(join(INPUT, id, 'cube.txt'), 'utf8'); } catch { continue; }
  const cube = fromFacelets(text.trim());
  if (!cube) continue;

  // Half the budget on the cube, half on its inverse: whichever view the
  // search likes better wins.
  const own = solveCube(cube, NODE_BUDGET / 2);
  const other = solveCube(inverseCube(cube), NODE_BUDGET / 2);
  const flipped = other ? invertSeq(other) : null;
  const answer = !own || (flipped && flipped.length < own.length) ? flipped : own;

  mkdirSync(join(OUTPUT, id), { recursive: true });
  writeFileSync(join(OUTPUT, id, 'solution.txt'), (answer ?? []).map(moveName).join(' ') + '\n');
}
