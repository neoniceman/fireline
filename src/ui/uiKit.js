// ui/uiKit.js — 공용 UI 프리미티브 (버튼·라벨·패널·i18n 폴백) — 지시서 §12.2 조작/터치타겟, §12.3 HUD
// 담당: ui-ux. src/ui/ 도메인 내부 헬퍼 모듈(계약 B19 외 — 4개 UI 파일이 공유하는 프리미티브 집약).
// 규약: 색은 vfx/vectorArt.PALETTE만, 문자열은 i18n.t(key)만, 터치 타겟은 CONFIG.TOUCH_MIN/BUILD_BTN.

import { Container, Graphics, Text, Rectangle } from 'pixi.js';
import { CONFIG } from '../config.js';
import { PALETTE } from '../vfx/vectorArt.js';

// ── UI 지오메트리 상수 (폰트/여백/반경 — 드로잉 지오메트리 전용, 밸런스 수치 아님) ──
// (main.js DEBUG_UI / vectorArt ART 와 동일한 "지오메트리 상수" 패턴.)
export const UI = Object.freeze({
  FONT: 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif', // §0.4 시스템 폰트 스택
  SIZE_SM: 12,
  SIZE_MD: 15,
  SIZE_LG: 22,
  SIZE_XL: 30,
  RADIUS: 8,
  PAD: 10,
  STROKE: 2, // §10.2 선폭 2px
  DISABLED_ALPHA: 0.32,
  PRESS_ALPHA: 0.6,
});

// PALETTE hex 문자열 → 정수 (Sprite.tint 등 숫자 색이 필요한 곳). 하드코딩 hex 없음(PALETTE 경유).
export function hexNum(hex) {
  if (typeof hex === 'number') return hex;
  return parseInt(String(hex).replace('#', ''), 16);
}

// i18n 폴백 접근자: ctx.i18n.t(key,vars) — 병렬 작성 중이라 부재 시 키(+vars) 반환(통합 시 사전 보충).
export function tr(ctx) {
  const i = ctx && ctx.i18n;
  return (key, vars) => {
    if (i && typeof i.t === 'function') return i.t(key, vars);
    if (vars) return `${key} ${Object.values(vars).join(' ')}`;
    return key;
  };
}

// ── 실패 사유 토큰 → i18n 키 매핑 (D-015-4) ──
// session.try*() 가 반환하는 reason 토큰을 UI 문자열 키로 변환한다.
// buildMenu(배치)·upgradePanel(업그레이드/분기/판매/회전)이 generic 폴백 대신 이 매핑을 사용한다.
// ns='build' | 'upgrade'. 미지 토큰은 `${ns}.fail.generic`.
const REASON_KEYS = Object.freeze({
  build: {
    insufficient_credits: 'build.fail.credits',
    occupied: 'build.fail.occupied',
    not_placeable: 'build.fail.placement',
    core_tile: 'build.fail.coreTile',
    place_failed: 'build.fail.cap',      // place()가 null → 상한(40) 또는 점유
    not_unlocked: 'build.fail.locked',   // D-016-1 드론 해금 게이팅(신규 요소 시점 전)
    unsupported_type: 'build.fail.generic',
    bad_state: 'build.fail.generic',
  },
  upgrade: {
    insufficient_credits: 'upgrade.fail.credits',
    max_level: 'upgrade.fail.max',
    need_lv3: 'upgrade.fail.needLv3',
    already_branched: 'upgrade.fail.branched',
    not_rotatable: 'upgrade.fail.notRotatable',
    bad_branch: 'upgrade.fail.generic',
    branch_failed: 'upgrade.fail.generic',
    upgrade_failed: 'upgrade.fail.generic',
    no_drone: 'upgrade.fail.generic',
  },
});
export function reasonKey(reason, ns = 'build') {
  const map = REASON_KEYS[ns] || REASON_KEYS.build;
  return map[reason] || `${ns}.fail.generic`;
}

// Text 생성 (내용 변경만으로 재사용 — §2.3/SKILL 텍스트 규약).
export function label(text, opts = {}) {
  const {
    size = UI.SIZE_MD, color = PALETTE.uiAccent, weight = '600', align = 'left',
  } = opts;
  return new Text({
    text: String(text),
    style: { fontFamily: UI.FONT, fontSize: size, fill: color, fontWeight: weight, align },
  });
}

