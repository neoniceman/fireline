// main.js — 부트스트랩: Pixi v8 앱 생성 · 레터박스 스케일 · 게임 루프 기동 · 씬 플로우 · 세이브 배선 · 디버그 훅
// (지시서 §2.2 부트/루프 / §12.1 씬 플로우 / §14.1 저장 시점 / §15-M2·M3 통합 / 계약 B7·B8·B9·B16·B22)
// M2 정식 부트: SceneManager 구동 → titleScene → [시작] → GameView + GameSession(DEV 스테이지) 전투 루프.
// M3(T3.5): ?stage=devMut 변이 테스트 스테이지 진입(DEBUG 한정·실세이브 격리) + 디버그 시나리오 훅
//   (forceArc/forceBackdraft/grantCredits, getState 에 intervention/arcs/backdrafts 포함) — D-014-6.
// M1 디버그 부트(그리드/확산/점화)는 URL ?debug=sim 으로 보존한다(mountDebugBoot).
// M7(T7.3, D-022): 오디오 실체화(ctx.audio=AudioSystem, 첫 제스처 resume+BGM 기동) + CrazyGames SDK 배선(ctx.platform),
//   리포트 오프라인 보상 ×2 정산(onRewardDouble), runSelfTests 에 offline 스위트 편입(D-022-7). SFX 트리거·SDK 세션 신호는 gameView 경계.
// sim/vfx/core 계약(B2~B4, B7, B17)은 읽기 전용 소비. 수치는 config.js/balance.js 참조(매직 넘버 금지).
import { Application, Container, Text, Graphics } from 'pixi.js';
import { CONFIG } from './config.js';
import { CORE, CAMPAIGN } from './data/balance.js';
import { GameLoop } from './core/gameLoop.js';
import { RNG } from './core/rng.js';
import { AudioSystem } from './core/audio.js';
import { Platform } from './platform/crazygames.js';
import { SaveStore, buyUpgrade } from './core/save.js';
import { SceneManager } from './core/sceneManager.js';
import { GameSession, resolveOfflineReturn, OFFLINE_MIN_ELAPSED_SEC } from './core/session.js';
import { STAGES, selfTest as stagesSelfTest } from './data/stages.js';
import { storyFor } from './data/story.js';
import { selfTest as bossSelfTest } from './entities/boss.js';
import { selfTest as civiliansSelfTest } from './entities/civilians.js';
import { i18n } from './i18n.js';
import { TitleScene } from './scenes/titleScene.js';
import { CampaignScene } from './scenes/campaignScene.js';
import { EndlessScene } from './scenes/endlessScene.js';
import { GameView } from './scenes/gameView.js';
import { makeTestGrid, selfTest as gridSelfTest } from './sim/grid.js';
import { Wind, WIND_DIRS, selfTest as windSelfTest } from './sim/wind.js';
import { FireSim, selfTest as fireSelfTest } from './sim/fire.js';
import { selfTest as powerSelfTest } from './sim/power.js';
import { selfTest as offlineSelfTest } from './sim/offline.js';
import { bakeTerrain, FireOverlay, drawWindCompass, PALETTE } from './vfx/vectorArt.js';

// ── 씬 등록명 (titleScene/campaignScene의 GAME_SCENE='game'·CAMPAIGN_SCENE='campaign'과 일치 — 매직 문자열 회피) ──
const SCENE_TITLE = 'title';
const SCENE_GAME = 'game';
const SCENE_CAMPAIGN = 'campaign';
const SCENE_ENDLESS = 'endless';
// M6 씬(§7.4 리포트 / §8.2 도시). 파일은 ui-ux(T6.3) 산출 — 부트는 존재 시 동적 등록(부재 시 무해 폴백).
const SCENE_REPORT = 'report';
const SCENE_CITY = 'city';
// §7.3 복귀 힌트 토스트 i18n 키(D-020-6) — 인게임 복귀(visible) 시 세션당 1회. content-vfx가 사전 추가(interfaceRequests).
const HINT_CHECK_DEFENSE_KEY = 'hint.checkDefense';
// M2 통합 진입 스테이지: DEV 샌드박스(stages.js STAGES.dev). 캠페인 선택 UI는 M4(campaignScene).
const DEV_STAGE = 'dev';
// DEV 세션 결정론 시드(카메라·확산 재현). 밸런스 아님 — 부트 상수.
const DEV_SESSION_SEED = 0x5f1e;
// 캠페인 세션 결정론 시드 베이스(스테이지 id별 파생 — 재플레이 재현). 밸런스 아님 — 부트 상수.
const CAMPAIGN_SEED_BASE = 0xc0fe;
// URL 디버그 스위치 값(?debug=sim → M1 디버그 부트 보존).
const DEBUG_SIM_PARAM = 'sim';
// URL 스테이지 오버라이드 파라미터(?stage=devMut → 변이 테스트 스테이지, D-014-6). 프로덕션 UI 오염 없이 QA 진입.
const STAGE_PARAM = 'stage';
// §14.1 저장 시점: 이 종류의 로그(배치/업그레이드/판매)에서 세이브 트리거.
const SAVE_ON_LOG_KINDS = new Set(['place', 'upgrade', 'sell']);

// ── 디버그 부트 상수 (M1 스캐폴드 전용 — 프로덕션 HUD는 ui/hud.js 소관) ──
// 오버레이 레이아웃 수치는 밸런스/엔진 상수가 아닌 디버그 표시 지오메트리이므로 여기 명명 집약.
const DEBUG_UI = Object.freeze({
  FONT: 'monospace',
  FONT_SIZE: 14,
  LINE_HEIGHT: 18,
  PAD: 12,
  COMPASS_MARGIN: 40, // 화면 우상단 나침반 중심 여백 (링 반경 = TILE×0.5 = 20)
});
// 확산 재현성용 고정 시드 (디버그 부트는 카메라·세션 없음 — 결정론적).
const DEBUG_FIRE_SEED = 20260704;
// 초기 바람 = 동풍(E). 인덱스는 이름으로 해석해 매직 넘버 회피 (B3 WIND_DIRS 규약).
const EAST_DIR = WIND_DIRS.findIndex((d) => d.name === 'E');

// ═══════════════════════════════════════════════════════════════════
//  자가 테스트 (부작용 없음) — 디버그 훅 runSelfTests()로 노출.
//  sim 3모듈(grid/wind/fire) selfTest 일괄 + RNG 결정성 → {pass, fail, details}.
// ═══════════════════════════════════════════════════════════════════

