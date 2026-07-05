// data/stages.js — 스테이지 정의 (계약 B21, D-012-3 레전드). 담당: content-vfx.
// 참조: §3.1 그리드(24×14~32×18) / §3.2 타일 7종 / §14.2 웨이브 스케일링(화점 HP).
// 레전드(D-012-3): '.'/' '=도로, l=저층, h=고층, g=녹지, w=수변, G=가스, P=허브, C=코어중심(타일은 도로).
//   gridFromStage(grid.js)가 이 문자열을 파싱한다. hubs/edges/core 는 stageDef 명시값 우선.
// 수치는 balance.js 참조(매직 넘버 금지): credits=ECONOMY.START_CREDITS, 화점 HP=§14.2 WAVES.nodeHp.
// 캠페인 12종(§1.3)은 M4/T4.1에서 정의 — 하단 키 예약 주석.

import { ECONOMY, WAVES, CAMPAIGN, MUTATIONS } from './balance.js';
import { WIND_DIRS } from '../sim/wind.js';
import { gridFromStage, TILE } from '../sim/grid.js'; // selfTest 전용 파싱 검증(계약 B2, 완료 판정)

// 8방위 이름 → 인덱스(0=N 시계방향, B3). windDir 를 이름으로 지정해 매직 넘버 회피.
const DIR = Object.freeze(Object.fromEntries(WIND_DIRS.map((d, i) => [d.name, i])));

// 웨이브별 화점 HP = §14.2 화점HP = 60×1.13^wave (반올림). 스테이지 내 웨이브 번호 기준.
const nodeHp = (w) => Math.round(WAVES.nodeHp(w));

// ── 캠페인 난이도 곡선(웨이브 데이터 — §14.2 nodeHp 참조, 매직 넘버 아님) ──
// 화점 HP = round(nodeHp(ew)), ew = 스테이지 순번(1..12) + WAVE_STEP×웨이브idx.
//   스테이지 순번이 1씩 오르고 스테이지 내부는 WAVE_STEP(<1)씩만 올라 → 전 캠페인 웨이브 HP 강한 단조 증가.
// 시작 크레딧 = START_CREDITS + (챕터-1)×CREDIT_CH_BONUS (스테이지 고유 경제 수치, 챕터 진행 단조 증가).
const CAMP = Object.freeze({ WAVE_STEP: 0.2, CREDIT_CH_BONUS: 60 });
const campHp = (stageIdx, waveIdx) => Math.round(WAVES.nodeHp(stageIdx + CAMP.WAVE_STEP * waveIdx));
const campCredits = (chapter) => ECONOMY.START_CREDITS + (chapter - 1) * CAMP.CREDIT_CH_BONUS;

// 5-1 보스 스테이지 경제(QA M4-B1): 화룡(BOSS.HP_CAMPAIGN=3000)은 코어 이격 배치(bossPos)로 코어 무피해 →
//   승패는 순수 DPS 체크. 캠페인 곡선(campCredits(5)=490)으로는 웜업 후 격파 DPS 확보 불가 → 스테이지 고유 경제로 상향.
//   단조 증가 유지(4-2=430 < 5-1). balance.js 불변(보스 HP 고정) — 경제만 stages 데이터로 조정.
const BOSS_STAGE_CREDITS = 900;

// ── DEV/샌드박스 스테이지 (28×16) — makeTestGrid 계열 레이아웃의 문자열 맵 [D-012-1 유사] ──
// 수변 세로 1줄 굴곡 / 도로 격자(x=3,9,15,21,27, y=2,8,14) / 저층·고층·녹지 혼합 /
// 가스 2(10,3)(16,9) / 허브 4(4,5)(20,5)(20,11)(4,11) / 코어 중심 C(14,8) 3×3 도로.
const DEV_TILES = [
  'hll.llwhl.llllh.llgll.lllll.',
  'lll.llwgl.hllll.ghlll.llhgl.',
  '.......w....................',
  'llh.lllwl.Glgll.hllll.lhlll.',
  'lgl.lhwll.glhll.lllhl.llllh.',
  'lhl.Pwllh.lllll.lgllP.hlllg.',
  'lll.hwgll.lhlll.llhll.llghl.',
  'hll.glwhl.lll...lllll.gllll.',
  '.......w......C.............',
  'gll.llhwl.lll...Glglh.lllll.',
  'llh.llwgl.lllll.hllll.lhlgl.',
  'lll.Pwlll.llhlg.lllhP.lgllh.',
  'lhl.llwlh.llgll.lllll.hllll.',
  'lgl.hlwll.ghlll.llhgl.lllhl.',
  '.......w....................',
  'lll.llwll.hllll.lhlll.llhll.',
];

// ── devMut 변이 테스트 스테이지 (28×16, D-014-6) — dev 기반. 아크/백드래프트 변이 검증용 ──
// 전력허브 4를 코어 근접 링(화선 경로)에 배치: (10,6)(18,6)(18,10)(10,10) — 화점이 허브 인접 스폰 →
//   화선이 허브 도달 → 아크(간선 따라 8초 후 타 허브 발화). edges 링. 코어 C(14,8) 3×3 도로.
// 수변 세로 1줄(x=6) / 도로 x=3,25·y=2,13 / 가스 2(5,4)(23,11) / 저층·고층·녹지 혼합.
const DEVMUT_TILES = [
  'lll.lllllllllllllllllllll.ll',
  'lll.llwllllllllllllllllll.ll',
  '............................',
  'lll.llwllllllllllllllllll.ll',
  'lll.lGwlghllglllglllgllll.ll',
  'lll.llwllllllhlllllllllll.ll',
  'lll.llwlllPlllllllPlllhll.ll',
  'lll.llwllllll...lllllllll.ll',
  'lhl.llwllllll.C.lllllllll.ll',
  'lll.llwllllll...lllllllll.ll',
  'lll.llwlllPlllllllPllllll.ll',
  'lll.llwlllllgllhlllhlllGl.ll',
  'lll.llwlllllllllgllllllll.ll',
  '............................',
  'lll.llwllllllllllllllllll.ll',
  'lll.lllllllllllllllllllll.ll',
];

