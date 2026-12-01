/* 오후 2시 v2 — 다국어(ko/en/ja/zh) 지원
 * · 첫 접속: navigator.language 자동 감지 (en*→en, ja*→ja, zh*→zh, 그 외 ko)
 * · 사용자가 고른 언어는 localStorage 'owhoo2.lang' 에 저장
 * · 매장명·주소는 길찾기용 원문(한국어) 유지, UI·카테고리·주종만 번역
 */
export const LANGS = [
  { code: 'ko', label: 'KO', name: '한국어' },
  { code: 'en', label: 'EN', name: 'English' },
  { code: 'ja', label: 'JA', name: '日本語' },
  { code: 'zh', label: 'ZH', name: '中文' },
];
const CODES = LANGS.map((l) => l.code);

const DICT = {
  ko: {
    'app.title': '오후 2시 · Owhoo 2 — 지금 열려 있는 낮술집',
    'app.slogan': '여유, 한가, 자유의 최고 기준은 낮술',
    'app.nameEn': 'Owhoo 2',
    'meta.description': '여유, 한가, 자유의 최고 기준은 낮술. 오후 2시에 진짜 열려 있는 전국 17개 상권 — 성수·을지로·마포·강남·용산·분당·일산·송도·부산·대구·대전·광주·전주·강릉·제주 — 낮술집을 지도에서 확인하고, 낮술패스 쿠폰을 받아보세요.',
    'unit.places': '{n}곳',
    'search.placeholder': '매장명 · 안주 · 주종으로 찾기',
    'search.aria': '매장 검색',
    'search.clear': '검색어 지우기',
    'mode.now': '지금',
    'mode.sim': '오후 2시',
    'mode.basisLoading': '기준 불러오는 중',
    'mode.demo': '데모',
    'mode.tablist': '기준 시각',
    'area.all': '전체',
    'area.성수': '성수', 'area.을지로': '을지로', 'area.마포': '마포', 'area.안양': '안양', 'area.수원': '수원',
    'zone.범계': '범계', 'zone.평촌': '평촌', 'zone.인덕원': '인덕원', 'zone.안양1번가': '안양1번가', 'zone.관양': '관양',
    'zone.수원역': '수원역', 'zone.행궁동': '행궁동', 'zone.인계동': '인계동', 'zone.광교': '광교',
    'zone.유성': '유성', 'zone.탄방동': '탄방동',
    'areaShort.강남·잠실': '강남', 'areaShort.용산·종로': '용산', 'areaShort.분당·판교': '분당', 'areaShort.일산·파주': '일산', 'areaShort.인천·송도': '인천', 'areaShort.대전·세종': '대전', 'areaShort.광주·전주': '광주',
    'region.서울': '서울', 'region.수도권': '수도권', 'region.충청': '충청', 'region.영남': '영남', 'region.호남': '호남', 'region.강원': '강원', 'region.제주': '제주',
    'area.강남·잠실': '강남·잠실', 'area.용산·종로': '용산·종로', 'area.분당·판교': '분당·판교', 'area.일산·파주': '일산·파주', 'area.인천·송도': '인천·송도', 'area.동탄': '동탄', 'area.부산': '부산', 'area.대구': '대구', 'area.대전·세종': '대전·세종', 'area.광주·전주': '광주·전주', 'area.강원': '강원', 'area.제주': '제주',
    'zone.강남역': '강남역', 'zone.대치': '대치', 'zone.신사·가로수길': '신사·가로수길', 'zone.역삼': '역삼', 'zone.잠실·석촌': '잠실·석촌', 'zone.강릉': '강릉', 'zone.속초': '속초', 'zone.광주 동명동': '광주 동명동', 'zone.전주 객리단길': '전주 객리단길', 'zone.전주 한옥마을': '전주 한옥마을', 'zone.동성로': '동성로', 'zone.들안길': '들안길', 'zone.수성못': '수성못', 'zone.둔산동': '둔산동', 'zone.세종': '세종', 'zone.동탄 반송': '동탄 반송', 'zone.동탄 호수공원': '동탄 호수공원', 'zone.동탄역': '동탄역', 'zone.광안리': '광안리', 'zone.전포': '전포', 'zone.해운대': '해운대', 'zone.서현': '서현', 'zone.정자동': '정자동', 'zone.판교': '판교', 'zone.서촌': '서촌', 'zone.한남': '한남', 'zone.해방촌': '해방촌', 'zone.광장시장': '광장시장', 'zone.종로4가': '종로4가', 'zone.종로5가': '종로5가', 'zone.부평': '부평', 'zone.송도': '송도', 'zone.인천 남동': '인천 남동', 'zone.일산 대화': '일산 대화', 'zone.일산 라페스타': '일산 라페스타', 'zone.일산 장항': '일산 장항', 'zone.일산 주엽': '일산 주엽', 'zone.파주 운정': '파주 운정', 'zone.서귀포': '서귀포', 'zone.애월': '애월', 'zone.함덕': '함덕',
    'chip.open': '지금 영업중', 'chip.nobreak': '브레이크 없음', 'chip.terrace': '테라스', 'chip.clear': '전체 해제',
    'chip.areaAria': '권역 선택', 'chip.quickAria': '빠른 필터',
    'filter.title': '필터', 'filter.sub': '지금 열려 있는 곳만 골라보세요',
    'filter.status': '영업 상태', 'filter.drinks': '주종', 'filter.areas': '권역',
    'filter.open': '지금 영업중', 'filter.nobreak': '브레이크타임 없음', 'filter.terrace': '테라스·야외석',
    'filter.reset': '초기화', 'filter.view': '결과 보기',
    'bottom.list': '낮술집 목록', 'bottom.filter': '필터',
    'bottom.nowOpen': '{when} 영업 {n}곳', 'bottom.noOpen': '{when} 영업 없음',
    'list.title': '낮술집 목록', 'list.empty': '조건에 맞는 낮술집이 없어요.', 'list.emptyHint': '필터를 줄이거나 다른 권역을 골라보세요.',
    'status.open': '영업중', 'status.break': '브레이크', 'status.after': '영업종료', 'status.dayoff': '휴무',
    'status.before': '{time} 오픈', 'status.openNow': '{when} 영업중', 'status.until': '{time}까지',
    'status.breakRange': '브레이크 {from}~{to}', 'status.todayClosed': '오늘 휴무', 'status.prevDay': '전일 영업',
    'status.regClosed': '정기휴무', 'status.closedToday': '오늘 영업 종료',
    'rail.all': '전체', 'rail.loc': '현위치', 'rail.moveTo': '{area}로 이동', 'rail.current': '현재 위치로 이동', 'rail.aria': '권역 바로가기',
    'locAsk.title': '인근 위치를 확인할까요?',
    'locAsk.desc': '지금 계신 곳 근처의 낮술집을 가까운 순으로 보여드릴게요.',
    'locAsk.yes': '내 주변 보기', 'locAsk.no': '괜찮아요',
    'chip.near': '내 주변', 'bottom.near': '내 주변 가까운 순', 'list.near': '내 주변 가까운 순',
    'detail.hours': '영업시간', 'detail.break': '브레이크', 'detail.terrace': '테라스', 'detail.address': '주소',
    'detail.contact': '연락', 'detail.signature': '시그니처', 'detail.point': '낮술 포인트',
    'detail.copy': '복사', 'detail.copied': '주소를 복사했어요', 'detail.noPhone': '전화번호 없음',
    'detail.terraceYes': '있음 · 야외석 운영', 'detail.terraceSome': '일부·조건부', 'detail.terraceNo': '없음',
    'detail.breakNone': '없음 · 낮술 내내 이용 가능', 'detail.verified': '{date} 영업시간 확인',
    'detail.recommended': '★ 오후2시 추천 매장', 'detail.passPartner': '낮술패스 제휴',
    'detail.dir.kakao': '카카오맵', 'detail.dir.naver': '네이버맵', 'detail.dir.call': '전화', 'detail.dir.share': '공유',
    'detail.foot': '영업시간·브레이크는 매장 사정에 따라 달라질 수 있어요. 방문 전 전화 확인을 권합니다.',
    'detail.passFoot': '낮술패스는 1인 1매, 매장당 1장이며 발급 후 {days}일간 사용할 수 있습니다.',
    'detail.close': '닫기', 'detail.aria': '매장 상세',
    'detail.hoursSummary': '영업시간 {hours}', 'detail.breakSummary': '브레이크 {time}', 'detail.noBreak': '브레이크 없음',
    'detail.title': '오후 2시 낮술집',
    'pass.title': '내 낮술패스', 'pass.sub': '받은 쿠폰을 매장에서 바로 사용하세요',
    'pass.available': '사용 가능', 'pass.past': '지난 쿠폰',
    'pass.emptyNone': '지금은 사용 가능한 낮술패스가 없어요.', 'pass.emptyNoneHint': '지도에서 ★ 오후2시 추천 매장을 열면 새 쿠폰을 받을 수 있어요.',
    'pass.emptyNo': '아직 받은 낮술패스가 없어요.', 'pass.emptyNoHint': '지도에서 ★ 오후2시 추천 매장을 열고 낮술패스를 받아보세요.',
    'pass.guideTitle': '낮술패스 사용 방법',
    'pass.guide1': '쿠폰 받기 — 지도에서 ★ 오후2시 추천 매장을 열고 받아요.',
    'pass.guide2': '매장에서 코드 제시 — 점주님께 OW2-XXXXXX 번호를 보여주세요.',
    'pass.guide3': '점주 PIN 입력 — 점주님이 4자리 PIN을 넣으면 사용 완료로 기록됩니다.',
    'pass.guideNote': '쿠폰 1장은 매장당 1회, 발급 후 {days}일간 사용할 수 있어요.',
    'pass.ownerLink': '점주이신가요? 매장 코드로 사용 처리 →',
    'pass.getBtn': '이 매장 낮술패스 받기', 'pass.issued': '낮술패스 발급됨',
    'pass.showCode': '점주님께 이 번호를 보여주고 사용 처리를 눌러주세요', 'pass.use': '사용 처리',
    'pass.expired': '만료', 'pass.today': '오늘까지', 'pass.dday': 'D-{n}',
    'pass.usedAt': '{date} {time} 사용', 'pass.issuedAt': '{date} 발급',
    'pass.code': 'COUPON CODE', 'pass.showOwner': '점주님께 번호를 보여주세요', 'pass.useDone': '사용완료',
    'pass.loginTitle': '낮술패스를 받아보세요',
    'pass.loginDesc': '카카오로 시작하면 받은 쿠폰이 보관되고, 매장에서 4자리 PIN으로 바로 사용할 수 있어요.',
    'pass.loginTitle2': '로그인하고 낮술패스를 모아보세요',
    'pass.loginDesc2': '오후 2시 제휴 매장에서 쓸 수 있는 웰컴 쿠폰을 매장당 1장씩 받을 수 있어요. 사용 이력도 여기에 쌓입니다.',
    'pass.demoStart': '데모로 시작하기', 'pass.kakaoStart': '카카오로 시작하기', 'pass.later': '나중에 할게요',
    'pass.loginNoteDemo': '지금은 데모 모드예요. 실제 카카오 로그인·DB 대신 이 기기에만 저장되며, 매장 확인용 데모 PIN은 {pin} 입니다.',
    'pass.loginNoteKakao': '카카오 계정으로 로그인하면 닉네임만 가져옵니다.',
    'pass.startDemo': '데모 계정으로 시작했어요',
    'pass.ownerTitle': '점주용 사용 처리', 'pass.ownerDesc': '손님이 보여준 쿠폰 번호와 매장 PIN을 입력하면 사용 완료로 기록됩니다.',
    'pass.ownerCode': '쿠폰 번호', 'pass.ownerNext': 'PIN 입력',
    'pass.ownerNoteDemo': '데모 모드에서는 이 기기에서 발급한 쿠폰만 사용 처리할 수 있고, PIN은 {pin}입니다.',
    'pass.ownerNote': '쿠폰은 1회만 사용 처리됩니다. PIN 5회 오류 시 잠깁니다.',
    'pass.pinTitle': '점주 확인',
    'pass.pinDescSelf': '점주님께 화면을 건네고 PIN 4자리를 입력해 주세요.',
    'pass.pinDescOwner': '쿠폰 번호를 확인했어요. 매장 PIN 4자리를 입력해 주세요.',
    'pass.pinOwnerUse': '점주용 사용 처리', 'pass.pinCancel': '취소',
    'pass.pinDemo': '데모 모드 · 매장 확인용 PIN은 {pin} 입니다.',
    'pass.pinFoot': 'PIN은 매장 점주만 알고 있습니다. {n}회 틀리면 잠깁니다.',
    'pass.pinChecking': '확인 중…', 'pass.pinWrong': 'PIN이 맞지 않아요.',
    'pass.pinSuccess': '사용 완료!', 'pass.pinSuccessDesc': '{store}에서 낮술패스를 사용했어요. 맛있는 낮술 되세요 🍶',
    'pass.receiptNo': '쿠폰 번호', 'pass.receiptBenefit': '혜택', 'pass.receiptTime': '사용 시각', 'pass.confirm': '확인',
    'pass.justNow': '방금', 'pass.attemptsLeft': '({n}회 남음)', 'pass.issueFail': '쿠폰 발급에 실패했어요: {msg}',
    'pass.reused': '이미 받은 낮술패스가 있어요', 'pass.newIssued': '낮술패스가 발급됐어요 🎟️',
    'pass.loadFail': '쿠폰함을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.',
    'info.title': '오후 2시', 'info.backend': '백엔드', 'info.login': '로그인', 'info.map': '지도', 'info.data': '매장 데이터',
    'info.demoLocal': '데모 (localStorage)', 'info.supabase': 'Supabase 연결됨', 'info.demoLogin': '데모 로그인', 'info.kakaoLogin': '카카오 로그인',
    'info.osm': 'OSM (키 불필요)', 'info.carto': 'CartoDB', 'info.kakaoMap': '카카오 지도',
    'info.ownerBtn': '점주용 사용 처리', 'info.settings': '연결 설정', 'info.logout': '로그아웃', 'info.close': '닫기',
    'info.source': '데이터 출처: 낮술매장 마스터DB · 좌표 카카오 지오코딩',
    'info.count': '{n}곳 · v{version}', 'info.dataCount': '{n}곳 · 2026.11',
    'settings.title': '연결 설정', 'settings.desc': '값을 비우면 데모 모드로 동작합니다. anon key는 공개용 키라 앱에 넣어도 됩니다.',
    'settings.supabaseUrl': 'Supabase URL', 'settings.anonKey': 'Supabase anon key', 'settings.kakaoKey': '카카오 JavaScript 키 (선택)',
    'settings.tile': '지도 타일', 'settings.cartoKey': 'CartoDB API 키 (선택)', 'settings.save': '저장', 'settings.cancel': '닫기',
    'settings.hint': '저장하면 새로고침되며, Supabase 값이 유효하면 카카오 로그인·실제 쿠폰 DB로 전환됩니다.',
    'partner.button': '사장님 입점', 'partner.aria': '사장님 입점 및 비어스택스 연계 안내',
    'partner.title': '사장님 입점 · 비어스택스 연계',
    'partner.sub': '낮술 손님이 실제로 찾아오는 지도, 오후 2시에 매장을 등록하세요.',
    'partner.freeTitle': '오후 2시 무료 입점',
    'partner.free1': '지도·목록·검색에 매장 노출 (입점비 0원)',
    'partner.free2': '오후 2시 낮술패스 쿠폰으로 신규 손님 유입',
    'partner.free3': '영업시간·브레이크·테라스 정보를 정확하게 안내',
    'partner.beerTitle': '비어스택스 동시 가입',
    'partner.beerDesc': '비어스택스는 외식업 매장과 도매사·양조장을 직접 연결하는 B2B 주류 직발주 플랫폼입니다. 사장님 매장을 등록하고 중간 유통 없이 주류를 발주하세요.',
    'partner.signup': '비어스택스 회원가입',
    'partner.contact': '입점·제휴 문의', 'partner.contactDesc': 'contact@dinegroup.net',
    'partner.note': '아래 두 가지는 각각 진행할 수 있어요. 오후 2시 입점은 무료이며, 비어스택스 가입은 사업자 정보가 필요합니다.',
    'partner.close': '닫기',
    'lang.label': '언어', 'lang.ko': '한국어', 'lang.en': 'English', 'lang.ja': '日本語', 'lang.zh': '中文',
    'toast.loginFail': '로그인에 실패했어요: {msg}', 'toast.loggedOut': '로그아웃했어요',
    'toast.locating': '현재 위치를 확인하는 중…', 'toast.locNear': '가까운 낮술집부터 보여드릴게요',
    'toast.locDenied': '위치 권한이 꺼져 있어요. 브라우저 설정에서 허용해 주세요.', 'toast.noGeo': '이 기기에서 위치를 사용할 수 없어요',
    'toast.locUnavailable': '위치를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.',
    'toast.locNone': '지금 계신 곳 주변에는 등록된 낮술집이 아직 없어요. 권역 바로가기에서 다른 동네를 골라보세요.',
    'toast.shareCopied': '매장 정보를 복사했어요', 'toast.shareLink': '공유 링크: {url}',
    'toast.bootFail': '앱을 불러오지 못했어요: {msg}', 'toast.pinFormat': '쿠폰 번호 형식을 확인해 주세요 (예: OW2-AB12CD)',
    'toast.welcome': '{name}님, 오늘도 좋은 낮술 되세요 🍶', 'toast.useFail': '사용 처리에 실패했어요: {msg}',
    'toast.pinFail': '사용 처리에 실패했어요: {msg}',
    'hours.everyday': '매일', 'hours.weekday': '평일', 'hours.weekend': '주말', 'hours.closed': '휴무', 'hours.none': '없음',
    'hours.open': '{time} 오픈', 'hours.daySep': '·',
    'benefit.생맥주 1잔 20% 할인': '생맥주 1잔 20% 할인',
    'benefit.안주 1접시 서비스': '안주 1접시 서비스',
    'benefit.웰컴 하이볼 1잔 무료': '웰컴 하이볼 1잔 무료',
    'benefit.병맥주 1병 20% 할인': '병맥주 1병 20% 할인',
    'benefit.전통주 1잔 서비스': '전통주 1잔 서비스',
  },
  en: {
    'app.title': 'Owhoo 2 — Day-drinking spots open right now',
    'app.slogan': 'Best served at 2 PM',
    'app.nameEn': 'Owhoo 2',
    'meta.description': 'Leisure, ease, freedom — best served at 2 PM. Find day-drinking spots across 17 Korean districts — Seongsu, Euljiro, Mapo, Gangnam, Yongsan, Bundang, Ilsan, Songdo, Busan, Daegu, Daejeon, Gwangju, Jeonju, Gangneung and Jeju — that are actually open at 2 PM.',
    'unit.places': '{n}',
    'search.placeholder': 'Search by name, food or drink',
    'search.aria': 'Search places',
    'search.clear': 'Clear search',
    'mode.now': 'Now',
    'mode.sim': '2 PM',
    'mode.basisLoading': 'Loading time',
    'mode.demo': 'Demo',
    'mode.tablist': 'Reference time',
    'area.all': 'All',
    'area.성수': 'Seongsu', 'area.을지로': 'Euljiro', 'area.마포': 'Mapo', 'area.안양': 'Anyang', 'area.수원': 'Suwon',
    'zone.범계': 'Beomgye', 'zone.평촌': 'Pyeongchon', 'zone.인덕원': 'Indeokwon', 'zone.안양1번가': 'Anyang 1st Ave', 'zone.관양': 'Gwanyang',
    'zone.수원역': 'Suwon Stn.', 'zone.행궁동': 'Haenggung-dong', 'zone.인계동': 'Ingye-dong', 'zone.광교': 'Gwanggyo',
    'zone.유성': 'Yuseong', 'zone.탄방동': 'Tanbang-dong',
    'areaShort.강남·잠실': 'Gangnam', 'areaShort.용산·종로': 'Yongsan', 'areaShort.분당·판교': 'Bundang', 'areaShort.일산·파주': 'Ilsan', 'areaShort.인천·송도': 'Incheon', 'areaShort.대전·세종': 'Daejeon', 'areaShort.광주·전주': 'Gwangju',
    'region.서울': 'Seoul', 'region.수도권': 'Greater Seoul', 'region.충청': 'Chungcheong', 'region.영남': 'Yeongnam', 'region.호남': 'Honam', 'region.강원': 'Gangwon', 'region.제주': 'Jeju',
    'area.강남·잠실': 'Gangnam·Jamsil', 'area.용산·종로': 'Yongsan·Jongno', 'area.분당·판교': 'Bundang·Pangyo', 'area.일산·파주': 'Ilsan·Paju', 'area.인천·송도': 'Incheon·Songdo', 'area.동탄': 'Dongtan', 'area.부산': 'Busan', 'area.대구': 'Daegu', 'area.대전·세종': 'Daejeon·Sejong', 'area.광주·전주': 'Gwangju·Jeonju', 'area.강원': 'Gangwon', 'area.제주': 'Jeju',
    'zone.강남역': 'Gangnam Stn.', 'zone.대치': 'Daechi', 'zone.신사·가로수길': 'Sinsa·Garosu-gil', 'zone.역삼': 'Yeoksam', 'zone.잠실·석촌': 'Jamsil·Seokchon', 'zone.강릉': 'Gangneung', 'zone.속초': 'Sokcho', 'zone.광주 동명동': 'Dongmyeong-dong, Gwangju', 'zone.전주 객리단길': 'Gaekridan-gil, Jeonju', 'zone.전주 한옥마을': 'Jeonju Hanok Village', 'zone.동성로': 'Dongseong-ro', 'zone.들안길': 'Deulan-gil', 'zone.수성못': 'Suseongmot', 'zone.둔산동': 'Dunsan-dong', 'zone.세종': 'Sejong', 'zone.동탄 반송': 'Dongtan Bansong', 'zone.동탄 호수공원': 'Dongtan Lake Park', 'zone.동탄역': 'Dongtan Stn.', 'zone.광안리': 'Gwangalli', 'zone.전포': 'Jeonpo', 'zone.해운대': 'Haeundae', 'zone.서현': 'Seohyeon', 'zone.정자동': 'Jeongja-dong', 'zone.판교': 'Pangyo', 'zone.서촌': 'Seochon', 'zone.한남': 'Hannam', 'zone.해방촌': 'Haebangchon', 'zone.광장시장': 'Gwangjang Market', 'zone.종로4가': 'Jongno 4-ga', 'zone.종로5가': 'Jongno 5-ga', 'zone.부평': 'Bupyeong', 'zone.송도': 'Songdo', 'zone.인천 남동': 'Namdong, Incheon', 'zone.일산 대화': 'Ilsan Daehwa', 'zone.일산 라페스타': 'Ilsan La Festa', 'zone.일산 장항': 'Ilsan Janghang', 'zone.일산 주엽': 'Ilsan Juyeop', 'zone.파주 운정': 'Unjeong, Paju', 'zone.서귀포': 'Seogwipo', 'zone.애월': 'Aewol', 'zone.함덕': 'Hamdeok',
    'chip.open': 'Open now', 'chip.nobreak': 'No break', 'chip.terrace': 'Terrace', 'chip.clear': 'Clear all',
    'chip.areaAria': 'Choose area', 'chip.quickAria': 'Quick filters',
    'filter.title': 'Filters', 'filter.sub': 'Show only what is open',
    'filter.status': 'Status', 'filter.drinks': 'Drinks', 'filter.areas': 'Area',
    'filter.open': 'Open now', 'filter.nobreak': 'No break time', 'filter.terrace': 'Terrace / outdoor',
    'filter.reset': 'Reset', 'filter.view': 'Show results',
    'bottom.list': 'Day-drinking list', 'bottom.filter': 'Filters',
    'bottom.nowOpen': '{n} open ({when})', 'bottom.noOpen': 'None open ({when})',
    'list.title': 'Day-drinking spots', 'list.empty': 'No places match your filters.', 'list.emptyHint': 'Try fewer filters or another area.',
    'status.open': 'Open', 'status.break': 'Break', 'status.after': 'Closed', 'status.dayoff': 'Day off',
    'status.before': 'Opens {time}', 'status.openNow': 'Open {when}', 'status.until': 'until {time}',
    'status.breakRange': 'Break {from}–{to}', 'status.todayClosed': 'Closed today', 'status.prevDay': 'from previous day',
    'status.regClosed': 'Regular day off', 'status.closedToday': 'Closed for today',
    'rail.all': 'All', 'rail.loc': 'Near me', 'rail.moveTo': 'Go to {area}', 'rail.current': 'Go to my location', 'rail.aria': 'Jump to area',
    'locAsk.title': 'Check places near you?',
    'locAsk.desc': 'We can show day-drinking spots around you, closest first.',
    'locAsk.yes': 'Show near me', 'locAsk.no': 'Not now',
    'chip.near': 'Near me', 'bottom.near': 'Closest to me', 'list.near': 'Closest first',
    'detail.hours': 'Hours', 'detail.break': 'Break', 'detail.terrace': 'Terrace', 'detail.address': 'Address',
    'detail.contact': 'Contact', 'detail.signature': 'Signature', 'detail.point': 'Why at 2 PM',
    'detail.copy': 'Copy', 'detail.copied': 'Address copied', 'detail.noPhone': 'No phone number',
    'detail.terraceYes': 'Yes · outdoor seats', 'detail.terraceSome': 'Partial / conditional', 'detail.terraceNo': 'No',
    'detail.breakNone': 'None · open throughout', 'detail.verified': 'Hours checked {date}',
    'detail.recommended': '★ Owhoo 2 pick', 'detail.passPartner': 'Owhoo Pass partner',
    'detail.dir.kakao': 'Kakao Map', 'detail.dir.naver': 'Naver Map', 'detail.dir.call': 'Call', 'detail.dir.share': 'Share',
    'detail.foot': 'Hours and breaks may change. We recommend calling before you visit.',
    'detail.passFoot': 'One pass per person and per venue; valid for {days} days after issue.',
    'detail.close': 'Close', 'detail.aria': 'Place details',
    'detail.hoursSummary': 'Hours {hours}', 'detail.breakSummary': 'Break {time}', 'detail.noBreak': 'No break',
    'detail.title': 'Owhoo 2 spot',
    'pass.title': 'My Owhoo Pass', 'pass.sub': 'Show your coupon at the venue',
    'pass.available': 'Available', 'pass.past': 'Past coupons',
    'pass.emptyNone': 'No Owhoo Pass available right now.', 'pass.emptyNoneHint': 'Open a ★ Owhoo 2 pick on the map to get a new coupon.',
    'pass.emptyNo': 'You have no Owhoo Pass yet.', 'pass.emptyNoHint': 'Open a ★ Owhoo 2 pick on the map and get your pass.',
    'pass.guideTitle': 'How to use the Owhoo Pass',
    'pass.guide1': 'Get a coupon — open a ★ Owhoo 2 pick on the map.',
    'pass.guide2': 'Show the code — show OW2-XXXXXX to the owner.',
    'pass.guide3': 'Owner enters PIN — the 4-digit PIN marks it used.',
    'pass.guideNote': 'One coupon per venue, valid for {days} days after issue.',
    'pass.ownerLink': 'Are you the owner? Mark a coupon used →',
    'pass.getBtn': 'Get the Owhoo Pass here', 'pass.issued': 'Owhoo Pass issued',
    'pass.showCode': 'Show this number to the owner and tap “Use”', 'pass.use': 'Use',
    'pass.expired': 'Expired', 'pass.today': 'Today only', 'pass.dday': 'D-{n}',
    'pass.usedAt': 'Used {date} {time}', 'pass.issuedAt': 'Issued {date}',
    'pass.code': 'COUPON CODE', 'pass.showOwner': 'Show this number to the owner', 'pass.useDone': 'Used',
    'pass.loginTitle': 'Get your Owhoo Pass',
    'pass.loginDesc': 'Sign in to keep your coupons and use them at the venue with a 4-digit PIN.',
    'pass.loginTitle2': 'Sign in and collect Owhoo Passes',
    'pass.loginDesc2': 'Get one welcome coupon per partner venue, and keep your usage history here.',
    'pass.demoStart': 'Start in demo mode', 'pass.kakaoStart': 'Continue with Kakao', 'pass.later': 'Maybe later',
    'pass.loginNoteDemo': 'Demo mode: coupons are stored only on this device. The venue PIN is {pin}.',
    'pass.loginNoteKakao': 'Kakao sign-in shares only your nickname.',
    'pass.startDemo': 'Started with a demo account',
    'pass.ownerTitle': 'Owner: mark as used', 'pass.ownerDesc': 'Enter the coupon number and the venue PIN to mark it used.',
    'pass.ownerCode': 'Coupon number', 'pass.ownerNext': 'Enter PIN',
    'pass.ownerNoteDemo': 'In demo mode only coupons issued on this device can be used. PIN: {pin}.',
    'pass.ownerNote': 'A coupon can be used once. It locks after 5 wrong PINs.',
    'pass.pinTitle': 'Owner check',
    'pass.pinDescSelf': 'Hand the phone to the owner and enter the 4-digit PIN.',
    'pass.pinDescOwner': 'Coupon found. Enter the venue’s 4-digit PIN.',
    'pass.pinOwnerUse': 'Owner use', 'pass.pinCancel': 'Cancel',
    'pass.pinDemo': 'Demo mode · venue PIN is {pin}.',
    'pass.pinFoot': 'Only the owner knows the PIN. It locks after {n} wrong tries.',
    'pass.pinChecking': 'Checking…', 'pass.pinWrong': 'That PIN is not correct.',
    'pass.pinSuccess': 'Used!', 'pass.pinSuccessDesc': 'Your Owhoo Pass was used at {store}. Enjoy your afternoon drink 🍶',
    'pass.receiptNo': 'Coupon no.', 'pass.receiptBenefit': 'Benefit', 'pass.receiptTime': 'Used at', 'pass.confirm': 'OK',
    'pass.justNow': 'just now', 'pass.attemptsLeft': '({n} left)', 'pass.issueFail': 'Could not issue the coupon: {msg}',
    'pass.reused': 'You already have this Owhoo Pass', 'pass.newIssued': 'Your Owhoo Pass is ready 🎟️',
    'pass.loadFail': 'Could not load your coupons. Please try again.',
    'info.title': 'Owhoo 2', 'info.backend': 'Backend', 'info.login': 'Sign-in', 'info.map': 'Map', 'info.data': 'Places',
    'info.demoLocal': 'Demo (localStorage)', 'info.supabase': 'Supabase connected', 'info.demoLogin': 'Demo login', 'info.kakaoLogin': 'Kakao login',
    'info.osm': 'OSM (no key)', 'info.carto': 'CartoDB', 'info.kakaoMap': 'Kakao Map',
    'info.ownerBtn': 'Owner: mark used', 'info.settings': 'Connection settings', 'info.logout': 'Sign out', 'info.close': 'Close',
    'info.source': 'Source: day-drinking venue master DB · coordinates via Kakao geocoding',
    'info.count': '{n} places · v{version}', 'info.dataCount': '{n} places · Nov 2026',
    'settings.title': 'Connection settings', 'settings.desc': 'Leave fields empty to run in demo mode. The anon key is public.',
    'settings.supabaseUrl': 'Supabase URL', 'settings.anonKey': 'Supabase anon key', 'settings.kakaoKey': 'Kakao JavaScript key (optional)',
    'settings.tile': 'Map tiles', 'settings.cartoKey': 'CartoDB API key (optional)', 'settings.save': 'Save', 'settings.cancel': 'Close',
    'settings.hint': 'Saving reloads the app. With valid Supabase values it switches to Kakao login and the live coupon DB.',
    'partner.button': 'For owners', 'partner.aria': 'Owner sign-up and Beer Stacks link',
    'partner.title': 'Owner sign-up · Beer Stacks',
    'partner.sub': 'Get your venue on the map where afternoon drinkers actually look.',
    'partner.freeTitle': 'Free listing on Owhoo 2',
    'partner.free1': 'Appear on the map, list and search (no listing fee)',
    'partner.free2': 'Bring new guests with Owhoo Pass coupons',
    'partner.free3': 'Show accurate hours, breaks and terrace info',
    'partner.beerTitle': 'Join Beer Stacks too',
    'partner.beerDesc': 'Beer Stacks is a B2B platform that connects restaurants directly with wholesalers and breweries for ordering. Register your venue and order without middlemen.',
    'partner.signup': 'Sign up for Beer Stacks',
    'partner.contact': 'Listing & partnership', 'partner.contactDesc': 'contact@dinegroup.net',
    'partner.note': 'You can do each step separately. Owhoo 2 listing is free; Beer Stacks sign-up requires business details.',
    'partner.close': 'Close',
    'lang.label': 'Language', 'lang.ko': '한국어', 'lang.en': 'English', 'lang.ja': '日本語', 'lang.zh': '中文',
    'toast.loginFail': 'Sign-in failed: {msg}', 'toast.loggedOut': 'Signed out',
    'toast.locating': 'Finding your location…', 'toast.locNear': 'Showing the closest spots first',
    'toast.locDenied': 'Location permission is off. Allow it in your browser settings.', 'toast.noGeo': 'Location is not available on this device',
    'toast.locUnavailable': 'Could not read your location. Please try again in a moment.',
    'toast.locNone': 'No day-drinking spots are registered near you yet. Pick another area from the area shortcuts.',
    'toast.shareCopied': 'Place info copied', 'toast.shareLink': 'Share link: {url}',
    'toast.bootFail': 'Could not load the app: {msg}', 'toast.pinFormat': 'Check the coupon number (e.g. OW2-AB12CD)',
    'toast.welcome': '{name}, enjoy your afternoon drink 🍶', 'toast.useFail': 'Could not mark it used: {msg}',
    'toast.pinFail': 'Could not mark it used: {msg}',
    'hours.everyday': 'Daily', 'hours.weekday': 'Weekdays', 'hours.weekend': 'Weekends', 'hours.closed': 'Closed', 'hours.none': 'None',
    'hours.open': 'Opens {time}', 'hours.daySep': '·',
    'benefit.생맥주 1잔 20% 할인': '20% off one draft beer',
    'benefit.안주 1접시 서비스': 'One free snack plate',
    'benefit.웰컴 하이볼 1잔 무료': 'One free welcome highball',
    'benefit.병맥주 1병 20% 할인': '20% off one bottled beer',
    'benefit.전통주 1잔 서비스': 'One free glass of traditional liquor',
  },
  ja: {
    'app.title': '午後2時 · Owhoo 2 — いま開いている昼飲み店',
    'app.slogan': '最高の昼酒を、午後2時に',
    'app.nameEn': 'Owhoo 2',
    'meta.description': '余裕、のんびり、自由の最高基準は昼酒。午後2時に本当に開いている全国17の街 — 聖水・乙支路・麻浦・江南・龍山・盆唐・一山・松島・釜山・大邱・大田・光州・全州・江陵・済州 — の昼飲み店を地図で探せます。',
    'unit.places': '{n}件',
    'search.placeholder': '店名・料理・酒で検索',
    'search.aria': '店舗検索',
    'search.clear': '検索をクリア',
    'mode.now': '現在',
    'mode.sim': '午後2時',
    'mode.basisLoading': '時刻を読み込み中',
    'mode.demo': 'デモ',
    'mode.tablist': '基準時刻',
    'area.all': 'すべて',
    'area.성수': '聖水', 'area.을지로': '乙支路', 'area.마포': '麻浦', 'area.안양': '安養', 'area.수원': '水原',
    'zone.범계': 'ポムゲ', 'zone.평촌': 'ピョンチョン', 'zone.인덕원': 'インチョクウォン', 'zone.안양1번가': '安養1番街', 'zone.관양': 'クァンヤン',
    'zone.수원역': '水原駅', 'zone.행궁동': 'ヘングンドン', 'zone.인계동': 'インゲドン', 'zone.광교': 'クァンギョ',
    'zone.유성': '儒城', 'zone.탄방동': '炭坊洞',
    'areaShort.강남·잠실': '江南', 'areaShort.용산·종로': '龍山', 'areaShort.분당·판교': '盆唐', 'areaShort.일산·파주': '一山', 'areaShort.인천·송도': '仁川', 'areaShort.대전·세종': '大田', 'areaShort.광주·전주': '光州',
    'region.서울': 'ソウル', 'region.수도권': '首都圏', 'region.충청': '忠清', 'region.영남': '嶺南', 'region.호남': '湖南', 'region.강원': '江原', 'region.제주': '済州',
    'area.강남·잠실': '江南・蚕室', 'area.용산·종로': '龍山・鍾路', 'area.분당·판교': '盆唐・板橋', 'area.일산·파주': '一山・坡州', 'area.인천·송도': '仁川・松島', 'area.동탄': '東灘', 'area.부산': '釜山', 'area.대구': '大邱', 'area.대전·세종': '大田・世宗', 'area.광주·전주': '光州・全州', 'area.강원': '江原', 'area.제주': '済州',
    'zone.강남역': '江南駅', 'zone.대치': '大峙', 'zone.신사·가로수길': '新沙・カロスキル', 'zone.역삼': '駅三', 'zone.잠실·석촌': '蚕室・石村', 'zone.강릉': '江陵', 'zone.속초': '束草', 'zone.광주 동명동': '光州・東明洞', 'zone.전주 객리단길': '全州・客里団街', 'zone.전주 한옥마을': '全州韓屋村', 'zone.동성로': '東城路', 'zone.들안길': 'トゥランギル', 'zone.수성못': '寿城池', 'zone.둔산동': '屯山洞', 'zone.세종': '世宗', 'zone.동탄 반송': '東灘・盤松', 'zone.동탄 호수공원': '東灘湖水公園', 'zone.동탄역': '東灘駅', 'zone.광안리': '広安里', 'zone.전포': '田浦', 'zone.해운대': '海雲台', 'zone.서현': '書峴', 'zone.정자동': '亭子洞', 'zone.판교': '板橋', 'zone.서촌': '西村', 'zone.한남': '漢南', 'zone.해방촌': '解放村', 'zone.광장시장': '広蔵市場', 'zone.종로4가': '鍾路4街', 'zone.종로5가': '鍾路5街', 'zone.부평': '富平', 'zone.송도': '松島', 'zone.인천 남동': '仁川・南洞', 'zone.일산 대화': '一山・大化', 'zone.일산 라페스타': '一山ラフェスタ', 'zone.일산 장항': '一山・獐項', 'zone.일산 주엽': '一山・注葉', 'zone.파주 운정': '坡州・雲井', 'zone.서귀포': '西帰浦', 'zone.애월': '涯月', 'zone.함덕': '咸徳',
    'chip.open': '営業中', 'chip.nobreak': '休憩なし', 'chip.terrace': 'テラス', 'chip.clear': 'すべて解除',
    'chip.areaAria': 'エリア選択', 'chip.quickAria': 'クイックフィルター',
    'filter.title': '絞り込み', 'filter.sub': 'いま開いている店だけ',
    'filter.status': '営業状況', 'filter.drinks': '酒の種類', 'filter.areas': 'エリア',
    'filter.open': '営業中', 'filter.nobreak': '休憩時間なし', 'filter.terrace': 'テラス・屋外席',
    'filter.reset': 'リセット', 'filter.view': '結果を見る',
    'bottom.list': '昼飲みリスト', 'bottom.filter': '絞り込み',
    'bottom.nowOpen': '{when} 営業 {n}件', 'bottom.noOpen': '{when} 営業なし',
    'list.title': '昼飲みリスト', 'list.empty': '条件に合う店がありません。', 'list.emptyHint': 'フィルターを減らすか、別のエリアを選んでください。',
    'status.open': '営業中', 'status.break': '休憩中', 'status.after': '営業終了', 'status.dayoff': '定休日',
    'status.before': '{time} オープン', 'status.openNow': '{when} 営業中', 'status.until': '{time}まで',
    'status.breakRange': '休憩 {from}〜{to}', 'status.todayClosed': '本日定休', 'status.prevDay': '前日営業',
    'status.regClosed': '定休日', 'status.closedToday': '本日終了',
    'rail.all': 'すべて', 'rail.loc': '現在地', 'rail.moveTo': '{area}へ移動', 'rail.current': '現在地へ移動', 'rail.aria': 'エリア移動',
    'locAsk.title': '近くの店を確認しますか？',
    'locAsk.desc': '現在地の近くの昼飲み店を、近い順にご案内します。',
    'locAsk.yes': '近くを見る', 'locAsk.no': '今はいい',
    'chip.near': '近く', 'bottom.near': '近い順', 'list.near': '近い順',
    'detail.hours': '営業時間', 'detail.break': '休憩', 'detail.terrace': 'テラス', 'detail.address': '住所',
    'detail.contact': '連絡先', 'detail.signature': 'シグネチャー', 'detail.point': '昼酒ポイント',
    'detail.copy': 'コピー', 'detail.copied': '住所をコピーしました', 'detail.noPhone': '電話番号なし',
    'detail.terraceYes': 'あり・屋外席', 'detail.terraceSome': '一部・条件付き', 'detail.terraceNo': 'なし',
    'detail.breakNone': 'なし・終日利用可', 'detail.verified': '{date} 営業時間確認',
    'detail.recommended': '★ 午後2時のおすすめ', 'detail.passPartner': '昼酒パス提携',
    'detail.dir.kakao': 'カカオマップ', 'detail.dir.naver': 'ネイバーマップ', 'detail.dir.call': '電話', 'detail.dir.share': '共有',
    'detail.foot': '営業時間・休憩は店の都合で変わる場合があります。訪問前に電話確認をおすすめします。',
    'detail.passFoot': '昼酒パスは1人1枚、店舗ごとに1枚、発行後{days}日間利用できます。',
    'detail.close': '閉じる', 'detail.aria': '店舗詳細',
    'detail.hoursSummary': '営業時間 {hours}', 'detail.breakSummary': '休憩 {time}', 'detail.noBreak': '休憩なし',
    'detail.title': '午後2時の昼飲み店',
    'pass.title': 'マイ昼酒パス', 'pass.sub': '受け取ったクーポンを店ですぐ使えます',
    'pass.available': '利用可能', 'pass.past': '過去のクーポン',
    'pass.emptyNone': '利用できる昼酒パスはありません。', 'pass.emptyNoneHint': '地図で★午後2時のおすすめ店を開くと新しいクーポンを受け取れます。',
    'pass.emptyNo': 'まだ昼酒パスを受け取っていません。', 'pass.emptyNoHint': '地図で★午後2時のおすすめ店を開いて受け取ってください。',
    'pass.guideTitle': '昼酒パスの使い方',
    'pass.guide1': 'クーポンを受け取る — 地図で★おすすめ店を開きます。',
    'pass.guide2': '店でコードを見せる — OW2-XXXXXX を店主に見せてください。',
    'pass.guide3': '店主がPIN入力 — 4桁のPINで利用済みになります。',
    'pass.guideNote': 'クーポンは店舗ごとに1枚、発行後{days}日間有効です。',
    'pass.ownerLink': '店主の方はこちら：コードで利用処理 →',
    'pass.getBtn': 'この店の昼酒パスを受け取る', 'pass.issued': '昼酒パス発行済み',
    'pass.showCode': 'この番号を店主に見せて「利用」を押してください', 'pass.use': '利用する',
    'pass.expired': '期限切れ', 'pass.today': '本日まで', 'pass.dday': 'D-{n}',
    'pass.usedAt': '{date} {time} 利用', 'pass.issuedAt': '{date} 発行',
    'pass.code': 'COUPON CODE', 'pass.showOwner': '店主に番号を見せてください', 'pass.useDone': '利用済み',
    'pass.loginTitle': '昼酒パスを受け取りましょう',
    'pass.loginDesc': 'ログインするとクーポンが保存され、店で4桁のPINを使ってすぐ利用できます。',
    'pass.loginTitle2': 'ログインして昼酒パスを集めましょう',
    'pass.loginDesc2': '提携店で使えるウェルカムクーポンを店舗ごとに1枚受け取れます。利用履歴もここに残ります。',
    'pass.demoStart': 'デモで始める', 'pass.kakaoStart': 'カカオで始める', 'pass.later': 'あとで',
    'pass.loginNoteDemo': 'デモモードです。実際のカカオログイン・DBの代わりにこの端末だけに保存されます。店舗確認用PINは{pin}です。',
    'pass.loginNoteKakao': 'カカオアカウントのニックネームのみ取得します。',
    'pass.startDemo': 'デモアカウントで始めました',
    'pass.ownerTitle': '店主用の利用処理', 'pass.ownerDesc': 'お客様が見せたクーポン番号と店舗PINを入力すると利用済みになります。',
    'pass.ownerCode': 'クーポン番号', 'pass.ownerNext': 'PIN入力',
    'pass.ownerNoteDemo': 'デモモードではこの端末で発行したクーポンのみ処理できます。PINは{pin}です。',
    'pass.ownerNote': 'クーポンは1回のみ利用できます。PINを5回間違えるとロックされます。',
    'pass.pinTitle': '店主確認',
    'pass.pinDescSelf': '店主に画面を渡し、4桁のPINを入力してください。',
    'pass.pinDescOwner': 'クーポン番号を確認しました。店舗の4桁PINを入力してください。',
    'pass.pinOwnerUse': '店主用利用処理', 'pass.pinCancel': 'キャンセル',
    'pass.pinDemo': 'デモモード · 店舗確認用PINは{pin}です。',
    'pass.pinFoot': 'PINは店の店主だけが知っています。{n}回間違えるとロックされます。',
    'pass.pinChecking': '確認中…', 'pass.pinWrong': 'PINが正しくありません。',
    'pass.pinSuccess': '利用完了！', 'pass.pinSuccessDesc': '{store}で昼酒パスを利用しました。良い昼酒を🍶',
    'pass.receiptNo': 'クーポン番号', 'pass.receiptBenefit': '特典', 'pass.receiptTime': '利用時刻', 'pass.confirm': '確認',
    'pass.justNow': 'たった今', 'pass.attemptsLeft': '（残り{n}回）', 'pass.issueFail': 'クーポン発行に失敗しました：{msg}',
    'pass.reused': 'すでに受け取った昼酒パスがあります', 'pass.newIssued': '昼酒パスが発行されました 🎟️',
    'pass.loadFail': 'クーポンを読み込めませんでした。少し後で再試行してください。',
    'info.title': '午後2時', 'info.backend': 'バックエンド', 'info.login': 'ログイン', 'info.map': '地図', 'info.data': '店舗データ',
    'info.demoLocal': 'デモ（localStorage）', 'info.supabase': 'Supabase 接続済み', 'info.demoLogin': 'デモログイン', 'info.kakaoLogin': 'カカオログイン',
    'info.osm': 'OSM（キー不要）', 'info.carto': 'CartoDB', 'info.kakaoMap': 'カカオ地図',
    'info.ownerBtn': '店主用利用処理', 'info.settings': '接続設定', 'info.logout': 'ログアウト', 'info.close': '閉じる',
    'info.source': 'データ出典：昼飲み店マスタDB · 座標はカカオジオコーディング',
    'info.count': '{n}件 · v{version}', 'info.dataCount': '{n}件 · 2026.11',
    'settings.title': '接続設定', 'settings.desc': '空欄ならデモモードで動作します。anon keyは公開用キーです。',
    'settings.supabaseUrl': 'Supabase URL', 'settings.anonKey': 'Supabase anon key', 'settings.kakaoKey': 'カカオJavaScriptキー（任意）',
    'settings.tile': '地図タイル', 'settings.cartoKey': 'CartoDB APIキー（任意）', 'settings.save': '保存', 'settings.cancel': '閉じる',
    'settings.hint': '保存すると再読み込みされます。Supabase値が有効ならカカオログインと実DBに切り替わります。',
    'partner.button': '店主の方へ', 'partner.aria': '店主登録とBeer Stacks連携',
    'partner.title': '店主登録 · Beer Stacks 連携',
    'partner.sub': '昼飲み客が実際に探す地図に、お店を載せませんか。',
    'partner.freeTitle': '午後2時への無料掲載',
    'partner.free1': '地図・リスト・検索にお店を表示（掲載費0円）',
    'partner.free2': '昼酒パスのクーポンで新規客を呼び込み',
    'partner.free3': '営業時間・休憩・テラス情報を正確に案内',
    'partner.beerTitle': 'Beer Stacks 同時登録',
    'partner.beerDesc': 'Beer Stacksは飲食店と卸・醸造所を直接つなぐB2B酒類発注プラットフォームです。お店を登録し、中間流通なしで発注できます。',
    'partner.signup': 'Beer Stacks 会員登録',
    'partner.contact': '掲載・提携のお問い合わせ', 'partner.contactDesc': 'contact@dinegroup.net',
    'partner.note': '2つはそれぞれ進められます。午後2時の掲載は無料、Beer Stacks登録には事業者情報が必要です。',
    'partner.close': '閉じる',
    'lang.label': '言語', 'lang.ko': '한국어', 'lang.en': 'English', 'lang.ja': '日本語', 'lang.zh': '中文',
    'toast.loginFail': 'ログインに失敗しました：{msg}', 'toast.loggedOut': 'ログアウトしました',
    'toast.locating': '現在地を確認中…', 'toast.locNear': '近い店から表示します',
    'toast.locDenied': '位置情報がオフです。ブラウザ設定で許可してください。', 'toast.noGeo': 'この端末では位置情報を利用できません',
    'toast.locUnavailable': '位置情報を取得できませんでした。しばらくしてからもう一度お試しください。',
    'toast.locNone': '現在地の周辺には登録店がまだありません。エリア移動から別の街を選んでください。',
    'toast.shareCopied': '店舗情報をコピーしました', 'toast.shareLink': '共有リンク：{url}',
    'toast.bootFail': 'アプリを読み込めませんでした：{msg}', 'toast.pinFormat': 'クーポン番号の形式を確認してください（例：OW2-AB12CD）',
    'toast.welcome': '{name}さん、今日も良い昼酒を🍶', 'toast.useFail': '利用処理に失敗しました：{msg}',
    'toast.pinFail': '利用処理に失敗しました：{msg}',
    'hours.everyday': '毎日', 'hours.weekday': '平日', 'hours.weekend': '週末', 'hours.closed': '定休', 'hours.none': 'なし',
    'hours.open': '{time} オープン', 'hours.daySep': '·',
    'benefit.생맥주 1잔 20% 할인': '生ビール1杯20%オフ',
    'benefit.안주 1접시 서비스': 'おつまみ1皿サービス',
    'benefit.웰컴 하이볼 1잔 무료': 'ウェルカムハイボール1杯無料',
    'benefit.병맥주 1병 20% 할인': '瓶ビール1本20%オフ',
    'benefit.전통주 1잔 서비스': '伝統酒1杯サービス',
  },
  zh: {
    'app.title': '下午2点 · Owhoo 2 — 现在营业的白天小酌店',
    'app.slogan': '下午2点，最好的小酌时光',
    'app.nameEn': 'Owhoo 2',
    'meta.description': '从容、悠闲、自由，最好的标准是白天小酌。在地图上查找全国17个商圈 — 圣水、乙支路、麻浦、江南、龙山、盆唐、一山、松岛、釜山、大邱、大田、光州、全州、江陵、济州 — 下午2点真正营业的小酌店。',
    'unit.places': '{n}家',
    'search.placeholder': '按店名、下酒菜或酒类搜索',
    'search.aria': '搜索店铺',
    'search.clear': '清除搜索',
    'mode.now': '现在',
    'mode.sim': '下午2点',
    'mode.basisLoading': '正在加载时间',
    'mode.demo': '演示',
    'mode.tablist': '基准时间',
    'area.all': '全部',
    'area.성수': '圣水', 'area.을지로': '乙支路', 'area.마포': '麻浦', 'area.안양': '安养', 'area.수원': '水原',
    'zone.범계': '凡溪', 'zone.평촌': '坪村', 'zone.인덕원': '仁德院', 'zone.안양1번가': '安养1号街', 'zone.관양': '冠阳',
    'zone.수원역': '水原站', 'zone.행궁동': '行宫洞', 'zone.인계동': '仁溪洞', 'zone.광교': '光教',
    'zone.유성': '儒城', 'zone.탄방동': '炭坊洞',
    'areaShort.강남·잠실': '江南', 'areaShort.용산·종로': '龙山', 'areaShort.분당·판교': '盆唐', 'areaShort.일산·파주': '一山', 'areaShort.인천·송도': '仁川', 'areaShort.대전·세종': '大田', 'areaShort.광주·전주': '光州',
    'region.서울': '首尔', 'region.수도권': '首都圈', 'region.충청': '忠清', 'region.영남': '岭南', 'region.호남': '湖南', 'region.강원': '江原', 'region.제주': '济州',
    'area.강남·잠실': '江南·蚕室', 'area.용산·종로': '龙山·钟路', 'area.분당·판교': '盆唐·板桥', 'area.일산·파주': '一山·坡州', 'area.인천·송도': '仁川·松岛', 'area.동탄': '东滩', 'area.부산': '釜山', 'area.대구': '大邱', 'area.대전·세종': '大田·世宗', 'area.광주·전주': '光州·全州', 'area.강원': '江原', 'area.제주': '济州',
    'zone.강남역': '江南站', 'zone.대치': '大峙', 'zone.신사·가로수길': '新沙·林荫道', 'zone.역삼': '驿三', 'zone.잠실·석촌': '蚕室·石村', 'zone.강릉': '江陵', 'zone.속초': '束草', 'zone.광주 동명동': '光州·东明洞', 'zone.전주 객리단길': '全州·客里团街', 'zone.전주 한옥마을': '全州韩屋村', 'zone.동성로': '东城路', 'zone.들안길': '德安街', 'zone.수성못': '寿城池', 'zone.둔산동': '屯山洞', 'zone.세종': '世宗', 'zone.동탄 반송': '东滩·盘松', 'zone.동탄 호수공원': '东滩湖水公园', 'zone.동탄역': '东滩站', 'zone.광안리': '广安里', 'zone.전포': '田浦', 'zone.해운대': '海云台', 'zone.서현': '书岘', 'zone.정자동': '亭子洞', 'zone.판교': '板桥', 'zone.서촌': '西村', 'zone.한남': '汉南', 'zone.해방촌': '解放村', 'zone.광장시장': '广藏市场', 'zone.종로4가': '钟路4街', 'zone.종로5가': '钟路5街', 'zone.부평': '富平', 'zone.송도': '松岛', 'zone.인천 남동': '仁川·南洞', 'zone.일산 대화': '一山·大化', 'zone.일산 라페스타': '一山La Festa', 'zone.일산 장항': '一山·獐项', 'zone.일산 주엽': '一山·注叶', 'zone.파주 운정': '坡州·云井', 'zone.서귀포': '西归浦', 'zone.애월': '涯月', 'zone.함덕': '咸德',
    'chip.open': '现在营业', 'chip.nobreak': '无休息时间', 'chip.terrace': '露台', 'chip.clear': '全部清除',
    'chip.areaAria': '选择区域', 'chip.quickAria': '快速筛选',
    'filter.title': '筛选', 'filter.sub': '只看现在营业的店',
    'filter.status': '营业状态', 'filter.drinks': '酒类', 'filter.areas': '区域',
    'filter.open': '现在营业', 'filter.nobreak': '无休息时间', 'filter.terrace': '露台·户外座位',
    'filter.reset': '重置', 'filter.view': '查看结果',
    'bottom.list': '小酌店列表', 'bottom.filter': '筛选',
    'bottom.nowOpen': '{when}营业 {n}家', 'bottom.noOpen': '{when}无营业',
    'list.title': '小酌店列表', 'list.empty': '没有符合条件的店。', 'list.emptyHint': '请减少筛选条件或选择其他区域。',
    'status.open': '营业中', 'status.break': '休息中', 'status.after': '已打烊', 'status.dayoff': '休息日',
    'status.before': '{time} 开门', 'status.openNow': '{when}营业中', 'status.until': '至 {time}',
    'status.breakRange': '休息 {from}–{to}', 'status.todayClosed': '今日休息', 'status.prevDay': '前一日营业',
    'status.regClosed': '定期休息', 'status.closedToday': '今日已结束',
    'rail.all': '全部', 'rail.loc': '当前位置', 'rail.moveTo': '前往{area}', 'rail.current': '前往当前位置', 'rail.aria': '区域快捷',
    'locAsk.title': '要确认附近位置吗？',
    'locAsk.desc': '为您按距离由近到远推荐当前位置附近的昼酒馆。',
    'locAsk.yes': '看附近', 'locAsk.no': '暂时不用',
    'chip.near': '附近', 'bottom.near': '按距离由近到远', 'list.near': '由近到远',
    'detail.hours': '营业时间', 'detail.break': '休息时间', 'detail.terrace': '露台', 'detail.address': '地址',
    'detail.contact': '联系方式', 'detail.signature': '招牌菜', 'detail.point': '小酌亮点',
    'detail.copy': '复制', 'detail.copied': '地址已复制', 'detail.noPhone': '无电话号码',
    'detail.terraceYes': '有·户外座位', 'detail.terraceSome': '部分·有条件', 'detail.terraceNo': '无',
    'detail.breakNone': '无·全天可用', 'detail.verified': '{date} 已确认营业时间',
    'detail.recommended': '★ 下午2点推荐', 'detail.passPartner': '小酌通行证合作店',
    'detail.dir.kakao': 'Kakao地图', 'detail.dir.naver': 'Naver地图', 'detail.dir.call': '电话', 'detail.dir.share': '分享',
    'detail.foot': '营业时间和休息时间可能因店铺情况变化，建议到访前电话确认。',
    'detail.passFoot': '小酌通行证每人1张、每家店1张，发放后{days}天内有效。',
    'detail.close': '关闭', 'detail.aria': '店铺详情',
    'detail.hoursSummary': '营业时间 {hours}', 'detail.breakSummary': '休息 {time}', 'detail.noBreak': '无休息时间',
    'detail.title': '下午2点小酌店',
    'pass.title': '我的小酌通行证', 'pass.sub': '在店里直接使用领取的优惠券',
    'pass.available': '可用', 'pass.past': '历史优惠券',
    'pass.emptyNone': '现在没有可用的小酌通行证。', 'pass.emptyNoneHint': '在地图打开★下午2点推荐店即可领取新券。',
    'pass.emptyNo': '还没有领取小酌通行证。', 'pass.emptyNoHint': '在地图打开★下午2点推荐店并领取通行证。',
    'pass.guideTitle': '小酌通行证使用方法',
    'pass.guide1': '领取优惠券 — 在地图打开★推荐店。',
    'pass.guide2': '到店出示代码 — 向店主出示 OW2-XXXXXX。',
    'pass.guide3': '店主输入PIN — 输入4位PIN即记为已使用。',
    'pass.guideNote': '每店1张，发放后{days}天内有效。',
    'pass.ownerLink': '您是店主？用店铺代码核销 →',
    'pass.getBtn': '领取本店小酌通行证', 'pass.issued': '小酌通行证已发放',
    'pass.showCode': '向店主出示此号码并点击“使用”', 'pass.use': '核销使用',
    'pass.expired': '已过期', 'pass.today': '今日到期', 'pass.dday': 'D-{n}',
    'pass.usedAt': '{date} {time} 使用', 'pass.issuedAt': '{date} 发放',
    'pass.code': 'COUPON CODE', 'pass.showOwner': '请向店主出示号码', 'pass.useDone': '已使用',
    'pass.loginTitle': '领取小酌通行证',
    'pass.loginDesc': '登录后优惠券会被保存，在店里用4位PIN即可使用。',
    'pass.loginTitle2': '登录并收集小酌通行证',
    'pass.loginDesc2': '每家合作店可领取1张欢迎券，使用记录也会保存在这里。',
    'pass.demoStart': '以演示模式开始', 'pass.kakaoStart': '使用Kakao登录', 'pass.later': '以后再说',
    'pass.loginNoteDemo': '当前为演示模式，仅保存在本机。店铺确认PIN为{pin}。',
    'pass.loginNoteKakao': 'Kakao登录仅获取昵称。',
    'pass.startDemo': '已使用演示账号开始',
    'pass.ownerTitle': '店主核销', 'pass.ownerDesc': '输入顾客出示的优惠券号码和店铺PIN即可记为已使用。',
    'pass.ownerCode': '优惠券号码', 'pass.ownerNext': '输入PIN',
    'pass.ownerNoteDemo': '演示模式只能核销本机发放的优惠券。PIN为{pin}。',
    'pass.ownerNote': '优惠券仅可使用一次，PIN错误5次将锁定。',
    'pass.pinTitle': '店主确认',
    'pass.pinDescSelf': '请把手机交给店主并输入4位PIN。',
    'pass.pinDescOwner': '已确认优惠券号码，请输入店铺4位PIN。',
    'pass.pinOwnerUse': '店主核销', 'pass.pinCancel': '取消',
    'pass.pinDemo': '演示模式 · 店铺确认PIN为{pin}。',
    'pass.pinFoot': 'PIN只有店主知道，错误{n}次将锁定。',
    'pass.pinChecking': '确认中…', 'pass.pinWrong': 'PIN不正确。',
    'pass.pinSuccess': '使用成功！', 'pass.pinSuccessDesc': '已在{store}使用小酌通行证。祝您享受美好午后🍶',
    'pass.receiptNo': '优惠券号码', 'pass.receiptBenefit': '优惠', 'pass.receiptTime': '使用时间', 'pass.confirm': '确认',
    'pass.justNow': '刚刚', 'pass.attemptsLeft': '（剩余{n}次）', 'pass.issueFail': '优惠券发放失败：{msg}',
    'pass.reused': '您已领取该小酌通行证', 'pass.newIssued': '小酌通行证已发放 🎟️',
    'pass.loadFail': '无法加载优惠券，请稍后再试。',
    'info.title': '下午2点', 'info.backend': '后端', 'info.login': '登录', 'info.map': '地图', 'info.data': '店铺数据',
    'info.demoLocal': '演示（localStorage）', 'info.supabase': 'Supabase已连接', 'info.demoLogin': '演示登录', 'info.kakaoLogin': 'Kakao登录',
    'info.osm': 'OSM（无需密钥）', 'info.carto': 'CartoDB', 'info.kakaoMap': 'Kakao地图',
    'info.ownerBtn': '店主核销', 'info.settings': '连接设置', 'info.logout': '退出登录', 'info.close': '关闭',
    'info.source': '数据来源：小酌店主数据库 · 坐标由Kakao地理编码',
    'info.count': '{n}家 · v{version}', 'info.dataCount': '{n}家 · 2026.11',
    'settings.title': '连接设置', 'settings.desc': '留空则以演示模式运行。anon key为公开密钥。',
    'settings.supabaseUrl': 'Supabase URL', 'settings.anonKey': 'Supabase anon key', 'settings.kakaoKey': 'Kakao JavaScript密钥（可选）',
    'settings.tile': '地图图层', 'settings.cartoKey': 'CartoDB API密钥（可选）', 'settings.save': '保存', 'settings.cancel': '关闭',
    'settings.hint': '保存后将刷新；Supabase值有效时切换到Kakao登录和真实优惠券数据库。',
    'partner.button': '店主入驻', 'partner.aria': '店主入驻及Beer Stacks联动',
    'partner.title': '店主入驻 · Beer Stacks 联动',
    'partner.sub': '把店铺放到白天小酌客人真正会看的地图上。',
    'partner.freeTitle': '下午2点免费入驻',
    'partner.free1': '在地图、列表和搜索中展示店铺（入驻费0元）',
    'partner.free2': '用小酌通行证优惠券带来新客',
    'partner.free3': '准确展示营业时间、休息时间和露台信息',
    'partner.beerTitle': '同时注册 Beer Stacks',
    'partner.beerDesc': 'Beer Stacks是连接餐饮门店与批发商、酒厂的B2B酒类直订平台。注册店铺，跳过中间流通直接订货。',
    'partner.signup': '注册 Beer Stacks',
    'partner.contact': '入驻·合作咨询', 'partner.contactDesc': 'contact@dinegroup.net',
    'partner.note': '两项可分别进行。下午2点入驻免费，Beer Stacks注册需要营业信息。',
    'partner.close': '关闭',
    'lang.label': '语言', 'lang.ko': '한국어', 'lang.en': 'English', 'lang.ja': '日本語', 'lang.zh': '中文',
    'toast.loginFail': '登录失败：{msg}', 'toast.loggedOut': '已退出登录',
    'toast.locating': '正在确认当前位置…', 'toast.locNear': '将优先显示附近的店',
    'toast.locDenied': '位置权限已关闭，请在浏览器设置中允许。', 'toast.noGeo': '此设备无法使用位置信息',
    'toast.locUnavailable': '未能确认当前位置，请稍后再试。',
    'toast.locNone': '当前位置附近还没有已登记的店。请通过区域快捷选择其他街区。',
    'toast.shareCopied': '店铺信息已复制', 'toast.shareLink': '分享链接：{url}',
    'toast.bootFail': '无法加载应用：{msg}', 'toast.pinFormat': '请确认优惠券号码格式（例：OW2-AB12CD）',
    'toast.welcome': '{name}，祝您今天也有美好的午后小酌🍶', 'toast.useFail': '核销失败：{msg}',
    'toast.pinFail': '核销失败：{msg}',
    'hours.everyday': '每日', 'hours.weekday': '平日', 'hours.weekend': '周末', 'hours.closed': '休息', 'hours.none': '无',
    'hours.open': '{time} 开门', 'hours.daySep': '·',
    'benefit.생맥주 1잔 20% 할인': '生啤1杯8折',
    'benefit.안주 1접시 서비스': '赠送1份下酒菜',
    'benefit.웰컴 하이볼 1잔 무료': '赠送1杯欢迎Highball',
    'benefit.병맥주 1병 20% 할인': '瓶啤1瓶8折',
    'benefit.전통주 1잔 서비스': '赠送1杯传统酒',
  },
};

