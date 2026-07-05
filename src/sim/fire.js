// sim/fire.js — 이그니스 확산 시뮬 (게임의 심장). heat/fuel/suppressed/burned 4상태.
// 담당 지시서: §4.1 상태 모델 / §4.2 확산 규칙(매 로직 틱) / §3.2 가스·허브 특성.
// Δheat는 이번 틱 시작 상태 스냅샷 기준 (heatAdd 버퍼) — 순서 의존성 제거.
// 계약: PLAN.md §B4. 수치는 data/balance.js FIRE / TILES 참조 (매직 넘버 금지).

import { FIRE, TILES } from '../data/balance.js';
import { TILE, Grid } from './grid.js';

// 4방향 전달 벡터 (dx,dy). windMul은 이 벡터로 계산 (D-005 내적).
const DIRS = [[0, -1], [0, 1], [1, 0], [-1, 0]];

export class FireSim {
  constructor(grid, wind, rng, opts = {}) {
    this.grid = grid;
    this.wind = wind;
    this.rng = rng;               // M3 백드래프트용 (T1.2 tick에서는 미사용)
    // fireproof 프레스티지 배선 (D-020-5): Δheat의 F(인접타일) 항에 곱. 기본 1 = 기존 동작 불변.
    this._fMul = (opts && opts.fMul != null) ? opts.fMul : 1;

    const n = grid.w * grid.h;
    this._heatAdd = new Float32Array(n);  // 틱당 재사용 누산 버퍼
    this._mask = new Uint8Array(n);       // 이번 틱 발화 마스크(스냅샷)
    this._gasExploded = new Uint8Array(n); // 가스 3×3 폭발 1회 래치
    this._hubLatched = new Uint8Array(n);  // 허브 발화 1회 래치

    // 정적 특수 타일 인덱스 캐시 (가스/허브 위치는 불변)
    this._gasTiles = [];
    this._hubTiles = [];
    for (let y = 0; y < grid.h; y++) {
      for (let x = 0; x < grid.w; x++) {
        const t = grid.type[grid.idx(x, y)];
        if (t === TILE.GAS) this._gasTiles.push(grid.idx(x, y));
        else if (t === TILE.HUB) this._hubTiles.push(grid.idx(x, y));
      }
    }

    this._burning = [];
    this.burningCount = 0;

    // 할당형 콜백 (계약 B4) — 미할당 시 무해.
    this.onGasExplosion = null;  // (x,y)
    this.onBurnout = null;       // (x,y)
    this.onHubIgnited = null;    // (x,y) — 허브 연소 중 1회 래치, 소화 후 재발화 시 재트리거
  }

