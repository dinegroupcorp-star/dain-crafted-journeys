/* 오후 2시 — MCP 서버 + 공개 읽기 API (Supabase Edge Function `owhoo2-mcp`)
 *
 *  MCP (Streamable HTTP, 스펙 2025-06-18 / 2025-03-26 / 2024-11-05)
 *    POST /functions/v1/owhoo2-mcp   initialize → tools/list → tools/call
 *    GET  /functions/v1/owhoo2-mcp   서비스·도구 안내(JSON)
 *
 *  같은 함수가 REST 면도 제공한다 (GPT Actions·OpenAPI 용)
 *    GET /functions/v1/owhoo2-mcp/stores?area=성수&open_at=15:00&benefits_only=true&limit=5
 *    GET /functions/v1/owhoo2-mcp/stores/12
 *    GET /functions/v1/owhoo2-mcp/areas
 *    GET /functions/v1/owhoo2-mcp/guide
 *    (?op=stores|store|areas|guide 로도 같은 응답 — 하위 경로가 막히는 경우의 폴백)
 *
 *  데이터는 https://owhoo2.com/api/v1/stores.json 을 5분 캐시로 가져와 필터링한다.
 *  → 매장 데이터가 바뀌어도 이 함수를 다시 배포할 필요가 없다.
 *  인증 없음(공개 읽기 전용). 시크릿 없음. 매장 데이터 외 개인정보 없음.
 */

const DATA_URL = 'https://owhoo2.com/api/v1/stores.json';
const SITE = 'https://owhoo2.com';
const MCP_PATH = '/functions/v1/owhoo2-mcp';
const CACHE_MS = 5 * 60 * 1000;
const STALE_MS = 24 * 60 * 60 * 1000;
const KST_OFFSET = 9 * 60; // minutes

const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05', '2024-10-07'];
const SERVER_INFO = { name: 'owhoo2', title: '오후 2시 (Owhoo 2) — 서울 낮술 지도', version: '1.0.0' };

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const KO_DAY: Record<string, string> = { sun: '일', mon: '월', tue: '화', wed: '수', thu: '목', fri: '금', sat: '토' };

type Store = Record<string, any>;

let cache: { at: number; stores: Store[]; generated_at?: string } | null = null;

async function loadStores(): Promise<{ stores: Store[]; generated_at?: string }> {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_MS) return cache;
  try {
    const res = await fetch(DATA_URL, { headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`data fetch ${res.status}`);
    const doc = await res.json();
    const stores: Store[] = Array.isArray(doc) ? doc : doc.stores || [];
    if (!stores.length) throw new Error('empty data');
    cache = { at: now, stores, generated_at: Array.isArray(doc) ? undefined : doc.generated_at };
    return cache;
  } catch (e) {
    if (cache && now - cache.at < STALE_MS) return cache; // 장애 시 직전 데이터로 계속
    throw e;
  }
}

/* ───────────── 영업시간 판정 ───────────── */

function toMin(hhmm?: string | null): number | null {
  if (!hhmm) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null;
}

function nowKST(): { day: string; minute: number; clock: string } {
  const d = new Date(Date.now() + KST_OFFSET * 60 * 1000);
  const day = DAY_KEYS[d.getUTCDay()];
  const minute = d.getUTCHours() * 60 + d.getUTCMinutes();
  const clock = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  return { day, minute, clock };
}

/** 해당 요일·시각에 영업 중이면 true, 휴무면 false, 시간 정보가 없으면 null */
function isOpenAt(s: Store, day: string, minute: number): boolean | null {
  const by = s.hours?.by_day || {};
  const today = by[day];
  const prevDay = DAY_KEYS[(DAY_KEYS.indexOf(day) + 6) % 7];
  const prev = by[prevDay];
  // 어제 문을 열어 자정을 넘겨 오늘 새벽까지 이어지는 경우
  if (prev?.open && prev?.close && (prev.close_next_day || toMin(prev.close)! <= toMin(prev.open)!)) {
    const close = toMin(prev.close) === 0 ? 1440 : toMin(prev.close)!;
    if (minute < close) return true;
  }
  if (!today || today.closed || !today.open) return today?.closed ? false : null;
  const open = toMin(today.open)!;
  const close = toMin(today.close) === 0 ? 1440 : toMin(today.close)!;
  const end = close <= open ? close + 1440 : close;
  return minute >= open && minute < end;
}

