// scenes/endlessScene.js — 엔드리스 모드 씬 (지시서 §12.1 씬 플로우 / §14.2 스케일링 / §1.2 잡담 / §8.1 재건 선언) / 계약 B20 (Scene B8)
// 담당: ui-ux. gameView(공용 인게임 프레젠테이션)를 재사용해 mode:'endless' 세션을 주입한다(직접 렌더 조립 금지).
//   진입 2분기: 신규 시작(GameSession.endlessSeed, D-018-4) vs 세이브 복원(endless.active → GameSession.restore, §14.1).
//   오버레이: 회차/시드(작게) + bestWave(prep 중, §8/§14.1). HUD의 웨이브 waveNoMax 표기는 세션 waveTotal=null로 기존 지원(D-018-7).
//   재건 선언(§8.1/D-020-3): prep 중에만 노출되는 [재건 선언] 버튼 → 확인 2단계 → session.declareRebuild() → RF 정산 → 도시 유도.
//   패배(D-018-5): 요약 패널(도달 웨이브/최고 기록/획득 RF) → [타이틀로]. 붕괴 RF 정산은 세션(_defeat)이 수행(D-020-4).
//   잡담(D-018-6): 세션 onLog({kind:'chatter'}) → gameView.logToast 1줄.
//   저장 시점(§14.1): 씬 진입/이탈·웨이브 종료·배치/업그레이드/판매·패배·재건 선언 → save.data.endless = session.serialize().
// 규약: 색=PALETTE, 문자열=i18n.t, 터치 타겟 ≥ CONFIG.TOUCH_MIN, DOM 오버레이 금지(전부 Pixi).

import { Container, Graphics, Rectangle } from 'pixi.js';
import { CONFIG } from '../config.js';
import { ADS } from '../data/balance.js';
import { PALETTE } from '../vfx/vectorArt.js';
import { GameSession } from '../core/session.js';
import { Button, label, panelBg, tr, UI } from '../ui/uiKit.js';

// 복귀 대상 씬 등록명(매직 문자열 회피 — main.js SCENE_* 와 동일).
const TITLE_SCENE = 'title';
const CITY_SCENE = 'city';   // 재건 선언(프레스티지) 후 도시 유도(§12.1/D-020-3·9)

// 부활 리워드 광고 배치 태그(§13 (b)). SDK 광고 식별자(밸런스 아님) — balance.ADS 문자열 태그 승격 후보(interfaceRequests).
const REVIVE_AD_TAG = 'revive';

// §14.1 저장 유발 로그 종류(배치/업그레이드/판매) — main.js SAVE_ON_LOG_KINDS 와 동일 집합(엔드리스 자체 배선, 순환 임포트 회피).
const SAVE_ON_LOG_KINDS = new Set(['place', 'upgrade', 'sell']);

// 오버레이/패널 레이아웃 지오메트리 상수(드로잉 전용 — 밸런스 수치 아님).
const END_UI = Object.freeze({
  INFO_TOP: 60,          // 상단 HUD 바(52) 아래 — 엔드리스 28×16은 미니맵 미적용(30×17 미만)이라 우상단 여백 확보
  INFO_RIGHT_PAD: 14,
  INFO_LINE_H: 18,
  PANEL_W: 440,
  PANEL_H: 320,          // 부활 버튼 행 수용 확장(D-022-3b)
  PANEL_PAD: 28,
  SUM_REACHED_Y: 96,     // 패널 상단 기준 요약 라인 오프셋(도달/최고/RF) — 매직 아님(레이아웃)
  SUM_BEST_Y: 126,
  SUM_RF_Y: 156,
  REVIVE_GAP: 10,        // [부활] 버튼과 하단 복귀 버튼 세로 간격
  BTN_W: 220,            // ≥ CONFIG.TOUCH_MIN
  REBUILD_BTN_W: 150,    // 우상단 회차/시드 정보 하단 — prep 전용 [재건 선언] (≥ CONFIG.TOUCH_MIN)
  REBUILD_BTN_GAP: 8,    // best 라인과의 세로 간격
  CONFIRM_W: 460,        // 재건 확인 2단계 패널
  CONFIRM_H: 214,
  CONFIRM_BTN_W: 176,    // [선언]/[취소] (≥ CONFIG.TOUCH_MIN)
  CONFIRM_BTN_GAP: 20,
});

