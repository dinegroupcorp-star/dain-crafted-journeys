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
PHOTO_IDS = [1, 2, 4, 12, 14, 21, 44, 87, 94, 208, 209, 220, 228, 231, 237, 238, 243, 245, 249, 250, 254, 256, 259, 264, 265, 266, 267, 268, 269, 270, 271, 272, 273, 274, 275, 276, 277, 278, 279, 280, 281, 282, 283, 284, 285, 286, 287, 288, 289, 290, 291, 292, 293, 294, 295, 296, 297, 298, 299, 300, 301, 302, 303, 304, 305, 306, 307, 308, 309, 310, 311, 312, 313, 314, 315, 316, 317, 318]

REGIONS = {"서울", "부산", "대구", "인천", "광주", "대전", "울산", "세종",
           "경기", "강원", "충북", "충남", "전북", "전남", "경북", "경남", "제주"}

# ── 상권 착지 페이지 (/area/...) ──────────────────────────────────────
# 상권별 슬러그·성격·2~3줄 소개. 매장 수·브레이크 없음·테라스 수치는 데이터에서 계산해 붙인다.
AREA_META: dict[str, dict] = {
    "성수": {"slug": "seongsu", "mood": "성수 브루어리 · 건대입구 갈빗살 · 왕십리 골뱅이",
             "lede": "성수는 연무장길·성덕정길 골목마다 수제맥주 브루어리와 와인바가 붙어 있고, 한 정거장 거리인 "
                     "건대입구는 갈빗살·숙성고기, 왕십리는 닭한마리와 골뱅이 골목이 이어집니다. "
                     "세 곳 모두 정오 전후로 문을 여는 집이 있어 점심을 늦게 먹고 그대로 한 잔 이어가기 좋습니다."}, 
    "을지로": {"slug": "euljiro", "mood": "노포 · 실내포차 · 생맥주",
              "lede": "을지로는 광장시장과 종로4·5가 골목의 노포와 실내포차가 중심입니다. "
                      "낮부터 불을 켜 두는 집이 많고, 안주 없이 생맥주 한 잔만으로도 앉아 있기 좋은 곳이 많습니다."},
    "종각·명동": {"slug": "jonggak-myeongdong", "mood": "종각·관철동 노포 · 명동 전집 · 시청·무교동 펍",
                "lede": "종각·명동은 종각역 관철동 골목의 숙성회·솥뚜껑 고기와 청계천 전집, 명동역 퇴계로·명동길의 한옥 주막, "
                        "시청·무교동의 야장 골뱅이와 북창동 펍이 이어집니다. 오피스와 관광지가 겹쳐 정오 전후로 문을 여는 집이 많아, "
                        "점심을 먹고 그대로 한 잔 붙이기 좋습니다."},
    "마포": {"slug": "mapo", "mood": "연남·합정·망원 · 홍대입구 · 신촌 술집",
            "lede": "마포는 연남동·합정·망원 골목의 와인바와 요리주점이 중심이고, 홍대입구역과 신촌역 곁에는 "
                    "숯불닭갈비·숙성고기·닭한마리부터 이자카야·막걸리 주막까지 낮부터 여는 집이 촘촘합니다. "
                    "골목 안쪽 작은 가게가 많아, 낮 시간에는 예약 없이도 한적하게 앉을 수 있는 곳이 있습니다."}, 
    "안양": {"slug": "anyang", "mood": "평촌·범계·인덕원 수제맥주 · 칵테일 · 와인",
            "lede": "안양은 평촌·범계·인덕원·관양·안양1번가에 수제맥주집과 칵테일 바가 흩어져 있습니다. "
                    "주거지 곁이라 낮 시간에도 부담 없이 들를 수 있는 동네 술집이 많습니다."},
    "수원": {"slug": "suwon", "mood": "행궁동·인계동·광교 호프 · 생맥주 · 야장",
            "lede": "수원은 행궁동 골목과 인계동·광교에 호프집과 생맥주집이 많습니다. "
                    "행궁동 쪽은 낮에 골목을 걷다 바로 들어가기 좋은 작은 가게가 몰려 있습니다."},
    "강남·잠실": {"slug": "gangnam-jamsil", "mood": "강남역·역삼·신사·대치·잠실 수제맥주 · 펍",
                 "lede": "강남·잠실은 강남역·역삼·신사·대치·잠실의 수제맥주집과 펍이 중심입니다. "
                         "오피스 곁이라 점심시간과 이른 오후에 문을 열어 두는 곳이 많습니다."},
    "여의도": {"slug": "yeouido", "mood": "여의도역 수제맥주 · 와인 · 전·막걸리",
             "lede": "여의도는 여의도역과 IFC몰·국제금융로 일대에 셀프 탭 펍과 와인바, 한식 주점이 모여 있습니다. "
                     "오피스 곁이라 평일 11시 전후로 문을 열어, 점심과 이른 오후에 그대로 한 잔 이어가기 좋습니다."},
    "영등포": {"slug": "yeongdeungpo", "mood": "영등포역 브런치 와인 · 정육식당 · 시장 노포",
             "lede": "영등포는 영등포역 앞 먹자골목과 영등포시장 순대·전 골목에 브런치 와인바와 정육식당, 노포가 함께 있습니다. "
                     "낮부터 여는 집이 많아 기차 타기 전 한 잔으로도 들르기 좋습니다."},
    "사당": {"slug": "sadang", "mood": "사당역 전집 · 막걸리 · 한식주점",
            "lede": "사당은 사당역 11번 출구 전 골목의 전집과 막걸리집이 중심입니다. "
                    "정오를 조금 넘겨 문을 열어 부쳐 낸 전에 막걸리 한 사발 하기 좋은 동네입니다."},
    "관악": {"slug": "gwanak", "mood": "신림·봉천·신대방 칵테일바 · 위스키바",
             "lede": "관악은 신림·봉천·신대방역 곁에 칵테일바와 위스키바가 흩어져 있습니다. "
                     "대학가 곁이라 늦은 밤까지 이어가는 가게가 많고, 서울대입구역과 신대방역 사이 골목에 작은 바가 모여 있습니다."},
    "선릉": {"slug": "seolleung", "mood": "선릉역 수제맥주 · 재즈라운지 · 화덕피자",
            "lede": "선릉은 테헤란로 오피스 골목에 수제맥주 바와 재즈 라운지, 화덕피자 펍이 흩어져 있습니다. "
                    "평일 11시 전후로 열어 점심시간 낮술과 이른 퇴근 후 한 잔에 모두 맞습니다."},
    "서초": {"slug": "seocho", "mood": "고속터미널·신반포·교대·서초 칵테일바 · 양식",
             "lede": "서초는 고속터미널·신반포·교대·서초역 곁에 칵테일바와 양식 다이닝이 자리합니다. "
                     "오피스와 주거지가 겹쳐 저녁 일찍 문을 여는 가게가 많습니다."},
    "용산·종로": {"slug": "yongsan-jongno", "mood": "서촌·한남·해방촌 · 혜화 대학로 술집",
                 "lede": "용산·종로는 서촌·한남·해방촌의 와인바와 브런치를 겸하는 가게가 중심이고, "
                         "혜화역 대학로에는 등갈비·김치찜·순대국·오리구이처럼 안주가 확실한 낮술집이 이어집니다. "
                         "낮에 골목과 뷰를 즐기며 한 잔 하기 좋은 동네입니다."},
    "동대문·중랑": {"slug": "dongdaemun-jungnang", "mood": "회기·신설동·망우역 돈가스 · 만두 · 칵테일바",
                    "lede": "동대문·중랑은 회기역 대학가의 돈가스와 신설동·망우역 곁의 만두집, 칵테일바가 자리합니다. "
                            "경의중앙선·1호선·우이신설선을 따라 낮부터 여는 집이 있습니다."},
    "분당·판교": {"slug": "bundang-pangyo", "mood": "판교역·정자역 · 서현 펍 · 다이닝 · 고기",
                 "lede": "분당·판교는 판교역과 정자역 곁의 고기집·화덕피자·와인바, 서현 펍과 다이닝이 중심입니다. "
                         "판교는 오피스, 정자역은 주거·오피스가 섞여 있어 정오부터 문을 여는 집이 많고, "
                         "점심을 먹고 3시 브레이크 전에 한 잔 붙이기 좋습니다."},
    "구로·가산": {"slug": "guro-gasan", "mood": "구로디지털단지 · 가산디지털단지 고기 · 전집 · 국밥 노포",
                "lede": "구로·가산은 구로디지털단지역 먹자골목과 가산디지털단지역 제이플라츠·신한이노플렉스 곁에 고기집과 전집, "
                        "국밥 노포가 붙어 있습니다. 오피스 단지라 평일 낮부터 여는 집이 많고, 2시를 넘겨 문을 여는 전집·고기집도 있어 "
                        "점심을 늦게 먹고 한 잔 이어가기 좋습니다."},
    "마곡·발산": {"slug": "magok-balsan", "mood": "발산역·마곡나루 한식주점 · 마곡업무지구 회식",
                 "lede": "마곡·발산은 발산역과 마곡나루역 곁 마곡업무지구에 한식 주점과 고기집, 브루펍이 흩어져 있습니다. "
                         "오피스 단지라 평일 점심과 이른 오후에 문을 열어 두는 집이 많고, 주말에는 발산역 먹자골목 쪽으로 사람이 모입니다."},
    "부천": {"slug": "bucheon", "mood": "부천역 로데오 · 중동(신중동) 고기·초밥·불고기",
            "lede": "부천은 부천역 로데오거리와 심곡동 골목에 불고기·소고기·냉삼집이 촘촘하고, "
                    "한 정거장 거리인 중동·신중동에는 숯불 고기와 솥밥, 초밥집이 이어집니다. "
                    "정오 전후로 문을 여는 집이 많아 점심 뒤 그대로 한 잔 이어가기 좋습니다."},
    "광명": {"slug": "gwangmyeong", "mood": "광명사거리 · 철산 상업지구 고기 · 카페&바",
            "lede": "광명은 광명사거리역 곁 광명동 골목과 철산역 상업지구에 고기집과 카페&바가 모여 있습니다. "
                    "냉동삼겹·양념갈비·대창처럼 안주가 확실한 집이 11시 전후로 열고, "
                    "낮엔 카페로 쓰다 저녁에 펍이 되는 곳도 있습니다."},
    "군포": {"slug": "gunpo", "mood": "금정역 · 산본 로데오 고기 · 요리주점 · 노포",
            "lede": "군포는 금정역 먹자골목과 산본역 로데오거리에 고기집·요리주점·노포가 붙어 있습니다. "
                    "정오부터 여는 고기집과 주인 혼자 하는 대폿집이 있어, "
                    "점심을 겸해 소주 한 잔 하러 앉기 좋은 동네입니다."}, 
    "일산·파주": {"slug": "ilsan-paju", "mood": "라페스타·대화·주엽·운정 주점 · 브루어리",
                 "lede": "일산·파주는 라페스타·대화·주엽·장항과 파주 운정에 주점과 브루어리가 있습니다. "
                         "넓은 좌석과 주차가 편한 가게가 많아 가족·모임 낮술에도 무리가 없습니다."},
    "김포": {"slug": "gimpo", "mood": "구래역 몰트바 · 위스키바",
             "lede": "김포는 김포한강로 구래역 곁 상업시설에 몰트바와 위스키바가 있습니다. "
                     "한강 신도시 주민이 저녁에 즐기기 좋은 곳입니다."},
    "인천·송도": {"slug": "incheon-songdo", "mood": "송도·부평·남동 양식 · 카페&바",
                 "lede": "인천·송도는 송도·부평·남동의 양식당과 카페&바가 중심입니다. "
                         "송도는 공원 곁이라 낮에 걷다 들르기 좋은 가게가 있습니다."},
    "동탄": {"slug": "dongtan", "mood": "반송·호수공원·동탄역·병점 수제맥주 · 와인숍",
            "lede": "동탄은 반송·호수공원·동탄역·병점역 곁에 수제맥주집과 와인숍&바가 있습니다. "
                    "신도시라 낮 시간에도 조용히 앉아 있기 좋은 곳이 많습니다."},
    "부산": {"slug": "busan", "mood": "광안리·전포·해운대·동래 브루펍 · 칵테일 · 한식주점",
            "lede": "부산은 광안리·전포·해운대의 브루펍과 칵테일 바, 동래역 곁의 한식 주점이 중심입니다. "
                    "바다를 곁에 두고 낮에 한 잔 하기 좋은 곳이 많습니다."},
    "경남": {"slug": "gyeongnam", "mood": "창원·진주·거제 위스키바 · 칵테일바",
             "lede": "경남은 창원 상남동과 마산·의창, 진주, 거제 장승포에 위스키바와 칵테일바가 모여 있습니다. "
                     "저녁 늦게까지 이어가는 바가 많아 밤술·2차 장소로도 좋습니다."},
    "대구": {"slug": "daegu", "mood": "동성로·들안길·수성못 호프 · 통닭 · 한식주점",
            "lede": "대구는 동성로·들안길·수성못의 호프집과 통닭·한식주점이 중심입니다. "
                    "낮부터 안주를 곁들여 천천히 앉아 있기 좋은 가게가 많습니다."},
    "대전·세종": {"slug": "daejeon-sejong", "mood": "둔산·탄방·유성·세종 카페&바",
                 "lede": "대전·세종은 둔산동·탄방동·유성과 세종의 카페&바가 중심입니다. "
                         "낮에는 카페처럼 쓰다가 한 잔으로 넘어가기 좋은 곳이 많습니다."},
    "울산": {"slug": "ulsan", "mood": "삼산·성남·옥동 위스키바 · 칵테일바",
            "lede": "울산은 삼산동·성남동·옥동의 위스키바와 칵테일바가 중심입니다. "
                    "퇴근 뒤 저녁에 문을 여는 바가 많아, 저녁 오픈 몰트바를 찾기 좋습니다."},
    "경북": {"slug": "gyeongbuk", "mood": "포항·경주·구미 위스키바 · 칵테일바",
            "lede": "경북은 포항·경주·구미의 위스키바와 칵테일바가 중심입니다. "
                    "저녁에 문을 여는 몰트바가 많아 밤 술자리로 알맞습니다."},
    "충남": {"slug": "chungnam", "mood": "천안·공주 위스키바 · 칵테일바",
            "lede": "충남은 천안 불당·신부동과 공주 시내의 위스키바·칵테일바가 중심입니다. "
                    "저녁 오픈 매장이 대부분이라 밤에 한 잔 하기 좋습니다."},
    "전남": {"slug": "jeonnam", "mood": "목포·여수·순천 위스키바 · 칵테일바",
            "lede": "전남은 목포·여수·순천의 위스키바와 칵테일바가 중심입니다. "
                    "바다 도시 특유의 늦은 저녁 영업이 많습니다."},
    "청주": {"slug": "cheongju", "mood": "청주 상당구 칵테일바",
             "lede": "청주는 상당구 상당로 골목에 칵테일바가 자리합니다. "
                     "청주 시내에서 저녁에 들르기 좋은 바입니다."},
    "광주·전주": {"slug": "gwangju-jeonju", "mood": "동명동·객리단길·한옥마을 전통주",
                 "lede": "광주·전주는 동명동·전주 객리단길·한옥마을의 전통주와 막걸리 가게가 중심입니다. "
                         "낮에 한옥과 골목을 걷다 그대로 앉기 좋은 동네입니다."},
    "강원": {"slug": "gangwon", "mood": "강릉·속초 수제맥주 · 브루어리",
            "lede": "강원은 강릉·속초의 수제맥주 브루어리와 펍이 중심입니다. "
                    "바다와 붙어 있어 낮에 앉아 있기 좋은 곳이 많습니다."},
    "제주": {"slug": "jeju", "mood": "애월·함덕·서귀포 해변 카페&바 · 테라스",
            "lede": "제주는 애월·함덕·서귀포 해변의 카페&바와 테라스가 중심입니다. "
                    "바다를 보고 앉아 낮부터 한 잔 하기 좋은 곳이 많습니다."},
}