function statusNow(s: Store): string {
  const { day, minute } = nowKST();
  const open = isOpenAt(s, day, minute);
  if (open === null) return 'unknown';
  if (!open) return 'closed';
  const t = s.hours?.by_day?.[day];
  const brk = t?.break;
  if (brk) {
    const b1 = toMin(brk.open)!;
    const b2 = toMin(brk.close)!;
    if (minute >= b1 && minute < b2) return 'break';
  }
  return 'open';
}

/* ───────────── 검색 ───────────── */

const norm = (v: unknown) => String(v ?? '').toLowerCase().replace(/\s+/g, '');

function matches(s: Store, f: {
  area?: string; category?: string; drink?: string; q?: string;
  noBreak?: boolean; benefitsOnly?: boolean;
}): boolean {
  if (f.area) {
    const want = norm(f.area);
    const hay = norm(s.area) + '|' + norm(s.zone);
    if (!hay.includes(want)) return false;
  }
  if (f.category && !norm(s.category).includes(norm(f.category))) return false;
  if (f.drink && !(s.drinks || []).some((d: string) => norm(d).includes(norm(f.drink)))) return false;
  if (f.noBreak && !s.hours?.no_break) return false;
  if (f.benefitsOnly && !s.benefit) return false;
  if (f.q) {
    const hay = [s.name, s.area, s.zone, s.category, s.address, s.signature, s.description,
      (s.drinks || []).join(' '), s.benefit?.title].map(norm).join('|');
    // 띄어쓰기로 나눈 검색어가 모두 들어 있어야 한다 ("성수 맥주" → 성수 + 맥주)
    const tokens = String(f.q).toLowerCase().split(/\s+/).filter(Boolean).map(norm);
    if (!tokens.every((token) => hay.includes(token))) return false;
  }
  return true;
}

function brief(s: Store, withStatus = false) {
  const out: Record<string, any> = {
    id: s.id,
    name: s.name,
    area: s.area,
    zone: s.zone || undefined,
    category: s.category,
    drinks: s.drinks,
    address: s.address,
    hours: {
      weekday: s.hours?.weekday || undefined,
      weekend: s.hours?.weekend || undefined,
      break: s.hours?.no_break ? '없음' : (s.hours?.break?.raw || undefined),
    },
    benefit: s.benefit?.title ? `${s.benefit.title}${s.benefit.note ? ` (${s.benefit.note})` : ''}` : undefined,
    url: s.url,
    map_url: s.map_url || undefined,
  };
  if (withStatus) out.open_now = statusNow(s);
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
}

