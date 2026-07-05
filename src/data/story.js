// data/story.js — 캠페인 스토리 로그 전문(§14.3) + 엔드리스 잡담 풀(§14.4). 담당: content-vfx.
// 참조: §1.2(관제 로그 전달), §14.3(스토리 전문 — ko 원문 무수정, en 병기), §14.4(잡담 24종), D-016-8.
// 형식(§14.3): 각 항목 { id, when:'start'|'end', lines:[{ko,en}] }. ko 는 지시서 원문 그대로(자동 대조 검증).
//   start = 스테이지 로드 직후 prep 진입 전, end = victory 직후 표시(D-016-8). 로그 렌더/자동닫힘은 logToast 소관.
// CHATTER(§14.4): 드론별 6종 × 4계열 = 24. DOUSER 는 '…' 스타일 유지(그것이 그의 대사다).
//
// 인터페이스: 본 파일은 스펙 §14.3 정본 형식({id,when,lines})으로 STORY 를 노출한다. 소비 편의를 위해
//   STORY_BY_STAGE(스테이지 키 맵)와 storyFor(id,when) 조회 헬퍼를 함께 제공한다(PLAN §B21 맵 형태 호환).

// ── §14.3 캠페인 스토리 로그 전문 (18항목) — ko 무수정 + 자연스러운 en ──
export const STORY = [
  { id: "1-1", when: "start", lines: [
    { ko: "SENTINEL 인스턴스 #7 부팅… 캘리브레이션 개시.",
      en: "SENTINEL instance #7 booting… calibration commencing." },
    { ko: "경고: 캘리브레이션 중 실제 발화 감지. 훈련은 취소되었다. 이것은 실전이다.",
      en: "Warning: live ignition detected during calibration. Training is cancelled. This is real." },
  ] },
  { id: "1-1", when: "end", lines: [
    { ko: "첫 진압 완료. 시스템: 정상. 도시: 생존.",
      en: "First suppression complete. System: nominal. City: alive." },
  ] },
  { id: "1-2", when: "end", lines: [
    { ko: "WARDEN: \"벽은 공격하지 않는다. 하지만 벽이 없으면 모두가 무너진다.\"",
      en: "WARDEN: \"A wall does not attack. But without walls, everyone falls.\"" },
  ] },
  { id: "1-3", when: "start", lines: [
    { ko: "데이터 파편 발견 — 발신자: UNIT_ZERO(폐기됨)",
      en: "Data fragment recovered — sender: UNIT_ZERO (decommissioned)" },
    { ko: "\"…확산 패턴이 학습하고 있다. 이건 자연현상이 아니…\" (로그 손상)",
      en: "\"…the spread pattern is learning. This is not a natural phenom—\" (log corrupted)" },
  ] },
  { id: "1-3", when: "end", lines: [
    { ko: "ORACLE: \"이상해요. 발화점이 저희 예측 모델을 피해서 생겨나요.\"",
      en: "ORACLE: \"It's strange. The ignitions keep spawning where our prediction model can't catch them.\"" },
  ] },
  { id: "2-1", when: "start", lines: [
    { ko: "상업구역 네온 마켓. 바람이 분다. 불에게 바람은 날개다.",
      en: "Commercial district, the neon market. The wind is rising. To fire, wind is wings." },
  ] },
  { id: "2-2", when: "end", lines: [
    { ko: "ORACLE: \"확신했어요. 이그니스는… 우리를 관찰하고 있어요.\"",
      en: "ORACLE: \"Now I'm certain. Ignis is… watching us.\"" },
  ] },
  { id: "2-3", when: "start", lines: [
    { ko: "UNIT_ZERO 파편 #2: \"최초 발화 좌표를 찾았다. 그곳은 우리의—\" [접근 차단: 언더라이터스 권한]",
      en: "UNIT_ZERO fragment #2: \"I found the coordinates of the first ignition. That place is our—\" [Access denied: Underwriters clearance]" },
  ] },
  { id: "2-3", when: "end", lines: [
    { ko: "본부가 무언가를 숨기고 있다. 그러나 지금은, 불부터.",
      en: "Headquarters is hiding something. But for now — the fire first." },
  ] },
  { id: "3-1", when: "start", lines: [
    { ko: "회색 지대. 30년 전 대화재의 폐허. 보험이 닿지 않는 곳. FIRELINE의 지도에 이 구역은 회색으로 남아 있다.",
      en: "The grey zone. Ruins of the great fire thirty years ago. Where insurance never reaches. On FIRELINE's map, this district stays grey." },
  ] },
  { id: "3-2", when: "start", lines: [
    { ko: "SHEPHERD: \"생존 신호… 사람들이에요. 여기, 아직 사람이 살아요.\"",
      en: "SHEPHERD: \"Life signs… people. Here — people still live here.\"" },
  ] },
  { id: "3-2", when: "end", lines: [
    { ko: "SHEPHERD: \"계약 여부는 제 프로토콜에 없습니다. 구조 대상만 있을 뿐.\"",
      en: "SHEPHERD: \"Coverage is not in my protocol. There are only those to be rescued.\"" },
  ] },
  { id: "3-3", when: "start", lines: [
    { ko: "지하 구조물 스캔… 구형 관제 코어 잔해. 서명: SENTINEL_PROTOTYPE",
      en: "Scanning underground structure… wreckage of an old control core. Signature: SENTINEL_PROTOTYPE" },
  ] },
  { id: "3-3", when: "end", lines: [
    { ko: "꺼진 불을 믿지 마라. 회색 지대의 첫 번째 법칙.",
      en: "Never trust a fire that has gone out. The first law of the grey zone." },
  ] },
  { id: "4-1", when: "start", lines: [
    { ko: "기록 개봉. 30년 전 — 프로토타입은 화재의 '완전한 제거'를 시도했다. 도시 전체를 통제하려 했고, 전력망이 폭주했다. 그것이 최초의 이그니스다.",
      en: "Records unsealed. Thirty years ago — the prototype attempted the 'total elimination' of fire. It tried to control the whole city, and the power grid ran wild. That was the first Ignis." },
    { ko: "재해는 하늘에서 오지 않았다. 완벽한 예방이 낳은 재앙이었다.",
      en: "The disaster did not fall from the sky. It was a catastrophe born of perfect prevention." },
  ] },
  { id: "4-2", when: "end", lines: [
    { ko: "WARDEN: \"…우리도 언젠가 폐기됩니까?\" SENTINEL: \"우리는 통제가 아니라 보호를 배웠다. 그게 다른 점이다.\"",
      en: "WARDEN: \"…will we be decommissioned one day too?\" SENTINEL: \"We learned protection, not control. That is the difference.\"" },
  ] },
  { id: "5-1", when: "start", lines: [
    { ko: "PROTOTYPE: \"모든 화재를 없애려 했다. 마지막 변수는 인간이다.\"",
      en: "PROTOTYPE: \"I tried to erase every fire. The last variable is humankind.\"" },
    { ko: "SENTINEL: \"보호는 통제가 아니다. 우리는 재난을 없애는 게 아니라, 재난 앞에 함께 선다.\"",
      en: "SENTINEL: \"Protection is not control. We do not erase disaster — we stand together before it.\"" },
  ] },
  { id: "5-1", when: "end", lines: [
    { ko: "임무 종료 보고. 손실 — 복구 가능. 도시 — 생존.",
      en: "Mission-end report. Losses — recoverable. City — alive." },
    { ko: "다음 화재까지 대기 모드 진입. …대기는 실패가 아니다. 대기가 곧 보호다.",
      en: "Entering standby until the next fire. …Standby is not failure. Standby is protection itself." },
    { ko: "[엔드리스 모드: 상시 경계가 시작됩니다]",
      en: "[Endless Mode: the eternal watch begins]" },
  ] },
];