// RNG 결정성/정수 경계 (core/rng.js B1) — sim selfTest와 동일한 suite 형태로 반환.
function rngSelfTest() {
  const checks = [];
  const ok = (name, cond, msg = '') =>
    checks.push({ name, ok: !!cond, msg: cond ? '' : (msg || 'assert failed') });

  const a = new RNG(12345);
  const b = new RNG(12345);
  ok('rng.deterministic', [0, 1, 2, 3, 4, 5, 6, 7].every(() => a.next() === b.next()));

  const r = new RNG(7);
  let intOk = true;
  for (let i = 0; i < 500; i++) {
    const v = r.int(1, 6);
    if (v < 1 || v > 6 || v !== Math.floor(v)) intOk = false;
  }
  ok('rng.int.bounds', intOk);

  const failed = checks.filter((c) => !c.ok);
  return { name: 'rng', passed: checks.length - failed.length, failed: failed.length, checks };
}

function runSelfTests() {
  // sim 5모듈(grid/wind/fire/power/offline) + rng + 엔티티/데이터(boss/civilians/stages).
  //   boss/civilians/stages 편입은 D-017-9(M5 이월). offline 편입은 D-022-7(M6-N1, T7.3).
  const suites = [
    rngSelfTest(), gridSelfTest(), windSelfTest(), fireSelfTest(), powerSelfTest(),
    bossSelfTest(), civiliansSelfTest(), stagesSelfTest(), offlineSelfTest(),
  ];
  let pass = 0;
  let fail = 0;
  const details = suites.map((s) => {
    pass += s.passed;
    fail += s.failed;
    return {
      suite: s.name,
      pass: s.passed,
      fail: s.failed,
      failures: s.checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.msg}`),
    };
  });
  return { pass, fail, details };
}

// ═══════════════════════════════════════════════════════════════════
//  저장 배선 (§14.1 저장 시점) — 세션 스냅샷을 endless 블록에 기록 후 localStorage 저장.
//  Pixi 비의존(세이브/세션/i18n만) — 헤드리스 자가 테스트가 직접 소비.
// ═══════════════════════════════════════════════════════════════════

// 캠페인 정식 스테이지 여부(§1.3 CAMPAIGN.ORDER). 캠페인은 프로덕션 기능 → DEBUG 게이팅 없음.
function isCampaignStage(key) { return !!key && CAMPAIGN.ORDER.includes(key); }

// 스테이지 id → 결정론 시드(재플레이 재현). base ^ 문자열 해시(uint32). 밸런스 아님 — 부트 파생값.
function campaignSeed(stageKey) {
  let h = CAMPAIGN_SEED_BASE >>> 0;
  for (let i = 0; i < stageKey.length; i++) h = (Math.imul(h, 31) + stageKey.charCodeAt(i)) >>> 0;
  return h >>> 0;
}

// resolveEntryParams(§12.1 이어하기): {resume:true}이고 캠페인 진행 중이면 현재 스테이지로 진입(campaign.current).
//   캠페인 미진행(신규) + 활성 endless 세션이면 파라미터 그대로(DEV/endless 복원 경로 보존).
export function resolveEntryParams(ctx, params) {
  const p = Object.assign({}, params);
  const data = ctx && ctx.save && ctx.save.data;
  if (p.resume && !p.stage && data && data.campaign) {
    const cleared = Array.isArray(data.campaign.cleared) ? data.campaign.cleared : [];
    const cur = data.campaign.current;
    if (cleared.length > 0 && isCampaignStage(cur)) { p.stage = cur; p.mode = 'campaign'; }
  }
  return p;
}

// resolveStageKey: 진입 스테이지 키 결정. params.stage 또는 URL ?stage= 를 STAGES 키로 검증한다.
//   캠페인 스테이지(§1.3)는 무조건 허용. 그 외 기본은 DEV_STAGE. 디버그 오버라이드(devMut 등)는
//   알려진 STAGES 키 + CONFIG.DEBUG 빌드에서만 허용(프로덕션 URL 조작 차단, D-014-6).
export function resolveStageKey(params) {
  const p = resolveEntryParams(null, params); // ctx 없이도 params.stage 우선(캠페인 재진입은 상위서 주입)
  let key = (p && p.stage) || null;
  if (!key && typeof window !== 'undefined' && window.location) {
    try { key = new URLSearchParams(window.location.search).get(STAGE_PARAM) || null; } catch (e) { key = null; }
  }
  if (isCampaignStage(key)) return key;
  if (!key || key === DEV_STAGE) return DEV_STAGE;
  if (CONFIG.DEBUG && Object.prototype.hasOwnProperty.call(STAGES, key)) return key;
  return DEV_STAGE;
}

// 디버그 오버라이드 스테이지 여부(DEV_STAGE도 캠페인도 아님). true면 실세이브 배선/영속에서 격리(D-014-6).
function isDebugStageKey(key) { return key !== DEV_STAGE && !isCampaignStage(key); }

// buildSessionForGame: 캠페인 스테이지=신규 캠페인 세션(진행은 save.campaign) / [시작]=DEV 세션 /
//   {resume:true}=endless 블록 복원(§14.1) / ?stage= 디버그 오버라이드=항상 신규(실세이브 격리).
export function buildSessionForGame(ctx, params) {
  const p = resolveEntryParams(ctx, params);
  const stageKey = resolveStageKey(p);
  const stageDef = STAGES[stageKey];
  const data = (ctx.save && ctx.save.data) ? ctx.save.data : null;
  const upgrades = (data && data.meta) ? data.meta.upgrades : null;

  // 캠페인 정식 스테이지: 항상 신규 세션(진행은 save.campaign — endless 블록 미사용, §14.1 불변).
  if (isCampaignStage(stageKey)) {
    return new GameSession({ mode: 'campaign', stageDef, seed: campaignSeed(stageKey), save: data, upgrades });
  }

  const debugStage = isDebugStageKey(stageKey);
  const resumable = !debugStage && !!(p && p.resume && data && data.endless && data.endless.active);
  if (resumable) {
    return GameSession.restore(data, { stageDef, mode: 'campaign', upgrades });
  }
  return new GameSession({ mode: 'campaign', stageDef, seed: DEV_SESSION_SEED, save: data, upgrades });
}

// persistSession: 세션 스냅샷을 §14.1 endless 블록에 기록 후 save.save()(localStorage + lastSeen).
export function persistSession(ctx, session) {
  const store = ctx.save;
  if (!store || !store.data || !session) return false;
  store.data.endless = session.serialize();
  return store.save();
}

// attachSaveWiring: 저장 시점 3개(웨이브 종료 · 배치/업그레이드/판매 · 승패)를 세션 훅에 배선.
// (씬 전환 · visibilitychange 저장은 boot의 씬 컨트롤러/문서 리스너가 담당.)
// 기존 훅이 있으면 체이닝(파괴적 덮어쓰기 금지 — 계약 B16 hooks 형태 유지).
export function attachSaveWiring(ctx, session) {
  const prev = session.hooks || {};
  session.hooks = Object.assign({}, prev, {
    onWaveClear: (stats) => {
      if (prev.onWaveClear) prev.onWaveClear(stats);
      persistSession(ctx, session);
    },
    onLog: (entry) => {
      if (prev.onLog) prev.onLog(entry);
      if (entry && SAVE_ON_LOG_KINDS.has(entry.kind)) persistSession(ctx, session);
    },
    onVictory: () => {
      if (prev.onVictory) prev.onVictory();
      persistSession(ctx, session);
    },
    onDefeat: () => {
      if (prev.onDefeat) prev.onDefeat();
      persistSession(ctx, session);
    },
  });
  return session;
}

// persistCampaign: 캠페인 진행 저장(§12.1/§14.1). 세션이 save.data.campaign을 직접 갱신(_advanceCampaign) →
//   save.save()만 호출(endless 블록 미침범 — 엔드리스 세이브 보존). 캠페인은 중간 저장 슬롯 없음(스키마 불변).
export function persistCampaign(ctx) {
  const store = ctx && ctx.save;
  if (!store || !store.data) return false;
  return store.save();
}

// attachCampaignWiring(D-016-8): 캠페인 세션 훅 배선.
//   · 스토리 로그(§14.3): start=로드 직후 / end=victory 직후 → gameView.logToast(계약 B19).
//   · victory → end 로그 후 캠페인 씬 복귀(다음 스테이지 해금 반영) / defeat → 재도전(캠페인 복귀, 스테이지 미클리어 유지).
//   · 보스 페이즈 전이·격파 관제 로그(§6). 저장 시점(§14.1)=웨이브 종료/승패 → persistCampaign.
//   기존 훅(prev)은 체이닝 보존(파괴적 덮어쓰기 금지 — 계약 B16 hooks 형태 유지).
export function attachCampaignWiring(ctx, session, gameView, deferNav) {
  const prev = session.hooks || {};
  const toast = gameView && gameView.logToast;
  const backToCampaign = () => { if (typeof deferNav === 'function') deferNav(SCENE_CAMPAIGN); };
  const pushBlock = (lines, onDone) => {
    if (toast && lines && lines.length) toast.push({ lines, onDone });
    else if (onDone) onDone();
  };
  const pushHint = (key) => { if (toast) toast.push({ key }); };

  session.hooks = Object.assign({}, prev, {
    // 스토리 트리거(D-016-8): storyFor(id,when) → 로그 블록(2~4줄, ko/en 자동). end 후 캠페인 복귀.
    onStoryPoint: (id, when) => {
      if (prev.onStoryPoint) prev.onStoryPoint(id, when);
      const lines = storyFor(id, when);
      if (when === 'end') pushBlock(lines, backToCampaign);  // §14.3 end(5-1 엔딩·엔드리스 해금 라인 포함)
      else pushBlock(lines, null);                           // §14.3 start
    },
    onWaveClear: (stats) => { if (prev.onWaveClear) prev.onWaveClear(stats); persistCampaign(ctx); },
    onVictory: () => { if (prev.onVictory) prev.onVictory(); persistCampaign(ctx); },
    onDefeat: () => {
      if (prev.onDefeat) prev.onDefeat();
      persistCampaign(ctx);
      if (toast) toast.push({ key: 'result.defeat', onDone: backToCampaign });
      else backToCampaign();
    },
    // 보스 렌더/HP/페이즈 라벨은 gameView가 s.boss 폴링(계약 B17). 여기선 전이/격파 관제 로그만 보강(§6).
    onBossPhase: (phase) => {
      if (prev.onBossPhase) prev.onBossPhase(phase);
      if (phase >= 2) pushHint(phase === 2 ? 'boss.phase2' : 'boss.phase3');
    },
    onBossDefeated: () => { if (prev.onBossDefeated) prev.onBossDefeated(); pushHint('boss.defeated'); },
  });
  return session;
}

// ═══════════════════════════════════════════════════════════════════
//  M6 오프라인 복귀 플로우(§7·§12.1, D-020-1/7) + M6 씬 동적 등록(§7.4·§8.2).
// ═══════════════════════════════════════════════════════════════════

// simulateOffline(계약 B6, sim/offline.js) 로더 — T6.1(sim-core) 병렬 산출. 미착지 시 null(오프라인 이벤트 비발생, 무해).
//   동적 import로 부트 그래프에서 하드 의존 제거(파일 부재 = graceful skip). 1회 로드 후 캐시.
let _simulateOfflineFn = undefined;
async function loadSimulateOffline() {
  if (_simulateOfflineFn !== undefined) return _simulateOfflineFn;
  try {
    const mod = await import('./sim/offline.js');
    _simulateOfflineFn = (mod && typeof mod.simulateOffline === 'function') ? mod.simulateOffline : null;
  } catch (e) {
    _simulateOfflineFn = null;      // 파일 미착지/로드 실패 → 오프라인 이벤트 없음
  }
  return _simulateOfflineFn;
}

// runOfflineReturn(§7.2/§12.1/D-020): 엔드리스 활성 && 경과 ≥임계 → 오프라인 시뮬 실행 + 결과 반영 + 저장(lastSeen 소비).
//   반환 {event, report?}. event=true면 부트가 reportScene 강제 표시(§12.1). 결과 해석은 session.resolveOfflineReturn(테스트 공유).
export async function runOfflineReturn(deps) {
  const { save, simulate } = deps;
  if (!save || !save.data) return { event: false, reason: 'no_save' };
  const data = save.data;
  // 저비용 사전 게이트(§7.1/D-020-1): 활성 엔드리스 && 경과 ≥임계일 때만 시뮬레이터 로드(불필요 동적 import 회피).
  if (!(data.endless && data.endless.active)) return { event: false, reason: 'no_active_session' };
  if (save.offlineElapsedSec() < OFFLINE_MIN_ELAPSED_SEC) return { event: false, reason: 'too_soon' };
  const sim = (typeof simulate === 'function') ? simulate : await loadSimulateOffline();
  const res = resolveOfflineReturn(data, save.offlineElapsedSec(), sim);
  if (res.event) {
    data.lastSeen = Date.now();        // 경과 소비(재적용 방지) — save.save()도 재스탬프하나 명시적 확정
    save.save();                       // stats.offlineEvents/크레딧/RF/burnedTiles 영속
  }
  return res;
}

// reportSceneParams(T6.5 경계 계약): resolveOfflineReturn.report(§7.4 buildOfflineReport 페이로드) →
//   reportScene.show(params) 계약 {result, elapsedSec}로 매핑. reportScene은 params.result에서 outcome/credits/rf/events를,
//   elapsedSec에서 부재 시간(정확)을 읽는다(elapsedSec 미제공 시 result.hours로 파생 — 분 손실 방지 위해 명시 전달).
export function reportSceneParams(report) {
  if (!report || typeof report !== 'object') return { result: null };
  return { result: report, elapsedSec: report.elapsedSec };
}

// applyRewardDouble(§13 (a) / D-022-3): 리워드 광고 시청 성공 시 오프라인 방어 보상을 1회 더 반영(×2 총액).
//   최초 오프라인 정산(applyOfflineOutcome)이 이미 credits/rf 를 1회 지급 → 여기서 동일 금액을 재지급 후 저장.
//   반환 = 표시용 갱신 리포트(credits/rf 두 배). 붕괴(collapsed)는 방어 보상 0 → 호출측이 게이팅(무배선).
export function applyRewardDouble(ctx, report) {
  const store = ctx && ctx.save;
  if (!store || !store.data || !report) return report;
  // 최초 오프라인 정산이 지급한 것과 동일 금액(원값)을 재지급 → 정확히 ×2(반올림 불일치 방지).
  const extraCredits = (Number.isFinite(report.credits) && report.credits > 0) ? report.credits : 0;
  const extraRf = (Number.isFinite(report.rf) && report.rf > 0) ? report.rf : 0;
  if (store.data.endless && extraCredits > 0) store.data.endless.credits = (store.data.endless.credits || 0) + extraCredits;
  if (store.data.meta && extraRf > 0) store.data.meta.rf = (store.data.meta.rf || 0) + extraRf;
  if (typeof store.save === 'function') store.save();       // §14.1 리포트 보상 저장 시점
  return Object.assign({}, report, { credits: (report.credits || 0) + extraCredits, rf: (report.rf || 0) + extraRf });
}

// reportParamsWithReward: reportScene 진입 파라미터에 onRewardDouble 콜백을 부착(비붕괴 리포트만 — 방어 보상 존재 시).
//   reportScene 은 리워드 광고 성공 시 onRewardDouble() 을 1회 호출(_rewarded 게이트) → 갱신 리포트로 표시 재계산.
function reportParamsWithReward(ctx, report) {
  const params = reportSceneParams(report);
  if (report && !report.collapsed) params.onRewardDouble = () => applyRewardDouble(ctx, report);
  return params;
}

// registerM6Scenes: reportScene/cityScene(ui-ux T6.3)가 존재하면 동적 import 후 등록. 부재 시 조용히 스킵(폴백=title).
//   반환 {report:bool, city:bool} — 등록 성공 여부(초기 씬 분기·타이틀 [도시] 게이팅 참조).
async function registerM6Scenes(ctx, scenes, gameView, glue) {
  const out = { report: false, city: false };
  try {
    const mod = await import('./scenes/reportScene.js');
    if (mod && mod.ReportScene) {
      const scene = new mod.ReportScene(ctx, glue);
      if (scene.container) ctx.app.stage.addChild(scene.container);
      if (scene.container) scene.container.visible = false;
      scenes.register(SCENE_REPORT, scene);
      out.report = true;
    }
  } catch (e) { /* reportScene 미착지 — 폴백 */ }
  try {
    const mod = await import('./scenes/cityScene.js');
    if (mod && mod.CityScene) {
      const scene = new mod.CityScene(ctx, glue);
      if (scene.container) ctx.app.stage.addChild(scene.container);
      if (scene.container) scene.container.visible = false;
      scenes.register(SCENE_CITY, scene);
      out.city = true;
    }
  } catch (e) { /* cityScene 미착지 — 폴백 */ }
  return out;
}

// ═══════════════════════════════════════════════════════════════════
//  디버그 훅 (계약 B22) — main.js 조립. getState는 씬/웨이브/크레딧/코어HP 포함(qa-smoke 규약).
//  Pixi 비의존 — 헤드리스 자가 테스트가 직접 소비.
// ═══════════════════════════════════════════════════════════════════
export function buildDebugApi(deps) {
  const { getSession, scenes, loop, save } = deps;
  return {
    getState() {
      const s = getSession();
      const stageDef = s ? s.stageDef : null;
      const waveTotal = (stageDef && Array.isArray(stageDef.waves)) ? stageDef.waves.length : null;
      return {
        booted: true,
        scene: scenes ? scenes.current : null,
        now: loop ? loop.now : 0,
        speed: loop ? loop.speed : null,
        paused: loop ? loop.paused : false,
        state: s ? s.state : null,
        wave: s ? s.wave : null,
        waveTotal,
        credits: s ? s.credits : null,
        coreHp: s ? s.coreHp : null,
        coreMax: CORE.HP,
        windDir: (s && s.wind) ? s.wind.dir : null,
        wind: (s && s.wind) ? WIND_DIRS[s.wind.dir].name : null,
        burning: (s && s.fireSim) ? s.fireSim.burningCount : null,
        nodesTotal: s ? s.nodes.length : null,
        nodesAlive: s ? s.nodes.filter((n) => n.alive).length : null,
        // 변이/개입 상태(D-014-6 QA): 긴급 개입 충전 · 예약 아크 · 잠복 백드래프트.
        intervention: (s && s.intervention)
          ? { charges: s.intervention.charges, max: s.intervention.max, rechargeTicksLeft: s.intervention.rechargeTicksLeft }
          : null,
        arcs: (s && typeof s.pendingArcs === 'function')
          ? s.pendingArcs().map((a) => ({ fromHub: a.fromHub, toHub: a.toHub, ticksLeft: a.ticksLeft }))
          : null,
        backdrafts: s
          ? s.nodes.filter((n) => n.latent).map((n) => ({ x: n.x, y: n.y, ticksLeft: n.latentTicksLeft, warning: !!n.warning }))
          : null,
        // 프레스티지/도시 상태(M6 QA — D-020 3분기·도시 티어 검증): 세션 무관하게 세이브 meta에서 직접 노출.
        meta: (save && save.data && save.data.meta)
          ? {
            rf: save.data.meta.rf || 0,
            cityTier: save.data.meta.cityTier || 0,
            totalPrestige: save.data.meta.totalPrestige || 0,
            bestWave: save.data.meta.bestWave || 0,
          }
          : null,
      };
    },
    igniteTile(x, y) {
      const s = getSession();
      if (s && s.fireSim && typeof s.fireSim.ignite === 'function') { s.fireSim.ignite(x, y); return true; }
      return false;
    },
    // 아크 강제(D-014-6): 임의 허브(hubIdx, 기본 0) 타일을 발화 → 다음 tick의 fireSim.onHubIgnited가
    //   아크를 예약(변이 arc 활성·웨이브 페이즈 전제). QA 재현용.
    forceArc(hubIdx = 0) {
      const s = getSession();
      if (!s || !s.powerGrid || !Array.isArray(s.powerGrid.hubs)) return false;
      const h = s.powerGrid.hubs[hubIdx | 0];
      if (!h || !s.fireSim || typeof s.fireSim.ignite !== 'function') return false;
      s.fireSim.ignite(h.x, h.y);           // 기본 heat 100(≥IGNITION) — 허브 연소 래치 유도
      return true;
    },
    // 백드래프트 강제(D-014-6): 다음 화점 처치를 100% 잠복으로. QA 재현용.
    forceBackdraft() {
      const s = getSession();
      if (!s || typeof s.debugForceNextBackdraft !== 'function') return false;
      return s.debugForceNextBackdraft();
    },
    // 크레딧 지급(D-014-6): QA용 즉시 크레딧 부여 → 갱신 총액 반환(세션 없으면 false).
    grantCredits(n) {
      const s = getSession();
      if (!s) return false;
      const amt = Number(n);
      if (!Number.isFinite(amt)) return false;
      s.credits += Math.trunc(amt);
      return s.credits;
    },
    // RF 지급(M6 QA — 도시 구매 흐름 검증 보조): 세이브 meta.rf에 즉시 가산 후 영속 → 갱신 잔액 반환(세이브 없으면 false).
    //   프로덕션 아님(디버그 훅, D-003) — cityScene 구매/티어 상승 경로를 세션 없이도 재현하기 위한 장부 조작.
    grantRf(n) {
      if (!save || !save.data || !save.data.meta) return false;
      const amt = Number(n);
      if (!Number.isFinite(amt)) return false;
      save.data.meta.rf = (save.data.meta.rf || 0) + Math.trunc(amt);
      if (typeof save.save === 'function') save.save();
      return save.data.meta.rf;
    },
    // 캠페인 임의 진입(QA — D-003 상시 노출). 스테이지 id로 game 씬 로드. 알 수 없는 id 거부.
    //   프로덕션 아님(디버그 훅) — 잠금 게이팅 우회는 QA 용도(실플레이 게이팅은 campaignScene이 강제).
    loadStage(id) {
      if (!scenes || typeof scenes.switchTo !== 'function') return false;
      if (!Object.prototype.hasOwnProperty.call(STAGES, id)) return false;
      Promise.resolve(scenes.switchTo(SCENE_GAME, { stage: id, mode: 'campaign' })).catch(() => {});
      return true;
    },
    // 현재 웨이브 강제 클리어(QA 연속 클리어 흐름 검증 보조 — 치트). prep면 먼저 개시.
    //   ⚠ '치트 없이 클리어 가능' 밸런스 검증은 실배치 시뮬(qa-integration) 소관 — 이는 씬/진행 흐름 검증용.
    winWave() {
      const s = getSession();
      if (!s) return false;
      if (s.state === 'prep' && typeof s.startWave === 'function') s.startWave();
      if (s.state !== 'wave') return false;
      for (const n of s.nodes) { n.hp = 0; n.alive = false; n.latent = false; n.latentTicksLeft = 0; n.warning = false; }
      if (s.boss && s.boss.alive && typeof s.boss.damage === 'function') s.boss.damage(s.boss.hp);
      if (s.fireSim && typeof s.fireSim.clearAllHeat === 'function') s.fireSim.clearAllHeat();
      s.tick(); // 사망 정산 + 승패 판정 → prep(다음 웨이브) 또는 victory 전이
      return s.state;
    },
    // 웨이브 점프(QA — 주 용도 M5 엔드리스). 준비 페이즈에서만, 스테이지 웨이브 범위 내.
    skipToWave(n) {
      const s = getSession();
      if (!s || s.state !== 'prep') return false;
      const total = (s.stageDef && Array.isArray(s.stageDef.waves)) ? s.stageDef.waves.length : Infinity;
      if (!(n >= 1) || n > total) return false;
      s.wave = n - 1;                       // 다음 startWave가 웨이브 n을 스폰
      if (typeof s._enterPrep === 'function') s._enterPrep(); // 사전 공지(바람·화점 수) 재도출
      return true;
    },
    // 오프라인 분기 재현(M6 QA) — lastSeen 강제(인메모리). save.save()가 lastSeen=now로 재스탬프하므로
    // 여기서 저장하지 않는다. offlineElapsedSec()는 라이브 data.lastSeen을 읽으므로 인메모리로 충분.
    // 사용: setLastSeen(pastTs) 후 replayOffline() → 복귀 플로우 재실행(3분기 재현, qa-smoke §5).
    setLastSeen(tsMs) {
      if (save && save.data) { save.data.lastSeen = tsMs; return true; }
      return false;
    },
    // replayOffline: 부트에서 실체 배선(runOfflineReturn 클로저). 부트 전/디버그 sim 폴백은 no-op.
    replayOffline() { return { event: false, reason: 'not_booted' }; },
    runSelfTests() { return runSelfTests(); },
    session() { return getSession(); },
  };
}

// makeGameScene: 인게임 씬 컨트롤러(부트 글루). GameView(D-007)를 감싸 세션 생성/복원·훅 배선·저장을
//   씬 진입/이탈에 연결한다. 진입 종류 3분기:
//   · 캠페인 스테이지(§1.3): attachCampaignWiring(스토리/보스/복귀) + 진행 저장(persistCampaign) + emitStoryStart.
//   · DEV/endless: attachSaveWiring(endless 블록) — M2/M3 흐름 유지.
//   · 디버그 오버라이드(devMut 등): 세이브 훅 미배선(실세이브 격리, D-014-6).
//   onSession(session, persistFn): 활성 세션·저장함수를 부트에 통지(visibilitychange·디버그 훅 참조).
function makeGameScene(ctx, gameView, onSession, deferNav) {
  let persistFn = null;
  return {
    init(c) { gameView.init(c); },
    async show(params) {
      const p = resolveEntryParams(ctx, params);
      const stageKey = resolveStageKey(p);
      const campaign = isCampaignStage(stageKey);
      const debugStage = isDebugStageKey(stageKey);
      const session = buildSessionForGame(ctx, p);

      if (campaign) {
        attachCampaignWiring(ctx, session, gameView, deferNav);
        persistFn = () => persistCampaign(ctx);
      } else if (!debugStage) {
        attachSaveWiring(ctx, session);
        persistFn = () => persistSession(ctx, session);
      } else {
        persistFn = null;                    // 디버그 스테이지: 훅 미배선(오염 방지)
      }
      onSession(session, persistFn);
      if (persistFn) persistFn();            // 씬 진입 = 씬 전환 저장 시점(§14.1)
      await gameView.show({ session });       // GameView 세션 주입 렌더 조립(load → logToast.clear)
      // 스토리 start(D-016-8): 훅 배선 + 렌더 조립 이후 1회 발화 → onStoryPoint(id,'start') → 로그 토스트.
      if (campaign && typeof session.emitStoryStart === 'function') session.emitStoryStart();
    },
    hide() {
      const s = gameView.session;
      if (s && persistFn) persistFn();        // 씬 이탈 = 씬 전환 저장 시점(§14.1)
      gameView.hide();
    },
    tick() { gameView.tick(); },
    render(dtMS) { gameView.render(dtMS); },
    resize() { gameView.resize(); },
  };
}

// ═══════════════════════════════════════════════════════════════════
//  M1 디버그 씬 마운트: 그리드 렌더 + 확산 시뮬 + 입력/오버레이 배선 (?debug=sim).
//  ctx = { app, world, ui, loop }. 반환 객체는 디버그 훅이 소비.
// ═══════════════════════════════════════════════════════════════════
export function mountDebugBoot(ctx) {
  const { app, world, ui, loop } = ctx;

  // ── 1) 그리드 + 지형 베이크(§2.3 1장 Sprite) + 불 오버레이(텍스처 스왑) ──
  const { grid } = makeTestGrid();
  const terrain = bakeTerrain(app, grid);
  const fireOverlay = new FireOverlay(app, grid);
  world.addChild(terrain);
  world.addChild(fireOverlay.container);

  // 디버그 부트는 카메라 없음 — 그리드(w×h 타일)를 논리 캔버스 중앙에 정렬.
  world.x = Math.round((CONFIG.LOGICAL_W - grid.w * CONFIG.TILE) / 2);
  world.y = Math.round((CONFIG.LOGICAL_H - grid.h * CONFIG.TILE) / 2);

  // ── 2) 바람(E) + 고정 시드 RNG + 확산 시뮬 (B3/B4 소비) ──
  const wind = new Wind(EAST_DIR);
  const rng = new RNG(DEBUG_FIRE_SEED);
  const fireSim = new FireSim(grid, wind, rng);

  // ── 3) 디버그 오버레이: Text 1개 재사용 + 바람 나침반 (ui = 화면 고정) ──
  const debugText = new Text({
    text: '',
    style: {
      fontFamily: DEBUG_UI.FONT,
      fontSize: DEBUG_UI.FONT_SIZE,
      lineHeight: DEBUG_UI.LINE_HEIGHT,
      fill: PALETTE.uiAccent,
    },
  });
  debugText.x = DEBUG_UI.PAD;
  debugText.y = DEBUG_UI.PAD;

  const compass = new Graphics();
  compass.x = CONFIG.LOGICAL_W - DEBUG_UI.COMPASS_MARGIN;
  compass.y = DEBUG_UI.COMPASS_MARGIN;

  ui.addChild(debugText);
  ui.addChild(compass);

  // ── 4) 점화 헬퍼: 클릭/디버그 훅 공용. 전소·경계는 무점화(false). ──
  function igniteAt(x, y) {
    if (!grid.inBounds(x, y)) return false;
    if (grid.burned[grid.idx(x, y)]) return false;
    fireSim.ignite(x, y); // B4: heat=100 강제
    return true;
  }

  // 화면 좌표(clientX/Y) → 타일. CSS 레터박스 스케일 + world 중앙 오프셋 역변환.
  function screenToTile(clientX, clientY) {
    const rect = app.canvas.getBoundingClientRect();
    const lx = ((clientX - rect.left) / rect.width) * CONFIG.LOGICAL_W;
    const ly = ((clientY - rect.top) / rect.height) * CONFIG.LOGICAL_H;
    return {
      tx: Math.floor((lx - world.x) / CONFIG.TILE),
      ty: Math.floor((ly - world.y) / CONFIG.TILE),
    };
  }

  // ── 5) 입력(디버그 전용 — 정식 input.js는 GameView가 사용) ──
  if (typeof window !== 'undefined') {
    // 캔버스 클릭 → 해당 타일 점화.
    app.canvas.addEventListener('pointerdown', (e) => {
      const { tx, ty } = screenToTile(e.clientX, e.clientY);
      igniteAt(tx, ty);
    });

    // 키보드: W=바람 8방위 회전 / Space=일시정지 토글 / 1·2·4=배속.
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return; // 키 홀드 반복 무시(바람 폭주 방지)
      switch (e.code) {
        case 'KeyW':
          wind.set(wind.dir + 1);
          break;
        case 'Space':
          e.preventDefault(); // 페이지 스크롤 차단
          loop.setPaused(!loop.paused);
          break;
        case 'Digit1':
          loop.setSpeed(CONFIG.SPEEDS[0]);
          break;
        case 'Digit2':
          loop.setSpeed(CONFIG.SPEEDS[1]);
          break;
        case 'Digit4':
          loop.setSpeed(CONFIG.SPEEDS[2]);
          break;
        default:
          break;
      }
    });
  }

  // ── 6) 루프 배선: tick=확산 1스텝(배속은 GameLoop가 반복), render=오버레이+HUD 갱신 ──
  loop.setTickHandler(() => {
    fireSim.tick();
  });

  let lastCompassDir = -1;
  loop.setRenderHandler(() => {
    fireOverlay.update(fireSim); // heat 구간→텍스처 스왑(디프 기반, no-op 안전)
    if (wind.dir !== lastCompassDir) {
      drawWindCompass(compass, wind.dir); // 방위 변경 시에만 재드로잉
      lastCompassDir = wind.dir;
    }
    const dir = WIND_DIRS[wind.dir];
    debugText.text =
      `WIND ${dir.name} (${wind.dir})   BURNING ${fireSim.burningCount}   ` +
      `TICK ${loop.now}   SPEED x${loop.speed}${loop.paused ? '   [PAUSED]' : ''}\n` +
      `click=ignite   W=wind   space=pause   1/2/4=speed`;
  });

  return { grid, wind, rng, fireSim, terrain, fireOverlay, igniteAt };
}

// 논리 1280×720 캔버스를 종횡비 유지 레터박스로 CSS 스케일(중앙 정렬은 body flex가 담당).
function fitLetterbox(app) {
  if (typeof window === 'undefined') return;
  const scale = Math.min(window.innerWidth / CONFIG.LOGICAL_W, window.innerHeight / CONFIG.LOGICAL_H);
  const cssW = Math.max(1, Math.round(CONFIG.LOGICAL_W * scale));
  const cssH = Math.max(1, Math.round(CONFIG.LOGICAL_H * scale));
  app.canvas.style.width = `${cssW}px`;
  app.canvas.style.height = `${cssH}px`;
}

// ?debug=sim → M1 디버그 부트 경로(D-003 상시 노출 유지, 정식 부트와 분기).
function isDebugSimMode() {
  if (typeof window === 'undefined' || !window.location) return false;
  try {
    return new URLSearchParams(window.location.search).get('debug') === DEBUG_SIM_PARAM;
  } catch (e) {
    return false;
  }
}

// Pixi 앱 생성 + 캔버스 마운트 (양 부트 경로 공용).
async function createApp() {
  const app = new Application();
  await app.init({
    width: CONFIG.LOGICAL_W,
    height: CONFIG.LOGICAL_H,
    // 배경색은 index.html의 #0a0e17(레터박스 포함) — 캔버스는 투명으로 두어 JS 매직 컬러를 피한다.
    backgroundAlpha: 0,
    antialias: true,
    autoDensity: true,
    resolution: (typeof window !== 'undefined' && window.devicePixelRatio) || 1,
  });
  if (typeof document !== 'undefined') {
    const mount = document.getElementById('app') || document.body;
    mount.appendChild(app.canvas);
  }
  fitLetterbox(app);
  return app;
}

// ═══════════════════════════════════════════════════════════════════
//  디버그 부트(?debug=sim): M1 sim 씬 + M1 형태 디버그 훅(세션 없음).
// ═══════════════════════════════════════════════════════════════════
async function bootDebugSim() {
  const app = await createApp();
  const world = new Container();
  const ui = new Container();
  world.label = 'world';
  ui.label = 'ui';
  app.stage.addChild(world, ui);
  if (typeof window !== 'undefined') window.addEventListener('resize', () => fitLetterbox(app));

  const loop = new GameLoop(app);
  const ctx = { app, world, ui, loop };
  const debug = mountDebugBoot(ctx);
  loop.start();

  if (typeof window !== 'undefined') {
    window.__FIRELINE_DEBUG = {
      getState: () => ({
        booted: true,
        scene: 'debug-sim',
        now: loop.now,
        speed: loop.speed,
        paused: loop.paused,
        windDir: debug.wind.dir,
        wind: WIND_DIRS[debug.wind.dir].name,
        burning: debug.fireSim.burningCount,
      }),
      igniteTile: (x, y) => debug.igniteAt(x, y),
      skipToWave: () => false, // 디버그 sim에는 웨이브 없음
      setLastSeen: () => false,
      replayOffline: () => ({ event: false, reason: 'debug_sim' }), // 세션/세이브 없음 — API 대칭 no-op
      forceArc: () => false,      // 세션 없음(디버그 sim) — API 대칭 no-op
      forceBackdraft: () => false,
      grantCredits: () => false,
      grantRf: () => false,       // 세이브 없음(디버그 sim) — API 대칭 no-op
      loadStage: () => false,     // 디버그 sim에는 씬 매니저 없음
      winWave: () => false,
      runSelfTests: () => runSelfTests(),
      session: () => null,
    };
  }
  return ctx;
}

// ═══════════════════════════════════════════════════════════════════
//  정식 부트: SaveStore → SceneManager → titleScene/GameView 등록 → title 기동.
//  ctx = { app, scenes, save, audio, i18n, loop, platform, debug } (계약 B8).
// ═══════════════════════════════════════════════════════════════════
async function bootGame() {
  const app = await createApp();
  const loop = new GameLoop(app);

  // ── 세이브 로드 + 언어 적용(§14.1 settings.lang) ──
  const save = new SaveStore();
  save.load();
  i18n.setLang((save.data.settings && save.data.settings.lang) || i18n.lang);

  // ── 오디오(§11/D-022-2): 부팅 시 생성(컨텍스트 suspended), 저장된 뮤트 상태 즉시 반영. resume/BGM은 첫 제스처. ──
  const audio = new AudioSystem();
  audio.setMute(!!(save.data.settings && save.data.settings.mute));

  // ── 플랫폼(§13/D-022): CrazyGames SDK 래퍼. init 은 항상 resolve(SDK 부재=sdkAvailable false, 전 경로 no-op). ──
  await Platform.init();

  // 공유 컨텍스트(계약 B8). SceneManager 생성자가 ctx.scenes를 주입한다.
  const ctx = { app, scenes: null, save, audio, i18n, loop, platform: Platform, debug: null };
  const scenes = new SceneManager(app, ctx);

  // 현재 활성 세션 + 저장 함수(디버그 훅 · visibilitychange 저장이 참조).
  //   persistFn=null → 디버그 스테이지(비영속) / 캠페인=persistCampaign / DEV·endless=persistSession.
  let activeSession = null;
  let activePersistFn = null;
  const setSession = (s, persistFn = null) => { activeSession = s; activePersistFn = persistFn; };

  // 씬 전환 지연 실행(재진입 방지): 세션 훅(tick/render 스택) 내부에서 switchTo를 직접 호출하지 않고
  //   마이크로태스크로 미룬다. 미등록 씬이 들어와도 무해(예외 격리).
  const deferNav = (name, params) => {
    Promise.resolve().then(() => {
      try { const r = scenes.switchTo(name, params); if (r && typeof r.catch === 'function') r.catch(() => {}); }
      catch (e) { /* 미등록 씬 무해 */ }
    });
  };

  // ── 씬 등록: title + campaign + game(GameView 래핑 컨트롤러) + endless ──
  //   endless(§12.1/계약 B20): game과 동일한 gameView(공용 인게임 프레젠테이션)를 공유 재사용하고,
  //   onSession/deferNav 글루를 makeGameScene 동형으로 주입(활성 세션·저장·씬 복귀 배선). 오버레이
  //   컨테이너(회차/시드·패배 요약)는 gameView.container 위에 마운트해야 하므로 stage 최상위에 추가.
  const title = new TitleScene(ctx);
  const campaign = new CampaignScene(ctx);
  const gameView = new GameView(ctx);
  const gameScene = makeGameScene(ctx, gameView, setSession, deferNav);
  const endless = new EndlessScene(ctx, gameView, { onSession: setSession, deferNav });
  app.stage.addChild(title.container, campaign.container, gameView.container, endless.container);
  title.container.visible = false;
  campaign.container.visible = false;
  gameView.container.visible = false;
  endless.container.visible = false;
  scenes.register(SCENE_TITLE, title);
  scenes.register(SCENE_CAMPAIGN, campaign);
  scenes.register(SCENE_GAME, gameScene);
  scenes.register(SCENE_ENDLESS, endless);

  // ── 루프 → 현재 씬 구동(고정 10tps tick / 가변 render) ──
  loop.setTickHandler(() => scenes.tick());
  loop.setRenderHandler((dtMS) => scenes.render(dtMS));

  // 리사이즈: 레터박스 + 현재 씬 재배치.
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', () => { fitLetterbox(app); scenes.resize(); });
  }

  // ── 첫 유저 제스처(§11.2/D-022-2): AudioContext resume + 제너레이티브 BGM 기동(autoplay 정책). 1회만 바인딩 해제. ──
  //   BGM 은 이후 전 씬(타이틀/도시/인게임) 상시 유지 — 위기도(setCrisis)는 gameView 인게임 렌더가 변조, 그 외 씬은 0(정온).
  if (typeof window !== 'undefined') {
    const startAudioOnce = () => {
      window.removeEventListener('pointerdown', startAudioOnce);
      window.removeEventListener('keydown', startAudioOnce);
      window.removeEventListener('touchstart', startAudioOnce);
      if (!ctx.audio) return;
      ctx.audio.init();                                    // suspended → resume(부재 시 no-op)
      if (typeof ctx.audio.setCrisis === 'function') ctx.audio.setCrisis(0);
      if (typeof ctx.audio.startBGM === 'function') ctx.audio.startBGM();
    };
    window.addEventListener('pointerdown', startAudioOnce);
    window.addEventListener('keydown', startAudioOnce);
    window.addEventListener('touchstart', startAudioOnce);
  }

  // §7.3 복귀 힌트 토스트: 세션(페이지)당 1회만(D-020-6).
  let defenseHintShown = false;

  // visibilitychange(§14.1 저장 시점 + §7.3 복귀 힌트).
  //   hidden → 저장(기존). visible → 인게임이면 "방어 배치 점검" 힌트 토스트 1회/세션(D-020-6).
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        if (activeSession && activePersistFn) activePersistFn(); // 디버그 스테이지는 persistFn=null(비영속, 격리)
        else if (!activeSession && save.data) save.save();
        return;
      }
      if (document.visibilityState === 'visible') {
        if (defenseHintShown) return;
        const inGame = !!activeSession && (scenes.current === SCENE_GAME || scenes.current === SCENE_ENDLESS);
        const toast = gameView && gameView.logToast;
        if (inGame && toast && typeof toast.push === 'function') {
          toast.push({ key: HINT_CHECK_DEFENSE_KEY });    // i18n 키(content-vfx 사전 추가) — 미착지 시 키 문자열 폴백(무해)
          defenseHintShown = true;
        }
      }
    });
  }

  // ── 디버그 훅(B22) — 상시 노출[D-003] ──
  const debugApi = buildDebugApi({ getSession: () => activeSession, scenes, loop, save });
  ctx.debug = debugApi;
  if (typeof window !== 'undefined') window.__FIRELINE_DEBUG = debugApi;

  // ── cityScene 구매 트랜잭션 주입(§8.2/D-020-2): 도시 업그레이드 구매를 save.js 정본 buyUpgrade로 처리 + 즉시 영속. ──
  //   cityScene은 ctx.prestige.buyUpgrade 존재 시 이 경로 우선 소비(부재 시 자체 canonical 폴백 — 이중 구현 발산 방지).
  //   결과: meta.upgrades/rf/cityTier 갱신 후 save.save()(§14.1 도시 저장 시점) → 다음 엔드리스 세션이 meta.upgrades 반영
  //   (waterway는 신규 세션 generateEndlessMap opts부터, 그 외는 세션 생성자 스탯/경제 배선부터). ctx 확장은 additive(계약 B8 비파괴).
  ctx.prestige = {
    buyUpgrade: (key) => {
      const res = buyUpgrade(save.data, key);
      if (res && res.ok && typeof save.save === 'function') save.save();
      return res;
    },
  };

  // ── M6 씬 등록(§7.4·§8.2) + 오프라인 복귀 플로우(§7·§12.1, D-020) ──
  //   reportScene/cityScene(ui-ux)이 존재하면 등록, 부재 시 폴백(title). 오프라인 이벤트 있으면 Report 강제 1회(§12.1).
  const m6Glue = { deferNav, onSession: setSession, gameView };
  const m6 = await registerM6Scenes(ctx, scenes, gameView, m6Glue);
  const offline = await runOfflineReturn({ save });   // 시뮬레이터는 게이트 통과 시에만 lazy 로드
  ctx.offlineReport = offline.event ? offline.report : null;

  // replayOffline(qa-smoke 규약): setLastSeen 조작 후 복귀 플로우 재실행 → 3분기(성공/부분/붕괴) 재현.
  debugApi.replayOffline = async () => {
    const r = await runOfflineReturn({ save });
    if (r.event) {
      ctx.offlineReport = r.report;
      if (m6.report) deferNav(SCENE_REPORT, reportParamsWithReward(ctx, r.report));
    }
    return r;
  };

  // 초기 씬(§12.1): 오프라인 이벤트 있으면 Report 강제 1회, 없으면 Title.
  if (offline.event && m6.report) await scenes.switchTo(SCENE_REPORT, reportParamsWithReward(ctx, offline.report));
  else await scenes.switchTo(SCENE_TITLE);
  loop.start();
  return ctx;
}

async function boot() {
  return isDebugSimMode() ? bootDebugSim() : bootGame();
}

if (typeof window !== 'undefined') {
  boot().catch((err) => {
    console.error('[FIRELINE] boot failed', err);
  });
}

export { boot };
