// sim/grid.js — 타일 그리드 (SoA typed arrays) + 좌표 변환 + 스테이지/디버그/절차 맵
// 담당 지시서: §3.1 그리드 / §3.2 타일 7종 / §3.4 시티 코어 / §3.3 절차 생성(엔드리스, M5 D-018)
// 계약: PLAN.md §B2. 수치는 config.js / data/balance.js 참조 (매직 넘버 금지).

import { CONFIG } from '../config.js';
import { TILES, FIRE, CORE, WAVES, PROCGEN } from '../data/balance.js';
import { RNG } from '../core/rng.js';

// ── 타일 타입 enum (§3.2, 계약 B2) ────────────────────────────
export const TILE = {
  ROAD: 0, LOW: 1, HIGH: 2, GREEN: 3, WATER: 4, GAS: 5, HUB: 6,
};

// ── 좌표 변환 (로직 타일 정수 → 렌더 px). 유일한 변환 지점 (PLAN §A) ──
export function tileToPx(t) { return t * CONFIG.TILE; }           // 타일 좌상단 px
export function tileCenterPx(t) { return t * CONFIG.TILE + CONFIG.TILE / 2; } // 타일 중심 px

// 타입별 초기 연료 = F × FUEL_BASE × fuelMult (§4.1: 초기값 = F×100, 고층 ×2)
function initialFuel(type) {
  const t = TILES[type];
  return FIRE.FUEL_BASE * t.F * t.fuelMult;
}

// ── 그리드 (§3.1) ─────────────────────────────────────────────
export class Grid {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    const n = w * h;
    this.type = new Uint8Array(n);          // 전 타일 ROAD(0)
    this.fuel = new Float32Array(n);
    this.heat = new Float32Array(n);
    this.suppressed = new Float32Array(n);
    this.burned = new Uint8Array(n);
    this.fuel.fill(initialFuel(TILE.ROAD));  // 기본 ROAD 연료
    this.core = null;                        // {cx,cy} — setCore로 지정
  }

  idx(x, y) { return y * this.w + x; }
  inBounds(x, y) { return x >= 0 && x < this.w && y >= 0 && y < this.h; }

  getType(x, y) { return this.type[this.idx(x, y)]; }

  // setType: 타입 지정 + 셀 초기화 (연료 F×100×fuelMult, 열/소화제/전소 리셋).
  // 맵 구성 단계 전용 — 전소 이후 재사용 없음.
  setType(x, y, t) {
    const i = this.idx(x, y);
    this.type[i] = t;
    this.fuel[i] = initialFuel(t);
    this.heat[i] = 0;
    this.suppressed[i] = 0;
    this.burned[i] = 0;
  }

  // 드론 배치 가능 여부: placeable 타일(도로/녹지) & 미전소. 점유(드론/코어)는 session 판단.
  isPlaceable(x, y) {
    if (!this.inBounds(x, y)) return false;
    const i = this.idx(x, y);
    return TILES[this.type[i]].placeable && this.burned[i] === 0;
  }

  // ── 시티 코어 (§3.4): 3×3, 중심 {cx,cy} ──
  setCore(cx, cy) { this.core = { cx, cy }; }

  coreTiles() {
    const out = [];
    if (!this.core) return out;
    const half = (CORE.SIZE - 1) / 2;
    for (let dy = -half; dy <= half; dy++) {
      for (let dx = -half; dx <= half; dx++) {
        out.push({ x: this.core.cx + dx, y: this.core.cy + dy });
      }
    }
    return out;
  }

  // ── 전소 상태 직렬화 (§14.1 세이브) ──
  serializeBurned() {
    const list = [];
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        if (this.burned[this.idx(x, y)]) list.push([x, y]);
      }
    }
    return list;
  }

  applyBurned(list) {
    for (const [x, y] of list) {
      if (!this.inBounds(x, y)) continue;
      const i = this.idx(x, y);
      this.burned[i] = 1;
      this.heat[i] = 0;
      this.fuel[i] = 0;
    }
  }
}

// ── 스폰존 계산: 맵 외곽 1/3 & 코어 최소거리 이상 (§14.2) ──
// 화점 스폰 후보 타일 목록. campaign/endless 공용.
function computeSpawnZone(w, h, core) {
  const marginX = Math.floor(w * WAVES.SPAWN_OUTER_FRAC);
  const marginY = Math.floor(h * WAVES.SPAWN_OUTER_FRAC);
  const tiles = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const outer = x < marginX || x >= w - marginX || y < marginY || y >= h - marginY;
      if (!outer) continue;
      if (core) {
        const d = Math.hypot(x - core.cx, y - core.cy);
        if (d < WAVES.SPAWN_MIN_CORE_DIST) continue;
      }
      tiles.push({ x, y });
    }
  }
  return tiles;
}

