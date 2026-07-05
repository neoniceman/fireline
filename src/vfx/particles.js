// vfx/particles.js — 불꽃/연기/소화제/폭발/아크 파티클 시스템 (계약 B18)
// 담당 지시서: §10.3 불 파티클(타일당 최대 2, 상승+흔들림+페이드, 강도 비례 스폰율) / §2.3 성능 예산.
// 성능 규약(SKILL §파티클): 고정 풀 CONFIG.PARTICLE_CAP(600) 재활용(alive 플래그), 텍스처 원/삼각 2종 공유.
//   생성/파괴 대신 오래된 슬롯부터 재활용(라운드로빈 커서). 매 틱 addChild/removeChild 금지.
// 좌표 규약: spawn* / emitFromFire 는 "타일 정수 좌표"를 받아 내부에서 tileCenterPx 로 변환(로직=타일, PLAN §A).
//   파티클 컨테이너는 월드 컨테이너(지형/오버레이와 동일 원점 0,0)에 부착한다.

import { Graphics, Sprite, Container } from 'pixi.js';
import { CONFIG } from '../config.js';
import { FIRE } from '../data/balance.js';
import { tileCenterPx } from '../sim/grid.js';
import { PALETTE } from './vectorArt.js';

const TAU = Math.PI * 2;
const SHAPE = { CIRCLE: 0, TRI: 1 };
const KIND = { FLAME: 0, SMOKE: 1, SPRAY: 2, EXPLOSION: 3, ARC: 4, EMBER: 5 };

// 파티클 아트/거동 상수 (시각 튜닝값 — balance 아님). 속도=px/s, 수명=ms, 크기=×TILE 비율.
const PART = Object.freeze({
  TEX_SIZE: 16,                 // 공유 텍스처 한 변(px). 스프라이트 scale 로 실제 크기 결정.
  FLAME_PER_TILE: 2,            // §10.3 발화 타일당 최대 파티클 2
  TILE_KEY_STRIDE: 4096,        // 타일 카운트 맵 수치 키: y*STRIDE + x (맵 폭 ≤ 4096)
  MAX_DT_MS: 64,               // dt 클램프(프레임 스파이크 방어)

  // §D-026-3 상승 잔불(spawnEmber) — additive 소형 점, 상승+페이드. 고열 타일당 1~2(flame 과 타일 캡 2 공유).
  EMBER_LIFE_MS: 900, EMBER_RISE: 46, EMBER_SWAY: 9, EMBER_SIZE: 0.20,
  EMBER_SPAWN_CHANCE: 0.5,      // emitFromFire 고열 타일 1차 잔불 스폰 확률(2차는 ×0.45)

  // T-P1(D-024-3): "불이 번지는 이펙트 부족" 피드백 → 불꽃 수명·상승·크기 가시성 상향(타일당 2·풀 600 상한 불변).
  FLAME_LIFE_MS: 820, FLAME_RISE: 40, FLAME_SWAY: 11, FLAME_SIZE: 0.56,
  SMOKE_LIFE_MS: 1400, SMOKE_RISE: 16, SMOKE_SWAY: 8, SMOKE_SIZE: 0.5, SMOKE_GROW: 1.9,
  SPRAY_COUNT: 5, SPRAY_LIFE_MS: 520, SPRAY_SPEED: 62, SPRAY_SIZE: 0.28, SPRAY_GRAV: 150, SPRAY_DRAG: 0.9,
  SPRAY_CONE: 0.9,              // 방향성 분사 시 목표 방향 기준 원뿔 각폭(rad, ≈±26°) — T-P1 옵션 인자
  EXPLO_COUNT: 14, EXPLO_LIFE_MS: 620, EXPLO_SPEED: 130, EXPLO_SIZE: 0.5, EXPLO_DRAG: 0.86,
  ARC_COUNT: 6, ARC_LIFE_MS: 300, ARC_SPEED: 95, ARC_SIZE: 0.22, ARC_DRAG: 0.82,
  ARC_LINE_COUNT: 10,           // §4.4 간선 따라 지직 스파크 기본 개수
  ARC_LINE_PERP: 0.5,           // 간선 수직 지터(타일 비율) — 지직 느낌
  // §9 긴급 살수: 3×3 광대역 소화제 버스트
  DOUSE_COUNT: 20, DOUSE_LIFE_MS: 640, DOUSE_SPEED: 74, DOUSE_SIZE: 0.34, DOUSE_GRAV: 130, DOUSE_DRAG: 0.9, DOUSE_SPREAD: 1.0,

  FLAME_SPAWN_CHANCE: 0.7,      // §10.3 강도 비례 스폰율(타일 카운트 캡이 밀도 자동 제한) — T-P1 스폰 밀도 상향
  SMOKE_SPAWN_CHANCE: 0.14,

  // §11.3 보스 격파 "대형 클리어 연출": 중심 + 방사 링 폭발(기존 spawnExplosion 재사용). 풀 상한은 _acquire 자동 준수.
  BOSS_BURST_RINGS: 6,          // 방사 폭발 링 개수
  BOSS_BURST_RADIUS: 1.4,       // 링 반경(타일)
});

