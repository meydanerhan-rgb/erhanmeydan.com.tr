/*
  Takımhane Talep & Takip — Güvenli Sunucu
  =========================================
  Kurulum (bir kez):
    npm install bcryptjs jsonwebtoken nodemailer web-push

  Çalıştırma:
    node server.js

  Ortam değişkeni ile gizli anahtar (opsiyonel):
    set JWT_SECRET=cok_gizli_bir_sifre && node server.js
*/

const http    = require('http');
const fs      = require('fs');
const path    = require('path');
const crypto  = require('crypto');
const zlib    = require('zlib');
/* JSON yanıtı sıkıştırarak gönder — mobil veri kullanımı ~%85 azalır */
function _h304(h,etag){ const o={'ETag':etag,'Cache-Control':'private, no-cache','Vary':'Origin, Authorization, Accept-Encoding'}; if(h&&h['Access-Control-Allow-Origin']) o['Access-Control-Allow-Origin']=h['Access-Control-Allow-Origin']; return o; }
function sendJson(req,res,hd,body){
  if(body.length>1024 && /\bgzip\b/.test(req.headers['accept-encoding']||'')){
    try{ const z=zlib.gzipSync(body,{level:6}); res.writeHead(200,Object.assign({},hd,{'Content-Encoding':'gzip'})); res.end(z); return; }catch(e){}
  }
  res.writeHead(200,hd); res.end(body);
}

const PORT = process.env.PORT || 3000;
const DIR  = __dirname;
let APP_VER='—'; try{ APP_VER=JSON.parse(fs.readFileSync(path.join(DIR,'version.json'),'utf8')).version||'—'; }catch(e){}
/* Yeni şirket ilk açıldığında hazır gelen varsayılan personel — admin ayrıca özel giriş ile çalışır (data.adminPin), diğerleri config.personnel üzerinden doğrulanır. */
const DEFAULT_TENANT_CONFIG={
  departments:[
    {name:'Küçük Yatay İşlem', machines:['Mori NHX-4000','Doosan DNM-650']},
    {name:'Büyük Yatay İşlem', machines:['Mori NHX-6300','DMG-04']},
    {name:'Dikey İşlem', machines:['MAZAK-02','HAAS-01']}
  ],
  holders:['HSK-A63','HSK-A63 ER32','HSK-A100','BT40','BT50','SK40','ER25 Pens Kovan','ER32 Pens Kovan','Tap Holder','Weldon Ø12','Weldon Ø16'],
  personnel:[],
  escalation:{warnH:2, escH:4},
  catalog:[]
};
// Kalıcı veri klasörü. Render'da /var/data kalıcı diske bağlanır (deploy'da SİLİNMEZ).
// Disk varsa otomatik onu kullanır; yoksa DATA_DIR env'i ya da uygulama klasörü.
function pickDataDir(){
  if(process.env.DATA_DIR) return process.env.DATA_DIR;
  // /var/data mevcut ve yazılabilirse (kalıcı disk bağlı) onu kullan
  try{ if(fs.existsSync('/var/data')){ fs.accessSync('/var/data', fs.constants.W_OK); return '/var/data'; } }catch(e){}
  return DIR;
}
const DATA_DIR = pickDataDir();
try { if(!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, {recursive:true}); } catch(e){}
const PERSISTENT = DATA_DIR !== DIR;
console.log('[VERİ] Klasör: '+DATA_DIR+(PERSISTENT?'  ✓ KALICI (deploy\'da silinmez)':'  ⚠ GEÇİCİ! Kalıcı disk bağlı değil — veriler deploy\'da silinir.'));
const DATA = path.join(DATA_DIR, 'data.json');
const EMAIL_CFG = path.join(DATA_DIR, 'email-config.json');
const PUSH_KEYS = path.join(DATA_DIR, 'push-keys.json');
const PUSH_SUBS = path.join(DATA_DIR, 'push-subs.json');
const BACKUP_DIR = path.join(DATA_DIR, 'yedekler');
const PHOTO_DIR  = path.join(DATA_DIR, 'fotolar');
try { if(!fs.existsSync(PHOTO_DIR)) fs.mkdirSync(PHOTO_DIR, {recursive:true}); } catch(e){}
const SECRET_FILE = path.join(DATA_DIR, '.jwt-secret');
// MYD Yönetim anahtarı (yeni şirket kodu üretmek için) — Render'da MASTER_KEY ortam değişkeniyle değiştirin.
const MASTER_KEY = process.env.MASTER_KEY || 'MYD-YONETIM';
const MASTER_KEY_WEAK = !process.env.MASTER_KEY || String(MASTER_KEY).length<16;
if(MASTER_KEY_WEAK){ console.warn('⚠️  UYARI: MASTER_KEY ortam değişkeni ayarlanmamış — varsayılan anahtar kullanılıyor. Render → Environment → MASTER_KEY ekleyip güçlü, benzersiz bir anahtar tanımlayın.'); }

/* ── Opsiyonel bağımlılıklar ── */
let bcrypt = null, jwt = null, nodemailer = null;
try { bcrypt = require('bcryptjs');   console.log('[OK] bcryptjs yüklü'); } catch(e) { console.log('[!] bcryptjs yok → npm install bcryptjs'); }
try { jwt    = require('jsonwebtoken'); console.log('[OK] jsonwebtoken yüklü'); } catch(e) { console.log('[!] jsonwebtoken yok → npm install jsonwebtoken'); }
try { nodemailer = require('nodemailer'); console.log('[OK] nodemailer yüklü'); } catch(e) { console.log('[!] nodemailer yok → npm install nodemailer'); }
let webpush = null;
try { webpush = require('web-push'); console.log('[OK] web-push yüklü'); } catch(e) { console.log('[!] web-push yok → npm install web-push (bildirimler çalışmaz)'); }

const securityReady = !!(bcrypt && jwt);
if(!securityReady) console.log('\n[UYARI] Güvenlik modülleri yüklü değil! npm install bcryptjs jsonwebtoken\n');

/* ── JWT Gizli Anahtar ── */
let JWT_SECRET = process.env.JWT_SECRET;
if(!JWT_SECRET){
  if(fs.existsSync(SECRET_FILE)){
    JWT_SECRET = fs.readFileSync(SECRET_FILE,'utf8').trim();
  } else {
    JWT_SECRET = crypto.randomBytes(64).toString('hex');
    fs.writeFileSync(SECRET_FILE, JWT_SECRET);
    console.log('[OK] Yeni JWT gizli anahtarı oluşturuldu ve kaydedildi.');
  }
}

/* ── Brute Force Koruması ── */
const loginAttempts = new Map(); // ip → {count, lockUntil}
const MAX_ATTEMPTS  = 5;
const LOCKOUT_MS    = 15 * 60 * 1000; // 15 dakika

/* Hesap bazlı kilit: aynı şirket+sicil için 5 hata → 15 dk kilit.
   IP değiştirerek atlatılamaz. */
const acctAttempts = new Map();
function acctKey(tenant,sicil){ return String(tenant||'').toUpperCase()+'|'+String(sicil||''); }
function checkAcct(tenant,sicil){
  const k=acctKey(tenant,sicil), n=Date.now(), e=acctAttempts.get(k)||{count:0,lockUntil:0};
  if(e.lockUntil>n) return {locked:true, dakika:Math.ceil((e.lockUntil-n)/60000)};
  return {locked:false};
}
function recordAcctFail(tenant,sicil){
  const k=acctKey(tenant,sicil), n=Date.now(), e=acctAttempts.get(k)||{count:0,lockUntil:0};
  e.count++; e.last=n;
  if(e.count>=MAX_ATTEMPTS){ e.lockUntil=n+LOCKOUT_MS; e.count=0;
    console.warn('[Güvenlik] Hesap kilitlendi: '+k+' — 15 dk'); }
  acctAttempts.set(k,e);
}
function clearAcct(tenant,sicil){ acctAttempts.delete(acctKey(tenant,sicil)); }
/* Eski kayıtları temizle (bellek sızıntısı olmasın) */
setInterval(function(){
  const n=Date.now();
  acctAttempts.forEach(function(v,k){ if(v.lockUntil<n && (n-(v.last||0))>3600000) acctAttempts.delete(k); });
  loginAttempts.forEach(function(v,k){ if(v.lockUntil<n && (n-(v.last||0))>3600000) loginAttempts.delete(k); });
}, 10*60*1000).unref&&0;

/* Genel API hız sınırı: bir IP dakikada en fazla 240 istek.
   Normal kullanımda 3sn'lik yenileme = 20/dk, bu sınıra hiç yaklaşmaz. */
const apiHits = new Map();
const API_WINDOW = 60*1000, API_MAX = 240;
function apiThrottled(ip){
  const n=Date.now(), e=apiHits.get(ip);
  if(!e || (n-e.t)>API_WINDOW){ apiHits.set(ip,{t:n,c:1}); return false; }
  e.c++;
  if(e.c>API_MAX){
    if(!e.warned){ e.warned=true; console.warn('[Güvenlik] API hız sınırı aşıldı — IP: '+ip); }
    return true;
  }
  return false;
}
setInterval(function(){
  const n=Date.now();
  apiHits.forEach(function(v,k){ if((n-v.t)>API_WINDOW*3) apiHits.delete(k); });
}, 5*60*1000).unref&&0;

function checkRateLimit(ip){
  const now=Date.now(), e=loginAttempts.get(ip)||{count:0,lockUntil:0};
  if(e.lockUntil>now) return {locked:true, dakika:Math.ceil((e.lockUntil-now)/60000)};
  return {locked:false};
}
function recordFail(ip){
  const now=Date.now(), e=loginAttempts.get(ip)||{count:0,lockUntil:0};
  e.count++;
  if(e.count>=MAX_ATTEMPTS){ e.lockUntil=now+LOCKOUT_MS; e.count=0; }
  loginAttempts.set(ip,e);
}
function clearAttempts(ip){ loginAttempts.delete(ip); }
/* ── Şirket oluşturma IP limiti (kötüye kullanım) ── */
const createAttempts=new Map();
function checkCreateLimit(ip){ const e=createAttempts.get(ip), now=Date.now(); if(e&&e.until>now&&e.count>=5) return {locked:true}; return {locked:false}; }
function recordCreate(ip){ const now=Date.now(); let e=createAttempts.get(ip); if(!e||e.until<now) e={count:0,until:now+3600000}; e.count++; createAttempts.set(ip,e); }
// Eski kayıtları temizle (saatte bir)
setInterval(()=>{ const now=Date.now(); loginAttempts.forEach((v,k)=>{ if(v.lockUntil<now&&v.count===0) loginAttempts.delete(k); }); }, 3600000);

/* ── Token iptal listesi: çıkış yapılan token 24 saat boyunca reddedilir ── */
const REVOKED = path.join(DATA_DIR, 'revoked-tokens.json');
let revokedCache=null;
function readRevoked(){
  if(revokedCache) return revokedCache;
  try{ revokedCache=JSON.parse(fs.readFileSync(REVOKED,'utf8'))||{}; }catch{ revokedCache={}; }
  return revokedCache;
}
function tokenId(tok){ return crypto.createHash('sha256').update(String(tok)).digest('hex').slice(0,32); }
function revokeToken(tok){
  const m=readRevoked(), n=Date.now();
  m[tokenId(tok)]=n+24*3600*1000;
  // süresi geçmiş kayıtları at
  Object.keys(m).forEach(k=>{ if(m[k]<n) delete m[k]; });
  revokedCache=m;
  try{ fs.writeFileSync(REVOKED, JSON.stringify(m)); }catch(e){}
}
function isRevoked(tok){
  const m=readRevoked(), e=m[tokenId(tok)];
  return !!(e && e>Date.now());
}

/* ── Web Push (bildirimler) ── */
let vapid=null;
function initVapid(){
  if(!webpush) return null;
  if(vapid) return vapid;
  try{ vapid=JSON.parse(fs.readFileSync(PUSH_KEYS,'utf8')); }
  catch{
    try{ vapid=webpush.generateVAPIDKeys(); fs.writeFileSync(PUSH_KEYS,JSON.stringify(vapid,null,2)); console.log('[PUSH] VAPID anahtarları üretildi'); }
    catch(e){ console.error('[PUSH] anahtar hatası:',e.message); return null; }
  }
  try{ webpush.setVapidDetails('mailto:erhan_meydan@hotmail.com', vapid.publicKey, vapid.privateKey); }catch(e){}
  return vapid;
}
/* Türkçe karakterleri sadeleştirir — 'Üretim' ve 'uretim' eşleşsin */
function nrm(s){ return String(s==null?'':s).toLowerCase()
  .replace(/ı/g,'i').replace(/İ/g,'i').replace(/ö/g,'o').replace(/ü/g,'u')
  .replace(/ş/g,'s').replace(/ç/g,'c').replace(/ğ/g,'g').trim(); }
/* Rol adını kanonik anahtara çevirir */
function roleKey(s){ const v=nrm(s);
  if(v==='muh') return 'muh';
  if(v.includes('yonet')||v==='admin'||v==='master') return 'yonetici';
  if(v.includes('takim')||v.includes('toolcrib')) return 'takimhane';
  if(v.includes('nc')) return 'nc';
  return 'uretim'; }
function readSubs(){ try{ return JSON.parse(fs.readFileSync(PUSH_SUBS,'utf8')); }catch{ return {}; } }
function writeSubs(d){ try{ fs.writeFileSync(PUSH_SUBS,JSON.stringify(d,null,2)); }catch(e){} }
function subKey(tenant,sicil){ return String(tenant||'').toUpperCase()+'|'+String(sicil||''); }
/* Bir kişinin birden çok cihazı olabilir (Play uygulaması, tarayıcı kısayolu, bilgisayar) —
   her cihaz ayrı kayıt; kişi başı en fazla 6 cihaz tutulur */
function _epHash(ep){ let h=0; const s=String(ep||''); for(let i=0;i<s.length;i++){ h=((h<<5)-h+s.charCodeAt(i))|0; } return (h>>>0).toString(36); }
function devKey(tenant,sicil,ep){ return subKey(tenant,sicil)+'|'+_epHash(ep); }
async function sendPush(tenant, targets, payload){
  if(!webpush || !initVapid()) return {sent:0,skipped:'web-push yok'};
  const subs=readSubs(), tPrefix=String(tenant||'').toUpperCase()+'|';
  const roles=(targets.roles||[]).map(roleKey);
  const sicils=(targets.sicils||[]).map(String);
  const exclude=String(targets.exclude||'');
  const jobs=[]; const dead=[];
  Object.keys(subs).forEach(k=>{
    if(!k.startsWith(tPrefix)) return;
    const e=subs[k]; if(!e||!e.sub) return;
    if(exclude && String(e.sicil)===exclude) return;
    const rk = roleKey(e.rol);
    const isMuhSub = rk==='uretim' && nrm(e.rol).includes('muhendis');
    const roleOk = roles.length ? (roles.includes(rk) || (isMuhSub && roles.includes('muh'))) : false;
    const sicilOk = sicils.length ? sicils.includes(String(e.sicil)) : false;
    if(!roleOk && !sicilOk) return;
    // Bölüm kısıtı: üretim personeli yalnız sorumlu olduğu bölümlerin bildirimini alır
    if(targets.dept && rk==='uretim'){
      const mine=(Array.isArray(e.bolumler)&&e.bolumler.length)?e.bolumler:(e.bolum?[e.bolum]:[]);
      const want=nrm(targets.dept);
      if(mine.length && !mine.some(b=>nrm(b)===want)) return;
    }
    // urgency:'high' → Android ekran kapalı/uyku modunda bile anında teslim eder (WhatsApp gibi)
    jobs.push(webpush.sendNotification(e.sub, JSON.stringify(payload), {TTL:86400, urgency:'high'}).catch(err=>{
      // 404/410: abonelik bitti · 401/403: anahtar uyuşmazlığı — ikisinde de kayıt silinir, cihaz yeniden abone olur
      if(err && [401,403,404,410].includes(err.statusCode)) dead.push(k);
    }));
  });
  await Promise.all(jobs);
  if(dead.length){ const s=readSubs(); dead.forEach(k=>delete s[k]); writeSubs(s); }
  return {sent:jobs.length-dead.length};
}

/* ── Çok-Şirketli (Multi-Tenant) Veri ── */
const TENANT_DIR = path.join(DATA_DIR, 'tenants');
const CODES_FILE = path.join(DATA_DIR, 'tenant-codes.json');
const DEFAULT_TENANT = 'MYD-ANA';
try { if(!fs.existsSync(TENANT_DIR)) fs.mkdirSync(TENANT_DIR, {recursive:true}); } catch(e){}
function normCode(c){ return String(c||'').trim().toUpperCase(); }
function safeName(c){ return normCode(c).replace(/[^A-Z0-9_-]/g,'_') || 'X'; }
/* Dosya adı için güvenli hale getirir (büyük/küçük harf korunur, yol çıkışı engellenir) */
function safeFile(s){ return String(s||'').replace(/[^A-Za-z0-9._-]/g,'_').replace(/\.{2,}/g,'_').slice(0,120) || 'x'; }
function tenantFile(t){ return path.join(TENANT_DIR, safeName(t||DEFAULT_TENANT)+'.json'); }
/* ── Şirket çöp kutusu: silinen şirket kalıcı yok edilmez, geri yüklenebilir ── */
const TRASH_DIR=path.join(DATA_DIR,'silinenler');
const TRASH_FILE=path.join(TRASH_DIR,'liste.json');
function readTrash(){ try{ return JSON.parse(fs.readFileSync(TRASH_FILE,'utf8')); }catch{ return {}; } }
function writeTrash(t){ try{ if(!fs.existsSync(TRASH_DIR)) fs.mkdirSync(TRASH_DIR,{recursive:true}); fs.writeFileSync(TRASH_FILE,JSON.stringify(t,null,2)); }catch(e){ console.error('[Çöp] '+e.message); } }
function latestBackup(tenant){
  try{ const dir=path.join(BACKUP_DIR,safeName(tenant));
    const f=fs.readdirSync(dir).filter(x=>/^data-\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort().pop();
    return f?path.join(dir,f):null; }catch(e){ return null; }
}
/* Önce çöp kutusundan, yoksa en son günlük yedekten geri yükler */
function restoreTenant(tenant, opts){
  opts=opts||{}; const codes=readCodes(), trash=readTrash(), t=trash[tenant];
  if(codes[tenant] && fs.existsSync(tenantFile(tenant))) return {ok:false,error:'Bu şirket zaten mevcut'};
  let src=null, from='';
  if(t && t.file && fs.existsSync(t.file)){ src=t.file; from='çöp kutusu'; }
  else { src=latestBackup(tenant); from=src?('yedek '+path.basename(src)):''; }
  if(!src) return {ok:false,error:'Bu şirket için yedek bulunamadı'};
  const d=JSON.parse(fs.readFileSync(src,'utf8'));
  writeData(tenant,d);
  const entry=Object.assign({}, (t&&t.entry)||{name:opts.name||tenant, created:Date.now(), active:true, expires:0});
  if(opts.access) entry.access=opts.access;
  codes[tenant]=entry; writeCodes(codes);
  delete trash[tenant]; writeTrash(trash);
  return {ok:true, tenant, from, reqs:(d.reqs||[]).length, access:entry.access||tenant, name:entry.name};
}
function readCodes(){ try{ return JSON.parse(fs.readFileSync(CODES_FILE,'utf8')); }catch{ return {}; } }
function writeCodes(c){ try{ fs.writeFileSync(CODES_FILE, JSON.stringify(c,null,2)); }catch(e){} }
/* Tahmin edilemeyen kod: ÖNEK-XXXX-XX (karışan harfler yok: 0/O, 1/I/L) */
const CODE_ABC='23456789ABCDEFGHJKMNPQRSTUVWXYZ';
function _rnd(n){ const b=crypto.randomBytes(n); let o=''; for(let i=0;i<n;i++) o+=CODE_ABC[b[i]%CODE_ABC.length]; return o; }
function genCode(prefix){ const p=(prefix||'CO').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,6)||'CO'; return p+'-'+_rnd(4)+'-'+_rnd(2); }
function _strongCode(c){ return /-[A-Z0-9]{4}-[A-Z0-9]{2}$/.test(c) || /-[0-9A-F]{5}$/.test(c); }
/* Şirket kodu: kayıt anahtarı (tenant) değişmez; girişte kullanılan "access" kodu
   ayrıca tutulur ve Sistem Yöneticisi tarafından yenilenebilir. Access atanmışsa
   eski kısa kod artık girişte kabul edilmez. */
function codeValid(code){
  const c=normCode(code), codes=readCodes();
  let key=null;
  if(codes[c] && !codes[c].access) key=c;
  else { for(const k in codes){ if(codes[k] && codes[k].access===c){ key=k; break; } } }
  if(!key){
    if(codes[c] && codes[c].access) return {ok:false,error:'Şirket kodu değişti. Yeni kodu sistem yöneticinizden alın.'};
    return {ok:false,error:'Geçersiz şirket kodu'};
  }
  const e=codes[key];
  if(e.active===false) return {ok:false,error:'Bu şirket kodu askıya alınmış'};
  return {ok:true,name:e.name,tenant:key,expires:e.expires||0,access:e.access||key};
}
function accessOf(tenant){ const e=readCodes()[normCode(tenant)]; return e?(e.access||normCode(tenant)):''; }
function rotateAccess(tenant){
  const codes=readCodes(), k=normCode(tenant); if(!codes[k]) return '';
  let nc; do{ nc=genCode(k.split('-')[0]); }while(codes[nc] || Object.keys(codes).some(x=>codes[x].access===nc));
  codes[k].access=nc; codes[k].accessAt=Date.now(); writeCodes(codes); return nc;
}
function licenseStatus(entry){
  if(!entry) return {state:'invalid'};
  const exp=entry.expires||0;
  const plan=entry.plan||'temel';
  if(!exp) return {state:'active', expires:0, daysLeft:null, plan, effectivePlan:plan};
  const now=Date.now(), daysLeft=Math.ceil((exp-now)/86400000);
  if(exp<now) return {state:'expired', expires:exp, daysLeft:0, plan, effectivePlan:plan};
  const trial=!!entry.trial;
  return {state: trial?'trial':'active', expires:exp, daysLeft, plan, effectivePlan: trial?'pro':plan};
}
function isExpired(tenant){ const e=readCodes()[normCode(tenant)]; const s=licenseStatus(e); return s.state==='expired'; }
// İlk açılışta eski data.json'u MYD-ANA alanına taşı + kodu kaydet
(function migrateLegacy(){
  try{
    const codes=readCodes();
    if(!fs.existsSync(tenantFile(DEFAULT_TENANT)) && fs.existsSync(DATA)){ fs.copyFileSync(DATA, tenantFile(DEFAULT_TENANT)); console.log('[OK] Mevcut veri '+DEFAULT_TENANT+' alanına taşındı.'); }
    if(!codes[DEFAULT_TENANT]){ codes[DEFAULT_TENANT]={name:'MYD (Ana)', created:Date.now(), active:true, expires:0, plan:'pro'}; writeCodes(codes); }
    else if(!codes[DEFAULT_TENANT].plan){ codes[DEFAULT_TENANT].plan='pro'; writeCodes(codes); }
    let ch=false;
    Object.keys(codes).forEach(k=>{
      if(k==='DEMO' || codes[k].access || _strongCode(k)) return;
      let nc; do{ nc=genCode(k.split('-')[0]); }while(codes[nc] || Object.keys(codes).some(x=>codes[x].access===nc));
      codes[k].access=nc; codes[k].accessAt=Date.now(); ch=true;
      console.log('[Güvenlik] '+k+' için yeni giriş kodu: '+nc);
    });
    if(ch) writeCodes(codes);
  }catch(e){ console.error('Migrasyon hatası:', e.message); }
})();

