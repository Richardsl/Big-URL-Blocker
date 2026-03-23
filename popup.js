/**
 * popup.js — Popup UI logic
 *
 * Responsibilities:
 *  - Display current stored URL count (fetched from background).
 *  - Save textarea content to IndexedDB (normalize + dedup + append/overwrite).
 *  - Import URLs from a .txt file into the textarea.
 *  - Export all stored URLs as a downloadable .txt file.
 *  - Clear all stored URLs.
 *  - After any write, message the background to reload its in-memory Sets.
 *
 * Depends on db.js (loaded first via <script src="db.js">), which provides:
 *   DB.open(), DB.getAllURLs(), DB.saveURLs(), DB.getCount(), DB.clearAll()
 *   normalizeURL()
 */

"use strict";

/* ─── Element references ──────────────────────────────────────────────────── */

const elTextarea      = document.getElementById("url-textarea");
const elModeAppend    = document.getElementById("mode-append");
const elModeOverwrite = document.getElementById("mode-overwrite");
const elBtnImport     = document.getElementById("btn-import");
const elBtnExport     = document.getElementById("btn-export");
const elBtnSave       = document.getElementById("btn-save");
const elBtnClear      = document.getElementById("btn-clear");
const elFileInput     = document.getElementById("file-input");
const elStatusCount   = document.getElementById("status-count");
const elStatusMsg     = document.getElementById("status-message");

/* ─── Helpers ─────────────────────────────────────────────────────────────── */

/** Show a temporary status message (success or error). */
function showStatus(text, type = "success") {
  elStatusMsg.textContent = text;
  elStatusMsg.className   = `status-message ${type}`;
  clearTimeout(elStatusMsg._timer);
  elStatusMsg._timer = setTimeout(() => {
    elStatusMsg.textContent = "";
    elStatusMsg.className   = "status-message";
  }, 3500);
}

/** Update the header count display. */
async function refreshCount() {
  try {
    const n = await DB.getCount();
    elStatusCount.textContent = `${n.toLocaleString()} URL${n !== 1 ? "s" : ""} stored`;
  } catch {
    elStatusCount.textContent = "— URLs stored";
  }
}

/** Get the currently selected import/save mode. */
function getMode() {
  return elModeOverwrite.checked ? "overwrite" : "append";
}

/**
 * Parse raw text (textarea or file) into a deduplicated array of
 * normalized URL strings. Invalid lines are silently dropped.
 */
function parseURLText(rawText) {
  const lines = rawText.split(/\r?\n/);
  const seen  = new Set();
  const result = [];

  for (const line of lines) {
    const normalized = normalizeURL(line);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }

  return result;
}

/** Notify the background page to rebuild its in-memory Sets. */
async function notifyBackground() {
  try {
    await browser.runtime.sendMessage({ type: "RELOAD_URL_SETS" });
  } catch {
    // Background might not be ready yet on very first install — not fatal.
  }
}

/* ─── Save ────────────────────────────────────────────────────────────────── */

async function handleSave() {
  const rawText = elTextarea.value;
  if (!rawText.trim()) {
    showStatus("Nothing to save.", "error");
    return;
  }

  setButtonsDisabled(true);
  try {
    const urls = parseURLText(rawText);

    if (urls.length === 0) {
      showStatus("No valid URLs found.", "error");
      return;
    }

    const mode = getMode();
    await DB.saveURLs(urls, mode);
    await notifyBackground();
    await refreshCount();

    const verb = mode === "overwrite" ? "Saved" : "Appended";
    showStatus(`${verb} ${urls.length.toLocaleString()} URL${urls.length !== 1 ? "s" : ""}.`);
    elTextarea.value = "";
  } catch (err) {
    showStatus(`Error: ${err.message}`, "error");
    console.error("[BigURLBlocker] Save error:", err);
  } finally {
    setButtonsDisabled(false);
  }
}

/* ─── Import from file ────────────────────────────────────────────────────── */

function handleImportClick() {
  elFileInput.value = ""; // Reset so same file can be re-imported
  elFileInput.click();
}

function handleFileSelected(event) {
  const file = event.target.files[0];
  if (!file) return;

  const reader = new FileReader();

  reader.onload = (e) => {
    const text = e.target.result;
    // Populate textarea so the user can review before saving
    elTextarea.value = text;
    showStatus(`File loaded: ${file.name}. Review and click Save.`);
  };

  reader.onerror = () => {
    showStatus(`Failed to read file: ${file.name}`, "error");
  };

  reader.readAsText(file, "UTF-8");
}

/* ─── Export to file ──────────────────────────────────────────────────────── */

async function handleExport() {
  setButtonsDisabled(true);
  try {
    const urls = await DB.getAllURLs();

    if (urls.length === 0) {
      showStatus("Nothing to export — block list is empty.", "error");
      return;
    }

    const text    = urls.join("\n");
    const blob    = new Blob([text], { type: "text/plain; charset=utf-8" });
    const blobURL = URL.createObjectURL(blob);

    const a      = document.createElement("a");
    a.href       = blobURL;
    a.download   = "blocked-urls.txt";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);

    // Revoke after a short delay to allow the download to start
    setTimeout(() => URL.revokeObjectURL(blobURL), 1000);

    showStatus(`Exported ${urls.length.toLocaleString()} URLs.`);
  } catch (err) {
    showStatus(`Export error: ${err.message}`, "error");
    console.error("[BigURLBlocker] Export error:", err);
  } finally {
    setButtonsDisabled(false);
  }
}

/* ─── Clear all ───────────────────────────────────────────────────────────── */

async function handleClear() {
  const confirmed = window.confirm(
    "Remove ALL stored URLs from the block list?\nThis cannot be undone."
  );
  if (!confirmed) return;

  setButtonsDisabled(true);
  try {
    await DB.clearAll();
    await notifyBackground();
    await refreshCount();
    showStatus("Block list cleared.");
  } catch (err) {
    showStatus(`Error: ${err.message}`, "error");
    console.error("[BigURLBlocker] Clear error:", err);
  } finally {
    setButtonsDisabled(false);
  }
}

/* ─── Utility ─────────────────────────────────────────────────────────────── */

function setButtonsDisabled(disabled) {
  elBtnSave.disabled   = disabled;
  elBtnImport.disabled = disabled;
  elBtnExport.disabled = disabled;
  elBtnClear.disabled  = disabled;
}

/* ─── Event wiring ────────────────────────────────────────────────────────── */

elBtnSave.addEventListener("click", handleSave);
elBtnImport.addEventListener("click", handleImportClick);
elBtnExport.addEventListener("click", handleExport);
elBtnClear.addEventListener("click", handleClear);
elFileInput.addEventListener("change", handleFileSelected);

// Allow Ctrl+Enter in the textarea to trigger Save
elTextarea.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    handleSave();
  }
});

/* ─── Initialise ──────────────────────────────────────────────────────────── */

(async () => {
  try {
    await DB.open();
    await refreshCount();
  } catch (err) {
    elStatusCount.textContent = "Error loading";
    console.error("[BigURLBlocker] Popup init error:", err);
  }
})();