// '#rrggbb' → 정수. 잉걸 색을 강도로 보간(틴트용).
function hexNum(h) { return parseInt(h.slice(1), 16); }
const EMBER_LOW_N = hexNum(PALETTE.emberLow);
const EMBER_HIGH_N = hexNum(PALETTE.emberHigh);
const WHITE_HOT_N = hexNum(PALETTE.whiteHot); // §D-026 백열 — 잔불 코어 틴트
function mixHex(a, b, t) {
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  const r = (ar + (br - ar) * t) | 0, g = (ag + (bg - ag) * t) | 0, bl = (ab + (bb - ab) * t) | 0;
  return (r << 16) | (g << 8) | bl;
}

export class ParticleSystem {
  constructor(app) {
    this.app = app;
    this.container = new Container();
    // 헤드리스(app/renderer 없음): 풀 로직만 — 단위 테스트/오프라인 검증용. 스프라이트/텍스처 생략.
    this._headless = !(app && app.renderer);
    this._tex = this._headless ? null : this._bakeTextures(app);

    const cap = CONFIG.PARTICLE_CAP;
    this._pool = new Array(cap);
    for (let i = 0; i < cap; i++) {
      const p = {
        alive: false, kind: 0, shape: 0, additive: true,
        x: 0, y: 0, vx: 0, vy: 0, drag: 0, grav: 0,
        life: 0, maxLife: 1, size0: 1, size1: 1,
        sway: 0, swayFreq: 0, phase: 0, rot: 0, spin: 0,
        tint: 0xffffff, alpha0: 1,
        tileKey: -1, tracked: false, sprite: null,
      };
      if (!this._headless) {
        const sp = new Sprite(this._tex.circle);
        sp.anchor.set(0.5);
        sp.visible = false;
        this.container.addChild(sp);
        p.sprite = sp;
      }
      this._pool[i] = p;
    }
    this._cursor = 0;                 // 라운드로빈 재활용 커서(가득 차면 최고참 슬롯 = 커서 위치)
    this._tileCount = new Map();      // tileKey → 해당 타일 생존 불꽃 수 (§10.3 최대 2)
  }

  // 공유 텍스처 2종: 원(소프트, 흰색→틴트) / 삼각(불꽃/스파크). SKILL §파티클 규약.
  _bakeTextures(app) {
    const D = PART.TEX_SIZE, r = D / 2;
    const gc = new Graphics();
    gc.circle(r, r, r * 0.95).fill({ color: 0xffffff, alpha: 0.25 });
    gc.circle(r, r, r * 0.62).fill({ color: 0xffffff, alpha: 0.45 });
    gc.circle(r, r, r * 0.34).fill({ color: 0xffffff, alpha: 1.0 });
    const circle = app.renderer.generateTexture(gc); gc.destroy();

    const gt = new Graphics();
    gt.poly([r, D * 0.06, D * 0.94, D * 0.94, D * 0.06, D * 0.94]).fill({ color: 0xffffff, alpha: 0.95 });
    const tri = app.renderer.generateTexture(gt); gt.destroy();

    return { circle, tri };
  }

  // ── 풀 관리: 빈 슬롯 우선, 없으면(가득 참) 커서 위치(최고참) 재활용 ──
  _acquire() {
    const pool = this._pool, cap = pool.length;
    let idx = this._cursor;
    for (let k = 0; k < cap; k++) {
      const j = (this._cursor + k) % cap;
      if (!pool[j].alive) { idx = j; break; }
      if (k === cap - 1) idx = this._cursor; // 전부 생존 → 최고참(커서) 강제 재활용
    }
    this._cursor = (idx + 1) % cap;
    const p = pool[idx];
    if (p.alive) this._kill(p);              // 재활용 대상이 아직 살아있으면 회수(타일 카운트 감소)
    return p;
  }

  _kill(p) {
    if (p.tracked) {
      const c = this._tileCount.get(p.tileKey);
      if (c !== undefined) { if (c <= 1) this._tileCount.delete(p.tileKey); else this._tileCount.set(p.tileKey, c - 1); }
      p.tracked = false;
    }
    p.alive = false;
    if (p.sprite) p.sprite.visible = false;
  }

