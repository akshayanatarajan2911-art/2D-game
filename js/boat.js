(function (global) {
  "use strict";

  class Boat {
    constructor(options) {
      this.id = options.id;
      this.name = options.name;
      this.color = options.color;
      this.trimColor = options.trimColor;
      this.isPlayer = Boolean(options.isPlayer);
      this.aiSkill = options.aiSkill || 0.92;
      this.aiLaneOffset = options.aiLaneOffset || 0;

      this.x = options.x;
      this.y = options.y;
      this.angle = options.angle;
      this.vx = 0;
      this.vy = 0;
      this.radius = 14;

      // Boost state
      this.boost = 100;
      this.padBoostTimer = 0;
      this.isBoosting = false;

      // Lap & progress tracking
      this.lap = 1;
      this.finished = false;
      this.finishTime = null;
      this.lastSampleIdx = options.sampleIdx;
      this.maxSectorReached = 0; // 0..3 quarter-track checkpoints
      this.totalProgress = 0;

      // Wake trail particles
      this.wakes = [];
      this.wakeAccum = 0;
    }

    update(dt, track, input, totalLaps, raceTime) {
      let throttle = 0;
      let steer = 0;
      let wantBoost = false;

      if (!this.finished) {
        if (this.isPlayer) {
          if (input.up) throttle += 1;
          if (input.down) throttle -= 0.55;
          if (input.left) steer -= 1;
          if (input.right) steer += 1;
          wantBoost = input.boost;
        } else {
          const aiCtrl = this._computeAIControl(track);
          throttle = aiCtrl.throttle;
          steer = aiCtrl.steer;
          wantBoost = aiCtrl.boost;
        }
      }

      // Boost energy & pad boost
      if (this.padBoostTimer > 0) {
        this.padBoostTimer = Math.max(0, this.padBoostTimer - dt);
      }

      if (wantBoost && throttle > 0 && this.boost > 2) {
        this.isBoosting = true;
        this.boost = Math.max(0, this.boost - 38 * dt);
      } else {
        this.isBoosting = false;
        this.boost = Math.min(100, this.boost + 11 * dt);
      }

      const activeBoost = this.isBoosting || this.padBoostTimer > 0;
      const maxAccel = (this.isPlayer ? 360 : 350 * this.aiSkill) * (activeBoost ? 1.48 : 1);

      const fx = Math.cos(this.angle);
      const fy = Math.sin(this.angle);

      // Apply forward/reverse thrust
      this.vx += fx * throttle * maxAccel * dt;
      this.vy += fy * throttle * maxAccel * dt;

      // Water steering (stronger when moving, slight drift)
      const speed = Math.hypot(this.vx, this.vy);
      const forwardSpeed = this.vx * fx + this.vy * fy;
      const turnAuthority = Math.min(1, 0.28 + speed / 150);
      const reverseSign = forwardSpeed < -15 ? -1 : 1;
      const turnRate = (this.isPlayer ? 3.25 : 3.4) * turnAuthority * reverseSign;
      this.angle += steer * turnRate * dt;

      // Decompose velocity into forward & lateral components for realistic boat drift
      const nfx = Math.cos(this.angle);
      const nfy = Math.sin(this.angle);
      const rx = -nfy;
      const ry = nfx;

      const vForward = this.vx * nfx + this.vy * nfy;
      const vLateral = this.vx * rx + this.vy * ry;

      const forwardDrag = Math.exp(-1.55 * dt);
      const lateralDrag = Math.exp(-5.4 * dt);

      const dampedForward = vForward * forwardDrag;
      const dampedLateral = vLateral * lateralDrag;

      this.vx = nfx * dampedForward + rx * dampedLateral;
      this.vy = nfy * dampedForward + ry * dampedLateral;

      // Cap top speed
      const maxSpeed = (this.isPlayer ? 270 : 255 * this.aiSkill) * (activeBoost ? 1.35 : 1);
      const newSpeed = Math.hypot(this.vx, this.vy);
      if (newSpeed > maxSpeed) {
        const scale = maxSpeed / newSpeed;
        this.vx *= scale;
        this.vy *= scale;
      }

      this.x += this.vx * dt;
      this.y += this.vy * dt;

      // Track boundaries, boost pads, and buoys
      this._handleTrackInteractions(track);

      // Lap & progress update
      this._updateLapProgress(track, totalLaps, raceTime);

      // Wake trail particles
      this._updateWakes(dt, newSpeed, activeBoost);
    }

    _computeAIControl(track) {
      const total = track.samples.length;
      const lookAhead = 9;
      const targetIdx = (this.lastSampleIdx + lookAhead) % total;
      const target = track.samples[targetIdx];

      const tx = target.x + target.nx * this.aiLaneOffset;
      const ty = target.y + target.ny * this.aiLaneOffset;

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

    _handleTrackInteractions(track) {
      // Sandbank containment using nearest centerline sample
      const nearest = track.getNearestSample(this.x, this.y);
      const maxOffset = track.halfWidth - this.radius;

      if (Math.abs(nearest.signedOffset) > maxOffset) {
        const sign = Math.sign(nearest.signedOffset);
        const clampedOffset = sign * maxOffset;
        this.x = nearest.sample.x + nearest.sample.nx * clampedOffset;
        this.y = nearest.sample.y + nearest.sample.ny * clampedOffset;

        // Dampen outward velocity and apply mild sandbank friction
        const vn = this.vx * nearest.sample.nx + this.vy * nearest.sample.ny;
        if (vn * sign > 0) {
          this.vx -= nearest.sample.nx * vn * 1.25;
          this.vy -= nearest.sample.ny * vn * 1.25;
        }
        this.vx *= 0.88;
        this.vy *= 0.88;
      }

      // Boost pads
      for (let i = 0; i < track.boostPads.length; i++) {
        const pad = track.boostPads[i];
        const d = Math.hypot(this.x - pad.x, this.y - pad.y);
        if (d < pad.radius + this.radius * 0.6) {
          this.padBoostTimer = 1.05;
          this.boost = Math.min(100, this.boost + 25);
        }
      }

      // Buoy collisions
      for (let i = 0; i < track.buoys.length; i++) {
        const b = track.buoys[i];
        const dx = this.x - b.x;
        const dy = this.y - b.y;
        const dist = Math.hypot(dx, dy);
        const minDist = this.radius + b.radius;
        if (dist < minDist && dist > 0.001) {
          const nx = dx / dist;
          const ny = dy / dist;
          const overlap = minDist - dist;
          this.x += nx * overlap;
          this.y += ny * overlap;

          const vn = this.vx * nx + this.vy * ny;
          if (vn < 0) {
            this.vx -= nx * vn * 1.5;
            this.vy -= ny * vn * 1.5;
            this.vx *= 0.82;
            this.vy *= 0.82;
          }
        }
      }
    }

    _updateLapProgress(track, totalLaps, raceTime) {
      const total = track.samples.length;
      const nearest = track.getNearestSample(this.x, this.y);
      const currIdx = nearest.sample.idx;
      const finishIdx = track.finishIndex;

      // Relative index from finish line [0 .. total-1]
      const rel = (currIdx - finishIdx + total) % total;
      const prevRel = (this.lastSampleIdx - finishIdx + total) % total;
      const quarter = Math.floor((rel / total) * 4);

      if (quarter === this.maxSectorReached + 1) {
        this.maxSectorReached = quarter;
      }

      // Crossed finish line forward after passing through sectors 1, 2, 3
      if (prevRel > total * 0.75 && rel < total * 0.25 && this.maxSectorReached >= 2) {
        if (this.lap >= totalLaps) {
          if (!this.finished) {
            this.finished = true;
            this.finishTime = raceTime;
          }
        } else {
          this.lap += 1;
          this.maxSectorReached = 0;
        }
      }

      this.lastSampleIdx = currIdx;

      // Compute continuous progress score for live race standings
      if (this.finished) {
        this.totalProgress = totalLaps * total + 10000 - (this.finishTime || 0);
      } else {
        // Handle pre-start grid behind finish line on lap 1
        let effectiveRel = rel;
        if (this.lap === 1 && this.maxSectorReached === 0 && rel > total * 0.75) {
          effectiveRel = rel - total;
        }
        this.totalProgress = (this.lap - 1) * total + effectiveRel;
      }
    }

    _updateWakes(dt, speed, activeBoost) {
      for (let i = this.wakes.length - 1; i >= 0; i--) {
        const w = this.wakes[i];
        w.life -= dt;
        w.r += 16 * dt;
        if (w.life <= 0) {
          this.wakes.splice(i, 1);
        }
      }

      if (speed > 25) {
        this.wakeAccum += dt * (activeBoost ? 45 : 26);
        while (this.wakeAccum >= 1) {
          this.wakeAccum -= 1;
          const sternX = this.x - Math.cos(this.angle) * 14;
          const sternY = this.y - Math.sin(this.angle) * 14;
          this.wakes.push({
            x: sternX + (Math.random() - 0.5) * 4,
            y: sternY + (Math.random() - 0.5) * 4,
            r: activeBoost ? 5 : 3.5,
            life: activeBoost ? 0.55 : 0.42,
            maxLife: activeBoost ? 0.55 : 0.42,
            boost: activeBoost
          });
        }
      }
    }

    getSpeedKnots() {
      return Math.round(Math.hypot(this.vx, this.vy) * 0.22);
    }

    drawWake(ctx) {
      for (let i = 0; i < this.wakes.length; i++) {
        const w = this.wakes[i];
        const alpha = Math.max(0, w.life / w.maxLife) * 0.45;
        ctx.fillStyle = w.boost
          ? `rgba(103, 232, 249, ${alpha})`
          : `rgba(224, 242, 254, ${alpha})`;
        ctx.beginPath();
        ctx.arc(w.x, w.y, w.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    draw(ctx) {
      ctx.save();
      ctx.translate(this.x, this.y);
      ctx.rotate(this.angle);

      // Soft drop shadow on water
      ctx.fillStyle = "rgba(0, 0, 0, 0.25)";
      ctx.beginPath();
      ctx.moveTo(20, 2);
      ctx.quadraticCurveTo(4, 13, -15, 11);
      ctx.lineTo(-17, -7);
      ctx.quadraticCurveTo(4, -9, 20, 2);
      ctx.fill();

      // Hull outer shape
      ctx.fillStyle = this.color;
      ctx.strokeStyle = "#0f172a";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(19, 0);
      ctx.quadraticCurveTo(5, 11, -15, 9);
      ctx.lineTo(-17, -9);
      ctx.quadraticCurveTo(5, -11, 19, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Deck racing stripe / trim
      ctx.fillStyle = this.trimColor;
      ctx.beginPath();
      ctx.moveTo(13, 0);
      ctx.quadraticCurveTo(2, 6, -12, 5);
      ctx.lineTo(-12, -5);
      ctx.quadraticCurveTo(2, -6, 13, 0);
      ctx.closePath();
      ctx.fill();

      // Cockpit windshield
      ctx.fillStyle = "#0f172a";
      ctx.beginPath();
      ctx.moveTo(5, 0);
      ctx.lineTo(-3, 5);
      ctx.lineTo(-6, 4);
      ctx.lineTo(-6, -4);
      ctx.lineTo(-3, -5);
      ctx.closePath();
      ctx.fill();

      // Boost flame / jet spray when active
      if (this.isBoosting || this.padBoostTimer > 0) {
        ctx.fillStyle = "#38bdf8";
        ctx.beginPath();
        ctx.moveTo(-17, -4);
        ctx.lineTo(-27 - Math.random() * 5, 0);
        ctx.lineTo(-17, 4);
        ctx.closePath();
        ctx.fill();
      }

      ctx.restore();

      // Player indicator marker above player boat
      if (this.isPlayer) {
        ctx.save();
        ctx.translate(this.x, this.y - 23);
        ctx.fillStyle = "#fde047";
        ctx.beginPath();
        ctx.moveTo(0, 6);
        ctx.lineTo(-5, -2);
        ctx.lineTo(5, -2);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }
  }

  Boat.resolvePairCollisions = function (boats) {
    for (let i = 0; i < boats.length; i++) {
      for (let j = i + 1; j < boats.length; j++) {
        const a = boats[i];
        const b = boats[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        const minDist = a.radius + b.radius;
        if (dist < minDist && dist > 0.001) {
          const nx = dx / dist;
          const ny = dy / dist;
          const overlap = (minDist - dist) * 0.5;
          a.x -= nx * overlap;
          a.y -= ny * overlap;
          b.x += nx * overlap;
          b.y += ny * overlap;

          const rvx = b.vx - a.vx;
          const rvy = b.vy - a.vy;
          const relNormal = rvx * nx + rvy * ny;
          if (relNormal < 0) {
            const impulse = -relNormal * 0.8;
            a.vx -= nx * impulse;
            a.vy -= ny * impulse;
            b.vx += nx * impulse;
            b.vy += ny * impulse;
          }
        }
      }
    }
  };

  global.Boat = Boat;
})(window);
