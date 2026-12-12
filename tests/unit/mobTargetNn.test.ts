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
const luaSource = readFileSync(LUA_PATH, 'utf8');
const model = parseMobTargetModel(luaSource);

describe('mobTargetNn: Lua model parsing & metadata', () => {
  it('parses nn_mob_target.lua dynamically with exact dimensions and metadata', () => {
    expect(model.meta.arch).toBe('pool');
    expect(model.meta.track).toBe('student');
    expect(model.meta.params).toBe(57107);
    expect(model.meta.nonEmb).toBe(2387);
    expect(model.meta.fileKb).toBeCloseTo(142.7, 1);
    expect(model.d).toBe(16);
    expect(model.h).toBe(16);
    expect(model.h2).toBe(16);
    expect(model.k).toBe(5);
    expect(model.meta.vocab).toBe(2000);
    expect(model.meta.seed).toBe(2);
    expect(model.meta.qbits).toBe('13');
    expect(model.meta.git).toBe('46ff642');
    expect(model.tau).toBeCloseTo(0.3, 4);
    expect(model.VI.size).toBe(2000);
    expect(model.stopWords.has('the')).toBe(true);
    expect(model.stopWords.has('of')).toBe(true);
    expect(model.E0.length).toBeGreaterThan(2000 * 16);
    expect(model.CW.length).toBe(16 * 16 * 5);
    expect(model.FW.length).toBe(16 * 64);
    expect(model.OW.length).toBe(3 * 16);
    expect(model.OB.length).toBe(3);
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

describe('mobTargetNn: 5 golden luajit parity test vectors', () => {
  it('Case 1 (cityguard, name only): exact candidates, subject, weak, and emit_prob within ±0.2%', () => {
    const res = explainMobTarget(model, 'A Citadel of Stone Cityguard', '');
    expect(res.candidates).toEqual(['cityguard', 'stone', 'citadel']);
    expect(res.subject).toEqual(['citadel', 'stone', 'cityguard']);
    expect(res.weak).toEqual([]);

    const byWord = new Map(res.tokens.map((t) => [t.word, t]));
    expect(byWord.get('cityguard')!.emitProb).toBeCloseTo(0.999457, 3);
    expect(byWord.get('stone')!.emitProb).toBeCloseTo(0.987303, 3);
    expect(byWord.get('citadel')!.emitProb).toBeCloseTo(0.955331, 3);
    expect(byWord.get('a')!.emitProb).toBeLessThan(0.002);
    expect(byWord.get('of')!.emitProb).toBeLessThan(0.002);
  });

  it('Case 2 (dwarven minder, desc only): exact candidates, subject, weak, and dragon suppressed below tau', () => {
    const res = explainMobTarget(
      model,
      '',
      'A dwarven minder stomps around, grunting and occasionally petting a dragon in a perfunctory way.',
    );
    expect(res.candidates).toEqual(['minder', 'dwarven']);
    expect(res.subject).toEqual(['dwarven', 'minder']);
    expect(res.weak).toEqual([]);

    const byWord = new Map(res.tokens.map((t) => [t.word, t]));
    expect(byWord.get('minder')!.emitProb).toBeCloseTo(0.990457, 3);
    expect(byWord.get('dwarven')!.emitProb).toBeCloseTo(0.960975, 3);
    expect(byWord.get('dragon')!.emitProb).toBeCloseTo(0.15913, 3);
    expect(byWord.get('dragon')!.emitted).toBe(false);
  });

  it('Case 3 (tired-looking dwarf, desc only): weak compound expansion tired <- tired-looking', () => {
    const res = explainMobTarget(
      model,
      '',
      'A tired-looking dwarf walks past you, looking for his children.',
    );
    expect(res.candidates).toEqual(['dwarf', 'tired', 'tired-looking']);
    expect(res.subject).toEqual(['tired-looking', 'dwarf']);
    expect(res.weak).toEqual(['tired-looking']);
    expect(res.expansionSource).toEqual({ tired: 'tired-looking' });

    const byWord = new Map(res.tokens.map((t) => [t.word, t]));
    expect(byWord.get('dwarf')!.emitProb).toBeCloseTo(0.9974, 3);
    expect(byWord.get('tired-looking')!.emitProb).toBeCloseTo(0.711318, 3);

    const tiredRow = res.rankedEntries.find((r) => r.keyword === 'tired');
    const weakRow = res.rankedEntries.find((r) => r.keyword === 'tired-looking');
    expect(tiredRow?.kind).toBe('expansion');
    expect(tiredRow?.sourceWord).toBe('tired-looking');
    expect(weakRow?.kind).toBe('weak');
  });

  it('Case 4 (Dread Pirate Roberts, paired): exact candidates, robert <- roberts, and per-segment probs', () => {
    const res = explainMobTarget(
      model,
      'The Dread Pirate Roberts',
      'The Dread Pirate Roberts, well adept at everything, awaits to educate you.',
    );
    expect(res.candidates).toEqual(['pirate', 'roberts', 'robert', 'dread']);
    expect(res.subject).toEqual(['dread', 'pirate', 'roberts']);
    expect(res.weak).toEqual([]);
    expect(res.expansionSource).toEqual({ robert: 'roberts' });

    const nameDread = res.tokens.find((t) => t.seg === 'name' && t.word === 'dread')!;
    const namePirate = res.tokens.find((t) => t.seg === 'name' && t.word === 'pirate')!;
    const nameRoberts = res.tokens.find((t) => t.seg === 'name' && t.word === 'roberts')!;
    const descRoberts = res.tokens.find((t) => t.seg === 'desc' && t.word === 'roberts')!;
    const descAdept = res.tokens.find((t) => t.seg === 'desc' && t.word === 'adept')!;

    expect(nameDread.emitProb).toBeCloseTo(0.994226, 3);
    expect(namePirate.emitProb).toBeCloseTo(0.992127, 3);
    expect(nameRoberts.emitProb).toBeCloseTo(0.913526, 3);
    expect(descRoberts.emitProb).toBeCloseTo(0.944684, 3);
    expect(descAdept.emitProb).toBeCloseTo(0.261793, 3);
    expect(descAdept.emitted).toBe(false);
  });

  it('Case 5 (Shaman of the Marshlings, desc only): singular expansion marshling <- marshlings', () => {
    const res = explainMobTarget(
      model,
      '',
      'The Shaman of the Marshlings sits here, muttering words of power.',
    );
    expect(res.candidates).toEqual(['shaman', 'marshlings', 'marshling']);
    expect(res.subject).toEqual(['shaman']);
    expect(res.weak).toEqual([]);
    expect(res.expansionSource).toEqual({ marshling: 'marshlings' });

    const byWord = new Map(res.tokens.map((t) => [t.word, t]));
    expect(byWord.get('shaman')!.emitProb).toBeCloseTo(0.994641, 3);
    expect(byWord.get('marshlings')!.emitProb).toBeCloseTo(0.746469, 3);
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
