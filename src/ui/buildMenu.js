// ui/buildMenu.js — 방사형 빌드 메뉴 (지시서 §12.2: 빈 배치 타일 탭 → 4계열 버튼 56px + 비용) / 계약 B19
// 담당: ui-ux. M3 활성: DOUSER·WARDEN·ORACLE·SHEPHERD 전 계열(§5.2). (T3.3에서 M2 비활성 해제.)
// 선택 → session.tryPlace(type,x,y) → {ok,reason?}. 실패 시 임시 1줄 토스트(정식 로그토스트는 M4).

import { Container, Graphics, Sprite, Point } from 'pixi.js';
import { CONFIG } from '../config.js';
import { DRONES } from '../data/balance.js';
import { PALETTE, makeDroneTexture } from '../vfx/vectorArt.js';
import { tileToPx } from '../sim/grid.js';
import { Button, label, tr, UI, reasonKey } from './uiKit.js';

// 4계열 방사 순서(N·E·S·W). M3: 전 계열 활성(§15-M3). 배치 지원은 session.tryPlace가 판정.
const SERIES = [
  { key: 'douser', active: true },
  { key: 'warden', active: true },
  { key: 'oracle', active: true },
  { key: 'shepherd', active: true },
];

// 메뉴 지오메트리 상수 (밸런스 아님). BTN=CONFIG.BUILD_BTN(56 — §12.2).
const MENU = Object.freeze({
  RADIUS: 84,      // 중심 → 버튼 중심 거리(아이콘+2행 라벨 수용 위해 소폭 확대)
  BTN: CONFIG.BUILD_BTN,
  ICON: 36,        // 버튼 내 드론 실루엣 아이콘 한 변(px) — 56px 버튼 중앙(§12.2 아이콘 중심)
  NAME_DY: 8,      // 버튼 하단 → 계열명 라벨 간격
  LINE_H: 14,      // 계열명 ↔ 비용 라벨 행 간격
  FLASH_MS: 1600,  // 실패 토스트 노출 시간
});

const ANGLES_DEG = [-90, 0, 90, 180]; // 위·오른쪽·아래·왼쪽

export class BuildMenu {
  // world = 카메라 컨테이너 (타일→화면 좌표 변환용). container 는 화면 고정 UI 레이어에 부착.
  constructor(ctx, world) {
    this.ctx = ctx;
    this._world = world;
    this.t = tr(ctx);

    this.container = new Container();
    this.container.label = 'buildMenu';
    this.container.visible = false;
    this.isOpen = false;

    this.session = null;
    this.tileX = 0;
    this.tileY = 0;

    // 중심 표식(선택 타일 하이라이트).
    this._center = new Graphics();
    this.container.addChild(this._center);

    // 4계열 버튼(아이콘 중심) + 계열명·비용 라벨 사전 생성(§12.2 D-024-3).
    //   텍스트-온리 박스 → 드론 실루엣 아이콘(버튼 중앙) + 계열명·비용은 버튼 아래 2행으로 분리(라벨 클리핑 해소).
    const app = ctx.app;
    this._items = SERIES.map((s) => {
      const col = PALETTE[s.key];
      const b = new Button({
        text: '',                    // 라벨은 버튼 밖으로 분리 → 56px 박스는 아이콘 전용
        w: MENU.BTN, h: MENU.BTN,
        color: col, fill: PALETTE.road,
        onTap: () => this._choose(s),
      });
      const icon = this._makeIcon(app, s.key);   // makeDroneTexture 재사용(부재/헤드리스 → null, 라벨만)
      if (icon) { icon.x = MENU.BTN / 2; icon.y = MENU.BTN / 2; b.container.addChild(icon); }
      const name = label('', { size: UI.SIZE_SM, color: col, weight: '700', align: 'center' });
      name.anchor.set(0.5);
      const cost = label('', { size: UI.SIZE_SM, color: PALETTE.uiPrimary, align: 'center' });
      cost.anchor.set(0.5);
      this.container.addChild(b.container, name, cost);
      return { s, b, icon, name, cost };
    });

    // 실패 토스트(임시 — M4 logToast로 대체).
    this._flash = label('', { size: UI.SIZE_MD, color: PALETTE.warning, align: 'center' });
    this._flash.anchor.set(0.5);
    this._flash.visible = false;
    this.container.addChild(this._flash);
    this._flashToken = 0;

    this._layout();
  }

