// ui/hud.js — HUD (지시서 §12.3): 상단 크레딧/웨이브 n·m/코어HP 바/바람 나침반, 하단 배속·일시정지·긴급개입·[방어 개시] / 계약 B19
// 담당: ui-ux. session.hooks 없이도 동작하는 tick 폴링 방식(변동 시만 갱신). 색=PALETTE, 문자열=i18n.t만.
// M3(T3.3): 우하단 긴급 개입 버튼(§9) — 충전 pip(최대 2)·재충전 진행. 탭 → onInterventionTap(타겟팅 모드는 gameView 소관).
// T-V2(D-026-5): 상·하단 반투명 다크 패널(bg α0.85)+상단 1px 하이라이트 보더 / 배속·일시정지=아웃라인 변형(선택만 accent 채움) /
//   긴급 개입 충전=버튼 내부 링 게이지(상태 변화 시만 재드로잉, 초당 2회 스로틀) / 나침반=사전 베이크 글로우 + "WIND"(hud.wind) 라벨 +
//   prep 중 다음 웨이브 바람 예고 α 사인 점멸. 신규 문자열 없음(기존 hud.wind 재사용). 실시간 필터 없음(글로우 additive 텍스처 베이크).

import { Container, Graphics, Sprite, Rectangle } from 'pixi.js';
import { CONFIG } from '../config.js';
import { CORE, INTERVENTION } from '../data/balance.js';
import { PALETTE, drawWindCompass } from '../vfx/vectorArt.js';
import { Button, label, tr, UI } from './uiKit.js';

const TAU = Math.PI * 2;
// UI 애니메이션 시계(점멸/스로틀) — 로직 틱과 무관한 렌더 벽시계. 헤드리스 폴백.
function _now() {
  return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
}

// ── HUD 레이아웃 지오메트리 상수 (밸런스 아님) ──
const HUD_UI = Object.freeze({
  TOP_H: 52,
  BOT_H: 64,
  MARGIN: 12,
  GAP: 10,
  HPBAR_W: 150,
  HPBAR_H: 12,
  HPBAR_RADIUS: 4,
  COMPASS_R: 20,     // vectorArt.drawWindCompass 링 반경(=TILE×0.5)
  SPEED_BTN_W: 48,   // ≥ CONFIG.TOUCH_MIN(44)
  START_W: 150,
  // 긴급 개입 버튼 폭(D-024-3): 좌측 라벨 존 + 우측 충전 pip 존 분리 수용. 한글("긴급 개입")·영문("Intervention")
  //   최장 라벨 + 최대 충전(surge 2단계 → 4 pip) 동시 표시 시 라벨/pip 미겹침이 되도록 확대(구 128 → 클리핑).
  INTERV_W: 208,
  INTERV_LABEL_PAD: 12, // 라벨 좌측 여백(= 링 게이지 우측 여백과 대칭)
  RING_R: 14,        // 충전 링 게이지 반경(D-026-5) — 버튼 내부 우측 존
  RING_W: 4,         // 링 게이지 선폭
  WIND_GAP: 6,       // 나침반 링 ↔ "WIND" 라벨 간격
});

// 긴급 개입 재충전 총 틱(=45s×10tps). balance.INTERVENTION 참조(매직 넘버 아님).
const INTERV_RECHARGE_TICKS = INTERVENTION.RECHARGE_S * CONFIG.TPS;
// 재충전 진행 표시 버킷(diff 게이팅 — 링 재드로잉 빈도 제한, 매 프레임 clear 금지).
const INTERV_PROGRESS_BUCKETS = 24;
// 링 게이지 재드로잉 최소 간격(ms) — D-026-5 "초당 2회 스로틀". 이산 변화(충전/최대)는 즉시 반영.
const INTERV_RING_THROTTLE_MS = 500;
// 나침반 예고 점멸 주기(ms) — prep 중 다음 웨이브 바람 α 사인.
const COMPASS_BLINK_MS = 380;

