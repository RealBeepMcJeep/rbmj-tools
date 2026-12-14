import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { IconCheck, IconCopy, ToolIcon } from '../components/Icons';
import { copyToClipboard } from '../lib/download';
import {
  getMemoizedMobTargetModel,
  loadMobTargetModel,
  type LoadedMobTargetModel,
} from '../lib/mobTargetLoader';
import {
  explainMobTarget,
  LOOK_RESERVED,
  type MobTargetExplanation,
  type MobTargetToken,
} from '../lib/mobTargetNn';
import type { CachedAssetSource } from '../lib/modelCache';

interface SamplePreset {
  id: string;
  label: string;
  hint: string;
  name: string;
  desc: string;
  focusWord: string;
  note: ReactNode;
}

const PRESETS: SamplePreset[] = [
  {
    id: 'cityguard',
    label: 'Citadel Cityguard',
    hint: 'name only',
    name: 'A Citadel of Stone Cityguard',
    desc: '',
    focusWord: 'cityguard',
    note: (
      <>
        Name only. All three content words clear τ; the glue words{' '}
        <code className="mt-inl-code">a</code> and <code className="mt-inl-code">of</code> score
        effectively 0%.
      </>
    ),
  },
  {
    id: 'minder',
    label: 'Dwarven Minder',
    hint: 'desc only',
    name: '',
    desc: 'A dwarven minder stomps around, grunting and occasionally petting a dragon in a perfunctory way.',
    focusWord: 'dragon',
    note: (
      <>
        Desc only. <code className="mt-inl-code">minder</code> and{' '}
        <code className="mt-inl-code">dwarven</code> lead as subject tokens;{' '}
        <code className="mt-inl-code">dragon</code> (being petted) trails behind as a non-subject
        fallback.
      </>
    ),
  },
  {
    id: 'dwarf',
    label: 'Tired-Looking Dwarf',
    hint: 'desc only',
    name: '',
    desc: 'A tired-looking dwarf walks past you, looking for his children.',
    focusWord: 'tired-looking',
    note: (
      <>
        Desc only. <code className="mt-inl-code">tired-looking</code> clears τ as a{' '}
        <em>weak</em> compound, so its stem <code className="mt-inl-code">tired</code> is expanded
        and ranked ahead of it.
      </>
    ),
  },
  {
    id: 'pirate',
    label: 'Dread Pirate Roberts',
    hint: 'paired',
    name: 'The Dread Pirate Roberts',
    desc: 'The Dread Pirate Roberts, well adept at everything, awaits to educate you.',
    focusWord: 'adept',
    note: (
      <>
        Paired. Name and desc agree on <code className="mt-inl-code">dread</code> /{' '}
        <code className="mt-inl-code">pirate</code> / <code className="mt-inl-code">roberts</code>,{' '}
        <code className="mt-inl-code">roberts</code> expands to singular{' '}
        <code className="mt-inl-code">robert</code>, and{' '}
        <code className="mt-inl-code">adept</code> falls just below τ.
      </>
    ),
  },
  {
    id: 'shaman',
    label: 'Shaman of the Marshlings',
    hint: 'desc only',
    name: '',
    desc: 'The Shaman of the Marshlings sits here, muttering words of power.',
    focusWord: 'marshlings',
    note: (
      <>
        Desc only. Plural <code className="mt-inl-code">marshlings</code> expands to singular{' '}
        <code className="mt-inl-code">marshling</code>; only{' '}
        <code className="mt-inl-code">shaman</code> is a subject token.
      </>
    ),
  },
];

const DEFAULT_PRESET_IDX = 3; // Dread Pirate Roberts (paired)

function minus(s: string): string {
  return s.replace('-', '−');
}

function formatPct1(p: number): string {
  const v = p * 100;
  return v >= 0.05 ? `${v.toFixed(1)}%` : '<0.1%';
}

function formatPctExact(p: number): string {
  const v = p * 100;
  return v >= 0.01 ? `${v.toFixed(2)}%` : `${v.toExponential(1).replace('e-', 'e−')}%`;
}

function formatProb(p: number): string {
  return p >= 1e-4 ? p.toFixed(4) : p.toExponential(1).replace('e-', 'e−');
}

function formatDurationMs(ms: number): string {
  if (ms < 0.05) return '<0.05 ms';
  return `${ms.toFixed(2)} ms`;
}

function cacheSourceLabel(source: CachedAssetSource): string {
  switch (source) {
    case 'cache':
      return 'Cached locally';
    case 'network-cached':
      return 'Loaded & cached';
    case 'network':
      return 'Loaded (no cache)';
  }
}

type SegmentPiece =
  | { type: 'text'; text: string }
  | { type: 'punct'; text: string }
  | { type: 'token'; text: string; token: MobTargetToken };

