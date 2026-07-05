// core/rng.js — 시드 기반 결정성 난수 (지시서 §2.1, §3.3 절차 생성 재현성 / 계약 B1)
// node/브라우저 공용: window 접근 없음 (sim 소비자에서도 import 가능).

// mulberry32: 32bit 시드 → [0,1) 부동소수 생성기.
// 알고리즘 상수(0x6D2B79F5 등)는 해시 알고리즘 고유값 — 밸런스 수치 아님.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class RNG {
  constructor(seed = 0) {
    this._seed = seed >>> 0;
    this._next = mulberry32(this._seed);
  }

  next() {
    return this._next();
  }

  // [min, max) 실수
  range(min, max) {
    return min + this._next() * (max - min);
  }

  // [min, max] 정수 — 양끝 포함
  int(min, max) {
    return min + Math.floor(this._next() * (max - min + 1));
  }

  pick(arr) {
    return arr[Math.floor(this._next() * arr.length)];
  }

  chance(p) {
    return this._next() < p;
  }

  // 복사본을 Fisher–Yates 셔플하여 반환 (원본 불변)
  shuffle(arr) {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this._next() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }
}
