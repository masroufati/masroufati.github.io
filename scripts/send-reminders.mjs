import { createRequire } from 'module';
import { prDue, prFmt } from './prayer.mjs';
// web-push ships as an ES module (4.x), so its exports are read-only: wrap them, never patch them
let webpush;
try { webpush = createRequire(import.meta.url)('web-push'); }
catch (e) { webpush = await import('web-push'); }

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env;
for (const [k, v] of Object.entries({ SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY })) {
  if (!v) { console.error('missing env ' + k); process.exit(1); }
}
webpush.setVapidDetails(VAPID_SUBJECT || 'mailto:admin@example.com', VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
// every push goes out with Urgency: high so the push service delivers it immediately (also wakes a dozing phone)
const sendNotification = (sub, payload, opts) => {
  const o = Object.assign({ urgency: 'high', TTL: 3600 }, opts || {});
  try { return webpush.sendNotification(sub, payload, o); }
  catch (e) {
    if (/urgency/i.test(String(e && e.message))) return webpush.sendNotification(sub, payload, opts || {});
    throw e;
  }
};

const H = { apikey: SUPABASE_SERVICE_ROLE_KEY, 'Content-Type': 'application/json' };
if (!SUPABASE_SERVICE_ROLE_KEY.startsWith('sb_')) H.Authorization = 'Bearer ' + SUPABASE_SERVICE_ROLE_KEY;
const api = async (path, opts = {}) => {
  let r;
  for (let n = 0; n < 4; n++) {
    try { r = await fetch(SUPABASE_URL + '/rest/v1/' + path, { ...opts, headers: { ...H, ...(opts.headers || {}) } }); } catch (e) { r = null; }
    if (r && r.status < 500) break;
    await new Promise(z => setTimeout(z, 4000 * (n + 1)));
  }
  if (!r) throw new Error(path + ' -> network error');
  if (!r.ok) throw new Error(path + ' -> ' + r.status + ' ' + (await r.text()).slice(0, 200));
  const t = await r.text();
  return t ? JSON.parse(t) : null;
};

// "Today" in Africa/Cairo, at local midnight
const cairoNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Africa/Cairo' }));
const today = new Date(cairoNow.getFullYear(), cairoNow.getMonth(), cairoNow.getDate());
const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');

const reminders = await api('push_reminders?select=device_token,debt_id,name,installment,due_day');
console.log('reminders:', reminders.length);

for (const r of (cairoNow.getHours() >= 7 ? reminders : [])) {
  if (String(r.debt_id).startsWith('daily:') || String(r.debt_id).startsWith('zekr:') || String(r.debt_id).startsWith('week:') || String(r.debt_id).startsWith('pray:')) continue;
  const day = Math.min(28, Math.max(1, Number(r.due_day) || 0));
  if (!day) continue;
  let due = new Date(today.getFullYear(), today.getMonth(), day);
  if (due < today) due = new Date(today.getFullYear(), today.getMonth() + 1, day);
  const diff = Math.round((due - today) / 864e5);
  const stage = diff === 1 ? 'tomorrow' : diff === 0 ? 'today' : null;
  if (!stage) continue;
  const dueIso = iso(due);

  const logged = await api(`push_log?select=id&device_token=eq.${encodeURIComponent(r.device_token)}&debt_id=eq.${encodeURIComponent(r.debt_id)}&due_date=eq.${dueIso}&stage=eq.${stage}`);
  if (logged.length) { console.log('already sent', r.debt_id, stage, dueIso); continue; }

  const subs = await api(`push_subscriptions?select=id,endpoint,p256dh,auth&device_token=eq.${encodeURIComponent(r.device_token)}`);
  if (!subs.length) { console.log('no subs for device', r.device_token.slice(0, 8)); continue; }

  const amt = Math.round(Number(r.installment) || 0).toLocaleString('en-US');
  const body = stage === 'tomorrow'
    ? `قسط «${r.name}» (${amt} جنيه) ميعاده بكرة`
    : `قسط «${r.name}» (${amt} جنيه) ميعاده النهارده`;
  const payload = JSON.stringify({ title: 'مصروفاتي 🌻', body, tag: `masr-${r.debt_id}-${dueIso}-${stage}` });

  let anyOk = false;
  for (const s of subs) {
    try {
      await sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload);
      anyOk = true;
      console.log('sent', r.debt_id, stage, '->', s.endpoint.slice(-12));
    } catch (e) {
      console.error('send failed', e.statusCode, e.message);
      if (e.statusCode === 404 || e.statusCode === 410) {
        await api(`push_subscriptions?id=eq.${s.id}`, { method: 'DELETE' }).catch(() => {});
        console.log('removed dead subscription');
      }
    }
  }
  if (anyOk) {
    await api('push_log', { method: 'POST', body: JSON.stringify({ device_token: r.device_token, debt_id: r.debt_id, due_date: dueIso, stage }) }).catch(e => console.error('log failed', e.message));
  }
}

