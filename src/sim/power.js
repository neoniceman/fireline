// sim/power.js — 전력망 그래프 + 아크 점프 (§4.4 아크 / §3.2 전력허브 / §5.2 절연 필드).
// 아크: 발화 허브 → cut 아닌 간선으로 연결된 각 허브에 delayTicks 후 신규 발화를 예약.
//        만기 시점에 간선 cut 상태를 재검사 (§5.2 WARDEN 절연 = "상시 절단" → 만기 무효화).
// 계약: PLAN.md §B5. 순수 그래프/기하 로직 — heat/tick 수치는 호출측 파라미터(매직 넘버 없음).
//        아크 지연(MUTATIONS.ARC.DELAY_S)·사거리(DRONES.warden.branchA.cutRange) 변환은 호출측.
// 담당: sim-core (T3.2). 예약은 순수 — "이미 연소 중인 대상 허브 제외"는 호출측 판단.

// ── 점-선분 거리 (WARDEN-A edgeNear용). px,py = 질의점, (ax,ay)-(bx,by) = 간선 ──
// 타일 좌표계 그대로 계산 (허브·드론·range 모두 동일 타일 단위 → 일관).
function pointSegDist(px, py, ax, ay, bx, by) {
  const abx = bx - ax, aby = by - ay;
  const apx = px - ax, apy = py - ay;
  const len2 = abx * abx + aby * aby;
  let t = len2 > 0 ? (apx * abx + apy * aby) / len2 : 0; // 선분 파라미터
  if (t < 0) t = 0; else if (t > 1) t = 1;               // 끝점 클램프
  const cx = ax + t * abx, cy = ay + t * aby;            // 최근접점
  const dx = px - cx, dy = py - cy;
  return Math.hypot(dx, dy);
}

export class PowerGrid {
  // hubs: [{x,y}] (타일 좌표), edges: [[i,j]] (허브 인덱스 쌍). → edges [{id,a,b,cut}].
  constructor(hubs, edges) {
    this.hubs = (hubs || []).map((h) => ({ x: h.x, y: h.y }));
    this.edges = (edges || []).map((e, id) => ({
      id,
      a: Array.isArray(e) ? e[0] : e.a,
      b: Array.isArray(e) ? e[1] : e.b,
      cut: false,
    }));
    // 예약 아크: [{fromHub, toHub, edgeId, fireTick}]. 순수 데이터 — 만기 시 tick()이 소거.
    this._pending = [];
    this._nowTick = 0; // pendingArcs ticksLeft 기준 (tick/hubIgnited가 최신값으로 갱신).
  }

  // ── 간선 절단/복구 (WARDEN-A 배치·제거, §5.2 상시 절단) ──
  cutEdge(id)   { const e = this.edges[id]; if (e) e.cut = true; }
  uncutEdge(id) { const e = this.edges[id]; if (e) e.cut = false; }
  isCut(id)     { const e = this.edges[id]; return e ? e.cut : false; }

  // 허브 발화 → cut 아닌 간선으로 연결된 각 허브에 fireTick(=now+delay) 아크 예약.
  // 동일 대상(toHub) 중복 예약 방지 — 단, cut(사멸 예정) 예약은 중복으로 치지 않음
  //   (그 대상이 다른 살아있는 간선으로 연결돼 있으면 재예약 허용 = "cut 아닌 간선" 요건 충족).
  hubIgnited(hubIdx, nowTick, delayTicks) {
    this._nowTick = nowTick;
    const fireTick = nowTick + delayTicks;
    for (let k = 0; k < this.edges.length; k++) {
      const e = this.edges[k];
      if (e.cut) continue;                          // 예약 전 절단 → 예약 무효(스킵)
      let target = -1;
      if (e.a === hubIdx) target = e.b;
      else if (e.b === hubIdx) target = e.a;
      else continue;
      if (target === hubIdx) continue;              // 자기루프 방지(정상 그래프엔 없음)
      let dup = false;
      for (let p = 0; p < this._pending.length; p++) {
        const pa = this._pending[p];
        if (pa.toHub === target && !this.isCut(pa.edgeId)) { dup = true; break; }
      }
      if (dup) continue;
      this._pending.push({ fromHub: hubIdx, toHub: target, edgeId: e.id, fireTick });
    }
  }

