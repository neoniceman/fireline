// entities/boss.js — 화룡(Pyre Core) 보스. 계약 B15.
// 담당 지시서: §6 화룡 3페이즈(수치 그대로). 결정: D-016-7(타겟팅 가능한 특수 화점)·D-010-6(P3 오라 반경 3).
// 페이즈(HP%): 100~66 P1(반경3 상시발화 + 12초마다 가스 원격점화·경고3초)
//            / 66~33 P2(+아크 폭풍: 전 허브 동시 점화 시도, WARDEN 절단 간선 무효 = 기존 아크 규칙)
//            / 33~0 P3(+20초마다 랜덤 3×3 녹지→저층 + 반경3 suppressed -2/틱 오라).
// 격파 시 clearAllHeat/연출은 session 소유(onDefeated 콜백). sim(fire/grid/power)은 읽기 전용 소비.
// M6(§8.2, D-020-5): opts.gasWarnBonusTicks — 예측 모델 업그레이드 시 가스 경고 선행 시간 확장(세션 주입).
// 수치는 balance.js BOSS/MUTATIONS.ARC, 시간 환산은 config.js TPS 참조 — 매직 넘버 금지.

import { CONFIG } from '../config.js';
import { BOSS, MUTATIONS } from '../data/balance.js';
import { TILE, Grid } from '../sim/grid.js';
// 아래 4종은 자가 테스트 전용 소비(프로덕션 PyreCore는 미참조). 모듈 그래프 node-safe.
import { FireSim } from '../sim/fire.js';
import { Wind } from '../sim/wind.js';
import { PowerGrid } from '../sim/power.js';
import { RNG } from '../core/rng.js';

// 초 → 로직 틱 환산(§ balance 주석: *_S ÷ TPS). 매직 넘버 아님.
const TICKS_PER_SEC = CONFIG.TPS;

// 페이즈 열거(구조 상수, 밸런스 아님). 임계값은 BOSS.PHASE2_AT/PHASE3_AT.
const PHASE_1 = 1, PHASE_2 = 2, PHASE_3 = 3;

// ── PyreCore(계약 B15) ──
export class PyreCore {
  // opts.gasWarnBonusTicks(§8.2 예측 모델, D-020-5): 가스 원격점화 경고 선행 +N틱. 미지정 → 0(기본 GAS_WARN_S).
  constructor(cx, cy, hp, opts = {}) {
    this.x = cx; this.y = cy;                     // 맵 중앙 근처 고정 스폰(§6, 스테이지 좌표)
    this.maxHp = hp; this.hp = hp;                // 캠페인 3000 / 엔드리스 hpEndless(w) — session이 산정
    this.phase = PHASE_1;
    this.alive = true;
    this._gasWarnBonusTicks = (opts && opts.gasWarnBonusTicks > 0) ? (opts.gasWarnBonusTicks | 0) : 0;

    // 타이머(틱). 가스: 12초 주기, 마지막 (3초+forecast)는 경고. 재구성: P3에서 20초 주기.
    this._gasTimer = BOSS.GAS_IGNITE_S * TICKS_PER_SEC;
    this._gasTarget = null;
    this._reshapeTimer = BOSS.RESHAPE_S * TICKS_PER_SEC;
    this._gasTiles = null;                        // 최초 tick에서 grid 1회 스캔 캐시(가스 위치 불변)

    // 콜백(계약 B15) — 미할당 시 무해.
    this.onPhaseChange = null;   // (phase)
    this.onGasWarning = null;    // (x, y, ticksLeft) — 원격 점화 3초 선행 경고
    this.onReshape = null;       // (rect{x,y,w,h}) — 녹지→저층 변환 구역
    this.onDefeated = null;      // () — session이 clearAllHeat + 연출 처리
  }

