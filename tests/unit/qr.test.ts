import { describe, expect, it } from 'vitest';
import { generateQr, type QrEcc } from '../../src/lib/qr';

describe('QR code generation', () => {
  it('generates SVG and boolean matrix across all ECC levels', () => {
    const levels: QrEcc[] = ['low', 'medium', 'quartile', 'high'];
    for (const ecc of levels) {
      const res = generateQr('https://realbeepmcjeep.github.io/rbmj-tools/', {
        ecc,
        border: 4,
      });
      expect(res.svg).toContain('<svg');
      expect(res.svg).toContain('</svg>');
      expect(res.matrix.length).toBeGreaterThan(21);
      expect(res.matrix.length).toBe(res.moduleCount);
      expect(res.matrix[0].length).toBe(res.moduleCount);
    }
  });

  it('respects quiet zone border size', () => {
    const b0 = generateQr('hello', { ecc: 'low', border: 0 });
    const b4 = generateQr('hello', { ecc: 'low', border: 4 });
    expect(b4.moduleCount).toBe(b0.moduleCount + 8);
  });

  it('throws cleanly when payload exceeds QR max capacity', () => {
    const huge = 'A'.repeat(5000);
    expect(() => generateQr(huge, { ecc: 'high', border: 2 })).toThrow();
  });
});