// 둥근 패널 배경 그리기 (clear 후 재드로잉). 색은 PALETTE만.
export function panelBg(g, w, h, opts = {}) {
  const {
    radius = UI.RADIUS, fill = PALETTE.bg, alpha = 0.92,
    stroke = PALETTE.uiPrimary, strokeAlpha = 0.5,
  } = opts;
  g.clear();
  g.roundRect(0, 0, w, h, radius)
    .fill({ color: fill, alpha })
    .stroke({ width: UI.STROKE, color: stroke, alpha: strokeAlpha, join: 'round' });
  return g;
}

// ═══════════════════════════════════════════════════════════════════
//  Button — 터치 타겟 보장(≥ CONFIG.TOUCH_MIN) PixiJS 컨테이너 버튼.
//  DOM 오버레이 금지 규약 준수(전부 Pixi). eventMode static + hitArea 사각.
// ═══════════════════════════════════════════════════════════════════
export class Button {
  constructor(opts = {}) {
    const {
      text = '', w = CONFIG.TOUCH_MIN, h = CONFIG.TOUCH_MIN,
      color = PALETTE.uiPrimary, fill = PALETTE.road, textColor = PALETTE.uiAccent,
      size = UI.SIZE_MD, radius = UI.RADIUS, onTap = null, outline = false,
    } = opts;
    // §12.2 최소 터치 타겟 44px 강제 (버튼별 요청 크기와 max).
    this.w = Math.max(CONFIG.TOUCH_MIN, w);
    this.h = Math.max(CONFIG.TOUCH_MIN, h);
    this._color = color;
    this._fill = fill;
    this._radius = radius;
    // 아웃라인 변형(D-026-5): 비활성 시 채움 없이 테두리만(배속/일시정지 세그먼트) — 선택(active)만 accent 채움.
    this._outline = !!outline;
    this._onTap = onTap;
    this._enabled = true;
    this._active = false;
    this._baseAlpha = 1;

    this.container = new Container();
    this.container.label = 'button';
    this.container.eventMode = 'static';
    this.container.cursor = 'pointer';
    this.container.hitArea = new Rectangle(0, 0, this.w, this.h);

    this._bg = new Graphics();
    this.container.addChild(this._bg);

    this._label = label(text, { size, color: textColor, weight: '700', align: 'center' });
    this._label.anchor.set(0.5);
    this._label.x = this.w / 2;
    this._label.y = this.h / 2;
    this.container.addChild(this._label);

    this._draw();
    this._bindEvents();
  }

  _draw() {
    const g = this._bg;
    // 채움: active=accent(this._color) / 아웃라인 변형 비활성=투명(테두리만) / 기본=fill 색.
    const fillColor = this._active ? this._color : this._fill;
    const fillAlpha = this._active ? 0.9 : (this._outline ? 0 : 0.82);
    const strokeAlpha = this._enabled ? (this._active ? 0.95 : (this._outline ? 0.7 : 0.95)) : 0.5;
    g.clear();
    g.roundRect(0, 0, this.w, this.h, this._radius)
      .fill({ color: fillColor, alpha: fillAlpha })
      .stroke({ width: UI.STROKE, color: this._color, alpha: strokeAlpha, join: 'round' });
    this.container.alpha = this._enabled ? this._baseAlpha : UI.DISABLED_ALPHA;
  }

  _bindEvents() {
    const restore = () => { if (this._enabled) this.container.alpha = this._baseAlpha; };
    this.container.on('pointertap', (e) => {
      if (e && e.stopPropagation) e.stopPropagation();
      if (this._enabled && this._onTap) this._onTap();
    });
    this.container.on('pointerdown', (e) => {
      if (e && e.stopPropagation) e.stopPropagation();
      if (this._enabled) this.container.alpha = UI.PRESS_ALPHA;
    });
    this.container.on('pointerup', (e) => { if (e && e.stopPropagation) e.stopPropagation(); restore(); });
    this.container.on('pointerupoutside', restore);
    this.container.on('pointerout', restore);
  }

  setEnabled(b) {
    this._enabled = !!b;
    this.container.eventMode = b ? 'static' : 'none';
    this.container.cursor = b ? 'pointer' : 'default';
    this._draw();
    return this;
  }

  setActive(b) { this._active = !!b; this._draw(); return this; }
  // 흐림(크레딧 부족 등) — 활성 상태 유지하며 base alpha만 낮춤.
  setDim(a) { this._baseAlpha = a; if (this._enabled) this.container.alpha = a; return this; }
  setLabel(s) { this._label.text = String(s); return this; }
  setPosition(x, y) { this.container.x = x; this.container.y = y; return this; }
  setTap(fn) { this._onTap = fn; return this; }
  destroy() { this.container.destroy({ children: true }); }
}
