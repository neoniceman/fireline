// scenes/reportScene.js — 복귀 관제 리포트 (지시서 §7.4 / §7.2 3분기 / §12.1 씬 플로우) / 계약 B20 (Scene B8)
// 담당: ui-ux. 복귀 시 오프라인 시뮬 결과(계약 B6 simulateOffline 반환)를 파라미터로 받아 필수 요소를 표시한다:
//   · "부재 시간 XX시간 XX분"(캡 OFFLINE.CAP_H) · 발화 이벤트 수 · 자동 방어 결과(성공/부분/붕괴) · 획득 자원(크레딧·RF)
//   · 드론 대사 1줄(결과별 매칭 — i18n 전용 3종, ORACLE 톤 §7.4 예시) · [도시 확인] [바로 방어 재개] 버튼(≥44px).
//   붕괴 시 [바로 방어 재개] 대신 [도시 재건](→city). 리워드 광고 ×2 자리(D-020-8: ctx.platform 부재 시 비노출 — SDK 래퍼는 M7).
// show(params): { result:{ outcome,credits,rf,hours,events,... }, elapsedSec?, onRewardDouble? }.
//   result = 통합(T6.5)이 simulateOffline로 계산해 주입. elapsedSec 없으면 result.hours에서 파생.
// 규약: 색=PALETTE, 문자열=i18n.t만, 터치 타겟 ≥ CONFIG.TOUCH_MIN, HTML DOM 금지(전부 Pixi). 수치=config/balance(매직 넘버 금지).

import { Container, Graphics } from 'pixi.js';
import { CONFIG } from '../config.js';
import { OFFLINE, ADS } from '../data/balance.js';
import { PALETTE } from '../vfx/vectorArt.js';
import { Button, label, panelBg, tr, UI } from '../ui/uiKit.js';

// 복귀 후 진입 대상 씬 등록명(매직 문자열 회피 — main.js 등록명과 일치, 통합 T6.5).
const CITY_SCENE = 'city';
const ENDLESS_SCENE = 'endless';

// 레이아웃 지오메트리 상수(드로잉 전용 — 밸런스 수치 아님).
const REPORT = Object.freeze({
  PANEL_W: 620,
  PANEL_H: 520,
  PAD: 32,
  TITLE_SIZE: 30,
  ABSENCE_SIZE: 26,
  OUTCOME_SIZE: 22,
  STAT_SIZE: 18,
  STAT_LINE_H: 36,
  CHATTER_SIZE: 16,
  BTN_W: 232,          // ≥ CONFIG.TOUCH_MIN
  REWARD_W: 340,
  ROW_GAP: 16,
});

// ── 순수 표시 모델(§7.4 / §7.2) — 스모크 테스트 소비. Pixi 비의존. ──
//   부재 시간(초→시:분, OFFLINE.CAP_H 캡), 결과 3분기 정규화, 자원/이벤트 정수화, 결과별 i18n 키.
export function reportModel(result, elapsedSec) {
  const r = result || {};
  const outcome = (r.outcome === 'success' || r.outcome === 'partial' || r.outcome === 'collapse') ? r.outcome : 'success';
  const capSec = OFFLINE.CAP_H * 3600;
  let sec = Number.isFinite(elapsedSec) ? elapsedSec
    : (Number.isFinite(r.hours) ? Math.round(r.hours * 3600) : 0);
  sec = Math.max(0, Math.min(sec, capSec));
  return {
    outcome,
    collapsed: outcome === 'collapse',
    absence: { h: Math.floor(sec / 3600), m: Math.floor((sec % 3600) / 60) },
    events: Math.max(0, Math.round(r.events || 0)),
    credits: Math.max(0, Math.round(r.credits || 0)),
    rf: Math.max(0, Math.round(r.rf || 0)),
    outcomeKey: `report.outcome.${outcome}`,
    chatterKey: `report.chatter.${outcome}`,
  };
}

// 결과별 강조색(성공=방화벽 녹/부분=SHEPHERD 앰버/붕괴=경고 적). PALETTE 상수만.
function outcomeColor(outcome) {
  if (outcome === 'partial') return PALETTE.shepherd;
  if (outcome === 'collapse') return PALETTE.warning;
  return PALETTE.firewall;
}