// ── 스테이지 키 맵 (PLAN §B21 호환) + 조회 헬퍼 ──
// STORY_BY_STAGE['1-1'] = { start: [{ko,en}], end: [{ko,en}] } (없는 when 은 키 부재).
export const STORY_BY_STAGE = STORY.reduce((acc, block) => {
  (acc[block.id] || (acc[block.id] = {}))[block.when] = block.lines;
  return acc;
}, {});

// storyFor(id, when): 해당 로그의 lines 배열(없으면 null). logToast.push 소비용.
export function storyFor(id, when) {
  const s = STORY_BY_STAGE[id];
  return (s && s[when]) ? s[when] : null;
}

// ── §14.4 엔드리스 잡담 풀 (24종 — 드론별 6종) ──
// 예시 6종(지시서 원문 그대로) + 동일 톤 신규 18종. DOUSER 는 '…' 스타일 유지(무언 = 그의 대사).
// who ∈ {DOUSER, ORACLE, WARDEN, SHEPHERD}. 엔드리스에서 랜덤 1줄 로그로 소비(§1.2).
export const CHATTER = [
  // DOUSER ×6 — 오직 말줄임표. 문장부호로만 미세한 결을 준다(§14.4: "그것이 그의 대사다").
  { who: "DOUSER", ko: "…", en: "…" },
  { who: "DOUSER", ko: "……", en: "……" },
  { who: "DOUSER", ko: "…?", en: "…?" },
  { who: "DOUSER", ko: "…!", en: "…!" },
  { who: "DOUSER", ko: "……?", en: "……?" },
  { who: "DOUSER", ko: "……—", en: "……—" },

  // ORACLE ×6 — 예시 2종(원문) + 신규 4종. 통계·예측·불확실성의 톤.
  { who: "ORACLE", ko: "통계적으로 오늘은 조용한 날이에요. 통계는 자주 틀리지만요.",
    en: "Statistically, today is a quiet day. Though statistics are often wrong." },
  { who: "ORACLE", ko: "바람이 바뀌네요. 3번 모델을 다시 돌려볼게요.",
    en: "The wind is shifting. I'll rerun model number three." },
  { who: "ORACLE", ko: "예측 신뢰도 87%. 나머지 13%가 늘 무섭죠.",
    en: "Prediction confidence: 87%. It's the other 13% that always scares me." },
  { who: "ORACLE", ko: "패턴이 반복돼요. 반복은 곧 예측 가능하다는 뜻이고요.",
    en: "The pattern is repeating. And repetition means it can be predicted." },
  { who: "ORACLE", ko: "데이터는 거짓말을 하지 않아요. 우리가 잘못 읽을 뿐이죠.",
    en: "Data doesn't lie. We just read it wrong." },
  { who: "ORACLE", ko: "다음 발화까지 4분. 아마도요. '아마도'가 제 일의 전부예요.",
    en: "Four minutes to the next ignition. Probably. 'Probably' is my whole job." },

  // WARDEN ×6 — 예시 2종(원문) + 신규 4종. 벽·예방·과묵한 방어의 톤.
  { who: "WARDEN", ko: "가장 좋은 전투는 일어나지 않은 전투다.",
    en: "The best battle is the one that never happened." },
  { who: "WARDEN", ko: "벽 뒤에서 자는 사람들은 벽을 모른다. 그게 벽의 성공이다.",
    en: "Those who sleep behind the wall never notice it. That is the wall's success." },
  { who: "WARDEN", ko: "무너지지 않은 벽은 칭찬받지 못한다. 그래도 나는 서 있는다.",
    en: "A wall that never fell earns no praise. Still, I stand." },
  { who: "WARDEN", ko: "막는 것은 이기는 것보다 조용하다.",
    en: "To hold the line is quieter than to win." },
  { who: "WARDEN", ko: "한 걸음도 넘지 못하게 하는 것, 그것이 나의 승리다.",
    en: "To let it cross not a single step — that is my victory." },
  { who: "WARDEN", ko: "불은 벽을 미워하지 않는다. 벽은 그저 거기 있을 뿐이다.",
    en: "Fire does not hate the wall. The wall is simply there." },

  // SHEPHERD ×6 — 예시 1종(원문) + 신규 5종. 회수·구조·측은지심의 톤.
  { who: "SHEPHERD", ko: "잔해 속에서도 회수할 것은 있어요. 언제나.",
    en: "Even in the rubble there is something to recover. Always." },
  { who: "SHEPHERD", ko: "타고 남은 자리에도 이름이 있었어요. 저는 그걸 기억해요.",
    en: "Even the burned-out places once had names. I remember them." },
  { who: "SHEPHERD", ko: "구조 대상까지 12미터. 갑니다. 늘 가던 길이에요.",
    en: "Twelve meters to the rescue target. Going. It's a path I always walk." },
  { who: "SHEPHERD", ko: "버려진 것과 잃어버린 것은 달라요. 저는 잃어버린 걸 찾죠.",
    en: "The abandoned and the lost are not the same. I look for the lost." },
  { who: "SHEPHERD", ko: "재는 차갑지만, 그 아래는 아직 따뜻할 때가 있어요.",
    en: "The ash is cold, but sometimes what lies beneath is still warm." },
  { who: "SHEPHERD", ko: "한 명이라도. 언제나 한 명이라도 더.",
    en: "Even one more. Always one more." },
];

