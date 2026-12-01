export function emergencyScreen({api,prepare,toast}){
 const $=id=>document.getElementById(id),dialog=$('emergency-dialog');let state=null,starting=false;
 const names={david:'Rodina',honza:'Druhý kontakt',third:'Další kontakt'};
 function render(){
  if(!state)return;
  $('emergency-status').textContent=state.status==='countdown'?'Za '+Math.max(0,Math.ceil((state.deadline-Date.now())/1000))+' sekund zavolám pomoc.':state.message;
  $('emergency-cancel').hidden=!state.active;$('emergency-close').hidden=!!state.active;
  const results=$('emergency-results');results.replaceChildren();
  for(const result of state.results){const p=document.createElement('p');p.textContent=names[result.contact]+(result.attempt===2?' · druhý pokus':'')+': '+result.message;results.append(p);}
 }
 function update(next){state=next;if(!state)return;if((state.active||state.status==='interrupted')&&!dialog.open)dialog.showModal();render();}
 async function cancel(){try{update(await api('/api/emergency/cancel',{}));}catch(e){toast(e.message);}}
 $('emergency-open').onclick=async()=>{
  if(starting)return;starting=true;
  try{
   await prepare();
   $('emergency-status').textContent='Připravuji volání…';if(!dialog.open)dialog.showModal();
   update(await api('/api/emergency/start',{}));
  }catch(e){$('emergency-status').textContent=e.message;$('emergency-close').hidden=false;$('emergency-cancel').hidden=true;}
  finally{starting=false;}
 };
 $('emergency-cancel').onclick=cancel;$('emergency-close').onclick=()=>dialog.close();
 dialog.oncancel=e=>{if(state?.active){e.preventDefault();cancel();}};
 setInterval(()=>{if(state?.active)render();},200);
 return {update,get busy(){return starting||!!state?.active;}};
}
