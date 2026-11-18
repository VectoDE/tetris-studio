import type { Database } from "./db";
import { ConcurrencyGate, OverloadedError } from "./concurrency";
import {
  canonicalInputs,
  deserializeReplay,
  serializeReplay,
  simulateReplayAsync,
  ReplayBudgetExceeded,
  type ReplayConfig,
  type ReplayResult,
} from "../replay/replay";

export interface SubmitReplayInput {
  id: string;
  matchId: unknown;
  /** Always taken from the authenticated session, never from the request body. */
  accountId: string;
  /** Serialized replay (input log). */
  replay: unknown;
  /** Result the client claims it achieved. */
  claimed: unknown;
}

export type SubmitReplayResult =
  | { accepted: true; result: ReplayResult }
  | {
      accepted: false;
      reason:
        | "malformed"
        | "mismatch"
        | "invalid_config"
        | "unknown_match"
        | "not_participant"
        | "too_expensive"
        | "duplicate"
        | "busy";
      result?: ReplayResult;
    };

/**
 * Competitive rule set. A replay that counts for a match must use exactly these
 * values; only seed and physics profile vary. Otherwise a client could submit
 * e.g. `gravity: false` or a 5 s lock delay and still pass the checksum test.
 */
export const RANKED_RULES: Omit<ReplayConfig, "seed" | "physics"> = {
  startLevel: 1,
  lockDelayMs: 500,
  maxLockResets: 15,
  softDropFactor: 20,
  gravity: true,
};

/**
 * Compute-time cap for one re-simulation. The simulation runs in chunks and
 * yields to the event loop in between, so this bounds CPU per replay, not
 * latency for other clients.
 */
export const REPLAY_BUDGET_MS = 200;

/** Server-wide limits for replay verification. */
export const REPLAY_MAX_CONCURRENT = 2;
export const REPLAY_MAX_QUEUED = 8;

/**
 * Shared state for replay verification: a global concurrency gate (bounded
 * queue, 503 beyond it) and the (match, account) keys currently being checked,
 * so the same replay cannot be simulated twice in parallel.
 */
export interface ReplayGuard {
  gate: ConcurrencyGate;
  inFlight: Set<string>;
}

export function createReplayGuard(maxConcurrent = REPLAY_MAX_CONCURRENT, maxQueued = REPLAY_MAX_QUEUED): ReplayGuard {
  return { gate: new ConcurrencyGate(maxConcurrent, maxQueued, "replay verification"), inFlight: new Set() };
}

export interface SubmitReplayOptions {
  budgetMs?: number;
  now?: () => number;
  guard?: ReplayGuard;
  /** SHA-256 hex of a string; needed to compare against server-recorded input digests. */
  digest?: (text: string) => Promise<string>;
  yieldToLoop?: () => Promise<void>;
}

function followsRankedRules(c: ReplayConfig): boolean {
  return (Object.keys(RANKED_RULES) as Array<keyof typeof RANKED_RULES>).every((k) => c[k] === RANKED_RULES[k]);
}

function parseClaim(v: unknown): Pick<ReplayResult, "score" | "lines" | "checksum"> | null {
  if (typeof v !== "object" || v === null) return null;
  const c = v as Record<string, unknown>;
  if (!Number.isSafeInteger(c.score) || !Number.isSafeInteger(c.lines)) return null;
  if (typeof c.checksum !== "string" || !/^[0-9a-f]{8}$/.test(c.checksum)) return null;
  return { score: c.score as number, lines: c.lines as number, checksum: c.checksum };
}

const defaultGuard = createReplayGuard();

/**
 * Server-side anti-cheat. Cheap checks run first: ranked rules, match
 * participation, seed, one replay per (match, account), and (when the gateway
 * recorded it) the digest of the inputs it actually applied for this player.
 * Only then is the input log re-simulated, cooperatively and under a global
 * concurrency limit, and persisted if the deterministic result matches the
 * claim. A tampered score/board cannot reproduce the same checksum.
 */
export async function submitReplay(
  db: Database,
  input: SubmitReplayInput,
  opts: SubmitReplayOptions = {},
): Promise<SubmitReplayResult> {
  if (typeof input.matchId !== "string" || !/^[\w-]{1,36}$/.test(input.matchId)) {
    return { accepted: false, reason: "malformed" };
  }
  const claimed = parseClaim(input.claimed);
  if (!claimed || typeof input.replay !== "string") return { accepted: false, reason: "malformed" };
  const replay = deserializeReplay(input.replay);
  if (!replay) return { accepted: false, reason: "malformed" };
  if (!followsRankedRules(replay.config)) return { accepted: false, reason: "invalid_config" };

  const match = await db.getMatch(input.matchId);
  if (!match) return { accepted: false, reason: "unknown_match" };
  if (!match.playerIds.includes(input.accountId)) return { accepted: false, reason: "not_participant" };
  if (match.seed !== replay.config.seed) return { accepted: false, reason: "mismatch" };
  if (await db.getReplayFor(input.matchId, input.accountId)) return { accepted: false, reason: "duplicate" };

  const recorded = match.inputDigests?.[input.accountId];
  if (recorded) {
    if (!opts.digest) throw new Error("submitReplay: digest function required for recorded matches");
    if ((await opts.digest(canonicalInputs(replay.inputs))) !== recorded) return { accepted: false, reason: "mismatch" };
  }

  const guard = opts.guard ?? defaultGuard;
  const key = `${input.matchId} ${input.accountId}`;
  if (guard.inFlight.has(key)) return { accepted: false, reason: "duplicate" };
  guard.inFlight.add(key);
  try {
    let result: ReplayResult;
    try {
      result = await guard.gate.run(() =>
        simulateReplayAsync(replay, {
          budgetMs: opts.budgetMs ?? REPLAY_BUDGET_MS,
          now: opts.now,
          yieldToLoop: opts.yieldToLoop,
        }),
      );
    } catch (e) {
      if (e instanceof OverloadedError) return { accepted: false, reason: "busy" };
      if (e instanceof ReplayBudgetExceeded || e instanceof RangeError) return { accepted: false, reason: "too_expensive" };
      throw e;
    }
    const ok =
      result.score === claimed.score &&
      result.lines === claimed.lines &&
      result.checksum === claimed.checksum;

    if (!ok) return { accepted: false, reason: "mismatch", result };

    try {
      await db.saveReplay({
        id: input.id,
        matchId: input.matchId,
        accountId: input.accountId,
        seed: replay.config.seed,
        inputLog: serializeReplay(replay),
      });
    } catch (e) {
      // UNIQUE (match_id, account_id): another instance stored one first.
      if (await db.getReplayFor(input.matchId, input.accountId)) return { accepted: false, reason: "duplicate" };
      throw e;
    }
    return { accepted: true, result };
  } finally {
    guard.inFlight.delete(key);
  }
}
