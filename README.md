# 🌬️ 제주 바람·파도 (jeju-wind)

제주도 전역과 주변 바다의 **바람·돌풍·파도·너울·파주기·수온·기온·강수**를 14일 시간별로 보여 주는 무료 해양기상 지도 웹앱입니다.
Windy 스타일의 흐르는 바람 입자, 색상 히트맵, 14일 타임라인, 지점 상세 시트를 제공합니다.

- 라이브: https://myounguk.github.io/jeju-wind/
- 데이터: [Open-Meteo](https://open-meteo.com/) Forecast API (14일, 1시간 간격) + Marine API (최대 10일) — **API 키 없음, 100% 무료**
- 지도: Leaflet 1.9.4 (저장소에 자체 호스팅) + CARTO Dark Matter 타일, 재해석한 제주도 해안선 폴리곤(타일이 늦거나 오프라인일 때도 윤곽 표시)

## 기능

| 기능 | 설명 |
|---|---|
| 💨 바람 | 풍속 · 돌풍 히트맵 + 흐르는 바람 입자, `m/s` ↔ `kt` 단위 전환 |
| 🌊 파도·너울 | 파고 · 너울 · 파주기 · 수온 (바다만 표시, 육지는 마스킹) |
| 🌡️ 기온·비 | 기온 · 강수확률 · 강수량 |
| 지점 배지 | 제주시, 서귀포, 성산, 고산, 우도, 범섬, 문섬, 마라도, 협재, 중문, 김녕, 섶섬 — 확대/축소 시 겹침 자동 회피 |
| 14일 타임라인 | 오늘~14일차 알약 버튼 + 1시간 슬라이더 + ▶ 자동 재생 |
| 지점 상세 | 배지 탭 또는 지도 아무 곳이나 탭 → 그 지점의 예보를 즉시 조회해 현재 요약 카드 + 24시간 시간별 / 14일 일별 표시 |

## 파일 구성

- `index.html` · `app.css` · `app.js` — 앱 본체
- `mapdata.js` — 단순화한 제주도·우도·가파도·비양도·차귀도 해안선 및 12개 지점 좌표 (© OpenStreetMap contributors, ODbL)
- `vendor/leaflet.js` · `vendor/leaflet.css` — Leaflet 1.9.4 (BSD-2-Clause)
- `manifest.json`, `icon.svg`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png` — PWA / 홈 화면 추가용

## 배포

GitHub Pages 정적 호스팅 (`main` 브랜치 루트). 빌드 단계 없음.
