import { registerSW } from "virtual:pwa-register";

/**
 * Register the service worker for offline play + auto-update. When a new build
 * is deployed, `onNeedRefresh` fires; we surface a small prompt so the player
 * can reload into the latest version (the launcher uses the same feed).
 */
export function setupPwa(): void {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;

  const updateSW = registerSW({
    onNeedRefresh() {
      showUpdatePrompt(() => updateSW(true));
    },
    onOfflineReady() {
      // App shell cached — playable offline now.
    },
  });
}

function showUpdatePrompt(onAccept: () => void): void {
  if (document.getElementById("pwa-update")) return;
  const bar = document.createElement("div");
  bar.id = "pwa-update";
  bar.className = "pwa-update";
  bar.innerHTML = `<span>A new version is available.</span>`;
  const btn = document.createElement("button");
  btn.textContent = "Update";
  btn.onclick = onAccept;
  bar.appendChild(btn);
  document.body.appendChild(bar);
}
