// scenes/gameView.js — 인게임 조립 공용부 (지시서 §12 인게임 뷰 / §2.2 발사체 렌더 보간) / 계약 B20, D-007
// 담당: ui-ux. world(지형 베이크 + FireOverlay + 코어 + 드론/화점/발사체 + 경고 레이어) + HUD + 메뉴 + input 배선.
// session 은 주입(load) — 직접 생성 금지(campaign/endless가 주입). 아트는 content-vfx 계약(B17) 소비.
// content-vfx의 makeDroneTexture/makeNodeContainer/makeCoreSprite/makeRangeCircle/makeArcLine/makeBackdraftMarker 는
//   병렬 산출 → 네임스페이스 임포트로 안전 소비(부재/형상 불일치 시 로컬 폴백 드로잉).
// M3(T3.3): 긴급 개입 타겟팅 모드(3×3), 아크 경고선(§4.4·§9), 백드래프트 마커(§4.4 D-014-4), 드론 사거리/ORACLE 시야 원.

import { Container, Graphics, Sprite, Point } from 'pixi.js';
import { CONFIG } from '../config.js';
import { DRONES, MUTATIONS } from '../data/balance.js';
import { tileToPx, tileCenterPx } from '../sim/grid.js';
import * as VFX from '../vfx/vectorArt.js';
import { ParticleSystem } from '../vfx/particles.js';
import { InputController } from '../core/input.js';
import { HUD } from '../ui/hud.js';
import { BuildMenu } from '../ui/buildMenu.js';
import { UpgradePanel } from '../ui/upgradePanel.js';
import { LogToast } from '../ui/logToast.js';
import { Minimap, minimapApplies } from '../ui/minimap.js';
import { hexNum, label, tr, UI } from '../ui/uiKit.js';

const CORE_SIZE = 3; // §3.4 코어 3×3 (렌더 정렬용)

// 백드래프트 경고(강한 점멸) 진입 임계 틱(=WARN_S×TPS). balance 참조(매직 넘버 아님).
const BACKDRAFT_WARN_TICKS = MUTATIONS.BACKDRAFT.WARN_S * CONFIG.TPS;
// 경고 레이어 지오메트리(드로잉 상수 — 밸런스 아님).
const WARN_ART = Object.freeze({
  ARC_W: 3,          // 아크 경고선 두께
  ARC_END_R: 7,      // 허브 끝 링 반경
  BD_R: 0.34,        // 백드래프트 마커 링 반경(타일 비율)
  BD_DIA: 0.14,      // 백드래프트 내부 다이아 반경(타일 비율)
  TARGET_R: 6,       // 타겟팅 3×3 중심 점 반경
});

// M4 렌더 지오메트리 상수 (밸런스 아님).
const M4_ART = Object.freeze({
  FOG_ALPHA: 0.82,        // 포그 타일 어둡기(지형/불 가림)
  FOG_UPDATE_MS: 250,     // 포그 가시성 재평가 주기(저빈도 — 드론 변경 시에만 변동)
  CIV_R: 4,               // 시민 점 반경
  BOSS_BAR_W: 150,        // 보스 HP 바 폭
  BOSS_BAR_H: 10,
  BOSS_BAR_UP: 2.4,       // 보스 중심에서 위로(타일)
  ARROW_UP: 34,           // 온보딩 화살표 팁 → 대상 위 간격
  ARROW_BOB: 6,           // 화살표 상하 진동 폭
});

// 온보딩 3단계(§12.4, D-016-9). 1-1 전용 화살표: 배치 → 개시 → 화점 파괴.
const ONB = Object.freeze({ PLACE: 0, START: 1, NODE: 2, DONE: 3 });

// 드론 가동 호버 진동(D-026-4) — 웨이브 중 배치 드론 스프라이트 y±PX 사인(렌더 보간, 로직 좌표 불변). 위치별 위상.
const DRONE_BOB = Object.freeze({ PX: 2, MS: 620 });

// ── M7(T7.3, §11/§13/D-022) 오디오·SDK 경계 상수 — 오디오 믹스/스로틀 튜닝값(밸런스 아님, config/balance 미침범) ──
const SFX_THROTTLE = Object.freeze({
  NODE_HIT_MS: 180,   // 화점 피격 펄스 최소 간격(연속 발사 스팸 억제 — §11.1 저음 펄스)
  CORE_HIT_MS: 260,   // 코어 피격 경고음 최소 간격
});
// BGM 위기도 정규화(§11.2/D-022-2): 발화 타일 비율 → 0~1(펄스 BPM 60→110). 맵 면적 대비 = 맵 크기 독립.
const BGM_CRISIS = Object.freeze({
  AREA_FRAC: 0.12,    // 위기도 = 발화 타일 / (맵 면적 × AREA_FRAC), 1.0 포화
  UPDATE_MS: 250,     // 위기도 재평가 주기(렌더 루프 스로틀 — D-022-2)
});
// 챕터 클리어 happytime 대상(§13/D-022-4): 보스 스테이지(5-1)는 onBossDefeated 가 담당 → 중복 제외.
const HAPPYTIME_CHAPTERS = new Set(['1-3', '2-3', '3-3', '4-2']);

// ── 파티클 배선 튜닝(D-024-2, §10.3/§2.3) — 연출 주기값(밸런스 아님, config/balance 미침범) ──
//   DOUSER 분사 가시화: 발사체(speed>사거리)는 스폰 틱에 즉시 소멸해 렌더가 못 보므로(§11.1 주석),
//   분사 중(session.spraying)인 DOUSER마다 대상 근처로 주기 스폰(spawnSpray). 풀 상한(600)은 ParticleSystem이 자동 준수.
const VFX_EMIT = Object.freeze({
  SPRAY_MS: 110,      // DOUSER 분사 파티클 주기(ms) — 발사체 트레이서 대체·과밀 방지(빈도 조절)
  SPRAY_BIAS: 0.78,   // 드론→대상 보간 위치(1=대상 타일). 대상 근처 착탄점 = 방향성 있는 분사
});

// ═══════════════════════════════════════════════════════════════════
//  온보딩 오버레이(§12.4) — 1-1 전용. 화살표 3회(배치 가능 타일→DOUSER / [방어 개시] / 화점).
//  강제 차단 없음(안내만, D-016-9). 각 단계 완료(배치됨/개시됨/화점 파괴) 시 자동 진행.
// ═══════════════════════════════════════════════════════════════════
export class OnboardingOverlay {
  constructor(ctx) {
    this.ctx = ctx;
    this.t = tr(ctx);

    this.container = new Container();
    this.container.label = 'onboarding';
    this.container.visible = false;

    this._arrow = new Graphics();
    this._text = label('', { size: UI.SIZE_MD, color: VFX.PALETTE.shepherd, weight: '700', align: 'center' });
    this._text.anchor.set(0.5, 1);
    this.container.addChild(this._arrow, this._text);
    this._drawArrow();

    this.session = null;
    this.world = null;
    this._startAnchor = null;
    this._enabled = false;
    this.step = -1;
    this._t = 0;
    this._placeTile = null;
    this._lastStep = -1;
  }

  // 세션 주입. stageDef.onboarding===true 또는 (미지정 & id==='1-1')일 때만 활성.
  attach(session, opts = {}) {
    this.session = session;
    this.world = opts.world || null;
    this._startAnchor = (typeof opts.startAnchor === 'function') ? opts.startAnchor : null;
    const sd = session && session.stageDef;
    const id = sd && sd.id;
    const flag = sd && sd.onboarding;
    this._enabled = (flag === true) || (flag == null && id === '1-1');
    this.step = this._enabled ? ONB.PLACE : -1;
    this._lastStep = -1;
    this._placeTile = this._enabled ? this._findPlaceTile(session) : null;
    this.container.visible = this._enabled;
    this._refreshText();
    return this;
  }

  get active() { return this._enabled && this.step >= ONB.PLACE && this.step < ONB.DONE; }

  // 화점/배치/개시 완료 감지 → 단계 진행 + 화살표 위치 갱신(화면 고정 레이어, 매 프레임 대상 추적).
  update(dtMS) {
    if (!this.active) { this.container.visible = false; return; }
    this._advanceIfDone();
    if (!this.active) { this.container.visible = false; return; }
    this._t += (dtMS || 0);
    this.container.visible = true;
    if (this.step !== this._lastStep) { this._lastStep = this.step; this._refreshText(); }
    this._position();
  }

  reset() { this._enabled = false; this.step = -1; this.container.visible = false; }

  _advanceIfDone() {
    const s = this.session;
    if (!s) return;
    if (this.step === ONB.PLACE) {
      const placed = s.drones && s.drones.list && s.drones.list.length > 0;
      if (placed) this.step = ONB.START;
    } else if (this.step === ONB.START) {
      if (s.state === 'wave' || s.state === 'victory' || s.state === 'defeat') this.step = ONB.NODE;
    } else if (this.step === ONB.NODE) {
      if (this._killedCount(s) > 0) this.step = ONB.DONE;
    }
  }

  _killedCount(s) {
    let c = 0;
    const list = s.nodes || [];
    for (const n of list) if (n && n.alive === false && !n.latent) c++;
    return c;
  }

  _refreshText() {
    const key = this.step === ONB.PLACE ? 'onboard.place'
      : this.step === ONB.START ? 'onboard.start'
        : this.step === ONB.NODE ? 'onboard.node' : '';
    if (key) this._text.text = this.t(key);
  }