// Every-N-hours reminder: the device stores only every:<step>:<from>:<to>
for (const r of reminders.filter(x => String(x.debt_id).startsWith('every:'))) {
  const p = String(r.debt_id).split(':');
  const step = Math.min(12, Math.max(1, Number(p[1]) || 2));
  const fromH = Math.min(23, Math.max(0, Number(p[2]) || 0));
  const toH = Math.min(23, Math.max(1, Number(p[3]) || 23));
  const hr = cairoNow.getHours();
  if (hr < fromH || hr > toH) continue;
  if ((hr - fromH) % step !== 0) continue;
  const todayIso = iso(today);
  const lid = 'every-' + hr;
  try {
    const logged = await api(`push_log?select=id&device_token=eq.${encodeURIComponent(r.device_token)}&debt_id=eq.${lid}&due_date=eq.${todayIso}&stage=eq.daily`);
    if (logged.length) { console.log('every reminder already sent', hr); continue; }
    const subs = await api(`push_subscriptions?select=id,endpoint,p256dh,auth&device_token=eq.${encodeURIComponent(r.device_token)}`);
    let anyOk = false;
    for (const s of subs) {
      try {
        await sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ title: 'مصروفاتي 🌻', body: 'سجّلت مصاريفك النهارده؟ 📝', tag: 'masr-every-' + todayIso + '-' + hr }));
        anyOk = true;
      } catch (e) {
        console.error('every send failed', e.statusCode);
        if (e.statusCode === 404 || e.statusCode === 410) await api(`push_subscriptions?id=eq.${s.id}`, { method: 'DELETE' }).catch(() => {});
      }
    }
    console.log('every reminder', hr, 'subs', subs.length, 'sent', anyOk);
    if (anyOk) await api('push_log', { method: 'POST', body: JSON.stringify({ device_token: r.device_token, debt_id: lid, due_date: todayIso, stage: 'daily' }) }).catch(() => {});
  } catch (e) { console.error('every reminder error', e.message); }
}

