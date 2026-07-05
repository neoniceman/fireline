// ui/upgradePanel.js — 드론 업그레이드/분기/판매 패널 (지시서 §5.1 Lv3 분기 택1·판매 70%, §5.3 비용) / 계약 B19
// 담당: ui-ux. 드론 탭 → 계열명/Lv/스탯/업그레이드(또는 분기 A·B)/판매. WARDEN-B(격벽)는 [회전] 버튼(D-014-3).
// 스탯: 레벨/분기 스펙 객체의 숫자 키를 자동 나열(stat.<key> i18n). 분기 후 분기명 표시.
// 소비 계약(B16, T3.1 병렬): session.tryUpgrade / tryBranch(x,y,'A'|'B') / tryRotate(x,y) / trySell.

import { Container, Graphics, Point } from 'pixi.js';
import { CONFIG } from '../config.js';
import { DRONES, UPGRADE_COST, SELL_REFUND } from '../data/balance.js';
import { PALETTE } from '../vfx/vectorArt.js';
import { tileToPx } from '../sim/grid.js';
import { Button, label, tr, UI, panelBg, reasonKey } from './uiKit.js';

// 패널 지오메트리 상수 (밸런스 아님). BTN_H=CONFIG.TOUCH_MIN(44 — §12.2).
const PANEL = Object.freeze({
  W: 224,
  PAD: 12,
  ROW_H: 20,
  BTN_H: CONFIG.TOUCH_MIN,
  GAP: 8,
  MAX_LV: 3,          // §5.1 Lv1→2→3, Lv3에서 분기 A/B 택1
  HEADER_H: 20,       // 분기 선택 헤더 행 높이
  DESC_H: 18,         // 분기 효과 요약 행 높이
});

export class UpgradePanel {
  // world = 카메라 컨테이너 (드론 타일→화면 좌표). container 는 화면 고정 UI 레이어에 부착.
  constructor(ctx, world) {
    this.ctx = ctx;
    this._world = world;
    this.t = tr(ctx);

    this.container = new Container();
    this.container.label = 'upgradePanel';
    this.container.visible = false;

    this.drone = null;
    this.session = null;

    this._bg = new Graphics();
    this.container.addChild(this._bg);

    this._title = label('', { size: UI.SIZE_MD, color: PALETTE.uiAccent, weight: '700' });
    this._title.x = PANEL.PAD;
    this._title.y = PANEL.PAD;
    this.container.addChild(this._title);

    // 스탯 라벨은 openFor마다 재구성 → 서브 컨테이너로 격리.
    this._stats = new Container();
    this._stats.x = PANEL.PAD;
    this.container.addChild(this._stats);

    // 분기 완료 시 분기명 표시.
    this._branchName = label('', { size: UI.SIZE_SM, color: PALETTE.uiAccent, weight: '700' });
    this._branchName.x = PANEL.PAD;
    this._branchName.visible = false;
    this.container.addChild(this._branchName);

    // 업그레이드 버튼(Lv<3).
    this._upBtn = new Button({
      text: '', w: PANEL.W - PANEL.PAD * 2, h: PANEL.BTN_H,
      color: PALETTE.oracle, fill: PALETTE.road, size: UI.SIZE_MD,
      onTap: () => this._doUpgrade(),
    });
    this.container.addChild(this._upBtn.container);

    // Lv3 분기 선택(§5.1 택1): 헤더 + A/B 버튼 + 효과 요약.
    this._branchHeader = label('', { size: UI.SIZE_SM, color: PALETTE.uiPrimary });
    this._branchHeader.x = PANEL.PAD;
    this._branchHeader.visible = false;
    this.container.addChild(this._branchHeader);

    this._branchBtns = {};
    this._branchDescs = {};
    for (const b of ['A', 'B']) {
      const btn = new Button({
        text: '', w: PANEL.W - PANEL.PAD * 2, h: PANEL.BTN_H,
        color: PALETTE.shepherd, fill: PALETTE.road, size: UI.SIZE_SM,
        onTap: () => this._doBranch(b),
      });
      const desc = label('', { size: UI.SIZE_SM, color: PALETTE.uiPrimary });
      desc.x = PANEL.PAD;
      desc.visible = false;
      this.container.addChild(btn.container, desc);
      this._branchBtns[b] = btn;
      this._branchDescs[b] = desc;
    }

    // WARDEN-B(격벽) 방향 회전(D-014-3, ≥44px).
    this._rotateBtn = new Button({
      text: '', w: PANEL.W - PANEL.PAD * 2, h: PANEL.BTN_H,
      color: PALETTE.warden, fill: PALETTE.road, size: UI.SIZE_MD,
      onTap: () => this._doRotate(),
    });
    this.container.addChild(this._rotateBtn.container);

    // 판매 버튼: 투자 비용 70% 환급(§5.1).
    this._sellBtn = new Button({
      text: '', w: PANEL.W - PANEL.PAD * 2, h: PANEL.BTN_H,
      color: PALETTE.warning, fill: PALETTE.road, size: UI.SIZE_MD,
      onTap: () => this._doSell(),
    });
    this.container.addChild(this._sellBtn.container);

    // 실패 토스트(임시 — M4 logToast로 대체).
    this._flash = label('', { size: UI.SIZE_SM, color: PALETTE.warning });
    this._flash.x = PANEL.PAD;
    this._flash.visible = false;
    this.container.addChild(this._flash);
  }