# 인접 상권 3곳 (착지 페이지 하단 내부링크)
AREA_NEIGHBORS: dict[str, list[str]] = {
    "성수": ["강남·잠실", "용산·종로", "마포"],
    "을지로": ["용산·종로", "마포", "성수"],
    "마포": ["용산·종로", "을지로", "성수"],
    "종각·명동": ["을지로", "용산·종로", "마포"],
    "구로·가산": ["영등포", "강남·잠실", "사당"],
    "마곡·발산": ["구로·가산", "영등포", "일산·파주"],
    "안양": ["군포", "수원", "동탄"],
    "수원": ["군포", "안양", "동탄"],
    "강남·잠실": ["선릉", "여의도", "분당·판교"],
    "여의도": ["영등포", "마포", "강남·잠실"],
    "영등포": ["여의도", "마포", "사당"],
    "사당": ["영등포", "강남·잠실", "수원"],
    "선릉": ["강남·잠실", "여의도", "분당·판교"],
    "용산·종로": ["을지로", "마포", "성수"],
    "분당·판교": ["강남·잠실", "수원", "성수"],
    "부천": ["인천·송도", "광명", "안양"],
    "광명": ["부천", "안양", "영등포"],
    "군포": ["안양", "수원", "광명"],
    "일산·파주": ["인천·송도", "마포", "강남·잠실"],
    "인천·송도": ["일산·파주", "안양", "수원"],
    "동탄": ["수원", "안양", "강남·잠실"],
    "부산": ["대구", "강원", "제주"],
    "대구": ["부산", "광주·전주", "대전·세종"],
    "대전·세종": ["광주·전주", "수원", "안양"],
    "광주·전주": ["대전·세종", "대구", "제주"],
    "강원": ["부산", "제주", "대구"],
    "제주": ["부산", "강원", "광주·전주"],
    "관악": ["사당", "영등포", "서초"],
    "서초": ["강남·잠실", "선릉", "관악"],
    "동대문·중랑": ["용산·종로", "성수", "을지로"],
    "김포": ["일산·파주", "인천·송도", "마포"],
    "경남": ["부산", "대구", "대전·세종"],
    "울산": ["부산", "경남", "경북"],
    "경북": ["대구", "울산", "경남"],
    "충남": ["대전·세종", "청주", "동탄"],
    "전남": ["광주·전주", "경남", "대전·세종"],
    "청주": ["대전·세종", "대구", "광주·전주"],
}

CONDITIONS: list[dict] = [
    {"key": "daytime", "slug": "", "pill": "낮술", "noun": "낮술집",
     "title": "{area} 낮술집 {n}곳 — 낮부터 여는 곳·지금 열린 매장 | 오후 2시",
     "head": "{area} 낮술집 {n}곳",
     "desc": "{area}에서 낮에 한 잔 하기 좋은 낮술집 {n}곳. {mood}. 영업시간·브레이크타임·테라스·낮술패스 혜택을 한눈에 — {date} 갱신.",
     "note": "지금(현재 시각) 문을 열어 둔 곳을 위에서부터 바로 확인할 수 있습니다."},
    {"key": "nobreak", "slug": "nobreak", "pill": "브레이크 없음", "noun": "브레이크타임 없는 술집",
     "title": "{area} 브레이크타임 없는 술집 {n}곳 — 낮술 내내 이어서 | 오후 2시",
     "head": "{area} 브레이크타임 없는 술집 {n}곳",
     "desc": "{area}에서 브레이크타임 없이 오픈부터 마감까지 이어서 영업하는 낮술집 {n}곳. {mood}. 영업시간·테라스·낮술패스 혜택 — {date} 갱신.",
     "note": "브레이크타임이 없어 점심과 저녁 사이 어정쩡한 시간에도 앉을 수 있습니다."},
    {"key": "terrace", "slug": "terrace", "pill": "테라스", "noun": "테라스 술집",
     "title": "{area} 테라스 술집 {n}곳 — 낮에 앉기 좋은 야외석 | 오후 2시",
     "head": "{area} 테라스 술집 {n}곳",
     "desc": "{area}에서 테라스·야외석이 있는 낮술집 {n}곳. {mood}. 영업시간·브레이크타임·낮술패스 혜택 — {date} 갱신.",
     "note": "테라스 자리는 날씨와 좌석 상황에 따라 달라질 수 있어, 출발 전 매장에 한 번 확인하는 편이 좋습니다."},
]