  _initSprite(p) {
    const sp = p.sprite;
    if (!sp) return;
    sp.texture = p.shape === SHAPE.TRI ? this._tex.tri : this._tex.circle;
    sp.blendMode = p.additive ? 'add' : 'normal';
    sp.tint = p.tint;
    sp.rotation = p.rot;
    sp.alpha = p.alpha0;
    sp.scale.set(p.size0 / PART.TEX_SIZE);
    sp.x = p.x; sp.y = p.y;
    sp.visible = true;
  }

  // ── 스폰 API (계약 B18). x,y = 타일 정수 좌표 ──

  // 강도(0~1) 비례 크기/상승속도. 타일당 최대 2 (내부 카운트 관리). 초과 시 null.
  spawnFlame(x, y, intensity = 1) {
    const key = y * PART.TILE_KEY_STRIDE + x;
    const cur = this._tileCount.get(key) || 0;
    if (cur >= PART.FLAME_PER_TILE) return null;

    const p = this._acquire();
    const s = CONFIG.TILE;
    const it = intensity < 0 ? 0 : intensity > 1 ? 1 : intensity;
    p.alive = true; p.kind = KIND.FLAME; p.shape = SHAPE.TRI; p.additive = true;
    p.x = tileCenterPx(x) + (Math.random() - 0.5) * s * 0.4;
    p.y = tileCenterPx(y) + (Math.random() - 0.3) * s * 0.3;
    p.vx = (Math.random() - 0.5) * 8;
    p.vy = -PART.FLAME_RISE * (0.7 + 0.6 * it);
    p.drag = 0; p.grav = 0;
    p.maxLife = p.life = PART.FLAME_LIFE_MS * (0.7 + 0.5 * Math.random());
    p.size0 = s * PART.FLAME_SIZE * (0.7 + 0.6 * it);
    p.size1 = s * PART.FLAME_SIZE * 0.25;    // 상승하며 축소
    p.sway = PART.FLAME_SWAY; p.swayFreq = TAU * 1.5; p.phase = Math.random() * TAU;
    p.rot = 0; p.spin = 0;
    p.tint = mixHex(EMBER_LOW_N, EMBER_HIGH_N, it);
    p.alpha0 = 0.9;
    p.tileKey = key; p.tracked = true;
    this._tileCount.set(key, cur + 1);
    this._initSprite(p);
    return p;
  }

  // §D-026-3 상승 잔불(계약 v1.8): additive 소형 점(원 텍스처 재사용). 상승 + 페이드.
  // flame 과 같은 타일 카운트 키를 공유 → §10.3 "발화 타일당 최대 파티클 2" 총량 유지. 초과 시 null.
  spawnEmber(x, y, intensity = 1) {
    const key = y * PART.TILE_KEY_STRIDE + x;
    const cur = this._tileCount.get(key) || 0;
    if (cur >= PART.FLAME_PER_TILE) return null;

    const p = this._acquire();
    const s = CONFIG.TILE;
    const it = intensity < 0 ? 0 : intensity > 1 ? 1 : intensity;
    p.alive = true; p.kind = KIND.EMBER; p.shape = SHAPE.CIRCLE; p.additive = true;
    p.x = tileCenterPx(x) + (Math.random() - 0.5) * s * 0.5;
    p.y = tileCenterPx(y) + (Math.random() - 0.5) * s * 0.3;
    p.vx = (Math.random() - 0.5) * 10;
    p.vy = -PART.EMBER_RISE * (0.7 + 0.7 * it);
    p.drag = 0; p.grav = 0;
    p.maxLife = p.life = PART.EMBER_LIFE_MS * (0.6 + 0.6 * Math.random());
    p.size0 = s * PART.EMBER_SIZE * (0.6 + 0.6 * it);
    p.size1 = s * PART.EMBER_SIZE * 0.15; // 상승하며 축소
    p.sway = PART.EMBER_SWAY; p.swayFreq = TAU * 1.1; p.phase = Math.random() * TAU;
    p.rot = 0; p.spin = 0;
    p.tint = mixHex(EMBER_HIGH_N, WHITE_HOT_N, it * 0.8); // 강할수록 백열
    p.alpha0 = 0.9;
    p.tileKey = key; p.tracked = true;
    this._tileCount.set(key, cur + 1);
    this._initSprite(p);
    return p;
  }

