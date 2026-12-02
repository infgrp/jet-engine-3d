/* 제트 엔진 소리 (Web Audio 합성)
 *  · 굉음: 배기 제트가 바깥 공기와 섞이며 내는 넓은 잡음 — 배기 속도가 빠를수록 크고 높다
 *  · 휘잉: 팬 · 압축기 날개가 지나가는 소리(날개 통과 주파수) — 회전수에 비례하는 높은 음
 *  · 애프터버너 · 램제트: 낮게 울리는 '우르르' 연소음 */
export class EngineAudio {
  private ac: AudioContext | null = null;
  private master: GainNode | null = null;
  private roar: { src: AudioBufferSourceNode; lp: BiquadFilterNode; g: GainNode } | null = null;
  private rumble: { src: AudioBufferSourceNode; lp: BiquadFilterNode; g: GainNode } | null = null;
  private whine: { o1: OscillatorNode; o2: OscillatorNode; bp: BiquadFilterNode; g: GainNode } | null = null;
  enabled = false;
  volume = 0.7;

  async enable(on: boolean) {
    this.enabled = on;
    if (on && !this.ac) this.build();
    if (this.ac) { if (on) await this.ac.resume(); else await this.ac.suspend(); }
  }
  setVolume(v: number) { this.volume = v; if (this.master && this.ac) this.master.gain.setTargetAtTime(v, this.ac.currentTime, 0.05); }

  private build() {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ac = (this.ac = new AC());
    const comp = ac.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 4;
    this.master = ac.createGain(); this.master.gain.value = this.volume;
    comp.connect(this.master).connect(ac.destination);
    const noise = (len: number, smooth: number) => {
      const b = ac.createBuffer(1, Math.floor(ac.sampleRate * len), ac.sampleRate), d = b.getChannelData(0);
      let y = 0; for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; y = smooth * y + (1 - smooth) * w; d[i] = y * (1 / (1 - smooth)) * 0.35 + w * 0.15; }
      return b;
    };
    const loop = (buf: AudioBuffer, f: number, q: number) => {
      const src = ac.createBufferSource(); src.buffer = buf; src.loop = true;
      const lp = ac.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = f; lp.Q.value = q;
      const g = ac.createGain(); g.gain.value = 0; src.connect(lp).connect(g).connect(comp); src.start();
      return { src, lp, g };
    };
    this.roar = loop(noise(3, 0.55), 1200, 0.7);
    this.rumble = loop(noise(3, 0.97), 160, 1.2);
    const o1 = ac.createOscillator(), o2 = ac.createOscillator(); o1.type = "sawtooth"; o2.type = "triangle";
    const bp = ac.createBiquadFilter(); bp.type = "bandpass"; bp.Q.value = 6;
    const g = ac.createGain(); g.gain.value = 0;
    o1.connect(bp); o2.connect(bp); bp.connect(g).connect(comp); o1.start(); o2.start();
    this.whine = { o1, o2, bp, g };
  }

  /** roar 0~1 (배기 제트 세기), pitch 0~1 (배기 속도), whineHz (날개 통과 주파수), whine 0~1, rumble 0~1 (애프터버너 · 램 연소) */
  update(p: { roar: number; pitch: number; whineHz: number; whine: number; rumble: number }) {
    const ac = this.ac;
    if (!ac || !this.enabled || !this.roar || !this.whine || !this.rumble) return;
    const t = ac.currentTime, k = 0.12;
    this.roar.g.gain.setTargetAtTime(0.9 * p.roar, t, k);
    this.roar.lp.frequency.setTargetAtTime(500 + 3500 * p.pitch, t, k);
    this.rumble.g.gain.setTargetAtTime(1.4 * p.rumble, t, k);
    const hz = Math.max(60, Math.min(6000, p.whineHz));
    this.whine.o1.frequency.setTargetAtTime(hz, t, 0.2); this.whine.o2.frequency.setTargetAtTime(hz * 2.01, t, 0.2);
    this.whine.bp.frequency.setTargetAtTime(hz * 1.5, t, 0.2);
    this.whine.g.gain.setTargetAtTime(0.09 * p.whine, t, k);
  }
}