export class EndlessScene {
  // gameView = 공용 인게임 프레젠테이션(부트가 주입, 재사용). opts.onSession/opts.deferNav 는 부트 글루(옵셔널).
  constructor(ctx, gameView, opts = {}) {
    this.ctx = ctx;
    this.gameView = gameView || null;
    this.t = tr(ctx);
    this._onSession = (opts && typeof opts.onSession === 'function') ? opts.onSession : null;
    this._deferNav = (opts && typeof opts.deferNav === 'function') ? opts.deferNav : null;
    this.session = null;
    this._overlayOpen = false;   // 확인/정산 모달 표시 중 = 재건 버튼 숨김·게임 입력 차단
    this._endMode = 'defeat';    // 정산 패널 변형('defeat' 붕괴 / 'rebuild' 재건) — 색·라벨·복귀 분기
    this._reviveUsed = false;    // 부활(광고) 1회/세션 소모 플래그(D-022-3b)
    this.onReviveTap = null;     // 부활 콜백(통합 T7.3에서 배선 — 지금은 옵셔널 훅 호출만)

    this.container = new Container();
    this.container.label = 'endless';

    // ── 오버레이: 회차/시드 + bestWave (우상단, 작게) ──
    this._infoLayer = new Container();
    this._roundText = label('', { size: UI.SIZE_SM, color: PALETTE.uiAccent, weight: '700', align: 'right' });
    this._roundText.anchor.set(1, 0);
    this._seedText = label('', { size: UI.SIZE_SM, color: PALETTE.uiPrimary, weight: '500', align: 'right' });
    this._seedText.anchor.set(1, 0);
    this._bestText = label('', { size: UI.SIZE_SM, color: PALETTE.shepherd, weight: '700', align: 'right' });
    this._bestText.anchor.set(1, 0);
    this._bestText.visible = false;
    this._infoLayer.addChild(this._roundText, this._seedText, this._bestText);
    this.container.addChild(this._infoLayer);

    // ── [재건 선언] 버튼(prep 전용, §8.1/D-020-3) — 우상단 회차/시드 하단. 정산 모달보다 아래 z(스크림이 덮음) ──
    this._rebuildBtn = new Button({
      text: this.t('endless.rebuild'),
      w: END_UI.REBUILD_BTN_W, h: CONFIG.TOUCH_MIN,
      color: PALETTE.firewall, fill: PALETTE.road, size: UI.SIZE_SM,
      onTap: () => this._openRebuildConfirm(),
    });
    this._rebuildBtn.container.visible = false;
    this.container.addChild(this._rebuildBtn.container);

    // ── 정산 요약 패널(붕괴/재건 공용: scrim + panel + 요약 + 복귀 버튼) ──
    this._buildEndPanel();
    // ── 재건 확인 2단계 패널(scrim + panel + [선언]/[취소]) ──
    this._buildConfirmPanel();

    // 표시 캐시(변동 시만 텍스트 갱신).
    this._lastWave = -1;
    this._lastState = null;
    this._lastBest = -1;
    this._lastSeed = -1;

    this.resize();
  }