export class HUD {
  constructor(ctx) {
    this.ctx = ctx;
    this.t = tr(ctx);
    this.session = null;

    this.container = new Container();
    this.container.label = 'hud';

    // 상·하단 반투명 바 배경.
    this._topBg = new Graphics();
    this._botBg = new Graphics();
    this.container.addChild(this._topBg, this._botBg);

    // 상단 요소.
    this._creditsText = label('', { size: UI.SIZE_LG, color: PALETTE.shepherd, weight: '700' });
    this._waveText = label('', { size: UI.SIZE_MD, color: PALETTE.uiAccent });
    this._coreLabel = label('', { size: UI.SIZE_SM, color: PALETTE.uiPrimary });
    this._hpBar = new Graphics();

    // 나침반 그룹(D-026-5): [사전 베이크 글로우(additive)] + 화살표 Graphics + "WIND" 라벨. 그룹 alpha 로 예고 점멸.
    this._compass = new Graphics();
    this._compassGlow = this._makeCompassGlow(this.ctx.app); // Sprite(add) | null(헤드리스)
    this._windLabel = label(this.t('hud.wind'), { size: UI.SIZE_SM, color: PALETTE.uiPrimary, weight: '700' });
    this._windLabel.anchor.set(1, 0.5);   // 우측 정렬 → 나침반 좌측에 안착
    this._compassGroup = new Container();
    this._compassGroup.label = 'compass';
    if (this._compassGlow) this._compassGroup.addChild(this._compassGlow);
    this._compassGroup.addChild(this._compass, this._windLabel);

    this.container.addChild(this._creditsText, this._waveText, this._coreLabel, this._hpBar, this._compassGroup);

    // 하단: 배속 토글(1x/2x/4x) + 일시정지 + 방어 개시. 배속·일시정지 = 아웃라인 변형(D-026-5, 선택만 accent 채움).
    this._speedBtns = CONFIG.SPEEDS.map((n) => new Button({
      text: this.t('hud.speed', { n }),
      w: HUD_UI.SPEED_BTN_W, h: CONFIG.TOUCH_MIN,
      color: PALETTE.douser, fill: PALETTE.road, size: UI.SIZE_MD, outline: true,
      onTap: () => this._setSpeed(n),
    }));
    this._pauseBtn = new Button({
      text: this.t('hud.pause'),
      w: CONFIG.TOUCH_MIN, h: CONFIG.TOUCH_MIN,
      color: PALETTE.uiPrimary, fill: PALETTE.road, outline: true,
      onTap: () => this._togglePause(),
    });
    this._startBtn = new Button({
      text: this.t('hud.startWave'),
      w: HUD_UI.START_W, h: CONFIG.TOUCH_MIN,
      color: PALETTE.firewall, fill: PALETTE.warden, size: UI.SIZE_MD,
      onTap: () => this._startWave(),
    });
    for (const b of this._speedBtns) this.container.addChild(b.container);
    this.container.addChild(this._pauseBtn.container, this._startBtn.container);

    // 긴급 개입 컨트롤(§9 우하단 충전식) — gameView가 onInterventionTap을 주입해 타겟팅 모드 진입.
    this.onInterventionTap = null;
    this._buildIntervention();
    this.container.addChild(this._interv.container);

    // 변동 감지 캐시 (변동 시만 텍스트/드로잉 갱신).
    this._lastCredits = null;
    this._lastWave = null;
    this._lastMax = null;
    this._lastCoreHp = null;
    this._lastCompassDir = -1;
    this._lastSpeed = null;
    this._lastPaused = null;
    this._lastState = null;
    this._lastCharges = -1;
    this._lastIntervMax = -1;
    this._lastRechBucket = -1;
    this._lastRingAt = 0;      // 링 게이지 재드로잉 스로틀 타임스탬프(ms)

    this.resize();
  }

  // 나침반 화살표 글로우(D-026-5): 발광 요소는 사전 베이크 텍스처 + additive(실시간 필터 금지 §2.3).
  //   방향 무관 소프트 방사 디스크(경고/잉걸 색) — 화살표가 "살아있는 L2"로 읽히게. 렌더러 부재(헤드리스) 시 null.
  _makeCompassGlow(app) {
    if (!app || !app.renderer || typeof app.renderer.generateTexture !== 'function') return null;
    const R = HUD_UI.COMPASS_R;
    const g = new Graphics();
    g.circle(0, 0, R * 1.5).fill({ color: PALETTE.warning, alpha: 0.05 });
    g.circle(0, 0, R * 1.1).fill({ color: PALETTE.warning, alpha: 0.09 });
    g.circle(0, 0, R * 0.7).fill({ color: PALETTE.emberGlow, alpha: 0.12 });
    let sp = null;
    try {
      const tex = app.renderer.generateTexture(g);
      sp = new Sprite(tex);
      sp.anchor.set(0.5);
      sp.blendMode = 'add';
    } catch (e) { sp = null; }
    g.destroy();
    return sp;
  }

