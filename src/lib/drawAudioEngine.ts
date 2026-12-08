// Procedural Web Audio API soundtrack + Pre-Unlocked Admin Custom Audio Track player
// for the Full-Window Live Draw Theater.
// Uses persistent preloaded HTMLAudioElements unlocked on user gesture so custom
// suspense & winner MP3/WAV/M4A/OGG tracks play reliably even inside delayed reveal timers
// on desktop, mobile Safari/Chrome, and preview iframes — with automatic fallback to built-in Web Audio.

type AudioContextConstructor = typeof AudioContext;

function getAudioContextConstructor(): AudioContextConstructor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    AudioContext?: AudioContextConstructor;
    webkitAudioContext?: AudioContextConstructor;
  };
  return win.AudioContext || win.webkitAudioContext || null;
}

function createAudioElement(loop: boolean): HTMLAudioElement {
  const el = document.createElement('audio');
  el.preload = 'auto';
  el.loop = loop;
  el.setAttribute('playsinline', '');
  el.setAttribute('webkit-playsinline', '');
  return el;
}

export class DrawAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private suspenseNodes: Array<{ stop?: () => void; disconnect?: () => void }> = [];
  private suspenseGain: GainNode | null = null;
  private heartbeatTimer: number | null = null;
  private ostinatoTimer: number | null = null;
  private muted = false;

  // Persistent reusable HTMLAudioElements so unlocking inside a click gesture
  // guarantees delayed playback (e.g. winner fanfare 8-10s later) is never blocked.
  private customSuspenseUrl = '';
  private customWinnerUrl = '';
  private suspenseEl: HTMLAudioElement | null = null;
  private winnerEl: HTMLAudioElement | null = null;
  private previewEl: HTMLAudioElement | null = null;

  private suspensePlaying = false;
  private winnerPlaying = false;
  private winnerUnlocked = false;
  private fadeOutTimer: number | null = null;

  public setCustomTracks(tracks: { suspenseTrackUrl?: string; winnerTrackUrl?: string }): void {
    const nextSuspense = (tracks.suspenseTrackUrl || '').trim();
    const nextWinner = (tracks.winnerTrackUrl || '').trim();

    if (nextSuspense !== this.customSuspenseUrl) {
      this.customSuspenseUrl = nextSuspense;
      if (this.suspenseEl) {
        try {
          this.suspenseEl.pause();
          this.suspenseEl.currentTime = 0;
        } catch {
          // ignore
        }
      }
      if (nextSuspense && typeof document !== 'undefined') {
        if (!this.suspenseEl) {
          this.suspenseEl = createAudioElement(true);
        }
        this.suspenseEl.src = nextSuspense;
        this.suspenseEl.loop = true;
        this.suspenseEl.muted = this.muted;
        this.suspenseEl.volume = 0.85;
        this.suspenseEl.load();
      } else if (this.suspenseEl) {
        this.suspenseEl.removeAttribute('src');
        this.suspenseEl.load();
      }
    }

    if (nextWinner !== this.customWinnerUrl) {
      this.customWinnerUrl = nextWinner;
      this.winnerUnlocked = false;
      if (this.winnerEl) {
        try {
          this.winnerEl.pause();
          this.winnerEl.currentTime = 0;
        } catch {
          // ignore
        }
      }
      if (nextWinner && typeof document !== 'undefined') {
        if (!this.winnerEl) {
          this.winnerEl = createAudioElement(false);
        }
        this.winnerEl.src = nextWinner;
        this.winnerEl.loop = false;
        this.winnerEl.muted = this.muted;
        this.winnerEl.volume = 0.92;
        this.winnerEl.load();
      } else if (this.winnerEl) {
        this.winnerEl.removeAttribute('src');
        this.winnerEl.load();
      }
    }
  }

  /**
   * Call SYNCHRONOUSLY inside any click handler before starting a draw or opening the theater.
   * Unlocks Web Audio AND silently primes the persistent Winner & Suspense HTMLAudioElements
   * so delayed setTimeout winner fanfare playback is never blocked by browser Autoplay Policy.
   */
  public unlockForPlayback(): void {
    this.ensureContext();

    if (this.customWinnerUrl && this.winnerEl && !this.winnerUnlocked && !this.winnerPlaying) {
      const el = this.winnerEl;
      const prevMuted = el.muted;
      const prevVol = el.volume;
      el.muted = true;
      el.volume = 0;
      const p = el.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          this.winnerUnlocked = true;
          if (!this.winnerPlaying) {
            try {
              el.pause();
              el.currentTime = 0;
            } catch {
              // ignore
            }
            el.muted = this.muted;
            el.volume = prevVol || 0.92;
          }
        }).catch(() => {
          el.muted = prevMuted;
          el.volume = prevVol || 0.92;
        });
      }
    }
  }

  private ensureContext(): AudioContext | null {
    const Ctor = getAudioContextConstructor();
    if (!Ctor) return null;
    if (!this.ctx) {
      this.ctx = new Ctor();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.78;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(nextMuted: boolean): void {
    this.muted = nextMuted;
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(nextMuted ? 0 : 0.78, now, 0.04);
    }
    if (this.suspenseEl) {
      this.suspenseEl.muted = nextMuted;
    }
    if (this.winnerEl && (this.winnerPlaying || this.winnerUnlocked)) {
      this.winnerEl.muted = nextMuted;
    }
    if (this.previewEl) {
      this.previewEl.muted = nextMuted;
    }
  }

  public stopPreview(): void {
    if (this.previewEl) {
      try {
        this.previewEl.pause();
        this.previewEl.currentTime = 0;
        this.previewEl.removeAttribute('src');
        this.previewEl.load();
      } catch {
        // ignore
      }
      this.previewEl = null;
    }
  }

  public previewTrack(
    url: string,
    onEnded?: () => void,
    onError?: (reason: string) => void
  ): void {
    this.stopPreview();
    this.ensureContext();
    if (!url) {
      this.playBuiltInWinnerFanfare();
      window.setTimeout(() => onEnded?.(), 2600);
      return;
    }
    try {
      const audio = createAudioElement(false);
      audio.src = url;
      audio.muted = this.muted;
      audio.volume = 0.88;
      audio.addEventListener('ended', () => {
        if (this.previewEl === audio) {
          this.previewEl = null;
        }
        onEnded?.();
      });
      audio.addEventListener('error', () => {
        if (this.previewEl === audio) {
          this.previewEl = null;
        }
        onError?.('Unable to load this audio file. Please verify the audio URL or re-upload the MP3.');
        onEnded?.();
      });
      this.previewEl = audio;
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((err: unknown) => {
          if (this.previewEl === audio) {
            this.previewEl = null;
          }
          const msg =
            err instanceof Error && err.name === 'NotAllowedError'
              ? 'Browser blocked audio playback. Tap again or check your tab sound settings.'
              : 'Unable to play this audio track. Try re-uploading as MP3 or WAV.';
          onError?.(msg);
          onEnded?.();
        });
      }
    } catch {
      onError?.('Unable to initialize audio player for this track.');
      onEnded?.();
    }
  }

  private clearFadeOutTimer(): void {
    if (this.fadeOutTimer !== null) {
      window.clearInterval(this.fadeOutTimer);
      this.fadeOutTimer = null;
    }
  }

  private stopCustomSuspenseAudio(fadeMs = 220): void {
    this.clearFadeOutTimer();
    this.suspensePlaying = false;
    const audio = this.suspenseEl;
    if (!audio) return;

    if (fadeMs <= 40 || audio.paused) {
      try {
        audio.pause();
        audio.currentTime = 0;
        audio.volume = 0.85;
      } catch {
        // ignore
      }
      return;
    }

    const startVol = audio.volume || 0.85;
    const steps = 6;
    let step = 0;
    this.fadeOutTimer = window.setInterval(() => {
      // Abort fade if suspense playback restarted before fade completed
      if (this.suspensePlaying) {
        this.clearFadeOutTimer();
        audio.volume = 0.85;
        return;
      }
      step += 1;
      try {
        audio.volume = Math.max(0, startVol * (1 - step / steps));
      } catch {
        // ignore
      }
      if (step >= steps) {
        this.clearFadeOutTimer();
        try {
          audio.pause();
          audio.currentTime = 0;
          audio.volume = 0.85;
        } catch {
          // ignore
        }
      }
    }, Math.max(20, Math.floor(fadeMs / steps)));
  }

  private stopCustomWinnerAudio(): void {
    this.winnerPlaying = false;
    if (!this.winnerEl) return;
    try {
      this.winnerEl.pause();
      this.winnerEl.currentTime = 0;
    } catch {
      // ignore
    }
  }

  /**
   * Starts admin's custom suspense music track if configured; otherwise starts
   * our cinematic low-register orchestral suspense pad, heartbeat, and ostinato.
   */
  public startSuspenseMusic(onError?: (reason: string) => void): void {
    this.stopPreview();
    this.stopCustomWinnerAudio();
    // Pass 0 so no stale fade timer interferes with the newly started track
    this.stopSuspenseMusic(0);
    this.ensureContext();

    if (this.customSuspenseUrl) {
      try {
        if (!this.suspenseEl) {
          this.suspenseEl = createAudioElement(true);
          this.suspenseEl.src = this.customSuspenseUrl;
        } else if (!this.suspenseEl.src || !this.suspenseEl.src.endsWith(this.customSuspenseUrl)) {
          this.suspenseEl.src = this.customSuspenseUrl;
        }
        const audio = this.suspenseEl;
        this.clearFadeOutTimer();
        audio.loop = true;
        audio.muted = this.muted;
        audio.volume = 0.85;
        try {
          audio.currentTime = 0;
        } catch {
          // ignore seek error before metadata loads
        }
        this.suspensePlaying = true;
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.then === 'function') {
          playPromise
            .catch((err: unknown) => {
              this.suspensePlaying = false;
              const msg =
                err instanceof Error && err.name === 'NotAllowedError'
                  ? 'Browser blocked autoplay — tap Music On to start audio.'
                  : 'Custom suspense audio could not play; switched to built-in suspense soundtrack.';
              onError?.(msg);
              this.startBuiltInSuspenseMusic();
            });
        }
        return;
      } catch {
        this.suspensePlaying = false;
      }
    }

    this.startBuiltInSuspenseMusic();
  }

  private startBuiltInSuspenseMusic(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    const bus = ctx.createGain();
    bus.gain.setValueAtTime(0.001, now);
    bus.gain.linearRampToValueAtTime(0.36, now + 0.9);
    bus.connect(this.masterGain);
    this.suspenseGain = bus;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(200, now);
    filter.frequency.exponentialRampToValueAtTime(1400, now + 8.0);
    filter.Q.setValueAtTime(2.6, now);
    filter.connect(bus);

    const freqs = [73.42, 110.0, 146.83, 174.61, 220.0];
    const types: OscillatorType[] = ['sawtooth', 'triangle', 'sawtooth', 'sine', 'triangle'];
    const gains = [0.24, 0.2, 0.14, 0.14, 0.08];

    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = types[idx];
      osc.frequency.setValueAtTime(f, now);
      osc.detune.setValueAtTime(idx % 2 === 0 ? -6 : 6, now);
      g.gain.setValueAtTime(gains[idx], now);
      osc.connect(g);
      g.connect(filter);
      osc.start(now);
      this.suspenseNodes.push(osc, g);
    });
    this.suspenseNodes.push(filter, bus);

    let beatCount = 0;
    const playHeartbeat = () => {
      if (!this.ctx || !this.suspenseGain) return;
      const t = this.ctx.currentTime;
      const triggerThump = (offset: number, startFreq: number, peak: number) => {
        if (!this.ctx || !this.suspenseGain) return;
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(startFreq, t + offset);
        o.frequency.exponentialRampToValueAtTime(34, t + offset + 0.17);
        g.gain.setValueAtTime(0.001, t + offset);
        g.gain.linearRampToValueAtTime(peak, t + offset + 0.015);
        g.gain.exponentialRampToValueAtTime(0.001, t + offset + 0.24);
        o.connect(g);
        g.connect(this.suspenseGain);
        o.start(t + offset);
        o.stop(t + offset + 0.26);
      };
      const intensity = Math.min(0.7, 0.4 + beatCount * 0.025);
      triggerThump(0, 98, intensity);
      triggerThump(0.16, 78, intensity * 0.72);
      beatCount += 1;
    };

    playHeartbeat();
    this.heartbeatTimer = window.setInterval(playHeartbeat, 640);

    const ostinatoNotes = [146.83, 174.61, 220.0, 233.08, 220.0, 174.61];
    let noteIdx = 0;
    this.ostinatoTimer = window.setInterval(() => {
      if (!this.ctx || !this.suspenseGain) return;
      const t = this.ctx.currentTime;
      const freq = ostinatoNotes[noteIdx % ostinatoNotes.length];
      noteIdx += 1;

      const osc = this.ctx.createOscillator();
      const filt = ctx.createBiquadFilter();
      const g = this.ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(freq * 2.2, t);
      filt.Q.setValueAtTime(1.8, t);

      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.14, t + 0.018);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);

      osc.connect(filt);
      filt.connect(g);
      g.connect(this.suspenseGain);
      osc.start(t);
      osc.stop(t + 0.25);
    }, 240);
  }

  public playSuspenseRiser(durationSec = 2.7): void {
    if (this.suspensePlaying) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    const riser = ctx.createOscillator();
    const riser2 = ctx.createOscillator();
    const filt = ctx.createBiquadFilter();
    const g = ctx.createGain();

    riser.type = 'sawtooth';
    riser2.type = 'triangle';
    riser.frequency.setValueAtTime(220, now);
    riser.frequency.exponentialRampToValueAtTime(659.25, now + durationSec);
    riser2.frequency.setValueAtTime(329.63, now);
    riser2.frequency.exponentialRampToValueAtTime(987.77, now + durationSec);

    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(380, now);
    filt.frequency.exponentialRampToValueAtTime(3200, now + durationSec);

    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.16, now + durationSec * 0.85);
    g.gain.exponentialRampToValueAtTime(0.001, now + durationSec + 0.12);

    riser.connect(filt);
    riser2.connect(filt);
    filt.connect(g);
    g.connect(this.masterGain);

    riser.start(now);
    riser2.start(now);
    riser.stop(now + durationSec + 0.15);
    riser2.stop(now + durationSec + 0.15);
    this.suspenseNodes.push(riser, riser2, filt, g);

    const bufferSize = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i += 1) {
      data[i] = (Math.random() * 2 - 1) * 0.4;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.setValueAtTime(700, now);
    band.frequency.exponentialRampToValueAtTime(3400, now + durationSec);
    band.Q.setValueAtTime(1.4, now);

    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.001, now);
    ng.gain.exponentialRampToValueAtTime(0.16, now + durationSec * 0.94);
    ng.gain.exponentialRampToValueAtTime(0.001, now + durationSec);

    noise.connect(band);
    band.connect(ng);
    ng.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + durationSec + 0.05);
    this.suspenseNodes.push(noise, band, ng);
  }

  public stopSuspenseMusic(fadeSeconds = 0.24): void {
    this.stopCustomSuspenseAudio(Math.round(fadeSeconds * 1000));
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.ostinatoTimer !== null) {
      window.clearInterval(this.ostinatoTimer);
      this.ostinatoTimer = null;
    }
    if (this.ctx && this.suspenseGain) {
      const now = this.ctx.currentTime;
      try {
        this.suspenseGain.gain.cancelScheduledValues(now);
        if (fadeSeconds <= 0.02) {
          this.suspenseGain.gain.setValueAtTime(0.0001, now);
        } else {
          this.suspenseGain.gain.setValueAtTime(Math.max(0.001, this.suspenseGain.gain.value), now);
          this.suspenseGain.gain.exponentialRampToValueAtTime(0.0001, now + fadeSeconds);
        }
      } catch {
        // Ignore ramp errors
      }
    }
    const nodesToStop = [...this.suspenseNodes];
    this.suspenseNodes = [];
    this.suspenseGain = null;
    const cleanup = () => {
      nodesToStop.forEach((n) => {
        try {
          n.stop?.();
        } catch {
          // ignore
        }
        try {
          n.disconnect?.();
        } catch {
          // ignore
        }
      });
    };
    if (fadeSeconds <= 0.02) {
      cleanup();
    } else {
      window.setTimeout(cleanup, Math.ceil(fadeSeconds * 1000) + 60);
    }
  }

  public playCountdownPulse(step: number): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const baseFreq =
      step === 1
        ? 587.33
        : step === 2
          ? 523.25
          : step === 3
            ? 493.88
            : 415.0 + Math.max(0, 10 - step) * 10;
    const level = this.suspensePlaying ? 0.16 : 0.26;

    const osc = ctx.createOscillator();
    const harm = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    harm.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq, now);
    harm.frequency.setValueAtTime(baseFreq * 2, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(level, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);

    const harmGain = ctx.createGain();
    harmGain.gain.setValueAtTime(level * 0.35, now);

    osc.connect(gain);
    harm.connect(harmGain);
    harmGain.connect(gain);
    gain.connect(this.masterGain);

    osc.start(now);
    harm.start(now);
    osc.stop(now + 0.48);
    harm.stop(now + 0.48);
  }

  public playReelTick(slowing = false): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const scale = this.suspensePlaying ? 0.65 : 1;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = slowing ? 'triangle' : 'sine';
    const startFreq = slowing ? 1180 : 880 + Math.random() * 140;
    const endFreq = slowing ? 320 : 420;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(endFreq, now + (slowing ? 0.075 : 0.032));

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime((slowing ? 0.26 : 0.12) * scale, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (slowing ? 0.095 : 0.042));

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + (slowing ? 0.11 : 0.05));
  }

  public playWinnerLockImpact(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    const chime = ctx.createOscillator();
    const sub = ctx.createOscillator();
    const cg = ctx.createGain();
    const sg = ctx.createGain();

    chime.type = 'sine';
    chime.frequency.setValueAtTime(1046.5, now);
    cg.gain.setValueAtTime(0.001, now);
    cg.gain.linearRampToValueAtTime(0.28, now + 0.01);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.55);

    sub.type = 'sine';
    sub.frequency.setValueAtTime(110, now);
    sub.frequency.exponentialRampToValueAtTime(38, now + 0.42);
    sg.gain.setValueAtTime(0.001, now);
    sg.gain.linearRampToValueAtTime(0.38, now + 0.012);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.48);

    chime.connect(cg);
    sub.connect(sg);
    cg.connect(this.masterGain);
    sg.connect(this.masterGain);

    chime.start(now);
    sub.start(now);
    chime.stop(now + 0.58);
    sub.stop(now + 0.5);
  }

  /**
   * Plays admin's pre-unlocked custom winner celebration track if configured;
   * otherwise plays our grand orchestral brass & harp fanfare!
   */
  public playWinnerFanfare(onError?: (reason: string) => void): void {
    this.stopPreview();
    this.stopSuspenseMusic(0.18);
    this.stopCustomWinnerAudio();
    this.ensureContext();

    if (this.customWinnerUrl) {
      try {
        if (!this.winnerEl) {
          this.winnerEl = createAudioElement(false);
          this.winnerEl.src = this.customWinnerUrl;
        } else if (!this.winnerEl.src || !this.winnerEl.src.endsWith(this.customWinnerUrl)) {
          this.winnerEl.src = this.customWinnerUrl;
        }
        const audio = this.winnerEl;
        audio.loop = false;
        audio.muted = this.muted;
        audio.volume = 0.92;
        try {
          audio.currentTime = 0;
        } catch {
          // ignore
        }
        this.winnerPlaying = true;
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.then === 'function') {
          playPromise
            .then(() => {
              this.winnerUnlocked = true;
            })
            .catch(() => {
              this.winnerPlaying = false;
              onError?.('Custom winner track could not play; playing built-in fanfare.');
              this.playBuiltInWinnerFanfare();
            });
        }
        return;
      } catch {
        this.winnerPlaying = false;
      }
    }

    this.playBuiltInWinnerFanfare();
  }

  private playBuiltInWinnerFanfare(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    const boom = ctx.createOscillator();
    const boomGain = ctx.createGain();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(130.81, now);
    boom.frequency.exponentialRampToValueAtTime(40, now + 0.75);
    boomGain.gain.setValueAtTime(0.001, now);
    boomGain.gain.linearRampToValueAtTime(0.45, now + 0.015);
    boomGain.gain.exponentialRampToValueAtTime(0.001, now + 0.8);
    boom.connect(boomGain);
    boomGain.connect(this.masterGain);
    boom.start(now);
    boom.stop(now + 0.85);

    const fanfareNotes = [
      { freq: 523.25, delay: 0.02, dur: 0.42, vol: 0.21 },
      { freq: 659.25, delay: 0.14, dur: 0.44, vol: 0.21 },
      { freq: 783.99, delay: 0.26, dur: 0.54, vol: 0.23 },
      { freq: 987.77, delay: 0.39, dur: 0.42, vol: 0.2 },
      { freq: 1046.5, delay: 0.52, dur: 1.85, vol: 0.26 },
    ];

    fanfareNotes.forEach(({ freq, delay, dur, vol }) => {
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const filt = ctx.createBiquadFilter();
      const g = ctx.createGain();

      osc1.type = 'sawtooth';
      osc2.type = 'triangle';
      osc1.frequency.setValueAtTime(freq, now + delay);
      osc2.frequency.setValueAtTime(freq * 0.5, now + delay);
      osc1.detune.setValueAtTime(4, now + delay);

      filt.type = 'lowpass';
      filt.frequency.setValueAtTime(3100, now + delay);
      filt.frequency.exponentialRampToValueAtTime(1350, now + delay + dur);

      g.gain.setValueAtTime(0.001, now + delay);
      g.gain.linearRampToValueAtTime(vol, now + delay + 0.032);
      g.gain.setValueAtTime(vol * 0.86, now + delay + dur * 0.55);
      g.gain.exponentialRampToValueAtTime(0.001, now + delay + dur);

      osc1.connect(filt);
      osc2.connect(filt);
      filt.connect(g);
      g.connect(this.masterGain!);

      osc1.start(now + delay);
      osc2.start(now + delay);
      osc1.stop(now + delay + dur + 0.06);
      osc2.stop(now + delay + dur + 0.06);
    });

    const chord = [261.63, 329.63, 392.0, 523.25, 587.33, 659.25];
    chord.forEach((freq) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + 0.44);
      g.gain.setValueAtTime(0.001, now + 0.44);
      g.gain.linearRampToValueAtTime(0.065, now + 0.72);
      g.gain.exponentialRampToValueAtTime(0.001, now + 3.1);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(now + 0.44);
      osc.stop(now + 3.15);
    });

    const chimes = [1046.5, 1318.51, 1567.98, 1975.53, 2093.0, 2637.02];
    chimes.forEach((freq, idx) => {
      const start = now + 0.6 + idx * 0.095;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.11, start + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, start + 1.05);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(start);
      osc.stop(start + 1.1);
    });
  }

  public stopAll(): void {
    this.stopPreview();
    this.stopSuspenseMusic(0.12);
    this.stopCustomWinnerAudio();
  }

  public dispose(): void {
    this.stopAll();
    this.clearFadeOutTimer();
    this.suspenseEl = null;
    this.winnerEl = null;
    this.previewEl = null;
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
      this.masterGain = null;
    }
  }
}
