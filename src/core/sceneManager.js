// core/sceneManager.js — 씬 스택 라이프사이클. 계약 B8.
// 담당 지시서: §12.1 씬 플로우(Title↔캠페인↔엔드리스↔리포트↔도시).
//
// Scene 인터페이스 규약(모든 씬이 구현 — scenes/*는 B20):
//   init(ctx)     : 최초 1회. 컨테이너 생성·정적 자원 준비. ctx는 공유 컨텍스트.
//   show(params)  : 진입 시마다. 화면에 표시·입력 활성. (async 허용)
//   hide()        : 이탈 시마다. 표시 해제·입력 비활성.
//   tick()        : 로직 틱(고정 10tps). 씬이 세션을 구동할 때 사용.
//   render(dtMS)  : 렌더 프레임(가변). 카메라/보간/UI 갱신.
//   resize()      : 레터박스/뷰포트 변경 시.
// ctx = { app, scenes, save, audio, i18n, loop, platform, debug }
//
// 매니저는 라이프사이클만 담당. 디스플레이 리스트 마운트는 각 씬이 init/show에서 수행한다.

export class SceneManager {
  constructor(app, ctx) {
    this._app = app;
    this._ctx = ctx || {};
    this._ctx.scenes = this;           // 씬이 ctx.scenes로 내비게이션(계약 ctx 필드)
    this._scenes = new Map();
    this._inited = new Set();          // init 1회 보장
    this._currentName = null;
    this._currentScene = null;
  }

  register(name, scene) {
    this._scenes.set(name, scene);
    return this;
  }

  // switchTo: 현재 씬 hide → 대상 씬 (최초 1회 init) show. 대상 미등록 시 예외.
  async switchTo(name, params) {
    const next = this._scenes.get(name);
    if (!next) throw new Error(`SceneManager: 미등록 씬 '${name}'`);
    if (this._currentScene && typeof this._currentScene.hide === 'function') {
      this._currentScene.hide();
    }
    if (!this._inited.has(name)) {
      if (typeof next.init === 'function') next.init(this._ctx);
      this._inited.add(name);
    }
    this._currentName = name;
    this._currentScene = next;
    if (typeof next.show === 'function') await next.show(params);
    return next;
  }

  // 활성 씬 이름(계약 B8 current). 인스턴스는 currentScene.
  get current() { return this._currentName; }
  get currentScene() { return this._currentScene; }

  // 루프/리사이즈 전달(플러밍 헬퍼) — 현재 씬이 해당 메서드를 가질 때만 호출.
  tick() { if (this._currentScene && this._currentScene.tick) this._currentScene.tick(); }
  render(dtMS) { if (this._currentScene && this._currentScene.render) this._currentScene.render(dtMS); }
  resize() { if (this._currentScene && this._currentScene.resize) this._currentScene.resize(); }
}
