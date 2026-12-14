import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  decodeWeights,
  expandCandidates,
  explainMobTarget,
  foldAcronyms,
  LOOK_RESERVED,
  parseMobTargetModel,
  singular,
} from '../../src/lib/mobTargetNn';
import { loadCachedTextAsset } from '../../src/lib/modelCache';

const LUA_PATH = resolve(process.cwd(), 'src/assets/nn_mob_target.lua');
const GOLDEN_PATH = resolve(process.cwd(), 'src/assets/nn_mob_target.golden.json');
const CARD_PATH = resolve(process.cwd(), 'src/assets/nn_mob_target.card.json');
const luaSource = readFileSync(LUA_PATH, 'utf8');
const model = parseMobTargetModel(luaSource);

interface GoldenCase {
  name: string;
  desc: string;
  candidates: string[];
  subject: string[];
  weak: string[];
  top_scores: [string, number][];
}

interface GoldenBundle {
  version: number;
  id: string;
  runtime: string;
  arch: string;
  body_sha: string;
  cases: GoldenCase[];
}

const golden: GoldenBundle = JSON.parse(readFileSync(GOLDEN_PATH, 'utf8'));
const card = JSON.parse(readFileSync(CARD_PATH, 'utf8'));

describe('mobTargetNn: Lua model parsing, v2 metadata & public hygiene', () => {
  it('parses nn_mob_target.lua dynamically with exact v2 metadata and zero private git SHA', () => {
    expect(model.meta.v).toBe(2);
    expect(model.meta.id).toBe('nn_v11b_student_small');
    expect(model.meta.runtime).toBe('pool@1');
    expect(model.meta.arch).toBe('pool');
    expect(model.meta.regime).toBe('student');
    expect(model.meta.params).toBe(57075);
    expect(model.meta.nonEmb).toBe(2387);
    expect(model.meta.fileKb).toBeCloseTo(143.1, 1);
    expect(model.d).toBe(16);
    expect(model.h).toBe(16);
    expect(model.h2).toBe(16);
    expect(model.k).toBe(5);
    expect(model.meta.vocab).toBe(2000);
    expect(model.meta.seed).toBe(3);
    expect(model.meta.qbits).toBe('13');
    expect(model.meta.git).toBe('');
    expect(model.meta.bodySha).toBe(golden.body_sha);
    expect(card.body_sha).toBe(model.meta.bodySha);
    expect(card.params).toBe(model.meta.params);
    expect(model.tau).toBeCloseTo(0.45, 4);
    expect(model.VI.size).toBe(2000);
    expect(model.stopWords.has('the')).toBe(true);
    expect(model.stopWords.has('of')).toBe(true);
    expect(model.E0.length).toBeGreaterThan(2000 * 16);
    expect(model.CW.length).toBe(16 * 16 * 5);
    expect(model.FW.length).toBe(16 * 64);
    expect(model.OW.length).toBe(3 * 16);
    expect(model.OB.length).toBe(3);
  });

  it('refuses unrecognized nn-meta runtime versions loudly', () => {
    const badRuntime = luaSource.replace('runtime=pool@1', 'runtime=pool@99');
    expect(() => parseMobTargetModel(badRuntime)).toThrow(/Unsupported NN runtime "pool@99"/);
  });

  it('supports 6.5-bit single-char weight decoding fallback', () => {
    // charCode 80 ('P') -> 0, charCode 81 ('Q') -> +1, charCode 93 (']') -> decremented to 92 -> +12
    const weights = decodeWeights('PQ]', 0.5, '6.5');
    expect(weights.length).toBe(3);
    expect(weights[0]).toBeCloseTo(0, 6);
    expect(weights[1]).toBeCloseTo(0.5, 6);
    expect(weights[2]).toBeCloseTo(6.0, 6);
  });

  it('throws a clear error when a decoded tensor length mismatches expected dimensions', () => {
    const truncatedOb = luaSource.replace(
      /^local OB = decode\("([^"]+)",/m,
      'local OB = decode("~~U)",',
    );
    expect(() => parseMobTargetModel(truncatedOb)).toThrow(/tensor OB length 2 does not match expected 3/);

    const truncatedCb = luaSource.replace(
      /^local CB = decode\("([^"]+)",/m,
      'local CB = decode("PP",',
    );
    expect(() => parseMobTargetModel(truncatedCb)).toThrow(/tensor CB length 1 does not match expected 16/);
  });
});

