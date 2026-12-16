import "./styles.css";
import { setupPwa } from "./pwa";
import { InputController } from "./input/input";
import { ModeController, MODES, formatTime, type ModeId } from "./modes/modes";
import { Renderer } from "./render/renderer";
import { THEMES, themeById, type Theme } from "./render/theme";
import { randomSeed } from "./engine/rng";
import { getHighscores, recordResult } from "./storage/highscores";
import { accountMenuLabel, setupAccount } from "./account";

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
}

const screens = {
  menu: el<HTMLElement>("menu"),
  game: el<HTMLElement>("game"),
  account: el<HTMLElement>("account"),
};

const boardCanvas = el<HTMLCanvasElement>("board-canvas");
const holdCanvas = el<HTMLCanvasElement>("hold-canvas");
const nextCanvas = el<HTMLCanvasElement>("next-canvas");

let selectedMode: ModeId = "marathon";
let selectedTheme: Theme = THEMES[0];
const renderer = new Renderer(boardCanvas, holdCanvas, nextCanvas, selectedTheme);

let controller: ModeController | null = null;
let lastTime = 0;
let rafId = 0;

/* ---------------- Account pages (/account/*) ---------------- */
const account = setupAccount({
  root: el<HTMLElement>("account-root"),
  base: import.meta.env.BASE_URL,
  apiBase: __API_BASE__,
  onShow: () => {
    cancelAnimationFrame(rafId);
    controller = null;
    showScreen("account");
  },
  onLeave: () => {
    refreshMenuScores();
    showScreen("menu");
    el<HTMLButtonElement>("account-btn").focus();
  },
});

const input = new InputController({
  getGame: () => (controller && controller.game.status === "playing" ? controller.game : null),
  onPause: togglePause,
  onRestart: () => startRun(),
  // Typing and buttons on the account pages keep their normal keys.
  isEnabled: () => !account.isActive(),
});
input.attach();

/* ---------------- Menu setup ---------------- */
function buildModeButtons(): void {
  const wrap = el<HTMLElement>("mode-buttons");
  wrap.innerHTML = "";
  (Object.keys(MODES) as ModeId[]).forEach((id) => {
    const btn = document.createElement("button");
    btn.textContent = MODES[id].name;
    btn.classList.toggle("selected", id === selectedMode);
    btn.addEventListener("click", () => {
      selectedMode = id;
      buildModeButtons();
      el<HTMLElement>("mode-desc").textContent = MODES[id].description;
      refreshMenuScores();
    });
    wrap.appendChild(btn);
  });
  el<HTMLElement>("mode-desc").textContent = MODES[selectedMode].description;
}

function buildThemeButtons(): void {
  const wrap = el<HTMLElement>("theme-buttons");
  wrap.innerHTML = "";
  THEMES.forEach((theme) => {
    const btn = document.createElement("button");
    btn.textContent = theme.name;
    btn.classList.toggle("selected", theme.id === selectedTheme.id);
    btn.addEventListener("click", () => {
      selectedTheme = themeById(theme.id);
      renderer.setTheme(selectedTheme);
      buildThemeButtons();
    });
    wrap.appendChild(btn);
  });
}

function refreshMenuScores(): void {
  const list = el<HTMLElement>("menu-scores");
  const scores = getHighscores(selectedMode);
  list.replaceChildren();
  if (scores.length === 0) {
    const empty = document.createElement("li");
    empty.textContent = "No results yet — be the first!";
    list.appendChild(empty);
    return;
  }
  // Built with textContent: highscores come from localStorage and are not trusted markup.
  scores.forEach((s) => {
    const li = document.createElement("li");
    const value = document.createElement("b");
    value.textContent = selectedMode === "sprint" ? formatTime(Number(s.timeMs)) : Number(s.score).toLocaleString();
    const detail =
      selectedMode === "sprint" ? ` — ${Number(s.lines)} lines` : ` — ${Number(s.lines)} lines, lvl ${Number(s.level)}`;
    li.append(value, document.createTextNode(detail));
    list.appendChild(li);
  });
}

/* ---------------- Screen control ---------------- */
function showScreen(name: keyof typeof screens): void {
  Object.values(screens).forEach((s) => s.classList.remove("active"));
  screens[name].classList.add("active");
}

