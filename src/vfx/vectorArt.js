// vfx/vectorArt.js — 벡터 아트 (지시서 §10.1 팔레트, §10.2 드로잉 규약, §10.3 불 표현, §2.3 성능 베이크)
// 담당: content-vfx. 색은 오직 이 파일의 PALETTE에서만 정의한다 (계약 B17).
// M1 범위: 팔레트 / 타일 7종 드로잉 / 지형 RenderTexture 베이크 / 불 오버레이 5단계 텍스처 스왑 / 바람 나침반.
// M2 확장(T2.3): makeDroneTexture(§10.2 계열 실루엣·Lv 외곽링·텍스처 캐시) / makeNodeContainer(§10.2 삼중 동심원 펄스+다이아·HP바) /
//   makeCoreSprite(§3.4 요새형 3×3 + bakeGlowTexture 글로우) / makeRangeCircle(사거리 미리보기, Graphics 1개 재사용).
// M3 확장(T3.4): makeDroneTexture branch 실체화(§10.2 분기 시 색 틴트 변화 + A/B 액센트 아크) /
//   makeArcLine(§4.4 허브 간 점멸 경고선, Graphics 1개 재사용) / makeBackdraftMarker(§4.4 잠복 링·경고 강점멸) /
//   FireOverlay.destroy(D-013-4 베이크 텍스처 해제).
// M4 확장(T4.1): makeBossContainer(§10.4 화룡 — 링 3개 반경 60/44/28 각기 속도·방향 회전 + 러너 점 4 + 8각 별,
//   setPhase(1/2/3) 색전환 P1 emberLow/P2 warning/P3 흰코어(uiAccent)+적 글로우, setHpRatio) /
//   makeFogTexture(§D-016-3 포그 타일 오버레이 텍스처 — 지형 어둡게).
// M6 확장(T6.4): drawCityTier(§8.2 도시 6단계 시각 티어 — 폐허(0)→네온 메트로폴리스(5).
//   건물 수/높이/창 점등/네온 라인/드론 항적을 티어 함수로 증가. 순수 정적 드로잉 → cityScene 이 1회 베이크.
//   결정론: 위치 안정 해시(_lotHash, 티어 무관 → 도시가 "자라남") + 티어 시드 RNG(makeCityRng, 드론 항적). Math.random 없음).
// T-P1 폴리시(D-024-3, 사용자 피드백): 팔레트(§10.1)·선폭 2px(§10.2) 불변. 형태·스케일·명도·글로우만 강화 —
//   드론 실루엣 확대+다크 백플레이트+글로우 헤일로 / 화점 펄스·글로우·HP바 강화 / 잉걸 5단계 고강도 대비 확대 /
//   makeDroneTexture size 옵션(빌드 메뉴 아이콘, additive·캐시키 유지). 신규 색·신규 시스템 없음.

import { Graphics, Sprite, Container } from 'pixi.js';
import { CONFIG } from '../config.js';
import { CORE, PRESTIGE } from '../data/balance.js';
import { tileCenterPx } from '../sim/grid.js';
import { bakeGlowTexture } from './glow.js';

// ── §10.1 팔레트 (고정 — 한 글자도 다르게 쓰지 않는다. 색의 유일한 정의처) ──
export const PALETTE = Object.freeze({
  // 지형/배경
  bg:        '#0a0e17', // 배경
  grid:      '#16202e', // 그리드선
  road:      '#1c2634', // 도로
  low:       '#24334a', // 저층
  high:      '#2e4160', // 고층
  green:     '#16301f', // 녹지
  water:     '#0e2438', // 수변
  gas:       '#3a2a1a', // 가스
  hub:       '#2a2a10', // 전력허브
  // 잉걸(불): #ff5a1f → #ffb01f 그라디언트, 글로우 #ff7a00
  emberLow:  '#ff5a1f', // 잉걸 외곽(적)
  emberHigh: '#ffb01f', // 잉걸 코어(황)
  emberGlow: '#ff7a00', // 글로우
  // 소화제 / 방화벽
  suppressant: '#35c8ff',
  firewall:    '#1fd1a5',
  // 드론 4계열
  douser:   '#4da6ff',
  warden:   '#1fd1a5',
  oracle:   '#c77dff',
  shepherd: '#ffd166',
  // 경고 / UI
  warning:   '#ff3355',
  uiPrimary: '#9fb4cc',
  uiAccent:  '#e8f0ff',
  // §D-026-2 부록: L2 백열 코어(사용자 지시로 추가되는 유일한 신규 상수). 불 중심·드론 광점·화점 코어.
  whiteHot:  '#fff2cc',
});

// ── §10.2 아트 규약 상수 (드로잉 지오메트리 전용 — balance/config 수치 아님) ──
// 선폭 2px 라운드 조인, 창=2×2 점 격자 등 지시서 §10.2가 못박은 값들.
const ART = Object.freeze({
  STROKE: 2,            // §10.2 선폭 2px
  GRID_STROKE: 1,       // 그리드선(#16202e) 두께
  BLD_MARGIN: 0.15,     // 건물 사각 여백 (타일 비율)
  BLD_INSET: 0.10,      // 고층 이중 사각 내부 오프셋 (타일 비율)
  WIN_SIZE: 0.11,       // 창 점 크기 (타일 비율)
  WIN_ALPHA_L0: 0.15,   // §D-026-1 창 밝기(L0 톤다운 — 죽은 도시)
  GRID_ALPHA_L0: 0.08,  // §D-026-1 그리드선 1px 헤어라인 알파
  FIRE_STAGES: 5,       // §10.3 heat 20/40/60/80/100 5단계
});

// §D-026-1/2 L0 톤다운 계수 — 지형 채도 -40%·명도 -30%(HSL). PALETTE hex 원본 불변, toneL0 프로그램 변환만.
const TONE = Object.freeze({ SAT_CUT: 0.40, LIGHT_CUT: 0.30 });

const TAU = Math.PI * 2;

// ── hex 색 보간 (분기 틴트 / 경고선 위험도 램프 전용). PALETTE 문자열 → 정수 ──
// 색의 유일 정의처는 PALETTE — 여기서는 PALETTE 값 사이만 보간한다(신규 색 도입 아님).
function _hexN(h) { return parseInt(h.slice(1), 16); }
function _mixN(a, b, t) {
  const an = typeof a === 'string' ? _hexN(a) : a;
  const bn = typeof b === 'string' ? _hexN(b) : b;
  const ar = (an >> 16) & 255, ag = (an >> 8) & 255, ab = an & 255;
  const br = (bn >> 16) & 255, bg = (bn >> 8) & 255, bb = bn & 255;
  const r = (ar + (br - ar) * t) | 0, g = (ag + (bg - ag) * t) | 0, bl = (ab + (bb - ab) * t) | 0;
  return (r << 16) | (g << 8) | bl;
}

// ── §D-026-1/2 toneL0(hex): 지형색을 "죽은 도시" L0 로 (HSL 채도 -40%·명도 -30%). 결과 캐시. ──
// PALETTE hex 원본은 불변 — 이 프로그램 변환만으로 L0 를 만든다(신규 색 상수 도입 아님, D-026-2 준수).
// 반환: 0xRRGGBB 정수(.fill(number) 직접 사용).
const _toneL0Cache = new Map();
function _rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  let h = 0, s = 0;
  if (mx !== mn) {
    const d = mx - mn;
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    if (mx === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  return [h, s, l];
}
function _hue2rgb(p, q, t) {
  if (t < 0) t += 1; if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}
function _hslToRgb(h, s, l) {
  let r, g, b;
  if (s === 0) { r = g = b = l; }
  else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = _hue2rgb(p, q, h + 1 / 3); g = _hue2rgb(p, q, h); b = _hue2rgb(p, q, h - 1 / 3);
  }
  return ((Math.round(r * 255) << 16) | (Math.round(g * 255) << 8) | Math.round(b * 255));
}
export function toneL0(hex) {
  const cached = _toneL0Cache.get(hex);
  if (cached !== undefined) return cached;
  const n = typeof hex === 'string' ? _hexN(hex) : hex;
  const [h, s, l] = _rgbToHsl((n >> 16) & 255, (n >> 8) & 255, n & 255);
  const out = _hslToRgb(h, s * (1 - TONE.SAT_CUT), l * (1 - TONE.LIGHT_CUT));
  _toneL0Cache.set(hex, out);
  return out;
}

// 위험 식별 소형 발광 점 + 미세 글로우(정적 베이크 — 실시간 필터 아님, 저알파 소프트 디스크 적층).
// §D-026-1: 가스 경고 다트·허브 코어 점은 L0 다운에서 제외 — 채도 유지 + 미세 글로우로 "위험" 잔류.
function drawRiskDot(g, cx, cy, r, color) {
  g.circle(cx, cy, r * 2.7).fill({ color, alpha: 0.10 });
  g.circle(cx, cy, r * 1.7).fill({ color, alpha: 0.20 });
  g.circle(cx, cy, r).fill({ color, alpha: 0.95 });
}

// ═══════════════════════════════════════════════════════════════════
//  타일 7종 드로잉 (§10.2 규약 / §D-026-1 L0 톤다운) — 각 함수는 (g, px, py, s) 로컬 픽셀에 그린다
//  전 지형색 toneL0 경유 · 건물 창 α0.15 · 타일 테두리 스트로크 제거 · 위험 식별점만 채도 유지.
// ═══════════════════════════════════════════════════════════════════

// 0 도로: 확산이 느린 바닥. 단순 L0 채움(죽은 도시 — 차선 힌트 제거로 배경 후퇴).
function drawRoad(g, px, py, s) {
  g.rect(px, py, s, s).fill(toneL0(PALETTE.road));
}

// 창 2×2 점 격자 (건물 공통) — §D-026-1 α0.15.
function drawWindows(g, bx, by, bw, bh) {
  const ws = CONFIG.TILE * ART.WIN_SIZE;
  const cols = [bx + bw * 0.32, bx + bw * 0.68];
  const rows = [by + bh * 0.32, by + bh * 0.68];
  for (const wx of cols) {
    for (const wy of rows) {
      g.rect(wx - ws / 2, wy - ws / 2, ws, ws)
        .fill({ color: PALETTE.uiPrimary, alpha: ART.WIN_ALPHA_L0 });
    }
  }
}

// 1 저층: 사각 + 창 2×2 점 격자 (테두리 스트로크 제거 — §D-026-1)
function drawLow(g, px, py, s) {
  g.rect(px, py, s, s).fill(toneL0(PALETTE.road)); // 도로 위 건물 느낌의 바닥
  const m = s * ART.BLD_MARGIN;
  const bx = px + m, by = py + m, bw = s - 2 * m, bh = s - 2 * m;
  g.rect(bx, by, bw, bh).fill(toneL0(PALETTE.low));
  drawWindows(g, bx, by, bw, bh);
}

