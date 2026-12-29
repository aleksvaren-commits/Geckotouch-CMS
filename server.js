// Geckotouch CMS 1.1.26: сервер/API и медиатека; сборка SEA рассчитана на Node.js 22 LTS.
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto'),os=require('os'),zlib=require('zlib');
const sea=(()=>{try{return require('node:sea')}catch{return null}})(),IS_SEA=!!(sea&&sea.isSea&&sea.isSea());
// Данные: в Windows это C:\ProgramData\Geckotouch (переживает обновление программы)
const WIN=process.platform==='win32',PD=process.env.ProgramData||'C:\\ProgramData';
const DIR=process.env.GECKOTOUCH_DATA||process.env.EXPERTDS_DATA||(WIN?path.join(PD,'Geckotouch'):path.join(__dirname,'data'));
// Переименование продукта: данные из C:\ProgramData\ExpertDS переезжают в C:\ProgramData\Geckotouch (файлы, плейлисты, пользователи и привязка панелей сохраняются)
(function migrateLegacy(){
 if(!WIN||process.env.GECKOTOUCH_DATA||process.env.EXPERTDS_DATA)return;
 const old=path.join(PD,'ExpertDS');
 try{
  if(!fs.existsSync(old)||fs.existsSync(path.join(DIR,'db.json')))return;
  if(!fs.existsSync(DIR)){fs.renameSync(old,DIR);return}
  for(const n of fs.readdirSync(old)){try{fs.renameSync(path.join(old,n),path.join(DIR,n))}catch{}}
 }catch{}
})();
const MED=path.join(DIR,'media'),SHOT=path.join(DIR,'screenshots'),DBF=path.join(DIR,'db.json'),LOG=path.join(DIR,'server.log'),CFG=path.join(DIR,'config.json');
fs.mkdirSync(MED,{recursive:true});fs.mkdirSync(SHOT,{recursive:true});
let cfg={port:3000};try{cfg=Object.assign(cfg,JSON.parse(fs.readFileSync(CFG,'utf8')))}catch{try{fs.writeFileSync(CFG,JSON.stringify(cfg,null,2))}catch{}}

// MET Norway Locationforecast: бесплатные глобальные данные (CC BY 4.0).
// В config.json задаётся weatherUserAgent с названием приложения и реальным контактом.
const weatherCache=new Map();
const weatherCodeFromSymbol=(symbol)=>{const x=String(symbol||'').toLowerCase().replace(/_(day|night|polartwilight)$/,'');if(x.includes('thunder'))return 95;if(x.includes('snow'))return 71;if(x.includes('sleet'))return 66;if(x.includes('rain'))return x.includes('heavy')?65:61;if(x==='fog')return 45;if(x==='cloudy')return 3;if(x==='partlycloudy')return 2;if(x==='fair')return 1;if(x==='clearsky')return 0;return 3};
async function metWeather(lat,lon){
 const key=lat.toFixed(3)+','+lon.toFixed(3),now=Date.now(),old=weatherCache.get(key);
 // MET Norway просит не повторять одинаковые запросы чаще 30 минут в Nordic region и 3 часов в остальных регионах.
 if(old&&now-old.at<3*60*60*1000)return old.data;
 const ua=String(process.env.GECKOTOUCH_WEATHER_USER_AGENT||cfg.weatherUserAgent||'').trim();
 if(!ua||ua.length<12)throw new Error('Не настроен User-Agent погодного сервиса. Добавьте weatherUserAgent в config.json: название CMS и действующий контактный email или публичный сайт.');
 const url='https://api.met.no/weatherapi/locationforecast/2.0/compact?lat='+encodeURIComponent(lat)+'&lon='+encodeURIComponent(lon);
 const response=await fetch(url,{headers:{'User-Agent':ua,'Accept':'application/json'},signal:AbortSignal.timeout(12000)});
 if(!response.ok)throw new Error('MET Norway вернул HTTP '+response.status);
 const raw=await response.json(),series=raw?.properties?.timeseries||[];if(!series.length)throw new Error('Поставщик не вернул прогноз');
 const current=series[0],details=current.data?.instant?.details||{},next=current.data?.next_1_hours||current.data?.next_6_hours||{},symbol=next.summary?.symbol_code||current.data?.next_12_hours?.summary?.symbol_code;
 const days=new Map();for(const point of series){const day=String(point.time||'').slice(0,10),d=point.data?.instant?.details||{},sym=(point.data?.next_1_hours||point.data?.next_6_hours||{}).summary?.symbol_code;if(!day||!Number.isFinite(Number(d.air_temperature)))continue;let row=days.get(day);if(!row){row={date:day,temp_min:Number(d.air_temperature),temp_max:Number(d.air_temperature),weather_code:weatherCodeFromSymbol(sym),weather_description:String(sym||'').replace(/_(day|night|polartwilight)$/,'').replace(/_/g,' ')};days.set(day,row)}else{row.temp_min=Math.min(row.temp_min,Number(d.air_temperature));row.temp_max=Math.max(row.temp_max,Number(d.air_temperature))}}
 const data={current:{temperature_2m:details.air_temperature,apparent_temperature:null,relative_humidity_2m:details.relative_humidity,wind_speed_10m:Number(details.wind_speed||0)*3.6,weather_code:weatherCodeFromSymbol(symbol),weather_description:String(symbol||'').replace(/_(day|night|polartwilight)$/,'').replace(/_/g,' ')},daily:[...days.values()].slice(0,7),provider:'MET Norway',at:current.time};
 weatherCache.set(key,{at:now,data});return data;
}


async function openMeteoWeather(lat,lon){
 const key='om:'+lat.toFixed(3)+','+lon.toFixed(3),now=Date.now(),old=weatherCache.get(key);
 if(old&&now-old.at<15*60*1000)return old.data;
 const url='https://api.open-meteo.com/v1/forecast?latitude='+encodeURIComponent(lat)+'&longitude='+encodeURIComponent(lon)+'&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min&forecast_days=7&timezone=auto';
 const response=await fetch(url,{headers:{'Accept':'application/json'},signal:AbortSignal.timeout(12000)});
 if(!response.ok)throw new Error('Open-Meteo вернул HTTP '+response.status);
 const raw=await response.json(),c=raw.current||{},d=raw.daily||{};
 const data={current:{temperature_2m:c.temperature_2m,apparent_temperature:c.apparent_temperature,relative_humidity_2m:c.relative_humidity_2m,wind_speed_10m:c.wind_speed_10m,weather_code:c.weather_code,weather_description:weatherTextFromCode(c.weather_code)},daily:(d.time||[]).map((date,i)=>({date,temp_min:d.temperature_2m_min?.[i],temp_max:d.temperature_2m_max?.[i],weather_code:d.weather_code?.[i],weather_description:weatherTextFromCode(d.weather_code?.[i])})),provider:'Open-Meteo',at:c.time};
 weatherCache.set(key,{at:now,data});return data;
}
function weatherTextFromCode(code){const n=Number(code);if(n===0)return 'Ясно';if([1,2].includes(n))return 'Переменная облачность';if(n===3)return 'Пасмурно';if([45,48].includes(n))return 'Туман';if([51,53,55,56,57,61,63,65,66,67,80,81,82].includes(n))return 'Дождь';if([71,73,75,77,85,86].includes(n))return 'Снег';if([95,96,99].includes(n))return 'Гроза';return 'Погодные условия'}

const PORT=process.env.PORT||cfg.port;
const log=s=>{const l=new Date().toISOString()+' '+s;console.log(l);try{if(fs.existsSync(LOG)&&fs.statSync(LOG).size>5e6)fs.renameSync(LOG,LOG+'.old');fs.appendFileSync(LOG,l+'\n')}catch{}};
const asset=n=>IS_SEA?Buffer.from(sea.getAsset(n)):fs.readFileSync(path.join(__dirname,n));
const page=(res,n)=>{try{const b=asset(n);res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(b)}
 catch{res.writeHead(404,{'Content-Type':'text/html; charset=utf-8'});res.end('<p>Страница '+n+' пока не установлена.</p>')}};
