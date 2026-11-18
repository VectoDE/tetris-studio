import type { Database } from "./db";
import {
  deserializeReplay,
  serializeReplay,
  simulateReplay,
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
      reason: "malformed" | "mismatch" | "invalid_config" | "unknown_match" | "not_participant" | "too_expensive";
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

/** Wall-clock cap for one re-simulation. */
export const REPLAY_BUDGET_MS = 1000;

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

/**
 * Server-side anti-cheat: re-simulate the submitted input log and only persist
 * the replay if the deterministic result matches the player's claim. A tampered
 * score/board cannot reproduce the same checksum, so it is rejected.
 */
export async function submitReplay(
  db: Database,
  input: SubmitReplayInput,
  opts: { budgetMs?: number; now?: () => number } = {},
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

  let result: ReplayResult;
  try {
    result = simulateReplay(replay, undefined, { budgetMs: opts.budgetMs ?? REPLAY_BUDGET_MS, now: opts.now });
  } catch (e) {
    if (e instanceof ReplayBudgetExceeded || e instanceof RangeError) return { accepted: false, reason: "too_expensive" };
    throw e;
  }
  const ok =
    result.score === claimed.score &&
    result.lines === claimed.lines &&
    result.checksum === claimed.checksum;

  if (!ok) return { accepted: false, reason: "mismatch", result };

  await db.saveReplay({
    id: input.id,
    matchId: input.matchId,
    accountId: input.accountId,
    seed: replay.config.seed,
    inputLog: serializeReplay(replay),
  });
  return { accepted: true, result };
}
