// ui/logToast.js — 관제 로그 토스트 (지시서 §1.2 스토리 전달 / §12.3 HUD 하단 로그 영역) / 계약 B19
// 담당: ui-ux. 화면 하단 슬라이드업 토스트. 두 가지 push 형태:
//   1) 스토리 블록: push({ lines:[{ko,en},...], onDone }) — 2~4줄, [스킵] 버튼(≥44px) + 5초 자동 닫힘(CONFIG.LOG_AUTOCLOSE_MS).
//   2) 일반 힌트(1줄): push({ko,en}) | push({key,vars}) | push({reason,ns}) | push({text}).
// 순차 큐 표시(동시 1건). i18n.lang 에 따라 ko/en 선택. 색=PALETTE, 문자열=i18n.t/데이터만.
// 배선(session.hooks.onLog/onStoryPoint → push)은 통합 T4.4 소관 — 본 클래스는 소비 전용.
// 규약: HTML DOM 금지(전부 Pixi), 매 프레임 재드로잉 금지(내용 변동 시에만 배경/텍스트 갱신).

import { Container, Graphics } from 'pixi.js';
import { CONFIG } from '../config.js';
import { PALETTE } from '../vfx/vectorArt.js';
import { Button, label, tr, UI, panelBg, reasonKey } from './uiKit.js';

// 토스트 레이아웃 지오메트리 상수 (밸런스 아님). 자동 닫힘/슬라이드는 config/상수 참조.
const LOG = Object.freeze({
  W: 720,
  PAD: 16,
  LINE_H: 22,
  MAX_LINES: 4,          // §1.2 2~4줄
  SKIP_W: 96,
  SKIP_H: CONFIG.TOUCH_MIN, // §12.2 ≥44px
  GAP: 12,               // 텍스트 영역 ↔ 스킵 버튼
  BOTTOM_OFFSET: 76,     // 하단 HUD 바(64) 위로 띄우는 간격
  SLIDE_MS: 220,         // 슬라이드 인/아웃 시간
});

export class LogToast {
  constructor(ctx) {
    this.ctx = ctx;
    this.t = tr(ctx);

    this.container = new Container();
    this.container.label = 'logToast';
    this.container.visible = false;

    // 패널 배경 + 텍스트 라인(재사용) + 스킵 버튼.
    this._bg = new Graphics();
    this.container.addChild(this._bg);

    this._lines = [];
    for (let i = 0; i < LOG.MAX_LINES; i++) {
      const ln = label('', { size: UI.SIZE_MD, color: PALETTE.uiAccent, weight: '500' });
      ln.visible = false;
      // 스토리 라인 자동 줄바꿈(긴 문장 대비). 폭은 layout에서 확정.
      ln.style.wordWrap = true;
      ln.style.wordWrapWidth = LOG.W - LOG.SKIP_W - LOG.PAD * 3 - LOG.GAP;
      ln.style.lineHeight = LOG.LINE_H;
      this._lines.push(ln);
      this.container.addChild(ln);
    }

    this._skip = new Button({
      text: this.t('log.skip'),
      w: LOG.SKIP_W, h: LOG.SKIP_H,
      color: PALETTE.uiPrimary, fill: PALETTE.road, size: UI.SIZE_SM,
      onTap: () => this._advance(),
    });
    this.container.addChild(this._skip.container);

    // 큐/재생 상태.
    this._queue = [];
    this._current = null;   // 정규화된 아이템 {lines:[str], onDone, story}
    this._active = false;   // 현재 표시 중(카운트다운 진행)
    this._elapsed = 0;      // 자동 닫힘 누적 ms
    this._panelH = 0;

    // 슬라이드 애니메이션 상태.
    this._anim = 0;         // 0=정지, 1=진입, -1=퇴장
    this._animT = 0;        // 0..1 진행
    this._shownY = 0;       // 표시 목표 y
    this._hiddenY = CONFIG.LOGICAL_H; // 화면 밖(아래)

    this._layoutBase();
  }

  // ── 공개 API ──
  // 스토리 블록 또는 1줄 힌트를 큐에 추가. 재생 중이 아니면 즉시 시작.
  push(item) {
    const norm = this._normalize(item);
    if (!norm) return this;
    this._queue.push(norm);
    if (!this._active) this._next();
    return this;
  }

  // 전체 초기화(씬 이탈/세션 교체 시). 진행 콜백은 호출하지 않음.
  clear() {
    this._queue.length = 0;
    this._current = null;
    this._active = false;
    this._elapsed = 0;
    this._anim = 0;
    this.container.visible = false;
    return this;
  }

  get isShowing() { return this._active; }

  // ── 정규화: 스토리 블록 / 1줄 힌트를 {lines:[str], onDone, story} 로 통일 ──
  _normalize(item) {
    if (!item) return null;
    if (Array.isArray(item.lines) && item.lines.length) {
      const lines = item.lines.slice(0, LOG.MAX_LINES).map((l) => this._toText(l)).filter((s) => s.length > 0);
      if (!lines.length) return null;
      return { lines, onDone: (typeof item.onDone === 'function') ? item.onDone : null, story: true };
    }
    const s = this._toText(item);
    if (!s) return null;
    return { lines: [s], onDone: (typeof item.onDone === 'function') ? item.onDone : null, story: false };
  }