// Custom-interval reminder: ev:<stepMinutes>:<fromHour>:<toHour> (5-minute grid, to is exclusive, 24 = midnight)
for (const r of reminders.filter(x => String(x.debt_id).startsWith('ev:'))) {
  const p = String(r.debt_id).split(':');
  const stepB = Math.min(288, Math.max(1, Math.round((Number(p[1]) || 120) / 5)));
  const fromB = Math.min(23, Math.max(0, Number(p[2]) || 0)) * 12;
  const toB = Math.min(24, Math.max(1, Number(p[3]) || 22)) * 12;
  const curB = Math.floor((cairoNow.getHours() * 60 + cairoNow.getMinutes()) / 5);
  if (curB < fromB || curB >= toB || (curB - fromB) % stepB !== 0) continue;
  const todayIso = iso(today);
  const lid = 'ev-' + curB;
  try {
    const logged = await api(`push_log?select=id&device_token=eq.${encodeURIComponent(r.device_token)}&debt_id=eq.${lid}&due_date=eq.${todayIso}&stage=eq.daily`);
    if (logged.length) continue;
    const subs = await api(`push_subscriptions?select=id,endpoint,p256dh,auth&device_token=eq.${encodeURIComponent(r.device_token)}`);
    let anyOk = false;
    for (const s of subs) {
      try {
        await sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ title: 'مصروفاتي 🌻', body: 'سجّلت مصاريفك النهارده؟ 📝', tag: 'masr-ev-' + todayIso + '-' + curB }), { TTL: 900 });
        anyOk = true;
      } catch (e) {
        console.error('ev send failed', e.statusCode);
        if (e.statusCode === 404 || e.statusCode === 410) await api(`push_subscriptions?id=eq.${s.id}`, { method: 'DELETE' }).catch(() => {});
      }
    }
    console.log('ev reminder', curB, 'subs', subs.length, 'sent', anyOk);
    if (anyOk) await api('push_log', { method: 'POST', body: JSON.stringify({ device_token: r.device_token, debt_id: lid, due_date: todayIso, stage: 'daily' }) }).catch(() => {});
  } catch (e) { console.error('ev reminder error', e.message); }
}

// Daily "log your expenses" reminder: the device only stores a time marker (daily:HH), no name or amounts
for (const r of reminders.filter(x => String(x.debt_id).startsWith('daily:'))) {
  const hh = Number(String(r.debt_id).slice(6));
  const nowH = cairoNow.getHours();
  if (!Number.isFinite(hh) || nowH < hh || nowH > hh) { console.log('daily row', hh, 'not in window, cairo hour', nowH); continue; }
  const todayIso = iso(today);
  try {
    const logged = await api(`push_log?select=id&device_token=eq.${encodeURIComponent(r.device_token)}&debt_id=eq.daily&due_date=eq.${todayIso}&stage=eq.daily`);
    if (logged.length) { console.log('daily already sent today', hh); continue; }
    const subs = await api(`push_subscriptions?select=id,endpoint,p256dh,auth&device_token=eq.${encodeURIComponent(r.device_token)}`);
    let anyOk = false;
    for (const s of subs) {
      try {
        await sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ title: 'مصروفاتي 🌻', body: 'سجّلت مصروفاتك النهارده؟ 📝', tag: 'masr-daily-' + todayIso }));
        anyOk = true;
      } catch (e) {
        console.error('daily send failed', e.statusCode);
        if (e.statusCode === 404 || e.statusCode === 410) await api(`push_subscriptions?id=eq.${s.id}`, { method: 'DELETE' }).catch(() => {});
      }
    }
    console.log('daily subs', subs.length, 'sent', anyOk);
    if (anyOk) await api('push_log', { method: 'POST', body: JSON.stringify({ device_token: r.device_token, debt_id: 'daily', due_date: todayIso, stage: 'daily' }) }).catch(e => console.error('log failed', e.message));
  } catch (e) { console.error('daily reminder error', e.message); }
}