// ── 캠페인 12종 타일 맵 (T4.1) — §3.1 크기 24×14→32×18, §3.2 타일 7종, D-012-3 레전드 ──
// 무대(§1.3): 주거(1-x) → 상업(2-x) → 회색지대(3-x) → 본부(4-x) → 발전소(5-1).
// 신규 지형 등장 시점: 고층 1-2 / 수변 1-3 / 가스 2-1 / 전력허브 2-3. 수변은 도로 다리(가로 도로열)로
//   부분 관통 → 자연 방화선 + 병목(§3.3-7). 코어 3×3 은 도로('.')로 조성, 중심 'C'.
// 1-1 — 24×14, douser
const S11_TILES = [
  'll.llll.llll.llll.llll.l',
  'll.lllg.llll.glll.llgg.l',
  '........................',
  'll.glll.lgll.llll.llll.l',
  'll.lgll.lglg.llll.llll.g',
  'll.llll.llgg.llll.llll.l',
  'll.llll.gll...lll.llll.l',
  '............C...........',
  'll.llgl.gll...ggg.gllg.l',
  'gl.llll.llll.llll.lllg.l',
  'll.llll.llgl.gllg.llgl.l',
  'll.lllg.llll.glgg.llll.l',
  '........................',
  'll.lgll.lgll.llgl.llll.l',
];
// 1-2 — 24×14, warden
const S12_TILES = [
  'lg.hhll.hhll.llgl.lhll.l',
  'lg.llhl.lllh.hlll.llll.l',
  '........................',
  'll.lllh.llll.ghgl.llll.l',
  'gl.lggh.llll.llll.gllh.l',
  'll.lllg.hlll.gllh.lhhl.l',
  'lg.lggl.lll...hll.lhhl.g',
  '............C...........',
  'lh.lllg.lll...llg.llll.l',
  'gg.llhl.lllh.llhl.glll.g',
  'hl.lgll.lhlg.lllh.llll.g',
  'hl.hllh.lhll.ghhh.lgll.l',
  '........................',
  'll.lhgl.glll.llll.llhg.l',
];
// 1-3 — 24×14, node (수변 등장)
const S13_TILES = [
  'gl.llll.wllh.llll.lhlh.l',
  'hl.glll.lwll.lhhg.llgl.l',
  '........................',
  'lh.llll.glll.ghhl.glhg.l',
  'll.lhll.wlll.llll.llll.l',
  'll.lllh.wlll.lhll.llhl.l',
  'lh.llll.wgl...lgl.hhll.l',
  '............C...........',
  'll.llgh.hwl...lll.lllh.g',
  'lg.hllh.wgll.llhl.llhl.h',
  'gl.llll.glll.hhlg.glll.h',
  'lh.lllg.hllh.hlll.gllg.l',
  '........................',
  'll.lhhh.lwll.ggll.lllh.h',
];
// 2-1 — 26×15, wind (가스 2 등장)
const S21_TILES = [
  'lh.hhlh.wlll.lhhh.lllg.hhl',
  'll.hlll.lhlg.lllh.lhll.llh',
  '..........................',
  'll.lhhw.hhll.hllh.hhlllhll',
  'hl.lhlh.lhhl.llll.Glll.lll',
  'lh.llll.wllh.lllh.lhlh.hll',
  'll.llhl.wlhh...lh.hllh.lll',
  '.............C............',
  'lh.lllw.llgl...hh.hhlh.hhl',
  'll.lhhl.llhl.llll.llgl.hlh',
  'll.hlll.hlll.llhl.hlll.llh',
  'll.lllG.wllh.hglh.hhhllhll',
  '..........................',
  'll.lllw.lggh.hhll.llll.llh',
  'hh.llhh.lhhl.hllg.hlll.hll',
];
// 2-2 — 26×15, oracle (은폐 발화점)
const S22_TILES = [
  'hh.lhll.hlhh.hhlh.llll.lhg',
  'hl.lllw.llll.lgll.lhll.lll',
  '..........................',
  'hl.llll.hhll.llgl.hlhlllll',
  'hl.llll.whlh.lhlh.Glhh.gll',
  'll.hlhh.wlhh.lgll.hhlh.ghl',
  'hl.glhh.lhlh...ll.llll.gll',
  '.............C............',
  'lh.llgl.llll...lg.hgll.lhl',
  'hh.gllh.lllh.hhll.hhhl.lgh',
  'hl.lllh.wlhl.hlll.hhlh.hhl',
  'll.ghhG.llll.lllh.lhlllhll',
  '..........................',
  'll.llhh.hghl.hhlh.llhh.hll',
  'gl.hlll.llhl.gllh.hlll.llh',
];
// 2-3 — 26×15, arc (전력허브 등장). QA M4-B3: 코어(13,7) 인접 가연 ring 을 road-plaza(도로)로 —
//   아크 재점화가 코어 인접 블록을 침수시켜도 도로 방화선이 코어 발화를 차단(310cr로 클리어 가능).
const S23_TILES = [
  'lh.lhlw.lllh.hlgh.lllh.lhl',
  'gl.lllw.lllg.lllg.llll.llh',
  '..........................',
  'll.hlhh.wlll.llll.llllllll',
  'hl.lhhhPwgll.hlll.GPhg.lll',
  'gl.hhhl.lhll...ll.hllh.llh',
  'hl.lllw.hll.....l.glgl.llh',
  '.............C............',
  'll.lhhh.hll.....l.hggh.hhl',
  'lg.ghhh.wlhl...hh.llll.hhl',
  'hl.hllhPllll.lhll.lPhl.hll',
  'hh.hglG.hlll.llhl.llghllhl',
  '..........................',
  'hl.ghgl.hlll.llll.llll.llh',
  'll.lllh.lllh.lghl.llll.lll',
];
// 3-1 — 28×16, fog (포그·회색지대, 수변 2줄)
const S31_TILES = [
  'gl.llgw.llll.llhl.llwl.llglg',
  'gl.llhl.gllg.gggh.lhgw.llglg',
  '............................',
  'll.glwg.ghll.hhll.lglw.lllgl',
  'll.lggw.llll.lgll.hggl.gGllh',
  'gh.lllw.lhlg.llll.ggll.llgll',
  'gh.hhlw.llll.llhl.lghw.llgll',
  '............................',
  'lh.glll.glhl..C.l.hhwg.glllg',
  'lh.lllw.llhg....l.gllw.lggll',
  'lh.llwl.gggl.hllg.hlhl.gllgg',
  'll.ggwl.hhll.glll.glll.lllll',
  '...l......G.............l...',
  'll.llgl.lgll.lllg.hlwl.lgllg',
  'll.llhg.lllg.hghg.hllw.lllgl',
  'gl.lllw.llll.lhll.glgw.lglll',
];
// 3-2 — 28×16, shepherd (시민 구조)
const S32_TILES = [
  'lg.llll.llhg.lgll.gllw.lhlll',
  'll.lggw.lggl.glhh.lglw.lhghl',
  '............................',
  'lg.lhlw.llll.hhll.llll.gllhl',
  'gg.lhlw.hlll.llll.llll.lGhlg',
  'hl.ghlw.hlgl.llll.lggw.lhggg',
  'll.llll.llgh.gghg.llwg.hglll',
  '............................',
  'lg.gllw.lllh..C.l.lllw.llllg',
  'll.llwl.gggl....l.gggg.lghgl',
  'll.lgwl.llgl.llll.llll.lllgg',
  'lg.lglw.llhl.lllg.lllw.hllgl',
  '...l......G.............l...',
  'gl.glgl.lglg.gllg.llgw.hlglg',
  'lh.lhlw.lggl.hlll.lllw.llllg',
  'gg.llwl.lgll.gllg.llhl.lllgg',
];
// 3-3 — 28×16, backdraft (프로토타입 잔해)
const S33_TILES = [
  'gl.llgw.lghl.lllh.gglw.ggggg',
  'lh.llwl.hllg.llll.gllw.gllgl',
  '............................',
  'll.lglw.lhgl.lllg.llll.lglgg',
  'gl.lggw.hllg.gllh.lglw.lGglg',
  'll.lllg.hhgl.lglg.llwl.lllhl',
  'hh.glll.glll.lllh.hlwl.glggh',
  '............................',
  'gl.glwh.llll..C.l.lgll.lghll',
  'll.hlwh.ghll....l.llhh.lhgll',
  'lg.gllw.hlgl.llgl.hllw.lllll',
  'll.gllh.llll.llll.hhwl.hhhll',
  '...l......G.............l...',
  'hl.lghw.llll.gllh.lghw.hhllh',
  'll.llwl.hlgl.llll.llgl.lllgl',
  'lg.hglw.llll.hlgl.lglw.lgllh',
];
// 4-1 — 30×17, internal (본부 코어 수호전, 허브 4, 가스 2). QA M4-B2: 코어(15,8) 인접 가연 ring 을
//   road-plaza(도로)로 — 내부 발화(수호전)를 방어 가능화(원거리 우측은 이미 도로 x=17 방화선).
const S41_TILES = [
  'll.llhw.llhl.llhh.hlhl.llll.ll',
  'hh.lhhw.hhll.ghlh.lhll.hhhl.hl',
  '..............................',
  'hh.hllh.wllh.llhh.llll.lhll.hl',
  'll.llll.Pllh.glhh.llllPllGl.lh',
  'lh.llhl.lhgl.hhll.hhll.lhll.ll',
  'hh.hllw.hlll.l...lhlll.hhhl.ll',
  '..............................',
  'hh.hlll.hlhll..C..lllh.llgl.ll',
  'hl.llll.whlh......hhll.lllh.hh',
  'lh.hlhh.llll.l...llhlh.lgll.ll',
  'hl.hhlw.hlll.hllh.hhhh.lllh.hg',
  '........P.............P.......',
  'lh.hlhG.lhhl.lhll.llhl.hllh.hh',
  'll.hhhh.lhll.lhlh.llhh.hlhh.lh',
  'lh.hhhg.whll.lllh.lhhl.hlhh.hl',
  'hg.llll.whhh.hghh.llhh.lllh.hl',
];
// 4-2 — 30×17, composite (아크+백드래프트 복합, 허브 4, 가스 3)
const S42_TILES = [
  'll.llhw.lhll.lhhl.lhhl.glhh.hl',
  'll.lhhl.hlll.lllh.hhlh.hhgl.hl',
  '..............................',
  'hh.lhll.wllh.hlhh.lhll.hhll.hh',
  'll.llgh.Phll.llll.hglhPhlGh.lh',
  'll.hhhw.lhll.lhll.llhl.lhll.ll',
  'hh.lhll.hlgl.hlhl.hlll.hhhh.ll',
  '..............................',
  'lh.lhll.wllg.l.C..llll.hlll.lh',
  'll.llhh.hhlh.l....lhhl.lhhG.gl',
  'hl.lhlw.hlhl.lhll.llll.lhhl.ll',
  'hl.llhl.lllh.hhhh.llhh.llhh.hh',
  '........P.............P.......',
  'hh.hhhG.hllh.lhll.lllh.llll.lh',
  'll.hllh.wlhh.hhll.glll.llhl.lh',
  'hl.lglh.wlhl.glll.hlll.hhlh.ll',
  'lh.hggl.hlhh.llhh.llll.llhh.hh',
];
// 5-1 — 32×18, boss (중앙 발전소, 허브 6, 가스 4)
const S51_TILES = [
  'lh.lhll.wlll.llhh.llhg.llhl.hlhl',
  'hl.llll.lllh.hghl.hlhl.ggll.hlll',
  '................................',
  'll.hhhl.whll.hgll.lhgh.hllg.hhlh',
  'hh.llhl.wPGl.hghh.hlll.PGhl.hlgh',
  'll.lllg.lwhl.llll.hlhg.hlhl.hlhl',
  'll.llll.lwhh.llll.hhll.lgll.lhll',
  '................................',
  'lg.lllh.lllh.lh...hllh.llhh.llll',
  'll.llPh.lhhl.hh.C.llhl.lllhPGlll',
  'll.hllh.whll.hh...llhh.hllh.hhhh',
  'lh.lllh.lwll.hglg.llll.hlhh.lllh',
  '................................',
  'hl.gllh.wlll.lllh.lghh.lhlh.hhlh',
  'lh.hlhG.lPlg.hlhl.lllh.Plll.hhlh',
  'hl.lhlh.whll.glll.gghl.hlll.lhhh',
  'lh.lllh.whlh.hlll.llll.llhl.hhhh',
  'lh.hlll.lwll.lhhl.hlgl.llhl.llll',
];

