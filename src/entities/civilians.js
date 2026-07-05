// entities/civilians.js — 3챕터 잔류민(시민) 구조. 계약 B14.
// 담당 지시서: §3.2(시민)·§1.3(3-2 SHEPHERD 시민 구조). 결정: D-016-6·D-010-5.
// 규칙: 그룹 대기 → SHEPHERD 사거리 진입 시 코어로 이동 개시(도로/녹지 BFS, 발화/전소/불연 회피,
//       경로 없으면 대기), 1타일/초 이동, 코어 도달 = 구조. 사망 메커니즘 없음(지시서 미정의).
// 구조 수는 런타임 표시만(세이브 스키마 §14.1 불변, D-016-6). sim(grid/fire)은 읽기 전용 소비.

import { CONFIG } from '../config.js';
import { TILE, Grid } from '../sim/grid.js';

// 초당 1타일 → 틱당 진행률 1/TPS(§ balance 시간규칙). 매직 넘버 아님.
const TICKS_PER_SEC = CONFIG.TPS;
// BFS 4-이웃(구조 상수). 시민은 직교 이동만(대각 금지 — 도로 격자 정합).
const ADJ4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];

// 상태 토큰(구조 열거값).
const WAIT = 'wait';       // SHEPHERD 미도달 — 정지 대기
const MOVE = 'move';       // 유도됨 — 코어로 이동(경로 없으면 제자리 대기하며 재탐색)
const RESCUED = 'rescued'; // 코어 도달 — 구조 완료

// ── 시민 엔티티(렌더 소비: x,y 논리 타일 / rx,ry 보간 렌더 좌표(타일 단위)) ──
class Civilian {
  constructor(x, y, ox, oy) {
    this.x = x; this.y = y;          // 현재 논리 타일
    this.state = WAIT;
    this.target = null;              // 다음 이동 타일 {x,y}
    this.progress = 0;               // 현재 타일→target 진행률 [0,1)
    this.ox = ox; this.oy = oy;      // 그룹 렌더 지터(고정 오프셋, 결정론적)
    this.rx = x + ox; this.ry = y + oy;
  }
}

export class CivilianManager {
  constructor(grid, rng) {
    this.grid = grid;
    this.rng = rng;                  // 렌더 지터용(결정론 — session RNG 소비)
    this.list = [];
    this.rescued = 0;
    this.lost = 0;                   // 사망 없음(D-016-6) — 항상 0
    this.onRescued = null;           // (civ)
    this.onLost = null;              // (civ) — 미발화(사망 메커니즘 없음)
    // 코어 타일 인덱스 집합(구조 도달 판정 + BFS 목표).
    this._coreSet = new Set();
    for (const t of grid.coreTiles()) if (grid.inBounds(t.x, t.y)) this._coreSet.add(grid.idx(t.x, t.y));
  }

  // spawnGroup(§3.2): (x,y)에 n명 대기 상태로 배치. 렌더 지터로 그룹 분산.
  spawnGroup(x, y, n) {
    for (let k = 0; k < n; k++) {
      const ox = this.rng ? this.rng.range(-0.3, 0.3) : 0;
      const oy = this.rng ? this.rng.range(-0.3, 0.3) : 0;
      this.list.push(new Civilian(x, y, ox, oy));
    }
  }

  // tick(계약 B14): ctx{drones, fireSim, session}. SHEPHERD 유도 판정 + 이동 + 구조 정산.
  tick(ctx) {
    const drones = ctx.drones;
    const fireSim = ctx.fireSim;
    for (let k = 0; k < this.list.length; k++) {
      const c = this.list[k];
      if (c.state === RESCUED) continue;
      if (c.state === WAIT) {
        if (this._triggered(c, drones)) { c.state = MOVE; this._beginStep(c, fireSim); }
        else { this._syncRender(c); continue; }
      }
      // MOVE: 경로 없으면 제자리 대기하며 재탐색(경로 열리면 진행).
      if (!c.target) { this._beginStep(c, fireSim); this._syncRender(c); continue; }
      c.progress += 1 / TICKS_PER_SEC;
      if (c.progress >= 1) {
        c.x = c.target.x; c.y = c.target.y;
        c.progress = 0; c.target = null;
        if (this._coreSet.has(this.grid.idx(c.x, c.y))) { this._rescue(c); continue; }
        this._beginStep(c, fireSim);          // 다음 타일 재탐색(변화한 화선 반영)
      }
      this._syncRender(c);
    }
  }