// 2 고층: 이중 사각(스트로크 대신 톤 단차) + 창. 옥상 안테나·외곽선 제거(배경 후퇴 — §D-026-1)
function drawHigh(g, px, py, s) {
  g.rect(px, py, s, s).fill(toneL0(PALETTE.road));
  const m = s * ART.BLD_MARGIN;
  const bx = px + m, by = py + m, bw = s - 2 * m, bh = s - 2 * m;
  g.rect(bx, by, bw, bh).fill(toneL0(PALETTE.high));
  const i = s * ART.BLD_INSET;
  g.rect(bx + i, by + i, bw - 2 * i, bh - 2 * i).fill(toneL0(PALETTE.low)); // 이중 사각 = 톤 단차(무스트로크)
  drawWindows(g, bx + i, by + i, bw - 2 * i, bh - 2 * i);
}

// 3 녹지: L0 채움 + 수관(bush) 반점
function drawGreen(g, px, py, s) {
  g.rect(px, py, s, s).fill(toneL0(PALETTE.green));
  const bushes = [
    [px + s * 0.30, py + s * 0.32, s * 0.16],
    [px + s * 0.66, py + s * 0.40, s * 0.13],
    [px + s * 0.45, py + s * 0.68, s * 0.18],
  ];
  for (const [cx, cy, r] of bushes) {
    g.circle(cx, cy, r).fill({ color: toneL0(PALETTE.firewall), alpha: 0.10 });
  }
}

// 4 수변: 불연 L0 채움 + 잔물결 2줄(저채도)
function drawWater(g, px, py, s) {
  g.rect(px, py, s, s).fill(toneL0(PALETTE.water));
  for (const yo of [0.38, 0.66]) {
    const y = py + s * yo;
    g.moveTo(px + s * 0.12, y)
      .lineTo(px + s * 0.32, y - s * 0.05)
      .lineTo(px + s * 0.52, y)
      .lineTo(px + s * 0.72, y - s * 0.05)
      .lineTo(px + s * 0.88, y)
      .stroke({ width: ART.STROKE, color: toneL0(PALETTE.suppressant), alpha: 0.12, cap: 'round', join: 'round' });
  }
}

// 5 가스시설: L0 채움 + 저장탱크 원 + 위험 다트(채도 유지 + 미세 글로우 — §D-026-1)
function drawGas(g, px, py, s) {
  g.rect(px, py, s, s).fill(toneL0(PALETTE.gas));
  const cx = px + s * 0.5, cy = py + s * 0.5;
  g.circle(cx, cy, s * 0.22)
    .stroke({ width: ART.STROKE, color: toneL0(PALETTE.uiPrimary), alpha: 0.4, join: 'round' });
  drawRiskDot(g, cx, cy, s * 0.07, PALETTE.warning); // "위험" 잔류 — L2 마커와 별개의 소형 발광점
}

// 6 전력허브: L0 채움 + 방사선(저채도) + 코어 점(채도 유지 + 미세 글로우 — §D-026-1)
function drawHub(g, px, py, s) {
  g.rect(px, py, s, s).fill(toneL0(PALETTE.hub));
  const cx = px + s * 0.5, cy = py + s * 0.5;
  const r = s * 0.30;
  for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
    g.moveTo(cx, cy).lineTo(cx + dx * r, cy + dy * r)
      .stroke({ width: ART.STROKE, color: toneL0(PALETTE.shepherd), alpha: 0.35, cap: 'round' });
  }
  drawRiskDot(g, cx, cy, s * 0.10, PALETTE.shepherd);
}

// §3.2 타일 id(0~6) → 드로어. balance.js TILES 순서와 동일.
const TILE_DRAWERS = [drawRoad, drawLow, drawHigh, drawGreen, drawWater, drawGas, drawHub];

// ═══════════════════════════════════════════════════════════════════
//  §2.3 정적 지형 베이크: Graphics 1회 → generateTexture → Sprite 1장
// ═══════════════════════════════════════════════════════════════════

let _lastTerrainTex = null; // 재호출 시 이전 GPU 텍스처 해제용

export function bakeTerrain(app, grid) {
  const s = CONFIG.TILE;
  const wPx = grid.w * s;
  const hPx = grid.h * s;

  const g = new Graphics();
  g.rect(0, 0, wPx, hPx).fill(PALETTE.bg);

  for (let y = 0; y < grid.h; y++) {
    for (let x = 0; x < grid.w; x++) {
      const t = grid.getType(x, y);
      const drawer = TILE_DRAWERS[t] || drawRoad;
      drawer(g, x * s, y * s, s);
    }
  }

  // 그리드선(#16202e) — 전체 격자 1패스. §D-026-1: α0.08 1px 헤어라인(거의 안 보이게).
  for (let x = 0; x <= grid.w; x++) g.moveTo(x * s, 0).lineTo(x * s, hPx);
  for (let y = 0; y <= grid.h; y++) g.moveTo(0, y * s).lineTo(wPx, y * s);
  g.stroke({ width: ART.GRID_STROKE, color: PALETTE.grid, alpha: ART.GRID_ALPHA_L0 });

  const tex = app.renderer.generateTexture(g);
  g.destroy(); // 원본 Graphics 파기 (§2.3)

  if (_lastTerrainTex) _lastTerrainTex.destroy(true); // 재호출 시 이전 텍스처 해제
  _lastTerrainTex = tex;

  return new Sprite(tex);
}

// ═══════════════════════════════════════════════════════════════════
//  §10.3 불 오버레이: heat 5단계 잉걸 텍스처 + 전소 잔해 텍스처 (사전 베이크)
// ═══════════════════════════════════════════════════════════════════

// §D-026-3 불 표현 상수 (3중 레이어 · 일렁임 · 확산 프리뷰). 시각 튜닝값 — balance/config 아님.
const FIRE_ART = Object.freeze({
  HEAT_BANDS: [20, 40, 60, 80, 100],  // 표시 밴드(art). [2]=60=발화(FIRE.IGNITION) 이상 → 고열(화염+글로우).
  LOW_STAGES: 2,                      // stage < 2 → 저열(바닥 붉은 그라디언트, 화염 없음). ≥2 → 고열(3중 레이어).
  BASE_ALPHA: [0.55, 0.72, 0.94, 0.98, 1.00],  // stage별 base 스프라이트 기준 알파
  GLOW_ALPHA: [0, 0, 0.55, 0.72, 0.90],        // stage별 additive 외곽 글로우 알파(저열=0)
  SHIMMER_SCALE_AMP: 0.08,  // 렌더 scale 0.92~1.08 일렁임(D-026-3)
  SHIMMER_SCALE_HZ: 0.0044, // rad/ms (주기 ~1.4s)
  SHIMMER_ALPHA_AMP: 0.14,
  SHIMMER_ALPHA_HZ: 0.0063,
  GLOW_PULSE_AMP: 0.18,
  GLOW_PULSE_HZ: 0.0038,
  GLOW_BASE_SCALE: 1.18,    // 외곽 글로우 스프라이트 기준 스케일(타일 밖 블룸)
  PREVIEW_ALPHA: 0.13,      // 확산 방향 프리뷰 오버레이 알파(저)
  PREVIEW_DOT_MIN: 0.15,    // 바람 벡터 내적 임계(다운윈드 인접 판정)
});
// stage별 외곽 글로우 tint(발화 강도 상승 = 백열화). 색은 PALETTE 참조.
const FIRE_GLOW_TINT = [PALETTE.emberGlow, PALETTE.emberGlow, PALETTE.emberGlow, PALETTE.emberHigh, PALETTE.whiteHot];

// idx 기반 해시 위상 [0,TAU) — 타일 시드 노이즈(Math.random 금지, D-026-3 결정론 일렁임).
function _firePhase(i) {
  let h = Math.imul(i + 1, 0x9E3779B1); h ^= h >>> 15; h = Math.imul(h, 0x85EBCA77); h ^= h >>> 13;
  return (h >>> 0) / 4294967296 * TAU;
}

// 저열(20/40): 바닥 붉은 그라디언트만 — 화염 없음, 잉걸 그라디언트 저채도(emberLow)→고채도(emberHigh) 전이.
function drawFloorEmber(g, s, t) {
  const cx = s * 0.5, cy = s * 0.5;
  g.rect(0, 0, s, s).fill({ color: PALETTE.emberLow, alpha: 0.03 + 0.05 * t }); // 온기 바닥(바운드 고정)
  g.circle(cx, cy, s * 0.46).fill({ color: PALETTE.emberLow, alpha: 0.06 + 0.16 * t });
  g.circle(cx, cy, s * 0.30).fill({ color: PALETTE.emberLow, alpha: 0.10 + 0.24 * t });
  g.circle(cx, cy, s * 0.16).fill({ color: PALETTE.emberHigh, alpha: 0.05 + 0.22 * t }); // 고채도 코어 전이
}

// 고열(60/80/100): 3중 레이어 base 본체 — 외곽 열기(emberLow)+중간 화염(emberGlow #ff7a00)+중심 백열(#fff2cc).
//   외곽 열기 글로우(블룸)는 별도 additive 스프라이트(FireOverlay._glow*)로 합성 — 여기 base 텍스처엔 본체만.
function drawFlameBody(g, s, t) {
  const cx = s * 0.5, cy = s * 0.5;
  const hot = (t - 0.6) / 0.4;                     // 0..1 (t ∈ {0.6, 0.8, 1.0})
  g.rect(0, 0, s, s).fill({ color: PALETTE.emberLow, alpha: 0.06 + 0.06 * t }); // 바운드 고정 헤이즈
  g.circle(cx, cy, s * 0.46).fill({ color: PALETTE.emberLow, alpha: 0.30 + 0.20 * t });   // 외곽 열기
  g.circle(cx, cy, s * 0.34).fill({ color: PALETTE.emberGlow, alpha: 0.44 + 0.28 * t });  // 중간 화염 #ff7a00
  g.circle(cx, cy, s * 0.22).fill({ color: PALETTE.emberHigh, alpha: 0.58 + 0.34 * t });
  g.circle(cx, cy, s * (0.085 + 0.03 * hot)).fill({ color: PALETTE.whiteHot, alpha: 0.70 + 0.30 * hot }); // 중심 백열 #fff2cc
  // 잉걸 반짝(강도 비례) — 백열 스파크.
  const flecks = [
    [cx - s * 0.18, cy - s * 0.14], [cx + s * 0.16, cy - s * 0.08],
    [cx - s * 0.06, cy + s * 0.18], [cx + s * 0.20, cy + s * 0.16],
    [cx + s * 0.02, cy - s * 0.22], [cx - s * 0.22, cy + s * 0.04],
  ];
  const n = t >= 0.9 ? 6 : t >= 0.75 ? 5 : 4;
  for (let k = 0; k < n; k++) {
    const [fx, fy] = flecks[k];
    g.circle(fx, fy, s * 0.045).fill({ color: PALETTE.whiteHot, alpha: 0.40 + 0.45 * hot });
  }
}

