import { useMemo, useState } from 'react';
import { CopyButton } from '../components/CopyButton';
import { ToolIcon } from '../components/Icons';
import {
  DICE_BIT_MAP,
  convertDiceRolls,
  formatBits,
  sanitizeDiceInput,
  type DieFace,
} from '../lib/dice';

const FACES: DieFace[] = ['1', '2', '3', '4', '5', '6'];

function DiePips({ face }: { face: DieFace }) {
  const coords: Record<DieFace, Array<[number, number]>> = {
    '1': [[12, 12]],
    '2': [
      [7, 7],
      [17, 17],
    ],
    '3': [
      [7, 7],
      [12, 12],
      [17, 17],
    ],
    '4': [
      [7, 7],
      [17, 7],
      [7, 17],
      [17, 17],
    ],
    '5': [
      [7, 7],
      [17, 7],
      [12, 12],
      [7, 17],
      [17, 17],
    ],
    '6': [
      [7, 6.5],
      [17, 6.5],
      [7, 12],
      [17, 12],
      [7, 17.5],
      [17, 17.5],
    ],
  };

  return (
    <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true">
      <rect
        x="2"
        y="2"
        width="20"
        height="20"
        rx="4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      {coords[face].map(([cx, cy], i) => (
        <circle key={i} cx={cx} cy={cy} r="1.8" fill="currentColor" />
      ))}
    </svg>
  );
}

