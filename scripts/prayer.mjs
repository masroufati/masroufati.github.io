// Prayer times (Egyptian General Authority method: Fajr 19.5, Isha 17.5). Same core as the app (index.html), so card and notification match.
function prTzOff(tz,date){try{const p=new Intl.DateTimeFormat('en-US',{timeZone:tz,hourCycle:'h23',year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'numeric',second:'numeric'}).formatToParts(date),g=k=>Number(p.find(x=>x.type===k).value);return (Date.UTC(g('year'),g('month')-1,g('day'),g('hour'),g('minute'),g('second'))-Math.floor(date.getTime()/1000)*1000)/36e5}catch(_){return 2}}
function prCalc(y,m,d,lat,lon,tz){const R=Math.PI/180,sn=a=>Math.sin(a*R),cs=a=>Math.cos(a*R),fx=(a,b)=>{a=a-b*Math.floor(a/b);return a<0?a+b:a};
const off=prTzOff(tz,new Date(Date.UTC(y,m-1,d,12))),jd0=Date.UTC(y,m-1,d)/864e5+2440587.5-lon/360;
const sp=t=>{const D=jd0+t-2451545,g=fx(357.529+.98560028*D,360),q=fx(280.459+.98564736*D,360),L=fx(q+1.915*sn(g)+.02*sn(2*g),360),e=23.439-3.6e-7*D,RA=fx(Math.atan2(cs(e)*sn(L),cs(L))/R/15,24);return{dec:Math.asin(sn(e)*sn(L))/R,eqt:q/15-RA}};
const mid=t=>fx(12-sp(t).eqt,24);
const T=(a,t)=>{const dec=sp(t).dec,v=(-sn(a)-sn(dec)*sn(lat))/(cs(dec)*cs(lat));return v<-1||v>1?NaN:Math.acos(v)/R/15};
const asrA=t=>{const dec=sp(t).dec;return -Math.atan(1/(1+Math.tan(Math.abs(lat-dec)*R)))/R};
let tm={fajr:5,sunrise:6,dhuhr:12,asr:13,maghrib:18,isha:18};
for(let it=0;it<2;it++){const c=k=>tm[k]/24;tm={fajr:mid(c('fajr'))-T(19.5,c('fajr')),sunrise:mid(c('sunrise'))-T(.833,c('sunrise')),dhuhr:mid(c('dhuhr')),asr:mid(c('asr'))+T(asrA(c('asr')),c('asr')),maghrib:mid(c('maghrib'))+T(.833,c('maghrib')),isha:mid(c('isha'))+T(17.5,c('isha'))}}
const o={};for(const k in tm){const h=tm[k]+off-lon/15;if(!isFinite(h))return null;o[k]=Math.round(fx(h,24)*3600)}return o}
function prFmt(sec,ar){let m=Math.round(sec/60)%1440,h=Math.floor(m/60),mi=m%60;const pm=h>=12;h=h%12||12;return h+':'+String(mi).padStart(2,'0')+(ar===undefined?'':' '+(pm?(ar?'م':'PM'):(ar?'ص':'AM')))}
function prLocal(tz,date){try{const p=new Intl.DateTimeFormat('en-US',{timeZone:tz,hourCycle:'h23',year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'numeric',second:'numeric'}).formatToParts(date),g=k=>Number(p.find(x=>x.type===k).value);return{y:g('year'),m:g('month'),d:g('day'),s:g('hour')*3600+g('minute')*60+g('second')}}catch(_){return null}}

var PRK=['fajr','dhuhr','asr','maghrib','isha'];
function prDue(now,lat,lon,tz){const L=prLocal(tz,now);if(!L)return null;const t=prCalc(L.y,L.m,L.d,lat,lon,tz);if(!t)return null;const out=[];for(const k of PRK){const P=t[k];if(L.s>=P-300&&L.s<P)out.push({k,t:P,late:false});else if(L.s>=P&&L.s<P+600)out.push({k,t:P,late:true})}return out}

export { prTzOff, prCalc, prFmt, prLocal, prDue, PRK };