  // ── 긴급 개입 컨트롤(§9): 좌측 라벨 + 우측 충전 pip. Button 대신 커스텀(라벨 좌정렬·pip 오버레이) ──
  // 규약 준수: 색=PALETTE, 문자열=i18n.t, 터치 타겟=CONFIG.TOUCH_MIN. 이벤트는 stopPropagation로
  // input(core/input.js)의 stage 탭 판정을 가로채 재탭=취소가 확정 탭으로 새지 않게 한다(Button과 동일 패턴).
  _buildIntervention() {
    const w = HUD_UI.INTERV_W;
    const h = CONFIG.TOUCH_MIN;
    const cont = new Container();
    cont.label = 'intervention';
    cont.eventMode = 'static';
    cont.cursor = 'pointer';
    cont.hitArea = new Rectangle(0, 0, w, h);

    const bg = new Graphics();
    const gauge = new Graphics();   // 충전 링 게이지(D-026-5, pip 대체) — 상태 변화 시만 재드로잉
    const lbl = label(this.t('action.intervention'), { size: UI.SIZE_MD, color: PALETTE.uiAccent, weight: '700' });
    lbl.x = HUD_UI.INTERV_LABEL_PAD; // 좌측 라벨 존(링과 분리 — 클리핑 해소)
    lbl.y = (h - UI.SIZE_MD) / 2 - 1;
    cont.addChild(bg, lbl, gauge);

    this._interv = { container: cont, bg, gauge, label: lbl, w, h, enabled: false, active: false };

    const press = () => { if (this._interv.enabled) cont.alpha = UI.PRESS_ALPHA; };
    const restore = () => { cont.alpha = this._interv.enabled ? 1 : UI.DISABLED_ALPHA; };
    cont.on('pointerdown', (e) => { if (e && e.stopPropagation) e.stopPropagation(); press(); });
    cont.on('pointerup', (e) => { if (e && e.stopPropagation) e.stopPropagation(); restore(); });
    cont.on('pointerupoutside', restore);
    cont.on('pointerout', restore);
    cont.on('pointertap', (e) => {
      if (e && e.stopPropagation) e.stopPropagation();
      if (this._interv.enabled && this.onInterventionTap) this.onInterventionTap();
    });

    this._drawIntervBg();
    this._drawRing(INTERVENTION.MAX_CHARGES, INTERVENTION.MAX_CHARGES, 0);
  }

  // 배경(활성/타겟팅 상태 반영) — 상태 변경 시에만 재드로잉.
  _drawIntervBg() {
    const { bg, w, h, enabled, active } = this._interv;
    bg.clear();
    bg.roundRect(0, 0, w, h, UI.RADIUS)
      .fill({ color: active ? PALETTE.suppressant : PALETTE.road, alpha: active ? 0.85 : 0.82 })
      .stroke({ width: UI.STROKE, color: PALETTE.suppressant, alpha: enabled ? 0.95 : 0.5, join: 'round' });
    this._interv.container.alpha = enabled ? 1 : UI.DISABLED_ALPHA;
  }