  spawnSmoke(x, y) {
    const p = this._acquire();
    const s = CONFIG.TILE;
    p.alive = true; p.kind = KIND.SMOKE; p.shape = SHAPE.CIRCLE; p.additive = false;
    p.x = tileCenterPx(x) + (Math.random() - 0.5) * s * 0.3;
    p.y = tileCenterPx(y) + (Math.random() - 0.5) * s * 0.2;
    p.vx = (Math.random() - 0.5) * 6;
    p.vy = -PART.SMOKE_RISE * (0.8 + 0.4 * Math.random());
    p.drag = 0; p.grav = 0;
    p.maxLife = p.life = PART.SMOKE_LIFE_MS * (0.8 + 0.5 * Math.random());
    p.size0 = s * PART.SMOKE_SIZE * 0.5; p.size1 = s * PART.SMOKE_SIZE * PART.SMOKE_GROW;
    p.sway = PART.SMOKE_SWAY; p.swayFreq = TAU * 0.8; p.phase = Math.random() * TAU;
    p.rot = Math.random() * TAU; p.spin = (Math.random() - 0.5) * 1.2;
    p.tint = hexNum(PALETTE.uiPrimary); p.alpha0 = 0.28;
    p.tileKey = -1; p.tracked = false;
    this._initSprite(p);
    return p;
  }

  // 소화제 분사(색 파라미터). 소형 물방울 버스트(중력 낙하 아크).
  // T-P1(D-024-3): tx,ty(옵셔널·additive) 지정 시 시작(x,y)→목표(tx,ty) 벡터 방향으로 원뿔 분사(방향성).
  //   미지정 시 기존 전방위 버스트(하위호환 — 시그니처 유지, 기존 호출부 무영향). 방향은 타일↔px 균일 사상이라 동일.
  spawnSpray(x, y, color = PALETTE.suppressant, tx = null, ty = null) {
    const s = CONFIG.TILE;
    const tint = typeof color === 'string' ? hexNum(color) : color;
    const directed = tx !== null && ty !== null && (tx !== x || ty !== y);
    const baseAng = directed ? Math.atan2(ty - y, tx - x) : 0;
    for (let k = 0; k < PART.SPRAY_COUNT; k++) {
      const p = this._acquire();
      const a = directed
        ? baseAng + (Math.random() - 0.5) * PART.SPRAY_CONE   // 목표 방향 ±원뿔
        : Math.random() * TAU;                                // 전방위(기존)
      const sp = PART.SPRAY_SPEED * (0.5 + Math.random()) * (directed ? 1.2 : 1);
      p.alive = true; p.kind = KIND.SPRAY; p.shape = SHAPE.CIRCLE; p.additive = true;
      p.x = tileCenterPx(x); p.y = tileCenterPx(y);
      p.vx = Math.cos(a) * sp; p.vy = Math.sin(a) * sp - (directed ? 4 : 10); // 방향성은 상향 편향 최소화
      p.drag = PART.SPRAY_DRAG; p.grav = PART.SPRAY_GRAV;
      p.maxLife = p.life = PART.SPRAY_LIFE_MS * (0.7 + 0.5 * Math.random());
      p.size0 = s * PART.SPRAY_SIZE; p.size1 = s * PART.SPRAY_SIZE * 0.4;
      p.sway = 0; p.swayFreq = 0; p.phase = 0; p.rot = 0; p.spin = 0;
      p.tint = tint; p.alpha0 = 0.85;
      p.tileKey = -1; p.tracked = false;
      this._initSprite(p);
    }
  }

  // 가스 폭발/화점 파괴 버스트.
  spawnExplosion(x, y) {
    const s = CONFIG.TILE;
    for (let k = 0; k < PART.EXPLO_COUNT; k++) {
      const p = this._acquire();
      const a = Math.random() * TAU, sp = PART.EXPLO_SPEED * (0.4 + Math.random());
      p.alive = true; p.kind = KIND.EXPLOSION; p.shape = SHAPE.CIRCLE; p.additive = true;
      p.x = tileCenterPx(x); p.y = tileCenterPx(y);
      p.vx = Math.cos(a) * sp; p.vy = Math.sin(a) * sp;
      p.drag = PART.EXPLO_DRAG; p.grav = 0;
      p.maxLife = p.life = PART.EXPLO_LIFE_MS * (0.6 + 0.6 * Math.random());
      p.size0 = s * PART.EXPLO_SIZE * (0.7 + 0.5 * Math.random()); p.size1 = s * PART.EXPLO_SIZE * 0.2;
      p.sway = 0; p.swayFreq = 0; p.phase = 0; p.rot = 0; p.spin = 0;
      p.tint = mixHex(EMBER_HIGH_N, EMBER_LOW_N, Math.random());
      p.alpha0 = 0.95;
      p.tileKey = -1; p.tracked = false;
      this._initSprite(p);
    }
  }

