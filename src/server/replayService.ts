import type { Database } from "./db";
import {
  deserializeReplay,
  serializeReplay,
  simulateReplay,
  type ReplayResult,
} from "../replay/replay";

export interface SubmitReplayInput {
  id: string;
  matchId: string;
  accountId: string;
  /** Serialized replay (input log). */
  replay: string;
  /** Result the client claims it achieved. */
  claimed: Pick<ReplayResult, "score" | "lines" | "checksum">;
}

export type SubmitReplayResult =
  | { accepted: true; result: ReplayResult }
  | { accepted: false; reason: "malformed" | "mismatch"; result?: ReplayResult };

/**
 * Server-side anti-cheat: re-simulate the submitted input log and only persist
 * the replay if the deterministic result matches the player's claim. A tampered
 * score/board cannot reproduce the same checksum, so it is rejected.
 */
export async function submitReplay(db: Database, input: SubmitReplayInput): Promise<SubmitReplayResult> {
  const replay = deserializeReplay(input.replay);
  if (!replay) return { accepted: false, reason: "malformed" };

  const result = simulateReplay(replay);
  const ok =
    result.score === input.claimed.score &&
    result.lines === input.claimed.lines &&
    result.checksum === input.claimed.checksum;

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