  openFor(drone, session) {
    if (!drone) return;
    this.drone = drone;
    this.session = session;
    this._flash.visible = false;
    this._render();

    // 드론 타일 중심 → 화면 좌표. 드론 오른쪽에 붙이고 화면 경계 클램프.
    const cx = tileToPx(drone.x) + CONFIG.TILE / 2;
    const cy = tileToPx(drone.y) + CONFIG.TILE / 2;
    const gp = this._world.toGlobal(new Point(cx, cy));
    const h = this._height;
    let px = gp.x + CONFIG.TILE;
    let py = gp.y - h / 2;
    px = Math.max(8, Math.min(CONFIG.LOGICAL_W - PANEL.W - 8, px));
    py = Math.max(8, Math.min(CONFIG.LOGICAL_H - h - 8, py));
    this.container.x = px;
    this.container.y = py;

    this.container.visible = true;
  }

  close() {
    this.container.visible = false;
    this.drone = null;
    this.session = null;
  }

  // 계열 스펙에서 표시할 스탯 소스(분기 적용 시 분기 스펙, 아니면 현재 레벨 스펙).
  _statSource(spec, d, lv) {
    const levelObj = (spec && spec.levels && spec.levels[lv - 1]) || {};
    if (d.branch && spec && spec[`branch${d.branch}`]) return spec[`branch${d.branch}`];
    return levelObj;
  }

  _render() {
    const d = this.drone;
    const spec = DRONES[d.type];
    const lv = d.lv ?? 1;
    const branched = !!d.branch;

    // 제목: 계열명 + Lv.
    this._title.text = `${this.t(`drone.${d.type}.name`)}  ${this.t('upgrade.level', { lv })}`;

    // ── 스탯 행 재구성(숫자 키만, name/불리언 제외). ORACLE/SHEPHERD 포함 모든 계열 지원. ──
    this._stats.removeChildren();
    const statSrc = this._statSource(spec, d, lv);
    let row = 0;
    for (const key of Object.keys(statSrc)) {
      if (key === 'name') continue;
      const val = statSrc[key];
      if (typeof val !== 'number') continue;
      const ln = label(`${this.t(`stat.${key}`)}: ${val}`, { size: UI.SIZE_SM, color: PALETTE.uiPrimary });
      ln.y = row * PANEL.ROW_H;
      this._stats.addChild(ln);
      row += 1;
    }
    this._stats.y = PANEL.PAD + UI.SIZE_MD + 6;
    let y = this._stats.y + row * PANEL.ROW_H + PANEL.GAP;

    // 광학적 초기화: 모든 선택적 컨트롤 숨김 → 케이스별로 노출.
    this._upBtn.container.visible = false;
    this._branchHeader.visible = false;
    this._branchName.visible = false;
    this._rotateBtn.container.visible = false;
    for (const b of ['A', 'B']) { this._branchBtns[b].container.visible = false; this._branchDescs[b].visible = false; }

    const base = spec ? spec.cost : 0;

    if (branched) {
      // ── 분기 완료: 분기명 표시 + (WARDEN-B) 회전 버튼 ──
      const bname = spec[`branch${d.branch}`] && spec[`branch${d.branch}`].name;
      this._branchName.text = this.t('upgrade.branchLabel', { name: this.t(`branch.${bname}.name`) });
      this._branchName.y = y;
      this._branchName.visible = true;
      y += PANEL.ROW_H + PANEL.GAP;

      const bulkheadSpec = spec[`branch${d.branch}`];
      if (d.type === 'warden' && d.branch === 'B' && bulkheadSpec && bulkheadSpec.rotatable) {
        this._rotateBtn.setLabel(this.t('upgrade.rotate'));
        this._rotateBtn.setPosition(PANEL.PAD, y);
        this._rotateBtn.container.visible = true;
        y += PANEL.BTN_H + PANEL.GAP;
      }
    } else if (lv < PANEL.MAX_LV) {
      // ── Lv<3: 다음 레벨 업그레이드 ──
      const cost = Math.round(base * (lv === 1 ? UPGRADE_COST.LV2 : UPGRADE_COST.LV3));
      this._nextCost = cost;
      this._upBtn.setLabel(`${this.t('upgrade.upgrade')}  ${this.t('upgrade.cost', { c: cost })}`);
      const afford = (this.session ? (this.session.credits ?? 0) : 0) >= cost;
      this._upBtn.setEnabled(true);
      this._upBtn.setDim(afford ? 1 : UI.DISABLED_ALPHA);
      this._upBtn.setPosition(PANEL.PAD, y);
      this._upBtn.container.visible = true;
      y += PANEL.BTN_H + PANEL.GAP;
    } else {
      // ── Lv3 미분기: 분기 A/B 택1(§5.1). 비용 = 기본 × 2.5(§5.3). ──
      const cost = Math.round(base * UPGRADE_COST.BRANCH);
      this._branchCost = cost;
      this._branchHeader.text = this.t('upgrade.branchPick');
      this._branchHeader.y = y;
      this._branchHeader.visible = true;
      y += PANEL.HEADER_H;

      const credits = this.session ? (this.session.credits ?? 0) : 0;
      const afford = credits >= cost;
      for (const b of ['A', 'B']) {
        const bspec = spec[`branch${b}`];
        const bname = bspec && bspec.name;
        const btn = this._branchBtns[b];
        btn.setLabel(`${this.t(`branch.${bname}.name`)}  ${this.t('upgrade.cost', { c: cost })}`);
        btn.setEnabled(true);
        btn.setDim(afford ? 1 : UI.DISABLED_ALPHA);
        btn.setPosition(PANEL.PAD, y);
        btn.container.visible = true;
        y += PANEL.BTN_H + 2;

        const desc = this._branchDescs[b];
        desc.text = this.t(`branch.${bname}.desc`);
        desc.y = y;
        desc.visible = true;
        y += PANEL.DESC_H + PANEL.GAP;
      }
    }

    // ── 판매 버튼: 투자 비용의 70% 환급(§5.1) ──
    const invested = d.invested ?? base;
    const refund = Math.floor(invested * SELL_REFUND);
    this._sellBtn.setLabel(`${this.t('upgrade.sell')}  ${this.t('upgrade.refund', { r: refund })}`);
    this._sellBtn.setPosition(PANEL.PAD, y);
    y += PANEL.BTN_H + PANEL.GAP;

    // 패널 높이 계산 + 배경.
    this._height = y + PANEL.PAD;
    this._flash.y = this._height - PANEL.PAD - UI.SIZE_SM + 2;
    panelBg(this._bg, PANEL.W, this._height, { stroke: PALETTE[d.type] || PALETTE.uiPrimary, strokeAlpha: 0.7 });
  }

