/* ============ CONFIG & STATE ============ */
const STAGES = [
  {key:'acildi',   short:'Talep',     label:'Talep Açıldı',                  owner:'Üretim',      color:'#4ea3ff'},
  {key:'toplama',  short:'ERP Çıkışı', label:'ERP Çıkışı',                 owner:'Takımhane',   color:'#ffb020'},
  {key:'hazirlama',short:'Takım Bağlama', label:'Takım Bağlama · Tutucu Montajı', owner:'İş Hazırlama', color:'#a78bfa'},
  {key:'hazir',    short:'Balans',     label:'Boy Alma / Balans',                 owner:'Takımhane',   color:'#22c2a6'},
  {key:'teslim',   short:'Teslim',    label:'Tezgaha Teslim Edildi',         owner:'Tamamlandı',  color:'#37d67a'},
];
window.STAGES=STAGES;
const ADVANCE_LABELS = ['ERP Çıkışına Al','Takım Bağlamaya Ver','Boy Alma / Balansla','Tezgaha Teslim Et','Tamamlandı'];
window.ADVANCE_LABELS=ADVANCE_LABELS;

const DEFAULT_CONFIG = {
  departments:[
    {name:'Küçük Yatay İşlem', machines:['Mori NHX-4000','Doosan DNM-650']},
    {name:'Büyük Yatay İşlem', machines:['Mazak HCN-5000','Makino a51']},
    {name:'Küçük 5 Eksen',     machines:['DMG DMU-50']},
    {name:'Büyük 5 Eksen',     machines:['Hermle C42']},
  ],
  holders:['HSK-A63','HSK-A63 ER32','HSK-A100','BT40','BT50','SK40','ER25 Pens Kovan','ER32 Pens Kovan','Tap Holder','Weldon Ø12','Weldon Ø16'],
  personnel:[],
  escalation:{warnH:2, escH:4},
  catalog:[]
};
const DEFAULT_ADMIN={sicil:'admin', ad:'Sistem', soyad:'Yöneticisi', rol:'Yönetici', pin:'1234'};

let store = { reqs:[], seq:1, cards:[], cardSeq:1, config:JSON.parse(JSON.stringify(DEFAULT_CONFIG)), cfgUpd:0 };
let role = 'uretim';
let bc=null; try{ bc=new BroadcastChannel('takimhane_v2'); }catch(e){}
const LS='takimhane_store_v2';
let SERVER_MODE = (location.protocol==='http:'||location.protocol==='https:');
const APP_VERSION = '2026.06.20-249'; // her yeni yayında bunu ve version.json'u birlikte artır
function canLS(){ try{ localStorage.setItem('__t','1'); localStorage.removeItem('__t'); return true;}catch(e){return false;} }
const HAS_LS=canLS();

function load(){ if(HAS_LS){ try{ const s=JSON.parse(localStorage.getItem(LS));
    const _tc=(function(){ try{ return (localStorage.getItem('hms_tenant')||'').toUpperCase(); }catch(e){ return ''; } })();
    if(s && _tc && s._tenant && String(s._tenant).toUpperCase()!==_tc){ try{ localStorage.removeItem(LS); }catch(e){} return; }
    // Eski sürümlerden kalmış demo verisi varsa temizle, yükleme
    if(s && String(s._tenant||'').toUpperCase()==='DEMO'){ try{ localStorage.removeItem(LS); }catch(e){} return; }
    if(s&&s.reqs){ try{ _ensureKeys(s.reqs); s.reqs=_dedupeReqs(s.reqs).list; }catch(e){}
      store=Object.assign({config:JSON.parse(JSON.stringify(DEFAULT_CONFIG)),cfgUpd:0},s); if(!store.config) store.config=JSON.parse(JSON.stringify(DEFAULT_CONFIG)); if(!store.cards) store.cards=[]; if(!store.cardSeq) store.cardSeq=1; if(!store.config.catalog) store.config.catalog=[]; if(!store.config.escalation) store.config.escalation={warnH:2,escH:4}; } }catch(e){} } }
let _lastLocalSave=0;
function _markOutbox(){
  if(!SERVER_MODE||!currentUser) return;
  var lim=now()-5000, me=String((currentUser&&currentUser.sicil)||'');
  (store.reqs||[]).forEach(function(r){ if(!r||(r._upd||0)<lim) return;
    if(r._srvMerged&&r._srvMerged>=(r._upd||0)) return;   // sunucudan yeni geldi, bizim değişikliğimiz değil
    outboxAdd(r); });
}
function save(broadcast=true){
  try{ _markOutbox(); }catch(e){}
  _lastLocalSave=Date.now();
  // Demo verisi hiçbir koşulda kalıcı olmaz — gerçek şirkete sızmasın
  if(typeof DEMO_MODE!=='undefined' && DEMO_MODE){ try{ renderAll(); }catch(e){} return; }
  if(tenantCode) store._tenant=tenantCode;
  if(HAS_LS){ try{ localStorage.setItem(LS, JSON.stringify(store)); }catch(e){} }
  if(broadcast && bc){ try{ bc.postMessage({type:'sync', store}); }catch(e){} }
  if(broadcast && SERVER_MODE){ serverSave(); return; }
  if(broadcast && fileSync.handle){ fileSync.write(); }
  if(broadcast && folderHandle){ syncWriteFolder(); }
}
if(bc){ bc.onmessage=(e)=>{ if(e.data&&e.data.type==='sync'){ mergeStore(e.data.store); renderAllSoft(); } }; }

/* ============ TEMA & DİL ============ */


/* ── APARAT + ZAMAN KİSİTLAMASI ── */
function updateAparatUI(){
  const chk=document.getElementById('f_aparat'); if(!chk) return;
  const ie=document.getElementById('f_isemri'), opWrap=document.getElementById('f_op_wrap');
  if(chk.checked){ ie.value=''; ie.disabled=true; ie.placeholder='Aparat'; if(opWrap) opWrap.style.opacity='0.4'; }
  else { ie.disabled=false; ie.placeholder='örn. 248130'; if(opWrap) opWrap.style.opacity='1'; }
}
function updateNcAparatUI(){
  const chk=document.getElementById('nc_aparat'); if(!chk) return;
  const ie=document.getElementById('nc_isemri'), opWrap=document.getElementById('nc_op_wrap');
  if(chk.checked){ ie.value=''; ie.disabled=true; ie.placeholder='Aparat'; if(opWrap) opWrap.style.opacity='0.4'; }
  else { ie.disabled=false; ie.placeholder='örn. 248130'; if(opWrap) opWrap.style.opacity='1'; }
}
function _zamanCore(el, warnId){
  const warn=document.getElementById(warnId);
  if(!el||!el.value){ if(warn) warn.style.display='none'; return true; }
  const sel=new Date(el.value).getTime(), now=Date.now(), max3=now+3*24*3600000;
  if(sel<now){ if(warn){warn.textContent='⛔ Geçmiş tarih seçilemez. Lütfen ilerleyen bir zaman seçin.';warn.style.color='var(--red)';warn.style.display='block';} el.setCustomValidity('Geçmiş tarih'); return false; }
  if(sel>max3){ if(warn){warn.textContent='⚠ 3 günden ilerisini seçtiniz — emin misiniz?';warn.style.color='var(--amber)';warn.style.display='block';} el.setCustomValidity(''); return true; }
  if(warn) warn.style.display='none'; el.setCustomValidity(''); return true;
}
function validateZaman(el){ return _zamanCore(el,'f_zaman_warn'); }
function validateNcZaman(el){ return _zamanCore(el,'nc_zaman_warn'); }

/* ── ZAMAN KONTROL MODALI ── */
function zamanCheck(gerekliZaman, onOk){
  if(!gerekliZaman){ onOk(); return; }
  const sel=new Date(gerekliZaman).getTime(), now=Date.now();
  const diff=sel-now, h24=24*3600000, h72=72*3600000;
  if(diff<0){
    showZamanModal({
      ikon:'⛔', renk:'#ef4444', baslik:'Geçmiş Tarih Seçildi',
      mesaj:'Geçmişe yönelik talep oluşturulamaz. Lütfen ilerleyen bir zaman seçin.',
      devamBtn:null, iptalBtn:'Tamam'
    }, null, null);
    return;
  }
  if(diff<h24){
    showZamanModal({
      ikon:'⚠', renk:'#f59e0b', baslik:'Süre Çok Kısa',
      mesaj:'Seçilen zaman <b>24 saatten az</b> kalmış.<br><br>Takımhanenin minimum hazırlık süresi <b>24 saattir</b>. Bu kadar kısa sürede tamamlanamayabilir.<br><br>Yine de devam etmek istiyor musunuz?',
      devamBtn:'Yine de Gönder', iptalBtn:'İptal'
    }, onOk, null);
    return;
  }
  if(diff>h72){
    showZamanModal({
      ikon:'ℹ️', renk:'#3b82f6', baslik:'3 Günden İleri Tarih',
      mesaj:'Seçilen zaman <b>3 günden daha ileri</b> bir tarih.<br><br>Bu tarihte takım hazır olması gerekiyor mu? Emin iseniz devam edebilirsiniz.',
      devamBtn:'Evet, Devam Et', iptalBtn:'İptal'
    }, onOk, null);
    return;
  }
  onOk();
}
function showZamanModal(cfg, onDevam, onIptal){
  let dlg=document.getElementById('zamanDlg');
  if(!dlg){ dlg=document.createElement('div'); dlg.id='zamanDlg';
    dlg.style.cssText='display:none;position:fixed;inset:0;background:rgba(0,0,0,.72);z-index:9999;align-items:center;justify-content:center;padding:20px';
    document.body.appendChild(dlg); }
  dlg.innerHTML=`<div style="background:var(--panel);border:1px solid var(--line2);border-radius:14px;padding:28px;max-width:400px;width:100%;box-shadow:0 20px 50px rgba(0,0,0,.4);text-align:center">
    <div style="font-size:42px;margin-bottom:12px">${cfg.ikon}</div>
    <div style="font-size:17px;font-weight:700;color:${cfg.renk};margin-bottom:12px">${cfg.baslik}</div>
    <div style="font-size:13px;color:var(--ink-dim);line-height:1.65;margin-bottom:22px">${cfg.mesaj}</div>
    <div style="display:flex;gap:10px;justify-content:center">
      ${cfg.devamBtn?`<button onclick="document.getElementById('zamanDlg').style.display='none'; window._zamanOk&&window._zamanOk();" style="padding:12px 22px;background:${cfg.renk};color:#fff;border:none;border-radius:9px;font-size:14px;font-weight:600;cursor:pointer">${cfg.devamBtn}</button>`:''}
      <button onclick="document.getElementById('zamanDlg').style.display='none'; window._zamanIptal&&window._zamanIptal();" style="padding:12px 22px;background:var(--bg);border:1px solid var(--line2);border-radius:9px;font-size:14px;color:var(--ink);cursor:pointer">${cfg.iptalBtn}</button>
    </div>
  </div>`;
  window._zamanOk=onDevam; window._zamanIptal=onIptal;
  dlg.style.display='flex';
}
function countdownLabel(ts){
  if(!ts) return null;
  const diff=new Date(ts).getTime()-Date.now();
  const abs=Math.abs(diff), over=diff<0;
  const h=Math.floor(abs/3600000), m=Math.floor((abs%3600000)/60000);
  const d=Math.floor(h/24), rh=h%24;
  if(h>=48) return (over?'-':'')+d+'g '+(rh?rh+'sa':'');
  if(h>=1) return (over?'-':'')+h+'sa '+m+'dk';
  return (over?'-':'')+m+'dk';
}
function countdownColor(ts){
  if(!ts) return '';
  const diff=new Date(ts).getTime()-Date.now();
  if(diff<0) return 'color:#ef4444;font-weight:700';
  if(diff<3600000) return 'color:#ef4444';
  if(diff<4*3600000) return 'color:#f59e0b';
  return 'color:var(--teal)';
}


/* ── FİLTRE SİSTEMİ ── */
var FILT={oncelik:null,durum:null};
function setFilt(key,val,btnId){
  G_FILT[key]=G_FILT[key]===val?null:val;
  document.querySelectorAll('.fchip').forEach(b=>b.classList.remove('active'));
  if(G_FILT[key]!==null){ const b=document.getElementById(btnId); if(b) b.classList.add('active'); }
  renderAll();
}
function applyFilt(list){
  return list.filter(r=>{
    if(G_FILT.oncelik&&r.oncelik!==G_FILT.oncelik) return false;
    if(G_FILT.durum==='beklemede'&&!isHeld(r)) return false;
    if(G_FILT.durum==='hazir'&&r.stage!==3) return false;
    if(G_FILT.durum==='acildi'&&r.stage!==0) return false;
    return true;
  });
}
function filtChipsHTML(prefix){
  return `<div class="fchips">
    <span style="font-size:11px;color:var(--ink-dim)">Filtre:</span>
    <button id="${prefix}_facil" class="fchip fc-acil" onclick="setFilt('oncelik','Acil','${prefix}_facil')">🟠 Acil</button>
    <button id="${prefix}_fkritik" class="fchip fc-kritik" onclick="setFilt('oncelik','Kritik','${prefix}_fkritik')">🔴 Kritik</button>
    <button id="${prefix}_fbek" class="fchip" onclick="setFilt('durum','beklemede','${prefix}_fbek')">⏸ Beklemede</button>
    <button id="${prefix}_fhaz" class="fchip" onclick="setFilt('durum','hazir','${prefix}_fhaz')">✅ Boy Alma / Balans</button>
  </div>`;
}

function updateLastBadge(){
  const hb=document.getElementById('hdrLastUpdate');
  const floating=document.getElementById('lastUpdateBadge'); if(floating) floating.style.display='none';
  if(!hb) return;
  if(!store.reqs||!store.reqs.length){ hb.style.display='none'; return; }
  const timestamps=store.reqs.map(r=>r._upd||r.createdAt||0).filter(v=>v>0);
  const last=timestamps.length?Math.max(...timestamps):0;
  const d=last?new Date(last):new Date();
  const diff=Date.now()-last;
  let zaman;
  if(!last||diff<0) zaman='Bilinmiyor';
  else if(diff<60000) zaman='Az önce';
  else if(diff<3600000) zaman=Math.floor(diff/60000)+' dk önce';
  else zaman=d.toLocaleDateString('tr-TR',{day:'2-digit',month:'short'})+' · '+d.toLocaleTimeString('tr-TR',{hour:'2-digit',minute:'2-digit'});
  hb.innerHTML=
    '<div style="font-size:8.5px;font-weight:700;letter-spacing:.7px;text-transform:uppercase;color:rgba(255,255,255,.45)">'+(lang==='en'?'Last Update':'Son Güncelleme')+'</div>'+
    '<div style="font-size:11px;font-weight:600;color:rgba(255,255,255,.82);font-family:var(--mono)">'+zaman+'</div>';
  hb.style.display='block';
}

/* Güvenli localStorage wrapper (kurumsal politika/private mod için) */
const safeStorage={
  get(k){try{return localStorage.getItem(k);}catch{return null;}},
  set(k,v){try{localStorage.setItem(k,v);}catch{}},
  remove(k){try{localStorage.removeItem(k);}catch{}}
};
let lang=safeStorage.get('hms_lang')||'tr';
const I18N={
tr:{
  'nav.uretim':'Üretim','nav.takimhane':'Takımhane','nav.nc':'NC Mühendislik',
  'nav.bolumler':'Bölüm Takibi','nav.kpi':'Performans','nav.arsiv':'Arşiv','nav.yardim':'ℹ️ Uygulama Hakkında',
  'btn.refresh':'Yenile','btn.install':'Yükle','btn.settings':'⚙ Ayarlar',
  'btn.talep':'⚙ Talebi Takımhaneye Düşür','btn.guncelle':'✓ Güncelle',
  'btn.addTool':'+ Takım Ekle',
  'form.isemri':'İş Emri No','form.isemri.hint':'(6 haneli sayı)',
  'form.tezgah':'Tezgah','form.op':'Operasyon','form.oncelik':'Öncelik',
  'form.zaman':'Gerekli Zaman','form.not':'Not','form.tools':'Kesici Takımlar',
  'form.olcum':'Ölçüm Ekipmanları','form.fixtur':'Fikstürler',
  'form.tutucu':'HMS Kod / Tutucu','form.boy':'Boy (mm)',
  'hint.optional':'(isteğe bağlı)',
  'nc.submit':'⚙ Takımhaneye Düşür','nc.print':'🖨 Takım Listesi Yazdır',
  'nc.xlsLoad':"📎 Excel den Yükle",'nc.xlsTemplate':'⬇ Şablon İndir',
  'nc.addTool':'+ Takım Ekle','nc.title':'NC Mühendislik · Takımhane Talebi',
  'nc.nextId':'Sonraki ID','nc.reqs':'NC den Gelen Talepler',
  'nc.opSel':'📋 Operasyon Seç — her sheet bir operasyon',
  'sec.newReq':'Yeni Talep','sec.openReqs':'Açık Talepler',
  'sec.editTitle':'Talep Düzenle','sec.savedCards':'Kayıtlı Operasyon Kartları',
  'stat.acil':'Acil/Kritik','stat.bek':'Beklemede','stat.hazir':'Boy Alma / Balans','stat.teslim':'Teslim Edildi',
  'stat.acik':'Açık Talep','stat.gec':'Geciken',
  'stage.0':'Talep Açıldı','stage.1':'ERP Çıkışı','stage.2':'Takım Bağlama',
  'stage.3':'Boy Alma / Balans','stage.4':'Tezgaha Teslim',
  'stage.s0':'Açıldı','stage.s1':'ERP Çıkışı','stage.s2':'Takım Bağlama','stage.s3':'Hazır','stage.s4':'Teslim',
  'adv.0':'ERP Çıkışına Al','adv.1':'Takım Bağlamaya Ver',
  'adv.2':'Boy Alma / Balansla','adv.3':'Tezgaha Teslim Et','adv.4':'Tamamlandı',
  'lbl.acil':'Acil','lbl.kritik':'Kritik','lbl.normal':'Normal',
  'lbl.gecikti':'Gecikti','lbl.beklemede':'Beklemede','lbl.nc':'⚙ NC','lbl.edited':'↻ yeniden düzenlendi',
  'flt.search':'🔍 İş emri, operasyon, tezgah ara...','flt.allDept':'Tüm Bölümler',
  'flt.allPri':'Tüm Öncelikler','flt.allSrc':'Tüm Kaynaklar',
  'flt.nc':'⚙ NC Mühendislik','flt.uretim':'Üretim',
  'arc.title':'Teslim Edilen Talepler (Arşiv)',
  'mod.talep':'Talep Bilgileri','mod.tools':'Kesici Takımlar & ERP Stok Çıkışı',
  'mod.olcum':'Ölçüm Ekipmanları','mod.fixtur':'Fikstürler',
  'mod.history':'Aşama Geçmişi','mod.msgs':'Notlar / Mesajlaşma',
  'mod.accept':'Teslim Teyidi · Takım Doğruluğu',
  'help.title':'ℹ️ Uygulama Hakkında','help.pdf':'🖨 Tam Kitapçık · PDF Al',
  'guide.roller':'Kullanıcı Rolleri & Yetkiler','guide.akis':'Talep İş Akışı',
  'guide.ozellikler':'Temel Özellikler','guide.teknik':'Teknik Altyapı',
  'footer.credit':'Sistem & Tasarım: Erhan Meydan','lbl.cancel':'İptal','lbl.nc_banner':'⚙ NC Mühendislik — kendi NC talepleriniz','lbl.nc_arsiv':'⚙ NC Mühendislik — yalnızca sizin oluşturduğunuz NC kaynaklı talepler görüntüleniyor',
},
en:{
  'nav.uretim':'Production','nav.takimhane':'Tool Room','nav.nc':'NC Engineering',
  'nav.bolumler':'Departments','nav.kpi':'Performance','nav.arsiv':'Archive','nav.yardim':'ℹ️ About',
  'btn.refresh':'Refresh','btn.install':'Install','btn.settings':'⚙ Settings',
  'btn.talep':'⚙ Submit to Tool Room','btn.guncelle':'✓ Update',
  'btn.addTool':'+ Add Tool',
  'form.isemri':'Work Order No','form.isemri.hint':'(6 digit number)',
  'form.tezgah':'Machine','form.op':'Operation','form.oncelik':'Priority',
  'form.zaman':'Required Time','form.not':'Note','form.tools':'Cutting Tools',
  'form.olcum':'Measuring Equipment','form.fixtur':'Fixtures',
  'form.tutucu':'HMS Code / Holder','form.boy':'Length (mm)',
  'hint.optional':'(optional)',
  'nc.submit':'⚙ Submit to Tool Room','nc.print':'🖨 Print Tool List',
  'nc.xlsLoad':'📎 Load from Excel','nc.xlsTemplate':'⬇ Download Template',
  'nc.addTool':'+ Add Tool','nc.title':'NC Engineering · Tool Room Request',
  'nc.nextId':'Next ID','nc.reqs':'Requests from NC',
  'nc.opSel':'📋 Select Operation — each sheet is one operation',
  'sec.newReq':'New Request','sec.openReqs':'Open Requests',
  'sec.editTitle':'Edit Request','sec.savedCards':'Saved Operation Cards',
  'stat.acil':'Urgent/Critical','stat.bek':'On Hold','stat.hazir':'Ready for Delivery','stat.teslim':'Delivered',
  'stat.acik':'Open Request','stat.gec':'Overdue',
  'stage.0':'Request Opened','stage.1':'Tool Prep & ERP Issue','stage.2':'Job Preparation',
  'stage.3':'Ready for Delivery','stage.4':'Delivered to Machine',
  'stage.s0':'Opened','stage.s1':'Preparing','stage.s2':'Preparing','stage.s3':'Ready','stage.s4':'Delivered',
  'adv.0':'Start Preparation','adv.1':'Send to Preparation',
  'adv.2':'Mark Ready','adv.3':'Deliver to Machine','adv.4':'Completed',
  'lbl.acil':'Urgent','lbl.kritik':'Critical','lbl.normal':'Normal',
  'lbl.gecikti':'Overdue','lbl.beklemede':'On Hold','lbl.nc':'⚙ NC','lbl.edited':'↻ revised',
  'flt.search':'🔍 Search work order, operation, machine...','flt.allDept':'All Departments',
  'flt.allPri':'All Priorities','flt.allSrc':'All Sources',
  'flt.nc':'⚙ NC Engineering','flt.uretim':'Production',
  'arc.title':'Delivered Requests (Archive)',
  'mod.talep':'Request Details','mod.tools':'Cutting Tools & ERP Stock',
  'mod.olcum':'Measuring Equipment','mod.fixtur':'Fixtures',
  'mod.history':'Stage History','mod.msgs':'Notes / Messaging',
  'mod.accept':'Delivery Confirmation · Tool Accuracy',
  'help.title':'ℹ️ About','help.pdf':'🖨 Full Brochure · PDF',
  'guide.roller':'User Roles & Permissions','guide.akis':'Request Workflow',
  'guide.ozellikler':'Key Features','guide.teknik':'Technical Infrastructure',
  'footer.credit':'System & Design: Erhan Meydan','lbl.cancel':'Cancel','lbl.nc_banner':'⚙ NC Engineering — your own NC requests','lbl.nc_arsiv':'⚙ NC Engineering — showing only your NC-sourced requests',
}};
function t(k){ return (I18N[lang]||I18N.tr)[k]||k; }

function applyI18n(){
  // data-i18n elementleri güncelle (karışık içerik: sadece text node'ları güncelle)
  document.querySelectorAll('[data-i18n]').forEach(el=>{
    const k=el.getAttribute('data-i18n'); const v=t(k); if(v===k) return;
    if(el.children.length===0){ el.textContent=v; return; }
    // label gibi karışık içeriklilerde ilk text node'u güncelle
    for(const node of el.childNodes){ if(node.nodeType===3&&node.textContent.trim()){ node.textContent=v+' '; break; } }
  });
  // Nav düğmeleri
  const navMap={uretim:'nav.uretim',takimhane:'nav.takimhane',nc:'nav.nc',
    bolumler:'nav.bolumler',kpi:'nav.kpi',arsiv:'nav.arsiv',yardim:'nav.yardim'};
  document.querySelectorAll('.role-btn[data-role]').forEach(btn=>{
    const k=navMap[btn.dataset.role]; if(!k) return;
    const dot=btn.querySelector('.dot'); btn.innerHTML='';
    if(dot) btn.appendChild(dot); btn.append(' '+t(k));
  });
  // STAGES ve ADVANCE_LABELS güncelle
  if(window.STAGES){ for(let i=0;i<5;i++){ STAGES[i].label=t('stage.'+i); STAGES[i].short=t('stage.s'+i); } }
  if(window.ADVANCE_LABELS){ for(let i=0;i<5;i++) ADVANCE_LABELS[i]=t('adv.'+i); }
  // Arama placeholder
  const fs=document.getElementById('flt_search'); if(fs) fs.placeholder=t('flt.search');
  // Filtre seçenek metinleri
  document.querySelectorAll('select option[value="nc"]').forEach(o=>o.textContent=t('flt.nc'));
  document.querySelectorAll('select option[value="uretim"]').forEach(o=>o.textContent=t('flt.uretim'));
  document.querySelectorAll('select option[value=""][data-i18n="dept"]').forEach(o=>o.textContent=t('flt.allDept'));
  // Placeholder'ları güncelle (data-i18n-ph)
  document.querySelectorAll('[data-i18n-ph]').forEach(el=>{const k=el.getAttribute('data-i18n-ph');const v=t(k);if(v!==k)el.placeholder=v;});
  // Tüm ... option etiketleri (buildFilters her render'da oluşturuyor, burada statik olanları güncelle)
  document.querySelectorAll('option[data-i18n]').forEach(el=>{const k=el.getAttribute('data-i18n');const v=t(k);if(v!==k)el.textContent=v;});
  // Kaynak option'ları (value="nc"/"uretim")
  document.querySelectorAll('select option[value="nc"]').forEach(o=>{if(!o.dataset.i18n)o.textContent=t('flt.nc');});
  document.querySelectorAll('select option[value="uretim"]').forEach(o=>{if(!o.dataset.i18n)o.textContent=t('flt.uretim');});
  // Arama placeholder'ları
  ['flt_search','ar_search'].forEach(id=>{const el=document.getElementById(id);if(el)el.placeholder=t('flt.search');});
  const cfgB=document.getElementById('cfgBtn');if(cfgB)cfgB.textContent=t('btn.settings');
  // Tema/dil düğmeleri
  const lb=document.getElementById('langBtn'); if(lb) lb.textContent=lang==='tr'?'EN':'TR';
  const mlb=document.getElementById('mobLangBtn'); if(mlb) mlb.textContent=lang==='tr'?'EN':'TR';
  const tb=document.getElementById('themeBtn'); if(tb) tb.textContent=document.documentElement.classList.contains('light')?'🌙':'☀️';
  const mtb=document.getElementById('mobThemeBtn'); if(mtb) mtb.textContent=document.documentElement.classList.contains('light')?'🌙':'☀️';
}

function toggleTheme(){
  const isLight=document.documentElement.classList.toggle('light');
  safeStorage.set('hms_theme',isLight?'light':'dark');
  document.getElementById('themeBtn').textContent=isLight?'🌙':'☀️';
  const mtb=document.getElementById('mobThemeBtn'); if(mtb) mtb.textContent=isLight?'🌙':'☀️';
}
function toggleLang(){
  lang=lang==='tr'?'en':'tr';
  safeStorage.set('hms_lang',lang);
  applyI18n(); renderAll(); if(role==='yardim') renderYardim();
}
// Init: tema geri yükle
if(safeStorage.get('hms_theme')==='light') document.documentElement.classList.add('light');
document.getElementById('themeBtn').onclick=toggleTheme;
document.getElementById('langBtn').onclick=toggleLang;
/* ── JWT TOKEN YÖNETİMİ ── */
let authToken=safeStorage.get('hms_token')||null;
/* Web sitesindeki "Uygulamayı Aç" linki ?demo=1 ile gelir: mevcut şirket/oturum
   ne olursa olsun görmezden gel, ziyaretçi her zaman şirket kur/gir ekranını
   (14 gün deneme akışı) görsün — kendi tam yetkili şirketimize düşmesin. */
let DEMO_MODE=false;
try{
  if(location.hash==='#demo' || new URLSearchParams(location.search).get('demo')==='1'){
    DEMO_MODE=true;
    safeStorage.remove('hms_tenant'); safeStorage.remove('hms_tenant_name');
    safeStorage.remove('hms_user'); safeStorage.remove('hms_token');
    try{ localStorage.removeItem(LS); }catch(e){}
    SERVER_MODE=false;   // demo tamamen tarayıcıda çalışır, sunucuya dokunmaz
  }
}catch(e){}
let tenantCode=safeStorage.get('hms_tenant')||null;
let tenantName=safeStorage.get('hms_tenant_name')||null;
function setTenant(code,name){
  const prev=tenantCode;
  tenantCode=code?String(code).trim().toUpperCase():null; tenantName=name||tenantCode;
  if(tenantCode){ safeStorage.set('hms_tenant',tenantCode); safeStorage.set('hms_tenant_name',tenantName); } else { safeStorage.remove('hms_tenant'); safeStorage.remove('hms_tenant_name'); }
  // Şirket değiştiyse (ya da yerel veri başka şirkete aitse) önceki verileri sil
  const stamp = store && store._tenant ? String(store._tenant).toUpperCase() : null;
  if(tenantCode && ((prev && prev!==tenantCode) || (stamp && stamp!==tenantCode))){
    try{ if(HAS_LS) localStorage.removeItem(LS); }catch(e){}
    store={reqs:[],seq:1,config:JSON.parse(JSON.stringify(DEFAULT_CONFIG)),cfgUpd:0,deleted:{},_tenant:tenantCode};
  }
  if(tenantCode && store) store._tenant=tenantCode;
}
/* Girişte kullanılan şirket kodu (kayıt anahtarından farklı olabilir) */
function accCode(){ return safeStorage.get('hms_acc')||tenantCode; }
function clearTenant(){ _rosterDone=false; safeStorage.remove('hms_acc'); setTenant(null); clearAuthToken(); currentUser=null; safeStorage.remove('hms_user'); }
function getAuthHeaders(){ return authToken?{'Content-Type':'application/json','Authorization':'Bearer '+authToken}:{'Content-Type':'application/json'}; }
function clearAuthToken(){ authToken=null; safeStorage.remove('hms_token'); }
async function handle401(){ const had=!!authToken; clearAuthToken(); currentUser=null; safeStorage.remove('hms_user'); if(had){ notify('Oturum Sona Erdi','Lütfen tekrar giriş yapın','err'); } try{ renderUserBox(); openLogin(); }catch(e){} }
/* "Bu cihazda oturumum açık kalsın" — telefonda varsayılan açık */
function getRemember(){ const v=safeStorage.get('hms_remember'); if(v==='1') return true; if(v==='0') return false; return window.innerWidth<=600; }
function setRemember(on){ safeStorage.set('hms_remember', on?'1':'0'); }
function rememberHTML(){ return '<label style="display:flex;align-items:center;gap:9px;margin-top:12px;padding:10px 12px;border:1px solid var(--line);border-radius:9px;font:600 12px var(--body);color:var(--ink-dim);cursor:pointer"><input type="checkbox" '+(getRemember()?'checked':'')+' onchange="setRemember(this.checked)" style="width:18px;height:18px;flex-shrink:0"><span>Bu cihazda oturumum açık kalsın<span style="display:block;font:400 10.5px/1.4 var(--body);color:var(--ink-mut);margin-top:2px">Kişisel telefonda işaretleyin, ortak cihazda boş bırakın.</span></span></label>'; }
function _takeTok(r){ try{ const t=r&&r.headers&&r.headers.get('X-New-Token'); if(t){ authToken=t; safeStorage.set('hms_token',t); } }catch(e){} }
window.setRemember=setRemember;
async function serverLogin(sicil,pin,newPin){
  try{
    const r=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sicil,pin:String(pin||''),newPin:newPin||undefined,code:accCode(),remember:getRemember()})});
    const d=await r.json(); if(!r.ok) return {ok:false,error:d.error||'Giriş başarısız',noPin:!!d.noPin,needPin:!!d.needPin};
    authToken=d.token; safeStorage.set('hms_token',d.token); if(d.tenant) setTenant(d.tenant,d.tenantName); return {ok:true,user:d.user,license:d.license,mustChangePin:d.mustChangePin};
  }catch(e){ return {ok:false,offline:true,error:'Sunucuya bağlanılamadı: '+e.message}; }
}
async function checkTenantCode(code){
  try{
    const r=await fetch('/api/tenant/check',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code})});
    const d=await r.json(); return d;
  }catch(e){ return {ok:false,offline:true,error:'Sunucuya bağlanılamadı'}; }
}
async function createTenant(name){
  try{
    const r=await fetch('/api/tenant/create',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})});
    const d=await r.json(); if(!r.ok) return {ok:false,error:d.error||'Oluşturulamadı'}; return d;
  }catch(e){ return {ok:false,offline:true,error:'Sunucuya bağlanılamadı'}; }
}

/* ── TESLİM REDDİ ── */
function setAcceptBtn(id,tid,val,btn){
  setAccept(id,tid,val);
  // Buton görünümünü güncelle (sayfayı yeniden render etmeden) — QR ekranında <div>, listede <td>
  const row=btn.closest('td')||btn.parentElement;
  if(!row) return;
  const btns=row.querySelectorAll('button');
  btns.forEach(b=>{
    const isDogru=b.textContent.includes('Doğru');
    const isHatali=b.textContent.includes('Hatalı');
    const active=(isDogru&&val==='dogru')||(isHatali&&val==='hatali');
    const col=isDogru?'var(--teal)':'var(--red)';
    b.style.border='1px solid '+(active?col:'var(--line2)');
    b.style.background=active?(isDogru?'rgba(34,194,166,.15)':'rgba(239,68,68,.1)'):'var(--bg)';
    b.style.color=active?col:'var(--ink-dim)';
    b.style.fontWeight=active?700:400;
  });
}
function rejectDelivery(id){
  const r=normalizeReq(store.reqs.find(x=>x.id===id)); if(!r) return;
  // Hatalı işaretlenen takımları topla
  const hataliList=r.tools.filter(t=>r.teslimTeyit?.tools?.[t.id]==='hatali').map(t=>t.ad);
  const hataliTxt=hataliList.length?'\n\nHatalı işaretlenen takımlar:\n• '+hataliList.join('\n• '):'';
  if(!confirm('⚠ TESLİM REDDİ\n\nTalep İş Hazırlama aşamasına geri gönderilecek. Takımhane yeniden hazırlama yapmalı.'+hataliTxt+'\n\nDevam edilsin mi?')) return;
  r.stage=2; r.teslimTeyit=null; r.reddedildi={ts:now(),by:actor(),tools:hataliList}; r._upd=now();
  r.history=r.history||[]; r.history.push({stage:2,ts:now(),by:actor(),note:'Teslim reddedildi — İş Hazırlamaya geri gönderildi'+(hataliList.length?' · Hatalı: '+hataliList.join(', '):'')});
  const hataliMsg=hataliList.length?'\nHatalı takımlar: '+hataliList.map(t=>'❌ '+t).join(', '):'';
  r.mesajlar=r.mesajlar||[]; r.mesajlar.push({ts:now(),by:actor(),text:'❌ Teslim reddedildi: eksik veya hatalı takım. Yeniden hazırlanması istendi.'+hataliMsg});
  logAudit('Teslim reddedildi', r.id+(hataliList.length?' · Hatalı: '+hataliList.join(', '):''), r.id);
  pushSend({roles:['takimhane','yonetici'], title:'❌ Teslim Reddedildi — '+r.id,
    body:reqLine(r)+(hataliList.length?'\nHatalı: '+hataliList.join(', '):'')+'\nYeniden hazırlanması gerekiyor.',
    url:'/?req='+r.id, tag:'rej-'+r.id, urgent:true});
  save(); closeModal(); renderAll(); notify('Geri Gönderildi','Talep İş Hazırlama aşamasına döndü','ok');
}


/* ── SIRALAMA ── */
let tkSort='oncelik';
const SORT_OPTS=[
  {v:'oncelik',l:'Öncelik (Kritik→Acil→Normal)'},
  {v:'zaman',l:'Gerekli Zaman'},
  {v:'tarih',l:'Açılma Tarihi'},
  {v:'stageTarih',l:'Sekmeye Düştüğü Tarih'},
  {v:'tezgah',l:'Tezgah'},
  {v:'bekleme',l:'Bekleme Süresi'}
];
function stageEntryTs(r){
  // Mevcut aşamaya ne zaman girildi (history'den)
  if(r.history&&r.history.length){
    const entries=r.history.filter(h=>h.stage===r.stage);
    if(entries.length) return entries[entries.length-1].ts||0;
  }
  return r.createdAt||0;
}
function sortReqs(list, mode){
  const O={Kritik:0,Acil:1,Normal:2};
  const op=v=>(v in O)?O[v]:2;
  return [...list].sort((a,b)=>{
    if(mode==='oncelik') return op(a.oncelik)-op(b.oncelik)||(gz(a)||Infinity)-(gz(b)||Infinity);
    if(mode==='zaman') return (gz(a)||Infinity)-(gz(b)||Infinity);
    if(mode==='tarih') return (b.createdAt||0)-(a.createdAt||0);
    if(mode==='stageTarih') return stageEntryTs(b)-stageEntryTs(a);
    if(mode==='tezgah') return (a.tezgah||'').localeCompare(b.tezgah||'');
    if(mode==='bekleme') return waitMs(b)-waitMs(a);
    return 0;
  });
}

function setSortMode(prefix, val){
  if(prefix==='tk') tkSort=val;
  renderAll();
}

/* ── PAYLAŞIMLI KLASÖR SENKRONU (FileSystem Access API) ── */
let folderHandle=null;
let syncTimer=null;
let lastSyncWrite=0, lastSyncRead=0, syncStatus='idle'; // idle|ok|err|pending

function showSyncOptions(){
  // Bağlıysa anında güncelle
  if(watchFileHandle){ loadFromWatchFile(true); notify('Güncellendi','Dosyadan okundu','ok'); return; }
  if(folderHandle){ syncReadFolder(true); notify('Güncellendi','Klasörden okundu','ok'); return; }
  // Bağlı değil — senkron modalı aç
  openSyncModal();
}

function openSyncModal(){
  let dlg=document.getElementById('syncModalDlg');
  if(!dlg){ dlg=document.createElement('div'); dlg.id='syncModalDlg';
    dlg.style.cssText='display:none;position:fixed;inset:0;background:rgba(0,0,0,.7);z-index:9999;align-items:center;justify-content:center;padding:20px';
    document.body.appendChild(dlg); }
  dlg.innerHTML=`<div style="background:var(--panel);border:1px solid var(--line2);border-radius:14px;max-width:460px;width:100%;box-shadow:0 20px 50px rgba(0,0,0,.4)">
    <div style="padding:18px 22px;border-bottom:1px solid var(--line);display:flex;justify-content:space-between;align-items:center">
      <div style="font-family:var(--display);font-size:15px;color:var(--ink)">🔄 Bilgisayarlar Arası Senkron</div>
      <button onclick="document.getElementById('syncModalDlg').style.display='none'" style="background:none;border:none;color:var(--ink-dim);cursor:pointer;font-size:20px">×</button>
    </div>
    <div style="padding:18px 22px;display:flex;flex-direction:column;gap:12px">

      <div style="border:1px solid rgba(34,194,166,.3);border-radius:9px;padding:14px;background:rgba(34,194,166,.04)">
        <div style="font-size:13px;font-weight:700;color:var(--ink);margin-bottom:4px">📤 Bu bilgisayar VERİ YAZIYOR (Ana bilgisayar)</div>
        <div style="font-size:12px;color:var(--ink-dim);margin-bottom:10px">Her kayıtta data.json ağ klasörüne yazılır.</div>
        <button onclick="document.getElementById('syncModalDlg').style.display='none';connectFolder()" style="padding:8px 14px;border-radius:7px;border:none;background:var(--teal);color:#fff;cursor:pointer;font-size:12px;font-weight:600">📁 Klasör Bağla</button>
      </div>

      <div style="border:1px solid var(--line2);border-radius:9px;padding:14px">
        <div style="font-size:13px;font-weight:700;color:var(--ink);margin-bottom:4px">📥 Bu bilgisayar VERİ OKUYOR (Diğer bilgisayar)</div>
        <div style="font-size:12px;color:var(--ink-dim);margin-bottom:10px">Ana bilgisayarın kaydettiği data.json dosyasını seçin. Anında yüklenir.</div>
        <div style="display:flex;gap:8px;align-items:center">
          <input type="file" id="manualSyncInput" accept=".json" style="display:none" onchange="manualSyncLoad(this)">
          <button onclick="document.getElementById('manualSyncInput').click()" style="padding:8px 14px;border-radius:7px;border:1px solid var(--teal);background:rgba(34,194,166,.08);color:var(--teal);cursor:pointer;font-size:12px;font-weight:600">📂 data.json Seç ve Yükle</button>
          <span style="font-size:11px;color:var(--ink-dim)">Her bilgisayarda çalışır</span>
        </div>
      </div>

      <div style="background:var(--bg2);border-radius:8px;padding:10px 12px;font-size:11px;color:var(--ink-dim);line-height:1.7">
        <b>Adımlar:</b><br>
        1. Ana bilgisayarda: <b>⚙ Ayarlar → Veriyi Yedekle</b> ile data.json'ı ağ klasörüne kaydedin<br>
        2. Bu bilgisayarda: <b>data.json Seç ve Yükle</b> → ağ klasöründeki dosyayı seçin
      </div>
    </div>
  </div>`;
  dlg.style.display='flex';
}

function manualSyncLoad(input){
  const file=input.files[0]; if(!file) return;
  input.value='';
  const r=new FileReader();
  r.onload=e=>{
    try{
      const incoming=JSON.parse(e.target.result);
      const merged=mergeStoreObj(readStore(),incoming);
      writeStore(merged); renderAll();
      document.getElementById('syncModalDlg').style.display='none';
      notify('Yüklendi!','✅ Veriler güncellendi — '+((incoming.reqs||[]).length)+' talep','ok');
    }catch(err){ notify('Hata','Geçersiz dosya: '+err.message,'err'); }
  };
  r.readAsText(file);
}
async function connectFolder(){
  if(!window.showDirectoryPicker){ notify('Desteklenmiyor','Bu özellik Chrome/Edge tarayıcı gerektirir','err'); return; }
  try{
    const dh=await window.showDirectoryPicker({mode:'readwrite'});

    // Yazma izni doğrula
    let perm=await dh.queryPermission({mode:'readwrite'});
    if(perm!=='granted') perm=await dh.requestPermission({mode:'readwrite'});
    if(perm!=='granted'){ notify('İzin Verilmedi','Klasöre yazma izni alınamadı. Chrome ayarlarından site izinlerini kontrol edin.','err'); return; }

    // Test yazma — gerçekten yazılabiliyor mu?
    updateSyncBadge('pending','Test ediliyor...');
    try{
      const tfh=await dh.getFileHandle('.hms_test_'+Date.now(),{create:true});
      const wr=await tfh.createWritable(); await wr.write('ok'); await wr.close();
      try{ await dh.removeEntry(tfh.name); }catch(e){}
    }catch(e){
      updateSyncBadge('err','Yazma başarısız');
      notify('Yazma Hatası','Bu klasöre yazılamıyor.\n\nAğ sürücüsü ise sürücü harfi olarak bağlayın (Z: gibi) ve tekrar deneyin.\n\nHata: '+e.message,'err');
      return;
    }

    folderHandle=dh;
    safeStorage.set('hms_folder_connected','1');
    safeStorage.set('hms_folder_name',dh.name);
    updateSyncBadge('ok','Bağlandı: '+dh.name);
    await syncReadFolder(true);
    startFolderSync();
    renderSyncUI();
    notify('Klasör Bağlandı','🟢 '+dh.name+' — her kayıt otomatik senkronlanacak','ok');
  }catch(e){ if(e.name!=='AbortError') notify('Hata',e.message,'err'); }
}
async function disconnectFolder(){
  folderHandle=null; stopFolderSync();
  safeStorage.remove('hms_folder_connected'); safeStorage.remove('hms_folder_name');
  updateSyncBadge('idle',''); notify('Bağlantı kesildi','Klasör senkronu durduruldu','ok');
  renderSyncUI();
}
async function syncReadFolder(force){
  if(!folderHandle) return;
  try{
    const fh=await folderHandle.getFileHandle('data.json',{create:false});
    const file=await fh.getFile();
    // Değişti mi kontrol et
    if(!force && file.lastModified<=lastSyncWrite+500) return;
    const txt=await file.text();
    const incoming=JSON.parse(txt);
    const cur=readStore();
    const merged=mergeStoreObj(cur,incoming);
    if(merged._changed){ writeStore(merged); renderAll(); lastSyncRead=Date.now(); updateSyncBadge('ok'); }
  }catch(e){ /* data.json henüz yok, normal */ }
}
async function syncWriteFolder(){
  if(!folderHandle) return;
  try{
    const fh=await folderHandle.getFileHandle('data.json',{create:true});
    const wr=await fh.createWritable();
    await wr.write(JSON.stringify(store));
    await wr.close();
    lastSyncWrite=Date.now(); updateSyncBadge('ok');
  }catch(e){ updateSyncBadge('err'); }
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
/* Aparat/fikstür: kayıt kayıt, en son güncellenen kazanır */
function mergeFikstur(a,b){ var m=new Map(); (a||[]).concat(b||[]).forEach(function(x){ if(!x||!x.id) return; var o=m.get(x.id); if(!o||(x._upd||0)>(o._upd||0)) m.set(x.id,x); }); return [...m.values()]; }
function mergeStoreObj(cur,inc){
  let changed=false;
  if(!inc) return cur;
  if(Array.isArray(inc.duyurular)){ const _bf=JSON.stringify(cur.duyurular||[]); cur.duyurular=mergeDuyurular(cur.duyurular, inc.duyurular); if(JSON.stringify(cur.duyurular)!==_bf) changed=true; }
  if(Array.isArray(inc.fikstur)){ const _bfk=JSON.stringify(cur.fikstur||[]); cur.fikstur=mergeFikstur(cur.fikstur, inc.fikstur); if(JSON.stringify(cur.fikstur)!==_bfk) changed=true; }
  if(Array.isArray(inc.dms)){ const _bd=JSON.stringify(cur.dms||[]); cur.dms=mergeDms(cur.dms, inc.dms); if(JSON.stringify(cur.dms)!==_bd) changed=true; }
  if((inc.cfgUpd||0)>(cur.cfgUpd||0)){ cur.config=inc.config; cur.cfgUpd=inc.cfgUpd; changed=true; }
  cur.deleted=cur.deleted||{};
  if(inc.deleted){ for(const id in inc.deleted){ const ts=inc.deleted[id]||0; if(ts>(cur.deleted[id]||0)){ cur.deleted[id]=ts; changed=true; } } }
  const dead=(id,upd)=>{ const ts=cur.deleted[id]; return !!(ts && ts>=(upd||0)); };
  const find=_reqLookup(cur.reqs||[]);
  const map=new Map((cur.reqs||[]).map(r=>[_reqSlot(r),r]));
  (inc.reqs||[]).forEach(r=>{ if(dead(r.id,r._upd)) return; const ex=find(r);
    if(!ex){ map.set(_reqSlot(r),r); changed=true; return; }
    const w=pickReq(ex,r); if(w!==ex){ map.delete(_reqSlot(ex)); map.set(_reqSlot(w),w); changed=true; } });
  cur.reqs=[...map.values()].filter(r=>!dead(r.id,r._upd)); cur.seq=Math.max(cur.seq||1,inc.seq||1);
  _ensureKeys(cur.reqs);
  { const dd0=_dedupeReqs(cur.reqs); if(dd0.removed){ cur.reqs=dd0.list; changed=true; } }
  if(inc.cards){const cm=new Map((cur.cards||[]).map(c=>[c.id,c]));(inc.cards||[]).forEach(c=>{const e=cm.get(c.id);if(!e||(c._upd||0)>(e._upd||0)){cm.set(c.id,c);changed=true;}});cur.cards=[...cm.values()];cur.cardSeq=Math.max(cur.cardSeq||1,inc.cardSeq||1);}
  cur._changed=changed; return cur;
}
function readStore(){ try{ return JSON.parse(localStorage.getItem(LS)||'{}'); }catch{return{};} }
function writeStore(d){ try{ localStorage.setItem(LS,JSON.stringify(d)); Object.assign(store,d); }catch{} }
function startFolderSync(){
  stopFolderSync();
  syncTimer=setInterval(()=>syncReadFolder(false),5000);
}
function stopFolderSync(){ if(syncTimer){clearInterval(syncTimer);syncTimer=null;} }
function updateSyncBadge(status,msg){
  syncStatus=status;
  const b=document.getElementById('syncBadge');
  const dot=document.getElementById('folderSyncDot');
  const txt=document.getElementById('folderSyncTxt');
  const btn=document.getElementById('folderSyncBtn');
  const name=folderHandle?folderHandle.name:(safeStorage.get('hms_folder_name')||'Klasör');
  const colors={ok:'#22c55e',err:'#ef4444',pending:'#f59e0b',idle:'rgba(255,255,255,.3)'};
  if(dot){ dot.style.background=colors[status]||colors.idle; if(status==='ok') dot.style.boxShadow='0 0 6px '+colors.ok; else dot.style.boxShadow='none'; }
  if(txt){ txt.textContent=folderHandle?(status==='ok'?'🟢 '+name:'⚠ '+name):'📁 Klasör Bağla'; }
  if(btn){ btn.style.color=folderHandle?'rgba(255,255,255,.75)':'rgba(255,255,255,.45)'; btn.style.borderBottomColor=folderHandle?colors.ok:'transparent'; }
  if(!b) return;
  if(!folderHandle&&status==='idle'){ b.style.display='none'; return; }
  b.innerHTML=`<span style="font-size:11px">${{ok:'🟢',err:'🔴',pending:'🟡',idle:''}[status]||''}</span> <span style="font-size:11px;color:var(--ink-dim)">${msg||name}</span>`;
  b.style.display='flex';
}
function renderSyncUI(){
  const el=document.getElementById('syncSection'); if(!el) return;
  const hasFolderSync=!!folderHandle;
  const hasFileWatch=!!watchFileHandle;
  const fName=folderHandle?folderHandle.name:'';
  const wName=watchFileHandle?watchFileHandle.name:'';
  el.innerHTML=`<div style="font-family:var(--display);font-size:13px;text-transform:uppercase;letter-spacing:.5px;color:var(--ink-dim);margin-bottom:12px">🔄 Bilgisayarlar Arası Senkron</div>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:12px">
    <div style="border:1px solid var(--line2);border-radius:9px;padding:12px">
      <div style="font-size:12px;font-weight:700;color:var(--ink);margin-bottom:3px">📤 Ana Bilgisayar</div>
      <div style="font-size:11px;color:var(--ink-dim);margin-bottom:9px">Veriler buradan yazılır</div>
      ${hasFolderSync
        ?`<div style="font-size:12px;color:var(--teal);margin-bottom:7px">🟢 ${esc(fName)}</div>
          <div style="display:flex;gap:6px">
            <button class="btn" onclick="syncReadFolder(true)" style="width:auto;padding:5px 10px;font-size:11px">⟳ Yenile</button>
            <button class="btn ghost" onclick="disconnectFolder()" style="width:auto;padding:5px 10px;font-size:11px;color:var(--red);border-color:var(--red)">Kes</button>
          </div>`
        :`<button class="btn" onclick="connectFolder()" style="width:auto;padding:7px 12px;font-size:12px">📁 Klasör Bağla</button>`}
    </div>
    <div style="border:1px solid var(--line2);border-radius:9px;padding:12px">
      <div style="font-size:12px;font-weight:700;color:var(--ink);margin-bottom:3px">📥 Diğer Bilgisayar</div>
      <div style="font-size:11px;color:var(--ink-dim);margin-bottom:9px">data.json seçerek günceller</div>
      <input type="file" id="manualSyncInput2" accept=".json" style="display:none" onchange="manualSyncLoad(this)">
      <button onclick="document.getElementById('manualSyncInput2').click()" style="padding:7px 12px;border-radius:7px;border:1px solid var(--teal);background:rgba(34,194,166,.08);color:var(--teal);cursor:pointer;font-size:12px;font-weight:600">📂 data.json Seç</button>
    </div>
  </div>
  <div style="padding:9px 12px;background:var(--bg2);border-radius:8px;font-size:11px;color:var(--ink-dim);line-height:1.7">
    <b>Nasıl kullanılır:</b><br>
    Ana bilgisayar: <b>Veriyi Yedekle (JSON)</b> → dosyayı ağ klasörüne kaydet<br>
    Diğer bilgisayar: <b>data.json Seç</b> → aynı dosyayı seç → anında yüklenir
  </div>`;
}


/* ── DOSYADAN GÜNCELLE (B bilgisayarı için — sadece okuma) ── */
let watchFileHandle=null, watchTimer=null, watchLastMod=0;

async function connectReadFile(){
  if(!window.showOpenFilePicker){ notify('Desteklenmiyor','Chrome veya Edge gerekli','err'); return; }
  try{
    const [fh]=await window.showOpenFilePicker({
      types:[{description:'HMS Veri Dosyası',accept:{'application/json':['.json']}}],
      multiple:false
    });
    watchFileHandle=fh; watchLastMod=0;
    safeStorage.set('hms_watch_name',fh.name);
    await loadFromWatchFile(true);
    startWatchFile(); updateWatchBadge(); renderSyncUI();
    notify('Dosya Bağlandı','🟢 '+fh.name+' — her 3sn güncel mi kontrol edilecek','ok');
  }catch(e){ if(e.name!=='AbortError') notify('Hata',e.message,'err'); }
}
async function loadFromWatchFile(force){
  if(!watchFileHandle) return;
  try{
    const file=await watchFileHandle.getFile();
    if(!force && file.lastModified<=watchLastMod) return;
    watchLastMod=file.lastModified;
    const incoming=JSON.parse(await file.text());
    const merged=mergeStoreObj(readStore(),incoming);
    writeStore(merged); renderAll(); updateWatchBadge('ok');
  }catch(e){ updateWatchBadge('err'); }
}
function startWatchFile(){ stopWatchFile(); watchTimer=setInterval(()=>loadFromWatchFile(false),3000); }
function stopWatchFile(){ if(watchTimer){clearInterval(watchTimer);watchTimer=null;} }
function disconnectReadFile(){
  watchFileHandle=null; stopWatchFile();
  safeStorage.remove('hms_watch_name');
  updateWatchBadge(); renderSyncUI();
  notify('Bağlantı kesildi','Dosya izleme durduruldu','ok');
}
function updateWatchBadge(status){
  const dot=document.getElementById('folderSyncDot');
  const txt=document.getElementById('folderSyncTxt');
  const btn=document.getElementById('folderSyncBtn');
  const active=!!(watchFileHandle||folderHandle);
  const name=watchFileHandle?watchFileHandle.name:(folderHandle?folderHandle.name:(safeStorage.get('hms_watch_name')||safeStorage.get('hms_folder_name')||''));
  const ok=active&&status!=='err';
  if(dot){ dot.style.background=ok?'#22c55e':(status==='err'?'#ef4444':'rgba(255,255,255,.3)'); dot.style.boxShadow=ok?'0 0 6px #22c55e':'none'; }
  if(txt){ txt.textContent=active?('🟢 '+name):'📁 Dosya Bağla'; }
  if(btn){ btn.style.color=active?'rgba(255,255,255,.8)':'rgba(255,255,255,.45)'; btn.style.borderBottomColor=active?'#22c55e':'transparent'; }
}

/* save() hook: klasör bağlıysa oraya da yaz */
const _origSave=typeof save==='function'?save:null;
function openArsivYonetim(fromDate, toDate){
  if(!isMaster()){ notify('Yetki yok','Arşiv yönetimi yalnızca yöneticiye açık','err'); return; }
  const AYLAR=['Ocak','Şubat','Mart','Nisan','Mayıs','Haziran','Temmuz','Ağustos','Eylül','Ekim','Kasım','Aralık'];
  const delivered=store.reqs.filter(r=>r.stage===4);
  let dlg=document.getElementById('arsivYonetimDlg');
  if(!dlg){ dlg=document.createElement('div'); dlg.id='arsivYonetimDlg';
    dlg.style.cssText='display:none;position:fixed;inset:0;background:rgba(0,0,0,.72);z-index:9999;align-items:center;justify-content:center;padding:20px';
    document.body.appendChild(dlg); }
  const fFrom=fromDate?new Date(fromDate).setHours(0,0,0,0):0;
  const fTo=toDate?new Date(toDate).setHours(23,59,59,999):Infinity;
  const filtered=delivered.filter(r=>{ const ts=deliveredTs(r)||r.createdAt||0; return ts>=fFrom&&ts<=fTo; });
  const ayMap={};
  filtered.forEach(r=>{
    const d=new Date(deliveredTs(r)||r.createdAt||now());
    const key=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');
    if(!ayMap[key]) ayMap[key]={lbl:AYLAR[d.getMonth()]+' '+d.getFullYear(),reqs:[]};
    ayMap[key].reqs.push(r);
  });
  const aylar=Object.entries(ayMap).sort((a,b)=>a[0].localeCompare(b[0]));
  const rows=aylar.map(([key,ay])=>{
    const cnt=ay.reqs.length, toplam=ay.reqs.reduce((s,r)=>s+r.tools.length,0), nc=ay.reqs.filter(r=>r.source==='nc').length;
    return `<tr style="border-bottom:1px solid var(--line)">
      <td style="padding:11px 14px">
        <div style="font-weight:600;font-size:14px;color:var(--ink)">${ay.lbl}</div>
        <div style="font-size:12px;color:var(--ink-dim);margin-top:2px">${cnt} talep · ${toplam} takım${nc?' · '+nc+' NC':''}</div>
      </td>
      <td style="padding:8px;text-align:right;white-space:nowrap">
        <button onclick="arsivIndir('${key}')" style="padding:6px 10px;border-radius:7px;border:1px solid var(--teal);background:rgba(34,194,166,.08);color:var(--teal);cursor:pointer;font-size:12px;font-weight:600;margin-right:4px">⬇ Excel</button>
        <button onclick="arsivJsonIndir('${key}')" style="padding:6px 10px;border-radius:7px;border:1px solid var(--line2);background:var(--bg);color:var(--ink-dim);cursor:pointer;font-size:12px;margin-right:4px">⬇ JSON</button>
        <button id="aysil_${key}" onclick="arsivSil('${key}')" style="padding:6px 10px;border-radius:7px;border:1px solid var(--line2);background:var(--bg);color:var(--ink-dim);cursor:pointer;font-size:12px">🗑 Sil</button>
      </td>
    </tr>`;
  }).join('');
  const emptyState=`<div style="padding:36px 22px;text-align:center">
    <div style="font-size:32px;margin-bottom:10px">📭</div>
    <div style="font-size:14px;font-weight:600;color:var(--ink);margin-bottom:5px">${(fromDate||toDate)?'Bu tarih aralığında kayıt yok':'Arşiv Boş'}</div>
    <div style="font-size:12px;color:var(--ink-dim)">${(fromDate||toDate)?'Farklı bir tarih aralığı seçin.':'Henüz teslim edilmiş talep yok.'}</div>
  </div>`;
  const bulkBar=aylar.length?`<div style="padding:10px 22px;border-top:1px solid var(--line);background:var(--bg2);display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;flex-shrink:0">
    <div style="font-size:12px;color:var(--ink-dim)">Filtrelenen: <b style="color:var(--ink)">${filtered.length} talep</b></div>
    <div style="display:flex;gap:7px">
      <button onclick="arsivTopluIndir()" style="padding:7px 12px;border-radius:7px;border:1px solid var(--teal);background:rgba(34,194,166,.08);color:var(--teal);cursor:pointer;font-size:12px;font-weight:600">⬇ Tümünü İndir</button>
      <button onclick="arsivTopluSil()" style="padding:7px 12px;border-radius:7px;border:1px solid var(--red);background:rgba(239,68,68,.07);color:var(--red);cursor:pointer;font-size:12px;font-weight:600">🗑 Tümünü Sil</button>
    </div>
  </div>`:'';
  dlg.innerHTML=`<div style="background:var(--panel);border:1px solid var(--line2);border-radius:14px;max-width:640px;width:100%;max-height:88vh;display:flex;flex-direction:column;box-shadow:0 20px 50px rgba(0,0,0,.4)">
    <div style="padding:16px 22px;border-bottom:1px solid var(--line);display:flex;justify-content:space-between;align-items:center;flex-shrink:0">
      <div><div style="font-family:var(--display);font-size:16px;color:var(--ink)">📦 Arşiv Yönetimi</div>
      <div style="font-size:12px;color:var(--ink-dim);margin-top:2px">Toplam ${delivered.length} teslim</div></div>
      <button onclick="document.getElementById('arsivYonetimDlg').style.display='none'" style="background:none;border:none;color:var(--ink-dim);cursor:pointer;font-size:22px;padding:4px">×</button>
    </div>
    <div style="padding:10px 22px;border-bottom:1px solid var(--line);background:var(--bg2);display:flex;align-items:center;gap:9px;flex-wrap:wrap;flex-shrink:0">
      <span style="font-size:12px;color:var(--ink-dim);font-weight:600">Tarih Aralığı:</span>
      <input type="date" id="arsivFiltFrom" value="${fromDate||''}" style="border:1px solid var(--line2);background:var(--bg);color:var(--ink);border-radius:6px;padding:5px 8px;font-size:12px">
      <span style="color:var(--ink-dim)">—</span>
      <input type="date" id="arsivFiltTo" value="${toDate||''}" style="border:1px solid var(--line2);background:var(--bg);color:var(--ink);border-radius:6px;padding:5px 8px;font-size:12px">
      <button onclick="openArsivYonetim(document.getElementById('arsivFiltFrom').value,document.getElementById('arsivFiltTo').value)" style="padding:6px 13px;border-radius:6px;border:none;background:var(--teal);color:#fff;cursor:pointer;font-size:12px;font-weight:600">Uygula</button>
      ${(fromDate||toDate)?`<button onclick="openArsivYonetim()" style="padding:6px 10px;border-radius:6px;border:1px solid var(--line2);background:var(--bg);color:var(--ink-dim);cursor:pointer;font-size:12px">✕ Temizle</button>`:''}
    </div>
    <div style="background:rgba(245,158,11,.06);border-bottom:1px solid rgba(245,158,11,.2);padding:8px 22px;font-size:11px;color:#92400e;flex-shrink:0">⚠ Silinen talepler geri alınamaz. Silmeden önce <b>Excel veya JSON</b> alın.</div>
    <div style="overflow-y:auto;flex:1">${aylar.length?`<table style="width:100%;border-collapse:collapse">${rows}</table>`:emptyState}</div>
    ${bulkBar}
    <div style="padding:11px 22px;border-top:1px solid var(--line);display:flex;justify-content:space-between;align-items:center;flex-shrink:0">
      <div><input type="file" id="arsivJsonInput" accept=".json" style="display:none" onchange="arsivJsonYukle(this)">
        <button onclick="document.getElementById('arsivJsonInput').click()" style="padding:7px 13px;border-radius:7px;border:1px solid var(--teal);background:rgba(34,194,166,.08);color:var(--teal);cursor:pointer;font-size:12px;font-weight:600">↩ JSON Geri Yükle</button></div>
      <button onclick="document.getElementById('arsivYonetimDlg').style.display='none'" style="padding:8px 18px;border-radius:8px;border:1px solid var(--line2);background:var(--bg);color:var(--ink);cursor:pointer;font-size:13px">Kapat</button>
    </div>
  </div>`;
  dlg.style.display='flex';
  dlg._filtFrom=fFrom; dlg._filtTo=fTo;
}
function arsivTopluIndir(){
  const dlg=document.getElementById('arsivYonetimDlg');
  const from=dlg?._filtFrom||0, to=dlg?._filtTo||Infinity;
  const reqs=store.reqs.filter(r=>{ if(r.stage!==4) return false; const ts=deliveredTs(r)||r.createdAt||0; return ts>=from&&ts<=to; });
  if(!reqs.length){ notify('Boş','İndirilecek kayıt yok','err'); return; }
  const wb=XLSX.utils.book_new(); const rows=reqs.map(talepRow);
  const ws=XLSX.utils.json_to_sheet(rows.length?rows:[{'TLP No':'(veri yok)'}]);
  ws['!cols']=Object.keys(rows[0]||{'a':1}).map(k=>({wch:Math.max(12,Math.min(28,k.length+4))}));
  XLSX.utils.book_append_sheet(wb,ws,'Talepler');
  XLSX.writeFile(wb,'MYD_Arsiv_toplu_'+new Date().toISOString().slice(0,10)+'.xlsx');
  document.querySelectorAll('[id^="aysil_"]').forEach(b=>{ b.style.background='rgba(239,68,68,.08)'; b.style.borderColor='var(--red)'; b.style.color='var(--red)'; b.setAttribute('data-ready','1'); });
  notify('İndirildi',reqs.length+' talep Excel olarak kaydedildi','ok');
}
function arsivTopluSil(){
  const dlg=document.getElementById('arsivYonetimDlg');
  const from=dlg?._filtFrom||0, to=dlg?._filtTo||Infinity;
  const reqs=store.reqs.filter(r=>{ if(r.stage!==4) return false; const ts=deliveredTs(r)||r.createdAt||0; return ts>=from&&ts<=to; });
  if(!reqs.length){ notify('Boş','Silinecek kayıt yok','err'); return; }
  const fromLbl=from?new Date(from).toLocaleDateString('tr-TR'):'Tüm zamanlar';
  const toLbl=to===Infinity?'bugün':new Date(to).toLocaleDateString('tr-TR');
  if(!confirm('🗑 TOPLU SİLME\n\n'+fromLbl+' — '+toLbl+'\n'+reqs.length+' talep kalıcı olarak silinecek. Geri alınamaz.\n\nDevam edilsin mi?')) return;
  const ids=new Set(reqs.map(r=>r.id));
  tombstone([...ids]);
  store.reqs=store.reqs.filter(r=>!ids.has(r.id));
  save(); renderAll();
  document.getElementById('arsivYonetimDlg').style.display='none';
  notify('Silindi',reqs.length+' talep temizlendi','ok');
  if(store.reqs.filter(r=>r.stage===4).length>0) setTimeout(()=>openArsivYonetim(),400);
}

function arsivChkChange(){
  const chks=[...document.querySelectorAll('.ay-chk')];
  const sel=chks.filter(c=>c.checked).length;
  const all=document.getElementById('chkAll'); if(all) all.checked=sel===chks.length&&sel>0;
  const bi=document.getElementById('btnSeciliIndir'),bs=document.getElementById('btnSeciliSil');
  if(bi){bi.disabled=sel===0;bi.style.opacity=sel?'1':'.5';bi.style.color=sel?'var(--teal)':'var(--ink-dim)';bi.style.borderColor=sel?'var(--teal)':'var(--line2)';}
  if(bs){bs.disabled=sel===0;bs.style.opacity=sel?'1':'.5';bs.style.color=sel?'var(--red)':'var(--ink-dim)';bs.style.borderColor=sel?'var(--red)':'var(--line2)';}
}
function arsivChkAll(checked){
  document.querySelectorAll('.ay-chk').forEach(c=>c.checked=checked);
  arsivChkChange();
}
function arsivSeciliIndir(){
  const keys=[...document.querySelectorAll('.ay-chk:checked')].map(c=>c.getAttribute('data-key'));
  if(!keys.length) return;
  keys.forEach(k=>arsivIndir(k));
  notify('İndirildi',keys.length+' ay Excel olarak indirildi','ok');
}
function arsivSeciliSil(){
  const keys=[...document.querySelectorAll('.ay-chk:checked')].map(c=>c.getAttribute('data-key'));
  if(!keys.length) return;
  const AYLAR=['Ocak','Şubat','Mart','Nisan','Mayıs','Haziran','Temmuz','Ağustos','Eylül','Ekim','Kasım','Aralık'];
  const ozet=keys.map(k=>{ const [yr,mo]=k.split('-'); const r=_arsivAyReqs(k); return AYLAR[parseInt(mo)-1]+' '+yr+' ('+r.length+' talep)'; }).join('\n• ');
  const toplamReq=keys.reduce((s,k)=>s+_arsivAyReqs(k).length,0);
  if(!confirm('🗑 SEÇİLİ KAYITLARI SİL\n\n• '+ozet+'\n\nToplam: '+toplamReq+' talep kalıcı silinecek.\nGeri alınamaz!\n\nDevam edilsin mi?')) return;
  const ids=new Set(keys.flatMap(k=>_arsivAyReqs(k).map(r=>r.id)));
  tombstone([...ids]);
  store.reqs=store.reqs.filter(r=>!ids.has(r.id));
  save(); renderAll();
  document.getElementById('arsivYonetimDlg').style.display='none';
  notify('Silindi',keys.length+' ay · '+toplamReq+' talep temizlendi','ok');
  const kalanTeslim=store.reqs.filter(r=>r.stage===4).length;
  if(kalanTeslim>0) setTimeout(()=>openArsivYonetim(),400);
}

function _arsivAyReqs(key){
  const [yr,mo]=key.split('-');
  return store.reqs.filter(r=>{ if(r.stage!==4) return false; const d=new Date(deliveredTs(r)||r.createdAt||now()); return d.getFullYear()===parseInt(yr)&&d.getMonth()+1===parseInt(mo); });
}
function _arsivMarkReady(key){
  const btn=document.getElementById('aysil_'+key);
  if(btn){ btn.style.background='rgba(239,68,68,.08)'; btn.style.borderColor='var(--red)'; btn.style.color='var(--red)'; btn.setAttribute('data-ready','1'); }
}
function arsivIndir(key){
  const AYLAR=['Ocak','Şubat','Mart','Nisan','Mayıs','Haziran','Temmuz','Ağustos','Eylül','Ekim','Kasım','Aralık'];
  const [,mo]=key.split('-'); const reqs=_arsivAyReqs(key);
  const lbl=document.querySelector(`#aysil_${key}`)?.closest('tr')?.querySelector('td div')?.textContent||key;
  const wb=XLSX.utils.book_new();
  const rows=reqs.map(talepRow);
  const ws=XLSX.utils.json_to_sheet(rows.length?rows:[{'TLP No':'(veri yok)'}]);
  ws['!cols']=Object.keys(rows[0]||{'a':1}).map(k=>({wch:Math.max(12,Math.min(28,k.length+4))}));
  XLSX.utils.book_append_sheet(wb,ws,'Talepler');
  XLSX.writeFile(wb,'MYD_Arsiv_'+key+'.xlsx');
  _arsivMarkReady(key);
  notify('İndirildi',reqs.length+' talep Excel olarak kaydedildi','ok');
}
function arsivJsonIndir(key){
  const reqs=_arsivAyReqs(key);
  const blob=new Blob([JSON.stringify({reqs,exportDate:new Date().toISOString(),key},null,2)],{type:'application/json'});
  const url=URL.createObjectURL(blob); const a=document.createElement('a'); a.href=url; a.download='MYD_Arsiv_'+key+'.json';
  document.body.appendChild(a); a.click(); document.body.removeChild(a); setTimeout(()=>URL.revokeObjectURL(url),2000);
  _arsivMarkReady(key);
  notify('İndirildi',reqs.length+' talep JSON olarak kaydedildi','ok');
}
function arsivJsonYukle(input){
  const file=input.files[0]; if(!file) return;
  input.value=''; // tekrar aynı dosyayı seçebilmek için sıfırla
  const reader=new FileReader();
  reader.onload=e=>{
    try{
      const data=JSON.parse(e.target.result);
      const importReqs=data.reqs||[];
      if(!importReqs.length){ notify('Boş Dosya','JSON içinde talep bulunamadı','err'); return; }
      // Mevcut ID'leri topla
      const mevcut=new Map(store.reqs.map(r=>[r.id,r]));
      let yeni=0, guncellendi=0, atlandi=0;
      const t=now(); store.deleted=store.deleted||{};
      importReqs.forEach(r=>{
        if(!r.id) return;
        // Geri yükleme: bu kaydın eski silme kaydını (tombstone) temizle ve güncel say ki senkron tekrar silmesin
        if(store.deleted[r.id]){ delete store.deleted[r.id]; }
        if(!r._upd || r._upd<t) r._upd=t;
        if(!mevcut.has(r.id)){
          store.reqs.push(r); yeni++;
        } else {
          const m=mevcut.get(r.id);
          if((r._upd||0)>(m._upd||0)){ mevcut.set(r.id,r); guncellendi++; }
          else { atlandi++; }
        }
      });
      // Map'ten store'u güncelle (güncellenenler için)
      if(guncellendi>0) store.reqs=store.reqs.map(r=>mevcut.get(r.id)||r);
      save(); renderAll();
      const ozet=`${yeni} yeni eklendi${guncellendi?' · '+guncellendi+' güncellendi':''}${atlandi?' · '+atlandi+' atlandı (zaten var)':''}`;
      notify('Geri Yüklendi',data.key?data.key+' · '+ozet:ozet,'ok');
      document.getElementById('arsivYonetimDlg').style.display='none';
      setTimeout(()=>openArsivYonetim(),400);
    }catch(err){ notify('Hata','Geçersiz JSON dosyası: '+err.message,'err'); }
  };
  reader.readAsText(file);
}
function arsivSil(key){
  const btn=document.getElementById('aysil_'+key);
  const ready=btn&&btn.getAttribute('data-ready')==='1';
  const reqs=_arsivAyReqs(key);
  const lbl=btn?.closest('tr')?.querySelector('td div')?.textContent||key;
  const uyari=ready?'':'⚠ Bu ayı henüz indirmediniz! Yedek almadan siliyorsunuz.\n\n';
  if(!confirm(uyari+'🗑 SİLME ONAYI\n\n'+lbl+' — '+reqs.length+' teslim kaydı kalıcı olarak silinecek.\nBu işlem geri alınamaz.\n\nDevam edilsin mi?')) return;
  const ids=new Set(reqs.map(r=>r.id));
  tombstone([...ids]);
  store.reqs=store.reqs.filter(r=>!ids.has(r.id));
  save(); renderAll();
  document.getElementById('arsivYonetimDlg').style.display='none';
  notify('Silindi',lbl+' · '+reqs.length+' talep temizlendi','ok');
  // Arşiv hâlâ doluysa modalı yenile, boşsa kapat
  const kalanTeslim=store.reqs.filter(r=>r.stage===4).length;
  if(kalanTeslim>0) setTimeout(()=>openArsivYonetim(),400);
}

/* ============ HAFTALIK RAPOR ============ */
function weekLabel(){
  const e=new Date(), s=new Date(Date.now()-7*86400000);
  const f=d=>d.toLocaleDateString('tr-TR',{day:'2-digit',month:'long',year:'numeric'});
  return f(s)+' – '+f(e);
}
function buildSubject(type){
  const tl={genel:'Genel',uretim:'Üretim',nc:'NC Mühendislik'}[type];
  const R=(typeof kpiRangeTxt==='function')?kpiRangeTxt():weekLabel();
  return 'MYD Takımhane · '+tl+' Performans Raporu · '+R;
}
function outlookReport(type){
  const kpi=computeWeekKPI(store.reqs,type);
  const reportHtml=buildReportHTML(type,kpi);
  const tl={genel:'Genel Rapor',uretim:'Üretim Raporu',nc:'NC Mühendislik Raporu'}[type];
  const subject=buildSubject(type);
  const fname='MYD_Rapor_'+type+'_'+((typeof kpiRangeTxt==='function')?kpiRangeTxt().replace(/[^\d]+/g,'_'):new Date().toISOString().slice(0,10))+'.html';
  const cfg=loadEmailCfg();
  const to=(cfg[type+'_recips']||cfg.genel_recips||'').trim();
  function utf8b64(s){return btoa(unescape(encodeURIComponent(s)));}
  const encSubject='=?UTF-8?B?'+utf8b64(subject)+'?=';
  const b64=utf8b64(reportHtml).match(/.{1,76}/g).join('\r\n');
  const bd='----HMS_'+Date.now();
  const _R=(typeof kpiRangeTxt==='function')?kpiRangeTxt():weekLabel(), _B=(document.getElementById('kpi_bolum')||{}).value||'Tüm bölümler';
  const body='Merhaba,\r\n\r\n'+tl+' ekte yer almaktadır.\r\n\r\nTarih aralığı: '+_R+'\r\nBölüm: '+_B+'\r\n\r\nİyi çalışmalar,\r\nMYD Takımhane Sistemi';
  const eml=[
    'MIME-Version: 1.0',
    'Date: '+new Date().toUTCString(),
    'Subject: '+encSubject,
    'To: '+to,
    'X-Unsent: 1',
    'Content-Type: multipart/mixed; boundary="'+bd+'"',
    '',
    '--'+bd,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    '',body,'',
    '--'+bd,
    'Content-Type: text/html; charset=UTF-8; name="'+fname+'"',
    'Content-Transfer-Encoding: base64',
    'Content-Disposition: attachment; filename="'+fname+'"',
    '',b64,'',
    '--'+bd+'--'
  ].join('\r\n');
  const blob=new Blob([eml],{type:'message/rfc822'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');a.href=url;a.download=fname.replace('.html','.eml');document.body.appendChild(a);a.click();document.body.removeChild(a);
  setTimeout(()=>URL.revokeObjectURL(url),3000);
  let dlg=document.getElementById('outlookDlg');
  if(!dlg){dlg=document.createElement('div');dlg.id='outlookDlg';dlg.style.cssText='display:none;position:fixed;inset:0;background:rgba(0,0,0,.72);z-index:9999;align-items:center;justify-content:center;padding:20px';document.body.appendChild(dlg);}
  dlg.innerHTML=`<div style="background:var(--panel);border:1px solid var(--line2);border-radius:14px;padding:26px;max-width:430px;width:100%;box-shadow:0 20px 50px rgba(0,0,0,.4)">
    <div style="font-family:var(--display);font-size:16px;color:var(--ink);margin-bottom:4px">📎 Outlook ile Gönder</div>
    <div style="font-size:12px;color:var(--ink-dim);margin-bottom:18px">${esc(subject)}</div>
    <div style="display:flex;flex-direction:column;gap:9px;margin-bottom:22px">
      <div style="display:flex;gap:12px;padding:11px 14px;background:rgba(34,194,166,.08);border:1px solid rgba(34,194,166,.3);border-radius:9px;align-items:flex-start">
        <span style="flex-shrink:0;font-size:18px">✅</span>
        <div><div style="font-size:13px;font-weight:600;color:var(--teal)">EML dosyası indirildi</div><div style="font-size:12px;color:var(--ink-dim);margin-top:2px">${esc(fname.replace('.html','.eml'))} — rapor ek olarak içinde hazır</div></div>
      </div>
      <div style="display:flex;gap:12px;padding:11px 14px;background:var(--bg);border:1px solid var(--line2);border-radius:9px;align-items:center">
        <span style="flex-shrink:0;font-size:18px">2️⃣</span>
        <div style="font-size:13px;color:var(--ink)">İndirilenler klasöründeki <b>.eml</b> dosyasına <b>çift tıklayın</b> → Outlook açılır</div>
      </div>
      <div style="display:flex;gap:12px;padding:11px 14px;background:var(--bg);border:1px solid var(--line2);border-radius:9px;align-items:center">
        <span style="flex-shrink:0;font-size:18px">3️⃣</span>
        <div style="font-size:13px;color:var(--ink)">Outlook'ta <b>İlet</b> butonuna tıklayın → konu, alıcı ve ek hazır → <b>Gönder</b></div>
      </div>
    </div>
    <button onclick="document.getElementById('outlookDlg').style.display='none'" style="width:100%;padding:13px;background:var(--amber);border:none;border-radius:9px;color:var(--navy);cursor:pointer;font-size:14px;font-weight:700">Tamam</button>
  </div>`;
  dlg.style.display='flex';
}

function computeWeekKPI(reqs,type){
  const ws=Date.now()-7*24*3600000;
  let wr=reqs.filter(r=>r.createdAt>=ws);
  if(type==='uretim') wr=wr.filter(r=>r.source!=='nc');
  if(type==='nc') wr=wr.filter(r=>r.source==='nc');
  const del=wr.filter(r=>r.stage===4);
  const delTimes=del.map(r=>{const d=deliveredTs(r);return d?(d-r.createdAt)/3600000:null;}).filter(Boolean);
  const avgPrep=delTimes.length?(delTimes.reduce((a,b)=>a+b,0)/delTimes.length):0;
  const onTimeCnt=del.filter(r=>!r.escalated).length;
  const onTimePct=del.length?Math.round(onTimeCnt/del.length*100):null;
  const depts={};
  wr.forEach(r=>{
    const d=machineDept(r.tezgah)||'Diğer';
    if(!depts[d])depts[d]={total:0,del:0,esc:0,requesters:new Set()};
    depts[d].total++;
    if(r.stage===4)depts[d].del++;
    if(r.escalated)depts[d].esc++;
    if(r.olusturan&&r.olusturan.ad) depts[d].requesters.add(r.olusturan.ad);
  });
  // Set → Array
  Object.values(depts).forEach(d=>{d.requesters=[...d.requesters];});
  const st=Array(5).fill(0).map(()=>({s:0,n:0}));
  del.forEach(r=>{if(!r.history||r.history.length<2)return;for(let i=1;i<r.history.length;i++){const si=r.history[i-1].stage;if(si<5){st[si].s+=(r.history[i].ts-r.history[i-1].ts)/3600000;st[si].n++;}}});
  const stageAvg=st.map(s=>s.n?+(s.s/s.n).toFixed(2):0);
  const alerts=[];
  const maxSt=Math.max(...stageAvg);
  if(maxSt>2){const si=stageAvg.indexOf(maxSt);alerts.push(`<b>${STAGES[si].short}</b> aşaması ortalama ${maxSt.toFixed(1)} saat — en yavaş aşama.`);}
  Object.entries(depts).forEach(([dn,v])=>{if(!v.del||v.total<3)return;const p=Math.round((v.del-v.esc)/v.del*100);if(p<85)alerts.push(`<b>${dn}</b> zamanında teslim %${p} — hedefin altında.`);});
  const holdCnt=wr.filter(r=>isHeld(r)).length;
  if(holdCnt>3)alerts.push(`Bu hafta <b>${holdCnt}</b> talep beklemede — stok sıkıntısı olabilir.`);
  return{total:wr.length,delivered:del.length,onTimePct,avgPrep:+avgPrep.toFixed(1),lateCnt:wr.filter(r=>r.stage<4&&isLate(r)).length,holdCnt,depts,stageAvg,alerts};
}
/* Rapor anteti — uygulama başlığıyla aynı görünüm; logo gömülü (e-postada da görünür) */
function _repLogo(){
  // uygulamadaki logo (şirket logosu yüklüyse o). Gömülü resim ise aynen, değilse sunucudaki tam adres
  try{ const src=brandLogoSrc(); return /^data:image/.test(src)?src:new URL(src,location.href).href; }catch(e){ return ''; }
}
function _repHead(tl,R,bol){
  const lg=_repLogo(), F="'Segoe UI',Arial,sans-serif";
  // uygulama başlığıyla aynı: koyu zemin, beyaz yuvarlak köşeli logo kutusu, büyük harf başlık, turuncu alt çizgi
  return '<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;background:#0d1117;border-radius:12px 12px 0 0;margin:0 0 4px">'
    +'<tr><td style="padding:14px 4px 14px 18px;width:1%;white-space:nowrap;vertical-align:middle">'
      +'<div style="display:inline-block;background:#fff;border-radius:10px;padding:5px 12px;box-shadow:0 4px 14px rgba(0,0,0,.45);line-height:0">'
      +(lg?'<img src="'+lg+'" alt="MYD" height="28" style="height:28px;width:auto;max-width:none;min-width:60px;display:block">':'<b style="font:900 20px '+F+';color:#0d1117;line-height:28px">MYD</b>')+'</div></td>'
    +'<td style="padding:14px 10px;vertical-align:middle;font-family:'+F+'">'
      +'<div style="font-size:21px;font-weight:800;letter-spacing:.8px;line-height:1;text-transform:uppercase;color:#fff">Takımhane Talep &amp; Takip</div>'
      +'<div style="font-size:9.5px;color:rgba(255,255,255,.45);letter-spacing:2.5px;text-transform:uppercase;margin-top:5px;font-weight:700">Setup · Tool Request &amp; Tracking</div></td>'
    +'<td style="padding:14px 18px;text-align:right;vertical-align:middle;font-family:'+F+';white-space:nowrap">'
      +'<div style="display:inline-block;text-align:left;background:rgba(255,176,32,.08);border:1px solid rgba(255,176,32,.25);border-left:3px solid #ffb020;border-radius:8px;padding:7px 12px">'
      +'<div style="font-size:10px;color:#ffb020;font-weight:700;letter-spacing:1px;text-transform:uppercase">'+esc(tl)+'</div>'
      +'<div style="font-size:14px;color:#fff;font-weight:700;margin-top:2px">'+esc(R)+'</div>'
      +'<div style="font-size:11px;color:rgba(255,255,255,.6);margin-top:1px">'+esc(bol)+(tenantName?' · '+esc(tenantName):'')+'</div></div></td></tr>'
    +'<tr><td colspan="3" style="height:3px;background:#ff7a1a;font-size:0;line-height:0">&nbsp;</td></tr></table>'
    +'<div style="font:700 12px '+F+';letter-spacing:1.5px;text-transform:uppercase;color:var(--ink-mut,#64748b);margin:14px 2px 10px">Takımhane Performansı</div>';
}
function buildReportHTML(type,kpi){
  const tl={genel:'Genel Rapor',uretim:'Üretim Raporu',nc:'NC Mühendislik Raporu'}[type]||'Rapor';
  const v=document.getElementById('view-kpi'); if(!v) return '<p>Performans ekranı bulunamadı</p>';
  const was=v.getAttribute('style')||'', hidden=getComputedStyle(v).display==='none';
  if(hidden) v.setAttribute('style','display:block;position:absolute;left:-10000px;top:0;width:1180px');
  try{ renderKPI(); }catch(e){}
  const clone=v.cloneNode(true);
  if(hidden) v.setAttribute('style',was);
  clone.removeAttribute('id'); clone.removeAttribute('style');
  clone.querySelectorAll('button,select,input,script,.kpi-rbar,.filterbar').forEach(x=>x.remove());
  clone.querySelectorAll('.kpanel').forEach(p=>{ if(/Takımhane personeli/i.test(p.textContent.slice(0,80))) p.remove(); });
  clone.querySelectorAll('[onclick]').forEach(x=>x.removeAttribute('onclick'));
  clone.querySelectorAll('th').forEach(x=>x.classList.remove('srt-d','srt-a'));
  // tablolar: zaman tabloları kendi sırasında, diğerleri iş sayısına göre çoktan aza
  clone.querySelectorAll('table').forEach(t=>{
    const hr=(t.tHead&&t.tHead.rows[0])||t.rows[0]; if(!hr) return; const H=Array.from(hr.cells).map(c=>c.textContent.toLocaleLowerCase('tr'));
    if(/gün|tarih|hafta|ay\b|vardiya|saat/.test(H[0]||'')) return;
    let ci=H.findIndex((h,i)=>i>0&&/teslim|iş|toplam|adet/.test(h)); if(ci<0) ci=H.findIndex((h,i)=>i>0); if(ci<0) return;
    const body=t.tBodies[0]&&t.tBodies[0]!==hr.parentNode?t.tBodies[0]:null; const rows=body?Array.from(body.rows):Array.from(t.rows).slice(1);
    const nv=r=>{ const x=String(r.cells[ci]?r.cells[ci].textContent:'').replace(/[^\d,.-]/g,'').replace(/\./g,'').replace(',','.'); return +x||0; };
    rows.sort((x,y)=>nv(y)-nv(x)); const host=body||(rows[0]&&rows[0].parentNode); if(host) rows.forEach(r=>host.appendChild(r));
  });
  // uygulamanın kendi stil kuralları (yalnız bu ekranı ilgilendirenler) rapora gömülür — görünüm ekranla aynı olur
  const RX=/(\.kp|\.ktab|\.kpanel|\.stat|\.kpi|\.s-|\.mu\b|\.r\b|\.n\b|\.l\b|\.sub\b|\bth\b|\btd\b|\btable\b)/;
  let css='';
  for(const sh of Array.from(document.styleSheets)){ let rs; try{ rs=sh.cssRules; }catch(e){ continue; }
    for(const r of Array.from(rs||[])){ if(r.type===1&&RX.test(r.selectorText)&&!/::after|::before|:hover/.test(r.selectorText)) css+=r.cssText+'\n'; } }
  const vars={}; (css.match(/--[a-z0-9-]+/gi)||[]).forEach(n=>{ vars[n]=1; });
  const rs=getComputedStyle(document.documentElement);
  let root=''; Object.keys(vars).forEach(n=>{ const x=rs.getPropertyValue(n).trim(); if(x) root+=n+':'+x+';'; });
  const R=(typeof kpiRangeTxt==='function')?kpiRangeTxt():weekLabel(), bol=(document.getElementById('kpi_bolum')||{}).value||'Tüm bölümler';
  return '<style>'+css
    +'.rep{'+root+'font-family:'+getComputedStyle(document.body).getPropertyValue('font-family')+';background:var(--bg,#f4f6f9);color:var(--ink,#0f172a);padding:0 0 14px;box-sizing:border-box;width:100%;border-radius:12px;overflow:hidden}'
    +'.rep .l,.rep .sub,.rep small,.rep h3,.rep .kpanel-h{font-family:inherit}.rep>.rep-b{padding:0 16px}.rep .kpanel{margin:0 0 12px}.rep .kp-cards,.rep #kpiCards{margin-bottom:12px}'
    +'.rep *{box-sizing:border-box;max-width:100%}.rep table{width:100%}.rep .kp-ch{overflow:hidden}.rep td,.rep th{overflow-wrap:normal}'
    +'@page{size:A4 landscape;margin:8mm}@media print{.rep{padding:0}.rep .kpanel{break-inside:avoid}}</style>'
    +'<div class="rep">'+_repHead(tl,R,bol)
    +'<div class="rep-b">'+clone.innerHTML+'<div style="font-size:10px;opacity:.55;margin-top:6px;text-align:right">MYD Takımhane · '+_kpiDmy(now())+' tarihinde hazırlandı</div></div></div>';
}
function openReportPDF(type){
  const kpi=computeWeekKPI(store.reqs,type);
  const w=window.open('','_blank','width=920,height=720');
  w.document.write(buildReportHTML(type,kpi)); w.document.close();
}
/* ── E-posta (v243): ayarlar şirket bazlı olarak SUNUCUDA durur. Her şirket kendi gönderici hesabını girer;
   gönderici şifresi sunucuda şifreli saklanır, tarayıcıya geri gelmez. ── */
let MAILCFG=null;
/* v244: rapor sunucuda hazırlanır (Outlook'ta düzgün görünen gövde + PDF eki). Dönem ve bölüm Performans ekranındaki seçimden alınır. */
function _repSel(){ let R=[0,now()]; try{ R=kpiRange(); }catch(e){} const dept=(document.getElementById('kpi_bolum')||{}).value||'';
  /* v245: elle seçilen günler Türkiye saatine göre gönderilir (sunucu raporu TR saatiyle yazar; bilgisayar saati farklı olsa da dönem kaymaz) */
  const tr=(iso,end)=>{ const p=iso.split('-').map(Number); return Date.UTC(p[0],p[1]-1,p[2]+(end?1:0))-3*3600000-(end?1:0); };
  if(_kpiFrom) R[0]=tr(_kpiFrom,0); if(_kpiTo) R[1]=Math.min(tr(_kpiTo,1),now());
  return {from:R[0]||0,to:R[1]||now(),dept}; }
function sendPerfMail(type,recipients,btn){
  if(!SERVER_MODE||!authToken){ notify('Sunucu Gerekli','E-posta gönderimi için sunucu bağlantısı gerekir','err'); return Promise.resolve(); }
  if(MAILCFG&&!MAILCFG.ready){ notify('Gönderici yok','Ayarlar → E-posta bölümünden gönderici hesabını tanımlayın','err'); return Promise.resolve(); }
  const sel=_repSel(); notify('Rapor hazırlanıyor…',kpiRangeTxt()+' · PDF ekiyle gönderiliyor','info');
  const old=btn?btn.textContent:''; if(btn){ btn.disabled=true; btn.textContent='Gönderiliyor…'; }
  return _repFetch('/api/report/send',Object.assign({type,recipients:recipients||''},sel))
    .then(d=>{ notify('Rapor gönderildi','Alıcılar: '+(d.to||[]).join(', '),'ok'); return d; })
    .catch(e=>notify('Gönderilemedi',e.message,'err'))
    .finally(()=>{ if(btn){ btn.disabled=false; btn.textContent=old; } });
}
/* v245: rapor isteği — süre sınırı + anlaşılır hata (sunucu JSON dönmezse de) */
function _repFetch(url,body){
  const ac=(typeof AbortController!=='undefined')?new AbortController():null, tm=setTimeout(()=>{ try{ ac&&ac.abort(); }catch(e){} },120000);
  return fetch(url,{method:'POST',headers:getAuthHeaders(),body:JSON.stringify(body),signal:ac?ac.signal:undefined})
    .then(r=>r.text().then(t=>{ let d={}; try{ d=JSON.parse(t); }catch(e){}
      if(r.status===401){ handle401(); throw new Error('Oturum sona erdi'); }
      if(!r.ok||!d.ok) throw new Error(d.error||('Sunucu yanıtı: HTTP '+r.status)); return d; }))
    .catch(e=>{ throw new Error(e&&e.name==='AbortError'?'Sunucu 2 dakikada yanıt vermedi':(/Failed to fetch|NetworkError/i.test(String(e&&e.message))?'Sunucu bağlantısı yok':(e&&e.message)||'Gönderilemedi')); })
    .finally(()=>clearTimeout(tm));
}
/* v245: sunucudan PDF indir (oturum başlığıyla) */
function _repPdf(url,name,btn){
  if(!SERVER_MODE||!authToken){ notify('Sunucu Gerekli','PDF sunucuda hazırlanır','err'); return; }
  const old=btn?btn.textContent:''; if(btn){ btn.disabled=true; btn.textContent='Hazırlanıyor…'; }
  const hd=Object.assign({},getAuthHeaders()); delete hd['Content-Type'];
  fetch(url,{headers:hd}).then(r=>{ if(r.status===401){ handle401(); throw new Error('Oturum sona erdi'); }
      if(!r.ok) return r.text().then(t=>{ let d={}; try{ d=JSON.parse(t); }catch(e){} throw new Error(d.error||('HTTP '+r.status)); }); return r.blob(); })
    .then(b=>{ const u=URL.createObjectURL(b), a=document.createElement('a'); a.href=u; a.download=name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(u),4000); notify('PDF hazır',name,'ok'); })
    .catch(e=>notify('PDF alınamadı',e.message,'err'))
    .finally(()=>{ if(btn){ btn.disabled=false; btn.textContent=old; } });
}
function _lastTo(k,v){ try{ if(v!=null){ safeStorage.set('myd_to_'+k,v); return v; } return safeStorage.get('myd_to_'+k)||''; }catch(e){ return ''; } }
window._repPdf=_repPdf;
function sendEmailReport(type){
  const cfg=loadEmailCfg();
  const recips=(cfg[type+'_recips']||cfg.genel_recips||'').trim();
  if(!recips){notify('Alıcı Yok','Ayarlar → E-posta bölümünden alıcı ekleyin','err');return;}
  sendPerfMail(type,recips);
}
/* Eski sürümde ayarlar yalnız bu tarayıcıda (hms_email_cfg) tutuluyordu — okunabilir kalsın, taşıma için */
function _legacyEmailCfg(){try{return JSON.parse(safeStorage.get('hms_email_cfg')||'{}')||{}}catch{return{}}}
/* Rapor menüsü ve Outlook taslağı için alıcılar: sunucudaki şirket ayarı, yoksa eski yerel ayar */
function loadEmailCfg(){
  if(MAILCFG&&MAILCFG.configured) return {genel_recips:MAILCFG.genel||'',uretim_recips:MAILCFG.uretim||'',nc_recips:MAILCFG.nc||''};
  const L=_legacyEmailCfg(); return {genel_recips:L.genel_recips||'',uretim_recips:L.uretim_recips||'',nc_recips:L.nc_recips||''};
}
function mailCfgFetch(){
  if(!SERVER_MODE||!authToken) return Promise.resolve(null);
  return fetch('/api/mail-settings',{headers:getAuthHeaders()}).then(r=>{ if(r.status===401){ handle401(); return null; } return r.ok?r.json():null; })
    .then(d=>{ if(d&&d.ok) MAILCFG=d; return MAILCFG; }).catch(()=>null);
}
window.mailCfgFetch=mailCfgFetch;
setTimeout(function(){ try{ if(SERVER_MODE&&authToken) mailCfgFetch(); }catch(e){} },4000);
const MAIL_PRESETS={gmail:{host:'smtp.gmail.com',port:465},yandex:{host:'smtp.yandex.com',port:465},yaani:{host:'smtp.yaani.com',port:465}};
function mailPreset(v){ const P=MAIL_PRESETS[v]; if(!P) return; const h=document.getElementById('em_host'), pt=document.getElementById('em_port'); if(h) h.value=P.host; if(pt) pt.value=P.port; mailHint(); }
function mailHint(){
  const h=String((document.getElementById('em_host')||{}).value||'').toLowerCase(), u=String((document.getElementById('em_user')||{}).value||'').toLowerCase(), el=document.getElementById('em_hint'); if(!el) return;
  let t='';
  if(/outlook|office365|hotmail|live\.com/.test(h)||/@(hotmail|outlook|live|msn)\./.test(u)) t='⚠ Microsoft (Hotmail / Outlook.com) uygulamaların şifreyle mail göndermesine izin vermiyor. Gmail, Yandex veya şirket alan adınızın e-postasını kullanın.';
  else if(/gmail/.test(h)||/@gmail\./.test(u)) t='Gmail: Google hesabında 2 adımlı doğrulamayı açın, sonra myaccount.google.com/apppasswords adresinden 16 haneli uygulama şifresi oluşturup buraya yazın. Normal Gmail şifresi çalışmaz.';
  else if(/yandex/.test(h)) t='Yandex: Yandex ID → Güvenlik → Uygulama şifreleri bölümünden "Posta" için şifre oluşturun.';
  else if(h) t='Şirket e-postası: sunucu adı, port ve şifreyi BT biriminizden / hosting panelinizden alın (genelde mail.alanadiniz.com, port 465 veya 587).';
  el.textContent=t; el.style.display=t?'block':'none';
}
function mailStatusHTML(c){
  if(!c) return '<div class="xls-note">Sunucuya bağlanılamadı — ayarlar şu an yüklenemiyor.</div>';
  const used=' · bugün '+c.usedToday+'/'+c.limit+' gönderim';
  if(c.route==='own') return '<div style="background:rgba(34,194,166,.08);border:1px solid rgba(34,194,166,.3);border-radius:8px;padding:10px 13px;font-size:12.5px;color:var(--teal)">✓ Raporlar şirketinizin hesabından gider: <b>'+esc(c.senderName?c.senderName+' <'+c.sender+'>':c.sender)+'</b>'+used+'</div>';
  if(c.route==='central') return '<div style="background:rgba(34,194,166,.08);border:1px solid rgba(34,194,166,.3);border-radius:8px;padding:10px 13px;font-size:12.5px;color:var(--teal)">✓ Raporlar MYD merkezi hesabından gider: <b>'+esc(c.sender)+'</b>'+used+'<div style="color:var(--ink-mut);margin-top:4px">İsterseniz aşağıya kendi hesabınızı girebilirsiniz; girerseniz o kullanılır.</div></div>';
  return '<div style="background:rgba(242,92,84,.08);border:1px solid rgba(242,92,84,.3);border-radius:8px;padding:10px 13px;font-size:12.5px;color:var(--red,#f25c54)">⚠ Gönderici hesabı tanımlı değil. Rapor maili gönderebilmek için aşağıya şirketinizin e-posta hesabını girin.</div>';
}
function _emFill(c){
  const set=(id,v)=>{ const el=document.getElementById(id); if(el) el.value=(v==null?'':v); };
  const st=document.getElementById('em_status'); if(st) st.innerHTML=mailStatusHTML(c);
  if(!c) return;
  set('em_host',c.smtp.host); set('em_port',c.smtp.port||465); set('em_user',c.smtp.user); set('em_from',c.smtp.fromName); set('em_pass','');
  const pw=document.getElementById('em_pass'); if(pw) pw.placeholder=c.smtp.passSet?'Kayıtlı — değiştirmek için yazın':'Uygulama şifresi';
  set('em_genel',c.genel); set('em_uretim',c.uretim); set('em_nc',c.nc); set('em_reply',c.replyTo); set('em_freq',c.freq||''); set('em_day',c.day||'1'); set('em_time',c.time||'08:00'); emFreqUI();
  const tt=document.getElementById('em_testTo'); if(tt&&!tt.value) tt.value=c.replyTo||((c.genel||'').split(',')[0]||'').trim()||(currentUser&&currentUser.email)||'';
  const ls=document.getElementById('em_last'); if(ls) ls.innerHTML=(c.lastSent?'Son otomatik gönderim: '+esc(c.lastSent.split('-').reverse().join('.')):'')+(c.lastError?'<div style="color:var(--red,#f25c54);margin-top:3px">Son hata: '+esc(c.lastError)+'</div>':'');
  const ro=!c.canEdit; document.querySelectorAll('#cfgp-eposta input, #cfgp-eposta select').forEach(el=>{ if(el.id!=='em_testTo') el.disabled=ro; });
  document.querySelectorAll('#cfgp-eposta [data-em-edit]').forEach(el=>{ el.style.display=ro?'none':''; });
  mailHint();
  EMSUBS=JSON.parse(JSON.stringify(c.subs||[])); emSubsRender(); emLogRender(c);
}
function emFreqUI(){
  const f=(document.getElementById('em_freq')||{}).value||'', d=document.getElementById('em_day'), n=document.getElementById('em_freqNote');
  if(d) d.style.display=f==='weekly'?'':'none';
  const t={daily:'Her gün seçilen saatte <b>dünün</b> raporu gider.',weekly:'Her hafta seçilen gün ve saatte <b>son 7 günün</b> raporu gider.',monthly:'Her ayın 1\'inde seçilen saatte <b>geçen ayın</b> raporu gider.'}[f];
  if(n) n.innerHTML=t?t+' Genel rapor Genel alıcılara, Üretim raporu Üretim alıcılarına, NC raporu NC alıcılarına gider · PDF eki ile · Türkiye saati.':'Otomatik gönderim kapalı.';
}
window.emFreqUI=emFreqUI;

/* ── v245/246: Rol bazlı abonelikler — kısa liste, düzenleme açılır pencerede, alıcılar etiket (çoklu) ── */
let EMSUBS=[];
const _EM_GUN=['Pazar','Pazartesi','Salı','Çarşamba','Perşembe','Cuma','Cumartesi'];
const _EM_REP={perf:'Performans',oee:'OEE',both:'Performans + OEE'}, _EM_TYP={genel:'Genel',uretim:'Üretim',nc:'NC'}, _EM_FQ={daily:'Her gün',weekly:'Her hafta',monthly:'Her ay'};
function _emTo(x){ return String(x||'').split(/[,;\s]+/).map(t=>t.trim()).filter(Boolean); }
function emSubsRender(){
  const host=document.getElementById('em_subs'); if(!host) return;
  const ro=!(MAILCFG&&MAILCFG.canEdit), on=EMSUBS.filter(x=>x.on!==false).length;
  const sm=document.getElementById('em_subsSum'); if(sm) sm.textContent=EMSUBS.length?(EMSUBS.length+' abonelik · '+on+' açık'):'kapalı';
  if(!EMSUBS.length){ host.innerHTML='<div class="xls-note" style="padding:10px;border:1px dashed var(--line2);border-radius:10px;text-align:center">Henüz abonelik yok.</div>'; return; }
  host.innerHTML='<div style="border:1px solid var(--line2);border-radius:10px;overflow:hidden">'+EMSUBS.map((x,i)=>{
    const to=_emTo(x.to), col=x.rep==='oee'?'#22c2a6':x.rep==='both'?'#f97316':'#ffb020';
    const when=(_EM_FQ[x.freq]||'')+(x.freq==='weekly'?' '+_EM_GUN[+x.day||0]:'')+' '+esc(x.time||'');
    const st=x.lastError?'<span style="color:var(--red,#f25c54)">✗ hata</span>':(x.lastSent?'<span style="color:var(--teal)">✓ '+esc(x.lastSent.split('-').reverse().join('.'))+'</span>':'');
    return '<div style="display:flex;align-items:center;gap:10px;padding:9px 10px;border-top:'+(i?'1px solid var(--line)':'0')+';opacity:'+(x.on===false?.55:1)+'">'
      +'<span style="width:4px;align-self:stretch;border-radius:2px;background:'+col+'"></span>'
      +'<button type="button" onclick="emSubEdit('+i+')" style="flex:1;min-width:0;text-align:left;background:none;border:0;color:var(--ink);cursor:pointer;padding:0">'
        +'<div style="font-weight:700;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'+esc(x.ad||'Abonelik')+'</div>'
        +'<div style="font-size:11.5px;color:var(--ink-mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'+_EM_REP[x.rep||'perf']+' · '+esc(x.dept||'Tüm bölümler')+' · '+when+' · '+(to.length?to.length+' alıcı':'<b style="color:var(--amber)">alıcı yok</b>')+(st?' · '+st:'')+'</div></button>'
      +(ro?'':'<label title="Açık / kapalı" style="display:flex;align-items:center;cursor:pointer"><input type="checkbox"'+(x.on!==false?' checked':'')+' onchange="emSubToggle('+i+',this.checked)" style="width:18px;height:18px"></label>'
        +'<button class="btn ghost" style="width:auto;height:32px;padding:0 10px" title="Şimdi gönder" onclick="emSubRun('+i+',this)">▶</button>')
      +'</div>'; }).join('')+'</div>';
}
function _emNewSub(o){ return Object.assign({id:'s'+Date.now().toString(36)+Math.random().toString(36).slice(2,5),ad:'',to:'',rep:'both',type:'uretim',dept:'',freq:'daily',day:'1',time:'07:45',on:true},o||{}); }
function emSubToggle(i,v){ if(!EMSUBS[i]) return; EMSUBS[i].on=v; emSubsSave(true).then(()=>notify(v?'Açıldı':'Kapatıldı',EMSUBS[i]?EMSUBS[i].ad:'','ok')).catch(()=>{}); }
/* Düzenleme penceresi */
let _emEd=null;
function emSubEdit(i){
  if(!(MAILCFG&&MAILCFG.canEdit)&&i<0) return;
  _emEd={i, x:JSON.parse(JSON.stringify(i>=0?EMSUBS[i]:_emNewSub())), to:_emTo(i>=0?EMSUBS[i].to:'')};
  const ov=document.createElement('div'); ov.className='o4-ov'; ov.id='emSubOv'; ov.onclick=e=>{ if(e.target===ov) ov.remove(); };
  ov.innerHTML='<div class="o4-md" style="max-width:520px;max-height:calc(100vh - 24px);overflow-y:auto;box-sizing:border-box"><div class="o4-ch"><h3>'+(i>=0?'✎ Aboneliği düzenle':'＋ Yeni abonelik')+'</h3><button class="o4-x" aria-label="Kapat" onclick="this.closest(\'.o4-ov\').remove()">×</button></div><div id="emEdBody"></div></div>';
  document.body.appendChild(ov); _emEdDraw();
}
function _emEdDraw(){
  const B=document.getElementById('emEdBody'); if(!B||!_emEd) return; const x=_emEd.x, ro=!(MAILCFG&&MAILCFG.canEdit), dis=ro?' disabled':'';
  const deps=((store.config&&store.config.departments)||[]).map(d=>d.name).filter(Boolean);
  const opt=(v,L)=>L.map(q=>'<option value="'+esc(q[0])+'"'+(String(v)===String(q[0])?' selected':'')+'>'+esc(q[1])+'</option>').join('');
  const seg=(k,L)=>'<div style="display:flex;gap:6px;flex-wrap:wrap">'+L.map(q=>'<button type="button"'+dis+' onclick="_emEdSet(\''+k+'\',\''+q[0]+'\')" style="flex:1;min-width:90px;height:38px;border-radius:9px;cursor:pointer;font:inherit;font-size:12.5px;font-weight:600;border:1px solid '+(x[k]===q[0]?'var(--amber)':'var(--line2)')+';background:'+(x[k]===q[0]?'rgba(255,176,32,.14)':'var(--bg2)')+';color:'+(x[k]===q[0]?'var(--amber)':'var(--ink)')+'">'+q[1]+'</button>').join('')+'</div>';
  const L='display:flex;flex-direction:column;gap:5px;font-size:11.5px;color:var(--ink-mut);font-weight:600';
  B.innerHTML='<div style="display:flex;flex-direction:column;gap:12px">'
    +'<label style="'+L+'">Rol / kişi adı<input id="emEdAd"'+dis+' value="'+esc(x.ad||'')+'" placeholder="ör. 5 Eksen Bölüm Şefi" oninput="_emEd.x.ad=this.value"></label>'
    +'<div style="'+L+'">Alıcılar <span style="font-weight:400">— yazıp Enter, virgül veya boşluk; birden çok adres eklenebilir</span>'
      +'<div onclick="document.getElementById(\'emEdTo\').focus()" style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;min-height:42px;padding:6px 8px;border:1px solid var(--line2);border-radius:9px;background:var(--bg2);cursor:text">'
      +_emEd.to.map((t,j)=>{ const ok=/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(t); return '<span style="display:inline-flex;align-items:center;gap:4px;padding:3px 4px 3px 9px;border-radius:14px;font-size:12px;font-weight:500;background:'+(ok?'rgba(34,194,166,.12)':'rgba(242,92,84,.14)')+';color:'+(ok?'var(--ink)':'var(--red,#f25c54)')+';border:1px solid '+(ok?'rgba(34,194,166,.35)':'rgba(242,92,84,.4)')+'">'+esc(t)+(ro?'':'<button type="button" aria-label="'+esc(t)+' kaldır" onclick="event.stopPropagation();_emEdRm('+j+')" style="border:0;background:none;color:inherit;cursor:pointer;font-size:14px;padding:0 4px">×</button>')+'</span>'; }).join('')
      +(ro?'':'<input id="emEdTo" type="email" autocomplete="off" placeholder="'+(_emEd.to.length?'başka adres…':'ad@firma.com')+'" style="flex:1;min-width:150px;border:0;background:none;height:28px;padding:0;box-shadow:none" onkeydown="_emEdKey(event,this)" onblur="_emEdAdd(this)" onpaste="setTimeout(()=>_emEdAdd(this),0)">')
      +'</div></div>'
    +'<div style="'+L+'">Rapor'+seg('rep',[['perf','Performans'],['oee','OEE'],['both','Perf. + OEE']])+'</div>'
    +(x.rep==='oee'?'':'<div style="'+L+'">Performans raporu türü'+seg('type',[['genel','Genel'],['uretim','Üretim'],['nc','NC Mühendislik']])+'</div>')
    +'<label style="'+L+'">Bölüm<select'+dis+' onchange="_emEd.x.dept=this.value">'+opt(x.dept||'',[['','Tüm bölümler']].concat(deps.map(d=>[d,d])))+'</select></label>'
    +'<div style="'+L+'">Sıklık'+seg('freq',[['daily','Her gün (dün)'],['weekly','Her hafta (7 gün)'],['monthly','Her ay (geçen ay)']])+'</div>'
    +'<div style="display:flex;gap:10px">'
      +(x.freq==='weekly'?'<label style="'+L+';flex:1">Gün<select'+dis+' onchange="_emEd.x.day=this.value">'+opt(x.day||'1',[1,2,3,4,5,6,0].map(g=>[String(g),_EM_GUN[g]]))+'</select></label>':'')
      +'<label style="'+L+';flex:1">Saat (ss:dd)<input'+dis+' inputmode="numeric" maxlength="5" value="'+esc(x.time||'08:00')+'" placeholder="07:45" oninput="_emEd.x.time=this.value"></label>'
      +'<label style="'+L+';flex:0 0 auto;justify-content:flex-end"><span>Durum</span><span style="display:flex;gap:6px;align-items:center;height:38px;color:var(--ink);font-weight:500"><input type="checkbox"'+dis+(x.on!==false?' checked':'')+' onchange="_emEd.x.on=this.checked" style="width:18px;height:18px"> Açık</span></label>'
    +'</div>'
    +(ro?'':'<div class="rp-b" style="justify-content:space-between;flex-wrap:wrap;gap:8px;margin-top:4px">'
      +(_emEd.i>=0?'<button class="btn ghost" style="color:var(--red,#f25c54)" onclick="emSubDel()">🗑 Sil</button>':'<span></span>')
      +'<span style="display:flex;gap:8px"><button class="btn ghost" onclick="_emEdSave(1,this)">▶ Kaydet ve şimdi gönder</button><button class="btn" onclick="_emEdSave(0,this)">💾 Kaydet</button></span></div>')
    +'</div>';
}
function _emEdSet(k,v){ _emEd.x[k]=v; if(k==='freq'&&v==='weekly'&&!_emEd.x.day) _emEd.x.day='1'; const a=document.getElementById('emEdAd'); if(a) _emEd.x.ad=a.value; _emEdDraw(); }
function _emEdAdd(inp){ const v=_emTo(inp.value); if(!v.length) return; v.forEach(t=>{ t=t.toLowerCase(); if(_emEd.to.indexOf(t)<0) _emEd.to.push(t); }); inp.value=''; _emEdDraw(); const n=document.getElementById('emEdTo'); if(n) n.focus(); }
function _emEdKey(e,inp){ if(e.key==='Enter'||e.key===','||e.key===';'||e.key===' '){ e.preventDefault(); _emEdAdd(inp); } else if(e.key==='Backspace'&&!inp.value&&_emEd.to.length){ _emEd.to.pop(); _emEdDraw(); const n=document.getElementById('emEdTo'); if(n) n.focus(); } }
function _emEdRm(j){ _emEd.to.splice(j,1); _emEdDraw(); }
function _emEdSave(run,btn){
  const inp=document.getElementById('emEdTo'); if(inp&&inp.value.trim()) _emEdAdd(inp);
  const x=_emEd.x, bad=_emEd.to.filter(t=>!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(t));
  if(!String(x.ad||'').trim()){ notify('Ad girin','Rol veya kişi adını yazın','err'); return; }
  if(bad.length){ notify('Geçersiz adres',bad.join(', '),'err'); return; }
  let tm=String(x.time||'').trim(); if(/^\d{1,2}$/.test(tm)) tm=tm+':00'; if(/^\d:\d\d$/.test(tm)) tm='0'+tm; if(/^\d{4}$/.test(tm)) tm=tm.slice(0,2)+':'+tm.slice(2);
  if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(tm)){ notify('Saat geçersiz','ss:dd biçiminde yazın (ör. 07:45)','err'); return; }
  x.time=tm; x.to=_emTo.call(null,_emEd.to.join(',')).join(', ');
  if(run&&!_emEd.to.length){ notify('Alıcı yok','Göndermek için en az bir adres ekleyin','err'); return; }
  const prev=EMSUBS.slice(); if(_emEd.i>=0) EMSUBS[_emEd.i]=x; else EMSUBS.push(x);
  const id=x.id; if(btn) btn.disabled=true;
  emSubsSave(true).then(()=>{ const o=document.getElementById('emSubOv'); if(o) o.remove(); notify('Kaydedildi',x.ad,'ok');
      if(run){ const k=EMSUBS.findIndex(q=>q.id===id); if(k>=0) emSubRun(k); } })
    .catch(()=>{ EMSUBS=prev; emSubsRender(); }).finally(()=>{ if(btn) btn.disabled=false; });
}
function emSubDel(){ if(!_emEd||_emEd.i<0) return; const x=EMSUBS[_emEd.i]; if(!confirm('“'+(x.ad||'Abonelik')+'” silinsin mi?')) return;
  EMSUBS.splice(_emEd.i,1); emSubsSave(true).then(()=>{ const o=document.getElementById('emSubOv'); if(o) o.remove(); notify('Silindi',x.ad||'','ok'); }).catch(()=>{}); }
function emSubDraft(){
  const deps=((store.config&&store.config.departments)||[]).map(d=>d.name).filter(Boolean), have=EMSUBS.map(x=>x.dept);
  let n=0;
  if(!EMSUBS.some(x=>!x.dept)){ EMSUBS.push(_emNewSub({ad:'Yönetim · tüm fabrika',rep:'both',type:'genel',dept:'',freq:'weekly',day:'1',time:'08:00'})); n++; }
  deps.forEach(d=>{ if(have.indexOf(d)<0){ EMSUBS.push(_emNewSub({ad:d+' · bölüm sorumlusu',dept:d})); n++; } });
  if(!EMSUBS.some(x=>x.type==='nc'&&x.rep!=='oee')){ EMSUBS.push(_emNewSub({ad:'NC Mühendislik',rep:'perf',type:'nc',dept:'',freq:'weekly',day:'1',time:'08:15'})); n++; }
  if(!n){ notify('Eklenecek yeni bölüm yok','','info'); return; }
  const box=document.getElementById('em_subsBox'); if(box) box.open=true;
  emSubsSave(true).then(()=>notify(n+' taslak eklendi','Satırlara dokunup alıcıları ekleyin','ok')).catch(()=>{});
}
function emSubsSave(silent){
  if(!SERVER_MODE||!authToken){ notify('Sunucu Gerekli','','err'); return Promise.reject(new Error('Sunucu yok')); }
  return fetch('/api/mail/subs',{method:'POST',headers:getAuthHeaders(),body:JSON.stringify({subs:EMSUBS})})
    .then(r=>r.json().then(d=>{ if(r.status===401){ handle401(); throw new Error('Oturum sona erdi'); } if(!r.ok||!d.ok) throw new Error(d.error||('HTTP '+r.status)); MAILCFG=d;
      EMSUBS=JSON.parse(JSON.stringify(d.subs||[])); emSubsRender(); emLogRender(d); if(!silent){ notify('Abonelikler kaydedildi',EMSUBS.filter(x=>x.on!==false).length+' aktif abonelik','ok'); } try{ logAudit('Rapor abonelikleri güncellendi',''); }catch(e){} return d; }))
    .catch(e=>{ notify('Kaydedilemedi',e.message,'err'); throw e; });
}
function emSubRun(i,btn){
  const x=EMSUBS[i]; if(!x) return; if(!_emTo(x.to).length){ notify('Alıcı yok','Satıra dokunup alıcı ekleyin','err'); return; }
  const old=btn?btn.textContent:''; if(btn){ btn.disabled=true; btn.textContent='…'; }
  notify('Gönderiliyor…',x.ad+' · '+_EM_REP[x.rep||'perf'],'info');
  _repFetch('/api/mail/subs/run',{id:x.id})
    .then(d=>{ notify('Gönderildi',(x.ad||'')+' → '+(d.to||[]).join(', '),'ok'); return mailCfgFetch(); }).then(c=>{ if(c) emLogRender(c); })
    .catch(e=>notify('Gönderilemedi',e.message,'err'))
    .finally(()=>{ if(btn){ btn.disabled=false; btn.textContent=old; } });
}
function emLogRender(c){
  const el=document.getElementById('em_log'); if(!el) return; const L=(c&&c.log)||[];
  if(!L.length){ el.innerHTML='Henüz gönderim yok.'; return; }
  el.innerHTML='<div style="max-height:220px;overflow:auto;border:1px solid var(--line2);border-radius:8px">'+L.slice(0,40).map(x=>'<div style="display:flex;gap:8px;padding:6px 10px;border-bottom:1px solid var(--line);font-size:11.5px"><span style="font-family:var(--mono);color:var(--ink-mut);white-space:nowrap">'+esc(String(x.t||'').split(' ').map((p,j)=>j?p:p.split('-').reverse().join('.')).join(' '))+'</span>'
    +'<span style="color:'+(x.ok?'var(--teal)':'var(--red,#f25c54)')+'">'+(x.ok?'✓':'✗')+'</span><span style="flex:1;color:var(--ink)">'+esc(x.ad||'')+' <span style="color:var(--ink-mut)">'+({perf:'Performans',oee:'OEE',both:'Performans + OEE'}[x.rep]||'')+(x.n?' · '+x.n+' alıcı':'')+(x.auto?' · otomatik':' · elle')+'</span>'+(x.err?'<div style="color:var(--red,#f25c54)">'+esc(x.err)+'</div>':'')+'</span></div>').join('')+'</div>';
}
window.emSubEdit=emSubEdit; window.emSubToggle=emSubToggle; window._emEdSet=_emEdSet; window._emEdAdd=_emEdAdd; window._emEdKey=_emEdKey; window._emEdRm=_emEdRm; window._emEdSave=_emEdSave; window.emSubDel=emSubDel; window.emSubDraft=emSubDraft; window.emSubsSave=emSubsSave; window.emSubRun=emSubRun;
function _emBody(){
  const f=id=>String((document.getElementById(id)||{}).value||'').trim();
  return {smtp:{host:f('em_host'),port:f('em_port')||465,user:f('em_user'),pass:(document.getElementById('em_pass')||{}).value||'',fromName:f('em_from')},
    genel:f('em_genel'),uretim:f('em_uretim'),nc:f('em_nc'),replyTo:f('em_reply'),freq:f('em_freq')||'off',day:f('em_freq')==='weekly'?f('em_day'):'',time:_hm(f('em_time'))||'08:00'};
}
function _hm(t){ t=String(t||'').trim().replace('.',':'); if(/^\d{1,2}$/.test(t)) t+=':00'; if(/^\d{3,4}$/.test(t)) t=t.slice(0,-2)+':'+t.slice(-2); if(/^\d:\d\d$/.test(t)) t='0'+t; return t;
}
function _emPost(body){
  return fetch('/api/mail-settings',{method:'POST',headers:getAuthHeaders(),body:JSON.stringify(body)})
    .then(r=>r.json().then(d=>{ if(r.status===401){ handle401(); throw new Error('Oturum sona erdi'); } if(!r.ok||!d.ok) throw new Error(d.error||('HTTP '+r.status)); MAILCFG=d; return d; }));
}
function saveEmailCfg(){
  if(!can('email')){ notify('Yetki yok','E-posta ayarlarını değiştirme yetkiniz yok','err'); return Promise.resolve(); }
  if(!SERVER_MODE||!authToken){ notify('Sunucu Gerekli','E-posta ayarları sunucuda saklanır','err'); return Promise.resolve(); }
  return _emPost(_emBody()).then(d=>{ _emFill(d); safeStorage.remove('hms_email_cfg'); notify('Kaydedildi','E-posta ayarları şirketiniz için kaydedildi','ok'); try{ logAudit('E-posta ayarları güncellendi',''); }catch(e){} })
    .catch(e=>notify('Kaydedilemedi',e.message,'err'));
}
function mailTest(){
  if(!SERVER_MODE||!authToken){ notify('Sunucu Gerekli','','err'); return; }
  const to=String((document.getElementById('em_testTo')||{}).value||'').trim();
  if(!to){ notify('Adres girin','Test mailinin gideceği adresi yazın','err'); return; }
  const b=document.getElementById('em_testBtn'); if(b){ b.disabled=true; b.textContent='Gönderiliyor…'; }
  const done=()=>{ if(b){ b.disabled=false; b.textContent='✉ Test maili gönder'; } mailCfgFetch().then(c=>{ const st=document.getElementById('em_status'); if(st&&c) st.innerHTML=mailStatusHTML(c); }); };
  /* v244: test öncesi ekrandaki ayarlar kaydedilir — "önce Kaydet'e bas" adımı gerekmez */
  const pre=can('email')?_emPost(_emBody()).then(d=>{ _emFill(d); const t=document.getElementById('em_testTo'); if(t) t.value=to; }):Promise.resolve();
  pre.then(()=>fetch('/api/mail/test',{method:'POST',headers:getAuthHeaders(),body:JSON.stringify({to})}))
    .then(r=>r.json().then(d=>{ if(!r.ok||!d.ok) throw new Error(d.error||('HTTP '+r.status)); notify('Test maili gönderildi',(d.to||[]).join(', ')+' — gelen kutusunu (ve spam klasörünü) kontrol edin','ok');
      const ls=document.getElementById('em_last'); if(ls) ls.innerHTML='<div style="color:var(--teal)">✓ Test maili gönderildi: '+esc((d.to||[]).join(', '))+' · '+fmtDT(now())+'</div>'; }))
    .catch(e=>{ notify('Test başarısız',e.message,'err'); const ls=document.getElementById('em_last'); if(ls) ls.innerHTML='<div style="color:var(--red,#f25c54)">✗ Test başarısız: '+esc(e.message)+'</div>'; })
    .finally(done);
}
let _emLoading=null;
function loadEmailCfgUI(){
  if(_emLoading) return _emLoading;   // ayar penceresi açılırken iki kez çağrılır — tek istek, tek taşıma
  const st=document.getElementById('em_status'); if(st&&!MAILCFG) st.innerHTML='<div class="xls-note">Yükleniyor…</div>';
  _emLoading=mailCfgFetch().then(c=>{
    _emFill(c);
    /* Bir kerelik taşıma: eski sürümde bu tarayıcıda kalan ayarlar → şirketin sunucu ayarı */
    const L=_legacyEmailCfg();
    if(c&&!c.configured&&c.canEdit&&(L.genel_recips||L.uretim_recips||L.nc_recips||L.host)){
      const body={genel:L.genel_recips||'',uretim:L.uretim_recips||'',nc:L.nc_recips||'',replyTo:'',day:L.sched_day||'',time:L.sched_time||'08:00'};
      if(L.host&&L.user&&L.pass&&!c.smtp.passSet) body.smtp={host:L.host,port:L.port||465,user:L.user,pass:L.pass,fromName:''};
      return _emPost(body).then(d=>{ _emFill(d); safeStorage.remove('hms_email_cfg'); notify('Ayarlar taşındı','Bu tarayıcıdaki eski e-posta ayarları şirketinizin sunucu ayarına aktarıldı','ok'); })
        .catch(()=>{ /* geçersiz eski veri: kullanıcı elle düzeltir */ const set=(id,v)=>{ const el=document.getElementById(id); if(el&&!el.value) el.value=v||''; };
          set('em_genel',L.genel_recips); set('em_uretim',L.uretim_recips); set('em_nc',L.nc_recips); set('em_host',L.host); set('em_user',L.user); mailHint(); });
    }
  }).finally(()=>{ _emLoading=null; });
  return _emLoading;
}
window.mailPreset=mailPreset; window.mailHint=mailHint; window.mailTest=mailTest; window.saveEmailCfg=saveEmailCfg; window.loadEmailCfgUI=loadEmailCfgUI; window.sendEmailReport=sendEmailReport;
document.addEventListener('click',e=>{if(!e.target.closest('#raporBtn')&&!e.target.closest('#raporMenu')){const m=document.getElementById('raporMenu');if(m)m.style.display='none';}});

let deferredInstall=null;
window.addEventListener('beforeinstallprompt',e=>{ e.preventDefault(); deferredInstall=e; const b=document.getElementById('installBtn'); if(b) b.style.display='flex'; });
window.addEventListener('appinstalled',()=>{ deferredInstall=null; const b=document.getElementById('installBtn'); if(b) b.style.display='none'; notify('Yüklendi','Uygulama ana ekrana eklendi','ok'); });
document.getElementById('installBtn').onclick=async()=>{
  if(deferredInstall){ deferredInstall.prompt(); const r=await deferredInstall.userChoice; deferredInstall=null; if(r.outcome==='accepted') document.getElementById('installBtn').style.display='none'; }
  else if(/iphone|ipad|ipod/i.test(navigator.userAgent)){ alert('iPhone/iPad:\nSafari → □↑ menüsü → "Ana Ekrana Ekle" → "Ekle"'); }
  else{ notify('Bilgi','Chrome/Edge: adres çubuğundaki ⊕ veya ⋮ menüsü → "Uygulamayı Yükle"','ok'); } };

/* ---- SUNUCU MODU (http ile açıldığında ortak veri sunucuyla eşitlenir) ---- */
let _saveTimer=null, _serverOk=false, _pollTimer=null;
let licenseState=null;
function applyLicenseUI(){
  renderTenantChip();
  if(currentUser) applyRoleUI();
  let bar=document.getElementById('licenseBar');
  const st=licenseState&&licenseState.state;
  const dl=licenseState&&licenseState.daysLeft;
  // Süre dolunca kritik şerit; son 3 günde (deneme ya da lisans) hatırlatma şeridi.
  const soon = (st==='trial'||st==='active') && dl!=null && dl>=0 && dl<=3;
  if(st!=='expired' && !soon){ if(bar) bar.remove(); document.body.style.paddingTop=''; return; }
  if(!bar){ bar=document.createElement('div'); bar.id='licenseBar'; document.body.appendChild(bar); }
  if(st==='expired'){
    bar.style.cssText='position:fixed;top:0;left:0;right:0;z-index:99970;background:#7a1620;color:#fff;text-align:center;padding:10px 16px;font:600 13.5px system-ui,sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.3)';
    bar.innerHTML='⛔ Lisans/deneme süreniz doldu — yeni talep açılamıyor. Devam için MYD ile iletişime geçin (lisans yenileme).';
  } else {
    bar.style.cssText='position:fixed;top:0;left:0;right:0;z-index:99970;background:#8a5a12;color:#fff;text-align:center;padding:9px 16px;font:600 13px system-ui,sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.25)';
    bar.innerHTML='⏳ '+(dl>0?dl+' gün':'bugün')+' sonra '+(st==='trial'?'deneme':'lisans')+' süreniz doluyor. Kesintisiz devam için MYD ile iletişime geçin.';
    licenseRemind(dl);
  }
  document.body.style.paddingTop=(bar.offsetHeight||40)+'px';
}
function licenseRemind(dl){
  try{ const key='hms_lic_remind'; const today=new Date().toISOString().slice(0,10);
    if(safeStorage.get(key)===today) return; safeStorage.set(key,today);
    setTimeout(()=>notify('Lisans hatırlatması', (dl>0?dl+' gün':'bugün')+' sonra süreniz doluyor','err'), 1200);
  }catch(e){}
}
function licenseLocked(){ return !!(licenseState && licenseState.state==='expired'); }
function renderTenantChip(){
  const chip=document.getElementById('tenantChip'); if(!chip) return;
  if(!SERVER_MODE || !tenantCode || !currentUser){ chip.style.display='none'; return; }
  chip.style.display='flex';
  document.getElementById('tenantChipName').textContent=tenantName||tenantCode;
  const lic=document.getElementById('tenantChipLic'); const st=licenseState&&licenseState.state;
  if(st==='trial'){ const d=licenseState.daysLeft; lic.textContent='🎁 Deneme · '+(d>1?d+' gün kaldı':(d===1?'son gün':'bugün son'))+''; lic.style.color=d<=2?'#ff5a5a':'#ffb020'; }
  else if(st==='expired'){ lic.textContent='⛔ Süre doldu'; lic.style.color='#ff5a5a'; }
  else { lic.textContent='✓ Tam sürüm'; lic.style.color='#37d67a'; }
}
function refreshLicense(){ if(!SERVER_MODE||!authToken) return; fetch('api/license',{cache:'no-store',headers:getAuthHeaders()}).then(r=>r.ok?r.json():null).then(d=>{ if(d&&d.state){ licenseState=d; applyLicenseUI(); } }).catch(()=>{}); }
var _srvBootDone=false;   // ilk sunucu eşitlemesi tamamlandı mı
/* ═══ GÖNDERİM KUYRUĞU ═══
   Talep telefonda kaydedildiğinde sunucu teyidi gelene kadar "bekliyor" olarak
   tutulur. Bağlantı koparsa, sunucu geç yanıt verirse ya da oturum yenilenirken
   gönderim düşerse talep kaybolmaz — her eşitlemede yeniden gönderilir. */
var _sendFails=0, _retryTimer=null;
/* Gönderilmeyi bekleyen talepler şirket bazında, talebin TAM kopyasıyla saklanır.
   Çıkış yapılsa, kullanıcı değişse ya da yerel veri silinse de kaybolmaz;
   internet gelince kim giriş yaparsa yapsın sunucuya gönderilir. */
function _obKey(){ return 'outbox_'+(tenantCode||'L'); }
function outbox(){
  var o={}; try{ o=JSON.parse(safeStorage.get(_obKey())||'{}')||{}; }catch(e){ o={}; }
  // Eski sürümün kişi bazlı kuyruklarını bir kez içeri al
  try{ if(HAS_LS){ var pre=_obKey()+'_', moved=false;
    for(var i=localStorage.length-1;i>=0;i--){ var k=localStorage.key(i); if(k&&k.indexOf(pre)===0){
      try{ var old=JSON.parse(localStorage.getItem(k)||'{}')||{}; Object.keys(old).forEach(function(x){ if(!o[x]) o[x]=old[x]; }); }catch(e){}
      localStorage.removeItem(k); moved=true; } }
    if(moved) safeStorage.set(_obKey(), JSON.stringify(o)); } }catch(e){}
  return o;
}
function _obSave(o){ try{ safeStorage.set(_obKey(), JSON.stringify(o)); }catch(e){} }
function outboxAdd(r){ if(!r||!SERVER_MODE) return; if(!r.key) r.key=newKey(); var o=outbox(); var c=null; try{ c=JSON.parse(JSON.stringify(r)); }catch(e){} o[r.key]={id:r.id,ts:now(),upd:r._upd||now(),req:c}; _obSave(o); }
/* Kuyruktaki talepleri yerel veriye geri koyar (çıkış/yenileme sonrası) */
function outboxRestore(){
  var o=outbox(), keys=Object.keys(o); if(!keys.length) return 0;
  var n=0; store.reqs=store.reqs||[];
  keys.forEach(function(k){
    var e=o[k]; if(!e||!e.req) return;
    var cur=store.reqs.find(function(r){ return r&&r.key===k; });
    if(!cur){ store.reqs.unshift(e.req); n++; }
    else if((cur._upd||0)<(e.req._upd||0)){ store.reqs[store.reqs.indexOf(cur)]=e.req; n++; }
  });
  if(n && HAS_LS){ try{ localStorage.setItem(LS, JSON.stringify(store)); }catch(e){} }
  return n;
}
window.outboxRestore=outboxRestore;
function outboxPending(){ return Object.keys(outbox()).length; }
function isUnsynced(r){ return !!(r&&r.key&&outbox()[r.key]); }
window.outboxAdd=outboxAdd; window.isUnsynced=isUnsynced; window.outboxPending=outboxPending;
/* Sunucudan gelen veride talep görüldüyse kuyruktan düşer */
function outboxAck(d){
  if(!d||!Array.isArray(d.reqs)) return;
  var o=outbox(), keys=Object.keys(o); if(!keys.length) return;
  /* Bu fonksiyon yalnız sunucu yanıtı başarıyla geldikten sonra çalışır: sunucu kaydı
     işlemiştir. Sunucuda o anahtar varsa ulaşmış sayılır (saat farkı önemsizdir);
     silinmiş/arşivlenmiş talep de kuyruktan düşer, yoksa sonsuza kadar bekliyordu. */
  var srv={}, ids={}; d.reqs.forEach(function(r){ if(!r) return; if(r.key) srv[r.key]=r; if(r.id) ids[r.id]=r; });
  var del=d.deleted||{}, ch=false, t=now();
  keys.forEach(function(k){ var e=o[k]||{}, s=srv[k]||(e.id&&ids[e.id]);
    var gone=(e.id&&del[e.id])||del[k];
    var stale=!s&&!gone&&(t-(e.ts||0))>2*86400000;   // 2 günden eski ve sunucuda iz yok → artık geçersiz
    if(s||gone||stale){ delete o[k]; ch=true; } });
  if(ch){ _obSave(o); renderAll(); }
}
/* Bekleyen varsa geri çekilmeli yeniden gönderim */
setInterval(function(){ try{ if(SERVER_MODE && authToken && navigator.onLine!==false && outboxPending()){ outboxRestore(); serverSave(); } }catch(e){} }, 30000);
document.addEventListener('visibilitychange', function(){ try{ if(!document.hidden && SERVER_MODE && authToken && outboxPending()) serverSave(); }catch(e){} });
function outboxRetry(){
  if(!outboxPending()||!authToken||_retryTimer) return;
  var wait=Math.min(30000, 1500*Math.pow(2,Math.min(_sendFails,4)));
  _retryTimer=setTimeout(function(){ _retryTimer=null; serverSave(); }, wait);
}
var _cfgForceOnce=false;  // bir sonraki gönderimde config koruması aşılsın
function forceCfgPush(){ _cfgForceOnce=true; }
window.forceCfgPush=forceCfgPush;
function serverSave(){ if(_saveTimer) clearTimeout(_saveTimer);
  _saveTimer=setTimeout(()=>{
    // İlk eşitleme tamamlanmadan config gönderilmez (varsayılan liste sunucudakini ezmesin)
    let payload = _srvBootDone ? store : Object.assign({}, store, {config:undefined, cfgUpd:0});
    // Bilinçli config değişikliği (Excel yükleme / sıfırlama) sunucu korumasını aşar
    if(_cfgForceOnce){ payload=Object.assign({}, payload, {cfgForce:true}); _cfgForceOnce=false; }
    fetch('api/data',{method:'POST',headers:getAuthHeaders(),body:JSON.stringify(payload)})
    .then(r=>{ _takeTok(r); if(r.status===401){handle401();return null;} if(r.status===403){ r.json().then(d=>{ if(d&&d.locked){ licenseState={state:'expired',daysLeft:0}; applyLicenseUI(); } }); return null; } return r.ok?r.json():null; }).then(d=>{ if(!d){ _sendFails++; outboxRetry(); return; } _sendFails=0; _serverOk=true; serverStatus(true); mergeStore(d); outboxAck(d); if(outboxPending()) outboxRetry(); }).catch(()=>{ _sendFails++; _serverOk=false; serverStatus(false); outboxRetry(); }); },350); }
function serverLoad(){ return fetch('api/data',{cache:'no-cache',headers:authToken?{'Authorization':'Bearer '+authToken}:{}}).then(r=>{ _takeTok(r); if(r.status===401){handle401();return;} return r.json(); }).then(d=>{ if(!d)return; _serverOk=true; _srvBootDone=true; serverStatus(true); if(!window._seenPulled){ window._seenPulled=true; setTimeout(seenPull,300); } mergeStore(d); outboxAck(d); if(outboxPending()){ outboxRestore(); serverSave(); } applyBrandLogo(); renderAllSoft();
 }).catch(()=>{ _serverOk=false; serverStatus(false); }); }
function serverStatus(on){ const p=document.getElementById('syncBtn'); if(!p) return; p.classList.toggle('on',on); const t=document.getElementById('syncTxt'); if(t) t.textContent=on?'Sunucu • Bağlı':'Sunucu • Bağlantı yok'; }
/* Sunucu yoksa otomatik yerel moda düş (statik barındırmada — örn. Netlify — giriş yine çalışsın). */
function goOffline(){
  if(!SERVER_MODE) return;
  SERVER_MODE=false;
  if(_pollTimer){ clearInterval(_pollTimer); _pollTimer=null; }
  if(!store.reqs.length && !tenantCode){ seed(); }
  try{ syncUI(false); }catch(e){}
  renderUserBox();
  if(currentUser){ applyRoleUI(); renderAll(); }
  else { renderAll(); const ov=document.getElementById('loginOverlay'); if(ov && ov.classList.contains('open')) renderLogin(); else openLogin(); }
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
/* Son kasıtlı aşama işleminin zamanı (ileri veya geri) */
function _actStamp(r){ return (r && r._actAt) ? r._actAt : 0; }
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
function pickReq(ex, inc){
  if(!ex) return inc;
  if(!inc) return ex;
  var he=_histLen(ex), hi=_histLen(inc);
  var se=_stageOf(ex), si=_stageOf(inc);
  var ae=_actStamp(ex), ai=_actStamp(inc);
  var winner;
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
    winner=_guard((ai>ae)?inc:ex);
    var el0=Object.assign({}, ex.escLog||{}, inc.escLog||{});
    if(Object.keys(el0).length) winner=Object.assign({}, winner, {escLog:el0});
    var m0=_mergeMsgs(ex.mesajlar, inc.mesajlar);
    if(m0.length!==(winner.mesajlar||[]).length) winner=Object.assign({}, winner, {mesajlar:m0});
    return winner;
  }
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

function mergeStore(inc){
  if(!inc) return;
  if(inc.config && (inc.cfgUpd||0)>(store.cfgUpd||0)){ store.config=inc.config; store.cfgUpd=inc.cfgUpd; ensureAdmin(); if(currentUser){ const p=getPerson(currentUser.sicil); if(p) currentUser=p; } refreshConfigUI(); renderUserBox(); applyRoleUI(); applyBrandLogo(); }
  store.deleted=store.deleted||{};
  if(inc.deleted){ for(const id in inc.deleted){ const ts=inc.deleted[id]||0; if(ts>(store.deleted[id]||0)) store.deleted[id]=ts; } }
  /* Silme kaydı yalnızca kendinden ÖNCE var olan kaydı eler.
     Aynı numara yeniden kullanıldığında (createdAt daha yeni) talep yaşar. */
  const dead=(id,upd,r)=>{
    // Kalıcı kimliği olan talep yalnızca kendi kimliği silinmişse elenir
    if(r && r.key){
      const kts=store.deleted[r.key];
      if(!kts) return false;
      if((r.createdAt||0) > kts) return false;
      return kts>=(upd||0);
    }
    const ts=store.deleted[id];
    if(!ts) return false;
    if(r && (r.createdAt||0) > ts) return false;   // silmeden sonra açılmış
    return ts>=(upd||0);
  };
  if(inc.reqs){
    _ensureKeys(store.reqs); _ensureKeys(inc.reqs);
    const find=_reqLookup(store.reqs);
    const map=new Map(store.reqs.map(r=>[_reqSlot(r),r])); let added=0, changed=0, changedMine=0; const newIds=[];
    inc.reqs.forEach(r=>{ if(dead(r.id,r._upd,r)) return; const ex=find(r);
      if(!ex){ map.set(_reqSlot(r),r); added++; newIds.push(r.id); return; }
      const win=pickReq(ex,r);
      if(win===ex) return;
      try{ if(win===r) Object.defineProperty(win,'_srvMerged',{value:win._upd||now(),enumerable:false,writable:true,configurable:true}); }catch(e){}
      map.delete(_reqSlot(ex));
      if(!win.key && (ex.key||r.key)) win.key=ex.key||r.key;
      // Sunucu numarayı değiştirdiyse kullanıcıya söyle
      if(ex.id!==win.id && ex.key && ex.key===win.key && ex.olusturan && currentUser && String(ex.olusturan.sicil)===String(currentUser.sicil)){
        try{ notify('Talep numarası değişti', ex.id+' → '+win.id+' (aynı anda başka talep açılmıştı)','ok'); }catch(e){}
      }
      // İçerik gerçekten yenilendi mi — aynı damga/aşama ise sessizce geç
      const gercek = (win._upd||0)>(ex._upd||0)
        || (win.stage||0)!==(ex.stage||0)
        || ((win.history||[]).length)!==((ex.history||[]).length)
        || ((win.mesajlar||[]).length)!==((ex.mesajlar||[]).length);
      map.set(_reqSlot(win),win);
      if(gercek){ changed++; try{ if(isMine(win)) changedMine++; }catch(e){} } });
    const _preMerge=new Map((store.reqs||[]).map(x=>[x.id,{stage:x.stage}]));
    store.reqs=[...map.values()].filter(r=>!dead(r.id,r._upd,r)); store.seq=Math.max(store.seq, inc.seq||1);
    if(Array.isArray(inc.duyurular)) store.duyurular=mergeDuyurular(store.duyurular, inc.duyurular);
    if(Array.isArray(inc.dms)){
      const _tid=(currentUser&&_dmWith)?dmId(currentUser.sicil,_dmWith):'';
      const _b=_tid?_lastTs(((_dms().find(t=>t.id===_tid))||{}).msgs):0;
      store.dms=mergeDms(store.dms, inc.dms);
      const _a=_tid?_lastTs(((_dms().find(t=>t.id===_tid))||{}).msgs):0;
      if(_a!==_b && document.getElementById('dmBody')) openDm(_dmWith);
    }
    // Numara çakışmalarını yalnızca sunucu çözer; istemci sadece kopyaları birleştirir
    _ensureKeys(store.reqs);
    { const dd=_dedupeReqs(store.reqs); store.reqs=dd.list; }
    // Kimliksiz eski kayıtlara kalıcı kimlik ver (numara geri dönüşümünden korunsunlar)
    store.reqs.forEach(r=>{ if(r && !r.key) r.key=newKey(); });
    try{ notifyForUser(_preMerge); }catch(e){}
    // İlk yüklemede sessiz kal; sonrasında yalnızca daha önce bildirilmemiş talepleri duyur
    if(!_mergeBootstrapped){ _mergeBootstrapped=true; try{ (newIds||[]).forEach(id=>claimNotif('new:'+id)); }catch(e){} }
    else {
      const fresh=(newIds||[]).filter(function(id){
        const rr=store.reqs.find(x=>x.id===id);
        return rr && notifyAllowed(rr) && claimNotif('new:'+id);
      });
      if(fresh.length && (roleOf(currentUser)==='takimhane'||roleOf(currentUser)==='yonetici')){
        notify('Yeni talep düştü', fresh.length+' yeni talep geldi', 'ok'); ding();
        pushNotify('🔔 Yeni Talep — '+fresh.length+' adet','Takımhaneye yeni takım talebi düştü.',{requireInteraction:true});
      }
      else if(fresh.length){ notify('Yeni talep', fresh.length+' yeni talep eklendi','ok'); }
      // Kendi kaydettiğimiz değişiklik geri geldiğinde bildirim gösterme
      else if(changedMine>0 && !updMuted() && (now()-(_lastLocalSave||0))>4000){ notify('Talebiniz güncellendi', changedMine+' talebinizde değişiklik var','ok',{mute:true}); }
    }
  } else { store.reqs=store.reqs.filter(r=>!dead(r.id,r._upd)); }
  if(inc.cards){ const cm=new Map((store.cards||[]).map(c=>[c.id,c])); inc.cards.forEach(c=>{ const ex=cm.get(c.id); if(!ex||(c._upd||0)>(ex._upd||0)) cm.set(c.id,c); }); store.cards=[...cm.values()]; store.cardSeq=Math.max(store.cardSeq||1, inc.cardSeq||1); }
}

/* ============ FILE SYNC ============ */
function idbSet(k,v){ return new Promise((res)=>{ try{ const o=indexedDB.open('takimhane_db',1); o.onupgradeneeded=()=>o.result.createObjectStore('kv'); o.onsuccess=()=>{ const tx=o.result.transaction('kv','readwrite'); tx.objectStore('kv').put(v,k); tx.oncomplete=()=>res(true); tx.onerror=()=>res(false);}; o.onerror=()=>res(false);}catch(e){res(false);} }); }
function idbGet(k){ return new Promise((res)=>{ try{ const o=indexedDB.open('takimhane_db',1); o.onupgradeneeded=()=>o.result.createObjectStore('kv'); o.onsuccess=()=>{ try{ const tx=o.result.transaction('kv','readonly'); const r=tx.objectStore('kv').get(k); r.onsuccess=()=>res(r.result||null); r.onerror=()=>res(null);}catch(e){res(null);} }; o.onerror=()=>res(null);}catch(e){res(null);} }); }

const FILE_TYPES=[{description:'Ortak talep dosyası',accept:{'application/json':['.json']}}];
const fileSync={ handle:null, saved:null, lastWrite:0, timer:null,
  supported(){ return !!window.showSaveFilePicker; },
  async loadSaved(){ try{ this.saved=await idbGet('syncHandle'); }catch(e){ this.saved=null; } updateSyncBtn(); },
  async bind(handle){ this.handle=handle; this.saved=handle; try{ await idbSet('syncHandle',handle); }catch(e){} await this.read(); await this.write(); this.startPoll(); syncUI(true); updateSyncBtn(); },
  async createNew(){ if(!this.supported()){ notify('Desteklenmiyor','Chrome veya Edge kullanın','err'); return; }
    try{ const handle=await window.showSaveFilePicker({suggestedName:'takimhane_talepler.json',types:FILE_TYPES}); await this.bind(handle); closeSync(); renderLogin(); notify('Ortak dosya oluşturuldu','Diğer bilgisayarlarda bu dosyaya bağlanın','ok'); }catch(e){ notify('İptal','Dosya oluşturulmadı','err'); } },
  async openExisting(){ if(!this.supported()){ notify('Desteklenmiyor','Chrome veya Edge kullanın','err'); return; }
    try{ const h=await window.showOpenFilePicker({types:FILE_TYPES,multiple:false}); await this.bind(h[0]); closeSync(); renderLogin(); notify('Ortak dosyaya bağlanıldı', (h[0].name||'')+' · eşitleme açık','ok'); }catch(e){ notify('İptal','Bağlanılmadı','err'); } },
  async reconnect(){ if(!this.saved){ return false; } try{ const opt={mode:'readwrite'}; let p=await this.saved.queryPermission(opt); if(p!=='granted') p=await this.saved.requestPermission(opt); if(p!=='granted') return false; await this.bind(this.saved); closeSync(); renderLogin(); notify('Yeniden bağlanıldı','Eşitleme açık','ok'); return true; }catch(e){ return false; } },
  disconnect(){ clearInterval(this.timer); this.handle=null; syncUI(false); updateSyncBtn(); closeSync(); notify('Bağlantı kesildi','Yalnızca bu bilgisayarda (yerel) kaydedilecek','ok'); },
  async read(){ if(!this.handle) return; try{ const f=await this.handle.getFile(); if(f.size===0) return; const data=JSON.parse(await f.text()); this.lastWrite=f.lastModified; mergeStore(data); renderAllSoft(); if(HAS_LS){try{localStorage.setItem(LS,JSON.stringify(store))}catch(e){}} }catch(e){} },
  async write(){ if(!this.handle) return; try{ const w=await this.handle.createWritable(); await w.write(JSON.stringify(store)); await w.close(); const f=await this.handle.getFile(); this.lastWrite=f.lastModified; }catch(e){} },
  startPoll(){ clearInterval(this.timer); this.timer=setInterval(async()=>{ if(!this.handle) return; try{ const f=await this.handle.getFile(); if(f.lastModified>this.lastWrite){ this.lastWrite=f.lastModified; mergeStore(JSON.parse(await f.text())); renderAllSoft(); } }catch(e){} },3000); }
};
function syncUI(on){ const p=document.getElementById('syncBtn'); p.classList.toggle('on',on); document.getElementById('syncTxt').textContent=on?'Ağ Eşitleme':'Yerel'; }
function updateSyncBtn(){ /* placeholder for state hints if needed */ }
document.getElementById('syncBtn').onclick=async()=>{ if(SERVER_MODE){ refreshLicense(); await serverLoad(); notify('Yenilendi','Sunucudan güncellendi','ok'); } else if(fileSync.handle){ await fileSync.read(); notify('Yenilendi','Ortak dosyadan güncellemeler alındı','ok'); } else openSync(); };
document.getElementById('syncBtn').oncontextmenu=(e)=>{ if(!SERVER_MODE){ e.preventDefault(); openSync(); } };
function openSync(){ renderSync(); document.getElementById('syncOverlay').classList.add('open'); }
function closeSync(){ document.getElementById('syncOverlay').classList.remove('open'); }
function renderSync(){ const m=document.getElementById('syncModal'); const connected=!!fileSync.handle; const hasSaved=!!fileSync.saved;
  const fname=fileSync.handle&&fileSync.handle.name?fileSync.handle.name:'';
  let inner;
  if(!fileSync.supported()){
    inner=`<div class="help" style="margin:0">Ağ eşitleme için <b>Google Chrome</b> veya <b>Microsoft Edge</b> gerekir.</div>`;
  } else if(connected){
    inner=`<div class="sync-state ok">✓ Ağ eşitleme açık${fname?` · <b>${esc(fname)}</b>`:''}</div>
      <p class="sync-p">Talepler ortak dosyaya yazılıyor ve ~3 saniyede bir okunuyor. Diğer bilgisayarlarda <b>aynı dosyaya</b> bağlanın.</p>
      <button class="btn ghost" onclick="fileSync.disconnect()">Bağlantıyı Kes (yalnızca bu PC)</button>`;
  } else {
    const reconnectBtn=hasSaved?`<button class="btn" onclick="fileSync.reconnect().then(ok=>{if(!ok)notify('Yeniden bağlanılamadı','Lütfen dosyayı tekrar seçin','err')})">🔁 Önceki Dosyaya Yeniden Bağlan</button>`:'';
    inner=`<p class="sync-p">Üretim ve takımhanenin <b>aynı talepleri görmesi</b> için, tüm bilgisayarların paylaşımlı ağ klasöründeki <b>tek bir ortak dosyaya</b> bağlanması gerekir.</p>
      ${reconnectBtn}
      <button class="btn" ${hasSaved?'style="background:var(--bg);color:var(--ink);box-shadow:none;border:1px solid var(--line2)"':''} onclick="fileSync.createNew()">📄 Yeni Ortak Dosya Oluştur</button>
      <button class="btn ghost" onclick="fileSync.openExisting()">🔗 Var Olan Ortak Dosyaya Bağlan</button>
      <div class="help" style="margin-top:6px"><b>İlk bilgisayar:</b> Yeni Ortak Dosya Oluştur → paylaşımlı klasörü seçin. <b>Diğer bilgisayarlar:</b> Var Olan Ortak Dosyaya Bağlan → aynı dosyayı seçin.</div>`;
  }
  m.innerHTML=`<div class="modal-h"><div><div class="mid">AĞ EŞİTLEME</div><div class="mt">Bilgisayarlar Arası Ortak Veri</div></div><button class="modal-x" onclick="closeSync()">×</button></div>
    <div class="modal-body">
      <div class="sync-actions">${inner}</div>
      <div style="border-top:1px solid var(--line);margin-top:16px;padding-top:14px">
        <div style="font-size:12px;font-weight:600;color:var(--ink-dim);text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px">Manuel Aktarım</div>
        <p class="sync-p" style="margin-bottom:10px">Ağ eşitleme çalışmıyorsa: Ana bilgisayardan veriyi indirin, diğer bilgisayarda yükleyin.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn" onclick="downloadBackup()" style="background:none;border:1px solid var(--line2);color:var(--ink);box-shadow:none;width:auto;padding:8px 14px;font-size:12px">⬇ Veriyi İndir (JSON)</button>
          <input type="file" id="manualSyncInputModal" accept=".json" style="display:none" onchange="manualSyncLoad(this)">
          <button class="btn ghost" onclick="document.getElementById('manualSyncInputModal').click()" style="width:auto;padding:8px 14px;font-size:12px;color:var(--teal);border-color:var(--teal)">📂 JSON Yükle</button>
        </div>
        <div class="help" style="margin-top:8px">Yüklenen JSON mevcut veriyle birleştirilir, üzerine yazılmaz.</div>
      </div>
    </div>`;
}

document.getElementById('syncOverlay')&&(document.getElementById('syncOverlay').onclick=(e)=>{ if(e.target.id==='syncOverlay') closeSync(); });

/* ============ HELPERS ============ */
function uid(){ return 't'+Math.random().toString(36).slice(2,8); }
/* Talebin kalıcı kimliği — numara geri dönüşse bile bu asla tekrarlanmaz.
   Eski kayıtlarda yoksa talep numarası kullanılır (geriye dönük uyum). */
function reqKey(r){ return (r && r.key) ? r.key : (r && r.id) || ''; }
function newKey(){ return 'K'+Date.now().toString(36)+Math.random().toString(36).slice(2,8); }
window.reqKey=reqKey; window.newKey=newKey;
/* Sıra numarası; kullanımda veya daha önce silinmiş bir numaraya denk
   gelirse atlanır. Aksi hâlde yeni talep, eski silme kaydına takılıp
   birkaç saniye sonra kendiliğinden kayboluyordu. */
function newId(){
  const yil=new Date().getFullYear();
  const mk=n=>'TLP-'+yil+'-'+String(n).padStart(4,'0');
  let n=Math.max(1, store.seq||1);
  const kullanimda=new Set((store.reqs||[]).map(r=>r.id));
  const silinmis=store.deleted||{};
  let guard=0;
  while((kullanimda.has(mk(n)) || silinmis[mk(n)]) && guard++<10000) n++;
  store.seq=n;                       // sıra bu numaraya taşındı
  return mk(n);
}
function now(){ return Date.now(); }
function esc(s){ return (''+(s==null?'':s)).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }
function normTr(s){ return (''+s).toLocaleLowerCase('tr').replace(/ı/g,'i').replace(/ö/g,'o').replace(/ü/g,'u').replace(/ş/g,'s').replace(/ç/g,'c').replace(/ğ/g,'g').trim(); }
function waitMs(r){ if(r.stage>=4) return 0; const h=r.history&&r.history.find(x=>x.stage===r.stage); return now()-((h&&h.ts)||r.createdAt); }
function escCfg(){ return (store.config&&store.config.escalation)||{warnH:2,escH:4}; }
function waitLevel(r){ if(r.stage>=4) return 0; if(isLate(r)) return 3; const c=escCfg(); const h=waitMs(r)/3600000; if(h>=c.escH) return 3; if(h>=c.warnH) return 2; if(h>=1) return 1; return 0; }
function isEscalated(r){ if(isHeld(r)||r.stage>=4) return false; if(isLate(r)) return true; return waitMs(r)/3600000 >= escCfg().escH; }
function waitText(r){ const ms=waitMs(r); if(ms<=0) return ''; const h=ms/3600000; if(h<1) return Math.round(ms/60000)+' dk'; if(h<48) return (Math.floor(h)+' sa '+Math.round((h%1)*60)+' dk'); return Math.floor(h/24)+' gün '+Math.round(h%24)+' sa'; }
function fmtDT(ts){ if(!ts) return '—'; return new Date(ts).toLocaleString('tr-TR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}); }
function fmtFull(ts){ if(!ts) return '—'; return new Date(ts).toLocaleString('tr-TR',{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}); }
function gz(r){ return r.gerekliZaman? new Date(r.gerekliZaman).getTime():0; }
function isLate(r){ return r.gerekliZaman && r.stage<4 && new Date(r.gerekliZaman).getTime()<now(); }
function isHeld(r){ return r.hold && r.hold.active; }
function machineDept(m){ const d=store.config.departments.find(d=>d.machines.includes(m)); return d?d.name:'Atanmamış'; }

let audioCtx=null;
function pushNotify(title,body,opt){ try{
  if(!('Notification' in window)) return;
  if(Notification.permission!=='granted'){ if(Notification.permission!=='denied') Notification.requestPermission(); return; }
  const o=Object.assign({body,icon:'icon-192.png',badge:'icon-192.png',tag:'myd-'+(Date.now()),renotify:true,requireInteraction:false},opt||{});
  // Servis çalışanı varsa onun üzerinden göster — uygulama kapalıyken de görünür
  if(navigator.serviceWorker && navigator.serviceWorker.ready){
    navigator.serviceWorker.ready.then(reg=>{ try{ reg.showNotification(title,o); }catch(e){ if(document.hidden) new Notification(title,o); } })
      .catch(()=>{ if(document.hidden) new Notification(title,o); });
  } else if(document.hidden){ new Notification(title,o); }
}catch(e){} }
/* ═══ HAREKETSİZLİK KİLİDİ — ortak tablet/telefon güvenliği ═══ */
/* Kilit süresi şirket ayarı: ortak cihaz (varsayılan 15 dk) / açık kalan cihaz (varsayılan kapalı) */
function idleMs(){ const c=(store&&store.config)||{}; const m=getRemember()?(c.lockMinRem!=null?+c.lockMinRem:0):(c.lockMin!=null?+c.lockMin:15); return m>0?m*60000:0; }
let _idleTimer=null, _locked=false;
function lockScreen(){
  if(_locked || !currentUser) return;
  _locked=true;
  let ov=document.getElementById('lockOv');
  if(!ov){
    ov=document.createElement('div'); ov.id='lockOv';
    ov.style.cssText='position:fixed;inset:0;z-index:99999;background:rgba(6,9,14,.97);display:flex;align-items:center;justify-content:center;padding:22px;backdrop-filter:blur(6px)';
    document.body.appendChild(ov);
  }
  const nm=(typeof userName==='function'&&currentUser)?userName(currentUser):'';
  ov.innerHTML='<div style="max-width:340px;width:100%;background:#161c26;border:1px solid #2c3849;border-radius:18px;padding:28px;text-align:center;box-shadow:0 30px 70px rgba(0,0,0,.6)">'
    +'<div style="font-size:38px;margin-bottom:10px">🔒</div>'
    +'<div style="font:700 17px system-ui;color:#fff;margin-bottom:6px">Ekran Kilitli</div>'
    +'<div style="font-size:12.5px;color:#9fb0c4;margin-bottom:18px;line-height:1.6">15 dakika işlem yapılmadı.<br><b style="color:#e8eef6">'+esc(nm)+'</b> olarak devam etmek için PIN girin.</div>'
    +'<input id="lockPin" type="password" inputmode="text" placeholder="PIN" style="width:100%;background:#101419;border:1px solid #2c3849;border-radius:11px;padding:14px;color:#e8eef6;font:600 18px ui-monospace,monospace;text-align:center;letter-spacing:6px;outline:none;box-sizing:border-box;margin-bottom:12px">'
    +'<div id="lockErr" style="display:none;font-size:12px;color:#ff5a5a;margin-bottom:10px"></div>'
    +'<button id="lockGo" style="width:100%;background:#ffb020;color:#10141b;border:0;border-radius:11px;padding:14px;font:700 14px system-ui;cursor:pointer;margin-bottom:9px">Kilidi Aç</button>'
    +'<button id="lockOut" style="width:100%;background:transparent;color:#9fb0c4;border:1px solid #2c3849;border-radius:11px;padding:12px;font:600 13px system-ui;cursor:pointer">Çıkış Yap</button></div>';
  ov.style.display='flex';
  const inp=document.getElementById('lockPin'), err=document.getElementById('lockErr');
  setTimeout(()=>{ try{ inp.focus(); }catch(e){} },80);
  async function tryUnlock(){
    const v=(inp.value||'').trim();
    if(!v){ err.textContent='PIN girin.'; err.style.display='block'; return; }
    try{
      const r=await fetch('api/login',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({sicil:currentUser.sicil, pin:v, code:accCode(), remember:getRemember()})});
      const d=await r.json();
      if(r.ok && d.ok){
        if(d.token){ authToken=d.token; safeStorage.set('hms_token',d.token); }
        inp.value=''; _locked=false; ov.remove(); resetIdle(); refreshPush(true);
      } else { err.textContent=d.error||'PIN doğru değil.'; err.style.display='block'; inp.value=''; }
    }catch(e){ err.textContent='Bağlantı hatası.'; err.style.display='block'; }
  }
  document.getElementById('lockGo').onclick=tryUnlock;
  inp.onkeydown=e=>{ if(e.key==='Enter') tryUnlock(); };
  document.getElementById('lockOut').onclick=()=>{ _locked=false; ov.style.display='none'; logout(true); };
}
function resetIdle(){
  if(_idleTimer) clearTimeout(_idleTimer);
  if(!currentUser || !SERVER_MODE) return;
  const _ms=idleMs(); if(!_ms) return;
  _idleTimer=setTimeout(lockScreen, _ms);
}
document.addEventListener('visibilitychange', function(){ if(!document.hidden && outboxPending()) serverSave(); });
window.addEventListener('online', function(){ if(outboxPending()) serverSave(); });
function initIdleLock(){
  ['pointerdown','keydown','touchstart','wheel'].forEach(ev=>
    document.addEventListener(ev, ()=>{ if(!_locked) resetIdle(); }, {passive:true}));
  document.addEventListener('visibilitychange', ()=>{ if(!document.hidden) try{ seenPull(); }catch(e){} if(!document.hidden && !_locked) resetIdle(); });
  resetIdle();
}
window.initIdleLock=initIdleLock; window.resetIdle=resetIdle;

/* ═══ WEB PUSH — uygulama kapalıyken de bildirim ═══ */
function b64ToU8(b64){
  const pad='='.repeat((4-b64.length%4)%4);
  const s=(b64+pad).replace(/-/g,'+').replace(/_/g,'/');
  const raw=atob(s), out=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++) out[i]=raw.charCodeAt(i);
  return out;
}
let _pushReady=false, _pushLast=0;
/* Aboneliği tazele — en fazla 30 dakikada bir */
function refreshPush(force){
  if(!force && Date.now()-_pushLast<30*60*1000) return;
  _pushLast=Date.now();
  setTimeout(initPush, 600);
}
window.refreshPush=refreshPush;
document.addEventListener('visibilitychange', ()=>{ if(!document.hidden) try{ seenPull(); }catch(e){} if(!document.hidden && currentUser && authToken) refreshPush(false); });
async function initPush(){
  try{
    if(!SERVER_MODE || !authToken || !currentUser) return;
    if(!('serviceWorker' in navigator) || !('PushManager' in window)) return;
    if(Notification.permission==='default'){ const p=await Notification.requestPermission(); if(p!=='granted') return; }
    if(Notification.permission!=='granted') return;
    const kr=await fetch('api/push/key',{cache:'no-store'}); const kd=await kr.json();
    if(!kd || !kd.publicKey) return;
    const reg=await navigator.serviceWorker.ready;
    let sub=await reg.pushManager.getSubscription();
    if(sub){
      const cur=btoa(String.fromCharCode(...new Uint8Array(sub.options.applicationServerKey||[]))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
      if(cur && cur!==kd.publicKey){ try{ await sub.unsubscribe(); }catch(e){} sub=null; }
    }
    if(!sub) sub=await reg.pushManager.subscribe({userVisibleOnly:true, applicationServerKey:b64ToU8(kd.publicKey)});
    await fetch('api/push/subscribe',{method:'POST',headers:getAuthHeaders(),body:JSON.stringify({sub:sub.toJSON()})});
    _pushReady=true;
  }catch(e){ /* sessiz */ }
}
window.initPush=initPush;
/* Sunucudan ilgili kişilere bildirim gönder */
function pushSend(opt){
  try{
    if(!SERVER_MODE || !authToken) return;
    fetch('api/push/send',{method:'POST',keepalive:true,headers:getAuthHeaders(),body:JSON.stringify({
      roles:opt.roles||[], sicils:opt.sicils||[], dept:opt.dept||'',
      title:opt.title||'MYD Takımhane', body:opt.body||'', url:opt.url||'/',
      tag:opt.tag||'', urgent:!!opt.urgent
    })}).catch(()=>{});
    // Talebe ait her bildirim, o tezgahın bölümündeki Üretim Mühendislerine de gider
    var m=String(opt.url||'').match(/[?&]req=([^&]+)/);
    if(m && (opt.roles||[]).indexOf('muh')<0){
      var r=(store.reqs||[]).find(function(x){ return x.id===decodeURIComponent(m[1]); });
      var dep=r&&typeof machineDept==='function'?machineDept(r.tezgah):'';
      if(dep) fetch('api/push/send',{method:'POST',keepalive:true,headers:getAuthHeaders(),body:JSON.stringify({
        roles:['muh'], sicils:[], dept:dep, title:opt.title||'MYD Takımhane', body:opt.body||'', url:opt.url, tag:opt.tag||'', urgent:!!opt.urgent })}).catch(()=>{});
    }
  }catch(e){}
}
window.pushSend=pushSend;
/* Talep bu kullanıcı tarafından mı açıldı */
function isMine(r){
  if(!currentUser||!r||!r.olusturan) return false;
  return String(r.olusturan.sicil)===String(currentUser.sicil);
}
window.isMine=isMine;
/* Talebi açan kişinin sicili — bildirim yalnızca ona gider */
function ownerSicils(r){
  const s=r&&r.olusturan&&r.olusturan.sicil;
  return s?[String(s)]:[];
}
window.ownerSicils=ownerSicils;
function reqLine(r){ return (r.isAparat?'Aparat':'İş '+(r.isemri||'—'))+' · '+(r.tezgah||''); }
function askNotifyPerm(){ try{ if(('Notification' in window) && Notification.permission==='default') Notification.requestPermission(); }catch(e){} }
/* İlk yükleme mi — ilk eşitlemede bildirim gösterme */
let _mergeBootstrapped=false;
function markBootstrapped(){ _mergeBootstrapped=true; }
window.markBootstrapped=markBootstrapped;
/* Bildirimi gösterilmiş talep/aşama çiftleri (cihazda saklanır, tekrar göstermez) */
function _notifKey(){ return 'notifSeen_'+(tenantCode||'L')+'_'+((currentUser&&currentUser.sicil)||'x'); }
let _notifCache=null;
function notifSeen(){
  if(!_notifCache){ try{ _notifCache=JSON.parse(safeStorage.get(_notifKey())||'{}')||{}; }catch(e){ _notifCache={}; } }
  return _notifCache;
}
function resetNotifCache(){ _notifCache=null; }
window.resetNotifCache=resetNotifCache;
/* Bu olay daha önce bildirildi mi — bildirilmediyse işaretleyip true döner */
function claimNotif(tag){
  const m=notifSeen();
  if(m[tag]) return false;
  m[tag]=now();
  // 400'den fazla kayıt birikirse en eskileri at
  const keys=Object.keys(m);
  if(keys.length>400){ keys.sort((a,b)=>m[a]-m[b]).slice(0,keys.length-300).forEach(k=>delete m[k]); }
  try{ safeStorage.set(_notifKey(), JSON.stringify(m)); }catch(e){}
  return true;
}
window.claimNotif=claimNotif;
/* Bu talebin bildirimi bu kullanıcıya gösterilir mi?
   Yönetici ve takımhane hepsini alır; üretim/NC yalnızca sorumlu olduğu bölümü. */
function notifyAllowed(r){
  if(!currentUser||!r) return false;
  const rl=roleOf(currentUser);
  if(rl==='yonetici'||rl==='takimhane') return true;
  if(isMine(r)) return true;
  const deps=(typeof userDepts==='function')?userDepts():[];
  if(!deps.length) return true;                 // bölüm tanımlı değilse kısıtlama yok
  const d=r.bolum||machineDept(r.tezgah);
  if(!d) return false;
  return deps.some(x=>normTr(x)===normTr(d));
}
window.notifyAllowed=notifyAllowed;
/* Kullanıcının rolüne göre bildirim üret */
function notifyForUser(prevMap){
  if(!currentUser) return;
  const rl=roleOf(currentUser), mine=[];
  (store.reqs||[]).forEach(r=>{
    const pv=prevMap.get(r.id);
    if(!pv) return;
    if((pv.stage||0)===(r.stage||0)) return;
    if(!notifyAllowed(r)) return;                // bölüm kapsamı dışı
    const st=r.stage||0;
    if(!claimNotif('st:'+r.id+':'+st)) return;   // bu aşama daha önce bildirildi
    // Takım Bağlama aşamasına geçti — tutucu/tezgah uyarısı
    if(st===2 && (rl==='takimhane'||rl==='yonetici')){
      const tut=[...new Set((r.tools||[]).map(t=>t.tutucu).filter(Boolean))].join(', ');
      pushNotify('🔩 Takım Bağlama — '+r.id,
        (r.isemri?'İş '+r.isemri+' · ':'')+r.tezgah+'\nTutucu: '+(tut||'belirtilmemiş')+'\nDoğru tutucu ve tezgaha bağlayın.',
        {requireInteraction:true});
      ding();
    }
    else if(st===1 && (rl==='takimhane'||rl==='yonetici')){
      pushNotify('📦 ERP Çıkışı — '+r.id, (r.isemri?'İş '+r.isemri+' · ':'')+r.tezgah);
    }
    else if(st===3 && (isMine(r)||rl==='yonetici')){
      pushNotify('✅ Boy Alma / Balans — '+r.id, r.tezgah+' için takımlar hazır.');
    }
    else if(st===4 && (isMine(r)||rl==='yonetici')){
      pushNotify('🚚 Teslim Edildi — '+r.id, r.tezgah);
    }
  });
}
function ding(){ try{ audioCtx=audioCtx||new (window.AudioContext||window.webkitAudioContext)(); const o=audioCtx.createOscillator(),g=audioCtx.createGain(); o.connect(g);g.connect(audioCtx.destination); o.frequency.value=880;o.type='sine'; g.gain.setValueAtTime(.0001,audioCtx.currentTime); g.gain.exponentialRampToValueAtTime(.18,audioCtx.currentTime+.02); g.gain.exponentialRampToValueAtTime(.0001,audioCtx.currentTime+.4); o.start();o.stop(audioCtx.currentTime+.42);}catch(e){} }
function updMuted(){ try{ return localStorage.getItem('th_mute_upd')==='1'; }catch(e){ return false; } }
function setUpdMuted(on){ try{ localStorage.setItem('th_mute_upd',on?'1':'0'); }catch(e){} }
window.updMuted=updMuted; window.setUpdMuted=setUpdMuted;
function notify(title,sub,kind,opt){ const t=document.getElementById('toasts'); if(!t) return;
  while(t.children.length>=3) t.firstElementChild.remove();
  const el=document.createElement('div'); el.className='toast'+(kind?' '+kind:''); el.style.cursor='pointer'; el.style.position='relative'; el.style.paddingRight='34px'; el.title='Kapatmak için dokunun veya sağa kaydırın';
  el.innerHTML=`<div class="ti">${esc(title)}</div><div class="ts">${esc(sub)}</div><span style="position:absolute;top:8px;right:11px;font-size:16px;line-height:1;color:var(--ink-mut)">×</span>`+(opt&&opt.mute?'<button type="button" class="tmute" style="margin-top:7px;background:none;border:1px solid var(--line2);border-radius:6px;color:var(--ink-dim);font:600 11px var(--body);padding:4px 8px;cursor:pointer">🔕 Bu bildirimleri kapat</button>':'');
  let gone=false; const kill=()=>{ if(gone) return; gone=true; el.style.transition='.25s'; el.style.opacity='0'; el.style.transform='translateX(40px)'; setTimeout(()=>el.remove(),250); };
  el.addEventListener('click',e=>{ if(e.target.classList.contains('tmute')){ setUpdMuted(true); try{ const c=document.getElementById('updMuteChk'); if(c) c.checked=false; }catch(_){} kill(); setTimeout(()=>notify('Kapatıldı','Talep güncelleme bildirimleri bu cihazda kapalı. Açmak için: Ayarlar → Genel','ok'),300); return; } kill(); });
  let sx=null; el.addEventListener('touchstart',e=>{ sx=e.touches[0].clientX; },{passive:true});
  el.addEventListener('touchmove',e=>{ if(sx==null) return; const dx=e.touches[0].clientX-sx; el.style.transform='translateX('+dx+'px)'; el.style.opacity=String(Math.max(.2,1-Math.abs(dx)/200)); },{passive:true});
  el.addEventListener('touchend',e=>{ if(sx==null) return; const dx=(e.changedTouches[0].clientX-sx); sx=null; if(Math.abs(dx)>60) kill(); else { el.style.transform=''; el.style.opacity=''; } });
  t.appendChild(el); setTimeout(kill,4200); }

/* ============ CONFIG-DRIVEN UI ============ */
function buildMachineSelect(){ const sel=document.getElementById('f_tezgah'); if(!sel) return; const cur=sel.value;
  let deps=store.config.departments; if(deptScoped()) deps=deps.filter(d=>isMyDept(d.name));
  sel.innerHTML='<option value="">Seçiniz…</option>'+deps.map(d=>`<optgroup label="${esc(d.name)}">`+d.machines.map(m=>`<option ${m===cur?'selected':''}>${esc(m)}</option>`).join('')+`</optgroup>`).join(''); }
function buildHolderDL(){ document.getElementById('holderDL').innerHTML=store.config.holders.map(h=>`<option value="${esc(h)}">`).join(''); }
function buildFilters(){
  const bsel=document.getElementById('flt_bolum'); const bc=bsel.value;
  bsel.innerHTML='<option value="" data-i18n="flt.allDept">Tüm Bölümler</option>'+store.config.departments.map(d=>`<option ${d.name===bc?'selected':''}>${esc(d.name)}</option>`).join('');
  const msel=document.getElementById('flt_tezgah'); const mc=msel.value;
  const all=store.config.departments.flatMap(d=>d.machines);
  msel.innerHTML='<option value="">Tüm Tezgahlar</option>'+all.map(m=>`<option ${m===mc?'selected':''}>${esc(m)}</option>`).join('');
}
function refreshConfigUI(){ buildMachineSelect(); buildHolderDL(); buildFilters(); }

/* ============ AUTH / KULLANICILAR ============ */
const LOGIN_KEY='takimhane_user_v1';
let currentUser=null, loginPick=null;
function brandLogoSrc(){ return (store.config && store.config.brandLogo) ? store.config.brandLogo : 'myd-logo.png'; }
function applyBrandLogo(){ try{ document.querySelectorAll('.brand .logo img').forEach(i=>{ i.src=brandLogoSrc(); }); }catch(e){} }
function logoSrc(){ const i=document.querySelector('.brand .logo img'); return (i&&i.src)?i.src:brandLogoSrc(); }
/* Yeni oluşturulan talebin eski silme izini temizler ve kaydı
   silme damgasının ilerisine taşır (cihaz saati geri kalsa bile
   senkronda elenmesin). */
function clearTombstone(r){
  if(!r||!r.id) return r;
  store.deleted=store.deleted||{};
  let en=0;
  [r.id, r.key].forEach(k=>{
    if(!k) return;
    const ts=store.deleted[k];
    if(ts){ en=Math.max(en,ts); delete store.deleted[k]; }
  });
  if(en && (r._upd||0)<=en) r._upd=en+1;
  return r;
}
window.clearTombstone=clearTombstone;
/* Silme kaydı: hem kalıcı kimliğe hem numaraya yazılır.
   Numara kaydı eski sürümlerle uyum içindir; yeni talepler kalıcı
   kimliğe baktığı için geri dönüşen numaradan etkilenmez. */
function tombstone(ids){
  store.deleted=store.deleted||{};
  const t=now();
  (Array.isArray(ids)?ids:[ids]).forEach(id=>{
    store.deleted[id]=t;
    const r=(store.reqs||[]).find(x=>x.id===id||x.key===id);
    if(r && r.key && r.key!==id) store.deleted[r.key]=t;
  });
}
function uploadBrandLogo(input){ if(!can('brand')){ notify('Yetki yok','Logo değiştirme yetkiniz yok','err'); input.value=''; return; } const f=input.files&&input.files[0]; if(!f) return; if(f.size>700*1024){ notify('Çok büyük','Logo en fazla ~700 KB olmalı','err'); input.value=''; return; } const rd=new FileReader(); rd.onload=()=>{ store.config=store.config||{}; store.config.brandLogo=rd.result; store.cfgUpd=now(); save(); applyBrandLogo(); const p=document.getElementById('brandLogoPreview'); if(p)p.src=rd.result; notify('Logo güncellendi','Tüm cihazlarda görünecek','ok'); }; rd.readAsDataURL(f); input.value=''; }
function resetBrandLogo(){ if(!can('brand')) return; if(store.config){ delete store.config.brandLogo; store.cfgUpd=now(); save(); } applyBrandLogo(); const p=document.getElementById('brandLogoPreview'); if(p)p.src=brandLogoSrc(); notify('Logo sıfırlandı','Varsayılan logo','ok'); }
function normRole(s){ const n=(''+s).toLocaleLowerCase('tr').replace(/ı/g,'i').replace(/ö/g,'o').replace(/ü/g,'u').replace(/ş/g,'s').replace(/ç/g,'c').replace(/ğ/g,'g').trim();
  if(n.includes('yonet')||n.includes('master')||n.includes('admin')||n.includes('yetkili')) return 'yonetici';
  if(n.includes('takim')||n.includes('hazirlama')) return 'takimhane';
  if(n.includes('uretim')&&n.includes('muhendis')) return 'uretim';   /* Üretim Mühendisi: üretim yetkileri + bölüm bildirimleri */
  if(n.includes('nc')||n.includes('muhendis')||n.includes('engineer')||n.includes('cam')) return 'nc';
  return 'uretim'; }
const ROLE_LABEL={uretim:'Üretim',takimhane:'Takımhane',nc:'NC Mühendis',yonetici:'Yönetici'};
const ROLE_TABS={uretim:['uretim','bolumler','arsiv','yardim'], takimhane:['takimhane','envanter','bolumler','arsiv','yardim'], nc:['nc','bolumler','arsiv','yardim'], yonetici:['uretim','takimhane','envanter','nc','bolumler','kpi','arsiv','yardim']};
const PLAN_LABEL={temel:'Temel',plus:'Plus',pro:'Pro'};
const PLAN_FEATURES={ temel:['uretim','takimhane','nc','bolumler','arsiv','yardim'], plus:['uretim','takimhane','nc','bolumler','kpi','arsiv','yardim'], pro:['uretim','takimhane','nc','bolumler','kpi','envanter','arsiv','yardim'] };
const PLAN_OF_TAB={kpi:'plus', envanter:'pro', oee:'pro'};
/* Şirketin satın aldığı paket (tavan) */
function companyPlan(){ if(typeof DEMO_MODE!=='undefined' && DEMO_MODE) return 'pro'; return (licenseState&&(licenseState.effectivePlan||licenseState.plan))||'temel'; }
const PLAN_ORDER=['temel','plus','pro'];
/* Kişiye atanan paket — atanmamışsa Temel */
function userPlanOf(sicil){ const m=(store.config&&store.config.userPlans)||{}; const v=m[String(sicil)]; return PLAN_ORDER.indexOf(v)>=0?v:'temel'; }
/* Geçerli paket: şirket paketi ile kişinin paketinden düşük olanı.
   Deneme süresinde ve Sistem Yöneticisinde şirket paketi geçerlidir. */
function currentPlan(){
  const c=companyPlan();
  if(typeof DEMO_MODE!=='undefined' && DEMO_MODE) return c;
  if(licenseState && licenseState.state==='trial') return c;
  if(!currentUser) return c;
  try{ if(typeof isSysAdmin==='function' && isSysAdmin()) return c; }catch(e){}
  const u=userPlanOf(currentUser.sicil);
  return PLAN_ORDER[Math.min(PLAN_ORDER.indexOf(c), PLAN_ORDER.indexOf(u))]||'temel';
}
window.companyPlan=companyPlan; window.userPlanOf=userPlanOf;
function planAllows(tabKey){ const need=PLAN_OF_TAB[tabKey]; if(!need) return true; const order=['temel','plus','pro']; return order.indexOf(currentPlan())>=order.indexOf(need); }
function showUpsell(tabKey){
  const need=PLAN_OF_TAB[tabKey]||'plus';
  const labels={kpi:'Performans / KPI Raporları', envanter:'Envanter Yönetimi'};
  let ov=document.getElementById('upsellOv'); if(ov) ov.remove();
  ov=document.createElement('div'); ov.id='upsellOv';
  ov.style.cssText='position:fixed;inset:0;z-index:99970;background:rgba(6,9,14,.85);display:flex;align-items:center;justify-content:center;padding:22px';
  ov.innerHTML=`<div style="max-width:400px;width:100%;background:linear-gradient(180deg,#161c26,#10141b);border:1px solid #2c3849;border-radius:18px;padding:28px;text-align:center;box-shadow:0 30px 70px rgba(0,0,0,.5)">
    <div style="font-size:38px;margin-bottom:10px">🔒</div>
    <div style="font:700 19px var(--display),Oswald,sans-serif;text-transform:uppercase;letter-spacing:.4px;color:#fff">${esc(labels[tabKey]||'Bu özellik')}</div>
    <div style="font-size:13.5px;color:#9fb0c4;margin:10px 0 20px;line-height:1.55">Bu özellik <b style="color:#ffb020">${PLAN_LABEL[need]}</b> pakette. Mevcut paketiniz: <b>${PLAN_LABEL[currentPlan()]||currentPlan()}</b>. Yükseltmek için bizimle iletişime geçin.</div>
    <button onclick="document.getElementById('upsellOv').remove()" style="width:100%;background:#ffb020;color:#10141b;border:0;border-radius:11px;padding:14px;font:700 14px Oswald,sans-serif;text-transform:uppercase;letter-spacing:1px;cursor:pointer">Anladım</button>
  </div>`;
  document.body.appendChild(ov);
  ov.addEventListener('click',e=>{ if(e.target===ov) ov.remove(); });
}
const TEST_PERSONNEL=[
  {sicil:'1001', ad:'Ahmet', soyad:'Yılmaz',   rol:'yonetici',  bolum:'',                   pin:'1234'},
  {sicil:'1002', ad:'Mehmet', soyad:'Demir',   rol:'takimhane', bolum:'',                   pin:'1234'},
  {sicil:'1003', ad:'Ayşe', soyad:'Kaya',      rol:'takimhane', bolum:'',                   pin:'1234'},
  {sicil:'2001', ad:'Mustafa', soyad:'Çelik',  rol:'nc',        bolum:'',                   pin:'1234'},
  {sicil:'2002', ad:'Elif', soyad:'Şahin',     rol:'nc',        bolum:'',                   pin:'1234'},
  {sicil:'3001', ad:'Hasan', soyad:'Aydın',    rol:'uretim',    bolum:'Küçük Yatay İşlem',  pin:'1234'},
  {sicil:'3002', ad:'Fatma', soyad:'Öztürk',   rol:'uretim',    bolum:'Büyük Yatay İşlem',  pin:'1234'},
  {sicil:'3003', ad:'Emre', soyad:'Koç',       rol:'uretim',    bolum:'5 Eksen',            pin:'1234'},
  {sicil:'3004', ad:'Zeynep', soyad:'Arslan',  rol:'uretim',    bolum:'Küçük Yatay İşlem',  pin:'1234'}
];
function ensureAdmin(){ if(!store.config.personnel) store.config.personnel=[];
  if(String(tenantCode||'').toUpperCase()==='TEST' && store.config.personnel.filter(p=>p.sicil!=='0000'&&p.sicil!==0).length===0){
    store.config.personnel=TEST_PERSONNEL.map(p=>Object.assign({},p)); return;
  }
  if(!store.config.personnel.some(p=>normRole(p.rol)==='yonetici')) store.config.personnel.unshift(Object.assign({},DEFAULT_ADMIN)); }
function getPerson(sicil){
  const sc=''+sicil;
  const rows=(store.config.personnel||[]).filter(p=>(''+p.sicil)===sc);
  if(!rows.length) return undefined;
  const base=Object.assign({},rows[0]);
  const seen={}, bl=[];
  const add=v=>{ const s=(''+(v||'')).trim(); if(!s) return; const k=normTr(s); if(!seen[k]){ seen[k]=1; bl.push(s); } };
  rows.forEach(p=>{ add(p.bolum); (p.bolumler||[]).forEach(add); });
  if(bl.length){ base.bolumler=bl; if(!base.bolum) base.bolum=bl[0]; }
  return base;
}
function roleOf(u){ return u?normRole(u.rol):'uretim'; }
function isMaster(){ return currentUser&&roleOf(currentUser)==='yonetici'; }
function canCreate(){ return currentUser&&['uretim','nc','yonetici'].includes(roleOf(currentUser)); }
function canToolroom(){ return currentUser&&['takimhane','yonetici'].includes(roleOf(currentUser)); }
/* Teslim alma yetkisi: talebi açan taraf teslim alır — üretim ve NC mühendisliği dahil */
function canReceive(){ return currentUser&&['uretim','nc','yonetici'].includes(roleOf(currentUser)); }
/* Aynı sicil birden çok satırda geçiyorsa kişi tüm o bölümlerden sorumludur */
function userDepts(){
  if(!currentUser) return [];
  const out=[], seen={};
  const add=v=>{ const s=(''+(v||'')).trim(); if(!s) return; const k=normTr(s); if(!seen[k]){ seen[k]=1; out.push(s); } };
  add(currentUser.bolum);
  (currentUser.bolumler||[]).forEach(add);
  const sc=''+(currentUser.sicil||'');
  (store.config&&store.config.personnel||[]).forEach(p=>{
    if((''+p.sicil)!==sc) return;
    add(p.bolum); (p.bolumler||[]).forEach(add);
  });
  return out;
}
function userDept(){ const d=userDepts(); return d.length?d[0]:''; }
function userDeptLabel(){ const d=userDepts(); return d.length>1?d.join(' + '):(d[0]||''); }
function deptScoped(){ return roleOf(currentUser)==='uretim' && userDepts().length>0; }
function isMyDept(name){ const n=normTr(name||''); return userDepts().some(d=>normTr(d)===n); }
function deptVisible(r){
  if(!deptScoped()) return true;
  const md=normTr(machineDept(r.tezgah));
  return userDepts().some(d=>normTr(d)===md);
}
function visibleReqs(){
  if(deptScoped()) return store.reqs.filter(r=>deptVisible(r)&&r.source!=='nc');
  if(roleOf(currentUser)==='uretim') return store.reqs.filter(r=>r.source!=='nc');
  if(roleOf(currentUser)==='nc') return store.reqs.filter(r=>r.source==='nc');
  return store.reqs; }
/* ── Tamamlanan talepler: 24 saat aktif ekranda kalır, sonra sadece arşivde ── */
function autoArchiveH(){ const v=store.config&&store.config.autoArchiveH; return (typeof v==='number'&&v>0)?v:24; }
function recentlyDelivered(r){ if(!r||r.stage<4) return false; const d=(typeof deliveredTs==='function'?deliveredTs(r):0)||0; return d>0 && (now()-d) < autoArchiveH()*3600000; }
/* Üretim ve NC ekranlarında teslim onaylanan talep beklemeden arşive gider —
   sahadaki kişi onayladığı işi ekranında tutmak istemiyor. Takımhane
   ekranında ise 24 saat görünmeye devam eder (teslim kaydı takip edilsin). */
function confirmedDelivered(r){ return !!(r && r.stage>=4 && r.teslimTeyit); }
function recentlyCancelled(r){ return !!(r&&r.iptal) && (now()-r.iptal.ts) < autoArchiveH()*3600000; }
function inActiveView(r){ if(r&&r.iptal) return recentlyCancelled(r); return r.stage<4 || recentlyDelivered(r); }
/* Üretim ve NC ekranı: teslim onaylanan talep beklemeden arşive taşınır */
function inFieldView(r){ if(confirmedDelivered(r)) return false; return inActiveView(r); }
function initials(p){ return ((p.ad||' ')[0]+(p.soyad||' ')[0]).toUpperCase(); }
function userName(p){ return ((p.ad||'')+' '+(p.soyad||'')).trim()||(''+p.sicil); }
function actor(){ return currentUser?userName(currentUser):'—'; }
/* #5 Denetim kaydı — kim, ne zaman, ne yaptı */
function logAudit(action, detail, reqId){
  try{ store.audit=store.audit||[];
    store.audit.unshift({ts:now(), by:actor(), sicil:currentUser?currentUser.sicil:'', rol:currentUser?roleOf(currentUser):'', action, detail:detail||'', reqId:reqId||''});
    if(store.audit.length>500) store.audit.length=500;
  }catch(e){}
}
/* #3 Bağlantı geri gelince yerel değişiklikleri hemen sunucuya it */
window.addEventListener('online', ()=>{ if(SERVER_MODE && authToken){ serverStatus(true); serverSave(); notify('Bağlantı geri geldi','Değişiklikler eşitleniyor…','ok'); } });
window.addEventListener('offline', ()=>{ if(SERVER_MODE){ serverStatus(false); notify('Bağlantı koptu','Çevrimdışı çalışıyorsunuz — değişiklikler kaydedilip bağlanınca eşitlenecek','err'); } });
function restoreLogin(){
  // Önce yeni key'i dene (hms_user - JSON objesi)
  try{ const raw=safeStorage.get('hms_user'); if(raw){ const u=JSON.parse(raw); if(u&&u.sicil){ const p=getPerson(u.sicil); currentUser=p||u;
    // Kayıtlı oturumla açılışta bildirim aboneliğini yenile (eskiden yalnız ilk girişte yapılıyordu)
    if(authToken) refreshPush(true);
    return; } } }catch(e){}
  // Eski key'i dene (LOGIN_KEY - sadece sicil)
  if(!HAS_LS) return; try{ const s=localStorage.getItem(LOGIN_KEY); if(s){ const p=getPerson(s); if(p) currentUser=p; } }catch(e){}
}
function localLogin(sicil,pin){
  const p=getPerson(sicil); if(!p){ notify('Bulunamadı','Personel kaydı yok','err'); return false; }
  if(DEMO_MODE){ currentUser=p; safeStorage.set('hms_user',JSON.stringify(safeUser(p))); renderUserBox(); applyRoleUI(); renderAll(); closeLogin(); return true; }
  if(SERVER_MODE){ notify('Bağlantı gerekli','Kimlik doğrulama sunucuda yapılır — internet bağlantınızı kontrol edin','err'); return false; }
  if(p.pin&&(''+p.pin)!==(''+pin)){ notify('Hatalı PIN','PIN doğru değil','err'); return false; }
  currentUser=p; safeStorage.set('hms_user', JSON.stringify(safeUser(p)));
  closeLogin(); applyRoleUI(); renderUserBox(); renderAll(); notify('Giriş yapıldı', userName(p)+' · '+ROLE_LABEL[roleOf(p)],'ok'); escalateScan(); maybeDeepLink(); return true; }
function doLogin(sicil,pin,newPin){
  if(SERVER_MODE){
    // Sunucu modunda: /api/login → JWT
    serverLogin(sicil,pin,newPin).then(result=>{
      if(!result.ok){
        if(result.noPin){ showFirstPin(sicil, newPin?result.error:''); return; }
        if(result.needPin){ loginPick=getPerson(sicil)||(String(sicil)==='admin'?Object.assign({},DEFAULT_ADMIN):{sicil:sicil,ad:sicil,soyad:'',rol:''}); renderLogin(); return; }
        if(result.offline){ goOffline(); return localLogin(sicil,pin); }
        if(/\u015firket kodu/i.test(result.error||'')){ notify('Şirket Kodu', result.error,'err'); clearTenant(); showTenantGate(); return; }
        notify('Giriş Hatası', result.error,'err'); return;
      }
      currentUser=result.user;
      safeStorage.set('hms_user', JSON.stringify(safeUser(currentUser)));
      closeLogin(); applyRoleUI(); renderUserBox();
      askNotifyPerm(); refreshPush(true); initIdleLock(); setTimeout(checkReleaseAnnounce,2500);
      serverLoad().then(()=>{ notify('Giriş yapıldı', (currentUser.ad||currentUser.sicil)+' · '+(ROLE_LABEL[roleOf(currentUser)]||roleOf(currentUser)),'ok'); escalateScan(); maybeDeepLink(); if(result.license){ licenseState=result.license; applyLicenseUI(); } try{ if('Notification' in window && Notification.permission==='default' && (role==='takimhane'||role==='yonetici')) Notification.requestPermission(); }catch(e){} maybeOnboard(); if(result.mustChangePin){ if(String(currentUser.sicil)==='admin') showAdminPinSetup(true); else showMyPinSetup(true); } });
    });
    return true;
  }
  return localLogin(sicil,pin); }
/* İlk giriş: şifresi olmayan kişi kendi şifresini belirleyip girer */
function showFirstPin(sicil, errMsg){
  const p=getPerson(sicil)||{sicil};
  let ov=document.getElementById('firstPinOv'); if(ov) ov.remove();
  ov=document.createElement('div'); ov.id='firstPinOv';
  ov.style.cssText='position:fixed;inset:0;z-index:99998;background:rgba(6,9,14,.94);display:flex;align-items:center;justify-content:center;padding:20px';
  ov.innerHTML='<div style="max-width:360px;width:100%;background:var(--bg2);border:1px solid var(--line2);border-radius:16px;padding:24px">'
    +'<div style="font-size:30px;text-align:center;margin-bottom:8px">👋</div>'
    +'<div style="font:800 16px var(--body);color:var(--ink);text-align:center">Hoş geldiniz, '+esc(userName(p)||sicil)+'</div>'
    +'<div style="font:400 12px/1.55 var(--body);color:var(--ink-mut);text-align:center;margin:6px 0 16px">İlk girişiniz. Yalnızca sizin bileceğiniz bir şifre belirleyin — bir sonraki girişte bunu soracağız. Harf ve rakam kullanabilirsiniz.</div>'
    +'<input id="fp1" type="password" autocomplete="new-password" maxlength="20" placeholder="Şifreniz" style="width:100%;margin-bottom:9px;padding:13px;border-radius:10px;font:600 15px var(--body);text-align:center;letter-spacing:2px">'
    +'<input id="fp2" type="password" autocomplete="new-password" maxlength="20" placeholder="Şifreniz (tekrar)" style="width:100%;margin-bottom:10px;padding:13px;border-radius:10px;font:600 15px var(--body);text-align:center;letter-spacing:2px">'
    +'<div id="fpErr" style="'+(errMsg?'':'display:none;')+'font:500 12px var(--body);color:var(--red);text-align:center;margin-bottom:9px">'+esc(errMsg||'')+'</div>'
    +'<button id="fpGo" class="btn" style="width:100%;padding:13px">Şifremi belirle ve gir</button>'
    +'<button onclick="document.getElementById(\'firstPinOv\').remove()" class="btn ghost" style="width:100%;padding:10px;margin-top:8px">Bu ben değilim</button></div>';
  document.body.appendChild(ov);
  const e=document.getElementById('fpErr'), a1=document.getElementById('fp1'), a2=document.getElementById('fp2');
  setTimeout(()=>{ try{ a1.focus(); }catch(x){} },80);
  const go=()=>{ const v=(a1.value||'').trim();
    if(v.length<4){ e.textContent='En az 4 karakter girin.'; e.style.display='block'; return; }
    if(v!==(a2.value||'').trim()){ e.textContent='İki şifre aynı değil.'; e.style.display='block'; return; }
    a1.value=''; a2.value=''; ov.remove(); doLogin(sicil,'',v); };
  document.getElementById('fpGo').onclick=go;
  a2.onkeydown=ev=>{ if(ev.key==='Enter') go(); };
}
window.showFirstPin=showFirstPin;
/* Kişinin kendi şifresini belirlemesi — geçici şifreyle girenlerde zorunlu */
function showMyPinSetup(forced){
  let ov=document.getElementById('myPinOv'); if(ov) ov.remove();
  ov=document.createElement('div'); ov.id='myPinOv';
  ov.style.cssText='position:fixed;inset:0;z-index:99998;background:rgba(6,9,14,.94);display:flex;align-items:center;justify-content:center;padding:20px';
  ov.innerHTML='<div style="max-width:360px;width:100%;background:var(--bg2);border:1px solid var(--line2);border-radius:16px;padding:24px">'
    +'<div style="font-size:30px;text-align:center;margin-bottom:8px">🔑</div>'
    +'<div style="font:800 16px var(--body);color:var(--ink);text-align:center;margin-bottom:6px">'+(forced?'Kendi şifrenizi belirleyin':'Şifremi değiştir')+'</div>'
    +'<div style="font:400 12px/1.55 var(--body);color:var(--ink-mut);text-align:center;margin-bottom:16px">'+(forced?'Geçici şifreyle giriş yaptınız. Devam etmek için yalnızca sizin bileceğiniz bir şifre belirleyin.':'Yeni şifreniz Excel yüklemelerinde değişmez.')+' Harf ve rakam kullanabilirsiniz (4–20 karakter).</div>'
    +'<input id="myPin1" type="password" autocomplete="new-password" maxlength="20" placeholder="Yeni şifre" style="width:100%;margin-bottom:9px;padding:13px;border-radius:10px;font:600 15px var(--body);text-align:center;letter-spacing:2px">'
    +'<input id="myPin2" type="password" autocomplete="new-password" maxlength="20" placeholder="Yeni şifre (tekrar)" style="width:100%;margin-bottom:10px;padding:13px;border-radius:10px;font:600 15px var(--body);text-align:center;letter-spacing:2px">'
    +'<div id="myPinErr" style="display:none;font:500 12px var(--body);color:var(--red);text-align:center;margin-bottom:9px"></div>'
    +'<button id="myPinGo" class="btn" style="width:100%;padding:13px">Şifremi kaydet</button>'
    +(forced?'<button onclick="document.getElementById(\'myPinOv\').remove();logout(true)" class="btn ghost" style="width:100%;padding:10px;margin-top:8px">Çıkış yap</button>':'<button onclick="document.getElementById(\'myPinOv\').remove()" class="btn ghost" style="width:100%;padding:10px;margin-top:8px">Vazgeç</button>')
    +'</div>';
  document.body.appendChild(ov);
  const e=document.getElementById('myPinErr'), p1=document.getElementById('myPin1'), p2=document.getElementById('myPin2');
  setTimeout(()=>{ try{ p1.focus(); }catch(x){} },80);
  const go=async()=>{
    const v=(p1.value||'').trim();
    if(v.length<4){ e.textContent='En az 4 karakter girin.'; e.style.display='block'; return; }
    if(v!==(p2.value||'').trim()){ e.textContent='İki şifre aynı değil.'; e.style.display='block'; return; }
    try{
      const r=await fetch('api/my-pin',{method:'POST',headers:getAuthHeaders(),body:JSON.stringify({newPin:v})});
      const d=await r.json();
      if(!r.ok){ e.textContent=d.error||'Kaydedilemedi'; e.style.display='block'; return; }
      p1.value=''; p2.value=''; ov.remove();
      notify('Şifreniz kaydedildi','Bundan sonra bu şifreyle giriş yapacaksınız','ok');
      try{ logAudit('Kendi şifresini belirledi', userName(currentUser)); }catch(x){}
    }catch(x){ e.textContent='Sunucuya bağlanılamadı'; e.style.display='block'; }
  };
  document.getElementById('myPinGo').onclick=go;
  p2.onkeydown=ev=>{ if(ev.key==='Enter') go(); };
}
window.showMyPinSetup=showMyPinSetup;
/* Sistem Yöneticisi: kişinin şifresini sıfırla → tek kullanımlık geçici şifre */
async function pinReset(sicil){
  const p=getPerson(sicil); if(!p) return;
  if(!confirm(userName(p)+' kişisinin şifresi sıfırlansın mı?\n\nMevcut şifresi silinir ve açık oturumları kapanır. Bir sonraki girişte adını seçip yeni şifresini kendisi belirler.')) return;
  try{
    const r=await fetch('api/pin-reset',{method:'POST',headers:getAuthHeaders(),body:JSON.stringify({sicil})});
    const d=await r.json(); if(!r.ok){ notify('Hata',d.error||'Sıfırlanamadı','err'); return; }
    (store.config.personnel||[]).forEach(q=>{ if(String(q.sicil)===String(sicil)){ q.pinSelf=false; q.pinVar=false; } });
    notify('Şifre sıfırlandı', userName(p)+' bir sonraki girişte yeni şifresini belirleyecek','ok'); try{ renderPermPane(); }catch(x){} renderPinList();
    try{ logAudit('Şifre sıfırlandı', userName(p)); }catch(x){}
  }catch(x){ notify('Hata','Sunucuya bağlanılamadı','err'); }
}
async function pinBulk(){
  if(!confirm('Şifresi tanımlı olmayan herkese geçici şifre üretilsin mi?\n\nListeyi yazdırıp kişilere dağıtabilirsiniz.')) return;
  try{
    const r=await fetch('api/pin-bulk',{method:'POST',headers:getAuthHeaders()});
    const d=await r.json(); if(!r.ok){ notify('Hata',d.error||'Üretilemedi','err'); return; }
    if(!d.list.length){ notify('Gerek yok','Herkesin şifresi zaten tanımlı','ok'); return; }
    const rows=d.list.map(x=>'<tr><td style="padding:7px 9px;font-family:ui-monospace,monospace">'+esc(x.sicil)+'</td><td style="padding:7px 9px">'+esc((x.ad+' '+x.soyad).trim())+'</td><td style="padding:7px 9px;font:800 15px ui-monospace,monospace;letter-spacing:3px;color:var(--amber)">'+esc(x.temp)+'</td></tr>').join('');
    _ov('pinOv', _hdr('🔑','Geçici şifreler ('+d.list.length+' kişi)','<button onclick="pinBulkPrint()" style="background:transparent;border:1px solid var(--line);border-radius:7px;color:var(--ink-dim);font:600 10.5px var(--body);padding:5px 9px;cursor:pointer">🖨 Yazdır</button>')
      +'<div style="padding:10px 14px;font:400 11.5px/1.5 var(--body);color:var(--ink-mut)">Her kişi ilk girişte kendi şifresini belirleyecek. Bu liste bir daha gösterilmez.</div>'
      +'<div id="pinBulkTbl" style="overflow:auto;padding:0 8px 12px"><table style="width:100%;border-collapse:collapse;font:500 12.5px var(--body);color:var(--ink)">'+rows+'</table></div>', 50);
    try{ logAudit('Toplu geçici şifre', d.list.length+' kişi'); }catch(x){}
  }catch(x){ notify('Hata','Sunucuya bağlanılamadı','err'); }
}
/* Personel şifre listesi — arama + tek dokunuşla sıfırlama */
function renderPinList(){
  const el=document.getElementById('pinList'); if(!el) return;
  const q=normTr((document.getElementById('pinQ')||{}).value||'');
  const ppl=uniqPersonnel().filter(p=>String(p.sicil)!=='admin')
    .filter(p=>!q||normTr(userName(p)).indexOf(q)>=0||String(p.sicil).indexOf(q)>=0)
    .sort((x,y)=>userName(x).localeCompare(userName(y),'tr'));
  el.innerHTML=ppl.length?ppl.map(p=>{
    const set=!!(p.pinSelf||p.pinVar);
    return '<div style="display:flex;align-items:center;gap:10px;padding:9px 12px;border-bottom:1px solid var(--line)">'
      +'<div style="flex:1;min-width:0"><div style="font:700 12.5px var(--body);color:var(--ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'+esc(userName(p))+'</div>'
      +'<div style="font:500 10.5px var(--body);color:var(--ink-mut);margin-top:2px">'+esc(p.sicil)+' · '+(set?'<span style="color:var(--teal)">✓ şifresini belirledi</span>':'<span style="color:var(--ink-mut)">ilk girişte belirleyecek</span>')+'</div></div>'
      +(set?'<button onclick="pinReset(\''+esc(p.sicil)+'\')" style="flex-shrink:0;padding:7px 12px;border-radius:8px;border:1px solid rgba(255,176,32,.45);background:transparent;color:var(--amber);font:700 11px var(--body);cursor:pointer">🔑 Sıfırla</button>':'')
      +'</div>'; }).join('')
    :'<div style="padding:18px;text-align:center;color:var(--ink-mut);font-size:12.5px">Kişi bulunamadı</div>';
}
window.renderPinList=renderPinList;
function pinBulkPrint(){ const t=document.getElementById('pinBulkTbl'); if(!t) return; const w=window.open('','_blank'); if(!w) return;
  w.document.write('<html><head><title>Geçici şifreler</title><style>body{font-family:system-ui;padding:24px}td{border-bottom:1px solid #ddd;padding:9px 12px}td:last-child{font:700 18px monospace;letter-spacing:3px}</style></head><body><h2>'+esc(tenantName||'')+' · Geçici şifreler</h2><p>İlk girişte kendi şifrenizi belirleyeceksiniz.</p>'+t.innerHTML.replace(/color:var\(--amber\)/g,'')+'</body></html>'); w.document.close(); w.print(); }
/* Şirket giriş kodu kartı */
async function loadAccBox(){
  const el=document.getElementById('accBox'); if(!el||!isSysAdmin()) return;
  try{ const r=await fetch('api/tenant/access',{headers:getAuthHeaders(),cache:'no-store'}); const d=await r.json();
    el.innerHTML=d.ok?'<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><span id="accVal" style="font:800 20px ui-monospace,monospace;letter-spacing:2px;color:var(--amber);background:var(--bg);border:1px solid var(--line2);border-radius:9px;padding:9px 14px">'+esc(d.code)+'</span>'
      +'<button class="btn ghost" onclick="accCopy()" style="width:auto;padding:9px 14px">📋 Kopyala</button>'
      +'<button class="btn ghost" onclick="accRotate()" style="width:auto;padding:9px 14px">↻ Yeni kod üret</button></div>':'<span style="color:var(--ink-mut)">Alınamadı</span>';
  }catch(x){ el.innerHTML='<span style="color:var(--ink-mut)">Sunucuya bağlanılamadı</span>'; }
}
function accCopy(){ const v=(document.getElementById('accVal')||{}).textContent||''; try{ navigator.clipboard.writeText(v); notify('Kopyalandı',v,'ok'); }catch(x){ prompt('Şirket kodu',v); } }
async function accRotate(){
  if(!confirm('Yeni şirket kodu üretilsin mi?\n\nEski kod yeni girişlerde artık çalışmaz. Şu an oturumu açık olanlar etkilenmez; yeniden giriş yaparken yeni kodu girmeleri gerekir.')) return;
  try{ const r=await fetch('api/tenant/access',{method:'POST',headers:getAuthHeaders()}); const d=await r.json();
    if(!r.ok||!d.ok){ notify('Hata',d.error||'Üretilemedi','err'); return; }
    safeStorage.set('hms_acc', d.code); loadAccBox(); notify('Yeni şirket kodu',d.code,'ok');
    try{ logAudit('Şirket kodu yenilendi',''); }catch(x){}
  }catch(x){ notify('Hata','Sunucuya bağlanılamadı','err'); }
}
function setRequirePin(on){ store.config.requirePin=!!on; store.cfgUpd=now(); if(typeof forceCfgPush==='function') forceCfgPush(); save(); notify(on?'Şifre zorunlu':'Şifresiz giriş açık', on?'Şifresi olmayan kişiler giriş yapamaz':'Dikkat: şirket kodunu bilen herkes şifresiz kişilerin hesabına girebilir', on?'ok':'err'); renderSettings(); }
window.pinReset=pinReset; window.pinBulk=pinBulk; window.pinBulkPrint=pinBulkPrint; window.loadAccBox=loadAccBox; window.accCopy=accCopy; window.accRotate=accRotate; window.setRequirePin=setRequirePin;
function showAdminPinSetup(forced){
  let ov=document.getElementById('adminPinOv'); if(ov) ov.remove();
  ov=document.createElement('div'); ov.id='adminPinOv';
  ov.style.cssText='position:fixed;inset:0;z-index:99985;background:rgba(8,11,16,.92);display:flex;align-items:center;justify-content:center;padding:22px';
  ov.innerHTML=`<div style="width:100%;max-width:400px;background:linear-gradient(180deg,#161c26,#10141b);border:1px solid #2c3849;border-radius:18px;padding:32px 28px;box-shadow:0 30px 70px rgba(0,0,0,.5)">
    <div style="font:700 22px/1.1 Oswald,sans-serif;text-transform:uppercase;letter-spacing:.5px;color:#fff;text-align:center">${forced?'Yönetici Şifresi Belirleyin':'Şifre Değiştir'}</div>
    <div style="font-size:13px;color:#9fb0c4;margin:10px 0 20px;line-height:1.5;text-align:center">${forced?'Güvenlik için varsayılan 1234 yerine size özel bir şifre belirleyin. Sadece siz bileceksiniz.':'Yeni yönetici şifrenizi girin.'}</div>
    <input id="newAdminPin" type="password" inputmode="text" autocomplete="new-password" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="Yeni şifre (en az 4 hane)" style="width:100%;box-sizing:border-box;background:#0b0f15;border:1px solid #3a4a60;border-radius:11px;padding:14px;color:#e8eef6;font-size:16px;text-align:center;letter-spacing:3px;outline:none;margin-bottom:10px">
    <input id="newAdminPin2" type="password" inputmode="text" autocomplete="new-password" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="Tekrar girin" style="width:100%;box-sizing:border-box;background:#0b0f15;border:1px solid #3a4a60;border-radius:11px;padding:14px;color:#e8eef6;font-size:16px;text-align:center;letter-spacing:3px;outline:none">
    <div id="adminPinErr" style="color:#ff5a5a;font-size:12.5px;min-height:17px;margin:9px 0 4px;text-align:center"></div>
    <button id="adminPinGo" style="width:100%;background:#ffb020;color:#10141b;border:0;border-radius:11px;padding:15px;font:700 15px Oswald,sans-serif;text-transform:uppercase;letter-spacing:1px;cursor:pointer">Kaydet</button>
    ${forced?'':'<button id="adminPinCancel" style="width:100%;background:transparent;color:#9fb0c4;border:1px solid #3a4a60;border-radius:11px;padding:12px;margin-top:10px;cursor:pointer;font-size:13px">Vazgeç</button>'}
  </div>`;
  document.body.appendChild(ov);
  const go=ov.querySelector('#adminPinGo'), e=ov.querySelector('#adminPinErr');
  go.onclick=async()=>{
    const p1=ov.querySelector('#newAdminPin').value, p2=ov.querySelector('#newAdminPin2').value;
    if(p1.length<4){ e.textContent='En az 4 haneli olmalı'; return; }
    if(p1==='1234'){ e.textContent='Varsayılan 1234 kullanılamaz'; return; }
    if(p1!==p2){ e.textContent='Şifreler eşleşmiyor'; return; }
    go.textContent='Kaydediliyor...'; go.disabled=true; e.textContent='';
    const r=await serverChangeAdminPin(p1); go.disabled=false; go.textContent='Kaydet';
    if(r.ok){ ov.remove(); notify('Şifre güncellendi','Yeni yönetici şifreniz kaydedildi','ok'); }
    else { e.textContent=r.error||'Hata'; }
  };
  const c=ov.querySelector('#adminPinCancel'); if(c) c.onclick=()=>ov.remove();
  setTimeout(()=>ov.querySelector('#newAdminPin').focus(),60);
}
async function serverChangeAdminPin(newPin){
  if(!SERVER_MODE) return {ok:false,error:'Sunucu modunda (internet) yapılmalı'};
  try{ const r=await fetch('/api/change-admin-pin',{method:'POST',headers:getAuthHeaders(),body:JSON.stringify({newPin})}); return await r.json(); }
  catch(e){ return {ok:false,error:'Bağlantı hatası'}; }
}
function logout(force){
  // Kilit ekranından gelen çıkış onaysızdır; diğer her yerde emin misiniz sorulur
  var _pend=0; try{ _pend=outboxPending(); }catch(e){}
  if(!force && !confirm(_pend?('⚠ '+_pend+' talep henüz sunucuya ulaşmadı.\n\nKaybolmaz: bu cihazda saklanır ve internet gelince otomatik gönderilir.\n\nÇıkış yapılsın mı?'):'Çıkış yapmak istediğinize emin misiniz?')) return;
  if(_pend){ try{ serverSave(); }catch(e){} }
  // Bildirim aboneliği bilerek korunur: kilit ekranından veya çıkıştan sonra da
  // bildirim gelmeye devam eder. Bu cihazda başka biri giriş yaparsa sunucu
  // aboneliği otomatik olarak yeni kullanıcıya devreder.
  if(SERVER_MODE){ fetch('/api/logout',{method:'POST',headers:getAuthHeaders()}).catch(()=>{}); clearAuthToken(); }
  // Cihazda şirket verisi bırakma
  if(SERVER_MODE){
    try{ if(HAS_LS) localStorage.removeItem(LS); }catch(e){}
    store={reqs:[],seq:1,config:JSON.parse(JSON.stringify(DEFAULT_CONFIG)),cfgUpd:0,deleted:{},_tenant:tenantCode||null};
  }
  if(_idleTimer) clearTimeout(_idleTimer);
  resetSeenCache(); resetNotifCache(); _mergeBootstrapped=false;
  currentUser=null; safeStorage.remove('hms_user');
  _rosterDone=false; loginPick=null;
  renderUserBox(); openLogin(); }
/* Cihazda saklanacak kullanıcı: PIN/hash asla yazılmaz */
function safeUser(u){ if(!u) return u; const q=Object.assign({},u); delete q.pin; delete q.pinHash; return q; }
function renderUserBox(){ const b=document.getElementById('userBox'); const cb=document.getElementById('cfgBtn'); if(!currentUser){ b.innerHTML=''; if(cb) cb.style.display='none'; renderTenantChip(); const mn0=document.getElementById('mobHeaderName'); if(mn0) mn0.textContent='—'; const ms0=document.getElementById('mobHeaderSub'); if(ms0) ms0.textContent=''; return; } renderTenantChip(); const r=roleOf(currentUser);
  b.innerHTML=`<div class="userbox"><div class="uava av-${r}">${initials(currentUser)}</div><div><div class="un">${esc(userName(currentUser))}</div><div class="ur">${ROLE_LABEL[r]} · ${esc(currentUser.sicil)}</div></div><button class="logout" onclick="showMyPinSetup(false)" title="Şifremi değiştir" style="margin-right:4px">🔑</button><button class="logout" onclick="logout()">Çıkış</button></div>`;
  const mn=document.getElementById('mobHeaderName'); if(mn) mn.textContent=userName(currentUser);
  const ms=document.getElementById('mobHeaderSub'); if(ms) ms.textContent=(tenantName||tenantCode||'—')+' · '+ROLE_LABEL[r]; }
function applyRoleUI(){ const allowed=ROLE_TABS[roleOf(currentUser)]||['uretim'];
  document.querySelectorAll('#mobileBottomNav .mbn-item[data-mbn]').forEach(b=>{ b.style.display=allowed.includes(b.dataset.mbn)?'flex':'none'; });
  document.querySelectorAll('.role-btn').forEach(btn=>{ const r=btn.dataset.role; const roleOk=allowed.includes(r);
    btn.style.display=roleOk?'flex':'none';
    const locked=roleOk && !planAllows(r);
    btn.classList.toggle('plan-locked', locked);
    let lk=btn.querySelector('.plan-lock'); 
    if(locked){ if(!lk){ lk=document.createElement('span'); lk.className='plan-lock'; lk.textContent='🔒'; lk.style.cssText='position:absolute;top:2px;right:6px;font-size:10px'; btn.style.position='relative'; btn.appendChild(lk); } btn.style.opacity='.55'; }
    else{ if(lk) lk.remove(); btn.style.opacity=''; }
  });
  const cb=document.getElementById('cfgBtn'); cb.style.display=canSettings()?'flex':'none';
  if(!allowed.includes(role) && !_xTab(role)) role=allowed[0];
  document.querySelectorAll('.role-btn').forEach(x=>x.classList.toggle('active',x.dataset.role===role));
  ['uretim','takimhane','nc','bolumler','kpi','arsiv','yardim'].forEach(v=>{ const el=document.getElementById('view-'+v); if(el) el.style.display=(v===role)?'block':'none'; }); }
function openLogin(){
  if(DEMO_MODE){ startDemo(); return; }
  if(SERVER_MODE && !tenantCode){ showTenantGate(); return; }
  renderLogin(); document.getElementById('loginOverlay').classList.add('open');
  loadRoster(); }
/* Giriş ekranı için personel listesini sunucudan çek (oturum gerekmez) */
let _rosterDone=false;
function loadRoster(){
  if(!SERVER_MODE || !tenantCode || _rosterDone) return;
  fetch('api/roster?code='+encodeURIComponent(accCode()),{cache:'no-store'})
    .then(r=>r.ok?r.json():null)
    .then(d=>{
      if(!d || !Array.isArray(d.personnel) || !d.personnel.length) return;
      _rosterDone=true;
      if(!store.config) store.config=JSON.parse(JSON.stringify(DEFAULT_CONFIG));
      const have=new Map((store.config.personnel||[]).map(p=>[String(p.sicil),p]));
      d.personnel.forEach(p=>{
        const k=String(p.sicil), ex=have.get(k);
        if(!ex){ have.set(k,p); return; }
        ex.pinVar=!!p.pinVar; delete ex.pin;
        (store.config.personnel||[]).forEach(q=>{ if(String(q.sicil)===k){ q.pinVar=!!p.pinVar; delete q.pin; } });
        // Sunucudaki bölüm listesi daha güncelse al
        if(Array.isArray(p.bolumler)&&p.bolumler.length>(ex.bolumler||[]).length) ex.bolumler=p.bolumler.slice();
      });
      store.config.personnel=[...have.values()];
      // Oturumdaki kullanıcının bölüm listesini tazele
      if(currentUser){ const me=have.get(String(currentUser.sicil));
        if(me && Array.isArray(me.bolumler)) currentUser.bolumler=me.bolumler.slice(); }
      const ov=document.getElementById('loginOverlay'), q=document.getElementById('loginSearch');
      if(ov && ov.classList.contains('open') && !currentUser && !loginPick && !(q&&q.value)) renderLogin();
    }).catch(()=>{});
}
/* Demo: şirket kurma yok — örnek şirket, örnek personel, örnek talepler */
function seedDemoEnvanter(){
  const rows=[
    ['KM-1240','Ø12 Karbür Freze 4Z','Kesici Takım','Freze','Dolap A-1',8,3,15],
    ['KM-1640','Ø16 Karbür Freze 4Z','Kesici Takım','Freze','Dolap A-1',2,4,12],
    ['KM-2540','Ø25 Kaba Freze 3Z','Kesici Takım','Freze','Dolap A-2',5,2,10],
    ['KM-6350','Ø63 Yüzey Freze Kafası','Kesici Takım','Freze','Dolap A-3',3,2,6],
    ['KM-8060','Ø80 Tarama Kafası','Kesici Takım','Freze','Dolap A-3',1,1,4],
    ['MT-0820','Ø8 HM Matkap 5xD','Kesici Takım','Matkap','Dolap B-1',12,5,25],
    ['MT-1020','Ø10 HM Matkap 5xD','Kesici Takım','Matkap','Dolap B-1',0,4,20],
    ['MT-1220','Ø12 HM Matkap 5xD','Kesici Takım','Matkap','Dolap B-1',9,4,20],
    ['MT-1620','Ø16 HM Matkap 3xD','Kesici Takım','Matkap','Dolap B-2',6,3,15],
    ['RY-1007','Ø10 H7 Rayba','Kesici Takım','Rayba','Dolap B-3',4,2,8],
    ['RY-1207','Ø12 H7 Rayba','Kesici Takım','Rayba','Dolap B-3',1,2,8],
    ['KL-M080','M8 Makine Kılavuzu','Kesici Takım','Kılavuz','Dolap C-1',15,6,30],
    ['KL-M100','M10 Makine Kılavuzu','Kesici Takım','Kılavuz','Dolap C-1',3,6,30],
    ['KL-M120','M12 Makine Kılavuzu','Kesici Takım','Kılavuz','Dolap C-1',7,4,20],
    ['TU-H63E','HSK-A63 ER32 Pens Tutucu','Tutucu','Pens','Raf D-1',6,3,12],
    ['TU-H63W','HSK-A63 Weldon Ø16','Tutucu','Weldon','Raf D-1',4,2,8],
    ['TU-H63T','HSK-A63 Kılavuz Tutucu','Tutucu','Tap','Raf D-2',2,2,6],
    ['TU-H100','HSK-A100 Kaba Tutucu','Tutucu','Weldon','Raf D-2',3,1,5],
    ['UC-CNMG','CNMG 120408 Karbür Uç','Sarf','Kesici Uç','Çekmece E-1',48,20,100],
    ['UC-DCMT','DCMT 070204 Karbür Uç','Sarf','Kesici Uç','Çekmece E-1',12,20,100],
    ['UC-APMT','APMT 1604 Freze Ucu','Sarf','Kesici Uç','Çekmece E-2',65,25,120],
    ['SF-PENS','ER32 Pens Takımı 3-20mm','Sarf','Pens','Çekmece E-3',5,2,8],
    ['OL-KUM0','Dijital Kumpas 0-200','Ölçü Aleti','Kumpas','Ölçü Dolabı',6,3,10],
    ['OL-MIK0','Mikrometre 25-50','Ölçü Aleti','Mikrometre','Ölçü Dolabı',2,2,6],
    ['OL-KOMP','Komparatör Saati 0-10','Ölçü Aleti','Komparatör','Ölçü Dolabı',4,2,8]
  ];
  store.envanter=rows.map((r,i)=>({
    id:'env-demo-'+i, kod:r[0], ad:r[1], grup:r[2], tip:r[3], lokasyon:r[4],
    adet:r[5], min:r[6], kritik:r[6], max:r[7], barkod:r[0], _upd:now()
  }));
}
function startDemo(){
  try{
    tenantCode='DEMO'; tenantName='Demo';
    store.config=JSON.parse(JSON.stringify(DEFAULT_CONFIG));
    // Demoda gerçek firma/marka adı geçmez — tezgahlar genel kodlu
    store.config.departments=[
      {name:'Küçük Yatay İşlem', machines:['YT-101','YT-102']},
      {name:'Büyük Yatay İşlem', machines:['YT-201','YT-202']},
      {name:'Küçük 5 Eksen',     machines:['5E-301']},
      {name:'Büyük 5 Eksen',     machines:['5E-401']}
    ];
    store._tenant='DEMO';
    store.config.personnel=[
      {sicil:'1001',ad:'Demo',soyad:'Yönetici',rol:'yonetici',bolum:''},
      {sicil:'1002',ad:'Ahmet',soyad:'Üretim',rol:'uretim',bolum:'Küçük Yatay İşlem'},
      {sicil:'1003',ad:'Mehmet',soyad:'Takımhane',rol:'takimhane',bolum:''},
      {sicil:'1004',ad:'Ayşe',soyad:'Mühendis',rol:'nc',bolum:''}
    ];
    store.reqs=[]; store.seq=1;
    seedDemo(); seedDemoEnvanter();
    (function(){ var t=now(), d=function(n){ return new Date(t-n*86400000).toISOString().slice(0,10); };
      store.fikstur=[
        ['APR-101','Kelepçe aparatı','PRC-1001','Raf A-1','Küçük Yatay İşlem','tezgah','YT-101',d(40),60],
        ['APR-102','Mengene çenesi seti','PRC-1002','Raf A-2','Küçük Yatay İşlem','raf','',d(12),90],
        ['APR-201','Döner tabla adaptörü','PRC-2004','Raf B-1','Büyük Yatay İşlem','bakim','',d(95),90],
        ['APR-202','Hidrolik bağlama','PRC-2011','Raf B-3','Büyük Yatay İşlem','raf','',d(130),90],
        ['APR-301','Sıfır nokta paleti','PRC-3007','Raf C-1','Küçük 5 Eksen','tezgah','5E-301',d(20),120],
        ['APR-401','Özel fikstür · gövde','PRC-4002','Raf D-2','Büyük 5 Eksen','raf','',d(5),60]
      ].map(function(r,i){ return {id:'FD'+i,kod:r[0],ad:r[1],parca:r[2],raf:r[3],bolum:r[4],durum:r[5],tezgah:r[6],sonBakim:r[7],bakimGun:r[8],not:'',_upd:t,
        gecmis:[{ts:t-86400000*3,by:'Demo Takımhane',t:'Kayıt açıldı'}].concat(r[5]==='tezgah'?[{ts:t-3600000*5,by:'Demo Takımhane',t:'Tezgaha verildi: '+r[6]}]:r[5]==='bakim'?[{ts:t-3600000*20,by:'Demo Takımhane',t:'Bakıma alındı'}]:[])}; });
    })();
    currentUser=store.config.personnel[0];
    const ov=document.getElementById('loginOverlay'); if(ov) ov.classList.remove('open');
    const gt=document.getElementById('tenantGate'); if(gt) gt.remove();
    renderUserBox(); applyRoleUI(); renderAll();
    showDemoBadge();
    notify('Demo Sürüm','Örnek verilerle açıldı. İncelemek için serbestçe deneyin — hiçbir şey kaydedilmez.','ok');
  }catch(e){ console.error(e); }
}
function showDemoBadge(){
  if(document.getElementById('demoBadge')) return;
  const b=document.createElement('div'); b.id='demoBadge';
  b.style.cssText='position:fixed;left:50%;transform:translateX(-50%);bottom:96px;z-index:9800;background:rgba(255,176,32,.14);border:1px solid rgba(255,176,32,.4);color:#ffb020;font:700 11px system-ui;letter-spacing:.6px;padding:7px 14px;border-radius:20px;pointer-events:none;backdrop-filter:blur(6px)';
  b.textContent='DEMO SÜRÜM · ÖRNEK VERİ';
  document.body.appendChild(b);
}
function changeTenant(){ if(!confirm('Şirket kodunu değiştir? Mevcut oturum kapanır.')) return; closeLogin(); clearTenant(); store=Object.assign({config:JSON.parse(JSON.stringify(DEFAULT_CONFIG)),cfgUpd:0},{reqs:[],seq:1,deleted:{}}); ensureAdmin(); applyBrandLogo(); renderUserBox(); showTenantGate(); }
function showTenantGate(){ let ov=document.getElementById('tenantGate'); if(ov) ov.remove();
  ov=document.createElement('div'); ov.id='tenantGate';
  ov.style.cssText='position:fixed;inset:0;z-index:99980;background:#0b0f15;display:flex;align-items:center;justify-content:center;padding:22px;overflow:auto';
  document.body.appendChild(ov);
  gateView('choice');
}
function gateWrap(inner){ return `<div style="width:100%;max-width:410px;background:linear-gradient(180deg,#161c26,#10141b);border:1px solid #2c3849;border-radius:18px;padding:32px 28px;box-shadow:0 30px 70px rgba(0,0,0,.5);text-align:center;margin:auto">
    <div style="background:#fff;border-radius:16px;padding:14px 20px;display:inline-grid;place-items:center;margin-bottom:20px;box-shadow:0 8px 22px rgba(0,0,0,.45)"><img src="myd-logo.png" alt="MYD" style="height:36px;display:block"></div>${inner}</div>`; }
function gateView(view,data){
  const ov=document.getElementById('tenantGate'); if(!ov) return;
  const iStyle="width:100%;box-sizing:border-box;background:#0b0f15;border:1px solid #3a4a60;border-radius:11px;padding:14px;color:#e8eef6;font-size:15px;outline:none";
  const btnStyle="width:100%;background:#ffb020;color:#10141b;border:0;border-radius:11px;padding:15px;font:700 15px Oswald,sans-serif;text-transform:uppercase;letter-spacing:1px;cursor:pointer";
  const ghost="width:100%;background:transparent;color:#9fb0c4;border:1px solid #3a4a60;border-radius:11px;padding:13px;font:600 13px 'IBM Plex Sans';cursor:pointer;margin-top:10px";

  if(view==='choice'){
    ov.innerHTML=gateWrap(`
      <div style="font:700 24px/1.1 Oswald,sans-serif;text-transform:uppercase;letter-spacing:.5px;color:#fff">Takımhane</div>
      <div style="font-size:13.5px;color:#9fb0c4;margin:10px 0 24px;line-height:1.5">Başlamak için şirketinizi seçin.</div>
      <button id="gNew" style="${btnStyle};display:flex;align-items:center;justify-content:center;gap:8px"><span style="font-size:18px">✨</span> Yeni Şirket Oluştur</button>
      <div style="font-size:11.5px;color:#37d67a;margin-top:8px;font-weight:600">14 gün ücretsiz · kart gerekmez</div>
      <div style="display:flex;align-items:center;gap:10px;margin:20px 0"><span style="flex:1;height:1px;background:#2c3849"></span><span style="font-size:11px;color:#6b7d93">VEYA</span><span style="flex:1;height:1px;background:#2c3849"></span></div>
      <button id="gHave" style="${ghost};margin-top:0">🏢 Şirket kodum var</button>`);
    ov.querySelector('#gNew').onclick=()=>gateView('create');
    ov.querySelector('#gHave').onclick=()=>gateView('code');
  }
  else if(view==='code'){
    ov.innerHTML=gateWrap(`
      <div style="font:700 22px/1.1 Oswald,sans-serif;text-transform:uppercase;letter-spacing:.5px;color:#fff">Şirket Kodu</div>
      <div style="font-size:13px;color:#9fb0c4;margin:10px 0 20px;line-height:1.5">Şirketinizin kodunu girin.</div>
      <input id="tenantInput" placeholder="ÖRN. ACME-7K2P" autocapitalize="characters" autocomplete="off" style="${iStyle};font-family:'IBM Plex Mono',monospace;font-weight:600;text-align:center;letter-spacing:2px;text-transform:uppercase">
      <div id="tenantErr" style="color:#ff5a5a;font-size:12.5px;min-height:17px;margin:9px 0 4px"></div>
      <button id="tenantGo" style="${btnStyle}">Devam</button>
      <button id="gBack" style="${ghost}">← Geri</button>`);
    const go=ov.querySelector('#tenantGo'), inp=ov.querySelector('#tenantInput'), err=ov.querySelector('#tenantErr');
    const submit=async()=>{ const code=inp.value.trim().toUpperCase();
      if(!code){ err.textContent='Lütfen şirket kodunu girin'; return; }
      go.textContent='Kontrol ediliyor...'; go.disabled=true; err.textContent='';
      const d=await checkTenantCode(code); go.textContent='Devam'; go.disabled=false;
      if(d.ok){ setTenant(d.tenant,d.name); safeStorage.set('hms_acc', String(code).trim().toUpperCase()); store=Object.assign({config:JSON.parse(JSON.stringify(DEFAULT_CONFIG)),cfgUpd:0},{reqs:[],seq:1,deleted:{}}); ensureAdmin(); applyBrandLogo(); ov.remove(); renderUserBox(); openLogin(); }
      else if(d.offline){ err.textContent='Sunucuya bağlanılamadı.'; }
      else { err.textContent=d.error||'Geçersiz şirket kodu'; }
    };
    go.onclick=submit; inp.addEventListener('keydown',e=>{ if(e.key==='Enter') submit(); });
    ov.querySelector('#gBack').onclick=()=>gateView('choice'); setTimeout(()=>inp.focus(),60);
  }
  else if(view==='create'){
    ov.innerHTML=gateWrap(`
      <div style="font:700 22px/1.1 Oswald,sans-serif;text-transform:uppercase;letter-spacing:.5px;color:#fff">Yeni Şirket</div>
      <div style="font-size:13px;color:#9fb0c4;margin:10px 0 20px;line-height:1.5">Firma adınızı girin — size özel bir şirket kodu oluşturulur. <b style="color:#37d67a">14 gün ücretsiz.</b></div>
      <input id="coName" placeholder="Firma adı (örn. ACME Makina)" autocomplete="off" style="${iStyle};text-align:center">
      <div id="createErr" style="color:#ff5a5a;font-size:12.5px;min-height:17px;margin:9px 0 4px"></div>
      <button id="createGo" style="${btnStyle}">Şirketimi Oluştur</button>
      <button id="gBack2" style="${ghost}">← Geri</button>`);
    const go=ov.querySelector('#createGo'), inp=ov.querySelector('#coName'), err=ov.querySelector('#createErr');
    const submit=async()=>{ const name=inp.value.trim();
      if(name.length<2){ err.textContent='Lütfen firma adını girin'; return; }
      go.textContent='Oluşturuluyor...'; go.disabled=true; err.textContent='';
      const d=await createTenant(name); go.textContent='Şirketimi Oluştur'; go.disabled=false;
      if(d.ok){ setTenant(d.code,d.name); safeStorage.set('hms_acc', String(d.code).toUpperCase()); gateView('success',d); }
      else if(d.offline){ err.textContent='Sunucuya bağlanılamadı.'; }
      else { err.textContent=d.error||'Oluşturulamadı'; }
    };
    go.onclick=submit; inp.addEventListener('keydown',e=>{ if(e.key==='Enter') submit(); });
    ov.querySelector('#gBack2').onclick=()=>gateView('choice'); setTimeout(()=>inp.focus(),60);
  }
  else if(view==='success'){
    ov.innerHTML=gateWrap(`
      <div style="font-size:40px;margin-bottom:6px">🎉</div>
      <div style="font:700 22px/1.1 Oswald,sans-serif;text-transform:uppercase;letter-spacing:.5px;color:#fff">Şirketiniz Hazır</div>
      <div style="font-size:13px;color:#9fb0c4;margin:10px 0 16px;line-height:1.5">${esc(data.name)} için şirket kodunuz:</div>
      <div style="font-family:'IBM Plex Mono',monospace;font-size:26px;font-weight:600;color:#ffb020;letter-spacing:3px;background:#0b0f15;border:1px dashed #ffb020;border-radius:11px;padding:18px">${esc(data.code)}</div>
      <div style="font-size:12px;color:#ff8a4c;margin:14px 0 4px;line-height:1.5">⚠️ Bu kodu kaydedin! Ekibinizin diğer üyeleri uygulamaya bu kodla girecek.</div>
      <div style="font-size:12.5px;color:#9fb0c4;margin:14px 0 18px;line-height:1.55;background:#0b0f15;border:1px solid #2c3849;border-radius:10px;padding:13px;text-align:left">
        <b style="color:#e8eef6">Sıradaki adım:</b><br>Yönetici olarak giriş yapın → sicil <b style="color:#ffb020">admin</b>, PIN <b style="color:#ffb020">1234</b><br>Sonra <b>⚙ Ayarlar</b>'dan personel ve tezgahlarınızı ekleyin.</div>
      <button id="successGo" style="${btnStyle}">Giriş Yap →</button>`);
    ov.querySelector('#successGo').onclick=()=>{ ov.remove(); renderUserBox(); openLogin(); };
  }
}
function closeLogin(){ document.getElementById('loginOverlay').classList.remove('open');
  // PIN alanı DOM'da değerle kalırsa tarayıcı sonradan "şifre kaydedilsin mi" sorar
  const p=document.getElementById('loginPin'); if(p){ p.value=''; p.remove(); } }
/* Kullanıcı seçim ekranını kapat — oturum açık değilse kapatmak anlamsız */
function dismissLogin(){
  if(loginPick){ loginPick=null; renderLogin(); return; }   // PIN adımından listeye dön
  // Oturum yoksa çarpı bir önceki adıma, şirket seçimine döner
  if(!currentUser){ changeTenant(); return; }
  closeLogin();
}
window.dismissLogin=dismissLogin;
function personBtn(p){ const r=normRole(p.rol); return `<button class="login-person" onclick="pickUser('${(''+p.sicil).replace(/'/g,"\\'")}')"><div class="lava av-${r}">${initials(p)}</div><div><div class="ln">${esc(userName(p))}</div><div class="lsub">Sicil: ${esc(p.sicil)}</div></div><span class="role-badge rb-${r}">${ROLE_LABEL[r]}</span></button>`; }
function renderLogin(){ const m=document.getElementById('loginModal'); const ppl=uniqPersonnel();
  if(loginPick){ const p=loginPick; m.innerHTML=`<div class="modal-h"><div><div class="mid">GİRİŞ</div><div class="mt">PIN Gerekli</div></div><button class="modal-x" onclick="dismissLogin()" title="Kapat">×</button></div>
    <div class="modal-body"><div class="login-lock"><div class="lname">${esc(userName(p))}</div>
      <input id="loginPin" type="password" inputmode="text" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" name="pin-${Date.now()}" placeholder="••••" value="">${rememberHTML()}
      <div><button class="btn" onclick="submitPin()">Giriş Yap</button></div>
      <div style="margin-top:8px"><button class="mini" style="margin:0 auto" onclick="loginPick=null;renderLogin()">← Geri</button></div></div></div>`;
    setTimeout(()=>{ const i=document.getElementById('loginPin'); if(i){ i.value=''; i.focus(); i.onkeydown=e=>{ if(e.key==='Enter') submitPin(); }; } },60); return; }
  m.innerHTML=`<div class="modal-h"><div class="logo" style="height:36px"><img src="${logoSrc()}" alt="MYD" style="height:24px"></div>
    <div><div class="mid">MYD · TAKIMHANE</div><div class="mt">Giriş Yap</div></div><button class="modal-x" onclick="dismissLogin()" title="${currentUser?'Kapat':'Şirket seçimine dön'}">×</button></div>
    <div class="modal-body">
      <input id="loginSearch" placeholder="🔍 İsim veya sicil ara..." oninput="renderLoginList(this.value)">
      <div class="login-list" id="loginList">${ppl.length?ppl.map(personBtn).join(''):'<div class="kpi-empty">Personel listesi boş.<br>Yönetici (varsayılan sicil <b>admin</b>, PIN <b>1234</b>) ile girip <b>⚙ Ayarlar → Excel</b>\'den yükleyin.</div>'}</div>
      ${SERVER_MODE?rememberHTML():''}
      ${SERVER_MODE? `<div class="help" style="margin-top:14px">🏢 Şirket: <b>${esc(tenantName||tenantCode||'—')}</b> · <a href="#" onclick="changeTenant();return false" style="color:var(--amber);text-decoration:none">değiştir</a><br>✓ Sunucuya bağlı — tüm cihazlar aynı veriyi paylaşır.</div>` : (fileSync.handle? '<div class="help" style="margin-top:14px">✓ Ağ eşitleme açık — ortak dosyaya bağlısınız.</div>' : '<div class="help" style="margin-top:14px">Birden çok bilgisayarda ortak veri için <b>Ağ Eşitleme</b>yi bağlayın (ilk bilgisayar dosyayı oluşturur, diğerleri aynı dosyaya bağlanır).</div><button class="btn ghost" style="margin-top:10px" onclick="openSync()">🔗 Ağ Eşitlemeyi Bağla / Oluştur</button>')}
      <div style="text-align:center;margin-top:12px;font-size:11.5px"><a href="#" onclick="openLegal('kvkk');return false" style="color:var(--ink-mut)">KVKK Aydınlatma Metni</a> · <a href="#" onclick="openLegal('kunye');return false" style="color:var(--ink-mut)">Künye</a> · <a href="#" onclick="openLegal('kosul');return false" style="color:var(--ink-mut)">Kullanım Koşulları</a></div>
    </div>`; }

/* ── v250: Yasal bilgiler — KVKK aydınlatma metni, künye (5651 m.3), kullanım ve içerik bildirimi ──
   Adres girilirse künyede gösterilir; boşsa satır gizlenir. */
const LEGAL={ad:'Erhan Meydan', unvan:'Makine Mühendisi — MYD Takımhane geliştiricisi', eposta:'myd.toolcrib@gmail.com', web:'https://erhanmeydan.com.tr', adres:'', guncelleme:'18.12.2026'};
function openLegal(tab){
  tab=tab||'kvkk'; const o=document.getElementById('legalOv'); if(o) o.remove();
  const firma=esc(tenantName||'Uygulamayı kullanan şirket'), mail='<a href="mailto:'+LEGAL.eposta+'" style="color:var(--amber)">'+LEGAL.eposta+'</a>';
  const T={
    kvkk:'<h4 style="margin-top:0">Kişisel Verilerin İşlenmesine İlişkin Aydınlatma Metni</h4>'
      +'<p>6698 sayılı Kişisel Verilerin Korunması Kanunu’nun (KVKK) 10. maddesi uyarınca, MYD Takımhane uygulamasında işlenen kişisel verileriniz hakkında sizi bilgilendiririz.</p>'
      +'<p><b>Veri sorumlusu:</b> Uygulamayı kullanan işvereniniz (<b>'+firma+'</b>). <b>Hizmet sağlayıcı (veri işleyen):</b> '+esc(LEGAL.ad)+' — '+mail+'. Hizmet sağlayıcı verileri yalnızca veri sorumlusunun talimatıyla ve hizmetin sunulması için işler.</p>'
      +'<p><b>İşlenen veriler:</b> Kimlik (ad soyad, sicil no), mesleki bilgiler (bölüm, rol, oluşturduğunuz/teslim ettiğiniz talepler ve iş kayıtları), iletişim (rapor gönderilen e-posta adresleri), işlem güvenliği (giriş ve işlem kayıtları, oturum bilgileri, şifrelerin geri döndürülemez özetleri).</p>'
      +'<p><b>Amaçlar:</b> Kesici takım talep, hazırlık ve teslim süreçlerinin yürütülmesi; üretim performansı ve OEE raporlaması; yetkilendirme ve bilgi güvenliğinin sağlanması; yasal yükümlülüklerin yerine getirilmesi.</p>'
      +'<p><b>Hukuki sebepler:</b> KVKK m.5/2-c (iş sözleşmesinin ifası için gerekli olması), m.5/2-ç (hukuki yükümlülük) ve m.5/2-f (veri sorumlusunun meşru menfaati).</p>'
      +'<p><b>Toplama yöntemi:</b> Uygulama arayüzü, yöneticinin yüklediği personel listesi ve otomatik sistem kayıtları (elektronik ortam).</p>'
      +'<p><b>Aktarım:</b> Veriler, hizmetin çalışması için kullanılan bulut sunucu ve e-posta altyapısı sağlayıcılarında saklanır/iletilir; bu sağlayıcıların sunucuları yurt dışında bulunabilir. Aktarım KVKK m.8 ve m.9’a uygun olarak yapılır. Veriler başka amaçla üçüncü kişilerle paylaşılmaz, satılmaz; uygulamada reklam veya izleme aracı yoktur.</p>'
      +'<p><b>Saklama:</b> Veriler, veri sorumlusunun uygulamayı kullandığı süre ve yasal saklama süreleri boyunca tutulur; süre sonunda silinir veya anonim hâle getirilir.</p>'
      +'<p><b>Haklarınız (KVKK m.11):</b> Verilerinizin işlenip işlenmediğini öğrenme, bilgi talep etme, amacını ve amaca uygun kullanılıp kullanılmadığını öğrenme, aktarıldığı kişileri bilme, eksik/yanlış ise düzeltilmesini, silinmesini veya yok edilmesini isteme ve bunların aktarılan kişilere bildirilmesini isteme, otomatik analiz sonucu aleyhinize bir sonuca itiraz etme, zarara uğramanız hâlinde giderilmesini talep etme.</p>'
      +'<p><b>Başvuru:</b> Taleplerinizi öncelikle işvereniniz <b>'+firma+'</b>’ye; uygulamayla ilgili teknik konularda '+mail+' adresine iletebilirsiniz. Başvurular en geç 30 gün içinde ücretsiz sonuçlandırılır.</p>',
    kunye:'<h4 style="margin-top:0">Künye / Tanıtıcı Bilgiler</h4>'
      +'<table style="width:100%;border-collapse:collapse;font-size:13px">'
      +[['Uygulama','MYD Takımhane — Takım Talep, Takip ve OEE Raporlama'],['Hizmet sağlayıcı',esc(LEGAL.ad)+' · '+esc(LEGAL.unvan)],['E-posta',mail],['Web','<a href="'+LEGAL.web+'" target="_blank" rel="noopener" style="color:var(--amber)">'+LEGAL.web.replace('https://','')+'</a>']]
        .concat(LEGAL.adres?[['Adres',esc(LEGAL.adres)]]:[]).concat([['Kullanan şirket',firma],['Barındırma','Bulut sunucu (HTTPS/TLS şifreli bağlantı)'],['Güncelleme',LEGAL.guncelleme]])
        .map(r=>'<tr><td style="padding:7px 8px;border-bottom:1px solid var(--line);color:var(--ink-mut);width:34%">'+r[0]+'</td><td style="padding:7px 8px;border-bottom:1px solid var(--line)">'+r[1]+'</td></tr>').join('')+'</table>',
    kosul:'<h4 style="margin-top:0">Kullanım Koşulları ve İçerik Bildirimi</h4>'
      +'<p>MYD Takımhane, şirket içi kullanım için sunulan kapalı bir iş uygulamasıdır; yalnızca yetkili personel kendi kullanıcı bilgileriyle erişir. Kullanıcı bilgilerinizi (PIN/şifre) kimseyle paylaşmayın.</p>'
      +'<p>Uygulamaya girilen talep, not, mesaj ve duyurulardan girişi yapan kullanıcı ve şirketi sorumludur. Hukuka aykırı, kişilik haklarını ihlal eden veya uygunsuz bir içerik görürseniz şirket yöneticinize ya da '+mail+' adresine bildirin; bildirim incelenir ve gerekirse içerik kaldırılır.</p>'
      +'<p>Uygulamada ücretli işlem, ödeme ekranı veya otomatik yenilenen abonelik bulunmaz. Rapor e-postaları yalnızca şirket yöneticisinin tanımladığı iş raporlarıdır, reklam/pazarlama içermez; almak istemiyorsanız yöneticinizden aboneliğinizin kaldırılmasını isteyebilirsiniz.</p>'
  };
  const tabs=[['kvkk','KVKK Aydınlatma'],['kunye','Künye'],['kosul','Kullanım & Bildirim']];
  const ov=document.createElement('div'); ov.className='o4-ov'; ov.id='legalOv'; ov.style.zIndex='100001'; ov.onclick=e=>{ if(e.target===ov) ov.remove(); };
  ov.innerHTML='<div class="o4-md" style="max-width:640px;max-height:calc(100vh - 24px);overflow-y:auto;box-sizing:border-box"><div class="o4-ch"><h3>⚖ Yasal Bilgiler</h3><button class="o4-x" aria-label="Kapat" onclick="this.closest(\'.o4-ov\').remove()">×</button></div>'
    +'<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px">'+tabs.map(t=>'<button type="button" onclick="openLegal(\''+t[0]+'\')" style="flex:1;min-width:110px;height:36px;border-radius:9px;cursor:pointer;font:inherit;font-size:12.5px;font-weight:600;border:1px solid '+(t[0]===tab?'var(--amber)':'var(--line2)')+';background:'+(t[0]===tab?'rgba(255,176,32,.14)':'var(--bg2)')+';color:'+(t[0]===tab?'var(--amber)':'var(--ink)')+'">'+t[1]+'</button>').join('')+'</div>'
    +'<div style="font-size:13px;line-height:1.6;color:var(--ink)">'+T[tab]+'</div>'
    +'<div style="font-size:11px;color:var(--ink-mut);margin-top:12px">Son güncelleme: '+LEGAL.guncelleme+'</div></div>';
  document.body.appendChild(ov);
}
window.openLegal=openLegal;
function uniqPersonnel(){ const seen={}, out=[];
  (store.config.personnel||[]).forEach(p=>{ const k=''+p.sicil; if(seen[k]) return; seen[k]=1; out.push(p); });
  return out; }
function renderLoginList(q){ q=(q||'').toLocaleLowerCase('tr'); const ppl=uniqPersonnel().filter(p=>!q||userName(p).toLocaleLowerCase('tr').includes(q)||(''+p.sicil).includes(q));
  document.getElementById('loginList').innerHTML=ppl.length?ppl.map(personBtn).join(''):'<div class="kpi-empty">Eşleşme yok.</div>'; }
function pickUser(sicil){ const p=getPerson(sicil); if(!p) return;
  // Sunucu modunda tek doğru kaynak sunucudur: şifre yalnız kendi belirlediyse sorulur,
  // belirlememişse doğrudan "şifreni belirle" ekranı açılır
  // Hangi ekranın açılacağına sunucu karar verir: şifre ekranı ya da "şifreni belirle"
  if(SERVER_MODE){ doLogin(sicil,''); return; }
  if(p.pinVar===false){ doLogin(sicil,''); return; }
  if(p.pin || p.pinVar){ loginPick=p; renderLogin(); return; }
  doLogin(sicil,''); }
function submitPin(){ if(!loginPick) return; if(doLogin(loginPick.sicil, document.getElementById('loginPin').value)) loginPick=null; }



/* ═══ TARİH ALANLARI — her yerde gg.aa.yyyy ═══
   type=date alanlarının görünen biçimi tarayıcı diline bağlıdır.
   Bu yüzden alanı gizleyip önüne gg.aa.yyyy maskeli bir kutu koyuyoruz:
   elle yazılabilir, takvim düğmesi hâlâ çalışır, mevcut olaylar aynen tetiklenir. */
function isoToTr(v){
  if(!v) return '';
  const m=/^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  return m ? (m[3]+'.'+m[2]+'.'+m[1]) : '';
}
function trToIso(v){
  const s=(''+(v||'')).replace(/[^\d]/g,'');
  if(s.length!==8) return '';
  const d=+s.slice(0,2), mo=+s.slice(2,4), y=+s.slice(4,8);
  if(!(d>=1&&d<=31&&mo>=1&&mo<=12&&y>=1900&&y<=2200)) return '';
  const dt=new Date(y,mo-1,d);
  if(dt.getDate()!==d||dt.getMonth()!==mo-1) return '';
  return y+'-'+String(mo).padStart(2,'0')+'-'+String(d).padStart(2,'0');
}
function maskTr(raw){
  const s=(''+raw).replace(/[^\d]/g,'').slice(0,8);
  if(s.length<=2) return s;
  if(s.length<=4) return s.slice(0,2)+'.'+s.slice(2);
  return s.slice(0,2)+'.'+s.slice(2,4)+'.'+s.slice(4);
}
/* ── v246: Türkçe takvim (gün.ay.yıl, Pazartesi başlar). Tarayıcının kendi takvimi bilgisayar diline göre ay/gün gösterebildiği için
   uygulamadaki bütün tarih seçimleri bu pencereyi kullanır. trCalOpen(anchor, isoDeğer, seçilince(iso), {min,max}) ── */
const TR_AY=['Ocak','Şubat','Mart','Nisan','Mayıs','Haziran','Temmuz','Ağustos','Eylül','Ekim','Kasım','Aralık'];
function _isoOf(d){ return d.getFullYear()+'-'+('0'+(d.getMonth()+1)).slice(-2)+'-'+('0'+d.getDate()).slice(-2); }
function trCalClose(){ const o=document.getElementById('trCal'); if(o){ o.remove(); if(o._onClose) try{ o._onClose(); }catch(e){} } document.removeEventListener('mousedown',_trCalOut,true); document.removeEventListener('keydown',_trCalKey,true); }
function _trCalOut(e){ const o=document.getElementById('trCal'); if(o&&!o.contains(e.target)&&!(o._anchor&&o._anchor.contains(e.target))) trCalClose(); }
function _trCalKey(e){ if(e.key==='Escape') trCalClose(); }
function trCalOpen(anchor,iso,onPick,opt){
  opt=opt||{}; trCalClose();
  const today=_isoOf(new Date()); let sel=/^\d{4}-\d\d-\d\d$/.test(iso||'')?iso:'';
  let cur=new Date((sel||today)+'T12:00:00'); cur.setDate(1);
  const o=document.createElement('div'); o.id='trCal'; o._anchor=anchor; o._onClose=opt.onClose||null; o.setAttribute('role','dialog'); o.setAttribute('aria-label','Tarih seç');
  o.style.cssText='position:fixed;z-index:100000;width:276px;background:var(--panel,#141b24);border:1px solid var(--line2,#2b3747);border-radius:14px;box-shadow:0 18px 50px rgba(0,0,0,.45);padding:12px;color:var(--ink,#e8edf3);font-family:inherit;user-select:none';
  const b=(t,st,fn,lab)=>{ const x=document.createElement('button'); x.type='button'; x.textContent=t; x.style.cssText='border:0;cursor:pointer;font:inherit;'+st; if(lab) x.setAttribute('aria-label',lab); x.onclick=e=>{ e.preventDefault(); e.stopPropagation(); fn(); }; return x; };
  const draw=()=>{
    o.innerHTML=''; const y=cur.getFullYear(), m=cur.getMonth();
    const hd=document.createElement('div'); hd.style.cssText='display:flex;align-items:center;justify-content:space-between;margin-bottom:8px';
    const nb='width:34px;height:34px;border-radius:9px;background:var(--bg2,#0f151d);color:var(--ink,#e8edf3);font-size:16px';
    hd.appendChild(b('‹',nb,()=>{ cur.setMonth(m-1); draw(); },'Önceki ay'));
    const tt=document.createElement('div'); tt.style.cssText='display:flex;gap:6px;align-items:center;font-weight:700;font-size:14px';
    const ms=document.createElement('select'); ms.style.cssText='width:auto;height:30px;padding:0 6px;font:inherit;font-weight:700;background:var(--bg2,#0f151d);color:inherit;border:1px solid var(--line,#243040);border-radius:8px';
    TR_AY.forEach((a,i)=>{ const op=document.createElement('option'); op.value=i; op.textContent=a; if(i===m) op.selected=true; ms.appendChild(op); });
    ms.onchange=()=>{ cur.setMonth(+ms.value); draw(); };
    const ys=document.createElement('select'); ys.style.cssText=ms.style.cssText;
    for(let k=new Date().getFullYear()+2;k>=2018;k--){ const op=document.createElement('option'); op.value=k; op.textContent=k; if(k===y) op.selected=true; ys.appendChild(op); }
    ys.onchange=()=>{ cur.setFullYear(+ys.value); draw(); };
    tt.appendChild(ms); tt.appendChild(ys); hd.appendChild(tt);
    hd.appendChild(b('›',nb,()=>{ cur.setMonth(m+1); draw(); },'Sonraki ay')); o.appendChild(hd);
    const g=document.createElement('div'); g.style.cssText='display:grid;grid-template-columns:repeat(7,1fr);gap:3px;text-align:center';
    ['Pzt','Sal','Çar','Per','Cum','Cmt','Paz'].forEach(w=>{ const d=document.createElement('div'); d.textContent=w; d.style.cssText='font-size:10.5px;font-weight:700;color:var(--ink-mut,#8b97a7);padding:4px 0'; g.appendChild(d); });
    const first=(new Date(y,m,1).getDay()+6)%7, n=new Date(y,m+1,0).getDate();
    for(let i=0;i<first;i++) g.appendChild(document.createElement('div'));
    for(let d=1;d<=n;d++){ const v=y+'-'+('0'+(m+1)).slice(-2)+'-'+('0'+d).slice(-2), off=(opt.min&&v<opt.min)||(opt.max&&v>opt.max);
      const isSel=v===sel, isT=v===today, we=((first+d-1)%7)>=5;
      const c=b(String(d),'height:34px;border-radius:9px;font-size:13px;'+(isSel?'background:var(--amber,#ffb020);color:#111;font-weight:800;':isT?'background:transparent;color:var(--amber,#ffb020);font-weight:800;box-shadow:inset 0 0 0 1.5px var(--amber,#ffb020);':'background:transparent;color:'+(we?'var(--ink-mut,#8b97a7)':'inherit')+';')+(off?'opacity:.3;cursor:default;':''),
        ()=>{ if(off) return; trCalClose(); onPick(v); }, d+' '+TR_AY[m]+' '+y);
      if(off) c.disabled=true; g.appendChild(c); }
    o.appendChild(g);
    const ft=document.createElement('div'); ft.style.cssText='display:flex;justify-content:space-between;margin-top:10px;gap:8px';
    const fb='flex:1;height:34px;border-radius:9px;background:var(--bg2,#0f151d);color:var(--ink,#e8edf3);font-size:12.5px;font-weight:600;border:1px solid var(--line,#243040)';
    if(opt.clear!==false) ft.appendChild(b('Temizle',fb,()=>{ trCalClose(); onPick(''); }));
    if(!(opt.max&&today>opt.max)&&!(opt.min&&today<opt.min)) ft.appendChild(b('Bugün · '+today.split('-').reverse().join('.'),fb+';color:var(--amber,#ffb020)',()=>{ trCalClose(); onPick(today); }));
    o.appendChild(ft);
  };
  draw(); document.body.appendChild(o);
  const r=anchor&&anchor.getBoundingClientRect?anchor.getBoundingClientRect():{left:innerWidth/2-138,bottom:innerHeight/3,top:innerHeight/3};
  const W=276, H=o.offsetHeight||330; let left=Math.min(Math.max(8,r.left),innerWidth-W-8), top=r.bottom+6;
  if(top+H>innerHeight-8) top=Math.max(8,r.top-H-6);
  if(innerWidth<480){ left=(innerWidth-W)/2; }
  o.style.left=left+'px'; o.style.top=top+'px';
  setTimeout(()=>{ document.addEventListener('mousedown',_trCalOut,true); document.addEventListener('keydown',_trCalKey,true); },0);
}
window.trCalOpen=trCalOpen; window.trCalClose=trCalClose;
function trDateField(el){
  if(!el || el.__trDate) return;
  el.__trDate=true;
  let typing=false;

  const wrap=document.createElement('div');
  wrap.style.cssText='display:flex;align-items:stretch;gap:0;position:relative;'+
    (el.style.flex?('flex:'+el.style.flex+';'):'')+
    (el.style.width&&el.style.width!=='auto'?('width:'+el.style.width+';'):'flex:1;');
  el.parentNode.insertBefore(wrap,el);
  wrap.appendChild(el);

  const tx=document.createElement('input');
  tx.type='text'; tx.inputMode='numeric'; tx.autocomplete='off';
  tx.placeholder='gg.aa.yyyy'; tx.maxLength=10;
  tx.className=el.className;
  tx.style.cssText='flex:1;min-width:0;padding-right:34px;'+(el.getAttribute('data-tx-style')||'');
  tx.setAttribute('aria-label','Tarih (gün.ay.yıl)');
  wrap.insertBefore(tx,el);

  // Gerçek date alanı görünmez ama takvim için erişilebilir kalır
  el.style.position='absolute'; el.style.right='0'; el.style.top='0';
  el.style.width='30px'; el.style.height='100%'; el.style.opacity='0';
  el.style.border='0'; el.style.padding='0'; el.style.margin='0';
  el.style.pointerEvents='none'; el.style.flex='none';
  el.tabIndex=-1;

  const btn=document.createElement('button');
  btn.type='button'; btn.tabIndex=-1; btn.textContent='📅';
  btn.title='Takvimden seç';
  btn.style.cssText='position:absolute;right:1px;top:1px;bottom:1px;width:32px;border:0;'+
    'background:transparent;cursor:pointer;font-size:14px;line-height:1;opacity:.75;padding:0;z-index:2';
  btn.onmouseenter=()=>btn.style.opacity='1';
  btn.onmouseleave=()=>btn.style.opacity='.75';
  btn.onclick=e=>{ if(e){ e.preventDefault(); e.stopPropagation(); }
    if(document.getElementById('trCal')&&document.getElementById('trCal')._anchor===wrap){ trCalClose(); return; }
    trCalOpen(wrap,el.value,iso=>{ if(desc&&desc.set) desc.set.call(el,iso); else el.value=iso; tx.value=isoToTr(iso); el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true})); },{min:el.min||'',max:el.max||''}); };
  wrap.appendChild(btn);

  // Gerçek alanın value'su ne zaman değişse metni tazele (fillZamanInputs, snSetRange vb.)
  const proto=Object.getPrototypeOf(el);
  const desc=Object.getOwnPropertyDescriptor(proto,'value');
  if(desc && desc.get && desc.set){
    Object.defineProperty(el,'value',{
      configurable:true,
      get(){ return desc.get.call(el); },
      set(v){ desc.set.call(el,v); if(!typing) tx.value=isoToTr(desc.get.call(el)); }
    });
  }
  tx.value=isoToTr(el.value);

  // Takvimden seçilince metne yaz — kullanıcı yazarken metni ezmesin
  el.addEventListener('change',()=>{ if(!typing) tx.value=isoToTr(el.value); });
  el.addEventListener('input',()=>{ if(!typing) tx.value=isoToTr(el.value); });

  // Elle yazınca gerçek alana aktar ve mevcut olayları tetikle
  tx.addEventListener('input',()=>{
    typing=true;
    const before=tx.value, pos=tx.selectionStart;
    tx.value=maskTr(before);
    if(pos!=null && before.length<tx.value.length) tx.setSelectionRange(tx.value.length,tx.value.length);
    const iso=trToIso(tx.value);
    if(iso!==el.value){
      if(desc&&desc.set) desc.set.call(el,iso); else el.value=iso;
      el.dispatchEvent(new Event('input',{bubbles:true}));
      el.dispatchEvent(new Event('change',{bubbles:true}));
    }
    tx.style.borderColor = (tx.value.replace(/[^\d]/g,'').length===8 && !iso) ? 'var(--red,#ff5a5a)' : '';
    typing=false;
  });
  tx.addEventListener('blur',()=>{ tx.value=isoToTr(el.value); tx.style.borderColor=''; });
  tx.addEventListener('keydown',e=>{ if(e.key==='Enter'){ tx.blur(); } });
}
function applyTrDates(root){
  try{
    (root||document).querySelectorAll('input[type="date"]:not([data-no-tr])').forEach(trDateField);
  }catch(e){}
}
window.applyTrDates=applyTrDates;
/* Sonradan eklenen alanları da yakala (modal, rapor, sihirbaz) */
function watchTrDates(){
  applyTrDates(document);
  try{
    new MutationObserver(muts=>{
      let hit=false;
      muts.forEach(m=>m.addedNodes&&m.addedNodes.forEach(n=>{
        if(n.nodeType!==1) return;
        if(n.matches&&n.matches('input[type="date"]')){ trDateField(n); hit=true; }
        else if(n.querySelectorAll){ const q=n.querySelectorAll('input[type="date"]:not([data-no-tr])'); if(q.length){ q.forEach(trDateField); hit=true; } }
      }));
    }).observe(document.body,{childList:true,subtree:true});
  }catch(e){}
}
window.watchTrDates=watchTrDates;

/* ============ FORM tool rows ============ */
/* Tarih + saat → gizli f_zaman alanı */
function syncZaman(){
  const d=document.getElementById('f_tarih'), s=document.getElementById('f_saat'), z=document.getElementById('f_zaman');
  if(!z) return;
  z.value = (d&&d.value) ? (d.value+'T'+((s&&s.value)||'08:00')) : '';
  const w=document.getElementById('f_zaman_warn');
  if(w){
    if(!z.value){ w.style.display='none'; }
    else{
      const t=new Date(z.value).getTime(), h=(t-Date.now())/3600000;
      if(h<0){ w.textContent='⚠ Geçmiş bir zaman seçtiniz.'; w.style.color='var(--red)'; w.style.display='block'; }
      else if(h<24){ w.textContent='⚠ 24 saatten kısa süre — takımhane yetişemeyebilir.'; w.style.color='var(--amber)'; w.style.display='block'; }
      else w.style.display='none';
    }
  }
}
window.syncZaman=syncZaman;
/* f_zaman → tarih+saat kutularına geri yaz (düzenleme için) */
function fillZamanInputs(v){
  const d=document.getElementById('f_tarih'), s=document.getElementById('f_saat'), z=document.getElementById('f_zaman');
  if(z) z.value=v||'';
  if(v && v.includes('T')){ if(d) d.value=v.split('T')[0]; if(s) s.value=v.split('T')[1].slice(0,5); }
  else { if(d) d.value=''; if(s) s.value=''; }
  syncZaman();
}
window.fillZamanInputs=fillZamanInputs;
function addToolRow(d){ const wrap=document.getElementById('toolRows'); const row=document.createElement('div'); row.className='tool-row';
  row.style.cssText='display:block;border:1px solid var(--line2);border-radius:10px;padding:10px 11px;margin-bottom:9px;background:var(--bg2)';
  const bil=d&&d.bilesen&&d.bilesen.length>1?tagBilesen(d.bilesen):null; if(bil) row.dataset.bil=JSON.stringify(bil);
  const L='font:600 10px var(--body);letter-spacing:.5px;text-transform:uppercase;color:var(--ink-mut);display:block;margin-bottom:3px';
  const I='width:100%;box-sizing:border-box;min-width:0';
  row.innerHTML=`<div style="display:flex;gap:8px;align-items:flex-end">
      <div style="flex:1;min-width:0"><label style="${L}">Takım</label><input placeholder="Takım kodu / tanımı" value="${d?esc(d.ad||''):''}" style="${I};font-weight:600"></div>
      <button type="button" class="tool-x" title="Sil" style="flex:0 0 auto">×</button></div>
    <div style="display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr) minmax(0,1fr);gap:8px;margin-top:8px">
      <div style="min-width:0"><label style="${L}">Tutucu</label><input list="holderDL" placeholder="Tutucu" value="${d?esc(d.tutucu||''):''}" style="${I}"></div>
      <div style="min-width:0"><label style="${L}">Tutucu boyu</label><input inputmode="numeric" placeholder="mm" value="${d&&d.tutucuBoy?esc(d.tutucuBoy):''}" style="${I}"></div>
      <div style="min-width:0"><label style="${L}">Çıkan boy</label><input inputmode="numeric" placeholder="mm" value="${d&&d.boy?esc(d.boy):''}" style="${I}"></div>
    </div>
    ${bil?bilChipsHTML(bil):''}`;
  row.querySelectorAll('input').forEach(inp=>{ const st=()=>{ inp.title=inp.value||inp.placeholder; }; st(); inp.addEventListener('input',st); });
  row.querySelector('.tool-x').onclick=()=>{ row.remove(); try{updateToolSummary();}catch(e){} }; wrap.appendChild(row); }
document.getElementById('addTool').onclick=()=>addToolRow();

/* ── Kesici Takım bölümü: opsiyonel/katlanır + sekme + Excel ── */
function toggleToolSec(force){
  const body=document.getElementById('toolSecBody'); if(!body) return;
  const open = (force===true) ? true : (force===false ? false : body.style.display==='none');
  body.style.display=open?'block':'none';
  const ch=document.getElementById('toolSecChevron'); if(ch) ch.textContent=open?'▾ Kapat':'+ Ekle';
  if(open && !document.querySelectorAll('#toolRows .tool-row').length) addToolRow();
}
function openToolSec(){ toggleToolSec(true); }
function collapseToolSec(){ toggleToolSec(false); setToolMode('manuel'); updateToolSummary(); }
function setToolMode(mode){
  const man=document.getElementById('toolModeManuel'), exc=document.getElementById('toolModeExcel');
  const tm=document.getElementById('toolTabManuel'), te=document.getElementById('toolTabExcel');
  if(!man||!exc) return;
  const excel=mode==='excel';
  man.style.display=excel?'none':'block'; exc.style.display=excel?'block':'none';
  if(tm) tm.classList.toggle('active',!excel); if(te) te.classList.toggle('active',excel);
}
function updateToolSummary(){
  const sm=document.getElementById('toolSecSummary'); if(!sm) return;
  const n=document.querySelectorAll('#toolRows .tool-row').length;
  const oc=(document.getElementById('f_olcum').value||'').trim();
  const fx=(document.getElementById('f_fixtur').value||'').trim();
  const parts=[]; if(n) parts.push(n+' takım'); if(oc) parts.push('ölçüm'); if(fx) parts.push('fikstür');
  sm.textContent = parts.length? ('✓ '+parts.join(' · ')) : 'Bu talepte takım listesi varsa ekleyin';
}
function importProdXls(file){ if(!file) return;
  const reader=new FileReader();
  reader.onload=ev=>{ try{
    const wb=XLSX.read(ev.target.result,{type:'array'}); prodLoadedWB=wb;
    const host=document.getElementById('prodSheetSel');
    if(wb.SheetNames.length===1){ if(host){ host.style.display='none'; host.innerHTML=''; } loadProdSheet(wb.SheetNames[0]); }
    else if(host){
      host.innerHTML='<div style="font-size:11.5px;color:var(--ink-dim);margin:11px 0 7px;font-weight:600">Operasyon sayfası seçin:</div>';
      const btns=document.createElement('div'); btns.style.cssText='display:flex;flex-wrap:wrap;gap:7px';
      wb.SheetNames.forEach(name=>{ const b=document.createElement('button'); b.type='button'; b.className='mini'; b.style.cssText='padding:7px 14px;font-weight:600'; b.textContent='⚙ '+name;
        b.onclick=()=>{ loadProdSheet(name); [...btns.children].forEach(x=>{x.style.background='';x.style.color='';}); b.style.background='var(--teal)'; b.style.color='#fff'; };
        btns.appendChild(b); });
      host.appendChild(btns); host.style.display='block';
      notify('Excel yüklendi',wb.SheetNames.length+' operasyon sayfası — seçim yapın','ok');
    }
  }catch(e){ notify('Hata','Excel okunamadı: '+e.message,'err'); } };
  reader.readAsArrayBuffer(file);
}
function loadProdSheet(sheetName){
  if(!prodLoadedWB) return;
  const takimlar=parseNCSheet(prodLoadedWB,sheetName);
  if(!takimlar.length){ notify('Boş','Bu sayfada takım verisi bulunamadı','err'); return; }
  document.getElementById('toolRows').innerHTML='';
  takimlar.forEach(t=>{
    const tanimTxt=(typeof t.no==='number'?t.no+'. TAKIM':String(t.no))+' · '+t.tanim;
    const hmsCodes=t.bilesen.map(b=>b.hms).filter(h=>h&&h!=='-').join(' / ');
    const boy=t.bilesen.map(b=>b.cikan).find(c=>c&&c!=='-')||'';
    const bil=tagBilesen(t.bilesen); const holder=bil.length>1?bil.find(b=>b.rol==='tutucu'):null;
    addToolRow({ad:tanimTxt,tutucu:holder?(holder.hms||holder.ad||hmsCodes):hmsCodes,tutucuBoy:holder?(holder.tutucu||''):'',boy,bilesen:bil.length>1?bil:null});
  });
  const opEl=document.getElementById('f_op'); if(opEl && !opEl.value.trim()) opEl.value=sheetName.trim();
  setToolMode('manuel'); updateToolSummary();
  notify('Yüklendi',sheetName+' · '+takimlar.length+' takım','ok');
}

/* ============ CREATE / EDIT ============ */
let editingId=null;
function sameDeptReq(r){ try{ const deps=userDepts(); if(!deps.length) return false; const d=r.bolum||machineDept(r.tezgah); if(!d||d==='Atanmamış') return false; return deps.some(x=>normTr(x)===normTr(d)); }catch(e){ return false; } }
function canEditReq(r){ if(!r||!currentUser) return false; if(isMaster()) return true;
  const rl=roleOf(currentUser); if(rl!=='uretim'&&rl!=='nc') return false;
  if(isMine(r)) return true;
  return sameDeptReq(r); }
window.sameDeptReq=sameDeptReq;
function beginEdit(id){ const r=store.reqs.find(x=>x.id===id); if(!canEditReq(r)){ notify('Yetki yok','Bu talebi düzenleyemezsiniz','err'); return; }
  editingId=id; { const _rl=roleOf(currentUser); role=_rl==='nc'?'nc':(_rl==='uretim'?'uretim':(r.source==='nc'?'nc':'uretim')); } applyRoleUI();
  document.body.classList.add('editing-req');
  { const _ap=!!(r.isAparat||String(r.isemri||'').toUpperCase()==='APARAT');
    const _cb=document.getElementById('f_aparat'); if(_cb){ _cb.checked=_ap; try{ updateAparatUI(); }catch(e){} }
    document.getElementById('f_isemri').value=_ap?'':(r.isemri||''); }
  buildMachineSelect(); document.getElementById('f_tezgah').value=r.tezgah;
  document.getElementById('f_op').value=r.op||'';
  fillZamanInputs(r.gerekliZaman||'');
  document.getElementById('f_oncelik').value=r.oncelik;
  document.getElementById('f_olcum').value=(r.olcum||[]).join(', ');
  document.getElementById('f_fixtur').value=(r.fixtur||[]).join(', ');
  document.getElementById('f_not').value=r.not||'';
  document.getElementById('toolRows').innerHTML=''; (r.tools.length?r.tools:[null]).forEach(t=>addToolRow(t));
  if((r.tools&&r.tools.length)||(r.olcum&&r.olcum.length)||(r.fixtur&&r.fixtur.length)){ openToolSec(); } else { collapseToolSec(); }
  updateToolSummary();
  document.getElementById('editBar').style.display='flex'; document.getElementById('editId').textContent=r.id;
  document.getElementById('formTitle').textContent=t('sec.editTitle');
  document.getElementById('submitReq').textContent=t('btn.guncelle');
  closeModal(); renderAll();
  setTimeout(()=>{ try{ editFormFloat(true); }catch(e){} try{ const f=document.getElementById('f_op'); if(f) f.focus({preventScroll:true}); }catch(e){} },30);
  notify('Düzenleme açıldı', r.id+(isMine(r)?'':' · '+((r.olusturan&&r.olusturan.ad)||'')+' adına')+' — değiştirip “Güncelle”ye basın','ok');
}

/* Düzenleme formu: ekranın önünde pencere olarak açılır (kaydırma gerekmez) */
function editFormFloat(on){
  const p=document.getElementById('reqFormPanel'); if(!p) return;
  let bg=document.getElementById('editFormBg');
  if(on){
    if(!bg){ bg=document.createElement('div'); bg.id='editFormBg'; bg.style.cssText='position:fixed;inset:0;background:rgba(8,11,16,.72);backdrop-filter:blur(3px);z-index:140';
      bg.onclick=()=>{ if(confirm('Düzenleme iptal edilsin mi? Değişiklikler kaydedilmez.')) cancelEdit(); }; document.body.appendChild(bg); }
    bg.style.display='block';
    p.style.cssText='display:block;position:fixed;z-index:141;top:3vh;left:50%;transform:translateX(-50%);width:min(760px,96vw);max-height:94vh;overflow-y:auto;box-shadow:0 0 0 3px #a78bfa,0 24px 60px rgba(0,0,0,.6)';
    p.scrollTop=0; document.body.style.overflow='hidden';
    if(!document.getElementById('editFormX')){ const h=p.querySelector('.panel-h'); if(h){ const x=document.createElement('button'); x.id='editFormX'; x.type='button'; x.className='modal-x'; x.title='Kapat'; x.textContent='×'; x.style.marginLeft='auto'; x.onclick=()=>cancelEdit(); h.appendChild(x); } }
    document.addEventListener('keydown',_editEsc);
  } else {
    if(bg) bg.style.display='none';
    p.style.cssText=''; document.body.style.overflow='';
    const x=document.getElementById('editFormX'); if(x) x.remove();
    document.removeEventListener('keydown',_editEsc);
  }
}
function _editEsc(e){ if(e.key==='Escape'&&editingId&&!document.querySelector('#zamanDlg[style*="flex"],#ncConflictDlg[style*="flex"]')) cancelEdit(); }
window.editFormFloat=editFormFloat;
function cancelEdit(){ editingId=null; try{ editFormFloat(false); }catch(e){} document.body.classList.remove('editing-req'); ['f_tarih','f_saat'].forEach(id=>{const e=document.getElementById(id); if(e) e.value='';}); ['f_isemri','f_op','f_zaman','f_olcum','f_fixtur','f_not'].forEach(id=>document.getElementById(id).value=''); document.getElementById('toolRows').innerHTML=''; addToolRow(); collapseToolSec(); document.getElementById('editBar').style.display='none'; document.getElementById('formTitle').textContent=t('sec.newReq'); document.getElementById('submitReq').textContent=t('btn.talep'); }

document.getElementById('submitReq').onclick=()=>{
  if(!canCreate()){ notify('Yetki yok','Talep oluşturma yetkiniz yok','err'); return; }
  if(licenseLocked()){ notify('Lisans süresi doldu','Yeni talep açmak için lisans yenilenmeli (MYD ile iletişime geçin).','err'); return; }
  const _er=editingId?store.reqs.find(x=>x.id===editingId):null;
  const _wasAp=!!(_er&&(_er.isAparat||String(_er.isemri||'').toUpperCase()==='APARAT'));
  const isAparat=(document.getElementById('f_aparat')?.checked||false)||(_wasAp&&!document.getElementById('f_isemri').value.trim());
  let isemri=isAparat?'APARAT':document.getElementById('f_isemri').value.trim();
  // düzenlemede alan boş bırakıldıysa kayıtlı iş emri korunur
  if(!isAparat&&!isemri&&_er&&_er.isemri&&!_wasAp) isemri=String(_er.isemri);
  const tezgah=document.getElementById('f_tezgah').value;
  // 6 hane kuralı yalnız yeni talepte ya da iş emri değiştirildiyse uygulanır
  const _ieChanged=!_er||String(_er.isemri)!==isemri;
  if(!isAparat&&_ieChanged&&!/^\d{6}$/.test(isemri)){ notify('Geçersiz iş emri','İş emri 6 haneli bir sayı olmalı','err'); return; }
  if(!tezgah){ notify('Eksik bilgi','Tezgah seçilmeli','err'); return; }
  let tools=readFormTools();
  const olcum=document.getElementById('f_olcum').value.split(',').map(s=>s.trim()).filter(Boolean);
  const fixtur=document.getElementById('f_fixtur').value.split(',').map(s=>s.trim()).filter(Boolean);
  const op=document.getElementById('f_op').value.trim();
  const gerekliZaman=document.getElementById('f_zaman').value||'';
  const oncelik=document.getElementById('f_oncelik').value;
  const not=document.getElementById('f_not').value.trim();
  function doSubmit(_ft){ if(_ft) tools=_ft;
    if(editingId){
      const r=store.reqs.find(x=>x.id===editingId); if(!r){ cancelEdit(); return; }
      if(!canEditReq(r)){ notify('Yetki yok','Bu talebi düzenleyemezsiniz','err'); return; }
      const prev={}; r.tools.forEach(t=>{ prev[t.ad+'|'+t.tutucu]=t; });
      tools.forEach(t=>{ const o=prev[t.ad+'|'+t.tutucu]; if(o){ t.erp=o.erp; t.fis=o.fis; } });
      Object.assign(r,{isemri,tezgah,op,gerekliZaman,oncelik:autoPriority(gerekliZaman,oncelik,r.createdAt),tools,olcum,fixtur,not,isAparat});
      r.edited={ts:now(),by:actor(),count:((r.edited&&r.edited.count)||0)+1}; r._upd=now();
      if(!isMine(r)){ r.mesajlar=r.mesajlar||[]; r.mesajlar.push({by:actor(),sicil:currentUser.sicil,rol:roleOf(currentUser),ts:now(),text:'✎ Talep '+actor()+' tarafından düzenlendi.'}); try{ notifyMsgTargets(r,'✎ Talebiniz '+actor()+' tarafından düzenlendi'); }catch(e){} }
      logAudit('Talep düzenlendi', r.id, r.id);
      save(); notify('Güncellendi',r.id+' yeniden düzenlendi','ok'); cancelEdit(); renderAll(); return;
    }
    const dup=store.reqs.filter(x=>!isAparat&&x.isemri===isemri&&normTr(x.op||'')===normTr(op)&&x.olusturan&&x.olusturan.sicil===currentUser.sicil&&x.stage<4);
    if(dup.length&&!confirm('⚠ MÜKERRER UYARISI\n\nAynı iş emri ('+isemri+') ve operasyon için zaten talep var.\n\nYine de oluşturulsun mu?')) return;
    const _onc=autoPriority(gerekliZaman,oncelik);
    const _fotolar=pendingPhotos.map(p=>Object.assign({ts:now(), by:currentUser?userName(currentUser):''}, p));
    const r={id:newId(),key:newKey(),isemri,tezgah,op,isAparat,gerekliZaman,oncelik:_onc,tools,olcum,fixtur,not,fotolar:_fotolar,
      source:reqFormSource(),
      olusturan:{sicil:currentUser.sicil,ad:userName(currentUser)},
      stage:0,hold:{active:false,note:'',ts:0},teslimTeyit:null,
      mesajlar:[],escalated:false,createdAt:now(),_upd:now(),history:[{stage:0,ts:now(),by:actor()}]};
    if(r.source==='nc'&&!/^NC Mühendislikten/.test(r.not||'')) r.not='NC Mühendislikten'+(r.not?' · '+r.not:'');
    clearTombstone(r);
    store.reqs.unshift(r); store.seq++; logAudit('Talep oluşturuldu', r.id+' · '+tezgah, r.id); save();
    pushSend({roles:['takimhane','yonetici'], title:'🔔 Yeni Talep — '+r.id,
      body:reqLine(r)+(r.oncelik&&r.oncelik!=='Normal'?' · '+r.oncelik:''), url:'/?req='+r.id, tag:'new-'+r.id, urgent:true});
    document.getElementById('f_aparat').checked=false; updateAparatUI();
    ['f_isemri','f_op','f_zaman','f_olcum','f_fixtur','f_not'].forEach(id=>{ const el=document.getElementById(id); if(el) el.value=''; });
    document.getElementById('toolRows').innerHTML=''; addToolRow(); collapseToolSec();
    notify('Talep açıldı',r.id+' · '+tezgah,'ok'); renderAll();
  }
  if(editingId){
    const _orig=store.reqs.find(x=>x.id===editingId);
    if(_orig && gerekliZaman===(_orig.gerekliZaman||'')){ doSubmit(); return; }
  }
  const _go=()=>{
    if(!editingId&&reqFormSource()==='nc'){ const cf=ncFindConflicts(tools,tezgah);
      if(cf.length){ const h=cf.map(c=>`<div style="padding:6px 0;border-bottom:1px solid var(--line)"><b>${esc(c.hms)}</b> — ${esc(c.mine)}<br><span style="color:var(--ink-dim);font-size:12px">Çakışan: ${esc(c.other.reqId)} · ${esc(c.other.op)}</span></div>`).join('');
        showNCConflict(h,ch=>{ if(ch==='cancel') return; let ft=tools;
          if(ch==='exclude'){ const ex=new Set(cf.map(c=>c.hms)); ft=tools.filter(t=>!toolCodes(t).some(x=>ex.has(x))); }
          doSubmit(ft); }); return; } }
    doSubmit(); };
  zamanCheck(gerekliZaman, _go);
};
/* ---- Teslim teyidi (teslim alan kontrolü) ---- */
function setAccept(id,tid,val){ if(!canReceive()){ notify('Yetki yok','Teslim teyidini talebi açan personel yapar','err'); return; } const r=store.reqs.find(x=>x.id===id); if(!r) return; if(!r.teslimTeyit) r.teslimTeyit={alan:'',sicil:'',ts:0,onay:false,tools:{}}; r.teslimTeyit.tools[tid]=val; r._upd=now(); save(false); if(HAS_LS){try{localStorage.setItem(LS,JSON.stringify(store))}catch(e){}} }
function confirmAccept(id){ if(!canReceive()){ notify('Yetki yok','Teslim teyidini talebi açan personel yapar','err'); return; } const r=normalizeReq(store.reqs.find(x=>x.id===id)); if(!r) return;
  const tt=r.teslimTeyit||{tools:{}}; const allOk=r.tools.length===0||r.tools.every(t=>tt.tools&&tt.tools[t.id]==='dogru');
  if(!allOk && !confirm('Bazı takımlar "Doğru" olarak işaretlenmedi. Yine de teslim alındı olarak onaylansın mı?')) return;
  r.teslimTeyit=Object.assign({tools:{}},tt,{onay:true, alan:userName(currentUser), sicil:currentUser.sicil, ts:now(), tamOk:allOk});
  r._upd=now(); save(); notify('Teslim teyit edildi', r.id+(allOk?' · tüm takımlar doğru':' · bazı takımlar işaretlenmedi'),'ok'); renderAll(); openModal(id); }

/* ============ STAGE / HOLD ACTIONS ============ */
/* ── Ölçüm ekipmanı kararı ──
   ERP Çıkışı aşamasında takımhane, operasyon kontrol formuna bakıp
   "Hazırlandı" ya da "Gerekmiyor" der. Karar verilmeden talep Takım
   Bağlama'ya geçmez. Kim ve ne zaman kaydedilir. */
function olcumTag(r){
  var k=r&&r.olcumKarar; if(!k||!k.durum) return '';
  var t=k.durum==='hazir'?'📏 Ölçüm hazır':'📏 Ölçüm gerekmiyor';
  var c=k.durum==='hazir'?'var(--teal)':'var(--ink-mut)';
  return '<span class="olc-tag" style="color:'+c+';border-color:'+c+'">'+t+(k.by?' · '+esc(k.by):'')+(k.ts?' '+fmtDT(k.ts):'')+'</span>'+(k.not?'<div class="olc-not">'+esc(k.not)+'</div>':'');
}
function olcumBox(r,btns){
  if(!r||isIptal(r)) return '';
  var k=r.olcumKarar, ist=(r.olcum||[]).length;
  if(k&&k.durum) return '<div class="olc-box ok">'+olcumTag(r)+(btns?'<button class="olc-ch" onclick="event.stopPropagation();openOlcumKarar(\''+r.id+'\')">değiştir</button>':'')+'</div>';
  if((r.stage||0)!==1) return '';
  return '<div class="olc-box wait"><span>📏 Ölçüm ekipmanı kararı bekleniyor'+(ist?' · <b>talep edilen: '+esc(r.olcum.join(', '))+'</b>':'')+'</span>'
    +(btns?'<div class="olc-btns"><button class="olc-y" onclick="event.stopPropagation();setOlcumKarar(\''+r.id+'\',\'hazir\')">✓ Hazırlandı</button><button class="olc-n" onclick="event.stopPropagation();setOlcumKarar(\''+r.id+'\',\'yok\')">— Gerekmiyor</button></div>':'')+'</div>';
}
function openOlcumKarar(id){
  var r=store.reqs.find(function(x){ return x.id===id; }); if(!r) return;
  var old=document.getElementById('olcOv'); if(old) old.remove();
  var ov=document.createElement('div'); ov.id='olcOv'; ov.className='olc-ov';
  ov.innerHTML='<div class="olc-dlg" onclick="event.stopPropagation()"><b>📏 Ölçüm Ekipmanı</b>'
    +'<p>'+((r.olcum||[]).length?'Talep eden istedi: <b>'+esc(r.olcum.join(', '))+'</b>':'Operasyon kontrol formuna bakın.')+'</p>'
    +'<input id="olcNot" placeholder="Not (isteğe bağlı) — ör. Ø12 H7 tampon mastar" value="'+esc((r.olcumKarar&&r.olcumKarar.not)||'')+'" autocomplete="off">'
    +'<div class="olc-btns"><button class="olc-y" onclick="setOlcumKarar(\''+id+'\',\'hazir\',1)">✓ Hazırlandı</button><button class="olc-n" onclick="setOlcumKarar(\''+id+'\',\'yok\',1)">— Gerekmiyor</button></div>'
    +'<button class="olc-x" onclick="document.getElementById(\'olcOv\').remove()">Vazgeç</button></div>';
  ov.onclick=function(){ ov.remove(); };
  document.body.appendChild(ov);
}
function setOlcumKarar(id,durum,fromDlg){
  if(!canToolroom()){ notify('Yetki yok','Ölçüm ekipmanı kararını takımhane verir','err'); return; }
  var r=store.reqs.find(function(x){ return x.id===id; }); if(!r) return;
  if(!fromDlg && durum==='hazir'){ openOlcumKarar(id); return; }
  if(durum==='yok' && (r.olcum||[]).length && !confirm('Talep eden ölçüm ekipmanı istedi ('+r.olcum.join(', ')+').\n\n"Gerekmiyor" olarak işaretlensin mi?')) return;
  var ne=document.getElementById('olcNot');
  r.olcumKarar={durum:durum,by:actor(),ts:now(),not:ne?ne.value.trim():''};
  r._upd=now(); r.history=r.history||[]; r.history.push({stage:r.stage,ts:now(),by:actor(),note:durum==='hazir'?'📏 Ölçüm ekipmanı hazırlandı':'📏 Ölçüm ekipmanı gerekmiyor'});
  try{ logAudit('Ölçüm kararı', r.id+' · '+(durum==='hazir'?'hazırlandı':'gerekmiyor'), r.id); }catch(e){}
  var o=document.getElementById('olcOv'); if(o) o.remove();
  save(); renderAll();
  var m=document.getElementById('modalOv')||document.querySelector('.modal-ov.open'); if(m && typeof openModal==='function' && document.getElementById('modal') && document.getElementById('modal').offsetParent) openModal(id);
  notify('Kaydedildi', durum==='hazir'?'Ölçüm ekipmanı hazır':'Ölçüm ekipmanı gerekmiyor','ok');
}
window.openOlcumKarar=openOlcumKarar; window.setOlcumKarar=setOlcumKarar;
/* Teslimden önce hazırlanan takım adedi sorulur — girilmeden teslim edilemez */
function openHazirAdet(id){
  var r=store.reqs.find(function(x){ return x.id===id; }); if(!r) return;
  var def=(r.tools||[]).length||'';
  var ov=document.createElement('div'); ov.id='hzAdetOv';
  ov.style.cssText='position:fixed;inset:0;z-index:9500;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;padding:18px';
  ov.innerHTML='<div style="background:var(--panel);border:1px solid var(--line2);border-radius:14px;padding:20px;width:100%;max-width:340px">'
    +'<div style="font:700 15px var(--body);color:var(--ink);margin-bottom:4px">Kaç takım hazırlandı?</div>'
    +'<div style="font-size:12px;color:var(--ink-mut);margin-bottom:12px">'+esc(r.isAparat?'Aparat':'İş '+r.isemri)+' · '+esc(r.tezgah||'')+' — teslim için zorunlu</div>'
    +'<input id="hzAdetIn" type="number" inputmode="numeric" min="1" step="1" value="'+def+'" style="width:100%;height:48px;font:700 22px var(--mono);text-align:center;border-radius:10px;border:1px solid var(--line);background:var(--bg2);color:var(--ink)">'
    +'<div id="hzAdetErr" style="display:none;color:var(--red);font-size:12px;margin-top:8px">1 veya daha büyük bir sayı girin.</div>'
    +'<div style="display:flex;gap:8px;margin-top:14px"><button class="btn ghost" style="flex:1" onclick="document.getElementById(\'hzAdetOv\').remove()">Vazgeç</button>'
    +'<button class="btn" style="flex:1" onclick="saveHazirAdet(\''+r.id+'\')">Teslim Et</button></div></div>';
  ov.onclick=function(e){ if(e.target===ov&&!ov.querySelector('input:checked,input[type=text]:not(:placeholder-shown),textarea')) ov.remove(); };
  document.body.appendChild(ov); setTimeout(function(){ var i=document.getElementById('hzAdetIn'); if(i){ i.focus(); i.select(); } },60);
}
function saveHazirAdet(id){
  var r=store.reqs.find(function(x){ return x.id===id; }); if(!r) return;
  var n=parseInt((document.getElementById('hzAdetIn')||{}).value,10);
  if(!(n>0)){ var e=document.getElementById('hzAdetErr'); if(e) e.style.display='block'; return; }
  r.hazirAdet=n; r.hazirBy=actor(); var o=document.getElementById('hzAdetOv'); if(o) o.remove();
  advance(id);
}
window.openHazirAdet=openHazirAdet; window.saveHazirAdet=saveHazirAdet;
function advance(id){ if(!canToolroom()){ notify('Yetki yok','Bu işlem takımhane personeline aittir','err'); return; } const r=store.reqs.find(x=>x.id===id); if(!r||r.stage>=4) return;
  if(isHeld(r)){ notify('Beklemede','Önce beklemeden çıkarın (stok geldi).','err'); return; }
  if(r.stage===3 && !(r.hazirAdet>0)){ openHazirAdet(r.id); return; }
  if(r.stage===1 && !(r.olcumKarar&&r.olcumKarar.durum)){ notify('Ölçüm ekipmanı','Takım Bağlama’ya geçmeden önce karar verin: Hazırlandı ya da Gerekmiyor','err'); openOlcumKarar(r.id); return; }
  r.stage++; r._upd=now(); r._backAt=0; r._actAt=now();   // ileri gidiş: son işlem damgası
  if(r.stage>=4){ if(r.reddedildi) delete r.reddedildi; deductStockOnDelivery(r); } r.history.push({stage:r.stage,ts:now(),by:actor()});
  try{
    const st=r.stage;
    if(st===1) pushSend({roles:['takimhane','yonetici'], title:'📦 ERP Çıkışı — '+r.id, body:reqLine(r), url:'/?req='+r.id, tag:'st-'+r.id});
    else if(st===2){
      const tut=[...new Set((r.tools||[]).map(t=>t.tutucu).filter(Boolean))].join(', ');
      pushSend({roles:['takimhane','yonetici'], title:'🔩 Takım Bağlama — '+r.id,
        body:reqLine(r)+'\nTutucu: '+(tut||'belirtilmemiş')+'\nDoğru tutucu ve tezgaha bağlayın.', url:'/?req='+r.id, tag:'st-'+r.id, urgent:true});
    }
    // Üretim/NC tarafı: bildirim yalnızca talebi açan kişiye gider (yöneticiye de)
    else if(st===3) pushSend({roles:['yonetici'], sicils:ownerSicils(r), title:'✅ Boy Alma / Balans — '+r.id, body:reqLine(r), url:'/?req='+r.id, tag:'st-'+r.id});
    else if(st===4){
      pushSend({roles:['yonetici'], sicils:ownerSicils(r), title:'🚚 Teslim Edildi — '+r.id, body:reqLine(r)+'\nTeslim teyidinizi verin.', url:'/?req='+r.id, tag:'st-'+r.id});
      // bölüm mühendisine ayrı, kalıcı bildirim: teslimi teyit etsin
      var _dep=(typeof machineDept==='function')?machineDept(r.tezgah):'';
      if(_dep) pushSend({roles:['muh'], dept:_dep, title:'✅ Teslim teyidi bekliyor — '+r.id, body:reqLine(r)+(r.tools&&r.tools.length?' · '+r.tools.length+' takım':'')+'\n'+_dep+' bölümüne teslim edildi. Onay verin.', url:'/?req='+r.id, tag:'ty-'+r.id, urgent:true});
    }
  }catch(e){}
  logAudit('Aşama ilerletildi', r.id+' → '+(STAGES[r.stage]?STAGES[r.stage].label:r.stage), r.id); save(); renderAll(); }
function back(id){ if(!canToolroom()) return; const r=normalizeReq(store.reqs.find(x=>x.id===id)); if(!r||r.stage<=0) return;
  const from=r.stage, to=r.stage-1;
  r.stage=to;
  // Geçmiş KISALTILMAZ; geri alma da bir olay olarak eklenir.
  // Böylece sunucudaki eski kopya "daha uzun geçmiş" diye kazanamaz.
  r.history.push({stage:to, ts:now(), by:actor(), note:'Aşama geri alındı — '+(STAGES[from]?STAGES[from].label:from)+' → '+(STAGES[to]?STAGES[to].label:to)});
  r._backAt=now(); r._actAt=now();       // kasıtlı geri + son işlem damgası
  if(from>=4){ r.teslimTeyit=null; r._delivered=0; }   // teslim kaydını temizle
  r._upd=now();
  logAudit('Aşama geri alındı', r.id+' · '+(STAGES[from]?STAGES[from].label:from)+' → '+(STAGES[to]?STAGES[to].label:to), r.id);
  save(); notify('Geri alındı', r.id+' → '+(STAGES[to]?STAGES[to].label:to),'ok'); renderAll(); }
function toggleHold(id,fromModal){ if(!canToolroom()){ notify('Yetki yok','Bu işlem takımhane personeline aittir','err'); return; } const r=store.reqs.find(x=>x.id===id); if(!r) return;
  if(isHeld(r)){ r.hold={active:false,note:'',ts:0}; r._upd=now(); save(); notify('Beklemeden çıkarıldı', r.id+' tekrar aktif','ok'); }
  else{ const note=prompt('Stok eksikliği / bekletme notu:\n(örn. "Ø12 PCD freze stokta yok, sipariş verildi")',''); if(note===null) return; r.hold={active:true,note:note.trim()||'Stok eksik',ts:now(),by:actor()}; r._upd=now(); save(); notify('Beklemeye alındı', r.id+' · stok eksik','ok'); }
  renderAll(); if(fromModal) openModal(id); }
function isIptal(r){ return !!(r&&r.iptal); }
/* v240: iptal edilen işler takımhanede görünür */
function iptalStageLbl(r){ const i=r&&r.iptal&&typeof r.iptal.stageAt==='number'?r.iptal.stageAt:(r?r.stage:0); return (STAGES[i]&&STAGES[i].label)||''; }
function iptalStarted(r){ return !!(r&&r.iptal) && (typeof r.iptal.stageAt==='number'?r.iptal.stageAt:r.stage)>=1; }
function iptalInfo(r){ if(!r||!r.iptal) return ''; return fmtDT(r.iptal.ts)+(r.iptal.by?' · '+esc(r.iptal.by):'')+(r.iptal.neden?' · '+esc(r.iptal.neden):''); }
function holdWho(r){ const h=r&&r.hold; if(!h||!h.ts) return ''; return (h.by?esc(h.by)+' · ':'')+fmtFull(h.ts); }
window.holdWho=holdWho;
function iptalEt(id){ const r=store.reqs.find(x=>x.id===id); if(!r) return; if(!canEditReq(r)){ notify('Yetki yok','Bu talebi yalnızca oluşturan veya yönetici iptal edebilir','err'); return; } if(r.stage>=4){ notify('Yapılamaz','Teslim edilmiş talep iptal edilemez','err'); return; } if(r.iptal) return;
  const neden=prompt('İptal nedeni (opsiyonel):\n(örn. "İş emri iptal edildi")',''); if(neden===null) return;
  r.iptal={ts:now(),by:actor(),neden:(neden||'').trim(),stageAt:r.stage}; r._upd=now();
  logAudit('Talep iptal edildi', r.id+(neden?' · '+neden:''), r.id);
  save(); notify('İptal edildi', r.id+' iptal edildi — takımhane bilgilendirildi','ok'); closeModal(); renderAll(); }
function iptalGeriAl(id){ const r=store.reqs.find(x=>x.id===id); if(!r||!r.iptal) return; if(!(canEditReq(r)||canToolroom())){ notify('Yetki yok','Bu işlem için yetkiniz yok','err'); return; }
  r.iptal=null; r._upd=now(); logAudit('Talep iptali geri alındı', r.id, r.id); save(); notify('Geri alındı', r.id+' yeniden aktif','ok'); closeModal(); renderAll(); }
function setErp(id,tid,checked,fis){ if(!canToolroom()) return; const r=store.reqs.find(x=>x.id===id); if(!r) return; const t=r.tools.find(x=>x.id===tid); if(!t) return; if(checked!==undefined)t.erp=checked; if(fis!==undefined)t.fis=fis; r._upd=now(); save(false); if(HAS_LS){try{localStorage.setItem(LS,JSON.stringify(store))}catch(e){}} }
function setTutucuCikis(id,tid,checked){ if(!canToolroom()) return; const r=store.reqs.find(x=>x.id===id); if(!r) return; const t=r.tools.find(x=>x.id===tid); if(!t) return; t.tutucuCikis=checked; r._upd=now(); save(false); if(HAS_LS){try{localStorage.setItem(LS,JSON.stringify(store))}catch(e){}} }
function delReq(id){ if(!canToolroom()){ notify('Yetki yok','Silme yetkiniz yok','err'); return; } logAudit('Talep silindi', id, id); tombstone(id); store.reqs=store.reqs.filter(x=>x.id!==id); save(); closeModal(); renderAll(); }
function bulkErp(id,val){ if(!canToolroom()) return; const r=store.reqs.find(x=>x.id===id); if(!r) return; (r.tools||[]).forEach(t=>{ t.erp=val; }); r._upd=now(); save(); openModal(id); }
function bulkTutucu(id,val){ if(!canToolroom()) return; const r=store.reqs.find(x=>x.id===id); if(!r) return; (r.tools||[]).forEach(t=>{ t.tutucuCikis=val; }); r._upd=now(); save(); openModal(id); }

/* ============ RENDER ============ */
function stepperHTML(r){ return `<div class="steps">`+STAGES.map((s,i)=>{ const cls=i<r.stage?'done':(i===r.stage?'current':''); return `<div class="step ${cls}"><div class="bar"></div><div class="ball">${i<r.stage?'✓':i+1}</div><div class="lbl">${s.short}</div></div>`; }).join('')+`</div>`; }

let uFilter='';
function setUFilter(f){ uFilter=(uFilter===f?'':f); renderUretim(); }
let ncFilter='';
function setNcFilter(f){ ncFilter=(ncFilter===f?'':f); renderNCReqList(); }
let tkFilter='';
function setTkFilter(f){ tkFilter=(tkFilter===f?'':f); renderTakimhane(); }

/* Teslim edildi sutunu tarih filtresi — hazir araliklar + serbest tarih araligi */
var tkDeliv='all';                      // all | today | yesterday | week | month | range
var tkDelivFrom='', tkDelivTo='';       // serbest aralik (YYYY-MM-DD)
var DELIV_LBL={all:'Tümü', today:'Bugün', yesterday:'Dün', week:'Bu Hafta', month:'Bu Ay', range:'Tarih Aralığı'};
function setTkDeliv(v){ tkDeliv=v; if(v!=='range'){ tkDelivFrom=''; tkDelivTo=''; } renderTakimhane(); }
function setTkDelivRange(){
  var f=document.getElementById('delivFrom'), t=document.getElementById('delivTo');
  tkDelivFrom=f?f.value:''; tkDelivTo=t?t.value:'';
  tkDeliv='range'; renderTakimhane();
}
window.setTkDeliv=setTkDeliv; window.setTkDelivRange=setTkDelivRange;
function delivInRange(r){
  if(tkDeliv==='all') return true;
  var ts=deliveredTs(r); if(!ts) return false;
  var d=new Date(ts), n=new Date();
  var day=function(x){ return new Date(x.getFullYear(),x.getMonth(),x.getDate()).getTime(); };
  if(tkDeliv==='today') return day(d)===day(n);
  if(tkDeliv==='yesterday') return day(d)===day(new Date(n.getTime()-86400000));
  if(tkDeliv==='week'){ var dow=(n.getDay()+6)%7; return ts>=(day(n)-dow*86400000); }
  if(tkDeliv==='month') return d.getFullYear()===n.getFullYear() && d.getMonth()===n.getMonth();
  if(tkDeliv==='range'){
    if(!tkDelivFrom && !tkDelivTo) return true;
    if(tkDelivFrom){ var f=new Date(tkDelivFrom+'T00:00:00').getTime(); if(isFinite(f) && ts<f) return false; }
    if(tkDelivTo){ var t2=new Date(tkDelivTo+'T23:59:59').getTime(); if(isFinite(t2) && ts>t2) return false; }
    return true;
  }
  return true;
}
function delivBarHTML(){
  var vs=['all','today','yesterday','week','month','range'];
  var out='<div class="deliv-bar">';
  for(var k=0;k<vs.length;k++){
    var v=vs[k];
    out+='<button class="deliv-chip'+(tkDeliv===v?' on':'')+'" onclick="setTkDeliv(\''+v+'\')">'+(v==='range'?'📅 ':'')+DELIV_LBL[v]+'</button>';
  }
  out+='</div>';
  if(tkDeliv==='range'){
    out+='<div class="deliv-range">'
      +'<input type="date" id="delivFrom" value="'+tkDelivFrom+'" onchange="setTkDelivRange()" onclick="try{this.showPicker()}catch(e){}">'
      +'<span class="dr-sep">→</span>'
      +'<input type="date" id="delivTo" value="'+tkDelivTo+'" onchange="setTkDelivRange()" onclick="try{this.showPicker()}catch(e){}">'
      +'</div>';
  }
  return out;
}

function renderUretim(){
  const list=document.getElementById('uretimList'); document.getElementById('nextId').textContent=newId();
  const reqs=visibleReqs().filter(inFieldView);
  const open=reqs.filter(r=>r.stage<4); document.getElementById('openCnt').textContent=open.length;
  const s={acik:open.filter(r=>!isIptal(r)).length, acil:reqs.filter(r=>r.stage<4&&!isIptal(r)&&r.oncelik!=='Normal').length, hzl:reqs.filter(r=>r.stage>0&&r.stage<3&&!isHeld(r)).length, bek:reqs.filter(r=>isHeld(r)).length, hazir:reqs.filter(r=>r.stage===3).length, teslim:reqs.filter(r=>r.stage===4).length};
  const A=f=>uFilter===f?' active':'';
  document.getElementById('statsU').innerHTML=
    `<div class="stat s-acik clickable${A('acik')}" onclick="setUFilter('acik')"><div class="n">${s.acik}</div><div class="l">Açık Talep</div></div>
     <div class="stat s-acil clickable${A('acil')}" onclick="setUFilter('acil')"><div class="n">${s.acil}</div><div class="l">${t('stat.acil')}</div></div>
     <div class="stat s-aktif clickable${A('hzl')}" onclick="setUFilter('hzl')"><div class="n">${s.hzl}</div><div class="l">Hazırlanıyor</div></div>
     <div class="stat s-bek clickable${A('bek')}" onclick="setUFilter('bek')"><div class="n">${s.bek}</div><div class="l">${t('stat.bek')}</div></div>
     <div class="stat s-hazir clickable${A('hazir')}" onclick="setUFilter('hazir')"><div class="n">${s.hazir}</div><div class="l">${t('stat.hazir')}</div></div>
     <div class="stat s-teslim clickable${A('teslim')}" onclick="setUFilter('teslim')"><div class="n">${s.teslim}</div><div class="l">${t('stat.teslim')}</div></div>`;
  const FILT={acik:r=>r.stage<4&&!isIptal(r), acil:r=>r.stage<4&&r.oncelik!=='Normal', hzl:r=>r.stage>0&&r.stage<3&&!isHeld(r), bek:r=>isHeld(r), hazir:r=>r.stage===3, teslim:r=>r.stage===4};
  const FLBL={acik:'Açık Talep', acil:t('stat.acil'), hzl:'Hazırlanıyor', bek:t('stat.bek'), hazir:t('stat.hazir'), teslim:t('stat.teslim')};
  let shown=uFilter?reqs.filter(FILT[uFilter]):reqs;
  document.querySelector('#view-uretim .panel-h .badge').textContent=shown.length;
  const filterBar=uFilter?`<div class="ufilter">Filtre: <b>${FLBL[uFilter]}</b> · ${shown.length} talep <button class="mini" style="padding:5px 10px" onclick="setUFilter('${uFilter}')">Temizle ✕</button></div>`:'';
  if(!shown.length && uFilter && reqs.length){ list.innerHTML=filterBar+'<div style="text-align:center;padding:34px 16px"><div style="font-size:13px;color:var(--ink-mut);margin-bottom:12px">“'+FLBL[uFilter]+'” filtresinde talep yok.</div><button class="btn" style="width:auto;padding:11px 20px" onclick="setUFilter(\''+uFilter+'\')">Tüm açık talepleri göster ('+reqs.length+')</button></div>'; }
  else if(!shown.length){ list.innerHTML=filterBar+emptyHTML(uFilter?'Bu filtreye uyan talep yok.':(deptScoped()?(esc(userDeptLabel())+' bölümünde talep yok. Formdan oluşturabilirsiniz.'):'Henüz talep yok. Soldaki formdan ilk talebi oluşturun.')); return; }
  list.innerHTML=filterBar+shown.map(r=>{ const late=isLate(r),held=isHeld(r),cancelled=isIptal(r),wl=held?0:waitLevel(r);
    return `<div class="req p-${r.oncelik} ${late?'gecikti':''} ${held?'hold':''} ${cancelled?'iptal':''} ${unreadCount(r)?'unread':''}" onclick="openModal('${r.id}')">
      <div class="req-top"><div style="flex:1">
        <div class="req-id">${r.id} ${unreadCount(r)?`<span class="chip" style="background:#ff2f2f;color:#fff">✉ ${unreadCount(r)} yeni mesaj</span>`:''} ${r.source==='nc'?'<span class="chip nc-src">⚙ NC</span>':''}${cancelled?'<span class="chip iptal">❌ İptal</span>':''}<span class="chip dept">${esc(machineDept(r.tezgah))}</span>${r.escalated?'<span class="edited-tag" style="color:var(--red)">⤴ eskalasyon</span>':''}${r.edited?'<span class="edited-tag">↻ yeniden düzenlendi</span>':''}${msgCount(r)?`<span class="edited-tag" style="color:var(--blue)">💬 ${msgCount(r)}</span>`:''}</div>
        <div class="req-title">İş Emri ${esc(r.isemri)}${r.op?` <span style="font-size:13px;color:var(--ink-dim);font-weight:500">· ${esc(r.op)}</span>`:''}</div>
        <div class="req-meta"><span>Tezgah <b>${esc(r.tezgah)}</b></span><span>Gerekli <b>${fmtDT(gz(r))}</b></span>${r.stage<4&&!held&&!cancelled?`<span class="wait w${wl}">⏱ ${waitText(r)} bu adımda</span>`:''}</div>
      </div><div style="text-align:right"><span class="chip pri-${r.oncelik}">${r.oncelik}</span>${late?'<span class="chip late">Gecikti</span>':''}${held?'<span class="chip hold">Beklemede</span>':''}</div></div>
      ${stepperHTML(r)}
      ${held?`<div class="holdnote"><b>⏸ Beklemede —</b> ${esc(r.hold.note)}${holdWho(r)?`<div style="font-size:11px;opacity:.8;margin-top:3px">${holdWho(r)}</div>`:''}</div>`:''}
      ${cancelled?`<div class="holdnote" style="background:rgba(239,68,68,.08);border-color:rgba(239,68,68,.35);color:var(--red)"><b>❌ İptal edildi</b> — ${esc(r.iptal.by||'')} · ${fmtFull(r.iptal.ts)}${r.iptal.neden?': '+esc(r.iptal.neden):''}</div>`:''}
      ${r.reddedildi?`<div class="holdnote" style="background:rgba(255,138,76,.1);border-color:rgba(255,138,76,.4);color:#ff8a4c"><b>↩ Tezgahtan geri geldi</b> — yeniden hazırlanıyor${r.reddedildi.tools&&r.reddedildi.tools.length?' · Hatalı: '+esc(r.reddedildi.tools.join(', ')):''}</div>`:''}
      ${r.stage===4&&!(r.teslimTeyit&&r.teslimTeyit.onay)?'<div class="holdnote" style="background:rgba(255,176,32,.08);border-color:rgba(255,176,32,.3);color:var(--amber)"><b>⚠ Teslim teyidi bekleniyor</b> — takımları kontrol edip onaylayın.</div>':''}
      ${r.teslimTeyit&&r.teslimTeyit.onay?`<div class="holdnote" style="background:rgba(55,214,122,.07);border-color:rgba(55,214,122,.3);color:var(--green)"><b>✓ Teslim teyitli</b> — ${esc(r.teslimTeyit.alan)}</div>`:''}
    </div>`; }).join('');
}

/* ═══ M2 · EYLEM KUYRUĞU (telefon · Takımhane) ═══
   Ekran yalnızca eylem gerektiren talepleri gösterir; her kart ne yapılacağını
   cümleyle söyler ve butonu yanında durur. Yolunda gidenler tek satıra katlanır. */
var _eqOpen=false;
function eqToggle(){ _eqOpen=!_eqOpen; renderTakimhane(); }
var _eqIptOpen=false;
function eqIptalToggle(){ _eqIptOpen=!_eqIptOpen; renderTakimhane(); }
window.eqIptalToggle=eqIptalToggle;
function eqIptalCard(r){
  return '<div class="e iptal" onclick="openModal(\''+r.id+'\')">'
    + '<div class="e-l1"><span class="e-no">'+(r.isAparat?'⬡ APARAT':esc(r.isemri))+'</span>'
    +   '<span class="e-mac">'+esc(r.tezgah)+(r.op?' · '+esc(r.op):'')+'</span>'
    +   '<span class="e-t" style="color:var(--red)">İPTAL</span></div>'
    + '<div class="e-ask"><b style="color:var(--red)">Hazırlığı durdurun</b> — '+esc(iptalStageLbl(r))+' aşamasındayken iptal edildi.<br>'+iptalInfo(r)+'</div>'
    + '<div class="e-btns"><button class="e-b sec" onclick="event.stopPropagation();openModal(\''+r.id+'\')">Detay</button></div>'
    + '</div>';
}
function eqIptalRow(r){
  return '<div class="e-q-r" onclick="openModal(\''+r.id+'\')">'
    + '<span style="color:var(--red)">'+(r.isAparat?'APARAT':esc(r.isemri))+'</span>'
    + '<em>'+esc(r.tezgah)+(r.iptal.neden?' · '+esc(r.iptal.neden):'')+(r.iptal.by?' · '+esc(r.iptal.by):'')+'</em>'
    + '<u>'+fmtDT(r.iptal.ts)+'</u></div>';
}
function arsivIptal(){ try{ window._arDurum='iptal'; }catch(e){} switchRole('arsiv'); }
window.arsivIptal=arsivIptal;
window.eqToggle=eqToggle;

/* Bu talep şu an bir eylem bekliyor mu — bekliyorsa ne? */
function eqAction(r){
  if(isIptal(r)) return null;
  var tr=canToolroom()||isMaster();
  var pr=canCreate()||isMaster();
  var rc=canReceive()||isMaster();

  // Beklemeye alınmış → notu göster, çözüldüyse devam ettir
  if(isHeld(r) && tr){
    var hn=(r.hold&&r.hold.note)||'Stok eksik';
    return {kind:'hold', tone:'', tag:'BEKLEME', tagCol:'#a78bfa',
      ask:'Beklemede: '+esc(hn)+(holdWho(r)?'<div style="font-size:10.5px;opacity:.75;margin-top:2px">'+holdWho(r)+'</div>':''),
      btns:[{lbl:'▶ BEKLEMEYİ KALDIR', cls:'pri', fn:"toggleHold('"+r.id+"')"}]};
  }
  // Takımhaneden geri döndü → üretim düzeltecek
  if(r.reddedildi && pr){
    return {kind:'fix', tone:'', tag:'GERİ DÖNDÜ', tagCol:'#ff8a4c',
      ask:'Teslim reddedildi — talebi düzeltip yeniden gönderin.',
      btns:[{lbl:'↩ TALEBİ DÜZELT', cls:'pri', fn:"openModal('"+r.id+"')"}]};
  }
  // Boy alma / balans → tezgah tarafı QR ile alacak
  if(r.stage===3 && rc){
    return {kind:'take', tone:'act', tag:'BALANS', tagCol:'#2fd6b6',
      ask:'Takımlar hazır — tezgaha teslim alınacak.',
      btns:[{lbl:'📷 QR OKUT & TESLİM AL', cls:'pri', fn:"openQRTeslim('"+r.id+"')"}]};
  }
  // Gecikmiş ve hâlâ hazırlanıyor
  if(isLate(r) && r.stage<3){
    var wt=waitText(r);
    if(tr){
      return {kind:'late-tr', tone:'warn', tag:(wt?'−'+wt:'GECİKTİ'), tagCol:'#ff7070',
        ask:'Gecikti — bir sonraki aşamaya geçirilmeli.',
        btns:[{lbl:'▶ İLERLET', cls:'pri-w', fn:"advance('"+r.id+"')"}]};
    }
    return {kind:'late', tone:'warn', tag:(wt?'−'+wt:'GECİKTİ'), tagCol:'#ff7070',
      ask:'Gecikti, takımhaneden yanıt yok.',
      btns:[{lbl:'⏱ SÜRE SOR', cls:'pri-w', fn:"askEta('"+r.id+"')"}]};
  }
  // Takımhane: hazırlıkta olan iş — ilerlet
  if(tr && r.stage>=0 && r.stage<3){
    var NEXT=['ERP çıkışı yapılacak.','Takımlar tutucuya bağlanacak.','Boy alma / balans işaretlenecek.'];
    var NB=['▶ ERP ÇIKIŞI YAPILDI','▶ TAKIMLAR BAĞLANDI','▶ BOY ALMA / BALANS'];
    var SOON=r.gerekliZaman ? (new Date(r.gerekliZaman).getTime()-now()) : null;
    var urgent = r.oncelik!=='Normal' || (SOON!==null && SOON<24*3600000);
    if(!urgent) return null;                        // acil değilse kuyruğa girmez
    return {kind:'adv', tone:'', tag:(r.oncelik==='Kritik'?'KRİTİK':'ACİL'), tagCol:'#ffb020',
      ask:NEXT[r.stage]||'Bir sonraki aşamaya geçirilecek.',
      btns:[{lbl:NB[r.stage]||'▶ İLERLET', cls:'pri', fn:"advance('"+r.id+"')"}]};
  }
  return null;
}

/* Kuyruk kartı */
function eqCard(r,a){
  var un=unreadCount(r), ms=msgCount(r);
  var msgBtn = un
    ? '<button class="e-b sec unread" onclick="event.stopPropagation();openModal(\''+r.id+'\')">✉ '+un+'</button>'
    : (ms?'<button class="e-b sec" onclick="event.stopPropagation();openModal(\''+r.id+'\')">💬 '+ms+'</button>':'');
  var btns=a.btns.map(function(b){
    return '<button class="e-b '+b.cls+'" onclick="event.stopPropagation();'+b.fn+'">'+b.lbl+'</button>';
  }).join('');
  return '<div class="e '+(a.tone||'')+(un?' unread':'')+'" onclick="openModal(\''+r.id+'\')">'
    + '<div class="e-l1">'
    +   '<span class="e-no">'+(r.isAparat?'⬡ APARAT':esc(r.isemri))+'</span>'
    +   '<span class="e-mac">'+esc(r.tezgah)+(r.op?' · '+esc(r.op):'')+'</span>'
    +   '<span class="e-t" style="color:'+a.tagCol+'">'+a.tag+'</span>'
    + '</div>'
    + '<div class="e-ask">'+a.ask+'</div>'
    + '<div class="e-btns">'+btns+msgBtn+'</div>'
    + '</div>';
}

/* Yolunda giden talepler — katlanmış liste */
function eqQuietRow(r){
  var st=STAGES[r.stage]?STAGES[r.stage].short:'';
  var when='';
  if(r.gerekliZaman){
    var g=new Date(r.gerekliZaman), diff=g.getTime()-now();
    var p=function(n){ return String(n).padStart(2,'0'); };
    if(diff<0) when='geçti';
    else if(diff<24*3600000) when=p(g.getHours())+':'+p(g.getMinutes());
    else if(diff<48*3600000) when='yarın';
    else when=Math.ceil(diff/86400000)+' gün';
  }
  var un=unreadCount(r);
  return '<div class="e-q-r" onclick="openModal(\''+r.id+'\')">'
    + '<span>'+(r.isAparat?'APARAT':esc(r.isemri))+'</span>'
    + '<em>'+esc(r.tezgah)+' · '+esc(st.toLowerCase())+'</em>'
    + (un?'<b class="qm">✉ '+un+'</b>':'')
    + '<u>'+when+'</u></div>';
}

/* Telefonda Takımhane ekranı — Eylem Kuyruğu
   Anahtar: hazır olunduğunda EQ_MOBILE=true yapılır (veya Ayarlar'dan açılır). */
var EQ_MOBILE = false;
try{ if(safeStorage.get('eqMobile')==='1') EQ_MOBILE=true; }catch(e){}
function setEqMobile(on){ EQ_MOBILE=!!on; try{ safeStorage.set('eqMobile', on?'1':'0'); }catch(e){} renderAll(); }
window.setEqMobile=setEqMobile;
function renderTakimhaneMobile(){
  var host=document.getElementById('kanban'); if(!host) return;
  var reqs=store.reqs.filter(function(r){ return !isIptal(r) && deptVisible(r); });
  // v240: iptal edilenler — hazırlığı başlamış son iptaller üstte uyarı, son 7 gün altta liste
  var iptAll=store.reqs.filter(function(r){ return isIptal(r) && deptVisible(r) && (now()-(r.iptal.ts||0))<7*86400000; })
    .sort(function(a,b){ return (b.iptal.ts||0)-(a.iptal.ts||0); });
  var iptHot=iptAll.filter(function(r){ return recentlyCancelled(r) && iptalStarted(r); });

  // Eylem gerektirenler — öncelik: gecikmiş → hazır → diğer
  var queue=[];
  reqs.forEach(function(r){ var a=eqAction(r); if(a) queue.push({r:r,a:a}); });
  var W={'late':0,'late-tr':0,'take':1,'fix':2,'hold':3,'adv':4};
  queue.sort(function(x,y){
    var d=(W[x.a.kind]||9)-(W[y.a.kind]||9); if(d) return d;
    return (gz(x.r)||9e15)-(gz(y.r)||9e15);
  });

  // Kalanlar — yolunda gidenler (teslim edilmişler hariç)
  var qIds={}; queue.forEach(function(q){ qIds[q.r.id]=1; });
  var quiet=reqs.filter(function(r){ return !qIds[r.id] && r.stage<4; })
    .sort(function(a,b){ return (gz(a)||9e15)-(gz(b)||9e15); });
  var teslim=reqs.filter(function(r){ return r.stage===4; });

  var html='';
  if(iptHot.length){
    html+='<div class="e-head" style="color:var(--red)"><i style="background:var(--red);box-shadow:0 0 6px var(--red)"></i>İptal edildi<b>'+iptHot.length+' iş</b></div>';
    html+=iptHot.map(eqIptalCard).join('');
  }
  if(queue.length){
    html+='<div class="e-head"><i></i>Sana düşen<b>'+queue.length+' işlem</b></div>';
    html+=queue.map(function(q){ return eqCard(q.r,q.a); }).join('');
  } else {
    html+='<div class="e-done"><div class="e-done-ic">✓</div>'
      +'<div class="e-done-t">Bekleyen işlem yok</div>'
      +'<div class="e-done-s">'+(quiet.length?quiet.length+' talep yolunda gidiyor':'Açık talep bulunmuyor')+'</div></div>';
  }

  if(quiet.length){
    html+='<div class="e-quiet">'
      + '<div class="e-q-h" onclick="eqToggle()"><b>'+quiet.length+'</b>'
      +   '<span>talep yolunda — işlem gerekmiyor</span>'
      +   '<i>'+(_eqOpen?'▴':'▾')+'</i></div>'
      + (_eqOpen?quiet.map(eqQuietRow).join(''):'')
      + '</div>';
  }
  if(teslim.length){
    html+='<div class="e-quiet" style="margin-top:8px">'
      + '<div class="e-q-h" onclick="switchRole(\'arsiv\')"><b>'+teslim.length+'</b>'
      +   '<span>teslim edildi</span><i>›</i></div></div>';
  }
  if(iptAll.length){
    html+='<div class="e-quiet e-qx" style="margin-top:8px">'
      + '<div class="e-q-h" onclick="eqIptalToggle()"><b style="color:var(--red)">'+iptAll.length+'</b>'
      +   '<span>❌ iptal edildi · son 7 gün</span><i>'+(_eqIptOpen?'▴':'▾')+'</i></div>'
      + (_eqIptOpen?iptAll.map(eqIptalRow).join('')+'<div class="e-q-r" onclick="arsivIptal()" style="justify-content:center"><em style="flex:0;color:var(--teal);font-weight:700">Daha eskiler → Arşiv</em></div>':'')
      + '</div>';
  }
  host.innerHTML='<div class="eq">'+html+'</div>';
}
window.renderTakimhaneMobile=renderTakimhaneMobile;

function renderTakimhane(){
  buildFilters();
  document.getElementById('clearAll').style.display=isMaster()?'flex':'none';
  document.getElementById('seedBtn').style.display=isMaster()?'flex':'none';
  const q=document.getElementById('flt_search').value.toLowerCase();
  const bf=document.getElementById('flt_bolum').value, mf=document.getElementById('flt_tezgah').value, pf=document.getElementById('flt_oncelik').value, kf=document.getElementById('flt_kaynak').value;
  const filtered=store.reqs.filter(r=>{
    if(bf&&machineDept(r.tezgah)!==bf) return false;
    if(mf&&r.tezgah!==mf) return false;
    if(pf&&r.oncelik!==pf) return false;
    if(kf==='nc'&&r.source!=='nc') return false;
    if(kf==='uretim'&&r.source==='nc') return false;
    if(q&&!(`${r.id} ${r.isemri} ${r.tezgah} ${r.op}`.toLowerCase().includes(q))) return false;
    return true;
  });
  const s={acil:filtered.filter(r=>r.stage<4&&r.oncelik!=='Normal'&&!isIptal(r)).length, aktif:filtered.filter(r=>r.stage>0&&r.stage<4&&!isHeld(r)&&!isIptal(r)).length, bek:filtered.filter(r=>isHeld(r)&&!isIptal(r)).length, hazir:filtered.filter(r=>r.stage===3&&!isIptal(r)).length, teslim:filtered.filter(r=>r.stage===4&&!isIptal(r)).length, iptal:filtered.filter(isIptal).length};
  const AT=f=>tkFilter===f?' active':'';
  document.getElementById('statsT').innerHTML=
    `<div class="stat s-acil clickable${AT('acil')}" onclick="setTkFilter('acil')"><div class="n">${s.acil}</div><div class="l">Acil/Kritik</div></div>
     <div class="stat s-aktif"><div class="n">${s.aktif}</div><div class="l">Hazırlanıyor</div></div>
     <div class="stat s-bek clickable${AT('bek')}" onclick="setTkFilter('bek')"><div class="n">${s.bek}</div><div class="l">Beklemede</div></div>
     <div class="stat s-hazir clickable${AT('hazir')}" onclick="setTkFilter('hazir')"><div class="n">${s.hazir}</div><div class="l">Boy Alma / Balans</div></div>
     <div class="stat s-teslim clickable${AT('teslim')}" onclick="setTkFilter('teslim')"><div class="n">${s.teslim}</div><div class="l">Teslim Edildi</div></div>
     <div class="stat s-acil clickable${AT('iptal')}" style="background:rgba(239,68,68,.08)" onclick="setTkFilter('iptal')"><div class="n" style="color:var(--red)">${s.iptal}</div><div class="l">İptal Edilen</div></div>`;
  const FILT_TK={acil:r=>r.stage<4&&r.oncelik!=='Normal'&&!isIptal(r), bek:r=>isHeld(r)&&!isIptal(r), hazir:r=>r.stage===3&&!isIptal(r), teslim:r=>r.stage===4&&!isIptal(r), iptal:r=>isIptal(r)};
  const filteredVis=tkFilter?filtered.filter(FILT_TK[tkFilter]):filtered.filter(r=>!isIptal(r)||recentlyCancelled(r));   // v240: iptal edilen iş son 24 saat (otomatik arşiv süresi) panoda kırmızı kalır
  // Telefonda kanban yerine eylem kuyruğu
  if(isMob() && EQ_MOBILE){ renderTakimhaneMobile(); return; }
  const kb=document.getElementById('kanban');
  const MAX_TESLIM=10;
  kb.innerHTML=STAGES.map((st,i)=>{
    // Her sütun kendi içinde sıralama
    const colSortKey='tkColSort_'+i;
    const colSort=window[colSortKey]||'oncelik';
    let items=sortReqs(filteredVis.filter(r=>r.stage===i && (i!==4||delivInRange(r))), colSort);
    let extra='';
    if(i===4&&items.length>MAX_TESLIM){
      const hidden=items.length-MAX_TESLIM;
      items=items.slice(0,MAX_TESLIM);
      extra=`<div style="text-align:center;padding:10px 0;font-size:12px;color:var(--ink-dim);border-top:1px solid var(--line);margin-top:6px">
        <span style="color:var(--teal);cursor:pointer;font-weight:600" onclick="switchRole('arsiv')">+${hidden} talep daha → Arşivde Görüntüle</span></div>`;
    }
    const sortOpts=[
      {v:'oncelik',l:'Öncelik'},
      {v:'stageTarih',l:'Sekme Tarihi'},
      {v:'tarih',l:'Açılma Tarihi'},
      {v:'zaman',l:'Gerekli Zaman'},
      {v:'bekleme',l:'Bekleme'}
    ];
    const sortDropdown=`<select class="col-sort" onchange="window['tkColSort_${i}']=this.value;renderTakimhane()" onclick="event.stopPropagation()">${sortOpts.map(o=>`<option value="${o.v}"${o.v===colSort?' selected':''}>↕ ${o.l}</option>`).join('')}</select>`;
    return `<div class="col">
      <div class="col-h" style="background:linear-gradient(180deg,var(--bg2),transparent)">
        <span class="cdot" style="background:${st.color};box-shadow:0 0 8px ${st.color}"></span>
        <h3 style="flex:1">${st.label}</h3>
        <span class="cnt" style="margin-right:6px">${i===4?filtered.filter(r=>r.stage===4&&!isIptal(r)&&delivInRange(r)).length:filtered.filter(r=>r.stage===i&&!isIptal(r)).length}</span>
        ${sortDropdown}
      </div>
      ${i===4?delivBarHTML():''}
      <div class="col-body">${items.map(r=>kcardHTML(r,i)).join('')||`<div style="text-align:center;color:var(--ink-mut);font-size:12px;padding:14px 0">—</div>`}${extra}</div>
    </div>`;
  }).join('');
}

function isMob(){ return window.innerWidth<=600; }
function _unsyncWrap(r,html){ var t=_unsyncTag(r); if(!t) return html; var k=html.lastIndexOf('</div>'); return k>0?html.slice(0,k)+t+html.slice(k):html+t; }
function _olcMobTag(r){ var k=r.olcumKarar; if(k&&k.durum) return '<div class="olc-mob '+(k.durum==='hazir'?'ok':'no')+'">📏 '+(k.durum==='hazir'?'Ölçüm hazır':'Ölçüm gerekmiyor')+'</div>'; if((r.stage||0)===1&&!isIptal(r)) return '<div class="olc-mob wait">📏 Ölçüm kararı bekleniyor</div>'; return ''; }
function kcardMobHTML(r,i,opts){
  var late=isLate(r),held=isHeld(r),cancelled=isIptal(r),reddedildi=!!r.reddedildi;
  var st=Math.max(0,Math.min(4,r.stage||0));
  var SC=['#4ea3ff','#ffb020','#a78bfa','#22c2a6','#37d67a'];
  var SL=['Talep Açıldı','ERP Çıkışı','Takım Bağlama','Boy Alma / Balans','Teslim Edildi'];
  var accent=SC[st], bdTxt='', bdCls='';
  if(cancelled){ accent='#ff5a5a'; bdTxt='İPTAL'; bdCls='v4r'; }
  else if(reddedildi){ accent='#ff8a4c'; bdTxt='GERİ DÖNDÜ'; bdCls='v4o'; }
  else if(held){ accent='#a78bfa'; bdTxt='⏸ BEKLEMEDE'; bdCls='v4p'; }
  else if(late){ accent='#ff5a5a'; bdTxt='GECİKTİ '+(waitText(r)||''); bdCls='v4r'; }
  else if(r.oncelik==='Kritik'){ accent='#ff5a5a'; bdTxt='KRİTİK'; bdCls='v4r'; }
  else if(r.oncelik==='Acil'){ accent='#ff7900'; bdTxt='ACİL'; bdCls='v4a'; }
  else if(st===3){ bdTxt='BALANS'; bdCls='v4g'; }
  var msgs=msgCount(r), unread=unreadCount(r), fotoN=(Array.isArray(r.fotolar)?r.fotolar.length:0);
  var acts=(opts&&opts.noBtns)?'':mobCardActions(r,{late:late,held:held,cancelled:cancelled,reddedildi:reddedildi});
  var actsInner=acts?acts.replace('<div class="mk-acts">','').slice(0,-6):'';
  var right=unread?('<span class="v4m v4mu">✉ '+unread+'</span>'):(msgs?('<span class="v4m">💬 '+msgs+'</span>'):'');
  var tl='';
  if(!held&&!cancelled&&st<4&&r.gerekliZaman&&!late){ var ms=new Date(r.gerekliZaman).getTime()-Date.now();
    if(isFinite(ms)&&ms>0){ var h=Math.floor(ms/3600000); tl='⏱ '+(h>=24?Math.floor(h/24)+' g kaldı':h+' sa kaldı'); } }
  if(!right&&tl) right='<span class="v4tl">'+tl+'</span>';
  var tools=(r.tools||[]).length;
  var sub=esc(r.tezgah||'')+(r.op?' · '+esc(r.op):'')+(tools?' · '+tools+' takım':'')+(fotoN?' · 📷 '+fotoN:'');
  var hold=(held&&r.hold)?('<div class="v4h">'+esc(r.hold.note||'')+(typeof holdWho==='function'&&holdWho(r)?'<br><span>'+holdWho(r)+'</span>':'')+'</div>'):'';
  var pct=Math.round((st+1)/5*100);
  var bar=(cancelled||held)?'':('<div class="v4bar"><div><i style="width:'+pct+'%;background:linear-gradient(90deg,'+accent+','+accent+'cc)"></i></div><span style="color:'+accent+'">'+SL[st]+' · '+(st+1)+'/5</span></div>');
  return '<div class="v4k'+(unread?' v4un':'')+(cancelled?' v4x':'')+(late&&!held?' v4late':'')+(st===3&&!held?' v4rdy':'')+'" onclick="openModal(\''+r.id+'\')">'
    +'<i class="v4ac" style="background:'+accent+'"></i><div class="v4in">'
    +'<div class="v4t"><b class="v4no">'+(r.isAparat?'⬡ Aparat':esc(r.isemri))+'</b>'+(bdTxt?'<span class="v4bd '+bdCls+'">'+bdTxt+'</span>':'')+'<span class="v4rt">'+right+'</span></div>'
    +'<div class="v4s">'+sub+'</div>'+hold+_olcMobTag(r)+bar
    +(acts?'<div class="v4act">'+actsInner+'</div>':'')+'</div></div>';
}
/* Karta göre gösterilecek eylemler — B3: her aşamanın kendi işi */
function mobCardActions(r,s){
  if(s.cancelled||s.held) return '';
  const stop='event.stopPropagation();';
  const rows=[];
  // Boy alma / balans → QR ile teslim al
  if(r.stage===3 && (canReceive()||isMaster())){
    rows.push('<button class="mka mka-go" onclick="'+stop+'openQRTeslim(\''+r.id+'\')">📷 QR OKUT &amp; TESLİM AL</button>');
  }
  // Geciken talep → mesaj + süre sor
  else if(s.late && r.stage<3){
    const n=msgCount(r);
    rows.push('<div class="mka-row">'
      + '<button class="mka mka-nt" onclick="'+stop+'openModal(\''+r.id+'\')">💬 '+(n?'Mesajları Aç':'Mesaj Yaz')+'</button>'
      + '<button class="mka mka-warn" onclick="'+stop+'askEta(\''+r.id+'\')">⏱ Süre Sor</button>'
      + '</div>');
  }
  // Takımhaneden geri gelen → düzeltip tekrar gönder
  else if(s.reddedildi && (canCreate()||isMaster())){
    rows.push('<button class="mka mka-nt" onclick="'+stop+'openModal(\''+r.id+'\')">↩ Talebi Düzelt</button>');
  }
  return rows.length?'<div class="mk-acts">'+rows.join('')+'</div>':'';
}
/* Tek dokunuşla takımhaneye süre sorusu gönderir */
function askEta(id){
  const r=store.reqs.find(x=>x.id===id); if(!r) return;
  if(!currentUser){ notify('Giriş gerekli','','err'); return; }
  const wt=(typeof waitText==='function')?waitText(r):'';
  const text='⏱ Süre sorusu: Bu talep '+(wt||'gecikti')+'. Ne zaman hazır olur?';
  if(!r.mesajlar) r.mesajlar=[];
  r.mesajlar.push({by:userName(currentUser), sicil:currentUser.sicil, rol:roleOf(currentUser), ts:now(), text});
  r._upd=now(); save();
  try{ notifyMsgTargets(r,text); }catch(e){}
  logAudit('Süre soruldu', r.id, r.id);
  notify('Soru gönderildi','Takımhaneye süre sorusu iletildi','ok');
  renderAll();
}
window.askEta=askEta;
function _unsyncTag(r){ return isUnsynced(r)?'<div style="margin-top:6px;display:flex;align-items:center;gap:6px;padding:5px 8px;border-radius:7px;background:rgba(255,176,32,.12);border:1px solid rgba(255,176,32,.4);font:700 10.5px var(--body);color:var(--amber)">⏳ Sunucuya gönderiliyor… <span onclick="event.stopPropagation();serverSave()" style="margin-left:auto;text-decoration:underline;cursor:pointer">tekrar dene</span></div>':''; }
window._unsyncTag=_unsyncTag;
function kcardHTML(r,i,opts){ if(isMob()) return _unsyncWrap(r, kcardMobHTML(r,i,opts)); const late=isLate(r),held=isHeld(r),cancelled=isIptal(r); const erpDone=(r.tools||[]).filter(t=>t.erp).length; const wl=held?0:waitLevel(r);
  // Bölüm takibi gibi salt izleme ekranlarında ilerletme butonu gösterilmez
  const showBtns=!(opts&&opts.noBtns) && (canToolroom()||isMaster());
  return `<div class="kcard p-${r.oncelik} ${r.source==='nc'?'nc-card':''} ${late?'gecikti':''} ${held?'hold':''} ${r.reddedildi?'reddedildi':''} ${cancelled?'iptal':''} ${unreadCount(r)?'unread':''}" onclick="openModal('${r.id}')">
    <div class="kid">${r.id} <span class="chip pri-${r.oncelik}" style="margin-left:4px">${r.oncelik}</span>${r.source==='nc'?'<span class="chip nc-src">⚙ NC</span>':''}${cancelled?'<span class="chip iptal">❌ İptal</span>':''}${held?'<span class="chip hold">Beklemede</span>':''}${r.reddedildi?'<span class="chip reddet">↩ Geri Geldi</span>':''}${r.escalated?'<span class="edited-tag" style="color:var(--red)">⤴</span>':''}${msgCount(r)?`<span class="msg-badge" title="${msgCount(r)} mesaj">💬<b>${msgCount(r)}</b></span>`:''}${r.edited?'<span class="edited-tag">↻</span>':''}</div>
    <div class="ktitle">${r.isAparat?'🔧 Aparat':'İş Emri '+esc(r.isemri)}</div>
    <div class="kmeta">${r.op?`<span>Op: <span class="mono">${esc(r.op)}</span></span>`:''}<span>${esc(machineDept(r.tezgah))} · <span class="mono">${esc(r.tezgah)}</span></span></div>
    <div class="ktools">${(Array.isArray(r.fotolar)&&r.fotolar.length)?`<span style="color:#4ea3ff;font-weight:700">📷 ${r.fotolar.length}</span> · `:''}🔧 ${(r.tools||[]).length} takım${i===1?` · ERP ${erpDone}/${(r.tools||[]).length}`:''}${(r.fixtur||[]).length?` · 🗜 ${r.fixtur.length} fikstür`:''}</div>
    <div class="ktime ${late?'late':''}">⏱ Gerekli: ${fmtDT(gz(r))}${late?' (GECİKTİ)':''}</div>
    ${i<4&&!held&&!cancelled?`<div style="margin-top:7px"><span class="wait w${wl}">⏱ ${waitText(r)} bu adımda${wl>=2?(wl>=3?' — ACİL!':' — gecikiyor'):''}</span></div>`:''}
    ${held?`<div class="kminihold">⏸ ${esc(r.hold.note)}${holdWho(r)?`<div style="font-size:10px;opacity:.8;margin-top:2px">${holdWho(r)}</div>`:''}</div>`:''}
    ${r.reddedildi?`<div class="kminireddet">↩ Tezgahtan geri geldi — yeniden hazırla${r.reddedildi.tools&&r.reddedildi.tools.length?': '+esc(r.reddedildi.tools.join(', ')):''}</div>`:''}
    ${cancelled?`<div class="kminiiptal">❌ <b>İptal edildi</b>${iptalStarted(r)?' — hazırlığı durdurun':''}<div style="font-size:10.5px;opacity:.9;margin-top:2px">${iptalInfo(r)}${r.iptal&&typeof r.iptal.stageAt==='number'?' · aşama: '+esc(iptalStageLbl(r)):''}</div></div>`:''}
    ${i===4?`<div class="ktime" style="margin-top:6px;color:${r.teslimTeyit&&r.teslimTeyit.onay?'var(--green)':'var(--amber)'}">${r.teslimTeyit&&r.teslimTeyit.onay?'✓ Teslim teyitli':'⚠ Teyit bekliyor'}</div>`:''}
    ${olcumBox(r,showBtns&&i===1)}${(i<4&&!cancelled&&showBtns)?`<div class="kbtns">
        <button class="kadv" ${held?'disabled':''} onclick="event.stopPropagation();advance('${r.id}')">${held?'Beklemede':ADVANCE_LABELS[i]+' →'}</button>
        <button class="khold ${held?'active':''}" title="${held?'Beklemeden çıkar':'Stok eksik · beklet'}" onclick="event.stopPropagation();toggleHold('${r.id}',false)">${held?'▶':'⏸'}</button>
      </div>`:''}
    ${(i>=4&&!cancelled&&(r.history||[]).length)?`<div class="ktime" style="color:var(--green);margin-top:8px">✓ Tamamlandı · ${fmtDT(r.history[r.history.length-1].ts)}${r.hazirAdet?' · '+r.hazirAdet+' takım':''}</div>`:''}
    ${(i<4&&!cancelled&&!showBtns)?`<div class="kstage-badge" style="border-color:${STAGES[i].color};color:${STAGES[i].color}">${STAGES[i].label}</div>`:''}
  </div>`; }

/* Bölüm takibinde seçili tezgah — talepler ona göre süzülür */
var _mchSel='';
function mchPick(m){ _mchSel=(_mchSel===m?'':m); renderBolumler(); }
window.mchPick=mchPick;
/* Bölüm takibi: bugün (vardiya günü 07:15'te başlar) teslim edilen iş ve takım */
function _bdToday(list){ var today=kpiShiftDay(Date.now()), n=0, t=0;
  (list||[]).forEach(function(r){ if(r.stage!==4) return; var ts=(typeof deliveredTs==='function'&&deliveredTs(r))||r._upd; if(ts&&kpiShiftDay(ts)===today){ n++; t+=kpiTools(r); } });
  return {n:n,t:t}; }
function renderBolumler(){
  const isNC=roleOf(currentUser)==='nc';
  const nb=document.getElementById('bolNcBanner'); if(nb){nb.style.display=isNC?'flex':'none';nb.textContent=t('lbl.nc_banner');}
  const ksel=document.getElementById('bol_kaynak'); if(ksel&&isNC) ksel.value='nc';
  const kf=(ksel&&ksel.value)||'';
  const allReqs=visibleReqs().filter(r=>{ if(kf==='nc') return r.source==='nc'; if(kf==='uretim') return r.source!=='nc'; return true; });
  const reqsOpen=allReqs.filter(r=>r.stage<4);
  const s={acik:reqsOpen.length, bek:allReqs.filter(r=>isHeld(r)).length, gec:allReqs.filter(r=>isLate(r)).length, tes:allReqs.filter(r=>r.stage===4).length};
  document.getElementById('statsB').innerHTML=
    `<div class="stat s-aktif"><div class="n">${s.acik}</div><div class="l">Açık Talep</div></div>
     <div class="stat s-bek"><div class="n">${s.bek}</div><div class="l">Beklemede</div></div>
     <div class="stat s-acil"><div class="n">${s.gec}</div><div class="l">Geciken</div></div>
     <div class="stat s-teslim"><div class="n">${s.tes}</div><div class="l">Teslim Edildi</div></div>`;
  const wrap=document.getElementById('deptList');
  let deps=store.config.departments; if(deptScoped()) deps=deps.filter(d=>isMyDept(d.name));
  (function(){ var all=allReqs.filter(r=>deps.some(d=>d.machines.includes(r.tezgah))), o=all.filter(r=>r.stage<4), td=_bdToday(all);
    var el=document.getElementById('bolOzet'); if(!el){ el=document.createElement('div'); el.id='bolOzet'; wrap.parentNode.insertBefore(el,wrap); }
    el.className='bol-oz';
    el.innerHTML='<div><b>'+o.length+'</b><span>açık iş</span></div><div class="r"><b>'+o.filter(isLate).length+'</b><span>geciken</span></div><div class="p"><b>'+o.filter(isHeld).length+'</b><span>beklemede</span></div><div class="g"><b>'+td.n+'</b><span>bugün teslim (iş)</span></div><div class="g"><b>'+td.t+'</b><span>bugün hazırlanan takım</span></div>'; })();
  wrap.innerHTML=deps.map(d=>{
    const dr=allReqs.filter(r=>d.machines.includes(r.tezgah));
    const bek=dr.filter(r=>isHeld(r)), gec=dr.filter(r=>isLate(r)), tes=dr.filter(r=>r.stage===4);
    // Bir tezgah seçildiyse liste yalnızca onu gösterir
    const open=dr.filter(r=>r.stage<4 && (!_mchSel || r.tezgah===_mchSel));
    // Tezgah kartları — dokununca o tezgahın talepleri süzülür
    const machineChips=d.machines.map(m=>{
      const mr=allReqs.filter(r=>r.tezgah===m&&r.stage<4);
      const c=mr.length;
      const gecikti=mr.filter(r=>isLate(r)).length;
      const bekliyor=mr.filter(r=>isHeld(r)).length;
      const sel=_mchSel===m;
      // En kritik durum kartın rengini belirler
      let col='', bg='', bd='';
      if(gecikti){ col='var(--red)'; bg='rgba(255,90,90,.1)'; bd='rgba(255,90,90,.38)'; }
      else if(bekliyor){ col='var(--purple)'; bg='rgba(167,139,250,.09)'; bd='rgba(167,139,250,.34)'; }
      else if(c){ col='var(--amber)'; bg='rgba(255,176,32,.08)'; bd='rgba(255,176,32,.3)'; }
      return `<div class="mch${c?' has':''}${sel?' sel':''}" onclick="event.stopPropagation();mchPick('${esc(m)}')"${c?` style="background:${bg};border-color:${bd}"`:''}>
        <span class="mn">${esc(m)}</span>
        <span class="mc ${c?'':'zero'}"${c?` style="color:${col}"`:''}>${c} açık</span>
        ${gecikti?`<span class="mflag" style="background:var(--red)">${gecikti}</span>`:''}
        ${bekliyor?`<span class="mflag" style="background:var(--purple)">⏸</span>`:''}
      </div>`;
    }).join('') || `<span style="color:var(--ink-mut);font-size:12px">Bu bölümde tezgah tanımlı değil — Ayarlar → Excel'den ekleyin.</span>`;
    const reqRows=open.sort((a,b)=>{const o={Kritik:0,Acil:1,Normal:2};return (o[a.oncelik]-o[b.oncelik])||(gz(a)-gz(b));}).map(r=>{ const wl=isHeld(r)?0:waitLevel(r); return `
      <div class="dreq" onclick="openModal('${r.id}')">
        <span class="did">${r.id}</span>
        <span class="dt">İş Emri ${esc(r.isemri)}${r.op?` <span style="color:var(--ink-mut);font-weight:500">· ${esc(r.op)}</span>`:''} ${isHeld(r)?'<span class="chip hold">Bekl.</span>':''}${isLate(r)?'<span class="chip late">Gec.</span>':''}</span>
        <span class="dm">${esc(r.tezgah)}</span>
        ${!isHeld(r)?`<span class="wait w${wl}">⏱ ${waitText(r)}</span>`:''}
        <span class="dstage" style="border-color:${STAGES[r.stage].color};color:${STAGES[r.stage].color}">${STAGES[r.stage].short}</span>
      </div>`; }).join('') || `<div style="color:var(--ink-mut);font-size:12.5px;padding:4px 2px">Açık talep yok.</div>`;
    return `<div class="dept">
      <div class="dept-h">
        <div><div class="dname">${esc(d.name)}</div><div class="dsub">${d.machines.length} tezgah</div></div>
        <div class="dept-chips">
          <div class="dchip c-acik" title="Henüz teslim edilmemiş talep"><span class="dn">${open.length}</span> açık iş</div>
          <div class="dchip c-gec" title="Gerekli zamanı geçmiş, teslim edilmemiş"><span class="dn">${gec.length}</span> geciken</div>
          <div class="dchip c-bek" title="Stok/eksik nedeniyle bekletilen"><span class="dn">${bek.length}</span> beklemede</div>
          <div class="dchip c-tes" title="Bugün (07:15'ten beri) teslim edilen iş ve hazırlanan takım"><span class="dn">${_bdToday(dr).n}</span> bugün teslim · <b>${_bdToday(dr).t}</b> takım</div>
        </div>
      </div>
      <div class="dept-body"><div class="mch-row">${machineChips}</div>${(_mchSel&&d.machines.includes(_mchSel))?`<div class="mch-sel-note">Tezgah <b>${esc(_mchSel)}</b> süzülüyor · <span onclick="event.stopPropagation();mchPick('')">tümünü göster</span></div>`:''}${reqRows}</div>
    </div>`;
  }).join('');
}

function emptyHTML(msg){ return `<div class="empty"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg><div>${msg}</div></div>`; }

/* ═══════════ TALEP FOTOĞRAFI ═══════════
   Telefon kamerasından çekilen foto tarayıcıda 1024 px / JPEG %60 seviyesine
   küçültülür (4 MB → ~90 KB), sonra ayrı olarak sunucuya yüklenir.
   Talep kaydında yalnızca dosya adı tutulur; JSON eşitleme hafif kalır. */
const PHOTO_MAX_PX = 1024;
const PHOTO_QUALITY = 0.6;
const PHOTO_MAX_PER_REQ = 3;

/* Foto sayısını ve listesini güvenle döndür */
function reqPhotos(r){ return (r && Array.isArray(r.fotolar)) ? r.fotolar : []; }
/* <img src> başlık gönderemediği için kimlik jetonu adrese eklenir */
function photoUrl(name){
  var u='api/photo/'+encodeURIComponent(name);
  if(SERVER_MODE && authToken) u+='?t='+encodeURIComponent(authToken);
  return u;
}

/* Dosyayı küçültüp data-url döndürür */
function shrinkImage(file){
  return new Promise((resolve,reject)=>{
    const rd=new FileReader();
    rd.onerror=()=>reject(new Error('Dosya okunamadı'));
    rd.onload=()=>{
      const img=new Image();
      img.onerror=()=>reject(new Error('Görsel açılamadı'));
      img.onload=()=>{
        try{
          let w=img.naturalWidth, hh=img.naturalHeight;
          const sc=Math.min(1, PHOTO_MAX_PX/Math.max(w,hh));
          w=Math.round(w*sc); hh=Math.round(hh*sc);
          const c=document.createElement('canvas'); c.width=w; c.height=hh;
          const cx=c.getContext('2d');
          cx.imageSmoothingEnabled=true; cx.imageSmoothingQuality='high';
          cx.fillStyle='#fff'; cx.fillRect(0,0,w,hh);
          cx.drawImage(img,0,0,w,hh);
          resolve(c.toDataURL('image/jpeg', PHOTO_QUALITY));
        }catch(e){ reject(e); }
      };
      img.src=rd.result;
    };
    rd.readAsDataURL(file);
  });
}

/* Talebe foto ekle (input onchange'den çağrılır) */
async function addReqPhoto(input, reqId){
  const files=Array.from(input.files||[]); input.value='';
  if(!files.length) return;
  const r=reqId?normalizeReq(store.reqs.find(x=>x.id===reqId)):null;
  if(reqId && !r){ notify('Bulunamadı','Talep kaydı yok','err'); return; }
  const mevcut=r?reqPhotos(r).length:pendingPhotos.length;
  if(mevcut+files.length>PHOTO_MAX_PER_REQ){
    notify('Sınır', 'Bir talebe en fazla '+PHOTO_MAX_PER_REQ+' fotoğraf eklenebilir','err'); return;
  }
  notify('Fotoğraf hazırlanıyor','Küçültülüyor…','ok');
  for(const f of files){
    if(!/^image\//.test(f.type)){ notify('Desteklenmiyor','Yalnızca fotoğraf eklenebilir','err'); continue; }
    try{
      const data=await shrinkImage(f);
      if(!SERVER_MODE || !authToken){
        // Yerel/çevrimdışı: talebin içinde küçük data-url olarak tut
        if(r){ r.fotolar=reqPhotos(r).concat([{local:data, ts:now(), by:currentUser?userName(currentUser):''}]); r._upd=now(); save(); openModal(r.id); }
        else { pendingPhotos.push({local:data}); renderPendingPhotos(); }
        continue;
      }
      const resp=await fetch('api/photo',{method:'POST',headers:getAuthHeaders(),
        body:JSON.stringify({reqId:reqId||'yeni', data})});
      const d=await resp.json();
      if(!resp.ok || !d.ok){ notify('Yüklenemedi', d.error||'Sunucu hatası','err'); continue; }
      if(r){
        r.fotolar=reqPhotos(r).concat([{name:d.name, ts:now(), by:currentUser?userName(currentUser):''}]);
        r._upd=now(); save(); openModal(r.id);
      } else {
        pendingPhotos.push({name:d.name}); renderPendingPhotos();
      }
      notify('Fotoğraf eklendi', Math.round((d.size||0)/1024)+' KB','ok');
    }catch(e){ notify('Hata', e.message||'Fotoğraf işlenemedi','err'); }
  }
}
window.addReqPhoto=addReqPhoto;

/* Yeni talep formunda henüz kaydedilmemiş fotolar */
let pendingPhotos=[];
function renderPendingPhotos(){
  const box=document.getElementById('photoPreview'); if(!box) return;
  if(!pendingPhotos.length){ box.innerHTML=''; return; }
  box.innerHTML=pendingPhotos.map((p,i)=>{
    const src=p.local||photoUrl(p.name);
    return '<div style="position:relative;width:62px;height:62px;border-radius:9px;overflow:hidden;border:1px solid var(--line2);flex-shrink:0">'
      +'<img src="'+src+'" style="width:100%;height:100%;object-fit:cover;display:block" onclick="openPhotoFull(\''+String(src).replace(/'/g,"")+'\')">'
      +'<button type="button" onclick="removePendingPhoto('+i+')" style="position:absolute;top:2px;right:2px;width:19px;height:19px;border-radius:50%;border:0;background:rgba(0,0,0,.65);color:#fff;font-size:12px;line-height:1;cursor:pointer;padding:0">×</button>'
      +'</div>';
  }).join('');
}
function removePendingPhoto(i){
  const p=pendingPhotos[i];
  if(p && p.name && SERVER_MODE && authToken){
    fetch('api/photo/delete',{method:'POST',headers:getAuthHeaders(),body:JSON.stringify({name:p.name})}).catch(()=>{});
  }
  pendingPhotos.splice(i,1); renderPendingPhotos();
}
window.renderPendingPhotos=renderPendingPhotos; window.removePendingPhoto=removePendingPhoto;

/* Talepten foto sil */
function deleteReqPhoto(reqId, idx){
  const r=normalizeReq(store.reqs.find(x=>x.id===reqId)); if(!r) return;
  const list=reqPhotos(r); const p=list[idx]; if(!p) return;
  if(!confirm('Bu fotoğraf silinsin mi?')) return;
  if(p.name && SERVER_MODE && authToken){
    fetch('api/photo/delete',{method:'POST',headers:getAuthHeaders(),body:JSON.stringify({name:p.name})}).catch(()=>{});
  }
  r.fotolar=list.filter((_,k)=>k!==idx); r._upd=now(); save(); openModal(reqId);
}
window.deleteReqPhoto=deleteReqPhoto;

/* Tam ekran görüntüleme — telefonda yakınlaştırılabilir */
function openPhotoFull(src){
  let ov=document.getElementById('photoFullOv');
  if(ov) ov.remove();
  ov=document.createElement('div'); ov.id='photoFullOv';
  ov.style.cssText='position:fixed;inset:0;z-index:99998;background:rgba(0,0,0,.94);display:flex;align-items:center;justify-content:center;padding:12px;overflow:auto;-webkit-overflow-scrolling:touch';
  ov.innerHTML='<img src="'+src+'" style="max-width:100%;max-height:100%;object-fit:contain;border-radius:8px">'
    +'<button onclick="document.getElementById(\'photoFullOv\').remove()" style="position:fixed;top:calc(12px + env(safe-area-inset-top,0px));right:14px;width:40px;height:40px;border-radius:50%;border:0;background:rgba(255,255,255,.16);color:#fff;font-size:22px;line-height:1;cursor:pointer;backdrop-filter:blur(4px)">×</button>';
  ov.onclick=e=>{ if(e.target===ov) ov.remove(); };
  document.body.appendChild(ov);
}
window.openPhotoFull=openPhotoFull;

/* Fotoğraf şeridi (modal içinde) */
function photoStripHTML(r, canEdit){
  const list=reqPhotos(r);
  const thumbs=list.map((p,i)=>{
    const src=p.local||photoUrl(p.name);
    return '<div style="position:relative;width:74px;height:74px;border-radius:10px;overflow:hidden;border:1px solid var(--line2);flex-shrink:0;cursor:pointer">'
      +'<img src="'+src+'" loading="lazy" style="width:100%;height:100%;object-fit:cover;display:block" onclick="openPhotoFull(\''+String(src).replace(/'/g,"")+'\')">'
      +(canEdit?'<button onclick="event.stopPropagation();deleteReqPhoto(\''+r.id+'\','+i+')" style="position:absolute;top:3px;right:3px;width:20px;height:20px;border-radius:50%;border:0;background:rgba(0,0,0,.7);color:#fff;font-size:12px;line-height:1;cursor:pointer;padding:0">×</button>':'')
      +'</div>';
  }).join('');
  const addBtn=(canEdit && list.length<PHOTO_MAX_PER_REQ)
    ? '<label style="width:74px;height:74px;border-radius:10px;border:1px dashed var(--line2);display:grid;place-items:center;cursor:pointer;flex-shrink:0;background:var(--bg2)">'
      +'<div style="text-align:center;color:var(--ink-mut)"><div style="font-size:19px;line-height:1">📷</div><div style="font-size:9px;margin-top:3px;font-weight:600">EKLE</div></div>'
      +'<input type="file" accept="image/*" capture="environment" multiple style="display:none" onchange="addReqPhoto(this,\''+r.id+'\')"></label>'
    : '';
  if(!thumbs && !addBtn) return '';
  return '<div class="msec"><h4>Fotoğraflar'+(list.length?' ('+list.length+')':'')+'</h4>'
    +'<div style="display:flex;gap:8px;flex-wrap:wrap">'+thumbs+addBtn+'</div>'
    +(list.length?'':'<div style="font-size:12px;color:var(--ink-mut);margin-top:7px">Operasyon kartı veya takım listesi fotosu ekleyin — takımhane tezgah başında görebilir.</div>')
    +'</div>';
}

/* Eski veya kısmi kayıtlarda dizi alanları eksik olabiliyor; ekranlar
   çökmesin diye açılışta tamamlanır (talep verisi bozulmaz). */
function normalizeReq(r){
  if(!r) return r;
  if(!r.key) r.key=newKey();   // eski kayda kalıcı kimlik ver
  if(!Array.isArray(r.tools)) r.tools=[];
  if(!Array.isArray(r.olcum)) r.olcum=[];
  if(!Array.isArray(r.fixtur)) r.fixtur=[];
  if(!Array.isArray(r.mesajlar)) r.mesajlar=[];
  if(!Array.isArray(r.history)) r.history=[];
  if(!Array.isArray(r.fotolar)) r.fotolar=[];
  return r;
}
window.normalizeReq=normalizeReq;

/* ============ DETAIL MODAL ============ */
function openModal(id){ setTimeout(()=>lockToolroomControls(document.getElementById('modal')||document),0); const r=normalizeReq(store.reqs.find(x=>x.id===id)); if(!r) return; try{ markSeen(id); updateBellBadge(); }catch(e){} const tr=canToolroom(); const rc=canReceive(); const late=isLate(r),held=isHeld(r); const wl=held?0:waitLevel(r);
  const tt=r.teslimTeyit||{tools:{},onay:false};
  const m=document.getElementById('modal');
  m.innerHTML=`
    <div class="modal-h"><div><div class="mid">${r.id} · <span style="color:var(--ink-dim)">${STAGES[r.stage].label}</span></div>
      <div class="mt">İş Emri ${esc(r.isemri)} ${r.source==='nc'?'<span class="chip nc-src" style="font-size:11px">⚙ NC Mühendislikten</span>':''} ${late?'<span class="chip late">GECİKTİ</span>':''}${held?'<span class="chip hold">BEKLEMEDE</span>':''}${r.edited?'<span class="edited-tag">↻ yeniden düzenlendi</span>':''}</div></div>
      <button class="modal-x" onclick="closeModal()">×</button></div>
    <div class="modal-body">
      <div class="msec">${stepperHTML(r)}
        ${r.stage<4&&!held?`<div style="text-align:center;margin-top:8px"><span class="wait w${wl}">⏱ Bu adımda ${waitText(r)} bekliyor${wl>=3?' — ACİL, çok bekledi!':(wl>=2?' — gecikiyor':'')}</span></div>`:''}
      </div>
      ${held?`<div class="holdnote" style="margin-bottom:18px"><b>⏸ Stok Eksik / Beklemede —</b> ${esc(r.hold.note)}<br><span style="color:var(--ink-mut);font-size:11px">${holdWho(r)||fmtFull(r.hold.ts)}</span></div>`:''}
      <div class="msec"><h4>Talep Bilgileri</h4>
        <div class="info-grid">
          <div class="cell"><div class="ck">İş Emri</div><div class="cv mono">${esc(r.isemri)}</div></div>
          <div class="cell"><div class="ck">Bölüm · Tezgah</div><div class="cv">${esc(machineDept(r.tezgah))} · ${esc(r.tezgah)}</div></div>
          <div class="cell"><div class="ck">Operasyon</div><div class="cv">${esc(r.op||'—')}</div></div>
          <div class="cell"><div class="ck">Öncelik</div><div class="cv"><span class="chip pri-${r.oncelik}">${r.oncelik}</span></div></div>
          <div class="cell"><div class="ck">Gerekli Zaman</div><div class="cv">${fmtFull(gz(r))}</div></div>
          <div class="cell"><div class="ck">Talep Eden</div><div class="cv">${esc(r.olusturan?r.olusturan.ad:'—')}${r.olusturan&&r.olusturan.sicil?` <span style="color:var(--ink-mut);font-size:11px">(${esc(r.olusturan.sicil)})</span>`:''}</div></div>
        </div>${isIptal(r)?`<div class="help" style="margin-top:12px;border-color:rgba(239,68,68,.4);color:var(--red);background:rgba(239,68,68,.06)">❌ <b>İptal Edildi</b> · ${fmtFull(r.iptal.ts)} · ${esc(r.iptal.by)}${r.iptal.neden?' — '+esc(r.iptal.neden):''}</div>`:''}${r.edited?`<div class="help" style="margin-top:12px;border-color:rgba(167,139,250,.4);color:#c9bdfa">↻ <b>Yeniden düzenlendi</b> · ${fmtFull(r.edited.ts)} · ${esc(r.edited.by)}${r.edited.count>1?` (${r.edited.count} kez)`:''}</div>`:''}${r.not?`<div class="help" style="margin-top:12px"><b>Not:</b> ${esc(r.not)}</div>`:''}
      </div>
      <div class="msec"><h4>Kesici Takımlar & ERP Stok Çıkışı</h4>
        ${r.tools.length?`<table class="ttable"><thead><tr><th>Takım / Kod</th><th>Tutucu</th><th>Boy</th><th>ERP Stok Çıkış${tr&&r.tools.length>1?`<label style="display:flex;align-items:center;gap:5px;margin-top:5px;font-weight:600;color:var(--teal);cursor:pointer;text-transform:none;letter-spacing:0"><input type="checkbox" ${r.tools.every(t=>t.erp)?'checked':''} onchange="bulkErp('${r.id}',this.checked)" style="width:16px;height:16px;cursor:pointer;accent-color:var(--teal)"> Hepsini seç</label>`:''}</th><th>Tutucu Çıkışı${tr&&r.tools.length>1?`<label style="display:flex;align-items:center;gap:5px;margin-top:5px;font-weight:600;color:var(--teal);cursor:pointer;text-transform:none;letter-spacing:0"><input type="checkbox" ${r.tools.every(t=>t.tutucuCikis)?'checked':''} onchange="bulkTutucu('${r.id}',this.checked)" style="width:16px;height:16px;cursor:pointer;accent-color:var(--teal)"> Hepsini seç</label>`:''}</th></tr></thead><tbody>
          ${r.tools.map(t=>{ const st=envByCode(t.tutucu)||envByCode(t.ad); const stTxt=st?(envCritical(st)?`<span style="color:var(--red)">⚠ stok ${+st.adet||0}</span>`:`<span style="color:var(--teal)">✓ stok ${+st.adet||0}</span>`):''; return `<tr><td>${esc(t.ad)} ${stTxt}${bilChipsHTML(t.bilesen)}</td><td class="mono">${esc(t.tutucu||'—')}${t.tutucuBoy?`<div class="tb-mm">↕ ${esc(t.tutucuBoy)} mm</div>`:''}</td><td class="mono">${esc(t.boy||'—')}${t.boy?' mm':''}</td>
            <td><div class="erp-cell"><input type="checkbox" class="erp-chk" ${t.erp?'checked':''} ${tr?'':'disabled'} onchange="setErp('${r.id}','${t.id}',this.checked,undefined)">
            <input class="erp-fis" placeholder="Fiş No" value="${esc(t.fis||'')}" ${tr?'':'disabled'} onchange="setErp('${r.id}','${t.id}',undefined,this.value)"></div></td>
            <td><div class="erp-cell"><input type="checkbox" class="erp-chk" ${t.tutucuCikis?'checked':''} ${tr?'':'disabled'} onchange="setTutucuCikis('${r.id}','${t.id}',this.checked)" style="accent-color:var(--teal)">
            <span style="font-size:12px;color:${t.tutucuCikis?'var(--teal)':'var(--ink-dim)'};">${t.tutucuCikis?'✓ Çıktı':'Bekliyor'}</span></div></td>
          </tr>`; }).join('')}
        </tbody></table>`:'<div style="color:var(--ink-mut);font-size:13px">Takım tanımlanmamış.</div>'}
        ${tr&&r.stage<4?`<button class="btn ghost" style="width:auto;padding:9px 15px;font-size:13px;margin-top:10px;border-color:var(--teal);color:var(--teal)" onclick="envPickFor('${r.id}')">＋ Stoktan Takım Ekle</button>`:''}
        ${r.stokDusuldu?`<div style="margin-top:8px;font-size:12px;color:var(--teal)">📦 Teslimde ${r.stokDusuldu.adet||0} kalem stoktan düşüldü.</div>`:''}
      </div>
      ${r.stage>=4?`<div class="msec"><h4>Teslim Teyidi · Takım Doğruluğu</h4>
        <div class="accept-box">
          ${tt.onay?`<div class="accept-ok">✓ Teslim alındı ve onaylandı — ${esc(tt.alan)}${tt.sicil?` (${esc(tt.sicil)})`:''} · ${fmtFull(tt.ts)}${tt.tamOk===false?' · <span style="color:var(--amber)">bazı takımlar işaretlenmedi</span>':''}</div>`:`<div style="font-size:12.5px;color:var(--ink-dim);margin-bottom:10px">Teslim alan personel, gelen takımların operasyon kartıyla <b>doğru</b> olduğunu işaretleyip onaylar.</div>`}
          ${r.tools.length?`<table class="ttable" style="margin-top:8px"><thead><tr><th>Takım / Tutucu</th><th style="text-align:right;min-width:160px">Durum</th></tr></thead><tbody>
            ${r.tools.map(t=>{
              const v=tt.tools&&tt.tools[t.id];
              const dis=(!rc||tt.onay)?'pointer-events:none;opacity:.6':'';
              return `<tr><td>${esc(t.ad)} <span class="mono" style="color:var(--ink-mut)">· ${esc(t.tutucu||'—')}</span>${bilChipsHTML(t.bilesen,true)}</td>
                <td style="text-align:right">
                  <div style="display:inline-flex;gap:6px;${dis}">
                    <button onclick="setAcceptBtn('${r.id}','${t.id}','dogru',this)" style="padding:5px 12px;border-radius:7px;border:1px solid ${v==='dogru'?'var(--teal)':'var(--line2)'};background:${v==='dogru'?'rgba(34,194,166,.15)':'var(--bg)'};color:${v==='dogru'?'var(--teal)':'var(--ink-dim)'};cursor:pointer;font-size:13px;font-weight:${v==='dogru'?700:400}">✅ Doğru</button>
                    <button onclick="setAcceptBtn('${r.id}','${t.id}','hatali',this)" style="padding:5px 12px;border-radius:7px;border:1px solid ${v==='hatali'?'var(--red)':'var(--line2)'};background:${v==='hatali'?'rgba(239,68,68,.1)':'var(--bg)'};color:${v==='hatali'?'var(--red)':'var(--ink-dim)'};cursor:pointer;font-size:13px;font-weight:${v==='hatali'?700:400}">❌ Hatalı</button>
                  </div>
                </td></tr>`;
            }).join('')}
          </tbody></table>`:''}
          ${rc&&!tt.onay?`<button class="btn" style="margin-top:12px" onclick="confirmAccept('${r.id}')">✓ Teslim Aldım · Onayla</button>
          <button class="btn ghost" style="margin-top:12px;margin-left:8px;color:var(--red);border-color:var(--red)" onclick="rejectDelivery('${r.id}')">❌ Hatalı / Eksik — Geri Gönder</button>`:''}
          ${rc&&tt.onay?`<button class="btn ghost" style="margin-top:10px;color:var(--red);font-size:12px;border-color:var(--red)" onclick="rejectDelivery('${r.id}')">❌ Teslim Hatalı — Geri Gönder</button>`:''}
        </div></div>`:''}
      <div class="msec"><h4>Ölçüm Ekipmanları</h4><div class="pillrow">${r.olcum.length?r.olcum.map(x=>`<span class="pill2">📏 ${esc(x)}</span>`).join(''):'<span style="color:var(--ink-mut);font-size:13px">—</span>'}</div>${olcumBox(r,canToolroom()&&(r.stage||0)<=2)}</div>
      <div class="msec"><h4>Fikstürler</h4><div class="pillrow">${r.fixtur.length?r.fixtur.map(x=>`<span class="pill2">🗜 ${esc(x)}</span>`).join(''):'<span style="color:var(--ink-mut);font-size:13px">—</span>'}</div></div>
      ${photoStripHTML(r, canEditReq(r)||tr||rc)}
      <div class="msec"><h4>Aşama Geçmişi</h4><div class="timeline">${STAGES.map((s,i)=>{ const h=(r.history||[]).find(x=>x.stage===i); const done=i<=r.stage; return `<div class="tl ${done?'done':'pending'}"><div class="tlb"></div><div class="tlc"><div class="tln">${s.label}</div><div class="tlm">${h?fmtFull(h.ts)+' · '+(h.by||s.owner):(i===r.stage+1?'sıradaki adım':'bekliyor')}</div></div></div>`; }).join('')}</div></div>
      ${msgSectionHTML(r)}
    </div>
    <div class="modal-foot">
      <button class="btn ghost" style="flex:0 0 auto;padding:13px 16px" onclick="showQR('${r.id}')">▦ QR</button>
      ${canEditReq(r)&&!isIptal(r)?`<button class="btn ghost" style="flex:0 0 auto;padding:13px 16px;color:var(--purple)" onclick="beginEdit('${r.id}')">↻ Düzenle</button>`:''}
      ${canEditReq(r)&&r.stage<4&&!isIptal(r)?`<button class="btn ghost" style="flex:0 0 auto;padding:13px 16px;color:var(--red)" onclick="iptalEt('${r.id}')">❌ İptal Et</button>`:''}
      ${isIptal(r)&&(canEditReq(r)||tr)?`<button class="btn ghost" style="flex:0 0 auto;padding:13px 16px;color:var(--teal)" onclick="iptalGeriAl('${r.id}')">↺ İptali Geri Al</button>`:''}
      ${tr&&r.stage<4&&!isIptal(r)?`<button class="btn khold" style="flex:0 0 auto;padding:13px 16px;${held?'background:var(--purple);color:#1a1330':''}" onclick="toggleHold('${r.id}',true)">${held?'▶ Beklemeden Çıkar':'⏸ Stok Eksik · Beklet'}</button>`:''}
      ${tr&&r.stage>0&&!isIptal(r)?`<button class="btn ghost" style="flex:0 0 auto;padding:13px 16px" onclick="back('${r.id}');closeModal()">← Geri</button>`:''}
      ${tr&&r.stage<4&&!isIptal(r)?`<button class="btn" ${held?'disabled style="opacity:.5;cursor:not-allowed"':''} onclick="${held?'':`advance('${r.id}');closeModal()`}">${ADVANCE_LABELS[r.stage]} →</button>`:''}
      ${tr?`<button class="btn ghost" style="flex:0 0 auto;padding:13px 16px;color:var(--red)" onclick="if(confirm('Talep silinsin mi?'))delReq('${r.id}')">Sil</button>`:''}
      ${!tr?`<button class="btn ghost" onclick="closeModal()">Kapat</button>`:''}
    </div>`;
  document.getElementById('overlay').classList.add('open');
}
function closeModal(){ document.getElementById('overlay').classList.remove('open'); }
document.getElementById('overlay').onclick=(e)=>{ if(e.target.id==='overlay') closeModal(); };

/* ============ SETTINGS / EXCEL ============ */
document.getElementById('cfgBtn').onclick=()=>{
  if(!canSettings()){ notify('Yetki yok','Ayarlara erişim yetkiniz yok — Sistem Yöneticisinden isteyin','err'); return; }
  try{ renderSettings(); loadEmailCfgUI(); document.getElementById('cfgOverlay').classList.add('open'); }
  catch(e){ notify('Ayarlar hatası',e.message,'err'); console.error('renderSettings hatası:',e); }
};
function closeCfg(){ document.getElementById('cfgOverlay').classList.remove('open'); }
function openKatalog(lang){
  let ov=document.getElementById('katalogOverlay');
  if(!ov){ ov=document.createElement('div'); ov.id='katalogOverlay';
    ov.style.cssText='display:none;position:fixed;inset:0;z-index:99990;background:rgba(5,7,10,.82);backdrop-filter:blur(3px);align-items:center;justify-content:center;padding:24px';
    ov.innerHTML=`<div style="position:relative;height:88vh;aspect-ratio:1080/1350;max-width:94vw;background:#0e1219;border-radius:18px;overflow:hidden;box-shadow:0 30px 80px rgba(0,0,0,.6);border:1px solid #2c3849">
        <iframe id="katalogFrame" style="width:100%;height:100%;border:0;display:block"></iframe>
      </div>
      <div style="position:absolute;top:18px;right:22px;display:flex;gap:10px">
        <button onclick="katalogPrint()" title="PDF olarak kaydet" style="background:#ffb020;color:#10141b;border:0;border-radius:24px;padding:11px 18px;font-weight:700;font-size:13px;cursor:pointer">🖨 PDF</button>
        <button onclick="document.getElementById('katalogOverlay').style.display='none'" style="background:#1c2430;color:#fff;border:1px solid #3a4a60;border-radius:24px;width:42px;height:42px;font-size:20px;cursor:pointer">×</button>
      </div>`;
    document.body.appendChild(ov);
    ov.addEventListener('click',e=>{ if(e.target===ov) ov.style.display='none'; });
  }
  document.getElementById('katalogFrame').src='katalog.html'+(lang==='en'?'?lang=en':'');
  ov.style.display='flex';
}
function maybeOnboard(){
  try{
    if(!isMaster()) return;
    const deps=(store.config&&store.config.departments)||[];
    const machineCount=deps.reduce((a,d)=>a+(d.machines||[]).length,0);
    const persCount=((store.config&&store.config.personnel)||[]).filter(p=>normRole(p.rol)!=='yonetici').length;
    if(safeStorage.get('hms_onboarded_'+(tenantCode||''))==='1') return;
    if(machineCount>0 && persCount>0){ safeStorage.set('hms_onboarded_'+(tenantCode||''),'1'); return; }
    let ov=document.getElementById('onboardOv'); if(ov) ov.remove();
    ov=document.createElement('div'); ov.id='onboardOv';
    ov.style.cssText='position:fixed;inset:0;z-index:99960;background:rgba(8,11,16,.9);display:flex;align-items:center;justify-content:center;padding:22px';
    ov.innerHTML=`<div style="width:100%;max-width:440px;background:linear-gradient(180deg,#161c26,#10141b);border:1px solid #2c3849;border-radius:18px;padding:30px 28px;box-shadow:0 30px 70px rgba(0,0,0,.5)">
      <div style="font:700 23px/1.1 Oswald,sans-serif;text-transform:uppercase;letter-spacing:.5px;color:#fff;text-align:center">Hoş geldiniz! 👋</div>
      <div style="font-size:13.5px;color:#9fb0c4;margin:10px 0 22px;line-height:1.5;text-align:center">Sistemi kullanmaya başlamak için 2 hızlı adım. İstediğiniz an Ayarlar'dan değiştirebilirsiniz.</div>
      <div style="display:flex;flex-direction:column;gap:12px">
        <div style="display:flex;gap:13px;align-items:flex-start;background:#0b0f15;border:1px solid #2c3849;border-radius:11px;padding:15px">
          <span style="font-size:24px">🏭</span><div style="flex:1"><div style="font:600 15px Oswald,sans-serif;text-transform:uppercase;color:#fff">1 · Tezgahlarınızı ekleyin</div><div style="font-size:12.5px;color:#9fb0c4;margin-top:3px">Bölüm ve tezgah listesi — Excel ile toplu da yükleyebilirsiniz.</div></div>
        </div>
        <div style="display:flex;gap:13px;align-items:flex-start;background:#0b0f15;border:1px solid #2c3849;border-radius:11px;padding:15px">
          <span style="font-size:24px">👥</span><div style="flex:1"><div style="font:600 15px Oswald,sans-serif;text-transform:uppercase;color:#fff">2 · Personelinizi ekleyin</div><div style="font-size:12.5px;color:#9fb0c4;margin-top:3px">Sicil, rol (Üretim / NC / Takımhane) ve giriş PIN'i.</div></div>
        </div>
      </div>
      <button id="onbGo" style="width:100%;background:#ffb020;color:#10141b;border:0;border-radius:11px;padding:15px;font:700 15px Oswald,sans-serif;text-transform:uppercase;letter-spacing:1px;cursor:pointer;margin-top:20px">⚙ Ayarlara Git, Başlayalım</button>
      <button id="onbSkip" style="width:100%;background:transparent;color:#9fb0c4;border:1px solid #3a4a60;border-radius:11px;padding:12px;margin-top:10px;cursor:pointer;font-size:13px">Daha sonra</button>
    </div>`;
    document.body.appendChild(ov);
    const done=()=>{ safeStorage.set('hms_onboarded_'+(tenantCode||''),'1'); ov.remove(); };
    ov.querySelector('#onbGo').onclick=()=>{ done(); const b=document.getElementById('cfgBtn'); if(b) b.click(); };
    ov.querySelector('#onbSkip').onclick=done;
  }catch(e){}
}
function exportMyData(fmt){
  if(!can('export')){ notify('Yetki yok','Dışa aktarma yetkiniz yok','err'); return; }
  try{
    const stamp=new Date().toISOString().slice(0,10);
    const co=(tenantName||tenantCode||'MYD').replace(/[^A-Za-z0-9_-]/g,'_');
    if(fmt==='json'){
      const _exp=Object.assign({},store); delete _exp.dms;   // kişisel yazışmalar yedeğe girmez
      const blob=new Blob([JSON.stringify(_exp,null,2)],{type:'application/json'});
      const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=co+'_yedek_'+stamp+'.json'; a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),2000);
      notify('Yedek indirildi','Tam JSON yedeği kaydedildi','ok'); logAudit('Veri yedeği indirildi','JSON');
      return;
    }
    const rows=(store.reqs||[]).map(r=>({
      'Talep No':r.id,'İş Emri':r.isAparat?'APARAT':r.isemri,'Tezgah':r.tezgah,'Operasyon':r.op||'',
      'Öncelik':r.oncelik,'Aşama':(STAGES[r.stage]?STAGES[r.stage].label:r.stage),
      'Takım Sayısı':(r.tools||[]).length,'Oluşturan':(r.olusturan&&r.olusturan.ad)||'',
      'Oluşturma':r.createdAt?new Date(r.createdAt).toLocaleString('tr-TR'):'','Not':r.not||''
    }));
    const ws=XLSX.utils.json_to_sheet(rows.length?rows:[{'Talep No':''}]);
    ws['!cols']=Object.keys(rows[0]||{'a':1}).map(k=>({wch:Math.max(12,Math.min(30,k.length+4))}));
    const wb=XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb,ws,'Talepler');
    XLSX.writeFile(wb,co+'_talepler_'+stamp+'.xlsx');
    notify('Excel indirildi',rows.length+' talep','ok'); logAudit('Veri Excel indirildi',rows.length+' talep');
  }catch(e){ notify('Hata','İndirilemedi: '+e.message,'err'); }
}
function katalogPrint(){ const f=document.getElementById('katalogFrame'); try{ f.contentWindow.focus(); f.contentWindow.print(); }catch(e){ window.open(document.getElementById('katalogFrame').src,'_blank'); } }
document.getElementById('cfgOverlay').onclick=(e)=>{ if(e.target.id==='cfgOverlay') closeCfg(); };
/* ═══ KİŞİYE ÖZEL YETKİLER ═══
   Sistem Yöneticisi her şeye erişir. Diğer kişilere Ayarlar'daki işlemler
   tek tek açılır. Yetki verme ve yönetici şifresi yalnızca yöneticide kalır. */
/* v242: Aparat / Fikstür sekmesi şimdilik kapalı. Kayıtlı aparat verisi silinmez; geri açmak için true yapın. */
var FIK_ENABLED=false;
const PERMS=[
  {k:'oee', ic:'📈', l:'OEE ekranını görme (Pro)', tab:null},
  {k:'oeeUp', ic:'⬆', l:'OEE raporu yükleme ve OEE ayarları', tab:null},
  {k:'opex', ic:'💰', l:'OPEX analiz ekranını görme', tab:null},
  {k:'fikstur', ic:'🧩', l:'Aparat / fikstür ekranı (görme ve düzenleme)', tab:null},
  {k:'org',    ic:'🏭', l:'Personel, tezgah ve tutucu listesini Excel ile yükleme', tab:'org'},
  {k:'brand',  ic:'🎨', l:'Şirket logosunu değiştirme', tab:'genel'},
  {k:'export', ic:'💾', l:'Veri yedeği ve Excel dışa aktarma', tab:'veri'},
  {k:'restore',ic:'⬆', l:'Yedekten geri yükleme', tab:'veri'},
  {k:'email',  ic:'📧', l:'E-posta ve rapor ayarları', tab:'eposta'},
  {k:'audit',  ic:'📋', l:'İşlem geçmişini görme', tab:'denetim'},
  {k:'reset',  ic:'⚠', l:'Ayarları varsayılana döndürme', tab:'genel'},
  {k:'msg',    ic:'💬', l:'Kişisel mesajlaşma', tab:null},
  {k:'bulkrep',ic:'📑', l:'Raporlarda toplu işlem (toplu onay, beklemeden çıkarma, iptal geri alma, toplu mesaj)', tab:null}
];
if(!FIK_ENABLED){ const _fi=PERMS.findIndex(p=>p.k==='fikstur'); if(_fi>=0) PERMS.splice(_fi,1); }
const PERM_PRESETS=[
  {id:'tksor', l:'Takımhane Sorumlusu', k:['org','export','audit']},
  {id:'izle',  l:'Sadece Rapor',        k:['export','audit']},
  {id:'hic',   l:'Tümünü Kaldır',       k:[]}
];
function permMap(){ return (store.config&&store.config.perms)||{}; }
/* Sistem Yöneticisi: yalnız 'admin' hesabı ve ona 👑 Tam Yetki verilenler.
   Excel'deki "Yönetici" rolü tek başına sistem yetkisi vermez. */
function isRootAdmin(){ return !!currentUser && String(currentUser.sicil)==='admin'; }
function isSysAdmin(){
  if(!currentUser) return false;
  if(isRootAdmin()) return true;
  const v=permMap()[String(currentUser.sicil)];
  return Array.isArray(v) && v.indexOf('*')>=0;
}
window.isSysAdmin=isSysAdmin; window.isRootAdmin=isRootAdmin;
function myPerms(){
  if(!currentUser) return [];
  if(isSysAdmin()) return PERMS.map(p=>p.k);
  const v=permMap()[String(currentUser.sicil)];
  return Array.isArray(v)?v:[];
}
function can(k){ return isSysAdmin()||myPerms().indexOf(k)>=0; }
function canSettings(){ return !!currentUser && (isSysAdmin()||permTabs().length>0); }
/* Kullanıcının görebileceği Ayarlar sekmeleri */
function permTabs(){
  if(isSysAdmin()) return ['genel','org','veri','eposta','denetim','yetki'];
  const t=[];
  if(can('brand')||can('reset')) t.push('genel');
  if(can('org')) t.push('org');
  if(can('export')||can('restore')) t.push('veri');
  if(can('email')) t.push('eposta');
  if(can('audit')) t.push('denetim');
  return t;
}
window.can=can; window.canSettings=canSettings;

let _permOpen='';
function permOpen(s){ _permOpen=(_permOpen===s?'':s); renderPermPane(); }
function _permSet(sicil, list, why){
  if(!isSysAdmin()){ notify('Yetki yok','Yetkileri yalnızca Sistem Yöneticisi değiştirir','err'); return; }
  if(!store.config.perms) store.config.perms={};
  if(list.length) store.config.perms[String(sicil)]=list; else delete store.config.perms[String(sicil)];
  store.cfgUpd=now(); save();
  const p=getPerson(sicil);
  try{ logAudit('Yetki değişti', (p?userName(p):sicil)+' · '+why); }catch(e){}
  renderPermPane();
}
function permToggle(sicil,k){
  const cur=(permMap()[String(sicil)]||[]).slice();
  const i=cur.indexOf(k), def=PERMS.find(x=>x.k===k);
  if(i>=0) cur.splice(i,1); else cur.push(k);
  _permSet(sicil, cur, (i>=0?'kaldırıldı: ':'verildi: ')+(def?def.l:k));
}
function setLockCfg(k,v){
  if(!isSysAdmin()) return;
  store.config[k]=+v; store.cfgUpd=now(); if(typeof forceCfgPush==='function') forceCfgPush(); save(); resetIdle();
  try{ logAudit('Ekran kilidi', (k==='lockMin'?'Ortak cihaz':'Açık kalan cihaz')+': '+(+v?v+' dk':'kapalı')); }catch(e){}
  notify('Kaydedildi','Ekran kilidi güncellendi','ok');
}
function permRevoke(sicil){
  if(!isSysAdmin()){ notify('Yetki yok','','err'); return; }
  const p=getPerson(sicil);
  if(!confirm((p?userName(p):sicil)+' kişisinin bütün cihazlardaki oturumları kapatılsın mı?\nTekrar giriş yapması gerekecek.')) return;
  store.config.tokVer=store.config.tokVer||{}; store.config.tokVer[String(sicil)]=(+store.config.tokVer[String(sicil)]||0)+1;
  store.cfgUpd=now(); if(typeof forceCfgPush==='function') forceCfgPush(); save();
  try{ logAudit('Oturumlar kapatıldı', (p?userName(p):sicil)+' · tüm cihazlar'); }catch(e){}
  notify('Oturumlar kapatıldı', (p?userName(p):sicil)+' tüm cihazlarda çıkış yaptırıldı','ok');
}
window.setLockCfg=setLockCfg; window.permRevoke=permRevoke;
function permFull(sicil){
  if(!isRootAdmin()){ notify('Yetki yok','Tam yetkiyi yalnızca Sistem Yöneticisi (admin) hesabı verir','err'); return; }
  const cur=(permMap()[String(sicil)]||[]).slice(), i=cur.indexOf('*');
  if(i>=0) cur.splice(i,1); else cur.push('*');
  _permSet(sicil, cur, i>=0?'tam yetki kaldırıldı':'tam yetki verildi');
}
window.permFull=permFull;
function permPreset(sicil,id){
  const ps=PERM_PRESETS.find(x=>x.id===id); if(!ps) return;
  const keepFull=(permMap()[String(sicil)]||[]).indexOf('*')>=0;
  _permSet(sicil, ps.k.slice().concat(keepFull?['*']:[]), 'şablon: '+ps.l);
}
window.permOpen=permOpen; window.permToggle=permToggle; window.permPreset=permPreset;

/* Toplu yetki: seçilen gruptaki herkese ver / herkesten al */
let _permGrp='herkes';
function permPlan(sicil,pl){
  if(!isSysAdmin()){ notify('Yetki yok','Paketleri yalnızca Sistem Yöneticisi atar','err'); return; }
  if(PLAN_ORDER.indexOf(pl)>PLAN_ORDER.indexOf(companyPlan())){ notify('Paket yetersiz','Şirket paketiniz '+PLAN_LABEL[companyPlan()]+' — daha üstü atanamaz','err'); return; }
  if(!store.config.userPlans) store.config.userPlans={};
  if(pl==='temel') delete store.config.userPlans[String(sicil)]; else store.config.userPlans[String(sicil)]=pl;
  store.cfgUpd=now(); save();
  const p=getPerson(sicil); try{ logAudit('Paket değişti', (p?userName(p):sicil)+' → '+PLAN_LABEL[pl]); }catch(e){}
  renderPermPane();
}
function permPlanBulk(pl){
  if(!isSysAdmin()){ notify('Yetki yok','','err'); return; }
  if(PLAN_ORDER.indexOf(pl)>PLAN_ORDER.indexOf(companyPlan())){ notify('Paket yetersiz','Şirket paketiniz '+PLAN_LABEL[companyPlan()],'err'); return; }
  const ppl=permGroupList(_permGrp); if(!ppl.length) return;
  const grpL=_permGrp==='herkes'?'herkes':(_permGrp==='muh'?'Üretim Mühendisi':(ROLE_LABEL[_permGrp]||_permGrp));
  if(!confirm(grpL+' ('+ppl.length+' kişi) '+PLAN_LABEL[pl]+' paketine alınsın mı?')) return;
  if(!store.config.userPlans) store.config.userPlans={};
  ppl.forEach(function(p){ const s=String(p.sicil); if(pl==='temel') delete store.config.userPlans[s]; else store.config.userPlans[s]=pl; });
  store.cfgUpd=now(); save();
  try{ logAudit('Toplu paket', grpL+' → '+PLAN_LABEL[pl]); }catch(e){}
  renderPermPane();
}
window.permPlan=permPlan; window.permPlanBulk=permPlanBulk;
function isMuh(p){ const n=_oeeNorm((p&&p.rol)||''); return n.indexOf('uretim')>=0&&n.indexOf('muhendis')>=0; }
window.isMuh=isMuh;
function permGroupList(g){
  return uniqPersonnel().filter(p=>String(p.sicil)!=='admin' && (g==='herkes' || (g==='muh'?isMuh(p):normRole(p.rol)===g)));
}
/* Bir yetkiyi listeden işaretlenen kişilere toplu verir/alır */
function permPick(k){
  if(!isSysAdmin()){ notify('Yetki yok','','err'); return; }
  var def=PERMS.find(function(x){ return x.k===k; }), P=store.config.perms||{};
  var ppl=(typeof uniqPersonnel==='function'?uniqPersonnel():(store.config.personnel||[])).slice().sort(function(a,b){ return userName(a).localeCompare(userName(b),'tr'); });
  var ov=document.createElement('div'); ov.className='o4-ov'; ov.onclick=function(e){ if(e.target===ov&&!ov.querySelector('input:checked,input[type=text]:not(:placeholder-shown),textarea')) ov.remove(); };
  ov.innerHTML='<div class="o4-md"><div class="o4-ch"><h3>'+def.ic+' '+esc(def.l)+'</h3><button class="o4-x" onclick="this.closest(\'.o4-ov\').remove()">×</button></div>'
    +'<input class="pp-q" placeholder="İsim, sicil, bölüm ara…" oninput="var q=this.value.toLocaleLowerCase(\'tr\');this.closest(\'.o4-md\').querySelectorAll(\'.pp-r\').forEach(function(r){ r.style.display=r.dataset.q.indexOf(q)>=0?\'\':\'none\'; })">'
    +'<div class="pp-bar"><button onclick="this.closest(\'.o4-md\').querySelectorAll(\'.pp-r\').forEach(function(r){ if(r.style.display!==\'none\') r.querySelector(\'input\').checked=true; })">Görünenleri seç</button><button onclick="this.closest(\'.o4-md\').querySelectorAll(\'.pp-r input\').forEach(function(c){ c.checked=false; })">Hiçbiri</button></div>'
    +'<div class="pp-list">'+ppl.map(function(p){ var s=String(p.sicil), on=(P[s]||[]).indexOf(k)>=0, adm=normRole(p.rol)==='yonetici';
        return '<label class="pp-r" data-q="'+esc((userName(p)+' '+s+' '+(p.bolum||'')+' '+(isMuh(p)?'Üretim Mühendisi':(ROLE_LABEL[normRole(p.rol)]||''))).toLocaleLowerCase('tr'))+'"><input type="checkbox" value="'+esc(s)+'"'+(on?' checked':'')+'><span><b>'+esc(userName(p))+'</b><em>'+esc(s)+' · '+esc(isMuh(p)?'Üretim Mühendisi':(ROLE_LABEL[normRole(p.rol)]||''))+(p.bolum?' · '+esc(p.bolum):'')+'</em></span></label>'; }).join('')+'</div>'
    +'<button class="btn" style="width:100%;margin-top:10px" onclick="permPickSave(\''+k+'\',this)">Kaydet</button></div>';
  document.body.appendChild(ov);
}
function permPickSave(k,btn){
  var md=btn.closest('.o4-md'); if(!store.config.perms) store.config.perms={}; var n=0;
  md.querySelectorAll('.pp-r input').forEach(function(c){ var s=c.value, cur=(store.config.perms[s]||[]).slice(), i=cur.indexOf(k);
    if(c.checked&&i<0){ cur.push(k); n++; } else if(!c.checked&&i>=0){ cur.splice(i,1); n++; }
    if(cur.length) store.config.perms[s]=cur; else delete store.config.perms[s]; });
  store.cfgUpd=now(); save();
  try{ logAudit('Toplu yetki', k+' · seçili kişiler ('+n+' değişiklik)'); }catch(e){}
  btn.closest('.o4-ov').remove(); notify('Yetki güncellendi', n+' kişide değişti','ok'); try{ renderSettings(); }catch(e){}
}
window.permPick=permPick; window.permPickSave=permPickSave;
/* Toplu rol: listeden kişileri işaretle, tek seferde rolünü değiştir (Excel gerekmez) */
function roleBulk(){
  if(!isSysAdmin()){ notify('Yetki yok','','err'); return; }
  var ppl=uniqPersonnel().filter(function(p){ return String(p.sicil)!=='admin'; }).sort(function(a,b){ return userName(a).localeCompare(userName(b),'tr'); });
  var lbl=function(p){ return isMuh(p)?'Üretim Mühendisi':(ROLE_LABEL[normRole(p.rol)]||p.rol||''); };
  var bl=function(p){ var s=String(p.sicil); return (store.config.personnel||[]).filter(function(x){ return String(x.sicil)===s&&x.bolum; }).map(function(x){ return x.bolum; }).filter(function(v,i,a){ return a.indexOf(v)===i; }).join(', '); };
  var ov=document.createElement('div'); ov.className='o4-ov'; ov.onclick=function(e){ if(e.target===ov&&!ov.querySelector('input:checked,input[type=text]:not(:placeholder-shown),textarea')) ov.remove(); };
  ov.innerHTML='<div class="o4-md"><div class="o4-ch"><h3>👥 Toplu rol değiştir</h3><button class="o4-x" onclick="this.closest(\'.o4-ov\').remove()">×</button></div>'
    +'<div class="o4-note" style="margin:0 0 8px">Kişileri işaretleyin, yeni rolü seçip kaydedin. Bölümler ve şifreler değişmez.</div>'
    +'<input class="pp-q" placeholder="İsim, sicil, bölüm, rol ara…" oninput="var q=this.value.toLocaleLowerCase(\'tr\');this.closest(\'.o4-md\').querySelectorAll(\'.pp-r\').forEach(function(r){ r.style.display=r.dataset.q.indexOf(q)>=0?\'\':\'none\'; })">'
    +'<div class="pp-bar"><button onclick="this.closest(\'.o4-md\').querySelectorAll(\'.pp-r\').forEach(function(r){ if(r.style.display!==\'none\') r.querySelector(\'input\').checked=true; })">Görünenleri seç</button><button onclick="this.closest(\'.o4-md\').querySelectorAll(\'.pp-r input\').forEach(function(c){ c.checked=false; })">Hiçbiri</button></div>'
    +'<div class="pp-list">'+ppl.map(function(p){ var b=bl(p);
        return '<label class="pp-r" data-q="'+esc((userName(p)+' '+p.sicil+' '+b+' '+lbl(p)).toLocaleLowerCase('tr'))+'"><input type="checkbox" value="'+esc(String(p.sicil))+'"><span><b>'+esc(userName(p))+'</b><em>'+esc(p.sicil)+' · '+esc(lbl(p))+(b?' · '+esc(b):'')+'</em></span></label>'; }).join('')+'</div>'
    +'<div class="pp-role">Yeni rol <select id="rbRole">'+ROLE_OPTS.map(function(o){ return '<option value="'+esc(o.v)+'">'+o.ic+' '+esc(o.l)+'</option>'; }).join('')+'</select></div>'
    +'<button class="btn" style="width:100%;margin-top:10px" onclick="roleBulkSave(this)">Seçilenlere uygula</button></div>';
  document.body.appendChild(ov);
}
function roleBulkSave(btn){
  var md=btn.closest('.o4-md'), rol=md.querySelector('#rbRole').value, set={}, n=0;
  md.querySelectorAll('.pp-r input:checked').forEach(function(c){ set[c.value]=1; });
  if(!Object.keys(set).length){ notify('Kimse seçilmedi','','err'); return; }
  if(!confirm(Object.keys(set).length+' kişinin rolü "'+rol+'" olsun mu?')) return;
  (store.config.personnel||[]).forEach(function(p){ if(set[String(p.sicil)] && p.rol!==rol){ p.rol=rol; n++; } });
  store.cfgUpd=now(); save();
  try{ logAudit('Toplu rol', rol+' · '+Object.keys(set).length+' kişi'); }catch(e){}
  btn.closest('.o4-ov').remove(); notify('Roller güncellendi', Object.keys(set).length+' kişi → '+rol,'ok'); try{ renderSettings(); }catch(e){}
}
window.roleBulk=roleBulk; window.roleBulkSave=roleBulkSave;
function permBulk(k,on){
  if(!isSysAdmin()){ notify('Yetki yok','','err'); return; }
  const def=PERMS.find(x=>x.k===k), ppl=permGroupList(_permGrp);
  const grpL=_permGrp==='herkes'?'herkes':(_permGrp==='muh'?'Üretim Mühendisi':(ROLE_LABEL[_permGrp]||_permGrp));
  if(!ppl.length) return;
  if(!confirm((def?def.l:k)+'\n\n'+grpL+' ('+ppl.length+' kişi) için '+(on?'AÇILSIN':'KAPATILSIN')+' mı?')) return;
  if(!store.config.perms) store.config.perms={};
  let n=0;
  ppl.forEach(p=>{ const s=String(p.sicil), cur=(store.config.perms[s]||[]).slice(), i=cur.indexOf(k);
    if(on&&i<0){ cur.push(k); n++; } else if(!on&&i>=0){ cur.splice(i,1); n++; }
    if(cur.length) store.config.perms[s]=cur; else delete store.config.perms[s]; });
  store.cfgUpd=now(); save();
  try{ logAudit('Toplu yetki', (def?def.l:k)+' · '+grpL+' · '+(on?'verildi':'kaldırıldı')+' ('+n+' kişi)'); }catch(e){}
  notify('Yetki güncellendi', n+' kişide değişti','ok');
  renderPermPane();
}
function permGrp(g){ _permGrp=g; renderPermPane(); }
window.permBulk=permBulk; window.permGrp=permGrp;
function renderPermPane(){
  const el=document.getElementById('cfgp-yetki'); if(!el) return;
  const pm=permMap();
  const ppl=uniqPersonnel().filter(p=>String(p.sicil)!=='admin');
  const ini=p=>((p.ad||'?')[0]+((p.soyad||'')[0]||'')).toUpperCase();
  const sw=on=>'<span style="flex-shrink:0;width:38px;height:22px;border-radius:11px;position:relative;transition:.15s;background:'+(on?'var(--teal)':'var(--line2)')+'"><i style="position:absolute;top:3px;left:'+(on?'19px':'3px')+';width:16px;height:16px;border-radius:50%;background:#fff;transition:.15s;box-shadow:0 1px 3px rgba(0,0,0,.35)"></i></span>';
  const rows=ppl.map(p=>{
    const s=String(p.sicil), mine=Array.isArray(pm[s])?pm[s]:[], open=_permOpen===s;
    const full=mine.indexOf('*')>=0, cnt=mine.filter(k=>k!=='*').length;
    const up=userPlanOf(s), upC={temel:'var(--ink-mut)',plus:'var(--blue)',pro:'var(--amber)'}[up];
    return '<div data-q="'+_dq(userName(p)+' '+s+' '+(ROLE_LABEL[normRole(p.rol)]||p.rol))+'" style="background:var(--panel);border:1px solid '+(open?'rgba(34,194,166,.45)':'var(--line)')+';border-radius:11px;margin-bottom:7px;overflow:hidden">'
      +'<div onclick="permOpen(\''+esc(s)+'\')" style="display:flex;align-items:center;gap:11px;padding:10px 12px;cursor:pointer">'
      +'<span style="width:34px;height:34px;border-radius:50%;background:var(--line2);display:grid;place-items:center;font:800 11px var(--body);color:var(--ink-dim);flex-shrink:0">'+esc(ini(p))+'</span>'
      +'<div style="flex:1;min-width:0"><div style="font:700 13px var(--body);color:var(--ink)">'+esc(userName(p))+'</div>'
      +'<div style="font:500 10.5px var(--body);color:var(--ink-mut);margin-top:2px">'+esc(ROLE_LABEL[normRole(p.rol)]||p.rol)+' · '+esc(s)+' · <b style="color:'+upC+'">'+PLAN_LABEL[up]+'</b></div></div>'
      +(full?'<span style="font:800 10px var(--body);background:rgba(255,176,32,.16);color:var(--amber);border:1px solid rgba(255,176,32,.4);border-radius:20px;padding:4px 9px;white-space:nowrap">👑 Tam yetki</span>':cnt?'<span style="font:800 10px var(--body);background:rgba(34,194,166,.15);color:var(--teal);border:1px solid rgba(34,194,166,.35);border-radius:20px;padding:4px 9px;white-space:nowrap">'+cnt+' yetki</span>'
           :'<span style="font:600 10px var(--body);color:var(--ink-mut);white-space:nowrap">Yetki yok</span>')
      +'<span style="color:var(--ink-mut);font-size:15px;transform:rotate('+(open?'90deg':'0')+');transition:.15s">›</span></div>'
      +(open?'<div style="border-top:1px solid var(--line);padding:11px 12px 12px;background:var(--bg2)">'
        +(function(){ const ci=PLAN_ORDER.indexOf(companyPlan());
          return '<div style="margin-bottom:11px"><div style="font:700 11px var(--body);color:var(--ink-dim);margin-bottom:6px">📦 Paket <span style="font-weight:500;color:var(--ink-mut)">· şirketiniz '+PLAN_LABEL[companyPlan()]+'</span></div>'
          +'<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px">'
          +PLAN_ORDER.map(function(pl,ix){ const on=up===pl, dis=ix>ci;
            return '<button '+(dis?'disabled':'')+' onclick="event.stopPropagation();permPlan(\''+esc(s)+'\',\''+pl+'\')" style="border-radius:9px;padding:9px 4px;font:700 11.5px var(--body);cursor:'+(dis?'not-allowed':'pointer')+';opacity:'+(dis?'.35':'1')+';border:1px solid '+(on?'var(--teal)':'var(--line)')+';background:'+(on?'rgba(34,194,166,.15)':'var(--panel)')+';color:'+(on?'var(--teal)':'var(--ink-dim)')+'">'+PLAN_LABEL[pl]+(dis?' 🔒':'')+'</button>'; }).join('')
          +'</div><div style="font:400 10.5px/1.4 var(--body);color:var(--ink-mut);margin-top:6px">Temel: talep + takip · Plus: + raporlar · Pro: + envanter</div></div>'; })()
        +(isRootAdmin()?'<div onclick="permFull(\''+esc(s)+'\')" style="display:flex;align-items:center;gap:10px;padding:10px 11px;margin-bottom:10px;border-radius:9px;cursor:pointer;background:'+(full?'rgba(255,176,32,.1)':'transparent')+';border:1px solid '+(full?'rgba(255,176,32,.45)':'var(--line)')+'"><span style="font-size:15px">👑</span><span style="flex:1"><b style="display:block;font:700 12.5px var(--body);color:var(--ink)">Tam Yetki — Sistem Yöneticisi</b><span style="font:400 10.5px/1.4 var(--body);color:var(--ink-mut)">Ayarların tamamı, yetki ekranı ve duyurular. Yalnızca siz verebilirsiniz.</span></span>'+sw(full)+'</div>':'')
        +(isSysAdmin()?'<div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;padding:9px 11px;border:1px solid var(--line);border-radius:9px"><span style="flex:1;font:500 11.5px var(--body);color:var(--ink-mut)">Şifre: <b style="color:var(--ink-dim)">'+(p.pinSelf?'kendi belirledi':'henüz belirlemedi')+'</b></span><button onclick="pinReset(\''+esc(s)+'\')" style="padding:6px 11px;border-radius:7px;border:1px solid rgba(255,176,32,.45);background:transparent;color:var(--amber);font:700 11px var(--body);cursor:pointer">🔑 Şifre sıfırla</button></div>':'')
        +'<button onclick="permRevoke(\''+esc(s)+'\')" style="width:100%;margin-bottom:10px;padding:9px;border-radius:9px;cursor:pointer;border:1px solid rgba(255,90,90,.4);background:transparent;color:#ff8a8a;font:700 11.5px var(--body)">🔒 Tüm cihazlardaki oturumlarını kapat</button>'
        +(full?'<div style="font:500 11.5px/1.5 var(--body);color:var(--ink-mut);padding:4px 4px 2px">Tam yetkili kişi aşağıdaki işlemlerin hepsine zaten erişir.</div>':'<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">'
        +PERM_PRESETS.map(ps=>'<button onclick="permPreset(\''+esc(s)+'\',\''+ps.id+'\')" style="border-radius:20px;padding:6px 11px;font:700 10.5px var(--body);cursor:pointer;border:1px solid '+(ps.id==='hic'?'rgba(255,90,90,.4)':'var(--line)')+';background:transparent;color:'+(ps.id==='hic'?'#ff8a8a':'var(--ink-dim)')+'">'+(ps.id==='hic'?'':'⚡ ')+esc(ps.l)+'</button>').join('')
        +'</div>'
        +PERMS.map(d=>{ const on=mine.indexOf(d.k)>=0;
          return '<div onclick="permToggle(\''+esc(s)+'\',\''+d.k+'\')" style="display:flex;align-items:center;gap:10px;padding:9px 4px;border-bottom:1px solid var(--line);cursor:pointer">'
            +'<span style="width:22px;text-align:center;font-size:14px">'+d.ic+'</span>'
            +'<span style="flex:1;font:500 12.5px/1.35 var(--body);color:'+(on?'var(--ink)':'var(--ink-dim)')+'">'+esc(d.l)+'</span>'+sw(on)+'</div>'; }).join(''))
        +'</div>':'')
      +'</div>';
  }).join('') || '<div style="padding:24px;text-align:center;color:var(--ink-mut);font-size:13px">Personel yok — önce Organizasyon sekmesinden Excel yükleyin.</div>';
  el.innerHTML='<div style="display:flex;gap:10px;background:rgba(255,176,32,.07);border:1px solid rgba(255,176,32,.28);border-radius:10px;padding:11px 13px;margin-bottom:14px">'
    +'<span style="font-size:16px">🔐</span><div style="font:400 12px/1.55 var(--body);color:var(--ink-dim)"><b style="color:var(--ink)">Her şeye erişim yalnızca sizde.</b> Kişinin adına dokunun, Ayarlar\'daki işlemleri tek tek açıp kapatın. Excel\'deki "Yönetici" rolü tek başına ayar yetkisi vermez; tam yetkiyi yalnızca admin hesabı verir. Değişiklikler işlem geçmişine yazılır ve sunucuda da denetlenir.</div></div>'
    +(function(){
      const gs=[['herkes','Herkes'],['takimhane','Takımhane'],['uretim','Üretim'],['nc','NC'],['muh','Üretim Mühendisi'],['yonetici','Yönetici']];
      const grp=permGroupList(_permGrp);
      return '<div style="background:var(--panel);border:1px solid var(--line);border-radius:11px;padding:12px;margin-bottom:16px">'
        +'<div style="font:800 12.5px var(--body);color:var(--ink);margin-bottom:9px">⚡ Toplu Yetki ve Paket</div>'
        +'<div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:10px">'+gs.map(g=>{ const on=_permGrp===g[0];
          return '<button onclick="permGrp(\''+g[0]+'\')" style="border-radius:20px;padding:5px 11px;font:700 10.5px var(--body);cursor:pointer;border:1px solid '+(on?'var(--teal)':'var(--line)')+';background:'+(on?'var(--teal)':'transparent')+';color:'+(on?'#06231e':'var(--ink-mut)')+'">'+g[1]+'</button>'; }).join('')+'</div>'
        +(function(){ const ci=PLAN_ORDER.indexOf(companyPlan());
         const cnt=PLAN_ORDER.map(function(pl){ return grp.filter(function(p){ return userPlanOf(p.sicil)===pl; }).length; });
         return '<div style="display:flex;align-items:center;gap:6px;padding:8px 2px 10px;flex-wrap:wrap"><span style="font:700 11px var(--body);color:var(--ink-dim);flex:1;min-width:120px">📦 Paket ata<span style="display:block;font:500 10px var(--body);color:var(--ink-mut);margin-top:2px">Temel '+cnt[0]+' · Plus '+cnt[1]+' · Pro '+cnt[2]+'</span></span>'
           +PLAN_ORDER.map(function(pl,ix){ const dis=ix>ci; return '<button '+(dis?'disabled':'')+' onclick="permPlanBulk(\''+pl+'\')" style="border-radius:7px;padding:6px 10px;font:700 10.5px var(--body);cursor:'+(dis?'not-allowed':'pointer')+';opacity:'+(dis?'.35':'1')+';border:1px solid var(--line);background:var(--bg2);color:var(--ink-dim)">'+PLAN_LABEL[pl]+'</button>'; }).join('')+'</div>'; })()
      +PERMS.map(d=>{ const has=grp.filter(p=>(pm[String(p.sicil)]||[]).indexOf(d.k)>=0).length;
          return '<div style="display:flex;align-items:center;gap:8px;padding:7px 2px;border-top:1px solid var(--line)">'
            +'<span style="width:20px;text-align:center">'+d.ic+'</span>'
            +'<span style="flex:1;min-width:0;font:500 12px/1.3 var(--body);color:var(--ink-dim)">'+esc(d.l)+'<span style="display:block;font:600 10px var(--body);color:var(--ink-mut);margin-top:2px">'+has+' / '+grp.length+' kişide açık</span></span>'
            +'<button onclick="permPick(\''+d.k+'\')" style="border-radius:7px;padding:6px 9px;font:700 10.5px var(--body);cursor:pointer;border:1px solid var(--line);background:transparent;color:var(--ink-dim);white-space:nowrap">Kişi seç</button>'
            +'<button onclick="permBulk(\''+d.k+'\',true)" style="border-radius:7px;padding:6px 9px;font:700 10.5px var(--body);cursor:pointer;border:1px solid rgba(34,194,166,.45);background:transparent;color:var(--teal);white-space:nowrap">Herkese ver</button>'
            +'<button onclick="permBulk(\''+d.k+'\',false)" style="border-radius:7px;padding:6px 9px;font:700 10.5px var(--body);cursor:pointer;border:1px solid rgba(255,90,90,.4);background:transparent;color:#ff8a8a;white-space:nowrap">Al</button></div>'; }).join('')
        +'</div>';
    })()
    +'<div style="font:700 10px/1 var(--body);letter-spacing:.8px;text-transform:uppercase;color:var(--ink-mut);margin:0 2px 8px">Kişi bazında · '+ppl.length+'</div>'
    +'<div style="margin-bottom:8px">'+_sbox('permList','İsim, sicil veya rol ara…',_permQ,'_permQ=this.value;')+'</div>'
    +'<div id="permList">'+rows+'</div>';
  filterRows('permList',_permQ);
}
var _permQ='';
var _orgQ='';
function orgFilter(v){
  _orgQ=v||''; const q=_dq(_orgQ); let n=0;
  document.querySelectorAll('tr[data-oq]').forEach(function(tr){ const ok=!q||tr.getAttribute('data-oq').indexOf(q)>=0; tr.style.display=ok?'':'none'; if(ok) n++; });
  const e=document.getElementById('orgNone'); if(e) e.style.display=(q&&!n)?'block':'none';
}
window.orgFilter=orgFilter;
window.renderPermPane=renderPermPane;

function cfgTab(id){
  ['genel','org','veri','eposta','denetim','yetki'].forEach(t=>{
    const p=document.getElementById('cfgp-'+t), b=document.getElementById('cfgt-'+t);
    if(p) p.style.display = (t===id?'block':'none');
    if(b){ b.style.color = (t===id?'var(--amber)':'var(--ink-mut)'); b.style.borderBottomColor = (t===id?'var(--amber)':'transparent'); }
  });
}
function renderSettings(){
  if(!store.config) store.config=JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  const m=document.getElementById('cfgModal');
  const pers=store.config.personnel||[], deps=store.config.departments||[], hold=store.config.holders||[];
  const isHMS=String(tenantCode||'').toUpperCase()==='HMS';

  m.innerHTML=`<div class="modal-h"><div><div class="mid">AYARLAR</div><div class="mt">Sürüm ${APP_VERSION} · Paket: <b style="color:var(--amber)">${PLAN_LABEL[currentPlan()]||currentPlan()}</b></div></div><button class="modal-x" onclick="closeCfg()">×</button></div>

  <div style="display:flex;gap:2px;padding:10px 18px 0;border-bottom:1px solid var(--line2);overflow-x:auto;flex-shrink:0;scrollbar-width:none">
    ${[['genel','🏠','Genel'],['org','🏭','Organizasyon'],['veri','💾','Veri'],['eposta','📧','E-posta'],['denetim','📋','Denetim'],['yetki','🔐','Yetkiler']].filter(([id])=>permTabs().indexOf(id)>=0).map(([id,ic,lb],i)=>
      `<button id="cfgt-${id}" onclick="cfgTab('${id}')" style="padding:9px 14px;border:0;background:none;cursor:pointer;white-space:nowrap;font:600 12.5px/1 var(--body);position:relative;bottom:-1px;border-bottom:2px solid ${i===0?'var(--amber)':'transparent'};color:${i===0?'var(--amber)':'var(--ink-mut)'}">${ic} ${lb}</button>`
    ).join('')}
  </div>

  <div class="modal-body" style="padding:18px 18px 8px">

    <div id="cfgp-genel">
      <div class="msec" data-perm="__admin"><h4>Güvenlik</h4>
        <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap">
          <button class="btn" onclick="showAdminPinSetup(false)" style="width:auto;padding:9px 16px">🔑 Yönetici Şifresini Değiştir</button>
          <div class="xls-note" style="margin:0">Yalnızca siz bilmelisiniz. Varsayılan 1234'ü mutlaka değiştirin.</div>
        </div>
      </div>
      <div class="msec" data-perm="__admin"><h4>Şirket Giriş Kodu</h4>
        <div id="accBox" style="color:var(--ink-mut);font-size:12.5px">Yükleniyor…</div>
        <div class="xls-note">Personel ilk girişte bu kodu yazar. Kod tahmin edilemeyecek biçimde üretilir; dışarıya sızdığını düşünürseniz yenileyin. Açık oturumlar etkilenmez.</div>
      </div>
      <div class="msec"><h4>Bildirimler (bu cihaz)</h4>
        <label style="display:flex;align-items:center;gap:10px;cursor:pointer"><input id="updMuteChk" type="checkbox" ${updMuted()?'':'checked'} onchange="setUpdMuted(!this.checked);notify('Kaydedildi',this.checked?'Talep güncelleme bildirimleri açık':'Talep güncelleme bildirimleri kapalı','ok')" style="width:18px;height:18px;accent-color:var(--amber)"> <span>Kendi taleplerim güncellenince bildirim göster</span></label>
        <div class="xls-note">Yalnızca sizin açtığınız taleplerdeki değişiklikler bildirilir. Bildirim kutusuna dokunarak ya da sağa kaydırarak kapatabilirsiniz.</div>
      </div>
      <div class="msec" data-perm="__admin"><h4>Personel Şifreleri</h4>
        <label style="display:flex;align-items:center;gap:10px;cursor:pointer;margin-bottom:10px"><input type="checkbox" ${store.config.requirePin!==false?'checked':''} onchange="setRequirePin(this.checked)" style="width:18px;height:18px"> <span style="font:600 13px var(--body);color:var(--ink)">Herkes için şifre zorunlu</span></label>
        <input id="pinQ" type="search" autocomplete="off" placeholder="🔍 İsim veya sicil ara…" oninput="renderPinList()" style="width:100%;margin:4px 0 8px;padding:10px 12px;border-radius:9px">
        <div id="pinList" style="max-height:320px;overflow:auto;border:1px solid var(--line2);border-radius:10px"></div>
        <div class="xls-note">Kendi şifresini belirlememiş kişi ilk girişte adını seçer ve şifresini kendisi belirler — geçici şifre gerekmez. Belirlenen şifreye Excel dokunmaz. Şifresini unutan kişi için Yetkiler'de adına dokunup "Şifre sıfırla" deyin; bir sonraki girişte yenisini belirler. Kimsenin şifresi görüntülenemez.</div>
      </div>
      <div class="msec" data-perm="__admin"><h4>Ekran Kilidi</h4>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
          <div class="field"><label>Ortak cihazlar</label><select onchange="setLockCfg('lockMin',this.value)">${[[0,'Kapalı'],[15,'15 dakika'],[60,'1 saat'],[480,'8 saat']].map(o=>`<option value="${o[0]}" ${(+(store.config.lockMin!=null?store.config.lockMin:15))===o[0]?'selected':''}>${o[1]}</option>`).join('')}</select></div>
          <div class="field"><label>"Açık kalsın" cihazlar</label><select onchange="setLockCfg('lockMinRem',this.value)">${[[0,'Kapalı'],[15,'15 dakika'],[60,'1 saat'],[480,'8 saat']].map(o=>`<option value="${o[0]}" ${(+(store.config.lockMinRem!=null?store.config.lockMinRem:0))===o[0]?'selected':''}>${o[1]}</option>`).join('')}</select></div>
        </div>
        <div class="xls-note">İşlem yapılmadığında ekran kilitlenir ve PIN sorulur. Kaybolan telefon için Yetkiler'den kişinin oturumlarını uzaktan kapatabilirsiniz.</div>
      </div>
      <div class="msec" data-perm="brand"><h4>Marka / Logo</h4>
        <div style="display:flex;align-items:center;gap:16px;flex-wrap:wrap">
          <div style="background:#fff;border-radius:8px;padding:8px 14px;display:grid;place-items:center;min-width:130px;min-height:56px"><img id="brandLogoPreview" src="${brandLogoSrc()}" style="max-height:40px;max-width:170px;object-fit:contain"></div>
          <div style="display:flex;gap:10px;flex-wrap:wrap">
            <button class="btn" onclick="document.getElementById('brandLogoInput').click()" style="width:auto;padding:9px 16px">⬆ Logo Yükle</button>
            <button class="btn ghost" onclick="resetBrandLogo()" style="width:auto;padding:9px 16px">↺ Varsayılana Dön</button>
          </div>
          <input type="file" id="brandLogoInput" accept="image/*" style="display:none" onchange="uploadBrandLogo(this)">
        </div>
        <div class="xls-note">PNG/JPG yükleyin (saydam PNG önerilir, ~700 KB altı). Logo başlıkta ve raporlarda görünür.</div>
      </div>
      <div class="msec" data-perm="reset"><h4 style="color:var(--red)">Tehlikeli Bölge</h4>
        <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap">
          <button class="btn ghost" onclick="if(confirm('Tüm ayarlar (bölüm/tezgah/tutucu/personel) varsayılana dönsün mü?')){resetConfig()}" style="width:auto;padding:9px 16px;color:var(--red);border-color:rgba(255,90,90,.4)">Varsayılana Dön</button>
          <div class="xls-note" style="margin:0">Bölüm, tezgah, tutucu ve personel sıfırlanır. <b>Talepler silinmez.</b></div>
        </div>
      </div>
    </div>

    <div id="cfgp-org" style="display:none">
      <div class="msec"><h4>Elle Ekle</h4>
        <div class="excel-btns">
          <button class="btn" onclick="openPersonWiz()">＋ Kişi Ekle</button>
          <button class="btn ghost" onclick="openDeptWiz()">＋ Bölüm / Tezgah</button>
          <button class="btn ghost" onclick="openHolderWiz()">＋ Tutucu</button>
        </div>
        <div class="xls-note">Adım adım sorar; Excel gerekmez. Listede bir kişiye, bölüme veya tutucuya dokunarak düzenleyebilir ya da silebilirsiniz.</div>
      </div>
      <div class="msec"><h4>Excel ile Güncelle</h4>
        <div class="excel-btns">
          <button class="btn" onclick="downloadTemplate()">⬇ Şablonu İndir</button>
          <button class="btn ghost" onclick="document.getElementById('xlsInput').click()">⬆ Excel / CSV Yükle</button>
          ${isHMS ? '<button class="btn" onclick="loadSampleTemplate(this)" style="background:#22c2a6;color:#06231e">📥 Örnek Şablonu Yükle</button>' : ''}
        </div>
        <div class="xls-note">Dört sayfa: <code>Tezgahlar</code> (Bölüm, Tezgah) · <code>Tutucular</code> (Tutucu) · <code>Personel</code> (Sicil, Ad, Soyad, Rol, Bölüm, PIN) · <code>Katalog</code> (HMS Kod, Tanım, Tip, Stok). Rol = Üretim / Üretim Mühendisi / Takımhane / NC Mühendis / Yönetici. Üretim personelinde <b>Bölüm</b> doldurulursa kişi yalnız kendi bölümünü görür. Mevcut talepler korunur.</div>
      </div>
      <div class="msec"><h4>Personel (${pers.length})'+(isSysAdmin()?' <button onclick="roleBulk()" style="margin-left:8px;border-radius:20px;padding:4px 10px;font:700 10.5px var(--body);cursor:pointer;border:1px solid #ffb020;background:rgba(255,176,32,.12);color:#ffb020">👥 Toplu rol değiştir</button>':'')+'</h4><input id="orgQ" value="${esc(_orgQ)}" oninput="orgFilter(this.value)" placeholder="🔍 İsim, sicil, rol veya bölüm ara…" autocomplete="off" style="width:100%;margin:0 0 9px;padding:10px 12px;border-radius:9px;border:1px solid var(--line);background:var(--bg2);color:var(--ink);font:500 13px var(--body)"><div id="orgNone" style="display:none;padding:14px;text-align:center;color:var(--ink-mut);font-size:12.5px">Eşleşen kişi yok.</div><div class="cfg-block">
        <table class="ktab"><thead><tr><th>Sicil</th><th>Ad Soyad</th><th>Rol</th><th>Bölüm</th><th>PIN</th></tr></thead><tbody>
        ${pers.map(p=>{ const r=normRole(p.rol); return `<tr data-oq="${_dq(userName(p)+' '+p.sicil+' '+(ROLE_LABEL[r]||p.rol)+' '+((p.bolumler&&p.bolumler.length?p.bolumler:[p.bolum||'']).join(' ')))}" onclick="openPersonWiz('${esc(String(p.sicil)).replace(/'/g,'')}')" style="cursor:pointer" title="Düzenle"><td class="mono">${esc(p.sicil)}</td><td>${esc(userName(p))}</td><td><span class="role-badge rb-${r}" style="margin:0">${ROLE_LABEL[r]}</span></td><td>${esc((p.bolumler&&p.bolumler.length?p.bolumler:(p.bolum?[p.bolum]:[])).join(' + ')||'—')}</td><td class="mono">${(p.pinVar||p.pin)?'••••':'—'}</td></tr>`; }).join('')||'<tr><td colspan="5" style="color:var(--ink-mut);text-align:center;padding:14px">Personel yok — Excel yükleyin.</td></tr>'}
        </tbody></table></div></div>
      <div class="msec"><h4>Bölümler & Tezgahlar (${deps.length})</h4><div class="cfg-block">
        ${deps.map(d=>`<div class="cfg-dep" onclick="openDeptWiz('${esc(d.name).replace(/'/g,'')}')" style="cursor:pointer" title="Düzenle"><div class="cdn">${esc(d.name)}</div><div class="cdm">${d.machines.length?d.machines.map(esc).join(' · '):'<span style="color:var(--ink-mut)">tezgah yok</span>'}</div></div>`).join('')||'<div style="padding:12px;color:var(--ink-mut);font-size:13px">Bölüm yok.</div>'}
      </div></div>
      <div class="msec"><h4>Tutucular (${hold.length})</h4><div class="pillrow">${hold.map(h=>`<span class="pill2" onclick="removeHolder('${esc(h).replace(/'/g,'')}')" style="cursor:pointer" title="Silmek için dokunun">${esc(h)} <span style="opacity:.55">×</span></span>`).join('')||'<span style="color:var(--ink-mut)">—</span>'}</div></div>
    </div>

    <div id="cfgp-yetki" style="display:none"></div>

    <div id="cfgp-veri" style="display:none">
      <div class="msec" data-perm="export"><h4>Yedek Al</h4>
        <div class="excel-btns">
          <button class="btn" onclick="exportMyData('json')">💾 Tam Yedek (JSON)</button>
          <button class="btn ghost" onclick="exportMyData('xlsx')">📊 Tüm Talepler (Excel)</button>
        </div>
        <div class="xls-note">Şirketinizin tüm verisi sizindir — istediğiniz an indirin. JSON geri yüklenebilir; Excel raporlama içindir.</div>
      </div>
      <div class="msec" data-perm="restore"><h4>Geri Yükle</h4>
        <button class="btn ghost" onclick="document.getElementById('bkInput').click()" style="width:auto;padding:9px 16px">⬆ JSON Yedek Dosyası Seç</button>
        <div class="xls-note">Mevcut veriyle birleştirilir — her kayıttan en güncel olanı korunur.</div>
      </div>
      <div class="msec"><h4>Otomatik Yedek</h4>
        <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap">
          <span style="background:rgba(34,194,166,.12);color:var(--teal);padding:5px 11px;border-radius:7px;font:700 11.5px var(--body)">✓ Aktif</span>
          <div class="xls-note" style="margin:0">Sunucu her gün <code>backups/</code> klasörüne otomatik yedek alır.</div>
        </div>
      </div>
    </div>

    <div id="cfgp-eposta" style="display:none">
      <div id="em_status" style="margin-bottom:14px"></div>
      <div class="msec"><h4>Gönderici Hesabı</h4>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px">
          <div class="field" style="grid-column:1/-1" data-em-edit><label>Hazır ayar</label>
            <select id="em_preset" onchange="mailPreset(this.value);this.value=''"><option value="">Seçin… (sunucu/port otomatik dolar)</option><option value="gmail">Gmail</option><option value="yandex">Yandex</option><option value="yaani">Yaani Mail</option></select></div>
          <div class="field"><label>Sunucu (Host)</label><input id="em_host" placeholder="smtp.gmail.com" autocomplete="off" oninput="mailHint()"></div>
          <div class="field"><label>Port</label><select id="em_port"><option value="465">465 (SSL)</option><option value="587">587 (STARTTLS)</option><option value="2525">2525</option></select></div>
          <div class="field"><label>Gönderici e-posta</label><input id="em_user" placeholder="rapor@firmaniz.com" type="email" autocomplete="off" oninput="mailHint()"></div>
          <div class="field"><label>Uygulama şifresi</label><input id="em_pass" type="password" placeholder="Uygulama şifresi" autocomplete="new-password"></div>
          <div class="field" style="grid-column:1/-1"><label>Gönderen adı <span class="hint">(isteğe bağlı)</span></label><input id="em_from" placeholder="Firma Takımhane" autocomplete="off"></div>
        </div>
        <div id="em_hint" class="xls-note" style="display:none;margin-top:8px"></div>
        <div class="xls-note">Şifre sunucuda şifreli saklanır, kimseye gösterilmez. Hesabı kaldırmak için sunucu alanını boşaltıp kaydedin.</div>
      </div>
      <div class="msec"><h4>Rapor Alıcıları</h4>
        <div style="display:flex;flex-direction:column;gap:9px">
          <div class="field"><label>🌐 Genel Rapor <span class="hint">(virgülle ayır)</span></label><input id="em_genel" placeholder="mudur@firma.com, yonetici@firma.com"></div>
          <div class="field"><label>👷 Üretim Raporu</label><input id="em_uretim" placeholder="uretim@firma.com"></div>
          <div class="field"><label>⚙ NC Mühendislik Raporu</label><input id="em_nc" placeholder="nc@firma.com"></div>
          <div class="field"><label>↩ Yanıt adresi <span class="hint">(rapora "yanıtla" denince cevap buraya gelir)</span></label><input id="em_reply" type="email" placeholder="takimhane@firma.com"></div>
        </div>
      </div>
      <div class="msec"><h4>Otomatik Rapor</h4>
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
          <select id="em_freq" style="width:auto" onchange="emFreqUI()"><option value="">Kapalı</option><option value="daily">Her gün</option><option value="weekly">Her hafta</option><option value="monthly">Her ay (ayın 1'i)</option></select>
          <select id="em_day" style="width:auto"><option value="1">Pazartesi</option><option value="2">Salı</option><option value="3">Çarşamba</option><option value="4">Perşembe</option><option value="5">Cuma</option><option value="6">Cumartesi</option><option value="0">Pazar</option></select>
          <input id="em_time" type="text" inputmode="numeric" maxlength="5" placeholder="ss:dd" value="08:00" style="width:90px;text-align:center" title="24 saat, ör. 07:30">
        </div>
        <div id="em_freqNote" class="xls-note"></div>
        <div id="em_last" class="xls-note"></div>
      </div>
      <div class="excel-btns" data-em-edit>
        <button class="btn" onclick="saveEmailCfg()">💾 Kaydet</button>
        <button class="btn ghost" onclick="loadEmailCfgUI()">↺ Yenile</button>
      </div>
      <details class="msec" id="em_subsBox" style="margin-top:14px"><summary style="cursor:pointer;list-style:none;display:flex;align-items:center;gap:8px"><h4 style="margin:0;flex:1">👥 Rol Bazlı Rapor Abonelikleri</h4><span id="em_subsSum" style="font-size:12px;color:var(--ink-mut)"></span><span aria-hidden="true" style="color:var(--ink-mut)">▾</span></summary>
        <div class="xls-note" style="margin:10px 0">Herkese kendi bölümünün raporu. Performans + OEE seçilirse ikisi <b>tek e-postada</b> gider: üstte özet, altta iki rapor, iki PDF ekte. Düzenlemek için satıra dokunun.</div>
        <div id="em_subs"></div>
        <div class="excel-btns" data-em-edit style="margin-top:8px">
          <button class="btn" onclick="emSubEdit(-1)">＋ Abonelik ekle</button>
          <button class="btn ghost" onclick="emSubDraft()">🏭 Her bölüm için taslak</button>
        </div>
      </details>
      <details class="msec" style="margin-top:14px"><summary style="cursor:pointer;list-style:none;display:flex;align-items:center;gap:8px"><h4 style="margin:0;flex:1">🕘 Gönderim Geçmişi</h4><span aria-hidden="true" style="color:var(--ink-mut)">▾</span></summary><div id="em_log" class="xls-note" style="margin-top:10px">—</div></details>
      <div class="msec" style="margin-top:14px"><h4>Bağlantıyı Dene</h4>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          <input id="em_testTo" type="email" placeholder="test@firma.com" style="flex:1;min-width:200px">
          <button class="btn ghost" id="em_testBtn" onclick="mailTest()" style="width:auto" data-em-edit>✉ Test maili gönder</button>
        </div>
        <div class="xls-note">Test öncesi ekrandaki ayarlar otomatik kaydedilir.</div>
      </div>
    </div>

    <div id="cfgp-denetim" style="display:none">
      <div class="msec"><h4>İşlem Geçmişi</h4>
        <div style="max-height:340px;overflow:auto;border:1px solid var(--line2);border-radius:10px">
          ${(store.audit&&store.audit.length)?store.audit.slice(0,120).map(a=>`<div style="display:flex;gap:10px;padding:9px 12px;border-bottom:1px solid var(--line);font-size:12.5px">
            <span style="font-family:var(--mono);color:var(--ink-mut);white-space:nowrap">${fmtFull(a.ts)}</span>
            <span style="flex:1;color:var(--ink)"><b>${esc(a.action)}</b>${a.detail?' · '+esc(a.detail):''}</span>
            <span style="color:var(--ink-dim);white-space:nowrap">${esc(a.by||'')}</span>
          </div>`).join(''):'<div style="padding:16px;color:var(--ink-mut);font-size:13px;text-align:center">Henüz işlem kaydı yok.</div>'}
        </div>
        <div class="xls-note">Kim, ne zaman, hangi talepte ne yaptı — son 500 işlem kaydedilir.</div>
      </div>
    </div>

  </div>
  <div class="modal-foot"><button class="btn" onclick="closeCfg()">Kapat</button></div>`;
  loadEmailCfgUI();
  m.querySelectorAll('[data-perm]').forEach(el=>{ const k=el.getAttribute('data-perm'); if(k==='__admin'?!isSysAdmin():!can(k)) el.style.display='none'; });
  if(isSysAdmin()) renderPermPane();
  if(_orgQ) setTimeout(function(){ orgFilter(_orgQ); },0);
  const _t=permTabs(); if(_t.length) cfgTab(_t[0]);
  try{ setTimeout(loadAccBox,0); setTimeout(renderPinList,0); }catch(e){}
}

/* ═══ ADIM ADIM EKLEME SİHİRBAZI (kişi · bölüm/tezgah · tutucu) ═══ */
var _wz=null;
function openWiz(cfg){ _wz={cfg:cfg, step:0, d:Object.assign({}, cfg.data||{})}; _wzRender(); }
function _wzStep(){ return _wz.cfg.steps[_wz.step]; }
function _wzVal(){
  var s=_wzStep(), el=document.getElementById('wzIn');
  if(s.type==='text'||s.type==='pin'){ if(el) _wz.d[s.k]=el.value.trim(); }
}
function _wzCheck(){
  var s=_wzStep(), v=_wz.d[s.k];
  if(!s.optional && (v==null || v==='' || (Array.isArray(v)&&!v.length))) return s.req||'Bu alan zorunlu';
  if(s.validate){ var e=s.validate(v,_wz.d); if(e) return e; }
  return '';
}
function wzNext(){
  _wzVal(); var e=_wzCheck();
  if(e){ var er=document.getElementById('wzErr'); if(er){ er.textContent=e; er.style.display='block'; } return; }
  if(_wz.step<_wz.cfg.steps.length){ _wz.step++; }
  _wzRender();
}
function wzBack(){ _wzVal(); if(_wz.step>0){ _wz.step--; _wzRender(); } }
function wzPick(v){ var s=_wzStep(); _wz.d[s.k]=v; wzNext(); }
function wzToggle(v){ var s=_wzStep(), a=(_wz.d[s.k]||[]).slice(), i=a.indexOf(v); if(i>=0) a.splice(i,1); else a.push(v); _wz.d[s.k]=a; _wzRender(); }
function wzGo(i){ _wzVal(); _wz.step=i; _wzRender(); }
function wzSave(){ var r=_wz.cfg.onSave(_wz.d); if(r!==false){ var o=document.getElementById('wzOv'); if(o) o.remove(); _wz=null; } }
function wzDelete(){ if(_wz.cfg.onDelete && _wz.cfg.onDelete(_wz.d)!==false){ var o=document.getElementById('wzOv'); if(o) o.remove(); _wz=null; } }
window.wzNext=wzNext; window.wzBack=wzBack; window.wzPick=wzPick; window.wzToggle=wzToggle; window.wzGo=wzGo; window.wzSave=wzSave; window.wzDelete=wzDelete;

function _wzRender(){
  var c=_wz.cfg, n=c.steps.length, sum=_wz.step>=n;
  var bar='<div style="display:flex;gap:4px;padding:0 15px 12px">'+c.steps.concat([{}]).map(function(x,i){ return '<span style="flex:1;height:4px;border-radius:2px;background:'+(i<=_wz.step?'var(--amber)':'var(--line2)')+'"></span>'; }).join('')+'</div>';
  var body='', foot='';
  if(!sum){
    var s=_wzStep(), v=_wz.d[s.k];
    body='<div style="font:700 10.5px var(--body);letter-spacing:.8px;color:var(--ink-mut);text-transform:uppercase">Adım '+(_wz.step+1)+' / '+n+(s.optional?' · isteğe bağlı':'')+'</div>'
      +'<div style="font:800 18px/1.3 var(--body);color:var(--ink);margin:6px 0 4px">'+s.label+'</div>'
      +(s.hint?'<div style="font:400 12px/1.5 var(--body);color:var(--ink-mut);margin-bottom:12px">'+s.hint+'</div>':'<div style="height:10px"></div>');
    if(s.type==='text'||s.type==='pin'){
      body+='<input id="wzIn" value="'+esc(v||'')+'" placeholder="'+esc(s.ph||'')+'" autocomplete="off" data-lpignore="true" data-form-type="other" name="wz-'+s.k+'-'+Date.now()+'"'+(s.type==='pin'?' inputmode="text" style="width:100%;font:700 18px ui-monospace,monospace;letter-spacing:4px;-webkit-text-security:disc"':' style="width:100%;font-size:15px"')+' onkeydown="if(event.key===\'Enter\'){event.preventDefault();wzNext();}">';
    } else if(s.type==='choice'){
      body+='<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">'+s.options.map(function(o){ var on=v===o.v;
        return '<button onclick="wzPick(\''+esc(o.v)+'\')" style="padding:14px 10px;border-radius:11px;cursor:pointer;text-align:left;border:1px solid '+(on?'var(--teal)':'var(--line)')+';background:'+(on?'rgba(34,194,166,.13)':'var(--panel)')+';color:var(--ink)"><span style="font-size:18px">'+(o.ic||'')+'</span><span style="display:block;font:700 13px var(--body);margin-top:5px">'+esc(o.l)+'</span>'+(o.d?'<span style="display:block;font:400 10.5px/1.35 var(--body);color:var(--ink-mut);margin-top:3px">'+esc(o.d)+'</span>':'')+'</button>'; }).join('')+'</div>';
    } else if(s.type==='multi'){
      var opts=typeof s.options==='function'?s.options(_wz.d):s.options;
      body+=opts.length?'<div style="display:flex;gap:7px;flex-wrap:wrap">'+opts.map(function(o){ var on=(v||[]).indexOf(o)>=0;
        return '<button onclick="wzToggle(\''+esc(o).replace(/'/g,"\\'")+'\')" style="border-radius:20px;padding:8px 13px;font:600 12px var(--body);cursor:pointer;border:1px solid '+(on?'var(--teal)':'var(--line)')+';background:'+(on?'rgba(34,194,166,.15)':'transparent')+';color:'+(on?'var(--teal)':'var(--ink-dim)')+'">'+(on?'✓ ':'')+esc(o)+'</button>'; }).join('')+'</div>'
        :'<div style="font:500 12px var(--body);color:var(--ink-mut)">Seçenek yok.</div>';
    }
    body+='<div id="wzErr" style="display:none;font:600 12px var(--body);color:#ff7a7a;margin-top:10px"></div>';
    foot=(_wz.step>0?'<button onclick="wzBack()" class="btn ghost" style="width:auto;padding:11px 18px">‹ Geri</button>':'<span></span>')
      +(s.type==='choice'?'':'<button onclick="wzNext()" class="btn" style="width:auto;padding:11px 22px">'+(s.optional&&!(v&&v.length)?'Atla ›':'İleri ›')+'</button>');
  } else {
    body='<div style="font:800 18px var(--body);color:var(--ink);margin-bottom:12px">Kontrol edin</div>'
      +c.steps.map(function(s,i){ var v=_wz.d[s.k], t=Array.isArray(v)?v.join(', '):(s.type==='pin'?(v?'••••':''):(s.show?s.show(v):v));
        return '<div onclick="wzGo('+i+')" style="display:flex;gap:10px;padding:10px 2px;border-bottom:1px solid var(--line);cursor:pointer"><span style="flex:0 0 38%;font:600 11.5px var(--body);color:var(--ink-mut)">'+s.label.replace(/\?$/,'')+'</span><span style="flex:1;font:600 13px var(--body);color:'+(t?'var(--ink)':'var(--ink-mut)')+'">'+esc(t||'—')+'</span><span style="color:var(--ink-mut)">✎</span></div>'; }).join('');
    foot=(c.onDelete?'<button onclick="wzDelete()" class="btn ghost" style="width:auto;padding:11px 14px;color:#ff8a8a;border-color:rgba(255,90,90,.4)">Sil</button>':'<button onclick="wzBack()" class="btn ghost" style="width:auto;padding:11px 18px">‹ Geri</button>')
      +'<button onclick="wzSave()" class="btn" style="width:auto;padding:11px 22px">✓ '+(c.saveL||'Kaydet')+'</button>';
  }
  _ov('wzOv', _hdr(c.ic||'＋', c.title)+'<div style="padding:12px 0 0">'+bar+'</div><div style="padding:4px 18px 16px;overflow:auto">'+body+'</div>'
    +'<div style="display:flex;justify-content:space-between;gap:10px;padding:12px 15px;border-top:1px solid var(--line2);flex-shrink:0">'+foot+'</div>', 50);
  var i=document.getElementById('wzIn'); if(i){ i.focus(); var L=i.value.length; try{ i.setSelectionRange(L,L); }catch(e){} }
}

function _orgSaved(msg){
  store.cfgUpd=now(); if(typeof forceCfgPush==='function') forceCfgPush(); save();
  try{ refreshConfigUI(); }catch(e){} renderAll(); renderSettings(); cfgTab('org');
  notify('Kaydedildi', msg, 'ok');
}
var ROLE_OPTS=[{v:'Üretim',l:'Üretim',ic:'🏭',d:'Talep açar, kendi bölümünü görür'},{v:'Üretim Mühendisi',l:'Üretim Mühendisi',ic:'👷',d:'Üretim yetkileri + bölüm tezgahlarının bildirimleri'},{v:'NC Mühendis',l:'NC Mühendis',ic:'⚙',d:'NC talebi açar'},{v:'Takımhane',l:'Takımhane',ic:'🔧',d:'Talepleri hazırlar'},{v:'Yönetici',l:'Yönetici',ic:'👔',d:'Her şeyi görür; ayar yetkisi ayrı verilir'}];

/* ── Kişi ── */
function openPersonWiz(sicil){
  if(!can('org')){ notify('Yetki yok','Personel ekleme yetkiniz yok','err'); return; }
  var ex=sicil?getPerson(sicil):null, deps=((store.config&&store.config.departments)||[]).map(function(d){ return d.name; });
  var data=ex?{sicil:String(ex.sicil),ad:ex.ad||'',soyad:ex.soyad||'',rol:ex.rol||'Üretim',bolumler:(ex.bolumler&&ex.bolumler.length?ex.bolumler:(ex.bolum?[ex.bolum]:[])).slice(),pin:''}:{rol:'Üretim',bolumler:[]};
  openWiz({ic:'👤', title:ex?'Kişiyi Düzenle':'Yeni Kişi', data:data, saveL:ex?'Güncelle':'Kişiyi Ekle',
    steps:[
      {k:'sicil',label:'Sicil numarası?',type:'text',ph:'Örn. 1195',hint:'Kişinin şirketteki sicil numarası. Giriş ekranında bu numarayla bulunur.',
        validate:function(v){ if(!/^[A-Za-z0-9._-]{1,20}$/.test(v)) return 'Yalnızca harf, rakam, nokta, tire'; if((!ex||String(ex.sicil)!==v) && getPerson(v)) return 'Bu sicil zaten kayıtlı: '+userName(getPerson(v)); }},
      {k:'ad',label:'Adı?',type:'text',ph:'Örn. Emre'},
      {k:'soyad',label:'Soyadı?',type:'text',ph:'Örn. Aksüt',optional:true},
      {k:'rol',label:'Görevi?',type:'choice',options:ROLE_OPTS},
      {k:'bolumler',label:'Sorumlu olduğu bölümler?',type:'multi',optional:true,options:deps,
        hint:'Üretim personeli yalnızca seçtiği bölümlerin taleplerini görür. Birden çok seçebilirsiniz; boş bırakırsanız hepsini görür.'},
      {k:'pin',label:ex?'Yeni PIN?':'Giriş PIN\'i?',type:'pin',optional:true,ph:'••••',
        hint:ex?(ex.pinVar||ex.pin?'Mevcut PIN korunur. Değiştirmek için yeni PIN yazın.':'Şu an PIN yok. Boş bırakırsanız PIN sorulmaz.'):'Boş bırakırsanız giriş yaparken PIN sorulmaz. Harf ve rakam kullanılabilir.',
        validate:function(v){ if(v && v.length<4) return 'PIN en az 4 karakter olmalı'; }}
    ],
    onSave:function(d){
      var pers=(store.config.personnel||[]).filter(function(p){ return String(p.sicil)!==String(ex?ex.sicil:d.sicil); });
      var np={sicil:d.sicil, ad:d.ad, soyad:d.soyad||'', rol:d.rol, bolum:(d.bolumler||[])[0]||'', bolumler:(d.bolumler||[]).slice()};
      if(d.pin) np.pin=d.pin; else if(ex && (ex.pinVar||ex.pin)){ np.pinVar=true; if(ex.pin) np.pin=ex.pin; } else np.pinVar=false;
      pers.push(np); store.config.personnel=pers;
      if(ex && String(ex.sicil)!==String(d.sicil) && store.config.perms && store.config.perms[ex.sicil]){ store.config.perms[d.sicil]=store.config.perms[ex.sicil]; delete store.config.perms[ex.sicil]; }
      try{ logAudit(ex?'Kişi güncellendi':'Kişi eklendi', d.ad+' '+(d.soyad||'')+' · '+d.sicil); }catch(e){}
      _orgSaved(d.ad+' '+(d.soyad||'')+(ex?' güncellendi':' eklendi'));
    },
    onDelete:ex&&String(ex.sicil)!=='admin'&&!(currentUser&&String(currentUser.sicil)===String(ex.sicil))?function(){
      if(!confirm(userName(ex)+' silinsin mi?\nAçtığı talepler silinmez.')) return false;
      store.config.personnel=(store.config.personnel||[]).filter(function(p){ return String(p.sicil)!==String(ex.sicil); });
      if(store.config.perms) delete store.config.perms[String(ex.sicil)];
      try{ logAudit('Kişi silindi', userName(ex)+' · '+ex.sicil); }catch(e){}
      _orgSaved(userName(ex)+' silindi');
    }:null
  });
}
/* ── Bölüm / tezgah ── */
function openDeptWiz(name){
  if(!can('org')){ notify('Yetki yok','','err'); return; }
  var deps=(store.config.departments||[]), ex=name?deps.find(function(d){ return d.name===name; }):null;
  openWiz({ic:'🏭', title:ex?'Bölümü Düzenle':'Yeni Bölüm / Tezgah', saveL:ex?'Güncelle':'Ekle',
    data:ex?{ad:ex.name, tezgah:(ex.machines||[]).join(', ')}:{},
    steps:[
      {k:'ad',label:'Bölüm adı?',type:'text',ph:'Örn. Küçük 5 Eksen',hint:'Var olan bir bölümün adını yazarsanız tezgahlar o bölüme eklenir.'},
      {k:'tezgah',label:'Tezgah kodları?',type:'text',optional:true,ph:'Örn. 1101, 1102, 1103',hint:'Virgülle ayırarak birden çok tezgah yazabilirsiniz.'}
    ],
    onSave:function(d){
      var list=String(d.tezgah||'').split(/[,;\n]+/).map(function(x){ return x.trim(); }).filter(Boolean);
      var all=store.config.departments=(store.config.departments||[]).slice();
      var tgt=all.find(function(x){ return normTr(x.name)===normTr(ex?ex.name:d.ad); });
      if(tgt){ tgt.name=d.ad; tgt.machines=ex?list:Array.from(new Set((tgt.machines||[]).concat(list))); }
      else all.push({name:d.ad, machines:list});
      try{ logAudit(ex?'Bölüm güncellendi':'Bölüm eklendi', d.ad+' · '+list.length+' tezgah'); }catch(e){}
      _orgSaved(d.ad+' kaydedildi');
    },
    onDelete:ex?function(){
      if(!confirm(ex.name+' bölümü silinsin mi?\nTalepler silinmez.')) return false;
      store.config.departments=(store.config.departments||[]).filter(function(x){ return x.name!==ex.name; });
      _orgSaved(ex.name+' silindi');
    }:null
  });
}
/* ── Tutucu ── */
function openHolderWiz(){
  if(!can('org')){ notify('Yetki yok','','err'); return; }
  openWiz({ic:'🔩', title:'Yeni Tutucu', saveL:'Ekle', data:{},
    steps:[{k:'ad',label:'Tutucu adı?',type:'text',ph:'Örn. HSK-A63 ER32',hint:'Virgülle ayırarak birden çok tutucu ekleyebilirsiniz.'}],
    onSave:function(d){
      var list=String(d.ad||'').split(/[,;\n]+/).map(function(x){ return x.trim(); }).filter(Boolean);
      store.config.holders=Array.from(new Set((store.config.holders||[]).concat(list)));
      _orgSaved(list.length+' tutucu eklendi');
    }});
}
function removeHolder(h){
  if(!can('org')) return;
  if(!confirm(h+' tutucusu listeden silinsin mi?')) return;
  store.config.holders=(store.config.holders||[]).filter(function(x){ return x!==h; });
  _orgSaved(h+' silindi');
}
window.openPersonWiz=openPersonWiz; window.openDeptWiz=openDeptWiz; window.openHolderWiz=openHolderWiz; window.removeHolder=removeHolder;

function resetConfig(){ if(!can('reset')){ notify('Yetki yok','','err'); return; } const _pm=store.config&&store.config.perms; store.config=JSON.parse(JSON.stringify(DEFAULT_CONFIG)); if(_pm) store.config.perms=_pm; store.cfgUpd=now(); forceCfgPush(); save(); refreshConfigUI(); renderAll(); renderSettings(); notify('Sıfırlandı','Varsayılan bölüm/tezgah/tutucu yüklendi','ok'); }

function downloadTemplate(){ try{
  const wb=XLSX.utils.book_new(); const rows=[];
  store.config.departments.forEach(d=>{ if(d.machines.length) d.machines.forEach(m=>rows.push({'Bölüm':d.name,'Tezgah':m})); else rows.push({'Bölüm':d.name,'Tezgah':''}); });
  const ws1=XLSX.utils.json_to_sheet(rows.length?rows:[{'Bölüm':'','Tezgah':''}]); ws1['!cols']=[{wch:22},{wch:24}];
  XLSX.utils.book_append_sheet(wb,ws1,'Tezgahlar');
  const ws2=XLSX.utils.json_to_sheet(store.config.holders.map(h=>({'Tutucu':h}))); ws2['!cols']=[{wch:22}];
  XLSX.utils.book_append_sheet(wb,ws2,'Tutucular');
  /* Güvenlik: mevcut PIN'ler dışa aktarılmaz — boş bırakılan PIN sunucudaki mevcut değeri korur */
  const prs=[];
  (store.config.personnel||[]).forEach(p=>{
    const bl=(p.bolumler&&p.bolumler.length)?p.bolumler:[p.bolum||''];
    bl.forEach(b=>prs.push({'Sicil':p.sicil,'Ad':p.ad,'Soyad':p.soyad,'Rol':p.rol,'Bölüm':b||'','PIN':''}));
  });
  const ws3=XLSX.utils.json_to_sheet(prs.length?prs:[{'Sicil':'','Ad':'','Soyad':'','Rol':'Üretim','Bölüm':'','PIN':''}]); ws3['!cols']=[{wch:12},{wch:16},{wch:16},{wch:14},{wch:20},{wch:8}];
  XLSX.utils.book_append_sheet(wb,ws3,'Personel');
  const cat=catalog().map(c=>({'HMS Kod':c.kod,'Tanım':c.tanim||'','Tip':c.tip||'','Stok':c.stok==null?'':c.stok}));
  const ws4=XLSX.utils.json_to_sheet(cat.length?cat:[{'HMS Kod':'','Tanım':'','Tip':'','Stok':''}]); ws4['!cols']=[{wch:16},{wch:34},{wch:14},{wch:8}];
  XLSX.utils.book_append_sheet(wb,ws4,'Katalog');
  XLSX.writeFile(wb,'takimhane_sablon.xlsx'); notify('Şablon indirildi','takimhane_sablon.xlsx','ok');
}catch(e){ notify('Hata','Şablon oluşturulamadı','err'); } }

function loadSampleTemplate(btn){
  const old=btn.textContent; btn.textContent='⏳ Yükleniyor…'; btn.disabled=true;
  fetch('sablon.xlsx',{cache:'no-store'})
    .then(r=>{ if(!r.ok) throw new Error('yok'); return r.blob(); })
    .then(b=>{ importExcel(new File([b],'sablon.xlsx')); btn.textContent=old; btn.disabled=false; })
    .catch(()=>{ notify('Bulunamadı','Örnek şablon sunucuda yok','err'); btn.textContent=old; btn.disabled=false; });
}
document.getElementById('xlsInput').onchange=(e)=>{ const f=e.target.files[0]; if(f&&!can('org')){ notify('Yetki yok','Liste yükleme yetkiniz yok','err'); e.target.value=''; return; } if(f) importExcel(f); e.target.value=''; };
function importExcel(file){ const reader=new FileReader();
  reader.onload=(ev)=>{ try{
    const wb=XLSX.read(ev.target.result,{type:'array'});
    const norm=s=>(''+s).toLocaleLowerCase('tr').replace(/ı/g,'i').replace(/ö/g,'o').replace(/ü/g,'u').replace(/ş/g,'s').replace(/ç/g,'c').replace(/ğ/g,'g').trim();
    let shT=wb.SheetNames.find(n=>norm(n).includes('tezgah'))||wb.SheetNames[0];
    const rowsT=XLSX.utils.sheet_to_json(wb.Sheets[shT],{defval:''});
    const depMap=new Map();
    rowsT.forEach(r=>{ let bol='',tez=''; for(const k in r){ const nk=norm(k); if(nk.includes('bol')||nk.includes('depart')) bol=(''+r[k]).trim(); if(nk.includes('tezgah')||nk.includes('makin')||nk.includes('machine')) tez=(''+r[k]).trim(); }
      if(!bol&&!tez) return; if(!bol) bol='Atanmamış'; if(!depMap.has(bol)) depMap.set(bol,[]); if(tez&&!depMap.get(bol).includes(tez)) depMap.get(bol).push(tez); });
    let holders=[]; const shH=wb.SheetNames.find(n=>norm(n).includes('tutucu')||norm(n).includes('holder'));
    if(shH){ XLSX.utils.sheet_to_json(wb.Sheets[shH],{defval:''}).forEach(r=>{ for(const k in r){ if(norm(k).includes('tutucu')||norm(k).includes('holder')){ const v=(''+r[k]).trim(); if(v&&!holders.includes(v)) holders.push(v);} } }); }
    let pers=[]; const shP=wb.SheetNames.find(n=>norm(n).includes('personel')||norm(n).includes('kullanici')||norm(n).includes('staff'));
    if(shP){ XLSX.utils.sheet_to_json(wb.Sheets[shP],{defval:''}).forEach(r=>{ let sicil='',ad='',soyad='',rol='',pin='',pbol='';
      for(const k in r){ const nk=norm(k); const v=(''+r[k]).trim();
        if(nk.includes('sicil')||nk==='id') sicil=v; else if(nk==='ad'||nk.includes('isim')||(nk.includes('name')&&!nk.includes('soy'))) ad=v; else if(nk.includes('soyad')||nk.includes('surname')||nk.includes('lastname')) soyad=v; else if(nk.includes('bol')||nk.includes('depart')) pbol=v; else if(nk.includes('rol')||nk.includes('yetki')||nk.includes('role')) rol=v; else if(nk.includes('pin')||nk.includes('sifre')||nk.includes('parola')) pin=v; }
      if(!sicil) return;
      const ex=pers.find(x=>x.sicil===sicil);
      if(ex){
        // Aynı sicil birden çok satırda → kişi tüm bu bölümlerden sorumlu
        if(pbol){ ex.bolumler=ex.bolumler||(ex.bolum?[ex.bolum]:[]);
          if(!ex.bolumler.some(b=>norm(b)===norm(pbol))) ex.bolumler.push(pbol);
          if(!ex.bolum) ex.bolum=pbol; }
        if(!ex.ad&&ad) ex.ad=ad; if(!ex.soyad&&soyad) ex.soyad=soyad;
        if(!ex.pin&&pin) ex.pin=pin; if(rol) ex.rol=rol;
        return;
      }
      pers.push({sicil,ad,soyad,rol:rol||'Üretim',bolum:pbol,bolumler:pbol?[pbol]:[],pin}); }); }
    let cat=[]; const shC=wb.SheetNames.find(n=>norm(n).includes('katalog')||norm(n).includes('catalog')||norm(n).includes('takim listesi'));
    if(shC){ XLSX.utils.sheet_to_json(wb.Sheets[shC],{defval:''}).forEach(r=>{ let kod='',tanim='',tip='',stok='';
      for(const k in r){ const nk=norm(k); const v=(''+r[k]).trim();
        if(nk.includes('kod')||nk.includes('code')) kod=v; else if(nk.includes('tanim')||nk.includes('aciklama')||nk.includes('desc')||nk.includes('ad')) tanim=v; else if(nk.includes('tip')||nk.includes('type')) tip=v; else if(nk.includes('stok')||nk.includes('stock')||nk.includes('adet')||nk.includes('miktar')) stok=v; }
      if(kod&&!cat.some(x=>x.kod===kod)) cat.push({kod,tanim,tip,stok}); }); }
    if(!depMap.size&&!holders.length&&!pers.length&&!cat.length){ notify('Boş/uyumsuz','Beklenen sütunlar: Bölüm, Tezgah / Tutucu / (Sicil, Ad, Soyad, Rol) / (HMS Kod, Tanım, Stok)','err'); return; }
    if(depMap.size) store.config.departments=[...depMap.entries()].map(([name,machines])=>({name,machines}));
    if(holders.length) store.config.holders=holders;
    if(pers.length){ store.config.personnel=pers; ensureAdmin();
      // Listeden çıkan kişilerin yetkileri silinir — aynı sicil başkasına verilirse eski yetki geçmesin
      if(isSysAdmin() && store.config.perms){
        const var_=new Set(pers.map(p=>String(p.sicil))); const sil=[];
        Object.keys(store.config.perms).forEach(s=>{ if(!var_.has(s)){ sil.push(s); delete store.config.perms[s]; } });
        if(sil.length){ try{ logAudit('Yetki temizlendi', sil.length+' kişi listeden çıktı: '+sil.join(', ')); }catch(e){} }
      }
    }
    if(cat.length) store.config.catalog=cat;
    store.cfgUpd=now(); forceCfgPush(); save(); refreshConfigUI(); renderAll(); renderSettings();
    notify('Excel yüklendi',`${store.config.departments.length} bölüm · ${store.config.departments.reduce((a,d)=>a+d.machines.length,0)} tezgah${holders.length?' · '+holders.length+' tutucu':''}${pers.length?' · '+pers.length+' personel':''}${cat.length?' · '+cat.length+' katalog':''}`,'ok');
  }catch(err){ notify('Hata','Excel okunamadı: '+err.message,'err'); } };
  reader.readAsArrayBuffer(file);
}

/* ============ KPI / PERFORMANS ============ */
function createdTs(r){ return (r.history&&r.history[0]&&r.history[0].ts)||r.createdAt; }
function deliveredTs(r){ if(r.stage<4) return 0; const h=(r.history||[]).find(x=>x.stage===4); return h?h.ts:(r._upd||r.createdAt||0); }
function leadMs(r){ const d=deliveredTs(r); return d?d-createdTs(r):0; }
function stageMs(r,i){ const hist=r.history||[]; const a=hist.find(x=>x.stage===i), b=hist.find(x=>x.stage===i+1); return (a&&b)?b.ts-a.ts:0; }
function onTime(r){ if(r.stage<4||!r.gerekliZaman) return null; return deliveredTs(r)<=new Date(r.gerekliZaman).getTime(); }
function fmtDur(ms){ if(!ms) return '—'; const h=ms/3600000; if(h<1) return Math.round(ms/60000)+' dk'; if(h<48) return h.toFixed(1)+' sa'; return (h/24).toFixed(1)+' gün'; }
function hrs(ms){ return ms? +(ms/3600000).toFixed(2):0; }

var _kpiFrom='', _kpiTo='';
function kpiRange(){
  if(_kpiFrom||_kpiTo){ var f=_kpiFrom?new Date(_kpiFrom+'T00:00:00').getTime():0, t=_kpiTo?new Date(_kpiTo+'T23:59:59').getTime():now(); return [f,t]; }
  const days=parseFloat(document.getElementById('kpi_period').value)||0; return [days?now()-days*86400000:0, now()];
}
function kpiFilteredReqs(){
  const bol=document.getElementById('kpi_bolum').value, R=kpiRange();
  return store.reqs.filter(r=>{ const c=createdTs(r); return (!R[0]||c>=R[0]) && c<=R[1] && (!bol||machineDept(r.tezgah)===bol); });
}
function _kpiDmy(ms){ var d=new Date(ms); return ('0'+d.getDate()).slice(-2)+'.'+('0'+(d.getMonth()+1)).slice(-2)+'.'+d.getFullYear(); }
function kpiRangeTxt(){ var R=kpiRange(); return (R[0]?_kpiDmy(R[0]):'Başlangıç')+' – '+_kpiDmy(R[1]); }
function _kpiParse(t){ var m=String(t||'').trim().match(/^(\d{1,2})[.\/\- ](\d{1,2})[.\/\- ](\d{2,4})$/); if(!m) return ''; var y=+m[3]; if(y<100) y+=2000;
  var d=new Date(Date.UTC(y,+m[2]-1,+m[1])); return d.getUTCDate()===+m[1]?d.toISOString().slice(0,10):''; }
function kpiDate(el,k){ var v=_kpiParse(el.value); if(el.value.trim()&&!v){ notify('Tarih anlaşılmadı','gg.aa.yyyy biçiminde yazın','err'); return; } if(k==='f') _kpiFrom=v; else _kpiTo=v; renderKPI(); }
/* v245: tarih kutuları doğrudan tarayıcının takvimi (eskiden gizli kutu açılıp hemen kapanıyordu) */
function kpiDateN(el,k){ var v=el.value||''; if(k==='f') _kpiFrom=v; else _kpiTo=v;
  if(_kpiFrom&&_kpiTo&&_kpiFrom>_kpiTo){ var x=_kpiFrom; _kpiFrom=_kpiTo; _kpiTo=x; }
  try{ el.blur(); if(document.activeElement&&document.activeElement.blur) document.activeElement.blur(); }catch(e){} renderKPI(); }
function kpiPick(el){ try{ if(el.showPicker) el.showPicker(); }catch(e){} }
function kpiCal(k){ var el=document.getElementById(k==='f'?'kpi_dF':'kpi_dT'); if(!el) return; var b=el.parentNode&&el.parentNode.querySelector('button'); if(b) b.click(); }
function kpiRangeClear(){ _kpiFrom=''; _kpiTo=''; renderKPI(); }
function kpiRangeBar(){
  var host=document.getElementById('kpiCards'); if(!host) return; var bar=document.getElementById('kpiRangeBar');
  if(!bar){ bar=document.createElement('div'); bar.id='kpiRangeBar'; bar.className='kpi-rbar'; host.parentNode.insertBefore(bar,host); }
  if(bar.contains(document.activeElement)) return;
  var td=new Date(), today=td.getFullYear()+'-'+('0'+(td.getMonth()+1)).slice(-2)+'-'+('0'+td.getDate()).slice(-2);
  var st='width:132px';
  bar.innerHTML='<span class="kr-l">Tarih aralığı</span>'
    +'<span class="kr-f"><input id="kpi_dF" type="date" style="'+st+'" max="'+today+'" value="'+_kpiFrom+'" onchange="kpiDateN(this,\'f\')" title="Başlangıç"></span><span>→</span>'
    +'<span class="kr-f"><input id="kpi_dT" type="date" style="'+st+'" max="'+today+'" value="'+_kpiTo+'" onchange="kpiDateN(this,\'t\')" title="Bitiş"></span>'
    +((_kpiFrom||_kpiTo)?'<button class="kr-x" onclick="kpiRangeClear()">× Temizle</button>':'')
    +'<span class="kr-sel">'+kpiRangeTxt()+'</span>'
    ;
}
function _kpiRepHTML(){
  const bol=document.getElementById('kpi_bolum').value, reqs=kpiFilteredReqs(), m=computeKPI(reqs), pp=computePersonnel(reqs);
  const pc=(n,d)=>d?Math.round(n/d*100)+'%':'—', e=t=>String(t==null?'':t).replace(/&/g,'&amp;').replace(/</g,'&lt;');
  const th='padding:6px 8px;border-bottom:1.5px solid #cbd5e1;text-align:right;font-size:11px;color:#475569', td='padding:5px 8px;border-bottom:1px solid #e5e7eb;text-align:right;font-family:Consolas,monospace;font-size:11.5px';
  const tb=(head,rows)=>'<table style="border-collapse:collapse;width:100%;margin-bottom:14px;page-break-inside:avoid"><tr>'+head.map((h,i)=>'<th style="'+th+(i?'':';text-align:left')+'">'+h+'</th>').join('')+'</tr>'+rows.map(r=>'<tr>'+r.map((c,i)=>'<td style="'+td+(i?'':';text-align:left;font-family:inherit')+'">'+c+'</td>').join('')+'</tr>').join('')+'</table>';
  const dep=Object.keys(m.byDept||{}).map(k=>[k,m.byDept[k]]).sort((x,y)=>(y[1].delivered||0)-(x[1].delivered||0));
  const kart=(l,v)=>'<td style="border:1px solid #e5e7eb;padding:9px;text-align:center;width:25%"><div style="font-size:10.5px;color:#64748b">'+l+'</div><div style="font:700 19px Consolas,monospace">'+v+'</div></td>';
  return '<div style="font-family:Segoe UI,Arial,sans-serif;color:#0f172a;max-width:720px;margin:0 auto">'
   +'<h2 style="margin:0 0 2px;font-size:18px">Performans Raporu'+(bol?' · '+e(bol):'')+'</h2><div style="color:#64748b;font-size:12px;margin-bottom:12px">'+kpiRangeTxt()+(tenantName?' · '+e(tenantName):'')+'</div>'
   +'<table style="border-collapse:collapse;width:100%;margin-bottom:14px"><tr>'+kart('Teslim edilen iş',m.delivered)+kart('Hazırlanan takım',m.tools||0)+kart('Zamanında teslim',pc(m.onTime,m.onTimeBase))+kart('Açık iş',m.open)+'</tr></table>'
   +'<h3 style="font-size:13px;margin:0 0 5px">Bölümlere göre</h3>'+tb(['Bölüm','Teslim (iş)','Açık (iş)','Zamanında %'],dep.map(x=>[e(x[0]),x[1].delivered||0,x[1].open||0,pc(x[1].onTime||0,x[1].onTimeBase||0)]))
   +'<h3 style="font-size:13px;margin:0 0 5px">Takımhane personeli · aşama geçişleri</h3>'+tb(['Personel','ERP çıkışı','Takım bağlama','Boy alma','Teslim','Toplam'],pp.map(p=>[e(p.name),p.toplama,p.hazirlama,p.hazir,p.teslim,'<b>'+p.total+'</b>']))
   +'<div style="color:#94a3b8;font-size:10px">MYD Takımhane · performans raporu · '+_kpiDmy(now())+'</div></div>';
}
function kpiRep(){
  const ov=document.createElement('div'); ov.className='o4-ov'; ov.onclick=e=>{ if(e.target===ov) ov.remove(); };
  const dep=document.getElementById('kpi_bolum').value, L=loadEmailCfg();
  ov.innerHTML='<div class="o4-md"><div class="o4-ch"><h3>📤 Performans raporu</h3><button class="o4-x" onclick="this.closest(\'.o4-ov\').remove()">×</button></div>'
   +'<div class="o4-note" style="margin:0 0 10px">Dönem: <b>'+kpiRangeTxt()+'</b>'+(dep?' · '+esc(dep):'')+' — önceki eşit dönemle kıyaslanır, dikkat edilecek noktalar eklenir.</div>'
   +'<div class="rp-g"><label>Rapor türü<select id="kpTyp"><option value="genel">🌐 Genel</option><option value="uretim">👷 Üretim</option><option value="nc">⚙ NC Mühendislik</option></select></label></div>'
   +'<div class="rp-b"><button class="btn" onclick="kpiRepPdf(this)">📄 PDF indir</button><button class="btn" onclick="kpiRepXls()">⤓ Excel</button><button class="btn" onclick="kpiRepPrint()">🖨 Yazdır</button></div>'
   +'<h4>E-posta ile gönder <span style="font-weight:400;color:var(--ink-mut);font-size:11px">(PDF ekli)</span></h4><div class="rp-g"><label style="grid-column:1/-1">Alıcılar<input id="kpTo" type="text" autocomplete="off" placeholder="ad@firma.com, ad2@firma.com"></label></div>'
   +'<div class="rp-b"><button class="btn" onclick="kpiRepMail(this)">✉ Gönder</button></div></div>';
  document.body.appendChild(ov);
  const t=document.getElementById('kpTo'); if(t) t.value=_lastTo('perf')||L.genel_recips||'';
  const ty=document.getElementById('kpTyp'); if(ty) ty.onchange=function(){ const c=loadEmailCfg(), v=c[this.value+'_recips']; if(v&&t) t.value=v; };
}
function kpiRepPdf(btn){ const s=_repSel(), ty=(document.getElementById('kpTyp')||{}).value||'genel';
  _repPdf('/api/report/pdf?type='+ty+'&from='+s.from+'&to='+s.to+'&dept='+encodeURIComponent(s.dept),'MYD_Performans_'+kpiRangeTxt().replace(/[^\d]+/g,'_')+'.pdf',btn); }
window.kpiRepPdf=kpiRepPdf;
function kpiRepPrint(){ const w=window.open('','_blank'); if(!w){ notify('Açılır pencere engellendi','','err'); return; }
  w.document.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title>Performans</title><style>@page{size:A4;margin:14mm}body{margin:0}</style></head><body>'+_kpiRepHTML()+'</body></html>'); w.document.close(); setTimeout(()=>{ try{ w.focus(); w.print(); }catch(e){} },300); }
function kpiRepXls(){ if(typeof XLSX==='undefined') return; const reqs=kpiFilteredReqs(), m=computeKPI(reqs), pp=computePersonnel(reqs), wb=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Dönem',kpiRangeTxt()],['Bölüm',document.getElementById('kpi_bolum').value||'Tümü'],[],['Teslim edilen iş',m.delivered],['Hazırlanan takım',m.tools||0],['Zamanında teslim %',m.onTimeBase?Math.round(m.onTime/m.onTimeBase*100):''],['Açık iş',m.open]]),'Özet');
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Bölüm','Teslim','Açık','Zamanında %']].concat(Object.keys(m.byDept||{}).map(k=>{ const x=m.byDept[k]; return [k,x.delivered||0,x.open||0,x.onTimeBase?Math.round((x.onTime||0)/x.onTimeBase*100):'']; }))),'Bölümler');
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Personel','ERP çıkışı','Takım bağlama','Boy alma','Teslim','Toplam']].concat(pp.map(p=>[p.name,p.toplama,p.hazirlama,p.hazir,p.teslim,p.total]))),'Personel');
  XLSX.writeFile(wb,'Performans_'+kpiRangeTxt().replace(/[^\d]+/g,'_')+'.xlsx'); }
function kpiRepMail(btn){ const to=String((document.getElementById('kpTo')||{}).value||'').split(/[,;\s]+/).filter(x=>/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
  if(!to.length){ notify('Geçerli e-posta girin','Alıcı kutusuna en az bir adres yazın','err'); return; }
  _lastTo('perf',to.join(', '));
  sendPerfMail((document.getElementById('kpTyp')||{}).value||'genel',to.join(','),btn);   // sunucuda hazırlanır, PDF ekli
}
window.kpiRep=kpiRep; window.kpiRepPrint=kpiRepPrint; window.kpiRepXls=kpiRepXls; window.kpiRepMail=kpiRepMail;
window.kpiDate=kpiDate; window.kpiCal=kpiCal; window.kpiRangeClear=kpiRangeClear; window.kpiDateN=kpiDateN; window.kpiPick=kpiPick;
/* Teslim edilen talepte hazırlanan takım adedi (girildiyse o, yoksa takım listesi) */
function kpiTools(r){ return r&&r.stage===4?(r.hazirAdet>0?+r.hazirAdet:((r.tools||[]).length||0)):0; }
/* Vardiya: 1 = 07:15–15:15, 2 = 15:15–23:15, 3 = 23:15–07:15 (gece vardiyası başladığı güne yazılır) */
function kpiShift(ts){ var d=new Date(ts), m=d.getHours()*60+d.getMinutes(); return m>=435&&m<915?1:(m>=915&&m<1395?2:3); }
function kpiShiftDay(ts){ var d=new Date(ts-435*60000); return d.getFullYear()+'-'+('0'+(d.getMonth()+1)).slice(-2)+'-'+('0'+d.getDate()).slice(-2); }
function computeKPI(reqs){
  const m={total:reqs.length,delivered:0,open:0,held:0,late:0,onTime:0,onTimeBase:0,leadSum:0,leadCount:0,
    stageSum:[0,0,0,0],stageCount:[0,0,0,0],byDept:{},byMachine:{}};
  m.tools=0; m.toolJobs=0;
  reqs.forEach(r=>{
    if(r.stage===4){ m.delivered++; var _ta=r.hazirAdet>0?r.hazirAdet:((r.tools||[]).length||0); if(_ta){ m.tools+=_ta; m.toolJobs++; } } else m.open++;
    if(isHeld(r)) m.held++; if(isLate(r)) m.late++;
    const ot=onTime(r); if(ot!==null){ m.onTimeBase++; if(ot) m.onTime++; }
    const lm=leadMs(r); if(lm){ m.leadSum+=lm; m.leadCount++; }
    for(let i=0;i<4;i++){ const sm=stageMs(r,i); if(sm){ m.stageSum[i]+=sm; m.stageCount[i]++; } }
    const dep=machineDept(r.tezgah); const D=m.byDept[dep]||(m.byDept[dep]={total:0,delivered:0,onTime:0,onTimeBase:0,leadSum:0,leadCount:0,tools:0});
    D.total++; if(r.stage===4){ D.delivered++; D.tools+=kpiTools(r); } if(ot!==null){ D.onTimeBase++; if(ot) D.onTime++; } if(lm){ D.leadSum+=lm; D.leadCount++; }
    if(r.stage<4){ m.byMachine[r.tezgah]=(m.byMachine[r.tezgah]||0)+1; }
  });
  m.avgLead=m.leadCount?m.leadSum/m.leadCount:0;
  m.onTimeRate=m.onTimeBase?Math.round(m.onTime/m.onTimeBase*100):null;
  m.avgStage=m.stageSum.map((s,i)=>m.stageCount[i]?s/m.stageCount[i]:0);
  return m;
}
function pctClass(p){ return p>=85?'pct-good':p>=60?'pct-mid':'pct-bad'; }
function computePersonnel(reqs){
  // takımhane aşama işlemleri: history'de stage>=1 kayıtları, işlemi yapan kişiye (by) göre
  const map={};
  const labelByStage={1:'toplama',2:'hazirlama',3:'hazir',4:'teslim'};
  // yalnız takımhane personeli ve yönetici; üretim/NC'nin teslim teyidi kişi tablosuna girmez
  const okRole={}; (store.config.personnel||[]).forEach(p=>{ const rl=normRole(p.rol); if(rl==='takimhane'||rl==='yonetici') okRole[normTr(userName(p))]=1; });
  const RG=(typeof kpiRange==='function')?kpiRange():[0,Infinity];
  reqs.forEach(r=>{ (r.history||[]).forEach((h,idx)=>{ if(h.stage>=1 && h.by && okRole[normTr(h.by)] && (!RG[0]||h.ts>=RG[0]) && h.ts<=RG[1]){ const key=h.by;
    const P=map[key]||(map[key]={name:h.by, toplama:0,hazirlama:0,hazir:0,teslim:0, total:0, last:0, respSum:0, respCount:0});
    const k=labelByStage[h.stage]; if(k){ P[k]++; P.total++; }
    if(h.ts>P.last) P.last=h.ts;
    const prev=(r.history||[]).find(x=>x.stage===h.stage-1); if(prev){ const d=h.ts-prev.ts; if(d>=0){ P.respSum+=d; P.respCount++; } }
  }}); });
  return Object.values(map).sort((a,b)=>b.total-a.total);
}

/* Günlük ve vardiya kırılımı: teslim anına göre (talep sayısı açılış anına göre) */
function kpiDailyHTML(reqs){
  var days={}, sh=[{n:0,t:0},{n:0,t:0},{n:0,t:0}];
  var D=function(k){ return days[k]||(days[k]={req:0,del:0,tools:0,v:[0,0,0],vt:[0,0,0],late:0}); };
  reqs.forEach(function(r){
    if(r.createdAt) D(kpiShiftDay(r.createdAt)).req++;
    if(r.stage===4){ var ts=(typeof deliveredTs==='function'&&deliveredTs(r))||r._upd; if(!ts) return;
      var x=D(kpiShiftDay(ts)), v=kpiShift(ts)-1, tl=kpiTools(r);
      x.del++; x.tools+=tl; x.v[v]++; x.vt[v]+=tl; sh[v].n++; sh[v].t+=tl;
      if(onTime(r)===false) x.late++; }
  });
  var ks=Object.keys(days).sort().reverse().slice(0,31);
  if(!ks.length) return '';
  var tot=sh.reduce(function(s,x){ return s+x.t; },0)||1, gun=['Paz','Pzt','Sal','Çar','Per','Cum','Cmt'];
  var shCards='<div class="kd-sh">'+sh.map(function(x,i){ return '<div><span>'+(i+1)+'. vardiya</span><b>'+x.n+'</b><em>'+x.t+' takım · %'+Math.round(x.t/tot*100)+'</em><i><s style="width:'+Math.round(x.t/tot*100)+'%"></s></i></div>'; }).join('')+'</div>';
  var mx=Math.max.apply(null,ks.map(function(k){ return days[k].tools; }).concat([1]));
  var rows=ks.map(function(k){ var x=days[k], dt=new Date(k+'T12:00:00');
    return '<tr><td>'+k.slice(8,10)+'.'+k.slice(5,7)+' <span class="kd-g">'+gun[dt.getDay()]+'</span></td><td class="r mono">'+x.req+'</td><td class="r mono">'+x.del+'</td>'
      +'<td class="r mono"><b>'+x.tools+'</b></td><td class="kd-b"><i style="width:'+Math.round(x.tools/mx*100)+'%"></i></td>'
      +x.v.map(function(n,i){ return '<td class="r mono">'+(n?n+' <span class="kd-g">/'+x.vt[i]+'</span>':'—')+'</td>'; }).join('')
      +'<td class="r mono'+(x.late?' red':'')+'">'+(x.late||'—')+'</td></tr>'; }).join('');
  return '<div class="kpanel"><div class="kpanel-h"><span class="k"></span><h3>Günlük · Vardiya</h3><span class="kd-note">teslim / takım · vardiya 07:15 · 15:15 · 23:15</span></div><div class="kpanel-b">'+shCards
    +'<div style="overflow-x:auto"><table class="ktab"><thead><tr><th>Gün</th><th class="r">Talep</th><th class="r">Teslim</th><th class="r">Takım</th><th></th><th class="r">1. V</th><th class="r">2. V</th><th class="r">3. V</th><th class="r">Geç</th></tr></thead><tbody>'+rows+'</tbody></table></div></div></div>';
}
/* ═══ PERFORMANS — genelden özele: özet → günlük → vardiya → gün×vardiya → bölüm → tezgah → kişi ═══
   Seçimler (gün, vardiya, bölüm) grafiklere/tablolara dokununca uygulanır; tüm bloklar buna göre süzülür. */
var KS={day:'',v:0,dep:''};
function kpiPick(k,v){ KS[k]=(KS[k]===v?(k==='v'?0:''):v); renderKPI(); }
function kpiClear(){ KS={day:'',v:0,dep:''}; renderKPI(); }
window.kpiPick=kpiPick; window.kpiClear=kpiClear;
var _KX={};
function kpiXls(key){
  var x=_KX[key]; if(!x||x.rows.length<2){ notify('Aktarılacak veri yok','','err'); return; }
  if(typeof XLSX==='undefined'){ notify('Excel kütüphanesi yok','','err'); return; }
  var per=(document.getElementById('kpi_period')||{}); var pl=per.options?per.options[per.selectedIndex].text:'';
  var f=[]; if(KS.day) f.push('Gün: '+KS.day.split('-').reverse().join('.')); if(KS.v) f.push(KS.v+'. vardiya'); var dsel=(document.getElementById('kpi_bolum')||{}).value||KS.dep; if(dsel) f.push('Bölüm: '+dsel);
  var wb=XLSX.utils.book_new(), ws=XLSX.utils.aoa_to_sheet([['Dönem',pl],['Süzgeç',f.join(' · ')||'Tümü'],[]].concat(x.rows));
  ws['!cols']=x.rows[0].map(function(_,i){ return {wch:i===0?20:15}; });
  XLSX.utils.book_append_sheet(wb,ws,x.ad.slice(0,30)); XLSX.writeFile(wb,'Performans_'+x.ad+'_'+new Date().toISOString().slice(0,10)+'.xlsx');
}
window.kpiXls=kpiXls;
function _kTs(r){ return r.stage===4?((typeof deliveredTs==='function'&&deliveredTs(r))||r._upd||0):0; }
function _kSel(r){
  if(KS.dep&&machineDept(r.tezgah)!==KS.dep) return false;
  if(!KS.day&&!KS.v) return true;
  var ts=r.stage===4?_kTs(r):(r.createdAt||0); if(!ts) return false;
  if(KS.day&&kpiShiftDay(ts)!==KS.day) return false;
  if(KS.v&&kpiShift(ts)!==KS.v) return false;
  return true;
}
function _kH(t,sub,xl,extra){ return '<div class="kpanel-h"><span class="k"></span><h3>'+t+'</h3>'+(sub?'<span class="kp-sub">'+sub+'</span>':'')+(extra||'')+(xl?'<button class="kp-xl" onclick="kpiXls(\''+xl+'\')">⤓ Excel</button>':'')+'</div>'; }
function _kPct(n,d){ return d?Math.round(n/d*100):null; }
function _kDur(ms){ if(!ms) return '—'; var h=ms/3600000; return h>=10?Math.round(h)+' sa':(Math.round(h*10)/10).toString().replace('.',',')+' sa'; }
function renderKPI(){
  const bsel=document.getElementById('kpi_bolum'); const bc=bsel.value;
  bsel.innerHTML='<option value="" data-i18n="flt.allDept">Tüm Bölümler</option>'+store.config.departments.map(d=>'<option '+(d.name===bc?'selected':'')+'>'+esc(d.name)+'</option>').join('');
  try{ kpiRangeBar(); }catch(e){}
  const base=kpiFilteredReqs(), reqs=base.filter(_kSel), m=computeKPI(reqs);
  const tpj=m.toolJobs?Math.round(m.tools/m.toolJobs*10)/10:null;
  const card=(cls,n,l,sub,tip)=>'<div class="stat '+cls+'" title="'+tip+'"><div class="n">'+n+'</div><div class="l">'+l+'</div><div class="sub">'+sub+'</div></div>';
  document.getElementById('kpiCards').innerHTML=
     card('s-teslim',m.delivered,'Teslim edilen iş','adet · '+m.open+' iş açık','Seçili dönemde tezgaha teslim edilen talep sayısı')
    +card('s-aktif',m.tools||0,'Hazırlanan takım','adet · '+m.toolJobs+' işte','Teslim edilen işlerde hazırlanan takım toplamı')
    +card('s-hazir',tpj==null?'—':String(tpj).replace('.',','),'Takım / iş','ortalama adet','Teslim edilen bir işte ortalama kaç takım hazırlandı')
    +card('s-hazir',m.onTimeRate==null?'—':'%'+m.onTimeRate,'Zamanında teslim','% · '+m.onTime+'/'+m.onTimeBase+' iş','Gerekli zamandan önce teslim edilenlerin oranı')
    +card('s-aktif',_kDur(m.avgLead),'Ort. teslim süresi','saat · talep → teslim','Talebin açılmasından tezgaha tesliminine geçen ortalama süre')
    +card('s-acil',m.late,'Geciken','adet · açık ve gecikmiş','Gerekli zamanı geçmiş, henüz teslim edilmemiş iş');
  const sel=[]; if(KS.day) sel.push('Gün: <b>'+KS.day.slice(8,10)+'.'+KS.day.slice(5,7)+'</b>'); if(KS.v) sel.push('<b>'+KS.v+'. vardiya</b>'); if(KS.dep) sel.push('Bölüm: <b>'+esc(KS.dep)+'</b>');
  let h=sel.length?'<div class="kp-af">Seçili: '+sel.join(' · ')+' <button onclick="kpiClear()">✕ Seçimi temizle</button></div>':'';
  if(!base.length){ document.getElementById('kpiBody').innerHTML='<div class="kpanel"><div class="kpi-empty">Seçili dönemde talep yok.</div></div>'; return; }

  /* ── 1) Günlük grafik: çubuk = takım (adet), üstünde iş sayısı; dokun → o güne süz ── */
  const days={}; const D=k=>days[k]||(days[k]={req:0,del:0,tools:0,late:0,v:[[0,0],[0,0],[0,0]]});
  base.forEach(r=>{ if(KS.dep&&machineDept(r.tezgah)!==KS.dep) return;
    if(r.createdAt) D(kpiShiftDay(r.createdAt)).req++;
    const ts=_kTs(r); if(!ts) return; const x=D(kpiShiftDay(ts)), v=kpiShift(ts)-1, tl=kpiTools(r);
    x.del++; x.tools+=tl; x.v[v][0]++; x.v[v][1]+=tl; if(onTime(r)===false) x.late++; });
  const dk=Object.keys(days).sort().slice(-31), mx=Math.max(1,...dk.map(k=>days[k].tools)), gun=['Paz','Pzt','Sal','Çar','Per','Cum','Cmt'];
  _KX.gun={ad:'Gunluk',rows:[['Gün','Açılan talep (adet)','Teslim edilen iş (adet)','Hazırlanan takım (adet)','Takım / iş (ort.)','Geç teslim (adet)','1. vardiya iş','1. vardiya takım','2. vardiya iş','2. vardiya takım','3. vardiya iş','3. vardiya takım']]
    .concat(dk.map(k=>{ const x=days[k]; return [k.split('-').reverse().join('.'),x.req,x.del,x.tools,x.del?Math.round(x.tools/x.del*10)/10:'',x.late].concat([].concat(...x.v)); }))};
  h+='<div class="kpanel">'+_kH('Günlük teslim','çubuk: hazırlanan takım (adet) · üst: teslim edilen iş (adet) · dokun → o gün','gun')
    +'<div class="kp-ch">'+dk.map(k=>{ const x=days[k], dt=new Date(k+'T12:00:00'), on=KS.day===k;
      return '<div class="kp-cb'+(on?' on':'')+(KS.day&&!on?' dim':'')+'" onclick="kpiPick(\'day\',\''+k+'\')" title="'+k.split('-').reverse().join('.')+' · '+x.del+' iş · '+x.tools+' takım · '+x.req+' yeni talep">'
        +'<b class="kp-tv">'+(x.tools||'')+'</b><i style="height:'+Math.max(x.tools?3:0,Math.round(x.tools/mx*100))+'%"></i>'
        +'<span>'+k.slice(8,10)+'<small>'+gun[dt.getDay()]+'</small></span><em>'+(x.del?x.del+' iş':'')+'</em></div>'; }).join('')+'</div>'
    +'<div class="kp-lg"><span><i class="t"></i>Hazırlanan takım</span><span><i class="j"></i>Teslim edilen iş</span><span>Gece vardiyası başladığı güne yazılır</span></div></div>';

  /* ── 2) Vardiya karşılaştırma: dokun → o vardiyaya süz ── */
  const sv=[0,1,2].map(i=>({n:0,t:0,ot:0,ob:0,ls:0,lc:0}));
  base.filter(r=>(!KS.dep||machineDept(r.tezgah)===KS.dep)&&(!KS.day||(_kTs(r)&&kpiShiftDay(_kTs(r))===KS.day))).forEach(r=>{ const ts=_kTs(r); if(!ts) return; const s=sv[kpiShift(ts)-1];
    s.n++; s.t+=kpiTools(r); const o=onTime(r); if(o!==null){ s.ob++; if(o) s.ot++; } const l=leadMs(r); if(l){ s.ls+=l; s.lc++; } });
  const stt=sv.reduce((q,s)=>q+s.t,0)||1, VS=['07:15–15:15','15:15–23:15','23:15–07:15'];
  _KX.vrd={ad:'Vardiya',rows:[['Vardiya','Saat','Teslim edilen iş (adet)','Hazırlanan takım (adet)','Takım / iş (ort.)','Zamanında teslim (%)','Ort. teslim süresi (saat)','Takım payı (%)']]
    .concat(sv.map((s,i)=>[(i+1)+'. vardiya',VS[i],s.n,s.t,s.n?Math.round(s.t/s.n*10)/10:'',_kPct(s.ot,s.ob)==null?'':_kPct(s.ot,s.ob),s.lc?Math.round(s.ls/s.lc/360000)/10:'',Math.round(s.t/stt*100)]))};
  h+='<div class="kpanel">'+_kH('Vardiya karşılaştırması',(KS.day?KS.day.slice(8,10)+'.'+KS.day.slice(5,7)+' günü · ':'seçili dönem · ')+'dokun → o vardiya','vrd')
    +'<div class="kp-vs">'+sv.map((s,i)=>{ const on=KS.v===i+1, ot=_kPct(s.ot,s.ob);
      return '<div class="'+(on?'on':'')+(KS.v&&!on?' dim':'')+'" onclick="kpiPick(\'v\','+(i+1)+')"><span>'+(i+1)+'. vardiya <small>'+VS[i]+'</small></span>'
        +'<div class="kp-vn"><div><b>'+s.n+'</b><em>iş (adet)</em></div><div><b>'+s.t+'</b><em>takım (adet)</em></div><div><b>'+(s.n?String(Math.round(s.t/s.n*10)/10).replace('.',','):'—')+'</b><em>takım / iş</em></div><div><b'+(ot!=null&&ot<80?' class="red"':'')+'>'+(ot==null?'—':'%'+ot)+'</b><em>zamanında</em></div></div>'
        +'<i><s style="width:'+Math.round(s.t/stt*100)+'%"></s></i><small>takımların %'+Math.round(s.t/stt*100)+'\'i bu vardiyada</small></div>'; }).join('')+'</div></div>';

  /* ── 3) Gün × vardiya tablosu ── */
  const rk=dk.slice().reverse();
  const vc=(p)=>p[0]?'<b>'+p[0]+'</b> iş · '+p[1]+' takım':'<span class="mu">—</span>';
  h+='<div class="kpanel">'+_kH('Gün × vardiya','satıra dokun → o güne süz','gun')
    +'<div style="overflow-x:auto"><table class="ktab kp-t"><thead><tr><th>Gün</th><th class="r">Açılan talep<br><small>adet</small></th><th class="r">Teslim edilen iş<br><small>adet</small></th><th class="r">Hazırlanan takım<br><small>adet</small></th><th class="r">Takım / iş<br><small>ortalama</small></th>'
    +'<th class="r">1. vardiya<br><small>iş · takım</small></th><th class="r">2. vardiya<br><small>iş · takım</small></th><th class="r">3. vardiya<br><small>iş · takım</small></th><th class="r">Geç teslim<br><small>adet</small></th></tr></thead><tbody>'
    +rk.map(k=>{ const x=days[k], dt=new Date(k+'T12:00:00'); return '<tr class="'+(KS.day===k?'on':'')+'" onclick="kpiPick(\'day\',\''+k+'\')"><td>'+k.slice(8,10)+'.'+k.slice(5,7)+' <span class="mu">'+gun[dt.getDay()]+'</span></td><td class="r mono">'+x.req+'</td><td class="r mono">'+x.del+'</td><td class="r mono"><b>'+x.tools+'</b></td><td class="r mono">'+(x.del?String(Math.round(x.tools/x.del*10)/10).replace('.',','):'—')+'</td>'
      +x.v.map(vc).map(t=>'<td class="r">'+t+'</td>').join('')+'<td class="r mono'+(x.late?' red':'')+'">'+(x.late||'—')+'</td></tr>'; }).join('')+'</tbody></table></div></div>';

  /* ── 4) Bölüm ── */
  const deps=store.config.departments.map(d=>({ad:d.name,D:m.byDept[d.name]})).filter(x=>x.D);
  _KX.bol={ad:'Bolum',rows:[['Bölüm','Açılan talep (adet)','Teslim edilen iş (adet)','Hazırlanan takım (adet)','Takım / iş (ort.)','Zamanında teslim (%)','Ort. teslim süresi (saat)']]
    .concat(deps.map(x=>[x.ad,x.D.total,x.D.delivered,x.D.tools||0,x.D.delivered?Math.round((x.D.tools||0)/x.D.delivered*10)/10:'',_kPct(x.D.onTime,x.D.onTimeBase)==null?'':_kPct(x.D.onTime,x.D.onTimeBase),x.D.leadCount?Math.round(x.D.leadSum/x.D.leadCount/360000)/10:'']))};
  h+='<div class="kpanel">'+_kH('Bölüm performansı','satıra dokun → o bölüme süz','bol')
    +'<table class="ktab kp-t"><thead><tr><th>Bölüm</th><th class="r">Açılan talep<br><small>adet</small></th><th class="r">Teslim edilen iş<br><small>adet</small></th><th class="r">Hazırlanan takım<br><small>adet</small></th><th class="r">Takım / iş<br><small>ortalama</small></th><th class="r">Zamanında teslim<br><small>%</small></th><th class="r">Ort. teslim süresi<br><small>saat</small></th></tr></thead><tbody>'
    +(deps.length?deps.map(x=>{ const r=_kPct(x.D.onTime,x.D.onTimeBase), al=x.D.leadCount?x.D.leadSum/x.D.leadCount:0;
      return '<tr class="'+(KS.dep===x.ad?'on':'')+'" onclick="kpiPick(\'dep\',\''+esc(x.ad).replace(/'/g,"\\'")+'\')"><td>'+esc(x.ad)+'</td><td class="r mono">'+x.D.total+'</td><td class="r mono">'+x.D.delivered+'</td><td class="r mono"><b>'+(x.D.tools||0)+'</b></td><td class="r mono">'+(x.D.delivered?String(Math.round((x.D.tools||0)/x.D.delivered*10)/10).replace('.',','):'—')+'</td><td class="r"><span class="'+(r==null?'':pctClass(r))+'">'+(r==null?'—':'%'+r)+'</span></td><td class="r mono">'+_kDur(al)+'</td></tr>'; }).join(''):'<tr><td colspan="7" class="kpi-empty">Veri yok</td></tr>')+'</tbody></table></div>';

  /* ── 5) Tezgah · 6) NC mühendis ── */
  const tz={}; reqs.forEach(r=>{ const t=r.tezgah||'Bilinmiyor'; const v=tz[t]||(tz[t]={dep:machineDept(t),total:0,del:0,tools:0,ot:0,ob:0,ls:0,lc:0});
    v.total++; if(r.stage===4){ v.del++; v.tools+=kpiTools(r); const l=leadMs(r); if(l){ v.ls+=l; v.lc++; } } const o=onTime(r); if(o!==null){ v.ob++; if(o) v.ot++; } });
  const tzE=Object.entries(tz).sort((p,q)=>q[1].tools-p[1].tools);
  _KX.tez={ad:'Tezgah',rows:[['Tezgah','Bölüm','Açılan talep (adet)','Teslim edilen iş (adet)','Hazırlanan takım (adet)','Zamanında teslim (%)','Ort. teslim süresi (saat)']]
    .concat(tzE.map(([t,v])=>[t,v.dep,v.total,v.del,v.tools,_kPct(v.ot,v.ob)==null?'':_kPct(v.ot,v.ob),v.lc?Math.round(v.ls/v.lc/360000)/10:'']))};
  const nc={}; reqs.filter(r=>r.source==='nc').forEach(r=>{ const k=r.olusturan?userName(r.olusturan):'Bilinmiyor'; const v=nc[k]||(nc[k]={total:0,del:0,tools:0,ot:0,ob:0});
    v.total++; if(r.stage===4){ v.del++; v.tools+=kpiTools(r); } const o=onTime(r); if(o!==null){ v.ob++; if(o) v.ot++; } });
  const ncE=Object.entries(nc).sort((p,q)=>q[1].total-p[1].total);
  _KX.nc={ad:'NC_muhendis',rows:[['NC mühendis','Açtığı talep (adet)','Teslim edilen iş (adet)','Hazırlanan takım (adet)','Zamanında teslim (%)']].concat(ncE.map(([n,v])=>[n,v.total,v.del,v.tools,_kPct(v.ot,v.ob)==null?'':_kPct(v.ot,v.ob)]))};
  h+='<div class="kpi-grid" style="margin-top:0">'
    +'<div class="kpanel">'+_kH('Tezgah bazında','en çok takım hazırlanan üstte','tez')
      +'<div style="max-height:420px;overflow:auto"><table class="ktab kp-t"><thead><tr><th>Tezgah</th><th class="r">Teslim edilen iş<br><small>adet</small></th><th class="r">Hazırlanan takım<br><small>adet</small></th><th class="r">Zamanında<br><small>%</small></th><th class="r">Ort. süre<br><small>saat</small></th></tr></thead><tbody>'
      +(tzE.length?tzE.map(([t,v])=>{ const r=_kPct(v.ot,v.ob); return '<tr><td>'+esc(t)+' <span class="mu">'+esc(v.dep||'')+'</span></td><td class="r mono">'+v.del+'</td><td class="r mono"><b>'+v.tools+'</b></td><td class="r"><span class="'+(r==null?'':pctClass(r))+'">'+(r==null?'—':'%'+r)+'</span></td><td class="r mono">'+_kDur(v.lc?v.ls/v.lc:0)+'</td></tr>'; }).join(''):'<tr><td colspan="5" class="kpi-empty">Veri yok</td></tr>')+'</tbody></table></div></div>'
    +'<div class="kpanel">'+_kH('NC mühendis bazında','NC sekmesinden açılan talepler','nc')
      +(ncE.length?'<table class="ktab kp-t"><thead><tr><th>NC mühendis</th><th class="r">Açtığı talep<br><small>adet</small></th><th class="r">Teslim edilen iş<br><small>adet</small></th><th class="r">Takım<br><small>adet</small></th><th class="r">Zamanında<br><small>%</small></th></tr></thead><tbody>'
        +ncE.map(([n,v])=>{ const r=_kPct(v.ot,v.ob); return '<tr><td>'+esc(n)+'</td><td class="r mono">'+v.total+'</td><td class="r mono">'+v.del+'</td><td class="r mono"><b>'+v.tools+'</b></td><td class="r"><span class="'+(r==null?'':pctClass(r))+'">'+(r==null?'—':'%'+r)+'</span></td></tr>'; }).join('')+'</tbody></table>':'<div class="kpi-empty">Bu seçimde NC talebi yok.</div>')+'</div>'
    +'</div>';

  /* ── 7) Takımhane personeli ── */
  const pp=computePersonnel(reqs);
  _KX.per={ad:'Takimhane_personel',rows:[['Personel','ERP çıkışı (iş)','Takım bağlama (iş)','Boy alma / balans (iş)','Teslim (iş)','Toplam işlem (adet)','Ort. işlem süresi (saat)']].concat(pp.map(p=>[p.name,p.toplama,p.hazirlama,p.hazir,p.teslim,p.total,p.respCount?Math.round(p.respSum/p.respCount/360000)/10:'']))};
  h+='<div class="kpanel">'+_kH('Takımhane personeli','kişinin yaptığı aşama geçişleri','per')
    +'<div style="overflow-x:auto"><table class="ktab kp-t"><thead><tr><th>Personel</th><th class="r">ERP çıkışı<br><small>iş</small></th><th class="r">Takım bağlama<br><small>iş</small></th><th class="r">Boy alma / balans<br><small>iş</small></th><th class="r">Teslim<br><small>iş</small></th><th class="r">Toplam işlem<br><small>adet</small></th><th class="r">Ort. işlem süresi<br><small>saat</small></th><th class="r">Son işlem</th></tr></thead><tbody>'
    +(pp.length?pp.map(p=>'<tr><td>'+esc(p.name)+'</td><td class="r mono">'+p.toplama+'</td><td class="r mono">'+p.hazirlama+'</td><td class="r mono">'+p.hazir+'</td><td class="r mono">'+p.teslim+'</td><td class="r mono"><b>'+p.total+'</b></td><td class="r mono">'+_kDur(p.respCount?p.respSum/p.respCount:0)+'</td><td class="r">'+(p.last?fmtDT(p.last):'—')+'</td></tr>').join(''):'<tr><td colspan="8" class="kpi-empty">Bu seçimde takımhane işlemi yok.</td></tr>')
    +'</tbody></table></div></div>';
  document.getElementById('kpiBody').innerHTML=h;
}
function talepRow(r){ const ot=onTime(r);
  return {
    'TLP No':r.id,'İş Emri':r.isemri,'Bölüm':machineDept(r.tezgah),'Tezgah':r.tezgah,'Operasyon':r.op||'',
    'Öncelik':r.oncelik,'Aşama':STAGES[r.stage].label,'Beklemede':isHeld(r)?'Evet':'Hayır','Bekleme Notu':isHeld(r)?r.hold.note:'','Beklemeye Alan':isHeld(r)?(r.hold.by||''):'','Bekleme Saati':isHeld(r)&&r.hold.ts?fmtFull(r.hold.ts):'',
    'Takım Adedi':r.tools.length,'ERP Çıkış Yapılan':r.tools.filter(t=>t.erp).length,
    'Ölçüm Ekipmanları':(r.olcum||[]).join('; '),'Ölçüm Kararı':r.olcumKarar?((r.olcumKarar.durum==='hazir'?'Hazırlandı':'Gerekmiyor')+' · '+(r.olcumKarar.by||'')+(r.olcumKarar.ts?' · '+fmtFull(r.olcumKarar.ts):'')+(r.olcumKarar.not?' · '+r.olcumKarar.not:'')):'','Fikstürler':(r.fixtur||[]).join('; '),
    'Talep Eden':r.olusturan?r.olusturan.ad:'','Teslim Alan':(r.teslimTeyit&&r.teslimTeyit.onay)?r.teslimTeyit.alan:'',
    'Oluşturma':new Date(createdTs(r)).toLocaleString('tr-TR'),
    'Gerekli Zaman':r.gerekliZaman?new Date(r.gerekliZaman).toLocaleString('tr-TR'):'',
    'Teslim Zamanı':deliveredTs(r)?new Date(deliveredTs(r)).toLocaleString('tr-TR'):'',
    'Toplam Süre (sa)':hrs(leadMs(r))||'',
    'Talep Bekleme (sa)':hrs(stageMs(r,0))||'','Takım Toplama (sa)':hrs(stageMs(r,1))||'','İş Hazırlama (sa)':hrs(stageMs(r,2))||'','Teslim Bekleme (sa)':hrs(stageMs(r,3))||'',
    'Zamanında':ot==null?'':(ot?'Evet':'Hayır'),'Geciken':isLate(r)?'Evet':'Hayır','Düzenlendi':r.edited?'Evet':'Hayır','Not':r.not||''
  };
}
function exportReport(){ try{
  const reqs=kpiFilteredReqs(); const m=computeKPI(reqs);
  const periodLbl=({'7':'Son 7 Gün','30':'Son 30 Gün','90':'Son 90 Gün','0':'Tüm Zamanlar'})[document.getElementById('kpi_period').value];
  const bolLbl=document.getElementById('kpi_bolum').value||'Tüm Bölümler';
  const wb=XLSX.utils.book_new();

  // Talepler sheet
  const tRows=reqs.map(talepRow);
  const ws1=XLSX.utils.json_to_sheet(tRows.length?tRows:[{'TLP No':'(veri yok)'}]);
  ws1['!cols']=Object.keys(tRows[0]||{'a':1}).map(k=>({wch:Math.max(12,Math.min(28,k.length+4))}));
  XLSX.utils.book_append_sheet(wb,ws1,'Talepler');

  // KPI Özet sheet
  const summary=[
    ['TAKIMHANE PERFORMANS RAPORU',''],['Dönem',periodLbl],['Bölüm',bolLbl],['Rapor Tarihi',new Date().toLocaleString('tr-TR')],['',''],
    ['Toplam Talep',m.total],['Teslim Edilen',m.delivered],['Açık',m.open],['Beklemede (stok)',m.held],['Geciken',m.late],
    ['Zamanında Teslim Oranı (%)',m.onTimeRate==null?'—':m.onTimeRate],['Hedefli Teslim Sayısı',m.onTimeBase],
    ['Ortalama Hazırlık Süresi (sa)',hrs(m.avgLead)||'—'],['',''],
    ['AŞAMA BAZINDA ORT. SÜRE (sa)',''],
    ['Talep bekleme',hrs(m.avgStage[0])||'—'],['ERP çıkışı',hrs(m.avgStage[1])||'—'],['Takım bağlama',hrs(m.avgStage[2])||'—'],['Teslim bekleme',hrs(m.avgStage[3])||'—'],
  ];
  const ws2=XLSX.utils.aoa_to_sheet(summary); ws2['!cols']=[{wch:34},{wch:22}];
  XLSX.utils.book_append_sheet(wb,ws2,'KPI Özet');

  // Bölüm Performansı sheet
  const depRows=store.config.departments.map(d=>{ const D=m.byDept[d.name]||{total:0,delivered:0,onTime:0,onTimeBase:0,leadSum:0,leadCount:0};
    return {'Bölüm':d.name,'Talep':D.total,'Teslim':D.delivered,'Zamanında (%)':D.onTimeBase?Math.round(D.onTime/D.onTimeBase*100):'—','Ort. Süre (sa)':D.leadCount?hrs(D.leadSum/D.leadCount):'—'}; });
  const ws3=XLSX.utils.json_to_sheet(depRows); ws3['!cols']=[{wch:22},{wch:10},{wch:10},{wch:14},{wch:16}];
  XLSX.utils.book_append_sheet(wb,ws3,'Bölüm Performansı');

  // Personel performansı
  const pp=computePersonnel(reqs);
  const persRows=pp.map(p=>({'Personel':p.name,'ERP Çıkışı':p.toplama,'Takım Bağlama':p.hazirlama,'Boy Alma / Balans':p.hazir,'Teslim':p.teslim,'Toplam İşlem':p.total,'Ort. İşlem Süresi (sa)':p.respCount?hrs(p.respSum/p.respCount):'—','Son İşlem':p.last?new Date(p.last).toLocaleString('tr-TR'):''}));
  const ws4=XLSX.utils.json_to_sheet(persRows.length?persRows:[{'Personel':'(veri yok)'}]); ws4['!cols']=[{wch:20},{wch:14},{wch:14},{wch:14},{wch:10},{wch:13},{wch:18},{wch:18}];
  XLSX.utils.book_append_sheet(wb,ws4,'Personel Performansı');

  const fn='takimhane_rapor_'+new Date().toISOString().slice(0,10)+'.xlsx';
  XLSX.writeFile(wb,fn); notify('Rapor indirildi',fn+' · '+reqs.length+' talep','ok');
}catch(e){ notify('Hata','Rapor oluşturulamadı: '+e.message,'err'); } }

/* ============ ARŞİV ============ */
function renderArsiv(){
  const bsel=document.getElementById('ar_bolum'); const bc=bsel.value;
  const depts=(store.config&&store.config.departments)||[];
  bsel.innerHTML='<option value="" data-i18n="flt.allDept">Tüm Bölümler</option>'+depts.map(d=>`<option ${d.name===bc?'selected':''}>${esc(d.name)}</option>`).join('');
  const isNC=roleOf(currentUser)==='nc';
  const banner=document.getElementById('arNcBanner'); if(banner){banner.style.display=isNC?'block':'none';banner.textContent=t('lbl.nc_arsiv');}
  const ksel=document.getElementById('ar_kaynak'); if(ksel&&isNC) ksel.value='nc';
  const kf=document.getElementById('ar_kaynak').value;
  const q=document.getElementById('ar_search').value.toLowerCase();
  const bf=document.getElementById('ar_bolum').value;
  const from=document.getElementById('ar_from').value? new Date(document.getElementById('ar_from').value+'T00:00').getTime():0;
  const to=document.getElementById('ar_to').value? new Date(document.getElementById('ar_to').value+'T23:59').getTime():0;
  const durum=arDurumSel();
  let list=arsivBase(durum);
  list=list.filter(r=>{ const t=arEventTs(r);
    if(bf&&machineDept(r.tezgah)!==bf) return false;
    if(kf==='nc'&&r.source!=='nc') return false;
    if(kf==='uretim'&&r.source==='nc') return false;
    if(from&&t<from) return false; if(to&&t>to) return false;
    if(q&&!(`${r.id} ${r.isemri} ${r.tezgah} ${r.op} ${r.iptal&&r.iptal.neden||''}`.toLowerCase().includes(q))) return false;
    return true; });
  list.sort((a,b)=>arEventTs(b)-arEventTs(a));
  document.getElementById('arCnt').textContent=list.length;
  const ttl=document.querySelector('#view-arsiv .panel-h h2'); if(ttl) ttl.textContent=durum==='iptal'?'İptal Edilen Talepler (Arşiv)':(durum==='tum'?'Teslim + İptal Edilen Talepler (Arşiv)':'Teslim Edilen Talepler (Arşiv)');
  const onTimeN=list.filter(r=>onTime(r)===true).length, otBase=list.filter(r=>onTime(r)!==null).length;
  if(durum==='iptal'){ const d7=list.filter(r=>now()-(r.iptal.ts||0)<7*86400000).length;
    document.getElementById('arStats').innerHTML=
    `<div class="stat s-acil" style="background:rgba(239,68,68,.08)"><div class="n" style="color:var(--red)">${list.length}</div><div class="l">İptal Edilen</div></div>
     <div class="stat s-bek"><div class="n">${list.filter(iptalStarted).length}</div><div class="l">Hazırlık Başlamıştı</div></div>
     <div class="stat s-aktif"><div class="n">${list.filter(r=>!iptalStarted(r)).length}</div><div class="l">Talep Aşamasında</div></div>
     <div class="stat s-hazir"><div class="n">${d7}</div><div class="l">Son 7 Gün</div></div>`;
  } else document.getElementById('arStats').innerHTML=
    `<div class="stat s-teslim"><div class="n">${list.length}</div><div class="l">Arşivde Talep</div></div>
     <div class="stat s-hazir"><div class="n">${otBase?Math.round(onTimeN/otBase*100):'—'}${otBase?'%':''}</div><div class="l">Zamanında</div></div>
     <div class="stat s-aktif"><div class="n">${list.filter(r=>r.teslimTeyit&&r.teslimTeyit.onay).length}</div><div class="l">Teslim Teyitli</div></div>
     <div class="stat s-bek"><div class="n">${list.filter(r=>r.edited).length}</div><div class="l">Düzenlenmiş</div></div>`;
  const wrap=document.getElementById('arsivList');
  if(!list.length){ wrap.innerHTML=emptyHTML('Seçilen filtrelerde arşiv kaydı yok.'); return; }
  wrap.innerHTML=list.map(r=>isIptal(r)?arIptalRow(r):`<div class="req p-${r.oncelik}" onclick="openModal('${r.id}')">
    <div class="req-top"><div style="flex:1">
      <div class="req-id">${r.id} ${r.source==='nc'?'<span class="chip nc-src">⚙ NC</span>':''}<span class="chip dept">${esc(machineDept(r.tezgah))}</span>${r.edited?'<span class="edited-tag">↻ düzenlendi</span>':''}${msgCount(r)?`<span class="edited-tag" style="color:var(--blue)">💬 ${msgCount(r)}</span>`:''}</div>
      <div class="req-title">İş Emri ${esc(r.isemri)}${r.op?` <span style="font-size:13px;color:var(--ink-dim);font-weight:500">· ${esc(r.op)}</span>`:''}</div>
      <div class="req-meta"><span>Tezgah <b>${esc(r.tezgah)}</b></span><span>Teslim <b>${fmtDT(deliveredTs(r))}</b></span><span>Süre <b>${fmtDur(leadMs(r))}</b></span></div>
    </div><div style="text-align:right">${onTime(r)===true?'<span class="chip" style="background:rgba(55,214,122,.15);color:var(--green)">Zamanında</span>':(onTime(r)===false?'<span class="chip late">Geç</span>':'')}${r.teslimTeyit&&r.teslimTeyit.onay?'<br><span class="chip" style="background:rgba(55,214,122,.12);color:var(--green);margin-top:4px;display:inline-block">✓ Teyitli</span>':''}</div></div>
  </div>`).join('');
}
/* v240: arşiv durumu — teslim (varsayılan) / iptal / tümü */
function arDurumSel(){
  let sel=document.getElementById('ar_durum');
  if(!sel){ const k=document.getElementById('ar_kaynak'); if(k&&k.parentNode){ sel=document.createElement('select'); sel.id='ar_durum'; sel.title='Durum';
      sel.innerHTML='<option value="teslim">✓ Teslim edilenler</option><option value="iptal">❌ İptal edilenler</option><option value="tum">Tümü</option>';
      sel.onchange=function(){ window._arDurum=sel.value; renderArsiv(); }; k.parentNode.insertBefore(sel,k); } }
  if(window._arDurum&&sel&&sel.value!==window._arDurum) sel.value=window._arDurum;
  const v=sel?sel.value:(window._arDurum||'teslim'); return ['teslim','iptal','tum'].indexOf(v)>=0?v:'teslim';
}
function arsivBase(durum){
  const all=visibleReqs();
  if(durum==='iptal') return all.filter(isIptal);
  if(durum==='tum') return all.filter(r=>isIptal(r)||r.stage===4);
  return all.filter(r=>r.stage===4&&!isIptal(r));
}
function arEventTs(r){ return isIptal(r)?(r.iptal.ts||createdTs(r)):(deliveredTs(r)||createdTs(r)); }
function arIptalRow(r){
  return `<div class="req iptal p-${r.oncelik}" onclick="openModal('${r.id}')">
    <div class="req-top"><div style="flex:1">
      <div class="req-id">${r.id} ${r.source==='nc'?'<span class="chip nc-src">⚙ NC</span>':''}<span class="chip dept">${esc(machineDept(r.tezgah))}</span><span class="chip iptal">❌ İptal</span></div>
      <div class="req-title">${r.isAparat?'Aparat':'İş Emri '+esc(r.isemri)}${r.op?` <span style="font-size:13px;color:var(--ink-dim);font-weight:500">· ${esc(r.op)}</span>`:''}</div>
      <div class="req-meta"><span>Tezgah <b>${esc(r.tezgah)}</b></span><span>İptal <b>${fmtDT(r.iptal.ts)}</b></span><span>İptal eden <b>${esc(r.iptal.by||'—')}</b></span><span>Aşama <b>${esc(iptalStageLbl(r))}</b></span></div>
      ${r.iptal.neden?`<div class="holdnote" style="margin-top:6px;background:rgba(239,68,68,.08);border-color:rgba(239,68,68,.35);color:var(--red)">Neden: ${esc(r.iptal.neden)}</div>`:''}
    </div><div style="text-align:right">${iptalStarted(r)?'<span class="chip" style="background:rgba(255,176,32,.15);color:var(--amber)">Hazırlık başlamıştı</span>':''}</div></div>
  </div>`;
}
function exportArchive(){ try{
  const q=document.getElementById('ar_search').value.toLowerCase();
  const bf=document.getElementById('ar_bolum').value;
  const from=document.getElementById('ar_from').value? new Date(document.getElementById('ar_from').value+'T00:00').getTime():0;
  const to=document.getElementById('ar_to').value? new Date(document.getElementById('ar_to').value+'T23:59').getTime():0;
  const durum=arDurumSel();
  let list=arsivBase(durum).filter(r=>{ const t=arEventTs(r);
    if(bf&&machineDept(r.tezgah)!==bf) return false; if(from&&t<from) return false; if(to&&t>to) return false;
    if(q&&!(`${r.id} ${r.isemri} ${r.tezgah} ${r.op} ${r.iptal&&r.iptal.neden||''}`.toLowerCase().includes(q))) return false; return true; })
    .sort((a,b)=>arEventTs(b)-arEventTs(a));
  const arRow=r=>Object.assign(talepRow(r), durum==='teslim'?{}:{'Durum':isIptal(r)?'İptal':'Teslim','İptal Tarihi':isIptal(r)?fmtFull(r.iptal.ts):'','İptal Eden':isIptal(r)?(r.iptal.by||''):'','İptal Nedeni':isIptal(r)?(r.iptal.neden||''):'','İptal Anındaki Aşama':isIptal(r)?iptalStageLbl(r):''});
  const wb=XLSX.utils.book_new(); const ws=XLSX.utils.json_to_sheet(list.length?list.map(arRow):[{'TLP No':'(veri yok)'}]);
  ws['!cols']=Object.keys(list.length?arRow(list[0]):{'a':1}).map(k=>({wch:Math.max(12,Math.min(28,k.length+4))}));
  XLSX.utils.book_append_sheet(wb,ws,'Arşiv');
  XLSX.writeFile(wb,'takimhane_arsiv_'+new Date().toISOString().slice(0,10)+'.xlsx'); notify('Arşiv indirildi',list.length+' kayıt','ok');
}catch(e){ notify('Hata','Arşiv aktarılamadı: '+e.message,'err'); } }

/* ============ MESAJLAŞMA / NOTLAR ============ */
function msgCount(r){ return ((r&&r.mesajlar)||[]).filter(function(m){ return !(m&&typeof m.text==='string'&&m.text.indexOf('Otomatik eskalasyon')>=0); }).length; }

/* Sistem tarafından yazılan kayıt mı (eskalasyon, otomatik arşiv vb.)
   Bunlar talep detayında görünür ama zil rozetini artırmaz. */
function isSysMsg(m){
  if(!m) return false;
  if(m.sys) return true;
  var by=String(m.by||'');
  return /^Sistem/i.test(by) || /otomatik/i.test(by);
}
/* Eski sürümlerden kalan otomatik eskalasyon mesajı mı */
function isEscMsg(m){ return !!m && typeof m.text==='string' && m.text.indexOf('Otomatik eskalasyon')>=0; }
function visMsgs(r){ return ((r&&r.mesajlar)||[]).filter(function(m){ return !isEscMsg(m); }); }
window.isEscMsg=isEscMsg; window.visMsgs=visMsgs;
/* Yalnızca insanların yazdığı mesajlar */
function humanMsgs(r){ return ((r&&r.mesajlar)||[]).filter(function(m){ return !isSysMsg(m); }); }
window.isSysMsg=isSysMsg; window.humanMsgs=humanMsgs;

/* ── Okunmamış mesaj takibi (kullanıcı + şirket bazlı, cihazda saklanır) ── */
function _seenKey(){ return 'msgSeen_'+(tenantCode||'L')+'_'+((currentUser&&currentUser.sicil)||'x'); }
function loadSeen(){ try{ return JSON.parse(safeStorage.get(_seenKey())||'{}')||{}; }catch(e){ return {}; } }
function saveSeen(o){ try{ safeStorage.set(_seenKey(), JSON.stringify(o)); }catch(e){} seenPush(); }
/* Okundu durumu sunucuda kullanıcıya bağlı tutulur: telefonda okunan bilgisayarda da okunmuş görünür */
var _seenT=null;
function seenPush(){ if(!SERVER_MODE||!authToken||!currentUser) return; clearTimeout(_seenT); _seenT=setTimeout(function(){
  fetch('api/seen',{method:'POST',headers:Object.assign({'Content-Type':'application/json'},getAuthHeaders()),body:JSON.stringify({msg:loadSeen(),bell:bellSeenTs()})}).catch(function(){});
},1200); }
function seenPull(){ if(!SERVER_MODE||!authToken||!currentUser) return; fetch('api/seen',{cache:'no-cache',headers:getAuthHeaders()}).then(function(r){ return r.ok?r.json():null; }).then(function(d){
  if(!d) return; var ch=false, mm=loadSeen();
  Object.keys(d.msg||{}).forEach(function(k){ if((d.msg[k]||0)>(mm[k]||0)){ mm[k]=d.msg[k]; ch=true; } });
  if(ch){ try{ safeStorage.set(_seenKey(), JSON.stringify(mm)); }catch(e){} _seenCache=null; }
  if((d.bell||0)>bellSeenTs()){ safeStorage.set(_bellKey(), String(d.bell)); ch=true; }
  if(ch){ try{ updateBellBadge(); renderAll(); }catch(e){} }
}).catch(function(){}); }
window.seenPull=seenPull; window.seenPush=seenPush;
let _seenCache=null;
function seenMap(){ if(!_seenCache) _seenCache=loadSeen(); return _seenCache; }
function resetSeenCache(){ _seenCache=null; }
window.resetSeenCache=resetSeenCache;
/* Bu talepte kaç mesaj okunmadı */
function unreadCount(r){
  if(!r||!r.mesajlar||!r.mesajlar.length||!currentUser) return 0;
  if(!notifyAllowed(r)) return 0;
  const last=seenMap()[r.id]||0;
  const me=String(currentUser.sicil);
  // Sistem kayıtları rozet üretmez — yalnızca bir insanın yazdığı mesaj sayılır
  return humanMsgs(r).filter(m=>(m.ts||0)>last && String(m.sicil||'')!==me).length;
}
/* Talep açıldığında mesajları okundu say */
function markSeen(id){
  const r=store.reqs.find(x=>x.id===id); if(!r||!currentUser) return;
  const mm=seenMap();
  const lastTs=(r.mesajlar&&r.mesajlar.length)?Math.max.apply(null,r.mesajlar.map(m=>m.ts||0)):now();
  if((mm[id]||0)<lastTs){ mm[id]=lastTs; saveSeen(mm); }
}
window.unreadCount=unreadCount; window.markSeen=markSeen;
/* Zil listesi: kapsamdaki tüm mesajlı talepler — okunanlar da kalır */
function bellReqs(){
  if(!currentUser) return [];
  const me=String(currentUser.sicil);
  return (store.reqs||[])
    .filter(function(r){
      if(!r.mesajlar||!r.mesajlar.length) return false;
      if(!notifyAllowed(r)) return false;
      return humanMsgs(r).some(m=>String(m.sicil||'')!==me); // başkasından en az bir insan mesajı
    })
    .sort(function(a,b){
      const ua=unreadCount(a)>0?1:0, ub=unreadCount(b)>0?1:0;
      if(ua!==ub) return ub-ua;                              // okunmamışlar üstte
      const ha=humanMsgs(a), hb=humanMsgs(b);
      const la=ha.length?Math.max.apply(null,ha.map(m=>m.ts||0)):0;
      const lb=hb.length?Math.max.apply(null,hb.map(m=>m.ts||0)):0;
      return lb-la;
    });
}
window.bellReqs=bellReqs;
/* Yalnızca okunmamışlar — rozet sayısı için */
function unreadReqs(){ return bellReqs().filter(r=>unreadCount(r)>0); }
function unreadTotal(){ return unreadReqs().reduce((s,r)=>s+unreadCount(r),0); }
window.unreadReqs=unreadReqs; window.unreadTotal=unreadTotal;


/* ═══════════════ DUYURU PANOSU ═══════════════ */
var ONEM={bilgi:{l:'BİLGİ',ic:'ℹ',c:'#6fb4ff',bg:'rgba(78,163,255,.15)'},onem:{l:'ÖNEMLİ',ic:'⚠',c:'#ffb020',bg:'rgba(255,176,32,.15)'},acil:{l:'ACİL',ic:'🚨',c:'#ff6b6b',bg:'rgba(255,90,90,.16)'}};
function _duys(){ if(!store.duyurular) store.duyurular=[]; return store.duyurular; }
function duyAktif(d){ return d && !d.silindi && (!d.bitis || d.bitis>now()); }
/* Bir kişi bu duyurunun hedef kitlesinde mi */
function duyKitlede(d,p){
  if(!d||!p) return false;
  var r=normRole(p.rol);
  if(r==='yonetici') return true;
  if(d.by && String(d.by.sicil)===String(p.sicil)) return true;
  var k=d.kime||{tip:'herkes'};
  if(k.tip==='herkes') return true;
  if(k.tip==='rol') return r===k.deger;
  if(k.tip==='bolum'){
    var n=normTr(k.deger), bl=[p.bolum].concat(p.bolumler||[]);
    if(currentUser && String(currentUser.sicil)===String(p.sicil) && typeof userDepts==='function') bl=bl.concat(userDepts());
    return r==='uretim' && bl.some(function(b){ return normTr(b||'')===n; });
  }
  if(k.tip==='kisi') return Array.isArray(k.deger) && k.deger.map(String).indexOf(String(p.sicil))>=0;
  return false;
}
function duyOkudu(d){ return !!(currentUser && d.okuyanlar && d.okuyanlar[currentUser.sicil]); }
function duyGorunen(){
  if(!currentUser) return [];
  return _duys().filter(function(d){ return duyKitlede(d,currentUser); })
    .sort(function(a,b){ return ((b.pin?1:0)-(a.pin?1:0)) || ((b.ts||0)-(a.ts||0)); });
}
function duyOkunmamis(){ return duyGorunen().filter(function(d){ return duyAktif(d) && !duyOkudu(d); }); }
function duyKimeEtiket(k){ k=k||{tip:'herkes'}; if(k.tip==='rol') return ({takimhane:'Takımhane',nc:'NC',uretim:'Üretim'})[k.deger]||k.deger; if(k.tip==='bolum') return k.deger;
  if(k.tip==='kisi'){ var ad=(k.deger||[]).map(function(s){ var p=getPerson(s); return p?userName(p):s; }); return ad.length<=2?ad.join(', '):(ad.slice(0,2).join(', ')+' +'+(ad.length-2)); }
  return 'Herkes'; }
function duyOku(id){
  var d=_duys().find(function(x){ return x.id===id; }); if(!d||!currentUser) return;
  d.okuyanlar=d.okuyanlar||{}; if(!d.okuyanlar[currentUser.sicil]){ d.okuyanlar[currentUser.sicil]=now(); save(); }
  renderAnnStrip(); updateAnnBadge(); if(document.getElementById('duyOv')) openDuyuru(_duyTab);
}
window.duyOku=duyOku;

/* ── Başlık rozeti ── */
function updateAnnBadge(){
  var n=currentUser?duyOkunmamis().length:0;
  [['annBtn','annBadge'],['mobAnnBtn','mobAnnBadge']].forEach(function(p){
    var btn=document.getElementById(p[0]), b=document.getElementById(p[1]); if(!btn||!b) return;
    btn.style.display=currentUser?'':'none';
    if(n>0){ b.textContent=n>99?'99+':n; b.style.display='flex'; } else b.style.display='none';
  });
}
window.updateAnnBadge=updateAnnBadge;

/* ── Acil şerit: okunmamış acil duyurular tüm sekmelerin üstünde ── */
function renderAnnStrip(){
  var el=document.getElementById('annStrip'); if(!el) return;
  var list=currentUser?duyOkunmamis().filter(function(d){ return d.onem==='acil'; }):[];
  el.innerHTML=list.map(function(d){
    return '<div style="display:flex;gap:10px;align-items:flex-start;background:rgba(255,90,90,.11);border:1px solid rgba(255,90,90,.38);border-left:3px solid #ff5a5a;border-radius:10px;padding:10px 12px;margin-bottom:10px">'
      +'<span style="font-size:16px;line-height:1.2">🚨</span>'
      +'<div style="flex:1;min-width:0;cursor:pointer" onclick="openDuyuru(\'tum\')"><div style="font:700 13px/1.3 var(--body);color:#ff9c9c">'+esc(d.baslik)+'</div>'
      +(d.metin?'<div style="font:400 12px/1.45 var(--body);color:var(--ink-dim);margin-top:3px">'+esc(d.metin)+'</div>':'')+'</div>'
      +'<button onclick="duyOku(\''+d.id+'\')" style="flex-shrink:0;background:transparent;border:1px solid rgba(255,90,90,.45);color:#ff8a8a;border-radius:7px;padding:6px 10px;font:700 11px var(--body);cursor:pointer">Okudum</button></div>';
  }).join('');
}
window.renderAnnStrip=renderAnnStrip;

/* ── Pano ── */
var _duyTab='tum';
function closeDuyuru(){ var o=document.getElementById('duyOv'); if(o) o.remove(); }
function openDuyuru(tab){
  _duyTab=tab||'tum';
  closeDuyuru();
  var all=duyGorunen(), aktif=all.filter(duyAktif), unread=aktif.filter(function(d){ return !duyOkudu(d); });
  var list=_duyTab==='okunmamis'?unread:(_duyTab==='arsiv'?all.filter(function(d){ return !duyAktif(d); }):aktif);
  var master=isSysAdmin();
  var chip=function(k,l){ var on=_duyTab===k; return '<button onclick="openDuyuru(\''+k+'\')" style="border-radius:20px;padding:6px 12px;font:700 11px var(--body);cursor:pointer;border:1px solid '+(on?'var(--teal)':'var(--line)')+';background:'+(on?'var(--teal)':'transparent')+';color:'+(on?'#06231e':'var(--ink-mut)')+'">'+l+'</button>'; };
  var rows=list.length?list.map(function(d){
    var o=ONEM[d.onem]||ONEM.bilgi, ok=duyOkudu(d), act=duyAktif(d);
    var nOk=Object.keys(d.okuyanlar||{}).length;
    var bitis=d.bitis?('⏳ '+fmtFull(d.bitis)+' biter'):'';
    return '<div style="position:relative;background:var(--panel);border:1px solid '+((!ok&&act)?'rgba(255,176,32,.45)':'var(--line)')+';border-radius:11px;padding:12px 13px;margin-bottom:8px">'
      +((!ok&&act)?'<span style="position:absolute;top:14px;right:13px;width:8px;height:8px;border-radius:50%;background:#ffb020;box-shadow:0 0 6px #ffb020"></span>':'')
      +'<div style="display:flex;align-items:center;gap:7px;margin-bottom:7px;padding-right:16px">'
      +'<span style="font:800 9px/1 var(--body);letter-spacing:.5px;padding:3px 7px;border-radius:4px;background:'+o.bg+';color:'+o.c+'">'+o.l+'</span>'
      +(d.pin?'<span style="font-size:11px">📌</span>':'')
      +'<span style="font:600 10px var(--body);color:var(--ink-mut);margin-left:auto">'+esc(duyKimeEtiket(d.kime))+'</span></div>'
      +'<div style="font:700 13.5px/1.3 var(--body);color:var(--ink)">'+esc(d.baslik)+'</div>'
      +(d.metin?'<div style="font:400 12px/1.5 var(--body);color:var(--ink-dim);margin-top:4px;white-space:pre-wrap">'+esc(d.metin)+'</div>':'')
      +'<div style="display:flex;align-items:center;gap:9px;flex-wrap:wrap;margin-top:9px;font:500 10px var(--body);color:var(--ink-mut)">'
      +'<span>'+fmtFull(d.ts)+(d.by?' · '+esc(d.by.ad||''):'')+'</span>'+(bitis&&act?'<span>'+bitis+'</span>':'')
      +'<span style="margin-left:auto;display:flex;gap:6px">'
      +(master?'<button onclick="openDuyTakip(\''+d.id+'\')" style="background:transparent;border:1px solid var(--line);color:var(--ink-dim);border-radius:6px;padding:4px 8px;font:700 10px var(--body);cursor:pointer">👁 '+nOk+' okudu</button>':'')
      +(master&&act?'<button onclick="duySil(\''+d.id+'\')" style="background:transparent;border:1px solid rgba(255,90,90,.35);color:#ff8a8a;border-radius:6px;padding:4px 8px;font:700 10px var(--body);cursor:pointer">Kaldır</button>':'')
      +(act?(ok?'<span style="font:700 10.5px var(--body);color:var(--green)">✓ Okundu</span>':'<button onclick="duyOku(\''+d.id+'\')" style="background:transparent;border:1px solid rgba(34,194,166,.45);color:var(--teal);border-radius:6px;padding:4px 9px;font:700 10.5px var(--body);cursor:pointer">Okudum</button>'):'')
      +'</span></div></div>';
  }).join(''):'<div style="padding:36px 16px;text-align:center;color:var(--ink-mut)"><div style="font-size:28px;margin-bottom:8px">📢</div><div style="font:600 13px var(--body);color:var(--ink)">'+(_duyTab==='arsiv'?'Arşivde duyuru yok':(_duyTab==='okunmamis'?'Okunmamış duyuru yok':'Henüz duyuru yok'))+'</div></div>';
  var ov=document.createElement('div'); ov.id='duyOv';
  ov.style.cssText='position:fixed;inset:0;z-index:9000;background:rgba(0,0,0,.5);display:flex;justify-content:center;align-items:flex-start;padding:60px 12px 20px';
  ov.onclick=function(e){ if(e.target===ov) closeDuyuru(); };
  ov.innerHTML='<div style="width:100%;max-width:520px;max-height:calc(100vh - 80px);display:flex;flex-direction:column;background:var(--bg2);border:1px solid var(--line2);border-radius:16px;box-shadow:0 30px 70px rgba(0,0,0,.55);overflow:hidden">'
    +'<div style="display:flex;align-items:center;gap:9px;padding:14px 15px;border-bottom:1px solid var(--line2)"><span style="font-size:17px">📢</span><span style="font:800 15px var(--body);color:var(--ink);flex:1">Duyuru Panosu</span>'
    +(master?'<button onclick="openDuyForm()" style="background:var(--amber);color:#10141b;border:0;border-radius:8px;padding:8px 12px;font:800 11.5px var(--body);cursor:pointer">＋ Yeni</button>':'')
    +'<button onclick="closeDuyuru()" style="background:transparent;border:0;color:var(--ink-mut);font-size:22px;cursor:pointer;line-height:1;padding:0 4px">×</button></div>'
    +'<div style="display:flex;gap:6px;padding:11px 15px 4px;flex-wrap:wrap">'+chip('tum','Tümü · '+aktif.length)+chip('okunmamis','Okunmamış · '+unread.length)+chip('arsiv','Arşiv')+'</div>'
    +'<div style="overflow:auto;padding:8px 15px 15px">'+rows+'</div></div>';
  document.body.appendChild(ov);
}
window.openDuyuru=openDuyuru; window.closeDuyuru=closeDuyuru;

/* ── Yeni duyuru (yalnız yönetici) ── */
var _df={onem:'bilgi',kime:{tip:'herkes'},sure:'1h',pin:false};
function openDuyForm(){
  if(!isSysAdmin()){ notify('Yetki yok','Duyuruyu yalnız Sistem Yöneticisi yayınlar','err'); return; }
  closeDuyuru();
  var deps=((store.config&&store.config.departments)||[]).map(function(d){ return d.name; });
  var seg=function(k){ var o=ONEM[k], on=_df.onem===k; return '<button onclick="_dfSet(\'onem\',\''+k+'\')" style="flex:1;border-radius:8px;padding:9px 4px;font:700 11.5px var(--body);cursor:pointer;border:1px solid '+(on?o.c:'var(--line)')+';background:'+(on?o.bg:'transparent')+';color:'+(on?o.c:'var(--ink-mut)')+'">'+o.ic+' '+({bilgi:'Bilgi',onem:'Önemli',acil:'Acil'})[k]+'</button>'; };
  var pill=function(on,l,fn){ return '<button onclick="'+fn+'" style="border-radius:20px;padding:6px 12px;font:600 11px var(--body);cursor:pointer;border:1px solid '+(on?'rgba(34,194,166,.5)':'var(--line)')+';background:'+(on?'rgba(34,194,166,.14)':'transparent')+';color:'+(on?'var(--teal)':'var(--ink-mut)')+'">'+l+'</button>'; };
  var k=_df.kime;
  var kimeHtml=pill(k.tip==='herkes','Herkes',"_dfKime('herkes','')")+pill(k.tip==='rol'&&k.deger==='takimhane','Takımhane',"_dfKime('rol','takimhane')")+pill(k.tip==='rol'&&k.deger==='nc','NC',"_dfKime('rol','nc')")+pill(k.tip==='rol'&&k.deger==='uretim','Üretim',"_dfKime('rol','uretim')")
    +(deps.length?'<select onchange="_dfKime(\'bolum\',this.value)" style="border-radius:20px;padding:6px 10px;font:600 11px var(--body);border:1px solid '+(k.tip==='bolum'?'rgba(34,194,166,.5)':'var(--line)')+';background:'+(k.tip==='bolum'?'rgba(34,194,166,.14)':'var(--bg2)')+';color:'+(k.tip==='bolum'?'var(--teal)':'var(--ink-mut)')+';width:auto"><option value="">Bölüm seç ▾</option>'+deps.map(function(n){ return '<option'+(k.tip==='bolum'&&k.deger===n?' selected':'')+'>'+esc(n)+'</option>'; }).join('')+'</select>':'');
  var _ks=(k.tip==='kisi'&&Array.isArray(k.deger))?k.deger.map(String):[];
  var _ppl=uniqPersonnel().filter(function(p){ return String(p.sicil)!=='admin' && _ks.indexOf(String(p.sicil))<0; })
    .sort(function(a,b){ return userName(a).localeCompare(userName(b),'tr'); });
  kimeHtml+='<input placeholder="🔍 Kişi ara" oninput="_dfKisiQ(this)" style="border-radius:20px;padding:6px 11px;font:600 11px var(--body);width:118px">';
  kimeHtml+='<select onchange="if(this.value)_dfKisi(this.value)" style="border-radius:20px;padding:6px 10px;font:600 11px var(--body);border:1px solid '+(k.tip==='kisi'?'rgba(34,194,166,.5)':'var(--line)')+';background:'+(k.tip==='kisi'?'rgba(34,194,166,.14)':'var(--bg2)')+';color:'+(k.tip==='kisi'?'var(--teal)':'var(--ink-mut)')+';width:auto;max-width:170px"><option value="">👤 Kişi seç ▾</option>'
    +_ppl.map(function(p){ return '<option value="'+esc(p.sicil)+'">'+esc(userName(p))+' · '+esc(ROLE_LABEL[normRole(p.rol)]||p.rol)+'</option>'; }).join('')+'</select>';
  if(_ks.length) kimeHtml+='<div style="flex-basis:100%;display:flex;gap:6px;flex-wrap:wrap;margin-top:2px">'
    +_ks.map(function(s){ var p=getPerson(s); return '<span style="display:inline-flex;align-items:center;gap:6px;background:rgba(34,194,166,.12);border:1px solid rgba(34,194,166,.4);color:var(--teal);border-radius:20px;padding:5px 6px 5px 11px;font:600 11px var(--body)">'+esc(p?userName(p):s)+'<button onclick="_dfKisiSil(\''+esc(s)+'\')" style="background:rgba(34,194,166,.2);border:0;color:var(--teal);width:18px;height:18px;border-radius:50%;cursor:pointer;font:700 12px/1 var(--body);padding:0">×</button></span>'; }).join('')+'</div>';
  var sure=[['bugun','Bugün'],['3g','3 gün'],['1h','1 hafta'],['yok','Süresiz']].map(function(s){ return pill(_df.sure===s[0],s[1],"_dfSet('sure','"+s[0]+"')"); }).join('');
  var lb=function(t){ return '<div style="font:700 10px/1 var(--body);letter-spacing:.8px;text-transform:uppercase;color:var(--ink-mut);margin:14px 0 7px">'+t+'</div>'; };
  var ov=document.createElement('div'); ov.id='duyOv';
  ov.style.cssText='position:fixed;inset:0;z-index:9000;background:rgba(0,0,0,.5);display:flex;justify-content:center;align-items:flex-start;padding:50px 12px 20px;overflow:auto';
  ov.innerHTML='<div style="width:100%;max-width:480px;background:var(--bg2);border:1px solid var(--line2);border-radius:16px;box-shadow:0 30px 70px rgba(0,0,0,.55);padding:16px 17px 18px">'
    +'<div style="display:flex;align-items:center;gap:9px;margin-bottom:4px"><span style="font:800 15px var(--body);color:var(--ink);flex:1">📢 Yeni Duyuru</span><button onclick="openDuyuru()" style="background:transparent;border:0;color:var(--ink-mut);font-size:22px;cursor:pointer;line-height:1">×</button></div>'
    +lb('Başlık')+'<input id="dfBaslik" maxlength="90" value="'+esc(_df.baslik||'')+'" oninput="_df.baslik=this.value" placeholder="Örn. Tezgah 220 bugün bakımda" style="width:100%">'
    +lb('Açıklama')+'<textarea id="dfMetin" maxlength="600" oninput="_df.metin=this.value" placeholder="Kısa açıklama (isteğe bağlı)" style="width:100%;min-height:72px;resize:vertical">'+esc(_df.metin||'')+'</textarea>'
    +lb('Önem')+'<div style="display:flex;gap:6px">'+seg('bilgi')+seg('onem')+seg('acil')+'</div>'
    +lb('Kime')+'<div style="display:flex;gap:6px;flex-wrap:wrap">'+kimeHtml+'</div>'
    +lb('Ne zamana kadar')+'<div style="display:flex;gap:6px;flex-wrap:wrap">'+sure+'</div>'
    +'<label style="display:flex;align-items:center;justify-content:space-between;gap:10px;background:var(--panel);border:1px solid var(--line);border-radius:9px;padding:10px 12px;margin-top:12px;font:600 12px var(--body);color:var(--ink);cursor:pointer">📌 Listenin başına sabitle<input type="checkbox" '+(_df.pin?'checked':'')+' onchange="_df.pin=this.checked" style="width:18px;height:18px"></label>'
    +'<button onclick="duyYayinla()" style="width:100%;margin-top:14px;background:var(--amber);color:#10141b;border:0;border-radius:10px;padding:13px;font:800 13px var(--body);cursor:pointer">📢 Duyuruyu Yayınla</button>'
    +'<div style="font:400 10.5px/1.45 var(--body);color:var(--ink-mut);text-align:center;margin-top:8px">'+(_df.onem==='acil'?'Acil seçildi — hedef kitledeki herkese telefon bildirimi de gönderilecek.':(_df.kime.tip==='kisi'?'Kişiye özel duyuru — seçilen kişilere telefon bildirimi de gönderilecek.':'Duyuru panoda görünür; telefon bildirimi yalnız Acil duyurularda gönderilir.'))+'</div></div>';
  document.body.appendChild(ov);
}
function _dfSet(k,v){ _df[k]=v; openDuyForm(); }
function _dfKime(t,v){ if(t==='bolum'&&!v) return; _df.kime={tip:t,deger:v}; openDuyForm(); }
function _dfKisiQ(inp){ var sel=inp.nextElementSibling, q=normTr(inp.value), ilk=null; if(!sel) return;
  Array.prototype.forEach.call(sel.options,function(o,i){ if(!i) return; var ok=!q||normTr(o.text).indexOf(q)>=0; o.hidden=!ok; o.disabled=!ok; if(ok&&!ilk) ilk=o; }); }
window._dfKisiQ=_dfKisiQ;
function _dfKisi(s){ var cur=(_df.kime&&_df.kime.tip==='kisi'&&Array.isArray(_df.kime.deger))?_df.kime.deger.slice():[]; if(cur.indexOf(String(s))<0) cur.push(String(s)); _df.kime={tip:'kisi',deger:cur}; openDuyForm(); }
function _dfKisiSil(s){ var cur=((_df.kime&&_df.kime.deger)||[]).filter(function(x){ return String(x)!==String(s); }); _df.kime=cur.length?{tip:'kisi',deger:cur}:{tip:'herkes'}; openDuyForm(); }
window.openDuyForm=openDuyForm; window._dfSet=_dfSet; window._dfKime=_dfKime; window._dfKisi=_dfKisi; window._dfKisiSil=_dfKisiSil;

function _duyBitis(s){
  var d=new Date();
  if(s==='bugun'){ d.setHours(23,59,59,0); return d.getTime(); }
  if(s==='3g') return now()+3*86400000;
  if(s==='1h') return now()+7*86400000;
  return null;
}
function duyHedefPush(d){
  var k=d.kime||{tip:'herkes'};
  if(k.tip==='rol') return {roles:[k.deger,'yonetici']};
  if(k.tip==='bolum') return {roles:['uretim','yonetici'], dept:k.deger};
  if(k.tip==='kisi') return {roles:[], sicils:(k.deger||[]).map(String)};
  return {roles:['uretim','nc','takimhane','yonetici']};
}
function duyYayinla(){
  if(!isSysAdmin()) return;
  var b=(_df.baslik||'').trim();
  if(!b){ notify('Başlık gerekli','Duyuruya kısa bir başlık yazın','err'); var i=document.getElementById('dfBaslik'); if(i) i.focus(); return; }
  if(_df.kime.tip==='kisi' && !(_df.kime.deger||[]).length){ notify('Kişi seçin','Kişiye özel duyuru için en az bir kişi seçin','err'); return; }
  var d={id:'D-'+now().toString(36)+'-'+Math.random().toString(36).slice(2,6), ts:now(), _upd:now(),
    by:{sicil:currentUser.sicil, ad:userName(currentUser)}, baslik:b, metin:(_df.metin||'').trim(),
    onem:_df.onem, kime:Object.assign({},_df.kime), bitis:_duyBitis(_df.sure), pin:!!_df.pin, okuyanlar:{}};
  d.okuyanlar[currentUser.sicil]=now();
  var _relV=_df.relVer||'';
  if(_relV){ d.relVer=_relV; store.config.relAnnounced=_relV; store.cfgUpd=now(); if(typeof forceCfgPush==='function') forceCfgPush(); }
  _duys().unshift(d); save();
  try{ logAudit('Duyuru yayınlandı', b); }catch(e){}
  if(d.onem==='acil' || d.kime.tip==='kisi' || _relV){
    var h=duyHedefPush(d);
    pushSend({roles:h.roles, dept:h.dept||'', title:(d.onem==='acil'?'🚨 ':'📢 ')+b, body:d.metin||'Duyuru Panosu', url:'/?duyuru=1', tag:'duy-'+d.id, urgent:d.onem==='acil'});
  }
  _df={onem:'bilgi',kime:{tip:'herkes'},sure:'1h',pin:false};
  notify('Duyuru yayınlandı', d.onem==='acil'?'Telefonlara bildirim gönderildi':'Panoda görünüyor','ok');
  renderAnnStrip(); updateAnnBadge(); openDuyuru('tum');
}
function duySil(id){
  if(!isSysAdmin()) return;
  var d=_duys().find(function(x){ return x.id===id; }); if(!d) return;
  if(!confirm('"'+d.baslik+'" duyurusu kaldırılsın mı?\nArşive taşınır.')) return;
  d.silindi=now(); d._upd=now(); save(); try{ logAudit('Duyuru kaldırıldı', d.baslik); }catch(e){}
  renderAnnStrip(); updateAnnBadge(); openDuyuru(_duyTab);
}
window.duyYayinla=duyYayinla; window.duySil=duySil;

/* ── Okuma takibi (yönetici) ── */
var _dtTab='okumadi';
function openDuyTakip(id,tab){
  if(!isSysAdmin()) return;
  if(tab) _dtTab=tab;
  var d=_duys().find(function(x){ return x.id===id; }); if(!d) return;
  closeDuyuru();
  var kitle=uniqPersonnel().filter(function(p){ return duyKitlede(d,p); });
  var ok=d.okuyanlar||{};
  var okudu=kitle.filter(function(p){ return ok[p.sicil]; }), okumadi=kitle.filter(function(p){ return !ok[p.sicil]; });
  var pct=kitle.length?Math.round(okudu.length*100/kitle.length):0;
  var list=_dtTab==='okudu'?okudu:okumadi;
  var ini=function(p){ return ((p.ad||'?')[0]+((p.soyad||'')[0]||'')).toUpperCase(); };
  var tabB=function(k,l,col){ var on=_dtTab===k; return '<button onclick="openDuyTakip(\''+id+'\',\''+k+'\')" style="flex:1;border-radius:8px;padding:8px;font:700 11.5px var(--body);cursor:pointer;border:1px solid '+(on?col:'var(--line)')+';background:'+(on?col:'transparent')+';color:'+(on?'#fff':'var(--ink-mut)')+'">'+l+'</button>'; };
  var rows=list.length?list.map(function(p){
    return '<div data-q="'+_dq(userName(p)+' '+p.sicil+' '+(p.bolum||''))+'" style="display:flex;align-items:center;gap:10px;background:var(--panel);border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin-bottom:5px">'
      +'<span style="width:30px;height:30px;border-radius:50%;background:var(--line2);display:grid;place-items:center;font:800 10.5px var(--body);color:var(--ink-dim);flex-shrink:0">'+esc(ini(p))+'</span>'
      +'<div style="flex:1;min-width:0"><div style="font:600 12.5px var(--body);color:var(--ink)">'+esc(userName(p))+'</div><div style="font:500 10px var(--body);color:var(--ink-mut)">'+esc(ROLE_LABEL[normRole(p.rol)]||p.rol)+(p.bolum?' · '+esc(p.bolum):'')+'</div></div>'
      +(_dtTab==='okudu'?'<span style="font:600 10px var(--mono);color:var(--green)">✓ '+fmtFull(ok[p.sicil])+'</span>':'<button onclick="duyHatirlat(\''+id+'\',\''+p.sicil+'\')" style="background:transparent;border:1px solid rgba(255,176,32,.45);color:var(--amber);border-radius:6px;padding:5px 9px;font:700 10.5px var(--body);cursor:pointer">🔔 Hatırlat</button>')
      +'</div>';
  }).join(''):'<div style="padding:24px;text-align:center;color:var(--ink-mut);font:500 12.5px var(--body)">'+(_dtTab==='okudu'?'Henüz okuyan yok':'Herkes okudu ✓')+'</div>';
  var ov=document.createElement('div'); ov.id='duyOv';
  ov.style.cssText='position:fixed;inset:0;z-index:9000;background:rgba(0,0,0,.5);display:flex;justify-content:center;align-items:flex-start;padding:60px 12px 20px';
  ov.onclick=function(e){ if(e.target===ov) closeDuyuru(); };
  ov.innerHTML='<div style="width:100%;max-width:480px;max-height:calc(100vh - 80px);display:flex;flex-direction:column;background:var(--bg2);border:1px solid var(--line2);border-radius:16px;box-shadow:0 30px 70px rgba(0,0,0,.55);overflow:hidden">'
    +'<div style="display:flex;align-items:center;gap:9px;padding:14px 15px;border-bottom:1px solid var(--line2)"><button onclick="openDuyuru()" style="background:transparent;border:0;color:var(--ink-mut);font-size:20px;cursor:pointer;line-height:1">‹</button><span style="font:800 14.5px var(--body);color:var(--ink);flex:1">Okuma Takibi</span><button onclick="closeDuyuru()" style="background:transparent;border:0;color:var(--ink-mut);font-size:22px;cursor:pointer;line-height:1">×</button></div>'
    +'<div style="padding:13px 15px 0"><div style="background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:12px">'
    +'<div style="font:700 12.5px/1.35 var(--body);color:var(--ink)">'+(ONEM[d.onem]||ONEM.bilgi).ic+' '+esc(d.baslik)+'</div>'
    +'<div style="height:7px;border-radius:4px;background:var(--line2);overflow:hidden;margin:9px 0 6px"><i style="display:block;height:100%;width:'+pct+'%;background:linear-gradient(90deg,var(--teal),var(--green))"></i></div>'
    +'<div style="display:flex;justify-content:space-between;font:600 10.5px var(--body);color:var(--ink-mut)"><span><b style="color:var(--green)">'+okudu.length+'</b> / '+kitle.length+' kişi okudu</span><span>%'+pct+'</span></div></div></div>'
    +'<div style="display:flex;gap:6px;padding:11px 15px 6px">'+tabB('okumadi','Okumadı · '+okumadi.length,'#ff5a5a')+tabB('okudu','Okudu · '+okudu.length,'#22a06b')+'</div>'
    +'<div style="padding:0 15px 8px">'+_sbox('dtList','Kişi ara…')+'</div>'
    +'<div id="dtList" style="overflow:auto;padding:4px 15px 10px">'+rows+'</div>'
    +(_dtTab==='okumadi'&&okumadi.length?'<div style="padding:0 15px 15px"><button onclick="duyHatirlat(\''+id+'\',\'*\')" style="width:100%;background:transparent;border:1px solid rgba(255,176,32,.5);color:var(--amber);border-radius:10px;padding:11px;font:800 12px var(--body);cursor:pointer">🔔 Okumayan '+okumadi.length+' kişiye hatırlat</button></div>':'')
    +'</div>';
  document.body.appendChild(ov);
}
function duyHatirlat(id,sicil){
  if(!isSysAdmin()) return;
  var d=_duys().find(function(x){ return x.id===id; }); if(!d) return;
  var ok=d.okuyanlar||{};
  var hedef=sicil==='*'?uniqPersonnel().filter(function(p){ return duyKitlede(d,p)&&!ok[p.sicil]; }).map(function(p){ return String(p.sicil); }):[String(sicil)];
  if(!hedef.length) return;
  pushSend({roles:[], sicils:hedef, title:'📢 Okunmamış duyuru: '+d.baslik, body:d.metin||'Duyuru Panosu’nda sizi bekliyor', url:'/?duyuru=1', tag:'duyh-'+d.id, urgent:d.onem==='acil'});
  notify('Hatırlatma gönderildi', hedef.length+' kişiye bildirim gitti','ok');
}
window.openDuyTakip=openDuyTakip; window.duyHatirlat=duyHatirlat;

/* ═══ YENİ SÜRÜM DUYURUSU — Sistem Yöneticisi onaylarsa herkese gider ═══ */
var _relNote='';
async function checkReleaseAnnounce(){
  try{
    if(!currentUser||!SERVER_MODE||!isSysAdmin()) return;
    if(((store.config&&store.config.relAnnounced)||'')===APP_VERSION) return;
    if(sessionStorage.getItem('relLater')===APP_VERSION) return;
    const r=await fetch('version.json',{cache:'no-store'}); const j=await r.json();
    if(!j||j.version!==APP_VERSION||!j.note) return;
    _relNote=j.note;
    _ov('relOv', _hdr('🆕','Yeni sürüm yüklendi')
      +'<div style="padding:16px 18px;overflow:auto">'
      +'<div style="font:700 10.5px var(--body);letter-spacing:.8px;color:var(--ink-mut);text-transform:uppercase">Sürüm '+esc(APP_VERSION)+'</div>'
      +'<div style="font:400 13.5px/1.6 var(--body);color:var(--ink);margin:8px 0 14px;white-space:pre-wrap">'+esc(_relNote)+'</div>'
      +'<div style="background:rgba(255,176,32,.08);border:1px solid rgba(255,176,32,.3);border-radius:9px;padding:10px 12px;font:400 12px/1.5 var(--body);color:var(--ink-dim)">Onaylarsanız bu yenilikler <b>herkese</b> duyuru olarak yayınlanır ve telefonlarına bildirim gider. Siz onaylamadan kimse görmez.</div></div>'
      +'<div style="display:flex;flex-wrap:wrap;gap:8px;padding:12px 15px;border-top:1px solid var(--line2)">'
      +'<button onclick="relPublish()" class="btn" style="flex:1 1 100%;padding:12px">📢 Herkese duyur</button>'
      +'<button onclick="relEdit()" class="btn ghost" style="flex:1;padding:10px">✎ Düzenleyip duyur</button>'
      +'<button onclick="relLater()" class="btn ghost" style="flex:1;padding:10px">Sonra</button>'
      +'<button onclick="relSkip()" class="btn ghost" style="flex:1 1 100%;padding:9px;color:var(--ink-mut)">Bu sürümü duyurma</button></div>', 70);
  }catch(e){}
}
function _relDf(){ return {onem:'bilgi',kime:{tip:'herkes'},sure:'1h',pin:true,baslik:'🆕 Yenilikler · '+APP_VERSION.split('-').pop(),metin:_relNote,relVer:APP_VERSION}; }
function relPublish(){ var o=document.getElementById('relOv'); if(o) o.remove(); _df=_relDf(); duyYayinla(); }
function relEdit(){ var o=document.getElementById('relOv'); if(o) o.remove(); _df=_relDf(); openDuyForm(); }
function relLater(){ try{ sessionStorage.setItem('relLater',APP_VERSION); }catch(e){} var o=document.getElementById('relOv'); if(o) o.remove(); }
function relSkip(){ store.config.relAnnounced=APP_VERSION; store.cfgUpd=now(); if(typeof forceCfgPush==='function') forceCfgPush(); save(); var o=document.getElementById('relOv'); if(o) o.remove(); notify('Tamam','Bu sürüm duyurulmayacak','ok'); }
window.checkReleaseAnnounce=checkReleaseAnnounce; window.relPublish=relPublish; window.relEdit=relEdit; window.relLater=relLater; window.relSkip=relSkip;
setTimeout(checkReleaseAnnounce, 4000);

/* Bildirimden ?duyuru=1 ile gelinirse panoyu aç */
setTimeout(function(){ try{ if(/[?&]duyuru=1/.test(location.search) && currentUser) openDuyuru('okunmamis'); }catch(e){} }, 1500);


/* ═══════════════ MESAJ MERKEZİ ═══════════════
   💬 Mesajlar  → talep yazışmaları + kişisel yazışmalar (kim yazdı)
   🔔 Bildirim  → yalnız iş olayları (ne oldu)
   Kişisel mesajlar yalnızca iki taraf arasında kalır; sunucu her kullanıcıya
   sadece kendi yazışmalarını gönderir. 90 gün sonra kendiliğinden silinir. */
var DM_KEEP=90*86400000;
function mergeDms(a,b){
  var map={}, lim=now()-DM_KEEP;
  [a||[],b||[]].forEach(function(list){ list.forEach(function(t){
    if(!t||!t.id) return;
    var ex=map[t.id];
    if(!ex){ map[t.id]=JSON.parse(JSON.stringify(t)); return; }
    ex.msgs=_mergeMsgs(ex.msgs, t.msgs);
    var rd=Object.assign({}, ex.read||{});
    Object.keys(t.read||{}).forEach(function(k){ if((t.read[k]||0)>(rd[k]||0)) rd[k]=t.read[k]; });
    ex.read=rd; ex._upd=Math.max(ex._upd||0,t._upd||0);
  }); });
  return Object.keys(map).map(function(k){ var t=map[k];
    t.msgs=(t.msgs||[]).filter(function(m){ return (m.ts||0)>=lim; });
    return t; }).filter(function(t){ return t.msgs.length; });
}
function _dms(){ if(!store.dms) store.dms=[]; return store.dms; }
/* Ortak liste araması: data-q taşıyan satırları süzer */
function filterRows(cid,q){ q=normTr(q||''); var c=document.getElementById(cid); if(!c) return;
  c.querySelectorAll('[data-q]').forEach(function(el){ el.style.display=(!q||el.getAttribute('data-q').indexOf(q)>=0)?'':'none'; }); }
function _sbox(cid,ph,val,pre){ return '<input value="'+esc(val||'')+'" placeholder="🔍 '+ph+'" oninput="'+(pre||'')+'filterRows(\''+cid+'\',this.value)" style="width:100%">'; }
function _dq(s){ return esc(normTr(s||'')); }
window.filterRows=filterRows;
function dmId(a,b){ return 'DM-'+[String(a),String(b)].sort().join('-'); }
function dmOther(t){ var me=String(currentUser.sicil); return String(t.a)===me?String(t.b):String(t.a); }
/* Kişisel mesajlaşma yetkisi: Sistem Yöneticisi + 💬 yetkisi verilenler */
function canMsgP(p){
  if(!p) return false;
  if(String(p.sicil)==='admin') return true;
  var v=permMap()[String(p.sicil)];
  return Array.isArray(v) && (v.indexOf('msg')>=0||v.indexOf('*')>=0);
}
function canMsg(){ return !!currentUser && canMsgP(currentUser); }
function dmUnread(t){
  if(!currentUser) return 0;
  var me=String(currentUser.sicil), seen=(t.read||{})[me]||0;
  return (t.msgs||[]).filter(function(m){ return String(m.sicil)!==me && (m.ts||0)>seen; }).length;
}
function dmUnreadTotal(){ return canMsg()?_dms().reduce(function(s,t){ return s+dmUnread(t); },0):0; }
function reqMsgList(){
  return (store.reqs||[]).filter(function(r){ return r && visMsgs(r).length && (typeof deptVisible!=='function'||deptVisible(r)); })
    .sort(function(a,b){ return _lastTs(visMsgs(b))-_lastTs(visMsgs(a)); });
}
function _lastTs(ms){ var x=0; (ms||[]).forEach(function(m){ if((m.ts||0)>x) x=m.ts; }); return x; }
function reqMsgUnreadTotal(){ return currentUser?reqMsgList().reduce(function(s,r){ return s+unreadCount(r); },0):0; }
function _hhmm(ts){ var d=new Date(ts), n=new Date();
  if(d.toDateString()===n.toDateString()) return String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');
  var y=new Date(n.getTime()-86400000); if(d.toDateString()===y.toDateString()) return 'Dün';
  return String(d.getDate()).padStart(2,'0')+'.'+String(d.getMonth()+1).padStart(2,'0'); }

/* ── Rozetler ── */
function updateMsgBadge(){
  var n=currentUser?(reqMsgUnreadTotal()+dmUnreadTotal()):0;
  [['msgBtn','msgBadge'],['mobMsgBtn','mobMsgBadge']].forEach(function(p){
    var btn=document.getElementById(p[0]), b=document.getElementById(p[1]); if(!btn||!b) return;
    btn.style.display=currentUser?'':'none';
    if(n>0){ b.textContent=n>99?'99+':n; b.style.display='flex'; } else b.style.display='none';
  });
}
window.updateMsgBadge=updateMsgBadge;

/* ── İş olayları (🔔) — talep geçmişinden türetilir ── */
function _bellKey(){ return 'bellSeen_'+(tenantCode||'L')+'_'+((currentUser&&currentUser.sicil)||'x'); }
function bellSeenTs(){ return +(safeStorage.get(_bellKey())||0); }
function bellEvents(){
  if(!currentUser) return [];
  var me=userName(currentUser), tk=canToolroom(), lim=now()-3*86400000, out=[];
  (store.reqs||[]).forEach(function(r){
    if(!r||(typeof deptVisible==='function'&&!deptVisible(r))) return;
    if(!tk && !isMine(r)) return;
    (r.history||[]).forEach(function(h){
      if(!h||(h.ts||0)<lim||h.by===me) return;
      var st=h.stage||0, red=h.note&&/reddedil/i.test(h.note);
      if(tk && st!==0 && !red) return;               // takımhane: yeni talep ve redler
      if(!tk && st===0) return;                       // talep sahibi: aşama ilerlemeleri
      var e={r:r,ts:h.ts,by:h.by};
      if(red){ e.ic='❌'; e.c='#ff6b6b'; e.t='Teslim reddedildi'; }
      else if(st===0){ e.ic='🔔'; e.c='#ffb020'; e.t='Yeni talep'; }
      else if(st===3){ e.ic='✅'; e.c='#22c2a6'; e.t='Boy alma / balans'; }
      else if(st===4){ e.ic='🚚'; e.c='#37d67a'; e.t='Teslim edildi'; }
      else { e.ic='⚙'; e.c='#a78bfa'; e.t=(STAGES[st]&&STAGES[st].label)||'Aşama değişti'; }
      out.push(e);
    });
  });
  // Öncelik yükselmeleri (otomatik eskalasyon) — mesaj yerine burada görünür
  (store.reqs||[]).forEach(function(r){
    if(!r||!r.escLog||r.stage>=4||(typeof deptVisible==='function'&&!deptVisible(r))) return;
    if(!tk && !isMine(r)) return;
    Object.keys(r.escLog).forEach(function(k){ var e=r.escLog[k]; if(!e||(e.ts||0)<lim) return;
      out.push({r:r, ts:e.ts, ic:'⏫', c:'#ff8a4c', t:'Öncelik yükseldi: '+(e.from||'')+' → '+(e.to||''), by:''}); });
  });
  return out.sort(function(a,b){ return b.ts-a.ts; }).slice(0,40);
}
function updateBellBadge(){
  var seen=bellSeenTs(), n=currentUser?bellEvents().filter(function(e){ return e.ts>seen; }).length:0;
  [['bellBtn','bellBadge'],['mobBellBtn','mobBellBadge']].forEach(function(p){
    var btn=document.getElementById(p[0]), b=document.getElementById(p[1]); if(!btn||!b) return;
    btn.style.display=currentUser?'':'none';
    if(n>0){ b.textContent=n>99?'99+':n; b.style.display='flex'; } else b.style.display='none';
  });
  try{ updateMsgBadge(); }catch(e){}
}
window.updateBellBadge=updateBellBadge;

function _ov(id,inner,top){
  var o=document.getElementById(id); if(o) o.remove();
  o=document.createElement('div'); o.id=id;
  o.style.cssText='position:fixed;inset:0;z-index:9000;background:rgba(0,0,0,.5);display:flex;justify-content:center;align-items:flex-start;padding:'+(top||60)+'px 12px 16px';
  o.onclick=function(e){ if(e.target===o) o.remove(); };
  o.innerHTML='<div style="width:100%;max-width:460px;max-height:calc(100vh - '+((top||60)+20)+'px);display:flex;flex-direction:column;background:var(--bg2);border:1px solid var(--line2);border-radius:16px;box-shadow:0 30px 70px rgba(0,0,0,.55);overflow:hidden">'+inner+'</div>';
  document.body.appendChild(o); return o;
}
function _hdr(ic,t,extra,back){ return '<div style="display:flex;align-items:center;gap:9px;padding:13px 15px;border-bottom:1px solid var(--line2);flex-shrink:0">'
  +(back?'<button onclick="'+back+'" style="background:transparent;border:0;color:var(--ink-mut);font-size:22px;cursor:pointer;line-height:1;padding:0 4px 0 0">‹</button>':'')
  +'<span style="font-size:16px">'+ic+'</span><span style="font:800 14.5px var(--body);color:var(--ink);flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+t+'</span>'+(extra||'')
  +'<button onclick="this.closest(\'[id]\').remove()" style="background:transparent;border:0;color:var(--ink-mut);font-size:22px;cursor:pointer;line-height:1">×</button></div>'; }

function toggleBell(){
  var ev=bellEvents(), seen=bellSeenTs();
  var rows=ev.length?ev.map(function(e){ var r=e.r, yeni=e.ts>seen;
    return '<div onclick="document.getElementById(\'bellOv\').remove();openModal(\''+r.id+'\')" style="display:flex;gap:11px;padding:11px 14px;border-bottom:1px solid var(--line);cursor:pointer;'+(yeni?'':'opacity:.55')+'">'
      +'<span style="width:32px;height:32px;border-radius:50%;display:grid;place-items:center;flex-shrink:0;background:'+e.c+'22">'+e.ic+'</span>'
      +'<div style="flex:1;min-width:0"><div style="font:700 12.5px var(--body);color:var(--ink)">'+e.t+' · '+(r.isAparat?'Aparat':'İş '+esc(r.isemri))+'</div>'
      +'<div style="font:500 11px var(--body);color:var(--ink-mut);margin-top:3px">'+esc(r.tezgah||'')+(e.by?' · '+esc(e.by):'')+' · '+_hhmm(e.ts)+'</div></div>'
      +(yeni?'<span style="width:8px;height:8px;border-radius:50%;background:#ffb020;margin-top:6px;flex-shrink:0"></span>':'')+'</div>'; }).join('')
    :'<div style="padding:34px;text-align:center;color:var(--ink-mut)"><div style="font-size:28px;margin-bottom:8px">✓</div><div style="font:600 13px var(--body);color:var(--ink)">Son 3 günde iş olayı yok</div></div>';
  rows+='<div id="pushDiag" style="padding:12px 14px;border-top:1px solid var(--line2);font:500 11.5px/1.5 var(--body);color:var(--ink-mut)">Bildirim durumu kontrol ediliyor…</div>';
  setTimeout(pushDiag,50);
  _ov('bellOv', _hdr('🔔','Bildirimler','<button onclick="bellAllSeen()" style="background:transparent;border:1px solid var(--line);border-radius:7px;color:var(--ink-dim);font:600 10.5px var(--body);padding:5px 9px;cursor:pointer">Tümü okundu</button>')
    +'<div style="overflow:auto">'+rows+'</div>');
  bellAllSeen(true);
}
/* Bu cihazda telefon bildirimi neden gelmiyor — tek bakışta gösterir */
async function pushDiag(){
  var el=document.getElementById('pushDiag'); if(!el) return;
  var ok='<span style="color:var(--green)">✓</span>', no='<span style="color:#ff6b6b">✗</span>';
  var perm=('Notification' in window)?Notification.permission:'yok', sub=null, sw=('serviceWorker' in navigator), pm=('PushManager' in window);
  try{ if(sw){ var reg=await navigator.serviceWorker.ready; sub=await reg.pushManager.getSubscription(); } }catch(e){}
  var hepsi=perm==='granted'&&!!sub;
  el.innerHTML='<div style="font:700 11px var(--body);letter-spacing:.6px;text-transform:uppercase;margin-bottom:6px">Bu cihazda telefon bildirimi</div>'
    +'<div>'+(perm==='granted'?ok:no)+' İzin: '+(perm==='granted'?'verildi':perm==='denied'?'engellendi — telefon ayarlarından açın':'henüz sorulmadı')+'</div>'
    +'<div>'+(pm?ok:no)+' Tarayıcı desteği'+(pm?'':' yok')+'</div>'
    +'<div>'+(sub?ok:no)+' Sunucu kaydı: '+(sub?'aktif':'yok')+'</div>'
    +(hepsi?'<div style="margin-top:6px;color:var(--green)">Bu cihaz bildirim alıyor.</div>'
      :'<button onclick="pushFix()" style="margin-top:9px;width:100%;padding:10px;border-radius:9px;border:0;background:var(--amber);color:#10141b;font:800 12px var(--body);cursor:pointer">🔔 Bildirimleri bu cihazda aç</button>'
       +(perm==='denied'?'<div style="margin-top:7px;font-size:11px">Ayarlar → Uygulamalar → MYD Takımhane → Bildirimler → Açık. Ardından bu butona tekrar basın.</div>':''));
}
async function pushFix(){
  try{
    if('Notification' in window && Notification.permission!=='granted'){ var p=await Notification.requestPermission(); if(p!=='granted'){ notify('İzin verilmedi','Telefon ayarlarından MYD Takımhane bildirimlerini açın','err'); pushDiag(); return; } }
    if(typeof refreshPush==='function') await refreshPush(true); else if(typeof initPush==='function') await initPush();
    notify('Bildirimler açık','Bu cihaz artık bildirim alacak','ok');
  }catch(e){ notify('Hata', e.message||'Bildirim açılamadı','err'); }
  setTimeout(pushDiag,600);
}
window.pushDiag=pushDiag; window.pushFix=pushFix;
function bellAllSeen(quiet){ safeStorage.set(_bellKey(), String(now())); seenPush(); updateBellBadge(); if(!quiet){ var o=document.getElementById('bellOv'); if(o) o.remove(); } }
function closeBell(){ var o=document.getElementById('bellOv'); if(o) o.remove(); }
window.toggleBell=toggleBell; window.bellAllSeen=bellAllSeen; window.closeBell=closeBell;

/* ── 💬 Mesajlar ── */
var _msgTab='talep', _msgQ='';
function openMsgs(tab){
  if(tab&&tab!==_msgTab) _msgQ='';
  if(tab) _msgTab=tab;
  if(_msgTab==='kisi'&&!canMsg()) _msgTab='talep';
  var rn=reqMsgUnreadTotal(), dn=dmUnreadTotal();
  var tb=function(k,l,n){ var on=_msgTab===k; return '<button onclick="openMsgs(\''+k+'\')" style="flex:1;border-radius:9px;padding:9px;font:700 12px var(--body);cursor:pointer;border:1px solid '+(on?'var(--teal)':'var(--line)')+';background:'+(on?'var(--teal)':'transparent')+';color:'+(on?'#06231e':'var(--ink-mut)')+'">'+l+(n?' <span style="background:#ff3b3b;color:#fff;border-radius:8px;padding:1px 6px;font-size:10px;margin-left:3px">'+n+'</span>':'')+'</button>'; };
  var body='';
  if(_msgTab==='talep'){
    var list=reqMsgList();
    body=list.length?list.map(function(r){ var n=unreadCount(r), ms=visMsgs(r), last=ms[ms.length-1]||{}, st=STAGES[Math.min(r.stage||0,4)]||{};
      var me=currentUser&&String(last.sicil)===String(currentUser.sicil);
      return '<div data-q="'+_dq([r.isemri,r.id,r.tezgah,r.op,last.by,last.text].join(' '))+'" onclick="document.getElementById(\'msgOv\').remove();openModal(\''+r.id+'\')" style="display:flex;gap:10px;align-items:center;padding:10px 14px;border-bottom:1px solid var(--line);cursor:pointer">'
        +'<span style="width:36px;height:36px;border-radius:10px;display:grid;place-items:center;flex-shrink:0;background:'+(st.color||'#4ea3ff')+'22">📋</span>'
        +'<div style="flex:1;min-width:0"><div style="font:700 12.5px var(--body);color:var(--ink)">'+(r.isAparat?'Aparat':'İş '+esc(r.isemri))
        +' <span style="font:800 8.5px var(--body);padding:2px 6px;border-radius:4px;background:'+(st.color||'#4ea3ff')+'22;color:'+(st.color||'#4ea3ff')+'">'+esc((st.short||'').toUpperCase())+'</span></div>'
        +'<div style="font:'+(n?'600':'400')+' 11px var(--body);color:'+(n?'var(--ink-dim)':'var(--ink-mut)')+';margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'+(me?'Siz':esc((last.by||'').split(' ')[0]))+': '+esc(last.text||'')+'</div></div>'
        +'<div style="text-align:right;flex-shrink:0"><div style="font:500 10px var(--body);color:var(--ink-mut)">'+_hhmm(last.ts||0)+'</div>'
        +(n?'<span style="display:inline-block;margin-top:4px;min-width:17px;height:17px;border-radius:9px;background:var(--teal);color:#06231e;font:800 9.5px/17px var(--body);text-align:center;padding:0 4px">'+n+'</span>':'')+'</div></div>'; }).join('')
      :'<div style="padding:34px;text-align:center;color:var(--ink-mut);font:500 12.5px var(--body)">Henüz talep yazışması yok.<br>Bir talebin içinden mesaj yazabilirsiniz.</div>';
  } else {
    var th=_dms().slice().sort(function(a,b){ return _lastTs(b.msgs)-_lastTs(a.msgs); });
    body='<div style="padding:10px 14px;border-bottom:1px solid var(--line)"><button onclick="dmPick()" style="width:100%;background:transparent;border:1px dashed rgba(34,194,166,.5);color:var(--teal);border-radius:9px;padding:9px;font:700 12px var(--body);cursor:pointer">＋ Yeni sohbet</button></div>'
      +(th.length?th.map(function(t){ var o=getPerson(dmOther(t)), n=dmUnread(t), last=t.msgs[t.msgs.length-1]||{};
        var me=String(last.sicil)===String(currentUser.sicil), nm=o?userName(o):dmOther(t);
        return '<div data-q="'+_dq(nm+' '+dmOther(t)+' '+(last.text||''))+'" onclick="openDm(\''+esc(dmOther(t))+'\')" style="display:flex;gap:10px;align-items:center;padding:10px 14px;border-bottom:1px solid var(--line);cursor:pointer">'
          +'<span style="width:36px;height:36px;border-radius:50%;display:grid;place-items:center;flex-shrink:0;background:var(--line2);font:800 11px var(--body);color:var(--ink-dim)">'+esc(o?initials(o):'?')+'</span>'
          +'<div style="flex:1;min-width:0"><div style="font:700 12.5px var(--body);color:var(--ink)">'+esc(nm)+'</div>'
          +'<div style="font:'+(n?'600':'400')+' 11px var(--body);color:'+(n?'var(--ink-dim)':'var(--ink-mut)')+';margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'+(me?'Siz: ':'')+(last.ref?'📋 ':'')+esc(last.text||'')+'</div></div>'
          +'<div style="text-align:right;flex-shrink:0"><div style="font:500 10px var(--body);color:var(--ink-mut)">'+_hhmm(last.ts||0)+'</div>'
          +(n?'<span style="display:inline-block;margin-top:4px;min-width:17px;height:17px;border-radius:9px;background:var(--teal);color:#06231e;font:800 9.5px/17px var(--body);text-align:center;padding:0 4px">'+n+'</span>':'')+'</div></div>'; }).join('')
      :'<div style="padding:28px;text-align:center;color:var(--ink-mut);font:500 12.5px var(--body)">Henüz kişisel yazışma yok.</div>');
  }
  _ov('msgOv', _hdr('💬','Mesajlar',(rn||dn)?'<button onclick="msgAllRead()" style="background:transparent;border:1px solid var(--line);border-radius:7px;color:var(--ink-dim);font:600 10.5px var(--body);padding:5px 9px;cursor:pointer;white-space:nowrap">✓ Tümü okundu</button>':'')
    +'<div style="display:flex;gap:6px;padding:10px 14px 6px">'+tb('talep','📋 Talepler',rn)+(canMsg()?tb('kisi','👤 Kişiler',dn):'')+'</div>'
    +'<div style="padding:0 14px 10px;border-bottom:1px solid var(--line2);flex-shrink:0">'+_sbox('msgList',_msgTab==='talep'?'İş emri, talep no, tezgah veya mesaj ara…':'Kişi veya mesaj ara…',_msgQ,'_msgQ=this.value;')+'</div>'
    +'<div id="msgList" style="overflow:auto">'+body+'</div>');
  filterRows('msgList',_msgQ);
}
window.openMsgs=openMsgs;
function msgAllRead(){
  if(!currentUser) return;
  reqMsgList().forEach(function(r){ if(unreadCount(r)) markSeen(r.id); });
  if(canMsg()){ var me=String(currentUser.sicil), ch=false;
    _dms().forEach(function(t){ var lt=_lastTs(t.msgs); t.read=t.read||{}; if((t.read[me]||0)<lt){ t.read[me]=lt; t._upd=now(); ch=true; } });
    if(ch) save(); }
  updateBellBadge(); updateMsgBadge(); renderAll(); openMsgs(_msgTab);
  notify('Tamam','Tüm mesajlar okundu sayıldı','ok');
}
window.msgAllRead=msgAllRead;

function dmPick(){
  var me=String(currentUser.sicil);
  var ppl=uniqPersonnel().filter(function(p){ return String(p.sicil)!==me && canMsgP(p); }).sort(function(a,b){ return userName(a).localeCompare(userName(b),'tr'); });
  var rows=ppl.length?ppl.map(function(p){ return '<div data-q="'+_dq(userName(p)+' '+p.sicil+' '+(ROLE_LABEL[normRole(p.rol)]||p.rol))+'" onclick="openDm(\''+esc(p.sicil)+'\')" style="display:flex;gap:10px;align-items:center;padding:10px 14px;border-bottom:1px solid var(--line);cursor:pointer">'
      +'<span style="width:34px;height:34px;border-radius:50%;display:grid;place-items:center;background:var(--line2);font:800 11px var(--body);color:var(--ink-dim)">'+esc(initials(p))+'</span>'
      +'<div><div style="font:700 12.5px var(--body);color:var(--ink)">'+esc(userName(p))+'</div><div style="font:500 10.5px var(--body);color:var(--ink-mut)">'+esc(ROLE_LABEL[normRole(p.rol)]||p.rol)+'</div></div></div>'; }).join('')
    :'<div style="padding:28px;text-align:center;color:var(--ink-mut);font:500 12.5px/1.6 var(--body)">Mesajlaşma yetkisi olan başka kişi yok.<br>Yetkiler ekranından 💬 Kişisel mesajlaşma açılabilir.</div>';
  _ov('msgOv', _hdr('👤','Kime yazacaksınız?','',"openMsgs('kisi')")+'<div style="padding:10px 14px;border-bottom:1px solid var(--line2);flex-shrink:0">'+_sbox('dmPickList','İsim, sicil veya rol ara…')+'</div><div id="dmPickList" style="overflow:auto">'+rows+'</div>');
  var _pi=document.querySelector('#msgOv input'); if(_pi&&!isMob()) _pi.focus();
}
window.dmPick=dmPick;

var _dmWith='', _dmRef=null;
function openDm(sicil){
  if(!canMsg()){ notify('Yetki yok','Kişisel mesajlaşma yetkiniz yok','err'); return; }
  _dmWith=String(sicil);
  var me=String(currentUser.sicil), id=dmId(me,_dmWith), t=_dms().find(function(x){ return x.id===id; });
  if(t){ t.read=t.read||{}; var lt=_lastTs(t.msgs); if((t.read[me]||0)<lt){ t.read[me]=lt; t._upd=now(); save(); } }
  var o=getPerson(_dmWith), ok=canMsgP(o), oRead=t&&t.read?(t.read[_dmWith]||0):0;
  var msgs=t?t.msgs:[];
  var bub=msgs.map(function(m){ var mine=String(m.sicil)===me, r=m.ref?(store.reqs||[]).find(function(x){ return x.id===m.ref.id; }):null;
    return '<div style="align-self:'+(mine?'flex-end':'flex-start')+';max-width:80%;padding:8px 11px 6px;border-radius:12px;'+(mine?'background:#0f5c50;color:#eafffa;border-bottom-right-radius:4px':'background:var(--panel);border:1px solid var(--line);border-bottom-left-radius:4px')+';font:400 12.5px/1.45 var(--body)">'
      +(m.ref?'<div onclick="document.getElementById(\'msgOv\').remove();openModal(\''+esc(m.ref.id)+'\')" style="display:flex;gap:6px;align-items:center;background:rgba(255,176,32,.12);border:1px solid rgba(255,176,32,.38);border-radius:8px;padding:6px 8px;margin-bottom:5px;font:600 11px var(--body);color:#ffb020;cursor:pointer">📋 '+esc(m.ref.label||m.ref.id)+(r?'':' (arşivde)')+'</div>':'')
      +(m.text?esc(m.text):'')
      +'<div style="text-align:right;font:500 9.5px var(--body);margin-top:3px;opacity:.65">'+_hhmm(m.ts)+(mine?(oRead>=m.ts?' ✓✓':' ✓'):'')+'</div></div>'; }).join('')
    || '<div style="margin:auto;color:var(--ink-mut);font:500 12px var(--body);text-align:center">İlk mesajı yazın.</div>';
  var refBar=_dmRef?'<div style="display:flex;align-items:center;gap:8px;margin:0 12px;padding:7px 10px;background:rgba(255,176,32,.1);border:1px solid rgba(255,176,32,.35);border-radius:9px;font:600 11px var(--body);color:#ffb020">📋 '+esc(_dmRef.label)+'<button onclick="_dmRef=null;openDm(_dmWith)" style="margin-left:auto;background:transparent;border:0;color:#ffb020;font-size:15px;cursor:pointer">×</button></div>':'';
  var comp=ok?refBar+'<div style="display:flex;gap:8px;padding:10px 12px;border-top:1px solid var(--line2);align-items:center">'
      +'<button onclick="dmRefPick()" title="Talep ekle" style="width:38px;height:38px;border-radius:50%;border:1px solid var(--line);background:transparent;color:var(--ink-mut);font-size:15px;cursor:pointer;flex-shrink:0">📎</button>'
      +'<textarea id="dmInp" name="dm-msg" autocomplete="off" autocorrect="on" spellcheck="true" data-lpignore="true" data-form-type="other" rows="1" maxlength="1000" placeholder="Mesaj yaz…" onkeydown="if(event.key===\'Enter\'&&!event.shiftKey){event.preventDefault();dmSend();}" style="flex:1;border-radius:20px;padding:10px 14px;resize:none;min-height:40px;max-height:110px;font:400 13px/1.4 var(--body);background:var(--bg);border:1px solid var(--line2);color:var(--ink)"></textarea>'
      +'<button onclick="dmSend()" style="width:38px;height:38px;border-radius:50%;border:0;background:var(--teal);color:#06231e;font-size:15px;cursor:pointer;flex-shrink:0">➤</button></div>'
    :'<div style="padding:12px;text-align:center;font:500 11.5px var(--body);color:var(--ink-mut);border-top:1px solid var(--line2)">Bu kişinin mesajlaşma yetkisi kapalı.</div>';
  var ov=_ov('msgOv', _hdr('👤', esc(o?userName(o):_dmWith)+'<span style="display:block;font:500 10.5px var(--body);color:var(--ink-mut);margin-top:2px">'+esc(o?(ROLE_LABEL[normRole(o.rol)]||o.rol):'')+'</span>','',"openMsgs('kisi')")
    +'<div id="dmBody" style="flex:1;overflow:auto;padding:14px;display:flex;flex-direction:column;gap:7px;min-height:240px">'+bub+'</div>'+comp, 40);
  var b=document.getElementById('dmBody'); if(b) b.scrollTop=b.scrollHeight;
  var i=document.getElementById('dmInp'); if(i&&!isMob()) i.focus();
  updateMsgBadge();
}
var _dmRefQ='';
function _dmRefRows(q){
  q=normTr(q||'');
  var list=(store.reqs||[]).filter(function(r){ return r&&(typeof deptVisible!=='function'||deptVisible(r)); })
    .filter(function(r){ return !q || [r.isemri,r.id,r.tezgah,r.op].some(function(v){ return normTr(v||'').indexOf(q)>=0; }); })
    .sort(function(a,b){ return (b.createdAt||0)-(a.createdAt||0); }).slice(0,40);
  return list.map(function(r){ var lb=(r.isAparat?'Aparat':'İş '+r.isemri)+' · '+(r.tezgah||'');
    return '<div onclick="_dmRef={id:\''+esc(r.id)+'\',label:\''+esc(lb).replace(/'/g,'')+'\'};_dmRefQ=\'\';openDm(_dmWith)" style="padding:10px 14px;border-bottom:1px solid var(--line);cursor:pointer;font:600 12.5px var(--body);color:var(--ink)">📋 '+esc(lb)
      +'<span style="display:block;font:500 10.5px var(--body);color:var(--ink-mut);margin-top:2px">'+esc(r.id)+' · '+esc((STAGES[Math.min(r.stage||0,4)]||{}).label||'')+'</span></div>'; }).join('')
    || '<div style="padding:24px;text-align:center;color:var(--ink-mut);font:500 12.5px var(--body)">Eşleşen talep yok</div>';
}
function dmRefPick(){
  _ov('msgOv', _hdr('📎','Talep ekle','','openDm(_dmWith)')
    +'<div style="padding:10px 14px;border-bottom:1px solid var(--line2);flex-shrink:0"><input id="dmRefQ" value="'+esc(_dmRefQ)+'" placeholder="🔍 İş emri, talep no veya tezgah ara…" oninput="_dmRefQ=this.value;document.getElementById(\'dmRefList\').innerHTML=_dmRefRows(this.value)" style="width:100%"></div>'
    +'<div id="dmRefList" style="overflow:auto">'+_dmRefRows(_dmRefQ)+'</div>', 40);
  var i=document.getElementById('dmRefQ'); if(i&&!isMob()) i.focus();
}
function dmSend(){
  var i=document.getElementById('dmInp'), txt=(i&&i.value||'').trim();
  if(!txt&&!_dmRef) return;
  if(i) i.value='';
  var me=String(currentUser.sicil), id=dmId(me,_dmWith), t=_dms().find(function(x){ return x.id===id; });
  if(!t){ var ab=[me,_dmWith].sort(); t={id:id,a:ab[0],b:ab[1],msgs:[],read:{}}; _dms().push(t); }
  var m={ts:now(), sicil:me, by:userName(currentUser), text:txt};
  if(_dmRef) m.ref=_dmRef;
  t.msgs.push(m); t.read=t.read||{}; t.read[me]=m.ts; t._upd=m.ts;
  pushSend({roles:[], sicils:[_dmWith], title:'💬 '+userName(currentUser), body:(m.ref?'📋 '+m.ref.label+(txt?' — ':''):'')+txt, url:'/?dm='+me, tag:'dm-'+id});
  _dmRef=null; save();
  openDm(_dmWith);
}
window.openDm=openDm; window.dmRefPick=dmRefPick; window.dmSend=dmSend;

/* Yeniden çizimde yazılan mesaj kaybolmasın */
function _keepMsg(fn){ return function(){
  var ids=['dmInp','msgInput','qrMsgInput'], st={}, act=document.activeElement&&document.activeElement.id;
  ids.forEach(function(k){ var e=document.getElementById(k); if(e&&e.value) st[k]={v:e.value,s:e.selectionStart}; });
  var r=fn.apply(this,arguments);
  ids.forEach(function(k){ var e=document.getElementById(k); if(e&&st[k]&&!e.value){ e.value=st[k].v; if(act===k){ e.focus(); try{ e.setSelectionRange(st[k].s,st[k].s); }catch(x){} } } });
  return r; }; }
openDm=_keepMsg(openDm); window.openDm=openDm;
if(typeof openModal==='function'){ openModal=_keepMsg(openModal); window.openModal=openModal; }
if(typeof openQRTeslim==='function'){ openQRTeslim=_keepMsg(openQRTeslim); window.openQRTeslim=openQRTeslim; }
/* Bildirimden ?dm=SİCİL ile gelinirse sohbeti aç */
setTimeout(function(){ try{ var m=location.search.match(/[?&]dm=([^&]+)/); if(m && currentUser) openDm(decodeURIComponent(m[1])); }catch(e){} }, 1600);

/* ── Zil rozeti (eski) ── */
function _oldUpdateBellBadge(){
  const n=currentUser?unreadTotal():0;
  [['bellBtn','bellBadge'],['mobBellBtn','mobBellBadge']].forEach(function(pair){
    const btn=document.getElementById(pair[0]), b=document.getElementById(pair[1]);
    if(!btn||!b) return;
    if(!currentUser){ btn.style.display='none'; return; }
    btn.style.display='flex';
    if(n>0){ b.textContent=n>99?'99+':n; b.style.display='flex'; btn.style.borderColor='rgba(255,47,47,.45)'; btn.style.color='#ff8080'; }
    else { b.style.display='none'; btn.style.borderColor=''; btn.style.color=''; }
  });
}
window.updateBellBadge=updateBellBadge;

/* ── Bildirim paneli ── */
let _bellOpen=false;
var _bellOpenThread='';   // açık sohbet
/* Kısa saat biçimi — bugünse saat, değilse gün.ay */
function bellTime(ts){
  var d=new Date(ts), n=new Date();
  var p=function(x){ return String(x).padStart(2,'0'); };
  if(d.getFullYear()===n.getFullYear()&&d.getMonth()===n.getMonth()&&d.getDate()===n.getDate())
    return p(d.getHours())+':'+p(d.getMinutes());
  return p(d.getDate())+'.'+p(d.getMonth()+1)+' '+p(d.getHours())+':'+p(d.getMinutes());
}
/* Bir talebin sohbet balonları — son N mesaj */
function bellBubbles(r, limit){
  var me=String(currentUser?currentUser.sicil:'');
  var ms=humanMsgs(r);
  var show=limit?ms.slice(-limit):ms;
  var atlanan=ms.length-show.length;
  var out='';
  if(atlanan>0) out+='<div style="text-align:center;font:600 10px system-ui;color:var(--ink-mut);padding:2px 0 6px">'+atlanan+' önceki mesaj</div>';
  show.forEach(function(m){
    var benim=String(m.sicil||'')===me;
    out+='<div style="display:flex;justify-content:'+(benim?'flex-end':'flex-start')+';margin-bottom:6px">'
      +'<div style="max-width:82%;background:'+(benim?'rgba(255,176,32,.14)':'var(--bg2)')+';border:1px solid '+(benim?'rgba(255,176,32,.26)':'var(--line2)')+';border-radius:'+(benim?'11px 11px 3px 11px':'11px 11px 11px 3px')+';padding:7px 10px">'
      +(benim?'':'<div style="font:700 10px/1 system-ui;color:var(--amber);margin-bottom:4px">'+esc(m.by||'')+'</div>')
      +'<div style="font:500 12px/1.45 system-ui;color:var(--ink);white-space:pre-wrap;word-break:break-word">'+esc(m.text||'')+'</div>'
      +'<div style="font:500 9.5px/1 var(--mono);color:var(--ink-mut);margin-top:5px;text-align:right">'+bellTime(m.ts)+'</div>'
      +'</div></div>';
  });
  return out;
}
/* Zilden doğrudan cevap gönder */
function bellReply(id){
  var inp=document.getElementById('bellReply_'+id); if(!inp) return;
  var text=inp.value.trim(); if(!text) return;
  var r=store.reqs.find(function(x){ return x.id===id; }); if(!r) return;
  if(!currentUser){ notify('Giriş gerekli','','err'); return; }
  if(!r.mesajlar) r.mesajlar=[];
  r.mesajlar.push({by:userName(currentUser), sicil:currentUser.sicil, rol:roleOf(currentUser), ts:now(), text:text});
  r._upd=now(); save();
  try{ notifyMsgTargets(r,text); }catch(e){}
  try{ markSeen(id); }catch(e){}
  inp.value='';
  _bellOpenThread=id;
  closeBell(); toggleBell();          // paneli tazele, sohbet açık kalsın
  updateBellBadge(); renderAll();
}
window.bellReply=bellReply;
function bellToggleThread(id){
  _bellOpenThread=(_bellOpenThread===id?'':id);
  if(_bellOpenThread){ try{ markSeen(id); }catch(e){} }
  closeBell(); toggleBell(); updateBellBadge(); renderAll();
}
window.bellToggleThread=bellToggleThread;

function _oldToggleBell(){
  var ov=document.getElementById('bellOv');
  if(_bellOpen){ if(ov) ov.remove(); _bellOpen=false; return; }
  var list=bellReqs();
  var unreadN=unreadTotal();
  ov=document.createElement('div'); ov.id='bellOv';
  ov.style.cssText='position:fixed;inset:0;z-index:9000;background:rgba(0,0,0,.35)';

  var rows = list.length
    ? list.map(function(r){
        var n=unreadCount(r);
        var ms=humanMsgs(r);
        var last=ms.length?ms[ms.length-1]:null;
        var acik=(_bellOpenThread===r.id);
        var baslik=(r.isAparat?'⬡ Aparat':'İş '+esc(r.isemri));

        // Başlık satırı
        var head='<div onclick="event.stopPropagation();bellToggleThread(\''+r.id+'\')" style="display:flex;gap:9px;padding:10px 12px;cursor:pointer;align-items:center'+(n||acik?'':';opacity:.7')+'">'
          +(n?'<span style="background:#ff2f2f;color:#fff;font:800 9.5px/1 system-ui;min-width:19px;height:19px;border-radius:10px;display:grid;place-items:center;padding:0 5px;flex-shrink:0">'+n+'</span>'
             :'<span style="background:var(--bg2);border:1px solid var(--line2);color:var(--ink-mut);font:700 9px/1 system-ui;min-width:19px;height:19px;border-radius:10px;display:grid;place-items:center;flex-shrink:0">✓</span>')
          +'<div style="flex:1;min-width:0">'
          +'<div style="font:'+(n?'700':'600')+' 12.5px/1.2 system-ui;color:var(--ink)">'+baslik+' <span style="color:var(--ink-mut);font-weight:500">· '+esc(r.tezgah)+'</span></div>'
          +(!acik&&last?'<div style="font:500 11.5px/1.35 system-ui;color:var(--ink-dim);margin-top:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+esc(last.by||'')+': '+esc(last.text||'')+'</div>':'')
          +(!acik&&last?'<div style="font:500 10px/1 var(--mono);color:var(--ink-mut);margin-top:4px">'+bellTime(last.ts)+(n?'':' · okundu')+'</div>':'')
          +'</div>'
          +'<span style="color:var(--ink-mut);font-size:13px;flex-shrink:0;transform:rotate('+(acik?'90deg':'0')+');transition:transform .15s">›</span></div>';

        // Açık sohbet
        var body = acik
          ? '<div style="padding:4px 12px 10px;background:var(--bg);border-top:1px solid var(--line)">'
            + '<div style="max-height:220px;overflow:auto;padding:8px 0 4px">'+bellBubbles(r,8)+'</div>'
            + '<div style="display:flex;gap:6px;margin-top:6px">'
            + '<input id="bellReply_'+r.id+'" placeholder="Cevap yaz…" onclick="event.stopPropagation()" onkeydown="if(event.key===\'Enter\'){event.preventDefault();bellReply(\''+r.id+'\')}" style="flex:1;min-width:0;background:var(--panel);border:1px solid var(--line2);border-radius:9px;padding:9px 11px;color:var(--ink);font:500 12.5px system-ui;outline:none">'
            + '<button onclick="event.stopPropagation();bellReply(\''+r.id+'\')" style="background:var(--amber);border:0;border-radius:9px;color:#10141b;font:800 12px system-ui;padding:9px 13px;cursor:pointer;flex-shrink:0">Gönder</button>'
            + '</div>'
            + '<div onclick="event.stopPropagation();closeBell();openModal(\''+r.id+'\')" style="text-align:center;font:600 11px system-ui;color:var(--teal);cursor:pointer;padding:8px 0 2px">Talebi aç →</div>'
            + '</div>'
          : '';

        return '<div style="border-bottom:1px solid var(--line)'+(acik?';background:var(--panel2)':'')+'">'+head+body+'</div>';
      }).join('')
    : '<div style="padding:34px 20px;text-align:center;color:var(--ink-mut)"><div style="font-size:30px;margin-bottom:9px">💬</div><div style="font:600 13px system-ui;color:var(--ink)">Henüz mesaj yok</div><div style="font-size:11.5px;margin-top:5px">Talep kartlarından mesaj yazabilirsiniz.</div></div>';

  ov.innerHTML='<div onclick="event.stopPropagation()" style="position:absolute;top:64px;right:14px;left:14px;max-width:420px;margin-left:auto;background:var(--panel);border:1px solid var(--line2);border-radius:14px;box-shadow:0 24px 60px rgba(0,0,0,.5);overflow:hidden;max-height:76vh;display:flex;flex-direction:column">'
    +'<div style="display:flex;align-items:center;gap:9px;padding:13px 14px;border-bottom:1px solid var(--line2);flex-shrink:0">'
    +'<span style="font-size:15px">💬</span>'
    +'<span style="font:700 13px system-ui;color:var(--ink);flex:1">Mesajlar'+(unreadN?' <span style="color:#ff5a5a;font-weight:800">· '+unreadN+' yeni</span>':'')+'</span>'
    +(unreadN?'<button onclick="markAllSeen()" style="background:transparent;border:1px solid var(--line);border-radius:7px;color:var(--ink-dim);font:600 10.5px system-ui;padding:5px 9px;cursor:pointer">Tümünü okundu say</button>':'')
    +'<button onclick="closeBell()" style="background:transparent;border:0;color:var(--ink-mut);font-size:20px;cursor:pointer;padding:0 3px;line-height:1">×</button></div>'
    +'<div style="overflow:auto;flex:1">'+rows+'</div></div>';
  ov.onclick=function(){ closeBell(); };
  document.body.appendChild(ov);
  _bellOpen=true;
  // Açık sohbet varsa yazı kutusuna odaklan
  if(_bellOpenThread){
    var el=document.getElementById('bellReply_'+_bellOpenThread);
    if(el) setTimeout(function(){ try{ el.focus(); }catch(e){} },60);
  }
}
function _oldCloseBell(){ const o=document.getElementById('bellOv'); if(o) o.remove(); _bellOpen=false; }
function closeBellFull(){ _bellOpenThread=''; closeBell(); }
window.closeBellFull=closeBellFull;
function markAllSeen(){
  const mm=seenMap();
  unreadReqs().forEach(r=>{
    const lastTs=(r.mesajlar&&r.mesajlar.length)?Math.max.apply(null,r.mesajlar.map(m=>m.ts||0)):now();
    mm[r.id]=lastTs;
  });
  saveSeen(mm); closeBell(); updateBellBadge(); renderAll();
}
window.toggleBell=toggleBell; window.closeBell=closeBell; window.markAllSeen=markAllSeen;
function addMessage(id){ const inp=document.getElementById('msgInput'); if(!inp) return; const text=inp.value.trim(); if(!text) return; inp.value='';
  const r=store.reqs.find(x=>x.id===id); if(!r) return; if(!currentUser){ notify('Giriş gerekli','',('err')); return; }
  if(!r.mesajlar) r.mesajlar=[]; r.mesajlar.push({by:userName(currentUser), sicil:currentUser.sicil, rol:roleOf(currentUser), ts:now(), text});
  r._upd=now(); notifyMsgTargets(r,text); save(); openModal(id); }
/* Mesajı kimlerin görmesi gerektiğini belirle ve bildirim gönder */
function notifyMsgTargets(r,text){
  try{
    const me=roleOf(currentUser);
    // Takımhane yazdıysa yalnızca talebi açan kişiye; üretim/NC yazdıysa takımhaneye
    const own=ownerSicils(r).filter(s=>s!==String(currentUser.sicil));
    const roles = (me==='takimhane') ? ['yonetici'] : ['takimhane','yonetici'];
    const sicils = own;
    pushSend({roles, sicils,
      title:'💬 '+userName(currentUser)+' — '+r.id,
      body:(text.length>110?text.slice(0,110)+'…':text)+'\n'+reqLine(r),
      url:'/?req='+r.id, tag:'msg-'+r.id});
  }catch(e){}
}
function msgSectionHTML(r){
  const items=visMsgs(r).map(mm=>`<div style="display:flex;gap:9px;margin-bottom:9px">
    <div class="lava av-${mm.rol||'uretim'}" style="width:28px;height:28px;border-radius:50%;display:grid;place-items:center;font-weight:700;font-size:11px;font-family:var(--display);flex:none">${esc((mm.by||'?').split(' ').map(x=>x[0]).slice(0,2).join('')).toUpperCase()}</div>
    <div style="flex:1"><div style="font-size:12px"><b>${esc(mm.by)}</b> <span style="color:var(--ink-mut);font-family:var(--mono);font-size:10.5px">· ${fmtFull(mm.ts)}</span></div>
    <div style="font-size:13px;color:var(--ink-dim);margin-top:2px;white-space:pre-wrap">${esc(mm.text)}</div></div></div>`).join('') || '<div style="color:var(--ink-mut);font-size:13px;margin-bottom:8px">Henüz mesaj yok.</div>';
  return `<div class="msec"><h4>Notlar / Mesajlaşma ${msgCount(r)?`(${msgCount(r)})`:''}</h4>
    <div style="max-height:230px;overflow:auto;margin-bottom:10px">${items}</div>
    ${currentUser?`<div style="display:flex;gap:8px"><textarea id="msgInput" name="req-msg" autocomplete="off" autocorrect="on" spellcheck="true" data-lpignore="true" data-form-type="other" rows="1" placeholder="Mesaj/not yaz..." onkeydown="if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();addMessage('${r.id}');}" style="flex:1;resize:none;min-height:40px;max-height:110px;padding:10px 12px;border-radius:9px;font:400 13px/1.4 var(--body);background:var(--bg);border:1px solid var(--line2);color:var(--ink)"></textarea><button class="btn" style="width:auto;padding:11px 16px" onclick="addMessage('${r.id}')">Gönder</button></div>`:''}
  </div>`;
}

/* ============ QR KOD ============ */
function qrPayload(r){ const base=(location.protocol.indexOf('http')===0)?(location.origin+location.pathname):''; return base?(base+'?req='+encodeURIComponent(r.id)):r.id; }
function qrSvg(text, cell){ try{ const qr=(window.qrcode||qrcode)(0,'M'); qr.addData(text); qr.make(); return qr.createSvgTag({cellSize:cell||4,margin:1,scalable:true}); }catch(e){ return '<div style="color:var(--ink-mut);font-size:12px">QR oluşturulamadı</div>'; } }
function showQR(id){ const r=store.reqs.find(x=>x.id===id); if(!r) return; const svg=qrSvg(qrPayload(r),5);
  const m=document.getElementById('modal');
  const O={Kritik:'#ef4444',Acil:'#f59e0b',Normal:'#6b7280'};
  const priColor=O[r.oncelik]||'#6b7280';
  // Takım listesi önizleme
  const toolPrev=r.tools.slice(0,4).map(t=>`
    <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 10px;background:var(--bg);border-radius:7px">
      <div>
        <div style="font-size:12px;font-weight:600;color:var(--ink)">${esc(t.ad)}</div>
        ${t.tutucu?`<div style="font-size:11px;color:var(--ink-dim)">HMS: ${esc(t.tutucu)}</div>`:''}
      </div>
      <div style="display:flex;gap:5px">
        <span style="padding:3px 8px;border-radius:5px;font-size:11px;border:1px solid rgba(29,158,117,.4);color:var(--teal)">✓ Doğru</span>
        <span style="padding:3px 8px;border-radius:5px;font-size:11px;border:1px solid var(--line2);color:var(--ink-dim)">✗ Hatalı</span>
      </div>
    </div>`).join('');
  const moreTools=r.tools.length>4?`<div style="font-size:11px;color:var(--ink-dim);text-align:center;padding:4px 0">+ ${r.tools.length-4} takım daha...</div>`:'';

  m.innerHTML=`<div class="modal-h"><div><div class="mid">${r.id}</div><div class="mt">QR Kod</div></div><button class="modal-x" onclick="openModal('${r.id}')">×</button></div>
  <div class="modal-body" style="padding:16px">
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;align-items:start">

      <div style="text-align:center">
        <div style="background:#fff;display:inline-block;padding:12px;border-radius:10px;box-shadow:0 2px 12px rgba(0,0,0,.12)">${svg}</div>
        <div style="margin-top:10px;font-size:13px;font-weight:600;color:var(--ink)">İş Emri ${esc(r.isemri)}</div>
        <div style="color:var(--ink-dim);font-size:12px;margin-top:2px">${esc(r.op||'')} · ${esc(r.tezgah)}</div>
        <div class="xls-note" style="margin-top:10px;font-size:11px;text-align:left;line-height:1.5">${location.protocol.indexOf('http')===0
          ? '📱 Telefon kamerasıyla okutun → giriş yap → teslim alma ekranı açılır.'
          : '⚠ <b>Dosya modu</b> — telefon açamaz. <code>node server.js</code> gerekli.'}</div>
      </div>

      <div>
        <div style="font-size:10px;font-weight:600;letter-spacing:.5px;text-transform:uppercase;color:var(--ink-dim);margin-bottom:8px">Telefonda görünecek ekran</div>
        <div style="border:1px solid var(--line2);border-radius:10px;overflow:hidden">
          <div style="background:#1a2538;padding:10px 12px">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
              <span style="font-size:12px;font-weight:600;color:#f59e0b">${r.id}</span>
              <span style="background:${priColor};color:#fff;font-size:10px;padding:2px 8px;border-radius:20px">${r.oncelik}</span>
            </div>
            <div style="font-size:11px;color:rgba(255,255,255,.5);display:flex;gap:10px">
              <span>İş Emri: <b style="color:rgba(255,255,255,.85)">${esc(r.isemri)}</b></span>
              <span>Tezgah: <b style="color:rgba(255,255,255,.85)">${esc(r.tezgah)}</b></span>
            </div>
          </div>
          <div style="padding:8px 10px;background:var(--panel)">
            <div style="font-size:10px;font-weight:600;color:var(--ink-dim);text-transform:uppercase;letter-spacing:.4px;margin-bottom:6px">Takım listesi — ${r.tools.length} kalem</div>
            <div style="display:flex;flex-direction:column;gap:4px">
              ${toolPrev}
              ${moreTools}
            </div>
            <div style="display:flex;flex-direction:column;gap:5px;margin-top:8px">
              <div style="background:var(--teal);color:#fff;padding:7px;border-radius:7px;font-size:11px;font-weight:600;text-align:center">✓ Teslim Aldım · Onayla</div>
              <div style="border:1px solid var(--red);color:var(--red);padding:6px;border-radius:7px;font-size:11px;font-weight:500;text-align:center">❌ Hatalı / Eksik — Geri Gönder</div>
            </div>
          </div>
        </div>
      </div>

    </div>
  </div>
  <div class="modal-foot"><button class="btn ghost" onclick="openModal('${r.id}')">← Geri</button><button class="btn" onclick="printQR('${r.id}')">🖨 Yazdır</button></div>`;
  document.getElementById('overlay').classList.add('open');
}
function printQR(id){ const r=store.reqs.find(x=>x.id===id); if(!r) return; const svg=qrSvg(qrPayload(r),7);
  const w=window.open('','_blank','width=380,height=500'); if(!w){ notify('Engellendi','Açılır pencere izni verin','err'); return; }
  w.document.write(`<html><head><title>${r.id}</title><style>
    *{margin:0;padding:0;box-sizing:border-box}
    body{font-family:'Segoe UI',Arial,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#fff}
    .card{text-align:center;padding:28px 32px;border:2px solid #e5e7eb;border-radius:14px;max-width:300px}
    svg{width:200px;height:200px;display:block;margin:0 auto 16px}
    .isemri{font-size:18px;font-weight:700;color:#1a1f2b;margin-bottom:4px}
    .meta{font-size:13px;color:#6b7280;margin-bottom:3px}
    .tlpno{font-size:12px;color:#9ca3af;margin-top:10px;letter-spacing:.3px}
    @media print{body{min-height:auto}.card{border:none}}
  </style></head>
  <body onload="window.print()">
    <div class="card">
      ${svg}
      <div class="isemri">İş Emri ${esc(r.isemri)}</div>
      <div class="meta">${esc(r.op||'')} ${r.op&&r.tezgah?'·':''} ${esc(r.tezgah)}</div>
      <div class="meta">${esc(machineDept(r.tezgah))}</div>
      <div class="tlpno">${r.id}</div>
    </div>
  </body></html>`);
  w.document.close();
}
let _deepLinkTries=0;
function pendingReq(){ try{ return new URLSearchParams(location.search).get('req') || sessionStorage.getItem('pendingReq') || null; }catch(e){ return null; } }
function setPendingReq(id){ try{ if(id) sessionStorage.setItem('pendingReq', id); else sessionStorage.removeItem('pendingReq'); }catch(e){} }
function maybeDeepLink(){
  try{
    const id=pendingReq();
    if(!id) return;
    setPendingReq(id); // giriş/yeniden yükleme boyunca koru
    try{ history.replaceState(null,'',location.pathname); }catch(e){}
    if(!currentUser){ return; } // giriş sonrası tekrar denenecek
    const r=store.reqs.find(x=>x.id===id);
    if(r){
      _deepLinkTries=0; setPendingReq(null);
      if(r.stage>=3){ if(canReceive()||canToolroom()||isMaster()) openQRTeslim(id); else openModal(id); }
      else openModal(id);
      return;
    }
    // Henüz eşitlenmemiş olabilir — sunucudan tazele ve tekrar dene (yaklaşık 18 sn)
    if(SERVER_MODE && authToken && _deepLinkTries<8){ _deepLinkTries++; serverLoad().then(()=>setTimeout(maybeDeepLink,400)); return; }
    if(_deepLinkTries>=8){ _deepLinkTries=0; setPendingReq(null); notify('Talep bulunamadı', id+' — silinmiş olabilir. Listeden açıp kontrol edin.','err'); }
  }catch(e){}
}

/* ── QR TESLİM ALMA EKRANI ── */
function openQRTeslim(id){
  const r=normalizeReq(store.reqs.find(x=>x.id===id)); if(!r) return;
  const tt=r.teslimTeyit||{tools:{}};
  const alreadyOk=tt.onay;
  let dlg=document.getElementById('qrTeslimDlg');
  if(!dlg){ dlg=document.createElement('div'); dlg.id='qrTeslimDlg';
    dlg.style.cssText='display:none;position:fixed;inset:0;background:var(--bg);z-index:9999;overflow-y:auto';
    document.body.appendChild(dlg); }
  const toolRows=r.tools.map(t=>{
    const v=tt.tools&&tt.tools[t.id];
    return `<div style="display:flex;align-items:center;justify-content:space-between;padding:14px 16px;border-bottom:1px solid var(--line);gap:10px">
      <div style="flex:1">
        <div style="font-size:14px;font-weight:600;color:var(--ink)">${esc(t.ad)}</div>
        ${t.tutucu?`<div style="font-size:12px;color:var(--ink-dim);margin-top:2px">HMS: ${esc(t.tutucu)}${t.tutucuBoy?' · tutucu boyu '+esc(t.tutucuBoy)+' mm':''}</div>`:''}
        ${t.boy?`<div style="font-size:12px;color:var(--ink-dim)">Boy: ${esc(t.boy)} mm</div>`:''}
      </div>
      ${alreadyOk?`<span style="font-size:18px">${v==='dogru'?'✅':v==='hatali'?'❌':'⬜'}</span>`:`
      <div style="display:flex;gap:6px;flex-shrink:0">
        <button onclick="setAcceptBtn('${r.id}','${t.id}','dogru',this)" style="padding:8px 14px;border-radius:8px;border:1px solid ${v==='dogru'?'var(--teal)':'var(--line2)'};background:${v==='dogru'?'rgba(34,194,166,.15)':'var(--bg)'};color:${v==='dogru'?'var(--teal)':'var(--ink-dim)'};cursor:pointer;font-size:14px;font-weight:${v==='dogru'?700:400}">✅ Doğru</button>
        <button onclick="setAcceptBtn('${r.id}','${t.id}','hatali',this)" style="padding:8px 14px;border-radius:8px;border:1px solid ${v==='hatali'?'var(--red)':'var(--line2)'};background:${v==='hatali'?'rgba(239,68,68,.1)':'var(--bg)'};color:${v==='hatali'?'var(--red)':'var(--ink-dim)'};cursor:pointer;font-size:14px;font-weight:${v==='hatali'?700:400}">❌ Hatalı</button>
      </div>`}
    </div>`;
  }).join('');
  const qrMsgs=visMsgs(r).map(mm=>`<div style="display:flex;gap:9px;margin-bottom:9px">
    <div style="width:26px;height:26px;border-radius:50%;background:var(--line2);display:grid;place-items:center;font-weight:700;font-size:10.5px;color:var(--ink);flex:none">${esc((mm.by||'?').split(' ').map(x=>x[0]).slice(0,2).join('')).toUpperCase()}</div>
    <div style="flex:1"><div style="font-size:12px;color:var(--ink)"><b>${esc(mm.by)}</b> <span style="color:var(--ink-mut);font-family:var(--mono);font-size:10px">· ${fmtFull(mm.ts)}</span></div>
    <div style="font-size:13px;color:var(--ink-dim);margin-top:2px;white-space:pre-wrap">${esc(mm.text)}</div></div></div>`).join('');
  dlg.innerHTML=`
    <div style="max-width:520px;margin:0 auto;padding:20px 16px 40px">
      <div style="display:flex;align-items:center;gap:12px;margin-bottom:20px">
        <button onclick="document.getElementById('qrTeslimDlg').style.display='none'" style="background:none;border:1px solid var(--line2);border-radius:8px;padding:8px 14px;color:var(--ink);cursor:pointer;font-size:13px">← Geri</button>
        <div style="font-size:13px;color:var(--ink-dim)">QR ile Teslim Alma</div>
      </div>
      <div style="background:var(--panel);border:1px solid var(--line2);border-radius:12px;padding:16px 18px;margin-bottom:16px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <span style="font-family:var(--display);font-size:16px;color:var(--teal);font-weight:700">${r.id}</span>
          <span class="chip pri-${r.oncelik}">${r.oncelik}</span>
        </div>
        <div style="font-size:15px;font-weight:600;color:var(--ink);margin-bottom:6px">${r.isAparat?'🔧 Aparat':'İş Emri '+esc(r.isemri)}${r.op?` · <span style="font-weight:400;font-size:13px">${esc(r.op)}</span>`:''}</div>
        <div style="font-size:13px;color:var(--ink-dim)">Tezgah: <b>${esc(r.tezgah)}</b></div>
        ${r.gerekliZaman?`<div style="font-size:13px;color:var(--ink-dim)">Gerekli: <b>${new Date(r.gerekliZaman).toLocaleString('tr-TR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})}</b></div>`:''}
      </div>
      ${alreadyOk?`<div style="background:rgba(55,214,122,.1);border:1px solid rgba(55,214,122,.3);border-radius:10px;padding:14px 16px;margin-bottom:16px;font-size:14px;color:var(--green);font-weight:600">✅ Teslim daha önce onaylandı — ${esc(tt.alan)}</div>`:''}
      <div style="background:var(--panel);border:1px solid var(--line2);border-radius:12px;overflow:hidden;margin-bottom:20px">
        <div style="padding:12px 16px;border-bottom:1px solid var(--line);font-size:12px;font-weight:700;color:var(--ink-dim);text-transform:uppercase;letter-spacing:.5px">
          Takım Listesi — ${r.tools.length} kalem ${alreadyOk?'':'(her takımı kontrol edin)'}
        </div>
        ${(!alreadyOk&&r.tools.length)?`<div style="display:flex;gap:8px;padding:11px 16px;border-bottom:1px solid var(--line);background:var(--bg)">
          <button onclick="qrBulkAccept('${r.id}','dogru')" style="flex:1;padding:11px;border-radius:9px;border:1px solid var(--teal);background:rgba(34,194,166,.12);color:var(--teal);font-weight:700;font-size:13.5px;cursor:pointer">✅ Hepsini Doğru İşaretle</button>
          <button onclick="qrBulkAccept('${r.id}','')" style="padding:11px 14px;border-radius:9px;border:1px solid var(--line2);background:var(--bg);color:var(--ink-dim);font-weight:600;font-size:13px;cursor:pointer">Temizle</button>
        </div>`:''}
        ${toolRows||'<div style="padding:16px;font-size:13px;color:var(--ink-dim)">Bu talepte takım listesi yok.</div>'}
      </div>
      ${reqPhotos(r).length?`<div style="background:var(--panel);border:1px solid var(--line2);border-radius:12px;padding:14px 16px;margin-bottom:16px">
        <div style="font-size:12px;font-weight:700;color:var(--ink-dim);text-transform:uppercase;letter-spacing:.5px;margin-bottom:10px">📷 Fotoğraflar (${reqPhotos(r).length})</div>
        <div style="display:flex;gap:8px;overflow-x:auto;-webkit-overflow-scrolling:touch">${reqPhotos(r).map(p=>{
          const src=p.local||photoUrl(p.name);
          return `<img src="${src}" loading="lazy" onclick="openPhotoFull('${src}')" style="width:88px;height:88px;object-fit:cover;border-radius:9px;border:1px solid var(--line2);flex-shrink:0;cursor:pointer">`;
        }).join('')}</div>
      </div>`:''}
      <div style="background:var(--panel);border:1px solid var(--line2);border-radius:12px;padding:14px 16px;margin-bottom:20px">
        <div style="font-size:12px;font-weight:700;color:var(--ink-dim);text-transform:uppercase;letter-spacing:.5px;margin-bottom:10px">💬 Mesaj / Not ${msgCount(r)?`(${msgCount(r)})`:''}</div>
        <div style="max-height:170px;overflow:auto;margin-bottom:10px">${qrMsgs||'<div style="color:var(--ink-mut);font-size:13px">Henüz mesaj yok. Takımhaneye not iletebilirsiniz.</div>'}</div>
        <div style="display:flex;gap:8px">
          <textarea id="qrMsgInput" name="qr-msg" autocomplete="off" autocorrect="on" spellcheck="true" data-lpignore="true" data-form-type="other" rows="1" placeholder="Takımhaneye mesaj/not yaz..." onkeydown="if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();addMessageQR('${r.id}');}" style="flex:1;background:var(--bg);border:1px solid var(--line2);border-radius:9px;padding:11px 13px;color:var(--ink);font-size:14px;outline:none;resize:none;min-height:40px;max-height:110px;font:400 13px/1.4 var(--body)"></textarea>
          <button onclick="addMessageQR('${r.id}')" style="background:var(--blue);color:#fff;border:0;border-radius:9px;padding:0 18px;font-weight:700;font-size:14px;cursor:pointer">Gönder</button>
        </div>
      </div>
      ${!alreadyOk?`
      <button onclick="qrTeslimOnayla('${r.id}')" style="width:100%;padding:16px;background:var(--teal);border:none;border-radius:12px;color:#fff;font-size:16px;font-weight:700;cursor:pointer;letter-spacing:.3px">
        ✓ Teslim Aldım — Onayla
      </button>
      <button onclick="rejectDelivery('${r.id}');document.getElementById('qrTeslimDlg').style.display='none'" style="width:100%;padding:14px;background:none;border:1px solid var(--red);border-radius:12px;color:var(--red);font-size:14px;font-weight:600;cursor:pointer;margin-top:10px">
        ❌ Hatalı / Eksik — Geri Gönder
      </button>`:''}
    </div>`;
  dlg.style.display='block';
  // Checkbox değişince ikonu güncelle
  dlg.querySelectorAll('input[type=checkbox]').forEach(cb=>{
    cb.onchange=function(){ const ik=document.getElementById('qrtck_'+this.id.replace('qrt_','')); if(ik) ik.textContent=this.checked?'✅':'⬜'; setAccept(id, this.id.replace('qrt_',''), this.checked); };
  });
}
function qrBulkAccept(id,val){ if(!canReceive()){ notify('Yetki yok','Teslim teyidini talebi açan personel yapar','err'); return; } const r=store.reqs.find(x=>x.id===id); if(!r) return; (r.tools||[]).forEach(t=>setAccept(id,t.id,val)); openQRTeslim(id); }
function addMessageQR(id){ const inp=document.getElementById('qrMsgInput'); if(!inp) return; const text=inp.value.trim(); if(!text) return; inp.value=''; const r=store.reqs.find(x=>x.id===id); if(!r||!currentUser) return; if(!r.mesajlar) r.mesajlar=[]; r.mesajlar.push({by:userName(currentUser),sicil:currentUser.sicil,rol:roleOf(currentUser),ts:now(),text}); r._upd=now(); notifyMsgTargets(r,text); save(); openQRTeslim(id); }
function qrTeslimOnayla(id){
  confirmAccept(id);
  const dlg=document.getElementById('qrTeslimDlg');
  if(dlg){ dlg.style.display='none'; }
  // Başarı göster
  notify('Teslim Onaylandı','Takımlar teslim alındı olarak kaydedildi','ok');
}

/* ============ ESKALASYON ============ */
const ESCALATE_HOURS={Normal:8, Acil:4, Kritik:2}; // bulunduğu adımda bu süreyi aşarsa
function nextPri(p){ return p==='Normal'?'Acil':(p==='Acil'?'Kritik':'Kritik'); }
/* ── Eskalasyon defteri ──
   Kural: bir talep bulunduğu ADIMDA yalnızca BİR KEZ yükseltilir.
   Yükseltme talebin içindeki deftere yazılır ve eşitlemeyle tüm cihazlara
   taşınır. Süreye dayalı cooldown yeterli değildi: birden çok takımhane
   kullanıcısı aynı anda tarama yaptığında ya da eş zamanlı düzenlemede
   öncelik eski değerine dönüp yeniden yükseltildiğinde aynı mesaj
   tekrarlanıyordu. Talep bir sonraki adıma geçince yeniden yükseltilebilir. */
function escStageKey(stage){ return 'st'+String(stage); }
function alreadyEscalated(r, stage){
  return !!(r && r.escLog && r.escLog[escStageKey(stage)]);
}
function markEscalated(r, stage, from, to){
  if(!r.escLog) r.escLog={};
  r.escLog[escStageKey(stage)]={ts:now(), from:from, to:to};
}
/* Defteri olmayan eski kayıtlar için: bu adımda zaten eskalasyon mesajı var mı */
function escMsgCount(r){
  if(!r || !Array.isArray(r.mesajlar)) return 0;
  return r.mesajlar.filter(m=>m && typeof m.text==='string' && m.text.indexOf('Otomatik eskalasyon')>=0).length;
}
function escalateScan(){ if(!(canToolroom()||isMaster())) return; let changed=false;
  store.reqs.forEach(r=>{ if(r.stage>=4||isHeld(r)) return;
    const st=r.stage||0;
    // Bu adımda zaten yükseltildi mi
    if(alreadyEscalated(r, st)) return;
    const overLate=isLate(r); const th=(ESCALATE_HOURS[r.oncelik]||8)*3600000; const over=waitMs(r)>=th;
    if(!(over||overLate) || r.oncelik==='Kritik') return;
    const from=r.oncelik, to=nextPri(from);
    // Geriye dönük koruma: defteri hiç olmayan eski kayıtta mesaj varsa yalnızca deftere işle
    if(!r.escLog && escMsgCount(r)>0){ markEscalated(r, st, from, to); return; }
    r.oncelik=to;
    markEscalated(r, st, from, to);
    r.escalated={ts:now(), from, to};
    // Mesaj yazılmaz — olay 🔔 Bildirimler'de ve öncelik çipinde görünür
    r._upd=now(); changed=true;
  });
  if(changed){ save(); renderAll(); notify('Eskalasyon','Uzun bekleyen iş(ler) önceliklendirildi','ok'); }
}

/* ============ YEDEK (manuel) ============ */
function downloadBackup(){ try{ const blob=new Blob([JSON.stringify(store)],{type:'application/json'}); const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download='takimhane_yedek_'+new Date().toISOString().slice(0,19).replace(/[:T]/g,'-')+'.json'; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),2000); notify('Yedek indirildi','JSON dosyası','ok'); }catch(e){ notify('Hata','Yedek alınamadı','err'); } }
function restoreBackupFile(file){ const rd=new FileReader(); rd.onload=(e)=>{ try{ const data=JSON.parse(e.target.result); if(!data||!('reqs' in data)) throw new Error('Geçersiz dosya');
  if(!confirm('Yedekten geri yükleme: mevcut veriyle BİRLEŞTİRİLECEK (en güncel kayıt korunur). Devam edilsin mi?')) return;
  // Geri yüklenen kayıtların eski silme kayıtlarını (tombstone) temizle ki senkron tekrar silmesin
  const t=now(); store.deleted=store.deleted||{};
  (data.reqs||[]).forEach(r=>{ if(r&&r.id){ if(store.deleted[r.id]) delete store.deleted[r.id]; if(!r._upd||r._upd<t) r._upd=t; } });
  if(data.deleted){ for(const id in data.deleted){ (data.reqs||[]).some(r=>r.id===id) || (store.deleted[id]=Math.max(store.deleted[id]||0,data.deleted[id])); } }
  mergeStore(data); store.cfgUpd=Math.max(store.cfgUpd||0,data.cfgUpd||0); ensureAdmin(); forceCfgPush(); save(); refreshConfigUI(); renderAll(); renderSettings(); notify('Geri yüklendi','Yedek birleştirildi','ok');
  }catch(err){ notify('Hata','Yedek okunamadı: '+err.message,'err'); } }; rd.readAsText(file); }

/* ============ NC MÜHENDİSLİK · OPERASYON KARTI ============ */
/* ============ NC MÜHENDİSLİK ============ */
function catalog(){ return (store.config&&store.config.catalog)||[]; }

function ncAddToolRow(t){ t=t||{}; const row=document.createElement('div'); row.className='tool-row nc-tool-row';
  row.innerHTML=`<input placeholder="Takım / Bileşen adı" value="${esc(t.ad||'')}">
    <input placeholder="HMS Kod / Tutucu" value="${esc(t.tutucu||'')}">
    <input placeholder="Boy (mm)" value="${esc(t.boy||'')}">
    <button class="del-tool" onclick="this.closest('.tool-row').remove()">×</button>`;
  document.getElementById('ncToolRows').appendChild(row); }

function readNCTools(){ return [...document.querySelectorAll('#ncToolRows .tool-row')].map(r=>{ const i=r.querySelectorAll('input'); return {id:uid(),ad:i[0].value.trim(),tutucu:i[1].value.trim(),boy:i[2].value.trim(),erp:false,fis:''}; }).filter(t=>t.ad||t.tutucu); }
function downloadNCTemplate(){ try{
  function makeOpSheet(takimlar){
    const N=24;
    function r(vals){ const a=Array(N).fill(''); Object.entries(vals).forEach(([i,v])=>{ a[+i]=v; }); return a; }
    const rows=[
      r({12:'Döküman No:KS/TL/ÜRT/OK/0000-00'}),                              // 0
      Array(N).fill(''),                                                          // 1
      r({1:'OPERASYON KARTI'}),                                                  // 2
      Array(N).fill(''),                                                          // 3
      r({0:'Firma Adı',2:': ',17:'Hazırlayan',19:': '}),                        // 4
      r({0:'Parça No',2:': ',17:'Onay',19:': '}),                               // 5
      r({0:'Parça Adı',2:': ',17:'Ilk Yay. Tarihi',19:': '}),                   // 6
      r({0:'Revizyon',2:': ',17:'Ürün Ağacı',19:': '}),                         // 7
      Array(N).fill(''),                                                          // 8
      r({5:'TAKIM SAYFASI'}),                                                    // 9
      Array(N).fill(''),                                                          // 10
      Array(N).fill(''),                                                          // 11
      r({0:'SIRA\r\nNO',1:'TAKIM\r\nNO',2:'TAKIM ',9:'TUTUCU BOYU',            // 12 header
         11:'HMS\r\nTAKIM KODU',13:'UÇ\r\nKALİTESİ',15:'UÇ RADİUS\r\n(PAH)',
         17:'MİN. HELİS\r\nBOYU (mm)',19:'TUTUCUDAN\r\nÇIKAN MİN. BOY (mm)',
         21:'İŞ MİLİ\r\nDEVRİ',23:'TAKIM\r\nÖMRÜ'}),
      r({2:'TANIM',6:'BİLEŞENLERİ'}),                                           // 13 alt başlık
    ];
    takimlar.forEach(t=>{ t.b.forEach((b,bi)=>{ rows.push(r({
      ...(bi===0?{1:t.no,2:t.ad}:{}),
      6:b.ad||'-', 9:b.tut||'-', 11:b.hms||'-',
      13:b.ucK||'-', 15:b.ucR||'-', 17:b.hel||'-', 19:b.cik||'-', 21:b.dev||'-', 23:b.omr||'-'})); }); });
    const ws=XLSX.utils.aoa_to_sheet(rows);
    const W=[4,8,20,4,4,4,24,4,4,12,4,14,4,12,4,14,4,18,4,22,4,12,4,12];
    ws['!cols']=W.map(w=>({wch:w}));
    ws['!rows']=[...(Array(12).fill({})),{hpt:30},{hpt:20}];
    return ws;
  }
  const wb=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, makeOpSheet([
    {no:1,ad:'40R0.8 TARAMA',b:[
      {ad:'VİDALI TUTUCU',tut:'A69',hms:'TT0925'},
      {ad:'15X1W040053X8R00',tut:'-',hms:'TM4049'},
      {ad:'XPET140408FRPS',tut:'-',hms:'TK6179',ucK:'IN15K',ucR:'R0.8'}]},
    {no:2,ad:'Ø10 KIRLANGIÇ',b:[
      {ad:'SHRİNK TUTUCU',tut:'A80',hms:'TT0451'},
      {ad:'Ø10 KIRLANGIÇ',tut:'-',hms:'SCF286',ucR:'R0.5',hel:3,cik:25}]},
  ]), 'OP30');
  XLSX.utils.book_append_sheet(wb, makeOpSheet([
    {no:1,ad:'Ø16 FREZE UZUN',b:[
      {ad:'CENTRO P',tut:'A60',hms:'TT0809'},
      {ad:'Ø16 FREZE UZUN',tut:'-',hms:'SCF298',hel:72,cik:80}]},
    {no:2,ad:'Ø10 FREZE',b:[
      {ad:'SHRİNK TUTUCU',tut:'A120',hms:'TT0359'},
      {ad:'Ø10 FREZE',tut:'-',hms:'SCF441',hel:22,cik:30}]},
    {no:3,ad:'Ø6R3 KÜRE FREZE',b:[
      {ad:'SHRİNK TUTUCU',tut:'A80',hms:'TT0461'},
      {ad:'Ø6R3 KÜRE FREZE',tut:'-',hms:'SCF116',hel:32,cik:40}]},
  ]), 'OP40');
  XLSX.writeFile(wb,'nc_takim_sablonu.xlsx');
  notify('Şablon indirildi','nc_takim_sablonu.xlsx · OP30 ve OP40 örnek operasyon sayfaları','ok');
}catch(e){ notify('Hata','Şablon oluşturulamadı: '+e.message,'err'); } }

let ncLoadedWB=null;
let prodLoadedWB=null;

function importNCXls(file){ const reader=new FileReader(); reader.onload=(ev)=>{ try{
  const wb=XLSX.read(ev.target.result,{type:'array'}); ncLoadedWB=wb;
  if(wb.SheetNames.length===1){ loadNCSheet(wb.SheetNames[0]); }
  else{
    const sel=document.getElementById('ncSheetSel'); const btns=document.getElementById('ncSheetBtns'); btns.innerHTML='';
    wb.SheetNames.forEach(name=>{ const b=document.createElement('button'); b.className='mini'; b.style.cssText='padding:7px 14px;font-weight:600';
      b.textContent='⚙ '+name; b.onclick=()=>{loadNCSheet(name);[...document.querySelectorAll('#ncSheetBtns button')].forEach(x=>{x.style.background='';x.style.color='';});b.style.background='var(--teal)';b.style.color='#fff';};
      btns.appendChild(b);});
    sel.style.display='block';
    notify('Excel yüklendi',wb.SheetNames.length+' operasyon sayfası — seçim yapın','ok');
  }
}catch(e){notify('Hata','Excel okunamadı: '+e.message,'err');} };
reader.readAsArrayBuffer(file); }

function parseNCSheet(wb,sheetName){
  const rows=XLSX.utils.sheet_to_json(wb.Sheets[sheetName],{defval:'',header:1});
  const nk=v=>(''+v).replace(/[\r\n\s.]/g,'').toLocaleLowerCase('tr').replace(/ı/g,'i').replace(/ş/g,'s').replace(/ç/g,'c').replace(/ğ/g,'g').replace(/ö/g,'o').replace(/ü/g,'u');
  // Başlık satırı: "TAKIM NO" geçen ilk satır
  let hdr=-1; for(let i=0;i<Math.min(rows.length,30);i++){ if((rows[i]||[]).some(c=>/takimno|takimnum/.test(nk(c)))){ hdr=i; break; } }
  if(hdr<0) hdr=12;
  const CI={takimNo:1,tanim:2,bilesen:6,tutucu:9,hms:11,ucK:13,ucR:15,cikan:19};
  const found={};
  // Başlık iki satıra bölünmüş olabilir (TAKIM → TANIM / BİLEŞENLERİ); ikisini de tara
  [hdr,hdr+1].forEach(ri=>{ (rows[ri]||[]).forEach((v,i)=>{ const n=nk(v); if(!n) return;
    if(!found.takimNo&&(n.includes('takimno')||n.includes('takimnum'))){ CI.takimNo=i; found.takimNo=1; }
    else if(!found.hms&&(n.includes('hmstakim')||n.includes('hmskod')||n.includes('takimkodu'))){ CI.hms=i; found.hms=1; }
    else if(!found.tutucu&&n.includes('tutucuboy')){ CI.tutucu=i; found.tutucu=1; }
    else if(!found.cikan&&(n.includes('cikanmin')||n.includes('cikanboy'))){ CI.cikan=i; found.cikan=1; }
    else if(!found.ucK&&n.includes('uckalite')){ CI.ucK=i; found.ucK=1; }
    else if(!found.ucR&&(n.includes('ucradius')||n.includes('radius'))){ CI.ucR=i; found.ucR=1; }
    else if(!found.bilesen&&n.includes('bilesen')){ CI.bilesen=i; found.bilesen=1; }
    else if(!found.tanim&&n==='tanim'){ CI.tanim=i; found.tanim=1; } }); });
  // Veri, başlık satır(lar)ından sonra başlar
  const sub=(rows[hdr+1]||[]).some(c=>{ const n=nk(c); return n==='tanim'||n.includes('bilesen'); });
  const start=hdr+(sub?2:1);
  const va=(r,ci)=>{ const x=r[ci]; const s=(x===undefined||x===null)?'':(''+x).trim(); return (s==='-'||s==='—')?'':s; };
  const takimlar=[]; let cur=null, seq=0;
  rows.slice(start).forEach(r=>{
    if(!r||!r.some(c=>(''+c).trim())) return;
    const ucK=va(r,CI.ucK), ucR=va(r,CI.ucR);
    const tn=va(r,CI.takimNo), tanim=va(r,CI.tanim), bil=va(r,CI.bilesen), hmsKod=va(r,CI.hms), cikan=va(r,CI.cikan), tut=va(r,CI.tutucu);
    // Yeni takım: takım no doluysa (1, 2, #98302, T-05… hepsi geçerli) ya da no boş ama tanım yeni başlıyorsa
    const yeni = tn ? true : (!!tanim && (!cur || tanim!==cur.tanim));
    if(yeni && (tanim||bil||hmsKod)){
      seq++; const no=tn?(isNaN(+tn)?tn:+tn):seq;
      cur={no:no,tanim:tanim||bil,bilesen:[{ad:bil,hms:hmsKod,cikan,tutucu:tut,ucK,ucR}]}; takimlar.push(cur);
    } else if(cur&&(bil||hmsKod)){ cur.bilesen.push({ad:bil,hms:hmsKod,cikan,tutucu:tut,ucK,ucR}); }
  });
  return takimlar;
}
function loadNCSheet(sheetName){
  if(!ncLoadedWB){ notify('Hata','Önce Excel dosyası yükleyin','err'); return; }
  const takimlar=parseNCSheet(ncLoadedWB,sheetName);
  if(!takimlar.length){ notify('Boş','Bu sheet\'te takım verisi bulunamadı','err'); return; }
  document.getElementById('ncToolRows').innerHTML='';
  takimlar.forEach(t=>{
    const tanimTxt=(typeof t.no==='number'?t.no+'. TAKIM':String(t.no))+' · '+t.tanim;
    const hmsCodes=t.bilesen.map(b=>b.hms).filter(h=>h&&h!=='-').join(' / ');
    const boy=t.bilesen.map(b=>b.cikan).find(c=>c&&c!=='-')||'';
    ncAddToolRow({ad:tanimTxt,tutucu:hmsCodes,boy});
  });
  document.getElementById('nc_op').value=sheetName.trim();
  notify('Yüklendi',sheetName+' · '+takimlar.length+' takım','ok');
}


/* ---- NC çakışma diyaloğu ---- */
let ncConflictCb=null;
function showNCConflict(html,cb){
  let dlg=document.getElementById('ncConflictDlg');
  if(!dlg){ dlg=document.createElement('div'); dlg.id='ncConflictDlg';
    dlg.style.cssText='display:none;position:fixed;inset:0;background:rgba(0,0,0,.78);z-index:9999;align-items:center;justify-content:center;padding:18px';
    dlg.innerHTML=`<div style="background:var(--panel);border:1px solid var(--line2);border-radius:14px;padding:24px 26px;max-width:560px;width:100%;max-height:80vh;overflow-y:auto;box-shadow:0 24px 70px rgba(0,0,0,.55)">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:14px"><span style="font-size:22px">⚠</span><h3 style="margin:0;font-family:var(--display);font-size:15px;letter-spacing:.5px;color:var(--amber)">ÇAKIŞAN TAKIMLAR TESPİT EDİLDİ</h3></div>
      <div id="ncConflictBody" style="font-size:13px;color:var(--ink);margin-bottom:14px;line-height:1.7"></div>
      <div style="font-size:12px;color:var(--ink-dim);background:var(--bg);border-radius:8px;padding:10px 13px;margin-bottom:18px;line-height:1.6">Çakışanları çıkararak kalan takımlarla devam edebilir, çakışan takımlar için talep sahibiyle ayrıca görüşebilirsiniz.</div>
      <div style="display:flex;gap:9px;flex-wrap:wrap">
        <button onclick="ncConflictChoice('all')" style="flex:1;min-width:150px;padding:12px;background:var(--bg);border:1px solid var(--line2);border-radius:9px;color:var(--ink);cursor:pointer;font-size:13px;font-weight:600">✓ Tümünü Dahil Et</button>
        <button onclick="ncConflictChoice('exclude')" style="flex:1;min-width:150px;padding:12px;background:var(--teal);border:none;border-radius:9px;color:#fff;cursor:pointer;font-size:13px;font-weight:600">✗ Çakışanları Çıkar</button>
        <button onclick="ncConflictChoice('cancel')" style="flex:0 0 auto;padding:12px 18px;background:none;border:1px solid var(--line);border-radius:9px;color:var(--ink-dim);cursor:pointer;font-size:13px">İptal</button>
      </div></div>`;
    document.body.appendChild(dlg); }
  document.getElementById('ncConflictBody').innerHTML=html;
  dlg.style.display='flex'; ncConflictCb=cb; }
function ncConflictChoice(choice){
  const dlg=document.getElementById('ncConflictDlg'); if(dlg) dlg.style.display='none';
  if(ncConflictCb){ ncConflictCb(choice); ncConflictCb=null; } }

function ncDoSubmit(tools,ie,tezgah,op,oncelik,zaman,notTxt,isAparat){
  if(!tools.length){ notify('Eksik','Çakışanlar çıkarıldıktan sonra talep için en az bir takım gerekli','err'); return; }
  const r={id:newId(),key:newKey(),isemri:ie,tezgah,op,isAparat:isAparat||false,gerekliZaman:zaman,oncelik,tools,
    olcum:[],fixtur:[],not:'NC Mühendislikten'+(notTxt?' · '+notTxt:''),
    olusturan:{sicil:currentUser.sicil,ad:userName(currentUser)},source:'nc',
    stage:0,hold:{active:false,note:'',ts:0},teslimTeyit:null,createdAt:now(),_upd:now(),history:[{stage:0,ts:now(),by:actor()}]};
  clearTombstone(r);
  store.reqs.unshift(r); store.seq++; logAudit('NC talebi oluşturuldu', r.id, r.id); save();
  ['nc_isemri','nc_op','nc_not','nc_zaman'].forEach(id=>{ const el=document.getElementById(id); if(el) el.value=''; });
  const ach=document.getElementById('nc_aparat'); if(ach){ ach.checked=false; updateNcAparatUI(); }
  document.getElementById('ncToolRows').innerHTML=''; ncAddToolRow();
  notify('Talep düştü',r.id+' · NC Mühendislik · '+machineDept(tezgah),'ok'); renderAll(); }

function ncConflictCheck(tools,ie,tezgah,op,oncelik,zaman,notTxt,isAparat){
  const dup=store.reqs.filter(x=>!isAparat&&x.isemri===ie&&normTr(x.op||'')===normTr(op));
  if(dup.length&&!confirm('⚠ MÜKERRER UYARISI\n\nAynı iş emri ('+ie+') ve operasyon için zaten talep var.\nYine de oluşturulsun mu?')) return;
  const myHmsMap=new Map();
  tools.forEach(t=>{ const lbl=(t.ad||'').replace(/^\d+\.\s*TAKIM\s*[·:]\s*/,'').trim()||t.ad;
    (t.tutucu||'').split('/').map(s=>s.trim()).filter(s=>s.length>2).forEach(h=>myHmsMap.set(h,lbl)); });
  if(myHmsMap.size>0){
    const activeHms=new Map();
    store.reqs.filter(r=>r.stage<4&&r.source==='nc'&&r.tezgah===tezgah).forEach(r=>{ r.tools.forEach(t=>{
      (t.tutucu||'').split('/').map(s=>s.trim()).filter(s=>s.length>2).forEach(h=>{
        if(!activeHms.has(h)) activeHms.set(h,{reqId:r.id,ad:t.ad,op:r.op||''}); }); }); });
    const conflicts=[];
    myHmsMap.forEach((lbl,h)=>{ if(activeHms.has(h)) conflicts.push({hms:h,mine:lbl,other:activeHms.get(h)}); });
    if(conflicts.length>0){
      const html2=conflicts.map(c=>`<div style="padding:6px 0;border-bottom:1px solid var(--line)"><b>${esc(c.hms)}</b> — ${esc(c.mine)}<br><span style="color:var(--ink-dim);font-size:12px">Çakışan: ${esc(c.other.reqId)} · ${esc(c.other.op)}</span></div>`).join('');
      showNCConflict(html2,(choice)=>{
        if(choice==='cancel') return;
        let finalTools=tools;
        if(choice==='exclude'){ const excl=new Set(conflicts.map(c=>c.hms)); finalTools=tools.filter(t=>!(t.tutucu||'').split('/').map(s=>s.trim()).some(h=>excl.has(h))); }
        ncDoSubmit(finalTools,ie,tezgah,op,oncelik,zaman,notTxt,isAparat); });
      return;
    }
  }
  ncDoSubmit(tools,ie,tezgah,op,oncelik,zaman,notTxt,isAparat);
}
function ncSubmit(){ if(!canCreate()&&roleOf(currentUser)!=='nc'){ notify('Yetki yok','Talep yetkiniz yok','err'); return; }
  const isAparat=document.getElementById('nc_aparat')?.checked||false;
  const ie=isAparat?'APARAT':document.getElementById('nc_isemri').value.trim();
  const tezgah=document.getElementById('nc_tezgah').value;
  if(!isAparat&&!/^\d{6}$/.test(ie)){ notify('Geçersiz','İş emri 6 haneli sayı olmalı','err'); return; }
  if(!tezgah){ notify('Eksik','Tezgah seçilmeli','err'); return; }
  const tools=readNCTools(); if(!tools.length){ notify('Eksik','En az bir takım gerekli','err'); return; }
  const op=document.getElementById('nc_op').value.trim();
  const oncelik=document.getElementById('nc_oncelik').value;
  const zaman=document.getElementById('nc_zaman').value||'';
  const notTxt=document.getElementById('nc_not').value.trim();
  zamanCheck(zaman, ()=>ncConflictCheck(tools,ie,tezgah,op,autoPriority(zaman,oncelik),zaman,notTxt,isAparat));
}

function renderNC(){
  document.getElementById('ncNextId').textContent=newId();
  // tezgah dropdown — tüm tezgahlar (nc scope yok)
  const sel=document.getElementById('nc_tezgah'); const cur=sel.value;
  sel.innerHTML='<option value="">Seçiniz…</option>'+(store.config.departments||[]).map(d=>`<optgroup label="${esc(d.name)}">`+d.machines.map(m=>`<option ${m===cur?'selected':''}>${esc(m)}</option>`).join('')+'</optgroup>').join('');
  if(!document.getElementById('nc_hazirlayan')&&currentUser) {};
  if(!document.querySelectorAll('#ncToolRows .tool-row').length) ncAddToolRow();
  renderNCReqList(); }
function renderNCReqList(){ const wrap=document.getElementById('ncReqList');

  const all=store.reqs.filter(r=>r.source==='nc'&&inFieldView(r));
  const s={acik:all.filter(r=>r.stage<4&&!isIptal(r)).length, acil:all.filter(r=>r.stage<4&&!isIptal(r)&&r.oncelik!=='Normal').length, hzl:all.filter(r=>r.stage>0&&r.stage<3&&!isHeld(r)).length, bek:all.filter(r=>isHeld(r)).length,
            hazir:all.filter(r=>r.stage===3).length, teslim:all.filter(r=>r.stage===4).length};
  const A=f=>ncFilter===f?' active':'';
  const sEl=document.getElementById('statsNC');
  if(sEl) sEl.innerHTML=
    `<div class="stat s-acik clickable${A('acik')}" onclick="setNcFilter('acik')"><div class="n">${s.acik}</div><div class="l">Açık Talep</div></div>
     <div class="stat s-acil clickable${A('acil')}" onclick="setNcFilter('acil')"><div class="n">${s.acil}</div><div class="l">${t('stat.acil')}</div></div>
     <div class="stat s-aktif clickable${A('hzl')}" onclick="setNcFilter('hzl')"><div class="n">${s.hzl}</div><div class="l">Hazırlanıyor</div></div>
     <div class="stat s-bek clickable${A('bek')}" onclick="setNcFilter('bek')"><div class="n">${s.bek}</div><div class="l">${t('stat.bek')}</div></div>
     <div class="stat s-hazir clickable${A('hazir')}" onclick="setNcFilter('hazir')"><div class="n">${s.hazir}</div><div class="l">${t('stat.hazir')}</div></div>
     <div class="stat s-teslim clickable${A('teslim')}" onclick="setNcFilter('teslim')"><div class="n">${s.teslim}</div><div class="l">${t('stat.teslim')}</div></div>`;
  const FILT_NC={acik:r=>r.stage<4&&!isIptal(r), hzl:r=>r.stage>0&&r.stage<3&&!isHeld(r), acil:r=>r.stage<4&&r.oncelik!=='Normal', bek:r=>isHeld(r), hazir:r=>r.stage===3, teslim:r=>r.stage===4};
  const FLBL_NC={acik:'Açık Talep', hzl:'Hazırlanıyor', acil:t('stat.acil'), bek:t('stat.bek'), hazir:t('stat.hazir'), teslim:t('stat.teslim')};
  const list=ncFilter?all.filter(FILT_NC[ncFilter]):all;
  document.getElementById('ncReqCnt').textContent=all.length;
  const filterBar=ncFilter?`<div class="ufilter">Filtre: <b>${FLBL_NC[ncFilter]}</b> · ${list.length} talep <button class="mini" style="padding:5px 10px" onclick="setNcFilter('${ncFilter}')">Temizle ✕</button></div>`:'';
  if(!list.length){ wrap.innerHTML=filterBar+emptyHTML(ncFilter?'Bu filtreye uyan NC talebi yok.':'NC Mühendislikten henüz talep yok.'); return; }
  wrap.innerHTML=filterBar+list.map(r=>{ const late=isLate(r),held=isHeld(r),cancelled=isIptal(r),wl=held?0:waitLevel(r);
    return `<div class="req p-${r.oncelik} ${late?'gecikti':''} ${held?'hold':''} ${cancelled?'iptal':''}" onclick="openModal('${r.id}')">
      <div class="req-top"><div style="flex:1">
        <div class="req-id">${r.id} <span class="chip nc-src">⚙ NC</span>${cancelled?'<span class="chip iptal">❌ İptal</span>':''}<span class="chip dept">${esc(machineDept(r.tezgah))}</span>${r.escalated?'<span class="edited-tag" style="color:var(--red)">⤴ eskalasyon</span>':''}${r.edited?'<span class="edited-tag">↻ yeniden düzenlendi</span>':''}${msgCount(r)?`<span class="edited-tag" style="color:var(--blue)">💬 ${msgCount(r)}</span>`:''}</div>
        <div class="req-title">İş Emri ${esc(r.isemri)}${r.op?` <span style="font-size:13px;color:var(--ink-dim);font-weight:500">· ${esc(r.op)}</span>`:''}</div>
        <div class="req-meta"><span>Tezgah <b>${esc(r.tezgah)}</b></span><span>Gerekli <b>${fmtDT(gz(r))}</b></span><span>${esc(r.olusturan?r.olusturan.ad:'')}</span>${r.stage<4&&!held&&!cancelled?`<span class="wait w${wl}">⏱ ${waitText(r)} bu adımda</span>`:''}</div>
      </div><div style="text-align:right"><span class="chip pri-${r.oncelik}">${r.oncelik}</span>${late?'<span class="chip late">Gecikti</span>':''}${held?'<span class="chip hold">Beklemede</span>':''}</div></div>
      ${stepperHTML(r)}
      ${held?`<div class="holdnote"><b>⏸ Beklemede —</b> ${esc(r.hold.note)}${holdWho(r)?`<div style="font-size:11px;opacity:.8;margin-top:3px">${holdWho(r)}</div>`:''}</div>`:''}
      ${cancelled?`<div class="holdnote" style="background:rgba(239,68,68,.08);border-color:rgba(239,68,68,.35);color:var(--red)"><b>❌ İptal edildi</b> — ${esc(r.iptal.by||'')} · ${fmtFull(r.iptal.ts)}${r.iptal.neden?': '+esc(r.iptal.neden):''}</div>`:''}
      ${r.reddedildi?`<div class="holdnote" style="background:rgba(255,138,76,.1);border-color:rgba(255,138,76,.4);color:#ff8a4c"><b>↩ Tezgahtan geri geldi</b> — yeniden hazırlanıyor${r.reddedildi.tools&&r.reddedildi.tools.length?' · Hatalı: '+esc(r.reddedildi.tools.join(', ')):''}</div>`:''}
      ${r.stage===4&&!(r.teslimTeyit&&r.teslimTeyit.onay)?'<div class="holdnote" style="background:rgba(255,176,32,.08);border-color:rgba(255,176,32,.3);color:var(--amber)"><b>⚠ Teslim teyidi bekleniyor</b> — takımları kontrol edip onaylayın.</div>':''}
      ${r.teslimTeyit&&r.teslimTeyit.onay?`<div class="holdnote" style="background:rgba(55,214,122,.07);border-color:rgba(55,214,122,.3);color:var(--green)"><b>✓ Teslim teyitli</b> — ${esc(r.teslimTeyit.alan)}</div>`:''}
    </div>`; }).join(''); }

document.getElementById('ncXlsInput').onchange=(e)=>{ const f=e.target.files[0]; if(f){ importNCXls(f); e.target.value=''; } };
document.getElementById('ncSubmitBtn').onclick=ncSubmit;
function ncPrintList(){
  const tools=readNCTools(); if(!tools.length){ notify('Eksik','Önce takım ekleyin','err'); return; }
  const ie=document.getElementById('nc_isemri').value.trim();
  const tezgah=document.getElementById('nc_tezgah').value;
  const op=document.getElementById('nc_op').value.trim();
  const kim=userName(currentUser);
  const zaman=document.getElementById('nc_zaman').value;
  const zamanTxt=zaman?new Date(zaman).toLocaleString('tr-TR',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}):'—';
  const rows=tools.map((t,i)=>`<tr><td>${i+1}</td><td class="l">${esc(t.ad)}</td><td>${esc(t.tutucu)}</td><td>${esc(t.boy)?t.boy+' mm':''}</td></tr>`).join('');
  const w=window.open('','_blank','width=820,height=640'); if(!w){ notify('Engellendi','Açılır pencere izni verin','err'); return; }
  w.document.write(`<html><head><title>Takım Listesi</title><meta charset="utf-8"><style>
    @page{size:A4;margin:15mm}body{font-family:Arial,sans-serif;font-size:11px}
    .hdr{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #333;padding-bottom:8px;margin-bottom:12px}
    .ttl h2{margin:0;font-size:15px}.ttl p{margin:3px 0 0;font-size:11px;color:#555}
    table{width:100%;border-collapse:collapse;margin-top:10px}th,td{border:1px solid #999;padding:5px 7px}th{background:#f0f0f0;font-size:10px}td.l{text-align:left}
    .meta{display:grid;grid-template-columns:1fr 1fr;gap:6px 20px;margin-bottom:14px;font-size:11px}.meta b{color:#333}
  </style></head><body>
  <div class="hdr"><div class="ttl"><h2>TAKIMHANEye TALEP · TAKIM LİSTESİ</h2><p>NC Mühendislik</p></div></div>
  <div class="meta">
    <div><b>İş Emri:</b> ${esc(ie)||'—'}</div><div><b>Tezgah:</b> ${esc(tezgah)||'—'}</div>
    <div><b>Operasyon:</b> ${esc(op)||'—'}</div><div><b>Talep Eden:</b> ${esc(kim)}</div>
    <div><b>Gerekli Zaman:</b> ${esc(zamanTxt)}</div><div><b>Hazırlandı:</b> ${new Date().toLocaleDateString('tr-TR')}</div>
  </div>
  <table><thead><tr><th>#</th><th style="text-align:left">Takım Adı</th><th>HMS Kod / Tutucu</th><th>Boy</th></tr></thead><tbody>${rows}</tbody></table>
  <script>window.onload=function(){window.print()}<\/script><div id="lastUpdateBadge" style="display:none;position:fixed;right:18px;z-index:45;text-align:right;line-height:1.5"></div>
</body></html>`);
  w.document.close();
}

document.getElementById('ncPrintBtn').onclick=ncPrintList;
document.getElementById('bkInput').onchange=(e)=>{ const f=e.target.files[0]; if(f&&!can('restore')){ notify('Yetki yok','Geri yükleme yetkiniz yok','err'); e.target.value=''; return; } if(f) restoreBackupFile(f); e.target.value=''; };








/* ============ ENVANTER (Takım Stok Yönetimi) ============ */
let _envQuery='', _envFilter='all', _envGroup='', _envTip='', _envHideZero=false;
function envList(){ return store.envanter||(store.envanter=[]); }
function envMin(it){ return Math.max(0, +it.min || +it.kritik || 0); }
function envCritical(it){ const k=envMin(it); return k>0 && (+it.adet||0)<k; }
function envCanSeePrice(){ return isMaster(); }
function envReorderList(){ return envList().filter(envCritical).map(it=>({it, qty:Math.max(1,(+it.max||0)-(+it.adet||0))})); }
function envByCode(code){ if(!code) return null; const c=(''+code).trim().toLowerCase(); if(!c) return null; return envList().find(x=>(x.kod&&x.kod.toLowerCase()===c)||(x.barkod&&x.barkod.toLowerCase()===c))||null; }
function envPickFor(reqId){
  if(!(canToolroom()||isMaster())) return;
  const r=store.reqs.find(x=>x.id===reqId); if(!r) return;
  let ov=document.getElementById('envPickOv'); if(ov) ov.remove();
  ov=document.createElement('div'); ov.id='envPickOv'; ov._req=reqId; ov._sel={};
  ov.style.cssText='position:fixed;inset:0;z-index:99962;background:rgba(8,11,16,.85);display:flex;align-items:center;justify-content:center;padding:18px';
  ov.innerHTML=`<div style="width:100%;max-width:540px;background:var(--panel);border:1px solid var(--line2);border-radius:16px;padding:20px;max-height:90vh;display:flex;flex-direction:column">
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px">
      <div style="font:700 18px var(--display);text-transform:uppercase;letter-spacing:.4px;color:var(--ink)">Stoktan Takım Seç</div>
      <button onclick="document.getElementById('envPickOv').remove()" style="background:transparent;border:0;color:var(--ink-dim);font-size:24px;cursor:pointer">×</button>
    </div>
    <input id="envPickSearch" class="search" placeholder="🔍 Parça kodu, ad, grup ara..." style="width:100%;margin-bottom:10px">
    <div id="envPickList" style="flex:1;overflow:auto;min-height:120px"></div>
    <div style="display:flex;gap:8px;margin-top:12px">
      <button onclick="document.getElementById('envPickOv').remove()" style="flex:1;background:transparent;color:var(--ink-dim);border:1px solid var(--line2);border-radius:9px;padding:12px;cursor:pointer">Kapat</button>
      <button id="envPickApply" onclick="envPickApply()" style="flex:1;background:var(--amber);color:#10141b;border:0;border-radius:9px;padding:12px;font-weight:700;cursor:pointer">Aktar</button>
    </div>
  </div>`;
  document.body.appendChild(ov);
  ov.addEventListener('click',e=>{ if(e.target===ov) ov.remove(); });
  const si=ov.querySelector('#envPickSearch'); si.oninput=()=>envPickRender(); setTimeout(()=>si.focus(),60);
  envPickRender();
}
function envPickRender(){
  const ov=document.getElementById('envPickOv'); if(!ov) return;
  const q=(ov.querySelector('#envPickSearch').value||'').trim().toLowerCase();
  const items=envList().filter(it=>{ if(!q) return true; return (`${it.kod||''} ${it.ad||''} ${it.grup||''} ${it.tip||''}`).toLowerCase().includes(q); }).slice(0,60);
  const wrap=ov.querySelector('#envPickList');
  wrap.innerHTML=items.map(it=>{ const adet=+it.adet||0, crit=envCritical(it), sel=ov._sel[it.id]||0;
    return `<div style="display:flex;align-items:center;gap:10px;background:var(--bg);border:1px solid ${sel?'var(--teal)':'var(--line2)'};border-radius:9px;padding:10px 12px;margin-bottom:6px">
      <div style="flex:1;min-width:0"><div style="font-family:var(--mono);font-weight:600;font-size:12.5px;color:var(--amber)">${esc(it.kod||'—')}</div><div style="font-size:12.5px;color:var(--ink);margin-top:2px">${esc(it.ad||'')}</div><div style="font-size:10.5px;color:var(--ink-dim)">${it.grup?esc(it.grup)+' · ':''}<span style="color:${crit?'var(--red)':'var(--teal)'}">stok ${adet}</span></div></div>
      ${sel?`<div style="display:flex;align-items:center;gap:6px"><button class="env-pm" style="width:28px;height:28px;font-size:16px" onclick="envPickSel('${it.id}',-1)">−</button><span style="min-width:20px;text-align:center;font-weight:700;color:var(--ink)">${sel}</span><button class="env-pm" style="width:28px;height:28px;font-size:16px" onclick="envPickSel('${it.id}',1)">+</button></div>`
      :`<button class="btn" style="width:auto;padding:7px 13px;font-size:12px" onclick="envPickSel('${it.id}',1)">+ Ekle</button>`}
    </div>`; }).join('')||'<div style="padding:24px;text-align:center;color:var(--ink-mut)">Eşleşen kalem yok.</div>';
  const n=Object.values(ov._sel).reduce((a,b)=>a+b,0);
  ov.querySelector('#envPickApply').textContent=n?`${n} takım aktar →`:'Aktar';
}
function envPickSel(id,delta){ const ov=document.getElementById('envPickOv'); if(!ov) return; const it=envList().find(x=>x.id===id); if(!it) return; const cur=ov._sel[id]||0; const next=cur+delta;
  if(next>( +it.adet||0)){ notify('Stok yetersiz', it.ad+' için stokta '+(+it.adet||0)+' adet var','err'); return; }
  if(next<=0) delete ov._sel[id]; else ov._sel[id]=next; envPickRender(); }
function envPickApply(){
  const ov=document.getElementById('envPickOv'); if(!ov) return; const r=store.reqs.find(x=>x.id===ov._req); if(!r) return;
  const sel=ov._sel||{}; let added=0;
  for(const id in sel){ const it=envList().find(x=>x.id===id); if(!it){ continue; } if(sel[id]>(+it.adet||0)){ notify('Stok yetersiz', (it.ad||'')+' için yeterli stok yok','err'); return; } }
  for(const id in sel){ const it=envList().find(x=>x.id===id); if(!it) continue; const qty=sel[id];
    for(let k=0;k<qty;k++){ r.tools.push({ id:uid(), ad:it.ad||it.kod, tutucu:it.kod||'', boy:'', erp:false, tutucuCikis:false, _envId:it.id }); added++; }
  }
  if(!added){ ov.remove(); return; }
  r._upd=now(); logAudit('Stoktan takım eklendi', r.id+' · '+added+' kalem', r.id);
  notify('Aktarıldı', added+' takım talebe eklendi (teslimde stoktan düşülecek)','ok');
  ov.remove(); save(); renderAll(); openModal(r.id);
}
function deductStockOnDelivery(r){
  if(!r || r.stokDusuldu) return;
  let count=0; const detail=[];
  (r.tools||[]).forEach(t=>{ const it=(t._envId&&envList().find(x=>x.id===t._envId))||envByCode(t.tutucu)||envByCode(t.ad); if(it && (+it.adet||0)>0){ it.adet=Math.max(0,(+it.adet||0)-1); it._upd=now(); count++; detail.push(it.kod||it.ad); } });
  if(count){ r.stokDusuldu={adet:count, ts:now()}; logAudit('Teslimde stok düşüldü', r.id+' · '+count+' kalem ('+detail.slice(0,5).join(', ')+')', r.id); }
}
function envSave(){ save(); renderEnvanter(); }
function envRowHTML(it){
  const canEdit=canToolroom()||isMaster(), showPrice=envCanSeePrice();
  const crit=envCritical(it), zero=(+it.adet||0)===0, adet=+it.adet||0, mn=envMin(it), mx=+it.max||0;
  const pct=mx>0?Math.max(4,Math.min(100,Math.round(adet/mx*100))):0;
  const barCol=crit?'var(--red)':(mx&&adet>=mx?'var(--teal)':'var(--amber)');
  return `<div class="env-row${crit?' crit':''}" onclick="envEdit('${it.id}')">
      <div style="flex:1;min-width:0">
        <div style="display:flex;align-items:center;gap:9px;flex-wrap:wrap">
          <span style="font:600 15px var(--mono);color:var(--amber);letter-spacing:.3px">${esc(it.kod||'—')}</span>
          ${it.grup?`<span class="env-chip">${esc(it.grup)}</span>`:''}${it.tip?`<span class="env-chip" style="color:var(--teal)">${esc(it.tip)}</span>`:''}
          ${crit?`<span class="env-badge crit">⚠ Kritik</span>`:''}${zero?`<span class="env-badge zero">Tükendi</span>`:''}
        </div>
        <div style="font-size:13px;color:var(--ink);margin-top:4px;font-weight:500">${esc(it.ad||'—')}</div>
        <div style="font-size:11px;color:var(--ink-dim);margin-top:3px">${it.lokasyon?'📍 '+esc(it.lokasyon):'<span style=opacity:.5>konum yok</span>'}${it.barkod?' · ▦ '+esc(it.barkod):''}${(showPrice&&it.fiyat)?' · <span style="color:#d6b35a">'+esc(it.fiyat)+'</span>':''}</div>
      </div>
      <div style="display:flex;align-items:center;gap:9px" onclick="event.stopPropagation()">
        ${canEdit?`<button class="env-pm" onclick="envAdjust('${it.id}',-1)">−</button>`:''}
        <div style="min-width:64px;text-align:center">
          <div style="font:700 20px var(--display);color:${crit?'var(--red)':'var(--ink)'}">${adet}</div>
          ${mx?`<div style="height:4px;background:var(--line);border-radius:3px;margin:3px 0 2px;overflow:hidden"><div style="height:100%;width:${pct}%;background:${barCol};border-radius:3px"></div></div><div style="font-size:8.5px;color:var(--ink-mut);letter-spacing:.3px">min ${mn} · max ${mx}</div>`:'<div style="font-size:9px;color:var(--ink-mut);text-transform:uppercase;letter-spacing:.4px">adet</div>'}
        </div>
        ${canEdit?`<button class="env-pm" onclick="envAdjust('${it.id}',1)">+</button>`:''}
      </div>
    </div>`;
}
function renderEnvanter(){
  const root=document.getElementById('envRoot'); if(!root) return;
  const items=envList();
  const q=_envQuery.trim().toLowerCase();
  const groups=[...new Set(items.map(it=>(it.grup||'').trim()).filter(Boolean))].sort();
  const tips=[...new Set(items.map(it=>(it.tip||'').trim()).filter(Boolean))].sort();
  let filtered=items.filter(it=>{
    if(_envGroup && (it.grup||'')!==_envGroup) return false;
    if(_envTip && (it.tip||'')!==_envTip) return false;
    if(_envHideZero && (+it.adet||0)<=0) return false;
    if(_envFilter==='critical' && !envCritical(it)) return false;
    if(_envFilter==='zero' && (+it.adet||0)>0) return false;
    if(!q) return true;
    return (`${it.kod||''} ${it.ad||''} ${it.grup||''} ${it.tip||''} ${it.lokasyon||''} ${it.barkod||''}`).toLowerCase().includes(q);
  });
  const total=items.length, critCount=items.filter(envCritical).length, zeroCount=items.filter(it=>(+it.adet||0)===0).length;
  const canEdit=canToolroom()||isMaster();
  const showPrice=envCanSeePrice();
  const CAP=200; const shown=filtered.slice(0,CAP); const hidden=filtered.length-shown.length;

  const rows=shown.map(envRowHTML).join('');
  const _prevS=document.getElementById('env_search');
  const _liveVal=_prevS?_prevS.value:_envQuery;
  const _wasFocused=_prevS&&document.activeElement===_prevS;
  const _caret=_prevS?_prevS.selectionStart:null;

  const groupOpts='<option value="">Tüm Gruplar</option>'+groups.map(g=>`<option value="${esc(g)}"${_envGroup===g?' selected':''}>${esc(g)}</option>`).join('');
  const tipOpts='<option value="">Tüm Türler</option>'+tips.map(g=>`<option value="${esc(g)}"${_envTip===g?' selected':''}>${esc(g)}</option>`).join('');
  const lab=t=>`<div style="font-size:10px;color:var(--ink-dim);text-transform:uppercase;letter-spacing:.5px;margin:0 0 4px 2px;font-weight:600">${t}</div>`;
  root.innerHTML=`
    <div style="display:flex;align-items:center;gap:12px;margin-bottom:16px;flex-wrap:wrap">
      <div style="flex:1;min-width:200px"><div style="font:700 21px var(--display);text-transform:uppercase;letter-spacing:.4px;color:var(--ink)">📦 Envanter</div><div style="font-size:12px;color:var(--ink-dim);margin-top:2px">${total} kalem · ${critCount} kritik${zeroCount?' · '+zeroCount+' tükendi':''}</div></div>
      ${canEdit?`<button class="btn" style="width:auto;padding:11px 18px;font-size:13px" onclick="envEdit()">＋ Yeni Kalem</button>
      <button class="btn ghost" style="width:auto;padding:11px 16px;font-size:13px" onclick="envScan()">🔦 Barkod</button>
      <button class="btn ghost" style="width:auto;padding:11px 16px;font-size:13px" onclick="envDataPanel()">⚙ Veri / Excel</button>`:''}
    </div>
    <div class="stat-strip">
      <div class="stat" style="cursor:pointer" onclick="envSetFilter('all')"><div class="stat-n">${total}</div><div class="stat-l">Toplam Kalem</div></div>
      <div class="stat" style="cursor:pointer" onclick="envSetFilter('critical')"><div class="stat-n" style="color:var(--amber)">${critCount}</div><div class="stat-l">Kritik Seviye</div></div>
      <div class="stat" style="cursor:pointer" onclick="envSetFilter('zero')"><div class="stat-n" style="color:var(--red)">${zeroCount}</div><div class="stat-l">Tükenen</div></div>
      ${showPrice?`<div class="stat"><div class="stat-n" style="color:#d6b35a;font-size:22px">${envTotalValue()}</div><div class="stat-l">Toplam Stok Değeri 🔒</div></div>`:''}
    </div>
    <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end;margin-bottom:12px">
      <div style="flex:2;min-width:220px">${lab('Ara (yazıp Enter)')}<input class="search" id="env_search" style="width:100%" placeholder="🔍 Parça kodu, ad, konum, barkod... — Enter'a basın" value="${esc(_liveVal)}"></div>
      <div style="flex:1;min-width:150px">${lab('Malzeme Grubu')}<select id="env_group" style="width:100%">${groupOpts}</select></div>
      <div style="flex:1;min-width:150px">${lab('Malzeme Türü')}<select id="env_tip" style="width:100%">${tipOpts}</select></div>
      <div style="flex:1;min-width:150px">${lab('Durum')}<select id="env_filter" style="width:100%">
        <option value="all"${_envFilter==='all'?' selected':''}>Tüm Durumlar</option>
        <option value="critical"${_envFilter==='critical'?' selected':''}>⚠ Kritik seviye</option>
        <option value="zero"${_envFilter==='zero'?' selected':''}>Tükenenler</option>
      </select></div>
      <label style="display:flex;align-items:center;gap:7px;font-size:12.5px;color:var(--ink-dim);cursor:pointer;padding-bottom:8px;white-space:nowrap"><input type="checkbox" id="env_hidezero" ${_envHideZero?'checked':''} style="width:16px;height:16px;accent-color:var(--teal);cursor:pointer"> Stokta olmayanları gizle</label>
    </div>
    <div id="envCount" style="font-size:11.5px;color:var(--ink-dim);margin:0 2px 8px">${filtered.length} kalem${_envGroup?' · '+esc(_envGroup):''}${_envTip?' · '+esc(_envTip):''}${hidden>0?` (ilk ${CAP} gösteriliyor; aramayı daraltın)`:''}</div>
    <div class="env-list" id="envListWrap">${rows||'<div style="padding:40px;text-align:center;color:var(--ink-mut)">'+(total===0?'Henüz takım yok. <b>＋ Yeni Kalem</b> ekleyin ya da <b>⚙ Veri / Excel</b> → <b>Excel Yükle</b> ile listenizi aktarın.':'Eşleşen kalem yok.')+'</div>'}</div>`;

  const si=document.getElementById('env_search'); if(si){ si.onkeydown=e=>{ if(e.key==='Enter'){ _envQuery=si.value; envApplyList(); } }; if(_wasFocused){ si.focus(); if(_caret!=null){ try{ si.setSelectionRange(_caret,_caret); }catch(_){} } } }
  const gi=document.getElementById('env_group'); if(gi) gi.onchange=e=>{ _envGroup=e.target.value; renderEnvanter(); };
  const ti=document.getElementById('env_tip'); if(ti) ti.onchange=e=>{ _envTip=e.target.value; renderEnvanter(); };
  const fi=document.getElementById('env_filter'); if(fi) fi.onchange=e=>{ _envFilter=e.target.value; renderEnvanter(); };
  const hz=document.getElementById('env_hidezero'); if(hz) hz.onchange=e=>{ _envHideZero=e.target.checked; renderEnvanter(); };
}
function envApplyList(){
  const wrap=document.getElementById('envListWrap'), cnt=document.getElementById('envCount'); if(!wrap) return;
  const q=_envQuery.trim().toLowerCase();
  const filtered=envList().filter(it=>{
    if(_envGroup && (it.grup||'')!==_envGroup) return false;
    if(_envTip && (it.tip||'')!==_envTip) return false;
    if(_envHideZero && (+it.adet||0)<=0) return false;
    if(_envFilter==='critical' && !envCritical(it)) return false;
    if(_envFilter==='zero' && (+it.adet||0)>0) return false;
    if(!q) return true;
    return (`${it.kod||''} ${it.ad||''} ${it.grup||''} ${it.tip||''} ${it.lokasyon||''} ${it.barkod||''}`).toLowerCase().includes(q);
  });
  const CAP=200, shown=filtered.slice(0,CAP), hidden=filtered.length-shown.length;
  wrap.innerHTML=shown.map(envRowHTML).join('')||'<div style="padding:40px;text-align:center;color:var(--ink-mut)">Eşleşen kalem yok.</div>';
  if(cnt) cnt.innerHTML=`${filtered.length} kalem${_envGroup?' · '+esc(_envGroup):''}${_envTip?' · '+esc(_envTip):''}${hidden>0?` (ilk ${CAP} gösteriliyor; aramayı daraltın)`:''}`;
}
function envSetFilter(f){ _envFilter=f; renderEnvanter(); }
let _envScanMode='out', _envScanBuf='', _envScanTimer=null, _envScanStream=null, _envScanDet=null, _envScanLoop=null;
function envScan(){
  if(!(canToolroom()||isMaster())){ notify('Yetki yok','Barkod işlemi takımhaneye açık','err'); return; }
  let ov=document.getElementById('envScanOv'); if(ov) ov.remove();
  ov=document.createElement('div'); ov.id='envScanOv';
  ov.style.cssText='position:fixed;inset:0;z-index:99965;background:rgba(6,9,14,.92);display:flex;flex-direction:column;align-items:center;justify-content:flex-start;padding:22px;overflow:auto';
  ov.innerHTML=`
    <div style="width:100%;max-width:440px;margin:auto">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px">
        <div style="font:700 20px var(--display),Oswald,sans-serif;text-transform:uppercase;letter-spacing:.4px;color:#fff">🔦 Barkod ile Stok</div>
        <button onclick="envScanClose()" style="background:#1c2430;border:1px solid #3a4a60;color:#fff;border-radius:50%;width:42px;height:42px;font-size:22px;cursor:pointer">×</button>
      </div>
      <div style="display:flex;gap:8px;margin-bottom:16px">
        <button id="envModeOut" onclick="envScanSetMode('out')" style="flex:1;padding:13px;border-radius:11px;border:1px solid #b06a52;background:rgba(176,106,82,.15);color:#e0876a;font:700 14px Oswald,sans-serif;text-transform:uppercase;letter-spacing:.5px;cursor:pointer">− Çıkış</button>
        <button id="envModeIn" onclick="envScanSetMode('in')" style="flex:1;padding:13px;border-radius:11px;border:1px solid #2c3849;background:#161c26;color:#9fb0c4;font:700 14px Oswald,sans-serif;text-transform:uppercase;letter-spacing:.5px;cursor:pointer">+ Giriş</button>
      </div>
      <div style="position:relative;width:100%;aspect-ratio:4/3;border-radius:16px;overflow:hidden;background:#10141b;border:1px solid #2c3849">
        <video id="envScanVid" playsinline muted style="width:100%;height:100%;object-fit:cover"></video>
        <div style="position:absolute;inset:16px;border:3px solid rgba(34,194,166,.85);border-radius:14px;box-shadow:0 0 0 100vmax rgba(6,9,14,.4)"></div>
      </div>
      <div id="envScanHint" style="color:#9fb0c4;font:500 13px 'IBM Plex Sans',system-ui;margin:14px 0;text-align:center">Barkodu çerçeveye tut · ya da el okuyucuyla okut</div>
      <div style="display:flex;gap:8px">
        <input id="envScanInput" placeholder="Kod / barkod — okut ya da yaz + Enter" autocomplete="off" style="flex:1;background:#10141b;border:1px solid #3a4a60;border-radius:11px;padding:13px;color:#e8eef6;font:600 15px 'IBM Plex Mono',monospace;outline:none">
        <button onclick="envScanManual()" style="background:#22c2a6;color:#08120f;border:0;border-radius:11px;padding:0 18px;font:700 14px Oswald,sans-serif;text-transform:uppercase;cursor:pointer">Uygula</button>
      </div>
      <div id="envScanLog" style="margin-top:16px;display:flex;flex-direction:column;gap:7px"></div>
    </div>`;
  document.body.appendChild(ov);
  ov.addEventListener('click',e=>{ if(e.target===ov) envScanClose(); });
  const inp=ov.querySelector('#envScanInput');
  inp.addEventListener('keydown',e=>{ if(e.key==='Enter'){ e.preventDefault(); envScanManual(); } });
  envScanSetMode('out');
  // El tipi okuyucu: hızlı ardışık tuşlar → tampon; Enter'da uygula
  ov._keyHandler=e=>{ if(document.activeElement===inp) return; if(e.key==='Enter'){ if(_envScanBuf){ envScanHandle(_envScanBuf); _envScanBuf=''; } return; } if(e.key.length===1){ _envScanBuf+=e.key; clearTimeout(_envScanTimer); _envScanTimer=setTimeout(()=>{ _envScanBuf=''; },120); } };
  document.addEventListener('keydown',ov._keyHandler);
  envScanStartCam();
  setTimeout(()=>inp.focus(),200);
}
function envScanSetMode(m){ _envScanMode=m; const out=document.getElementById('envModeOut'), inb=document.getElementById('envModeIn'); if(!out) return;
  if(m==='out'){ out.style.cssText='flex:1;padding:13px;border-radius:11px;border:1px solid #b06a52;background:rgba(176,106,82,.15);color:#e0876a;font:700 14px Oswald,sans-serif;text-transform:uppercase;letter-spacing:.5px;cursor:pointer'; inb.style.cssText='flex:1;padding:13px;border-radius:11px;border:1px solid #2c3849;background:#161c26;color:#9fb0c4;font:700 14px Oswald,sans-serif;text-transform:uppercase;letter-spacing:.5px;cursor:pointer'; }
  else { inb.style.cssText='flex:1;padding:13px;border-radius:11px;border:1px solid #22c2a6;background:rgba(34,194,166,.15);color:#22c2a6;font:700 14px Oswald,sans-serif;text-transform:uppercase;letter-spacing:.5px;cursor:pointer'; out.style.cssText='flex:1;padding:13px;border-radius:11px;border:1px solid #2c3849;background:#161c26;color:#9fb0c4;font:700 14px Oswald,sans-serif;text-transform:uppercase;letter-spacing:.5px;cursor:pointer'; }
}
async function envScanStartCam(){
  const ov=document.getElementById('envScanOv'); if(!ov) return; const vid=ov.querySelector('#envScanVid'); const hint=ov.querySelector('#envScanHint');
  if(!('BarcodeDetector' in window)){ hint.textContent='Bu cihazda kamera taraması yok — el okuyucu ya da elle giriş kullanın.'; return; }
  try{ _envScanStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}}); vid.srcObject=_envScanStream; await vid.play(); }
  catch(e){ hint.textContent='Kamera açılamadı — el okuyucu ya da elle giriş kullanın.'; return; }
  try{ _envScanDet=new BarcodeDetector({formats:['qr_code','code_128','code_39','ean_13','ean_8','upc_a','upc_e','codabar','itf']}); }catch(e){ _envScanDet=null; }
  if(_envScanDet){ let last=0; _envScanLoop=setInterval(async()=>{ try{ const codes=await _envScanDet.detect(vid); if(codes&&codes.length){ const v=codes[0].rawValue; const t=Date.now(); if(v && (v!==window.__envLastCode || t-last>1500)){ window.__envLastCode=v; last=t; envScanHandle(v); } } }catch(e){} }, 400); }
}
function envScanClose(){ const ov=document.getElementById('envScanOv'); if(!ov) return; if(_envScanLoop){ clearInterval(_envScanLoop); _envScanLoop=null; } if(_envScanStream){ _envScanStream.getTracks().forEach(t=>t.stop()); _envScanStream=null; } if(ov._keyHandler) document.removeEventListener('keydown',ov._keyHandler); ov.remove(); renderEnvanter(); }
function envScanManual(){ const inp=document.getElementById('envScanInput'); if(!inp) return; const v=inp.value.trim(); if(v){ envScanHandle(v); inp.value=''; inp.focus(); } }
function envScanHandle(code){
  code=(''+code).trim(); if(!code) return;
  const it=envByCode(code);
  const log=document.getElementById('envScanLog');
  if(!it){
    try{ if(navigator.vibrate) navigator.vibrate(200); }catch(e){}
    if(log){ const row=document.createElement('div'); row.style.cssText='background:rgba(176,106,82,.12);border:1px solid #7a4030;border-radius:10px;padding:11px 13px;display:flex;align-items:center;justify-content:space-between;gap:10px';
      row.innerHTML=`<span style="font:500 12.5px 'IBM Plex Sans';color:#e0876a">❔ <b>${esc(code)}</b> envanterde yok</span><button style="background:#22c2a6;color:#08120f;border:0;border-radius:7px;padding:6px 11px;font:700 11px Oswald;text-transform:uppercase;cursor:pointer">+ Ekle</button>`;
      row.querySelector('button').onclick=()=>{ envScanClose(); envEdit(); setTimeout(()=>{ const k=document.getElementById('en_kod'); if(k) k.value=code; const b=document.getElementById('en_barkod'); if(b) b.value=code; },100); };
      log.prepend(row); }
    notify('Bulunamadı', code+' envanterde yok','err');
    return;
  }
  const delta=_envScanMode==='in'?1:-1;
  if(delta<0 && (+it.adet||0)<=0){ notify('Stok 0', it.ad+' zaten tükendi','err'); try{ if(navigator.vibrate) navigator.vibrate(200); }catch(e){} return; }
  it.adet=Math.max(0,(+it.adet||0)+delta); it._upd=now();
  logAudit(delta>0?'Barkod giriş':'Barkod çıkış', it.ad+' → '+it.adet+' adet', '');
  try{ if(navigator.vibrate) navigator.vibrate(60); }catch(e){}
  save();
  if(log){ const crit=envCritical(it); const row=document.createElement('div'); row.style.cssText='background:'+(delta>0?'rgba(34,194,166,.1)':'rgba(78,163,255,.1)')+';border:1px solid #2c3849;border-radius:10px;padding:11px 13px;display:flex;align-items:center;justify-content:space-between';
    row.innerHTML=`<span style="font:500 12.5px 'IBM Plex Sans';color:#e8eef6">${delta>0?'➕':'➖'} ${esc(it.ad)} <span style="color:#6b7d93;font-family:'IBM Plex Mono'">${esc(it.kod||'')}</span></span><span style="font:700 15px Oswald;color:${crit?'#ff5a5a':'#22c2a6'}">${it.adet}${crit?' ⚠':''}</span>`;
    log.prepend(row); while(log.children.length>8) log.removeChild(log.lastChild); }
}

/* ============ BARKOD ETİKET (Code128 + QR) ============ */
const _C128=["212222","222122","222221","121223","121322","131222","122213","122312","132212","221213","221312","231212","112232","122132","122231","113222","123122","123221","223211","221132","221231","213212","223112","312131","311222","321122","321221","312212","322112","322211","212123","212321","232121","111323","131123","131321","112313","132113","132311","211313","231113","231311","112133","112331","132131","113123","113321","133121","313121","211331","231131","213113","213311","213131","311123","311321","331121","312113","312311","332111","314111","221411","431111","111224","111422","121124","121421","141122","141221","112214","112412","122114","122411","142112","142211","241211","221114","413111","241112","134111","111242","121142","121241","114212","124112","124211","411212","421112","421211","212141","214121","412121","111143","111341","131141","114113","114311","411113","411311","113141","114131","311141","411131","211412","211214","211232","2331112"];
function code128BSVG(text, opts){
  opts=opts||{}; const h=opts.height||40, mod=opts.module||1.3, quiet=opts.quiet!=null?opts.quiet:8;
  text=(''+text).replace(/[^\x20-\x7E]/g,''); if(!text) text=' ';
  const codes=[104];
  for(let i=0;i<text.length;i++) codes.push(text.charCodeAt(i)-32);
  let sum=104; for(let i=0;i<text.length;i++) sum+=(text.charCodeAt(i)-32)*(i+1);
  codes.push(sum%103); codes.push(106);
  let x=quiet, rects='';
  for(const c of codes){ const p=_C128[c]; let bar=true; for(let k=0;k<p.length;k++){ const w=(+p[k])*mod; if(bar) rects+=`<rect x="${x.toFixed(2)}" y="0" width="${w.toFixed(2)}" height="${h}"/>`; x+=w; bar=!bar; } }
  const total=x+quiet;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total.toFixed(2)} ${h}" preserveAspectRatio="none" shape-rendering="crispEdges" fill="#000">${rects}</svg>`;
}
function envLabelItems(mode){
  let items=envList().slice();
  if(mode==='crit') return items.filter(envCritical);
  if(mode==='filtered'){
    const q=(_envQuery||'').trim().toLowerCase();
    items=items.filter(it=>{
      if(_envGroup && (it.grup||'')!==_envGroup) return false;
      if(_envTip && (it.tip||'')!==_envTip) return false;
      if(_envHideZero && (+it.adet||0)===0) return false;
      if(_envFilter==='crit' && !envCritical(it)) return false;
      if(_envFilter==='zero' && (+it.adet||0)>0) return false;
      if(!q) return true;
      return (`${it.kod||''} ${it.ad||''} ${it.grup||''} ${it.tip||''} ${it.lokasyon||''} ${it.barkod||''}`).toLowerCase().includes(q);
    });
  }
  return items;
}
function envLabelPrint(mode, singleId){
  if(!(canToolroom()||isMaster())){ notify('Yetki yok','Etiket yazdırma takımhaneye açık','err'); return; }
  let items;
  if(singleId){ const it=envList().find(x=>x.id===singleId); items=it?[it]:[]; }
  else items=envLabelItems(mode);
  if(!items.length){ notify('Boş','Yazdırılacak kalem yok','err'); return; }
  const labels=items.map(it=>{
    const codeVal=((it.barkod||it.kod||'')+'').trim()||it.id;
    const bc=code128BSVG(codeVal,{height:40,module:1.3});
    let qr=''; try{ qr=qrSvg(codeVal,3); }catch(e){ qr=''; }
    return `<div class="lbl">
      <div class="nm">${esc(it.ad||'—')}</div>
      <div class="kd">${esc(it.kod||'—')}</div>
      <div class="bc">${bc}</div>
      <div class="ct">${esc(codeVal)}</div>
      <div class="qr">${qr}</div>
      <div class="lo">${it.lokasyon?'📍 '+esc(it.lokasyon):''}${it.grup?(it.lokasyon?' · ':'')+esc(it.grup):''}</div>
    </div>`;
  }).join('');
  const w=window.open('','_blank','width=420,height=760'); if(!w){ notify('Engellendi','Açılır pencere izni verin','err'); return; }
  w.document.write(`<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><title>Barkod Etiketleri (${items.length})</title><style>
    *{box-sizing:border-box;margin:0;padding:0}
    @page{size:40mm 80mm;margin:0}
    html,body{background:#e9edf2}
    body{font-family:-apple-system,'Segoe UI',Arial,sans-serif}
    .lbl{width:40mm;height:80mm;padding:3mm 2.5mm;background:#fff;display:flex;flex-direction:column;align-items:center;justify-content:flex-start;text-align:center;page-break-after:always;break-after:page;overflow:hidden}
    .nm{font-size:8pt;font-weight:600;line-height:1.15;max-height:20pt;overflow:hidden;color:#111;margin-bottom:1mm;width:100%}
    .kd{font-family:'Courier New',monospace;font-size:13pt;font-weight:700;letter-spacing:.5px;color:#000;margin-bottom:1.5mm;word-break:break-all}
    .bc{width:35mm;height:12mm;margin-bottom:.3mm}
    .bc svg{width:100%;height:100%;display:block}
    .ct{font-family:'Courier New',monospace;font-size:7pt;letter-spacing:1.5px;color:#000;margin-bottom:2mm;word-break:break-all}
    .qr{width:21mm;height:21mm;margin-bottom:1.2mm}
    .qr svg{width:100%!important;height:100%!important;display:block}
    .lo{font-size:7pt;color:#333;line-height:1.2;width:100%}
    @media screen{body{padding:14px;display:flex;flex-direction:column;gap:10px;align-items:center}.lbl{border:1px solid #ccc;box-shadow:0 2px 8px rgba(0,0,0,.12)}}
    @media print{html,body{background:#fff}.lbl{box-shadow:none;border:0}}
  </style></head><body onload="setTimeout(function(){window.print()},350)">${labels}</body></html>`);
  w.document.close();
}
function envLabelChooser(){
  if(!(canToolroom()||isMaster())) return;
  const all=envList().length, crit=envList().filter(envCritical).length, filt=envLabelItems('filtered').length;
  let ov=document.getElementById('envLblOv'); if(ov) ov.remove();
  ov=document.createElement('div'); ov.id='envLblOv';
  ov.style.cssText='position:fixed;inset:0;z-index:99962;background:rgba(8,11,16,.85);display:flex;align-items:center;justify-content:center;padding:20px';
  const b=(t,d,fn)=>`<button onclick="${fn}" style="display:flex;gap:13px;align-items:center;width:100%;text-align:left;background:var(--bg);border:1px solid var(--line2);border-radius:11px;padding:15px;cursor:pointer;margin-bottom:10px"><span style="font-size:22px">🏷</span><div style="flex:1"><div style="font:600 14px var(--body);color:var(--ink)">${t}</div><div style="font-size:12px;color:var(--ink-dim);margin-top:2px">${d}</div></div><span style="color:var(--ink-mut)">›</span></button>`;
  ov.innerHTML=`<div style="width:100%;max-width:440px;background:var(--panel);border:1px solid var(--line2);border-radius:16px;padding:24px">
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px"><div style="font:700 19px var(--display);text-transform:uppercase;letter-spacing:.4px;color:var(--ink)">🏷 Barkod Etiketi</div><button onclick="document.getElementById('envLblOv').remove()" style="background:transparent;border:0;color:var(--ink-dim);font-size:24px;cursor:pointer">×</button></div>
    <div style="font-size:12px;color:var(--ink-dim);margin-bottom:16px">40×80 mm · Code128 çizgi barkod + QR + parça kodu. Termal etiket yazıcısı için.</div>
    ${b('Tüm kalemler ('+all+')','Her kalem için bir etiket',"document.getElementById('envLblOv').remove();envLabelPrint('all')")}
    ${filt!==all?b('Filtrelenmiş liste ('+filt+')','Ekrandaki arama/filtre sonucu',"document.getElementById('envLblOv').remove();envLabelPrint('filtered')"):''}
    ${crit?b('Sadece kritik ('+crit+')','Stok kritik seviyedeki kalemler',"document.getElementById('envLblOv').remove();envLabelPrint('crit')"):''}
  </div>`;
  document.body.appendChild(ov);
  ov.addEventListener('click',e=>{ if(e.target===ov) ov.remove(); });
}

function envDataPanel(){
  if(!(canToolroom()||isMaster())) return;
  const crit=envList().filter(envCritical).length;
  let ov=document.getElementById('envDataOv'); if(ov) ov.remove();
  ov=document.createElement('div'); ov.id='envDataOv';
  ov.style.cssText='position:fixed;inset:0;z-index:99960;background:rgba(8,11,16,.85);display:flex;align-items:center;justify-content:center;padding:20px';
  const card=(ico,t,d,fn,col)=>`<button onclick="${fn}" style="display:flex;gap:13px;align-items:center;width:100%;text-align:left;background:var(--bg);border:1px solid var(--line2);border-radius:11px;padding:15px;cursor:pointer;margin-bottom:10px">
    <span style="font-size:24px">${ico}</span><div style="flex:1"><div style="font:600 14px var(--body);color:${col||'var(--ink)'}">${t}</div><div style="font-size:12px;color:var(--ink-dim);margin-top:2px">${d}</div></div><span style="color:var(--ink-mut)">›</span></button>`;
  ov.innerHTML=`<div style="width:100%;max-width:460px;background:var(--panel);border:1px solid var(--line2);border-radius:16px;padding:24px;max-height:90vh;overflow:auto">
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:18px">
      <div style="font:700 19px var(--display);text-transform:uppercase;letter-spacing:.4px;color:var(--ink)">⚙ Envanter Verisi</div>
      <button onclick="document.getElementById('envDataOv').remove()" style="background:transparent;border:0;color:var(--ink-dim);font-size:24px;cursor:pointer">×</button>
    </div>
    ${card('📊','Excel ile Yükle','Stok listenizi aktarın (Parça Kodu, Min/Max, Özel Toplam otomatik tanınır)',"document.getElementById('envXls').click()")}
    ${card('📄','Boş Şablon İndir','Doğru başlıklı boş Excel — doldurup yükleyin','envTemplate()')}
    ${card('⬇','Mevcut Listeyi İndir','Tüm envanteri Excel olarak indir','envExport()')}
    ${card('🏷','Barkod Etiketi Yazdır','40×80 mm · Code128 + QR + parça kodu (termal yazıcı)','document.getElementById(\'envDataOv\').remove();envLabelChooser()','var(--teal)')}
    ${crit>0?card('🛍','Sipariş Listesi ('+crit+')','Kritik kalemler için kaç sipariş edileceğini gösteren Excel','envReorder()','var(--amber)'):''}
    <input type="file" id="envXls" accept=".xlsx,.xls" style="display:none" onchange="envImport(this.files[0]);this.value='';document.getElementById('envDataOv')&&document.getElementById('envDataOv').remove()">
  </div>`;
  document.body.appendChild(ov);
  ov.addEventListener('click',e=>{ if(e.target===ov) ov.remove(); });
}
function envAdjust(id,delta){ if(!(canToolroom()||isMaster())) return; const it=envList().find(x=>x.id===id); if(!it) return; it.adet=Math.max(0,(+it.adet||0)+delta); it._upd=now(); logAudit(delta>0?'Stok girişi':'Stok çıkışı', it.ad+' → '+it.adet+' adet', ''); envSave(); }
function envEdit(id){
  if(!(canToolroom()||isMaster())){ notify('Yetki yok','Envanteri yalnızca takımhane düzenler','err'); return; }
  const it=id?envList().find(x=>x.id===id):null;
  let ov=document.getElementById('envEditOv'); if(ov) ov.remove();
  const showPrice=envCanSeePrice();
  ov=document.createElement('div'); ov.id='envEditOv';
  ov.style.cssText='position:fixed;inset:0;z-index:99960;background:rgba(8,11,16,.85);display:flex;align-items:center;justify-content:center;padding:20px';
  const f=(l,id2,v,ph,type)=>`<label style="display:block;margin-bottom:11px"><span style="font-size:11px;color:var(--ink-dim);text-transform:uppercase;letter-spacing:.4px">${l}</span><input id="${id2}" value="${esc(v||'')}" placeholder="${ph||''}" ${type||''} style="width:100%;box-sizing:border-box;background:var(--bg);border:1px solid var(--line2);border-radius:9px;padding:11px;color:var(--ink);font-size:14px;margin-top:5px;outline:none"></label>`;
  ov.innerHTML=`<div style="width:100%;max-width:440px;background:var(--panel);border:1px solid var(--line2);border-radius:16px;padding:24px;max-height:90vh;overflow:auto">
    <div style="font:700 19px var(--display);text-transform:uppercase;letter-spacing:.4px;color:var(--ink);margin-bottom:18px">${it?'Kalem Düzenle':'Yeni Kalem'}</div>
    ${f('Takım Adı *','en_ad',it&&it.ad,'Ø12 Karbür Freze')}
    ${f('Parça / Stok Kodu','en_kod',it&&it.kod,'KM-1240')}
    <div style="display:flex;gap:10px">${f('Malzeme Grubu','en_grup',it&&it.grup,'Standart Items')}${f('Tip / Tür','en_tip',it&&it.tip,'Bolt / Freze...')}</div>
    ${f('Konum','en_lok',it&&it.lokasyon,'Dolap A-3')}
    <div style="display:flex;gap:10px">${f('Adet','en_adet',it?it.adet:0,'0','type=number inputmode=numeric')}${f('Min (kritik)','en_min',it?(it.min||it.kritik):'','2','type=number inputmode=numeric')}${f('Max (hedef)','en_max',it&&it.max,'10','type=number inputmode=numeric')}</div>
    ${showPrice?f('Fiyat 🔒 (yalnız yönetici)','en_fiyat',it&&it.fiyat,'örn. ₺840 veya $25'):''}
    ${f('Barkod','en_barkod',it&&it.barkod,'(opsiyonel — sonra okutarak)')}
    <div style="display:flex;gap:10px;margin-top:18px">
      ${it?`<button onclick="envDelete('${it.id}')" style="background:#7a1620;color:#fff;border:0;border-radius:9px;padding:12px 16px;font-weight:600;cursor:pointer">Sil</button>`:''}
      ${it?`<button onclick="envLabelPrint(null,'${it.id}')" style="background:rgba(34,194,166,.15);color:var(--teal);border:1px solid var(--teal);border-radius:9px;padding:12px 14px;font-weight:600;cursor:pointer" title="Barkod etiketi yazdır">🏷</button>`:''}
      <button onclick="document.getElementById('envEditOv').remove()" style="flex:1;background:transparent;color:var(--ink-dim);border:1px solid var(--line2);border-radius:9px;padding:12px;cursor:pointer">Vazgeç</button>
      <button onclick="envEditSave('${it?it.id:''}')" style="flex:1;background:var(--amber);color:#10141b;border:0;border-radius:9px;padding:12px;font-weight:700;cursor:pointer">Kaydet</button>
    </div>
  </div>`;
  document.body.appendChild(ov);
  ov.addEventListener('click',e=>{ if(e.target===ov) ov.remove(); });
  setTimeout(()=>{ const a=document.getElementById('en_ad'); if(a) a.focus(); },60);
}
function envEditSave(id){
  const g=x=>{ const el=document.getElementById(x); return el?el.value.trim():''; };
  const ad=g('en_ad'); if(!ad){ notify('Eksik','Takım adı gerekli','err'); return; }
  let it=id?envList().find(x=>x.id===id):null;
  const data={ ad, kod:g('en_kod'), grup:g('en_grup'), tip:g('en_tip'), lokasyon:g('en_lok'), adet:Math.max(0,+g('en_adet')||0), min:Math.max(0,+g('en_min')||0), max:Math.max(0,+g('en_max')||0), barkod:g('en_barkod'), _upd:now() };
  data.kritik=data.min;
  if(envCanSeePrice()){ const fv=g('en_fiyat'); if(document.getElementById('en_fiyat')) data.fiyat=fv; }
  if(it){ if(!envCanSeePrice()) delete data.fiyat; Object.assign(it,data); logAudit('Envanter güncellendi', ad, ''); }
  else { it={ id:'ENV-'+Date.now().toString(36)+Math.random().toString(36).slice(2,5), ...data }; envList().unshift(it); logAudit('Envantere eklendi', ad, ''); }
  const ov=document.getElementById('envEditOv'); if(ov) ov.remove();
  envSave();
}
function envDelete(id){ const it=envList().find(x=>x.id===id); if(!it) return; if(!confirm('"'+it.ad+'" envanterden silinsin mi?')) return; store.envanter=envList().filter(x=>x.id!==id); logAudit('Envanterden silindi', it.ad, ''); const ov=document.getElementById('envEditOv'); if(ov) ov.remove(); envSave(); }
function envTotalValue(){
  let sum=0, hasNum=false, cur='';
  envList().forEach(it=>{ if(!it.fiyat) return; const m=(''+it.fiyat).match(/[\d.,]+/); if(!m) return; const n=parseFloat(m[0].replace(/\./g,'').replace(',','.')); if(isNaN(n)) return; hasNum=true; const c=(''+it.fiyat).replace(/[\d.,\s]/g,''); if(c&&!cur) cur=c; sum+=n*(+it.adet||0); });
  if(!hasNum) return '—';
  return (cur||'')+sum.toLocaleString('tr-TR');
}
function envTemplate(){
  try{
    const ws=XLSX.utils.json_to_sheet([{'Parça Kodu':'KM-1240','Parça Adı':'Ø12 Karbür Freze','Minimum Stok Miktarı':3,'Maximum Stok Miktarı':12,'Özel Toplam':5,'Konum':'Dolap A-3','Barkod':'8690012401'},{'Parça Kodu':'','Parça Adı':'','Minimum Stok Miktarı':'','Maximum Stok Miktarı':'','Özel Toplam':'','Konum':'','Barkod':''}]);
    ws['!cols']=[{wch:18},{wch:30},{wch:16},{wch:16},{wch:12},{wch:14},{wch:16}];
    const wb=XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb,ws,'Envanter');
    XLSX.writeFile(wb,'MYD_envanter_sablon.xlsx');
    notify('Şablon indirildi','Doldurup "Excel Yükle" ile geri yükleyin','ok');
  }catch(e){ notify('Hata',e.message,'err'); }
}
function envReorder(){
  try{
    const list=envReorderList(); if(!list.length){ notify('Liste boş','Kritik seviyede kalem yok','ok'); return; }
    const showPrice=envCanSeePrice();
    const rows=list.map(({it,qty})=>{ const o={'Takım Kodu':it.kod||'','Takım Adı':it.ad,'Mevcut':+it.adet||0,'Min':envMin(it),'Max':+it.max||0,'Sipariş Edilecek':qty,'Konum':it.lokasyon||''}; if(showPrice) o['Fiyat']=it.fiyat||''; return o; });
    const ws=XLSX.utils.json_to_sheet(rows);
    const wb=XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb,ws,'Siparis');
    const co=(tenantName||tenantCode||'MYD').replace(/[^A-Za-z0-9_-]/g,'_');
    XLSX.writeFile(wb,co+'_siparis_listesi_'+new Date().toISOString().slice(0,10)+'.xlsx');
    notify('Sipariş listesi indirildi',list.length+' kalem','ok'); logAudit('Sipariş listesi oluşturuldu',list.length+' kalem','');
  }catch(e){ notify('Hata',e.message,'err'); }
}
function envExport(){
  try{
    const showPrice=envCanSeePrice();
    const rows=envList().map(it=>{ const o={'Parça Kodu':it.kod||'','Parça Adı':it.ad,'Malzeme Grubu':it.grup||'','Tip':it.tip||'','Özel Toplam':+it.adet||0,'Minimum Stok Miktarı':envMin(it),'Maximum Stok Miktarı':+it.max||0,'Konum':it.lokasyon||'','Barkod':it.barkod||''}; if(showPrice) o['Fiyat']=it.fiyat||''; return o; });
    const ws=XLSX.utils.json_to_sheet(rows.length?rows:[{'Takım Adı':''}]);
    const wb=XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb,ws,'Envanter');
    const co=(tenantName||tenantCode||'MYD').replace(/[^A-Za-z0-9_-]/g,'_');
    XLSX.writeFile(wb,co+'_envanter_'+new Date().toISOString().slice(0,10)+'.xlsx');
    notify('İndirildi',rows.length+' kalem','ok');
  }catch(e){ notify('Hata',e.message,'err'); }
}
function envImport(file){ if(!file) return;
  const reader=new FileReader();
  reader.onload=ev=>{ try{
    const wb=XLSX.read(ev.target.result,{type:'array'});
    const ws=wb.Sheets[wb.SheetNames[0]];
    const aoa=XLSX.utils.sheet_to_json(ws,{header:1,defval:''});
    if(!aoa.length){ notify('Boş','Excel\'de satır yok','err'); return; }
    const norm=s=>(''+s).toLocaleLowerCase('tr').replace(/[\s_]/g,'');
    // Başlık satırını bul (parça/takım kodu ya da adı içeren ilk satır)
    let hdr=-1;
    for(let i=0;i<Math.min(aoa.length,8);i++){
      const cells=aoa[i].map(norm);
      if(cells.some(c=>/(parça|takım|stok)?kod/.test(c)) || cells.some(c=>/(parça|takım)ad/.test(c))){ hdr=i; break; }
    }
    if(hdr<0) hdr=0;
    const heads=aoa[hdr].map(norm);
    // Sütun bul: önce TAM eşleşme, sonra "içeren"
    const col=(exacts,contains)=>{
      for(const e of exacts){ const i=heads.indexOf(e); if(i>=0) return i; }
      if(contains){ for(let i=0;i<heads.length;i++){ if(contains.some(c=>heads[i].includes(c))) return i; } }
      return -1;
    };
    const ci={
      kod: col(['parçakodu','takımkodu','stokkodu','kod'],['kod']),
      ad:  col(['parçaadı','takımadı','ad','tanım','isim'],['parçaad','takımad','tanım','isim']),
      min: col(['minimumstokmiktarı','minstok','min','kritik'],['minimum','asgari','kritik']),
      max: col(['maximumstokmiktarı','maksimumstokmiktarı','maxstok','max'],['maximum','maksimum','azami','hedef']),
      adet:col(['özeltoplam','stok','adet','miktar'],['özeltoplam']),
      tip: col(['malzemetürü','tür','tip','cins'],['malzemetür','tür']),
      grup:col(['malzemegrubu','grup','kategori','group'],['malzemegrub','grup','kategori']),
      lok: col(['konum','lokasyon','raf','dolap','yer'],['konum','lokasyon','raf','dolap']),
      bar: col(['barkod','barcode'],['barkod','barcode']),
      fiyat: col(['fiyat','price','tutar','ücret','birimfiyat'],['fiyat','price'])
    };
    const num=v=>{ const m=(''+v).match(/-?[\d.,]+/); if(!m) return 0; return Math.max(0,Math.round(parseFloat(m[0].replace(/\./g,'').replace(',','.'))||0)); };
    const get=(row,i)=>i>=0?(''+(row[i]==null?'':row[i])).trim():'';
    let added=0, updated=0;
    for(let r=hdr+1;r<aoa.length;r++){
      const row=aoa[r]; if(!row||!row.length) continue;
      const ad=get(row,ci.ad), kod=get(row,ci.kod);
      if(!ad && !kod) continue;            // tamamen boş satır
      if(/^(parça|takım)?\s*ad/i.test(ad) || norm(ad)==='ad') continue; // alt-başlık satırı
      const rec={ ad:ad||kod, kod, tip:get(row,ci.tip), grup:get(row,ci.grup), lokasyon:get(row,ci.lok),
        adet:num(get(row,ci.adet)), min:num(get(row,ci.min)), max:num(get(row,ci.max)),
        barkod:get(row,ci.bar), _upd:now() };
      rec.kritik=rec.min;
      if(envCanSeePrice()){ const fv=get(row,ci.fiyat); if(fv) rec.fiyat=fv; }
      let ex=kod?envList().find(x=>x.kod&&x.kod.toLowerCase()===kod.toLowerCase()):null;
      if(ex){ Object.assign(ex,rec); updated++; }
      else { envList().unshift({ id:'ENV-'+Date.now().toString(36)+Math.random().toString(36).slice(2,6)+added, ...rec }); added++; }
    }
    if(!added && !updated){ notify('Okunamadı','Geçerli satır bulunamadı. Başlıklar: Parça Kodu, Parça Adı, Minimum/Maximum Stok Miktarı, Özel Toplam','err'); return; }
    logAudit('Envanter Excel yüklendi', added+' yeni, '+updated+' güncel', '');
    notify('Yüklendi', added+' yeni · '+updated+' güncellendi','ok'); envSave();
  }catch(e){ notify('Hata','Excel okunamadı: '+e.message,'err'); } };
  reader.readAsArrayBuffer(file);
}

/* ============ NAV / FILTERS ============ */
function switchRole(r){ try{ uFilter=''; }catch(e){} if(window.activateRole) activateRole(r); else { const btn=document.querySelector(`.role-btn[data-role="${r}"]`); if(btn) btn.click(); } }
function toggleDrawer(){ try{ renderDrawerPrefs(); }catch(e){}
  const d=document.getElementById('mobileDrawer');
  if(!d) return;
  const open=d.style.display==='none'||!d.style.display;
  d.style.display=open?'flex':'none';
}
function drawerNav(el){
  const role=el.getAttribute('data-role');
  document.querySelectorAll('.mob-d-item').forEach(b=>b.classList.remove('active'));
  el.classList.add('active');
  switchRole(role);
  toggleDrawer();
}
/* Mobil alt nav — sekmeye git + aktif durumu güncelle */
function mbnGo(r){
  const allowed=ROLE_TABS[roleOf(currentUser)]||['uretim'];
  if(!allowed.includes(r) && !_xTab(r)){ notify('Yetki yok','Bu sekmeye erişiminiz yok','err'); return; }
  switchRole(r);
  document.querySelectorAll('#mobileBottomNav .mbn-item[data-mbn]').forEach(b=>{
    b.classList.toggle('active', b.dataset.mbn===r);
  });
}
window.mbnGo=mbnGo;

/* Mobil "Yeni Talep" balon menüsü */
let _mbnNewOpen=false;
function mbnToggleNew(){
  const bg=document.getElementById('mbnNewBg'), menu=document.getElementById('mbnNewMenu'),
        ico=document.getElementById('mbnPlusIco'), lbl=document.getElementById('mbnPlusLbl');
  _mbnNewOpen=!_mbnNewOpen;
  if(bg) bg.style.display=_mbnNewOpen?'block':'none';
  if(menu) menu.style.display=_mbnNewOpen?'flex':'none';
  if(ico) ico.style.transform=_mbnNewOpen?'rotate(45deg)':'';
  if(lbl){ lbl.textContent=_mbnNewOpen?'Kapat':'Yeni Talep'; lbl.style.color=_mbnNewOpen?'#ff9838':''; }
}
window.mbnToggleNew=mbnToggleNew;

function mbnNewReq(which){
  if(_mbnNewOpen) mbnToggleNew();
  const target=which==='nc'?'nc':'uretim';
  const allowed=ROLE_TABS[roleOf(currentUser)]||['uretim'];
  if(!allowed.includes(target)){ notify('Yetki yok','Bu bölüme erişiminiz yok','err'); return; }
  if(typeof canCreate==='function' && !canCreate()){ notify('Yetki yok','Talep oluşturma yetkiniz yok','err'); return; }
  switchRole(target);
  document.querySelectorAll('#mobileBottomNav .mbn-item[data-mbn]').forEach(b=>{
    b.classList.toggle('active', b.dataset.mbn===target);
  });
  setTimeout(()=>{ if(window.openWizard) window.openWizard(); },120);
}
window.mbnNewReq=mbnNewReq;
function activateRole(r){
  const allowed=ROLE_TABS[roleOf(currentUser)]||['uretim'];
  if(!allowed.includes(r) && !_xTab(r)){ notify('Yetki yok','Bu sekmeye erişiminiz yok','err'); return; }
  if(r!=='opex' && r!=='fikstur' && !(DEMO_MODE&&r==='oee') && !planAllows(r)){ showUpsell(r); return; }
  role=r;
  document.querySelectorAll('.role-btn').forEach(x=>x.classList.toggle('active',x.dataset.role===r));
  document.querySelectorAll('#mobileBottomNav .mbn-item[data-mbn]').forEach(x=>x.classList.toggle('active',x.dataset.mbn===r));
  document.querySelectorAll('.mob-d-item').forEach(x=>x.classList.toggle('active',x.getAttribute('data-role')===r));
  ['uretim','takimhane','envanter','nc','bolumler','kpi','oee','arsiv','yardim'].forEach(v=>{
    const el=document.getElementById('view-'+v); if(el) el.style.display=(v===r)?'block':'none';
  });
  if(r==='yardim') renderYardim();
  renderAll();
  try{ if(typeof window.fikNavSync==='function') window.fikNavSync(); }catch(e){}   // v240: Aparat sekmesi açılınca görünsün, çıkınca gizlensin
  try{ window.scrollTo(0,0); }catch(e){}
}
window.activateRole=activateRole;
document.getElementById('roles').addEventListener('click',e=>{ const b=e.target.closest('.role-btn'); if(!b) return; activateRole(b.dataset.role); });
['flt_search','flt_bolum','flt_tezgah','flt_oncelik','flt_kaynak'].forEach(id=>document.getElementById(id).addEventListener('input',renderTakimhane));
['kpi_period','kpi_bolum'].forEach(id=>document.getElementById(id).addEventListener('change',renderKPI));
['ar_search','ar_bolum','ar_from','ar_to','ar_kaynak'].forEach(id=>document.getElementById(id).addEventListener('input',renderArsiv));
document.getElementById('bol_kaynak').addEventListener('change', renderBolumler);
document.getElementById('arExport').onclick=exportArchive;
document.getElementById('exportBtn').onclick=exportReport;
const _ksBtn=document.getElementById('kisaSureBtn'); if(_ksBtn) _ksBtn.onclick=openShortNoticeReport; const _rmBtn=document.getElementById('raporMerkeziBtn'); if(_rmBtn) _rmBtn.onclick=()=>openReportCenter();
document.getElementById('clearAll').onclick=()=>{ if(!isSysAdmin()){ notify('Yetki yok','Talepleri yalnızca yönetici temizleyebilir','err'); return; } if(confirm('TÜM talepler silinsin mi? (Bölüm/tutucu/personel ayarları kalır)')){ tombstone(store.reqs.map(r=>r.id)); store.reqs=[]; store.seq=1; save(); renderAll(); notify('Silindi','Tüm talepler her yerden silindi','ok'); } };
document.getElementById('seedBtn').onclick=()=>{ if(!isSysAdmin()){ notify('Yetki yok','Örnek veriyi yalnızca yönetici yükleyebilir','err'); return; } seed(); };
document.getElementById('bkInput').onchange=(e)=>{ const f=e.target.files[0]; if(f&&!can('restore')){ notify('Yetki yok','Geri yükleme yetkiniz yok','err'); e.target.value=''; return; } if(f) restoreBackupFile(f); e.target.value=''; };
document.addEventListener('keydown',e=>{ if(e.key==='Escape'){ closeModal(); closeCfg(); } });

function renderYardim(){
  const G={
    tr:{
      desc:'CNC tezgah setup süreçlerinde takım taleplerini dijitalleştiren, rol bazlı iş akışı ve NC mühendislik entegrasyonu sunan üretim yönetim uygulaması.',
      pdf:'🖨 Tam Kitapçık · PDF Al',
      secRoles:'Kullanıcı Rolleri & Yetkiler', secFlow:'Talep İş Akışı',
      secFeats:'Temel Özellikler', secTech:'Teknik Altyapı',
      roles:[
        {icon:'👷',title:'Üretim',sub:'Operatör / Tezgah Başı',cl:'',
          items:['Kendi bölümüne özel talep oluşturur (6 haneli iş emri)','Öncelik belirler: Normal / Acil / Kritik','Talebi sonradan düzenleyebilir (↻ Düzenle)','Teslim alınan takımları doğrular ve onaylar','Onaylanmış teslimler açık listeden otomatik kalkar']},
        {icon:'⚙',title:'NC Mühendis',sub:'CNC / CAM Mühendisi',cl:'nc',
          items:['Operasyon kartı Excel\'ini yükler (her sheet = bir operasyon)','HMS kodları otomatik parse edilir, operasyon seçiciden seçilir','Gerekli Zaman alanı ile teslim zamanı belirlenir','Çakışan HMS kodlarda: Dahil Et / Çıkar / İptal seçeneği','Onaylanan NC talepleri açık listeden otomatik kalkar']},
        {icon:'🔧',title:'Takımhane',sub:'Takımcı / Hazırlıkçı',cl:'',
          items:['Tüm açık talepleri kanban\'da görür (Üretim + NC)','NC talepleri teal renkli kartla ayrışır — kaynak filtresi var','ERP stok çıkışını işaretler, fiş numarasını girer','Stok eksikse ⏸ bekletir, gelince ▶ ilerletir','5 aşamada ilerletir → tezgaha teslim eder']},
        {icon:'🛡',title:'Yönetici',sub:'Üretim Müdürü / Admin',cl:'admin',
          items:['Tüm sekmeler, tüm talepler (Üretim + NC)','KPI — Haftalık rapor PDF / Outlook EML / otomatik e-posta','Bölüm raporlarında talep eden kişi bilgisi görünür','SMTP e-posta ayarları, seçilen günde otomatik gönderim','Excel ile personel / tezgah / katalog tanımlar']}
      ],
      flow:[
        {n:'1',name:'Talep\nOluştur',who:'Üretim / NC'},
        {n:'2',name:'ERP\nÇıkışı',who:'Takımhane'},
        {n:'3',name:'Takım\nBağlama',who:'Takımhane'},
        {n:'4',name:'Teslime\nHazır',who:'Takımhane'},
        {n:'5',name:'Tezgaha\nTeslim',who:'Takımhane'},
        {n:'✓',name:'Teslim\nTeyidi',who:'Operatör',check:true}
      ],
      feats:[
        {icon:'📦',name:'Rapor Paketi: Performans + OEE Tek Mailde',desc:'Abonelikte “Perf. + OEE” seçilirse iki rapor tek e-postada gider: en üstte “Bu e-postada” özeti (her rapordan 3 ana sayı ve önceki döneme göre değişim), altında numaralı bantlarla 1. Performans, 2. OEE raporu; iki PDF ekte. Abonelikler artık açılır kutuda; satıra dokununca düzenleme penceresi açılır, alıcılar etiket olarak tek tek eklenir. Uygulamadaki bütün takvimler Türkçe ve gün.ay.yıl; hafta Pazartesi başlar.',isNew:true},
        {icon:'👥',name:'Rol Bazlı Rapor Abonelikleri',desc:'Ayarlar → E-posta → Rol Bazlı Rapor Abonelikleri: herkese kendi bölümünün raporu. Örneğin 5 Eksen şefine her sabah yalnız 5 Eksen\'in Performans + OEE raporu, yönetime her pazartesi tüm fabrika. Her satırın kendi alıcısı, bölümü, sıklığı ve saati var; ▶ Gönder ile hemen denenir. “Her bölüm için taslak oluştur” bölümleri tek tuşla ekler. Altta gönderim geçmişi (otomatik / elle, başarılı / hatalı) görünür.',isNew:true},
        {icon:'📊',name:'OEE Raporu Ekrandaki Gibi + PDF',desc:'OEE raporu artık sunucuda hazırlanır: hedefe göre renkli 4 kart (önceki döneme göre artış/azalış), günlük OEE grafiği (hedef çizgili), vardiyalar, bölüm/tezgah tablosu ve en çok duruş çubukları. Aynı rapor PDF olarak ekte gelir; pencerede “📄 PDF indir” de var. Raporun başında “Dikkat” notları: hedef farkı, en düşük tezgahlar, en büyük kayıp, vardiya farkı. Düzenli OEE gönderimleri de bu yeni raporla gider.',isNew:true},
        {icon:'📅',name:'Performans: Takvim ve Rapor Düzeltmesi',desc:'Performans ekranındaki tarih kutuları artık doğrudan takvim açar (eskiden açılıp hemen kapanıyordu). Seçilen aralıkla rapor maili sorunsuz gider; rapor penceresinde tür seçimi (Genel / Üretim / NC), alıcının otomatik dolması ve “📄 PDF indir” eklendi. Rapor önceki eşit dönemle kıyaslanır.',isNew:true},
        {icon:'📄',name:'Rapor Maili PDF Ekli ve Outlook\'ta Düzgün',desc:'Rapor e-postası artık Outlook\'ta da uygulamadaki gibi görünüyor: kartlar, günlük teslim grafiği, vardiya karşılaştırması, gün × vardiya, bölüm, tezgah ve NC tabloları. Aynı rapor PDF olarak ekte gelir. Otomatik gönderim: Her gün (dünün raporu), Her hafta (son 7 gün) veya Her ay (geçen ay) — Türkiye saatiyle; her rapor türü kendi alıcılarına gider. Test maili butonu ayarları kendisi kaydeder.',isNew:true},
        {icon:'📧',name:'Raporlar E-postayla Gidiyor',desc:'Ayarlar → E-posta: alıcıları (Genel, Üretim, NC), yanıt adresini ve otomatik rapor zamanını girin, "Test maili gönder" ile hemen deneyin. Her şirket kendi gönderici e-posta hesabını kullanır (Gmail, Yandex veya şirket e-postası); şifre sunucuda şifreli saklanır.',isNew:true},
        {icon:'🟥',name:'İptal Edilenler Şeridi (Telefon)',desc:'Telefon ana ekranında, geciken talepler şeridinin altında kırmızı "❌ N iş iptal edildi" şeridi. Dokununca son 7 günün iptal listesi açılır: kim, ne zaman, neden iptal etti ve iş hangi aşamadaydı. Listenin sonundan daha eski iptaller için arşive geçilir.',isNew:true},
        {icon:'❌',name:'İptal Edilen İşler Takımhanede Görünüyor',desc:'İptal edilen iş artık sessizce kaybolmuyor. Bilgisayarda Takımhane panosunda son 24 saat kendi sütununda kırmızı görünür (kim, ne zaman, neden, hangi aşamada). Telefonda hazırlığı başlamış iptaller en üstte "Hazırlığı durdurun" uyarısıyla çıkar, son 7 günün iptalleri altta listelenir. Arşivde yeni Durum seçimi: Teslim edilenler / İptal edilenler / Tümü — Excel çıktısı da iptal bilgisiyle.',isNew:true},
        {icon:'📊',name:'OEE Kartları',desc:'OEE ekranının üstünde OEE, Kullanılabilirlik, Performans, Kapasite kullanımı ve Plansız kayıp kartları var. Karta dokununca hesabın açıklaması, vardiya kırılımı ve en düşük tezgahlar açılır.',isNew:true},
        {icon:'@',name:'Mesajda Kişi Etiketleme',desc:'Talep mesajında @ yazınca kişi listesi açılır; seçilen kişiye bildirim gider. Takımhanede tutucu boyu tutucu kodunun altında görünür. "Teslime Hazır" aşamasının adı "Boy Alma / Balans" oldu.',isNew:true},
        {icon:'📈',name:'OEE · Ekipman Etkinliği (Pro)',desc:'Duruş Raporları Excel\'i olduğu gibi yüklenir; tezgah ve bölüm bazında OEE, kullanılabilirlik, performans ve kayıp nedenleri görünür. Bölüme ya da tezgaha dokununca detay açılır. Excel cihazda okunur, sunucuya yalnızca birkaç KB\'lık özet gider; son 31 gün tutulur. Yetki ile açılır.',isNew:true},
        {icon:'📏',name:'Ölçüm Ekipmanı Kararı',desc:'ERP Çıkışı aşamasında takımhane operasyon kontrol formuna bakıp "Hazırlandı" ya da "Gerekmiyor" der; kim ve ne zaman kaydedilir. Karar verilmeden talep Takım Bağlama’ya geçmez. Üretim ve NC yalnızca ölçüm ekipmanı için de talep açabilir.',isNew:true},
        {icon:'📦',name:'Kişiye Özel Paket',desc:'Şirketin paketi üst sınırdır; Sistem Yöneticisi Ayarlar → Yetkiler ekranından her kişiye Temel, Plus veya Pro verir. Yeni kişiler Temel başlar, Excel yüklemesi atanan paketi değiştirmez. Organizasyon ekranında personel aranabilir.',isNew:true},
        {icon:'📶',name:'İnternetsiz Talep Kaybolmaz',desc:'İnternet yokken açılan talep cihazda saklanır; çıkış yapılsa ya da başka kullanıcı girse bile silinmez, bağlantı gelir gelmez takımhaneye otomatik düşer.',isNew:true},
        {icon:'📊',name:'Özet Kutuları Tıklanır',desc:'Telefon ana ekranındaki Açık, Acil/Kritik, Bugün Teslim ve Ortalama Teslim Süresi kutularında ne sayıldığı yazıyor; kutuya dokununca o talepler listelenir. Gecikme uyarısına dokununca geciken talepler en eskiden yeniye sıralanır.',isNew:true},
        {icon:'↩',name:'Geri Tuşu Akıllı',desc:'Telefonda geri tuşu artık uygulamayı kapatmıyor: önce açık pencereyi, menüyü veya talep ekranını kapatır, sihirbazda bir adım geri gider, sonra ana sekmeye döner. Çıkmak için ana sekmede iki kez geri basılır.',isNew:true},
        {icon:'📱',name:'Yeni Telefon Ekranı',desc:'Telefonda açılışta özet panel: açık, acil, bugün teslim, ortalama hazırlık süresi ve aşama halkası. Kartlarda aşama ilerleme çubuğu. Tema, dil ve ayarlar menüye taşındı; başlıkta yalnızca duyuru, mesaj ve bildirim kaldı.',isNew:true},
{icon:'🍱',name:'Yeni Telefon Görünümü (Bento)',desc:'Telefonda özet kutuları ızgara panel oldu, büyük kutuda son 7 günün mini grafiği var. Kartın başında renkli durum başlığı, sağında 1-5 adım göstergesi; bilgiler ve butonlar aynı.',isNew:true},
        {icon:'🔄',name:'Talepten Teslime 5 Aşama',desc:'Talep açılır, takımhane hazırlar, tezgaha teslim edilir. Her aşama tek dokunuşla ilerler; herkes talebin nerede olduğunu görür.'},
        {icon:'📱',name:'Telefondan Kolay Kullanım',desc:'Alt menüden tek dokunuşla talep açma, QR okutma ve rapor. Eldivenle bile rahat kullanılır.'},
        {icon:'📷',name:'Fotoğrafla Takım Listesi',desc:'Takım Ekle bölümünden operasyon kartının fotosunu çekin — takımhane tezgah başında telefondan büyütüp okur. Foto otomatik küçültülür (yaklaşık 65 KB), talep başına en fazla 3 tane. Kartlarda 📷 işareti çıkar; arşive geçen taleplerin fotoları 90 gün sonra kendiliğinden silinir.',isNew:true},
        {icon:'🔓',name:'Oturum Açık Kalsın',desc:'Girişte "Bu cihazda oturumum açık kalsın" seçilirse çıkış yapana kadar oturum kapanmaz. Ekran kilidi süresi Ayarlar → Genel\'den ortak ve kişisel cihazlar için ayrı ayarlanır. Kaybolan telefon için Yetkiler\'den kişinin oturumları uzaktan kapatılır.',isNew:true},
        {icon:'👤',name:'Elle Kişi Ekleme',desc:'Ayarlar → Organizasyon → Kişi Ekle: sicil, ad, görev, bölüm ve PIN adım adım sorulur; Excel gerekmez. Bölüm/tezgah ve tutucu da aynı şekilde eklenir. Listede satıra dokunarak düzenlenir veya silinir.',isNew:true},
        {icon:'🔐',name:'Kişisel Şifre ve Güçlü Şirket Kodu',desc:'Herkes kendi şifresini belirler; Excel yüklemeleri bu şifreyi değiştirmez. Şifresini unutan için Sistem Yöneticisi tek kullanımlık geçici şifre üretir. Şirket kodu tahmin edilemez hâle geldi ve yöneticisi tarafından yenilenebiliyor. Kişisel mesajlar dışa aktarmaya girmez.',isNew:true},
        {icon:'💬',name:'Mesaj Merkezi',desc:'Tüm yazışmalar tek kutuda: 📋 Talepler sekmesinde her talebin yazışması, 👤 Kişiler sekmesinde yetkili kişilerle birebir mesajlaşma. Mesaja talep iliştirilebilir, okunduğunda ✓✓ görünür. 🔔 Bildirimler artık yalnız iş olaylarını gösterir.',isNew:true},
        {icon:'🔐',name:'Kişiye Özel Yetki',desc:'Sistem Yöneticisi her şeye erişir. Excel\'deki "Yönetici" rolü talepleri görmeyi sağlar ama ayar yetkisi vermez. Ayarlar → Yetkiler sekmesinde kişinin adına dokunup işlemleri tek tek açıp kapatabilirsiniz; 👑 Tam Yetki yalnızca admin hesabından verilir. Yetkiler sunucuda da denetlenir.',isNew:true},
        {icon:'📢',name:'Duyuru Panosu',desc:'Sistem yöneticisi duyuru yayınlar: Bilgi, Önemli veya Acil; herkese, bir role ya da tek bir bölüme. Acil duyurular telefona bildirim olarak da düşer ve okunana kadar ekranın üstünde kalır. Yönetici kimin okuduğunu görür, okumayanlara tek dokunuşla hatırlatma gönderir.',isNew:true},
        {icon:'📲',name:'Ekran Kapalıyken Anında Bildirim',desc:'Bildirimler yüksek öncelikle gönderiliyor; telefon ekranı kapalı veya uyku modundayken de WhatsApp gibi anında düşüyor. Abonelik her açılışta yenileniyor, 15 dakika kilidinden veya çıkıştan sonra da bildirim gelmeye devam ediyor.',isNew:true},
        {icon:'🧹',name:'Çoğalan Kayıtlar Temizlendi',desc:'Aynı talebin birden çok kopyaya çoğalması ve bildirimlerde aynı mesajın üst üste görünmesi giderildi. Mevcut kopyalar ilk açılışta otomatik birleştiriliyor; mesaj, fotoğraf ve eskalasyon kayıtları kaybolmuyor.',isNew:true},
        {icon:'🔢',name:'Aynı Anda Açılan Talepler Kaybolmuyor',desc:'İki kişi aynı saniyede talep açtığında ikisi aynı numarayı alabiliyor ve biri sessizce siliniyordu. Artık her talep kalıcı kimliğiyle eşleşiyor; numara çakışırsa sonra açılana yeni numara veriliyor ve kullanıcıya bildiriliyor.',isNew:true},
        {icon:'🛡',name:'Aşama Geri Düşmüyor',desc:'Teslim edilmiş ya da hazırlanmakta olan bir talebin kendiliğinden "Talep Açıldı"ya dönmesi giderildi. Çevrimdışı kalmış veya saati şaşmış bir cihaz eşitlendiğinde artık ileri aşama korunuyor; geri gidiş yalnızca elle geri alma, teslim reddi ve iptalde kabul ediliyor.',isNew:true},
        {icon:'🔒',name:'Talep Kimliği Kalıcı',desc:'Her talebe artık asla tekrarlanmayan bir kimlik veriliyor. Silinen bir talep numarası yeniden kullanıldığında yeni talebin eski silme kaydına takılıp birkaç saniye sonra kaybolması tamamen giderildi — cihaz saati geri kalsa bile talep yaşıyor.',isNew:true},
        {icon:'💬',name:'Zilde Sohbet Görünümü',desc:'Zil artık yalnızca insanların yazdığı mesajları gösteriyor — otomatik eskalasyon kayıtları rozet üretmiyor, talep detayında kalıyor. Talebe dokununca yazışma karşılıklı balonlar hâlinde açılıyor ve talebi açmadan doğrudan cevap yazılabiliyor.',isNew:true},
        {icon:'↩',name:'Geri Alma Kalıcı',desc:'Yanlışlıkla teslim edildi işaretlenen talep “← Geri” ile geri alındığında kalıcı olarak geri döner — birkaç saniye sonra kendiliğinden teslim edildiye dönmüyor. Teslim teyidi de temizlenir; sonradan tekrar ilerletirsen o da korunur.',isNew:true},
        {icon:'👷',name:'Üretim Mühendisi Rolü',desc:'Şablonda Rol sütununa “Üretim Mühendisi” yazın. Üretim yetkileriyle çalışır; bölümündeki tezgahlara açılan talep, mesaj ve aşama bildirimleri ona da gider. Yetkilerde ayrı grup olarak toplu yetki verilir.',isNew:true},
        {icon:'📈',name:'Yeni Performans Ekranı',desc:'Genelden özele tek akış: özet kartlar (teslim edilen iş, hazırlanan takım, takım/iş, zamanında %, ort. süre, geciken) → günlük grafik → vardiya karşılaştırması → gün×vardiya tablosu → bölüm → tezgah → NC → takımhane personeli. Her başlıkta birim (adet, %, saat) yazar. Güne, vardiyaya veya bölüme dokununca tüm sayfa ona süzülür; her tablo Excel’e aktarılır.',isNew:true},
        {icon:'📆',name:'Performans: Günlük · Vardiya',desc:'Performans ekranında gün gün talep, teslim ve hazırlanan takım adedi; her gün için 1., 2., 3. vardiyada kaç teslim ve kaç takım yapıldığı ve geç kalan teslimler. Üstte vardiyaların dönem toplamı. Bölüm ve tezgah tablolarına Takım sütunu eklendi.',isNew:true},
        {icon:'💰',name:'OPEX Analiz Sekmesi',desc:'MYD OPEX analiz paneli artık uygulamanın içinde, ayrı bir sekmede. Yetkiye bağlıdır: başlangıçta yalnız Sistem Yöneticisi görür; Ayarlar → Yetkiler → "OPEX analiz ekranını görme" ile istediğiniz kişiye açılır.',isNew:true},
        {icon:'📧',name:'OEE Raporu E-postadan Otomatik',desc:'OEE → 📧 Otomatik yükleme: Duruş Takip raporunun geldiği e-posta kutusunu bir kez girin. Sunucu her 15 dakikada yeni rapor e-postasına bakar, Excel ekini kendisi yükler — elle yükleme gerekmez.',isNew:true},
        {icon:'🎨',name:'OEE Sade Renkler ve Dönem Etiketi',desc:'OEE grafikleri artık yumuşak tonlarda (göz yormaz). ⚙ Ayarlar → Grafik renkleri: Sade, Tek renk (lacivert) veya Klasik. Seçili tarih aralığı her kartın başlığında görünür; Excel çıktısının başında dönem ve süzgeç yazar.',isNew:true},
        {icon:'📊',name:'OEE Karşılaştırma ve Vardiya Analizi',desc:'OEE ekranına iki kart eklendi: bölüm (bölüm seçiliyse tezgah) karşılaştırma çubukları ve 3 vardiyanın OEE, Kullanılabilirlik, Performans, Kapasite ve duruş tablosu. Çubuğa dokununca detay, vardiyaya dokununca o vardiyaya süzülür; ikisi de Excel’e aktarılır.',isNew:true},
        {icon:'📋',name:'Açık Talep Kartı',desc:'Üretim ve NC ekranlarının üstünde artık Açık Talep kartı da var; dokununca yalnız açık talepler listelenir. İki ekranda aynı kartlar: Açık · Acil/Kritik · Hazırlanıyor · Beklemede · Boy Alma · Teslim.',isNew:true},
        {icon:'✅',name:'Teslimde Mühendise Teyit Bildirimi',desc:'Talep teslim edildiğinde o tezgahın bölümündeki Üretim Mühendisine “Teslim teyidi bekliyor” bildirimi gider; dokununca talep açılır ve onay verilir.',isNew:true},
        {icon:'↕',name:'Tablolarda Sıralama',desc:'Her tabloda sütun başlığına dokunun: büyükten küçüğe sıralanır, tekrar dokununca küçükten büyüğe.',isNew:true},
        {icon:'📤',name:'Performans Raporu',desc:'Performans ekranında tarih aralığı seçilir (elle veya 📅). Haftalık Rapor (PDF, e-posta, Outlook) Performans ekranının birebir görüntüsüdür; yalnız Takımhane personeli bölümü rapora girmez.',isNew:true},
        {icon:'🧰',name:'OPEX Ekipman Alımı',desc:'OPEX → Veri Merkezi → Ekipman Alımı: finans nesne dökümü yüklenir. Yalnız Talaşlı İmalat satırları ve USD çevrilmiş tutar alınır; TT ile başlayan ve yalnız rakam olan kodlar Tutucu, diğerleri Takım Gövdesi sayılır. Alış faturalarından ayrı tutulur; menüdeki Ekipman Alımı sayfasında toplam, tutucu / takım gövdesi ayrımı, aylık grafik, firma ve kalem tabloları görünür.',isNew:true},
        {icon:'💰',name:'OPEX Sekmesi Uygulamaya Uydu',desc:'OPEX ekranı artık kendi logo ve yan menüsünü göstermiyor; sayfaları OEE’deki gibi üstte kayar düğmeler. Renkler uygulamanın açık/koyu temasını izler. Panel 1 MB yerine ~0,35 MB, daha hızlı açılır.',isNew:true},
        {icon:'🎯',name:'Bölüme Özel OEE Hedefi',desc:'OEE → ⚙ Ayarlar → Bölüme özel hedef: her bölüm için OEE, Kullanılabilirlik, Performans ve Kapasite hedefi ayrı girilir. Renkler, şerit ve bölüm listesi o hedefe göre boyanır; boş bırakılan bölüm genel hedefi kullanır.',isNew:true},
        {icon:'📰',name:'OEE Kayan Şerit',desc:'OEE ekranının üstünde son günün değerleri bölüm bölüm akar: OEE (önceki güne göre ▲▼), Kullanılabilirlik, Performans, Kapasite — renkler hedefe göre. Dokununca durur; bölüm adına dokununca o bölüm açılır. Herkes kendi bölümlerini görür; sığarsa (bilgisayarda) sabit durur.',isNew:true},
        {icon:'📊',name:'Aylık Bölüm Özeti',desc:'OEE → 📤 Rapor → Aylık bölüm özeti: seçilen ay için önceki aya göre değişim, gün gün eğilim, en düşük 5 tezgah, en çok duruş ve vardiyalar. Toplantı sunumu için yatay sayfa olarak yazdırılır/PDF alınır.',isNew:true},
        {icon:'🔍',name:'Duruş Araması',desc:'OEE duruş nedenleri kartında arama: “arıza”, “ayar”, “malzeme” yazın — eşleşen nedenler, toplam süreleri ve tüm duruşlardaki payı görünür.',isNew:true},
        {icon:'📤',name:'OEE Raporu Gönder',desc:'OEE ekranında 📤 Rapor: bölüm veya tezgah seçip Excel indirin, yazdırın/PDF alın ya da e-postayla gönderin. Yönetici düzenli gönderim kurabilir (her gün dünkü, her hafta son 7 gün, her ay geçen ay).',isNew:true},
        {icon:'🏭',name:'OEE Sorumluluk Alanına Göre',desc:'Herkes OEE ekranında yalnız sorumlu olduğu bölümleri görür — talep ekranıyla aynı kural. Yönetici ve Sistem Yöneticisi tümünü görür.',isNew:true},
        {icon:'📅',name:'Tarih Elle Yazılabilir',desc:'OEE tarih aralığında tarihi gg.aa.yyyy biçiminde yazabilir ya da 📅 ile takvimden seçebilirsiniz; seçim sırasında ekran kapanmaz.',isNew:true},
        {icon:'🛡',name:'Ekran Kendiliğinden Kapanmaz',desc:'Arka plandaki otomatik yenileme, bir pencerede seçim yaparken veya bir alana yazarken ekranı artık yeniden çizmez — işiniz bitince güncellenir. Telefonda geri tuşu önce açık pencereyi, klavyeyi veya tarih seçiciyi kapatır; sekmeden atmaz.',isNew:true},
        {icon:'📈',name:'Yeni OEE Ekranı',desc:'Duruş Takip raporu (Tarih · Vardiya · Makine) tek seferde çok günlük yüklenir. OEE, Kullanılabilirlik, Performans ve Kapasite Kullanımı renkli kartlarda; her birinin kendi çizgi grafiği günlük, haftalık, aylık ya da istediğiniz tarih aralığında görülür. Talep takipten ayar adedi grafiği, ⚙ ayarlarda hedefler, her tablo ve grafik için Excel’e aktar. Çubuğa, bölüme veya tezgaha dokununca detaya inilir.',isNew:true},
        {icon:'🔢',name:'Teslimde Takım Adedi',desc:'Takımhane teslim ederken kaç takım hazırladığını girer; adet girilmeden teslim yapılamaz. Performansta kaç iş ve kaç takım teslim edildiği görünür. Performansa Son 24 Saat seçeneği eklendi.',isNew:true},
        {icon:'👁',name:'Okundu Her Cihazda',desc:'Telefonda okuduğunuz mesaj ve bildirimler bilgisayarda da okunmuş görünür — okundu bilgisi kişiye bağlı tutulur.',isNew:true},
        {icon:'🎛',name:'Tezgah Kartıyla Süzme',desc:'Bölüm takibinde tezgah kutuları tıklanabilir kart oldu — dokununca yalnızca o tezgahın talepleri listelenir. Kart rengi durumu söyler: geciken varsa kırmızı, beklemede varsa mor, açık talep varsa amber; geciken sayısı üzerinde rozet olarak durur.',isNew:true},
        {icon:'✅',name:'NC Mühendisliği de Teslim Alıyor',desc:'NC mühendisliği kendi açtığı talebi telefondan QR ile teslim alıp onaylayabiliyor. Takım listesi olmayan taleplerde onay ekranı da düzgün açılıyor — eksik alanı olan eski kayıtlar artık ekranı kilitlemiyor.',isNew:true},
        {icon:'⏱',name:'Eskalasyon Bir Kez Yazılır',desc:'Uzun bekleyen talep bulunduğu adımda yalnızca bir kez üst önceliğe çıkar. Aynı mesajın tekrar tekrar düşmesi giderildi — birkaç kişi aynı anda ekranda olsa da tek kayıt yazılır. Talep sonraki adıma geçtiğinde yeniden değerlendirilir.',isNew:true},
        {icon:'🔒',name:'Personel ve Tezgah Listesi Korunuyor',desc:'Liste artık kendi kendine değişmiyor. Örnek veri gerçek şirkete hiç yazılmıyor, demo sürüm hiçbir şeyi cihaza kaydetmiyor ve sunucu tanımadığı bir personel listesini kabul etmiyor. Excel yükleme ve ayar sıfırlama bilinçli işlem olduğu için normal çalışır.',isNew:true},
        {icon:'📦',name:'Onaylanan Teslim Doğrudan Arşivde',desc:'Üretim ve NC ekranında QR ile teslim onaylandığı an talep listeden çıkıp arşive geçer — ekranınızda bitmiş iş durmaz. Takımhane ekranında teslim kaydı 24 saat görünmeye devam eder.',isNew:true},
        {icon:'🛡',name:'Teslim Edilen İş Geri Dönmüyor',desc:'Cihaz saatleri birkaç dakika kaymışsa, teslim edilmiş bir talep eş zamanlı düzenlemede eski aşamasına dönebiliyordu. Eşitleme artık saate değil talebin geçmişine bakıyor: ileri giden aşama kazanır, geri gitme yalnızca teslim reddi veya iptalde kabul edilir. İki kişi aynı anda mesaj yazarsa hiçbiri kaybolmaz.',isNew:true},
        {icon:'✉',name:'Okunmamış Mesaj Rozeti',desc:'Yeni mesaj gelen kartta kırmızı ✉ rozeti çıkar, kart kenarı kızarır; okuduğunuzda soluk griye döner. Zil listesinde okuduğunuz mesajlar da kalır — geçmişe dönüp bakabilirsiniz.',isNew:true},
        {icon:'🛡',name:'Sertleştirilmiş Güvenlik',desc:'Hesap bazlı kilit (5 hatalı denemede 15 dk), API hız sınırı, çıkışta oturum anahtarının sunucuda iptali, HTTPS zorunluluğu ve istek boyutu sınırları. PIN’ler cihazlara hiç gönderilmez.',isNew:true},
        {icon:'🎯',name:'Bölümüne Göre Bildirim',desc:'Üretim ve NC personeli yalnızca Excel’de kendisine tanımlı bölümlerin bildirimlerini alır. Takımhane ve yönetici hepsini görür. Bölüm yazılmamışsa kısıtlama uygulanmaz.',isNew:true},
        {icon:'📅',name:'Teslim Tarihi Filtresi',desc:'Teslim edildi sütununda Bugün / Dün / Bu Hafta / Bu Ay hazır seçenekleri ve serbest tarih aralığı — iki tarih arasında ne teslim edildiğini görürsünüz.',isNew:true},
        {icon:'🔔',name:'Kişiye Özel Bildirim',desc:'Boy alma / balans ve teslim edildi bildirimleri yalnızca o talebi açan kişiye gider. Mesaj bildirimi de doğrudan muhatabına ulaşır — bölümdeki herkesin telefonu çalmaz.',isNew:true},
        {icon:'⚡',name:'Kart Üzerinden Doğrudan İşlem',desc:'Telefonda kart, o an ne gerekiyorsa onu gösterir: teslime hazırsa “QR Okut & Teslim Al”, gecikmişse “Mesaj” ve “Süre Sor”. Süre Sor tek dokunuşla takımhaneye hatırlatma gönderir.',isNew:true},
        {icon:'📷',name:'QR ile Teslim Onayı',desc:'Tezgah başında QR okutulur; takımlar doğru/hatalı işaretlenir, toplu onaylanır. Hatalı teslim geri döner.'},
        {icon:'⏱',name:'Geri Sayım & Otomatik Uyarı',desc:'Süre karttan geri sayar. Geciken talep kendiliğinden Acil, sonra Kritik seviyeye yükselir.'},
        {icon:'🔕',name:'Sade Güncelleme Bildirimleri',desc:'“Talep güncellendi” bildirimi artık yalnızca sizin açtığınız taleplerde çıkar. Bildirime dokunarak veya sağa kaydırarak kapatılır, ekranda en fazla 3 bildirim durur. Tamamen kapatmak için: bildirimdeki 🔕 düğmesi veya Ayarlar → Genel → Bildirimler.',isNew:true},
        {icon:'✎',name:'Talep Düzenleme — Bölüm İçinde',desc:'Üretim ve NC personeli kendi açtığı talebi ve aynı bölümdeki arkadaşının açtığı talebi düzenleyebilir/iptal edebilir. Başkası düzenlerse talep sahibine mesaj düşer. Düzenle’ye basınca form ekranın önünde pencere olarak açılır — sayfayı kaydırmaya gerek yok; × veya Esc ile kapanır.',isNew:true},
        {icon:'☑',name:'Raporlarda Toplu İşlem',desc:'Raporlar ekranında satırları seçip toplu işlem: teslimi onayla, onay hatırlat, beklemeden çıkar, iptali geri al, toplu mesaj, seçilenleri Excel. Yetkiyi Sistem Yöneticisi verir (Ayarlar → Yetkiler → 📑).',isNew:true},
        {icon:'🧩',name:'Üretim ve NC Aynı Talep Formu',desc:'NC Mühendislik sekmesindeki talep girişi Üretim ile tamamen aynı: aparat, tarih/saat, Elle Ekle / Excel’den Yükle, fotoğraf, ölçüm ve fikstür. NC’nin takım çakışma uyarısı korunur.',isNew:true},
        {icon:'🖨',name:'Takım Listesi Yazdır — Her İki Sekmede',desc:'Talep formunun altındaki 🖨 düğmesiyle takım listesi (bileşenleri ve ✓ kutusuyla) Üretim ve NC sekmelerinden yazdırılır.',isNew:true},
        {icon:'🔎',name:'Okunaklı Takım Kutuları',desc:'Her takım ayrı bir kart: takım adı tam genişlikte, altında tutucu / tutucu boyu / çıkan boy. Fareyi kutunun üstüne getirince yazının tamamı görünür.',isNew:true},
        {icon:'💎',name:'Tutucu · Takım · Uç Ayrı Kutucuklarda',desc:'Operasyon kartında bir takım tutucu + takım + uç (insert) olarak verilmişse her bileşen ayrı renkli kutucukta gösterilir; takımhane talep detayında ve çıktıda üçünü ayrı ayrı görür.',isNew:true},
        {icon:'📑',name:'Raporlar — Takip Raporları',desc:'24 Saat Raporu yanındaki Raporlar düğmesiyle: teslim edilip onay verilmeyen işler, geç teslimler, beklemedekiler, reddedilen teslimler ve iptaller. Tarih filtresi, satırdan talebe geçiş, tek tek veya hepsi birlikte Excel.',isNew:true},
        {icon:'📋',name:'24 Saat Raporu — Tarih Filtresi',desc:'Takımhaneye 24 saatten kısa süre önce verilen talepler. Bugün / 7 gün / 30 gün düğmeleri veya kendi tarih aralığınızla süzün, Excel olarak alın.',isNew:true},
        {icon:'🚨',name:'Kısa Süreli Talep Otomatik Acil',desc:'Gerekli zamana 24 saatten az kaldıysa talep kendiliğinden Acil önceliğe geçer — elle işaretlemeye gerek yok.',isNew:true},
        {icon:'🏭',name:'Birden Çok Bölüm Sorumluluğu',desc:'Excel’de aynı sicili birkaç satıra farklı bölümlerle yazın — kişi hepsini birlikte görür, hepsine talep açar, hepsinin bildirimini alır. Ayarlarda bölümleri “Küçük 4x + Küçük 3x” şeklinde görürsünüz.',isNew:true},
        {icon:'☁️',name:'Tüm Cihazlar Aynı Anda',desc:'Biri talep açtığında diğer bilgisayar ve telefonlarda anında görünür. İnternet kesilse de çalışır, bağlanınca eşitler.'},
        {icon:'📊',name:'Performans Raporları',desc:'Zamanında teslim oranı, hazırlık süreleri, tezgah ve bölüm performansı. Excel, PDF veya e-posta. (Plus)'},
        {icon:'📦',name:'Envanter & Barkod',desc:'Takım stoğu, kritik seviye uyarısı, barkod etiketi basma ve kamerayla hızlı giriş-çıkış. (Pro)'},
        {icon:'⚙',name:'Excel ile Toplu Yükleme',desc:'Operasyon kartı Excel dosyası yüklenir, takım listesi otomatik okunur. Personel ve tezgah listesi de Excel’den gelir.'},
        {icon:'🗃️',name:'Otomatik Arşiv & Yedek',desc:'Tamamlanan talep 24 saat sonra arşive geçer, ekran temiz kalır. Her gün otomatik yedek alınır.'},
        {icon:'🏢',name:'Her Şirket Kendi Alanında',desc:'Şirket kodu ile giriş yapılır; veriler ve logo şirkete özeldir, başka şirket göremez.'},
        {icon:'📅',name:'Tarihler Gün.Ay.Yıl',desc:'Tüm tarih kutuları gg.aa.yyyy biçiminde — elle yazabilir ya da takvim düğmesinden seçebilirsiniz.',isNew:true},
        {icon:'🌐',name:'Türkçe / İngilizce · Açık-Koyu Tema',desc:'Dil ve tema tek dokunuşla değişir, tercihiniz kaydedilir.'}
      ],
      tech:[
        {icon:'🖥',name:'Tek Dosya',desc:'takimhane.html — Chrome/Edge ile aç. Kurulum gerekmez.'},
        {icon:'🌐',name:'Şirket Sunucusu',desc:'node server.js · Port 3000 · Tüm cihazlar bağlanır.'},
        {icon:'📲',name:'Android / PWA',desc:'"Ana Ekrana Ekle" ile telefonda uygulama gibi açılır.'},
        {icon:'💾',name:'Otomatik Yedek',desc:'Sunucu modunda günlük JSON yedek, 60 gün saklanır.'},
        {icon:'🌐',name:'Türkçe / İngilizce',desc:'TR/EN düğmesiyle tüm arayüz dili anında değişir.'},
        {icon:'🎨',name:'Açık / Koyu Tema',desc:'☀️/🌙 düğmesiyle tema değiştirilir, tercih kaydedilir.'}
      ],
      credit:'Sistem & Tasarım: Erhan Meydan'
    },
    en:{
      desc:'A production management application that digitizes tool requests during CNC machining center setups, offering role-based workflow and NC engineering integration.',
      pdf:'🖨 Full Brochure · Print PDF',
      secRoles:'User Roles & Permissions', secFlow:'Request Workflow',
      secFeats:'Key Features', secTech:'Technical Infrastructure',
      roles:[
        {icon:'👷',title:'Production',sub:'Operator / Machine Operator',cl:'',
          items:['Creates requests for their own department (6-digit work order)','Sets priority: Normal / Urgent / Critical','Can edit the request later (↻ Edit)','Verifies and approves received tools','Confirmed deliveries auto-hide from open list']},
        {icon:'⚙',title:'NC Engineer',sub:'CNC / CAM Engineer',cl:'nc',
          items:['Loads operation card Excel file (each sheet = one operation)','HMS codes auto-parsed, select operation from picker','Set required delivery date/time in the form','On conflicting HMS codes: Include / Exclude / Cancel','Confirmed NC requests auto-hide from open list']},
        {icon:'🔧',title:'Tool Room',sub:'Toolmaker / Preparation',cl:'',
          items:['Views all open requests on kanban (Production + NC)','NC requests distinguished by teal card — source filter available','Marks ERP stock issues, enters voucher number','Puts on hold ⏸ if stock missing, resumes ▶ when available','Advances through 5 stages → delivers to machine']},
        {icon:'🛡',title:'Manager',sub:'Production Manager / Admin',cl:'admin',
          items:['All tabs, all requests (Production + NC)','KPI — Weekly PDF / Outlook EML / auto email report','Requester shown per department in reports','SMTP settings, auto send on chosen day/time','Define departments/machines/personnel via Excel']}
      ],
      flow:[
        {n:'1',name:'Create\nRequest',who:'Production / NC'},
        {n:'2',name:'Tool\nCollection',who:'Tool Room'},
        {n:'3',name:'Job\nPrep',who:'Tool Room'},
        {n:'4',name:'Ready for\nDelivery',who:'Tool Room'},
        {n:'5',name:'Deliver to\nMachine',who:'Tool Room'},
        {n:'✓',name:'Delivery\nConfirm',who:'Operator',check:true}
      ],
      feats:[
        {icon:'👥',name:'Role-based Report Subscriptions',desc:'Settings → E-mail → Role-based subscriptions: each person gets their own department\'s report (e.g. the 5-axis lead gets only 5-axis Performance + OEE every morning, management gets the whole plant every Monday). Own recipients, department, frequency and time per row; ▶ Send to try now; one-click drafts per department; send history.',isNew:true},
        {icon:'📊',name:'OEE Report Like the Screen + PDF',desc:'The OEE report is now built on the server: target-coloured cards with change vs. previous period, daily OEE chart, shifts, department/machine table and top downtimes, with a PDF attached and a “PDF download” button. Scheduled OEE reports use it too.',isNew:true},
        {icon:'📅',name:'Performance: Calendar and Report Fix',desc:'Date boxes on the Performance screen open the calendar directly; reports for the chosen range send correctly, with report type, auto-filled recipients and PDF download.',isNew:true},
        {icon:'📄',name:'Report E-mail with PDF, Clean in Outlook',desc:'The report e-mail now looks like the app in Outlook too: cards, daily chart, shift comparison and tables, with the same report attached as a PDF. Automatic sending: daily (yesterday), weekly (last 7 days) or monthly (last month), in Turkey time; each report type goes to its own recipients.',isNew:true},
        {icon:'📧',name:'Reports Are Sent by E-mail',desc:'Settings → E-mail: enter recipients (General, Production, NC), reply-to address and the weekly report day/time; use "Send test e-mail" to try it. The Send button in the report menu, the weekly report and scheduled OEE reports now really go out — in Turkey time. Each company uses its own sender account (Gmail, Yandex or company mail); the password is stored encrypted on the server.',isNew:true},
        {icon:'🟥',name:'Cancelled Jobs Strip (Phone)',desc:'On the phone home screen, below the late-jobs strip, a red "❌ N jobs cancelled" strip. Tap it to open the last 7 days of cancellations: who, when, why and at which stage. Older ones are in the Archive.',isNew:true},
        {icon:'❌',name:'Cancelled Jobs Visible to the Toolroom',desc:'A cancelled job no longer disappears silently. On desktop it stays red in its column on the Toolroom board for 24 hours (who, when, why, at which stage). On phones, cancelled jobs whose preparation had started appear at the top with a "Stop preparation" warning, and the last 7 days are listed below. The Archive has a new Status filter: Delivered / Cancelled / All — the Excel export includes cancellation details.',isNew:true},
        {icon:'🍱',name:'New Phone Layout (Bento)',desc:'On the phone the summary is now a grid panel with a 7-day mini chart. Each card starts with a coloured status header and shows a 1-5 step indicator; all data and buttons are unchanged.',isNew:true},
        {icon:'🔄',name:'Five Stages, Request to Delivery',desc:'A request is opened, the toolcrib prepares it, the machine receives it. One tap moves each stage; everyone sees where a request stands.'},
        {icon:'📱',name:'Built for the Shop Floor Phone',desc:'Bottom bar gives one-tap access to new requests, QR scanning and reports — usable with gloves on.'},
        {icon:'📷',name:'Photograph the Tool List',desc:'Snap the operation card from the Add Tool section — the toolcrib can zoom in on it at the machine. Photos are shrunk automatically (around 65 KB), up to three per request. Cards show a 📷 marker, and photos of archived requests are removed after 90 days.',isNew:true},
        {icon:'💬',name:'Message Centre',desc:'All conversations in one box: request threads under 📋 Requests and one-to-one chats with permitted people under 👤 People. Attach a request to a message; ✓✓ shows when it is read. 🔔 Notifications now show work events only.',isNew:true},
        {icon:'🔐',name:'Per-Person Permissions',desc:'The system admin keeps full access. In Settings → Permissions, tap a person to switch individual actions on or off — Excel import, export, logo, e-mail, audit log — or apply the ready "Toolcrib Lead" preset. Permissions are enforced on the server too.',isNew:true},
        {icon:'📢',name:'Announcement Board',desc:'The system admin publishes announcements — Info, Important or Urgent — to everyone, a role or a single department. Urgent ones also arrive as phone notifications and stay on top of the screen until read. The admin sees who has read each one and can remind the rest in one tap.',isNew:true},
        {icon:'📲',name:'Instant Alerts With Screen Off',desc:'Notifications are sent at high priority, so they arrive instantly even when the phone screen is off or asleep — just like WhatsApp. The subscription renews on every launch and keeps working after the 15-minute lock or sign-out.',isNew:true},
        {icon:'🧹',name:'Duplicate Records Cleaned Up',desc:'Requests multiplying into many copies and the same message repeating in notifications are fixed. Existing copies are merged automatically on first load; messages, photos and escalation records are preserved.',isNew:true},
        {icon:'🔢',name:'Simultaneous Requests No Longer Lost',desc:'When two people opened a request in the same moment, both could get the same number and one was silently dropped. Each request now matches on its permanent identity; on a clash the later one is renumbered and its owner is told.',isNew:true},
        {icon:'🛡',name:'Stages Never Slip Back',desc:'A delivered or in-progress request can no longer fall back to "Request Opened" on its own. When a device that was offline or has a skewed clock syncs, the more advanced stage now wins; going backwards is accepted only for manual undo, delivery rejection and cancellation.',isNew:true},
        {icon:'🔒',name:'Permanent Request Identity',desc:'Every request now carries an identifier that is never reused. A new request can no longer be caught by the deletion record of a recycled number and vanish after a few seconds — it survives even when a device clock runs behind.',isNew:true},
        {icon:'💬',name:'Conversation View in the Bell',desc:'The bell now shows only messages written by people — automatic escalation entries no longer raise the badge and stay in the request detail. Tap a request and the exchange opens as chat bubbles, with a reply box so you never have to open the request.',isNew:true},
        {icon:'↩',name:'Undo That Sticks',desc:'A request marked delivered by mistake stays reverted when you press “← Back” — it no longer flips itself to delivered a few seconds later. The delivery confirmation is cleared too, and if you advance it again that decision holds.',isNew:true},
        {icon:'🎛',name:'Filter by Machine Card',desc:'Machine boxes in department tracking are now tappable cards — tap one and only that machine\'s requests are listed. The card colour tells the story: red when something is late, purple when held, amber when open; the late count sits on it as a badge.',isNew:true},
        {icon:'✅',name:'NC Engineering Can Receive Too',desc:'NC engineering can now confirm delivery of its own requests by QR from the phone. The confirmation screen also opens correctly for requests with no tool list — older records with missing fields no longer block it.',isNew:true},
        {icon:'⏱',name:'Escalation Logged Once',desc:'A long-waiting request is promoted one priority level at most per stage. Repeated escalation messages are gone — even with several people on screen at once, only one entry is written. The request is reassessed when it moves to the next stage.',isNew:true},
        {icon:'🔒',name:'Staff and Machine Lists Stay Put',desc:'Lists no longer change on their own. Sample data is never written into a real company, the demo version stores nothing on the device, and the server rejects a staff list it does not recognise. Excel uploads and settings resets are deliberate actions, so they still work normally.',isNew:true},
        {icon:'📦',name:'Confirmed Deliveries Go Straight to Archive',desc:'On the Production and NC screens a request leaves the list the moment delivery is confirmed by QR — finished work no longer sits on your screen. The Toolcrib screen keeps the delivery record visible for 24 hours.',isNew:true},
        {icon:'🛡',name:'Delivered Work Stays Delivered',desc:'When device clocks drifted a few minutes apart, a delivered request could revert to an earlier stage during concurrent edits. Sync now follows the request history rather than the clock: forward progress wins and a step back is accepted only for a delivery rejection or cancellation. Messages written simultaneously by two people are no longer lost.',isNew:true},
        {icon:'✉',name:'Unread Message Badge',desc:'A red ✉ badge marks cards with new messages and the card border turns red; once read it fades to grey. Read messages stay in the bell list so you can look back.',isNew:true},
        {icon:'🛡',name:'Hardened Security',desc:'Per-account lockout (15 min after 5 failed attempts), API rate limiting, server-side session revocation on logout, enforced HTTPS and request size limits. PINs are never sent to devices.',isNew:true},
        {icon:'🎯',name:'Department-Scoped Notifications',desc:'Production and NC staff only receive notifications for the departments assigned to them in Excel. Toolcrib and managers see everything. No department set means no restriction.',isNew:true},
        {icon:'📅',name:'Delivery Date Filter',desc:'Today / Yesterday / This Week / This Month presets plus a free date range on the delivered column — see exactly what was handed over between any two dates.',isNew:true},
        {icon:'🔔',name:'Notifications Only to the Requester',desc:'Ready-for-delivery and delivered notifications reach only the person who raised the request, and messages reach only their counterpart — no more department-wide alerts.',isNew:true},
        {icon:'⚡',name:'Act Straight From the Card',desc:'On the phone each card shows what it needs next: “Scan QR & Receive” when ready, “Message” and “Ask ETA” when late. Ask ETA sends the toolcrib a reminder in one tap.',isNew:true},
        {icon:'📷',name:'QR Delivery Confirmation',desc:'Scan the QR at the machine; mark tools correct or faulty and confirm in bulk. Faulty deliveries return automatically.'},
        {icon:'⏱',name:'Countdown & Auto-Escalation',desc:'Each card counts down. Late requests escalate on their own to Urgent, then Critical.'},
        {icon:'📋',name:'24-Hour Report — Date Filter',desc:'Requests raised less than 24 hours before they are needed. Filter by today, 7 days, 30 days or your own range, then export to Excel.',isNew:true},
        {icon:'🚨',name:'Short-Notice Auto-Escalation',desc:'If less than 24 hours remain until the required time, the request becomes Urgent on its own — no manual flagging.',isNew:true},
        {icon:'🏭',name:'Multiple Department Ownership',desc:'List the same employee number on several Excel rows with different departments — that person sees all of them, raises requests for all of them and receives every notification.',isNew:true},
        {icon:'☁️',name:'Every Device in Sync',desc:'A request opened on one device appears instantly on all others. Works offline and syncs when reconnected.'},
        {icon:'📊',name:'Performance Reports',desc:'On-time delivery rate, preparation times, machine and department performance. Excel, PDF or e-mail. (Plus)'},
        {icon:'📦',name:'Inventory & Barcode',desc:'Tool stock, low-stock alerts, printable barcode labels and fast camera check-in/out. (Pro)'},
        {icon:'⚙',name:'Bulk Import from Excel',desc:'Upload an operation-card workbook and the tool list is read automatically. Staff and machine lists import the same way.'},
        {icon:'🗃️',name:'Auto Archive & Backup',desc:'Completed requests move to the archive after 24 hours, keeping screens clean. Backups run daily.'},
        {icon:'🏢',name:'Each Company, Its Own Space',desc:'Sign in with a company code; data and branding stay isolated from every other company.'},
        {icon:'📅',name:'Day.Month.Year Dates',desc:'Every date box uses dd.mm.yyyy — type it by hand or pick it from the calendar button.',isNew:true},
        {icon:'🌐',name:'Turkish / English · Light-Dark Theme',desc:'Switch language and theme with one tap; your choice is remembered.'}
      ],
      tech:[
        {icon:'🖥',name:'Single File',desc:'takimhane.html — open with Chrome/Edge. No installation needed.'},
        {icon:'🌐',name:'Company Server',desc:'node server.js · Port 3000 · All devices connect.'},
        {icon:'📲',name:'Android / PWA',desc:'Install via "Add to Home Screen" — works like a native app.'},
        {icon:'💾',name:'Auto Backup',desc:'Daily JSON backup in server mode, stored for 60 days.'},
        {icon:'🌐',name:'Turkish / English',desc:'TR/EN button switches the entire UI language instantly.'},
        {icon:'🎨',name:'Light / Dark Theme',desc:'☀️/🌙 toggles the theme, preference is saved.'}
      ],
      credit:'System & Design: Erhan Meydan'
    }
  };
  const g=G[lang]||G.tr; const E=s=>esc(s);
  const roles=g.roles.map(r=>`<div class="role-guide-card ${r.cl}">
    <div class="rg-head"><div class="rg-icon" style="background:rgba(99,102,241,.12);color:#6366f1">${r.icon}</div>
      <div><div class="rg-title">${E(r.title)}</div><div class="rg-sub">${E(r.sub)}</div></div></div>
    <ul class="rg-list">${r.items.map(i=>`<li>${E(i)}</li>`).join('')}</ul></div>`).join('');
  const flow=g.flow.map((s,i)=>`${i>0?'<div class="gf-arr"></div>':''}<div class="gf-step">
    <div class="gf-num${s.check?'':' done'}"${s.check?' style="border-color:var(--green);color:var(--green)"':''}>${s.n}</div>
    <div class="gf-name">${s.name.replace('\n','<br>')}</div><div class="gf-who">${E(s.who)}</div></div>`).join('');
  const feats=g.feats.map(f=>`<div class="gf-feat"><span class="gf-feat-icon">${f.icon}</span>
    <div class="gf-feat-name">${E(f.name)}${f.isNew?` <span style="font-size:9px;font-weight:700;letter-spacing:.5px;background:var(--amber,#ffb020);color:#10141b;padding:2px 6px;border-radius:5px;vertical-align:middle">${lang==='en'?'NEW':'YENİ'}</span>`:''}</div><div class="gf-feat-desc">${E(f.desc)}</div></div>`).join('');
  const tech=g.tech.map(t=>`<div class="g-tech"><div class="g-tech-icon">${t.icon}</div>
    <div class="g-tech-name">${E(t.name)}</div><div class="g-tech-desc">${E(t.desc)}</div></div>`).join('');
  const ayarlarData=(lang==='en')?[
    {icon:'🎨',name:'Brand / Logo',desc:'Upload your own company logo — shown in the header and reports on all devices.'},
    {icon:'📊',name:'Excel Setup',desc:'Define departments, machines, holders and personnel from one Excel template — bulk import.'},
    {icon:'👥',name:'Personnel & PIN',desc:'Add staff with role (Production / NC / Tool Room / Manager), department and login PIN.'},
    {icon:'✉️',name:'Email Reports',desc:'Configure SMTP and recipients; weekly KPI report sent automatically on a chosen day & time.'},
    {icon:'💾',name:'Backup & Restore',desc:'Download all data (requests + settings) as one JSON file; restore by merging the newest records.'},
    {icon:'🏭',name:'Machines & Holders',desc:'Maintain the department/machine tree and the holder catalogue used across the request forms.'}
  ]:[
    {icon:'🎨',name:'Marka / Logo',desc:'Kendi firma logonuzu yükleyin — başlıkta ve raporlarda tüm cihazlarda görünür.'},
    {icon:'📊',name:'Excel ile Kurulum',desc:'Bölüm, tezgah, tutucu ve personeli tek Excel şablonundan tanımlayın — toplu içe aktarım.'},
    {icon:'👥',name:'Personel & PIN',desc:'Rol (Üretim / NC / Takımhane / Yönetici), bölüm ve giriş PIN’i ile personel ekleyin.'},
    {icon:'✉️',name:'E-posta Raporları',desc:'SMTP ve alıcıları ayarlayın; haftalık KPI raporu seçtiğiniz gün ve saatte otomatik gider.'},
    {icon:'💾',name:'Yedekle & Geri Yükle',desc:'Tüm veriyi (talep + ayarlar) tek JSON olarak indirin; geri yüklemede en güncel kayıt korunur.'},
    {icon:'🏭',name:'Tezgah & Tutucu',desc:'Bölüm/tezgah ağacını ve talep formlarında kullanılan tutucu kataloğunu yönetin.'}
  ];
  const ayarlar=ayarlarData.map(a=>`<div class="gf-feat"><span class="gf-feat-icon">${a.icon}</span>
    <div class="gf-feat-name">${E(a.name)}</div><div class="gf-feat-desc">${E(a.desc)}</div></div>`).join('');
  document.getElementById('yardimContent').innerHTML=`
    <div class="guide-hero">
      <div class="guide-hero-left">
        <h1>ℹ️ ${lang==='en'?'About':'Uygulama Hakkında'}</h1>
        <p>${E(g.desc)}</p>
      </div>
      <div class="guide-hero-btns">
        <div style="font-size:12px;color:rgba(255,255,255,.6) !important;font-weight:600;text-transform:uppercase;letter-spacing:.6px">${lang==='en'?'Catalog · PDF':'Katalog · PDF Al'}</div>
        <button class="guide-pdf-btn" style="color:#10141b !important" onclick="openKatalog('tr')">🇹🇷 Türkçe</button>
        <button class="guide-pdf-btn" style="background:#fff;color:#10141b !important" onclick="openKatalog('en')">🇬🇧 English</button>
        <button class="guide-pdf-btn" style="background:transparent;border:1px solid rgba(255,255,255,.45);color:#fff !important" onclick="openLegal('kvkk')">⚖ ${lang==='en'?'Legal & Privacy':'Yasal & KVKK'}</button>
      </div>
    </div>
    <div class="guide-sec"><div class="guide-sec-title">${E(g.secRoles)}</div>
      <div class="role-guide-grid">${roles}</div></div>
    <div class="guide-sec"><div class="guide-sec-title">${E(g.secFlow)}</div>
      <div class="guide-flow">${flow}</div></div>
    <div class="guide-sec">
      <div class="guide-sec-title">${lang==='en'?'Priority Levels':'Öncelik Seviyeleri'}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;margin-bottom:0">
        <div style="background:var(--panel);border:1px solid var(--line2);border-left:4px solid #6b7280;border-radius:10px;padding:14px 16px">
          <div style="font-size:13px;font-weight:700;color:var(--ink);margin-bottom:6px">${lang==='en'?'Normal':'Normal'}</div>
          <div style="font-size:12px;color:var(--ink-dim);line-height:1.6">${lang==='en'?'Routine setup change, planned, known in advance. Some waiting is acceptable.':'Rutin setup değişimi, planlanmış, önceden bilinen talep. Beklemesi kabul edilebilir.'}</div>
        </div>
        <div style="background:var(--panel);border:1px solid var(--line2);border-left:4px solid #f59e0b;border-radius:10px;padding:14px 16px">
          <div style="font-size:13px;font-weight:700;color:#d97706;margin-bottom:6px">${lang==='en'?'Urgent':'Acil'}</div>
          <div style="font-size:12px;color:var(--ink-dim);line-height:1.6">${lang==='en'?'Machine stopped or about to stop. Delay will disrupt production. Fast response needed.':'Tezgah durdu ya da durmak üzere. Setup gecikirse üretim aksıyor. Hızlı müdahale gerekiyor.'}</div>
        </div>
        <div style="background:var(--panel);border:1px solid var(--line2);border-left:4px solid #ef4444;border-radius:10px;padding:14px 16px">
          <div style="font-size:13px;font-weight:700;color:#ef4444;margin-bottom:6px">${lang==='en'?'Critical':'Kritik'}</div>
          <div style="font-size:12px;color:var(--ink-dim);line-height:1.6">${lang==='en'?'Machine is down now. Every minute is a loss. Customer delivery at risk. Immediate action.':'Tezgah şu an duruyor, her dakika kayıp. Hat veya müşteri teslimatı etkileniyor. Anında müdahale.'}</div>
        </div>
      </div>
    </div>
    <div class="guide-sec"><div class="guide-sec-title">${E(g.secFeats)}</div>
      <div class="guide-feat-grid">${feats}</div></div>
    <div class="guide-sec"><div class="guide-sec-title">${lang==='en'?'⚙ What You Can Do in Settings':'⚙ Ayarlar ile Neler Yapabilirsiniz'}</div>
      <div class="guide-feat-grid">${ayarlar}</div></div>
    <div class="guide-sec"><div class="guide-sec-title">${E(g.secTech)}</div>
      <div class="guide-tech-grid">${tech}</div></div>
    <div class="guide-footer">MYD Takımhane Talep & Takip Sistemi · MYD<br>
      <b>${E(g.credit)}</b></div>`;
}
/* Son 7 günde açılan talep sayısı — Bento özetinin büyük kutusunda */
function bentoSpark(){
  try{
    var list=(typeof visibleReqs==='function'?visibleReqs():store.reqs)||[];
    var d0=new Date(); d0.setHours(0,0,0,0); var day=86400000, c=[0,0,0,0,0,0,0];
    list.forEach(function(r){ var t=r.createdAt||0; var k=Math.floor((t-(d0.getTime()-6*day))/day); if(k>=0&&k<7) c[k]++; });
    var mx=Math.max.apply(null,c)||1;
    var html='<div class="bspark" title="Son 7 gün açılan talep">'+c.map(function(n){ return '<i style="height:'+Math.max(2,Math.round(n/mx*20))+'px"></i>'; }).join('')+'</div>';
    ['statsU','statsNC','statsT'].forEach(function(id){ var el=document.getElementById(id); var f=el&&el.firstElementChild;
      if(f && !f.querySelector('.bspark')) f.insertAdjacentHTML('beforeend', html); });
  }catch(e){}
}

/* ═══ MOBİL v4: Ana ekran özeti + menü tercihleri ═══ */
function v4Sets(){
  var all=(typeof visibleReqs==='function'?visibleReqs():store.reqs)||[];
  var open=all.filter(function(r){ return (r.stage||0)<4 && !isIptal(r); });
  var d0=new Date(); d0.setHours(0,0,0,0); var t0=d0.getTime(), n0=Date.now();
  var dts=function(r){ return (typeof deliveredTs==='function')?deliveredTs(r):0; };
  var pr={Kritik:0,Acil:1,Normal:2};
  var byNeed=function(x,y){ return ((pr[x.oncelik]||2)-(pr[y.oncelik]||2)) || (new Date(x.gerekliZaman||8.64e15)-new Date(y.gerekliZaman||8.64e15)); };
  return {
    open: open.slice().sort(byNeed),
    acil: open.filter(function(r){ return r.oncelik==='Acil'||r.oncelik==='Kritik'; }).sort(byNeed),
    today: all.filter(function(r){ return (r.stage||0)>=4 && dts(r)>=t0; }).sort(function(x,y){ return dts(y)-dts(x); }),
    avg: all.filter(function(r){ var t=dts(r); return (r.stage||0)>=4 && t && r.createdAt && n0-t<30*86400000 && t>r.createdAt; }).sort(function(x,y){ return dts(y)-dts(x); }),
    held: open.filter(isHeld).sort(function(x,y){ return ((x.hold&&x.hold.ts)||0)-((y.hold&&y.hold.ts)||0); }),
    late: open.filter(function(r){ return isLate(r)&&!isHeld(r); }).sort(function(x,y){ return new Date(x.gerekliZaman||0)-new Date(y.gerekliZaman||0); }),
    iptal: all.filter(function(r){ return isIptal(r) && n0-((r.iptal&&r.iptal.ts)||0)<7*86400000; }).sort(function(x,y){ return ((y.iptal&&y.iptal.ts)||0)-((x.iptal&&x.iptal.ts)||0); })
  };
}
function renderMobDash(){
  try{
    var el=document.getElementById('mobDash'); if(!el) return;
    var show=window.innerWidth<=600 && !!currentUser && ['uretim','nc','takimhane'].indexOf(role)>=0;
    el.style.display=show?'block':'none';
    document.body.classList.toggle('v4dash-on',show);
    if(!show) return;
    var S=v4Sets(), open=S.open;
    var sum=0; S.avg.forEach(function(r){ sum+=deliveredTs(r)-r.createdAt; });
    var n=S.avg.length, ort=n?(sum/n/3600000):0, ortTxt=n?(ort<10?ort.toFixed(1).replace('.',','):Math.round(ort)):'—';
    var c=[0,0,0,0]; open.forEach(function(r){ c[Math.max(0,Math.min(3,r.stage||0))]++; });
    var tot=c[0]+c[1]+c[2]+c[3], CL=['#4ea3ff','#ffb020','#a78bfa','#22c2a6'], LB=['Talep Açıldı','ERP Çıkışı','Takım Bağlama','Boy Alma / Balans'];
    var off=0, arcs='';
    if(tot) c.forEach(function(v,k){ if(!v) return; var p=v/tot*100; arcs+='<circle cx="21" cy="21" r="15.9" fill="none" stroke="'+CL[k]+'" stroke-width="5" stroke-dasharray="'+p.toFixed(2)+' '+(100-p).toFixed(2)+'" stroke-dashoffset="'+(-off).toFixed(2)+'"></circle>'; off+=p; });
    var late=S.late;
    var tile=function(cls,k,ic,lb,val,desc){ return '<div class="v4tile '+cls+'" onclick="v4List(\''+k+'\')"><span><i>'+ic+'</i>'+lb+'</span><b>'+val+'</b><em>'+desc+'</em></div>'; };
    el.innerHTML='<div class="v4tiles">'
      +tile('v4tb','open','📋','Açık Talep',open.length,'Teslim edilmemiş tüm talepler')
      +tile('v4to','held','⏸','Beklemede',S.held.length,S.held.length?'Stok/malzeme bekleyen':'Bekleyen iş yok')
      +tile('v4tg','today','✓','Bugün Teslim',S.today.length,'Gece 00:00’dan beri')
      +tile('v4tp','avg','⏱','Ort. Teslim Süresi',ortTxt+(n?'<small>sa</small>':''),'Açılıştan teslime · son 30 gün')
      +'</div>'
      +'<div class="v4don"><div class="v4dh">Aşama Durumu</div><div class="v4dr"><div class="v4dc"><svg viewBox="0 0 42 42"><circle cx="21" cy="21" r="15.9" fill="none" stroke="rgba(255,255,255,.07)" stroke-width="5"></circle>'+arcs+'</svg><div><b>'+tot+'</b><span>açık</span></div></div><div class="v4dl">'
      +c.map(function(v,k){ return '<div><i style="background:'+CL[k]+'"></i><span>'+LB[k]+'</span><b>'+v+'</b></div>'; }).join('')+'</div></div></div>'
      +(late.length?('<div class="v4late-s" onclick="v4List(\'late\')"><i>⚠</i><div><b>'+late.length+' talep gecikti</b><span>En eskisi: '+(late[0].isAparat?'Aparat':'İş '+esc(late[0].isemri))+' · '+(waitText(late[0])||'')+' — listeyi aç</span></div><em>›</em></div>'):'')
      +(S.iptal.length?('<div class="v4late-s v4ipt-s" onclick="v4List(\'iptal\')"><i>❌</i><div><b>'+S.iptal.length+' iş iptal edildi</b><span>Son 7 gün · en son: '+(S.iptal[0].isAparat?'Aparat':'İş '+esc(S.iptal[0].isemri))+(S.iptal[0].iptal.by?' · '+esc(S.iptal[0].iptal.by):'')+' — listeyi aç</span></div><em>›</em></div>'):'');
  }catch(e){ var x=document.getElementById('mobDash'); if(x) x.style.display='none'; document.body.classList.remove('v4dash-on'); }
}
/* Kutuya / gecikme şeridine dokununca ilgili talep listesi */
function v4List(k){
  try{
    var S=v4Sets(), L=S[k]||[];
    var T={open:['📋 Açık Talepler','Teslim edilmemiş · önce acil, sonra en yakın zaman'],
           acil:['⚡ Acil / Kritik','Açık talepler · en yakın zaman önce'],
           held:['⏸ Beklemedeki İşler','En uzun bekleyen önce · kim ve ne zaman beklemeye aldı'],
           today:['✓ Bugün Teslim Edilenler','Gece 00:00’dan beri · en son teslim önce'],
           avg:['⏱ Son 30 Günde Teslim','Ortalama teslim süresi bu taleplerden hesaplanır'],
           late:['⚠ Geciken Talepler','En eski gecikmeden yeniye'],
           iptal:['❌ İptal Edilen İşler','Son 7 gün · en son iptal önce · kim, ne zaman, neden']}[k]||['Talepler',''];
    var old=document.getElementById('v4ListOv'); if(old) old.remove();
    var ov=document.createElement('div'); ov.id='v4ListOv'; ov.className='v4lo';
    var body=L.length?L.map(function(r){
        var ex='';
        if(k==='held'&&r.hold){ var hs=r.hold.ts||0, hb=r.hold.by||''; ex='<div class="v4lx">⏸ '+(hb?esc(hb)+' · ':'')+(hs?fmtFull(hs)+' · '+(function(){ var m=Math.round((now()-hs)/60000); return m<60?m+' dk':(m<1440?Math.round(m/60)+' sa':Math.round(m/1440)+' gün'); })()+' bekliyor':'')+(r.hold.note?'<br>'+esc(r.hold.note):'')+'</div>'; }
        if(k==='iptal'&&r.iptal){ ex='<div class="v4lx v4lxr">❌ '+iptalInfo(r)+' · iptal anındaki aşama: '+esc(iptalStageLbl(r))+(iptalStarted(r)&&recentlyCancelled(r)?' — <b>hazırlığı durdurun</b>':'')+'</div>'; }
        if(k==='today'||k==='avg'){ var dt=deliveredTs(r); if(dt){ ex='<div class="v4lx">Teslim: '+fmtFull(dt)+(r.createdAt?' · '+(Math.round((dt-r.createdAt)/360000)/10).toString().replace('.',',')+' sa':'')+'</div>'; } }
        return kcardMobHTML(r,r.stage,{noBtns:true})+ex; }).join('')
      :'<div class="v4le">Bu listede talep yok.</div>';
    if(k==='iptal') body+='<div class="v4le v4larc" onclick="var o=document.getElementById(\'v4ListOv\');if(o)o.remove();arsivIptal()">Daha eski iptaller → Arşiv ›</div>';
    ov.innerHTML='<div class="v4lh"><div><b>'+T[0]+' · '+L.length+'</b><span>'+T[1]+'</span></div><button onclick="document.getElementById(\'v4ListOv\').remove()" aria-label="Kapat">×</button></div>'
      +'<div class="v4lb" onclick="if(event.target.closest(\'.v4k\')){var o=document.getElementById(\'v4ListOv\');if(o)o.remove();}">'+body+'</div>';
    document.body.appendChild(ov);
  }catch(e){}
}
window.v4List=v4List;
window.renderMobDash=renderMobDash;
function renderDrawerPrefs(){
  try{
    var u=document.getElementById('drawerUser'), p=document.getElementById('drawerPrefs');
    if(u){ if(currentUser){ var nm=userName(currentUser), ini=nm.split(' ').map(function(w){return w[0]||'';}).join('').slice(0,2).toUpperCase();
        var rl=(typeof ROLE_LABEL!=='undefined'&&ROLE_LABEL[roleOf(currentUser)])||'';
        u.innerHTML='<span class="v4av">'+esc(ini)+'</span><div><b>'+esc(nm)+'</b><span>'+esc(rl)+(tenantName?' · '+esc(tenantName):'')+'</span></div>'; u.style.display='flex'; }
      else u.style.display='none'; }
    if(p){ var light=document.documentElement.classList.contains('light');
      var en=(typeof LANG!=='undefined'&&LANG==='en')||(document.getElementById('mobLangBtn')&&/EN/.test(document.getElementById('mobLangBtn').textContent));
      var canCfg=(typeof canSettings==='function')?canSettings():isMaster();
      p.innerHTML='<div class="v4pr">☾ <span>Tema</span><em><b class="'+(light?'':'on')+'" onclick="event.stopPropagation();if(document.documentElement.classList.contains(\'light\')&&window.toggleTheme)toggleTheme();renderDrawerPrefs()">Koyu</b><b class="'+(light?'on':'')+'" onclick="event.stopPropagation();if(!document.documentElement.classList.contains(\'light\')&&window.toggleTheme)toggleTheme();renderDrawerPrefs()">Açık</b></em></div>'
        +'<div class="v4pr">🌐 <span>Dil</span><em><b class="'+(en?'':'on')+'" onclick="event.stopPropagation();if(('+en+')&&window.toggleLang)toggleLang();setTimeout(renderDrawerPrefs,50)">TR</b><b class="'+(en?'on':'')+'" onclick="event.stopPropagation();if(!('+en+')&&window.toggleLang)toggleLang();setTimeout(renderDrawerPrefs,50)">EN</b></em></div>'
        +(canCfg?'<div class="v4pr v4prb" onclick="toggleDrawer();document.getElementById(\'cfgBtn\').click()">⚙ <span>Ayarlar</span><em style="background:none;border:0">›</em></div>':'');
    }
  }catch(e){}
}
window.renderDrawerPrefs=renderDrawerPrefs;
window.addEventListener('resize',function(){ try{ renderMobDash(); }catch(e){} });

/* ═══ Telefon geri tuşu: önce açık pencereyi/menüyü kapatır, sonra ana sekmeye döner.
   Ana sekmede iki kez basılırsa uygulamadan çıkar. ═══ */
(function(){
  if(!window.history||!history.pushState) return;
  var armed=false, exitTimer=null;
  function vis(el){ if(!el) return false; var s=getComputedStyle(el); return s.display!=='none'&&s.visibility!=='hidden'; }
  function guard(){ try{ history.pushState({myd:1},''); armed=true; }catch(e){} }
  function closeTop(){
    // Zorunlu ekranlar geri ile kapanmaz (kilit, ilk şifre, giriş)
    var keep=['lockOv','firstPinOv','onboardOv'];
    var q=document.getElementById('qrScanOverlay'); if(vis(q)&&typeof closeQrScan==='function'){ closeQrScan(); return true; }
    var w=document.getElementById('wizOverlay');
    if(vis(w)){ var b=[].slice.call(w.querySelectorAll('button')).filter(function(x){ return /Geri|←/.test(x.textContent)&&vis(x); })[0];
      if(b) b.click(); else { var c=document.getElementById('wizClose'); if(c) c.click(); } return true; }
    var dyn=[].slice.call(document.querySelectorAll('body > div[id$="Ov"]')).filter(function(o){ return vis(o)&&keep.indexOf(o.id)<0; });
    if(dyn.length){ var o=dyn[dyn.length-1]; if(o.id==='bellOv'&&typeof closeBell==='function') closeBell(); else if(o.id==='duyOv'&&typeof closeDuyuru==='function') closeDuyuru(); else o.remove(); return true; }
    if(typeof _mbnNewOpen!=='undefined'&&_mbnNewOpen&&typeof mbnToggleNew==='function'){ mbnToggleNew(); return true; }
    var dr=document.getElementById('mobileDrawer'); if(vis(dr)&&typeof toggleDrawer==='function'){ toggleDrawer(); return true; }
    var eb=document.getElementById('editFormBg'); if(vis(eb)){ eb.click(); return true; }
    var m=document.getElementById('overlay'); if(m&&m.classList.contains('open')&&typeof closeModal==='function'){ closeModal(); return true; }
    var cf=document.getElementById('cfgOverlay'); if(cf&&cf.classList.contains('open')){ closeCfg(); return true; }
    var sy=document.getElementById('syncOverlay'); if(sy&&sy.classList.contains('open')){ closeSync(); return true; }
    var lg=document.getElementById('loginOverlay'); if(lg&&lg.classList.contains('open')){ if(currentUser&&typeof closeLogin==='function'){ closeLogin(); return true; } return false; }
    return false;
  }
  function homeTab(){ try{ var t=ROLE_TABS[roleOf(currentUser)]||['uretim']; return t[0]; }catch(e){ return 'uretim'; } }
  window.addEventListener('popstate',function(){
    armed=false;
    // Klavye / tarih seçici açıkken geri: yalnız onu kapat, ekranda kal
    var ae=document.activeElement;
    if(ae&&ae!==document.body&&/^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName)){ try{ ae.blur(); }catch(e){} guard(); return; }
    var ovs=document.querySelectorAll('.o4-ov'); if(ovs.length){ ovs[ovs.length-1].remove(); guard(); return; }
    if(closeTop()){ guard(); return; }
    var h=homeTab();
    if(currentUser&&typeof role!=='undefined'&&role!==h&&typeof switchRole==='function'){ switchRole(h);
      try{ document.querySelectorAll('#mobileBottomNav .mbn-item[data-mbn]').forEach(function(b){ b.classList.toggle('active',b.getAttribute('data-mbn')===h); }); }catch(e){}
      guard(); return; }
    // Ana sekmedeyiz: ilk basışta uyar, 2 sn içinde ikinci basışta çık
    if(exitTimer) return;
    try{ notify('Çıkmak için','tekrar geri basın','ok'); }catch(e){}
    exitTimer=setTimeout(function(){ exitTimer=null; if(!armed) guard(); },2000);
  });
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',guard); else guard();
})();
/* Kullanıcı bir pencerede/alanda işlem yapıyorsa arka plan yenilemesi bekletilir,
   işlem bitince (pencere kapanınca / alandan çıkınca) bir kez uygulanır. */
var _raPend=false, _raT=null;
function _uiBusy(){
  if(document.querySelector('.o4-ov')) return true;
  var ae=document.activeElement;
  if(ae&&ae!==document.body&&/^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName)&&!/^(checkbox|radio|button|submit|file)$/i.test(ae.type||'')) return true;
  return false;
}
function _raFlush(){ clearTimeout(_raT); _raT=setTimeout(function(){ if(_raPend&&!_uiBusy()){ _raPend=false; renderAll(); } },250); }
function renderAllSoft(){ if(_uiBusy()){ _raPend=true; return; } renderAll(); }
window.renderAllSoft=renderAllSoft;
document.addEventListener('focusout',_raFlush,true);
try{ new MutationObserver(function(){ if(_raPend) _raFlush(); }).observe(document.body,{childList:true}); }catch(e){}
/* Uygulamadaki her tabloda başlığa dokununca sıralama. Seçim tablo başlıklarına göre hatırlanır;
   ekran her yenilendiğinde aynı sıralama yeniden uygulanır (3 sn'de bir geri dönme sorunu). */
(function(){
  const SORT={};
  const val=t=>{ const s=String(t||'').trim().replace(/[%$€₺]|USD|\bsa\b|\bdk\b|adet|\biş\b/gi,'').trim(); const n=s.replace(/\./g,'').replace(',', '.');
    const d=s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/); if(d) return +new Date(+d[3],+d[2]-1,+d[1]);
    return (s!==''&&!isNaN(+n))?+n:null; };
  const head=t=>{ const r=t.tHead&&t.tHead.rows[0]||Array.from(t.rows).find(r=>r.querySelector('th')); return r; };
  const sig=t=>{ const r=head(t); return r?Array.from(r.children).map(x=>x.textContent.replace(/[▼▲⇅]/g,'').trim()).join('|'):''; };
  function apply(t,idx,dir){
    const tr=head(t); if(!tr) return; const body=t.tBodies[0]&&tr.parentNode!==t.tBodies[0]?t.tBodies[0]:null;
    const rows=body?Array.from(body.rows):Array.from(t.rows).filter(r=>r!==tr&&!r.querySelector('th')); if(rows.length<2) return;
    Array.from(tr.children).forEach((x,i)=>{ x.classList.remove('srt-d','srt-a'); if(i===idx) x.classList.add(dir==='desc'?'srt-d':'srt-a'); });
    rows.sort((x,y)=>{ const a=x.cells[idx]?x.cells[idx].textContent:'', b=y.cells[idx]?y.cells[idx].textContent:''; const va=val(a), vb=val(b); let r;
      if(va!=null&&vb!=null) r=va-vb; else if(va!=null) r=1; else if(vb!=null) r=-1; else r=a.localeCompare(b,'tr'); return dir==='desc'?-r:r; });
    const host=body||rows[0].parentNode; rows.forEach(r=>host.appendChild(r)); t._srtDone=sig(t)+'#'+idx+dir;
  }
  document.addEventListener('click',function(e){
    const th=e.target.closest&&e.target.closest('table th'); if(!th||e.target.closest('button,a,input,select')) return;
    const t=th.closest('table'), idx=Array.prototype.indexOf.call(th.parentNode.children,th), k=sig(t), cur=SORT[k];
    const dir=(cur&&cur.idx===idx&&cur.dir==='desc')?'asc':'desc'; SORT[k]={idx,dir}; apply(t,idx,dir);
  },true);
  // MutationObserver ekran boyanmadan önce çalışır: yenilenen tablo hiç eski sırada görünmez
  new MutationObserver(()=>{ if(!Object.keys(SORT).length) return;
    document.querySelectorAll('table').forEach(t=>{ if(t._srtDone) return; const k=sig(t), s=SORT[k]; if(s) apply(t,s.idx,s.dir); });
  }).observe(document.body,{childList:true,subtree:true});
})();
/* Takımhane aşama işaretleri: takımhane personeli ve yönetici dışında kilitli */
function lockToolroomControls(root){
  try{ if(canToolroom()) return; (root||document).querySelectorAll('[onchange*="setErp"],[onchange*="setTut"],[onclick*="setErp"],[onclick*="bulkErp"],[onclick*="bulkTutucu"],[onclick*="advance("],[onclick*="toggleHold"]').forEach(el=>{
    el.disabled=true; el.style.pointerEvents='none'; el.style.opacity='.55'; el.title='Yalnız takımhane personeli ve yönetici işaretleyebilir'; }); }catch(e){}
}
window.lockToolroomControls=lockToolroomControls;
function renderAll(){ try{ renderMobDash(); renderDrawerPrefs(); }catch(e){} try{ placeReqForm(); }catch(e){} try{ updateBellBadge(); updateMsgBadge(); updateAnnBadge(); renderAnnStrip(); }catch(e){} if(role==='uretim') renderUretim(); else if(role==='takimhane') renderTakimhane(); else if(role==='envanter') renderEnvanter(); else if(role==='nc') renderNC(); else if(role==='bolumler') renderBolumler(); else if(role==='kpi') renderKPI(); else if(role==='oee') renderOEE(); else if(role==='fikstur') renderFikstur(); else if(role==='arsiv') renderArsiv(); else if(role==='yardim') renderYardim(); document.getElementById('nextId').textContent=newId();  try{ bentoSpark(); }catch(e){} }
setInterval(escalateScan, 120000);

/* ============ CLOCK ============ */
function tick(){
  updateLastBadge();
  // Geri sayım güncellemesi (her dakika)
  if(Date.now()%60000<1100){
    document.querySelectorAll('[data-deadline]').forEach(el=>{
      const ts=el.getAttribute('data-deadline');
      const lbl=countdownLabel(ts); if(lbl) el.textContent='⏱ '+lbl+(new Date(ts)>new Date()?' kaldı':' geçti');
      el.style.cssText=countdownColor(ts)+';font-size:11px;margin-left:6px';
    });
  } const d=new Date(); document.getElementById('clkTime').textContent=d.toLocaleTimeString('tr-TR',{hour:'2-digit',minute:'2-digit'}); document.getElementById('clkDate').textContent=d.toLocaleDateString('tr-TR',{day:'2-digit',month:'short',weekday:'short'}); }
setInterval(tick,1000); tick();
setInterval(()=>{ if(currentUser && !document.getElementById('overlay').classList.contains('open')){ escalateScan(); renderAll(); } },30000);
// İlk yüklemede dil + temayı uygula
applyI18n();
// Tüm tarih alanlarını gg.aa.yyyy biçimine çevir (sonradan eklenenler dahil)
try{ watchTrDates(); }catch(e){}


/* ============ 24 SAAT (KISA SÜRE) RAPORU ============ */
/* 24 saatten kısa sürede istenen talep en az Acil olmalı */
function autoPriority(gerekliZaman, oncelik, baseTs){
  try{
    if(!gerekliZaman) return oncelik;
    if(oncelik==='Acil'||oncelik==='Kritik') return oncelik;
    const g=new Date(gerekliZaman).getTime(); if(!isFinite(g)) return oncelik;
    const t0=baseTs||Date.now();
    return ((g-t0) < 24*3600000) ? 'Acil' : oncelik;
  }catch(e){ return oncelik; }
}
window.autoPriority=autoPriority;
let _snFrom='', _snTo='';
function snRangeMs(){
  const f=_snFrom?new Date(_snFrom+'T00:00:00').getTime():null;
  const t=_snTo?new Date(_snTo+'T23:59:59').getTime():null;
  return {f:(f&&isFinite(f))?f:null, t:(t&&isFinite(t))?t:null};
}
function shortNoticeReqs(all){
  const LIM=24*3600000;
  const R=all?{f:null,t:null}:snRangeMs();
  return store.reqs.filter(r=>{
    if(!r||!r.gerekliZaman||!r.createdAt) return false;
    const g=new Date(r.gerekliZaman).getTime();
    if(!isFinite(g)) return false;
    if((g-r.createdAt)>=LIM) return false;
    if(R.f!==null && r.createdAt<R.f) return false;
    if(R.t!==null && r.createdAt>R.t) return false;
    return true;
  }).sort((a,b)=>b.createdAt-a.createdAt);
}
function snSetRange(f,t){ _snFrom=f||''; _snTo=t||''; openShortNoticeReport(); }
function snQuick(days){
  const d=new Date(); const to=d.toISOString().slice(0,10);
  if(days===0){ snSetRange(to,to); return; }
  if(days<0){ snSetRange('',''); return; }
  const s=new Date(Date.now()-days*86400000).toISOString().slice(0,10);
  snSetRange(s,to);
}
window.snSetRange=snSetRange; window.snQuick=snQuick;
function openShortNoticeReport(){
  const list=shortNoticeReqs();
  const m=document.getElementById('modal'); if(!m) return;
  const fmtH=(ms)=>{ const h=ms/3600000; return h<1?Math.round(h*60)+' dk':(Math.round(h*10)/10)+' sa'; };
  const rows=list.map(r=>{
    const g=new Date(r.gerekliZaman).getTime();
    const sure=g-r.createdAt;
    const critical=sure<4*3600000;
    return `<tr>
      <td class="mono" style="white-space:nowrap">${esc(r.id)}</td>
      <td class="mono"><b>${esc(r.isemri||'—')}</b></td>
      <td>${esc(r.tezgah||'—')}</td>
      <td>${esc(r.op||'—')}</td>
      <td style="white-space:nowrap;font-size:12px">${fmtFull(r.createdAt)}</td>
      <td style="white-space:nowrap;font-size:12px">${fmtFull(g)}</td>
      <td style="text-align:center;white-space:nowrap"><span style="display:inline-block;padding:3px 9px;border-radius:6px;font:700 11px var(--body);background:${critical?'rgba(255,90,90,.15)':'rgba(255,176,32,.14)'};color:${critical?'var(--red)':'var(--amber)'}">${fmtH(sure)}</span></td>
      <td>${esc((r.olusturan&&(r.olusturan.ad||r.olusturan.sicil))||'—')}</td>
    </tr>`;
  }).join('');
  const bugun=list.filter(r=>{ const d=new Date(r.createdAt); const t=new Date(); return d.toDateString()===t.toDateString(); }).length;
  m.innerHTML=`
  <div class="modal-h">
    <div>
      <div class="mid">⏱ 24 SAAT RAPORU</div>
      <div class="mt">Takımhaneye 24 saatten kısa süre önce verilen talepler</div>
    </div>
    <button class="modal-x" onclick="closeModal()">×</button>
  </div>
  <div class="modal-body">
    <div style="background:var(--bg2);border:1px solid var(--line2);border-radius:10px;padding:12px 14px;margin-bottom:14px">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end">
        <div class="field" style="min-width:132px;flex:0"><label style="font-size:10.5px">Başlangıç</label>
          <input id="snFrom" type="date" value="${_snFrom}" onclick="try{this.showPicker()}catch(e){}" style="padding:8px 10px;font-size:13px"></div>
        <div class="field" style="min-width:132px;flex:0"><label style="font-size:10.5px">Bitiş</label>
          <input id="snTo" type="date" value="${_snTo}" onclick="try{this.showPicker()}catch(e){}" style="padding:8px 10px;font-size:13px"></div>
        <button class="btn" onclick="snSetRange(document.getElementById('snFrom').value,document.getElementById('snTo').value)" style="width:auto;padding:9px 15px">Filtrele</button>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-left:auto">
          ${[['Bugün',0],['7 Gün',7],['30 Gün',30],['Tümü',-1]].map(([lb,dv])=>{
            const on=(dv===-1&&!_snFrom&&!_snTo);
            return `<button onclick="snQuick(${dv})" style="background:${on?'var(--amber)':'transparent'};color:${on?'#10141b':'var(--ink-dim)'};border:1px solid ${on?'var(--amber)':'var(--line)'};border-radius:20px;padding:6px 13px;font:600 11.5px var(--body);cursor:pointer">${lb}</button>`;
          }).join('')}
        </div>
      </div>
      ${(_snFrom||_snTo)?`<div style="font-size:11.5px;color:var(--amber);margin-top:9px">📅 ${_snFrom?_snFrom.split('-').reverse().join('.'):'başlangıç yok'} → ${_snTo?_snTo.split('-').reverse().join('.'):'bugün'} · ${list.length} kayıt</div>`:''}
    </div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:16px">
      <div style="flex:1;min-width:130px;background:var(--bg2);border:1px solid var(--line2);border-radius:10px;padding:13px 15px">
        <div style="font:800 24px/1 var(--display);color:var(--red)">${list.length}</div>
        <div style="font:600 11px var(--body);color:var(--ink-mut);margin-top:5px;text-transform:uppercase;letter-spacing:.5px">Kısa Süreli Talep</div>
      </div>
      <div style="flex:1;min-width:130px;background:var(--bg2);border:1px solid var(--line2);border-radius:10px;padding:13px 15px">
        <div style="font:800 24px/1 var(--display);color:var(--amber)">${bugun}</div>
        <div style="font:600 11px var(--body);color:var(--ink-mut);margin-top:5px;text-transform:uppercase;letter-spacing:.5px">Bugün Açılan</div>
      </div>
      <div style="flex:1;min-width:130px;background:var(--bg2);border:1px solid var(--line2);border-radius:10px;padding:13px 15px">
        <div style="font:800 24px/1 var(--display);color:var(--ink)">${shortNoticeReqs(true).length}</div>
        <div style="font:600 11px var(--body);color:var(--ink-mut);margin-top:5px;text-transform:uppercase;letter-spacing:.5px">Tüm Zamanlar</div>
      </div>
    </div>
    ${list.length? `<div style="overflow:auto;border:1px solid var(--line2);border-radius:10px">
      <table class="ktab" style="min-width:840px">
        <thead><tr><th>Talep</th><th>İş Emri</th><th>Tezgah</th><th>Operasyon</th><th>Açılış</th><th>Gerekli Zaman</th><th style="text-align:center">Süre</th><th>Açan</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <div style="font-size:11.5px;color:var(--ink-mut);margin-top:10px">Kural: talepler takımhaneye en az <b>24 saat</b> önce verilmelidir. Kırmızı = 4 saatten kısa.</div>`
    : `<div style="padding:36px 20px;text-align:center;color:var(--ink-mut)"><div style="font-size:32px;margin-bottom:10px">✓</div><div style="font:600 14px var(--body);color:var(--ink)">${(_snFrom||_snTo)?'Bu tarih aralığında kayıt yok':'Kural ihlali yok'}</div><div style="font-size:12px;margin-top:6px">${(_snFrom||_snTo)?'Farklı bir aralık seçin veya Tümü\'ne dokunun.':'Tüm talepler 24 saatten önce verilmiş.'}</div></div>`}
  </div>
  <div class="modal-foot">
    ${list.length?'<button class="btn ghost" onclick="exportShortNotice()" style="width:auto;padding:10px 16px">⬇ Excel</button>':''}
    <button class="btn" onclick="closeModal()" style="width:auto;padding:10px 16px">Kapat</button>
  </div>`;
  document.getElementById('overlay').classList.add('open');
}
function exportShortNotice(){
  try{
    const list=shortNoticeReqs();
    const aoa=[];
    if(_snFrom||_snTo) aoa.push(['Tarih Aralığı', (_snFrom||'—')+' → '+(_snTo||'bugün'), '', '', '', '', '', '']);
    aoa.push(['Talep','İş Emri','Tezgah','Operasyon','Açılış','Gerekli Zaman','Kalan Süre (saat)','Açan']);
    list.forEach(r=>{ const g=new Date(r.gerekliZaman).getTime();
      aoa.push([r.id,r.isemri||'',r.tezgah||'',r.op||'',fmtFull(r.createdAt),fmtFull(g),Math.round((g-r.createdAt)/360000)/10,(r.olusturan&&(r.olusturan.ad||r.olusturan.sicil))||'']); });
    const wb=XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(aoa),'24 Saat Raporu');
    const suf=(_snFrom||_snTo)?((_snFrom||'bas')+'_'+(_snTo||'bugun')):new Date().toISOString().slice(0,10);
    XLSX.writeFile(wb,'24-saat-raporu-'+suf+'.xlsx');
    notify('İndirildi','24 saat raporu Excel olarak kaydedildi','ok');
  }catch(e){ notify('Hata','Excel oluşturulamadı','err'); }
}
window.openShortNoticeReport=openShortNoticeReport;
window.exportShortNotice=exportShortNotice;

/* ============ RAPOR MERKEZİ (takip raporları) ============ */
let _rmTab='onay', _rmFrom='', _rmTo='', _rmSel=new Set();
function canBulkRep(){ return !!currentUser && can('bulkrep'); }
function rmWho(r){ const o=r&&r.olusturan; return o?((o.ad||'')+(o.soyad?' '+o.soyad:'')).trim()||o.sicil||'—':'—'; }
function rmDur(ms){ if(!ms||ms<0) return '—'; const h=ms/3600000; if(h<1) return Math.round(ms/60000)+' dk'; if(h<48) return (Math.round(h*10)/10)+' sa'; return Math.floor(h/24)+' gün '+Math.round(h%24)+' sa'; }
function rmIn(ts){ const f=_rmFrom?new Date(_rmFrom+'T00:00:00').getTime():null, t=_rmTo?new Date(_rmTo+'T23:59:59').getTime():null;
  if(!ts) return !(f||t); if(f&&ts<f) return false; if(t&&ts>t) return false; return true; }
const RM_TABS={
  onay:{ic:'⚠',l:'Teslim Edildi — Onay Bekleyen',kisa:'Onay Bekleyen',renk:'var(--amber)',
    acik:'Takımhane teslim etti ama talebi açan kişi teslim onayını (QR/teyit) vermedi. Kırmızı = 24 saatten uzun süredir onaysız.',
    ts:r=>deliveredTs(r),
    pick:r=>r.stage>=4 && !r.iptal && !(r.teslimTeyit&&r.teslimTeyit.onay),
    cols:['Talep','İş Emri','Tezgah','Operasyon','Teslim Zamanı','Onaysız Süre','Talebi Açan'],
    row:r=>{const d=deliveredTs(r); return [r.id,r.isemri||'—',r.tezgah||'—',r.op||'—',fmtFull(d),rmDur(now()-d),rmWho(r)];},
    hi:r=>(now()-deliveredTs(r))>24*3600000},
  gec:{ic:'⏰',l:'Geç Teslim Edilen',kisa:'Geç Teslim',renk:'var(--red)',
    acik:'Gerekli zamandan sonra teslim edilen talepler.',
    ts:r=>deliveredTs(r),
    pick:r=>r.stage>=4 && !r.iptal && r.gerekliZaman && isFinite(new Date(r.gerekliZaman).getTime()) && deliveredTs(r)>new Date(r.gerekliZaman).getTime(),
    cols:['Talep','İş Emri','Tezgah','Operasyon','Gerekli Zaman','Teslim Zamanı','Gecikme','Talebi Açan'],
    row:r=>{const g=new Date(r.gerekliZaman).getTime(), d=deliveredTs(r); return [r.id,r.isemri||'—',r.tezgah||'—',r.op||'—',fmtFull(g),fmtFull(d),rmDur(d-g),rmWho(r)];},
    hi:r=>(deliveredTs(r)-new Date(r.gerekliZaman).getTime())>24*3600000},
  bekle:{ic:'⏸',l:'Beklemede Olan',kisa:'Beklemede',renk:'#a78bfa',
    acik:'Şu an beklemeye alınmış (stok eksik vb.) talepler — kim, ne zaman, ne kadar süredir.',
    ts:r=>(r.hold&&r.hold.ts)||0,
    pick:r=>!r.iptal && isHeld(r),
    cols:['Talep','İş Emri','Tezgah','Aşama','Bekleme Notu','Beklemeye Alan','Ne Zaman','Süre'],
    row:r=>[r.id,r.isemri||'—',r.tezgah||'—',(STAGES[r.stage]&&STAGES[r.stage].label)||'—',r.hold.note||'—',r.hold.by||'—',fmtFull(r.hold.ts),rmDur(now()-(r.hold.ts||now()))],
    hi:r=>(now()-(r.hold.ts||now()))>48*3600000},
  red:{ic:'↩',l:'Teslimi Reddedilen',kisa:'Reddedilen',renk:'#ff8a4c',
    acik:'Tezgahta teslim reddedilip takımhaneye geri gönderilen talepler ve hatalı takımlar.',
    ts:r=>(r.reddedildi&&r.reddedildi.ts)||0,
    pick:r=>!!r.reddedildi,
    cols:['Talep','İş Emri','Tezgah','Operasyon','Red Zamanı','Reddeden','Hatalı Takımlar'],
    row:r=>[r.id,r.isemri||'—',r.tezgah||'—',r.op||'—',fmtFull(r.reddedildi.ts),r.reddedildi.by||'—',(r.reddedildi.tools||[]).join(', ')||'—']},
  iptal:{ic:'❌',l:'İptal Edilen',kisa:'İptal',renk:'#9aa3b2',
    acik:'İptal edilen talepler — kim, ne zaman, hangi aşamada, neden.',
    ts:r=>(r.iptal&&r.iptal.ts)||0,
    pick:r=>!!r.iptal,
    cols:['Talep','İş Emri','Tezgah','Operasyon','İptal Zamanı','İptal Eden','Aşama','Neden'],
    row:r=>[r.id,r.isemri||'—',r.tezgah||'—',r.op||'—',fmtFull(r.iptal.ts),r.iptal.by||'—',(STAGES[r.iptal.stageAt]&&STAGES[r.iptal.stageAt].label)||'—',r.iptal.neden||'—']}
};
function rmList(k,all){ const T=RM_TABS[k]; return (store.reqs||[]).filter(r=>{ try{ return r&&T.pick(r)&&(all||rmIn(T.ts(r))); }catch(e){ return false; } }).sort((a,b)=>T.ts(b)-T.ts(a)); }
function rmTab(k){ _rmTab=k; _rmSel.clear(); openReportCenter(); }
function rmSetRange(f,t){ _rmFrom=f||''; _rmTo=t||''; _rmSel.clear(); openReportCenter(); }
function rmQuick(days){ const to=new Date().toISOString().slice(0,10);
  if(days<0) return rmSetRange('',''); if(days===0) return rmSetRange(to,to);
  rmSetRange(new Date(Date.now()-days*86400000).toISOString().slice(0,10),to); }
function openReportCenter(){
  const m=document.getElementById('modal'); if(!m) return;
  const T=RM_TABS[_rmTab]||RM_TABS.onay; const list=rmList(_rmTab);
  const tabs=Object.keys(RM_TABS).map(k=>{ const t=RM_TABS[k], on=k===_rmTab, n=rmList(k).length;
    return '<button onclick="rmTab(\''+k+'\')" style="display:flex;align-items:center;gap:7px;background:'+(on?'var(--bg2)':'transparent')+';color:'+(on?'var(--ink)':'var(--ink-dim)')+';border:1px solid '+(on?t.renk:'var(--line2)')+';border-radius:9px;padding:8px 12px;font:600 12px var(--body);cursor:pointer"><span>'+t.ic+'</span>'+t.kisa+'<span style="background:'+(n?t.renk:'var(--line2)')+';color:'+(n?'#10141b':'var(--ink-mut)')+';border-radius:10px;padding:1px 7px;font:700 11px var(--body)">'+n+'</span></button>'; }).join('');
  const BK=canBulkRep(); [..._rmSel].forEach(id=>{ if(!list.some(r=>r.id===id)) _rmSel.delete(id); });
  const allOn=list.length>0&&list.every(r=>_rmSel.has(r.id));
  const rows=list.map(r=>{ const c=T.row(r), hi=T.hi&&T.hi(r), on=_rmSel.has(r.id);
    return '<tr style="cursor:pointer'+(on?';background:rgba(255,176,32,.08)':'')+'" onclick="closeModal();openModal(\''+esc(r.id)+'\')">'+(BK?'<td style="width:34px;text-align:center" onclick="event.stopPropagation()"><input type="checkbox" '+(on?'checked':'')+' onchange="rmToggle(\''+esc(r.id)+'\')" style="width:17px;height:17px;cursor:pointer;accent-color:var(--amber)"></td>':'')+c.map((v,i)=>'<td'+(i===0?' class="mono" style="white-space:nowrap"':(hi&&i===c.length-2?' style="color:var(--red);font-weight:700"':''))+'>'+esc(String(v))+'</td>').join('')+'</tr>'; }).join('');
  const quick=[['Bugün',0],['7 Gün',7],['30 Gün',30],['Tümü',-1]].map(([lb,dv])=>{ const on=(dv===-1&&!_rmFrom&&!_rmTo);
    return '<button onclick="rmQuick('+dv+')" style="background:'+(on?'var(--amber)':'transparent')+';color:'+(on?'#10141b':'var(--ink-dim)')+';border:1px solid '+(on?'var(--amber)':'var(--line)')+';border-radius:20px;padding:6px 13px;font:600 11.5px var(--body);cursor:pointer">'+lb+'</button>'; }).join('');
  m.innerHTML=`
  <div class="modal-h"><div><div class="mid">📑 RAPORLAR</div><div class="mt">${T.l}</div></div>
    <button class="modal-x" onclick="closeModal()">×</button></div>
  <div class="modal-body">
    <div style="display:flex;gap:7px;flex-wrap:wrap;margin-bottom:12px">${tabs}</div>
    <div style="font-size:12px;color:var(--ink-mut);margin-bottom:12px">${T.acik}</div>
    <div style="background:var(--bg2);border:1px solid var(--line2);border-radius:10px;padding:12px 14px;margin-bottom:14px">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end">
        <div class="field" style="min-width:132px;flex:0"><label style="font-size:10.5px">Başlangıç</label><input id="rmFrom" type="date" value="${_rmFrom}" onclick="try{this.showPicker()}catch(e){}" style="padding:8px 10px;font-size:13px"></div>
        <div class="field" style="min-width:132px;flex:0"><label style="font-size:10.5px">Bitiş</label><input id="rmTo" type="date" value="${_rmTo}" onclick="try{this.showPicker()}catch(e){}" style="padding:8px 10px;font-size:13px"></div>
        <button class="btn" onclick="rmSetRange(document.getElementById('rmFrom').value,document.getElementById('rmTo').value)" style="width:auto;padding:9px 15px">Filtrele</button>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-left:auto">${quick}</div>
      </div>
      ${(_rmFrom||_rmTo)?`<div style="font-size:11.5px;color:var(--amber);margin-top:9px">📅 ${_rmFrom?_rmFrom.split('-').reverse().join('.'):'başlangıç yok'} → ${_rmTo?_rmTo.split('-').reverse().join('.'):'bugün'} · ${list.length} kayıt</div>`:''}
    </div>
    ${BK&&list.length?rmBulkBar(list):''}
    ${list.length?`<div style="overflow:auto;border:1px solid var(--line2);border-radius:10px"><table class="ktab" style="min-width:840px">
      <thead><tr>${BK?`<th style="width:34px;text-align:center"><input type="checkbox" ${allOn?'checked':''} onchange="rmToggleAll(this.checked)" title="Tümünü seç" style="width:17px;height:17px;cursor:pointer;accent-color:var(--amber)"></th>`:''}${T.cols.map(c=>'<th>'+c+'</th>').join('')}</tr></thead><tbody>${rows}</tbody></table></div>
      <div style="font-size:11.5px;color:var(--ink-mut);margin-top:10px">Satıra dokunarak talebin detayını açabilirsiniz.</div>`
    :`<div style="padding:36px 20px;text-align:center;color:var(--ink-mut)"><div style="font-size:32px;margin-bottom:10px">✓</div><div style="font:600 14px var(--body);color:var(--ink)">${(_rmFrom||_rmTo)?'Bu tarih aralığında kayıt yok':'Kayıt yok'}</div></div>`}
  </div>
  <div class="modal-foot">
    ${list.length?'<button class="btn ghost" onclick="exportReportCenter(false)" style="width:auto;padding:10px 16px">⬇ Bu Rapor (Excel)</button>':''}
    <button class="btn ghost" onclick="exportReportCenter(true)" style="width:auto;padding:10px 16px">⬇ Tüm Raporlar (Excel)</button>
    <button class="btn" onclick="closeModal()" style="width:auto;padding:10px 16px">Kapat</button>
  </div>`;
  document.getElementById('overlay').classList.add('open');
}
function exportReportCenter(all){
  try{
    const wb=XLSX.utils.book_new();
    (all?Object.keys(RM_TABS):[_rmTab]).forEach(k=>{ const T=RM_TABS[k]; const aoa=[];
      if(_rmFrom||_rmTo) aoa.push(['Tarih Aralığı',(_rmFrom||'—')+' → '+(_rmTo||'bugün')]);
      aoa.push(T.cols); rmList(k).forEach(r=>aoa.push(T.row(r)));
      XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(aoa),T.kisa.slice(0,31)); });
    const suf=(_rmFrom||_rmTo)?((_rmFrom||'bas')+'_'+(_rmTo||'bugun')):new Date().toISOString().slice(0,10);
    XLSX.writeFile(wb,(all?'takip-raporlari-':'rapor-'+_rmTab+'-')+suf+'.xlsx');
    notify('İndirildi','Rapor Excel olarak kaydedildi','ok');
  }catch(e){ notify('Hata','Excel oluşturulamadı','err'); }
}

/* ============ ORTAK TALEP FORMU (Üretim + NC aynı form) ============ */
/* Üretim formu tek kaynak: NC sekmesi açıkken aynı form NC görünümüne taşınır.
   Eski NC formu gizli kalır (eski fonksiyonlar bozulmasın diye DOM'da duruyor). */
function placeReqForm(){
  const panel=document.getElementById('reqFormPanel'); if(!panel) return;
  const grid=document.querySelector((role==='nc'?'#view-nc':'#view-uretim')+' .uretim-grid'); if(!grid) return;
  if(grid.firstElementChild!==panel) grid.insertBefore(panel,grid.firstChild);
  const k=panel.querySelector('.panel-h .k'); if(k) k.classList.toggle('nc-k', role==='nc');
  const tag=document.getElementById('reqFormSrcTag'); if(tag) tag.style.display=(role==='nc')?'inline-flex':'none';
}
window.placeReqForm=placeReqForm;
function reqFormSource(){ return (role==='nc'||roleOf(currentUser)==='nc')?'nc':undefined; }

/* ── Bileşen rolü: Tutucu / Takım / Uç (insert) ── */
const BIL_META={tutucu:{ic:'🔩',l:'Tutucu',c:'#4f8cff'},takim:{ic:'🛠',l:'Takım',c:'#22c2a6'},uc:{ic:'💎',l:'Uç (Insert)',c:'#ffb020'}};
function bilRole(b,i,n){
  const s=normTr((b&&b.ad)||'');
  if(b&&(b.ucK||b.ucR)) return 'uc';
  if(/insert|kesici u[cç]|(^|\s)u[cç](\s|$)/.test(s)) return 'uc';
  if(/tutucu|shrink|shr[iı]nk|centro|hidrolik|weldon|holder|adapt|pens|hsk|bt ?\d/.test(s)) return 'tutucu';
  if(i===0&&n>1) return 'tutucu';
  if(n>=3&&i===n-1) return 'uc';
  return 'takim';
}
function tagBilesen(list){ const n=(list||[]).length; return (list||[]).map((b,i)=>Object.assign({},b,{rol:b.rol||bilRole(b,i,n)})); }
function bilText(b){ return [b.hms,b.ad,b.ucK,b.ucR].filter(x=>x&&x!=='-').join(' · '); }
/* Kart/talep detayında bileşen kutucukları */
function bilChipsHTML(list,compact){
  if(!list||list.length<2) return '';
  const uc=list.some(b=>b.rol==='uc');
  return `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:${compact?5:8}px">${list.map(b=>{ const m=BIL_META[b.rol]||BIL_META.takim, t=bilText(b);
    return `<div title="${esc(m.l+': '+t)}" style="display:flex;flex-direction:column;gap:2px;min-width:0;max-width:100%;border:1px solid ${m.c}55;background:${m.c}14;border-radius:8px;padding:5px 9px">
      <span style="font:700 10px var(--body);letter-spacing:.4px;text-transform:uppercase;color:${m.c}">${m.ic} ${m.l}</span>
      <span style="font-size:12px;color:var(--ink);word-break:break-word">${b.hms?`<b class="mono">${esc(b.hms)}</b> `:''}${esc(b.ad||'')}${b.ucK?` · ${esc(b.ucK)}`:''}${b.ucR?` · ${esc(b.ucR)}`:''}</span></div>`; }).join('')}</div>
    ${uc&&!compact?'<div style="font-size:11px;color:var(--amber);margin-top:5px">⚠ 3\'lü bileşen — tutucu, takım ve uç ayrı ayrı hazırlanır.</div>':''}`;
}
window.bilChipsHTML=bilChipsHTML;
function readFormTools(){
  return [...document.querySelectorAll('#toolRows .tool-row')].map(r=>{ const i=r.querySelectorAll('input');
    let bil=null; try{ bil=JSON.parse(r.dataset.bil||'null'); }catch(e){}
    const t={id:uid(),ad:i[0].value.trim(),tutucu:i[1].value.trim(),tutucuBoy:i[2].value.trim(),boy:i[3].value.trim(),erp:false,fis:''};
    if(bil&&bil.length) t.bilesen=bil; return t; }).filter(t=>t.ad);
}
window.readFormTools=readFormTools;
function toolCodes(t){
  if(t.bilesen&&t.bilesen.length) return t.bilesen.map(b=>(b.hms||'').trim()).filter(h=>h.length>2);
  return (t.tutucu||'').split('/').map(s=>s.trim()).filter(s=>s.length>2);
}
/* NC talebinde aynı tezgahta aktif NC talebiyle çakışan HMS kodları */
function ncFindConflicts(tools,tezgah){
  const mine=new Map(); tools.forEach(t=>{ const lbl=(t.ad||'').replace(/^\d+\.\s*TAKIM\s*[·:]\s*/,'').trim()||t.ad; toolCodes(t).forEach(h=>mine.set(h,lbl)); });
  if(!mine.size) return [];
  const act=new Map();
  store.reqs.filter(r=>r.stage<4&&!r.iptal&&r.source==='nc'&&r.tezgah===tezgah).forEach(r=>(r.tools||[]).forEach(t=>toolCodes(t).forEach(h=>{ if(!act.has(h)) act.set(h,{reqId:r.id,op:r.op||''}); })));
  const out=[]; mine.forEach((lbl,h)=>{ if(act.has(h)) out.push({hms:h,mine:lbl,other:act.get(h)}); }); return out;
}
window.ncFindConflicts=ncFindConflicts; window.toolCodes=toolCodes;

/* ── Takım listesi yazdır (Üretim + NC ortak) ── */
function printReqToolList(){
  const tools=readFormTools(); if(!tools.length){ notify('Eksik','Önce takım ekleyin','err'); return; }
  const ap=document.getElementById('f_aparat'); const ie=ap&&ap.checked?'APARAT':document.getElementById('f_isemri').value.trim();
  const tezgah=document.getElementById('f_tezgah').value, op=document.getElementById('f_op').value.trim();
  const zaman=document.getElementById('f_zaman').value;
  const zamanTxt=zaman?new Date(zaman).toLocaleString('tr-TR',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}):'—';
  const olcum=document.getElementById('f_olcum').value.trim(), fixtur=document.getElementById('f_fixtur').value.trim();
  const kaynak=reqFormSource()==='nc'?'NC Mühendislik':'Üretim';
  const rows=tools.map((t,i)=>{ const bil=t.bilesen&&t.bilesen.length>1?t.bilesen:null;
    const main=`<tr class="t"><td>${i+1}</td><td class="l"><b>${esc(t.ad)}</b></td><td>${esc(t.tutucu||'')}</td><td>${esc(t.tutucuBoy||'')}</td><td>${t.boy?esc(t.boy)+' mm':''}</td><td class="chk"></td></tr>`;
    const sub=bil?bil.map(b=>{ const m=BIL_META[b.rol]||BIL_META.takim; return `<tr class="b"><td></td><td class="l" colspan="4">↳ <b>${m.l}:</b> ${esc(b.hms||'')} ${esc(b.ad||'')}${b.ucK?' · '+esc(b.ucK):''}${b.ucR?' · '+esc(b.ucR):''}</td><td class="chk"></td></tr>`; }).join(''):'';
    return main+sub; }).join('');
  const w=window.open('','_blank','width=860,height=680'); if(!w){ notify('Engellendi','Açılır pencere izni verin','err'); return; }
  w.document.write(`<html><head><title>Takım Listesi</title><meta charset="utf-8"><style>
    @page{size:A4;margin:14mm}body{font-family:Arial,sans-serif;font-size:11px;color:#111}
    .hdr{border-bottom:2px solid #333;padding-bottom:8px;margin-bottom:12px}.hdr h2{margin:0;font-size:15px}.hdr p{margin:3px 0 0;color:#555}
    .meta{display:grid;grid-template-columns:1fr 1fr;gap:6px 20px;margin-bottom:12px}
    table{width:100%;border-collapse:collapse}th,td{border:1px solid #999;padding:5px 7px;text-align:center}th{background:#eee;font-size:10px}
    td.l{text-align:left}tr.b td{font-size:10.5px;color:#333;background:#fafafa;border-top:0}td.chk{width:34px}
    .ek{margin-top:12px}
  </style></head><body>
  <div class="hdr"><h2>TAKIMHANE TALEBİ · TAKIM LİSTESİ</h2><p>${kaynak}</p></div>
  <div class="meta"><div><b>İş Emri:</b> ${esc(ie)||'—'}</div><div><b>Tezgah:</b> ${esc(tezgah)||'—'}</div>
    <div><b>Operasyon:</b> ${esc(op)||'—'}</div><div><b>Talep Eden:</b> ${esc(userName(currentUser))}</div>
    <div><b>Gerekli Zaman:</b> ${esc(zamanTxt)}</div><div><b>Hazırlandı:</b> ${new Date().toLocaleDateString('tr-TR')}</div></div>
  <table><thead><tr><th>#</th><th style="text-align:left">Takım</th><th>Tutucu</th><th>Tutucu Boyu</th><th>Çıkan</th><th>✓</th></tr></thead><tbody>${rows}</tbody></table>
  ${olcum?`<div class="ek"><b>Ölçüm:</b> ${esc(olcum)}</div>`:''}${fixtur?`<div class="ek"><b>Fikstür:</b> ${esc(fixtur)}</div>`:''}
  <script>window.onload=function(){window.print()}<\/script></body></html>`);
  w.document.close();
}
window.printReqToolList=printReqToolList;
(function(){ const b=document.getElementById('reqPrintBtn'); if(b) b.onclick=printReqToolList; try{ placeReqForm(); }catch(e){} })();


/* ── Raporlarda toplu işlem (yetki: bulkrep — Sistem Yöneticisi verir) ── */
const RM_BULK={
  onay:[{k:'onayla',l:'✓ Teslimi Onayla',c:'var(--green)'},{k:'hatirlat',l:'🔔 Onay Hatırlat',c:'var(--amber)'}],
  gec:[], bekle:[{k:'cikar',l:'▶ Beklemeden Çıkar',c:'var(--teal)'}], red:[], iptal:[{k:'geriAl',l:'↺ İptali Geri Al',c:'var(--teal)'}]
};
function rmBulkBar(list){
  const n=_rmSel.size, acts=(RM_BULK[_rmTab]||[]).concat([{k:'mesaj',l:'💬 Toplu Mesaj',c:'var(--blue)'},{k:'excel',l:'⬇ Seçilenler (Excel)',c:'var(--ink-dim)'}]);
  const dis=n?'':'opacity:.45;pointer-events:none;';
  return '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;background:var(--bg2);border:1px solid '+(n?'var(--amber)':'var(--line2)')+';border-radius:10px;padding:9px 12px;margin-bottom:10px">'
    +'<b style="font:700 12px var(--body);color:'+(n?'var(--amber)':'var(--ink-mut)')+'">☑ '+(n?n+' seçili':'Toplu işlem için satır seçin')+'</b>'
    +'<div style="display:flex;gap:6px;flex-wrap:wrap;margin-left:auto">'+acts.map(a=>'<button onclick="rmBulk(\''+a.k+'\')" style="'+dis+'background:transparent;color:'+a.c+';border:1px solid '+a.c+';border-radius:8px;padding:6px 11px;font:600 12px var(--body);cursor:pointer">'+a.l+'</button>').join('')
    +(n?'<button onclick="rmToggleAll(false)" style="background:none;border:none;color:var(--ink-mut);font:600 12px var(--body);cursor:pointer">Temizle</button>':'')+'</div></div>';
}
function rmToggle(id){ if(_rmSel.has(id)) _rmSel.delete(id); else _rmSel.add(id); openReportCenter(); }
function rmToggleAll(on){ if(on) rmList(_rmTab).forEach(r=>_rmSel.add(r.id)); else _rmSel.clear(); openReportCenter(); }
function rmBulk(act){
  if(!canBulkRep()){ notify('Yetki yok','Toplu işlem yetkisini Sistem Yöneticisi verir (Ayarlar → Yetkiler)','err'); return; }
  const sel=rmList(_rmTab).filter(r=>_rmSel.has(r.id)); if(!sel.length){ notify('Seçim yok','Önce satır seçin','err'); return; }
  const n=sel.length, who=actor();
  if(act==='excel'){ try{ const T=RM_TABS[_rmTab]; const aoa=[T.cols].concat(sel.map(r=>T.row(r)));
      const wb=XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(aoa),T.kisa.slice(0,31));
      XLSX.writeFile(wb,'rapor-'+_rmTab+'-secilen-'+new Date().toISOString().slice(0,10)+'.xlsx'); notify('İndirildi',n+' kayıt','ok'); }catch(e){ notify('Hata','Excel oluşturulamadı','err'); } return; }
  let done=0;
  if(act==='onayla'){
    if(!confirm(n+' talebin teslimi yönetici adına ONAYLANACAK.\n\nTakımlar tek tek işaretlenmemiş sayılır; kayıtta "toplu onay — '+who+'" yazar.\n\nDevam edilsin mi?')) return;
    sel.forEach(r=>{ if(r.stage<4||(r.teslimTeyit&&r.teslimTeyit.onay)) return;
      r.teslimTeyit=Object.assign({tools:{}},r.teslimTeyit||{},{onay:true,alan:who+' (toplu onay)',sicil:currentUser.sicil,ts:now(),tamOk:false,toplu:true});
      r.history=r.history||[]; r.history.push({stage:r.stage,ts:now(),by:who,note:'Teslim toplu onaylandı (Raporlar)'});
      r._upd=now(); logAudit('Toplu teslim onayı', r.id, r.id); done++; });
  } else if(act==='hatirlat'){
    const text='🔔 Teslim onayı bekleniyor — takımları kontrol edip teslimi onaylayın.';
    sel.forEach(r=>{ r.mesajlar=r.mesajlar||[]; r.mesajlar.push({by:who,sicil:currentUser.sicil,rol:roleOf(currentUser),ts:now(),text}); r._upd=now();
      try{ notifyMsgTargets(r,text); }catch(e){} try{ pushSend({sicils:ownerSicils(r),title:'🔔 Teslim Onayı Bekleniyor — '+r.id,body:reqLine(r),url:'/?req='+r.id,tag:'rem-'+r.id}); }catch(e){} done++; });
    logAudit('Toplu onay hatırlatması', n+' talep');
  } else if(act==='cikar'){
    if(!confirm(n+' talep beklemeden çıkarılacak. Devam edilsin mi?')) return;
    sel.forEach(r=>{ if(!isHeld(r)) return; r.hold={active:false,note:'',ts:0}; r._upd=now();
      r.history=r.history||[]; r.history.push({stage:r.stage,ts:now(),by:who,note:'Beklemeden toplu çıkarıldı (Raporlar)'}); logAudit('Toplu beklemeden çıkarma', r.id, r.id); done++; });
  } else if(act==='geriAl'){
    if(!confirm(n+' talebin iptali geri alınacak, talepler yeniden aktif olacak. Devam edilsin mi?')) return;
    sel.forEach(r=>{ if(!r.iptal) return; r.iptal=null; r._upd=now(); logAudit('Toplu iptal geri alma', r.id, r.id); done++; });
  } else if(act==='mesaj'){
    const text=(prompt(n+' talebe aynı mesaj gönderilecek:','')||'').trim(); if(!text) return;
    sel.forEach(r=>{ r.mesajlar=r.mesajlar||[]; r.mesajlar.push({by:who,sicil:currentUser.sicil,rol:roleOf(currentUser),ts:now(),text}); r._upd=now(); try{ notifyMsgTargets(r,text); }catch(e){} done++; });
    logAudit('Toplu mesaj', n+' talep · '+text.slice(0,60));
  } else return;
  _rmSel.clear(); save(); notify('Toplu işlem tamam', done+' talep güncellendi','ok'); try{ renderAll(); }catch(e){} openReportCenter();
}
window.rmToggle=rmToggle; window.rmToggleAll=rmToggleAll; window.rmBulk=rmBulk;
window.openReportCenter=openReportCenter; window.rmTab=rmTab; window.rmSetRange=rmSetRange; window.rmQuick=rmQuick; window.exportReportCenter=exportReportCenter;

/* ============ SEED ============ */
function seedDemo(){
  const base=now();
  const set=[
    {isemri:'248130',tezgah:'YT-201',bolum:'Küçük Yatay İşlem',op:'OP30 Yüzey Frezeleme',oncelik:'Acil',stage:0,gz:5,
     tools:[{ad:'Yüzey Freze Ø63',tutucu:'HSK-A63',tutucuBoy:'120',cikanBoy:'45'},{ad:'Kaba Freze Ø25',tutucu:'HSK-A63',tutucuBoy:'95',cikanBoy:'60'}],
     olcum:['Kumpas 0-200'],fixtur:['Mengene 160'],not:'Yüzey kalitesi Ra 1.6 istenmektedir.'},
    {isemri:'248115',tezgah:'YT-101',bolum:'Küçük Yatay İşlem',op:'OP20 Delik Delme',oncelik:'Normal',stage:1,gz:14,
     tools:[{ad:'HM Matkap Ø12',tutucu:'HSK-A63 ER32',tutucuBoy:'100',cikanBoy:'85'}],
     olcum:['Pim Mastar Ø12 H7'],fixtur:[],not:''},
    {isemri:'247890',tezgah:'5E-301',bolum:'Küçük 5 Eksen',op:'OP40 Kontur',oncelik:'Normal',stage:2,gz:26,
     tools:[{ad:'Bilyalı Freze Ø10',tutucu:'HSK-A63',tutucuBoy:'110',cikanBoy:'70'},{ad:'Rayba Ø10 H7',tutucu:'HSK-A63 ER25',tutucuBoy:'90',cikanBoy:'55'}],
     olcum:['Komparatör'],fixtur:['5 eksen kalıp'],not:'Tutucu boyu tezgah limitini aşmamalı.'},
    {isemri:'247801',tezgah:'5E-401',bolum:'Büyük 5 Eksen',op:'OP10 Kaba Talaş',oncelik:'Normal',stage:3,gz:40,
     tools:[{ad:'Tarama Kafası Ø80',tutucu:'HSK-A100',tutucuBoy:'140',cikanBoy:'50'}],
     olcum:[],fixtur:[],not:''},
    {isemri:'247620',tezgah:'YT-201',bolum:'Küçük Yatay İşlem',op:'OP50 Finiş',oncelik:'Kritik',stage:0,gz:-8,
     tools:[{ad:'Finiş Freze Ø16',tutucu:'HSK-A63',tutucuBoy:'105',cikanBoy:'65'}],
     olcum:['Yüzey Pürüzlülük Cihazı'],fixtur:[],not:'Gecikmiş talep — öncelikli hazırlanmalı.'},
    {isemri:'247555',tezgah:'YT-101',bolum:'Küçük Yatay İşlem',op:'OP60 Kılavuz',oncelik:'Normal',stage:4,gz:-30,
     tools:[{ad:'Makine Kılavuzu M10',tutucu:'HSK-A63 Tap',tutucuBoy:'115',cikanBoy:'75'}],
     olcum:['Diş Mastar M10'],fixtur:[],not:''}
  ];
  set.forEach(d=>{
    const gerekli=new Date(base+d.gz*3600000);
    const r={
      id:'TLP-'+new Date().getFullYear()+'-'+String(store.seq).padStart(4,'0'),
      isemri:d.isemri,tezgah:d.tezgah,bolum:d.bolum,op:d.op,
      gerekliZaman:gerekli.toISOString().slice(0,16),oncelik:d.oncelik,
      tools:d.tools.map(t=>Object.assign({erp:false,fis:''},t)),
      olcum:d.olcum,fixtur:d.fixtur,not:d.not,
      stage:d.stage,hold:false,mesajlar:[],
      olusturan:{ad:'Demo',soyad:'Kullanıcı',sicil:'1001'},
      ts:base-(6-d.stage)*3600000,_upd:base,
      history:Array.from({length:d.stage+1},(_,i)=>({stage:i,ts:base-(d.stage-i+1)*3600000,by:'Demo Kullanıcı'}))
    };
    store.reqs.push(r); store.seq++;
  });
  save(false);
}
function seed(){
  // Örnek veri yalnızca şirket kurulmamış yerel kullanımda üretilir.
  // Gerçek şirkette (sunucu modu veya şirket kodu varsa) personel ve
  // tezgah listesini ezmesin — geri bildirimlerdeki "liste kendi kendine
  // değişti" sorununun kaynağı buydu.
  if(tenantCode || SERVER_MODE){ notify('Örnek veri atlandı','Şirket verisi korunuyor — örnek veri yalnızca boş yerel kullanımda yüklenir','err'); return; }
  const base=now();
  const demo=[
    {isemri:'248130',tezgah:'YT-201',op:'OP30 Yüzey Frezeleme',oncelik:'Normal',stage:0,hold:false,
     tools:[{ad:'Yüzey Freze Ø63',tutucu:'HSK-A63',boy:'90',erp:false,fis:''}],
     olcum:['Kumpas 0-200'],fixtur:[],not:'Örnek talep — silebilirsiniz.',gz:6},
  ];
  demo.forEach((d,k)=>{ const gerekli=new Date(base+d.gz*3600000);
    const r={id:'TLP-'+new Date().getFullYear()+'-'+String(store.seq).padStart(4,'0'),isemri:d.isemri,tezgah:d.tezgah,op:d.op,
      gerekliZaman:gerekli.toISOString().slice(0,16),oncelik:d.oncelik,
      tools:d.tools.map(t=>Object.assign({id:uid()},t)),olcum:d.olcum,fixtur:d.fixtur,not:d.not,
      olusturan:{sicil:'1001',ad:'Ahmet Yılmaz'}, teslimTeyit:null,
      stage:d.stage,hold:d.hold?{active:true,note:d.hold,ts:base-600000}:{active:false,note:'',ts:0},
      createdAt:base-(k+1)*5400000,_upd:base-k*60000,
      history:Array.from({length:d.stage+1},(_,i)=>({stage:i,ts:base-(d.stage-i+1)*5400000,by:(i===0?'Ahmet Yılmaz':(k%2?'Ayşe Kaya':'Fatma Çelik'))}))};
    store.reqs.unshift(r); store.seq++; });
  if((store.config.personnel||[]).filter(p=>normRole(p.rol)!=='yonetici').length===0){
    store.config.personnel.push(
      {sicil:'1001',ad:'Ahmet',soyad:'Yılmaz',rol:'Üretim',bolum:'Büyük Yatay İşlem',pin:''},
      {sicil:'1002',ad:'Mehmet',soyad:'Demir',rol:'Üretim',bolum:'Küçük Yatay İşlem',pin:''},
      {sicil:'2001',ad:'Ayşe',soyad:'Kaya',rol:'Takımhane',bolum:'',pin:''},
      {sicil:'2002',ad:'Fatma',soyad:'Çelik',rol:'Takımhane',bolum:'',pin:''},
      {sicil:'3001',ad:'Erhan',soyad:'Meydan',rol:'NC Mühendis',bolum:'',pin:''}
    ); store.cfgUpd=now();
  }
  if(!catalog().length){ store.config.catalog=[
    {kod:'03828',tanim:'HSK63-ALINKAMA-022-130',tip:'Tutucu',stok:4},
    {kod:'STM4100-001',tanim:'Ø50 XPET GÖVDE',tip:'Gövde',stok:2},
    {kod:'TK3642',tanim:'XPET140420FRPSIN15K(R:2,00)',tip:'Uç',stok:0},
    {kod:'06025',tanim:'HSK63-MOD-M12-051',tip:'Tutucu',stok:3},
    {kod:'STM4048-001',tanim:'Ø25 XPET GÖVDE',tip:'Gövde',stok:1},
    {kod:'TK3191',tanim:'XPET140430FRPSIN15K(R:3,00)',tip:'Uç',stok:6},
    {kod:'SCF071A',tanim:'Ø25X103X180 AL FREZE',tip:'Freze',stok:5},
    {kod:'SCF165A',tanim:'Ø16R5X100 Z3 AL FREZE',tip:'Freze',stok:2}
  ]; store.cfgUpd=now(); }
  if(!(store.cards&&store.cards.length)){
    store.cards=[{ id:'OK-'+new Date().getFullYear()+'-0001', docNo:'KS/TL/ÜRT/OK/1270-0', urunAgaci:'2',
      firma:'A Firması', hazirlayan:'Demo Mühendis', parcaNo:'PRC-1001-REV-A', onay:'', parcaAd:'LUG FITTING', ilkYayin:'', rev:'',
      takimlar:[
        {ad:'1. TAKIM',tutucuBoyu:'',components:[{tanim:'H6146',hmsKod:'H6146'},{tanim:'HSK63-ALINKAMA-022-130',hmsKod:'03828'},{tanim:'Ø50 XPET GÖVDE',hmsKod:'STM4100-001'},{tanim:'XPET140420FRPSIN15K(R:2,00)',hmsKod:'TK3642',takimOmru:'1000'}]},
        {ad:'2. TAKIM',tutucuBoyu:'',components:[{tanim:'HSK63-MOD-M12-051',hmsKod:'06025'},{tanim:'Ø25 XPET GÖVDE',hmsKod:'STM4048-001'},{tanim:'XPET140430FRPSIN15K(R:3,00)',hmsKod:'TK3191',takimOmru:'1000'}]},
        {ad:'3. TAKIM',tutucuBoyu:'',components:[{tanim:'HSK63-ER40centro-3/26-80',hmsKod:'04014'},{tanim:'Ø25X103X180 AL FREZE',hmsKod:'SCF071A',minHelis:'100',cikanBoy:'128',takimOmru:'1000'}]},
        {ad:'4. TAKIM',tutucuBoyu:'',components:[{tanim:'HSK63-RUL-020-090',hmsKod:'03963'},{tanim:'Ø16R5X100 Z3 AL FREZE',hmsKod:'SCF165A',minHelis:'25',cikanBoy:'50',takimOmru:'1000'}]}
      ], createdBy:'Erhan Meydan', createdAt:base, _upd:base }];
    store.cardSeq=2;
  }
  save(); renderAll(); notify('Örnek veriler yüklendi','5 talep · 1 operasyon kartı · demo personel','ok');
}

/* ============ INIT ============ */
load(); ensureAdmin(); restoreLogin(); refreshConfigUI(); addToolRow(); store.deleted=store.deleted||{}; applyBrandLogo();
if(SERVER_MODE){
  renderUserBox();
  if(currentUser){ applyRoleUI(); renderAll(); } else { renderAll(); openLogin(); }
  serverStatus(false);
  if(authToken){ refreshLicense(); serverLoad().then(()=>{ ensureAdmin(); if(currentUser){ const p=getPerson(currentUser.sicil); if(p) currentUser=p; } renderUserBox(); if(currentUser){ applyRoleUI(); escalateScan(); } if(document.getElementById('loginOverlay').classList.contains('open')) renderLogin(); maybeDeepLink(); }); }
  /* Uygulama arka plandayken / ekran kapalıyken yoklama yapılmaz (bildirimler
     ayrı kanaldan gelir); öne gelince hemen eşitlenir. Lisans dakikada bir. */
  /* v247 — bant genişliği: ekrana dokunulan son 3 dakikada 3 sn'de bir, ekran boşta duruyorsa 12 sn'de bir eşitlenir
     (duvardaki/masadaki sürekli açık ekranlar gün boyu 3 sn'de bir sorgu atıyordu). Lisans ~dakikada bir. */
  let _pollN=0, _pollTick=0; window._lastAct=Date.now();
  ['pointerdown','keydown','touchstart','wheel'].forEach(ev=>document.addEventListener(ev,()=>{ window._lastAct=Date.now(); },{passive:true,capture:true}));
  _pollTimer=setInterval(()=>{ if(!authToken || document.hidden) return;
    const idle=Date.now()-window._lastAct>180000; if(idle&&(_pollTick++%4)!==0) return; if(!idle) _pollTick=0;
    serverLoad().then(()=>{ if(pendingReq()&&currentUser) maybeDeepLink(); });
    if((_pollN++%(idle?5:20))===0) refreshLicense(); }, 3000);
  if(!window._visSyncBound){ window._visSyncBound=1;
    document.addEventListener('visibilitychange',()=>{ if(!document.hidden && authToken){ serverLoad(); refreshLicense(); } }); }
  // Sunucu gerçekten var mı? Yoksa otomatik yerel moda düş (Netlify gibi statik barındırmada giriş çalışsın).
  fetch('api/health',{cache:'no-store'}).then(r=>r.json()).then(d=>{ if(!d||!d.ok) goOffline(); }).catch(()=>goOffline());
} else {
  if(!store.reqs.length && !tenantCode){ seed(); }
  renderUserBox();
  if(currentUser){ applyRoleUI(); renderAll(); maybeDeepLink(); } else { renderAll(); openLogin(); }
  if(fileSync.supported()){ fileSync.loadSaved().then(()=>{ if(document.getElementById('loginOverlay').classList.contains('open')) renderLogin(); }); }
}

/* ============ OTOMATİK SÜRÜM KONTROLÜ ============ */
/* Sen Netlify'a yeni sürüm yükleyince (APP_VERSION + version.json artırılmış olarak),
   açık olan tüm cihazlarda alttan "Yeni sürüm var" şeridi çıkar; tek dokunuşla güncellerler. */
let _updateShown=false;
function showUpdateBar(newVer){
  if(_updateShown) return; _updateShown=true;
  const bar=document.createElement('div');
  bar.id='updateBar';
  bar.style.cssText='position:fixed;left:50%;top:calc(env(safe-area-inset-top, 0px) + 14px);bottom:auto;transform:translateX(-50%);z-index:99999;display:flex;align-items:center;gap:14px;background:#ffb020;color:#10141b;padding:13px 16px 13px 18px;border-radius:14px;box-shadow:0 12px 34px rgba(0,0,0,.4);font-family:"IBM Plex Sans",system-ui,sans-serif;max-width:calc(100vw - 28px)';
  bar.innerHTML='<div style="line-height:1.35"><div style="font-weight:700;font-size:14px">🔄 Yeni sürüm hazır</div><div style="font-size:11.5px;opacity:.72;font-weight:600">Güncellemek için dokun</div></div>'
    +'<button id="updateBtn" style="border:0;background:#10141b;color:#ffb020;font-weight:700;font-size:13px;font-family:inherit;padding:11px 18px;border-radius:10px;cursor:pointer;white-space:nowrap">Güncelle</button>'
    +'<button id="updateLater" style="border:0;background:transparent;color:#10141b;font-size:20px;line-height:1;cursor:pointer;padding:4px 6px;opacity:.6">×</button>';
  document.body.appendChild(bar);
  document.getElementById('updateBtn').onclick=async()=>{
    try{ if('serviceWorker' in navigator){ const r=await navigator.serviceWorker.getRegistration(); if(r) await r.update(); } }catch(e){}
    try{ if(window.caches){ const ks=await caches.keys(); await Promise.all(ks.map(k=>caches.delete(k))); } }catch(e){}
    location.reload();
  };
  document.getElementById('updateLater').onclick=()=>{ bar.remove(); _updateShown=false; };
}
function checkVersion(){
  fetch('version.json?t='+Date.now(),{cache:'no-store'})
    .then(r=>r.ok?r.json():null)
    .then(d=>{ if(d && d.version && d.version!==APP_VERSION) showUpdateBar(d.version); })
    .catch(()=>{});
}
checkVersion();
setInterval(checkVersion, 300000);   // v247: 5 dakikada bir (ve uygulama öne gelince)
document.addEventListener('visibilitychange',()=>{ if(!document.hidden) checkVersion(); });

/* ============ MOBİL HIZLI TALEP SİHİRBAZI (B) ============ */
/* Telefonda eldivenli el için: dev butonlar, 3 adım. Mevcut formu doldurup
   submitReq'i tetikler — tüm doğrulama/kayıt/senkron mantığı aynen korunur. */
(function(){
  const C={amber:'#ffb020',teal:'#22c2a6',red:'#ff5a5a',blue:'#4ea3ff',ink:'#e8eef6',dim:'#9fb0c4',
    panel:'#161c26',panel2:'#1c2430',line:'#2c3849',bg:'#10141b',deep:'#0a0d12'};
  const wiz={open:false,step:0,isemri:'',aparat:false,tezgah:'',oncelik:'Normal',op:'',not:'',tarih:'',saat:'',tools:[],olcum:''};

  // ---- Stil (yalnızca pseudo-durumlar + animasyon) ----
  const st=document.createElement('style');
  st.textContent=`
  @keyframes wizUp{from{transform:translateY(100%)}to{transform:translateY(0)}}
  @keyframes wizFade{from{opacity:0}to{opacity:1}}
  #wizFab{transition:transform .12s ease, box-shadow .12s ease}
  #wizFab:active{transform:scale(.94)}
  .wizKey:active{background:${C.amber}!important;color:${C.bg}!important}
  .wizBig:active{transform:scale(.97)}
  .wizChip:active{transform:scale(.97)}
  #wizSheet{animation:wizUp .26s cubic-bezier(.22,.61,.36,1)}
  #wizOverlay{animation:wizFade .18s ease}
  .wizScroll::-webkit-scrollbar{width:0}
  `;
  document.head.appendChild(st);

  // ---- FAB ----
  const fab=document.createElement('button');
  fab.id='wizFab';
  fab.style.cssText=`position:fixed;right:18px;bottom:20px;z-index:9000;display:none;align-items:center;gap:9px;
    background:${C.amber};color:${C.bg};border:0;border-radius:30px;padding:15px 22px 15px 18px;
    font-family:Oswald,system-ui,sans-serif;font-weight:700;font-size:16px;text-transform:uppercase;letter-spacing:.5px;
    box-shadow:0 12px 28px rgba(255,176,32,.45);cursor:pointer`;
  fab.innerHTML='<span style="font-size:23px;line-height:.7;font-weight:300">+</span> Hızlı Talep';
  fab.onclick=openWizard;
  document.body.appendChild(fab);

  // ---- QR OKU FAB (Hızlı Talep'in üstünde) ----
  const qrFab=document.createElement('button');
  qrFab.id='qrFab';
  qrFab.style.cssText=`position:fixed;right:18px;bottom:84px;z-index:9000;display:none;align-items:center;gap:9px;
    background:${C.teal};color:#08120f;border:0;border-radius:30px;padding:14px 22px 14px 18px;
    font-family:Oswald,system-ui,sans-serif;font-weight:700;font-size:16px;text-transform:uppercase;letter-spacing:.5px;
    box-shadow:0 12px 28px rgba(34,194,166,.42);cursor:pointer;transition:transform .12s ease`;
  qrFab.innerHTML='<span style="font-size:19px;line-height:.7">📷</span> QR Oku';
  qrFab.onclick=openQrScan;
  document.body.appendChild(qrFab);
  function updateQrFab(){ try{ qrFab.style.display=(typeof canReceive==='function'&&(canReceive()||canToolroom()||isMaster()))?'flex':'none'; }catch(e){ qrFab.style.display='none'; } }
  window.updateQrFab=updateQrFab;

  // ---- QR tarama overlay ----
  let qrStream=null, qrTimer=null, qrDetector=null;
  function ensureQrOverlay(){
    let ov=document.getElementById('qrScanOverlay'); if(ov) return ov;
    ov=document.createElement('div'); ov.id='qrScanOverlay';
    ov.style.cssText='display:none;position:fixed;inset:0;z-index:99995;background:#05070a;flex-direction:column;align-items:center;justify-content:center';
    ov.innerHTML=`
      <button id="qrScanClose" style="position:absolute;top:16px;right:18px;z-index:3;background:rgba(28,36,48,.8);color:#fff;border:1px solid #3a4a60;border-radius:50%;width:46px;height:46px;font-size:22px;cursor:pointer">×</button>
      <div style="position:absolute;top:22px;left:0;right:0;text-align:center;color:#fff;font:700 18px Oswald,sans-serif;text-transform:uppercase;letter-spacing:1px">QR Kodu Okut</div>
      <div style="position:relative;width:min(82vw,360px);aspect-ratio:1;border-radius:22px;overflow:hidden;background:#10141b">
        <video id="qrVideo" playsinline muted style="width:100%;height:100%;object-fit:cover"></video>
        <div style="position:absolute;inset:14px;border:3px solid rgba(34,194,166,.9);border-radius:16px;box-shadow:0 0 0 100vmax rgba(5,7,10,.35)"></div>
      </div>
      <div id="qrScanHint" style="color:#9fb0c4;font:500 14px 'IBM Plex Sans',sans-serif;margin-top:18px;text-align:center;max-width:80vw">Kamerayı talep etiketindeki QR'a doğrult</div>
      <div style="margin-top:18px;display:flex;flex-direction:column;align-items:center;gap:10px">
        <div style="color:#6b7d93;font:600 11px 'IBM Plex Mono';letter-spacing:1px">— VEYA ELLE GİR —</div>
        <div style="display:flex;gap:8px">
          <input id="qrManualInput" placeholder="TLP-2026-0001" style="background:#10141b;border:1px solid #3a4a60;border-radius:10px;padding:12px 14px;color:#e8eef6;font:600 15px 'IBM Plex Mono';width:190px;outline:none">
          <button id="qrManualGo" style="background:${C.teal};color:#08120f;border:0;border-radius:10px;padding:0 18px;font:700 14px Oswald;text-transform:uppercase;cursor:pointer">Aç</button>
        </div>
      </div>`;
    document.body.appendChild(ov);
    ov.querySelector('#qrScanClose').onclick=closeQrScan;
    ov.querySelector('#qrManualGo').onclick=()=>{ const v=ov.querySelector('#qrManualInput').value.trim(); if(v) handleScannedReq(v); };
    ov.querySelector('#qrManualInput').addEventListener('keydown',e=>{ if(e.key==='Enter'){ const v=e.target.value.trim(); if(v) handleScannedReq(v); } });
    return ov;
  }
  function parseReqId(text){ if(!text) return ''; text=(''+text).trim();
    try{ const u=new URL(text); const q=u.searchParams.get('req'); if(q) return q; }catch(e){}
    const m=text.match(/[?&]req=([^&\s]+)/i); if(m) return decodeURIComponent(m[1]);
    return text; }
  function handleScannedReq(raw){
    const id=parseReqId(raw); if(!id) return;
    const open=()=>{ const r=store.reqs.find(x=>x.id===id); if(r){ closeQrScan(); if(r.stage>=4){ if(canReceive()||canToolroom()||isMaster()) openQRTeslim(id); else openModal(id); } else openModal(id); return true; } return false; };
    if(open()) return;
    const hint=document.getElementById('qrScanHint'); if(hint){ hint.textContent='Talep aranıyor…'; hint.style.color='#ffb020'; }
    if(SERVER_MODE && authToken){ serverLoad().then(()=>{ if(!open()){ if(hint){ hint.textContent='Talep bulunamadı: '+id+' — silinmiş olabilir.'; hint.style.color='#ff5a5a'; } } }); }
    else if(hint){ hint.textContent='Talep bulunamadı: '+id; hint.style.color='#ff5a5a'; }
  }
  async function openQrScan(){
    const ov=ensureQrOverlay(); ov.style.display='flex';
    const hint=ov.querySelector('#qrScanHint'); hint.style.color='#9fb0c4'; hint.textContent="Kamerayı talep etiketindeki QR'a doğrult";
    const video=ov.querySelector('#qrVideo');
    if(!('BarcodeDetector' in window)){ hint.textContent='Bu cihazda otomatik tarama yok — talep numarasını elle girin.'; }
    try{
      qrStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}});
      video.srcObject=qrStream; await video.play();
    }catch(e){ hint.textContent='Kameraya erişilemedi — izin verin ya da numarayı elle girin.'; hint.style.color='#ffb020'; return; }
    if('BarcodeDetector' in window){
      try{ qrDetector=new BarcodeDetector({formats:['qr_code']}); }catch(e){ qrDetector=null; }
      if(qrDetector){ qrTimer=setInterval(async()=>{
        try{ const codes=await qrDetector.detect(video); if(codes&&codes.length){ const val=codes[0].rawValue; if(val){ clearInterval(qrTimer); qrTimer=null; handleScannedReq(val); } } }catch(e){}
      }, 350); }
    }
  }
  function closeQrScan(){ const ov=document.getElementById('qrScanOverlay'); if(ov) ov.style.display='none';
    if(qrTimer){ clearInterval(qrTimer); qrTimer=null; }
    if(qrStream){ qrStream.getTracks().forEach(t=>t.stop()); qrStream=null; } }
  window.openQrScan=openQrScan;

function updateWizFab(){ try{ fab.style.display = (typeof canCreate==='function'&&canCreate())?'flex':'none'; }catch(e){ fab.style.display='none'; } updateQrFab(); }
  window.updateWizFab=updateWizFab;
  // renderUserBox login/logout'ta çağrılıyor → FAB görünürlüğünü oraya bağla
  if(typeof renderUserBox==='function'){ const _o=renderUserBox; renderUserBox=function(){ _o.apply(this,arguments); updateWizFab(); }; }

  // ---- Overlay iskeleti ----
  const ov=document.createElement('div');
  ov.id='wizOverlay';
  ov.style.cssText=`position:fixed;inset:0;z-index:9500;display:none;background:rgba(5,7,10,.74);backdrop-filter:blur(2px)`;
  ov.innerHTML=`<div id="wizSheet" style="position:absolute;left:0;right:0;bottom:0;max-width:560px;margin:0 auto;height:92vh;
      background:${C.bg};border-radius:22px 22px 0 0;box-shadow:0 -18px 50px rgba(0,0,0,.5);display:flex;flex-direction:column;overflow:hidden">
    <div style="flex:none;padding:14px 18px 12px">
      <div style="display:flex;align-items:center;gap:14px">
        <button id="wizClose" style="border:0;background:transparent;color:${C.dim};font-size:24px;line-height:1;cursor:pointer;padding:2px 6px">✕</button>
        <div id="wizBars" style="flex:1;display:flex;gap:6px"></div>
        <div id="wizStepNo" style="font-family:'IBM Plex Mono',monospace;font-weight:600;font-size:12px;color:${C.dim}">1/4</div>
      </div>
    </div>
    <div id="wizBody" class="wizScroll" style="flex:1;overflow-y:auto;padding:6px 20px 12px"></div>
    <div id="wizFoot" style="flex:none;padding:12px 18px calc(14px + env(safe-area-inset-bottom));border-top:1px solid ${C.line};background:${C.panel}"></div>
  </div>`;
  document.body.appendChild(ov);
  ov.addEventListener('click',e=>{ if(e.target===ov) closeWizard(); });
  document.getElementById('wizClose').onclick=closeWizard;

  function openWizard(){
    if(typeof canCreate==='function' && !canCreate()){ if(typeof notify==='function') notify('Yetki yok','Talep oluşturma yetkiniz yok','err'); return; }
    wiz.tarih=''; wiz.saat=''; wiz.tools=[]; wiz.olcum='';
    if(typeof editingId!=='undefined') editingId=null;
    wiz.open=true; wiz.step=0; wiz.isemri=''; wiz.aparat=false; wiz.tezgah=''; wiz.oncelik='Normal'; wiz.op=''; wiz.not='';
    ov.style.display='block'; document.body.style.overflow='hidden'; render();
  }
  function closeWizard(){ wiz.open=false; ov.style.display='none'; document.body.style.overflow=''; }
  window.openWizard=openWizard;

  function bars(){ const b=document.getElementById('wizBars'); b.innerHTML='';
    for(let i=0;i<4;i++){ const s=document.createElement('span'); s.style.cssText=`flex:1;height:4px;border-radius:2px;background:${i<=wiz.step?C.amber:C.line}`; b.appendChild(s); }
    document.getElementById('wizStepNo').textContent=(wiz.step+1)+'/4'; }

  function machineGroups(){
    let deps=(store.config&&store.config.departments)||[];
    try{ if(typeof deptScoped==='function'&&deptScoped()){ deps=deps.filter(d=>isMyDept(d.name)); } }catch(e){}
    return deps;
  }

  function render(){
    bars();
    const body=document.getElementById('wizBody'), foot=document.getElementById('wizFoot');
    if(wiz.step===0) renderStep1(body,foot);
    else if(wiz.step===1) renderStep2(body,foot);
    else if(wiz.step===2) renderStep3(body,foot);
    else renderStep4(body,foot);
  }

  const H=(t,s)=>`<div style="font-family:Oswald,system-ui;font-weight:700;font-size:23px;text-transform:uppercase;letter-spacing:.4px;color:${C.ink};margin-top:8px">${t}</div>`+
    (s?`<div style="font-size:13px;color:${C.dim};margin-top:7px;font-weight:500">${s}</div>`:'');

  // STEP 1 — İş Emri + Aparat
  function renderStep1(body,foot){
    const filled=wiz.isemri.length;
    const cells=Array.from({length:6},(_,i)=>{
      const ch=wiz.isemri[i]; const active=i===filled&&!wiz.aparat;
      return `<span style="flex:1;text-align:center;font-family:'IBM Plex Mono',monospace;font-weight:600;font-size:30px;color:${ch?C.ink:C.line};
        padding:10px 0;border-bottom:2px solid ${active?C.amber:C.line}">${ch||'•'}</span>`;
    }).join('');
    body.innerHTML=H('İş Emri Numarası','6 haneli numarayı gir — ya da aparat talebi seç')+
      (wiz.aparat
        ? `<div style="margin:30px 0;text-align:center;padding:34px;border:1.5px dashed ${C.teal};border-radius:16px;background:rgba(34,194,166,.08)">
             <div style="font-family:Oswald;font-weight:700;font-size:26px;color:${C.teal};text-transform:uppercase">APARAT</div>
             <div style="font-size:12.5px;color:${C.dim};margin-top:8px">İş emri numarası olmadan talep</div></div>`
        : `<div style="display:flex;gap:6px;margin:26px 0 6px">${cells}</div>`)+
      `<button id="wizAparat" class="wizBig" style="width:100%;margin-top:10px;border:1px solid ${wiz.aparat?C.teal:C.line};
        background:${wiz.aparat?'rgba(34,194,166,.14)':'transparent'};color:${wiz.aparat?C.teal:C.dim};border-radius:12px;padding:14px;
        font-family:'IBM Plex Sans';font-weight:600;font-size:14px;cursor:pointer;transition:transform .1s">
        ${wiz.aparat?'✓ ':''}Aparat — iş emri yok</button>`;
    // numpad
    if(!wiz.aparat){
      const pad=document.createElement('div');
      pad.style.cssText='display:grid;grid-template-columns:repeat(3,1fr);gap:9px;margin-top:18px';
      ['1','2','3','4','5','6','7','8','9','','0','⌫'].forEach(k=>{
        const cell=document.createElement('button');
        if(k===''){ cell.style.cssText='visibility:hidden'; cell.disabled=true; }
        else{
          cell.className='wizKey';
          cell.textContent=k;
          cell.style.cssText=`border:0;background:${k==='⌫'?'transparent':C.panel2};color:${k==='⌫'?C.red:C.ink};
            border-radius:12px;padding:18px 0;font-family:'IBM Plex Mono',monospace;font-weight:600;font-size:24px;cursor:pointer`;
          cell.onclick=()=>{ if(k==='⌫'){ wiz.isemri=wiz.isemri.slice(0,-1); } else if(wiz.isemri.length<6){ wiz.isemri+=k; } render(); };
        }
        pad.appendChild(cell);
      });
      body.appendChild(pad);
    }
    document.getElementById('wizAparat').onclick=()=>{ wiz.aparat=!wiz.aparat; if(wiz.aparat) wiz.isemri=''; render(); };
    const ok = wiz.aparat || wiz.isemri.length===6;
    foot.innerHTML='';
    foot.appendChild(nextBtn(ok,'Devam →',()=>{ wiz.step=1; render(); }));
  }

  // STEP 2 — Tezgah
  function renderStep2(body,foot){
    const groups=machineGroups();
    let html=H('Tezgah Seç','Talebin hangi tezgah için');
    if(!groups.length){ html+=`<div style="margin-top:24px;color:${C.dim};font-size:13px">Tanımlı tezgah yok. ⚙ Ayarlar'dan ekleyin.</div>`; }
    groups.forEach(d=>{
      html+=`<div style="font-family:'IBM Plex Mono',monospace;font-weight:600;font-size:11px;letter-spacing:1px;text-transform:uppercase;color:${C.dim};margin:20px 0 10px">${esc(d.name)}</div>
        <div style="display:flex;flex-wrap:wrap;gap:9px">`+
        (d.machines||[]).map(m=>{ const sel=wiz.tezgah===m;
          return `<button class="wizChip" data-m="${esc(m)}" style="border:1px solid ${sel?C.amber:C.line};
            background:${sel?'rgba(255,176,32,.14)':C.panel};color:${sel?C.amber:C.ink};border-radius:24px;
            padding:13px 18px;font-family:'IBM Plex Sans';font-weight:600;font-size:14.5px;cursor:pointer;transition:transform .1s">${esc(m)}</button>`;
        }).join('')+`</div>`;
    });
    body.innerHTML=html;
    body.querySelectorAll('.wizChip').forEach(b=>b.onclick=()=>{ wiz.tezgah=b.getAttribute('data-m'); render(); });
    foot.innerHTML='';
    const wrap=document.createElement('div'); wrap.style.cssText='display:flex;gap:10px';
    wrap.appendChild(backBtn(()=>{ wiz.step=0; render(); }));
    wrap.appendChild(nextBtn(!!wiz.tezgah,'Devam →',()=>{ wiz.step=2; render(); }));
    foot.appendChild(wrap);
  }

  // STEP 3 — Gerekli Zaman + Takımlar
  function renderStep3(body,foot){
    if(!wiz.tarih){ const d=new Date(Date.now()+24*3600*1000); wiz.tarih=d.toISOString().slice(0,10); }
    if(!wiz.saat) wiz.saat='08:00';
    const holders=(store.config&&store.config.holders)||[];
    const lbl=(t,o)=>`<div style="font-family:'IBM Plex Sans';font-weight:600;font-size:11px;text-transform:uppercase;letter-spacing:.7px;color:${C.dim};margin:20px 0 8px">${t}${o?' <span style="opacity:.6;text-transform:none;letter-spacing:0">(opsiyonel)</span>':''}</div>`;
    const inp=`background:${C.panel};border:1px solid ${C.line};border-radius:11px;padding:14px;color:${C.ink};font-family:'IBM Plex Sans';font-size:15px;outline:none;box-sizing:border-box`;

    body.innerHTML=H('Gerekli Zaman','Takım tezgahta ne zaman lazım')+
      `<div style="display:flex;gap:9px;margin-top:16px">
        <input id="wizTarih" type="date" value="${wiz.tarih}" style="flex:1;${inp}" onclick="try{this.showPicker()}catch(e){}">
        <input id="wizSaat" type="time" value="${wiz.saat}" style="width:118px;${inp}">
      </div>
      <div id="wizZamanWarn" style="display:none;font-size:12.5px;color:${C.red};margin-top:8px"></div>`+
      lbl('Takımlar',true)+
      `<div id="wizToolList" style="display:flex;flex-direction:column;gap:9px"></div>
      <button id="wizAddTool" class="wizBig" style="width:100%;margin-top:10px;border:1px dashed ${C.line};background:transparent;color:${C.teal};border-radius:12px;padding:14px;font-family:'IBM Plex Sans';font-weight:600;font-size:14px;cursor:pointer">+ Takım Ekle</button>
      <div style="font-size:12px;color:${C.dim};margin-top:9px;line-height:1.6">Boş bırakabilirsin — takımhane operasyon kartından tamamlar.</div>
      <div style="font-family:'IBM Plex Sans';font-weight:600;font-size:11px;text-transform:uppercase;letter-spacing:.7px;color:${C.dim};margin:20px 0 8px">📏 Ölçüm Ekipmanı <span style="opacity:.6;text-transform:none;letter-spacing:0">(opsiyonel)</span></div>
      <input id="wizOlcum" value="${esc(wiz.olcum||'')}" oninput="wiz.olcum=this.value" placeholder="ör. Kumpas 0-200, Ø12 H7 tampon mastar" autocomplete="off" style="width:100%;background:${C.panel};border:1px solid ${C.line};border-radius:11px;padding:14px;color:${C.ink};font-family:'IBM Plex Sans';font-size:15px;outline:none;box-sizing:border-box">
      <div style="font-size:12px;color:${C.dim};margin-top:7px;line-height:1.5">Yalnızca ölçüm ekipmanı için de talep açabilirsin — takım eklemen gerekmez.</div>
      <datalist id="wizHolderDL">${holders.map(h=>`<option value="${esc(h)}">`).join('')}</datalist>`;

    function drawTools(){
      const box=document.getElementById('wizToolList'); box.innerHTML='';
      wiz.tools.forEach((t,i)=>{
        const row=document.createElement('div');
        row.style.cssText=`background:${C.panel};border:1px solid ${C.line};border-radius:12px;padding:11px 12px;display:flex;flex-direction:column;gap:8px`;
        row.innerHTML=`<div style="display:flex;align-items:center;gap:8px">
            <span style="font-family:'IBM Plex Mono';font-size:11px;color:${C.dim};font-weight:600">#${i+1}</span>
            <input data-f="ad" value="${esc(t.ad||'')}" placeholder="Takım kodu / adı" style="flex:1;background:${C.panel2};border:1px solid ${C.line};border-radius:9px;padding:11px;color:${C.ink};font-family:'IBM Plex Sans';font-size:14.5px;outline:none;box-sizing:border-box">
            <button data-x="1" style="border:0;background:transparent;color:${C.red};font-size:22px;line-height:1;cursor:pointer;padding:2px 6px">×</button>
          </div>
          <input data-f="tutucu" list="wizHolderDL" value="${esc(t.tutucu||'')}" placeholder="Tutucu" style="background:${C.panel2};border:1px solid ${C.line};border-radius:9px;padding:11px;color:${C.ink};font-family:'IBM Plex Sans';font-size:14.5px;outline:none;box-sizing:border-box;width:100%">
          <div style="display:flex;gap:8px">
            <input data-f="tutucuBoy" type="number" inputmode="numeric" value="${esc(t.tutucuBoy||'')}" placeholder="Tutucu boyu (mm)" style="flex:1;background:${C.panel2};border:1px solid ${C.line};border-radius:9px;padding:11px;color:${C.ink};font-family:'IBM Plex Sans';font-size:14.5px;outline:none;box-sizing:border-box">
            <input data-f="boy" type="number" inputmode="numeric" value="${esc(t.boy||'')}" placeholder="Çıkan boy (mm)" style="flex:1;background:${C.panel2};border:1px solid ${C.line};border-radius:9px;padding:11px;color:${C.ink};font-family:'IBM Plex Sans';font-size:14.5px;outline:none;box-sizing:border-box">
          </div>`;
        row.querySelectorAll('[data-f]').forEach(el=>{ el.oninput=()=>{ wiz.tools[i][el.getAttribute('data-f')]=el.value; }; });
        row.querySelector('[data-x]').onclick=()=>{ wiz.tools.splice(i,1); drawTools(); };
        box.appendChild(row);
      });
    }
    drawTools();
    document.getElementById('wizAddTool').onclick=()=>{ wiz.tools.push({ad:'',tutucu:'',tutucuBoy:'',boy:''}); drawTools(); };

    const warn=document.getElementById('wizZamanWarn');
    function chk(){
      wiz.tarih=document.getElementById('wizTarih').value;
      wiz.saat=document.getElementById('wizSaat').value;
      if(!wiz.tarih||!wiz.saat){ warn.style.display='none'; return false; }
      const t=new Date(wiz.tarih+'T'+wiz.saat);
      if(t.getTime()<Date.now()){ warn.textContent='⚠ Geçmiş bir zaman seçtin.'; warn.style.display='block'; }
      else{
        const h=(t.getTime()-Date.now())/3600000;
        if(h<24){ warn.textContent='⚠ 24 saatten kısa süre — takımhane yetişemeyebilir.'; warn.style.color=C.amber; warn.style.display='block'; }
        else warn.style.display='none';
      }
      return true;
    }
    ['wizTarih','wizSaat'].forEach(id=>{ const el=document.getElementById(id); el.onchange=()=>{ chk(); refoot(); }; el.oninput=()=>{ chk(); refoot(); }; });

    function refoot(){
      foot.innerHTML='';
      const wrap=document.createElement('div'); wrap.style.cssText='display:flex;gap:10px';
      wrap.appendChild(backBtn(()=>{ wiz.step=1; render(); }));
      wrap.appendChild(nextBtn(!!(wiz.tarih&&wiz.saat),'Devam →',()=>{ wiz.step=3; render(); }));
      foot.appendChild(wrap);
    }
    chk(); refoot();
  }

  // STEP 4 — Öncelik + opsiyonel operasyon/not + gönder
  function renderStep4(body,foot){
    const pris=[['Normal',C.blue],['Acil',C.amber],['Kritik',C.red]];
    body.innerHTML=H('Öncelik & Gönder','')+
      `<div style="display:flex;gap:9px;margin:18px 0 4px">`+
      pris.map(([p,col])=>{ const sel=wiz.oncelik===p;
        return `<button class="wizBig" data-p="${p}" style="flex:1;border:1.5px solid ${sel?col:C.line};
          background:${sel?col+'22':'transparent'};color:${sel?col:C.dim};border-radius:13px;padding:15px 4px;
          font-family:Oswald;font-weight:700;font-size:16px;text-transform:uppercase;letter-spacing:.4px;cursor:pointer;transition:transform .1s">${p}</button>`;
      }).join('')+`</div>
      <div style="font-family:'IBM Plex Sans';font-weight:600;font-size:11px;text-transform:uppercase;letter-spacing:.7px;color:${C.dim};margin:22px 0 8px">Operasyon <span style="opacity:.6;text-transform:none;letter-spacing:0">(opsiyonel)</span></div>
      <input id="wizOp" value="${esc(wiz.op)}" placeholder="örn. OP30 Frezeleme" style="width:100%;box-sizing:border-box;background:${C.panel};border:1px solid ${C.line};border-radius:11px;padding:14px;color:${C.ink};font-family:'IBM Plex Sans';font-size:15px;outline:none">
      <div style="font-family:'IBM Plex Sans';font-weight:600;font-size:11px;text-transform:uppercase;letter-spacing:.7px;color:${C.dim};margin:18px 0 8px">Not <span style="opacity:.6;text-transform:none;letter-spacing:0">(opsiyonel)</span></div>
      <textarea id="wizNot" placeholder="Setup notu, özel uyarı..." style="width:100%;box-sizing:border-box;min-height:74px;background:${C.panel};border:1px solid ${C.line};border-radius:11px;padding:14px;color:${C.ink};font-family:'IBM Plex Sans';font-size:15px;outline:none;resize:none">${esc(wiz.not)}</textarea>
      <div style="margin-top:20px;padding:14px 16px;background:${C.panel};border:1px solid ${C.line};border-radius:13px">
        <div style="font-family:'IBM Plex Mono';font-size:11px;color:${C.dim};text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px">Özet</div>
        <div style="display:flex;justify-content:space-between;font-size:14px;color:${C.ink};padding:3px 0"><span style="color:${C.dim}">İş Emri</span><b>${wiz.aparat?'APARAT':esc(wiz.isemri)}</b></div>
        <div style="display:flex;justify-content:space-between;font-size:14px;color:${C.ink};padding:3px 0"><span style="color:${C.dim}">Tezgah</span><b>${esc(wiz.tezgah)}</b></div>
        <div style="display:flex;justify-content:space-between;font-size:14px;color:${C.ink};padding:3px 0"><span style="color:${C.dim}">Gerekli</span><b>${wiz.tarih?wiz.tarih.split('-').reverse().join('.')+' '+wiz.saat:'—'}</b></div>
        <div style="display:flex;justify-content:space-between;font-size:14px;color:${C.ink};padding:3px 0"><span style="color:${C.dim}">Takım</span><b>${wiz.tools.filter(t=>t.ad).length||'—'}</b></div>
        <div style="display:flex;justify-content:space-between;font-size:14px;color:${C.ink};padding:3px 0"><span style="color:${C.dim}">Öncelik</span><b>${wiz.oncelik}</b></div>
      </div>`;
    body.querySelectorAll('.wizBig[data-p]').forEach(b=>b.onclick=()=>{ wiz.oncelik=b.getAttribute('data-p'); render(); });
    document.getElementById('wizOp').oninput=e=>{ wiz.op=e.target.value; };
    document.getElementById('wizNot').oninput=e=>{ wiz.not=e.target.value; };
    foot.innerHTML='';
    const wrap=document.createElement('div'); wrap.style.cssText='display:flex;gap:10px';
    wrap.appendChild(backBtn(()=>{ wiz.step=2; render(); }));
    const send=document.createElement('button'); send.className='wizBig';
    send.style.cssText=`flex:2;border:0;background:${C.teal};color:#08120f;border-radius:13px;padding:16px;
      font-family:Oswald;font-weight:700;font-size:16px;text-transform:uppercase;letter-spacing:.8px;cursor:pointer;transition:transform .1s`;
    send.textContent='✓ Takımhaneye Gönder';
    send.onclick=submitWizard;
    wrap.appendChild(send);
    foot.appendChild(wrap);
  }

  function backBtn(fn){ const b=document.createElement('button'); b.className='wizBig';
    b.style.cssText=`flex:1;border:1px solid ${C.line};background:transparent;color:${C.dim};border-radius:13px;padding:16px;
      font-family:Oswald;font-weight:700;font-size:15px;text-transform:uppercase;letter-spacing:.4px;cursor:pointer;transition:transform .1s`;
    b.textContent='← Geri'; b.onclick=fn; return b; }
  function nextBtn(enabled,label,fn){ const b=document.createElement('button'); b.className='wizBig';
    b.style.cssText=`flex:2;border:0;background:${enabled?C.amber:C.line};color:${enabled?C.bg:C.dim};border-radius:13px;padding:16px;
      font-family:Oswald;font-weight:700;font-size:16px;text-transform:uppercase;letter-spacing:.6px;cursor:${enabled?'pointer':'not-allowed'};transition:transform .1s`;
    b.textContent=label; if(enabled) b.onclick=fn; return b; }

  function submitWizard(){
    // Mevcut formu doldur, sonra gerçek submit'i tetikle (tüm mantık korunur)
    try{
      if(typeof editingId!=='undefined') editingId=null;
      const aparatChk=document.getElementById('f_aparat'); if(aparatChk){ aparatChk.checked=wiz.aparat; if(typeof updateAparatUI==='function') updateAparatUI(); }
      const ie=document.getElementById('f_isemri'); if(ie){ ie.disabled=false; ie.value=wiz.aparat?'':wiz.isemri; }
      if(typeof buildMachineSelect==='function') buildMachineSelect();
      const ts=document.getElementById('f_tezgah'); if(ts) ts.value=wiz.tezgah;
      const op=document.getElementById('f_op'); if(op) op.value=wiz.op||'';
      const pr=document.getElementById('f_oncelik'); if(pr) pr.value=wiz.oncelik;
      const nt=document.getElementById('f_not'); if(nt) nt.value=wiz.not||'';
      { const fo=document.getElementById('f_olcum'); if(fo) fo.value=wiz.olcum||''; const ff=document.getElementById('f_fixtur'); if(ff) ff.value=''; }
      pendingPhotos=[]; renderPendingPhotos();
      const fd=document.getElementById('f_tarih'); if(fd) fd.value=wiz.tarih||'';
      const fs=document.getElementById('f_saat'); if(fs) fs.value=wiz.saat||'';
      if(typeof syncZaman==='function') syncZaman();
      const tr=document.getElementById('toolRows');
      if(tr){ tr.innerHTML='';
        const good=wiz.tools.filter(t=>(t.ad||'').trim());
        if(good.length && typeof addToolRow==='function') good.forEach(t=>addToolRow({ad:t.ad,tutucu:t.tutucu,tutucuBoy:t.tutucuBoy,boy:t.boy}));
        else if(typeof addToolRow==='function') addToolRow();
      }
    }catch(e){}
    closeWizard();
    const btn=document.getElementById('submitReq'); if(btn) btn.click();
  }

  updateWizFab();
  updateQrFab();
})();

/* Mobil/masaüstü eşiği geçilince kartları yeniden çiz */
let __mobBreak = (window.innerWidth<=600);
window.addEventListener('resize', ()=>{
  const now = (window.innerWidth<=600);
  if(now!==__mobBreak){ __mobBreak=now; try{ renderAll(); }catch(e){} }
});


/* ═══════════════ OEE · EKİPMAN ETKİNLİĞİ (Pro) ═══════════════
   Kaynak: Duruş Raporları Excel'i. Excel cihazda okunur, sunucuya
   yalnızca günlük özet (tezgah başına birkaç sayı, ~5-8 KB) gider.
   Sunucu son 31 günü tutar; aynı gün tekrar yüklenirse üzerine yazar.
   Sekme yalnızca OEE yetkisi olanlara (ve Sistem Yöneticisine) görünür. */
var OEE={days:{}, sel:'1', dept:'', loaded:false, loading:false, err:''};
function canOEE(){ try{ return !!currentUser && (DEMO_MODE || isSysAdmin() || ((typeof can==='function' && can('oee')) && planAllows('oee'))); }catch(e){ return false; } }
function _oeeKeyLS(){ return 'oee_'+(tenantCode||'L'); }
function _oeeN(v){ return +v||0; }
function _oeeNorm(s){ return String(s==null?'':s).toLocaleLowerCase('tr').replace(/ı/g,'i').replace(/ş/g,'s').replace(/ç/g,'c').replace(/ğ/g,'g').replace(/ö/g,'o').replace(/ü/g,'u').replace(/\s*\(\d+\)\s*$/,'').trim(); }
function _oeeClean(s){ return String(s==null?'':s).replace(/\s*\(\d+\)\s*$/,'').trim(); }

/* Duruş Raporları Excel'ini günlük özete çevirir */
function oeeParse(wb){
  var ws=wb.Sheets[wb.SheetNames[0]];
  var rows=XLSX.utils.sheet_to_json(ws,{header:1,defval:''});
  var hi=-1;
  for(var i=0;i<Math.min(rows.length,15);i++){ var r=rows[i]||[]; if(_oeeNorm(r[0])==='vardiya' && _oeeNorm(r[1])==='makine'){ hi=i; break; } }
  if(hi<0) throw new Error('Bu bir Duruş Raporları dosyası değil — "Vardiya / Makine" başlığı bulunamadı.');
  var H=rows[hi], G=rows[hi-1]||[];
  var col=function(n){ var k=_oeeNorm(n); for(var j=0;j<H.length;j++) if(_oeeNorm(H[j])===k) return j; return -1; };
  var C={v:0,m:1,op:col('Operatör'),cev:col('Net Çevrim'),ie:col('İş Emri No'),dur:col('Toplam Duruş Süre'),cal:col('Duruşsuz Süre'),perf:col('Performans [Çalışılan]')};
  if(C.dur<0||C.cal<0) throw new Error('"Toplam Duruş Süre" veya "Duruşsuz Süre" sütunu bulunamadı.');
  var td=col('Toplam Duruş'), tu=-1; for(var j=0;j<H.length;j++){ if(/^toplam uretilen/.test(_oeeNorm(H[j]))){ tu=j; break; } }
  var r0=td+1, r1=tu>0?tu:H.length;
  var grp=[], gNames=[], reasons=[], rg=[], planned=[];
  var g='';
  for(var j=0;j<H.length;j++){ if(String(G[j]).trim()) g=_oeeClean(G[j]); if(j>=r0&&j<r1&&String(H[j]).trim()){
      if(gNames.indexOf(g)<0) gNames.push(g);
      reasons.push(_oeeClean(H[j])); rg.push(gNames.indexOf(g)); grp.push(j); } }
  gNames.forEach(function(x,k){ var n=_oeeNorm(x); planned[k]=(n.indexOf('planl')===0||n.indexOf('tatil')===0)?1:0; });
  var title=String((rows[1]||[])[0]||'');
  var md=title.match(/\((\d{1,2})\.(\d{1,2})\.(\d{4})\s+(\d{1,2}:\d{2})?.*?\.\.\s*(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if(!md) throw new Error('Rapor tarihi okunamadı (2. satırdaki tarih aralığı).');
  var day=md[3]+'-'+('0'+md[2]).slice(-2)+'-'+('0'+md[1]).slice(-2);
  var donem=md[1]+'.'+md[2]+'.'+md[3]+(md[4]?' '+md[4]:'')+' – '+md[5]+'.'+md[6]+'.'+md[7];
  var M={}, bad=[], lastV=0, vmap={}, vn=0;
  var CY=col('Yapılabilir [Çalışılan]'), UC=[]; for(var j2=0;j2<H.length;j2++){ if(/^toplam uretilen/.test(_oeeNorm(H[j2]))) UC.push(j2); }
  rows.slice(hi+1).forEach(function(r){
    var vs=String(r[C.v]==null?'':r[C.v]).trim(), k=String(r[C.m]||'').trim();
    if(/toplam/i.test(vs)||/toplam/i.test(k)) return;
    var vm=vs.match(/(^|\D)([1-3])(\D|$)/), v;
    if(vm) v=+vm[2];
    else if(vs==='') v=lastV;                       // birleşik hücre: üstteki vardiya
    else { if(!vmap[vs]&&vn<3) vmap[vs]=++vn; v=vmap[vs]||0; }   // "08:00-16:00" gibi
    if(!k||!(v>=1&&v<=3)) return;
    lastV=v;
    var m=M[k]||(M[k]={s:[[0,0,0],[0,0,0],[0,0,0]],pw:0,pc:0,l:{},op:[],ie:[]});
    var cal=_oeeN(r[C.cal]), dur=_oeeN(r[C.dur]), pl=0;
    for(var x=0;x<grp.length;x++){ var dk=_oeeN(r[grp[x]]); if(!dk) continue;
      if(planned[rg[x]]) pl+=dk; else m.l[x]=(m.l[x]||0)+dk; }
    var S=m.s[v-1]; S[0]+=cal; S[1]+=Math.max(0,dur-pl); S[2]+=pl;
    var pf=C.perf>=0?r[C.perf]:'';
    var badCyc=C.cev>=0 && _oeeN(r[C.cev])<=1 && String(pf)!=='' && _oeeN(r[9])>50;
    if(badCyc){ if(bad.indexOf(k)<0) bad.push(k); }
    else if(String(pf)!==''){ m.pw+=Math.min(100,_oeeN(pf))*cal; m.pc+=cal; }
    var urv=0; UC.forEach(function(j){ urv+=_oeeN(r[j]); });
    m.u=m.u||[0,0,0]; m.u[v-1]+=urv;
    if(!badCyc && CY>=0){ m.y=m.y||[0,0,0]; m.y[v-1]+=_oeeN(r[CY]); }
    var op=C.op>=0?String(r[C.op]||'').trim():''; if(op&&m.op.indexOf(op)<0&&m.op.length<3) m.op.push(op);
    var ie=C.ie>=0?String(r[C.ie]||'').trim():''; if(ie&&m.ie.indexOf(ie)<0&&m.ie.length<4) m.ie.push(ie);
  });
  Object.keys(M).forEach(function(k){ var m=M[k];
    m.s=m.s.map(function(a){ return a.map(function(x){ return Math.round(x); }); });
    m.pw=Math.round(m.pw); m.pc=Math.round(m.pc);
    if(m.u) m.u=m.u.map(Math.round); if(m.y) m.y=m.y.map(Math.round);
    Object.keys(m.l).forEach(function(x){ m.l[x]=Math.round(m.l[x]); if(!m.l[x]) delete m.l[x]; });
    if(!m.op.length) delete m.op; if(!m.ie.length) delete m.ie; });
  if(!Object.keys(M).length) throw new Error('Raporda tezgah satırı bulunamadı.');
  return {d:day, donem:donem, g:gNames, pg:planned, n:reasons, rg:rg, m:M, bad:bad, up:now(), by:actor()};
}

/* ── Sunucu / yerel depolama ── */
function oeeLoad(force){
  if(OEE.loading) return; if(OEE.loaded&&!force) return;
  OEE.loading=true; OEE.err='';
  var done=function(days){ OEE.days=days||{}; OEE.loaded=true; OEE.loading=false; if(role==='oee') renderOEE(); };
  if(!SERVER_MODE||!authToken){ try{ done(JSON.parse(safeStorage.get(_oeeKeyLS())||'{}')); }catch(e){ done({}); } return; }
  fetch('api/oee',{headers:getAuthHeaders(),cache:'no-cache'}).then(function(r){ if(!r.ok) throw new Error('HTTP '+r.status); return r.json(); })
    .then(function(d){ done(d&&d.days); })
    .catch(function(e){ OEE.loading=false; OEE.err='OEE verisi alınamadı ('+e.message+')'; if(role==='oee') renderOEE(); });
}
function oeeSave(sum){
  OEE.days[sum.d]=sum;
  var keys=Object.keys(OEE.days).sort(); while(keys.length>31){ delete OEE.days[keys.shift()]; }
  if(!SERVER_MODE||!authToken){ try{ safeStorage.set(_oeeKeyLS(), JSON.stringify(OEE.days)); }catch(e){} return Promise.resolve(); }
  return fetch('api/oee',{method:'POST',headers:getAuthHeaders(),body:JSON.stringify(sum)}).then(function(r){ if(!r.ok) throw new Error('HTTP '+r.status); });
}
function oeeUpload(inp){
  var f=inp.files&&inp.files[0]; if(!f) return; inp.value='';
  if(typeof XLSX==='undefined'){ notify('Excel kütüphanesi yok','Sayfayı yenileyip tekrar deneyin','err'); return; }
  var rd=new FileReader();
  rd.onload=function(e){
    try{
      var wb=XLSX.read(new Uint8Array(e.target.result),{type:'array'});
      var sum=oeeParse(wb);
      var kb=Math.round(JSON.stringify(sum).length/102.4)/10;
      var exist=!!OEE.days[sum.d];
      if(exist && !confirm(sum.donem+' raporu zaten yüklü. Yenisiyle değiştirilsin mi?')) return;
      oeeSave(sum).then(function(){
        OEE.sel='1'; OEE.latest=sum.d; renderOEE();
        notify('Rapor yüklendi', Object.keys(sum.m).length+' tezgah · '+sum.donem+' · '+kb+' KB kaydedildi','ok');
        try{ logAudit('OEE raporu', sum.donem+' · '+Object.keys(sum.m).length+' tezgah'); }catch(x){}
      }).catch(function(err){ notify('Kaydedilemedi', err.message,'err'); });
    }catch(err){ notify('Dosya okunamadı', err.message,'err'); }
  };
  rd.readAsArrayBuffer(f);
}
function oeeDelDay(d){
  if(!isSysAdmin()) return;
  if(!confirm(d+' tarihli OEE raporu silinsin mi?')) return;
  delete OEE.days[d];
  if(!SERVER_MODE||!authToken){ safeStorage.set(_oeeKeyLS(), JSON.stringify(OEE.days)); renderOEE(); return; }
  fetch('api/oee?d='+encodeURIComponent(d),{method:'DELETE',headers:getAuthHeaders()}).then(function(){ renderOEE(); });
}

/* ── Hesap ── */
function _oeeDays(){
  var ks=Object.keys(OEE.days).sort(); if(!ks.length) return [];
  var n=OEE.sel==='30'?30:OEE.sel==='7'?7:1;
  return ks.slice(-n).map(function(k){ return OEE.days[k]; });
}
function _oeeAgg(list){
  var a={cal:0,kay:0,pl:0,pw:0,pc:0,l:{},vs:[[0,0,0],[0,0,0],[0,0,0]]};
  list.forEach(function(x){ var d=x.day, m=x.m;
    m.s.forEach(function(s,i){ a.cal+=s[0]; a.kay+=s[1]; a.pl+=s[2]; a.vs[i][0]+=s[0]; a.vs[i][1]+=s[1]; a.vs[i][2]+=s[2]; });
    a.pw+=m.pw||0; a.pc+=m.pc||0;
    Object.keys(m.l||{}).forEach(function(i){ var nm=d.n[i], gr=d.g[d.rg[i]]; a.l[nm]=a.l[nm]||{dk:0,g:gr}; a.l[nm].dk+=m.l[i]; }); });
  var plan=a.cal+a.kay;
  a.plan=plan; a.A=plan>0?Math.min(1,a.cal/plan):null; a.P=a.pc>0?a.pw/a.pc/100:null;
  a.oee=(a.A!=null&&a.P!=null)?a.A*a.P:null;
  return a;
}
function _pc(x){ return x==null?null:Math.round(x*100); }
function _oeeCol(v){ return v==null?'var(--ink-mut)':v>=75?'var(--green)':v>=50?'var(--amber)':'var(--red)'; }
function _oeeBg(v){ return v==null?'rgba(120,134,150,.08)':v>=75?'rgba(55,214,122,.10)':v>=50?'rgba(255,176,32,.09)':'rgba(255,90,90,.12)'; }
function _sa(dk){ return (Math.round(dk/6)/10).toString().replace('.',','); }

/* ── Ekran ── */
function renderOEE(){
  var root=document.getElementById('view-oee'); if(!root) return;
  if(!canOEE()){ root.innerHTML='<div class="oee-empty">Bu ekran için yetkiniz yok.</div>'; return; }
  if(!OEE.loaded){ root.innerHTML='<div class="oee-empty">'+(OEE.err?esc(OEE.err)+' <button class="btn ghost" onclick="oeeLoad(true)" style="width:auto;margin-left:8px">Tekrar dene</button>':'OEE verisi yükleniyor…')+'</div>'; oeeLoad(); return; }
  var up='<label class="btn oee-upl">⬆ Duruş Raporu Yükle<input type="file" accept=".xlsx,.xls" onchange="oeeUpload(this)" style="display:none"></label>';
  var days=_oeeDays();
  if(!days.length){
    root.innerHTML='<div class="oee-wrap"><div class="oee-head"><div><h2>Ekipman Etkinliği (OEE)</h2><span>Henüz rapor yüklenmedi</span></div>'+up+'</div>'
      +'<div class="oee-empty">Mevcut sistemden aldığınız <b>Duruş Raporları</b> Excel\'ini hiç değiştirmeden yükleyin.<br>Dosya bu cihazda okunur; sunucuya yalnızca birkaç KB\'lık özet gider.</div></div>';
    return;
  }
  /* tezgah → bölüm */
  var depOf=function(k){ return machineDept(String(k)); };
  var mAll={};
  days.forEach(function(d){ Object.keys(d.m).forEach(function(k){ (mAll[k]=mAll[k]||[]).push({day:d,m:d.m[k]}); }); });
  var machines=Object.keys(mAll).map(function(k){ var a=_oeeAgg(mAll[k]);
      var top=Object.keys(a.l).sort(function(x,y){ return a.l[y].dk-a.l[x].dk; });
      return {kod:k,dep:depOf(k),a:a,oee:_pc(a.oee),A:_pc(a.A),P:_pc(a.P),top:top[0]||'',tops:top.slice(0,5).map(function(n){ return [n,a.l[n].dk]; }),
        op:mAll[k][mAll[k].length-1].m.op||[], ie:mAll[k].reduce(function(s,x){ (x.m.ie||[]).forEach(function(i){ if(s.indexOf(i)<0) s.push(i); }); return s; },[]).slice(0,4)}; })
    .sort(function(x,y){ return x.kod.localeCompare(y.kod,'tr',{numeric:true}); });
  var deps=[]; machines.forEach(function(m){ if(deps.indexOf(m.dep)<0) deps.push(m.dep); });
  deps.sort(function(a,b){ return a==='Atanmamış'?1:b==='Atanmamış'?-1:a.localeCompare(b,'tr'); });
  if(OEE.dept && deps.indexOf(OEE.dept)<0) OEE.dept='';
  var mSel=OEE.dept?machines.filter(function(m){ return m.dep===OEE.dept; }):machines;
  var listSel=[]; mSel.forEach(function(m){ listSel=listSel.concat(mAll[m.kod]); });
  var T=_oeeAgg(listSel), oee=_pc(T.oee), A=_pc(T.A), P=_pc(T.P);
  var losses={}; Object.keys(T.l).forEach(function(n){ var g=T.l[n].g; losses[g]=(losses[g]||0)+T.l[n].dk; });
  var lossG=Object.keys(losses).sort(function(x,y){ return losses[y]-losses[x]; });
  var reasons=Object.keys(T.l).sort(function(x,y){ return T.l[y].dk-T.l[x].dk; });
  var mx=lossG.length?losses[lossG[0]]:1;
  var lk=function(n){ return (T.l[n]&&T.l[n].dk)||0; };
  var tkDk=lk('TakımhaneBekleme'), ucDk=lk('TakımUçDeğiştrme'), olcDk=lk('MastarOlcAletBek'), belDk=lk('Belirsiz Duruş');
  var bad=[]; days.forEach(function(d){ (d.bad||[]).forEach(function(k){ if(bad.indexOf(k)<0&&(!OEE.dept||depOf(k)===OEE.dept)) bad.push(k); }); });
  var first=days[0], last=days[days.length-1];
  var donem=days.length===1?first.donem:(first.donem.split(' – ')[0]+' – '+last.donem.split(' – ')[1]);
  var ok=mSel.filter(function(m){ return m.oee!=null; });
  var cnt=[ok.filter(function(m){ return m.oee>=75; }).length, ok.filter(function(m){ return m.oee>=50&&m.oee<75; }).length, ok.filter(function(m){ return m.oee<50; }).length];
  var ring='conic-gradient('+_oeeCol(oee)+' 0 '+(oee||0)+'%,var(--bg2) '+(oee||0)+'% 100%)';
  var chip=function(on,txt,fn){ return '<button class="oee-chip'+(on?' on':'')+'" onclick="'+fn+'">'+txt+'</button>'; };
  var bar=function(v,c){ return '<div class="oee-bar"><i style="width:'+(v||0)+'%;background:'+c+'"></i></div>'; };
  var h='';
  h+='<div class="oee-wrap">';
  h+='<div class="oee-head"><div><h2>Ekipman Etkinliği (OEE)'+(OEE.dept?' · '+esc(OEE.dept):'')+'</h2><span>'+esc(donem)+' · '+mSel.length+' tezgah · '+days.length+' rapor</span></div>'
    +'<div class="oee-chips">'+chip(OEE.sel==='1','Son gün',"OEE.sel='1';renderOEE()")+chip(OEE.sel==='7','7 Gün',"OEE.sel='7';renderOEE()")+chip(OEE.sel==='30','30 Gün',"OEE.sel='30';renderOEE()")+'</div>'+up+'</div>';
  h+='<div class="oee-depts">'+chip(!OEE.dept,'Genel',"OEE.dept='';renderOEE()")+deps.map(function(d){ return chip(OEE.dept===d, esc(d), "OEE.dept=decodeURIComponent('"+encodeURIComponent(d)+"');renderOEE()"); }).join('')+'</div>';
  /* KPI */
  h+='<div class="oee-kpis">'
    +'<div class="oee-k oee-main"><div class="oee-ring" style="background:'+ring+'"><div><b>'+(oee==null?'—':oee+'<small>%</small>')+'</b><span>OEE</span></div></div>'
      +'<div><div class="oee-kt">'+(OEE.dept?esc(OEE.dept):'Fabrika')+' OEE</div><div class="oee-ks">Planlı <b>'+_sa(T.plan)+' sa</b><br>Çalışma <b>'+_sa(T.cal)+' sa</b> · Kayıp <b class="r">'+_sa(T.kay)+' sa</b></div><div class="oee-kn">Mola, temizlik, planlı duruş ('+_sa(T.pl)+' sa) hariç</div></div></div>'
    +'<div class="oee-k"><div class="oee-kt">Kullanılabilirlik</div><div class="oee-kv">'+(A==null?'—':A+'%')+'</div>'+bar(A,'var(--blue)')+'<div class="oee-kn">Duruşsuz süre ÷ planlı süre</div></div>'
    +'<div class="oee-k"><div class="oee-kt">Performans</div><div class="oee-kv">'+(P==null?'—':P+'%')+'</div>'+bar(P,'var(--purple)')+'<div class="oee-kn">Raporun "Performans [Çalışılan]" değeri</div></div>'
    +'<div class="oee-k dash"><div class="oee-kt">Kalite</div><div class="oee-kv mut">—</div><div class="oee-kn">Raporda hurda adedi yok; OEE şimdilik K × P</div></div>'
    +(lossG.length?'<div class="oee-k warn"><div class="oee-kt">⚠ En büyük kayıp</div><div class="oee-kv sm">'+esc(lossG[0])+'</div><div class="oee-kn">'+_sa(losses[lossG[0]])+' sa · kaybın %'+Math.round(losses[lossG[0]]/Math.max(1,T.kay)*100)+'\'i</div></div>':'')
    +'</div>';
  /* uyarılar */
  h+='<div class="oee-notes">'
    +'<div class="oee-note o">🔧 <span><b>Takımhaneyi ilgilendiren kayıp</b><br>Takım/uç değiştirme '+_sa(ucDk)+' sa · Mastar/ölçü aleti bekleme '+_sa(olcDk)+' sa · Takımhane bekleme '+_sa(tkDk)+' sa</span></div>'
    +(belDk?'<div class="oee-note y">❓ <span><b>Nedeni girilmemiş duruş: '+_sa(belDk)+' sa</b><br>"Belirsiz Duruş" kodu</span></div>':'')
    +(bad.length?'<div class="oee-note g">⚙ <span><b>Veri uyarısı · '+bad.length+' tezgah</b><br>'+esc(bad.slice(0,6).join(', '))+' — net çevrim 1 dk girilmiş, performansa alınmadı</span></div>':'')
    +'</div>';
  /* bölümler + vardiya */
  h+='<div class="oee-row2">';
  if(!OEE.dept && deps.length>1){
    h+='<div class="oee-card"><div class="oee-ct">Bölümler <span>dokunun → bölüme geçer</span></div><div class="oee-deplist">'
      +deps.map(function(d){ var ms=machines.filter(function(m){ return m.dep===d; }); var l=[]; ms.forEach(function(m){ l=l.concat(mAll[m.kod]); }); var a=_oeeAgg(l), v=_pc(a.oee);
        var w=ms.filter(function(m){ return m.oee!=null; }).sort(function(x,y){ return x.oee-y.oee; })[0];
        return '<div class="oee-dep" onclick="OEE.dept=decodeURIComponent(\''+encodeURIComponent(d)+'\');renderOEE()"><div><b>'+esc(d)+'</b><span>'+ms.length+' tezgah'+(w?' · en zayıf '+esc(w.kod):'')+'</span></div>'+bar(v,_oeeCol(v))+'<em style="color:'+_oeeCol(v)+'">'+(v==null?'—':v+'%')+'</em></div>'; }).join('')
      +'</div></div>';
  }
  h+='<div class="oee-card"><div class="oee-ct">Vardiyalar</div>'+T.vs.map(function(s,i){ var pl=s[0]+s[1], v=pl>0?Math.round(s[0]/pl*100*(T.P||0)):null;
      return '<div class="oee-vs"><span>'+(i+1)+'. vardiya</span>'+bar(v,_oeeCol(v))+'<b>'+(v==null||!s[0]?'—':v+'%')+'</b><em>'+_sa(s[0])+' sa çalıştı</em></div>'; }).join('')+'</div>';
  h+='</div>';
  /* trend: 7/30 günde gün gün, 30 günde haftalık */
  if(days.length>1){
    var dayV=days.map(function(d){ var l=[]; Object.keys(d.m).forEach(function(k){ if(!OEE.dept||depOf(k)===OEE.dept) l.push({day:d,m:d.m[k]}); }); return {d:d.d,v:_pc(_oeeAgg(l).oee)}; });
    var wk=[]; if(days.length>7){ for(var w=0;w<dayV.length;w+=7){ var sl=days.slice(w,w+7), l=[]; sl.forEach(function(d){ Object.keys(d.m).forEach(function(k){ if(!OEE.dept||depOf(k)===OEE.dept) l.push({day:d,m:d.m[k]}); }); }); wk.push({d:sl[0].d.slice(8)+'.'+sl[0].d.slice(5,7)+'–'+sl[sl.length-1].d.slice(8)+'.'+sl[sl.length-1].d.slice(5,7),v:_pc(_oeeAgg(l).oee)}); } }
    var bars=function(arr,lab){ return '<div class="oee-tr">'+arr.map(function(x){ return '<div><em>'+(x.v==null?'—':x.v)+'</em><i style="height:'+(x.v||0)+'%;background:'+_oeeCol(x.v)+'"></i><span>'+lab(x)+'</span></div>'; }).join('')+'</div>'; };
    h+='<div class="oee-card"><div class="oee-ct">Günlük OEE <span>'+dayV.length+' gün</span></div>'+bars(dayV,function(x){ return x.d.slice(8)+'.'+x.d.slice(5,7); })
      +(wk.length?'<div class="oee-sub">Haftalık ortalama</div>'+bars(wk,function(x){ return x.d; }):'')+'</div>';
  }
  /* harita + kayıp */
  h+='<div class="oee-row3"><div class="oee-card"><div class="oee-ct">Tezgahlar <span>'+cnt[0]+' yeşil · '+cnt[1]+' sarı · '+cnt[2]+' kırmızı — dokunun, detay açılır</span></div><div class="oee-map">'
    +mSel.map(function(m){ return '<button class="oee-tile" title="'+esc(m.top)+'" onclick="oeeMachine(\''+esc(m.kod)+'\')" style="background:'+_oeeBg(m.oee)+';border-color:'+_oeeCol(m.oee)+'"><span>'+esc(m.kod)+'</span><b style="color:'+_oeeCol(m.oee)+'">'+(m.oee==null?'—':m.oee+'%')+'</b></button>'; }).join('')
    +'</div></div>';
  var LC=['var(--red)','var(--purple)','var(--blue)','var(--teal)','var(--amber)','var(--ink-mut)','var(--ink-mut)'];
  h+='<div class="oee-card"><div class="oee-ct">Kayıp Dağılımı <span>toplam '+_sa(T.kay)+' sa</span></div>'
    +lossG.slice(0,7).map(function(g,i){ return '<div class="oee-loss"><div><span>'+esc(g)+'</span><em>%'+Math.round(losses[g]/Math.max(1,T.kay)*100)+'</em><b>'+_sa(losses[g])+' sa</b></div><div class="oee-bar"><i style="width:'+Math.round(losses[g]/mx*100)+'%;background:'+LC[i]+'"></i></div></div>'; }).join('')
    +'<div class="oee-sub">En çok süre alan nedenler</div>'
    +reasons.slice(0,5).map(function(n){ return '<div class="oee-rs"><span>'+esc(n)+'</span><b>'+_sa(T.l[n].dk)+' sa</b></div>'; }).join('')
    +'</div></div>';
  /* kayıtlı raporlar */
  if(isSysAdmin()){
    var ks=Object.keys(OEE.days).sort().reverse();
    h+='<details class="oee-files"><summary>Yüklü raporlar ('+ks.length+' / 31 gün tutulur)</summary>'+ks.map(function(k){ var d=OEE.days[k]; return '<div><span>'+esc(d.donem)+'</span><em>'+Object.keys(d.m).length+' tezgah · '+esc(d.by||'')+'</em><button onclick="oeeDelDay(\''+k+'\')">Sil</button></div>'; }).join('')+'</details>';
  }
  h+='</div>';
  root.innerHTML=h;
  OEE._m=machines; OEE._mAll=mAll;
}
/* ── Tezgah detayı ── */
function oeeMachine(k){
  var m=(OEE._m||[]).find(function(x){ return x.kod===k; }); if(!m) return;
  var tot=Math.max(1, Math.max.apply(null, m.a.vs.map(function(s){ return s[0]+s[1]+s[2]; })));
  var open=(store.reqs||[]).filter(function(r){ return String(r.tezgah)===k && (r.stage||0)<4 && !isIptal(r); });
  var old=document.getElementById('oeeMOv'); if(old) old.remove();
  var ov=document.createElement('div'); ov.id='oeeMOv'; ov.className='oee-mov';
  ov.innerHTML='<div class="oee-md" onclick="event.stopPropagation()">'
    +'<div class="oee-mh"><div><b>Tezgah '+esc(k)+'</b><span>'+esc(m.dep)+(m.op.length?' · '+esc(m.op.join(', ')):'')+'</span></div><em style="color:'+_oeeCol(m.oee)+'">'+(m.oee==null?'—':m.oee+'%')+'</em><button onclick="document.getElementById(\'oeeMOv\').remove()" aria-label="Kapat">×</button></div>'
    +'<div class="oee-m3"><div><span>Kullanılabilirlik</span><b>'+(m.A==null?'—':m.A+'%')+'</b></div><div><span>Performans</span><b>'+(m.P==null?'—':m.P+'%')+'</b></div><div><span>Çalışma</span><b>'+_sa(m.a.cal)+'</b><em>/ '+_sa(m.a.plan)+' sa</em></div></div>'
    +'<div class="oee-mc"><div class="oee-ct">Vardiya bazında süre</div>'+m.a.vs.map(function(s,i){ return '<div class="oee-mv"><span>'+(i+1)+'. vrd</span><div><i style="width:'+(s[0]/tot*100)+'%;background:var(--green)"></i><i style="width:'+(s[1]/tot*100)+'%;background:var(--red)"></i><i style="width:'+(s[2]/tot*100)+'%;background:var(--line2)"></i></div><em>'+_sa(s[0])+' sa</em></div>'; }).join('')
      +'<div class="oee-lg"><span><i style="background:var(--green)"></i>Çalıştı</span><span><i style="background:var(--red)"></i>Kayıp</span><span><i style="background:var(--line2)"></i>Planlı</span></div></div>'
    +'<div class="oee-mc"><div class="oee-ct">Kayıp nedenleri</div>'+(m.tops.length?m.tops.map(function(t){ return '<div class="oee-rs"><span>'+esc(t[0])+'</span><b class="r">'+t[1]+' dk</b></div>'; }).join(''):'<div class="oee-rs"><span>Kayıp yok</span></div>')+'</div>'
    +(m.ie.length?'<div class="oee-mc"><div class="oee-ct">Raporlanan iş emirleri</div><div class="oee-rs"><span>'+esc(m.ie.join(', '))+'</span></div></div>':'')
    +'<div class="oee-mc warn"><div class="oee-ct">🔗 Bu tezgahın açık takım talepleri · '+open.length+'</div>'+(open.length?open.slice(0,6).map(function(r){ return '<div class="oee-rq" onclick="document.getElementById(\'oeeMOv\').remove();openModal(\''+r.id+'\')"><span>'+(r.isAparat?'Aparat':'İş '+esc(r.isemri))+(r.op?' · '+esc(r.op):'')+'</span><em>'+esc((STAGES[r.stage||0]||{}).label||'')+(isLate(r)?' · gecikti':'')+'</em></div>'; }).join(''):'<div class="oee-rs"><span>Açık talep yok</span></div>')+'</div>'
    +'</div>';
  ov.onclick=function(){ ov.remove(); };
  document.body.appendChild(ov);
}
window.renderOEE=renderOEE; window.oeeUpload=oeeUpload; window.oeeMachine=oeeMachine; window.oeeLoad=oeeLoad; window.oeeDelDay=oeeDelDay; window.OEE=OEE;

/* ── Sekme düğmeleri ve bölüm — index.html'e dokunmadan eklenir ── */
function oeeNavSync(){
  try{
    var show=canOEE();
    var roles=document.getElementById('roles');
    if(roles && !document.querySelector('.role-btn[data-role="oee"]')){
      var b=document.createElement('button'); b.className='role-btn'; b.dataset.role='oee'; b.innerHTML='<span class="dot" style="background:#ff8a1f"></span>📈 OEE';
      var ref=roles.querySelector('.role-btn[data-role="kpi"]'); if(ref&&ref.nextSibling) roles.insertBefore(b,ref.nextSibling); else roles.appendChild(b);
    }
    var di=document.getElementById('drawerItems');
    if(di && !di.querySelector('[data-role="oee"]')){
      var d=document.createElement('button'); d.className='mob-d-item'; d.setAttribute('data-role','oee'); d.setAttribute('onclick','drawerNav(this)');
      d.innerHTML='<span class="mob-d-dot" style="background:#ff8a1f"></span><span class="mob-d-label">📈 OEE</span>';
      var r2=di.querySelector('[data-role="kpi"]'); if(r2&&r2.nextSibling) di.insertBefore(d,r2.nextSibling); else di.appendChild(d);
    }
    if(!document.getElementById('view-oee')){
      var kv=document.getElementById('view-kpi');
      var sec=document.createElement('section'); sec.id='view-oee'; sec.style.display='none';
      if(kv&&kv.parentNode) kv.parentNode.insertBefore(sec,kv.nextSibling); else document.body.appendChild(sec);
    }
    document.querySelectorAll('[data-role="oee"]').forEach(function(x){ x.style.display=show?'':'none'; });
    if(!show && role==='oee'){ var v=document.getElementById('view-oee'); if(v) v.style.display='none'; }
  }catch(e){}
}
window.oeeNavSync=oeeNavSync;
/* ═══ OPEX sekmesi — OPEX analiz paneli uygulama içinde. Yalnız yetkili kişi görür (başlangıçta Sistem Yöneticisi). ═══ */
function opexDemoHTML(){
  var ay=['Oca','Şub','Mar','Nis','May','Haz','Tem','Ağu','Eyl','Eki','Kas','Ara'], d=new Date(), vals=[], i;
  for(i=11;i>=0;i--){ var m=new Date(d.getFullYear(),d.getMonth()-i,1); vals.push([ay[m.getMonth()],Math.round(38+((i*7)%11)+(11-i)*0.8)]); }
  var mx=Math.max.apply(null,vals.map(function(x){return x[1];})), last=vals[vals.length-1][1];
  var bars=vals.map(function(x){ return '<div class="od-b"><em>'+x[1]+'k</em><i style="height:'+Math.round(x[1]/mx*100)+'%"></i><span>'+x[0]+'</span></div>'; }).join('');
  var sup=[['Tedarikçi A',19.4],['Tedarikçi B',13.1],['Tedarikçi C',8.7],['Tedarikçi D',4.9],['Tedarikçi E',2.1]], sm=sup[0][1];
  var cat=[['Takım gövdesi',41],['Kesici uç',33],['Tutucu',14],['Ekipman alımı',12]];
  var k=function(l,v,s){ return '<div class="o4-t"><span>'+l+'</span><b>'+v+'</b><em>'+s+'</em></div>'; };
  return '<div class="o4"><div class="o4-hd"><h2>💰 OPEX</h2><span class="o4-sub">Demo · örnek veri, gerçek firma bilgisi yok</span></div>'
    +'<div class="o4-tiles">'+k('Bu ay kesici takım','$'+last+'k','12 ay ortalaması $'+Math.round(vals.reduce(function(s,x){return s+x[1];},0)/12)+'k')+k('Takım gideri / ciro','%3,1','hedef %3,5 altı')+k('Bütçe kullanımı','%87','yıl sonu tahmini %96')+k('Ekipman alımı','$6,4k','bu ay')+'</div>'
    +'<div class="o4-card o4-wide"><div class="o4-ch"><h3>Aylık kesici takım gideri (USD)</h3></div><div class="od-bars">'+bars+'</div></div>'
    +'<div class="o4-card"><div class="o4-ch"><h3>Tedarikçiye göre alım · bu yıl</h3></div>'+sup.map(function(x){ return '<div class="o4-rs"><span><b>'+x[0]+'</b></span><span class="o4-bar"><i style="width:'+Math.round(x[1]/sm*100)+'%;background:#4f6fd1"></i></span><span>$'+x[1]+'k</span><span></span></div>'; }).join('')+'</div>'
    +'<div class="o4-card"><div class="o4-ch"><h3>Gider dağılımı</h3></div>'+cat.map(function(x){ return '<div class="o4-rs"><span><b>'+x[0]+'</b></span><span class="o4-bar"><i style="width:'+x[1]+'%;background:#3f9f86"></i></span><span>%'+x[1]+'</span><span></span></div>'; }).join('')+'</div>'
    +'<div class="o4-note" style="grid-column:1/-1">Gerçek sürümde satın alma Excel\'i yüklenir; tedarikçi, ürün, tutucu / takım gövdesi ayrımı ve bütçe takibi otomatik hesaplanır.</div></div>';
}
function canOPEX(){ try{ return !!currentUser && (DEMO_MODE || isSysAdmin() || (typeof can==='function' && can('opex'))); }catch(e){ return false; } }
var _opexTok='';
function opexNavSync(){
  try{
    var show=canOPEX();
    var roles=document.getElementById('roles');
    if(roles && !document.querySelector('.role-btn[data-role="opex"]')){
      var b=document.createElement('button'); b.className='role-btn'; b.dataset.role='opex'; b.innerHTML='<span class="dot" style="background:#4f6fd1"></span>💰 OPEX';
      var ref=roles.querySelector('.role-btn[data-role="oee"]')||roles.querySelector('.role-btn[data-role="kpi"]');
      if(ref&&ref.nextSibling) roles.insertBefore(b,ref.nextSibling); else roles.appendChild(b);
    }
    var di=document.getElementById('drawerItems');
    if(di && !di.querySelector('[data-role="opex"]')){
      var d=document.createElement('button'); d.className='mob-d-item'; d.setAttribute('data-role','opex'); d.setAttribute('onclick','drawerNav(this)');
      d.innerHTML='<span class="mob-d-dot" style="background:#4f6fd1"></span><span class="mob-d-label">💰 OPEX</span>';
      var r2=di.querySelector('[data-role="oee"]')||di.querySelector('[data-role="kpi"]');
      if(r2&&r2.nextSibling) di.insertBefore(d,r2.nextSibling); else di.appendChild(d);
    }
    var v=document.getElementById('view-opex');
    if(!v){
      var kv=document.getElementById('view-oee')||document.getElementById('view-kpi');
      v=document.createElement('section'); v.id='view-opex'; v.style.display='none';
      if(kv&&kv.parentNode) kv.parentNode.insertBefore(v,kv.nextSibling); else document.body.appendChild(v);
    }
    document.querySelectorAll('[data-role="opex"]').forEach(function(x){ x.style.display=show?'':'none'; });
    var on=show && role==='opex';
    v.style.display=on?'block':'none';
    if(on){ var vo=document.getElementById('view-oee'); if(vo) vo.style.display='none'; var vf=document.getElementById('view-fikstur'); if(vf) vf.style.display='none'; renderOPEX(); }
  }catch(e){}
}
function renderOPEX(){
  var v=document.getElementById('view-opex'); if(!v) return;
  if(!canOPEX()){ v.innerHTML='<div class="oee-empty">Bu ekran için yetkiniz yok.</div>'; return; }
  if(DEMO_MODE){ v.innerHTML=opexDemoHTML(); return; }
  if(!SERVER_MODE||!authToken){ v.innerHTML='<div class="oee-empty">OPEX ekranı için sunucu bağlantısı gerekir.</div>'; return; }
  if(_opexTok===authToken && v.querySelector('iframe')) return;   // panel bir kez yüklenir; sekme değişince durumu korunur
  _opexTok=authToken;
  v.innerHTML='<div class="oee-empty" id="opexWait">OPEX paneli açılıyor…</div><iframe class="opex-fr" title="OPEX analiz" scrolling="no" onload="opexFit(this)" src="api/opex?v='+APP_VERSION+'&t='+encodeURIComponent(authToken)+'"></iframe>';
}
/* OPEX önceden yükleme: giriş sonrası boşta iken panel gizli olarak hazırlanır,
   sekmeye dokununca anında açılır. Yalnız OPEX yetkisi olanlarda, bir kez. */
var _opexPre=false;
function opexPreload(){
  try{
    if(_opexPre||!canOPEX()||!SERVER_MODE||!authToken) return; _opexPre=true;
    var v=document.getElementById('view-opex'); if(!v||v.querySelector('iframe')) return;
    var go=function(){ if(v.querySelector('iframe')) return; _opexTok=authToken;
      v.innerHTML='<iframe class="opex-fr" title="OPEX analiz" scrolling="no" onload="opexFit(this)" src="api/opex?v='+APP_VERSION+'&t='+encodeURIComponent(authToken)+'"></iframe>'; };
    (window.requestIdleCallback||function(f){ setTimeout(f,4000); })(go,{timeout:8000});
  }catch(e){}
}
(function(){ var _ar=applyRoleUI; applyRoleUI=function(){ _ar.apply(this,arguments); setTimeout(opexPreload,2500); }; })();
/* Panel yüksekliği içeriğe göre ayarlanır: içte ikinci kaydırma çubuğu olmaz, sayfa tek parça kayar */
function opexFit(fr){
  var w=document.getElementById('opexWait'); if(w) w.remove();
  try{
    var d=fr.contentDocument; if(!d) return;
    var fit=function(){ var hh=Math.max(d.documentElement.scrollHeight,d.body?d.body.scrollHeight:0); if(hh>0) fr.style.height=hh+'px'; };
    fit(); if(window.ResizeObserver) new ResizeObserver(fit).observe(d.body);
    setTimeout(fit,400); setTimeout(fit,1500);
  }catch(e){}
}
window.opexFit=opexFit;

/* ═══ APARAT / FİKSTÜR YÖNETİMİ ═══
   Her aparatın yeri, durumu, hangi tezgahta olduğu ve bakım ihtiyacı.
   Veri store.fikstur[] — kayıt bazında birleşir (aynı anda iki cihazdan düzenleme güvenli). */
var FK={q:'',st:'',dep:'',sk:'kod',sd:1};
var FK_ST={raf:['Rafta','#3f9f73'],tezgah:['Tezgahta','#4f6fd1'],bakim:['Bakımda','#c48a45'],hurda:['Hurda','#8b9bb0']};
function canFikView(){ try{ if(!FIK_ENABLED||!currentUser) return false; if(DEMO_MODE||isSysAdmin()) return true; return typeof can==='function'&&can('fikstur'); }catch(e){ return false; } }
function canFikEdit(){ return canFikView(); }
function fikList(){ if(!Array.isArray(store.fikstur)) store.fikstur=[]; return store.fikstur.filter(function(x){ return !x.silindi; }); }
function fikBakimDurum(x){ if(!x.bakimGun||!x.sonBakim) return null; var kalan=Math.round((new Date(x.sonBakim).getTime()+x.bakimGun*86400000-Date.now())/86400000); return kalan; }
function fikNavSync(){
  try{
    var show=canFikView(), roles=document.getElementById('roles');
    if(roles&&!document.querySelector('.role-btn[data-role="fikstur"]')){
      var b=document.createElement('button'); b.className='role-btn'; b.dataset.role='fikstur'; b.innerHTML='<span class="dot" style="background:#8a77c9"></span>🧩 Aparat';
      var ref=roles.querySelector('.role-btn[data-role="envanter"]'); if(ref&&ref.nextSibling) roles.insertBefore(b,ref.nextSibling); else roles.appendChild(b);
    }
    var di=document.getElementById('drawerItems');
    if(di&&!di.querySelector('[data-role="fikstur"]')){
      var d=document.createElement('button'); d.className='mob-d-item'; d.setAttribute('data-role','fikstur'); d.setAttribute('onclick','drawerNav(this)');
      d.innerHTML='<span class="mob-d-dot" style="background:#8a77c9"></span><span class="mob-d-label">🧩 Aparat / Fikstür</span>';
      var r2=di.querySelector('[data-role="envanter"]'); if(r2&&r2.nextSibling) di.insertBefore(d,r2.nextSibling); else di.appendChild(d);
    }
    var v=document.getElementById('view-fikstur');
    if(!v){ var kv=document.getElementById('view-oee')||document.getElementById('view-kpi'); v=document.createElement('section'); v.id='view-fikstur'; v.style.display='none';
      if(kv&&kv.parentNode) kv.parentNode.insertBefore(v,kv.nextSibling); else document.body.appendChild(v); }
    document.querySelectorAll('[data-role="fikstur"]').forEach(function(x){ x.style.display=show?'':'none'; });
    var on=show&&role==='fikstur'; v.style.display=on?'block':'none';
    if(on){ ['view-oee','view-opex'].forEach(function(id){ var e=document.getElementById(id); if(e) e.style.display='none'; }); renderFikstur(); }
  }catch(e){}
}
function fkSet(k,v){ FK[k]=v; renderFikstur(); }
function fkSort(k){ if(FK.sk===k) FK.sd=-FK.sd; else { FK.sk=k; FK.sd=1; } renderFikstur(); }
function renderFikstur(){
  var v=document.getElementById('view-fikstur'); if(!v) return;
  if(!canFikView()){ v.innerHTML='<div class="oee-empty">Bu ekran için yetkiniz yok.</div>'; return; }
  var ae=document.activeElement; if(ae&&ae.id==='fkQ'&&v.contains(ae)) return;   // yazarken yenileme yok
  var L=fikList(), ed=canFikEdit(), deps=(store.config.departments||[]).map(function(d){ return d.name; });
  var q=normTr(FK.q);
  var R=L.filter(function(x){
    if(FK.st==='bakimGecti'){ var k=fikBakimDurum(x); if(k==null||k>=0) return false; }
    else if(FK.st&&x.durum!==FK.st) return false;
    if(FK.dep&&x.bolum!==FK.dep) return false;
    if(q&&normTr([x.kod,x.ad,x.parca,x.raf,x.tezgah,x.not].join(' ')).indexOf(q)<0) return false; return true; });
  R.sort(function(p,r){ var A=p[FK.sk]||'', B=r[FK.sk]||''; return String(A).localeCompare(String(B),'tr',{numeric:true})*FK.sd; });
  var cnt=function(s){ return L.filter(function(x){ return x.durum===s; }).length; };
  var gecti=L.filter(function(x){ var k=fikBakimDurum(x); return k!=null&&k<0; }).length;
  var tile=function(id,t,n,c){ return '<button class="fk-t'+(FK.st===id?' on':'')+'" onclick="fkSet(\'st\',\''+(FK.st===id?'':id)+'\')"><span>'+t+'</span><b style="color:'+c+'">'+n+'</b></button>'; };
  var arr=function(k){ return FK.sk===k?(FK.sd>0?' ▲':' ▼'):' ⇅'; };
  var h='<div class="fk"><div class="fk-hd"><h2>🧩 Aparat / Fikstür</h2><span class="fk-sub">'+L.length+' kayıt</span>'
    +(ed?'<button class="btn" onclick="fkEdit()">＋ Yeni aparat</button>':'')+'<button class="btn ghost" onclick="fkXls()">⤓ Excel</button></div>'
    +'<div class="fk-tiles">'+tile('raf','Rafta',cnt('raf'),FK_ST.raf[1])+tile('tezgah','Tezgahta',cnt('tezgah'),FK_ST.tezgah[1])+tile('bakim','Bakımda',cnt('bakim'),FK_ST.bakim[1])+tile('bakimGecti','Bakımı geçti',gecti,'#cf5d55')+'</div>'
    +'<div class="fk-f"><input id="fkQ" type="search" autocomplete="off" placeholder="Kod, ad, parça, raf veya tezgah ara…" value="'+esc(FK.q)+'" onkeydown="if(event.key===\'Enter\'){FK.q=this.value;this.blur();renderFikstur();}" onblur="if(FK.q!==this.value){FK.q=this.value;renderFikstur();}">'
    +'<select onchange="fkSet(\'dep\',this.value)"><option value="">Tüm bölümler</option>'+deps.map(function(d){ return '<option'+(FK.dep===d?' selected':'')+'>'+esc(d)+'</option>'; }).join('')+'</select>'
    +((FK.q||FK.st||FK.dep)?'<button class="btn ghost" onclick="FK.q=\'\';FK.st=\'\';FK.dep=\'\';renderFikstur()">✕ Temizle</button>':'')+'</div>';
  if(!L.length){ h+='<div class="oee-empty">Henüz aparat yok.'+(ed?' “＋ Yeni aparat” ile ekleyin.':'')+'</div></div>'; v.innerHTML=h; return; }
  h+='<div class="fk-tw"><table class="fk-tb"><thead><tr>'
    +[['kod','Kod'],['ad','Aparat adı'],['parca','Parça / iş'],['raf','Raf'],['durum','Durum'],['tezgah','Tezgah'],['sonBakim','Son bakım']].map(function(c){ return '<th onclick="fkSort(\''+c[0]+'\')">'+c[1]+'<i>'+arr(c[0])+'</i></th>'; }).join('')
    +'</tr></thead><tbody>'+R.map(function(x){ var s=FK_ST[x.durum]||FK_ST.raf, k=fikBakimDurum(x);
      var bk=x.sonBakim?_dmy(x.sonBakim)+(k==null?'':k<0?' <em class="fk-late">'+(-k)+' gün geçti</em>':k<=7?' <em class="fk-soon">'+k+' gün kaldı</em>':''):'—';
      return '<tr onclick="fkOpen(\''+x.id+'\')"><td class="fk-k">'+esc(x.kod||'')+'</td><td>'+esc(x.ad||'')+'</td><td>'+esc(x.parca||'—')+'</td><td>'+esc(x.raf||'—')+'</td>'
        +'<td><span class="fk-s" style="color:'+s[1]+';border-color:'+s[1]+'">'+s[0]+'</span></td><td>'+esc(x.tezgah||'—')+'</td><td>'+bk+'</td></tr>'; }).join('')
    +'</tbody></table></div>'+(R.length?'':'<div class="oee-empty">Bu süzgeçte kayıt yok.</div>')+'</div>';
  v.innerHTML=h;
}
function _fkMac(){ var o=[]; (store.config.departments||[]).forEach(function(d){ (d.machines||[]).forEach(function(m){ o.push([m,d.name]); }); }); return o; }
function fkEdit(id){
  if(!canFikEdit()){ notify('Yetki yok','Aparat kaydını takımhane düzenler','err'); return; }
  var x=id?fikList().find(function(y){ return y.id===id; }):null; x=x||{durum:'raf'};
  var deps=(store.config.departments||[]).map(function(d){ return d.name; });
  var ov=document.createElement('div'); ov.className='o4-ov'; ov.onclick=function(e){ if(e.target===ov) ov.remove(); };
  var f=function(k,l,ph,t){ return '<label>'+l+'<input id="fk_'+k+'" type="'+(t||'text')+'" autocomplete="off" placeholder="'+(ph||'')+'" value="'+esc(x[k]||'')+'"></label>'; };
  ov.innerHTML='<div class="o4-md"><div class="o4-ch"><h3>'+(id?'Aparatı düzenle':'Yeni aparat')+'</h3><button class="o4-x" onclick="this.closest(\'.o4-ov\').remove()">×</button></div>'
    +'<div class="rp-g">'+f('kod','Aparat kodu *','APR-001')+f('ad','Aparat adı *','Ör. Kelepçe aparatı')+f('parca','Parça / iş','Hangi parça için')+f('raf','Raf / lokasyon','Ör. Raf B-3')
    +'<label>Bölüm<select id="fk_bolum"><option value="">—</option>'+deps.map(function(d){ return '<option'+(x.bolum===d?' selected':'')+'>'+esc(d)+'</option>'; }).join('')+'</select></label>'
    +'<label>Bakım aralığı (gün)<input id="fk_bakimGun" type="number" min="0" inputmode="numeric" placeholder="Ör. 90" value="'+(x.bakimGun||'')+'"></label>'
    +'<label style="grid-column:1/-1">Not<input id="fk_not" type="text" autocomplete="off" value="'+esc(x.not||'')+'"></label></div>'
    +'<div class="rp-b"><button class="btn" onclick="fkSave(\''+(id||'')+'\')">Kaydet</button>'+(id?'<button class="btn ghost" style="color:var(--red)" onclick="fkDel(\''+id+'\')">Sil</button>':'')+'</div></div>';
  document.body.appendChild(ov);
}
function fkSave(id){
  var g=function(k){ var e=document.getElementById('fk_'+k); return e?String(e.value||'').trim():''; };
  var kod=g('kod'), ad=g('ad'); if(!kod||!ad){ notify('Eksik','Aparat kodu ve adı zorunlu','err'); return; }
  if(!Array.isArray(store.fikstur)) store.fikstur=[];
  if(fikList().some(function(y){ return normTr(y.kod)===normTr(kod)&&y.id!==id; })){ notify('Bu kod zaten var',kod,'err'); return; }
  var x=id?store.fikstur.find(function(y){ return y.id===id; }):null;
  if(!x){ x={id:'F'+now().toString(36)+Math.random().toString(36).slice(2,5),durum:'raf',gecmis:[{ts:now(),by:userName(currentUser),t:'Kayıt açıldı'}]}; store.fikstur.push(x); }
  x.kod=kod; x.ad=ad; x.parca=g('parca'); x.raf=g('raf'); x.bolum=g('bolum'); x.bakimGun=+g('bakimGun')||0; x.not=g('not'); x._upd=now();
  save(); var o=document.querySelector('.o4-ov'); if(o) o.remove(); renderFikstur(); notify('Kaydedildi',kod,'ok');
}
function fkDel(id){
  if(!confirm('Bu aparat kaydı silinsin mi?')) return;
  var x=(store.fikstur||[]).find(function(y){ return y.id===id; }); if(!x) return;
  x.silindi=true; x._upd=now(); save(); var o=document.querySelector('.o4-ov'); if(o) o.remove(); renderFikstur();
}
function fkOpen(id){
  var x=fikList().find(function(y){ return y.id===id; }); if(!x) return;
  var ed=canFikEdit(), s=FK_ST[x.durum]||FK_ST.raf, k=fikBakimDurum(x);
  var macs=_fkMac();
  var ov=document.createElement('div'); ov.className='o4-ov'; ov.onclick=function(e){ if(e.target===ov) ov.remove(); };
  var row=function(l,v){ return '<div class="fk-r"><span>'+l+'</span><b>'+v+'</b></div>'; };
  ov.innerHTML='<div class="o4-md"><div class="o4-ch"><h3>'+esc(x.kod)+' · '+esc(x.ad)+'</h3><button class="o4-x" onclick="this.closest(\'.o4-ov\').remove()">×</button></div>'
    +'<div class="fk-sb" style="color:'+s[1]+';border-color:'+s[1]+'">'+s[0]+(x.tezgah&&x.durum==='tezgah'?' · '+esc(x.tezgah):'')+'</div>'
    +row('Parça / iş',esc(x.parca||'—'))+row('Raf',esc(x.raf||'—'))+row('Bölüm',esc(x.bolum||'—'))
    +row('Son bakım',x.sonBakim?_dmy(x.sonBakim):'—')+row('Bakım aralığı',x.bakimGun?x.bakimGun+' gün'+(k==null?'':k<0?' · <span class="fk-late">'+(-k)+' gün geçti</span>':' · '+k+' gün kaldı'):'—')
    +(x.not?row('Not',esc(x.not)):'')
    +(ed?('<h4>Durum değiştir</h4><div class="fk-act">'
      +'<button class="btn ghost" onclick="fkMove(\''+x.id+'\',\'raf\')">📦 Rafa al</button>'
      +'<select id="fkTz"><option value="">Tezgah seç…</option>'+macs.map(function(m){ return '<option value="'+esc(m[0])+'"'+(x.tezgah===m[0]?' selected':'')+'>'+esc(m[0])+' · '+esc(m[1])+'</option>'; }).join('')+'</select>'
      +'<button class="btn ghost" onclick="fkMove(\''+x.id+'\',\'tezgah\')">🏭 Tezgaha ver</button>'
      +'<button class="btn ghost" onclick="fkMove(\''+x.id+'\',\'bakim\')">🔧 Bakıma al</button>'
      +'<button class="btn ghost" onclick="fkMove(\''+x.id+'\',\'bakimBitti\')">✅ Bakım tamamlandı</button>'
      +'<button class="btn ghost" onclick="fkMove(\''+x.id+'\',\'hurda\')">🗑 Hurdaya ayır</button></div>'
      +'<button class="btn" style="width:100%;margin-top:8px" onclick="this.closest(\'.o4-ov\').remove();fkEdit(\''+x.id+'\')">✎ Bilgileri düzenle</button>'):'')
    +'<h4>Geçmiş</h4><div class="fk-h">'+((x.gecmis||[]).slice().reverse().slice(0,30).map(function(g){ return '<div><span>'+fmtFull(g.ts)+'</span><b>'+esc(g.t)+'</b><em>'+esc(g.by||'')+'</em></div>'; }).join('')||'<div class="o4-note">Kayıt yok</div>')+'</div></div>';
  document.body.appendChild(ov);
}
function fkMove(id,to){
  if(!canFikEdit()) return; var x=(store.fikstur||[]).find(function(y){ return y.id===id; }); if(!x) return;
  var t='';
  if(to==='tezgah'){ var tz=(document.getElementById('fkTz')||{}).value; if(!tz){ notify('Tezgah seçin','','err'); return; } x.durum='tezgah'; x.tezgah=tz; t='Tezgaha verildi: '+tz; }
  else if(to==='raf'){ x.durum='raf'; x.tezgah=''; t='Rafa alındı'+(x.raf?' ('+x.raf+')':''); }
  else if(to==='bakim'){ x.durum='bakim'; x.tezgah=''; t='Bakıma alındı'; }
  else if(to==='bakimBitti'){ x.durum='raf'; x.tezgah=''; x.sonBakim=new Date().toISOString().slice(0,10); t='Bakım tamamlandı, rafa alındı'; }
  else if(to==='hurda'){ if(!confirm('Aparat hurdaya ayrılsın mı?')) return; x.durum='hurda'; x.tezgah=''; t='Hurdaya ayrıldı'; }
  (x.gecmis=x.gecmis||[]).push({ts:now(),by:userName(currentUser),t:t}); if(x.gecmis.length>60) x.gecmis=x.gecmis.slice(-60);
  x._upd=now(); save(); var o=document.querySelector('.o4-ov'); if(o) o.remove(); renderFikstur(); fkOpen(id);
}
function fkXls(){
  if(typeof XLSX==='undefined'){ notify('Excel kütüphanesi yok','','err'); return; }
  var rows=[['Kod','Aparat adı','Parça / iş','Raf','Bölüm','Durum','Tezgah','Son bakım','Bakım aralığı (gün)','Not']].concat(fikList().map(function(x){ return [x.kod,x.ad,x.parca||'',x.raf||'',x.bolum||'',(FK_ST[x.durum]||FK_ST.raf)[0],x.tezgah||'',x.sonBakim?_dmy(x.sonBakim):'',x.bakimGun||'',x.not||'']; }));
  var wb=XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(rows),'Aparatlar'); XLSX.writeFile(wb,'aparat-fikstur_'+new Date().toISOString().slice(0,10)+'.xlsx');
}
window.fikNavSync=fikNavSync; window.renderFikstur=renderFikstur; window.fkSet=fkSet; window.fkSort=fkSort; window.fkEdit=fkEdit; window.fkSave=fkSave; window.fkDel=fkDel; window.fkOpen=fkOpen; window.fkMove=fkMove; window.fkXls=fkXls;
window.canOPEX=canOPEX; window.opexNavSync=opexNavSync; window.renderOPEX=renderOPEX;
(function(){ var _ar=applyRoleUI; applyRoleUI=function(){ _ar.apply(this,arguments); opexNavSync(); try{ fikNavSync(); }catch(e){} }; })();
document.addEventListener('DOMContentLoaded', opexNavSync);
(function(){ var _ar=applyRoleUI; applyRoleUI=function(){ _ar.apply(this,arguments); oeeNavSync(); }; })();
document.addEventListener('DOMContentLoaded', oeeNavSync); setTimeout(oeeNavSync, 0);

/* OEE bölümü yalnızca OEE sekmesi seçiliyken görünür */
function oeeViewGuard(){ try{
  var v=document.getElementById('view-oee'); if(v) v.style.display=(role==='oee')?'block':'none';
  // OPEX bölümü de yalnız kendi sekmesinde görünür (diğer sekmelerin altına düşmesin)
  var x=document.getElementById('view-opex'); if(x) x.style.display=(role==='opex')?'block':'none';
}catch(e){} }
(function(){ var _ra=renderAll; renderAll=function(){ var r=_ra.apply(this,arguments); oeeViewGuard(); return r; }; })();
(function(){ if(typeof activateRole==='function'){ var _ac=activateRole; activateRole=function(){ var r=_ac.apply(this,arguments); oeeViewGuard(); return r; }; window.activateRole=activateRole; } })();
(function(){ var _ns=oeeNavSync; oeeNavSync=function(){ _ns.apply(this,arguments); oeeViewGuard(); }; window.oeeNavSync=oeeNavSync;
/* ═══ OPEX sekmesi — OPEX analiz paneli uygulama içinde. Yalnız yetkili kişi görür (başlangıçta Sistem Yöneticisi). ═══ */
function opexDemoHTML(){
  var ay=['Oca','Şub','Mar','Nis','May','Haz','Tem','Ağu','Eyl','Eki','Kas','Ara'], d=new Date(), vals=[], i;
  for(i=11;i>=0;i--){ var m=new Date(d.getFullYear(),d.getMonth()-i,1); vals.push([ay[m.getMonth()],Math.round(38+((i*7)%11)+(11-i)*0.8)]); }
  var mx=Math.max.apply(null,vals.map(function(x){return x[1];})), last=vals[vals.length-1][1];
  var bars=vals.map(function(x){ return '<div class="od-b"><em>'+x[1]+'k</em><i style="height:'+Math.round(x[1]/mx*100)+'%"></i><span>'+x[0]+'</span></div>'; }).join('');
  var sup=[['Tedarikçi A',19.4],['Tedarikçi B',13.1],['Tedarikçi C',8.7],['Tedarikçi D',4.9],['Tedarikçi E',2.1]], sm=sup[0][1];
  var cat=[['Takım gövdesi',41],['Kesici uç',33],['Tutucu',14],['Ekipman alımı',12]];
  var k=function(l,v,s){ return '<div class="o4-t"><span>'+l+'</span><b>'+v+'</b><em>'+s+'</em></div>'; };
  return '<div class="o4"><div class="o4-hd"><h2>💰 OPEX</h2><span class="o4-sub">Demo · örnek veri, gerçek firma bilgisi yok</span></div>'
    +'<div class="o4-tiles">'+k('Bu ay kesici takım','$'+last+'k','12 ay ortalaması $'+Math.round(vals.reduce(function(s,x){return s+x[1];},0)/12)+'k')+k('Takım gideri / ciro','%3,1','hedef %3,5 altı')+k('Bütçe kullanımı','%87','yıl sonu tahmini %96')+k('Ekipman alımı','$6,4k','bu ay')+'</div>'
    +'<div class="o4-card o4-wide"><div class="o4-ch"><h3>Aylık kesici takım gideri (USD)</h3></div><div class="od-bars">'+bars+'</div></div>'
    +'<div class="o4-card"><div class="o4-ch"><h3>Tedarikçiye göre alım · bu yıl</h3></div>'+sup.map(function(x){ return '<div class="o4-rs"><span><b>'+x[0]+'</b></span><span class="o4-bar"><i style="width:'+Math.round(x[1]/sm*100)+'%;background:#4f6fd1"></i></span><span>$'+x[1]+'k</span><span></span></div>'; }).join('')+'</div>'
    +'<div class="o4-card"><div class="o4-ch"><h3>Gider dağılımı</h3></div>'+cat.map(function(x){ return '<div class="o4-rs"><span><b>'+x[0]+'</b></span><span class="o4-bar"><i style="width:'+x[1]+'%;background:#3f9f86"></i></span><span>%'+x[1]+'</span><span></span></div>'; }).join('')+'</div>'
    +'<div class="o4-note" style="grid-column:1/-1">Gerçek sürümde satın alma Excel\'i yüklenir; tedarikçi, ürün, tutucu / takım gövdesi ayrımı ve bütçe takibi otomatik hesaplanır.</div></div>';
}
function canOPEX(){ try{ return !!currentUser && (DEMO_MODE || isSysAdmin() || (typeof can==='function' && can('opex'))); }catch(e){ return false; } }
var _opexTok='';
function opexNavSync(){
  try{
    var show=canOPEX();
    var roles=document.getElementById('roles');
    if(roles && !document.querySelector('.role-btn[data-role="opex"]')){
      var b=document.createElement('button'); b.className='role-btn'; b.dataset.role='opex'; b.innerHTML='<span class="dot" style="background:#4f6fd1"></span>💰 OPEX';
      var ref=roles.querySelector('.role-btn[data-role="oee"]')||roles.querySelector('.role-btn[data-role="kpi"]');
      if(ref&&ref.nextSibling) roles.insertBefore(b,ref.nextSibling); else roles.appendChild(b);
    }
    var di=document.getElementById('drawerItems');
    if(di && !di.querySelector('[data-role="opex"]')){
      var d=document.createElement('button'); d.className='mob-d-item'; d.setAttribute('data-role','opex'); d.setAttribute('onclick','drawerNav(this)');
      d.innerHTML='<span class="mob-d-dot" style="background:#4f6fd1"></span><span class="mob-d-label">💰 OPEX</span>';
      var r2=di.querySelector('[data-role="oee"]')||di.querySelector('[data-role="kpi"]');
      if(r2&&r2.nextSibling) di.insertBefore(d,r2.nextSibling); else di.appendChild(d);
    }
    var v=document.getElementById('view-opex');
    if(!v){
      var kv=document.getElementById('view-oee')||document.getElementById('view-kpi');
      v=document.createElement('section'); v.id='view-opex'; v.style.display='none';
      if(kv&&kv.parentNode) kv.parentNode.insertBefore(v,kv.nextSibling); else document.body.appendChild(v);
    }
    document.querySelectorAll('[data-role="opex"]').forEach(function(x){ x.style.display=show?'':'none'; });
    var on=show && role==='opex';
    v.style.display=on?'block':'none';
    if(on){ var vo=document.getElementById('view-oee'); if(vo) vo.style.display='none'; var vf=document.getElementById('view-fikstur'); if(vf) vf.style.display='none'; renderOPEX(); }
  }catch(e){}
}
function renderOPEX(){
  var v=document.getElementById('view-opex'); if(!v) return;
  if(!canOPEX()){ v.innerHTML='<div class="oee-empty">Bu ekran için yetkiniz yok.</div>'; return; }
  if(DEMO_MODE){ v.innerHTML=opexDemoHTML(); return; }
  if(!SERVER_MODE||!authToken){ v.innerHTML='<div class="oee-empty">OPEX ekranı için sunucu bağlantısı gerekir.</div>'; return; }
  if(_opexTok===authToken && v.querySelector('iframe')) return;   // panel bir kez yüklenir; sekme değişince durumu korunur
  _opexTok=authToken;
  v.innerHTML='<div class="oee-empty" id="opexWait">OPEX paneli açılıyor…</div><iframe class="opex-fr" title="OPEX analiz" scrolling="no" onload="opexFit(this)" src="api/opex?v='+APP_VERSION+'&t='+encodeURIComponent(authToken)+'"></iframe>';
}
/* OPEX önceden yükleme: giriş sonrası boşta iken panel gizli olarak hazırlanır,
   sekmeye dokununca anında açılır. Yalnız OPEX yetkisi olanlarda, bir kez. */
var _opexPre=false;
function opexPreload(){
  try{
    if(_opexPre||!canOPEX()||!SERVER_MODE||!authToken) return; _opexPre=true;
    var v=document.getElementById('view-opex'); if(!v||v.querySelector('iframe')) return;
    var go=function(){ if(v.querySelector('iframe')) return; _opexTok=authToken;
      v.innerHTML='<iframe class="opex-fr" title="OPEX analiz" scrolling="no" onload="opexFit(this)" src="api/opex?v='+APP_VERSION+'&t='+encodeURIComponent(authToken)+'"></iframe>'; };
    (window.requestIdleCallback||function(f){ setTimeout(f,4000); })(go,{timeout:8000});
  }catch(e){}
}
(function(){ var _ar=applyRoleUI; applyRoleUI=function(){ _ar.apply(this,arguments); setTimeout(opexPreload,2500); }; })();
/* Panel yüksekliği içeriğe göre ayarlanır: içte ikinci kaydırma çubuğu olmaz, sayfa tek parça kayar */
function opexFit(fr){
  var w=document.getElementById('opexWait'); if(w) w.remove();
  try{
    var d=fr.contentDocument; if(!d) return;
    var fit=function(){ var hh=Math.max(d.documentElement.scrollHeight,d.body?d.body.scrollHeight:0); if(hh>0) fr.style.height=hh+'px'; };
    fit(); if(window.ResizeObserver) new ResizeObserver(fit).observe(d.body);
    setTimeout(fit,400); setTimeout(fit,1500);
  }catch(e){}
}
window.opexFit=opexFit;

/* ═══ APARAT / FİKSTÜR YÖNETİMİ ═══
   Her aparatın yeri, durumu, hangi tezgahta olduğu ve bakım ihtiyacı.
   Veri store.fikstur[] — kayıt bazında birleşir (aynı anda iki cihazdan düzenleme güvenli). */
var FK={q:'',st:'',dep:'',sk:'kod',sd:1};
var FK_ST={raf:['Rafta','#3f9f73'],tezgah:['Tezgahta','#4f6fd1'],bakim:['Bakımda','#c48a45'],hurda:['Hurda','#8b9bb0']};
function canFikView(){ try{ if(!FIK_ENABLED||!currentUser) return false; if(DEMO_MODE||isSysAdmin()) return true; return typeof can==='function'&&can('fikstur'); }catch(e){ return false; } }
function canFikEdit(){ return canFikView(); }
function fikList(){ if(!Array.isArray(store.fikstur)) store.fikstur=[]; return store.fikstur.filter(function(x){ return !x.silindi; }); }
function fikBakimDurum(x){ if(!x.bakimGun||!x.sonBakim) return null; var kalan=Math.round((new Date(x.sonBakim).getTime()+x.bakimGun*86400000-Date.now())/86400000); return kalan; }
function fikNavSync(){
  try{
    var show=canFikView(), roles=document.getElementById('roles');
    if(roles&&!document.querySelector('.role-btn[data-role="fikstur"]')){
      var b=document.createElement('button'); b.className='role-btn'; b.dataset.role='fikstur'; b.innerHTML='<span class="dot" style="background:#8a77c9"></span>🧩 Aparat';
      var ref=roles.querySelector('.role-btn[data-role="envanter"]'); if(ref&&ref.nextSibling) roles.insertBefore(b,ref.nextSibling); else roles.appendChild(b);
    }
    var di=document.getElementById('drawerItems');
    if(di&&!di.querySelector('[data-role="fikstur"]')){
      var d=document.createElement('button'); d.className='mob-d-item'; d.setAttribute('data-role','fikstur'); d.setAttribute('onclick','drawerNav(this)');
      d.innerHTML='<span class="mob-d-dot" style="background:#8a77c9"></span><span class="mob-d-label">🧩 Aparat / Fikstür</span>';
      var r2=di.querySelector('[data-role="envanter"]'); if(r2&&r2.nextSibling) di.insertBefore(d,r2.nextSibling); else di.appendChild(d);
    }
    var v=document.getElementById('view-fikstur');
    if(!v){ var kv=document.getElementById('view-oee')||document.getElementById('view-kpi'); v=document.createElement('section'); v.id='view-fikstur'; v.style.display='none';
      if(kv&&kv.parentNode) kv.parentNode.insertBefore(v,kv.nextSibling); else document.body.appendChild(v); }
    document.querySelectorAll('[data-role="fikstur"]').forEach(function(x){ x.style.display=show?'':'none'; });
    var on=show&&role==='fikstur'; v.style.display=on?'block':'none';
    if(on){ ['view-oee','view-opex'].forEach(function(id){ var e=document.getElementById(id); if(e) e.style.display='none'; }); renderFikstur(); }
  }catch(e){}
}
function fkSet(k,v){ FK[k]=v; renderFikstur(); }
function fkSort(k){ if(FK.sk===k) FK.sd=-FK.sd; else { FK.sk=k; FK.sd=1; } renderFikstur(); }
function renderFikstur(){
  var v=document.getElementById('view-fikstur'); if(!v) return;
  if(!canFikView()){ v.innerHTML='<div class="oee-empty">Bu ekran için yetkiniz yok.</div>'; return; }
  var ae=document.activeElement; if(ae&&ae.id==='fkQ'&&v.contains(ae)) return;   // yazarken yenileme yok
  var L=fikList(), ed=canFikEdit(), deps=(store.config.departments||[]).map(function(d){ return d.name; });
  var q=normTr(FK.q);
  var R=L.filter(function(x){
    if(FK.st==='bakimGecti'){ var k=fikBakimDurum(x); if(k==null||k>=0) return false; }
    else if(FK.st&&x.durum!==FK.st) return false;
    if(FK.dep&&x.bolum!==FK.dep) return false;
    if(q&&normTr([x.kod,x.ad,x.parca,x.raf,x.tezgah,x.not].join(' ')).indexOf(q)<0) return false; return true; });
  R.sort(function(p,r){ var A=p[FK.sk]||'', B=r[FK.sk]||''; return String(A).localeCompare(String(B),'tr',{numeric:true})*FK.sd; });
  var cnt=function(s){ return L.filter(function(x){ return x.durum===s; }).length; };
  var gecti=L.filter(function(x){ var k=fikBakimDurum(x); return k!=null&&k<0; }).length;
  var tile=function(id,t,n,c){ return '<button class="fk-t'+(FK.st===id?' on':'')+'" onclick="fkSet(\'st\',\''+(FK.st===id?'':id)+'\')"><span>'+t+'</span><b style="color:'+c+'">'+n+'</b></button>'; };
  var arr=function(k){ return FK.sk===k?(FK.sd>0?' ▲':' ▼'):' ⇅'; };
  var h='<div class="fk"><div class="fk-hd"><h2>🧩 Aparat / Fikstür</h2><span class="fk-sub">'+L.length+' kayıt</span>'
    +(ed?'<button class="btn" onclick="fkEdit()">＋ Yeni aparat</button>':'')+'<button class="btn ghost" onclick="fkXls()">⤓ Excel</button></div>'
    +'<div class="fk-tiles">'+tile('raf','Rafta',cnt('raf'),FK_ST.raf[1])+tile('tezgah','Tezgahta',cnt('tezgah'),FK_ST.tezgah[1])+tile('bakim','Bakımda',cnt('bakim'),FK_ST.bakim[1])+tile('bakimGecti','Bakımı geçti',gecti,'#cf5d55')+'</div>'
    +'<div class="fk-f"><input id="fkQ" type="search" autocomplete="off" placeholder="Kod, ad, parça, raf veya tezgah ara…" value="'+esc(FK.q)+'" onkeydown="if(event.key===\'Enter\'){FK.q=this.value;this.blur();renderFikstur();}" onblur="if(FK.q!==this.value){FK.q=this.value;renderFikstur();}">'
    +'<select onchange="fkSet(\'dep\',this.value)"><option value="">Tüm bölümler</option>'+deps.map(function(d){ return '<option'+(FK.dep===d?' selected':'')+'>'+esc(d)+'</option>'; }).join('')+'</select>'
    +((FK.q||FK.st||FK.dep)?'<button class="btn ghost" onclick="FK.q=\'\';FK.st=\'\';FK.dep=\'\';renderFikstur()">✕ Temizle</button>':'')+'</div>';
  if(!L.length){ h+='<div class="oee-empty">Henüz aparat yok.'+(ed?' “＋ Yeni aparat” ile ekleyin.':'')+'</div></div>'; v.innerHTML=h; return; }
  h+='<div class="fk-tw"><table class="fk-tb"><thead><tr>'
    +[['kod','Kod'],['ad','Aparat adı'],['parca','Parça / iş'],['raf','Raf'],['durum','Durum'],['tezgah','Tezgah'],['sonBakim','Son bakım']].map(function(c){ return '<th onclick="fkSort(\''+c[0]+'\')">'+c[1]+'<i>'+arr(c[0])+'</i></th>'; }).join('')
    +'</tr></thead><tbody>'+R.map(function(x){ var s=FK_ST[x.durum]||FK_ST.raf, k=fikBakimDurum(x);
      var bk=x.sonBakim?_dmy(x.sonBakim)+(k==null?'':k<0?' <em class="fk-late">'+(-k)+' gün geçti</em>':k<=7?' <em class="fk-soon">'+k+' gün kaldı</em>':''):'—';
      return '<tr onclick="fkOpen(\''+x.id+'\')"><td class="fk-k">'+esc(x.kod||'')+'</td><td>'+esc(x.ad||'')+'</td><td>'+esc(x.parca||'—')+'</td><td>'+esc(x.raf||'—')+'</td>'
        +'<td><span class="fk-s" style="color:'+s[1]+';border-color:'+s[1]+'">'+s[0]+'</span></td><td>'+esc(x.tezgah||'—')+'</td><td>'+bk+'</td></tr>'; }).join('')
    +'</tbody></table></div>'+(R.length?'':'<div class="oee-empty">Bu süzgeçte kayıt yok.</div>')+'</div>';
  v.innerHTML=h;
}
function _fkMac(){ var o=[]; (store.config.departments||[]).forEach(function(d){ (d.machines||[]).forEach(function(m){ o.push([m,d.name]); }); }); return o; }
function fkEdit(id){
  if(!canFikEdit()){ notify('Yetki yok','Aparat kaydını takımhane düzenler','err'); return; }
  var x=id?fikList().find(function(y){ return y.id===id; }):null; x=x||{durum:'raf'};
  var deps=(store.config.departments||[]).map(function(d){ return d.name; });
  var ov=document.createElement('div'); ov.className='o4-ov'; ov.onclick=function(e){ if(e.target===ov) ov.remove(); };
  var f=function(k,l,ph,t){ return '<label>'+l+'<input id="fk_'+k+'" type="'+(t||'text')+'" autocomplete="off" placeholder="'+(ph||'')+'" value="'+esc(x[k]||'')+'"></label>'; };
  ov.innerHTML='<div class="o4-md"><div class="o4-ch"><h3>'+(id?'Aparatı düzenle':'Yeni aparat')+'</h3><button class="o4-x" onclick="this.closest(\'.o4-ov\').remove()">×</button></div>'
    +'<div class="rp-g">'+f('kod','Aparat kodu *','APR-001')+f('ad','Aparat adı *','Ör. Kelepçe aparatı')+f('parca','Parça / iş','Hangi parça için')+f('raf','Raf / lokasyon','Ör. Raf B-3')
    +'<label>Bölüm<select id="fk_bolum"><option value="">—</option>'+deps.map(function(d){ return '<option'+(x.bolum===d?' selected':'')+'>'+esc(d)+'</option>'; }).join('')+'</select></label>'
    +'<label>Bakım aralığı (gün)<input id="fk_bakimGun" type="number" min="0" inputmode="numeric" placeholder="Ör. 90" value="'+(x.bakimGun||'')+'"></label>'
    +'<label style="grid-column:1/-1">Not<input id="fk_not" type="text" autocomplete="off" value="'+esc(x.not||'')+'"></label></div>'
    +'<div class="rp-b"><button class="btn" onclick="fkSave(\''+(id||'')+'\')">Kaydet</button>'+(id?'<button class="btn ghost" style="color:var(--red)" onclick="fkDel(\''+id+'\')">Sil</button>':'')+'</div></div>';
  document.body.appendChild(ov);
}
function fkSave(id){
  var g=function(k){ var e=document.getElementById('fk_'+k); return e?String(e.value||'').trim():''; };
  var kod=g('kod'), ad=g('ad'); if(!kod||!ad){ notify('Eksik','Aparat kodu ve adı zorunlu','err'); return; }
  if(!Array.isArray(store.fikstur)) store.fikstur=[];
  if(fikList().some(function(y){ return normTr(y.kod)===normTr(kod)&&y.id!==id; })){ notify('Bu kod zaten var',kod,'err'); return; }
  var x=id?store.fikstur.find(function(y){ return y.id===id; }):null;
  if(!x){ x={id:'F'+now().toString(36)+Math.random().toString(36).slice(2,5),durum:'raf',gecmis:[{ts:now(),by:userName(currentUser),t:'Kayıt açıldı'}]}; store.fikstur.push(x); }
  x.kod=kod; x.ad=ad; x.parca=g('parca'); x.raf=g('raf'); x.bolum=g('bolum'); x.bakimGun=+g('bakimGun')||0; x.not=g('not'); x._upd=now();
  save(); var o=document.querySelector('.o4-ov'); if(o) o.remove(); renderFikstur(); notify('Kaydedildi',kod,'ok');
}
function fkDel(id){
  if(!confirm('Bu aparat kaydı silinsin mi?')) return;
  var x=(store.fikstur||[]).find(function(y){ return y.id===id; }); if(!x) return;
  x.silindi=true; x._upd=now(); save(); var o=document.querySelector('.o4-ov'); if(o) o.remove(); renderFikstur();
}
function fkOpen(id){
  var x=fikList().find(function(y){ return y.id===id; }); if(!x) return;
  var ed=canFikEdit(), s=FK_ST[x.durum]||FK_ST.raf, k=fikBakimDurum(x);
  var macs=_fkMac();
  var ov=document.createElement('div'); ov.className='o4-ov'; ov.onclick=function(e){ if(e.target===ov) ov.remove(); };
  var row=function(l,v){ return '<div class="fk-r"><span>'+l+'</span><b>'+v+'</b></div>'; };
  ov.innerHTML='<div class="o4-md"><div class="o4-ch"><h3>'+esc(x.kod)+' · '+esc(x.ad)+'</h3><button class="o4-x" onclick="this.closest(\'.o4-ov\').remove()">×</button></div>'
    +'<div class="fk-sb" style="color:'+s[1]+';border-color:'+s[1]+'">'+s[0]+(x.tezgah&&x.durum==='tezgah'?' · '+esc(x.tezgah):'')+'</div>'
    +row('Parça / iş',esc(x.parca||'—'))+row('Raf',esc(x.raf||'—'))+row('Bölüm',esc(x.bolum||'—'))
    +row('Son bakım',x.sonBakim?_dmy(x.sonBakim):'—')+row('Bakım aralığı',x.bakimGun?x.bakimGun+' gün'+(k==null?'':k<0?' · <span class="fk-late">'+(-k)+' gün geçti</span>':' · '+k+' gün kaldı'):'—')
    +(x.not?row('Not',esc(x.not)):'')
    +(ed?('<h4>Durum değiştir</h4><div class="fk-act">'
      +'<button class="btn ghost" onclick="fkMove(\''+x.id+'\',\'raf\')">📦 Rafa al</button>'
      +'<select id="fkTz"><option value="">Tezgah seç…</option>'+macs.map(function(m){ return '<option value="'+esc(m[0])+'"'+(x.tezgah===m[0]?' selected':'')+'>'+esc(m[0])+' · '+esc(m[1])+'</option>'; }).join('')+'</select>'
      +'<button class="btn ghost" onclick="fkMove(\''+x.id+'\',\'tezgah\')">🏭 Tezgaha ver</button>'
      +'<button class="btn ghost" onclick="fkMove(\''+x.id+'\',\'bakim\')">🔧 Bakıma al</button>'
      +'<button class="btn ghost" onclick="fkMove(\''+x.id+'\',\'bakimBitti\')">✅ Bakım tamamlandı</button>'
      +'<button class="btn ghost" onclick="fkMove(\''+x.id+'\',\'hurda\')">🗑 Hurdaya ayır</button></div>'
      +'<button class="btn" style="width:100%;margin-top:8px" onclick="this.closest(\'.o4-ov\').remove();fkEdit(\''+x.id+'\')">✎ Bilgileri düzenle</button>'):'')
    +'<h4>Geçmiş</h4><div class="fk-h">'+((x.gecmis||[]).slice().reverse().slice(0,30).map(function(g){ return '<div><span>'+fmtFull(g.ts)+'</span><b>'+esc(g.t)+'</b><em>'+esc(g.by||'')+'</em></div>'; }).join('')||'<div class="o4-note">Kayıt yok</div>')+'</div></div>';
  document.body.appendChild(ov);
}
function fkMove(id,to){
  if(!canFikEdit()) return; var x=(store.fikstur||[]).find(function(y){ return y.id===id; }); if(!x) return;
  var t='';
  if(to==='tezgah'){ var tz=(document.getElementById('fkTz')||{}).value; if(!tz){ notify('Tezgah seçin','','err'); return; } x.durum='tezgah'; x.tezgah=tz; t='Tezgaha verildi: '+tz; }
  else if(to==='raf'){ x.durum='raf'; x.tezgah=''; t='Rafa alındı'+(x.raf?' ('+x.raf+')':''); }
  else if(to==='bakim'){ x.durum='bakim'; x.tezgah=''; t='Bakıma alındı'; }
  else if(to==='bakimBitti'){ x.durum='raf'; x.tezgah=''; x.sonBakim=new Date().toISOString().slice(0,10); t='Bakım tamamlandı, rafa alındı'; }
  else if(to==='hurda'){ if(!confirm('Aparat hurdaya ayrılsın mı?')) return; x.durum='hurda'; x.tezgah=''; t='Hurdaya ayrıldı'; }
  (x.gecmis=x.gecmis||[]).push({ts:now(),by:userName(currentUser),t:t}); if(x.gecmis.length>60) x.gecmis=x.gecmis.slice(-60);
  x._upd=now(); save(); var o=document.querySelector('.o4-ov'); if(o) o.remove(); renderFikstur(); fkOpen(id);
}
function fkXls(){
  if(typeof XLSX==='undefined'){ notify('Excel kütüphanesi yok','','err'); return; }
  var rows=[['Kod','Aparat adı','Parça / iş','Raf','Bölüm','Durum','Tezgah','Son bakım','Bakım aralığı (gün)','Not']].concat(fikList().map(function(x){ return [x.kod,x.ad,x.parca||'',x.raf||'',x.bolum||'',(FK_ST[x.durum]||FK_ST.raf)[0],x.tezgah||'',x.sonBakim?_dmy(x.sonBakim):'',x.bakimGun||'',x.not||'']; }));
  var wb=XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(rows),'Aparatlar'); XLSX.writeFile(wb,'aparat-fikstur_'+new Date().toISOString().slice(0,10)+'.xlsx');
}
window.fikNavSync=fikNavSync; window.renderFikstur=renderFikstur; window.fkSet=fkSet; window.fkSort=fkSort; window.fkEdit=fkEdit; window.fkSave=fkSave; window.fkDel=fkDel; window.fkOpen=fkOpen; window.fkMove=fkMove; window.fkXls=fkXls;
window.canOPEX=canOPEX; window.opexNavSync=opexNavSync; window.renderOPEX=renderOPEX;
(function(){ var _ar=applyRoleUI; applyRoleUI=function(){ _ar.apply(this,arguments); opexNavSync(); try{ fikNavSync(); }catch(e){} }; })();
document.addEventListener('DOMContentLoaded', opexNavSync); })();
setTimeout(oeeViewGuard,0); document.addEventListener('DOMContentLoaded',oeeViewGuard);


/* ═══ OEE v2 — Vardiya raporu düzeni (Operatör / Yönetici) ═══ */
OEE.view = OEE.view || (function(){ try{ return isSysAdmin()?'yon':'op'; }catch(e){ return 'op'; } })();
OEE.vrd = OEE.vrd||''; OEE.mk = OEE.mk||''; OEE.from=OEE.from||''; OEE.to=OEE.to||''; OEE.more=false; OEE.allM=false;
OEE.target = +(safeStorage.get('oee_target')||85)||85;
function _dmy(k){ return k? k.slice(8,10)+'.'+k.slice(5,7)+'.'+k.slice(0,4) : ''; }
function _sd(dk){ dk=Math.round(dk||0); var s=Math.floor(dk/60), d=dk%60; return s? (s+' sa'+(d?' '+d+' dk':'')) : (d+' dk'); }
function _oeeDays2(){
  var ks=Object.keys(OEE.days).sort(); if(!ks.length) return [];
  if(OEE.sel==='r'){ var f=OEE.from||ks[0], t=OEE.to||ks[ks.length-1]; return ks.filter(function(k){ return k>=f&&k<=t; }).map(function(k){ return OEE.days[k]; }); }
  var n=OEE.sel==='30'?30:OEE.sel==='7'?7:1; return ks.slice(-n).map(function(k){ return OEE.days[k]; });
}
function _agg2(list,v){
  var a=_oeeAgg(list); if(!v) return a;
  var i=+v-1, c=0,k=0,p=0; list.forEach(function(x){ var s=x.m.s[i]||[0,0,0]; c+=s[0]; k+=s[1]; p+=s[2]; });
  a.cal=c; a.kay=k; a.pl=p; a.plan=c+k; a.A=a.plan>0?Math.min(1,c/a.plan):null; a.oee=(a.A!=null&&a.P!=null)?a.A*a.P:null; return a;
}
function _scope(days,fn){ var l=[]; days.forEach(function(d){ Object.keys(d.m).forEach(function(k){ if(fn(k)) l.push({day:d,m:d.m[k]}); }); }); return l; }
function oeeSet(k,v){ OEE[k]=v; if(k==='target') safeStorage.set('oee_target',String(v)); renderOEE(); }
window.oeeSet=oeeSet;

function renderOEE2(){
  var root=document.getElementById('view-oee'); if(!root) return;
  if(!canOEE()){ root.innerHTML='<div class="oee-empty">Bu ekran için yetkiniz yok.</div>'; return; }
  if(!OEE.loaded){ root.innerHTML='<div class="oee-empty">'+(OEE.err?esc(OEE.err):'OEE verisi yükleniyor…')+'</div>'; oeeLoad(); return; }
  var up='<label class="oe-btn dark">↑ Duruş raporu yükle<input type="file" accept=".xlsx,.xls" onchange="oeeUpload(this)" hidden></label>';
  var ks=Object.keys(OEE.days).sort();
  var hdr='<div class="oe-top"><div class="oe-tt"><h2>OEE · Vardiya raporu</h2><span>Geçmiş performans · anlık veri değildir</span></div>'
    +'<div class="oe-tog"><button class="'+(OEE.view==='op'?'on':'')+'" onclick="oeeSet(\'view\',\'op\')">Operatör</button><button class="'+(OEE.view==='yon'?'on':'')+'" onclick="oeeSet(\'view\',\'yon\')">Yönetici</button></div>'
    +'<label class="oe-hup" title="Duruş Raporları Excel\'ini yükle">↑ Rapor yükle<input type="file" accept=".xlsx,.xls" onchange="oeeUpload(this)" hidden></label></div>';
  if(!ks.length){ root.innerHTML='<div class="oe">'+hdr+'<div class="oee-empty">Henüz rapor yok. Mevcut sistemden aldığınız <b>Duruş Raporları</b> Excel\'ini olduğu gibi yükleyin.</div></div>'; return; }
  var days=_oeeDays2(); if(!days.length){ OEE.sel='1'; days=_oeeDays2(); }
  var last=days[days.length-1], first=days[0], yon=OEE.view==='yon', v=OEE.vrd;
  var depOf=function(k){ return machineDept(String(k)); };
  var mset={}; days.forEach(function(d){ Object.keys(d.m).forEach(function(k){ mset[k]=1; }); });
  var mks=Object.keys(mset).sort(function(a,b){ return a.localeCompare(b,'tr',{numeric:true}); });
  var deps=[]; mks.forEach(function(k){ var d=depOf(k); if(deps.indexOf(d)<0) deps.push(d); }); deps.sort();
  if(!OEE.mk||!mset[OEE.mk]) OEE.mk=mks[0];
  if(OEE.dept&&deps.indexOf(OEE.dept)<0) OEE.dept='';
  var ymks=mks.filter(function(k){ return !OEE.dept||depOf(k)===OEE.dept; });
  if(OEE.ymk&&ymks.indexOf(OEE.ymk)<0) OEE.ymk='';
  var inScope=yon?function(k){ return (!OEE.dept||depOf(k)===OEE.dept)&&(!OEE.ymk||k===OEE.ymk); }:function(k){ return k===OEE.mk; };
  var T=_agg2(_scope(days,inScope),v), oee=_pc(T.oee), A=_pc(T.A), P=_pc(T.P);
  /* önceki raporla karşılaştırma */
  var cmp='', _dfv=null;
  if(OEE.sel==='1'){ var pi=ks.indexOf(last.d)-1; if(pi>=0){ var pd=OEE.days[ks[pi]], po=_pc(_agg2(_scope([pd],inScope),v).oee);
      if(po!=null&&oee!=null){ var df=oee-po; _dfv=df; cmp='<div class="oe-cmp"><span>'+_dmy(pd.d)+' raporuna göre</span><b class="'+(df>=0?'up':'dn')+'">'+(df>=0?'↑ +':'↓ ')+df+' puan</b></div>'; } }
    if(!cmp) cmp='<div class="oe-cmp"><b class="mut">Önceki raporla karşılaştırma yok</b></div>'; }
  var gap=oee==null?null:oee-OEE.target;
  var ring='conic-gradient(#ff8a1f 0 '+(oee||0)+'%,var(--bg2) '+(oee||0)+'% 100%)';
  var sel=function(o,cur,fn){ return '<select onchange="'+fn+'">'+o.map(function(x){ return '<option value="'+esc(x[0])+'"'+(x[0]===cur?' selected':'')+'>'+esc(x[1])+'</option>'; }).join('')+'</select>'; };
  var vOpt=[['','Tümü'],['1','1. vardiya'],['2','2. vardiya'],['3','3. vardiya']];
  var h='<div class="oe">'+hdr+'<div class="oe-side">';
  /* rapor bilgisi */
  h+='<div class="oe-rep"><span class="oe-ri">▣</span><div><b>Rapor: '+(days.length===1?_dmy(last.d):_dmy(first.d)+' – '+_dmy(last.d))+'</b><span>'+days.length+' rapor'+(last.by?' · son yükleyen '+esc(last.by):'')+'</span></div><button onclick="oeeSet(\'arc\',!OEE.arc)">ARŞİV</button></div>';
  if(OEE.arc&&isSysAdmin()) h+='<div class="oe-card oe-arc">'+ks.slice().reverse().map(function(k){ return '<div><span>'+esc(OEE.days[k].donem)+'</span><em>'+Object.keys(OEE.days[k].m).length+' tezgah</em><button onclick="oeeDelDay(\''+k+'\')">Sil</button></div>'; }).join('')+'</div>';
  /* dönem */
  h+='<div class="oe-seg">'+[['1','Son rapor'],['7','7 rapor'],['30','30 rapor'],['r','Tarih aralığı']].map(function(x){ return '<button class="'+(OEE.sel===x[0]?'on':'')+'" onclick="oeeSet(\'sel\',\''+x[0]+'\')">'+x[1]+'</button>'; }).join('')+'</div>';
  if(OEE.sel==='r') h+='<div class="oe-sel2"><label>Başlangıç<input type="date" min="'+ks[0]+'" max="'+ks[ks.length-1]+'" value="'+(OEE.from||ks[0])+'" onchange="oeeSet(\'from\',this.value)"></label><label>Bitiş<input type="date" min="'+ks[0]+'" max="'+ks[ks.length-1]+'" value="'+(OEE.to||ks[ks.length-1])+'" onchange="oeeSet(\'to\',this.value)"></label></div>';
  h+='<div class="oe-sel2'+(yon?' y3':'')+'">'+(yon
      ?'<label>Bölüm'+sel([['','Tüm bölümler']].concat(deps.map(function(d){ return [d,d]; })),OEE.dept||'',"OEE.ymk='';oeeSet('dept',this.value)")+'</label>'
       +'<label>Tezgah'+sel([['','Tüm tezgahlar']].concat(ymks.map(function(k){ return [k,k]; })),OEE.ymk||'',"oeeSet('ymk',this.value)")+'</label>'
      :'<label>Tezgah'+sel(mks.map(function(k){ return [k,k]; }),OEE.mk,"oeeSet('mk',this.value)")+'</label>')
    +'<label>Vardiya'+sel(vOpt,v,"oeeSet('vrd',this.value)")+'</label>'
    +'<label>Hedef OEE (%)<input type="number" min="1" max="100" value="'+OEE.target+'" onchange="oeeSet(\'target\',Math.max(1,Math.min(100,+this.value||85)))"></label></div>';
  /* ana gösterge */
  var nm=yon?(OEE.ymk?OEE.ymk:(OEE.dept||'Tüm tezgahlar')):OEE.mk, sub=yon?(OEE.ymk?'Tezgah · '+esc(depOf(OEE.ymk)):(OEE.dept?'Bölüm özeti':'Fabrika özeti')):'Tezgah performansı · '+esc(depOf(OEE.mk));
  h+='</div>%%OETILES%%<div class="oe-body">'+'<div class="oe-sec" style="order:10"><i>2</i>Kayıplar · nereden geliyor?</div>'+'<div class="oe-sec" style="order:20"><i>3</i>Dağılım · nerede, ne zaman?</div>'+(days.length>1?'<div class="oe-sec" style="order:30"><i>4</i>Gidişat · iyiye mi gidiyor?</div>':'');
  h+='<div class="oe-card oe-km"><div class="oe-ct"><b>'+(yon?'Genel performans':'Tezgah göstergesi')+'</b><span>'+(v?v+'. vardiya':'Tüm vardiyalar')+'</span><label class="oe-tgt">Hedef<input type="number" min="1" max="100" value="'+OEE.target+'" onchange="oeeSet(\'target\',Math.max(1,Math.min(100,+this.value||85)))"></label></div>'
    +'<div class="oe-main"><div class="oe-ring" style="background:'+ring+'"><div><b>'+(oee==null?'—':'%'+oee)+'</b><span>A × P*</span></div></div>'
    +'<div class="oe-mi"><b>'+esc(nm)+'</b><span>'+sub+'</span>'+(gap==null?'':'<em class="'+(gap>=0?'ok':'bad')+'">'+(gap>=0?Math.abs(gap)+' puan hedefin üstünde':Math.abs(gap)+' puan hedefin altında')+'</em>')+cmp+'</div></div>'
+'</div>';
  if(yon){
    var nT=mks.filter(inScope).length;

  }else{
    var tot=Math.max(1,T.cal+T.kay+T.pl);
    h+='<div class="oe-card oe-vsc"><div class="oe-ct"><b>Vardiya süreleri</b><span class="r">'+_sd(tot)+' toplam</span></div>'
      +'<div class="oe-stk"><i style="width:'+(T.cal/tot*100)+'%;background:var(--green)"></i><i style="width:'+(T.kay/tot*100)+'%;background:#ff8a1f"></i><i style="width:'+(T.pl/tot*100)+'%;background:var(--line2)"></i></div>'
      +[['Üretim',T.cal,'var(--green)'],['Plansız duruş',T.kay,'#ff8a1f'],['Planlı duruş',T.pl,'var(--line2)']].map(function(x){ return '<div class="oe-li"><i style="background:'+x[2]+'"></i><span>'+x[0]+'</span><b>'+_sd(x[1])+'</b></div>'; }).join('')+'</div>';
  }
  /* üç vardiya yan yana — dokununca o vardiya seçilir */
  var scopeL=_scope(days,inScope);
  var sv=[1,2,3].map(function(i){ var x=_agg2(scopeL,String(i)); return {i:i,o:_pc(x.oee),cal:x.cal,kay:x.kay,pl:x.pl}; });
  var smax=Math.max(1,Math.max.apply(null,sv.map(function(s){ return s.cal+s.kay+s.pl; })));
  h+='<div class="oe-card oe-shifts"><div class="oe-ct"><b>Vardiyalar</b><span class="r">'+(v?'<a onclick="oeeSet(\'vrd\',\'\')">tümünü göster</a>':'dokunun → filtrele')+'</span></div>'
    +sv.map(function(s){ var t=s.cal+s.kay+s.pl; var on=v===String(s.i);
      return '<button class="oe-sh'+(on?' on':'')+(t?'':' nil')+'" onclick="oeeSet(\'vrd\','+(on?'\'\'':'\''+s.i+'\'')+')"><span>'+s.i+'. vardiya</span>'
        +'<i>'+(t?'<u style="width:'+(s.cal/smax*100)+'%;background:var(--green)"></u><u style="width:'+(s.kay/smax*100)+'%;background:#ff8a1f"></u><u style="width:'+(s.pl/smax*100)+'%;background:var(--line2)"></u>':'')+'</i>'
        +'<b style="color:'+(s.o==null?'var(--ink-mut)':s.o>=OEE.target?'var(--green)':'#ff8a1f')+'">'+(t&&s.o!=null?'%'+s.o:'—')+'</b><em>'+(t?_sd(s.cal)+' çalıştı':'kayıt yok')+'</em></button>'; }).join('')
    +'<div class="oe-shl"><span><i style="background:var(--green)"></i>Üretim</span><span><i style="background:#ff8a1f"></i>Plansız</span><span><i style="background:var(--line2)"></i>Planlı</span></div></div>';
  /* trend */
  if(days.length>1){
    var dv=days.map(function(d){ return {k:d.d, v:_pc(_agg2(_scope([d],inScope),v).oee)}; });
    h+='<div class="oe-card oe-trend"><div class="oe-ct"><b>Günlük OEE</b><span class="r">hedef %'+OEE.target+'</span></div><div class="oe-tr" style="--t:'+OEE.target+'%">'+dv.map(function(x){ return '<div><em>'+(x.v==null?'—':x.v)+'</em><i style="height:'+(x.v||0)+'%;background:'+(x.v==null?'var(--line)':x.v>=OEE.target?'var(--green)':'#ff8a1f')+'"></i><span>'+x.k.slice(8)+'.'+x.k.slice(5,7)+'</span></div>'; }).join('')+'</div>';
    if(days.length>7){ var wk=[]; for(var w=0;w<days.length;w+=7){ var sl=days.slice(w,w+7); wk.push({k:_dmy(sl[0].d).slice(0,5)+'–'+_dmy(sl[sl.length-1].d).slice(0,5), v:_pc(_agg2(_scope(sl,inScope),v).oee)}); }
      h+='<div class="oe-sub">Haftalık ortalama</div><div class="oe-wk">'+wk.map(function(x){ return '<div><span>'+x.k+'</span><i><u style="width:'+(x.v||0)+'%;background:'+(x.v>=OEE.target?'var(--green)':'#ff8a1f')+'"></u></i><b>'+(x.v==null?'—':'%'+x.v)+'</b></div>'; }).join('')+'</div>'; }
    h+='</div>';
  }
  /* duruş nedenleri */
  var rs=Object.keys(T.l).sort(function(a,b){ return T.l[b].dk-T.l[a].dk; });
  h+='<div class="oe-card oe-reasons"><div class="oe-ct"><b>En büyük duruş nedenleri</b>'+(v?'<span class="r">tüm vardiyalar</span>':'')+'</div>'+(rs.length?rs.slice(0,isMob()?(yon?3:2):6).map(function(n,i){ return '<div class="oe-rs"><em>'+(i+1)+'</em><span>'+esc(n)+'</span><b>'+_sd(T.l[n].dk)+'</b></div>'; }).join(''):'<div class="oe-rs"><span>Plansız duruş yok</span></div>')+'</div>';
  if(yon){
    var ms=mks.filter(inScope).map(function(k){ var a=_agg2(_scope(days,function(x){ return x===k; }),v); var t=Object.keys(a.l).sort(function(x,y){ return a.l[y].dk-a.l[x].dk; })[0]; return {k:k,o:_pc(a.oee),t:t,td:t?a.l[t].dk:0,kay:a.kay}; });
    var ok=ms.filter(function(m){ return m.o!=null; }).sort(function(a,b){ return a.o-b.o; }), nil=ms.filter(function(m){ return m.o==null; });
    var c=function(o){ return o==null?'var(--ink-mut)':o>=OEE.target?'var(--green)':o>=60?'#ff8a1f':'var(--red)'; };
    var cn=[ok.filter(function(m){ return m.o>=OEE.target; }).length, ok.filter(function(m){ return m.o>=60&&m.o<OEE.target; }).length, ok.filter(function(m){ return m.o<60; }).length, nil.length];
    var lim=isMob()?6:12, show=OEE.allM?ok.concat(nil):ok.slice(0,lim);
    h+='<div class="oe-card oe-mlist"><div class="oe-ct"><b>Tezgah sonuçları</b><span class="r">En düşük göstergeler</span></div>'
      +'<div class="oe-lg"><i class="g">'+cn[0]+' iyi</i><i class="o">'+cn[1]+' orta</i><i class="b">'+cn[2]+' düşük</i><i>'+cn[3]+' verisiz</i></div>'
      +show.map(function(m){ return '<button class="oe-mr" onclick="oeeMachine(\''+esc(m.k)+'\')"><span>'+esc(m.k)+'</span><i><u style="width:'+(m.o||0)+'%;background:'+c(m.o)+'"></u></i><b style="color:'+c(m.o)+'">'+(m.o==null?'—':'%'+m.o)+'</b><em>›</em></button>'; }).join('')
      +(ms.length>lim?'<button class="oe-more" onclick="oeeSet(\'allM\',!OEE.allM)">'+(OEE.allM?'Daha az göster':'Tümünü göster ('+ms.length+')')+'</button>':'')+'</div>';
    var w0=ok[0]; if(w0&&w0.t) h+='<div class="oe-pri"><span>!</span><div><small>İyileştirme önceliği</small><b>'+esc(w0.k)+' · '+esc(w0.t)+'</b><em>'+_sd(w0.td)+' neden bazlı · '+_sd(w0.kay)+' toplam plansız kayıp</em></div></div>';
  }else{
    h+='<button class="oe-cta" onclick="oeeMachine(\''+esc(OEE.mk)+'\')">Tezgah detaylarını görüntüle ›</button>';
  }
  if(true){
    var lg={}; Object.keys(T.l).forEach(function(n){ var g=T.l[n].g; lg[g]=(lg[g]||0)+T.l[n].dk; });
    var gk=Object.keys(lg).sort(function(a,b){ return lg[b]-lg[a]; }), mx=gk.length?lg[gk[0]]:1;
    h+='<div class="oe-card oe-lossg"><div class="oe-ct"><b>Kayıp grupları</b><span class="r">'+_sd(T.kay)+'</span></div>'+gk.map(function(g){ return '<div class="oe-wk1"><span>'+esc(g)+'</span><i><u style="width:'+(lg[g]/mx*100)+'%"></u></i><b>'+_sd(lg[g])+'</b></div>'; }).join('')+'</div>';
  }
  h+='</div><div class="oe-note"><b>* Hesaplama notu:</b> Kalite (sağlam / toplam adet) verisi yok. Gösterilen yüzde kullanılabilirlik × performans ön göstergesidir; tam OEE değildir.</div>';
  h+='</div>';
  var totV=T.cal+T.kay+T.pl, cap=totV>0?Math.round(T.cal/totV*100):null, nTz=mks.filter(inScope).length;
  var tile=function(cls,ic,lb,val,desc,fn){ return '<div class="oet '+cls+'"'+(fn?' onclick="'+fn+'"':'')+'><span><i>'+ic+'</i>'+lb+'</span><b>'+val+'</b><em>'+desc+'</em></div>'; };
  var tiles='<div class="oe-tiles">'
    +tile('oet-b oet-wide','◎','OEE · '+esc(nm),oee==null?'—':oee+'<small>%</small>','Hedef %'+OEE.target+(gap==null?'':' · '+(gap>=0?Math.abs(gap)+' puan üstünde':Math.abs(gap)+' puan altında'))+(_dfv==null?'':' · önceki rapora göre '+(_dfv>=0?'↑ +':'↓ ')+_dfv),"oeeTile('oee')")
    +tile('oet-c','◷','Kullanılabilirlik',A==null?'—':A+'<small>%</small>','Çalışma ÷ (çalışma + plansız duruş)',"oeeTile('A')")
    +tile('oet-p','⚡','Performans',P==null?'—':P+'<small>%</small>','Gerçek hız ÷ hedef çevrim',"oeeTile('P')")
    +tile('oet-g','▤','Kapasite kullanımı',cap==null?'—':cap+'<small>%</small>','Çalışma ÷ toplam vardiya süresi',"oeeTile('cap')")
    +tile('oet-o','⏸','Plansız kayıp',_sd(T.kay),nTz+' tezgah · nedenleri için dokunun',"oeeTile('kay')")
    +'</div>';
  OEE._ctx={T:T,days:days,inScope:inScope,v:v,mks:mks,depOf:depOf,oee:oee,A:A,P:P,cap:cap,nm:nm};
  h=h.replace('%%OETILES%%','<div class="oe-sec"><i>1</i>Özet · sonuç ne?</div>'+tiles);
  root.innerHTML=h; OEE._m=mks.map(function(k){ var a=_oeeAgg(_scope(days,function(x){ return x===k; })); var tp=Object.keys(a.l).sort(function(x,y){ return a.l[y].dk-a.l[x].dk; });
    return {kod:k,dep:depOf(k),a:a,oee:_pc(a.oee),A:_pc(a.A),P:_pc(a.P),tops:tp.slice(0,5).map(function(n){ return [n,a.l[n].dk]; }),op:[],ie:[]}; });
}
renderOEE=renderOEE2; window.renderOEE=renderOEE2; _oeeDays=_oeeDays2;

/* OEE sekmesi: plan bilgisi gecikse de yetkili kullanıcı sekmeden atılmaz */
/* Rol listesinde olmayan, yetkiyle açılan sekmeler: OEE, OPEX, Aparat (demoda hepsi açık) */
function _xTab(r){ try{ return (r==='oee'&&(canOEE()||_keepOEE())) || (r==='opex'&&canOPEX()) || (r==='fikstur'&&canFikView()); }catch(e){ return false; } }
window._xTab=_xTab;
function _keepOEE(){ try{ return !!currentUser && (isSysAdmin() || (typeof can==='function' && can('oee'))); }catch(e){ return false; } }

/* ═══ @ ile kişi etiketleme (talep mesajları) ═══ */
var _mn={el:null,box:null,q:'',at:-1,i:0,list:[]};
function _mnPeople(){ try{ return (typeof uniqPersonnel==='function'?uniqPersonnel():(store.config.personnel||[])).filter(function(p){ return String(p.sicil)!==String(currentUser&&currentUser.sicil); }); }catch(e){ return []; } }
function _mnClose(){ if(_mn.box){ _mn.box.remove(); _mn.box=null; } _mn.at=-1; }
function _mnPick(k){ var p=_mn.list[k], el=_mn.el; if(!p||!el) return; var v=el.value, c=el.selectionStart, nm='@'+userName(p)+' ';
  el.value=v.slice(0,_mn.at)+nm+v.slice(c); var pos=_mn.at+nm.length; el.focus(); try{ el.setSelectionRange(pos,pos); }catch(e){} _mnClose(); }
window._mnPick=_mnPick;
function _mnShow(){
  var el=_mn.el, q=_mn.q.toLocaleLowerCase('tr');
  _mn.list=_mnPeople().filter(function(p){ return !q || userName(p).toLocaleLowerCase('tr').indexOf(q)>=0; }).slice(0,6);
  if(!_mn.list.length){ _mnClose(); return; }
  if(!_mn.box){ _mn.box=document.createElement('div'); _mn.box.className='mn-box'; document.body.appendChild(_mn.box); }
  var r=el.getBoundingClientRect();
  _mn.box.style.left=Math.max(8,r.left)+'px'; _mn.box.style.width=Math.min(320,r.width)+'px'; _mn.box.style.bottom=(window.innerHeight-r.top+6)+'px';
  _mn.box.innerHTML=_mn.list.map(function(p,k){ var ro=(typeof ROLE_LABEL!=='undefined'&&ROLE_LABEL[normRole(p.rol)])||p.rol||'';
    return '<button type="button" class="'+(k===_mn.i?'on':'')+'" onmousedown="event.preventDefault();_mnPick('+k+')"><b>'+esc(userName(p))+'</b><span>'+esc(ro)+(p.bolum?' · '+esc(p.bolum):'')+'</span></button>'; }).join('');
}
var MN_IDS=['msgInput','qrMsgInput','dmInput','dmText','dmMsg'];
document.addEventListener('input',function(e){
  var el=e.target; if(!el||MN_IDS.indexOf(el.id)<0) return;
  var c=el.selectionStart, v=el.value.slice(0,c), m=v.match(/(^|\s)@([^\s@]{0,20})$/);
  if(!m){ _mnClose(); return; }
  _mn.el=el; _mn.at=c-m[2].length-1; _mn.q=m[2]; _mn.i=0; _mnShow();
});
document.addEventListener('keydown',function(e){
  if(!_mn.box||e.target!==_mn.el) return;
  if(e.key==='ArrowDown'){ _mn.i=Math.min(_mn.list.length-1,_mn.i+1); _mnShow(); e.preventDefault(); }
  else if(e.key==='ArrowUp'){ _mn.i=Math.max(0,_mn.i-1); _mnShow(); e.preventDefault(); }
  else if(e.key==='Enter'||e.key==='Tab'){ _mnPick(_mn.i); e.preventDefault(); e.stopPropagation(); }
  else if(e.key==='Escape') _mnClose();
},true);
document.addEventListener('focusout',function(e){ if(e.target===_mn.el) setTimeout(_mnClose,150); });
/* Metindeki @Ad Soyad etiketlerini kişilere çevirir */
function _mnFind(text){
  var out=[]; if(!text||text.indexOf('@')<0) return out;
  _mnPeople().forEach(function(p){ var n='@'+userName(p); if(text.indexOf(n)>=0) out.push({sicil:String(p.sicil),name:userName(p)}); });
  return out;
}
/* Talep mesajı gönderilince etiketlenenlere bildirim gider */
function _mnWrap(fn,inputId,idArg){
  return function(id){
    var el=document.getElementById(inputId), text=el?el.value.trim():'';
    var ms=_mnFind(text), r=store.reqs.find(function(x){ return x.id===id; });
    var n0=r&&r.mesajlar?r.mesajlar.length:0;
    var res=fn.apply(this,arguments);
    try{
      r=store.reqs.find(function(x){ return x.id===id; });
      if(ms.length&&r&&r.mesajlar&&r.mesajlar.length>n0){
        var m=r.mesajlar[r.mesajlar.length-1]; m.mentions=ms; r._upd=now(); save();
        pushSend({roles:[], sicils:ms.map(function(x){ return x.sicil; }), title:'@ '+userName(currentUser)+' sizi etiketledi',
          body:(text.length>110?text.slice(0,110)+'…':text)+'\n'+reqLine(r), url:'/?req='+r.id, tag:'mn-'+r.id+'-'+now(), urgent:true});
      }
    }catch(e){}
    return res;
  };
}
if(typeof addMessage==='function'){ addMessage=_mnWrap(addMessage,'msgInput'); window.addMessage=addMessage; }
if(typeof addMessageQR==='function'){ addMessageQR=_mnWrap(addMessageQR,'qrMsgInput'); window.addMessageQR=addMessageQR; }

/* ═══ OEE kart detayı ═══ */
function oeeTile(kind){
  var C=OEE._ctx; if(!C) return; var T=C.T, v=C.v;
  var per=C.mks.filter(C.inScope).map(function(k){ var x=_agg2(_scope(C.days,function(y){ return y===k; }),v);
    return {k:k,o:_pc(x.oee),A:_pc(x.A),P:_pc(x.P),cal:x.cal,kay:x.kay,pl:x.pl,cap:(x.cal+x.kay+x.pl)>0?Math.round(x.cal/(x.cal+x.kay+x.pl)*100):null}; });
  var sv=[1,2,3].map(function(i){ var x=_agg2(_scope(C.days,C.inScope),String(i)); var t=x.cal+x.kay+x.pl; return {i:i,o:_pc(x.oee),A:_pc(x.A),cal:x.cal,kay:x.kay,pl:x.pl,t:t,cap:t?Math.round(x.cal/t*100):null}; });
  var col=function(o){ return o==null?'var(--ink-mut)':o>=OEE.target?'var(--green)':o>=60?'#ff8a1f':'var(--red)'; };
  var row=function(l,val,w,c,sub){ return '<div class="otd-r"><span>'+l+'</span><i><u style="width:'+Math.max(0,Math.min(100,w||0))+'%;background:'+c+'"></u></i><b style="color:'+c+'">'+val+'</b>'+(sub?'<em>'+sub+'</em>':'')+'</div>'; };
  var low=function(f,n){ return per.filter(function(m){ return m[f]!=null; }).sort(function(a,b){ return a[f]-b[f]; }).slice(0,n||6); };
  var mList=function(f,n){ var l=low(f,n); return l.length?l.map(function(m){ return '<button class="otd-m" onclick="document.getElementById(\'oeeMOv\').remove();oeeMachine(\''+esc(m.k)+'\')">'+row(esc(m.k),'%'+m[f],m[f],col(m[f]))+'</button>'; }).join(''):'<div class="otd-e">Veri yok</div>'; };
  var lg={}; Object.keys(T.l).forEach(function(n){ var g=T.l[n].g; lg[g]=(lg[g]||0)+T.l[n].dk; });
  var gk=Object.keys(lg).sort(function(a,b){ return lg[b]-lg[a]; }), gmx=gk.length?lg[gk[0]]:1;
  var rs=Object.keys(T.l).sort(function(a,b){ return T.l[b].dk-T.l[a].dk; });
  var S={
    oee:{t:'OEE',v:C.oee,f:'Kullanılabilirlik %'+(C.A==null?'—':C.A)+' × Performans %'+(C.P==null?'—':C.P)+' = %'+(C.oee==null?'—':C.oee)+'. Kalite verisi raporda olmadığı için hesaba girmez.',
      b:'<div class="otd-h">Vardiyalara göre</div>'+sv.map(function(s){ return row(s.i+'. vardiya',s.t&&s.o!=null?'%'+s.o:'—',s.o,col(s.o)); }).join('')
       +'<div class="otd-h">En düşük tezgahlar</div>'+mList('o')},
    A:{t:'Kullanılabilirlik',v:C.A,f:'Tezgahın planlanan sürenin ne kadarında çalıştığı: çalışma '+_sd(T.cal)+' ÷ (çalışma + plansız duruş '+_sd(T.kay)+'). Mola, temizlik ve planlı duruş hariç.',
      b:'<div class="otd-h">Vardiyalara göre</div>'+sv.map(function(s){ return row(s.i+'. vardiya',s.t&&s.A!=null?'%'+s.A:'—',s.A,col(s.A)); }).join('')
       +'<div class="otd-h">Kullanılabilirliği düşüren duruşlar</div>'+gk.slice(0,5).map(function(g){ return row(esc(g),_sd(lg[g]),lg[g]/gmx*100,'#ff8a1f'); }).join('')
       +'<div class="otd-h">En düşük tezgahlar</div>'+mList('A')},
    P:{t:'Performans',v:C.P,f:'Çalışılan sürede tezgahın hedef çevrime göre hızı. Raporun "Performans [Çalışılan]" değeri, çalışma süresine göre ağırlıklı, en çok %100.',
      b:'<div class="otd-h">En düşük tezgahlar</div>'+mList('P',8)
       +(function(){ var bad=[]; C.days.forEach(function(d){ (d.bad||[]).forEach(function(k){ if(C.inScope(k)&&bad.indexOf(k)<0) bad.push(k); }); }); return bad.length?'<div class="otd-w">⚙ Net çevrimi 1 dk girilmiş, hesaba alınmayan tezgahlar: <b>'+esc(bad.join(', '))+'</b></div>':''; })()},
    cap:{t:'Kapasite kullanımı',v:C.cap,f:'Toplam vardiya süresinin ne kadarında üretim yapıldığı. Kullanılabilirlikten farkı: planlı duruşlar (mola, temizlik, planlı bakım) da toplam süreye dahil.',
      b:'<div class="otd-stk"><i style="width:'+(T.cal/Math.max(1,T.cal+T.kay+T.pl)*100)+'%;background:var(--green)"></i><i style="width:'+(T.kay/Math.max(1,T.cal+T.kay+T.pl)*100)+'%;background:#ff8a1f"></i><i style="width:'+(T.pl/Math.max(1,T.cal+T.kay+T.pl)*100)+'%;background:var(--line2)"></i></div>'
       +[['Üretim',T.cal,'var(--green)'],['Plansız duruş',T.kay,'#ff8a1f'],['Planlı duruş',T.pl,'var(--ink-mut)']].map(function(x){ return '<div class="otd-li"><i style="background:'+x[2]+'"></i><span>'+x[0]+'</span><b>'+_sd(x[1])+'</b></div>'; }).join('')
       +'<div class="otd-h">Vardiyalara göre</div>'+sv.map(function(s){ return row(s.i+'. vardiya',s.cap==null?'—':'%'+s.cap,s.cap,col(s.cap),s.t?_sd(s.cal)+' / '+_sd(s.t):''); }).join('')
       +'<div class="otd-h">En düşük tezgahlar</div>'+mList('cap')},
    kay:{t:'Plansız kayıp',v:null,vt:_sd(T.kay),f:'Planlanan sürede tezgahın çalışmadığı süre. Planlı duruş ve tatil sayılmaz.',
      b:'<div class="otd-h">Kayıp grupları</div>'+gk.map(function(g){ return row(esc(g),_sd(lg[g]),lg[g]/gmx*100,'#ff8a1f','%'+Math.round(lg[g]/Math.max(1,T.kay)*100)); }).join('')
       +'<div class="otd-h">En çok süre alan nedenler</div>'+rs.slice(0,8).map(function(n){ return '<div class="otd-li"><span>'+esc(n)+'</span><b>'+_sd(T.l[n].dk)+'</b></div>'; }).join('')
       +'<div class="otd-h">En çok kayıp yaşayan tezgahlar</div>'+per.slice().sort(function(a,b){ return b.kay-a.kay; }).slice(0,6).map(function(m){ return '<button class="otd-m" onclick="document.getElementById(\'oeeMOv\').remove();oeeMachine(\''+esc(m.k)+'\')">'+row(esc(m.k),_sd(m.kay),m.kay/Math.max(1,per.reduce(function(s,x){ return Math.max(s,x.kay); },0))*100,'#ff8a1f')+'</button>'; }).join('')}
  }[kind]; if(!S) return;
  var old=document.getElementById('oeeMOv'); if(old) old.remove();
  var ov=document.createElement('div'); ov.id='oeeMOv'; ov.className='oee-mov';
  ov.innerHTML='<div class="oee-md otd" onclick="event.stopPropagation()"><div class="oee-mh"><div><b>'+S.t+'</b><span>'+esc(C.nm)+(v?' · '+v+'. vardiya':'')+'</span></div><em style="color:'+(kind==='kay'?'#ff8a1f':col(S.v))+'">'+(S.vt||(S.v==null?'—':'%'+S.v))+'</em><button onclick="document.getElementById(\'oeeMOv\').remove()" aria-label="Kapat">×</button></div>'
    +'<div class="otd-f">'+S.f+'</div>'+S.b+'</div>';
  ov.onclick=function(){ ov.remove(); };
  document.body.appendChild(ov);
}
window.oeeTile=oeeTile;

/* ═══ OEE v3 — Vardiya Sonucum (Operatör) / Vardiya Karşılaştırması (Yönetici) ═══ */
function _p1(x){ return x==null?'—':'%'+(Math.round(x*1000)/10).toFixed(1).replace('.',','); }
function _o3Days(){
  var ks=Object.keys(OEE.days).sort(); if(!ks.length) return [];
  var s=OEE.sel||'1';
  if(s.indexOf('d:')===0 && OEE.days[s.slice(2)]) return [OEE.days[s.slice(2)]];
  if(s==='r'){ var f=OEE.from||ks[0], t=OEE.to||ks[ks.length-1]; return ks.filter(function(k){ return k>=f&&k<=t; }).map(function(k){ return OEE.days[k]; }); }
  var n=s==='30'?30:s==='7'?7:1; return ks.slice(-n).map(function(k){ return OEE.days[k]; });
}
function _o3Prev(days){ var ks=Object.keys(OEE.days).sort(), i=ks.indexOf(days[0].d), n=days.length; if(i<n) return i>0?[OEE.days[ks[i-1]]]:null; return ks.slice(i-n,i).map(function(k){ return OEE.days[k]; }); }
function _o3Cnt(list,v){ var u=0,y=0,hu=false,hy=false; list.forEach(function(x){ var m=x.m;
  if(m.u){ hu=true; if(v) u+=m.u[+v-1]||0; else m.u.forEach(function(q){ u+=q; }); }
  if(m.y){ hy=true; if(v) y+=m.y[+v-1]||0; else m.y.forEach(function(q){ y+=q; }); } });
  return {u:hu?u:null, y:hy?y:null}; }
function renderOEE3(){
  var root=document.getElementById('view-oee'); if(!root) return;
  if(!canOEE()){ root.innerHTML='<div class="oee-empty">Bu ekran için yetkiniz yok.</div>'; return; }
  if(!OEE.loaded){ root.innerHTML='<div class="oee-empty">'+(OEE.err?esc(OEE.err):'OEE verisi yükleniyor…')+'</div>'; oeeLoad(); return; }
  var yon=OEE.view==='yon', v=OEE.vrd||'';
  var up='<label class="o3-up" title="Duruş Raporları Excel\'ini yükle">↑ Rapor yükle<input type="file" accept=".xlsx,.xls" onchange="oeeUpload(this)" hidden></label>';
  var hd='<div class="o3-hd"><div class="o3-tog"><button class="'+(yon?'':'on')+'" onclick="oeeSet(\'view\',\'op\')">👤 Operatör</button><button class="'+(yon?'on':'')+'" onclick="oeeSet(\'view\',\'yon\')">👥 Yönetici</button></div>'
    +'<h2>'+(yon?'Vardiya Karşılaştırması':'Vardiya Sonucum')+'</h2>'+up+'</div>';
  var ks=Object.keys(OEE.days).sort();
  if(!ks.length){ root.innerHTML='<div class="o3">'+hd+'<div class="oee-empty">Henüz rapor yok. Mevcut sistemden aldığınız <b>Duruş Raporları</b> Excel\'ini olduğu gibi yükleyin.</div></div>'; return; }
  var days=_o3Days(); if(!days.length){ OEE.sel='1'; days=_o3Days(); }
  var last=days[days.length-1], first=days[0];
  var depOf=function(k){ return machineDept(String(k)); };
  var mset={}; days.forEach(function(d){ Object.keys(d.m).forEach(function(k){ mset[k]=1; }); });
  var mks=Object.keys(mset).sort(function(x,y){ return x.localeCompare(y,'tr',{numeric:true}); });
  var deps=[]; mks.forEach(function(k){ var d=depOf(k); if(deps.indexOf(d)<0) deps.push(d); }); deps.sort();
  if(!OEE.mk||!mset[OEE.mk]) OEE.mk=mks[0];
  var ydep=OEE.ydep||''; if(ydep&&deps.indexOf(ydep)<0){ ydep=''; OEE.ydep=''; }
  var ymkL=mks.filter(function(k){ return !ydep||depOf(k)===ydep; }); if(OEE.ymk&&ymkL.indexOf(OEE.ymk)<0) OEE.ymk='';
  var inScope = yon ? function(k){ return (!ydep||depOf(k)===ydep)&&(!OEE.ymk||k===OEE.ymk); } : function(k){ return k===OEE.mk; };
  var L=_scope(days,inScope), T=_agg2(L,v), oee=T.oee, A=T.A, P=T.P;
  var tot=T.cal+T.kay+T.pl, cap=tot>0?T.cal/tot:null;
  var prev=_o3Prev(days), pT=prev?_agg2(_scope(prev,inScope),v):null, dif=(pT&&pT.oee!=null&&oee!=null)?Math.round((oee-pT.oee)*1000)/10:null;
  var nm = yon ? (OEE.ymk||ydep||'Tüm tezgahlar') : OEE.mk;
  var tgt=OEE.target/100;
  var pill=function(x){ return '<b class="o3-pl '+(x==null?'':x>=tgt?'g':x>=tgt-0.15?'o':'r')+'">'+_p1(x)+'</b>'; };
  var h='<div class="o3">'+hd;
  /* 4 gösterge kartı */
  var K=function(cls,ic,lb,val,desc,kind){ var t=_p1(val); return '<div class="oet '+cls+'" onclick="oeeTile(\''+kind+'\')"><span><i>'+ic+'</i>'+lb+'</span><b>'+(t==='—'?t:t.slice(1)+'<small>%</small>')+'</b><em>'+desc+'</em></div>'; };
  var tilesH='<div class="oe-tiles">'
    +K('oet-o','◎','OEE',oee,'Hedef %'+OEE.target+(oee==null?'':' · '+(oee*100>=OEE.target?'hedefte':Math.round(OEE.target-oee*100)+' puan altında')),'oee')
    +K('oet-g','▦','Kullanılabilirlik',A,'Çalışma ÷ planlı süre','A')
    +K('oet-b','◔','Performans',P,'Gerçek hız ÷ hedef çevrim','P')
    +K('oet-p','≋','Kapasite',cap,'Çalışma ÷ toplam vardiya','cap')+'</div>';
  /* filtreler — üstte, sıkı */
  var rOpt=[['1','Son rapor · '+_dmy(ks[ks.length-1])]].concat(ks.slice().reverse().slice(1,15).map(function(k){ return ['d:'+k,'Rapor · '+_dmy(k)]; })).concat([['7','Son 7 rapor'],['30','Son 30 rapor'],['r','Tarih aralığı…']]);
  var cs=function(ic,opts,cur,fn){ return '<label class="o3-cs"><i>'+ic+'</i><select onchange="'+fn+'">'+opts.map(function(o){ return '<option value="'+esc(o[0])+'"'+(o[0]===cur?' selected':'')+'>'+esc(o[1])+'</option>'; }).join('')+'</select></label>'; };
  var vOpt=[['','Tüm vardiya'],['1','1. vardiya'],['2','2. vardiya'],['3','3. vardiya']];
  h+='<div class="o3-filt"><div class="o3-fr o3-f2">'+cs('📅',rOpt,OEE.sel||'1',"oeeSet('sel',this.value)")+cs('◑',vOpt,v,"oeeSet('vrd',this.value)")+'</div>';
  if(yon) h+='<div class="o3-fr o3-f2b">'+cs('▤',[['','Tüm bölümler']].concat(deps.map(function(d){ return [d,d]; })),ydep,"OEE.ymk='';oeeSet('ydep',this.value)")
      +cs('⌧',[['','Tüm tezgahlar']].concat(ymkL.map(function(k){ return [k,k]; })),OEE.ymk||'',"oeeSet('ymk',this.value)")+'</div>';
  else h+='<div class="o3-fr">'+cs('⌧',mks.map(function(k){ return [k,'Tezgah '+k+' · '+depOf(k)]; }),OEE.mk,"oeeSet('mk',this.value)")+'</div>';
  if(OEE.sel==='r') h+='<div class="o3-fr o3-f2 o3-dates"><input type="date" min="'+ks[0]+'" max="'+ks[ks.length-1]+'" value="'+(OEE.from||ks[0])+'" onchange="oeeSet(\'from\',this.value)"><input type="date" min="'+ks[0]+'" max="'+ks[ks.length-1]+'" value="'+(OEE.to||ks[ks.length-1])+'" onchange="oeeSet(\'to\',this.value)"></div>';
  if(OEE.arc&&isSysAdmin()) h+='<div class="o3-card o3-arc">'+ks.slice().reverse().map(function(k){ return '<div><span>'+esc(OEE.days[k].donem)+'</span><em>'+Object.keys(OEE.days[k].m).length+' tezgah</em><button onclick="oeeDelDay(\''+k+'\')">Sil</button></div>'; }).join('')+'</div>';
  h+='<div class="o3-scope"><span>'+esc(nm)+' · '+(days.length===1?_dmy(last.d):_dmy(first.d)+' – '+_dmy(last.d))+(v?' · '+v+'. vardiya':'')+'</span>'
    +(isSysAdmin()?'<button onclick="oeeSet(\'arc\',!OEE.arc)">'+(OEE.arc?'Gizle':ks.length+' rapor yüklü')+'</button>':'')+'</div>';
  h+='</div>'+tilesH;
  /* Vardiya OEE */
  var o=oee==null?0:oee*100;
  var donut='<div class="o3-donut" style="background:conic-gradient(#ff8a1f 0 '+o+'%,var(--bg2) '+o+'% 100%)"><div><b>'+_p1(oee)+'</b><span>OEE</span></div></div>';
  h+='<div class="o3-card"><div class="o3-ct">'+(yon?'Vardiya OEE · '+esc(nm):'Vardiya OEE')+'</div><div class="o3-oee">'+donut;
  if(!yon){
    h+='<div class="o3-kl"><div><i>▦</i><span>Kullanılabilirlik</span>'+pill(A)+'</div><div><i>◔</i><span>Performans</span>'+pill(P)+'</div><div><i>≋</i><span>Kapasite kullanımı</span>'+pill(cap)+'</div></div>';
  }else{
    var hs=ks.slice(0,ks.indexOf(last.d)+1).slice(-6);
    var pts=hs.map(function(k){ var x=_agg2(_scope([OEE.days[k]],inScope),v).oee; return {k:k,v:x==null?null:x*100}; });
    var vv=pts.filter(function(p){ return p.v!=null; }).map(function(p){ return p.v; });
    var mn=vv.length?Math.min.apply(null,vv)-5:0, mx=vv.length?Math.max.apply(null,vv)+5:100; if(mx-mn<10){ mx+=5; mn-=5; }
    var W=230,Hh=66, X=function(i){ return pts.length<2?W/2:12+i*(W-24)/(pts.length-1); }, Y=function(q){ return 10+(1-(q-mn)/(mx-mn))*(Hh-20); };
    var path=pts.map(function(p,i){ return p.v==null?'':(i?'L':'M')+X(i).toFixed(1)+' '+Y(p.v).toFixed(1); }).join(' ').replace(/^\s*L/,'M');
    var svg=pts.length>1?'<svg viewBox="0 0 '+W+' '+(Hh+14)+'" class="o3-ln"><path d="'+path+' L'+X(pts.length-1).toFixed(1)+' '+Hh+' L'+X(0).toFixed(1)+' '+Hh+' Z" fill="rgba(255,138,31,.12)"/><path d="'+path+'" fill="none" stroke="#ff8a1f" stroke-width="2"/>'
      +pts.map(function(p,i){ return p.v==null?'':'<circle cx="'+X(i)+'" cy="'+Y(p.v)+'" r="3" fill="#fff" stroke="#ff8a1f" stroke-width="2"/><text x="'+X(i)+'" y="'+(Y(p.v)-7)+'" text-anchor="middle">%'+(Math.round(p.v*10)/10).toString().replace('.',',')+'</text>'; }).join('')
      +pts.map(function(p,i){ return '<text class="d" x="'+X(i)+'" y="'+(Hh+12)+'" text-anchor="middle">'+p.k.slice(8)+'.'+p.k.slice(5,7)+'</text>'; }).join('')+'</svg>':'<div class="o3-nolin">Grafik için en az iki rapor yükleyin</div>';
    h+='<div class="o3-yr"><div class="o3-yl"><i>⚙</i><span>Hedef</span><input type="number" min="1" max="100" value="'+OEE.target+'" onchange="oeeSet(\'target\',Math.max(1,Math.min(100,+this.value||85)))"><em>%</em></div>'
      +'<div class="o3-yl"><i>↗</i><span>Önceki rapora göre</span>'+(dif==null?'<b class="o3-pl">—</b>':'<b class="o3-pl '+(dif>=0?'g':'r')+'">'+(dif>=0?'↑ +':'↓ ')+String(dif).replace('.',',')+' puan</b>')+'</div>'+svg+'</div>';
  }
  h+='</div></div>';
  if(!yon){
    /* Üretim özeti */
    var cn=_o3Cnt(L,v), ger=(cn.u!=null&&cn.y)?cn.u/cn.y:null;
    h+='<div class="o3-card"><div class="o3-ct">Üretim Özeti</div><div class="o3-pc">'
      +'<div class="n"><i>▣</i><b>'+(cn.y==null?'—':cn.y)+'</b><span>Plan</span></div>'
      +'<div class="g"><i>✓</i><b>'+(cn.u==null?'—':cn.u)+'</b><span>Üretim</span></div>'
      +'<div class="o"><i>◷</i><b>'+(ger==null?'—':'%'+Math.round(ger*100))+'</b><span>Gerçekleşme</span></div>'
      +'<div class="b"><i>▮</i><b>—</b><span>Kalite</span></div></div>'
      +(cn.y==null?'<div class="o3-sm">Adet bilgisi için raporu bu sürümle yeniden yükleyin.</div>':'')+'</div>';
    /* Vardiya süreleri */
    var seg=function(x,c,t){ var w=tot?x/tot*100:0; return '<i style="width:'+w+'%;background:'+c+'">'+(w>=28?t:'')+'</i>'; };
    h+='<div class="o3-card"><div class="o3-ct">OEE İnceleme</div><div class="o3-stk">'+seg(T.cal,'#16a34a',_sd(T.cal))+seg(T.kay,'#ff8a1f',_sd(T.kay))+seg(T.pl,'#94a3b8',_sd(T.pl))+'</div>'
      +[['Üretim',T.cal,'#16a34a'],['Plansız duruş',T.kay,'#ff8a1f'],['Planlı mola / duruş',T.pl,'#94a3b8']].map(function(q){ return '<div class="o3-lg"><i style="background:'+q[2]+'"></i><span>'+q[0]+'</span><b>'+_sd(q[1])+'</b></div>'; }).join('')+'</div>';
    /* Duruş nedenleri */
    var rs=Object.keys(T.l).sort(function(x,y){ return T.l[y].dk-T.l[x].dk; }).slice(0,4), rmx=rs.length?T.l[rs[0]].dk:1;
    h+='<div class="o3-card"><div class="o3-ct">En Büyük Duruş Nedenleri</div>'+(rs.length?rs.map(function(n){ var d=T.l[n].dk; return '<div class="o3-rs"><span>'+esc(n)+'</span><i><u style="width:'+(d/rmx*100)+'%"></u></i><b>'+_sd(d)+'</b><em>%'+Math.round(d/Math.max(1,T.kay)*100)+'</em></div>'; }).join(''):'<div class="o3-sm">Plansız duruş yok</div>')+'</div>';
    h+='<button class="o3-open" onclick="oeeMachine(\''+esc(OEE.mk)+'\')"><i>▤</i>Vardiya Raporunu Aç<em>›</em></button>';
  }else{
    /* Tezgah sonuçları */
    var ms=mks.filter(inScope).map(function(k){ var f=function(y){ return y===k; }; var c=_agg2(_scope(days,f),v), p=prev?_agg2(_scope(prev,f),v):null;
      var t=Object.keys(c.l).sort(function(x,y){ return c.l[y].dk-c.l[x].dk; })[0];
      return {k:k,o:c.oee,p:p?p.oee:null,t:t,td:t?c.l[t].dk:0,kay:c.kay}; });
    var ok=ms.filter(function(m){ return m.o!=null; }).sort(function(x,y){ return x.o-y.o; }), nil=ms.filter(function(m){ return m.o==null; });
    var lim=OEE.allM?ok.length+nil.length:10, rows=ok.concat(nil).slice(0,lim);
    h+='<div class="o3-card"><div class="o3-ct">Tezgah Sonuçları (OEE) <span>en düşükten</span></div><div class="o3-tb"><div class="o3-th"><span>Tezgah</span><span>OEE</span><span>Hedef</span><span>Önceki</span><span>Değişim</span></div>'
      +rows.map(function(m){ var d=(m.o!=null&&m.p!=null)?Math.round((m.o-m.p)*1000)/10:null;
        return '<button class="o3-tr" onclick="oeeMachine(\''+esc(m.k)+'\')"><span>'+esc(m.k)+'</span>'+pill(m.o)+'<span>%'+OEE.target+'</span><span>'+_p1(m.p)+'</span><span class="'+(d==null?'':d>=0?'up':'dn')+'">'+(d==null?'—':(d>=0?'↑ +':'↓ ')+String(d).replace('.',','))+'</span></button>'; }).join('')
      +'</div>'+(ms.length>10?'<button class="o3-more" onclick="oeeSet(\'allM\',!OEE.allM)">'+(OEE.allM?'Daha az göster':'Tümünü göster ('+ms.length+')')+'</button>':'')+'</div>';
    var w0=ok[0];
    if(w0&&w0.t) h+='<div class="o3-card"><div class="o3-ct">İyileştirme Önceliği</div><div class="o3-pri"><i>⚠</i><div><b>'+esc(w0.k)+': '+esc(w0.t)+' kaybı</b><span>'+(days.length===1?'Raporlanan vardiyada ':'Seçili dönemde ')+_sd(w0.td)+' duruş (%'+Math.round(w0.td/Math.max(1,w0.kay)*100)+')</span></div></div></div>';
    h+='<button class="o3-open" onclick="oeeTile(\'kay\')"><i>▤</i>Vardiya Karşılaştırma Raporunu Aç<em>›</em></button>';
  }
  h+='<div class="o3-note">* Kalite (sağlam / toplam adet) verisi raporda yok; OEE = Kullanılabilirlik × Performans olarak gösterilir.</div></div>';
  root.innerHTML=h;
  OEE._ctx={T:T,days:days,inScope:inScope,v:v,mks:mks,depOf:depOf,oee:_pc(oee),A:_pc(A),P:_pc(P),cap:cap==null?null:Math.round(cap*100),nm:nm};
  OEE._m=mks.map(function(k){ var x=_oeeAgg(_scope(days,function(y){ return y===k; })); var tp=Object.keys(x.l).sort(function(p,q){ return x.l[q].dk-x.l[p].dk; });
    return {kod:k,dep:depOf(k),a:x,oee:_pc(x.oee),A:_pc(x.A),P:_pc(x.P),tops:tp.slice(0,5).map(function(n){ return [n,x.l[n].dk]; }),op:[],ie:[]}; });
}
function renderOEEAuto(){ return renderOEE3.apply(this,arguments); }  /* tek ekran: telefon ve bilgisayar aynı kurgu */
renderOEE=renderOEEAuto; window.renderOEE=renderOEEAuto;
/* ═══ OEE v4 — "Tarih × Vardiya × Makine" raporu (çok günlü) ═══
   Excel tarayıcıda okunur, sunucuya yalnız tezgah-vardiya özetleri gider
   (değerler 1 ondalık, duruşlar [neden,dk] çiftleri). Sunucu son 120 günü tutar. */
var O4={hr:(function(){ try{ return localStorage.getItem('o4hr')==='1'; }catch(e){ return false; } })(),d:{},n:[],rc:[],gn:[],loaded:false,loading:false,err:'',rng:'7',from:'',to:'',grain:'day',grp:'',mk:'',v:'',met:'oee',pl:false};
var O4M={oee:['OEE',85,65],k:['Kullanılabilirlik',90,75],p:['Performans',95,80],kk:['Kapasite Kullanımı',85,65]};
function _o4Key(){ return 'oee2_'+(tenantCode||'L'); }
function o4DemoData(){
  var rnd=(function(s){ return function(){ s=(s*9301+49297)%233280; return s/233280; }; })(7);
  var mk=[]; (store.config.departments||[]).forEach(function(d){ (d.machines||[]).forEach(function(m){ mk.push([m,d.name]); }); });
  var n=['Takım bekleme','Malzeme hazırlama','Ayar (setup)','Arıza · mekanik','Arıza · elektrik','Program kontrolü','Ölçüm bekleme','Planlı bakım','Mola / yemek'],
      gn=['Bekleme','Ayar','Arıza','Kalite','Planlı'], rc=[0,0,1,2,2,3,3,4,4];
  var days={}, today=new Date();
  for(var k=29;k>=0;k--){
    var dt=new Date(today.getTime()-k*86400000), iso=dt.toISOString().slice(0,10); if(dt.getDay()===0) continue;
    var M={};
    mk.forEach(function(p,mi){
      var base=0.62+0.05*(mi%3)+rnd()*0.12, s=[null,null,null];
      for(var v=0;v<3;v++){
        var ts=480, me=465, cal=Math.round(420+rnd()*40), K=Math.min(97,base*100+rnd()*10-v*2), P=Math.min(99,86+rnd()*10), O=K*P/100*(0.97+rnd()*0.02);
        var dur=Math.round(cal*(100-K)/100), L=[], left=dur;
        [0,1,2,3,5].forEach(function(ri){ if(left<=0) return; var dk=Math.round(left*(0.2+rnd()*0.4)); if(dk>3){ L.push(ri,dk); left-=dk; } });
        if(left>3) L.push(6,left);
        s[v]=[Math.round(cal/ts*1000)/10,Math.round(K*10)/10,Math.round(P*10)/10,Math.round(O*10)/10,dur,Math.round(rnd()*15),ts,me,cal,Math.round(cal*K/100),L];
      }
      M[p[0]]={g:p[1],s:s};
    });
    days[iso]={m:M};
  }
  return {days:days,n:n,rc:rc,gn:gn};
}
function o4Load(force){
  if(O4.loading||(O4.loaded&&!force)) return;
  if(DEMO_MODE){ var dd=o4DemoData(); O4.d=dd.days; O4.n=dd.n; O4.rc=dd.rc; O4.gn=dd.gn; O4.loaded=true; O4.loading=false; return; }
  O4.loading=true; O4.err='';
  var fin=function(){ O4.loaded=true; O4.loading=false; if(role==='oee') renderOEE4(); };
  if(!SERVER_MODE||!authToken){ try{ var x=JSON.parse(safeStorage.get(_o4Key())||'{}'); O4.d=x.days||{}; O4.n=x.n||[]; O4.rc=x.rc||[]; O4.gn=x.gn||[]; O4.av=Object.keys(O4.d).sort(); }catch(e){} fin(); return; }
  fetch('api/oee2?meta=1',{headers:getAuthHeaders(),cache:'no-cache'}).then(function(r){ if(!r.ok) throw new Error('HTTP '+r.status); return r.json(); })
    .then(function(m){ O4.n=m.n||[]; O4.rc=m.rc||[]; O4.gn=m.gn||[]; O4.av=(m.days||[]).slice().sort(); O4.d={}; O4.mo={};
      if(!O4.av.length){ fin(); return; }
      var L=O4.av[O4.av.length-1]; return o4Fetch(_o4Add(L,-31),L).then(fin); })
    .catch(function(e){ O4.loading=false; O4.err='OEE verisi alınamadı ('+e.message+')'; if(role==='oee') renderOEE4(); });
}
/* Gereken ayları sunucudan getirir (yalnız seçili aralık bellekte tutulur) */
function o4Fetch(r0,r1){
  var need=[], m=r0.slice(0,7), e=r1.slice(0,7); O4.mo=O4.mo||{};
  while(m<=e){ if(!O4.mo[m]) need.push(m); var y=+m.slice(0,4), mm=+m.slice(5,7)+1; if(mm>12){ y++; mm=1; } m=y+'-'+('0'+mm).slice(-2); if(need.length>14) break; }
  if(!need.length) return Promise.resolve(false);
  return fetch('api/oee2?months='+need.join(','),{headers:getAuthHeaders(),cache:'no-cache'}).then(function(r){ if(!r.ok) throw new Error('HTTP '+r.status); return r.json(); })
    .then(function(x){ need.forEach(function(k){ O4.mo[k]=1; }); Object.assign(O4.d,x.days||{}); return true; });
}
function o4Ensure(r0,r1){
  if(!SERVER_MODE||!authToken||O4.fetching) return false;
  var m=r0.slice(0,7), e=r1.slice(0,7), miss=false; O4.mo=O4.mo||{};
  while(m<=e){ if(!O4.mo[m]){ miss=true; break; } var y=+m.slice(0,4), mm=+m.slice(5,7)+1; if(mm>12){ y++; mm=1; } m=y+'-'+('0'+mm).slice(-2); }
  if(!miss) return false;
  O4.fetching=true;
  o4Fetch(r0,r1).then(function(){ O4.fetching=false; renderOEE4(); }).catch(function(e){ O4.fetching=false; notify('OEE verisi alınamadı',e.message,'err'); });
  return true;
}
function _o4Iso(v){
  if(typeof v==='number'&&v>20000){ var d=new Date(Date.UTC(1899,11,30)+Math.round(v)*86400000); return d.toISOString().slice(0,10); }
  var m=String(v||'').match(/(\d{1,2})[.\/](\d{1,2})[.\/](\d{4})/); return m?m[3]+'-'+('0'+m[2]).slice(-2)+'-'+('0'+m[1]).slice(-2):'';
}
function o4Parse(wb){
  var rows=XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{header:1,defval:''}), hi=-1;
  for(var i=0;i<Math.min(rows.length,15);i++){ var r=rows[i]||[]; if(_oeeNorm(r[0])==='tarih'&&_oeeNorm(r[1])==='vardiya'){ hi=i; break; } }
  if(hi<0) throw new Error('Rapor biçimi tanınmadı — "Tarih / Vardiya / Makine Grubu / Makine" başlıkları bulunamadı.');
  var H=rows[hi], G=rows[hi-1]||[];
  var cs=function(p){ for(var j=0;j<H.length;j++) if(_oeeNorm(H[j]).indexOf(p)===0) return j; return -1; };
  var C={g:cs('makine grubu'),m:-1,kk:cs('kapasite'),k:cs('kullanilabilir'),p:cs('performans'),o:cs('oee'),is:cs('issiz'),du:cs('toplam durus'),ts:cs('toplam sure'),me:cs('mesai'),ca:cs('calisilabilir'),te:cs('toplam teorik')};
  for(var j=0;j<H.length;j++) if(_oeeNorm(H[j])==='makine'){ C.m=j; break; }
  var tot=-1; for(j=0;j<H.length;j++) if(_oeeNorm(H[j])==='toplam'){ tot=j; break; }
  if(C.m<0||C.o<0||tot<0||C.ts<0) throw new Error('Gerekli sütunlar eksik (Makine, OEE, Toplam, Toplam Süre).');
  var n=[],rc=[],gn=[],cols=[],g='';
  for(j=0;j<H.length;j++){ if(String(G[j]).trim()) g=_oeeClean(G[j]);
    if(j>tot&&j<C.ts&&String(H[j]).trim()){ if(gn.indexOf(g)<0) gn.push(g); n.push(_oeeClean(H[j])); rc.push(gn.indexOf(g)); cols.push(j); } }
  var nm=function(v){ return v===''||v==null?null:Math.round(+v*10)/10; }, days={}, cnt=0;
  rows.slice(hi+1).forEach(function(r){
    var gr=String(r[C.g]||''), mk=String(r[C.m]||'').trim(), v=+r[1], d=_o4Iso(r[0]);
    if(!d||!mk||/toplam/i.test(gr)||/toplam/i.test(mk)||!(v>=1&&v<=3)) return;
    var L=[]; for(var x=0;x<cols.length;x++){ var dk=+r[cols[x]]||0; if(dk>0.05) L.push(x,Math.round(dk*10)/10); }
    var D=days[d]||(days[d]={m:{}}), M=D.m[mk]||(D.m[mk]={g:gr.trim(),s:[null,null,null]});
    M.s[v-1]=[nm(r[C.kk]),nm(r[C.k]),nm(r[C.p]),nm(r[C.o]),nm(r[C.du]),nm(r[C.is]),nm(r[C.ts]),nm(r[C.me]),nm(r[C.ca]),nm(r[C.te]),L]; cnt++;
  });
  if(!cnt) throw new Error('Raporda tezgah satırı bulunamadı.');
  return {days:days,n:n,rc:rc,gn:gn,cnt:cnt};
}
function o4Prog(t,p){
  var o=document.getElementById('o4Prog');
  if(t===null){ if(o) o.remove(); return; }
  if(!o){ o=document.createElement('div'); o.id='o4Prog'; o.className='o4-ov'; document.body.appendChild(o); }
  o.innerHTML='<div class="o4-md" style="max-width:360px;text-align:center"><div style="font:700 15px var(--body);color:var(--ink);margin-bottom:6px">OEE raporu yükleniyor</div>'
    +'<div style="font-size:12px;color:var(--ink-mut);margin-bottom:12px">'+esc(t)+'</div>'
    +'<div class="o4-bar" style="height:10px"><i style="width:'+Math.round((p||0)*100)+'%;background:var(--amber)"></i></div>'
    +'<div style="font:700 13px var(--mono);color:var(--ink);margin-top:8px">%'+Math.round((p||0)*100)+'</div></div>';
}
function o4Upload(inp){
  var f=inp.files&&inp.files[0]; if(!f) return; inp.value='';
  if(typeof XLSX==='undefined'){ notify('Excel kütüphanesi yok','Sayfayı yenileyip tekrar deneyin','err'); return; }
  o4Prog('Dosya okunuyor ('+Math.round(f.size/1048576)+' MB)… Büyük dosyalarda bu adım 10–30 saniye sürebilir.',0.02);
  var rd=new FileReader();
  rd.onload=function(e){ setTimeout(function(){
    var p; try{ p=o4Parse(XLSX.read(new Uint8Array(e.target.result),{type:'array',cellStyles:false,cellHTML:false,cellText:false})); }catch(err){ o4Prog(null); notify('Rapor okunamadı',err.message,'err'); return; }
    var ds=Object.keys(p.days).sort();
    var byM={}; ds.forEach(function(d){ var m=d.slice(0,7); (byM[m]=byM[m]||{})[d]=p.days[d]; });
    var ms=Object.keys(byM).sort();
    o4Prog(null);
    if(!confirm(ds.length+' gün ('+_dmy(ds[0])+' – '+_dmy(ds[ds.length-1])+'), '+p.cnt+' tezgah-vardiya satırı, '+ms.length+' parça hâlinde yüklenecek.\nAynı günler güncellenir; son 13 ay saklanır. Devam edilsin mi?')) return;
    var ok=function(){ OEE.days={}; O4.loaded=false; O4.d={}; O4.mo={}; o4Prog(null); o4Load(true); notify('OEE raporu yüklendi',ds.length+' gün','ok'); };
    if(!SERVER_MODE||!authToken){
      var cur={}; try{ cur=JSON.parse(safeStorage.get(_o4Key())||'{}'); }catch(x){}
      cur.days=Object.assign(cur.days||{},p.days); cur.n=p.n; cur.rc=p.rc; cur.gn=p.gn;
      try{ safeStorage.set(_o4Key(),JSON.stringify(cur)); }catch(x){ notify('Cihaz belleği yetmedi','Sunucu bağlantısıyla yükleyin','err'); return; } ok(); return;
    }
    var i=0;
    var next=function(){
      if(i>=ms.length){ ok(); return; }
      var m=ms[i]; o4Prog(_O4AY[+m.slice(5,7)-1]+' '+m.slice(0,4)+' gönderiliyor ('+(i+1)+'/'+ms.length+')',(i+0.5)/ms.length);
      fetch('api/oee2',{method:'POST',headers:getAuthHeaders(),body:JSON.stringify({days:byM[m],n:p.n,rc:p.rc,gn:p.gn,first:i===0})})
        .then(function(r){ if(!r.ok) return r.text().then(function(t){ throw new Error('HTTP '+r.status+' '+t.slice(0,80)); }); i++; next(); })
        .catch(function(err){ o4Prog(null); notify('Yükleme yarıda kaldı',m+' ayında: '+err.message+' — tekrar yükleyebilirsiniz, yüklenen aylar korunur.','err'); O4.loaded=false; o4Load(true); });
    };
    next();
  },30); };
  rd.onerror=function(){ o4Prog(null); notify('Dosya okunamadı','','err'); };
  rd.readAsArrayBuffer(f);
}
window.o4Prog=o4Prog;
function o4Dep(mk,fg){ var ds=(store.config&&store.config.departments)||[]; for(var i=0;i<ds.length;i++) if((ds[i].machines||[]).indexOf(mk)>=0) return ds[i].name; return fg||'Diğer'; }
function _o4Add(iso,n){ var d=new Date(iso+'T12:00:00Z'); d.setUTCDate(d.getUTCDate()+n); return d.toISOString().slice(0,10); }
function o4Range(){
  var ks=(O4.av&&O4.av.length)?O4.av:Object.keys(O4.d).sort(); if(!ks.length) return null; var L=ks[ks.length-1];
  if(O4.rng==='r') return [O4.from||ks[0], O4.to||L];
  if(O4.rng==='all') return [ks[0],L];
  return [_o4Add(L,1-(+O4.rng||1)),L];
}
/* Yönetici/Sistem Yöneticisi dışındakiler yalnız sorumlu oldukları bölümleri görür */
function _o4Scope(){
  try{ if(isSysAdmin()||roleOf(currentUser)==='yonetici') return null;
    var d=(typeof userDepts==='function')?userDepts():[]; return d.length?d.map(normTr):null; }catch(e){ return null; }
}
function _o4InScope(dep){ var s=_o4Scope(); return !s||s.indexOf(normTr(dep))>=0; }
function o4Each(r0,r1,fn,opt){ opt=opt||{};
  Object.keys(O4.d).forEach(function(d){ if(d<r0||d>r1) return;
    if(O4.sunOnly && new Date(d+'T12:00:00Z').getUTCDay()!==0) return; /* yalnız Pazar mesaisi görünümü */
    var M=O4.d[d].m;
    Object.keys(M).forEach(function(mk){ var dep=o4Dep(mk,M[mk].g);
      if(!_o4InScope(dep)) return;
      if(!opt.anyGrp&&O4.grp&&dep!==O4.grp) return; if(!opt.anyMk&&O4.mk&&mk!==O4.mk) return;
      M[mk].s.forEach(function(rec,vi){ if(!rec||(!opt.anyV&&O4.v&&+O4.v!==vi+1)) return; fn(rec,d,mk,vi+1,dep); }); }); });
}
function o4Agg(list){
  var A={kk:[0,0],k:[0,0],p:[0,0],oee:[0,0],du:0,is:0,ca:0,n:0,l:{}};
  list.forEach(function(r){ A.n++; var w=r[8]>0?r[8]:(r[6]>0?r[6]:0);
    // Kapasite Kullanımı = Σ çalışılabilir süre / Σ toplam süre (raporun kendi formülü).
    // Boş KK'lı satırlar (tezgah hiç çalışmadı) da paydaya girer.
    if(r[6]>0){ A.kk[0]+=(r[8]||0)*100; A.kk[1]+=r[6]; }
    if(r[1]!=null&&w){ A.k[0]+=r[1]*w; A.k[1]+=w; }
    if(r[2]!=null&&w*(r[1]||0)>0){ var wp=w*r[1]/100; A.p[0]+=r[2]*wp; A.p[1]+=wp; }
    // kullanılabilirliği olan ama OEE boş satır (tezgah arızada) OEE=0 sayılır — OEE kullanılabilirliği aşmasın
    if((r[3]!=null||r[1]!=null)&&w){ A.oee[0]+=(r[3]||0)*w; A.oee[1]+=w; }
    A.du+=r[4]||0; A.is+=r[5]||0; A.ca+=r[8]||0;
    var L=r[10]||[]; for(var i=0;i<L.length;i+=2) A.l[L[i]]=(A.l[L[i]]||0)+L[i+1]; });
  ['kk','k','p','oee'].forEach(function(k){ A[k]=A[k][1]?A[k][0]/A[k][1]:null; });
  return A;
}
function o4Collect(r0,r1,opt){ var L=[]; o4Each(r0,r1,function(r){ L.push(r); },opt); return o4Agg(L); }
function _o4P(v){ return v==null?'—':(Math.round(v*10)/10).toString().replace('.',',')+'%'; }
function _o4Dk(m){ m=+m||0; if(O4.hr) return (Math.round(m/6)/10).toLocaleString('tr-TR')+' sa'; return Math.round(m).toLocaleString('tr-TR')+' dk'; }
/* Hedef: bölüme özel girildiyse o, yoksa genel hedef. [hedef, alt sınır] */
function _o4T(met,dep){
  var b=dep&&store.config&&store.config.oeeCfg&&store.config.oeeCfg.b&&store.config.oeeCfg.b[dep];
  if(b&&b[met]&&b[met][0]) return [null,b[met][0],b[met][1]||Math.max(0,b[met][0]-20)];
  return O4M[met];
}
/* Renk paleti — ayarlardan seçilir. sade: kartlardaki yumuşak tonlar; klasik: eski canlı; tek: lacivert tonları */
var O4PAL={
  sade:{ok:'#1fa463',mid:'#e2861b',bad:'#e0463f',ln:{oee:'#2f62e0',k:'#14a38a',p:'#7a55e0',kk:'#5b7aa6'}},
  klasik:{ok:'#37d67a',mid:'#ffb020',bad:'#ff5a5a',ln:{oee:'#ff8a2a',k:'#37d67a',p:'#4ea3ff',kk:'#a78bfa'}},
  tek:{ok:'#4f6fd1',mid:'#8a9bc4',bad:'#c25a5a',ln:{oee:'#2f4fa8',k:'#4f6fd1',p:'#7a90cf',kk:'#a8b5d6'}}
};
function _o4Pal(){ var p=store.config&&store.config.oeeCfg&&store.config.oeeCfg.pal; return O4PAL[p]||O4PAL.sade; }
function _o4Col(met,v,dep){ var t=_o4T(met,dep===undefined?O4.grp:dep), P=_o4Pal(); return v==null?'var(--ink-mut)':v>=t[1]?P.ok:v>=t[2]?P.mid:P.bad; }
function _o4Wk(d){ var x=new Date(d+'T12:00:00Z'), w=(x.getUTCDay()+6)%7; return _o4Add(d,-w); }
var _O4AY=['Oca','Şub','Mar','Nis','May','Haz','Tem','Ağu','Eyl','Eki','Kas','Ara'];
function _o4Parse(t){ var m=String(t||'').trim().match(/^(\d{1,2})[.\/\- ](\d{1,2})[.\/\- ](\d{2,4})$/); if(!m) return '';
  var y=+m[3]; if(y<100) y+=2000; var d=new Date(Date.UTC(y,+m[2]-1,+m[1])); if(d.getUTCDate()!==+m[1]) return ''; return d.toISOString().slice(0,10); }
function o4DateTxt(el,k){ O4._hold=0; var v=_o4Parse(el.value); if(!v){ if(el.value.trim()) notify('Tarih anlaşılmadı','gg.aa.yyyy biçiminde yazın','err'); renderOEE4(); return; }
  O4[k]=v; O4.rng='r'; renderOEE4(); }
function o4Cal(k,cur,mn,mx){
  O4._hold=Date.now()+600000; var ev=window.event, an=ev&&ev.target&&ev.target.closest?ev.target.closest('span')||ev.target:null;
  trCalOpen(an,cur,function(v){ O4._hold=0; if(v){ O4[k]=v; O4.rng='r'; } renderOEE4(); },{min:mn,max:mx,clear:false,onClose:function(){ O4._hold=0; }});
}
window.o4DateTxt=o4DateTxt; window.o4Cal=o4Cal;
function o4Set(k,v){ O4[k]=v; if(k==='grp') O4.mk=''; renderOEE4(); }
function o4Drill(a,b,g){ O4.rng='r'; O4.from=a; O4.to=b; if(g) O4.grain=g; renderOEE4(); }
window.o4Set=o4Set; window.o4Drill=o4Drill; window.o4Upload=o4Upload;


/* ═══ OEE kayan şerit: son günün bölüm bölüm değerleri (sorumluluk alanına göre) ═══ */
function o4TickerHTML(){
  var ks=Object.keys(O4.d).sort(); if(!ks.length) return '';
  var L=ks[ks.length-1], P=ks.length>1?ks[ks.length-2]:null, by={}, pb={};
  var put=function(day,map){ var M=O4.d[day].m; Object.keys(M).forEach(function(mk){ var dep=o4Dep(mk,M[mk].g); if(!_o4InScope(dep)) return; (M[mk].s||[]).forEach(function(r){ if(r) (map[dep]=map[dep]||[]).push(r); }); }); };
  put(L,by); if(P) put(P,pb);
  var deps=Object.keys(by).sort(); if(!deps.length) return '';
  var cls=function(k,v,dp){ var t=_o4T(k,dp); return v==null?'mu':v>=t[1]?'g':v>=t[2]?'y':'r'; }, PL=_o4Pal();
  var pc=function(v){ return v==null?'—':'%'+Math.round(v); };
  var one=deps.map(function(dp){
    var x=o4Agg(by[dp]), y=pb[dp]?o4Agg(pb[dp]):null, d=(x.oee!=null&&y&&y.oee!=null)?Math.round(x.oee-y.oee):null;
    return '<span class="tk-it" onclick="event.stopPropagation();O4.rng=\'1\';o4Set(\'grp\',\''+esc(dp).replace(/'/g,"\\'")+'\')"><b>'+esc(dp)+'</b>'
      +'<em>OEE</em><span class="tk-v '+cls('oee',x.oee,dp)+'">'+pc(x.oee)+'</span>'
      +(d==null?'':'<span class="tk-d '+(d>=0?'g':'r')+'">'+(d>=0?'▲':'▼')+Math.abs(d)+'</span>')
      +'<em>Kull.</em><span class="tk-v '+cls('k',x.k,dp)+'">'+pc(x.k)+'</span>'
      +'<em>Perf.</em><span class="tk-v '+cls('p',x.p,dp)+'">'+pc(x.p)+'</span>'
      +'<em>Kap.</em><span class="tk-v '+cls('kk',x.kk,dp)+'">'+pc(x.kk)+'</span></span>';
  }).join('');
  return '<div class="o4-tk" id="o4Tk" style="--tg:'+PL.ok+';--ty:'+PL.mid+';--tr:'+PL.bad+'" onclick="this.classList.toggle(\'pause\')" title="Dokun: durdur / devam · Bölüme dokun: o bölümü aç">'
    +'<span class="tk-tag"><i></i>'+_dmy(L).slice(0,5)+'</span>'
    +'<div class="tk-win"><div class="tk-run"><span class="tk-c">'+one+'</span><span class="tk-c">'+one+'</span></div></div></div>';
}
/* Hız piksel/saniye ile sabit (ekran genişliğinden bağımsız). Sığarsa akmaz. */
var O4_TK_PXS=55;
var O4_TK_T0=Date.now();
function o4TickerFit(n){
  var t=document.getElementById('o4Tk'); if(!t) return; var w=t.querySelector('.tk-win'), c=t.querySelectorAll('.tk-c'); if(!w||!c.length) return;
  var one=c[0].getBoundingClientRect().width, ww=w.getBoundingClientRect().width;
  // ekran henüz görünür değilse (genişlik 0) birazdan tekrar ölç — telefonda şerit hiç başlamıyordu
  if(!one||!ww){ if((n||0)<20) setTimeout(function(){ o4TickerFit((n||0)+1); },250); return; }
  if(one<=ww){ t.classList.add('fit'); if(c[1]) c[1].remove(); return; }
  var dur=Math.max(8,one/O4_TK_PXS), run=t.querySelector('.tk-run');
  run.style.animationDuration=dur.toFixed(2)+'s';
  // ekran her yenilendiğinde baştan başlamasın: ortak saate göre kaldığı yerden devam
  run.style.animationDelay='-'+(((Date.now()-O4_TK_T0)/1000)%dur).toFixed(2)+'s';
}
window.o4TickerHTML=o4TickerHTML;
function renderOEE4(){
  var root=document.getElementById('view-oee'); if(!root) return;
  if(!canOEE()){ root.innerHTML='<div class="oee-empty">Bu ekran için yetkiniz yok.</div>'; return; }
  if(!O4.loaded){ root.innerHTML='<div class="oee-empty">'+(O4.err?esc(O4.err):'OEE verisi yükleniyor…')+'</div>'; o4Load(); return; }
  var canUp=!DEMO_MODE&&(isSysAdmin()||(typeof can==='function'&&can('oeeUp')));
  var cf=(store.config&&store.config.oeeCfg)||{};
  if(cf.t) Object.keys(cf.t).forEach(function(k){ if(O4M[k]&&cf.t[k]){ O4M[k][1]=+cf.t[k][0]||O4M[k][1]; O4M[k][2]=+cf.t[k][1]||O4M[k][2]; } });
  if(!O4._cfgOn){ O4._cfgOn=1; if(cf.rng) O4.rng=cf.rng; if(cf.pl) O4.pl=true; }
  O4._x={};
  var up=canUp?'<label class="o4-up">↑ Rapor yükle<input type="file" accept=".xlsx,.xls" onchange="o4Upload(this)" hidden></label>':'';
  var ks=(O4.av&&O4.av.length)?O4.av:Object.keys(O4.d).sort();
  if(!ks.length){ root.innerHTML='<div class="o4"><div class="o4-hd"><h2>OEE</h2>'+up+'</div><div class="oee-empty">Henüz rapor yok. Duruş Takip raporunu (Tarih · Vardiya · Makine Grubu · Makine) yükleyin.</div></div>'; return; }
  var R=o4Range(), r0=R[0], r1=R[1];
  if(o4Ensure(_o4Add(r0,-(Math.round((new Date(r1)-new Date(r0))/86400000)+1)),r1)){ root.innerHTML='<div class="o4"><div class="oee-empty">Seçilen dönemin verisi getiriliyor…</div></div>'; return; }
  /* bölüm / tezgah listeleri */
  var deps=[], mks=[];
  Object.keys(O4.d).forEach(function(d){ var M=O4.d[d].m; Object.keys(M).forEach(function(mk){ var dp=o4Dep(mk,M[mk].g); if(!_o4InScope(dp)) return; if(deps.indexOf(dp)<0) deps.push(dp); if((!O4.grp||dp===O4.grp)&&mks.indexOf(mk)<0) mks.push(mk); }); });
  deps.sort(); mks.sort(function(x,y){ return (+x||0)-(+y||0)||String(x).localeCompare(y); });
  var sel=function(cur,opts,fn,ic){ return '<label class="o3-cs"><i>'+(ic||'▾')+'</i><select onchange="'+fn+'">'+opts.map(function(o){ return '<option value="'+esc(o[0])+'"'+(String(o[0])===String(cur)?' selected':'')+'>'+esc(o[1])+'</option>'; }).join('')+'</select></label>'; };
  var chip=function(k,v,t){ return '<button class="'+(O4[k]===v?'on':'')+'" onclick="o4Set(\''+k+'\',\''+v+'\')">'+t+'</button>'; };
  var h='<div class="o4"><div class="o4-hd"><h2>OEE İnceleme</h2><span class="o4-sub">'+esc(_dmy(ks[0]))+' – '+esc(_dmy(ks[ks.length-1]))+' arası veri</span>'+'<label class="o4-hrt"><input type="checkbox"'+(O4.hr?' checked':'')+' onchange="O4.hr=this.checked;try{localStorage.setItem(\'o4hr\',this.checked?\'1\':\'0\')}catch(e){};renderOEE4()"> Saat göster</label><button class="o4-gear" onclick="o4Info()">ⓘ Nasıl hesaplanır</button><button class="o4-gear" onclick="o4Rep()" title="Bölüm / tezgah raporu hazırla, indir veya e-postala">📤 Rapor</button>'+(canUp?'<button class="o4-gear" onclick="o4Auto()" title="Rapor e-postasından otomatik yükleme">📧 Otomatik yükleme</button>':'')+(canUp?'<button class="o4-gear" onclick="o4Cfg()" title="OEE ayarları">⚙ Ayarlar</button>':'')+up+'</div>';
  var _dr=(cf.rng||'7'), AF=[];
  var _rl={'1':'Son gün','7':'7 gün','30':'30 gün','90':'90 gün','all':'Tümü'};
  if(O4.rng!==_dr) AF.push(['Dönem: '+(O4.rng==='r'?_dmy(r0)+(r0===r1?'':' – '+_dmy(r1)):(_rl[O4.rng]||O4.rng)),"O4.rng='"+_dr+"';O4.from='';O4.to=''"]);
  if(O4.grp) AF.push(['Bölüm: '+esc(O4.grp),"O4.grp='';O4.mk=''"]);
  if(O4.mk) AF.push(['Tezgah: '+esc(O4.mk),"O4.mk=''"]);
  if(O4.v) AF.push([O4.v+'. vardiya',"O4.v=''"]);
  if(O4.sunOnly) AF.push(['☀ Pazar mesaisi',"O4.sunOnly=false"]);
  if(O4.met!=='oee') AF.push(['Gösterge: '+O4M[O4.met][0],"O4.met='oee'"]);
  if(O4.grain!=='day') AF.push([O4.grain==='week'?'Haftalık':'Aylık',"O4.grain='day'"]);
  if(O4.pl) AF.push(['Planlı duruş dahil',"O4.pl=false"]);
  if(AF.length) h+='<div class="o4-af"><span>Etkin filtreler</span>'+AF.map(function(f){ return '<button onclick="'+f[1]+';renderOEE4()">'+f[0]+' <b>×</b></button>'; }).join('')
    +'<button class="o4-afc" onclick="o4Clear()">Filtreleri temizle</button></div>';
  h+=o4TickerHTML();
  h+='<div class="o4-filt"><div class="o4-chips">'+chip('rng','1','Son gün')+chip('rng','7','7 gün')+chip('rng','30','30 gün')+chip('rng','90','90 gün')+chip('rng','all','Tümü')+chip('rng','r','Tarih aralığı')+'<button class="o4-sun'+(O4.sunOnly?' on':'')+'" onclick="O4.sunOnly=!O4.sunOnly;renderOEE4()">☀ Pazar mesaisi</button></div>';
  if(O4.rng==='r') h+='<div class="o4-qk">'+[['bh','Bu hafta'],['gh','Geçen hafta'],['ba','Bu ay'],['ga','Geçen ay'],['s90','Son 3 ay']].map(function(q){ return '<button onclick="o4Quick(\''+q[0]+'\')">'+q[1]+'</button>'; }).join('')+'</div>';
  if(O4.rng==='r'){ var _df=function(k,v){ return '<span class="o4-df"><input type="text" inputmode="numeric" maxlength="10" placeholder="gg.aa.yyyy" value="'+_dmy(v)+'" onfocus="O4._hold=Date.now()+600000" onkeydown="if(event.key===\'Enter\')this.blur()" onblur="o4DateTxt(this,\''+k+'\')">'
      +'<button type="button" title="Takvimden seç" onclick="o4Cal(\''+k+'\',\''+v+'\',\''+ks[0]+'\',\''+ks[ks.length-1]+'\')">📅</button></span>'; };
    h+='<div class="o4-dates">'+_df('from',r0)+'<span>→</span>'+_df('to',r1)+'</div>'; }
  var _gn=0; for(var _d=r0;_d<=r1;_d=_o4Add(_d,1)){ if(!O4.sunOnly||new Date(_d+'T12:00:00Z').getUTCDay()===0) _gn++; } _gn=_gn||1;
  h+='<div class="o4-rng"><button class="o4-arw" onclick="o4Shift(-1)" title="Önceki dönem">‹</button>📅 '+_dmy(r0)+(r0===r1?'':' – '+_dmy(r1))+' · '+_gn+' gün'+(O4.sunOnly?' · yalnız Pazar mesaisi':'')+'<button class="o4-arw" onclick="o4Shift(1)" title="Sonraki dönem"'+(r1>=ks[ks.length-1]?' disabled':'')+'>›</button></div>';
  h+='<div class="o4-sels">'+sel(O4.grp,[['','Tüm bölümler']].concat(deps.map(function(d){ return [d,d]; })),"o4Set('grp',this.value)",'▤')
    +sel(O4.mk,[['','Tüm tezgahlar']].concat(mks.map(function(k){ return [k,'Tezgah '+k]; })),"o4Set('mk',this.value)",'⌧')
    +sel(O4.v,[['','Tüm vardiyalar'],['1','1. vardiya'],['2','2. vardiya'],['3','3. vardiya']],"o4Set('v',this.value)",'◑')+'</div></div>';
  var A=o4Collect(r0,r1);
  var span=Math.round((new Date(r1)-new Date(r0))/86400000)+1, P=o4Collect(_o4Add(r0,-span),_o4Add(r0,-1));
  var met=O4.met;
  /* 4 gösterge — eski renkli kartlar */
  var TK=[['oee','oet-o','◎','OEE'],['k','oet-g','▦','Kullanılabilirlik'],['p','oet-b','◔','Performans'],['kk','oet-p','≋','Kapasite']];
  h+='<div class="oe-tiles o4-tl">'+TK.map(function(t){
      var k=t[0], v=A[k], pv=P.n?P[k]:null, dl=(v!=null&&pv!=null)?v-pv:null, tx=_o4P(v);
      var sub=dl==null?'Hedef %'+O4M[k][1]:(dl>=0?'▲ ':'▼ ')+(Math.round(Math.abs(dl)*10)/10).toString().replace('.',',')+' puan · önceki dönem';
      return '<div class="oet '+t[1]+(O4.met===k?' o4-on':'')+'" onclick="o4Set(\'met\',\''+k+'\')"><span><i>'+t[2]+'</i>'+t[3]+'</span><b>'+(tx==='—'?tx:tx.slice(0,-1)+'<small>%</small>')+'</b><em>'+sub+'</em></div>';
    }).join('')+'</div>';
  /* 4 mini grafik — her gösterge kendi küçük grafiğinde */
  var bk={}, order=[];
  var keyOf=function(d){ return O4.grain==='month'?d.slice(0,7):O4.grain==='week'?_o4Wk(d):d; };
  var lab=function(k){ return O4.grain==='month'?_O4AY[+k.slice(5,7)-1]+' '+k.slice(2,4):O4.grain==='week'?'Hf '+k.slice(8,10)+'.'+k.slice(5,7):k.slice(8,10)+'.'+k.slice(5,7); };
  var byShift=false, B=[];
  o4Each(r0,r1,function(r,d){ var k=keyOf(d); if(!bk[k]){ bk[k]=[]; order.push(k); } bk[k].push(r); });
  order.sort();
  if(order.length>1){
    B=order.map(function(k){ var a1=k.length===7?k+'-01':k, b1=O4.grain==='month'?k+'-31':O4.grain==='week'?_o4Add(k,6):k;
      return {l:lab(k),x:o4Agg(bk[k]),click:"o4Drill('"+(a1<r0?r0:a1)+"','"+(b1>r1?r1:b1)+"','"+(O4.grain==='month'?'week':'day')+"')"}; });
  } else {
    byShift=true;
    B=[1,2,3].map(function(v){ var L=[]; o4Each(r0,r1,function(r,d,mk,vv){ if(vv===v) L.push(r); },{anyV:true}); return {l:v+'. vardiya',x:o4Agg(L),click:"o4Set('v','"+v+"')"}; });
  }
  var AC=_o4Pal().ln;
  var o4Line=function(vals,col,tg,lo,hi,clk,labs){
    var n=vals.length, X=function(i){ return n>1?i/(n-1)*100:50; }, Y=function(v){ return 100-(Math.max(lo,Math.min(hi,v))-lo)/(hi-lo||1)*100; };
    var d='', ar='', first=-1, lastI=-1;
    vals.forEach(function(v,i){ if(v==null) return; var p=X(i).toFixed(2)+' '+Y(v).toFixed(2);
      if(first<0){ first=i; d+='M'+p; ar+='M'+X(i).toFixed(2)+' 100 L'+p; } else { d+=' L'+p; ar+=' L'+p; } lastI=i; });
    if(lastI>=0) ar+=' L'+X(lastI).toFixed(2)+' 100 Z';
    var dots=n<=45?vals.map(function(v,i){ return v==null?'':'<b style="left:'+X(i)+'%;top:'+Y(v)+'%;background:'+col+'"></b>'; }).join(''):'';
    var stp=n<=14?1:Math.ceil(n/10);
    dots+=vals.map(function(v,i){ if(v==null||(i%stp&&i!==n-1)) return ''; var lf=X(i), al=lf<6?'0%':lf>94?'-100%':'-50%';
      return '<i style="left:'+lf+'%;top:'+Y(v)+'%;transform:translate('+al+',-135%)">'+Math.round(v)+'</i>'; }).join('');
    var hit=vals.map(function(v,i){ return '<span onclick="'+(clk[i]||'')+'" title="'+esc(labs[i])+' · '+(v==null?'—':(Math.round(v*10)/10).toString().replace('.',','))+'"></span>'; }).join('');
    return '<div class="o4-ln">'+(tg!=null?'<u style="top:'+Y(tg)+'%"></u>':'')
      +'<svg viewBox="0 0 100 100" preserveAspectRatio="none"><path d="'+ar+'" fill="'+col+'" opacity=".14"/><path d="'+d+'" fill="none" stroke="'+col+'" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>'
      +dots+'<div class="o4-hit">'+hit+'</div></div>';
  };
  var mini=function(t){
    var k=t[0], tg=O4M[k][1], vals=B.map(function(b){ return b.x[k]; }), vv=vals.filter(function(v){ return v!=null; });
    var lo=Math.max(0,Math.floor((Math.min.apply(null,vv.concat([tg]))-6)/10)*10);
    return '<div class="o4-mc'+(O4.met===k?' on':'')+'"><div class="o4-mch"><span style="color:'+AC[k]+'">'+t[3]+'</span><b>'+_o4P(A[k])+'</b></div>'
      +o4Line(vals,AC[k],tg,lo,100,B.map(function(b){ return b.click; }),B.map(function(b){ return b.l; }))
      +'<div class="o4-mx"><span>'+esc(B.length?B[0].l:'')+'</span><span>hedef %'+tg+' · alt %'+lo+'</span><span>'+esc(B.length?B[B.length-1].l:'')+'</span></div></div>';
  };
  O4._x.trend={ad:'Gosterge_seyri',rows:[['Dönem','OEE %','Kullanılabilirlik %','Performans %','Kapasite %']].concat(B.map(function(b){ return [b.l].concat(['oee','k','p','kk'].map(function(k){ return b.x[k]==null?'':Math.round(b.x[k]*10)/10; })); }))};
  h+='<div class="o4-card o4-wide"><div class="o4-ch"><h3>Göstergelerin seyri</h3><button class="o4-xl" onclick="o4Xls(\'trend\')">⤓ Excel</button>'
    +(byShift?'<span class="o4-note" style="margin:0">Tek gün — vardiyalara göre</span>':'<div class="o4-seg">'+chip('grain','day','Günlük')+chip('grain','week','Haftalık')+chip('grain','month','Aylık')+'</div>')+'</div>'
    +'<div class="o4-mg">'+TK.map(mini).join('')+'</div><div class="o4-note">Bir noktaya dokunun: o döneme yakınlaşır. Kesikli çizgi hedef.</div></div>';
  /* bölüm / tezgah karşılaştırma */
  var list=[], title;
  if(!O4.grp&&!O4.mk){ title='Bölümlere göre'; deps.forEach(function(dp){ var L=[]; o4Each(r0,r1,function(r,d,mk,v,dd){ if(dd===dp) L.push(r); },{anyGrp:true}); if(L.length){ var x=o4Agg(L); list.push({id:dp,dep:dp,l:dp,x:x,click:"o4Set('grp','"+esc(dp).replace(/'/g,"\\'")+"')"}); } }); }
  else { title=(O4.grp||'Seçili')+' · tezgahlar'; mks.forEach(function(mk){ var L=[]; o4Each(r0,r1,function(r,d,m){ if(m===mk) L.push(r); },{anyMk:true}); if(L.length) list.push({id:mk,l:'Tezgah '+mk,x:o4Agg(L),click:"o4Mach('"+esc(mk)+"')"}); }); }
  list.sort(function(p,q){ return (p.x[met]==null?999:p.x[met])-(q.x[met]==null?999:q.x[met]); });
  O4._x.list={ad:'Bolum_tezgah',rows:[['Ad','OEE %','Kullanılabilirlik %','Performans %','Kapasite %','Duruş dk','İşsiz çalışma dk']].concat(list.map(function(it){ return [it.l].concat(['oee','k','p','kk'].map(function(k){ return it.x[k]==null?'':Math.round(it.x[k]*10)/10; })).concat([Math.round(it.x.du),Math.round(it.x.is)]); }))};
  /* ── Analitik Stüdyo ekleri: karşılaştırma çubukları + vardiya analizi (mevcut düzen korunur) ── */
  (function(){
    var bl=list.slice().sort(function(p,q){ return (q.x[met]||0)-(p.x[met]||0); }).slice(0,12);
    if(bl.length>1){
      O4._x.cmp={ad:'Karsilastirma',rows:[['Ad',O4M[met][0]+' %']].concat(bl.map(function(it){ return [it.l,it.x[met]==null?'':Math.round(it.x[met]*10)/10]; }))};
      h+='<div class="o4-card"><div class="o4-ch"><h3>'+(O4.grp||O4.mk?'Tezgah':'Bölüm')+' karşılaştırması · '+O4M[met][0]+'</h3><button class="o4-xl" onclick="o4Xls(\'cmp\')">⤓ Excel</button></div>'
        +'<div class="o4-cmp">'+bl.map(function(it){ var v=it.x[met];
          return '<div onclick="'+it.click+'" title="'+esc(it.l)+'"><b style="color:'+_o4Col(met,v,it.dep)+'">'+(v==null?'—':Math.round(v)+'%')+'</b><i style="height:'+Math.max(3,Math.min(100,v||0))+'%;background:'+_o4Col(met,v,it.dep)+'"></i><span>'+esc(String(it.l).replace(/^Tezgah /,''))+'</span></div>'; }).join('')+'</div>'
        +'<div class="o4-note">Çubuğa dokunun: detay.</div></div>';
    }
    var sv=[1,2,3].map(function(v){ var L=[]; o4Each(r0,r1,function(r,d,mk,vv){ if(vv===v) L.push(r); },{anyV:true}); return o4Agg(L); });
    if(sv.some(function(x){ return x.n; })){
      O4._x.vrd={ad:'Vardiya_analizi',rows:[['Vardiya','OEE %','Kullanılabilirlik %','Performans %','Kapasite %','Duruş dk']].concat(sv.map(function(x,i){ return [(i+1)+'. vardiya'].concat(['oee','k','p','kk'].map(function(kk){ return x[kk]==null?'':Math.round(x[kk]*10)/10; })).concat([Math.round(x.du||0)]); }))};
      h+='<div class="o4-card"><div class="o4-ch"><h3>Vardiya analizi</h3><button class="o4-xl" onclick="o4Xls(\'vrd\')">⤓ Excel</button></div>'
        +'<div class="o4-vt"><div class="o4-vh"><span>Vardiya</span><span>OEE</span><span>Kull.</span><span>Perf.</span><span>Kap.</span><span>Duruş</span></div>'
        +sv.map(function(x,i){ return '<div class="o4-vr'+(String(O4.v)===String(i+1)?' on':'')+'" onclick="o4Set(\'v\',\''+(String(O4.v)===String(i+1)?'':(i+1))+'\')"><span>'+(i+1)+'. vardiya</span>'
          +['oee','k','p','kk'].map(function(kk){ return '<span style="color:'+_o4Col(kk,x[kk])+'">'+_o4P(x[kk])+'</span>'; }).join('')+'<span>'+_o4Dk(x.du)+'</span></div>'; }).join('')+'</div>'
        +'<div class="o4-note">Satıra dokunun: ekran o vardiyaya süzülür.</div></div>';
    }
  })();
  h+='<div class="o4-card"><div class="o4-ch"><h3>'+esc(title)+'</h3><button class="o4-xl" onclick="o4Xls(\'list\')">⤓ Excel</button>'+(O4.grp?'<button class="o4-lnk" onclick="o4Set(\'grp\',\'\')">← tüm bölümler</button>':'')+'</div>'
    +'<div class="o4-th"><span></span><span>'+O4M[met][0]+'</span><span>OEE</span><span>K</span><span>P</span><span>KK</span></div>'
    +list.map(function(it){ var v=it.x[met]; return '<div class="o4-tr'+(O4.mk===it.id?' on':'')+'" onclick="'+it.click+'"><span>'+esc(it.l)+'</span><span class="o4-bar"><i style="width:'+Math.max(0,Math.min(100,v||0))+'%;background:'+_o4Col(met,v)+'"></i></span>'
      +['oee','k','p','kk'].map(function(k){ return '<span style="color:'+_o4Col(k,it.x[k])+'">'+(it.x[k]==null?'—':Math.round(it.x[k]))+'</span>'; }).join('')+'</div>'; }).join('')
    +'<div class="o4-note">En düşük '+O4M[met][0].toLocaleLowerCase('tr')+' en üstte. Satıra dokunun: detay.</div></div>';
  /* duruş nedenleri */
  var tl=0, rs=Object.keys(A.l).map(function(i){ var c=O4.gn[O4.rc[i]]||'', pln=/^(planl|tatil)/i.test(_oeeNorm(c)); return {i:i,n:O4.n[i]||('#'+i),c:c,dk:A.l[i],pln:pln}; })
    .filter(function(x){ return O4.pl||!x.pln; }).sort(function(p,q){ return q.dk-p.dk; });
  rs.forEach(function(x){ tl+=x.dk; });
  O4._x.rs={ad:'Durus_nedenleri',rows:[['Neden','Kategori','Dakika','Pay %']].concat(rs.map(function(x){ return [x.n,x.c,Math.round(x.dk),tl?Math.round(x.dk/tl*1000)/10:0]; }))};
  var _rq=_oeeNorm(O4.rq||''), rsAll=rs;
  if(_rq) rs=rs.filter(function(x){ return _oeeNorm(x.n+' '+x.c).indexOf(_rq)>=0; });
  h+='<div class="o4-card"><div class="o4-ch"><h3>Duruş nedenleri</h3><button class="o4-xl" onclick="o4Xls(\'rs\')">⤓ Excel</button><label class="o4-cb"><input type="checkbox"'+(O4.pl?' checked':'')+' onchange="o4Set(\'pl\',this.checked)"> Planlı/tatil dahil</label></div>'
    +'<div class="o4-rq"><input type="search" placeholder="🔍 Duruş ara: arıza, ayar, malzeme…" value="'+esc(O4.rq||'')+'" onfocus="O4._hold=Date.now()+600000" onkeydown="if(event.key===\'Enter\')this.blur()" onblur="O4._hold=0;if(this.value!==(O4.rq||\'\')){O4.rq=this.value;renderOEE4();}">'
    +(_rq?'<button onclick="O4.rq=\'\';renderOEE4()">Temizle</button>':'')+'</div>'
    +(_rq?'<div class="o4-note" style="margin:0 0 6px">"'+esc(O4.rq)+'" için '+rs.length+' neden · '+_o4Dk(rs.reduce(function(s,x){ return s+x.dk; },0))+' (tüm duruşların %'+Math.round(tl?rs.reduce(function(s,x){ return s+x.dk; },0)/tl*100:0)+'\'i)</div>':'')
    +(rs.length?rs.slice(0,_rq?30:10).map(function(x){ var pc=tl?x.dk/tl*100:0; return '<div class="o4-rs" style="cursor:pointer" onclick="o4Rs('+x.i+')"><span><b>'+esc(x.n)+'</b><em>'+esc(x.c)+'</em></span><span class="o4-bar"><i style="width:'+(rs[0].dk?x.dk/rs[0].dk*100:0)+'%"></i></span><span>'+_o4Dk(x.dk)+'</span><span>%'+Math.round(pc)+'</span></div>'; }).join('')
      :'<div class="o4-note">Bu seçimde duruş kaydı yok.</div>')
    +'<div class="o4-note">Toplam duruş '+_o4Dk(A.du)+' · işsiz çalışma '+_o4Dk(A.is)+'</div></div>';
  (function(){
    var MS={}, sunN=0, sd={};
    Object.keys(O4.d).forEach(function(d){ if(d<r0||d>r1||new Date(d+'T12:00:00Z').getUTCDay()!==0) return; sunN++;
      var M=O4.d[d].m; Object.keys(M).forEach(function(mk){ var dep=o4Dep(mk,M[mk].g); if(O4.grp&&dep!==O4.grp) return; if(O4.mk&&mk!==O4.mk) return;
        M[mk].s.forEach(function(rec,vi){ if(!rec||(O4.v&&+O4.v!==vi+1)) return; var cal=(rec[8]||0)*(rec[1]||0)/100; if(cal<1) return;
          var X=MS[dep]||(MS[dep]={dep:dep,dk:0,tz:{},gun:{},L:[]}); X.dk+=cal; X.tz[mk]=1; X.gun[d]=1; X.L.push(rec); sd[d]=1; }); }); });
    var rows=Object.keys(MS).map(function(k){ var X=MS[k]; X.a=o4Agg(X.L); return X; }).sort(function(p,q){ return q.dk-p.dk; });
    O4._x.mesai={ad:'Pazar_mesaisi',rows:[['Bölüm','Çalışılan Pazar','Çalışan tezgah','Çalışma dk','OEE %','Kullanılabilirlik %','Performans %']].concat(rows.map(function(X){ return [X.dep,Object.keys(X.gun).length,Object.keys(X.tz).length,Math.round(X.dk),X.a.oee==null?'':Math.round(X.a.oee*10)/10,X.a.k==null?'':Math.round(X.a.k*10)/10,X.a.p==null?'':Math.round(X.a.p*10)/10]; }))};
    if(!sunN) return;
    h+='<div class="o4-card o4-wide"><div class="o4-ch"><h3>☀ Pazar mesaisi</h3><button class="o4-xl" onclick="o4Xls(\'mesai\')">⤓ Excel</button></div>'
      +'<div class="o4-ayl" style="margin-bottom:8px"><b>'+sunN+'</b> Pazar · <b>'+Object.keys(sd).length+'</b> çalışılan · <b>'+rows.length+'</b> bölüm · <b>'+_o4Dk(rows.reduce(function(s,X){ return s+X.dk; },0))+'</b> çalışma</div>'
      +(rows.length?'<div class="o4-th o4-mth"><span>Bölüm</span><span>Pazar</span><span>Tezgah</span><span>Çalışma</span><span>OEE</span></div>'
        +rows.map(function(X){ return '<div class="o4-tr o4-mtr" onclick="O4.sunOnly=true;o4Set(\'grp\',\''+esc(X.dep).replace(/'/g,"\\'")+'\')"><span>'+esc(X.dep)+'</span><span>'+Object.keys(X.gun).length+'</span><span>'+Object.keys(X.tz).length+'</span><span>'+_o4Dk(X.dk)+'</span><span style="color:'+_o4Col('oee',X.a.oee)+'">'+(X.a.oee==null?'—':Math.round(X.a.oee))+'</span></div>'; }).join('')
        +'<div class="o4-note">Bölüme dokunun: ekran yalnız o bölümün Pazar mesaisini gösterir. Pazar kayıtları genel OEE hesabına zaten dahildir.</div>'
      :'<div class="o4-note">Bu dönemde Pazar mesaisi yok (tatil).</div>')+'</div>';
  })();
  if(cf.ayar!==false){
    var AY={}, AT={}, nAy=0, nTk=0;
    var _iso=function(ts){ var x=new Date(ts); return x.getFullYear()+'-'+('0'+(x.getMonth()+1)).slice(-2)+'-'+('0'+x.getDate()).slice(-2); };
    (store.reqs||[]).forEach(function(r){
      if(!r||!r.tezgah||!r.createdAt||isIptal(r)) return; var d=_iso(r.createdAt); if(d<r0||d>r1) return;
      var mk=String(r.tezgah).trim(), dp=o4Dep(mk,''); if(O4.grp&&dp!==O4.grp) return; if(O4.mk&&mk!==O4.mk) return;
      var k=keyOf(d); AY[k]=(AY[k]||0)+1; var tk=(r.tools||[]).length;
      var T=AT[mk]||(AT[mk]={mk:mk,dp:dp,n:0,tk:0,L:[]}); T.n++; T.tk+=tk; T.L.push(r); nAy++; nTk+=tk; });
    O4._ay=AT;
    var keys=order.length>1?order:Object.keys(AY).sort();
    var setupIdx=function(i){ var c=_oeeNorm(O4.gn[O4.rc[i]]||''); return c.indexOf('setup')===0||c.indexOf('uretim hazirlik')===0; };
    var rows=Object.keys(AT).map(function(mk){ var L=[]; o4Each(r0,r1,function(r,d,m){ if(m===mk) L.push(r); },{anyMk:true}); var x=o4Agg(L), sd=0;
      Object.keys(x.l).forEach(function(i){ if(setupIdx(i)) sd+=x.l[i]; }); var T=AT[mk]; T.sd=sd; T.oee=x.oee; T.dpa=T.n?sd/T.n:0; return T; })
      .sort(function(p,q){ return q.n-p.n; });
    O4._x.ayar={ad:'Ayar_adedi',rows:[['Tezgah','Bölüm','Ayar adedi','Takım adedi','Ayar süresi dk','Ayar başına dk','OEE %']].concat(rows.map(function(T){ return [T.mk,T.dp,T.n,T.tk,Math.round(T.sd),Math.round(T.dpa),T.oee==null?'':Math.round(T.oee*10)/10]; }))};
    var av=keys.map(function(k){ return AY[k]||0; }), amx=Math.max.apply(null,av.concat([1]));
    h+='<div class="o4-card o4-wide"><div class="o4-ch"><h3>Ayar · talep takipten</h3><button class="o4-xl" onclick="o4Info()">ⓘ</button><button class="o4-xl" onclick="o4Xls(\'ayar\')">⤓ Excel</button></div>'
      +(nAy?'<div class="o4-ay"><div class="o4-ayl"><b>'+nAy+'</b> ayar · <b>'+nTk+'</b> takım · <b>'+(Math.round(nTk/nAy*10)/10).toString().replace('.',',')+'</b> takım/ayar · <b>'+(Math.round(nAy/_gn*10)/10).toString().replace('.',',')+'</b> ayar/gün</div>'
        +'<div class="o4-mc o4-ayc"><div class="o4-mch"><span style="color:#ffb020">Ayar adedi · dönem</span><b>'+nAy+'</b></div>'+o4Line(av,'#ffb020',null,0,Math.ceil(amx*1.15),keys.map(function(){ return ''; }),keys.map(lab))
        +'<div class="o4-mx"><span>'+esc(keys.length?lab(keys[0]):'')+'</span><span>en çok '+amx+'</span><span>'+esc(keys.length?lab(keys[keys.length-1]):'')+'</span></div></div></div>'
        +'<div class="o4-th o4-ath"><span>Tezgah</span><span>Ayar</span><span>Takım</span><span>Ayar dk</span><span>dk/ayar</span><span>OEE</span></div>'
        +rows.slice(0,15).map(function(T){ return '<div class="o4-tr o4-atr" onclick="o4Ayar(\''+esc(T.mk)+'\')"><span>'+esc(T.mk)+' <em>'+esc(T.dp)+'</em></span><span>'+T.n+'</span><span>'+T.tk+'</span><span>'+_o4Dk(T.sd)+'</span><span>'+Math.round(T.dpa)+'</span><span style="color:'+_o4Col('oee',T.oee)+'">'+(T.oee==null?'—':Math.round(T.oee))+'</span></div>'; }).join('')
        +(rows.length>15?'<div class="o4-note">İlk 15 tezgah · tamamı Excel’de</div>':'')
        +'<div class="o4-note">Her takım talebi 1 ayar sayılır. Ayar dk = OEE raporundaki Setup + Üretim Hazırlık duruşları. Tezgaha dokunun: o tezgahtaki iş emirleri.</div>'
      :'<div class="o4-note">Bu seçimde talep takipte kayıt yok.</div>')+'</div>';
  }
  h+='</div>';
  var _rgT=_o4RgTxt(r0,r1);
  h=h.replace(/(<div class="o4-ch"><h3>[\s\S]*?<\/h3>)/g,'$1<span class="o4-rg">'+_rgT+'</span>');
  root.innerHTML=h;
  try{ o4TickerFit(); }catch(e){}
}
function _o4RgTxt(a,b){ return a===b?_dmy(a):_dmy(a)+' – '+_dmy(b); }
function _o4FltTxt(){ var f=[]; if(O4.grp) f.push('Bölüm: '+O4.grp); if(O4.mk) f.push('Tezgah: '+O4.mk); if(O4.v) f.push(O4.v+'. vardiya'); return f.length?f.join(' · '):'Tüm bölümler · tüm vardiyalar'; }
function o4Xls(k){
  var x=O4._x&&O4._x[k]; if(!x||!x.rows||x.rows.length<2){ notify('Aktarılacak veri yok','','err'); return; }
  if(typeof XLSX==='undefined'){ notify('Excel kütüphanesi yok','','err'); return; }
  var R=o4Range()||['',''], wb=XLSX.utils.book_new(), ws=XLSX.utils.aoa_to_sheet([['Dönem',_o4RgTxt(R[0],R[1])],['Süzgeç',_o4FltTxt()],[]].concat(x.rows));
  ws['!cols']=x.rows[0].map(function(_,i){ return {wch:i===0?22:14}; });
  XLSX.utils.book_append_sheet(wb,ws,x.ad.slice(0,30));
  XLSX.writeFile(wb,'OEE_'+x.ad+'_'+R[0]+'_'+R[1]+'.xlsx');
}
function o4Cfg(){
  var cf=(store.config&&store.config.oeeCfg)||{}, t=cf.t||{};
  var row=function(k){ return '<div class="o4-cfr"><span>'+O4M[k][0]+'</span><label>Hedef %<input type="number" min="0" max="100" id="o4c_'+k+'_h" value="'+((t[k]||[])[0]||O4M[k][1])+'"></label><label>Alt sınır %<input type="number" min="0" max="100" id="o4c_'+k+'_a" value="'+((t[k]||[])[1]||O4M[k][2])+'"></label></div>'; };
  var ov=document.createElement('div'); ov.className='o4-ov'; ov.onclick=function(e){ if(e.target===ov&&!ov.querySelector('input:checked,input[type=text]:not(:placeholder-shown),textarea')) ov.remove(); };
  ov.innerHTML='<div class="o4-md"><div class="o4-ch"><h3>⚙ OEE ayarları</h3><button class="o4-x" onclick="this.closest(\'.o4-ov\').remove()">×</button></div>'
    +'<h4>Hedefler</h4><div class="o4-note" style="margin:0 0 8px">Hedefin üstü yeşil, alt sınırın altı kırmızı, arası sarı görünür.</div>'
    +['oee','k','p','kk'].map(row).join('')
    +(function(){ var deps=[]; Object.keys(O4.d).forEach(function(d){ var M=O4.d[d].m; Object.keys(M).forEach(function(mk){ var dp=o4Dep(mk,M[mk].g); if(deps.indexOf(dp)<0) deps.push(dp); }); }); deps.sort();
        if(!deps.length) return ''; var bb=(cf.b||{});
        return '<h4>Bölüme özel hedef</h4><div class="o4-note" style="margin:0 0 8px">Boş bırakılan bölüm genel hedefi kullanır. Alt sınır girilmezse hedefin 20 puan altı kabul edilir.</div>'
          +'<div class="o4-bh"><div class="o4-bhh"><span>Bölüm</span><span>OEE</span><span>Kull.</span><span>Perf.</span><span>Kap.</span></div>'
          +deps.map(function(dp,i){ var x=bb[dp]||{}; return '<div class="o4-bhr" data-dep="'+esc(dp)+'"><span>'+esc(dp)+'</span>'+['oee','k','p','kk'].map(function(k){ return '<input type="number" min="0" max="100" inputmode="numeric" data-k="'+k+'" placeholder="'+O4M[k][1]+'" value="'+((x[k]||[])[0]||'')+'">'; }).join('')+'</div>'; }).join('')+'</div>'; })()
    +'<h4>Görünüm</h4>'
    +'<label class="o4-cfl">Grafik renkleri <select id="o4c_pal">'+[['sade','Sade (önerilen)'],['tek','Tek renk · lacivert'],['klasik','Klasik · canlı']].map(function(o){ return '<option value="'+o[0]+'"'+((cf.pal||'sade')===o[0]?' selected':'')+'>'+o[1]+'</option>'; }).join('')+'</select></label>'
    +'<label class="o4-cfl">Açılışta dönem <select id="o4c_rng">'+[['1','Son gün'],['7','7 gün'],['30','30 gün'],['90','90 gün']].map(function(o){ return '<option value="'+o[0]+'"'+((cf.rng||'7')===o[0]?' selected':'')+'>'+o[1]+'</option>'; }).join('')+'</select></label>'
    +'<label class="o4-cfl"><input type="checkbox" id="o4c_pl"'+(cf.pl?' checked':'')+'> Duruş nedenlerinde planlı duruş ve tatili de göster</label>'
    +'<label class="o4-cfl"><input type="checkbox" id="o4c_ay"'+(cf.ayar===false?'':' checked')+'> Ayar adedi kartını göster (talep takipten)</label>'
    +'<h4>Veri</h4><div class="o4-note" style="margin:0">Sunucuda son 13 ay saklanır. Raporu her yüklediğinizde aynı günler güncellenir.</div>'
    +'<div style="display:flex;gap:8px;margin-top:14px"><button class="btn ghost" style="flex:1" onclick="o4CfgReset()">Varsayılana dön</button><button class="btn" style="flex:1" onclick="o4CfgSave()">Kaydet</button></div></div>';
  document.body.appendChild(ov);
}
function o4CfgSave(){
  var g=function(id){ return +(document.getElementById(id)||{}).value||0; }, t={};
  ['oee','k','p','kk'].forEach(function(k){ var hh=Math.min(100,g('o4c_'+k+'_h')), aa=Math.min(hh,g('o4c_'+k+'_a')); t[k]=[hh||O4M[k][1],aa||O4M[k][2]]; });
  var b={}; document.querySelectorAll('.o4-bhr').forEach(function(r){ var dp=r.getAttribute('data-dep'), o={};
    r.querySelectorAll('input').forEach(function(ip){ var v=Math.min(100,+ip.value||0); if(v>0) o[ip.getAttribute('data-k')]=[v,Math.max(0,v-20)]; });
    if(Object.keys(o).length) b[dp]=o; });
  store.config.oeeCfg={pal:(document.getElementById('o4c_pal')||{}).value||'sade',b:b,t:t,rng:(document.getElementById('o4c_rng')||{}).value||'7',pl:!!(document.getElementById('o4c_pl')||{}).checked,ayar:!!(document.getElementById('o4c_ay')||{}).checked,pazar:!!(document.getElementById('o4c_pz')||{}).checked};
  store.cfgUpd=now(); save();
  O4._cfgOn=0; var o=document.querySelector('.o4-ov'); if(o) o.remove(); notify('OEE ayarları kaydedildi','','ok'); renderOEE4();
}
function o4CfgReset(){ var D={oee:[85,65],k:[90,75],p:[95,80],kk:[85,65]}; Object.keys(D).forEach(function(k){ O4M[k][1]=D[k][0]; O4M[k][2]=D[k][1]; });
  store.config.oeeCfg={}; store.cfgUpd=now(); save(); O4._cfgOn=0; var o=document.querySelector('.o4-ov'); if(o) o.remove(); renderOEE4(); }
function o4Info(){
  var it=function(t,d){ return '<div class="o4-inf"><b>'+t+'</b><span>'+d+'</span></div>'; };
  var ov=document.createElement('div'); ov.className='o4-ov'; ov.onclick=function(e){ if(e.target===ov&&!ov.querySelector('input:checked,input[type=text]:not(:placeholder-shown),textarea')) ov.remove(); };
  ov.innerHTML='<div class="o4-md"><div class="o4-ch"><h3>ⓘ Değerler nereden geliyor</h3><button class="o4-x" onclick="this.closest(\'.o4-ov\').remove()">×</button></div>'
    +'<h4>Kaynak</h4>'
    +it('OEE raporu','Yüklediğiniz Duruş Takip Excel’i (Tarih · Vardiya · Makine). Her tezgah-vardiya satırı ayrı okunur.')
    +it('Talep takip','Uygulamadaki takım talepleri. Tezgah ve bölüm adı OEE raporuyla aynı olduğu için eşleşir.')
    +'<h4>Göstergeler</h4>'
    +it('OEE','Kullanılabilirlik × Performans × Kalite. Raporun OEE sütunu; vardiyalar çalışılabilir süreye göre ağırlıklı toplanır.')
    +it('Kullanılabilirlik','Çalışılan süre ÷ çalışılabilir süre. Çalışılabilir süreye göre ağırlıklı.')
    +it('Performans','Teorik süre ÷ gerçek çalışma süresi. Çalışılan süreye göre ağırlıklı.')
    +it('Kapasite kullanımı','Tezgahın toplam süresinin ne kadarının planlı üretime ayrıldığı. Toplam süreye göre ağırlıklı.')
    +'<h4>Duruş ve ayar</h4>'
    +it('Duruş','Raporun duruş sütunları, dakika. Planlı duruş ve tatil varsayılan olarak hariç.')
    +it('Ayar','Talep takipte açılan her takım talebi 1 ayar. Talebin açıldığı gün sayılır, iptal edilenler hariç.')
    +it('Ayar dk','OEE raporundaki Setup ve Üretim Hazırlık duruşlarının toplamı. dk/ayar = ayar dk ÷ ayar adedi.')
    +'<h4>Kullanım</h4>'
    +it('Gün detayı','Grafikteki bir noktaya dokunun: o güne iner, bölüm/tezgah listesi ve duruşlar o güne göre değişir.')
    +it('Tezgah detayı','Listede bir tezgaha dokunun: vardiyalar, günler ve en çok duruş açılır.')
    +it('Süreler','Tüm süreler dakika (dk) olarak gösterilir.')
    +it('Pazar','Pazar normalde tatildir; tatil duruşu çalışılabilir süreyi sıfırladığı için hesabı bozmaz. Pazar çalışıldıysa kayıtlar genel OEE’ye girer. ☀ Pazar mesaisi düğmesi ekranı yalnız Pazar çalışmasına süzer; Pazar mesaisi kartı bölüm bazında çalışmayı gösterir.')
    +it('Detaya inme','Genelden özele: dönem → gün → bölüm → tezgah → vardiya. Duruş nedenine dokununca o nedenin tezgah, gün ve vardiya dağılımı; ayar satırına dokununca iş emirleri açılır.')+'</div>';
  document.body.appendChild(ov);
}
/* Ayar → iş hazırlamadaki iş emirleri */
function o4Ayar(mk){
  var T=(O4._ay||{})[mk]; if(!T){ o4Mach(mk); return; }
  var L=T.L.slice().sort(function(p,q){ return q.createdAt-p.createdAt; });
  var st=function(r){ return (typeof STAGES!=='undefined'&&STAGES[r.stage])?STAGES[r.stage].label:''; };
  var ov=document.createElement('div'); ov.className='o4-ov'; ov.onclick=function(e){ if(e.target===ov&&!ov.querySelector('input:checked,input[type=text]:not(:placeholder-shown),textarea')) ov.remove(); };
  ov.innerHTML='<div class="o4-md"><div class="o4-ch"><h3>Tezgah '+esc(mk)+' · '+L.length+' ayar</h3><button class="o4-xl" onclick="o4XlsM(this)">⤓ Excel</button><button class="o4-x" onclick="this.closest(\'.o4-ov\').remove()">×</button></div>'
    +'<div class="o4-ayl" style="white-space:normal;margin-bottom:8px"><b>'+T.tk+'</b> takım · <b>'+_o4Dk(T.sd)+'</b> ayar süresi · <b>'+Math.round(T.dpa)+'</b> dk/ayar · OEE <b>'+_o4P(T.oee)+'</b></div>'
    +'<div class="o4-ie o4-ieh"><span>Tarih</span><span>İş emri · Op</span><span>Takım</span><span>Aşama</span></div>'
    +L.map(function(r){ var d=new Date(r.createdAt);
      return '<div class="o4-ie" onclick="this.closest(\'.o4-ov\').remove();openModal(\''+esc(r.id)+'\')"><span>'+('0'+d.getDate()).slice(-2)+'.'+('0'+(d.getMonth()+1)).slice(-2)+' '+('0'+d.getHours()).slice(-2)+':'+('0'+d.getMinutes()).slice(-2)+'</span>'
        +'<span><b>'+esc(r.isAparat?'Aparat':(r.isemri||'—'))+'</b>'+(r.op?' · '+esc(r.op):'')+'</span><span>'+(r.tools||[]).length+'</span><span>'+esc(st(r))+'</span></div>'; }).join('')
    +'<button class="btn" style="margin-top:12px;width:100%" onclick="this.closest(\'.o4-ov\').remove();o4Mach(\''+esc(mk)+'\')">Tezgahın OEE detayı</button></div>';
  document.body.appendChild(ov);
}
/* Duruş nedeni → hangi tezgah, hangi gün, hangi vardiya */
function o4Rs(idx){
  var R2=o4Range(); if(!R2) return; var mk={}, dy={}, sh=[0,0,0], tot=0;
  o4Each(R2[0],R2[1],function(r,d,m,v,dep){ var L=r[10]||[]; for(var i=0;i<L.length;i+=2) if(L[i]==idx){ var x=L[i+1]; tot+=x; sh[v-1]+=x; dy[d]=(dy[d]||0)+x; var k=mk[m]||(mk[m]={m:m,dep:dep,dk:0}); k.dk+=x; } });
  var ms=Object.keys(mk).map(function(k){ return mk[k]; }).sort(function(p,q){ return q.dk-p.dk; });
  var ds=Object.keys(dy).sort(), mx=Math.max.apply(null,ms.map(function(x){ return x.dk; }).concat([1]));
  var ov=document.createElement('div'); ov.className='o4-ov'; ov.onclick=function(e){ if(e.target===ov&&!ov.querySelector('input:checked,input[type=text]:not(:placeholder-shown),textarea')) ov.remove(); };
  ov.innerHTML='<div class="o4-md"><div class="o4-ch"><h3>'+esc(O4.n[idx]||'')+'</h3><button class="o4-xl" onclick="o4XlsM(this)">⤓ Excel</button><button class="o4-x" onclick="this.closest(\'.o4-ov\').remove()">×</button></div>'
    +'<div class="o4-ayl" style="white-space:normal"><b>'+_o4Dk(tot)+'</b> · '+esc(O4.gn[O4.rc[idx]]||'')+' · '+ms.length+' tezgah</div>'
    +'<h4>Vardiyalar</h4><div class="o4-sh">'+sh.map(function(x,i){ return '<div><span>'+(i+1)+'. vardiya</span><b>'+_o4Dk(x)+'</b></div>'; }).join('')+'</div>'
    +'<h4>Tezgahlar</h4>'+ms.slice(0,15).map(function(x){ return '<div class="o4-dr" style="cursor:pointer" onclick="this.closest(\'.o4-ov\').remove();o4Mach(\''+esc(x.m)+'\')"><span>'+esc(x.m)+' ›</span><span class="o4-bar"><i style="width:'+(x.dk/mx*100)+'%"></i></span><b>'+_o4Dk(x.dk)+'</b></div>'; }).join('')
    +'<h4>Günler</h4>'+ds.map(function(d){ return '<div class="o4-dr" style="cursor:pointer" onclick="this.closest(\'.o4-ov\').remove();o4Drill(\''+d+'\',\''+d+'\',\'day\')"><span>'+_dmy(d)+' ›</span><span></span><b>'+_o4Dk(dy[d])+'</b></div>'; }).join('')
    +'</div>';
  document.body.appendChild(ov);
}
window.o4Ayar=o4Ayar; window.o4Rs=o4Rs;
function o4Clear(){ var cf=(store.config&&store.config.oeeCfg)||{}; O4.rng=cf.rng||'7'; O4.from=''; O4.to=''; O4.grp=''; O4.mk=''; O4.v=''; O4.sunOnly=false; O4.met='oee'; O4.grain='day'; O4.pl=!!cf.pl; renderOEE4(); }
function o4Shift(dir){ var R=o4Range(); if(!R) return; var ks=Object.keys(O4.d).sort(), sp=Math.round((new Date(R[1])-new Date(R[0]))/86400000)+1;
  var a=_o4Add(R[0],dir*sp), b=_o4Add(R[1],dir*sp); if(b>ks[ks.length-1]) b=ks[ks.length-1]; if(a<ks[0]&&b<ks[0]) return;
  O4.rng='r'; O4.from=a; O4.to=b; renderOEE4(); }
function o4Quick(k){ var ks=Object.keys(O4.d).sort(); if(!ks.length) return; var L=ks[ks.length-1], d=new Date(L+'T12:00:00Z'), w=(d.getUTCDay()+6)%7, a, b;
  if(k==='bh'){ a=_o4Add(L,-w); b=L; }
  else if(k==='gh'){ a=_o4Add(L,-w-7); b=_o4Add(a,6); }
  else if(k==='ba'){ a=L.slice(0,8)+'01'; b=L; }
  else if(k==='ga'){ var p=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),0)); b=p.toISOString().slice(0,10); a=b.slice(0,8)+'01'; }
  else { a=_o4Add(L,-89); b=L; }
  O4.rng='r'; O4.from=a; O4.to=b; renderOEE4(); }
window.o4Clear=o4Clear; window.o4Shift=o4Shift; window.o4Quick=o4Quick;
/* Açık detay penceresindeki tüm tabloları Excel'e aktarır */

/* ═══ OEE RAPOR: bölüm/tezgah bazlı rapor — Excel, yazdır/PDF, e-posta, düzenli gönderim ═══ */
function _o4RepData(scope){
  var R=o4Range(); if(!R) return null; var r0=R[0], r1=R[1], lines=[], by={};
  o4Each(r0,r1,function(r,d,mk,v,dep){
    if(scope.grp&&dep!==scope.grp) return; if(scope.mk&&mk!==scope.mk) return;
    var key=(scope.grp||scope.mk)?mk:dep; (by[key]=by[key]||{dep:dep,L:[]}).L.push(r); lines.push(r);
  },{anyGrp:true,anyMk:true});
  var T=o4Agg(lines), rows=Object.keys(by).map(function(k){ return {ad:k,dep:by[k].dep,x:o4Agg(by[k].L)}; })
    .sort(function(p,q){ return (p.x.oee==null?999:p.x.oee)-(q.x.oee==null?999:q.x.oee); });
  var sh=[1,2,3].map(function(v){ var L=[]; o4Each(r0,r1,function(r,d,mk,vv,dep){ if(vv!==v) return; if(scope.grp&&dep!==scope.grp) return; if(scope.mk&&mk!==scope.mk) return; L.push(r); },{anyGrp:true,anyMk:true,anyV:true}); return o4Agg(L); });
  var rs=Object.keys(T.l).map(function(i){ return {n:O4.n[i]||'#'+i,c:O4.gn[O4.rc[i]]||'',dk:T.l[i]}; })
    .filter(function(x){ return !/^(planl|tatil)/i.test(_oeeNorm(x.c)); }).sort(function(p,q){ return q.dk-p.dk; }).slice(0,10);
  var title=scope.mk?('Tezgah '+scope.mk):(scope.grp||'Tüm bölümler');
  return {r0:r0,r1:r1,T:T,rows:rows,sh:sh,rs:rs,title:title,kind:(scope.grp||scope.mk)?'Tezgah':'Bölüm'};
}
function _o4RepHTML(D){
  var p=function(v){ return v==null?'—':(Math.round(v*10)/10).toString().replace('.',',')+'%'; };
  var c=function(k,v){ var t=O4M[k]; return v==null?'#888':v>=t[1]?'#16a34a':v>=t[2]?'#d97706':'#dc2626'; };
  var td='padding:6px 9px;border-bottom:1px solid #e5e7eb;text-align:right;font-family:Consolas,monospace';
  var h='<div style="font-family:Segoe UI,Arial,sans-serif;color:#111;max-width:760px">'
    +'<h2 style="margin:0 0 2px">OEE Raporu · '+esc(D.title)+'</h2><div style="color:#6b7280;font-size:13px;margin-bottom:14px">'+_dmy(D.r0)+(D.r0===D.r1?'':' – '+_dmy(D.r1))+(tenantName?' · '+esc(tenantName):'')+'</div>'
    +'<table style="border-collapse:collapse;width:100%;margin-bottom:16px"><tr>'+['oee','k','p','kk'].map(function(k){ return '<td style="border:1px solid #e5e7eb;padding:10px;text-align:center"><div style="font-size:11px;color:#6b7280">'+O4M[k][0]+'</div><div style="font:700 22px Consolas,monospace;color:'+c(k,D.T[k])+'">'+p(D.T[k])+'</div></td>'; }).join('')+'</tr></table>'
    +'<h3 style="font-size:14px;margin:0 0 6px">'+D.kind+'lar (en düşük OEE üstte)</h3><table style="border-collapse:collapse;width:100%;font-size:12.5px;margin-bottom:16px"><tr style="background:#f3f4f6"><th style="text-align:left;padding:6px 9px">'+D.kind+'</th><th style="'+td+'">OEE</th><th style="'+td+'">Kullanılabilirlik</th><th style="'+td+'">Performans</th><th style="'+td+'">Kapasite</th><th style="'+td+'">Duruş</th></tr>'
    +D.rows.map(function(r){ return '<tr><td style="padding:6px 9px;border-bottom:1px solid #e5e7eb">'+esc(r.ad)+'</td>'+['oee','k','p','kk'].map(function(k){ return '<td style="'+td+';color:'+c(k,r.x[k])+'">'+p(r.x[k])+'</td>'; }).join('')+'<td style="'+td+'">'+_o4Dk(r.x.du)+'</td></tr>'; }).join('')+'</table>'
    +'<h3 style="font-size:14px;margin:0 0 6px">Vardiyalar</h3><table style="border-collapse:collapse;width:100%;font-size:12.5px;margin-bottom:16px"><tr style="background:#f3f4f6"><th style="text-align:left;padding:6px 9px">Vardiya</th><th style="'+td+'">OEE</th><th style="'+td+'">Kullanılabilirlik</th><th style="'+td+'">Performans</th><th style="'+td+'">Kapasite</th></tr>'
    +D.sh.map(function(x,i){ return '<tr><td style="padding:6px 9px;border-bottom:1px solid #e5e7eb">'+(i+1)+'. vardiya</td>'+['oee','k','p','kk'].map(function(k){ return '<td style="'+td+';color:'+c(k,x[k])+'">'+p(x[k])+'</td>'; }).join('')+'</tr>'; }).join('')+'</table>'
    +'<h3 style="font-size:14px;margin:0 0 6px">En çok duruş (planlı hariç)</h3><table style="border-collapse:collapse;width:100%;font-size:12.5px">'
    +(D.rs.length?D.rs.map(function(x){ return '<tr><td style="padding:6px 9px;border-bottom:1px solid #e5e7eb">'+esc(x.n)+' <span style="color:#9ca3af">'+esc(x.c)+'</span></td><td style="'+td+'">'+_o4Dk(x.dk)+'</td></tr>'; }).join(''):'<tr><td style="padding:6px 9px;color:#6b7280">Plansız duruş yok</td></tr>')+'</table>'
    +'<div style="color:#9ca3af;font-size:11px;margin-top:14px">MYD Takımhane · OEE raporu</div></div>';
  return h;
}
function _o4RepScope(){ var g=document.getElementById('rpGrp'), m=document.getElementById('rpMk'); return {grp:g?g.value:'',mk:m?m.value:''}; }
function o4Rep(){
  var R=o4Range(); if(!R){ notify('Önce OEE raporu yükleyin','','err'); return; }
  var deps=[], mks={};
  Object.keys(O4.d).forEach(function(d){ var M=O4.d[d].m; Object.keys(M).forEach(function(mk){ var dp=o4Dep(mk,M[mk].g); if(!_o4InScope(dp)) return; if(deps.indexOf(dp)<0) deps.push(dp); (mks[dp]=mks[dp]||[]); if(mks[dp].indexOf(mk)<0) mks[dp].push(mk); }); });
  deps.sort();
  var canSch=isSysAdmin()||(typeof canSettings==='function'&&canSettings());
  var list=((store.config&&store.config.oeeReports)||[]);
  var gOpt='<option value="">Tüm bölümler</option>'+deps.map(function(d){ return '<option'+(O4.grp===d?' selected':'')+'>'+esc(d)+'</option>'; }).join('');
  var ov=document.createElement('div'); ov.className='o4-ov'; ov.onclick=function(e){ if(e.target===ov) ov.remove(); };
  var mkOpts=function(g){ var L=g?(mks[g]||[]):[].concat.apply([],deps.map(function(d){ return mks[d]; })); L=L.slice().sort(function(x,y){ return (+x||0)-(+y||0)||String(x).localeCompare(y); }); return '<option value="">Tüm tezgahlar</option>'+L.map(function(k){ return '<option'+(O4.mk===k?' selected':'')+'>'+esc(k)+'</option>'; }).join(''); };
  window._o4MkOpts=mkOpts;
  ov.innerHTML='<div class="o4-md"><div class="o4-ch"><h3>📤 OEE raporu</h3><button class="o4-x" onclick="this.closest(\'.o4-ov\').remove()">×</button></div>'
    +'<div class="o4-note" style="margin:0 0 10px">Dönem: <b>'+_dmy(R[0])+(R[0]===R[1]?'':' – '+_dmy(R[1]))+'</b> (ekrandaki seçim). Bölüm seçerseniz tezgah tezgah, seçmezseniz bölüm bölüm hazırlanır.</div>'
    +'<div class="rp-g"><label>Bölüm<select id="rpGrp" onchange="document.getElementById(\'rpMk\').innerHTML=_o4MkOpts(this.value)">'+gOpt+'</select></label>'
    +'<label>Tezgah<select id="rpMk">'+mkOpts(O4.grp)+'</select></label></div>'
    +'<div class="rp-b"><button class="btn" onclick="o4RepPdf(this)">📄 PDF indir</button><button class="btn" onclick="o4RepXls()">⤓ Excel indir</button><button class="btn" onclick="o4RepPrint()">🖨 Yazdır</button></div>'
    +'<h4>Aylık bölüm özeti · toplantı sunumu</h4><div class="o4-note" style="margin:0 0 8px">Seçili bölümün bir aylık özeti: önceki aya göre değişim, gün gün eğilim, en kötü tezgahlar, en çok duruş, vardiyalar. Yatay sayfa olarak yazdırılır / PDF alınır.</div>'
    +'<div class="rp-g"><label>Ay<select id="rpMon">'+(function(){ var ks=Object.keys(O4.d).sort(), ms=[]; ks.forEach(function(d){ var m=d.slice(0,7); if(ms.indexOf(m)<0) ms.push(m); }); return ms.reverse().map(function(m){ return '<option value="'+m+'">'+_O4AY[+m.slice(5,7)-1]+' '+m.slice(0,4)+'</option>'; }).join(''); })()+'</select></label>'
    +'<label>&nbsp;<button class="btn" onclick="o4MonthRep()">📊 Aylık özeti hazırla</button></label></div>'
    +'<h4>E-posta ile gönder <span style="font-weight:400;color:var(--ink-mut);font-size:11px">(ekran görünümü + PDF ekli, önceki dönemle kıyaslı)</span></h4><div class="rp-g"><label style="grid-column:1/-1">Alıcılar<input id="rpTo" type="text" autocomplete="off" placeholder="ad@firma.com, ad2@firma.com" value="'+esc(_lastTo('oee'))+'"></label></div>'
    +'<div class="rp-b"><button class="btn" onclick="o4RepMail(this)">✉ Şimdi gönder</button></div>'
    +(canSch?('<h4>Düzenli gönderim</h4><div class="o4-note" style="margin:0 0 8px">Sunucu raporu seçtiğiniz saatte hazırlayıp gönderir. Seçili bölüm/tezgah ve alıcılar kullanılır.</div>'
      +'<div class="rp-g"><label>Sıklık<select id="rpFq"><option value="d">Her gün (dünkü)</option><option value="w">Her hafta (son 7 gün)</option><option value="m">Her ay — aylık bölüm özeti (geçen ay)</option></select></label>'
      +'<label>Gün<select id="rpDy">'+['Pazartesi','Salı','Çarşamba','Perşembe','Cuma','Cumartesi','Pazar'].map(function(g,i){ return '<option value="'+((i+1)%7)+'">'+g+'</option>'; }).join('')+'</select></label>'
      +'<label>Saat<input id="rpTm" type="text" inputmode="numeric" maxlength="5" value="07:30" placeholder="ss:dd"></label></div>'
      +'<div class="rp-b"><button class="btn" onclick="o4RepSch()">＋ Düzenli gönderim ekle</button></div>'
      +(list.length?'<div class="rp-l">'+list.map(function(s){ return '<div><span><b>'+esc(s.title||'Tüm bölümler')+'</b><em>'+({d:'Her gün',w:'Her hafta',m:'Her ay'}[s.fq]||'')+(s.fq==='w'?' · '+['Pazar','Pazartesi','Salı','Çarşamba','Perşembe','Cuma','Cumartesi'][+s.dy]:'')+' · '+esc(s.tm)+' → '+esc(s.to)+'</em></span><button onclick="o4RepDel(\''+esc(s.id)+'\')">Sil</button></div>'; }).join('')+'</div>':''))
      :'')
    +'</div>';
  document.body.appendChild(ov);
}
function o4RepXls(){
  if(typeof XLSX==='undefined'){ notify('Excel kütüphanesi yok','','err'); return; }
  var D=_o4RepData(_o4RepScope()); if(!D) return; var p=function(v){ return v==null?'':Math.round(v*10)/10; };
  var wb=XLSX.utils.book_new();
  var s1=[['OEE Raporu',D.title],['Dönem',_dmy(D.r0)+' – '+_dmy(D.r1)],[],['Gösterge','Değer %']].concat(['oee','k','p','kk'].map(function(k){ return [O4M[k][0],p(D.T[k])]; }))
    .concat([[],['Vardiya','OEE','Kullanılabilirlik','Performans','Kapasite']]).concat(D.sh.map(function(x,i){ return [(i+1)+'. vardiya',p(x.oee),p(x.k),p(x.p),p(x.kk)]; }));
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(s1),'Özet');
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([[D.kind,'Bölüm','OEE','Kullanılabilirlik','Performans','Kapasite','Duruş dk']].concat(D.rows.map(function(r){ return [r.ad,r.dep,p(r.x.oee),p(r.x.k),p(r.x.p),p(r.x.kk),Math.round(r.x.du||0)]; }))),D.kind+'lar');
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Neden','Grup','Dakika']].concat(D.rs.map(function(x){ return [x.n,x.c,Math.round(x.dk)]; }))),'Duruşlar');
  XLSX.writeFile(wb,'OEE_'+D.title.replace(/[^\wçğıöşüÇĞİÖŞÜ]+/g,'_')+'_'+D.r0+'_'+D.r1+'.xlsx');
}
function o4RepPrint(){
  var D=_o4RepData(_o4RepScope()); if(!D) return; var w=window.open('','_blank');
  if(!w){ notify('Açılır pencere engellendi','Tarayıcıda açılır pencereye izin verin','err'); return; }
  w.document.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title>OEE · '+esc(D.title)+'</title></head><body style="margin:24px">'+_o4RepHTML(D)+'</body></html>'); w.document.close();
  setTimeout(function(){ try{ w.focus(); w.print(); }catch(e){} },300);
}
function _o4Mails(v){ return String(v||'').split(/[,;\s]+/).map(function(x){ return x.trim(); }).filter(function(x){ return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x); }); }
function o4RepMail(btn){
  var to=_o4Mails((document.getElementById('rpTo')||{}).value); if(!to.length){ notify('Geçerli e-posta adresi girin','','err'); return; }
  var R=o4Range(); if(!R){ notify('Önce OEE raporu yükleyin','','err'); return; }
  if(!SERVER_MODE||!authToken){ notify('E-posta için sunucu bağlantısı gerekir','','err'); return; }
  _lastTo('oee',to.join(', ')); var sc=_o4RepScope(), old=btn?btn.textContent:'';
  if(btn){ btn.disabled=true; btn.textContent='Gönderiliyor…'; } notify('OEE raporu hazırlanıyor…','PDF ekiyle gönderiliyor','info');
  _repFetch('/api/oee2/report/send',{from:R[0],to:R[1],grp:sc.grp,mk:sc.mk,recipients:to.join(',')})
    .then(function(d){ notify('OEE raporu gönderildi',(d.to||to).join(', '),'ok'); })
    .catch(function(e){ notify('Gönderilemedi',e.message,'err'); })
    .finally(function(){ if(btn){ btn.disabled=false; btn.textContent=old; } });
}
function o4RepPdf(btn){
  var R=o4Range(); if(!R){ notify('Önce OEE raporu yükleyin','','err'); return; } var sc=_o4RepScope();
  var nm='MYD_OEE_'+String(sc.mk?('Tezgah_'+sc.mk):(sc.grp||'Tum_bolumler')).replace(/[^\wçğıöşüÇĞİÖŞÜ]+/g,'_')+'_'+R[0]+(R[0]===R[1]?'':'_'+R[1])+'.pdf';
  _repPdf('/api/oee2/report/pdf?from='+R[0]+'&to='+R[1]+'&grp='+encodeURIComponent(sc.grp)+'&mk='+encodeURIComponent(sc.mk),nm,btn);
}
window.o4RepPdf=o4RepPdf;
function o4RepSch(){
  var to=_o4Mails((document.getElementById('rpTo')||{}).value); if(!to.length){ notify('Önce alıcı e-postası girin','','err'); return; }
  var tm=String((document.getElementById('rpTm')||{}).value||'').trim(); if(!/^([01]?\d|2[0-3]):[0-5]\d$/.test(tm)){ notify('Saat ss:dd biçiminde olmalı','','err'); return; }
  if(tm.length===4) tm='0'+tm;
  var sc=_o4RepScope();
  store.config.oeeReports=(store.config.oeeReports||[]).concat([{id:'R'+now().toString(36),grp:sc.grp,mk:sc.mk,title:sc.mk?('Tezgah '+sc.mk):(sc.grp||'Tüm bölümler'),fq:document.getElementById('rpFq').value,dy:document.getElementById('rpDy').value,tm:tm,to:to.join(','),by:userName(currentUser)}]);
  store.cfgUpd=now(); if(typeof forceCfgPush==='function') forceCfgPush(); save();
  notify('Düzenli gönderim eklendi','','ok'); var o=document.querySelector('.o4-ov'); if(o) o.remove(); o4Rep();
}
function o4RepDel(id){
  if(!confirm('Bu düzenli gönderim silinsin mi?')) return;
  store.config.oeeReports=(store.config.oeeReports||[]).filter(function(s){ return s.id!==id; });
  store.cfgUpd=now(); if(typeof forceCfgPush==='function') forceCfgPush(); save();
  var o=document.querySelector('.o4-ov'); if(o) o.remove(); o4Rep();
}

/* Aylık bölüm özeti: önceki ayla karşılaştırma + günlük eğilim + en kötü 5 tezgah + duruşlar */
function o4MonthRep(){
  var m=(document.getElementById('rpMon')||{}).value; if(!m){ notify('Önce rapor yükleyin','','err'); return; }
  var sc=_o4RepScope(), r0=m+'-01', d=new Date(Date.UTC(+m.slice(0,4),+m.slice(5,7),0)), r1=d.toISOString().slice(0,10);
  var pm=new Date(Date.UTC(+m.slice(0,4),+m.slice(5,7)-2,1)).toISOString().slice(0,7), p0=pm+'-01', p1=new Date(Date.UTC(+pm.slice(0,4),+pm.slice(5,7),0)).toISOString().slice(0,10);
  var pick=function(a,b){ var L=[],day={},mk={},sh=[[],[],[]];
    o4Each(a,b,function(r,dd,k,v,dep){ if(sc.grp&&dep!==sc.grp) return; if(sc.mk&&k!==sc.mk) return; L.push(r); (day[dd]=day[dd]||[]).push(r); (mk[k]=mk[k]||[]).push(r); sh[v-1].push(r); },{anyGrp:true,anyMk:true,anyV:true});
    return {A:o4Agg(L),day:day,mk:mk,sh:sh}; };
  var C=pick(r0,r1), P=pick(p0,p1);
  if(!C.A.n){ notify('Bu ay için veri yok','','err'); return; }
  var title=sc.mk?('Tezgah '+sc.mk):(sc.grp||'Tüm bölümler'), ay=_O4AY[+m.slice(5,7)-1]+' '+m.slice(0,4), pay=_O4AY[+pm.slice(5,7)-1];
  var p=function(v){ return v==null?'—':(Math.round(v*10)/10).toString().replace('.',',')+'%'; };
  var c=function(k,v){ var t=O4M[k]; return v==null?'#9ca3af':v>=t[1]?'#16a34a':v>=t[2]?'#d97706':'#dc2626'; };
  var dl=function(k){ var a=C.A[k], b=P.A[k]; if(a==null||b==null) return '<span style="color:#9ca3af">önceki ay verisi yok</span>'; var x=Math.round((a-b)*10)/10; return '<span style="color:'+(x>=0?'#16a34a':'#dc2626')+'">'+(x>=0?'▲ ':'▼ ')+String(Math.abs(x)).replace('.',',')+' puan</span> <span style="color:#9ca3af">· '+pay+' '+p(b)+'</span>'; };
  /* günlük çizgi (SVG) */
  var ds=Object.keys(C.day).sort(), W=1000, H=210, t=20, bt=28;
  var y=function(v){ return t+(H-t-bt)*(1-Math.max(0,Math.min(100,v))/100); };
  var line=function(k,col){ var pts=ds.map(function(dd,i){ var v=o4Agg(C.day[dd])[k]; return v==null?null:[30+i*(W-60)/Math.max(1,ds.length-1),y(v)]; }).filter(Boolean);
    return '<polyline fill="none" stroke="'+col+'" stroke-width="2.4" points="'+pts.map(function(q){ return q[0].toFixed(1)+','+q[1].toFixed(1); }).join(' ')+'"/>'; };
  var svg='<svg viewBox="0 0 '+W+' '+H+'" style="width:100%;height:auto">'+[0,50,100].map(function(g){ return '<line x1="30" x2="'+(W-30)+'" y1="'+y(g)+'" y2="'+y(g)+'" stroke="#e5e7eb"/><text x="24" y="'+(y(g)+4)+'" text-anchor="end" font-size="11" fill="#9ca3af">'+g+'</text>'; }).join('')
    +'<line x1="30" x2="'+(W-30)+'" y1="'+y(O4M.oee[1])+'" y2="'+y(O4M.oee[1])+'" stroke="#0d9488" stroke-dasharray="5 4"/>'
    +line('kk','#94a3b8')+line('k','#3b82f6')+line('p','#a855f7')+line('oee','#f59e0b')
    +ds.map(function(dd,i){ return (ds.length<=16||i%2===0)?'<text x="'+(30+i*(W-60)/Math.max(1,ds.length-1))+'" y="'+(H-8)+'" text-anchor="middle" font-size="11" fill="#6b7280">'+dd.slice(8,10)+'</text>':''; }).join('')+'</svg>';
  var lg=[['OEE','#f59e0b'],['Kullanılabilirlik','#3b82f6'],['Performans','#a855f7'],['Kapasite','#94a3b8'],['Hedef OEE '+O4M.oee[1]+'%','#0d9488']].map(function(x){ return '<span style="margin-right:14px"><i style="display:inline-block;width:14px;height:3px;background:'+x[1]+';vertical-align:middle;margin-right:5px"></i>'+x[0]+'</span>'; }).join('');
  var worst=Object.keys(C.mk).map(function(k){ return {k:k,x:o4Agg(C.mk[k])}; }).filter(function(x){ return x.x.oee!=null; }).sort(function(p2,q){ return p2.x.oee-q.x.oee; }).slice(0,5);
  var rs=Object.keys(C.A.l).map(function(i){ return {n:O4.n[i]||'#'+i,c:O4.gn[O4.rc[i]]||'',dk:C.A.l[i],pd:P.A.l[i]||0}; }).filter(function(x){ return !/^(planl|tatil)/i.test(_oeeNorm(x.c)); }).sort(function(p2,q){ return q.dk-p2.dk; }).slice(0,8);
  var td='padding:7px 10px;border-bottom:1px solid #e5e7eb;font-size:13px', tr='text-align:right;font-family:Consolas,monospace';
  var sec=function(t2,b){ return '<div style="break-inside:avoid;margin-top:18px"><h3 style="font-size:15px;margin:0 0 8px;color:#111">'+t2+'</h3>'+b+'</div>'; };
  var body='<div style="font-family:Segoe UI,Arial,sans-serif;color:#111">'
    +'<div style="display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid #f59e0b;padding-bottom:8px"><div><div style="font-size:12px;color:#6b7280;letter-spacing:.5px">AYLIK ÜRETİM GÖZDEN GEÇİRME</div><h1 style="margin:2px 0 0;font-size:26px">'+esc(title)+' · '+ay+'</h1></div><div style="font-size:12px;color:#6b7280;text-align:right">'+(tenantName?esc(tenantName)+'<br>':'')+ds.length+' çalışma günü · '+_dmy(r0)+' – '+_dmy(r1)+'</div></div>'
    +'<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-top:14px">'+['oee','k','p','kk'].map(function(k){ return '<div style="border:1px solid #e5e7eb;border-radius:10px;padding:12px 14px"><div style="font-size:12px;color:#6b7280">'+O4M[k][0]+'</div><div style="font:800 30px Consolas,monospace;color:'+c(k,C.A[k])+'">'+p(C.A[k])+'</div><div style="font-size:11.5px;margin-top:3px">'+dl(k)+'</div><div style="font-size:11px;color:#9ca3af">hedef '+O4M[k][1]+'%</div></div>'; }).join('')+'</div>'
    +sec('Gün gün eğilim',svg+'<div style="font-size:11.5px;color:#6b7280;margin-top:4px">'+lg+'</div>')
    +'<div style="display:grid;grid-template-columns:1fr 1fr;gap:18px">'
    +sec('En düşük OEE · 5 tezgah','<table style="border-collapse:collapse;width:100%"><tr style="background:#f3f4f6"><th style="'+td+';text-align:left">Tezgah</th><th style="'+td+';'+tr+'">OEE</th><th style="'+td+';'+tr+'">K</th><th style="'+td+';'+tr+'">P</th><th style="'+td+';'+tr+'">Duruş</th></tr>'
      +worst.map(function(w){ return '<tr><td style="'+td+'">'+esc(w.k)+'</td><td style="'+td+';'+tr+';color:'+c('oee',w.x.oee)+'">'+p(w.x.oee)+'</td><td style="'+td+';'+tr+'">'+p(w.x.k)+'</td><td style="'+td+';'+tr+'">'+p(w.x.p)+'</td><td style="'+td+';'+tr+'">'+_o4Dk(w.x.du)+'</td></tr>'; }).join('')+'</table>')
    +sec('En çok duruş · planlı hariç','<table style="border-collapse:collapse;width:100%"><tr style="background:#f3f4f6"><th style="'+td+';text-align:left">Neden</th><th style="'+td+';'+tr+'">'+ay.split(' ')[0]+'</th><th style="'+td+';'+tr+'">'+pay+'</th></tr>'
      +(rs.length?rs.map(function(x){ return '<tr><td style="'+td+'">'+esc(x.n)+' <span style="color:#9ca3af;font-size:11px">'+esc(x.c)+'</span></td><td style="'+td+';'+tr+'">'+_o4Dk(x.dk)+'</td><td style="'+td+';'+tr+';color:#9ca3af">'+(x.pd?_o4Dk(x.pd):'—')+'</td></tr>'; }).join(''):'<tr><td style="'+td+'">Plansız duruş yok</td></tr>')+'</table>')
    +'</div>'
    +sec('Vardiyalar','<table style="border-collapse:collapse;width:100%"><tr style="background:#f3f4f6"><th style="'+td+';text-align:left">Vardiya</th>'+['oee','k','p','kk'].map(function(k){ return '<th style="'+td+';'+tr+'">'+O4M[k][0]+'</th>'; }).join('')+'</tr>'
      +C.sh.map(function(L,i){ var x=o4Agg(L); return '<tr><td style="'+td+'">'+(i+1)+'. vardiya</td>'+['oee','k','p','kk'].map(function(k){ return '<td style="'+td+';'+tr+';color:'+c(k,x[k])+'">'+p(x[k])+'</td>'; }).join('')+'</tr>'; }).join('')+'</table>')
    +'<div style="font-size:11px;color:#9ca3af;margin-top:16px">Kaynak: Duruş Takip raporu · MYD · '+_dmy(new Date().toISOString().slice(0,10))+'</div></div>';
  var w=window.open('','_blank'); if(!w){ notify('Açılır pencere engellendi','Tarayıcıda izin verin','err'); return; }
  w.document.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title>Aylık özet · '+esc(title)+' · '+ay+'</title><style>@page{size:A4 landscape;margin:12mm}body{margin:18px}</style></head><body>'+body+'</body></html>');
  w.document.close(); setTimeout(function(){ try{ w.focus(); w.print(); }catch(e){} },350);
}
window.o4MonthRep=o4MonthRep;
window.o4Rep=o4Rep; window.o4RepXls=o4RepXls; window.o4RepPrint=o4RepPrint; window.o4RepMail=o4RepMail; window.o4RepSch=o4RepSch; window.o4RepDel=o4RepDel;

/* ═══ OEE: e-postadan otomatik yükleme ayarı ═══ */
function o4Auto(){
  if(!SERVER_MODE||!authToken){ notify('Sunucu bağlantısı gerekir','','err'); return; }
  fetch('api/oee2/imap',{headers:getAuthHeaders(),cache:'no-store'}).then(function(r){ if(!r.ok) throw new Error('HTTP '+r.status); return r.json(); })
    .then(_o4AutoUI).catch(function(e){ notify('Ayar okunamadı',e.message,'err'); });
}
function _o4AutoTs(x){ if(!x) return '—'; var d=new Date(x.ts); return _dmy(d.toISOString().slice(0,10))+' '+('0'+d.getHours()).slice(-2)+':'+('0'+d.getMinutes()).slice(-2)+' · '+esc(x.msg||''); }
function _o4AutoUI(c){
  var o=document.querySelector('.o4-ov'); if(o) o.remove();
  var ov=document.createElement('div'); ov.className='o4-ov'; ov.onclick=function(e){ if(e.target===ov) ov.remove(); };
  var f=function(id,lb,v,ty,ph){ return '<label>'+lb+'<input id="'+id+'" type="'+(ty||'text')+'" autocomplete="off" value="'+esc(v==null?'':v)+'" placeholder="'+(ph||'')+'"></label>'; };
  var own=!!(c.user||c.passSet), sh=c.shared||'';
  var lastOk=c.last&&c.last.ok, lastCol=!c.last?'var(--ink-mut)':(lastOk?'var(--teal)':'var(--red)');
  ov.innerHTML='<div class="o4-md" style="max-height:calc(100vh - 24px);overflow-y:auto"><div class="o4-ch"><h3>📧 Otomatik rapor yükleme</h3><button class="o4-x" aria-label="Kapat" onclick="this.closest(\'.o4-ov\').remove()">×</button></div>'
    +(c.lib?'':'<div class="o4-note" style="color:var(--red);margin:0 0 10px">Sunucuda e-posta okuma paketi kurulu değil — package.json yüklendikten sonra Render yeniden kurulmalı.</div>')
    +'<div class="o4-note" style="margin:0 0 12px">Duruş raporu e-postası bu kutuya geldikçe uygulama <b>15 dakikada bir</b> bakar, Excel ekini OEE\'ye yükler ve e-postayı okundu işaretler.</div>'
    +'<label style="display:flex;align-items:center;gap:10px;justify-content:flex-start;margin:0 0 12px;font-weight:700;cursor:pointer"><input type="checkbox" id="ia_on"'+(c.on?' checked':'')+' style="width:20px;height:20px;flex:none;margin:0"> Otomatik yükleme açık</label>'
    +(sh?'<div class="o4-note" style="margin:0 0 12px;padding:10px 12px;border:1px solid rgba(34,194,166,.4);background:rgba(34,194,166,.08);border-radius:10px;color:var(--ink)">Okunacak kutu: <b>'+esc(c.user||sh)+'</b>'+(own?'':' <span style="color:var(--ink-mut)">(e-posta gönderiminde kullanılan hesap — şifre yazmanıza gerek yok)</span>')+'</div>':'')
    +'<details'+(own||!sh?' open':'')+' style="margin:0 0 10px"><summary style="cursor:pointer;font-size:12.5px;color:var(--ink-mut);margin-bottom:8px">'+(sh?'Başka bir e-posta hesabı kullan':'E-posta hesabı')+'</summary>'
    +'<div class="rp-g">'+f('ia_user','E-posta adresi',c.user,'text',sh||'rapor@gmail.com')+'<label>Uygulama şifresi<input id="ia_pass" type="password" autocomplete="new-password" placeholder="'+(c.passSet?'•••••• kayıtlı (değiştirmek için yazın)':'16 harf, boşluksuz')+'"></label>'
    +f('ia_host','IMAP sunucusu (boşsa otomatik)',c.host,'text','imap.gmail.com')+f('ia_port','Port',c.port,'number','993')+'</div></details>'
    +'<details style="margin:0 0 10px"><summary style="cursor:pointer;font-size:12.5px;color:var(--ink-mut);margin-bottom:8px">Süzgeç ve saatler (isteğe bağlı)</summary><div class="rp-g">'
    +f('ia_from','Gönderen içerir',c.from,'text','boş = hepsi')+f('ia_subj','Konu içerir',c.subj,'text','boş = hepsi')
    +f('ia_hA','Başlangıç saati',c.hA,'number','7')+f('ia_hB','Bitiş saati',c.hB,'number','19')+'</div></details>'
    +'<div class="rp-b"><button class="btn" onclick="o4AutoSave()">💾 Kaydet</button><button class="btn ghost" onclick="o4AutoRun(this)">⟳ Şimdi kontrol et</button></div>'
    +'<h4>Durum</h4><div class="o4-note" style="margin:0;color:'+lastCol+'">Son kontrol: '+_o4AutoTs(c.last)+'</div><div class="o4-note">Son başarılı yükleme: '+_o4AutoTs(c.lastOk)+'</div>'
    +'<div class="o4-note" style="margin-top:10px">Rapor bu kutuya nasıl gelir? Bilgi işlem rapor alıcılarına bu adresi ekleyebilir, ya da Outlook\'ta rapor e-postasını <b>İlet (Forward)</b> ile bu adrese gönderebilirsiniz. Gmail\'de açılan (okunmuş) e-posta atlanır.</div>'
    +'</div>';
  document.body.appendChild(ov);
}
function _o4AutoVal(){ var v=function(id){ var e=document.getElementById(id); return e?e.value:''; };
  return {on:document.getElementById('ia_on').checked,host:v('ia_host'),port:+v('ia_port')||993,user:v('ia_user'),pass:v('ia_pass'),from:v('ia_from'),subj:v('ia_subj'),hA:+v('ia_hA'),hB:+v('ia_hB')}; }
function o4AutoSave(){
  var d=_o4AutoVal();   // v248: boş kutular sunucuda gönderim hesabıyla tamamlanır; eksik olan tek tek söylenir
  fetch('api/oee2/imap',{method:'POST',headers:getAuthHeaders(),body:JSON.stringify(d)}).then(function(r){ if(!r.ok) throw new Error('HTTP '+r.status); return r.json(); })
    .then(function(c){ notify('Kaydedildi',c.on?'Otomatik yükleme açık — kutu şimdi kontrol ediliyor…':'Otomatik yükleme kapalı','ok'); _o4AutoUI(c);
      if(c.on){ var b=[].slice.call(document.querySelectorAll('.o4-md button')).filter(function(x){ return /kontrol et/i.test(x.textContent); })[0]; if(b) o4AutoRun(b); } })
    .catch(function(e){ notify('Kaydedilemedi',e.message,'err'); });
}
function o4AutoRun(btn){
  btn.disabled=true; btn.textContent='Kontrol ediliyor…';
  fetch('api/oee2/imap',{method:'POST',headers:getAuthHeaders(),body:JSON.stringify(Object.assign(_o4AutoVal(),{}))})
    .then(function(){ return fetch('api/oee2/imap',{method:'POST',headers:getAuthHeaders(),body:JSON.stringify({run:true})}); })
    .then(function(r){ return r.json(); })
    .then(function(j){ var r=j.res||{}; notify(r.ok?'Kontrol tamam':'Kontrol başarısız',r.msg||'',r.ok?'ok':'err'); if(r.files){ O4.loaded=false; try{ o4Load(true); }catch(e){} } _o4AutoUI(j.cfg||{}); })
    .catch(function(e){ notify('Kontrol başarısız',e.message,'err'); btn.disabled=false; btn.textContent='⟳ Şimdi kontrol et'; });
}
window.o4Auto=o4Auto; window.o4AutoSave=o4AutoSave; window.o4AutoRun=o4AutoRun;
function o4XlsM(btn){
  var md=btn.closest('.o4-md'); if(!md||typeof XLSX==='undefined') return;
  var rows=[[(md.querySelector('h3')||{}).textContent||'Detay']], R2=o4Range()||['',''];
  rows.push(['Dönem',_dmy(R2[0])+' – '+_dmy(R2[1])]);
  md.querySelectorAll('h4,.o4-ayl,.o4-dr,.o4-ie,.o4-mt,.o4-sh,.o4-th,.o4-tr').forEach(function(el){
    if(el.tagName==='H4'){ rows.push([]); rows.push([el.textContent.trim()]); return; }
    if(el.classList.contains('o4-ayl')){ rows.push([el.textContent.trim()]); return; }
    if(el.classList.contains('o4-mt')||el.classList.contains('o4-sh')){ el.querySelectorAll(':scope>div').forEach(function(c){ rows.push([].map.call(c.children,function(x){ return x.textContent.replace('›','').trim(); })); }); return; }
    rows.push([].map.call(el.children,function(x){ return x.textContent.replace('›','').trim(); }).filter(function(v,i,a2){ return v!==''||i<a2.length-1; }));
  });
  var wb=XLSX.utils.book_new(), ws=XLSX.utils.aoa_to_sheet(rows); ws['!cols']=[{wch:26},{wch:22},{wch:14},{wch:14}];
  XLSX.utils.book_append_sheet(wb,ws,'Detay');
  XLSX.writeFile(wb,'OEE_detay_'+String(rows[0][0]).replace(/[^\wÇĞİÖŞÜçğıöşü-]+/g,'_').slice(0,40)+'.xlsx');
}
window.o4XlsM=o4XlsM;
window.o4Info=o4Info; window.o4Xls=o4Xls; window.o4Cfg=o4Cfg; window.o4CfgSave=o4CfgSave; window.o4CfgReset=o4CfgReset;
function o4Mach(mk){
  var R=o4Range(); if(!R) return; var r0=R[0], r1=R[1], days={}, sh=[[],[],[]];
  o4Each(r0,r1,function(r,d,m,v){ if(m!==mk) return; (days[d]=days[d]||[]).push(r); sh[v-1].push(r); },{anyMk:true,anyV:true});
  var A=o4Collect(r0,r1,{anyMk:true}); var L=[]; o4Each(r0,r1,function(r,d,m){ if(m===mk) L.push(r); },{anyMk:true}); A=o4Agg(L);
  var ds=Object.keys(days).sort(), met=O4.met;
  var rows=ds.map(function(d){ var x=o4Agg(days[d]); return '<div class="o4-dr" style="cursor:pointer" onclick="this.closest(\'.o4-ov\').remove();o4Drill(\''+d+'\',\''+d+'\',\'day\')"><span>'+_dmy(d)+' ›</span><span class="o4-bar"><i style="width:'+Math.max(0,Math.min(100,x[met]||0))+'%;background:'+_o4Col(met,x[met])+'"></i></span><b style="color:'+_o4Col(met,x[met])+'">'+_o4P(x[met])+'</b></div>'; }).join('');
  var shf=sh.map(function(s,i){ var x=o4Agg(s); return '<div><span>'+(i+1)+'. vardiya</span><b style="color:'+_o4Col(met,x[met])+'">'+_o4P(x[met])+'</b></div>'; }).join('');
  var rs=Object.keys(A.l).map(function(i){ return {n:O4.n[i]||'#'+i,c:O4.gn[O4.rc[i]]||'',dk:A.l[i]}; }).filter(function(x){ return !/^(planl|tatil)/i.test(_oeeNorm(x.c)); }).sort(function(p,q){ return q.dk-p.dk; }).slice(0,6);
  var ov=document.createElement('div'); ov.className='o4-ov'; ov.onclick=function(e){ if(e.target===ov&&!ov.querySelector('input:checked,input[type=text]:not(:placeholder-shown),textarea')) ov.remove(); };
  ov.innerHTML='<div class="o4-md"><div class="o4-ch"><h3>Tezgah '+esc(mk)+' · '+esc(o4Dep(mk,''))+'</h3><button class="o4-xl" onclick="o4XlsM(this)">⤓ Excel</button><button class="o4-x" onclick="this.closest(\'.o4-ov\').remove()">×</button></div>'
    +'<div class="o4-mt">'+['oee','k','p','kk'].map(function(k){ return '<div><span>'+O4M[k][0]+'</span><b style="color:'+_o4Col(k,A[k])+'">'+_o4P(A[k])+'</b></div>'; }).join('')+'</div>'
    +'<h4>Vardiyalar · '+O4M[met][0]+'</h4><div class="o4-sh">'+shf+'</div>'
    +'<h4>Günlere göre · '+O4M[met][0]+'</h4>'+(rows||'<div class="o4-note">Kayıt yok</div>')
    +'<h4>En çok duruş</h4>'+(rs.length?rs.map(function(x){ return '<div class="o4-dr"><span>'+esc(x.n)+'</span><span class="o4-note">'+esc(x.c)+'</span><b>'+_o4Dk(x.dk)+'</b></div>'; }).join(''):'<div class="o4-note">Plansız duruş yok</div>')
    +'<button class="btn" style="margin-top:12px;width:100%" onclick="this.closest(\'.o4-ov\').remove();o4Set(\'mk\',\''+esc(mk)+'\')">Ekranı bu tezgaha süz</button></div>';
  document.body.appendChild(ov);
}
window.o4Mach=o4Mach; window.renderOEE4=renderOEE4;
/* Uygulamanın periyodik yenilemesi, kullanıcı bir filtre/tarih seçerken ekranı yeniden çizmesin */
function renderOEEGuard(){
  if(O4._hold&&Date.now()<O4._hold) return;   // tarih seçilirken ekran yenilenmez
  var root=document.getElementById('view-oee'), ae=document.activeElement;
  if(root&&ae&&root.contains(ae)&&/^(SELECT|INPUT)$/.test(ae.tagName)) return;
  if(document.querySelector('.o4-ov')) return;
  renderOEE4();
}
renderOEE=renderOEEGuard; window.renderOEE=renderOEEGuard;

var _oeeW=window.innerWidth;
window.addEventListener('resize',function(){ if(role!=='oee'||window.innerWidth===_oeeW) return; _oeeW=window.innerWidth;   // klavye/tarih seçici yükseklik değiştirir, genişlik değil
  clearTimeout(window._oeeRz); window._oeeRz=setTimeout(renderOEE,200); });
