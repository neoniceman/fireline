// ui/minimap.js — 우상단 소형 미니맵 (지시서 §12.3 HUD / 계약 B19) — 큰 맵(32×18) 전용.
// 담당: ui-ux. 구성: 지형 축소 스냅샷(1회 베이크) + 발화 타일 점 + 코어 마커(베이크) + 뷰포트 사각형.
//   탭 → 카메라 이동(input.centerOn). 갱신은 저빈도(초당 2회 — MINI.UPDATE_MS).
// 규약: 정적 지형은 generateTexture 1회 베이크(§2.3). 매 프레임 재드로잉은 점/뷰포트(경량)만.
// world 변환(팬/줌)은 bind()로 주입된 world 컨테이너에서 읽는다(개별 오브젝트 이동 금지 — 좌표 규약).

import { Container, Graphics, Sprite, Rectangle } from 'pixi.js';
import { CONFIG } from '../config.js';
import { PALETTE } from '../vfx/vectorArt.js';
import { UI } from './uiKit.js';

// 미니맵 지오메트리 상수 (밸런스 아님). 활성 임계는 "큰 맵" 판정(32×18).
const MINI = Object.freeze({
  MAX_W: 176,
  MAX_H: 108,
  MIN_CELL: 3,
  MARGIN: 12,
  TOP_BAR: 52,        // HUD 상단 바 아래로 배치(§12.3 침해 회피)
  UPDATE_MS: 500,     // 초당 2회
  DOT_R: 1.6,
  MIN_W_TILES: 30,    // 활성 최소 가로 타일 수
  MIN_H_TILES: 17,    // 활성 최소 세로 타일 수
});

// 타일 타입 → 미니맵 색(PALETTE만). 인덱스 = grid.TILE enum(ROAD..HUB).
const TYPE_COLOR = [
  PALETTE.road, PALETTE.low, PALETTE.high, PALETTE.green, PALETTE.water, PALETTE.gas, PALETTE.hub,
];

// 큰 맵 여부(계약: 이 임계 미만이면 gameView가 미니맵을 생성하지 않음).
export function minimapApplies(grid) {
  return !!grid && grid.w >= MINI.MIN_W_TILES && grid.h >= MINI.MIN_H_TILES;
}

export class Minimap {
  constructor(ctx, session) {
    this.ctx = ctx;
    this.session = session;
    this._input = null;
    this._world = null;
    this._accum = 0;

    const grid = session.grid;
    this._grid = grid;
    const cell = Math.max(MINI.MIN_CELL, Math.floor(Math.min(MINI.MAX_W / grid.w, MINI.MAX_H / grid.h)));
    this._cell = cell;
    this._w = grid.w * cell;
    this._h = grid.h * cell;

    this.container = new Container();
    this.container.label = 'minimap';
    this.container.eventMode = 'static';
    this.container.cursor = 'pointer';
    this.container.hitArea = new Rectangle(0, 0, this._w, this._h);

    // 프레임 배경.
    this._frame = new Graphics();
    this.container.addChild(this._frame);

    // 지형 스냅샷(1회 베이크) → Sprite.
    this._terrainTex = null;
    this._terrainSprite = this._bakeTerrain(ctx.app, grid, cell);
    if (this._terrainSprite) this.container.addChild(this._terrainSprite);

    // 발화 점 + 뷰포트(경량, 저빈도 재드로잉).
    this._dots = new Graphics();
    this._viewport = new Graphics();
    this.container.addChild(this._dots, this._viewport);

    this._drawFrame();
    this._bindEvents();
    this.resize();
  }

  // 카메라(world) + 입력(centerOn) 주입. gameView가 load 시 호출.
  bind({ input, world }) {
    this._input = input || null;
    this._world = world || null;
    return this;
  }

  // ── 지형 베이크: 타일 색 rect + 코어 마커를 Graphics 1장에 그린 뒤 generateTexture → Sprite ──
  _bakeTerrain(app, grid, cell) {
    const g = new Graphics();
    g.rect(0, 0, this._w, this._h).fill({ color: PALETTE.bg, alpha: 1 });
    for (let y = 0; y < grid.h; y++) {
      for (let x = 0; x < grid.w; x++) {
        const type = (typeof grid.getType === 'function') ? grid.getType(x, y) : 0;
        const col = TYPE_COLOR[type] || PALETTE.road;
        g.rect(x * cell, y * cell, cell, cell).fill({ color: col, alpha: 1 });
      }
    }
    // 코어 3×3 마커(베이크 포함 — 정적).
    if (grid.core && typeof grid.coreTiles === 'function') {
      for (const t of grid.coreTiles()) {
        g.rect(t.x * cell, t.y * cell, cell, cell).fill({ color: PALETTE.douser, alpha: 0.85 });
      }
    }
    const r = app && app.renderer;
    if (r && typeof r.generateTexture === 'function') {
      try {
        this._terrainTex = r.generateTexture(g);
        g.destroy();
        const sp = new Sprite(this._terrainTex);
        return sp;
      } catch (e) { /* 폴백: Graphics 직접 사용 */ }
    }
    // 렌더러 부재(테스트/헤드리스) → 정적 Graphics 그대로(1회 드로잉, 재드로잉 없음).
    return g;
  }

