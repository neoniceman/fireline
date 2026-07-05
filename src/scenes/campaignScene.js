// scenes/campaignScene.js — 캠페인 스테이지 선택 (지시서 §1.3 12스테이지 / §12.1 씬 플로우) / 계약 B20 (Scene B8)
// 담당: ui-ux. 챕터별 행 배치 그리드. 상태: 클리어(✓)/현재(하이라이트)/해금/잠금 — 세이브 campaign 기반.
//   스테이지 탭 → gameView 진입(ctx.scenes.switchTo('game', {stage,mode})). 뒤로 → 타이틀.
//   클리어 후 복귀 시(show) 세이브 재조회 → 다음 스테이지 자동 하이라이트.
// 규약: 색=PALETTE, 문자열=i18n.t만, 터치 타겟 ≥ CONFIG.TOUCH_MIN. HTML DOM 금지(전부 Pixi).
// 캠페인 세션 로더(STAGES[key] → GameSession 빌드/스토리 훅)는 통합 T4.4 — 본 씬은 선택·내비게이션.

import { Container, Graphics } from 'pixi.js';
import { CONFIG } from '../config.js';
import { CAMPAIGN } from '../data/balance.js';
import { PALETTE } from '../vfx/vectorArt.js';
import { Button, label, tr, UI } from '../ui/uiKit.js';

// 인게임 씬 등록명(main.js 등록 — 매직 문자열 회피, titleScene GAME_SCENE 과 동일).
const GAME_SCENE = 'game';

// 레이아웃 지오메트리 상수 (밸런스 아님).
const CAMP = Object.freeze({
  TITLE_SIZE: 34,
  CELL_W: 84,
  CELL_H: 68,          // ≥ CONFIG.TOUCH_MIN(44)
  CELL_GAP: 16,
  ROW_GAP: 20,
  GRID_TOP: 150,
  CH_LABEL_W: 150,     // 챕터 라벨 열 폭
  BACK_W: 120,
  MARGIN: 24,
  PULSE_MS: 1100,      // 현재 스테이지 하이라이트 펄스 주기
});

// 스테이지 상태 계산(순수 함수 — 스모크 테스트 소비). 세이브 campaign 기반.
//   unlocked: 첫 스테이지 또는 직전 스테이지 클리어. current: 저장된 current(해금·미클리어) 우선, 없으면 첫 해금·미클리어.
export function stageStates(save) {
  const order = CAMPAIGN.ORDER;
  const cleared = new Set(((save && save.campaign && save.campaign.cleared) || []));
  const savedCurrent = save && save.campaign && save.campaign.current;
  const unlocked = order.map((key, i) => cleared.has(key) || i === 0 || cleared.has(order[i - 1]));

  let currentKey = null;
  if (savedCurrent) {
    const idx = order.indexOf(savedCurrent);
    if (idx >= 0 && unlocked[idx] && !cleared.has(savedCurrent)) currentKey = savedCurrent;
  }
  if (!currentKey) {
    for (let i = 0; i < order.length; i++) {
      if (unlocked[i] && !cleared.has(order[i])) { currentKey = order[i]; break; }
    }
  }

  return order.map((key, i) => {
    let status;
    if (!unlocked[i]) status = 'locked';
    else if (key === currentKey) status = 'current';
    else if (cleared.has(key)) status = 'cleared';
    else status = 'unlocked';
    return { key, status, unlocked: unlocked[i], chapter: parseInt(key.split('-')[0], 10) };
  });
}

// 챕터 번호 목록(오름차순 유일).
function chapterList() {
  const set = [];
  for (const key of CAMPAIGN.ORDER) {
    const ch = parseInt(key.split('-')[0], 10);
    if (!set.includes(ch)) set.push(ch);
  }
  return set;
}

