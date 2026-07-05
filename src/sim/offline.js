// sim/offline.js — 오프라인 압축 연산 (§7.2 수식 근사 — 실시간 시뮬 금지).
// 담당 지시서: §7.1~7.2. 해석 결정: D-010-7·8·9 (가중치/상한/전소), D-020-5·7 (업그레이드 배선).
// 계약: PLAN.md §B6. 순수 함수 — 랜덤은 input.seed로 생성한 시드 RNG만 (Math.random 금지, 재현성).
// 수치는 data/balance.js OFFLINE / DRONES / PRESTIGE, config.js 참조 (매직 넘버 금지).

import { OFFLINE, DRONES, PRESTIGE, PROCGEN } from '../data/balance.js';
import { RNG } from '../core/rng.js';

// §7.2 "보상 절반" — 부분 피해 시 보상 계수. 지시서 원문 텍스트 상수 (balance.js 미정의 → 로컬).
// balance.js OFFLINE.PARTIAL_REWARD_FACTOR 승격 완료 [D-021].
const PARTIAL_REWARD_FACTOR = OFFLINE.PARTIAL_REWARD_FACTOR;

// ── 드론 계열 출력 업그레이드 배율 (D-020-5) ───────────────────
// douserPow/wardenPow/oraclePow/shepherdPow 단계당 effect(=0.06) 곱.
function seriesPowerMult(type, upgrades) {
  const key = type + 'Pow';
  const spec = PRESTIGE.UPGRADES[key];
  if (!spec) return 1;
  const lv = (upgrades && upgrades[key]) || 0;
  return 1 + spec.effect * lv;
}

// ── 드론 오프라인 방어 가중치 (D-010-7) ────────────────────────
// douser = dps + ext, warden = hold × 0.3, oracle = 10(고정), shepherd = recover × 2.
// 레벨/분기 스펙 반영: 분기 지정 시 분기값, 분기에 없는 스탯은 Lv3 값 폴백 (D-015-5 문법).
// 계열 출력 업그레이드는 D-020-5가 지정한 주 스탯에만 곱한다:
//   douser dps·ext / warden hold / shepherd recover → 곱. oracle은 vision·rangeBuff만 대상이므로
//   오프라인 고정 가중치(10)에는 무영향 (D-020-5 문언 준수).
function droneWeight(d, upgrades) {
  const spec = DRONES[d.type];
  if (!spec) return 0;
  const lvIdx = Math.max(0, Math.min(2, (d.lv || 1) - 1));
  const lv = spec.levels[lvIdx];
  const branch = d.branch === 'A' ? spec.branchA : d.branch === 'B' ? spec.branchB : null;
  const m = seriesPowerMult(d.type, upgrades);
  switch (d.type) {
    case 'douser': {
      const dps = branch ? branch.dps : lv.dps;
      const ext = branch ? branch.ext : lv.ext;
      return (dps + ext) * m;
    }
    case 'warden': {
      const hold = branch ? (branch.hold != null ? branch.hold : spec.levels[2].hold) : lv.hold;
      return hold * OFFLINE.WARDEN_WEIGHT * m;
    }
    case 'oracle':
      return OFFLINE.ORACLE_WEIGHT; // 고정 10 — oraclePow 무영향 (상단 주석)
    case 'shepherd': {
      const recover = branch ? (branch.recover != null ? branch.recover : spec.levels[2].recover) : lv.recover;
      return recover * OFFLINE.SHEPHERD_WEIGHT * m;
    }
    default:
      return 0;
  }
}

// ── 커버리지용 드론 유효 사거리 ────────────────────────────────
// douser/shepherd = range, warden = 십자 팔길이 floor(len/2), oracle = vision.
// (오프라인 근사이므로 ORACLE rangeBuff 등 드론 간 버프는 미반영 — 각자 기본 사거리)
function effectiveRange(d) {
  const spec = DRONES[d.type];
  if (!spec) return 0;
  const lvIdx = Math.max(0, Math.min(2, (d.lv || 1) - 1));
  const lv = spec.levels[lvIdx];
  const branch = d.branch === 'A' ? spec.branchA : d.branch === 'B' ? spec.branchB : null;
  switch (d.type) {
    case 'douser':
    case 'shepherd':
      return branch && branch.range != null ? branch.range : lv.range;
    case 'warden': {
      const len = branch && branch.len != null ? branch.len : lv.len;
      return Math.floor(len / 2);
    }
    case 'oracle':
      return branch && branch.vision != null ? branch.vision : lv.vision;
    default:
      return 0;
  }
}