// 전소 잔해(검은 잔해) 텍스처.
function drawDebris(g, s) {
  g.rect(0, 0, s, s).fill(PALETTE.bg); // 검게 그을린 바닥
  const rubble = [
    [s * 0.22, s * 0.26, s * 0.22, s * 0.14],
    [s * 0.55, s * 0.30, s * 0.18, s * 0.20],
    [s * 0.30, s * 0.58, s * 0.30, s * 0.16],
    [s * 0.62, s * 0.62, s * 0.16, s * 0.14],
  ];
  for (const [rx, ry, rw, rh] of rubble) {
    g.rect(rx, ry, rw, rh)
      .fill({ color: PALETTE.grid, alpha: 0.5 })
      .stroke({ width: ART.STROKE, color: PALETTE.bg, alpha: 0.8, join: 'round' });
  }
  // 잔불 잔광 몇 점
  g.circle(s * 0.4, s * 0.45, s * 0.04).fill({ color: PALETTE.emberLow, alpha: 0.25 });
  g.circle(s * 0.66, s * 0.5, s * 0.03).fill({ color: PALETTE.emberLow, alpha: 0.18 });
}

// heat 밴드 5단계 텍스처(저열2 = 바닥 그라디언트 / 고열3 = 3중 레이어 본체) + .debris(잔해) + .glow(외곽 열기 additive).
// (계약 B17: Texture[5] — 5개는 그대로 인덱스 접근. 잔해·글로우는 부가 프로퍼티로 동봉.)
export function makeFireOverlayTextures(app) {
  const s = CONFIG.TILE;
  const textures = [];
  for (let i = 0; i < ART.FIRE_STAGES; i++) {
    const t = (i + 1) / ART.FIRE_STAGES; // 0.2, 0.4, 0.6, 0.8, 1.0
    const g = new Graphics();
    if (i < FIRE_ART.LOW_STAGES) drawFloorEmber(g, s, t); else drawFlameBody(g, s, t);
    textures.push(app.renderer.generateTexture(g));
    g.destroy();
  }
  const dg = new Graphics();
  drawDebris(dg, s);
  textures.debris = app.renderer.generateTexture(dg);
  dg.destroy();
  // 외곽 열기 글로우(사전 베이크 블러 — 실시간 필터 아님). 백열색 1장을 additive 스프라이트가 stage별 tint/alpha 로 재사용.
  textures.glow = bakeGlowTexture(app, (gg, color, dim) => {
    gg.circle(dim / 2, dim / 2, dim * 0.34).fill(color);
  }, s, PALETTE.whiteHot);
  return textures;
}

// §D-026-3 계약 v1.8: constructor(app, grid, wind=null), update(fireSim, nowMs).
// 타일당 base 스프라이트 1 + additive 글로우 스프라이트 1(별도 레이어). 매 프레임 텍스처 스왑 + 트랜스폼/알파만
// (§2.3 Graphics 재드로잉 금지). 스프라이트는 생성 시 1회 확보(프레임당 add/remove 없음 — 상한 유지).
export class FireOverlay {
  constructor(app, grid, wind = null) {
    this.grid = grid;
    this.wind = wind;
    this.container = new Container();
    this._tex = makeFireOverlayTextures(app); // [5] + .debris + .glow
    this._debris = this._tex.debris;
    this._glowTex = this._tex.glow;
    this._idx = typeof grid.idx === 'function' ? (x, y) => grid.idx(x, y) : (x, y) => y * grid.w + x;

    const s = CONFIG.TILE;
    const n = grid.w * grid.h;
    this._w = grid.w; this._h = grid.h;
    this._sprites = new Array(n);   // base 잉걸/화염/프리뷰
    this._glow = new Array(n);      // additive 외곽 열기 글로우
    this._stage = new Int8Array(n).fill(-9);  // 마지막 base 단계(변동 시에만 텍스처/가시 교체). -9=초기값
    this._glowOn = new Uint8Array(n);         // 글로우 가시 상태(중복 토글 방지)
    this._phase = new Float32Array(n);        // 타일 시드 위상(idx 해시 — Math.random 금지)
    this._preview = new Uint8Array(n);        // 확산 프리뷰 마스크(프레임 재사용 버퍼)

    // 글로우 전용 컨테이너(base 스프라이트들 위 additive 레이어 — 블룸 합성).
    this._glowLayer = new Container();
    for (let y = 0; y < grid.h; y++) {
      for (let x = 0; x < grid.w; x++) {
        const i = this._idx(x, y);
        const cxp = x * s + s / 2, cyp = y * s + s / 2;
        this._phase[i] = _firePhase(i);
        const sp = new Sprite(this._tex[0]);
        sp.anchor.set(0.5); sp.x = cxp; sp.y = cyp; sp.visible = false;
        this._sprites[i] = sp; this.container.addChild(sp);
        const gs = new Sprite(this._glowTex);
        gs.anchor.set(0.5); gs.x = cxp; gs.y = cyp; gs.blendMode = 'add';
        gs.scale.set(FIRE_ART.GLOW_BASE_SCALE); gs.visible = false;
        this._glow[i] = gs; this._glowLayer.addChild(gs);
      }
    }
    this.container.addChild(this._glowLayer);
  }

  // fireSim 은 시그니처 유지용(heat/burned 는 this.grid 에서 읽음). nowMs = 일렁임/프리뷰 위상 시각.
  update(fireSim, nowMs) {
    const grid = this.grid, heat = grid.heat, burned = grid.burned;
    if (!heat || !burned) return; // 상태 배열 없으면 무시
    const t = (nowMs == null)
      ? (typeof performance !== 'undefined' ? performance.now() : Date.now())
      : nowMs;
    const bands = FIRE_ART.HEAT_BANDS;
    const sprites = this._sprites, glow = this._glow, stage = this._stage;
    const glowOn = this._glowOn, phase = this._phase, preview = this._preview;

    // ── Pass A: 확산 방향 프리뷰 마스크(바람 가중 다운윈드 인접 비발화 타일) — wind 있을 때만 ──
    let usePreview = false;
    if (this.wind && typeof this.wind.vector === 'function') {
      usePreview = true;
      preview.fill(0);
      const wv = this.wind.vector();
      const wvx = wv.dx, wvy = wv.dy, w = this._w, h = this._h;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = this._idx(x, y);
          if (burned[i] || heat[i] < bands[2]) continue; // 발화(≥60) 타일만 확산원
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (!dx && !dy) continue;
              if (dx * wvx + dy * wvy <= FIRE_ART.PREVIEW_DOT_MIN) continue; // 다운윈드만
              const nx = x + dx, ny = y + dy;
              if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
              const ni = this._idx(nx, ny);
              if (!burned[ni] && heat[ni] < bands[0]) preview[ni] = 1; // 아직 안 붙은 인접
            }
          }
        }
      }
    }

    // ── Pass B: 타일별 stage 반영(텍스처 스왑) + 일렁임/펄스(트랜스폼·알파) + 글로우 on/off ──
    for (let i = 0; i < sprites.length; i++) {
      const sp = sprites[i];
      let s; // -2 숨김 / -3 프리뷰 / -1 잔해 / 0..4 잉걸·화염
      if (burned[i]) s = -1;
      else {
        const hh = heat[i];
        if (hh >= bands[4]) s = 4; else if (hh >= bands[3]) s = 3; else if (hh >= bands[2]) s = 2;
        else if (hh >= bands[1]) s = 1; else if (hh >= bands[0]) s = 0;
        else s = (usePreview && preview[i]) ? -3 : -2;
      }
      if (s !== stage[i]) {
        stage[i] = s;
        if (s === -2) { sp.visible = false; }
        else if (s === -3) { sp.texture = this._tex[0]; sp.visible = true; }          // 프리뷰 = 저열 텍스처 재사용
        else if (s === -1) { sp.texture = this._debris; sp.visible = true; sp.scale.set(1); sp.alpha = 1; }
        else { sp.texture = this._tex[s]; sp.visible = true; if (s >= FIRE_ART.LOW_STAGES) glow[i].tint = _hexN(FIRE_GLOW_TINT[s]); }
      }
      const wantGlow = s >= FIRE_ART.LOW_STAGES ? 1 : 0;
      if (wantGlow !== glowOn[i]) { glowOn[i] = wantGlow; glow[i].visible = !!wantGlow; }
      // 일렁임(발화 stage≥0): scale 0.92~1.08 + alpha 사인(시드 위상). 프리뷰: 저알파 느린 펄스.
      if (s >= 0) {
        const ph = phase[i];
        sp.scale.set(1 + FIRE_ART.SHIMMER_SCALE_AMP * Math.sin(t * FIRE_ART.SHIMMER_SCALE_HZ + ph));
        sp.alpha = FIRE_ART.BASE_ALPHA[s] * (1 - FIRE_ART.SHIMMER_ALPHA_AMP * (0.5 - 0.5 * Math.sin(t * FIRE_ART.SHIMMER_ALPHA_HZ + ph * 1.7)));
        if (wantGlow) {
          const gp = Math.sin(t * FIRE_ART.GLOW_PULSE_HZ + ph);
          glow[i].scale.set(FIRE_ART.GLOW_BASE_SCALE * (1 + FIRE_ART.GLOW_PULSE_AMP * gp));
          glow[i].alpha = FIRE_ART.GLOW_ALPHA[s] * (0.82 + 0.18 * (0.5 + 0.5 * gp));
        }
      } else if (s === -3) {
        sp.scale.set(1);
        sp.alpha = FIRE_ART.PREVIEW_ALPHA * (0.7 + 0.3 * (0.5 + 0.5 * Math.sin(t * 0.003 + phase[i])));
      }
    }
  }

  // D-013-4/D-026-3: 베이크 텍스처(밴드5 + 잔해 + 글로우) + 스프라이트 해제. 스테이지 재로드 GPU 누수 방지.
  destroy() {
    if (this._tex) { for (const tex of this._tex) tex.destroy(true); } // 인덱스 0..4 잉걸/화염
    if (this._debris) this._debris.destroy(true);
    if (this._glowTex) this._glowTex.destroy(true);
    if (this.container) this.container.destroy({ children: true });   // _glowLayer 포함 자식 전부
    this._sprites = null; this._glow = null;
    this._tex = null; this._debris = null; this._glowTex = null;
  }
}

// ═══════════════════════════════════════════════════════════════════
//  바람 나침반 (§12.3 HUD — M2에서 사용. 지금은 디버그 표시용)
// ═══════════════════════════════════════════════════════════════════

// 8방위(0=N 시계방향, B3 WIND_DIRS 규약)의 바람 진행 방향 화살표를 g의 로컬 원점(0,0)에 그린다.
// 반복 호출(바람 변경 시 재드로잉)을 위해 시작 시 clear.
export function drawWindCompass(g, dir) {
  g.clear();
  const R = CONFIG.TILE * 0.5;
  // 나침반 링
  g.circle(0, 0, R).stroke({ width: ART.STROKE, color: PALETTE.uiPrimary, alpha: 0.7, join: 'round' });
  // N 틱
  g.moveTo(0, -R).lineTo(0, -R * 0.7).stroke({ width: ART.STROKE, color: PALETTE.uiPrimary, alpha: 0.5, cap: 'round' });

  const a = (-90 + (dir & 7) * 45) * Math.PI / 180;
  const dx = Math.cos(a), dy = Math.sin(a);
  const tipX = dx * R * 0.85, tipY = dy * R * 0.85;
  const tailX = -dx * R * 0.55, tailY = -dy * R * 0.55;
  g.moveTo(tailX, tailY).lineTo(tipX, tipY)
    .stroke({ width: ART.STROKE + 0.5, color: PALETTE.warning, cap: 'round', join: 'round' });
  // 화살촉
  const hl = R * 0.30;
  const bx = -dx * hl, by = -dy * hl;      // 뒤로
  const px = -dy * hl * 0.6, py = dx * hl * 0.6; // 수직
  g.moveTo(tipX, tipY).lineTo(tipX + bx + px, tipY + by + py)
    .moveTo(tipX, tipY).lineTo(tipX + bx - px, tipY + by - py)
    .stroke({ width: ART.STROKE + 0.5, color: PALETTE.warning, cap: 'round', join: 'round' });
}

