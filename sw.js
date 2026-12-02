// 앱 화면 파일만 캐시해서 오프라인에서도 열리게 한다. 검진 데이터는 캐시하지 않는다(localStorage에만 있음).
const CACHE = 'health-tracker-v7';
const SHELL = ['./', './index.html', './styles.css', './app.js', './items.js', './logic.js', './store.js', './extract.js', './start.js', './providers/index.js', './providers/anthropic.js', './providers/openai.js', './providers/gemini.js', './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// 같은 출처 요청: 네트워크 우선(브라우저 HTTP 캐시를 건너뛰고 서버에 확인), 실패하면 캐시. 다른 출처(API 호출)는 건드리지 않는다.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request).then(r => r || caches.match('./index.html')))
  );
});
