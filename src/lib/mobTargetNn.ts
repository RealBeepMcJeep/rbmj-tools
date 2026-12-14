/**
 * Pure-TypeScript parser and forward-pass runtime mirroring
 * AardwolfMudlet's `scripts/mob_target_eval/nn/runtime_pool.lua` 1-to-1.
 *
 * Zero dependencies, zero WebAssembly. Parses the unmodified `.lua` weight file directly.
 */

export const LOOK_RESERVED: ReadonlySet<string> = new Set([
  'room',
  'inventory',
  'inv',
  'nodesc',
  'worn',
  'in',
  'north',
  'south',
  'east',
  'west',
  'up',
  'down',
  'ne',
  'nw',
  'se',
  'sw',
  'northeast',
  'northwest',
  'southeast',
  'southwest',
]);

const WEAK_TAIL: ReadonlySet<string> = new Set([
  'looking',
  'eyed',
  'haired',
  'skinned',
  'dressed',
]);

const PROJ_CACHE_MAX = 4096;

const SUPPORTED_RUNTIMES: ReadonlySet<string> = new Set(['pool@1']);

export interface MobTargetMeta {
  v: number;
  id: string;
  runtime: string;
  arch: string;
  regime: string;
  track: string;
  params: number;
  nonEmb: number;
  fileKb: number;
  d: number;
  h: number;
  h2: number;
  k: number;
  vocab: number;
  seed: number;
  qbits: string;
  git: string;
  built: string;
  bodySha: string;
  tau: number;
  emitLogit: number;
  raw: Record<string, string>;
}

export interface MobTargetModel {
  meta: MobTargetMeta;
  d: number;
  h: number;
  h2: number;
  k: number;
  emitLogit: number;
  tau: number;
  E0: Float32Array;
  E1: Float32Array;
  E2: Float32Array;
  E3: Float32Array;
  E4: Float32Array;
  E5: Float32Array;
  E6: Float32Array;
  E7: Float32Array;
  E8: Float32Array;
  CW: Float32Array;
  CB: Float32Array;
  FW: Float32Array;
  FB: Float32Array;
  OW: Float32Array;
  OB: Float32Array;
  VI: Map<string, number>;
  S3I: Map<string, number>;
  S2I: Map<string, number>;
  stopWords: Set<string>;
  wordProjCache: Map<string, Float32Array>;
  metaProjCache: Map<number, Float32Array>;
}

export interface MobTargetToken {
  index: number;
  raw: string;
  word: string;
  seg: 'name' | 'desc';
  spanStart: number;
  spanEnd: number;
  score: number;
  emitLogit: number;
  emitProb: number;
  subjProb: number;
  emitted: boolean;
  isSubject: boolean;
  isWeak: boolean;
  isReserved: boolean;
  isStopWord: boolean;
}

export type RankedEntryKind = 'primary' | 'expansion' | 'weak' | 'expanded-source' | 'below';

export interface RankedKeywordEntry {
  keyword: string;
  word: string;
  tokenIndex: number;
  emitProb: number;
  subjProb: number;
  score: number;
  emitLogit: number;
  sourceWord: string | null;
  expandedTo: string[];
  kind: RankedEntryKind;
  subject: boolean;
  reserved: boolean;
  emitted: boolean;
  clearsTau: boolean;
}

export interface MobTargetExplanation {
  candidates: string[];
  weak: string[];
  subject: string[];
  expansionSource: Record<string, string>;
  tokens: MobTargetToken[];
  rankedEntries: RankedKeywordEntry[];
  meta: MobTargetMeta;
  tau: number;
  durationMs: number;
  descSuppressed: boolean;
}

export function sigmoid(x: number): number {
  if (x >= 0) {
    return 1 / (1 + Math.exp(-x));
  }
  const ex = Math.exp(x);
  return ex / (1 + ex);
}

