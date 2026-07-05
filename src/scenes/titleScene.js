// scenes/titleScene.js — 타이틀 (지시서 §12.1 씬 플로우) / 계약 B20 (Scene 인터페이스 B8)
// 담당: ui-ux. 최소 구성: 로고 + [시작](DEV 스테이지) + [이어하기](세이브 있으면) + 설정/캠페인/엔드리스(비활성 자리).
// 씬 전환은 ctx.scenes.switchTo. 인게임 씬은 통합(T2.4)이 'game'으로 등록(interfaceRequests 참조).

import { Container, Graphics, Rectangle } from 'pixi.js';
import { CONFIG } from '../config.js';
import { CAMPAIGN } from '../data/balance.js';
import { PALETTE } from '../vfx/vectorArt.js';
import { Button, label, panelBg, tr, UI } from '../ui/uiKit.js';

const TITLE_UI = Object.freeze({
  LOGO_SIZE: 72,
  TAG_SIZE: 18,
  BTN_W: 300,
  BTN_H: CONFIG.TOUCH_MIN, // §12.2 최소 터치 타겟
  GAP: 14,
  LOGO_Y: 150,
});

// 설정 패널 레이아웃 지오메트리 상수(D-022-1 / §14.1) — 드로잉 전용, 밸런스 아님.
const SET_UI = Object.freeze({
  PANEL_W: 420,
  PANEL_H: 300,
  PAD: 28,
  GAP: 16,
  BTN_W: 300,   // ≥ CONFIG.TOUCH_MIN
  BACK_W: 160,  // ≥ CONFIG.TOUCH_MIN
});

// 씬 등록명(통합에서 등록). 상수화로 매직 문자열 회피.
const GAME_SCENE = 'game';
const CAMPAIGN_SCENE = 'campaign';
const ENDLESS_SCENE = 'endless';
const CITY_SCENE = 'city';

export class TitleScene {
  constructor(ctx) {
    this.ctx = ctx;
    this.t = tr(ctx);

    this.container = new Container();
    this.container.label = 'title';

    this._bg = new Graphics();
    this.container.addChild(this._bg);

    this._logo = label(this.t('title.logo'), { size: TITLE_UI.LOGO_SIZE, color: PALETTE.uiAccent, weight: '800', align: 'center' });
    this._logo.anchor.set(0.5);
    this._tag = label(this.t('title.tagline'), { size: TITLE_UI.TAG_SIZE, color: PALETTE.uiPrimary, weight: '500', align: 'center' });
    this._tag.anchor.set(0.5);
    this.container.addChild(this._logo, this._tag);

    // 메뉴 항목 (§12.1 씬 플로우). campaign 활성 / endless=1-3 클리어 게이팅 / settings=M7 비활성.
    //   enabledFn: 세이브 상태 기반 동적 활성(show/resize 시 재평가).
    this._defs = [
      { key: 'menu.start', on: () => this._start() },                         // DEV 빠른시작(M2 유지)
      { key: 'menu.continue', on: () => this._continue(), enabledFn: () => this._hasSave() },
      { key: 'menu.campaign', on: () => this._campaign() },                    // §12.1 캠페인 활성
      { key: 'menu.endless', on: () => this._endless(), enabledFn: () => this._endlessUnlocked() }, // 1-3 클리어 후
      { key: 'menu.city', on: () => this._city(), enabledFn: () => this._cityUnlocked() },          // §12.1 첫 프레스티지 후(D-020-9)
      { key: 'menu.settings', on: () => this._openSettings() },               // M7 활성(D-022-1)
    ];
    this._btns = this._defs.map((def) => new Button({
      text: this.t(def.key),
      w: TITLE_UI.BTN_W, h: TITLE_UI.BTN_H,
      color: def.disabled ? PALETTE.uiPrimary : PALETTE.douser,
      fill: PALETTE.road, size: UI.SIZE_MD,
      onTap: def.on || null,
    }));
    for (const b of this._btns) this.container.addChild(b.container);

    // 설정 패널(D-022-1) — 메뉴 위 z(scrim이 뒤 메뉴 입력 흡수). 초기 숨김.
    this._buildSettings();

    this.resize();
  }

