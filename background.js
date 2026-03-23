/**
 * background.js — Persistent background page
 *
 * Responsibilities:
 *  1. On startup: load all stored URLs from IndexedDB into two in-memory Sets.
 *  2. Register a synchronous webRequest.onBeforeRequest listener that blocks
 *     matching requests using O(1) Set lookups.
 *  3. Respond to messages from the popup (reload Sets, return count).
 *
 * Depends on db.js (loaded first via manifest "scripts" array), which provides:
 *   DB.open(), DB.getAllURLs()
 *   normalizeURL(), isHostnameOnlyURL()
 */

"use strict";

/* ─── In-memory rule sets ─────────────────────────────────────────────────── */

/**
 * hostnameSet  — bare hostname rules (e.g. "ads.example.com")
 *   → blocks ALL requests whose hostname matches, regardless of path.
 *
 * fullURLSet   — full URL rules (e.g. "https://cdn.example.com/ad.js")
 *   → blocks only the exact normalized URL.
 *
 * Both are rebuilt atomically by loadURLsIntoMemory().
 * All lookups are O(1).
 */
let hostnameSet = new Set();
let fullURLSet  = new Set();

/** True once the initial load from IndexedDB has completed. */
let ready = false;

/* ─── Load URLs into memory ───────────────────────────────────────────────── */

async function loadURLsIntoMemory() {
  try {
    const urls = await DB.getAllURLs();

    const newHostnameSet = new Set();
    const newFullURLSet  = new Set();

    for (const url of urls) {
      classifyURL(url, newHostnameSet, newFullURLSet);
    }

    // Swap atomically
    hostnameSet = newHostnameSet;
    fullURLSet  = newFullURLSet;
    ready       = true;

    console.log(
      `[BigURLBlocker] Sets loaded: ${hostnameSet.size} hostname rules, ` +
      `${fullURLSet.size} full-URL rules (${urls.length} total stored).`
    );
  } catch (err) {
    console.error("[BigURLBlocker] Failed to load URLs into memory:", err);
  }
}

/**
 * Place a normalized URL into the appropriate Set.
 *  - Hostname-only entry  (e.g. "https://example.com/") → hostnameSet
 *  - Full URL entry       (e.g. "https://example.com/path?q=1") → fullURLSet
 */
function classifyURL(normalized, hSet, fSet) {
  if (!normalized) return;
  if (isHostnameOnlyURL(normalized)) {
    try {
      const hostname = new URL(normalized).hostname;
      hSet.add(hostname);
    } catch { /* ignore */ }
  } else {
    fSet.add(normalized);
  }
}

/* ─── webRequest blocking listener ───────────────────────────────────────── */

/**
 * Called synchronously for every HTTP/HTTPS request made by Firefox.
 * Must return synchronously — returns { cancel: true } to block, {} to allow.
 *
 * Decision tree (both checks are O(1)):
 *  1. Extract hostname from request URL, strip leading "www."
 *  2. hostnameSet.has(hostname)?  → block
 *  3. Build normalized request URL (origin + pathname + search)
 *  4. fullURLSet.has(normalized)? → block
 *  5. Otherwise → allow
 */
function onBeforeRequest(details) {
  if (!ready) return {}; // Still loading — let request through during startup

  let u;
  try {
    u = new URL(details.url);
  } catch {
    return {};
  }

  // Level 1: hostname rule (O(1))
  const hostname = u.hostname.toLowerCase().replace(/^www\./, "");
  if (hostnameSet.has(hostname)) {
    return { cancel: true };
  }

  // Level 2: full URL rule (O(1))
  const normalized = u.origin + u.pathname + u.search;
  if (fullURLSet.has(normalized)) {
    return { cancel: true };
  }

  return {};
}

browser.webRequest.onBeforeRequest.addListener(
  onBeforeRequest,
  { urls: ["<all_urls>"] },
  ["blocking"]
);

/* ─── Message handler (popup → background) ───────────────────────────────── */

browser.runtime.onMessage.addListener((message) => {
  switch (message.type) {
    case "RELOAD_URL_SETS":
      // Popup saved new URLs — rebuild the in-memory Sets from IndexedDB.
      return loadURLsIntoMemory().then(() => ({ ok: true }));

    case "GET_COUNT":
      return Promise.resolve({
        hostnames : hostnameSet.size,
        fullURLs  : fullURLSet.size,
        total     : hostnameSet.size + fullURLSet.size,
      });

    default:
      return false; // Not handled
  }
});

/* ─── Startup ─────────────────────────────────────────────────────────────── */

DB.open()
  .then(loadURLsIntoMemory)
  .catch((err) => console.error("[BigURLBlocker] Startup error:", err));
