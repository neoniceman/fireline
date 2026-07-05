// scenes/cityScene.js — 프레스티지 도시 뷰 (지시서 §8.2 도시 재건 / §8.1 RF / §12.1 씬 플로우) / 계약 B20 (Scene B8)
// 담당: ui-ux. 탑다운 벡터 도시 조감(content-vfx drawCityTier 소비 — 병렬 T6.4, 폴백 가드) + RF 잔액 +
//   12종 영구 업그레이드 구매 카드(카테고리 그룹: 인프라 3/드론 4/경제 2/관제 3). 각 카드: 이름/현재 단계/최대(surge 2)/
//   효과/비용/[구매] 버튼. RF 부족·만렙 시 비활성. 구매 → buyUpgrade 소비, 티어 변화 시 도시 뷰 갱신. [뒤로]→타이틀.
//   업그레이드 수치·티어 임계값은 balance.js PRESTIGE(D-010-11·12), 광고 지점은 §13(M7). 매직 넘버 금지.
// 구매 트랜잭션: 통합(T6.2)이 ctx.prestige.buyUpgrade를 주입하면 그것을 소비, 없으면 balance.js 기반
//   canonical 폴백(buyUpgradeLocal)으로 동작(자립 실행·스모크 테스트). interfaceRequests 참조.
// 규약: 색=PALETTE, 문자열=i18n.t만, 터치 타겟 ≥ CONFIG.TOUCH_MIN, HTML DOM 금지(전부 Pixi).

import { Container, Graphics } from 'pixi.js';
import { CONFIG } from '../config.js';
import { PRESTIGE } from '../data/balance.js';
import { PALETTE } from '../vfx/vectorArt.js';
import * as vectorArt from '../vfx/vectorArt.js';   // drawCityTier 폴백 가드용 네임스페이스(미export여도 undefined — throw 없음)
import { Button, label, panelBg, tr, UI } from '../ui/uiKit.js';

const TITLE_SCENE = 'title';

// ── 12종 업그레이드 카테고리 그룹(§8.2) — 스모크 테스트 소비(4그룹·12키). 순서 고정. ──
export const CITY_CATEGORIES = Object.freeze([
  { key: 'infra',   labelKey: 'city.cat.infra',   color: PALETTE.firewall, items: ['fireproof', 'waterway', 'smartgrid'] },
  { key: 'drone',   labelKey: 'city.cat.drone',   color: PALETTE.douser,   items: ['douserPow', 'wardenPow', 'oraclePow', 'shepherdPow'] },
  { key: 'economy', labelKey: 'city.cat.economy', color: PALETTE.shepherd, items: ['budget', 'salvage'] },
  { key: 'control', labelKey: 'city.cat.control', color: PALETTE.oracle,   items: ['offlineProto', 'forecast', 'surge'] },
]);

// 드론 계열 카드 강조색(계열 팔레트). 그 외는 카테고리 색.
const DRONE_ACCENT = Object.freeze({
  douserPow: PALETTE.douser, wardenPow: PALETTE.warden, oraclePow: PALETTE.oracle, shepherdPow: PALETTE.shepherd,
});

// 레이아웃 지오메트리 상수(드로잉 전용 — 밸런스 수치 아님).
const CITY = Object.freeze({
  TITLE_SIZE: 30,
  BACK_W: 110,
  MARGIN: 20,
  TOPBAR_Y: 30,
  VIEW_X: 20, VIEW_Y: 84, VIEW_W: 508, VIEW_H: 616,
  PANEL_X: 548, PANEL_Y: 84, PANEL_W: 712, PANEL_H: 616,
  HEADER_H: 24,
  HEADER_GAP: 2,
  CARD_H: 118,
  CARD_GAP: 10,
  SECTION_GAP: 8,
  CARD_PAD: 10,
});

// ── 순수 헬퍼(스모크 테스트 소비 · Pixi 비의존) ─────────────────────────

// 도시 시각 티어(§8.2): 누적 업그레이드 단계 합 → TIER_THRESHOLDS(D-010-12) 인덱스(0~5).
export function cityTierFor(upgrades) {
  const u = upgrades || {};
  let sum = 0;
  for (const key of Object.keys(PRESTIGE.UPGRADES)) sum += (u[key] || 0);
  const th = PRESTIGE.TIER_THRESHOLDS;
  let tier = 0;
  for (let i = 0; i < th.length; i++) if (sum >= th[i]) tier = i;
  return tier;
}