/* ── Veri İşlemleri (tenant bazlı) ── */
const _cleanedOnce=new Set();
function readData(tenant){
  let d;
  try{ d=JSON.parse(fs.readFileSync(tenantFile(tenant),'utf8')); }
  catch{ return {reqs:[],seq:1,config:null,cfgUpd:0}; }
  // Kayıtta birikmiş kopyalar varsa temizleyip diske geri yaz (süreç başına bir kez)
  if(_cleanedOnce.has(tenant)) return d;
  _cleanedOnce.add(tenant);
  try{
    const once=(d.reqs||[]).length; delete d._msgFixed;
    cleanTenantData(d);
    if((d.reqs||[]).length<once || d._msgFixed){
      if(d._msgFixed) console.log('[Onarım] '+tenant+': '+d._msgFixed+' bozuk mesaj kopyası temizlendi');
      delete d._msgFixed;
      dropPubCache(tenant);
      fs.writeFileSync(tenantFile(tenant),JSON.stringify(d));
      console.log('[Onarım] '+tenant+': '+once+' → '+d.reqs.length+' talep');
    }
  }catch(e){ console.error('[Onarım] '+e.message); }
  return d;
}
/* Arşive geçmiş taleplerin fotoları 90 gün sonra silinir — disk dolmasın */
const PHOTO_KEEP_DAYS = 90;
function cleanOldPhotos(){
  try{
    if(!fs.existsSync(PHOTO_DIR)) return;
    const limit=Date.now()-PHOTO_KEEP_DAYS*86400000;
    let n=0;
    fs.readdirSync(PHOTO_DIR).forEach(t=>{
      const dir=path.join(PHOTO_DIR,t);
      let st; try{ st=fs.statSync(dir); }catch(e){ return; }
      if(!st.isDirectory()) return;
      fs.readdirSync(dir).forEach(f=>{
        const p=path.join(dir,f);
        try{ if(fs.statSync(p).mtimeMs < limit){ fs.unlinkSync(p); n++; } }catch(e){}
      });
    });
    if(n) console.log('[foto] '+n+' eski fotoğraf silindi ('+PHOTO_KEEP_DAYS+' gün)');
  }catch(e){}
}
setInterval(cleanOldPhotos, 24*3600*1000);
setInterval(()=>{ try{ const m=process.memoryUsage(); console.log('[bellek] heap '+Math.round(m.heapUsed/1048576)+' MB · toplam '+Math.round(m.rss/1048576)+' MB · önbellek '+_pubCache.size); }catch(e){} }, 15*60*1000);
setTimeout(cleanOldPhotos, 60000);

function dailyBackup(tenant, d){
  try{
    const dir=path.join(BACKUP_DIR, safeName(tenant));
    if(!fs.existsSync(dir)) fs.mkdirSync(dir,{recursive:true});
    const day=new Date().toISOString().slice(0,10);
    const file=path.join(dir,'data-'+day+'.json');
    if(!fs.existsSync(file)) fs.writeFileSync(file,JSON.stringify(d));
    fs.readdirSync(dir).forEach(f=>{
      const m=f.match(/data-(\d{4}-\d{2}-\d{2})\.json/);
      if(m&&(Date.now()-new Date(m[1]).getTime())/86400000>60) fs.unlinkSync(path.join(dir,f));
    });
  }catch(e){}
}
/* ── BELLEK: GET yoklaması önbelleği ──
   Her cihaz 3 saniyede bir veri istiyor. Daha önce her istekte dosya diskten
   okunup ayrıştırılıyor, kopya taraması ve PIN temizliği baştan yapılıyordu;
   kullanıcı sayısı arttıkça bellek 512 MB sınırını aşıyordu.
   Artık temizlenmiş veri şirket başına bir kez hazırlanır ve dosya değişene kadar
   aynısı kullanılır. Yanıtın içeriği birebir aynıdır; istemci tarafı değişmedi.
   Her yazmada önbellek silinir; ayrıca dosyanın değişme zamanı + boyutu da
   kontrol edilir — başka yoldan yazılırsa yine yeni veri okunur. */
const _pubCache=new Map();
/* ── KAYIT SIRASI (talep kaybı düzeltmesi) ──
   Birden çok cihaz aynı anda kaydettiğinde ikisi de dosyanın aynı eski hâlini
   okuyup birleştiriyor, sonra yazan öncekinin talebini siliyordu (PIN
   şifreleme beklemesi bu aralığı açıyordu). Artık bir şirketin kayıtları
   tek tek işlenir: okuma → birleştirme → yazma bölünmez. */
const _tenantQueue=new Map(), _qDepth=new Map();
const MAX_PENDING_SAVES=6;   // şirket başına bekleyen kayıt üst sınırı
function withTenantLock(tenant, fn){
  _qDepth.set(tenant,(_qDepth.get(tenant)||0)+1);
  const prev=_tenantQueue.get(tenant)||Promise.resolve();
  const run=prev.then(()=>fn(), ()=>fn());
  const tail=run.catch(()=>{});
  _tenantQueue.set(tenant, tail);
  tail.then(()=>{ const n=(_qDepth.get(tenant)||1)-1; if(n>0) _qDepth.set(tenant,n); else _qDepth.delete(tenant);
    if(_tenantQueue.get(tenant)===tail) _tenantQueue.delete(tenant); });
  return run;
}
function _fileSig(tenant){ try{ const st=fs.statSync(tenantFile(tenant)); return st.mtimeMs+':'+st.size; }catch(e){ return 'none'; } }
function dropPubCache(tenant){ _pubCache.delete(tenant); }
function _buildPub(tenant, d){
  const pub=publicData(d);
  const dms=Array.isArray(pub.dms)?pub.dms.slice():[];
  delete pub.dms;
  const e={sig:_fileSig(tenant), base:JSON.stringify(pub), dms:dms};   // dms hariç tüm veri — bir kez
  _pubCache.set(tenant,e);
  return e;
}
function _pubEntry(tenant){
  const c=_pubCache.get(tenant);
  if(c && c.sig===_fileSig(tenant)) return c;
  return _buildPub(tenant, readData(tenant));             // readData onarım yazmış olabilir: imza sonra alınır
}
function publicDataCached(tenant){ const e=_pubEntry(tenant); const o=JSON.parse(e.base); o.dms=e.dms.slice(); return o; }
/* Kişiye özel yanıt metni: ortak metin + yalnız kendi sohbetleri */
function userPayload(tenant, req){
  const e=_pubEntry(tenant), s=String((req.user||{}).sicil||'');
  const mine=e.dms.filter(t=>String(t.a)===s||String(t.b)===s);
  const b=e.base;
  return b.length>2 ? b.slice(0,-1)+',"dms":'+JSON.stringify(mine)+'}' : '{"dms":'+JSON.stringify(mine)+'}';
}
function writeData(tenant, d){
  dropPubCache(tenant);
  try{ fs.writeFileSync(tenantFile(tenant),JSON.stringify(d)); try{ _buildPub(tenant,d); }catch(e){} dailyBackup(tenant, d); }
  catch(e){ console.error('Yazma hatası:',e.message); }
}
/* ── Çakışma çözümü: hangi kayıt daha yeni? ──
   Yalnızca _upd zaman damgasına bakmak güvenli değil: cihaz saatleri
   birkaç dakika kayarsa teslim edilmiş bir talep eski hâline dönebiliyordu.
   history dizisi her aşama değişiminde uzar ve saatten bağımsızdır —
   nedensel sıralama için onu kullanıyoruz. */
function _histLen(r){ return (r && Array.isArray(r.history)) ? r.history.length : 0; }
function _stageOf(r){ return (r && typeof r.stage==='number') ? r.stage : 0; }
/* Geri gitme kasıtlı mı (teslim reddi / iptal) */
function _intentionalBack(inc, from, to){
  if(!inc) return false;
  var atlanan=(typeof from==='number'&&typeof to==='number')?(from-to):1;
  // Üç veya daha fazla aşama geri gidiş hiçbir ekranda üretilemez
  if(atlanan>=3) return false;
  if(inc.reddedildi) return true;
  if(inc.iptal || inc.cancelled) return true;
  if(inc._backAt) return true;                 // elle geri alma damgası
  var h=(inc.history||[]);
  var last=h.length?h[h.length-1]:null;
  return !!(last && last.note && /reddedil|iptal|geri/i.test(last.note));
}
/* Mesajları birleştir — iki cihaz aynı anda yazarsa hiçbiri kaybolmaz */
/* Mesaj birleştirme. Aynı kişi aynı milisaniyede tek mesaj atabilir: anahtar
   zaman+kişidir, metin DEĞİL. Önceden metin anahtardaydı; aktarımda bozulan
   Türkçe karakter (\uFFFD) her seferinde "yeni mesaj" sayılıp kopya üretiyordu.
   Aynı mesajın sürümlerinden en az bozuk olanı tutulur. */
function _bozuk(t){ var n=0, s=String(t||''); for(var i=0;i<s.length;i++) if(s.charCodeAt(i)===0xFFFD) n++; return n; }
function _mergeMsgs(a,b){
  var out=[], at={};
  [a,b].forEach(function(list){ (list||[]).forEach(function(m){
    if(!m) return;
    var k = m.ts ? (m.ts+'|'+(m.sicil||'')+'|'+(m.by||'')) : ('0|'+(m.sicil||'')+'|'+String(m.text||''));
    if(k in at){ var i=at[k]; if(_bozuk(m.text)<_bozuk(out[i].text)) out[i]=m; return; }
    at[k]=out.length; out.push(m);
  }); });
  return out.sort(function(x,y){ return (x.ts||0)-(y.ts||0); });
}
/* Kazanan kaydı döndürür (ex: mevcut, inc: gelen) */
/* Son kasıtlı aşama işleminin zamanı (ileri veya geri) */
function _actStamp(r){ return (r && r._actAt) ? r._actAt : 0; }
function pickReq(ex, inc){
  if(!ex) return inc;
  if(!inc) return ex;
  var ae=_actStamp(ex), ai=_actStamp(inc);
  var he=_histLen(ex), hi=_histLen(inc);
  var se=_stageOf(ex), si=_stageOf(inc);
  /* Geri düşüşü tek noktadan denetle — kasıtsız her geri gidiş reddedilir.
     _actAt yolu dahil tüm karar yollarından sonra uygulanır. */
  function _guard(w){
    var ust=(se>si)?se:si;                                // iki taraftaki en ileri aşama
    var sw=_stageOf(w);
    if(sw>=ust) return w;                                 // ileri ya da aynı: sorun yok
    if(_intentionalBack(w, ust, sw)) return w;            // kasıtlı geri: kabul
    return (se>=si)?ex:inc;                               // kasıtsız geri: ileri olan korunur
  }
  // Son kasıtlı aşama işlemi kazanır — kullanıcının en güncel kararı
  if(ae!==ai && (ae||ai)){
    var w0=_guard((ai>ae)?inc:ex);
    var eg=Object.assign({}, ex.escLog||{}, inc.escLog||{});
    if(Object.keys(eg).length) w0=Object.assign({}, w0, {escLog:eg});
    var mg=_mergeMsgs(ex.mesajlar, inc.mesajlar);
    if(mg.length!==(w0.mesajlar||[]).length) w0=Object.assign({}, w0, {mesajlar:mg});
    return w0;
  }
  var winner;
  if(hi>he) winner=inc;
  else if(hi<he) winner=ex;
  else if(si!==se){
    // Aynı geçmiş uzunluğu, farklı aşama: ileri olan kazanır,
    // geri gitme yalnızca kasıtlıysa (teslim reddi/iptal) kabul edilir
    if(si>se) winner=inc;
    else winner=_intentionalBack(inc, se, si)?inc:ex;
  }
  else winner=((inc._upd||0)>(ex._upd||0))?inc:ex;

  // Her geri düşüş denetlenir — yalnız teslim edilmişler değil
  winner=_guard(winner);

  // Eskalasyon defterini birleştir — aynı adım iki cihazda ayrı ayrı yükseltilmesin
  var el=Object.assign({}, ex.escLog||{}, inc.escLog||{});
  if(Object.keys(el).length){ winner=Object.assign({}, winner, {escLog:el}); }
  // Mesajları her iki taraftan birleştir
  var msgs=_mergeMsgs(ex.mesajlar, inc.mesajlar);
  if(msgs.length!==(winner.mesajlar||[]).length){
    winner=Object.assign({}, winner, {mesajlar:msgs});
  }
  return winner;
}


/* ══ Talep birleştirme — kalıcı kimliğe (key) göre ══
   İki cihaz aynı anda talep açınca aynı numarayı (TLP-2026-0042) alabiliyor.
   Eskiden birleştirme numaraya göre yapıldığı için biri sessizce siliniyordu.
   Artık her talep kendi kalıcı kimliğiyle eşleşir; numara çakışırsa sonra
   açılan talebe yeni numara verilir, hiçbir talep kaybolmaz. */
function _reqLookup(list){
  var byKey=new Map(), byId=new Map();
  (list||[]).forEach(function(r){ if(!r) return; if(r.key) byKey.set(r.key,r); if(!byId.has(r.id)) byId.set(r.id,r); });
  return function(r){
    if(r.key && byKey.has(r.key)) return byKey.get(r.key);
    var c=byId.get(r.id);
    // Kimliği olmayan eski kayıt ile numarası aynı olan kayıt aynı taleptir
    if(c && (!c.key || !r.key)) return c;
    return null;
  };
}
function _reqSlot(r){ return r.key || ('id:'+r.id); }
/* Aynı numarayı taşıyan farklı talepleri yeniden numaralar.
   İlk açılan numarasını korur; sonrakiler boş numaraya taşınır. */
function _resolveIdClash(list, seq, deleted){
  var groups=new Map();
  list.forEach(function(r){ if(!r||!r.id) return; if(!groups.has(r.id)) groups.set(r.id,[]); groups.get(r.id).push(r); });
  var used=new Set(list.map(function(r){ return r&&r.id; }));
  var yil=new Date().getFullYear();
  var n=Math.max(1, seq||1);
  var renamed=[];
  function nextFree(){
    var id;
    do { id='TLP-'+yil+'-'+String(n).padStart(4,'0'); n++; }
    while(used.has(id) || (deleted && deleted[id]));
    used.add(id); return id;
  }
  groups.forEach(function(g){
    if(g.length<2) return;
    // Aynı talebin kopyaları numaralanmaz — tekilleştirme onları birleştirir
    var imzalar=new Set(g.map(function(r){ return _reqSig(r)||('x'+Math.random()); }));
    if(imzalar.size<2) return;
    g.sort(function(a,b){ return ((a.createdAt||0)-(b.createdAt||0)) || String(a.key||'').localeCompare(String(b.key||'')); });
    for(var i=1;i<g.length;i++){
      var eski=g[i].id, yeni=nextFree();
      g[i].id=yeni;
      g[i]._upd=Math.max(g[i]._upd||0, Date.now());
      g[i].history=(g[i].history||[]).concat([{stage:g[i].stage||0, ts:Date.now(), note:'Numara çakışması: '+eski+' → '+yeni}]);
      renamed.push({from:eski,to:yeni,key:g[i].key});
    }
  });
  return {seq:n, renamed:renamed};
}


/* ══ Çoğalmış talepleri tekilleştirme ══
   Aynı talebin birden çok kopyası (farklı numara/kimlik ile) oluşabiliyordu.
   Bir talebi gerçek olarak tanımlayan şey açılış anı + açan kişi + iş emri +
   tezgahtır; numara ve kimlik değişse de bunlar değişmez. Aynı imzayı taşıyan
   kayıtlar tek talebe indirilir, mesajlar/fotoğraflar/eskalasyon birleştirilir. */
function _reqSig(r){
  if(!r || !r.createdAt) return null;
  var o=r.olusturan||{};
  return [r.createdAt, String(o.sicil||''), String(r.isemri||''), String(r.tezgah||''), r.isAparat?1:0].join('|');
}
function _hasClashNote(r){
  return (r.history||[]).some(function(h){ return h && h.note && /Numara çakışması/.test(h.note); });
}
function _dedupeReqs(list){
  var groups=new Map(), out=[], removed=0;
  (list||[]).forEach(function(r){
    if(!r) return;
    var s=_reqSig(r);
    if(!s){ out.push(r); return; }
    if(!groups.has(s)) groups.set(s,[]);
    groups.get(s).push(r);
  });
  groups.forEach(function(g){
    if(g.length===1){ out.push(g[0]); return; }
    removed+=g.length-1;
    // Asıl numara: çakışma notu taşımayan, yoksa en küçük numara
    var asil=g.filter(function(r){ return !_hasClashNote(r); });
    if(!asil.length) asil=g.slice();
    asil.sort(function(a,b){ return String(a.id).localeCompare(String(b.id)); });
    var keepId=asil[0].id;
    var keys=g.map(function(r){ return r.key; }).filter(Boolean).sort();
    var keepKey=keys.length?keys[0]:null;
    // En ileri/ en güncel durumu seç
    var w=g[0];
    for(var i=1;i<g.length;i++) w=pickReq(w,g[i]);
    w=Object.assign({}, w);
    // Tüm kopyalardaki mesajlar, fotoğraflar, eskalasyon kaydı birleşir
    var msgs=[]; g.forEach(function(r){ msgs=_mergeMsgs(msgs, r.mesajlar); });
    w.mesajlar=msgs;
    var foto=[]; g.forEach(function(r){ (r.fotolar||[]).forEach(function(f){ if(foto.indexOf(f)<0) foto.push(f); }); });
    if(foto.length) w.fotolar=foto;
    var esc={}; g.forEach(function(r){ Object.assign(esc, r.escLog||{}); });
    if(Object.keys(esc).length) w.escLog=esc;
    // Çakışma notlarını geçmişten çıkar
    w.history=(w.history||[]).filter(function(h){ return !(h && h.note && /Numara çakışması/.test(h.note)); });
    w.id=keepId;
    if(keepKey) w.key=keepKey;
    out.push(w);
  });
  return {list:out, removed:removed};
}
/* Kimliği olmayan eski kayıtlara her cihazda AYNI kimliği verir */
function _ensureKeys(list){
  (list||[]).forEach(function(r){
    if(r && !r.key){ var s=_reqSig(r); r.key = s ? ('L:'+s) : ('L:id:'+r.id); }
  });
}

/* Kayıtlı veride biriken kopyaları açılışta ve her okumada temizler */
function cleanTenantData(d){
  if(!d || !Array.isArray(d.reqs)) return d;
  _ensureKeys(d.reqs);
  var dd=_dedupeReqs(d.reqs);
  if(dd.removed){ d.reqs=dd.list; d._cleanedAt=Date.now(); }
  // Bozuk karakterle çoğalmış mesaj kopyalarını tek mesaja indir
  var once=0, sonra=0;
  d.reqs.forEach(function(r){ if(Array.isArray(r.mesajlar)){ once+=r.mesajlar.length; r.mesajlar=_mergeMsgs(r.mesajlar,[]); sonra+=r.mesajlar.length; } });
  if(sonra<once){ d._cleanedAt=Date.now(); d._msgFixed=(once-sonra); }
  return d;
}

/* ══ Duyuru birleştirme: içerik en güncel _upd ile, okuyanlar birleşim ══ */
function mergeDuyurular(a,b){
  var m=new Map();
  (a||[]).forEach(function(d){ if(d&&d.id) m.set(d.id, d); });
  (b||[]).forEach(function(d){
    if(!d||!d.id) return;
    var ex=m.get(d.id);
    if(!ex){ m.set(d.id, d); return; }
    var w=Object.assign({}, ((d._upd||0)>(ex._upd||0))?d:ex);
    w.okuyanlar=Object.assign({}, ex.okuyanlar||{}, d.okuyanlar||{});
    if(ex.silindi||d.silindi) w.silindi=Math.max(ex.silindi||0, d.silindi||0)||true;
    m.set(d.id, w);
  });
  // 90 günden eski silinmiş/süresi dolmuş duyurular temizlenir
  var lim=Date.now()-90*86400000;
  return [...m.values()].filter(function(d){ return !((d.silindi||(d.bitis&&d.bitis<Date.now())) && (d._upd||d.ts||0)<lim); });
}
/* Kişisel mesajlar — yalnız iki taraf görür, 90 gün saklanır */
function mergeDms(a,b){
  var map={}, lim=Date.now()-90*86400000;
  [a||[],b||[]].forEach(function(list){ list.forEach(function(t){
    if(!t||!t.id) return; var ex=map[t.id];
    if(!ex){ map[t.id]=JSON.parse(JSON.stringify(t)); return; }
    ex.msgs=_mergeMsgs(ex.msgs,t.msgs);
    var rd=Object.assign({},ex.read||{}); Object.keys(t.read||{}).forEach(function(k){ if((t.read[k]||0)>(rd[k]||0)) rd[k]=t.read[k]; });
    ex.read=rd; ex._upd=Math.max(ex._upd||0,t._upd||0);
  }); });
  return Object.keys(map).map(function(k){ var t=map[k]; t.msgs=(t.msgs||[]).filter(function(m){ return (m.ts||0)>=lim; }); return t; }).filter(function(t){ return t.msgs.length; });
}
/* Kullanıcıya yalnız kendi yazışmaları gider */
function dmsForUser(d, req){
  if(!d) return d; const s=String((req.user||{}).sicil||'');
  d.dms=(d.dms||[]).filter(t=>String(t.a)===s||String(t.b)===s);
  return d;
}
/* Gelen yazışmaları süz: yetkisiz veya taraf olmadığı sohbet atılır,
   başkası adına mesaj ve okundu bilgisi yazılamaz */
function enforceDms(req, inc, cur){
  if(!inc||!Array.isArray(inc.dms)) return;
  const s=String((req.user||{}).sicil||'');
  if(!hasPerm(req,'msg',cur)){ delete inc.dms; return; }
  const curMap={}; (cur.dms||[]).forEach(t=>{ curMap[t.id]=t; });
  inc.dms=inc.dms.filter(t=>t&&(String(t.a)===s||String(t.b)===s)).map(t=>{
    const ex=curMap[t.id]||{msgs:[],read:{}};
    const keys=new Set((ex.msgs||[]).map(m=>m.ts+'|'+m.sicil+'|'+m.text));
    const msgs=(t.msgs||[]).filter(m=>String(m.sicil)===s||keys.has(m.ts+'|'+m.sicil+'|'+m.text)).map(m=>Object.assign({},m,{text:String(m.text||'').slice(0,1000)}));
    const read=Object.assign({},ex.read||{}); if(t.read&&t.read[s]) read[s]=Math.max(read[s]||0,t.read[s]);
    return {id:t.id,a:t.a,b:t.b,msgs:msgs,read:read,_upd:t._upd||0};
  });
}
/* Eski otomatik eskalasyon mesajları talep yazışmasından çıkarılır.
   Tekrar yükseltilmesin diye önce eskalasyon defterine işlenir. */