  // ── 정산 요약 패널(붕괴/재건 공용) ──
  _buildEndPanel() {
    this._defeat = new Container();
    this._defeat.label = 'endlessEnd';
    this._defeat.visible = false;

    // 스크림: 배경 게임 위 반투명 + 탭 흡수(패널 밖 입력 차단).
    this._scrim = new Graphics();
    this._scrim.eventMode = 'static';
    this._scrim.on('pointertap', (e) => { if (e && e.stopPropagation) e.stopPropagation(); });
    this._scrim.on('pointerdown', (e) => { if (e && e.stopPropagation) e.stopPropagation(); });

    this._panelBg = new Graphics();
    this._defeatTitle = label('', { size: UI.SIZE_XL, color: PALETTE.warning, weight: '800', align: 'center' });
    this._defeatTitle.anchor.set(0.5);
    this._reachedText = label('', { size: UI.SIZE_LG, color: PALETTE.uiAccent, weight: '700', align: 'center' });
    this._reachedText.anchor.set(0.5);
    this._bestRecordText = label('', { size: UI.SIZE_MD, color: PALETTE.uiPrimary, weight: '600', align: 'center' });
    this._bestRecordText.anchor.set(0.5);
    this._rfText = label('', { size: UI.SIZE_MD, color: PALETTE.shepherd, weight: '800', align: 'center' });
    this._rfText.anchor.set(0.5);

    // 복귀 버튼: 붕괴=[타이틀로] / 재건=[도시로] — 표시 시 setLabel/setTap 재구성(D-020-3).
    this._toTitleBtn = new Button({
      text: this.t('endless.toTitle'),
      w: END_UI.BTN_W, h: CONFIG.TOUCH_MIN,
      color: PALETTE.douser, fill: PALETTE.road, size: UI.SIZE_MD,
      onTap: () => this._toTitle(),
    });

    // [부활(광고)] 자리(D-022-3b): 붕괴 패널에서 SDK 사용 가능 && 미사용 시에만 노출.
    //   콜백은 통합(T7.3)이 onReviveTap에 배선 — 지금은 옵셔널 훅 호출만(코어 HP 30% 복원은 T7.3 소관).
    this._reviveBtn = new Button({
      text: this.t('result.revive'),
      w: END_UI.BTN_W, h: CONFIG.TOUCH_MIN,
      color: PALETTE.shepherd, fill: PALETTE.road, size: UI.SIZE_MD,
      onTap: () => this._revive(),
    });
    this._reviveBtn.container.visible = false;

    this._defeat.addChild(
      this._scrim, this._panelBg, this._defeatTitle,
      this._reachedText, this._bestRecordText, this._rfText,
      this._reviveBtn.container, this._toTitleBtn.container,
    );
    this.container.addChild(this._defeat);
  }

  // 부활 노출 가능 여부(D-022-3b): SDK 래퍼 존재(sdkAvailable) && 세션당 미사용.
  _canRevive() {
    const p = this.ctx && this.ctx.platform;
    return !!(p && p.sdkAvailable) && !this._reviveUsed;
  }

  // [부활] 탭(§13 (b)/D-022-3): 리워드 광고 시청 성공 시에만 코어 HP 30% 복원 + 웨이브 재개(1회/세션).
  //   광고 미시청/실패 → 부활 없음·슬롯 미소모(재시도 가능). 세션 정산은 session.reviveCore(정본). 훅(onReviveTap)은 옵셔널 후처리.
  _revive() {
    if (!this._canRevive()) return;
    if (this.ctx.audio) this.ctx.audio.play('uiClick');
    const platform = this.ctx && this.ctx.platform;
    const s = this.session;
    if (!platform || typeof platform.showRewarded !== 'function' || !s || typeof s.reviveCore !== 'function') return;
    Promise.resolve(platform.showRewarded(REVIVE_AD_TAG)).then((granted) => {
      if (!granted) return;                              // 광고 미시청 → 부활 없음(슬롯 미소모)
      if (!s.reviveCore(ADS.REVIVE_CORE_PCT)) return;    // 상태 변화 등 부활 불가 → 무해 종료
      this._reviveUsed = true;                           // 성공 시에만 소모(1회/세션)
      this._closeOverlays();                             // 패배 패널 닫고 세션 재개
      this._enableGameInput();
      this._persist();                                   // 재개(active) 상태 즉시 저장(§14.1)
      if (typeof this.onReviveTap === 'function') this.onReviveTap();
    }).catch(() => {});
  }

  // ── 재건 확인 2단계 패널(§8.1/D-020-3) ──
  _buildConfirmPanel() {
    this._confirm = new Container();
    this._confirm.label = 'endlessRebuildConfirm';
    this._confirm.visible = false;

    this._confirmScrim = new Graphics();
    this._confirmScrim.eventMode = 'static';
    this._confirmScrim.on('pointertap', (e) => { if (e && e.stopPropagation) e.stopPropagation(); });
    this._confirmScrim.on('pointerdown', (e) => { if (e && e.stopPropagation) e.stopPropagation(); });

    this._confirmBg = new Graphics();
    this._confirmTitle = label('', { size: UI.SIZE_XL, color: PALETTE.firewall, weight: '800', align: 'center' });
    this._confirmTitle.anchor.set(0.5);
    this._confirmMsg = label('', { size: UI.SIZE_MD, color: PALETTE.uiPrimary, weight: '500', align: 'center' });
    this._confirmMsg.anchor.set(0.5);

    this._confirmNo = new Button({
      text: this.t('endless.rebuildNo'),
      w: END_UI.CONFIRM_BTN_W, h: CONFIG.TOUCH_MIN,
      color: PALETTE.douser, fill: PALETTE.road, size: UI.SIZE_MD,
      onTap: () => this._cancelRebuild(),
    });
    this._confirmYes = new Button({
      text: this.t('endless.rebuildYes'),
      w: END_UI.CONFIRM_BTN_W, h: CONFIG.TOUCH_MIN,
      color: PALETTE.firewall, fill: PALETTE.road, size: UI.SIZE_MD,
      onTap: () => this._confirmRebuild(),
    });

    this._confirm.addChild(
      this._confirmScrim, this._confirmBg, this._confirmTitle, this._confirmMsg,
      this._confirmNo.container, this._confirmYes.container,
    );
    this.container.addChild(this._confirm);
  }