  // §4.2 확산 규칙 1회 (10tps 기준 수치).
  tick() {
    const g = this.grid;
    const w = g.w, h = g.h, n = w * h;
    const heatAdd = this._heatAdd;
    const mask = this._mask;
    heatAdd.fill(0);
    mask.fill(0);

    const burning = [];

    // ── 패스1: 발화 감지(스냅샷) + 인접 4방향 Δheat 누산 ──
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (g.burned[i]) continue;
        if (g.heat[i] >= FIRE.IGNITION && g.fuel[i] > 0) {
          mask[i] = 1;
          burning.push({ x, y, i });
          for (let d = 0; d < 4; d++) {
            const dx = DIRS[d][0], dy = DIRS[d][1];
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
            const ni = ny * w + nx;
            if (g.burned[ni]) continue;                 // 전소 타일 영구 불연
            const F = TILES[g.type[ni]].F;
            if (F === 0) continue;                        // 수변 등 불연 (천연 방화선, fMul 무관)
            // Δheat = SPREAD_BASE × F(인접) × fMul(fireproof) × windMul × (1 - suppressed/120)
            const windMul = this.wind.multiplier(dx, dy);
            const suppFac = Math.max(0, 1 - g.suppressed[ni] / FIRE.SUPP_DIVISOR);
            heatAdd[ni] += FIRE.SPREAD_BASE * F * this._fMul * windMul * suppFac;
          }
        }
      }
    }

    // ── 패스2: 발화 타일 자기효과 + 가스/허브 이벤트 ──
    for (let k = 0; k < burning.length; k++) {
      const { x, y, i } = burning[k];
      g.fuel[i] -= FIRE.BURN_RATE;                       // 연료 소모
      if (g.fuel[i] <= 0) {                              // 전소 → burned, heat 0, 영구 불연
        g.fuel[i] = 0;
        g.burned[i] = 1;
        g.heat[i] = 0;
        if (this.onBurnout) this.onBurnout(x, y);
      } else {
        g.heat[i] = FIRE.HEAT_MAX;                        // heat 100 유지
      }
      // 가스시설 발화 순간 3×3 즉시 점화 1회
      if (g.type[i] === TILE.GAS && !this._gasExploded[i]) {
        this._gasExploded[i] = 1;
        this._explodeGas(x, y);
        if (this.onGasExplosion) this.onGasExplosion(x, y);
      }
      // 허브 발화 래치
      if (g.type[i] === TILE.HUB && !this._hubLatched[i]) {
        this._hubLatched[i] = 1;
        if (this.onHubIgnited) this.onHubIgnited(x, y);
      }
    }

    // 허브 래치 리셋: 이번 틱 미발화 → 다음 재발화 시 재트리거 허용
    for (let k = 0; k < this._hubTiles.length; k++) {
      const hi = this._hubTiles[k];
      if (!mask[hi]) this._hubLatched[hi] = 0;
    }

    // ── 패스3: 누산 Δheat 적용 (전소 타일 heat 0 고정) ──
    for (let i = 0; i < n; i++) {
      if (g.burned[i]) { g.heat[i] = 0; continue; }
      if (heatAdd[i] > 0) {
        const nh = g.heat[i] + heatAdd[i];
        g.heat[i] = nh > FIRE.HEAT_MAX ? FIRE.HEAT_MAX : nh;
      }
    }

    // ── 패스4: suppressed 자연 감소(전 타일, 0 하한) ──
    for (let i = 0; i < n; i++) {
      if (g.suppressed[i] > 0) {
        const s = g.suppressed[i] - FIRE.SUPP_DECAY;
        g.suppressed[i] = s < 0 ? 0 : s;
      }
    }

    // 발화 리스트/카운트 갱신
    this._burning = burning.map(b => ({ x: b.x, y: b.y }));
    this.burningCount = burning.length;
  }

  // 가스 폭발: explodeSize×explodeSize 즉시 heat 100 (전소 타일 제외).
  _explodeGas(cx, cy) {
    const g = this.grid;
    const half = (TILES[TILE.GAS].explodeSize - 1) / 2;
    for (let dy = -half; dy <= half; dy++) {
      for (let dx = -half; dx <= half; dx++) {
        const x = cx + dx, y = cy + dy;
        if (!g.inBounds(x, y)) continue;
        const i = g.idx(x, y);
        if (g.burned[i]) continue;
        g.heat[i] = FIRE.HEAT_MAX;
      }
    }
  }

  // 외부 점화 (화점 heat 강제, 아크, 디버그). 전소 타일은 무시(영구 불연).
  ignite(x, y, heat = FIRE.HEAT_MAX) {
    const g = this.grid;
    if (!g.inBounds(x, y)) return;
    const i = g.idx(x, y);
    if (g.burned[i]) return;
    g.heat[i] = heat > FIRE.HEAT_MAX ? FIRE.HEAT_MAX : heat;
  }

  // 외부 열원 가산 (화점 오라·M4 보스). heat = min(HEAT_MAX, heat+amount).
  // 가드: 전소 타일(영구 불연) + 불연 타일(F===0 수변, §3.2 천연 방화선) 무시 [D-013-2].
  addHeat(x, y, amount) {
    const g = this.grid;
    if (!g.inBounds(x, y)) return;
    const i = g.idx(x, y);
    if (g.burned[i]) return;
    if (TILES[g.type[i]].F === 0) return;
    const nh = g.heat[i] + amount;
    g.heat[i] = nh > FIRE.HEAT_MAX ? FIRE.HEAT_MAX : nh;
  }

  addSuppressant(x, y, amount) {
    const g = this.grid;
    if (!g.inBounds(x, y)) return;
    const i = g.idx(x, y);
    g.suppressed[i] = Math.min(FIRE.SUPP_MAX, g.suppressed[i] + amount);
  }

  ensureSuppression(x, y, min) {
    const g = this.grid;
    if (!g.inBounds(x, y)) return;
    const i = g.idx(x, y);
    if (g.suppressed[i] < min) g.suppressed[i] = min;
  }

  isBurning(x, y) {
    const g = this.grid;
    if (!g.inBounds(x, y)) return false;
    const i = g.idx(x, y);
    return g.heat[i] >= FIRE.IGNITION && g.fuel[i] > 0 && g.burned[i] === 0;
  }

  burningTiles() { return this._burning; }

  clearAllHeat() {
    this.grid.heat.fill(0);
    this._hubLatched.fill(0);
    this._burning = [];
    this.burningCount = 0;
  }
}