# ── 주종 × 목적 착지 페이지 (2026-12-25 성수 시범) ─────────────────────
# 한 상권(성수)에만 먼저 적용한다. 분류는 전부 실제 데이터 필드에만 근거한다.
#   주종 = drinks 배열(맥주·와인·칵테일·위스키·하이볼·사케·전통주)
#   점심 낮술 = hoursWeekday 시작 시각 <= 12:00
#   낮술패스 혜택 = passBenefit 제목이 있고 '준비 중'이 아닌 매장
#   늦게까지 = 요일별 마감이 24:00 이거나 다음 날 새벽(close_next_day)
#   고기·구이 안주 = category·signature 키워드(고기·구이·갈빗살·오리·닭한마리·쭈꾸미 등)
# 혼술·데이트·단체 같은 '목적' 필드는 데이터에 없어 만들지 않는다(근거 없는 임의 태깅 금지).
AREA_FACETS: dict[str, list[dict]] = {
    "성수": [
        {"key": "beer", "slug": "beer", "group": "drink", "pill": "맥주·수제맥주", "short": "브루어리·생맥주·호프",
         "noun": "맥주·수제맥주 낮술집",
         "title": "{area} 맥주·수제맥주 낮술집 {n}곳 — 브루어리·생맥주 | 오후 2시",
         "head": "{area} 맥주·수제맥주 낮술집 {n}곳",
         "desc": "{area}에서 맥주·수제맥주를 내는 낮술집 {n}곳. 서울브루어리 성수 같은 브루어리부터 생맥주 호프집까지. 영업시간·브레이크타임·테라스·낮술패스 혜택을 한눈에 — {date} 갱신.",
         "lede": "성수는 연무장길 일대에 서울브루어리 성수 같은 브루어리와 생맥주를 파는 식당·호프집이 모여 있습니다. 주종에 '맥주'가 있는 매장만 골랐습니다.",
         "note": "주종(drinks) 태그에 '맥주'가 있는 매장만 모았습니다. 수제맥주 브루어리와 생맥주·병맥주를 파는 식당이 함께 들어갑니다."},
        {"key": "wine", "slug": "wine", "group": "drink", "pill": "와인", "short": "와인바·카페&바",
         "noun": "와인 낮술집",
         "title": "{area} 와인바 {n}곳 — 낮부터 여는 와인·카페&바 | 오후 2시",
         "head": "{area} 와인바 {n}곳",
         "desc": "{area}에서 와인을 내는 낮술집 {n}곳. 연무장길·성덕정길 와인바와 카페&바까지. 영업시간·브레이크타임·테라스·낮술패스 혜택을 한눈에 — {date} 갱신.",
         "lede": "성수는 성덕정길·연무장길 골목마다 와인바와 카페&바가 붙어 있습니다. 점심 무렵부터 문을 여는 곳이 많아 낮 한 잔에 안주를 곁들이기 좋습니다.",
         "note": "주종(drinks) 태그에 '와인'이 있는 매장만 모았습니다. 와인 한 잔에 안주가 받쳐 주는 식당형 가게도 함께 들어갑니다."},
        {"key": "cocktail", "slug": "cocktail", "group": "drink", "pill": "칵테일", "short": "칵테일바·루프탑바",
         "noun": "칵테일 낮술집",
         "title": "{area} 칵테일바 {n}곳 — 루프탑·칵테일 낮술집 | 오후 2시",
         "head": "{area} 칵테일바 {n}곳",
         "desc": "{area}에서 칵테일을 내는 낮술집 {n}곳. 루프탑 바와 칵테일바, 와인을 겸하는 곳까지. 영업시간·브레이크타임·테라스·낮술패스 혜택을 한눈에 — {date} 갱신.",
         "lede": "성수·건대입구에는 루프탑 바와 칵테일바가 흩어져 있고, 이른 오후부터 여는 곳도 있습니다. 주종에 '칵테일'이 있는 매장만 골랐습니다.",
         "note": "주종(drinks) 태그에 '칵테일'이 있는 매장만 모았습니다. 저녁에 여는 바가 섞여 있으니 카드의 영업시간을 먼저 확인하세요."},
        {"key": "whisky", "slug": "whisky", "group": "drink", "pill": "위스키·하이볼", "short": "몰트바·하이볼",
         "noun": "위스키·하이볼 낮술집",
         "title": "{area} 위스키·하이볼 바 {n}곳 — 몰트바·하이볼 | 오후 2시",
         "head": "{area} 위스키·하이볼 바 {n}곳",
         "desc": "{area}에서 위스키·하이볼을 내는 낮술집 {n}곳. 몰트바와 하이볼을 내는 다이닝까지. 영업시간·브레이크타임·낮술패스 혜택을 한눈에 — {date} 갱신.",
         "lede": "성수·건대입구의 몰트바와 하이볼을 내는 다이닝을 함께 모았습니다. 저녁에 여는 곳이 많아 오픈 시각을 먼저 확인하는 편이 좋습니다.",
         "note": "주종(drinks) 태그에 '위스키' 또는 '하이볼'이 있는 매장을 합쳐서 모았습니다."},
        {"key": "sake", "slug": "sake", "group": "drink", "pill": "사케", "short": "사케·이자카야",
         "noun": "사케 낮술집",
         "title": "{area} 사케·이자카야 {n}곳 — 사케·생맥주 낮술집 | 오후 2시",
         "head": "{area} 사케·이자카야 {n}곳",
         "desc": "{area}에서 사케를 내는 낮술집 {n}곳. 이자카야와 사케·생맥주를 함께 파는 가게까지. 영업시간·브레이크타임·낮술패스 혜택을 한눈에 — {date} 갱신.",
         "lede": "성수·건대입구·왕십리의 이자카야와 사케를 파는 식당입니다. 사케 한 잔에 안주를 곁들이며 낮술을 이어 가기 좋습니다.",
         "note": "주종(drinks) 태그에 '사케'가 있는 매장만 모았습니다. 사케를 파는 이자카야가 대부분입니다."},
        {"key": "traditional", "slug": "traditional", "group": "drink", "pill": "전통주", "short": "전통주·전집·노포",
         "noun": "전통주 낮술집",
         "title": "{area} 전통주·막걸리 {n}곳 — 전집·노포 낮술집 | 오후 2시",
         "head": "{area} 전통주·막걸리 {n}곳",
         "desc": "{area}·왕십리에서 전통주를 내는 낮술집 {n}곳. 전집과 노포, 전통주를 파는 다이닝까지. 영업시간·브레이크타임·테라스·낮술패스 혜택을 한눈에 — {date} 갱신.",
         "lede": "성수·왕십리에서 전통주를 내는 전집·노포·다이닝입니다. 전 한 접시에 전통주 한 잔으로 점심 낮술을 즐기기 좋습니다.",
         "note": "주종(drinks) 태그에 '전통주'가 있는 매장만 모았습니다."},
        {"key": "lunch", "slug": "lunch", "group": "purpose", "pill": "점심 낮술", "short": "12:00 이전 오픈",
         "noun": "점심 낮술집",
         "title": "{area} 점심 낮술 {n}곳 — 12시 전에 문 여는 곳 | 오후 2시",
         "head": "{area} 점심 낮술 {n}곳",
         "desc": "{area}에서 평일 점심 무렵 이미 문을 연 낮술집 {n}곳. 평일 12:00 이전에 오픈하는 가게만 모았습니다. 영업시간·브레이크타임·테라스·낮술패스 혜택을 한눈에 — {date} 갱신.",
         "lede": "점심시간에 이미 문을 연 성수 낮술집입니다. 점심을 먹고 그대로 한 잔 이어 가고 싶을 때 먼저 보면 좋습니다.",
         "note": "평일 영업 시작 시각(hoursWeekday)이 12:00 이전(12:00 포함)인 매장만 모았습니다. 주말 오픈 시각은 카드의 영업시간에서 확인하세요."},
        {"key": "benefit", "slug": "benefit", "group": "purpose", "pill": "낮술패스 혜택", "short": "웰컴 한 잔·할인·안주 서비스",
         "noun": "낮술패스 혜택 낮술집",
         "title": "{area} 낮술패스 혜택 {n}곳 — 웰컴 하이볼·생맥주 할인·안주 서비스 | 오후 2시",
         "head": "{area} 낮술패스 혜택 {n}곳",
         "desc": "{area}에서 오후 2시 낮술패스 혜택을 받을 수 있는 낮술집 {n}곳. 웰컴 하이볼 무료, 생맥주·병맥주 20% 할인, 안주 1접시 서비스 등을 카드에서 바로 확인하세요 — {date} 갱신.",
         "lede": "오후 2시 낮술패스 혜택이 설정된 성수 낮술집입니다. 웰컴 하이볼 1잔 무료, 생맥주·병맥주 20% 할인, 안주 1접시 서비스 등 내용은 각 카드에 적혀 있습니다.",
         "note": "낮술패스 혜택(passBenefit)이 설정된 매장만 모았습니다. 혜택은 방문 전 매장에 한 번 더 확인하는 편이 좋습니다."},
        {"key": "late", "slug": "late", "group": "purpose", "pill": "늦게까지", "short": "자정 넘어까지 영업",
         "noun": "늦게까지 여는 낮술집",
         "title": "{area} 자정 넘어까지 여는 낮술집 {n}곳 — 저녁까지 이어서 | 오후 2시",
         "head": "{area} 늦게까지 여는 낮술집 {n}곳",
         "desc": "{area}에서 낮술을 저녁·자정 넘어까지 이어 갈 수 있는 낮술집 {n}곳. 평일이나 주말 마감이 24:00 이후인 가게만 모았습니다 — {date} 갱신.",
         "lede": "낮술을 저녁까지 길게 이어 가고 싶을 때 보는 성수 낮술집입니다. 마감이 자정을 넘기는 곳만 모았습니다.",
         "note": "평일 또는 주말 마감 시각이 24:00 이상(자정 포함·다음 날 새벽 마감 포함)인 매장만 모았습니다."},
        {"key": "meat", "slug": "meat", "group": "purpose", "pill": "고기·구이 안주", "short": "삼겹·닭한마리·오리·구이",
         "noun": "고기·구이 안주 낮술집",
         "title": "{area} 고기·구이 안주 낮술집 {n}곳 — 삼겹·닭한마리·오리 | 오후 2시",
         "head": "{area} 고기·구이 안주 낮술집 {n}곳",
         "desc": "{area}·건대입구·왕십리에서 고기·구이 안주로 한 끼 겸 낮술을 하기 좋은 곳 {n}곳. 업종·대표 메뉴에 고기·구이·닭한마리·오리 등이 있는 매장만 모았습니다 — {date} 갱신.",
         "lede": "고기와 구이 안주로 든든하게 한 끼 겸 낮술을 하기 좋은 성수·건대입구·왕십리 매장입니다.",
         "note": "업종(category)이나 대표 메뉴(signature)에 고기·구이·갈빗살·오리·닭한마리·쭈꾸미·삼겹 등이 들어간 매장만 모았습니다."},
    ],
}

MEAT_RE = re.compile(r"고기|구이|갈빗살|오리|닭한마리|쭈꾸미|돼지|한우|삼겹|대창|소고기|곱창|막창|차돌")


