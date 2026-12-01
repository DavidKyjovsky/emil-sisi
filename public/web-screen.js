export function webScreen({api, token, face, activity = () => {}}) {
  const byId = id => document.getElementById(id);
  const dialog = byId('web-screen'), image = byId('web-image'), message = byId('web-progress');
  let current = null, dismissed = '', timer, frameRequest, imageUrl = '', view = '', pointer;
  function stopFrame() {
    clearTimeout(timer);
    frameRequest?.abort();
    frameRequest = null;
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    imageUrl = ''; view = ''; image.hidden = true; image.removeAttribute('src');
  }
  function hide() {
    stopFrame(); current = null; pointer = null;
    if (dialog.open) dialog.close();
  }
  function tool(name, args) { return api('/api/tools',{name,args,callId:crypto.randomUUID()}); }
  function home() {
    const id = current?.id;
    if (id) dismissed = id;
    hide(); face();
    return tool('web_home', id ? {id} : {}).catch(() => ({ok:false,displayed:false,message:'Návrat na hlavní obrazovku se nepodařilo potvrdit.'}));
  }
  function note(text) { message.textContent = text; message.hidden = !text; }
  async function paint(id) {
    if (current?.id !== id || current.phase !== 'ready') return;
    const controller = frameRequest = new AbortController();
    try {
      const response = await fetch('/api/web/frame?id='+encodeURIComponent(id),{headers:{'X-Sisi-Token':token()},signal:controller.signal});
      if (!response.ok) throw Error();
      const blob = await response.blob();
      if (controller.signal.aborted || current?.id !== id) return;
      const next = URL.createObjectURL(blob), previous = imageUrl;
      imageUrl = next; image.src = next; image.hidden = false;
      view = response.headers.get('X-Web-View') || '';
      if (previous) URL.revokeObjectURL(previous);
      note('');
    } catch {
      if (!controller.signal.aborted) { view=''; note('Spojení se stránkou se přerušilo. Zkouším to znovu.'); }
    } finally {
      if (frameRequest === controller) {
        frameRequest = null;
        timer = setTimeout(() => paint(id), 650);
      }
    }
  }
  function update(next) {
    if (!next) { if (dialog.open) { hide(); face(); } return; }
    if (next.id === dismissed) return;
    const changed = next.id !== current?.id || next.phase !== current?.phase;
    if (changed || next.host !== current?.host) activity();
    current = next;
    byId('web-host').textContent = next.host;
    if (!dialog.open) dialog.showModal();
    if (!changed) return;
    stopFrame();
    note(next.message || 'Otevírám stránku…');
    if (next.phase === 'ready') paint(next.id);
  }
  async function open(url,{photo=false} = {}) {
    if (!url) return;
    const id = crypto.randomUUID();
    update({id,host:new URL(url).hostname,phase:'loading'});
    try { await tool('web_open_visible',{url,id,photo}); }
    catch { if (current?.id === id && current.phase !== 'ready') note('Stránku se nepodařilo otevřít.'); }
  }
  async function input(action, extra = {}) {
    if (!view || !current) return;
    const id = current.id;
    try { await api('/api/web/input',{action,view,...extra}); }
    catch { if (current?.id === id) note('Stránka se změnila. Zkuste to prosím znovu.'); }
    if (current?.id === id && !frameRequest) { clearTimeout(timer); paint(id); }
  }
  byId('web-home').addEventListener('click', home);
  dialog.addEventListener('cancel', event => { event.preventDefault(); home(); });
  for (const button of dialog.querySelectorAll('[data-web]')) button.addEventListener('click',()=>input(button.dataset.web));
  image.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    pointer = {y:event.clientY, id:event.pointerId, view};
    image.setPointerCapture(event.pointerId);
  });
  image.addEventListener('pointercancel', () => {pointer=null;});
  image.addEventListener('pointerup', event => {
    const start = pointer; pointer = null;
    if (!start || start.id !== event.pointerId || start.view !== view) return;
    const dy = event.clientY - start.y;
    if (Math.abs(dy)>32) { input(dy < 0 ? 'scroll_down' : 'scroll_up'); return; }
    const rect=image.getBoundingClientRect();
    const x=(event.clientX-rect.left)/rect.width, y=(event.clientY-rect.top)/rect.height;
    if (x>=0 && x<1 && y>=0 && y<1) input('tap',{x,y});
  });
  let wheelAt = 0;
  dialog.addEventListener('wheel', event => {
    event.preventDefault();
    if (Math.abs(event.deltaY)<4 || Date.now()-wheelAt<250) return;
    wheelAt=Date.now(); input(event.deltaY>0 ? 'scroll_down' : 'scroll_up');
  },{passive:false});
  return {open,update,home,hide,get visible(){return dialog.open;}};
}
