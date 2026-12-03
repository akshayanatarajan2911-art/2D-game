(function (global) {
  "use strict";

  const PREVENT_DEFAULT_CODES = new Set([
    "ArrowUp",
    "ArrowDown",
    "ArrowLeft",
    "ArrowRight",
    "Space"
  ]);

  const ACTION_BINDINGS = {
    up: { codes: ["ArrowUp", "KeyW"], keys: ["arrowup", "w"] },
    down: { codes: ["ArrowDown", "KeyS"], keys: ["arrowdown", "s"] },
    left: { codes: ["ArrowLeft", "KeyA"], keys: ["arrowleft", "a"] },
    right: { codes: ["ArrowRight", "KeyD"], keys: ["arrowright", "d"] },
    boost: { codes: ["Space", "ShiftLeft", "ShiftRight"], keys: [" ", "shift"] }
  };

  class Controls {
    constructor(callbacks = {}) {
      this.onRestart = callbacks.onRestart || null;
      this.onStart = callbacks.onStart || null;
      this.onBack = callbacks.onBack || null;
      this.onTogglePause = callbacks.onTogglePause || null;
      this.onToggleMusic = callbacks.onToggleMusic || null;
      this.onToggleSfx = callbacks.onToggleSfx || null;
      this.activeCodes = new Set();
      this.activeKeys = new Set();
      this.touchPointers = new Map();
      this.touchButtons = new Map();
      this.keyBadges = {};
      this._bindEvents();
    }

    registerBadges(badgeMap) {
      this.keyBadges = badgeMap || {};
      this._syncBadges();
    }

    registerTouchButtons(buttons, onTouchUsed) {
      this.touchButtons.clear();
      Array.from(buttons || []).forEach((btn) => {
        const action = btn.dataset.touchAction;
        if (!action) return;
        this.touchButtons.set(action, btn);

        const release = (e) => {
          if (this.touchPointers.has(e.pointerId)) {
            this.touchPointers.delete(e.pointerId);
            this._syncBadges();
          }
        };

        btn.addEventListener("pointerdown", (e) => {
          e.preventDefault();
          if (onTouchUsed) onTouchUsed();
          this.touchPointers.set(e.pointerId, action);
          try {
            btn.setPointerCapture(e.pointerId);
          } catch (_) {}
          this._syncBadges();
        });

        btn.addEventListener("pointerup", release);
        btn.addEventListener("pointercancel", release);
        btn.addEventListener("lostpointercapture", release);
        btn.addEventListener("contextmenu", (e) => e.preventDefault());
      });
    }

    _bindEvents() {
      window.addEventListener("keydown", (e) => {
        if (PREVENT_DEFAULT_CODES.has(e.code)) {
          e.preventDefault();
        }

        if (e.code) this.activeCodes.add(e.code);
        if (e.key) this.activeKeys.add(e.key.toLowerCase());

        if (!e.repeat) {
          const lowerKey = (e.key || "").toLowerCase();
          if (e.code === "KeyR" || lowerKey === "r") {
            if (this.onRestart) this.onRestart();
          } else if (e.code === "KeyM" || lowerKey === "m") {
            if (this.onToggleMusic) this.onToggleMusic();
          } else if (e.code === "KeyN" || lowerKey === "n") {
            if (this.onToggleSfx) this.onToggleSfx();
          } else if (e.code === "KeyP" || lowerKey === "p") {
            if (this.onTogglePause) this.onTogglePause();
          } else if (e.code === "Escape") {
            if (this.onBack) this.onBack();
          } else if (e.code === "Enter" || e.code === "Space") {
            if (this.onStart) this.onStart();
          }
        }

        this._syncBadges();
      });

      window.addEventListener("keyup", (e) => {
        if (e.code) this.activeCodes.delete(e.code);
        if (e.key) this.activeKeys.delete(e.key.toLowerCase());
        this._syncBadges();
      });

      window.addEventListener("blur", () => this.clear());
      window.addEventListener("contextmenu", () => this.clear());
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) this.clear();
      });
    }

    clear() {
      this.activeCodes.clear();
      this.activeKeys.clear();
      this.touchPointers.clear();
      this._syncBadges();
    }

    getState() {
      const state = {};
      const activeTouchActions = new Set(this.touchPointers.values());
      Object.keys(ACTION_BINDINGS).forEach((action) => {
        const binding = ACTION_BINDINGS[action];
        state[action] =
          activeTouchActions.has(action) ||
          binding.codes.some((code) => this.activeCodes.has(code)) ||
          binding.keys.some((key) => this.activeKeys.has(key));
      });
      return state;
    }

    _syncBadges() {
      const state = this.getState();
      Object.keys(this.keyBadges).forEach((action) => {
        const el = this.keyBadges[action];
        if (el) {
          el.classList.toggle("active", Boolean(state[action]));
        }
      });

      const activeTouchActions = new Set(this.touchPointers.values());
      this.touchButtons.forEach((btn, action) => {
        btn.classList.toggle("active", activeTouchActions.has(action));
      });
    }
  }

  global.Controls = Controls;
})(window);
