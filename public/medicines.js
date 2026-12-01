const el=(tag,text,cls)=>{const n=document.createElement(tag);n.textContent=text;if(cls)n.className=cls;return n;};
export function medicineScreen({api,beforeOpen,toast}){
 const $=id=>document.getElementById(id),dialog=$('medicines-dialog');let version=0;
 async function refresh(){
  const v=++version,data=await api('/api/medicines');if(v!==version)return;
  $('medicines-open').classList.toggle('notice-pending',!!data.pending.length);
  $('medicines-next').textContent=data.pending.length?`${data.pending.length} × čeká na potvrzení`:data.configured?'Přehled dnešního užití':'Zatím bez rozvrhu';
  if(!dialog.open)return;
  const list=$('medicines-list');list.replaceChildren();
  if(!data.entries.length)list.append(el('p','Zatím tu nejsou žádné léky. Rozvrh může Rodina vyplnit ve správě.'));
  for(const d of data.entries){
   const row=el('section','','medicine-row');row.dataset.status=d.status;
   row.append(el('h3',d.name),el('p',d.dose),el('p',(d.date===data.today?'Dnes':d.date)+' · '+d.time));
   if(d.confirmed)row.append(el('strong','Užití potvrzeno v '+new Date(d.confirmed).toLocaleTimeString('cs-CZ',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Prague'})));
   else if(d.due){
    if(d.overdue)row.append(el('p','Starší záznam bez potvrzení. Není to pokyn vzít si další dávku.'));
    const button=el('button','Tento lék už jsem si vzala','home-button');
    button.onclick=async()=>{button.disabled=true;try{const r=await api('/api/medicines/confirm',{ids:[d.id]});toast(r.message);await refresh();}catch(e){toast(e.message);button.disabled=false;}};
    row.append(button);
   }else row.append(el('span','Naplánováno'));
   list.append(row);
  }
 }
 async function open(){beforeOpen();dialog.showModal();try{await refresh();return true;}catch(e){toast(e.message);return false;}}
 function close(){if(dialog.open)dialog.close();version++;}
 async function setView({action,id}){
  const ok=action==='show'?await open():(close(),true);
  await new Promise(r=>requestAnimationFrame(r));
  await api('/api/medicines/seen',{id,displayed:ok&&!document.hidden&&dialog.open===(action==='show')});
 }
 $('medicines-open').onclick=open;$('medicine-notice-open').onclick=open;$('medicines-close').onclick=close;
 setInterval(()=>refresh().catch(()=>{}),10000);
 return {refresh,setView};
}
