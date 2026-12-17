class NoirAudioEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private environment: 'outdoor' | 'indoor' = 'outdoor';
  private rainGain: GainNode | null = null;
  private rainFilter: BiquadFilterNode | null = null;
  private rainSource: AudioBufferSourceNode | null = null;

  unlock() {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  setMuted(mute: boolean) {
    this.muted = mute;
    if (this.rainGain && this.ctx) {
      const target = mute ? 0 : this.environment === 'indoor' ? 0.012 : 0.03;
      this.rainGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.08);
    }
  }

  setEnvironment(env: 'outdoor' | 'indoor') {
    this.environment = env;
    if (this.ctx && this.rainFilter && this.rainGain) {
      this.rainFilter.frequency.setTargetAtTime(env === 'indoor' ? 240 : 950, this.ctx.currentTime, 0.15);
      if (!this.muted) {
        this.rainGain.gain.setTargetAtTime(env === 'indoor' ? 0.012 : 0.03, this.ctx.currentTime, 0.15);
      }
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  startAmbientRain() {
    this.unlock();
    if (!this.ctx || this.rainSource) return;

    const sampleRate = this.ctx.sampleRate;
    const bufferSize = sampleRate * 2;
    const buffer = this.ctx.createBuffer(1, bufferSize, sampleRate);
    const data = buffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.04 * white) / 1.04;
      data[i] = lastOut * 2.4;
    }

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = this.environment === 'indoor' ? 240 : 950;
    filter.Q.value = 0.6;

    const gain = this.ctx.createGain();
    gain.gain.value = this.muted ? 0 : this.environment === 'indoor' ? 0.012 : 0.03;

    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    source.start();

    this.rainSource = source;
    this.rainFilter = filter;
    this.rainGain = gain;
  }

  stopAmbientRain() {
    if (this.rainSource) {
      try {
        this.rainSource.stop();
      } catch {
        // ignore if already stopped
      }
      this.rainSource.disconnect();
      this.rainSource = null;
    }
    if (this.rainGain) {
      this.rainGain.disconnect();
      this.rainGain = null;
    }
  }

  private tone(freq: number, endFreq: number, duration: number, type: OscillatorType, volume: number) {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(25, endFreq), now + duration);

    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playMovePing() {
    this.unlock();
    this.tone(420, 310, 0.07, 'sine', 0.05);
  }

  playSelectAgent() {
    this.unlock();
    this.tone(540, 680, 0.06, 'triangle', 0.045);
  }

  playSyncFreeze() {
    this.unlock();
    this.tone(660, 190, 0.22, 'sine', 0.09);
  }

  playSyncExecute() {
    this.unlock();
    this.tone(180, 520, 0.2, 'sawtooth', 0.07);
    setTimeout(() => this.tone(520, 780, 0.14, 'triangle', 0.06), 60);
  }

  playTakedown(syncBonus = false) {
    this.unlock();
    this.tone(160, 42, 0.16, 'triangle', 0.14);
    this.tone(920, 260, 0.09, 'sawtooth', 0.05);
    if (syncBonus) {
      setTimeout(() => this.tone(680, 1020, 0.16, 'sine', 0.07), 70);
    }
  }

  playSleepDart() {
    this.unlock();
    this.tone(1250, 340, 0.11, 'sine', 0.07);
  }

  playDecoyChime() {
    this.unlock();
    this.tone(880, 920, 0.09, 'sine', 0.055);
    setTimeout(() => this.tone(1120, 1080, 0.12, 'sine', 0.045), 95);
  }

  playSmokePoof() {
    this.unlock();
    this.tone(240, 70, 0.24, 'triangle', 0.08);
  }

  playEmpZap() {
    this.unlock();
    this.tone(720, 110, 0.18, 'square', 0.06);
  }

  playAlertSting() {
    this.unlock();
    this.tone(440, 620, 0.14, 'sawtooth', 0.09);
    setTimeout(() => this.tone(620, 290, 0.24, 'sawtooth', 0.09), 120);
  }

  playVictoryChord() {
    this.unlock();
    [330, 415.3, 493.88, 659.25].forEach((f, idx) => {
      setTimeout(() => this.tone(f, f * 1.01, 0.42, 'triangle', 0.065), idx * 75);
    });
  }
}

export const noirAudio = new NoirAudioEngine();