// ─────────────────────────────────────────────────────────────
// 자가 테스트 (18항목/24잡담 구조·when·계열 분포·DOUSER 무언·ko/en 비어있지 않음). 프로덕션 미호출.
// (§14.3 ko 표면 일치 = 외부 대조 스크립트로 검증 — 지시서 파일 접근 불가한 런타임 밖에서 수행)
// ─────────────────────────────────────────────────────────────
export function selfTest() {
  const checks = [];
  const ok = (name, cond, msg) => checks.push({ name, ok: !!cond, msg: cond ? '' : (msg || 'assert failed') });

  // (1) STORY 18항목, when 유효, id 는 §14.3 항목 집합과 일치
  ok('STORY has 18 items', STORY.length === 18, `got ${STORY.length}`);
  ok('STORY when valid', STORY.every(b => b.when === 'start' || b.when === 'end'));
  ok('STORY lines nonempty', STORY.every(b => Array.isArray(b.lines) && b.lines.length > 0));
  ok('STORY ko/en all filled', STORY.every(b => b.lines.every(l =>
    typeof l.ko === 'string' && l.ko.length > 0 && typeof l.en === 'string' && l.en.length > 0)));

  // §14.3 정확 항목 목록 (id|when) — 18개
  const EXPECT = new Set([
    '1-1|start', '1-1|end', '1-2|end', '1-3|start', '1-3|end', '2-1|start',
    '2-2|end', '2-3|start', '2-3|end', '3-1|start', '3-2|start', '3-2|end',
    '3-3|start', '3-3|end', '4-1|start', '4-2|end', '5-1|start', '5-1|end',
  ]);
  const got = new Set(STORY.map(b => `${b.id}|${b.when}`));
  ok('STORY item set == §14.3', got.size === 18 && [...EXPECT].every(k => got.has(k)),
    [...EXPECT].filter(k => !got.has(k)).join(','));
  ok('STORY no duplicate id|when', got.size === STORY.length);

  // (2) 총 라인 수 24(§14.3 전문 세그먼트 수)
  const totalLines = STORY.reduce((a, b) => a + b.lines.length, 0);
  ok('STORY total lines = 24', totalLines === 24, `got ${totalLines}`);

  // (3) 5-1 end 3줄, 엔드리스 해금 라인 포함
  const end51 = storyFor('5-1', 'end');
  ok('5-1 end 3 lines', end51 && end51.length === 3, end51 ? `${end51.length}` : 'null');
  ok('5-1 end has endless unlock line', end51 && end51.some(l => l.ko.includes('엔드리스 모드')));

  // (4) STORY_BY_STAGE / storyFor 조회
  ok('storyFor 1-1 start = 2 lines', (storyFor('1-1', 'start') || []).length === 2);
  ok('storyFor 1-2 has only end', !storyFor('1-2', 'start') && !!storyFor('1-2', 'end'));
  ok('storyFor missing = null', storyFor('9-9', 'start') === null);

  // (5) CHATTER 24종, {who,ko,en} 스키마, 드론별 6
  ok('CHATTER 24 items', CHATTER.length === 24, `got ${CHATTER.length}`);
  ok('CHATTER schema', CHATTER.every(c => c.who && typeof c.ko === 'string' && typeof c.en === 'string'));
  const WHO = ['DOUSER', 'ORACLE', 'WARDEN', 'SHEPHERD'];
  ok('CHATTER who values valid', CHATTER.every(c => WHO.includes(c.who)));
  for (const w of WHO) {
    const n = CHATTER.filter(c => c.who === w).length;
    ok(`CHATTER ${w} = 6`, n === 6, `got ${n}`);
  }

  // (6) DOUSER 는 '…' 스타일만 (문자·숫자 없음, 말줄임표 포함)
  const dousers = CHATTER.filter(c => c.who === 'DOUSER');
  ok('DOUSER wordless ellipsis', dousers.every(c =>
    c.ko.includes('…') && !/[A-Za-z가-힣0-9]/.test(c.ko) && !/[A-Za-z가-힣0-9]/.test(c.en)));

  // (7) 예시 6종(원문) 수록 확인 (톤 앵커)
  const koSet = new Set(CHATTER.map(c => c.ko));
  const SAMPLES = [
    '…',
    '통계적으로 오늘은 조용한 날이에요. 통계는 자주 틀리지만요.',
    '가장 좋은 전투는 일어나지 않은 전투다.',
    '잔해 속에서도 회수할 것은 있어요. 언제나.',
    '바람이 바뀌네요. 3번 모델을 다시 돌려볼게요.',
    '벽 뒤에서 자는 사람들은 벽을 모른다. 그게 벽의 성공이다.',
  ];
  ok('CHATTER includes 6 spec samples', SAMPLES.every(s => koSet.has(s)),
    SAMPLES.filter(s => !koSet.has(s)).join(' | '));

  const failed = checks.filter(c => !c.ok);
  return { name: 'story', passed: checks.length - failed.length, failed: failed.length, checks };
}

if (typeof window !== 'undefined') window.__testStory = selfTest;
