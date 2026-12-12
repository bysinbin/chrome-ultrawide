/**
 * UltraWide Video Pro - Content Script
 * Universal 21:9 & 32:9 Video Experience with Global Auto-Apply
 */

(function () {
  "use strict";

  // Prevent double injection
  if (window.__uwVideoProInjected) return;
  window.__uwVideoProInjected = true;

  // Active state
  const state = {
    mode: "normal", // 'normal', 'crop', 'stretch', 'cinema', 'custom'
    alignment: "center", // 'center', 'top', 'bottom'
    custom: {
      zoomX: 133,
      zoomY: 133,
      panY: 0,
    },
    quickbarEnabled: true,
    manualOverride: false, // true if user manually changed mode on this page
    lastVideo: null,
  };

  // Global settings cache
  let globalSettings = {
    globalMode: "off", // 'off', 'crop', 'stretch', 'cinema'
    quickbarEnabled: true,
    quickbarPos: null, // { xPct: number, yPct: number } or null for default top-right
  };

  // Toast / OSD elements
  let toastTimer = null;
  let quickbarContainer = null;
  let quickbarHideTimer = null;
  let quickbarHovered = false;
  let quickbarDragging = false;
  let suppressNextQuickbarClick = false;

  function getOverlayHost() {
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsEl && fsEl.tagName !== "VIDEO" && fsEl.tagName !== "IFRAME") {
      return fsEl;
    }
    return document.body || document.documentElement;
  }

  // ----------------------------------------------------
  // Video Finder
  // ----------------------------------------------------
  function getAllVideos() {
    const list = Array.from(document.querySelectorAll("video"));

    // Also inspect open shadow roots
    function findInShadow(root) {
      if (!root || !root.querySelectorAll) return;
      const elements = root.querySelectorAll("*");
      for (const el of elements) {
        if (el.shadowRoot) {
          const shadowVideos = el.shadowRoot.querySelectorAll("video");
          shadowVideos.forEach((v) => list.push(v));
          findInShadow(el.shadowRoot);
        }
      }
    }
    findInShadow(document.body);

    return list;
  }

  function getActiveVideo() {
    const videos = getAllVideos();
    if (!videos.length) return null;
    if (videos.length === 1) return videos[0];

    // 1. Check for playing video
    const playing = videos.filter((v) => !v.paused && v.readyState > 2);
    if (playing.length === 1) return playing[0];
    if (playing.length > 1) {
      return playing.reduce((prev, curr) =>
        prev.offsetWidth * prev.offsetHeight > curr.offsetWidth * curr.offsetHeight ? prev : curr
      );
    }

    // 2. Check for fullscreen video or inside fullscreen element
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsEl) {
      if (fsEl.tagName === "VIDEO") return fsEl;
      const fsVideo = fsEl.querySelector("video");
      if (fsVideo) return fsVideo;
    }

    // 3. Fallback: Largest visible video
    return videos.reduce((prev, curr) =>
      prev.offsetWidth * prev.offsetHeight > curr.offsetWidth * curr.offsetHeight ? prev : curr
    );
  }

  // ----------------------------------------------------
  // Aspect Ratio & Scale Math
  // ----------------------------------------------------
  function calculateScales(video) {
    const screenW = window.innerWidth;
    const screenH = window.innerHeight;
    const screenAR = screenW / screenH;

    let videoW = video.videoWidth || 1920;
    let videoH = video.videoHeight || 1080;
    let videoAR = videoW / videoH;

    // Fill factor: Screen width / video width in current aspect
    // E.g. For 21:9 monitor (2.388) vs 16:9 video (1.777) => ~1.343x
    let fillFactor = screenAR > videoAR ? screenAR / videoAR : 21 / 16;
    if (fillFactor < 1.05) fillFactor = 1.3333;

    let scaleX = 1.0;
    let scaleY = 1.0;
    let panY = 0;
    let origin = "center center";

    switch (state.mode) {
      case "crop":
        scaleX = fillFactor;
        scaleY = fillFactor;
        if (state.alignment === "top") {
          origin = "center top";
        } else if (state.alignment === "bottom") {
          origin = "center bottom";
        } else {
          origin = "center center";
        }
        break;

      case "stretch":
        scaleX = fillFactor;
        scaleY = 1.0;
        origin = "center center";
        break;

      case "cinema":
        // 21:9 movie letterboxed inside 16:9 stream
        scaleX = fillFactor;
        scaleY = fillFactor;
        origin = "center center";
        break;

      case "custom":
        scaleX = (state.custom.zoomX || 100) / 100;
        scaleY = (state.custom.zoomY || 100) / 100;
        panY = state.custom.panY || 0;
        origin = "center center";
        break;

      case "normal":
      default:
        scaleX = 1.0;
        scaleY = 1.0;
        origin = "center center";
        break;
    }

    // Manual Pan offset overlay (if set)
    if (state.custom.panY && state.mode !== "normal" && state.mode !== "custom") {
      panY = state.custom.panY;
    }

    return { scaleX, scaleY, panY, origin, fillFactor, screenAR, videoAR };
  }

  // ----------------------------------------------------
  // Apply Transformation
  // ----------------------------------------------------
  function applyTransformation() {
    const video = getActiveVideo();
    if (!video) return;
    state.lastVideo = video;

    const { scaleX, scaleY, panY, origin } = calculateScales(video);

    if (state.mode === "normal") {
      video.classList.remove("uw-video-active");
      video.style.removeProperty("transform");
      video.style.removeProperty("transform-origin");
      if (video.parentElement) {
        video.parentElement.classList.remove("uw-container-clip");
      }
    } else {
      video.classList.add("uw-video-active");
      if (video.parentElement) {
        video.parentElement.classList.add("uw-container-clip");
      }
      video.style.setProperty("transform-origin", origin, "important");
      const transformStr = `translate3d(0px, ${panY}px, 0px) scale(${scaleX.toFixed(4)}, ${scaleY.toFixed(4)})`;
      video.style.setProperty("transform", transformStr, "important");
    }

    updateQuickbarState();
  }

  // ----------------------------------------------------
  // Automatic Video Detection & Global Apply
  // ----------------------------------------------------
  function checkAndAutoApply(video) {
    if (state.manualOverride) return;

    if (globalSettings.globalMode && globalSettings.globalMode !== "off") {
      if (state.mode !== globalSettings.globalMode) {
        state.mode = globalSettings.globalMode;
        applyTransformation();
        showToast(
          globalSettings.globalMode === "stretch" ? "Otomatik Yatay Yay (Stretch)" : "Otomatik Kırp & Doldur (21:9)",
          "GENEL MOD"
        );
      }
    }
  }

  function hookVideoEvents(video) {
    if (!video || video.__uwHooked) return;
    video.__uwHooked = true;

    // When video starts playing or metadata is ready, trigger auto-check
    video.addEventListener("play", () => checkAndAutoApply(video));
    video.addEventListener("playing", () => checkAndAutoApply(video));
    video.addEventListener("loadedmetadata", () => checkAndAutoApply(video));

    // If already playing or ready, apply immediately
    if (!video.paused || video.readyState >= 2) {
      checkAndAutoApply(video);
    }
  }

  // ----------------------------------------------------
  // HUD Toast Notification
  // ----------------------------------------------------
  function showToast(message, badgeText = "ULTRAWIDE") {
    const host = getOverlayHost();
    if (!host) return;

    let container = document.getElementById("uw-toast-container");
    if (!container) {
      container = document.createElement("div");
      container.id = "uw-toast-container";
    }
    if (container.parentNode !== host) {
      host.appendChild(container);
    }

    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }

    container.innerHTML = `
      <div class="uw-toast">
        <span class="uw-toast-badge">${badgeText}</span>
        <span>${message}</span>
      </div>
    `;

    const toast = container.querySelector(".uw-toast");
    toastTimer = setTimeout(() => {
      if (toast) {
        toast.classList.add("uw-toast-fadeout");
        setTimeout(() => {
          if (container && container.parentNode) {
            container.innerHTML = "";
          }
        }, 250);
      }
    }, 1800);
  }

  // ----------------------------------------------------
  // Floating Quick Control Bar
  // ----------------------------------------------------
  function setQuickbarEnabled(enabled) {
    state.quickbarEnabled = !!enabled;
    if (!quickbarContainer) return;

    if (!state.quickbarEnabled) {
      if (quickbarHideTimer) {
        clearTimeout(quickbarHideTimer);
        quickbarHideTimer = null;
      }
      quickbarHovered = false;
      quickbarContainer.classList.remove("uw-visible");
      quickbarContainer.classList.add("uw-disabled");
    } else {
      quickbarContainer.classList.remove("uw-disabled");
      applyQuickbarPosition();
    }
  }

  function applyQuickbarPosition() {
    if (!quickbarContainer) return;

    const pos = globalSettings.quickbarPos;
    if (
      !pos ||
      typeof pos.xPct !== "number" ||
      typeof pos.yPct !== "number" ||
      Number.isNaN(pos.xPct) ||
      Number.isNaN(pos.yPct)
    ) {
      quickbarContainer.style.removeProperty("left");
      quickbarContainer.style.removeProperty("top");
      quickbarContainer.style.removeProperty("right");
      quickbarContainer.style.removeProperty("bottom");
      return;
    }

    const rect = quickbarContainer.getBoundingClientRect();
    const width = rect.width || quickbarContainer.offsetWidth || 360;
    const height = rect.height || quickbarContainer.offsetHeight || 40;
    const margin = 8;

    const maxLeft = Math.max(margin, window.innerWidth - width - margin);
    const maxTop = Math.max(margin, window.innerHeight - height - margin);

    const clampedX = Math.min(1, Math.max(0, pos.xPct));
    const clampedY = Math.min(1, Math.max(0, pos.yPct));

    const left = Math.round(margin + clampedX * (maxLeft - margin));
    const top = Math.round(margin + clampedY * (maxTop - margin));

    quickbarContainer.style.setProperty("left", `${left}px`, "important");
    quickbarContainer.style.setProperty("top", `${top}px`, "important");
    quickbarContainer.style.setProperty("right", "auto", "important");
    quickbarContainer.style.setProperty("bottom", "auto", "important");
  }

  function persistQuickbarSettings(patch) {
    if (!chrome.storage || !chrome.storage.local) return;
    chrome.storage.local.get(["uw_global_settings"], (res) => {
      const global = res["uw_global_settings"] || {};
      Object.assign(global, patch);
      chrome.storage.local.set({ uw_global_settings: global });
    });
  }

  function scheduleQuickbarHide(delay = 2000) {
    if (quickbarHideTimer) clearTimeout(quickbarHideTimer);
    quickbarHideTimer = setTimeout(() => {
      quickbarHideTimer = null;
      if (!quickbarHovered && !quickbarDragging && quickbarContainer) {
        quickbarContainer.classList.remove("uw-visible");
      }
    }, delay);
  }

  function initQuickbar() {
    if (document.getElementById("uw-quickbar-container")) return;
    const host = getOverlayHost();
    if (!host) return;

    quickbarContainer = document.createElement("div");
    quickbarContainer.id = "uw-quickbar-container";
    if (!state.quickbarEnabled) {
      quickbarContainer.classList.add("uw-disabled");
    }
    quickbarContainer.innerHTML = `
      <div class="uw-quickbar">
        <span class="uw-drag-handle" title="Sürükleyip taşı (Çift tık: varsayılan konum)" aria-label="Menüyü Taşı">
          <svg width="12" height="16" viewBox="0 0 12 16" fill="currentColor">
            <circle cx="3.5" cy="3" r="1.2"></circle>
            <circle cx="8.5" cy="3" r="1.2"></circle>
            <circle cx="3.5" cy="8" r="1.2"></circle>
            <circle cx="8.5" cy="8" r="1.2"></circle>
            <circle cx="3.5" cy="13" r="1.2"></circle>
            <circle cx="8.5" cy="13" r="1.2"></circle>
          </svg>
        </span>
        <button class="uw-quick-btn" data-mode="normal" title="Orijinal 16:9 Oran">16:9</button>
        <button class="uw-quick-btn" data-mode="crop" title="Kırp ve 21:9 Ekrana Doldur">🔍 Kırp</button>
        <button class="uw-quick-btn" data-mode="stretch" title="Yatay Genişlet (Görüntüyü Yay)">↔️ Yay</button>
        <div class="uw-divider"></div>
        <button class="uw-quick-btn" data-align="top" title="Üst Hizalı">⬆️ Üst</button>
        <button class="uw-quick-btn" data-align="center" title="Merkez Hizalama">🎯 Merkez</button>
        <button class="uw-quick-btn" data-align="bottom" title="Alt Hizalı (Altyazı Koruma)">⬇️ Alt</button>
        <div class="uw-divider"></div>
        <button class="uw-quick-btn" data-action="close" title="Menüyü Kapat (Eklentiden tekrar açabilirsiniz)">✕</button>
      </div>
    `;

    host.appendChild(quickbarContainer);
    applyQuickbarPosition();

    // Keep visible while hovering over quickbar
    quickbarContainer.addEventListener("mouseenter", () => {
      quickbarHovered = true;
      if (quickbarHideTimer) {
        clearTimeout(quickbarHideTimer);
        quickbarHideTimer = null;
      }
    });

    quickbarContainer.addEventListener("mouseleave", () => {
      quickbarHovered = false;
      if (state.quickbarEnabled && !quickbarDragging) {
        scheduleQuickbarHide(1600);
      }
    });

    // Double click drag handle to reset position to default top-right
    const dragHandle = quickbarContainer.querySelector(".uw-drag-handle");
    if (dragHandle) {
      dragHandle.addEventListener("dblclick", (e) => {
        e.preventDefault();
        e.stopPropagation();
        globalSettings.quickbarPos = null;
        applyQuickbarPosition();
        persistQuickbarSettings({ quickbarPos: null });
        showToast("Menü konumu sıfırlandı", "KONUM");
      });
    }

    // Drag & Drop repositioning
    quickbarContainer.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;

      const onHandle = !!e.target.closest(".uw-drag-handle");
      const startX = e.clientX;
      const startY = e.clientY;
      const rect = quickbarContainer.getBoundingClientRect();
      const startLeft = rect.left;
      const startTop = rect.top;
      const threshold = onHandle ? 2 : 6;

      let dragging = false;
      let latestLeft = startLeft;
      let latestTop = startTop;

      const onPointerMove = (moveEvent) => {
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;

        if (!dragging) {
          if (Math.hypot(dx, dy) < threshold) return;
          dragging = true;
          quickbarDragging = true;
          suppressNextQuickbarClick = true;
          quickbarContainer.classList.add("uw-dragging");
          if (quickbarHideTimer) {
            clearTimeout(quickbarHideTimer);
            quickbarHideTimer = null;
          }
        }

        moveEvent.preventDefault();
        const margin = 8;
        const maxLeft = Math.max(margin, window.innerWidth - rect.width - margin);
        const maxTop = Math.max(margin, window.innerHeight - rect.height - margin);

        latestLeft = Math.round(Math.min(Math.max(margin, startLeft + dx), maxLeft));
        latestTop = Math.round(Math.min(Math.max(margin, startTop + dy), maxTop));

        quickbarContainer.style.setProperty("left", `${latestLeft}px`, "important");
        quickbarContainer.style.setProperty("top", `${latestTop}px`, "important");
        quickbarContainer.style.setProperty("right", "auto", "important");
        quickbarContainer.style.setProperty("bottom", "auto", "important");
      };

      const onPointerUp = () => {
        window.removeEventListener("pointermove", onPointerMove, true);
        window.removeEventListener("pointerup", onPointerUp, true);
        window.removeEventListener("pointercancel", onPointerUp, true);

        if (dragging) {
          quickbarDragging = false;
          quickbarContainer.classList.remove("uw-dragging");

          const margin = 8;
          const maxLeft = Math.max(margin, window.innerWidth - rect.width - margin);
          const maxTop = Math.max(margin, window.innerHeight - rect.height - margin);
          const xPct = maxLeft > margin ? (latestLeft - margin) / (maxLeft - margin) : 1;
          const yPct = maxTop > margin ? (latestTop - margin) / (maxTop - margin) : 0;

          globalSettings.quickbarPos = { xPct, yPct };
          persistQuickbarSettings({ quickbarPos: globalSettings.quickbarPos });

          setTimeout(() => {
            suppressNextQuickbarClick = false;
          }, 50);

          if (!quickbarHovered) {
            scheduleQuickbarHide(2000);
          }
        }
      };

      window.addEventListener("pointermove", onPointerMove, true);
      window.addEventListener("pointerup", onPointerUp, true);
      window.addEventListener("pointercancel", onPointerUp, true);
    });

    // Click events
    quickbarContainer.addEventListener("click", (e) => {
      if (suppressNextQuickbarClick) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      const btn = e.target.closest(".uw-quick-btn");
      if (!btn) return;

      e.stopPropagation();
      const mode = btn.dataset.mode;
      const align = btn.dataset.align;
      const action = btn.dataset.action;

      if (mode) {
        state.manualOverride = true;
        setMode(mode);
      } else if (align) {
        state.manualOverride = true;
        setAlignment(align);
      } else if (action === "close") {
        setQuickbarEnabled(false);
        persistQuickbarSettings({ quickbarEnabled: false });
        showToast("Video üstü menü kapatıldı (Eklentiden açabilirsiniz)", "KAPATILDI");
      }
    });

    // Auto hide / show on mouse move
    window.addEventListener(
      "mousemove",
      (e) => {
        if (!state.quickbarEnabled || quickbarDragging) return;
        const video = getActiveVideo();
        if (!video) {
          if (!quickbarHovered) {
            quickbarContainer.classList.remove("uw-visible");
          }
          return;
        }

        const isFullscreen = !!(document.fullscreenElement || document.webkitFullscreenElement);
        const rect = video.getBoundingClientRect();
        const isNearVideo =
          rect.width > 0 &&
          rect.height > 0 &&
          e.clientX >= rect.left - 30 &&
          e.clientX <= rect.right + 30 &&
          e.clientY >= rect.top - 30 &&
          e.clientY <= rect.bottom + 30;

        const qbRect = quickbarContainer.getBoundingClientRect();
        const isOverQuickbar =
          quickbarContainer.classList.contains("uw-visible") &&
          qbRect.width > 0 &&
          e.clientX >= qbRect.left - 16 &&
          e.clientX <= qbRect.right + 16 &&
          e.clientY >= qbRect.top - 16 &&
          e.clientY <= qbRect.bottom + 16;

        if (isFullscreen || isNearVideo || quickbarHovered || isOverQuickbar) {
          applyQuickbarPosition();
          quickbarContainer.classList.add("uw-visible");
          if (!quickbarHovered && !isOverQuickbar) {
            scheduleQuickbarHide(2500);
          } else if (quickbarHideTimer) {
            clearTimeout(quickbarHideTimer);
            quickbarHideTimer = null;
          }
        } else if (quickbarContainer.classList.contains("uw-visible") && !quickbarHideTimer) {
          // Give user enough grace time to move cursor from video to the floating bar
          scheduleQuickbarHide(1500);
        }
      },
      { passive: true }
    );

    // Hide immediately when cursor leaves page
    document.addEventListener("mouseleave", () => {
      quickbarHovered = false;
      if (!quickbarDragging && quickbarContainer) {
        quickbarContainer.classList.remove("uw-visible");
      }
    });
  }

  function updateQuickbarState() {
    if (!quickbarContainer) return;
    const btns = quickbarContainer.querySelectorAll(".uw-quick-btn");
    btns.forEach((btn) => {
      btn.classList.remove("uw-active");
      if (btn.dataset.mode && btn.dataset.mode === state.mode) {
        btn.classList.add("uw-active");
      }
      if (btn.dataset.align && btn.dataset.align === state.alignment && state.mode === "crop") {
        btn.classList.add("uw-active");
      }
    });
  }

  // ----------------------------------------------------
  // Actions & Mode Switches
  // ----------------------------------------------------
  function setMode(newMode) {
    state.mode = newMode;
    applyTransformation();

    const modeLabels = {
      normal: "Orijinal (16:9)",
      crop: "Kırp & Doldur (21:9 Tam Ekran)",
      stretch: "Yatay Yay (Stretch)",
      cinema: "21:9 Sinema Modu",
      custom: "Özel Ölçekleme",
    };
    showToast(modeLabels[newMode] || newMode, "MOD");
  }

  function setAlignment(newAlign) {
    state.alignment = newAlign;
    if (state.mode === "normal") {
      state.mode = "crop";
    }
    applyTransformation();

    const alignLabels = {
      center: "Merkez Hizalama",
      top: "Üst Hizalı Odak",
      bottom: "Alt Hizalı (Altyazı Dostu)",
    };
    showToast(alignLabels[newAlign] || newAlign, "HİZALAMA");
  }

  function resetAll() {
    state.mode = "normal";
    state.alignment = "center";
    state.custom.panY = 0;
    state.custom.zoomX = 133;
    state.custom.zoomY = 133;
    applyTransformation();
    showToast("Varsayılan Orijinal Boyut (16:9)", "SIFIRLANDI");
  }

  function cycleNextMode() {
    state.manualOverride = true;
    const cycle = ["normal", "crop", "stretch"];
    const nextIdx = (cycle.indexOf(state.mode) + 1) % cycle.length;
    setMode(cycle[nextIdx]);
  }

  function cyclePrevMode() {
    state.manualOverride = true;
    const cycle = ["normal", "crop", "stretch"];
    let prevIdx = cycle.indexOf(state.mode) - 1;
    if (prevIdx < 0) prevIdx = cycle.length - 1;
    setMode(cycle[prevIdx]);
  }

  // ----------------------------------------------------
  // Keyboard Shortcuts Handler
  // ----------------------------------------------------
  window.addEventListener(
    "keydown",
    (e) => {
      const target = e.target;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable ||
          (target.getAttribute && target.getAttribute("role") === "textbox"))
      ) {
        return;
      }

      const key = e.key.toLowerCase();

      // 'Z': Cycle modes (Normal -> Crop -> Stretch)
      if (key === "z" && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (e.shiftKey) {
          cyclePrevMode();
        } else {
          cycleNextMode();
        }
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      // 'Shift + Up / Down': Dikey Kaydırma (Pan Y)
      if (e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        e.preventDefault();
        state.manualOverride = true;
        const delta = e.key === "ArrowUp" ? -15 : 15;
        state.custom.panY = (state.custom.panY || 0) + delta;
        if (state.mode === "normal") state.mode = "crop";
        applyTransformation();
        showToast(`Dikey Konum: ${state.custom.panY > 0 ? "+" : ""}${state.custom.panY}px`, "PAN");
        return;
      }

      // 'Shift + +' / '=': Zoom Artır
      if (e.shiftKey && (e.key === "+" || e.key === "=")) {
        e.preventDefault();
        state.manualOverride = true;
        state.mode = "custom";
        state.custom.zoomX = Math.min(250, (state.custom.zoomX || 133) + 5);
        state.custom.zoomY = Math.min(250, (state.custom.zoomY || 133) + 5);
        applyTransformation();
        showToast(`Zoom: ${state.custom.zoomX}%`, "ZOOM");
        return;
      }

      // 'Shift + -': Zoom Azalt
      if (e.shiftKey && (e.key === "-" || e.key === "_")) {
        e.preventDefault();
        state.manualOverride = true;
        state.mode = "custom";
        state.custom.zoomX = Math.max(90, (state.custom.zoomX || 133) - 5);
        state.custom.zoomY = Math.max(90, (state.custom.zoomY || 133) - 5);
        applyTransformation();
        showToast(`Zoom: ${state.custom.zoomX}%`, "ZOOM");
        return;
      }

      // 'Shift + 0': Sıfırla
      if (e.shiftKey && e.key === "0") {
        e.preventDefault();
        state.manualOverride = true;
        resetAll();
        return;
      }
    },
    true
  );

  // ----------------------------------------------------
  // Storage & Global Settings
  // ----------------------------------------------------
  function loadGlobalSettings() {
    if (!chrome.storage || !chrome.storage.local) return;
    chrome.storage.local.get(["uw_global_settings"], (res) => {
      const global = res["uw_global_settings"] || {};
      if (global.globalMode) {
        globalSettings.globalMode = global.globalMode;
      }
      if (global.quickbarPos !== undefined) {
        globalSettings.quickbarPos = global.quickbarPos;
        applyQuickbarPosition();
      }
      if (global.quickbarEnabled !== undefined) {
        globalSettings.quickbarEnabled = global.quickbarEnabled;
        setQuickbarEnabled(global.quickbarEnabled);
      }

      // Auto-apply global mode on page load if videos already exist
      getAllVideos().forEach((v) => {
        hookVideoEvents(v);
        checkAndAutoApply(v);
      });
    });
  }

  // Listen for storage changes across tabs
  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.uw_global_settings) {
        const newVal = changes.uw_global_settings.newValue || {};
        if (newVal.globalMode) {
          globalSettings.globalMode = newVal.globalMode;
          if (!state.manualOverride) {
            if (globalSettings.globalMode !== "off") {
              state.mode = globalSettings.globalMode;
            } else {
              state.mode = "normal";
            }
            applyTransformation();
          }
        }
        if (newVal.quickbarPos !== undefined) {
          globalSettings.quickbarPos = newVal.quickbarPos;
          applyQuickbarPosition();
        }
        if (newVal.quickbarEnabled !== undefined) {
          globalSettings.quickbarEnabled = newVal.quickbarEnabled;
          setQuickbarEnabled(newVal.quickbarEnabled);
        }
      }
    });
  }

  // ----------------------------------------------------
  // Messages from Popup
  // ----------------------------------------------------
  if (chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
      if (request.action === "getState") {
        const video = getActiveVideo();
        const hasVideo = !!video;
        const details = video ? calculateScales(video) : null;
        sendResponse({
          state,
          hasVideo,
          details,
          domain: window.location.hostname,
        });
      } else if (request.action === "setMode") {
        state.manualOverride = true;
        if (request.mode) state.mode = request.mode;
        if (request.alignment) state.alignment = request.alignment;
        applyTransformation();
        sendResponse({ success: true, state });
      } else if (request.action === "setCustom") {
        state.manualOverride = true;
        state.mode = "custom";
        if (request.custom) {
          state.custom = { ...state.custom, ...request.custom };
        }
        applyTransformation();
        sendResponse({ success: true, state });
      } else if (request.action === "reset") {
        state.manualOverride = false;
        resetAll();
        sendResponse({ success: true, state });
      } else if (request.action === "toggleQuickbar") {
        setQuickbarEnabled(!!request.enabled);
        persistQuickbarSettings({ quickbarEnabled: state.quickbarEnabled });
        sendResponse({ success: true, enabled: state.quickbarEnabled });
      } else if (request.action === "resetQuickbarPos") {
        globalSettings.quickbarPos = null;
        applyQuickbarPosition();
        persistQuickbarSettings({ quickbarPos: null });
        sendResponse({ success: true });
      }
      return true;
    });
  }

  // ----------------------------------------------------
  // Dynamic DOM & Resize Observers
  // ----------------------------------------------------
  function syncOverlayHost() {
    const host = getOverlayHost();
    if (!host) return;
    if (quickbarContainer && quickbarContainer.parentNode !== host) {
      host.appendChild(quickbarContainer);
    }
    const toastContainer = document.getElementById("uw-toast-container");
    if (toastContainer && toastContainer.parentNode !== host) {
      host.appendChild(toastContainer);
    }
    applyQuickbarPosition();
  }

  document.addEventListener("fullscreenchange", () => {
    syncOverlayHost();
    setTimeout(() => {
      syncOverlayHost();
      applyTransformation();
    }, 100);
  });
  document.addEventListener("webkitfullscreenchange", () => {
    syncOverlayHost();
    setTimeout(() => {
      syncOverlayHost();
      applyTransformation();
    }, 100);
  });
  window.addEventListener("resize", () => {
    applyQuickbarPosition();
    if (state.mode !== "normal") {
      applyTransformation();
    }
  });

  // Observe dynamically created videos (SPAs: YouTube, Netflix, Tabii, Twitch vb.)
  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (!node || node.nodeType !== 1) continue;
        if (node.tagName === "VIDEO") {
          hookVideoEvents(node);
        } else if (node.querySelectorAll) {
          const vids = node.querySelectorAll("video");
          vids.forEach((v) => hookVideoEvents(v));
        }
      }
    }
  });

  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });

  // Initial setup
  function init() {
    initQuickbar();
    loadGlobalSettings();

    // Hook existing videos
    getAllVideos().forEach((v) => hookVideoEvents(v));
    setTimeout(applyTransformation, 500);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