// 카드 상태(현재 단계·비용·구매 가능). 비용 = PRESTIGE.upgradeCost(base, lv) (D-010-11, balance.js).
export function cardState(save, key) {
  const def = PRESTIGE.UPGRADES[key];
  const meta = (save && save.meta) || {};
  const lv = (meta.upgrades && meta.upgrades[key]) || 0;
  const max = def ? def.max : 0;
  const maxed = lv >= max;
  const cost = def ? PRESTIGE.upgradeCost(def.base, lv) : 0;
  const rf = meta.rf || 0;
  const affordable = rf >= cost;
  return { lv, max, cost, rf, maxed, affordable, canBuy: !maxed && affordable };
}

// canonical RF 정산 폴백(§8.1/§8.2, D-010-11·12) — save.meta에 직접 반영. 저장(save.save)은 호출측이 수행.
//   통합이 ctx.prestige.buyUpgrade를 주입하면 이 폴백은 사용되지 않는다(interfaceRequests).
export function buyUpgradeLocal(save, key) {
  const def = PRESTIGE.UPGRADES[key];
  const meta = save && save.meta;
  if (!def || !meta || !meta.upgrades) return { ok: false, reason: 'no_upgrade' };
  const lv = meta.upgrades[key] || 0;
  if (lv >= def.max) return { ok: false, reason: 'max_level' };
  const cost = PRESTIGE.upgradeCost(def.base, lv);
  if ((meta.rf || 0) < cost) return { ok: false, reason: 'insufficient_rf' };
  meta.rf -= cost;
  meta.upgrades[key] = lv + 1;
  const tier = cityTierFor(meta.upgrades);
  const tierChanged = tier !== meta.cityTier;
  meta.cityTier = tier;
  return { ok: true, key, lv: lv + 1, cost, rf: meta.rf, tier, tierChanged };
}

// drawCityTier 폴백(content-vfx T6.4 미도착 시) — tier↑에 따라 건물 수·높이·네온 밀도 증가(폐허→네온 메트로폴리스).
//   결정론(셀 인덱스 해시) — 재드로잉 시 깜빡임 없음. content-vfx가 export를 추가하면 자동 대체(호출 시점 판정).
function fallbackDrawCityTier(g, tier, w, h) {
  const t = Math.max(0, Math.min(5, tier | 0));
  g.clear();
  g.roundRect(0, 0, w, h, UI.RADIUS).fill({ color: PALETTE.bg, alpha: 1 })
    .stroke({ width: UI.STROKE, color: PALETTE.grid, alpha: 0.8, join: 'round' });
  const cols = 7;
  const rows = 9;
  const cw = w / cols;
  const chh = h / rows;
  const neon = 0.10 + t * 0.15;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const seed = (r * 31 + c * 17 + 7);
      if ((seed % 5) > (1 + t)) continue;                 // tier↑ → 건물 밀도↑
      const bh = chh * (0.18 + 0.12 * t + 0.05 * ((seed >> 2) % 4)); // tier↑ → 높이↑
      const bx = c * cw + cw * 0.18;
      const by = r * chh + (chh - bh);
      const bw = cw * 0.64;
      g.rect(bx, by, bw, bh).fill({ color: PALETTE.high, alpha: 0.5 + t * 0.06 })
        .stroke({ width: 1, color: PALETTE.uiPrimary, alpha: 0.22 });
      if (t >= 1 && (seed % 3) === 0) {
        g.rect(bx + bw * 0.28, by + bh * 0.2, bw * 0.44, 3).fill({ color: PALETTE.oracle, alpha: neon });
      }
    }
  }
}

// ── 업그레이드 구매 카드(Container) ────────────────────────────────────
class UpgradeCard {
  constructor(key, accent, t, onBuy) {
    this.key = key;
    this.t = t;
    this.last = null;

    this.container = new Container();
    this.container.label = `card-${key}`;
    this._bg = new Graphics();
    this._name = label(t(`city.up.${key}.name`), { size: UI.SIZE_MD, color: PALETTE.uiAccent, weight: '700' });
    this._step = label('', { size: UI.SIZE_SM, color: accent, weight: '700' });
    this._effect = label(t(`city.up.${key}.effect`), { size: UI.SIZE_SM, color: PALETTE.uiPrimary, weight: '500' });
    this._buy = new Button({
      text: '', w: CONFIG.TOUCH_MIN, h: CONFIG.TOUCH_MIN,
      color: accent, fill: PALETTE.bg, size: UI.SIZE_SM, textColor: PALETTE.uiAccent,
      onTap: () => onBuy(key),
    });
    this.container.addChild(this._bg, this._name, this._step, this._effect, this._buy.container);
  }

