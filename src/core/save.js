// core/save.js — 세이브 저장소. 계약 B9. 스키마 §14.1(fireline_save_v1).
// 담당 지시서: §14.1 스키마 / §7.3 저장 시점(웨이브 종료·배치·씬 전환·visibilitychange).
// M6(§7.2·§8.1·§8.2, D-020): 프레스티지 정산(settlePrestige)·업그레이드 구매(buyUpgrade)·도시 티어(cityTier)·
//   오프라인 결과 반영(applyOfflineOutcome). 전부 세이브 스키마 직접 변형(그리드 비의존) — 세션·복귀 플로우·cityScene 공유.
// localStorage 예외 가드: 사파리 프라이빗 등 접근/쓰기 실패 시 메모리 폴백(무손실 세션 유지).
// 수치: SAVE_KEY/SAVE_VERSION은 config.js. coreHp/upgrades 기본값·프레스티지 산식은 balance.js CORE/PRESTIGE 참조.

import { CONFIG } from '../config.js';
import { CORE, PRESTIGE, CAMPAIGN } from '../data/balance.js';

// 기본 프레스티지 업그레이드 맵(전 키 0) — 스키마 확장/undefined 접근 방지.
function defaultUpgrades() {
  const u = {};
  for (const key of Object.keys(PRESTIGE.UPGRADES)) u[key] = 0;
  return u;
}

// defaultSave: §14.1 스키마 그대로. 값은 신규 세이브(활성 세션 없음) 기준.
export function defaultSave() {
  return {
    version: CONFIG.SAVE_VERSION,
    lastSeen: 0,
    settings: { lang: 'ko', mute: false }, // 기본 ko [D-024]
    campaign: { cleared: [], current: CAMPAIGN.ORDER[0] },
    endless: {
      active: false,          // 신규: 활성 엔드리스 세션 없음(스키마 예시의 true는 채워진 예시)
      seed: 0, wave: 0, credits: 0,
      drones: [],
      coreHp: CORE.HP,
      burnedTiles: [],
    },
    meta: { rf: 0, upgrades: defaultUpgrades(), cityTier: 0, bestWave: 0, totalPrestige: 0 },
    stats: { nodesKilled: 0, tilesSaved: 0, offlineEvents: 0 },
  };
}

// mergeDefaults: 로드 데이터에 누락 키를 기본값으로 채움(스키마 전방호환). 미지 키는 보존.
function mergeDefaults(loaded, def) {
  if (Array.isArray(def)) return Array.isArray(loaded) ? loaded : def.slice();
  if (def && typeof def === 'object') {
    const out = {};
    const src = (loaded && typeof loaded === 'object') ? loaded : {};
    const keys = new Set([...Object.keys(def), ...Object.keys(src)]);
    for (const k of keys) {
      if (k in def) out[k] = mergeDefaults(src[k], def[k]);
      else out[k] = src[k]; // 알 수 없는 키 보존(미래 버전 데이터 무손실)
    }
    return out;
  }
  return (loaded === undefined || loaded === null) ? def : loaded;
}

// migrate: version 체크 + 마이그레이션 스텁. M2는 v1이 최신.
// 미래: while (data.version < CURRENT) { MIGRATIONS[data.version](data); data.version++; }
function migrate(data) {
  if (data.version === CONFIG.SAVE_VERSION) return data;
  // 스키마 병합 후 현재 버전으로 승격(데이터 보존 우선 — 실제 변환은 미래 버전에서 추가).
  data.version = CONFIG.SAVE_VERSION;
  return data;
}

// localStorage 접근 가능 여부 프로브(사파리 프라이빗/노드 환경 등).
function storageAvailable() {
  try {
    const probe = '__fireline_probe__';
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
    return true;
  } catch (e) {
    return false;
  }
}

export class SaveStore {
  constructor() {
    this._useMemory = !storageAvailable(); // 실패 시 메모리 폴백
    this._mem = null;                      // 메모리 폴백 저장소(직렬화 문자열)
    this.data = null;                      // 라이브 참조
  }