  // 충전 링 게이지(D-026-5): 트랙 링 + 충전 아크((charges+progress)/max, 12시→시계방향) + 충전 단위 눈금 +
  //   가용 시 중앙 백열 점. diff/스로틀 게이팅으로만 호출(매 프레임 clear 금지 §2.3).
  _drawRing(charges, max, progress) {
    const g = this._interv.gauge;
    const R = HUD_UI.RING_R;
    const cx = this._interv.w - HUD_UI.INTERV_LABEL_PAD - R; // 우측 링 존(라벨 존과 대칭 여백)
    const cy = this._interv.h / 2;
    const m = max > 0 ? max : 1;
    const frac = Math.max(0, Math.min(1, (charges + progress) / m));
    g.clear();
    // 트랙(전체 링).
    g.circle(cx, cy, R).stroke({ width: HUD_UI.RING_W, color: PALETTE.uiPrimary, alpha: 0.25, join: 'round' });
    // 충전 아크(12시 기준 시계방향).
    if (frac > 0) {
      const start = -Math.PI / 2;
      g.arc(cx, cy, R, start, start + TAU * frac)
        .stroke({ width: HUD_UI.RING_W, color: PALETTE.suppressant, alpha: 0.95, cap: 'round' });
    }
    // 충전 단위 눈금(각 충전 경계 — 이산 판독).
    for (let i = 0; i < m; i++) {
      const a = -Math.PI / 2 + TAU * (i / m);
      const c = Math.cos(a), s = Math.sin(a);
      g.moveTo(cx + c * (R - HUD_UI.RING_W), cy + s * (R - HUD_UI.RING_W))
        .lineTo(cx + c * (R + HUD_UI.RING_W * 0.4), cy + s * (R + HUD_UI.RING_W * 0.4))
        .stroke({ width: 1.5, color: PALETTE.uiAccent, alpha: 0.5, cap: 'round' });
    }
    // 가용 충전(≥1) 표시 — 중앙 백열 점.
    if (charges > 0) g.circle(cx, cy, 3).fill({ color: PALETTE.uiAccent, alpha: 0.9 });
  }

  // gameView가 타겟팅 모드 진입/이탈 시 호출 — 버튼 armed 하이라이트.
  setInterventionActive(b) {
    this._interv.active = !!b;
    this._drawIntervBg();
  }

  // 정적 라벨 언어 재적용(§0.2 전환 즉시 반영) — attach()가 매 gameView.show()에서 호출.
  //   동적 라벨(크레딧/웨이브/코어/일시정지)은 tick()이 캐시 리셋 후 재산출로 반영.
  applyTexts() {
    this._speedBtns.forEach((b, i) => b.setLabel(this.t('hud.speed', { n: CONFIG.SPEEDS[i] })));
    const paused = this.ctx.loop ? this.ctx.loop.paused : false;
    this._pauseBtn.setLabel(this.t(paused ? 'hud.resume' : 'hud.pause'));
    this._startBtn.setLabel(this.t('hud.startWave'));
    if (this._interv && this._interv.label) this._interv.label.text = this.t('action.intervention');
    if (this._windLabel) this._windLabel.text = this.t('hud.wind'); // "WIND"/"바람" — 기존 키 재사용
  }

  attach(session) {
    this.session = session;
    this.applyTexts();          // 정적 라벨 언어 재적용(세션 부착 = 씬 진입)
    // 캐시 리셋 → 다음 tick에서 전 항목 강제 갱신.
    this._lastCredits = null;
    this._lastWave = null;
    this._lastMax = null;
    this._lastCoreHp = null;
    this._lastCompassDir = -1;
    this._lastSpeed = null;
    this._lastPaused = null;
    this._lastState = null;
    this._lastCharges = -1;
    this._lastIntervMax = -1;
    this._lastRechBucket = -1;
    this._lastRingAt = 0;
    this.tick();
    return this;
  }

  _setSpeed(n) {
    if (this.ctx.loop) this.ctx.loop.setSpeed(n);
    if (this.ctx.audio) this.ctx.audio.play('uiClick');
  }

  _togglePause() {
    const l = this.ctx.loop;
    if (l) l.setPaused(!l.paused);
    if (this.ctx.audio) this.ctx.audio.play('uiClick');
  }

  _startWave() {
    const s = this.session;
    if (s && s.state === 'prep' && typeof s.startWave === 'function') {
      s.startWave();
      if (this.ctx.audio) this.ctx.audio.play('uiClick');
    }
  }

  // 온보딩(§12.4) 화살표가 가리킬 [방어 개시] 버튼 중심(화면 좌표). resize에서 배치된 좌표 기준.
  startButtonAnchor() {
    const b = this._startBtn;
    return { x: b.container.x + b.w / 2, y: b.container.y + b.h / 2 };
  }

