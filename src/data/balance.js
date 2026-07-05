// data/balance.js — 밸런스 수치 전량 (지시서 §3~§9, §14.2 전사)
// 소유: 테크 디렉터 (D-006). 해석 결정은 DECISIONS.md D-005, D-009~D-011 참조.
// 시간 단위 주의: *_S 는 초, *_TICKS 는 로직 틱(10tps). "초당" 수치를 틱에 적용할 때는 /10.

// ── §4.1~4.2 확산 시뮬 ─────────────────────────────────────────
export const FIRE = {
  IGNITION: 60,        // heat ≥ 60 → 발화
  BURN_RATE: 0.8,      // 발화 타일 fuel 소모/틱
  SPREAD_BASE: 2.2,    // Δheat 기본 계수
  SUPP_DIVISOR: 120,   // (1 - suppressed/120)
  SUPP_DECAY: 0.4,     // suppressed 자연 감소/틱
  WIND_WITH: 1.6,      // 바람 일치 (D-005: 내적>0)
  WIND_CROSS: 1.0,     // 수직 (내적=0)
  WIND_AGAINST: 0.5,   // 역방향 (내적<0)
  HEAT_MAX: 100,
  FUEL_BASE: 100,      // 초기 fuel = F × 100
  SUPP_MAX: 100,
};

// ── §3.2 타일 7종 ──────────────────────────────────────────────
// placeable: 드론 배치 가능 (§5.1 도로/녹지)
export const TILES = [
  { id: 0, key: 'road',  F: 0.1, placeable: true,  fuelMult: 1 },
  { id: 1, key: 'low',   F: 0.6, placeable: false, fuelMult: 1 },
  { id: 2, key: 'high',  F: 0.8, placeable: false, fuelMult: 2 }, // 전소 시 잔해(통행 불가 유지)
  { id: 3, key: 'green', F: 0.4, placeable: true,  fuelMult: 1 }, // TODO(v2): 건기 이벤트 시 F 0.7
  { id: 4, key: 'water', F: 0.0, placeable: false, fuelMult: 1 }, // 불연 천연 방화선
  { id: 5, key: 'gas',   F: 1.0, placeable: false, fuelMult: 1, explodeSize: 3 }, // 발화 시 3×3 즉시 점화
  { id: 6, key: 'hub',   F: 0.5, placeable: false, fuelMult: 1 }, // 전력망 노드, 아크 발원지
];

// ── §3.4 시티 코어 ─────────────────────────────────────────────
export const CORE = {
  HP: 100,
  SIZE: 3,                 // 3×3
  DMG_PER_TICK: 2,         // 인접 발화 1초 지속 후 -2/틱
  ADJ_TRIGGER_TICKS: 10,   // 1초 = 10틱
};

// ── §4.3 화점 (Ignition Node) ──────────────────────────────────
export const NODE = {
  SELF_HEAT: 100,          // 자기 타일 heat 강제 유지
  AURA_RADIUS: 2,          // 반경 2타일
  AURA_HEAT: 0.5,          // heat +0.5/틱
};

// ── §4.4 변이체 ────────────────────────────────────────────────
export const MUTATIONS = {
  BACKDRAFT: {
    CHANCE_ON_KILL: 0.30,  // 화점 파괴 시 잠복 진입 확률
    LATENT_S: 15,          // 15초 후 폭발
    EXPLODE_SIZE: 3,       // 3×3 재발화
    DISARM_SUPP: 20,       // 잠복 타일 소화제 20 축적 시 무력화
    WARN_S: 3,             // 폭발 3초 전 경고 (§9)
    CAMPAIGN_FROM: '3-3',
    ENDLESS_FROM_WAVE: 8,
  },
  ARC: {
    DELAY_S: 8,            // 8초 후 연결 허브 발화 (경고선 표시 8초)
    CAMPAIGN_FROM: '2-3',
    ENDLESS_FROM_WAVE: 5,
  },
};