/* 카테고리 토큰 번역 (·로 이어진 복합 카테고리 대응) */
const CAT = {
  ko: {},
  en: {
    '수제맥주': 'Craft beer', '이자카야': 'Izakaya', '양식': 'Western', '생맥주': 'Draft beer', '와인': 'Wine',
    '칵테일': 'Cocktail', '전통주': 'Traditional liquor', '사케': 'Sake', '하이볼': 'Highball', '요리주점': 'Food pub',
    '전': 'Korean pancakes', '막걸리': 'Makgeolli', '루프탑바': 'Rooftop bar', '다이닝': 'Dining', '노포': 'Old-school pub',
    '치킨': 'Chicken', '고기': 'Meat', '브런치': 'Brunch', '레스토랑': 'Restaurant', '카페&바': 'Cafe & bar',
    '위스키': 'Whisky', '호프': 'Beer hall', '주점': 'Pub', '퓨전': 'Fusion', '일식': 'Japanese', '한식': 'Korean',
    '대형': 'Large', '야장': 'Outdoor', 'LP': 'LP', '브루어리': 'Brewery', '숯불바베큐': 'Charcoal BBQ',
    '숯불치킨': 'Charcoal chicken', '경양식': 'Western-style', '중식': 'Chinese', '카페': 'Cafe', '전집': 'Pancake house',
    '한옥': 'Hanok', '레스토랑·바': 'Restaurant & bar', '몰트바': 'Malt bar', '펍': 'Pub', '셀프 탭': 'Self-tap',
    '무알콜': 'Non-alcoholic', '안주': 'Snacks', '다이닝펍': 'Dining pub', '와인바': 'Wine bar', '바': 'Bar',
    '칵테일바': 'Cocktail bar', '위스키바': 'Whisky bar', '맥주바': 'Beer bar', '전통주점': 'Traditional pub',
    '요리': 'Food', '숯불': 'Charcoal', '루프탑': 'Rooftop', '몰트': 'Malt', '전집': 'Pancake house', '감성': 'Mood',
    '카페': 'Cafe', '코리안': 'Korean', '주류': 'Liquor',
  },
  ja: {
    '수제맥주': 'クラフトビール', '이자카야': '居酒屋', '양식': '洋食', '생맥주': '生ビール', '와인': 'ワイン',
    '칵테일': 'カクテル', '전통주': '伝統酒', '사케': '日本酒', '하이볼': 'ハイボール', '요리주점': '料理居酒屋',
    '전': 'チヂミ', '막걸리': 'マッコリ', '루프탑바': 'ルーフトップバー', '다이닝': 'ダイニング', '노포': '老舗',
    '치킨': 'チキン', '고기': '肉料理', '브런치': 'ブランチ', '레스토랑': 'レストラン', '카페&바': 'カフェ＆バー',
    '위스키': 'ウイスキー', '호프': 'ビアホール', '주점': '居酒屋', '퓨전': 'フュージョン', '일식': '和食', '한식': '韓国料理',
    '대형': '大型', '야장': '屋外席', 'LP': 'LP', '브루어리': 'ブルワリー', '숯불바베큐': '炭火BBQ',
    '숯불치킨': '炭火チキン', '경양식': '洋食', '중식': '中華', '카페': 'カフェ', '전집': 'チヂミ店',
    '한옥': '韓屋', '레스토랑·바': 'レストラン＆バー', '몰트바': 'モルトバー', '펍': 'パブ', '셀프 탭': 'セルフタップ',
    '무알콜': 'ノンアルコール', '안주': 'おつまみ', '다이닝펍': 'ダイニングパブ', '와인바': 'ワインバー', '바': 'バー',
    '칵테일바': 'カクテルバー', '위스키바': 'ウイスキーバー', '맥주바': 'ビアバー', '전통주점': '伝統酒場',
    '요리': '料理', '숯불': '炭火', '루프탑': 'ルーフトップ', '몰트': 'モルト', '전집': 'チヂミ店', '감성': '雰囲気',
    '카페': 'カフェ', '코리안': 'コリアン', '주류': '酒類',
  },
  zh: {
    '수제맥주': '精酿啤酒', '이자카야': '居酒屋', '양식': '西餐', '생맥주': '生啤', '와인': '葡萄酒',
    '칵테일': '鸡尾酒', '전통주': '传统酒', '사케': '清酒', '하이볼': 'Highball', '요리주점': '料理酒馆',
    '전': '韩式煎饼', '막걸리': '米酒', '루프탑바': '屋顶酒吧', '다이닝': '餐厅', '노포': '老店',
    '치킨': '炸鸡', '고기': '烤肉', '브런치': '早午餐', '레스토랑': '餐厅', '카페&바': '咖啡酒吧',
    '위스키': '威士忌', '호프': '啤酒屋', '주점': '酒馆', '퓨전': '融合', '일식': '日式', '한식': '韩式',
    '대형': '大型', '야장': '户外座位', 'LP': 'LP', '브루어리': '精酿厂', '숯불바베큐': '炭火烧烤',
    '숯불치킨': '炭火烤鸡', '경양식': '西式', '중식': '中式', '카페': '咖啡', '전집': '煎饼店',
    '한옥': '韩屋', '레스토랑·바': '餐厅酒吧', '몰트바': '麦芽酒吧', '펍': '酒吧', '셀프 탭': '自助酒头',
    '무알콜': '无酒精', '안주': '下酒菜', '다이닝펍': '餐酒馆', '와인바': '葡萄酒吧', '바': '酒吧',
    '칵테일바': '鸡尾酒吧', '위스키바': '威士忌吧', '맥주바': '啤酒吧', '전통주점': '传统酒馆',
    '요리': '料理', '숯불': '炭火', '루프탑': '屋顶', '몰트': '麦芽', '전집': '煎饼店', '감성': '氛围',
    '카페': '咖啡', '코리안': '韩式', '주류': '酒类',
  },
};

