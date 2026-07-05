// entities/drone.js — 드론(타워) 엔티티 + 매니저. 계약 B12.
// 담당 지시서: §5.1 공통 / §5.2 스펙 테이블(DOUSER·WARDEN·ORACLE·SHEPHERD·전 분기) / §5.3 업그레이드 비용.
// M3 범위(T3.1): 4계열 전 레벨 + 분기 8종. ORACLE 시야/버프/마커/탐지, SHEPHERD 회수/메딕,
//   DOUSER 폼·크라이오, WARDEN 절연(전력망 간선 절단)·격벽(직선 회전).
// M6(§8.2, D-020-5): 계열 출력 프레스티지 배수 statMul(주 스탯만: douser dps·ext / warden hold / oracle vision·rangeBuff / shepherd recover).
// 결정: D-010-1(WARDEN 십자=직교 2직선)·D-010-2(폼 3×3 각 타일)·D-010-4(메딕=코어 피해 무효)
//   / D-014-1(SHEPHERD 고정 회수)·D-014-5(WARDEN-A 최근접 간선 상시 절단, 판매 시 uncut) / D-020-5(계열 출력 statMul).
// 수치는 balance.js DRONES/UPGRADE_COST/SELL_REFUND, 속도는 config.js PROJECTILE_SPEED_TPT 참조(매직 넘버 금지).

import { CONFIG } from '../config.js';
import { DRONES, UPGRADE_COST, SELL_REFUND } from '../data/balance.js';

// 초당 수치 → 틱 적용 환산(§ balance 주석: "초당"÷TPS). 매직 넘버 아님.
const TICKS_PER_SEC = CONFIG.TPS;

// 격벽(WARDEN-B) 방향 토큰(§5.2). 좌표축 열거값 — 매직 넘버 아님.
const ORIENT_H = 'h';
const ORIENT_V = 'v';

// 분기 열거 토큰(계약 B12: branch = null|'A'|'B').
const BRANCH_A = 'A';
const BRANCH_B = 'B';

// M3에서 배치 가능한 4계열(§15-M3). oracle/shepherd 추가(§5.2 전 계열).
export const SUPPORTED_TYPES = ['douser', 'warden', 'oracle', 'shepherd'];
export function isSupportedDroneType(type) { return SUPPORTED_TYPES.includes(type); }

// ── 비용 헬퍼(§5.3) — 세션 경제와 invested 누적이 동일 식을 참조하도록 단일화 ──
export function placeCost(type) { return DRONES[type].cost; }
export function upgradeCost(type, toLv) {
  const base = DRONES[type].cost;
  const mult = toLv === 2 ? UPGRADE_COST.LV2 : UPGRADE_COST.LV3;
  return Math.round(base * mult);
}
export function branchCost(type) { return Math.round(DRONES[type].cost * UPGRADE_COST.BRANCH); }
export function sellRefund(invested) { return Math.floor(invested * SELL_REFUND); }
// 복원 시 invested 재계산(§14.1 세이브는 type/lv/branch만 저장).
export function investedFor(type, lv, branch) {
  let inv = DRONES[type].cost;
  if (lv >= 2) inv += upgradeCost(type, 2);
  if (lv >= 3) inv += upgradeCost(type, 3);
  if (branch) inv += branchCost(type);
  return inv;
}

// ── Drone (계약 B12) ──
export class Drone {
  constructor(type, lv, branch, x, y, range) {
    this.type = type;       // 'douser'|'warden'|'oracle'|'shepherd'
    this.lv = lv;           // 1~3
    this.branch = branch;   // null|'A'|'B'
    this.x = x; this.y = y; // 타일 정수
    this.range = range;     // 기본 사거리/시야(타일). rangeAt에서 ORACLE 버프 합산.
    this.invested = 0;      // 판매 환급 기준(누적 지출)
    this.orient = ORIENT_H; // WARDEN-B 격벽 방향(§5.2 회전) — 세이브 비저장(런타임).
    this.shieldUsed = false;// SHEPHERD-B 메딕 웨이브당 실드 소모 여부(§5.2, D-010-4)
    this._cutEdge = null;   // WARDEN-A 절단 간선 id(§5.2, D-014-5) — 판매 시 uncut
  }
}

