(function (global) {
  "use strict";

  const BOAT_PHYSICS = {
    playerAccel: 365,
    aiAccel: 350,
    playerMaxSpeed: 275,
    aiMaxSpeed: 255,
    maxReverseSpeed: 125,
    boostAccelMult: 1.48,
    boostSpeedMult: 1.35,
    throttleRampRate: 8.5,
    steerRampRate: 11,
    turnAccelRate: 14,
    baseTurnRate: 3.4,
    coastingDrag: 1.15,
    throttleDrag: 1.5,
    brakingDrag: 2.55,
    lateralKeelDrag: 5.8,
    turnScrubFactor: 0.35
  };

  const HULL_LOCAL_POLYGON = [
    { x: 21, y: 0 },
    { x: 11, y: 7.5 },
    { x: -1, y: 10 },
    { x: -15.5, y: 9 },
    { x: -19.5, y: 0 },
    { x: -15.5, y: -9 },
    { x: -1, y: -10 },
    { x: 11, y: -7.5 }
  ];

  class Boat {
    constructor(options) {
      this.id = options.id;
      this.name = options.name;
      this.color = options.color;
      this.trimColor = options.trimColor;
      this.number = options.number || (options.isPlayer ? "01" : "");
      this.isPlayer = Boolean(options.isPlayer);
      this.aiSkill = options.aiSkill || 0.92;
      this.aiLaneOffset = options.aiLaneOffset || 0;
      this.speedScale = options.speedScale || 1;
      this.accelScale = options.accelScale || 1;
      this.aiSpeedScale = options.aiSpeedScale || 1;
      this.scoreMultiplier = options.scoreMultiplier || 1;

      this.x = options.x;
      this.y = options.y;
      this.angle = options.angle;
      this.vx = 0;
      this.vy = 0;
      this.radius = 14;
      this.boundingRadius = 21.5;
      this.turnAngularVel = 0;
      this.collisionAngularVel = 0;

      // Smooth control & dynamic hull pose
      this.currentThrottle = 0;
      this.currentSteer = 0;
      this.bankAngle = 0; // -1..1 roll into turns
      this.planing = 0;   // 0..1 bow lift at speed
      this.bobPhase = Math.random() * Math.PI * 2;

      // Boost state
      this.boost = 100;
      this.padBoostTimer = 0;
      this.padScoreCooldown = 0;
      this.isBoosting = false;

      // Race telemetry: score, streak, gates, checkpoints, distance & lives
      this.maxLives = options.maxLives || 3;
      this.lives = this.maxLives;
      this.invulnTimer = 0;
      this.distancePx = 0;
      this.score = 0;
      this.combo = 0;
      this.gatesPassed = 0;
      this.checkpointsCompleted = 0;
      this.checkpointTimes = [];
      this.scoreEvents = [];
      this.audioEvents = [];

      // Active river current telemetry
      this.activeCurrentLabel = null;
      this.activeCurrentType = "stream";

      // Lap & checkpoint progress tracking
      this.lap = 1;
      this.finished = false;
      this.finishTime = null;
      this.lastSampleIdx = options.sampleIdx;
      this.nextCheckpointIdx = 0;
      this.passedGateIdsThisLap = new Set();
      this.hitGateIdsThisLap = new Set();
      this.totalProgress = 0;
      this.raceProgressRatio = 0;
      this.wrongWay = false;

      // Wake trail & spray particles
      this.wakes = [];
      this.sprays = [];
      this.wakeAccum = 0;
      this.sprayAccum = 0;
    }

    update(dt, track, input, totalLaps, raceTime) {
      let targetThrottle = 0;
      let targetSteer = 0;
      let wantBoost = false;

      if (!this.finished) {
        if (this.isPlayer) {
          if (input.up) targetThrottle += 1;
          if (input.down) targetThrottle -= 0.68;
          if (input.left) targetSteer -= 1;
          if (input.right) targetSteer += 1;
          wantBoost = input.boost;
        } else {
          const aiCtrl = this._computeAIControl(track);
          targetThrottle = aiCtrl.throttle;
          targetSteer = aiCtrl.steer;
          wantBoost = aiCtrl.boost;
        }
      }

      // Smooth input ramping for progressive acceleration, braking & steering
      const throttleEase = 1 - Math.exp(-BOAT_PHYSICS.throttleRampRate * dt);
      const steerEase = 1 - Math.exp(-BOAT_PHYSICS.steerRampRate * dt);
      this.currentThrottle += (targetThrottle - this.currentThrottle) * throttleEase;
      this.currentSteer += (targetSteer - this.currentSteer) * steerEase;

      // Boost energy, pad cooldown & invulnerability grace timer
      if (this.padBoostTimer > 0) {
        this.padBoostTimer = Math.max(0, this.padBoostTimer - dt);
      }
      if (this.padScoreCooldown > 0) {
        this.padScoreCooldown = Math.max(0, this.padScoreCooldown - dt);
      }
      if (this.invulnTimer > 0) {
        this.invulnTimer = Math.max(0, this.invulnTimer - dt);
      }

      if (wantBoost && this.currentThrottle > 0.15 && this.boost > 2) {
        this.isBoosting = true;
        this.boost = Math.max(0, this.boost - 38 * dt);
      } else {
        this.isBoosting = false;
        this.boost = Math.min(100, this.boost + 11 * dt);
      }

      const activeBoost = this.isBoosting || this.padBoostTimer > 0;
      const baseAccel = this.isPlayer
        ? BOAT_PHYSICS.playerAccel * this.accelScale
        : BOAT_PHYSICS.aiAccel * this.aiSkill * this.aiSpeedScale;
      const maxAccel =
        baseAccel * (activeBoost ? BOAT_PHYSICS.boostAccelMult : 1);

      const fx = Math.cos(this.angle);
      const fy = Math.sin(this.angle);

      // Query animated water current vector & rotational influence at boat position
      const nearest = track.getNearestSample(this.x, this.y, this.lastSampleIdx);
      const current = track.getCurrentAt(this.x, this.y, raceTime, nearest);
      this.activeCurrentLabel = current.zoneLabel;
      this.activeCurrentType = current.zoneType;

      // Work in water-relative velocity so currents naturally drift and carry the boat
      let relVx = this.vx - current.vx;
      let relVy = this.vy - current.vy;

      // Smooth thrust: stronger braking authority when reversing against forward motion
      const forwardRelPre = relVx * fx + relVy * fy;
      const isBraking = this.currentThrottle < -0.05 && forwardRelPre > 12;
      const effectiveAccel = isBraking ? maxAccel * 1.25 : maxAccel;
      relVx += fx * this.currentThrottle * effectiveAccel * dt;
      relVy += fy * this.currentThrottle * effectiveAccel * dt;

      // Progressive turning physics with rotational inertia & speed-sensitive rudder authority
      const relSpeed = Math.hypot(relVx, relVy);
      const lowSpeedAuthority = Math.min(1, 0.36 + relSpeed / 125);
      const highSpeedStability = relSpeed > 260 ? 0.9 : 1;
      const reverseSign = forwardRelPre < -15 ? -1 : 1;
      const targetTurnRate =
        this.currentSteer *
        BOAT_PHYSICS.baseTurnRate *
        lowSpeedAuthority *
        highSpeedStability *
        reverseSign;

      const turnEase = 1 - Math.exp(-BOAT_PHYSICS.turnAccelRate * dt);
      this.turnAngularVel += (targetTurnRate - this.turnAngularVel) * turnEase;

      let angleDiff = current.yawAngle - this.angle;
      while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
      while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
      const currentYawRate = angleDiff * current.yawStrength + current.angularVel;

      this.angle +=
        (this.turnAngularVel + currentYawRate + this.collisionAngularVel) * dt;
      this.collisionAngularVel *= Math.exp(-8.5 * dt);

      // Decompose water-relative velocity into forward & lateral components for hydro-drift
      const nfx = Math.cos(this.angle);
      const nfy = Math.sin(this.angle);
      const rx = -nfy;
      const ry = nfx;

      const vForward = relVx * nfx + relVy * nfy;
      const vLateral = relVx * rx + relVy * ry;

      // Coasting glides smoothly, braking decelerates crisply, shallow banks add slight drag
      const inShallows = Math.abs(nearest.signedOffset) > track.halfWidth - 15;
      const shallowMult = inShallows ? 1.22 : 1;
      const baseForwardDrag = isBraking
        ? BOAT_PHYSICS.brakingDrag
        : Math.abs(targetThrottle) < 0.05
        ? BOAT_PHYSICS.coastingDrag
        : BOAT_PHYSICS.throttleDrag;
      const turnScrub = Math.abs(this.currentSteer) * BOAT_PHYSICS.turnScrubFactor;

      const forwardDrag = Math.exp(-(baseForwardDrag + turnScrub) * shallowMult * dt);
      const lateralDrag = Math.exp(-BOAT_PHYSICS.lateralKeelDrag * dt);

      let dampedForward = vForward * forwardDrag;
      const dampedLateral = vLateral * lateralDrag;

      // Cap forward and reverse speeds independently in water-relative space
      const maxForwardSpeed =
        (this.isPlayer
          ? BOAT_PHYSICS.playerMaxSpeed * this.speedScale
          : BOAT_PHYSICS.aiMaxSpeed * this.aiSkill * this.aiSpeedScale) *
        (activeBoost ? BOAT_PHYSICS.boostSpeedMult : 1);
      if (dampedForward > maxForwardSpeed) {
        dampedForward = maxForwardSpeed;
      } else if (dampedForward < -BOAT_PHYSICS.maxReverseSpeed) {
        dampedForward = -BOAT_PHYSICS.maxReverseSpeed;
      }

      relVx = nfx * dampedForward + rx * dampedLateral;
      relVy = nfy * dampedForward + ry * dampedLateral;

      // Recombine with river current velocity to get world velocity
      this.vx = relVx + current.vx;
      this.vy = relVy + current.vy;
      const newSpeed = Math.hypot(this.vx, this.vy);

      const prevX = this.x;
      const prevY = this.y;

      this.x += this.vx * dt;
      this.y += this.vy * dt;

      // Update dynamic hull roll (bank) & bow planing lift
      const speedRatio = Math.min(1, newSpeed / 230);
      const targetBank = this.currentSteer * speedRatio;
      const targetPlaning = Math.min(1, Math.max(0, vForward / 240));
      this.bankAngle += (targetBank - this.bankAngle) * (1 - Math.exp(-8 * dt));
      this.planing += (targetPlaning - this.planing) * (1 - Math.exp(-6 * dt));

      // Track boundaries, boost pads, gates, buoys, and obstacles
      this._handleTrackInteractions(track, nearest);

      // Accumulate true post-collision distance and distance-based score
      if (!this.finished) {
        const stepDist = Math.hypot(this.x - prevX, this.y - prevY);
        this.distancePx += stepDist;
        const mult = activeBoost || this.activeCurrentType === "rapid" ? 1.5 : 1;
        this.score += stepDist * 0.14 * mult;
      }

      // Lap & progress update
      this._updateLapProgress(track, totalLaps, raceTime);

      // Wake trail & bow/turn spray particles
      this._updateWakes(dt, newSpeed, vLateral, activeBoost);
    }

    _computeAIControl(track) {
      const total = track.samples.length;
      const lookAhead = 9;
      const targetIdx = (this.lastSampleIdx + lookAhead) % total;
      const target = track.samples[targetIdx];

      // Steer around upcoming moving gates or floating obstacles
      let laneOffset = this.aiLaneOffset;
      let nearestAhead = Infinity;

      for (let i = 0; i < track.movingGates.length; i++) {
        const g = track.movingGates[i];
        const aheadDist = (g.sampleIdx - this.lastSampleIdx + total) % total;
        if (aheadDist > 0 && aheadDist <= 14 && aheadDist < nearestAhead) {
          const gs = track.samples[g.sampleIdx];
          const gateLat = (g.x - gs.x) * gs.nx + (g.y - gs.y) * gs.ny;
          laneOffset = gateLat >= 0 ? -36 : 36;
          nearestAhead = aheadDist;
        }
      }

      for (let i = 0; i < track.obstacles.length; i++) {
        const ob = track.obstacles[i];
        const aheadDist = (ob.sampleIdx - this.lastSampleIdx + total) % total;
        if (aheadDist > 0 && aheadDist <= 12 && aheadDist < nearestAhead) {
          laneOffset = ob.offset >= 0 ? -28 : 28;
          nearestAhead = aheadDist;
        }
      }

      const tx = target.x + target.nx * laneOffset;
      const ty = target.y + target.ny * laneOffset;

      const desiredAngle = Math.atan2(ty - this.y, tx - this.x);
      let diff = desiredAngle - this.angle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;

      const steer = Math.max(-1, Math.min(1, diff * 2.4));
      const sharpTurn = Math.abs(diff) > 0.65;
      const throttle = sharpTurn ? 0.68 : 1;
      const boost = !sharpTurn && this.boost > 65 && Math.abs(diff) < 0.18;

      return { throttle, steer, boost };
    }

    getHullPolygon() {
      return global.Collision.transformPolygon(
        HULL_LOCAL_POLYGON,
        this.x,
        this.y,
        this.angle
      );
    }

    _spawnImpactSplash(cx, cy, nx, ny, impactSpeed) {
      if (this.sprays.length > 120) return;
      const count = Math.min(6, 2 + Math.floor(impactSpeed / 55));
      for (let i = 0; i < count; i++) {
        const spread = (Math.random() - 0.5) * 1.4;
        const speed = 28 + Math.random() * Math.min(70, impactSpeed * 0.45);
        const dirX = nx * Math.cos(spread) - ny * Math.sin(spread);
        const dirY = nx * Math.sin(spread) + ny * Math.cos(spread);
        this.sprays.push({
          x: cx + (Math.random() - 0.5) * 4,
          y: cy + (Math.random() - 0.5) * 4,
          vx: dirX * speed,
          vy: dirY * speed,
          r: 1.4 + Math.random() * 1.5,
          life: 0.22 + Math.random() * 0.16,
          maxLife: 0.38
        });
      }
    }

    _applySpriteHit(mtv, ovx, ovy, restitution, damp) {
      this.x += mtv.nx * mtv.depth;
      this.y += mtv.ny * mtv.depth;

      const rvx = this.vx - ovx;
      const rvy = this.vy - ovy;
      const vn = rvx * mtv.nx + rvy * mtv.ny;
      if (vn < 0) {
        this.vx -= mtv.nx * vn * restitution;
        this.vy -= mtv.ny * vn * restitution;
        this.vx *= damp;
        this.vy *= damp;

        const armX = mtv.contactX - this.x;
        const armY = mtv.contactY - this.y;
        const torque = (armX * mtv.ny - armY * mtv.nx) * (-vn * 0.0024);
        this.collisionAngularVel = Math.max(
          -2.2,
          Math.min(2.2, this.collisionAngularVel + torque)
        );

        if (-vn > 38) {
          this._spawnImpactSplash(mtv.contactX, mtv.contactY, mtv.nx, mtv.ny, -vn);
        }
        return -vn;
      }
      return 0;
    }

    _damageFromHazard(impactSpeed) {
      if (
        !this.isPlayer ||
        this.finished ||
        this.invulnTimer > 0 ||
        impactSpeed <= 32
      ) {
        return;
      }
      this.lives = Math.max(0, this.lives - 1);
      this.invulnTimer = 1.6;
      this.combo = 0;
      this.score = Math.max(0, this.score - 50);
      this.scoreEvents.push({
        x: this.x,
        y: this.y - 22,
        text: "-50 HIT",
        color: "#f87171"
      });
    }

    _handleTrackInteractions(track, centerNearest) {
      const Col = global.Collision;

      // 1. Sprite-hull vs riverbank boundary collision (broad-phase + 8 hull vertices)
      let hull = this.getHullPolygon();
      const nearBank =
        !centerNearest ||
        Math.abs(centerNearest.signedOffset) + this.boundingRadius >=
          track.halfWidth - 2;

      if (nearBank) {
        let deepestBank = null;
        let maxBankPen = 0;

        for (let i = 0; i < hull.length; i++) {
          const v = hull[i];
          const n = track.getNearestSample(v.x, v.y, this.lastSampleIdx);
          const pen = Math.abs(n.signedOffset) - track.halfWidth;
          if (pen > maxBankPen) {
            maxBankPen = pen;
            const sign = Math.sign(n.signedOffset) || 1;
            deepestBank = {
              nx: -n.sample.nx * sign,
              ny: -n.sample.ny * sign,
              depth: pen,
              contactX: v.x,
              contactY: v.y
            };
          }
        }

        if (deepestBank) {
          const impact = this._applySpriteHit(deepestBank, 0, 0, 1.25, 0.9);
          if (this.isPlayer && impact > 22) {
            this.audioEvents.push({ type: "collision", kind: "bank", speed: impact });
          }
          hull = this.getHullPolygon();
        }
      }

      // 2. Boost pads (checked against hull center/bow)
      for (let i = 0; i < track.boostPads.length; i++) {
        const pad = track.boostPads[i];
        if (Col.polygonVsCircle(hull, pad.x, pad.y, pad.radius)) {
          this.padBoostTimer = 1.05;
          this.boost = Math.min(100, this.boost + 25);
          if (this.padScoreCooldown <= 0 && !this.finished) {
            this.score += 50;
            this.padScoreCooldown = 1.25;
            if (this.isPlayer) {
              this.audioEvents.push({ type: "boostPad" });
              this.scoreEvents.push({
                x: this.x,
                y: this.y - 22,
                text: "+50 BOOST",
                color: "#67e8f9"
              });
            }
          }
        }
      }

      // 3. Buoy sprite collisions (hull polygon vs circular buoy)
      for (let i = 0; i < track.buoys.length; i++) {
        const b = track.buoys[i];
        const maxDist = this.boundingRadius + b.radius;
        const dx = this.x - b.x;
        const dy = this.y - b.y;
        if (dx * dx + dy * dy > maxDist * maxDist) continue;

        const mtv = Col.polygonVsCircle(hull, b.x, b.y, b.radius);
        if (mtv) {
          const impact = this._applySpriteHit(mtv, 0, 0, 1.45, 0.84);
          if (this.isPlayer && impact > 20) {
            this.audioEvents.push({ type: "collision", kind: "buoy", speed: impact });
          }
          hull = this.getHullPolygon();
        }
      }

      // 4. Moving gate sprite collisions (hull polygon vs gate boom OBB)
      for (let i = 0; i < track.movingGates.length; i++) {
        const g = track.movingGates[i];
        const maxDist = this.boundingRadius + g.boundingRadius;
        const dx = this.x - g.x;
        const dy = this.y - g.y;
        if (dx * dx + dy * dy > maxDist * maxDist || !g.hitbox) continue;

        const mtv = Col.polygonVsPolygon(hull, g.hitbox);
        if (mtv) {
          this.hitGateIdsThisLap.add(g.id);
          const impact = this._applySpriteHit(mtv, g.vx, g.vy, 1.45, 0.85);
          if (this.isPlayer && impact > 20) {
            this.audioEvents.push({ type: "collision", kind: "gate", speed: impact });
          }
          this._damageFromHazard(impact);
          hull = this.getHullPolygon();
        }
      }

      // 5. Floating obstacle sprite collisions (logs, jagged rocks, barriers)
      for (let i = 0; i < track.obstacles.length; i++) {
        const ob = track.obstacles[i];
        const maxDist = this.boundingRadius + ob.boundingRadius;
        const dx = this.x - ob.x;
        const dy = this.y - ob.y;
        if (dx * dx + dy * dy > maxDist * maxDist) continue;

        const targetPoly = ob.kind === "rock" ? ob.worldPoly : ob.hitbox;
        if (!targetPoly) continue;

        const mtv = Col.polygonVsPolygon(hull, targetPoly);
        if (mtv) {
          const impact = this._applySpriteHit(
            mtv,
            0,
            0,
            ob.kind === "rock" ? 1.5 : 1.4,
            ob.kind === "rock" ? 0.8 : 0.84
          );
          if (this.isPlayer && impact > 20) {
            this.audioEvents.push({ type: "collision", kind: ob.kind, speed: impact });
          }
          this._damageFromHazard(impact);
          hull = this.getHullPolygon();
        }
      }
    }

    _updateLapProgress(track, totalLaps, raceTime) {
      const total = track.samples.length;
      const nearest = track.getNearestSample(this.x, this.y, this.lastSampleIdx);
      const currIdx = nearest.sample.idx;
      const finishIdx = track.finishIndex;

      // Relative index from finish line [0 .. total-1]
      const rel = (currIdx - finishIdx + total) % total;
      const prevRel = (this.lastSampleIdx - finishIdx + total) % total;
      const forwardStep = rel > prevRel && rel - prevRel < total * 0.5;
      const preStartGrid =
        this.lap === 1 && this.nextCheckpointIdx === 0 && rel > total * 0.75;

      // 1. Moving gate pass rewards (clean pass without hitting that gate)
      if (this.isPlayer && !this.finished && forwardStep && !preStartGrid) {
        for (let i = 0; i < track.movingGates.length; i++) {
          const g = track.movingGates[i];
          const gRel = (g.sampleIdx - finishIdx + total) % total;
          if (
            prevRel < gRel &&
            rel >= gRel &&
            !this.passedGateIdsThisLap.has(g.id)
          ) {
            this.passedGateIdsThisLap.add(g.id);
            if (!this.hitGateIdsThisLap.has(g.id)) {
              this.gatesPassed += 1;
              this.combo = Math.min(5, this.combo + 1);
              const pts = Math.round(
                (100 + (this.combo - 1) * 25) * this.scoreMultiplier
              );
              this.score += pts;
              this.audioEvents.push({ type: "gatePass", combo: this.combo });
              this.scoreEvents.push({
                x: this.x,
                y: this.y - 24,
                text:
                  this.combo > 1
                    ? `+${pts} GATE x${this.combo}`
                    : `+${pts} GATE`,
                color: "#38bdf8"
              });
            }
          }
        }
      }

      // 2. Sequential checkpoint completion rewards
      if (!this.finished && forwardStep && !preStartGrid) {
        if (this.nextCheckpointIdx < track.checkpoints.length) {
          const cp = track.checkpoints[this.nextCheckpointIdx];
          if (prevRel < cp.relOffset && rel >= cp.relOffset) {
            this.nextCheckpointIdx += 1;
            if (this.isPlayer) {
              this.checkpointsCompleted += 1;
              this.checkpointTimes.push(raceTime);
              this.combo = Math.min(5, this.combo + 1);
              const pts = Math.round(
                (150 + (this.combo - 1) * 25) * this.scoreMultiplier
              );
              this.score += pts;
              this.audioEvents.push({ type: "checkpoint" });
              this.scoreEvents.push({
                x: this.x,
                y: this.y - 26,
                text: `+${pts} CP ${cp.index + 1}/${track.checkpoints.length}`,
                color: "#fde047"
              });
            }
          }
        }
      }

      // 3. Finish line crossing after all checkpoints completed
      if (
        prevRel > total * 0.75 &&
        rel < total * 0.25 &&
        this.nextCheckpointIdx >= track.checkpoints.length
      ) {
        if (this.lap >= totalLaps) {
          if (!this.finished) {
            this.finished = true;
            this.finishTime = raceTime;
            const finishPts = Math.round(300 * this.scoreMultiplier);
            this.score += finishPts;
            if (this.isPlayer) {
              this.scoreEvents.push({
                x: this.x,
                y: this.y - 28,
                text: `+${finishPts} FINISH!`,
                color: "#4ade80"
              });
            }
          }
        } else {
          this.lap += 1;
          this.nextCheckpointIdx = 0;
          this.passedGateIdsThisLap.clear();
          this.hitGateIdsThisLap.clear();
          const lapPts = Math.round(250 * this.scoreMultiplier);
          this.score += lapPts;
          if (this.isPlayer) {
            this.audioEvents.push({ type: "lap" });
            this.scoreEvents.push({
              x: this.x,
              y: this.y - 28,
              text: `+${lapPts} LAP!`,
              color: "#4ade80"
            });
          }
        }
      }

      this.lastSampleIdx = currIdx;

      // Wrong-way check against river circuit tangent
      const alongTrackVel =
        this.vx * nearest.sample.tx + this.vy * nearest.sample.ty;
      this.wrongWay =
        !this.finished &&
        Math.hypot(this.vx, this.vy) > 55 &&
        alongTrackVel < -35;

      // Compute continuous progress score & 0..1 completion ratio
      if (this.finished) {
        this.totalProgress = totalLaps * total + 10000 - (this.finishTime || 0);
        this.raceProgressRatio = 1;
      } else {
        // Handle pre-start grid behind finish line on lap 1
        let effectiveRel = rel;
        if (this.lap === 1 && this.nextCheckpointIdx === 0 && rel > total * 0.75) {
          effectiveRel = rel - total;
        }
        this.totalProgress = (this.lap - 1) * total + effectiveRel;
        this.raceProgressRatio = Math.max(
          0,
          Math.min(1, this.totalProgress / (totalLaps * total))
        );
      }
    }

    _updateWakes(dt, speed, vLateral, activeBoost) {
      // Update expanding stern & V-wake ripples
      for (let i = this.wakes.length - 1; i >= 0; i--) {
        const w = this.wakes[i];
        w.life -= dt;
        w.r += w.expand * dt;
        w.x += w.vx * dt;
        w.y += w.vy * dt;
        if (w.life <= 0) {
          this.wakes.splice(i, 1);
        }
      }

      // Update side water spray droplets
      for (let i = this.sprays.length - 1; i >= 0; i--) {
        const s = this.sprays[i];
        s.life -= dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.vx *= Math.exp(-3.5 * dt);
        s.vy *= Math.exp(-3.5 * dt);
        if (s.life <= 0) {
          this.sprays.splice(i, 1);
        }
      }

      const cos = Math.cos(this.angle);
      const sin = Math.sin(this.angle);
      const rx = -sin;
      const ry = cos;

      if (speed > 24) {
        const rate = activeBoost ? 52 : 30;
        this.wakeAccum += dt * rate;
        while (this.wakeAccum >= 1) {
          this.wakeAccum -= 1;

          // Center propeller churn directly behind outboard motor
          const sternX = this.x - cos * 17;
          const sternY = this.y - sin * 17;
          this.wakes.push({
            x: sternX + (Math.random() - 0.5) * 2.5,
            y: sternY + (Math.random() - 0.5) * 2.5,
            vx: -cos * 16,
            vy: -sin * 16,
            r: activeBoost ? 4.5 : 3,
            expand: activeBoost ? 18 : 13,
            life: activeBoost ? 0.55 : 0.44,
            maxLife: activeBoost ? 0.55 : 0.44,
            boost: activeBoost
          });

          // V-shaped hull wake ripples fanning from port & starboard quarters
          const waveSpeed = 24 + speed * 0.08;
          [-1, 1].forEach((side) => {
            const qx = this.x - cos * 4 + rx * side * 7;
            const qy = this.y - sin * 4 + ry * side * 7;
            this.wakes.push({
              x: qx,
              y: qy,
              vx: rx * side * waveSpeed - cos * 10,
              vy: ry * side * waveSpeed - sin * 10,
              r: 2.2,
              expand: 14,
              life: 0.48,
              maxLife: 0.48,
              boost: false
            });
          });
        }
      }

      // Carving turn spray droplets when banking or boosting
      const turnIntensity = Math.abs(vLateral) + Math.abs(this.bankAngle) * 45;
      if (speed > 75 && (turnIntensity > 35 || activeBoost)) {
        this.sprayAccum += dt * (activeBoost ? 40 : 28);
        while (this.sprayAccum >= 1) {
          this.sprayAccum -= 1;
          const side =
            Math.abs(this.bankAngle) > 0.12
              ? -Math.sign(this.bankAngle)
              : Math.random() > 0.5
              ? 1
              : -1;
          const originX = this.x + cos * 3 + rx * side * 8;
          const originY = this.y + sin * 3 + ry * side * 8;
          const sprayOut = 32 + Math.random() * 28;
          this.sprays.push({
            x: originX,
            y: originY,
            vx: rx * side * sprayOut - cos * (15 + Math.random() * 20),
            vy: ry * side * sprayOut - sin * (15 + Math.random() * 20),
            r: 1.2 + Math.random() * 1.4,
            life: 0.25 + Math.random() * 0.16,
            maxLife: 0.41
          });
        }
      }
    }

    getSpeedKnots() {
      return Math.round(Math.hypot(this.vx, this.vy) * 0.22);
    }

    getDistanceMeters() {
      return Math.round(this.distancePx * 0.12);
    }

    getScore() {
      return Math.floor(this.score);
    }

    getRaceProgressPercent() {
      return Math.round(this.raceProgressRatio * 100);
    }

    drawWake(ctx) {
      // Soft V-wake & prop foam ripples
      for (let i = 0; i < this.wakes.length; i++) {
        const w = this.wakes[i];
        const alpha = Math.max(0, w.life / w.maxLife) * (w.boost ? 0.5 : 0.34);
        ctx.fillStyle = w.boost
          ? `rgba(103, 232, 249, ${alpha})`
          : `rgba(224, 242, 254, ${alpha})`;
        ctx.beginPath();
        ctx.arc(w.x, w.y, w.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Crisp spray droplets
      for (let i = 0; i < this.sprays.length; i++) {
        const s = this.sprays[i];
        const alpha = Math.max(0, s.life / s.maxLife) * 0.78;
        ctx.fillStyle = `rgba(240, 249, 255, ${alpha})`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    draw(ctx, timeSec = 0) {
      const bobAmt = (1 - this.planing * 0.75) * Math.sin(timeSec * 3.4 + this.bobPhase);
      const bobY = bobAmt * 0.9;
      const rollShift = this.bankAngle * 2.2;
      const rollScaleY = 1 - Math.abs(this.bankAngle) * 0.08;
      const planingScaleX = 1 + this.planing * 0.05;
      const activeBoost = this.isBoosting || this.padBoostTimer > 0;
      const speed = Math.hypot(this.vx, this.vy);

      ctx.save();
      if (this.invulnTimer > 0 && Math.sin(timeSec * 24) > 0) {
        ctx.globalAlpha = 0.45;
      }
      ctx.translate(this.x, this.y + bobY);
      ctx.rotate(this.angle);
      ctx.scale(planingScaleX, rollScaleY);

      // 1. Water contact shadow (shifts slightly with planing & bank)
      ctx.fillStyle = "rgba(3, 18, 28, 0.32)";
      ctx.beginPath();
      ctx.moveTo(22, 2 + this.planing * 1.5);
      ctx.quadraticCurveTo(6, 13.5, -15, 11.5);
      ctx.lineTo(-17, -7.5);
      ctx.quadraticCurveTo(6, -9.5, 22, 2 + this.planing * 1.5);
      ctx.closePath();
      ctx.fill();

      // 2. Active bow cut-water foam V-crest when moving
      if (speed > 40) {
        const crestAlpha = Math.min(0.65, speed / 240);
        ctx.strokeStyle = `rgba(240, 249, 255, ${crestAlpha})`;
        ctx.lineWidth = 1.7;
        ctx.beginPath();
        ctx.moveTo(21, 0);
        ctx.quadraticCurveTo(10, 9.5, -4, 12.5);
        ctx.moveTo(21, 0);
        ctx.quadraticCurveTo(10, -9.5, -4, -12.5);
        ctx.stroke();
      }

      // 3. Outer sculpted V-hull & gunwale rim
      ctx.fillStyle = this.color;
      ctx.strokeStyle = "#0f172a";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(21, 0);
      ctx.bezierCurveTo(13, 8.5, 1, 10.5, -15, 9.2);
      ctx.lineTo(-16.5, 6.5);
      ctx.lineTo(-16.5, -6.5);
      ctx.lineTo(-15, -9.2);
      ctx.bezierCurveTo(1, -10.5, 13, -8.5, 21, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Subtle hull bevel shading (simulates 3D hull roll)
      ctx.fillStyle =
        this.bankAngle >= 0
          ? "rgba(0, 0, 0, 0.16)"
          : "rgba(255, 255, 255, 0.16)";
      ctx.beginPath();
      ctx.moveTo(20, 0);
      ctx.bezierCurveTo(12, 8, 0, 9.8, -14.5, 8.6);
      ctx.lineTo(-14.5, 0);
      ctx.closePath();
      ctx.fill();

      // 4. Inner raised foredeck & racing livery
      ctx.save();
      ctx.translate(0, rollShift * 0.45);

      // Sleek foredeck surface
      ctx.fillStyle = this.isPlayer ? "#f8fafc" : this.trimColor;
      ctx.beginPath();
      ctx.moveTo(16.5, 0);
      ctx.bezierCurveTo(9, 6.2, -1, 7.2, -13, 6.5);
      ctx.lineTo(-13, -6.5);
      ctx.bezierCurveTo(-1, -7.2, 9, -6.2, 16.5, 0);
      ctx.closePath();
      ctx.fill();

      // Twin racing stripe down the bow
      if (this.isPlayer) {
        ctx.fillStyle = "#dc2626";
        ctx.beginPath();
        ctx.moveTo(16, 0);
        ctx.lineTo(4, 2.4);
        ctx.lineTo(-12, 2.2);
        ctx.lineTo(-12, -2.2);
        ctx.lineTo(4, -2.4);
        ctx.closePath();
        ctx.fill();

        // Crisp center pinstripe
        ctx.fillStyle = "#fde047";
        ctx.fillRect(-12, -0.55, 24, 1.1);
      } else {
        ctx.fillStyle = this.color;
        ctx.fillRect(-11, -1.5, 21, 3);
      }

      // Port (red) & Starboard (green) bow navigation lights
      if (this.isPlayer) {
        ctx.fillStyle = "#ef4444";
        ctx.beginPath();
        ctx.arc(11.5, -4.4, 1.1, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#22c55e";
        ctx.beginPath();
        ctx.arc(11.5, 4.4, 1.1, 0, Math.PI * 2);
        ctx.fill();
      }

      // 5. Recessed open cockpit bay
      ctx.fillStyle = "#1e293b";
      ctx.beginPath();
      ctx.moveTo(2.5, 0);
      ctx.quadraticCurveTo(-1, 5.2, -10.5, 4.6);
      ctx.lineTo(-11.5, -4.6);
      ctx.quadraticCurveTo(-1, -5.2, 2.5, 0);
      ctx.closePath();
      ctx.fill();

      // Wrap-around tinted windshield with cached specular gradient
      if (!Boat._sharedGlassGrad) {
        const gg = ctx.createLinearGradient(5, -5, -1, 5);
        gg.addColorStop(0, "#38bdf8");
        gg.addColorStop(0.5, "#0f172a");
        gg.addColorStop(1, "#1e3a5f");
        Boat._sharedGlassGrad = gg;
      }
      ctx.fillStyle = Boat._sharedGlassGrad;
      ctx.beginPath();
      ctx.moveTo(6.5, 0);
      ctx.quadraticCurveTo(3, 5.6, -2.2, 5.4);
      ctx.lineTo(-0.5, 3.3);
      ctx.quadraticCurveTo(2.5, 0, -0.5, -3.3);
      ctx.lineTo(-2.2, -5.4);
      ctx.quadraticCurveTo(3, -5.6, 6.5, 0);
      ctx.closePath();
      ctx.fill();

      // Glass reflection streak
      ctx.strokeStyle = "rgba(224, 242, 254, 0.7)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(4.8, -1.2);
      ctx.lineTo(1.5, -3.5);
      ctx.stroke();

      // Cockpit seat & helmeted pilot leaning slightly with turns
      const pilotLean = rollShift * 0.45;
      ctx.fillStyle = "#334155";
      ctx.fillRect(-9.2, -3.1 + pilotLean, 4.2, 6.2);

      // Pilot shoulders
      ctx.fillStyle = this.isPlayer ? "#e2e8f0" : this.trimColor;
      ctx.beginPath();
      ctx.ellipse(-6.2, pilotLean, 2.3, 3.6, 0, 0, Math.PI * 2);
      ctx.fill();

      // Pilot racing helmet & visor
      ctx.fillStyle = this.isPlayer ? "#facc15" : "#f8fafc";
      ctx.strokeStyle = "#0f172a";
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.arc(-5.3, pilotLean, 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Helmet dark visor facing forward
      ctx.fillStyle = "#0f172a";
      ctx.beginPath();
      ctx.arc(-4.5, pilotLean, 1.5, -0.8, 0.8);
      ctx.fill();

      ctx.restore();

      // 6. Pivoting Stern Outboard Motor & Prop Wash
      ctx.save();
      ctx.translate(-16.5, 0);
      ctx.rotate(-this.currentSteer * 0.42);

      // Dynamic water churn / boost hydro-jet behind propeller
      if (this.currentThrottle > 0.1 || activeBoost) {
        const jetLen = activeBoost
          ? 14 + Math.random() * 6
          : 5 + Math.max(0, this.currentThrottle) * 5 + Math.random() * 2.5;
        const jetGrad = ctx.createLinearGradient(0, 0, -jetLen, 0);
        jetGrad.addColorStop(
          0,
          activeBoost ? "rgba(103, 232, 249, 0.95)" : "rgba(240, 249, 255, 0.85)"
        );
        jetGrad.addColorStop(1, "rgba(56, 189, 248, 0)");
        ctx.fillStyle = jetGrad;
        ctx.beginPath();
        ctx.moveTo(-2, -3);
        ctx.lineTo(-jetLen - 3, 0);
        ctx.lineTo(-2, 3);
        ctx.closePath();
        ctx.fill();
      }

      // Outboard motor bracket & cowling
      ctx.fillStyle = "#1e293b";
      ctx.strokeStyle = "#0f172a";
      ctx.lineWidth = 1;
      ctx.fillRect(-4.5, -3.1, 5.5, 6.2);
      ctx.strokeRect(-4.5, -3.1, 5.5, 6.2);

      // Motor cowling racing accent stripe
      ctx.fillStyle = this.color;
      ctx.fillRect(-3.8, -1.3, 3.6, 2.6);
      ctx.restore();

      ctx.restore();

      // 7. Crisp floating player indicator chevron
      if (this.isPlayer) {
        const pulse = Math.sin(timeSec * 4.5) * 1.6;
        ctx.save();
        ctx.translate(this.x, this.y - 24 + pulse);
        ctx.fillStyle = "rgba(15, 23, 42, 0.65)";
        ctx.beginPath();
        ctx.moveTo(0, 7.5);
        ctx.lineTo(-6, -2.5);
        ctx.lineTo(6, -2.5);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = "#fde047";
        ctx.beginPath();
        ctx.moveTo(0, 6);
        ctx.lineTo(-4.5, -1.5);
        ctx.lineTo(4.5, -1.5);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }
  }

  Boat.resolvePairCollisions = function (boats) {
    const Col = global.Collision;
    for (let i = 0; i < boats.length; i++) {
      for (let j = i + 1; j < boats.length; j++) {
        const a = boats[i];
        const b = boats[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const maxDist = a.boundingRadius + b.boundingRadius;
        if (dx * dx + dy * dy > maxDist * maxDist) continue;

        const hullA = a.getHullPolygon();
        const hullB = b.getHullPolygon();
        const mtv = Col.polygonVsPolygon(hullA, hullB);
        if (!mtv) continue;

        const halfDepth = mtv.depth * 0.5;
        a.x += mtv.nx * halfDepth;
        a.y += mtv.ny * halfDepth;
        b.x -= mtv.nx * halfDepth;
        b.y -= mtv.ny * halfDepth;

        const rvx = a.vx - b.vx;
        const rvy = a.vy - b.vy;
        const relNormal = rvx * mtv.nx + rvy * mtv.ny;
        if (relNormal < 0) {
          const impulse = -relNormal * 0.8;
          a.vx += mtv.nx * impulse;
          a.vy += mtv.ny * impulse;
          b.vx -= mtv.nx * impulse;
          b.vy -= mtv.ny * impulse;

          if (-relNormal > 38) {
            a._spawnImpactSplash(
              mtv.contactX,
              mtv.contactY,
              mtv.nx,
              mtv.ny,
              -relNormal
            );
          }
          if (-relNormal > 24) {
            const playerBoat = a.isPlayer ? a : b.isPlayer ? b : null;
            if (playerBoat) {
              playerBoat.audioEvents.push({
                type: "collision",
                kind: "boat",
                speed: -relNormal
              });
            }
          }
        }
      }
    }
  };

  global.Boat = Boat;
})(window);