// ═══════════════════════════════════════════════════════════════════
//  §10.2 드론 실루엣 텍스처 (계열 4종 × Lv1-3 × 분기) — 사전 베이크 + 캐시
// ═══════════════════════════════════════════════════════════════════

// 드론 아트 지오메트리 (타일 비율). 실루엣은 원점(0,0) 중심으로 그린다.
// T-P1(D-024-3) 시인성 강화: 다크 백플레이트 원판(배경 건물 대비) + 글로우 헤일로 사전 베이크 +
//   계열 실루엣 확대(타일 ~70% 판독). 팔레트·선폭 2px 규약(§10.2) 불변 — 형태·명도·글로우만 강화.
// HALO_R = 전 레벨 공통 발광 헤일로 외곽 → 텍스처 바운드를 고정해 레벨/계열/분기 무관 크기 일관성 확보.
const DRONE = Object.freeze({
  HALO_R: 0.47,    // 글로우 헤일로 외곽(바운드 고정 + 발광 베이크). 계열색 저알파 디스크.
  HALO_MID: 0.39,  // 헤일로 중간 디스크
  HALO_IN: 0.31,   // 헤일로 내부 디스크(가장 밝음)
  PLATE_R: 0.37,   // 다크 백플레이트 원판(배경 대비용 — D-024-3) + 계열색 림 링
  RING1_R: 0.41,   // Lv2 외곽 링(플레이트 밖)
  RING2_R: 0.44,   // Lv3 추가 외곽 링
});

// §10.2 "분기 시 색 틴트 변화" — 계열색을 유지한 채 틴트만 시프트(신규 색 아님, PALETTE 사이 보간).
//   A: uiAccent 쪽(밝고 차갑게) + 상단 외곽 액센트 아크. B: warning 쪽(따뜻하고 강하게) + 하단 외곽 액센트 아크.
//   틴트(계열색 시프트) + 아크 위치(상/하) 이중으로 A/B 구분 — 색맹 대비.
const BRANCH_ART = Object.freeze({
  TINT_A: 0.32,   // A 틴트: base → uiAccent
  TINT_B: 0.30,   // B 틴트: base → warning
  ACCENT_R: 0.45, // 분기 액센트 아크 반경(타일 비율, Lv 링 바깥·HALO_R 안쪽 → 바운드 불변)
});

function droneColor(type, branch) {
  const base = PALETTE[type] || PALETTE.douser;
  if (branch === 'A') return _mixN(base, PALETTE.uiAccent, BRANCH_ART.TINT_A);
  if (branch === 'B') return _mixN(base, PALETTE.warning, BRANCH_ART.TINT_B);
  return base;
}

// 계열별 실루엣: DOUSER 육각+노즐 / WARDEN 방패꼴 / ORACLE 원+레이더링 / SHEPHERD 십자+원 (§10.2).
// branch(null|'A'|'B'): 계열색 틴트 시프트 + 상/하 액센트 아크.
// size: 텍스처 한 변(px). 기본=CONFIG.TILE(인게임), 소형값=빌드 메뉴 아이콘(T-P1/D-024-3). 모든 지오메트리는 비율 → 자동 스케일.
function drawDroneSilhouette(g, type, lv, branch = null, size = CONFIG.TILE) {
  const s = size;
  const col = droneColor(type, branch);

  // (1) 글로우 헤일로 — 발광 요소 사전 베이크(§10.2 "실시간 필터 금지"). 계열색 저알파 5중 디스크.
  //     최외곽(HALO_R)이 텍스처 바운드를 고정 → 레벨/계열/분기 무관 동일 크기.
  //     §D-026-4: 계열색 발광 코어(중심 광점)를 실루엣에 내장 → L0 배경 위에서 L2로 도드라지게.
  g.circle(0, 0, s * DRONE.HALO_R).fill({ color: col, alpha: 0.06 });
  g.circle(0, 0, s * DRONE.HALO_MID).fill({ color: col, alpha: 0.10 });
  g.circle(0, 0, s * DRONE.HALO_IN).fill({ color: col, alpha: 0.14 });
  g.circle(0, 0, s * 0.20).fill({ color: col, alpha: 0.22 }); // 계열색 발광 코어(사전 베이크 글로우)
  g.circle(0, 0, s * 0.11).fill({ color: col, alpha: 0.32 });

  // (2) 다크 백플레이트(배경 건물 대비용 원판 — D-024-3) + 계열색 림 링(굵은 외곽 판독, 선폭 2px 유지).
  g.circle(0, 0, s * DRONE.PLATE_R).fill({ color: PALETTE.bg, alpha: 0.68 });
  g.circle(0, 0, s * DRONE.PLATE_R).stroke({ width: ART.STROKE, color: col, alpha: 0.85, join: 'round' });

  // (3) Lv 외곽 링: Lv2 → 1개, Lv3 → 2개 (§10.2 "Lv업 시 외곽 링 추가"). 플레이트 밖 배치, 명도 상향.
  if (lv >= 2) g.circle(0, 0, s * DRONE.RING1_R).stroke({ width: ART.STROKE, color: col, alpha: 0.6, join: 'round' });
  if (lv >= 3) g.circle(0, 0, s * DRONE.RING2_R).stroke({ width: ART.STROKE, color: col, alpha: 0.55, join: 'round' });
  // (4) 분기 액센트 아크(§10.2): A=상단, B=하단. uiAccent 강조로 위치 대비 확보.
  if (branch === 'A') {
    g.arc(0, 0, s * BRANCH_ART.ACCENT_R, Math.PI * 1.18, Math.PI * 1.82)
      .stroke({ width: ART.STROKE, color: PALETTE.uiAccent, alpha: 0.95, cap: 'round' });
  } else if (branch === 'B') {
    g.arc(0, 0, s * BRANCH_ART.ACCENT_R, Math.PI * 0.18, Math.PI * 0.82)
      .stroke({ width: ART.STROKE, color: PALETTE.uiAccent, alpha: 0.95, cap: 'round' });
  }

  // (5) 계열 실루엣 — 확대(타일 ~70% 판독) + 채움 명도↑ + uiAccent 2px 외곽. 플레이트 안쪽에 안착.
  if (type === 'douser') {
    // 육각 + 노즐(전방)
    const r = s * 0.32, pts = [];
    for (let i = 0; i < 6; i++) { const a = (-90 + i * 60) * Math.PI / 180; pts.push(Math.cos(a) * r, Math.sin(a) * r); }
    g.poly(pts).fill({ color: col, alpha: 0.92 }).stroke({ width: ART.STROKE, color: PALETTE.uiAccent, alpha: 0.8, join: 'round' });
    const nw = s * 0.12, nh = s * 0.20;
    g.rect(-nw / 2, -r - nh * 0.4, nw, nh).fill({ color: col, alpha: 0.95 }).stroke({ width: ART.STROKE, color: PALETTE.uiAccent, alpha: 0.7 });
    g.circle(0, 0, s * 0.07).fill({ color: PALETTE.uiAccent, alpha: 0.9 });
  } else if (type === 'warden') {
    // 방패꼴 + 세로 엠블럼
    const w = s * 0.29, h = s * 0.33;
    g.poly([-w, -h, w, -h, w, h * 0.25, 0, h, -w, h * 0.25])
      .fill({ color: col, alpha: 0.92 }).stroke({ width: ART.STROKE, color: PALETTE.uiAccent, alpha: 0.8, join: 'round' });
    g.rect(-s * 0.04, -h * 0.55, s * 0.08, h * 1.15).fill({ color: PALETTE.uiAccent, alpha: 0.6 });
  } else if (type === 'oracle') {
    // 원 + 레이더링(호) + 스윕선
    g.circle(0, 0, s * 0.21).fill({ color: col, alpha: 0.92 }).stroke({ width: ART.STROKE, color: PALETTE.uiAccent, alpha: 0.8 });
    g.arc(0, 0, s * 0.34, -Math.PI * 0.15, Math.PI * 0.95).stroke({ width: ART.STROKE, color: col, alpha: 0.7, cap: 'round' });
    g.moveTo(0, 0).lineTo(Math.cos(-0.5) * s * 0.34, Math.sin(-0.5) * s * 0.34)
      .stroke({ width: ART.STROKE, color: PALETTE.uiAccent, alpha: 0.7, cap: 'round' });
    g.circle(0, 0, s * 0.07).fill({ color: PALETTE.uiAccent, alpha: 0.95 });
  } else if (type === 'shepherd') {
    // 십자(플러스) + 원
    const a = s * 0.32, t = s * 0.13;
    g.poly([-t, -a, t, -a, t, -t, a, -t, a, t, t, t, t, a, -t, a, -t, t, -a, t, -a, -t, -t, -t])
      .fill({ color: col, alpha: 0.92 }).stroke({ width: ART.STROKE, color: PALETTE.uiAccent, alpha: 0.8, join: 'round' });
    g.circle(0, 0, s * 0.17).stroke({ width: ART.STROKE, color: PALETTE.uiAccent, alpha: 0.85 });
    g.circle(0, 0, s * 0.07).fill({ color: PALETTE.uiAccent, alpha: 0.95 });
  } else {
    g.circle(0, 0, s * 0.26).fill({ color: col, alpha: 0.92 }).stroke({ width: ART.STROKE, color: PALETTE.uiAccent, alpha: 0.8 });
  }
  // (6) §D-026-4 중심 백열 광점(L2) — 계열 실루엣 위 최휘도 코어. 어떤 계열이든 밝게 도드라짐.
  g.circle(0, 0, s * 0.055).fill({ color: PALETTE.whiteHot, alpha: 0.95 });
}

// 텍스처 캐시: 동일 (type|lv|branch) 조합은 재베이크하지 않는다 (계약 B17, GPU 메모리 보호).
const _droneTexCache = new Map();

// makeDroneTexture(app, type, lv, branch[, size]): §10.2 실루엣 텍스처. branch(null|'A'|'B') 시 계열색 틴트 시프트 +
// 상/하 액센트 아크(T3.4 실체화). size(옵셔널·additive, T-P1/D-024-3): 빌드 메뉴 아이콘용 소형 텍스처(기본=CONFIG.TILE).
// 캐시 키 = type|lv|branch (기본 크기 — 기존 키 그대로 유지, 하위호환) / 소형은 |size 접미(동일 조합 재베이크 없음, 계약 B17).
// 반환 Texture 는 소비측이 anchor 0.5 로 중심 정렬한다.
export function makeDroneTexture(app, type, lv, branch = null, size = null) {
  const px = size && size > 0 ? size : CONFIG.TILE;
  const key = px === CONFIG.TILE
    ? `${type}|${lv}|${branch || '-'}`             // 기본 크기: 기존 캐시 키 유지
    : `${type}|${lv}|${branch || '-'}|${px}`;      // 소형: size 접미(빌드 메뉴 아이콘)
  const cached = _droneTexCache.get(key);
  if (cached) return cached;

  const g = new Graphics();
  drawDroneSilhouette(g, type, lv, branch, px);
  const tex = app.renderer.generateTexture(g);
  g.destroy();

  _droneTexCache.set(key, tex);
  return tex;
}