process.on('uncaughtException',e=>log('Сбой: '+(e.stack||e)));
let db={devices:[],groups:[],organizations:[],media:[],playlists:[],tables:[],widgets:[],broadcasts:[],designProfiles:[],users:[]};
try{db=Object.assign(db,JSON.parse(fs.readFileSync(DBF,'utf8')))}catch{}
if(!Array.isArray(db.broadcasts))db.broadcasts=[];
if(!Array.isArray(db.widgets))db.widgets=[];
if(!Array.isArray(db.designProfiles))db.designProfiles=[];
// Упрощённая модель: организация → группы → панели. Старые узлы структуры мигрируются ниже.
if(!Array.isArray(db.organizations))db.organizations=[];
if(!Array.isArray(db.structureNodes))db.structureNodes=[];
if(!db.settings||typeof db.settings!=='object'||Array.isArray(db.settings))db.settings={};
const PROFILE_FONTS=['roboto','montserrat','opensans','firasans','mulish','arial','verdana','times','lora','courier','comic'];
const cleanProfileStyle=s=>{s=s||{};const hex=v=>/^#[0-9a-f]{6}$/i.test(String(v||''))?String(v):null,n=(v,d,lo,hi)=>Number.isFinite(+v)&&v!==null&&v!==''?Math.max(lo,Math.min(hi,Math.round(+v))):d;const t=s.ticker||{};return{bg:hex(s.bg),bg2:hex(s.bg2),textColor:hex(s.textColor),accentColor:hex(s.accentColor)||'#067D06',headerBg:hex(s.headerBg),font:PROFILE_FONTS.includes(s.font)?s.font:'roboto',gradientAngle:((Math.round(Number.isFinite(+s.gradientAngle)?+s.gradientAngle:135)%360)+360)%360,glassOpacity:Math.max(0,Math.min(35,Math.round(Number(s.glassOpacity)||0))),ticker:{bg:hex(t.bg)||'#067D06',bg2:hex(t.bg2),angle:((n(t.angle,90,-720,720)%360)+360)%360,alpha:n(t.alpha,88,0,100),color:hex(t.color)||'#ffffff',font:PROFILE_FONTS.includes(t.font)?t.font:null,overlay:!!t.overlay}}};
const publicProfile=p=>p?{id:p.id,name:p.name,style:cleanProfileStyle(p.style),system:!!p.system}:null;
db.devices.forEach(d=>{if(d.rotation===undefined){d.rotation=d.orientation==='v'?90:d.orientation==='vl'?270:0;delete d.orientation}});
[...db.devices,...db.groups].forEach(e=>{if(e.title===undefined&&e.text)e.title=e.text}); // раньше один текст служил и заголовком, и строкой
const save=()=>{fs.writeFileSync(DBF+'.tmp',JSON.stringify(db));fs.renameSync(DBF+'.tmp',DBF)};
const uid=()=>crypto.randomBytes(6).toString('hex');
// Однократная безопасная миграция старой схемы организация → площадка → зона.
if(!db.organizations.length){
 const old=db.structureNodes||[],orgNodes=old.filter(n=>n.type==='organization');
 const made=orgNodes.map(n=>({id:n.id,name:n.name||'Организация',city:n.city||'',timezone:n.timezone||'',latitude:n.latitude??null,longitude:n.longitude??null,designProfileId:n.designProfileId||null,created:n.created||Date.now(),updated:Date.now()}));
 if(!made.length&&(old.length||db.devices.length||db.groups.length))made.push({id:uid(),name:'Основная организация',city:'',timezone:'',latitude:null,longitude:null,designProfileId:null,created:Date.now(),updated:Date.now()});
 db.organizations=made;
 const ownerOf=nodeId=>{let n=old.find(x=>x.id===nodeId),guard=0;while(n&&guard++<32){if(n.type==='organization')return n.id;n=old.find(x=>x.id===n.parentId)}return made[0]?.id||null};
 for(const d of db.devices){d.organizationId=ownerOf(d.nodeId)||d.organizationId||made[0]?.id||null;delete d.nodeId}
 for(const g of [...db.groups]){const members=db.devices.filter(d=>d.groupId===g.id),orgIds=[...new Set(members.map(d=>d.organizationId).filter(Boolean))];g.organizationId=g.organizationId||orgIds[0]||made[0]?.id||null;for(const oid of orgIds.filter(id=>id!==g.organizationId)){const copy={...g,id:uid(),organizationId:oid};db.groups.push(copy);for(const d of members)if(d.organizationId===oid)d.groupId=copy.id}}
 db.structureNodes=[];
} else {for(const d of db.devices){if(!d.organizationId)d.organizationId=db.organizations[0]?.id||null;delete d.nodeId}for(const g of db.groups)if(!g.organizationId)g.organizationId=db.devices.find(d=>d.groupId===g.id)?.organizationId||db.organizations[0]?.id||null;db.structureNodes=[];}
// 1.1.6: уплощение структуры до простых групп. Организации больше не участвуют
// в назначении панелей; их полезные параметры переносим в группы/панели.
if(!db._groupsOnly116){
 const orgById=new Map(db.organizations.map(o=>[o.id,o]));
 for(const g of db.groups){const o=orgById.get(g.organizationId);if(o){
  if(!g.designProfileId&&o.designProfileId)g.designProfileId=o.designProfileId;
  for(const k of ['city','timezone','latitude','longitude'])if(g[k]===undefined&&o[k]!==undefined)g[k]=o[k];
 } delete g.organizationId;}
 for(const d of db.devices){const o=orgById.get(d.organizationId);if(o){
  if(!d.designProfileId&&o.designProfileId)d.designProfileId=o.designProfileId;
  for(const k of ['city','timezone','latitude','longitude'])if(d[k]===undefined&&o[k]!==undefined)d[k]=o[k];
 } delete d.organizationId;}
 db._groupsOnly116=true;save();
}

// 1.1.0: табличные источники становятся элементами медиатеки; исходные данные остаются совместимыми.
let mediaTablesMigrated=false;
for(const t of db.tables){
 if(!db.media.some(m=>m.type==='table'&&m.tableId===t.id)){
  db.media.push({id:uid(),name:t.name||'Таблица',type:'table',tableId:t.id,sourceType:t.source?'online':(t.mediaFileId?'file':'data'),url:t.source?.url||'',fileId:t.mediaFileId||null,added:t.updated||Date.now(),size:0});
  mediaTablesMigrated=true;
 }
}
// Старые табличные элементы плейлистов преобразуются в обычные элементы-виджеты.
for(const pl of db.playlists){
 for(const item of pl.items||[]){
  if(item.tableId&&!item.widgetId){
   const t=db.tables.find(x=>x.id===item.tableId);if(!t)continue;
   let w=db.widgets.find(x=>x.type==='table'&&x.config&&x.config.sourceTableId===t.id);
   if(!w){w={id:uid(),name:t.name||'Таблица',type:'table',description:'Автоматически создан при обновлении медиатеки',config:{sourceTableId:t.id},designProfileId:t.designProfileId||null,refreshMinutes:15,created:Date.now(),updated:Date.now()};db.widgets.push(w)}
   item.widgetId=w.id;delete item.tableId;mediaTablesMigrated=true;
  }
 }
}
if(mediaTablesMigrated)save();

// 1.1.1: единая модель контента. Старые прямые tableId/table2Id превращаются
// в обычные плейлисты с виджетом «Таблица»; зоны таблиц становятся универсальными слотами.
if(Number(db.settings.contentModelVersion||0)<2){
 const tablePlaylistCache=new Map();
 const playlistForTable=tableId=>{
  if(tablePlaylistCache.has(tableId))return tablePlaylistCache.get(tableId);
  const t=db.tables.find(x=>x.id===tableId);if(!t)return null;
  let w=db.widgets.find(x=>x.type==='table'&&x.config&&x.config.sourceTableId===tableId);
  if(!w){w={id:uid(),name:t.name||'Таблица',type:'table',description:'Преобразован из старой табличной зоны',config:{sourceTableId:tableId},designProfileId:t.designProfileId||null,refreshMinutes:15,created:Date.now(),updated:Date.now()};db.widgets.push(w)}
  let pl=db.playlists.find(x=>(x.items||[]).some(i=>i.widgetId===w.id));
  if(!pl){pl={id:uid(),name:(t.name||'Таблица')+' · виджет',items:[{widgetId:w.id,dur:30}],created:Date.now(),updated:Date.now()};db.playlists.push(pl)}
  tablePlaylistCache.set(tableId,pl.id);return pl.id;
 };
 const slotFields=['playlistId','playlist2Id','playlist3Id','playlist4Id'];
 const oldOrder={table:[['playlistId',0],['tableId',1]],head:[['tableId',0]],tl:[['tableId',0],['playlistId',1]],big:[['playlistId',0],['tableId',1]],hmt:[['playlistId',0],['tableId',1]],mts:[['playlistId',0],['tableId',1]],m2:[['playlistId',0],['playlist2Id',1]],m2t:[['playlistId',0],['playlist2Id',1]],t2:[['tableId',0],['table2Id',1]],ht2:[['tableId',0],['table2Id',1]],mt2:[['playlistId',0],['tableId',1],['table2Id',2]],m2t1:[['playlistId',0],['playlist2Id',1],['tableId',2]],grid4:[['playlistId',0],['tableId',1],['playlist2Id',2],['table2Id',3]],hmtt:[['playlistId',0],['tableId',1]],full:[['playlistId',0]],ticker:[['playlistId',0]]};
 for(const e of [...db.devices,...db.groups]){
  const preset=oldOrder[e.preset]?e.preset:'table',order=oldOrder[preset]||oldOrder.table,slots=[null,null,null,null];
  for(const [field,index] of order){let value=null;if(field==='tableId'||field==='table2Id'){const tid=e[field];if(tid)value=playlistForTable(tid)}else value=e[field]||null;if(value)slots[index]=value;}
  // Если старый прямой источник таблицы был назначен при пресете без табличной зоны,
  // всё равно переносим его в свободную универсальную зону, не теряя данные.
  for(const field of ['tableId','table2Id'])if(e[field]&&!order.some(x=>x[0]===field)){const value=playlistForTable(e[field]),at=slots.findIndex(x=>!x);if(value&&at>=0)slots[at]=value}
  // Preserve any secondary playlist not represented by a legacy preset mapping.
  for(const field of ['playlistId','playlist2Id','playlist3Id','playlist4Id']){const value=e[field];if(value&&!slots.includes(value)){let at=slots.findIndex(x=>!x);if(at>=0)slots[at]=value}}
  slotFields.forEach((field,i)=>{if(slots[i])e[field]=slots[i];else if(i>0&&e[field]&&!slots.includes(e[field]))delete e[field]});
  delete e.tableId;delete e.table2Id;
 }
 db.settings.contentModelVersion=2;save();
}

// 1.1.2: плейлист содержит только медиафайлы и виджеты.
// Старые прямые ссылки tableId один раз преобразуются в обычные элементы-виджеты.
if(Number(db.settings.contentModelVersion||0)<3){
 const tableWidgetFor=tableId=>{
  const t=db.tables.find(x=>x.id===tableId);if(!t)return null;
  let w=db.widgets.find(x=>x.type==='table'&&x.config&&x.config.sourceTableId===tableId);
  if(!w){w={id:uid(),name:t.name||'Таблица',type:'table',description:'Виджет табличного источника',config:{sourceTableId:tableId},designProfileId:t.designProfileId||null,refreshMinutes:15,created:Date.now(),updated:Date.now()};db.widgets.push(w)}
  return w;
 };
 let changed=false;
 for(const pl of db.playlists){
  const next=[];
  for(const item of Array.isArray(pl.items)?pl.items:[]){
   if(item&&item.tableId&&!item.widgetId){const w=tableWidgetFor(item.tableId);if(w){next.push({widgetId:w.id,dur:Math.max(2,+item.dur||15)});changed=true}continue}
   if(item&&item.widgetId&&db.widgets.some(w=>w.id===item.widgetId)){next.push({widgetId:item.widgetId,dur:Math.max(2,+item.dur||10)});if(item.mediaId||item.tableId)changed=true;continue}
   if(item&&item.mediaId&&db.media.some(m=>m.id===item.mediaId)){next.push({mediaId:item.mediaId,dur:Math.max(2,+item.dur||10)});if(item.tableId)changed=true}
  }
  if(next.length!==(pl.items||[]).length||changed)pl.items=next;
 }
 db.settings.contentModelVersion=3;save();
}

// Встроенные системные темы: стабильные ID, защищены от редактирования и удаления.
const SYSTEM_PROFILES=[
 {id:'sys-dark-theme',name:'Тёмная тема',style:{bg:'#101820',bg2:'#1B2730',textColor:'#F4F7F6',accentColor:'#60D812',headerBg:'#263640',font:'roboto',gradientAngle:135,glassOpacity:10,ticker:{bg:'#17232B',bg2:'#263640',angle:90,alpha:90,color:'#F4F7F6',font:'roboto',overlay:false}}},
 {id:'sys-light-theme',name:'Светлая тема',style:{bg:'#F3F6F4',bg2:'#FFFFFF',textColor:'#202923',accentColor:'#16833A',headerBg:'#E5EDF0',font:'roboto',gradientAngle:135,glassOpacity:7,ticker:{bg:'#E7EFE9',bg2:'#DCE9DF',angle:90,alpha:94,color:'#202923',font:'roboto',overlay:false}}},
 {id:'sys-gecko-theme',name:'Gecko · фирменная',style:{bg:'#474747',bg2:'#303030',textColor:'#FFFFFF',accentColor:'#60D812',headerBg:'#067D06',font:'mulish',gradientAngle:135,glassOpacity:12,ticker:{bg:'#067D06',bg2:'#60D812',angle:90,alpha:98,color:'#FFFFFF',font:'mulish',overlay:false}}}
];
let systemProfilesChanged=false;
for(const def of SYSTEM_PROFILES){let p=db.designProfiles.find(x=>x.id===def.id);if(!p){db.designProfiles.push({...def,system:true,created:Date.now(),updated:Date.now()});systemProfilesChanged=true}else{if(p.name!==def.name||!p.system||JSON.stringify(p.style)!==JSON.stringify(def.style))systemProfilesChanged=true;p.name=def.name;p.style=def.style;p.system=true}}
if(systemProfilesChanged)save();
// Миграция прежнего специального значения «Системный профиль» в явную тему по умолчанию.
let legacyThemeMigrated=false;
for(const e of [...db.devices,...db.groups,...db.tables])if(e.designProfileId==='__system__'){e.designProfileId='sys-light-theme';legacyThemeMigrated=true}
if(legacyThemeMigrated)save();
// Глобальная тема по умолчанию: локальные темы объектов и групп всегда имеют приоритет.
if(!db.settings.defaultDesignProfileId||!db.designProfiles.some(p=>p.id===db.settings.defaultDesignProfileId))db.settings.defaultDesignProfileId='sys-light-theme';
if(!db.settings.hierarchyVersion)db.settings.hierarchyVersion=1;
save();
// ---- Пользователи, пароли, сессии ----
const ROLES=['admin','editor','viewer'],COOKIE='xds_session',SETUP_KEY=crypto.randomBytes(4).toString('hex'),fails=new Map();
if(!db.secret){db.secret=crypto.randomBytes(32).toString('hex');save()}
const hashPw=(pw,salt=crypto.randomBytes(16).toString('hex'))=>({salt,hash:crypto.scryptSync(pw,salt,64).toString('hex')});
const checkPw=(u,pw)=>{const h=crypto.scryptSync(pw,u.salt,64),b=Buffer.from(u.hash,'hex');return b.length===h.length&&crypto.timingSafeEqual(b,h)};
const pubUser=u=>({id:u.id,name:u.name,role:u.role,created:u.created});
const ipOf=req=>String(req.headers['x-forwarded-for']||req.socket.remoteAddress||'').split(',')[0].trim();
const isLocal=req=>!req.headers['x-forwarded-for']&&/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(req.socket.remoteAddress||'');
const locked=ip=>{const f=fails.get(ip);return !!(f&&f.until>Date.now())};
function cookies(req){const o={};String(req.headers.cookie||'').split(';').forEach(c=>{const i=c.indexOf('=');if(i>0)o[c.slice(0,i).trim()]=decodeURIComponent(c.slice(i+1).trim())});return o}
const sign=b=>crypto.createHmac('sha256',db.secret).update(b).digest('base64url');
const mkToken=u=>{const b=`${u.id}.${Date.now()+7*864e5}.${u.ver||1}`;return b+'.'+sign(b)};
function sess(req){const t=cookies(req)[COOKIE];if(!t)return null;const a=t.split('.');if(a.length!==4)return null;
 const sig=sign(a.slice(0,3).join('.'));if(sig.length!==a[3].length||!crypto.timingSafeEqual(Buffer.from(sig),Buffer.from(a[3])))return null;
 if(+a[1]<Date.now())return null;const u=db.users.find(x=>x.id===a[0]);return u&&String(u.ver||1)===a[2]?u:null}
const setCookie=(req,res,v,max)=>res.setHeader('Set-Cookie',`${COOKIE}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${max}${(req.socket.encrypted||req.headers['x-forwarded-proto']==='https')?'; Secure':''}`);
const send=(res,c,o)=>{res.writeHead(c,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(o))};
const body=req=>new Promise((ok,no)=>{const b=[];let n=0;req.on('data',c=>{n+=c.length;if(n>8e6){no(new Error('Слишком большой запрос'));req.destroy()}else b.push(c)});
 req.on('end',()=>{try{ok(b.length?JSON.parse(Buffer.concat(b)):{})}catch(e){no(e)}})});
const rawBody=(req,max=6e6)=>new Promise((ok,no)=>{const b=[];let n=0,done=false;req.on('data',c=>{if(done)return;n+=c.length;if(n>max){done=true;no(new Error('Скриншот превышает допустимый размер 6 МБ'));req.destroy()}else b.push(c)});req.on('end',()=>{if(!done)ok(Buffer.concat(b))});req.on('error',e=>{if(!done)no(e)})});
const TYPES={'.jpg':'image','.jpeg':'image','.png':'image','.webp':'image','.gif':'image','.mp4':'video','.mov':'video','.webm':'video','.mkv':'video','.xlsx':'table-file','.xls':'table-file','.csv':'table-file'};
const MIME={'.html':'text/html; charset=utf-8','.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp','.gif':'image/gif','.mp4':'video/mp4','.mov':'video/quicktime','.webm':'video/webm','.mkv':'video/x-matroska','.xlsx':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','.xls':'application/vnd.ms-excel','.csv':'text/csv; charset=utf-8'};
const HEX=/^#[0-9a-f]{6}$/i;
function cleanBg(b){ // фон: цвет, градиент или фото из медиатеки (значения проверяются)
 if(!b)return null;
 if(b.kind==='color'&&HEX.test(b.c1))return{kind:'color',c1:b.c1};
 if(b.kind==='gradient'&&HEX.test(b.c1)&&HEX.test(b.c2))return{kind:'gradient',c1:b.c1,c2:b.c2,angle:Math.round(+b.angle||135)%360};
 if(b.kind==='image'&&db.media.some(m=>m.id===b.mediaId&&m.type==='image'))return{kind:'image',mediaId:b.mediaId};return null}
function bgCss(b){
 if(!b)return null;if(b.kind==='color')return b.c1;if(b.kind==='gradient')return `linear-gradient(${b.angle}deg,${b.c1},${b.c2})`;
 const m=db.media.find(x=>x.id===b.mediaId);return m?`linear-gradient(rgba(0,0,0,.35),rgba(0,0,0,.35)),url(/media/${m.file}) center/cover no-repeat`:null}
// Адреса сервера в сети: виртуальные адаптеры (Docker, WSL, VPN) помечаем и ставим в конец
const VIRT=/vethernet|wsl|docker|virtualbox|vmware|hyper-v|hamachi|vpn|tap-|tailscale|zerotier|bluetooth|pseudo|loopback/i;
const lanUrls=()=>{const out=[];for(const [name,list] of Object.entries(os.networkInterfaces()))for(const a of list||[])
 if((a.family==='IPv4'||a.family===4)&&!a.internal)out.push({url:`http://${a.address}:${PORT}/player`,virtual:VIRT.test(name)});
 return out.sort((a,b)=>a.virtual-b.virtual)};
// ---- Таблицы: оформление, CSV, онлайн-источники ----
function cleanStyle(s){s=s||{};return{borders:['grid','rows','none'].includes(s.borders)?s.borders:'rows',zebra:s.zebra!==false,header:s.header!==false,
 cols:Array.isArray(s.cols)?s.cols.filter(n=>Number.isInteger(n)&&n>=0&&n<200):null}}
const tableOut=(t,inheritedProfileId=null)=>({rows:t.rows,updated:t.updated,style:cleanStyle(t.style),designProfile:publicProfile(db.designProfiles.find(p=>p.id===t.designProfileId)||db.designProfiles.find(p=>p.id===inheritedProfileId))});
function xmlText(s){return String(s||'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(+n)).replace(/&#x([\da-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16)))}
function unzipEntry(buf,name){
 // Читаем центральный каталог ZIP, чтобы находить файлы XLSX независимо от порядка записей.
 let eocd=-1;for(let i=buf.length-22;i>=Math.max(0,buf.length-65558);i--)if(buf.readUInt32LE(i)===0x06054b50){eocd=i;break}
 if(eocd<0)throw new Error('Повреждён XLSX: не найден ZIP-каталог');
 const count=buf.readUInt16LE(eocd+10),offset=buf.readUInt32LE(eocd+16);let p=offset;
 for(let i=0;i<count;i++){
  if(buf.readUInt32LE(p)!==0x02014b50)break;
  const method=buf.readUInt16LE(p+10),csize=buf.readUInt32LE(p+20),nlen=buf.readUInt16LE(p+28),elen=buf.readUInt16LE(p+30),clen=buf.readUInt16LE(p+32),local=buf.readUInt32LE(p+42),entry=buf.toString('utf8',p+46,p+46+nlen);
  if(entry===name){const ln=buf.readUInt16LE(local+26),le=buf.readUInt16LE(local+28),start=local+30+ln+le,compressed=buf.subarray(start,start+csize);if(method===0)return compressed;if(method===8)return zlib.inflateRawSync(compressed);throw new Error('Неподдерживаемое сжатие XLSX')}
  p+=46+nlen+elen+clen;
 }
 return null;
}
function parseXlsx(buf){
 const workbook=unzipEntry(buf,'xl/workbook.xml');if(!workbook)throw new Error('В XLSX не найден workbook.xml');
 const wb=workbook.toString('utf8'),sheetTag=wb.match(/<sheet\b[^>]*\br:id="([^"]+)"[^>]*>/);if(!sheetTag)throw new Error('В XLSX нет листов');
 const rels=unzipEntry(buf,'xl/_rels/workbook.xml.rels');if(!rels)throw new Error('В XLSX отсутствуют связи листов');
 const relXml=rels.toString('utf8'),rid=sheetTag[1],relRe=new RegExp('<Relationship\\b(?=[^>]*\\bId="'+rid.replace(/[.*+?^${}()|[\\]\\]/g,'\\$&')+'")[^>]*>');
 const rel=relXml.match(relRe);if(!rel)throw new Error('Не найдена связь первого листа XLSX');
 const target=(rel[0].match(/\bTarget="([^"]+)"/)||[])[1];if(!target)throw new Error('Некорректная ссылка на лист XLSX');
 let sheetPath=target.startsWith('/')?target.slice(1):path.posix.normalize(path.posix.join('xl',target));
 const sheet=unzipEntry(buf,sheetPath);if(!sheet)throw new Error('Не удалось прочитать первый лист XLSX');
 const ssBuf=unzipEntry(buf,'xl/sharedStrings.xml'),shared=[];
 if(ssBuf){const xml=ssBuf.toString('utf8');for(const si of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)){shared.push([...si[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(x=>xmlText(x[1])).join(''))}}
 const xml=sheet.toString('utf8'),rows=[];
 const colIndex=ref=>{const letters=(String(ref||'').match(/[A-Z]+/i)||['A'])[0].toUpperCase();let n=0;for(const c of letters)n=n*26+c.charCodeAt(0)-64;return n-1};
 for(const rm of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)){
  const row=[];for(const cm of rm[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)){
   const attrs=cm[1],body=cm[2],ref=(attrs.match(/\br="([^"]+)"/)||[])[1],idx=colIndex(ref),type=(attrs.match(/\bt="([^"]+)"/)||[])[1]||'n';
   const vm=body.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/),im=body.match(/<is\b[^>]*>([\s\S]*?)<\/is>/);let value='';
   if(type==='s'&&vm)value=shared[Number(vm[1])]??'';
   else if(type==='inlineStr'&&im)value=[...im[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(x=>xmlText(x[1])).join('');
   else if(vm)value=xmlText(vm[1]);
   if(idx>=0)row[idx]=value;
  }
  if(row.some(v=>v!==undefined&&String(v).trim()!==''))rows.push(row.map(v=>String(v??'').trim()));
 }
 if(!rows.length)throw new Error('Первый лист XLSX пуст');const width=Math.max(...rows.map(r=>r.length));return rows.map(r=>Array.from({length:width},(_,i)=>r[i]??''));
}
function parseCsv(t){
 t=t.replace(/^\uFEFF/,'');const rows=[];let row=[],f='',q=false;
 for(let i=0;i<t.length;i++){const c=t[i];
  if(q){if(c==='"'){if(t[i+1]==='"'){f+='"';i++}else q=false}else f+=c}
  else if(c==='"')q=true;else if(c===','){row.push(f);f=''}
  else if(c==='\n'||c==='\r'){if(c==='\r'&&t[i+1]==='\n')i++;row.push(f);rows.push(row);row=[];f=''}
  else f+=c}
 if(f!==''||row.length){row.push(f);rows.push(row)}
 const r=rows.filter(a=>a.some(x=>String(x).trim()!==''));const w=Math.max(0,...r.map(a=>a.length));
 return r.map(a=>Array.from({length:w},(_,i)=>String(a[i]??'').trim()))}
function normSheetUrl(u){
 u=String(u||'').trim();let m;const gid=(u.match(/[?&#]gid=(\d+)/)||[])[1];
 if(!/^https:\/\/docs\.google\.com\/spreadsheets\//.test(u))throw new Error('Пока поддерживаются ссылки Google Таблиц (docs.google.com/spreadsheets)');
 if((m=u.match(/\/spreadsheets\/d\/e\/([\w-]+)/)))return `https://docs.google.com/spreadsheets/d/e/${m[1]}/pub?output=csv${gid?'&gid='+gid:''}`;
 if((m=u.match(/\/spreadsheets\/d\/([\w-]+)/)))return `https://docs.google.com/spreadsheets/d/${m[1]}/export?format=csv${gid?'&gid='+gid:''}`;
 throw new Error('Не удалось разобрать ссылку Google Таблицы')}
async function fetchSheet(src){
 const url=normSheetUrl(src),ctl=new AbortController(),tm=setTimeout(()=>ctl.abort(),20000);
 try{const r=await fetch(url,{redirect:'follow',signal:ctl.signal,headers:{'User-Agent':'GeckotouchCMS/0.3'}});
  if(!r.ok||/text\/html/.test(r.headers.get('content-type')||''))throw new Error('Таблица недоступна. Откройте доступ «Всем, у кого есть ссылка» или опубликуйте её: Файл → Опубликовать в интернете → CSV');
  const rows=parseCsv(await r.text());if(!rows.length)throw new Error('Таблица пустая');return rows}
 catch(e){if(e.name==='AbortError')throw new Error('Google не ответил за 20 секунд');throw e}
 finally{clearTimeout(tm)}}
async function refreshTable(t){
 if(!t.source)return;
 try{const rows=await fetchSheet(t.source.url);if(JSON.stringify(rows)!==JSON.stringify(t.rows)){t.rows=rows;t.updated=Date.now()}t.source.error=null}
 catch(e){t.source.error=e.message}
 t.source.fetchedAt=Date.now();save()}
setInterval(()=>{db.tables.forEach(t=>{if(t.source&&Date.now()-(t.source.fetchedAt||0)>=(t.source.interval||15)*60000)refreshTable(t)})},60000);
// ---- Видео по ссылке: YouTube, RuTube, VK Видео (встраиваемый плеер без кнопок) ----
function parseStream(input){
 let s=String(input||'').trim();const f=s.match(/<iframe[^>]+src=["']([^"']+)["']/i);if(f)s=f[1].replace(/&amp;/g,'&');
 let u;try{u=new URL(s.startsWith('//')?'https:'+s:s)}catch{throw new Error('Это не похоже на ссылку')}
 const h=u.hostname.replace(/^www\.|^m\./,''),p=u.pathname;
 if(h==='youtu.be'||/(^|\.)youtube(-nocookie)?\.com$/.test(h)){
  const id=h==='youtu.be'?p.slice(1).split('/')[0]:(u.searchParams.get('v')||(p.match(/^\/(?:embed|shorts|live|v)\/([\w-]{11})/)||[])[1]);
  if(!/^[\w-]{11}$/.test(id||''))throw new Error('Не удалось найти идентификатор видео YouTube');
  return{provider:'youtube',id,embed:`https://www.youtube.com/embed/${id}?autoplay=1&mute=1&controls=0&rel=0&modestbranding=1&iv_load_policy=3&disablekb=1&fs=0&playsinline=1&cc_load_policy=0&loop=1&playlist=${id}`}}
 if(/(^|\.)rutube\.ru$/.test(h)){
  const id=(p.match(/\/(?:video|play\/embed|shorts)\/([0-9a-f]{32})/)||[])[1];
  if(!id)throw new Error('Не удалось найти идентификатор видео RuTube');
  return{provider:'rutube',id,embed:`https://rutube.ru/play/embed/${id}/?autoplay=true&mute=true`}}
 if(/(^|\.)(vk\.com|vkvideo\.ru)$/.test(h)){
  let oid=u.searchParams.get('oid'),id=u.searchParams.get('id');const hash=u.searchParams.get('hash');
  if(!oid||!id){const m=p.match(/video(-?\d+)_(\d+)/);if(m){oid=m[1];id=m[2]}}
  if(!/^-?\d+$/.test(oid||'')||!/^\d+$/.test(id||''))throw new Error('Для VK Видео нажмите «Поделиться → Код для встраивания» и вставьте этот код');
  return{provider:'vk',id:oid+'_'+id,warn:hash?null:'Ссылка без hash: если видео не покажется, вставьте код для встраивания из VK',embed:`https://vk.com/video_ext.php?oid=${oid}&id=${id}${hash?'&hash='+encodeURIComponent(hash):''}&hd=2&autoplay=1`}}
 throw new Error('Поддерживаются YouTube, RuTube и VK Видео')}
const online=d=>Date.now()-(d.lastSeen||0)<90000;

function serve(req,res,p,cache){ // файл с поддержкой Range (нужно для видео)
 fs.stat(p,(e,st)=>{if(e||!st.isFile()){if(!res.headersSent){res.writeHead(404);res.end('Не найдено')}return}
  const h={'Content-Type':MIME[path.extname(p).toLowerCase()]||'application/octet-stream','Accept-Ranges':'bytes'};if(cache)h['Cache-Control']='public, max-age=31536000, immutable';
  const m=/bytes=(\d*)-(\d*)/.exec(req.headers.range||'');let opts;
  if(m&&(m[1]||m[2])){let a=m[1]?+m[1]:st.size-+m[2],b=m[1]&&m[2]?+m[2]:st.size-1;b=Math.min(b,st.size-1);
   if(a>b||a>=st.size){res.writeHead(416);return res.end()}
   opts={start:a,end:b};res.writeHead(206,{...h,'Content-Range':'bytes '+a+'-'+b+'/'+st.size,'Content-Length':b-a+1})}
  else res.writeHead(200,{...h,'Content-Length':st.size});
  const stream=fs.createReadStream(p,opts);
  res.on('close',()=>{if(!res.writableEnded)stream.destroy()});
  stream.on('error',err=>{log('Ошибка чтения файла '+path.basename(p)+': '+err.message);if(!res.headersSent)res.writeHead(500);if(!res.destroyed)res.destroy()});
  stream.pipe(res);
 })}

const PRESETS=['full','ticker','table','head','tl','big','hmt','mts','m2','m2t','t2','ht2','mt2','m2t1','grid4','hmtt'];
const FONTS={ // встроенные шрифты (файлы в папке fonts), запасные варианты на случай сбоя
 roboto:"'XDS Roboto',Roboto,Arial,sans-serif",mulish:"Mulish, 'Arial', sans-serif",montserrat:"'XDS Montserrat',Montserrat,Arial,sans-serif",opensans:"'XDS Open Sans','Open Sans',Arial,sans-serif",
 firasans:"'XDS Fira Sans','Fira Sans',Arial,sans-serif",arial:"'XDS Arial',Arial,Helvetica,sans-serif",verdana:"'XDS Verdana',Verdana,Geneva,sans-serif",
 times:"'XDS Times',\"Times New Roman\",Times,serif",lora:"'XDS Lora',Georgia,serif",courier:"'XDS Courier',\"Courier New\",monospace",comic:"'XDS Comic',\"Comic Sans MS\",cursive",
 sans:"'XDS Arial',Arial,sans-serif",serif:"'XDS Times',\"Times New Roman\",serif",mono:"'XDS Courier',\"Courier New\",monospace",hand:"'XDS Comic',\"Comic Sans MS\",cursive",narrow:"'XDS Arial',Arial,sans-serif"}; // sans, serif, mono, hand, narrow: старые значения
function playlistSourceId(value){
 const id=String(value||'');
 if(id.startsWith('broadcast:'))return db.broadcasts.some(x=>x.id===id.slice(10))?id:null;
 return db.playlists.some(x=>x.id===id)?id:null
}
function patchEntity(e,b){ // общие настройки содержимого для панели и для группы
 if(typeof b.name==='string'&&b.name.trim())e.name=b.name.trim().slice(0,80);
 if('preset' in b)e.preset=PRESETS.includes(b.preset)?b.preset:null;
 if('designProfileId' in b)e.designProfileId=db.designProfiles.some(p=>p.id===b.designProfileId)?b.designProfileId:null;
 if('title' in b)e.title=b.title?String(b.title).slice(0,300):null;
 if('text' in b)e.text=b.text?String(b.text).slice(0,300):null;
 if('playlistId' in b)e.playlistId=playlistSourceId(b.playlistId);
 if('playlist2Id' in b)e.playlist2Id=playlistSourceId(b.playlist2Id);
 if('playlist3Id' in b)e.playlist3Id=playlistSourceId(b.playlist3Id);
 if('playlist4Id' in b)e.playlist4Id=playlistSourceId(b.playlist4Id);
 if('font' in b)e.font=FONTS[b.font]?b.font:null;
 if('bg' in b)e.bg=cleanBg(b.bg);
 if('textColor' in b)e.textColor=HEX.test(b.textColor)?b.textColor:null;
 if('align' in b){const a=b.align||{},ok=['left','center','right'];e.align={title:ok.includes(a.title)?a.title:null,table:ok.includes(a.table)?a.table:null}}
 if('ticker' in b){const t=b.ticker||{},n=(v,d,lo,hi)=>Number.isFinite(+v)&&v!==null&&v!==''?Math.max(lo,Math.min(hi,Math.round(+v))):d;
  e.ticker={bg:HEX.test(t.bg)?t.bg:null,bg2:HEX.test(t.bg2)?t.bg2:null,angle:((n(t.angle,90,-720,720)%360)+360)%360,alpha:n(t.alpha,100,0,100),overlay:!!t.overlay,color:HEX.test(t.color)?t.color:null,font:FONTS[t.font]?t.font:null}}}
const grp=d=>d.groupId&&d.useGroup!==false?db.groups.find(g=>g.id===d.groupId):null;
function inheritedStructureProfile(d){return null}
function inheritedStructureLocation(d){const g=grp(d)||d;return{city:g.city||d.city||null,timezone:g.timezone||d.timezone||null,latitude:g.latitude??d.latitude??null,longitude:g.longitude??d.longitude??null}}
function config(d){ // то, что получает плеер: содержимое из группы или своё, поворот всегда свой
 const s=grp(d)||d,files=[],seen=new Set(),profileChoice=d.designProfileId||(s!==d&&s.designProfileId?s.designProfileId:null)||inheritedStructureProfile(d)||db.settings.defaultDesignProfileId,designProfile=publicProfile(db.designProfiles.find(p=>p.id===profileChoice));
 // Эфирное ТВ — это плейлист-расписание, назначаемое конкретной медиазоне пресета.
 const now=new Date(),day=now.getDay()||7,minute=now.getHours()*60+now.getMinutes(),clock=n=>{const a=String(n||'').split(':');return(+a[0]||0)*60+(+a[1]||0)};
 const validPlaylist=id=>db.playlists.some(p=>p.id===id)?id:null;
 const resolveSource=source=>{
  const id=String(source||'');
  if(!id.startsWith('broadcast:'))return validPlaylist(id);
  const rule=db.broadcasts.find(x=>x.id===id.slice(10));if(!rule)return null;if(rule.enabled===false)return validPlaylist(rule.defaultPlaylistId);
  const slot=(rule.entries||[]).find(e=>+e.day===day&&clock(e.start)<=minute&&minute<clock(e.end)&&validPlaylist(e.playlistId));
  return slot?validPlaylist(slot.playlistId):validPlaylist(rule.defaultPlaylistId)
 };
 // Совместимость со старыми расписаниями, которые были жёстко привязаны к панели/группе.
 const legacyRules=(db.broadcasts||[]).filter(r=>r.enabled!==false&&(r.deviceId===d.id||(d.groupId&&r.groupId===d.groupId))).sort((a,b)=>(b.deviceId===d.id?1:0)-(a.deviceId===d.id?1:0));
 let legacyPlaylistId=null;
 for(const r of legacyRules){const slot=(r.entries||[]).find(e=>+e.day===day&&clock(e.start)<=minute&&minute<clock(e.end)&&validPlaylist(e.playlistId));if(slot){legacyPlaylistId=slot.playlistId;break}}
 // Новое назначение медиазоны имеет приоритет над прежними адресными ТВ-правилами.
 // Старое расписание остаётся резервом только для панелей, у которых источник ещё не выбран.
 const primaryPlaylistId=s.playlistId?resolveSource(s.playlistId):legacyPlaylistId,secondaryPlaylistId=resolveSource(s.playlist2Id),thirdPlaylistId=resolveSource(s.playlist3Id),fourthPlaylistId=resolveSource(s.playlist4Id);
 const addF=m=>{if(m&&m.file&&!seen.has(m.file)){seen.add(m.file);files.push({url:'/media/'+m.file,size:m.size,type:m.type})}}; // список файлов для кеша панели
 const build=id=>{const pl=db.playlists.find(p=>p.id===id),items=[];
  ((pl&&pl.items)||[]).forEach(it=>{
   if(it.widgetId){const w=db.widgets.find(x=>x.id===it.widgetId);if(w){const wp=w.designProfileId&&db.designProfiles.find(x=>x.id===w.designProfileId);const wc={...(w.config||{})};if(w.type==='table'){const source=db.tables.find(t=>t.id===wc.sourceTableId);wc.resolvedTable=source?tableOut(source,wp?.id||designProfile?.id):null;}if(w.type==='qr'&&wc.mode==='cms'){const base=String(cfg.publicUrl||'').replace(/\/$/,'');const kind=String(wc.objectType||''),oid=String(wc.objectId||'');const valid=(kind==='playlist'&&db.playlists.some(x=>x.id===oid))||(kind==='device'&&db.devices.some(x=>x.id===oid))||(kind==='group'&&db.groups.some(x=>x.id===oid))||(kind==='organization'&&db.organizations.some(x=>x.id===oid));wc.resolvedPayload=base&&valid?base+'/share/'+encodeURIComponent(kind)+'/'+encodeURIComponent(oid):'';}items.push({type:'widget',name:w.name,dur:it.dur||15,widget:{id:w.id,name:w.name,type:w.type,config:wc,refreshMinutes:w.refreshMinutes||15,designProfile:publicProfile(wp)||designProfile}})}return}
   const m=db.media.find(x=>x.id===it.mediaId);if(!m)return;
   if(m.type==='stream')items.push({type:'stream',url:m.embed,provider:m.provider,name:m.name,dur:it.dur||30});
   else{items.push({type:m.type,url:'/media/'+m.file,name:m.name,dur:it.dur||10,size:m.size});addF(m)}});
  return items};
 const items=build(primaryPlaylistId),items2=build(secondaryPlaylistId),items3=build(thirdPlaylistId),items4=build(fourthPlaylistId);
 if(s.bg&&s.bg.kind==='image')addF(db.media.find(x=>x.id===s.bg.mediaId));
 const tk=s.ticker||{};
 const effectiveProfileId=designProfile?.id||null;
 const ps=designProfile&&designProfile.style||{},profileBg=ps.bg?(ps.bg2?`linear-gradient(${ps.gradientAngle??135}deg,${ps.bg},${ps.bg2})`:ps.bg):null;
 const c={rotation:d.rotation||0,preset:PRESETS.includes(s.preset)?s.preset:'table',title:s.title||'',text:s.text||'',bg:profileBg||bgCss(s.bg),textColor:ps.textColor||s.textColor||'#ffffff',font:FONTS[ps.font]||FONTS[s.font]||null,designProfile,location:inheritedStructureLocation(d),
  ticker:designProfile?{...designProfile.style.ticker}:{bg:tk.bg||null,bg2:tk.bg2||null,angle:tk.angle==null?90:tk.angle,alpha:tk.alpha==null?100:tk.alpha,overlay:!!tk.overlay,color:tk.color||null,font:FONTS[tk.font]||null},
  align:{title:(s.align&&s.align.title)||'left',table:(s.align&&s.align.table)||'left'},
  items,items2,items3,items4,files};
 c.version=crypto.createHash('md5').update(JSON.stringify(c)).digest('hex').slice(0,10);return c}

const srv=http.createServer(async(req,res)=>{try{
 const u=new URL(req.url,'http://x'),p=u.pathname,m=req.method,pp=p.split('/').filter(Boolean);
 if(m==='GET'&&(p==='/'||p==='/admin'))return page(res,'admin.html');
 if(m==='GET'&&p==='/player')return page(res,'player.html');
 if(m==='GET'&&p==='/qr-code.js'){try{const b=asset('qr-code.js');res.writeHead(200,{'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'public, max-age=86400'});return res.end(b)}catch{return send(res,404,{error:'QR engine missing'})}}

 if(m==='GET'&&pp[0]==='share'&&pp.length===3){const kind=decodeURIComponent(pp[1]),id=decodeURIComponent(pp[2]);let obj,title,detail='';if(kind==='playlist'){obj=db.playlists.find(x=>x.id===id);title=obj?.name;detail=obj?`Плейлист · ${(obj.items||[]).length} элементов`:''}else if(kind==='device'){obj=db.devices.find(x=>x.id===id);title=obj?.name||obj?.title;detail=obj?'Информационная панель Geckotouch':''}else if(kind==='group'){obj=db.groups.find(x=>x.id===id);title=obj?.name||obj?.title;detail=obj?`Группа · ${db.devices.filter(d=>d.groupId===id).length} панелей`:''}else if(kind==='organization'){obj=db.organizations.find(x=>x.id===id);title=obj?.name;detail=obj?[obj.city||'', 'Организация Geckotouch'].filter(Boolean).join(' · '):''}if(!obj){res.writeHead(404,{'Content-Type':'text/html; charset=utf-8'});return res.end('<!doctype html><meta charset="utf-8"><h1>Объект не найден</h1>')}const safeHtml=v=>String(v||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});return res.end(`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safeHtml(title)}</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#101820;color:#f4f7f6;font:18px Arial"><main style="max-width:640px;padding:32px;text-align:center"><div style="color:#60d812;font-weight:bold;letter-spacing:.12em">GECKOTOUCH</div><h1>${safeHtml(title||'Объект CMS')}</h1><p>${safeHtml(detail)}</p></main></body></html>`)}
 if(m==='GET'&&p==='/api/geocode'){
  const q=String(u.searchParams.get('q')||'').trim();
  if(q.length<2||q.length>120)return send(res,400,{error:'Укажите название города или населённого пункта'});
  try{
   const url='https://geocoding-api.open-meteo.com/v1/search?name='+encodeURIComponent(q)+'&count=1&language=ru&format=json';
   const response=await fetch(url,{headers:{'Accept':'application/json'},signal:AbortSignal.timeout(12000)});
   if(!response.ok)throw new Error('Сервис геокодирования вернул HTTP '+response.status);
   const raw=await response.json(),item=raw.results?.[0];
   if(!item||!Number.isFinite(Number(item.latitude))||!Number.isFinite(Number(item.longitude)))return send(res,404,{error:'Место «'+q+'» не найдено. Уточните название города.'});
   return send(res,200,{latitude:Number(item.latitude),longitude:Number(item.longitude),name:[item.name,item.admin1,item.country].filter(Boolean).join(', '),timezone:item.timezone||null});
  }catch(e){log('Геокодирование погоды: '+e.message);return send(res,503,{error:'Не удалось определить координаты места: '+e.message});}
 }
 if(m==='GET'&&p==='/api/weather'){
  const lat=Number(u.searchParams.get('lat')),lon=Number(u.searchParams.get('lon'));
  if(!Number.isFinite(lat)||lat < -90||lat > 90||!Number.isFinite(lon)||lon < -180||lon > 180)return send(res,400,{error:'Нужны корректные координаты организации'});
  try{const provider=String(u.searchParams.get('provider')||'open-meteo');const data=provider==='met-norway'?await metWeather(lat,lon):await openMeteoWeather(lat,lon);res.setHeader('Cache-Control','public, max-age=300');return send(res,200,data)}catch(e){log('Погода: '+e.message);return send(res,503,{error:e.message})}
 }

 if(m==='GET'&&pp[0]==='fonts'&&pp[1]){ // встроенные шрифты, открыты без входа
  if(!/^[\w-]+\.woff$/.test(pp[1]))return send(res,404,{error:'Нет шрифта'});
  try{const b=asset('fonts/'+pp[1]);res.writeHead(200,{'Content-Type':'font/woff','Cache-Control':'public, max-age=31536000, immutable'});return res.end(b)}
  catch{res.writeHead(404);return res.end('Нет шрифта')}}
 if(m==='GET'&&pp[0]==='media'&&pp[1])return serve(req,res,path.join(MED,path.basename(pp[1])),true);

 // --- плеер ---
 if(p==='/api/pair'&&m==='POST'){const d={id:uid(),token:uid(),code:String(Math.floor(100000+Math.random()*900000)),claimed:false,name:'Новая панель',rotation:0,groupId:null,useGroup:true,preset:null,text:null,bg:null,textColor:null,playlistId:null,playlist2Id:null,playlist3Id:null,playlist4Id:null};
  db.devices.push(d);save();return send(res,200,{id:d.id,token:d.token,code:d.code})}
 if(pp[0]==='api'&&pp[1]==='player'&&pp[2]){const d=db.devices.find(x=>x.id===pp[2]);
  if(!d||d.token!==u.searchParams.get('token'))return send(res,401,{error:'Неверный токен'});
  d.lastSeen=Date.now();{const v=u.searchParams.get('v');if(v&&v!==d.seenVersion){d.seenVersion=v;d.seenAt=Date.now()}}
  if(m==='POST'&&pp[3]==='screenshot'){
   const cmd=String(u.searchParams.get('command')||'');
   if(!d.screenshotRequest||d.screenshotRequest.id!==cmd||Date.now()-d.screenshotRequest.created>90000)return send(res,409,{error:'Запрос снимка устарел или уже обработан'});
   if(!/^image\/(jpeg|jpg)$/i.test(String(req.headers['content-type']||'')))return send(res,415,{error:'Ожидается JPEG-снимок'});
   const image=await rawBody(req,6e6);if(image.length<4||image[0]!==0xff||image[1]!==0xd8||image[image.length-2]!==0xff||image[image.length-1]!==0xd9)return send(res,400,{error:'Некорректный JPEG'});
   const file=path.join(SHOT,d.id+'.jpg');fs.writeFileSync(file,image);d.screenshotAt=Date.now();d.screenshotBytes=image.length;d.screenshotRequest=null;save();
   log('Скриншот панели '+d.name+' получен ('+image.length+' байт)');return send(res,200,{ok:1,at:d.screenshotAt})
  }
  if(m==='POST'){{
   const b=await body(req),c=b.cache||{},num=(v,max=Number.MAX_SAFE_INTEGER)=>Number.isFinite(Number(v))?Math.max(0,Math.min(max,Math.floor(Number(v)))):0;
   const total=num(c.total,100000),have=Math.min(total,num(c.have,100000));
   const partialFiles=Math.min(total-have,num(c.partialFiles,100000));
   const manifestBytes=num(c.manifestBytes),cachedBytes=num(c.cachedBytes!==undefined?c.cachedBytes:c.partialBytes);
   d.info={app:String(b.app||'').slice(0,20),cache:{
    scope:c.scope==='media3-video-stream-cache'?'media3-video-stream-cache':'legacy',
    have,total,partialFiles,cachedBytes,manifestBytes,bytes:num(c.bytes)
   }};d.infoAt=Date.now()
  }return send(res,200,{ok:1})}
  const commands=[];if(d.claimed&&d.screenshotRequest&&!d.screenshotRequest.sentAt&&Date.now()-d.screenshotRequest.created<90000){d.screenshotRequest.sentAt=Date.now();commands.push({id:d.screenshotRequest.id,type:'screenshot'})}
  return send(res,200,d.claimed?{claimed:true,config:config(d),commands}:{claimed:false,code:d.code})}

 // --- вход и права ---
 if(p==='/api/local/info'&&m==='GET'){if(!isLocal(req))return send(res,403,{error:'Только с этого компьютера'});return send(res,200,{urls:lanUrls()})}
 if(p==='/api/local/reset-admin'&&m==='POST'){if(!isLocal(req))return send(res,403,{error:'Только с этого компьютера'});
  const pw=crypto.randomBytes(5).toString('hex');let a=db.users.find(x=>x.role==='admin');if(!a){a={id:uid(),name:'admin',role:'admin',created:Date.now()};db.users.push(a)}
  Object.assign(a,hashPw(pw));a.ver=(a.ver||1)+1;save();log('Пароль администратора «'+a.name+'» сброшен');return send(res,200,{name:a.name,password:pw})}
 if(p==='/api/auth/status'&&m==='GET'){const me=sess(req),setup=db.users.length===0;return send(res,200,{setup,needKey:setup&&!isLocal(req),user:me?{name:me.name,role:me.role}:null})}
 if(p==='/api/auth/setup'&&m==='POST'){if(db.users.length)return send(res,409,{error:'Администратор уже создан'});const b=await body(req);
  if(!isLocal(req)&&String(b.key||'').trim()!==SETUP_KEY)return send(res,403,{error:'Неверный ключ установки. Он записан в журнале сервера (server.log)'});
  const name=String(b.name||'').trim(),pw=String(b.password||'');
  if(name.length<2||name.length>40)return send(res,400,{error:'Логин: от 2 до 40 символов'});if(pw.length<6)return send(res,400,{error:'Пароль: не короче 6 символов'});
  const u={id:uid(),name,role:'admin',ver:1,created:Date.now(),...hashPw(pw)};db.users.push(u);save();setCookie(req,res,mkToken(u),7*86400);return send(res,200,{ok:1})}
 if(p==='/api/auth/login'&&m==='POST'){const ip=ipOf(req);if(locked(ip))return send(res,429,{error:'Слишком много попыток. Подождите минуту'});
  const b=await body(req),u=db.users.find(x=>x.name.toLowerCase()===String(b.name||'').trim().toLowerCase());
  if(!u||!checkPw(u,String(b.password||''))){const f=fails.get(ip)||{n:0,until:0};f.n++;if(f.n>=5){f.until=Date.now()+60000;f.n=0}fails.set(ip,f);return send(res,401,{error:'Неверный логин или пароль'})}
  fails.delete(ip);setCookie(req,res,mkToken(u),7*86400);return send(res,200,{ok:1})}
 if(p==='/api/auth/logout'&&m==='POST'){setCookie(req,res,'',0);return send(res,200,{ok:1})}
 if(p==='/api/auth/password'&&m==='POST'){const me=sess(req);if(!me)return send(res,401,{error:'Войдите в систему'});const b=await body(req);
  if(!checkPw(me,String(b.old||'')))return send(res,403,{error:'Текущий пароль неверный'});if(String(b.password||'').length<6)return send(res,400,{error:'Пароль: не короче 6 символов'});
  Object.assign(me,hashPw(String(b.password)));me.ver=(me.ver||1)+1;save();setCookie(req,res,mkToken(me),7*86400);return send(res,200,{ok:1})}
 if(p.startsWith('/api/')){ // всё остальное только после входа
  const me=sess(req);if(!me)return send(res,401,{error:'Войдите в систему'});
  if(me.role==='viewer'&&m!=='GET')return send(res,403,{error:'Недостаточно прав: роль «Наблюдатель» только просматривает'});
  if(p.startsWith('/api/users')&&me.role!=='admin')return send(res,403,{error:'Только администратор управляет пользователями'});
  if(p==='/api/users'&&m==='GET')return send(res,200,{users:db.users.map(pubUser)});
  if(p==='/api/users'&&m==='POST'){const b=await body(req),name=String(b.name||'').trim(),pw=String(b.password||'');
   if(name.length<2||name.length>40)return send(res,400,{error:'Логин: от 2 до 40 символов'});
   if(db.users.some(x=>x.name.toLowerCase()===name.toLowerCase()))return send(res,409,{error:'Такой логин уже есть'});
   if(pw.length<6)return send(res,400,{error:'Пароль: не короче 6 символов'});if(!ROLES.includes(b.role))return send(res,400,{error:'Неизвестная роль'});
   const u={id:uid(),name,role:b.role,ver:1,created:Date.now(),...hashPw(pw)};db.users.push(u);save();return send(res,200,pubUser(u))}
  if(pp[0]==='api'&&pp[1]==='users'&&pp[2]){const x=db.users.find(y=>y.id===pp[2]);if(!x)return send(res,404,{error:'Нет такого пользователя'});
   const admins=db.users.filter(y=>y.role==='admin').length;
   if(m==='DELETE'){if(x.id===me.id)return send(res,400,{error:'Нельзя удалить самого себя'});if(x.role==='admin'&&admins<=1)return send(res,400,{error:'Нельзя удалить последнего администратора'});db.users=db.users.filter(y=>y!==x);save();return send(res,200,{ok:1})}
   if(m==='PATCH'){const b=await body(req);
    if('role' in b){if(!ROLES.includes(b.role))return send(res,400,{error:'Неизвестная роль'});if(x.role==='admin'&&b.role!=='admin'&&admins<=1)return send(res,400,{error:'Должен остаться хотя бы один администратор'});x.role=b.role}
    if('password' in b){if(String(b.password).length<6)return send(res,400,{error:'Пароль: не короче 6 символов'});Object.assign(x,hashPw(String(b.password)));x.ver=(x.ver||1)+1}
    save();return send(res,200,{ok:1})}}
 }
 // --- CMS ---
 if(p==='/api/organizations'&&m==='POST'){const b=await body(req),name=String(b.name||'').trim().slice(0,100);if(!name)return send(res,400,{error:'Укажите название организации'});const o={id:uid(),name,city:'',timezone:'',latitude:null,longitude:null,designProfileId:null,created:Date.now(),updated:Date.now()};db.organizations.push(o);save();return send(res,200,o)}
 if(pp[0]==='api'&&pp[1]==='organizations'&&pp[2]){const o=db.organizations.find(x=>x.id===pp[2]);if(!o)return send(res,404,{error:'Организация не найдена'});if(m==='PATCH'){const b=await body(req);if(typeof b.name==='string'&&b.name.trim())o.name=b.name.trim().slice(0,100);if('city' in b)o.city=String(b.city||'').trim().slice(0,100);if('timezone' in b)o.timezone=String(b.timezone||'').trim().slice(0,80);if('latitude' in b)o.latitude=b.latitude===''||b.latitude==null?null:(Number.isFinite(+b.latitude)?Math.max(-90,Math.min(90,+b.latitude)):o.latitude);if('longitude' in b)o.longitude=b.longitude===''||b.longitude==null?null:(Number.isFinite(+b.longitude)?Math.max(-180,Math.min(180,+b.longitude)):o.longitude);if('designProfileId' in b)o.designProfileId=db.designProfiles.some(x=>x.id===b.designProfileId)?b.designProfileId:null;o.updated=Date.now();save();return send(res,200,o)}if(m==='DELETE'){if(db.devices.some(d=>d.organizationId===o.id)||db.groups.some(g=>g.organizationId===o.id))return send(res,409,{error:'Сначала перенесите панели и группы в другую организацию'});db.organizations=db.organizations.filter(x=>x!==o);save();return send(res,200,{ok:1})}}
 if(p==='/api/settings'&&m==='PATCH'){const b=await body(req);if('defaultDesignProfileId' in b){const id=b.defaultDesignProfileId;if(!db.designProfiles.some(x=>x.id===id))return send(res,400,{error:'Выбранная основная тема не найдена'});db.settings.defaultDesignProfileId=id}save();return send(res,200,{settings:db.settings})}
 if(p==='/api/widgets'&&m==='GET')return send(res,200,{widgets:db.widgets});
 if(p==='/api/widgets'&&m==='POST'){const b=await body(req),name=String(b.name||'Новый виджет').trim().slice(0,100);if(!name)return send(res,400,{error:'Укажите название виджета'});const types=['clock','weather','rss','qr','menu','schedule','html','table'];const type=types.includes(b.type)?b.type:'html';if(type==='table'&&!db.tables.some(t=>t.id===b.config?.sourceTableId))return send(res,400,{error:'Выберите существующий источник таблицы из медиатеки'});const x={id:uid(),name,type,description:String(b.description||'').slice(0,500),config:(b.config&&typeof b.config==='object'&&!Array.isArray(b.config))?b.config:{},designProfileId:db.designProfiles.some(x=>x.id===b.designProfileId)?b.designProfileId:null,refreshMinutes:Math.max(1,Math.min(1440,Number(b.refreshMinutes)||15)),created:Date.now(),updated:Date.now()};db.widgets.push(x);save();return send(res,200,x)}
 if(pp[0]==='api'&&pp[1]==='widgets'&&pp[2]){const x=db.widgets.find(w=>w.id===pp[2]);if(!x)return send(res,404,{error:'Виджет не найден'});if(m==='PATCH'){const b=await body(req);if(typeof b.name==='string'&&b.name.trim())x.name=b.name.trim().slice(0,100);if(typeof b.description==='string')x.description=b.description.slice(0,500);if(b.config&&typeof b.config==='object'&&!Array.isArray(b.config)){if(x.type==='table'&&!db.tables.some(t=>t.id===b.config.sourceTableId))return send(res,400,{error:'Выберите существующий источник таблицы из медиатеки'});x.config=b.config}if('designProfileId' in b)x.designProfileId=db.designProfiles.some(p=>p.id===b.designProfileId)?b.designProfileId:null;if('refreshMinutes' in b)x.refreshMinutes=Math.max(1,Math.min(1440,Number(b.refreshMinutes)||15));x.updated=Date.now();save();return send(res,200,x)}if(m==='DELETE'){db.widgets=db.widgets.filter(w=>w!==x);db.playlists.forEach(l=>l.items=l.items.filter(i=>i.widgetId!==x.id));save();return send(res,200,{ok:1})}}
 if(p==='/api/design-profiles'&&m==='POST'){const b=await body(req),name=String(b.name||'Новый профиль').trim().slice(0,80)||'Новый профиль';const x={id:uid(),name,style:cleanProfileStyle(b.style),created:Date.now(),updated:Date.now()};db.designProfiles.push(x);save();return send(res,200,publicProfile(x))}
 if(pp[0]==='api'&&pp[1]==='design-profiles'&&pp[2]){const x=db.designProfiles.find(p=>p.id===pp[2]);if(!x)return send(res,404,{error:'Профиль оформления не найден'});
  if(m==='PATCH'){if(x.system)return send(res,403,{error:'Встроенную системную тему нельзя изменять. Скопируйте её для создания своей версии.'});const b=await body(req);if(typeof b.name==='string'&&b.name.trim())x.name=b.name.trim().slice(0,80);if('style' in b)x.style=cleanProfileStyle(b.style);x.updated=Date.now();save();return send(res,200,publicProfile(x))}
  if(m==='DELETE'){if(x.system)return send(res,403,{error:'Встроенную системную тему нельзя удалить.'});db.designProfiles=db.designProfiles.filter(p=>p!==x);[...db.devices,...db.groups].forEach(e=>{if(e.designProfileId===x.id)e.designProfileId=null});db.tables.forEach(t=>{if(t.designProfileId===x.id)t.designProfileId=null});save();return send(res,200,{ok:1})}}
 if(p==='/api/state'&&m==='GET')return send(res,200,{
  urls:lanUrls(),publicUrl:/^https?:\/\//i.test(String(cfg.publicUrl||''))?String(cfg.publicUrl).slice(0,200):'',settings:db.settings,designProfiles:db.designProfiles.map(publicProfile),devices:db.devices.filter(d=>d.claimed).map(d=>({...d,token:undefined,online:online(d),cfgVersion:config(d).version,screenshotAt:d.screenshotAt||null,screenshotPending:!!d.screenshotRequest})),media:db.media,widgets:db.widgets,groups:db.groups,playlists:db.playlists,broadcasts:db.broadcasts,
  tables:db.tables.map(t=>({id:t.id,name:t.name,updated:t.updated,rows:t.rows.length,head:t.rows[0]||[],preview:t.rows.slice(0,6),style:cleanStyle(t.style),designProfileId:t.designProfileId||null,interval:t.source?t.source.interval:null,source:t.source?{url:t.source.url,fetchedAt:t.source.fetchedAt,error:t.source.error}:null}))});
 if(p==='/api/devices/claim'&&m==='POST'){const b=await body(req),d=db.devices.find(x=>!x.claimed&&x.code===String(b.code).trim());
  if(!d)return send(res,404,{error:'Код не найден. Проверьте код на экране панели.'});d.claimed=true;d.name=b.name||d.name;save();return send(res,200,{ok:1})}
 if(pp[0]==='api'&&pp[1]==='devices'&&pp[2]){const i=db.devices.findIndex(x=>x.id===pp[2]);if(i<0)return send(res,404,{error:'Нет такой панели'});const d=db.devices[i];
  if(pp[3]==='screenshot'&&m==='GET'){
   const file=path.join(SHOT,d.id+'.jpg');if(!d.screenshotAt||!fs.existsSync(file))return send(res,404,{error:'Скриншот ещё не получен'});
   const stream=fs.createReadStream(file);res.writeHead(200,{'Content-Type':'image/jpeg','Cache-Control':'no-store','Content-Length':fs.statSync(file).size});res.on('close',()=>{if(!res.writableEnded)stream.destroy()});stream.on('error',err=>{log('Ошибка чтения скриншота: '+err.message);if(!res.headersSent)res.writeHead(500);if(!res.destroyed)res.destroy()});stream.pipe(res);return
  }
  if(pp[3]==='screenshot'&&m==='POST'){
   if(!online(d))return send(res,409,{error:'Панель сейчас не в сети'});
   d.screenshotRequest={id:uid(),created:Date.now(),sentAt:0};save();return send(res,200,{ok:1,commandId:d.screenshotRequest.id})
  }
  if(m==='DELETE'){const f=path.join(SHOT,d.id+'.jpg');try{fs.unlinkSync(f)}catch{}db.devices.splice(i,1);save();return send(res,200,{ok:1})}
  if(m==='PATCH'){const b=await body(req);patchEntity(d,b);
   if('rotation' in b)d.rotation=[0,90,180,270].includes(+b.rotation)?+b.rotation:0;
   if('organizationId' in b)delete d.organizationId;
   if('groupId' in b){const target=db.groups.find(g=>g.id===b.groupId);d.groupId=target?target.id:null;if(d.groupId)d.useGroup=true}
   if('useGroup' in b)d.useGroup=!!b.useGroup;save();return send(res,200,{ok:1})}}
 if(p==='/api/media'&&m==='POST'){const name=decodeURIComponent(req.headers['x-filename']||'file'),ext=path.extname(name).toLowerCase();
  if(!TYPES[ext])return send(res,400,{error:'Поддерживаются изображения, видео и табличные файлы XLSX, XLS, CSV'});
  const f=uid()+ext,filePath=path.join(MED,f),w=fs.createWriteStream(filePath);
  try{await new Promise((ok,no)=>{let settled=false;const done=(err)=>{if(settled)return;settled=true;if(err){w.destroy();no(err)}else ok()};w.once('finish',()=>done());w.once('error',done);req.once('aborted',()=>done(new Error('Загрузка прервана клиентом')));req.once('error',done);req.pipe(w)})}
  catch(err){try{fs.unlinkSync(filePath)}catch{}throw err}
  const r={id:uid(),name,type:TYPES[ext],file:f,size:fs.statSync(filePath).size,added:Date.now()};db.media.push(r);save();return send(res,200,r)}
 if(pp[0]==='api'&&pp[1]==='media'&&pp[2]&&m==='DELETE'){const r=db.media.find(x=>x.id===pp[2]);
  if(r){if(r.file)fs.unlink(path.join(MED,r.file),()=>{});if(r.type==='table'&&r.tableId){const tid=r.tableId,source=db.tables.find(t=>t.id===tid),fileId=source?.mediaFileId;if(fileId){const raw=db.media.find(x=>x.id===fileId);if(raw?.file)fs.unlink(path.join(MED,raw.file),()=>{});db.media=db.media.filter(x=>x.id!==fileId)}db.tables=db.tables.filter(t=>t.id!==tid);const removed=db.widgets.filter(w=>w.type==='table'&&w.config&&w.config.sourceTableId===tid).map(w=>w.id);db.widgets=db.widgets.filter(w=>!removed.includes(w.id));db.playlists.forEach(l=>l.items=l.items.filter(i=>!removed.includes(i.widgetId)));}db.media=db.media.filter(x=>x!==r);db.playlists.forEach(l=>l.items=l.items.filter(i=>i.mediaId!==r.id));save()}return send(res,200,{ok:1})}
 if(p==='/api/groups'&&m==='POST'){const b=await body(req),g={id:uid(),name:String(b.name||'Группа').slice(0,80),preset:null,text:null,bg:null,textColor:null,playlistId:null,playlist2Id:null,playlist3Id:null,playlist4Id:null};db.groups.push(g);save();return send(res,200,g)}
 if(pp[0]==='api'&&pp[1]==='groups'&&pp[2]){const g=db.groups.find(x=>x.id===pp[2]);if(!g)return send(res,404,{error:'Нет группы'});
  if(m==='PATCH'){patchEntity(g,await body(req));save();return send(res,200,{ok:1})}
  if(m==='DELETE'){db.groups=db.groups.filter(x=>x!==g);db.devices.forEach(d=>{if(d.groupId===g.id)d.groupId=null});save();return send(res,200,{ok:1})}}
 if(p==='/api/playlists'&&m==='POST'){const b=await body(req),l={id:uid(),name:b.name||'Плейлист',items:[]};db.playlists.push(l);save();return send(res,200,l)}
 if(pp[0]==='api'&&pp[1]==='playlists'&&pp[2]){const l=db.playlists.find(x=>x.id===pp[2]);if(!l)return send(res,404,{error:'Нет плейлиста'});
  if(m==='PUT'){const b=await body(req);l.name=b.name||l.name;l.items=(Array.isArray(b.items)?b.items:[]).filter(i=>(i.widgetId&&db.widgets.some(w=>w.id===i.widgetId))||(i.mediaId&&db.media.some(m=>m.id===i.mediaId))).map(i=>({...(i.widgetId?{widgetId:i.widgetId}:{mediaId:i.mediaId}),dur:Math.max(2,+i.dur||10)}));save();return send(res,200,{ok:1})}
  if(m==='DELETE'){
   db.playlists=db.playlists.filter(x=>x!==l);
   [...db.devices,...db.groups].forEach(d=>{if(d.playlistId===l.id)d.playlistId=null;if(d.playlist2Id===l.id)d.playlist2Id=null});
   (db.broadcasts||[]).forEach(r=>{if(r.defaultPlaylistId===l.id)r.defaultPlaylistId=null;(r.entries||[]).forEach(e=>{if(e.playlistId===l.id)e.playlistId=null})});
   save();return send(res,200,{ok:1})}}
 if(p==='/api/broadcasts'&&m==='POST'){
  const b=await body(req),defaultPlaylistId=db.playlists.some(p=>p.id===b.defaultPlaylistId)?b.defaultPlaylistId:null;
  const r={id:uid(),name:String(b.name||'Эфирное ТВ').trim().slice(0,80)||'Эфирное ТВ',enabled:true,defaultPlaylistId,entries:[]};db.broadcasts.push(r);save();return send(res,200,r)
 }
 if(pp[0]==='api'&&pp[1]==='broadcasts'&&pp[2]){const r=db.broadcasts.find(x=>x.id===pp[2]);if(!r)return send(res,404,{error:'Нет такого расписания'});
  if(m==='DELETE'){
   db.broadcasts=db.broadcasts.filter(x=>x!==r);const ref='broadcast:'+r.id;
   [...db.devices,...db.groups].forEach(d=>{if(d.playlistId===ref)d.playlistId=null;if(d.playlist2Id===ref)d.playlist2Id=null});
   save();return send(res,200,{ok:1})}
  if(m==='PUT'){
   const b=await body(req),defaultPlaylistId=db.playlists.some(p=>p.id===b.defaultPlaylistId)?b.defaultPlaylistId:null;
   const entries=(Array.isArray(b.entries)?b.entries:[]).slice(0,300).map(e=>({day:+e.day,start:String(e.start||''),end:String(e.end||''),playlistId:String(e.playlistId||'')}));
   const validTime=x=>/^([01]\d|2[0-3]):[0-5]\d$/.test(x),mins=x=>+x.slice(0,2)*60+ +x.slice(3,5);
   for(const e of entries){if(!(e.day>=1&&e.day<=7)||!validTime(e.start)||!validTime(e.end)||mins(e.end)<=mins(e.start)||!db.playlists.some(p=>p.id===e.playlistId))return send(res,400,{error:'Проверьте день, время и выбранный плейлист в эфирном расписании'});}
   for(let i=0;i<entries.length;i++)for(let j=i+1;j<entries.length;j++){const a=entries[i],c=entries[j];if(a.day===c.day&&mins(a.start)<mins(c.end)&&mins(c.start)<mins(a.end))return send(res,400,{error:'Внутри одного эфирного плейлиста есть пересекающиеся интервалы'});}
   r.name=String(b.name||r.name).trim().slice(0,80)||r.name;r.enabled=b.enabled!==false;r.defaultPlaylistId=defaultPlaylistId;r.entries=entries;
   // После сохранения старое адресное назначение отключается: этот эфирный плейлист теперь переиспользуемый.
   r.deviceId=null;r.groupId=null;save();return send(res,200,{ok:1})
  }
 }
 if(p==='/api/tables/import'&&m==='POST'){const b=await body(req),raw=db.media.find(x=>x.id===b.mediaFileId&&x.type==='table-file'&&x.file);if(!raw)return send(res,404,{error:'Исходный файл таблицы не найден'});if(path.extname(raw.name).toLowerCase()!=='.xlsx')return send(res,400,{error:'Серверный импорт поддерживает XLSX. Для XLS сохраните файл как XLSX или CSV.'});const rows=parseXlsx(fs.readFileSync(path.join(MED,raw.file)));if(rows.length>20000||Math.max(...rows.map(r=>r.length))>200)return send(res,400,{error:'Таблица слишком большая: максимум 20 000 строк и 200 столбцов'});const name=String(b.name||raw.name.replace(/\.[^.]+$/,'')||'Таблица').slice(0,80),t={id:uid(),name,rows,style:cleanStyle(null),updated:Date.now(),mediaFileId:raw.id};db.tables.push(t);db.media.push({id:uid(),name,type:'table',tableId:t.id,sourceType:'file',fileId:raw.id,added:Date.now(),size:0});save();return send(res,200,{id:t.id,rows:rows.length})}
 if(p==='/api/tables'&&m==='POST'){const b=await body(req);if(!Array.isArray(b.rows)||!b.rows.length)return send(res,400,{error:'Пустая таблица'});
  const t={id:uid(),name:b.name||'Таблица',rows:b.rows,style:cleanStyle(null),updated:Date.now(),mediaFileId:db.media.some(x=>x.id===b.mediaFileId&&x.type==='table-file')?b.mediaFileId:null};db.tables.push(t);const asset={id:uid(),name:t.name,type:'table',tableId:t.id,sourceType:t.mediaFileId?'file':'data',fileId:t.mediaFileId||null,added:Date.now(),size:0};db.media.push(asset);save();return send(res,200,{id:t.id,mediaId:asset.id})}
 if(p==='/api/tables/online'&&m==='POST'){const b=await body(req);const t={id:uid(),name:String(b.name||'Онлайн-таблица').slice(0,80),rows:[],style:cleanStyle(null),updated:Date.now(),
  source:{type:'google',url:String(b.url||'').trim(),interval:[5,15,30,60].includes(+b.interval)?+b.interval:15}};
  t.rows=await fetchSheet(t.source.url);t.source.fetchedAt=Date.now();t.source.error=null;db.tables.push(t);const asset={id:uid(),name:t.name,type:'table',tableId:t.id,sourceType:'online',url:t.source.url,added:Date.now(),size:0};db.media.push(asset);save();return send(res,200,{id:t.id,mediaId:asset.id})}
 if(p==='/api/streams'&&m==='POST'){const b=await body(req),st=parseStream(b.url);
  const rec={id:uid(),name:String(b.name||'').trim().slice(0,80)||({youtube:'YouTube',rutube:'RuTube',vk:'VK Видео'}[st.provider]+' '+st.id),type:'stream',provider:st.provider,embed:st.embed,src:String(b.url).slice(0,500),size:0,added:Date.now()};
  db.media.push(rec);save();return send(res,200,{...rec,warn:st.warn||null})}
 if(pp[0]==='api'&&pp[1]==='tables'&&pp[2]&&(m==='PATCH'||(m==='POST'&&pp[3]==='refresh'))){const t=db.tables.find(x=>x.id===pp[2]);if(!t)return send(res,404,{error:'Нет такой таблицы'});
  if(m==='POST'){await refreshTable(t);return send(res,200,{ok:1,error:t.source&&t.source.error||null})}
  const b=await body(req);if(typeof b.name==='string'&&b.name.trim()){t.name=b.name.trim().slice(0,80);db.media.filter(x=>x.type==='table'&&x.tableId===t.id).forEach(x=>x.name=t.name)}if('style' in b)t.style=cleanStyle(b.style);if('designProfileId' in b)t.designProfileId=db.designProfiles.some(p=>p.id===b.designProfileId)?b.designProfileId:null;
  if(t.source&&[5,15,30,60].includes(+b.interval))t.source.interval=+b.interval;save();return send(res,200,{ok:1})}
 if(pp[0]==='api'&&pp[1]==='tables'&&pp[2]&&m==='DELETE'){const source=db.tables.find(x=>x.id===pp[2]),fileId=source?.mediaFileId;if(fileId){const raw=db.media.find(x=>x.id===fileId);if(raw?.file)fs.unlink(path.join(MED,raw.file),()=>{});db.media=db.media.filter(x=>x.id!==fileId)}db.playlists.forEach(l=>l.items=l.items.filter(i=>i.tableId!==pp[2]&&!(i.widgetId&&db.widgets.some(w=>w.id===i.widgetId&&w.type==='table'&&w.config?.sourceTableId===pp[2]))));db.widgets=db.widgets.filter(w=>!(w.type==='table'&&w.config&&w.config.sourceTableId===pp[2]));db.media=db.media.filter(x=>!(x.type==='table'&&x.tableId===pp[2]));db.tables=db.tables.filter(x=>x.id!==pp[2]);[...db.devices,...db.groups].forEach(d=>{if(d.tableId===pp[2])d.tableId=null;if(d.table2Id===pp[2])d.table2Id=null});save();return send(res,200,{ok:1})}
 send(res,404,{error:'Не найдено'});
}catch(e){send(res,500,{error:e.message})}});
srv.on('error',e=>{log('Ошибка запуска: '+(e.code==='EADDRINUSE'?'порт '+PORT+' занят другой программой':e.message));process.exit(1)});
srv.listen(PORT,'0.0.0.0',()=>{
 log('Geckotouch CMS запущен. CMS: http://localhost:'+PORT+'  Данные: '+DIR);
 if(!db.users.length)log('Ключ первичной настройки (нужен, если открываете CMS не с этого компьютера): '+SETUP_KEY);
 Object.values(os.networkInterfaces()).flat().filter(a=>a.family==='IPv4'&&!a.internal).forEach(a=>log('Адрес для панелей в сети: http://'+a.address+':'+PORT+'/player'))});