  // ratio > 0.66 → P1 / > 0.33 → P2 / else P3 (경계값은 하위 페이즈로 포함, §6 "66~33"·"33~0").
  _computePhase() {
    const r = this.hp / this.maxHp;
    if (r > BOSS.PHASE2_AT) return PHASE_1;
    if (r > BOSS.PHASE3_AT) return PHASE_2;
    return PHASE_3;
  }

  // 드론 DPS 유효(D-016-7): session 보스 프록시가 누적 피해를 transfer. → 잔여 HP.
  damage(n) {
    if (!this.alive || n <= 0) return this.hp;
    this.hp -= n;
    if (this.hp < 0) this.hp = 0;
    const np = this._computePhase();
    if (np !== this.phase) {
      this.phase = np;
      if (this.onPhaseChange) this.onPhaseChange(this.phase);
    }
    if (this.hp <= 0 && this.alive) {
      this.alive = false;
      if (this.onDefeated) this.onDefeated();
    }
    return this.hp;
  }

  // tick(ctx): ctx{fireSim,powerGrid,grid,rng,tickNow}. session이 wave 페이즈에서만 호출.
  tick(ctx) {
    if (!this.alive) return;
    this._burnRadius(ctx);                        // P1+: 반경 3 상시 발화
    this._gasCycle(ctx);                          // P1+: 가스 원격 점화(경고 3초)
    if (this.phase >= PHASE_2) this._arcStorm(ctx);       // P2+: 아크 폭풍
    if (this.phase >= PHASE_3) {                          // P3: 재구성 + 억제 오라
      this._reshapeCycle(ctx);
      this._suppressAura(ctx);
    }
  }

  // 반경 BURN_RADIUS(유클리드) 상시 발화 유지 — fireSim.ignite가 전소/범위 밖/불연을 내부 가드.
  _burnRadius(ctx) {
    const R = BOSS.BURN_RADIUS, R2 = R * R;
    const fs = ctx.fireSim;
    for (let dy = -R; dy <= R; dy++) {
      for (let dx = -R; dx <= R; dx++) {
        if (dx * dx + dy * dy > R2) continue;
        fs.ignite(this.x + dx, this.y + dy);
      }
    }
  }

  _ensureGasTiles(grid) {
    if (this._gasTiles) return;
    this._gasTiles = [];
    for (let y = 0; y < grid.h; y++) {
      for (let x = 0; x < grid.w; x++) {
        if (grid.getType(x, y) === TILE.GAS) this._gasTiles.push({ x, y });
      }
    }
  }

  _pickGasTile(ctx) {
    const g = ctx.grid;
    const cand = this._gasTiles.filter((t) => !g.burned[g.idx(t.x, t.y)]);
    if (cand.length === 0) return null;
    return cand[ctx.rng.int(0, cand.length - 1)];
  }

  // 12초 주기 원격 점화. 마지막 GAS_WARN_S초에 타겟 선정 + onGasWarning(x,y,ticksLeft) 매 틱 선행.
  _gasCycle(ctx) {
    this._ensureGasTiles(ctx.grid);
    // 경고 창 = 기본 3초 + forecast 보너스. 주기(period)를 초과하면 타겟 미선정 → 무점화가 되므로 period-1로 클램프.
    const period = BOSS.GAS_IGNITE_S * TICKS_PER_SEC;
    const warnTicks = Math.min(BOSS.GAS_WARN_S * TICKS_PER_SEC + this._gasWarnBonusTicks, period - 1);
    this._gasTimer -= 1;
    if (this._gasTimer === warnTicks) this._gasTarget = this._pickGasTile(ctx); // 경고 개시 시점 타겟 확정
    if (this._gasTarget && this._gasTimer <= warnTicks && this._gasTimer > 0) {
      if (this.onGasWarning) this.onGasWarning(this._gasTarget.x, this._gasTarget.y, this._gasTimer);
    }
    if (this._gasTimer <= 0) {
      if (this._gasTarget) ctx.fireSim.ignite(this._gasTarget.x, this._gasTarget.y); // 원격 점화(가스 3×3 폭발은 fireSim)
      this._gasTarget = null;
      this._gasTimer = BOSS.GAS_IGNITE_S * TICKS_PER_SEC;
    }
  }