// Adhkar: the device stores only zekr:<unused>:<unused>:<unused>:<cap> (random slots across the whole day, 5-minute grid); the payload carries just a slot kind, the service worker picks the text
for (const r of reminders.filter(x => String(x.debt_id).startsWith('zekr:'))) {
  const parts = String(r.debt_id).split(':');
  const fromH = Math.min(23, Math.max(0, Number(parts[2]) || 0));
  const toH = Math.min(24, Math.max(1, Number(parts[3]) || 24));
  const todayIso = iso(today);
  // windows = the 5-minute slots inside the chosen hours; pick `cap` distinct ones, stable per device and day
  const wins = [];
  for (let w = fromH * 12; w < Math.min(288, toH * 12); w++) wins.push(w);
  const everyM = Number(parts[1]) || 0;
  const stepB = Math.round(everyM / 5);
  const fixed = stepB >= 1 ? wins.filter(w => (w - fromH * 12) % stepB === 0) : null;
  const cap = fixed ? fixed.length : Math.min(Math.max(1, Number(parts[4]) || 10), wins.length);
  let seed = 2166136261;
  for (const ch of String(r.device_token) + todayIso) { seed ^= ch.charCodeAt(0); seed = Math.imul(seed, 16777619) >>> 0; }
  const rnd = () => { seed = (Math.imul(seed ^ (seed >>> 15), 2246822507) + 0x6D2B79F5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 13), 3266489909); return ((t ^ (t >>> 16)) >>> 0) / 4294967296; };
  const taken = [];
  let guard = 0;
  if (fixed) taken.push(...fixed);
  while (taken.length < cap && guard++ < 50000) {
    const s = wins[Math.floor(rnd() * wins.length)];
    if (!taken.includes(s)) taken.push(s);
  }
  taken.sort((x, y) => x - y);
  const curW = Math.floor((cairoNow.getHours() * 60 + cairoNow.getMinutes()) / 5);
  const idx = taken.indexOf(curW);
  if (idx < 0) continue;
  const lid = 'zekr-' + idx;
  const hr = cairoNow.getHours();
  // morning adhkar only 05:00-11:00 Cairo, evening adhkar only 16:00-22:00 Cairo; general adhkar any time (mixed into those windows too)
  const coins = taken.map(() => rnd());
  const win = hr >= 5 && hr < 11 ? 'm' : (hr >= 16 && hr < 22 ? 'e' : 'r');
  const slot = win !== 'r' && coins[idx] < 0.6 ? win : 'r';
  try {
    const logged = await api(`push_log?select=id&device_token=eq.${encodeURIComponent(r.device_token)}&debt_id=eq.${lid}&due_date=eq.${todayIso}&stage=eq.daily`);
    if (logged.length) continue;
    const subs = await api(`push_subscriptions?select=id,endpoint,p256dh,auth&device_token=eq.${encodeURIComponent(r.device_token)}`);
    let anyOk = false;
    for (const s of subs) {
      try {
        await sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ k: slot, tag: 'masr-zekr-' + todayIso + '-' + idx }), { TTL: 900 });
        anyOk = true;
      } catch (e) {
        console.error('zekr send failed', e.statusCode);
        if (e.statusCode === 404 || e.statusCode === 410) await api(`push_subscriptions?id=eq.${s.id}`, { method: 'DELETE' }).catch(() => {});
      }
    }
    console.log('zekr slot', idx, 'subs', subs.length, 'sent', anyOk);
    if (anyOk) await api('push_log', { method: 'POST', body: JSON.stringify({ device_token: r.device_token, debt_id: lid, due_date: todayIso, stage: 'daily' }) }).catch(e => console.error('log failed', e.message));
  } catch (e) { console.error('zekr error', e.message); }
}

// Weekly summary: the device stores only week:<hour>; the service worker builds the text from on-device data. Fridays only.
for (const r of reminders.filter(x => String(x.debt_id).startsWith('week:'))) {
  const hh = Number(String(r.debt_id).slice(5));
  if (cairoNow.getDay() !== 5 || !Number.isFinite(hh) || cairoNow.getHours() !== hh) { console.log('week row', hh, 'not in window, cairo day', cairoNow.getDay(), 'hour', cairoNow.getHours()); continue; }
  const todayIso = iso(today);
  try {
    const logged = await api(`push_log?select=id&device_token=eq.${encodeURIComponent(r.device_token)}&debt_id=eq.week&due_date=eq.${todayIso}&stage=eq.daily`);
    if (logged.length) { console.log('week already sent', todayIso); continue; }
    const subs = await api(`push_subscriptions?select=id,endpoint,p256dh,auth&device_token=eq.${encodeURIComponent(r.device_token)}`);
    let anyOk = false;
    for (const s of subs) {
      try {
        await sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ k: 'w', tag: 'masr-week-' + todayIso }), { TTL: 21600 });
        anyOk = true;
      } catch (e) {
        console.error('week send failed', e.statusCode);
        if (e.statusCode === 404 || e.statusCode === 410) await api(`push_subscriptions?id=eq.${s.id}`, { method: 'DELETE' }).catch(() => {});
      }
    }
    console.log('week subs', subs.length, 'sent', anyOk);
    if (anyOk) await api('push_log', { method: 'POST', body: JSON.stringify({ device_token: r.device_token, debt_id: 'week', due_date: todayIso, stage: 'daily' }) }).catch(e => console.error('log failed', e.message));
  } catch (e) { console.error('week error', e.message); }
}