function stripEscMsgs(r){
  if(!r||!Array.isArray(r.mesajlar)) return;
  const esc=r.mesajlar.filter(m=>m&&typeof m.text==='string'&&m.text.indexOf('Otomatik eskalasyon')>=0);
  if(!esc.length) return;
  r.escLog=r.escLog||{};
  esc.forEach(m=>{ const k='st'+String(r.stage||0); if(!r.escLog[k]){ const mm=/(\S+) → (\S+)\./.exec(m.text)||[]; r.escLog[k]={ts:m.ts||Date.now(),from:mm[1]||'',to:mm[2]||''}; } });
  r.mesajlar=r.mesajlar.filter(m=>!(m&&typeof m.text==='string'&&m.text.indexOf('Otomatik eskalasyon')>=0));
}
function merge(cur,inc){
  if(!inc) return cur;
  if(Array.isArray(inc.dms)||Array.isArray(cur.dms)) cur.dms=mergeDms(cur.dms, inc.dms);
  try{
    const pl=(inc.config&&Array.isArray(inc.config.personnel)&&inc.config.personnel.length)?inc.config.personnel:((cur.config&&cur.config.personnel)||[]);
    if(pl.length>2 && Array.isArray(cur.dms)){
      const ok=new Set(pl.map(p=>String(p.sicil))); ok.add('admin');
      cur.dms=cur.dms.filter(t=>ok.has(String(t.a))&&ok.has(String(t.b)));
    }
  }catch(e){}
  if(Array.isArray(inc.duyurular)||Array.isArray(cur.duyurular)) cur.duyurular=mergeDuyurular(cur.duyurular, inc.duyurular);
  // Aparat/fikstür: kayıt bazında, en son güncellenen kazanır
  if(Array.isArray(inc.fikstur)||Array.isArray(cur.fikstur)){
    const m=new Map(); (cur.fikstur||[]).concat(inc.fikstur||[]).forEach(r=>{ if(!r||!r.id) return; const o=m.get(r.id); if(!o||(r._upd||0)>(o._upd||0)) m.set(r.id,r); });
    cur.fikstur=[...m.values()].slice(-3000);
  }
  // ── Config koruması ──
  // Hatalı/varsayılan bir istemci yükünün gerçek personel ve tezgah listesini
  // ezmesini engeller. Sayıya değil KİMLİĞE bakar: gelen liste mevcut
  // personelin çoğunu tanımıyorsa (siciller örtüşmüyorsa) başka bir şirketin
  // ya da örnek verinin yüküdür — reddedilir.
  // Bilinçli değişiklikler (Excel yükleme, ayar sıfırlama) cfgForce ile gelir.
  if(inc.config && (inc.cfgUpd||0)>(cur.cfgUpd||0)){
    const cp=(cur.config&&Array.isArray(cur.config.personnel))?cur.config.personnel:[];
    const ip=(inc.config&&Array.isArray(inc.config.personnel))?inc.config.personnel:[];
    let ok=true, reason='';
    if(!inc.cfgForce && cp.length>=3 && ip.length){
      const incSet=new Set(ip.map(p=>String(p&&p.sicil)));
      const kept=cp.filter(p=>incSet.has(String(p&&p.sicil))).length;
      // Mevcut personelin %40'ından azı korunuyorsa yabancı yük say
      if(kept < Math.ceil(cp.length*0.4)){
        ok=false; reason='personel örtüşmesi düşük ('+kept+'/'+cp.length+')';
      }
    }
    if(ok){ cur.config=inc.config; cur.cfgUpd=inc.cfgUpd; changed=true; }
    else console.warn('[merge] Config güncellemesi reddedildi — '+reason);
  }
  else if(!cur.config&&inc.config){ cur.config=inc.config; cur.cfgUpd=inc.cfgUpd||0; changed=true; }
  cur.deleted=cur.deleted||{};
  if(inc.deleted){ for(const id in inc.deleted){ const ts=inc.deleted[id]||0; if(ts>(cur.deleted[id]||0)) cur.deleted[id]=ts; } }
  /* Silme kaydı kalıcı kimliğe (key) göre uygulanır. Talep numarası
     yeniden kullanıldığında yeni talep eski silme kaydına takılmaz. */
  const dead=(id,upd,r)=>{
    if(r && r.key){
      const kts=cur.deleted[r.key];
      if(!kts) return false;
      if((r.createdAt||0) > kts) return false;
      return kts>=(upd||0);
    }
    const ts=cur.deleted[id];
    if(!ts) return false;
    if(r && (r.createdAt||0) > ts) return false;
    return ts>=(upd||0);
  };
  const find=_reqLookup(cur.reqs||[]);
  const map=new Map((cur.reqs||[]).map(r=>[_reqSlot(r),r]));
  (inc.reqs||[]).forEach(r=>{
    if(dead(r.id,r._upd,r)) return;
    // Numara yeniden kullanıldıysa eski silme izini kaldır ki tekrar elenmesin
    if(!r.key && cur.deleted[r.id] && (r.createdAt||0)>cur.deleted[r.id]) delete cur.deleted[r.id];
    const ex=find(r);
    if(ex){ map.delete(_reqSlot(ex)); const w=pickReq(ex,r); if(!w.key && (ex.key||r.key)) w.key=ex.key||r.key; map.set(_reqSlot(w),w); }
    else map.set(_reqSlot(r),r);
  });
  cur.reqs=[...map.values()].filter(r=>!dead(r.id,r._upd,r));
  cur.seq=Math.max(cur.seq||1,inc.seq||1);
  // Önce çoğalmış kopyaları birleştir, sonra kalan gerçek çakışmaları numarala
  _ensureKeys(cur.reqs);
  const dd=_dedupeReqs(cur.reqs); cur.reqs=dd.list;
  cur.reqs.forEach(stripEscMsgs);
  if(dd.removed) console.log('[Tekilleştirme] '+dd.removed+' kopya birleştirildi');
  const cl=_resolveIdClash(cur.reqs, cur.seq, cur.deleted);
  cur.seq=Math.max(cur.seq, cl.seq);
  if(cl.renamed.length) console.log('[Numara çakışması] '+cl.renamed.map(x=>x.from+'→'+x.to).join(', '));
  if(inc.cards){ const cm=new Map((cur.cards||[]).map(c=>[c.id,c])); (inc.cards||[]).forEach(c=>{ const e=cm.get(c.id); if(!e||(c._upd||0)>(e._upd||0)) cm.set(c.id,c); }); cur.cards=[...cm.values()]; cur.cardSeq=Math.max(cur.cardSeq||1,inc.cardSeq||1); }
  return cur;
}

/* ── PIN Hash Güncelleme ── */
// Düz metin PIN'leri bcrypt ile hash'ler (tek seferlik migrasyon)
async function ensureHashedPins(data){
  if(!bcrypt||!data.config||!data.config.personnel) return false;
  let changed=false;
  for(const p of data.config.personnel){
    if(p.pin && !p.pin.startsWith('$2')){
      p.pin = await bcrypt.hash(String(p.pin), 10);
      changed=true;
    }
  }
  return changed;
}

/* ── İstemciye gidecek veriyi temizle: PIN ve hash'ler asla dışarı çıkmaz ── */
function publicData(d){
  // Bellek: tüm verinin derin kopyası yerine yüzeysel kopya. Değiştirilen tek
  // yer personel listesi; o da yeni nesnelerle kurulur, kaynak veri bozulmaz.
  const out=Object.assign({}, d||{});
  try{
    if(out.config && typeof out.config==='object') out.config=Object.assign({}, out.config);
    if(out.config && Array.isArray(out.config.personnel)){
      out.config.personnel = out.config.personnel.map(p=>{
        const q=Object.assign({},p);
        q.pinVar = !!(p.pinSelf && (p.pin || p.pinHash));
        delete q.pin; delete q.pinHash;
        return q;
      });
    }
    delete out.adminPin;
  }catch(e){}
  return out;
}
function publicUser(u){
  if(!u) return u;
  const q=Object.assign({},u);
  q.pinVar = !!(u.pin || u.pinHash);
  delete q.pin; delete q.pinHash;
  return q;
}
/* İstemciden gelen config: yeni düz PIN'leri hash'le, dokunulmayanların hash'ini koru */
/* Kişinin kendi belirlediği şifreye (pinSelf) Excel/ayarlar ASLA dokunmaz.
   Excel'deki PIN yalnızca henüz kendi şifresini belirlememiş kişide geçici şifre olur.
   İstemci şifre özeti ve pinSelf bilgisini yazamaz — bunlar her zaman sunucudan gelir. */
async function reconcilePins(incoming, current){
  try{
    if(!incoming || !incoming.config || !Array.isArray(incoming.config.personnel)) return;
    const cur=(current&&current.config&&Array.isArray(current.config.personnel))?current.config.personnel:[];
    const byS=new Map(); cur.forEach(p=>{ const k=String(p.sicil); if(!byS.has(k)||p.pinHash) byS.set(k,p); });
    const hashed={};
    for(const p of incoming.config.personnel){
      const k=String(p.sicil), old=byS.get(k);
      const plain=(p.pin && !String(p.pin).startsWith('$2')) ? String(p.pin).trim() : '';
      const oldHash=old && (old.pinHash||old.pin);
      delete p.pinHash; delete p.pinSelf;
      if(old && old.pinSelf && oldHash){ p.pinHash=oldHash; p.pinSelf=true; }          // kendi şifresi: korunur
      else if(plain){                                                                // Excel'den geçici şifre
        if(!hashed[k+'|'+plain]) hashed[k+'|'+plain]=bcrypt ? await bcrypt.hash(plain,10) : plain;
        p.pinHash=hashed[k+'|'+plain]; p.pinSelf=false;
      }
      else if(oldHash && p.pinVar!==false){ p.pinHash=oldHash; p.pinSelf=!!old.pinSelf; }
      delete p.pin; delete p.pinVar;
    }
  }catch(e){ console.error('[PIN] reconcile:',e.message); }
}
async function _hash(x){ return bcrypt ? await bcrypt.hash(String(x),10) : String(x); }
function _tempPin(){ const b=crypto.randomBytes(6); let o=''; for(let i=0;i<6;i++) o+=String(b[i]%10); return o; }
function _bumpTok(data, sicil){
  data.config=data.config||{}; data.config.tokVer=Object.assign({}, data.config.tokVer||{});
  data.config.tokVer[String(sicil)]=(+data.config.tokVer[String(sicil)]||0)+1;
}

/* ── Kişiye özel yetki — yönetici her şeye; diğerleri yalnız verilenlere ── */
function userPerms(req, data){
  const u=req.user||{};
  if(String(u.sicil)==='admin') return ['*'];          // kök Sistem Yöneticisi
  const d=data||readData(u.tenant||DEFAULT_TENANT);
  const pm=(d&&d.config&&d.config.perms)||{};
  return Array.isArray(pm[String(u.sicil)])?pm[String(u.sicil)]:[];
}
function hasPerm(req, k, data){ const p=userPerms(req,data); return p.indexOf('*')>=0||p.indexOf(k)>=0; }
/* Yetkisiz kullanıcının ayar değişikliklerini sunucuda süzer */
/* Kişi paketleri şirket paketini aşamaz */
function _clampUserPlans(req, cfg){
  try{
    if(!cfg||!cfg.userPlans) return;
    const O=['temel','plus','pro'];
    const st=licenseStatus(readCodes()[normCode((req.user||{}).tenant||DEFAULT_TENANT)]);
    const top=O.indexOf(st.plan||'temel');
    Object.keys(cfg.userPlans).forEach(k=>{ const i=O.indexOf(cfg.userPlans[k]); if(i<=0||i>top) delete cfg.userPlans[k]; });
  }catch(e){}
}
function enforceConfigPerms(req, inc, cur){
  if(!inc||!inc.config) return;
  if(hasPerm(req,'*',cur)){
    _clampUserPlans(req, inc.config);                              // Sistem Yöneticisi
    // Tam yetkiyi yalnız kök admin verip alabilir
    if(String((req.user||{}).sicil)!=='admin' && inc.config.perms){
      const cp=(cur&&cur.config&&cur.config.perms)||{};
      Object.keys(inc.config.perms).forEach(s=>{ const l=(inc.config.perms[s]||[]).filter(k=>k!=='*'); if((cp[s]||[]).indexOf('*')>=0) l.push('*'); inc.config.perms[s]=l; });
      Object.keys(cp).forEach(s=>{ if((cp[s]||[]).indexOf('*')>=0 && !inc.config.perms[s]) inc.config.perms[s]=['*']; });
    }
    return;
  }
  const p=userPerms(req,cur);
  const curCfg=(cur&&cur.config)||{};
  const can=k=>p.indexOf(k)>=0;
  if(!can('org')&&!can('brand')&&!can('reset')){ delete inc.config; delete inc.cfgUpd; return; }
  // Yetki tablosu ve yönetici şifresi yalnızca yöneticide
  inc.config.perms=curCfg.perms||{};
  // Kişi paketlerini yalnızca Sistem Yöneticisi değiştirir
  if(curCfg.userPlans) inc.config.userPlans=curCfg.userPlans; else delete inc.config.userPlans;
  // Oturum sürümü ve kilit ayarları yalnızca Sistem Yöneticisinde
  ['tokVer','lockMin','lockMinRem','relAnnounced','requirePin'].forEach(k=>{ if(k in curCfg) inc.config[k]=curCfg[k]; else delete inc.config[k]; });
  if('adminPin' in curCfg) inc.config.adminPin=curCfg.adminPin;
  // Yetkisi olmayan alanları sunucudaki değerle sabitle
  if(!can('org')&&!can('reset')){ ['personnel','departments','holders','katalog'].forEach(k=>{ if(k in curCfg) inc.config[k]=curCfg[k]; else delete inc.config[k]; }); }
  if(!can('brand')&&!can('reset')){ if('brandLogo' in curCfg) inc.config.brandLogo=curCfg.brandLogo; else delete inc.config.brandLogo; }
}

/* ── PIN Doğrulama ── */
async function verifyPin(stored, entered){
  if(!stored) return !entered; // PIN yoksa boş girişe izin ver
  if(!bcrypt) return String(stored)===String(entered); // bcrypt yoksa düz karşılaştır (geçici)
  if(stored.startsWith('$2')) return bcrypt.compare(String(entered), stored);
  return String(stored)===String(entered);
}

/* Kişi bazında oturum sürümü — artınca o kişinin tüm jetonları geçersiz olur */
const _tvCache=new Map();
function tokVerOf(tenant, sicil){
  const k=String(tenant||DEFAULT_TENANT), c=_tvCache.get(k);
  let map;
  if(c && Date.now()-c.t<5000) map=c.m;
  else { try{ const d=readData(k); map=(d&&d.config&&d.config.tokVer)||{}; }catch(e){ map={}; } _tvCache.set(k,{t:Date.now(),m:map}); }
  return +(map[String(sicil)]||0);
}
/* ── JWT Middleware ── */
function requireAuth(req, res, next){
  if(!securityReady){ next(); return; } // güvenlik modülü yoksa geçici olarak aç
  const auth=req.headers['authorization'];
  /* <img src> başlık gönderemediği için fotoğraf adresinde jeton
     sorgu dizesiyle taşınır. Yalnızca bu yol için geçerlidir. */
  let qToken=null;
  if((!auth||!auth.startsWith('Bearer ')) && (req.url.startsWith('/api/photo/')||req.url.startsWith('/api/opex'))){
    try{ qToken=new URL(req.url,'http://x').searchParams.get('t'); }catch(e){}
  }
  if(!qToken && (!auth||!auth.startsWith('Bearer '))){
    res.writeHead(401, corsHeaders(req.headers.origin)); res.end(JSON.stringify({error:'Yetkilendirme gerekli'})); return;
  }
  try{
    const token=qToken||auth.slice(7);
    if(isRevoked(token)){ res.writeHead(401, corsHeaders(req.headers.origin)); res.end(JSON.stringify({error:'Oturum kapatıldı — tekrar giriş yapın'})); return; }
    const payload=jwt.verify(token, JWT_SECRET);
    // Yönetici "tüm oturumları kapat" dediyse eski jetonlar geçersiz
    if((payload.tv||0)!==tokVerOf(payload.tenant||DEFAULT_TENANT, payload.sicil)){
      res.writeHead(401, corsHeaders(req.headers.origin)); res.end(JSON.stringify({error:'Oturumunuz yönetici tarafından kapatıldı — tekrar giriş yapın', revoked:true})); return;
    }
    // "Açık kalsın" oturumu kullanıldıkça kendini yeniler (90 gün hiç kullanılmazsa kapanır)
    if(payload.rem && (Date.now()-payload.iat*1000)>86400000){
      try{ const {iat,exp,...rest}=payload; res.setHeader('X-New-Token', jwt.sign({...rest, iat:Math.floor(Date.now()/1000)}, JWT_SECRET, {expiresIn:'90d'})); }catch(e){}
    }
    req.user=payload; next();
  }catch(e){
    res.writeHead(401, corsHeaders(req.headers.origin)); res.end(JSON.stringify({error:'Oturum süresi doldu — lütfen tekrar giriş yapın'}));
  }
}

/* ── Takımhane IP Kısıtlaması ── */
function checkTakimhaneIP(ip, userRole, cfg){
  if(userRole!=='takimhane') return true; // Takımhane dışı roller: serbest
  const allowed=(cfg&&cfg.takimhaneIPs)||[];
  if(allowed.length===0) return true; // IP tanımlı değilse: serbest
  return allowed.some(a=>ip.startsWith(a)||ip===a);
}

/* ── CORS + Güvenlik Başlıkları ── */
function securityHeaders(){
  return {
    // Katı CSP: uygulama yalnızca kendi sunucusuyla konuşur; hiçbir dış kaynağa istek/veri çıkmaz.
    'Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-src 'self'; frame-ancestors 'self'",
    // HTTPS zorunlu — tarayıcı bir yıl boyunca http'ye düşmeyi reddeder
    'Strict-Transport-Security':'max-age=31536000; includeSubDomains',
    'X-Content-Type-Options':'nosniff',
    'Cross-Origin-Opener-Policy':'same-origin',
    'Cross-Origin-Resource-Policy':'same-origin',
    'X-Frame-Options':'SAMEORIGIN',
    'Referrer-Policy':'no-referrer',
    'Permissions-Policy':'geolocation=(), microphone=(), camera=(self), interest-cohort=()',
    'Cross-Origin-Opener-Policy':'same-origin',
    'Cross-Origin-Resource-Policy':'same-origin'
  };
}
const ALLOWED_ORIGINS = [
  'https://takimhane.erhanmeydan.com.tr',
  'https://myd-takimhane-toolcrib.onrender.com',
  'https://erhanmeydan.com.tr'
];
function corsHeaders(origin){
  const ok = origin && ALLOWED_ORIGINS.includes(String(origin).replace(/\/$/,''));
  return {
    'Access-Control-Allow-Origin': ok ? origin : ALLOWED_ORIGINS[0],
    'Vary':'Origin',
    'Access-Control-Allow-Methods':'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers':'Content-Type,Authorization',
    'Content-Type':'application/json',
    ...securityHeaders()
  };
}

/* ── E-posta (v240): HER ŞİRKET KENDİ GÖNDERİCİ HESABINI KULLANIR ──
   • Şirketin gönderici hesabı (SMTP), alıcıları, yanıt adresi ve otomatik gönderim günü/saati
     DATA_DIR/mail/<ŞİRKET>.json içinde durur. Şifre AES-256-GCM ile şifrelenir, istemciye hiç gönderilmez.
   • MYD merkezi Gmail hesabı yalnız MAIL_TENANTS listesindeki şirketler için (kendi hesabı tanımlı değilse) kullanılır:
       MAIL_TENANTS   şirket kodları, virgülle (örn. HMS-ABC123)
       MAIL_USER      varsayılan myd.toolcrib@gmail.com
       MAIL_PASS      Gmail uygulama şifresi (16 hane)
       MAIL_FROM_NAME isteğe bağlı, varsayılan "MYD Takımhane"
       MAIL_DAILY_LIMIT isteğe bağlı, şirket başına günlük üst sınır (varsayılan 150)
   • Eski email-config.json (tüm şirketlere ortak tek ayar) artık kullanılmaz. */
