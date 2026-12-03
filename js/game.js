(function (global) {
  "use strict";

  const TOTAL_LAPS = 3;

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
      this.ctx = this.canvas.getContext("2d");

      this.overlay = document.getElementById("overlay");
      this.overlayTitle = document.getElementById("overlayTitle");
      this.overlaySubtitle = document.getElementById("overlaySubtitle");
      this.resultsList = document.getElementById("resultsList");
      this.startBtn = document.getElementById("startBtn");

      this.track = new global.Track();
      this.boats = [];
      this.player = null;

      this.state = "ready"; // ready | countdown | racing | finished
      this.countdownTimer = 0;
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
          if (this.state === "ready" || this.state === "finished") {
            this.startRace();
          }
        }
      });

      this.controls.registerBadges({
        up: document.querySelector('[data-control="up"]'),
        down: document.querySelector('[data-control="down"]'),
        left: document.querySelector('[data-control="left"]'),
        right: document.querySelector('[data-control="right"]'),
        boost: document.querySelector('[data-control="boost"]')
      });

      this._bindEvents();
      this._resetRace();
    }

    _bindEvents() {
      this.startBtn.addEventListener("click", () => {
        this.startRace();
      });
    }

    _resetRace() {
      const slots = this.track.getStartGridPositions(BOAT_ROSTER.length);
      this.boats = BOAT_ROSTER.map((cfg, idx) => {
        const slot = slots[idx];
        return new global.Boat({
          ...cfg,
          x: slot.x,
          y: slot.y,
          angle: slot.angle,
          sampleIdx: slot.sampleIdx
        });
      });
      this.player = this.boats[0];
      this.raceTime = 0;
      this.countdownTimer = 3.2;
    }

    startRace() {
      this.startBtn.blur();
      this._resetRace();
      this.state = "countdown";
      this.overlay.classList.add("hidden");
      this.resultsList.classList.add("hidden");
    }

    _finishRace() {
      this.state = "finished";
      const standings = this._getStandings();
      const playerRank = standings.findIndex((b) => b.isPlayer) + 1;

      this.overlayTitle.textContent =
        playerRank === 1 ? "Victory!" : `Finished ${ordinal(playerRank)}!`;
      this.overlaySubtitle.textContent = `You completed the ${TOTAL_LAPS}-lap river circuit in ${formatTime(
        this.player.finishTime || this.raceTime
      )}.`;

      this.resultsList.innerHTML = standings
        .map((boat, idx) => {
          const timeLabel = boat.finishTime
            ? formatTime(boat.finishTime)
            : "Racing";
          return `<div class="result-row">
            <span><strong>${ordinal(idx + 1)}</strong> ${boat.name}</span>
            <span>${timeLabel}</span>
          </div>`;
        })
        .join("");

      this.resultsList.classList.remove("hidden");
      this.startBtn.textContent = "Race Again";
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
      this.ambientTime += dt;
      this.track.update(this.ambientTime);

      if (this.state === "countdown") {
        this.countdownTimer -= dt;
        if (this.countdownTimer <= 0) {
          this.state = "racing";
        }
        return;
      }

      if (this.state !== "racing") {
        return;
      }

      this.raceTime += dt;
      const input = this.controls.getState();

      for (let i = 0; i < this.boats.length; i++) {
        this.boats[i].update(dt, this.track, input, TOTAL_LAPS, this.raceTime);
      }

      global.Boat.resolvePairCollisions(this.boats);

      if (this.player.finished) {
        this._finishRace();
      }
    }

    render() {
      const ctx = this.ctx;
      ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

      // Track, water, boost pads, finish line, buoys
      this.track.draw(ctx, this.ambientTime);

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

      // In-canvas HUD
      this._drawHUD(ctx);

      // Countdown banner
      if (this.state === "countdown") {
        this._drawCountdown(ctx);
      }
    }

    _drawHUD(ctx) {
      const standings = this._getStandings();
      const pos = standings.findIndex((b) => b.isPlayer) + 1;

      // Top-left panel: Position & Lap
      this._drawHudCard(ctx, 16, 14, 210, 56);
      ctx.fillStyle = "#93c5fd";
      ctx.font = "600 11px system-ui, sans-serif";
      ctx.fillText("POSITION", 30, 33);
      ctx.fillText("LAP", 132, 33);

      ctx.fillStyle = "#f8fafc";
      ctx.font = "800 22px system-ui, sans-serif";
      ctx.fillText(`${ordinal(pos)}`, 30, 58);
      ctx.fillStyle = "#94a3b8";
      ctx.font = "600 14px system-ui, sans-serif";
      ctx.fillText(`/ ${this.boats.length}`, 74, 58);

      ctx.fillStyle = "#f8fafc";
      ctx.font = "800 22px system-ui, sans-serif";
      ctx.fillText(`${this.player.lap}`, 132, 58);
      ctx.fillStyle = "#94a3b8";
      ctx.font = "600 14px system-ui, sans-serif";
      ctx.fillText(`/ ${TOTAL_LAPS}`, 152, 58);

      // Top-right panel: Time, Speed & Boost meter
      this._drawHudCard(ctx, this.canvas.width - 286, 14, 270, 56);
      const rx = this.canvas.width - 272;

      ctx.fillStyle = "#93c5fd";
      ctx.font = "600 11px system-ui, sans-serif";
      ctx.fillText("TIME", rx, 33);
      ctx.fillText("SPEED", rx + 92, 33);
      ctx.fillText("BOOST", rx + 174, 33);

      ctx.fillStyle = "#f8fafc";
      ctx.font = "700 18px system-ui, sans-serif";
      ctx.fillText(formatTime(this.raceTime), rx, 56);
      ctx.fillText(`${this.player.getSpeedKnots()} kt`, rx + 92, 56);

      // Boost progress bar
      const barX = rx + 174;
      const barY = 42;
      const barW = 80;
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

      // Top-center current zone alert pill when riding rapids, cross-currents, or eddies
      if (this.state === "racing" && this.player.activeCurrentLabel) {
        const label = `CURRENT: ${this.player.activeCurrentLabel}`;
        const pillW = 204;
        const pillH = 30;
        const pillX = (this.canvas.width - pillW) / 2;
        const pillY = 16;

        ctx.save();
        ctx.fillStyle = "rgba(8, 47, 73, 0.85)";
        ctx.strokeStyle =
          this.player.activeCurrentType === "rapid"
            ? "rgba(103, 232, 249, 0.75)"
            : this.player.activeCurrentType === "cross"
            ? "rgba(253, 224, 71, 0.75)"
            : "rgba(56, 189, 248, 0.75)";
        ctx.lineWidth = 1.5;
        this._roundRect(ctx, pillX, pillY, pillW, pillH, 15);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = "#e0f2fe";
        ctx.font = "700 11px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, this.canvas.width / 2, pillY + pillH / 2 + 0.5);
        ctx.restore();
      }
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