export class DroneManager {
  // statMul(§8.2 프레스티지 계열 출력, D-020-5): {douser,warden,oracle,shepherd} 주 스탯 배수. 미지정 → 전부 1(무영향).
  constructor(fireSim, powerGrid, statMul = null) {
    this.fireSim = fireSim;      // grid는 fireSim.grid로 접근(읽기 전용 소비)
    this.powerGrid = powerGrid;  // WARDEN-A 간선 절단(§5.2, 계약 B5). null 허용(간선 없음).
    this.statMul = statMul;      // 계열 출력 업그레이드 배수(세션 주입). null=1.
    this.list = [];
  }

  // 계열 주 스탯 배수(douser dps·ext / warden hold / oracle vision·rangeBuff / shepherd recover). 미설정 → 1.
  _mul(type) { return (this.statMul && this.statMul[type]) || 1; }

  droneAt(x, y) {
    for (const d of this.list) if (d.x === x && d.y === y) return d;
    return null;
  }

  // 기본 사거리(계열/레벨/분기별). WARDEN은 십자/격벽 반경(중심→끝), ORACLE는 시야 반경.
  _baseRange(d) {
    const spec = DRONES[d.type];
    const lv = spec.levels[d.lv - 1];
    if (d.type === 'douser') {
      if (d.branch === BRANCH_A) return spec.branchA.range;
      if (d.branch === BRANCH_B) return spec.branchB.range;
      return lv.range;
    }
    if (d.type === 'warden') {
      if (d.branch === BRANCH_B) return (spec.branchB.len - 1) / 2; // 격벽 직선 9타일 반경
      return (lv.len - 1) / 2;                                       // 십자/절연: Lv 십자 반경
    }
    if (d.type === 'oracle') return lv.vision * this._mul('oracle');  // 분기 무관 시야(oraclePow 배수)
    if (d.type === 'shepherd') {
      if (d.branch === BRANCH_A) return spec.branchA.range;
      if (d.branch === BRANCH_B) return spec.branchB.range;
      return lv.range;
    }
    return 0;
  }

  // ORACLE Lv2+ 버프(§5.2): 시야 내 아군 드론 사거리 +0.5/+1.0. 중첩 시 최대값 1개만(합산 아님).
  // ORACLE 자신의 시야에는 미적용(자기 강화 배제). base 시야(o.range) 기준 — 재귀/누증 방지.
  _oracleBuff(target) {
    let best = 0;
    const m = this._mul('oracle');
    for (const o of this.list) {
      if (o === target || o.type !== 'oracle') continue;
      const spec = DRONES.oracle.levels[o.lv - 1];
      if (!spec.rangeBuff) continue;                 // Lv1 buff=0
      const vision = o.range;                        // base 시야(이미 oraclePow 반영됨 — _baseRange에서 산정)
      const rb = spec.rangeBuff * m;                 // rangeBuff도 oraclePow 배수(§8.2/D-020-5)
      const dx = o.x - target.x, dy = o.y - target.y;
      if (dx * dx + dy * dy <= vision * vision && rb > best) best = rb;
    }
    return best;
  }

  // rangeAt: 버프 합산 사거리(계약 B12). ORACLE 시야는 자기 스펙 고정(버프 비대상).
  rangeAt(d) {
    if (d.type === 'oracle') return d.range;
    return d.range + this._oracleBuff(d);
  }

  // ORACLE 시야 반경 노출(§5.2, 포그 소비는 M4). 비 ORACLE = 0.
  visionRadius(d) { return d.type === 'oracle' ? d.range : 0; }

  // ORACLE-B 마커(§5.2): 마커 사거리 내 화점 피해 +25%. 중첩 시 최대 보너스 1개(합산 아님).
  _markerMulAt(x, y) {
    let bonus = 0;
    for (const o of this.list) {
      if (o.type !== 'oracle' || o.branch !== BRANCH_B) continue;
      const R = o.range;                             // 마커 사거리 = ORACLE 시야
      const dx = o.x - x, dy = o.y - y;
      const b = DRONES.oracle.branchB.nodeDmgBonus;
      if (dx * dx + dy * dy <= R * R && b > bonus) bonus = b;
    }
    return 1 + bonus;
  }