  layout(x, y, w, h) {
    this.container.x = x;
    this.container.y = y;
    const p = CITY.CARD_PAD;
    this._bg.clear();
    this._bg.roundRect(0, 0, w, h, UI.RADIUS)
      .fill({ color: PALETTE.road, alpha: 0.85 })
      .stroke({ width: UI.STROKE, color: PALETTE.uiPrimary, alpha: 0.4, join: 'round' });
    this._name.x = p; this._name.y = 8;
    this._step.x = p; this._step.y = 30;
    this._effect.x = p; this._effect.y = 48;
    // 구매 버튼: 카드 하단, 내부 폭 채움(≥ CONFIG.TOUCH_MIN).
    const bw = Math.max(CONFIG.TOUCH_MIN, w - p * 2);
    this._buy.setPosition(p, h - CONFIG.TOUCH_MIN - 8);
    this._relayoutButton(bw);
  }

  // 버튼 폭 변경 반영(Button은 생성 시 폭 고정 — 배경/라벨/hit 재계산).
  _relayoutButton(bw) {
    const btn = this._buy;
    btn.w = bw;
    btn.container.hitArea.width = bw;
    btn.container.hitArea.height = btn.h;
    btn._label.x = bw / 2;
    btn._label.y = btn.h / 2;
    btn._draw();
  }

  // 정적 라벨(이름/효과) 언어 재적용(§0.2). 동적(단계/구매)은 refresh가 담당.
  applyTexts() {
    this._name.text = this.t(`city.up.${this.key}.name`);
    this._effect.text = this.t(`city.up.${this.key}.effect`);
  }

  refresh(save) {
    const st = cardState(save, this.key);
    this.last = st;
    this._step.text = this.t('city.step', { lv: st.lv, max: st.max });
    if (st.maxed) {
      this._buy.setLabel(this.t('city.maxed'));
      this._buy.setEnabled(false);
    } else {
      this._buy.setLabel(this.t('city.buy', { c: st.cost }));
      this._buy.setEnabled(st.affordable);        // RF 부족 시 비활성
      this._buy.setDim(st.affordable ? 1 : UI.DISABLED_ALPHA);
    }
    return st;
  }

  get enabled() { return this._buy._enabled; }
}

export class CityScene {
  constructor(ctx) {
    this.ctx = ctx;
    this.t = tr(ctx);
    this._lastTier = -1;

    this.container = new Container();
    this.container.label = 'city';

    this._bg = new Graphics();
    this.container.addChild(this._bg);

    // 도시 조감(좌) — drawCityTier 소비.
    this._cityWrap = new Container();
    this._cityGfx = new Graphics();
    this._cityWrap.addChild(this._cityGfx);
    this._tierLabel = label('', { size: UI.SIZE_MD, color: PALETTE.uiAccent, weight: '700', align: 'left' });
    this.container.addChild(this._cityWrap, this._tierLabel);

    // 상단 바: [뒤로] + 타이틀 + RF 잔액.
    this._title = label(this.t('city.title'), { size: CITY.TITLE_SIZE, color: PALETTE.uiAccent, weight: '800', align: 'center' });
    this._title.anchor.set(0.5);
    this._rfText = label('', { size: UI.SIZE_LG, color: PALETTE.shepherd, weight: '800', align: 'right' });
    this._rfText.anchor.set(1, 0.5);
    this._back = new Button({
      text: this.t('city.back'),
      w: CITY.BACK_W, h: CONFIG.TOUCH_MIN,
      color: PALETTE.uiPrimary, fill: PALETTE.road, size: UI.SIZE_MD,
      onTap: () => this._toTitle(),
    });
    this.container.addChild(this._title, this._rfText, this._back.container);

    // 카테고리 헤더 + 12 카드 생성.
    this._headers = [];
    this._cards = [];
    this._cardByKey = {};
    for (const cat of CITY_CATEGORIES) {
      const hdr = label(this.t(cat.labelKey), { size: UI.SIZE_MD, color: cat.color, weight: '800', align: 'left' });
      this._headers.push({ cat, node: hdr });
      this.container.addChild(hdr);
      for (const key of cat.items) {
        const accent = DRONE_ACCENT[key] || cat.color;
        const card = new UpgradeCard(key, accent, this.t, (k) => this._buy(k));
        this._cards.push(card);
        this._cardByKey[key] = card;
        this.container.addChild(card.container);
      }
    }

    this.resize();
  }

  // ── Scene 인터페이스(B8) ──
  init(ctx) { if (ctx) this.ctx = ctx; return this; }

  show() {
    this.container.visible = true;
    this._applyTexts();                  // 언어 전환 후 진입 시 정적 라벨 재빌드(§0.2 즉시 반영)
    this._lastTier = -1;                 // 강제 재드로잉
    this._refreshAll();
    this.resize();
    this._syncCity();
  }

