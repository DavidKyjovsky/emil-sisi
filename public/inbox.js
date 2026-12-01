// Messages are always displayed verbatim as plain text. Nothing here opens a microphone.
export function familyInbox({api, getToken, ready, volume, present, speaking, standby}) {
  let busy=false, stopSound=null, next=0;
  function interrupt(){ stopSound?.(); }
  async function once() {
    if (busy || document.hidden || !ready() || Date.now()<next || location.port==='4320') return;
    busy=true;
    let url, audio, controller, timer, cancelled=false;
    try {
      const {message:m}=await api('/api/family/claim',{});
      if (!m || document.hidden || !ready()) return;
      const date=new Date(m.posted).toLocaleString('cs-CZ',{day:'numeric',month:'numeric',hour:'2-digit',minute:'2-digit'});
      present({kind:'card',title:'Vzkaz od rodiny · '+date,body:m.body,source:''});
      const mode=await new Promise(resolve=>{
        const done=played=>{ if(cancelled) return; cancelled=true; clearTimeout(timer);controller?.abort(); audio?.pause(); resolve(played?'spoken':'screen'); };
        stopSound=()=>done(false);timer=setTimeout(stopSound, 550000);
        if (!volume()) return done(false);
        controller=new AbortController();
        fetch('/api/family/speech',{method:'POST',headers:{'Content-Type':'application/json','X-Sisi-Token':getToken()},body:JSON.stringify({id:m.id,lease:m.lease}),signal:controller.signal})
          .then(async r=>{if(!r.ok) throw new Error();const blob=await r.blob();if(cancelled) return;
            if (!volume() || document.hidden || !ready()) return done(false);
            url=URL.createObjectURL(blob);audio=new Audio(url);audio.volume=volume();
            audio.onplaying=()=>{if(!cancelled)speaking();};audio.onended=()=>done(true);audio.onerror=()=>done(false);await audio.play();
          }).catch(()=>done(false));
      });
      next=Date.now()+30000; standby();
      await api('/api/family/presented',{id:m.id,lease:m.lease,mode});
    } catch { /* A lost claim expires; the kiosk can pick it up again. */ }
    finally {clearTimeout(timer);if(url)URL.revokeObjectURL(url);busy=false;stopSound=null;}
  }
  const timer=setInterval(once,5000);
  const visibility=()=>{if(document.hidden)interrupt();else once();};
  document.addEventListener('visibilitychange',visibility);
  return {interrupt,check:once,dispose(){clearInterval(timer);document.removeEventListener('visibilitychange',visibility);interrupt();},get busy(){return busy;}};
}
