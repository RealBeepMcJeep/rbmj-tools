/**
 * Dice Rolls -> Unbiased Binary mapping:
 * 1 -> 0
 * 2 -> 1
 * 3 -> 00
 * 4 -> 01
 * 5 -> 10
 * 6 -> 11
 */

import { bytesToBase64 } from './base64';

export type DieFace = '1' | '2' | '3' | '4' | '5' | '6';

export const DICE_BIT_MAP: Record<DieFace, string> = {
  '1': '0',
  '2': '1',
  '3': '00',
  '4': '01',
  '5': '10',
  '6': '11',
};

export interface DiceSanitizeResult {
  rolls: DieFace[];
  ignoredCount: number;
}

export interface DiceConversionResult {
  rolls: DieFace[];
  rollCount: number;
  bits: string;
  bitCount: number;
  bitsPerRoll: number;
  completeBytes: Uint8Array;
  completeByteCount: number;
  trailingBits: string;
  hex: string;
  base64: string;
}

export function sanitizeDiceInput(raw: string): DiceSanitizeResult {
  const rolls: DieFace[] = [];
  let ignoredCount = 0;
  for (const ch of raw) {
    if (ch >= '1' && ch <= '6') {
      rolls.push(ch as DieFace);
    } else if (!/\s/.test(ch)) {
      ignoredCount++;
    }
  }
  return { rolls, ignoredCount };
}

export function formatBits(bits: string, groupSize: 0 | 4 | 8): string {
  if (!bits || groupSize === 0) return bits;
  const groups: string[] = [];
  for (let i = 0; i < bits.length; i += groupSize) {
    groups.push(bits.slice(i, i + groupSize));
  }
  return groups.join(' ');
}

export function convertDiceRolls(rolls: DieFace[]): DiceConversionResult {
  let bits = '';
  for (const r of rolls) {
    bits += DICE_BIT_MAP[r];
  }

  const bitCount = bits.length;
  const rollCount = rolls.length;
  const bitsPerRoll = rollCount > 0 ? bitCount / rollCount : 0;

  const completeByteCount = Math.floor(bitCount / 8);
  const completeBytes = new Uint8Array(completeByteCount);
  let hex = '';
  for (let i = 0; i < completeByteCount; i++) {
    const byteStr = bits.slice(i * 8, i * 8 + 8);
    const val = parseInt(byteStr, 2);
    completeBytes[i] = val;
    hex += val.toString(16).padStart(2, '0');
  }

  const trailingBits = bits.slice(completeByteCount * 8);
  const base64 = completeByteCount > 0 ? bytesToBase64(completeBytes) : '';

  return {
    rolls,
    rollCount,
    bits,
    bitCount,
    bitsPerRoll,
    completeBytes,
    completeByteCount,
    trailingBits,
    hex,
    base64,
  };
}
