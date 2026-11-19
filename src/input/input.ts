import type { Game } from "../engine/game";

export interface InputConfig {
  /** Delayed Auto Shift: ms before a held direction starts repeating. */
  dasMs: number;
  /** Auto Repeat Rate: ms between repeats once DAS triggers. */
  arrMs: number;
}

export const DEFAULT_INPUT: InputConfig = { dasMs: 133, arrMs: 10 };

export interface InputHooks {
  getGame: () => Game | null;
  onPause: () => void;
  onRestart: () => void;
  /**
   * False while game keys must not be taken (e.g. on the account pages):
   * the keys then keep their normal meaning (typing, Space on buttons).
   */
  isEnabled?: () => boolean;
}

/** Keys typed into a form control are never game input. */
function isEditable(target: EventTarget | null): boolean {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

type Dir = -1 | 0 | 1;

const KEY_BINDINGS: Record<string, string> = {
  ArrowLeft: "left",
  KeyA: "left",
  ArrowRight: "right",
  KeyD: "right",
  ArrowDown: "soft",
  KeyS: "soft",
  ArrowUp: "cw",
  KeyX: "cw",
  KeyZ: "ccw",
  ControlLeft: "ccw",
  ControlRight: "ccw",
  Space: "hard",
  ShiftLeft: "hold",
  ShiftRight: "hold",
  KeyC: "hold",
  Escape: "pause",
  KeyP: "pause",
  KeyR: "restart",
};

export class InputController {
  private cfg: InputConfig;
  private held = new Set<string>();
  private dasTimer = 0;
  private arrTimer = 0;
  private dasDir: Dir = 0;
  private prevGamepad: boolean[] = [];
  private gamepadSoftDrop = false;
  private gamepadDasActive = false;

  constructor(private hooks: InputHooks, cfg: InputConfig = DEFAULT_INPUT) {
    this.cfg = cfg;
  }

  attach(): void {
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
  }

  detach(): void {
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    const action = KEY_BINDINGS[e.code];
    if (!action) return;
    if (this.hooks.isEnabled?.() === false || isEditable(e.target)) return;
    e.preventDefault();
    if (this.held.has(e.code)) return; // ignore OS auto-repeat
    this.held.add(e.code);
    this.trigger(action, true);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    const action = KEY_BINDINGS[e.code];
    if (!action) return;
    this.held.delete(e.code);
    this.release(action);
  };

  private anyHeld(action: string): boolean {
    for (const code of this.held) if (KEY_BINDINGS[code] === action) return true;
    return false;
  }

  private trigger(action: string, edge: boolean): void {
    const game = this.hooks.getGame();
    switch (action) {
      case "left":
        this.startShift(-1, game);
        break;
      case "right":
        this.startShift(1, game);
        break;
      case "soft":
        if (game) game.softDropping = true;
        break;
      case "cw":
        if (edge) game?.rotate(1);
        break;
      case "ccw":
        if (edge) game?.rotate(-1);
        break;
      case "hard":
        if (edge) game?.hardDrop();
        break;
      case "hold":
        if (edge) game?.holdPiece();
        break;
      case "pause":
        if (edge) this.hooks.onPause();
        break;
      case "restart":
        if (edge) this.hooks.onRestart();
        break;
    }
  }

  private release(action: string): void {
    const game = this.hooks.getGame();
    if (action === "soft" && game) game.softDropping = false;
    if ((action === "left" || action === "right")) {
      const dir: Dir = action === "left" ? -1 : 1;
      if (this.dasDir === dir) {
        // Switch to the other direction if still held, else stop.
        const other: Dir = dir === -1 ? 1 : -1;
        const otherAction = other === -1 ? "left" : "right";
        if (this.anyHeld(otherAction)) this.startShift(other, game);
        else this.dasDir = 0;
      }
    }
  }

  private startShift(dir: Dir, game: Game | null): void {
    this.dasDir = dir;
    this.dasTimer = 0;
    this.arrTimer = 0;
    if (game) {
      if (dir === -1) game.moveLeft();
      else if (dir === 1) game.moveRight();
    }
  }

  update(dt: number): void {
    this.pollGamepad();
    const game = this.hooks.getGame();
    if (!game || this.dasDir === 0) return;
    this.dasTimer += dt;
    if (this.dasTimer < this.cfg.dasMs) return;
    this.arrTimer += dt;
    while (this.arrTimer >= this.cfg.arrMs) {
      this.arrTimer -= this.cfg.arrMs;
      const moved = this.dasDir === -1 ? game.moveLeft() : game.moveRight();
      if (!moved) break;
    }
  }

  private pollGamepad(): void {
    const pads = typeof navigator !== "undefined" && navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = pads && pads[0];
    if (!pad) {
      // Gamepad disconnected: clear any soft drop it was driving so the
      // piece doesn't keep dropping with no way to stop it.
      if (this.gamepadSoftDrop) {
        const game = this.hooks.getGame();
        if (game) game.softDropping = false;
        this.gamepadSoftDrop = false;
      }
      // Stop only the auto-shift (DAS) the stick was driving; never touch
      // keyboard-driven DAS (pollGamepad runs every frame even without a pad).
      if (this.gamepadDasActive) {
        this.dasDir = 0;
        this.gamepadDasActive = false;
      }
      this.prevGamepad = [];
      return;
    }
    const game = this.hooks.getGame();
    const pressed = pad.buttons.map((b) => b.pressed);
    const edge = (i: number): boolean => !!pressed[i] && !this.prevGamepad[i];

    // Standard gamepad mapping.
    const left = pressed[14] || pad.axes[0] < -0.5;
    const right = pressed[15] || pad.axes[0] > 0.5;
    if (left && this.dasDir !== -1) {
      this.startShift(-1, game);
      this.gamepadDasActive = true;
    } else if (right && this.dasDir !== 1) {
      this.startShift(1, game);
      this.gamepadDasActive = true;
    } else if (!left && !right && this.gamepadDasActive) {
      this.dasDir = 0;
      this.gamepadDasActive = false;
    }

    // Only let the gamepad own soft drop while it is actually driving it, so a
    // connected-but-idle pad doesn't cancel a keyboard-held soft drop (mirrors
    // the gamepadDasActive guard above).
    const softDrop = pressed[13] || pad.axes[1] > 0.5;
    if (softDrop) {
      if (game) game.softDropping = true;
      this.gamepadSoftDrop = true;
    } else if (this.gamepadSoftDrop) {
      if (game) game.softDropping = false;
      this.gamepadSoftDrop = false;
    }
    if (edge(0)) game?.rotate(1); // A
    if (edge(1)) game?.rotate(-1); // B
    if (edge(12)) game?.hardDrop(); // Dpad up
    if (edge(4) || edge(5)) game?.holdPiece(); // shoulders
    if (edge(9)) this.hooks.onPause(); // start

    this.prevGamepad = pressed;
  }
}
