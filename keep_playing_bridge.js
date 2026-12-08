/**
 * UltraWide Video Pro - Keep Playing Settings Bridge (ISOLATED World)
 * Syncs keepPlayingMode from chrome.storage.local to the MAIN world keep_playing.js
 * at document_start and live whenever settings change.
 */

(function () {
  "use strict";

  if (window.__uwKeepPlayingBridgeInjected) return;
  window.__uwKeepPlayingBridgeInjected = true;

  const CONFIG_ATTR = "data-uw-keep-playing";
  const CONFIG_EVENT = "uw:keepPlayingConfig";
  const DEFAULT_MODE = "instagram";

  function applyConfigToPage(mode) {
    const validMode =
      mode === "instagram" || mode === "all" || mode === "off"
        ? mode
        : DEFAULT_MODE;

    const dispatch = () => {
      if (document.documentElement) {
        document.documentElement.setAttribute(CONFIG_ATTR, validMode);
      }
      document.dispatchEvent(new Event(CONFIG_EVENT));
    };

    if (document.documentElement) {
      dispatch();
    } else {
      document.addEventListener("DOMContentLoaded", dispatch, { once: true });
    }
  }

  function loadAndSync() {
    if (!chrome.storage || !chrome.storage.local) return;
    chrome.storage.local.get(["uw_global_settings"], (res) => {
      const global = res["uw_global_settings"] || {};
      applyConfigToPage(global.keepPlayingMode || DEFAULT_MODE);
    });
  }

  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.uw_global_settings) {
        const newVal = changes.uw_global_settings.newValue || {};
        applyConfigToPage(newVal.keepPlayingMode || DEFAULT_MODE);
      }
    });
  }

  loadAndSync();
})();