  // SHEPHERD-B 메딕(§5.2, D-010-4): 코어 타일을 사거리로 덮는 미소모 메딕 1기 반환(없으면 null).
  medicShieldForCore(coreTiles) {
    for (const d of this.list) {
      if (d.type !== 'shepherd' || d.branch !== BRANCH_B || d.shieldUsed) continue;
      const R = this.rangeAt(d);
      const R2 = R * R;
      for (const t of coreTiles) {
        const dx = t.x - d.x, dy = t.y - d.y;
        if (dx * dx + dy * dy <= R2) return d;
      }
    }
    return null;
  }

  // 웨이브 시작 시 메딕 실드 리셋(§5.2 1회/웨이브).
  resetWaveState() { for (const d of this.list) d.shieldUsed = false; }

  // SHEPHERD-A 샐비지 존재 여부(§5.2 클리어 보너스). 세션 정산이 소비.
  hasSalvage() {
    for (const d of this.list) if (d.type === 'shepherd' && d.branch === BRANCH_A) return true;
    return false;
  }

  // ORACLE-A 프리코그 존재 여부(§5.2 스폰 사전 표시). 세션 nextWaveInfo가 소비.
  hasPrecog() {
    for (const d of this.list) if (d.type === 'oracle' && d.branch === BRANCH_A) return true;
    return false;
  }

  // place: 상한 40·placeable·중복 점유만 검증(비용은 세션). 미지원 계열/실패 → null.
  place(type, x, y) {
    if (!isSupportedDroneType(type)) return null;
    if (this.list.length >= CONFIG.DRONE_CAP) return null;
    if (this.droneAt(x, y)) return null;
    if (!this.fireSim.grid.isPlaceable(x, y)) return null;
    const d = new Drone(type, 1, null, x, y, 0);
    d.range = this._baseRange(d);
    d.invested = placeCost(type);
    this.list.push(d);
    return d;
  }

  // upgrade: Lv3 상한. 성공 시 사거리 재계산 + invested 누적(세션이 동일 비용 차감).
  upgrade(d) {
    if (d.lv >= 3) return false;
    d.lv += 1;
    d.range = this._baseRange(d);
    d.invested += upgradeCost(d.type, d.lv);
    return true;
  }

  // setBranch: Lv3 도달 + 미분기에서 A/B 택1(§5.1). 성공 시 사거리 재계산 + 분기 부작용 적용.
  setBranch(d, b) {
    if (d.lv < 3 || d.branch) return false;
    if (b !== BRANCH_A && b !== BRANCH_B) return false;
    d.branch = b;
    d.range = this._baseRange(d);
    d.invested += branchCost(d.type);
    if (d.type === 'warden' && b === BRANCH_A) this._applyInsulate(d); // 간선 절단(D-014-5)
    return true;
  }

  // WARDEN-A 절연(§5.2, D-014-5): 사거리 내 최근접 간선 1개 상시 절단. powerGrid 없으면 무동작.
  _applyInsulate(d) {
    if (!this.powerGrid) return;
    const id = this.powerGrid.edgeNear(d.x, d.y, DRONES.warden.branchA.cutRange);
    if (id != null) { this.powerGrid.cutEdge(id); d._cutEdge = id; }
  }

  // sell: 목록 제거 후 환급액 반환(세션이 크레딧 가산). 절연 드론은 간선 복구(uncut).
  sell(d) {
    const i = this.list.indexOf(d);
    if (i === -1) return 0;
    if (d._cutEdge != null && this.powerGrid) { this.powerGrid.uncutEdge(d._cutEdge); d._cutEdge = null; }
    this.list.splice(i, 1);
    return sellRefund(d.invested);
  }

  // tick: 계열별 행동. ctx:{nodes,fireSim,powerGrid,projectiles,civilians,tickNow,session}
  tick(ctx) {
    const list = this.list;
    for (let k = 0; k < list.length; k++) {
      const d = list[k];
      if (d.type === 'douser') this._douserTick(d, ctx);
      else if (d.type === 'warden') this._wardenTick(d, ctx);
      else if (d.type === 'oracle') this._oracleTick(d, ctx);
      else if (d.type === 'shepherd') this._shepherdTick(d, ctx);
    }
  }