describe('mobTargetNn: 24-case luajit -joff golden parity vectors (src/assets/nn_mob_target.golden.json)', () => {
  it('matches Lua candidates, subject, weak, and top-5 scores across all 24 golden vectors', () => {
    expect(golden.version).toBe(2);
    expect(golden.runtime).toBe(model.meta.runtime);
    expect(golden.cases.length).toBe(24);

    for (const gc of golden.cases) {
      const res = explainMobTarget(model, gc.name, gc.desc);
      expect(res.candidates, `candidates mismatch on "${gc.name || gc.desc}"`).toEqual(gc.candidates);
      expect(res.subject, `subject mismatch on "${gc.name || gc.desc}"`).toEqual(gc.subject);
      expect(res.weak, `weak mismatch on "${gc.name || gc.desc}"`).toEqual(gc.weak);

      const topTs = [...res.tokens]
        .sort((a, b) => b.score - a.score)
        .slice(0, gc.top_scores.length);
      for (let i = 0; i < gc.top_scores.length; i++) {
        const [expWord, expScore] = gc.top_scores[i];
        expect(topTs[i]?.word, `top score word #${i} on "${gc.name || gc.desc}"`).toBe(expWord);
        expect(topTs[i]?.score, `top score value #${i} on "${gc.name || gc.desc}"`).toBeCloseTo(expScore, 3);
      }
    }
  });
});

