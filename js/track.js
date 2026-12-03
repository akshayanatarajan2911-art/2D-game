(function (global) {
  "use strict";

  const CANVAS_WIDTH = 1120;
  const CANVAS_HEIGHT = 640;
  const TRACK_HALF_WIDTH = 74;
  const SAMPLES_PER_SEGMENT = 20;

  // Closed-loop harbor circuit control points (clockwise)
  const CONTROL_POINTS = [
    { x: 340, y: 530 },
    { x: 560, y: 530 }, // Finish straight
    { x: 785, y: 530 },
    { x: 965, y: 470 },
    { x: 1000, y: 315 },
    { x: 945, y: 155 },
    { x: 745, y: 115 },
    { x: 560, y: 185 }, // Harbor bay chicane
    { x: 375, y: 115 },
    { x: 170, y: 155 },
    { x: 120, y: 320 },
    { x: 170, y: 475 }
  ];

  function catmullRom(p0, p1, p2, p3, t) {
    const t2 = t * t;
    const t3 = t2 * t;
    return {
      x:
        0.5 *
        (2 * p1.x +
          (-p0.x + p2.x) * t +
          (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
          (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
      y:
        0.5 *
        (2 * p1.y +
          (-p0.y + p2.y) * t +
          (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
          (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3)
    };
  }

  class Track {
    constructor() {
      this.width = CANVAS_WIDTH;
      this.height = CANVAS_HEIGHT;
      this.halfWidth = TRACK_HALF_WIDTH;
      this.samples = this._buildSamples();
      this.finishIndex = this._findFinishIndex();
      this.boostPads = this._buildBoostPads();
      this.buoys = this._buildBuoys();
      this.trees = this._buildIslandDecor();
    }

    _buildSamples() {
      const raw = [];
      const n = CONTROL_POINTS.length;
      for (let i = 0; i < n; i++) {
        const p0 = CONTROL_POINTS[(i - 1 + n) % n];
        const p1 = CONTROL_POINTS[i];
        const p2 = CONTROL_POINTS[(i + 1) % n];
        const p3 = CONTROL_POINTS[(i + 2) % n];
        for (let s = 0; s < SAMPLES_PER_SEGMENT; s++) {
          const t = s / SAMPLES_PER_SEGMENT;
          raw.push(catmullRom(p0, p1, p2, p3, t));
        }
      }

      const total = raw.length;
      return raw.map((pt, idx) => {
        const prev = raw[(idx - 1 + total) % total];
        const next = raw[(idx + 1) % total];
        const dx = next.x - prev.x;
        const dy = next.y - prev.y;
        const len = Math.hypot(dx, dy) || 1;
        const tx = dx / len;
        const ty = dy / len;
        return {
          idx,
          x: pt.x,
          y: pt.y,
          tx,
          ty,
          nx: -ty,
          ny: tx,
          angle: Math.atan2(ty, tx)
        };
      });
    }

    _findFinishIndex() {
      // Closest sample to bottom center (560, 530)
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < this.samples.length; i++) {
        const s = this.samples[i];
        const d = Math.hypot(s.x - 560, s.y - 530);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      return bestIdx;
    }

    _buildBoostPads() {
      const total = this.samples.length;
      const padIndices = [
        Math.floor(total * 0.28),
        Math.floor(total * 0.72)
      ];
      return padIndices.map((sampleIdx, i) => {
        const s = this.samples[sampleIdx];
        const lateral = i === 0 ? -18 : 16;
        return {
          x: s.x + s.nx * lateral,
          y: s.y + s.ny * lateral,
          angle: s.angle,
          radius: 22
        };
      });
    }

    _buildBuoys() {
      const total = this.samples.length;
      const specs = [
        { frac: 0.17, offset: 34 },
        { frac: 0.50, offset: -32 },
        { frac: 0.86, offset: 30 }
      ];
      return specs.map((spec) => {
        const s = this.samples[Math.floor(total * spec.frac)];
        return {
          x: s.x + s.nx * spec.offset,
          y: s.y + s.ny * spec.offset,
          radius: 10
        };
      });
    }

    _buildIslandDecor() {
      return [
        { x: 425, y: 345, r: 22 },
        { x: 475, y: 315, r: 17 },
        { x: 560, y: 365, r: 24 },
        { x: 655, y: 330, r: 20 },
        { x: 705, y: 365, r: 16 },
        { x: 315, y: 295, r: 18 },
        { x: 790, y: 295, r: 18 }
      ];
    }

    getNearestSample(x, y) {
      let best = this.samples[0];
      let bestDistSq = Infinity;
      for (let i = 0; i < this.samples.length; i++) {
        const s = this.samples[i];
        const dx = x - s.x;
        const dy = y - s.y;
        const distSq = dx * dx + dy * dy;
        if (distSq < bestDistSq) {
          bestDistSq = distSq;
          best = s;
        }
      }
      const dist = Math.sqrt(bestDistSq);
      const signedOffset = (x - best.x) * best.nx + (y - best.y) * best.ny;
      return { sample: best, dist, signedOffset };
    }

    getStartGridPositions(count) {
      const total = this.samples.length;
      const slots = [];
      for (let i = 0; i < count; i++) {
        const row = Math.floor(i / 2);
        const col = i % 2;
        const sampleIdx = (this.finishIndex - 7 - row * 5 + total) % total;
        const s = this.samples[sampleIdx];
        const laneOffset = col === 0 ? -22 : 22;
        slots.push({
          x: s.x + s.nx * laneOffset,
          y: s.y + s.ny * laneOffset,
          angle: s.angle,
          sampleIdx
        });
      }
      return slots;
    }

    draw(ctx, timeSec) {
      // Deep outer sea / surrounding harbor water
      ctx.fillStyle = "#0a4c6e";
      ctx.fillRect(0, 0, this.width, this.height);

      // Subtle animated water grid shimmer
      ctx.save();
      ctx.strokeStyle = "rgba(125, 211, 252, 0.08)";
      ctx.lineWidth = 2;
      const offset = (timeSec * 18) % 60;
      for (let x = -60 + offset; x < this.width + 60; x += 60) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x - 30, this.height);
        ctx.stroke();
      }
      ctx.restore();

      const pathTrace = () => {
        ctx.beginPath();
        this.samples.forEach((s, i) => {
          if (i === 0) ctx.moveTo(s.x, s.y);
          else ctx.lineTo(s.x, s.y);
        });
        ctx.closePath();
      };

      // Outer shoreline / sandy banks
      ctx.save();
      ctx.lineJoin = "round";
      ctx.lineCap = "round";

      // Grassy outer rim
      pathTrace();
      ctx.strokeStyle = "#2d6a4f";
      ctx.lineWidth = (this.halfWidth + 28) * 2;
      ctx.stroke();

      // Sandbank edge
      pathTrace();
      ctx.strokeStyle = "#e9c46a";
      ctx.lineWidth = (this.halfWidth + 11) * 2;
      ctx.stroke();

      // Shallow turquoise edge
      pathTrace();
      ctx.strokeStyle = "#168aad";
      ctx.lineWidth = (this.halfWidth + 2) * 2;
      ctx.stroke();

      // Main racing water channel
      pathTrace();
      ctx.strokeStyle = "#0b6e99";
      ctx.lineWidth = this.halfWidth * 2;
      ctx.stroke();

      // Center racing line subtle current
      pathTrace();
      ctx.setLineDash([14, 18]);
      ctx.lineDashOffset = -timeSec * 36;
      ctx.strokeStyle = "rgba(186, 230, 253, 0.22)";
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // Central harbor island palms & lighthouse marker
      this._drawIslandDecor(ctx, timeSec);

      // Boost pads
      this._drawBoostPads(ctx, timeSec);

      // Finish line
      this._drawFinishLine(ctx);

      // Floating buoys
      this._drawBuoys(ctx, timeSec);
    }

    _drawIslandDecor(ctx, timeSec) {
      // Harbor island rocks/trees
      this.trees.forEach((t) => {
        ctx.save();
        ctx.translate(t.x, t.y);
        ctx.fillStyle = "rgba(0, 0, 0, 0.2)";
        ctx.beginPath();
        ctx.arc(4, 5, t.r, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#40916c";
        ctx.beginPath();
        ctx.arc(0, 0, t.r, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#52b788";
        ctx.beginPath();
        ctx.arc(-3, -3, t.r * 0.65, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });

      // Lighthouse in middle of central island
      const lx = 560;
      const ly = 325;
      ctx.save();
      ctx.translate(lx, ly);
      ctx.fillStyle = "rgba(0,0,0,0.28)";
      ctx.beginPath();
      ctx.arc(5, 6, 17, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#f8fafc";
      ctx.beginPath();
      ctx.arc(0, 0, 15, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#ef4444";
      ctx.beginPath();
      ctx.arc(0, 0, 9, 0, Math.PI * 2);
      ctx.fill();

      // Rotating lighthouse beam
      const beamAngle = timeSec * 1.1;
      ctx.rotate(beamAngle);
      const grad = ctx.createLinearGradient(0, 0, 68, 0);
      grad.addColorStop(0, "rgba(253, 224, 71, 0.35)");
      grad.addColorStop(1, "rgba(253, 224, 71, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(68, -18);
      ctx.lineTo(68, 18);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    _drawBoostPads(ctx, timeSec) {
      const pulse = 0.7 + 0.3 * Math.sin(timeSec * 6);
      this.boostPads.forEach((pad) => {
        ctx.save();
        ctx.translate(pad.x, pad.y);
        ctx.rotate(pad.angle);

        ctx.fillStyle = `rgba(34, 211, 238, ${0.22 * pulse})`;
        ctx.beginPath();
        ctx.ellipse(0, 0, 24, 15, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = `rgba(165, 243, 252, ${0.9 * pulse})`;
        ctx.lineWidth = 3;
        for (let c = -8; c <= 8; c += 8) {
          ctx.beginPath();
          ctx.moveTo(c - 4, -7);
          ctx.lineTo(c + 4, 0);
          ctx.lineTo(c - 4, 7);
          ctx.stroke();
        }
        ctx.restore();
      });
    }

    _drawFinishLine(ctx) {
      const f = this.samples[this.finishIndex];
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.rotate(f.angle);

      const squares = 10;
      const span = this.halfWidth * 1.9;
      const sqSize = span / squares;
      for (let r = 0; r < 2; r++) {
        for (let c = 0; c < squares; c++) {
          ctx.fillStyle = (r + c) % 2 === 0 ? "#ffffff" : "#0f172a";
          ctx.fillRect(
            -sqSize + r * sqSize,
            -span / 2 + c * sqSize,
            sqSize,
            sqSize
          );
        }
      }

      // Start/finish marker buoys on edges
      [-this.halfWidth - 4, this.halfWidth + 4].forEach((yOff) => {
        ctx.fillStyle = "#f59e0b";
        ctx.beginPath();
        ctx.arc(0, yOff, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 2;
        ctx.stroke();
      });
      ctx.restore();
    }

    _drawBuoys(ctx, timeSec) {
      this.buoys.forEach((b, idx) => {
        const bob = Math.sin(timeSec * 3.5 + idx) * 1.5;
        ctx.save();
        ctx.translate(b.x, b.y + bob);

        // Water ring
        ctx.strokeStyle = "rgba(255, 255, 255, 0.3)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(0, 0, b.radius + 4, 0, Math.PI * 2);
        ctx.stroke();

        // Buoy body
        ctx.fillStyle = "#f97316";
        ctx.beginPath();
        ctx.arc(0, 0, b.radius, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#fef08a";
        ctx.beginPath();
        ctx.arc(-2, -2, b.radius * 0.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });
    }
  }

  global.Track = Track;
})(window);