def _weekday_open_min(raw: dict) -> int | None:
    m = re.match(r"^\s*(\d{1,2}):(\d{2})", raw.get("hoursWeekday") or "")
    return int(m.group(1)) * 60 + int(m.group(2)) if m else None


def facet_selected(rec: dict, raw: dict, key: str) -> bool:
    drinks = rec.get("drinks") or []
    if key == "beer":
        return "맥주" in drinks
    if key == "wine":
        return "와인" in drinks
    if key == "cocktail":
        return "칵테일" in drinks
    if key == "whisky":
        return bool(set(drinks) & {"위스키", "하이볼"})
    if key == "sake":
        return "사케" in drinks
    if key == "traditional":
        return "전통주" in drinks
    if key == "lunch":
        om = _weekday_open_min(raw)
        return om is not None and om <= 720
    if key == "benefit":
        return bool(rec.get("benefit"))
    if key == "late":
        for v in rec["hours"]["by_day"].values():
            if v.get("closed") or not v.get("open"):
                continue
            if v.get("close") == "24:00" or v.get("close_next_day"):
                return True
        return False
    if key == "meat":
        return bool(MEAT_RE.search((raw.get("category") or "") + " " + (raw.get("signature") or "")))
    return False


def facet_path(area: str, facet: dict) -> str:
    return f"/area/{AREA_META[area]['slug']}/{facet['slug']}/"


def facet_url(area: str, facet: dict) -> str:
    return f"{SITE}{facet_path(area, facet)}"


def build_facet_sets(by_area: dict, raws: dict) -> list[dict]:
    out: list[dict] = []
    for area, facets in AREA_FACETS.items():
        recs = by_area.get(area) or []
        if not recs:
            continue
        for f in facets:
            sel = [r for r in recs if facet_selected(r, raws[r["id"]], f["key"])]
            if not sel:
                continue
            sel.sort(key=lambda r: (not raws[r["id"]].get("pilot"), not bool(r["benefit"]), r["name"]))
            out.append({"area": area, "facet": f, "recs": sel,
                        "path": facet_path(area, f), "url": facet_url(area, f)})
    return out


def facet_data_line(area: str, f: dict, recs: list[dict], raws: dict, total: int) -> str:
    n = len(recs)
    key = f["key"]
    if key == "beer":
        return f"{area} 낮술집 {total}곳 가운데 주종(drinks)에 '맥주'가 있는 곳은 {n}곳입니다. 수제맥주 브루어리와 생맥주 호프집이 함께 들어갑니다."
    if key == "wine":
        return f"{area} 낮술집 {total}곳 가운데 주종(drinks)에 '와인'이 있는 곳은 {n}곳입니다."
    if key == "cocktail":
        return f"{area} 낮술집 {total}곳 가운데 주종(drinks)에 '칵테일'이 있는 곳은 {n}곳입니다."
    if key == "whisky":
        evening = sum(1 for r in recs if (raws[r["id"]].get("openSlot") or (_weekday_open_min(raws[r["id"]]) or 0) >= 1020))
        return f"{area} 낮술집 {total}곳 가운데 주종(drinks)에 '위스키' 또는 '하이볼'이 있는 곳은 {n}곳입니다. 이 가운데 {evening}곳은 저녁에 문을 엽니다."
    if key == "sake":
        return f"{area} 낮술집 {total}곳 가운데 주종(drinks)에 '사케'가 있는 곳은 {n}곳입니다."
    if key == "traditional":
        return f"{area} 낮술집 {total}곳 가운데 주종(drinks)에 '전통주'가 있는 곳은 {n}곳입니다."
    if key == "lunch":
        return f"{area} 낮술집 {total}곳 가운데 평일 영업 시작 시각이 12:00 이전인 곳은 {n}곳입니다. 점심을 먹고 바로 이어서 한 잔 하기 좋습니다."
    if key == "benefit":
        return f"{area} 낮술집 {total}곳 가운데 낮술패스 혜택이 설정된 곳은 {n}곳입니다. 웰컴 하이볼·생맥주 할인·안주 서비스 등 내용은 카드에 표시됩니다."
    if key == "late":
        return f"{area} 낮술집 {total}곳 가운데 평일 또는 주말 마감이 자정(24:00) 이후인 곳은 {n}곳입니다. 낮부터 시작해 저녁까지 이어 갈 수 있습니다."
    if key == "meat":
        return f"{area} 낮술집 {total}곳 가운데 업종이나 대표 메뉴에 고기·구이 계열이 있는 곳은 {n}곳입니다."
    return f"{area} 낮술집 {total}곳 가운데 조건에 맞는 곳은 {n}곳입니다."


def facet_card(fs: dict) -> str:
    f = fs["facet"]
    return (f'<a class="nextCard" href="{fs["path"]}"><b>{esc(f["pill"])}</b>'
            f'<span>{esc(f["short"])}</span><em>{len(fs["recs"])}곳</em></a>')


def base_cond_cards(area: str, counts: dict, skip_key: str | None = None) -> str:
    sub = {"daytime": f"{area} 낮술집 전체", "nobreak": "점심·저녁 사이에도 이어서", "terrace": "야외석이 있는 곳"}
    out = []
    for c in CONDITIONS:
        cnt = counts.get((area, c["key"]), 0)
        if cnt == 0 or c["key"] == skip_key:
            continue
        out.append(f'<a class="nextCard" href="{area_path(area, c["key"])}"><b>{esc(c["pill"])}</b>'
                   f'<span>{esc(sub[c["key"]])}</span><em>{cnt}곳</em></a>')
    return "".join(out)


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
    override = {"mon": "hoursMon", "tue": "hoursTue", "wed": "hoursWed", "thu": "hoursThu",
                "fri": "hoursFri", "sat": "hoursSat", "sun": "hoursSun"}.get(day)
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
        "tue": store.get("hoursTue"),
        "wed": store.get("hoursWed"),
        "thu": store.get("hoursThu"),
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


def store_record(s: dict, built: str, basis_at: str | None = None) -> dict:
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
        "basis_at": s.get("verifiedAt") or basis_at,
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

    records = [store_record(s, built, data["meta"].get("builtAt")) for s in stores]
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

    # 5) sitemap.xml — 상권 착지 페이지를 먼저 만들고 목록을 받아 함께 넣는다
    today = built_dt.strftime("%Y-%m-%d")
    area_paths, facet_sets = build_area_pages(records, stores, data, today)
    urls = [
        (f"{SITE}/", "1.0", "daily"),
        (f"{SITE}/guide/", "0.8", "weekly"),
        (f"{SITE}/api/v1/stores.json", "0.5", "daily"),
        (f"{SITE}/api/v1/openapi.json", "0.4", "weekly"),
        (f"{SITE}/llms.txt", "0.4", "weekly"),
        (f"{SITE}/privacy/", "0.3", "yearly"),
    ]
    urls += [(r["url"], "0.6", "weekly") for r in records]
    urls += [(f"{SITE}{p}", "0.8", "daily") for p in area_paths]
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
    store_facets: dict[int, list[dict]] = {}
    for fs in facet_sets:
        for r in fs["recs"]:
            store_facets.setdefault(r["id"], []).append(fs)
    for r in records:
        d = store_root / str(r["id"])
        d.mkdir(parents=True, exist_ok=True)
        (d / "index.html").write_text(store_page(r, store_facets.get(r["id"])), encoding="utf-8")

    # 7) 상권 × 조건 착지 페이지와 주종×목적 시범 페이지는 5)에서 생성

    # 8) index.html ItemList JSON-LD
    update_itemlist(records, built)

    print(f"stores {len(records)} · areas {len(area_counts)} · sitemap {len(urls)} URLs "
          f"· store pages {len(records)} · area pages {len(area_paths)} · facet pages {len(facet_sets)}")


# ─────────────────── 상권 × 조건 착지 페이지 ───────────────────

def area_url(area: str, cond_key: str = "daytime") -> str | None:
    meta = AREA_META.get(area)
    if not meta:
        return None
    for c in CONDITIONS:
        if c["key"] == cond_key and c["slug"]:
            return f"{SITE}/area/{meta['slug']}/{c['slug']}/"
    return f"{SITE}/area/{meta['slug']}/"


def area_path(area: str, cond_key: str = "daytime") -> str | None:
    meta = AREA_META.get(area)
    if not meta:
        return None
    for c in CONDITIONS:
        if c["key"] == cond_key and c["slug"]:
            return f"/area/{meta['slug']}/{c['slug']}/"
    return f"/area/{meta['slug']}/"


def area_selected(rec: dict, raw: dict, cond_key: str) -> bool:
    if cond_key == "nobreak":
        return bool(rec["hours"]["no_break"])
    if cond_key == "terrace":
        return (raw.get("terrace") or "") == "O"
    return True


def js_hours(rec: dict) -> list:
    """일(0)~토(6) 순서: [오픈, 마감, 휴무(1/0), 브레이크오픈, 브레이크마감]"""
    out = []
    for day in ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]:
        e = (rec["hours"]["by_day"].get(day) or {})
        if e.get("closed"):
            out.append([None, None, 1, None, None])
            continue
        o = clock_to_min(e.get("open"))
        c = clock_to_min(e.get("close"))
        if c == 0:
            c = 1440
        brk = e.get("break") or {}
        bo = clock_to_min(brk.get("open"))
        bc = clock_to_min(brk.get("close"))
        out.append([o, c, 0, bo, bc])
    return out


