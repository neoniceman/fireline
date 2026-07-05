// sim/wind.js — 바람 시스템 (8방위) + 확산 배수(multiplier)
// 담당 지시서: §4.5 바람 / §4.2 windMul (일치 1.6 / 수직 1.0 / 역방향 0.5)
// 결정: D-005 — "일치" 판정 = 정규화 바람벡터 · 4방향 전달벡터의 내적 부호.
// 계약: PLAN.md §B3. 수치는 data/balance.js 참조.

import { FIRE } from '../data/balance.js';

// 8방위, 시계방향 (N→NE→E→SE→S→SW→W→NW). y+ 아래 방향.
export const WIND_DIRS = [
  { name: 'N', dx: 0, dy: -1 },
  { name: 'NE', dx: 1, dy: -1 },
  { name: 'E', dx: 1, dy: 0 },
  { name: 'SE', dx: 1, dy: 1 },
  { name: 'S', dx: 0, dy: 1 },
  { name: 'SW', dx: -1, dy: 1 },
  { name: 'W', dx: -1, dy: 0 },
  { name: 'NW', dx: -1, dy: -1 },
];

const EPS = 1e-9;

export class Wind {
  constructor(dir = 0) { this.dir = ((dir % 8) + 8) % 8; }

  set(d) { this.dir = ((d % 8) + 8) % 8; }

  randomize(rng) { this.dir = rng.int(0, 7); } // int 양끝 포함 (계약 B1)

  // 정규화 바람 벡터 (대각은 1/√2). 열이 "흐르는" 방향.
  vec() {
    const d = WIND_DIRS[this.dir];
    const len = Math.hypot(d.dx, d.dy) || 1;
    return { dx: d.dx / len, dy: d.dy / len };
  }

  // 4방향 전달벡터(dx,dy: 단위 정수) → 배수. D-005: 내적 부호로 판정.
  multiplier(dx, dy) {
    const v = this.vec();
    const dot = v.dx * dx + v.dy * dy;
    if (dot > EPS) return FIRE.WIND_WITH;    // 일치 1.6
    if (dot < -EPS) return FIRE.WIND_AGAINST; // 역방향 0.5
    return FIRE.WIND_CROSS;                    // 수직 1.0
  }
}

// ─────────────────────────────────────────────────────────────
// 자가 테스트 (§ B3 검증) — 가드 필수, 프로덕션 미호출.
// ─────────────────────────────────────────────────────────────
// 테스트 전용 최소 시드 RNG (mulberry32). 프로덕션 랜덤은 core/rng.js만 사용.
function _testRng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)) };
}

export function selfTest() {
  const checks = [];
  const ok = (name, cond, msg) => checks.push({ name, ok: !!cond, msg: cond ? '' : (msg || 'assert failed') });

  // 4방향 단위 전달벡터
  const N = [0, -1], S = [0, 1], E = [1, 0], W = [-1, 0];

  // (a) 북풍(dir 0): N 일치=1.6, S 역방향=0.5, E·W 수직=1.0
  {
    const wnd = new Wind(0);
    ok('N wind → N with', wnd.multiplier(...N) === FIRE.WIND_WITH);
    ok('N wind → S against', wnd.multiplier(...S) === FIRE.WIND_AGAINST);
    ok('N wind → E cross', wnd.multiplier(...E) === FIRE.WIND_CROSS);
    ok('N wind → W cross', wnd.multiplier(...W) === FIRE.WIND_CROSS);
  }

  // (b) 동풍(dir 2): E 일치, W 역방향, N·S 수직
  {
    const wnd = new Wind(2);
    ok('E wind → E with', wnd.multiplier(...E) === FIRE.WIND_WITH);
    ok('E wind → W against', wnd.multiplier(...W) === FIRE.WIND_AGAINST);
    ok('E wind → N cross', wnd.multiplier(...N) === FIRE.WIND_CROSS);
  }

  // (c) 대각 남동풍(SE, dir 3): 인접 2방향(E,S) 모두 1.6, 반대 2방향(N,W) 0.5 (D-005)
  {
    const wnd = new Wind(3);
    ok('SE wind → E with', wnd.multiplier(...E) === FIRE.WIND_WITH);
    ok('SE wind → S with', wnd.multiplier(...S) === FIRE.WIND_WITH);
    ok('SE wind → N against', wnd.multiplier(...N) === FIRE.WIND_AGAINST);
    ok('SE wind → W against', wnd.multiplier(...W) === FIRE.WIND_AGAINST);
  }

  // (d) vec 정규화: 대각 길이 1
  {
    const wnd = new Wind(3); // SE
    const v = wnd.vec();
    ok('SE vec normalized', Math.abs(Math.hypot(v.dx, v.dy) - 1) < 1e-9, `len ${Math.hypot(v.dx, v.dy)}`);
    const wnd2 = new Wind(0);
    const v2 = wnd2.vec();
    ok('N vec = (0,-1)', v2.dx === 0 && v2.dy === -1);
  }

  // (e) set/래핑
  {
    const wnd = new Wind(0);
    wnd.set(10); ok('set wraps mod8', wnd.dir === 2);
    wnd.set(-1); ok('set negative wraps', wnd.dir === 7);
  }

  // (f) randomize 시드 재현성
  {
    const w1 = new Wind(); w1.randomize(_testRng(1234));
    const w2 = new Wind(); w2.randomize(_testRng(1234));
    const w3 = new Wind(); w3.randomize(_testRng(9999));
    ok('randomize same seed → same dir', w1.dir === w2.dir);
    ok('randomize dir in range', w1.dir >= 0 && w1.dir <= 7);
    ok('randomize other seed also in range', w3.dir >= 0 && w3.dir <= 7);
  }

  const failed = checks.filter(c => !c.ok);
  return { name: 'wind', passed: checks.length - failed.length, failed: failed.length, checks };
}

if (typeof window !== 'undefined') window.__testWind = selfTest;
