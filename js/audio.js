(function (global) {
  "use strict";

  const MUSIC_BASS_NOTES = [
    130.81, 130.81, 196.0, 130.81, // C3
    98.0, 98.0, 146.83, 98.0,      // G2
    110.0, 110.0, 164.81, 110.0,   // A2
    87.31, 87.31, 130.81, 98.0     // F2 -> G2
  ];

  const MUSIC_LEAD_NOTES = [
    523.25, 659.25, 783.99, 659.25,
    587.33, 493.88, 392.0, 493.88,
    440.0, 523.25, 659.25, 523.25,
    349.23, 440.0, 523.25, 587.33
  ];

  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.masterGain = null;
      this.sfxGain = null;
      this.musicGain = null;
      this.noiseBuffer = null;

      // Continuous engine & water loops
      this.engineOsc1 = null;
      this.engineOsc2 = null;
      this.engineFilter = null;
      this.engineGain = null;

      this.waterSource = null;
      this.waterFilter = null;
      this.waterGain = null;

      // State & user controls
      this.sfxEnabled = true;
      this.musicEnabled = true;
      this.masterVolume = 0.65;

      // Scheduler & cooldowns
      this.musicTimer = null;
      this.musicStep = 0;
      this.lastCollisionSoundAt = {};
      this.lastSplashAt = 0;

      document.addEventListener("visibilitychange", () => {
        if (!this.ctx) return;
        if (document.hidden) {
          this.ctx.suspend().catch(() => {});
        } else {
          this.ctx.resume().catch(() => {});
        }
      });
    }

    unlock() {
      if (!this.ctx) {
        const AudioCtx = global.AudioContext || global.webkitAudioContext;
        if (!AudioCtx) return false;
        this.ctx = new AudioCtx();
        this._buildAudioGraph();
      }
      if (this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
      if (this.musicEnabled && !this.musicTimer) {
        this._startMusicLoop();
      }
      return true;
    }

    _buildAudioGraph() {
      const ctx = this.ctx;

      this.masterGain = ctx.createGain();
      this.masterGain.gain.value = this.masterVolume;
      this.masterGain.connect(ctx.destination);

      this.sfxGain = ctx.createGain();
      this.sfxGain.gain.value = this.sfxEnabled ? 1 : 0;
      this.sfxGain.connect(this.masterGain);

      this.musicGain = ctx.createGain();
      this.musicGain.gain.value = this.musicEnabled ? 0.28 : 0;
      this.musicGain.connect(this.masterGain);

      // Shared 2-second white-noise buffer for water splashing & percussion
      const length = ctx.sampleRate * 2;
      this.noiseBuffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      // Continuous boat outboard engine synthesizer
      this.engineOsc1 = ctx.createOscillator();
      this.engineOsc2 = ctx.createOscillator();
      this.engineOsc1.type = "sawtooth";
      this.engineOsc2.type = "triangle";
      this.engineOsc1.frequency.value = 48;
      this.engineOsc2.frequency.value = 96;

      this.engineFilter = ctx.createBiquadFilter();
      this.engineFilter.type = "lowpass";
      this.engineFilter.frequency.value = 220;
      this.engineFilter.Q.value = 2.2;

      this.engineGain = ctx.createGain();
      this.engineGain.gain.value = 0;

      this.engineOsc1.connect(this.engineFilter);
      this.engineOsc2.connect(this.engineFilter);
      this.engineFilter.connect(this.engineGain);
      this.engineGain.connect(this.sfxGain);

      this.engineOsc1.start();
      this.engineOsc2.start();

      // Continuous water wake & spray loop
      this.waterSource = ctx.createBufferSource();
      this.waterSource.buffer = this.noiseBuffer;
      this.waterSource.loop = true;

      this.waterFilter = ctx.createBiquadFilter();
      this.waterFilter.type = "bandpass";
      this.waterFilter.frequency.value = 650;
      this.waterFilter.Q.value = 0.75;

      this.waterGain = ctx.createGain();
      this.waterGain.gain.value = 0;

      this.waterSource.connect(this.waterFilter);
      this.waterFilter.connect(this.waterGain);
      this.waterGain.connect(this.sfxGain);
      this.waterSource.start();
    }

    setSfxEnabled(enabled) {
      this.sfxEnabled = Boolean(enabled);
      if (this.sfxGain && this.ctx) {
        this.sfxGain.gain.setTargetAtTime(
          this.sfxEnabled ? 1 : 0,
          this.ctx.currentTime,
          0.03
        );
      }
      return this.sfxEnabled;
    }

    setMusicEnabled(enabled) {
      this.musicEnabled = Boolean(enabled);
      if (this.musicGain && this.ctx) {
        this.musicGain.gain.setTargetAtTime(
          this.musicEnabled ? 0.28 : 0,
          this.ctx.currentTime,
          0.06
        );
      }
      if (this.musicEnabled && this.ctx && !this.musicTimer) {
        this._startMusicLoop();
      } else if (!this.musicEnabled && this.musicTimer) {
        clearInterval(this.musicTimer);
        this.musicTimer = null;
      }
      return this.musicEnabled;
    }

    setMasterVolume(vol) {
      this.masterVolume = Math.max(0, Math.min(1, vol));
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(
          this.masterVolume,
          this.ctx.currentTime,
          0.03
        );
      }
    }

    updateBoatAudio(active, speedRatio, throttleAmt, isBoosting, carvingAmt) {
      if (!this.ctx || !this.engineGain || !this.waterGain) return;
      const now = this.ctx.currentTime;

      if (!active || !this.sfxEnabled) {
        this.engineGain.gain.setTargetAtTime(0, now, 0.08);
        this.waterGain.gain.setTargetAtTime(0, now, 0.08);
        return;
      }

      const clampedSpeed = Math.max(0, Math.min(1.4, speedRatio));
      const absThrottle = Math.min(1, Math.abs(throttleAmt));
      const boostBump = isBoosting ? 1 : 0;

      // Outboard motor frequency and timbre
      const baseFreq = 44 + clampedSpeed * 74 + absThrottle * 18 + boostBump * 26;
      this.engineOsc1.frequency.setTargetAtTime(baseFreq, now, 0.06);
      this.engineOsc2.frequency.setTargetAtTime(baseFreq * 2.01, now, 0.06);
      this.engineFilter.frequency.setTargetAtTime(
        180 + clampedSpeed * 480 + absThrottle * 200 + boostBump * 360,
        now,
        0.06
      );
      const motorVol = 0.045 + absThrottle * 0.055 + clampedSpeed * 0.04 + boostBump * 0.03;
      this.engineGain.gain.setTargetAtTime(motorVol, now, 0.06);

      // Continuous water rush & corner carving spray hiss
      const splashLevel = Math.min(
        0.22,
        clampedSpeed * 0.08 + carvingAmt * 0.08 + boostBump * 0.06
      );
      this.waterFilter.frequency.setTargetAtTime(
        520 + clampedSpeed * 820 + carvingAmt * 450,
        now,
        0.06
      );
      this.waterGain.gain.setTargetAtTime(
        clampedSpeed > 0.06 ? splashLevel : 0,
        now,
        0.07
      );
    }

    playSplash(intensity = 0.65) {
      if (!this.ctx || !this.sfxEnabled) return;
      const nowMs = performance.now();
      if (nowMs - this.lastSplashAt < 90) return;
      this.lastSplashAt = nowMs;

      const ctx = this.ctx;
      const now = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.Q.value = 1.1;
      filter.frequency.setValueAtTime(1450, now);
      filter.frequency.exponentialRampToValueAtTime(380, now + 0.24);

      const gain = ctx.createGain();
      const peak = Math.min(0.28, 0.08 + intensity * 0.16);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.sfxGain);

      src.start(now);
      src.stop(now + 0.28);
    }

    playCollision(kind, impactSpeed = 80) {
      if (!this.ctx || !this.sfxEnabled) return;
      const nowMs = performance.now();
      if (nowMs - (this.lastCollisionSoundAt[kind] || 0) < 110) return;
      this.lastCollisionSoundAt[kind] = nowMs;

      const ctx = this.ctx;
      const now = ctx.currentTime;
      const intensity = Math.max(0.25, Math.min(1, impactSpeed / 190));

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      if (kind === "log") {
        // Hollow wooden thud
        osc.type = "triangle";
        osc.frequency.setValueAtTime(195, now);
        osc.frequency.exponentialRampToValueAtTime(68, now + 0.16);
      } else if (kind === "rock" || kind === "gate" || kind === "barrier") {
        // Heavy stone/metallic impact
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(140, now);
        osc.frequency.exponentialRampToValueAtTime(42, now + 0.2);
      } else {
        // Riverbank sand/boat bump
        osc.type = "triangle";
        osc.frequency.setValueAtTime(115, now);
        osc.frequency.exponentialRampToValueAtTime(48, now + 0.14);
      }

      const thudPeak = 0.12 + intensity * 0.18;
      gain.gain.setValueAtTime(thudPeak, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.21);

      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.22);

      // Pair every impact with a water splash
      this.playSplash(0.45 + intensity * 0.55);
    }

    playBoostPad() {
      if (!this.ctx || !this.sfxEnabled) return;
      const ctx = this.ctx;
      const now = ctx.currentTime;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(260, now);
      osc.frequency.exponentialRampToValueAtTime(760, now + 0.22);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.16, now + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);

      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.26);

      this.playSplash(0.85);
    }

    playGatePass(combo = 1) {
      if (!this.ctx || !this.sfxEnabled) return;
      const pitchShift = 1 + Math.min(4, Math.max(0, combo - 1)) * 0.08;
      this._playToneSequence(
        [523.25 * pitchShift, 659.25 * pitchShift],
        0.07,
        0.12,
        "triangle"
      );
    }

    playCheckpoint() {
      if (!this.ctx || !this.sfxEnabled) return;
      this._playToneSequence([587.33, 739.99, 880.0], 0.065, 0.13, "triangle");
    }

    playLap() {
      if (!this.ctx || !this.sfxEnabled) return;
      this._playToneSequence([523.25, 659.25, 783.99, 1046.5], 0.08, 0.15, "triangle");
    }

    playCountdownTick(isGo) {
      if (!this.ctx || !this.sfxEnabled) return;
      if (isGo) {
        this._playToneSequence([587.33, 880.0], 0.05, 0.18, "triangle");
      } else {
        this._playToneSequence([440.0], 0.08, 0.14, "sine");
      }
    }

    playFinish(won) {
      if (!this.ctx || !this.sfxEnabled) return;
      if (won) {
        this._playToneSequence(
          [523.25, 659.25, 783.99, 1046.5, 1318.5],
          0.09,
          0.16,
          "triangle"
        );
      } else {
        this._playToneSequence([392.0, 493.88, 587.33], 0.1, 0.14, "triangle");
      }
    }

    playGameOver() {
      if (!this.ctx || !this.sfxEnabled) return;
      this._playToneSequence([329.63, 246.94, 174.61], 0.14, 0.16, "sawtooth");
    }

    _playToneSequence(freqs, stepSec, volume, type) {
      const ctx = this.ctx;
      const start = ctx.currentTime;
      freqs.forEach((freq, i) => {
        const t = start + i * stepSec;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, t);

        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(volume, t + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, t + stepSec + 0.14);

        osc.connect(gain);
        gain.connect(this.sfxGain);
        osc.start(t);
        osc.stop(t + stepSec + 0.16);
      });
    }

    _startMusicLoop() {
      if (this.musicTimer) return;
      const stepMs = 220; // Upbeat ~136 BPM eighth-note groove
      this.musicTimer = setInterval(() => {
        if (!this.ctx || !this.musicEnabled || this.ctx.state !== "running") {
          return;
        }
        this._scheduleMusicStep(this.musicStep);
        this.musicStep = (this.musicStep + 1) % MUSIC_BASS_NOTES.length;
      }, stepMs);
    }

    _scheduleMusicStep(step) {
      const ctx = this.ctx;
      const now = ctx.currentTime + 0.02;

      // Bass pulse
      const bassOsc = ctx.createOscillator();
      const bassFilter = ctx.createBiquadFilter();
      const bassGain = ctx.createGain();
      bassOsc.type = "sawtooth";
      bassOsc.frequency.setValueAtTime(MUSIC_BASS_NOTES[step], now);
      bassFilter.type = "lowpass";
      bassFilter.frequency.setValueAtTime(340, now);

      bassGain.gain.setValueAtTime(0.001, now);
      bassGain.gain.linearRampToValueAtTime(0.22, now + 0.015);
      bassGain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);

      bassOsc.connect(bassFilter);
      bassFilter.connect(bassGain);
      bassGain.connect(this.musicGain);
      bassOsc.start(now);
      bassOsc.stop(now + 0.21);

      // Soft melodic synth arp on alternating steps
      if (step % 2 === 0 || step % 4 === 3) {
        const leadOsc = ctx.createOscillator();
        const leadGain = ctx.createGain();
        leadOsc.type = "triangle";
        leadOsc.frequency.setValueAtTime(MUSIC_LEAD_NOTES[step], now);

        leadGain.gain.setValueAtTime(0.001, now);
        leadGain.gain.linearRampToValueAtTime(0.14, now + 0.02);
        leadGain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);

        leadOsc.connect(leadGain);
        leadGain.connect(this.musicGain);
        leadOsc.start(now);
        leadOsc.stop(now + 0.22);
      }

      // Light kick on beats 0, 4, 8, 12
      if (step % 4 === 0) {
        const kick = ctx.createOscillator();
        const kGain = ctx.createGain();
        kick.type = "sine";
        kick.frequency.setValueAtTime(125, now);
        kick.frequency.exponentialRampToValueAtTime(42, now + 0.09);
        kGain.gain.setValueAtTime(0.26, now);
        kGain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
        kick.connect(kGain);
        kGain.connect(this.musicGain);
        kick.start(now);
        kick.stop(now + 0.12);
      }
    }
  }

  global.SoundEngine = SoundEngine;
})(window);
