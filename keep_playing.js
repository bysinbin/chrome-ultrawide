/**
 * UltraWide Video Pro - Keep Playing on Unfocus (MAIN World)
 * Prevents Instagram (and optionally other video sites) from pausing videos
 * when the browser window loses focus (blur) or the tab becomes hidden.
 */

(function () {
  "use strict";

  if (window.__uwKeepPlayingInjected) return;
  window.__uwKeepPlayingInjected = true;

  const CONFIG_ATTR = "data-uw-keep-playing";
  const CONFIG_EVENT = "uw:keepPlayingConfig";

  // Modes:
  // 'instagram' -> Active on instagram.com (default)
  // 'all'       -> Active on instagram.com + any site while a video is playing
  // 'off'       -> Disabled
  let mode = "instagram";

  function syncModeFromAttr() {
    try {
      const root = document.documentElement;
      if (!root) return;
      const val = root.getAttribute(CONFIG_ATTR);
      if (val === "instagram" || val === "all" || val === "off") {
        mode = val;
      }
    } catch (_) {}
  }

  syncModeFromAttr();
  document.addEventListener(CONFIG_EVENT, syncModeFromAttr, true);

  const hostname = (window.location.hostname || "").toLowerCase();
  const isInstagram =
    hostname === "instagram.com" || hostname.endsWith(".instagram.com");

  // ----------------------------------------------------
  // Save native APIs before overriding
  // ----------------------------------------------------
  const hiddenDesc = Object.getOwnPropertyDescriptor(Document.prototype, "hidden");
  const visDesc = Object.getOwnPropertyDescriptor(Document.prototype, "visibilityState");
  const webkitHiddenDesc = Object.getOwnPropertyDescriptor(Document.prototype, "webkitHidden");
  const webkitVisDesc = Object.getOwnPropertyDescriptor(Document.prototype, "webkitVisibilityState");
  const nativeHasFocus = Document.prototype.hasFocus;
  const nativePause = HTMLMediaElement.prototype.pause;

  function isRealHidden() {
    try {
      return !!(hiddenDesc && hiddenDesc.get && hiddenDesc.get.call(document));
    } catch (_) {
      return false;
    }
  }

  function isRealFocused() {
    try {
      return nativeHasFocus ? !!nativeHasFocus.call(document) : true;
    } catch (_) {
      return true;
    }
  }

  // ----------------------------------------------------
  // Video Playback & User Interaction Tracking
  // ----------------------------------------------------
  let lastPlayingTimestamp = 0;
  let lastUnfocusTimestamp = 0;
  let lastUserInteractionTimestamp = 0;

  function isVideoPlaying(video) {
    return !!(video && !video.paused && !video.ended && video.readyState > 0);
  }

  function hasActiveVideo() {
    try {
      const videos = document.querySelectorAll("video");
      for (let i = 0; i < videos.length; i++) {
        if (isVideoPlaying(videos[i])) {
          lastPlayingTimestamp = Date.now();
          return true;
        }
      }
    } catch (_) {}
    return Date.now() - lastPlayingTimestamp < 3000;
  }

  function shouldKeepPlaying() {
    if (mode === "off") return false;
    if (isInstagram) return true; // Applies in both 'instagram' and 'all' modes
    if (mode === "all") return hasActiveVideo();
    return false;
  }

  function isEditableElement(el) {
    if (!el || el === window || el === document) return false;
    const tag = el.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    if (el.isContentEditable) return true;
    if (el.getAttribute && el.getAttribute("role") === "textbox") return true;
    return false;
  }

  // Track video play activity
  document.addEventListener(
    "playing",
    (e) => {
      if (e.target && e.target.tagName === "VIDEO") {
        lastPlayingTimestamp = Date.now();
      }
    },
    true
  );

  // Track genuine in-page user interactions (so manual pause & hover-scroll still work)
  const markUserInteraction = () => {
    lastUserInteractionTimestamp = Date.now();
  };

  window.addEventListener("pointerdown", markUserInteraction, true);
  window.addEventListener("mousedown", markUserInteraction, true);
  window.addEventListener("touchstart", markUserInteraction, true);
  window.addEventListener("wheel", markUserInteraction, { capture: true, passive: true });
  window.addEventListener(
    "keydown",
    (e) => {
      // Ignore modifier/OS switch keys & browser shortcuts (e.g. Alt+Tab, Ctrl+Tab, Ctrl+2, Win+D)
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const k = e.key;
      if (
        k === "Alt" ||
        k === "Meta" ||
        k === "Control" ||
        k === "Shift" ||
        k === "Tab" ||
        k === "OS" ||
        k === "ContextMenu"
      ) {
        return;
      }
      lastUserInteractionTimestamp = Date.now();
    },
    true
  );

  // ----------------------------------------------------
  // Layer 1: Page Visibility & Document Focus API Spoofing
  // ----------------------------------------------------
  try {
    if (hiddenDesc && hiddenDesc.configurable) {
      Object.defineProperty(Document.prototype, "hidden", {
        configurable: true,
        enumerable: true,
        get() {
          if (shouldKeepPlaying()) return false;
          return hiddenDesc.get ? hiddenDesc.get.call(this) : false;
        },
      });
    }
  } catch (_) {}

  try {
    if (webkitHiddenDesc && webkitHiddenDesc.configurable) {
      Object.defineProperty(Document.prototype, "webkitHidden", {
        configurable: true,
        enumerable: true,
        get() {
          if (shouldKeepPlaying()) return false;
          return webkitHiddenDesc.get ? webkitHiddenDesc.get.call(this) : false;
        },
      });
    }
  } catch (_) {}

  try {
    if (visDesc && visDesc.configurable) {
      Object.defineProperty(Document.prototype, "visibilityState", {
        configurable: true,
        enumerable: true,
        get() {
          if (shouldKeepPlaying()) return "visible";
          return visDesc.get ? visDesc.get.call(this) : "visible";
        },
      });
    }
  } catch (_) {}

  try {
    if (webkitVisDesc && webkitVisDesc.configurable) {
      Object.defineProperty(Document.prototype, "webkitVisibilityState", {
        configurable: true,
        enumerable: true,
        get() {
          if (shouldKeepPlaying()) return "visible";
          return webkitVisDesc.get ? webkitVisDesc.get.call(this) : "visible";
        },
      });
    }
  } catch (_) {}

  try {
    if (nativeHasFocus) {
      Document.prototype.hasFocus = function hasFocus() {
        if (shouldKeepPlaying()) return true;
        return nativeHasFocus.call(this);
      };
    }
  } catch (_) {}

  // ----------------------------------------------------
  // Layer 2: Unfocus & Visibility Event Interception
  // ----------------------------------------------------
  function handleVisibilityEvent(e) {
    if (isRealHidden()) {
      lastUnfocusTimestamp = Date.now();
    }
    if (!shouldKeepPlaying()) return;
    e.stopImmediatePropagation();
  }

  function handleBlurEvent(e) {
    const windowLostFocus = !isRealFocused();
    if (windowLostFocus || e.target === window || e.target === document) {
      lastUnfocusTimestamp = Date.now();
    }

    if (!shouldKeepPlaying()) return;

    // Always block window/document level blur
    if (e.target === window || e.target === document) {
      e.stopImmediatePropagation();
      return;
    }

    // If the entire browser window lost focus, block blur on non-editable player containers
    // (preserves normal blur behavior for inputs/comment boxes and in-page focus changes)
    if (windowLostFocus && !isEditableElement(e.target)) {
      e.stopImmediatePropagation();
    }
  }

  function handleFocusOutEvent(e) {
    const windowLostFocus = !isRealFocused();
    if (windowLostFocus && !e.relatedTarget) {
      lastUnfocusTimestamp = Date.now();
    }

    if (!shouldKeepPlaying()) return;

    if (!e.relatedTarget && windowLostFocus) {
      if (e.target === window || e.target === document || !isEditableElement(e.target)) {
        e.stopImmediatePropagation();
      }
    }
  }

  function handleLifecycleEvent(e) {
    lastUnfocusTimestamp = Date.now();
    if (!shouldKeepPlaying()) return;
    if (hasActiveVideo()) {
      e.stopImmediatePropagation();
    }
  }

  // Register on both window and document in capture phase at document_start
  window.addEventListener("visibilitychange", handleVisibilityEvent, true);
  document.addEventListener("visibilitychange", handleVisibilityEvent, true);
  window.addEventListener("webkitvisibilitychange", handleVisibilityEvent, true);
  document.addEventListener("webkitvisibilitychange", handleVisibilityEvent, true);

  window.addEventListener("blur", handleBlurEvent, true);
  document.addEventListener("blur", handleBlurEvent, true);

  window.addEventListener("focusout", handleFocusOutEvent, true);
  document.addEventListener("focusout", handleFocusOutEvent, true);

  window.addEventListener("pagehide", handleLifecycleEvent, true);
  document.addEventListener("freeze", handleLifecycleEvent, true);

  // ----------------------------------------------------
  // Layer 3: Defense-in-Depth Programmatic pause() Guard
  // ----------------------------------------------------
  try {
    if (nativePause) {
      HTMLMediaElement.prototype.pause = function pause() {
        if (
          this &&
          this.tagName === "VIDEO" &&
          shouldKeepPlaying() &&
          isVideoPlaying(this)
        ) {
          const now = Date.now();
          const evtType = window.event && window.event.type;
          const inUnfocusEvent =
            evtType === "blur" ||
            evtType === "focusout" ||
            evtType === "visibilitychange" ||
            evtType === "webkitvisibilitychange" ||
            evtType === "pagehide";
          const justUnfocused = inUnfocusEvent || now - lastUnfocusTimestamp < 1500;
          const recentUserAction = now - lastUserInteractionTimestamp < 400;

          if (justUnfocused && !recentUserAction && (!isRealFocused() || isRealHidden())) {
            // Suppress automatic unfocus/tab-hide pause while preserving manual pause & scrolling
            return;
          }
        }
        return nativePause.apply(this, arguments);
      };
    }
  } catch (_) {}
})();
