// core/input.js — 포인터 통합 입력 (지시서 §12.2: 탭=클릭 / 드래그=팬 / 휠·핀치=줌 0.6~1.6) / 계약 B10
// 담당: ui-ux. Pixi 이벤트 우선(stage.eventMode='static' + hitArea=screen). 휠은 데스크톱 전용 canvas DOM 이벤트.
// 좌표: Pixi federated event.global 은 렌더러 논리좌표(1280×720)로 이미 매핑됨 → 레터박스 역산 불필요.
// 카메라 = world 컨테이너 position/scale 조작(개별 오브젝트 이동 금지 — SKILL 좌표 규약).

import { CONFIG } from '../config.js';
import { tileToPx } from '../sim/grid.js';

// ── 입력 지오메트리 상수 (드로잉/제스처 임계값 — 밸런스 수치 아님) ──
const INPUT = Object.freeze({
  TAP_MOVE_MAX: 10,   // px(논리): 이 이하 이동은 탭으로 판정
  WHEEL_STEP: 0.0015, // 휠 deltaY → 스케일 지수 계수
  PINCH_MIN_DIST: 24, // px: 핀치 유효 최소 손가락 간격
});

export class InputController {
  // world = 카메라 컨테이너 (position/scale 조작 대상)
  constructor(app, world) {
    this._app = app;
    this._world = world;
    this._enabled = false;
    // hover(D-026-1·9): 데스크톱 포인터 호버 → 배치 하이라이트용 타일 이벤트(additive — 터치는 미발생).
    this._handlers = { tap: [], panstart: [], zoomchange: [], hover: [] };

    this._pointers = new Map(); // pointerId → {x,y} (현재 global)
    this._worldPx = { w: 0, h: 0 };
    this._downPos = null;
    this._moved = false;
    this._panning = false;
    this._pinchDist = 0;

    this._onDown = this._onDown.bind(this);
    this._onMove = this._onMove.bind(this);
    this._onUp = this._onUp.bind(this);
    this._onWheel = this._onWheel.bind(this);
  }

  enable() {
    if (this._enabled) return;
    this._enabled = true;
    const stage = this._app.stage;
    // 화면 전 영역에서 포인터 이벤트 수신 (빈 타일 포함).
    stage.eventMode = 'static';
    stage.hitArea = this._app.screen;
    stage.on('pointerdown', this._onDown);
    stage.on('pointermove', this._onMove);
    stage.on('pointerup', this._onUp);
    stage.on('pointerupoutside', this._onUp);
    // 데스크톱 휠 줌 — 모바일은 핀치. passive:false 로 페이지 스크롤 차단.
    const canvas = this._app.canvas;
    if (canvas && canvas.addEventListener) canvas.addEventListener('wheel', this._onWheel, { passive: false });
  }

  disable() {
    if (!this._enabled) return;
    this._enabled = false;
    const stage = this._app.stage;
    stage.off('pointerdown', this._onDown);
    stage.off('pointermove', this._onMove);
    stage.off('pointerup', this._onUp);
    stage.off('pointerupoutside', this._onUp);
    const canvas = this._app.canvas;
    if (canvas && canvas.removeEventListener) canvas.removeEventListener('wheel', this._onWheel);
    this._pointers.clear();
    this._panning = false;
  }

  // evt: 'tap' | 'panstart' | 'zoomchange' | 'hover'
  on(evt, fn) {
    if (this._handlers[evt]) this._handlers[evt].push(fn);
    return this;
  }

  _emit(evt, payload) {
    const list = this._handlers[evt];
    if (!list) return;
    for (let i = 0; i < list.length; i++) list[i](payload);
  }

  // 팬 경계용 월드 픽셀 크기.
  setWorldSize(wPx, hPx) {
    this._worldPx.w = wPx;
    this._worldPx.h = hPx;
    this._clamp();
  }

  // 화면(논리) 좌표 → 타일. world 변환(position/scale) 역산.
  screenToTile(sx, sy) {
    const s = this._world.scale.x || 1;
    const wx = (sx - this._world.x) / s;
    const wy = (sy - this._world.y) / s;
    return { tileX: Math.floor(wx / CONFIG.TILE), tileY: Math.floor(wy / CONFIG.TILE) };
  }

  // 타일을 화면 중앙에 오도록 카메라 이동.
  centerOn(tileX, tileY) {
    const s = this._world.scale.x || 1;
    const cx = tileToPx(tileX) + CONFIG.TILE / 2;
    const cy = tileToPx(tileY) + CONFIG.TILE / 2;
    this._world.x = CONFIG.LOGICAL_W / 2 - cx * s;
    this._world.y = CONFIG.LOGICAL_H / 2 - cy * s;
    this._clamp();
  }

  // ── 포인터 핸들러 ──
  _onDown(e) {
    const g = e.global;
    this._pointers.set(e.pointerId, { x: g.x, y: g.y });
    if (this._pointers.size === 1) {
      this._downPos = { x: g.x, y: g.y };
      this._moved = false;
      this._panning = false;
    } else if (this._pointers.size === 2) {
      // 핀치 시작 — 멀티터치는 탭 아님.
      this._panning = false;
      this._moved = true;
      this._pinchDist = this._twoDist();
    }
  }