  // ── Scene 인터페이스(B8) ──
  init(ctx) {
    if (ctx) this.ctx = ctx;
    if (this.gameView && typeof this.gameView.init === 'function') this.gameView.init(this.ctx);
    return this;
  }

  async show(params) {
    this.container.visible = true;
    this._closeOverlays();
    this._reviveUsed = false;   // 부활은 세션당 1회(D-022-3b) — 새 세션 진입 시 리셋
    this._applyTexts();         // 언어 전환 후 진입 시 정적 라벨 재빌드(§0.2 즉시 반영)

    const session = this._buildSession(params);
    this.session = session;
    this._wireHooks(session);

    // 부트 통지(visibilitychange 저장 · 디버그 훅이 활성 세션/저장함수를 참조) — 제공된 경우만.
    if (this._onSession) this._onSession(session, () => this._persist());
    this._persist();                         // 씬 진입 = 저장 시점(§14.1)

    // gameView 재사용: 세션 주입 렌더 조립(load → HUD.attach → logToast.clear).
    if (this.gameView && typeof this.gameView.show === 'function') {
      await this.gameView.show({ session });
    }

    // 캐시 리셋 → 다음 render에서 오버레이 강제 갱신.
    this._lastWave = -1; this._lastState = null; this._lastBest = -1; this._lastSeed = -1;
    this.resize();
    this._refreshInfo();
  }

  hide() {
    this.container.visible = false;
    this._closeOverlays();
    if (this.session && this.state !== 'defeat') this._persist(); // 씬 이탈 = 저장 시점(§14.1)
    if (this.gameView && typeof this.gameView.hide === 'function') this.gameView.hide();
  }

  tick() {
    if (this.gameView && typeof this.gameView.tick === 'function') this.gameView.tick();
  }

  render(dtMS) {
    if (this.gameView && typeof this.gameView.render === 'function') this.gameView.render(dtMS);
    this._refreshInfo();
  }

  resize() {
    if (this.gameView && typeof this.gameView.resize === 'function') this.gameView.resize();
    const W = CONFIG.LOGICAL_W;
    const H = CONFIG.LOGICAL_H;

    // 회차/시드/베스트: 우상단(상단 바 아래). 나침반(상단 바 내부)·미니맵 미적용 영역과 비충돌.
    const rx = W - END_UI.INFO_RIGHT_PAD;
    this._roundText.x = rx; this._roundText.y = END_UI.INFO_TOP;
    this._seedText.x = rx; this._seedText.y = END_UI.INFO_TOP + END_UI.INFO_LINE_H;
    this._bestText.x = rx; this._bestText.y = END_UI.INFO_TOP + END_UI.INFO_LINE_H * 2;

    // [재건 선언]: best 라인 하단, 우측 정렬(우상단 세션 메타 정보와 그룹핑).
    this._rebuildBtn.setPosition(
      W - END_UI.INFO_RIGHT_PAD - END_UI.REBUILD_BTN_W,
      END_UI.INFO_TOP + END_UI.INFO_LINE_H * 3 + END_UI.REBUILD_BTN_GAP,
    );

    this._layoutEndPanel(W, H);
    this._layoutConfirm(W, H);
  }

  // ── 세션 구성(신규 vs 복원) ──
  _buildSession(params) {
    const save = this.ctx && this.ctx.save && this.ctx.save.data;
    const resumable = !!(params && params.resume && save && save.endless && save.endless.active);
    if (resumable) {
      // 복원: 저장 seed로 generateEndlessMap 재호출 → 동일 맵 + burnedTiles/드론/크레딧/코어HP 복구(§14.1).
      return GameSession.restore(save, { mode: 'endless' });
    }
    // 신규: 시드 = 회차 번호(meta.totalPrestige + 1, D-018-4).
    const seed = GameSession.endlessSeed(save);
    return new GameSession({ mode: 'endless', seed, save });
  }

