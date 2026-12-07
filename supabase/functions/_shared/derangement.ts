// Random derangement (a permutation with no fixed points) used for the draw.
//
// Method: shuffle with Fisher–Yates using a cryptographically secure, unbiased
// random source, and reject any shuffle where someone draws themselves.
// A uniform random permutation conditioned on "no fixed points" is a uniform
// random derangement, so every valid allocation is equally likely. About
// 1 in e (~37%) of shuffles are derangements, so ~2.7 attempts are needed on
// average; the attempt cap below is never reached in practice (for n = 2 the
// chance of 200 consecutive failures is 2^-200).
//
// Pure TypeScript: runs in Deno (Edge Functions) and Node (tests).

export type RandomInt = (maxExclusive: number) => number;

export interface Allocation<T extends string = string> {
  giver_id: T;
  recipient_id: T;
}

export class DrawError extends Error {
  constructor(public readonly code: 'NOT_ENOUGH_PARTICIPANTS' | 'DUPLICATE_PARTICIPANT' | 'NO_DERANGEMENT_FOUND') {
    super(code);
    this.name = 'DrawError';
  }
}

const UINT32_RANGE = 2 ** 32;
const MAX_ATTEMPTS = 200;

/** Unbiased secure integer in [0, maxExclusive) using rejection sampling. */
export function secureRandomInt(maxExclusive: number): number {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 0 || maxExclusive > UINT32_RANGE) {
    throw new RangeError(`maxExclusive must be an integer in 1..2^32, got ${maxExclusive}`);
  }
  const limit = UINT32_RANGE - (UINT32_RANGE % maxExclusive);
  const buffer = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buffer);
    if (buffer[0] < limit) return buffer[0] % maxExclusive;
  }
}

/** Fisher–Yates shuffle. Returns a new array. */
export function shuffle<T>(items: readonly T[], randomInt: RandomInt = secureRandomInt): T[] {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/** Returns a permutation p of 0..n-1 where p[i] !== i for every i. */
export function randomDerangement(n: number, randomInt: RandomInt = secureRandomInt): number[] {
  if (!Number.isInteger(n) || n < 2) throw new DrawError('NOT_ENOUGH_PARTICIPANTS');
  const indices = Array.from({ length: n }, (_, i) => i);
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const p = shuffle(indices, randomInt);
    if (p.every((value, index) => value !== index)) return p;
  }
  throw new DrawError('NO_DERANGEMENT_FOUND');
}

/** Pairs every participant with exactly one recipient who is not themselves. */
export function createAllocations<T extends string>(
  participantIds: readonly T[],
  randomInt: RandomInt = secureRandomInt,
): Allocation<T>[] {
  if (participantIds.length < 2) throw new DrawError('NOT_ENOUGH_PARTICIPANTS');
  if (new Set(participantIds).size !== participantIds.length) throw new DrawError('DUPLICATE_PARTICIPANT');
  const p = randomDerangement(participantIds.length, randomInt);
  return participantIds.map((giver_id, i) => ({ giver_id, recipient_id: participantIds[p[i]] }));
}

/** True when the allocation is a complete, valid Kris Kringle draw for these participants. */
export function isValidAllocation<T extends string>(participantIds: readonly T[], pairs: readonly Allocation<T>[]): boolean {
  const ids = new Set(participantIds);
  if (ids.size !== participantIds.length || ids.size < 2 || pairs.length !== ids.size) return false;
  const givers = new Set<T>();
  const recipients = new Set<T>();
  for (const { giver_id, recipient_id } of pairs) {
    if (giver_id === recipient_id) return false;
    if (!ids.has(giver_id) || !ids.has(recipient_id)) return false;
    givers.add(giver_id);
    recipients.add(recipient_id);
  }
  return givers.size === ids.size && recipients.size === ids.size;
}