  // 만기 아크 반환·소거 → [{x,y,toHub,fromHub}]. 호출측이 (x,y)를 ignite.
  // 만기 시점에 간선이 cut이면 무효(§5.2 상시 절단 재검사) — 소거만 하고 발화 안 함.
  tick(nowTick) {
    this._nowTick = nowTick;
    const fired = [];
    const remain = [];
    for (let p = 0; p < this._pending.length; p++) {
      const arc = this._pending[p];
      if (nowTick >= arc.fireTick) {
        if (!this.isCut(arc.edgeId)) {              // 만기 재검사: 살아있는 간선만 발화
          const h = this.hubs[arc.toHub];
          fired.push({ x: h.x, y: h.y, toHub: arc.toHub, fromHub: arc.fromHub });
        }
      } else {
        remain.push(arc);
      }
    }
    this._pending = remain;
    return fired;
  }

  // 경고선 렌더용 [{fromHub,toHub,ticksLeft,ax,ay,bx,by}]. cut 간선(사멸 예정)은 미표시.
  pendingArcs() {
    const out = [];
    for (let p = 0; p < this._pending.length; p++) {
      const arc = this._pending[p];
      if (this.isCut(arc.edgeId)) continue;
      const a = this.hubs[arc.fromHub];
      const b = this.hubs[arc.toHub];
      out.push({
        fromHub: arc.fromHub,
        toHub: arc.toHub,
        ticksLeft: Math.max(0, arc.fireTick - this._nowTick),
        ax: a.x, ay: a.y, bx: b.x, by: b.y,
      });
    }
    return out;
  }

  // WARDEN-A용: (x,y) 사거리 range 내 점-선분 최근접 간선 id | null.
  edgeNear(x, y, range) {
    let best = null, bestD = Infinity;
    for (let k = 0; k < this.edges.length; k++) {
      const e = this.edges[k];
      const a = this.hubs[e.a], b = this.hubs[e.b];
      const d = pointSegDist(x, y, a.x, a.y, b.x, b.y);
      if (d <= range && d < bestD) { bestD = d; best = e.id; }
    }
    return best;
  }
}