  // ── 세션 훅 배선: 잡담 토스트 + 저장 + 패배 요약(기존 훅 체이닝 — 파괴적 덮어쓰기 금지) ──
  _wireHooks(session) {
    const prev = session.hooks || {};
    session.hooks = Object.assign({}, prev, {
      onWaveClear: (stats) => { if (prev.onWaveClear) prev.onWaveClear(stats); this._persist(); },
      onLog: (entry) => {
        if (prev.onLog) prev.onLog(entry);
        if (!entry) return;
        if (entry.kind === 'chatter') this._pushChatter(entry);   // §1.2 드론 잡담 → 관제 로그 토스트
        if (SAVE_ON_LOG_KINDS.has(entry.kind)) this._persist();   // 배치/업그레이드/판매 저장 시점(§14.1)
      },
      onDefeat: (payload) => {
        if (prev.onDefeat) prev.onDefeat(payload);
        this._persist();                                          // active=false 기록(재개 불가)
        this._showDefeat(payload);
      },
    });
  }

  // 드론 잡담 1줄(§14.4) — who · 대사. lang 선택은 logToast 가 처리.
  _pushChatter(entry) {
    const toast = this.gameView && this.gameView.logToast;
    if (!toast || typeof toast.push !== 'function') return;
    const who = entry.who || '';
    toast.push({ ko: `${who} · ${entry.ko}`, en: `${who} · ${entry.en}` });
  }

  // ── 저장(§14.1 endless 블록). main.persistSession 과 동일 규약(순환 임포트 회피 위해 인라인). ──
  _persist() {
    const store = this.ctx && this.ctx.save;
    if (!store || !store.data || !this.session) return false;
    store.data.endless = this.session.serialize();
    return (typeof store.save === 'function') ? store.save() : false;
  }

  get state() { return this.session ? this.session.state : null; }

  // 정적 라벨 언어 재적용(§0.2 전환 즉시 반영) — show() 진입 시 호출.
  //   동적 오버레이(회차/시드/베스트)는 _refreshInfo 캐시 리셋으로 재산출, 패널 제목은 표시 시점 재설정.
  _applyTexts() {
    this._rebuildBtn.setLabel(this.t('endless.rebuild'));
    this._toTitleBtn.setLabel(this.t('endless.toTitle'));
    this._reviveBtn.setLabel(this.t('result.revive'));
    this._confirmNo.setLabel(this.t('endless.rebuildNo'));
    this._confirmYes.setLabel(this.t('endless.rebuildYes'));
  }

  _bestWave() {
    const meta = this.ctx && this.ctx.save && this.ctx.save.data && this.ctx.save.data.meta;
    return (meta && Number.isFinite(meta.bestWave)) ? meta.bestWave : 0;
  }

  // 회차/시드/베스트 오버레이 + 재건 버튼 갱신.
  _refreshInfo() {
    const s = this.session;
    if (!s) return;
    const state = s.state;

    // 표시 게이트(변동과 무관 — 매 프레임 저렴): prep && 모달 미표시일 때만 재건 버튼/베스트 노출.
    const showPrep = (state === 'prep') && !this._overlayOpen;
    this._rebuildBtn.container.visible = showPrep;

    const wave = s.wave ?? 0;
    const best = this._bestWave();
    const seed = s.seed >>> 0;
    this._bestText.visible = showPrep && best > 0;
    if (wave === this._lastWave && state === this._lastState && best === this._lastBest && seed === this._lastSeed) return;
    this._lastWave = wave; this._lastState = state; this._lastBest = best; this._lastSeed = seed;

    // 회차 = 시드(D-018-4: 엔드리스 시드는 회차 번호). 둘 다 표기(회차=서사, 시드=절차 생성 근거).
    this._roundText.text = this.t('endless.round', { n: seed });
    this._seedText.text = this.t('endless.seed', { s: seed });
    if (best > 0) this._bestText.text = this.t('endless.best', { n: best });
  }