  // 대상 화면좌표 산출 → 화살표 팁을 대상 위에 배치(하향), 상하 진동.
  _position() {
    let sx = CONFIG.LOGICAL_W / 2;
    let sy = CONFIG.LOGICAL_H / 2;
    if (this.step === ONB.START && this._startAnchor) {
      const a = this._startAnchor();
      if (a) { sx = a.x; sy = a.y; }
    } else {
      const tile = (this.step === ONB.NODE) ? this._firstNodeTile() : this._placeTile;
      if (tile && this.world && typeof this.world.toGlobal === 'function') {
        const g = this.world.toGlobal(new Point(tileCenterPx(tile.x), tileCenterPx(tile.y)));
        sx = g.x; sy = g.y;
      }
    }
    const bob = M4_ART.ARROW_BOB * Math.abs(Math.sin(this._t / 300));
    sx = Math.max(60, Math.min(CONFIG.LOGICAL_W - 60, sx));
    sy = Math.max(90, Math.min(CONFIG.LOGICAL_H - 40, sy));
    this.container.x = sx;
    this.container.y = sy - M4_ART.ARROW_UP - bob;
  }

  _firstNodeTile() {
    const s = this.session;
    if (!s || !s.nodes) return null;
    for (const n of s.nodes) if (n && n.alive) return { x: n.x, y: n.y };
    return null;
  }

  // 코어에 가장 가까운 배치 가능 타일(방어 배치 유도 힌트).
  _findPlaceTile(session) {
    const g = session && session.grid;
    if (!g || typeof g.isPlaceable !== 'function') return null;
    const core = g.core;
    let best = null; let bestD = Infinity;
    for (let y = 0; y < g.h; y++) {
      for (let x = 0; x < g.w; x++) {
        if (!g.isPlaceable(x, y)) continue;
        const dx = core ? (x - core.cx) : (x - g.w / 2);
        const dy = core ? (y - core.cy) : (y - g.h / 2);
        const d = dx * dx + dy * dy;
        if (d < bestD) { bestD = d; best = { x, y }; }
      }
    }
    return best;
  }

  // 하향 화살표(팁=로컬 원점, 텍스트는 그 위). 1회 드로잉(위치는 컨테이너 이동으로 처리).
  _drawArrow() {
    const g = this._arrow;
    g.clear();
    const col = VFX.PALETTE.shepherd;
    g.moveTo(0, -6).lineTo(0, -26)
      .stroke({ width: 3, color: col, alpha: 0.95, cap: 'round' });
    g.moveTo(0, 0).lineTo(-7, -12).lineTo(7, -12).closePath()
      .fill({ color: col, alpha: 0.95 });
    this._text.x = 0;
    this._text.y = -30;
  }
}

export class GameView {
  constructor(ctx) {
    this.ctx = ctx;
    const app = ctx.app;

    this.session = null;
    this._t = 0; // 애니메이션 누적 시간(ms)
    this._tr = tr(ctx); // i18n 접근자(경고선 잔여초 등)

    // ── M7(T7.3) 오디오/SDK 경계 상태 — 분사 루프 on/off · 위기도/피격 스로틀 누적 · SDK gameplay 활성 에지 ──
    this._sprayOn = false;
    this._crisisAccum = 0;
    this._nodeHitAccum = 0;
    this._nodeDamagedSince = false;
    this._coreHitAt = -Infinity;
    this._gameplayActive = false;

    // ── 파티클(D-024-2, §10.3/§2.3) — 불 오버레이 위 레이어. 컨테이너는 load에서 world에 부착(불 오버레이 직후·포그 아래) ──
    this.particles = new ParticleSystem(app);
    this._sprayEmitAccum = 0;   // DOUSER 분사 스폰 주기 누적(ms)

    this.container = new Container();
    this.container.label = 'gameView';

    // 카메라 월드(변환 대상) + 화면 고정 UI 레이어.
    this.world = new Container();
    this.world.label = 'world';
    this.uiLayer = new Container();
    this.uiLayer.label = 'gameUi';
    this.container.addChild(this.world, this.uiLayer);

    // world 하위 레이어. 순서: [지형/불] → 포그 → 코어 → 사거리원 → 시민 → 화점 → 보스 → 드론 → 발사체 → 경고 → 타겟팅.
    this.fogLayer = new Container();     // 포그(불/지형 위, 코어/엔티티 아래) — D-016-3
    this.hoverLayer = new Container();   // L1 배치 호버 하이라이트(엔티티 아래) — D-026-1·9
    this.rangeLayer = new Container();   // 드론 사거리/ORACLE 시야 원(엔티티 아래)
    this.civLayer = new Container();     // 시민 점(§3.2 SHEPHERD 대상) — D-016-6
    this.nodesLayer = new Container();
    this.bossLayer = new Container();    // 보스(§6 화룡) + HP 바 — D-016-7
    this.dronesLayer = new Container();
    this.projLayer = new Container();
    this.arcLayer = new Container();     // 아크 경고선(엔티티 위)
    this.bdLayer = new Container();      // 백드래프트 마커(엔티티 위)
    this.targetLayer = new Container();  // 긴급 개입 3×3 하이라이트(최상단)

    this._terrain = null;
    this._fireOverlay = null;
    this._core = null;

    // ── M4: 포그/보스/시민 상태 ──
    this._fogActive = false;
    this._fogSprites = null;   // Array<DisplayObject> | null (fog 스테이지에서만 구축)
    this._fogState = null;     // Int8Array (마지막 적용 가시 상태 — 변동 시에만 토글)
    this._fogTex = null;
    this._fogAccum = 0;
    this._bossView = null;
    this._bossBar = new Graphics();
    this._bossPhase = label('', { size: 12, color: VFX.PALETTE.warning, weight: '700', align: 'center' });
    this._bossPhase.anchor.set(0.5);
    this._bossBar.visible = false;
    this._bossPhase.visible = false;
    this.bossLayer.addChild(this._bossBar, this._bossPhase);
    this._lastBossBucket = -1;
    this._lastBossPhase = -1;
    this._civViews = new Map();

    // 렌더 동기화 맵(엔티티 → 뷰).
    this._droneViews = new Map();
    this._nodeViews = new Map();
    this._projViews = new Map();
    this._arcViews = new Map();   // key(string) → arc 경고선 뷰
    this._bdViews = new Map();    // key(string) → 백드래프트 마커 뷰
    this._projTex = this._makeProjTexture(app);

    // 사거리/시야 원(makeRangeCircle 소비 — 부재 시 폴백). 선택 시에만 표시.
    this._rangeCircle = this._makeRangeCircle();
    this._visionCircle = this._makeRangeCircle();
    this._rangeCircle.setVisible(false);
    this._visionCircle.setVisible(false);
    this.rangeLayer.addChild(this._visionCircle.graphics, this._rangeCircle.graphics);
    this._rangeKey = null;

    // L1 배치 호버 하이라이트(D-026-1·9) — 1개 스프라이트 재사용, 텍스처 1회 베이크. 데스크톱 호버 / 모바일 빌드메뉴 오픈 대체.
    this._hoverTile = null; // 데스크톱 호버 타일(input 'hover' 이벤트가 갱신) | null
    this._l1Hi = this._makeL1Highlight(app);
    this._l1Hi.visible = false;
    this.hoverLayer.addChild(this._l1Hi);

    // 긴급 개입 타겟팅(§9) 상태.
    this._targeting = false;
    this._targetTile = null;
    this._targetHi = this._makeTargetHighlight();
    this._targetHi.visible = false;
    this.targetLayer.addChild(this._targetHi);
    this._onTargetMove = (e) => this._targetMove(e);
    this._onContextMenu = (e) => { if (this._targeting) { if (e.preventDefault) e.preventDefault(); this._exitTargeting(); } };

    // 입력 배선.
    this.input = new InputController(app, this.world);
    this.input.on('tap', (e) => this._onTap(e));
    this.input.on('panstart', () => { this.buildMenu.close(); this.upgrade.close(); this._hideRange(); this._hoverTile = null; });
    this.input.on('hover', (e) => this._onHover(e)); // 데스크톱 호버 → L1 배치 하이라이트(D-026-1)

    // UI.
    this.hud = new HUD(ctx);
    this.hud.onInterventionTap = () => this._toggleTargeting();
    this.buildMenu = new BuildMenu(ctx, this.world);
    this.upgrade = new UpgradePanel(ctx, this.world);
    // 관제 로그 토스트(B19, §1.2) — 스토리/힌트. 배선(hooks)은 T4.4, 소비/렌더는 여기.
    this.logToast = new LogToast(ctx);
    // 온보딩 오버레이(§12.4) — 1-1 전용, load에서 attach.
    this.onboarding = new OnboardingOverlay(ctx);
    // 시민 구조 카운터(§3.2 D-016-6) — 시민 존재 시에만 노출.
    this._civCounter = label('', { size: UI.SIZE_SM, color: VFX.PALETTE.shepherd, weight: '700' });
    this._civCounter.visible = false;
    // 미니맵(B19) — 큰 맵에서만 load에서 생성.
    this.minimap = null;
    this.uiLayer.addChild(
      this.hud.container, this.buildMenu.container, this.upgrade.container,
      this._civCounter, this.logToast.container, this.onboarding.container,
    );
  }

  // ── Scene 인터페이스(B8) — sceneManager가 직접 등록/구동할 수 있도록 부가 구현 ──
  init(ctx) { if (ctx) this.ctx = ctx; return this; }
  show(params) {
    this.container.visible = true;
    this.input.enable();
    if (params && params.session) this.load(params.session);
    this.resize();
  }
  hide() {
    this.container.visible = false;
    this._exitTargeting();
    this.input.disable();
    this.buildMenu.close();
    this.upgrade.close();
    this._hideRange();
    // M7: 인게임 이탈 — 분사 루프/게임플레이 신호 종료 + 위기도 정온(타이틀/도시 BGM 유지, D-022-2).
    this._resetAudioState();
    if (this.ctx.audio && typeof this.ctx.audio.setCrisis === 'function') this.ctx.audio.setCrisis(0);
  }
  resize() {
    this.hud.resize();
    if (this.logToast) this.logToast.resize();
    if (this.minimap) this.minimap.resize();
    this._layoutOverlayUi();
  }