  // DOUSER(§5.2): 사거리 내 최근접 화점에 dps/10 피해 + 화점 타일 ext/10 진화(마커 +25% 반영).
  //   폼(A): kind 'spray', 명중점 3×3 각 타일 ext/10(D-010-2). 크라이오(B): 명중 시 화점 방사 50%↓ 3초.
  //   화점 없으면 사거리 내 최고열 발화 타일에 분사(kind 'spray').
  _douserTick(d, ctx) {
    const spec = DRONES.douser;
    let dps, ext, aoe = 1, debuff = 0, debuffS = 0, kind = 'shot';
    if (d.branch === BRANCH_A) { dps = spec.branchA.dps; ext = spec.branchA.ext; aoe = spec.branchA.aoeSize; kind = 'spray'; }
    else if (d.branch === BRANCH_B) { dps = spec.branchB.dps; ext = spec.branchB.ext; debuff = spec.branchB.debuff; debuffS = spec.branchB.debuffS; }
    else { const lv = spec.levels[d.lv - 1]; dps = lv.dps; ext = lv.ext; }

    const R = this.rangeAt(d);
    const m = this._mul('douser');                   // douserPow: dps·ext 배수(§8.2/D-020-5)
    const dmg = dps * m / TICKS_PER_SEC;
    const supp = ext * m / TICKS_PER_SEC;
    const mgr = this;
    const node = this._nearestNodeInRange(d, ctx.nodes, R);
    if (node) {
      ctx.projectiles.spawn({
        x: d.x, y: d.y, tx: node.x, ty: node.y,
        speed: CONFIG.PROJECTILE_SPEED_TPT, kind, color: null,
        onHit: () => {
          if (node.alive) node.hp -= dmg * mgr._markerMulAt(node.x, node.y);
          if (aoe > 1) mgr._sprayArea(ctx.fireSim, node.x, node.y, aoe, supp);
          else ctx.fireSim.addSuppressant(node.x, node.y, supp);
          if (debuff > 0 && node.alive) {          // 크라이오 방사 디버프(세션이 오라에 반영)
            node.radiateMul = 1 - debuff;
            node.radiateDebuffTicks = debuffS * TICKS_PER_SEC;
          }
        },
      });
      return;
    }
    const hot = this._hottestBurningInRange(d, ctx.fireSim, R);
    if (hot) {
      ctx.projectiles.spawn({
        x: d.x, y: d.y, tx: hot.x, ty: hot.y,
        speed: CONFIG.PROJECTILE_SPEED_TPT, kind: 'spray', color: null,
        onHit: () => {
          if (aoe > 1) mgr._sprayArea(ctx.fireSim, hot.x, hot.y, aoe, supp);
          else ctx.fireSim.addSuppressant(hot.x, hot.y, supp);
        },
      });
    }
  }

  // 폼 3×3 광역 진화(D-010-2): size×size 각 타일에 supp 축적. ensure/add는 그리드 밖 자체 무시.
  _sprayArea(fireSim, cx, cy, size, supp) {
    const half = (size - 1) / 2;
    for (let dy = -half; dy <= half; dy++) {
      for (let dx = -half; dx <= half; dx++) fireSim.addSuppressant(cx + dx, cy + dy, supp);
    }
  }

  // WARDEN(D-010-1): 공격 없음. 방화벽 생성기. 십자(기본/절연) 또는 직선(격벽, orient).
  // ensureSuppression은 그리드 밖 자체 무시(계약 B4). ORACLE 버프 시 floor(rangeAt)로 1타일 연장.
  _wardenTick(d, ctx) {
    const spec = DRONES.warden;
    const half = Math.floor(this.rangeAt(d));
    const m = this._mul('warden');                   // wardenPow: hold 배수(§8.2/D-020-5)
    if (d.branch === BRANCH_B) {                    // 격벽: 직선 9타일, orient 방향
      const hold = spec.levels[spec.levels.length - 1].hold * m; // Lv3 hold 재사용(§5.2 격벽 hold 미정 → 최상위)
      for (let o = -half; o <= half; o++) {
        if (d.orient === ORIENT_V) ctx.fireSim.ensureSuppression(d.x, d.y + o, hold);
        else ctx.fireSim.ensureSuppression(d.x + o, d.y, hold);
      }
      return;
    }
    const hold = spec.levels[d.lv - 1].hold * m;     // 기본/절연: Lv별 hold
    for (let o = -half; o <= half; o++) {
      ctx.fireSim.ensureSuppression(d.x + o, d.y, hold); // 수평
      ctx.fireSim.ensureSuppression(d.x, d.y + o, hold); // 수직
    }
  }