export const STAGES = {
  dev: {
    id: 'dev',
    w: 28, h: 16,
    tiles: DEV_TILES,                 // D-012-3 레전드 파싱
    core: { cx: 14, cy: 8 },
    hubs: [{ x: 4, y: 5 }, { x: 20, y: 5 }, { x: 20, y: 11 }, { x: 4, y: 11 }],
    edges: [[0, 1], [1, 2], [2, 3], [3, 0]], // MST 링 + 여분 1
    credits: ECONOMY.START_CREDITS,   // 250
    newElement: 'sandbox',            // 신규 요소 없음(디버그/전투 배선 검증용)
    fog: false,
    // waves: 화점 1/2/3개, 스폰 위치 명시, windDir 명시 (§14.2 HP 참조값)
    waves: [
      { nodes: [{ x: 1, y: 1, hp: nodeHp(1) }], windDir: DIR.E },                          // w1: 화점 1, 동풍
      { nodes: [{ x: 1, y: 1, hp: nodeHp(2) }, { x: 26, y: 13, hp: nodeHp(2) }], windDir: DIR.SE }, // w2: 화점 2, 남동풍
      { nodes: [{ x: 1, y: 1, hp: nodeHp(3) }, { x: 26, y: 13, hp: nodeHp(3) }, { x: 26, y: 1, hp: nodeHp(3) }], windDir: DIR.S }, // w3: 화점 3, 남풍
    ],
  },

  // devMut: 변이(아크·백드래프트) 테스트 스테이지 (D-014-6). 정식 캠페인은 M4/T4.1.
  // 화점이 허브 인접에 스폰 → 화선이 전력허브 도달 → 아크 트리거. 화점 파괴 시 백드래프트 잠복 가능.
  // mutations 는 계약 B21 대로 웨이브별 지정({arc,backdraft}). 화점 스폰은 허브 인접 타일(저층, fuel>0).
  devMut: {
    id: 'devMut',
    w: 28, h: 16,
    tiles: DEVMUT_TILES,               // D-012-3 레전드 파싱
    core: { cx: 14, cy: 8 },
    hubs: [{ x: 10, y: 6 }, { x: 18, y: 6 }, { x: 18, y: 10 }, { x: 10, y: 10 }],
    edges: [[0, 1], [1, 2], [2, 3], [3, 0]], // 링(간선 4) — 아크 전파 경로
    credits: ECONOMY.START_CREDITS,    // 250
    newElement: 'mutations',           // 아크 + 백드래프트 등장
    fog: false,
    // 화점 스폰 = 허브 인접(각 허브의 바깥쪽 저층 타일). windDir 명시. mutations 웨이브별 지정.
    waves: [
      { nodes: [{ x: 11, y: 6, hp: nodeHp(1) }], windDir: DIR.E, mutations: { arc: true, backdraft: true } },                                  // w1: 화점 1 (허브0 인접)
      { nodes: [{ x: 11, y: 6, hp: nodeHp(2) }, { x: 19, y: 10, hp: nodeHp(2) }], windDir: DIR.SE, mutations: { arc: true, backdraft: true } }, // w2: 화점 2 (허브0·허브2 인접)
      { nodes: [{ x: 11, y: 6, hp: nodeHp(3) }, { x: 19, y: 6, hp: nodeHp(3) }, { x: 11, y: 10, hp: nodeHp(3) }], windDir: DIR.S, mutations: { arc: true, backdraft: true } }, // w3: 화점 3 (허브0·1·3 인접)
    ],
  },

  // ── 캠페인 12종 (M4 / T4.1) — §1.3 신규 요소 등장 시점 준수. CAMPAIGN.ORDER 키 ──
  // 필드(계약 B21 + D-016): allowedDrones(게이팅 D-016-1) / calm(1-x, D-016-2) / fog(3-x, D-016-3) /
  //   mutations{arc(2-3~),backdraft(3-3~)} / civilians(3-2, D-016-6) / waves[].boss(5-1, D-016-7) /
  //   nodes[].hidden(2-2 은폐, D-016-4) / newElement(§1.3 신규 요소 라벨).
  // 화점 HP=campHp(스테이지순번,웨이브idx) — 전 캠페인 단조 증가. 크레딧=campCredits(챕터).
  '1-1': {
    id: '1-1', w: 24, h: 14,
    tiles: S11_TILES,
    core: { cx: 12, cy: 7 },
    hubs: [],
    edges: [],
    credits: campCredits(1),
    calm: true, fog: false,
    allowedDrones: ['douser'],
    newElement: 'douser',
    waves: [
      { nodes: [{ x: 3, y: 3, hp: campHp(1, 0) }], windDir: DIR.N },
      { nodes: [{ x: 3, y: 3, hp: campHp(1, 1) }, { x: 20, y: 10, hp: campHp(1, 1) }], windDir: DIR.N },
    ],
  },
  '1-2': {
    id: '1-2', w: 24, h: 14,
    tiles: S12_TILES,
    core: { cx: 12, cy: 7 },
    hubs: [],
    edges: [],
    credits: campCredits(1),
    calm: true, fog: false,
    allowedDrones: ['douser', 'warden'],
    newElement: 'warden',
    waves: [
      { nodes: [{ x: 20, y: 3, hp: campHp(2, 0) }], windDir: DIR.N },
      { nodes: [{ x: 3, y: 3, hp: campHp(2, 1) }, { x: 20, y: 10, hp: campHp(2, 1) }], windDir: DIR.N },
    ],
  },
  '1-3': {
    id: '1-3', w: 24, h: 14,
    tiles: S13_TILES,
    core: { cx: 12, cy: 7 },
    hubs: [],
    edges: [],
    credits: campCredits(1),
    calm: true, fog: false,
    allowedDrones: ['douser', 'warden'],
    newElement: 'node',
    waves: [
      { nodes: [{ x: 3, y: 3, hp: campHp(3, 0) }, { x: 20, y: 3, hp: campHp(3, 0) }], windDir: DIR.N },
      { nodes: [{ x: 3, y: 3, hp: campHp(3, 1) }, { x: 20, y: 3, hp: campHp(3, 1) }, { x: 20, y: 10, hp: campHp(3, 1) }], windDir: DIR.N },
      { nodes: [{ x: 3, y: 3, hp: campHp(3, 2) }, { x: 20, y: 3, hp: campHp(3, 2) }, { x: 3, y: 10, hp: campHp(3, 2) }, { x: 20, y: 10, hp: campHp(3, 2) }], windDir: DIR.N },
    ],
  },
  '2-1': {
    id: '2-1', w: 26, h: 15,
    tiles: S21_TILES,
    core: { cx: 13, cy: 7 },
    hubs: [],
    edges: [],
    credits: campCredits(2),
    calm: false, fog: false,
    allowedDrones: ['douser', 'warden'],
    newElement: 'wind',
    waves: [
      { nodes: [{ x: 3, y: 3, hp: campHp(4, 0) }, { x: 22, y: 3, hp: campHp(4, 0) }], windDir: DIR.E },
      { nodes: [{ x: 3, y: 3, hp: campHp(4, 1) }, { x: 22, y: 3, hp: campHp(4, 1) }, { x: 22, y: 11, hp: campHp(4, 1) }], windDir: DIR.SE },
      { nodes: [{ x: 3, y: 3, hp: campHp(4, 2) }, { x: 22, y: 3, hp: campHp(4, 2) }, { x: 3, y: 11, hp: campHp(4, 2) }], windDir: DIR.S },
    ],
  },
  '2-2': {
    id: '2-2', w: 26, h: 15,
    tiles: S22_TILES,
    core: { cx: 13, cy: 7 },
    hubs: [],
    edges: [],
    credits: campCredits(2),
    calm: false, fog: false,
    allowedDrones: ['douser', 'warden', 'oracle'],
    newElement: 'oracle',
    waves: [
      { nodes: [{ x: 3, y: 3, hp: campHp(5, 0) }, { x: 22, y: 3, hp: campHp(5, 0) }], windDir: DIR.SE },
      { nodes: [{ x: 3, y: 3, hp: campHp(5, 1) }, { x: 22, y: 11, hp: campHp(5, 1), hidden: true }, { x: 3, y: 11, hp: campHp(5, 1) }], windDir: DIR.S },
      { nodes: [{ x: 3, y: 3, hp: campHp(5, 2) }, { x: 22, y: 3, hp: campHp(5, 2) }, { x: 22, y: 11, hp: campHp(5, 2), hidden: true }], windDir: DIR.SW },
    ],
  },
  '2-3': {
    id: '2-3', w: 26, h: 15,
    tiles: S23_TILES,
    core: { cx: 13, cy: 7 },
    hubs: [{ x: 7, y: 4 }, { x: 19, y: 4 }, { x: 19, y: 10 }, { x: 7, y: 10 }],
    edges: [[0, 1], [1, 2], [2, 3], [3, 0]],
    credits: campCredits(2),
    calm: false, fog: false,
    allowedDrones: ['douser', 'warden', 'oracle'],
    mutations: { arc: true },
    newElement: 'arc',
    waves: [
      { nodes: [{ x: 3, y: 3, hp: campHp(6, 0) }, { x: 22, y: 3, hp: campHp(6, 0) }], windDir: DIR.S },
      { nodes: [{ x: 3, y: 3, hp: campHp(6, 1) }, { x: 22, y: 3, hp: campHp(6, 1) }, { x: 22, y: 11, hp: campHp(6, 1) }], windDir: DIR.SW },
      { nodes: [{ x: 3, y: 3, hp: campHp(6, 2) }, { x: 22, y: 3, hp: campHp(6, 2) }, { x: 3, y: 11, hp: campHp(6, 2) }], windDir: DIR.W },
    ],
  },
  '3-1': {
    id: '3-1', w: 28, h: 16,
    tiles: S31_TILES,
    core: { cx: 14, cy: 8 },
    hubs: [],
    edges: [],
    credits: campCredits(3),
    calm: false, fog: true,
    allowedDrones: ['douser', 'warden', 'oracle'],
    newElement: 'fog',
    waves: [
      { nodes: [{ x: 3, y: 3, hp: campHp(7, 0) }, { x: 24, y: 3, hp: campHp(7, 0) }], windDir: DIR.W },
      { nodes: [{ x: 3, y: 3, hp: campHp(7, 1) }, { x: 24, y: 3, hp: campHp(7, 1) }, { x: 24, y: 12, hp: campHp(7, 1) }], windDir: DIR.NW },
      { nodes: [{ x: 3, y: 3, hp: campHp(7, 2) }, { x: 24, y: 3, hp: campHp(7, 2) }, { x: 3, y: 12, hp: campHp(7, 2) }], windDir: DIR.N },
    ],
  },
  '3-2': {
    id: '3-2', w: 28, h: 16,
    tiles: S32_TILES,
    core: { cx: 14, cy: 8 },
    hubs: [],
    edges: [],
    credits: campCredits(3),
    calm: false, fog: true,
    allowedDrones: ['douser', 'warden', 'oracle', 'shepherd'],
    civilians: [{ x: 9, y: 7, n: 3 }, { x: 19, y: 9, n: 2 }, { x: 14, y: 12, n: 4 }],
    newElement: 'shepherd',
    waves: [
      { nodes: [{ x: 3, y: 3, hp: campHp(8, 0) }, { x: 24, y: 3, hp: campHp(8, 0) }], windDir: DIR.NW },
      { nodes: [{ x: 3, y: 3, hp: campHp(8, 1) }, { x: 24, y: 12, hp: campHp(8, 1) }, { x: 3, y: 12, hp: campHp(8, 1) }], windDir: DIR.N },
      { nodes: [{ x: 3, y: 3, hp: campHp(8, 2) }, { x: 24, y: 3, hp: campHp(8, 2) }, { x: 24, y: 12, hp: campHp(8, 2) }], windDir: DIR.NE },
    ],
  },
  '3-3': {
    id: '3-3', w: 28, h: 16,
    tiles: S33_TILES,
    core: { cx: 14, cy: 8 },
    hubs: [],
    edges: [],
    credits: campCredits(3),
    calm: false, fog: true,
    allowedDrones: ['douser', 'warden', 'oracle', 'shepherd'],
    mutations: { backdraft: true },
    newElement: 'backdraft',
    waves: [
      { nodes: [{ x: 3, y: 3, hp: campHp(9, 0) }, { x: 24, y: 3, hp: campHp(9, 0) }], windDir: DIR.N },
      { nodes: [{ x: 3, y: 3, hp: campHp(9, 1) }, { x: 24, y: 3, hp: campHp(9, 1) }, { x: 24, y: 12, hp: campHp(9, 1) }], windDir: DIR.NE },
      { nodes: [{ x: 3, y: 3, hp: campHp(9, 2) }, { x: 24, y: 3, hp: campHp(9, 2) }, { x: 3, y: 12, hp: campHp(9, 2) }, { x: 24, y: 12, hp: campHp(9, 2) }], windDir: DIR.E },
    ],
  },
  '4-1': {
    id: '4-1', w: 30, h: 17,
    tiles: S41_TILES,
    core: { cx: 15, cy: 8 },
    hubs: [{ x: 8, y: 4 }, { x: 22, y: 12 }, { x: 22, y: 4 }, { x: 8, y: 12 }],
    edges: [[0, 1], [1, 2], [2, 3], [3, 0]],
    credits: campCredits(4),
    calm: false, fog: false,
    allowedDrones: ['douser', 'warden', 'oracle', 'shepherd'],
    newElement: 'internal',
    // D-016-5: 내부 발화 — 코어(15,8) 주변 '내부 영역'에서 발화(외곽 규칙은 엔드리스 전용).
    // QA M4-B2 수정: 코어 인접 가연 ring 을 road-plaza(위 S41_TILES 도로화)로 방어 가능화하고,
    //   스폰은 코어 밀착(≤3, 점화 강제로 구조적 클리어 불가)에서 내부 링(≤6, road-plaza 차폐권 밖)으로 재배치.
    //   코어를 둘러싼 4방향 내부 발화(수호전 컨셉 유지) — 각 스폰은 도로격자 방화선으로 코어와 분리.
    waves: [
      { nodes: [{ x: 10, y: 5, hp: campHp(10, 0) }, { x: 20, y: 11, hp: campHp(10, 0) }], windDir: DIR.E },
      { nodes: [{ x: 20, y: 5, hp: campHp(10, 1) }, { x: 10, y: 11, hp: campHp(10, 1) }, { x: 20, y: 8, hp: campHp(10, 1) }], windDir: DIR.SE },
      { nodes: [{ x: 10, y: 5, hp: campHp(10, 2) }, { x: 20, y: 11, hp: campHp(10, 2) }, { x: 15, y: 13, hp: campHp(10, 2) }], windDir: DIR.S },
      { nodes: [{ x: 10, y: 5, hp: campHp(10, 3) }, { x: 20, y: 5, hp: campHp(10, 3) }, { x: 10, y: 11, hp: campHp(10, 3) }, { x: 20, y: 11, hp: campHp(10, 3) }], windDir: DIR.SW },
    ],
  },
  '4-2': {
    id: '4-2', w: 30, h: 17,
    tiles: S42_TILES,
    core: { cx: 15, cy: 8 },
    hubs: [{ x: 8, y: 4 }, { x: 22, y: 12 }, { x: 22, y: 4 }, { x: 8, y: 12 }],
    edges: [[0, 1], [1, 2], [2, 3], [3, 0]],
    credits: campCredits(4),
    calm: false, fog: false,
    allowedDrones: ['douser', 'warden', 'oracle', 'shepherd'],
    mutations: { arc: true, backdraft: true },
    newElement: 'composite',
    waves: [
      { nodes: [{ x: 3, y: 3, hp: campHp(11, 0) }, { x: 26, y: 3, hp: campHp(11, 0) }, { x: 3, y: 13, hp: campHp(11, 0) }], windDir: DIR.S },
      { nodes: [{ x: 3, y: 3, hp: campHp(11, 1) }, { x: 26, y: 3, hp: campHp(11, 1) }, { x: 26, y: 13, hp: campHp(11, 1) }], windDir: DIR.SW },
      { nodes: [{ x: 3, y: 3, hp: campHp(11, 2) }, { x: 26, y: 3, hp: campHp(11, 2) }, { x: 3, y: 13, hp: campHp(11, 2) }, { x: 26, y: 13, hp: campHp(11, 2) }], windDir: DIR.W },
      { nodes: [{ x: 3, y: 3, hp: campHp(11, 3) }, { x: 26, y: 3, hp: campHp(11, 3) }, { x: 3, y: 13, hp: campHp(11, 3) }, { x: 26, y: 13, hp: campHp(11, 3) }], windDir: DIR.NW },
    ],
  },
  '5-1': {
    id: '5-1', w: 32, h: 18,
    tiles: S51_TILES,
    core: { cx: 16, cy: 9 },
    hubs: [{ x: 9, y: 4 }, { x: 23, y: 4 }, { x: 27, y: 9 }, { x: 23, y: 14 }, { x: 9, y: 14 }, { x: 5, y: 9 }],
    edges: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 0], [0, 3]],
    credits: BOSS_STAGE_CREDITS,
    calm: false, fog: false,
    allowedDrones: ['douser', 'warden', 'oracle', 'shepherd'],
    newElement: 'boss',
    // QA M4-B1 수정: 보스 스폰을 코어(16,9)=맵중앙에서 이격(session._bossPos 기본값=맵중앙=코어와 충돌).
    //   화룡을 코어 좌측 (9,9)에 배치 → 세로 도로 방화선(x=12)이 보스 발화반경(BOSS.BURN_RADIUS=3)과 코어를
    //   분리, 코어 무피해(순수 DPS 체크로 클리어 가능). §6 '중앙 발전소' 무대 내 근접 중앙 유지.
    bossPos: { x: 9, y: 9 },
    // D-016-7: 웜업 웨이브 후 boss:true 웨이브 1개. 보스(PyreCore)는 boss.js(T4.2)가 스폰·격파 관리.
    waves: [
      { nodes: [{ x: 3, y: 3, hp: campHp(12, 0) }, { x: 28, y: 3, hp: campHp(12, 0) }, { x: 3, y: 14, hp: campHp(12, 0) }], windDir: DIR.W },
      { nodes: [], windDir: DIR.NW, boss: true },
    ],
  },
};