/* ---------------- Run lifecycle ---------------- */
function startRun(): void {
  hide("pause-overlay");
  hide("over-overlay");
  controller = new ModeController(selectedMode, randomSeed());
  controller.start();
  renderer.setTheme(selectedTheme);
  showScreen("game");
  lastTime = performance.now();
  cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(loop);
}

function togglePause(): void {
  if (!controller || controller.finished) return;
  const g = controller.game;
  if (g.status === "playing") {
    g.pause();
    show("pause-overlay");
  } else if (g.status === "paused") {
    g.resume();
    hide("pause-overlay");
    lastTime = performance.now();
  }
}

function quitToMenu(): void {
  cancelAnimationFrame(rafId);
  controller = null;
  refreshMenuScores();
  showScreen("menu");
}

function endRun(): void {
  if (!controller || !controller.result) return;
  const res = controller.result;
  recordResult(res);

  el<HTMLElement>("over-title").textContent = res.cleared
    ? selectedMode === "sprint"
      ? "Finished!"
      : "Run Complete"
    : "Game Over";

  const stats = el<HTMLElement>("over-stats");
  stats.innerHTML = "";
  const rows: Array<[string, string]> = [
    ["Score", res.score.toLocaleString()],
    ["Lines", String(res.lines)],
    ["Level", String(res.level)],
    ["Time", formatTime(res.timeMs)],
  ];
  rows.forEach(([k, v]) => {
    const li = document.createElement("li");
    li.innerHTML = `<span>${k}</span><b>${v}</b>`;
    stats.appendChild(li);
  });
  show("over-overlay");
}

/* ---------------- Main loop ---------------- */
function loop(now: number): void {
  rafId = requestAnimationFrame(loop);
  if (!controller) return;
  let dt = now - lastTime;
  lastTime = now;
  if (dt > 100) dt = 100; // clamp after tab switches

  if (controller.game.status === "playing") {
    input.update(dt);
    controller.update(dt);
  }

  renderer.render(controller.game);
  updateHud();

  if (controller.finished && !el<HTMLElement>("over-overlay").classList.contains("shown-once")) {
    el<HTMLElement>("over-overlay").classList.add("shown-once");
    endRun();
  }
}

function updateHud(): void {
  if (!controller) return;
  const s = controller.game.stats;
  el<HTMLElement>("stat-score").textContent = s.score.toLocaleString();
  el<HTMLElement>("stat-lines").textContent =
    MODES[selectedMode].lineGoal > 0 ? `${s.lines}/${MODES[selectedMode].lineGoal}` : String(s.lines);
  el<HTMLElement>("stat-level").textContent = String(s.level);

  const timeEl = el<HTMLElement>("stat-time");
  if (MODES[selectedMode].timeLimitMs > 0) {
    timeEl.textContent = formatTime(controller.remainingMs());
  } else {
    timeEl.textContent = formatTime(controller.elapsedMs);
  }

  const banner = el<HTMLElement>("goal-banner");
  banner.textContent = MODES[selectedMode].name.toUpperCase();
}

/* ---------------- Overlay helpers ---------------- */
function show(id: string): void {
  el<HTMLElement>(id).classList.remove("hidden");
}
function hide(id: string): void {
  const node = el<HTMLElement>(id);
  node.classList.add("hidden");
  node.classList.remove("shown-once");
}

/* ---------------- Wire buttons ---------------- */
el<HTMLButtonElement>("start-btn").addEventListener("click", startRun);
el<HTMLButtonElement>("resume-btn").addEventListener("click", togglePause);
el<HTMLButtonElement>("quit-btn").addEventListener("click", quitToMenu);
el<HTMLButtonElement>("again-btn").addEventListener("click", startRun);
el<HTMLButtonElement>("menu-btn").addEventListener("click", quitToMenu);
const accountBtn = el<HTMLButtonElement>("account-btn");
accountBtn.textContent = accountMenuLabel(account.locale);
accountBtn.addEventListener("click", () => account.open("login"));

buildModeButtons();
buildThemeButtons();
refreshMenuScores();
if (!account.route()) showScreen("menu");

setupPwa();
