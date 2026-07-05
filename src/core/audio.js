// core/audio.js — Web Audio 절차 사운드 (지시서 §11 SFX 12종 + 2레이어 제너레이티브 BGM, 계약 B11)
// 담당: content-vfx. 참조: .claude/skills/procedural-audio/SKILL.md, D-022-2(첫 제스처 resume·위기도 setCrisis).
//
// 규약:
//   - 외부 오디오 파일 0 (§0.4): 전부 코드 합성.
//   - 마스터 체인: sfxGain + bgmGain → masterGain → compressor → destination.
//   - 모든 SFX 노드는 1회용: 재생마다 생성, onended 에서 disconnect (노드 재사용 금지).
//   - AudioContext 는 부팅 시 생성만(suspended 허용), init() = 첫 유저 제스처에서 resume.
//   - 뮤트 = masterGain 0 (컨텍스트 suspend 아님 — 재개 지연 방지).
//   - AudioContext 부재(headless/node) 안전 가드: enabled=false → 전 메서드 무해 no-op(muted 상태만 유지).
//   - 신스 파라미터는 밸런스 아님 → 이 파일 내 명명 상수(SYNTH)로 집약(config/balance 수정 금지 준수).

// 계약 B11: 12종 고정 이름(§11.1 순서). play(name) 디스패치 키.
export const SFX_NAMES = ['place', 'upgrade', 'spray', 'nodeHit', 'nodeKill',
  'backdraftWarn', 'explosion', 'arc', 'waveClear', 'coreHit', 'intervention', 'uiClick'];

// ── 신스 파라미터 (시각/청각 튜닝값 — balance 아님). Hz / 초 / 게인(0~1) ──
const SYNTH = Object.freeze({
  MASTER: 0.9,                 // 마스터 게인(뮤트 시 0)
  SFX_BUS: 0.9,                // SFX 버스
  BGM_BUS: 0.55,              // BGM 버스(패드/펄스 합산이 여기서 저감)
  COMP: { threshold: -14, knee: 24, ratio: 8, attack: 0.003, release: 0.25 }, // 최후 클리핑 방어
  NOISE_SECONDS: 1.2,          // 화이트노이즈 버퍼 길이(루프/버스트 공용)
  FLOOR: 0.0001,               // exponentialRamp 하한(0 금지)

  // 11.1 각 SFX (peak 0.15~0.3 규약)
  PLACE: { type: 'sine', f0: 420, f1: 880, dur: 0.14, peak: 0.22, attack: 0.008 },                 // 배치: 짧은 상승 사인
  UPGRADE: { type: 'triangle', notes: [523.25, 659.25, 783.99], step: 0.075, dur: 0.17, peak: 0.2, attack: 0.006 }, // 업그레이드: 3음 아르페지오(C5 E5 G5)
  SPRAY: { cutoff: 1200, q: 0.7, loopPeak: 0.12, ramp: 0.08, burstDur: 0.26, burstPeak: 0.16 },     // 분사: 필터드 노이즈 루프(+원샷 버스트)
  NODEHIT: { type: 'sine', f0: 150, f1: 88, dur: 0.16, peak: 0.26, attack: 0.004, cutoff: 620 },     // 화점 피격: 저음 펄스
  NODEKILL: { type: 'sawtooth', f0: 640, f1: 70, sweepDur: 0.34, sweepPeak: 0.18, cutoff: 900,       // 화점 파괴: 하강 스윕 + 노이즈 버스트
    noiseCut: 520, noiseDur: 0.34, noisePeak: 0.22 },
  BACKDRAFT: { type: 'square', freq: 880, blips: 3, on: 0.1, gap: 0.09, peak: 0.16, cutoff: 2000 },   // 백드래프트 경고: 880Hz 점멸
  EXPLOSION: { cutoff: 420, dur: 0.42, peak: 0.4, attack: 0.005, punchF0: 64, punchF1: 30, punchDur: 0.16, punchPeak: 0.3 }, // 폭발: 로우패스 노이즈 임팩트 + 저음 펀치
  ARC: { type: 'sawtooth', fBase: 2200, fJit: 1400, jitStep: 0.02, dur: 0.2, peak: 0.13, bp: 2600, q: 6 }, // 아크: 고음 지직 톱니 + 밴드패스
  WAVECLEAR: { type: 'sine', notes: [523.25, 659.25, 783.99], dur: 0.72, peak: 0.13, attack: 0.02 },  // 웨이브 클리어: 장3화음
  COREHIT: { type: 'square', notes: [220, 311.13], dur: 0.34, peak: 0.15, attack: 0.005, cutoff: 1500 }, // 코어 피격: 불협(트라이톤) 경고
  INTERVENTION: { dur: 0.44, peak: 0.22, bpF0: 380, bpF1: 3200, q: 0.9, hp: 300, ramp: 0.03 },        // 긴급 살수: 광대역 슉(밴드패스 스윕)
  UICLICK: { type: 'triangle', freq: 660, dur: 0.035, peak: 0.13, attack: 0.001 },                    // UI 클릭: 짧은 틱

  // 11.2 BGM 2레이어(제너레이티브)
  BGM: {
    padType: 'sine', padCutoff: 800, padPeak: 0.08, padAttack: 2.0, padRelease: 3.0, padFifth: 1.5, // 앰비언트 패드
    roots: [110.0, 87.31, 130.81, 98.0],   // 단조 순환 i→VI→III→VII (A2·F2·C3·G2)
    chordSeconds: 24,                        // 코드 체인지 주기
    pulseType: 'sine', pulseF0: 100, pulseF1: 40, pulseDur: 0.12, pulsePeak: 0.16,                   // 저음 펄스(킥 유사)
    bpmMin: 60, bpmMax: 110,                 // 위기도 0~1 → BPM 보간
    lookahead: 0.12, schedMs: 25,            // 스케줄러: 25ms 인터벌로 0.12s 앞까지 예약
  },
});