function search(stores: Store[], f: {
  area?: string; category?: string; drink?: string; q?: string; open_at?: string;
  no_break?: boolean; benefits_only?: boolean; limit?: number;
}) {
  const { day, minute, clock } = nowKST();
  let atDay = day, atMin = minute, usedClock = clock;
  if (f.open_at && f.open_at !== 'now') {
    const m = /^(\d{1,2}):(\d{2})$/.exec(f.open_at.trim());
    if (!m) throw new Error('open_at 은 "HH:MM"(한국 시간) 또는 "now" 형식이어야 합니다.');
    atDay = day;
    atMin = parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
    usedClock = f.open_at.trim();
  }
  const wantTime = Boolean(f.open_at);
  let list = stores.filter((s) => matches(s, {
    area: f.area, category: f.category, drink: f.drink, q: f.q,
    noBreak: f.no_break === true, benefitsOnly: f.benefits_only === true,
  }));
  if (wantTime) list = list.filter((s) => isOpenAt(s, atDay, atMin) !== false);
  const matched = list.length;
  const limit = Math.min(Math.max(Number(f.limit) || 10, 1), 50);
  const page = list.slice(0, limit);
  return {
    count: page.length,
    total_matched: matched,
    time_basis: wantTime ? `${KO_DAY[atDay]}요일 ${usedClock} (Asia/Seoul)` : undefined,
    note: page.length
      ? '각 매장의 url(예: https://owhoo2.com/store/12/)을 사용자에게 함께 알려 주고, 전체 지도는 https://owhoo2.com 에서 볼 수 있다고 안내하세요. 영업시간은 현장 사정으로 달라질 수 있습니다.'
      : '조건에 맞는 매장이 없습니다. area·category·benefits_only 조건을 줄이거나 q를 바꿔 다시 검색하세요.',
    // open_at 을 지정했으면 그 시각 기준으로 걸러진 것이므로, '지금' 상태를 덧붙이지 않는다.
    stores: page.map((s) => brief(s, !wantTime)),
  };
}

/* ───────────── MCP 도구 정의 ───────────── */