  // SHEPHERD 사거리(ORACLE 버프 포함) 내 진입 여부 — 계열 무관(§5.2 base 시민 유도).
  _triggered(c, drones) {
    if (!drones || !drones.list) return false;
    for (const d of drones.list) {
      if (d.type !== 'shepherd') continue;
      const R = drones.rangeAt ? drones.rangeAt(d) : d.range;
      const dx = d.x - c.x, dy = d.y - c.y;
      if (dx * dx + dy * dy <= R * R) return true;
    }
    return false;
  }

  // 다음 스텝 확정: 코어로 BFS → path[0]을 target. 경로 없으면 target=null(제자리 대기).
  _beginStep(c, fireSim) {
    const path = this._findPath(c.x, c.y, fireSim);
    if (path === null) { c.target = null; return; }   // 경로 없음 → 대기
    if (path.length === 0) { this._rescue(c); return; } // 이미 코어 위
    c.target = path[0];
    c.progress = 0;
  }

  // 통행 가능: 도로/녹지 & 미전소 & 미발화(발화/전소/불연 회피). 코어 타일은 목표로 별도 허용.
  _passable(x, y, fireSim) {
    const g = this.grid;
    if (!g.inBounds(x, y)) return false;
    const t = g.getType(x, y);
    if (t !== TILE.ROAD && t !== TILE.GREEN) return false;
    const i = g.idx(x, y);
    if (g.burned[i]) return false;
    if (fireSim && fireSim.isBurning(x, y)) return false;
    return true;
  }

  // BFS: (sx,sy)→최근접 코어 타일. → 다음 스텝부터의 경로 배열 | [](코어 위) | null(경로 없음).
  _findPath(sx, sy, fireSim) {
    const g = this.grid;
    const start = g.idx(sx, sy);
    if (this._coreSet.has(start)) return [];
    const prev = new Int32Array(g.w * g.h).fill(-1);
    const seen = new Uint8Array(g.w * g.h);
    const q = new Int32Array(g.w * g.h);
    let head = 0, tail = 0;
    q[tail++] = start; seen[start] = 1;
    let found = -1;
    while (head < tail) {
      const cur = q[head++];
      const cx = cur % g.w, cy = (cur / g.w) | 0;
      for (let a = 0; a < 4; a++) {
        const nx = cx + ADJ4[a][0], ny = cy + ADJ4[a][1];
        if (!g.inBounds(nx, ny)) continue;
        const ni = g.idx(nx, ny);
        if (seen[ni]) continue;
        const isCore = this._coreSet.has(ni);
        if (!isCore && !this._passable(nx, ny, fireSim)) continue;
        seen[ni] = 1; prev[ni] = cur;
        if (isCore) { found = ni; head = tail; break; } // 조기 종료
        q[tail++] = ni;
      }
    }
    if (found < 0) return null;
    const path = [];
    let c = found;
    while (c !== start) {
      path.push({ x: c % g.w, y: (c / g.w) | 0 });
      c = prev[c];
    }
    path.reverse();
    return path;
  }

  _rescue(c) {
    c.state = RESCUED;
    c.target = null; c.progress = 0;
    this._syncRender(c);
    this.rescued += 1;
    if (this.onRescued) this.onRescued(c);
  }

  // 렌더 좌표 보간: 현재 타일↔target 사이 progress 선형 + 그룹 지터.
  _syncRender(c) {
    if (c.target) {
      c.rx = c.x + (c.target.x - c.x) * c.progress + c.ox;
      c.ry = c.y + (c.target.y - c.y) * c.progress + c.oy;
    } else {
      c.rx = c.x + c.ox;
      c.ry = c.y + c.oy;
    }
  }
}

