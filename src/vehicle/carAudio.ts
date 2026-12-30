/**
 * Procedural Web Audio API synthesizer for the McLaren P1 GTR:
 * - Twin-turbo V8 exhaust (layered detuned oscillators + warm saturation + bandpass)
 * - Turbo boost whine pitch sweep (Shift)
 * - Tire drift screech (bandpass white noise modulated by lateral slip)
 * - Metallic crash impact boom & clang scaled by impact speed
 * Zero external audio files needed.
 */
export class CarAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineOscA: OscillatorNode | null = null;
  private engineOscB: OscillatorNode | null = null;
  private subOsc: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private turboOsc: OscillatorNode | null = null;
  private turboGain: GainNode | null = null;
  private screechFilter: BiquadFilterNode | null = null;
  private screechGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private active = false;

  private ensureInit(): void {
    if (this.ctx) return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = 0.28;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Soft warm distortion curve for supercar exhaust rasp
      const shaper = ctx.createWaveShaper();
      const curve = new Float32Array(256);
      for (let i = 0; i < 256; i++) {
        const x = (i / 127.5) - 1;
        curve[i] = Math.tanh(x * 2.2);
      }
      shaper.curve = curve;

      const engineFilter = ctx.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.value = 420;
      engineFilter.Q.value = 2.1;
      const engineGain = ctx.createGain();
      engineGain.gain.value = 0.0;

      const oscA = ctx.createOscillator();
      oscA.type = 'sawtooth';
      oscA.frequency.value = 55;
      const oscB = ctx.createOscillator();
      oscB.type = 'sawtooth';
      oscB.frequency.value = 110.5;
      const sub = ctx.createOscillator();
      sub.type = 'triangle';
      sub.frequency.value = 27.5;

      oscA.connect(shaper);
      oscB.connect(shaper);
      sub.connect(engineFilter);
      shaper.connect(engineFilter);
      engineFilter.connect(engineGain);
      engineGain.connect(master);

      oscA.start();
      oscB.start();
      sub.start();
      this.engineOscA = oscA;
      this.engineOscB = oscB;
      this.subOsc = sub;
      this.engineFilter = engineFilter;
      this.engineGain = engineGain;

      // Turbo spool whine
      const turboOsc = ctx.createOscillator();
      turboOsc.type = 'sine';
      turboOsc.frequency.value = 920;
      const turboGain = ctx.createGain();
      turboGain.gain.value = 0;
      turboOsc.connect(turboGain);
      turboGain.connect(master);
      turboOsc.start();
      this.turboOsc = turboOsc;
      this.turboGain = turboGain;

      // Reusable white noise buffer for tire screech & crashes
      const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buf;

      const screechSrc = ctx.createBufferSource();
      screechSrc.buffer = buf;
      screechSrc.loop = true;
      const screechFilter = ctx.createBiquadFilter();
      screechFilter.type = 'bandpass';
      screechFilter.frequency.value = 1350;
      screechFilter.Q.value = 6.5;
      const screechGain = ctx.createGain();
      screechGain.gain.value = 0;
      screechSrc.connect(screechFilter);
      screechFilter.connect(screechGain);
      screechGain.connect(master);
      screechSrc.start();
      this.screechFilter = screechFilter;
      this.screechGain = screechGain;
    } catch {
      this.ctx = null;
    }
  }

  public startDriving(): void {
    this.ensureInit();
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    this.active = true;
  }

  public stopDriving(): void {
    this.active = false;
    if (!this.ctx || !this.engineGain || !this.turboGain || !this.screechGain) return;
    const now = this.ctx.currentTime;
    this.engineGain.gain.setTargetAtTime(0, now, 0.08);
    this.turboGain.gain.setTargetAtTime(0, now, 0.06);
    this.screechGain.gain.setTargetAtTime(0, now, 0.05);
  }

  public update(rpmNorm: number, throttle: number, boosting: boolean, slipNorm: number): void {
    if (!this.active || !this.ctx || !this.engineOscA || !this.engineOscB || !this.subOsc) return;
    const now = this.ctx.currentTime;
    const baseHz = 44 + rpmNorm * 135 + (boosting ? 28 : 0);
    this.engineOscA.frequency.setTargetAtTime(baseHz, now, 0.04);
    this.engineOscB.frequency.setTargetAtTime(baseHz * 1.995, now, 0.04);
    this.subOsc.frequency.setTargetAtTime(baseHz * 0.5, now, 0.04);

    if (this.engineFilter) {
      this.engineFilter.frequency.setTargetAtTime(280 + rpmNorm * 980 + throttle * 420 + (boosting ? 480 : 0), now, 0.05);
    }
    if (this.engineGain) {
      this.engineGain.gain.setTargetAtTime(0.14 + throttle * 0.16 + (boosting ? 0.08 : 0), now, 0.06);
    }
    if (this.turboOsc && this.turboGain) {
      this.turboOsc.frequency.setTargetAtTime(750 + rpmNorm * 1450 + (boosting ? 900 : 0), now, 0.08);
      this.turboGain.gain.setTargetAtTime(boosting ? 0.045 : rpmNorm > 0.55 ? 0.014 : 0, now, 0.08);
    }
    if (this.screechGain && this.screechFilter) {
      const screechLevel = Math.max(0, Math.min(1, slipNorm)) * 0.12;
      this.screechGain.gain.setTargetAtTime(screechLevel, now, 0.04);
      this.screechFilter.frequency.setTargetAtTime(1180 + slipNorm * 620, now, 0.06);
    }
  }

  public playCrash(intensityNorm: number): void {
    this.ensureInit();
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});

    const amt = Math.max(0.2, Math.min(1.0, intensityNorm));
    const now = this.ctx.currentTime;

    // 1. Low chassis thud boom
    const boom = this.ctx.createOscillator();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(115 + amt * 45, now);
    boom.frequency.exponentialRampToValueAtTime(28, now + 0.28);
    const boomGain = this.ctx.createGain();
    boomGain.gain.setValueAtTime(0.55 * amt, now);
    boomGain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    boom.connect(boomGain);
    boomGain.connect(this.masterGain);
    boom.start(now);
    boom.stop(now + 0.36);

    // 2. Metallic crunch noise burst
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1800, now);
    filter.frequency.exponentialRampToValueAtTime(380, now + 0.26);
    filter.Q.value = 1.4;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.45 * amt, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.35);
  }

  public dispose(): void {
    this.stopDriving();
    try {
      this.ctx?.close();
    } catch {
      // ignore
    }
    this.ctx = null;
  }
}
