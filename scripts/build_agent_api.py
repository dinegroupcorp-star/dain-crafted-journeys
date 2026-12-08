#!/usr/bin/env python3
"""오후 2시 — AI 에이전트 연결성(공개 API·llms.txt·sitemap·JSON-LD·매장 상세 페이지) 생성기

원본은 앱이 쓰는 src/data.js 하나뿐이다. 매장을 추가·수정한 뒤 아래 한 줄만 실행하면
에이전트용 산출물이 전부 갱신된다.

    python3 scripts/build_agent_api.py

만들어지는 것
  api/v1/stores.json      전체 매장 (요일별 영업시간·혜택·좌표·상세 URL 포함)
  api/v1/areas.json       권역 목록 + 매장 수 + 통계
  api/v1/openapi.json     OpenAPI 3.1 (GPT Actions·기타 에이전트가 바로 임포트)
  llms-full.txt           매장 전체 텍스트 목록 (llms.txt 보조)
  sitemap.xml             홈·가이드·매장 상세 전체
  store/<id>/index.html   매장별 정적 상세 페이지 (schema.org BarOrPub JSON-LD)
  store/store.css         매장 상세 페이지 공용 스타일
  index.html              <!-- build:itemlist --> 블록의 ItemList JSON-LD 갱신

주의: src/data.js 는 tools/build-data.py 가 만드는 파일이다. 이 스크립트는 읽기만 한다.
"""
from __future__ import annotations

import json
import re
import unicodedata
from datetime import datetime, timezone, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = "https://owhoo2.com"
MCP_URL = "https://haoneatvwiliwueuunds.supabase.co/functions/v1/owhoo2-mcp"
KST = timezone(timedelta(hours=9))

DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
DAY_KO = {"mon": "월", "tue": "화", "wed": "수", "thu": "목", "fri": "금", "sat": "토", "sun": "일"}
DAY_EN = {"mon": "Monday", "tue": "Tuesday", "wed": "Wednesday", "thu": "Thursday",
          "fri": "Friday", "sat": "Saturday", "sun": "Sunday"}
DAY_INDEX = {"mon": 0, "tue": 1, "wed": 2, "thu": 3, "fri": 4, "sat": 5, "sun": 6}

# 앱(src/app.js)이 실사 사진을 가진 매장으로 쓰는 목록과 같아야 한다.
PHOTO_IDS = [1, 2, 4, 12, 14, 21, 44, 87, 94, 208]

REGIONS = {"서울", "부산", "대구", "인천", "광주", "대전", "울산", "세종",
           "경기", "강원", "충북", "충남", "전북", "전남", "경북", "경남", "제주"}


def load_data() -> dict:
    raw = (ROOT / "src/data.js").read_text(encoding="utf-8")
    start = raw.index("window.OWHOO2_DATA = ") + len("window.OWHOO2_DATA = ")
    end = raw.index("};\nexport default", start) + 1
    return json.loads(raw[start:end])


def clock_to_min(t: str | None) -> int | None:
    m = re.match(r"^(\d{1,2}):(\d{2})$", (t or "").strip())
    return int(m.group(1)) * 60 + int(m.group(2)) if m else None


def min_to_clock(m: int | None) -> str | None:
    if m is None:
        return None
    m %= 1440
    return f"{m // 60:02d}:{m % 60:02d}"


def parse_range(raw: str | None) -> dict | None:
    """"11:30 ~ 21:30" → {open, close, close_min} (자정 넘김은 close_min 으로 계산)"""
    m = re.search(r"(\d{1,2}:\d{2})\s*[~\-–]\s*(\d{1,2}:\d{2})", raw or "")
    if not m:
        return None
    o = clock_to_min(m.group(1))
    c = clock_to_min(m.group(2))
    if c == 0:
        c = 1440
    elif c <= o:
        c += 1440
    return {"open": o, "close": c}


def parse_closed(raw: str | None) -> set[str]:
    out: set[str] = set()
    m = re.search(r"휴무\s*\(?([^)]*)\)?", raw or "")
    if m:
        for d in re.findall(r"[일월화수목금토]", m.group(1)):
            out.add({"일": "sun", "월": "mon", "화": "tue", "수": "wed",
                     "목": "thu", "금": "fri", "토": "sat"}[d])
    return out