const MAIL_USER=String(process.env.MAIL_USER||'myd.toolcrib@gmail.com').trim();
const MAIL_PASS=String(process.env.MAIL_PASS||'').replace(/\s+/g,'');
const MAIL_FROM_NAME=String(process.env.MAIL_FROM_NAME||'MYD Takımhane').replace(/["<>\r\n]/g,'').trim()||'MYD Takımhane';
const MAIL_TENANTS=String(process.env.MAIL_TENANTS||'').split(/[,;\s]+/).map(x=>x.trim().toUpperCase()).filter(Boolean);
const MAIL_DAILY_LIMIT=Math.max(1,parseInt(process.env.MAIL_DAILY_LIMIT)||150);
const MAIL_HOST=process.env.MAIL_HOST||'smtp.gmail.com', MAIL_PORT=parseInt(process.env.MAIL_PORT)||465;
const MAIL_DIR=path.join(DATA_DIR,'mail');
try { if(!fs.existsSync(MAIL_DIR)) fs.mkdirSync(MAIL_DIR,{recursive:true}); } catch(e){}
const SMTP_PORTS=[465,587,2525];

/* Şifreleme anahtarı: MAIL_SECRET varsa o, yoksa DATA_DIR/.mail-key (ilk açılışta üretilir, diskte kalır) */
let _mailKey=null;
function _mkey(){
  if(_mailKey) return _mailKey;
  let base=String(process.env.MAIL_SECRET||'');
  if(!base){ const f=path.join(DATA_DIR,'.mail-key');
    try{ base=fs.readFileSync(f,'utf8').trim(); }catch{}
    if(!base){ base=crypto.randomBytes(32).toString('hex'); try{ fs.writeFileSync(f,base,{mode:0o600}); }catch(e){ console.error('[E-posta] anahtar yazılamadı',e.message); } } }
  _mailKey=crypto.createHash('sha256').update('myd-mail|'+base).digest(); return _mailKey;
}
function _enc(txt){ const iv=crypto.randomBytes(12), c=crypto.createCipheriv('aes-256-gcm',_mkey(),iv); const e=Buffer.concat([c.update(String(txt),'utf8'),c.final()]); return 'g1:'+iv.toString('base64')+':'+c.getAuthTag().toString('base64')+':'+e.toString('base64'); }
function _dec(v){ try{ const [k,iv,tag,e]=String(v||'').split(':'); if(k!=='g1') return ''; const d=crypto.createDecipheriv('aes-256-gcm',_mkey(),Buffer.from(iv,'base64')); d.setAuthTag(Buffer.from(tag,'base64')); return Buffer.concat([d.update(Buffer.from(e,'base64')),d.final()]).toString('utf8'); }catch{ return ''; } }

/* Türkiye saati (UTC+3, yaz saati yok) — Render UTC çalışır */
function _trNow(){ const d=new Date(Date.now()+3*3600000); const z=n=>('0'+n).slice(-2);
  return {day:d.getUTCDay(), date:d.getUTCFullYear()+'-'+z(d.getUTCMonth()+1)+'-'+z(d.getUTCDate()), hm:z(d.getUTCHours())+':'+z(d.getUTCMinutes())}; }
function _mailF(t){ return path.join(MAIL_DIR,String(t).replace(/[^A-Za-z0-9_-]/g,'')+'.json'); }
function readMailCfg(t){ try{ return JSON.parse(fs.readFileSync(_mailF(t),'utf8'))||{}; }catch{ return {}; } }
function writeMailCfg(t,c){ try{ fs.writeFileSync(_mailF(t),JSON.stringify(c,null,2)); return true; }catch(e){ console.error('[E-posta] ayar yazılamadı',t,e.message); return false; } }
const _EMAIL_RE=/^[^@\s,;<>"]+@[^@\s,;<>"]+\.[^@\s,;<>"]+$/;
function mailList(v,max){ const out=[]; String(Array.isArray(v)?v.join(','):(v||'')).split(/[,;\s]+/).forEach(x=>{ x=x.trim().toLowerCase(); if(x&&_EMAIL_RE.test(x)&&out.indexOf(x)<0) out.push(x); }); return out.slice(0,max||20); }
function _tenantName(t){ try{ const e=readCodes()[normCode(t)]; return String((e&&e.name)||'').replace(/["<>\r\n]/g,'').trim(); }catch{ return ''; } }
function _tenantActive(t){ try{ const e=readCodes()[normCode(t)]; if(!e) return normCode(t)===DEFAULT_TENANT; if(e.active===false) return false; return licenseStatus(e).state!=='expired'; }catch{ return false; } }
function _centralAllowed(t){ if(!MAIL_PASS) return false; const k=normCode(t); let acc=''; try{ acc=normCode(accessOf(k)||''); }catch(e){}   // MAIL_TENANTS'a kayıt anahtarı da girişte kullanılan şirket kodu da yazılabilir
  return MAIL_TENANTS.indexOf(k)>=0 || (!!acc && MAIL_TENANTS.indexOf(acc)>=0); }
function _ownSmtp(c){ const m=c&&c.smtp; return (m&&m.host&&m.user&&m.pass)?m:null; }
/* Şirketin gönderim yolu: önce kendi hesabı, yoksa (izinliyse) MYD merkezi hesabı */
function mailRoute(t){ const c=readMailCfg(t), own=_ownSmtp(c);
  if(own) return {kind:'own', host:own.host, port:+own.port||465, user:own.user, pass:_dec(own.pass), name:own.fromName||_tenantName(t)||'Takımhane'};
  if(_centralAllowed(t)) return {kind:'central', host:MAIL_HOST, port:MAIL_PORT, user:MAIL_USER, pass:MAIL_PASS, name:MAIL_FROM_NAME};
  return null; }
function mailReady(t){ return !!nodemailer && !!mailRoute(t); }
function mailUsage(t){ const c=readMailCfg(t), d=_trNow().date; return (c.usage&&c.usage.date===d)?(c.usage.n||0):0; }
function _transport(r){ return nodemailer.createTransport({host:r.host,port:r.port,secure:r.port===465,requireTLS:r.port!==465,auth:{user:r.user,pass:r.pass},connectionTimeout:20000,greetingTimeout:20000,socketTimeout:60000}); }
/* Tüm gönderimler buradan geçer: şirketin kendi hesabıyla, şirketin yanıt adresiyle, günlük sınırla */
async function mailSend(tenant,to,subject,html,attachments){
  tenant=String(tenant||DEFAULT_TENANT);
  if(!nodemailer) throw new Error('Sunucuda nodemailer paketi yok.');
  const list=mailList(to); if(!list.length) throw new Error('Geçerli alıcı yok.');
  const r=mailRoute(tenant); if(!r) throw new Error('Şirketinizin gönderici e-posta hesabı tanımlı değil (Ayarlar → E-posta).');
  if(!r.pass) throw new Error('Gönderici şifresi okunamadı, Ayarlar → E-posta bölümünden şifreyi yeniden girin.');
  const d=_trNow().date, cfg=readMailCfg(tenant), used=(cfg.usage&&cfg.usage.date===d)?(cfg.usage.n||0):0;
  if(used>=MAIL_DAILY_LIMIT) throw new Error('Günlük e-posta sınırına ulaşıldı ('+MAIL_DAILY_LIMIT+'). Yarın tekrar deneyin.');
  const msg={from:{name:r.name,address:r.user}, to:list.join(', '), subject:String(subject||'MYD Takımhane').replace(/[\r\n]+/g,' ').slice(0,180), html:String(html||'')};
  const rt=mailList(cfg.replyTo,1)[0]; if(rt&&rt!==r.user) msg.replyTo=rt;
  if(Array.isArray(attachments)&&attachments.length) msg.attachments=attachments;
  const tr=_transport(r); try{ await tr.sendMail(msg); } finally{ try{ tr.close(); }catch(e){} }
  const c2=readMailCfg(tenant); c2.usage={date:d,n:((c2.usage&&c2.usage.date===d)?(c2.usage.n||0):0)+1}; writeMailCfg(tenant,c2);
  console.log('[E-posta]',tenant,r.kind,'→',list.length,'alıcı |',msg.subject);
  return list;
}
function _mailErr(e){ const m=String((e&&e.message)||e||'Gönderilemedi');
  if(/basic authentication is disabled|5\.7\.139/i.test(m)) return 'Microsoft (Hotmail/Outlook) şifreyle gönderime izin vermiyor. Gmail, Yandex veya şirket alan adınızın e-postasını kullanın.';
  if(/Invalid login|Username and Password not accepted|535|534|authentication failed/i.test(m)) return 'Giriş reddedildi: kullanıcı adı veya uygulama şifresi hatalı.';
  if(/ETIMEDOUT|ECONNREFUSED|ENOTFOUND|ESOCKET|ECONNECTION|EDNS/i.test(m)) return 'Posta sunucusuna bağlanılamadı: sunucu adı ve portu kontrol edin.';
  return m.slice(0,240); }
function mailPublic(req,t){ const c=readMailCfg(t), own=_ownSmtp(c), r=mailRoute(t);
  return {ok:true, ready:!!nodemailer&&!!r, route:r?r.kind:'none', sender:r?r.user:'', senderName:r?r.name:'',
    central:{allowed:_centralAllowed(t), user:_centralAllowed(t)?MAIL_USER:''},
    smtp:own?{host:own.host,port:+own.port||465,user:own.user,fromName:own.fromName||'',passSet:true}:{host:'',port:465,user:'',fromName:'',passSet:false},
    limit:MAIL_DAILY_LIMIT, usedToday:mailUsage(t),
    genel:c.genel||'', uretim:c.uretim||'', nc:c.nc||'', replyTo:c.replyTo||'', freq:mailFreq(c), day:c.day==null?'':String(c.day), time:c.time||'08:00', pdf:!!(RAPOR&&RAPOR.hasPdf()), lastSent:c.lastSent||'', lastError:c.lastError||'',
    subs:(c.subs||[]).map(x=>Object.assign({},x)), log:(c.log||[]).slice(-40).reverse(),
    canEdit:hasPerm(req,'email'), configured:!!c._set}; }
function _badSmtpHost(h){ h=String(h||'').trim().toLowerCase();
  if(!/^[a-z0-9.-]{3,253}$/.test(h)||!/\./.test(h)) return true;
  if(/^(localhost|0\.|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h)||/\.(local|internal)$/.test(h)) return true;
  return false; }

/* ── Otomatik Rapor Zamanlayıcı (v244): günlük / haftalık / aylık; Türkiye saati.
   Genel rapor → Genel alıcılar, Üretim raporu → Üretim alıcıları, NC raporu → NC alıcıları. PDF eki ile. ── */
function mailFreq(c){ if(['daily','weekly','monthly'].indexOf(c.freq)>=0) return c.freq; if(c.freq==='off') return ''; return (c.day!==''&&c.day!=null)?'weekly':''; }
function _dueToday(c,N){ const f=mailFreq(c); if(!f) return false; if(f==='weekly') return N.day===parseInt(c.day); if(f==='monthly') return N.date.slice(8,10)==='01'; return true; }
let _schedBusy=false;
async function runWeeklySchedule(){
  if(_schedBusy||!nodemailer||!RAPOR) return; _schedBusy=true;
  try{
    const N=_trNow(); let files=[]; try{ files=fs.readdirSync(MAIL_DIR).filter(f=>f.endsWith('.json')); }catch{}
    for(const f of files){
      const tenant=f.slice(0,-5); const c=readMailCfg(tenant), freq=mailFreq(c);
      if(!freq||!c.time||!_dueToday(c,N)||N.hm<c.time||c.lastSent===N.date||c.skipDate===N.date) continue;
      if(!_tenantActive(tenant)||!mailRoute(tenant)) continue;
      const jobs=['genel','uretim','nc'].map(t=>({t,to:mailList(c[t])})).filter(j=>j.to.length);
      if(!jobs.length) continue;
      const c1=readMailCfg(tenant); c1.lastSent=N.date; writeMailCfg(tenant,c1);   // önce işaretle: hata olsa da aynı gün tekrar denemez
      const P=RAPOR.periodFor(freq,Date.now()); const errs=[];
      for(const j of jobs){
        try{ await sendPerfReport(tenant,j.to,{type:j.t,from:P[0],to:P[1],freq}); console.log('[Otomatik rapor]',tenant,freq,j.t,'→',j.to.length,'alıcı'); }
        catch(e){ errs.push(j.t+': '+_mailErr(e)); console.error('[Otomatik rapor]',tenant,j.t,e.message); }
      }
      const c2=readMailCfg(tenant); if(errs.length) c2.lastError=N.date+' '+N.hm+' · '+errs.join(' | '); else delete c2.lastError; writeMailCfg(tenant,c2);
      jobs.forEach(j=>_mailLog(tenant,{ad:'Genel otomatik · '+j.t,rep:'perf',n:j.to.length,ok:!errs.some(x=>x.indexOf(j.t+':')===0),auto:1}));
    }
    /* Rol bazlı abonelikler (v245): her satır kendi alıcısına, kendi bölümüne, kendi zamanında */
    for(const f of files){
      const tenant=f.slice(0,-5), c=readMailCfg(tenant), subs=(c.subs||[]).filter(x=>x&&x.on!==false);
      if(!subs.length||!_tenantActive(tenant)||!mailRoute(tenant)) continue;
      for(const s0 of subs){
        if(!s0.time||!mailList(s0.to).length||!_dueToday(s0,N)||N.hm<s0.time||s0.lastSent===N.date||s0.skipDate===N.date) continue;
        _subMark(tenant,s0.id,{lastSent:N.date});
        try{ await runSub(tenant,s0,true); _subMark(tenant,s0.id,{lastError:null}); }
        catch(e){ _subMark(tenant,s0.id,{lastError:N.date+' '+N.hm+' · '+_mailErr(e)}); console.error('[Abonelik]',tenant,s0.ad,e.message); }
      }
    }
  }catch(e){ console.error('[Otomatik rapor]',e.message); }
  finally{ _schedBusy=false; }
}
setInterval(runWeeklySchedule, 60000);

/* ── Haftalık performans özeti (son 7 gün, A4'e sığar) ── */
function _weeklyHTML(D){
  const t1=Date.now(), t0=t1-7*86400000, reqs=(D&&D.reqs)||[], cfg=(D&&D.config)||{};
  const depOf=m=>{ for(const d of (cfg.departments||[])) if((d.machines||[]).indexOf(m)>=0) return d.name; return 'Atanmamış'; };
  const okRole={}; (cfg.personnel||[]).forEach(p=>{ const r=String(p.rol||'').toLowerCase(); if(/tak|y[oö]net/.test(r)) okRole[((p.ad||'')+' '+(p.soyad||'')).trim().toLowerCase()]=1; });
  let tes=0, onT=0, base=0, tools=0; const dep={}, per={};
  reqs.forEach(r=>{
    const H=r.history||[]; const del=H.find(x=>x.stage===4);
    if(r.stage===4&&del&&del.ts>=t0&&del.ts<=t1){ tes++; tools+=(r.hazirAdet||(r.tools||[]).length||0); const dp=depOf(r.tezgah); dep[dp]=dep[dp]||{t:0,o:0,b:0}; dep[dp].t++;
      if(r.gerekliZaman){ const g=new Date(r.gerekliZaman).getTime(); if(isFinite(g)){ base++; dep[dp].b++; if(del.ts<=g){ onT++; dep[dp].o++; } } } }
    H.forEach(x=>{ if(x.stage>=1&&x.by&&x.ts>=t0&&x.ts<=t1&&okRole[String(x.by).toLowerCase()]){ const P=per[x.by]=per[x.by]||[0,0,0,0]; P[x.stage-1]++; } });
  });
  const open=reqs.filter(r=>r.stage<4&&!r.iptal).length;
  const pc=(n,d)=>d?Math.round(n/d*100)+'%':'—', e=t=>String(t==null?'':t).replace(/&/g,'&amp;').replace(/</g,'&lt;');
  const dmy=ms=>{ const d=new Date(ms); return ('0'+d.getDate()).slice(-2)+'.'+('0'+(d.getMonth()+1)).slice(-2)+'.'+d.getFullYear(); };
  const th='padding:6px 8px;border-bottom:1.5px solid #cbd5e1;text-align:right;font-size:11px;color:#475569', td='padding:5px 8px;border-bottom:1px solid #e5e7eb;text-align:right;font-family:Consolas,monospace;font-size:11.5px';
  const tb=(hd,rows)=>'<table style="border-collapse:collapse;width:100%;margin-bottom:14px"><tr>'+hd.map((x,i)=>'<th style="'+th+(i?'':';text-align:left')+'">'+x+'</th>').join('')+'</tr>'+(rows.length?rows.map(r=>'<tr>'+r.map((c,i)=>'<td style="'+td+(i?'':';text-align:left;font-family:inherit')+'">'+c+'</td>').join('')+'</tr>').join(''):'<tr><td style="'+td+';text-align:left" colspan="'+hd.length+'">Kayıt yok</td></tr>')+'</table>';
  const k=(l,v)=>'<td style="border:1px solid #e5e7eb;padding:9px;text-align:center;width:25%"><div style="font-size:10.5px;color:#64748b">'+l+'</div><div style="font:700 19px Consolas,monospace">'+v+'</div></td>';
  return '<div style="font-family:Segoe UI,Arial,sans-serif;color:#0f172a;max-width:720px">'
   +'<h2 style="margin:0 0 2px;font-size:18px">Haftalık Performans Raporu</h2><div style="color:#64748b;font-size:12px;margin-bottom:12px">'+dmy(t0)+' – '+dmy(t1)+'</div>'
   +'<table style="border-collapse:collapse;width:100%;margin-bottom:14px"><tr>'+k('Teslim edilen iş',tes)+k('Hazırlanan takım',tools)+k('Zamanında teslim',pc(onT,base))+k('Açık iş (şu an)',open)+'</tr></table>'
   +'<h3 style="font-size:13px;margin:0 0 5px">Bölümlere göre</h3>'+tb(['Bölüm','Teslim (iş)','Zamanında %'],Object.keys(dep).sort((a,b)=>dep[b].t-dep[a].t).map(x=>[e(x),dep[x].t,pc(dep[x].o,dep[x].b)]))
   +'<h3 style="font-size:13px;margin:0 0 5px">Takımhane personeli · aşama geçişleri</h3>'+tb(['Personel','ERP çıkışı','Takım bağlama','Boy alma','Teslim','Toplam'],Object.keys(per).map(n=>[n,per[n]]).sort((a,b)=>b[1].reduce((x,y)=>x+y,0)-a[1].reduce((x,y)=>x+y,0)).map(x=>[e(x[0]),x[1][0],x[1][1],x[1][2],x[1][3],'<b>'+x[1].reduce((p,q)=>p+q,0)+'</b>']))
   +'<div style="color:#94a3b8;font-size:10px">MYD Takımhane · otomatik haftalık rapor</div></div>';
}

/* ── OEE düzenli rapor ── */
function _oeeAgg(list){
  const A={kk:[0,0],k:[0,0],p:[0,0],oee:[0,0],du:0,l:{}};
  list.forEach(r=>{ const w=r[8]>0?r[8]:(r[6]>0?r[6]:0);
    if(r[6]>0){ A.kk[0]+=(r[8]||0)*100; A.kk[1]+=r[6]; }
    if(r[1]!=null&&w){ A.k[0]+=r[1]*w; A.k[1]+=w; }
    if(r[2]!=null&&w*(r[1]||0)>0){ const wp=w*r[1]/100; A.p[0]+=r[2]*wp; A.p[1]+=wp; }
    if((r[3]!=null||r[1]!=null)&&w){ A.oee[0]+=(r[3]||0)*w; A.oee[1]+=w; }
    A.du+=r[4]||0; const L=r[10]||[]; for(let i=0;i<L.length;i+=2) A.l[L[i]]=(A.l[L[i]]||0)+L[i+1]; });
  ['kk','k','p','oee'].forEach(k=>{ A[k]=A[k][1]?A[k][0]/A[k][1]:null; }); return A;
}
const _oeeSent=new Map();
setInterval(async()=>{
  try{
    if(!nodemailer) return;
    const N=_trNow(), hm=N.hm, dow=N.day, today=N.date, dom=parseInt(today.slice(8,10));
    const add=(iso,n)=>{ const d=new Date(iso+'T12:00:00Z'); d.setUTCDate(d.getUTCDate()+n); return d.toISOString().slice(0,10); };
    const late=(a,b)=>{ const m=x=>parseInt(x.slice(0,2))*60+parseInt(x.slice(3,5)); const d=m(a)-m(b); return d>=0&&d<15; };   // kaçan dakika olursa 15 dk içinde yakalar
    for(const f of fs.readdirSync(TENANT_DIR)){
      if(!f.endsWith('.json')) continue; const tenant=f.slice(0,-5);
      let list=[]; try{ list=((readData(tenant).config||{}).oeeReports)||[]; }catch(e){ continue; }
      if(!list.length||!_tenantActive(tenant)||!mailRoute(tenant)) continue;
      for(const s of list){
        if(!s||!s.to||!/^\d\d:\d\d$/.test(String(s.tm||''))||!late(hm,s.tm)) continue;
        if(s.fq==='w'&&+s.dy!==dow) continue;
        if(s.fq==='m'&&dom!==1) continue;
        const key=tenant+'|'+s.id+'|'+today; if(_oeeSent.has(key)) continue; _oeeSent.set(key,1);
        const y=add(today,-1); let r0=y, r1=y;
        if(s.fq==='w') r0=add(today,-7);
        if(s.fq==='m'){ const d=new Date(today+'T12:00:00Z'); d.setUTCDate(0); r1=d.toISOString().slice(0,10); r0=r1.slice(0,8)+'01'; }
        try{ const to=mailList(s.to); if(!to.length) continue;
          const r=await sendOeeReport(tenant,to,{from:r0,to:r1,grp:s.grp||'',mk:s.mk||'',freq:{d:'daily',w:'weekly',m:'monthly'}[s.fq]||'daily',skipEmpty:true});
          if(r) { console.log('[OEE rapor] gönderildi',tenant,s.id); _mailLog(tenant,{ad:'OEE · '+(s.title||'Tüm bölümler'),rep:'oee',n:to.length,ok:true,auto:1}); } }
        catch(e){ console.error('[OEE rapor]',tenant,e.message); _mailLog(tenant,{ad:'OEE · '+(s.title||'Tüm bölümler'),rep:'oee',n:0,ok:false,err:_mailErr(e),auto:1}); }
      }
    }
    if(_oeeSent.size>500) _oeeSent.clear();
  }catch(e){ console.error('[OEE rapor] zamanlayıcı',e.message); }
}, 60000);

/* ── OEE: rapor birleştirme (elle yükleme ve e-posta ortak) ── */
function oee2Merge(tenant,d){
  const dir=path.join(DATA_DIR,'oee2',tenant); try{ if(!fs.existsSync(dir)) fs.mkdirSync(dir,{recursive:true}); }catch(e){}
  const metaF=path.join(dir,'meta.json');
  const rj=f=>{ try{ return JSON.parse(fs.readFileSync(f,'utf8'))||{}; }catch(e){ return {}; } };
  const wj=(f,o)=>{ const t=f+'.tmp'; fs.writeFileSync(t,JSON.stringify(o)); fs.renameSync(t,f); };
  const meta=rj(metaF); meta.n=meta.n||[]; meta.rc=meta.rc||[]; meta.gn=meta.gn||[]; meta.days=meta.days||{};
  const gmap=(d.gn||[]).map(g=>{ let i=meta.gn.indexOf(g); if(i<0){ meta.gn.push(g); i=meta.gn.length-1; } return i; });
  const map=d.n.map((nm,i)=>{ let j=meta.n.indexOf(nm); if(j<0){ meta.n.push(nm); meta.rc.push(gmap[(d.rc||[])[i]]||0); j=meta.n.length-1; } return j; });
  const byM={};
  Object.keys(d.days).forEach(day=>{
    if(!/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
    const M=(d.days[day]||{}).m||{};
    Object.keys(M).forEach(mk=>{ (M[mk].s||[]).forEach(rec=>{ if(rec&&Array.isArray(rec[10])){ const L=rec[10]; for(let i=0;i<L.length;i+=2) L[i]=map[L[i]]; } }); });
    (byM[day.slice(0,7)]=byM[day.slice(0,7)]||{})[day]={m:M}; meta.days[day]=1;
  });
  Object.keys(byM).forEach(m=>{ const f=path.join(dir,m+'.json'); const o=rj(f); Object.assign(o,byM[m]); wj(f,o); });
  const lim=new Date(); lim.setMonth(lim.getMonth()-13); const limM=lim.toISOString().slice(0,7);
  try{ fs.readdirSync(dir).forEach(fn=>{ const m=fn.match(/^(\d{4}-\d{2})\.json$/); if(m&&m[1]<limM) fs.unlinkSync(path.join(dir,fn)); }); }catch(e){}
  Object.keys(meta.days).forEach(k=>{ if(k.slice(0,7)<limM) delete meta.days[k]; });
  wj(metaF,meta);
  return Object.keys(byM).reduce((n,m)=>n+Object.keys(byM[m]).length,0);
}

/* ── OEE: Excel'i sunucuda okuma (istemcideki o4Parse ile aynı kurallar) ── */
let XLSXs=null;
function _xlsx(){ if(XLSXs) return XLSXs; try{ XLSXs=require('./xlsx.full.min.js'); }catch(e){ try{ XLSXs=require('xlsx'); }catch(e2){ XLSXs=null; } } return XLSXs; }
function _oN(s){ return String(s==null?'':s).toLocaleLowerCase('tr').replace(/ı/g,'i').replace(/ş/g,'s').replace(/ç/g,'c').replace(/ğ/g,'g').replace(/ö/g,'o').replace(/ü/g,'u').replace(/\s*\(\d+\)\s*$/,'').trim(); }
function _oC(s){ return String(s==null?'':s).replace(/\s*\(\d+\)\s*$/,'').trim(); }
function _oIso(v){
  if(typeof v==='number'&&v>20000){ const d=new Date(Date.UTC(1899,11,30)+Math.round(v)*86400000); return d.toISOString().slice(0,10); }
  const m=String(v||'').match(/(\d{1,2})[.\/](\d{1,2})[.\/](\d{4})/); return m?m[3]+'-'+('0'+m[2]).slice(-2)+'-'+('0'+m[1]).slice(-2):'';
}
function oee2ParseBuf(buf){
  const X=_xlsx(); if(!X) throw new Error('Excel okuyucu yok (xlsx.full.min.js sunucuda bulunamadı)');
  const wb=X.read(buf,{type:'buffer'});
  const rows=X.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{header:1,defval:''}); let hi=-1;
  for(let i=0;i<Math.min(rows.length,15);i++){ const r=rows[i]||[]; if(_oN(r[0])==='tarih'&&_oN(r[1])==='vardiya'){ hi=i; break; } }
  if(hi<0) throw new Error('Rapor biçimi tanınmadı (Tarih / Vardiya başlıkları yok)');
  const H=rows[hi], G=rows[hi-1]||[];
  const cs=p=>{ for(let j=0;j<H.length;j++) if(_oN(H[j]).indexOf(p)===0) return j; return -1; };
  const C={g:cs('makine grubu'),m:-1,kk:cs('kapasite'),k:cs('kullanilabilir'),p:cs('performans'),o:cs('oee'),is:cs('issiz'),du:cs('toplam durus'),ts:cs('toplam sure'),me:cs('mesai'),ca:cs('calisilabilir'),te:cs('toplam teorik')};
  for(let j=0;j<H.length;j++) if(_oN(H[j])==='makine'){ C.m=j; break; }
  let tot=-1; for(let j=0;j<H.length;j++) if(_oN(H[j])==='toplam'){ tot=j; break; }
  if(C.m<0||C.o<0||tot<0||C.ts<0) throw new Error('Gerekli sütunlar eksik');
  const n=[],rc=[],gn=[],cols=[]; let g='';
  for(let j=0;j<H.length;j++){ if(String(G[j]).trim()) g=_oC(G[j]);
    if(j>tot&&j<C.ts&&String(H[j]).trim()){ if(gn.indexOf(g)<0) gn.push(g); n.push(_oC(H[j])); rc.push(gn.indexOf(g)); cols.push(j); } }
  const nm=v=>v===''||v==null?null:Math.round(+v*10)/10, days={}; let cnt=0;
  rows.slice(hi+1).forEach(r=>{
    const gr=String(r[C.g]||''), mk=String(r[C.m]||'').trim(), v=+r[1], d=_oIso(r[0]);
    if(!d||!mk||/toplam/i.test(gr)||/toplam/i.test(mk)||!(v>=1&&v<=3)) return;
    const L=[]; for(let x=0;x<cols.length;x++){ const dk=+r[cols[x]]||0; if(dk>0.05) L.push(x,Math.round(dk*10)/10); }
    const D=days[d]||(days[d]={m:{}}), M=D.m[mk]||(D.m[mk]={g:gr.trim(),s:[null,null,null]});
    M.s[v-1]=[nm(r[C.kk]),nm(r[C.k]),nm(r[C.p]),nm(r[C.o]),nm(r[C.du]),nm(r[C.is]),nm(r[C.ts]),nm(r[C.me]),nm(r[C.ca]),nm(r[C.te]),L]; cnt++;
  });
  if(!cnt) throw new Error('Raporda tezgah satırı yok');
  return {days,n,rc,gn,cnt};
}

/* ── OEE: e-postadan otomatik yükleme (IMAP) ──
   Ayar şirket başına DATA_DIR/oee2/<şirket>/imap.json — şifre yalnız sunucuda durur, istemciye gönderilmez.
   Her 15 dakikada (İstanbul saatiyle ayarlanan aralıkta) okunmamış rapor e-postalarına bakar,
   Excel ekini okuyup kaydeder ve e-postayı okundu işaretler. */
/* ── Performans raporu (e-posta gövdesi + PDF): rapor.js ── */
let RAPOR=null; try{ RAPOR=require('./rapor.js'); console.log('[OK] rapor.js yüklü'+(RAPOR.hasPdf()?' (PDF açık)':' (PDF için pdfkit/dejavu-fonts-ttf yok)')); }catch(e){ console.log('[!] rapor.js yüklenemedi:',e.message); }
/* v247: e-posta ve PDF'te 5 KB'lık hafif logo (eskisi 106 KB'tı; her mailde hem gövdede hem PDF'te gidiyordu) */
let _logoBuf=null; function _repLogo(){ if(_logoBuf===null){ for(const n of ['myd-logo-mail.png','myd-logo.png']){ try{ _logoBuf=fs.readFileSync(path.join(DIR,n)); break; }catch(e){ _logoBuf=false; } } } return _logoBuf||null; }
/* Raporu hazırla ve gönder: Outlook uyumlu gövde + logo + PDF eki. opt:{type,from,to,dept,freq} */
async function sendPerfReport(tenant,recips,opt){
  if(!RAPOR) throw new Error('Rapor modülü sunucuda yok (rapor.js)');
  const D=readData(tenant), R=RAPOR.computeFull(D,opt), company=_tenantName(tenant), logo=_repLogo(), pdfName=RAPOR.fileName(R);
  const atts=[]; let pdfBuf=null;
  if(RAPOR.hasPdf()){ try{ pdfBuf=await RAPOR.pdf(R,{company,logo,freq:opt.freq}); }catch(e){ console.error('[Rapor PDF]',tenant,e.message); } }
  if(logo) atts.push({filename:'myd-logo.png',content:logo,cid:'myd-logo',contentDisposition:'inline'});
  if(pdfBuf) atts.push({filename:pdfName,content:pdfBuf,contentType:'application/pdf'});
  const html=RAPOR.emailHTML(R,{company,logoCid:logo?'myd-logo':'',pdfName:pdfBuf?pdfName:'',freq:opt.freq});
  return mailSend(tenant,recips,RAPOR.subject(R,{freq:opt.freq}),html,atts);
}
/* OEE raporu (v245): sunucuda ay dosyalarından hesaplanır, ekrandaki gibi kartlar + günlük grafik + vardiya + bölüm/tezgah + duruşlar, PDF eki ile. opt:{from,to:'YYYY-MM-DD',grp,mk,freq,skipEmpty} */
function _oeeCompute(tenant,opt){
  const O=RAPOR.loadOEE(DATA_DIR,tenant,RAPOR.oeePrevFrom(opt.from,opt.to),opt.to);   // önceki eşit dönem de okunur (kıyas için)
  return RAPOR.computeOEE(O,(readData(tenant)||{}).config||{},{from:opt.from,to:opt.to,grp:opt.grp||'',mk:opt.mk||''});
}
async function sendOeeReport(tenant,recips,opt){
  if(!RAPOR) throw new Error('Rapor modülü sunucuda yok (rapor.js)');
  const R=_oeeCompute(tenant,opt);
  if(!R.n){ if(opt.skipEmpty) return null; throw new Error('Seçilen dönem için OEE verisi yok.'); }
  const company=_tenantName(tenant), logo=_repLogo(), pdfName=RAPOR.oeeFileName(R), atts=[]; let pdfBuf=null;
  if(RAPOR.hasPdf()){ try{ pdfBuf=await RAPOR.oeePdf(R,{company,logo,freq:opt.freq}); }catch(e){ console.error('[OEE PDF]',tenant,e.message); } }
  if(logo) atts.push({filename:'myd-logo.png',content:logo,cid:'myd-logo',contentDisposition:'inline'});
  if(pdfBuf) atts.push({filename:pdfName,content:pdfBuf,contentType:'application/pdf'});
  const html=RAPOR.oeeEmailHTML(R,{company,logoCid:logo?'myd-logo':'',pdfName:pdfBuf?pdfName:'',freq:opt.freq});
  return mailSend(tenant,recips,RAPOR.oeeSubject(R,{freq:opt.freq}),html,atts);
}
/* Gönderim geçmişi (son 60) */
function _mailLog(tenant,e){ try{ const c=readMailCfg(tenant), N=_trNow(); c.log=(c.log||[]).concat([Object.assign({t:N.date+' '+N.hm},e)]).slice(-60); writeMailCfg(tenant,c); }catch(x){} }
function _subMark(tenant,id,patch){ const c=readMailCfg(tenant); (c.subs||[]).forEach(x=>{ if(x.id===id) Object.keys(patch).forEach(k=>{ if(patch[k]==null) delete x[k]; else x[k]=patch[k]; }); }); writeMailCfg(tenant,c); }
/* v246: birden çok rapor → TEK e-posta (Rapor Paketi): özet + her rapor kendi bölümünde + her birinin PDF'i ek.
   Yeni bir rapor türü eklemek için _partFor'a bir dal eklemek yeterli. */
async function _partFor(tenant,key,opt){
  const company=_tenantName(tenant), logo=_repLogo();
  if(key==='oee'){
    const R=_oeeCompute(tenant,opt); let pdf=null, nm='';
    if(R.n&&RAPOR.hasPdf()){ try{ pdf=await RAPOR.oeePdf(R,{company,logo,freq:opt.freq}); nm=RAPOR.oeeFileName(R); }catch(e){ console.error('[OEE PDF]',e.message); } }
    return {part:RAPOR.oeePart(R,{company,logoCid:'myd-logo',pdfName:nm,freq:opt.freq}),pdf,nm,empty:!R.n};
  }
  const R=RAPOR.computeFull(readData(tenant),opt); let pdf=null, nm='';
  if(RAPOR.hasPdf()){ try{ pdf=await RAPOR.pdf(R,{company,logo,freq:opt.freq}); nm=RAPOR.fileName(R); }catch(e){ console.error('[Rapor PDF]',e.message); } }
  return {part:RAPOR.perfPart(R,{company,logoCid:'myd-logo',pdfName:nm,freq:opt.freq}),pdf,nm,empty:false};
}
async function sendBundle(tenant,to,keys,base,who){
  const X=[]; for(const k of keys){ X.push(await _partFor(tenant,k,k==='oee'?base.oee:base.perf)); }
  const live=X.filter(x=>!x.empty); if(!live.length){ if(base.skipEmpty) return null; throw new Error('Seçilen dönem için veri yok.'); }
  const logo=_repLogo(), atts=[]; if(logo) atts.push({filename:'myd-logo.png',content:logo,cid:'myd-logo',contentDisposition:'inline'});
  X.forEach(x=>{ if(x.pdf) atts.push({filename:x.nm,content:x.pdf,contentType:'application/pdf'}); });
  const parts=X.map(x=>x.part), o={company:_tenantName(tenant),logoCid:logo?'myd-logo':'',freq:base.freq,who};
  return mailSend(tenant,to,RAPOR.bundleSubject(parts,o),RAPOR.bundleHTML(parts,o),atts);
}
/* Bir aboneliği çalıştır: auto → dönemi sıklığa göre; elle → aynı dönem. Performans + OEE seçiliyse tek e-postada paket gider. */
async function runSub(tenant,s,auto){
  const to=mailList(s.to); if(!to.length) throw new Error('Alıcı yok');
  const P=RAPOR.periodFor(s.freq||'weekly',Date.now()), lab=s.ad||'Abonelik';
  const perf={type:s.type||'genel',from:P[0],to:P[1],dept:s.dept||'',freq:s.freq};
  const oee={from:RAPOR.msToIso(P[0]),to:RAPOR.msToIso(P[1]),grp:s.dept||'',freq:s.freq,skipEmpty:auto};
  let sent=0;
  try{
    if(s.rep==='both'){ const r=await sendBundle(tenant,to,['perf','oee'],{perf,oee,freq:s.freq,skipEmpty:auto},lab); if(r) sent=2; }
    else if(s.rep==='oee'){ const r=await sendOeeReport(tenant,to,oee); if(r) sent=1; }
    else { await sendPerfReport(tenant,to,perf); sent=1; }
  }catch(e){ _mailLog(tenant,{ad:lab,rep:s.rep||'perf',n:to.length,ok:false,err:_mailErr(e),auto:auto?1:0}); throw e; }
  _mailLog(tenant,{ad:lab,rep:s.rep||'perf',n:to.length,ok:true,auto:auto?1:0});
  return {to,sent};
}
function _cleanSubs(list,old){
  if(!Array.isArray(list)) throw new Error('Liste geçersiz');
  if(list.length>40) throw new Error('En fazla 40 abonelik tanımlanabilir.');
  const prev={}; (old||[]).forEach(x=>{ if(x&&x.id) prev[x.id]=x; }); const N=_trNow();
  return list.map((x,i)=>{
    x=x||{}; const id=String(x.id||'').replace(/[^\w-]/g,'').slice(0,24)||('s'+Date.now().toString(36)+i);
    const freq=['daily','weekly','monthly'].indexOf(x.freq)>=0?x.freq:'weekly', time=String(x.time||'08:00').trim();
    if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error((x.ad||('Satır '+(i+1)))+': saat geçersiz.');
    const day=freq==='weekly'?String(/^[0-6]$/.test(String(x.day))?x.day:'1'):'';
    const n={id, ad:String(x.ad||'').replace(/[<>\r\n]/g,'').trim().slice(0,60)||'Abonelik', to:mailList(x.to).join(', '),
      rep:['perf','oee','both'].indexOf(x.rep)>=0?x.rep:'perf', type:['genel','uretim','nc'].indexOf(x.type)>=0?x.type:'genel',
      dept:String(x.dept||'').slice(0,80), freq, day, time, on:x.on!==false};
    const p=prev[id]; if(p){ ['lastSent','skipDate','lastError'].forEach(k=>{ if(p[k]) n[k]=p[k]; }); }
    const changed=!p||p.freq!==n.freq||String(p.day||'')!==n.day||p.time!==n.time||(p.on===false&&n.on);
    if(changed){ if(_dueToday(n,N)&&N.hm>=n.time) n.skipDate=N.date; else if(n.skipDate===N.date) delete n.skipDate; }
    return n;
  });
}
let ImapFlow=null, simpleParser=null;
try{ ImapFlow=require('imapflow').ImapFlow; simpleParser=require('mailparser').simpleParser; console.log('[OK] imapflow yüklü'); }
catch(e){ console.log('[!] imapflow/mailparser yok → otomatik OEE yüklemesi kapalı'); }
function _imapF(t){ return path.join(DATA_DIR,'oee2',t,'imap.json'); }
function readImap(t){ let o={}; try{ o=JSON.parse(fs.readFileSync(_imapF(t),'utf8'))||{}; }catch(e){ return {}; }
  /* v250: eski düz metin şifreyi bir kez şifreleyip geri yaz (KVKK m.12 veri güvenliği) */
  if(o.pass&&!/^g1:/.test(String(o.pass))){ try{ o.pass=_enc(String(o.pass)); writeImap(t,o); }catch(e){} } return o; }
function writeImap(t,o){ try{ const d=path.dirname(_imapF(t)); if(!fs.existsSync(d)) fs.mkdirSync(d,{recursive:true}); const f=_imapF(t), tmp=f+'.tmp'; fs.writeFileSync(tmp,JSON.stringify(o,null,2)); fs.renameSync(tmp,f); }catch(e){ console.error('[OEE imap] yazılamadı',e.message); } }
const _imapBusy=new Set();
/* v248: okuma hesabı. Kutular boşsa e-posta GÖNDERİMİNDE kullanılan hesap (myd.toolcrib@gmail.com) kullanılır;
   sunucu adresi e-postadan tahmin edilir. Eksik olan alan tek tek söylenir. */
function _imapGuess(u){ u=String(u||'').toLowerCase(); if(/@(gmail|googlemail)\.com$/.test(u)) return 'imap.gmail.com'; if(/@(outlook|hotmail|live)\./.test(u)) return 'outlook.office365.com'; if(/@yandex\./.test(u)) return 'imap.yandex.com'; return ''; }
function _imapAuth(tenant,c){
  let user=String(c.user||'').trim(), pass=(/^g1:/.test(String(c.pass||''))?_dec(c.pass):String(c.pass||'')).replace(/\s+/g,''), host=String(c.host||'').trim(); const port=+c.port||993;
  let r=null; try{ r=mailRoute(tenant); }catch(e){}
  const shareable=r&&r.user&&r.pass&&/gmail|googlemail|outlook|office365|yandex/i.test(r.host+' '+r.user);
  if(!user&&shareable) user=r.user;
  if(!pass&&shareable&&user.toLowerCase()===String(r.user).toLowerCase()) pass=String(r.pass).replace(/\s+/g,'');
  if(!host) host=_imapGuess(user);
  const miss=[]; if(!user) miss.push('e-posta adresi'); if(!pass) miss.push('uygulama şifresi'); if(!host) miss.push('IMAP sunucusu');
  if(miss.length) return {ok:false,msg:'Eksik: '+miss.join(', ')+(shareable?'':' — Ayarlar → E-posta\'da gönderici hesabı tanımlıysa kutular boş bırakılabilir')};
  return {ok:true,user,pass,host,port,shared:!c.pass&&!!pass};
}
async function oee2MailCheck(tenant, manual){
  if(!ImapFlow) return {ok:false,msg:'Sunucuda imapflow paketi yok'};
  const c=readImap(tenant), A=_imapAuth(tenant,c);
  if(!A.ok){ const res={ok:false,ts:Date.now(),files:0,days:0,msg:A.msg}; const c2=readImap(tenant); c2.last=res; writeImap(tenant,c2); return res; }
  if(_imapBusy.has(tenant)) return {ok:false,msg:'Kontrol zaten sürüyor'};
  _imapBusy.add(tenant);
  const cl=new ImapFlow({host:A.host,port:A.port,secure:A.port!==143,auth:{user:A.user,pass:A.pass},logger:false,socketTimeout:60000});
  let found=0, daysN=0, err='';
  try{
    await cl.connect();
    const lock=await cl.getMailboxLock(c.box||'INBOX');
    try{
      const since=new Date(Date.now()-3*86400000);
      const q={seen:false,since}; if(c.from) q.from=c.from; if(c.subj) q.subject=c.subj;
      const uids=(await cl.search(q,{uid:true}))||[];
      const done=c.doneIds||[];
      for(const uid of uids.slice(-10)){
        const msg=await cl.fetchOne(String(uid),{source:true,envelope:true,size:true},{uid:true});
        if(!msg) continue;
        if(msg.size>20*1024*1024){ err='E-posta 20 MB üstü, atlandı'; continue; }
        const mid=(msg.envelope&&msg.envelope.messageId)||('uid'+uid);
        if(done.indexOf(mid)>=0){ await cl.messageFlagsAdd(String(uid),['\\Seen'],{uid:true}); continue; }
        const p=await simpleParser(msg.source);
        const atts=(p.attachments||[]).filter(a=>/\.xlsx?$/i.test(a.filename||'')||/spreadsheet|excel/i.test(a.contentType||''));
        for(const a of atts){
          try{ const r=oee2ParseBuf(a.content); daysN+=oee2Merge(tenant,{days:r.days,n:r.n,rc:r.rc,gn:r.gn}); found++; }
          catch(e){ err=(a.filename||'ek')+': '+e.message; }
        }
        done.push(mid); while(done.length>60) done.shift();
        await cl.messageFlagsAdd(String(uid),['\\Seen'],{uid:true});
      }
      c.doneIds=done;
    } finally { lock.release(); }
    await cl.logout();
  }catch(e){ err=e.responseText||e.message||'Bağlanılamadı'; try{ cl.close(); }catch(x){} }
  finally{ _imapBusy.delete(tenant); }
  const res={ok:!err||found>0, ts:Date.now(), files:found, days:daysN, msg:err||(found?found+' rapor yüklendi ('+daysN+' gün)':'Yeni rapor e-postası yok')};
  const c2=readImap(tenant); c2.doneIds=c.doneIds||c2.doneIds; c2.last=res; if(found) c2.lastOk=res; writeImap(tenant,c2);
  if(found||err) console.log('[OEE imap]',tenant,res.msg,manual?'(elle)':'');
  return res;
}
setInterval(async()=>{
  try{
    const h=+new Date().toLocaleString('en-GB',{timeZone:'Europe/Istanbul',hour:'2-digit',hour12:false});
    const base=path.join(DATA_DIR,'oee2'); if(!fs.existsSync(base)) return;
    for(const t of fs.readdirSync(base)){
      const c=readImap(t); if(!c.on) continue;
      const a=+(c.hA==null?10:c.hA), b=+(c.hB==null?18:c.hB); if(h<a||h>b) continue;
      await oee2MailCheck(t,false);
    }
  }catch(e){ console.error('[OEE imap] zamanlayıcı',e.message); }
}, 15*60*1000);

/* ── MIME Tipleri ── */
const MIME={
  '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8',
  '.css':'text/css', '.json':'application/json', '.png':'image/png',
  '.jpg':'image/jpeg', '.ico':'image/x-icon', '.svg':'image/svg+xml',
  '.webmanifest':'application/manifest+json', '.txt':'text/plain; charset=utf-8', '.xml':'application/xml; charset=utf-8'
};

/* ── HTTP Sunucu ── */
const server=http.createServer(async(req,res)=>{
  /* Gövde metin olarak, parça sınırında bölünen çok baytlı karakterler
     birleştirilerek okunur (aksi hâlde "ı" → "��" bozuluyordu). */
  try{ req.setEncoding('utf8'); }catch(e){}
  const ip=(req.headers['x-forwarded-for']||req.socket.remoteAddress||'').split(',')[0].trim();
  const h=corsHeaders(req.headers.origin);

  if(req.method==='OPTIONS'){ res.writeHead(204,h); res.end(); return; }

  // API hız sınırı — yalnızca /api/ uçlarına, statik dosyalar etkilenmez
  if(req.url.startsWith('/api/') && apiThrottled(ip)){
    res.writeHead(429,{...h,'Retry-After':'60'});
    res.end(JSON.stringify({error:'Çok fazla istek. Bir dakika bekleyin.'}));
    return;
  }

  /* ── SAĞLIK KONTROLÜ (yoklama — yan etkisiz) ── */
  if(req.url==='/api/health'){ res.writeHead(200,Object.assign({'Content-Type':'application/json'},h)); res.end(JSON.stringify({ok:true,server:'myd-takimhane',version:APP_VER})); return; }

  /* ── ŞİRKET KODU DOĞRULAMA ── */
  if(req.url==='/api/tenant/check'&&req.method==='POST'){
    let body=''; req.on('data',c=>{ body+=c; if(body.length>2000) req.destroy(); });
    req.on('end',()=>{ try{ const rlc=checkRateLimit('code:'+ip); if(rlc.locked){ res.writeHead(429,h); res.end(JSON.stringify({ok:false,error:'Çok fazla hatalı kod denemesi. '+rlc.dakika+' dakika sonra tekrar deneyin.'})); return; } const {code}=JSON.parse(body); const cv=codeValid(code); if(!cv.ok) recordFail('code:'+ip); else clearAttempts('code:'+ip); res.writeHead(cv.ok?200:404,h); res.end(JSON.stringify(cv)); }catch(e){ res.writeHead(400,h); res.end(JSON.stringify({ok:false,error:e.message})); } });
    return;
  }

  /* ── YENİ ŞİRKET OLUŞTUR (self-servis, 14 gün deneme) ── */
  if(req.url==='/api/tenant/create'&&req.method==='POST'){
    let body=''; req.on('data',c=>{ body+=c; if(body.length>10000) req.destroy(); });
    req.on('end',()=>{ try{
      const b=JSON.parse(body); const name=(b.name||'').trim();
      if(name.length<2){ res.writeHead(400,h); res.end(JSON.stringify({error:'Firma adı gerekli (en az 2 karakter)'})); return; }
      const rl=checkCreateLimit(ip);
      if(rl.locked){ res.writeHead(429,h); res.end(JSON.stringify({error:'Çok fazla şirket oluşturma denemesi. Bir süre sonra tekrar deneyin.'})); return; }
      const codes=readCodes();
      let code=genCode(b.prefix||name);
      while(codes[code]) code=genCode(b.prefix||name);
      const TRIAL_DAYS=14;
      codes[code]={name, created:Date.now(), active:true, expires:Date.now()+TRIAL_DAYS*86400000, trial:true, plan:'temel'};
      writeCodes(codes); recordCreate(ip);
      writeData(code, {reqs:[],seq:1,config:JSON.parse(JSON.stringify(DEFAULT_TENANT_CONFIG)),cfgUpd:Date.now(),deleted:{}});
      console.log('[Yeni Şirket] '+code+' — '+name+' ('+TRIAL_DAYS+' gün deneme)');
      res.writeHead(200,h); res.end(JSON.stringify({ok:true, code, name, trialDays:TRIAL_DAYS}));
    }catch(e){ res.writeHead(400,h); res.end(JSON.stringify({error:e.message})); } });
    return;
  }

  function timingSafeEq(a,b){ const ba=Buffer.from(String(a||'')), bb=Buffer.from(String(b||'')); if(ba.length!==bb.length){ crypto.timingSafeEqual(ba,ba); return false; } return crypto.timingSafeEqual(ba,bb); }
/* ── MYD YÖNETİM: şirket kodu üret/listele (master key korumalı) ── */
  if(req.url==='/api/tenant/admin'&&req.method==='POST'){
    let body=''; req.on('data',c=>{ body+=c; if(body.length>20000) req.destroy(); });
    req.on('end',()=>{ try{
      const b=JSON.parse(body);
      const rl=checkRateLimit('mgmt:'+ip);
      if(rl.locked){ res.writeHead(429,h); res.end(JSON.stringify({error:'Çok fazla hatalı deneme. '+rl.dakika+' dakika sonra tekrar deneyin.'})); return; }
      // Güvenlik: varsayılan/kısa master key ile yönetim paneli açılmaz
      if(MASTER_KEY_WEAK){
        console.error('[Güvenlik] MASTER_KEY ayarlanmadığı için yönetim paneli reddedildi.');
        res.writeHead(503,h);
        res.end(JSON.stringify({error:'Yönetim paneli yapılandırılmamış. Sunucuda MASTER_KEY ortam değişkeni (en az 16 karakter) ayarlanmalı.'}));
        return;
      }
      if(!timingSafeEq(normCode(b.masterKey), normCode(MASTER_KEY))){ recordFail('mgmt:'+ip); recordFail('mgmt:'+ip); console.warn('[Yönetim] Hatalı anahtar denemesi — IP: '+ip); res.writeHead(401,h); res.end(JSON.stringify({error:'Yönetim anahtarı hatalı'})); return; }
      clearAttempts('mgmt:'+ip);
      const codes=readCodes();
      if(b.op==='list'){ res.writeHead(200,h); res.end(JSON.stringify({ok:true,codes})); return; }
      if(b.op==='stats'){
        const list=Object.entries(codes).map(([code,e])=>{ const ls=licenseStatus(e); let reqs=0; try{ reqs=(readData(code).reqs||[]).length; }catch(_){}
          return {code, name:e.name||code, active:e.active!==false, state:ls.state, daysLeft:ls.daysLeft, expires:e.expires||0, created:e.created||0, reqs, plan:ls.plan}; });
        const sum={total:list.length, active:list.filter(x=>x.active).length, trial:list.filter(x=>x.state==='trial').length, expired:list.filter(x=>x.state==='expired').length, expiringSoon:list.filter(x=>x.daysLeft!=null&&x.daysLeft>=0&&x.daysLeft<=3).length};
        res.writeHead(200,h); res.end(JSON.stringify({ok:true, summary:sum, list})); return;
      }
      if(b.op==='create'){
        let code=normCode(b.code)||genCode(b.prefix||b.name);
        while(codes[code]) code=genCode(b.prefix||b.name);
        codes[code]={name:b.name||code, created:Date.now(), active:true, expires:b.expires||0};
        // Elle girilen kısa kod tahmin edilebilir — girişte kullanılacak güçlü kod atanır
        if(!_strongCode(code) && code!=='DEMO'){ let nc; do{ nc=genCode(code.split('-')[0]); }while(codes[nc]||Object.keys(codes).some(x=>codes[x].access===nc)); codes[code].access=nc; }
        writeCodes(codes);
        res.writeHead(200,h); res.end(JSON.stringify({ok:true,code,entry:codes[code]})); return;
      }
      const tc=normCode(b.code);
      if(b.op==='suspend'){ if(codes[tc]){ codes[tc].active=false; writeCodes(codes); } res.writeHead(200,h); res.end(JSON.stringify({ok:true})); return; }
      if(b.op==='activate'){ if(codes[tc]){ codes[tc].active=true; writeCodes(codes); } res.writeHead(200,h); res.end(JSON.stringify({ok:true})); return; }
      if(b.op==='extend'){ if(codes[tc]){ codes[tc].expires=b.expires||0; writeCodes(codes); } res.writeHead(200,h); res.end(JSON.stringify({ok:true})); return; }
      if(b.op==='trial'){ if(codes[tc]){ codes[tc].expires=Date.now()+(b.days||14)*86400000; codes[tc].trial=true; codes[tc].active=true; writeCodes(codes); } res.writeHead(200,h); res.end(JSON.stringify({ok:true})); return; }
      if(b.op==='fulllicense'){ if(codes[tc]){ codes[tc].trial=false; codes[tc].active=true; codes[tc].expires=b.expires||0; writeCodes(codes); } res.writeHead(200,h); res.end(JSON.stringify({ok:true})); return; }
      if(b.op==='delete'){ if(tc===DEFAULT_TENANT){ res.writeHead(400,h); res.end(JSON.stringify({error:'Ana alan (MYD-ANA) silinemez'})); return; } // Kalıcı silme yok: veri çöp kutusuna taşınır, 'restore' ile geri gelir
        const trash=readTrash(); let file=null;
        try{ if(fs.existsSync(tenantFile(tc))){ if(!fs.existsSync(TRASH_DIR)) fs.mkdirSync(TRASH_DIR,{recursive:true}); file=path.join(TRASH_DIR,safeName(tc)+'-'+Date.now()+'.json'); fs.renameSync(tenantFile(tc),file); } }catch(e){ console.error('[Sil] '+e.message); }
        trash[tc]={entry:codes[tc]||null, deletedAt:Date.now(), file:file}; writeTrash(trash);
        delete codes[tc]; writeCodes(codes); dropPubCache(tc);
        console.log('[Sil] '+tc+' çöp kutusuna taşındı');
        res.writeHead(200,h); res.end(JSON.stringify({ok:true,info:'Şirket çöp kutusuna taşındı, geri yüklenebilir.'})); return; }
      if(b.op==='trash'){ const t=readTrash(); res.writeHead(200,h); res.end(JSON.stringify({ok:true, trash:Object.keys(t).map(k=>({code:k, name:(t[k].entry&&t[k].entry.name)||k, deletedAt:t[k].deletedAt}))})); return; }
      if(b.op==='restore'){ const r=restoreTenant(tc,{name:b.name, access:b.access}); res.writeHead(r.ok?200:400,h); res.end(JSON.stringify(r)); return; }
      if(b.op==='resetpin'){ try{ const d=readData(tc); delete d.adminPin; d.adminPinDefault=true; d.cfgUpd=Date.now(); writeData(tc,d); res.writeHead(200,h); res.end(JSON.stringify({ok:true,info:'Yönetici PIN 1234 olarak sıfırlandı; ilk girişte değiştirilmesi istenecek.'})); }catch(e){ res.writeHead(400,h); res.end(JSON.stringify({error:e.message})); } return; }
      if(b.op==='setplan'){ if(codes[tc]){ codes[tc].plan=(['temel','plus','pro'].includes(b.plan)?b.plan:'temel'); writeCodes(codes); } res.writeHead(200,h); res.end(JSON.stringify({ok:true})); return; }
      res.writeHead(400,h); res.end(JSON.stringify({error:'Bilinmeyen işlem'}));
    }catch(e){ res.writeHead(400,h); res.end(JSON.stringify({error:e.message})); } });
    return;
  }

  /* ── GİRİŞ ── */
  if(req.url==='/api/login'&&req.method==='POST'){
    let body=''; req.on('data',c=>{ body+=c; if(body.length>2000) req.destroy(); });
    req.on('end',async()=>{
      try{
        const {sicil, pin, code, remember, newPin}=JSON.parse(body);

        // Şirket kodu doğrulama (multi-tenant)
        const cv=codeValid(code);
        if(!cv.ok){ res.writeHead(403,h); res.end(JSON.stringify({error:cv.error||'Şirket kodu gerekli'})); return; }
        const tenant=cv.tenant;

        // Brute force kontrolü — IP bazlı
        const rl=checkRateLimit(ip);
        if(rl.locked){
          res.writeHead(429,h);
          res.end(JSON.stringify({error:`Çok fazla hatalı giriş. ${rl.dakika} dakika sonra tekrar deneyin.`}));
          return;
        }
        // Hesap bazlı kilit — saldırgan IP değiştirse de aynı hesabı deneyemez
        const al=checkAcct(tenant,sicil);
        if(al.locked){
          res.writeHead(429,h);
          res.end(JSON.stringify({error:`Bu hesap geçici olarak kilitli. ${al.dakika} dakika sonra tekrar deneyin.`}));
          return;
        }

        const data=readData(tenant);

        // Kendi kendini onaran varsayılan yapı — boş şirketler tezgah/tutucu ile hazır başlar; personeli admin kendi ekler
        if(!data.config) data.config=JSON.parse(JSON.stringify(DEFAULT_TENANT_CONFIG));
        if(!Array.isArray(data.config.personnel)) data.config.personnel=[];

        // Hash migrasyonu (ilk çalıştırmada düz PIN'leri hash'ler)
        const changed=await ensureHashedPins(data);
        if(changed) writeData(tenant, data);

        // Admin kontrolü
        let user=null, mustChangePin=false;
        if(sicil==='admin'){
          if(!pin){ res.writeHead(401,h); res.end(JSON.stringify({needPin:true, error:'Şifrenizi girin'})); return; }
          const adminPin=data.adminPin||'1234';
          const ok=await verifyPin(adminPin, pin);
          if(ok){ user={sicil:'admin', ad:'Sistem Yöneticisi', rol:'yonetici'}; mustChangePin=!data.adminPin || data.adminPinDefault===true; }
        } else {
          const rows=(data.config?.personnel||[]).filter(x=>String(x.sicil)===String(sicil));
          const p=rows.find(x=>x.pinHash||x.pin)||rows[0];
          const requirePin=data.config.requirePin!==false;
          // İlk giriş: şifresi olmayan kişi kendi şifresini burada belirler
          let _fpOk=false;
          if(p && requirePin && p.pinSelf!==true){
            const np=String(newPin||'').trim();
            if(!np){ res.writeHead(401,h); res.end(JSON.stringify({error:'İlk girişiniz — kendi şifrenizi belirleyin.', noPin:true})); return; }
            if(np.length<4||np.length>20||/^(.)\1+$/.test(np)||['1234','12345','123456','0000','4321'].indexOf(np)>=0){ res.writeHead(400,h); res.end(JSON.stringify({error:'Bu şifre çok kolay. 4–20 karakter, tahmin edilmesi zor bir şifre seçin.', noPin:true})); return; }
            const hh=bcrypt?await bcrypt.hash(np,10):np;
            rows.forEach(r=>{ r.pinHash=hh; r.pinSelf=true; delete r.pin; });
            writeData(tenant, data);
            console.log('[İlk giriş] '+tenant+' — kişi kendi şifresini belirledi');
            _fpOk=true;
          }
          // Kendi şifresi var ama girilmedi: hata sayılmaz, şifre ekranı açılır
          if(p && p.pinSelf===true && !pin && !_fpOk){ res.writeHead(401,h); res.end(JSON.stringify({needPin:true, error:'Şifrenizi girin'})); return; }
          if(p){
            const ok=_fpOk || await verifyPin(p.pinHash||p.pin, pin);

            if(ok){
              // Takımhane IP kontrolü
              if(!checkTakimhaneIP(ip, p.rol||'uretim', data.config)){
                res.writeHead(403,h);
                res.end(JSON.stringify({error:'Takımhane girişi yalnızca ofis bilgisayarından yapılabilir.'}));
                return;
              }
              user={sicil:p.sicil, ad:(p.ad||'')+' '+(p.soyad||''), rol:p.rol||'uretim', bolum:p.bolum||''};
            }
          }
        }

        if(!user){
          recordFail(ip); recordAcctFail(tenant,sicil);
          const entry=loginAttempts.get(ip)||{count:0};
          const kalan=MAX_ATTEMPTS-entry.count;
          res.writeHead(401,h);
          res.end(JSON.stringify({error:`Sicil numarası veya PIN hatalı. ${kalan>0?kalan+' deneme hakkınız kaldı.':'Hesap kilitleniyor.'}`}));
          return;
        }

        clearAttempts(ip); clearAcct(tenant,sicil);
        user.tenant=tenant;

        // JWT oluştur (7 gün geçerli — 15 dk hareketsizlik kilidi ayrıca korur)
        const token=securityReady
          ? jwt.sign({...user, rem:remember?1:0, tv:tokVerOf(tenant, user.sicil), iat:Math.floor(Date.now()/1000)}, JWT_SECRET, {expiresIn:remember?'90d':'7d'})
          : 'no-jwt-'+sicil;

        res.writeHead(200,h);
        res.end(JSON.stringify({ok:true, token, user:publicUser(user), tenant, tenantName:cv.name, mustChangePin, license:licenseStatus(readCodes()[tenant])}));
        console.log(`[Giriş] ${tenant} — ${new Date().toLocaleString('tr-TR')}`);
      }catch(e){
        res.writeHead(400,h); res.end(JSON.stringify({error:e.message}));
      }
    }); return;
  }

  /* ── ÇIKIŞ ── */
  if(req.url==='/api/logout'&&req.method==='POST'){
    try{
      const a=req.headers.authorization||'';
      if(a.startsWith('Bearer ')) revokeToken(a.slice(7));
    }catch(e){}
    res.writeHead(200,h); res.end(JSON.stringify({ok:true})); return;
  }

  /* ── ADMIN ŞİFRE DEĞİŞTİR (sadece o şirketin yöneticisi) ── */
  if(req.url==='/api/change-admin-pin'&&req.method==='POST'){
    requireAuth(req,res,async()=>{
      const tenant=(req.user&&req.user.tenant)||DEFAULT_TENANT;
      if(!req.user || req.user.sicil!=='admin'){ res.writeHead(403,h); res.end(JSON.stringify({error:'Yalnızca yönetici değiştirebilir'})); return; }
      let body=''; req.on('data',c=>{ body+=c; if(body.length>2000) req.destroy(); });
      req.on('end',async()=>{ try{
        const {newPin}=JSON.parse(body); const np=String(newPin||'');
        if(np.length<4){ res.writeHead(400,h); res.end(JSON.stringify({error:'Şifre en az 4 haneli olmalı'})); return; }
        if(np==='1234'){ res.writeHead(400,h); res.end(JSON.stringify({error:'Varsayılan 1234 kullanılamaz'})); return; }
        const data=readData(tenant);
        data.adminPin = bcrypt ? await bcrypt.hash(np,10) : np;
        data.adminPinDefault=false; data.cfgUpd=Date.now();
        writeData(tenant, data);
        res.writeHead(200,h); res.end(JSON.stringify({ok:true}));
      }catch(e){ res.writeHead(400,h); res.end(JSON.stringify({error:e.message})); } });
    }); return;
  }

  /* ── KENDİ ŞİFREMİ BELİRLE / DEĞİŞTİR ── */
  if(req.url==='/api/my-pin'&&req.method==='POST'){
    requireAuth(req,res,async()=>{
      let body=''; req.on('data',c=>{ body+=c; if(body.length>2000) req.destroy(); });
      req.on('end',async()=>{ try{
        const u=req.user||{}, tenant=u.tenant||DEFAULT_TENANT;
        if(String(u.sicil)==='admin'){ res.writeHead(400,h); res.end(JSON.stringify({error:'Yönetici şifresi Ayarlar → Genel bölümünden değiştirilir'})); return; }
        const np=String((JSON.parse(body||'{}').newPin)||'').trim();
        if(np.length<4||np.length>20){ res.writeHead(400,h); res.end(JSON.stringify({error:'Şifre 4–20 karakter olmalı'})); return; }
        if(/^(.)\1+$/.test(np)||['1234','12345','123456','0000','1111','4321'].indexOf(np)>=0){ res.writeHead(400,h); res.end(JSON.stringify({error:'Bu şifre çok kolay tahmin edilir. Başka bir şifre seçin.'})); return; }
        const data=readData(tenant), rows=(data.config&&data.config.personnel||[]).filter(p=>String(p.sicil)===String(u.sicil));
        if(!rows.length){ res.writeHead(404,h); res.end(JSON.stringify({error:'Kayıt bulunamadı'})); return; }
        const hh=await _hash(np);
        rows.forEach(p=>{ p.pinHash=hh; p.pinSelf=true; delete p.pin; });
        writeData(tenant, data);
        res.writeHead(200,h); res.end(JSON.stringify({ok:true}));
      }catch(e){ res.writeHead(400,h); res.end(JSON.stringify({error:e.message})); } });
    }); return;
  }

  /* ── ŞİFRE SIFIRLA (Sistem Yöneticisi) — tek kişi ── */
  if(req.url==='/api/pin-reset'&&req.method==='POST'){
    requireAuth(req,res,async()=>{
      let body=''; req.on('data',c=>{ body+=c; if(body.length>2000) req.destroy(); });
      req.on('end',async()=>{ try{
        const tenant=(req.user&&req.user.tenant)||DEFAULT_TENANT, data=readData(tenant);
        if(!hasPerm(req,'*',data)){ res.writeHead(403,h); res.end(JSON.stringify({error:'Yalnızca Sistem Yöneticisi'})); return; }
        const sicil=String(JSON.parse(body||'{}').sicil||'');
        const rows=(data.config&&data.config.personnel||[]).filter(p=>String(p.sicil)===sicil);
        if(!rows.length||sicil==='admin'){ res.writeHead(404,h); res.end(JSON.stringify({error:'Kişi bulunamadı'})); return; }
        rows.forEach(p=>{ delete p.pinHash; delete p.pin; p.pinSelf=false; });
        _bumpTok(data, sicil); _tvCache.delete(String(tenant));
        writeData(tenant, data);
        res.writeHead(200,h); res.end(JSON.stringify({ok:true}));
      }catch(e){ res.writeHead(400,h); res.end(JSON.stringify({error:e.message})); } });
    }); return;
  }

  /* ── TOPLU GEÇİCİ ŞİFRE (şifresi olmayan herkese) ── */
  if(req.url==='/api/pin-bulk'&&req.method==='POST'){
    requireAuth(req,res,async()=>{
      try{
        const tenant=(req.user&&req.user.tenant)||DEFAULT_TENANT, data=readData(tenant);
        if(!hasPerm(req,'*',data)){ res.writeHead(403,h); res.end(JSON.stringify({error:'Yalnızca Sistem Yöneticisi'})); return; }
        const by={}; (data.config&&data.config.personnel||[]).forEach(p=>{ const k=String(p.sicil); (by[k]=by[k]||[]).push(p); });
        const out=[];
        for(const k of Object.keys(by)){
          if(by[k].some(p=>p.pinHash||p.pin)) continue;
          const tp=_tempPin(), hh=await _hash(tp);
          by[k].forEach(p=>{ p.pinHash=hh; p.pinSelf=false; });
          out.push({sicil:k, ad:by[k][0].ad||'', soyad:by[k][0].soyad||'', rol:by[k][0].rol||'', temp:tp});
        }
        if(out.length) writeData(tenant, data);
        res.writeHead(200,h); res.end(JSON.stringify({ok:true, list:out}));
      }catch(e){ res.writeHead(400,h); res.end(JSON.stringify({error:e.message})); }
    }); return;
  }

  /* ── ŞİRKET GİRİŞ KODU (Sistem Yöneticisi görür ve yeniler) ── */
  if(req.url==='/api/tenant/access'&&(req.method==='GET'||req.method==='POST')){
    requireAuth(req,res,()=>{
      const tenant=(req.user&&req.user.tenant)||DEFAULT_TENANT, data=readData(tenant);
      if(!hasPerm(req,'*',data)){ res.writeHead(403,h); res.end(JSON.stringify({error:'Yalnızca Sistem Yöneticisi'})); return; }
      const code = req.method==='POST' ? rotateAccess(tenant) : accessOf(tenant);
      res.writeHead(200,{...h,'Cache-Control':'no-store'}); res.end(JSON.stringify({ok:!!code, code}));
    }); return;
  }

  /* ── LİSANS DURUMU (korumalı) ── */
  if(req.url==='/api/license'&&req.method==='GET'){
    requireAuth(req,res,()=>{
      const tenant=(req.user&&req.user.tenant)||DEFAULT_TENANT;
      res.writeHead(200,{...h,'Cache-Control':'no-store'});
      res.end(JSON.stringify(licenseStatus(readCodes()[normCode(tenant)])));
    }); return;
  }

  /* ── VERİ (korumalı) ── */
  if(req.url==='/api/data'&&req.method==='GET'){
    requireAuth(req,res,async()=>{
      const tenant=(req.user&&req.user.tenant)||DEFAULT_TENANT;
      /* Değişmeyen veri tekrar indirilmez: ETag eşleşirse 304 (gövdesiz) döner,
         tarayıcı elindeki kopyayı kullanır. Uygulama kodu farkı görmez. */
      const e=_pubEntry(tenant), sc=String((req.user||{}).sicil||'');
      const etag='"'+require('crypto').createHash('md5').update(tenant+'|'+e.sig+'|'+sc).digest('base64').slice(0,16)+'"';
      const hd={...h,'ETag':etag,'Cache-Control':'private, no-cache','Vary':'Origin, Authorization, Accept-Encoding'};
      /* v247: "değişiklik yok" yanıtı en kısa hâliyle (3 sn'de bir gelir; eskiden ~1 KB başlık taşıyordu) */
      if(req.headers['if-none-match']===etag){ res.writeHead(304,_h304(h,etag)); res.end(); return; }
      sendJson(req,res,hd,userPayload(tenant, req));
    }); return;
  }
  /* ── TALEP FOTOSU ──
     Fotoğraf JSON veri dosyasına GİRMEZ: talep kaydında yalnızca dosya adı
     tutulur, görsel ayrı olarak saklanır. Böylece 3 saniyelik eşitleme
     hafif kalır ve foto yalnızca birisi açtığında indirilir. */
  if(req.url==='/api/photo'&&req.method==='POST'){
    requireAuth(req,res,()=>{
      const tenant=(req.user&&req.user.tenant)||DEFAULT_TENANT;
      let body=''; let tooBig=false;
      req.on('data',c=>{ body+=c; if(body.length>1200000){ tooBig=true; req.destroy(); } });
      req.on('end',()=>{
        if(tooBig){ res.writeHead(413,h); res.end('{"error":"Fotoğraf çok büyük"}'); return; }
        try{
          const d=JSON.parse(body||'{}');
          const img=String(d.data||'');
          const m=img.match(/^data:image\/(jpeg|jpg|png|webp);base64,(.+)$/);
          if(!m){ res.writeHead(400,h); res.end('{"error":"Geçersiz görsel"}'); return; }
          const buf=Buffer.from(m[2],'base64');
          if(buf.length>900*1024){ res.writeHead(413,h); res.end('{"error":"Fotoğraf çok büyük"}'); return; }
          const ext=(m[1]==='jpg')?'jpeg':m[1];
          const dir=path.join(PHOTO_DIR, safeName(tenant));
          if(!fs.existsSync(dir)) fs.mkdirSync(dir,{recursive:true});
          const name=safeFile(String(d.reqId||'x'))+'-'+Date.now()+'-'+Math.random().toString(36).slice(2,7)+'.'+ext;
          fs.writeFileSync(path.join(dir,name), buf);
          res.writeHead(200,{...h,'Cache-Control':'no-store'});
          res.end(JSON.stringify({ok:true, name, size:buf.length}));
        }catch(e){ res.writeHead(400,h); res.end('{"error":"Yüklenemedi"}'); }
      });
    }); return;
  }
  if(req.url.startsWith('/api/photo/')&&req.method==='GET'){
    requireAuth(req,res,()=>{
      const tenant=(req.user&&req.user.tenant)||DEFAULT_TENANT;
      const name=safeFile(decodeURIComponent(req.url.slice('/api/photo/'.length).split('?')[0]));
      const p=path.join(PHOTO_DIR, safeName(tenant), name);
      // Şirket klasörünün dışına çıkılamaz
      if(!p.startsWith(path.join(PHOTO_DIR, safeName(tenant)))){ res.writeHead(403,h); res.end('{}'); return; }
      try{
        const buf=fs.readFileSync(p);
        const ct=/\.png$/i.test(name)?'image/png':(/\.webp$/i.test(name)?'image/webp':'image/jpeg');
        res.writeHead(200,{'Content-Type':ct,'Cache-Control':'private, max-age=604800','Access-Control-Allow-Origin':h['Access-Control-Allow-Origin']||'*'});
        res.end(buf);
      }catch(e){ res.writeHead(404,h); res.end('{"error":"Bulunamadı"}'); }
    }); return;
  }
  if(req.url==='/api/photo/delete'&&req.method==='POST'){
    requireAuth(req,res,()=>{
      const tenant=(req.user&&req.user.tenant)||DEFAULT_TENANT;
      let body=''; req.on('data',c=>{ body+=c; if(body.length>20000) req.destroy(); });
      req.on('end',()=>{
        try{
          const d=JSON.parse(body||'{}');
          const dir=path.join(PHOTO_DIR, safeName(tenant));
          (Array.isArray(d.names)?d.names:[d.name]).forEach(n=>{
            if(!n) return;
            const p=path.join(dir, safeFile(String(n)));
            if(p.startsWith(dir)){ try{ fs.unlinkSync(p); }catch(e){} }
          });
          res.writeHead(200,h); res.end('{"ok":true}');
        }catch(e){ res.writeHead(400,h); res.end('{}'); }
      });
    }); return;
  }

  if(req.url==='/api/data'&&req.method==='POST'){
    requireAuth(req,res,()=>{
      const tenant=(req.user&&req.user.tenant)||DEFAULT_TENANT;
      if(isExpired(tenant)){ res.writeHead(403,{...h,'Cache-Control':'no-store'}); res.end(JSON.stringify({error:'Lisans süresi doldu', locked:true})); return; }
      let body=''; req.on('data',c=>{ body+=c; if(body.length>20*1024*1024) req.destroy(); });
      req.on('end',()=>{
        // Kuyruk doluysa ayrıştırmadan reddet; uygulama kayıt kuyruğundan birkaç saniye sonra tekrar dener
        if((_qDepth.get(tenant)||0)>=MAX_PENDING_SAVES){ body=''; res.writeHead(503,{...h,'Retry-After':'3'}); res.end('{"error":"meşgul, tekrar deneyin"}'); return; }
        let inc; try{ inc=JSON.parse(body); }catch{ res.writeHead(400,h); res.end('{}'); return; }
        body='';   // ham metni hemen bırak — bellek
        withTenantLock(tenant, async()=>{
          const cur=readData(tenant);
          enforceConfigPerms(req, inc, cur);
          enforceDms(req, inc, cur);
          await reconcilePins(inc, cur);
          const merged=merge(cur,inc); writeData(tenant, merged);
          return merged;
        }).then(merged=>{
          if(res.writableEnded) return;
          sendJson(req,res,{...h,'Cache-Control':'no-store'},userPayload(tenant, req));
        }).catch(e=>{
          console.error('[Kayıt] '+tenant+': '+(e&&e.message));
          if(!res.headersSent){ res.writeHead(500,h); res.end('{"error":"kayıt hatası"}'); }
        });
      });
    }); return;
  }

  /* ── GİRİŞ EKRANI PERSONEL LİSTESİ (kimlik doğrulaması gerektirmez, PIN içermez) ── */
  if(req.url.startsWith('/api/roster')&&req.method==='GET'){
    try{
      const u=new URL(req.url,'http://x');
      const code=String(u.searchParams.get('code')||'').toUpperCase().trim();
      if(!code){ res.writeHead(400,h); res.end('{"error":"kod yok"}'); return; }
      const rlc=checkRateLimit('code:'+ip);
      if(rlc.locked){ res.writeHead(429,h); res.end('{"error":"çok fazla deneme"}'); return; }
      const cvr=codeValid(code);
      if(!cvr.ok){ recordFail('code:'+ip); res.writeHead(404,h); res.end(JSON.stringify({error:cvr.error})); return; }
      const d=readData(cvr.tenant);
      const list=((d&&d.config&&d.config.personnel)||[]).map(p=>({
        sicil:p.sicil, ad:p.ad, soyad:p.soyad, rol:p.rol, bolum:p.bolum||'',
        bolumler:(Array.isArray(p.bolumler)&&p.bolumler.length)?p.bolumler:(p.bolum?[p.bolum]:[]),
        pinVar: !!(p.pinSelf && (p.pin||p.pinHash))
      }));
      // Aynı sicil birden çok satırda olabilir — listede bir kez
      const seen={}, uniq=list.filter(p=>{ const k=String(p.sicil); if(seen[k]) return false; seen[k]=1; return true; });
      res.writeHead(200,{...h,'Cache-Control':'no-store'});
      res.end(JSON.stringify({personnel:uniq}));
    }catch(e){ res.writeHead(500,h); res.end('{"error":"hata"}'); }
    return;
  }

  /* ── WEB PUSH ── */
  if(req.url==='/api/push/key'&&req.method==='GET'){
    const v=initVapid();
    res.writeHead(200,{...h,'Cache-Control':'no-store'});
    res.end(JSON.stringify(v?{publicKey:v.publicKey}:{error:'web-push yok'}));
    return;
  }
  /* ── OEE günlük özetleri — ayrı dosyada, ana veriye ve yoklamaya girmez ── */
  /* ── OEE v4: çok günlü rapor. Ay ay ayrı dosyada tutulur (oee2/TENANT/YYYY-MM.json),
        istemci yalnız ihtiyaç duyduğu ayları ister — bellek ve mobil veri korunur. Son 13 ay saklanır. ── */
  if(req.url.split('?')[0]==='/api/oee2/imap'){
    requireAuth(req,res,()=>{
      const tenant=String((req.user&&req.user.tenant)||DEFAULT_TENANT).replace(/[^A-Za-z0-9_-]/g,'');
      if(!hasPerm(req,'oeeUp',readData(tenant))){ res.writeHead(403,h); res.end('{"error":"Yetki yok"}'); return; }
      const _sh=(()=>{ try{ const r=mailRoute(tenant); return r&&/gmail|googlemail|outlook|office365|yandex/i.test(r.host+' '+r.user)?r.user:''; }catch(e){ return ''; } })();
      const pub=c=>({shared:_sh,on:!!c.on,host:c.host||'',port:c.port||993,secure:c.secure!==false,user:c.user||'',passSet:!!c.pass,from:c.from||'',subj:c.subj||'',box:c.box||'INBOX',hA:c.hA==null?10:c.hA,hB:c.hB==null?18:c.hB,last:c.last||null,lastOk:c.lastOk||null,lib:!!ImapFlow});
      if(req.method==='GET'){ res.writeHead(200,{...h,'Cache-Control':'no-store'}); res.end(JSON.stringify(pub(readImap(tenant)))); return; }
      let body=''; req.on('data',x=>{ body+=x; if(body.length>20000) req.destroy(); });
      req.on('end',async()=>{
        try{
          const d=JSON.parse(body||'{}');
          if(d.run){ const r=await oee2MailCheck(tenant,true); res.writeHead(200,h); res.end(JSON.stringify({res:r,cfg:pub(readImap(tenant))})); return; }
          const c=readImap(tenant);
          ['host','user','from','subj','box'].forEach(k=>{ if(d[k]!==undefined) c[k]=String(d[k]||'').trim().slice(0,160); });
          if(d.port!==undefined) c.port=Math.max(1,Math.min(65535,+d.port||993));
          if(d.secure!==undefined) c.secure=!!d.secure;
          if(d.hA!==undefined) c.hA=Math.max(0,Math.min(23,+d.hA||0));
          if(d.hB!==undefined) c.hB=Math.max(0,Math.min(23,+d.hB||23));
          if(d.on!==undefined) c.on=!!d.on;
          if(d.pass) c.pass=_enc(String(d.pass).replace(/\s+/g,'').slice(0,200));   // v250: şifreli saklanır (AES-256-GCM); boş gelirse eski şifre korunur
          writeImap(tenant,c);
          res.writeHead(200,h); res.end(JSON.stringify(pub(c)));
        }catch(e){ res.writeHead(400,h); res.end('{"error":"Kaydedilemedi"}'); }
      });
    }); return;
  }
  if(req.url.split('?')[0]==='/api/report/mail'&&req.method==='POST'){
    requireAuth(req,res,()=>{
      let body=''; req.on('data',c=>{ body+=c; if(body.length>400000) req.destroy(); });
      req.on('end',async()=>{
        try{
          const d=JSON.parse(body||'{}');
          const to=String(d.to||'').split(/[,;\s]+/).filter(x=>/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)).slice(0,20);
          if(!to.length){ res.writeHead(400,h); res.end('{"error":"Alıcı yok"}'); return; }
          const html=String(d.html||'').replace(/<script[\s\S]*?<\/script>/gi,'').replace(/ on\w+="[^"]*"/gi,'');
          await mailSend((req.user&&req.user.tenant)||DEFAULT_TENANT,to,String(d.subject||'Rapor').slice(0,180),html);
          res.writeHead(200,h); res.end('{"ok":true}');
        }catch(e){ res.writeHead(500,h); res.end(JSON.stringify({error:_mailErr(e)})); }
      });
    }); return;
  }
  if(req.url.split('?')[0]==='/api/oee2/mail'&&req.method==='POST'){
    requireAuth(req,res,()=>{
      const tenant=String((req.user&&req.user.tenant)||DEFAULT_TENANT).replace(/[^A-Za-z0-9_-]/g,'');
      if(!hasPerm(req,'oee',readData(tenant))){ res.writeHead(403,h); res.end('{"error":"Yetki yok"}'); return; }
      let body=''; req.on('data',c=>{ body+=c; if(body.length>400000) req.destroy(); });
      req.on('end',async()=>{
        try{
          const d=JSON.parse(body||'{}');
          const to=String(d.to||'').split(/[,;\s]+/).filter(x=>/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)).slice(0,20);
          if(!to.length){ res.writeHead(400,h); res.end('{"error":"Alıcı yok"}'); return; }
          const html=String(d.html||'').replace(/<script[\s\S]*?<\/script>/gi,'').replace(/ on\w+="[^"]*"/gi,'');
          await mailSend(tenant,to,String(d.subject||'OEE Raporu').slice(0,180),html);
          res.writeHead(200,h); res.end('{"ok":true}');
        }catch(e){ res.writeHead(500,h); res.end(JSON.stringify({error:_mailErr(e)})); }
      });
    }); return;
  }
  if(req.url.split('?')[0]==='/api/oee2'){
    requireAuth(req,res,()=>{
      const tenant=String((req.user&&req.user.tenant)||DEFAULT_TENANT).replace(/[^A-Za-z0-9_-]/g,'');
      const _td=readData(tenant);
      if(!hasPerm(req,'oee',_td) && !hasPerm(req,'oeeUp',_td)){ res.writeHead(403,h); res.end('{"error":"Yetki yok"}'); return; }
      // Rapor yükleme/silme yalnız "OEE raporu yükleme" yetkisi olanlara
      if(req.method!=='GET' && !hasPerm(req,'oeeUp',_td)){ res.writeHead(403,h); res.end('{"error":"Rapor yükleme yetkiniz yok"}'); return; }
      const dir=path.join(DATA_DIR,'oee2',tenant); try{ if(!fs.existsSync(dir)) fs.mkdirSync(dir,{recursive:true}); }catch(e){}
      const metaF=path.join(dir,'meta.json');
      const rj=f=>{ try{ return JSON.parse(fs.readFileSync(f,'utf8'))||{}; }catch(e){ return {}; } };
      const wj=(f,o)=>{ const t=f+'.tmp'; fs.writeFileSync(t,JSON.stringify(o)); fs.renameSync(t,f); };
      let q={}; try{ const u=new URL(req.url,'http://x'); q={meta:u.searchParams.get('meta'),months:u.searchParams.get('months')||''}; }catch(e){}
      if(req.method==='GET'){
        /* v247: OEE verisi değişmediyse tekrar indirilmez (304) */
        try{ const fl=[metaF].concat(q.meta?[]:q.months.split(',').filter(x=>/^\d{4}-\d{2}$/.test(x)).slice(0,15).map(m=>path.join(dir,m+'.json')));
          const sig=fl.map(x=>{ try{ const t=fs.statSync(x); return t.size+':'+Math.floor(t.mtimeMs); }catch(e){ return '0'; } }).join('|');
          const et='"o'+require('crypto').createHash('md5').update((q.meta?'m':'d')+q.months+sig).digest('hex').slice(0,16)+'"';
          h['ETag']=et; h['Vary']='Origin, Authorization, Accept-Encoding';
          if(req.headers['if-none-match']===et){ res.writeHead(304,_h304(h,et)); res.end(); return; } }catch(e){}
        if(q.meta){ const m=rj(metaF); sendJson(req,res,{...h,'Cache-Control':'private, no-cache'},JSON.stringify({n:m.n||[],rc:m.rc||[],gn:m.gn||[],days:Object.keys(m.days||{})})); return; }
        const out={};
        q.months.split(',').filter(x=>/^\d{4}-\d{2}$/.test(x)).slice(0,15).forEach(m=>{ const o=rj(path.join(dir,m+'.json')); Object.assign(out,o); });
        sendJson(req,res,{...h,'Cache-Control':'private, no-cache'},JSON.stringify({days:out})); return;
      }
      if(req.method==='POST'){
        let body=''; req.on('data',c=>{ body+=c; if(body.length>4000000) req.destroy(); });
        req.on('end',()=>{
          try{
            const d=JSON.parse(body||'{}');
            if(!d||!d.days||typeof d.days!=='object'||!Array.isArray(d.n)){ res.writeHead(400,h); res.end('{"error":"Geçersiz rapor"}'); return; }
            oee2Merge(tenant,d);
            if(d.first){ try{ const old=path.join(DATA_DIR,'oee',tenant+'.json'); if(fs.existsSync(old)) fs.unlinkSync(old); }catch(e){} }
            res.writeHead(200,h); res.end('{"ok":true}');
          }catch(e){ res.writeHead(400,h); res.end('{"error":"Okunamadı"}'); }
        });
        return;
      }
      res.writeHead(405,h); res.end('{}');
    }); return;
  }
  if(req.url.split('?')[0]==='/api/oee'){
    requireAuth(req,res,()=>{
      const tenant=String((req.user&&req.user.tenant)||DEFAULT_TENANT).replace(/[^A-Za-z0-9_-]/g,'');
      if(!hasPerm(req,'oee',readData(tenant))){ res.writeHead(403,h); res.end('{"error":"Yetki yok"}'); return; }
      const dir=path.join(DATA_DIR,'oee'); try{ if(!fs.existsSync(dir)) fs.mkdirSync(dir,{recursive:true}); }catch(e){}
      const file=path.join(dir,tenant+'.json');
      const rd=()=>{ try{ return JSON.parse(fs.readFileSync(file,'utf8'))||{}; }catch(e){ return {}; } };
      const wr=o=>{ const tmp=file+'.tmp'; fs.writeFileSync(tmp,JSON.stringify(o)); fs.renameSync(tmp,file); };
      if(req.method==='GET'){ sendJson(req,res,{...h,'Cache-Control':'private, no-cache'},JSON.stringify({days:rd()})); return; }
      if(req.method==='DELETE'){
        let d=''; try{ d=new URL(req.url,'http://x').searchParams.get('d')||''; }catch(e){}
        const o=rd(); if(/^\d{4}-\d{2}-\d{2}$/.test(d)&&o[d]){ delete o[d]; wr(o); }
        res.writeHead(200,h); res.end('{"ok":true}'); return;
      }
      if(req.method==='POST'){
        let body=''; req.on('data',c=>{ body+=c; if(body.length>600000) req.destroy(); });
        req.on('end',()=>{
          try{
            const d=JSON.parse(body||'{}');
            if(!d||!/^\d{4}-\d{2}-\d{2}$/.test(d.d)||!d.m||typeof d.m!=='object'){ res.writeHead(400,h); res.end('{"error":"Geçersiz özet"}'); return; }
            const o=rd(); o[d.d]=d;
            const ks=Object.keys(o).sort(); while(ks.length>31) delete o[ks.shift()];   // son 31 gün
            wr(o);
            res.writeHead(200,h); res.end('{"ok":true}');
          }catch(e){ res.writeHead(400,h); res.end('{"error":"Okunamadı"}'); }
        });
        return;
      }
      res.writeHead(405,h); res.end('{}');
    });
    return;
  }
  /* ── OKUNDU DURUMU (kullanıcıya bağlı, cihazlar arası) ── */
  if(req.url.split('?')[0]==='/api/seen'){
    requireAuth(req,res,()=>{
      const tenant=String((req.user&&req.user.tenant)||DEFAULT_TENANT).replace(/[^A-Za-z0-9_\-]/g,'');
      const sicil=String((req.user&&req.user.sicil)||'');
      const dir=path.join(DATA_DIR,'seen'); try{ if(!fs.existsSync(dir)) fs.mkdirSync(dir,{recursive:true}); }catch(e){}
      const fp=path.join(dir,tenant+'.json');
      let all={}; try{ all=JSON.parse(fs.readFileSync(fp,'utf8'))||{}; }catch(e){}
      const mine=all[sicil]||{msg:{},bell:0};
      if(req.method==='GET'){ res.writeHead(200,{...h,'Cache-Control':'no-store'}); res.end(JSON.stringify(mine)); return; }
      let body=''; req.on('data',c=>{ body+=c; if(body.length>300000) req.destroy(); });
      req.on('end',()=>{
        try{
          const d=JSON.parse(body||'{}');
          const msg=mine.msg||{};
          Object.keys(d.msg||{}).slice(0,3000).forEach(k=>{ const v=+d.msg[k]||0; if(v>(msg[k]||0)) msg[k]=v; });
          // 90 günden eski kayıtları at — dosya büyümesin
          const lim=Date.now()-90*86400000; Object.keys(msg).forEach(k=>{ if(msg[k]<lim) delete msg[k]; });
          mine.msg=msg; mine.bell=Math.max(+mine.bell||0,+d.bell||0); all[sicil]=mine;
          fs.writeFileSync(fp,JSON.stringify(all));
          res.writeHead(200,h); res.end('{"ok":true}');
        }catch(e){ res.writeHead(400,h); res.end('{"error":"hata"}'); }
      });
    }); return;
  }
  if(req.url==='/api/push/subscribe'&&req.method==='POST'){
    requireAuth(req,res,()=>{
      let body=''; req.on('data',c=>{ body+=c; if(body.length>200000) req.destroy(); });
      req.on('end',()=>{
        try{
          const d=JSON.parse(body||'{}');
          if(!d.sub||!d.sub.endpoint){ res.writeHead(400,h); res.end('{"error":"sub yok"}'); return; }
          const tenant=(req.user&&req.user.tenant)||DEFAULT_TENANT;
          const sicil=(req.user&&req.user.sicil)||'';
          const subs=readSubs();
          // Aynı cihaz (endpoint) başka bir kullanıcı adına kayıtlıysa sil — bildirim yalnız son giriş yapana gider
          const mine=devKey(tenant,sicil,d.sub.endpoint), pre=subKey(tenant,sicil);
          // Aynı cihaz başka kullanıcı adına kayıtlıysa sil; eski tek-cihaz kaydını da temizle
          Object.keys(subs).forEach(k=>{ const e=subs[k]; if(!e||!e.sub) return;
            if(e.sub.endpoint===d.sub.endpoint && k!==mine) delete subs[k];
            else if(k===pre) delete subs[k]; });
          // Kişi başı en fazla 6 cihaz — en eskisi düşer
          const own=Object.keys(subs).filter(k=>k.indexOf(pre+'|')===0 && k!==mine).sort((a,b)=>(subs[a].ts||0)-(subs[b].ts||0));
          while(own.length>=6){ delete subs[own.shift()]; }
          subs[mine]={sub:d.sub, sicil, rol:(req.user&&req.user.rol)||'', bolum:(req.user&&req.user.bolum)||'', bolumler:(req.user&&Array.isArray(req.user.bolumler))?req.user.bolumler:[], ad:(req.user&&(req.user.ad||''))+' '+((req.user&&req.user.soyad)||''), ts:Date.now()};
          writeSubs(subs);
          res.writeHead(200,h); res.end('{"ok":true}');
        }catch(e){ res.writeHead(400,h); res.end('{"error":"hata"}'); }
      });
    }); return;
  }
  if(req.url==='/api/push/unsubscribe'&&req.method==='POST'){
    requireAuth(req,res,()=>{
      const tenant=(req.user&&req.user.tenant)||DEFAULT_TENANT;
      const pre=subKey(tenant,(req.user&&req.user.sicil)||''), subs=readSubs();
      Object.keys(subs).forEach(k=>{ if(k===pre||k.indexOf(pre+'|')===0) delete subs[k]; }); writeSubs(subs);
      res.writeHead(200,h); res.end('{"ok":true}');
    }); return;
  }
  if(req.url==='/api/push/send'&&req.method==='POST'){
    requireAuth(req,res,()=>{
      let body=''; req.on('data',c=>{ body+=c; if(body.length>100000) req.destroy(); });
      req.on('end',async()=>{
        try{
          const d=JSON.parse(body||'{}');
          const tenant=(req.user&&req.user.tenant)||DEFAULT_TENANT;
          const r=await sendPush(tenant,
            {roles:d.roles||[], sicils:d.sicils||[], dept:d.dept||'', exclude:(req.user&&req.user.sicil)||''},
            {title:d.title||'MYD Takımhane', body:d.body||'', url:d.url||'/', tag:d.tag||('myd-'+Date.now()), urgent:!!d.urgent});
          res.writeHead(200,h); res.end(JSON.stringify(r));
        }catch(e){ res.writeHead(400,h); res.end('{"error":"hata"}'); }
      });
    }); return;
  }

  /* ── E-POSTA AYARLARI (korumalı) ── */
  /* ── E-POSTA AYARLARI (v240, şirket bazlı). Eski /api/email-config adresi de buraya yönlenir. ── */
  if((req.url.split('?')[0]==='/api/mail-settings'||req.url.split('?')[0]==='/api/email-config')&&req.method==='GET'){
    requireAuth(req,res,()=>{
      const tenant=(req.user&&req.user.tenant)||DEFAULT_TENANT;
      res.writeHead(200,h); res.end(JSON.stringify(mailPublic(req,tenant)));
    }); return;
  }
  if((req.url.split('?')[0]==='/api/mail-settings'||req.url.split('?')[0]==='/api/email-config')&&req.method==='POST'){
    requireAuth(req,res,()=>{
      if(!hasPerm(req,'email')){ res.writeHead(403,h); res.end(JSON.stringify({ok:false,error:'E-posta ayarlarını değiştirme yetkiniz yok'})); return; }
      let body=''; req.on('data',c=>{ body+=c; if(body.length>20000) req.destroy(); });
      req.on('end',()=>{
        try{
          const tenant=(req.user&&req.user.tenant)||DEFAULT_TENANT, b=JSON.parse(body||'{}'), c=readMailCfg(tenant);
          let freq=String(b.freq==null?'':b.freq).trim(); if(['','off','daily','weekly','monthly'].indexOf(freq)<0) throw new Error('Gönderim sıklığı geçersiz.');
          let day=String(b.day==null?'':b.day).trim(); const time=String(b.time||'').trim();
          if(b.freq==null&&day!=='') freq='weekly';          // eski istemci: yalnız gün gönderir → haftalık
          if(freq==='off') freq='';
          if(freq==='weekly'&&!/^[0-6]$/.test(day)) throw new Error('Haftalık gönderim için gün seçin.');
          if(freq!=='weekly') day='';
          if(time&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('Saat geçersiz (SS:DD).');
          const rt=String(b.replyTo||'').trim(); if(rt&&!mailList(rt,1).length) throw new Error('Yanıt adresi geçersiz.');
          /* Gönderici hesabı: host boş → şirket hesabı kaldırılır; şifre boş bırakılırsa kayıtlı şifre korunur */
          if(b.smtp&&typeof b.smtp==='object'){
            const m=b.smtp, host=String(m.host||'').trim().toLowerCase();
            if(!host){ delete c.smtp; }
            else{
              if(_badSmtpHost(host)) throw new Error('Sunucu adı geçersiz.');
              const port=parseInt(m.port)||465; if(SMTP_PORTS.indexOf(port)<0) throw new Error('Port 465, 587 veya 2525 olmalı.');
              const user=String(m.user||'').trim(); if(!user||user.length>200||/[\s<>"]/.test(user)) throw new Error('Kullanıcı (e-posta adresi) geçersiz.');
              if(!_EMAIL_RE.test(user)) throw new Error('Kullanıcı alanına gönderici e-posta adresini yazın.');
              const pass=String(m.pass||''), old=c.smtp||{};
              const sameAcct=old.host===host&&old.user===user;
              if(!pass&&!(sameAcct&&old.pass)) throw new Error('Şifre / uygulama şifresi girin.');
              c.smtp={host, port, user, fromName:String(m.fromName||'').replace(/["<>\r\n]/g,'').trim().slice(0,60), pass:pass?_enc(pass):old.pass, _upd:Date.now()};
            }
          }
          const n={genel:mailList(b.genel).join(', '), uretim:mailList(b.uretim).join(', '), nc:mailList(b.nc).join(', '), replyTo:mailList(rt,1)[0]||'', freq:freq||'off', day, time:time||'08:00'};
          if(freq&&!(n.genel||n.uretim||n.nc)) throw new Error('Otomatik gönderim için en az bir alıcı girin.');
          const changedSched=(mailFreq(c)!==freq)||(String(c.day==null?'':c.day)!==n.day)||(c.time!==n.time);
          Object.assign(c,n,{_set:true,_upd:Date.now(),_by:String((req.user&&req.user.ad)||(req.user&&req.user.sicil)||'')});
          if(changedSched){ const N=_trNow(); if(_dueToday(c,N)&&N.hm>=n.time) c.skipDate=N.date; else if(c.skipDate===N.date) delete c.skipDate; }   // bugünün geçmiş saatine kurulduysa bugün göndermez; ileri bir saate alınırsa bugün gider
          writeMailCfg(tenant,c);
          res.writeHead(200,h); res.end(JSON.stringify(mailPublic(req,tenant)));
        }catch(e){ res.writeHead(400,h); res.end(JSON.stringify({ok:false,error:e.message})); }
      });
    }); return;
  }
  if(req.url.split('?')[0]==='/api/mail/test'&&req.method==='POST'){
    requireAuth(req,res,()=>{
      if(!hasPerm(req,'email')){ res.writeHead(403,h); res.end(JSON.stringify({ok:false,error:'Yetki yok'})); return; }
      let body=''; req.on('data',c=>{ body+=c; if(body.length>4000) req.destroy(); });
      req.on('end',async()=>{
        try{
          const tenant=(req.user&&req.user.tenant)||DEFAULT_TENANT, b=JSON.parse(body||'{}'), c=readMailCfg(tenant);
          const to=mailList(b.to,5).length?mailList(b.to,5):mailList([c.replyTo,c.genel].join(','),1);
          if(!to.length) throw new Error('Test için bir e-posta adresi girin.');
          const N=_trNow(), nm=_tenantName(tenant)||tenant, r=mailRoute(tenant);
          const html='<div style="font-family:Segoe UI,Arial,sans-serif;color:#0f172a;max-width:560px"><h2 style="margin:0 0 6px;font-size:17px">✓ E-posta bağlantısı çalışıyor</h2>'
            +'<p style="font-size:13px;color:#334155;margin:0 0 10px">'+nm.replace(/</g,'&lt;')+' için MYD Takımhane raporları bu hesaptan gönderilecek.</p>'
            +'<p style="font-size:12px;color:#64748b;margin:0">Gönderen: '+String(r?r.user:'').replace(/</g,'&lt;')+' · '+N.date.split('-').reverse().join('.')+' '+N.hm+'</p></div>';
          const sent=await mailSend(tenant,to,'MYD Takımhane · Test e-postası',html);
          res.writeHead(200,h); res.end(JSON.stringify({ok:true,to:sent}));
        }catch(e){ res.writeHead(500,h); res.end(JSON.stringify({ok:false,error:_mailErr(e)})); }
      });
    }); return;
  }

  /* ── PERFORMANS RAPORU (v244): sunucuda hazırlanır — Outlook uyumlu gövde + PDF eki. ── */
  /* ── v245: OEE raporu (sunucuda, PDF ekli) ── */
  if(req.url.split('?')[0]==='/api/oee2/report/send'&&req.method==='POST'){
    requireAuth(req,res,()=>{
      const tenant=String((req.user&&req.user.tenant)||DEFAULT_TENANT).replace(/[^A-Za-z0-9_-]/g,'');
      if(!hasPerm(req,'oee',readData(tenant))){ res.writeHead(403,h); res.end('{"ok":false,"error":"Yetki yok"}'); return; }
      let body=''; req.on('data',c=>{ body+=c; if(body.length>8000) req.destroy(); });
      req.on('end',async()=>{
        try{
          const b=JSON.parse(body||'{}'), iso=/^\d{4}-\d\d-\d\d$/;
          if(!iso.test(b.from||'')||!iso.test(b.to||'')) throw new Error('Tarih aralığı geçersiz.');
          const to=mailList(b.recipients); if(!to.length) throw new Error('Alıcı yok');
          const t0=Date.now(); const sent=await sendOeeReport(tenant,to,{from:b.from<=b.to?b.from:b.to,to:b.from<=b.to?b.to:b.from,grp:String(b.grp||'').slice(0,80),mk:String(b.mk||'').slice(0,40)});
          _mailLog(tenant,{ad:'OEE · elle',rep:'oee',n:to.length,ok:true});
          res.writeHead(200,h); res.end(JSON.stringify({ok:true,to:sent,ms:Date.now()-t0}));
        }catch(e){ console.error('[OEE rapor]',e.message); res.writeHead(500,h); res.end(JSON.stringify({ok:false,error:_mailErr(e)})); }
      });
    }); return;
  }
  if(req.url.split('?')[0]==='/api/oee2/report/pdf'&&req.method==='GET'){
    requireAuth(req,res,async()=>{
      try{
        const tenant=String((req.user&&req.user.tenant)||DEFAULT_TENANT).replace(/[^A-Za-z0-9_-]/g,'');
        if(!hasPerm(req,'oee',readData(tenant))){ res.writeHead(403,h); res.end('{"ok":false,"error":"Yetki yok"}'); return; }
        if(!RAPOR||!RAPOR.hasPdf()) throw new Error('Sunucuda PDF desteği yok');
        const q=new URL(req.url,'http://x').searchParams, iso=/^\d{4}-\d\d-\d\d$/; let f=q.get('from')||'', t=q.get('to')||'';
        if(!iso.test(f)||!iso.test(t)) throw new Error('Tarih aralığı geçersiz.'); if(f>t){ const x=f; f=t; t=x; }
        const R=_oeeCompute(tenant,{from:f,to:t,grp:q.get('grp')||'',mk:q.get('mk')||''});
        const buf=await RAPOR.oeePdf(R,{company:_tenantName(tenant),logo:_repLogo()});
        res.writeHead(200,{'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="'+encodeURIComponent(RAPOR.oeeFileName(R))+'"','Cache-Control':'no-store'}); res.end(buf);
      }catch(e){ res.writeHead(500,h); res.end(JSON.stringify({ok:false,error:e.message})); }
    }); return;
  }
  /* ── v245: rol bazlı rapor abonelikleri ── */
  if(req.url.split('?')[0]==='/api/mail/subs'&&req.method==='POST'){
    requireAuth(req,res,()=>{
      if(!hasPerm(req,'email')){ res.writeHead(403,h); res.end(JSON.stringify({ok:false,error:'E-posta ayarlarını değiştirme yetkiniz yok'})); return; }
      let body=''; req.on('data',c=>{ body+=c; if(body.length>60000) req.destroy(); });
      req.on('end',()=>{
        try{ const tenant=(req.user&&req.user.tenant)||DEFAULT_TENANT, b=JSON.parse(body||'{}'), c=readMailCfg(tenant);
          c.subs=_cleanSubs(b.subs,c.subs); writeMailCfg(tenant,c);
          res.writeHead(200,h); res.end(JSON.stringify(mailPublic(req,tenant)));
        }catch(e){ res.writeHead(400,h); res.end(JSON.stringify({ok:false,error:e.message})); }
      });
    }); return;
  }
  if(req.url.split('?')[0]==='/api/mail/subs/run'&&req.method==='POST'){
    requireAuth(req,res,()=>{
      if(!hasPerm(req,'email')){ res.writeHead(403,h); res.end(JSON.stringify({ok:false,error:'Yetki yok'})); return; }
      let body=''; req.on('data',c=>{ body+=c; if(body.length>4000) req.destroy(); });
      req.on('end',async()=>{
        try{ const tenant=(req.user&&req.user.tenant)||DEFAULT_TENANT, b=JSON.parse(body||'{}'), c=readMailCfg(tenant);
          const s0=(c.subs||[]).find(x=>x.id===b.id); if(!s0) throw new Error('Abonelik bulunamadı (önce kaydedin).');
          const r=await runSub(tenant,s0,false);
          res.writeHead(200,h); res.end(JSON.stringify({ok:true,to:r.to,sent:r.sent}));
        }catch(e){ res.writeHead(500,h); res.end(JSON.stringify({ok:false,error:_mailErr(e)})); }
      });
    }); return;
  }
  if(req.url.split('?')[0]==='/api/report/send'&&req.method==='POST'){
    requireAuth(req,res,()=>{
      let body=''; req.on('data',c=>{ body+=c; if(body.length>20000) req.destroy(); });
      req.on('end',async()=>{
        try{
          const tenant=(req.user&&req.user.tenant)||DEFAULT_TENANT, b=JSON.parse(body||'{}'), c=readMailCfg(tenant);
          const type=['genel','uretim','nc'].indexOf(b.type)>=0?b.type:'genel';
          let to=mailList(b.recipients); if(!to.length) to=mailList(c[type]||c.genel);
          if(!to.length) throw new Error('Alıcı yok: Ayarlar → E-posta bölümünden alıcı ekleyin.');
          const sent=await sendPerfReport(tenant,to,{type,from:+b.from||0,to:+b.to||Date.now(),dept:String(b.dept||'').slice(0,80)});
          _mailLog(tenant,{ad:'Performans · elle',rep:'perf',n:to.length,ok:true});
          res.writeHead(200,h); res.end(JSON.stringify({ok:true,to:sent}));
        }catch(e){ console.error('[Rapor]',e.message); res.writeHead(500,h); res.end(JSON.stringify({ok:false,error:_mailErr(e)})); }
      });
    }); return;
  }
  if(req.url.split('?')[0]==='/api/report/pdf'&&req.method==='GET'){
    requireAuth(req,res,async()=>{
      try{
        if(!RAPOR||!RAPOR.hasPdf()) throw new Error('Sunucuda PDF desteği yok');
        const tenant=(req.user&&req.user.tenant)||DEFAULT_TENANT, q=new URL(req.url,'http://x').searchParams;
        const R=RAPOR.computeFull(readData(tenant),{type:q.get('type')||'genel',from:+q.get('from')||0,to:+q.get('to')||Date.now(),dept:q.get('dept')||''});
        const buf=await RAPOR.pdf(R,{company:_tenantName(tenant),logo:_repLogo()});
        res.writeHead(200,{'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="'+RAPOR.fileName(R)+'"','Cache-Control':'no-store'}); res.end(buf);
      }catch(e){ res.writeHead(500,h); res.end(JSON.stringify({ok:false,error:e.message})); }
    }); return;
  }

  /* ── RAPOR E-POSTASI (korumalı, şirket bazlı). Alıcı verilmezse şirketin kayıtlı alıcıları kullanılır. ── */
  if(req.url.split('?')[0]==='/api/send-report'&&req.method==='POST'){
    requireAuth(req,res,()=>{
      let body=''; req.on('data',c=>{ body+=c; if(body.length>5*1024*1024) req.destroy(); });
      req.on('end',async()=>{
        try{
          const tenant=(req.user&&req.user.tenant)||DEFAULT_TENANT, b=JSON.parse(body||'{}'), c=readMailCfg(tenant);
          const type=['genel','uretim','nc'].indexOf(b.type)>=0?b.type:'genel';
          let to=mailList(b.to); if(!to.length) to=mailList(c[type]||c.genel);
          if(!to.length) throw new Error('Alıcı yok: Ayarlar → E-posta bölümünden alıcı ekleyin.');
          const html=String(b.html||'').replace(/<script[\s\S]*?<\/script>/gi,'').replace(/ on\w+="[^"]*"/gi,'');
          const sent=await mailSend(tenant,to,String(b.subject||'Rapor').slice(0,180),html);
          res.writeHead(200,h); res.end(JSON.stringify({ok:true,to:sent}));
        }catch(e){
          console.error('[E-posta Hata]',e.message);
          res.writeHead(500,h); res.end(JSON.stringify({ok:false,error:_mailErr(e)}));
        }
      });
    }); return;
  }

  /* ── OPEX paneli: yalnız oturumu ve 'opex' yetkisi olana verilir ── */
  if(req.url.split('?')[0]==='/api/opex'&&req.method==='GET'){
    requireAuth(req,res,()=>{
      const tenant=String((req.user&&req.user.tenant)||DEFAULT_TENANT).replace(/[^A-Za-z0-9_-]/g,'');
      if(!hasPerm(req,'opex',readData(tenant))){ res.writeHead(403,{'Content-Type':'text/html; charset=utf-8'}); res.end('<p style="font-family:sans-serif;padding:20px">Bu ekran için yetkiniz yok.</p>'); return; }
      const fp=path.join(DIR,'opex-panel.html'); let st; try{ st=fs.statSync(fp); }catch(e){ res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8'}); res.end('OPEX paneli sunucuda yok (opex-panel.html)'); return; }
      const tag='"opex-'+st.mtimeMs.toString(36)+'-'+st.size.toString(36)+'"';
      const hd={'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-cache','ETag':tag,'Vary':'Accept-Encoding','X-Frame-Options':'SAMEORIGIN','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'};
      if(req.headers['if-none-match']===tag){ res.writeHead(304,hd); res.end(); return; }
      // ~1 MB panel bir kez gzip'lenir (~300 KB) ve bellekte tutulur
      if(!global._opexGz||global._opexGz.tag!==tag){ try{ global._opexGz={tag:tag,buf:require('zlib').gzipSync(fs.readFileSync(fp),{level:9})}; }catch(e){ global._opexGz=null; } }
      if(global._opexGz&&/\bgzip\b/.test(req.headers['accept-encoding']||'')){ hd['Content-Encoding']='gzip'; res.writeHead(200,hd); res.end(global._opexGz.buf); return; }
      res.writeHead(200,hd); fs.createReadStream(fp).pipe(res);
    }); return;
  }
  /* panel dosyasına doğrudan erişim kapalı */
  if(req.url.split('?')[0].toLowerCase()==='/opex-panel.html'){ res.writeHead(403); res.end('Forbidden'); return; }

  /* ── STATİK DOSYALAR ── */
  /* v249: dosyalar yalnızca okunabilir — PUT/DELETE/TRACE vb. reddedilir (güvenlik taramalarında açık sayılıyordu) */
  if(req.method!=='GET'&&req.method!=='HEAD'){ res.writeHead(405,{'Allow':'GET, HEAD','Content-Type':'text/plain; charset=utf-8',...securityHeaders()}); res.end('Method Not Allowed'); return; }
  let f=req.url.split('?')[0].split('#')[0];
  if(f==='/'||f==='') f='/index.html';
  let fdec; try{ fdec=decodeURIComponent(f); }catch(e){ res.writeHead(400); res.end(); return; }
  let fp=path.normalize(path.join(DIR,fdec));
  const rel=path.relative(DIR,fp).replace(/\\/g,'/');
  const base=path.basename(rel).toLowerCase(), ext=path.extname(base);
  // izinli: kök klasördeki tarayıcı dosyaları + .well-known; geri kalan her şey 404
  const okExt=['.html','.js','.css','.png','.jpg','.jpeg','.svg','.ico','.webp','.webmanifest','.json','.woff','.woff2','.xlsx','.txt','.xml'];
  const blocked = rel.startsWith('..') || path.isAbsolute(rel) || rel.split('/').some(p=>p.startsWith('.')&&p!=='.well-known')
    || (rel.indexOf('/')>=0 && !rel.startsWith('.well-known/'))
    || ['server.js','package.json','package-lock.json','opex-panel.html','rapor.js'].indexOf(base)>=0
    || (ext==='.json' && ['manifest.json','version.json','assetlinks.json'].indexOf(base)<0)
    || okExt.indexOf(ext)<0
    || (PERSISTENT===false && /^(tenants|yedekler|silinenler|fotolar|audit|oee2?|seen|opex)$/i.test(rel.split('/')[0]));
  if(blocked){ res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8',...securityHeaders()}); res.end('Bulunamadı'); return; }
  /* v247 — bant genişliği: dosyalar bir kez sıkıştırılıp bellekte tutulur (app.js 940 KB → ~270 KB),
     ETag ile değişmeyen dosya tekrar gönderilmez (304, gövdesiz). Eskiden her açılışta ~2,5 MB sıkıştırmasız iniyordu. */
  fs.stat(fp,(e,st)=>{
    if(e||!st.isFile()){ res.writeHead(404); res.end('Bulunamadı'); return; }
    const extraH = f==='/yonetim.html' ? {'X-Robots-Tag':'noindex, nofollow, noarchive','X-Frame-Options':'DENY'} : {};
    const fext=path.extname(fp).toLowerCase(), etag='"'+st.size.toString(36)+'-'+Math.floor(st.mtimeMs).toString(36)+'"';
    const img=['.png','.jpg','.jpeg','.webp','.ico','.svg','.woff','.woff2'].indexOf(fext)>=0;
    const hd={...corsHeaders(req.headers.origin),...extraH,'Content-Type':MIME[fext]||'application/octet-stream','ETag':etag,
      'Cache-Control': base==='version.json'?'no-store':(img?'public, max-age=604800':'no-cache'),'Vary':'Origin, Accept-Encoding'};
    if(base!=='version.json'&&req.headers['if-none-match']===etag){ res.writeHead(304,{'ETag':etag,'Cache-Control':hd['Cache-Control'],'Vary':'Origin, Accept-Encoding'}); res.end(); return; }
    const gzOk=/\bgzip\b/.test(req.headers['accept-encoding']||'')&&['.html','.js','.css','.json','.webmanifest','.svg','.txt'].indexOf(fext)>=0&&st.size>1024;
    const C=global._stCache||(global._stCache=new Map()), k=fp, hit=C.get(k);
    const send=(ent)=>{ if(gzOk&&ent.gz){ res.writeHead(200,{...hd,'Content-Encoding':'gzip','Content-Length':ent.gz.length}); res.end(ent.gz); }
      else { res.writeHead(200,{...hd,'Content-Length':ent.raw.length}); res.end(ent.raw); } };
    if(hit&&hit.etag===etag) return send(hit);
    fs.readFile(fp,(e2,data)=>{
      if(e2){ res.writeHead(404); res.end('Bulunamadı'); return; }
      let gz=null; if(['.html','.js','.css','.json','.webmanifest','.svg','.txt'].indexOf(fext)>=0&&data.length>1024){ try{ gz=zlib.gzipSync(data,{level:9}); }catch(x){} }
      const ent={etag,raw:data,gz}; if(data.length<4*1048576) C.set(k,ent); send(ent);
    });
  });
});

/* Node varsayılanı 5 sn; Render vekili bağlantıyı daha uzun tutar, kapanan
   bağlantıya gelen istek 502 olur. Süreler vekilden uzun tutulur. */
/* ── Bir kerelik kurtarma: yanlışlıkla silinen HMS şirketi (giriş kodu HMS-986S-JK) ──
   Şirket kaydı yoksa son günlük yedekten aynı giriş koduyla geri yüklenir. */
(function hmsKurtarma(){
  try{
    const ACC='HMS-986S-JK', codes=readCodes();
    if(Object.keys(codes).some(k=>codes[k]&&(k===ACC||codes[k].access===ACC))) return;
    const dirs=fs.existsSync(BACKUP_DIR)?fs.readdirSync(BACKUP_DIR).filter(n=>/^HMS/i.test(n)):[];
    const cand=[...new Set([ACC,'HMS'].concat(dirs))];
    for(const t of cand){
      if(codes[t]) continue;
      const r=restoreTenant(t,{name:'HMS MAKİNA', access: t===ACC?undefined:ACC});
      if(r.ok){ console.log('[Kurtarma] '+t+' geri yüklendi — '+r.from+', '+r.reqs+' talep · giriş kodu '+r.access); return; }
    }
    console.warn('[Kurtarma] HMS için yedek bulunamadı. Aranan: '+cand.join(', '));
  }catch(e){ console.error('[Kurtarma] '+e.message); }
})();
try{ console.log('[bellek] heap sınırı '+Math.round(require('v8').getHeapStatistics().heap_size_limit/1048576)+' MB'); }catch(e){}
server.keepAliveTimeout=120000;
server.headersTimeout=125000;
/* Beklenmeyen bir hata tüm sunucuyu düşürmesin — kayda düşülür */
process.on('uncaughtException', e=>console.error('[HATA] yakalanmadı:', e&&e.stack||e));
process.on('unhandledRejection', e=>console.error('[HATA] söz reddi:', e&&e.stack||e));
server.listen(PORT,()=>{
  const os=require('os');
  const ips=[].concat(...Object.values(os.networkInterfaces())).filter(i=>i.family==='IPv4'&&!i.internal).map(i=>i.address);
  console.log('═══════════════════════════════════════════');
  console.log(' MYD Takımhane — Güvenli Sunucu');
  console.log(' Bu bilgisayarda:    http://localhost:'+PORT);
  ips.forEach(ip=>console.log(' Ağdaki cihazlardan: http://'+ip+':'+PORT));
  console.log(' Güvenlik: '+(securityReady?'✓ JWT + bcrypt aktif':'⚠ Modüller eksik'));
  console.log('═══════════════════════════════════════════');
});