// Anonymous new-registration alert, owner devices that enabled "new user" (no identifying data is stored or sent)
try {
  const st = (await api('reg_state?select=total,notified&id=eq.1'))[0];
  if (st && Number(st.total) > Number(st.notified)) {
    const n = Number(st.total) - Number(st.notified);
    const osubs = await api('owner_push_subs?select=id,endpoint,p256dh,auth&notify_new_user=eq.true');
    let ok = false;
    for (const s of osubs) {
      try {
        await sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ title: 'مصروفاتي 🌻', body: n === 1 ? 'مستخدم جديد سجّل في التطبيق' : n + ' مستخدمين جدد سجّلوا في التطبيق', tag: 'masr-newreg' }));
        ok = true;
      } catch (e) {
        console.error('owner send failed', e.statusCode);
        if (e.statusCode === 404 || e.statusCode === 410) await api('owner_push_subs?id=eq.' + s.id, { method: 'DELETE' }).catch(() => {});
      }
    }
    if (ok) await api('reg_state?id=eq.1', { method: 'PATCH', body: JSON.stringify({ notified: st.total }) });
    console.log('owner alert', ok ? 'sent' : 'not sent');
  }
} catch (e) { console.error('owner alert error', e.message); }

// New-suggestion alert, owner devices that enabled "new message" (body stays anonymous)
try {
  const sst = (await api('sugg_state?select=max_notified&id=eq.1'))[0];
  const last = sst ? Number(sst.max_notified) : 0;
  const fresh = await api(`suggestions?select=id&id=gt.${last}&order=id.asc&limit=100`);
  if (fresh.length) {
    const maxId = Math.max(...fresh.map(x => Number(x.id)));
    const osubs = await api('owner_push_subs?select=id,endpoint,p256dh,auth&notify_suggestion=eq.true');
    let ok = false;
    if (osubs.length) {
      const n = fresh.length;
      const body = n === 1 ? 'وصلك اقتراح جديد في التطبيق 💬' : 'وصلك ' + n + ' اقتراحات جديدة في التطبيق 💬';
      for (const s of osubs) {
        try {
          await sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ title: 'مصروفاتي 🌻', body, tag: 'masr-newsugg' }));
          ok = true;
        } catch (e) {
          console.error('suggestion send failed', e.statusCode);
          if (e.statusCode === 404 || e.statusCode === 410) await api('owner_push_subs?id=eq.' + s.id, { method: 'DELETE' }).catch(() => {});
        }
      }
    }
    if (ok || !osubs.length) await api('sugg_state?id=eq.1', { method: 'PATCH', body: JSON.stringify({ max_notified: maxId }) }).catch(e => console.error('sugg_state update failed', e.message));
    console.log('suggestion alert', ok ? 'sent' : (osubs.length ? 'not sent' : 'no subs'));
  }
} catch (e) { console.error('suggestion alert error', e.message); }
console.log('done');