function buildSegmentPieces(trimmedText: string, segTokens: MobTargetToken[]): SegmentPiece[] {
  const pieces: SegmentPiece[] = [];
  const pushGap = (gap: string) => {
    if (!gap) return;
    const punctRe = /[,.;!?]+/g;
    let gLast = 0;
    let pm: RegExpExecArray | null;
    while ((pm = punctRe.exec(gap)) !== null) {
      if (pm.index > gLast) {
        pieces.push({ type: 'text', text: gap.slice(gLast, pm.index) });
      }
      pieces.push({ type: 'punct', text: pm[0] });
      gLast = punctRe.lastIndex;
    }
    if (gLast < gap.length) {
      pieces.push({ type: 'text', text: gap.slice(gLast) });
    }
  };

  let cursor = 0;
  for (const token of segTokens) {
    const start = Math.max(cursor, Math.min(token.spanStart, trimmedText.length));
    const end = Math.max(start, Math.min(token.spanEnd, trimmedText.length));
    if (start > cursor) {
      pushGap(trimmedText.slice(cursor, start));
    }
    pieces.push({ type: 'token', text: trimmedText.slice(start, end) || token.raw, token });
    cursor = end;
  }
  if (cursor < trimmedText.length) {
    pushGap(trimmedText.slice(cursor));
  }
  return pieces;
}

function IconChevron({ className, size = 12 }: { className?: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <polyline points="6 9 12 15 18 9" />
    </svg>
  );
}

function IconBolt({ size = 11 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M13 2L4 14h7l-1 8 9-12h-7z" />
    </svg>
  );
}

function IconInfo({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <line x1="12" y1="11" x2="12" y2="16" />
      <circle cx="12" cy="7.6" r="0.6" fill="currentColor" />
    </svg>
  );
}

function InlineCopyButton({
  text,
  label,
  testId,
}: {
  text: string;
  label?: string;
  testId?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleClick = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopied(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 1600);
    }
  };

  const ariaLabel = `Copy ${label ?? text}`;
  return (
    <button
      type="button"
      className={`mt-copy-btn${copied ? ' copied' : ''}`}
      data-testid={testId}
      data-copied={copied ? 'true' : 'false'}
      onClick={handleClick}
      title={ariaLabel}
      aria-label={ariaLabel}
    >
      {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
    </button>
  );
}

