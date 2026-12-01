const el=(tag,text,cls)=>{const node=document.createElement(tag);node.textContent=text;if(cls)node.className=cls;return node;};
const dateLabel=date=>new Intl.DateTimeFormat('cs-CZ',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(date));
export function calendarAdmin(api){
 const $=id=>document.getElementById(id),form=$('calendar-admin-form'),fields=form.elements;
 let selected=null,data=null,loading=false;
 function constraints(){
  const reminder=fields.kind.value==='reminder';
  if(reminder){fields.repeat.value='once';fields.notice.value='auto';}
  fields.repeat.disabled=reminder;fields.notice.disabled=reminder;fields.time.required=reminder;
  const annual=fields.repeat.value==='yearly',custom=fields.notice.value==='custom';
  $('calendar-year-note').hidden=!annual;
  $('calendar-custom-date').hidden=!custom||annual;$('calendar-custom-time').hidden=!custom||!annual;
  fields.noticeDate.required=custom&&!annual;fields.noticeTime.required=custom&&annual;
  $('calendar-notice-note').textContent=reminder?'Připomínka zazní v zadaný čas.':custom?(annual?'Každý rok v den události.':'Zadejte přesné datum a čas upozornění.'):fields.notice.value==='none'?'Událost bude v kalendáři bez upozornění.':'Automaticky: 30 minut před událostí, u celodenní v 9:00.';
 }
 function open(entry=null){
  selected=entry;form.reset();form.hidden=false;
  $('calendar-admin-heading').textContent=entry?'Upravit událost':'Nová událost';$('calendar-form-status').textContent='';
  for(const key of ['title','location','date','time','kind','repeat'])fields[key].value=entry?.[key]??({date:data?.today||'',kind:'event',repeat:'once'}[key]||'');
  fields.notice.value=entry&& !['auto','none'].includes(entry.remindAt)?'custom':entry?.remindAt||'auto';
  if(fields.notice.value==='custom')fields[entry.repeat==='yearly'?'noticeTime':'noticeDate'].value=entry.remindAt;
  constraints();form.scrollIntoView({behavior:'smooth',block:'nearest'});fields.title.focus({preventScroll:true});
 }
 function render(){
  if(!data)return;
  const list=$('calendar-admin-list');list.replaceChildren();
  const entries=data.entries.filter(e=>$('calendar-show-past').checked||e.repeat==='yearly'||e.date>=data.today)
   .sort((a,b)=>(a.nextDate||a.date).localeCompare(b.nextDate||b.date)||a.time.localeCompare(b.time)||a.title.localeCompare(b.title,'cs'));
  if(!entries.length)list.append(el('p','Žádné události v tomto přehledu.'));
  for(const entry of entries){
   const row=el('article','','calendar-admin-entry');row.append(el('h3',entry.title));
   row.append(el('p',[dateLabel(entry.nextDate||entry.date),entry.time||'Celý den',entry.repeat==='yearly'?'Každý rok':'',entry.kind==='reminder'?'Připomínka':''].filter(Boolean).join(' · ')));
   if(entry.location)row.append(el('p',entry.location));
   const notice=entry.remindAt==='none'?'Bez upozornění':entry.remindAt==='auto'?(entry.kind==='reminder'?'Upozornění v čase připomínky':'Automatické upozornění'):'Upozornění: '+(entry.repeat==='yearly'?entry.remindAt:dateLabel(entry.remindAt.slice(0,10))+' '+entry.remindAt.slice(11));
   row.append(el('p',notice));
   const buttons=el('div','','admin-buttons'),edit=el('button','Upravit','admin-button'),cancel=el('button','Zrušit událost','admin-button admin-secondary');edit.type=cancel.type='button';
   edit.onclick=()=>open(entry);
   cancel.onclick=async()=>{
    if(!confirm('Zrušit „'+entry.title+'“'+(entry.repeat==='yearly'?' včetně všech dalších ročníků':'')+'?'))return;
    cancel.disabled=true;
    try{await api('/api/calendar-settings',{action:'cancel',entry:{id:entry.id},version:entry.version});if(selected?.id===entry.id){selected=null;form.hidden=true;}$('calendar-admin-status').textContent='Událost byla zrušena.';await refresh();}
    catch(e){$('calendar-admin-status').textContent=e.message;cancel.disabled=false;}
   };
   buttons.append(edit,cancel);row.append(buttons);list.append(row);
  }
 }
 async function refresh(){
  if(loading)return;loading=true;$('calendar-admin-refresh').disabled=true;
  try{data=await api('/api/calendar-settings');render();}
  catch(e){$('calendar-admin-status').textContent=e.message;throw e;}
  finally{loading=false;$('calendar-admin-refresh').disabled=false;}
 }
 form.onsubmit=async event=>{
  event.preventDefault();const button=form.querySelector('[type=submit]');button.disabled=true;
  try{
   const entry=Object.fromEntries(['title','location','date','time','kind','repeat'].map(k=>[k,fields[k].value]));entry.id=selected?.id||'';
   entry.remindAt=fields.notice.value==='custom'?fields[entry.repeat==='yearly'?'noticeTime':'noticeDate'].value:fields.notice.value;
   await api('/api/calendar-settings',{action:'save',entry,version:selected?.version||''});
   form.hidden=true;selected=null;$('calendar-admin-status').textContent='Kalendář byl uložen.';await refresh();
  }catch(e){$('calendar-form-status').textContent=e.message;}
  finally{button.disabled=false;}
 };
 for(const key of ['kind','repeat','notice'])fields[key].onchange=constraints;
 $('calendar-admin-new').onclick=()=>open();$('calendar-admin-close').onclick=()=>{form.hidden=true;selected=null;};
 $('calendar-admin-refresh').onclick=()=>refresh().catch(()=>{});$('calendar-show-past').onchange=render;
 // Update the list after voice edits without overwriting a form being edited by Rodina.
 const events=new EventSource('/api/events');events.addEventListener('calendar-updated',()=>refresh().catch(()=>{}));
 window.addEventListener('pagehide',()=>events.close(),{once:true});
 return {refresh};
}