  // 매 렌더 프레임 폴링 — 변동 항목만 갱신.
  tick() {
    const s = this.session;
    if (!s) return;

    // 크레딧 (변동 시만).
    const c = Math.floor(s.credits ?? 0);
    if (c !== this._lastCredits) {
      this._lastCredits = c;
      this._creditsText.text = this.t('hud.credits', { n: c });
    }

    // 웨이브 n/m — 총 웨이브 수는 stageDef.waves.length 또는 session.waveTotal(있으면).
    const w = s.wave ?? 0;
    const m = s.waveTotal ?? (s.stageDef && s.stageDef.waves ? s.stageDef.waves.length : null);
    if (w !== this._lastWave || m !== this._lastMax) {
      this._lastWave = w;
      this._lastMax = m;
      this._waveText.text = (m != null) ? this.t('hud.wave', { n: w, m }) : this.t('hud.waveNoMax', { n: w });
    }

    // 코어 HP 바.
    const max = s.coreMax ?? CORE.HP;
    const hp = Math.max(0, Math.ceil(s.coreHp ?? max));
    if (hp !== this._lastCoreHp) {
      this._lastCoreHp = hp;
      this._coreLabel.text = this.t('hud.core', { hp, max });
      this._drawHpBar(hp, max);
    }

    // 바람 나침반 — 준비 페이즈면 다음 웨이브 바람(예측), 아니면 현재 바람.
    const previewing = (s.state === 'prep' && s.nextWaveInfo && s.nextWaveInfo.windDir != null);
    let dir = null;
    if (previewing) dir = s.nextWaveInfo.windDir;
    else if (s.wind && s.wind.dir != null) dir = s.wind.dir;
    if (dir != null && dir !== this._lastCompassDir) {
      this._lastCompassDir = dir;
      drawWindCompass(this._compass, dir);
    }
    // 다음 웨이브 바람 예고 점멸(D-026-5) — 그룹 alpha 사인(재드로잉 없음, transform/alpha만).
    if (previewing) {
      this._compassGroup.alpha = 0.5 + 0.4 * Math.abs(Math.sin(_now() / COMPASS_BLINK_MS));
    } else if (this._compassGroup.alpha !== 1) {
      this._compassGroup.alpha = 1;
    }

    // 배속 활성 표시.
    const sp = this.ctx.loop ? this.ctx.loop.speed : null;
    if (sp !== this._lastSpeed) {
      this._lastSpeed = sp;
      this._speedBtns.forEach((b, i) => b.setActive(CONFIG.SPEEDS[i] === sp));
    }

    // 일시정지 라벨/활성.
    const paused = this.ctx.loop ? this.ctx.loop.paused : false;
    if (paused !== this._lastPaused) {
      this._lastPaused = paused;
      this._pauseBtn.setLabel(paused ? this.t('hud.resume') : this.t('hud.pause'));
      this._pauseBtn.setActive(paused);
    }

    // [방어 개시] — 준비 페이즈에만 노출.
    const st = s.state;
    if (st !== this._lastState) {
      this._lastState = st;
      this._startBtn.container.visible = (st === 'prep');
    }

    // 긴급 개입(§9): 충전 pip + 재충전 진행. 사용 가능 = 웨이브 페이즈 && 충전 ≥1 (D-010-13).
    const iv = s.intervention;
    if (iv) {
      const ch = Math.max(0, iv.charges | 0);
      const mx = (iv.max | 0) || INTERVENTION.MAX_CHARGES;
      const prog = (mx > ch) ? Math.max(0, Math.min(1, 1 - (iv.rechargeTicksLeft || 0) / INTERV_RECHARGE_TICKS)) : 0;
      const bucket = Math.round(prog * INTERV_PROGRESS_BUCKETS);
      // 이산 변화(충전/최대)=즉시 재드로잉 / 진행 버킷 변화=초당 2회 스로틀(D-026-5, 매 프레임 금지).
      const discreteChanged = (ch !== this._lastCharges || mx !== this._lastIntervMax);
      const bucketChanged = (bucket !== this._lastRechBucket);
      if (discreteChanged || bucketChanged) {
        const now = _now();
        if (discreteChanged || now - this._lastRingAt >= INTERV_RING_THROTTLE_MS) {
          this._lastCharges = ch;
          this._lastIntervMax = mx;
          this._lastRechBucket = bucket;
          this._lastRingAt = now;
          this._drawRing(ch, mx, prog);
        }
      }
      const en = (st === 'wave') && ch > 0;
      if (en !== this._interv.enabled) {
        this._interv.enabled = en;
        this._interv.container.eventMode = en ? 'static' : 'none';
        this._interv.container.cursor = en ? 'pointer' : 'default';
        this._drawIntervBg();
      }
    }
  }

