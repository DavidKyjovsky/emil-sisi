// Only the chapter currently being played is held in browser memory.
export function audiobookPlayer({api, token, gain, show}) {
  let current = null;
  let lastBook = null;

  function progress(plan, seconds, ended = false, keepalive = false) {
    const payload = {book:plan.book, lease:plan.lease, chapter:plan.chapter, seconds, ended};
    if (!keepalive) return api('/api/audiobooks/progress', payload);
    return fetch('/api/audiobooks/progress', {method:'POST', keepalive:true,
      headers:{'Content-Type':'application/json','X-Sisi-Token':token()}, body:JSON.stringify(payload)});
  }

  function release(item) {
    item.controller.abort();
    if (item.audio) {
      item.audio.onended = item.audio.onerror = item.audio.ontimeupdate = null;
      item.audio.pause();
      item.audio.removeAttribute('src');
      item.audio.load();
    }
    if (item.url) URL.revokeObjectURL(item.url);
  }
  async function pause(keepalive = false) {
    const item = current;
    if (!item) return;
    current = null;
    const seconds = item.audio?.currentTime;
    release(item);
    show({message:'Pozastaveno · ' + item.plan.title, playing:false});
    if (seconds > 0) {
      try { await progress(item.plan, seconds, false, keepalive); }
      catch { show({message:'Poslech je pozastavený. Novou záložku se nepodařilo uložit.', playing:false}); }
    }
  }
  async function play(plan) {
    if (current) await pause();
    lastBook = plan.book;
    const item = {plan, controller:new AbortController()};
    current = item;
    show({message:'Načítám · ' + plan.title, playing:true});
    try {
      if (plan.kind !== 'radio') {
        const response = await fetch('/api/audiobooks/audio/' + plan.book + '/' + plan.chapter, {
          headers:{'X-Sisi-Token':token()}, signal:item.controller.signal
        });
        if (!response.ok) throw new Error((await response.json()).error || 'Nahrávku se nepodařilo načíst.');
        const blob = await response.blob();
        if (current !== item) return;
        item.url = URL.createObjectURL(blob);
      }
      const audio = item.audio = new Audio();
      audio.volume = gain();
      const metadata = new Promise((resolve,reject) => {
        const timeout=setTimeout(()=>reject(Error('Nahrávka se nenačetla. Zkontrolujte připojení a zkuste Pokračovat.')),30000);
        audio.onloadedmetadata = () => {clearTimeout(timeout);resolve();};
        audio.onerror = () => {clearTimeout(timeout);reject(new Error('Nahrávku se nepodařilo přehrát. Může být dočasně nedostupná.'));};
        item.controller.signal.addEventListener('abort',()=>{clearTimeout(timeout);reject(Error('Poslech přerušen.'));},{once:true});
      });
      audio.src = plan.kind==='radio' ? plan.streamUrl : item.url;
      await metadata;
      if (current !== item) return;
      audio.currentTime = Math.min(plan.seconds, Number.isFinite(audio.duration) ? Math.max(0,audio.duration - 0.1) : plan.seconds);
      let lastSaved = audio.currentTime;
      audio.ontimeupdate = () => {
        if (current !== item || audio.currentTime - lastSaved < 5) return;
        lastSaved = audio.currentTime;
        progress(plan, lastSaved).catch(() => {});
      };
      audio.onerror = async () => {
        if (current !== item) return;
        await pause();
        show({message:'Přehrávání kapitoly se přerušilo.', playing:false});
      };
      audio.onended = async () => {
        if (current !== item) return;
        try {
          const result = await progress(plan, audio.currentTime, true);
          if (current !== item) return;
          release(item);
          current = null;
          if (result.next) return play(result.next);
          if (!result.finished) throw new Error();
          lastBook = null;
          show({message:plan.title + ' · Doposloucháno.', finished:true});
        } catch {
          if (current === item) {release(item); current = null;}
          show({message:'Konec kapitoly se nepodařilo uložit.', playing:false});
        }
      };
      await audio.play();
      if (current === item) show({message:plan.title + ' · ' + plan.label, playing:true});
    } catch (error) {
      if (current !== item) return;
      release(item);
      current = null;
      show({message:error.name === 'NotAllowedError' ? 'Pro přehrání klepněte na Pokračovat.' : error.message || 'Kapitolu se nepodařilo přehrát.', playing:false});
    }
  }
  function hold() {
    const item = current;
    if (!item?.audio || item.audio.paused) return () => {};
    item.audio.pause();
    return () => {
      if (current === item) item.audio.play().catch(() => pause());
    };
  }

  return {
    play, pause, hold, get active() {return !!current;}, get lastBook() {return lastBook;},
    get currentProgram() {return current?.plan.program;},
    restore(book) {
      if (!current && book && !lastBook) {lastBook=book.id; show({message:'Pozastaveno · ' + book.title, playing:false});}
    },
    setVolume() { if (current?.audio) current.audio.volume = gain(); }
  };
}