  _onMove(e) {
    // 데스크톱 호버(버튼 미눌림 = 추적 포인터 없음): 배치 하이라이트용 타일 이벤트(L1, D-026-1·9).
    //   터치는 눌림 상태에서만 move 가 오므로 _pointers.size===0 조건이 마우스 호버만 통과시킨다(팬/줌 무간섭).
    if (!this._pointers.has(e.pointerId)) {
      if (this._pointers.size === 0 && this._handlers.hover.length && e.global) {
        const gg = e.global;
        const { tileX, tileY } = this.screenToTile(gg.x, gg.y);
        this._emit('hover', { tileX, tileY, screenX: gg.x, screenY: gg.y });
      }
      return;
    }
    const g = e.global;
    const prev = this._pointers.get(e.pointerId);
    this._pointers.set(e.pointerId, { x: g.x, y: g.y });

    // 두 손가락 → 핀치 줌 (중점 기준).
    if (this._pointers.size >= 2) {
      const d = this._twoDist();
      if (this._pinchDist > INPUT.PINCH_MIN_DIST && d > INPUT.PINCH_MIN_DIST) {
        const mid = this._twoMid();
        this._zoomAt(mid.x, mid.y, (this._world.scale.x || 1) * (d / this._pinchDist));
      }
      this._pinchDist = d;
      return;
    }

    // 단일 포인터 → 팬 판정.
    if (this._downPos) {
      const mdx = g.x - this._downPos.x;
      const mdy = g.y - this._downPos.y;
      if (!this._moved && Math.hypot(mdx, mdy) > INPUT.TAP_MOVE_MAX) {
        this._moved = true;
        this._panning = true;
        this._emit('panstart', {});
      }
    }
    if (this._panning) {
      this._world.x += g.x - prev.x;
      this._world.y += g.y - prev.y;
      this._clamp();
    }
  }

  _onUp(e) {
    const wasSingle = this._pointers.size === 1;
    const wasPinch = this._pointers.size >= 2;
    this._pointers.delete(e.pointerId);
    // 이동 없는 단일 포인터 → 탭.
    if (wasSingle && !this._moved) {
      const g = e.global;
      const { tileX, tileY } = this.screenToTile(g.x, g.y);
      const s = this._world.scale.x || 1;
      this._emit('tap', {
        tileX, tileY,
        worldX: (g.x - this._world.x) / s,
        worldY: (g.y - this._world.y) / s,
        screenX: g.x, screenY: g.y,
      });
    }
    // 핀치(2손가락)→단일 전환: 남은 손가락을 새 팬 기준점으로 재설정(죽은 손가락·팬 점프 방지 — §12.2 마감).
    if (wasPinch && this._pointers.size === 1) {
      const rem = this._pointers.values().next().value;
      if (rem) { this._downPos = { x: rem.x, y: rem.y }; this._moved = true; this._panning = true; }
    }
    if (this._pointers.size < 2) this._pinchDist = 0;
    if (this._pointers.size === 0) { this._panning = false; this._downPos = null; this._moved = false; }
  }

  _onWheel(e) {
    if (e.preventDefault) e.preventDefault();
    // clientX/Y(DOM) → 논리 좌표: 캔버스 레터박스 스케일 역산.
    const rect = this._app.canvas.getBoundingClientRect();
    const sx = ((e.clientX - rect.left) / rect.width) * CONFIG.LOGICAL_W;
    const sy = ((e.clientY - rect.top) / rect.height) * CONFIG.LOGICAL_H;
    const factor = Math.exp(-e.deltaY * INPUT.WHEEL_STEP);
    this._zoomAt(sx, sy, (this._world.scale.x || 1) * factor);
  }

  // 화면점(px,py) 아래 월드 좌표를 고정한 채 스케일 변경 (§12.2 포인터 중심 줌).
  _zoomAt(px, py, targetScale) {
    const s0 = this._world.scale.x || 1;
    const s1 = Math.max(CONFIG.ZOOM_MIN, Math.min(CONFIG.ZOOM_MAX, targetScale));
    if (s1 === s0) return;
    this._world.x = px - (px - this._world.x) * (s1 / s0);
    this._world.y = py - (py - this._world.y) * (s1 / s0);
    this._world.scale.set(s1);
    this._clamp();
    this._emit('zoomchange', { scale: s1 });
  }

  // 팬 경계 클램프: 월드가 화면보다 작으면 중앙 정렬, 크면 가장자리 밖으로 못 나가게.
  _clamp() {
    const s = this._world.scale.x || 1;
    const wPx = this._worldPx.w * s;
    const hPx = this._worldPx.h * s;
    if (wPx <= 0 || hPx <= 0) return;
    const W = CONFIG.LOGICAL_W;
    const H = CONFIG.LOGICAL_H;
    if (wPx <= W) this._world.x = Math.round((W - wPx) / 2);
    else this._world.x = Math.min(0, Math.max(W - wPx, this._world.x));
    if (hPx <= H) this._world.y = Math.round((H - hPx) / 2);
    else this._world.y = Math.min(0, Math.max(H - hPx, this._world.y));
  }

  _twoDist() {
    const it = this._pointers.values();
    const a = it.next().value;
    const b = it.next().value;
    if (!a || !b) return 0;
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  _twoMid() {
    const it = this._pointers.values();
    const a = it.next().value;
    const b = it.next().value;
    if (!a || !b) return { x: 0, y: 0 };
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }
}