  _drawFrame() {
    const g = this._frame;
    g.clear();
    g.rect(-2, -2, this._w + 4, this._h + 4)
      .fill({ color: PALETTE.bg, alpha: 0.55 })
      .stroke({ width: UI.STROKE, color: PALETTE.uiPrimary, alpha: 0.6, join: 'round' });
  }

  _bindEvents() {
    this.container.on('pointertap', (e) => {
      if (e && e.stopPropagation) e.stopPropagation();
      this._seek(e);
    });
  }

  // 탭 위치 → 타일 → 카메라 중앙 이동(input.centerOn).
  _seek(e) {
    if (!this._input || typeof this._input.centerOn !== 'function') return;
    let lx = 0; let ly = 0;
    if (e && typeof this.container.toLocal === 'function' && e.global) {
      const p = this.container.toLocal(e.global);
      lx = p.x; ly = p.y;
    } else if (e) { lx = (e.globalX || 0); ly = (e.globalY || 0); }
    const tx = Math.floor(lx / this._cell);
    const ty = Math.floor(ly / this._cell);
    if (tx < 0 || ty < 0 || tx >= this._grid.w || ty >= this._grid.h) return;
    this._input.centerOn(tx, ty);
  }

  // 저빈도 갱신(초당 2회): 발화 점 + 뷰포트 사각형.
  update(dtMS) {
    this._accum += (dtMS || 0);
    if (this._accum < MINI.UPDATE_MS) return;
    this._accum = 0;
    this._drawDots();
    this._drawViewport();
  }

  _drawDots() {
    const g = this._dots;
    g.clear();
    const s = this.session;
    const fs = s && s.fireSim;
    const cell = this._cell;
    if (fs && typeof fs.burningTiles === 'function') {
      let tiles = [];
      try { tiles = fs.burningTiles() || []; } catch (e) { tiles = []; }
      for (const t of tiles) {
        if (!t) continue;
        g.circle(t.x * cell + cell / 2, t.y * cell + cell / 2, MINI.DOT_R)
          .fill({ color: PALETTE.emberHigh, alpha: 0.95 });
      }
    }
  }

  _drawViewport() {
    const g = this._viewport;
    g.clear();
    const world = this._world;
    if (!world) return;
    const scale = (world.scale && world.scale.x) || 1;
    const cell = this._cell;
    // 화면(0,0)-(W,H)에 대응하는 월드 픽셀 → 타일 → 미니맵 셀.
    const wpxToMini = (wpx) => (wpx / CONFIG.TILE) * cell;
    const wx0 = (0 - (world.x || 0)) / scale;
    const wy0 = (0 - (world.y || 0)) / scale;
    const wx1 = (CONFIG.LOGICAL_W - (world.x || 0)) / scale;
    const wy1 = (CONFIG.LOGICAL_H - (world.y || 0)) / scale;
    let mx0 = wpxToMini(wx0); let my0 = wpxToMini(wy0);
    let mx1 = wpxToMini(wx1); let my1 = wpxToMini(wy1);
    mx0 = Math.max(0, Math.min(this._w, mx0));
    my0 = Math.max(0, Math.min(this._h, my0));
    mx1 = Math.max(0, Math.min(this._w, mx1));
    my1 = Math.max(0, Math.min(this._h, my1));
    const rw = Math.max(2, mx1 - mx0);
    const rh = Math.max(2, my1 - my0);
    g.rect(mx0, my0, rw, rh)
      .stroke({ width: UI.STROKE, color: PALETTE.uiAccent, alpha: 0.9, join: 'round' });
  }

  resize() {
    const W = CONFIG.LOGICAL_W;
    this.container.x = W - MINI.MARGIN - this._w;
    this.container.y = MINI.TOP_BAR + MINI.MARGIN;
  }

  destroy() {
    if (this._terrainTex && typeof this._terrainTex.destroy === 'function') this._terrainTex.destroy(true);
    this._terrainTex = null;
    this.container.destroy({ children: true });
  }
}