// ─────────────────────────────────────────────────────────────
// 자가 테스트 (§ B5 검증) — 가드 필수, 프로덕션 미호출.
// 아크 지연/사거리는 balance.js 실수치에서 파생 (매직 넘버 회피 + 스펙 정합 확인).
// ─────────────────────────────────────────────────────────────
export function selfTest() {
  const checks = [];
  const ok = (name, cond, msg) =>
    checks.push({ name, ok: !!cond, msg: cond ? '' : (msg || 'assert failed') });
  const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

  // (a) 허브 발화 → delayTicks 후 연결 허브에서 아크 발화 좌표 반환 ──
  {
    const hubs = [{ x: 2, y: 2 }, { x: 8, y: 2 }, { x: 8, y: 8 }]; // 0,1,2
    const pg = new PowerGrid(hubs, [[0, 1], [1, 2]]);             // 0-1, 1-2
    pg.hubIgnited(0, 0, 5);                                       // 허브0 발화, 지연 5틱
    let firedEarly = 0;
    for (let t = 0; t < 5; t++) firedEarly += pg.tick(t).length;  // 만기 전 무발화
    ok('arc: no fire before delay', firedEarly === 0, `early=${firedEarly}`);
    const fired = pg.tick(5);                                     // 만기틱
    ok('arc: one fire at expiry', fired.length === 1, `n=${fired.length}`);
    ok('arc: target=hub1 coords', fired[0] && fired[0].toHub === 1 &&
      fired[0].x === 8 && fired[0].y === 2, JSON.stringify(fired[0]));
    ok('arc: fromHub recorded', fired[0] && fired[0].fromHub === 0);
    ok('arc: consumed after fire', pg.tick(6).length === 0);
    // 허브1(간선 2개) 발화 → 연결 허브 0,2 모두 예약 ──
    const pg2 = new PowerGrid(hubs, [[0, 1], [1, 2]]);
    pg2.hubIgnited(1, 0, 5);
    const fired2 = pg2.tick(5);
    const targets = fired2.map((f) => f.toHub).sort();
    ok('arc: both neighbors fired', fired2.length === 2 &&
      targets[0] === 0 && targets[1] === 2, JSON.stringify(targets));
  }

  // (b) cutEdge 예약 무효 — 예약 전 절단 & 예약 후 만기 전 절단 ──
  {
    // (b1) 예약 전 절단 → 예약 자체가 생기지 않음
    const pg = new PowerGrid([{ x: 0, y: 0 }, { x: 6, y: 0 }], [[0, 1]]);
    pg.cutEdge(0);
    ok('cut: isCut reflects state', pg.isCut(0) === true);
    pg.hubIgnited(0, 0, 5);
    ok('cut-before: no reservation', pg.pendingArcs().length === 0);
    let n = 0;
    for (let t = 0; t <= 6; t++) n += pg.tick(t).length;
    ok('cut-before: never fires', n === 0, `n=${n}`);
    ok('uncut restores', (pg.uncutEdge(0), pg.isCut(0) === false));

    // (b2) 예약 후 만기 전 절단 → 만기 재검사로 무효
    const pg2 = new PowerGrid([{ x: 0, y: 0 }, { x: 6, y: 0 }], [[0, 1]]);
    pg2.hubIgnited(0, 0, 5);
    ok('cut-after: reserved before cut', pg2.pendingArcs().length === 1);
    pg2.tick(2);
    pg2.cutEdge(0);                                              // 만기 전 절단
    ok('cut-after: warning removed on cut', pg2.pendingArcs().length === 0);
    const f = pg2.tick(5);                                      // 만기 → 재검사 무효
    ok('cut-after: no fire at expiry', f.length === 0, `n=${f.length}`);
    ok('cut-after: reservation consumed', pg2.tick(6).length === 0 &&
      pg2.pendingArcs().length === 0);
  }

  // (c) pendingArcs ticksLeft 카운트다운 + 좌표 ──
  {
    const hubs = [{ x: 3, y: 4 }, { x: 9, y: 4 }];
    const pg = new PowerGrid(hubs, [[0, 1]]);
    pg.hubIgnited(0, 0, 5);
    let pa = pg.pendingArcs();
    ok('pending: 1 warning line', pa.length === 1);
    ok('pending: ticksLeft = delay', pa[0].ticksLeft === 5, `t=${pa[0] && pa[0].ticksLeft}`);
    ok('pending: endpoints = hub coords',
      pa[0].ax === 3 && pa[0].ay === 4 && pa[0].bx === 9 && pa[0].by === 4);
    pg.tick(2);
    pa = pg.pendingArcs();
    ok('pending: countdown after 2 ticks', pa[0].ticksLeft === 3, `t=${pa[0].ticksLeft}`);
    pg.tick(3);
    pa = pg.pendingArcs();
    ok('pending: countdown after 3 ticks', pa[0].ticksLeft === 2, `t=${pa[0].ticksLeft}`);
  }

  // (d) edgeNear 점-선분 거리 정확성 ──
  {
    // 직접 거리 함수 검증 (수평 간선 (0,0)-(10,0))
    ok('dist: perpendicular within seg', near(pointSegDist(5, 3, 0, 0, 10, 0), 3));
    ok('dist: on segment = 0', near(pointSegDist(5, 0, 0, 0, 10, 0), 0));
    ok('dist: clamp past end', near(pointSegDist(13, 0, 0, 0, 10, 0), 3)); // 끝점(10,0) 클램프
    ok('dist: clamp before start', near(pointSegDist(-4, 0, 0, 0, 10, 0), 4));
    // 통합: L자 두 간선 중 최근접 선택
    const hubs = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }];
    const pg = new PowerGrid(hubs, [[0, 1], [0, 2]]);           // 0=수평, 1=수직
    ok('edgeNear: picks horizontal', pg.edgeNear(5, 3, 4) === 0, `got ${pg.edgeNear(5, 3, 4)}`);
    ok('edgeNear: picks vertical', pg.edgeNear(3, 5, 4) === 1, `got ${pg.edgeNear(3, 5, 4)}`);
    ok('edgeNear: out of range = null', pg.edgeNear(5, 3, 2) === null);
    ok('edgeNear: far = null', pg.edgeNear(100, 100, 4) === null);
  }

  const failed = checks.filter((c) => !c.ok);
  return { name: 'power', passed: checks.length - failed.length, failed: failed.length, checks };
}

if (typeof window !== 'undefined') window.__testPower = selfTest;