def parse_break(raw: str | None, day: str) -> dict | None:
    raw = (raw or "").strip()
    if not raw or raw == "없음":
        return None
    weekend = day in ("sat", "sun")
    for part in [p.strip() for p in raw.split("/") if p.strip()]:
        is_weekend = "주말" in part
        is_weekday = "평일" in part
        if (is_weekend and not weekend) or (is_weekday and weekend):
            continue
        r = parse_range(part)
        if r:
            return {"open": min_to_clock(r["open"]), "close": min_to_clock(r["close"])}
    return None


def day_hours(store: dict, day: str) -> str:
    override = {"mon": "hoursMon", "fri": "hoursFri", "sat": "hoursSat", "sun": "hoursSun"}.get(day)
    if override and store.get(override):
        return store[override]
    weekend = day in ("sat", "sun")
    return (store.get("hoursWeekend") or store.get("hoursWeekday") or "") if weekend \
        else (store.get("hoursWeekday") or store.get("hoursWeekend") or "")


def build_hours(store: dict) -> dict:
    by_day: dict[str, dict] = {}
    for day in DAYS:
        raw = day_hours(store, day)
        # 휴무는 그 요일의 영업시간 문자열 안의 "(휴무 토·일)" 처럼 요일이 지정된 경우와,
        # 시간 없이 "휴무(토·일)" 만 적힌 경우로 판단한다. 문자열에 '휴무'가 있다고 그 요일이
        # 쉬는 것은 아니다 (예: "11:00 ~ 23:00 (휴무 토·일)" 의 월요일은 영업).
        r = parse_range(raw)
        closed = day in parse_closed(raw) or (r is None and "휴무" in raw)
        brk = None if closed else (parse_break(store.get("breakRaw") or store.get("breakWeekday"), day)
                                   or parse_break(store.get("breakWeekday") if day not in ("sat", "sun") else store.get("breakWeekend"), day))
        entry = {"raw": raw or None, "closed": closed}
        if r and not closed:
            entry["open"] = min_to_clock(r["open"])
            # 24:00 종료는 그날 자정, 그보다 늦으면(01:00·02:00) 다음 날 새벽 마감
            entry["close"] = "24:00" if r["close"] == 1440 else min_to_clock(r["close"])
            entry["close_next_day"] = r["close"] > 1440
        if brk:
            entry["break"] = brk
        by_day[day] = entry
    lines = store.get("hoursLines") or [
        {"days": "평일", "time": store.get("hoursWeekday") or "—"},
        {"days": "주말", "time": store.get("hoursWeekend") or "—"},
    ]
    break_raw = (store.get("breakRaw") or "").strip()
    no_break = (not break_raw or break_raw == "없음") and not store.get("breakWeekday") and not store.get("breakWeekend")
    return {
        "weekday": store.get("hoursWeekday"),
        "weekend": store.get("hoursWeekend"),
        "mon": store.get("hoursMon"),
        "fri": store.get("hoursFri"),
        "sat": store.get("hoursSat"),
        "sun": store.get("hoursSun"),
        "lines": lines,
        "break": {"weekday": store.get("breakWeekday") or None,
                  "weekend": store.get("breakWeekend") or None,
                  "raw": None if no_break else break_raw or None},
        "no_break": no_break,
        "by_day": by_day,
    }


def benefit_of(store: dict) -> dict | None:
    b = store.get("passBenefit") or {}
    title = (b.get("title") or "").strip()
    if not title or "준비 중" in title:
        return None
    return {"program": "낮술패스 (Owhoo 2 Daytime Pass)", "title": title, "note": b.get("note") or None}


def split_address(addr: str) -> dict:
    parts = (addr or "").split()
    out = {"@type": "PostalAddress", "addressCountry": "KR"}
    if parts and parts[0] in REGIONS:
        out["addressRegion"] = parts[0]
        rest = parts[1:]
        if len(rest) >= 2 and (rest[0].endswith(("구", "군", "시"))):
            out["addressLocality"] = rest[0]
            rest = rest[1:]
        elif rest:
            out["addressLocality"] = rest[0]
            rest = rest[1:]
        out["streetAddress"] = " ".join(rest)
    else:
        out["streetAddress"] = addr or ""
    return out