  // ── 설정 패널(D-022-1 / §14.1): scrim + 패널 + [뮤트 토글]/[언어 en↔ko]/[뒤로]. ──
  //   색=PALETTE, 문자열=i18n.t, 터치 타겟 ≥ CONFIG.TOUCH_MIN, DOM 오버레이 금지(전부 Pixi).
  _buildSettings() {
    this._settings = new Container();
    this._settings.label = 'settings';
    this._settings.visible = false;

    // 스크림: 뒤 메뉴 입력 흡수(패널 밖 탭 차단) + 반투명 딤.
    this._settingsScrim = new Graphics();
    this._settingsScrim.eventMode = 'static';
    this._settingsScrim.on('pointertap', (e) => { if (e && e.stopPropagation) e.stopPropagation(); });
    this._settingsScrim.on('pointerdown', (e) => { if (e && e.stopPropagation) e.stopPropagation(); });

    this._settingsPanel = new Graphics();
    this._settingsTitle = label('', { size: UI.SIZE_XL, color: PALETTE.uiAccent, weight: '800', align: 'center' });
    this._settingsTitle.anchor.set(0.5);

    this._muteBtn = new Button({
      text: '', w: SET_UI.BTN_W, h: CONFIG.TOUCH_MIN,
      color: PALETTE.douser, fill: PALETTE.road, size: UI.SIZE_MD,
      onTap: () => this._toggleMute(),
    });
    this._langBtn = new Button({
      text: '', w: SET_UI.BTN_W, h: CONFIG.TOUCH_MIN,
      color: PALETTE.oracle, fill: PALETTE.road, size: UI.SIZE_MD,
      onTap: () => this._toggleLang(),
    });
    this._backBtn = new Button({
      text: '', w: SET_UI.BACK_W, h: CONFIG.TOUCH_MIN,
      color: PALETTE.uiPrimary, fill: PALETTE.road, size: UI.SIZE_MD,
      onTap: () => this._closeSettings(),
    });

    this._settings.addChild(
      this._settingsScrim, this._settingsPanel, this._settingsTitle,
      this._muteBtn.container, this._langBtn.container, this._backBtn.container,
    );
    this.container.addChild(this._settings);
    this._applySettingsTexts();
  }

  // ── Scene 인터페이스(B8) ──
  init(ctx) { if (ctx) this.ctx = ctx; return this; }
  show() {
    this.container.visible = true;
    if (this._settings) this._settings.visible = false; // 재진입 시 패널 초기 상태
    this._applyTexts();     // 언어 전환 후 복귀 시 텍스트 재빌드(§14.1 즉시 반영)
    this._refreshEnabled(); // 세이브 상태 변동 반영
    this.resize();
  }
  hide() { this.container.visible = false; }
  tick() {}
  render() {}

  resize() {
    const W = CONFIG.LOGICAL_W;
    const H = CONFIG.LOGICAL_H;
    this._bg.clear();
    this._bg.rect(0, 0, W, H).fill({ color: PALETTE.bg, alpha: 1 });
    // 로고 아래 장식 라인.
    this._logo.x = W / 2;
    this._logo.y = TITLE_UI.LOGO_Y;
    this._tag.x = W / 2;
    this._tag.y = TITLE_UI.LOGO_Y + TITLE_UI.LOGO_SIZE * 0.7;
    this._bg.moveTo(W / 2 - 160, this._tag.y + 28).lineTo(W / 2 + 160, this._tag.y + 28)
      .stroke({ width: UI.STROKE, color: PALETTE.douser, alpha: 0.4, cap: 'round' });

    const total = this._btns.length * TITLE_UI.BTN_H + (this._btns.length - 1) * TITLE_UI.GAP;
    let y = Math.max(this._tag.y + 70, (H - total) / 2 + 40);
    for (const b of this._btns) {
      b.setPosition(W / 2 - TITLE_UI.BTN_W / 2, y);
      y += TITLE_UI.BTN_H + TITLE_UI.GAP;
    }

    this._layoutSettings(W, H);
    this._refreshEnabled();
  }