// 클램프 헬퍼
function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

export class AudioSystem {
  // opts.AudioContextClass / opts.context 주입(테스트/헤드리스). 미지정 시 전역 AudioContext 탐지.
  constructor(opts = {}) {
    const G = (typeof globalThis !== 'undefined') ? globalThis : {};
    this._Ctx = opts.AudioContextClass || G.AudioContext || G.webkitAudioContext || null;
    this._injected = opts.context || null;

    this.muted = false;
    this._started = false;       // init() 로 resume 시도했는가
    this.crisis = 0;             // 0~1
    this._bpm = SYNTH.BGM.bpmMin;

    this.ctx = null;
    this.enabled = false;        // AudioContext 사용 가능 여부(headless=false)
    this._noise = null;          // 공유 화이트노이즈 버퍼

    // BGM 상태
    this._bgmOn = false;
    this._padOscs = null; this._padGain = null; this._padFilter = null;
    this._pulseGain = null;
    this._schedTimer = null;
    this._nextBeat = 0; this._chordIdx = 0; this._nextChord = 0;

    // 분사 루프(레퍼런스 카운트: 다수 드론 공유)
    this._sprayRefs = 0;
    this._sprayNode = null; this._sprayGain = null; this._sprayFilter = null;

    this._build();
  }

  // AudioContext + 마스터 체인 구성(생성만, resume 은 init). 실패/부재 시 headless.
  _build() {
    try {
      this.ctx = this._injected || (this._Ctx ? new this._Ctx() : null);
    } catch (_) { this.ctx = null; }
    if (!this.ctx || typeof this.ctx.createGain !== 'function') { this.enabled = false; return; }
    this.enabled = true;

    const ctx = this.ctx;
    this._master = ctx.createGain();
    this._master.gain.value = this.muted ? 0 : SYNTH.MASTER;
    this._comp = ctx.createDynamicsCompressor();
    const c = SYNTH.COMP;
    this._setParam(this._comp.threshold, c.threshold);
    this._setParam(this._comp.knee, c.knee);
    this._setParam(this._comp.ratio, c.ratio);
    this._setParam(this._comp.attack, c.attack);
    this._setParam(this._comp.release, c.release);

    this._sfxBus = ctx.createGain(); this._sfxBus.gain.value = SYNTH.SFX_BUS;
    this._bgmBus = ctx.createGain(); this._bgmBus.gain.value = SYNTH.BGM_BUS;

    this._sfxBus.connect(this._master);
    this._bgmBus.connect(this._master);
    this._master.connect(this._comp);
    this._comp.connect(ctx.destination);
  }

