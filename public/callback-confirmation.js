// Keep the visible question usable by voice after silence or a temporary failure.
// Only the matching request's explicit boolean may complete it. No partial ASR.
export async function listenForCallback({api, requestId, signal, active, hint, resolve, wait=ms=>new Promise(r=>setTimeout(r,ms))}) {
  while (active() && !signal.aborted) {
    hint('Chvilku, zapínám poslech…');
    try {
      const {answer}=await api('/api/callback/listen',{requestId},signal);
      if (!active() || signal.aborted) return;
      if (typeof answer==='boolean') { await resolve(answer); return; }
      hint('Zkusíme to znovu. Můžete také klepnout na Ano nebo Ne.');
    } catch {
      if (!active() || signal.aborted) return;
      hint('Obnovuji poslech. Můžete také klepnout na Ano nebo Ne.');
    }
    await wait(1000);
  }
}
