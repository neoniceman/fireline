// core/gameLoop.js — 고정 10tps 로직 틱 + 가변 렌더 분리 (지시서 §2.2 / 계약 B7)
// accumulator 패턴(rAF 기반, setInterval 아님). 배속 1/2/4 = TICK_MS 경계마다 로직 스텝 n회.
// 일시정지 중에도 렌더 핸들러는 계속 호출된다(전략 게임 표준 — §2.2).
import { CONFIG } from '../config.js';

// 스파이럴-오브-데스 방지: 한 렌더 프레임에서 소진 가능한 최대 TICK_MS 경계 수.
// (config.js 미보유 상수 — deviations 기재. 배속과 무관하게 캐치업 상한을 건다.)
const MAX_LOGIC_STEPS_PER_FRAME = 5;

export class GameLoop {
  constructor(app) {
    this._app = app;
    this._tickHandler = null;
    this._renderHandler = null;
    this._accumulator = 0; // 미소진 실시간(ms)
    this._now = 0; // 누적 로직 틱
    this._speed = CONFIG.SPEEDS[0]; // 1
    this._paused = false;
    this._running = false;
    this._onTick = this._onTick.bind(this);
  }

  setTickHandler(fn) {
    this._tickHandler = fn;
    return this;
  }

  setRenderHandler(fn) {
    this._renderHandler = fn;
    return this;
  }

  start() {
    if (this._running) return;
    this._running = true;
    this._accumulator = 0;
    this._app.ticker.add(this._onTick);
    this._app.ticker.start();
  }

  stop() {
    if (!this._running) return;
    this._running = false;
    this._app.ticker.remove(this._onTick);
  }

  get speed() {
    return this._speed;
  }

  setSpeed(n) {
    if (CONFIG.SPEEDS.includes(n)) this._speed = n;
    return this._speed;
  }

  get paused() {
    return this._paused;
  }

  setPaused(b) {
    this._paused = !!b;
    // 재개 시 정지 동안 쌓인 시간으로 폭주하지 않도록 잔여 누적 폐기.
    if (this._paused) this._accumulator = 0;
    return this._paused;
  }

  get now() {
    return this._now;
  }

  // v8 ticker 콜백: 인자로 Ticker 인스턴스를 받는다 (deltaMS 사용).
  _onTick(ticker) {
    const dtMS = ticker.deltaMS;

    if (!this._paused && this._tickHandler) {
      this._accumulator += dtMS;
      let boundaries = 0;
      while (this._accumulator >= CONFIG.TICK_MS && boundaries < MAX_LOGIC_STEPS_PER_FRAME) {
        for (let s = 0; s < this._speed; s++) {
          this._tickHandler();
          this._now++;
        }
        this._accumulator -= CONFIG.TICK_MS;
        boundaries++;
      }
      // 캡에 걸릴 만큼 뒤처졌으면(탭 비활성 복귀 등) 잔여 폐기 — 폭주 방지.
      if (this._accumulator >= CONFIG.TICK_MS) this._accumulator = 0;
    }

    // 렌더는 일시정지 여부와 무관하게 매 프레임 (UI/카메라/보간 계속 동작).
    if (this._renderHandler) this._renderHandler(dtMS);
  }
}