  // AudioParam 값 세팅(setValueAtTime 우선, 폴백 .value).
  _setParam(p, v, t) {
    if (!p) return;
    if (typeof p.setValueAtTime === 'function') p.setValueAtTime(v, t === undefined ? this._now() : t);
    else p.value = v;
  }
  _now() { return (this.ctx && typeof this.ctx.currentTime === 'number') ? this.ctx.currentTime : 0; }

  // 첫 유저 제스처: suspended 컨텍스트 resume (D-022-2, autoplay 정책).
  init() {
    this._started = true;
    if (!this.enabled) return;
    if (this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
      try { const r = this.ctx.resume(); if (r && typeof r.catch === 'function') r.catch(() => {}); } catch (_) {}
    }
  }

  setMute(b) {
    this.muted = !!b;
    if (!this.enabled) return this.muted;
    const g = this._master.gain, t = this._now();
    const target = this.muted ? 0 : SYNTH.MASTER;
    if (typeof g.cancelScheduledValues === 'function') g.cancelScheduledValues(t);
    this._setParam(g, g.value !== undefined ? g.value : target, t);
    if (typeof g.linearRampToValueAtTime === 'function') g.linearRampToValueAtTime(target, t + 0.02);
    else g.value = target;
    return this.muted;
  }

  // 위기도(발화 타일 정규화 0~1) → 펄스 BPM 60~110. 변경은 다음 비트부터 반영.
  setCrisis(v) {
    this.crisis = clamp01(typeof v === 'number' ? v : 0);
    const B = SYNTH.BGM;
    this._bpm = B.bpmMin + this.crisis * (B.bpmMax - B.bpmMin);
    return this.crisis;
  }

  // ── 공유 화이트노이즈 버퍼(1회 생성, BufferSource 만 매번 새로) ──
  _noiseBuffer() {
    if (this._noise) return this._noise;
    const ctx = this.ctx, sr = ctx.sampleRate || 44100;
    const len = Math.max(1, Math.floor(sr * SYNTH.NOISE_SECONDS));
    const buf = ctx.createBuffer(1, len, sr);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this._noise = buf;
    return buf;
  }

  // 재생 후 자동 정리(onended → disconnect). stopAt 이후 GC.
  _autoStop(src, nodes, stopAt) {
    const cleanup = () => { for (const n of nodes) { try { n.disconnect(); } catch (_) {} } };
    if (src) {
      src.onended = cleanup;
      try { src.stop(stopAt); } catch (_) {}
    }
  }

  // 게인 엔벨로프(어택 → 지수 감쇠). peak>0.
  _env(gain, t, attack, dur, peak) {
    const f = SYNTH.FLOOR;
    gain.setValueAtTime(f, t);
    gain.exponentialRampToValueAtTime(Math.max(peak, f), t + attack);
    gain.exponentialRampToValueAtTime(f, t + dur);
  }

  // ── SFX 디스패치 ──
  play(name) {
    if (!this.enabled || this.muted) return;
    // 생성이 곧 제스처일 수 있으므로 suspended 면 best-effort resume.
    if (this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
      try { const r = this.ctx.resume(); if (r && typeof r.catch === 'function') r.catch(() => {}); } catch (_) {}
    }
    const fn = this._SFX[name];
    if (fn) { try { fn.call(this, this._now()); } catch (_) {} }
  }

