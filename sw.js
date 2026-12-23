/* 오후 2시 v2 — 앱 셸 캐시 (지도 타일은 캐시하지 않음) */
const CACHE = 'owhoo2-v3.8.21';
const SHELL = [
  './',
  'index.html',
  'assets/styles.css',
  'assets/v3.css',
  'src/app.js',
  'src/config.js',
  'src/data.js',
  'src/hours.js',
  'src/backend.js',
  'src/map.js',
  'src/i18n.js',
  'src/owner.js',
  'manifest.json',
  'terms/index.html',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/logo-192.png',
  'assets/share-default-800.jpg',
  'assets/ppl/gekkeikan-junmai-750.webp',
  'assets/ppl/zennihon-logo-white.webp',
  'assets/ppl/zennihon-logo-blue.webp',
  'assets/ppl/grain.webp',
  'assets/ppl/fonts/pretendard-500.woff2',
  'assets/ppl/fonts/pretendard-800.woff2',
  'assets/ppl/fonts/notoserifkr-700.woff2',
  'favicon.ico',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // CDN·타일·Supabase 는 그대로
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match('index.html')));
    return;
  }
  // 네트워크 우선: 배포 직후 기존 방문자도 새 데이터·코드를 바로 받는다.
  // 오프라인일 때만 캐시로 폴백한다.
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone()));
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match('index.html')))
  );
});