  _readRaw() {
    if (this._useMemory) return this._mem;
    try { return localStorage.getItem(CONFIG.SAVE_KEY); }
    catch (e) { this._useMemory = true; return this._mem; }
  }

  load() {
    const raw = this._readRaw();
    let parsed = null;
    if (raw) { try { parsed = JSON.parse(raw); } catch (e) { parsed = null; } }
    if (!parsed || typeof parsed !== 'object') this.data = defaultSave();
    else this.data = migrate(mergeDefaults(parsed, defaultSave()));
    return this.data;
  }

  save() {
    if (!this.data) this.data = defaultSave();
    this.data.lastSeen = Date.now();
    const raw = JSON.stringify(this.data);
    if (this._useMemory) { this._mem = raw; return true; }
    try { localStorage.setItem(CONFIG.SAVE_KEY, raw); return true; }
    catch (e) { this._useMemory = true; this._mem = raw; return false; } // 쿼터 초과 등 → 폴백
  }

  reset() {
    this.data = defaultSave();
    this._mem = null;
    if (!this._useMemory) {
      try { localStorage.removeItem(CONFIG.SAVE_KEY); }
      catch (e) { this._useMemory = true; }
    }
    return this.data;
  }

  // offlineElapsedSec: now - lastSeen(초). lastSeen 미설정(0) → 기준 없음 → 0.
  offlineElapsedSec() {
    if (!this.data || !this.data.lastSeen) return 0;
    const sec = Math.floor((Date.now() - this.data.lastSeen) / 1000);
    return sec > 0 ? sec : 0;
  }
}

// ═══ §8 프레스티지 / §7 오프라인 정산 유틸(D-020) — save.data 직접 변형(그리드 비의존 장부) ═══
//   GameSession(붕괴/재건 정산)·main 복귀 플로우(오프라인 결과)·cityScene(업그레이드 구매)가 공유하는 단일 진실원.

// settlePrestige(§8.1/D-020-4): RF·최고 웨이브·프레스티지 횟수 갱신 + 엔드리스 세션 비활성 + 도시 티어 재계산.
//   RF 산식(PRESTIGE.rf)은 그리드 보유자(세션/오프라인)가 계산해 rf로 전달 — 여기선 장부만 처리(스키마 소유).
export function settlePrestige(save, { rf = 0, bestWave = 0, savedTiles = 0 } = {}) {
  if (!save || !save.meta) return null;
  save.meta.rf = (save.meta.rf || 0) + (rf || 0);
  save.meta.totalPrestige = (save.meta.totalPrestige || 0) + 1;
  save.meta.bestWave = Math.max(save.meta.bestWave || 0, bestWave || 0);
  if (save.endless) save.endless.active = false;
  if (save.stats) save.stats.tilesSaved = (save.stats.tilesSaved || 0) + (savedTiles || 0);
  recomputeCityTier(save);
  return { rf: rf || 0, totalPrestige: save.meta.totalPrestige, bestWave: save.meta.bestWave };
}

// totalUpgradeLevels: 12종 업그레이드 누적 단계 합(도시 티어·서사 성장 지표).
export function totalUpgradeLevels(save) {
  const up = (save && save.meta && save.meta.upgrades) || {};
  let sum = 0;
  for (const key of Object.keys(PRESTIGE.UPGRADES)) sum += (up[key] || 0);
  return sum;
}

// cityTier(§8.2/D-010-12): 누적 단계 합 → 6단계 시각 티어(TIER_THRESHOLDS 임계값). 0(폐허)~5(네온 메트로폴리스).
export function cityTier(save) {
  const sum = totalUpgradeLevels(save);
  const th = PRESTIGE.TIER_THRESHOLDS;
  let tier = 0;
  for (let i = 0; i < th.length; i++) if (sum >= th[i]) tier = i;
  return tier;
}

function recomputeCityTier(save) {
  if (save && save.meta) save.meta.cityTier = cityTier(save);
}