// ── 배치 커버리지 계수 (§7.2) ──────────────────────────────────
// 코어 4방위(N/E/S/W, 3×3 코어 경계 바로 바깥 타일) 중 드론 사거리가 닿는 방위 수 / 4 × 0.5 + 0.5.
function coverageFactor(drones, core) {
  const cx = core.cx | 0, cy = core.cy | 0;
  const anchors = [
    [cx, cy - 2], // N
    [cx + 2, cy], // E
    [cx, cy + 2], // S
    [cx - 2, cy], // W
  ];
  let reached = 0;
  for (let a = 0; a < anchors.length; a++) {
    const ax = anchors[a][0], ay = anchors[a][1];
    for (let k = 0; k < drones.length; k++) {
      const d = drones[k];
      const r = effectiveRange(d);
      if (Math.hypot(d.x - ax, d.y - ay) <= r) { reached++; break; }
    }
  }
  return (reached / 4) * OFFLINE.COVERAGE_SCALE + OFFLINE.COVERAGE_BASE;
}

// ── 외곽 프레임 좌표 목록 (그리드 테두리 1링) ──────────────────
function outerFrame(w, h) {
  const tiles = [];
  for (let x = 0; x < w; x++) { tiles.push([x, 0]); tiles.push([x, h - 1]); }
  for (let y = 1; y < h - 1; y++) { tiles.push([0, y]); tiles.push([w - 1, y]); }
  return tiles;
}

// ── 부분 피해 외곽 전소 타일 선정 (D-010-9) ────────────────────
// 전소 수 = (W-D)/W 비례로 [PARTIAL_BURN_MIN, PARTIAL_BURN_MAX] 매핑, 시드 rng로 좌표 선택.
function pickOuterBurn(W, D, gridW, gridH, rng) {
  const severity = (W - D) / W;                    // 부분 구간: (0, 1-PARTIAL_AT]
  const maxSeverity = 1 - OFFLINE.PARTIAL_AT;       // 0.4 — 전소 수가 5~40 전 범위를 쓰도록 정규화
  const t = Math.max(0, Math.min(1, severity / maxSeverity));
  let count = Math.round(
    OFFLINE.PARTIAL_BURN_MIN + t * (OFFLINE.PARTIAL_BURN_MAX - OFFLINE.PARTIAL_BURN_MIN)
  );
  const frame = outerFrame(gridW, gridH);
  count = Math.min(count, frame.length);
  const shuffled = rng.shuffle(frame);             // 시드 rng — 원본 불변, 결정론
  return shuffled.slice(0, count);
}

// ── §7.2 압축 연산 본체 (계약 B6) ──────────────────────────────
export function simulateOffline(input) {
  const {
    elapsedSec = 0,
    wave = 1,
    drones = [],
    core = { cx: 0, cy: 0 },
    gridW = PROCGEN.W,
    gridH = PROCGEN.H,
    seed = 0,
    upgrades = {},
  } = input || {};

  const rng = new RNG(seed >>> 0);

  // T(시간) = min(elapsedSec/3600, CAP_H)  — 24h 캡
  const T = Math.min(elapsedSec / 3600, OFFLINE.CAP_H);
  const coef = OFFLINE.difficultyCoef(wave);

  // 방어력 D = Σ(드론 가중치) × 커버리지 × (1 + 0.08×offlineProto)
  const coverage = coverageFactor(drones, core);
  const protoMult = 1 + PRESTIGE.UPGRADES.offlineProto.effect * (upgrades.offlineProto || 0);
  let sumWeights = 0;
  for (let k = 0; k < drones.length; k++) sumWeights += droneWeight(drones[k], upgrades);
  const D = sumWeights * coverage * protoMult;

  // 위협량 W = T × 난이도계수 × rng(0.85~1.15)   (rng 소비 1회 — 결정론 순서 고정)
  const rngVar = rng.range(OFFLINE.RNG_MIN, OFFLINE.RNG_MAX);
  const W = T * coef * rngVar;

  // 발화 이벤트 수 (리포트 표시용, 결정론 — rng 미사용)
  const events = Math.ceil(T * coef);

  // RF 상한 (D-010-8): floor(0.6 × wave^1.4×10). wave^1.4×10 = PRESTIGE.rf 기저(단일 진실원 참조).
  const rfCap = Math.floor(OFFLINE.RF_CAP_RATIO * PRESTIGE.rf(wave, 0));

  let outcome, credits, rf;
  let burnedTiles = [];

  if (D >= W) {
    // 방어 성공: 자원 = W×2, 복구기금 소량 = floor(W)
    outcome = 'success';
    credits = W * OFFLINE.SUCCESS_REWARD_MULT;
    rf = OFFLINE.RF_ON_SUCCESS(W);
  } else if (D >= W * OFFLINE.PARTIAL_AT) {
    // 부분 피해: 보상 절반, 외곽 타일 일부 전소
    outcome = 'partial';
    credits = W * OFFLINE.SUCCESS_REWARD_MULT * PARTIAL_REWARD_FACTOR;
    rf = Math.floor(OFFLINE.RF_ON_SUCCESS(W) * PARTIAL_REWARD_FACTOR);
    burnedTiles = pickOuterBurn(W, D, gridW, gridH, rng);
  } else {
    // 방어선 붕괴: 보상 없음 (세션 종료 → RF 정산은 호출측)
    outcome = 'collapse';
    credits = 0;
    rf = 0;
  }

  rf = Math.min(rf, rfCap);

  return {
    outcome,
    credits,
    rf,
    burnedTiles,
    hours: T,       // 압축 시뮬이 실제 처리한 시간 (24h 캡). 실부재 시간은 호출측이 elapsedSec로 표시.
    events,         // 발화 이벤트 수 (리포트용)
    defense: D,     // 방어력 D
    threat: W,      // 위협량 W
  };
}

