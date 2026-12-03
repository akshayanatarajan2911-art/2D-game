(function (global) {
  "use strict";

  const TOTAL_LAPS = 3;

  const DIFFICULTY_PRESETS = {
    easy: {
      id: "easy",
      label: "EASY",
      speedScale: 0.9,
      accelScale: 0.92,
      aiSpeedScale: 0.8,
      maxLives: 4,
      scoreMultiplier: 1,
      summary: "Relaxed speed • 2 slow gates • 4 obstacles • 4 lives"
    },
    medium: {
      id: "medium",
      label: "MEDIUM",
      speedScale: 1,
      accelScale: 1,
      aiSpeedScale: 1,
      maxLives: 3,
      scoreMultiplier: 1.25,
      summary: "Standard speed • 4 moving gates • 8 obstacles • 3 lives"
    },
    hard: {
      id: "hard",
      label: "HARD",
      speedScale: 1.14,
      accelScale: 1.15,
      aiSpeedScale: 1.15,
      maxLives: 3,
      scoreMultiplier: 1.5,
      summary: "High speed • 5 fast gates • 13 slalom obstacles • 1.5x score"
    }
  };

  const BOAT_ROSTER = [
    {
      id: "player",
      name: "You (Wave Runner)",
      color: "#ef4444",
      trimColor: "#fecaca",
      isPlayer: true
    },
    {
      id: "ai-1",
      name: "Azure Bolt",
      color: "#38bdf8",
      trimColor: "#e0f2fe",
      isPlayer: false,
      aiSkill: 0.96,
      aiLaneOffset: -18
    },
    {
      id: "ai-2",
      name: "Solar Flare",
      color: "#f59e0b",
      trimColor: "#fef3c7",
      isPlayer: false,
      aiSkill: 0.91,
      aiLaneOffset: 18
    },
    {
      id: "ai-3",
      name: "Emerald Wake",
      color: "#10b981",
      trimColor: "#d1fae5",
      isPlayer: false,
      aiSkill: 0.87,
      aiLaneOffset: 0
    }
  ];

  function formatTime(seconds) {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    const tenths = Math.floor((seconds * 10) % 10);
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${tenths}`;
  }

  function ordinal(n) {
    if (n === 1) return "1st";
    if (n === 2) return "2nd";
    if (n === 3) return "3rd";
    return `${n}th`;
  }

  class Game {
    constructor() {
      this.canvas = document.getElementById("gameCanvas");
      this.ctx =
        this.canvas.getContext("2d", { alpha: false }) ||
        this.canvas.getContext("2d");

      this.overlay = document.getElementById("overlay");
      this.overlayTitle = document.getElementById("overlayTitle");
      this.overlaySubtitle = document.getElementById("overlaySubtitle");
      this.resultsList = document.getElementById("resultsList");
      this.menuMainView = document.getElementById("menuMainView");
      this.menuInstructionsView = document.getElementById("menuInstructionsView");
      this.menuSettingsView = document.getElementById("menuSettingsView");
      this.menuPauseView = document.getElementById("menuPauseView");
      this.menuGameOverView = document.getElementById("menuGameOverView");
      this.goEyebrow = document.getElementById("goEyebrow");
      this.goTitle = document.getElementById("goTitle");
      this.goSubtitle = document.getElementById("goSubtitle");
      this.goFinalScore = document.getElementById("goFinalScore");
      this.goBestBadge = document.getElementById("goBestBadge");
      this.goRaceTime = document.getElementById("goRaceTime");
      this.goDetailsList = document.getElementById("goDetailsList");
      this.goRestartBtn = document.getElementById("goRestartBtn");
      this.goSettingsBtn = document.getElementById("goSettingsBtn");
      this.goMainBtn = document.getElementById("goMainBtn");
      this.menuVictoryView = document.getElementById("menuVictoryView");
      this.victoryEyebrow = document.getElementById("victoryEyebrow");
      this.victoryTitle = document.getElementById("victoryTitle");
      this.victorySubtitle = document.getElementById("victorySubtitle");
      this.victoryRank = document.getElementById("victoryRank");
      this.victoryScore = document.getElementById("victoryScore");
      this.victoryBestBadge = document.getElementById("victoryBestBadge");
      this.victoryTime = document.getElementById("victoryTime");
      this.victoryMetrics = document.getElementById("victoryMetrics");
      this.victoryStandings = document.getElementById("victoryStandings");
      this.victoryReplayBtn = document.getElementById("victoryReplayBtn");
      this.victorySettingsBtn = document.getElementById("victorySettingsBtn");
      this.victoryMainBtn = document.getElementById("victoryMainBtn");
      this.pauseStats = document.getElementById("pauseStats");
      this.menuPresetPill = document.getElementById("menuPresetPill");
      this.startBtn = document.getElementById("startBtn");
      this.pauseBtn = document.getElementById("pauseBtn");
      this.touchControls = document.getElementById("touchControls");
      this.touchButtons = Array.from(document.querySelectorAll(".touch-btn"));
      this.hasTouch = Boolean(
        window.matchMedia && window.matchMedia("(pointer: coarse)").matches
      );
      this.resumeBtn = document.getElementById("resumeBtn");
      this.pauseRestartBtn = document.getElementById("pauseRestartBtn");
      this.pauseInstrBtn = document.getElementById("pauseInstrBtn");
      this.pauseMainBtn = document.getElementById("pauseMainBtn");
      this.pauseMusicBtn = document.getElementById("pauseMusicBtn");
      this.pauseSfxBtn = document.getElementById("pauseSfxBtn");
      this.instructionsBtn = document.getElementById("instructionsBtn");
      this.settingsBtn = document.getElementById("settingsBtn");
      this.instrBackBtn = document.getElementById("instrBackBtn");
      this.instrPlayBtn = document.getElementById("instrPlayBtn");
      this.settingsBackBtn = document.getElementById("settingsBackBtn");
      this.settingsPlayBtn = document.getElementById("settingsPlayBtn");
      this.difficultyBadge = document.getElementById("difficultyBadge");
      this.difficultyMeta = document.getElementById("difficultyMeta");
      this.difficultyButtons = Array.from(
        document.querySelectorAll(".diff-btn")
      );
      this.musicBtn = document.getElementById("musicBtn");
      this.sfxBtn = document.getElementById("sfxBtn");
      this.volumeSlider = document.getElementById("volumeSlider");
      this.settingsMusicBtn = document.getElementById("settingsMusicBtn");
      this.settingsSfxBtn = document.getElementById("settingsSfxBtn");
      this.settingsVolumeSlider = document.getElementById("settingsVolumeSlider");
      this.settingsVolumeLabel = document.getElementById("settingsVolumeLabel");

      this.difficulty = "medium";
      this.menuView = "main"; // main | instructions | settings | pause | gameover | victory
      this.finishOutcome = "gameover";
      this.victoryConfetti = [];
      this.bestScore = this._loadBestScore();
      this.audio = new global.SoundEngine();
      this.track = new global.Track();
      this.boats = [];
      this.player = null;

      this.state = "ready"; // ready | countdown | racing | paused | finished
      this.pausedFromState = "racing";
      this.countdownTimer = 0;
      this.lastCountdownBeep = 4;
      this.raceTime = 0;
      this.ambientTime = 0;
      this.lastTimestamp = 0;

      this.controls = new global.Controls({
        onRestart: () => {
          if (
            this.state === "racing" ||
            this.state === "countdown" ||
            this.state === "finished"
          ) {
            this.startRace();
          }
        },
        onStart: () => {
          if (
            (this.state === "ready" && this.menuView === "main") ||
            (this.state === "finished" &&
              (this.menuView === "gameover" || this.menuView === "victory"))
          ) {
            this.startRace();
          } else if (this.state === "paused" && this.menuView === "pause") {
            this.resumeRace();
          }
        },
        onBack: () => {
          if (this.state === "racing" || this.state === "countdown") {
            this.pauseRace();
          } else if (this.state === "paused") {
            if (this.menuView === "pause") {
              this.resumeRace();
            } else {
              this.setMenuView("pause");
            }
          } else if (
            this.state === "finished" &&
            this.menuView !== this.finishOutcome
          ) {
            this.setMenuView(this.finishOutcome);
          } else if (this.state === "ready" && this.menuView !== "main") {
            this.setMenuView("main");
          }
        },
        onTogglePause: () => {
          if (this.state === "racing" || this.state === "countdown") {
            this.pauseRace();
          } else if (this.state === "paused") {
            this.resumeRace();
          }
        },
        onToggleMusic: () => this.toggleMusic(),
        onToggleSfx: () => this.toggleSfx()
      });

      this.controls.registerBadges({
        up: document.querySelector('[data-control="up"]'),
        down: document.querySelector('[data-control="down"]'),
        left: document.querySelector('[data-control="left"]'),
        right: document.querySelector('[data-control="right"]'),
        boost: document.querySelector('[data-control="boost"]')
      });

      this.controls.registerTouchButtons(this.touchButtons, () => {
        this.audio.unlock();
        if (!this.hasTouch) {
          this.hasTouch = true;
          this._syncTouchControls();
        }
      });

      this._bindEvents();
      this.setDifficulty("medium");
      this._syncTouchControls();
    }

    _bindEvents() {
      const unlockOnce = () => {
        this.audio.unlock();
      };
      window.addEventListener("pointerdown", unlockOnce, { once: true });
      window.addEventListener("keydown", unlockOnce, { once: true });
      window.addEventListener(
        "touchstart",
        () => {
          this.audio.unlock();
          if (!this.hasTouch) {
            this.hasTouch = true;
            this._syncTouchControls();
          }
        },
        { once: true, passive: true }
      );

      this.startBtn.addEventListener("click", () => {
        this.startRace();
      });

      if (this.instructionsBtn) {
        this.instructionsBtn.addEventListener("click", () => {
          this.audio.unlock();
          this.setMenuView("instructions");
        });
      }

      if (this.settingsBtn) {
        this.settingsBtn.addEventListener("click", () => {
          this.audio.unlock();
          this.setMenuView("settings");
        });
      }

      if (this.instrBackBtn) {
        this.instrBackBtn.addEventListener("click", () => {
          this.setMenuView(this.state === "paused" ? "pause" : "main");
        });
      }

      if (this.settingsBackBtn) {
        this.settingsBackBtn.addEventListener("click", () => {
          if (this.state === "paused") this.setMenuView("pause");
          else if (this.state === "finished") this.setMenuView(this.finishOutcome);
          else this.setMenuView("main");
        });
      }

      if (this.goRestartBtn) {
        this.goRestartBtn.addEventListener("click", () => {
          this.startRace();
        });
      }

      if (this.goSettingsBtn) {
        this.goSettingsBtn.addEventListener("click", () => {
          this.setMenuView("settings");
        });
      }

      if (this.goMainBtn) {
        this.goMainBtn.addEventListener("click", () => {
          this.returnToMainMenu();
        });
      }

      if (this.victoryReplayBtn) {
        this.victoryReplayBtn.addEventListener("click", () => {
          this.startRace();
        });
      }

      if (this.victorySettingsBtn) {
        this.victorySettingsBtn.addEventListener("click", () => {
          this.setMenuView("settings");
        });
      }

      if (this.victoryMainBtn) {
        this.victoryMainBtn.addEventListener("click", () => {
          this.returnToMainMenu();
        });
      }

      if (this.pauseBtn) {
        this.pauseBtn.addEventListener("click", () => {
          this.pauseBtn.blur();
          if (this.state === "paused") this.resumeRace();
          else this.pauseRace();
        });
      }

      if (this.resumeBtn) {
        this.resumeBtn.addEventListener("click", () => {
          this.resumeRace();
        });
      }

      if (this.pauseRestartBtn) {
        this.pauseRestartBtn.addEventListener("click", () => {
          this.startRace();
        });
      }

      if (this.pauseInstrBtn) {
        this.pauseInstrBtn.addEventListener("click", () => {
          this.setMenuView("instructions");
        });
      }

      if (this.pauseMainBtn) {
        this.pauseMainBtn.addEventListener("click", () => {
          this.returnToMainMenu();
        });
      }

      document.addEventListener("visibilitychange", () => {
        if (
          document.hidden &&
          (this.state === "racing" || this.state === "countdown")
        ) {
          this.pauseRace();
        }
      });

      if (this.instrPlayBtn) {
        this.instrPlayBtn.addEventListener("click", () => {
          this.startRace();
        });
      }

      if (this.settingsPlayBtn) {
        this.settingsPlayBtn.addEventListener("click", () => {
          this.startRace();
        });
      }

      this.difficultyButtons.forEach((btn) => {
        btn.addEventListener("click", () => {
          this.audio.unlock();
          this.setDifficulty(btn.dataset.difficulty);
        });
      });

      [this.musicBtn, this.settingsMusicBtn, this.pauseMusicBtn].forEach(
        (btn) => {
          if (btn) {
            btn.addEventListener("click", () => {
              btn.blur();
              this.toggleMusic();
            });
          }
        }
      );

      [this.sfxBtn, this.settingsSfxBtn, this.pauseSfxBtn].forEach((btn) => {
        if (btn) {
          btn.addEventListener("click", () => {
            btn.blur();
            this.toggleSfx();
          });
        }
      });

      [this.volumeSlider, this.settingsVolumeSlider].forEach((slider) => {
        if (slider) {
          slider.addEventListener("input", (e) => {
            this.audio.unlock();
            this.setVolumePercent(Number(e.target.value));
          });
          slider.addEventListener("change", () => {
            slider.blur();
          });
        }
      });
    }

    setMenuView(view) {
      const valid = [
        "main",
        "instructions",
        "settings",
        "pause",
        "gameover",
        "victory"
      ];
      this.menuView = valid.includes(view) ? view : "main";
      if (this.menuMainView) {
        this.menuMainView.classList.toggle("hidden", this.menuView !== "main");
      }
      if (this.menuInstructionsView) {
        this.menuInstructionsView.classList.toggle(
          "hidden",
          this.menuView !== "instructions"
        );
      }
      if (this.menuSettingsView) {
        this.menuSettingsView.classList.toggle(
          "hidden",
          this.menuView !== "settings"
        );
      }
      if (this.menuPauseView) {
        this.menuPauseView.classList.toggle("hidden", this.menuView !== "pause");
      }
      if (this.menuGameOverView) {
        this.menuGameOverView.classList.toggle(
          "hidden",
          this.menuView !== "gameover"
        );
      }
      if (this.menuVictoryView) {
        this.menuVictoryView.classList.toggle(
          "hidden",
          this.menuView !== "victory"
        );
      }
      if (this.instrPlayBtn) {
        this.instrPlayBtn.textContent =
          this.state === "paused" ? "▶ Resume" : "▶ Play Now";
      }
    }

    _loadBestScore() {
      try {
        return Number(localStorage.getItem("riverSprintBestScore")) || 0;
      } catch (_) {
        return 0;
      }
    }

    _saveBestScore(score) {
      if (score <= this.bestScore) return false;
      this.bestScore = score;
      try {
        localStorage.setItem("riverSprintBestScore", String(score));
      } catch (_) {}
      return true;
    }

    _syncTouchControls() {
      if (!this.touchControls) return;
      const show =
        this.hasTouch &&
        (this.state === "racing" || this.state === "countdown");
      this.touchControls.classList.toggle("hidden", !show);
    }

    _syncPauseButton() {
      this._syncTouchControls();
      if (!this.pauseBtn) return;
      const show =
        this.state === "racing" ||
        this.state === "countdown" ||
        this.state === "paused";
      this.pauseBtn.classList.toggle("hidden", !show);
      this.pauseBtn.textContent =
        this.state === "paused" ? "▶ Resume" : "⏸ Pause";
    }

    pauseRace() {
      if (this.state !== "racing" && this.state !== "countdown") return;
      this.pausedFromState = this.state;
      this.state = "paused";
      this.controls.clear();
      this.audio.updateBoatAudio(false, 0, 0, false, 0);

      if (this.pauseStats) {
        this.pauseStats.innerHTML = `
          <div class="result-row"><span><strong>Lap</strong></span><span>${this.player.lap} / ${TOTAL_LAPS}</span></div>
          <div class="result-row"><span><strong>Time</strong></span><span>${formatTime(this.raceTime)}</span></div>
          <div class="result-row"><span><strong>Score / Lives</strong></span><span>${this.player
            .getScore()
            .toLocaleString()} • ${this.player.lives}/${this.player.maxLives} ♥</span></div>
        `;
      }

      this.setMenuView("pause");
      this._syncPauseButton();
      this.overlay.classList.remove("hidden");
    }

    resumeRace() {
      if (this.state !== "paused") return;
      if (document.activeElement && document.activeElement.blur) {
        document.activeElement.blur();
      }
      this.state = this.pausedFromState || "racing";
      this.controls.clear();
      this.lastTimestamp = performance.now();
      this.overlay.classList.add("hidden");
      this.setMenuView("main");
      this._syncPauseButton();
    }

    returnToMainMenu() {
      this.state = "ready";
      this.controls.clear();
      this.audio.updateBoatAudio(false, 0, 0, false, 0);
      this._resetRace();
      this.overlayTitle.textContent = "River Sprint";
      this.overlaySubtitle.textContent =
        "Race 3 laps down the flowing river, pass moving gates, hit all 6 checkpoints, and outrun your rivals.";
      this.startBtn.textContent = "▶ Play";
      this.resultsList.classList.add("hidden");
      this.setMenuView("main");
      this._syncPauseButton();
      this.overlay.classList.remove("hidden");
    }

    setVolumePercent(pct) {
      const clamped = Math.max(0, Math.min(100, Math.round(pct)));
      this.audio.setMasterVolume(clamped / 100);
      if (this.volumeSlider) this.volumeSlider.value = String(clamped);
      if (this.settingsVolumeSlider) this.settingsVolumeSlider.value = String(clamped);
      if (this.settingsVolumeLabel) {
        this.settingsVolumeLabel.textContent = `${clamped}%`;
      }
    }

    toggleMusic() {
      this.audio.unlock();
      const on = this.audio.setMusicEnabled(!this.audio.musicEnabled);
      [this.musicBtn, this.settingsMusicBtn, this.pauseMusicBtn].forEach(
        (btn) => {
          if (btn) {
            btn.textContent = on ? "Music: On" : "Music: Off";
            btn.classList.toggle("active", on);
          }
        }
      );
    }

    toggleSfx() {
      this.audio.unlock();
      const on = this.audio.setSfxEnabled(!this.audio.sfxEnabled);
      [this.sfxBtn, this.settingsSfxBtn, this.pauseSfxBtn].forEach((btn) => {
        if (btn) {
          btn.textContent = on ? "SFX: On" : "SFX: Off";
          btn.classList.toggle("active", on);
        }
      });
    }

    setDifficulty(level) {
      const preset = DIFFICULTY_PRESETS[level] || DIFFICULTY_PRESETS.medium;
      this.difficulty = preset.id;
      this.track.setDifficulty(preset.id);

      this.difficultyButtons.forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.difficulty === preset.id);
      });

      if (this.difficultyMeta) {
        this.difficultyMeta.textContent = preset.summary;
      }

      if (this.difficultyBadge) {
        this.difficultyBadge.textContent = preset.label;
        this.difficultyBadge.className = `diff-badge ${preset.id}`;
      }

      if (this.menuPresetPill) {
        const pretty =
          preset.id.charAt(0).toUpperCase() + preset.id.slice(1);
        this.menuPresetPill.innerHTML = `Mode: <strong>${pretty}</strong> • ${preset.summary}`;
      }

      if (this.state === "ready" || this.state === "finished") {
        const keepConfetti =
          this.state === "finished" ? this.victoryConfetti : [];
        this._resetRace();
        this.victoryConfetti = keepConfetti;
      }
    }

    _resetRace() {
      const preset =
        DIFFICULTY_PRESETS[this.difficulty] || DIFFICULTY_PRESETS.medium;
      const slots = this.track.getStartGridPositions(BOAT_ROSTER.length);
      this.boats = BOAT_ROSTER.map((cfg, idx) => {
        const slot = slots[idx];
        return new global.Boat({
          ...cfg,
          x: slot.x,
          y: slot.y,
          angle: slot.angle,
          sampleIdx: slot.sampleIdx,
          speedScale: preset.speedScale,
          accelScale: preset.accelScale,
          aiSpeedScale: preset.aiSpeedScale,
          maxLives: preset.maxLives,
          scoreMultiplier: preset.scoreMultiplier
        });
      });
      this.player = this.boats[0];
      this.scorePopups = [];
      this.victoryConfetti = [];
      this.raceTime = 0;
      this.countdownTimer = 3.2;
      this.lastCountdownBeep = 4;
    }

    startRace() {
      if (this.state === "paused" && this.menuView === "instructions") {
        this.resumeRace();
        return;
      }
      this.audio.unlock();
      this.setMenuView("main");
      if (document.activeElement && document.activeElement.blur) {
        document.activeElement.blur();
      }
      [
        this.startBtn,
        this.instructionsBtn,
        this.settingsBtn,
        this.instrPlayBtn,
        this.settingsPlayBtn,
        this.pauseRestartBtn
      ].forEach((btn) => {
        if (btn) btn.blur();
      });
      this.difficultyButtons.forEach((btn) => btn.blur());
      this._resetRace();
      this.state = "countdown";
      this._syncPauseButton();
      this.overlay.classList.add("hidden");
      this.resultsList.classList.add("hidden");
    }

    _spawnVictoryConfetti() {
      const colors = ["#fde047", "#38bdf8", "#4ade80", "#f97316", "#f8fafc"];
      this.victoryConfetti = [];
      for (let i = 0; i < 65; i++) {
        this.victoryConfetti.push({
          x: Math.random() * this.canvas.width,
          y: -Math.random() * this.canvas.height * 0.5,
          vx: (Math.random() - 0.5) * 45,
          vy: 55 + Math.random() * 85,
          size: 4 + Math.random() * 4,
          rot: Math.random() * Math.PI * 2,
          vRot: (Math.random() - 0.5) * 6,
          color: colors[i % colors.length]
        });
      }
    }

    _finishRace() {
      this.state = "finished";
      this.finishOutcome = "victory";
      this._syncPauseButton();
      this.audio.updateBoatAudio(false, 0, 0, false, 0);
      const standings = this._getStandings();
      const playerRank = standings.findIndex((b) => b.isPlayer) + 1;
      this.audio.playFinish(playerRank === 1);

      const rankBonus = [500, 300, 150, 50][playerRank - 1] || 0;
      const lifeBonus = this.player.lives * 150;
      this.player.score += rankBonus + lifeBonus;

      const finalScore = this.player.getScore();
      const isNewBest = this._saveBestScore(finalScore);
      const raceTimeStr = formatTime(this.player.finishTime || this.raceTime);

      if (playerRank <= 2) {
        this._spawnVictoryConfetti();
      }

      if (this.victoryEyebrow) {
        this.victoryEyebrow.textContent =
          playerRank === 1
            ? "1ST PLACE • CHAMPION"
            : `PODIUM FINISH • ${this.difficulty.toUpperCase()}`;
        this.victoryEyebrow.className = "eyebrow victory";
      }
      if (this.victoryTitle) {
        this.victoryTitle.textContent =
          playerRank === 1 ? "Victory!" : `${ordinal(playerRank)} Place!`;
      }
      if (this.victorySubtitle) {
        this.victorySubtitle.textContent =
          playerRank === 1
            ? `You conquered all ${TOTAL_LAPS} laps on ${this.difficulty.toUpperCase()} mode!`
            : `You completed the ${TOTAL_LAPS}-lap river circuit on ${this.difficulty.toUpperCase()} mode.`;
      }
      if (this.victoryRank) {
        this.victoryRank.textContent = `${ordinal(playerRank)}/${this.boats.length}`;
      }
      if (this.victoryScore) {
        this.victoryScore.textContent = finalScore.toLocaleString();
      }
      if (this.victoryBestBadge) {
        this.victoryBestBadge.classList.toggle("hidden", !isNewBest);
      }
      if (this.victoryTime) {
        this.victoryTime.textContent = raceTimeStr;
      }
      if (this.victoryMetrics) {
        this.victoryMetrics.innerHTML = `
          <div class="metric-chip"><span>Distance</span><strong>${this.player
            .getDistanceMeters()
            .toLocaleString()} m</strong></div>
          <div class="metric-chip"><span>Gates / CP</span><strong>${
            this.player.gatesPassed
          } / ${this.player.checkpointsCompleted}</strong></div>
          <div class="metric-chip"><span>Bonus</span><strong>+${
            rankBonus + lifeBonus
          } pts</strong></div>
        `;
      }
      if (this.victoryStandings) {
        this.victoryStandings.innerHTML = standings
          .map((boat, idx) => {
            const timeLabel = boat.finishTime
              ? formatTime(boat.finishTime)
              : `${boat.getRaceProgressPercent()}%`;
            return `<div class="result-row">
              <span><strong>${ordinal(idx + 1)}</strong> ${boat.name}</span>
              <span>${timeLabel}</span>
            </div>`;
          })
          .join("");
      }

      this.setMenuView("victory");
      this.overlay.classList.remove("hidden");
    }

    _gameOver() {
      this.state = "finished";
      this.finishOutcome = "gameover";
      this._syncPauseButton();
      this.audio.updateBoatAudio(false, 0, 0, false, 0);
      this.audio.playGameOver();

      const finalScore = this.player.getScore();
      const isNewBest = this._saveBestScore(finalScore);
      const raceTimeStr = formatTime(this.raceTime);

      if (this.goEyebrow) {
        this.goEyebrow.textContent = "GAME OVER";
        this.goEyebrow.className = "eyebrow danger";
      }
      if (this.goTitle) {
        this.goTitle.textContent = "Hull Wrecked!";
      }
      if (this.goSubtitle) {
        this.goSubtitle.textContent = `You lost all ${this.player.maxLives} lives on ${this.difficulty.toUpperCase()} mode.`;
      }
      if (this.goFinalScore) {
        this.goFinalScore.textContent = finalScore.toLocaleString();
      }
      if (this.goBestBadge) {
        this.goBestBadge.classList.toggle("hidden", !isNewBest);
      }
      if (this.goRaceTime) {
        this.goRaceTime.textContent = raceTimeStr;
      }
      if (this.goDetailsList) {
        this.goDetailsList.innerHTML = `
          <div class="result-row"><span><strong>Distance Traveled</strong></span><span>${this.player
            .getDistanceMeters()
            .toLocaleString()} m</span></div>
          <div class="result-row"><span><strong>Gates Passed</strong></span><span>${
            this.player.gatesPassed
          }</span></div>
          <div class="result-row"><span><strong>Checkpoints</strong></span><span>${
            this.player.checkpointsCompleted
          }</span></div>
          <div class="result-row"><span><strong>Best Score</strong></span><span>${this.bestScore.toLocaleString()}</span></div>
        `;
      }
      if (this.goRestartBtn) {
        this.goRestartBtn.textContent = "↻ Restart Race";
      }

      this.setMenuView("gameover");
      this.overlay.classList.remove("hidden");
    }

    _getStandings() {
      return [...this.boats].sort((a, b) => b.totalProgress - a.totalProgress);
    }

    start() {
      this.lastTimestamp = performance.now();
      const tick = (now) => {
        const dt = Math.min(0.05, Math.max(0, (now - this.lastTimestamp) / 1000));
        this.lastTimestamp = now;
        this.update(dt);
        this.render();
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }

    update(dt) {
      if (this.state === "paused") {
        this.audio.updateBoatAudio(false, 0, 0, false, 0);
        return;
      }

      this.ambientTime += dt;
      this.track.update(this.ambientTime);

      if (this.state === "countdown") {
        this.countdownTimer -= dt;
        const step = Math.ceil(this.countdownTimer);
        if (step < this.lastCountdownBeep && step >= 1) {
          this.lastCountdownBeep = step;
          this.audio.playCountdownTick(false);
        }
        this.audio.updateBoatAudio(true, 0.04, 0.12, false, 0);
        if (this.countdownTimer <= 0) {
          this.state = "racing";
          this.audio.playCountdownTick(true);
        }
        return;
      }

      if (this.state !== "racing") {
        this.audio.updateBoatAudio(false, 0, 0, false, 0);
        if (this.victoryConfetti.length > 0) {
          for (let i = 0; i < this.victoryConfetti.length; i++) {
            const c = this.victoryConfetti[i];
            c.x += c.vx * dt;
            c.y += c.vy * dt;
            c.rot += c.vRot * dt;
            if (c.y > this.canvas.height + 12) {
              c.y = -10;
              c.x = Math.random() * this.canvas.width;
            }
          }
        }
        return;
      }

      this.raceTime += dt;
      const input = this.controls.getState();

      for (let i = 0; i < this.boats.length; i++) {
        this.boats[i].update(dt, this.track, input, TOTAL_LAPS, this.raceTime);
      }

      global.Boat.resolvePairCollisions(this.boats);

      // Update continuous engine & water splashing audio
      const speedRatio = Math.hypot(this.player.vx, this.player.vy) / 275;
      const isBoost =
        this.player.isBoosting || this.player.padBoostTimer > 0;
      this.audio.updateBoatAudio(
        true,
        speedRatio,
        this.player.currentThrottle,
        isBoost,
        Math.abs(this.player.bankAngle)
      );

      // Process player one-shot audio events (splashes, collisions, gates, checkpoints)
      while (this.player.audioEvents.length > 0) {
        const ev = this.player.audioEvents.shift();
        if (ev.type === "collision") {
          this.audio.playCollision(ev.kind, ev.speed);
        } else if (ev.type === "boostPad") {
          this.audio.playBoostPad();
        } else if (ev.type === "gatePass") {
          this.audio.playGatePass(ev.combo);
        } else if (ev.type === "checkpoint") {
          this.audio.playCheckpoint();
        } else if (ev.type === "lap") {
          this.audio.playLap();
        }
      }

      // Drain player score events into animated floating popups
      while (this.player.scoreEvents.length > 0) {
        const ev = this.player.scoreEvents.shift();
        this.scorePopups.push({
          x: ev.x,
          y: ev.y,
          text: ev.text,
          color: ev.color,
          life: 1.05,
          maxLife: 1.05
        });
      }

      for (let i = this.scorePopups.length - 1; i >= 0; i--) {
        const p = this.scorePopups[i];
        p.life -= dt;
        p.y -= 32 * dt;
        if (p.life <= 0) {
          this.scorePopups.splice(i, 1);
        }
      }

      if (this.player.lives <= 0) {
        this._gameOver();
      } else if (this.player.finished) {
        this._finishRace();
      }
    }

    render() {
      const ctx = this.ctx;

      // Track, water, checkpoints, boost pads, finish line, buoys (full-frame opaque blit)
      this.track.draw(ctx, this.ambientTime, this.player.nextCheckpointIdx);

      // Boat wakes underneath boats
      for (let i = 0; i < this.boats.length; i++) {
        this.boats[i].drawWake(ctx);
      }

      // Boats
      for (let i = 0; i < this.boats.length; i++) {
        this.boats[i].draw(ctx, this.ambientTime);
      }

      // Overhead Start/Finish racing gantry above boats
      this.track.drawForeground(ctx, this.ambientTime);

      // Floating score popups above river & gantry
      this._drawScorePopups(ctx);

      // In-canvas HUD
      this._drawHUD(ctx);

      // Celebratory confetti on victory
      if (this.victoryConfetti.length > 0) {
        this._drawVictoryConfetti(ctx);
      }

      // Countdown banner
      if (this.state === "countdown") {
        this._drawCountdown(ctx);
      }
    }

    _drawHUD(ctx) {
      const standings = this._getStandings();
      const pos = standings.findIndex((b) => b.isPlayer) + 1;

      // 1. Top-left panel: Position, Lap & Remaining Lives
      this._drawHudCard(ctx, 16, 14, 248, 56);
      ctx.fillStyle = "#93c5fd";
      ctx.font = "600 11px system-ui, sans-serif";
      ctx.fillText("POS", 28, 33);
      ctx.fillText("LAP", 102, 33);
      ctx.fillText("LIVES", 164, 33);

      ctx.fillStyle = "#f8fafc";
      ctx.font = "800 20px system-ui, sans-serif";
      const posLabel = ordinal(pos);
      ctx.fillText(posLabel, 28, 57);
      const posWidth = ctx.measureText(posLabel).width;
      ctx.fillStyle = "#94a3b8";
      ctx.font = "600 12px system-ui, sans-serif";
      ctx.fillText(`/${this.boats.length}`, 28 + posWidth + 2, 57);

      ctx.fillStyle = "#f8fafc";
      ctx.font = "800 20px system-ui, sans-serif";
      const lapLabel = `${this.player.lap}`;
      ctx.fillText(lapLabel, 102, 57);
      const lapWidth = ctx.measureText(lapLabel).width;
      ctx.fillStyle = "#94a3b8";
      ctx.font = "600 12px system-ui, sans-serif";
      ctx.fillText(`/${TOTAL_LAPS}`, 102 + lapWidth + 2, 57);

      // Visual heart icons for remaining lives
      for (let i = 0; i < this.player.maxLives; i++) {
        const alive = i < this.player.lives;
        this._drawHeartIcon(
          ctx,
          172 + i * 24,
          49,
          8,
          alive ? "#ef4444" : "rgba(148, 163, 184, 0.25)",
          alive ? "#fecaca" : "rgba(148, 163, 184, 0.35)"
        );
      }

      // 2. Top-right panel: Timer, Speed & Boost meter
      this._drawHudCard(ctx, this.canvas.width - 294, 14, 278, 56);
      const rx = this.canvas.width - 280;

      ctx.fillStyle = "#93c5fd";
      ctx.font = "600 11px system-ui, sans-serif";
      ctx.fillText("TIMER", rx, 33);
      ctx.fillText("SPEED", rx + 94, 33);
      ctx.fillText("BOOST", rx + 176, 33);

      ctx.fillStyle = "#f8fafc";
      ctx.font = "700 18px system-ui, sans-serif";
      ctx.fillText(formatTime(this.raceTime), rx, 56);
      ctx.fillText(`${this.player.getSpeedKnots()} kt`, rx + 94, 56);

      // Boost progress bar
      const barX = rx + 176;
      const barY = 42;
      const barW = 78;
      const barH = 12;
      ctx.fillStyle = "rgba(255, 255, 255, 0.14)";
      this._roundRect(ctx, barX, barY, barW, barH, 6);
      ctx.fill();

      const boostRatio = Math.max(0, Math.min(1, this.player.boost / 100));
      ctx.fillStyle =
        this.player.isBoosting || this.player.padBoostTimer > 0
          ? "#67e8f9"
          : "#38bdf8";
      if (boostRatio > 0) {
        this._roundRect(ctx, barX, barY, Math.max(6, barW * boostRatio), barH, 6);
        ctx.fill();
      }

      // 3. Bottom-left panel: Score, Streak & Distance
      this._drawHudCard(ctx, 16, this.canvas.height - 70, 248, 56);
      ctx.fillStyle = "#93c5fd";
      ctx.font = "600 11px system-ui, sans-serif";
      ctx.fillText("SCORE", 30, this.canvas.height - 51);
      ctx.fillText("DISTANCE", 148, this.canvas.height - 51);

      if (this.player.combo > 1) {
        ctx.fillStyle = "#38bdf8";
        ctx.font = "800 11px system-ui, sans-serif";
        ctx.fillText(`x${this.player.combo}`, 74, this.canvas.height - 51);
      }

      ctx.fillStyle = "#fde047";
      ctx.font = "800 19px system-ui, sans-serif";
      ctx.fillText(
        this.player.getScore().toLocaleString(),
        30,
        this.canvas.height - 27
      );

      ctx.fillStyle = "#f8fafc";
      ctx.font = "800 19px system-ui, sans-serif";
      ctx.fillText(
        `${this.player.getDistanceMeters().toLocaleString()} m`,
        148,
        this.canvas.height - 27
      );

      // 4. Bottom-right panel: Checkpoint & Race Progress tracker
      const cpTotal = this.track.checkpoints.length;
      const cpDone = this.player.nextCheckpointIdx;
      const pct = this.player.getRaceProgressPercent();
      const prX = this.canvas.width - 294;
      const prY = this.canvas.height - 70;
      this._drawHudCard(ctx, prX, prY, 278, 56);

      ctx.fillStyle = "#93c5fd";
      ctx.font = "600 11px system-ui, sans-serif";
      ctx.fillText(`CHECKPOINTS  ${cpDone}/${cpTotal}`, prX + 14, prY + 19);
      ctx.fillStyle = "#4ade80";
      ctx.font = "800 11px system-ui, sans-serif";
      ctx.textAlign = "right";
      ctx.fillText(`${pct}%`, prX + 264, prY + 19);
      ctx.textAlign = "left";

      // 6 segmented checkpoint progress nodes
      const segGap = 6;
      const segW = (250 - segGap * (cpTotal - 1)) / cpTotal;
      for (let i = 0; i < cpTotal; i++) {
        const sx = prX + 14 + i * (segW + segGap);
        const sy = prY + 27;
        const completed = i < cpDone;
        const isNext = i === cpDone;

        ctx.fillStyle = completed
          ? "#22c55e"
          : isNext
          ? "#facc15"
          : "rgba(255, 255, 255, 0.14)";
        this._roundRect(ctx, sx, sy, segW, 8, 4);
        ctx.fill();
      }

      // Overall race progress fill bar
      const raceBarX = prX + 14;
      const raceBarY = prY + 41;
      const raceBarW = 250;
      ctx.fillStyle = "rgba(255, 255, 255, 0.12)";
      this._roundRect(ctx, raceBarX, raceBarY, raceBarW, 6, 3);
      ctx.fill();

      if (this.player.raceProgressRatio > 0) {
        ctx.fillStyle = "#38bdf8";
        this._roundRect(
          ctx,
          raceBarX,
          raceBarY,
          Math.max(6, raceBarW * this.player.raceProgressRatio),
          6,
          3
        );
        ctx.fill();
      }

      // 5. Top-center alert pill (wrong way, damage flash, or active current zone)
      if (this.state === "racing") {
        let pillLabel = null;
        let pillStroke = "rgba(56, 189, 248, 0.75)";
        let pillBg = "rgba(8, 47, 73, 0.85)";

        if (this.player.wrongWay) {
          pillLabel = "WRONG WAY! TURN AROUND";
          pillStroke = "rgba(248, 113, 113, 0.95)";
          pillBg = "rgba(127, 29, 29, 0.9)";
        } else if (this.player.invulnTimer > 0.75) {
          pillLabel = "HAZARD HIT! -1 LIFE";
          pillStroke = "rgba(248, 113, 113, 0.9)";
          pillBg = "rgba(69, 10, 10, 0.86)";
        } else if (this.player.activeCurrentLabel) {
          pillLabel = `CURRENT: ${this.player.activeCurrentLabel}`;
          pillStroke =
            this.player.activeCurrentType === "rapid"
              ? "rgba(103, 232, 249, 0.75)"
              : this.player.activeCurrentType === "cross"
              ? "rgba(253, 224, 71, 0.75)"
              : "rgba(56, 189, 248, 0.75)";
        }

        if (pillLabel) {
          const pillW = 208;
          const pillH = 30;
          const pillX = (this.canvas.width - pillW) / 2;
          const pillY = 16;

          ctx.save();
          ctx.fillStyle = pillBg;
          ctx.strokeStyle = pillStroke;
          ctx.lineWidth = 1.5;
          this._roundRect(ctx, pillX, pillY, pillW, pillH, 15);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = "#e0f2fe";
          ctx.font = "700 11px system-ui, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(pillLabel, this.canvas.width / 2, pillY + pillH / 2 + 0.5);
          ctx.restore();
        }
      }
    }

    _drawVictoryConfetti(ctx) {
      for (let i = 0; i < this.victoryConfetti.length; i++) {
        const c = this.victoryConfetti[i];
        ctx.save();
        ctx.translate(c.x, c.y);
        ctx.rotate(c.rot);
        ctx.fillStyle = c.color;
        ctx.fillRect(-c.size * 0.6, -c.size * 0.35, c.size * 1.2, c.size * 0.7);
        ctx.restore();
      }
    }

    _drawScorePopups(ctx) {
      for (let i = 0; i < this.scorePopups.length; i++) {
        const p = this.scorePopups[i];
        const alpha = Math.max(0, Math.min(1, p.life / (p.maxLife * 0.6)));
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.font = "800 13px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = "rgba(3, 18, 28, 0.8)";
        ctx.fillText(p.text, p.x + 1, p.y + 1.5);
        ctx.fillStyle = p.color;
        ctx.fillText(p.text, p.x, p.y);
        ctx.restore();
      }
    }

    _drawHeartIcon(ctx, cx, cy, size, fill, stroke) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.fillStyle = fill;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(0, size * 0.65);
      ctx.bezierCurveTo(
        -size * 1.15,
        -size * 0.1,
        -size * 0.85,
        -size * 0.95,
        0,
        -size * 0.35
      );
      ctx.bezierCurveTo(
        size * 0.85,
        -size * 0.95,
        size * 1.15,
        -size * 0.1,
        0,
        size * 0.65
      );
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    _drawHudCard(ctx, x, y, w, h) {
      ctx.save();
      ctx.fillStyle = "rgba(6, 24, 38, 0.78)";
      ctx.strokeStyle = "rgba(125, 211, 252, 0.28)";
      ctx.lineWidth = 1.5;
      this._roundRect(ctx, x, y, w, h, 12);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    _roundRect(ctx, x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
    }

    _drawCountdown(ctx) {
      const value = Math.ceil(this.countdownTimer);
      const label = value > 0 ? String(value) : "GO!";
      ctx.save();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = "900 76px system-ui, sans-serif";
      ctx.fillStyle = "rgba(3, 21, 36, 0.65)";
      ctx.fillText(label, this.canvas.width / 2 + 4, this.canvas.height / 2 + 5);
      ctx.fillStyle = value > 0 ? "#fde047" : "#4ade80";
      ctx.fillText(label, this.canvas.width / 2, this.canvas.height / 2);
      ctx.restore();
    }
  }

  window.addEventListener("DOMContentLoaded", () => {
    const game = new Game();
    game.start();
  });
})(window);
