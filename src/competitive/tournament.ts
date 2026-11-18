/** Single-elimination tournament brackets. */

export interface Seed {
  id: string;
  seed: number;
}

export interface BracketMatch {
  round: number;
  index: number;
  a: string | null;
  b: string | null;
  winner: string | null;
}

function nextPowerOfTwo(n: number): number {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

/**
 * Build a seeded single-elimination bracket. The field is padded to a power of
 * two with byes (null), and top seeds are placed to meet as late as possible
 * using the standard 1 vs N, 2 vs N-1 ordering.
 */
export class Tournament {
  readonly rounds: BracketMatch[][] = [];

  constructor(seeds: Seed[]) {
    const ordered = [...seeds].sort((a, b) => a.seed - b.seed);
    const size = nextPowerOfTwo(Math.max(1, ordered.length));
    const slots = this.seedOrder(size).map((s) => ordered[s - 1]?.id ?? null);

    // Round 0 from slot pairs.
    const first: BracketMatch[] = [];
    for (let i = 0; i < slots.length; i += 2) {
      const a = slots[i];
      const b = slots[i + 1];
      const m: BracketMatch = { round: 0, index: i / 2, a, b, winner: null };
      // A bye auto-advances the present player.
      if (a && !b) m.winner = a;
      if (b && !a) m.winner = b;
      first.push(m);
    }
    this.rounds.push(first);

    // Empty subsequent rounds.
    let count = first.length;
    let round = 1;
    while (count > 1) {
      count = Math.ceil(count / 2);
      this.rounds.push(
        Array.from({ length: count }, (_, index) => ({ round, index, a: null, b: null, winner: null })),
      );
      round++;
    }
    this.propagateByes();
  }

  /** Standard tournament seeding order for a bracket of the given size. */
  private seedOrder(size: number): number[] {
    let rounds = [1, 2];
    while (rounds.length < size) {
      const next: number[] = [];
      const sum = rounds.length * 2 + 1;
      for (const r of rounds) {
        next.push(r);
        next.push(sum - r);
      }
      rounds = next;
    }
    return rounds;
  }

  /** Record a winner and advance them into the next round. */
  reportWinner(round: number, index: number, winnerId: string): void {
    const match = this.rounds[round]?.[index];
    if (!match) throw new Error("no such match");
    if (match.a !== winnerId && match.b !== winnerId) throw new Error("winner not in match");
    match.winner = winnerId;
    this.advance(round, index);
  }

  private advance(round: number, index: number): void {
    const match = this.rounds[round][index];
    if (!match.winner) return;
    const next = this.rounds[round + 1]?.[Math.floor(index / 2)];
    if (!next) return;
    if (index % 2 === 0) next.a = match.winner;
    else next.b = match.winner;
  }

  private propagateByes(): void {
    for (let r = 0; r < this.rounds.length; r++) {
      for (let i = 0; i < this.rounds[r].length; i++) {
        if (this.rounds[r][i].winner) this.advance(r, i);
      }
    }
  }

  champion(): string | null {
    const final = this.rounds[this.rounds.length - 1]?.[0];
    return final?.winner ?? null;
  }
}