const DRINK = {
  ko: { '맥주': '맥주', '와인': '와인', '전통주': '전통주', '사케': '사케', '하이볼': '하이볼', '칵테일': '칵테일', '요리주점': '요리주점' },
  en: { '맥주': 'Beer', '와인': 'Wine', '전통주': 'Traditional', '사케': 'Sake', '하이볼': 'Highball', '칵테일': 'Cocktail', '요리주점': 'Food pub' },
  ja: { '맥주': 'ビール', '와인': 'ワイン', '전통주': '伝統酒', '사케': '日本酒', '하이볼': 'ハイボール', '칵테일': 'カクテル', '요리주점': '料理居酒屋' },
  zh: { '맥주': '啤酒', '와인': '葡萄酒', '전통주': '传统酒', '사케': '清酒', '하이볼': 'Highball', '칵테일': '鸡尾酒', '요리주점': '料理酒馆' },
};

const DAY = { ko: { '일': '일', '월': '월', '화': '화', '수': '수', '목': '목', '금': '금', '토': '토' },
  en: { '일': 'Sun', '월': 'Mon', '화': 'Tue', '수': 'Wed', '목': 'Thu', '금': 'Fri', '토': 'Sat' },
  ja: { '일': '日', '월': '月', '화': '火', '수': '水', '목': '木', '금': '金', '토': '土' },
  zh: { '일': '日', '월': '一', '화': '二', '수': '三', '목': '四', '금': '五', '토': '六' } };

