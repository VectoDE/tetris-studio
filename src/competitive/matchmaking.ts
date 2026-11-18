import type { QueueKind } from "../net/protocol";

export interface Ticket {
  id: string;
  kind: QueueKind;
  rating: number;
  enqueuedAt: number;
  roomCode?: string;
}

export interface Pairing {
  a: Ticket;
  b: Ticket;
}

/** Rating window widens by this many points per second of waiting. */
const WIDEN_PER_SECOND = 50;
const BASE_WINDOW = 100;

function windowFor(waitMs: number): number {
  return BASE_WINDOW + (waitMs / 1000) * WIDEN_PER_SECOND;
}

/**
 * Pure matchmaker. Ranked/casual pair the closest-rated waiting players within a
 * window that widens the longer they wait; custom games pair by exact room code.
 * `add` returns a pairing immediately when a partner is available, else null.
 */
export class Matchmaker {
  private waiting: Ticket[] = [];

  size(): number {
    return this.waiting.length;
  }

  remove(id: string): void {
    this.waiting = this.waiting.filter((t) => t.id !== id);
  }

  /**
   * `canPair` lets the caller veto specific pairs (e.g. the same two accounts
   * meeting too often in ranked); vetoed candidates stay in the queue.
   */
  add(ticket: Ticket, now: number = ticket.enqueuedAt, canPair?: (a: string, b: string) => boolean): Pairing | null {
    const match = this.findPartner(ticket, now, canPair);
    if (match) {
      this.remove(match.id);
      return { a: match, b: ticket };
    }
    this.waiting.push(ticket);
    return null;
  }

  private findPartner(ticket: Ticket, now: number, canPair?: (a: string, b: string) => boolean): Ticket | null {
    const candidates = this.waiting.filter(
      (t) => t.kind === ticket.kind && t.id !== ticket.id && (!canPair || canPair(t.id, ticket.id)),
    );

    if (ticket.kind === "custom") {
      return candidates.find((t) => t.roomCode && t.roomCode === ticket.roomCode) ?? null;
    }

    let best: Ticket | null = null;
    let bestDiff = Infinity;
    for (const t of candidates) {
      const diff = Math.abs(t.rating - ticket.rating);
      // Both players must accept the rating gap given how long each has waited.
      const allowed = Math.max(windowFor(now - t.enqueuedAt), windowFor(now - ticket.enqueuedAt));
      if (diff <= allowed && diff < bestDiff) {
        best = t;
        bestDiff = diff;
      }
    }
    return best;
  }
}