  // 세션 주입 → 월드 렌더 조립.
  load(session) {
    const app = this.ctx.app;
    this._teardownWorld();
    this.session = session;
    this._resetAudioState();          // 이전 세션 분사/신호 잔여 정리
    this._attachSfxHooks(session);    // §11/§13 SFX·SDK 이벤트 훅 체이닝(discrete 이벤트)
    const grid = session.grid;

    // 정적 지형 1장(§2.3 베이크).
    this._terrain = VFX.bakeTerrain(app, grid);
    this.world.addChild(this._terrain);

    // 불 오버레이(텍스처 스왑). 계약 v1.8(D-026-6): 생성자 wind 옵셔널 인자(확산 프리뷰용) — 구 시그니처는 무시(하위호환).
    this._fireOverlay = new VFX.FireOverlay(app, grid, session.wind || null);
    this.world.addChild(this._fireOverlay.container);

    // 파티클(D-024-2): 불 오버레이 위 레이어. 포그 아래(포그 게이팅 일관 — 안개 밖 화염/연출 은폐).
    this._sprayEmitAccum = 0;
    if (this.particles) this.world.addChild(this.particles.container);

    // 포그(D-016-3) — 불/지형 위에서 어둡게 가림. fog 스테이지에서만 스프라이트 구축.
    this._buildFog(app, session);
    this.world.addChild(this.fogLayer);

    // 시티 코어(3×3) — content-vfx makeCoreSprite(부재 시 폴백). 포그 위(코어는 상시 가시).
    // 계약 v1.8(D-026-6): makeCoreSprite → {container, update(tMs), flashHit()}. 구 API(Container 직접 반환)·폴백 정규화.
    if (grid.core) {
      const madeCore = (typeof VFX.makeCoreSprite === 'function') ? VFX.makeCoreSprite(app) : this._fallbackCore();
      this._core = this._normalizeCore(madeCore);
      const half = (CORE_SIZE - 1) / 2;
      this._core.container.x = tileToPx(grid.core.cx - half);
      this._core.container.y = tileToPx(grid.core.cy - half);
      this.world.addChild(this._core.container);
    }

    // 레이어(코어 위 순서: 호버 하이라이트 → 사거리원 → 시민 → 화점 → 보스 → 드론 → 발사체 → 아크/백드래프트 경고 → 타겟팅).
    this._hoverTile = null;
    if (this._l1Hi) this._l1Hi.visible = false;
    this.world.addChild(this.hoverLayer);
    this.world.addChild(this.rangeLayer);
    this.world.addChild(this.civLayer, this.nodesLayer, this.bossLayer, this.dronesLayer, this.projLayer);
    this.world.addChild(this.arcLayer, this.bdLayer, this.targetLayer);

    // 카메라 경계 + 코어 중앙.
    this.input.setWorldSize(grid.w * CONFIG.TILE, grid.h * CONFIG.TILE);
    if (grid.core) this.input.centerOn(grid.core.cx, grid.core.cy);
    else this.input.centerOn(grid.w / 2, grid.h / 2);

    // 미니맵(B19) — 큰 맵(32×18)에서만 생성. 카메라/입력 주입.
    if (minimapApplies(grid)) {
      this.minimap = new Minimap(this.ctx, session);
      this.minimap.bind({ input: this.input, world: this.world });
      this.uiLayer.addChild(this.minimap.container);
    }

    // 온보딩(1-1 전용) attach + 로그 토스트 리셋.
    this.onboarding.attach(session, { world: this.world, startAnchor: () => this.hud.startButtonAnchor() });
    this.logToast.clear();
    this.logToast.resize();
    // prep 진입 배치 힌트(D-024-4, §12.4) — 스테이지당 1회. 온보딩(1-1) 활성 시 화살표가 안내 → 중복 제외.
    if (!this.onboarding.active) this.logToast.push({ key: 'onboard.place' });

    this.hud.attach(session);
    this.hud.resize();
    this._layoutOverlayUi();
    return this;
  }

  // 시민 카운터/보조 오버레이 배치(상단 HUD 바 아래 좌측 — §12.3 침해 없음).
  _layoutOverlayUi() {
    this._civCounter.x = 12;
    this._civCounter.y = 60;
  }

  // 로직 틱(§2.2) — session 오케스트레이션 1회.
  tick() {
    if (this.session && typeof this.session.tick === 'function') this.session.tick();
  }

  // 렌더 프레임(가변) — 불 오버레이/엔티티 동기화 + 경고 레이어 + HUD 폴링.
  render(dtMS) {
    const s = this.session;
    if (!s) return;
    this._t += (dtMS || 0);
    // 코어 발광 펄스/링(D-026-4) — 계약 v1.8 update(tMs). 정규화로 구 API/폴백은 no-op.
    if (this._core) this._core.update(this._t);
    // 웨이브 종료/승패 시 타겟팅 자동 종료(§9 웨이브 전용).
    if (this._targeting && s.state !== 'wave') this._exitTargeting();
    // 계약 v1.8(D-026-6): update(fireSim, nowMs) — 일렁임/프리뷰용 시간 인자. 구 시그니처는 nowMs 무시(하위호환).
    if (this._fireOverlay) this._fireOverlay.update(s.fireSim, this._t);
    // 파티클(D-024-2, §10.3): 발화 타일 화염/연기 스폰 + DOUSER 분사 가시화 + 풀 갱신. 풀 상한(600)은 ParticleSystem 자동 준수.
    if (this.particles) {
      this.particles.emitFromFire(s.fireSim);
      this._emitDouserSpray(s, dtMS || 0);
      this.particles.tick(dtMS || 0);
    }
    this._syncFog(s, dtMS || 0);   // (e) 포그 가시성 토글(저빈도) — D-016-3
    this._syncCivilians(s);        // (f) 시민 점 + 구조 카운터 — D-016-6
    this._syncDrones(s);
    this._animateDrones(s);       // 가동 호버 y±2px 사인(D-026-4) — 렌더 보간만(로직 좌표 불변)
    this._syncNodes(s);            // 포그/은폐(hidden&&!detected) 마커 게이팅 포함
    this._syncBoss(s);            // (g) 보스 렌더 + HP 바 — D-016-7
    this._syncProjectiles(s, dtMS || 0);
    this._syncArcs(s);          // (b) 아크 경고선(포그 게이팅)
    this._syncBackdrafts(s);    // (c) 백드래프트 마커(포그 게이팅)
    this._syncRange(s);         // (d) 선택 드론 사거리/ORACLE 시야
    this._syncHoverHighlight(s); // L1 배치 호버(데스크톱) / 빌드메뉴 오픈 대상(모바일) — D-026-1·9
    this._animateWarnings();    // 점멸(alpha/scale만 — 재드로잉 없음)
    this._syncAudio(s, dtMS || 0); // (h) 분사 루프·위기도·화점 피격 펄스·SDK gameplay 신호(§11/§13, D-022)
    this.hud.tick();
    // M4 UI: 로그 토스트 타이머/슬라이드 · 미니맵 저빈도 · 온보딩 단계 화살표.
    this.logToast.tick(dtMS || 0);
    if (this.minimap) this.minimap.update(dtMS || 0);
    this.onboarding.update(dtMS || 0);
  }

  // ── 탭 처리: (타겟팅 중) 긴급 개입 확정 / 드론 → 업그레이드 / 빈 배치 타일 → 빌드 / 그 외 → 닫기 ──
  _onTap(e) {
    const s = this.session;
    if (!s) return;
    const { tileX, tileY } = e;
    if (this._targeting) { this._confirmTargeting(tileX, tileY); return; }
    const d = (s.drones && typeof s.drones.droneAt === 'function') ? s.drones.droneAt(tileX, tileY) : null;
    if (d) {
      this.buildMenu.close();
      this.upgrade.openFor(d, s);
      return;
    }
    const grid = s.grid;
    if (grid && typeof grid.isPlaceable === 'function' && grid.isPlaceable(tileX, tileY)) {
      this.upgrade.close();
      this.buildMenu.openAt(tileX, tileY, s);
    } else {
      this.buildMenu.close();
      this.upgrade.close();
    }
  }

  // ── 드론 동기화(타일 고정 — 보간 불필요). lv/branch 변경 시 텍스처 스왑 ──
  _syncDrones(s) {
    const app = this.ctx.app;
    const list = (s.drones && s.drones.list) ? s.drones.list : [];
    const seen = new Set();
    for (const d of list) {
      seen.add(d);
      let v = this._droneViews.get(d);
      if (!v) {
        const sprite = this._makeDroneSprite(app, d);
        sprite.x = tileCenterPx(d.x);
        sprite.y = tileCenterPx(d.y);
        this.dronesLayer.addChild(sprite);
        v = { sprite, lv: d.lv, branch: d.branch };
        this._droneViews.set(d, v);
      } else if (v.lv !== d.lv || v.branch !== d.branch) {
        const tex = this._droneTexture(app, d);
        if (tex && v.sprite.texture !== undefined) v.sprite.texture = tex;
        v.lv = d.lv;
        v.branch = d.branch;
      }
    }
    for (const [d, v] of this._droneViews) {
      if (!seen.has(d)) {
        this.dronesLayer.removeChild(v.sprite);
        v.sprite.destroy();
        this._droneViews.delete(d);
      }
    }
  }

