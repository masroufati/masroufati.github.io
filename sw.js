const C='masroufati-v93';
const A=['./','./index.html','./manifest.webmanifest','./kufi-Regular.woff','./kufi-Bold.woff','./sans-Regular.woff','./sans-Bold.woff','./naskh-Regular.woff','./naskh-Bold.woff','./18-h192q.png','./19-h512q.png','./supabase.min.js'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(A)));self.skipWaiting();});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))));self.clients.claim();});
self.addEventListener('fetch',e=>{if(e.request.method!=='GET')return;e.respondWith(fetch(e.request).then(r=>{const c2=r.clone();caches.open(C).then(c=>c.put(e.request,c2));return r}).catch(()=>caches.match(e.request).then(r=>r||caches.match('./index.html'))));});
self.addEventListener('push',e=>{let d={};try{d=e.data?e.data.json():{}}catch(_){}
const title=d.title||'مصروفاتي 🌻',body=d.body||'';
e.waitUntil(self.registration.showNotification(title,{body,tag:d.tag||'masroufati-reminder',icon:'./19-h512q.png',badge:'./18-h192q.png',dir:'rtl',lang:'ar',data:{url:d.url||'./index.html'}}));});
self.addEventListener('notificationclick',e=>{e.notification.close();const u=(e.notification.data&&e.notification.data.url)||'./index.html';
e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(l=>{for(const c of l){if('focus' in c)return c.focus()}return clients.openWindow(u)}));});