export function decodeWeights(encoded: string, scale: number, qbits = '13'): Float32Array {
  if (qbits === '6.5') {
    const out = new Float32Array(encoded.length);
    for (let i = 0; i < encoded.length; i++) {
      let b = encoded.charCodeAt(i);
      if (b > 92) b -= 1;
      out[i] = (b - 80) * scale;
    }
    return out;
  }

  if (encoded.length % 2 !== 0) {
    throw new Error(`Invalid Lua model: odd base-91 encoded length (${encoded.length}) for qbits=${qbits}`);
  }
  const count = encoded.length / 2;
  const out = new Float32Array(count);
  for (let i = 0, w = 0; w < count; i += 2, w++) {
    let a = encoded.charCodeAt(i);
    let b = encoded.charCodeAt(i + 1);
    if (a > 92) a -= 1;
    if (b > 92) b -= 1;
    out[w] = ((a - 35) * 91 + (b - 35) - 4140) * scale;
  }
  return out;
}

function parseIndexVocab(str: string): Map<string, number> {
  const map = new Map<string, number>();
  let idx = 2;
  const parts = str.match(/\S+/g);
  if (parts) {
    for (const w of parts) {
      map.set(w, idx++);
    }
  }
  return map;
}

function parseNumber(val: string | undefined, fallback = 0): number {
  if (val === undefined) return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

export function parseMobTargetModel(luaSource: string): MobTargetModel {
  const rawMeta: Record<string, string> = {};
  const metaLineMatch = luaSource.match(/^--\s*nn-meta:\s*(.+)$/m);
  if (metaLineMatch) {
    const tokens = metaLineMatch[1].trim().split(/\s+/);
    for (const tok of tokens) {
      const eq = tok.indexOf('=');
      if (eq > 0) {
        rawMeta[tok.slice(0, eq)] = tok.slice(eq + 1);
      }
    }
  }

  if (rawMeta.runtime && !SUPPORTED_RUNTIMES.has(rawMeta.runtime)) {
    throw new Error(
      `Unsupported NN runtime "${rawMeta.runtime}" (expected one of: ${Array.from(SUPPORTED_RUNTIMES).join(', ')})`,
    );
  }

  const dimMatch = luaSource.match(
    /^local\s+D\s*,\s*H\s*,\s*H2\s*,\s*K\s*=\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/m,
  );
  if (!dimMatch) {
    throw new Error('Invalid Lua model: missing `local D, H, H2, K = ...` declaration');
  }
  const d = Number(dimMatch[1]);
  const h = Number(dimMatch[2]);
  const h2 = Number(dimMatch[3]);
  const k = Number(dimMatch[4]);
  if (d <= 0 || h <= 0 || h2 <= 0 || k <= 0 || k % 2 !== 1) {
    throw new Error(`Invalid Lua model dimensions: D=${d}, H=${h}, H2=${h2}, K=${k}`);
  }

  const emitMatch = luaSource.match(
    /^local\s+EMIT_LOGIT\s*=\s*([+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/m,
  );
  if (!emitMatch) {
    throw new Error('Invalid Lua model: missing `local EMIT_LOGIT = ...` declaration');
  }
  const emitLogit = Number(emitMatch[1]);
  const tau = sigmoid(emitLogit);

  const qbits = rawMeta.qbits || '13';

  const tensors = new Map<string, Float32Array>();
  const tensorRe =
    /^local\s+(E[0-8]|CW|CB|FW|FB|OW|OB)\s*=\s*decode\("([^"]*)",\s*([+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\)/gm;
  let m: RegExpExecArray | null;
  while ((m = tensorRe.exec(luaSource)) !== null) {
    const name = m[1];
    const encoded = m[2];
    const scale = Number(m[3]);
    tensors.set(name, decodeWeights(encoded, scale, qbits));
  }

  const requiredTensors = [
    'E0',
    'E1',
    'E2',
    'E3',
    'E4',
    'E5',
    'E6',
    'E7',
    'E8',
    'CW',
    'CB',
    'FW',
    'FB',
    'OW',
    'OB',
  ] as const;
  for (const name of requiredTensors) {
    if (!tensors.has(name)) {
      throw new Error(`Invalid Lua model: missing weight tensor ${name}`);
    }
  }

  const extractVocab = (varName: string): Map<string, number> => {
    const re = new RegExp(`^local\\s+${varName}\\s*=\\s*indexVocab\\("([^"]*)"\\)`, 'm');
    const vm = luaSource.match(re);
    if (!vm) {
      throw new Error(`Invalid Lua model: missing vocabulary ${varName}`);
    }
    return parseIndexVocab(vm[1]);
  };

  const VI = extractVocab('VI');
  const S3I = extractVocab('S3I');
  const S2I = extractVocab('S2I');

  const expectedLengths: Record<(typeof requiredTensors)[number], number> = {
    E0: (VI.size + 2) * d,
    E1: (S3I.size + 2) * d,
    E2: (S2I.size + 2) * d,
    E3: 32 * d,
    E4: 6 * d,
    E5: 2 * d,
    E6: 8 * d,
    E7: 2 * d,
    E8: 2 * d,
    CW: h * d * k,
    CB: h,
    FW: h2 * 4 * h,
    FB: h2,
    OW: 3 * h2,
    OB: 3,
  };
  for (const name of requiredTensors) {
    const tensor = tensors.get(name)!;
    const expected = expectedLengths[name];
    if (tensor.length !== expected) {
      throw new Error(
        `Invalid Lua model: tensor ${name} length ${tensor.length} does not match expected ${expected}`,
      );
    }
  }

  const stopWords = new Set<string>();
  const stopMatch = luaSource.match(
    /for\s+w\s+in\s+gmatch\("([^"]*)"\s*,\s*["']%S\+["']\)\s+do\s+M\.STOP_WORDS\[w\]\s*=\s*true\s+end/,
  );
  if (stopMatch) {
    const parts = stopMatch[1].match(/\S+/g);
    if (parts) {
      for (const w of parts) stopWords.add(w);
    }
  }

  const meta: MobTargetMeta = {
    v: parseNumber(rawMeta.v, 1),
    id: rawMeta.id ?? 'nn_mob_target',
    runtime: rawMeta.runtime ?? `${rawMeta.arch ?? 'pool'}@1`,
    arch: rawMeta.arch ?? 'pool',
    regime: rawMeta.regime ?? rawMeta.track ?? 'student',
    track: rawMeta.track ?? rawMeta.regime ?? 'student',
    params: parseNumber(rawMeta.params),
    nonEmb: parseNumber(rawMeta.non_emb ?? rawMeta.non_emb_params),
    fileKb: parseNumber(rawMeta.file_kb),
    d,
    h,
    h2,
    k,
    vocab: parseNumber(rawMeta.vocab, VI.size),
    seed: parseNumber(rawMeta.seed),
    qbits,
    git: rawMeta.git ?? '',
    built: rawMeta.built ?? '',
    bodySha: rawMeta.body_sha ?? '',
    tau,
    emitLogit,
    raw: rawMeta,
  };

  return {
    meta,
    d,
    h,
    h2,
    k,
    emitLogit,
    tau,
    E0: tensors.get('E0')!,
    E1: tensors.get('E1')!,
    E2: tensors.get('E2')!,
    E3: tensors.get('E3')!,
    E4: tensors.get('E4')!,
    E5: tensors.get('E5')!,
    E6: tensors.get('E6')!,
    E7: tensors.get('E7')!,
    E8: tensors.get('E8')!,
    CW: tensors.get('CW')!,
    CB: tensors.get('CB')!,
    FW: tensors.get('FW')!,
    FB: tensors.get('FB')!,
    OW: tensors.get('OW')!,
    OB: tensors.get('OB')!,
    VI,
    S3I,
    S2I,
    stopWords,
    wordProjCache: new Map(),
    metaProjCache: new Map(),
  };
}