// ─────────────────────────────────────────────────────────────
// 자가 테스트 (§ B4 검증) — 가드 필수, 프로덕션 미호출.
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

// 임의 wind import (테스트 국소) — 순환참조 피하려 동적 import 대신 최소 목 사용.
function _mkWind(dir) {
  // wind.js와 동일한 정규화·내적 규칙을 테스트에서 사용 (계약 B3 준수 확인은 wind.selfTest 담당).
  const DIRS8 = [
    { dx: 0, dy: -1 }, { dx: 1, dy: -1 }, { dx: 1, dy: 0 }, { dx: 1, dy: 1 },
    { dx: 0, dy: 1 }, { dx: -1, dy: 1 }, { dx: -1, dy: 0 }, { dx: -1, dy: -1 },
  ];
  return {
    dir,
    vec() { const d = DIRS8[this.dir]; const l = Math.hypot(d.dx, d.dy) || 1; return { dx: d.dx / l, dy: d.dy / l }; },
    multiplier(dx, dy) {
      const v = this.vec(); const dot = v.dx * dx + v.dy * dy;
      if (dot > 1e-9) return FIRE.WIND_WITH;
      if (dot < -1e-9) return FIRE.WIND_AGAINST;
      return FIRE.WIND_CROSS;
    },
  };
}

function _fill(grid, type) {
  for (let y = 0; y < grid.h; y++) for (let x = 0; x < grid.w; x++) grid.setType(x, y, type);
}