def area_card(rec: dict, raw: dict) -> str:
    h = rec["hours"]
    photo = (f'<div class="thumb"><img src="{rec["photo_url"]}" alt="" width="480" height="210" loading="lazy" decoding="async" /></div>'
             if rec["photo_url"] else "")
    closed_days = [DAY_KO[d] for d, v in h["by_day"].items() if v.get("closed")]
    rows = []
    for ln in h["lines"]:
        if not ln.get("time"):
            continue
        rows.append(f"{ln.get('days', '')} {ln['time']}")
    hours_txt = " · ".join(rows[:2]) if rows else "영업시간 확인 중"
    if closed_days:
        hours_txt += f" (휴무 {'·'.join(closed_days)})"
    if h["no_break"]:
        brk_tag = '<span class="chip chip--mint">브레이크 없음</span>'
    else:
        brk = h["break"].get("weekday") or h["break"].get("weekend")
        brk_tag = f'<span class="chip">브레이크 {esc(brk)}</span>' if brk else ""
    terr_tag = '<span class="chip chip--green">테라스</span>' if (raw.get("terrace") or "") == "O" else ""
    drinks = "".join(f'<span class="chip chip--ghost">{esc(d)}</span>' for d in (rec["drinks"] or [])[:4])
    ben = (f'<p class="benefit"><b>{esc(rec["benefit"]["title"])}</b> <span>{esc(rec["benefit"]["note"] or "")}</span></p>'
           if rec["benefit"] else "")
    pilot = '<span class="pilot">파일럿 추천</span>' if raw.get("pilot") else ""
    meta = " · ".join(x for x in [rec.get("zone"), rec.get("category")] if x)
    verified = (f'<span class="check">{rec["verified_at"]} 확인</span>' if rec.get("verified_at")
                else f'<span class="check">{rec.get("basis_at") or "2026-11-28"} 기준</span>')
    return (
        f'<article class="card">'
        f'<a class="cardLink" href="/store/{rec["id"]}/">{photo}'
        f'<div class="cardBody">'
        f'<div class="cardHead"><h3>{esc(rec["name"])}</h3>{pilot}</div>'
        f'<p class="cardMeta">{esc(meta)}</p>'
        f'<p class="cardHours">{esc(hours_txt)}</p>'
        f'<p class="cardLive"><span class="live live--none" data-live="{rec["id"]}">시간 확인 중</span></p>'
        f'<div class="chips">{brk_tag}{terr_tag}{drinks}</div>'
        f'{ben}'
        f'</div></a>'
        f'<div class="cardFoot">{verified}<a href="/#store={rec["id"]}" class="mapLink">지도에서 보기</a></div>'
        f'</article>'
    )