// ═══════════════════════════════════════════════════════════════════
//  §10.2 화점(Ignition Node): 삼중 동심원 펄스 + 코어 다이아몬드 + 소형 HP 바
// ═══════════════════════════════════════════════════════════════════

// T-P1(D-024-3): "이게 공격 대상"임이 명확하도록 펄스 진폭·글로우·HP 바 두께 강화(색·2px 규약 불변).
const NODE_ART = Object.freeze({
  RINGS: [0.46, 0.34, 0.22],   // 삼중 동심원 반경(타일 비율) — 외곽 소폭 확대
  GLOW: [0.62, 0.46, 0.26],    // §D-026-6 additive 글로우 3중 디스크 반경(대폭 강화 — 맵 최휘도)
  DIAMOND: 0.19,               // 코어 다이아 반경(확대)
  PULSE_AMP: 0.16,             // 스케일 0.84~1.16 진동 진폭(유지 — D-026-6)
  PULSE_MS: 1200,              // 펄스 주기
  SPIN_MS: 9000,              // 다이아 회전 주기
  BAR_W: 0.78, BAR_H: 0.15, BAR_Y: -0.64, // HP 바 (타일 비율) — 두께 확대
});

// 반환 {container, update(t)/*ms 경과*/, setHpRatio(r)}. 지오메트리는 1회 드로잉 후 트랜스폼만 변경(§2.3 재드로잉 금지).
export function makeNodeContainer() {
  const s = CONFIG.TILE;
  const container = new Container();
  const pulse = new Container();       // 링+다이아 그룹 (스케일 펄스 대상)
  container.addChild(pulse);

  // §D-026-6 additive 글로우 대폭 강화 — "맵에서 가장 밝은 존재". 저알파 소프트 디스크 적층(실시간 필터 아님) +
  //   blendMode 'add' 로 배경 위 블룸. 백열 코어까지 3중. 펄스 그룹에 실어 함께 진동.
  const glow = new Graphics();
  glow.blendMode = 'add';
  glow.circle(0, 0, s * NODE_ART.GLOW[0]).fill({ color: PALETTE.emberGlow, alpha: 0.22 });
  glow.circle(0, 0, s * NODE_ART.GLOW[1]).fill({ color: PALETTE.emberHigh, alpha: 0.30 });
  glow.circle(0, 0, s * NODE_ART.GLOW[2]).fill({ color: PALETTE.whiteHot, alpha: 0.34 });

  const rings = new Graphics();
  const ringCol = [PALETTE.emberLow, PALETTE.emberLow, PALETTE.emberHigh];
  NODE_ART.RINGS.forEach((f, i) =>
    rings.circle(0, 0, s * f).stroke({ width: ART.STROKE, color: ringCol[i], alpha: 0.5 + 0.22 * i, join: 'round' }));

  const dia = new Graphics();
  const d = s * NODE_ART.DIAMOND;
  dia.moveTo(0, -d).lineTo(d, 0).lineTo(0, d).lineTo(-d, 0).closePath()
    .fill({ color: PALETTE.emberHigh, alpha: 0.95 })
    .stroke({ width: ART.STROKE, color: PALETTE.warning, alpha: 0.9, join: 'round' });
  pulse.addChild(glow, rings, dia);

  // 소형 HP 바 (화점 위) — 두께 확대 + 명확한 테두리. fill 은 scale.x 로 비율 표시(clear 재드로잉 없음).
  const barW = s * NODE_ART.BAR_W, barH = s * NODE_ART.BAR_H, barY = s * NODE_ART.BAR_Y;
  const barBg = new Graphics().rect(-barW / 2, barY, barW, barH)
    .fill({ color: PALETTE.bg, alpha: 0.85 }).stroke({ width: ART.STROKE, color: PALETTE.grid });
  const barFill = new Graphics().rect(0, 0, barW, barH).fill(PALETTE.warning);
  barFill.x = -barW / 2; barFill.y = barY;
  container.addChild(barBg, barFill);

  return {
    container,
    update(t) {
      const sc = 1 + NODE_ART.PULSE_AMP * Math.sin((t / NODE_ART.PULSE_MS) * TAU);
      pulse.scale.set(sc);
      dia.rotation = (t / NODE_ART.SPIN_MS) * TAU;
    },
    setHpRatio(r) { barFill.scale.x = r < 0 ? 0 : r > 1 ? 1 : r; },
  };
}

// ═══════════════════════════════════════════════════════════════════
//  §3.4 시티 코어: 3×3 타일 요새형 벡터 + 은은한 글로우(사전 베이크)
// ═══════════════════════════════════════════════════════════════════

// 요새 실루엣을 [0,size]×[0,size] 로컬에 그린다.
function drawFortress(g, size) {
  const S = size;
  g.rect(S * 0.06, S * 0.06, S * 0.88, S * 0.88)
    .fill({ color: PALETTE.road, alpha: 0.92 }).stroke({ width: ART.STROKE, color: PALETTE.grid, alpha: 0.8 });
  const m = S * 0.16;
  g.rect(m, m, S - 2 * m, S - 2 * m)
    .fill({ color: PALETTE.high, alpha: 0.95 }).stroke({ width: ART.STROKE, color: PALETTE.uiPrimary, alpha: 0.6, join: 'round' });
  // 성벽 흉벽(crenellations)
  const cw = (S - 2 * m) / 7;
  for (let i = 0; i < 7; i += 2) {
    g.rect(m + i * cw, m - S * 0.045, cw, S * 0.06)
      .fill({ color: PALETTE.high, alpha: 0.95 }).stroke({ width: 1.5, color: PALETTE.uiPrimary, alpha: 0.5 });
  }
  // 모서리 타워
  for (const [cx, cy] of [[m, m], [S - m, m], [m, S - m], [S - m, S - m]]) {
    g.circle(cx, cy, S * 0.06).fill({ color: PALETTE.low, alpha: 0.95 }).stroke({ width: 1.5, color: PALETTE.uiPrimary, alpha: 0.6 });
  }
  // 내부 요새(keep) + 비컨 코어
  const k = S * 0.30;
  g.rect(S / 2 - k / 2, S / 2 - k / 2, k, k)
    .fill({ color: PALETTE.low, alpha: 0.95 }).stroke({ width: ART.STROKE, color: PALETTE.uiAccent, alpha: 0.6, join: 'round' });
  g.circle(S / 2, S / 2, S * 0.08).fill({ color: PALETTE.suppressant, alpha: 0.9 });
  g.circle(S / 2, S / 2, S * 0.04).fill({ color: PALETTE.uiAccent, alpha: 0.95 });
}

// §D-026-4 코어 애니메이션 상수.
const CORE_ART = Object.freeze({ PULSE_MS: 1200, FLASH_MS: 300 });

// makeCoreSprite(app) → §D-026-4/계약 v1.8: {container, update(tMs), flashHit()}.
//   호환을 위해 반환값은 Container 이면서 container(자기참조)·update·flashHit 를 함께 노출(superset).
//   update(tMs): 중심 광점 1.2s 펄스 + 링 글로우. flashHit(): 링 적색 플래시 0.3s(PALETTE.warning).
//   소비측 배치: core.x = tileToPx(cx-1) (3×3 좌상단 기준) — Container 그대로 사용 가능.
export function makeCoreSprite(app) {
  const size = CORE.SIZE * CONFIG.TILE;
  const c = size / 2;

  const g = new Graphics();
  drawFortress(g, size);
  const bodyTex = app.renderer.generateTexture(g);
  g.destroy();
  const body = new Sprite(bodyTex);

  // 은은한 넓은 글로우(뒤, additive) — 사전 베이크(§10.2).
  const glowTex = bakeGlowTexture(app, (gg, color, dim) => {
    gg.circle(dim / 2, dim / 2, dim * 0.34).fill(color);
  }, size, PALETTE.suppressant);
  const glow = new Sprite(glowTex);
  glow.blendMode = 'add'; glow.anchor.set(0.5); glow.x = c; glow.y = c; glow.alpha = 0.40;

  // 중심 광점(펄스) — 소형 사전 베이크 글로우, additive. 1.2s 펄스로 "살아있는 비컨".
  const dotTex = bakeGlowTexture(app, (gg, color, dim) => {
    gg.circle(dim / 2, dim / 2, dim * 0.30).fill(color);
  }, size * 0.5, PALETTE.uiAccent);
  const dot = new Sprite(dotTex);
  dot.blendMode = 'add'; dot.anchor.set(0.5); dot.x = c; dot.y = c; dot.alpha = 0.7;

  // 링 글로우(펄스) — 코어 경계 발광 링.
  const ring = new Graphics();
  ring.circle(0, 0, size * 0.40).stroke({ width: ART.STROKE + 1, color: PALETTE.suppressant, alpha: 0.6, join: 'round' });
  ring.x = c; ring.y = c;

  // 피격 적색 플래시 링(flashHit) — additive, 기본 숨김.
  const hitRing = new Graphics();
  hitRing.circle(0, 0, size * 0.46).stroke({ width: ART.STROKE + 2, color: PALETTE.warning, alpha: 1, join: 'round' });
  hitRing.x = c; hitRing.y = c; hitRing.blendMode = 'add'; hitRing.visible = false;

  const container = new Container();
  container.addChild(glow, body, ring, dot, hitRing); // 글로우 뒤 → 본체 → 링 → 광점 → 플래시

  let _t = 0, _hitAt = -1e9;
  container.container = container;   // 계약 v1.8 {container} 접근 + 구 소비부 Container 호환
  container.update = (tMs) => {
    _t = tMs;
    const p = 0.5 + 0.5 * Math.sin((tMs / CORE_ART.PULSE_MS) * TAU);
    dot.scale.set(0.85 + 0.30 * p); dot.alpha = 0.50 + 0.35 * p;
    glow.alpha = 0.32 + 0.16 * p;
    ring.scale.set(0.96 + 0.08 * p); ring.alpha = 0.45 + 0.30 * p;
    const dt = tMs - _hitAt;
    if (dt >= 0 && dt < CORE_ART.FLASH_MS) {
      const f = 1 - dt / CORE_ART.FLASH_MS;
      hitRing.visible = true; hitRing.alpha = f; hitRing.scale.set(1 + 0.18 * (1 - f));
    } else if (hitRing.visible) hitRing.visible = false;
  };
  container.flashHit = () => { _hitAt = _t; };
  return container;
}

// ═══════════════════════════════════════════════════════════════════
//  사거리 원(배치 미리보기 / 드론 선택 시) — Graphics 1개 재사용 패턴
// ═══════════════════════════════════════════════════════════════════