// ── §5.2 드론 스펙 (수치 원문 그대로) ──────────────────────────
// dps: 화점 대상 피해/초, ext: 타일 suppressed 축적량/초 (틱 적용 시 /10)
export const DRONES = {
  douser: {
    cost: 100,
    levels: [
      { dps: 8,  ext: 6,  range: 3.5 },
      { dps: 14, ext: 10, range: 4.0 },
      { dps: 22, ext: 15, range: 4.5 },
    ],
    branchA: { name: 'foam',  dps: 14, ext: 24, range: 4.5, aoeSize: 3 },   // 3×3 광역 (각 타일 24/초, D-010)
    branchB: { name: 'cryo',  dps: 40, ext: 8,  range: 5.0, debuff: 0.5, debuffS: 3 }, // 화점 heat 방사 50%↓ 3초
  },
  warden: {
    cost: 140,
    // 십자 = 직교 2직선(각 길이 len), 총 2·len-1 타일 (D-010). hold: ensureSuppression 최소값
    levels: [
      { len: 5, hold: 40 },
      { len: 7, hold: 55 },
      { len: 9, hold: 70 },
    ],
    branchA: { name: 'insulate', cutRange: 4 },              // 사거리 4 내 간선 1개 상시 절단
    branchB: { name: 'bulkhead', len: 9, rotatable: true },  // 직선 9타일, 탭 90° 회전
  },
  oracle: {
    cost: 90,
    levels: [
      { vision: 5, rangeBuff: 0 },
      { vision: 7, rangeBuff: 0.5 },
      { vision: 9, rangeBuff: 1.0 },
    ],
    branchA: { name: 'precog' },                             // 다음 웨이브 화점 스폰 위치 준비 페이즈 표시
    branchB: { name: 'marker', nodeDmgBonus: 0.25 },         // 사거리 내 화점 피해 +25%
    detectsLatent: true,                                     // 전 레벨: 잠복 백드래프트 탐지 (§5.2)
  },
  shepherd: {
    cost: 120,
    levels: [
      { recover: 2, range: 4 },
      { recover: 4, range: 5 },
      { recover: 6, range: 6 },
    ],
    branchA: { name: 'salvage', recover: 10, range: 6, clearBonus: 0.20 }, // 회수 10/초 + 클리어 보너스 +20%
    branchB: { name: 'medic',   range: 6, shieldPerWave: 1 },              // 코어/드론 피해 무효 1회/웨이브
  },
};

// ── §5.3 업그레이드 비용 / §5.1 판매 ───────────────────────────
export const UPGRADE_COST = { LV2: 1.2, LV3: 1.8, BRANCH: 2.5 }; // × 기본비용
export const SELL_REFUND = 0.7;                                   // 투자 비용의 70%

// ── §5.4 경제 ──────────────────────────────────────────────────
export const ECONOMY = {
  START_CREDITS: 250,      // 스테이지별 오버라이드 가능
  NODE_KILL: 40,           // × 웨이브계수 (D-009: 1 + wave×0.08)
  WAVE_CLEAR: 100,
  BURNED_PENALTY: 2,       // 웨이브 종료 시 전소 타일당 클리어 보너스 -2
};

// ── §14.2 웨이브 스케일링 (엔드리스) ───────────────────────────
export const WAVES = {
  nodeCount: (w) => Math.min(6, 1 + Math.floor(w / 3)),
  nodeHp:    (w) => 60 * Math.pow(1.13, w),
  arcChance:       (w) => Math.min(10 + w * 2, 45) / 100,
  backdraftChance: (w) => (w >= 8 ? Math.min(w * 2.5, 50) / 100 : 0),
  rewardCoef:      (w) => 1 + w * 0.08,
  SPAWN_OUTER_FRAC: 1 / 3,   // 맵 외곽 1/3 영역
  SPAWN_MIN_CORE_DIST: 8,    // 코어 최소 거리 8타일
  BOSS_EVERY: 20,            // 20의 배수 웨이브 = 화룡
};

// ── §6 보스: 화룡 ──────────────────────────────────────────────
export const BOSS = {
  HP_CAMPAIGN: 3000,
  hpEndless: (w) => 3000 * Math.pow(1.5, w / 20 - 1),
  PHASE2_AT: 0.66, PHASE3_AT: 0.33,
  BURN_RADIUS: 3,          // 반경 3 상시 발화
  GAS_IGNITE_S: 12,        // 12초마다 랜덤 가스시설 원격 점화
  GAS_WARN_S: 3,           // 경고 3초
  RESHAPE_S: 20,           // P3: 20초마다 3×3 녹지→저층
  RESHAPE_SIZE: 3,
  AURA_SUPP_PER_TICK: 2,   // P3: 주변 suppressed -2/틱
  AURA_RADIUS: 3,          // "자기 주변" 해석 (D-010)
};

// ── §7.2 오프라인 압축 연산 ────────────────────────────────────
export const OFFLINE = {
  CAP_H: 24,
  RNG_MIN: 0.85, RNG_MAX: 1.15,
  SUCCESS_REWARD_MULT: 2,        // 성공: W × 2 크레딧
  PARTIAL_AT: 0.6,               // D ≥ W×0.6 → 부분 피해 (보상 절반)
  PARTIAL_REWARD_FACTOR: 0.5,    // §7.2 "보상 절반" [D-021]
  MIN_ELAPSED_SEC: 60,           // 오프라인 이벤트 최소 경과 (D-020-1) [D-021]
  COVERAGE_BASE: 0.5,            // 커버리지 = 방위수/4 × 0.5 + 0.5
  COVERAGE_SCALE: 0.5,
  // 드론 오프라인 가중치 (D-010): douser=dps+ext, warden=hold×0.3, oracle=10 고정, shepherd=recover×2
  WARDEN_WEIGHT: 0.3,
  ORACLE_WEIGHT: 10,
  SHEPHERD_WEIGHT: 2,
  RF_ON_SUCCESS: (W) => Math.floor(W),          // "복구기금 소량" 해석 (D-010)
  RF_CAP_RATIO: 0.6,                            // 보상 상한: 활성 플레이 60% (D-010: wave^1.4×10 기준)
  PARTIAL_BURN_MIN: 5, PARTIAL_BURN_MAX: 40,    // 부분 피해 시 외곽 전소 타일 수 범위
  difficultyCoef: (w) => 1 + w * 0.08,          // "현재 웨이브 난이도 계수" = 보상 계수 준용 (D-010)
};

