// core/session.js — 세션 컨트롤러: 웨이브 상태머신·화점·경제·코어HP·변이(백드래프트/아크)·긴급 개입 오케스트레이션. 계약 B16.
// 담당 지시서: §3.4 코어 / §4.3 화점 / §4.4 변이체(백드래프트·아크) / §4.5 바람 사전공지 / §5.3~5.4 경제 / §9 긴급 개입 / §12.1 페이즈 / §14.1 세이브.
// M4(§1.3·§6): 스테이지 규칙(allowedDrones·calm·fog·hidden 화점)·시민·화룡 보스·캠페인 진행/해금·스토리 트리거.
// M5(§14.2·§1.2·§12.1): 엔드리스 — generateEndlessMap 소비·웨이브 스케일링·20웨이브 보스 사이클·변이 확률 롤(아크/백드래프트)·드론 잡담·저장/복원·bestWave.
// M5-N1(§5.2 ORACLE-A 프리코그): 엔드리스 화점 스폰을 (seed,waveNum) 결정론 순수함수로 파생 → prep 사전표시·startWave 실제 스폰·저장→복원 재계산이 항상 동일. 메인 rng(변이 롤 D-018-3)는 셔플 1회 폐기 소비로 스트림 byte 불변.
// M6(§8.1·§8.2, D-020): RF 정산(붕괴=_defeat / 재건=declareRebuild, prep 게이트) + 12업그레이드 효과 배선(D-020-5 맵):
//   fireproof→FireSim opts.fMul / waterway→endlessMapOpts / smartgrid→_arcDelayTicks / 계열출력4종→DroneManager statMul /
//   budget→시작 크레딧 / salvage→회수·클리어 보상 / forecast→백드래프트·보스가스 경고 / surge→intervention.max.
// 결정: D-001(세션 파일 신설) / D-009(보상계수=1+wave×0.08) / D-010(밸런스 해석) / D-013(계약 v1.2) / D-014(M3 해석) / D-016(M4 선결정) / D-018(M5 엔드리스 선결정) / D-020(M6 오프라인·프레스티지).
// sim(grid/fire/wind/power)은 읽기 전용 소비. 수치는 balance.js NODE/CORE/ECONOMY/WAVES/MUTATIONS/INTERVENTION/BOSS/CAMPAIGN·FIRE 참조.

import { NODE, CORE, ECONOMY, WAVES, MUTATIONS, INTERVENTION, DRONES, BOSS, CAMPAIGN, FIRE, FOG, PRESTIGE, TILES, OFFLINE } from '../data/balance.js';
import { CONFIG } from '../config.js';
import { gridFromStage, generateEndlessMap, TILE } from '../sim/grid.js';
import { CHATTER } from '../data/story.js';
import { Wind } from '../sim/wind.js';
import { FireSim } from '../sim/fire.js';
import { PowerGrid } from '../sim/power.js';
import { RNG } from './rng.js';
import { settlePrestige, applyOfflineOutcome } from './save.js';
import { ProjectileManager } from '../entities/projectile.js';
import { PyreCore } from '../entities/boss.js';
import { CivilianManager } from '../entities/civilians.js';
import {
  DroneManager, isSupportedDroneType, placeCost, upgradeCost, branchCost,
} from '../entities/drone.js';

// 수로 확장 업그레이드(§8.2/D-020-5): 절차 생성 수변 +0.4줄/단계 → generateEndlessMap opts.extraWaterRows.
//   세션·복귀 플로우(오프라인 맵 재생성)가 동일 맵을 얻도록 공유(단일 진실원). 캠페인은 stageDef 고정 → 미적용.
export function endlessMapOpts(upgrades) {
  const spec = PRESTIGE.UPGRADES.waterway;
  const lv = Math.min((upgrades && upgrades.waterway) || 0, spec.max);
  return { extraWaterRows: spec.effect * lv };
}

// ── §7 오프라인 복귀 해석(D-020-1/3/7) — pixi 비의존(부트 글루 main.js가 소비, 헤드리스 테스트가 직접 검증) ──
// 오프라인 이벤트 발생 최소 경과(§7.1/D-020-1): 60초 미만은 이벤트 없음(잦은 리로드 노이즈 방지). balance 승격 후보(interfaceRequests).
const OFFLINE_MIN_ELAPSED_SEC = OFFLINE.MIN_ELAPSED_SEC; // balance.js 승격 [D-021]
const SECONDS_PER_HOUR = 3600;   // 시간 환산 단위(밸런스 아님)
const SECONDS_PER_MINUTE = 60;

export { OFFLINE_MIN_ELAPSED_SEC };

// buildOfflineInput(§7.2 / 계약 B6): 엔드리스 세이브 → simulateOffline 입력. 맵은 저장 seed+동일 opts로 재생성해 core/dims 파생.
//   opts.mapFactory(테스트 주입): 프로덕션 미지정 → generateEndlessMap. 저장 seed 결정론 → 세션 원본 맵과 동일 core.
export function buildOfflineInput(save, elapsedSec, opts = {}) {
  const endless = (save && save.endless) || {};
  const upgrades = (save && save.meta && save.meta.upgrades) || {};
  const seed = (endless.seed || 0) >>> 0;
  const mapOpts = endlessMapOpts(upgrades);
  const map = (typeof opts.mapFactory === 'function') ? opts.mapFactory(seed, mapOpts) : generateEndlessMap(seed, mapOpts);
  const grid = map.grid;
  const core = grid.core || { cx: grid.w >> 1, cy: grid.h >> 1 };
  return {
    elapsedSec,
    wave: endless.wave || 0,
    drones: Array.isArray(endless.drones) ? endless.drones : [],
    core: { cx: core.cx, cy: core.cy },
    gridW: grid.w,
    gridH: grid.h,
    seed,
    upgrades,
  };
}