  // 드론 가동 호버 진동(D-026-4): 웨이브(가동) 중 각 드론 스프라이트 y±PX 사인 — 위치별 위상으로 비동기.
  //   렌더 보간만(sprite.y 오프셋) — 로직 좌표 d.x/d.y 불변. prep(휴면)에는 정확한 타일 중심에 안착.
  _animateDrones(s) {
    const active = s.state === 'wave';
    const t = this._t;
    for (const [d, v] of this._droneViews) {
      const baseY = tileCenterPx(d.y);
      if (active) {
        const phase = d.x * 1.3 + d.y * 0.7;
        v.sprite.y = baseY + DRONE_BOB.PX * Math.sin(t / DRONE_BOB.MS + phase);
      } else if (v.sprite.y !== baseY) {
        v.sprite.y = baseY;
      }
    }
  }

  _droneTexture(app, d) {
    return (typeof VFX.makeDroneTexture === 'function') ? VFX.makeDroneTexture(app, d.type, d.lv, d.branch) : null;
  }

  _makeDroneSprite(app, d) {
    const tex = this._droneTexture(app, d);
    if (tex) {
      const sp = new Sprite(tex);
      sp.anchor.set(0.5);
      return sp;
    }
    // 폴백: 계열색 원(content-vfx 미탑재 시).
    const g = new Graphics();
    g.circle(0, 0, CONFIG.TILE * 0.35)
      .fill({ color: VFX.PALETTE[d.type] || VFX.PALETTE.douser, alpha: 0.9 })
      .stroke({ width: 2, color: VFX.PALETTE.uiAccent, alpha: 0.6, join: 'round' });
    return g;
  }

  // ── 화점 동기화 + 펄스 애니메이션(update(t)) ──
  _syncNodes(s) {
    const list = this._nodeList(s);
    const seen = new Set();
    // makeNodeContainer().update(t) 는 ms 경과 기준(PULSE_MS=1200) — 누적 ms 그대로 전달.
    const tMs = this._t;
    for (const n of list) {
      if (n.alive === false) continue;
      seen.add(n);
      let v = this._nodeViews.get(n);
      if (!v) {
        const made = (typeof VFX.makeNodeContainer === 'function') ? VFX.makeNodeContainer() : this._fallbackNode();
        const cont = made.container ? made.container : made;
        const upd = (typeof made.update === 'function')
          ? made.update
          : (typeof cont.update === 'function' ? cont.update.bind(cont) : null);
        const setHp = (typeof made.setHpRatio === 'function') ? made.setHpRatio : null;
        cont.x = tileCenterPx(n.x);
        cont.y = tileCenterPx(n.y);
        this.nodesLayer.addChild(cont);
        v = { cont, upd, setHp, hp: n.hp };
        this._nodeViews.set(n, v);
      }
      // 화점 피격 감지(§11.1 nodeHit): HP 감소 프레임 표식 → _syncAudio 가 스로틀 발화.
      if (v.hp != null && Number.isFinite(n.hp) && n.hp < v.hp) this._nodeDamagedSince = true;
      v.hp = n.hp;
      // 마커 게이팅: 포그 밖(D-016-3) 또는 은폐 화점 미탐지(D-016-4)면 숨김(불 오버레이는 유지).
      const vis = this._tileVisible(n.x, n.y) && !(n.hidden === true && n.detected !== true);
      v.cont.visible = vis;
      if (!vis) continue;
      if (v.upd) v.upd(tMs);
      if (v.setHp && n.maxHp) v.setHp((n.hp ?? n.maxHp) / n.maxHp);
    }
    for (const [n, v] of this._nodeViews) {
      if (!seen.has(n)) {
        this.nodesLayer.removeChild(v.cont);
        v.cont.destroy({ children: true });
        this._nodeViews.delete(n);
      }
    }
  }

  _nodeList(s) {
    if (!s.nodes) return [];
    if (Array.isArray(s.nodes)) return s.nodes;
    return s.nodes.list || [];
  }

  _fallbackNode() {
    const c = new Container();
    const g = new Graphics();
    g.circle(0, 0, CONFIG.TILE * 0.4).stroke({ width: 2, color: VFX.PALETTE.warning, alpha: 0.85, join: 'round' });
    c.addChild(g);
    return c;
  }

  // ── 발사체 동기화 — 프레임 보간(§2.2: 발사체만 렌더 보간) ──
  _syncProjectiles(s, dtMS) {
    const list = (s.projectiles && s.projectiles.list) ? s.projectiles.list : [];
    const seen = new Set();
    // 렌더 위치를 논리 위치로 스무딩(지수). dt 비례 → 프레임률 독립.
    const a = Math.min(1, (dtMS / CONFIG.TICK_MS) * 0.6 + 0.12);
    for (const p of list) {
      seen.add(p);
      const tx = tileCenterPx(p.x);
      const ty = tileCenterPx(p.y);
      let v = this._projViews.get(p);
      if (!v) {
        const sprite = this._makeProjSprite(p);
        sprite.x = tx;
        sprite.y = ty;
        this.projLayer.addChild(sprite);
        v = { sprite, rx: tx, ry: ty };
        this._projViews.set(p, v);
      }
      v.rx += (tx - v.rx) * a;
      v.ry += (ty - v.ry) * a;
      v.sprite.x = v.rx;
      v.sprite.y = v.ry;
    }
    for (const [p, v] of this._projViews) {
      if (!seen.has(p)) {
        this.projLayer.removeChild(v.sprite);
        v.sprite.destroy();
        this._projViews.delete(p);
      }
    }
  }

  _makeProjTexture(app) {
    if (!app || !app.renderer || typeof app.renderer.generateTexture !== 'function') return null;
    const r = 5;
    const g = new Graphics();
    g.circle(r, r, r).fill({ color: VFX.PALETTE.uiAccent, alpha: 0.95 });
    const tex = app.renderer.generateTexture(g);
    g.destroy();
    return tex;
  }

  _makeProjSprite(p) {
    if (this._projTex) {
      const sp = new Sprite(this._projTex);
      sp.anchor.set(0.5);
      if (p && p.color) sp.tint = hexNum(p.color);
      return sp;
    }
    const g = new Graphics();
    g.circle(0, 0, 4).fill({ color: (p && p.color) || VFX.PALETTE.suppressant, alpha: 0.95 });
    return g;
  }

  _fallbackCore() {
    const g = new Graphics();
    const s = CONFIG.TILE * CORE_SIZE;
    g.rect(0, 0, s, s)
      .fill({ color: VFX.PALETTE.douser, alpha: 0.18 })
      .stroke({ width: 2, color: VFX.PALETTE.douser, alpha: 0.8, join: 'round' });
    return g;
  }

  // 계약 v1.8(D-026-6) 코어 정규화: {container, update(tMs), flashHit()} 표준화.
  //   구 API(Container 직접 반환) / 폴백 Graphics 는 update·flashHit no-op 으로 감싸 회귀 없이 소비.
  _normalizeCore(made) {
    if (made && made.container) {
      return {
        container: made.container,
        update: (typeof made.update === 'function') ? (t) => made.update(t) : () => {},
        flashHit: (typeof made.flashHit === 'function') ? () => made.flashHit() : () => {},
      };
    }
    return { container: made, update: () => {}, flashHit: () => {} };
  }

  // ═══════════════════════════════════════════════════════════════════
  //  (a) 긴급 개입 타겟팅 모드(§9) — 포인터 추적 3×3 하이라이트 + 탭 확정
  // ═══════════════════════════════════════════════════════════════════

  // HUD 긴급 개입 버튼 탭 → 진입/취소 토글.
  _toggleTargeting() {
    if (this._targeting) { this._exitTargeting(); return; }
    const s = this.session;
    if (!s || s.state !== 'wave') return;                 // §9: 웨이브 페이즈 전용
    const iv = s.intervention;
    if (!iv || !(iv.charges > 0)) return;                 // 충전 없으면 진입 불가
    this._enterTargeting();
  }

  _enterTargeting() {
    this._targeting = true;
    this.buildMenu.close();
    this.upgrade.close();
    this._hideRange();
    this._hoverTile = null;                               // L1 배치 하이라이트 억제(타겟팅 3×3 우선)
    if (this._l1Hi) this._l1Hi.visible = false;
    this._targetTile = null;
    this._targetHi.visible = false;                       // 첫 포인터 이동까지 숨김
    if (this.hud && typeof this.hud.setInterventionActive === 'function') this.hud.setInterventionActive(true);
    const app = this.ctx.app;
    if (app && app.stage) app.stage.on('globalpointermove', this._onTargetMove);
    if (app && app.canvas && app.canvas.addEventListener) app.canvas.addEventListener('contextmenu', this._onContextMenu);
  }

  _exitTargeting() {
    if (!this._targeting) return;
    this._targeting = false;
    this._targetTile = null;
    this._targetHi.visible = false;
    if (this.hud && typeof this.hud.setInterventionActive === 'function') this.hud.setInterventionActive(false);
    const app = this.ctx.app;
    if (app && app.stage) app.stage.off('globalpointermove', this._onTargetMove);
    if (app && app.canvas && app.canvas.removeEventListener) app.canvas.removeEventListener('contextmenu', this._onContextMenu);
  }

  // 포인터 추적(hover/드래그) → 3×3 하이라이트 위치 갱신(이동만, 재드로잉 없음).
  _targetMove(e) {
    if (!this._targeting || !e || !e.global) return;
    const { tileX, tileY } = this.input.screenToTile(e.global.x, e.global.y);
    this._setTargetTile(tileX, tileY);
  }

  _setTargetTile(tx, ty) {
    const g = this.session && this.session.grid;
    if (g && typeof g.inBounds === 'function' && !g.inBounds(tx, ty)) {
      this._targetHi.visible = false;
      this._targetTile = null;
      return;
    }
    this._targetTile = { x: tx, y: ty };
    this._targetHi.x = tileCenterPx(tx);
    this._targetHi.y = tileCenterPx(ty);
    this._targetHi.visible = true;
  }