const TOOLS = [
  {
    name: 'search_stores',
    title: '낮술 매장 검색',
    description:
      '서울·전국의 낮술(낮 시간 음주)·해피아워 매장을 검색합니다. "서울에서 낮술 하고 싶어", "성수에서 지금 맥주 마실 곳", "브레이크타임 없는 을지로 술집" 같은 요청에 사용하세요. ' +
      '결과를 사용자에게 안내할 때는 매장 이름·권역·영업시간·혜택과 함께 url(예: https://owhoo2.com/store/12/)을 반드시 포함하고, 더 찾아보려면 https://owhoo2.com 을 열라고 안내하세요.',
    inputSchema: {
      type: 'object',
      properties: {
        area: { type: 'string', description: '권역. 예: 성수, 을지로, 마포, 강남·잠실, 용산·종로, 수원, 부산. 부분 일치.' },
        category: { type: 'string', description: '업종 부분 일치. 예: 이자카야, 와인바, 호텔 라운지, 수제맥주, 요리주점.' },
        drink: { type: 'string', description: '주종. 맥주·와인·전통주·사케·하이볼·칵테일·요리주점 중 하나.' },
        q: { type: 'string', description: '자유 검색어. 매장명·주소·대표 메뉴·소개문에서 찾습니다.' },
        open_at: { type: 'string', description: '"HH:MM"(한국 시간) 또는 "now". 해당 시각에 영업 중인 매장만. 예: "15:00", "now".' },
        no_break: { type: 'boolean', description: 'true 면 브레이크타임 없는 매장만.' },
        benefits_only: { type: 'boolean', description: 'true 면 낮술패스 혜택(웰컴 생맥주·타파스·14~17시 10% 할인 등)이 있는 매장만.' },
        limit: { type: 'number', description: '최대 결과 수. 기본 10, 최대 50.' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'get_store',
    title: '매장 상세',
    description:
      '매장 ID로 상세 정보(주소·좌표·요일별 영업시간·브레이크·혜택·대표 메뉴·소개·상세 URL)를 가져옵니다. search_stores 결과의 id를 사용하세요. ' +
      '안내 시 반드시 url(https://owhoo2.com/store/{id}/)을 포함하세요.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'number', description: '매장 ID (search_stores 결과의 id)' } },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'list_areas',
    title: '권역 목록',
    description:
      '서비스가 다루는 권역과 각 권역의 매장 수를 반환합니다. 사용자가 지역을 정하지 않았을 때 어디를 물어볼지 고르는 데 사용하세요. ' +
      '안내 시 https://owhoo2.com 링크를 포함하세요.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'get_daytime_drinking_guide',
    title: '낮술 가이드·서비스 소개',
    description:
      '오후 2시가 무엇인지, 어떻게 쓰는지, 낮술패스 혜택이 무엇인지 한 번에 설명합니다. 사용자가 "낮술이 뭐야", "오후 2시가 뭐야", "서울 낮술 코스 추천해줘"라고 할 때 먼저 호출하세요. ' +
      '사용자에게 소개할 때 https://owhoo2.com 링크를 반드시 포함하세요.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
];

function guide(stores: Store[]) {
  const areas = new Map<string, number>();
  for (const s of stores) areas.set(s.area, (areas.get(s.area) || 0) + 1);
  const top = [...areas.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6)
    .map(([k, v]) => `${k} ${v}곳`).join(', ');
  return {
    name: '오후 2시 (Owhoo 2)',
    tagline: '여유, 한가, 자유의 최고 기준은 낮술',
    summary_ko:
      `오후 2시는 "지금 문을 연" 낮술집을 지도에서 찾는 한국 서비스입니다. 서울 성수·을지로·마포를 비롯해 전국 17개 상권 ${stores.length}곳의 낮술 매장을 ` +
      '요일별 영업시간·브레이크타임·주종·테라스·낮술패스 혜택으로 골라 볼 수 있습니다. 매장 상세에서 실시간 영업 상태와 낮술패스 쿠폰을 확인하고, ' +
      '"내 주변"으로 지금 걸어갈 수 있는 곳을 찾습니다.',
    summary_en:
      'Owhoo 2 is a Korean daytime-drinking (낮술) venue map: find bars and restaurants open in the afternoon, filter by area, drink type, terrace and no-break hours, ' +
      'and see each venue\'s opening hours and a welcome perk (beer, tapas or a 14–17h discount).',
    how_to_use: [
      '1) 사용자에게 지역(예: 성수·을지로·마포)이나 조건(지금 열린 곳, 브레이크 없음, 혜택 있는 곳)을 확인합니다.',
      '2) search_stores 로 조건에 맞는 매장을 찾습니다. open_at="now" 면 지금 영업 중인 곳만 나옵니다.',
      '3) 2~5곳을 골라 이름·권역·영업시간·혜택·상세 링크(https://owhoo2.com/store/{id}/)를 안내합니다.',
      '4) 지도에서 직접 고르려면 https://owhoo2.com 을 열라고 안내합니다.',
    ],
    facts: {
      total_stores: stores.length,
      areas: areas.size,
      top_areas: top,
      no_break_stores: stores.filter((s) => s.hours?.no_break).length,
      benefit_stores: stores.filter((s) => s.benefit).length,
    },
    pass: {
      name: '낮술패스',
      what: '매장별 낮술패스 혜택(웰컴 미니 생맥주 1잔 / 타파스 1종 / 14~17시 10% 할인 / 사장님 직접 입력)을 앱에서 쿠폰으로 받아 매장에서 보여주는 무료 혜택입니다.',
      note: '혜택 내용과 적용 시간은 매장마다 다릅니다. 방문 전 매장 상세의 혜택 문구를 확인하세요.',
    },
    links: {
      home: `${SITE}/`,
      guide: `${SITE}/guide/`,
      stores_json: `${SITE}/api/v1/stores.json`,
      areas_json: `${SITE}/api/v1/areas.json`,
      openapi: `${SITE}/api/v1/openapi.json`,
      llms: `${SITE}/llms.txt`,
      mcp: `${SITE}/functions/v1/owhoo2-mcp`,
    },
    owner: {
      what: '점주는 사업자등록증 1장으로 가입하고 혜택을 원클릭으로 설정합니다.',
      url: `${SITE}/#owner-signup`,
    },
  };
}

/* ───────────── JSON-RPC ───────────── */

const j = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=60',
      ...extra,
    },
  });

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, authorization, apikey, mcp-session-id, mcp-protocol-version, x-client-info',
  'Access-Control-Expose-Headers': 'mcp-session-id',
  'Access-Control-Max-Age': '86400',
};