export class ReportScene {
  constructor(ctx) {
    this.ctx = ctx;
    this.t = tr(ctx);
    this._params = null;
    this._model = null;
    this._rewarded = false;

    this.container = new Container();
    this.container.label = 'report';

    this._bg = new Graphics();
    this._panel = new Graphics();
    this.container.addChild(this._bg, this._panel);

    // 텍스트 요소(재사용 — 내용 변경만).
    this._title = label('', { size: REPORT.TITLE_SIZE, color: PALETTE.uiAccent, weight: '800', align: 'center' });
    this._title.anchor.set(0.5);
    this._absence = label('', { size: REPORT.ABSENCE_SIZE, color: PALETTE.uiAccent, weight: '700', align: 'center' });
    this._absence.anchor.set(0.5);
    this._outcome = label('', { size: REPORT.OUTCOME_SIZE, color: PALETTE.firewall, weight: '800', align: 'center' });
    this._outcome.anchor.set(0.5);

    this._events = label('', { size: REPORT.STAT_SIZE, color: PALETTE.uiPrimary, weight: '600', align: 'left' });
    this._credits = label('', { size: REPORT.STAT_SIZE, color: PALETTE.shepherd, weight: '700', align: 'left' });
    this._rf = label('', { size: REPORT.STAT_SIZE, color: PALETTE.oracle, weight: '700', align: 'left' });

    this._chatter = label('', { size: REPORT.CHATTER_SIZE, color: PALETTE.oracle, weight: '500', align: 'center' });
    this._chatter.anchor.set(0.5, 0);
    this._chatter.style.wordWrap = true;
    this._chatter.style.wordWrapWidth = REPORT.PANEL_W - REPORT.PAD * 2;
    this._chatter.style.lineHeight = REPORT.CHATTER_SIZE + 6;

    this.container.addChild(this._title, this._absence, this._outcome, this._events, this._credits, this._rf, this._chatter);

    // 리워드 광고 ×2 버튼(D-020-8) — platform 부재 시 비노출. onTap은 SDK 래퍼(M7) 경유.
    this._rewardBtn = new Button({
      text: this.t('report.reward'),
      w: REPORT.REWARD_W, h: CONFIG.TOUCH_MIN,
      color: PALETTE.shepherd, fill: PALETTE.road, size: UI.SIZE_MD,
      onTap: () => this._reward(),
    });
    this.container.addChild(this._rewardBtn.container);

    // 하단 2버튼: [도시 확인] + ([바로 방어 재개] | [도시 재건]).
    this._cityBtn = new Button({
      text: this.t('report.toCity'),
      w: REPORT.BTN_W, h: CONFIG.TOUCH_MIN,
      color: PALETTE.uiPrimary, fill: PALETTE.road, size: UI.SIZE_MD,
      onTap: () => this._toCity(),
    });
    // 두 번째 버튼은 결과에 따라 라벨·동작 전환(resume vs rebuild) — 단일 버튼 재사용.
    this._actionBtn = new Button({
      text: this.t('report.resume'),
      w: REPORT.BTN_W, h: CONFIG.TOUCH_MIN,
      color: PALETTE.douser, fill: PALETTE.road, size: UI.SIZE_MD,
      onTap: () => this._action(),
    });
    this.container.addChild(this._cityBtn.container, this._actionBtn.container);

    this.resize();
  }

  // ── Scene 인터페이스(B8) ──
  init(ctx) { if (ctx) this.ctx = ctx; return this; }

  show(params) {
    this.container.visible = true;
    this._params = params || {};
    this._rewarded = false;
    this._result = this._params.result || null;
    this._recompute();
    this._applyLabels();
    this._layoutButtons(CONFIG.LOGICAL_W, CONFIG.LOGICAL_H);
    this.resize();
  }

  hide() { this.container.visible = false; }
  tick() {}
  render() {}

  // 결과 → 표시 모델 재계산(reward ×2 반영 후 재호출).
  _recompute() {
    this._model = reportModel(this._result, this._params && this._params.elapsedSec);
  }

  // 모델 → 라벨/버튼 상태 반영.
  _applyLabels() {
    const m = this._model;
    this._title.text = this.t('report.title');
    this._absence.text = this.t('report.absence', { h: m.absence.h, m: m.absence.m });
    this._outcome.text = this.t(m.outcomeKey);
    this._outcome.style.fill = outcomeColor(m.outcome);
    this._events.text = this.t('report.events', { n: m.events });
    this._credits.text = this.t('report.credits', { n: m.credits });
    this._rf.text = this.t('report.rf', { n: m.rf });
    this._chatter.text = this.t(m.chatterKey);

    // 붕괴 시 [바로 방어 재개] → [도시 재건](→city). 그 외 → [바로 방어 재개](→endless resume).
    this._actionBtn.setLabel(this.t(m.collapsed ? 'report.rebuild' : 'report.resume'));

    // 리워드 버튼 노출 판정(D-020-8/D-022-3): SDK 사용 가능(sdkAvailable) 시만 — 부재 시 비노출(no-op 버튼 방지).
    //   붕괴(collapse)는 방어 보상 0 → 비노출(×2 무의미). 이미 수령(_rewarded) 시 비노출.
    const platform = this.ctx && this.ctx.platform;
    const canReward = !!(platform && platform.sdkAvailable && typeof platform.showRewarded === 'function')
      && !this._rewarded && !(m && m.collapsed);
    this._rewardBtn.container.visible = canReward;
    this._rewardBtn.setEnabled(canReward);
    if (this._rewarded) this._rewardBtn.setLabel(this.t('report.rewarded'));
  }