describe('mobTargetNn: preprocessing, expansion, and edge cases', () => {
  it('handles empty or whitespace-only inputs cleanly', () => {
    const res = explainMobTarget(model, '   ', '\n\t');
    expect(res.candidates).toEqual([]);
    expect(res.weak).toEqual([]);
    expect(res.subject).toEqual([]);
    expect(res.tokens).toEqual([]);
    expect(res.rankedEntries).toEqual([]);
  });

  it('suppresses desc when name and desc are identical (case-insensitive)', () => {
    const pairedSame = explainMobTarget(
      model,
      'A Citadel of Stone Cityguard',
      'a citadel of stone cityguard',
    );
    const nameOnly = explainMobTarget(model, 'A Citadel of Stone Cityguard', '');
    expect(pairedSame.descSuppressed).toBe(true);
    expect(pairedSame.candidates).toEqual(nameOnly.candidates);
    expect(pairedSame.tokens.length).toBe(nameOnly.tokens.length);
    expect(pairedSame.tokens.every((t) => t.seg === 'name')).toBe(true);
  });

  it('folds dotted acronyms like C.A.T.S. and A.B-C without regex lookbehind and preserves exact source spans', () => {
    expect(foldAcronyms('A C.A.T.S. agent patrols here.')).toBe('A CATS agent patrols here.');
    expect(foldAcronyms('A.B-C')).toBe('AB-C');
    expect(foldAcronyms('fooA.B. stays')).toBe('fooA.B. stays');
    expect(foldAcronyms('1A.B-C')).toBe('1AB-C');

    const catsRes = explainMobTarget(model, 'A C.A.T.S. agent', '');
    const catsTok = catsRes.tokens.find((t) => t.word === 'cats');
    expect(catsTok?.raw).toBe('CATS');
    expect('A C.A.T.S. agent'.slice(catsTok!.spanStart, catsTok!.spanEnd)).toBe('C.A.T.S.');

    const abcRes = explainMobTarget(model, 'A.B-C guard', '');
    const abcTok = abcRes.tokens.find((t) => t.word === 'ab-c');
    expect(abcTok?.raw).toBe('AB-C');
    expect('A.B-C guard'.slice(abcTok!.spanStart, abcTok!.spanEnd)).toBe('A.B-C');
  });

  it('classifies above-tau expanded source words (sickle-limbed, loud\'ra) as expanded-source rather than below-tau', () => {
    const res1 = explainMobTarget(model, 'A sickle-limbed demon', '');
    const sickleSrc = res1.rankedEntries.find((r) => r.keyword === 'sickle-limbed');
    if (sickleSrc && sickleSrc.clearsTau) {
      expect(sickleSrc.kind).toBe('expanded-source');
      expect(sickleSrc.expandedTo).toContain('sickle');
    }

    const res2 = explainMobTarget(model, "loud'ra", '');
    const loudSrc = res2.rankedEntries.find((r) => r.keyword === "loud'ra");
    expect(loudSrc?.kind).toBe('expanded-source');
    expect(loudSrc?.expandedTo).toEqual(['loud']);
  });

  it("expands apostrophe stems (dra'ork -> dra), plurals (wolves -> wolf), and weak compounds", () => {
    expect(singular('wolves')).toBe('wolf');
    expect(singular('flies')).toBe('fly');
    expect(singular('foxes')).toBe('fox');
    expect(singular('marshlings')).toBe('marshling');
    expect(singular('boss')).toBeNull();
    expect(singular('status')).toBeNull();

    const exp = expandCandidates(["dra'ork", 'wolves', 'tired-looking', 'iron-forged']);
    expect(exp.candidates).toEqual(['dra', 'wolves', 'wolf', 'tired', 'iron', 'tired-looking']);
    expect(exp.weak).toEqual(['tired-looking']);
    expect(exp.expansionSource).toEqual({
      dra: "dra'ork",
      wolf: 'wolves',
      tired: 'tired-looking',
      iron: 'iron-forged',
    });
  });

  it('flags LOOK_RESERVED words on tokens and rankedEntries', () => {
    expect(LOOK_RESERVED.has('north')).toBe(true);
    expect(LOOK_RESERVED.has('room')).toBe(true);
    expect(LOOK_RESERVED.has('inventory')).toBe(true);
    expect(LOOK_RESERVED.has('inv')).toBe(true);
    expect(LOOK_RESERVED.has('nodesc')).toBe(true);
    expect(LOOK_RESERVED.has('cityguard')).toBe(false);

    const res = explainMobTarget(model, 'A North Room Guard', '');
    const northEntry = res.rankedEntries.find((r) => r.keyword === 'north');
    const guardEntry = res.rankedEntries.find((r) => r.keyword === 'guard');
    expect(northEntry?.reserved).toBe(true);
    expect(guardEntry?.reserved).toBe(false);
  });
});

