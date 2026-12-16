/**
 * Clans (a.k.a. teams): a named group players join to pool contribution points
 * and compete on a clan leaderboard. Pure data model + operations, storage- and
 * transport-agnostic so the gateway/DB can persist {@link Clan} records.
 */

export const MAX_CLAN_MEMBERS = 50;
export const CLAN_TAG_MAX = 5;

export type ClanRole = "leader" | "officer" | "member";

export interface ClanMember {
  accountId: string;
  role: ClanRole;
  points: number;
}

export interface Clan {
  id: string;
  name: string;
  tag: string;
  members: ClanMember[];
}

export type ClanResult<T> = { ok: true; value: T } | { ok: false; reason: string };

export function createClan(id: string, name: string, tag: string, leaderId: string): ClanResult<Clan> {
  if (!name.trim()) return { ok: false, reason: "empty_name" };
  if (!tag.trim() || tag.length > CLAN_TAG_MAX) return { ok: false, reason: "bad_tag" };
  return {
    ok: true,
    value: { id, name, tag, members: [{ accountId: leaderId, role: "leader", points: 0 }] },
  };
}

export function findMember(clan: Clan, accountId: string): ClanMember | undefined {
  return clan.members.find((m) => m.accountId === accountId);
}

export function joinClan(clan: Clan, accountId: string): ClanResult<Clan> {
  if (findMember(clan, accountId)) return { ok: false, reason: "already_member" };
  if (clan.members.length >= MAX_CLAN_MEMBERS) return { ok: false, reason: "clan_full" };
  clan.members.push({ accountId, role: "member", points: 0 });
  return { ok: true, value: clan };
}

export function leaveClan(clan: Clan, accountId: string): ClanResult<Clan> {
  const member = findMember(clan, accountId);
  if (!member) return { ok: false, reason: "not_member" };
  if (member.role === "leader") return { ok: false, reason: "leader_must_transfer" };
  clan.members = clan.members.filter((m) => m.accountId !== accountId);
  return { ok: true, value: clan };
}

export function transferLeadership(clan: Clan, toAccountId: string): ClanResult<Clan> {
  const next = findMember(clan, toAccountId);
  if (!next) return { ok: false, reason: "not_member" };
  for (const m of clan.members) {
    if (m.role === "leader") m.role = "officer";
  }
  next.role = "leader";
  return { ok: true, value: clan };
}

export function contribute(clan: Clan, accountId: string, points: number): ClanResult<Clan> {
  if (points < 0) return { ok: false, reason: "negative_points" };
  const member = findMember(clan, accountId);
  if (!member) return { ok: false, reason: "not_member" };
  member.points += points;
  return { ok: true, value: clan };
}

export function clanPoints(clan: Clan): number {
  return clan.members.reduce((sum, m) => sum + m.points, 0);
}

export interface ClanRanking {
  clanId: string;
  name: string;
  tag: string;
  points: number;
}

export function clanLeaderboard(clans: Clan[], limit = 100): ClanRanking[] {
  return clans
    .map((c) => ({ clanId: c.id, name: c.name, tag: c.tag, points: clanPoints(c) }))
    .sort((a, b) => b.points - a.points)
    .slice(0, limit);
}