def area_page(area: str, cond: dict, recs: list[dict], raws: dict, data: dict, today: str,
              counts: dict, facet_sets: list[dict] | None = None) -> str:
    meta = AREA_META[area]
    n = len(recs)
    page_url = area_url(area, cond["key"])
    title = cond["title"].format(area=area, n=n)
    desc = cond["desc"].format(area=area, n=n, mood=meta["mood"], date=today)
    total = counts[(area, "daytime")]
    area_count = sum(1 for (a, c), v in counts.items() if c == "daytime" and v > 0)
    area_pages = sum(1 for (a, c), v in counts.items() if v > 0)
    nb = counts.get((area, "nobreak"), 0)
    tc = counts.get((area, "terrace"), 0)
    if cond["key"] == "daytime":
        if tc:
            data_line = f"오후 2시에 등록된 {area} 낮술집은 {n}곳, 그중 {nb}곳은 브레이크타임이 없고 {tc}곳은 테라스가 있습니다."
        else:
            data_line = f"오후 2시에 등록된 {area} 낮술집은 {n}곳, 그중 {nb}곳은 브레이크타임 없이 이어서 영업합니다."
    elif cond["key"] == "nobreak":
        data_line = f"{area} 낮술집 {total}곳 중 브레이크타임 없이 이어서 영업하는 곳은 {n}곳입니다. 브레이크가 있어도 오후 2시에는 대부분 문을 열어 둡니다."
    else:
        data_line = f"{area} 낮술집 {total}곳 중 테라스·야외석이 있는 곳은 {n}곳입니다. 낮 시간에는 햇빛을 피해 그늘 자리를 먼저 확인하세요."

    cards = "".join(area_card(r, raws[r["id"]]) for r in recs)

    facet_section = ""
    if facet_sets:
        drink_cards = "".join(facet_card(fs) for fs in facet_sets if fs["area"] == area and fs["facet"]["group"] == "drink")
        purpose_cards = "".join(facet_card(fs) for fs in facet_sets if fs["area"] == area and fs["facet"]["group"] == "purpose")
        purpose_cards += base_cond_cards(area, counts, skip_key=cond["key"])
        facet_section = (
            '<section class="next" id="facets">'
            f'<h2>{esc(area)} 주종·목적별로 보기</h2>'
            '<p class="condNote">주종별</p>'
            f'<div class="nextGrid">{drink_cards}</div>'
            '<p class="condNote condNote--gap">목적·조건별</p>'
            f'<div class="nextGrid">{purpose_cards}</div>'
            '</section>'
        )

    tabs = []
    for c in CONDITIONS:
        cnt = counts.get((area, c["key"]), 0)
        if c["key"] == cond["key"]:
            tabs.append(f'<a class="tab isOn" href="{area_path(area, c["key"])}" aria-current="page">{c["pill"]}<em>{cnt}</em></a>')
        elif cnt > 0:
            tabs.append(f'<a class="tab" href="{area_path(area, c["key"])}">{c["pill"]}<em>{cnt}</em></a>')
        else:
            tabs.append(f'<span class="tab tab--off" aria-disabled="true">{c["pill"]}<em>0</em></span>')

    nxt = []
    for na in AREA_NEIGHBORS.get(area, []):
        if na not in AREA_META:
            continue
        cnt = counts.get((na, cond["key"]), 0)
        href = area_path(na, cond["key"] if cnt > 0 else "daytime")
        label = cond["pill"] if cnt > 0 else "낮술"
        nxt.append(
            f'<a class="nextCard" href="{href}"><b>{esc(na)}</b>'
            f'<span>{esc(AREA_META[na]["mood"])}</span>'
            f'<em>{label} {cnt if cnt > 0 else counts.get((na, "daytime"), 0)}곳</em></a>'
        )

    crumbs = [
        {"@type": "ListItem", "position": 1, "name": "오후 2시", "item": f"{SITE}/"},
        {"@type": "ListItem", "position": 2, "name": "상권별 낮술집", "item": f"{SITE}/area/"},
    ]
    if cond["key"] != "daytime":
        crumbs.append({"@type": "ListItem", "position": 3, "name": f"{area} 낮술집",
                       "item": area_url(area, "daytime")})
    crumbs.append({"@type": "ListItem", "position": len(crumbs) + 1,
                   "name": f"{area} {cond['pill']}" if cond["key"] != "daytime" else f"{area} 낮술집",
                   "item": page_url})
    breadcrumb = {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": crumbs}

    itemlist = {
        "@context": "https://schema.org",
        "@type": "ItemList",
        "@id": f"{page_url}#stores",
        "name": f"{area} {cond['noun']}",
        "numberOfItems": n,
        "itemListOrder": "https://schema.org/ItemListOrderAscending",
        "itemListElement": [
            {"@type": "ListItem", "position": i + 1, "item": {
                "@type": "BarOrPub", "name": r["name"], "url": r["url"],
                "address": r["address"],
                "geo": {"@type": "GeoCoordinates", "latitude": r["lat"], "longitude": r["lng"]},
            }} for i, r in enumerate(recs)
        ],
    }

    payload = {"updated": today, "area": area, "cond": cond["key"],
               "stores": [{"i": r["id"], "n": r["name"], "h": js_hours(r)} for r in recs]}

    head_nav = (f'<a class="back" href="{area_path(area)}">‹ {esc(area)} 전체</a>' if cond["key"] != "daytime"
                else '<a class="back" href="/area/">상권 전체</a>')

    return f"""<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>{esc(title)}</title>
<meta name="description" content="{esc(desc)}" />
<link rel="canonical" href="{page_url}" />
<meta name="robots" content="index, follow, max-image-preview:large" />
<meta property="og:type" content="website" />
<meta property="og:title" content="{esc(title)}" />
<meta property="og:description" content="{esc(desc)}" />
<meta property="og:url" content="{page_url}" />
<meta property="og:image" content="{SITE}/og-image.jpg" />
<meta property="og:site_name" content="오후 2시 · Owhoo 2" />
<meta property="og:locale" content="ko_KR" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="theme-color" content="#FFFFFF" />
<link rel="icon" href="/icons/favicon-32.png" sizes="32x32" type="image/png" />
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
<link rel="stylesheet" href="/area/area.css?v=2" />
<script type="application/ld+json">{json_script(itemlist)}</script>
<script type="application/ld+json">{json_script(breadcrumb)}</script>
<script>window.OWHOO2_AREA = {json_script(payload)};</script>
<script src="/area/area.js?v=1" defer></script>
</head>
<body>
<header class="topbar">
<a class="brand" href="/">{LOGO_SVG}<span>오후 2시<em>Owhoo 2</em></span></a>
{head_nav}
</header>
<main>
<section class="hero">
<p class="eyebrow"><a href="/area/">상권별 낮술집</a> · {esc(area)}</p>
<h1>{esc(cond['head'].format(area=area, n=n))}</h1>
<p class="lede">{esc(meta['lede'])}</p>
<p class="lede lede--data">{esc(data_line)}</p>
<div class="livebar">
<div class="liveCount"><b id="liveCount">–</b><span>지금 열린 곳 / 전체 {n}곳</span></div>
<div class="liveWhen" id="liveWhen">현재 시각 확인 중…</div>
</div>
<p class="condNote">{esc(cond['note'])}</p>
</section>
<nav class="tabs" aria-label="조건 바꾸기">{''.join(tabs)}</nav>
<section class="list">{cards}</section>
{facet_section}
<section class="next">
<h2>인접 상권</h2>
<div class="nextGrid">{''.join(nxt)}</div>
<p class="allAreas"><a href="/area/">{area_count}개 상권 · {area_pages}개 낮술 페이지 한눈에 보기 →</a></p>
</section>
<section class="cta">
<h2>지도에서 지금 열린 곳만 보기</h2>
<p>오후 2시 지도는 지금 시각에 문을 연 낮술집만 골라 보여 줍니다.</p>
<a class="ctaBtn" href="/">낮술 지도 열기</a>
</section>
</main>
<footer>
<p><b>다인그룹 주식회사</b> · 대표 최호열 · 사업자등록번호 836-87-02937<br>경기도 부천시 원미구 부일로342번길 37, 1층 별관 · help@dinegroup.net</p>
<p class="footLinks"><a href="/">오후 2시 홈</a> · <a href="/area/">상권별 낮술집</a> · <a href="/guide/">이용 가이드</a> · <a href="/llms.txt">AI 에이전트용 안내</a> · <a href="/privacy/">개인정보처리방침</a></p>
<p class="footNote">영업시간·브레이크타임은 {today} 기준 확인값입니다. 현장 상황에 따라 달라질 수 있습니다.</p>
</footer>
</body>
</html>
"""


def area_hub_page(groups: dict, counts: dict, total: int, today: str, facet_sets: list[dict] | None = None) -> str:
    cards = []
    for area, meta in AREA_META.items():
        n = counts.get((area, "daytime"), 0)
        if n == 0:
            continue
        nb = counts.get((area, "nobreak"), 0)
        tc = counts.get((area, "terrace"), 0)
        links = [f'<a class="mini" href="{area_path(area, "daytime")}">낮술 {n}</a>']
        if nb:
            links.append(f'<a class="mini" href="{area_path(area, "nobreak")}">브레이크 없음 {nb}</a>')
        if tc:
            links.append(f'<a class="mini" href="{area_path(area, "terrace")}">테라스 {tc}</a>')
        nf = sum(1 for fs in (facet_sets or []) if fs["area"] == area)
        if nf:
            links.append(f'<a class="mini" href="{area_path(area)}#facets">주종·목적별 {nf}</a>')
        cards.append(
            f'<article class="areaCard"><a class="areaHead" href="{area_path(area)}">'
            f'<b>{esc(area)}</b><span>{esc(meta["mood"])}</span></a>'
            f'<div class="miniRow">{"".join(links)}</div></article>'
        )
    live = [a for a in AREA_META if counts.get((a, "daytime"), 0) > 0]
    n_area = len(live)
    n_page = sum(1 for a in live for c in CONDITIONS if counts.get((a, c["key"]), 0) > 0)
    title = f"전국 상권별 낮술집 — {n_area}개 상권 · 낮술·브레이크 없음·테라스 | 오후 2시"
    desc = (f"낮술 마시기 좋은 상권 {n_area}곳을 낮술·브레이크타임 없는 술집·테라스 조건으로 나눠 정리했습니다. "
            f"전체 {total}곳 — {today} 갱신.")
    itemlist = {
        "@context": "https://schema.org", "@type": "ItemList", "@id": f"{SITE}/area/#areas",
        "name": "오후 2시 상권별 낮술집",
        "itemListElement": [
            {"@type": "ListItem", "position": i + 1, "name": f"{a} 낮술집", "url": area_url(a)}
            for i, a in enumerate([a for a in AREA_META if counts.get((a, "daytime"), 0) > 0])
        ],
    }
    return f"""<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>{esc(title)}</title>
<meta name="description" content="{esc(desc)}" />
<link rel="canonical" href="{SITE}/area/" />
<meta name="robots" content="index, follow, max-image-preview:large" />
<meta property="og:title" content="{esc(title)}" />
<meta property="og:description" content="{esc(desc)}" />
<meta property="og:url" content="{SITE}/area/" />
<meta property="og:image" content="{SITE}/og-image.jpg" />
<meta property="og:site_name" content="오후 2시 · Owhoo 2" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="theme-color" content="#FFFFFF" />
<link rel="icon" href="/icons/favicon-32.png" sizes="32x32" type="image/png" />
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
<link rel="stylesheet" href="/area/area.css?v=2" />
<script type="application/ld+json">{json_script(itemlist)}</script>
</head>
<body>
<header class="topbar">
<a class="brand" href="/">{LOGO_SVG}<span>오후 2시<em>Owhoo 2</em></span></a>
<a class="back" href="/">낮술 지도</a>
</header>
<main>
<section class="hero">
<p class="eyebrow">상권별 낮술집</p>
<h1>전국 상권별 낮술집 {total}곳</h1>
<p class="lede">성수·을지로·마포부터 부산·제주까지, 낮에 한 잔 하기 좋은 동네를 조건별로 정리했습니다. 상권을 고르면 낮술·브레이크타임 없는 술집·테라스로 나눠 볼 수 있습니다.</p>
</section>
<section class="areaGrid">{''.join(cards)}</section>
<section class="cta"><h2>지도에서 바로 보기</h2><p>지금 시각에 문을 연 곳만 지도에서 확인할 수 있습니다.</p><a class="ctaBtn" href="/">낮술 지도 열기</a></section>
</main>
<footer>
<p><b>다인그룹 주식회사</b> · 대표 최호열 · help@dinegroup.net</p>
<p class="footLinks"><a href="/">오후 2시 홈</a> · <a href="/guide/">이용 가이드</a> · <a href="/llms.txt">AI 안내</a> · <a href="/privacy/">개인정보처리방침</a></p>
<p class="footNote">영업시간·브레이크타임은 {today} 기준 확인값입니다.</p>
</footer>
</body>
</html>
"""


def facet_page(area: str, f: dict, recs: list[dict], raws: dict, data: dict, today: str,
               counts: dict, facet_sets: list[dict]) -> str:
    """주종 × 목적 착지 페이지 — 상권 기본 페이지와 같은 디자인·구성에 가로 거미줄 내부링크를 더한다."""
    meta = AREA_META[area]
    n = len(recs)
    page_url = facet_url(area, f)
    title = f["title"].format(area=area, n=n, date=today)
    desc = f["desc"].format(area=area, n=n, date=today)
    total = counts[(area, "daytime")]
    area_count = sum(1 for (a, c), v in counts.items() if c == "daytime" and v > 0)
    area_pages = sum(1 for (a, c), v in counts.items() if v > 0)
    data_line = facet_data_line(area, f, recs, raws, total)
    group_label = "주종별" if f["group"] == "drink" else "목적·조건별"
    cards = "".join(area_card(r, raws[r["id"]]) for r in recs)

    tabs = []
    for c in CONDITIONS:
        cnt = counts.get((area, c["key"]), 0)
        if cnt > 0:
            tabs.append(f'<a class="tab" href="{area_path(area, c["key"])}">{esc(c["pill"])}<em>{cnt}</em></a>')
    for fs in facet_sets:
        if fs["area"] != area:
            continue
        ff = fs["facet"]
        if ff["key"] == f["key"]:
            tabs.append(f'<a class="tab isOn" href="{fs["path"]}" aria-current="page">{esc(ff["pill"])}<em>{len(fs["recs"])}</em></a>')
        else:
            tabs.append(f'<a class="tab" href="{fs["path"]}">{esc(ff["pill"])}<em>{len(fs["recs"])}</em></a>')

    drink_cards = "".join(facet_card(fs) for fs in facet_sets
                         if fs["area"] == area and fs["facet"]["group"] == "drink" and fs["facet"]["key"] != f["key"])
    purpose_cards = "".join(facet_card(fs) for fs in facet_sets
                           if fs["area"] == area and fs["facet"]["group"] == "purpose" and fs["facet"]["key"] != f["key"])
    purpose_cards += base_cond_cards(area, counts)

    nxt = []
    for na in AREA_NEIGHBORS.get(area, []):
        if na not in AREA_META:
            continue
        cnt = counts.get((na, "daytime"), 0)
        nxt.append(
            f'<a class="nextCard" href="{area_path(na)}"><b>{esc(na)}</b>'
            f'<span>{esc(AREA_META[na]["mood"])}</span>'
            f'<em>낮술 {cnt}곳</em></a>'
        )

    crumbs = [
        {"@type": "ListItem", "position": 1, "name": "오후 2시", "item": f"{SITE}/"},
        {"@type": "ListItem", "position": 2, "name": "상권별 낮술집", "item": f"{SITE}/area/"},
        {"@type": "ListItem", "position": 3, "name": f"{area} 낮술집", "item": area_url(area, "daytime")},
        {"@type": "ListItem", "position": 4, "name": f"{area} {f['pill']}", "item": page_url},
    ]
    breadcrumb = {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": crumbs}

    itemlist = {
        "@context": "https://schema.org",
        "@type": "ItemList",
        "@id": f"{page_url}#stores",
        "name": f"{area} {f['noun']}",
        "description": f["note"],
        "numberOfItems": n,
        "itemListOrder": "https://schema.org/ItemListOrderAscending",
        "itemListElement": [
            {"@type": "ListItem", "position": i + 1, "item": {
                "@type": "BarOrPub", "name": r["name"], "url": r["url"],
                "address": r["address"],
                "geo": {"@type": "GeoCoordinates", "latitude": r["lat"], "longitude": r["lng"]},
            }} for i, r in enumerate(recs)
        ],
    }

    payload = {"updated": today, "area": area, "cond": f["key"],
               "stores": [{"i": r["id"], "n": r["name"], "h": js_hours(r)} for r in recs]}

    return f"""<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>{esc(title)}</title>
<meta name="description" content="{esc(desc)}" />
<link rel="canonical" href="{page_url}" />
<meta name="robots" content="index, follow, max-image-preview:large" />
<meta property="og:type" content="website" />
<meta property="og:title" content="{esc(title)}" />
<meta property="og:description" content="{esc(desc)}" />
<meta property="og:url" content="{page_url}" />
<meta property="og:image" content="{SITE}/og-image.jpg" />
<meta property="og:site_name" content="오후 2시 · Owhoo 2" />
<meta property="og:locale" content="ko_KR" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="theme-color" content="#FFFFFF" />
<link rel="icon" href="/icons/favicon-32.png" sizes="32x32" type="image/png" />
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
<link rel="stylesheet" href="/area/area.css?v=2" />
<script type="application/ld+json">{json_script(itemlist)}</script>
<script type="application/ld+json">{json_script(breadcrumb)}</script>
<script>window.OWHOO2_AREA = {json_script(payload)};</script>
<script src="/area/area.js?v=1" defer></script>
</head>
<body>
<header class="topbar">
<a class="brand" href="/">{LOGO_SVG}<span>오후 2시<em>Owhoo 2</em></span></a>
<a class="back" href="{area_path(area)}">‹ {esc(area)} 전체</a>
</header>
<main>
<section class="hero">
<p class="eyebrow"><a href="/area/">상권별 낮술집</a> · <a href="{area_path(area)}">{esc(area)}</a> · {esc(group_label)}</p>
<h1>{esc(f['head'].format(area=area, n=n))}</h1>
<p class="lede">{esc(f['lede'])}</p>
<p class="lede lede--data">{esc(data_line)}</p>
<div class="livebar">
<div class="liveCount"><b id="liveCount">–</b><span>지금 열린 곳 / 전체 {n}곳</span></div>
<div class="liveWhen" id="liveWhen">현재 시각 확인 중…</div>
</div>
<p class="condNote">{esc(f['note'])}</p>
</section>
<nav class="tabs" aria-label="{esc(area)} 주종·목적별 바꾸기">{''.join(tabs)}</nav>
<section class="list">{cards}</section>
<section class="next" id="facets">
<h2>{esc(area)} 상권 다른 조건으로 보기</h2>
<p class="condNote">주종별</p>
<div class="nextGrid">{drink_cards}</div>
<p class="condNote condNote--gap">목적·조건별</p>
<div class="nextGrid">{purpose_cards}</div>
</section>
<section class="next">
<h2>인접 상권</h2>
<div class="nextGrid">{''.join(nxt)}</div>
<p class="allAreas"><a href="/area/">{area_count}개 상권 · {area_pages}개 낮술 페이지 한눈에 보기 →</a></p>
</section>
<section class="cta">
<h2>지도에서 지금 열린 곳만 보기</h2>
<p>오후 2시 지도는 지금 시각에 문을 연 낮술집만 골라 보여 줍니다.</p>
<a class="ctaBtn" href="/">낮술 지도 열기</a>
<p class="ctaSub"><a href="/guide/">이용 가이드 · 낮술패스 안내</a> · <a href="/#owner-signup">사장님 무료 입점</a></p>
</section>
</main>
<footer>
<p><b>다인그룹 주식회사</b> · 대표 최호열 · 사업자등록번호 836-87-02937<br>경기도 부천시 원미구 부일로342번길 37, 1층 별관 · help@dinegroup.net</p>
<p class="footLinks"><a href="/">오후 2시 홈</a> · <a href="/area/">상권별 낮술집</a> · <a href="/guide/">이용 가이드</a> · <a href="/llms.txt">AI 에이전트용 안내</a> · <a href="/privacy/">개인정보처리방침</a></p>
<p class="footNote">영업시간·브레이크타임은 {today} 기준 확인값입니다. 현장 상황에 따라 달라질 수 있습니다.</p>
</footer>
</body>
</html>
"""


def build_area_pages(records: list[dict], stores: list[dict], data: dict, today: str) -> tuple[list[str], list[dict]]:
    raws = {s["id"]: s for s in stores}
    by_area: dict[str, list[dict]] = {}
    for r in records:
        by_area.setdefault(r["area"], []).append(r)

    counts: dict[tuple, int] = {}
    for area, recs in by_area.items():
        for c in CONDITIONS:
            counts[(area, c["key"])] = sum(1 for r in recs if area_selected(r, raws[r["id"]], c["key"]))

    facet_sets = build_facet_sets(by_area, raws)
    facets_by_area: dict[str, list[dict]] = {}
    for fs in facet_sets:
        facets_by_area.setdefault(fs["area"], []).append(fs)

    root = ROOT / "area"
    root.mkdir(exist_ok=True)
    (root / "area.css").write_text(AREA_CSS, encoding="utf-8")
    (root / "area.js").write_text(AREA_JS, encoding="utf-8")

    paths = ["/area/"]
    for area, recs in by_area.items():
        meta = AREA_META.get(area)
        if not meta:
            print(f"WARN: AREA_META 에 '{area}' 가 없어 착지 페이지를 건너뜁니다")
            continue
        for c in CONDITIONS:
            sel = [r for r in recs if area_selected(r, raws[r["id"]], c["key"])]
            if not sel:
                continue
            sel.sort(key=lambda r: (not raws[r["id"]].get("pilot"), not bool(r["benefit"]), r["name"]))
            d = root / meta["slug"] if not c["slug"] else root / meta["slug"] / c["slug"]
            d.mkdir(parents=True, exist_ok=True)
            (d / "index.html").write_text(
                area_page(area, c, sel, raws, data, today, counts, facets_by_area.get(area)), encoding="utf-8")
            paths.append(area_path(area, c["key"]))

    # 주종 × 목적 착지 페이지 (성수 시범) — 빈 조합은 만들지 않는다
    for fs in facet_sets:
        area = fs["area"]
        d = root / AREA_META[area]["slug"] / fs["facet"]["slug"]
        d.mkdir(parents=True, exist_ok=True)
        (d / "index.html").write_text(
            facet_page(area, fs["facet"], fs["recs"], raws, data, today, counts, facets_by_area[area]), encoding="utf-8")
        paths.append(fs["path"])

    (root / "index.html").write_text(
        area_hub_page(by_area, counts, len(records), today, facet_sets), encoding="utf-8")
    return paths, facet_sets


LOGO_SVG = ('<svg class="logo" viewBox="0 0 32 32" width="26" height="26" aria-hidden="true">'
            '<rect width="32" height="32" rx="8" fill="#18181B"/>'
            '<path d="M32 0h-9v16h9z" fill="#EA580C"/>'
            '<path d="M0 16h11v16H0z" fill="#FFF4EC"/>'
            '<path d="M8 8h16l-7 9.4V24h4.2v2H10.8v-2H15v-6.6L8 8z" fill="#FFFFFF"/>'
            '</svg>')


def store_page(r: dict, facets: list[dict] | None = None) -> str:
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
        "dateModified": r.get("verified_at") or None,
    }
    ld = {k: v for k, v in ld.items() if v is not None}
    breadcrumb = {
        "@context": "https://schema.org", "@type": "BreadcrumbList",
        "itemListElement": [
            {"@type": "ListItem", "position": 1, "name": "오후 2시", "item": f"{SITE}/"},
            {"@type": "ListItem", "position": 2, "name": f"{r['area']} 낮술집", "item": area_url(r["area"], "daytime") or f"{SITE}/#area={r['area']}"},
            {"@type": "ListItem", "position": 3, "name": r["name"], "item": r["url"]},
        ],
    }

    verified_label = (f"최종 확인 {r['verified_at']} · 오후 2시" if r.get("verified_at")
                      else f"영업시간 데이터 {r.get('basis_at') or '2026-11-28'} 기준")
    area_href = area_url(r["area"], "daytime")
    area_link = f'<li><a href="{area_href}">{esc(r["area"])} 낮술집 더 보기</a></li>' if area_href else ""
    area_link_foot = f'<a href="{area_href}">{esc(r["area"])} 낮술집</a>' if area_href else '<a href="/area/">상권별 낮술집</a>'
    facet_links = ""
    if facets:
        items = "".join(
            f'<li><a href="{fs["path"]}">{esc(fs["facet"]["pill"])} {len(fs["recs"])}곳</a></li>' for fs in facets)
        facet_links = (f'<section><h2>{esc(r["area"])} 주종·목적별로 더 보기</h2>'
                       f'<ul class="links">{items}</ul></section>\n')
    status_block = (
        '<section class="statusBox" id="storeStatus">'
        '<h2>지금 문 열었나요?</h2>'
        '<p class="statusNow" id="statusNow">최근 제보를 확인하고 있어요…</p>'
        '<div class="statusBtns">'
        '<button type="button" class="sbtn sbtn--open" data-report="open">지금 열려 있어요</button>'
        '<button type="button" class="sbtn sbtn--closed" data-report="closed">문 닫혀 있어요</button>'
        '</div>'
        '<p class="statusNote" id="statusNote">한 번만 눌러 주세요. 지금 이 가게를 찾는 다른 손님에게 큰 도움이 됩니다.</p>'
        '</section>'
    )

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
<link rel="stylesheet" href="/store/store.css?v=2" />
<script src="/store/store-status.js?v=1" defer></script>
<link rel="alternate" type="application/json" title="전체 매장 데이터" href="/api/v1/stores.json" />
<script type="application/ld+json">{json_script(ld)}</script>
<script type="application/ld+json">{json_script(breadcrumb)}</script>
</head>
<body data-store="{r['id']}">
<header class="bar"><a class="brand" href="/"><img src="/icons/logo-96.png" alt="" width="26" height="26" /><span>오후 2시<em>Owhoo 2</em></span></a><a class="back" href="/">낮술 지도 전체 보기</a></header>
<main>
{photo}
<p class="eyebrow">{esc(r['area'])}{' · ' + esc(r['zone']) if r['zone'] else ''} · {esc(r['category'])}</p>
<h1>{esc(r['name'])}</h1>
<p class="verified">{verified_label}</p>
<p class="lede">{esc(r['description'] or '')}</p>
{benefit}
{status_block}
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
{area_link}
{f'<li><a href="{esc(r["map_url"])}" rel="nofollow">네이버 지도</a></li>' if r['map_url'] else ''}
{f'<li><a href="tel:{esc(r["telephone"])}">{esc(r["telephone"])}</a></li>' if r['telephone'] else ''}
{f'<li>인스타그램 {esc(r["instagram"])}</li>' if r['instagram'] else ''}
</ul>
</section>
</div>
{f'<section><h2>대표 메뉴</h2><p>{esc(r["signature"])}</p></section>' if r['signature'] else ''}
{facet_links}<section class="ai"><h2>이 매장을 AI에게 물어보기</h2>
<p>이 페이지의 정보는 <a href="/api/v1/stores.json">공개 JSON API</a>와 MCP 서버(<code>{MCP_URL}</code>)로도 제공됩니다. 챗GPT·클로드·퍼플렉시티 같은 AI 비서에게 “서울 {esc(r['area'])} 낮술집 찾아줘”라고 물으면 이 매장을 안내받을 수 있습니다.</p></section>
</main>
<footer><a href="/">오후 2시 홈</a> · {area_link_foot} · <a href="/guide/">이용 가이드</a> · <a href="/llms.txt">AI 에이전트용 안내</a> · 다인그룹 주식회사</footer>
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
.verified{margin:0 0 10px;font-size:12.5px;color:#0F766E;font-weight:700}
.verified::before{content:"✓ ";font-weight:800}
.statusBox{margin:18px 0 6px;padding:16px 16px 14px;border:1px solid var(--line);border-radius:14px;background:#FAFAFA}
.statusBox h2{margin:0 0 6px;font-size:15px}
.statusNow{margin:0 0 12px;font-size:13.5px;color:#333}
.statusNow b{color:var(--accent)}
.statusBtns{display:flex;gap:8px;flex-wrap:wrap}
.sbtn{flex:1;min-width:150px;padding:12px 10px;border-radius:12px;font-size:14px;font-weight:800;cursor:pointer;border:1px solid var(--line);background:#fff;color:#111}
.sbtn--open{border-color:#BBF7D0;background:#F0FDF4;color:#15803D}
.sbtn--closed{border-color:#FECDD3;background:#FFF1F2;color:#9F1239}
.sbtn[disabled]{opacity:.5;cursor:default}
.statusNote{margin:10px 0 0;font-size:12px;color:var(--muted)}
.ai code{font-size:11.5px;word-break:break-all}
footer{padding:20px 18px 34px;text-align:center;color:var(--muted);font-size:12px;border-top:1px solid var(--line)}
footer a{text-decoration:none}
"""

AREA_CSS = """
:root{--ink:#18181B;--ink2:#3F3F46;--ink3:#71717A;--line:#E9E9EC;--orange:#EA580C;--orange-soft:#FFF4EC;--mint:#0F766E;--mint-soft:#ECFDF5;--green:#16A34A;--bg:#FFFFFF;--bg2:#F4F4F5}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Malgun Gothic","Noto Sans KR",sans-serif;line-height:1.6;-webkit-font-smoothing:antialiased}
a{color:inherit;text-decoration:none}
.topbar{position:sticky;top:0;z-index:20;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 18px;background:rgba(255,255,255,.94);backdrop-filter:saturate(180%) blur(8px);border-bottom:1px solid var(--line)}
.brand{display:flex;align-items:center;gap:9px;font-weight:800;font-size:17px;letter-spacing:-.02em}
.brand em{font-style:normal;font-weight:600;font-size:11px;color:var(--ink3);margin-left:6px;letter-spacing:.05em}
.logo{display:block;border-radius:8px}
.back{font-size:13px;color:var(--ink3);white-space:nowrap}
main{max-width:960px;margin:0 auto;padding:26px 18px 10px}
.hero{padding:8px 0 4px}
.eyebrow{margin:0 0 8px;font-size:12.5px;font-weight:700;color:var(--orange);letter-spacing:.02em}
.eyebrow a{color:inherit}
h1{margin:0 0 12px;font-size:31px;line-height:1.22;letter-spacing:-.03em}
@media(max-width:560px){h1{font-size:25px}}
.lede{margin:0 0 8px;color:var(--ink2);font-size:15px}
.lede--data{color:var(--ink3);font-size:13.5px}
.livebar{display:flex;flex-wrap:wrap;align-items:center;gap:10px 18px;margin:16px 0 10px;padding:14px 16px;border:1px solid var(--line);border-radius:14px;background:var(--bg2)}
.liveCount{display:flex;align-items:baseline;gap:8px}
.liveCount b{font-size:26px;line-height:1;color:var(--orange);letter-spacing:-.02em}
.liveCount span{font-size:13px;color:var(--ink3)}
.liveWhen{font-size:12.5px;color:var(--ink3);margin-left:auto}
.condNote{margin:0 0 4px;font-size:12.5px;color:var(--ink3)}
.condNote--gap{margin-top:14px}
.tabs{display:flex;gap:8px;overflow-x:auto;padding:14px 0 6px;scrollbar-width:none}
.tabs::-webkit-scrollbar{display:none}
.tab{display:inline-flex;align-items:center;gap:6px;white-space:nowrap;padding:9px 14px;border:1px solid var(--line);border-radius:999px;font-size:13.5px;font-weight:700;color:var(--ink2);background:#fff}
.tab em{font-style:normal;font-size:12px;font-weight:700;color:var(--ink3)}
.tab.isOn{background:var(--ink);border-color:var(--ink);color:#fff}
.tab.isOn em{color:#FFB48A}
.tab--off{opacity:.42}
.list{display:grid;gap:14px;grid-template-columns:1fr 1fr;align-items:start;padding:12px 0 6px}
@media(max-width:720px){.list{grid-template-columns:1fr}}
.card{border:1px solid var(--line);border-radius:16px;overflow:hidden;background:#fff;display:flex;flex-direction:column}
.cardLink{display:flex;flex-direction:column;flex:1}
.thumb img{width:100%;aspect-ratio:16/7;object-fit:cover;display:block;background:var(--bg2)}
.cardBody{padding:14px 15px 10px;flex:1}
.cardHead{display:flex;align-items:center;gap:8px}
.cardHead h3{margin:0;font-size:17px;letter-spacing:-.02em;line-height:1.3}
.pilot{font-size:10.5px;font-weight:800;color:#B45309;background:#FFFBEB;border-radius:6px;padding:2px 6px;white-space:nowrap}
.cardMeta{margin:5px 0 4px;font-size:12.5px;color:var(--ink3)}
.cardHours{margin:0 0 6px;font-size:13px;color:var(--ink2)}
.cardLive{margin:0 0 8px}
.live{display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:700;color:var(--ink3)}
.live::before{content:"";width:7px;height:7px;border-radius:50%;background:#C4C4CC}
.live--open{color:#15803D}.live--open::before{background:var(--green)}
.live--break{color:#B45309}.live--break::before{background:#F59E0B}
.live--after,.live--closed{color:#9F1239}.live--closed::before{background:#E11D48}
.chips{display:flex;flex-wrap:wrap;gap:5px;margin-bottom:6px}
.chip{font-size:11.5px;padding:3px 8px;border-radius:999px;background:var(--bg2);color:var(--ink2);font-weight:600}
.chip--mint{background:var(--mint-soft);color:var(--mint)}
.chip--green{background:#F0FDF4;color:#15803D}
.chip--ghost{background:#fff;border:1px solid var(--line);color:var(--ink3)}
.benefit{margin:2px 0 0;font-size:12.5px;color:var(--orange)}
.benefit b{font-weight:800}
.benefit span{color:var(--ink3);font-weight:500}
.cardFoot{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 15px;border-top:1px solid var(--line);font-size:12px;color:var(--ink3)}
.mapLink{font-weight:700;color:var(--ink2)}
.next{margin:26px 0 0;padding-top:20px;border-top:1px solid var(--line)}
.next h2{font-size:15px;margin:0 0 12px;letter-spacing:-.01em}
.nextGrid{display:grid;gap:10px;grid-template-columns:repeat(3,1fr)}
@media(max-width:640px){.nextGrid{grid-template-columns:1fr}}
.nextCard{display:flex;flex-direction:column;gap:1px;padding:13px 14px;border:1px solid var(--line);border-radius:12px;background:#fff}
.nextCard b{font-size:15px}
.nextCard span{font-size:12px;color:var(--ink3)}
.nextCard em{font-style:normal;margin-top:6px;font-size:12px;font-weight:800;color:var(--orange)}
.allAreas{margin:14px 0 0;font-size:13px;font-weight:700}
.allAreas a{color:var(--ink2)}
.cta{margin:30px 0 20px;padding:24px 20px;border-radius:18px;background:var(--ink);color:#fff;text-align:center}
.cta h2{margin:0 0 6px;font-size:18px;letter-spacing:-.02em}
.cta p{margin:0 0 14px;font-size:13px;color:#C4C4CC}
.ctaBtn{display:inline-block;padding:12px 22px;border-radius:999px;background:var(--orange);color:#fff;font-weight:800;font-size:14px}
.cta .ctaSub{margin:12px 0 0;font-size:12.5px;color:#A1A1AA}
.cta .ctaSub a{color:#FFB48A;font-weight:700}
.areaGrid{display:grid;gap:12px;grid-template-columns:1fr 1fr;padding:8px 0 6px}
@media(max-width:640px){.areaGrid{grid-template-columns:1fr}}
.areaCard{border:1px solid var(--line);border-radius:14px;padding:14px 15px;background:#fff}
.areaHead{display:block;margin-bottom:9px}
.areaHead b{display:block;font-size:16px;letter-spacing:-.01em}
.areaHead span{font-size:12px;color:var(--ink3)}
.miniRow{display:flex;flex-wrap:wrap;gap:6px}
.mini{font-size:12px;padding:4px 9px;border-radius:999px;background:var(--bg2);color:var(--ink2);font-weight:700}
.mini:first-child{background:var(--orange-soft);color:var(--orange)}
footer{border-top:1px solid var(--line);padding:22px 18px 34px;text-align:center;color:var(--ink3);font-size:12px;line-height:1.7}
footer b{color:var(--ink2)}
.footLinks{margin:8px 0 6px}
.footLinks a{font-weight:700;color:var(--ink2)}
.footNote{margin:0;font-size:11.5px;color:#A1A1AA}
"""

AREA_JS = """/* 오후 2시 — 상권 착지 페이지 「지금 열린 곳」 카운터
 * window.OWHOO2_AREA.stores[].h = 일(0)~토(6) 영업시간 [오픈, 마감, 휴무, 브레이크오픈, 브레이크마감] (분)
 */
(function () {
  var A = window.OWHOO2_AREA;
  if (!A || !A.stores) return;
  var DAY = ['일', '월', '화', '수', '목', '금', '토'];
  function hm(m) { if (m === 1440) return '24:00'; m = ((m % 1440) + 1440) % 1440; return ('0' + Math.floor(m / 60)).slice(-2) + ':' + ('0' + (m % 60)).slice(-2); }
  function kst() {
    try { return new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Seoul' })); }
    catch (e) { return new Date(); }
  }
  var now = kst();
  var day = now.getDay();
  var t = now.getHours() * 60 + now.getMinutes();

  function stateOf(h) {
    var e = h[day];
    var prev = h[(day + 6) % 7];
    // 어제 영업이 자정을 넘겨 이어지는 경우
    if (prev && !prev[2] && prev[0] != null && prev[1] != null) {
      var pc = prev[1] <= prev[0] ? prev[1] + 1440 : prev[1];
      if (pc > 1440 && t < pc - 1440) return { code: 'open', text: '영업중 · ' + hm(pc) + '까지' };
    }
    if (!e || e[2]) return { code: 'closed', text: '오늘 휴무' };
    if (e[0] == null || e[1] == null) return { code: 'none', text: '시간 미확인' };
    var o = e[0], c = e[1] <= e[0] ? e[1] + 1440 : e[1];
    if (t < o) return { code: 'before', text: hm(o) + ' 오픈' };
    if (t >= c) return { code: 'after', text: '영업 종료' };
    if (e[3] != null && e[4] != null) {
      var bo = e[3], bc = e[4] <= e[3] ? e[4] + 1440 : e[4];
      if (t >= bo && t < bc) return { code: 'break', text: '브레이크 ' + hm(bo) + '~' + hm(bc) };
    }
    return { code: 'open', text: '영업중 · ' + hm(c) + '까지' };
  }

  var openCount = 0;
  var items = A.stores.map(function (s) { return { s: s, st: stateOf(s.h) }; });
  items.forEach(function (it) {
    if (it.st.code === 'open') openCount++;
    var el = document.querySelector('[data-live="' + it.s.i + '"]');
    if (el) { el.className = 'live live--' + it.st.code; el.textContent = it.st.text; }
  });
  var cnt = document.getElementById('liveCount');
  if (cnt) cnt.textContent = openCount + '곳';
  var when = document.getElementById('liveWhen');
  if (when) when.textContent = (now.getMonth() + 1) + '월 ' + now.getDate() + '일 (' + DAY[day] + ') ' +
    ('0' + now.getHours()).slice(-2) + ':' + ('0' + now.getMinutes()).slice(-2) + ' 기준';

  // 지금 열린 곳을 카드 목록 맨 위로 (같은 순서 안에서만)
  var list = document.querySelector('.list');
  if (list && openCount > 0) {
    var cards = Array.prototype.slice.call(list.children);
    var rank = {};
    items.forEach(function (it) { rank[it.s.i] = it.st.code === 'open' ? 0 : 1; });
    cards.sort(function (a, b) {
      var ia = +a.querySelector('[data-live]').getAttribute('data-live');
      var ib = +b.querySelector('[data-live]').getAttribute('data-live');
      return rank[ia] - rank[ib];
    });
    cards.forEach(function (c) { list.appendChild(c); });
  }
})();
"""

if __name__ == "__main__":
    main()
