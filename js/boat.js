(function (global) {
  "use strict";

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

      this.x = options.x;
      this.y = options.y;
      this.angle = options.angle;
      this.vx = 0;
      this.vy = 0;
      this.radius = 14;

      // Smooth control & dynamic hull pose
      this.currentThrottle = 0;
      this.currentSteer = 0;
      this.bankAngle = 0; // -1..1 roll into turns
      this.planing = 0;   // 0..1 bow lift at speed
      this.bobPhase = Math.random() * Math.PI * 2;

      // Boost state
      this.boost = 100;
      this.padBoostTimer = 0;
      this.isBoosting = false;

      // Active river current telemetry
      this.activeCurrentLabel = null;
      this.activeCurrentType = "stream";

      // Lap & progress tracking
      this.lap = 1;
      this.finished = false;
      this.finishTime = null;
      this.lastSampleIdx = options.sampleIdx;
      this.maxSectorReached = 0; // 0..3 quarter-track checkpoints
      this.totalProgress = 0;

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

      // Smooth input ramping for fluid speedboat handling
      const throttleEase = 1 - Math.exp(-10 * dt);
      const steerEase = 1 - Math.exp(-12 * dt);
      this.currentThrottle += (targetThrottle - this.currentThrottle) * throttleEase;
      this.currentSteer += (targetSteer - this.currentSteer) * steerEase;

      // Boost energy & pad boost
      if (this.padBoostTimer > 0) {
        this.padBoostTimer = Math.max(0, this.padBoostTimer - dt);
      }

      if (wantBoost && this.currentThrottle > 0.15 && this.boost > 2) {
        this.isBoosting = true;
        this.boost = Math.max(0, this.boost - 38 * dt);
      } else {
        this.isBoosting = false;
        this.boost = Math.min(100, this.boost + 11 * dt);
      }

      const activeBoost = this.isBoosting || this.padBoostTimer > 0;
      const maxAccel =
        (this.isPlayer ? 365 : 350 * this.aiSkill) * (activeBoost ? 1.48 : 1);

      const fx = Math.cos(this.angle);
      const fy = Math.sin(this.angle);

      // Query animated water current vector & rotational influence at boat position
      const nearest = track.getNearestSample(this.x, this.y);
      const current = track.getCurrentAt(this.x, this.y, raceTime, nearest);
      this.activeCurrentLabel = current.zoneLabel;
      this.activeCurrentType = current.zoneType;

      // Work in water-relative velocity so currents naturally drift and carry the boat
      let relVx = this.vx - current.vx;
      let relVy = this.vy - current.vy;

      // Apply forward/reverse thrust relative to the water
      relVx += fx * this.currentThrottle * maxAccel * dt;
      relVy += fy * this.currentThrottle * maxAccel * dt;

      // Water steering + current directional influence (weathervaning & eddy torque)
      const relSpeed = Math.hypot(relVx, relVy);
      const forwardRelSpeed = relVx * fx + relVy * fy;
      const turnAuthority = Math.min(1, 0.34 + relSpeed / 130);
      const reverseSign = forwardRelSpeed < -15 ? -1 : 1;
      const turnRate =
        (this.isPlayer ? 3.35 : 3.4) * turnAuthority * reverseSign;

      let angleDiff = current.yawAngle - this.angle;
      while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
      while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
      const currentYawRate = angleDiff * current.yawStrength + current.angularVel;

      this.angle += (this.currentSteer * turnRate + currentYawRate) * dt;

      // Decompose water-relative velocity into forward & lateral components for hydro-drift
      const nfx = Math.cos(this.angle);
      const nfy = Math.sin(this.angle);
      const rx = -nfy;
      const ry = nfx;

      const vForward = relVx * nfx + relVy * nfy;
      const vLateral = relVx * rx + relVy * ry;

      const forwardDrag = Math.exp(-1.5 * dt);
      const lateralDrag = Math.exp(-5.6 * dt);

      const dampedForward = vForward * forwardDrag;
      const dampedLateral = vLateral * lateralDrag;

      relVx = nfx * dampedForward + rx * dampedLateral;
      relVy = nfy * dampedForward + ry * dampedLateral;

      // Cap water-relative engine speed (currents add/subtract on top naturally)
      const maxSpeed =
        (this.isPlayer ? 275 : 255 * this.aiSkill) * (activeBoost ? 1.35 : 1);
      const newRelSpeed = Math.hypot(relVx, relVy);
      if (newRelSpeed > maxSpeed) {
        const scale = maxSpeed / newRelSpeed;
        relVx *= scale;
        relVy *= scale;
      }

      // Recombine with river current velocity to get world velocity
      this.vx = relVx + current.vx;
      this.vy = relVy + current.vy;
      const newSpeed = Math.hypot(this.vx, this.vy);

      this.x += this.vx * dt;
      this.y += this.vy * dt;

      // Update dynamic hull roll (bank) & bow planing lift
      const speedRatio = Math.min(1, newSpeed / 230);
      const targetBank = this.currentSteer * speedRatio;
      const targetPlaning = Math.min(1, Math.max(0, vForward / 240));
      this.bankAngle += (targetBank - this.bankAngle) * (1 - Math.exp(-8 * dt));
      this.planing += (targetPlaning - this.planing) * (1 - Math.exp(-6 * dt));

      // Track boundaries, boost pads, and buoys
      this._handleTrackInteractions(track);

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

    _handleTrackInteractions(track) {
      // Riverbank containment using nearest centerline sample
      const nearest = track.getNearestSample(this.x, this.y);
      const maxOffset = track.halfWidth - this.radius;

      if (Math.abs(nearest.signedOffset) > maxOffset) {
        const sign = Math.sign(nearest.signedOffset);
        const clampedOffset = sign * maxOffset;
        this.x = nearest.sample.x + nearest.sample.nx * clampedOffset;
        this.y = nearest.sample.y + nearest.sample.ny * clampedOffset;

        // Dampen outward velocity and apply mild bank friction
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
        this._resolveCircleCollision(b.x, b.y, b.radius, 1.5, 0.82);
      }

      // Moving gate capsule collisions
      for (let i = 0; i < track.movingGates.length; i++) {
        const g = track.movingGates[i];
        this._resolveSegmentCollision(
          g.p1x,
          g.p1y,
          g.p2x,
          g.p2y,
          g.radius,
          g.vx,
          g.vy,
          1.45,
          0.84
        );
      }

      // Floating obstacle collisions (wooden logs, rocks, barriers)
      for (let i = 0; i < track.obstacles.length; i++) {
        const ob = track.obstacles[i];
        if (ob.kind === "rock") {
          this._resolveCircleCollision(ob.x, ob.y, ob.radius, 1.5, 0.78);
        } else {
          this._resolveSegmentCollision(
            ob.p1x,
            ob.p1y,
            ob.p2x,
            ob.p2y,
            ob.radius,
            0,
            0,
            1.4,
            0.82
          );
        }
      }
    }

    _resolveCircleCollision(cx, cy, radius, restitution, damp) {
      const dx = this.x - cx;
      const dy = this.y - cy;
      const dist = Math.hypot(dx, dy);
      const minDist = this.radius + radius;
      if (dist < minDist && dist > 0.001) {
        const nx = dx / dist;
        const ny = dy / dist;
        const overlap = minDist - dist;
        this.x += nx * overlap;
        this.y += ny * overlap;

        const vn = this.vx * nx + this.vy * ny;
        if (vn < 0) {
          this.vx -= nx * vn * restitution;
          this.vy -= ny * vn * restitution;
          this.vx *= damp;
          this.vy *= damp;
        }
      }
    }

    _resolveSegmentCollision(p1x, p1y, p2x, p2y, radius, ovx, ovy, restitution, damp) {
      const abx = p2x - p1x;
      const aby = p2y - p1y;
      const abLenSq = abx * abx + aby * aby || 1;
      const t = Math.max(
        0,
        Math.min(1, ((this.x - p1x) * abx + (this.y - p1y) * aby) / abLenSq)
      );
      const cx = p1x + abx * t;
      const cy = p1y + aby * t;
      const dx = this.x - cx;
      const dy = this.y - cy;
      const dist = Math.hypot(dx, dy);
      const minDist = this.radius + radius;

      if (dist < minDist && dist > 0.001) {
        const nx = dx / dist;
        const ny = dy / dist;
        const overlap = minDist - dist;
        this.x += nx * overlap;
        this.y += ny * overlap;

        const rvx = this.vx - ovx;
        const rvy = this.vy - ovy;
        const vn = rvx * nx + rvy * ny;
        if (vn < 0) {
          this.vx -= nx * vn * restitution;
          this.vy -= ny * vn * restitution;
          this.vx *= damp;
          this.vy *= damp;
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

      // Wrap-around tinted windshield with specular highlight
      const glassGrad = ctx.createLinearGradient(5, -5, -1, 5);
      glassGrad.addColorStop(0, "#38bdf8");
      glassGrad.addColorStop(0.5, "#0f172a");
      glassGrad.addColorStop(1, "#1e3a5f");
      ctx.fillStyle = glassGrad;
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
