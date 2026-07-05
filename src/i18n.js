// i18n.js — §0.2(언어)/§12(UI 텍스트) 경량 로컬라이제이션 (계약 B21). 담당: content-vfx.
// { lang, setLang(l), t(key, vars) }. en 기본 + ko 사전. 누락 키 → 키 문자열 반환(크래시 금지) + DEBUG 시 1회/키 warn.
// UI 문자열은 오직 이 사전을 통해서만 노출(PLAN §A: 하드코딩 리젝). ko 원문은 지시서 톤 유지.
// M2 초기 사전: 타이틀/메뉴, HUD(크레딧·웨이브·코어·바람), 드론 4계열 이름·설명, 업그레이드·판매·비용, 배속·일시정지·방어 개시, 승리·패배.
// (스토리 전문/잡담 24종·전체 UI 문자열은 M4/M7 — story.js 및 사전 확충으로 추가)

import { CONFIG } from './config.js';

// en/ko 키는 대칭이어야 한다(자가 테스트 검증). {token} = 변수 보간.
const EN = {
  'app.title': 'FIRELINE',
  'app.tagline': 'Contain the firestorm.',
  'title.logo': 'FIRELINE',
  'title.tagline': 'Contain the firestorm.',

  'menu.start': 'Start',
  'menu.continue': 'Continue',
  'menu.campaign': 'Campaign',
  'menu.endless': 'Endless',
  'menu.city': 'City',
  'menu.settings': 'Settings',

  'hud.credits': 'Credits {n}',
  'hud.wave': 'Wave {n}/{m}',
  'hud.waveNoMax': 'Wave {n}',
  'hud.core': 'Core {hp}/{max}',
  'hud.wind': 'Wind',
  'hud.speed': 'x{n}',
  'hud.pause': 'Pause',
  'hud.resume': 'Resume',
  'hud.startWave': 'Begin Defense',

  'drone.douser.name': 'DOUSER · Suppressor',
  'drone.douser.desc': 'Sprays suppressant on ignition points to put out fire.',
  'drone.warden.name': 'WARDEN · Barrier',
  'drone.warden.desc': 'Raises firewall lines to block the spread.',
  'drone.oracle.name': 'ORACLE · Recon',
  'drone.oracle.desc': 'Clears fog and boosts allied drone range.',
  'drone.shepherd.name': 'SHEPHERD · Rescue',
  'drone.shepherd.desc': 'Recovers resources from ash and guides civilians.',

  // 분기 8종 (§5.2) — 이름 + 효과 요약. 키 = balance.js DRONES.<type>.branch<A|B>.name (UI 조회 스킴, T3.5 정합).
  'branch.foam.name': 'DOUSER-A · Foam Cannon',
  'branch.foam.desc': 'Wide 3x3 suppressant spray, specialized in containing spread.',
  'branch.cryo.name': 'DOUSER-B · Cryo',
  'branch.cryo.desc': 'High single-target damage; chills ignition heat radiance 50% for 3s.',
  'branch.insulate.name': 'WARDEN-A · Insulator',
  'branch.insulate.desc': 'Permanently cuts one nearby power line (arc counter).',
  'branch.bulkhead.name': 'WARDEN-B · Bulkhead',
  'branch.bulkhead.desc': 'Straight 9-tile barrier, rotatable 90 degrees by tap.',
  'branch.precog.name': 'ORACLE-A · Precog',
  'branch.precog.desc': 'Reveals next wave ignition spawns during prep phase.',
  'branch.marker.name': 'ORACLE-B · Marker',
  'branch.marker.desc': 'Ignition points in range take +25% damage.',
  'branch.salvage.name': 'SHEPHERD-A · Salvage',
  'branch.salvage.desc': 'Recovers +10/s and adds +20% wave-clear bonus.',
  'branch.medic.name': 'SHEPHERD-B · Medic',
  'branch.medic.desc': 'Nullifies core/drone damage once per wave in range.',

  'action.upgrade': 'Upgrade',
  'action.sell': 'Sell',
  'action.startDefense': 'Begin Defense',
  'action.pause': 'Pause',
  'action.resume': 'Resume',
  'action.intervention': 'Intervention',
  'action.douse': 'Emergency Douse',
  'action.rotate': 'Rotate',
  'label.cost': 'Cost {c}',
  'label.refund': 'Refund {c}',
  'label.speed': 'x{n}',

  // 긴급 개입 (§9) 상태
  'intervention.charges': 'Charges {n}/{m}',
  'intervention.recharge': 'Recharging {s}s',
  'intervention.ready': 'Ready',

  // 변이 경고 (§4.4 / §9)
  'warn.arc': 'Arc: power line ignition in {s}s',
  'warn.arcImminent': 'Power line ignition imminent',
  'warn.backdraft': 'Backdraft: explosion in {s}s',
  'warn.backdraftLatent': 'Latent backdraft detected',
  'warn.backdraftDisarmed': 'Backdraft neutralized',
  'warn.arcSec': 'Arc {s}s',

  'build.cost': 'Cost {c}',
  'build.fail.credits': 'Not enough credits',
  'build.fail.occupied': 'Tile occupied',
  'build.fail.placement': 'Cannot build here',
  'build.fail.cap': 'Drone limit reached',
  'build.fail.generic': 'Cannot build here',

  'upgrade.level': 'Lv {lv}',
  'upgrade.upgrade': 'Upgrade',
  'upgrade.cost': 'Cost {c}',
  'upgrade.branch': 'Branch',
  'upgrade.branchPick': 'Choose a branch',
  'upgrade.branchLabel': 'Branch: {name}',
  'upgrade.rotate': 'Rotate',
  'upgrade.sell': 'Sell',
  'upgrade.refund': 'Refund {r}',
  'upgrade.fail.credits': 'Not enough credits',
  'upgrade.fail.max': 'Max level',
  'upgrade.fail.generic': 'Cannot upgrade',

  'stat.dps': 'DPS',
  'stat.ext': 'Suppress',
  'stat.range': 'Range',
  'stat.len': 'Length',
  'stat.hold': 'Hold',
  'stat.vision': 'Vision',
  'stat.rangeBuff': 'Range+',
  'stat.recover': 'Recover',
  // 분기 스펙 숫자 스탯(§5.2) — upgradePanel 이 balance.js 분기 스펙 키를 stat.<key> 로 조회.
  'stat.aoeSize': 'Area',
  'stat.debuff': 'Chill',
  'stat.debuffS': 'Chill s',
  'stat.cutRange': 'Cut Range',
  'stat.nodeDmgBonus': 'Mark Dmg',
  'stat.clearBonus': 'Clear Bonus',
  'stat.shieldPerWave': 'Shield/Wave',

  'result.victory': 'Victory',
  'result.defeat': 'Defeat',

  // ── 엔드리스 씬 (§12.1 / §14.2 / D-018) ──
  'endless.round': 'Round {n}',
  'endless.seed': 'Seed {s}',
  'endless.best': 'Best Wave {n}',
  'endless.defeatTitle': 'City Overrun',
  'endless.reached': 'Reached Wave {n}',
  'endless.toTitle': 'To Title',
  // 재건 선언(§8.1/D-020-3): prep 전용 자발 프레스티지
  'endless.rebuild': 'Declare Rebuild',
  'endless.rebuildMsg': 'Settle Wave {n} progress into RF\nand end this session.',
  'endless.rebuildYes': 'Declare',
  'endless.rebuildNo': 'Cancel',
  'endless.rebuildDone': 'Rebuild Declared',
  'endless.rfGained': 'RF Earned {n}',
  'endless.toCity': 'To City',

  // ── 캠페인 씬 (§1.3 무대·서사 비트 / T4.1) ──
  'campaign.title': 'Campaign',
  'campaign.select': 'Select Stage',
  'campaign.stage': 'Stage {id}',
  'campaign.cleared': 'Cleared',
  'campaign.current': 'In Progress',
  'campaign.locked': 'Locked',
  'campaign.endlessUnlocked': 'Endless Mode unlocked',
  // 챕터명(무대)
  'chapter.1': 'Residential District',
  'chapter.2': 'Commercial District',
  'chapter.3': 'The Grey Zone',
  'chapter.4': 'Headquarters Tower',
  'chapter.5': 'Central Power Plant',
  // 스테이지명(서사 비트)
  'stage.1-1.name': 'Sentinel boot, first ignition',
  'stage.1-2.name': 'First successful defense',
  'stage.1-3.name': 'Unit Zero log fragment #1',
  'stage.2-1.name': 'A suspicion that Ignis is learning',
  'stage.2-2.name': 'Prediction-evasion pattern confirmed',
  'stage.2-3.name': 'Log fragment #2 (blocked)',
  'stage.3-1.name': 'Into the insurance blind spot',
  'stage.3-2.name': 'Survivors discovered',
  'stage.3-3.name': 'Prototype wreckage found',
  'stage.4-1.name': 'The truth: the origin of Ignis',
  'stage.4-2.name': 'The prototype awakens',
  'stage.5-1.name': 'Final battle vs the Pyre Core',

  // ── 온보딩 3단계 (§12.4 / D-016-9) ──
  'onboarding.place': 'Tap a road or green tile to deploy a drone.',
  'onboarding.start': 'Press Begin Defense to start the wave.',
  'onboarding.destroy': 'Destroy the ignition point to put out the fire.',
  'onboarding.skip': 'Skip',

  // ── 시민 구조 (§3-2 / D-016-6) ──
  'civilian.label': 'Civilians',
  'civilian.rescued': 'Rescued {n}/{m}',
  'civilian.safe': 'Civilian rescued',

  // ── 보스: 화룡 (§6 / §10.4) ──
  'boss.name': 'PYRE CORE',
  'boss.appear': 'PYRE CORE emerges.',
  'boss.hp': 'Boss {hp}/{max}',
  'boss.phase': 'Phase {n}',
  'boss.phase1': 'Phase 1 · Ignition Field',
  'boss.phase2': 'Phase 2 · Arc Storm',
  'boss.phase3': 'Phase 3 · Reshaping',
  'boss.defeated': 'PYRE CORE contained.',

  // ── M4 통합 배선 키 (T4.4) — 씬/UI 코드가 실제 참조하는 키 보충 (계약 정합) ──
  // 로그 토스트 스킵 / 캠페인 씬(뒤로·챕터 라벨) / 온보딩(코드 키) / 실패 사유 매핑(reasonKey 대상).
  'log.skip': 'Skip',
  // §7.3/D-020-6 복귀 힌트 토스트(main.js HINT_CHECK_DEFENSE_KEY) — 인게임 복귀(visible) 시 세션당 1회 (T6.5 보충).
  'hint.checkDefense': 'Back online — review your defenses.',
  'campaign.back': 'Back',
  'campaign.ch.1': 'Residential District',
  'campaign.ch.2': 'Commercial District',
  'campaign.ch.3': 'The Grey Zone',
  'campaign.ch.4': 'Headquarters Tower',
  'campaign.ch.5': 'Central Power Plant',
  'onboard.place': 'Tap a road or green tile to deploy a drone.',
  'onboard.start': 'Press Begin Defense to start the wave.',
  'onboard.node': 'Destroy the ignition point to put out the fire.',
  'build.fail.coreTile': 'Cannot build on the core',
  'build.fail.locked': 'Drone not unlocked yet',
  'upgrade.fail.needLv3': 'Requires Lv 3',
  'upgrade.fail.branched': 'Already branched',
  'upgrade.fail.notRotatable': 'Not rotatable',

  // ── 관제 리포트 씬 (§7.4 / §7.2 / T6.3) ──
  'report.title': 'Control Report',
  'report.absence': 'Away for {h}h {m}m',
  'report.outcome.success': 'Auto-Defense: Success',
  'report.outcome.partial': 'Auto-Defense: Partial Damage',
  'report.outcome.collapse': 'Auto-Defense: Line Collapsed',
  'report.events': 'Ignition events {n}',
  'report.credits': 'Credits earned {n}',
  'report.rf': 'Recovery Fund {n}',
  'report.chatter.success': 'ORACLE — Welcome back. A quiet shift. The models held, for once.',
  'report.chatter.partial': 'ORACLE — Welcome back. Sector 3 ran a little hot, but we held the line.',
  'report.chatter.collapse': 'ORACLE — ...You are back. The line broke while you were away. We rebuild.',
  'report.toCity': 'View City',
  'report.resume': 'Resume Defense',
  'report.rebuild': 'Rebuild City',
  'report.reward': 'Watch Ad · Rewards x2',
  'report.rewarded': 'Rewards x2 applied',

  // ── 프레스티지 도시 씬 (§8.2 / §8.1 / T6.3) ──
  'city.title': 'City Reconstruction',
  'city.back': 'Back',
  'city.rf': 'Recovery Fund {n}',
  'city.tier': 'City Tier {n}/{max}',
  'city.step': 'Lv {lv}/{max}',
  'city.buy': 'Buy · {c} RF',
  'city.maxed': 'Maxed',
  'city.cat.infra': 'Infrastructure',
  'city.cat.drone': 'Drones',
  'city.cat.economy': 'Economy',
  'city.cat.control': 'Control',
  'city.up.fireproof.name': 'Fireproofing',
  'city.up.fireproof.effect': 'Fuel -3%',
  'city.up.waterway.name': 'Waterways',
  'city.up.waterway.effect': 'Water +0.4 rows',
  'city.up.smartgrid.name': 'Smart Grid',
  'city.up.smartgrid.effect': 'Arc delay +1s',
  'city.up.douserPow.name': 'DOUSER Output',
  'city.up.douserPow.effect': 'Performance +6%',
  'city.up.wardenPow.name': 'WARDEN Output',
  'city.up.wardenPow.effect': 'Performance +6%',
  'city.up.oraclePow.name': 'ORACLE Output',
  'city.up.oraclePow.effect': 'Performance +6%',
  'city.up.shepherdPow.name': 'SHEPHERD Output',
  'city.up.shepherdPow.effect': 'Performance +6%',
  'city.up.budget.name': 'Starting Budget',
  'city.up.budget.effect': 'Start credits +40',
  'city.up.salvage.name': 'Salvage Efficiency',
  'city.up.salvage.effect': 'Rewards +5%',
  'city.up.offlineProto.name': 'Offline Protocol',
  'city.up.offlineProto.effect': 'Offline defense +8%',
  'city.up.forecast.name': 'Forecast Model',
  'city.up.forecast.effect': 'Warning lead +2s',
  'city.up.surge.name': 'Surge Capacity',
  'city.up.surge.effect': 'Intervention max +1',

  // ── 설정 패널 (§12.1 / §14.1 settings / D-022-1: 뮤트·언어 en↔ko·뒤로) ──
  'settings.title': 'Settings',
  'settings.sound': 'Sound',
  'settings.mute': 'Mute',
  'settings.on': 'On',
  'settings.off': 'Off',
  'settings.language': 'Language',
  'settings.langEn': 'English',
  'settings.langKo': '한국어',
  'settings.back': 'Back',

  // ── 리워드 광고: 코어 부활 (§13 (b) / D-022-3: 패배 시 코어 HP 30% 부활 1회) ──
  'revive.offer': 'Watch Ad · Revive Core',
  'revive.done': 'Core revived',
  'result.revive': 'Revive (Ad)',
};