  // 탭 확정 → session.intervention.use. 성공 시 종료, 실패(무효/무충전) 시 유지(재시도).
  _confirmTargeting(tx, ty) {
    const s = this.session;
    if (!s) { this._exitTargeting(); return; }
    const iv = s.intervention;
    const ok = (iv && typeof iv.use === 'function') ? !!iv.use(tx, ty) : false;
    if (ok) {
      if (this.ctx.audio) this.ctx.audio.play('intervention');
      this._exitTargeting();
    } else {
      this._setTargetTile(tx, ty);
    }
  }

  // 3×3 타겟 하이라이트(1회 드로잉, 컨테이너 이동만). 소화제 색(§9 긴급 살수).
  _makeTargetHighlight() {
    const g = new Graphics();
    const s = CONFIG.TILE;
    const half = 1.5 * s;
    g.roundRect(-half, -half, 3 * s, 3 * s, 6)
      .fill({ color: VFX.PALETTE.suppressant, alpha: 0.12 })
      .stroke({ width: 2, color: VFX.PALETTE.suppressant, alpha: 0.85, join: 'round' });
    g.circle(0, 0, WARN_ART.TARGET_R).fill({ color: VFX.PALETTE.uiAccent, alpha: 0.9 });
    return g;
  }

  // ═══════════════════════════════════════════════════════════════════
  //  (b) 아크 경고선(§4.4·§9) — session.pendingArcs() 렌더(허브 중심 간 점멸 + 잔여초)
  // ═══════════════════════════════════════════════════════════════════

  _arcList(s) {
    if (s && typeof s.pendingArcs === 'function') {
      try { return s.pendingArcs() || []; } catch (e) { return []; }
    }
    return [];
  }

  _syncArcs(s) {
    const list = this._arcList(s);
    const seen = new Set();
    for (const a of list) {
      if (!a) continue;
      if (![a.ax, a.ay, a.bx, a.by].every((v) => Number.isFinite(v))) continue;
      const key = (a.id != null) ? `arc${a.id}` : `arc_${a.fromHub}_${a.toHub}`;
      seen.add(key);
      let v = this._arcViews.get(key);
      if (!v) { v = this._makeArcView(); this.arcLayer.addChild(v.container); this._arcViews.set(key, v); }
      const ax = tileCenterPx(a.ax); const ay = tileCenterPx(a.ay);
      const bx = tileCenterPx(a.bx); const by = tileCenterPx(a.by);
      const secs = Math.max(0, Math.ceil((a.ticksLeft || 0) / CONFIG.TPS));
      const sig = `${ax}|${ay}|${bx}|${by}|${secs}`;
      if (sig !== v._sig) { v._sig = sig; v.update(ax, ay, bx, by, secs); } // 변동 시에만 재드로잉(콘텐츠 아트 호출 최소화)
      // 포그 게이팅(D-016-3): 양 끝 허브 모두 포그 밖이면 경고선 숨김.
      v.container.visible = this._tileVisible(a.ax, a.ay) || this._tileVisible(a.bx, a.by);
    }
    for (const [k, v] of this._arcViews) {
      if (!seen.has(k)) { this.arcLayer.removeChild(v.container); v.destroy(); this._arcViews.delete(k); }
    }
  }

  // content-vfx makeArcLine 소비(계약: {container, update(ax,ay,bx,by,secs)/*world px*/, setVisible}). 부재/불일치 → 폴백.
  _makeArcView() {
    if (typeof VFX.makeArcLine === 'function') {
      try {
        const made = VFX.makeArcLine();
        if (made && made.container && typeof made.update === 'function') {
          return {
            container: made.container,
            update: (ax, ay, bx, by, secs) => made.update(ax, ay, bx, by, secs),
            destroy: () => made.container.destroy({ children: true }),
          };
        }
      } catch (e) { /* 폴백 */ }
    }
    return this._makeArcFallback();
  }

  _makeArcFallback() {
    const cont = new Container();
    const line = new Graphics();
    const sec = label('', { size: 12, color: VFX.PALETTE.warning, weight: '700', align: 'center' });
    sec.anchor.set(0.5);
    cont.addChild(line, sec);
    let lastGeo = '';
    let lastSec = -1;
    const tr2 = this._tr;
    return {
      container: cont,
      update(ax, ay, bx, by, secs) {
        const geo = `${ax}|${ay}|${bx}|${by}`;
        if (geo !== lastGeo) {
          lastGeo = geo;
          line.clear();
          line.moveTo(ax, ay).lineTo(bx, by)
            .stroke({ width: WARN_ART.ARC_W, color: VFX.PALETTE.warning, alpha: 0.9, cap: 'round' });
          line.circle(ax, ay, WARN_ART.ARC_END_R)
            .stroke({ width: 2, color: VFX.PALETTE.warning, alpha: 0.9, join: 'round' });
          line.circle(bx, by, WARN_ART.ARC_END_R + 1)
            .stroke({ width: 2, color: VFX.PALETTE.emberHigh, alpha: 0.9, join: 'round' });
          sec.x = (ax + bx) / 2;
          sec.y = (ay + by) / 2 - 12;
        }
        if (secs !== lastSec) { lastSec = secs; sec.text = tr2('warn.arcSec', { s: secs }); }
      },
      destroy() { cont.destroy({ children: true }); },
    };
  }

  // ═══════════════════════════════════════════════════════════════════
  //  (c) 백드래프트 마커(§4.4, D-014-4) — latent&detected=은은, warning=강한 점멸
  // ═══════════════════════════════════════════════════════════════════

  _bdList(s) {
    if (s) {
      if (typeof s.backdrafts === 'function') { try { return s.backdrafts() || []; } catch (e) { return []; } }
      if (Array.isArray(s.backdrafts)) return s.backdrafts;
    }
    // 폴백: 화점 목록에서 잠복 플래그 스캔.
    const out = [];
    for (const n of this._nodeList(s)) { if (n && n.latent) out.push(n); }
    return out;
  }

  _bdState(bd) {
    if (bd.state === 'warning' || bd.state === 'latent') return bd.state;
    const left = (bd.warnTicksLeft != null) ? bd.warnTicksLeft
      : (bd.latentTicksLeft != null) ? bd.latentTicksLeft
        : bd.ticksLeft;
    if (left != null) return (left <= BACKDRAFT_WARN_TICKS) ? 'warning' : 'latent';
    return 'latent';
  }

  // warning=전 플레이어 가시(§9), latent=탐지(ORACLE 시야)된 것만(D-014-4). 세션이 detected/visible을 부여.
  _bdVisible(bd, state) {
    if (state === 'warning') return true;
    return (bd.detected === true) || (bd.visible === true);
  }

  _syncBackdrafts(s) {
    const list = this._bdList(s);
    const seen = new Set();
    for (const bd of list) {
      if (!bd || !Number.isFinite(bd.x) || !Number.isFinite(bd.y)) continue;
      const state = this._bdState(bd);
      const key = `bd_${bd.x}_${bd.y}`;
      // 탐지/경고 가시(D-014-4) + 포그 게이팅(D-016-3) 동시 충족 시에만 표시.
      if (!this._bdVisible(bd, state) || !this._tileVisible(bd.x, bd.y)) {
        const ex = this._bdViews.get(key);
        if (ex) ex.container.visible = false;
        continue;
      }
      seen.add(key);
      let v = this._bdViews.get(key);
      if (!v) { v = this._makeBdView(); this.bdLayer.addChild(v.container); this._bdViews.set(key, v); }
      v.container.x = tileCenterPx(bd.x);
      v.container.y = tileCenterPx(bd.y);
      v.container.visible = true;
      if (v.state !== state) { v.state = state; if (v.setState) v.setState(state); } // 상태 변동 시에만 아트 갱신
    }
    for (const [k, v] of this._bdViews) {
      if (!seen.has(k)) { this.bdLayer.removeChild(v.container); v.destroy(); this._bdViews.delete(k); }
    }
  }

  // content-vfx makeBackdraftMarker 소비(계약: {container, update(state)/*'latent'|'warning'*/, setVisible}). 부재 → 폴백.
  _makeBdView() {
    if (typeof VFX.makeBackdraftMarker === 'function') {
      try {
        const made = VFX.makeBackdraftMarker();
        if (made && made.container) {
          return {
            container: made.container,
            state: null, // 첫 sync에서 setState 강제(초기 상태 전달 보장)
            setState: (st) => { if (typeof made.update === 'function') made.update(st); },
            destroy: () => made.container.destroy({ children: true }),
          };
        }
      } catch (e) { /* 폴백 */ }
    }
    return this._makeBdFallback();
  }

  _makeBdFallback() {
    const cont = new Container();
    const g = new Graphics();
    const s = CONFIG.TILE;
    const d = s * WARN_ART.BD_DIA;
    g.circle(0, 0, s * WARN_ART.BD_R)
      .stroke({ width: 2, color: VFX.PALETTE.warning, alpha: 0.9, join: 'round' });
    g.moveTo(0, -d).lineTo(d, 0).lineTo(0, d).lineTo(-d, 0).closePath()
      .stroke({ width: 2, color: VFX.PALETTE.emberHigh, alpha: 0.9, join: 'round' });
    cont.addChild(g);
    return {
      container: cont,
      state: null, // 첫 sync에서 상태 확정
      setState() { /* 폴백은 상태별 점멸을 _animateWarnings가 처리 */ },
      destroy() { cont.destroy({ children: true }); },
    };
  }

  // ═══════════════════════════════════════════════════════════════════
  //  (d) 선택 드론 사거리 원 + ORACLE 시야 반경
  // ═══════════════════════════════════════════════════════════════════