export function selfTest() {
  const checks = [];
  const ok = (name, cond, msg) => checks.push({ name, ok: !!cond, msg: cond ? '' : (msg || 'assert failed') });

  // (a) 바람 방향 확산이 역방향보다 뚜렷이 빠름 (동풍) ──
  {
    const g = new Grid(21, 3);
    _fill(g, TILE.LOW);
    for (let x = 0; x < 21; x++) { g.setType(x, 0, TILE.WATER); g.setType(x, 2, TILE.WATER); } // 상하 차단
    const sim = new FireSim(g, _mkWind(2), null); // 동풍
    sim.ignite(10, 1, 100);
    for (let t = 0; t < 60; t++) sim.tick();
    let east = 0, west = 0;
    for (let x = 0; x < 21; x++) {
      const i = g.idx(x, 1);
      const lit = g.heat[i] >= FIRE.IGNITION || g.burned[i] === 1;
      if (!lit) continue;
      if (x > 10) east++; else if (x < 10) west++;
    }
    ok('wind spreads downwind faster', east > west, `east=${east} west=${west}`);
    ok('wind downwind spread present', east >= 1, `east=${east}`);
  }

  // (b) 수변 차단 ──
  {
    const g = new Grid(3, 1);
    g.setType(0, 0, TILE.LOW); g.setType(1, 0, TILE.WATER); g.setType(2, 0, TILE.LOW);
    const sim = new FireSim(g, _mkWind(0), null);
    sim.ignite(0, 0, 100);
    for (let t = 0; t < 100; t++) sim.tick();
    ok('water never ignites', g.heat[g.idx(1, 0)] === 0, `water heat ${g.heat[g.idx(1, 0)]}`);
    ok('tile beyond water blocked', g.heat[g.idx(2, 0)] === 0 && g.burned[g.idx(2, 0)] === 0,
      `beyond heat ${g.heat[g.idx(2, 0)]}`);
  }

  // (c) suppressed 억제 + 자연 감소 ──
  {
    const g = new Grid(3, 1);
    _fill(g, TILE.LOW);
    const sim = new FireSim(g, _mkWind(0), null); // N풍 → E/W 모두 CROSS 대칭
    sim.ignite(1, 0, 100);
    for (let t = 0; t < 40; t++) { sim.ensureSuppression(0, 0, FIRE.SUPP_MAX); sim.tick(); }
    const supp = g.heat[g.idx(0, 0)], free = g.heat[g.idx(2, 0)];
    ok('suppressed neighbor colder than free', free > supp, `free=${free.toFixed(2)} supp=${supp.toFixed(2)}`);
  }
  {
    const g = new Grid(2, 1);
    _fill(g, TILE.LOW);
    const sim = new FireSim(g, _mkWind(0), null);
    sim.addSuppressant(0, 0, FIRE.SUPP_MAX);
    sim.tick();
    ok('suppressed decays 0.4/tick', Math.abs(g.suppressed[g.idx(0, 0)] - (FIRE.SUPP_MAX - FIRE.SUPP_DECAY)) < 1e-4,
      `got ${g.suppressed[g.idx(0, 0)]}`); // Float32 저장 오차 허용
  }

  // (d) 가스 3×3 폭발 1회 + 콜백 ──
  {
    const g = new Grid(5, 5);
    _fill(g, TILE.LOW);
    g.setType(2, 2, TILE.GAS);
    const sim = new FireSim(g, _mkWind(0), null);
    let calls = 0, cx = -1, cy = -1;
    sim.onGasExplosion = (x, y) => { calls++; cx = x; cy = y; };
    sim.ignite(2, 2, 100);
    sim.tick();
    ok('gas explosion fired once', calls === 1, `calls=${calls}`);
    ok('gas explosion at (2,2)', cx === 2 && cy === 2);
    const all100 = [[1, 1], [2, 1], [3, 1], [1, 2], [3, 2], [1, 3], [2, 3], [3, 3]]
      .every(([x, y]) => g.heat[g.idx(x, y)] === FIRE.HEAT_MAX);
    ok('gas 3×3 neighbors ignited to 100', all100);
    sim.tick();
    ok('gas explosion not repeated', calls === 1, `calls=${calls}`);
  }

  // (e) 전소 타일 영구 불연 ──
  {
    const g = new Grid(3, 3);
    _fill(g, TILE.WATER);       // 확산 차단
    g.setType(1, 1, TILE.LOW);  // fuel 60
    const sim = new FireSim(g, _mkWind(0), null);
    let burnout = 0;
    sim.onBurnout = () => burnout++;
    sim.ignite(1, 1, 100);
    for (let t = 0; t < 80; t++) sim.tick(); // 60/0.8=75틱 후 전소
    const i = g.idx(1, 1);
    ok('tile burned out', g.burned[i] === 1 && g.heat[i] === 0, `burned=${g.burned[i]} heat=${g.heat[i]}`);
    ok('onBurnout fired', burnout === 1, `burnout=${burnout}`);
    sim.ignite(1, 1, 100);       // 재점화 시도
    ok('burned tile ignore ignite', g.heat[i] === 0);
    sim.tick();
    ok('burned tile stays dead', g.burned[i] === 1 && g.heat[i] === 0 && sim.isBurning(1, 1) === false);
  }

  // (f) 시드 고정 재현성 (바람 randomize 동일 시드 → 동일 결과) ──
  {
    const build = (seed) => {
      const g = new Grid(6, 6);
      _fill(g, TILE.LOW);
      g.setType(2, 2, TILE.GAS);
      const r = _testRng(seed);
      const w = _mkWind(r.int(0, 7));
      const sim = new FireSim(g, w, r);
      sim.ignite(3, 3, 100);
      for (let t = 0; t < 30; t++) sim.tick();
      return g;
    };
    const A = build(4242), B = build(4242);
    let identical = true;
    for (let i = 0; i < A.heat.length; i++) {
      if (A.heat[i] !== B.heat[i] || A.fuel[i] !== B.fuel[i] ||
        A.suppressed[i] !== B.suppressed[i] || A.burned[i] !== B.burned[i]) { identical = false; break; }
    }
    ok('same seed → identical grids', identical);
  }

  // (g) 허브 발화 래치: 1회 트리거 → 소화 후 재발화 시 재트리거 ──
  {
    const g = new Grid(1, 1);
    g.setType(0, 0, TILE.HUB);
    const sim = new FireSim(g, _mkWind(0), null);
    let hubCalls = 0;
    sim.onHubIgnited = () => hubCalls++;
    sim.ignite(0, 0, 100);
    sim.tick(); sim.tick();
    ok('hub ignited latched once', hubCalls === 1, `calls=${hubCalls}`);
    // 소화(heat 강제 0으로 발화 중단) 후 재발화
    g.heat[0] = 0;
    sim.tick();               // 미발화 → 래치 리셋
    sim.ignite(0, 0, 100);
    sim.tick();
    ok('hub re-ignite retriggers', hubCalls === 2, `calls=${hubCalls}`);
  }

  // (h) addHeat 클램프 + 가드 (전소/수변 무시) [D-013-2] ──
  {
    const g = new Grid(3, 1);
    g.setType(0, 0, TILE.LOW); g.setType(1, 0, TILE.WATER); g.setType(2, 0, TILE.HIGH);
    const sim = new FireSim(g, _mkWind(0), null);
    // 누적 가산
    sim.addHeat(0, 0, 30);
    ok('addHeat accumulates', g.heat[g.idx(0, 0)] === 30, `h=${g.heat[g.idx(0, 0)]}`);
    sim.addHeat(0, 0, 50);
    ok('addHeat sums', g.heat[g.idx(0, 0)] === 80, `h=${g.heat[g.idx(0, 0)]}`);
    // HEAT_MAX 클램프
    sim.addHeat(0, 0, 1000);
    ok('addHeat clamps to HEAT_MAX', g.heat[g.idx(0, 0)] === FIRE.HEAT_MAX, `h=${g.heat[g.idx(0, 0)]}`);
    // 수변(F===0) 무시
    sim.addHeat(1, 0, 100);
    ok('addHeat ignores water (F=0)', g.heat[g.idx(1, 0)] === 0, `h=${g.heat[g.idx(1, 0)]}`);
    // 범위 밖 무해
    sim.addHeat(-1, 0, 100); sim.addHeat(3, 0, 100);
    ok('addHeat out-of-bounds noop', true);
    // 전소 타일 무시
    const i2 = g.idx(2, 0);
    g.burned[i2] = 1; g.heat[i2] = 0;
    sim.addHeat(2, 0, 100);
    ok('addHeat ignores burned tile', g.heat[i2] === 0, `h=${g.heat[i2]}`);
  }

  // (i) fMul (fireproof, D-020-5): Δheat F 항에 곱 → 확산 감속. 기본 1 불변, 0.85 정량. ──
  {
    // 2×1 LOW, N풍(dir 0)→E전달 windMul=1.0(cross), suppFac=1.0.
    // 1틱 후 heat[1,0] = SPREAD_BASE(2.2)×F(0.6)×fMul×1×1 = 1.32×fMul.
    const build = (fMul) => {
      const g = new Grid(2, 1);
      _fill(g, TILE.LOW);
      const sim = new FireSim(g, _mkWind(0), null, { fMul });
      sim.ignite(0, 0, 100);
      sim.tick();
      return g.heat[g.idx(1, 0)];
    };
    const h1 = build(1);       // 기본값 (opts 미지정과 동일 경로 확인은 아래 별도)
    const h085 = build(0.85);
    ok('fMul default 1 = SPREAD_BASE×F unchanged',
      Math.abs(h1 - FIRE.SPREAD_BASE * TILES[TILE.LOW].F) < 1e-4, `h1=${h1}`);
    ok('fMul 0.85 slows spread quantitatively (ratio=0.85)',
      Math.abs(h085 / h1 - 0.85) < 1e-3, `ratio=${(h085 / h1).toFixed(4)}`);
    // opts 미지정(4번째 인자 없음) → 기본 1 회귀 보장.
    {
      const g = new Grid(2, 1); _fill(g, TILE.LOW);
      const sim = new FireSim(g, _mkWind(0), null);
      sim.ignite(0, 0, 100); sim.tick();
      ok('no opts → fMul defaults to 1', Math.abs(g.heat[g.idx(1, 0)] - h1) < 1e-6, `h=${g.heat[g.idx(1, 0)]}`);
    }
  }

  const failed = checks.filter(c => !c.ok);
  return { name: 'fire', passed: checks.length - failed.length, failed: failed.length, checks };
}

if (typeof window !== 'undefined') window.__testFire = selfTest;