  // ── 톤/노이즈 프리미티브 ──
  _tone(t, { type, f0, f1, dur, peak, attack, cutoff }) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator(); osc.type = type;
    const g = ctx.createGain();
    osc.frequency.setValueAtTime(f0, t);
    if (f1 !== undefined && f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(f1, SYNTH.FLOOR), t + dur);
    this._env(g.gain, t, attack, dur, peak);
    let out = g;
    if (cutoff) { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(cutoff, t); g.connect(lp); out = lp; }
    osc.connect(g); out.connect(this._sfxBus);
    osc.start(t);
    this._autoStop(osc, cutoff ? [osc, g, out] : [osc, g], t + dur + 0.02);
  }

  // 노이즈 버스트(필터 종류/컷오프 지정). sweep 옵션 시 컷오프 스윕.
  _noiseBurst(t, { filter = 'lowpass', cutoff, cutoff1, q, dur, peak, attack = 0.005 }) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource(); src.buffer = this._noiseBuffer();
    const bq = ctx.createBiquadFilter(); bq.type = filter;
    bq.frequency.setValueAtTime(cutoff, t);
    if (cutoff1 !== undefined) bq.frequency.exponentialRampToValueAtTime(Math.max(cutoff1, SYNTH.FLOOR), t + dur);
    if (q !== undefined) this._setParam(bq.Q, q, t);
    const g = ctx.createGain();
    this._env(g.gain, t, attack, dur, peak);
    src.connect(bq); bq.connect(g); g.connect(this._sfxBus);
    src.start(t);
    this._autoStop(src, [src, bq, g], t + dur + 0.02);
  }

  // ── 분사 루프 (start/stop API, 다수 드론 레퍼런스 카운트 공유) ──
  startSpray() {
    if (!this.enabled) return;
    this._sprayRefs++;
    if (this._sprayRefs > 1 || this.muted) return;   // 이미 재생 중
    const ctx = this.ctx, t = this._now(), S = SYNTH.SPRAY;
    const src = ctx.createBufferSource(); src.buffer = this._noiseBuffer(); src.loop = true;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.setValueAtTime(S.cutoff, t); this._setParam(lp.Q, S.q, t);
    const g = ctx.createGain(); g.gain.setValueAtTime(SYNTH.FLOOR, t);
    g.gain.exponentialRampToValueAtTime(S.loopPeak, t + S.ramp);
    src.connect(lp); lp.connect(g); g.connect(this._sfxBus);
    src.start(t);
    this._sprayNode = src; this._sprayGain = g; this._sprayFilter = lp;
  }

  stopSpray() {
    if (!this.enabled) return;
    if (this._sprayRefs > 0) this._sprayRefs--;
    if (this._sprayRefs > 0 || !this._sprayNode) return;
    const t = this._now(), S = SYNTH.SPRAY;
    const g = this._sprayGain, src = this._sprayNode, lp = this._sprayFilter;
    try {
      g.gain.cancelScheduledValues(t);
      g.gain.setValueAtTime(Math.max(g.gain.value || S.loopPeak, SYNTH.FLOOR), t);
      g.gain.exponentialRampToValueAtTime(SYNTH.FLOOR, t + S.ramp);
    } catch (_) {}
    this._autoStop(src, [src, lp, g], t + S.ramp + 0.02);
    this._sprayNode = null; this._sprayGain = null; this._sprayFilter = null;
  }

  // ═══════ BGM (2레이어 제너레이티브) ═══════
  startBGM() {
    if (!this.enabled || this._bgmOn) return;
    this._bgmOn = true;
    const ctx = this.ctx, t = this._now(), B = SYNTH.BGM;

    // 패드: 근음 + 5도 사인, lowpass, 느린 어택.
    this._padFilter = ctx.createBiquadFilter(); this._padFilter.type = 'lowpass';
    this._padFilter.frequency.setValueAtTime(B.padCutoff, t);
    this._padGain = ctx.createGain(); this._padGain.gain.setValueAtTime(SYNTH.FLOOR, t);
    this._padGain.gain.exponentialRampToValueAtTime(B.padPeak, t + B.padAttack);
    this._padFilter.connect(this._padGain); this._padGain.connect(this._bgmBus);

    this._chordIdx = 0;
    const root = B.roots[0];
    this._padOscs = [];
    for (const mul of [1, B.padFifth]) {
      const o = ctx.createOscillator(); o.type = B.padType;
      o.frequency.setValueAtTime(root * mul, t);
      o.connect(this._padFilter); o.start(t);
      this._padOscs.push({ osc: o, mul });
    }

    // 펄스 버스: 스케줄러가 매 비트 새 노드 생성.
    this._pulseGain = ctx.createGain(); this._pulseGain.gain.value = 1;
    this._pulseGain.connect(this._bgmBus);

    this._nextBeat = t + 0.1;
    this._nextChord = t + B.chordSeconds;
    this._schedTimer = setInterval(() => this._scheduler(), B.schedMs);
    if (this._schedTimer && typeof this._schedTimer.unref === 'function') this._schedTimer.unref(); // node: 프로세스 hang 방지
  }

  // 룩어헤드 스케줄러: 0.12s 앞까지 펄스 예약 + 코드 체인지(§11.2).
  _scheduler() {
    if (!this._bgmOn) return;
    const B = SYNTH.BGM, now = this._now(), horizon = now + B.lookahead;
    // 코드 체인지
    while (now >= this._nextChord) {
      this._chordIdx = (this._chordIdx + 1) % B.roots.length;
      const root = B.roots[this._chordIdx], ct = this._nextChord;
      if (this._padOscs) for (const p of this._padOscs) {
        try { p.osc.frequency.exponentialRampToValueAtTime(root * p.mul, ct + 1.5); } catch (_) {}
      }
      this._nextChord += B.chordSeconds;
    }
    // 펄스 예약
    let guard = 0;
    while (this._nextBeat < horizon && guard++ < 32) {
      this._schedulePulse(this._nextBeat);
      this._nextBeat += 60 / this._bpm;   // 다음 비트부터 현재 BPM 반영
    }
  }

  _schedulePulse(t) {
    if (this.muted) return;
    const ctx = this.ctx, B = SYNTH.BGM;
    const o = ctx.createOscillator(); o.type = B.pulseType;
    o.frequency.setValueAtTime(B.pulseF0, t);
    o.frequency.exponentialRampToValueAtTime(B.pulseF1, t + B.pulseDur);
    const g = ctx.createGain();
    this._env(g.gain, t, 0.006, B.pulseDur, B.pulsePeak);
    o.connect(g); g.connect(this._pulseGain || this._bgmBus);
    o.start(t);
    this._autoStop(o, [o, g], t + B.pulseDur + 0.02);
  }

  stopBGM() {
    if (!this._bgmOn) return;
    this._bgmOn = false;
    if (this._schedTimer) { clearInterval(this._schedTimer); this._schedTimer = null; }
    if (!this.enabled) return;
    const t = this._now(), B = SYNTH.BGM;
    if (this._padGain) {
      try {
        this._padGain.gain.cancelScheduledValues(t);
        this._padGain.gain.setValueAtTime(Math.max(this._padGain.gain.value || B.padPeak, SYNTH.FLOOR), t);
        this._padGain.gain.exponentialRampToValueAtTime(SYNTH.FLOOR, t + B.padRelease);
      } catch (_) {}
    }
    const stopAt = t + B.padRelease + 0.05;
    if (this._padOscs) for (const p of this._padOscs) this._autoStop(p.osc, [p.osc], stopAt);
    if (this._padGain) this._autoStop(null, [this._padGain], stopAt);
    this._padOscs = null; this._padGain = null; this._padFilter = null; this._pulseGain = null;
  }

  // 정리(씬 파기/테스트). 컨텍스트 close 는 선택.
  dispose(close = false) {
    this.stopBGM();
    this._sprayRefs = 0; this.stopSpray();
    if (close && this.enabled && typeof this.ctx.close === 'function') { try { this.ctx.close(); } catch (_) {} }
  }
}

