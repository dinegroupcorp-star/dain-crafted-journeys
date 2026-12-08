# dain-crafted-journeys — GitHub Pages 배포 브랜치

이 브랜치(`gh-pages`)가 그대로 웹으로 서빙됩니다.

커스텀 도메인 `owhoo2.com`이 연결되어 있습니다(루트 `CNAME` 파일이 도메인을 지정).

| 경로 | 내용 | 라이브 URL |
| --- | --- | --- |
| `/` | **오후 2시(Owhoo 2) v2.9** — 전국 26개 상권 낮술집 **카카오 지도** + 낮술패스 + KO/EN/JA/ZH + **사장님 센터(점주 혜택 툴·AI 가입 도우미)** | https://owhoo2.com/ |
| `/admin.html` | **오후 2시 어드민 v1.0** — 대표 전용 대시보드(매장 315곳·낮술패스 쿠폰·Supabase 연동 설정) | https://owhoo2.com/admin.html |
| `/senior/` | **이음선배** 시니어 멘토링 하이브리드 프로토타입 | https://owhoo2.com/senior/ |
| `/llms.txt` | AI 에이전트용 안내(점주 가입·혜택 설정·딥링크) | https://owhoo2.com/llms.txt |
| `/area/` | **상권 착지 페이지** — 상권 17곳 × 낮술·브레이크 없음·테라스 (43장 + 목록 1장). 「지금 열린 곳」 실시간 카운터 | https://owhoo2.com/area/ |
| `/store/{id}/` | 매장 상세 정적 페이지 + 「지금 문 열었나요?」 제보 버튼 | https://owhoo2.com/store/1/ |

- DNS(호스팅케이알): A `@` 185.199.108.153 / .109.153 / .110.153 / .111.153, CNAME `www` → dinegroupcorp-star.github.io

## 영업 확인·제보 레이어 (2026-12-08)

- `supabase/migrations/2026-12-08-store-status.sql` — `store_reports`(사용자 제보) · `store_owner_checks`(점주 보증) 테이블 + RPC `report_store_status` / `store_status` / `owner_set_status`. 두 표는 RLS 켜고 정책 없음 → RPC로만 접근.
- 앱: 매장 상세 모달과 `/store/{id}/` 에 「지금 열려 있어요 / 문 닫혀 있어요」 + 최종 확인일 배지. 사장님 센터에 「오늘 영업 상태」(정상영업·오늘 휴무·브레이크 없이).
- 정적 페이지·API 재생성: `python3 scripts/build_agent_api.py` (매장·상권 착지 페이지·sitemap·JSON-LD 전부 갱신).

## 구조 (v2)

```
index.html          앱 셸
admin.html          대표 전용 어드민(로그인 · 매장 관리 · 쿠폰 현황 · Supabase 설정)
assets/styles.css   스타일
src/config.js       런타임 설정 (키 미설정 시 데모 모드)
src/data.js         매장 124곳 데이터
src/hours.js        영업시간 파싱 · 상태 계산
src/map.js          지도 엔진 어댑터(카카오 지도 SDK 기본 · 실패 시 Leaflet+OSM 폴백)
src/backend.js      백엔드 어댑터(Supabase ↔ 데모 localStorage)
src/app.js          화면 · 상태 · 쿠폰/PIN 플로우 · 사장님 입점
src/owner.js        사장님 센터(점주 로그인 · 사업자등록증 AI 가입 · 혜택 설정 · 쿠폰 처리)
src/i18n.js         ko/en/ja/zh 다국어 사전·언어 감지
llms.txt            AI 에이전트용 안내(한 줄 명령 · 딥링크 · 가입 서류 · 혜택 코드)
sw.js, manifest.json  PWA
```

- 정적 파일만으로 동작하며 빌드 단계가 없습니다. ES 모듈이라 `file://` 로는 열리지 않습니다.
- `senior/` 폴더는 이음선배 프로토타입으로, 오후 2시와 별개로 유지됩니다.
- 2026-11-28: 루트의 v1 프로토타입(100곳)을 v2(98곳)로 교체했습니다. v1은 이 브랜치 커밋 이력에서 되돌릴 수 있습니다.
- 2026-11-28 v2.3: 지도 엔진을 카카오 지도(Kakao Maps JS SDK, 앱 ID 1670107)로 전환했습니다. SDK·도메인 문제 시 Leaflet+OSM으로 자동 폴백합니다.
- 2026-12-02 v2.7: 900px 이상에서 **왼쪽 404px 컬럼(로고·검색·시각 토글·권역·빠른 필터·목록) + 오른쪽 넓은 지도** 2단 레이아웃. 상세·필터·패스는 지도 가운데 모달 카드로 뜹니다. 모바일(≤899px) UI는 그대로입니다. 카톡 공유용 `og-image.jpg`(1200×630)도 함께 추가했습니다.
- 2026-12-03 v1.0(admin): `admin.html` 추가. 크림/오렌지 디자인 시스템의 B2B 대시보드로, ①SHA-256 해시 로그인(sessionStorage 유지·로그아웃) ②매장 관리(권역 필터·검색·제휴 토글·JSON 내보내기) ③낮술패스 쿠폰 이력(데모 localStorage) ④Supabase URL/anon key 설정·연결 테스트. 로그인은 `Auth` 어댑터 한 곳만 Supabase Auth로 교체하면 됩니다.
- 2026-12-08 v3.0: 4차 역세권 확장 — 종각·시청·명동, 용산·삼각지, 합정, 잠실·송파, 구로디지털단지·가산디지털단지 27곳 추가(매장 315곳·26개 상권). 신규 27곳과 3차 27곳에 Google 플레이스 대표 사진(480/1200) 추가, 사진 보유 매장 78곳.
- 2026-12-03 v2.9: **사장님 센터** 추가 — 점주 로그인(사업자번호·데모 PIN 1234), **사업자등록증 1장 AI 가입 도우미**(샘플 체험·자동 입력), 원클릭 고객 혜택 설정(생맥주·타파스·낮 10% 할인·직접 입력, 적용 시간, 매장 PIN)과 지도·목록 카드 즉시 반영, 쿠폰 PIN 사용 처리, 비어스택스 연계. AI 매니저 한 줄 명령(`오후 2시 가입해줘`), 딥링크(`#owner-signup`, `#owner-benefit?benefit=beer`)와 `llms.txt`를 추가했습니다. 데모 데이터는 localStorage에만 저장됩니다.