  openAt(tileX, tileY, session) {
    this.session = session;
    this.tileX = tileX;
    this.tileY = tileY;

    // 타일 중심 world px → 화면(global) 좌표, 화면 경계 클램프.
    const cx = tileToPx(tileX) + CONFIG.TILE / 2;
    const cy = tileToPx(tileY) + CONFIG.TILE / 2;
    const gp = this._world.toGlobal(new Point(cx, cy));
    const pad = MENU.RADIUS + MENU.BTN;
    this.container.x = Math.max(pad, Math.min(CONFIG.LOGICAL_W - pad, gp.x));
    this.container.y = Math.max(pad, Math.min(CONFIG.LOGICAL_H - pad, gp.y));

    this._flash.visible = false;
    this._refresh();
    this.container.visible = true;
    this.isOpen = true;
  }

  close() {
    this.container.visible = false;
    this.isOpen = false;
    this.session = null;
    this._flash.visible = false;
    this._flashToken++;
  }

  // 드론 실루엣 소형 아이콘(§10.2 makeDroneTexture 재사용, Lv1 기본형). 렌더러 부재/실패 → null(라벨만 노출).
  _makeIcon(app, type) {
    if (!app || !app.renderer || typeof makeDroneTexture !== 'function') return null;
    try {
      const tex = makeDroneTexture(app, type, 1, null);
      if (!tex) return null;
      const sp = new Sprite(tex);
      sp.anchor.set(0.5);
      const dim = Math.max(tex.width || MENU.ICON, tex.height || MENU.ICON);
      sp.scale.set(MENU.ICON / dim);   // 실루엣을 ICON px에 맞춤(버튼 56px 내 여백 유지)
      return sp;
    } catch (e) { return null; }
  }

  _layout() {
    this._items.forEach((it, i) => {
      const a = ANGLES_DEG[i] * Math.PI / 180;
      const bx = Math.cos(a) * MENU.RADIUS;
      const by = Math.sin(a) * MENU.RADIUS;
      it.b.setPosition(bx - MENU.BTN / 2, by - MENU.BTN / 2);
      const nameY = by + MENU.BTN / 2 + MENU.NAME_DY;
      it.name.x = bx; it.name.y = nameY;          // 계열명(버튼 아래 1행)
      it.cost.x = bx; it.cost.y = nameY + MENU.LINE_H; // 비용(2행)
    });
    this._flash.x = 0;
    this._flash.y = MENU.RADIUS + MENU.BTN + 26;
    this._center.clear();
    this._center.circle(0, 0, CONFIG.TILE * 0.55)
      .stroke({ width: UI.STROKE, color: PALETTE.uiAccent, alpha: 0.5, join: 'round' });
  }

  // 계열명/비용/여유 표시 갱신: 비활성 계열=회색 무반응, 크레딧 부족=흐림. 계열명은 언어 전환도 여기서 반영(개방 시 재적용).
  _refresh() {
    const credits = this.session ? (this.session.credits ?? 0) : 0;
    for (const it of this._items) {
      const spec = DRONES[it.s.key];
      const cost = spec ? spec.cost : 0;
      it.name.text = this.t(`drone.${it.s.key}.name`);
      it.cost.text = this.t('build.cost', { c: cost });
      if (!it.s.active) {
        it.b.setEnabled(false);
        it.name.alpha = UI.DISABLED_ALPHA;
        it.cost.alpha = UI.DISABLED_ALPHA;
        if (it.icon) it.icon.alpha = UI.DISABLED_ALPHA;
      } else {
        const afford = credits >= cost;
        it.b.setEnabled(true);
        it.b.setDim(afford ? 1 : UI.DISABLED_ALPHA);
        it.name.alpha = afford ? 1 : UI.DISABLED_ALPHA;
        it.cost.alpha = afford ? 1 : UI.DISABLED_ALPHA;
        if (it.icon) it.icon.alpha = afford ? 1 : UI.DISABLED_ALPHA;
      }
    }
  }

  _choose(s) {
    if (!s.active || !this.session) return; // 비활성 계열 탭 무반응
    const r = this.session.tryPlace(s.key, this.tileX, this.tileY);
    if (r && r.ok) {
      if (this.ctx.audio) this.ctx.audio.play('place');
      this.close();
    } else {
      this._showFlash(this.t(this._reasonKey(r && r.reason)));
    }
  }

  // D-015-4: session.tryPlace 의 실제 reason 토큰(insufficient_credits/not_placeable/core_tile/…)을
  //   공용 매핑(uiKit.reasonKey)으로 정확한 i18n 키에 대응(generic 폴백 대체).
  _reasonKey(reason) {
    return reasonKey(reason, 'build');
  }

  _showFlash(msg) {
    this._flash.text = msg;
    this._flash.visible = true;
    this._refresh(); // 크레딧 부족 등 반영
    const token = ++this._flashToken;
    if (typeof setTimeout === 'function') {
      setTimeout(() => { if (this._flashToken === token) this._flash.visible = false; }, MENU.FLASH_MS);
    }
  }
}