// ── 스테이지 문자 레전드 (gridFromStage 기본 파서용) ──
// stageDef.legend 로 오버라이드 가능. 'C' = 코어 중심 마커(타일은 도로).
const DEFAULT_LEGEND = {
  '.': TILE.ROAD, ' ': TILE.ROAD,
  l: TILE.LOW, h: TILE.HIGH, g: TILE.GREEN,
  w: TILE.WATER, G: TILE.GAS, P: TILE.HUB,
};

// gridFromStage: 스테이지 정의 → {grid, hubs, edges, spawnZone} (M2 본격 사용)
// tiles: 문자열 행 배열 | (x,y)=>typeId 함수.
export function gridFromStage(stageDef) {
  const w = stageDef.w;
  const h = stageDef.h;
  const grid = new Grid(w, h);
  const legend = stageDef.legend || DEFAULT_LEGEND;
  let coreFromChars = null;

  const tiles = stageDef.tiles;
  if (typeof tiles === 'function') {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) grid.setType(x, y, tiles(x, y));
    }
  } else if (Array.isArray(tiles)) {
    for (let y = 0; y < h; y++) {
      const row = tiles[y] || '';
      for (let x = 0; x < w; x++) {
        const ch = row[x];
        if (ch === 'C') { grid.setType(x, y, TILE.ROAD); coreFromChars = { cx: x, cy: y }; continue; }
        const t = legend[ch];
        grid.setType(x, y, t === undefined ? TILE.ROAD : t);
      }
    }
  }

  const core = stageDef.core || coreFromChars || { cx: (w >> 1), cy: (h >> 1) };
  grid.setCore(core.cx, core.cy);

  // hubs: 명시값 우선, 없으면 HUB 타일 스캔
  let hubs = stageDef.hubs;
  if (!hubs) {
    hubs = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) if (grid.getType(x, y) === TILE.HUB) hubs.push({ x, y });
    }
  }
  const edges = stageDef.edges || [];
  const spawnZone = stageDef.spawnZone || computeSpawnZone(w, h, core);
  return { grid, hubs, edges, spawnZone };
}

// ═════════════════════════════════════════════════════════════
// §3.3 절차 생성 (엔드리스) — 7단계 규칙 + 플레이 가능성 검증
// ═════════════════════════════════════════════════════════════
// 코어 인접 링(3×3 둘레 16타일) 최소 배치가능 타일 수 (D-018-2 — M4 근인 반영:
// §4.2 냉각 부재 → 인접 발화 = 코어 즉사이므로 "인접 발화 차단"이 방어 본질.
// 코어 둘레에 드론(도로/녹지)을 세울 자리 ≥N을 보장해야 방어가 성립).
// balance.js PROCGEN.CORE_RING_MIN 승격 완료 [D-019].
const CORE_RING_MIN = PROCGEN.CORE_RING_MIN;

// 4방위(직교) 오프셋 — 도로 인접 판정 / BFS / 코어 스포크 공용.
const ORTHO4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];

// 확산 장벽(불이 안 붙거나 매우 느림): 도로(F 0.1)·수변(F 0). 병목·경로 판정 기준.
function _isFirebreak(t) { return t === TILE.ROAD || t === TILE.WATER; }

// §3.3-2 수변 줄 수: 기본 1~2줄 + opts.extraWaterRows(정수부=확정, 소수부=확률).
// (§8.2 '수로 확장: 수변 +0.4줄' → extraWaterRows=0.4는 40% 확률로 +1줄. D-018-1)
function _waterLineCount(rng, opts) {
  let n = rng.int(PROCGEN.WATER_ROWS_MIN, PROCGEN.WATER_ROWS_MAX);
  const extra = (opts && typeof opts.extraWaterRows === 'number') ? opts.extraWaterRows : 0;
  const whole = Math.floor(extra);
  n += whole;
  const frac = extra - whole;
  if (frac > 0 && rng.chance(frac)) n += 1;
  return n;
}

