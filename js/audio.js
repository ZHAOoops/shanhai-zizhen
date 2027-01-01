(function (global) {
  'use strict';

  const SHZ = (global.SHZ = global.SHZ || {});

  class SoundSynth {
    constructor() {
      this.ctx = null;
      this.muted = false;
      this._lastHitAt = 0;
      this._lastKillAt = 0;
    }

    unlock() {
      if (this.muted) return;
      if (!this.ctx) {
        const AC = global.AudioContext || global.webkitAudioContext;
        if (AC) this.ctx = new AC();
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    }

    toggleMute() {
      this.muted = !this.muted;
      return this.muted;
    }

    _tone(freq, endFreq, dur, type, vol, delay) {
      if (this.muted || !this.ctx) return;
      try {
        const t0 = this.ctx.currentTime + (delay || 0);
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = type || 'triangle';
        osc.frequency.setValueAtTime(freq, t0);
        if (endFreq && endFreq !== freq) {
          osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + dur);
        }
        gain.gain.setValueAtTime(Math.max(0.001, vol || 0.12), t0);
        gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(t0);
        osc.stop(t0 + dur + 0.02);
      } catch (_) {}
    }

    clack() {
      this._tone(720, 260, 0.055, 'triangle', 0.15, 0);
      this._tone(1420, 620, 0.032, 'sine', 0.10, 0.004);
    }

    hit(style) {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime;
      if (now - this._lastHitAt < 0.072) return;
      this._lastHitAt = now;
      if (style === 'blade') {
        this._tone(420, 145, 0.055, 'sawtooth', 0.042, 0);
        this._tone(960, 320, 0.035, 'triangle', 0.035, 0.006);
      } else if (style === 'spear') {
        this._tone(880, 260, 0.045, 'triangle', 0.045, 0);
      } else if (style === 'bow') {
        this._tone(1080, 460, 0.036, 'sine', 0.038, 0);
      } else if (style === 'heavy') {
        this._tone(190, 68, 0.075, 'triangle', 0.065, 0);
      } else if (style === 'thunder') {
        this._tone(1240, 290, 0.055, 'sawtooth', 0.042, 0);
      } else {
        this._tone(560, 220, 0.042, 'triangle', 0.038, 0);
      }
    }

    kill(isBoss) {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime;
      if (!isBoss && now - this._lastKillAt < 0.095) return;
      this._lastKillAt = now;
      if (isBoss) {
        this._tone(220, 96, 0.22, 'sawtooth', 0.12, 0);
        this._tone(587.33, 880, 0.18, 'triangle', 0.11, 0.05);
        this._tone(880, 1174.66, 0.22, 'sine', 0.10, 0.11);
      } else {
        this._tone(784, 1046.5, 0.065, 'sine', 0.052, 0);
      }
    }

    summon() {
      this._tone(392, 523, 0.09, 'sine', 0.12, 0);
      this._tone(523, 659, 0.11, 'triangle', 0.12, 0.06);
    }

    merge() {
      this._tone(440, 660, 0.10, 'triangle', 0.15, 0);
      this._tone(660, 880, 0.14, 'sine', 0.15, 0.07);
    }

    beastAwaken(isGold) {
      const notes = isGold ? [392, 493.88, 587.33, 783.99, 1046.5] : [349.23, 440, 523.25, 698.46];
      notes.forEach((n, idx) => {
        this._tone(n, n * 1.01, 0.28, idx % 2 === 0 ? 'triangle' : 'sine', 0.15, idx * 0.055);
      });
    }

    dig() {
      this._tone(180, 75, 0.14, 'sawtooth', 0.14, 0);
      this._tone(340, 120, 0.09, 'square', 0.08, 0.03);
    }

    skill() {
      this._tone(293.66, 587.33, 0.18, 'sawtooth', 0.09, 0);
      this._tone(587.33, 880, 0.22, 'sine', 0.12, 0.05);
    }

    talisman() {
      this._tone(523.25, 1046.5, 0.24, 'sine', 0.16, 0);
      this._tone(783.99, 392, 0.25, 'triangle', 0.12, 0.08);
    }

    leak() {
      this._tone(240, 95, 0.28, 'sawtooth', 0.18, 0);
    }

    victory() {
      [523.25, 659.25, 783.99, 1046.5].forEach((n, i) => {
        this._tone(n, n, 0.26, 'triangle', 0.16, i * 0.10);
      });
    }

    defeat() {
      [392, 349.23, 293.66, 220].forEach((n, i) => {
        this._tone(n, n * 0.95, 0.28, 'sawtooth', 0.12, i * 0.12);
      });
    }
  }

  SHZ.sfx = new SoundSynth();
})(window);