// ─────────────────────────────────────────────────────────────
// 자가 테스트 (§B14 검증) — 가드 필수, 프로덕션 미호출.
// 실 Grid로 BFS/유도/구조/경로차단 검증. drones/fireSim은 경량 목.
// ─────────────────────────────────────────────────────────────
export function selfTest() {
  const checks = [];
  const ok = (name, cond, msg) => checks.push({ name, ok: !!cond, msg: cond ? '' : (msg || 'assert failed') });

  // 테스트용 결정론 rng 목(range만 사용).
  const rng = { range: () => 0 };
  const noFire = { isBurning: () => false };

  // 도로 복도가 있는 그리드: 코어 (7,5) 3×3, y=5 전 행 도로, 시민 스폰 (1,5).
  const mkGrid = () => {
    const g = new Grid(15, 11);
    for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) g.setType(x, y, TILE.LOW);
    for (let x = 0; x < g.w; x++) g.setType(x, 5, TILE.ROAD); // 수평 도로 복도
    g.setCore(7, 5);
    for (const t of g.coreTiles()) g.setType(t.x, t.y, TILE.ROAD); // 코어 3×3 도로
    return g;
  };

  // (a) SHEPHERD 미배치 → 대기(이동 없음) ──
  {
    const g = mkGrid();
    const cm = new CivilianManager(g, rng);
    cm.spawnGroup(1, 5, 3);
    const drones = { list: [], rangeAt: (d) => d.range };
    for (let i = 0; i < 50; i++) cm.tick({ drones, fireSim: noFire, session: null });
    ok('no shepherd → all wait', cm.list.every((c) => c.state === 'wait') && cm.rescued === 0);
  }

  // (b) SHEPHERD 사거리 진입 → 코어로 유도 → 구조 ──
  {
    const g = mkGrid();
    const cm = new CivilianManager(g, rng);
    cm.spawnGroup(1, 5, 3);
    let rescuedCb = 0;
    cm.onRescued = () => rescuedCb++;
    // SHEPHERD를 시민 근처(2,5) 사거리 6으로 배치 → (1,5) 커버.
    const drones = { list: [{ type: 'shepherd', x: 2, y: 5, range: 6 }], rangeAt: (d) => d.range };
    // 6타일 이동 × 10틱/타일 = 60틱 + 여유.
    let ticks = 0;
    while (cm.rescued < 3 && ticks < 400) { cm.tick({ drones, fireSim: noFire, session: null }); ticks++; }
    ok('shepherd guides → all rescued', cm.rescued === 3, `rescued=${cm.rescued} ticks=${ticks}`);
    ok('onRescued fired per civ', rescuedCb === 3, `cb=${rescuedCb}`);
    ok('rescued civ state', cm.list.every((c) => c.state === 'rescued'));
    ok('no deaths', cm.lost === 0);
    // 1타일/초(=10틱) 속도: 첫 구조는 최소 이동거리(1→코어경계) 이상 소요.
    ok('move speed ~1 tile/sec', ticks >= TICKS_PER_SEC, `ticks=${ticks}`);
  }

  // (c) 경로 없음(코어 봉쇄) → 대기(구조 0) ──
  {
    const g = mkGrid();
    // 코어 인접 도로를 전부 저층(통행 불가)로 막아 봉쇄.
    for (let y = 3; y <= 7; y++) for (let x = 5; x <= 9; x++) {
      if (!(x >= 6 && x <= 8 && y >= 4 && y <= 6)) g.setType(x, y, TILE.LOW);
    }
    // 복도도 코어 앞에서 끊김: (5,5)~(9,5) 저층(위에서 처리됨). 시민 (1,5)는 도로지만 코어 도달 불가.
    const cm = new CivilianManager(g, rng);
    cm.spawnGroup(1, 5, 2);
    const drones = { list: [{ type: 'shepherd', x: 2, y: 5, range: 6 }], rangeAt: (d) => d.range };
    for (let i = 0; i < 100; i++) cm.tick({ drones, fireSim: noFire, session: null });
    ok('blocked core → no rescue', cm.rescued === 0, `rescued=${cm.rescued}`);
    ok('triggered but stuck stays move', cm.list.every((c) => c.state === 'move'));
  }

  // (d) 발화 타일 회피(BFS가 발화 타일 통과 안 함) ──
  {
    const g = mkGrid();
    const burningSet = new Set([g.idx(4, 5)]); // 복도 중간 (4,5) 발화 → 우회 필요하나 우회로 없음
    const fireSim = { isBurning: (x, y) => burningSet.has(g.idx(x, y)) };
    const cm = new CivilianManager(g, rng);
    cm.spawnGroup(1, 5, 1);
    const drones = { list: [{ type: 'shepherd', x: 2, y: 5, range: 6 }], rangeAt: (d) => d.range };
    // 유도 개시 후 경로 탐색: (4,5) 발화로 직선 차단, 상하 저층 → 우회 불가 → 대기.
    for (let i = 0; i < 60; i++) cm.tick({ drones, fireSim, session: null });
    ok('avoids burning tile (no rescue via fire)', cm.rescued === 0 && cm.list[0].state === 'move');
    // 발화 해소 후 경로 개통 → 구조.
    burningSet.clear();
    let ticks = 0;
    while (cm.rescued < 1 && ticks < 400) { cm.tick({ drones, fireSim, session: null }); ticks++; }
    ok('rescued after fire clears', cm.rescued === 1, `rescued=${cm.rescued}`);
  }

  const failed = checks.filter((c) => !c.ok);
  return { name: 'civilians', passed: checks.length - failed.length, failed: failed.length, checks };
}

if (typeof window !== 'undefined') window.__testCivilians = selfTest;