// §3.3-2 수변 1줄: 맵 가장자리에서 시작하는 랜덤 워크(굴곡).
// 세로줄=상단 가장자리에서 하강, 가로줄=좌측 가장자리에서 우행. 맵 전폭/전고 관통.
function _carveWaterLine(grid, rng) {
  const w = grid.w, h = grid.h;
  const vertical = rng.int(0, 1) === 0;
  if (vertical) {
    let x = rng.int(0, w - 1);
    for (let y = 0; y < h; y++) {
      x = Math.max(0, Math.min(w - 1, x + rng.int(-1, 1)));
      grid.setType(x, y, TILE.WATER);
    }
  } else {
    let y = rng.int(0, h - 1);
    for (let x = 0; x < w; x++) {
      y = Math.max(0, Math.min(h - 1, y + rng.int(-1, 1)));
      grid.setType(x, y, TILE.WATER);
    }
  }
}

// §3.3-3 도로 격자: 4~6칸 간격 직교 그리드 + 15% 셀 제거(제거 셀은 블록으로 잔류).
// 교차 시 수변을 덮어 다리(연결) 형성 — 비수변 영역 연결성 확보(경로 검증에 유리).
function _carveRoads(grid, rng) {
  const w = grid.w, h = grid.h;
  const colStep = rng.int(PROCGEN.ROAD_SPACING_MIN, PROCGEN.ROAD_SPACING_MAX);
  const rowStep = rng.int(PROCGEN.ROAD_SPACING_MIN, PROCGEN.ROAD_SPACING_MAX);
  for (let x = colStep; x < w; x += colStep) {
    for (let y = 0; y < h; y++) {
      if (rng.chance(PROCGEN.ROAD_REMOVE_FRAC)) continue;
      grid.setType(x, y, TILE.ROAD);
    }
  }
  for (let y = rowStep; y < h; y += rowStep) {
    for (let x = 0; x < w; x++) {
      if (rng.chance(PROCGEN.ROAD_REMOVE_FRAC)) continue;
      grid.setType(x, y, TILE.ROAD);
    }
  }
}

// §3.3-4 블록 채움: 현재 저층(=미배치 블록)인 타일 → 저층 70% / 고층 20% / 녹지 10%.
function _fillBlocks(grid, rng) {
  const w = grid.w, h = grid.h;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (grid.getType(x, y) !== TILE.LOW) continue;   // 도로/수변/코어/스포크 제외
      const r = rng.next();
      if (r < PROCGEN.FILL_LOW) grid.setType(x, y, TILE.LOW);
      else if (r < PROCGEN.FILL_LOW + PROCGEN.FILL_HIGH) grid.setType(x, y, TILE.HIGH);
      else grid.setType(x, y, TILE.GREEN);
    }
  }
}

// 코어 중심 = 맵 중앙(§3.4 "중앙 부근"; 28×16 → (14,8), 5×5 링이 항상 경계 내).
function _coreCenter(w, h) { return { cx: w >> 1, cy: h >> 1 }; }

// 코어 인접 링: 3×3 코어 둘레의 5×5 테두리 16타일 좌표.
function _coreRing(core) {
  const half = (CORE.SIZE - 1) / 2;   // 3×3 → 1
  const out = [];
  for (let dy = -half - 1; dy <= half + 1; dy++) {
    for (let dx = -half - 1; dx <= half + 1; dx++) {
      if (Math.abs(dx) <= half && Math.abs(dy) <= half) continue;  // 3×3 내부 제외
      out.push({ x: core.cx + dx, y: core.cy + dy });
    }
  }
  return out;
}

// §3.3-7(a) 코어 배치: 3×3 도로 + 4방위 스포크(주변 도로 확보 → 기존 도로망 연결).
// 스포크는 코어 가장자리 바깥 첫 타일부터 도로를 만나거나 맵 밖까지 뻗음(rng 미사용, 결정론).
function _carveCore(grid, core) {
  grid.setCore(core.cx, core.cy);
  for (const t of grid.coreTiles()) if (grid.inBounds(t.x, t.y)) grid.setType(t.x, t.y, TILE.ROAD);
  const half = (CORE.SIZE - 1) / 2;   // 1
  for (const [dx, dy] of ORTHO4) {
    let x = core.cx + dx * (half + 1);   // 링 변 중앙(코어 바로 바깥)
    let y = core.cy + dy * (half + 1);
    while (grid.inBounds(x, y) && grid.getType(x, y) !== TILE.ROAD) {
      grid.setType(x, y, TILE.ROAD);
      x += dx; y += dy;
    }
  }
}

