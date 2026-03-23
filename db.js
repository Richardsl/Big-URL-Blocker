/**
 * db.js — IndexedDB abstraction + shared URL utilities
 *
 * Loaded in two contexts:
 *   1. Background page  (via manifest "scripts" array, runs after db.js)
 *   2. Popup page       (via <script src="db.js"> in popup.html)
 *
 * Exposes a single global `DB` object and a global `normalizeURL()` function.
 *
 * IndexedDB schema:
 *   Database : "BigURLBlockerDB"  (version 1)
 *   Store    : "urls"
 *     keyPath : "url"   ← the normalized URL string IS the primary key
 *                          → put() silently deduplicates on insert
 */

"use strict";

/* ─── URL Normalization ───────────────────────────────────────────────────── */

/**
 * Normalize a raw URL string.
 * Returns the normalized string, or null if the input is empty / malformed.
 *
 * Rules applied:
 *  - Trim whitespace
 *  - Prepend "https://" when no scheme is present
 *  - Parse with new URL() — discard on failure
 *  - Lowercase hostname
 *  - Strip leading "www."
 *  - Strip the hash fragment (never sent to server)
 *  - Return origin + pathname + search  (no trailing fragment)
 */
function normalizeURL(raw) {
  if (typeof raw !== "string") return null;
  let input = raw.trim();
  if (!input) return null;

  // Add scheme if missing so URL() can parse it
  if (!/^[a-z][a-z0-9+\-.]*:\/\//i.test(input)) {
    input = "https://" + input;
  }

  let u;
  try {
    u = new URL(input);
  } catch {
    return null; // malformed — discard
  }

  // Only handle http/https
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;

  u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
  u.hash = ""; // strip fragment

  // Return the canonical form (no trailing fragment)
  return u.origin + u.pathname + u.search;
}

/**
 * Returns true when a normalized URL represents a bare hostname rule
 * (i.e., no meaningful path or query — just "https://hostname/").
 */
function isHostnameOnlyURL(normalized) {
  if (!normalized) return false;
  try {
    const u = new URL(normalized);
    return (u.pathname === "/" || u.pathname === "") && u.search === "";
  } catch {
    return false;
  }
}

/* ─── IndexedDB wrapper ───────────────────────────────────────────────────── */

const DB = (() => {
  const DB_NAME    = "BigURLBlockerDB";
  const DB_VERSION = 1;
  const STORE_NAME = "urls";

  let _dbPromise = null;

  /** Open (and if needed create/upgrade) the database. Cached after first call. */
  function open() {
    if (_dbPromise) return _dbPromise;
    _dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);

      req.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "url" });
        }
      };

      req.onsuccess  = (event) => resolve(event.target.result);
      req.onerror    = (event) => reject(event.target.error);
      req.onblocked  = ()      => reject(new Error("IndexedDB open blocked"));
    });
    return _dbPromise;
  }

  /** Return all stored URL strings as a plain Array<string>. */
  async function getAllURLs() {
    const db    = await open();
    return new Promise((resolve, reject) => {
      const tx    = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req   = store.getAll();
      req.onsuccess = () => resolve(req.result.map((r) => r.url));
      req.onerror   = () => reject(req.error);
    });
  }

  /**
   * Persist an array of normalized URL strings.
   *
   * @param {string[]} urlArray  — already normalized + deduplicated at caller level
   * @param {"overwrite"|"append"} mode
   */
  async function saveURLs(urlArray, mode) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx    = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);

      tx.oncomplete = () => resolve();
      tx.onerror    = () => reject(tx.error);
      tx.onabort    = () => reject(tx.error);

      const doInserts = () => {
        // put() uses the keyPath "url" as the unique key → automatic dedup
        for (const url of urlArray) {
          store.put({ url });
        }
      };

      if (mode === "overwrite") {
        const clearReq    = store.clear();
        clearReq.onsuccess = doInserts;
        clearReq.onerror   = () => reject(clearReq.error);
      } else {
        // append — put() silently overwrites existing keys (no duplicates)
        doInserts();
      }
    });
  }

  /** Return the total number of stored URLs. */
  async function getCount() {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx    = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req   = store.count();
      req.onsuccess = () => resolve(req.result);
      req.onerror   = () => reject(req.error);
    });
  }

  /** Remove all stored URLs. */
  async function clearAll() {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx    = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req   = store.clear();
      req.onsuccess = () => resolve();
      req.onerror   = () => reject(req.error);
    });
  }

  return { open, getAllURLs, saveURLs, getCount, clearAll };
})();
