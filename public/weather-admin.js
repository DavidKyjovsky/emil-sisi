export function weatherAdmin(api){
 const $=id=>document.getElementById(id),form=$('weather-settings-form');let generation=0;
 async function refresh(){const p=await api('/api/weather-settings');$('weather-current').textContent='Nastavené místo: '+[p.name,p.region,p.country].filter(Boolean).join(' · ');}
 form.onsubmit=async event=>{
  event.preventDefault();const v=++generation,button=form.querySelector('button'),list=$('weather-places');button.disabled=true;list.replaceChildren();$('weather-admin-status').textContent='Hledám obec…';
  try{
   const {places}=await api('/api/weather-search?query='+encodeURIComponent(form.elements.query.value));if(v!==generation)return;
   $('weather-admin-status').textContent=places.length?'Vyberte správné místo:':'Žádné místo nenalezeno. Zkuste název obce nebo přidejte stát.';
   for(const place of places){const b=document.createElement('button');b.type='button';b.className='admin-button admin-secondary';b.textContent=[place.name,place.region,place.country].filter(Boolean).join(' · ');
    b.onclick=async()=>{const current=++generation;list.querySelectorAll('button').forEach(x=>x.disabled=true);try{await api('/api/weather-settings',place);await refresh();if(current===generation){list.replaceChildren();$('weather-admin-status').textContent='Místo uloženo. Počasí na Raspberry se aktualizuje.';}}catch(e){$('weather-admin-status').textContent=e.message;list.querySelectorAll('button').forEach(x=>x.disabled=false);}};list.append(b);}
  }catch(e){if(v===generation)$('weather-admin-status').textContent=e.message;}finally{button.disabled=false;}
 };
 return {refresh};
}