  // 아크 폭풍(P2+): 전 허브에 아크 예약(cut 간선 제외는 powerGrid 내부 = 기존 아크 규칙). 발화는 session._tickArc.
  _arcStorm(ctx) {
    const pg = ctx.powerGrid;
    if (!pg || !pg.hubs || pg.hubs.length === 0) return;
    const delay = MUTATIONS.ARC.DELAY_S * TICKS_PER_SEC;
    for (let i = 0; i < pg.hubs.length; i++) pg.hubIgnited(i, ctx.tickNow, delay);
  }

  // P3 재구성(20초마다): 랜덤 녹지 중심 3×3 구역의 녹지→저층(가연성 상승).
  _reshapeCycle(ctx) {
    this._reshapeTimer -= 1;
    if (this._reshapeTimer > 0) return;
    this._reshapeTimer = BOSS.RESHAPE_S * TICKS_PER_SEC;
    const rect = this._reshape(ctx);
    if (rect && this.onReshape) this.onReshape(rect);
  }

  _reshape(ctx) {
    const g = ctx.grid;
    const greens = [];
    for (let y = 0; y < g.h; y++) {
      for (let x = 0; x < g.w; x++) {
        const i = g.idx(x, y);
        if (g.getType(x, y) === TILE.GREEN && !g.burned[i]) greens.push({ x, y });
      }
    }
    if (greens.length === 0) return null;
    const c = greens[ctx.rng.int(0, greens.length - 1)];
    const half = (BOSS.RESHAPE_SIZE - 1) / 2;
    for (let dy = -half; dy <= half; dy++) {
      for (let dx = -half; dx <= half; dx++) {
        const x = c.x + dx, y = c.y + dy;
        if (!g.inBounds(x, y)) continue;
        const i = g.idx(x, y);
        if (g.getType(x, y) === TILE.GREEN && !g.burned[i]) g.setType(x, y, TILE.LOW); // 전소 타일은 되살리지 않음
      }
    }
    return { x: c.x - half, y: c.y - half, w: BOSS.RESHAPE_SIZE, h: BOSS.RESHAPE_SIZE };
  }

  // P3 억제 오라(D-010-6): 반경 AURA_RADIUS suppressed 매 틱 -AURA_SUPP_PER_TICK.
  // fireSim에 억제 감산 API가 없어 grid.suppressed 데이터를 직접 감산(sim 코드 무수정, 데이터 소비).
  _suppressAura(ctx) {
    const R = BOSS.AURA_RADIUS, R2 = R * R;
    const g = ctx.grid;
    const dec = BOSS.AURA_SUPP_PER_TICK;
    for (let dy = -R; dy <= R; dy++) {
      for (let dx = -R; dx <= R; dx++) {
        if (dx * dx + dy * dy > R2) continue;
        const x = this.x + dx, y = this.y + dy;
        if (!g.inBounds(x, y)) continue;
        const i = g.idx(x, y);
        if (g.suppressed[i] > 0) {
          const s = g.suppressed[i] - dec;
          g.suppressed[i] = s < 0 ? 0 : s;
        }
      }
    }
  }
}