  // ── 재건 선언 확인 2단계(§8.1/D-020-3) ──
  _openRebuildConfirm() {
    const s = this.session;
    if (!s || s.state !== 'prep') return;                        // prep 전용(세션도 재검증)
    if (this.ctx.audio) this.ctx.audio.play('uiClick');
    this._confirmMsg.text = this.t('endless.rebuildMsg', { n: s.wave ?? 0 });
    this._overlayOpen = true;
    this._rebuildBtn.container.visible = false;
    this._confirm.visible = true;
    this._disableGameInput();                                    // DOM 바인딩 입력 차단(스크림만으론 부족)
  }

  _cancelRebuild() {
    if (this.ctx.audio) this.ctx.audio.play('uiClick');
    this._confirm.visible = false;
    this._overlayOpen = false;
    if (this.session && this.session.state === 'prep') this._rebuildBtn.container.visible = true;
    this._enableGameInput();
  }

  // 확인 2단계 통과 → session.declareRebuild()(RF 정산·prep 게이트·onPrestige 완비) → 정산 패널 → 도시 유도.
  _confirmRebuild() {
    if (this.ctx.audio) this.ctx.audio.play('uiClick');
    this._confirm.visible = false;
    const s = this.session;
    if (!s || typeof s.declareRebuild !== 'function') { this._cancelRebuild(); return; }
    const res = s.declareRebuild();                             // {ok, reason?, rf, bestWave, savedTiles}
    if (!res || !res.ok) { this._cancelRebuild(); return; }     // 상태 변화 등 실패 시 안전 복귀
    this._persist();                                           // 정산(active=false) 즉시 저장(§14.1)
    this._showRebuildResult(res);
  }

  // ── 정산 요약 패널(붕괴/재건 공용 표시) ──
  _showDefeat(payload) {
    const wave = (payload && Number.isFinite(payload.wave)) ? payload.wave : (this.session ? this.session.wave : 0);
    const best = (payload && Number.isFinite(payload.bestWave)) ? payload.bestWave : this._bestWave();
    const rf = (payload && payload.prestige && Number.isFinite(payload.prestige.rf)) ? payload.prestige.rf : 0;
    this._showEndPanel('defeat', wave, best, rf);
  }

  _showRebuildResult(res) {
    const wave = Number.isFinite(res.bestWave) ? res.bestWave : (this.session ? this.session.wave : 0);
    const rf = Number.isFinite(res.rf) ? res.rf : 0;
    this._showEndPanel('rebuild', wave, this._bestWave(), rf);
  }

  // 공통: 제목/도달/최고/획득 RF 세팅 + 복귀 버튼 재구성 + 색 재도색(붕괴=warning / 재건=firewall).
  _showEndPanel(mode, reachedWave, best, rf) {
    const isRebuild = mode === 'rebuild';
    this._endMode = mode;
    this._defeatTitle.text = this.t(isRebuild ? 'endless.rebuildDone' : 'endless.defeatTitle');
    this._reachedText.text = this.t('endless.reached', { n: reachedWave });
    this._bestRecordText.text = this.t('endless.best', { n: best });
    this._rfText.text = this.t('endless.rfGained', { n: Math.round(rf) });
    this._toTitleBtn.setLabel(this.t(isRebuild ? 'endless.toCity' : 'endless.toTitle'));
    this._toTitleBtn.setTap(isRebuild ? () => this._toCity() : () => this._toTitle());

    // 부활(광고)은 붕괴(defeat) 패널에서만, SDK 사용 가능·미사용 시 노출(D-022-3b).
    this._reviveBtn.container.visible = !isRebuild && this._canRevive();

    this._overlayOpen = true;
    this._rebuildBtn.container.visible = false;
    this._layoutEndPanel(CONFIG.LOGICAL_W, CONFIG.LOGICAL_H);    // _endMode 반영 재도색
    this._defeat.visible = true;
    this._disableGameInput();
  }

  // 모든 모달 닫기(진입/이탈 리셋).
  _closeOverlays() {
    if (this._defeat) this._defeat.visible = false;
    if (this._confirm) this._confirm.visible = false;
    this._overlayOpen = false;
  }

  // 배경 게임 입력 토글(gameView input 은 DOM 바인딩이라 스크림만으론 부족).
  _disableGameInput() {
    if (this.gameView && this.gameView.input && typeof this.gameView.input.disable === 'function') {
      this.gameView.input.disable();
    }
  }
  _enableGameInput() {
    if (this.gameView && this.gameView.input && typeof this.gameView.input.enable === 'function') {
      this.gameView.input.enable();
    }
  }