  _doUpgrade() {
    if (!this.drone || !this.session) return;
    const r = this.session.tryUpgrade(this.drone.x, this.drone.y);
    if (r && r.ok) {
      if (this.ctx.audio) this.ctx.audio.play('upgrade');
      this._render(); // 레벨 변경 반영
    } else {
      this._showFlash(this.t(this._reasonKey(r && r.reason)));
    }
  }

  _doBranch(b) {
    if (!this.drone || !this.session) return;
    const r = this.session.tryBranch(this.drone.x, this.drone.y, b);
    if (r && r.ok) {
      if (this.ctx.audio) this.ctx.audio.play('upgrade');
      this._render(); // 분기 반영 → 분기명/회전 버튼 표시
    } else {
      this._showFlash(this.t(this._reasonKey(r && r.reason)));
    }
  }

  _doRotate() {
    if (!this.drone || !this.session || typeof this.session.tryRotate !== 'function') return;
    const r = this.session.tryRotate(this.drone.x, this.drone.y);
    const ok = (r === true) || (r && r.ok);
    if (ok) {
      if (this.ctx.audio) this.ctx.audio.play('uiClick');
      this._render();
    } else {
      this._showFlash(this.t('upgrade.fail.generic'));
    }
  }

  _doSell() {
    if (!this.drone || !this.session) return;
    const r = this.session.trySell(this.drone.x, this.drone.y);
    if (r && r.ok) {
      if (this.ctx.audio) this.ctx.audio.play('uiClick');
      this.close();
    } else {
      this._showFlash(this.t(this._reasonKey(r && r.reason)));
    }
  }

  // D-015-4: session.tryUpgrade/tryBranch/trySell 의 reason 토큰(need_lv3/already_branched/…)을
  //   공용 매핑(uiKit.reasonKey)으로 정확한 i18n 키에 대응(generic 폴백 대체).
  _reasonKey(reason) {
    return reasonKey(reason, 'upgrade');
  }

  _showFlash(msg) {
    this._render();
    this._flash.text = msg;
    this._flash.visible = true;
  }
}
