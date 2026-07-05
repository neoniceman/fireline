// config.js — 전역 엔진 상수 (지시서 §0.2, §2.2, §2.3, §3.1, §7.2, §12.2)
// 소유: 테크 디렉터 (D-006). 수치 변경은 DECISIONS.md 기록 후에만.

export const CONFIG = {
  // §0.2 해상도
  LOGICAL_W: 1280,
  LOGICAL_H: 720,

  // §3.1 타일
  TILE: 40,

  // §2.2 게임 루프
  TPS: 10,
  TICK_MS: 100,
  SPEEDS: [1, 2, 4],

  // §12.2 조작
  ZOOM_MIN: 0.6,
  ZOOM_MAX: 1.6,
  TOUCH_MIN: 44,
  BUILD_BTN: 56,

  // §2.3 성능 예산
  PARTICLE_CAP: 600,
  DRONE_CAP: 40,
  PROJECTILE_CAP: 200,
  PROJECTILE_SPEED_TPT: 6, // 발사체 속도 (타일/틱) — 표현 타이밍 상수 [D-013]

  // §0.2 세이브
  SAVE_KEY: 'fireline_save_v1',
  SAVE_VERSION: 1,

  // §7.2 오프라인
  OFFLINE_CAP_H: 24,

  // §1.2 관제 로그
  LOG_AUTOCLOSE_MS: 5000,
  CHATTER_EVERY_TICKS: 500,
  CHATTER_CHANCE: 0.05,

  // 개발 플래그 (M7에서도 유지 — 디버그 훅은 콘솔 전용, 프로덕션 무해 [D-003])
  DEBUG: true,
};