  // 설정 패널 배치(논리 1280×720 중앙) — 스크림은 전체 화면.
  _layoutSettings(W, H) {
    if (!this._settings) return;
    const pw = SET_UI.PANEL_W;
    const ph = SET_UI.PANEL_H;
    const px = Math.round((W - pw) / 2);
    const py = Math.round((H - ph) / 2);
    const cx = W / 2;

    this._settingsScrim.clear();
    this._settingsScrim.rect(0, 0, W, H).fill({ color: PALETTE.bg, alpha: 0.72 });
    this._settingsScrim.hitArea = new Rectangle(0, 0, W, H);

    panelBg(this._settingsPanel, pw, ph, { fill: PALETTE.road, alpha: 0.96, stroke: PALETTE.uiPrimary, strokeAlpha: 0.6 });
    this._settingsPanel.x = px;
    this._settingsPanel.y = py;

    this._settingsTitle.x = cx;
    this._settingsTitle.y = py + SET_UI.PAD + UI.SIZE_XL / 2;

    const rowX = cx - SET_UI.BTN_W / 2;
    let ry = py + SET_UI.PAD + UI.SIZE_XL + SET_UI.GAP;
    this._muteBtn.setPosition(rowX, ry);
    ry += CONFIG.TOUCH_MIN + SET_UI.GAP;
    this._langBtn.setPosition(rowX, ry);
    this._backBtn.setPosition(cx - SET_UI.BACK_W / 2, py + ph - SET_UI.PAD - CONFIG.TOUCH_MIN);
  }

  // 현재 뮤트 상태(진실원=save.settings.mute). 세이브 부재 시 false.
  _isMuted() {
    const s = this.ctx && this.ctx.save && this.ctx.save.data && this.ctx.save.data.settings;
    return !!(s && s.mute);
  }

  // 현재 언어(i18n 우선, 폴백=save.settings.lang, 최종 폴백='en').
  _curLang() {
    const i = this.ctx && this.ctx.i18n;
    if (i && i.lang) return i.lang;
    const s = this.ctx && this.ctx.save && this.ctx.save.data && this.ctx.save.data.settings;
    return (s && s.lang) || 'en';
  }

  // 설정 패널 라벨만 재적용(뮤트/언어 상태 반영). 라벨은 기존 i18n 어휘 조합("사운드: 켜짐" 등) — 신규 키 없음.
  //   구분자 ': '는 번역 대상 아님(구두점). 뮤트=사운드 Off, 언어 버튼=현재 언어명 표기.
  _applySettingsTexts() {
    if (!this._settings) return;
    this._settingsTitle.text = this.t('settings.title');
    const muted = this._isMuted();
    this._muteBtn.setLabel(`${this.t('settings.sound')}: ${this.t(muted ? 'settings.off' : 'settings.on')}`);
    this._muteBtn.setActive(muted);
    this._langBtn.setLabel(`${this.t('settings.language')}: ${this.t(this._curLang() === 'ko' ? 'settings.langKo' : 'settings.langEn')}`);
    this._backBtn.setLabel(this.t('settings.back'));
  }

  // 타이틀 씬 전체 텍스트 재적용(언어 전환 즉시 반영 — 로고/태그/메뉴/설정).
  _applyTexts() {
    this._logo.text = this.t('title.logo');
    this._tag.text = this.t('title.tagline');
    this._defs.forEach((def, i) => this._btns[i].setLabel(this.t(def.key)));
    this._applySettingsTexts();
  }

  _openSettings() {
    if (this.ctx.audio) this.ctx.audio.play('uiClick');
    this._applySettingsTexts();
    this._settings.visible = true;
  }

  _closeSettings() {
    if (this.ctx.audio) this.ctx.audio.play('uiClick');
    this._settings.visible = false;
  }

  // 뮤트 토글: save.settings.mute 플립 → audio.setMute(부재 안전) → 즉시 저장(§14.1) → 라벨 갱신.
  _toggleMute() {
    if (this.ctx.audio) this.ctx.audio.play('uiClick');
    const store = this.ctx && this.ctx.save;
    const data = store && store.data;
    if (!data) return;
    if (!data.settings) data.settings = {};
    const muted = !data.settings.mute;
    data.settings.mute = muted;
    if (this.ctx.audio && typeof this.ctx.audio.setMute === 'function') this.ctx.audio.setMute(muted);
    if (store && typeof store.save === 'function') store.save();
    this._applySettingsTexts();
  }