// §3.3-5 가스 2~4 / 허브 4~7: 도로 인접 블록 타일(코어 5×5 예약 제외)에 시드 셔플로 산포.
function _scatterFacilities(grid, rng, core) {
  const w = grid.w, h = grid.h;
  const reserved = new Set();
  const half = (CORE.SIZE - 1) / 2;
  for (let dy = -half - 1; dy <= half + 1; dy++)
    for (let dx = -half - 1; dx <= half + 1; dx++)
      reserved.add((core.cy + dy) * w + (core.cx + dx));

  const cand = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const t = grid.getType(x, y);
      if (t !== TILE.LOW && t !== TILE.HIGH && t !== TILE.GREEN) continue;  // 블록만
      if (reserved.has(y * w + x)) continue;                                // 코어 예약 제외
      const roadAdj = ORTHO4.some(([dx, dy]) =>
        grid.inBounds(x + dx, y + dy) && grid.getType(x + dx, y + dy) === TILE.ROAD);
      if (roadAdj) cand.push({ x, y });
    }
  }
  // rng 스트림 정렬 유지를 위해 카운트 2개를 항상 뽑고, 값만 후보 수로 클램프(사실상 미발동 방어).
  let gasCount = rng.int(PROCGEN.GAS_MIN, PROCGEN.GAS_MAX);
  let hubCount = rng.int(PROCGEN.HUB_MIN, PROCGEN.HUB_MAX);
  if (gasCount + hubCount > cand.length) {
    hubCount = Math.min(hubCount, cand.length);
    gasCount = Math.min(gasCount, Math.max(0, cand.length - hubCount));
  }
  const picks = rng.shuffle(cand);
  for (let i = 0; i < gasCount; i++) grid.setType(picks[i].x, picks[i].y, TILE.GAS);
  const hubs = [];
  for (let i = 0; i < hubCount; i++) {
    const p = picks[gasCount + i];
    grid.setType(p.x, p.y, TILE.HUB);
    hubs.push({ x: p.x, y: p.y });
  }
  return hubs;
}

// §3.3-6 전력망: 허브 완전그래프의 유클리드 최소 신장 트리(Prim) + 여분 간선 2개(최단순).
// → edges: [[i,j], ...] (허브 인덱스 쌍, PowerGrid 계약 B5).
function _buildPowerEdges(hubs) {
  const n = hubs.length;
  const dist = (a, b) => Math.hypot(hubs[a].x - hubs[b].x, hubs[a].y - hubs[b].y);
  const key = (i, j) => (i < j ? i + ',' + j : j + ',' + i);
  if (n <= 1) return [];
  const inTree = new Array(n).fill(false);
  inTree[0] = true;
  const edges = [];
  const used = new Set();
  for (let k = 1; k < n; k++) {
    let best = Infinity, bi = -1, bj = -1;
    for (let i = 0; i < n; i++) if (inTree[i]) {
      for (let j = 0; j < n; j++) if (!inTree[j]) {
        const dd = dist(i, j);
        if (dd < best) { best = dd; bi = i; bj = j; }
      }
    }
    inTree[bj] = true; edges.push([bi, bj]); used.add(key(bi, bj));
  }
  const rest = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++)
    if (!used.has(key(i, j))) rest.push([i, j, dist(i, j)]);
  rest.sort((a, b) => a[2] - b[2]);
  for (let e = 0; e < rest.length && e < PROCGEN.EXTRA_EDGES; e++) edges.push([rest[e][0], rest[e][1]]);
  return edges;
}

// 검증(b) 확산 경로: 코어에서 비수변 타일 BFS → 비수변 스폰존 타일 도달 가능?
// (수변만 F=0으로 불이 안 붙음 → 비수변 = 가연 연결. 도로는 F 0.1로 느리게 확산.)
function _spreadPathExists(grid, core, spawnZone) {
  const w = grid.w, h = grid.h;
  const seen = new Uint8Array(w * h);
  const stack = [];
  for (const t of grid.coreTiles()) {
    if (!grid.inBounds(t.x, t.y)) continue;
    const i = t.y * w + t.x;
    if (grid.getType(t.x, t.y) !== TILE.WATER && !seen[i]) { seen[i] = 1; stack.push(t.x, t.y); }
  }
  while (stack.length) {
    const y = stack.pop(), x = stack.pop();
    for (const [dx, dy] of ORTHO4) {
      const nx = x + dx, ny = y + dy;
      if (!grid.inBounds(nx, ny)) continue;
      const ni = ny * w + nx;
      if (seen[ni] || grid.getType(nx, ny) === TILE.WATER) continue;
      seen[ni] = 1; stack.push(nx, ny);
    }
  }
  for (const s of spawnZone) {
    if (grid.getType(s.x, s.y) === TILE.WATER) continue;
    if (seen[s.y * w + s.x]) return true;
  }
  return false;
}

