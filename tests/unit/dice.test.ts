import { describe, expect, it } from 'vitest';
import {
  DICE_BIT_MAP,
  convertDiceRolls,
  formatBits,
  sanitizeDiceInput,
  type DieFace,
} from '../../src/lib/dice';

describe('dice rolls to binary', () => {
  it('maps faces 1 through 6 with exact prefix-free encoding', () => {
    expect(DICE_BIT_MAP).toEqual({
      '1': '0',
      '2': '1',
      '3': '00',
      '4': '01',
      '5': '10',
      '6': '11',
    });

    const res = convertDiceRolls(['1', '2', '3', '4', '5', '6']);
    // 0 + 1 + 00 + 01 + 10 + 11 = 0100011011 (10 bits)
    expect(res.bits).toBe('0100011011');
    expect(res.rollCount).toBe(6);
    expect(res.bitCount).toBe(10);
    expect(res.completeByteCount).toBe(1);
    expect(res.hex).toBe('46'); // 01000110 = 0x46
    expect(res.base64).toBe('Rg=='); // 0x46 = 'F'
    expect(res.trailingBits).toBe('11');
  });

  it('sanitizes whitespace and counts non-1-6 ignored characters', () => {
    const parsed = sanitizeDiceInput('1 2\n3\t4 789abc 56');
    expect(parsed.rolls).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(parsed.ignoredCount).toBe(6); // 7,8,9,a,b,c
  });

  it('never zero-pads trailing bits into hex or base64', () => {
    const res = convertDiceRolls(['6', '6', '6']); // 111111 (6 bits)
    expect(res.bitCount).toBe(6);
    expect(res.completeByteCount).toBe(0);
    expect(res.hex).toBe('');
    expect(res.base64).toBe('');
    expect(res.trailingBits).toBe('111111');
  });

  it('computes multi-byte hex and base64 accurately', () => {
    // 0xAB = 10101011 -> 5, 5, 5, 6
    // 0xCD = 11001101 -> 6, 3, 6, 4
    const rolls: DieFace[] = ['5', '5', '5', '6', '6', '3', '6', '4'];
    const res = convertDiceRolls(rolls);
    expect(res.bits).toBe('1010101111001101');
    expect(res.completeByteCount).toBe(2);
    expect(res.trailingBits).toBe('');
    expect(res.hex).toBe('abcd');
    expect(res.base64).toBe('q80=');
  });

  it('formats bit groups cleanly', () => {
    expect(formatBits('0100011011', 0)).toBe('0100011011');
    expect(formatBits('0100011011', 4)).toBe('0100 0110 11');
    expect(formatBits('0100011011', 8)).toBe('01000110 11');
  });
});
