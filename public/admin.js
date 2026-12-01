import {setupWizard} from './setup.js';
import { weatherAdmin } from './weather-admin.js';
import { calendarAdmin } from './calendar-admin.js';
import { medicineAdmin } from './medicine-admin.js';
import { guidanceEditor } from './guidance.js';
import { playbackGain, profiles, profileId } from './core.js';
const $ = id => document.getElementById(id);
let token = '', config = null, screenshotURL = null;
const form = $('settings-form');
const voiceSelect = form.elements.voice;
const sampleVoices = new Set(Array.from(voiceSelect.options, option => option.value));
const sample = new Audio();
let sampleVoice = '';

function updateSampleButtons() {
  const selected = voiceSelect.value;
  const saved = config?.voice;
  const label = voice => voice.charAt(0).toUpperCase() + voice.slice(1);
  const button = $('voice-preview');
  button.disabled = !config?.persistentSettings || !sampleVoices.has(selected);
  button.textContent = sampleVoice && sampleVoice === selected ? 'Zastavit ukázku' : 'Přehrát ' + label(selected);
  const reference = $('voice-reference');
  reference.hidden = !config?.persistentSettings || selected === saved || !sampleVoices.has(saved);
  if (!reference.hidden) reference.textContent = saved === sampleVoice ? 'Zastavit ukázku' : 'Porovnat s uloženým hlasem ' + label(saved);
}

function stopSample() {
  sample.pause();
  sampleVoice = '';
  $('preview-status').textContent = '';
  updateSampleButtons();
}

async function playSample(voice) {
  stopEleven();
  if (voice === sampleVoice) { stopSample(); return; }
  stopSample();
  if (!sampleVoices.has(voice)) return;
  sampleVoice = voice;
  sample.src = '/voice-' + voice + '.mp3';
  sample.volume = playbackGain(config);
  updateSampleButtons();
  try { await sample.play(); }
  catch (error) {
    if (error.name === 'AbortError' || sampleVoice !== voice) return;
    stopSample();
    $('preview-status').textContent = 'Ukázku se nepodařilo přehrát. Zkuste ji otevřít znovu.';
  }
}
sample.addEventListener('ended', stopSample);
voiceSelect.addEventListener('change', stopSample);
$('voice-preview').addEventListener('click', () => playSample(voiceSelect.value));
$('voice-reference').addEventListener('click', () => playSample(config.voice));
window.addEventListener('pagehide', stopSample);