  // 언어 en↔ko 전환: i18n.setLang → save.settings.lang 즉시 저장(§14.1) → 타이틀 텍스트 즉시 재빌드(§0.2).
  //   다른 씬은 각자 show() 시 _applyTexts로 반영(campaign/city/endless), HUD는 attach() 시 반영.
  _toggleLang() {
    if (this.ctx.audio) this.ctx.audio.play('uiClick');
    const next = this._curLang() === 'en' ? 'ko' : 'en';
    const i = this.ctx && this.ctx.i18n;
    const applied = (i && typeof i.setLang === 'function') ? i.setLang(next) : next;
    const store = this.ctx && this.ctx.save;
    if (store && store.data) {
      if (!store.data.settings) store.data.settings = {};
      store.data.settings.lang = applied;
      if (typeof store.save === 'function') store.save();
    }
    this._applyTexts();
  }

  _hasSave() {
    const d = this.ctx && this.ctx.save && this.ctx.save.data;
    if (!d) return false;
    const endlessActive = !!(d.endless && d.endless.active);
    const campaignStarted = !!(d.campaign && d.campaign.cleared && d.campaign.cleared.length > 0);
    return endlessActive || campaignStarted;
  }

  // 엔드리스 해금(§12.1): 캠페인 1-3 클리어(CAMPAIGN.ENDLESS_UNLOCK_AFTER) 또는 진행 중 엔드리스 세션.
  _endlessUnlocked() {
    const d = this.ctx && this.ctx.save && this.ctx.save.data;
    if (!d) return false;
    const cleared = (d.campaign && d.campaign.cleared) || [];
    if (cleared.includes(CAMPAIGN.ENDLESS_UNLOCK_AFTER)) return true;
    return !!(d.endless && d.endless.active);
  }

  // 도시 해금(§12.1 / D-020-9): 첫 프레스티지 정산 후(meta.totalPrestige ≥ 1) 활성.
  _cityUnlocked() {
    const d = this.ctx && this.ctx.save && this.ctx.save.data;
    const tp = d && d.meta && d.meta.totalPrestige;
    return Number.isFinite(tp) && tp >= 1;
  }

  _refreshEnabled() {
    this._defs.forEach((def, i) => {
      const b = this._btns[i];
      if (def.disabled) b.setEnabled(false);
      else if (typeof def.enabledFn === 'function') b.setEnabled(def.enabledFn());
      else b.setEnabled(true);
    });
  }

  _start() {
    if (this.ctx.audio) this.ctx.audio.play('uiClick');
    if (this.ctx.scenes && typeof this.ctx.scenes.switchTo === 'function') this.ctx.scenes.switchTo(GAME_SCENE);
  }

  // 이어하기(§12.1): 엔드리스 활성 세션이 있으면 그쪽 우선(엔드리스 씬 복원), 없으면 캠페인 진행 재개(game 씬).
  //   엔드리스와 캠페인 진행이 공존할 수 있으므로(§14.1 별도 블록) 활성 엔드리스를 우선한다.
  _continue() {
    if (!this._hasSave()) return;
    if (this.ctx.audio) this.ctx.audio.play('uiClick');
    const d = this.ctx && this.ctx.save && this.ctx.save.data;
    const endlessActive = !!(d && d.endless && d.endless.active);
    if (endlessActive) this._nav(ENDLESS_SCENE, { resume: true });
    else this._nav(GAME_SCENE, { resume: true });
  }

  _campaign() {
    if (this.ctx.audio) this.ctx.audio.play('uiClick');
    this._nav(CAMPAIGN_SCENE);
  }

  // [도시](§12.1): 도시 씬 진입(프레스티지 업그레이드 구매). 미등록 시 무해(통합 T6.5 등록).
  _city() {
    if (!this._cityUnlocked()) return;
    if (this.ctx.audio) this.ctx.audio.play('uiClick');
    this._nav(CITY_SCENE);
  }

  // [엔드리스](§12.1): 활성 세션이 있으면 복원(진행 중 회차 보호), 없으면 신규 회차 시작. 미등록 시 무해(격리).
  _endless() {
    if (!this._endlessUnlocked()) return;
    if (this.ctx.audio) this.ctx.audio.play('uiClick');
    const d = this.ctx && this.ctx.save && this.ctx.save.data;
    const endlessActive = !!(d && d.endless && d.endless.active);
    this._nav(ENDLESS_SCENE, endlessActive ? { resume: true } : {});
  }

  // 미등록 씬이어도 무해(통합 전/후 단계 모두 안전).
  _nav(name, params) {
    const scenes = this.ctx && this.ctx.scenes;
    if (!scenes || typeof scenes.switchTo !== 'function') return;
    Promise.resolve(scenes.switchTo(name, params)).catch(() => {});
  }
}