// ── SFX 빌더 테이블(프로토타입에 부착: play() 디스패치) ──
AudioSystem.prototype._SFX = {
  place(t) { this._tone(t, SYNTH.PLACE); },
  upgrade(t) { const U = SYNTH.UPGRADE; for (let i = 0; i < U.notes.length; i++) this._tone(t + i * U.step, { type: U.type, f0: U.notes[i], dur: U.dur, peak: U.peak, attack: U.attack }); },
  spray(t) { const S = SYNTH.SPRAY; this._noiseBurst(t, { filter: 'lowpass', cutoff: S.cutoff, q: S.q, dur: S.burstDur, peak: S.burstPeak }); },
  nodeHit(t) { this._tone(t, SYNTH.NODEHIT); },
  nodeKill(t) {
    const N = SYNTH.NODEKILL;
    this._tone(t, { type: N.type, f0: N.f0, f1: N.f1, dur: N.sweepDur, peak: N.sweepPeak, attack: 0.005, cutoff: N.cutoff });
    this._noiseBurst(t, { filter: 'lowpass', cutoff: N.noiseCut, dur: N.noiseDur, peak: N.noisePeak });
  },
  backdraftWarn(t) {
    const B = SYNTH.BACKDRAFT;
    for (let i = 0; i < B.blips; i++) this._tone(t + i * (B.on + B.gap), { type: B.type, f0: B.freq, dur: B.on, peak: B.peak, attack: 0.004, cutoff: B.cutoff });
  },
  explosion(t) {
    const E = SYNTH.EXPLOSION;
    this._noiseBurst(t, { filter: 'lowpass', cutoff: E.cutoff, dur: E.dur, peak: E.peak, attack: E.attack });
    this._tone(t, { type: 'sine', f0: E.punchF0, f1: E.punchF1, dur: E.punchDur, peak: E.punchPeak, attack: 0.004 }); // 저음 펀치
  },
  arc(t) {
    const A = SYNTH.ARC, ctx = this.ctx;
    const osc = ctx.createOscillator(); osc.type = A.type;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.setValueAtTime(A.bp, t); this._setParam(bp.Q, A.q, t);
    const g = ctx.createGain(); this._env(g.gain, t, 0.004, A.dur, A.peak);
    // 랜덤 주파수 지터(매 jitStep 마다 setValueAtTime) — 지직.
    let jt = t; osc.frequency.setValueAtTime(A.fBase, t);
    while (jt < t + A.dur) { osc.frequency.setValueAtTime(A.fBase + Math.random() * A.fJit, jt); jt += A.jitStep; }
    osc.connect(bp); bp.connect(g); g.connect(this._sfxBus);
    osc.start(t); this._autoStop(osc, [osc, bp, g], t + A.dur + 0.02);
  },
  waveClear(t) { const W = SYNTH.WAVECLEAR; for (const f of W.notes) this._tone(t, { type: W.type, f0: f, dur: W.dur, peak: W.peak, attack: W.attack }); },
  coreHit(t) { const C = SYNTH.COREHIT; for (const f of C.notes) this._tone(t, { type: C.type, f0: f, dur: C.dur, peak: C.peak, attack: C.attack, cutoff: C.cutoff }); },
  intervention(t) {
    const I = SYNTH.INTERVENTION, ctx = this.ctx;
    const src = ctx.createBufferSource(); src.buffer = this._noiseBuffer();
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass';
    bp.frequency.setValueAtTime(I.bpF0, t); bp.frequency.exponentialRampToValueAtTime(I.bpF1, t + I.dur); this._setParam(bp.Q, I.q, t);
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.setValueAtTime(I.hp, t);
    const g = ctx.createGain(); this._env(g.gain, t, I.ramp, I.dur, I.peak);
    src.connect(bp); bp.connect(hp); hp.connect(g); g.connect(this._sfxBus);
    src.start(t); this._autoStop(src, [src, bp, hp, g], t + I.dur + 0.02);
  },
  uiClick(t) { this._tone(t, SYNTH.UICLICK); },
};