export default function MobTargetTool() {
  const [loaded, setLoaded] = useState<LoadedMobTargetModel | null>(() => getMemoizedMobTargetModel());
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  const [nameInput, setNameInput] = useState(PRESETS[DEFAULT_PRESET_IDX].name);
  const [descInput, setDescInput] = useState(PRESETS[DEFAULT_PRESET_IDX].desc);
  const [evalInput, setEvalInput] = useState({
    name: PRESETS[DEFAULT_PRESET_IDX].name,
    desc: PRESETS[DEFAULT_PRESET_IDX].desc,
  });

  const [topK, setTopK] = useState<5 | 10>(5);
  const [showMeta, setShowMeta] = useState(false);
  const [showTable, setShowTable] = useState(false);
  const [pinnedIdx, setPinnedIdx] = useState<number>(0);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [hoveredWord, setHoveredWord] = useState<string | null>(null);
  const [preferredFocusWord, setPreferredFocusWord] = useState<string | null>(
    PRESETS[DEFAULT_PRESET_IDX].focusWord,
  );

  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const debounceRef = useRef<number | null>(null);

  useEffect(() => {
    if (loaded) return;
    let cancelled = false;
    setLoadError(null);
    loadMobTargetModel()
      .then((res) => {
        if (!cancelled) setLoaded(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Failed to load neural network model.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [loaded, retryToken]);

  useEffect(() => {
    return () => {
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    };
  }, []);

  const scheduleEval = useCallback((nextName: string, nextDesc: string) => {
    if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      setEvalInput({ name: nextName, desc: nextDesc });
    }, 80);
  }, []);

  const handleNameChange = (value: string) => {
    setNameInput(value);
    setPreferredFocusWord(null);
    scheduleEval(value, descInput);
  };

  const handleDescChange = (value: string) => {
    setDescInput(value);
    setPreferredFocusWord(null);
    scheduleEval(nameInput, value);
  };

  const handlePresetClick = (preset: SamplePreset) => {
    if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    setNameInput(preset.name);
    setDescInput(preset.desc);
    setPreferredFocusWord(preset.focusWord);
    setEvalInput({ name: preset.name, desc: preset.desc });
    setHoveredIdx(null);
    setHoveredWord(null);
  };

  const handleClear = () => {
    if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    setNameInput('');
    setDescInput('');
    setPreferredFocusWord(null);
    setEvalInput({ name: '', desc: '' });
    setHoveredIdx(null);
    setHoveredWord(null);
    nameInputRef.current?.focus();
  };

  const activePreset = useMemo(() => {
    const n = nameInput.trim();
    const d = descInput.trim();
    return PRESETS.find((p) => p.name === n && p.desc === d) ?? null;
  }, [nameInput, descInput]);

  const explanation: MobTargetExplanation | null = useMemo(() => {
    if (!loaded) return null;
    return explainMobTarget(loaded.model, evalInput.name, evalInput.desc);
  }, [loaded, evalInput]);

  // Keep pinned token index in bounds & focus interesting token on preset change
  useEffect(() => {
    if (!explanation || explanation.tokens.length === 0) {
      setPinnedIdx(0);
      return;
    }
    if (preferredFocusWord) {
      const idx = explanation.tokens.findIndex((t) => t.word === preferredFocusWord);
      if (idx >= 0) {
        setPinnedIdx(idx);
        return;
      }
    }
    setPinnedIdx((prev) => {
      if (prev >= 0 && prev < explanation.tokens.length) return prev;
      return explanation.rankedEntries[0]?.tokenIndex ?? 0;
    });
  }, [explanation, preferredFocusWord]);

  const hasName = nameInput.trim() !== '';
  const hasDesc = descInput.trim() !== '';
  const modeLabel = hasName && hasDesc ? 'Paired' : hasName ? 'Name only' : hasDesc ? 'Desc only' : 'Empty';

  const tau = loaded?.model.tau ?? 0.3;
  const tauPctStyle = { '--tau-pct': `${(tau * 100).toFixed(2)}%` } as CSSProperties;
  const tauPctLabel = `${Math.round(tau * 100)}%`;

  const visibleRows = explanation ? explanation.rankedEntries.slice(0, topK) : [];
  const emittedCount = explanation ? explanation.candidates.length : 0;

  const bestTargetKw = useMemo(() => {
    if (!explanation || explanation.candidates.length === 0) return null;
    return (
      explanation.candidates.find((kw) => !LOOK_RESERVED.has(kw)) ?? explanation.candidates[0]
    );
  }, [explanation]);

  const ordinalTargetKw = useMemo(() => {
    if (!explanation || explanation.candidates.length === 0) return null;
    const subjSet = new Set(explanation.subject);
    return (
      explanation.candidates.find((kw) => subjSet.has(kw) && !LOOK_RESERVED.has(kw)) ??
      explanation.candidates.find((kw) => subjSet.has(kw)) ??
      null
    );
  }, [explanation]);

  const nameTokens = useMemo(
    () => explanation?.tokens.filter((t) => t.seg === 'name') ?? [],
    [explanation],
  );
  const descTokens = useMemo(
    () => explanation?.tokens.filter((t) => t.seg === 'desc') ?? [],
    [explanation],
  );

  const namePieces = useMemo(
    () => (evalInput.name.trim() ? buildSegmentPieces(evalInput.name.trim(), nameTokens) : []),
    [evalInput.name, nameTokens],
  );
  const descPieces = useMemo(
    () =>
      evalInput.desc.trim() && !explanation?.descSuppressed
        ? buildSegmentPieces(evalInput.desc.trim(), descTokens)
        : [],
    [evalInput.desc, descTokens, explanation?.descSuppressed],
  );

  const loadStatus: 'loading' | 'ready' | 'error' = loaded
    ? 'ready'
    : loadError
      ? 'error'
      : 'loading';

  const activeToken: MobTargetToken | null = useMemo(() => {
    if (!explanation || explanation.tokens.length === 0) return null;
    const idx = hoveredIdx ?? pinnedIdx;
    return explanation.tokens[idx] ?? explanation.tokens[0] ?? null;
  }, [explanation, hoveredIdx, pinnedIdx]);

  const activeTokenSegPos = useMemo(() => {
    if (!explanation || !activeToken) return 0;
    let count = 0;
    for (let i = 0; i <= activeToken.index; i++) {
      if (explanation.tokens[i].seg === activeToken.seg) count++;
    }
    return count;
  }, [explanation, activeToken]);

  const activeTokenExpansions = useMemo(() => {
    if (!explanation || !activeToken) return [];
    return Object.entries(explanation.expansionSource)
      .filter(([, src]) => src === activeToken.word)
      .map(([cand]) => cand);
  }, [explanation, activeToken]);

  return (
    <div className="mt-page">
      <div className="tool-header mt-header">
        <div style={{ minWidth: 0 }}>
          <h1 className="tool-title">
            <ToolIcon id="mob-target" size={22} />
            Aardwolf Mob-Targeting Neural Net
          </h1>
          <p className="tool-subtitle">
            Type a mob&apos;s short name or room description; a tiny neural net ranks the keywords
            to target it with.
          </p>

          <div
            className="mt-model-strip"
            role="status"
            aria-label="Model status"
            data-testid="mob-target-status"
          >
            <span className="mt-ms-item mt-ms-file">
              <i
                className={`mt-ms-dot${loadStatus === 'loading' ? ' loading' : loadStatus === 'error' ? ' error' : ''}`}
              />
              {loaded ? `${loaded.model.meta.id}.lua` : 'nn_mob_target.lua'}
            </span>
            {loadStatus === 'ready' && loaded ? (
              <>
                <span className="mt-ms-item">
                  <b>{loaded.model.meta.params.toLocaleString()}</b> params
                </span>
                <span className="mt-ms-item">
                  <b>{loaded.model.meta.fileKb.toFixed(1)} KB</b>
                </span>
                <span className="mt-ms-item">
                  Pure TS <span className="mt-muted">(No WASM)</span>
                </span>
                <span className="mt-ms-item">
                  <b>{explanation ? formatDurationMs(explanation.durationMs) : '— ms'}</b>
                </span>
                <span
                  className="mt-ms-item mt-ms-cached"
                  data-testid="mob-target-cache-status"
                >
                  <IconCheck size={13} />
                  {cacheSourceLabel(loaded.source)}
                </span>
                <button
                  type="button"
                  className="mt-ms-meta-btn"
                  aria-expanded={showMeta}
                  aria-controls="mt-model-meta"
                  onClick={() => setShowMeta((v) => !v)}
                >
                  nn-meta
                  <IconChevron size={11} />
                </button>
              </>
            ) : loadStatus === 'error' ? (
              <span className="mt-ms-item mt-ms-error">Model load failed</span>
            ) : (
              <span className="mt-ms-item">Loading pure-TS neural network…</span>
            )}
          </div>

          {loaded && showMeta && (
            <div className="mt-model-meta" id="mt-model-meta" data-testid="mob-target-meta">
              <span>
                runtime=<b>{loaded.model.meta.runtime}</b>
              </span>
              <span>
                regime=<b>{loaded.model.meta.regime}</b>
              </span>
              <span>
                d=<b>{loaded.model.meta.d}</b>
              </span>
              <span>
                h=<b>{loaded.model.meta.h}</b>
              </span>
              <span>
                h2=<b>{loaded.model.meta.h2}</b>
              </span>
              <span>
                k=<b>{loaded.model.meta.k}</b>
              </span>
              <span>
                vocab=<b>{loaded.model.meta.vocab}</b>
              </span>
              <span>
                non_emb=<b>{loaded.model.meta.nonEmb}</b>
              </span>
              <span>
                seed=<b>{loaded.model.meta.seed}</b>
              </span>
              <span>
                qbits=<b>{loaded.model.meta.qbits}</b>
              </span>
              {loaded.model.meta.built && (
                <span>
                  built=<b>{loaded.model.meta.built}</b>
                </span>
              )}
              {loaded.model.meta.bodySha && (
                <span>
                  sha=<b>{loaded.model.meta.bodySha}</b>
                </span>
              )}
              {loaded.model.meta.git && (
                <span>
                  git=<b>{loaded.model.meta.git}</b>
                </span>
              )}
              <span>
                τ=<b>{loaded.model.tau.toFixed(2)}</b> (EMIT_LOGIT=
                <b>{minus(loaded.model.emitLogit.toFixed(3))}</b>)
              </span>
            </div>
          )}
        </div>
      </div>

      {loadError && (
        <div className="alert alert-error row-between" role="alert">
          <span>Unable to load neural net weights: {loadError}</span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setRetryToken((t) => t + 1)}
          >
            Retry
          </button>
        </div>
      )}

      {/* Inputs Card */}
      <div className="card stack">
        <div className="row-between">
          <div className="row">
            <h2 className="mt-card-title">Mob input</h2>
            <span
              className={`badge mt-mode-pill${hasName && hasDesc ? ' badge-accent' : ''}`}
              title={`Which segments the net sees: name ${hasName ? 'yes' : 'no'}, description ${hasDesc ? 'yes' : 'no'}`}
              data-testid="mob-mode-pill"
            >
              <span className="mt-mode-dots" aria-hidden="true">
                <i className={hasName ? 'on' : ''} />
                <i className={hasDesc ? 'on' : ''} />
              </span>
              {modeLabel}
            </span>
          </div>
          <button
            type="button"
            className="btn btn-danger btn-sm"
            onClick={handleClear}
            disabled={!hasName && !hasDesc}
            data-testid="mob-clear-btn"
          >
            Clear
          </button>
        </div>

        <div>
          <span className="field-label">
            Sample mobs <span className="mt-opt">real Aardwolf golden cases</span>
          </span>
          <div className="mt-preset-row" role="group" aria-label="Sample mobs">
            {PRESETS.map((preset) => {
              const isActive = activePreset?.id === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`mt-preset-chip${isActive ? ' active' : ''}`}
                  aria-pressed={isActive}
                  data-testid={`mob-preset-${preset.id}`}
                  onClick={() => handlePresetClick(preset)}
                >
                  {preset.label}
                  <span className="mt-hint">{preset.hint}</span>
                </button>
              );
            })}
          </div>
        </div>

        {(activePreset || explanation?.descSuppressed) && (
          <div className="mt-preset-note">
            <IconInfo />
            <span>
              {activePreset ? (
                activePreset.note
              ) : (
                <>
                  Name and description are identical (case-insensitive), so the model suppresses the
                  duplicate description segment.
                </>
              )}
            </span>
          </div>
        )}

        <div className="mt-divider" />

        <div>
          <label className="field-label" htmlFor="mob-name-input">
            Mob Short Name <span className="mt-opt">optional</span>
          </label>
          <input
            ref={nameInputRef}
            id="mob-name-input"
            data-testid="mob-name-input"
            type="text"
            className="input"
            placeholder="e.g. A Citadel of Stone Cityguard"
            autoComplete="off"
            spellCheck={false}
            value={nameInput}
            onChange={(e) => handleNameChange(e.target.value)}
          />
        </div>

        <div>
          <label className="field-label" htmlFor="mob-desc-input">
            Mob Room Description <span className="mt-opt">optional</span>
          </label>
          <textarea
            id="mob-desc-input"
            data-testid="mob-desc-input"
            className="textarea mt-textarea"
            rows={2}
            placeholder="e.g. A dwarven minder stomps around, grunting and occasionally petting a dragon in a perfunctory way."
            spellCheck={false}
            value={descInput}
            onChange={(e) => handleDescChange(e.target.value)}
          />
        </div>
      </div>

      {/* Ranked Predictions Card */}
      <div className="card stack">
        <div className="row-between">
          <div className="row">
            <h2 className="mt-card-title">Keyword predictions</h2>
            {explanation && explanation.rankedEntries.length > 0 && (
              <span className="mt-muted" style={{ fontSize: 12.5 }}>
                showing {visibleRows.length} of {explanation.rankedEntries.length} · ranked by score
              </span>
            )}
          </div>
          <div className="row">
            <span
              className="badge mt-lat-pill"
              title="Pure-TypeScript forward pass inference time"
              data-testid="mob-target-latency"
            >
              <IconBolt />
              {explanation ? formatDurationMs(explanation.durationMs) : '— ms'}
            </span>
            <div className="segmented" role="group" aria-label="Number of predictions">
              <button
                type="button"
                className={topK === 5 ? 'active' : ''}
                onClick={() => setTopK(5)}
                data-testid="mob-topk-5"
              >
                Top 5
              </button>
              <button
                type="button"
                className={topK === 10 ? 'active' : ''}
                onClick={() => setTopK(10)}
                data-testid="mob-topk-10"
              >
                Top 10
              </button>
            </div>
          </div>
        </div>

        {loadStatus === 'loading' ? (
          <div className="route-loading" style={{ minHeight: 140 }}>
            <div className="spinner" />
            <span>Loading neural network weights…</span>
          </div>
        ) : loadStatus === 'error' ? (
          <div className="mt-empty-note" data-testid="mob-error-placeholder">
            <strong>Model unavailable</strong>
            Fix the error above and click Retry to run predictions.
          </div>
        ) : !explanation || explanation.rankedEntries.length === 0 ? (
          <div className="mt-empty-note" data-testid="mob-empty-state">
            <strong>Nothing to rank yet</strong>
            Type a mob name or room description, or pick a sample mob above.
          </div>
        ) : (
          <>
            <div className="mt-rk-list" style={tauPctStyle} data-testid="mob-rank-list">
              <div className="mt-rk-head">
                <span className="h-rank">#</span>
                <span className="h-kw">Keyword</span>
                <span className="h-badges">Role</span>
                <span className="mt-rk-scale">
                  <span className="s0">0</span>
                  <span className="stau">τ = {tauPctLabel}</span>
                  <span className="s100">100%</span>
                </span>
                <span className="h-pct">emit</span>
                <span className="h-score">score</span>
              </div>

              {visibleRows.map((row, idx) => {
                const prev = idx > 0 ? visibleRows[idx - 1] : null;
                const rowSection = row.emitted
                  ? 'emitted'
                  : row.clearsTau
                    ? 'above-unemitted'
                    : 'below';
                const prevSection = !prev
                  ? 'emitted'
                  : prev.emitted
                    ? 'emitted'
                    : prev.clearsTau
                      ? 'above-unemitted'
                      : 'below';
                const showAboveCut = rowSection === 'above-unemitted' && prevSection !== 'above-unemitted';
                const showBelowCut = rowSection === 'below' && prevSection !== 'below';
                const isLinked = hoveredWord === row.word;
                return (
                  <div key={`${row.keyword}-${row.kind}-${idx}`}>
                    {showAboveCut && (
                      <div className="mt-rk-cut" data-testid="mob-unemitted-divider">
                        <span>not emitted directly</span>
                      </div>
                    )}
                    {showBelowCut && (
                      <div className="mt-rk-cut" data-testid="mob-tau-divider">
                        <span>
                          below <span style={{ textTransform: 'none' }}>τ</span> · not emitted
                        </span>
                      </div>
                    )}
                    <div
                      className={`mt-rk-row k-${row.kind}${isLinked ? ' linked' : ''}`}
                      data-testid="mob-rank-row"
                      data-keyword={row.keyword}
                      data-word={row.word}
                      onClick={() => setPinnedIdx(row.tokenIndex)}
                      onMouseEnter={() => setHoveredWord(row.word)}
                      onMouseLeave={() => setHoveredWord(null)}
                    >
                      <span className="mt-rk-rank">#{idx + 1}</span>
                      <span className="mt-rk-kw">
                        <button
                          type="button"
                          className="mt-kw-btn"
                          data-testid={`mob-rank-pin-${row.keyword}`}
                          title={`Inspect token “${row.word}”`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setPinnedIdx(row.tokenIndex);
                          }}
                          onFocus={() => setHoveredWord(row.word)}
                          onBlur={() => setHoveredWord(null)}
                        >
                          <code className="mt-kw-chip">{row.keyword}</code>
                        </button>
                        <InlineCopyButton
                          text={row.keyword}
                          label={`“${row.keyword}”`}
                          testId={`mob-rank-copy-${row.keyword}`}
                        />
                      </span>
                      <span className="mt-rk-badges">
                        {row.kind === 'primary' && (
                          <span
                            className="badge badge-success"
                            title={`emit_prob clears τ = ${tauPctLabel}`}
                          >
                            primary
                          </span>
                        )}
                        {row.kind === 'expansion' && (
                          <span
                            className="badge badge-accent"
                            title={`Deterministic ROM-safe variant of ${row.sourceWord}; inherits its confidence`}
                          >
                            expansion <span className="mt-src">← {row.sourceWord}</span>
                          </span>
                        )}
                        {row.kind === 'weak' && (
                          <span
                            className="badge badge-warning"
                            title="Weak compound: emitted, but ranked after its stem"
                          >
                            weak
                          </span>
                        )}
                        {row.kind === 'expanded-source' && (
                          <span
                            className="badge badge-accent"
                            title={`Cleared τ and expanded to ${row.expandedTo.join(', ')}`}
                          >
                            expanded <span className="mt-src">→ {row.expandedTo.join(', ')}</span>
                          </span>
                        )}
                        {row.kind === 'below' && row.clearsTau && (
                          <span
                            className="badge"
                            title="Cleared τ, but omitted by the top-5 emission cap"
                          >
                            capped
                          </span>
                        )}
                        {row.subject && (
                          <span
                            className="badge badge-subject"
                            title={`Subject token — usable as a room-roster ordinal: 2.${row.keyword}`}
                          >
                            subject
                          </span>
                        )}
                        {row.reserved && (
                          <span
                            className="badge badge-danger"
                            title="Aardwolf LOOK_RESERVED command word — filtered by Core targeting"
                          >
                            reserved
                          </span>
                        )}
                      </span>
                      <span className="mt-rk-bar">
                        <span className="mt-track">
                          <span
                            className="mt-fill"
                            style={{ width: `${(row.emitProb * 100).toFixed(2)}%` }}
                          />
                        </span>
                      </span>
                      <span className="mt-rk-pct">{formatPct1(row.emitProb)}</span>
                      <span className="mt-rk-score" title="rank score">
                        {minus(row.score.toFixed(2))}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="mt-rk-foot" data-testid="mob-command-footer">
              {bestTargetKw && (
                <span className="mt-rk-cmd">
                  Target it <code>kill {bestTargetKw}</code>
                  <InlineCopyButton text={`kill ${bestTargetKw}`} label={`“kill ${bestTargetKw}”`} />
                </span>
              )}
              {ordinalTargetKw && (
                <span className="mt-rk-cmd">
                  2nd in room <code>kill 2.{ordinalTargetKw}</code>
                  <InlineCopyButton
                    text={`kill 2.${ordinalTargetKw}`}
                    label={`“kill 2.${ordinalTargetKw}”`}
                  />
                </span>
              )}
              <span className="mt-rk-sum">
                {emittedCount} emitted · {explanation.tokens.length} tokens · EMIT_LOGIT{' '}
                {minus(loaded!.model.emitLogit.toFixed(3))}
              </span>
            </div>
          </>
        )}
      </div>

      {/* Per-Token Heatmap Card */}
      <div className="card stack">
        <div className="row-between">
          <div className="row">
            <h2 className="mt-card-title">Per-token breakdown</h2>
            <span className="badge mono" style={{ fontSize: 11.5, fontWeight: 500 }}>
              M.explain()
            </span>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            aria-expanded={showTable}
            aria-controls="mt-tok-table-wrap"
            disabled={!explanation || explanation.tokens.length === 0}
            onClick={() => setShowTable((v) => !v)}
            data-testid="mob-token-table-toggle"
          >
            <span>{showTable ? 'Hide token table' : 'Show token table'}</span>
            <IconChevron className="mt-chev" size={13} />
          </button>
        </div>

        {loadStatus === 'loading' ? (
          <div className="route-loading" style={{ minHeight: 100 }}>
            <div className="spinner" />
            <span>Preparing per-token attention…</span>
          </div>
        ) : loadStatus === 'error' ? (
          <div className="mt-empty-note">
            <strong>Model unavailable</strong>
            Per-token attention will appear once the model loads.
          </div>
        ) : !explanation || explanation.tokens.length === 0 ? (
          <div className="mt-empty-note">
            <strong>Nothing to inspect yet</strong>
            Type a mob name or room description, or pick a sample mob above.
          </div>
        ) : (
          <div className="stack" style={{ gap: 12 }}>
            <div className="mt-heat" data-testid="mob-heatmap">
              <span className="mt-seg-label">Name</span>
              <div className="mt-seg-text">
                {!evalInput.name.trim() ? (
                  <span className="mt-seg-empty">— not provided</span>
                ) : (
                  namePieces.map((piece, i) => {
                    if (piece.type === 'text') return <span key={i}>{piece.text}</span>;
                    if (piece.type === 'punct') {
                      return (
                        <span key={i} className="mt-punct">
                          {piece.text}
                        </span>
                      );
                    }
                    const t = piece.token;
                    const alpha = t.emitProb < 0.005 ? 0 : 0.06 + t.emitProb * 0.32;
                    return (
                      <button
                        key={i}
                        type="button"
                        className={`mt-tok${t.emitted ? ' emit' : ''}${t.isSubject ? ' subj' : ''}${hoveredWord === t.word ? ' linked' : ''}${pinnedIdx === t.index ? ' pinned' : ''}`}
                        style={{ '--a': alpha.toFixed(3) } as CSSProperties}
                        data-testid={`mob-tok-${t.index}`}
                        data-word={t.word}
                        title={`emit ${formatPctExact(t.emitProb)} · subj ${formatPctExact(t.subjProb)} · score ${t.score.toFixed(2)}`}
                        onClick={() => setPinnedIdx(t.index)}
                        onMouseEnter={() => {
                          setHoveredIdx(t.index);
                          setHoveredWord(t.word);
                        }}
                        onMouseLeave={() => {
                          setHoveredIdx(null);
                          setHoveredWord(null);
                        }}
                        onFocus={() => {
                          setHoveredIdx(t.index);
                          setHoveredWord(t.word);
                        }}
                        onBlur={() => {
                          setHoveredIdx(null);
                          setHoveredWord(null);
                        }}
                      >
                        {piece.text}
                      </button>
                    );
                  })
                )}
              </div>

              <span className="mt-seg-label">Desc</span>
              <div className="mt-seg-text">
                {!evalInput.desc.trim() ? (
                  <span className="mt-seg-empty">— not provided</span>
                ) : explanation.descSuppressed ? (
                  <span className="mt-seg-empty">— identical to Name (suppressed by model)</span>
                ) : (
                  descPieces.map((piece, i) => {
                    if (piece.type === 'text') return <span key={i}>{piece.text}</span>;
                    if (piece.type === 'punct') {
                      return (
                        <span key={i} className="mt-punct">
                          {piece.text}
                        </span>
                      );
                    }
                    const t = piece.token;
                    const alpha = t.emitProb < 0.005 ? 0 : 0.06 + t.emitProb * 0.32;
                    return (
                      <button
                        key={i}
                        type="button"
                        className={`mt-tok${t.emitted ? ' emit' : ''}${t.isSubject ? ' subj' : ''}${hoveredWord === t.word ? ' linked' : ''}${pinnedIdx === t.index ? ' pinned' : ''}`}
                        style={{ '--a': alpha.toFixed(3) } as CSSProperties}
                        data-testid={`mob-tok-${t.index}`}
                        data-word={t.word}
                        title={`emit ${formatPctExact(t.emitProb)} · subj ${formatPctExact(t.subjProb)} · score ${t.score.toFixed(2)}`}
                        onClick={() => setPinnedIdx(t.index)}
                        onMouseEnter={() => {
                          setHoveredIdx(t.index);
                          setHoveredWord(t.word);
                        }}
                        onMouseLeave={() => {
                          setHoveredIdx(null);
                          setHoveredWord(null);
                        }}
                        onFocus={() => {
                          setHoveredIdx(t.index);
                          setHoveredWord(t.word);
                        }}
                        onBlur={() => {
                          setHoveredIdx(null);
                          setHoveredWord(null);
                        }}
                      >
                        {piece.text}
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            <div className="mt-heat-legend">
              <span className="mt-lg">
                <i className="mt-lg-grad" />
                fill = emit_prob
              </span>
              <span className="mt-lg">
                <i className="mt-lg-emit" />
                outlined = clears τ
              </span>
              <span className="mt-lg">
                <i className="mt-lg-subj" />
                underline = subject token
              </span>
              <span className="mt-lg" style={{ marginLeft: 'auto' }}>
                Hover to peek · click to pin
              </span>
            </div>

            {activeToken && (
              <div
                className="mt-inspector"
                style={tauPctStyle}
                aria-live="polite"
                data-testid="mob-token-inspector"
              >
                <div className="mt-insp-id">
                  <code className="mt-kw-chip" data-testid="mob-inspector-token">
                    {activeToken.raw}
                  </code>
                  <span className="mt-insp-meta">
                    {activeToken.seg} · token {activeTokenSegPos}
                    {activeToken.raw !== activeToken.word ? ` · → ${activeToken.word}` : ''}
                  </span>
                </div>

                <div className="mt-metric">
                  <span className="mt-m-label">emit_prob</span>
                  <span className="mt-m-val">
                    {formatPctExact(activeToken.emitProb)}
                    <span className={`mt-mini${activeToken.emitted ? '' : ' gray'}`}>
                      <span className="mt-track">
                        <span
                          className="mt-fill"
                          style={{ width: `${(activeToken.emitProb * 100).toFixed(2)}%` }}
                        />
                      </span>
                    </span>
                  </span>
                </div>

                <div className="mt-metric">
                  <span className="mt-m-label">subj_prob</span>
                  <span className="mt-m-val">
                    {formatPctExact(activeToken.subjProb)}
                    <span className="mt-mini purple">
                      <span className="mt-track">
                        <span
                          className="mt-fill"
                          style={{ width: `${(activeToken.subjProb * 100).toFixed(2)}%` }}
                        />
                      </span>
                    </span>
                  </span>
                </div>

                <div className="mt-metric">
                  <span className="mt-m-label">score</span>
                  <span className="mt-m-val">{minus(activeToken.score.toFixed(3))}</span>
                </div>

                <div className="mt-metric">
                  <span className="mt-m-label">emit_logit</span>
                  <span className="mt-m-val">{minus(activeToken.emitLogit.toFixed(3))}</span>
                </div>

                <div className="mt-insp-verdict">
                  {activeToken.emitted ? (
                    <span className="badge badge-success">emitted</span>
                  ) : (
                    <span className="badge">not emitted</span>
                  )}
                  {activeToken.isWeak && <span className="badge badge-warning">weak</span>}
                  {activeToken.isSubject && <span className="badge badge-subject">subject</span>}
                  {activeToken.isReserved && <span className="badge badge-danger">reserved</span>}
                  {activeTokenExpansions.map((cand) => (
                    <span key={cand} className="badge badge-accent">
                      → <span className="mt-src">{cand}</span>
                    </span>
                  ))}
                  {(() => {
                    const delta = (activeToken.emitProb - tau) * 100;
                    return (
                      <span className="mt-insp-delta">
                        {delta >= 0 ? '+' : '−'}
                        {Math.abs(delta).toFixed(1)} pts vs τ
                      </span>
                    );
                  })()}
                </div>
              </div>
            )}

            {showTable && (
              <div
                className="data-table-wrap mt-table-wrap"
                id="mt-tok-table-wrap"
                data-testid="mob-token-table"
              >
                <table className="data-table mt-table">
                  <thead>
                    <tr>
                      <th className="num">#</th>
                      <th>seg</th>
                      <th>raw</th>
                      <th>word</th>
                      <th className="num">emit_logit</th>
                      <th className="num">emit_prob</th>
                      <th className="num">subj_prob</th>
                      <th className="num">score</th>
                    </tr>
                  </thead>
                  <tbody>
                    {explanation.tokens.map((t) => (
                      <tr
                        key={t.index}
                        tabIndex={0}
                        aria-selected={t.index === pinnedIdx}
                        className={t.index === pinnedIdx ? 'pinned' : undefined}
                        onClick={() => setPinnedIdx(t.index)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setPinnedIdx(t.index);
                          }
                        }}
                      >
                        <td className="num dim">{t.index + 1}</td>
                        <td className="dim">{t.seg}</td>
                        <td>{t.raw}</td>
                        <td>{t.word}</td>
                        <td className="num">{minus(t.emitLogit.toFixed(3))}</td>
                        <td className={`num${t.emitted ? ' hit' : t.emitProb < 0.005 ? ' dim' : ''}`}>
                          {formatProb(t.emitProb)}
                        </td>
                        <td
                          className={`num${t.isSubject ? ' subjhit' : t.subjProb < 0.005 ? ' dim' : ''}`}
                        >
                          {formatProb(t.subjProb)}
                        </td>
                        <td className="num">{minus(t.score.toFixed(3))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