export function foldAcronyms(text: string): string {
  return text.replace(
    /(^|[^A-Za-z])([A-Z]\.[A-Z][A-Z.]*)/g,
    (_full, prefix: string, abbr: string) => `${prefix}${abbr.replace(/\./g, '')}`,
  );
}

function foldAcronymsWithSpans(text: string): {
  folded: string;
  origStart: number[];
  origEnd: number[];
} {
  let folded = '';
  const origStart: number[] = [];
  const origEnd: number[] = [];
  const re = /(^|[^A-Za-z])([A-Z]\.[A-Z][A-Z.]*)/g;
  let last = 0;
  let m: RegExpExecArray | null;

  const pushLiteral = (from: number, to: number) => {
    for (let i = from; i < to; i++) {
      folded += text[i];
      origStart.push(i);
      origEnd.push(i + 1);
    }
  };

  while ((m = re.exec(text)) !== null) {
    const prefix = m[1];
    const abbr = m[2];
    const abbrStart = m.index + prefix.length;
    pushLiteral(last, abbrStart);

    const firstOutIdx = origStart.length;
    for (let j = 0; j < abbr.length; j++) {
      if (abbr[j] !== '.') {
        folded += abbr[j];
        origStart.push(abbrStart + j);
        origEnd.push(abbrStart + j + 1);
      }
    }
    if (origEnd.length > firstOutIdx) {
      origEnd[origEnd.length - 1] = abbrStart + abbr.length;
    }
    last = abbrStart + abbr.length;
  }

  pushLiteral(last, text.length);
  return { folded, origStart, origEnd };
}