function detect() {
  let saved = '';
  try { saved = localStorage.getItem('owhoo2.lang') || ''; } catch (e) {}
  if (CODES.includes(saved)) return saved;
  const nav = (navigator.languages && navigator.languages[0]) || navigator.language || 'ko';
  const l = String(nav).toLowerCase();
  if (l.startsWith('en')) return 'en';
  if (l.startsWith('ja')) return 'ja';
  if (l.startsWith('zh')) return 'zh';
  return 'ko';
}

let current = detect();

export function getLang() { return current; }
export function isKo() { return current === 'ko'; }
export function setLang(lang) {
  if (!CODES.includes(lang)) return current;
  current = lang;
  try { localStorage.setItem('owhoo2.lang', lang); } catch (e) {}
  return current;
}

export function t(key, vars) {
  const pack = DICT[current] || DICT.ko;
  let s = pack[key];
  if (s == null) s = DICT.ko[key];
  if (s == null) s = key;
  if (vars) {
    Object.keys(vars).forEach((k) => { s = s.split('{' + k + '}').join(String(vars[k])); });
  }
  return s;
}

export const REGION_OF = {
  '성수': '서울', '을지로': '서울', '마포': '서울', '강남·잠실': '서울', '용산·종로': '서울',
  '안양': '수도권', '수원': '수도권', '분당·판교': '수도권', '일산·파주': '수도권', '인천·송도': '수도권', '동탄': '수도권',
  '대전·세종': '충청', '부산': '영남', '대구': '영남', '광주·전주': '호남', '강원': '강원', '제주': '제주',
};