  // 라인/엔트리 → 표시 문자열. {ko,en}=lang 선택 / {key,vars}=i18n / {reason,ns}=실패매핑 / {text}=원문 / string.
  _toText(line) {
    if (line == null) return '';
    if (typeof line === 'string') return line;
    if (line.ko != null || line.en != null) {
      const lang = (this.ctx && this.ctx.i18n && this.ctx.i18n.lang) || 'en';
      return String((lang === 'ko' ? line.ko : line.en) || line.en || line.ko || '');
    }
    if (line.key) return this.t(line.key, line.vars);
    if (line.reason) return this.t(reasonKey(line.reason, line.ns || 'build'));
    if (line.text) return String(line.text);
    return '';
  }

  // 다음 아이템 표시. 큐가 비면 슬라이드 아웃.
  _next() {
    if (!this._queue.length) {
      this._active = false;
      if (this.container.visible) this._startAnim(-1);
      return;
    }
    this._current = this._queue.shift();
    this._active = true;
    this._elapsed = 0;
    this._render(this._current);
    this.container.visible = true;
    this._startAnim(1);
  }

  // 현재 아이템 종료(스킵/자동닫힘) → onDone 호출 후 다음.
  _advance() {
    if (!this._current) return;
    const done = this._current.onDone;
    this._current = null;
    this._active = false;
    if (done) { try { done(); } catch (e) { /* 콜백 오류 격리 */ } }
    this._next();
  }

  // ── 렌더 프레임(가변) — 자동 닫힘 카운트 + 슬라이드 애니메이션 ──
  tick(dtMS) {
    const dt = dtMS || 0;
    if (this._anim !== 0) this._stepAnim(dt);
    if (!this._active) return;
    this._elapsed += dt;
    if (this._elapsed >= CONFIG.LOG_AUTOCLOSE_MS) this._advance();
  }

  _startAnim(dir) {
    this._anim = dir;
    this._animT = dir === 1 ? 0 : 1;
  }

  _stepAnim(dt) {
    const step = dt / LOG.SLIDE_MS;
    this._animT += this._anim * step;
    let p;
    if (this._anim === 1) {
      if (this._animT >= 1) { this._animT = 1; this._anim = 0; }
      p = this._ease(this._animT);
    } else {
      if (this._animT <= 0) { this._animT = 0; this._anim = 0; this.container.visible = false; }
      p = this._ease(Math.max(0, this._animT));
    }
    this.container.y = this._hiddenY + (this._shownY - this._hiddenY) * p;
  }

  _ease(t) { return 1 - (1 - t) * (1 - t); } // easeOutQuad

  // 내용 반영: 라인 텍스트/가시성 + 패널 높이 + 스킵 버튼 배치 + 배경.
  _render(item) {
    const lines = item.lines;
    const textW = LOG.W - LOG.SKIP_W - LOG.PAD * 3 - LOG.GAP;
    let ty = LOG.PAD;
    for (let i = 0; i < this._lines.length; i++) {
      const ln = this._lines[i];
      if (i < lines.length) {
        ln.text = lines[i];
        ln.style.wordWrapWidth = textW;
        ln.x = LOG.PAD;
        ln.y = ty;
        ln.visible = true;
        // 실제 높이(줄바꿈 반영) — 렌더러 없으면 LINE_H 폴백.
        const h = (typeof ln.height === 'number' && ln.height > 0) ? ln.height : LOG.LINE_H;
        ty += h + 4;
      } else {
        ln.visible = false;
        ln.text = '';
      }
    }
    const bodyH = Math.max(ty + LOG.PAD - 4, LOG.SKIP_H + LOG.PAD * 2);
    this._panelH = bodyH;

    // 스킵 버튼: 패널 우측, 세로 중앙. 힌트(1줄) 모드도 스킵 노출(§1.2 스킵 필수).
    this._skip.setLabel(this.t('log.skip'));
    this._skip.setPosition(LOG.W - LOG.PAD - LOG.SKIP_W, (bodyH - LOG.SKIP_H) / 2);
    this._skip.container.visible = true;

    this._drawBg(bodyH);
    this._reposition();
  }

  _drawBg(h) {
    panelBg(this._bg, LOG.W, h, {
      fill: PALETTE.bg, alpha: 0.94,
      stroke: PALETTE.uiAccent, strokeAlpha: 0.35,
    });
    // 상단 강조 라인(관제 장치 톤).
    this._bg.moveTo(LOG.PAD, 6).lineTo(LOG.W - LOG.PAD, 6)
      .stroke({ width: UI.STROKE, color: PALETTE.suppressant, alpha: 0.5, cap: 'round' });
  }

  _layoutBase() {
    this.container.x = Math.round((CONFIG.LOGICAL_W - LOG.W) / 2);
    this._reposition();
  }

  // 표시/은닉 y 산출(하단 HUD 바 위). 애니메이션이 없으면 즉시 위치.
  _reposition() {
    const H = CONFIG.LOGICAL_H;
    this._shownY = H - LOG.BOTTOM_OFFSET - this._panelH;
    this._hiddenY = H + 8;
    if (this._anim === 0) this.container.y = this._active ? this._shownY : this._hiddenY;
  }

  resize() {
    this._layoutBase();
  }
}
