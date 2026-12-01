function delay(ms, signal) {
  return new Promise(resolve => {
    const finish = () => {clearTimeout(timer);signal.removeEventListener('abort',finish);resolve();};
    const timer=setTimeout(finish,ms);
    if(signal.aborted) finish();else signal.addEventListener('abort',finish,{once:true});
  });
}

// The server must disarm recognition before each audible segment. Each quiet
// segment gets a fresh recognition ID, so delayed answers cannot cross cycles.
export function incomingRinging({api,profile,hint,createAudio=src=>new Audio(src),sleep=delay}) {
  let current=null;
  function stop() {
    const previous=current;current=null;
    if(previous){previous.controller.abort();previous.audio?.pause();}
  }
  function start(data) {
    stop();
    const run=current={id:data.id,controller:new AbortController(),audio:null};
    const {signal}=run.controller;
    const active=()=>current===run && !signal.aborted;
    const caller=['david','honza','third'].includes(data.caller)?data.caller:'jiny';
    const sound=async()=>{
      const audio=run.audio=createAudio('/pozdrav-'+profile()+'-vol'+caller+'.mp3?v=ringmax1');
      audio.volume=1;
      return new Promise(resolve=>{
        let finished=false;
        const finish=played=>{
          if(finished)return;finished=true;clearTimeout(timer);
          signal.removeEventListener('abort',cancel);audio.onended=audio.onerror=null;
          audio.pause();if(run.audio===audio)run.audio=null;resolve(played);
        };
        const cancel=()=>finish(false);
        // Failed or stalled playback leaves a quiet voice/touch acceptance window.
        const timer=setTimeout(cancel,12000);
        signal.addEventListener('abort',cancel,{once:true});
        audio.onended=()=>finish(true);audio.onerror=cancel;
        if(signal.aborted)cancel();else audio.play().catch(cancel);
      });
    };
    run.done=(async()=>{
      while(active()) {
        const gated=await api('/api/phone-notify',{id:run.id},signal);
        if(!active() || !gated.ok)return;
        hint('Po zazvonění můžete říct ano nebo ne.');
        const played=await sound();
        if(!active())return;
        await sleep(400,signal); // Let the loudspeaker and room echo drain.
        if(!active())return;
        const listening=await api('/api/phone-listen',{id:run.id},signal);
        if(!active() || !listening.ok)return;
        hint('Teď poslouchám. Řekněte ano nebo ne.');
        if(!played)return;
        await sleep(8000,signal);
      }
    })().catch(()=>{if(active())hint('Hovor můžete přijmout tlačítkem.');})
      .finally(()=>{if(current===run)stop();});
    return run.done;
  }
  return {start,stop};
}
