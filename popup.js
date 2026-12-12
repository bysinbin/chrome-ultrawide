/**
 * UltraWide Video Pro - Popup Script
 */

document.addEventListener("DOMContentLoaded", () => {
  let activeTabId = null;
  let quickbarLoadedFromStorage = false;

  // UI Elements
  const statusBadge = document.getElementById("videoStatus");
  const statusText = statusBadge.querySelector(".status-text");
  const globalModeSelect = document.getElementById("globalModeSelect");
  const keepPlayingSelect = document.getElementById("keepPlayingSelect");
  const keepPlayingBadge = document.getElementById("keepPlayingBadge");
  const currentDomainBadge = document.getElementById("currentDomainBadge");
  const modeCards = document.querySelectorAll(".mode-card");
  const alignBtns = document.querySelectorAll(".align-btn");
  const zoomSlider = document.getElementById("zoomSlider");
  const zoomVal = document.getElementById("zoomVal");
  const panSlider = document.getElementById("panSlider");
  const panVal = document.getElementById("panVal");
  const toggleSliders = document.getElementById("toggleSliders");
  const slidersPanel = document.getElementById("slidersPanel");
  const quickbarToggle = document.getElementById("quickbarToggle");
  const resetBtn = document.getElementById("resetBtn");

  // Collapsible Sliders
  toggleSliders.addEventListener("click", () => {
    toggleSliders.classList.toggle("collapsed");
    slidersPanel.classList.toggle("hidden");
  });

  function updateKeepPlayingBadge(mode) {
    const isActive = mode !== "off";
    keepPlayingBadge.classList.toggle("active", isActive);
    keepPlayingBadge.textContent = isActive ? "Aktif" : "Kapalı";
  }

  // 1. Load Global Settings from Storage
  chrome.storage.local.get(["uw_global_settings"], (res) => {
    const globalSettings = res["uw_global_settings"] || {};
    if (globalSettings.globalMode) {
      globalModeSelect.value = globalSettings.globalMode;
    }
    const kpMode = globalSettings.keepPlayingMode || "instagram";
    keepPlayingSelect.value = kpMode;
    updateKeepPlayingBadge(kpMode);

    if (globalSettings.quickbarEnabled !== undefined) {
      quickbarToggle.checked = globalSettings.quickbarEnabled;
      quickbarLoadedFromStorage = true;
    }
  });

  // Global Mode Change Handler
  globalModeSelect.addEventListener("change", (e) => {
    const newGlobalMode = e.target.value;
    chrome.storage.local.get(["uw_global_settings"], (res) => {
      const global = res["uw_global_settings"] || {};
      global.globalMode = newGlobalMode;
      chrome.storage.local.set({ uw_global_settings: global }, () => {
        // Also apply to current tab immediately
        if (newGlobalMode !== "off") {
          sendMessage({ action: "setMode", mode: newGlobalMode }, (res) => {
            if (res && res.state) syncUI(res.state);
          });
        }
      });
    });
  });

  // Keep Playing on Unfocus Change Handler
  keepPlayingSelect.addEventListener("change", (e) => {
    const newKeepPlayingMode = e.target.value;
    updateKeepPlayingBadge(newKeepPlayingMode);
    chrome.storage.local.get(["uw_global_settings"], (res) => {
      const global = res["uw_global_settings"] || {};
      global.keepPlayingMode = newKeepPlayingMode;
      chrome.storage.local.set({ uw_global_settings: global });
    });
  });

  // 2. Query Active Tab
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (!tabs || !tabs[0]) {
      updateStatus(false, "Sekme yok");
      return;
    }
    const tab = tabs[0];
    activeTabId = tab.id;

    if (tab.url) {
      try {
        const u = new URL(tab.url);
        currentDomainBadge.textContent = u.hostname.replace("www.", "");
      } catch (err) {
        currentDomainBadge.textContent = "Web";
      }
    }

    // Check if page allows content scripts (http/https/file)
    if (!tab.url || (!tab.url.startsWith("http://") && !tab.url.startsWith("https://") && !tab.url.startsWith("file://"))) {
      updateStatus(false, "Desteklenmiyor");
      return;
    }

    // Request state from content script
    sendMessage({ action: "getState" }, (res) => {
      if (chrome.runtime.lastError || !res) {
        // Try injecting scripts if not yet loaded (e.g. tab opened before extension reload)
        chrome.scripting.executeScript(
          {
            target: { tabId: activeTabId, allFrames: true },
            world: "MAIN",
            files: ["keep_playing.js"],
          },
          () => {
            void chrome.runtime.lastError;
          }
        );
        chrome.scripting.executeScript(
          {
            target: { tabId: activeTabId, allFrames: true },
            files: ["keep_playing_bridge.js", "content.js"],
          },
          () => {
            if (chrome.runtime.lastError) {
              updateStatus(false, "Video Yok");
              return;
            }
            setTimeout(() => {
              sendMessage({ action: "getState" }, handleStateResponse);
            }, 100);
          }
        );
      } else {
        handleStateResponse(res);
      }
    });
  });

  function handleStateResponse(res) {
    if (!res) {
      updateStatus(false, "Video Yok");
      return;
    }

    if (res.hasVideo) {
      updateStatus(true, "Video Algılandı");
    } else {
      updateStatus(false, "Video Bekleniyor");
    }

    if (res.state) {
      syncUI(res.state);
    }
  }

  function updateStatus(connected, text) {
    statusBadge.className = "status-badge " + (connected ? "connected" : "checking");
    statusText.textContent = text;
  }

  function syncUI(state) {
    // Sync mode cards
    modeCards.forEach((card) => {
      card.classList.toggle("active", card.dataset.mode === state.mode);
    });

    // Sync alignment buttons
    alignBtns.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.align === state.alignment);
    });

    // Sync sliders
    if (state.custom) {
      const z = state.custom.zoomX || 133;
      zoomSlider.value = z;
      zoomVal.textContent = `${z}%`;

      const p = state.custom.panY || 0;
      panSlider.value = p;
      panVal.textContent = `${p > 0 ? "+" : ""}${p}px`;
    }

    // Sync quickbar checkbox only if storage didn't already provide authoritative value
    if (!quickbarLoadedFromStorage && state.quickbarEnabled !== undefined) {
      quickbarToggle.checked = state.quickbarEnabled;
    }
  }

  // ----------------------------------------------------
  // Event Handlers
  // ----------------------------------------------------

  // Mode Selection
  modeCards.forEach((card) => {
    card.addEventListener("click", () => {
      const mode = card.dataset.mode;
      modeCards.forEach((c) => c.classList.remove("active"));
      card.classList.add("active");

      sendMessage({ action: "setMode", mode: mode });
    });
  });

  // Alignment Selection
  alignBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const align = btn.dataset.align;
      alignBtns.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");

      // Switch to crop mode if in normal mode
      const activeModeCard = document.querySelector(".mode-card[data-mode='crop']");
      if (activeModeCard) {
        modeCards.forEach((c) => c.classList.remove("active"));
        activeModeCard.classList.add("active");
      }

      sendMessage({ action: "setMode", mode: "crop", alignment: align });
    });
  });

  // Zoom Slider
  zoomSlider.addEventListener("input", (e) => {
    const val = parseInt(e.target.value, 10);
    zoomVal.textContent = `${val}%`;

    modeCards.forEach((c) => c.classList.remove("active"));

    sendMessage({
      action: "setCustom",
      custom: {
        zoomX: val,
        zoomY: val,
      },
    });
  });

  // Pan Slider (Vertical)
  panSlider.addEventListener("input", (e) => {
    const val = parseInt(e.target.value, 10);
    panVal.textContent = `${val > 0 ? "+" : ""}${val}px`;

    sendMessage({
      action: "setCustom",
      custom: {
        panY: val,
      },
    });
  });

  // Quickbar Toggle
  quickbarToggle.addEventListener("change", (e) => {
    const enabled = e.target.checked;
    chrome.storage.local.get(["uw_global_settings"], (res) => {
      const global = res["uw_global_settings"] || {};
      global.quickbarEnabled = enabled;
      chrome.storage.local.set({ uw_global_settings: global });
    });
    sendMessage({
      action: "toggleQuickbar",
      enabled: enabled,
    });
  });

  // Reset Button
  resetBtn.addEventListener("click", () => {
    sendMessage({ action: "reset" }, (res) => {
      if (res && res.state) {
        syncUI(res.state);
      } else {
        modeCards.forEach((c) => c.classList.toggle("active", c.dataset.mode === "normal"));
        alignBtns.forEach((b) => b.classList.toggle("active", b.dataset.align === "center"));
        zoomSlider.value = 133;
        zoomVal.textContent = "133%";
        panSlider.value = 0;
        panVal.textContent = "0px";
      }
    });
  });

  function sendMessage(msg, callback) {
    if (!activeTabId) return;
    chrome.tabs.sendMessage(activeTabId, msg, (response) => {
      if (callback) callback(response);
    });
  }
});
