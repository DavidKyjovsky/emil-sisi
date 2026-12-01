const defaultPlace={name:'Praha',region:'Hlavní město Praha',country:'Česko',latitude:50.0755,longitude:14.4378,timezone:'Europe/Prague'};
const day=(now,zone)=>new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
const key=p=>JSON.stringify(p);
export function weatherCondition(code){
 if(code===0)return {symbol:'☀',label:'Jasno'};
 if([1,2].includes(code))return {symbol:'⛅',label:'Polojasno'};
 if(code===3)return {symbol:'☁',label:'Zataženo'};
 if([45,48].includes(code))return {symbol:'☁',label:'Mlha'};
 if([51,53,55,56,57].includes(code))return {symbol:'🌧',label:'Mrholení'};
 if([61,63,65,66,67,80,81,82].includes(code))return {symbol:'🌧',label:'Déšť'};
 if([71,73,75,77,85,86].includes(code))return {symbol:'❄',label:'Sněžení'};
 if([95,96,99].includes(code))return {symbol:'⛈',label:'Bouřky'};
 return {symbol:'—',label:'Neznámé počasí'};
}
function place(input){
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Vyberte místo z výsledků hledání.');
 const result={};for(const field of ['name','region','country','timezone']){
  if(typeof input[field]!=='string'||input[field].length>120||((field==='name'||field==='timezone')&&!input[field].trim()))throw Error('Neplatné místo.');
  result[field]=input[field].trim();
 }
 for(const [field,limit] of [['latitude',90],['longitude',180]]){if(!Number.isFinite(input[field])||Math.abs(input[field])>limit)throw Error('Neplatné souřadnice.');result[field]=input[field];}
 try{day(Date.now(),result.timezone);}catch{throw Error('Neplatné časové pásmo místa.');}
 return result;
}
export class Weather {
 constructor(store,fetcher=fetch,now=Date.now){
  Object.assign(this,{store,fetcher,now});this.pending=new Map();this.failures=new Map();this.controllers=new Set();
  store.db.exec('CREATE TABLE IF NOT EXISTS weather_settings(id INTEGER PRIMARY KEY CHECK(id=1), place TEXT NOT NULL); CREATE TABLE IF NOT EXISTS weather_cache(id INTEGER PRIMARY KEY CHECK(id=1), place TEXT NOT NULL, fetched INTEGER NOT NULL, data TEXT NOT NULL)');
 }
 location(){const row=this.store.db.prepare('SELECT place FROM weather_settings WHERE id=1').get();return row?JSON.parse(row.place):{...defaultPlace};}
 save(input){const p=place(input);this.store.db.prepare('INSERT INTO weather_settings VALUES(1,?) ON CONFLICT(id) DO UPDATE SET place=excluded.place').run(JSON.stringify(p));return p;}
 async json(url){
  const controller=new AbortController();this.controllers.add(controller);
  try{const response=await this.fetcher(url,{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10000)]),redirect:'error'});if(!response.ok)throw Error('Počasí teď není dostupné.');return await response.json();}
  finally{this.controllers.delete(controller);}
 }
 async search(query){
  if(typeof query!=='string'||query.trim().length<2||query.length>120)throw Error('Zadejte alespoň dva znaky názvu obce.');
  const url=new URL('https://geocoding-api.open-meteo.com/v1/search');url.search=new URLSearchParams({name:query.trim(),count:'8',language:'cs',format:'json'});
  const data=await this.json(url);
  return (data.results||[]).map(r=>{try{return place({name:r.name,region:r.admin1||'',country:r.country||'',latitude:r.latitude,longitude:r.longitude,timezone:r.timezone});}catch{return null;}}).filter(Boolean);
 }
 async forecast(){
  const p=this.location(),k=key(p),now=this.now(),today=day(now,p.timezone);
  const cached=this.store.db.prepare('SELECT * FROM weather_cache WHERE id=1 AND place=?').get(k);
  const usable=cached&&now-cached.fetched>=0&&now-cached.fetched<6*3600000&&JSON.parse(cached.data).days[0]?.date===today;
  if(usable&&now-cached.fetched<30*60000)return {...JSON.parse(cached.data),stale:false};
  if(this.pending.has(k))return this.pending.get(k);
  const fallback=()=>usable?{...JSON.parse(cached.data),stale:true}:{ok:false,location:p,days:[],message:'Předpověď se teď nepodařilo načíst.'};
  if((this.failures.get(k)||0)>now)return fallback();
  const operation=(async()=>{
   try{
    const url=new URL('https://api.open-meteo.com/v1/forecast');url.search=new URLSearchParams({latitude:String(p.latitude),longitude:String(p.longitude),timezone:p.timezone,forecast_days:'3',daily:'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,wind_speed_10m_max',temperature_unit:'celsius',wind_speed_unit:'kmh',precipitation_unit:'mm'});
    const data=await this.json(url),d=data.daily;
    const days=(d?.time||[]).map((date,i)=>({date,min:d.temperature_2m_min?.[i],max:d.temperature_2m_max?.[i],code:d.weather_code?.[i],rainChance:d.precipitation_probability_max?.[i]??null,rain:d.precipitation_sum?.[i]??null,wind:d.wind_speed_10m_max?.[i]??null,...weatherCondition(d.weather_code?.[i])}));
    if(days[0]?.date!==today||!days.length||days.some(d=>!Number.isFinite(d.min)||!Number.isFinite(d.max)||d.min>d.max||!Number.isInteger(d.code)))throw Error('Neúplná předpověď.');
    const result={ok:true,location:p,days,fetchedAt:new Date(this.now()).toISOString(),stale:false,source:'https://open-meteo.com/'};
    if(key(this.location())===k)this.store.db.prepare('INSERT INTO weather_cache VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET place=excluded.place,fetched=excluded.fetched,data=excluded.data').run(k,this.now(),JSON.stringify(result));
    this.failures.delete(k);return result;
   }catch{this.failures.set(k,this.now()+60000);return fallback();}
  })().finally(()=>this.pending.delete(k));this.pending.set(k,operation);return operation;
 }
 async close(){for(const c of this.controllers)c.abort();await Promise.allSettled(this.pending.values());}
}