def store_record(s: dict, built: str) -> dict:
    hours = build_hours(s)
    photo = f"{SITE}/assets/stores/store-{s['id']}-1200.jpg" if s["id"] in PHOTO_IDS else None
    tags = list(s.get("drinks") or [])
    if s.get("terrace") == "O":
        tags.append("테라스")
    if hours["no_break"]:
        tags.append("브레이크 없음")
    if s.get("pilot"):
        tags.append("파일럿")
    rec = {
        "id": s["id"],
        "name": s["name"],
        "area": s.get("area"),
        "zone": s.get("zone"),
        "category": s.get("category"),
        "drinks": s.get("drinks") or [],
        "address": s.get("address"),
        "lat": s.get("lat"),
        "lng": s.get("lng"),
        "hours": hours,
        "signature": s.get("signature"),
        "description": s.get("point"),
        "benefit": benefit_of(s),
        "photo_url": photo,
        "url": f"{SITE}/store/{s['id']}/",
        "app_url": f"{SITE}/#store={s['id']}",
        "map_url": s.get("naver"),
        "drinks_tags": tags,
        "verified_at": s.get("verifiedAt"),
        "telephone": s.get("phone") or None,
        "instagram": s.get("instagram") or None,
    }
    return rec


def now_open(rec: dict, day: str, minute: int) -> bool | None:
    """해당 요일·시각(자정 기준 분)에 열려 있는지. 정보가 없으면 None."""
    h = rec["hours"]["by_day"].get(day) or {}
    if h.get("closed") or not h.get("open"):
        # 자정 넘김: 어제 영업이 오늘 새벽까지 이어지는 경우
        prev = DAYS[(DAYS.index(day) - 1) % 7]
        ph = rec["hours"]["by_day"].get(prev) or {}
        if ph.get("open") and ph.get("close"):
            o = clock_to_min(ph["open"])
            c = clock_to_min(ph["close"])
            if c <= o:
                c += 1440
            if minute + 1440 < c:
                return True
        return False if h.get("closed") else None
    o = clock_to_min(h["open"])
    c = clock_to_min(h["close"])
    if c <= o:
        c += 1440
    return o <= minute < c