const KO = {
  'app.title': 'FIRELINE',
  'app.tagline': '번지는 화염을 차단하라.',
  'title.logo': 'FIRELINE',
  'title.tagline': '번지는 화염을 차단하라.',

  'menu.start': '시작',
  'menu.continue': '이어하기',
  'menu.campaign': '캠페인',
  'menu.endless': '엔드리스',
  'menu.city': '도시',
  'menu.settings': '설정',

  'hud.credits': '크레딧 {n}',
  'hud.wave': '웨이브 {n}/{m}',
  'hud.waveNoMax': '웨이브 {n}',
  'hud.core': '코어 {hp}/{max}',
  'hud.wind': '바람',
  'hud.speed': 'x{n}',
  'hud.pause': '일시정지',
  'hud.resume': '재개',
  'hud.startWave': '방어 개시',

  'drone.douser.name': 'DOUSER · 진압형',
  'drone.douser.desc': '화점에 소화제를 살포해 진화한다.',
  'drone.warden.name': 'WARDEN · 차단형',
  'drone.warden.desc': '방화선을 세워 확산을 차단한다.',
  'drone.oracle.name': 'ORACLE · 정찰형',
  'drone.oracle.desc': '시야를 밝히고 아군 드론 사거리를 강화한다.',
  'drone.shepherd.name': 'SHEPHERD · 구조형',
  'drone.shepherd.desc': '전소지에서 자원을 회수하고 시민을 유도한다.',

  // 분기 8종 (§5.2) — 이름 + 효과 요약. 키 = balance.js DRONES.<type>.branch<A|B>.name (UI 조회 스킴, T3.5 정합).
  'branch.foam.name': 'DOUSER-A · 폼캐논',
  'branch.foam.desc': '3×3 광역 살수로 확산 억제에 특화.',
  'branch.cryo.name': 'DOUSER-B · 크라이오',
  'branch.cryo.desc': '단일 화점 고화력, 명중 시 화점 heat 방사 50% 감소 3초.',
  'branch.insulate.name': 'WARDEN-A · 절연 필드',
  'branch.insulate.desc': '사거리 내 전력망 간선 1개 상시 절단 (아크 카운터).',
  'branch.bulkhead.name': 'WARDEN-B · 격벽 프로토콜',
  'branch.bulkhead.desc': '직선 9타일 장벽, 탭으로 90° 회전.',
  'branch.precog.name': 'ORACLE-A · 프리코그',
  'branch.precog.desc': '준비 페이즈에 다음 웨이브 화점 스폰 위치 표시.',
  'branch.marker.name': 'ORACLE-B · 마커',
  'branch.marker.desc': '사거리 내 화점 피해 +25%.',
  'branch.salvage.name': 'SHEPHERD-A · 샐비지',
  'branch.salvage.desc': '회수 +10/초, 웨이브 클리어 보너스 +20%.',
  'branch.medic.name': 'SHEPHERD-B · 메딕',
  'branch.medic.desc': '사거리 내 코어/드론 피해 무효 1회/웨이브.',

  'action.upgrade': '업그레이드',
  'action.sell': '판매',
  'action.startDefense': '방어 개시',
  'action.pause': '일시정지',
  'action.resume': '재개',
  'action.intervention': '긴급 개입',
  'action.douse': '긴급 살수',
  'action.rotate': '회전',
  'label.cost': '비용 {c}',
  'label.refund': '환급 {c}',
  'label.speed': 'x{n}',

  // 긴급 개입 (§9) 상태
  'intervention.charges': '충전 {n}/{m}',
  'intervention.recharge': '충전 중 {s}초',
  'intervention.ready': '준비됨',

  // 변이 경고 (§4.4 / §9)
  'warn.arc': '아크: {s}초 후 전력망 발화',
  'warn.arcImminent': '전력망 발화 임박',
  'warn.backdraft': '백드래프트: {s}초 후 폭발',
  'warn.backdraftLatent': '잠복 백드래프트 탐지',
  'warn.backdraftDisarmed': '백드래프트 무력화',
  'warn.arcSec': '아크 {s}초',

  'build.cost': '비용 {c}',
  'build.fail.credits': '크레딧 부족',
  'build.fail.occupied': '이미 배치됨',
  'build.fail.placement': '배치 불가 위치',
  'build.fail.cap': '드론 상한 도달',
  'build.fail.generic': '배치할 수 없음',

  'upgrade.level': 'Lv {lv}',
  'upgrade.upgrade': '업그레이드',
  'upgrade.cost': '비용 {c}',
  'upgrade.branch': '분기',
  'upgrade.branchPick': '분기 선택',
  'upgrade.branchLabel': '분기: {name}',
  'upgrade.rotate': '회전',
  'upgrade.sell': '판매',
  'upgrade.refund': '환급 {r}',
  'upgrade.fail.credits': '크레딧 부족',
  'upgrade.fail.max': '최대 레벨',
  'upgrade.fail.generic': '업그레이드 불가',

  'stat.dps': 'DPS',
  'stat.ext': '진화력',
  'stat.range': '사거리',
  'stat.len': '길이',
  'stat.hold': '유지',
  'stat.vision': '시야',
  'stat.rangeBuff': '사거리+',
  'stat.recover': '회수',
  // 분기 스펙 숫자 스탯(§5.2) — upgradePanel 이 balance.js 분기 스펙 키를 stat.<key> 로 조회.
  'stat.aoeSize': '광역',
  'stat.debuff': '냉각',
  'stat.debuffS': '냉각 초',
  'stat.cutRange': '절단 사거리',
  'stat.nodeDmgBonus': '마킹 피해',
  'stat.clearBonus': '클리어 보너스',
  'stat.shieldPerWave': '실드/웨이브',

  'result.victory': '승리',
  'result.defeat': '패배',

  // ── 엔드리스 씬 (§12.1 / §14.2 / D-018) ──
  'endless.round': '회차 {n}',
  'endless.seed': '시드 {s}',
  'endless.best': '최고 웨이브 {n}',
  'endless.defeatTitle': '도시 붕괴',
  'endless.reached': '도달 웨이브 {n}',
  'endless.toTitle': '타이틀로',
  // 재건 선언(§8.1/D-020-3): prep 전용 자발 프레스티지
  'endless.rebuild': '재건 선언',
  'endless.rebuildMsg': '완료 웨이브 {n}의 성과를\nRF로 정산하고 세션을 종료합니다.',
  'endless.rebuildYes': '선언',
  'endless.rebuildNo': '취소',
  'endless.rebuildDone': '재건 선언 완료',
  'endless.rfGained': '획득 RF {n}',
  'endless.toCity': '도시로',

  // ── 캠페인 씬 (§1.3 무대·서사 비트 / T4.1) ──
  'campaign.title': '캠페인',
  'campaign.select': '스테이지 선택',
  'campaign.stage': '스테이지 {id}',
  'campaign.cleared': '클리어',
  'campaign.current': '진행 중',
  'campaign.locked': '잠김',
  'campaign.endlessUnlocked': '엔드리스 모드 해금',
  // 챕터명(무대)
  'chapter.1': '주거구역',
  'chapter.2': '상업구역',
  'chapter.3': '회색지대',
  'chapter.4': '본부 타워',
  'chapter.5': '중앙 발전소',
  // 스테이지명(서사 비트 — §1.3 원문)
  'stage.1-1.name': '센티넬 부팅, 첫 발화',
  'stage.1-2.name': '첫 방어 성공',
  'stage.1-3.name': '유닛 제로 로그 파편 #1',
  'stage.2-1.name': '이그니스가 학습한다는 의심',
  'stage.2-2.name': '예측 회피 패턴 확인',
  'stage.2-3.name': '로그 파편 #2 (차단됨)',
  'stage.3-1.name': '보험 사각지대 진입',
  'stage.3-2.name': '잔류민 발견',
  'stage.3-3.name': '프로토타입 잔해 발견',
  'stage.4-1.name': '진실: 이그니스의 기원',
  'stage.4-2.name': '프로토타입 각성',
  'stage.5-1.name': '최종전 vs 화룡',

  // ── 온보딩 3단계 (§12.4 / D-016-9) ──
  'onboarding.place': '도로나 녹지 타일을 탭해 드론을 배치하세요.',
  'onboarding.start': '[방어 개시]를 눌러 웨이브를 시작하세요.',
  'onboarding.destroy': '화점을 파괴해 불을 진화하세요.',
  'onboarding.skip': '건너뛰기',

  // ── 시민 구조 (§3-2 / D-016-6) ──
  'civilian.label': '시민',
  'civilian.rescued': '구조 {n}/{m}',
  'civilian.safe': '시민 구조 완료',

  // ── 보스: 화룡 (§6 / §10.4) ──
  'boss.name': '화룡',
  'boss.appear': '화룡이 모습을 드러낸다.',
  'boss.hp': '보스 {hp}/{max}',
  'boss.phase': '페이즈 {n}',
  'boss.phase1': '페이즈 1 · 발화장',
  'boss.phase2': '페이즈 2 · 아크 폭풍',
  'boss.phase3': '페이즈 3 · 지형 재구성',
  'boss.defeated': '화룡 진압 완료.',

  // ── M4 통합 배선 키 (T4.4) — 씬/UI 코드가 실제 참조하는 키 보충 (계약 정합) ──
  'log.skip': '건너뛰기',
  // §7.3/D-020-6 복귀 힌트 토스트(main.js HINT_CHECK_DEFENSE_KEY) — 인게임 복귀(visible) 시 세션당 1회 (T6.5 보충).
  'hint.checkDefense': '복귀 완료 — 방어 배치를 점검하세요.',
  'campaign.back': '뒤로',
  'campaign.ch.1': '주거구역',
  'campaign.ch.2': '상업구역',
  'campaign.ch.3': '회색지대',
  'campaign.ch.4': '본부 타워',
  'campaign.ch.5': '중앙 발전소',
  'onboard.place': '도로나 녹지 타일을 탭해 드론을 배치하세요.',
  'onboard.start': '[방어 개시]를 눌러 웨이브를 시작하세요.',
  'onboard.node': '화점을 파괴해 불을 진화하세요.',
  'build.fail.coreTile': '코어에는 배치할 수 없음',
  'build.fail.locked': '아직 해금되지 않은 드론',
  'upgrade.fail.needLv3': 'Lv3 필요',
  'upgrade.fail.branched': '이미 분기됨',
  'upgrade.fail.notRotatable': '회전할 수 없음',

  // ── 관제 리포트 씬 (§7.4 / §7.2 / T6.3) ──
  'report.title': '관제 리포트',
  'report.absence': '부재 시간 {h}시간 {m}분',
  'report.outcome.success': '자동 방어: 성공',
  'report.outcome.partial': '자동 방어: 부분 피해',
  'report.outcome.collapse': '자동 방어: 방어선 붕괴',
  'report.events': '발화 이벤트 {n}회',
  'report.credits': '획득 크레딧 {n}',
  'report.rf': '복구기금 {n}',
  'report.chatter.success': 'ORACLE — 돌아오셨네요. 조용한 교대였어요. 모처럼 예측대로였고요.',
  'report.chatter.partial': 'ORACLE — 돌아오셨네요. 3번 구역이 좀 뜨거웠어요. 그래도 선은 지켰습니다.',
  'report.chatter.collapse': 'ORACLE — …돌아오셨군요. 자리를 비운 사이 방어선이 무너졌어요. 다시 세우죠.',
  'report.toCity': '도시 확인',
  'report.resume': '바로 방어 재개',
  'report.rebuild': '도시 재건',
  'report.reward': '광고 보고 보상 x2',
  'report.rewarded': '보상 x2 적용됨',

  // ── 프레스티지 도시 씬 (§8.2 / §8.1 / T6.3) ──
  'city.title': '도시 재건',
  'city.back': '뒤로',
  'city.rf': '복구기금 {n}',
  'city.tier': '도시 티어 {n}/{max}',
  'city.step': '{lv}/{max}단계',
  'city.buy': '구매 · {c} RF',
  'city.maxed': '최대 단계',
  'city.cat.infra': '인프라',
  'city.cat.drone': '드론',
  'city.cat.economy': '경제',
  'city.cat.control': '관제',
  'city.up.fireproof.name': '내화 건축',
  'city.up.fireproof.effect': '전 타일 연료 -3%',
  'city.up.waterway.name': '수로 확장',
  'city.up.waterway.effect': '수변 +0.4줄',
  'city.up.smartgrid.name': '스마트 배전',
  'city.up.smartgrid.effect': '아크 지연 +1초',
  'city.up.douserPow.name': 'DOUSER 출력',
  'city.up.douserPow.effect': '계열 성능 +6%',
  'city.up.wardenPow.name': 'WARDEN 출력',
  'city.up.wardenPow.effect': '계열 성능 +6%',
  'city.up.oraclePow.name': 'ORACLE 출력',
  'city.up.oraclePow.effect': '계열 성능 +6%',
  'city.up.shepherdPow.name': 'SHEPHERD 출력',
  'city.up.shepherdPow.effect': '계열 성능 +6%',
  'city.up.budget.name': '초기 예산',
  'city.up.budget.effect': '시작 크레딧 +40',
  'city.up.salvage.name': '회수 효율',
  'city.up.salvage.effect': '보상 +5%',
  'city.up.offlineProto.name': '오프라인 프로토콜',
  'city.up.offlineProto.effect': '오프라인 방어력 +8%',
  'city.up.forecast.name': '예측 모델',
  'city.up.forecast.effect': '경고 시간 +2초',
  'city.up.surge.name': '긴급 개입 충전',
  'city.up.surge.effect': '최대 충전 +1',

  // ── 설정 패널 (§12.1 / §14.1 settings / D-022-1: 뮤트·언어 en↔ko·뒤로) ──
  'settings.title': '설정',
  'settings.sound': '사운드',
  'settings.mute': '음소거',
  'settings.on': '켜짐',
  'settings.off': '꺼짐',
  'settings.language': '언어',
  'settings.langEn': 'English',
  'settings.langKo': '한국어',
  'settings.back': '뒤로',

  // ── 리워드 광고: 코어 부활 (§13 (b) / D-022-3: 패배 시 코어 HP 30% 부활 1회) ──
  'revive.offer': '광고 보고 코어 부활',
  'revive.done': '코어 부활됨',
  'result.revive': '부활 (광고)',
};

