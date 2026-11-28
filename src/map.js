/* 지도 엔진 어댑터
 * 앱은 엔진 API만 알고, 타일·SDK 교체는 여기서만 한다.
 *   엔진 API: setPins / setCenter / fitPoints / setMe / invalidate / onMoveEnd / destroy
 *
 * 기본: Leaflet + CartoDB Voyager(고대비·깔끔)
 * 카카오: KAKAO_JS_KEY + 도메인 등록 후 CONFIG.TILE_PROVIDER='kakao' 로 전환.
 *        (미등록 상태에서는 자동으로 Leaflet으로 폴백하고 안내 로그만 남긴다)
 */
import { CONFIG, isKakaoConfigured } from './config.js?v=23';
import { t, getLang, translateArea, translateRegion, REGION_OF } from './i18n.js?v=23';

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
      minZoom: 6,
      maxZoom: p.maxZoom,
    }).setView([37.552, 126.988], 12);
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
    this.map.on('moveend', () => this._moveCb && this._moveCb());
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
      if (regions.size === 1) {
        label = translateRegion(regionList[0]);
      } else if (regionList.every((r) => r === '서울' || r === '수도권')) {
        label = translateRegion('수도권');
      } else if (byArea) {
        const biggest = m.keys.slice().sort((a, b) => m.items.filter((i) => i.store.area === b).length - m.items.filter((i) => i.store.area === a).length)[0];
        label = translateArea(biggest) + ' +' + (m.keys.length - 1);
      } else {
        const count = (r) => m.items.filter((i) => (REGION_OF[i.store.area] || i.store.area) === r).length;
        const top = regionList.slice().sort((a, b) => count(b) - count(a))[0];
        label = translateRegion(top) + ' +' + (regions.size - 1);
      }
      const openCount = m.items.filter((x) => x.status.code === 'open').length;
      const mk = L.marker(m.center, { icon: this._clusterIcon(m.items.length, openCount, label), zIndexOffset: 400 });
      mk.on('click', () => {
        this.map.flyToBounds(L.latLngBounds(m.items.map((x) => [x.lat, x.lng])), {
          paddingTopLeft: [26, 250], paddingBottomRight: [70, 150], maxZoom: byArea ? 15 : 13, duration: 0.7,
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
    if (zoom) this.map.flyTo([lat, lng], zoom, { duration: 0.65 });
    else this.map.panTo([lat, lng], { duration: 0.65 });
  }
  fitPoints(points, opts = {}) {
    if (!points.length) return;
    this.map.stop();
    const b = L.latLngBounds(points.map((p) => [p.lat, p.lng]));
    this.map.flyToBounds(b, {
      paddingTopLeft: opts.paddingTopLeft || [46, 198],
      paddingBottomRight: opts.paddingBottomRight || [84, 112],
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
  nudge(dy) {
    this.map.panBy([0, dy], { animate: false });
  }
  invalidate() {
    this.map.invalidateSize();
  }
  destroy() {
    this.map.remove();
  }
}

/* ─────────────────────────── 카카오 (스캐폴드) ───────────────────────────
 * 카카오 지도로 전환하려면: Kakao Developers > 앱 > 플랫폼 > Web 에 배포 도메인 등록,
 * JavaScript 키를 CONFIG.KAKAO_JS_KEY 에 넣고 TILE_PROVIDER='kakao' 로 바꾼다.
 * 아래 엔진은 같은 API를 카카오 SDK로 구현한 것으로, 키 등록 후 실기기에서 한 번 검증이 필요하다.
 */
class KakaoEngine {
  constructor(container) {
    this.kind = 'kakao';
    this.map = new kakao.maps.Map(container, {
      center: new kakao.maps.LatLng(37.552, 126.988),
      level: 7,
    });
    this.overlays = [];
    this.clusterer = null;
    this.meOverlay = null;
    this._moveCb = null;
    kakao.maps.event.addListener(this.map, 'idle', () => this._moveCb && this._moveCb());
  }
  onMoveEnd(cb) {
    this._moveCb = cb;
  }
  setPins(items) {
    this.overlays.forEach((o) => o.setMap(null));
    this.overlays = [];
    if (this.clusterer) this.clusterer.clear();
    items.forEach((it) => {
      const node = document.createElement('div');
      node.className = 'pinWrap';
      node.innerHTML = pinHtml(it.store, it.status);
      node.addEventListener('click', () => it.onClick && it.onClick(it.store));
      const overlay = new kakao.maps.CustomOverlay({
        position: new kakao.maps.LatLng(it.lat, it.lng),
        content: node,
        yAnchor: 1,
        zIndex: it.store.pilot ? 9 : 5,
      });
      overlay.setMap(this.map);
      this.overlays.push(overlay);
    });
  }
  setCenter(lat, lng, zoom) {
    const level = zoom ? Math.max(1, 18 - zoom) : this.map.getLevel();
    this.map.panTo(new kakao.maps.LatLng(lat, lng));
    if (zoom) this.map.setLevel(level, { animate: true });
  }
  fitPoints(points, opts = {}) {
    if (!points.length) return;
    const bounds = new kakao.maps.LatLngBounds();
    points.forEach((p) => bounds.extend(new kakao.maps.LatLng(p.lat, p.lng)));
    this.map.setBounds(bounds, 60, 220, 60, 140);
  }
  setMe(lat, lng) {
    if (this.meOverlay) this.meOverlay.setMap(null);
    const node = document.createElement('div');
    node.className = 'mePin';
    node.innerHTML = '<span></span>';
    this.meOverlay = new kakao.maps.CustomOverlay({
      position: new kakao.maps.LatLng(lat, lng),
      content: node,
      zIndex: 20,
    });
    this.meOverlay.setMap(this.map);
  }
  nudge(dy) {
    this.map.panBy(0, dy);
  }
  invalidate() {
    this.map.relayout();
  }
  destroy() {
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
      console.info('[map] 카카오 JavaScript 키가 없어 기본 타일(CartoDB)로 표시합니다.');
      return new LeafletEngine(container, 'carto');
    }
    try {
      await loadKakaoSdk(CONFIG.KAKAO_JS_KEY);
      return new KakaoEngine(container);
    } catch (e) {
      console.warn('[map] 카카오 지도 로드 실패(' + e.message + ') — 기본 타일로 표시합니다.');
      return new LeafletEngine(container, 'carto');
    }
  }
  return new LeafletEngine(container, wanted);
}
