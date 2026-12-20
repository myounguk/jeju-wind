# 🌬️ 제주 바람·파도 (jeju-wind)

제주도 전역과 주변 바다의 **바람·돌풍·파도·너울·파주기·수온·기온·강수**를 **30일(720시간) 시간별**로 보여 주는 무료 해양기상 지도 웹앱입니다.
Windy 스타일의 흐르는 흰 바람 입자, 색상 히트맵, 30일 타임라인, 지점 상세 시트를 제공합니다.

- 라이브: https://myounguk.github.io/jeju-wind/
- 데이터: [Open-Meteo](https://open-meteo.com/) — **API 키 없음, 100% 무료**
  - 1~14일: Forecast API (`forecast_days=14`, 1시간 간격 336시간 — 바람·돌풍·기온·강수·강수확률·날씨코드)
  - 15~30일: Ensemble API (`models=gfs_seamless`, `forecast_days=30`의 control 멤버 — 바람·풍향·기온·강수)를 이어 붙여 720시간 타임라인 구성 (화면이 뜬 뒤 백그라운드로 불러옴)
  - 파도·너울·파주기·수온: Marine API (최대 10일 240시간)
- 지도: Leaflet 1.9.4 (저장소에 자체 호스팅) + 라벨 없는 어두운 기본 지도(Esri Dark Gray Base) 위에 직접 그린 제주 해안선과 한국어 라벨
  - 참고: CartoDB `dark_nolabels`는 이제 API 키 없이는 「API KEY REQUIRED」 워터마크 타일만 돌려줘서 사용하지 않습니다.

## 기능

| 기능 | 설명 |
|---|---|
| 💨 바람 | 풍속 · 돌풍 히트맵(Windy식 노트(knot) 색조) + 흐르는 흰 입자, `m/s` ↔ `kt` 전환 |
| 🌊 파도·너울 | 파고 · 너울 · 파주기 · 수온 (바다만 표시, 육지는 마스킹, 최대 10일) |
| 🌡️ 기온·비 | 기온 · 강수확률 · 강수량 |
| 지점 배지 | 제주시, 서귀포, 성산, 고산, 우도, 범섬, 문섬, 마라도, 협재, 중문, 김녕, 섶섬 — 겹침 자동 회피 |
| 30일 타임라인 | 오늘~30일차 알약 버튼 + 1시간 슬라이더 + ▶ 자동 재생 |
| 중장기 표시 | 15일 이후는 「중장기 앙상블 · 추세 참고」 배지, 돌풍·강수확률처럼 14일까지만 있는 항목은 안내 문구 표시 |
| 지점 상세 | 배지 탭 또는 지도 아무 곳이나 탭 → 그 지점 예보를 즉시 조회(예보+파도+앙상블), 현재 요약 카드 + 24시간 시간별 / 30일 일별 |

## 파일 구성

- `index.html` · `app.css` · `app.js` — 앱 본체
- `mapdata.js` — 단순화한 제주도·우도·가파도·비양도·차귀도 해안선 및 12개 지점 좌표 (© OpenStreetMap contributors, ODbL)
- `vendor/leaflet.js` · `vendor/leaflet.css` — Leaflet 1.9.4 (BSD-2-Clause)
- `manifest.json`, `icon.svg`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png` — PWA / 홈 화면 추가용

## 배포

GitHub Pages 정적 호스팅 (`main` 브랜치 루트). 빌드 단계 없음.