const DICTS = { en: EN, ko: KO };
const _warned = new Set();

function interpolate(str, vars) {
  if (!vars) return str;
  return str.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}

export const i18n = {
  lang: 'ko',                                  // 기본 ko (사용자 지시 D-024, §0.2 오버라이드)
  setLang(l) { if (DICTS[l]) this.lang = l; return this.lang; },
  t(key, vars) {
    const dict = DICTS[this.lang] || EN;
    let s = dict[key];
    if (s === undefined) s = EN[key];          // 현재 언어 누락 → en 폴백(untranslated, warn 안 함)
    if (s === undefined) {
      if (CONFIG.DEBUG && !_warned.has(key)) { _warned.add(key); console.warn(`[i18n] missing key: ${key}`); }
      return key;                              // 완전 누락 → 키 문자열 반환(크래시 금지)
    }
    return interpolate(s, vars);
  },
  keys() { return Object.keys(EN); },
  has(key) { return Object.prototype.hasOwnProperty.call(EN, key); },
};

// ─────────────────────────────────────────────────────────────
// 자가 테스트 (en/ko 키 대칭 · 보간 · 누락 폴백). 프로덕션 미호출.
// ─────────────────────────────────────────────────────────────
export function selfTest() {
  const checks = [];
  const ok = (name, cond, msg) => checks.push({ name, ok: !!cond, msg: cond ? '' : (msg || 'assert failed') });

  const enKeys = Object.keys(EN).sort();
  const koKeys = Object.keys(KO).sort();

  // (1) 키 대칭
  ok('en/ko same count', enKeys.length === koKeys.length, `en ${enKeys.length} ko ${koKeys.length}`);
  const missingInKo = enKeys.filter(k => !(k in KO));
  const missingInEn = koKeys.filter(k => !(k in EN));
  ok('no key missing in ko', missingInKo.length === 0, missingInKo.join(','));
  ok('no key missing in en', missingInEn.length === 0, missingInEn.join(','));

  // (2) 빈 값 없음
  ok('no empty en values', enKeys.every(k => typeof EN[k] === 'string' && EN[k].length > 0));
  ok('no empty ko values', koKeys.every(k => typeof KO[k] === 'string' && KO[k].length > 0));

  // (3) 보간
  i18n.setLang('en');
  ok('en interpolate wave', i18n.t('hud.wave', { n: 2, m: 5 }) === 'Wave 2/5', i18n.t('hud.wave', { n: 2, m: 5 }));
  i18n.setLang('ko');
  ok('ko interpolate wave', i18n.t('hud.wave', { n: 2, m: 5 }) === '웨이브 2/5', i18n.t('hud.wave', { n: 2, m: 5 }));
  ok('ko drone name', i18n.t('drone.douser.name') === 'DOUSER · 진압형');

  // (4) 누락 키 → 키 문자열 반환(크래시 없음)
  ok('missing key returns key', i18n.t('nonexistent.key.xyz') === 'nonexistent.key.xyz');

  // (5) setLang 잘못된 값 무시
  const prev = i18n.lang;
  i18n.setLang('zz');
  ok('setLang invalid ignored', i18n.lang === prev);

  i18n.setLang('en'); // 테스트 후 기본 복귀

  const failed = checks.filter(c => !c.ok);
  return { name: 'i18n', passed: checks.length - failed.length, failed: failed.length, checks };
}

if (typeof window !== 'undefined') window.__testI18n = selfTest;