  _drawHpBar(hp, max) {
    const g = this._hpBar;
    const w = HUD_UI.HPBAR_W;
    const h = HUD_UI.HPBAR_H;
    const frac = Math.max(0, Math.min(1, hp / (max || 1)));
    g.clear();
    g.roundRect(0, 0, w, h, HUD_UI.HPBAR_RADIUS)
      .fill({ color: PALETTE.bg, alpha: 0.8 })
      .stroke({ width: UI.STROKE, color: PALETTE.uiPrimary, alpha: 0.5, join: 'round' });
    if (frac > 0) {
      const col = frac > 0.5 ? PALETTE.firewall : (frac > 0.25 ? PALETTE.shepherd : PALETTE.warning);
      g.roundRect(0, 0, Math.max(2, w * frac), h, HUD_UI.HPBAR_RADIUS).fill({ color: col, alpha: 0.9 });
    }
  }

  // 논리 해상도 고정(1280×720) 기준 배치 — 레터박스는 캔버스 CSS가 처리.
  resize() {
    const W = CONFIG.LOGICAL_W;
    const H = CONFIG.LOGICAL_H;
    const M = HUD_UI.MARGIN;

    // 상단 바(D-026-5): bg α0.85 반투명 다크 패널 + 1px 하이라이트 보더(uiAccent 저α).
    this._topBg.clear();
    this._topBg.rect(0, 0, W, HUD_UI.TOP_H).fill({ color: PALETTE.bg, alpha: 0.85 });
    this._topBg.moveTo(0, HUD_UI.TOP_H).lineTo(W, HUD_UI.TOP_H)
      .stroke({ width: 1, color: PALETTE.uiAccent, alpha: 0.15 });
    // 하단 바 — 상단(패널 진입 모서리)에 하이라이트 보더.
    const by = H - HUD_UI.BOT_H;
    this._botBg.clear();
    this._botBg.rect(0, by, W, HUD_UI.BOT_H).fill({ color: PALETTE.bg, alpha: 0.85 });
    this._botBg.moveTo(0, by).lineTo(W, by).stroke({ width: 1, color: PALETTE.uiAccent, alpha: 0.15 });

    // 상단 요소 배치: [크레딧][웨이브] … [코어 라벨+HP바] … [나침반].
    this._creditsText.x = M;
    this._creditsText.y = (HUD_UI.TOP_H - UI.SIZE_LG) / 2 - 2;
    this._waveText.x = M + 130;
    this._waveText.y = (HUD_UI.TOP_H - UI.SIZE_MD) / 2;
    this._coreLabel.x = W / 2 - HUD_UI.HPBAR_W / 2;
    this._coreLabel.y = 6;
    this._hpBar.x = W / 2 - HUD_UI.HPBAR_W / 2;
    this._hpBar.y = HUD_UI.TOP_H - HUD_UI.HPBAR_H - 8;
    // 나침반 그룹: 우상단. 글로우/화살표는 그룹 원점(0,0), "WIND" 라벨은 링 좌측(우측 정렬).
    this._compassGroup.x = W - M - HUD_UI.COMPASS_R;
    this._compassGroup.y = HUD_UI.TOP_H / 2;
    this._windLabel.x = -(HUD_UI.COMPASS_R + HUD_UI.WIND_GAP);
    this._windLabel.y = 0;

    // 하단 요소 배치: [1x][2x][4x] [⏸] … [방어 개시].
    const btnY = by + (HUD_UI.BOT_H - CONFIG.TOUCH_MIN) / 2;
    let x = M;
    for (const b of this._speedBtns) {
      b.setPosition(x, btnY);
      x += b.w + HUD_UI.GAP;
    }
    x += HUD_UI.GAP;
    this._pauseBtn.setPosition(x, btnY);
    // 우하단 코너: [방어 개시](prep 전용) 왼편, [긴급 개입] 코너.
    const intervX = W - M - HUD_UI.INTERV_W;
    this._interv.container.x = intervX;
    this._interv.container.y = btnY;
    this._startBtn.setPosition(intervX - HUD_UI.GAP - HUD_UI.START_W, btnY);
  }
}
