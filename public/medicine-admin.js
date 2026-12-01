const el=(tag,text)=>{const n=document.createElement(tag);n.textContent=text;return n;};
export function medicineAdmin(api){
 const $=id=>document.getElementById(id),form=$('medicine-form');
 async function refresh(){
  const data=await api('/api/medicine-settings');const list=$('medicine-settings-list');list.replaceChildren();
  for(const m of data.medicines){
   const row=el('section','');row.className='admin-panel';row.append(el('strong',m.name+' · '+m.dose),el('p',m.times.join(', ')+(m.enabled?'':' · Pozastaveno')));
   const edit=el('button','Upravit');edit.type='button';edit.className='admin-button admin-secondary';edit.onclick=()=>{form.elements.id.value=m.id;form.elements.name.value=m.name;form.elements.dose.value=m.dose;form.elements.times.value=m.times.join(', ');form.elements.enabled.checked=m.enabled;form.scrollIntoView({behavior:'smooth'});};row.append(edit);list.append(row);
  }
  const history=$('medicine-history');history.replaceChildren();
  if(!data.history.length)history.append(el('p','Zatím bez záznamů.'));
  for(const d of data.history){const row=el('p',`${d.date} ${d.time} · ${d.name} · ${d.dose} — `+(d.confirmed?'uživatelka potvrdila '+new Date(d.confirmed).toLocaleString('cs-CZ',{timeZone:'Europe/Prague'})+' ('+(d.source==='voice'?'hlasem':'dotykem')+')':d.due?'Užití nepotvrzené':'Naplánováno'));history.append(row);}
 }
 form.onsubmit=async e=>{e.preventDefault();const button=form.querySelector('[type=submit]');button.disabled=true;try{await api('/api/medicine-settings',{id:form.elements.id.value,name:form.elements.name.value,dose:form.elements.dose.value,times:form.elements.times.value.split(/[,;\s]+/).filter(Boolean),enabled:form.elements.enabled.checked});form.reset();form.elements.id.value='';$('medicine-save-status').textContent='Rozvrh uložen.';await refresh();}catch(e){$('medicine-save-status').textContent=e.message;}finally{button.disabled=false;}};
 $('medicine-new').onclick=()=>{form.reset();form.elements.id.value='';};
 setInterval(()=>refresh().catch(()=>{}),30000);return {refresh};
}