// upgradeCostFor(§8.2/D-010-11): 현재 레벨 기준 다음 단계 RF 비용(cityScene 표시·구매 검증 공용). max 도달 시 null.
export function upgradeCostFor(save, key) {
  const spec = PRESTIGE.UPGRADES[key];
  if (!spec) return null;
  const lv = (save && save.meta && save.meta.upgrades && save.meta.upgrades[key]) || 0;
  if (lv >= spec.max) return null;
  return PRESTIGE.upgradeCost(spec.base, lv);
}

// buyUpgrade(§8.2/D-020-2): RF 검증·차감·lv++ + 도시 티어 재계산(cityScene 소비). → {ok, reason?, lv, cost, rf}.
export function buyUpgrade(save, key) {
  if (!save || !save.meta) return { ok: false, reason: 'no_save' };
  const spec = PRESTIGE.UPGRADES[key];
  if (!spec) return { ok: false, reason: 'unknown_upgrade' };
  if (!save.meta.upgrades) save.meta.upgrades = {};
  const lv = save.meta.upgrades[key] || 0;
  if (lv >= spec.max) return { ok: false, reason: 'max_level' };
  const cost = PRESTIGE.upgradeCost(spec.base, lv);
  if ((save.meta.rf || 0) < cost) return { ok: false, reason: 'insufficient_rf' };
  save.meta.rf -= cost;
  save.meta.upgrades[key] = lv + 1;
  recomputeCityTier(save);
  return { ok: true, key, lv: lv + 1, cost, rf: save.meta.rf };
}

// mergeBurned(§7.2 부분 피해): 기존 전소 목록 + 신규 전소 좌표 병합(중복 제거). [[x,y],...] → 도시 뷰 반영(D-020-7).
export function mergeBurned(existing, added) {
  const out = [];
  const seen = new Set();
  const push = (list) => {
    if (!Array.isArray(list)) return;
    for (const t of list) {
      if (!Array.isArray(t) || t.length < 2) continue;
      const k = `${t[0]},${t[1]}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push([t[0], t[1]]);
    }
  };
  push(existing);
  push(added);
  return out;
}

// applyOfflineOutcome(§7.2/D-020-7): simulateOffline(계약 B6) 결과를 세이브에 반영. 전 경우 stats.offlineEvents++.
//   success/partial → endless.credits += credits, meta.rf += rf(소량), partial은 외곽 전소 burnedTiles 병합.
//   collapse → §8.1/D-020-4 RF 정산(붕괴=재건 동일 경로): RF=PRESTIGE.rf(완료웨이브,0)을 여기서 계산(offline.js는 붕괴 rf=0 반환). endless.active=false.
export function applyOfflineOutcome(save, result) {
  if (!save || !result) return null;
  if (!save.endless) save.endless = defaultSave().endless;
  if (!save.stats) save.stats = defaultSave().stats;
  if (!save.meta) save.meta = defaultSave().meta;
  save.stats.offlineEvents = (save.stats.offlineEvents || 0) + 1;
  const outcome = result.outcome;
  if (outcome === 'collapse') {
    // §8.1/D-020-4: 붕괴 정산 = 재건 선언(_settlePrestige)과 동일 RF 산식. offline.js는 붕괴 시 rf=0(정산은 호출측 소관, B6).
    //   오프라인은 grid 비보유(장부 계층) → 지킨 타일 보너스 없음(savedTiles=0). RF = floor(완료웨이브^1.4×10)(PRESTIGE.rf).
    const completedWaves = save.endless.wave || 0;
    settlePrestige(save, { rf: PRESTIGE.rf(completedWaves, 0), bestWave: completedWaves, savedTiles: 0 });
  } else {
    if (Number.isFinite(result.credits) && result.credits > 0) {
      save.endless.credits = (save.endless.credits || 0) + result.credits;
    }
    if (Number.isFinite(result.rf) && result.rf > 0) {
      save.meta.rf = (save.meta.rf || 0) + result.rf;
    }
    if (Array.isArray(result.burnedTiles) && result.burnedTiles.length > 0) {
      save.endless.burnedTiles = mergeBurned(save.endless.burnedTiles, result.burnedTiles);
    }
  }
  return { outcome, applied: true };
}