// 검증(c) 병목: 장벽(도로/수변) 사이에 낀 폭 ≤3 가연 구간 수(가로·세로 스캔).
// 가장자리로 열린 구간(한쪽만 장벽)은 제외 — 양측이 장벽으로 닫힌 '통로'만 병목으로 집계.
function _countBottlenecks(grid) {
  const w = grid.w, h = grid.h;
  let count = 0;
  const scan = (len, at) => {
    let run = 0, leftClosed = false;
    for (let p = 0; p < len; p++) {
      if (_isFirebreak(at(p))) {
        if (run > 0 && run <= PROCGEN.BOTTLENECK_MAX_WIDTH && leftClosed) count++;
        run = 0; leftClosed = true;
      } else { run++; }
    }
    // 끝에 남은 run은 가장자리로 열린 것 → 병목 아님(무시).
  };
  for (let y = 0; y < h; y++) scan(w, (x) => grid.getType(x, y));
  for (let x = 0; x < w; x++) scan(h, (y) => grid.getType(x, y));
  return count;
}

// 검증(d) 코어 인접 링의 배치 가능(도로/녹지·미전소) 타일 수.
function _coreRingPlaceable(grid, core) {
  let c = 0;
  for (const t of _coreRing(core)) if (grid.isPlaceable(t.x, t.y)) c++;
  return c;
}

// 플레이 가능성 3검증 묶음 → {reachable, bottlenecks, ring}.
function _validateMap(grid, core, spawnZone) {
  return {
    reachable: _spreadPathExists(grid, core, spawnZone),
    bottlenecks: _countBottlenecks(grid),
    ring: _coreRingPlaceable(grid, core),
  };
}

// 후보 맵 1개 생성(seedUsed 고정) — §3.3 순서대로. 코어는 블록 채움 전에 확보(가스/허브 예약 근거).
function _generateCandidate(seedUsed, opts) {
  const rng = new RNG(seedUsed);
  const w = PROCGEN.W, h = PROCGEN.H;
  const grid = new Grid(w, h);

  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) grid.setType(x, y, TILE.LOW); // 기본 블록
  const lines = _waterLineCount(rng, opts);              // 2) 수변
  for (let i = 0; i < lines; i++) _carveWaterLine(grid, rng);
  _carveRoads(grid, rng);                                // 3) 도로 격자
  const core = _coreCenter(w, h);                        // 7a) 코어(선확보)
  _carveCore(grid, core);
  _fillBlocks(grid, rng);                                // 4) 블록 채움
  const hubs = _scatterFacilities(grid, rng, core);      // 5) 가스/허브
  const edges = _buildPowerEdges(hubs);                  // 6) 전력망
  const spawnZone = computeSpawnZone(w, h, core);

  const v = _validateMap(grid, grid.core, spawnZone);    // 7) 검증
  const valid = v.reachable
    && v.bottlenecks >= PROCGEN.BOTTLENECK_MIN_COUNT
    && v.ring >= CORE_RING_MIN;
  return { grid, hubs, edges, spawnZone, valid };
}

// generateEndlessMap: §3.3 절차 생성 + 검증. 같은 seed+opts = 완전 동일 맵(재현성).
// 검증 실패 시 seed+1로 재생성(MAX_RETRIES 상한). 반환 {grid, hubs, edges, seedUsed}.
// (+spawnZone: 세션(§14.2 화점 스폰)이 소비 — additive, 계약 B2/gridFromStage 반환과 정합.)
// opts.extraWaterRows: §8.2 수로 확장 대비(기본 0, D-018-1).
export function generateEndlessMap(seed, opts = {}) {
  const base = seed >>> 0;
  let last = null;
  for (let attempt = 0; attempt <= PROCGEN.MAX_RETRIES; attempt++) {
    const seedUsed = (base + attempt) >>> 0;
    const cand = _generateCandidate(seedUsed, opts);
    last = { grid: cand.grid, hubs: cand.hubs, edges: cand.edges, spawnZone: cand.spawnZone, seedUsed };
    if (cand.valid) return last;
  }
  // 재시도 상한 소진(사실상 도달 불가) — 마지막 후보라도 반환하여 게임을 잇는다(§0.3-1).
  return last;
}

