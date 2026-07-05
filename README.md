# FIRELINE 웹 게임

흐르는 화재를 드론으로 차단하는 방치형 타워디펜스 HTML5 게임입니다.

## 온라인 플레이

GitHub Pages에서 직접 플레이 가능:
- **URL**: `https://username.github.io/fireline-public` (또는 설정한 저장소명)

## 로컬 플레이

```bash
# 정적 서버 실행 (Python 3)
python3 -m http.server 8000

# 또는 Node.js 사용
npx serve .
```

브라우저에서 `http://localhost:8000` 접속

## 시스템 요구사항

- 최신 웹 브라우저 (Chrome, Edge, Safari)
- WebGL 지원
- 모바일 터치 지원 (iOS/Android)

## 조작

| 입력 | 동작 |
|---|---|
| 빈 타일 탭 | 방사형 빌드 메뉴 |
| 드론 탭 | 업그레이드/판매 패널 |
| 드래그 | 맵 팬 |
| 휠/핀치 | 줌 |

## 더 많은 정보

- **원본 저장소**: https://github.com/jungduckbae/fireline (프라이빗)
- **게임 설정**: 타이틀 화면의 [설정] 버튼에서 언어(한국어/영어) 변경 가능