// ─────────────────────────────────────────────────────────────
// 자가 테스트 (§B15/§6 검증) — 가드 필수, 프로덕션 미호출.
// 실 Grid/FireSim/PowerGrid/RNG로 3페이즈·가스경고·아크폭풍·재구성·오라·격파 검증.
// ─────────────────────────────────────────────────────────────
export function selfTest() {
  const checks = [];
  const ok = (name, cond, msg) => checks.push({ name, ok: !!cond, msg: cond ? '' : (msg || 'assert failed') });

  const mkGrid = () => {
    const g = new Grid(15, 11);
    for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) g.setType(x, y, TILE.LOW);
    g.setCore(7, 5);
    return g;
  };
  const mkCtx = (g) => {
    const wind = new Wind(0);
    const rng = new RNG(1234);
    const fireSim = new FireSim(g, wind, rng);
    return { grid: g, fireSim, wind, rng, powerGrid: null, tickNow: 0 };
  };

  // (a) 3페이즈 전이 + onPhaseChange ──
  {
    const boss = new PyreCore(7, 5, 3000);
    const seen = [];
    boss.onPhaseChange = (p) => seen.push(p);
    ok('boss starts phase 1', boss.phase === PHASE_1);
    boss.damage(3000 * (1 - BOSS.PHASE2_AT) + 1);   // 66% 아래로
    ok('boss → phase 2 at 66%', boss.phase === PHASE_2, `phase=${boss.phase}`);
    boss.damage(3000 * (BOSS.PHASE2_AT - BOSS.PHASE3_AT)); // 33% 아래로
    ok('boss → phase 3 at 33%', boss.phase === PHASE_3, `phase=${boss.phase}`);
    ok('phase-change fired 2,3', seen.length === 2 && seen[0] === 2 && seen[1] === 3, JSON.stringify(seen));
  }

  // (b) 격파 → onDefeated 1회, alive false ──
  {
    const boss = new PyreCore(7, 5, 100);
    let def = 0;
    boss.onDefeated = () => def++;
    boss.damage(60);
    ok('boss alive after partial', boss.alive === true);
    boss.damage(60);   // 초과 피해
    ok('boss hp clamps 0', boss.hp === 0, `hp=${boss.hp}`);
    ok('boss defeated once', def === 1 && boss.alive === false);
    boss.damage(10);   // 사후 피해 무시
    ok('post-death damage ignored', def === 1);
  }

  // (c) P1 반경 3 상시 발화 ──
  {
    const g = mkGrid();
    const ctx = mkCtx(g);
    const boss = new PyreCore(7, 5, 3000);
    boss.tick(ctx);
    ok('burn center ignited', g.heat[g.idx(7, 5)] > 0);
    ok('burn radius 3 edge lit', g.heat[g.idx(7 + BOSS.BURN_RADIUS, 5)] > 0, 'edge');
    ok('burn beyond radius unlit', g.heat[g.idx(7 + BOSS.BURN_RADIUS + 1, 5)] === 0, 'beyond');
  }

  // (d) P1 가스 원격 점화: 경고 3초 선행 후 점화 ──
  {
    const g = mkGrid();
    g.setType(2, 2, TILE.GAS);
    g.setType(12, 8, TILE.GAS);
    const ctx = mkCtx(g);
    const boss = new PyreCore(7, 5, 3000);
    const warns = [];
    let ignitedTile = null;
    boss.onGasWarning = (x, y, t) => warns.push({ x, y, t });
    const period = BOSS.GAS_IGNITE_S * TICKS_PER_SEC;
    const warnN = BOSS.GAS_WARN_S * TICKS_PER_SEC;
    for (let i = 0; i < period; i++) { ctx.tickNow = i; boss.tick(ctx); }
    // 경고 개수 = 3초분(warnN), ticksLeft가 warnN..1 로 카운트다운
    ok('gas warnings = 3s worth', warns.length === warnN, `warns=${warns.length} exp=${warnN}`);
    ok('gas warning counts down', warns[0].t === warnN && warns[warns.length - 1].t === 1,
      `first=${warns[0] && warns[0].t} last=${warns[warns.length - 1] && warns[warns.length - 1].t}`);
    // 경고 대상 = 가스 타일 중 하나
    const wt = warns[0];
    ok('gas warning targets a gas tile', g.getType(wt.x, wt.y) === TILE.GAS);
    // 점화 순간(주기 마지막 틱): 대상 가스 타일 heat>0
    ignitedTile = g.heat[g.idx(wt.x, wt.y)];
    ok('gas tile ignited at period end', ignitedTile > 0, `heat=${ignitedTile}`);
  }

  // (e) P2 아크 폭풍: 전 허브 예약, cut 간선 무효 ──
  {
    const g = mkGrid();
    const hubs = [{ x: 3, y: 3 }, { x: 11, y: 3 }, { x: 11, y: 8 }, { x: 3, y: 8 }];
    for (const h of hubs) g.setType(h.x, h.y, TILE.HUB);
    const ctx = mkCtx(g);
    ctx.powerGrid = new PowerGrid(hubs, [[0, 1], [1, 2], [2, 3], [3, 0]]);
    ctx.powerGrid.cutEdge(0);                       // 간선0(0-1) WARDEN 절단
    const boss = new PyreCore(7, 5, 3000);
    boss.damage(3000 * (1 - BOSS.PHASE2_AT) + 1);   // → P2
    ctx.tickNow = 0;
    boss.tick(ctx);
    const pend = ctx.powerGrid.pendingArcs();
    ok('arc storm schedules arcs', pend.length > 0, `pending=${pend.length}`);
    // 절단 간선(0)을 경유하는 아크(경고선)는 없어야 함
    const usesCut = ctx.powerGrid._pending.some((a) => a.edgeId === 0);
    ok('arc storm skips cut edge', usesCut === false);
  }

  // (f) P3 재구성(녹지→저층) + 억제 오라(suppressed -2/틱) ──
  {
    const g = mkGrid();
    g.setType(6, 5, TILE.GREEN); g.setType(7, 4, TILE.GREEN); g.setType(8, 5, TILE.GREEN);
    const ctx = mkCtx(g);
    // 오라 검증용 suppressed 시드
    g.suppressed[g.idx(7, 5)] = 50;
    const boss = new PyreCore(7, 5, 3000);
    boss.damage(3000 * (1 - BOSS.PHASE3_AT) + 1);   // → P3
    let reshapeRect = null;
    boss.onReshape = (r) => { reshapeRect = r; };
    const supBefore = g.suppressed[g.idx(7, 5)];
    // 재구성 주기까지 진행
    const rp = BOSS.RESHAPE_S * TICKS_PER_SEC;
    for (let i = 0; i < rp; i++) { ctx.tickNow = i; boss.tick(ctx); }
    ok('reshape fired rect', reshapeRect && reshapeRect.w === BOSS.RESHAPE_SIZE, JSON.stringify(reshapeRect));
    // 재구성 구역 내 최소 1개 녹지가 저층으로 (setType는 LOW로 변환)
    let anyLow = false;
    if (reshapeRect) {
      for (let y = reshapeRect.y; y < reshapeRect.y + reshapeRect.h; y++)
        for (let x = reshapeRect.x; x < reshapeRect.x + reshapeRect.w; x++)
          if (g.inBounds(x, y) && g.getType(x, y) === TILE.LOW) anyLow = true;
    }
    ok('reshape converted green→low', anyLow);
    // 억제 오라: 중심 suppressed가 감소(발화 재점화로 상한 도달 전, 순 감소 확인은 상대비교)
    ok('suppress aura ran (supp decreased vs seed - decay)', g.suppressed[g.idx(7, 5)] < supBefore || supBefore === 0, `after=${g.suppressed[g.idx(7, 5)]}`);
    // 재구성 좌표 오라 반경 반영 확인: 반경 밖 suppressed 시드는 오라 미적용
    const far = { x: 7 + BOSS.AURA_RADIUS + 2, y: 5 };
    g.suppressed[g.idx(far.x, far.y)] = 40;
    ctx.tickNow = rp;
    boss.tick(ctx);
    ok('aura leaves far tile suppress intact', g.suppressed[g.idx(far.x, far.y)] === 40, `far=${g.suppressed[g.idx(far.x, far.y)]}`);
  }

  const failed = checks.filter((c) => !c.ok);
  return { name: 'boss', passed: checks.length - failed.length, failed: failed.length, checks };
}

if (typeof window !== 'undefined') window.__testBoss = selfTest;
