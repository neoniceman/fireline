// entities/projectile.js — 발사체 풀 (직선 비행, 도달 시 onHit). 계약 B13.
// 담당 지시서: §5.2 DOUSER 분사(명중 판정) / §2.3 성능 예산(발사체 200 상한).
// 좌표계: 로직 타일 공간(소수 허용). 렌더러(content-vfx)가 tileCenterPx로 변환해 소비한다.
// 수치: 풀 크기는 config.js PROJECTILE_CAP. 비행 속도/색은 spawn 인자로 주입(매직 넘버 없음).

import { CONFIG } from '../config.js';

// 근접 판정 오차 허용치(부동소수) — 밸런스 수치 아님(수학 상수).
const ARRIVE_EPS = 1e-6;

// 풀 슬롯. 재사용 대상이므로 필드는 spawn에서 전부 재초기화한다.
class Projectile {
  constructor() {
    this.active = false;
    this.x = 0; this.y = 0;        // 현재 위치(타일)
    this.tx = 0; this.ty = 0;      // 목표 위치(타일)
    this.vx = 0; this.vy = 0;      // 틱당 이동(타일)
    this.speed = 0;                // 타일/틱
    this.remaining = 0;            // 목표까지 남은 거리(타일)
    this.kind = 'shot';            // 'shot'(화점 피해) | 'spray'(분사 이펙트)
    this.color = null;             // 렌더 힌트(선택) — 미지정 시 렌더러가 kind로 결정
    this.onHit = null;             // (proj) => void, 도달 1회
  }
}

export class ProjectileManager {
  constructor() {
    // 사전 할당 풀(§2.3). 활성 목록 list는 렌더 소비용(활성만).
    this._pool = [];
    this._free = [];
    for (let i = 0; i < CONFIG.PROJECTILE_CAP; i++) {
      const p = new Projectile();
      this._pool.push(p);
      this._free.push(p);
    }
    this.list = [];
  }

  // spawn: 풀에서 슬롯 획득 → 초기화. 풀 고갈 시 null(해당 발사 스킵 — 드물게 발생).
  spawn({ x, y, tx, ty, speed, kind = 'shot', color = null, onHit = null }) {
    const p = this._free.length ? this._free.pop() : null;
    if (!p) return null;
    const dx = tx - x, dy = ty - y;
    const dist = Math.hypot(dx, dy);
    p.active = true;
    p.x = x; p.y = y; p.tx = tx; p.ty = ty;
    p.speed = speed;
    p.remaining = dist;
    if (dist > ARRIVE_EPS) { p.vx = (dx / dist) * speed; p.vy = (dy / dist) * speed; }
    else { p.vx = 0; p.vy = 0; }
    p.kind = kind; p.color = color; p.onHit = onHit;
    this.list.push(p);
    return p;
  }

  // tick: 전 활성 발사체 1스텝 전진. 도달 시 onHit 호출 후 풀 반환(swap-remove).
  // 전방 순회 + 스왑 제거(제거 시 i 미증가) — 매 요소 정확히 1회 처리, 프레임당 할당 0.
  tick() {
    const list = this.list;
    let i = 0;
    while (i < list.length) {
      const p = list[i];
      p.remaining -= p.speed;
      if (p.remaining <= ARRIVE_EPS) {
        p.x = p.tx; p.y = p.ty;
        const cb = p.onHit;
        // 콜백 이전에 슬롯 반환(콜백 내 재spawn 안전 — 방금 반환분 재사용 무해).
        p.active = false; p.onHit = null;
        const last = list.length - 1;
        list[i] = list[last];
        list.pop();
        this._free.push(p);
        if (cb) cb(p);
        // i 미증가: 스왑으로 이동해 온 요소를 다음 루프에서 처리.
      } else {
        p.x += p.vx; p.y += p.vy;
        i++;
      }
    }
  }

  // 세션/씬 전환 시 전체 비활성화(누수 방지).
  clear() {
    for (const p of this.list) { p.active = false; p.onHit = null; this._free.push(p); }
    this.list.length = 0;
  }
}