// ─────────────────────────────────────────────────────────────
// 자가 테스트 (모의 AudioContext — 12종 노드 그래프 생성 + BGM/뮤트/위기도/분사 루프). 프로덕션 미호출.
// ─────────────────────────────────────────────────────────────
function _mockAudioContext() {
  const created = { osc: 0, gain: 0, biquad: 0, src: 0, comp: 0, buffer: 0, connects: 0 };
  const param = () => ({
    value: 1,
    setValueAtTime() { return this; }, linearRampToValueAtTime() { return this; },
    exponentialRampToValueAtTime() { return this; }, setTargetAtTime() { return this; },
    cancelScheduledValues() { return this; },
  });
  const node = (kind) => ({
    _kind: kind, type: '', buffer: null, loop: false, onended: null,
    frequency: param(), gain: param(), Q: param(), detune: param(),
    threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(),
    connect() { created.connects++; return this; }, disconnect() {}, start() {}, stop() {},
  });
  return {
    _created: created, currentTime: 0, sampleRate: 44100, state: 'running',
    destination: node('destination'),
    createOscillator() { created.osc++; return node('osc'); },
    createGain() { created.gain++; return node('gain'); },
    createBiquadFilter() { created.biquad++; return node('biquad'); },
    createBufferSource() { created.src++; return node('bufsrc'); },
    createDynamicsCompressor() { created.comp++; return node('comp'); },
    createBuffer(_ch, len) { created.buffer++; return { getChannelData() { return new Float32Array(len); } }; },
    resume() { this.state = 'running'; return Promise.resolve(); },
    suspend() { this.state = 'suspended'; return Promise.resolve(); },
    close() { this.state = 'closed'; return Promise.resolve(); },
  };
}