// ── 스테이지 셀(Container) — bg + 스테이지 id + 상태 마커. 탭=onTap(해금 시만). ──
class StageCell {
  constructor(key, t, onTap) {
    this.key = key;
    this.t = t;
    this._onTap = onTap;
    this.status = 'locked';

    this.container = new Container();
    this.container.label = `stage-${key}`;
    this.container.eventMode = 'static';
    this.container.cursor = 'pointer';

    this._bg = new Graphics();
    this._marker = new Graphics();
    this._id = label(key, { size: UI.SIZE_LG, color: PALETTE.uiAccent, weight: '800', align: 'center' });
    this._id.anchor.set(0.5);
    this._id.x = CAMP.CELL_W / 2;
    this._id.y = CAMP.CELL_H / 2;
    this.container.addChild(this._bg, this._id, this._marker);

    this.container.on('pointertap', (e) => {
      if (e && e.stopPropagation) e.stopPropagation();
      if (this.status !== 'locked' && this._onTap) this._onTap(this.key);
    });
    this.container.on('pointerdown', (e) => {
      if (e && e.stopPropagation) e.stopPropagation();
      if (this.status !== 'locked') this.container.alpha = UI.PRESS_ALPHA;
    });
    const restore = () => { this.container.alpha = this.status === 'locked' ? UI.DISABLED_ALPHA : 1; };
    this.container.on('pointerup', restore);
    this.container.on('pointerupoutside', restore);
    this.container.on('pointerout', restore);

    this.setStatus('locked');
  }

  setPosition(x, y) { this.container.x = x; this.container.y = y; return this; }

  setStatus(status) {
    this.status = status;
    const locked = status === 'locked';
    const stroke = this._statusColor(status);
    const g = this._bg;
    g.clear();
    g.roundRect(0, 0, CAMP.CELL_W, CAMP.CELL_H, UI.RADIUS)
      .fill({ color: PALETTE.road, alpha: locked ? 0.5 : 0.85 })
      .stroke({ width: status === 'current' ? UI.STROKE + 1 : UI.STROKE, color: stroke, alpha: locked ? 0.5 : 0.95, join: 'round' });

    // 상태 마커: 클리어=체크(우상단), 잠금=자물쇠, 현재/해금=없음.
    const m = this._marker;
    m.clear();
    if (status === 'cleared') this._drawCheck(m);
    else if (status === 'locked') this._drawLock(m);

    this.container.eventMode = locked ? 'none' : 'static';
    this.container.cursor = locked ? 'default' : 'pointer';
    this.container.alpha = locked ? UI.DISABLED_ALPHA : 1;
    this._id.style.fill = locked ? PALETTE.uiPrimary : PALETTE.uiAccent;
    return this;
  }

  // 현재 스테이지 펄스(테두리 alpha만 — 재드로잉 없음).
  pulse(v) {
    if (this.status === 'current') this.container.alpha = v;
  }

  _statusColor(status) {
    if (status === 'cleared') return PALETTE.firewall;
    if (status === 'current') return PALETTE.shepherd;
    if (status === 'unlocked') return PALETTE.douser;
    return PALETTE.uiPrimary; // locked
  }

  _drawCheck(m) {
    const cx = CAMP.CELL_W - 14;
    const cy = 13;
    m.circle(cx, cy, 9).fill({ color: PALETTE.firewall, alpha: 0.9 });
    m.moveTo(cx - 4, cy).lineTo(cx - 1, cy + 4).lineTo(cx + 5, cy - 4)
      .stroke({ width: 2, color: PALETTE.bg, alpha: 0.95, cap: 'round', join: 'round' });
  }

  _drawLock(m) {
    const cx = CAMP.CELL_W - 14;
    const cy = 13;
    m.roundRect(cx - 6, cy - 1, 12, 9, 2).fill({ color: PALETTE.uiPrimary, alpha: 0.85 });
    m.arc(cx, cy - 1, 4, Math.PI, 0)
      .stroke({ width: 2, color: PALETTE.uiPrimary, alpha: 0.85, cap: 'round' });
  }
}

export class CampaignScene {
  constructor(ctx) {
    this.ctx = ctx;
    this.t = tr(ctx);

    this.container = new Container();
    this.container.label = 'campaign';

    this._bg = new Graphics();
    this.container.addChild(this._bg);

    this._title = label(this.t('campaign.title'), { size: CAMP.TITLE_SIZE, color: PALETTE.uiAccent, weight: '800', align: 'center' });
    this._title.anchor.set(0.5);
    this.container.addChild(this._title);

    this._back = new Button({
      text: this.t('campaign.back'),
      w: CAMP.BACK_W, h: CONFIG.TOUCH_MIN,
      color: PALETTE.uiPrimary, fill: PALETTE.road, size: UI.SIZE_MD,
      onTap: () => this._toTitle(),
    });
    this.container.addChild(this._back.container);

    // 챕터 라벨 + 스테이지 셀 생성.
    this._chapters = chapterList();
    this._chLabels = this._chapters.map((ch) => {
      const ln = label(this.t(`campaign.ch.${ch}`), { size: UI.SIZE_MD, color: PALETTE.uiPrimary, weight: '600' });
      this.container.addChild(ln);
      return { ch, ln };
    });

    this._cells = CAMPAIGN.ORDER.map((key) => {
      const cell = new StageCell(key, this.t, (k) => this._select(k));
      this.container.addChild(cell.container);
      return cell;
    });

    this._pulseT = 0;
    this.resize();
  }