function shapeOf(raw: string): number {
  let c = 0;
  if (raw.length > 1 && !/[a-z]/.test(raw) && /[A-Z]/.test(raw)) {
    c = 2;
  } else if (/^[A-Z]/.test(raw)) {
    c = 1;
  }
  let s = 3 + c;
  if (raw.includes('-')) s += 3;
  if (raw.includes("'")) s += 6;
  if (raw.toLowerCase().endsWith("'s")) s += 12;
  return s;
}

function lenBucket(n: number): number {
  if (n <= 1) return 0;
  if (n === 2) return 1;
  if (n === 3) return 2;
  if (n <= 5) return 3;
  if (n <= 8) return 4;
  return 5;
}

function posBucket(p: number): number {
  if (p < 4) return p;
  if (p < 6) return 4;
  if (p < 10) return 5;
  if (p < 16) return 6;
  return 7;
}

interface TokenStream {
  raw: string[];
  word: string[];
  isw: boolean[];
  seg: number[];
  pos: number[];
  fs: number[];
  spanStart: number[];
  spanEnd: number[];
}

function tokenizeSegment(text: string, seg: number, stream: TokenStream): void {
  const { folded, origStart, origEnd } = foldAcronymsWithSpans(text);
  let first = true;
  let pos = 0;
  const tokRe = /[A-Za-z][A-Za-z'-]*|[,.;!?]+/g;
  let match: RegExpExecArray | null;
  while ((match = tokRe.exec(folded)) !== null) {
    const chunk = match[0];
    const spanStart = origStart[match.index];
    const spanEnd = origEnd[match.index + chunk.length - 1];
    stream.seg.push(seg);
    stream.pos.push(pos);
    stream.spanStart.push(spanStart);
    stream.spanEnd.push(spanEnd);
    const ch0 = chunk[0];
    if (ch0 === ',' || ch0 === '.' || ch0 === ';' || ch0 === '!' || ch0 === '?') {
      const p = ch0 === ',' ? ',' : '.';
      stream.raw.push(p);
      stream.word.push(p);
      stream.isw.push(false);
      stream.fs.push(0);
      first = p === '.';
    } else {
      const w = chunk
        .toLowerCase()
        .replace(/'s$/, '')
        .replace(/'+$/, '');
      const ok = /^[a-z][a-z'-]*$/.test(w);
      stream.raw.push(chunk);
      stream.word.push(w);
      stream.isw.push(ok);
      stream.fs.push(first ? 1 : 0);
      first = false;
    }
    pos += 1;
  }
}

export function singular(w: string): string | null {
  if (
    w.length < 4 ||
    !w.endsWith('s') ||
    w.endsWith('ss') ||
    w.endsWith('us') ||
    w.endsWith('is')
  ) {
    return null;
  }
  let s: string;
  if (w.endsWith('ies')) {
    s = `${w.slice(0, -3)}y`;
  } else if (w.endsWith('lves')) {
    s = `${w.slice(0, -3)}f`;
  } else if (
    w.endsWith('xes') ||
    w.endsWith('zes') ||
    w.endsWith('ches') ||
    w.endsWith('shes') ||
    w.endsWith('sses')
  ) {
    s = w.slice(0, -2);
  } else {
    s = w.slice(0, -1);
  }
  return s.length >= 3 ? s : null;
}

function isPastParticipleTail(tail: string): boolean {
  return /^[a-z]{2,}[^e]ed$/.test(tail);
}

export function expandCandidates(ordered: readonly string[]): {
  candidates: string[];
  weak: string[];
  expansionSource: Record<string, string>;
} {
  const seen = new Set<string>();
  const cands: string[] = [];
  const weak: string[] = [];
  const weakSeen = new Set<string>();
  const expansionSource: Record<string, string> = {};

  const add = (w: string | null, src: string | null) => {
    if (w && w.length >= 2 && !seen.has(w)) {
      seen.add(w);
      cands.push(w);
      if (src && src !== w) {
        expansionSource[w] = src;
      }
    }
  };

  for (const w of ordered) {
    const aposMatch = w.match(/^([a-z]{3,})'[a-z]+$/);
    if (aposMatch) {
      add(aposMatch[1], w);
    } else {
      const hyphenMatch = w.match(/^([a-z]{3,})-([a-z]+)$/);
      if (hyphenMatch) {
        const stem = hyphenMatch[1];
        const tail = hyphenMatch[2];
        if (WEAK_TAIL.has(tail)) {
          add(stem, w);
          if (!seen.has(w) && !weakSeen.has(w)) {
            weakSeen.add(w);
            weak.push(w);
          }
        } else if (isPastParticipleTail(tail)) {
          add(stem, w);
        } else {
          add(stem, w);
          add(w, null);
          if (tail.length >= 3 && tail !== 'like' && tail !== 'type' && tail !== 'looking') {
            add(tail, w);
          }
          add(singular(tail), w);
        }
      } else {
        add(w, null);
        add(singular(w), w);
      }
    }
  }

  for (const w of weak) {
    add(w, null);
  }

  return { candidates: cands, weak, expansionSource };
}

function projectEmbedding(model: MobTargetModel, emb: Float32Array): Float32Array {
  const { d, h, k, CW } = model;
  const proj = new Float32Array(k * h);
  for (let ki = 0; ki < k; ki++) {
    const rowOff = ki * h;
    for (let hi = 0; hi < h; hi++) {
      let sum = 0;
      const base = hi * d * k + ki;
      for (let c = 0; c < d; c++) {
        sum += CW[base + c * k] * emb[c];
      }
      proj[rowOff + hi] = sum;
    }
  }
  return proj;
}

function wordProjection(model: MobTargetModel, w: string): Float32Array {
  const cached = model.wordProjCache.get(w);
  if (cached) return cached;

  const { d, E0, E1, E2, VI, S3I, S2I } = model;
  const a = (VI.get(w) ?? 1) * d;
  const b = (S3I.get(w.slice(-3)) ?? 1) * d;
  const c = (S2I.get(w.slice(-2)) ?? 1) * d;
  const e = new Float32Array(d);
  for (let i = 0; i < d; i++) {
    e[i] = E0[a + i] + E1[b + i] + E2[c + i];
  }
  const proj = projectEmbedding(model, e);
  if (model.wordProjCache.size >= PROJ_CACHE_MAX) {
    model.wordProjCache.clear();
  }
  model.wordProjCache.set(w, proj);
  return proj;
}

function metaProjection(
  model: MobTargetModel,
  shape: number,
  len: number,
  seg: number,
  pos: number,
  fs: number,
  ovl: number,
): Float32Array {
  const key = shape + 32 * (len + 6 * (seg + 2 * (pos + 8 * (fs + 2 * ovl))));
  const cached = model.metaProjCache.get(key);
  if (cached) return cached;

  const { d, E3, E4, E5, E6, E7, E8 } = model;
  const e = new Float32Array(d);
  const o3 = shape * d;
  const o4 = len * d;
  const o5 = seg * d;
  const o6 = pos * d;
  const o7 = fs * d;
  const o8 = ovl * d;
  for (let i = 0; i < d; i++) {
    e[i] = E3[o3 + i] + E4[o4 + i] + E5[o5 + i] + E6[o6 + i] + E7[o7 + i] + E8[o8 + i];
  }
  const proj = projectEmbedding(model, e);
  if (model.metaProjCache.size >= PROJ_CACHE_MAX) {
    model.metaProjCache.clear();
  }
  model.metaProjCache.set(key, proj);
  return proj;
}

export function explainMobTarget(
  model: MobTargetModel,
  name: string,
  desc: string,
): MobTargetExplanation {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const nText = String(name ?? '').trim();
  const rawDText = String(desc ?? '').trim();
  const descSuppressed =
    nText !== '' && rawDText !== '' && nText.toLowerCase() === rawDText.toLowerCase();
  const dText = descSuppressed ? '' : rawDText;

  const stream: TokenStream = {
    raw: [],
    word: [],
    isw: [],
    seg: [],
    pos: [],
    fs: [],
    spanStart: [],
    spanEnd: [],
  };
  if (nText !== '') tokenizeSegment(nText, 0, stream);
  if (dText !== '') tokenizeSegment(dText, 1, stream);

  const n = stream.raw.length;
  if (n === 0) {
    const durationMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
    return {
      candidates: [],
      weak: [],
      subject: [],
      expansionSource: {},
      tokens: [],
      rankedEntries: [],
      meta: model.meta,
      tau: model.tau,
      durationMs,
      descSuppressed,
    };
  }

  const { h: H, h2: H2, k: K, CB, FW, FB, OW, OB, emitLogit } = model;
  const inSeg: [Set<string>, Set<string>] = [new Set(), new Set()];
  for (let i = 0; i < n; i++) {
    const raw = stream.raw[i];
    if (raw !== ',' && raw !== '.') {
      inSeg[stream.seg[i]].add(stream.word[i]);
    }
  }

  const PW: Float32Array[] = new Array(n);
  const PM: Float32Array[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const raw = stream.raw[i];
    const w = stream.word[i];
    const seg = stream.seg[i];
    const shape = raw === ',' ? 1 : raw === '.' ? 2 : shapeOf(raw);
    const ovl = inSeg[1 - seg].has(w) ? 1 : 0;
    PW[i] = wordProjection(model, w);
    PM[i] = metaProjection(model, shape, lenBucket(w.length), seg, posBucket(stream.pos[i]), stream.fs[i], ovl);
  }

  const half = (K - 1) >> 1;
  const Hs: Float32Array[] = new Array(n);
  const other: [Float32Array, Float32Array] = [new Float32Array(H), new Float32Array(H)];

  for (let i = 0; i < n; i++) {
    const hrow = new Float32Array(H);
    for (let hi = 0; hi < H; hi++) {
      hrow[hi] = CB[hi];
    }
    for (let ki = 0; ki < K; ki++) {
      const j = i + ki - half;
      if (j >= 0 && j < n) {
        const a = PW[j];
        const b = PM[j];
        const off = ki * H;
        for (let hi = 0; hi < H; hi++) {
          hrow[hi] += a[off + hi] + b[off + hi];
        }
      }
    }
    const o = other[stream.seg[i]];
    for (let hi = 0; hi < H; hi++) {
      let v = hrow[hi];
      if (v < 0) {
        v = 0;
        hrow[hi] = 0;
      }
      if (v > o[hi]) o[hi] = v;
    }
    Hs[i] = hrow;
  }

  const Suf: Float32Array[] = new Array(n);
  const run = new Float32Array(H);
  for (let i = n - 1; i >= 0; i--) {
    const s = new Float32Array(run);
    const hrow = Hs[i];
    for (let hi = 0; hi < H; hi++) {
      if (hrow[hi] > run[hi]) run[hi] = hrow[hi];
    }
    Suf[i] = s;
  }

  const otherTerm: [Float32Array, Float32Array] = [new Float32Array(H2), new Float32Array(H2)];
  for (let s = 0; s <= 1; s++) {
    const o = other[1 - s];
    const t = otherTerm[s];
    for (let u = 0; u < H2; u++) {
      const base = u * 4 * H + 3 * H;
      let acc = FB[u];
      for (let hi = 0; hi < H; hi++) {
        const v = o[hi];
        if (v !== 0) acc += FW[base + hi] * v;
      }
      t[u] = acc;
    }
  }

  const pre = new Float32Array(H);
  const best = new Map<string, number>();
  const bestEmit = new Map<string, number>();
  const bestSubj = new Map<string, number>();
  const bestTokenIdx = new Map<string, number>();
  const firstIdx = new Map<string, number>();
  const order: string[] = [];
  const subj: string[] = [];
  const subjSeen = new Set<string>();
  const rawTrace: Array<{
    raw: string;
    word: string;
    seg: 'name' | 'desc';
    spanStart: number;
    spanEnd: number;
    score: number;
    emitLogit: number;
    emitProb: number;
    subjProb: number;
  }> = [];
  const z = new Float32Array(H2);

  for (let i = 0; i < n; i++) {
    const hrow = Hs[i];
    const suf = Suf[i];
    const ot = otherTerm[stream.seg[i]];
    if (stream.isw[i]) {
      for (let u = 0; u < H2; u++) {
        const base = u * 4 * H;
        let acc = ot[u];
        for (let hi = 0; hi < H; hi++) {
          let v = hrow[hi];
          if (v !== 0) acc += FW[base + hi] * v;
          v = pre[hi];
          if (v !== 0) acc += FW[base + H + hi] * v;
          v = suf[hi];
          if (v !== 0) acc += FW[base + 2 * H + hi] * v;
        }
        z[u] = acc > 0 ? acc : 0;
      }
      let score = OB[0];
      let emit = OB[1];
      let sb = OB[2];
      for (let u = 0; u < H2; u++) {
        const v = z[u];
        if (v !== 0) {
          score += OW[u] * v;
          emit += OW[H2 + u] * v;
          sb += OW[2 * H2 + u] * v;
        }
      }

      const w = stream.word[i];
      const emitProb = sigmoid(emit);
      const subjProb = sigmoid(sb);
      const traceIdx = rawTrace.length;
      rawTrace.push({
        raw: stream.raw[i],
        word: w,
        seg: stream.seg[i] === 0 ? 'name' : 'desc',
        spanStart: stream.spanStart[i],
        spanEnd: stream.spanEnd[i],
        score,
        emitLogit: emit,
        emitProb,
        subjProb,
      });

      const prevBest = best.get(w);
      if (prevBest === undefined) {
        order.push(w);
        firstIdx.set(w, i);
        best.set(w, score);
        bestEmit.set(w, emit);
        bestSubj.set(w, subjProb);
        bestTokenIdx.set(w, traceIdx);
      } else if (score > prevBest) {
        best.set(w, score);
        bestEmit.set(w, emit);
        bestSubj.set(w, subjProb);
        bestTokenIdx.set(w, traceIdx);
      }

      if (sb > 0 && !subjSeen.has(w)) {
        subjSeen.add(w);
        subj.push(w);
      }
    }

    for (let hi = 0; hi < H; hi++) {
      if (hrow[hi] > pre[hi]) pre[hi] = hrow[hi];
    }
  }

  order.sort((a, b) => {
    const sa = best.get(a)!;
    const sb = best.get(b)!;
    if (sa === sb) return firstIdx.get(a)! - firstIdx.get(b)!;
    return sb - sa;
  });

  const chosen: string[] = [];
  for (const w of order) {
    if (bestEmit.get(w)! > emitLogit) {
      chosen.push(w);
      if (chosen.length === 5) break;
    }
  }
  if (chosen.length === 0 && order.length > 0) {
    chosen.push(order[0]);
  }

  const { candidates, weak, expansionSource } = expandCandidates(chosen);
  if (subj.length === 0 && candidates.length > 0) {
    subj.push(candidates[0]);
  }

  const weakSet = new Set(weak);
  const subjectSet = new Set(subj);

  const tokens: MobTargetToken[] = rawTrace.map((t, index) => ({
    index,
    raw: t.raw,
    word: t.word,
    seg: t.seg,
    spanStart: t.spanStart,
    spanEnd: t.spanEnd,
    score: t.score,
    emitLogit: t.emitLogit,
    emitProb: t.emitProb,
    subjProb: t.subjProb,
    emitted: t.emitLogit > emitLogit,
    isSubject: subjectSet.has(t.word),
    isWeak: weakSet.has(t.word),
    isReserved: LOOK_RESERVED.has(t.word),
    isStopWord: model.stopWords.has(t.word),
  }));

  const expansionsBySource = new Map<string, string[]>();
  for (const [cand, src] of Object.entries(expansionSource)) {
    const list = expansionsBySource.get(src);
    if (list) list.push(cand);
    else expansionsBySource.set(src, [cand]);
  }

  const rankedEntries: RankedKeywordEntry[] = [];
  const used = new Set<string>();

  for (const kw of candidates) {
    const src = expansionSource[kw] ?? null;
    const lookupWord = src ?? kw;
    const tokenIndex = bestTokenIdx.get(lookupWord) ?? 0;
    const score = best.get(lookupWord) ?? 0;
    const logit = bestEmit.get(lookupWord) ?? emitLogit;
    const emitProb = sigmoid(logit);
    const subjProb = bestSubj.get(lookupWord) ?? 0;

    rankedEntries.push({
      keyword: kw,
      word: lookupWord,
      tokenIndex,
      emitProb,
      subjProb,
      score,
      emitLogit: logit,
      sourceWord: src,
      expandedTo: !src ? (expansionsBySource.get(kw) ?? []) : [],
      kind: src ? 'expansion' : weakSet.has(kw) ? 'weak' : 'primary',
      subject: !src && subjectSet.has(kw),
      reserved: LOOK_RESERVED.has(kw),
      emitted: true,
      clearsTau: logit > emitLogit,
    });
    used.add(kw);
  }

  for (const w of order) {
    if (used.has(w)) continue;
    const tokenIndex = bestTokenIdx.get(w) ?? 0;
    const score = best.get(w) ?? 0;
    const logit = bestEmit.get(w) ?? -100;
    const expandedTo = expansionsBySource.get(w) ?? [];
    const clearsTau = logit > emitLogit;
    rankedEntries.push({
      keyword: w,
      word: w,
      tokenIndex,
      emitProb: sigmoid(logit),
      subjProb: bestSubj.get(w) ?? 0,
      score,
      emitLogit: logit,
      sourceWord: null,
      expandedTo,
      kind: expandedTo.length > 0 ? 'expanded-source' : 'below',
      subject: subjectSet.has(w),
      reserved: LOOK_RESERVED.has(w),
      emitted: false,
      clearsTau,
    });
  }

  const durationMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;

  return {
    candidates,
    weak,
    subject: subj,
    expansionSource,
    tokens,
    rankedEntries,
    meta: model.meta,
    tau: model.tau,
    durationMs,
    descSuppressed,
  };
}