const elevenSelect = $('eleven-voice');
const elevenPlayer = $('eleven-player');
const elevenStatus = $('eleven-status');
const elevenVoices = new Map();
let elevenOperation = 0, localAudio = '';
function stopEleven() {
  elevenOperation++;
  elevenPlayer.pause();
  elevenPlayer.removeAttribute('src');
  elevenPlayer.load();
  elevenPlayer.hidden = true;
  if (localAudio) { URL.revokeObjectURL(localAudio); localAudio = ''; }
  elevenStatus.textContent = '';
}
function elevenButtons() {
  const voice = elevenVoices.get(elevenSelect.value);
  $('eleven-custom').disabled = !voice; $('eleven-demo').hidden = !voice?.preview;
  $('eleven-custom').textContent = voice?.cached ? 'Přehrát uloženou větu Sisi' : 'Vytvořit a přehrát větu Sisi';
  $('eleven-key-state').textContent = config?.hasElevenLabsKey ? '· uložený' : '· chybí';
  $('eleven-forget').hidden = !config?.hasElevenLabsKey;
}
async function loadEleven() {
  if (typeof config?.hasElevenLabsKey !== 'boolean') {
    elevenStatus.textContent = 'Poslech najdete v aktuální verzi Sisi.';
    return;
  }
  try {
    const { text, voices } = await api('/api/elevenlabs/voices');
    for (const voice of voices) {
      elevenVoices.set(voice.id, voice);
      elevenSelect.add(new Option(voice.label, voice.id));
    }
    $('eleven-text').textContent = 'Stejná věta jako u Ash: „' + text + '“';
    elevenSelect.disabled = $('eleven-demo').disabled = $('eleven-save').disabled = false;
    elevenButtons();
  } catch (e) { elevenStatus.textContent = e.message; }
}
async function listenEleven(kind) {
  stopSample(); stopEleven();
  const operation = elevenOperation;
  const voice = elevenVoices.get(elevenSelect.value);
  try {
    let source = kind === 'ash' ? '/voice-ash.mp3' : voice.preview;
    if (kind === 'custom') {
      if (!voice.cached && !config?.hasElevenLabsKey) {
        $('eleven-settings').open = true;
        $('eleven-key-form').elements.key.focus();
        elevenStatus.textContent = 'Pro vlastní větu vložte klíč ElevenLabs. Vybraný hlas musí být dostupný ve vašem účtu.';
        return;
      }
      elevenStatus.textContent = voice.cached ? 'Načítám uloženou ukázku…' : 'ElevenLabs připravuje ukázku…';
      $('eleven-custom').disabled = true;
      const res = await fetch('/api/elevenlabs/sample', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sisi-Token': token }, body: JSON.stringify({ voiceId: voice.id }) });
      if (!res.ok) throw new Error((await res.json()).error);
      const blob = await res.blob();
      voice.cached = true;
      if (operation !== elevenOperation) return;
      localAudio = URL.createObjectURL(blob); source = localAudio;
    }
    elevenPlayer.src = source;
    elevenPlayer.volume = playbackGain(config);
    elevenPlayer.hidden = false;
    elevenStatus.textContent = kind === 'ash' ? 'Ash · věta Sisi' : voice.label + (kind === 'demo' ? ' · ukázka z knihovny' : ' · věta Sisi');
    await elevenPlayer.play();
  } catch (error) {
    if (operation === elevenOperation) elevenStatus.textContent = error.name === 'NotAllowedError' ? 'Stiskněte přehrávání na přehrávači.' : error.message;
  } finally { elevenButtons(); }
}
elevenSelect.addEventListener('change', () => { stopEleven(); elevenButtons(); });
$('eleven-demo').addEventListener('click', () => listenEleven('demo'));
$('eleven-custom').addEventListener('click', () => listenEleven('custom'));
$('eleven-ash').addEventListener('click', () => listenEleven('ash'));
window.addEventListener('pagehide', stopEleven);
async function setElevenKey(patch) {
  try {
    const updated = await api('/api/config', patch);
    config.hasElevenLabsKey = updated.hasElevenLabsKey;
    $('eleven-key-form').elements.key.value = '';
    elevenButtons();
    elevenStatus.textContent = updated.hasElevenLabsKey ? 'Klíč uložen. Vyberte hlas a přehrajte větu Sisi.' : 'Klíč ElevenLabs byl odebrán.';
  } catch (error) { elevenStatus.textContent = error.message; }
}
$('eleven-key-form').addEventListener('submit', event => {
  event.preventDefault();
  return setElevenKey({ elevenlabsKey: event.currentTarget.elements.key.value });
});
$('eleven-forget').addEventListener('click', () => setElevenKey({ clearElevenLabsKey: true }));

const syncPreset = () => { $('admin-profile').value = profileId({name:form.elements.name.value, voice:voiceSelect.value}); };
$('admin-profile').addEventListener('change', () => {
  const preset = profiles[$('admin-profile').value];
  if (preset) { form.elements.name.value = preset.name; voiceSelect.value = preset.voice; stopSample(); }
});
form.elements.name.addEventListener('input', syncPreset);
voiceSelect.addEventListener('change', syncPreset);
async function api(path, payload) {
  const response = await fetch(path, { method: payload === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', 'X-Eva-Token': token }, body: payload === undefined ? undefined : JSON.stringify(payload) });
  const data = await response.json(); if (!response.ok) throw new Error(data.error); return data;
}
function fill(data) {
  config = data;
  elevenButtons();
  // Preserve a previously configured voice even if its ID is outside this catalogue.
  if (!Array.from(voiceSelect.options).some(option => option.value === data.voice)) {
    voiceSelect.add(new Option(data.voice, data.voice));
  }
  $('key-storage').textContent = data.persistentSettings
    ? 'Po uložení si Sisi klíče i nastavení zapamatuje na tomto zařízení. Po restartu je načte sama.'
    : 'Tato starší verze drží vložený klíč jen do vypnutí. Pro trvalé uložení použijte novou správu Sisi.';
  for (const name of ['name', 'provider', 'model', 'realtimeModel', 'voice', 'idleSeconds', 'maxSessionMinutes']) form.elements[name].value = data[name];
  form.elements.spokenDemo.checked = data.spokenDemo;
  syncPreset();
  updateSampleButtons();
  $('openai-key-state').textContent = data.hasOpenAIKey ? '· připojený' : '· chybí';
  $('openrouter-key-state').textContent = data.hasOpenRouterKey ? '· připojený' : '· chybí';
}
function list(element, values, render, empty) {
  element.replaceChildren();
  if (!values.length) { const p = document.createElement('li'); p.className = 'empty-state'; p.textContent = empty; element.append(p); return; }
  for (const value of values) { const li = document.createElement('li'); render(li, value); element.append(li); }
}
function date(element, at) { const t = document.createElement('time'); t.textContent = new Date(at).toLocaleString('cs-CZ'); element.append(t); }
async function refresh() {
  try {
    const bootstrap = await (await fetch('/api/bootstrap', { cache: 'no-store' })).json();
    token = bootstrap.token;
    const data = await api('/api/status');
    if (config && form.elements.name.value === config.name && voiceSelect.value === config.voice) {
      config.name = data.config.name; config.voice = data.config.voice; form.elements.name.value = config.name;
      voiceSelect.value = config.voice; syncPreset(); updateSampleButtons();
    }
    const tg=data.telegram;
    $('tg-status').textContent=tg?.configured ? (tg.linked ? 'Spárováno s rodinou' : 'Čeká na spárování')+' · '+(tg.status || 'Připojuji')+' · ve frontě: '+tg.pending : 'Nepřipojený';
    $('tg-pair').disabled=!tg?.configured || tg.linked; $('tg-remove').disabled=!tg?.configured;
    if (tg?.linked || !tg?.configured) { $('tg-link').hidden=true; $('tg-link').removeAttribute('href'); }
    $('service-status').textContent = 'Běží';
    $('text-model-status').textContent = data.config.provider === 'demo' ? 'Ukázka bez AI' : `${data.config.provider} / ${data.config.model}`;
    $('voice-status').textContent = data.liveSession ? 'Relace běží' : data.config.hasOpenAIKey ? 'Klíč vložený · připojení neověřeno' : 'Chybí OpenAI klíč';
    $('wake-state').textContent = `${data.wake.label} · ${data.wake.status}`;
    $('wake-start').disabled = !data.wake.configured || ['starting', 'listening'].includes(data.wake.status);
    list($('help-list'), [...data.helpRequests].reverse(), (li, value) => { date(li, value.at); const tag = document.createElement('span'); tag.className = 'badge warning'; tag.textContent = value.status==='accepted' ? 'Přijato Telegramem' : value.status==='unknown' ? 'Odeslání nepotvrzeno' : 'Neodesláno'; li.append(tag, document.createTextNode(` ${value.reason}`)); }, 'Žádné žádosti o spojení.');
    list($('memory-list'), data.memories, (li, value) => { date(li, value.at); li.append(document.createTextNode(value.text)); const button = document.createElement('button'); button.className = 'icon-button'; button.textContent = '×'; button.setAttribute('aria-label', `Zapomenout: ${value.text}`); button.addEventListener('click', async () => { await api('/api/forget', { id: value.id }); refresh(); }); li.append(button); }, 'Zatím nejsou uložené žádné poznámky.');
    list($('interaction-list'), data.interactions || [], (li, value) => { date(li, value.at); li.append(document.createTextNode(value.kind + ' · ' + value.speaker)); }, 'Zatím bez interakcí.');
    list($('event-list'), [...data.events].reverse(), (li, value) => { date(li, value.at); li.append(document.createTextNode(value.message)); }, 'Zatím bez provozních událostí.');
  } catch { $('service-status').textContent = 'Nedostupná'; }
}
form.addEventListener('submit', async event => {
  event.preventDefault(); const fields = new FormData(form);
  $('save-status').textContent = 'Ukládám…';
  try {
    const result = await api('/api/config', { ...(fields.get('name') !== config.name ? {name:fields.get('name')} : {}), provider: fields.get('provider'), model: fields.get('model'), realtimeModel: fields.get('realtimeModel'), ...(fields.get('voice') !== config.voice ? {voice:fields.get('voice')} : {}), idleSeconds: Number(fields.get('idleSeconds')), maxSessionMinutes: Number(fields.get('maxSessionMinutes')), spokenDemo: form.elements.spokenDemo.checked, openaiKey: fields.get('openaiKey'), openrouterKey: fields.get('openrouterKey') });
    form.elements.openaiKey.value = ''; form.elements.openrouterKey.value = ''; fill(result); $('save-status').textContent = 'Nastavení uloženo. Připojení AI se ověří při prvním dotazu.'; refresh();
  } catch (error) { $('save-status').textContent = error.message; }
});
form.elements.provider.addEventListener('change', () => {
  const field = form.elements.model;
  if (form.elements.provider.value === 'openrouter' && !field.value.includes('/')) field.value = `openai/${field.value}`;
  if (form.elements.provider.value === 'openai' && field.value.startsWith('openai/')) field.value = field.value.slice(7);
});
$('clear-keys').addEventListener('click', async () => { try { fill(await api('/api/config', { clearKeys: true })); $('save-status').textContent = 'Sisi zapomněla zadané klíče.'; refresh(); } catch (error) { $('save-status').textContent = error.message; } });
for (const action of ['start', 'stop']) $('wake-' + action).addEventListener('click', async () => { try { await api('/api/wake', { action }); $('wake-message').textContent = action === 'start' ? 'Detektor se spouští.' : 'Detektor zastaven.'; refresh(); } catch (error) { $('wake-message').textContent = error.message; } });
$('browser-form').addEventListener('submit', async event => {
  event.preventDefault(); const button = event.currentTarget.querySelector('button'); button.disabled = true; $('browser-status').textContent = 'Otevírám veřejnou stránku…';
  try {
    const result = await api('/api/tools', { name: 'browser_open', args: { url: $('browser-url').value }, callId: crypto.randomUUID() });
    $('browser-status').textContent = `${result.title} · ${result.text.length} znaků · ${result.links.length} odkazů`;
    const response = await fetch('/api/browser-shot', { headers: { 'X-Eva-Token': token } });
    if (response.ok) { if (screenshotURL) URL.revokeObjectURL(screenshotURL); screenshotURL = URL.createObjectURL(await response.blob()); $('browser-shot').src = screenshotURL; $('browser-shot').hidden = false; }
  } catch (error) { $('browser-status').textContent = error.message; } finally { button.disabled = false; }
});
function voiceStatus() { const voice = window.speechSynthesis?.getVoices().find(v => v.lang.startsWith('cs') && v.localService); $('local-voice-status').textContent = voice ? voice.name : 'Není dostupný · text zůstává na displeji'; }
const memoryForm = $('memory-settings');
memoryForm.onsubmit = async event => {
  event.preventDefault();
  try {
    await api('/api/config', {aboutUser:memoryForm.elements.aboutUser.value, vocative:memoryForm.elements.vocative.value.trim(), birthDate:memoryForm.elements.birthDate.value, memoryEnabled:memoryForm.elements.memoryEnabled.checked});
    $('memory-settings-status').textContent = 'Nastavení paměti uloženo.';
  } catch (error) { $('memory-settings-status').textContent = error.message; }
};
$('forget-history').onclick = async () => {
  if (!confirm('Vymazat všechny uložené rozhovory a ukončit probíhající rozhovor? Fotky a výslovné poznámky zůstanou.')) return;
  try { await api('/api/forget-history', {}); $('memory-settings-status').textContent = 'Historie rozhovorů je vymazaná.'; }
  catch (error) { $('memory-settings-status').textContent = error.message; }
};
const phoneForm = $('phone-settings');
const phoneButton = phoneForm.querySelector('button');
const phoneStatus = $('phone-status');

async function loadPhoneSettings() {
  try {
    const settings = await api('/api/phone-settings');
    phoneForm.elements.line.value = settings.line;
    phoneForm.elements.david.value = settings.david;
    phoneForm.elements.honza.value = settings.honza || '';
    phoneForm.elements.third.value = settings.third || '';
    phoneForm.elements.helpText.value = settings.helpText;
    for(const c of settings.contacts){phoneForm.elements[c.id+'Name'].value=c.name;phoneForm.elements[c.id+'CallAs'].value=c.callAs;}
    phoneForm.elements.password.required = !settings.configured;
    phoneForm.elements.password.placeholder = settings.configured ? 'Zadejte jen při změně hesla' : '';
    phoneStatus.textContent = settings.configured ? 'Údaje jsou uložené.' : 'Zadejte údaje k lince a číslo pro volání.';
    phoneButton.disabled = false;
  } catch (error) { phoneStatus.textContent = error.message; }
}
phoneForm.addEventListener('submit', async event => {
  event.preventDefault();
  phoneButton.disabled = true;
  try {
    await api('/api/phone-settings', {...Object.fromEntries(new FormData(phoneForm)),contacts:['david','honza','third'].map(id=>({id,name:phoneForm.elements[id+'Name'].value,callAs:phoneForm.elements[id+'CallAs'].value}))});
    phoneForm.elements.password.value = '';
    await loadPhoneSettings();
    phoneStatus.textContent = 'Telefonování a kontakty jsou uložené.';
  } catch (error) { phoneStatus.textContent = error.message; }
  finally { phoneButton.disabled = false; }
});

try { const bootstrap = await (await fetch('/api/bootstrap')).json(); token = bootstrap.token; setupWizard(api).catch(()=>{}); loadPhoneSettings(); fill(bootstrap.config); memoryForm.elements.aboutUser.value = bootstrap.config.aboutUser || ''; memoryForm.elements.vocative.value = bootstrap.config.vocative || ''; memoryForm.elements.birthDate.value = bootstrap.config.birthDate || ''; memoryForm.elements.memoryEnabled.checked = bootstrap.config.memoryEnabled; await guidanceEditor(api); await loadEleven(); await refresh(); setInterval(refresh, 4000); voiceStatus(); window.speechSynthesis?.addEventListener('voiceschanged', voiceStatus); } catch { $('save-status').textContent = 'Řídicí služba není dostupná.'; }

const tgFeedback=message=>{ $('tg-feedback').textContent=message; };
$('tg-form').onsubmit=async e=>{e.preventDefault();try {
  const field=$('tg-token');await api('/api/telegram/config',{token:field.value});field.value='';tgFeedback('Bot je nastavený. Pokračujte spárováním svého účtu.');await refresh();
} catch(err){tgFeedback(err.message);} };
$('tg-pair').onclick=async()=>{try{const r=await api('/api/telegram/pair',{});const a=$('tg-link');a.href=r.url;a.hidden=false;
  tgFeedback('Odkaz platí deset minut. Otevřete ho ze svého účtu a stiskněte Start.');}catch(e){tgFeedback(e.message);} };
$('tg-remove').onclick=async()=>{if(!confirm('Odpojit Telegram a zapomenout token bota?'))return;
  try{await api('/api/telegram/disconnect',{});tgFeedback('Telegram byl odpojen.');await refresh();}catch(e){tgFeedback(e.message);} };

const medicines=medicineAdmin(api);
const medicineReady=setInterval(()=>{if(token){clearInterval(medicineReady);medicines.refresh().catch(()=>{});}},300);

const calendarManager=calendarAdmin(api);
const calendarReady=setInterval(()=>{if(token){clearInterval(calendarReady);calendarManager.refresh().catch(()=>{});}},300);

const weatherSettings=weatherAdmin(api);
const weatherReady=setInterval(()=>{if(token){clearInterval(weatherReady);weatherSettings.refresh().catch(()=>{});}},300);