  // 전력망 아크 스파크(§4.4). 점 버스트(기본) 또는 간선 따라 지직(bx,by 지정 시).
  // x,y[,bx,by] = 타일 정수 좌표. 계약 B18 spawnArcSpark(x,y) 는 그대로 유지(후행 인자만 옵셔널 추가).
  spawnArcSpark(x, y, bx = null, by = null, count = null) {
    const s = CONFIG.TILE;
    const tint = hexNum(PALETTE.oracle);
    const alongLine = bx !== null && by !== null;
    const n = count != null ? count : (alongLine ? PART.ARC_LINE_COUNT : PART.ARC_COUNT);
    const x1 = tileCenterPx(x), y1 = tileCenterPx(y);
    const x2 = alongLine ? tileCenterPx(bx) : x1, y2 = alongLine ? tileCenterPx(by) : y1;
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;   // 간선 수직 단위벡터(지터용)
    for (let k = 0; k < n; k++) {
      const p = this._acquire();
      let ox = x1, oy = y1;
      if (alongLine) {
        const t = Math.random();
        const perp = (Math.random() - 0.5) * s * PART.ARC_LINE_PERP;
        ox = x1 + dx * t + nx * perp;
        oy = y1 + dy * t + ny * perp;
      }
      const a = Math.random() * TAU, sp = PART.ARC_SPEED * (0.5 + Math.random());
      p.alive = true; p.kind = KIND.ARC; p.shape = SHAPE.TRI; p.additive = true;
      p.x = ox; p.y = oy;
      p.vx = Math.cos(a) * sp; p.vy = Math.sin(a) * sp;
      p.drag = PART.ARC_DRAG; p.grav = 0;
      p.maxLife = p.life = PART.ARC_LIFE_MS * (0.6 + 0.6 * Math.random());
      p.size0 = s * PART.ARC_SIZE; p.size1 = s * PART.ARC_SIZE * 0.3;
      p.sway = 0; p.swayFreq = 0; p.phase = 0; p.rot = a; p.spin = 0;
      p.tint = tint; p.alpha0 = 0.9;
      p.tileKey = -1; p.tracked = false;
      this._initSprite(p);
    }
  }

  // §9 긴급 살수: 3×3 광대역 소화제 버스트(소화제색). 초기 위치를 ±1타일에 분산 + 외향 분사.
  // 풀 상한(600)은 _acquire 재활용으로 자동 준수.
  spawnDouse(x, y) {
    const s = CONFIG.TILE;
    const tint = hexNum(PALETTE.suppressant);
    const cxp = tileCenterPx(x), cyp = tileCenterPx(y);
    for (let k = 0; k < PART.DOUSE_COUNT; k++) {
      const p = this._acquire();
      const ox = (Math.random() - 0.5) * 2 * PART.DOUSE_SPREAD * s;
      const oy = (Math.random() - 0.5) * 2 * PART.DOUSE_SPREAD * s;
      const a = Math.random() * TAU, sp = PART.DOUSE_SPEED * (0.4 + Math.random());
      p.alive = true; p.kind = KIND.SPRAY; p.shape = SHAPE.CIRCLE; p.additive = true;
      p.x = cxp + ox; p.y = cyp + oy;
      p.vx = Math.cos(a) * sp; p.vy = Math.sin(a) * sp - 24;
      p.drag = PART.DOUSE_DRAG; p.grav = PART.DOUSE_GRAV;
      p.maxLife = p.life = PART.DOUSE_LIFE_MS * (0.7 + 0.5 * Math.random());
      p.size0 = s * PART.DOUSE_SIZE * (0.8 + 0.5 * Math.random()); p.size1 = s * PART.DOUSE_SIZE * 0.4;
      p.sway = 0; p.swayFreq = 0; p.phase = 0; p.rot = 0; p.spin = 0;
      p.tint = tint; p.alpha0 = 0.85;
      p.tileKey = -1; p.tracked = false;
      this._initSprite(p);
    }
  }

  // §10.3/§11.3 화점 파괴 연출(강화): 잉걸 방사 버스트 + 진화 소화제 링. 기존 emitter 조합 재사용.
  spawnNodeKill(x, y) {
    this.spawnExplosion(x, y);                        // 가스/잉걸 방사
    this.spawnSpray(x, y, PALETTE.suppressant);       // 진화 소화제 링
  }