// ── §8 프레스티지 ──────────────────────────────────────────────
export const PRESTIGE = {
  rf: (bestWave, savedTiles) => Math.floor(Math.pow(bestWave, 1.4) * 10) + Math.floor(savedTiles * 0.2),
  SAVED_TILE_RF: 0.2,      // 전소 없이 지킨 가연 타일당 (D-010)
  // 12종 고정. effect = 단계당 효과 (D-010: 비용 = base × 1.6^lv, 5 단위 반올림)
  UPGRADES: {
    fireproof:    { max: 5, base: 50,  effect: 0.03 },  // 전 타일 F -3%
    waterway:     { max: 5, base: 80,  effect: 0.4 },   // 절차 생성 수변 +0.4줄
    smartgrid:    { max: 5, base: 60,  effect: 1 },     // 아크 지연 +1초
    douserPow:    { max: 5, base: 60,  effect: 0.06 },  // 계열 성능 +6%
    wardenPow:    { max: 5, base: 60,  effect: 0.06 },
    oraclePow:    { max: 5, base: 60,  effect: 0.06 },
    shepherdPow:  { max: 5, base: 60,  effect: 0.06 },
    budget:       { max: 5, base: 40,  effect: 40 },    // 시작 크레딧 +40
    salvage:      { max: 5, base: 70,  effect: 0.05 },  // SHEPHERD·클리어 보상 +5%
    offlineProto: { max: 5, base: 60,  effect: 0.08 },  // 오프라인 D +8%
    forecast:     { max: 5, base: 50,  effect: 2 },     // 경고 시간 +2초 (D-011 해석)
    surge:        { max: 2, base: 150, effect: 1 },     // 긴급 개입 최대 충전 +1 (2단계까지)
  },
  upgradeCost: (base, lv) => Math.round(base * Math.pow(1.6, lv) / 5) * 5,
  // §8.2 도시 시각 티어 6단계: 누적 업그레이드 단계 합 기준 (D-010)
  TIER_THRESHOLDS: [0, 6, 14, 24, 36, 50],
};

// ── §9 긴급 개입 ───────────────────────────────────────────────
export const INTERVENTION = {
  MAX_CHARGES: 2,          // + surge 업그레이드
  RECHARGE_S: 45,
  SUPP_AMOUNT: 80,         // 3×3 suppressed +80 즉시
  SIZE: 3,
};

// ── §1.3/3-1 포그 가시성 (D-016-3) ─────────────────────────────
export const FOG = {
  CORE_RADIUS: 6,    // 코어 주변 기본 가시 반경
  DRONE_RADIUS: 2,   // 일반 드론 주변 가시 반경 (ORACLE은 vision)
};

// ── §3.3 절차 생성 (엔드리스) ──────────────────────────────────
export const PROCGEN = {
  W: 28, H: 16,
  WATER_ROWS_MIN: 1, WATER_ROWS_MAX: 2,
  ROAD_SPACING_MIN: 4, ROAD_SPACING_MAX: 6,
  ROAD_REMOVE_FRAC: 0.15,
  FILL_LOW: 0.70, FILL_HIGH: 0.20, FILL_GREEN: 0.10,
  GAS_MIN: 2, GAS_MAX: 4,
  HUB_MIN: 4, HUB_MAX: 7,
  EXTRA_EDGES: 2,
  BOTTLENECK_MAX_WIDTH: 3, BOTTLENECK_MIN_COUNT: 2,
  CORE_RING_MIN: 5,        // 코어 인접 링 배치 가능 타일 하한 (D-018-2, M4 근인 반영)
  MAX_RETRIES: 32,         // 시드+1 재생성 상한 (안전장치)
};

// ── §1.3/§12.1 캠페인 진행 ─────────────────────────────────────
export const CAMPAIGN = {
  ORDER: ['1-1','1-2','1-3','2-1','2-2','2-3','3-1','3-2','3-3','4-1','4-2','5-1'],
  ENDLESS_UNLOCK_AFTER: '1-3',
};

// ── §13 CrazyGames 광고 지점 ───────────────────────────────────
export const ADS = {
  OFFLINE_DOUBLE: 'offline_x2',   // 관제 리포트 오프라인 보상 ×2
  REVIVE_CORE_PCT: 0.30,          // 패배 시 코어 HP 30% 부활 1회
};