// ── makeTestGrid: 28×16 디버그 맵 (계약 v1.1 승인). 결정론적(랜덤 없음) ──
// 수변 세로 1줄 굴곡 / 도로 격자 / 저층·고층·녹지 혼합 / 가스 2 / 허브 4 / 코어 (14,8).
export function makeTestGrid() {
  const w = 28, h = 16;
  const grid = new Grid(w, h);

  // 1) 블록 기본 = 저층
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) grid.setType(x, y, TILE.LOW);
  }

  // 2) 도로 격자 (세로 x=3,9,15,21,27 / 가로 y=2,8,14)
  const roadCols = [3, 9, 15, 21, 27];
  const roadRows = [2, 8, 14];
  for (let y = 0; y < h; y++) for (const cx of roadCols) grid.setType(cx, y, TILE.ROAD);
  for (let x = 0; x < w; x++) for (const ry of roadRows) grid.setType(x, ry, TILE.ROAD);

  // 3) 저층/고층/녹지 혼합 (현재 저층인 타일만 결정론적 치환)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (grid.getType(x, y) !== TILE.LOW) continue;
      if ((x * 3 + y * 5) % 7 === 0) grid.setType(x, y, TILE.HIGH);
      else if ((x + y * 2) % 9 === 0) grid.setType(x, y, TILE.GREEN);
    }
  }

  // 4) 수변 세로 1줄 굴곡 (x≈6, 굴곡 오프셋 결정론적, 도로열과 미충돌)
  const wave = [0, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 0, 0, 1, 0];
  for (let y = 0; y < h; y++) grid.setType(6 + wave[y], y, TILE.WATER);

  // 5) 가스시설 2개 (도로 인접)
  grid.setType(10, 3, TILE.GAS);
  grid.setType(16, 9, TILE.GAS);

  // 6) 전력허브 4개 (도로 인접) — edges는 링 구성
  const hubs = [{ x: 4, y: 5 }, { x: 20, y: 5 }, { x: 20, y: 11 }, { x: 4, y: 11 }];
  for (const hb of hubs) grid.setType(hb.x, hb.y, TILE.HUB);
  const edges = [[0, 1], [1, 2], [2, 3], [3, 0]]; // MST([0,1],[1,2],[2,3]) + 여분 [3,0]

  // 7) 코어 (14,8) — 3×3 도로 기반
  const core = { cx: 14, cy: 8 };
  grid.setCore(core.cx, core.cy);
  for (const t of grid.coreTiles()) if (grid.inBounds(t.x, t.y)) grid.setType(t.x, t.y, TILE.ROAD);

  const spawnZone = computeSpawnZone(w, h, core);
  return { grid, hubs, edges, spawnZone };
}