export default function DiceTool() {
  const [rolls, setRolls] = useState<DieFace[]>([]);
  const [ignoredNotice, setIgnoredNotice] = useState<number>(0);
  const [bitGroup, setBitGroup] = useState<0 | 4 | 8>(8);

  const result = useMemo(() => convertDiceRolls(rolls), [rolls]);
  const formattedBits = useMemo(() => formatBits(result.bits, bitGroup), [result.bits, bitGroup]);

  const appendFace = (face: DieFace) => {
    setRolls((prev) => [...prev, face]);
    setIgnoredNotice(0);
  };

  const handleTextChange = (raw: string) => {
    const parsed = sanitizeDiceInput(raw);
    setRolls(parsed.rolls);
    setIgnoredNotice(parsed.ignoredCount);
  };

  const pct128 = Math.min(100, (result.bitCount / 128) * 100);
  const pct256 = Math.min(100, (result.bitCount / 256) * 100);

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="tool-header">
        <div>
          <h1 className="tool-title">
            <ToolIcon id="dice" size={22} />
            Dice Rolls ⇒ Unbiased Binary
          </h1>
          <p className="tool-subtitle">
            Prefix-free unbiased d6 extraction: 1→0, 2→1, 3→00, 4→01, 5→10, 6→11 (expected 1.667
            bits/roll).
          </p>
        </div>
      </div>

      <div className="card stack">
        <div className="dice-grid">
          {FACES.map((face) => (
            <button
              key={face}
              type="button"
              className="die-btn"
              data-testid={`die-btn-${face}`}
              onClick={() => appendFace(face)}
              aria-label={`Roll ${face}, maps to ${DICE_BIT_MAP[face]}`}
            >
              <DiePips face={face} />
              <span className="die-face-num">{face}</span>
              <span className="die-bits">
                {face} → {DICE_BIT_MAP[face]}
              </span>
            </button>
          ))}
        </div>

        <div>
          <div className="row-between" style={{ marginBottom: 6 }}>
            <label htmlFor="dice-sequence-input" className="field-label" style={{ margin: 0 }}>
              Roll Sequence (type or paste digits 1–6)
            </label>
            <div className="row">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={rolls.length === 0}
                onClick={() => setRolls((prev) => prev.slice(0, -1))}
              >
                Undo / Backspace
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                disabled={rolls.length === 0}
                onClick={() => {
                  setRolls([]);
                  setIgnoredNotice(0);
                }}
              >
                Clear
              </button>
            </div>
          </div>
          <textarea
            id="dice-sequence-input"
            className="textarea mono"
            rows={3}
            value={rolls.join('')}
            onChange={(e) => handleTextChange(e.target.value)}
            placeholder="Type digits 1-6 or tap the dice buttons above..."
          />
          {ignoredNotice > 0 && (
            <div className="alert alert-warning" style={{ marginTop: 8 }}>
              Ignored {ignoredNotice} character{ignoredNotice === 1 ? '' : 's'} outside 1–6.
            </div>
          )}
        </div>
      </div>

      <div className="card stack">
        <div className="grid-3">
          <div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Rolls</div>
            <div style={{ fontSize: 22, fontWeight: 700 }} data-testid="dice-roll-count">
              {result.rollCount}
            </div>
          </div>
          <div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Unbiased Bits</div>
            <div style={{ fontSize: 22, fontWeight: 700 }} data-testid="dice-bit-count">
              {result.bitCount}
            </div>
          </div>
          <div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Bits / Roll</div>
            <div style={{ fontSize: 22, fontWeight: 700 }}>
              {result.rollCount > 0 ? result.bitsPerRoll.toFixed(3) : '—'}
            </div>
          </div>
        </div>

        <div className="grid-2">
          <div>
            <div className="row-between" style={{ fontSize: 12, marginBottom: 4 }}>
              <span>128-bit Security Milestone</span>
              <span className="mono">{Math.min(result.bitCount, 128)} / 128 bits</span>
            </div>
            <div className="progress-track">
              <div
                className={`progress-fill${result.bitCount >= 128 ? ' complete' : ''}`}
                style={{ width: `${pct128}%` }}
              />
            </div>
          </div>
          <div>
            <div className="row-between" style={{ fontSize: 12, marginBottom: 4 }}>
              <span>256-bit Security Milestone</span>
              <span className="mono">{Math.min(result.bitCount, 256)} / 256 bits</span>
            </div>
            <div className="progress-track">
              <div
                className={`progress-fill${result.bitCount >= 256 ? ' complete' : ''}`}
                style={{ width: `${pct256}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      <div className="card stack">
        <div>
          <div className="row-between" style={{ marginBottom: 6 }}>
            <span className="field-label" style={{ margin: 0 }}>
              Binary Output
            </span>
            <div className="row">
              <div className="segmented" role="group" aria-label="Binary grouping">
                <button
                  type="button"
                  className={bitGroup === 0 ? 'active' : ''}
                  onClick={() => setBitGroup(0)}
                >
                  Raw
                </button>
                <button
                  type="button"
                  className={bitGroup === 4 ? 'active' : ''}
                  onClick={() => setBitGroup(4)}
                >
                  4-bit
                </button>
                <button
                  type="button"
                  className={bitGroup === 8 ? 'active' : ''}
                  onClick={() => setBitGroup(8)}
                >
                  8-bit
                </button>
              </div>
              <CopyButton text={formattedBits} />
            </div>
          </div>
          <textarea
            readOnly
            className="textarea mono"
            rows={3}
            data-testid="dice-binary-output"
            value={formattedBits}
            placeholder="Binary bits appear here..."
            aria-label="Binary output"
          />
        </div>

        <div className="grid-2">
          <div>
            <div className="row-between" style={{ marginBottom: 6 }}>
              <span className="field-label" style={{ margin: 0 }}>
                Hex ({result.completeByteCount} complete bytes)
              </span>
              <CopyButton text={result.hex} />
            </div>
            <input
              type="text"
              readOnly
              className="input mono"
              data-testid="dice-hex-output"
              value={result.hex}
              placeholder="Roll at least 8 bits for hex..."
              aria-label="Hex output"
            />
          </div>

          <div>
            <div className="row-between" style={{ marginBottom: 6 }}>
              <span className="field-label" style={{ margin: 0 }}>
                Base64 ({result.completeByteCount} complete bytes)
              </span>
              <CopyButton text={result.base64} />
            </div>
            <input
              type="text"
              readOnly
              className="input mono"
              data-testid="dice-base64-output"
              value={result.base64}
              placeholder="Roll at least 8 bits for Base64..."
              aria-label="Base64 output"
            />
          </div>
        </div>

        {result.trailingBits.length > 0 && (
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
            Remaining trailing bits (not zero-padded into Hex/Base64):{' '}
            <code className="mono" style={{ color: 'var(--accent)' }}>
              {result.trailingBits}
            </code>{' '}
            ({result.trailingBits.length} of 8 bits toward next byte)
          </div>
        )}
      </div>
    </div>
  );
}