  _layoutEndPanel(W, H) {
    const pw = END_UI.PANEL_W;
    const ph = END_UI.PANEL_H;
    const px = Math.round((W - pw) / 2);
    const py = Math.round((H - ph) / 2);
    const cx = W / 2;
    const accent = this._endMode === 'rebuild' ? PALETTE.firewall : PALETTE.warning;

    this._scrim.clear();
    this._scrim.rect(0, 0, W, H).fill({ color: PALETTE.bg, alpha: 0.72 });
    this._scrim.hitArea = new Rectangle(0, 0, W, H);

    panelBg(this._panelBg, pw, ph, { fill: PALETTE.road, alpha: 0.96, stroke: accent, strokeAlpha: 0.6 });
    this._panelBg.x = px;
    this._panelBg.y = py;

    this._defeatTitle.style.fill = accent;
    this._defeatTitle.x = cx;
    this._defeatTitle.y = py + END_UI.PANEL_PAD + UI.SIZE_XL / 2;
    this._reachedText.x = cx;
    this._reachedText.y = py + END_UI.SUM_REACHED_Y;
    this._bestRecordText.x = cx;
    this._bestRecordText.y = py + END_UI.SUM_BEST_Y;
    this._rfText.x = cx;
    this._rfText.y = py + END_UI.SUM_RF_Y;
    const toTitleY = py + ph - END_UI.PANEL_PAD - CONFIG.TOUCH_MIN;
    this._toTitleBtn.setPosition(cx - END_UI.BTN_W / 2, toTitleY);
    // [부활]은 복귀 버튼 위 행(노출 시). 미노출이어도 배치는 무해.
    this._reviveBtn.setPosition(cx - END_UI.BTN_W / 2, toTitleY - CONFIG.TOUCH_MIN - END_UI.REVIVE_GAP);
  }

  _layoutConfirm(W, H) {
    const pw = END_UI.CONFIRM_W;
    const ph = END_UI.CONFIRM_H;
    const px = Math.round((W - pw) / 2);
    const py = Math.round((H - ph) / 2);
    const cx = W / 2;

    this._confirmScrim.clear();
    this._confirmScrim.rect(0, 0, W, H).fill({ color: PALETTE.bg, alpha: 0.72 });
    this._confirmScrim.hitArea = new Rectangle(0, 0, W, H);

    panelBg(this._confirmBg, pw, ph, { fill: PALETTE.road, alpha: 0.96, stroke: PALETTE.firewall, strokeAlpha: 0.6 });
    this._confirmBg.x = px;
    this._confirmBg.y = py;

    this._confirmTitle.text = this.t('endless.rebuild');
    this._confirmTitle.x = cx;
    this._confirmTitle.y = py + END_UI.PANEL_PAD + UI.SIZE_XL / 2;
    this._confirmMsg.x = cx;
    this._confirmMsg.y = py + ph * 0.46;

    const bw = END_UI.CONFIRM_BTN_W;
    const gap = END_UI.CONFIRM_BTN_GAP;
    const bx = Math.round(cx - (bw * 2 + gap) / 2);
    const byy = py + ph - END_UI.PANEL_PAD - CONFIG.TOUCH_MIN;
    this._confirmNo.setPosition(bx, byy);
    this._confirmYes.setPosition(bx + bw + gap, byy);
  }

  _toTitle() {
    if (this.ctx.audio) this.ctx.audio.play('uiClick');
    this._nav(TITLE_SCENE);
  }

  // 재건 선언 후: 도시 유도(§12.1/D-020-3·9 — 첫 프레스티지 완료로 도시 활성). 미등록 시 deferNav가 무해 처리.
  _toCity() {
    if (this.ctx.audio) this.ctx.audio.play('uiClick');
    this._nav(CITY_SCENE);
  }

  // 미등록 씬이어도 무해(Promise reject 격리). deferNav 제공 시 재진입 방지 경로 사용.
  _nav(name, params) {
    if (this._deferNav) { this._deferNav(name, params); return; }
    const scenes = this.ctx && this.ctx.scenes;
    if (!scenes || typeof scenes.switchTo !== 'function') return;
    Promise.resolve(scenes.switchTo(name, params)).catch(() => {});
  }
}