  // §11.3 보스 격파 대형 클리어 연출: 중심 + 방사 링 다중 폭발(기존 spawnExplosion 재사용).
  //   프랙셔널 타일 좌표 → tileCenterPx 가 연속 px 로 변환(방사 오프셋). 풀 상한(600)은 _acquire 자동 준수.
  spawnBossDefeat(x, y) {
    this.spawnExplosion(x, y);
    const n = PART.BOSS_BURST_RINGS, r = PART.BOSS_BURST_RADIUS;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * TAU;
      this.spawnExplosion(x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
  }

  // 발화 타일 순회 스폰(§10.3 강도 비례). 매 렌더 프레임 호출 — 타일 카운트 캡이 밀도를 자동 제한.
  emitFromFire(fireSim) {
    const tiles = fireSim && fireSim.burningTiles ? fireSim.burningTiles() : null;
    if (!tiles || tiles.length === 0) return;
    const grid = fireSim.grid;
    const span = FIRE.HEAT_MAX - FIRE.IGNITION;
    for (let i = 0; i < tiles.length; i++) {
      const tx = tiles[i].x, ty = tiles[i].y;
      let inten = 0.8, h = FIRE.IGNITION;
      if (grid && grid.heat) {
        h = grid.heat[grid.idx(tx, ty)];
        let n = (h - FIRE.IGNITION) / span;
        n = n < 0 ? 0 : n > 1 ? 1 : n;
        inten = 0.35 + 0.65 * n;
      }
      // §D-026-3: 고열(발화 ≥ IGNITION) 타일 상승 잔불 1~2/타일(flame 과 타일 캡 2 공유 → §10.3 총량 유지).
      if (h >= FIRE.IGNITION) {
        if (Math.random() < PART.EMBER_SPAWN_CHANCE) this.spawnEmber(tx, ty, inten);
        if (Math.random() < PART.EMBER_SPAWN_CHANCE * 0.45) this.spawnEmber(tx, ty, inten);
      }
      if (Math.random() < PART.FLAME_SPAWN_CHANCE * inten) this.spawnFlame(tx, ty, inten);
      if (Math.random() < PART.SMOKE_SPAWN_CHANCE * inten) this.spawnSmoke(tx, ty);
    }
  }

  // 매 렌더 프레임: 상승 + 흔들림 + 페이드. 만료 슬롯 회수(§10.3).
  tick(dtMS) {
    const dt = dtMS > PART.MAX_DT_MS ? PART.MAX_DT_MS : dtMS;
    const dtSec = dt / 1000;
    const decay = dtSec * 60;                 // 드래그를 프레임레이트 독립적으로
    const pool = this._pool;
    for (let i = 0; i < pool.length; i++) {
      const p = pool[i];
      if (!p.alive) continue;
      p.life -= dt;
      if (p.life <= 0) { this._kill(p); continue; }
      if (p.drag) { const f = Math.pow(p.drag, decay); p.vx *= f; p.vy *= f; }
      if (p.grav) p.vy += p.grav * dtSec;
      p.x += p.vx * dtSec; p.y += p.vy * dtSec;

      const sp = p.sprite;
      if (!sp) continue;                       // 헤드리스: 로직만
      const frac = p.life / p.maxLife;         // 1 → 0
      const age = 1 - frac;
      const px = p.size0 + (p.size1 - p.size0) * age;
      sp.scale.set(px / PART.TEX_SIZE);
      sp.x = p.x + (p.sway ? Math.sin(p.phase + age * p.swayFreq) * p.sway : 0);
      sp.y = p.y;
      sp.rotation = p.rot + p.spin * age;
      const fade = p.kind === KIND.SMOKE
        ? Math.min(1, age * 3) * frac
        : p.kind === KIND.FLAME ? Math.min(1, frac * 1.4)
        : p.kind === KIND.EMBER ? frac * frac // 잔불: 상승하며 부드럽게 소멸(끝에서 빠르게)
        : frac;
      sp.alpha = p.alpha0 * fade;
    }
  }

  // 활성 파티클 수(디버그/테스트).
  aliveCount() {
    let n = 0;
    for (let i = 0; i < this._pool.length; i++) if (this._pool[i].alive) n++;
    return n;
  }
}

// ─────────────────────────────────────────────────────────────
// 자가 테스트 (풀 상한/타일 캡 로직 — 헤드리스, 프로덕션 미호출)
// ─────────────────────────────────────────────────────────────
export function selfTest() {
  const checks = [];
  const ok = (name, cond, msg) => checks.push({ name, ok: !!cond, msg: cond ? '' : (msg || 'assert failed') });
  const cap = CONFIG.PARTICLE_CAP;

  // (1) 풀 크기 = PARTICLE_CAP, 헤드리스 스프라이트 없음
  {
    const ps = new ParticleSystem(null);
    ok('pool size = CAP', ps._pool.length === cap, `got ${ps._pool.length}`);
    ok('headless no sprite', ps._pool[0].sprite === null);
  }

  // (2) 타일당 불꽃 최대 2 (§10.3)
  {
    const ps = new ParticleSystem(null);
    const a = ps.spawnFlame(5, 5, 1), b = ps.spawnFlame(5, 5, 1), c = ps.spawnFlame(5, 5, 1);
    ok('flame1 ok', a !== null);
    ok('flame2 ok', b !== null);
    ok('flame3 blocked(null)', c === null);
    ok('tileCount=2', ps._tileCount.get(5 * PART.TILE_KEY_STRIDE + 5) === 2);
    ok('aliveCount=2', ps.aliveCount() === 2, `got ${ps.aliveCount()}`);
  }

  // (3) 풀 상한 절대 초과 없음 (700 타일 각 2 + 폭발 다수 시도)
  {
    const ps = new ParticleSystem(null);
    for (let t = 0; t < 700; t++) { ps.spawnFlame(t % 50, (t / 50) | 0, 1); ps.spawnFlame(t % 50, (t / 50) | 0, 1); }
    for (let e = 0; e < 20; e++) ps.spawnExplosion(1, 1);
    ok('alive ≤ CAP after overflow', ps.aliveCount() <= cap, `got ${ps.aliveCount()}`);
    ok('pool still = CAP', ps._pool.length === cap);
  }

  // (4) 재활용: 커서 랩어라운드 후에도 length 불변 + 예외 없음
  {
    const ps = new ParticleSystem(null);
    let threw = false;
    try { for (let i = 0; i < cap * 2 + 37; i++) ps.spawnExplosion(i % 28, (i % 16)); } catch (e) { threw = true; }
    ok('recycle no throw', !threw);
    ok('recycle length = CAP', ps._pool.length === cap);
    ok('recycle alive ≤ CAP', ps.aliveCount() <= cap, `got ${ps.aliveCount()}`);
  }

  // (5) tick 만료 회수 + 타일 카운트 정리
  {
    const ps = new ParticleSystem(null);
    ps.spawnFlame(3, 3, 1); ps.spawnFlame(3, 3, 1);
    ok('pre-tick alive=2', ps.aliveCount() === 2);
    for (let i = 0; i < 40; i++) ps.tick(PART.MAX_DT_MS); // 40×64=2560ms > 모든 수명
    ok('post-tick alive=0', ps.aliveCount() === 0, `got ${ps.aliveCount()}`);
    ok('tileCount cleared', ps._tileCount.size === 0, `got ${ps._tileCount.size}`);
  }

  // (6) 재활용이 이전 불꽃의 타일 카운트를 정리 (누수 없음)
  {
    const ps = new ParticleSystem(null);
    // 서로 다른 타일에 대량 불꽃 → 커서가 한 바퀴 돌며 초기 불꽃 슬롯 재활용
    for (let t = 0; t < 400; t++) { ps.spawnFlame(t % 40, ((t / 40) | 0) + 10, 1); }
    for (let t = 0; t < 400; t++) { ps.spawnFlame(t % 40, ((t / 40) | 0) + 10, 1); }
    // 총 타일 카운트 합 = 현재 생존 불꽃 수와 일치해야 함
    let sum = 0; ps._tileCount.forEach(v => sum += v);
    ok('tileCount sum == alive flames', sum === ps.aliveCount(), `sum ${sum} alive ${ps.aliveCount()}`);
    ok('every tile ≤ 2', [...ps._tileCount.values()].every(v => v <= PART.FLAME_PER_TILE));
  }

  // (7) 긴급 살수 버스트 + 간선 아크 (T3.4) — 스폰 & 풀 상한 절대 준수
  {
    const ps = new ParticleSystem(null);
    ps.spawnDouse(10, 8);
    ok('douse spawns DOUSE_COUNT', ps.aliveCount() === PART.DOUSE_COUNT, `got ${ps.aliveCount()}`);
    ok('douse ≤ CAP', ps.aliveCount() <= cap);
    // 간선 따라 아크(bx,by 지정) — 예외 없이 스폰, 상한 준수
    let threw = false;
    try { ps.spawnArcSpark(4, 4, 20, 4); } catch (e) { threw = true; }
    ok('arc-line no throw', !threw);
    ok('arc-line ≤ CAP', ps.aliveCount() <= cap);
    // 대량 살수 반복 후에도 풀 상한 불변
    for (let i = 0; i < 80; i++) ps.spawnDouse(i % 20, i % 12);
    ok('douse overflow ≤ CAP', ps.aliveCount() <= cap, `got ${ps.aliveCount()}`);
    ok('pool still = CAP after douse', ps._pool.length === cap);
  }

  // (8) 점 버스트 아크(계약 B18 spawnArcSpark(x,y)) 회귀 — 후행 인자 미지정 시 ARC_COUNT
  {
    const ps = new ParticleSystem(null);
    ps.spawnArcSpark(6, 6);
    ok('arc point-burst = ARC_COUNT', ps.aliveCount() === PART.ARC_COUNT, `got ${ps.aliveCount()}`);
  }

  // (9) VFX 폴리시(T7.1): 화점 파괴/보스 격파 연출 강화 — 스폰 & 풀 상한 절대 준수
  {
    const ps = new ParticleSystem(null);
    ps.spawnNodeKill(9, 9);
    ok('nodeKill = EXPLO+SPRAY', ps.aliveCount() === PART.EXPLO_COUNT + PART.SPRAY_COUNT, `got ${ps.aliveCount()}`);
    const ps2 = new ParticleSystem(null);
    let threw = false;
    try { ps2.spawnBossDefeat(20, 14); } catch (e) { threw = true; }
    ok('bossDefeat no throw', !threw);
    ok('bossDefeat = (RINGS+1)×EXPLO', ps2.aliveCount() === (PART.BOSS_BURST_RINGS + 1) * PART.EXPLO_COUNT, `got ${ps2.aliveCount()}`);
    for (let i = 0; i < 30; i++) ps2.spawnBossDefeat(i % 24, i % 16);
    ok('bossDefeat overflow ≤ CAP', ps2.aliveCount() <= cap, `got ${ps2.aliveCount()}`);
  }

  // (10) T-P1 방향성 분사(spawnSpray 옵셔널 목표 벡터) — 하위호환 + 스폰 수 + 풀 상한
  {
    const ps = new ParticleSystem(null);
    ps.spawnSpray(4, 4);                              // 기존 3인자 호출(전방위) — 하위호환
    ok('spray legacy = SPRAY_COUNT', ps.aliveCount() === PART.SPRAY_COUNT, `got ${ps.aliveCount()}`);
    const ps2 = new ParticleSystem(null);
    let threw = false;
    try { ps2.spawnSpray(4, 4, PALETTE.suppressant, 20, 8); } catch (e) { threw = true; } // 방향성
    ok('spray directed no throw', !threw);
    ok('spray directed = SPRAY_COUNT', ps2.aliveCount() === PART.SPRAY_COUNT, `got ${ps2.aliveCount()}`);
    // 방향성 속도 벡터가 대체로 목표(우상향) 방향인지 — vx>0 다수(원뿔이 목표를 향함)
    let towardCount = 0;
    for (const p of ps2._pool) if (p.alive && p.vx > 0) towardCount++;
    ok('spray directed biased to target (vx>0)', towardCount >= PART.SPRAY_COUNT - 1, `got ${towardCount}/${PART.SPRAY_COUNT}`);
    for (let i = 0; i < 200; i++) ps2.spawnSpray(i % 20, i % 12, PALETTE.suppressant, (i + 3) % 20, (i + 5) % 12);
    ok('spray directed overflow ≤ CAP', ps2.aliveCount() <= cap, `got ${ps2.aliveCount()}`);
  }

  // (11) §D-026-3 상승 잔불(spawnEmber) — 타일 캡(2) 공유 + additive + 풀 상한
  {
    const ps = new ParticleSystem(null);
    const a = ps.spawnEmber(7, 7, 1), b = ps.spawnEmber(7, 7, 1), c = ps.spawnEmber(7, 7, 1);
    ok('ember1 ok', a !== null);
    ok('ember2 ok', b !== null);
    ok('ember3 blocked(tile cap 2)', c === null);
    ok('ember additive', !!a && a.additive === true);
    ok('ember rises (vy<0)', !!a && a.vy < 0);
    // flame + ember 총량 타일 캡 2 공유(§10.3)
    const ps2 = new ParticleSystem(null);
    ps2.spawnEmber(3, 3, 1);
    const f = ps2.spawnFlame(3, 3, 1), f2 = ps2.spawnFlame(3, 3, 1);
    ok('ember+flame share tile cap', ps2.aliveCount() === 2 && f !== null && f2 === null, `alive ${ps2.aliveCount()}`);
    // 대량 잔불 후에도 풀 상한 불변 + 타일 캡 유지
    for (let i = 0; i < 500; i++) ps2.spawnEmber(i % 40, ((i / 40) | 0) + 6, 1);
    ok('ember overflow ≤ CAP', ps2.aliveCount() <= cap, `got ${ps2.aliveCount()}`);
    ok('every tile ≤ 2 (ember)', [...ps2._tileCount.values()].every(v => v <= PART.FLAME_PER_TILE));
  }

  const failed = checks.filter(c => !c.ok);
  return { name: 'particles', passed: checks.length - failed.length, failed: failed.length, checks };
}

if (typeof window !== 'undefined') window.__testParticles = selfTest;