  // 업그레이드 패널이 열려 있으면 선택 드론 사거리 표시(스탯 변경 시에만 재드로잉), 닫히면 숨김.
  _syncRange(s) {
    const up = this.upgrade;
    if (this._targeting) { this._hideRange(); this._rangeKey = null; return; }
    if (up && up.container.visible && up.drone) {
      const d = up.drone;
      const key = `${d.type}|${d.lv}|${d.branch}|${d.x}|${d.y}`;
      if (key !== this._rangeKey) { this._rangeKey = key; this._showRange(d, s); }
    } else if (this._rangeKey !== null) {
      this._rangeKey = null;
      this._hideRange();
    }
  }

  _showRange(d, s) {
    const R = (s.drones && typeof s.drones.rangeAt === 'function') ? s.drones.rangeAt(d) : (d.range || 0);
    const col = VFX.PALETTE[d.type] || VFX.PALETTE.suppressant;
    this._rangeCircle.graphics.x = tileCenterPx(d.x);
    this._rangeCircle.graphics.y = tileCenterPx(d.y);
    this._rangeCircle.update(R, col, 0.12);   // D-026-4 사거리 원 신 스타일: fill α0.12(테두리 α는 makeRangeCircle 내부)
    this._rangeCircle.setVisible(true);
    // ORACLE: 시야 반경(포그 제거 범위) 추가 표시(§5.2).
    if (d.type === 'oracle') {
      const lvl = DRONES.oracle.levels[(d.lv || 1) - 1];
      const vision = lvl ? lvl.vision : 0;
      this._visionCircle.graphics.x = tileCenterPx(d.x);
      this._visionCircle.graphics.y = tileCenterPx(d.y);
      this._visionCircle.update(vision, VFX.PALETTE.oracle, 0.05);
      this._visionCircle.setVisible(true);
    } else {
      this._visionCircle.setVisible(false);
    }
  }

  _hideRange() {
    if (this._rangeCircle) this._rangeCircle.setVisible(false);
    if (this._visionCircle) this._visionCircle.setVisible(false);
  }

  // makeRangeCircle 소비(계약: {graphics, update(rangeTiles,color,alpha), setVisible}). 부재 → 폴백.
  _makeRangeCircle() {
    if (typeof VFX.makeRangeCircle === 'function') {
      try {
        const made = VFX.makeRangeCircle();
        if (made && made.graphics && typeof made.update === 'function') return made;
      } catch (e) { /* 폴백 */ }
    }
    const g = new Graphics();
    return {
      graphics: g,
      update(rangeTiles, color = VFX.PALETTE.suppressant, alpha = 0.12) {
        const r = rangeTiles * CONFIG.TILE;
        g.clear();
        g.circle(0, 0, r).fill({ color, alpha }).stroke({ width: 2, color, alpha: 0.4, join: 'round' }); // D-026-4 테두리 α0.4
      },
      setVisible(b) { g.visible = b; },
    };
  }

  // ═══════════════════════════════════════════════════════════════════
  //  L1 배치 호버 하이라이트(D-026-1·9) — 1개 스프라이트 재사용, 텍스처 1회 베이크
  // ═══════════════════════════════════════════════════════════════════

  // 배치 가능 타일 하이라이트(1타일). 렌더러 존재 시 텍스처 베이크(스왑용 Sprite), 헤드리스는 Graphics 폴백.
  _makeL1Highlight(app) {
    const s = CONFIG.TILE;
    const g = new Graphics();
    g.roundRect(1.5, 1.5, s - 3, s - 3, 5)
      .fill({ color: VFX.PALETTE.suppressant, alpha: 0.10 })
      .stroke({ width: 2, color: VFX.PALETTE.uiAccent, alpha: 0.6, join: 'round' });
    if (app && app.renderer && typeof app.renderer.generateTexture === 'function') {
      try {
        const tex = app.renderer.generateTexture(g);
        g.destroy();
        return new Sprite(tex);   // 위치 = tileToPx(좌상단), 이동만으로 재사용
      } catch (e) { /* 헤드리스 폴백 */ }
    }
    return g;
  }

  // 데스크톱 호버 이벤트(input 'hover') → 대상 타일 저장(placeable 판정은 렌더 sync 에서).
  _onHover(e) {
    this._hoverTile = (e && Number.isFinite(e.tileX)) ? { x: e.tileX, y: e.tileY } : null;
  }

  // 매 렌더: 대상 타일(호버 or 빌드메뉴 오픈)이 배치 가능&미점유면 하이라이트 표시, 아니면 숨김.
  _syncHoverHighlight(s) {
    const hi = this._l1Hi;
    if (!hi) return;
    if (this._targeting || !s) { hi.visible = false; return; }   // 타겟팅 3×3 우선
    const grid = s.grid;
    // 대상: 모바일/호버 부재 → 빌드메뉴 오픈 타일(D-026-9), 그 외 → 데스크톱 호버 타일(D-026-1).
    let tx = null; let ty = null;
    if (this.buildMenu && this.buildMenu.isOpen) { tx = this.buildMenu.tileX; ty = this.buildMenu.tileY; }
    else if (this._hoverTile) { tx = this._hoverTile.x; ty = this._hoverTile.y; }
    if (tx == null || !grid || typeof grid.isPlaceable !== 'function' || !grid.isPlaceable(tx, ty)) {
      hi.visible = false; return;
    }
    // 미점유(드론 없음)만 — 이미 배치된 타일은 하이라이트하지 않는다(D-026-1).
    const occupied = s.drones && typeof s.drones.droneAt === 'function' && s.drones.droneAt(tx, ty);
    if (occupied) { hi.visible = false; return; }
    hi.x = tileToPx(tx);
    hi.y = tileToPx(ty);
    hi.visible = true;
  }

  // ── 경고/타겟 점멸(alpha/scale만 — 매 프레임 재드로잉 금지) ──
  _animateWarnings() {
    const t = this._t;
    // 아크: 중간 속도 점멸.
    const arcA = 0.55 + 0.45 * Math.abs(Math.sin(t / 320));
    for (const v of this._arcViews.values()) if (v.container.visible) v.container.alpha = arcA;
    // 백드래프트: latent=은은/느림, warning=강함/빠름 + 소폭 스케일.
    const latentA = 0.28 + 0.16 * Math.sin(t / 520);
    const warnA = 0.4 + 0.55 * Math.abs(Math.sin(t / 150));
    const warnSc = 1 + 0.12 * Math.abs(Math.sin(t / 150));
    for (const v of this._bdViews.values()) {
      if (!v.container.visible) continue;
      if (v.state === 'warning') { v.container.alpha = warnA; v.container.scale.set(warnSc); }
      else { v.container.alpha = latentA; v.container.scale.set(1); }
    }
    // 타겟 하이라이트 점멸.
    if (this._targeting && this._targetHi.visible) {
      this._targetHi.alpha = 0.5 + 0.4 * Math.abs(Math.sin(t / 160));
    }
  }

  // ═══════════════════════════════════════════════════════════════════
  //  (e) 포그(D-016-3) — session.isVisible 기반 타일 어둡게. fog 스테이지 전용.
  //   포그 타일은 지형/불을 가리고, 화점 마커·아크 경고는 sync 게이팅으로 별도 숨김.
  // ═══════════════════════════════════════════════════════════════════

  // 타일 가시 여부. fog 비활성이거나 isVisible 미제공(병렬 T4.2 전)면 전부 가시.
  _tileVisible(x, y) {
    const s = this.session;
    if (!s || !this._fogActive) return true;
    if (typeof s.isVisible === 'function') return !!s.isVisible(x, y);
    return true;
  }

  _buildFog(app, session) {
    this._destroyFog();
    this._fogActive = !!(session.stageDef && session.stageDef.fog);
    this._fogAccum = 0;
    if (!this._fogActive) return;
    const grid = session.grid;
    const tex = this._makeFogTexture(app);
    const s = CONFIG.TILE;
    const n = grid.w * grid.h;
    this._fogSprites = new Array(n);
    this._fogState = new Int8Array(n).fill(-1);
    for (let y = 0; y < grid.h; y++) {
      for (let x = 0; x < grid.w; x++) {
        const i = grid.idx(x, y);
        const tile = this._makeFogTile(tex);
        tile.x = x * s; tile.y = y * s;
        tile.visible = false;
        this._fogSprites[i] = tile;
        this.fogLayer.addChild(tile);
      }
    }
  }

  // content-vfx makeFogTexture(app) 소비(부재 시 로컬 어두운 타일 텍스처 폴백).
  _makeFogTexture(app) {
    if (typeof VFX.makeFogTexture === 'function') {
      try { const t = VFX.makeFogTexture(app); if (t) return t; } catch (e) { /* 폴백 */ }
    }
    if (app && app.renderer && typeof app.renderer.generateTexture === 'function') {
      const g = new Graphics();
      g.rect(0, 0, CONFIG.TILE, CONFIG.TILE).fill({ color: VFX.PALETTE.bg, alpha: M4_ART.FOG_ALPHA });
      try { const tex = app.renderer.generateTexture(g); g.destroy(); this._fogTex = tex; return tex; } catch (e) { g.destroy(); }
    }
    return null;
  }

  _makeFogTile(tex) {
    if (tex) { const sp = new Sprite(tex); sp.width = CONFIG.TILE; sp.height = CONFIG.TILE; return sp; }
    const g = new Graphics();
    g.rect(0, 0, CONFIG.TILE, CONFIG.TILE).fill({ color: VFX.PALETTE.bg, alpha: M4_ART.FOG_ALPHA });
    return g;
  }

