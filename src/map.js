/* 지도 엔진 어댑터
 * 앱은 엔진 API만 알고, 타일·SDK 교체는 여기서만 한다.
 *   엔진 API: setPins / setCenter / setHome / fitPoints / setMe / invalidate / getBounds / onMoveEnd / destroy
 *   onMoveEnd(cb) 의 cb 는 { user: true|false } 를 받는다 — 앱이 프로그램으로 옮긴(setCenter·fitPoints·setHome·nudge) 것이 아니라
 *   사용자가 지도를 드래그·줌해서 옮겼을 때만 user=true 다.
 *
 * 기본: Leaflet + CartoDB Voyager(고대비·깔끔)
 * 카카오: KAKAO_JS_KEY + 도메인 등록 후 CONFIG.TILE_PROVIDER='kakao' 로 전환.
 *        (미등록 상태에서는 자동으로 Leaflet으로 폴백하고 안내 로그만 남긴다)
 */
import { CONFIG, isKakaoConfigured } from './config.js?v=31';
import { t, getLang, translateArea, translateRegion, REGION_OF } from './i18n.js?v=58';

/* ─── 지도 표시 범위 ───
 * 기본 화면과 이동·축소에서 북한 지역이 나오지 않도록 남한 범위로 묶는다.
 *   north 38.34 — 휴전선(DMZ) 이남. 가장 북쪽 매장(속초 38.204)까지는 충분히 들어온다.
 */
export const SOUTH_KOREA = { south: 32.9, north: 38.34, west: 124.2, east: 132.3 };
/* 전국을 한 화면에 담아도 남한만 보이는 최대 축소 (Leaflet 등가 줌 / 카카오 레벨) */
export const MAP_MIN_ZOOM = 8;
export const MAP_MAX_LEVEL = 12;
/* 첫 화면 — 수도권(서울) 중심. 전국 기준으로 맞추면 화면 위로 북한이 들어온다. */
export const HOME_VIEW = { lat: 37.5447, lng: 127.012, zoom: 11.9 };

export const TILE_PROVIDERS = {
  /* 기본: OpenStreetMap 표준 타일 (API 키 불필요) + CSS 톤 보정으로 고대비·저채도 처리 */
  osm: {
    label: 'OpenStreetMap (키 불필요)',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    subdomains: 'abc',
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19,
    tone: true,
    background: '#EFE9DF',
  },
  /* CartoDB Voyager: 2026년부터 API 키 필요 — 키 발급 후 아래 URL의 {key} 를 채워 쓰면 된다. */
  carto: {
    label: 'CartoDB Voyager (키 필요)',
    url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?api_key={key}',
    subdomains: 'abcd',
    attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
    maxZoom: 20,
    requiresKey: true,
    background: '#EDE7DA',
  },
  cartoLight: {
    label: 'CartoDB Positron (키 필요)',
    url: 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png?api_key={key}',
    subdomains: 'abcd',
    attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
    maxZoom: 20,
    requiresKey: true,
    background: '#F2EFE9',
  },
};

export const STATUS_COLOR = {
  open: '#F26B21',
  break: '#9B938A',
  before: '#3A6BD8',
  after: '#8C857C',
  dayoff: '#B5AEA5',
};


/* 화면 여백 — 모바일에서는 하단 목록 시트(38vh)를 피해 핀이 보이도록 위로 몰아준다 */
function fitPad() {
  if (typeof window !== 'undefined' && window.innerWidth < 900) {
    return { paddingTopLeft: [36, 160], paddingBottomRight: [36, 340] };
  }
  return { paddingTopLeft: [46, 198], paddingBottomRight: [84, 112] };
}

/** 지도 위 핀 마크업 (Leaflet divIcon / 카카오 이미지 공용) */
export function pinHtml(store, status, opts = {}) {
  const label = store.short && store.short.length > 9 ? store.short.slice(0, 9) : store.short || store.name;
  const cls = ['pin', 'pin--' + status.code];
  if (store.pilot) cls.push('pin--pilot');
  if (opts.active) cls.push('isActive');
  return (
    '<div class="' + cls.join(' ') + '">' +
    (store.pilot ? '<span class="pinStar">★</span>' : '') +
    '<span class="pinDot"></span>' +
    '<span class="pinLabel">' + label + '</span>' +
    '</div>'
  );
}

