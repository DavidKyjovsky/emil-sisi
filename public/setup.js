export function setupWizard(api){
 const $=id=>document.getElementById(id);let busy=false;
 async function refresh(){
  const state=await api('/api/setup');
  for(const [id,ok] of [['ai',state.aiKey],['person',state.person],['wake',state.wake.status==='listening'],['telegram',state.telegram],['phone',state.phone.registered]])$('setup-'+id).textContent=ok?'Nastaveno':'Zatím nenastaveno';
  $('setup-progress').textContent=state.configured?'Základní nastavení je označené jako dokončené.':'Projděte postupně kroky níže. Volitelné služby můžete vynechat.';
  return state;
 }
 $('setup-refresh').onclick=()=>refresh().catch(e=>$('setup-progress').textContent=e.message);
 $('setup-audio').onclick=async()=>{
  if(busy)return;busy=true;$('setup-audio').disabled=true;
  try{
   const state=await refresh();if(!state.aiKey)throw Error('Nejdříve uložte OpenAI API klíč.');
   const ids=state.recordings.filter(id=>!id.startsWith('voice-')||['voice-ash','voice-sage'].includes(id));
   for(let i=0;i<ids.length;i++){$('setup-audio-status').textContent=`Připravuji hlasy ${i+1}/${ids.length}…`;await api('/api/setup/audio',{id:ids[i]});}
   $('setup-audio-status').textContent='Přirozená oznámení jsou připravena. Při dalším spuštění se uložené nahrávky použijí znovu.';
  }catch(e){$('setup-audio-status').textContent=e.message+' Přípravu můžete později zopakovat.';}
  finally{busy=false;$('setup-audio').disabled=false;}
 };
 $('setup-finish').onclick=async()=>{try{await api('/api/config',{setupComplete:true});await refresh();}catch(e){$('setup-progress').textContent=e.message;}};
 return refresh();
}
