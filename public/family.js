const $ = id => document.getElementById(id);
let token = '', photos = [], visible = 0, uploadId = '', latest = '', listVersion = 0;
const thumbnails = new Set();
async function api(path, options = {}, retry = true) {
  const r = await fetch(path, {...options, headers:{'X-Sisi-Token':token,...options.headers}});
  if (r.status === 403 && retry) {
    const boot = await (await fetch('/api/bootstrap')).json();
    if (boot.token && boot.token !== token) { token = boot.token; return api(path, options, false); }
  }
  if (!r.ok) {
    const error = await r.json().catch(() => ({}));
    throw new Error(error.error || 'Zařízení je nedostupné.');
  }
  return r;
}
const report = message => { $('delivery-status').textContent = message; };
let changingDescriptions=false;
async function descriptionStatus(change) {
  const state=await (await api('/api/photo-descriptions',change ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(change)} : {})).json();
  $('describe-photos').checked=state.enabled;
  $('describe-photos').disabled=false;
  const waiting=!state.enabled?'Automatické popisování je vypnuté.':!state.connected?'Pro popisování je potřeba připojení OpenAI ve správě.':!state.available?'Popisování začne po zapnutí AI ve správě.':state.pending?'Zbývající fotografie se popisují postupně, když neprobíhá rozhovor.':'';
  $('description-status').textContent=`Popsáno ${state.ready} z ${state.total} fotografií. ${waiting}${state.failed?' U '+state.failed+' fotografií se popis nepodařilo dokončit.':''}`;
  $('description-retry').hidden=!state.failed || !state.enabled;
}
async function changeDescriptions(change) {
  changingDescriptions=true;$('describe-photos').disabled=true;$('description-retry').disabled=true;
  try {await descriptionStatus(change);} catch { $('description-status').textContent='Změnu se nepodařilo ověřit. Zkuste to po obnovení spojení.'; }
  finally {changingDescriptions=false;$('describe-photos').disabled=false;$('description-retry').disabled=false;}
}
$('describe-photos').onchange=()=>changeDescriptions({enabled:$('describe-photos').checked});
$('description-retry').onclick=()=>changeDescriptions({enabled:true,retry:true});
async function delivery() {
  const expected = latest;
  if (!expected) return;
  try {
    const state = await (await api('/api/photo-status')).json();
    if (latest !== expected) return;
    if (state.id !== expected) { latest = ''; report('Fotka zůstává v galerii. Displej mezitím změnil zobrazení.'); return; }
    report(state.confirmedAt ? 'Displej potvrdil zobrazení v ' + new Date(state.confirmedAt).toLocaleTimeString('cs-CZ') + '.' : 'Fotka je uložená. Čekám na potvrzení z displeje.');
  } catch { report('Spojení se zařízením se přerušilo. Stav zobrazení ověřím po připojení.'); }
}
async function show(id) {
  const r = await api('/api/photos/show',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id})});
  latest = (await r.json()).id;
  await delivery();
}
async function nextPage() {
  const generation = listVersion;
  const page = photos.slice(visible, visible + 9);
  visible += page.length;
  $('more').hidden = visible >= photos.length;
  for (const photo of page) {
    if (generation !== listVersion) return;
    const button = document.createElement('button'), img = document.createElement('img'), label = document.createElement('span');
    button.type = 'button'; label.textContent = photo.title || ''; label.hidden = !photo.title;
    button.setAttribute('aria-label', photo.title ? 'Zobrazit na displeji: ' + photo.title : 'Zobrazit fotografii na displeji');
    img.alt = ''; img.loading = 'lazy'; button.append(img,label); $('photos').append(button);
    button.onclick = () => show(photo.id).catch(e => report(e.message));
    try {
      const blob = await (await api('/api/photos/' + photo.id)).blob();
      if (generation !== listVersion) return;
      const url = URL.createObjectURL(blob); thumbnails.add(url); img.src = url;
    } catch { if (generation !== listVersion) return; }
  }
}
async function refresh() {
  const generation = ++listVersion;
  const incoming = await (await api('/api/photos')).json();
  if (generation !== listVersion) return;
  photos = incoming;
  for (const url of thumbnails) URL.revokeObjectURL(url);
  thumbnails.clear(); $('photos').replaceChildren(); visible = 0;
  $('empty-gallery').textContent = photos.length ? 'Kliknutím pošlete uloženou fotku znovu na displej.' : 'Zatím tu není žádná fotka.';
  await nextPage();
}
async function makeJPEG(file) {
  if (!file || file.size > 35_000_000) throw new Error('Vyberte jednu fotku do 35 MB.');
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    image.src = url;
    try { await image.decode(); } catch { throw new Error('Prohlížeč tuto fotku neumí otevřít. Zkuste ji exportovat jako JPEG.'); }
    const scale = Math.min(1, 1920 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1,Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1,Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0,0,canvas.width,canvas.height); ctx.drawImage(image,0,0,canvas.width,canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .85));
    if (!blob) throw new Error('Fotku se nepodařilo převést.');
    return blob;
  } finally { URL.revokeObjectURL(url); }
}
$('photo-file').onchange = () => { uploadId = crypto.randomUUID(); latest = ''; report(''); };
$('more').onclick = () => nextPage().catch(e => report(e.message));
$('send-photo').onsubmit = async e => {
  e.preventDefault(); $('send-button').disabled = true; latest = ''; report('Odesílám fotku…');
  try {
    const jpeg = await makeJPEG($('photo-file').files[0]);
    const form = new FormData();
    uploadId ||= crypto.randomUUID();
    form.set('id', uploadId); form.set('title', $('photo-title').value); form.set('photo', jpeg, 'fotka.jpg');
    const r = await api('/api/photos',{method:'POST', body:form});
    latest = (await r.json()).id; $('send-photo').reset(); uploadId = '';
    await delivery(); await refresh();
  } catch (e) { report(e.message); } finally { $('send-button').disabled = false; }
};
try {
  token = (await (await fetch('/api/bootstrap')).json()).token;
  await refresh(); $('send-button').disabled = false;
  await descriptionStatus();
  setInterval(() => { if (!document.hidden) delivery(); }, 4000);
  setInterval(() => { if (!document.hidden && !changingDescriptions) descriptionStatus().catch(()=>{$('description-status').textContent='Stav popisování teď nelze ověřit.';}); }, 10000);
} catch { report('Rodinnou stránku se nepodařilo připojit. Obnovte ji po připojení k zařízení.'); }
