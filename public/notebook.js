const el=(tag,text,cls)=>{const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;return e;};
const date=at=>new Intl.DateTimeFormat('cs-CZ',{day:'numeric',month:'long',year:'numeric',timeZone:'Europe/Prague'}).format(new Date(at));
export function notebookScreen({api,beforeOpen,voice,toast}){
 const $=id=>document.getElementById(id),dialog=$('notebook-dialog'),list=$('notebook-list');
 let selected='',query='',archived=false,offset=0,nextOffset=null,version=0;
 const deletion=$('notebook-delete-dialog');let pendingDelete=null,deleting=false;
 async function refresh(){
  const v=++version;const data=await api('/api/notebook?'+new URLSearchParams({query,archived:String(archived),offset:String(offset)}));
  if(v!==version)return;
  $('notebook-count').textContent=(!query&&!archived)?(data.total?data.total+' '+(data.total===1?'poznámka':data.total<5?'poznámky':'poznámek'):'Vaše poznámky'):'Vaše poznámky';
  if(!dialog.open)return;
  $('notebook-all').hidden=!selected&&!query;
  $('notebook-archived').hidden=!!selected;
  $('notebook-archived').textContent=archived?'Běžné poznámky':'Odložené poznámky';
  list.replaceChildren();nextOffset=data.nextOffset;$('notebook-more').hidden=!!selected||nextOffset===null;$('notebook-prev').hidden=!!selected||offset===0;
  if(selected){
   const n=await api('/api/notebook?id='+encodeURIComponent(selected));if(v!==version||!dialog.open)return;
   if(!n.note){selected='';await api('/api/notebook/focus',{mode:'browse'});return refresh();}
   const note=n.note,row=el('article','','notebook-note');
   row.append(el('h3',note.title),el('p',date(note.updated)+(note.archived?' · Odložená poznámka':''),'notebook-date'));
   const actions=el('div','','notebook-actions');
   for(const [label,mode] of [['Přečíst nahlas','read'],['Upravit hlasem','edit']]){
    const b=el('button',label,'home-button');b.onclick=()=>voice(mode,note.id).catch(e=>toast(e.message));actions.append(b);
   }
   const remove=el('button','Smazat poznámku','home-button delete-button');remove.onclick=()=>{
    if(deleting)return;pendingDelete={id:note.id,version:note.version};$('notebook-delete-name').textContent=note.title;
    $('notebook-delete-error').textContent='';deletion.showModal();$('notebook-delete-no').focus();
   };actions.append(remove);
   row.append(actions,el('p',note.text,'notebook-text'));list.append(row);
  }else{
   if(query)list.append(el('p','Hledání: '+query,'notebook-date'));
   if(!data.entries.length)list.append(el('p',query?'Takovou poznámku tu nemám.':archived?'Žádné odložené poznámky.':'Zatím je tu prázdno. Řekněte například: „Hej Emile, dej do zápisníku, že se mi líbila lampa v Ikee.“'));
   for(const n of data.entries){
    const b=el('button','','notebook-card');b.append(el('strong',n.title),el('span',date(n.updated),'notebook-date'),el('span',n.text.length>180?n.text.slice(0,180)+'…':n.text));
    b.onclick=()=>open({noteId:n.id}).catch(e=>toast(e.message));list.append(b);
   }
  }
 }
 async function open({noteId='',search='',showArchived=false}={}){
  beforeOpen();selected=noteId;query=search;archived=showArchived;offset=0;
  const v=++version;if(!dialog.open)dialog.showModal();list.replaceChildren(el('p','Načítám zápisník…'));
  await api('/api/notebook/focus',{mode:noteId?'read':'browse',id:noteId});
  if(v!==version||!dialog.open)return false;
  await refresh();return dialog.open;
 }
 function close(){if(deletion.open)deletion.close();if(dialog.open)dialog.close();version++;}
 async function setView({action,id,noteId='',query='',archived=false,confirmation=''}){
  let ok=false;
  try{
   ok=action==='close'?(close(),true):await open({noteId,search:query,showArchived:archived});
   if(ok&&action==='delete'){
    const {note}=await api('/api/notebook?id='+encodeURIComponent(noteId));
    if(!note)throw Error('Poznámka už není dostupná.');
    pendingDelete={id:note.id,version:note.version,confirmation};$('notebook-delete-name').textContent=note.title;
    $('notebook-delete-error').textContent='';deletion.showModal();$('notebook-delete-no').focus();
   }
  }
  catch(e){toast(e.message);}
  if(location.port==='4320')return;
  await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  await api('/api/notebook/seen',{id,displayed:ok&&!document.hidden&&dialog.open===(action!=='close')&&(action!=='delete'||deletion.open)});
 }
 $('notebook-delete-no').onclick=()=>{if(!deleting)deletion.close();};
 deletion.addEventListener('cancel',event=>{if(deleting)event.preventDefault();});
 deletion.addEventListener('close',()=>{if(!deletion.open){const token=pendingDelete?.confirmation;pendingDelete=null;if(token)api('/api/notebook/delete-cancel',{token}).catch(()=>{});}});
 $('notebook-delete-yes').onclick=async()=>{
  if(!pendingDelete||deleting)return;const target={...pendingDelete};deleting=true;
  $('notebook-delete-yes').disabled=true;$('notebook-delete-no').disabled=true;$('notebook-delete-error').textContent='';
  try{
   await api('/api/notebook/delete',{...target,confirmed:true});
   if(deletion.open)deletion.close();pendingDelete=null;
   if(dialog.open&&selected===target.id)await open();
   else await refresh();
   toast('Poznámka smazána.');
  }catch(error){$('notebook-delete-error').textContent=error.message;}
  finally{deleting=false;$('notebook-delete-yes').disabled=false;$('notebook-delete-no').disabled=false;}
 };
 $('notebook-open').onclick=()=>open().catch(e=>toast(e.message));$('notebook-close').onclick=close;
 $('notebook-all').onclick=()=>open().catch(e=>toast(e.message));
 $('notebook-archived').onclick=()=>open({showArchived:!archived}).catch(e=>toast(e.message));
 $('notebook-dictate').onclick=()=>voice('create','').catch(e=>toast(e.message));
 $('notebook-more').onclick=()=>{if(nextOffset!==null){offset=nextOffset;refresh().catch(e=>toast(e.message));}};
 $('notebook-prev').onclick=()=>{offset=Math.max(0,offset-40);refresh().catch(e=>toast(e.message));};
 function resetIntent(){return api('/api/notebook/focus',{mode:dialog.open&&selected?'read':'browse',id:dialog.open?selected:''}).catch(()=>{});}
 dialog.addEventListener('close',()=>{if(!dialog.open){version++;if(deletion.open)deletion.close();resetIntent();}});
 function deletionClosed(){if(!pendingDelete?.confirmation)return;pendingDelete=null;if(deletion.open)deletion.close();refresh().catch(()=>{});}
 return {refresh,setView,open,close,resetIntent,deletionClosed};
}