// makeRangeCircle(): {graphics, update(rangeTiles, color, alpha), setVisible(b)}.
// 선택/호버 변경 시에만 update(=clear+재드로잉). 매 프레임 재드로잉 아님.
export function makeRangeCircle() {
  const g = new Graphics();
  return {
    graphics: g,
    update(rangeTiles, color = PALETTE.suppressant, alpha = 0.12) {
      const r = rangeTiles * CONFIG.TILE;
      g.clear();
      // §D-026-4: fill α0.12 + 테두리 α0.4.
      g.circle(0, 0, r)
        .fill({ color, alpha })
        .stroke({ width: ART.STROKE, color, alpha: 0.4, join: 'round' });
    },
    setVisible(b) { g.visible = b; },
  };
}

// ═══════════════════════════════════════════════════════════════════
//  §4.4 아크 경고선: 허브 간 점멸 경고선 (전력허브색 ↔ 경고색) — Graphics 1개 재사용
// ═══════════════════════════════════════════════════════════════════

// HUB_COLOR = drawHub 가 전력 노드를 그리는 색(앰버). PALETTE.hub(타일 배경)는 배경상 비가시라
// "전력허브색"은 시인성 있는 전력 노드색으로 해석(A17-1 결정).
const ARC_LINE = Object.freeze({
  WIDTH: 3, GLOW_WIDTH: 8,
  BLINK_BASE: 5, BLINK_ACCEL: 7,     // progress01 기반 점멸 위상(후반 가속) — 시간 인자 없이 signature 준수
  ALPHA_MIN: 0.30, ALPHA_MAX: 0.95,
  DANGER_MIX_MIN: 0.30,              // p=0 에서 HUB_COLOR→warning 혼합 비율(임박할수록 warning ↑)
  HUB_COLOR: PALETTE.shepherd,       // 전력 노드색(drawHub) = 앰버
});

// makeArcLine(): {graphics, update(ax,ay,bx,by,progress01), setVisible(b)}.
// ax,ay,bx,by = 허브 타일 정수 좌표(내부에서 tileCenterPx 변환). progress01 = 아크 카운트다운 진행(0→1, §4.4 8초).
// 단일 Graphics 재사용 — 2정점 선(+글로우 언더레이)은 경량 재드로잉(베이크 대상 아님, makeRangeCircle 동일 패턴).
export function makeArcLine() {
  const g = new Graphics();
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  return {
    graphics: g,
    update(ax, ay, bx, by, progress01) {
      const p = clamp01(progress01);
      const x1 = tileCenterPx(ax), y1 = tileCenterPx(ay);
      const x2 = tileCenterPx(bx), y2 = tileCenterPx(by);
      const phase = TAU * (ARC_LINE.BLINK_BASE * p + ARC_LINE.BLINK_ACCEL * p * p);
      const blink = 0.5 + 0.5 * Math.sin(phase);
      const col = _mixN(ARC_LINE.HUB_COLOR, PALETTE.warning,
        ARC_LINE.DANGER_MIX_MIN + (1 - ARC_LINE.DANGER_MIX_MIN) * p);
      const a = ARC_LINE.ALPHA_MIN + (ARC_LINE.ALPHA_MAX - ARC_LINE.ALPHA_MIN) * (0.4 + 0.6 * p) * blink;
      g.clear();
      g.moveTo(x1, y1).lineTo(x2, y2).stroke({ width: ARC_LINE.GLOW_WIDTH, color: col, alpha: a * 0.25, cap: 'round' });
      g.moveTo(x1, y1).lineTo(x2, y2).stroke({ width: ARC_LINE.WIDTH, color: col, alpha: a, cap: 'round' });
    },
    setVisible(b) { g.visible = b; },
  };
}

// ═══════════════════════════════════════════════════════════════════
//  §4.4 백드래프트 마커: latent=은은한 링(ORACLE 탐지) / warning=경고색 강점멸(폭발 3초 전 §9)
// ═══════════════════════════════════════════════════════════════════

// latent 색은 정찰 탐지 맥락 → ORACLE 색(은은). warning 은 §9 "점멸+경고음"의 경고색(강점멸).
// 두 글리프는 1회 드로잉 후 mode 에 따라 visible/alpha/scale 만 변경(§2.3 재드로잉 없음).
const BACKDRAFT_ART = Object.freeze({
  RING_R: 0.42, INNER_R: 0.20,
  LATENT_COLOR: PALETTE.oracle,       // 잠복(ORACLE 탐지) — 은은한 정찰색
  WARN_COLOR: PALETTE.warning,        // 폭발 임박 — 경고색
  LATENT_PULSE_MS: 1500, LATENT_ALPHA: 0.28, LATENT_AMP: 0.10,
  WARN_BLINK_MS: 180, WARN_ALPHA_MIN: 0.30, WARN_ALPHA_MAX: 1.0, WARN_AMP: 0.18,
});

// makeBackdraftMarker(): {container, update(tMs, mode:'latent'|'warning'), setVisible(b)}.
export function makeBackdraftMarker() {
  const s = CONFIG.TILE;
  const container = new Container();

  // 잠복 링(은은) — 이중 링.
  const latent = new Graphics();
  latent.circle(0, 0, s * BACKDRAFT_ART.RING_R).stroke({ width: ART.STROKE, color: BACKDRAFT_ART.LATENT_COLOR, alpha: 0.7, join: 'round' });
  latent.circle(0, 0, s * BACKDRAFT_ART.INNER_R).stroke({ width: 1.5, color: BACKDRAFT_ART.LATENT_COLOR, alpha: 0.5, join: 'round' });

  // 경고 글리프(강점멸) — 외곽 링 + 코어 채움 + 4방 방사 틱(재발화 예고).
  const warn = new Graphics();
  warn.circle(0, 0, s * BACKDRAFT_ART.RING_R).stroke({ width: ART.STROKE + 1, color: BACKDRAFT_ART.WARN_COLOR, alpha: 0.9, join: 'round' });
  warn.circle(0, 0, s * BACKDRAFT_ART.INNER_R).fill({ color: BACKDRAFT_ART.WARN_COLOR, alpha: 0.5 });
  for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
    warn.moveTo(dx * s * BACKDRAFT_ART.INNER_R, dy * s * BACKDRAFT_ART.INNER_R)
      .lineTo(dx * s * BACKDRAFT_ART.RING_R, dy * s * BACKDRAFT_ART.RING_R)
      .stroke({ width: ART.STROKE, color: BACKDRAFT_ART.WARN_COLOR, alpha: 0.85, cap: 'round' });
  }
  // §D-026-4/6 경고 글리프 L2 정합 — additive 글로우(warn 의 자식 → 컨테이너 자식수 불변, warn 과 함께 토글/스케일/점멸).
  const warnGlow = new Graphics();
  warnGlow.blendMode = 'add';
  warnGlow.circle(0, 0, s * (BACKDRAFT_ART.RING_R + 0.10)).fill({ color: BACKDRAFT_ART.WARN_COLOR, alpha: 0.16 });
  warnGlow.circle(0, 0, s * BACKDRAFT_ART.INNER_R).fill({ color: BACKDRAFT_ART.WARN_COLOR, alpha: 0.24 });
  warn.addChild(warnGlow);
  warn.visible = false;
  container.addChild(latent, warn);

  return {
    container,
    update(tMs, mode) {
      if (mode === 'warning') {
        latent.visible = false; warn.visible = true;
        const blink = 0.5 + 0.5 * Math.sin((tMs / BACKDRAFT_ART.WARN_BLINK_MS) * TAU);
        warn.alpha = BACKDRAFT_ART.WARN_ALPHA_MIN + (BACKDRAFT_ART.WARN_ALPHA_MAX - BACKDRAFT_ART.WARN_ALPHA_MIN) * blink;
        warn.scale.set(1 + BACKDRAFT_ART.WARN_AMP * blink);
      } else { // 'latent' (기본)
        warn.visible = false; latent.visible = true;
        const pulse = 0.5 + 0.5 * Math.sin((tMs / BACKDRAFT_ART.LATENT_PULSE_MS) * TAU);
        latent.alpha = BACKDRAFT_ART.LATENT_ALPHA + 0.12 * pulse;
        latent.scale.set(1 + BACKDRAFT_ART.LATENT_AMP * pulse);
      }
    },
    setVisible(b) { container.visible = b; },
  };
}

// ═══════════════════════════════════════════════════════════════════
//  §10.4 화룡 (Pyre Core) — 다층 회전 링 + 러너 점 + 8각 별 코어 (M4/T4.1)
// ═══════════════════════════════════════════════════════════════════

// §10.4 고정 지오메트리(px) + 페이즈 색(전부 PALETTE 참조). 회전 속도는 각 링 상이·방향 반대.
const BOSS_ART = Object.freeze({
  RINGS: [60, 44, 28],                       // §10.4 반경 60/44/28px
  RING_SPEED: [0.00018, -0.00030, 0.00046],  // rad/ms — 링별 속도·방향 상이(외곽 느림/CW, 중간 CCW, 내부 빠름/CW)
  RUNNER_R: 3.2,                             // 러너 점 반경
  RUNNERS: [[0, 0], [0, Math.PI], [1, Math.PI * 0.5], [2, Math.PI * 1.5]], // [링idx, 각오프셋] — 4개
  STAR_OUTER: 20, STAR_INNER: 8,             // 중심 8각 별
  STAR_SPIN: -0.00012, STAR_PULSE_MS: 900, STAR_PULSE_AMP: 0.07,
  RING_WIDTH: 3, HP_R: 66, HP_WIDTH: 3,      // HP 아크(최외곽 밖)
  GLOW_SIZE: 150,                            // 글로우 베이크 정사각 한 변
});

// 페이즈 색(§10.4): P1 #ff5a1f(emberLow) / P2 #ff3355(warning) / P3 흰 코어(uiAccent≈#e8f0ff)+적 글로우(warning).
// #ffffff 는 PALETTE 미정의 → 계약 B17(색은 PALETTE에서만) 준수해 uiAccent(팔레트 내 최백색)로 매핑.
const BOSS_PHASE = Object.freeze({
  1: { ring: PALETTE.emberLow, core: PALETTE.emberLow, glow: PALETTE.emberLow, glowA: 0.42 },
  2: { ring: PALETTE.warning, core: PALETTE.warning, glow: PALETTE.warning, glowA: 0.56 },
  3: { ring: PALETTE.warning, core: PALETTE.uiAccent, glow: PALETTE.warning, glowA: 0.72 },
});

// 8각 별(16정점) 정점 배열 생성 — 로컬 원점 중심.
function starPoints(outer, inner, points = 8) {
  const pts = [];
  for (let i = 0; i < points * 2; i++) {
    const r = (i % 2 === 0) ? outer : inner;
    const a = (-90 + i * (360 / (points * 2))) * Math.PI / 180;
    pts.push(Math.cos(a) * r, Math.sin(a) * r);
  }
  return pts;
}

