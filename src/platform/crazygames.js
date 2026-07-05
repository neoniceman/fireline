// platform/crazygames.js — CrazyGames SDK 래퍼 (지시서 §13, 계약 B21). 담당: content-vfx.
// 참조: D-022-3/4/5(리워드 2지점·happytime·gameplayStart/Stop), balance.js ADS(광고 지점 태그).
//
// 규약:
//   - SDK 존재 감지(window.CrazyGames?.SDK) → 부재 시 전 메서드 안전 no-op, sdkAvailable=false
//     (로컬/타 포털 실행 보장). 미드롤 강제 광고 없음 — 리워드 2지점만.
//   - showRewarded(tag) → Promise<boolean>: no-op(SDK 부재/실패) 시 false, 광고 완료 시 true.
//   - 광고 지점 태그 상수는 balance.js ADS 참조(여기서 정의하지 않음).
//   - 외부 스크립트 로드 코드 없음(§0.4). SDK 는 호스트(CrazyGames 포털)가 주입한 전역만 소비.

// SDK 함수 안전 호출(부재/예외 격리).
function _call(fn, ...args) {
  if (typeof fn !== 'function') return undefined;
  try { return fn(...args); } catch (_) { return undefined; }
}

export const Platform = {
  sdkAvailable: false,
  _sdk: null,
  _initDone: false,

  // 전역 SDK 감지 + 초기화(있으면). 항상 resolve(throw 없음).
  async init() {
    if (this._initDone) return this.sdkAvailable;
    this._initDone = true;
    const G = (typeof window !== 'undefined') ? window : (typeof globalThis !== 'undefined' ? globalThis : {});
    const sdk = G && G.CrazyGames && G.CrazyGames.SDK ? G.CrazyGames.SDK : null;
    if (!sdk) { this.sdkAvailable = false; return false; }
    this._sdk = sdk;
    try {
      if (typeof sdk.init === 'function') { const r = sdk.init(); if (r && typeof r.then === 'function') await r; }
      this.sdkAvailable = true;
    } catch (_) {
      this._sdk = null; this.sdkAvailable = false;
    }
    return this.sdkAvailable;
  },

  // 웨이브 시작(D-022-5). SDK 부재 시 no-op.
  gameplayStart() {
    if (!this.sdkAvailable || !this._sdk) return;
    _call(this._sdk.game && this._sdk.game.gameplayStart);
  },

  // 웨이브 종료·일시정지(D-022-5). no-op 안전.
  gameplayStop() {
    if (!this.sdkAvailable || !this._sdk) return;
    _call(this._sdk.game && this._sdk.game.gameplayStop);
  },

  // 보스 격파·챕터 클리어의 "기쁜 순간"(§13, D-022-4). no-op 안전.
  happytime() {
    if (!this.sdkAvailable || !this._sdk) return;
    _call(this._sdk.game && this._sdk.game.happytime);
  },

  // 리워드 광고(§13 2지점: 오프라인 보상 ×2 / 코어 30% 부활). tag = balance.js ADS.*
  //   → Promise<boolean>: 완료(보상 지급 가능) true, 그 외 false. throw 없음.
  async showRewarded(tag) {
    if (!this.sdkAvailable || !this._sdk || !this._sdk.ad || typeof this._sdk.ad.requestAd !== 'function') return false;
    return new Promise((resolve) => {
      let settled = false;
      const done = (v) => { if (!settled) { settled = true; resolve(v); } };
      try {
        this._sdk.ad.requestAd('rewarded', {
          adStarted: () => {},
          adFinished: () => done(true),      // 시청 완료 → 보상
          adError: () => done(false),        // 광고 없음/실패 → 무보상
        }, tag);
      } catch (_) { done(false); }
    });
  },
};

// ─────────────────────────────────────────────────────────────
// 자가 테스트 (no-op 폴백 경로 + 모의 SDK 리워드 grant/deny). 프로덕션 미호출.
// ─────────────────────────────────────────────────────────────
export async function selfTest() {
  const checks = [];
  const ok = (name, cond, msg) => checks.push({ name, ok: !!cond, msg: cond ? '' : (msg || 'assert failed') });

  // (1) SDK 부재 no-op 경로: 감지 실패 → sdkAvailable=false, 전 메서드 무해, showRewarded=false.
  {
    const P = { ...Platform, sdkAvailable: false, _sdk: null, _initDone: false };
    // 전역에 CrazyGames 없음을 가정하고 init.
    const g = (typeof window !== 'undefined') ? window : globalThis;
    const prev = g.CrazyGames; try { delete g.CrazyGames; } catch (_) { g.CrazyGames = undefined; }
    const avail = await P.init();
    ok('no sdk → unavailable', avail === false && P.sdkAvailable === false);
    let threw = false;
    try { P.gameplayStart(); P.gameplayStop(); P.happytime(); } catch (_) { threw = true; }
    ok('no-op methods no throw', !threw);
    const r = await P.showRewarded('offline_x2');
    ok('no-op showRewarded → false', r === false);
    if (prev !== undefined) g.CrazyGames = prev;
  }

  // (2) 모의 SDK: init 성공, gameplay/happytime 호출 전달, 리워드 grant/deny.
  {
    const calls = [];
    let grant = true;
    const mockSdk = {
      init: () => Promise.resolve(),
      game: { gameplayStart: () => calls.push('start'), gameplayStop: () => calls.push('stop'), happytime: () => calls.push('happy') },
      ad: { requestAd: (_type, cb) => { calls.push('ad'); grant ? cb.adFinished() : cb.adError(); } },
    };
    const P = { ...Platform, sdkAvailable: false, _sdk: null, _initDone: false };
    const g = (typeof window !== 'undefined') ? window : globalThis;
    const prev = g.CrazyGames; g.CrazyGames = { SDK: mockSdk };
    const avail = await P.init();
    ok('mock sdk → available', avail === true && P.sdkAvailable === true);
    P.gameplayStart(); P.gameplayStop(); P.happytime();
    ok('gameplay/happytime forwarded', calls.includes('start') && calls.includes('stop') && calls.includes('happy'));
    grant = true; const g1 = await P.showRewarded('offline_x2');
    ok('rewarded grant → true', g1 === true);
    grant = false; const g2 = await P.showRewarded('revive');
    ok('rewarded deny → false', g2 === false);
    if (prev !== undefined) g.CrazyGames = prev; else { try { delete g.CrazyGames; } catch (_) { g.CrazyGames = undefined; } }
  }

  const failed = checks.filter(c => !c.ok);
  return { name: 'crazygames', passed: checks.length - failed.length, failed: failed.length, checks };
}

if (typeof window !== 'undefined') window.__testPlatform = selfTest;