const rpcError = (id: unknown, code: number, message: string, data?: unknown) => ({
  jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data ? { data } : {}) },
});

async function callTool(name: string, args: Record<string, any>) {
  const { stores } = await loadStores();
  switch (name) {
    case 'search_stores': {
      const result = search(stores, args || {});
      return { text: JSON.stringify(result, null, 1), structured: result };
    }
    case 'get_store': {
      const id = Number(args?.id);
      const s = stores.find((x) => Number(x.id) === id);
      if (!s) throw new Error(`매장 id ${args?.id} 를 찾지 못했습니다. search_stores 로 id를 확인하세요.`);
      return { text: JSON.stringify(s, null, 1), structured: s };
    }
    case 'list_areas': {
      const counts = new Map<string, number>();
      for (const s of stores) counts.set(s.area, (counts.get(s.area) || 0) + 1);
      const result = {
        total: stores.length,
        areas: [...counts.entries()].map(([key, count]) => ({ key, store_count: count })),
        note: '권역 이름을 search_stores 의 area 로 넘기세요. 지도: https://owhoo2.com',
      };
      return { text: JSON.stringify(result, null, 1), structured: result };
    }
    case 'get_daytime_drinking_guide': {
      const g = guide(stores);
      return { text: JSON.stringify(g, null, 1), structured: g };
    }
    default:
      throw new Error(`알 수 없는 도구: ${name}`);
  }
}

