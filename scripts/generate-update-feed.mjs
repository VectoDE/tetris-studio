#!/usr/bin/env node
/**
 * Generate the Tauri auto-update feed (latest.json) from built bundle artifacts.
 *
 * The launcher's updater polls the configured endpoint; this script produces the
 * JSON it expects, pairing each platform installer with its detached signature
 * (the `.sig` file Tauri emits when TAURI_SIGNING_PRIVATE_KEY is set).
 *
 * Usage:
 *   node scripts/generate-update-feed.mjs \
 *     --version 1.0.1 \
 *     --bundle src-tauri/target/release/bundle \
 *     --base-url https://dist-mpqyooff.devinapps.com/downloads \
 *     --out dist-feed/latest.json \
 *     --notes "Bug fixes and improvements"
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join, dirname, basename } from "node:path";

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const version = arg("version");
const bundleDir = arg("bundle", "src-tauri/target/release/bundle");
const baseUrl = (arg("base-url", "") || "").replace(/\/$/, "");
const outPath = arg("out", "dist-feed/latest.json");
const notes = arg("notes", `Tetris Studio ${version}`);

if (!version) {
  console.error("error: --version is required");
  process.exit(1);
}

// Map a bundle file extension to a Tauri updater platform key.
const PLATFORM_BY_EXT = {
  ".AppImage": "linux-x86_64",
  ".deb": "linux-x86_64",
  ".msi": "windows-x86_64",
  ".exe": "windows-x86_64",
  ".dmg": "darwin-x86_64",
  ".app.tar.gz": "darwin-x86_64",
};

function walk(dir) {
  const out = [];
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

function platformFor(file) {
  for (const [ext, platform] of Object.entries(PLATFORM_BY_EXT)) {
    if (file.endsWith(ext)) return platform;
  }
  return null;
}

const files = walk(bundleDir);
const platforms = {};

for (const file of files) {
  if (file.endsWith(".sig")) continue;
  const platform = platformFor(file);
  if (!platform) continue;
  const sigFile = `${file}.sig`;
  let signature = "";
  try {
    signature = readFileSync(sigFile, "utf8").trim();
  } catch {
    console.warn(`warning: missing signature for ${basename(file)} (${sigFile})`);
  }
  platforms[platform] = {
    signature,
    url: baseUrl ? `${baseUrl}/${basename(file)}` : basename(file),
  };
}

const feed = {
  version,
  notes,
  pub_date: new Date().toISOString(),
  platforms,
};

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(feed, null, 2));
console.log(`Wrote ${outPath} for v${version} with platforms: ${Object.keys(platforms).join(", ") || "(none)"}`);