export function pinSvgDataUrl(color, pilot) {
  const ring = pilot ? '#B8860B' : color;
  const star = pilot ? '<circle cx="30" cy="10" r="6" fill="#F5C542"/>' : '';
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="36" height="46" viewBox="0 0 36 46">' +
    star +
    '<path d="M18 1C8.6 1 1 8.6 1 18c0 12.4 17 27 17 27s17-14.6 17-27C35 8.6 27.4 1 18 1z" fill="' + ring + '" stroke="#fff" stroke-width="2.5"/>' +
    '<circle cx="18" cy="18" r="5.5" fill="#fff"/></svg>';
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

/* ─────────────────────────── Leaflet ─────────────────────────── */
class LeafletEngine {
  constructor(container, providerKey) {
    this.kind = 'leaflet';
    this.providerKey = TILE_PROVIDERS[providerKey] ? providerKey : 'carto';
    const p = TILE_PROVIDERS[this.providerKey];
    this.container = container;
    this.map = L.map(container, {
      zoomControl: false,
      attributionControl: true,
      preferCanvas: true,
      tap: false,
      minZoom: MAP_MIN_ZOOM,
      maxZoom: p.maxZoom,
      maxBounds: L.latLngBounds([SOUTH_KOREA.south, SOUTH_KOREA.west], [SOUTH_KOREA.north, SOUTH_KOREA.east]),
      maxBoundsViscosity: 1.0,
    }).setView([HOME_VIEW.lat, HOME_VIEW.lng], HOME_VIEW.zoom);
    this.map.attributionControl.setPrefix(false);
    const tileUrl = p.url.replace('{key}', encodeURIComponent(CONFIG.CARTO_API_KEY || 'NO_KEY'));
    this.tileLayer = L.tileLayer(tileUrl, {
      subdomains: p.subdomains,
      attribution: p.attribution,
      maxZoom: p.maxZoom,
      detectRetina: true,
      crossOrigin: true,
    }).addTo(this.map);
    if (p.tone) container.classList.add('tone-soft');
    this._tileErrorHandled = false;
    this.tileLayer.on('tileerror', () => {
      if (this._tileErrorHandled || this.providerKey === 'osm') return;
      this._tileErrorHandled = true;
      const osm = TILE_PROVIDERS.osm;
      this.tileLayer.setUrl(osm.url, false);
      console.info('[map] 타일 서버 응답이 없어 OpenStreetMap 으로 자동 전환했습니다.');
    });
    this.markerLayer = L.layerGroup().addTo(this.map);
    this.meMarker = null;
    this._moveCb = null;
    this._progAt = 0; // 앱이 프로그램으로 지도를 옮긴 시각 — 곧바로 오는 moveend 는 사용자 조작이 아니다
    this.map.on('moveend', () => {
      if (this._moveCb) this._moveCb({ user: performance.now() - this._progAt > 1500 });
    });
  }
  onMoveEnd(cb) {
    this._moveCb = cb;
  }
  _icon(store, status) {
    return L.divIcon({
      className: 'pinWrap',
      html: pinHtml(store, status),
      iconSize: [0, 0],
      iconAnchor: [0, 0],
    });
  }
  _clusterIcon(count, openCount, label) {
    const size = count > 40 ? 66 : count > 15 ? 58 : 48;
    const head = label ? '<b class="clusterName">' + label + '</b>' : '<b>' + count + '</b>';
    const tail = label
      ? t('unit.places', { n: count }) + ' · ' + openCount + ' ' + t('status.open')
      : openCount ? openCount + ' ' + t('status.open') : t('unit.places', { n: 0 });
    // 권역 묶음은 이름이 길어도 넘치지 않게 알약 모양으로 넓게 잡는다
    const w = label ? Math.max(size + 30, 104) : size;
    const h = label ? Math.max(size - 14, 52) : size;
    return L.divIcon({
      className: 'clusterWrap',
      html:
        '<div class="cluster' + (label ? ' cluster--area' : '') + '" style="width:' + w + 'px;height:' + h + 'px">' +
        head + '<span>' + tail + '</span></div>',
      iconSize: [w, h],
      iconAnchor: [w / 2, h / 2],
    });
  }
  /** 권역/지역 단위 묶음 (줌 ≤ 12) — 화면에서 겹치는 묶음은 하나로 합친다 */
  _areaClusters(items) {
    const AREA_CENTER = {
      '성수': [37.5446, 127.0526], '을지로': [37.5705, 126.9905], '마포': [37.5530, 126.9190],
      '안양': [37.3945, 126.9580], '수원': [37.2830, 127.0200], '강남·잠실': [37.5080, 127.0600],
      '용산·종로': [37.5450, 126.9800], '분당·판교': [37.3700, 127.1000], '일산·파주': [37.6600, 126.7700],
      '인천·송도': [37.4300, 126.6900], '동탄': [37.1900, 127.0900], '부산': [35.1600, 129.0800],
      '대구': [35.8600, 128.6000], '대전·세종': [36.4000, 127.3800], '광주·전주': [35.5000, 127.1000],
      '강원': [37.7600, 128.8800], '제주': [33.4000, 126.5300],
      '울산': [35.5384, 129.3114], '경북': [36.0500, 129.1000], '충남': [36.8000, 127.1500], '전남': [34.9000, 127.5000],
      '부천': [37.4930, 126.7750], '광명': [37.4770, 126.8600], '군포': [37.3650, 126.9370],
      '종각·명동': [37.5665, 126.9825], '구로·가산': [37.4820, 126.8920],
    };
    const z = this.map.getZoom();
    const byArea = z >= 9;
    const groups = new Map();
    items.forEach((it) => {
      const k = byArea ? (it.store.area || '기타') : (REGION_OF[it.store.area] || it.store.area || '기타');
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(it);
    });
    const entries = [];
    groups.forEach((g, key) => {
      const c = (byArea && AREA_CENTER[key]) || [g.reduce((a, b) => a + b.lat, 0) / g.length, g.reduce((a, b) => a + b.lng, 0) / g.length];
      entries.push({ keys: [key], items: g, center: c, pt: this.map.project(c, z) });
    });
    // 화면에서 74px 이내로 겹치는 묶음 합치기
    const merged = [];
    entries.forEach((e) => {
      const hit = merged.find((m) => m.pt.distanceTo(e.pt) < (byArea ? 74 : 48));
      if (!hit) { merged.push(e); return; }
      hit.keys = hit.keys.concat(e.keys);
      hit.items = hit.items.concat(e.items);
      hit.center = [hit.items.reduce((a, b) => a + b.lat, 0) / hit.items.length, hit.items.reduce((a, b) => a + b.lng, 0) / hit.items.length];
      hit.pt = this.map.project(hit.center, z);
    });
    merged.forEach((m) => {
      const regions = new Set(m.keys.map((k) => (byArea ? REGION_OF[k] : k)));
      const regionList = [...regions];
      let label;
      if (byArea && m.keys.length === 1) {
        // 권역(성수·을지로·마포…) 하나만 모인 묶음은 시·도 이름 대신 그 권역 이름으로
        label = translateArea(m.keys[0]);
      } else if (byArea) {
        // 같은 시·도 안의 여러 권역이 합쳐질 때는 시·도 이름(예: 서울) 대신 가장 큰 권역 +N
        const biggest = m.keys.slice().sort((a, b) => m.items.filter((i) => i.store.area === b).length - m.items.filter((i) => i.store.area === a).length)[0];
        label = translateArea(biggest) + ' +' + (m.keys.length - 1);
      } else if (regions.size === 1) {
        label = translateRegion(regionList[0]);
      } else if (regionList.every((r) => r === '서울' || r === '수도권')) {
        label = translateRegion('수도권');
      } else {
        const count = (r) => m.items.filter((i) => (REGION_OF[i.store.area] || i.store.area) === r).length;
        const top = regionList.slice().sort((a, b) => count(b) - count(a))[0];
        label = translateRegion(top) + ' +' + (regions.size - 1);
      }
      const openCount = m.items.filter((x) => x.status.code === 'open').length;
      const mk = L.marker(m.center, { icon: this._clusterIcon(m.items.length, openCount, label), zIndexOffset: 400 });
      mk.on('click', () => {
        this.map.flyToBounds(L.latLngBounds(m.items.map((x) => [x.lat, x.lng])), {
          ...fitPad(), maxZoom: byArea ? 15 : 13, duration: 0.7,
        });
      });
      mk.addTo(this.markerLayer);
    });
  }
  /** grid clustering: 화면 좌표 기준 92px 셀 */
  setPins(items, opts = {}) {
    this.markerLayer.clearLayers();
    if (!items.length) return;
    const z = this.map.getZoom();
    if (this.container) this.container.setAttribute('data-pinzoom', z >= 15 ? 'high' : z >= 13 ? 'mid' : 'low');
    // 한 권역만 보고 있을 때: 가까운 핀은 작은 셀로 묶어 겹침을 줄인다
    if (opts.singleArea && z >= 11) {
      this._gridClusters(items, z, z >= 15 ? 1 : 46);
      return;
    }
    if (z <= 12) {
      this._areaClusters(items);
      return;
    }
    this._gridClusters(items, z, z >= 14 ? 1 : 92);
  }
  /** 화면 좌표 기준 셀 단위 묶음 (cell=1 이면 전부 개별 핀) */
  _gridClusters(items, z, cell) {
    if (cell <= 1) {
      items.forEach((it) => this._addPin(it));
      return;
    }
    const groups = new Map();
    items.filter((it) => it.store.pilot).forEach((it) => this._addPin(it));
    items.forEach((it) => {
      if (it.store.pilot) return;
      const pt = this.map.project([it.lat, it.lng], z);
      const key = Math.floor(pt.x / cell) + ':' + Math.floor(pt.y / cell);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(it);
    });
    groups.forEach((g) => {
      if (g.length === 1) {
        this._addPin(g[0]);
        return;
      }
      const cx = g.reduce((a, b) => a + b.lat, 0) / g.length;
      const cy = g.reduce((a, b) => a + b.lng, 0) / g.length;
      const openCount = g.filter((x) => x.status.code === 'open').length;
      const mk = L.marker([cx, cy], { icon: this._clusterIcon(g.length, openCount), zIndexOffset: 400 });
      mk.on('click', () => {
        this.map.flyTo(L.latLngBounds(g.map((x) => [x.lat, x.lng])).getCenter(), Math.min(z + 2, 16), { duration: 0.6 });
      });
      mk.addTo(this.markerLayer);
    });
  }
  _addPin(it) {
    const mk = L.marker([it.lat, it.lng], {
      icon: this._icon(it.store, it.status),
      zIndexOffset: it.store.pilot ? 900 : it.status.code === 'open' ? 600 : 300,
      riseOnHover: true,
    });
    mk.on('click', () => it.onClick && it.onClick(it.store));
    mk.addTo(this.markerLayer);
  }
  setCenter(lat, lng, zoom) {
    this._progAt = performance.now();
    if (zoom) this.map.flyTo([lat, lng], Math.max(zoom, MAP_MIN_ZOOM), { duration: 0.65 });
    else this.map.panTo([lat, lng], { duration: 0.65 });
  }
  /** 첫 화면(수도권)으로 — 애니메이션 없이 */
  setHome() {
    this._progAt = performance.now();
    this.map.setView([HOME_VIEW.lat, HOME_VIEW.lng], HOME_VIEW.zoom, { animate: false });
  }
  fitPoints(points, opts = {}) {
    if (!points.length) return;
    this._progAt = performance.now();
    this.map.stop();
    const b = L.latLngBounds(points.map((p) => [p.lat, p.lng]));
    this.map.flyToBounds(b, {
      paddingTopLeft: opts.paddingTopLeft || fitPad().paddingTopLeft,
      paddingBottomRight: opts.paddingBottomRight || fitPad().paddingBottomRight,
      maxZoom: opts.maxZoom || 16,
      duration: 0.7,
    });
  }
  setMe(lat, lng) {
    if (this.meMarker) this.meMarker.remove();
    this.meMarker = L.marker([lat, lng], {
      icon: L.divIcon({
        className: 'meWrap',
        html: '<div class="mePin"><span></span></div>',
        iconSize: [0, 0],
      }),
      zIndexOffset: 1200,
      interactive: false,
    }).addTo(this.map);
  }
  boundsOf(points) {
    if (!points.length) return null;
    const b = L.latLngBounds(points.map((p) => [p.lat, p.lng]));
    return { center: b.getCenter(), zoom: this.map.getBoundsZoom(b) };
  }
  /** 화면에 보이는 지도 범위. insetBottom(px) 은 하단 목록 시트에 가려진 높이를 뺀다 */
  getBounds(insetBottom = 0) {
    const b = this.map.getBounds();
    const out = { south: b.getSouth(), north: b.getNorth(), west: b.getWest(), east: b.getEast() };
    if (insetBottom > 0) {
      const size = this.map.getSize();
      const y = size.y - insetBottom;
      if (y > 24) out.south = this.map.containerPointToLatLng([size.x / 2, y]).lat;
    }
    return out;
  }
  nudge(dy) {
    this._progAt = performance.now();
    this.map.panBy([0, dy], { animate: false });
  }
  invalidate() {
    this._progAt = performance.now();
    this.map.invalidateSize();
  }
  destroy() {
    this.map.remove();
  }
}

/* ─────────────────────────── 카카오 지도 엔진 ───────────────────────────
 * Kakao Maps JavaScript SDK 기반 엔진. Leaflet 엔진과 같은 API를 같은 UX로 구현한다.
 *   · 카카오 레벨 ↔ Leaflet 등가 줌: level ≈ 19.9 - zoom  (390×844 실측 캘리브레이션, tools/kakao-calib.html)
 *   · 묶음(권역 알약·격자) 계산은 Leaflet 엔진과 동일한 웹 메르카토르 픽셀 좌표로 처리
 *   · SDK 로드/도메인 문제로 실패하면 createMapEngine 이 Leaflet+OSM 으로 자동 폴백
 */
const KAKAO_ZOOM_OFFSET = 19.9;
const AREA_CENTER_KAKAO = {
  '성수': [37.5446, 127.0526], '을지로': [37.5705, 126.9905], '마포': [37.5530, 126.9190],
  '안양': [37.3945, 126.9580], '수원': [37.2830, 127.0200], '강남·잠실': [37.5080, 127.0600],
  '용산·종로': [37.5450, 126.9800], '분당·판교': [37.3700, 127.1000], '일산·파주': [37.6600, 126.7700],
  '인천·송도': [37.4300, 126.6900], '동탄': [37.1900, 127.0900], '부산': [35.1600, 129.0800],
  '대구': [35.8600, 128.6000], '대전·세종': [36.4000, 127.3800], '광주·전주': [35.5000, 127.1000],
  '강원': [37.7600, 128.8800], '제주': [33.4000, 126.5300],
  '울산': [35.5384, 129.3114], '경북': [36.0500, 129.1000], '충남': [36.8000, 127.1500], '전남': [34.9000, 127.5000],
  '부천': [37.4930, 126.7750], '광명': [37.4770, 126.8600], '군포': [37.3650, 126.9370],
  '종각·명동': [37.5665, 126.9825], '구로·가산': [37.4820, 126.8920],
};

function levelFromZoom(zoom) {
  return Math.min(14, Math.max(1, Math.round(KAKAO_ZOOM_OFFSET - zoom)));
}
function zoomFromLevel(level) {
  return KAKAO_ZOOM_OFFSET - level;
}
/** 웹 메르카토르 월드 픽셀 (Leaflet map.project 와 동일 규약) */
function worldPoint(lat, lng, zoom) {
  const size = 256 * Math.pow(2, zoom);
  const sin = Math.sin((lat * Math.PI) / 180);
  return {
    x: ((lng + 180) / 360) * size,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size,
  };
}
function latToWorldY(lat, zoom) {
  return worldPoint(lat, 0, zoom).y;
}
function worldYToLat(y, zoom) {
  const size = 256 * Math.pow(2, zoom);
  const n = Math.PI - (2 * Math.PI * y) / size;
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}
/** 현위치 마커 이미지 (파란 점 + 옅은 후광) */
let meImageCache = null;
function meMarkerImage() {
  if (meImageCache) return meImageCache;
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 26 26">' +
    '<circle cx="13" cy="13" r="12" fill="#3159C9" fill-opacity="0.22"/>' +
    '<circle cx="13" cy="13" r="6.5" fill="#3159C9" stroke="#fff" stroke-width="2"/></svg>';
  meImageCache = new kakao.maps.MarkerImage(
    'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg),
    new kakao.maps.Size(26, 26),
    { offset: new kakao.maps.Point(13, 13) }
  );
  return meImageCache;
}

/** 묶음 아이콘 HTML — Leaflet _clusterIcon 과 동일한 마크업/크기 */
function clusterHtml(count, openCount, label) {
  const size = count > 40 ? 66 : count > 15 ? 58 : 48;
  const head = label ? '<b class="clusterName">' + label + '</b>' : '<b>' + count + '</b>';
  const tail = label
    ? t('unit.places', { n: count }) + ' · ' + openCount + ' ' + t('status.open')
    : openCount ? openCount + ' ' + t('status.open') : t('unit.places', { n: 0 });
  const w = label ? Math.max(size + 30, 104) : size;
  const h = label ? Math.max(size - 14, 52) : size;
  return '<div class="cluster' + (label ? ' cluster--area' : '') + '" style="width:' + w + 'px;height:' + h + 'px">' +
    head + '<span>' + tail + '</span></div>';
}

class KakaoEngine {
  constructor(container) {
    this.kind = 'kakao';
    this.container = container;
    this.map = new kakao.maps.Map(container, {
      center: new kakao.maps.LatLng(HOME_VIEW.lat, HOME_VIEW.lng),
      level: levelFromZoom(HOME_VIEW.zoom),
      minLevel: 1,
      maxLevel: MAP_MAX_LEVEL,
    });
    this.overlays = [];
    this.pins = [];
    this.meMarker = null;
    this._moveCb = null;
    this._animating = false;
    this._raf = null;
    this._idleTimer = null;
    this._progAt = 0; // 앱이 프로그램으로 지도를 옮긴 시각
    this._lastClampAt = -1e9; // 마지막으로 남한 범위로 되돌린 시각
    kakao.maps.event.addListener(this.map, 'idle', () => {
      if (this._animating) return;
      clearTimeout(this._idleTimer);
      this._idleTimer = setTimeout(() => {
        if (this._animating) return;
        // 북한·해외가 화면에 들어오면 중심을 되돌리고, 다음 idle 에서 마무리한다
        if (this._keepInSouthKorea()) return;
        this._reattachMe();
        this._emitMove();
      }, 80);
    });
  }
  _emitMove() {
    if (this._moveCb) this._moveCb({ user: performance.now() - this._progAt > 1500 });
  }
  /** 지도 중심을 남한 범위 안으로 되돌린다 (카카오 SDK 에는 범위 제한이 없다)
   *  화면(넓은 PC 창)이 남한 전체보다 넓게 보이면 가장자리를 맞출 수 없다 —
   *  위쪽 끝을 맞추면 아래쪽이, 아래쪽 끝을 맞추면 위쪽이 넘쳐 panTo 가 무한 왕복한다.
   *  이때는 가장자리 대신 중심을 남한 한가운데에 고정하고, 이동은 애니메이션 없는 setCenter 로 한다. */
  _keepInSouthKorea() {
    if (!this.map) return false;
    const b = this.map.getBounds();
    const ne = b.getNorthEast();
    const sw = b.getSouthWest();
    const c = this.map.getCenter();
    const midLat = (SOUTH_KOREA.north + SOUTH_KOREA.south) / 2;
    const midLng = (SOUTH_KOREA.east + SOUTH_KOREA.west) / 2;
    const maxLatSpan = SOUTH_KOREA.north - SOUTH_KOREA.south;
    const maxLngSpan = SOUTH_KOREA.east - SOUTH_KOREA.west;
    const latSpan = ne.getLat() - sw.getLat();
    const lngSpan = ne.getLng() - sw.getLng();
    let dLat = 0;
    let dLng = 0;
    if (latSpan >= maxLatSpan) dLat = midLat - c.getLat();
    else if (ne.getLat() > SOUTH_KOREA.north) dLat -= ne.getLat() - SOUTH_KOREA.north;
    else if (sw.getLat() < SOUTH_KOREA.south) dLat += SOUTH_KOREA.south - sw.getLat();
    if (lngSpan >= maxLngSpan) dLng = midLng - c.getLng();
    else if (ne.getLng() > SOUTH_KOREA.east) dLng -= ne.getLng() - SOUTH_KOREA.east;
    else if (sw.getLng() < SOUTH_KOREA.west) dLng += SOUTH_KOREA.west - sw.getLng();
    // 위경도 약 0.003°(300m) 이내 오차는 되돌리지 않는다.
    // 되돌린 직후에는 카카오가 다시 쏘는 idle 에서 미세 오차로 또 움직이지 않게 더 넓게 봐준다.
    const now = performance.now();
    const eps = now - this._lastClampAt < 400 ? 0.05 : 0.003;
    if (Math.abs(dLat) < eps) dLat = 0;
    if (Math.abs(dLng) < eps) dLng = 0;
    if (!dLat && !dLng) return false;
    this._lastClampAt = now;
    // _progAt 은 건드리지 않는다 — 사용자가 줌아웃·드래그한 결과를 가장자리로 맞춘 것이라
    // 다음 idle 에서도 사용자 이동으로 이어져 목록·개수가 새 화면에 맞게 갱신된다.
    this.map.setCenter(new kakao.maps.LatLng(c.getLat() + dLat, c.getLng() + dLng));
    return true;
  }
  /** 현재 Leaflet 등가 줌(연속값) */
  get zoom() {
    return zoomFromLevel(this.map.getLevel());
  }
  onMoveEnd(cb) {
    this._moveCb = cb;
  }
  _clear() {
    this.overlays.forEach((o) => o.setMap(null));
    this.overlays = [];
    this.pins = [];
  }
  _overlay(lat, lng, node, zIndex) {
    node.style.width = '0px';
    node.style.height = '0px';
    const ov = new kakao.maps.CustomOverlay({
      position: new kakao.maps.LatLng(lat, lng),
      content: node,
      xAnchor: 0,
      yAnchor: 0,
      zIndex: zIndex,
      clickable: true,
    });
    ov.setMap(this.map);
    this.overlays.push(ov);
    return ov;
  }
  /* ── 묶음 표시 ── */
  setPins(items, opts = {}) {
    this._clear();
    if (!items.length) return;
    const zc = this.zoom;
    const z = Math.round(zc);
    if (this.container) this.container.setAttribute('data-pinzoom', z >= 15 ? 'high' : z >= 13 ? 'mid' : 'low');
    // 문턱값은 Leaflet(정수 줌)과 같게 반올림한 z 로 판단한다
    if (opts.singleArea && z >= 11) {
      this._gridClusters(items, zc, z >= 15 ? 1 : 46);
      return;
    }
    if (z <= 12) {
      this._areaClusters(items, zc);
      return;
    }
    this._gridClusters(items, zc, z >= 14 ? 1 : 92);
  }
  _areaClusters(items, zc) {
    const z = Math.round(zc);
    const byArea = z >= 9;
    const groups = new Map();
    items.forEach((it) => {
      const k = byArea ? (it.store.area || '기타') : (REGION_OF[it.store.area] || it.store.area || '기타');
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(it);
    });
    const entries = [];
    groups.forEach((g, key) => {
      const c = (byArea && AREA_CENTER_KAKAO[key]) || [g.reduce((a, b) => a + b.lat, 0) / g.length, g.reduce((a, b) => a + b.lng, 0) / g.length];
      entries.push({ keys: [key], items: g, center: c, pt: worldPoint(c[0], c[1], zc) });
    });
    // 화면에서 겹치는 묶음 합치기 (Leaflet 엔진과 동일 기준: 74px / 48px)
    const merged = [];
    entries.forEach((e) => {
      const hit = merged.find((m) => Math.hypot(m.pt.x - e.pt.x, m.pt.y - e.pt.y) < (byArea ? 74 : 48));
      if (!hit) { merged.push(e); return; }
      hit.keys = hit.keys.concat(e.keys);
      hit.items = hit.items.concat(e.items);
      hit.center = [hit.items.reduce((a, b) => a + b.lat, 0) / hit.items.length, hit.items.reduce((a, b) => a + b.lng, 0) / hit.items.length];
      hit.pt = worldPoint(hit.center[0], hit.center[1], zc);
    });
    merged.forEach((m) => {
      const regions = new Set(m.keys.map((k) => (byArea ? REGION_OF[k] : k)));
      const regionList = [...regions];
      let label;
      if (byArea && m.keys.length === 1) {
        // 권역(성수·을지로·마포…) 하나만 모인 묶음은 시·도 이름 대신 그 권역 이름으로
        label = translateArea(m.keys[0]);
      } else if (byArea) {
        // 같은 시·도 안의 여러 권역이 합쳐질 때는 시·도 이름(예: 서울) 대신 가장 큰 권역 +N
        const biggest = m.keys.slice().sort((a, b) => m.items.filter((i) => i.store.area === b).length - m.items.filter((i) => i.store.area === a).length)[0];
        label = translateArea(biggest) + ' +' + (m.keys.length - 1);
      } else if (regions.size === 1) {
        label = translateRegion(regionList[0]);
      } else if (regionList.every((r) => r === '서울' || r === '수도권')) {
        label = translateRegion('수도권');
      } else {
        const count = (r) => m.items.filter((i) => (REGION_OF[i.store.area] || i.store.area) === r).length;
        const top = regionList.slice().sort((a, b) => count(b) - count(a))[0];
        label = translateRegion(top) + ' +' + (regions.size - 1);
      }
      const openCount = m.items.filter((x) => x.status.code === 'open').length;
      const node = document.createElement('div');
      node.className = 'clusterWrap';
      node.innerHTML = clusterHtml(m.items.length, openCount, label);
      node.addEventListener('click', (e) => {
        e.stopPropagation();
        this._fit(m.items.map((x) => ({ lat: x.lat, lng: x.lng })), {
          ...fitPad(),
          maxZoom: byArea ? 15 : 13,
        }, m.items);
      });
      this._overlay(m.center[0], m.center[1], node, 400);
    });
  }
  _gridClusters(items, zc, cell) {
    if (cell <= 1) {
      items.forEach((it) => this._addPin(it));
      return;
    }
    const groups = new Map();
    items.filter((it) => it.store.pilot).forEach((it) => this._addPin(it));
    items.forEach((it) => {
      if (it.store.pilot) return;
      const pt = worldPoint(it.lat, it.lng, zc);
      const key = Math.floor(pt.x / cell) + ':' + Math.floor(pt.y / cell);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(it);
    });
    groups.forEach((g) => {
      if (g.length === 1) {
        this._addPin(g[0]);
        return;
      }
      const cx = g.reduce((a, b) => a + b.lat, 0) / g.length;
      const cy = g.reduce((a, b) => a + b.lng, 0) / g.length;
      const openCount = g.filter((x) => x.status.code === 'open').length;
      const node = document.createElement('div');
      node.className = 'clusterWrap';
      node.innerHTML = clusterHtml(g.length, openCount);
      node.addEventListener('click', (e) => {
        e.stopPropagation();
        this._fit(g.map((x) => ({ lat: x.lat, lng: x.lng })), { maxZoom: Math.min(Math.round(zc) + 2, 16) }, g);
      });
      this._overlay(cx, cy, node, 400);
    });
  }
  _addPin(it) {
    const node = document.createElement('div');
    node.className = 'pinWrap';
    node.innerHTML = pinHtml(it.store, it.status);
    node.addEventListener('click', (e) => {
      e.stopPropagation();
      if (it.onClick) it.onClick(it.store);
    });
    const zIndex = it.store.pilot ? 900 : it.status.code === 'open' ? 600 : 300;
    this._overlay(it.lat, it.lng, node, zIndex);
  }
  /* ── 이동 ── */
  _ease(x) {
    return x < 0.5 ? 2 * x * x : -1 + (4 - 2 * x) * x;
  }
  /** 카카오는 레벨 변경 시 오버레이를 다시 붙이므로, 레벨은 한 번만 바꾸고 중심만 부드럽게 이동한다 */
  _flyTo(lat, lng, level) {
    if (this._raf) { cancelAnimationFrame(this._raf); this._raf = null; }
    if (level !== this.map.getLevel()) this.map.setLevel(level, { animate: false });
    const c = this.map.getCenter();
    const from = { lat: c.getLat(), lng: c.getLng() };
    if (Math.abs(from.lat - lat) < 1e-7 && Math.abs(from.lng - lng) < 1e-7) {
      this._animating = false;
      this._reattachMe();
      this._emitMove();
      return;
    }
    this._animating = true;
    const t0 = performance.now();
    const dur = 380;
    const step = (now) => {
      const p = Math.min(1, (now - t0) / dur);
      const e = this._ease(p);
      this.map.panTo(new kakao.maps.LatLng(from.lat + (lat - from.lat) * e, from.lng + (lng - from.lng) * e));
      if (p < 1) {
        this._raf = requestAnimationFrame(step);
      } else {
        this._raf = null;
        this._animating = false;
        this._reattachMe();
        this._emitMove();
      }
    };
    this._raf = requestAnimationFrame(step);
  }
  /** 현위치 마커가 어떤 이유로든 떨어졌으면 다시 붙인다 */
  _reattachMe() {
    if (this.meMarker && this.meMarker.getMap() == null) this.meMarker.setMap(this.map);
  }
  setCenter(lat, lng, zoom) {
    this._progAt = performance.now();
    this._flyTo(lat, lng, zoom ? levelFromZoom(Math.max(zoom, MAP_MIN_ZOOM)) : this.map.getLevel());
  }
  /** 첫 화면(수도권)으로 */
  setHome() {
    this._progAt = performance.now();
    if (this._raf) { cancelAnimationFrame(this._raf); this._raf = null; }
    this.map.setLevel(levelFromZoom(HOME_VIEW.zoom), { animate: false });
    this.map.setCenter(new kakao.maps.LatLng(HOME_VIEW.lat, HOME_VIEW.lng));
    this._reattachMe();
    this._emitMove();
  }
  _fit(points, opts = {}, subset) {
    if (!points.length) return;
    const bounds = new kakao.maps.LatLngBounds();
    points.forEach((p) => bounds.extend(new kakao.maps.LatLng(p.lat, p.lng)));
    const [pl, pt] = opts.paddingTopLeft || fitPad().paddingTopLeft;
    const [pr, pb] = opts.paddingBottomRight || fitPad().paddingBottomRight;
    const maxLevel = levelFromZoom(opts.maxZoom || 16);
    this.map.setBounds(bounds, pt, pr, pb, pl);
    // setBounds 는 최대 줌 제한이 없어 한 곳만 있을 때 과도하게 확대된다 → maxZoom 상한 적용
    if (this.map.getLevel() < maxLevel) this.map.setLevel(maxLevel, { animate: false });
    if (subset && subset.length === 1) this.map.setCenter(bounds.getSouthWest());
  }
  fitPoints(points, opts = {}) {
    this._progAt = performance.now();
    this._fit(points, opts);
  }
  /** 현위치: 카카오 CustomOverlay 는 레벨 변경 뒤 DOM 재삽입이 누락되는 경우가 있어 Marker 로 그린다 */
  setMe(lat, lng) {
    if (this.meMarker) this.meMarker.setMap(null);
    this.meMarker = new kakao.maps.Marker({
      position: new kakao.maps.LatLng(lat, lng),
      image: meMarkerImage(),
      zIndex: 1200,
      clickable: false,
    });
    this.meMarker.setMap(this.map);
  }
  boundsOf(points) {
    if (!points.length) return null;
    const lats = points.map((p) => p.lat);
    const lngs = points.map((p) => p.lng);
    return {
      center: { lat: (Math.min(...lats) + Math.max(...lats)) / 2, lng: (Math.min(...lngs) + Math.max(...lngs)) / 2 },
      level: this.map.getLevel(),
    };
  }
  /** 화면에 보이는 지도 범위. insetBottom(px) 은 하단 목록 시트에 가려진 높이를 뺀다 */
  getBounds(insetBottom = 0) {
    const b = this.map.getBounds();
    const ne = b.getNorthEast();
    const sw = b.getSouthWest();
    const out = { south: sw.getLat(), north: ne.getLat(), west: sw.getLng(), east: ne.getLng() };
    if (insetBottom > 0) {
      // 카카오 Map 에는 getSize() 가 없다 → 지도 컨테이너 DOM 크기를 쓴다
      const w = this.container ? this.container.clientWidth : 0;
      const h = this.container ? this.container.clientHeight : 0;
      if (w > 0 && h - insetBottom > 24) {
        let south = null;
        try {
          const proj = this.map.getProjection && this.map.getProjection();
          if (proj && proj.coordsFromContainerPoint) {
            const ll = proj.coordsFromContainerPoint(new kakao.maps.Point(w / 2, h - insetBottom));
            if (ll && ll.getLat) south = ll.getLat();
          }
        } catch (e) {}
        if (south == null) south = worldYToLat(latToWorldY(out.south, this.zoom) - insetBottom, this.zoom);
        out.south = south;
      }
    }
    return out;
  }
  nudge(dy) {
    this._progAt = performance.now();
    this.map.panBy(0, dy);
  }
  invalidate() {
    this._progAt = performance.now();
    this.map.relayout();
  }
  destroy() {
    if (this._raf) cancelAnimationFrame(this._raf);
    this._clear();
    if (this.meMarker) this.meMarker.setMap(null);
    this.map = null;
  }
}

/* ─────────────────────────── 길찾기 딥링크 ─────────────────────────── */
export function directionLinks(store) {
  const name = encodeURIComponent(store.name);
  return {
    kakao: 'https://map.kakao.com/link/to/' + name + ',' + store.lat + ',' + store.lng,
    naverApp:
      'nmap://route/walk?dlat=' + store.lat + '&dlng=' + store.lng + '&dname=' + name + '&appname=com.dinegroup.owhoo2',
    naverWeb: 'https://map.naver.com/p/search/' + name,
    tmap: 'tmap://route?goalname=' + name + '&goalx=' + store.lng + '&goaly=' + store.lat,
  };
}

export function openNaverMap(store) {
  const l = directionLinks(store);
  const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  if (!isMobile) {
    window.open(l.naverWeb, '_blank', 'noopener');
    return;
  }
  const started = Date.now();
  const timer = setTimeout(() => {
    if (Date.now() - started < 2200 && !document.hidden) window.open(l.naverWeb, '_blank', 'noopener');
  }, 900);
  window.addEventListener('visibilitychange', function once() {
    if (document.hidden) clearTimeout(timer);
    window.removeEventListener('visibilitychange', once);
  });
  location.href = l.naverApp;
}

export function openKakaoMap(store) {
  window.open(directionLinks(store).kakao, '_blank', 'noopener');
}

/* ─────────────────────────── 팩토리 ─────────────────────────── */
let kakaoLoader = null;
function loadKakaoSdk(key) {
  if (window.kakao && window.kakao.maps) return Promise.resolve();
  if (kakaoLoader) return kakaoLoader;
  kakaoLoader = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://dapi.kakao.com/v2/maps/sdk.js?appkey=' + encodeURIComponent(key) + '&autoload=false';
    s.onload = () => {
      if (!window.kakao || !window.kakao.maps) return reject(new Error('kakao_sdk_load_failed'));
      window.kakao.maps.load(resolve);
    };
    s.onerror = () => reject(new Error('kakao_sdk_blocked'));
    document.head.appendChild(s);
  });
  return kakaoLoader;
}

export async function createMapEngine(container, opts = {}) {
  const wanted = opts.provider || CONFIG.TILE_PROVIDER || 'carto';
  if (wanted === 'kakao') {
    if (!isKakaoConfigured()) {
      console.info('[map] 카카오 JavaScript 키가 없어 기본 타일(OpenStreetMap)로 표시합니다.');
      return new LeafletEngine(container, 'osm');
    }
    try {
      await loadKakaoSdk(CONFIG.KAKAO_JS_KEY);
      return new KakaoEngine(container);
    } catch (e) {
      console.warn('[map] 카카오 지도 로드 실패(' + e.message + ') — OpenStreetMap으로 폴백합니다.');
      return new LeafletEngine(container, 'osm');
    }
  }
  return new LeafletEngine(container, wanted);
}