// ─────────────────────────────────────────────────────────────
// 자가 테스트 (§B6 검증) — 가드 필수, 프로덕션 미호출. window.__testOffline()
// 완료 판정: (a)3분기×시간 (b)커버리지 0.5~1.0 경계 (c)rf 상한 (d)재현성 (e)24h 캡
// ─────────────────────────────────────────────────────────────
export function selfTest() {
  const checks = [];
  const ok = (name, cond, msg) => checks.push({ name, ok: !!cond, msg: cond ? '' : (msg || 'assert failed') });
  const CORE = { cx: 14, cy: 8 };
  const HR = 3600;

  const douser = (lv, x, y, branch = null) => ({ type: 'douser', lv, branch, x, y });
  const warden = (lv, x, y, branch = null) => ({ type: 'warden', lv, branch, x, y });

  // ── (a) 3분기 × 대표 시간 ──────────────────────────────────
  // 강방어 → 성공 (드론 다수, D >> W). 1h/12h/24h 전부 성공 유지.
  {
    const strong = [douser(3, 14, 8), douser(3, 14, 8), douser(3, 14, 8)]; // 커버리지 1.0, ΣW=111
    for (const hrs of [1, 12, 24]) {
      const r = simulateOffline({ elapsedSec: hrs * HR, wave: 30, drones: strong, core: CORE, gridW: 28, gridH: 16, seed: 7 });
      ok(`strong defense success @${hrs}h`, r.outcome === 'success', `outcome=${r.outcome} D=${r.defense.toFixed(1)} W=${r.threat.toFixed(1)}`);
      ok(`success credits = W×2 @${hrs}h`, Math.abs(r.credits - r.threat * OFFLINE.SUCCESS_REWARD_MULT) < 1e-6);
      ok(`success no burn tiles @${hrs}h`, r.burnedTiles.length === 0);
    }
  }
  // 중간 방어 → 부분 피해. D=58 (douser Lv3 + warden Lv3, 커버리지 1.0), W∈[69.4,93.8] @wave30/24h.
  {
    const mid = [douser(3, 14, 8), warden(3, 14, 8)]; // ΣW = 37 + 70×0.3 = 58
    const r = simulateOffline({ elapsedSec: 24 * HR, wave: 30, drones: mid, core: CORE, gridW: 28, gridH: 16, seed: 11 });
    ok('mid defense partial', r.outcome === 'partial', `outcome=${r.outcome} D=${r.defense.toFixed(2)} W=${r.threat.toFixed(2)}`);
    ok('partial credits = W (보상 절반)', Math.abs(r.credits - r.threat) < 1e-6, `credits=${r.credits.toFixed(2)} W=${r.threat.toFixed(2)}`);
    ok('partial burn count in [5,40]', r.burnedTiles.length >= OFFLINE.PARTIAL_BURN_MIN && r.burnedTiles.length <= OFFLINE.PARTIAL_BURN_MAX, `n=${r.burnedTiles.length}`);
    const onFrame = r.burnedTiles.every(([x, y]) => x === 0 || x === 27 || y === 0 || y === 15);
    ok('partial burn tiles on outer frame', onFrame);
    const uniq = new Set(r.burnedTiles.map(([x, y]) => x + ',' + y));
    ok('partial burn tiles distinct', uniq.size === r.burnedTiles.length);
  }
  // 무방어 → 붕괴. drones=[] → D=0.
  {
    for (const hrs of [1, 12, 24]) {
      const r = simulateOffline({ elapsedSec: hrs * HR, wave: 30, drones: [], core: CORE, gridW: 28, gridH: 16, seed: 3 });
      ok(`no defense collapse @${hrs}h`, r.outcome === 'collapse' && r.credits === 0 && r.rf === 0, `outcome=${r.outcome} D=${r.defense}`);
      ok(`collapse no burn tiles @${hrs}h`, r.burnedTiles.length === 0);
    }
  }

  // ── (b) 커버리지 0.5~1.0 경계 (defense = ΣW × coverage, proto=1) ──
  {
    // 0.5: 코어에서 먼 곳 → 0방위 도달. douser Lv1 ΣW=14 → D=7.0
    const r0 = simulateOffline({ elapsedSec: HR, wave: 1, drones: [douser(1, 0, 0)], core: CORE, gridW: 28, gridH: 16, seed: 1 });
    ok('coverage 0.5 (0 dirs)', Math.abs(r0.defense - 14 * 0.5) < 1e-6, `D=${r0.defense}`);
    // 1.0: 코어 중심 douser Lv3(사거리 4.5) → 4방위 도달. ΣW=37 → D=37
    const r1 = simulateOffline({ elapsedSec: HR, wave: 1, drones: [douser(3, 14, 8)], core: CORE, gridW: 28, gridH: 16, seed: 1 });
    ok('coverage 1.0 (4 dirs)', Math.abs(r1.defense - 37 * 1.0) < 1e-6, `D=${r1.defense}`);
    // 0.75: douser Lv1(사거리 3.5) @(16,6) → N·E만 도달(2방위). ΣW=14 → D=10.5
    const r2 = simulateOffline({ elapsedSec: HR, wave: 1, drones: [douser(1, 16, 6)], core: CORE, gridW: 28, gridH: 16, seed: 1 });
    ok('coverage 0.75 (2 dirs)', Math.abs(r2.defense - 14 * 0.75) < 1e-6, `D=${r2.defense}`);
  }

  // ── (c) rf 상한 작동 ──────────────────────────────────────
  // wave=1 → rfCap = floor(0.6 × floor(1^1.4×10)) = floor(0.6×10) = 6. 24h 성공이면 floor(W)≈25 > 6 → 캡.
  {
    const strong = [douser(3, 14, 8), douser(3, 14, 8), douser(3, 14, 8)];
    const r = simulateOffline({ elapsedSec: 24 * HR, wave: 1, drones: strong, core: CORE, gridW: 28, gridH: 16, seed: 5 });
    const cap = Math.floor(OFFLINE.RF_CAP_RATIO * PRESTIGE.rf(1, 0));
    ok('rf cap value = 6 @wave1', cap === 6, `cap=${cap}`);
    ok('rf clamped to cap', r.outcome === 'success' && r.rf === cap, `rf=${r.rf} cap=${cap} outcome=${r.outcome}`);
    ok('rf cap actually engaged (floor(W) > cap)', Math.floor(r.threat) > cap, `floorW=${Math.floor(r.threat)} cap=${cap}`);
  }

  // ── (d) 같은 입력+시드 = 같은 결과 ────────────────────────
  {
    const inp = { elapsedSec: 24 * HR, wave: 30, drones: [douser(3, 14, 8), warden(3, 14, 8)], core: CORE, gridW: 28, gridH: 16, seed: 99 };
    const a = simulateOffline(inp);
    const b = simulateOffline(inp);
    ok('same input+seed → identical result', JSON.stringify(a) === JSON.stringify(b));
    const c = simulateOffline({ ...inp, seed: 100 }); // 다른 시드 → 다른 W 변동
    ok('different seed → different threat', a.threat !== c.threat, `a=${a.threat} c=${c.threat}`);
  }

  // ── (e) 24h 캡 ────────────────────────────────────────────
  {
    const base = { wave: 10, drones: [douser(3, 14, 8)], core: CORE, gridW: 28, gridH: 16, seed: 42 };
    const cap = simulateOffline({ ...base, elapsedSec: 24 * HR });
    const over = simulateOffline({ ...base, elapsedSec: 100 * HR });
    ok('hours capped at 24', Math.abs(cap.hours - OFFLINE.CAP_H) < 1e-9 && Math.abs(over.hours - OFFLINE.CAP_H) < 1e-9, `cap=${cap.hours} over=${over.hours}`);
    ok('24h and 100h identical (capped)', JSON.stringify(cap) === JSON.stringify(over));
    const under = simulateOffline({ ...base, elapsedSec: 12 * HR });
    ok('12h under cap', Math.abs(under.hours - 12) < 1e-9, `hours=${under.hours}`);
    // events 결정론 확인 (ceil(T×coef), coef=1+10×0.08=1.8)
    ok('events deterministic ceil(T×coef)', under.events === Math.ceil(12 * OFFLINE.difficultyCoef(10)), `events=${under.events}`);
  }

  const failed = checks.filter(c => !c.ok);
  return { name: 'offline', passed: checks.length - failed.length, failed: failed.length, checks };
}

if (typeof window !== 'undefined') window.__testOffline = selfTest;