// Prayer times: the device stores only pray:<lat>:<lon>:<timezone>:<lang> (location rounded to 0.1 degree, about 10 km).
// A run inside the 5 minutes before the adhan sends the notice (so it lands 0-5 min early); a late run (up to 10 min after) sends "now" instead. One message per prayer per day.
const PRN = { fajr: ['الفجر', 'Fajr'], dhuhr: ['الظهر', 'Dhuhr'], asr: ['العصر', 'Asr'], maghrib: ['المغرب', 'Maghrib'], isha: ['العشاء', 'Isha'] };
const PRDUA = {
  fajr: 'اللَّهُمَّ إِنِّي أَسْأَلُكَ عِلْمًا نَافِعًا، وَرِزْقًا طَيِّبًا، وَعَمَلًا مُتَقَبَّلًا',
  dhuhr: 'رَبِّ اجْعَلْنِي مُقِيمَ الصَّلَاةِ وَمِنْ ذُرِّيَّتِي رَبَّنَا وَتَقَبَّلْ دُعَاءِ',
  asr: 'رَبَّنَا آتِنَا فِي الدُّنْيَا حَسَنَةً وَفِي الْآخِرَةِ حَسَنَةً وَقِنَا عَذَابَ النَّارِ',
  maghrib: 'اللَّهُمَّ أَعِنِّي عَلَى ذِكْرِكَ وَشُكْرِكَ وَحُسْنِ عِبَادَتِكَ',
  isha: 'رَبَّنَا لَا تُزِغْ قُلُوبَنَا بَعْدَ إِذْ هَدَيْتَنَا وَهَبْ لَنَا مِنْ لَدُنْكَ رَحْمَةً إِنَّكَ أَنْتَ الْوَهَّابُ'
};
for (const r of reminders.filter(x => String(x.debt_id).startsWith('pray:'))) {
  try {
    const p = String(r.debt_id).split(':');
    const lat = Number(p[1]), lon = Number(p[2]), tz = p[3] || 'Africa/Cairo', en = p[4] === 'en';
    if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 66 || Math.abs(lon) > 180) continue;
    const due = prDue(new Date(), lat, lon, tz);
    if (!due || !due.length) continue;
    const todayIso = iso(today);
    for (const x of due) {
      const lid = 'pray-' + x.k;
      const logged = await api(`push_log?select=id&device_token=eq.${encodeURIComponent(r.device_token)}&debt_id=eq.${lid}&due_date=eq.${todayIso}&stage=eq.daily`);
      if (logged.length) continue;
      const subs = await api(`push_subscriptions?select=id,endpoint,p256dh,auth&device_token=eq.${encodeURIComponent(r.device_token)}`);
      const nm = PRN[x.k][en ? 1 : 0], tm = prFmt(x.t);
      const head = en
        ? (x.late ? `It is time for ${nm} (${tm})` : `${nm} adhan is near, at ${tm}`)
        : (x.late ? `حان الآن أذان ${nm} (${tm})` : `قرب أذان ${nm} الساعة ${tm}`);
      const body = head + '\n' + (en ? 'Dua:' : 'دعاء:') + '\n' + PRDUA[x.k];
      let anyOk = false;
      for (const s of subs) {
        try {
          await sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ title: en ? 'Prayer times' : 'مواقيت الصلاة', body, tag: 'masr-pray-' + todayIso + '-' + x.k }), { TTL: 900 });
          anyOk = true;
        } catch (e) {
          console.error('pray send failed', e.statusCode);
          if (e.statusCode === 404 || e.statusCode === 410) await api(`push_subscriptions?id=eq.${s.id}`, { method: 'DELETE' }).catch(() => {});
        }
      }
      console.log('prayer', x.k, x.late ? 'late' : 'early', 'subs', subs.length, 'sent', anyOk);
      if (anyOk) await api('push_log', { method: 'POST', body: JSON.stringify({ device_token: r.device_token, debt_id: lid, due_date: todayIso, stage: 'daily' }) }).catch(() => {});
    }
  } catch (e) { console.error('prayer reminder error', e.message); }
}