  // ── Scene 인터페이스(B8) ──
  init(ctx) { if (ctx) this.ctx = ctx; return this; }
  show() {
    this.container.visible = true;
    this._applyTexts();    // 언어 전환 후 진입 시 정적 라벨 재빌드(§0.2 즉시 반영)
    this._refreshStates(); // 클리어 후 복귀 시 다음 스테이지 하이라이트 반영
    this.resize();
  }

  // 정적 라벨 언어 재적용(타이틀/뒤로/챕터). 스테이지 셀 ID(1-1 등)는 언어 무관.
  _applyTexts() {
    this._title.text = this.t('campaign.title');
    this._back.setLabel(this.t('campaign.back'));
    for (const c of this._chLabels) c.ln.text = this.t(`campaign.ch.${c.ch}`);
  }
  hide() { this.container.visible = false; }
  tick() {}
  render(dtMS) {
    // 현재 스테이지 하이라이트 펄스.
    this._pulseT += (dtMS || 0);
    const v = 0.6 + 0.4 * Math.abs(Math.sin(this._pulseT / (CAMP.PULSE_MS / Math.PI)));
    for (const c of this._cells) c.pulse(v);
  }

  _save() { return this.ctx && this.ctx.save && this.ctx.save.data; }

  _refreshStates() {
    const states = stageStates(this._save());
    states.forEach((st, i) => this._cells[i].setStatus(st.status));
  }

  _select(key) {
    if (this.ctx.audio) this.ctx.audio.play('uiClick');
    this._nav(GAME_SCENE, { stage: key, mode: 'campaign' });
  }

  _toTitle() {
    if (this.ctx.audio) this.ctx.audio.play('uiClick');
    this._nav('title');
  }

  // 미등록 씬이어도 무해(통합 전 단계 대비 — Promise reject 격리).
  _nav(name, params) {
    const scenes = this.ctx && this.ctx.scenes;
    if (!scenes || typeof scenes.switchTo !== 'function') return;
    Promise.resolve(scenes.switchTo(name, params)).catch(() => {});
  }

  resize() {
    const W = CONFIG.LOGICAL_W;
    const H = CONFIG.LOGICAL_H;
    this._bg.clear();
    this._bg.rect(0, 0, W, H).fill({ color: PALETTE.bg, alpha: 1 });

    this._title.x = W / 2;
    this._title.y = 64;
    this._back.setPosition(CAMP.MARGIN, 40);

    // 챕터 행: [챕터 라벨] [셀 셀 셀 …]. 그리드 가로 중앙 정렬.
    const rowW = CAMP.CH_LABEL_W + 3 * (CAMP.CELL_W + CAMP.CELL_GAP);
    const gridX = Math.round((W - rowW) / 2);
    let y = CAMP.GRID_TOP;

    // 챕터별 셀 인덱스 매핑.
    const byChapter = new Map();
    CAMPAIGN.ORDER.forEach((key, i) => {
      const ch = parseInt(key.split('-')[0], 10);
      if (!byChapter.has(ch)) byChapter.set(ch, []);
      byChapter.get(ch).push(i);
    });

    for (const { ch, ln } of this._chLabels) {
      ln.x = gridX;
      ln.y = y + (CAMP.CELL_H - UI.SIZE_MD) / 2;
      const idxs = byChapter.get(ch) || [];
      let cx = gridX + CAMP.CH_LABEL_W;
      for (const idx of idxs) {
        this._cells[idx].setPosition(cx, y);
        cx += CAMP.CELL_W + CAMP.CELL_GAP;
      }
      y += CAMP.CELL_H + CAMP.ROW_GAP;
    }
  }
}