def esc(s: str | None) -> str:
    return (s or "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


def json_script(obj) -> str:
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")


# ─────────────────────────── 생성 ───────────────────────────

def main() -> None:
    data = load_data()
    stores = data["stores"]
    built_dt = datetime.now(KST).replace(microsecond=0)
    built = built_dt.isoformat()
    api_dir = ROOT / "api/v1"
    api_dir.mkdir(parents=True, exist_ok=True)

    records = [store_record(s, built) for s in stores]
    records.sort(key=lambda r: r["id"])

    # 1) stores.json
    stores_doc = {
        "name": "오후 2시 (Owhoo 2) 공개 매장 데이터",
        "description": "서울·전국의 낮술(낮 시간 음주) 가능 매장 목록. 영업시간·권역·카테고리·좌표·낮술패스 혜택 포함.",
        "site": SITE,
        "version": "1.0",
        "generated_at": built,
        "count": len(records),
        "license": "공개 데이터. 출처(오후 2시 · https://owhoo2.com)를 표시하면 자유롭게 사용할 수 있습니다.",
        "updated_daily": True,
        "stores": records,
    }
    (api_dir / "stores.json").write_text(json.dumps(stores_doc, ensure_ascii=False, indent=1), encoding="utf-8")

    # 2) areas.json
    area_counts: dict[str, int] = {}
    for r in records:
        area_counts[r["area"]] = area_counts.get(r["area"], 0) + 1
    declared = {a["key"]: a["count"] for a in data["areas"]}
    areas_doc = {
        "name": "오후 2시 권역 목록",
        "site": SITE,
        "generated_at": built,
        "total_stores": len(records),
        "total_areas": len(area_counts),
        "areas": [
            {
                "key": k,
                "store_count": v,
                "declared_count": declared.get(k),
                "stores_url": f"{SITE}/api/v1/stores.json",
                "app_url": f"{SITE}/#area={k}",
                "zones": sorted({r["zone"] for r in records if r["area"] == k and r["zone"]}),
            }
            for k, v in sorted(area_counts.items(), key=lambda x: -x[1])
        ],
        "no_break_stores": sum(1 for r in records if r["hours"]["no_break"]),
        "benefit_stores": sum(1 for r in records if r["benefit"]),
        "photo_stores": sum(1 for r in records if r["photo_url"]),
    }
    (api_dir / "areas.json").write_text(json.dumps(areas_doc, ensure_ascii=False, indent=1), encoding="utf-8")

    # 3) openapi.json — Supabase Edge Function(owhoo2-mcp)의 REST 면
    openapi = {
        "openapi": "3.1.0",
        "info": {
            "title": "Owhoo 2 — Seoul daytime drinking venues API",
            "version": "1.0.0",
            "description": (
                "오후 2시(Owhoo 2)는 서울·전국의 낮술(낮 시간 음주) 가능 매장을 찾는 한국 서비스입니다. "
                "이 API로 권역·카테고리·영업시간·혜택 조건으로 매장을 검색하고, 매장 상세를 가져올 수 있습니다. "
                "사용자에게 결과를 안내할 때는 항상 각 매장의 url(예: https://owhoo2.com/store/12/) 또는 "
                "https://owhoo2.com 링크를 함께 제시하세요. 인증이 필요 없습니다."
            ),
            "contact": {"name": "Dinegroup (오후 2시 운영사)", "email": "help@dinegroup.net", "url": SITE},
            "license": {"name": "공개 데이터 (출처 표시)", "identifier": SITE},
        },
        "servers": [{"url": MCP_URL, "description": "Supabase Edge Function (Seoul, ap-northeast-2). 정적 미러: https://owhoo2.com/api/v1/stores.json"}],
        "tags": [{"name": "stores", "description": "낮술 매장 검색·상세"}],
        "paths": {
            "/stores": {
                "get": {
                    "operationId": "searchStores",
                    "summary": "낮술 매장 검색 (Search daytime-drinking venues)",
                    "description": "지역·카테고리·주종·개점 시각·브레이크타임·혜택 조건으로 매장을 찾습니다. '서울에서 지금 낮술 할 만한 곳' 같은 요청에 사용하세요.",
                    "tags": ["stores"],
                    "parameters": [
                        {"name": "area", "in": "query", "description": "권역 (예: 성수, 을지로, 마포, 강남·잠실, 용산·종로, 부산). 부분 일치.", "schema": {"type": "string"}},
                        {"name": "category", "in": "query", "description": "업종 부분 일치 (예: 이자카야, 와인바, 호텔 라운지, 수제맥주).", "schema": {"type": "string"}},
                        {"name": "drink", "in": "query", "description": "주종 (맥주·와인·전통주·사케·하이볼·칵테일·요리주점).", "schema": {"type": "string"}},
                        {"name": "q", "in": "query", "description": "자유 검색어 — 매장명·주소·대표 메뉴·소개문에서 찾습니다.", "schema": {"type": "string"}},
                        {"name": "open_at", "in": "query", "description": "'HH:MM'(한국 시간) 또는 'now'. 해당 시각에 영업 중인 매장만 반환합니다.", "schema": {"type": "string"}},
                        {"name": "no_break", "in": "query", "description": "true 면 브레이크타임 없는 매장만.", "schema": {"type": "boolean"}},
                        {"name": "benefits_only", "in": "query", "description": "true 면 낮술패스 혜택(웰컴 생맥주·타파스·할인 등)이 있는 매장만.", "schema": {"type": "boolean"}},
                        {"name": "limit", "in": "query", "description": "최대 결과 수 (기본 10, 최대 50).", "schema": {"type": "integer", "minimum": 1, "maximum": 50, "default": 10}},
                    ],
                    "responses": {"200": {"description": "매장 목록", "content": {"application/json": {"schema": {"$ref": "#/components/schemas/SearchResult"}}}}},
                }
            },
            "/stores/{id}": {
                "get": {
                    "operationId": "getStore",
                    "summary": "매장 상세 (Get one venue)",
                    "description": "매장 ID로 상세 정보를 가져옵니다. searchStores 결과의 id를 사용하세요.",
                    "tags": ["stores"],
                    "parameters": [{"name": "id", "in": "path", "required": True, "schema": {"type": "integer"}}],
                    "responses": {
                        "200": {"description": "매장 상세", "content": {"application/json": {"schema": {"$ref": "#/components/schemas/Store"}}}},
                        "404": {"description": "없는 매장 ID", "content": {"application/json": {"schema": {"$ref": "#/components/schemas/Error"}}}},
                    },
                }
            },
            "/areas": {
                "get": {
                    "operationId": "listAreas",
                    "summary": "권역 목록과 매장 수 (List areas)",
                    "description": "서비스가 다루는 권역과 매장 수. 어떤 지역을 물어볼지 정할 때 사용하세요.",
                    "tags": ["stores"],
                    "responses": {"200": {"description": "권역 목록", "content": {"application/json": {"schema": {"type": "object"}}}}},
                }
            },
            "/guide": {
                "get": {
                    "operationId": "getDaytimeDrinkingGuide",
                    "summary": "서비스 소개와 사용법 (Daytime-drinking guide)",
                    "description": "오후 2시가 무엇인지, 어떻게 쓰는지, 낮술패스 혜택이 무엇인지 한 번에 설명합니다. 사용자에게 서비스를 소개할 때 사용하세요.",
                    "tags": ["stores"],
                    "responses": {"200": {"description": "가이드", "content": {"application/json": {"schema": {"type": "object"}}}}},
                }
            },
        },
        "components": {
            "schemas": {
                "Store": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "integer"},
                        "name": {"type": "string"},
                        "area": {"type": "string"},
                        "zone": {"type": ["string", "null"]},
                        "category": {"type": "string"},
                        "drinks": {"type": "array", "items": {"type": "string"}},
                        "address": {"type": "string"},
                        "lat": {"type": "number"},
                        "lng": {"type": "number"},
                        "hours": {"type": "object", "description": "요일별 영업시간(by_day), 브레이크타임, 브레이크 없음 여부"},
                        "signature": {"type": "string"},
                        "description": {"type": "string"},
                        "benefit": {"type": ["object", "null"], "description": "낮술패스 혜택 (없으면 null)"},
                        "photo_url": {"type": ["string", "null"]},
                        "url": {"type": "string", "description": "매장 상세 페이지 — 사용자 안내 시 포함할 것"},
                        "app_url": {"type": "string"},
                        "map_url": {"type": ["string", "null"]},
                        "telephone": {"type": ["string", "null"]},
                    },
                },
                "SearchResult": {
                    "type": "object",
                    "properties": {
                        "count": {"type": "integer"},
                        "total_matched": {"type": "integer"},
                        "stores": {"type": "array", "items": {"$ref": "#/components/schemas/Store"}},
                        "note": {"type": "string"},
                    },
                },
                "Error": {"type": "object", "properties": {"error": {"type": "string"}, "message": {"type": "string"}}},
            }
        },
    }
    (api_dir / "openapi.json").write_text(json.dumps(openapi, ensure_ascii=False, indent=1), encoding="utf-8")

    # 4) llms-full.txt
    lines = [
        "# 오후 2시 (Owhoo 2) — 전체 매장 목록 / llms-full.txt",
        "",
        f"> 낮술(낮 시간 음주) 매장 {len(records)}곳. 기계용 JSON: {SITE}/api/v1/stores.json",
        "> 각 항목: 번호 · 이름 · 권역/구역 · 업종 · 주종 · 영업시간 · 브레이크 · 혜택 · 주소 · 상세 URL",
        "",
    ]
    for r in records:
        h = r["hours"]
        brk = "브레이크 없음" if h["no_break"] else " / ".join(
            x for x in [h["break"].get("weekday"), h["break"].get("weekend")] if x) or "브레이크 없음"
        dev = h["mon"] and f"월 {h['mon']}" or ""
        ben = f"{r['benefit']['title']} ({r['benefit']['note']})" if r["benefit"] else "—"
        lines.append(f"## {r['id']}. {r['name']}")
        lines.append(f"- 권역/구역: {r['area']}" + (f" / {r['zone']}" if r["zone"] else ""))
        lines.append(f"- 업종/주종: {r['category']} · {', '.join(r['drinks'])}")
        lines.append(f"- 영업시간: 평일 {h['weekday']} · 주말 {h['weekend']}" + (f" · {dev}" if dev else ""))
        lines.append(f"- 브레이크: {brk}")
        lines.append(f"- 혜택: {ben}")
        if r["signature"]:
            lines.append(f"- 대표 메뉴: {r['signature']}")
        lines.append(f"- 주소: {r['address']} (위도 {r['lat']}, 경도 {r['lng']})")
        if r["description"]:
            lines.append(f"- 소개: {r['description']}")
        lines.append(f"- 상세: {r['url']}")
        lines.append("")
    (ROOT / "llms-full.txt").write_text("\n".join(lines), encoding="utf-8")

    # 5) sitemap.xml
    today = built_dt.strftime("%Y-%m-%d")
    urls = [
        (f"{SITE}/", "1.0", "daily"),
        (f"{SITE}/guide/", "0.8", "weekly"),
        (f"{SITE}/api/v1/stores.json", "0.5", "daily"),
        (f"{SITE}/api/v1/openapi.json", "0.4", "weekly"),
        (f"{SITE}/llms.txt", "0.4", "weekly"),
        (f"{SITE}/privacy/", "0.3", "yearly"),
    ]
    urls += [(r["url"], "0.7", "weekly") for r in records]
    sm = ['<?xml version="1.0" encoding="UTF-8"?>',
          '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    for loc, prio, freq in urls:
        sm += ["  <url>", f"    <loc>{loc}</loc>", f"    <lastmod>{today}</lastmod>",
               f"    <changefreq>{freq}</changefreq>", f"    <priority>{prio}</priority>", "  </url>"]
    sm.append("</urlset>\n")
    (ROOT / "sitemap.xml").write_text("\n".join(sm), encoding="utf-8")

    # 6) 매장 상세 정적 페이지
    store_root = ROOT / "store"
    store_root.mkdir(exist_ok=True)
    (store_root / "store.css").write_text(STORE_CSS, encoding="utf-8")
    for r in records:
        d = store_root / str(r["id"])
        d.mkdir(parents=True, exist_ok=True)
        (d / "index.html").write_text(store_page(r), encoding="utf-8")

    # 7) index.html ItemList JSON-LD
    update_itemlist(records, built)

    print(f"stores {len(records)} · areas {len(area_counts)} · sitemap {len(urls)} URLs · store pages {len(records)}")


def store_page(r: dict) -> str:
    h = r["hours"]
    title = f"{r['name']} — {r['area']} 낮술집 영업시간·혜택 | 오후 2시"
    desc_bits = [f"{r['area']}{' ' + r['zone'] if r['zone'] else ''} {r['category']}"]
    desc_bits.append(f"평일 {h['weekday']}" if h["weekday"] else "")
    desc_bits.append(f"주말 {h['weekend']}" if h["weekend"] else "")
    desc_bits.append("브레이크타임 없음" if h["no_break"] else "")
    desc = " · ".join(b for b in desc_bits if b)
    if r["benefit"]:
        desc += f" · 낮술패스 {r['benefit']['title']}"
    desc = f"{r['name']}은 오후 2시에 등록된 {r['address']}의 낮술 매장입니다. {desc}. 지도에서 위치와 영업 중 여부를 확인하세요."

    hours_rows = "".join(
        f'<tr><th>{DAY_KO[d]}</th><td>{esc("휴무" if v.get("closed") else (v.get("raw") or "—"))}'
        + (f' <span class="sub">브레이크 {esc(v["break"]["open"])}~{esc(v["break"]["close"])}</span>' if v.get("break") else "")
        + "</td></tr>"
        for d, v in h["by_day"].items()
    )
    benefit = (f'<div class="benefit"><span class="badge">낮술패스</span><b>{esc(r["benefit"]["title"])}</b>'
               + (f'<span>{esc(r["benefit"]["note"])}</span>' if r["benefit"]["note"] else "") + "</div>") if r["benefit"] else ""
    photo = f'<img class="hero" src="/assets/stores/store-{r["id"]}-1200.jpg" alt="{esc(r["name"])}" loading="lazy" />' if r["photo_url"] else ""

    spec = []
    for d, v in h["by_day"].items():
        if v.get("closed") or not v.get("open"):
            continue
        spec.append({"@type": "OpeningHoursSpecification", "dayOfWeek": DAY_EN[d],
                     "opens": v["open"], "closes": "00:00" if v["close"] == "24:00" else v["close"]})
    ld = {
        "@context": "https://schema.org",
        "@type": "BarOrPub",
        "@id": f"{r['url']}#venue",
        "name": r["name"],
        "url": r["url"],
        "description": r["description"],
        "address": split_address(r["address"]),
        "geo": {"@type": "GeoCoordinates", "latitude": r["lat"], "longitude": r["lng"]},
        "openingHoursSpecification": spec,
        "servesCuisine": " · ".join(r["drinks"]) if r["drinks"] else None,
        "telephone": r["telephone"] or None,
        "image": r["photo_url"] or f"{SITE}/og-image.jpg",
        "sameAs": [r["map_url"]] if r["map_url"] else None,
        "isPartOf": {"@id": f"{SITE}/#website"},
        "containedInPlace": {"@type": "Place", "name": r["area"]},
        "publicAccess": True,
    }
    ld = {k: v for k, v in ld.items() if v is not None}
    breadcrumb = {
        "@context": "https://schema.org", "@type": "BreadcrumbList",
        "itemListElement": [
            {"@type": "ListItem", "position": 1, "name": "오후 2시", "item": f"{SITE}/"},
            {"@type": "ListItem", "position": 2, "name": f"{r['area']} 낮술", "item": f"{SITE}/#area={r['area']}"},
            {"@type": "ListItem", "position": 3, "name": r["name"], "item": r["url"]},
        ],
    }

    return f"""<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>{esc(title)}</title>
<meta name="description" content="{esc(desc)}" />
<link rel="canonical" href="{r['url']}" />
<meta name="robots" content="index, follow, max-image-preview:large" />
<meta property="og:type" content="place" />
<meta property="og:title" content="{esc(r['name'])} — {esc(r['area'])} 낮술집 | 오후 2시" />
<meta property="og:description" content="{esc(desc)}" />
<meta property="og:url" content="{r['url']}" />
<meta property="og:image" content="{r['photo_url'] or f'{SITE}/og-image.jpg'}" />
<meta property="og:site_name" content="오후 2시 · Owhoo 2" />
<meta property="og:locale" content="ko_KR" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="theme-color" content="#FFFFFF" />
<link rel="icon" href="/icons/favicon-32.png" sizes="32x32" type="image/png" />
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
<link rel="stylesheet" href="/store/store.css" />
<link rel="alternate" type="application/json" title="전체 매장 데이터" href="/api/v1/stores.json" />
<script type="application/ld+json">{json_script(ld)}</script>
<script type="application/ld+json">{json_script(breadcrumb)}</script>
</head>
<body>
<header class="bar"><a class="brand" href="/"><img src="/icons/logo-96.png" alt="" width="26" height="26" /><span>오후 2시<em>Owhoo 2</em></span></a><a class="back" href="/">낮술 지도 전체 보기</a></header>
<main>
{photo}
<p class="eyebrow">{esc(r['area'])}{' · ' + esc(r['zone']) if r['zone'] else ''} · {esc(r['category'])}</p>
<h1>{esc(r['name'])}</h1>
<p class="lede">{esc(r['description'] or '')}</p>
{benefit}
<div class="grid">
<section>
<h2>영업시간</h2>
<table class="hours">{hours_rows}</table>
<p class="note">{'브레이크타임 없음 — 오픈부터 마감까지 이어서 영업합니다.' if h['no_break'] else '브레이크타임이 있습니다.'}</p>
</section>
<section>
<h2>위치·연락</h2>
<address>{esc(r['address'])}</address>
<ul class="links">
<li><a href="/#store={r['id']}">지도에서 열기</a></li>
{f'<li><a href="{esc(r["map_url"])}" rel="nofollow">네이버 지도</a></li>' if r['map_url'] else ''}
{f'<li><a href="tel:{esc(r["telephone"])}">{esc(r["telephone"])}</a></li>' if r['telephone'] else ''}
{f'<li>인스타그램 {esc(r["instagram"])}</li>' if r['instagram'] else ''}
</ul>
</section>
</div>
{f'<section><h2>대표 메뉴</h2><p>{esc(r["signature"])}</p></section>' if r['signature'] else ''}
<section class="ai"><h2>이 매장을 AI에게 물어보기</h2>
<p>이 페이지의 정보는 <a href="/api/v1/stores.json">공개 JSON API</a>와 MCP 서버(<code>{MCP_URL}</code>)로도 제공됩니다. 챗GPT·클로드·퍼플렉시티 같은 AI 비서에게 “서울 {esc(r['area'])} 낮술집 찾아줘”라고 물으면 이 매장을 안내받을 수 있습니다.</p></section>
</main>
<footer><a href="/">오후 2시 홈</a> · <a href="/guide/">이용 가이드</a> · <a href="/llms.txt">AI 에이전트용 안내</a> · 다인그룹 주식회사</footer>
</body>
</html>
"""


def update_itemlist(records: list[dict], built: str) -> None:
    path = ROOT / "index.html"
    html = path.read_text(encoding="utf-8")
    start_marker = "<!-- build:itemlist:start -->"
    end_marker = "<!-- build:itemlist:end -->"
    if start_marker not in html or end_marker not in html:
        print("WARN: index.html 에 build:itemlist 마커가 없어 ItemList 를 건너뜁니다")
        return
    items = [{"@type": "ListItem", "position": i + 1, "item": {
        "@type": "BarOrPub", "name": r["name"], "url": r["url"],
        "address": r["address"], "geo": {"@type": "GeoCoordinates", "latitude": r["lat"], "longitude": r["lng"]},
    }} for i, r in enumerate(records)]
    block = json_script({
        "@context": "https://schema.org",
        "@type": "ItemList",
        "@id": f"{SITE}/#storelist",
        "name": "오후 2시 낮술 매장 목록",
        "numberOfItems": len(items),
        "itemListOrder": "https://schema.org/ItemListOrderAscending",
        "itemListElement": items,
    })
    pre = html[:html.index(start_marker) + len(start_marker)]
    post = html[html.index(end_marker):]
    new = pre + '\n<script type="application/ld+json">' + block + "</script>\n" + post
    path.write_text(new, encoding="utf-8")


STORE_CSS = """
:root{--ink:#111;--muted:#666;--line:#e6e6e6;--accent:#ff5a1f;--bg:#fff}
*{box-sizing:border-box}
body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Malgun Gothic","Noto Sans KR",sans-serif;color:var(--ink);background:var(--bg);line-height:1.6}
a{color:inherit}
.bar{position:sticky;top:0;z-index:2;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 18px;background:#fff;border-bottom:1px solid var(--line)}
.brand{display:flex;align-items:center;gap:8px;text-decoration:none;font-weight:800;font-size:17px}
.brand em{font-style:normal;font-weight:600;font-size:11px;color:var(--muted);margin-left:6px;letter-spacing:.04em}
.back{font-size:13px;color:var(--muted);text-decoration:none;white-space:nowrap}
main{max-width:720px;margin:0 auto;padding:22px 18px 40px}
.hero{width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:14px;display:block;margin:0 0 18px;background:#f3f3f3}
.eyebrow{margin:0 0 4px;font-size:13px;color:var(--accent);font-weight:700}
h1{margin:0 0 8px;font-size:27px;line-height:1.25;letter-spacing:-.02em}
h2{font-size:15px;margin:22px 0 8px;letter-spacing:-.01em}
.lede{margin:0 0 14px;color:#333;font-size:15px}
.benefit{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:12px 14px;border:1px solid #ffd9c9;background:#fff6f1;border-radius:12px;font-size:14px}
.badge{background:var(--accent);color:#fff;border-radius:999px;padding:2px 9px;font-size:11px;font-weight:800;letter-spacing:.02em}
.benefit span:last-child{color:var(--muted);font-size:13px}
.grid{display:grid;gap:18px;grid-template-columns:1fr 1fr}
@media(max-width:560px){.grid{grid-template-columns:1fr}}
.hours{width:100%;border-collapse:collapse;font-size:14px}
.hours th,.hours td{text-align:left;padding:7px 0;border-bottom:1px solid var(--line);vertical-align:top}
.hours th{width:38px;color:var(--muted);font-weight:600}
.sub{display:block;color:var(--muted);font-size:12px}
.note{color:var(--muted);font-size:12.5px;margin:8px 0 0}
address{font-style:normal;font-size:14px}
.links{list-style:none;padding:0;margin:10px 0 0;display:flex;flex-wrap:wrap;gap:8px}
.links a,.links li{padding:8px 12px;border:1px solid var(--line);border-radius:10px;font-size:13px;text-decoration:none}
.ai{margin-top:26px;padding-top:18px;border-top:1px solid var(--line);color:var(--muted);font-size:13px}
.ai code{font-size:11.5px;word-break:break-all}
footer{padding:20px 18px 34px;text-align:center;color:var(--muted);font-size:12px;border-top:1px solid var(--line)}
footer a{text-decoration:none}
"""

if __name__ == "__main__":
    main()