// buildOfflineReport(§7.4): reportScene 표시 페이로드(부재 시간·이벤트·성공/실패·자원). 붕괴 시 보상 0.
export function buildOfflineReport(elapsedSec, result, save) {
  const hours = Math.floor(elapsedSec / SECONDS_PER_HOUR);
  const minutes = Math.floor((elapsedSec % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
  const collapsed = result && result.outcome === 'collapse';
  return {
    elapsedSec,
    hours,
    minutes,
    outcome: result ? result.outcome : null,
    events: (result && result.events) || 0,
    credits: collapsed ? 0 : ((result && result.credits) || 0),
    rf: (result && result.rf) || 0,
    defense: result ? result.defense : null,
    threat: result ? result.threat : null,
    bestWave: (save && save.meta && Number.isFinite(save.meta.bestWave)) ? save.meta.bestWave : 0,
    collapsed: !!collapsed,
  };
}

// resolveOfflineReturn(§7.2/§12.1/D-020): 엔드리스 활성 && elapsed≥임계 → simulateOffline 실행 + 결과 반영 + 리포트.
//   simulate = simulateOffline(계약 B6, sim/offline.js) 주입(부트=실함수, 테스트=목). 게이트 미충족/시뮬 부재 → {event:false, reason}.
//   §7.2 24h 캡을 입력에도 방어 적용(offline.js도 캡하나 이중 안전). 성공/부분/붕괴 분기는 offline.js가 판정(D-vs-W).
export function resolveOfflineReturn(save, elapsedSec, simulate, opts = {}) {
  if (!save || !save.endless || !save.endless.active) return { event: false, reason: 'no_active_session' };
  const minSec = Number.isFinite(opts.minElapsedSec) ? opts.minElapsedSec : OFFLINE_MIN_ELAPSED_SEC;
  if (!(elapsedSec >= minSec)) return { event: false, reason: 'too_soon' };
  if (typeof simulate !== 'function') return { event: false, reason: 'no_simulator' };
  const cappedSec = Math.min(elapsedSec, OFFLINE.CAP_H * SECONDS_PER_HOUR);
  const input = buildOfflineInput(save, cappedSec, opts);
  const result = simulate(input);
  if (!result || typeof result !== 'object') return { event: false, reason: 'no_result' };
  applyOfflineOutcome(save, result);
  const report = buildOfflineReport(cappedSec, result, save);
  return { event: true, outcome: result.outcome, result, report };
}

// 코어 인접 스캔용 직교 4방향(구조 상수, 밸런스 아님).
const ADJ4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];

// 시간 환산: "초당" 규칙 → 로직 틱(§ balance 주석: /TPS). 매직 넘버 아님.
const TICKS_PER_SEC = CONFIG.TPS;

// 포그 가시 반경(D-016-3): 코어 반경 + 드론 반경(ORACLE은 vision 별도). balance.js FOG 승격 완료 [D-017].
const FOG_CORE_RADIUS = FOG.CORE_RADIUS;
const FOG_DRONE_RADIUS = FOG.DRONE_RADIUS;

// ── 화점(Ignition Node, §4.3, 계약 B16) ──
export class IgnitionNode {
  constructor(x, y, hp) {
    this.x = x; this.y = y;
    this.hp = hp; this.maxHp = hp;
    this.latent = false;          // 백드래프트 잠복(§4.4) — 비발화·비가시(ORACLE만 탐지)
    this.latentTicksLeft = 0;     // 잠복 폭발까지 남은 틱
    this.warning = false;         // 폭발 WARN_S초 전 경고(전체 가시, §9)
    this.hidden = false;          // 은폐 발화점(D-016-4) — ORACLE 시야 밖 마커 비표시(불 오버레이는 표시)
    this.detected = false;        // ORACLE 시야 탐지(잠복 백드래프트 + 은폐 화점 마커 노출)
    this.radiateMul = 1;          // 크라이오 오라 방사 배수(§5.2 cryo debuff)
    this.radiateDebuffTicks = 0;  // 방사 디버프 남은 틱(갱신형)
    this.alive = true;            // 활성 발화 화점 여부(잠복=false, 완전 소멸=false)
  }
}

export class GameSession {
  // mapFactory(테스트/주입 시임, D-018): 엔드리스 맵 생성기를 (seed)=>{grid,hubs,edges,spawnZone?}로 주입.
  //   프로덕션 엔드리스는 미지정 → generateEndlessMap(seed) 사용(계약 B2). 복원 시 저장된 seed로 재호출 = 동일 맵.
  constructor({ mode = 'campaign', stageDef = null, seed = 0, save = null, upgrades = null, mapFactory = null } = {}) {
    this.mode = mode;
    this.stageDef = stageDef;
    this.seed = seed >>> 0;
    this.save = save;
    this.upgrades = upgrades || (save && save.meta && save.meta.upgrades) || {};
    this._mapFactory = (typeof mapFactory === 'function') ? mapFactory : null;
    this.rng = new RNG(this.seed);
    this.hooks = {};                        // 전부 옵셔널(계약 B16)

    // ── 맵 구성 ──
    const map = this._buildMap();
    this.grid = map.grid;
    this._hubs = map.hubs;
    this._edges = map.edges;
    this._spawnZone = map.spawnZone;
    this._coreTileSet = new Set(this.grid.coreTiles().map((t) => this._key(t.x, t.y)));
    this._coreTiles = this.grid.coreTiles();          // 메딕 실드 코어 커버 판정용
    this._coreAdjTiles = this._computeCoreAdj();

    // ── 코어(§3.4) ──
    this.coreHp = CORE.HP;
    this._coreBurnTicks = 0;

    // ── 스테이지 규칙(D-016) ──
    this.calm = !!(stageDef && stageDef.calm);                 // 무풍 스테이지(1-x, D-016-2)
    this.fog = !!(stageDef && stageDef.fog);                   // 시야 제한(3-x, D-016-3)
    this._allowedDrones = (stageDef && Array.isArray(stageDef.allowedDrones)) ? stageDef.allowedDrones : null; // null=전 계열(D-016-1)

    // ── 바람 + 확산(§4.2/§4.5) ──
    this.wind = new Wind(0);
    // 무풍 어댑터(D-016-2): 방향 무관 multiplier 1.0(=FIRE.WIND_CROSS). sim 무수정 — 인스턴스 메서드 주입.
    if (this.calm) this.wind.multiplier = () => FIRE.WIND_CROSS;
    // 내화 건축(fireproof, §8.2/D-020-5): FireSim opts.fMul로 Δheat F 항 감쇠 → 확산 전선 억제(정본 배선).
    this.fireSim = new FireSim(this.grid, this.wind, this.rng, { fMul: this._fireproofFMul() });
    this.fireSim.onGasExplosion = (x, y) => { if (this.hooks.onGasExplosion) this.hooks.onGasExplosion(x, y); };
    this.fireSim.onHubIgnited = (x, y) => this._onHubIgnited(x, y); // 아크 발원(§4.4)

    // ── 전력망(아크, §4.4 / 계약 B5) — 허브 좌표→인덱스 매핑 캐시 ──
    this.powerGrid = new PowerGrid(this._hubs, this._edges);
    this._hubIndex = new Map();
    for (let i = 0; i < this._hubs.length; i++) this._hubIndex.set(this._key(this._hubs[i].x, this._hubs[i].y), i);

    // ── 엔티티 ──
    this.projectiles = new ProjectileManager();
    // 계열 출력 업그레이드(§8.2/D-020-5): 주 스탯 배수 주입(douser/warden/oracle/shepherd). 미지정 시 전부 1.
    this.drones = new DroneManager(this.fireSim, this.powerGrid, this._computePowMul());
    this.nodes = [];

    // 시민(D-016-6): 스테이지 정의 그룹을 대기 상태로 스폰(SHEPHERD 도달 전까지 이동 없음).
    this.civilians = null;
    if (stageDef && Array.isArray(stageDef.civilians) && stageDef.civilians.length > 0) {
      this.civilians = new CivilianManager(this.grid, this.rng);
      for (const grp of stageDef.civilians) this.civilians.spawnGroup(grp.x, grp.y, grp.n);
      this.civilians.onRescued = (c) => { if (this.hooks.onCivilianRescued) this.hooks.onCivilianRescued(c, this.civilians.rescued); };
    }

    // 보스(화룡, §6/D-016-7): 보스 웨이브에서 스폰. 프록시 노드로 드론 타겟팅(_droneCtx 참조).
    this.boss = null;
    this._bossProxy = null;
    this._waveHadBoss = false;
    this._gasWarn = null;          // 보스 가스 원격점화 경고 마커(§6, gameView backdrafts() 소비 — 경고 마커 재사용)

    // ── 포그 가시성(D-016-3): fog 스테이지만. 드론 변동/웨이브 전환 시 dirty → lazy 재계산. ──
    this._visibleSet = new Set();
    this._visDirty = true;

    // ── 경제(§5.4) — 초기 예산 업그레이드(§8.2/D-020-5): 기본 크레딧 + budget.effect×lv ──
    const baseCredits = (stageDef && stageDef.credits != null) ? stageDef.credits : ECONOMY.START_CREDITS;
    this.credits = baseCredits + PRESTIGE.UPGRADES.budget.effect * this._upLv('budget');
    this._recoverAccum = 0;                 // SHEPHERD 회수 소수 누적(정수분만 지급)

    // ── 웨이브 상태머신(§12.1) ──
    this._waves = (mode === 'campaign' && stageDef && stageDef.waves) ? stageDef.waves : null;
    this._totalWaves = this._waves ? this._waves.length : Infinity;
    this.wave = 0;
    this._waveBurnedBaseline = 0;
    this._pendingWindDir = 0;
    this._tickNow = 0;
    this._forceNextBackdraft = false;       // 디버그(D-014-6): 다음 화점 처치를 100% 백드래프트 잠복으로 강제(QA 재현)
    this._arcActiveWave = false;            // 엔드리스 변이(D-018-3): 웨이브 시작 arcChance(w) 롤 결과 — 해당 웨이브 아크 활성 여부
    // 분사 SFX 신호(§11.1, T7.3): 이번 틱 DOUSER 발사 여부. 발사체는 speed(6) > 사거리(≤3.5)로 스폰 틱에 즉시 도달·소멸 →
    //   렌더가 projectiles.list 로는 활동을 볼 수 없다. tick 이 drones.tick 직후(발사체 소멸 전) 스냅샷 → get spraying 노출.
    this._spraying = false;

    // ── 긴급 개입(§9, D-010-13) — 초기 완충, 충전은 웨이브 페이즈만 ──
    this.intervention = this._makeIntervention();

    // ── 스토리 트리거(D-016-8): 캠페인 정식 스테이지만. start=로드 직후·end=victory 직후 ──
    this._storyId = (mode === 'campaign' && stageDef && CAMPAIGN.ORDER.includes(stageDef.id)) ? stageDef.id : null;
    this._storyStartDone = false;

    // prep 진입(다음 웨이브 바람·화점 수 사전 공지 §4.5)
    this.state = 'prep';
    this.nextWaveInfo = null;
    this._enterPrep();
  }

  // emitStoryStart(D-016-8): 스테이지 로드 직후(훅 배선 후) 씬/통합이 1회 호출 → onStoryPoint(id,'start').
  //   생성자에서 직접 호출하지 않는 이유: hooks는 생성 이후 배선됨(호출 순서 보장 위임).
  emitStoryStart() {
    if (this._storyStartDone || !this._storyId) return false;
    this._storyStartDone = true;
    if (this.hooks.onStoryPoint) this.hooks.onStoryPoint(this._storyId, 'start');
    return true;
  }

  // 엔드리스 해금 상태(§12.1/§1.3): 캠페인 1-3(CAMPAIGN.ENDLESS_UNLOCK_AFTER) 클리어 시. 세이브 스키마 불변(파생값).
  static isEndlessUnlocked(save) {
    const cleared = save && save.campaign && Array.isArray(save.campaign.cleared) ? save.campaign.cleared : [];
    return cleared.includes(CAMPAIGN.ENDLESS_UNLOCK_AFTER);
  }

  // 신규 엔드리스 세션 시드(D-018-4): meta.totalPrestige + 1(회차 번호). §14.1 endless.seed에 저장·복원.
  //   씬/통합이 new GameSession({ mode:'endless', seed: GameSession.endlessSeed(save), save }) 로 소비.
  static endlessSeed(save) {
    const prestige = (save && save.meta && Number.isFinite(save.meta.totalPrestige)) ? save.meta.totalPrestige : 0;
    return (prestige + 1) >>> 0;
  }

  _key(x, y) { return y * this.grid.w + x; }

  // waveTotal(D-013-3): 캠페인=총 웨이브 수, 엔드리스=null(무한). HUD n/m 표기용.
  get waveTotal() { return Number.isFinite(this._totalWaves) ? this._totalWaves : null; }

  // spraying(§11.1, T7.3): 웨이브 중 DOUSER 발사 활동 여부. gameView 가 분사 루프 SFX(startSpray/stopSpray) 게이팅에 소비.
  get spraying() { return this.state === 'wave' && this._spraying; }

  // ── §8.2 프레스티지 업그레이드 효과(D-020-5 배선 맵) — this.upgrades(=save.meta.upgrades) 소비 ──
  // 업그레이드 단계(0..max) 안전 조회. 미지 키·초과 레벨 방어.
  _upLv(key) {
    const spec = PRESTIGE.UPGRADES[key];
    const lv = (this.upgrades && this.upgrades[key]) || 0;
    return spec ? Math.min(lv, spec.max) : lv;
  }

  _endlessMapOpts() { return endlessMapOpts(this.upgrades); }

  // 계열 출력 4종 → DroneManager 주 스탯 배수(douser dps·ext / warden hold / oracle vision·rangeBuff / shepherd recover).
  _computePowMul() {
    return {
      douser: 1 + PRESTIGE.UPGRADES.douserPow.effect * this._upLv('douserPow'),
      warden: 1 + PRESTIGE.UPGRADES.wardenPow.effect * this._upLv('wardenPow'),
      oracle: 1 + PRESTIGE.UPGRADES.oraclePow.effect * this._upLv('oraclePow'),
      shepherd: 1 + PRESTIGE.UPGRADES.shepherdPow.effect * this._upLv('shepherdPow'),
    };
  }

  // 내화 건축(fireproof, §8.2/D-020-5): 전 타일 F -3%/단계 → FireSim opts.fMul(=1-0.03lv). Δheat의 F(인접) 항에 곱해 확산 전선 억제.
  //   정본 배선(fire.js opts.fMul, sim-core 소관 additive) — grid.fuel/상태 불변. lv0 → 1(기존 동작 불변).
  _fireproofFMul() {
    return 1 - PRESTIGE.UPGRADES.fireproof.effect * this._upLv('fireproof');
  }

  // 스마트 배전(smartgrid): 아크 점프 지연 +1초/단계 → 아크 예약 delayTicks 확장.
  _arcDelayTicks() {
    const bonus = PRESTIGE.UPGRADES.smartgrid.effect * this._upLv('smartgrid');
    return Math.round((MUTATIONS.ARC.DELAY_S + bonus) * TICKS_PER_SEC);
  }

  // 회수 효율(salvage): SHEPHERD 회수·클리어 보상 ×(1+0.05lv). (SHEPHERD-A 분기 클리어 보너스와 별개 — 프레스티지 승수.)
  _salvageMul() { return 1 + PRESTIGE.UPGRADES.salvage.effect * this._upLv('salvage'); }

  // 예측 모델(forecast, D-011 개정): 경고 시간 +2초/단계. 백드래프트 WARN + 보스 가스 경고 선행(아크는 smartgrid 담당, 중복 제외).
  _forecastBonusSec() { return PRESTIGE.UPGRADES.forecast.effect * this._upLv('forecast'); }
  _backdraftWarnTicks() { return Math.round((MUTATIONS.BACKDRAFT.WARN_S + this._forecastBonusSec()) * TICKS_PER_SEC); }
  _gasWarnBonusTicks() { return Math.round(this._forecastBonusSec() * TICKS_PER_SEC); }

  _buildMap() {
    if (this.mode === 'endless' && !this.stageDef) {
      // 프로덕션: generateEndlessMap(seed,opts)(계약 B2). 테스트/주입: mapFactory(seed,opts)(D-018). 둘 다 동일 seed+opts → 동일 맵.
      //   opts.extraWaterRows = 수로 확장 업그레이드(§8.2/D-020-5). 복귀 오프라인 맵 재생성과 동일 opts(단일 진실원).
      const opts = this._endlessMapOpts();
      const map = this._mapFactory ? this._mapFactory(this.seed, opts) : generateEndlessMap(this.seed, opts);
      return this._ensureSpawnZone(map);
    }
    if (!this.stageDef) throw new Error('GameSession: campaign 모드에는 stageDef가 필요합니다.');
    return gridFromStage(this.stageDef);
  }

  // 스폰 존 보장(§14.2): 맵 산출물의 spawnZone을 우선 사용, 없으면 grid 기하로 파생(외곽 1/3 & 코어 거리 ≥8).
  //   generateEndlessMap이 spawnZone을 반환하면 그대로, 아니면 세션이 grid로부터 산출(스폰 존은 grid 산출물 사용).
  _ensureSpawnZone(map) {
    if (map && Array.isArray(map.spawnZone) && map.spawnZone.length > 0) return map;
    return Object.assign({}, map, { spawnZone: this._deriveSpawnZone(map.grid) });
  }

  // 화점 스폰 후보(§14.2): 맵 외곽 SPAWN_OUTER_FRAC & 코어 유클리드 거리 ≥ SPAWN_MIN_CORE_DIST. grid.core 기준.
  _deriveSpawnZone(grid) {
    const w = grid.w, h = grid.h, core = grid.core;
    const mx = Math.floor(w * WAVES.SPAWN_OUTER_FRAC);
    const my = Math.floor(h * WAVES.SPAWN_OUTER_FRAC);
    const zone = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const outer = x < mx || x >= w - mx || y < my || y >= h - my;
        if (!outer) continue;
        if (core && Math.hypot(x - core.cx, y - core.cy) < WAVES.SPAWN_MIN_CORE_DIST) continue;
        zone.push({ x, y });
      }
    }
    return zone;
  }

  _computeCoreAdj() {
    const map = new Map();
    for (const t of this.grid.coreTiles()) {
      for (const [dx, dy] of ADJ4) {
        const x = t.x + dx, y = t.y + dy;
        if (!this.grid.inBounds(x, y)) continue;
        const k = this._key(x, y);
        if (this._coreTileSet.has(k)) continue;
        map.set(k, { x, y });
      }
    }
    return [...map.values()];
  }

  _isCoreTile(x, y) { return this._coreTileSet.has(this._key(x, y)); }

  // 변이 활성 조건(§4.4): 웨이브/스테이지 mutations 플래그(캠페인). 엔드리스 아크는 웨이브 시작 arcChance(w) 롤 결과(D-018-3).
  //   엔드리스 백드래프트는 _mutationActive가 아니라 _backdraftChanceOnKill(파괴 시 잠복 확률 자체)로 처리(§4.4 vs §14.2, D-018-3).
  _mutationActive(kind) {
    const wd = this._waveDef(this.wave);
    if (wd && wd.mutations && wd.mutations[kind]) return true;
    if (this.stageDef && this.stageDef.mutations && this.stageDef.mutations[kind]) return true;
    if (this.mode === 'endless' && kind === 'arc') return this._arcActiveWave;
    return false;
  }

  // 웨이브 변이 롤(D-018-3): 엔드리스만. 웨이브 시작 시 arcChance(w)로 이번 웨이브 아크 활성 여부 결정(시드 rng — 재현성).
  //   캠페인은 스테이지/웨이브 플래그 방식(_mutationActive) → 롤 미소비(M1~M4 결정성 보존).
  _rollWaveMutations() {
    if (this.mode !== 'endless') return;
    this._arcActiveWave = this.rng.chance(WAVES.arcChance(this.wave));
  }

  // 화점 파괴 시 잠복(백드래프트) 진입 확률(D-018-3): 엔드리스 = backdraftChance(w)(w<8 → 0), 캠페인 = 변이 활성 시 0.30(§4.4).
  _backdraftChanceOnKill() {
    if (this.mode === 'endless') return WAVES.backdraftChance(this.wave);
    return this._mutationActive('backdraft') ? MUTATIONS.BACKDRAFT.CHANCE_ON_KILL : 0;
  }

  // bestWave 갱신(§8/§14.1 meta.bestWave): 엔드리스 진행 최고 웨이브 기록(프레스티지 RF 산정 기반, M6 정산).
  _recordBestWave() {
    if (this.mode !== 'endless') return;
    const meta = this.save && this.save.meta;
    if (!meta) return;
    const best = Number.isFinite(meta.bestWave) ? meta.bestWave : 0;
    if (this.wave > best) meta.bestWave = this.wave;
  }

  // 엔드리스 드론 잡담(§1.2/§14.4, D-018-6): 웨이브 페이즈 CHATTER_EVERY_TICKS마다 CHATTER_CHANCE 롤 → CHATTER 1줄 onLog.
  //   시드 rng 아닌 일반 Math.random(연출 요소 — 재현성 대상 아님). tick()이 wave 페이즈에서만 호출.
  _maybeChatter() {
    if (this.mode !== 'endless') return;
    if (this._tickNow === 0 || this._tickNow % CONFIG.CHATTER_EVERY_TICKS !== 0) return;
    if (Math.random() >= CONFIG.CHATTER_CHANCE) return;
    const line = CHATTER[(Math.random() * CHATTER.length) | 0];
    if (line && this.hooks.onLog) this.hooks.onLog({ kind: 'chatter', who: line.who, ko: line.ko, en: line.en });
  }

  // ── 긴급 개입(§9): 3×3 suppressed +80 즉시 + 잠복 백드래프트 무력화. 충전은 웨이브 페이즈만(D-010-13). ──
  _makeIntervention() {
    // surge(§8.2/D-020-5): 긴급 개입 최대 충전 +1/단계(2단계까지 → 최대 +2).
    const max = INTERVENTION.MAX_CHARGES + PRESTIGE.UPGRADES.surge.effect * this._upLv('surge');
    return {
      charges: max,          // 초기 완충
      max,
      rechargeTicksLeft: 0,
      use: (x, y) => this._useIntervention(x, y),
    };
  }

  _useIntervention(x, y) {
    const iv = this.intervention;
    if (iv.charges < 1) return false;
    const half = (INTERVENTION.SIZE - 1) / 2;
    for (let dy = -half; dy <= half; dy++) {
      for (let dx = -half; dx <= half; dx++) this.fireSim.addSuppressant(x + dx, y + dy, INTERVENTION.SUPP_AMOUNT);
    }
    // 3×3 내 잠복 백드래프트 즉시 무력화(§9 확정 무력화 + §4.4 소화제 축적 충족).
    for (const n of this.nodes) {
      if (n.latent && Math.abs(n.x - x) <= half && Math.abs(n.y - y) <= half) this._disarmBackdraft(n);
    }
    iv.charges -= 1;
    if (this.hooks.onIntervention) this.hooks.onIntervention(x, y);
    return true;
  }

  _tickIntervention() {
    if (this.state !== 'wave') return;      // 웨이브 페이즈만 충전(방치 밸런스 보호)
    const iv = this.intervention;
    if (iv.charges >= iv.max) { iv.rechargeTicksLeft = 0; return; }
    if (iv.rechargeTicksLeft <= 0) iv.rechargeTicksLeft = INTERVENTION.RECHARGE_S * TICKS_PER_SEC;
    iv.rechargeTicksLeft -= 1;
    if (iv.rechargeTicksLeft <= 0) {
      iv.charges += 1;
      iv.rechargeTicksLeft = iv.charges < iv.max ? INTERVENTION.RECHARGE_S * TICKS_PER_SEC : 0;
    }
  }

  // ── 웨이브 정의 조회(캠페인=stageDef, 엔드리스=절차 규칙) ──
  _waveDef(waveNum) {
    if (this._waves && waveNum >= 1 && waveNum <= this._waves.length) return this._waves[waveNum - 1];
    return null;
  }

  _nodeCountFor(waveNum) {
    const wd = this._waveDef(waveNum);
    if (wd && Array.isArray(wd.nodes)) return wd.nodes.length;
    // 엔드리스 보스 웨이브(§6/§14.2): 화점 대신 보스 → 화점 0(사전 공지·스폰 공용 단일 소스).
    if (this.mode === 'endless' && this._waveHasBoss(waveNum)) return 0;
    return WAVES.nodeCount(waveNum);
  }

  _resolveWindDir(waveNum) {
    const wd = this._waveDef(waveNum);
    if (wd && wd.windDir != null) return ((wd.windDir % 8) + 8) % 8;
    return this.rng.int(0, 7);
  }

  // prep 진입: 다음 웨이브 정보 공지(§4.5). spawns는 ORACLE-A(precog) 존재 시만 채움(§5.2).
  _enterPrep() {
    this.state = 'prep';
    const nextWave = this.wave + 1;
    this._pendingWindDir = this._resolveWindDir(nextWave);
    this.nextWaveInfo = { windDir: this._pendingWindDir, nodeCount: this._nodeCountFor(nextWave) };
    this._refreshPrecog();
  }

  // 프리코그(§5.2 ORACLE-A): 다음 웨이브 스폰 위치를 준비 페이즈에 노출(ORACLE-A 생존 시만). prep에서만.
  //   캠페인=명시 화점(wd.nodes, 기존 경로) / 엔드리스 절차 화점=(seed,waveNum) 결정론 파생(= startWave 실제 스폰) /
  //   보스 웨이브(§6·§14.2 20배수)=보스 스폰 좌표. 메인 rng 미소비(순수 재계산) → 저장→복원 시 동일 재현.
  _refreshPrecog() {
    if (this.state !== 'prep' || !this.nextWaveInfo) return;
    if (!this.drones.hasPrecog()) { delete this.nextWaveInfo.spawns; return; }
    const nextWave = this.wave + 1;
    const wd = this._waveDef(nextWave);
    if (wd && Array.isArray(wd.nodes)) {            // 캠페인 명시 화점(기존 경로 — 회귀 없음)
      this.nextWaveInfo.spawns = wd.nodes.map((n) => ({ x: n.x, y: n.y }));
      return;
    }
    if (this.mode === 'endless') {
      if (this._waveHasBoss(nextWave)) {            // 보스 웨이브: 보스 스폰 좌표 노출(§5.2/§6)
        const p = this._bossPos();
        this.nextWaveInfo.spawns = [{ x: p.x, y: p.y }];
      } else {                                      // 절차 화점: 결정론 파생 좌표(startWave 실제 스폰과 동일)
        this.nextWaveInfo.spawns = this._endlessSpawnTiles(nextWave);
      }
      return;
    }
    delete this.nextWaveInfo.spawns;                // 캠페인 nodes 없는 웨이브(순수 보스 등) — 기존 동작 유지(미표기)
  }

  // 엔드리스 화점 스폰 좌표(§4.3/§14.2): (seed, waveNum) 결정론 순수함수 → [{x,y}].
  //   "스폰 순서" 규약(§5.2 프리코그): 세션 seed가 스폰존 순열(= 화점 등장 순서)을 고정하고,
  //   웨이브 w는 그 앞쪽 nodeCount(w)개를 노출(중첩 프리픽스). 전용 RNG(seed) 셔플 — 메인 rng 미접근.
  //   → prep 사전표시(_refreshPrecog)·startWave 실제 스폰(_spawnNodes)·저장→복원 재계산이 항상 동일(§14.1 스키마 불변).
  //   보스/0목표 웨이브는 빈 배열. 메인 rng 스트림은 _spawnNodes의 shuffle 1회 폐기 소비로 D-018-3(아크/백드래프트) 순서 보존.
  _endlessSpawnTiles(waveNum) {
    const count = this._nodeCountFor(waveNum);
    if (count <= 0) return [];
    const rng = new RNG(this.seed >>> 0);
    return rng.shuffle(this._spawnZone).slice(0, count).map((t) => ({ x: t.x, y: t.y }));
  }

  _spawnNodes(waveNum) {
    this.nodes = [];
    const wd = this._waveDef(waveNum);
    if (wd && Array.isArray(wd.nodes)) {
      for (const nd of wd.nodes) {
        const hp = (nd.hp != null) ? nd.hp : WAVES.nodeHp(waveNum);
        const node = new IgnitionNode(nd.x, nd.y, hp);
        node.hidden = !!nd.hidden;            // 은폐 발화점(D-016-4)
        this.nodes.push(node);
      }
    } else {
      const count = this._nodeCountFor(waveNum);
      if (count <= 0) return;                 // 엔드리스 보스 웨이브 = 화점 없음(shuffle rng 미소비, 스트림 결정성 유지)
      // 메인 rng 셔플 1회 소비(결과 미사용): §14.2/D-018-3 변이 롤(아크/백드래프트) 시퀀스를 pre-roll 도입 前과 byte 동일 유지.
      this.rng.shuffle(this._spawnZone);
      // 실제 스폰 좌표는 (seed,waveNum) 결정론 파생 — prep 사전표시(§5.2 프리코그)·복원 재계산과 항상 동일.
      const tiles = this._endlessSpawnTiles(waveNum);
      for (const t of tiles) this.nodes.push(new IgnitionNode(t.x, t.y, WAVES.nodeHp(waveNum)));
    }
  }

  // startWave: prep → wave. 사전 공지 바람 적용 + 화점 스폰 + 보스 스폰 + 전소 기준선 + 메딕 실드 리셋.
  startWave() {
    if (this.state !== 'prep') return false;
    this.wave += 1;
    this.wind.set(this._pendingWindDir);
    this._rollWaveMutations();             // 엔드리스 변이 롤(D-018-3): arcChance(w) → 이번 웨이브 아크 활성(rng 순서: 바람→아크→스폰)
    this._spawnNodes(this.wave);
    this._spawnBossIfNeeded(this.wave);    // 화룡 보스 웨이브(§6/D-016-7·§14.2 20의 배수)
    this._waveBurnedBaseline = this._countBurned();
    this.drones.resetWaveState();          // 메딕 실드 1회/웨이브(§5.2)
    this._markVisDirty();                  // 포그 재계산(드론/코어 기준)
    this.state = 'wave';
    return true;
  }

  // ── 틱 오케스트레이션(§): 변이 진행 → 노드 사전정리 → 화점 유지 → 확산 → 드론 → 발사체 →
  //    사망정산(백드래프트 잠복) → 회수 정산 → 아크 발화 → 코어 피해(메딕) → 승패 → 긴급 개입 충전 ──
  tick() {
    if (this.state !== 'wave') return;
    this._tickBackdraft();               // 1) 잠복 타이머/경고/폭발/무력화
    this._preNodeTick();                 // 2) detected 리셋 + 크라이오 디버프 감쇠
    this._maintainNodes();               // 3) 화점 자기 heat 100 + 반경 2 오라(방사 배수 반영)
    this._maintainBoss();                // 3.5) 보스 발화반경/가스경고/아크예약/재구성/억제오라(확산 전)
    this.fireSim.tick();                 // 4) 확산 1스텝
    this.drones.tick(this._droneCtx());  // 5) 드론(발사체 스폰/방화벽/탐지/회수)
    this._spraying = this.projectiles.list.length > 0; // 5.4) DOUSER 발사 활동 스냅샷(발사체 소멸 전) — 분사 SFX 신호(§11.1)
    this._detectHiddenNodes();           // 5.5) ORACLE 시야 은폐 화점 마커 노출(D-016-4)
    this._tickCivilians();               // 5.6) SHEPHERD 유도 → 코어 도달 구조(D-016-6)
    this.projectiles.tick();             // 6) 발사체 전진·명중(화점/보스 프록시 피해 적용)
    this._reconcileNodeDeaths();         // 화점 사망 정산(보상 + 백드래프트 잠복 진입)
    this._reconcileBossDamage();         // 보스 프록시 누적 피해 → boss.damage(페이즈 전이·격파)
    this._flushRecover();                // SHEPHERD 회수 정수분 지급
    this._tickArc();                     // 아크 만기 → 대상 허브 타일 발화(변이 or 보스 활성)
    this._coreTick();                    // 7) 코어 인접 발화 지속 피해(메딕 무효)
    this._checkWinLose();                // 8) 승패 판정(잠복=생존 화점, 보스 생존=클리어 차단)
    this._tickIntervention();            // 9) 긴급 개입 충전(웨이브 페이즈만)
    this._maybeChatter();                // 10) 엔드리스 드론 잡담(§1.2, 웨이브 페이즈 CHATTER_EVERY_TICKS 간격 롤)
    this._tickNow += 1;
  }

  // 드론 타겟 목록 = 화점 + (보스 생존 시) 보스 프록시(D-016-7). DOUSER가 프록시.hp를 감소 → 프록시가 boss로 transfer.
  _droneCtx() {
    const nodes = (this._bossProxy && this._bossProxy.alive) ? this.nodes.concat(this._bossProxy) : this.nodes;
    return {
      nodes,
      fireSim: this.fireSim,
      powerGrid: this.powerGrid,
      projectiles: this.projectiles,
      civilians: this.civilians,
      tickNow: this._tickNow,
      session: this,
    };
  }

  // 노드 사전정리: ORACLE 탐지 마킹 리셋(매 틱 재계산) + 크라이오 방사 디버프 감쇠.
  _preNodeTick() {
    for (const n of this.nodes) {
      n.detected = false;
      if (n.radiateDebuffTicks > 0) {
        n.radiateDebuffTicks -= 1;
        if (n.radiateDebuffTicks <= 0) n.radiateMul = 1;
      }
    }
  }

  // 화점 유지(§4.3): 자기 heat 100, 반경 2(유클리드) heat += AURA_HEAT×방사배수. 잠복 노드는 방사 없음.
  _maintainNodes() {
    const R = NODE.AURA_RADIUS;
    const R2 = R * R;
    const g = this.grid;
    for (const n of this.nodes) {
      if (!n.alive) continue;
      this.fireSim.ignite(n.x, n.y, NODE.SELF_HEAT);
      const aura = NODE.AURA_HEAT * n.radiateMul;
      if (aura <= 0) continue;
      for (let dy = -R; dy <= R; dy++) {
        for (let dx = -R; dx <= R; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (dx * dx + dy * dy > R2) continue;
          const x = n.x + dx, y = n.y + dy;
          if (!g.inBounds(x, y)) continue;
          this.fireSim.ignite(x, y, g.heat[g.idx(x, y)] + aura);
        }
      }
    }
  }

  // ── 백드래프트(§4.4, D-014-2/4): 잠복 타이머 감쇠·무력화·경고·폭발 ──
  _tickBackdraft() {
    for (const n of this.nodes) {
      if (!n.latent) continue;
      // 소화제 20 축적 시 무력화(§4.4).
      if (this.grid.suppressed[this.grid.idx(n.x, n.y)] >= MUTATIONS.BACKDRAFT.DISARM_SUPP) {
        this._disarmBackdraft(n);
        continue;
      }
      n.latentTicksLeft -= 1;
      if (!n.warning && n.latentTicksLeft <= this._backdraftWarnTicks()) {
        n.warning = true;                  // 마지막 WARN_S초(+forecast): 전체 가시 경고(§9/§8.2 예측 모델)
        if (this.hooks.onBackdraftWarning) this.hooks.onBackdraftWarning(n);
      }
      if (n.latentTicksLeft <= 0) this._explodeBackdraft(n);
    }
  }

  _disarmBackdraft(n) {
    if (!n.latent) return;
    n.latent = false;
    n.warning = false;
    n.latentTicksLeft = 0;
    if (this.hooks.onBackdraftDisarmed) this.hooks.onBackdraftDisarmed(n);
  }

  _explodeBackdraft(n) {
    n.latent = false;
    n.warning = false;
    const half = (MUTATIONS.BACKDRAFT.EXPLODE_SIZE - 1) / 2; // 3×3 재발화(신규 화점 없음, D-014-4)
    for (let dy = -half; dy <= half; dy++) {
      for (let dx = -half; dx <= half; dx++) this.fireSim.ignite(n.x + dx, n.y + dy); // heat 100 강제
    }
    if (this.hooks.onBackdraftExploded) this.hooks.onBackdraftExploded(n);
  }

  // 화점 사망 정산: hp<=0 → 처치 보상 + (백드래프트 활성 시) 30% 잠복 진입.
  _reconcileNodeDeaths() {
    for (const n of this.nodes) {
      if (n.alive && n.hp <= 0) {
        n.alive = false;
        n.hp = 0;
        const reward = Math.floor(ECONOMY.NODE_KILL * WAVES.rewardCoef(this.wave));
        this.credits += reward;
        if (this.hooks.onNodeKilled) this.hooks.onNodeKilled(n);
        // 잠복 진입: 파괴 시 확률(캠페인 §4.4 0.30 / 엔드리스 §14.2 backdraftChance(w), D-018-3) 또는 디버그 강제(D-014-6).
        //   forced 우선 단락 평가 + (bdChance>0) 가드로 비활성 경로의 rng.chance 소비를 보존(M1~M4 결정성 유지).
        const forced = this._forceNextBackdraft;
        const bdChance = this._backdraftChanceOnKill();
        if (forced || (bdChance > 0 && this.rng.chance(bdChance))) {
          n.latent = true;
          n.latentTicksLeft = MUTATIONS.BACKDRAFT.LATENT_S * TICKS_PER_SEC;
          n.warning = false;
          n.detected = false;
          if (forced) this._forceNextBackdraft = false; // 1회성 소비(다음 킬 1회만)
        }
      }
    }
  }

  // 아크 처리 활성 조건: 변이(arc) 또는 보스 생존(P2 아크 폭풍의 발화 소비 — "기존 아크 규칙 그대로").
  _arcActive() { return this._mutationActive('arc') || !!(this.boss && this.boss.alive); }

  // ── 아크(§4.4, 계약 B5): fireSim.onHubIgnited → 예약, tick 만기 → 대상 허브 타일 발화 ──
  _onHubIgnited(x, y) {
    if (!this._arcActive()) return;
    const hubIdx = this._hubIndex.get(this._key(x, y));
    if (hubIdx == null) return;
    this.powerGrid.hubIgnited(hubIdx, this._tickNow, this._arcDelayTicks()); // smartgrid: 지연 +1초/단계
    if (this.hooks.onArcWarning) this.hooks.onArcWarning({ fromHub: hubIdx, x, y });
  }

  _tickArc() {
    if (!this._arcActive()) return;
    const fired = this.powerGrid.tick(this._tickNow);
    for (const a of fired) {
      this.fireSim.ignite(a.x, a.y);       // 대상 허브 타일 신규 발화
      if (this.hooks.onArcFired) this.hooks.onArcFired(a);
    }
  }

  // 경고선 렌더용(§4.4 8초 경고선) — powerGrid 위임(계약 B5).
  pendingArcs() { return this.powerGrid ? this.powerGrid.pendingArcs() : []; }

  // 경고 마커 목록(gameView _bdList 소비 — 계약 정합). 잠복 백드래프트 노드(§4.4) +
  //   활성 보스 가스 원격점화 경고(§6/D-016-7). 가스 경고는 백드래프트 마커를 재사용('warning' 상태).
  //   가스 경고 신선도: 마지막 onGasWarning 이후 1틱 이내만 표시(원격점화 순간 = 만기 → 마커 소거).
  backdrafts() {
    const out = [];
    for (const n of this.nodes) if (n.latent) out.push(n);
    const gw = this._gasWarn;
    if (gw && gw.tick >= this._tickNow - 1) out.push({ x: gw.x, y: gw.y, state: 'warning', detected: true });
    return out;
  }

  // 디버그(D-014-6): 다음 화점 처치를 100% 백드래프트 잠복으로 강제(__FIRELINE_DEBUG.forceBackdraft).
  debugForceNextBackdraft() { this._forceNextBackdraft = true; return true; }

  // ═══ 보스: 화룡(§6/D-016-7) ═══════════════════════════════════════
  // 보스 스폰 여부: 웨이브 데이터 boss:true 또는 stageDef.boss(캠페인 최종 웨이브)·엔드리스 20의 배수(§6).
  _waveHasBoss(waveNum) {
    const wd = this._waveDef(waveNum);
    if (wd && wd.boss) return true;
    if (this.mode === 'endless') return waveNum > 0 && waveNum % WAVES.BOSS_EVERY === 0;
    return !!(this.stageDef && this.stageDef.boss) && Number.isFinite(this._totalWaves) && waveNum >= this._totalWaves;
  }

  _bossHp(waveNum) {
    return this.mode === 'endless' ? BOSS.hpEndless(waveNum) : BOSS.HP_CAMPAIGN;
  }

  // 스폰 좌표: 스테이지 명시(bossPos|boss 객체) 우선, 없으면 맵 중앙(§6 "맵 중앙 근처").
  _bossPos() {
    const b = this.stageDef && (this.stageDef.bossPos || (this.stageDef.boss && typeof this.stageDef.boss === 'object' ? this.stageDef.boss : null));
    if (b && b.x != null && b.y != null) return { x: b.x, y: b.y };
    return { x: this.grid.w >> 1, y: this.grid.h >> 1 };
  }

  _spawnBossIfNeeded(waveNum) {
    this.boss = null;
    this._bossProxy = null;
    this._waveHadBoss = false;
    this._gasWarn = null;
    if (!this._waveHasBoss(waveNum)) return;
    const pos = this._bossPos();
    const hp = this._bossHp(waveNum);
    // 예측 모델 업그레이드(§8.2/D-020-5): 보스 가스 원격점화 경고 +2초/단계(gasWarnBonusTicks).
    const boss = new PyreCore(pos.x, pos.y, hp, { gasWarnBonusTicks: this._gasWarnBonusTicks() });
    boss.onPhaseChange = (ph) => { if (this.hooks.onBossPhase) this.hooks.onBossPhase(ph); };
    boss.onGasWarning = (x, y, t) => {
      // 경고 마커 좌표 기록(gameView backdrafts() 소비) + 훅 전달. tick 기준으로 신선도 판정(만기=원격점화).
      this._gasWarn = { x, y, ticksLeft: t, tick: this._tickNow };
      if (this.hooks.onBossGasWarning) this.hooks.onBossGasWarning(x, y, t);
    };
    boss.onReshape = (rect) => { if (this.hooks.onBossReshape) this.hooks.onBossReshape(rect); };
    boss.onDefeated = () => this._onBossDefeated();
    this.boss = boss;
    // 드론 타겟 프록시(D-016-7): DOUSER가 프록시.hp를 감소 → _reconcileBossDamage가 boss로 transfer.
    this._bossProxy = { x: pos.x, y: pos.y, hp, maxHp: hp, alive: true, isBoss: true, radiateMul: 1, radiateDebuffTicks: 0 };
    this._waveHadBoss = true;
  }

  _maintainBoss() {
    if (!this.boss || !this.boss.alive) return;
    this.boss.tick({
      fireSim: this.fireSim, powerGrid: this.powerGrid, grid: this.grid,
      rng: this.rng, tickNow: this._tickNow,
    });
  }

  // 프록시 누적 피해를 boss로 이관(페이즈/격파 처리). 이관 후 프록시 재동기(다음 틱 기준선).
  _reconcileBossDamage() {
    if (!this.boss || !this.boss.alive) return;
    const p = this._bossProxy;
    const dealt = this.boss.hp - p.hp;         // 프록시가 이번 틱 발사체로 감소한 양
    if (dealt > 0) this.boss.damage(dealt);
    p.hp = this.boss.hp;
    p.maxHp = this.boss.maxHp;
    p.alive = this.boss.alive;
  }

  // 격파(§6): 전 타일 heat 0 + 프록시 비활성 + 훅. 이후 _checkWinLose가 웨이브 클리어 판정.
  _onBossDefeated() {
    this.fireSim.clearAllHeat();
    if (this._bossProxy) this._bossProxy.alive = false;
    this._gasWarn = null;
    if (this.hooks.onBossDefeated) this.hooks.onBossDefeated();
  }

  // ═══ 시민(§3.2/D-016-6) ═══════════════════════════════════════════
  _tickCivilians() {
    if (!this.civilians) return;
    this.civilians.tick({ drones: this.drones, fireSim: this.fireSim, session: this });
  }

  // ═══ 은폐 화점 탐지(D-016-4) ══════════════════════════════════════
  // ORACLE 시야 내 hidden 화점을 detected=true로(마커 노출). 비은폐 화점은 detected 무관(항상 표시).
  _detectHiddenNodes() {
    let hasHidden = false;
    for (const n of this.nodes) if (n.hidden && n.alive) { hasHidden = true; break; }
    if (!hasHidden) return;
    for (const d of this.drones.list) {
      if (d.type !== 'oracle') continue;
      const V = this.drones.visionRadius(d);
      const V2 = V * V;
      for (const n of this.nodes) {
        if (!n.hidden || n.detected) continue;
        const dx = n.x - d.x, dy = n.y - d.y;
        if (dx * dx + dy * dy <= V2) n.detected = true;
      }
    }
  }

  // ═══ 포그 가시성(D-016-3) ═════════════════════════════════════════
  _markVisDirty() { this._visDirty = true; }

  _ensureVisibility() {
    if (!this.fog || !this._visDirty) return;
    this._visDirty = false;
    const set = this._visibleSet;
    set.clear();
    const core = this.grid.core;
    if (core) this._addDisk(set, core.cx, core.cy, FOG_CORE_RADIUS);
    for (const d of this.drones.list) {
      const r = d.type === 'oracle' ? this.drones.visionRadius(d) : FOG_DRONE_RADIUS;
      this._addDisk(set, d.x, d.y, r);
    }
  }

  _addDisk(set, cx, cy, r) {
    const R2 = r * r;
    const ri = Math.floor(r);
    const g = this.grid;
    for (let dy = -ri; dy <= ri; dy++) {
      for (let dx = -ri; dx <= ri; dx++) {
        if (dx * dx + dy * dy > R2) continue;
        const x = cx + dx, y = cy + dy;
        if (!g.inBounds(x, y)) continue;
        set.add(g.idx(x, y));
      }
    }
  }

  // isVisible(x,y): fog 스테이지 아니면 항상 true. fog면 가시 집합 조회(렌더/마커 소비).
  isVisible(x, y) {
    if (!this.fog) return true;
    if (!this.grid.inBounds(x, y)) return false;
    this._ensureVisibility();
    return this._visibleSet.has(this.grid.idx(x, y));
  }

  // visibleTiles: fog면 가시 타일 인덱스 Set, 아니면 null(전면 가시 = 렌더 최적화 신호).
  get visibleTiles() {
    if (!this.fog) return null;
    this._ensureVisibility();
    return this._visibleSet;
  }

  // ── SHEPHERD 회수(§5.4, D-014-1): 초당 recover를 틱당 /10 누적, 정수 절사분만 지급 ──
  //   회수 효율 업그레이드(§8.2/D-020-5): recover ×(1+0.05lv) — 드론 statMul(shepherdPow)과 별개 누적.
  _accrueRecover(recoverPerSec) { this._recoverAccum += (recoverPerSec * this._salvageMul()) / TICKS_PER_SEC; }

  _flushRecover() {
    const whole = Math.floor(this._recoverAccum);
    if (whole > 0) { this.credits += whole; this._recoverAccum -= whole; }
  }

  // 코어 피해(§3.4): 인접 발화 ADJ_TRIGGER_TICKS 연속 지속 → DMG_PER_TICK 감소.
  //   메딕(§5.2, D-010-4): 웨이브당 최초 피해 틱에 실드 소모 → 그 틱 무효.
  _coreTick() {
    let burning = false;
    for (const t of this._coreAdjTiles) {
      if (this.fireSim.isBurning(t.x, t.y)) { burning = true; break; }
    }
    if (burning) {
      this._coreBurnTicks += 1;
      if (this._coreBurnTicks >= CORE.ADJ_TRIGGER_TICKS) {
        const medic = this.drones.medicShieldForCore(this._coreTiles);
        if (medic) {
          medic.shieldUsed = true;         // 이 틱 피해만 무효(웨이브당 1회)
          if (this.hooks.onCoreShield) this.hooks.onCoreShield(medic);
        } else {
          this.coreHp -= CORE.DMG_PER_TICK;
          if (this.coreHp < 0) this.coreHp = 0;
          if (this.hooks.onCoreHit) this.hooks.onCoreHit(this.coreHp);
        }
      }
    } else {
      this._coreBurnTicks = 0;             // '연속' — 끊기면 리셋
    }
  }

  _checkWinLose() {
    if (this.coreHp <= 0) { this._defeat(); return; }
    if (this.boss && this.boss.alive) return;   // 보스 생존 = 클리어 차단(D-016-7)
    // 클리어 목표 존재: 화점 ≥1 스폰됐거나 보스 웨이브였음. (0목표 웨이브는 자동 클리어 금지 — 기존 규칙 유지)
    const hasObjective = this.nodes.length > 0 || this._waveHadBoss;
    if (!hasObjective) return;
    // 클리어: 모든 화점 소멸(잠복=생존 취급, D-014-2) && 발화 타일 0(§4.3) && 보스 격파 완료.
    const cleared = this.nodes.every((n) => !n.alive && !n.latent);
    if (cleared && this.fireSim.burningCount === 0) this._waveClear();
  }

  _defeat() {
    if (this.state === 'defeat') return;
    this.state = 'defeat';
    this._recordBestWave();               // 엔드리스: 도달 웨이브를 meta.bestWave에 반영(패배도 최고 기록)
    // §8.1 붕괴 RF 정산(D-020-4): 엔드리스만. 패배는 웨이브 페이즈 중 발생 → 완료(클리어) 웨이브 = wave-1.
    let prestige = null;
    if (this.mode === 'endless') prestige = this._settlePrestige(Math.max(0, this.wave - 1));
    // 패배 페이로드(D-018-5): {wave, bestWave, prestige}. 캠페인 훅은 인자 무시(무해).
    const bestWave = (this.save && this.save.meta && Number.isFinite(this.save.meta.bestWave)) ? this.save.meta.bestWave : this.wave;
    if (this.hooks.onDefeat) this.hooks.onDefeat({ wave: this.wave, bestWave, prestige });
    if (prestige && this.hooks.onPrestige) this.hooks.onPrestige({ rf: prestige.rf, bestWave: prestige.bestWave });
  }

  // 부활(§13/D-022-3b): 패배 세션을 코어 HP pct 복원 + 진행 중이던 웨이브 재개. 리워드 광고 성공 시 1회/세션(호출측 게이팅).
  //   코어 인접 지속 피해 카운터 리셋(ADJ_TRIGGER_TICKS 유예 재부여) → 부활 직후 즉사 완화. pct 범위 밖 클램프. defeat 상태에서만 유효.
  reviveCore(pct) {
    if (this.state !== 'defeat') return false;
    const p = Math.max(0, Math.min(1, Number.isFinite(pct) ? pct : 0));
    this.coreHp = Math.max(1, Math.round(CORE.HP * p));
    this._coreBurnTicks = 0;
    this.state = 'wave';                   // 중단된 웨이브 재개(startWave 재호출 아님 — 스폰/진행 유지)
    return true;
  }

  // ── §8.1 프레스티지 정산(RF) — 붕괴(_defeat)·재건 선언(declareRebuild) 공통(D-020-4) ──
  // 전소 없이 남은 가연 타일 수(§8.1/D-010-10): 비전소 && 가연(F>0, water 제외) 타일.
  _countSavedFlammable() {
    let saved = 0;
    const g = this.grid;
    const type = g.type, burned = g.burned;
    for (let i = 0; i < type.length; i++) {
      if (burned[i]) continue;
      const t = TILES[type[i]];
      if (t && t.F > 0) saved++;
    }
    return saved;
  }

  // RF 정산 실행: PRESTIGE.rf(완료웨이브, 지킨타일) → save.meta 반영(settlePrestige) + this._prestige 기록.
  _settlePrestige(completedWaves) {
    const cw = Math.max(0, completedWaves | 0);
    const savedTiles = this._countSavedFlammable();
    const rf = PRESTIGE.rf(cw, savedTiles);
    settlePrestige(this.save, { rf, bestWave: cw, savedTiles });
    this._prestige = { rf, bestWave: cw, savedTiles };
    return this._prestige;
  }

  // 재건 선언(§8.1/D-020-3): 엔드리스 prep 페이즈에서만 허용. RF 정산 후 세션 자발 종료 → onPrestige.
  //   확인 단계(2단계)는 씬(cityScene/endlessScene) UI 소관 — 세션은 최종 실행만 노출.
  declareRebuild() {
    if (this.mode !== 'endless') return { ok: false, reason: 'not_endless' };
    if (this.state !== 'prep') return { ok: false, reason: 'not_prep' };
    const completed = this.wave;         // prep: this.wave = 완료(클리어) 웨이브 수
    const prestige = this._settlePrestige(completed);
    this.state = 'victory';              // 자발 종료(serialize→active false). onVictory 미발화(정산 신호는 onPrestige).
    if (this.hooks.onPrestige) this.hooks.onPrestige({ rf: prestige.rf, bestWave: prestige.bestWave });
    if (this.hooks.onLog) this.hooks.onLog({ kind: 'rebuild', rf: prestige.rf, bestWave: prestige.bestWave });
    return { ok: true, rf: prestige.rf, bestWave: prestige.bestWave, savedTiles: prestige.savedTiles };
  }

  // 클리어 정산(§5.4): +WAVE_CLEAR(샐비지 +20% D-014) − BURNED_PENALTY×신규전소(0 하한).
  //   상태 전이를 훅 호출 전에 확정(D-013-5: onWaveClear 중 serialize가 완료 웨이브 수를 정확히 반영).
  _waveClear() {
    const newBurned = Math.max(0, this._countBurned() - this._waveBurnedBaseline);
    const clearBonus = this.drones.hasSalvage() ? (1 + DRONES.shepherd.branchA.clearBonus) : 1;
    // 회수 효율 업그레이드(§8.2/D-020-5): 클리어 보상 ×(1+0.05lv). 전소 페널티는 미승수(순 보상만 상향).
    const gain = Math.max(0, ECONOMY.WAVE_CLEAR * clearBonus * this._salvageMul() - ECONOMY.BURNED_PENALTY * newBurned);
    this.credits += gain;
    this._recordBestWave();               // 엔드리스: 클리어 웨이브를 meta.bestWave에 반영(훅 前 — persist가 갱신값 캡처)
    const stats = { wave: this.wave, reward: gain, burned: newBurned, credits: this.credits };
    const isLast = this.wave >= this._totalWaves;  // 엔드리스는 _totalWaves=Infinity → 항상 false(무한 prep↔wave 루프)
    if (isLast) {
      this.state = 'victory';
      this._advanceCampaign();            // 캠페인 진행/해금 저장(훅 前 — persist가 갱신값 캡처)
    } else {
      this._enterPrep();
    }
    if (this.hooks.onWaveClear) this.hooks.onWaveClear(stats);
    if (isLast && this.hooks.onVictory) this.hooks.onVictory();
    if (isLast && this._storyId && this.hooks.onStoryPoint) this.hooks.onStoryPoint(this._storyId, 'end'); // D-016-8
  }

  // 캠페인 진행(§1.3/§12.1): cleared에 현재 스테이지 추가 + current를 다음 스테이지로 진급(회귀 없음).
  //   1-3 클리어 → isEndlessUnlocked 파생값 true(엔드리스 해금, §12.1). 세이브 스키마 §14.1 불변.
  //   DEV/devMut 등 CAMPAIGN.ORDER 밖 스테이지는 _storyId=null → 진행 미반영(디버그 격리).
  _advanceCampaign() {
    if (!this._storyId) return;                 // 정식 캠페인 스테이지만(생성자에서 ORDER 검증)
    const save = this.save;
    if (!save || !save.campaign) return;
    if (!Array.isArray(save.campaign.cleared)) save.campaign.cleared = [];
    const id = this._storyId;
    if (!save.campaign.cleared.includes(id)) save.campaign.cleared.push(id);
    const order = CAMPAIGN.ORDER;
    const target = Math.min(order.indexOf(id) + 1, order.length - 1);
    const curIdx = order.indexOf(save.campaign.current);
    if (curIdx < target) save.campaign.current = order[target]; // 진급만(재플레이로 회귀 방지)
  }

  _countBurned() {
    let c = 0;
    const b = this.grid.burned;
    for (let i = 0; i < b.length; i++) if (b[i]) c++;
    return c;
  }

  // ── 경제 액션(§5.3~5.4): 비용 검증·차감 포함 → {ok, reason?} ──
  tryPlace(type, x, y) {
    if (this.state !== 'prep' && this.state !== 'wave') return { ok: false, reason: 'bad_state' };
    if (!isSupportedDroneType(type)) return { ok: false, reason: 'unsupported_type' };
    if (this._allowedDrones && !this._allowedDrones.includes(type)) return { ok: false, reason: 'not_unlocked' }; // D-016-1
    if (this._isCoreTile(x, y)) return { ok: false, reason: 'core_tile' };
    if (this.drones.droneAt(x, y)) return { ok: false, reason: 'occupied' };
    if (!this.grid.isPlaceable(x, y)) return { ok: false, reason: 'not_placeable' };
    const cost = placeCost(type);
    if (this.credits < cost) return { ok: false, reason: 'insufficient_credits' };
    const d = this.drones.place(type, x, y);
    if (!d) return { ok: false, reason: 'place_failed' };
    this.credits -= cost;
    this._refreshPrecog();
    this._markVisDirty();                  // 드론 추가 → 포그 가시 갱신
    if (this.hooks.onLog) this.hooks.onLog({ kind: 'place', type, x, y });
    return { ok: true, drone: d };
  }

  tryUpgrade(x, y) {
    const d = this.drones.droneAt(x, y);
    if (!d) return { ok: false, reason: 'no_drone' };
    if (d.lv >= 3) return { ok: false, reason: 'max_level' };
    const cost = upgradeCost(d.type, d.lv + 1);
    if (this.credits < cost) return { ok: false, reason: 'insufficient_credits' };
    if (!this.drones.upgrade(d)) return { ok: false, reason: 'upgrade_failed' };
    this.credits -= cost;
    this._markVisDirty();                  // ORACLE 시야 레벨업 시 포그 갱신
    if (this.hooks.onLog) this.hooks.onLog({ kind: 'upgrade', type: d.type, lv: d.lv, x, y });
    return { ok: true, drone: d };
  }

  // tryBranch(§5.1 Lv3 분기 택1): b='A'|'B'. 비용 = 기본비용×2.5.
  tryBranch(x, y, b) {
    const d = this.drones.droneAt(x, y);
    if (!d) return { ok: false, reason: 'no_drone' };
    if (d.lv < 3) return { ok: false, reason: 'need_lv3' };
    if (d.branch) return { ok: false, reason: 'already_branched' };
    if (b !== 'A' && b !== 'B') return { ok: false, reason: 'bad_branch' };
    const cost = branchCost(d.type);
    if (this.credits < cost) return { ok: false, reason: 'insufficient_credits' };
    if (!this.drones.setBranch(d, b)) return { ok: false, reason: 'branch_failed' };
    this.credits -= cost;
    this._refreshPrecog();
    if (this.hooks.onLog) this.hooks.onLog({ kind: 'branch', type: d.type, branch: b, x, y });
    return { ok: true, drone: d };
  }

  // tryRotate(WARDEN-B 격벽 90° 토글, D-014-3). 드론 탭→패널 [회전] 버튼이 호출.
  tryRotate(x, y) {
    const d = this.drones.droneAt(x, y);
    if (!d) return { ok: false, reason: 'no_drone' };
    if (!(d.type === 'warden' && d.branch === 'B')) return { ok: false, reason: 'not_rotatable' };
    d.orient = (d.orient === 'h') ? 'v' : 'h';
    if (this.hooks.onLog) this.hooks.onLog({ kind: 'rotate', x, y, orient: d.orient });
    return { ok: true, orient: d.orient };
  }

  trySell(x, y) {
    const d = this.drones.droneAt(x, y);
    if (!d) return { ok: false, reason: 'no_drone' };
    const refund = this.drones.sell(d);
    this.credits += refund;
    this._refreshPrecog();
    this._markVisDirty();                  // 드론 제거 → 포그 가시 갱신
    if (this.hooks.onLog) this.hooks.onLog({ kind: 'sell', refund, x, y });
    return { ok: true, refund };
  }

  // ── 직렬화/복원(§14.1 endless 블록). 저장 시점 배선(save.save 호출)은 통합 T2.4. ──
  //   wave = 완료 웨이브 수(D-013-5): 웨이브 중(state==='wave') 저장 시 진행 중 웨이브 제외 → 복원 시 그 웨이브 prep 재개.
  //   prep/victory에선 this.wave가 곧 완료 수와 일치(정상 흐름) → 그대로 사용.
  serialize() {
    return {
      active: this.state !== 'victory' && this.state !== 'defeat',
      seed: this.seed,
      wave: (this.state === 'wave') ? this.wave - 1 : this.wave,
      credits: this.credits,
      drones: this.drones.serialize(),
      coreHp: this.coreHp,
      burnedTiles: this.grid.serializeBurned(),
    };
  }

  static restore(save, deps = {}) {
    const block = (save && save.endless) ? save.endless : save || {};
    const mode = deps.mode || (deps.stageDef ? 'campaign' : 'endless');
    const s = new GameSession({
      mode,
      stageDef: deps.stageDef || null,
      seed: block.seed || 0,
      save,
      upgrades: deps.upgrades || (save && save.meta && save.meta.upgrades) || null,
      mapFactory: deps.mapFactory || null,  // 엔드리스 복원: 저장 seed로 재호출 → 동일 맵(테스트/주입 seam, 프로덕션은 generateEndlessMap)
    });
    if (block.credits != null) s.credits = block.credits;
    if (block.coreHp != null) s.coreHp = block.coreHp;
    if (Array.isArray(block.burnedTiles)) s.grid.applyBurned(block.burnedTiles);
    s.drones.restore(block.drones || []);
    // 완료 웨이브 수 기준 복원(D-013-5): 중단된 웨이브의 prep로 재개(스킵 금지).
    s.wave = block.wave || 0;
    s.state = 'prep';
    s._enterPrep();
    return s;
  }
}