// makeBossContainer(app): §10.4 화룡 컨테이너. 반환 {container, update(tMs), setPhase(1|2|3), setHpRatio(r)}.
//   지오메트리는 1회 드로잉(링/러너/별) + 페이즈 전환 시에만 색 재드로잉(연 3회, §2.3 매 프레임 재드로잉 아님).
//   update 는 각 링 컨테이너 회전 + 별 자전·펄스 트랜스폼만 갱신. 소비측(boss.js/gameView)은 맵 중앙에 배치.
export function makeBossContainer(app) {
  const container = new Container();
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

  // 글로우(뒤, additive) — app.renderer 존재 시에만 베이크(makeBossContainer() 무인자 호출 호환).
  //   흰색 베이크 후 페이즈색으로 tint(재베이크 없음). app 부재 시 글로우 생략(링/별/러너는 정상 동작).
  let glow = null;
  if (app && app.renderer) {
    const glowTex = bakeGlowTexture(app, (gg, color, dim) => {
      gg.circle(dim / 2, dim / 2, dim * 0.30).fill(color);
    }, BOSS_ART.GLOW_SIZE, PALETTE.uiAccent);
    glow = new Sprite(glowTex);
    glow.anchor.set(0.5); glow.blendMode = 'add';
    container.addChild(glow);
  }

  // 링 3개 — 각각 자체 컨테이너(독립 회전). 링 위 러너 점은 해당 컨테이너 자식 → 링과 함께 공전.
  const ringCons = [];
  const ringGfx = [];
  BOSS_ART.RINGS.forEach((r) => {
    const rc = new Container();
    const g = new Graphics();
    rc.addChild(g);
    ringCons.push(rc); ringGfx.push({ g, r });
    container.addChild(rc);
  });
  BOSS_ART.RUNNERS.forEach(([ri, ang]) => {
    const r = BOSS_ART.RINGS[ri];
    const d = new Graphics();
    d.circle(Math.cos(ang) * r, Math.sin(ang) * r, BOSS_ART.RUNNER_R)
      .fill({ color: PALETTE.uiAccent, alpha: 0.95 });
    ringCons[ri].addChild(d); // 러너 점: 밝은 accent, 1회 드로잉(링 회전에 실려 공전)
  });

  // 중심 8각 별(자전·펄스 컨테이너)
  const starC = new Container();
  const star = new Graphics();
  starC.addChild(star);
  container.addChild(starC);

  // HP 아크(최외곽 밖) — setHpRatio 시에만 재드로잉.
  const hpArc = new Graphics();
  container.addChild(hpArc);

  const drawRings = (color) => ringGfx.forEach(({ g, r }) => {
    g.clear();
    g.circle(0, 0, r).stroke({ width: BOSS_ART.RING_WIDTH, color, alpha: 0.75, join: 'round' });
  });
  const drawStar = (coreColor, ringColor) => {
    star.clear();
    star.poly(starPoints(BOSS_ART.STAR_OUTER, BOSS_ART.STAR_INNER))
      .fill({ color: coreColor, alpha: 0.92 })
      .stroke({ width: ART.STROKE, color: ringColor, alpha: 0.85, join: 'round' });
  };

  let curPhase = 1;
  const api = {
    container,
    // update(tMs[, phase]): 회전·펄스 트랜스폼 갱신. phase 를 넘기면(gameView 소비 — B17 update(t,phase))
    //   페이즈 변동 시에만 setPhase 재색칠(매 프레임 재드로잉 아님).
    update(tMs, phase) {
      for (let i = 0; i < ringCons.length; i++) ringCons[i].rotation = tMs * BOSS_ART.RING_SPEED[i];
      starC.rotation = tMs * BOSS_ART.STAR_SPIN;
      starC.scale.set(1 + BOSS_ART.STAR_PULSE_AMP * Math.sin((tMs / BOSS_ART.STAR_PULSE_MS) * TAU));
      if (phase != null && phase !== curPhase && BOSS_PHASE[phase]) api.setPhase(phase);
    },
    setPhase(p) {
      const c = BOSS_PHASE[p] || BOSS_PHASE[1];
      curPhase = (p === 1 || p === 2 || p === 3) ? p : 1;
      drawRings(c.ring);
      drawStar(c.core, c.ring);
      if (glow) { glow.tint = _hexN(c.glow); glow.alpha = c.glowA; }
    },
    getPhase() { return curPhase; },
    setHpRatio(r) {
      const v = clamp01(r);
      const col = BOSS_PHASE[curPhase] ? BOSS_PHASE[curPhase].ring : PALETTE.warning;
      hpArc.clear();
      // 배경 링(희미) + 남은 HP 만큼 밝은 아크(12시 방향에서 시계방향)
      hpArc.circle(0, 0, BOSS_ART.HP_R).stroke({ width: BOSS_ART.HP_WIDTH, color: PALETTE.grid, alpha: 0.5, join: 'round' });
      if (v > 0) {
        const start = -Math.PI / 2;
        hpArc.arc(0, 0, BOSS_ART.HP_R, start, start + v * TAU)
          .stroke({ width: BOSS_ART.HP_WIDTH, color: col, alpha: 0.9, cap: 'round' });
      }
    },
  };
  api.setPhase(1);
  api.setHpRatio(1);
  return api;
}

// ═══════════════════════════════════════════════════════════════════
//  §D-016-3 포그 타일 오버레이 텍스처 — 지형을 어둡게(정보 차단). 렌더 배선은 ui-ux 소관.
// ═══════════════════════════════════════════════════════════════════

let _lastFogTex = null; // 재호출(스테이지 전환) 시 이전 GPU 텍스처 해제

// makeFogTexture(app): 타일 1칸 크기의 반투명 어두운 포그 텍스처(Texture 1장 반환).
//   소비측(gameView)이 포그 타일 위에 스프라이트로 덮어 지형/불 오버레이/화점 마커를 가린다(D-016-3).
export function makeFogTexture(app) {
  const s = CONFIG.TILE;
  const g = new Graphics();
  g.rect(0, 0, s, s).fill({ color: PALETTE.bg, alpha: 0.72 });          // 기본 어둡게
  g.circle(s * 0.5, s * 0.5, s * 0.52).fill({ color: PALETTE.bg, alpha: 0.16 }); // 중앙 약간 짙게
  g.circle(s * 0.32, s * 0.34, s * 0.22).fill({ color: PALETTE.grid, alpha: 0.10 }); // 안개 결
  g.circle(s * 0.68, s * 0.66, s * 0.18).fill({ color: PALETTE.grid, alpha: 0.08 });
  const tex = app.renderer.generateTexture(g);
  g.destroy();

  if (_lastFogTex) _lastFogTex.destroy(true);
  _lastFogTex = tex;
  return tex;
}

// ═══════════════════════════════════════════════════════════════════
//  §8.2 도시 6단계 시각 티어 (drawCityTier) — 폐허(0) → 네온 메트로폴리스(5)
// ═══════════════════════════════════════════════════════════════════
// 계약 B17: drawCityTier(g, tier, w, h). 탑다운 벡터 도시 조감(§8.2 "아이소메트릭 아님").
//   순수 정적 드로잉(부수효과 없음) → cityScene 이 generateTexture 로 1회 베이크해 재사용.
//   "시각 성장 필수"(§8.2): 건물 수(DENSITY)·건물 높이(스텝 수)·창 점등 비율(WIN_LIT)·네온 라인 수(NEON)·
//   드론 항적 수(DRONES)를 티어 함수로 증가 → 인접 티어 육안 구분.
//   결정론(2가지 결정적 소스, Math.random 없음):
//     ① 위치 안정 해시 _lotHash(cx,cy,salt): 티어와 무관 → 로트·창·네온색이 고정, 티어가 오를수록 "같은 도시가 자라남".
//     ② 티어 시드 RNG makeCityRng(tier): 드론 항적(상공 교통) 배치 — 티어별 고정 시드.
//   반환: 정량 지표 { tier, lots, buildings, windows, neon, drones } (QA 표·디버그용, 호출측 무시 가능 — 시그니처 불변).
//   색: 전부 PALETTE. 네온/드론은 PALETTE 부분집합(CITY_NEON/CITY_DRONE), 건물 톤은 PALETTE 값 사이 _mixN 보간(신규 색 없음).

// 드로잉 지오메트리·티어 파라미터 (balance/config 수치 아님 — ART/NODE_ART 와 동일 성격의 아트 상수).
const CITY = Object.freeze({
  SEED: 0x9E3779B1,          // 티어 RNG 베이스 시드
  LOT: 46,                   // 조감 블록(로트) 한 칸 목표 px (줌아웃 스케일)
  STREET: 0.18,              // 로트 내 도로(여백) 비율
  STEP: 0.09,                // 층 스텝 인셋 비율(건물 최소변 대비) — 스텝 수 = 높이
  TOP_MIN: 0.26,             // 최상단 스텝 최소 크기 비율(과수축 방지)
  WIN_R: 0.030,              // 창 점 반경(로트 최소변 대비)
  WIN_ROWS: 2, WIN_COLS: 2,  // 최상단 옥상 창 격자(§10.2 2×2 규약 계승)
  SPIRE_TIER: 3,             // 이 티어 이상: 옥상 비컨(네온 코어 + 헤일로)
  STREET_NEON_TIER: 4,       // 이 티어 이상: 대로 중앙 네온 대시
  TRAIL_DOTS: 11,            // 드론 항적 점 수(꼬리→머리)
  TRAIL_DOT: 2.1,            // 항적 점 기본 반경 px
  TRAIL_LEN: 0.30,           // 항적 길이(대각선 길이 대비)
  // ── 티어 파라미터 (index 0..5, 길이 = PRESTIGE.TIER_THRESHOLDS.length) ──
  DENSITY:  [0.36, 0.52, 0.64, 0.76, 0.88, 0.98],  // 로트 점유율 → 건물 수
  FLOORS:   [1,    1,    2,    3,    4,    5],       // 최대 스텝(높이). 로트별로 1..FLOORS 로 분포
  WIN_LIT:  [0.00, 0.14, 0.30, 0.46, 0.63, 0.82],   // 창 점등 비율
  NEON:     [0,    0,    1,    2,    3,    4],        // 건물당 네온 라인 수(건물 높이로 상한)
  DRONES:   [0,    1,    2,    4,    7,    11],       // 드론 항적 수
  STREET_A: [0.08, 0.22, 0.38, 0.54, 0.72, 0.92],   // 도로 밝기(폐허=희미/균열 → 대도시=선명)
  BLD_MIX:  [0.00, 0.22, 0.42, 0.62, 0.80, 1.00],   // 건물 톤: grid(폐허) → high(고층) 보간
});

// 네온·드론 색은 PALETTE 부분집합(신규 색 아님) — 색의 유일 정의처는 PALETTE.
const CITY_NEON = [PALETTE.suppressant, PALETTE.oracle, PALETTE.shepherd, PALETTE.firewall, PALETTE.douser];
const CITY_DRONE = [PALETTE.douser, PALETTE.warden, PALETTE.oracle, PALETTE.shepherd];

const _clampCity01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