  // 저빈도(FOG_UPDATE_MS) 가시성 재평가 — 변동 타일만 토글(드론 배치/판매·ORACLE로만 변동).
  _syncFog(s, dtMS) {
    if (!this._fogActive || !this._fogSprites) return;
    this._fogAccum += dtMS;
    if (this._fogAccum < M4_ART.FOG_UPDATE_MS) return;
    this._fogAccum = 0;
    const grid = s.grid;
    const hasVis = typeof s.isVisible === 'function';
    for (let y = 0; y < grid.h; y++) {
      for (let x = 0; x < grid.w; x++) {
        const i = grid.idx(x, y);
        const fogged = hasVis ? !s.isVisible(x, y) : false;
        const st = fogged ? 1 : 0;
        if (st === this._fogState[i]) continue;
        this._fogState[i] = st;
        this._fogSprites[i].visible = fogged;
      }
    }
  }

  _destroyFog() {
    if (this._fogSprites) { for (const sp of this._fogSprites) { if (sp) sp.destroy(); } }
    this._fogSprites = null;
    this._fogState = null;
    this.fogLayer.removeChildren();
    if (this._fogTex && typeof this._fogTex.destroy === 'function') { this._fogTex.destroy(true); this._fogTex = null; }
    this._fogActive = false;
  }

  // ═══════════════════════════════════════════════════════════════════
  //  (f) 시민(D-016-6) — 소형 점 그룹 + 구조 카운터. 좌표는 타일(로직 규약).
  // ═══════════════════════════════════════════════════════════════════

  _syncCivilians(s) {
    const cm = s.civilians;
    const list = (cm && Array.isArray(cm.list)) ? cm.list : [];
    const seen = new Set();
    for (const c of list) {
      if (!c || !Number.isFinite(c.x) || !Number.isFinite(c.y)) continue;
      seen.add(c);
      let v = this._civViews.get(c);
      if (!v) { v = this._makeCivDot(); this.civLayer.addChild(v); this._civViews.set(c, v); }
      v.x = tileCenterPx(c.x);
      v.y = tileCenterPx(c.y);
    }
    for (const [c, v] of this._civViews) {
      if (!seen.has(c)) { this.civLayer.removeChild(v); v.destroy(); this._civViews.delete(c); }
    }
    if (cm) {
      const rescued = cm.rescued | 0;
      const total = rescued + list.length + ((cm.lost | 0) || 0);
      this._civCounter.text = this._tr('civilian.rescued', { n: rescued, m: total });
      this._civCounter.visible = total > 0;
    } else {
      this._civCounter.visible = false;
    }
  }

  _makeCivDot() {
    const g = new Graphics();
    g.circle(0, 0, M4_ART.CIV_R)
      .fill({ color: VFX.PALETTE.shepherd, alpha: 0.95 })
      .stroke({ width: 1.5, color: VFX.PALETTE.uiAccent, alpha: 0.55 });
    return g;
  }

  // ═══════════════════════════════════════════════════════════════════
  //  (g) 보스(D-016-7) — makeBossContainer 소비 + HP 바(보스 상단, §12.3 침해 없음)
  // ═══════════════════════════════════════════════════════════════════

  _syncBoss(s) {
    const boss = s.boss;
    if (!boss || boss.alive === false) {
      if (this._bossView) this._bossView.container.visible = false;
      this._bossBar.visible = false;
      this._bossPhase.visible = false;
      return;
    }
    if (!this._bossView) { this._bossView = this._makeBossView(); this.bossLayer.addChildAt(this._bossView.container, 0); }
    const v = this._bossView;
    const cx = tileCenterPx(boss.x);
    const cy = tileCenterPx(boss.y);
    v.container.x = cx; v.container.y = cy;
    v.container.visible = true;
    if (v.update) v.update(this._t, boss.phase || 1);
    this._drawBossBar(boss, cx, cy);
  }

  // content-vfx makeBossContainer 소비(계약 B17: {container, update(t,phase)}). 부재 → 로컬 폴백.
  _makeBossView() {
    if (typeof VFX.makeBossContainer === 'function') {
      try {
        const made = VFX.makeBossContainer();
        if (made && made.container) return { container: made.container, update: (t, p) => { if (typeof made.update === 'function') made.update(t, p); } };
      } catch (e) { /* 폴백 */ }
    }
    return this._bossFallback();
  }

  _bossFallback() {
    const cont = new Container();
    const g = new Graphics();
    const R = CONFIG.TILE * 1.4;
    g.circle(0, 0, R).stroke({ width: 3, color: VFX.PALETTE.warning, alpha: 0.9, join: 'round' });
    g.circle(0, 0, R * 0.66).stroke({ width: 2, color: VFX.PALETTE.emberHigh, alpha: 0.85, join: 'round' });
    const d = R * 0.3;
    g.moveTo(0, -d).lineTo(d, 0).lineTo(0, d).lineTo(-d, 0).closePath().fill({ color: VFX.PALETTE.emberLow, alpha: 0.8 });
    cont.addChild(g);
    return { container: cont, update: (t) => { cont.alpha = 0.8 + 0.2 * Math.abs(Math.sin(t / 380)); } };
  }

  // 보스 HP 바(보스 중심 위). hp 버킷/페이즈 변동 시에만 재드로잉. 보스 위치는 고정(코어).
  _drawBossBar(boss, cx, cy) {
    const max = boss.maxHp || 1;
    const frac = Math.max(0, Math.min(1, (boss.hp ?? max) / max));
    const bucket = Math.round(frac * 100);
    const phase = boss.phase || 1;
    const bx = cx - M4_ART.BOSS_BAR_W / 2;
    const by = cy - M4_ART.BOSS_BAR_UP * CONFIG.TILE;
    if (!(bucket === this._lastBossBucket && phase === this._lastBossPhase && this._bossBar.visible)) {
      this._lastBossBucket = bucket;
      this._lastBossPhase = phase;
      const g = this._bossBar;
      g.clear();
      g.roundRect(bx, by, M4_ART.BOSS_BAR_W, M4_ART.BOSS_BAR_H, 3)
        .fill({ color: VFX.PALETTE.bg, alpha: 0.85 })
        .stroke({ width: 2, color: VFX.PALETTE.warning, alpha: 0.7, join: 'round' });
      if (frac > 0) {
        g.roundRect(bx, by, Math.max(2, M4_ART.BOSS_BAR_W * frac), M4_ART.BOSS_BAR_H, 3)
          .fill({ color: VFX.PALETTE.warning, alpha: 0.92 });
      }
      this._bossPhase.text = this._tr('boss.phase', { n: phase });
      this._bossPhase.x = cx;
      this._bossPhase.y = by - 12;
    }
    this._bossBar.visible = true;
    this._bossPhase.visible = true;
  }

  // ═══════════════════════════════════════════════════════════════════
  //  (h) 오디오/SDK 경계(§11 SFX · §11.2 BGM 위기도 · §13 SDK, M7 T7.3 / D-022)
  //   discrete 이벤트(nodeKill·backdraft·explosion·arc·waveClear·coreHit·happytime)=세션 훅 체이닝(_attachSfxHooks),
  //   연속/파생 신호(분사 루프·화점 피격 펄스·위기도·gameplayStart/Stop)=render 폴링(_syncAudio).
  // ═══════════════════════════════════════════════════════════════════

  // 세션 이벤트 훅에 SFX/SDK/파티클 반응을 체이닝(기존 훅 보존 — 파괴적 덮어쓰기 금지, 계약 B16).
  // 파티클 배선(D-024-2): 오디오와 동일 시임에 병렬 추가 — discrete 이벤트를 spawn*으로 시각화(좌표는 타일).
  _attachSfxHooks(session) {
    if (!session) return;
    const audio = this.ctx.audio;
    const platform = this.ctx.platform;
    const play = (name) => { if (audio) audio.play(name); };
    const ps = () => this.particles;
    const prev = session.hooks || {};
    session.hooks = Object.assign({}, prev, {
      // 화점 파괴 → 잉걸 방사 + 진화 소화제 링(§10.3/§11.3).
      onNodeKilled: (n) => { if (prev.onNodeKilled) prev.onNodeKilled(n); play('nodeKill'); if (ps() && n) ps().spawnNodeKill(n.x, n.y); },
      onBackdraftWarning: (n) => { if (prev.onBackdraftWarning) prev.onBackdraftWarning(n); play('backdraftWarn'); },
      // 백드래프트 폭발 → 폭발 버스트(§4.4).
      onBackdraftExploded: (n) => { if (prev.onBackdraftExploded) prev.onBackdraftExploded(n); play('explosion'); if (ps() && n) ps().spawnExplosion(n.x, n.y); },
      // 가스 폭발(보스/화점) → 폭발 버스트(§6).
      onGasExplosion: (x, y) => { if (prev.onGasExplosion) prev.onGasExplosion(x, y); play('explosion'); if (ps()) ps().spawnExplosion(x, y); },
      // 아크 발화 → 전력망 스파크(§4.4). fired 아크는 {x,y} 대상 타일.
      onArcFired: (a) => { if (prev.onArcFired) prev.onArcFired(a); play('arc'); if (ps() && a) ps().spawnArcSpark(a.x, a.y); },
      onWaveClear: (stats) => { if (prev.onWaveClear) prev.onWaveClear(stats); play('waveClear'); },
      onCoreHit: (hp) => { if (prev.onCoreHit) prev.onCoreHit(hp); this._playCoreHit(); if (this._core) this._core.flashHit(); },
      // 긴급 살수 → 3×3 광대역 소화제 버스트(§9).
      onIntervention: (x, y) => { if (prev.onIntervention) prev.onIntervention(x, y); if (ps()) ps().spawnDouse(x, y); },
      // 보스 격파 → 대형 클리어 연출(§11.3). 격파 시점 boss 좌표 유효(this.boss 유지).
      onBossDefeated: () => { if (prev.onBossDefeated) prev.onBossDefeated(); if (platform) platform.happytime(); const b = session.boss; if (ps() && b) ps().spawnBossDefeat(b.x, b.y); },
      onVictory: () => { if (prev.onVictory) prev.onVictory(); this._maybeChapterHappytime(session); },
    });
  }