  // 리워드 광고 ×2(§13 (a) 지점). platform.showRewarded 성공 시 통합 콜백(onRewardDouble)이 실제 보상 정산.
  _reward() {
    const platform = this.ctx && this.ctx.platform;
    if (!platform || typeof platform.showRewarded !== 'function' || this._rewarded) return;
    if (this.ctx.audio) this.ctx.audio.play('uiClick');
    Promise.resolve(platform.showRewarded(ADS.OFFLINE_DOUBLE)).then((granted) => {
      if (!granted) return;
      this._rewarded = true;
      // 실제 크레딧·RF ×2 정산은 gameplay-systems(통합)이 onRewardDouble에서 수행 → 갱신 result 반환(옵셔널).
      if (this._params && typeof this._params.onRewardDouble === 'function') {
        const updated = this._params.onRewardDouble();
        if (updated && typeof updated === 'object') this._result = updated;
      }
      this._recompute();
      this._applyLabels();
      this.resize();
    }).catch(() => {});
  }

  _toCity() {
    if (this.ctx.audio) this.ctx.audio.play('uiClick');
    this._nav(CITY_SCENE);
  }

  // 성공/부분: 엔드리스 세션 재개(active 유지). 붕괴: RF 정산 완료(active=false) → 도시 재건 유도(→city).
  _action() {
    if (this.ctx.audio) this.ctx.audio.play('uiClick');
    if (this._model && this._model.collapsed) this._nav(CITY_SCENE);
    else this._nav(ENDLESS_SCENE, { resume: true });
  }

  // 미등록 씬이어도 무해(Promise reject 격리 — 통합 전/후 안전).
  _nav(name, params) {
    const scenes = this.ctx && this.ctx.scenes;
    if (!scenes || typeof scenes.switchTo !== 'function') return;
    Promise.resolve(scenes.switchTo(name, params)).catch(() => {});
  }

  resize() {
    const W = CONFIG.LOGICAL_W;
    const H = CONFIG.LOGICAL_H;
    const pw = REPORT.PANEL_W;
    const ph = REPORT.PANEL_H;
    const px = Math.round((W - pw) / 2);
    const py = Math.round((H - ph) / 2);
    const cx = W / 2;

    this._bg.clear();
    this._bg.rect(0, 0, W, H).fill({ color: PALETTE.bg, alpha: 1 });

    panelBg(this._panel, pw, ph, { fill: PALETTE.road, alpha: 0.96, stroke: PALETTE.uiPrimary, strokeAlpha: 0.5 });
    this._panel.x = px;
    this._panel.y = py;

    this._title.x = cx;
    this._title.y = py + REPORT.PAD + REPORT.TITLE_SIZE / 2;
    this._absence.x = cx;
    this._absence.y = py + REPORT.PAD + 60;
    this._outcome.x = cx;
    this._outcome.y = py + REPORT.PAD + 104;

    // 자원/이벤트 3행(좌측 정렬 — 패널 내 여백 기준).
    const statX = px + REPORT.PAD + 12;
    let sy = py + REPORT.PAD + 150;
    this._events.x = statX; this._events.y = sy; sy += REPORT.STAT_LINE_H;
    this._credits.x = statX; this._credits.y = sy; sy += REPORT.STAT_LINE_H;
    this._rf.x = statX; this._rf.y = sy;

    // 드론 대사(자원 아래 · 버튼 위, 폭 래핑).
    this._chatter.x = cx;
    this._chatter.y = sy + REPORT.STAT_LINE_H + 6;

    this._layoutButtons(W, H);
  }

  _layoutButtons(W, H) {
    const pw = REPORT.PANEL_W;
    const ph = REPORT.PANEL_H;
    const px = Math.round((W - pw) / 2);
    const py = Math.round((H - ph) / 2);
    const cx = W / 2;

    // 하단 2버튼 행.
    const rowY = py + ph - REPORT.PAD - CONFIG.TOUCH_MIN;
    const gap = REPORT.ROW_GAP;
    const totalW = REPORT.BTN_W * 2 + gap;
    const leftX = Math.round(cx - totalW / 2);
    this._cityBtn.setPosition(leftX, rowY);
    this._actionBtn.setPosition(leftX + REPORT.BTN_W + gap, rowY);

    // 리워드 버튼: 2버튼 행 위(노출 시).
    this._rewardBtn.setPosition(Math.round(cx - REPORT.REWARD_W / 2), rowY - CONFIG.TOUCH_MIN - gap);
  }
}