// ─────────────────────────────────────────────────────────────
// 자가 테스트 (레전드/파싱/웨이브 규격 — grid.gridFromStage 통과 확인). 프로덕션 미호출.
// ─────────────────────────────────────────────────────────────
export function selfTest() {
  const checks = [];
  const ok = (name, cond, msg) => checks.push({ name, ok: !!cond, msg: cond ? '' : (msg || 'assert failed') });

  // 레전드 문자 집합 (D-012-3). 이 외 문자 = 레전드 오류.
  const LEGEND_CHARS = new Set(['.', ' ', 'l', 'h', 'g', 'w', 'G', 'P', 'C']);

  const dev = STAGES.dev;

  // (1) 치수/행 폭
  ok('dev 28×16', dev.w === 28 && dev.h === 16);
  ok('dev rows=16', dev.tiles.length === 16, `got ${dev.tiles.length}`);
  ok('dev all rows width 28', dev.tiles.every(r => r.length === 28));

  // (2) 레전드 오류 0
  let bad = 0, badChar = '';
  for (const row of dev.tiles) for (const ch of row) if (!LEGEND_CHARS.has(ch)) { bad++; badChar = ch; }
  ok('dev legend errors = 0', bad === 0, `bad=${bad} char='${badChar}'`);

  // (3) 코어 마커 'C' 정확히 1개 + core 명시값 일치
  let cCount = 0, cx = -1, cy = -1;
  dev.tiles.forEach((row, y) => { for (let x = 0; x < row.length; x++) if (row[x] === 'C') { cCount++; cx = x; cy = y; } });
  ok('dev core marker C = 1', cCount === 1, `got ${cCount}`);
  ok('dev core matches (14,8)', dev.core.cx === 14 && dev.core.cy === 8 && cx === 14 && cy === 8);

  // (4) 허브 4 + edges 4, 인덱스 유효
  ok('dev hubs = 4', dev.hubs.length === 4);
  ok('dev edges = 4', dev.edges.length === 4);
  ok('dev edge indices valid', dev.edges.every(([a, b]) => a >= 0 && a < dev.hubs.length && b >= 0 && b < dev.hubs.length));
  // 맵의 'P' 개수 = 허브 수
  let pCount = 0; for (const row of dev.tiles) for (const ch of row) if (ch === 'P') pCount++;
  ok('dev P tiles = hubs', pCount === dev.hubs.length, `P=${pCount}`);

  // (5) 가스 2개
  let gas = 0; for (const row of dev.tiles) for (const ch of row) if (ch === 'G') gas++;
  ok('dev gas = 2', gas === 2, `got ${gas}`);

  // (6) credits = ECONOMY 기본
  ok('dev credits = START_CREDITS', dev.credits === ECONOMY.START_CREDITS);

  // (7) 웨이브 3개, 화점 1/2/3, HP 양수, windDir 0..7, 스폰 맵 범위 내
  ok('dev waves = 3', dev.waves.length === 3);
  ok('dev wave node counts 1/2/3', dev.waves[0].nodes.length === 1 && dev.waves[1].nodes.length === 2 && dev.waves[2].nodes.length === 3);
  const allNodes = dev.waves.flatMap(w => w.nodes);
  ok('dev node hp positive', allNodes.every(n => n.hp > 0));
  ok('dev windDir 0..7', dev.waves.every(w => w.windDir >= 0 && w.windDir <= 7));
  ok('dev spawns in bounds', allNodes.every(n => n.x >= 0 && n.x < dev.w && n.y >= 0 && n.y < dev.h));
  // HP = §14.2 반올림 확인
  ok('dev w1 hp = round(nodeHp(1))', dev.waves[0].nodes[0].hp === Math.round(WAVES.nodeHp(1)));

  // ── devMut 변이 테스트 스테이지 (D-014-6) ──
  const dm = STAGES.devMut;
  ok('devMut 28×16', dm.w === 28 && dm.h === 16);
  ok('devMut rows=16', dm.tiles.length === 16, `got ${dm.tiles.length}`);
  ok('devMut all rows width 28', dm.tiles.every(r => r.length === 28));

  let dmBad = 0, dmBadChar = '';
  for (const row of dm.tiles) for (const ch of row) if (!LEGEND_CHARS.has(ch)) { dmBad++; dmBadChar = ch; }
  ok('devMut legend errors = 0', dmBad === 0, `bad=${dmBad} char='${dmBadChar}'`);

  // 코어 마커 1개 + core 명시값 일치
  let dmC = 0, dmcx = -1, dmcy = -1;
  dm.tiles.forEach((row, y) => { for (let x = 0; x < row.length; x++) if (row[x] === 'C') { dmC++; dmcx = x; dmcy = y; } });
  ok('devMut core marker C = 1', dmC === 1, `got ${dmC}`);
  ok('devMut core matches (14,8)', dm.core.cx === 14 && dm.core.cy === 8 && dmcx === 14 && dmcy === 8);

  // 허브 4 + edges 4(링), P 타일 = 허브 수, 허브 타일이 실제 'P'
  ok('devMut hubs = 4', dm.hubs.length === 4);
  ok('devMut edges = 4', dm.edges.length === 4);
  ok('devMut edge indices valid', dm.edges.every(([a, b]) => a >= 0 && a < dm.hubs.length && b >= 0 && b < dm.hubs.length));
  let dmP = 0; for (const row of dm.tiles) for (const ch of row) if (ch === 'P') dmP++;
  ok('devMut P tiles = hubs', dmP === dm.hubs.length, `P=${dmP}`);
  ok('devMut hub tiles are P', dm.hubs.every(h => dm.tiles[h.y][h.x] === 'P'));

  // 웨이브 3개, 화점 1/2/3, mutations{arc,backdraft} 전 웨이브, windDir 유효, 스폰 범위 내
  ok('devMut waves = 3', dm.waves.length === 3);
  ok('devMut wave node counts 1/2/3', dm.waves[0].nodes.length === 1 && dm.waves[1].nodes.length === 2 && dm.waves[2].nodes.length === 3);
  ok('devMut all waves mutations arc+backdraft', dm.waves.every(w => w.mutations && w.mutations.arc === true && w.mutations.backdraft === true));
  const dmNodes = dm.waves.flatMap(w => w.nodes);
  ok('devMut node hp positive', dmNodes.every(n => n.hp > 0));
  ok('devMut windDir 0..7', dm.waves.every(w => w.windDir >= 0 && w.windDir <= 7));
  ok('devMut spawns in bounds', dmNodes.every(n => n.x >= 0 && n.x < dm.w && n.y >= 0 && n.y < dm.h));
  // 화점 스폰이 허브 인접(4-이웃) — 아크 트리거 보장
  const adjHub = (n) => dm.hubs.some(h => Math.abs(h.x - n.x) + Math.abs(h.y - n.y) === 1);
  ok('devMut spawns adjacent to a hub', dmNodes.every(adjHub));
  // 화점 스폰 타일이 허브/코어/도로가 아닌 가연 저층('l')
  ok('devMut spawn tiles are burnable low', dmNodes.every(n => dm.tiles[n.y][n.x] === 'l'));

  // ═══ 캠페인 12종 (T4.1) — gridFromStage 파싱 + 스키마/게이팅/난이도 검증 (완료 판정) ═══
  const order = CAMPAIGN.ORDER;
  ok('campaign 12 keys present', order.length === 12 && order.every(id => STAGES[id]),
    order.filter(id => !STAGES[id]).join(','));

  const ALL4 = new Set(['douser', 'warden', 'oracle', 'shepherd']);
  // 드론 해금 게이팅(D-016-1). 3-2 이후는 전 계열(별도 검사).
  const GATE = {
    '1-1': ['douser'], '1-2': ['douser', 'warden'], '1-3': ['douser', 'warden'],
    '2-1': ['douser', 'warden'], '2-2': ['douser', 'warden', 'oracle'],
    '2-3': ['douser', 'warden', 'oracle'], '3-1': ['douser', 'warden', 'oracle'],
  };
  const ARC_FROM = order.indexOf(MUTATIONS.ARC.CAMPAIGN_FROM);        // '2-3'
  const BD_FROM = order.indexOf(MUTATIONS.BACKDRAFT.CAMPAIGN_FROM);   // '3-3'

  // spawn→core BFS(수변 회피) — §3.3-7 경로 존재 검증용
  const pathToCore = (grid, s, sx, sy) => {
    const seen = new Set([sx + ',' + sy]); const q = [[sx, sy]];
    while (q.length) {
      const [x, y] = q.shift();
      if (x === s.core.cx && y === s.core.cy) return true;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= s.w || ny >= s.h) continue;
        if (grid.getType(nx, ny) === TILE.WATER) continue;
        const k = nx + ',' + ny; if (seen.has(k)) continue; seen.add(k); q.push([nx, ny]);
      }
    }
    return false;
  };

  let prevHpMax = 0, hpMono = true, hpMonoMsg = '';
  for (const id of order) {
    const s = STAGES[id];
    // (a) gridFromStage 파싱 성공 (레전드/크기/코어/허브)
    let parsed = null;
    try { parsed = gridFromStage(s); } catch (e) { ok(`${id} gridFromStage parses`, false, e.message); continue; }
    ok(`${id} gridFromStage parses`, !!parsed && !!parsed.grid);
    const { grid, hubs } = parsed;

    // (b) 크기 24×14 ~ 32×18, 행 폭 일치
    ok(`${id} size in range`, s.w >= 24 && s.w <= 32 && s.h >= 14 && s.h <= 18, `${s.w}×${s.h}`);
    ok(`${id} rows = h`, s.tiles.length === s.h, `got ${s.tiles.length}`);
    ok(`${id} row widths = w`, s.tiles.every(r => r.length === s.w));

    // (c) 레전드 오류 0
    let bad = 0, bc = '';
    for (const r of s.tiles) for (const ch of r) if (!LEGEND_CHARS.has(ch)) { bad++; bc = ch; }
    ok(`${id} legend clean`, bad === 0, `bad ${bad} '${bc}'`);

    // (d) 코어 마커 정확히 1 + core 일치 + 3×3 여유
    let cN = 0, cx = -1, cy = -1;
    s.tiles.forEach((r, y) => { for (let x = 0; x < r.length; x++) if (r[x] === 'C') { cN++; cx = x; cy = y; } });
    ok(`${id} single core marker`, cN === 1, `got ${cN}`);
    ok(`${id} core matches marker`, s.core.cx === cx && s.core.cy === cy && grid.core.cx === cx && grid.core.cy === cy);
    ok(`${id} core 3×3 fits`, cx >= 1 && cx < s.w - 1 && cy >= 1 && cy < s.h - 1);

    // (e) 허브: P 타일 수 = hubs = 파서 hubs, edges 인덱스 유효, 허브 타일은 'P'
    let pN = 0; for (const r of s.tiles) for (const ch of r) if (ch === 'P') pN++;
    ok(`${id} P tiles = hubs`, pN === s.hubs.length && hubs.length === s.hubs.length, `P${pN} hubs${s.hubs.length}`);
    ok(`${id} hub tiles are P`, s.hubs.every(h => s.tiles[h.y][h.x] === 'P'));
    ok(`${id} edge indices valid`, s.edges.every(([a, b]) => a >= 0 && a < s.hubs.length && b >= 0 && b < s.hubs.length));

    // (f) 웨이브 2~5개, 화점 ≤6/웨이브, windDir 0..7
    ok(`${id} waves 2..5`, s.waves.length >= 2 && s.waves.length <= 5, `${s.waves.length}`);
    const nodes = s.waves.flatMap(w => w.nodes);
    ok(`${id} node counts ≤ 6`, s.waves.every(w => w.nodes.length <= 6));
    ok(`${id} windDir 0..7`, s.waves.every(w => w.windDir >= 0 && w.windDir <= 7));

    // (g) 스폰 유효: 범위·불연(수변) 아님·코어중심 아님·HP 양수·코어까지 경로 존재
    ok(`${id} spawns in bounds`, nodes.every(n => n.x >= 0 && n.x < s.w && n.y >= 0 && n.y < s.h));
    ok(`${id} spawns flammable (not water)`, nodes.every(n => grid.getType(n.x, n.y) !== TILE.WATER));
    ok(`${id} spawns off core center`, nodes.every(n => !(n.x === s.core.cx && n.y === s.core.cy)));
    ok(`${id} spawn hp positive`, nodes.every(n => n.hp > 0));
    ok(`${id} spawn→core path exists`, nodes.every(n => pathToCore(grid, s, n.x, n.y)));

    // (h) allowedDrones: 4계열 부분집합 + 게이팅(D-016-1)
    ok(`${id} allowedDrones valid`, Array.isArray(s.allowedDrones) && s.allowedDrones.length > 0 && s.allowedDrones.every(d => ALL4.has(d)));
    if (GATE[id]) ok(`${id} drone gating`, JSON.stringify(s.allowedDrones) === JSON.stringify(GATE[id]), s.allowedDrones.join(','));
    else ok(`${id} all 4 drones (post 3-2)`, s.allowedDrones.length === 4);

    // (i) calm(1-x)/fog(3-x) 규칙 (D-016-2/3)
    ok(`${id} calm iff chapter 1`, (!!s.calm) === (id[0] === '1'));
    ok(`${id} fog iff chapter 3`, (!!s.fog) === (id[0] === '3'));

    // (j) 변이 시점: arc ≥ 2-3, backdraft ≥ 3-3 (§4.4 CAMPAIGN_FROM)
    if (s.mutations && s.mutations.arc) ok(`${id} arc timing (≥2-3)`, order.indexOf(id) >= ARC_FROM);
    if (s.mutations && s.mutations.backdraft) ok(`${id} backdraft timing (≥3-3)`, order.indexOf(id) >= BD_FROM);

    // (k) 스키마 일관성: hidden===true|undefined, civilians{x,y,n}, boss는 5-1만
    ok(`${id} hidden schema`, nodes.every(n => n.hidden === undefined || n.hidden === true));
    if (s.civilians) ok(`${id} civilians schema`, s.civilians.every(c => Number.isInteger(c.x) && Number.isInteger(c.y) && c.n > 0 && grid.getType(c.x, c.y) !== TILE.WATER));
    const bossWaves = s.waves.filter(w => w.boss === true);
    ok(`${id} boss flag only on 5-1`, id === '5-1' ? bossWaves.length === 1 : bossWaves.length === 0);

    // (l) HP 단조: 스테이지별 최대 화점 HP 비감소 (전 캠페인 난이도 단조 증가)
    const hpMax = nodes.reduce((m, n) => Math.max(m, n.hp), 0);
    if (hpMax > 0 && hpMax < prevHpMax) { hpMono = false; hpMonoMsg = `${id} ${hpMax}<${prevHpMax}`; }
    if (hpMax > prevHpMax) prevHpMax = hpMax;
  }
  ok('campaign HP monotonic (non-decreasing)', hpMono, hpMonoMsg);

  // 핵심 신규 요소 존재 확인
  ok('2-2 hidden nodes present', STAGES['2-2'].waves.flatMap(w => w.nodes).some(n => n.hidden === true));
  ok('3-2 civilians present', Array.isArray(STAGES['3-2'].civilians) && STAGES['3-2'].civilians.length > 0);
  {
    const c = STAGES['4-1'].core;
    // D-016-5 '코어 인접 영역' = 내부(외곽/엔드리스 대비). QA M4-B2: 코어 밀착(≤3)은 점화 강제로 구조적
    //   클리어 불가 → road-plaza 차폐 + 내부 링(≤6, 맵 외곽 아님) 스폰으로 완화. 여전히 코어 주변 내부 발화.
    ok('4-1 internal spawns near core (≤6, not perimeter)', STAGES['4-1'].waves.flatMap(w => w.nodes)
      .every(n => Math.max(Math.abs(n.x - c.cx), Math.abs(n.y - c.cy)) <= 6));
  }
  ok('5-1 exactly one boss wave', STAGES['5-1'].waves.filter(w => w.boss === true).length === 1);

  const failed = checks.filter(c => !c.ok);
  return { name: 'stages', passed: checks.length - failed.length, failed: failed.length, checks };
}

if (typeof window !== 'undefined') window.__testStages = selfTest;
