'use strict';
// 仅缓存前端静态壳；API、SSE、上传与内嵌游戏一律直连网络
const CACHE = 'techmeow-shell-v20270101c';
const SHELL = [
  '/', '/style.css?v=20270101c', '/game_ui.css?v=20270101c',
  '/fx.js?v=20270101c', '/game_ui.js?v=20270101c',
  '/visual.js?v=20270101c', '/app.js?v=20270101c',
  '/manifest.webmanifest', '/favicon.ico',
  '/icons/icon-192.png', '/icons/icon-512.png', '/assets/cover.jpg'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()).catch(() => {}));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin !== self.location.origin) return;
  if (u.pathname.startsWith('/api/') || u.pathname.startsWith('/uploads/')) return;
  e.respondWith(fetch(req).then(resp => {
    if (resp && resp.ok && resp.type === 'basic') {
      const copy = resp.clone();
      caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
    }
    return resp;
  }).catch(() => caches.match(req).then(hit => hit || caches.match('/'))));
});