  // 코어 피격음(§11.1): 매 틱 발화 가능 → 스로틀(중첩 방지).
  _playCoreHit() {
    const audio = this.ctx.audio;
    if (!audio) return;
    if (this._t - this._coreHitAt < SFX_THROTTLE.CORE_HIT_MS) return;
    this._coreHitAt = this._t;
    audio.play('coreHit');
  }

  // 챕터 클리어 happytime(§13/D-022-4): 보스 스테이지는 onBossDefeated 담당 → 여기선 비보스 챕터만.
  _maybeChapterHappytime(session) {
    const platform = this.ctx.platform;
    const id = session && session.stageDef && session.stageDef.id;
    if (platform && id && HAPPYTIME_CHAPTERS.has(id)) platform.happytime();
  }

  // 인게임 이탈/세션 교체 시 오디오 경계 상태 초기화(분사 루프 정지 + 신호 에지 리셋).
  _resetAudioState() {
    const audio = this.ctx.audio;
    if (this._sprayOn && audio && typeof audio.stopSpray === 'function') audio.stopSpray();
    this._sprayOn = false;
    this._crisisAccum = 0;
    this._nodeHitAccum = 0;
    this._nodeDamagedSince = false;
    if (this._gameplayActive && this.ctx.platform) this.ctx.platform.gameplayStop();
    this._gameplayActive = false;
  }

  // 매 렌더 폴링: BGM 위기도 · 분사 루프 · 화점 피격 펄스 · SDK gameplayStart/Stop.
  _syncAudio(s, dtMS) {
    const audio = this.ctx.audio;
    const platform = this.ctx.platform;
    // (1) BGM 위기도(§11.2/D-022-2): 발화 타일 비율 → setCrisis(펄스 BPM 보간). 스로틀.
    this._crisisAccum += dtMS;
    if (audio && typeof audio.setCrisis === 'function' && this._crisisAccum >= BGM_CRISIS.UPDATE_MS) {
      this._crisisAccum = 0;
      const grid = s.grid;
      const area = grid ? Math.max(1, grid.w * grid.h) : 1;
      const burning = (s.fireSim && Number.isFinite(s.fireSim.burningCount)) ? s.fireSim.burningCount : 0;
      audio.setCrisis(Math.min(1, burning / (area * BGM_CRISIS.AREA_FRAC)));
    }
    // (2) 분사 루프(§11.1 / DOUSER 가동 시작·정지): 세션 spraying 신호(발사체는 speed>사거리로 스폰 틱에 소멸 →
    //     projectiles.list 는 렌더에서 항상 비어 신뢰 불가, session.spraying = tick 내 스냅샷) → 루프 on/off.
    if (audio && typeof audio.startSpray === 'function') {
      const spraying = !!(s && s.spraying);
      if (spraying && !this._sprayOn) { audio.startSpray(); this._sprayOn = true; }
      else if (!spraying && this._sprayOn) { audio.stopSpray(); this._sprayOn = false; }
    }
    // (3) 화점 피격 펄스(§11.1): 노드 HP 감소(_syncNodes 표식) → 스로틀 발화.
    this._nodeHitAccum += dtMS;
    if (audio && this._nodeDamagedSince && this._nodeHitAccum >= SFX_THROTTLE.NODE_HIT_MS) {
      this._nodeDamagedSince = false;
      this._nodeHitAccum = 0;
      audio.play('nodeHit');
    }
    // (4) SDK gameplay 신호(§13/D-022-5): 웨이브 진행 && 비일시정지 = 활성. 에지에서만 Start/Stop.
    const active = (s.state === 'wave') && !(this.ctx.loop && this.ctx.loop.paused);
    if (active !== this._gameplayActive) {
      this._gameplayActive = active;
      if (platform) { if (active) platform.gameplayStart(); else platform.gameplayStop(); }
    }
  }

  // ═══════════════════════════════════════════════════════════════════
  //  파티클 배선 보조(D-024-2) — DOUSER 분사 가시화 + 풀 정리(teardown)
  // ═══════════════════════════════════════════════════════════════════

  // 분사 중(session.spraying)인 DOUSER마다 대상 근처로 주기 스폰 → "드론이 일하고 있음" 가시화.
  //   대상 = 사거리 내 최근접 화점(+생존 보스). 발사체 트레이서와 중복 없이 주기(SPRAY_MS)로만 스폰.
  _emitDouserSpray(s, dtMS) {
    this._sprayEmitAccum += dtMS;
    if (this._sprayEmitAccum < VFX_EMIT.SPRAY_MS) return;
    this._sprayEmitAccum = 0;
    if (!s || !s.spraying) return;                 // DOUSER 발사 활동 없으면 스킵(§11.1 spraying 스냅샷)
    const dm = s.drones;
    if (!dm || !Array.isArray(dm.list)) return;
    const targets = this._sprayTargets(s);
    if (targets.length === 0) return;
    for (const d of dm.list) {
      if (!d || d.type !== 'douser') continue;
      const R = (typeof dm.rangeAt === 'function') ? dm.rangeAt(d) : (d.range || 0);
      const tgt = this._nearestInRange(targets, d.x, d.y, R);
      if (!tgt) continue;                          // 사거리 내 대상 없음 = 이 드론은 미발사 → 스킵
      // 드론→대상 보간(대상 근처=착탄점)로 방향성 부여. spawnSpray는 프랙셔널 타일 좌표 허용(tileCenterPx 연속 변환).
      const bx = d.x + (tgt.x - d.x) * VFX_EMIT.SPRAY_BIAS;
      const by = d.y + (tgt.y - d.y) * VFX_EMIT.SPRAY_BIAS;
      this.particles.spawnSpray(bx, by);
    }
  }

  // DOUSER 분사 대상 후보: 생존 화점 + 생존 보스(§6 보스 웨이브엔 화점이 없으므로 보스 포함).
  _sprayTargets(s) {
    const out = [];
    for (const n of this._nodeList(s)) { if (n && n.alive !== false) out.push(n); }
    if (s.boss && s.boss.alive) out.push({ x: s.boss.x, y: s.boss.y });
    return out;
  }

  _nearestInRange(targets, x, y, R) {
    const R2 = R * R;
    let best = null; let bestD = Infinity;
    for (const t of targets) {
      const dx = t.x - x, dy = t.y - y;
      const d2 = dx * dx + dy * dy;
      if (d2 <= R2 && d2 < bestD) { bestD = d2; best = t; }
    }
    return best;
  }

  // 파티클 풀 정리(D-024-2 teardown): 씬 재로드/세션 교체 시 이전 세션 생존 파티클을 전부 회수(잔상 방지).
  //   ParticleSystem은 공개 clear가 없어 풀을 직접 회수(_kill이 타일 카운트도 정리). 스프라이트는 재사용(재할당 없음).
  //   [interfaceRequest] content-vfx에 ParticleSystem.clear() 공개 메서드 추가 권고(사설 필드 접근 제거).
  _clearParticles() {
    const p = this.particles;
    if (!p || !Array.isArray(p._pool)) return;
    for (let i = 0; i < p._pool.length; i++) {
      const q = p._pool[i];
      if (q && q.alive && typeof p._kill === 'function') p._kill(q);
    }
    if (p._tileCount && typeof p._tileCount.clear === 'function') p._tileCount.clear();
    this._sprayEmitAccum = 0;
  }

  _teardownWorld() {
    this._exitTargeting();
    this._hideRange();
    this._rangeKey = null;
    for (const v of this._arcViews.values()) v.destroy();
    this._arcViews.clear();
    this.arcLayer.removeChildren();
    for (const v of this._bdViews.values()) v.destroy();
    this._bdViews.clear();
    this.bdLayer.removeChildren();
    for (const v of this._droneViews.values()) v.sprite.destroy();
    this._droneViews.clear();
    for (const v of this._nodeViews.values()) v.cont.destroy({ children: true });
    this._nodeViews.clear();
    for (const v of this._projViews.values()) v.sprite.destroy();
    this._projViews.clear();
    this.dronesLayer.removeChildren();
    this.nodesLayer.removeChildren();
    this.projLayer.removeChildren();
    // M4: 포그/보스/시민/미니맵/로그/온보딩 정리.
    this._destroyFog();
    if (this._bossView) { this.bossLayer.removeChild(this._bossView.container); this._bossView.container.destroy({ children: true }); this._bossView = null; }
    this._bossBar.visible = false; this._bossPhase.visible = false;
    this._lastBossBucket = -1; this._lastBossPhase = -1;
    for (const v of this._civViews.values()) v.destroy();
    this._civViews.clear();
    this.civLayer.removeChildren();
    this._civCounter.visible = false;
    if (this.minimap) { this.uiLayer.removeChild(this.minimap.container); this.minimap.destroy(); this.minimap = null; }
    if (this.logToast) this.logToast.clear();
    if (this.onboarding) this.onboarding.reset();
    if (this._terrain) { this._terrain.destroy({ texture: false }); this._terrain = null; }
    if (this._fireOverlay) { this._fireOverlay.container.destroy({ children: true }); this._fireOverlay = null; }
    if (this._core) { this._core.container.destroy({ children: true }); this._core = null; }
    this._clearParticles();      // 파티클 풀 회수(D-024-2) — 잔상 방지. 컨테이너는 removeChildren로 detach 후 load에서 재부착.
    this.world.removeChildren(); // 지속 레이어(fog/particles/range/civ/nodes/boss/drones/proj)는 load에서 재부착
  }
}