  // ORACLE(§5.2): 시야 내 잠복 백드래프트 노드 탐지 마킹(detected). 버프/마커/시야는 pull(rangeAt/query).
  // detected 리셋은 세션 프리노드 스텝이 담당 — 여기선 시야 내만 true.
  _oracleTick(d, ctx) {
    const vision = d.range;
    const V2 = vision * vision;
    for (const n of ctx.nodes) {
      if (!n.latent) continue;
      const dx = n.x - d.x, dy = n.y - d.y;
      if (dx * dx + dy * dy <= V2) n.detected = true;
    }
  }

  // SHEPHERD(§5.2, D-014-1): 사거리 내 전소 타일 ≥1이면 고정 recover/초 크레딧 적립(세션 누적).
  //   기본 2/4/6·샐비지 10(절대치). 메딕(B)은 회수 없음(코어 실드 전용). 시민 유도는 M4.
  _shepherdTick(d, ctx) {
    const spec = DRONES.shepherd;
    let recover;
    if (d.branch === BRANCH_A) recover = spec.branchA.recover;
    else if (d.branch === BRANCH_B) recover = 0;    // 메딕: 회수 없음
    else recover = spec.levels[d.lv - 1].recover;
    if (recover <= 0) return;
    recover *= this._mul('shepherd');                // shepherdPow: recover 배수(§8.2/D-020-5). 세션 _accrueRecover가 salvage 승수 추가.
    const R = this.rangeAt(d);
    if (this._hasBurnedInRange(d, ctx.fireSim.grid, R)) ctx.session._accrueRecover(recover);
  }

  _hasBurnedInRange(d, grid, R) {
    const R2 = R * R;
    const r = Math.floor(R);
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > R2) continue;
        const x = d.x + dx, y = d.y + dy;
        if (!grid.inBounds(x, y)) continue;
        if (grid.burned[grid.idx(x, y)]) return true;
      }
    }
    return false;
  }

  _nearestNodeInRange(d, nodes, R) {
    if (!nodes) return null;
    const R2 = R * R;
    let best = null, bestD2 = Infinity;
    for (const n of nodes) {
      if (!n.alive) continue;                        // 잠복 노드는 타겟 아님(비발화)
      const dx = n.x - d.x, dy = n.y - d.y;
      const d2 = dx * dx + dy * dy;
      if (d2 <= R2 && d2 < bestD2) { bestD2 = d2; best = n; }
    }
    return best;
  }

  _hottestBurningInRange(d, fireSim, R) {
    const grid = fireSim.grid;
    const R2 = R * R;
    const r = Math.floor(R);
    let best = null, bestHeat = 0;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > R2) continue;
        const x = d.x + dx, y = d.y + dy;
        if (!grid.inBounds(x, y)) continue;
        if (!fireSim.isBurning(x, y)) continue;
        const h = grid.heat[grid.idx(x, y)];
        if (h > bestHeat) { bestHeat = h; best = { x, y }; }
      }
    }
    return best;
  }

  // ── 직렬화(§14.1 drones 블록: type/lv/branch/x/y) — orient/shieldUsed는 런타임(비저장) ──
  serialize() {
    return this.list.map((d) => ({ type: d.type, lv: d.lv, branch: d.branch, x: d.x, y: d.y }));
  }

  restore(arr) {
    this.list = [];
    for (const dd of arr || []) {
      if (!isSupportedDroneType(dd.type)) continue;
      const d = new Drone(dd.type, dd.lv || 1, dd.branch || null, dd.x, dd.y, 0);
      d.range = this._baseRange(d);
      d.invested = investedFor(dd.type, dd.lv || 1, dd.branch || null);
      this.list.push(d);
      // WARDEN-A 절연: 새 PowerGrid는 간선 미절단 상태 → 복원 시 재절단(상시 절단 유지).
      if (d.type === 'warden' && d.branch === BRANCH_A) this._applyInsulate(d);
    }
  }
}