// mulberry32 — 티어별 고정 시드 결정적 RNG(드론 항적 전용). Math.random 대체.
function makeCityRng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 위치 안정 해시 (cx,cy,salt) → 0..1. 티어와 무관 → 로트 배치/창/네온색이 티어 전반에 고정(도시가 자라남).
function _lotHash(cx, cy, salt) {
  let h = Math.imul(cx + 1, 0x27D4EB2F) ^ Math.imul(cy + 1, 0x165667B1) ^ Math.imul(salt + 1, 0x9E3779B1);
  h = Math.imul(h ^ (h >>> 15), 0x85EBCA77);
  h ^= h >>> 13;
  h = Math.imul(h, 0xC2B2AE3D);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// 도로 그리드(대로) — 밝기 티어 함수. 폐허=균열선, 대도시=중앙 네온 대시.
function _drawStreets(g, tier, cols, rows, ox, oy, cell, streetW) {
  const a = CITY.STREET_A[tier];
  const x0 = ox, y0 = oy, x1 = ox + cols * cell, y1 = oy + rows * cell;
  for (let c = 0; c <= cols; c++) {
    const x = ox + c * cell;
    g.moveTo(x, y0).lineTo(x, y1).stroke({ width: streetW, color: PALETTE.road, alpha: a, cap: 'butt' });
  }
  for (let r = 0; r <= rows; r++) {
    const y = oy + r * cell;
    g.moveTo(x0, y).lineTo(x1, y).stroke({ width: streetW, color: PALETTE.road, alpha: a, cap: 'butt' });
  }
  if (tier === 0) {
    // 폐허: 도로 위 균열(어두운 얇은 선) — 버려진 회색 지대 느낌.
    for (let c = 1; c < cols; c++) {
      const x = ox + c * cell + (_lotHash(c, 0, 7) - 0.5) * cell * 0.3;
      g.moveTo(x, y0).lineTo(x, y1).stroke({ width: 1, color: PALETTE.grid, alpha: 0.5 });
    }
  }
  if (tier >= CITY.STREET_NEON_TIER) {
    // 대로 중앙 네온 대시(네온 밀도 강화).
    const dash = cell * 0.30, gap = cell * 0.28;
    for (let c = 0; c <= cols; c++) {
      const x = ox + c * cell;
      for (let y = y0; y < y1; y += dash + gap) {
        g.moveTo(x, y).lineTo(x, Math.min(y + dash, y1))
          .stroke({ width: 1.5, color: PALETTE.suppressant, alpha: 0.32, cap: 'round' });
      }
    }
  }
}

// 폐허 로트(티어 0) — 그을린 부지 + 부서진 저벽 잔해. 창·네온 없음.
function _drawRuin(g, bx, by, bw, bh, cx, cy) {
  g.rect(bx, by, bw, bh).fill({ color: PALETTE.bg, alpha: 0.5 });
  const parts = 2 + Math.floor(_lotHash(cx, cy, 3) * 2);
  for (let k = 0; k < parts; k++) {
    const hxk = _lotHash(cx, cy, 4 + k), hyk = _lotHash(cx, cy, 8 + k);
    const rw = bw * (0.18 + 0.22 * hxk), rh = bh * (0.12 + 0.10 * hyk);
    const rx = bx + (bw - rw) * hxk, ry = by + (bh - rh) * hyk;
    g.rect(rx, ry, rw, rh)
      .fill({ color: PALETTE.grid, alpha: 0.6 })
      .stroke({ width: ART.STROKE, color: PALETTE.bg, alpha: 0.7, join: 'round' });
  }
}

// 건물(티어 1+) — 적층 스텝(높이) + 옥상 창 + 네온 외곽 + 옥상 비컨.
function _drawBuilding(g, tier, bx, by, bw, bh, cx, cy, stats) {
  const minSide = Math.min(bw, bh);
  const maxF = CITY.FLOORS[tier];
  const floors = 1 + Math.round(_lotHash(cx, cy, 1) * (maxF - 1)); // 로트별 1..maxF 높이 분포

  // 스텝 인셋 — 최상단이 TOP_MIN 미만으로 수축하지 않게 상한.
  let step = minSide * CITY.STEP;
  const maxInset = (minSide * (1 - CITY.TOP_MIN)) / 2;
  if (floors > 1 && step * (floors - 1) > maxInset) step = maxInset / (floors - 1);

  // 적층 스텝: 아래(어둡게)→위(밝게). 톤 = grid→high 보간(티어·층 함수).
  for (let i = 0; i < floors; i++) {
    const ins = i * step;
    const m = _clampCity01(CITY.BLD_MIX[tier] * 0.55 + (floors === 1 ? 0.20 : (i / (floors - 1)) * 0.45));
    const tone = _mixN(PALETTE.grid, PALETTE.high, m);
    g.rect(bx + ins, by + ins, bw - 2 * ins, bh - 2 * ins)
      .fill({ color: tone, alpha: 0.95 })
      .stroke({ width: ART.STROKE, color: PALETTE.bg, alpha: 0.55, join: 'round' });
  }
  stats.buildings++;

  // 옥상 창 2×2 — 점등 비율 WIN_LIT[tier]. 점등창만 stats.windows 로 집계(점등 밀도 지표).
  const topIns = (floors - 1) * step;
  const tx = bx + topIns, ty = by + topIns, tw = bw - 2 * topIns, th = bh - 2 * topIns;
  const litRatio = CITY.WIN_LIT[tier];
  const wr = minSide * CITY.WIN_R;
  for (let r = 0; r < CITY.WIN_ROWS; r++) {
    for (let c = 0; c < CITY.WIN_COLS; c++) {
      const wx = tx + tw * ((c + 0.5) / CITY.WIN_COLS);
      const wy = ty + th * ((r + 0.5) / CITY.WIN_ROWS);
      const salt = 10 + r * CITY.WIN_COLS + c;
      if (_lotHash(cx, cy, salt) < litRatio) {
        const warm = _lotHash(cx, cy, 40 + salt) < 0.55;
        g.circle(wx, wy, wr).fill({ color: warm ? PALETTE.shepherd : PALETTE.uiAccent, alpha: 0.85 });
        stats.windows++;
      } else {
        g.circle(wx, wy, wr).fill({ color: PALETTE.uiPrimary, alpha: 0.10 });
      }
    }
  }

  // 네온 외곽 라인 — 건물당 min(NEON[tier], floors). 상단 스텝부터 하강하며 외곽 스트로크(글로우 언더 + 크리스프).
  const neon = Math.min(CITY.NEON[tier], floors);
  if (neon > 0) {
    const col = CITY_NEON[Math.floor(_lotHash(cx, cy, 2) * CITY_NEON.length) % CITY_NEON.length];
    for (let k = 0; k < neon; k++) {
      const ins = (floors - 1 - k) * step;
      const rx = bx + ins, ry = by + ins, rw = bw - 2 * ins, rh = bh - 2 * ins;
      g.rect(rx, ry, rw, rh).stroke({ width: 4, color: col, alpha: 0.16, join: 'round' });     // 글로우 언더레이(무필터)
      g.rect(rx, ry, rw, rh).stroke({ width: ART.STROKE, color: col, alpha: 0.9, join: 'round' }); // 크리스프 네온
      stats.neon++;
    }
    // 옥상 비컨(고티어) — 네온색 헤일로 + 흰 코어.
    if (tier >= CITY.SPIRE_TIER) {
      const ccx = bx + bw / 2, ccy = by + bh / 2;
      g.circle(ccx, ccy, minSide * 0.10).fill({ color: col, alpha: 0.20 });
      g.circle(ccx, ccy, minSide * 0.045).fill({ color: PALETTE.uiAccent, alpha: 0.95 });
    }
  }
}

// 드론 항적(상공 교통) — 점선 궤적(꼬리 희미→머리 밝음) + 머리 글로우. 티어 시드 RNG 로 배치.
function _drawDroneTrail(g, rng, w, h, stats) {
  const margin = Math.min(w, h) * 0.06;
  const hx = margin + rng() * (w - 2 * margin);
  const hy = margin + rng() * (h * 0.6);                  // 상공 편향 배치
  const dir = rng() * TAU;
  const len = CITY.TRAIL_LEN * Math.hypot(w, h) * (0.7 + 0.6 * rng());
  const curve = (rng() - 0.5) * len * 0.5;
  const col = CITY_DRONE[Math.floor(rng() * CITY_DRONE.length)];
  const nx = Math.cos(dir), ny = Math.sin(dir);
  const pxv = -ny, pyv = nx;                              // 진행 방향 수직(궤적 만곡)
  const N = CITY.TRAIL_DOTS;
  for (let i = 0; i < N; i++) {
    const t = i / (N - 1);
    const along = len * (1 - t);                          // 꼬리(t=0) 멀리, 머리(t=1) hx,hy
    const bend = Math.sin(t * Math.PI) * curve;
    const x = hx - nx * along + pxv * bend;
    const y = hy - ny * along + pyv * bend;
    g.circle(x, y, CITY.TRAIL_DOT * (0.35 + 0.65 * t)).fill({ color: col, alpha: 0.10 + 0.55 * t });
  }
  g.circle(hx, hy, CITY.TRAIL_DOT * 2.2).fill({ color: col, alpha: 0.22 });
  g.circle(hx, hy, CITY.TRAIL_DOT * 1.15).fill({ color: PALETTE.uiAccent, alpha: 0.95 });
  stats.drones++;
}

// drawCityTier(g, tier, w, h): §8.2 도시 6단계 시각 티어를 [0,0,w,h] 로컬에 정적 드로잉. 반환 = 정량 지표.
export function drawCityTier(g, tier, w, h) {
  const TN = PRESTIGE.TIER_THRESHOLDS.length;            // 6 (매직 넘버 회피 — balance 참조)
  const t = tier < 0 ? 0 : tier > TN - 1 ? TN - 1 : (tier | 0);
  const stats = { tier: t, w, h, lots: 0, buildings: 0, windows: 0, neon: 0, drones: 0 };

  g.rect(0, 0, w, h).fill(PALETTE.bg);                   // 다크 배경(§8.2)

  const cell = CITY.LOT;
  const cols = Math.max(1, Math.floor(w / cell));
  const rows = Math.max(1, Math.floor(h / cell));
  const ox = (w - cols * cell) / 2, oy = (h - rows * cell) / 2; // 중앙 정렬
  const streetW = cell * CITY.STREET;

  _drawStreets(g, t, cols, rows, ox, oy, cell, streetW);

  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      stats.lots++;
      const occupied = _lotHash(cx, cy, 0) < CITY.DENSITY[t];
      const bx = ox + cx * cell + streetW / 2;
      const by = oy + cy * cell + streetW / 2;
      const bw = cell - streetW, bh = cell - streetW;
      if (t === 0) {                                     // 폐허: 부지에 잔해만
        if (occupied) _drawRuin(g, bx, by, bw, bh, cx, cy);
      } else if (occupied) {
        _drawBuilding(g, t, bx, by, bw, bh, cx, cy, stats);
      }
    }
  }

  // 드론 항적 — 도시 위 오버레이. 티어 시드 RNG(결정론).
  const rng = makeCityRng((CITY.SEED ^ Math.imul(t + 1, 0x85EBCA77)) >>> 0);
  for (let k = 0; k < CITY.DRONES[t]; k++) _drawDroneTrail(g, rng, w, h, stats);

  return stats;
}
