(function (global) {
  "use strict";

  const CANVAS_WIDTH = 1120;
  const CANVAS_HEIGHT = 640;
  const TRACK_HALF_WIDTH = 74;
  const SAMPLES_PER_SEGMENT = 20;

  // Closed-loop river circuit control points (clockwise)
  const CONTROL_POINTS = [
    { x: 340, y: 530 },
    { x: 560, y: 530 }, // Finish straight
    { x: 785, y: 530 },
    { x: 965, y: 470 },
    { x: 1000, y: 315 },
    { x: 945, y: 155 },
    { x: 745, y: 115 },
    { x: 560, y: 185 }, // River bend chicane
    { x: 375, y: 115 },
    { x: 170, y: 155 },
    { x: 120, y: 320 },
    { x: 170, y: 475 }
  ];

  function createRng(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function drawRoundRect(ctx, x, y, w, h, r) {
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
      this.checkpoints = this._buildCheckpoints();
      this.difficulty = "medium";
      this.currentScale = 1;
      this._lastUpdateTime = 0;
      this.boostPads = this._buildBoostPads();
      this.currentZones = this._buildCurrentZones();
      this.movingGates = this._buildMovingGates("medium");
      this.obstacles = this._buildObstacles("medium");
      this.buoys = this._buildBuoys();
      this.trees = this._buildTrees();
      this.rocks = this._buildRocks();
      this.reeds = this._buildReeds();
      this.flowRibbons = this._buildFlowRibbons();
      this.sparkles = this._buildSparkles();
      this.flags = this._buildFlags();

      this.staticBgCanvas = this._renderStaticBackground();
      this._buildCachedPaths();
      this._cachedBeamGrad = null;
      this._cachedCrossGrad = null;
      this._cachedEddyGrad = null;
      this.update(0);
    }

    _buildCachedPaths() {
      if (typeof Path2D === "undefined") {
        this.centerlinePath = null;
        this.leftFoamPath = null;
        this.rightFoamPath = null;
        this.rapidPath = null;
        return;
      }

      const total = this.samples.length;
      const center = new Path2D();
      const leftFoam = new Path2D();
      const rightFoam = new Path2D();
      const foamOffset = this.halfWidth - 3;

      for (let i = 0; i < total; i++) {
        const s = this.samples[i];
        const lx = s.x - s.nx * foamOffset;
        const ly = s.y - s.ny * foamOffset;
        const rx = s.x + s.nx * foamOffset;
        const ry = s.y + s.ny * foamOffset;
        if (i === 0) {
          center.moveTo(s.x, s.y);
          leftFoam.moveTo(lx, ly);
          rightFoam.moveTo(rx, ry);
        } else {
          center.lineTo(s.x, s.y);
          leftFoam.lineTo(lx, ly);
          rightFoam.lineTo(rx, ry);
        }
      }
      center.closePath();
      leftFoam.closePath();
      rightFoam.closePath();

      const rapid = this.currentZones.rapid;
      const rapidPath = new Path2D();
      for (let i = rapid.startIdx; i <= rapid.endIdx; i++) {
        const s = this.samples[i];
        const px = s.x + s.nx * rapid.laneOffset;
        const py = s.y + s.ny * rapid.laneOffset;
        if (i === rapid.startIdx) rapidPath.moveTo(px, py);
        else rapidPath.lineTo(px, py);
      }

      this.centerlinePath = center;
      this.leftFoamPath = leftFoam;
      this.rightFoamPath = rightFoam;
      this.rapidPath = rapidPath;
    }

    setDifficulty(level) {
      const normalized =
        level === "easy" || level === "hard" ? level : "medium";
      this.difficulty = normalized;
      this.currentScale =
        normalized === "easy" ? 0.65 : normalized === "hard" ? 1.38 : 1;
      this.movingGates = this._buildMovingGates(normalized);
      this.obstacles = this._buildObstacles(normalized);
      this.update(this._lastUpdateTime || 0);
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

    _buildCheckpoints() {
      const total = this.samples.length;
      const offsets = [36, 64, 94, 132, 169, 211];
      return offsets.map((relOffset, idx) => {
        const sampleIdx = (this.finishIndex + relOffset) % total;
        const s = this.samples[sampleIdx];
        return {
          id: `cp-${idx + 1}`,
          index: idx,
          label: `CP ${idx + 1}`,
          sampleIdx,
          relOffset,
          x: s.x,
          y: s.y,
          angle: s.angle,
          nx: s.nx,
          ny: s.ny
        };
      });
    }

    _isInHudZone(x, y) {
      // Keep all four HUD corners uncluttered
      const inTopLeftHud = x < 278 && y < 85;
      const inTopRightHud = x > this.width - 310 && y < 85;
      const inBottomLeftHud = x < 264 && y > this.height - 84;
      const inBottomRightHud = x > this.width - 310 && y > this.height - 84;
      return inTopLeftHud || inTopRightHud || inBottomLeftHud || inBottomRightHud;
    }

    _isNearFinishVenue(x, y) {
      // Reserve space around grandstand, boathouse, and finish gantry
      return x > 365 && x < 720 && y > 375 && y < 640;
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

    _buildCurrentZones() {
      const total = this.samples.length;

      // 1. Rapid Stream along bottom-right turn entry
      const rapidStart = Math.floor(total * 0.09);
      const rapidEnd = Math.floor(total * 0.21);

      // 2. Diagonal Cross-Current sweeping across the S-bend exit
      const crossIdx = Math.floor(total * 0.56);
      const cs = this.samples[crossIdx];
      const flowAngle = cs.angle + 1.02;

      // 3. Swirling River Eddy on the wide left sweeper bend
      const eddyIdx = Math.floor(total * 0.81);
      const es = this.samples[eddyIdx];
      const eddyOffset = -16;

      return {
        rapid: {
          type: "rapid",
          label: "RAPID STREAM",
          startIdx: rapidStart,
          endIdx: rapidEnd,
          laneOffset: -6,
          halfWidth: 34,
          speed: 92
        },
        cross: {
          type: "cross",
          label: "CROSS-CURRENT",
          x: cs.x,
          y: cs.y,
          angle: cs.angle,
          tx: cs.tx,
          ty: cs.ty,
          nx: cs.nx,
          ny: cs.ny,
          halfLength: 52,
          halfWidth: this.halfWidth - 4,
          flowAngle,
          vx: Math.cos(flowAngle) * 96,
          vy: Math.sin(flowAngle) * 96,
          yawStrength: 0.72
        },
        eddy: {
          type: "eddy",
          label: "RIVER EDDY",
          x: es.x + es.nx * eddyOffset,
          y: es.y + es.ny * eddyOffset,
          radius: 46,
          spin: 1, // clockwise swirl
          swirlSpeed: 84,
          angularVel: 1.05
        }
      };
    }

    _buildMovingGates(difficulty = "medium") {
      const total = this.samples.length;
      const presets = {
        easy: [
          { frac: 0.335, axis: "horizontal", amplitude: 30, speed: 1.35, phase: 0.2 },
          { frac: 0.95, axis: "vertical", amplitude: 30, speed: 1.3, phase: 2.1 }
        ],
        medium: [
          { frac: 0.335, axis: "horizontal", amplitude: 38, speed: 1.85, phase: 0.2 },
          { frac: 0.895, axis: "horizontal", amplitude: 34, speed: 2.05, phase: 2.4 },
          { frac: 0.46, axis: "vertical", amplitude: 36, speed: 1.95, phase: 1.1 },
          { frac: 0.95, axis: "vertical", amplitude: 35, speed: 1.75, phase: 3.6 }
        ],
        hard: [
          { frac: 0.335, axis: "horizontal", amplitude: 41, speed: 2.55, phase: 0.2 },
          { frac: 0.895, axis: "horizontal", amplitude: 39, speed: 2.75, phase: 2.4 },
          { frac: 0.46, axis: "vertical", amplitude: 40, speed: 2.65, phase: 1.1 },
          { frac: 0.65, axis: "vertical", amplitude: 38, speed: 2.5, phase: 2.8 },
          { frac: 0.95, axis: "vertical", amplitude: 40, speed: 2.45, phase: 3.6 }
        ]
      };
      const specs = presets[difficulty] || presets.medium;

      return specs.map((spec, idx) => {
        const sampleIdx = Math.floor(total * spec.frac);
        const s = this.samples[sampleIdx];
        const halfSpan = 24;
        return {
          id: `gate-${idx + 1}`,
          sampleIdx,
          axis: spec.axis,
          baseX: s.x,
          baseY: s.y,
          amplitude: spec.amplitude,
          speed: spec.speed,
          phase: spec.phase,
          halfSpan,
          radius: 7,
          x: s.x,
          y: s.y,
          vx: 0,
          vy: 0,
          p1x: s.x,
          p1y: s.y,
          p2x: s.x,
          p2y: s.y,
          hitbox: null,
          boundingRadius: halfSpan + 10
        };
      });
    }

    update(timeSec) {
      this._lastUpdateTime = timeSec;
      for (let i = 0; i < this.movingGates.length; i++) {
        const g = this.movingGates[i];
        const theta = timeSec * g.speed + g.phase;
        const offset = Math.sin(theta) * g.amplitude;
        const vel = Math.cos(theta) * g.amplitude * g.speed;

        if (g.axis === "horizontal") {
          g.x = g.baseX + offset;
          g.y = g.baseY;
          g.vx = vel;
          g.vy = 0;
          g.p1x = g.x - g.halfSpan;
          g.p1y = g.y;
          g.p2x = g.x + g.halfSpan;
          g.p2y = g.y;
          g.hitbox = global.Collision.createBoxPolygon(
            g.x,
            g.y,
            g.halfSpan + g.radius,
            g.radius,
            0
          );
        } else {
          g.x = g.baseX;
          g.y = g.baseY + offset;
          g.vx = 0;
          g.vy = vel;
          g.p1x = g.x;
          g.p1y = g.y - g.halfSpan;
          g.p2x = g.x;
          g.p2y = g.y + g.halfSpan;
          g.hitbox = global.Collision.createBoxPolygon(
            g.x,
            g.y,
            g.halfSpan + g.radius,
            g.radius,
            Math.PI / 2
          );
        }
      }

      // Gently drift/rock floating wooden logs and barriers in the river current
      for (let i = 0; i < this.obstacles.length; i++) {
        const ob = this.obstacles[i];
        if (ob.kind === "rock") continue;

        const bob = Math.sin(timeSec * ob.bobSpeed + ob.phase) * ob.bobAmp;
        const swayAngle =
          ob.baseAngle + Math.sin(timeSec * 0.9 + ob.phase) * 0.08;
        ob.x = ob.baseX + ob.nx * bob;
        ob.y = ob.baseY + ob.ny * bob;
        ob.angle = swayAngle;
        const cos = Math.cos(swayAngle);
        const sin = Math.sin(swayAngle);
        ob.p1x = ob.x - cos * ob.halfSpan;
        ob.p1y = ob.y - sin * ob.halfSpan;
        ob.p2x = ob.x + cos * ob.halfSpan;
        ob.p2y = ob.y + sin * ob.halfSpan;
        ob.hitbox = global.Collision.createBoxPolygon(
          ob.x,
          ob.y,
          ob.halfSpan,
          ob.radius,
          swayAngle
        );
      }
    }

    _buildObstacles(difficulty = "medium") {
      const total = this.samples.length;
      const presets = {
        easy: [
          { kind: "log", frac: 0.24, offset: 32, halfSpan: 15, radius: 6, tilt: 0.8, phase: 0.4 },
          { kind: "log", frac: 0.62, offset: -30, halfSpan: 15, radius: 6, tilt: -0.75, phase: 2.1 },
          { kind: "rock", frac: 0.40, offset: -34, radius: 11, phase: 0.8 },
          { kind: "barrier", frac: 0.125, offset: 36, halfSpan: 17, radius: 6.5, tilt: 1.25, phase: 1.3 }
        ],
        medium: [
          { kind: "log", frac: 0.24, offset: 28, halfSpan: 17, radius: 6, tilt: 0.85, phase: 0.4 },
          { kind: "log", frac: 0.62, offset: -26, halfSpan: 18, radius: 6, tilt: -0.75, phase: 2.1 },
          { kind: "log", frac: 0.775, offset: 28, halfSpan: 16, radius: 6, tilt: 0.95, phase: 4.2 },
          { kind: "rock", frac: 0.40, offset: -30, radius: 13, phase: 0.8 },
          { kind: "rock", frac: 0.53, offset: 32, radius: 12, phase: 2.6 },
          { kind: "rock", frac: 0.68, offset: 32, radius: 13, phase: 4.0 },
          { kind: "barrier", frac: 0.125, offset: 34, halfSpan: 19, radius: 6.5, tilt: 1.25, phase: 1.3 },
          { kind: "barrier", frac: 0.37, offset: 28, halfSpan: 18, radius: 6.5, tilt: 1.15, phase: 3.1 }
        ],
        hard: [
          { kind: "barrier", frac: 0.08, offset: -30, halfSpan: 19, radius: 6.5, tilt: 1.2, phase: 0.5 },
          { kind: "barrier", frac: 0.125, offset: 34, halfSpan: 20, radius: 6.5, tilt: 1.25, phase: 1.3 },
          { kind: "log", frac: 0.215, offset: -24, halfSpan: 18, radius: 6, tilt: -0.7, phase: 1.7 },
          { kind: "log", frac: 0.245, offset: 28, halfSpan: 18, radius: 6, tilt: 0.85, phase: 0.4 },
          { kind: "barrier", frac: 0.37, offset: 28, halfSpan: 19, radius: 6.5, tilt: 1.15, phase: 3.1 },
          { kind: "rock", frac: 0.40, offset: -30, radius: 14, phase: 0.8 },
          { kind: "rock", frac: 0.485, offset: 32, radius: 13, phase: 1.9 },
          { kind: "rock", frac: 0.53, offset: -28, radius: 13, phase: 2.6 },
          { kind: "barrier", frac: 0.575, offset: 30, halfSpan: 18, radius: 6.5, tilt: 1.1, phase: 2.9 },
          { kind: "log", frac: 0.62, offset: -26, halfSpan: 18, radius: 6, tilt: -0.75, phase: 2.1 },
          { kind: "rock", frac: 0.69, offset: 32, radius: 13, phase: 4.0 },
          { kind: "log", frac: 0.78, offset: 28, halfSpan: 17, radius: 6, tilt: 0.95, phase: 4.2 },
          { kind: "rock", frac: 0.835, offset: -32, radius: 13, phase: 5.1 }
        ]
      };
      const specs = presets[difficulty] || presets.medium;

      return specs.map((spec, idx) => {
        const sampleIdx = Math.floor(total * spec.frac);
        const s = this.samples[sampleIdx];
        const baseX = s.x + s.nx * spec.offset;
        const baseY = s.y + s.ny * spec.offset;
        const baseAngle = s.angle + (spec.tilt || 0);
        const halfSpan = spec.halfSpan || 0;

        // Precompute jagged rock polygon vertices (local + world)
        let poly = null;
        let worldPoly = null;
        if (spec.kind === "rock") {
          const pts = 7;
          poly = [];
          worldPoly = [];
          for (let p = 0; p < pts; p++) {
            const a = (p / pts) * Math.PI * 2 + spec.phase;
            const r = spec.radius * (0.82 + ((p * 37 + idx * 13) % 5) * 0.065);
            const lx = Math.cos(a) * r;
            const ly = Math.sin(a) * r;
            poly.push({ x: lx, y: ly });
            worldPoly.push({ x: baseX + lx, y: baseY + ly });
          }
        }

        return {
          id: `obs-${idx + 1}`,
          kind: spec.kind,
          sampleIdx,
          offset: spec.offset,
          baseX,
          baseY,
          x: baseX,
          y: baseY,
          tx: s.tx,
          ty: s.ty,
          nx: s.nx,
          ny: s.ny,
          baseAngle,
          angle: baseAngle,
          halfSpan,
          radius: spec.radius,
          boundingRadius: halfSpan + spec.radius + 3,
          bobSpeed: spec.kind === "log" ? 1.5 : 1.8,
          bobAmp: spec.kind === "log" ? 4.5 : 2.5,
          phase: spec.phase,
          p1x: baseX,
          p1y: baseY,
          p2x: baseX,
          p2y: baseY,
          poly,
          worldPoly,
          hitbox: null
        };
      });
    }

    _buildBuoys() {
      const total = this.samples.length;
      const specs = [
        { frac: 0.17, offset: 34, color: "#ef4444" },
        { frac: 0.50, offset: -32, color: "#f97316" },
        { frac: 0.86, offset: 30, color: "#ef4444" }
      ];
      return specs.map((spec) => {
        const s = this.samples[Math.floor(total * spec.frac)];
        return {
          x: s.x + s.nx * spec.offset,
          y: s.y + s.ny * spec.offset,
          radius: 10,
          color: spec.color
        };
      });
    }

    _buildTrees() {
      const rng = createRng(4207);
      const trees = [];

      // Curated scenic grove points on the central island
      const islandSeeds = [
        { x: 285, y: 295, r: 21, kind: "broad" },
        { x: 325, y: 255, r: 16, kind: "pine" },
        { x: 330, y: 345, r: 19, kind: "broad" },
        { x: 410, y: 295, r: 23, kind: "broad" },
        { x: 458, y: 270, r: 16, kind: "pine" },
        { x: 645, y: 275, r: 18, kind: "pine" },
        { x: 695, y: 305, r: 22, kind: "broad" },
        { x: 755, y: 265, r: 17, kind: "pine" },
        { x: 805, y: 315, r: 21, kind: "broad" },
        { x: 760, y: 370, r: 18, kind: "broad" },
        { x: 685, y: 390, r: 15, kind: "pine" }
      ];

      islandSeeds.forEach((t) => {
        trees.push({
          ...t,
          shade: rng() > 0.5 ? "#2d6a4f" : "#347a5a",
          highlight: rng() > 0.5 ? "#52b788" : "#65c496"
        });
      });

      // Outer riverbank trees placed safely outside the river and HUD
      for (let i = 0; i < 65; i++) {
        const x = 22 + rng() * (this.width - 44);
        const y = 22 + rng() * (this.height - 44);
        const r = 13 + rng() * 11;
        const nearest = this.getNearestSample(x, y);

        if (
          nearest.dist > this.halfWidth + r + 24 &&
          !this._isInHudZone(x, y) &&
          !this._isNearFinishVenue(x, y)
        ) {
          const tooClose = trees.some(
            (other) => Math.hypot(other.x - x, other.y - y) < other.r + r + 4
          );
          if (!tooClose) {
            trees.push({
              x,
              y,
              r,
              kind: rng() > 0.45 ? "broad" : "pine",
              shade: rng() > 0.5 ? "#255c44" : "#2d6a4f",
              highlight: rng() > 0.5 ? "#40916c" : "#52b788"
            });
          }
        }
      }

      return trees;
    }

    _buildRocks() {
      const rng = createRng(9181);
      const rocks = [];
      const total = this.samples.length;

      for (let i = 0; i < total; i += 5) {
        if (rng() > 0.52) continue;
        const s = this.samples[i];
        const side = rng() > 0.5 ? 1 : -1;
        const offset = this.halfWidth + 13 + rng() * 11;
        const x = s.x + s.nx * side * offset;
        const y = s.y + s.ny * side * offset;

        if (x < 12 || x > this.width - 12 || y < 12 || y > this.height - 12) {
          continue;
        }
        if (this._isNearFinishVenue(x, y)) continue;

        rocks.push({
          x,
          y,
          rx: 4 + rng() * 5,
          ry: 3 + rng() * 4,
          rot: rng() * Math.PI,
          tone: rng() > 0.5 ? "#78716c" : "#64748b"
        });
      }
      return rocks;
    }

    _buildReeds() {
      const rng = createRng(3319);
      const reeds = [];
      const total = this.samples.length;

      for (let i = 0; i < total; i += 6) {
        if (rng() > 0.45) continue;
        const s = this.samples[i];
        // Skip near finish line
        const distToFinish = Math.min(
          Math.abs(i - this.finishIndex),
          total - Math.abs(i - this.finishIndex)
        );
        if (distToFinish < 14) continue;

        const side = rng() > 0.5 ? 1 : -1;
        const offset = this.halfWidth - 3;
        reeds.push({
          x: s.x + s.nx * side * offset,
          y: s.y + s.ny * side * offset,
          phase: rng() * Math.PI * 2,
          blades: 3 + Math.floor(rng() * 3),
          hasLily: rng() > 0.45,
          lilyAngle: rng() * Math.PI * 2,
          lilyOffsetX: -s.nx * side * (6 + rng() * 5),
          lilyOffsetY: -s.ny * side * (6 + rng() * 5)
        });
      }
      return reeds;
    }

    _buildFlowRibbons() {
      const rng = createRng(7741);
      const total = this.samples.length;
      const ribbons = [];
      const count = 48;

      for (let i = 0; i < count; i++) {
        ribbons.push({
          baseIndex: (i / count) * total,
          laneOffset: (rng() - 0.5) * (this.halfWidth * 1.45),
          speed: 5.5 + rng() * 4.5, // samples per second downstream
          lengthSamples: 4 + Math.floor(rng() * 4),
          width: 1.4 + rng() * 1.5,
          alpha: 0.14 + rng() * 0.18
        });
      }
      return ribbons;
    }

    _buildSparkles() {
      const rng = createRng(5523);
      const sparkles = [];
      const total = this.samples.length;

      for (let i = 0; i < 42; i++) {
        const s = this.samples[Math.floor(rng() * total)];
        const lat = (rng() - 0.5) * (this.halfWidth * 1.5);
        sparkles.push({
          x: s.x + s.nx * lat,
          y: s.y + s.ny * lat,
          phase: rng() * Math.PI * 2,
          speed: 2.2 + rng() * 2.8,
          size: 1.5 + rng() * 2
        });
      }
      return sparkles;
    }

    _buildFlags() {
      const finish = this.samples[this.finishIndex];
      const colors = ["#ef4444", "#f59e0b", "#38bdf8", "#10b981"];
      const flags = [];

      // Line of spectator flags along both banks near the finish straight
      [-120, -75, 75, 120].forEach((along, idx) => {
        flags.push({
          x: finish.x + finish.tx * along - finish.nx * (this.halfWidth + 20),
          y: finish.y + finish.ty * along - finish.ny * (this.halfWidth + 20),
          color: colors[idx % colors.length],
          phase: idx * 0.9
        });
      });

      [-95, 95].forEach((along, idx) => {
        flags.push({
          x: finish.x + finish.tx * along + finish.nx * (this.halfWidth + 16),
          y: finish.y + finish.ty * along + finish.ny * (this.halfWidth + 16),
          color: colors[(idx + 2) % colors.length],
          phase: idx * 1.3 + 0.5
        });
      });

      return flags;
    }

    _traceCenterline(ctx) {
      ctx.beginPath();
      for (let i = 0; i < this.samples.length; i++) {
        const s = this.samples[i];
        if (i === 0) ctx.moveTo(s.x, s.y);
        else ctx.lineTo(s.x, s.y);
      }
      ctx.closePath();
    }

    _renderStaticBackground() {
      const offscreen = document.createElement("canvas");
      offscreen.width = this.width;
      offscreen.height = this.height;
      const ctx = offscreen.getContext("2d");
      const rng = createRng(1024);

      // 1. Lush river valley meadow base across entire canvas
      const valleyGrad = ctx.createLinearGradient(0, 0, this.width, this.height);
      valleyGrad.addColorStop(0, "#1d4b34");
      valleyGrad.addColorStop(0.5, "#265c40");
      valleyGrad.addColorStop(1, "#1b4332");
      ctx.fillStyle = valleyGrad;
      ctx.fillRect(0, 0, this.width, this.height);

      // Soft rolling grass patches
      for (let i = 0; i < 45; i++) {
        const px = rng() * this.width;
        const py = rng() * this.height;
        const pr = 35 + rng() * 70;
        ctx.fillStyle =
          rng() > 0.5
            ? "rgba(82, 183, 136, 0.08)"
            : "rgba(17, 45, 31, 0.14)";
        ctx.beginPath();
        ctx.ellipse(px, py, pr, pr * (0.55 + rng() * 0.4), rng() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }

      // 2. Layered riverbanks & river channel
      ctx.save();
      ctx.lineJoin = "round";
      ctx.lineCap = "round";

      // Deep grassy bank edge shadow
      this._traceCenterline(ctx);
      ctx.strokeStyle = "#163a28";
      ctx.lineWidth = (this.halfWidth + 32) * 2;
      ctx.stroke();

      // Sunlit grassy embankment
      this._traceCenterline(ctx);
      ctx.strokeStyle = "#3a7d58";
      ctx.lineWidth = (this.halfWidth + 24) * 2;
      ctx.stroke();

      // Earthy riverbank slope
      this._traceCenterline(ctx);
      ctx.strokeStyle = "#8c6d46";
      ctx.lineWidth = (this.halfWidth + 15) * 2;
      ctx.stroke();

      // Warm sandy / gravel shore
      this._traceCenterline(ctx);
      ctx.strokeStyle = "#dfc07d";
      ctx.lineWidth = (this.halfWidth + 9) * 2;
      ctx.stroke();

      // Wet sand transition
      this._traceCenterline(ctx);
      ctx.strokeStyle = "#b79b65";
      ctx.lineWidth = (this.halfWidth + 4) * 2;
      ctx.stroke();

      // Shallow turquoise riverbank water
      this._traceCenterline(ctx);
      ctx.strokeStyle = "#168aad";
      ctx.lineWidth = (this.halfWidth + 1.5) * 2;
      ctx.stroke();

      // Main flowing river channel
      this._traceCenterline(ctx);
      ctx.strokeStyle = "#0b6b94";
      ctx.lineWidth = this.halfWidth * 2;
      ctx.stroke();

      // Deeper central riverbed current
      this._traceCenterline(ctx);
      ctx.strokeStyle = "#085378";
      ctx.lineWidth = this.halfWidth * 1.15;
      ctx.stroke();
      ctx.restore();

      // 3. Textured pebbles along sandy banks
      for (let i = 0; i < this.samples.length; i++) {
        const s = this.samples[i];
        for (let p = 0; p < 3; p++) {
          const side = rng() > 0.5 ? 1 : -1;
          const dist = this.halfWidth + 4 + rng() * 8;
          const px = s.x + s.nx * side * dist + (rng() - 0.5) * 6;
          const py = s.y + s.ny * side * dist + (rng() - 0.5) * 6;
          ctx.fillStyle =
            rng() > 0.5 ? "rgba(120, 90, 52, 0.4)" : "rgba(255, 245, 214, 0.35)";
          ctx.beginPath();
          ctx.arc(px, py, 1 + rng() * 1.6, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 4. Grass tufts & wildflowers on land
      for (let i = 0; i < 160; i++) {
        const gx = rng() * this.width;
        const gy = rng() * this.height;
        const nearest = this.getNearestSample(gx, gy);
        if (nearest.dist > this.halfWidth + 22 && !this._isInHudZone(gx, gy)) {
          if (rng() > 0.82) {
            // Tiny wildflower
            ctx.fillStyle = rng() > 0.5 ? "#fde047" : "#f8fafc";
            ctx.beginPath();
            ctx.arc(gx, gy, 1.8, 0, Math.PI * 2);
            ctx.fill();
          } else {
            // Grass blades
            ctx.strokeStyle = "rgba(116, 198, 157, 0.35)";
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.moveTo(gx, gy);
            ctx.lineTo(gx - 2, gy - 5);
            ctx.moveTo(gx, gy);
            ctx.lineTo(gx + 2, gy - 4);
            ctx.stroke();
          }
        }
      }

      // 5. Riverbank rocks
      this.rocks.forEach((r) => {
        ctx.save();
        ctx.translate(r.x, r.y);
        ctx.rotate(r.rot);
        ctx.fillStyle = "rgba(0, 0, 0, 0.25)";
        ctx.beginPath();
        ctx.ellipse(2, 2, r.rx, r.ry, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = r.tone;
        ctx.beginPath();
        ctx.ellipse(0, 0, r.rx, r.ry, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "rgba(255, 255, 255, 0.22)";
        ctx.beginPath();
        ctx.ellipse(-r.rx * 0.25, -r.ry * 0.25, r.rx * 0.45, r.ry * 0.4, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });

      // 6. Racing venue structures (grandstand, piers, boathouse)
      this._drawStaticRacingVenue(ctx);

      // 7. Trees on outer riverbanks & central island
      this.trees.forEach((t) => {
        ctx.save();
        ctx.translate(t.x, t.y);

        // Ground shadow
        ctx.fillStyle = "rgba(6, 24, 15, 0.3)";
        ctx.beginPath();
        ctx.arc(4, 5, t.r, 0, Math.PI * 2);
        ctx.fill();

        if (t.kind === "pine") {
          // Layered star-pine silhouette
          ctx.fillStyle = "#1b4332";
          this._drawPineShape(ctx, 0, 0, t.r, 8);
          ctx.fillStyle = t.shade;
          this._drawPineShape(ctx, -1, -1, t.r * 0.78, 8);
          ctx.fillStyle = t.highlight;
          this._drawPineShape(ctx, -2, -2, t.r * 0.45, 7);
        } else {
          // Lush broadleaf canopy
          ctx.fillStyle = t.shade;
          ctx.beginPath();
          ctx.arc(0, 0, t.r, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = t.highlight;
          ctx.beginPath();
          ctx.arc(-t.r * 0.22, -t.r * 0.22, t.r * 0.65, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      });

      return offscreen;
    }

    _drawPineShape(ctx, cx, cy, radius, points) {
      ctx.beginPath();
      for (let i = 0; i < points * 2; i++) {
        const angle = (i * Math.PI) / points;
        const r = i % 2 === 0 ? radius : radius * 0.56;
        const px = cx + Math.cos(angle) * r;
        const py = cy + Math.sin(angle) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
    }

    _drawStaticRacingVenue(ctx) {
      // Inner island Spectator Grandstand facing the finish straight
      ctx.save();
      ctx.translate(560, 405);

      // Gravel plaza pad
      ctx.fillStyle = "#cbb58a";
      drawRoundRect(ctx, -84, -20, 168, 44, 8);
      ctx.fill();

      // Grandstand shadow
      ctx.fillStyle = "rgba(0, 0, 0, 0.26)";
      ctx.fillRect(-70, -10, 146, 28);

      // Tiered bleacher benches
      const tiers = ["#92400e", "#b45309", "#d97706"];
      tiers.forEach((col, i) => {
        ctx.fillStyle = col;
        ctx.fillRect(-72, -14 + i * 8, 144, 7);
      });

      // Striped spectator tent canopies flanking the stand
      [
        { x: -102, y: -2, c1: "#ef4444", c2: "#f8fafc" },
        { x: 102, y: -2, c1: "#0284c7", c2: "#f8fafc" }
      ].forEach((tent) => {
        ctx.fillStyle = "rgba(0,0,0,0.22)";
        drawRoundRect(ctx, tent.x - 16, tent.y - 11, 36, 26, 4);
        ctx.fill();

        ctx.fillStyle = tent.c1;
        ctx.fillRect(tent.x - 18, tent.y - 13, 36, 24);
        ctx.fillStyle = tent.c2;
        ctx.fillRect(tent.x - 10, tent.y - 13, 8, 24);
        ctx.fillRect(tent.x + 6, tent.y - 13, 8, 24);
      });

      // Tiny spectators along bleachers
      const specColors = ["#fef08a", "#f87171", "#60a5fa", "#f8fafc", "#34d399"];
      for (let x = -64; x <= 64; x += 11) {
        ctx.fillStyle = specColors[Math.abs(x) % specColors.length];
        ctx.beginPath();
        ctx.arc(x, -9, 2.5, 0, Math.PI * 2);
        ctx.arc(x + 4, 0, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Wooden Race Marshal Pier on inner bank just before finish line
      ctx.save();
      ctx.translate(495, 442);
      ctx.fillStyle = "rgba(0,0,0,0.25)";
      ctx.fillRect(-34, 2, 70, 14);
      ctx.fillStyle = "#9a6b3b";
      ctx.fillRect(-36, 0, 70, 13);
      ctx.strokeStyle = "#5c3d1e";
      ctx.lineWidth = 1;
      for (let px = -30; px <= 28; px += 8) {
        ctx.beginPath();
        ctx.moveTo(px, 0);
        ctx.lineTo(px, 13);
        ctx.stroke();
      }
      ctx.restore();

      // Boathouse on left side of central island
      ctx.save();
      ctx.translate(405, 392);
      ctx.rotate(-0.12);
      ctx.fillStyle = "rgba(0,0,0,0.28)";
      ctx.fillRect(-20, -11, 44, 28);
      ctx.fillStyle = "#f1f5f9";
      ctx.fillRect(-22, -13, 42, 24);
      ctx.fillStyle = "#dc2626";
      ctx.fillRect(-24, -15, 46, 12);
      ctx.fillStyle = "#991b1b";
      ctx.fillRect(-24, -3, 46, 3);
      ctx.restore();

      // Outer bank wooden viewing deck & umbrellas below finish straight
      ctx.save();
      ctx.translate(560, 622);
      ctx.fillStyle = "#7c5329";
      drawRoundRect(ctx, -80, -10, 160, 20, 4);
      ctx.fill();
      ctx.strokeStyle = "#4b3116";
      ctx.lineWidth = 1;
      for (let x = -72; x <= 72; x += 12) {
        ctx.beginPath();
        ctx.moveTo(x, -10);
        ctx.lineTo(x, 10);
        ctx.stroke();
      }
      // Colorful beach/race umbrellas
      [
        { x: -52, c: "#f59e0b" },
        { x: 0, c: "#38bdf8" },
        { x: 52, c: "#ef4444" }
      ].forEach((u) => {
        ctx.fillStyle = "rgba(0,0,0,0.25)";
        ctx.beginPath();
        ctx.arc(u.x + 2, 2, 9, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = u.c;
        ctx.beginPath();
        ctx.arc(u.x, 0, 9, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(u.x, 0, 2.2, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.restore();
    }

    getNearestSample(x, y, hintIdx) {
      const total = this.samples.length;
      let best = this.samples[0];
      let bestDistSq = Infinity;

      if (typeof hintIdx === "number" && hintIdx >= 0 && hintIdx < total) {
        const windowRadius = 18;
        for (let offset = -windowRadius; offset <= windowRadius; offset++) {
          const idx = (hintIdx + offset + total) % total;
          const s = this.samples[idx];
          const dx = x - s.x;
          const dy = y - s.y;
          const distSq = dx * dx + dy * dy;
          if (distSq < bestDistSq) {
            bestDistSq = distSq;
            best = s;
          }
        }
      }

      // Fallback to full scan if no hint or boat is far outside local window
      const fallbackLimit = this.halfWidth + 45;
      if (bestDistSq > fallbackLimit * fallbackLimit) {
        for (let i = 0; i < total; i++) {
          const s = this.samples[i];
          const dx = x - s.x;
          const dy = y - s.y;
          const distSq = dx * dx + dy * dy;
          if (distSq < bestDistSq) {
            bestDistSq = distSq;
            best = s;
          }
        }
      }

      const dist = Math.sqrt(bestDistSq);
      const signedOffset = (x - best.x) * best.nx + (y - best.y) * best.ny;
      return { sample: best, dist, signedOffset };
    }

    getCurrentAt(x, y, timeSec, nearestCache) {
      const nearest = nearestCache || this.getNearestSample(x, y);
      const s = nearest.sample;

      // Base ambient river current (faster in deep center, slower near banks)
      const normLat = Math.min(1, Math.abs(nearest.signedOffset) / this.halfWidth);
      const channelProfile = Math.max(0.25, 1 - normLat * normLat);
      const pulse = 1 + 0.08 * Math.sin(timeSec * 1.8 + s.idx * 0.12);
      const baseSpeed = 28 * channelProfile * pulse;

      let vx = s.tx * baseSpeed;
      let vy = s.ty * baseSpeed;
      let angularVel = 0;
      let yawAngle = s.angle;
      let yawStrength = 0.08;
      let zoneLabel = null;
      let zoneType = "stream";

      // 1. Rapid Stream influence
      const rapid = this.currentZones.rapid;
      if (s.idx >= rapid.startIdx && s.idx <= rapid.endIdx) {
        const span = rapid.endIdx - rapid.startIdx;
        const tLong = (s.idx - rapid.startIdx) / span;
        const longFalloff = Math.sin(tLong * Math.PI);
        const latDist = Math.abs(nearest.signedOffset - rapid.laneOffset);
        if (latDist < rapid.halfWidth) {
          const latFalloff = 1 - latDist / rapid.halfWidth;
          const strength = longFalloff * Math.sqrt(latFalloff);
          vx += s.tx * rapid.speed * strength;
          vy += s.ty * rapid.speed * strength;
          if (strength > 0.25) {
            zoneLabel = rapid.label;
            zoneType = rapid.type;
          }
        }
      }

      // 2. Diagonal Cross-Current influence
      const cross = this.currentZones.cross;
      const dxCross = x - cross.x;
      const dyCross = y - cross.y;
      const alongCross = dxCross * cross.tx + dyCross * cross.ty;
      const acrossCross = dxCross * cross.nx + dyCross * cross.ny;
      if (
        Math.abs(alongCross) < cross.halfLength &&
        Math.abs(acrossCross) < cross.halfWidth
      ) {
        const longFalloff = Math.cos(
          (alongCross / cross.halfLength) * (Math.PI * 0.5)
        );
        const latFalloff = Math.cos(
          (acrossCross / cross.halfWidth) * (Math.PI * 0.5)
        );
        const strength = longFalloff * Math.max(0.35, latFalloff);
        vx += cross.vx * strength;
        vy += cross.vy * strength;
        yawAngle = cross.flowAngle;
        yawStrength = cross.yawStrength * strength;
        if (strength > 0.2) {
          zoneLabel = cross.label;
          zoneType = cross.type;
        }
      }

      // 3. Swirling River Eddy influence
      const eddy = this.currentZones.eddy;
      const dxEddy = x - eddy.x;
      const dyEddy = y - eddy.y;
      const distEddy = Math.hypot(dxEddy, dyEddy);
      if (distEddy < eddy.radius && distEddy > 0.5) {
        const normR = distEddy / eddy.radius;
        const swirlFalloff = Math.sin(normR * Math.PI);
        const rx = dxEddy / distEddy;
        const ry = dyEddy / distEddy;
        // Tangential swirl + slight inward pull
        const txEddy = -ry * eddy.spin;
        const tyEddy = rx * eddy.spin;
        vx += (txEddy * eddy.swirlSpeed - rx * 14) * swirlFalloff;
        vy += (tyEddy * eddy.swirlSpeed - ry * 14) * swirlFalloff;
        angularVel += eddy.spin * eddy.angularVel * swirlFalloff;
        if (swirlFalloff > 0.25) {
          zoneLabel = eddy.label;
          zoneType = eddy.type;
        }
      }

      return {
        vx: vx * this.currentScale,
        vy: vy * this.currentScale,
        angularVel: angularVel * this.currentScale,
        yawAngle,
        yawStrength: yawStrength * this.currentScale,
        zoneLabel,
        zoneType
      };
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

    draw(ctx, timeSec, nextCheckpointIdx = 0) {
      // Blit pre-rendered riverbanks, terrain, trees, rocks, and spectator stands
      ctx.drawImage(this.staticBgCanvas, 0, 0);

      // Animated flowing river water & shoreline ripples
      this._drawFlowingWater(ctx, timeSec);

      // Gently swaying reeds and lily pads along the riverbanks
      this._drawReeds(ctx, timeSec);

      // Central island lighthouse & rotating beam
      this._drawLighthouse(ctx, timeSec);

      // Fluttering racing flags on the banks
      this._drawFlags(ctx, timeSec);

      // Water boost pads
      this._drawBoostPads(ctx, timeSec);

      // River checkpoint gates
      this._drawCheckpoints(ctx, timeSec, nextCheckpointIdx);

      // Checkered finish line across the river
      this._drawFinishLine(ctx);

      // Floating river obstacles (wooden logs, rocks, barriers)
      this._drawObstacles(ctx, timeSec);

      // Moving horizontal & vertical river gates
      this._drawMovingGates(ctx, timeSec);

      // Floating turn buoys
      this._drawBuoys(ctx, timeSec);
    }

    drawForeground(ctx, timeSec) {
      // Overhead Start/Finish racing arch spanning the river
      const f = this.samples[this.finishIndex];
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.rotate(f.angle);

      const postOffset = this.halfWidth + 10;

      // Subtle gantry shadow cast onto the river surface
      ctx.fillStyle = "rgba(3, 18, 28, 0.22)";
      ctx.fillRect(-5, -postOffset, 18, postOffset * 2);

      // Gantry support towers on both riverbanks
      [-postOffset, postOffset].forEach((yPos) => {
        ctx.fillStyle = "#334155";
        ctx.strokeStyle = "#f8fafc";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(0, yPos, 6.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      });

      // Overhead truss banner spanning the river
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(-7, -postOffset, 14, postOffset * 2);

      // Checkered/amber racing trim on banner
      ctx.fillStyle = "#38bdf8";
      ctx.fillRect(-5, -postOffset + 4, 3, postOffset * 2 - 8);
      ctx.fillStyle = "#f59e0b";
      ctx.fillRect(2, -postOffset + 4, 3, postOffset * 2 - 8);

      // Center illuminated banner plaque
      ctx.fillStyle = "#1e293b";
      ctx.fillRect(-10, -44, 20, 88);
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 1.4;
      ctx.strokeRect(-10, -44, 20, 88);

      // Rotating text on overhead arch
      ctx.save();
      ctx.rotate(-Math.PI / 2);
      ctx.fillStyle = "#f8fafc";
      ctx.font = "800 9px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("START / FINISH", 0, 0);
      ctx.restore();

      // Blinking beacon lights on gantry towers
      const beaconOn = Math.sin(timeSec * 5) > 0;
      [-postOffset, postOffset].forEach((yPos) => {
        ctx.fillStyle = beaconOn ? "#fde047" : "#f59e0b";
        ctx.beginPath();
        ctx.arc(0, yPos, 2.5, 0, Math.PI * 2);
        ctx.fill();
      });

      ctx.restore();
    }

    _sampleAt(floatIdx) {
      const total = this.samples.length;
      const wrapped = ((floatIdx % total) + total) % total;
      const idx0 = Math.floor(wrapped);
      const idx1 = (idx0 + 1) % total;
      const frac = wrapped - idx0;
      const a = this.samples[idx0];
      const b = this.samples[idx1];
      return {
        x: a.x + (b.x - a.x) * frac,
        y: a.y + (b.y - a.y) * frac,
        nx: a.nx + (b.nx - a.nx) * frac,
        ny: a.ny + (b.ny - a.ny) * frac
      };
    }

    _drawFlowingWater(ctx, timeSec) {
      const total = this.samples.length;

      // Clip flowing water effects cleanly inside the river channel
      ctx.save();
      ctx.lineJoin = "round";
      ctx.lineCap = "round";

      // Left & right shoreline foam lines (pre-built Path2D when supported)
      ctx.setLineDash([14, 18]);
      ctx.lineDashOffset = -timeSec * 20;
      ctx.strokeStyle = "rgba(224, 242, 254, 0.28)";
      ctx.lineWidth = 2;
      if (this.leftFoamPath && this.rightFoamPath) {
        ctx.stroke(this.leftFoamPath);
        ctx.stroke(this.rightFoamPath);
      } else {
        [-1, 1].forEach((side) => {
          const offset = this.halfWidth - 3;
          ctx.beginPath();
          for (let i = 0; i < total; i++) {
            const s = this.samples[i];
            const px = s.x + s.nx * side * offset;
            const py = s.y + s.ny * side * offset;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.stroke();
        });
      }
      ctx.setLineDash([]);

      // Flowing current ribbons gliding downstream along the spline
      for (let i = 0; i < this.flowRibbons.length; i++) {
        const r = this.flowRibbons[i];
        const head = (r.baseIndex + timeSec * r.speed) % total;
        ctx.beginPath();
        for (let seg = 0; seg <= r.lengthSamples; seg++) {
          const s = this._sampleAt(head + seg);
          const wobble = Math.sin(timeSec * 2.5 + i + seg * 0.6) * 2.5;
          const px = s.x + s.nx * (r.laneOffset + wobble);
          const py = s.y + s.ny * (r.laneOffset + wobble);
          if (seg === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.strokeStyle = `rgba(165, 243, 252, ${r.alpha})`;
        ctx.lineWidth = r.width;
        ctx.stroke();
      }

      // Special animated water current zones (rapids, cross-current, eddy)
      this._drawCurrentZones(ctx, timeSec);

      // Subtle center current chevrons / flow line
      ctx.setLineDash([12, 26]);
      ctx.lineDashOffset = -timeSec * 42;
      ctx.strokeStyle = "rgba(186, 230, 253, 0.16)";
      ctx.lineWidth = 2.5;
      if (this.centerlinePath) {
        ctx.stroke(this.centerlinePath);
      } else {
        this._traceCenterline(ctx);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // Sunlit water sparkles
      for (let i = 0; i < this.sparkles.length; i++) {
        const sp = this.sparkles[i];
        const glow = Math.max(0, Math.sin(timeSec * sp.speed + sp.phase));
        if (glow > 0.45) {
          const alpha = (glow - 0.45) * 0.9;
          ctx.fillStyle = `rgba(240, 249, 255, ${alpha})`;
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, sp.size * glow, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.restore();
    }

    _drawCurrentZones(ctx, timeSec) {
      const { rapid, cross, eddy } = this.currentZones;

      // 1. Rapid Stream: fast multi-lane streamlines & gliding chevrons
      ctx.save();
      ctx.strokeStyle = "rgba(56, 189, 248, 0.22)";
      ctx.lineWidth = rapid.halfWidth * 1.5;
      ctx.lineCap = "round";
      if (this.rapidPath) {
        ctx.stroke(this.rapidPath);
      } else {
        ctx.beginPath();
        for (let i = rapid.startIdx; i <= rapid.endIdx; i++) {
          const s = this.samples[i];
          const px = s.x + s.nx * rapid.laneOffset;
          const py = s.y + s.ny * rapid.laneOffset;
          if (i === rapid.startIdx) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }

      // Animated fast white-cyan current streaks inside the rapid
      const rapidLen = rapid.endIdx - rapid.startIdx;
      [-14, 0, 14].forEach((laneShift, laneIdx) => {
        const offset = rapid.laneOffset + laneShift;
        for (let k = 0; k < 3; k++) {
          const prog = ((timeSec * 0.85 + k / 3 + laneIdx * 0.14) % 1) * rapidLen;
          const segStart = rapid.startIdx + prog;
          ctx.beginPath();
          for (let step = 0; step <= 4; step++) {
            const idx = Math.min(rapid.endIdx, segStart + step * 1.1);
            const s = this._sampleAt(idx);
            const px = s.x + s.nx * offset;
            const py = s.y + s.ny * offset;
            if (step === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.strokeStyle = "rgba(224, 242, 254, 0.55)";
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      });

      // Downstream chevron markers in rapid
      for (let c = 0; c < 4; c++) {
        const prog = ((timeSec * 0.65 + c / 4) % 1) * (rapidLen - 2);
        const idx = Math.floor(rapid.startIdx + prog);
        const s = this.samples[idx];
        const alpha = Math.sin(((idx - rapid.startIdx) / rapidLen) * Math.PI) * 0.65;
        ctx.save();
        ctx.translate(s.x + s.nx * rapid.laneOffset, s.y + s.ny * rapid.laneOffset);
        ctx.rotate(s.angle);
        ctx.strokeStyle = `rgba(165, 243, 252, ${alpha})`;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(-5, -7);
        ctx.lineTo(4, 0);
        ctx.lineTo(-5, 7);
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();

      // 2. Diagonal Cross-Current: angled sweeping bands & drift arrows
      ctx.save();
      ctx.translate(cross.x, cross.y);
      ctx.rotate(cross.angle);

      // Soft feathered zone highlight inside river channel
      if (!this._cachedCrossGrad) {
        const cg = ctx.createLinearGradient(-cross.halfLength, 0, cross.halfLength, 0);
        cg.addColorStop(0, "rgba(34, 211, 238, 0)");
        cg.addColorStop(0.5, "rgba(34, 211, 238, 0.2)");
        cg.addColorStop(1, "rgba(34, 211, 238, 0)");
        this._cachedCrossGrad = cg;
      }
      ctx.fillStyle = this._cachedCrossGrad;
      ctx.fillRect(-cross.halfLength, -cross.halfWidth + 4, cross.halfLength * 2, (cross.halfWidth - 4) * 2);

      // Clip diagonal animated streaks inside the cross-current rectangle
      ctx.beginPath();
      ctx.rect(-cross.halfLength + 4, -cross.halfWidth + 6, (cross.halfLength - 4) * 2, (cross.halfWidth - 6) * 2);
      ctx.clip();

      ctx.rotate(cross.flowAngle - cross.angle);
      const flowShift = (timeSec * 68) % 32;
      for (let y = -75; y <= 75; y += 16) {
        ctx.strokeStyle = "rgba(186, 230, 253, 0.42)";
        ctx.lineWidth = 2;
        ctx.setLineDash([14, 18]);
        ctx.lineDashOffset = -flowShift - y * 0.5;
        ctx.beginPath();
        ctx.moveTo(-90, y);
        ctx.lineTo(90, y);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // Animated directional arrows sweeping across
      for (let row = -32; row <= 32; row += 32) {
        const ax = ((timeSec * 56 + row * 1.5) % 100) - 50;
        ctx.strokeStyle = "rgba(224, 242, 254, 0.72)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(ax - 7, row - 4);
        ctx.lineTo(ax + 1, row);
        ctx.lineTo(ax - 7, row + 4);
        ctx.stroke();
      }
      ctx.restore();

      // 3. Swirling River Eddy: rotating spiral arms & foam specks
      ctx.save();
      ctx.translate(eddy.x, eddy.y);

      if (!this._cachedEddyGrad) {
        const eg = ctx.createRadialGradient(0, 0, 4, 0, 0, eddy.radius);
        eg.addColorStop(0, "rgba(8, 51, 68, 0.45)");
        eg.addColorStop(0.55, "rgba(34, 211, 238, 0.2)");
        eg.addColorStop(1, "rgba(34, 211, 238, 0)");
        this._cachedEddyGrad = eg;
      }
      ctx.fillStyle = this._cachedEddyGrad;
      ctx.beginPath();
      ctx.arc(0, 0, eddy.radius, 0, Math.PI * 2);
      ctx.fill();

      ctx.rotate(timeSec * 2.4 * eddy.spin);
      for (let arm = 0; arm < 4; arm++) {
        ctx.save();
        ctx.rotate((arm * Math.PI) / 2);
        ctx.strokeStyle = "rgba(186, 230, 253, 0.52)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let t = 0.2; t <= 1; t += 0.1) {
          const r = t * (eddy.radius - 5);
          const theta = t * 1.9 * eddy.spin;
          const px = Math.cos(theta) * r;
          const py = Math.sin(theta) * r;
          if (t === 0.2) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();

        // Orbiting foam droplet
        ctx.fillStyle = "rgba(240, 249, 255, 0.65)";
        ctx.beginPath();
        ctx.arc(eddy.radius * 0.62, 6, 1.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    }

    _drawReeds(ctx, timeSec) {
      for (let i = 0; i < this.reeds.length; i++) {
        const r = this.reeds[i];
        const sway = Math.sin(timeSec * 2.1 + r.phase) * 2.5;

        // Optional floating lily pad near calm bank
        if (r.hasLily) {
          const lx = r.x + r.lilyOffsetX;
          const ly = r.y + r.lilyOffsetY + Math.sin(timeSec * 1.8 + r.phase) * 0.8;
          ctx.save();
          ctx.translate(lx, ly);
          ctx.rotate(r.lilyAngle);
          ctx.fillStyle = "#34a068";
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.arc(0, 0, 5.2, 0.25, Math.PI * 2 - 0.25);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }

        // Swaying reed blades
        ctx.save();
        ctx.strokeStyle = "#40916c";
        ctx.lineWidth = 1.6;
        for (let b = 0; b < r.blades; b++) {
          const spread = (b - (r.blades - 1) / 2) * 3.2;
          ctx.beginPath();
          ctx.moveTo(r.x + spread * 0.5, r.y);
          ctx.quadraticCurveTo(
            r.x + spread + sway * 0.5,
            r.y - 6,
            r.x + spread * 1.4 + sway,
            r.y - 11
          );
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    _drawLighthouse(ctx, timeSec) {
      const lx = 560;
      const ly = 318;
      ctx.save();
      ctx.translate(lx, ly);

      // Stone base plaza
      ctx.fillStyle = "#cbd5e1";
      ctx.beginPath();
      ctx.arc(0, 0, 21, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "rgba(0,0,0,0.28)";
      ctx.beginPath();
      ctx.arc(5, 6, 16, 0, Math.PI * 2);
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
      ctx.rotate(timeSec * 1.05);
      if (!this._cachedBeamGrad) {
        const bg = ctx.createLinearGradient(0, 0, 76, 0);
        bg.addColorStop(0, "rgba(253, 224, 71, 0.36)");
        bg.addColorStop(1, "rgba(253, 224, 71, 0)");
        this._cachedBeamGrad = bg;
      }
      ctx.fillStyle = this._cachedBeamGrad;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(76, -20);
      ctx.lineTo(76, 20);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    _drawFlags(ctx, timeSec) {
      for (let i = 0; i < this.flags.length; i++) {
        const fl = this.flags[i];
        const wave = Math.sin(timeSec * 6.5 + fl.phase) * 3;
        ctx.save();
        ctx.translate(fl.x, fl.y);

        // Flagpole shadow & pole
        ctx.strokeStyle = "#e2e8f0";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, -16);
        ctx.stroke();

        // Fluttering pennant
        ctx.fillStyle = fl.color;
        ctx.beginPath();
        ctx.moveTo(0, -16);
        ctx.quadraticCurveTo(7, -15 + wave * 0.4, 14, -13 + wave);
        ctx.lineTo(0, -9);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }

    _drawBoostPads(ctx, timeSec) {
      const pulse = 0.7 + 0.3 * Math.sin(timeSec * 6);
      this.boostPads.forEach((pad) => {
        ctx.save();
        ctx.translate(pad.x, pad.y);
        ctx.rotate(pad.angle);

        ctx.fillStyle = `rgba(34, 211, 238, ${0.24 * pulse})`;
        ctx.beginPath();
        ctx.ellipse(0, 0, 24, 15, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = `rgba(165, 243, 252, ${0.92 * pulse})`;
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
      ctx.restore();
    }

    _drawBuoys(ctx, timeSec) {
      this.buoys.forEach((b, idx) => {
        const bob = Math.sin(timeSec * 3.5 + idx) * 1.5;
        const ringPulse = 1 + 0.12 * Math.sin(timeSec * 3.5 + idx);
        ctx.save();
        ctx.translate(b.x, b.y + bob);

        ctx.strokeStyle = "rgba(224, 242, 254, 0.35)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(0, 0, (b.radius + 4) * ringPulse, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = b.color;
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

    _drawMovingGates(ctx, timeSec) {
      for (let i = 0; i < this.movingGates.length; i++) {
        const g = this.movingGates[i];
        const isHoriz = g.axis === "horizontal";
        const trackHalfSpan = g.amplitude + g.halfSpan;

        // 1. Submerged guide rail & bank anchor pylons showing the gate's travel path
        ctx.save();
        const railStartX = isHoriz ? g.baseX - trackHalfSpan : g.baseX;
        const railStartY = isHoriz ? g.baseY : g.baseY - trackHalfSpan;
        const railEndX = isHoriz ? g.baseX + trackHalfSpan : g.baseX;
        const railEndY = isHoriz ? g.baseY : g.baseY + trackHalfSpan;

        ctx.strokeStyle = "rgba(186, 230, 253, 0.28)";
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 6]);
        ctx.beginPath();
        ctx.moveTo(railStartX, railStartY);
        ctx.lineTo(railEndX, railEndY);
        ctx.stroke();
        ctx.setLineDash([]);

        // Rail end-stop markers
        [
          { x: railStartX, y: railStartY },
          { x: railEndX, y: railEndY }
        ].forEach((end) => {
          ctx.fillStyle = "#475569";
          ctx.strokeStyle = "#e2e8f0";
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(end.x, end.y, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        });
        ctx.restore();

        // 2. Water wake ring around the moving gate boom
        ctx.save();
        ctx.strokeStyle = "rgba(224, 242, 254, 0.36)";
        ctx.lineWidth = g.radius * 2 + 5;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(g.p1x, g.p1y);
        ctx.lineTo(g.p2x, g.p2y);
        ctx.stroke();

        // Water shadow beneath gate
        ctx.strokeStyle = "rgba(3, 18, 28, 0.34)";
        ctx.lineWidth = g.radius * 2;
        ctx.beginPath();
        ctx.moveTo(g.p1x + 3, g.p1y + 4);
        ctx.lineTo(g.p2x + 3, g.p2y + 4);
        ctx.stroke();

        // 3. Hazard-striped floating gate boom
        ctx.translate(g.x, g.y);
        if (!isHoriz) {
          ctx.rotate(Math.PI / 2);
        }

        const boomLen = g.halfSpan * 2;
        const boomH = 10;

        ctx.fillStyle = "#dc2626";
        drawRoundRect(ctx, -g.halfSpan, -boomH / 2, boomLen, boomH, 5);
        ctx.fill();

        // Yellow caution stripes clipped inside the boom
        ctx.save();
        drawRoundRect(ctx, -g.halfSpan, -boomH / 2, boomLen, boomH, 5);
        ctx.clip();
        ctx.fillStyle = "#facc15";
        for (let sx = -g.halfSpan - 8; sx < g.halfSpan + 8; sx += 14) {
          ctx.beginPath();
          ctx.moveTo(sx, -boomH / 2);
          ctx.lineTo(sx + 7, -boomH / 2);
          ctx.lineTo(sx + 2, boomH / 2);
          ctx.lineTo(sx - 5, boomH / 2);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();

        // Boom metallic border
        ctx.strokeStyle = "#0f172a";
        ctx.lineWidth = 1.4;
        drawRoundRect(ctx, -g.halfSpan, -boomH / 2, boomLen, boomH, 5);
        ctx.stroke();

        // Twin gate end-cap buoys
        [-g.halfSpan, g.halfSpan].forEach((endX) => {
          ctx.fillStyle = "#334155";
          ctx.strokeStyle = "#f8fafc";
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(endX, 0, g.radius, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = "#f97316";
          ctx.beginPath();
          ctx.arc(endX, 0, 3.6, 0, Math.PI * 2);
          ctx.fill();
        });

        // Center motorized beacon light
        const flash = Math.sin(timeSec * 7 + i) > 0;
        ctx.fillStyle = "#1e293b";
        ctx.beginPath();
        ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = flash ? "#fde047" : "#ef4444";
        ctx.beginPath();
        ctx.arc(0, 0, 3, 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();
      }
    }

    _drawObstacles(ctx, timeSec) {
      for (let i = 0; i < this.obstacles.length; i++) {
        const ob = this.obstacles[i];
        if (ob.kind === "log") {
          this._drawLogObstacle(ctx, ob, timeSec);
        } else if (ob.kind === "rock") {
          this._drawRockObstacle(ctx, ob, timeSec);
        } else {
          this._drawBarrierObstacle(ctx, ob, timeSec);
        }
      }
    }

    _drawLogObstacle(ctx, ob, timeSec) {
      const ripple = 0.28 + 0.1 * Math.sin(timeSec * 3 + ob.phase);
      ctx.save();
      ctx.translate(ob.x, ob.y);
      ctx.rotate(ob.angle);

      // Water ripple around floating log
      ctx.strokeStyle = `rgba(224, 242, 254, ${ripple})`;
      ctx.lineWidth = 2;
      drawRoundRect(
        ctx,
        -ob.halfSpan - 3,
        -ob.radius - 2,
        ob.halfSpan * 2 + 6,
        ob.radius * 2 + 4,
        ob.radius + 2
      );
      ctx.stroke();

      // Drop shadow on water
      ctx.fillStyle = "rgba(3, 18, 28, 0.3)";
      drawRoundRect(
        ctx,
        -ob.halfSpan + 2,
        -ob.radius + 3,
        ob.halfSpan * 2,
        ob.radius * 2,
        4
      );
      ctx.fill();

      // Bark body
      ctx.fillStyle = "#78350f";
      ctx.strokeStyle = "#451a03";
      ctx.lineWidth = 1.4;
      drawRoundRect(
        ctx,
        -ob.halfSpan,
        -ob.radius,
        ob.halfSpan * 2,
        ob.radius * 2,
        3
      );
      ctx.fill();
      ctx.stroke();

      // Wood bark texture streaks & knot
      ctx.strokeStyle = "#92400e";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-ob.halfSpan + 4, -2);
      ctx.lineTo(ob.halfSpan - 5, -2);
      ctx.moveTo(-ob.halfSpan + 6, 2.2);
      ctx.lineTo(ob.halfSpan - 4, 2.2);
      ctx.stroke();

      // Small branch stub
      ctx.fillStyle = "#78350f";
      ctx.fillRect(-3, -ob.radius - 3, 5, 4);

      // Cut timber ends
      [-ob.halfSpan + 1.5, ob.halfSpan - 1.5].forEach((endX) => {
        ctx.fillStyle = "#fcd34d";
        ctx.beginPath();
        ctx.ellipse(endX, 0, 2.2, ob.radius - 1.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#b45309";
        ctx.lineWidth = 0.8;
        ctx.stroke();
      });

      ctx.restore();
    }

    _drawRockObstacle(ctx, ob, timeSec) {
      const pulse = 1 + 0.12 * Math.sin(timeSec * 3.2 + ob.phase);
      ctx.save();
      ctx.translate(ob.x, ob.y);

      // Whitewater foam ring around rock base
      ctx.strokeStyle = "rgba(224, 242, 254, 0.45)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, (ob.radius + 3) * pulse, 0, Math.PI * 2);
      ctx.stroke();

      // Underwater shadow
      ctx.fillStyle = "rgba(3, 18, 28, 0.34)";
      ctx.beginPath();
      ob.poly.forEach((pt, idx) => {
        if (idx === 0) ctx.moveTo(pt.x + 3, pt.y + 4);
        else ctx.lineTo(pt.x + 3, pt.y + 4);
      });
      ctx.closePath();
      ctx.fill();

      // Main slate boulder polygon
      ctx.fillStyle = "#64748b";
      ctx.strokeStyle = "#1e293b";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ob.poly.forEach((pt, idx) => {
        if (idx === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Upper sunlit rock facet
      ctx.fillStyle = "#94a3b8";
      ctx.beginPath();
      ctx.arc(-ob.radius * 0.22, -ob.radius * 0.24, ob.radius * 0.48, 0, Math.PI * 2);
      ctx.fill();

      // Green river moss patch
      ctx.fillStyle = "#40916c";
      ctx.beginPath();
      ctx.arc(ob.radius * 0.25, -ob.radius * 0.15, ob.radius * 0.3, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }

    _drawBarrierObstacle(ctx, ob, timeSec) {
      const glow = 0.7 + 0.3 * Math.sin(timeSec * 4 + ob.phase);
      ctx.save();
      ctx.translate(ob.x, ob.y);
      ctx.rotate(ob.angle);

      // Water ripple around barrier pontoon
      ctx.strokeStyle = "rgba(224, 242, 254, 0.3)";
      ctx.lineWidth = 2;
      drawRoundRect(
        ctx,
        -ob.halfSpan - 3,
        -ob.radius - 2,
        ob.halfSpan * 2 + 6,
        ob.radius * 2 + 4,
        ob.radius + 2
      );
      ctx.stroke();

      // Shadow
      ctx.fillStyle = "rgba(3, 18, 28, 0.3)";
      drawRoundRect(
        ctx,
        -ob.halfSpan + 2,
        -ob.radius + 3,
        ob.halfSpan * 2,
        ob.radius * 2,
        5
      );
      ctx.fill();

      // Steel spine bar
      ctx.fillStyle = "#1e293b";
      ctx.fillRect(-ob.halfSpan, -2, ob.halfSpan * 2, 4);

      // Alternating orange & white floating pontoon segments
      const segments = 4;
      const segW = (ob.halfSpan * 2) / segments;
      for (let s = 0; s < segments; s++) {
        const sx = -ob.halfSpan + s * segW + 1;
        ctx.fillStyle = s % 2 === 0 ? "#f97316" : "#f8fafc";
        ctx.strokeStyle = "#0f172a";
        ctx.lineWidth = 1.2;
        drawRoundRect(ctx, sx, -ob.radius + 1, segW - 2, (ob.radius - 1) * 2, 3);
        ctx.fill();
        ctx.stroke();
      }

      // End anchor buoys with amber beacon dots
      [-ob.halfSpan, ob.halfSpan].forEach((endX) => {
        ctx.fillStyle = "#334155";
        ctx.beginPath();
        ctx.arc(endX, 0, 4.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = `rgba(253, 224, 71, ${glow})`;
        ctx.beginPath();
        ctx.arc(endX, 0, 2, 0, Math.PI * 2);
        ctx.fill();
      });

      ctx.restore();
    }

    _drawCheckpoints(ctx, timeSec, nextCheckpointIdx) {
      const span = this.halfWidth - 3;
      const pulse = 0.65 + 0.35 * Math.sin(timeSec * 5);

      for (let i = 0; i < this.checkpoints.length; i++) {
        const cp = this.checkpoints[i];
        const completed = i < nextCheckpointIdx;
        const isNext = i === nextCheckpointIdx;

        const lineColor = completed
          ? "rgba(74, 222, 128, 0.38)"
          : isNext
          ? `rgba(253, 224, 71, ${0.58 * pulse})`
          : "rgba(56, 189, 248, 0.28)";
        const buoyColor = completed
          ? "#22c55e"
          : isNext
          ? "#facc15"
          : "#38bdf8";

        ctx.save();
        ctx.translate(cp.x, cp.y);
        ctx.rotate(cp.angle);

        // Glowing dashed checkpoint line across the river
        ctx.strokeStyle = lineColor;
        ctx.lineWidth = isNext ? 3 : 2;
        ctx.setLineDash([7, 7]);
        ctx.lineDashOffset = -timeSec * 18;
        ctx.beginPath();
        ctx.moveTo(0, -span);
        ctx.lineTo(0, span);
        ctx.stroke();
        ctx.setLineDash([]);

        // Twin checkpoint marker buoys on both sides of the river channel
        [-span, span].forEach((yPos) => {
          ctx.fillStyle = "#0f172a";
          ctx.beginPath();
          ctx.arc(0, yPos, 6.2, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = buoyColor;
          ctx.beginPath();
          ctx.arc(0, yPos, 4.2, 0, Math.PI * 2);
          ctx.fill();
        });

        // Compact checkpoint label on the inner buoy side
        ctx.save();
        ctx.translate(0, -span - 11);
        ctx.rotate(-cp.angle);
        ctx.fillStyle = completed
          ? "#4ade80"
          : isNext
          ? "#fde047"
          : "#bae6fd";
        ctx.font = "700 9px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(completed ? `${cp.label} ✓` : cp.label, 0, 0);
        ctx.restore();

        ctx.restore();
      }
    }
  }

  global.Track = Track;
})(window);
