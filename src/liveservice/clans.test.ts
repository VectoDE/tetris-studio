import { describe, expect, it } from "vitest";
import {
  clanLeaderboard,
  clanPoints,
  contribute,
  createClan,
  joinClan,
  leaveClan,
  transferLeadership,
  type Clan,
} from "./clans";

function makeClan(id: string, leader: string): Clan {
  const r = createClan(id, `Clan ${id}`, id.toUpperCase().slice(0, 4), leader);
  if (!r.ok) throw new Error(r.reason);
  return r.value;
}

describe("clans", () => {
  it("creates with a leader and validates name/tag", () => {
    expect(createClan("1", "", "AB", "u1").ok).toBe(false);
    expect(createClan("1", "Name", "TOOLONGTAG", "u1").ok).toBe(false);
    const c = makeClan("c1", "u1");
    expect(c.members[0]).toMatchObject({ accountId: "u1", role: "leader" });
  });

  it("joins, prevents duplicates, leaves", () => {
    const c = makeClan("c1", "u1");
    expect(joinClan(c, "u2").ok).toBe(true);
    expect(joinClan(c, "u2")).toEqual({ ok: false, reason: "already_member" });
    expect(leaveClan(c, "u2").ok).toBe(true);
    expect(leaveClan(c, "u2")).toEqual({ ok: false, reason: "not_member" });
  });

  it("blocks leader from leaving until transfer", () => {
    const c = makeClan("c1", "u1");
    joinClan(c, "u2");
    expect(leaveClan(c, "u1")).toEqual({ ok: false, reason: "leader_must_transfer" });
    transferLeadership(c, "u2");
    expect(c.members.find((m) => m.accountId === "u2")?.role).toBe("leader");
    expect(c.members.find((m) => m.accountId === "u1")?.role).toBe("officer");
    expect(leaveClan(c, "u1").ok).toBe(true);
  });

  it("accumulates contribution points and ranks clans", () => {
    const a = makeClan("a", "u1");
    const b = makeClan("b", "v1");
    joinClan(a, "u2");
    contribute(a, "u1", 30);
    contribute(a, "u2", 70);
    contribute(b, "v1", 50);
    expect(clanPoints(a)).toBe(100);
    expect(contribute(a, "ghost", 5)).toEqual({ ok: false, reason: "not_member" });
    const board = clanLeaderboard([b, a]);
    expect(board.map((r) => r.clanId)).toEqual(["a", "b"]);
  });
});
