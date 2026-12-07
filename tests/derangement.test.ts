import { describe, expect, it } from 'vitest';
import {
  createAllocations,
  DrawError,
  isValidAllocation,
  randomDerangement,
  secureRandomInt,
  shuffle,
} from '@shared/derangement.ts';

const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}`);

describe('secureRandomInt', () => {
  it('stays in range and covers every value', () => {
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      const v = secureRandomInt(7);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(7);
      seen.add(v);
    }
    expect(seen.size).toBe(7);
  });

  it('rejects invalid bounds', () => {
    expect(() => secureRandomInt(0)).toThrow(RangeError);
    expect(() => secureRandomInt(1.5)).toThrow(RangeError);
  });
});

describe('createAllocations', () => {
  it('two participants always swap', () => {
    for (let i = 0; i < 200; i++) {
      const pairs = createAllocations(ids(2));
      expect(pairs).toEqual([
        { giver_id: 'p1', recipient_id: 'p2' },
        { giver_id: 'p2', recipient_id: 'p1' },
      ]);
    }
  });

  it.each([3, 5, 7, 9, 11, 13, 25, 51, 101])('odd count %i: valid every time', (n) => {
    for (let i = 0; i < 300; i++) expect(isValidAllocation(ids(n), createAllocations(ids(n)))).toBe(true);
  });

  it.each([4, 6, 8, 10, 12, 24, 50, 100])('even count %i: valid every time', (n) => {
    for (let i = 0; i < 300; i++) expect(isValidAllocation(ids(n), createAllocations(ids(n)))).toBe(true);
  });

  it('nobody draws themselves, everyone gives once and receives once (n = 2..40)', () => {
    for (let n = 2; n <= 40; n++) {
      const list = ids(n);
      const pairs = createAllocations(list);
      expect(pairs).toHaveLength(n);
      expect(new Set(pairs.map((p) => p.giver_id)).size).toBe(n);
      expect(new Set(pairs.map((p) => p.recipient_id)).size).toBe(n);
      for (const p of pairs) expect(p.giver_id).not.toBe(p.recipient_id);
    }
  });

  it('requires at least two participants', () => {
    expect(() => createAllocations([])).toThrow(DrawError);
    expect(() => createAllocations(['solo'])).toThrow(DrawError);
  });

  it('rejects duplicate ids', () => {
    expect(() => createAllocations(['a', 'b', 'a'])).toThrow(DrawError);
  });

  it('is uniform over all derangements (n = 4 has 9, chi-square test)', () => {
    const trials = 45000;
    const counts = new Map<string, number>();
    for (let i = 0; i < trials; i++) {
      const key = randomDerangement(4).join('');
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    expect(counts.size).toBe(9);
    const expected = trials / 9;
    const chiSquare = [...counts.values()].reduce((sum, c) => sum + (c - expected) ** 2 / expected, 0);
    // 8 degrees of freedom. A biased draw lands far above this; a fair one
    // exceeds it about once in a million runs (p = 1e-6 critical value 42.7).
    expect(chiSquare).toBeLessThan(42.7);
  });

  it('is uniform for an odd count too (n = 5 has 44 derangements)', () => {
    const trials = 44000;
    const counts = new Map<string, number>();
    for (let i = 0; i < trials; i++) {
      const key = randomDerangement(5).join('');
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    expect(counts.size).toBe(44);
    const expected = trials / 44;
    const chiSquare = [...counts.values()].reduce((sum, c) => sum + (c - expected) ** 2 / expected, 0);
    // 43 degrees of freedom: p = 1e-6 critical value is 102.2.
    expect(chiSquare).toBeLessThan(102.2);
  });

  it('includes mutual pairs as often as chance dictates (no hidden bias against them)', () => {
    // For n = 4, 3 of the 9 derangements are two mutual swaps.
    let mutual = 0;
    const trials = 9000;
    for (let i = 0; i < trials; i++) {
      const p = randomDerangement(4);
      if (p.every((v, idx) => p[v] === idx)) mutual++;
    }
    expect(mutual / trials).toBeGreaterThan(0.3);
    expect(mutual / trials).toBeLessThan(0.37);
  });
});

describe('shuffle', () => {
  it('returns a permutation without mutating the input', () => {
    const input = ids(10);
    const copy = [...input];
    const out = shuffle(input);
    expect(input).toEqual(copy);
    expect([...out].sort()).toEqual([...input].sort());
  });
});

describe('isValidAllocation', () => {
  it('catches self-assignment, missing people and double recipients', () => {
    const list = ids(3);
    expect(isValidAllocation(list, [{ giver_id: 'p1', recipient_id: 'p1' }, { giver_id: 'p2', recipient_id: 'p3' }, { giver_id: 'p3', recipient_id: 'p2' }])).toBe(false);
    expect(isValidAllocation(list, [{ giver_id: 'p1', recipient_id: 'p2' }, { giver_id: 'p2', recipient_id: 'p1' }])).toBe(false);
    expect(isValidAllocation(list, [{ giver_id: 'p1', recipient_id: 'p2' }, { giver_id: 'p2', recipient_id: 'p3' }, { giver_id: 'p3', recipient_id: 'p2' }])).toBe(false);
    expect(isValidAllocation(list, [{ giver_id: 'p1', recipient_id: 'p2' }, { giver_id: 'p2', recipient_id: 'p3' }, { giver_id: 'p3', recipient_id: 'p1' }])).toBe(true);
  });
});