export function shortArea(a) { const v = t('areaShort.' + a); return v === 'areaShort.' + a ? translateArea(a) : v; }

export function translateRegion(r) { return t('region.' + r) === 'region.' + r ? r : t('region.' + r); }

export function translateArea(a) { return t('area.' + a) === 'area.' + a ? a : t('area.' + a); }
export function translateZone(z) { return t('zone.' + z) === 'zone.' + z ? z : t('zone.' + z); }
export function translateDrink(d) { return (DRINK[current] || {})[d] || d; }
function splitTop(str) {
  const out = [];
  let cur = '';
  let depth = 0;
  for (const ch of String(str)) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === '·' && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}
function catToken(tok) {
  const map = CAT[current] || {};
  const k = String(tok).trim();
  if (!k) return k;
  if (map[k]) return map[k];
  const paren = /^(.*?)\((.*)\)\s*$/.exec(k);
  if (paren) {
    const inner = paren[2].split(/[·,\/]/).map((x) => catToken(x)).join(', ');
    return catToken(paren[1]) + ' (' + inner + ')';
  }
  const words = k.split(/\s+/);
  if (words.length > 1) return words.map((w) => catToken(w)).join(' ');
  return map[k.replace(/\s+/g, '')] || k;
}
export function translateCategory(cat) {
  if (!cat) return '';
  return splitTop(cat).map(catToken).join(' · ');
}
export function localizeDays(str) {
  const raw = String(str || '');
  if (current === 'ko') return raw;
  if (!raw) return raw;
  if (raw === '매일' || raw === '연중무휴') return t('hours.everyday');
  if (raw === '평일') return t('hours.weekday');
  if (raw === '주말') return t('hours.weekend');
  const d = DAY[current] || DAY.ko;
  return raw.replace(/[일월화수목금토]/g, (m) => d[m] || m).replace(/~/g, '–');
}
export function benefitTitle(title) {
  const key = 'benefit.' + title;
  const v = t(key);
  return v === key ? title : v;
}
export function benefitNote(note) {
  if (current === 'ko') return note;
  if (!note) return '';
  return note
    .replace(/2인 이상 방문 시/g, current === 'ja' ? '2名以上で来店時' : current === 'zh' ? '2人以上到店时' : 'for 2+ guests')
    .replace(/테이블당 1회/g, current === 'ja' ? 'テーブル1回' : current === 'zh' ? '每桌1次' : 'once per table')
    .replace(/안주 주문 시/g, current === 'ja' ? 'おつまみ注文時' : current === 'zh' ? '点下酒菜时' : 'with a food order')
    .replace(/전 메뉴 주문 시/g, current === 'ja' ? '全メニュー注文時' : current === 'zh' ? '点任意菜单时' : 'with any order')
    .replace(/9,000원 이하 안주 중 1종/g, current === 'ja' ? '9,000ウォン以下のおつまみ1品' : current === 'zh' ? '9,000韩元以下下酒菜1份' : 'one snack under ₩9,000')
    .replace(/1잔/g, current === 'ja' ? '1杯' : current === 'zh' ? '1杯' : 'one glass')
    .replace(/1병/g, current === 'ja' ? '1本' : current === 'zh' ? '1瓶' : 'one bottle')
    .replace(/1접시/g, current === 'ja' ? '1皿' : current === 'zh' ? '1份' : 'one plate');
}

export function applyStaticI18n(root) {
  const doc = root || document;
  doc.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.getAttribute('data-i18n')); });
  doc.querySelectorAll('[data-i18n-ph]').forEach((el) => { el.setAttribute('placeholder', t(el.getAttribute('data-i18n-ph'))); });
  doc.querySelectorAll('[data-i18n-aria]').forEach((el) => { el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria'))); });
  document.title = t('app.title');
  const m = document.querySelector('meta[name="description"]');
  if (m) m.setAttribute('content', t('meta.description'));
  const og = document.querySelector('meta[property="og:description"]');
  if (og) og.setAttribute('content', t('app.slogan'));
  document.documentElement.lang = current;
}

export function langLabel(code) {
  const l = LANGS.find((x) => x.code === code);
  return l ? l.label : 'KO';
}