  // 정적 라벨 언어 재적용(타이틀/뒤로/카테고리 헤더/카드 이름·효과).
  _applyTexts() {
    this._title.text = this.t('city.title');
    this._back.setLabel(this.t('city.back'));
    for (const h of this._headers) h.node.text = this.t(h.cat.labelKey);
    for (const card of this._cards) card.applyTexts();
  }

  hide() { this.container.visible = false; }
  tick() {}
  render() {}

  _save() { return this.ctx && this.ctx.save && this.ctx.save.data; }

  // 구매: 주입된 gameplay-systems 인터페이스 우선(ctx.prestige.buyUpgrade), 없으면 canonical 폴백.
  _purchase(key) {
    const inj = this.ctx && this.ctx.prestige;
    if (inj && typeof inj.buyUpgrade === 'function') return inj.buyUpgrade(key);
    const res = buyUpgradeLocal(this._save(), key);
    if (res.ok && this.ctx && this.ctx.save && typeof this.ctx.save.save === 'function') this.ctx.save.save();
    return res;
  }

  _buy(key) {
    const res = this._purchase(key);
    if (!res || !res.ok) return;                 // 부족·만렙은 버튼 비활성으로 이미 차단(방어적 재확인)
    if (this.ctx.audio) this.ctx.audio.play('upgrade');
    this._refreshAll();                          // RF 감소 → 전 카드 구매 가능 재평가
    this._syncCity();                            // 티어 변화 시 도시 뷰 갱신
  }

  // RF 잔액 · 티어 라벨 · 전 카드 상태 갱신.
  _refreshAll() {
    const save = this._save();
    const rf = (save && save.meta && save.meta.rf) || 0;
    this._rfText.text = this.t('city.rf', { n: rf });
    for (const card of this._cards) card.refresh(save);
    const tier = this._currentTier();
    const maxTier = PRESTIGE.TIER_THRESHOLDS.length - 1;
    this._tierLabel.text = this.t('city.tier', { n: tier, max: maxTier });
  }

  _currentTier() {
    const save = this._save();
    return cityTierFor(save && save.meta && save.meta.upgrades);
  }

  // 티어 변화 시에만 도시 뷰 재드로잉(perf). drawCityTier는 호출 시점에 판정(content-vfx 대체 자동 반영).
  _syncCity() {
    const tier = this._currentTier();
    if (tier === this._lastTier) return;
    this._lastTier = tier;
    const draw = (vectorArt && typeof vectorArt.drawCityTier === 'function') ? vectorArt.drawCityTier : fallbackDrawCityTier;
    draw(this._cityGfx, tier, CITY.VIEW_W, CITY.VIEW_H);
  }

  _toTitle() {
    if (this.ctx.audio) this.ctx.audio.play('uiClick');
    const scenes = this.ctx && this.ctx.scenes;
    if (!scenes || typeof scenes.switchTo !== 'function') return;
    Promise.resolve(scenes.switchTo(TITLE_SCENE)).catch(() => {});
  }

  resize() {
    const W = CONFIG.LOGICAL_W;
    const H = CONFIG.LOGICAL_H;
    this._bg.clear();
    this._bg.rect(0, 0, W, H).fill({ color: PALETTE.bg, alpha: 1 });

    // 상단 바.
    this._back.setPosition(CITY.MARGIN, CITY.TOPBAR_Y - CONFIG.TOUCH_MIN / 2);
    this._title.x = W / 2;
    this._title.y = CITY.TOPBAR_Y;
    this._rfText.x = W - CITY.MARGIN;
    this._rfText.y = CITY.TOPBAR_Y;

    // 도시 조감(좌).
    this._cityWrap.x = CITY.VIEW_X;
    this._cityWrap.y = CITY.VIEW_Y;
    this._tierLabel.x = CITY.VIEW_X + 8;
    this._tierLabel.y = CITY.VIEW_Y + 8;

    // 카드 그룹(우) — 카테고리별 헤더 + 행.
    let y = CITY.PANEL_Y;
    for (let hi = 0; hi < this._headers.length; hi++) {
      const { cat, node } = this._headers[hi];
      node.x = CITY.PANEL_X;
      node.y = y;
      y += CITY.HEADER_H + CITY.HEADER_GAP;
      const n = cat.items.length;
      const cw = (CITY.PANEL_W - (n - 1) * CITY.CARD_GAP) / n;
      cat.items.forEach((key, i) => {
        const card = this._cardByKey[key];
        card.layout(CITY.PANEL_X + i * (cw + CITY.CARD_GAP), y, cw, CITY.CARD_H);
      });
      y += CITY.CARD_H;
      if (hi < this._headers.length - 1) y += CITY.SECTION_GAP;
    }
  }
}