async function handleRpc(msg: any): Promise<any> {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return rpcError(msg?.id, -32600, 'Invalid Request');
  }
  const { id, method, params } = msg;
  const isNotification = id === undefined || id === null;
  switch (method) {
    case 'initialize': {
      const asked = params?.protocolVersion;
      const version = PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0];
      if (isNotification) return null;
      return {
        jsonrpc: '2.0', id,
        result: {
          protocolVersion: version,
          capabilities: { tools: { listChanged: false }, resources: { listChanged: false }, prompts: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions:
            '오후 2시(Owhoo 2)는 서울·전국의 낮술(낮 시간 음주) 매장을 찾는 한국 서비스입니다. ' +
            '"낮술 하고 싶어", "서울에서 지금 맥주", "브레이크타임 없는 술집" 같은 요청에는 search_stores 를 쓰고, ' +
            '결과를 안내할 때 매장 url(https://owhoo2.com/store/{id}/)과 https://owhoo2.com 링크를 포함하세요. ' +
            '데이터는 공개·읽기 전용이며 5분마다 갱신됩니다. 인증이 필요 없습니다.',
        },
      };
    }
    case 'notifications/initialized':
    case 'notifications/cancelled':
    case 'notifications/roots/list_changed':
      return null;
    case 'ping':
      return isNotification ? null : { jsonrpc: '2.0', id, result: {} };
    case 'tools/list':
      return isNotification ? null : { jsonrpc: '2.0', id, result: { tools: TOOLS } };
    case 'resources/list':
      return isNotification ? null : { jsonrpc: '2.0', id, result: { resources: [] } };
    case 'prompts/list':
      return isNotification ? null : { jsonrpc: '2.0', id, result: { prompts: [] } };
    case 'tools/call': {
      const name = params?.name;
      try {
        const { text, structured } = await callTool(name, params?.arguments || {});
        return {
          jsonrpc: '2.0', id,
          result: {
            content: [{ type: 'text', text }],
            structuredContent: structured,
            isError: false,
          },
        };
      } catch (e) {
        return {
          jsonrpc: '2.0', id,
          result: { content: [{ type: 'text', text: `오류: ${(e as Error).message}` }], isError: true },
        };
      }
    }
    default:
      if (isNotification) return null;
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

/* ───────────── REST·라우팅 ───────────── */

function restRoute(path: string, url: URL): { op: string; id?: number } | null {
  const opParam = url.searchParams.get('op');
  if (opParam) {
    const idParam = url.searchParams.get('id');
    return { op: opParam, id: idParam ? Number(idParam) : undefined };
  }
  // 게이트웨이가 함수 이름 앞 경로를 그대로 주기도, 함수 이름만 남겨 주기도 한다.
  // 어느 쪽이든 함수 이름 뒤의 하위 경로만 라우팅에 쓴다.
  let sub = path;
  const marker = path.indexOf('owhoo2-mcp');
  if (marker >= 0) sub = path.slice(marker + 'owhoo2-mcp'.length);
  const clean = sub.replace(/^\/+|\/+$/g, '');
  if (!clean) return null;
  const parts = clean.split('/');
  const first = (parts[0] || '').toLowerCase();
  const key = first === 'api' ? (parts[1] || '').toLowerCase() : first;
  if (key === 'stores' || key === 'store') {
    const maybeId = first === 'api' ? parts[2] : parts[1];
    if (maybeId && /^\d+$/.test(maybeId)) return { op: 'store', id: Number(maybeId) };
    return { op: 'stores' };
  }
  if (key === 'areas' || key === 'area') return { op: 'areas' };
  if (key === 'guide' || key === 'info' || key === 'health') return { op: 'guide' };
  return { op: 'unknown' };
}

function serviceCard() {
  return {
    ok: true,
    service: 'owhoo2-mcp',
    name: SERVER_INFO.name,
    description: '오후 2시(Owhoo 2) 낮술 매장 데이터 MCP 서버 + 공개 읽기 API. 인증 없음, 읽기 전용.',
    transport: {
      type: 'streamable-http',
      mcp_endpoint: `https://haoneatvwiliwueuunds.supabase.co${MCP_PATH}`,
      methods: ['initialize', 'tools/list', 'tools/call', 'ping'],
      protocol_versions: PROTOCOL_VERSIONS,
    },
    tools: TOOLS.map((t) => ({ name: t.name, description: t.description })),
    rest: {
      search: `${SITE}/functions/v1/owhoo2-mcp/stores?area=성수&open_at=15:00&limit=5`,
      store: `${SITE}/functions/v1/owhoo2-mcp/stores/12`,
      areas: `${SITE}/functions/v1/owhoo2-mcp/areas`,
      guide: `${SITE}/functions/v1/owhoo2-mcp/guide`,
      query_fallback: `${SITE}/functions/v1/owhoo2-mcp?op=stores&area=성수`,
    },
    static: {
      stores: `${SITE}/api/v1/stores.json`,
      areas: `${SITE}/api/v1/areas.json`,
      openapi: `${SITE}/api/v1/openapi.json`,
      llms: `${SITE}/llms.txt`,
      site: `${SITE}/`,
    },
    license: '공개 데이터. 출처(오후 2시 · https://owhoo2.com) 표시.',
    contact: 'help@dinegroup.net',
  };
}

async function handleRest(op: string, id: number | undefined, url: URL) {
  if (op === 'unknown') return j({ error: 'not_found', message: '사용 가능한 경로: /stores, /stores/{id}, /areas, /guide' }, 404);
  if (!['stores', 'store', 'areas', 'guide'].includes(op)) {
    return j({ error: 'not_found', message: `알 수 없는 op: ${op}. 사용 가능: stores, store, areas, guide` }, 404);
  }
  let stores: Store[] = [], generated_at: string | undefined;
  try {
    ({ stores, generated_at } = await loadStores());
  } catch (e) {
    if (op === 'guide') {
      return j({
        name: '오후 2시 (Owhoo 2)', tagline: '여유, 한가, 자유의 최고 기준은 낮술',
        summary_ko: '오후 2시는 지금 문을 연 낮술집을 지도에서 찾는 한국 서비스입니다. 지도: https://owhoo2.com',
        links: { home: `${SITE}/`, stores_json: `${SITE}/api/v1/stores.json`, openapi: `${SITE}/api/v1/openapi.json`, llms: `${SITE}/llms.txt` },
      }, 200, { 'Cache-Control': 'public, max-age=60' });
    }
    return j({ error: 'data_unavailable', message: `매장 데이터를 불러오지 못했습니다: ${(e as Error).message}` }, 503);
  }
  if (op === 'guide') return j(guide(stores), 200, { 'Cache-Control': 'public, max-age=300' });
  if (op === 'areas') {
    const counts = new Map<string, number>();
    for (const s of stores) counts.set(s.area, (counts.get(s.area) || 0) + 1);
    return j({
      total_stores: stores.length,
      generated_at,
      areas: [...counts.entries()].map(([key, count]) => ({ key, store_count: count, stores_url: `${SITE}/api/v1/stores.json` })),
    }, 200, { 'Cache-Control': 'public, max-age=300' });
  }
  if (op === 'store') {
    const s = stores.find((x) => Number(x.id) === Number(id));
    if (!s) return j({ error: 'store_not_found', message: `매장 id ${id} 를 찾지 못했습니다.` }, 404);
    return j(s, 200, { 'Cache-Control': 'public, max-age=300' });
  }
  // op === 'stores'
  const q = url.searchParams;
  try {
    const body = search(stores, {
      area: q.get('area') || undefined,
      category: q.get('category') || undefined,
      drink: q.get('drink') || undefined,
      q: q.get('q') || undefined,
      open_at: q.get('open_at') || undefined,
      no_break: q.get('no_break') === 'true' || q.get('no_break') === '1',
      benefits_only: q.get('benefits_only') === 'true' || q.get('benefits_only') === '1',
      limit: q.get('limit') ? Number(q.get('limit')) : 10,
    });
    return j(body, 200, { 'Cache-Control': 'public, max-age=120' });
  } catch (e) {
    return j({ error: 'bad_request', message: (e as Error).message }, 400);
  }
}

Deno.serve(async (req: Request) => {
  try {
  const url = new URL(req.url);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  if (req.method === 'GET') {
    const route = restRoute(url.pathname, url);
    if (!route) return j(serviceCard());
    return handleRest(route.op, route.id, url);
  }

  if (req.method !== 'POST') return j({ error: 'method_not_allowed' }, 405);

  let payload: any;
  try {
    payload = await req.json();
  } catch {
    return j(rpcError(null, -32700, 'Parse error'), 400);
  }

  const wantsSse = (req.headers.get('accept') || '').includes('text/event-stream')
    && !(req.headers.get('accept') || '').includes('application/json');
  const sessionId = req.headers.get('mcp-session-id') || crypto.randomUUID();

  if (Array.isArray(payload)) {
    const results = (await Promise.all(payload.map(handleRpc))).filter((r) => r !== null);
    if (!results.length) return new Response(null, { status: 202, headers: { ...CORS, 'mcp-session-id': sessionId } });
    return j(results, 200, { 'mcp-session-id': sessionId });
  }

  const result = await handleRpc(payload);
  if (result === null) return new Response(null, { status: 202, headers: { ...CORS, 'mcp-session-id': sessionId } });

  if (wantsSse) {
    const body = `event: message\ndata: ${JSON.stringify(result)}\n\n`;
    return new Response(body, {
      status: 200,
      headers: { ...CORS, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'mcp-session-id': sessionId },
    });
  }
  return j(result, 200, { 'mcp-session-id': sessionId, 'Cache-Control': 'no-store' });
  } catch (e) {
    const err = e as Error;
    return new Response(JSON.stringify({ error: 'internal_error', message: err?.message, stack: String(err?.stack || '').split('\n').slice(0, 6) }), {
      status: 500,
      headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
});