describe('modelCache: loadCachedTextAsset', () => {
  const originalCaches = globalThis.caches;
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    Object.defineProperty(globalThis, 'caches', {
      value: originalCaches,
      configurable: true,
      writable: true,
    });
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  function createMockCacheStorage(initialEntries: Record<string, string> = {}) {
    const store = new Map<string, string>(Object.entries(initialEntries));
    const cacheMock = {
      match: vi.fn(async (key: string) => {
        const hit = store.get(key);
        return hit !== undefined ? new Response(hit) : undefined;
      }),
      put: vi.fn(async (key: string, res: Response) => {
        store.set(key, await res.text());
      }),
      keys: vi.fn(async () => Array.from(store.keys()).map((url) => ({ url }) as Request)),
      delete: vi.fn(async (req: Request) => store.delete(req.url)),
    };
    const cachesMock = {
      open: vi.fn(async () => cacheMock),
    };
    return { store, cacheMock, cachesMock };
  }

  it('fetches on cache miss, stores in Cache API, and prunes stale prefixed entries', async () => {
    const oldUrl = 'http://localhost/assets/nn_mob_target-oldhash.lua';
    const unrelatedUrl = 'http://localhost/assets/other-file.txt';
    const newUrl = 'http://localhost/assets/nn_mob_target-newhash.lua';

    const { store, cacheMock, cachesMock } = createMockCacheStorage({
      [oldUrl]: 'stale-weights',
      [unrelatedUrl]: 'keep-me',
    });

    Object.defineProperty(globalThis, 'caches', {
      value: cachesMock,
      configurable: true,
      writable: true,
    });

    const fetchMock = vi.fn(async () => new Response('fresh-weights', { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const result = await loadCachedTextAsset('/assets/nn_mob_target-newhash.lua', {
      cacheName: 'rbmj-tools-nn-v1',
      prefix: 'nn_mob_target-',
    });

    expect(result).toEqual({
      text: 'fresh-weights',
      source: 'network-cached',
      url: newUrl,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cacheMock.put).toHaveBeenCalledTimes(1);
    expect(store.get(newUrl)).toBe('fresh-weights');
    expect(store.has(oldUrl)).toBe(false);
    expect(store.has(unrelatedUrl)).toBe(true);
  });

  it('serves cache hit directly without calling fetch', async () => {
    const cachedUrl = 'http://localhost/assets/nn_mob_target-abc123.lua';
    const { cachesMock } = createMockCacheStorage({
      [cachedUrl]: 'cached-lua-body',
    });

    Object.defineProperty(globalThis, 'caches', {
      value: cachesMock,
      configurable: true,
      writable: true,
    });

    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const result = await loadCachedTextAsset('/assets/nn_mob_target-abc123.lua', {
      cacheName: 'rbmj-tools-nn-v1',
      prefix: 'nn_mob_target-',
    });

    expect(result).toEqual({
      text: 'cached-lua-body',
      source: 'cache',
      url: cachedUrl,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('gracefully falls back to fetch when Cache API throws SecurityError', async () => {
    const securityErr = Object.assign(new Error('The operation is insecure.'), {
      name: 'SecurityError',
    });
    Object.defineProperty(globalThis, 'caches', {
      value: {
        open: vi.fn(async () => {
          throw securityErr;
        }),
      },
      configurable: true,
      writable: true,
    });

    const fetchMock = vi.fn(async () => new Response('fallback-lua', { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const result = await loadCachedTextAsset('/assets/nn_mob_target-sec.lua', {
      cacheName: 'rbmj-tools-nn-v1',
      prefix: 'nn_mob_target-',
    });

    expect(result.text).toBe('fallback-lua');
    expect(result.source).toBe('network');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('evicts a corrupted Cache API entry that fails validation and re-fetches once from network', async () => {
    const targetUrl = 'http://localhost/assets/nn_mob_target-heal.lua';
    const { store, cacheMock, cachesMock } = createMockCacheStorage({
      [targetUrl]: '<html>502 Bad Gateway</html>',
    });

    Object.defineProperty(globalThis, 'caches', {
      value: cachesMock,
      configurable: true,
      writable: true,
    });

    const fetchMock = vi.fn(async () => new Response('-- valid lua model', { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const result = await loadCachedTextAsset('/assets/nn_mob_target-heal.lua', {
      cacheName: 'rbmj-tools-nn-v1',
      prefix: 'nn_mob_target-',
      validate: (text) => text.startsWith('-- valid'),
    });

    expect(result).toEqual({
      text: '-- valid lua model',
      source: 'network-cached',
      url: targetUrl,
    });
    expect(cacheMock.delete).toHaveBeenCalledWith(targetUrl);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(store.get(targetUrl)).toBe('-- valid lua model');
  });

  it('rejects and avoids caching when fresh network payload also fails validation', async () => {
    const targetUrl = 'http://localhost/assets/nn_mob_target-bad.lua';
    const { store, cacheMock, cachesMock } = createMockCacheStorage();

    Object.defineProperty(globalThis, 'caches', {
      value: cachesMock,
      configurable: true,
      writable: true,
    });

    const fetchMock = vi.fn(async () => new Response('<html>404 Not Found</html>', { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await expect(
      loadCachedTextAsset('/assets/nn_mob_target-bad.lua', {
        cacheName: 'rbmj-tools-nn-v1',
        prefix: 'nn_mob_target-',
        validate: (text) => text.startsWith('-- nn-meta'),
      }),
    ).rejects.toThrow(/failed validation/);
    expect(cacheMock.put).not.toHaveBeenCalled();
    expect(store.has(targetUrl)).toBe(false);
  });
});