// ─────────────────────────────────────────────────────────────
// 자가 테스트 (§ B2 검증) — 가드 필수, 프로덕션 미호출.
// ─────────────────────────────────────────────────────────────
export function selfTest() {
  const checks = [];
  const ok = (name, cond, msg) => checks.push({ name, ok: !!cond, msg: cond ? '' : (msg || 'assert failed') });

  // (1) setType 연료 초기화 = F×100×fuelMult
  {
    const g = new Grid(4, 4);
    g.setType(1, 1, TILE.LOW);   // 0.6×100×1 = 60
    g.setType(2, 1, TILE.HIGH);  // 0.8×100×2 = 160
    g.setType(3, 1, TILE.WATER); // 0
    ok('setType fuel LOW=60', g.fuel[g.idx(1, 1)] === 60, `got ${g.fuel[g.idx(1, 1)]}`);
    ok('setType fuel HIGH×2=160', g.fuel[g.idx(2, 1)] === 160, `got ${g.fuel[g.idx(2, 1)]}`);
    ok('setType fuel WATER=0', g.fuel[g.idx(3, 1)] === 0, `got ${g.fuel[g.idx(3, 1)]}`);
  }

  // (2) 좌표 변환
  ok('tileToPx', tileToPx(3) === 3 * CONFIG.TILE);
  ok('tileCenterPx', tileCenterPx(3) === 3 * CONFIG.TILE + CONFIG.TILE / 2);

  // (3) isPlaceable: 도로/녹지 O, 저층 X, 전소 X
  {
    const g = new Grid(4, 4);
    g.setType(0, 0, TILE.ROAD);
    g.setType(1, 0, TILE.GREEN);
    g.setType(2, 0, TILE.LOW);
    ok('placeable ROAD', g.isPlaceable(0, 0) === true);
    ok('placeable GREEN', g.isPlaceable(1, 0) === true);
    ok('placeable LOW=false', g.isPlaceable(2, 0) === false);
    g.burned[g.idx(0, 0)] = 1;
    ok('placeable burned=false', g.isPlaceable(0, 0) === false);
    ok('placeable OOB=false', g.isPlaceable(-1, 0) === false);
  }

  // (4) 코어 3×3
  {
    const g = new Grid(6, 6);
    g.setCore(3, 3);
    const ct = g.coreTiles();
    ok('coreTiles=9', ct.length === 9, `got ${ct.length}`);
    ok('coreTiles center included', ct.some(t => t.x === 3 && t.y === 3));
    ok('coreTiles corner (2,2)', ct.some(t => t.x === 2 && t.y === 2));
  }

  // (5) serialize/applyBurned 왕복
  {
    const g = new Grid(5, 5);
    g.burned[g.idx(1, 1)] = 1;
    g.burned[g.idx(3, 4)] = 1;
    const list = g.serializeBurned();
    ok('serializeBurned count=2', list.length === 2, `got ${list.length}`);
    const g2 = new Grid(5, 5);
    g2.setType(1, 1, TILE.HIGH); // fuel 160
    g2.applyBurned(list);
    ok('applyBurned sets burned', g2.burned[g2.idx(1, 1)] === 1);
    ok('applyBurned zeroes fuel', g2.fuel[g2.idx(1, 1)] === 0);
  }

  // (6) makeTestGrid 규격
  {
    const { grid, hubs, edges, spawnZone } = makeTestGrid();
    ok('testgrid 28×16', grid.w === 28 && grid.h === 16);
    ok('testgrid core (14,8)', grid.core.cx === 14 && grid.core.cy === 8);
    ok('testgrid hubs=4', hubs.length === 4, `got ${hubs.length}`);
    ok('testgrid edges=4', edges.length === 4);
    let gas = 0, water = 0, hubT = 0, hi = 0, gr = 0;
    for (let y = 0; y < grid.h; y++) for (let x = 0; x < grid.w; x++) {
      const t = grid.getType(x, y);
      if (t === TILE.GAS) gas++; else if (t === TILE.WATER) water++;
      else if (t === TILE.HUB) hubT++; else if (t === TILE.HIGH) hi++; else if (t === TILE.GREEN) gr++;
    }
    ok('testgrid gas=2', gas === 2, `got ${gas}`);
    ok('testgrid water=16 (세로1줄)', water === 16, `got ${water}`);
    ok('testgrid hub tiles=4', hubT === 4, `got ${hubT}`);
    ok('testgrid has high', hi > 0);
    ok('testgrid has green', gr > 0);
    ok('testgrid spawnZone nonempty', spawnZone.length > 0);
    // 각 허브가 도로 인접 (§3.3-5)
    const roadAdj = hubs.every(hb => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) =>
      grid.inBounds(hb.x + dx, hb.y + dy) && grid.getType(hb.x + dx, hb.y + dy) === TILE.ROAD));
    ok('testgrid hubs road-adjacent', roadAdj);
  }

  // (7) 결정론: makeTestGrid 2회 동일
  {
    const a = makeTestGrid().grid, b = makeTestGrid().grid;
    let same = true;
    for (let i = 0; i < a.type.length; i++) if (a.type[i] !== b.type[i]) { same = false; break; }
    ok('makeTestGrid deterministic', same);
  }

  // (8) generateEndlessMap — §3.3 절차 생성 + 플레이 가능성 검증 + 시드 재현성 (M5)
  {
    const typeEq = (a, b) => {
      if (a.type.length !== b.type.length) return false;
      for (let i = 0; i < a.type.length; i++) if (a.type[i] !== b.type[i]) return false;
      return true;
    };
    const fuelEq = (a, b) => {
      for (let i = 0; i < a.fuel.length; i++) if (a.fuel[i] !== b.fuel[i]) return false;
      return true;
    };

    // (8a) 동일 시드 2회 → type/fuel 완전 일치 & seedUsed 동일, 상이 시드 → 불일치
    const A = generateEndlessMap(12345), B = generateEndlessMap(12345);
    ok('endless deterministic type', typeEq(A.grid, B.grid));
    ok('endless deterministic fuel', fuelEq(A.grid, B.grid));
    ok('endless same seedUsed', A.seedUsed === B.seedUsed, `${A.seedUsed} vs ${B.seedUsed}`);
    const C = generateEndlessMap(999);
    ok('endless different seed differs', !typeEq(A.grid, C.grid));

    // (8b) 반환 규격
    ok('endless 28×16', A.grid.w === PROCGEN.W && A.grid.h === PROCGEN.H);
    ok('endless core set', !!A.grid.core && A.grid.core.cx === (PROCGEN.W >> 1));
    ok('endless hubs in range', A.hubs.length >= PROCGEN.HUB_MIN && A.hubs.length <= PROCGEN.HUB_MAX, `got ${A.hubs.length}`);
    ok('endless spawnZone nonempty', !!A.spawnZone && A.spawnZone.length > 0);

    // (8c) 100 시드 전수: 검증 통과(재시도 포함) + §3.3 범위/허브 도로인접/엣지 수
    let allValid = true, allRanges = true, allReach = true, allBn = true, allRing = true, allAdj = true;
    let firstBad = -1;
    for (let s = 1; s <= 100; s++) {
      const m = generateEndlessMap(s);
      const v = _validateMap(m.grid, m.grid.core, m.spawnZone);   // 반환 맵 독립 재검증
      if (!v.reachable) allReach = false;
      if (v.bottlenecks < PROCGEN.BOTTLENECK_MIN_COUNT) allBn = false;
      if (v.ring < CORE_RING_MIN) allRing = false;
      const pass = v.reachable && v.bottlenecks >= PROCGEN.BOTTLENECK_MIN_COUNT && v.ring >= CORE_RING_MIN;
      if (!pass) { allValid = false; if (firstBad < 0) firstBad = s; }

      let gas = 0, water = 0, hi = 0, gr = 0;
      const t = m.grid.type;
      for (let i = 0; i < t.length; i++) {
        if (t[i] === TILE.GAS) gas++; else if (t[i] === TILE.WATER) water++;
        else if (t[i] === TILE.HIGH) hi++; else if (t[i] === TILE.GREEN) gr++;
      }
      if (gas < PROCGEN.GAS_MIN || gas > PROCGEN.GAS_MAX) allRanges = false;
      if (m.hubs.length < PROCGEN.HUB_MIN || m.hubs.length > PROCGEN.HUB_MAX) allRanges = false;
      if (water <= 0 || hi <= 0 || gr <= 0) allRanges = false;

      const adj = m.hubs.every((hb) => ORTHO4.some(([dx, dy]) =>
        m.grid.inBounds(hb.x + dx, hb.y + dy) && m.grid.getType(hb.x + dx, hb.y + dy) === TILE.ROAD));
      if (!adj) allAdj = false;

      const n = m.hubs.length;
      const wantEdges = (n - 1) + Math.min(PROCGEN.EXTRA_EDGES, (n * (n - 1)) / 2 - (n - 1));
      if (m.edges.length !== wantEdges) allRanges = false;
    }
    ok('endless 100 seeds all valid', allValid, `first bad seed ${firstBad}`);
    ok('endless 100 seeds reachable', allReach);
    ok('endless 100 seeds bottleneck≥2', allBn);
    ok('endless 100 seeds coreRing≥5', allRing);
    ok('endless 100 seeds hubs road-adjacent', allAdj);
    ok('endless 100 seeds ranges (gas/hub/water/high/green/edges)', allRanges);

    // (8d) extraWaterRows 효과 + opts 재현성
    let sumBase = 0, sumMore = 0;
    for (let s = 1; s <= 20; s++) {
      const m0 = generateEndlessMap(s, { extraWaterRows: 0 });
      const m2 = generateEndlessMap(s, { extraWaterRows: 2 });
      const cnt = (g) => { let c = 0; for (let i = 0; i < g.type.length; i++) if (g.type[i] === TILE.WATER) c++; return c; };
      sumBase += cnt(m0.grid); sumMore += cnt(m2.grid);
    }
    ok('endless extraWaterRows increases water', sumMore > sumBase, `base ${sumBase} more ${sumMore}`);
    const P = generateEndlessMap(7, { extraWaterRows: 1 });
    const Q = generateEndlessMap(7, { extraWaterRows: 1 });
    ok('endless opts deterministic', typeEq(P.grid, Q.grid));
    ok('endless opts changes map vs base', !typeEq(generateEndlessMap(7).grid, P.grid));
  }

  const failed = checks.filter(c => !c.ok);
  return { name: 'grid', passed: checks.length - failed.length, failed: failed.length, checks };
}

if (typeof window !== 'undefined') window.__testGrid = selfTest;
