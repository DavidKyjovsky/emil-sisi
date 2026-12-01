const el=(tag,text,cls)=>{const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;return e;};
const range=d=>`${Math.round(d.min)}–${Math.round(d.max)} °C`;
function icon(code){
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 32 32');svg.setAttribute('aria-hidden','true');svg.classList.add('weather-icon');
 const sun='<circle cx="16" cy="15" r="6"/><path d="M16 2v4m0 18v4M3 15h4m18 0h4M7 6l3 3m12 12l3 3M7 24l3-3M22 9l3-3"/>';
 const cloud='<path d="M8 23a6 6 0 010-12 8 8 0 0115 1 5.5 5.5 0 010 11Z"/>';
 let shape=code===0?sun:[1,2].includes(code)?'<circle cx="10" cy="9" r="6"/>'+cloud:cloud;
 if([51,53,55,56,57,61,63,65,66,67,80,81,82].includes(code))shape+='<path d="m10 26-2 4m9-4-2 4m9-4-2 4"/>';
 if([71,73,75,77,85,86].includes(code))shape+='<path d="M10 25v6m-3-3h6m9-3v6m-3-3h6"/>';
 if([95,96,99].includes(code))shape+='<path d="m17 22-4 5h5l-4 5"/>';
 if([45,48].includes(code))shape+='<path d="M5 27h22M8 31h16"/>';
 svg.innerHTML='<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'+shape+'</g>';return svg;
}
export function weatherScreen({api,beforeOpen}){
 const $=id=>document.getElementById(id),dialog=$('weather-dialog');let version=0,last=null;
 function render(data){
  last=data;$('weather-location').textContent=data.location.name;$('weather-location').title=data.location.name;
  const d=data.ok?data.days[0]:null;
  $('weather-summary').textContent=d?(data.stale?'≈ ':'')+range(d):'— °C';$('weather-symbol').replaceChildren(d?icon(d.code):document.createTextNode('—'));
  $('weather-button').setAttribute('aria-label',`Počasí, ${data.location.name}, ${d?range(d)+', '+d.label+(data.stale?', starší předpověď':''):'předpověď není dostupná'}`);
  if(!dialog.open)return;
  $('weather-title').textContent='Počasí · '+data.location.name;
  const content=$('weather-details');content.replaceChildren();
  if(!d){content.append(el('p',data.message||'Předpověď se teď nepodařilo načíst.'));return;}
  if(data.stale)content.append(el('p','Starší předpověď – aktualizace se zatím nepodařila.'));
  data.days.forEach((d,i)=>{
   const section=el('section','','weather-day'),label=i===0?'Dnes':i===1?'Zítra':new Date(d.date).toLocaleDateString('cs-CZ',{weekday:'long',day:'numeric',month:'long',timeZone:'UTC'});
   const heading=el('h3',label+' · ');heading.append(icon(d.code),document.createTextNode(' '+range(d)));section.append(heading,el('p',d.label));
   section.append(el('p',[Number.isFinite(d.rainChance)?`Pravděpodobnost srážek ${d.rainChance} %`:null,Number.isFinite(d.rain)?`Srážky ${d.rain} mm`:null,Number.isFinite(d.wind)?`Vítr až ${Math.round(d.wind)} km/h`:null].filter(Boolean).join(' · ')));
   content.append(section);
  });
  content.append(el('p','Denní minimum a maximum. Aktualizováno '+new Date(data.fetchedAt).toLocaleTimeString('cs-CZ',{hour:'2-digit',minute:'2-digit'})+'. Zdroj: Open-Meteo.','weather-source'));
 }
 async function refresh(){const v=++version;try{const data=await api('/api/weather');if(v===version)render(data);}catch{if(v===version){$('weather-summary').textContent='— °C';$('weather-symbol').textContent='—';if(dialog.open)$('weather-details').replaceChildren(el('p','Předpověď se teď nepodařilo načíst.'));}}}
 $('weather-button').onclick=()=>{beforeOpen();dialog.showModal();if(last)render(last);else $('weather-details').replaceChildren(el('p','Načítám předpověď…'));refresh();};
 $('weather-close').onclick=()=>dialog.close();setInterval(refresh,60000);
 return {refresh,changed:()=>{version++;last=null;$('weather-summary').textContent='…';$('weather-symbol').textContent='—';refresh();}};
}
