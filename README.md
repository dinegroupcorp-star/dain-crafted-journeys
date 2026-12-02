# dain-crafted-journeys — GitHub Pages 배포 브랜치

이 브랜치(`gh-pages`)가 그대로 웹으로 서빙됩니다.

커스텀 도메인 `owhoo2.com`이 연결되어 있습니다(루트 `CNAME` 파일이 도메인을 지정).

| 경로 | 내용 | 라이브 URL |
| --- | --- | --- |
| `/` | **오후 2시(Owhoo 2) v2.7** — 전국 17개 상권 204곳 낮술집 **카카오 지도** + 낮술패스 + KO/EN/JA/ZH (PC 2단 레이아웃) | https://owhoo2.com/ |
| `/senior/` | **이음선배** 시니어 멘토링 하이브리드 프로토타입 | https://owhoo2.com/senior/ |

- DNS(호스팅케이알): A `@` 185.199.108.153 / .109.153 / .110.153 / .111.153, CNAME `www` → dinegroupcorp-star.github.io

## 구조 (v2)

```
index.html          앱 셸
assets/styles.css   스타일
src/config.js       런타임 설정 (키 미설정 시 데모 모드)
src/data.js         매장 124곳 데이터
src/hours.js        영업시간 파싱 · 상태 계산
src/map.js          지도 엔진 어댑터(카카오 지도 SDK 기본 · 실패 시 Leaflet+OSM 폴백)
src/backend.js      백엔드 어댑터(Supabase ↔ 데모 localStorage)
src/app.js          화면 · 상태 · 쿠폰/PIN 플로우 · 사장님 입점
src/i18n.js         ko/en/ja/zh 다국어 사전·언어 감지
sw.js, manifest.json  PWA
```

- 정적 파일만으로 동작하며 빌드 단계가 없습니다. ES 모듈이라 `file://` 로는 열리지 않습니다.
- `senior/` 폴더는 이음선배 프로토타입으로, 오후 2시와 별개로 유지됩니다.
- 2026-11-28: 루트의 v1 프로토타입(100곳)을 v2(98곳)로 교체했습니다. v1은 이 브랜치 커밋 이력에서 되돌릴 수 있습니다.
- 2026-11-28 v2.3: 지도 엔진을 카카오 지도(Kakao Maps JS SDK, 앱 ID 1670107)로 전환했습니다. SDK·도메인 문제 시 Leaflet+OSM으로 자동 폴백합니다.
- 2026-12-02 v2.7: 900px 이상에서 **왼쪽 404px 컬럼(로고·검색·시각 토글·권역·빠른 필터·목록) + 오른쪽 넓은 지도** 2단 레이아웃. 상세·필터·패스는 지도 가운데 모달 카드로 뜹니다. 모바일(≤899px) UI는 그대로입니다. 카톡 공유용 `og-image.jpg`(1200×630)도 함께 추가했습니다.