export function selfTest() {
  const checks = [];
  const ok = (name, cond, msg) => checks.push({ name, ok: !!cond, msg: cond ? '' : (msg || 'assert failed') });

  // (0) 헤드리스 안전(컨텍스트 없음) — 전 메서드 무해.
  {
    const a = new AudioSystem({ AudioContextClass: null });
    let threw = false;
    try { a.init(); a.play('place'); a.startBGM(); a.setCrisis(0.5); a.startSpray(); a.stopSpray(); a.stopBGM(); } catch (_) { threw = true; }
    ok('headless no throw', !threw);
    ok('headless disabled', a.enabled === false);
    ok('headless mute tracked', a.setMute(true) === true && a.muted === true);
  }

  // (1) 모의 컨텍스트 — 12종 SFX 각각 노드 생성(그래프) 검증.
  const mock = _mockAudioContext();
  const a = new AudioSystem({ context: mock });
  ok('enabled with ctx', a.enabled === true);
  ok('master chain built', mock._created.gain >= 3 && mock._created.comp === 1);
  a.init();
  ok('resumed on init', mock.state === 'running');

  ok('SFX_NAMES count 12', SFX_NAMES.length === 12);
  const before = { ...mock._created };
  for (const name of SFX_NAMES) {
    const pre = mock._created.osc + mock._created.src;
    a.play(name);
    const post = mock._created.osc + mock._created.src;
    ok(`sfx ${name} builds source node(s)`, post > pre, `no source node created for ${name}`);
  }
  ok('total connects grew', mock._created.connects > before.connects);

  // (2) BGM: 패드 osc 2 + 스케줄러 펄스, setCrisis BPM 보간, stop 정리.
  {
    const m2 = _mockAudioContext();
    const b = new AudioSystem({ context: m2 }); b.init();
    const oscBefore = m2._created.osc;
    b.startBGM();
    ok('bgm on', b._bgmOn === true);
    ok('pad 2 oscillators', m2._created.osc - oscBefore >= 2, `got ${m2._created.osc - oscBefore}`);
    // 시간 진행 시뮬 → 스케줄러가 펄스 예약
    m2.currentTime = 2.0; b._scheduler();
    ok('pulse scheduled', m2._created.osc - oscBefore > 2);
    ok('crisis0 bpm60', (b.setCrisis(0), Math.abs(b._bpm - 60) < 1e-6));
    ok('crisis1 bpm110', (b.setCrisis(1), Math.abs(b._bpm - 110) < 1e-6));
    ok('crisis0.5 bpm85', (b.setCrisis(0.5), Math.abs(b._bpm - 85) < 1e-6));
    b.stopBGM();
    ok('bgm off + timer cleared', b._bgmOn === false && b._schedTimer === null);
  }

  // (3) 분사 루프: ref-count start/stop, 루프 소스 1개만.
  {
    const m3 = _mockAudioContext();
    const c = new AudioSystem({ context: m3 }); c.init();
    const srcBefore = m3._created.src;
    c.startSpray(); c.startSpray();  // 2 드론 → 루프 1개
    ok('spray refs=2', c._sprayRefs === 2);
    ok('spray single loop source', m3._created.src - srcBefore === 1, `got ${m3._created.src - srcBefore}`);
    c.stopSpray();
    ok('spray still on (ref1)', c._sprayNode !== null);
    c.stopSpray();
    ok('spray stopped (ref0)', c._sprayNode === null && c._sprayRefs === 0);
  }

  // (4) 뮤트 시 play no-op(소스 미생성).
  {
    const m4 = _mockAudioContext();
    const d = new AudioSystem({ context: m4 }); d.init(); d.setMute(true);
    const s0 = m4._created.osc + m4._created.src;
    d.play('explosion'); d.play('place');
    ok('muted play produces no source', (m4._created.osc + m4._created.src) === s0);
  }

  const failed = checks.filter(c => !c.ok);
  return { name: 'audio', passed: checks.length - failed.length, failed: failed.length, checks };
}

if (typeof window !== 'undefined') window.__testAudio = selfTest;
