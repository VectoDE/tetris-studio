/** Cosmetic catalog + inventory/equip logic. */

export type CosmeticKind = "avatar" | "frame" | "title" | "blockSkin" | "background";

export interface CosmeticItem {
  code: string;
  kind: CosmeticKind;
  name: string;
  /** Account level required to unlock, or 0 if available by default. */
  unlockLevel: number;
}

export const COSMETICS: CosmeticItem[] = [
  { code: "avatar_default", kind: "avatar", name: "Rookie", unlockLevel: 0 },
  { code: "avatar_neon", kind: "avatar", name: "Neon Pilot", unlockLevel: 10 },
  { code: "frame_default", kind: "frame", name: "Plain Frame", unlockLevel: 0 },
  { code: "frame_gold", kind: "frame", name: "Gold Frame", unlockLevel: 25 },
  { code: "title_novice", kind: "title", name: "Novice", unlockLevel: 0 },
  { code: "title_stacker", kind: "title", name: "Stacker", unlockLevel: 15 },
  { code: "skin_classic", kind: "blockSkin", name: "Classic Blocks", unlockLevel: 0 },
  { code: "skin_synthwave", kind: "blockSkin", name: "Synthwave", unlockLevel: 20 },
  { code: "bg_void", kind: "background", name: "Void", unlockLevel: 0 },
  { code: "bg_cyber", kind: "background", name: "Cyber Retro", unlockLevel: 30 },
];

const BY_CODE = new Map(COSMETICS.map((c) => [c.code, c]));

export function cosmeticByCode(code: string): CosmeticItem | undefined {
  return BY_CODE.get(code);
}

export interface Inventory {
  owned: string[];
  /** One equipped item per kind. */
  equipped: Partial<Record<CosmeticKind, string>>;
}

export function defaultInventory(): Inventory {
  const owned = COSMETICS.filter((c) => c.unlockLevel === 0).map((c) => c.code);
  return {
    owned,
    equipped: {
      avatar: "avatar_default",
      frame: "frame_default",
      title: "title_novice",
      blockSkin: "skin_classic",
      background: "bg_void",
    },
  };
}

/** Items the player is eligible to unlock at the given level but doesn't own. */
export function unlockableAt(level: number, inventory: Inventory): CosmeticItem[] {
  return COSMETICS.filter((c) => c.unlockLevel > 0 && c.unlockLevel <= level && !inventory.owned.includes(c.code));
}

/** Grant ownership of an item if its level requirement is met. */
export function unlock(inventory: Inventory, code: string, level: number): boolean {
  const item = BY_CODE.get(code);
  if (!item) return false;
  if (inventory.owned.includes(code)) return false;
  if (level < item.unlockLevel) return false;
  inventory.owned.push(code);
  return true;
}

/** Equip an owned item into its slot. Returns false if not owned. */
export function equip(inventory: Inventory, code: string): boolean {
  const item = BY_CODE.get(code);
  if (!item || !inventory.owned.includes(code)) return false;
  inventory.equipped[item.kind] = code;
  return true;
}
