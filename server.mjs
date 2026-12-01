import {Recordings,recordingCatalogue} from './lib/recordings.mjs';
import {validateContacts} from './public/contacts.js';
import { Weather } from './lib/weather.mjs';
import { Emergency } from './lib/emergency.mjs';
import { FamilyPhone } from './lib/phone.mjs';
import { PhoneSettings } from './lib/phone-settings.mjs';
import { CalendarReminders } from './lib/calendar-reminders.mjs';
import http from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Audiobooks } from './lib/audiobooks.mjs';
import { Radio } from './lib/radio.mjs';
import { FamilyTelegram } from './lib/telegram.mjs';
import { PhotoDescriptions } from './lib/photo-descriptions.mjs';
import { familySpeech } from './lib/family-speech.mjs';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { createElevenSampler } from './lib/elevenlabs.mjs';
import { Store } from './lib/config.mjs';
import { guidanceDefaults } from './lib/guidance.mjs';
import { WebScreen } from './lib/web-screen.mjs';
import { HomeDisplay } from './lib/home-display.mjs';
import { WiFi } from './lib/wifi.mjs';
import { AgentBrowser } from './lib/browser.mjs';
import { ToolRunner } from './lib/tools.mjs';
import { Agent } from './lib/agent.mjs';
import { instructions, toolDefinitions, assistantGuide } from './lib/prompts.mjs';
import { WakeService } from './lib/wake.mjs';
import { openingAudioInput, profiles, profileId, requestedPhoneContact, sceneDocument, speechSpeed } from './public/core.js';

const root = dirname(fileURLToPath(import.meta.url));
const appVersion=JSON.parse(await readFile(join(root,'package.json'),'utf8')).version;
function failedBeforeConnect(cause) {
  if (!cause) return false;
  if (cause.errors?.length) return cause.errors.every(failedBeforeConnect);
  return ['UND_ERR_CONNECT_TIMEOUT', 'EAI_AGAIN', 'ENOTFOUND', 'ENETUNREACH', 'EHOSTUNREACH', 'ECONNREFUSED'].includes(cause.code)
    || (cause.code === 'ETIMEDOUT' && cause.syscall === 'connect');
}

async function connectVoice(fetcher, options) {
  const url = 'https://api.openai.com/v1/realtime/calls';
  try {
    return await fetcher(url, options);
  } catch (error) {
    // Retry only when no connection was made. A lost response to a delivered
    // POST could already have created a call.
    if (options.signal.aborted || !failedBeforeConnect(error.cause)) throw error;
    await delay(350, undefined, { signal: options.signal });
    return fetcher(url, options);
  }
}

export async function createApp({ directory = process.env.SISI_DATA_DIR || join(root, 'data'), fetcher = fetch, browser = new AgentBrowser(), synthesizeFamily = familySpeech, recordingOptions = {}, wifi = new WiFi(), autoDescribePhotos = true, autoPhone = process.env.NODE_ENV === 'production',
  managementHost = process.env.SISI_MANAGEMENT_HOST ?? (process.env.NODE_ENV === 'production' ? '127.0.0.1:4320' : '') } = {}) {
  const store = await new Store(directory).init();
  const phoneSettings = new PhoneSettings(store.db,()=>store.config);
  store.weather=new Weather(store,fetcher);
  store.books = new Audiobooks(store, fetcher);
  await store.books.init();
  store.radio = new Radio(store, fetcher);
  store.books.radio = store.radio;
  const token = randomBytes(24).toString('hex');
  const managementToken = managementHost ? randomBytes(24).toString('hex') : token;
  const managementAllowed = req => !managementHost || req.headers.host === managementHost;
  const kioskConfig = value => Object.fromEntries(['contacts','name','voice','provider','hasOpenAIKey','volume','systemVolume','idleSeconds','maxSessionMinutes','spokenDemo','memoryEnabled'].map(key=>[key,value[key]]));
  const managementPages = new Set(['/setup.js','/sprava','/rodina','/admin.js','/medicine-admin.js','/calendar-admin.js','/weather-admin.js','/guidance.js','/family.js']);
  const managementAPIs = new Set(['/api/setup','/api/setup/audio','/api/weather-settings','/api/weather-search','/api/calendar-settings','/api/medicine-settings','/api/phone-settings','/api/photo-descriptions','/api/status','/api/config','/api/guidance','/api/knowledge','/api/forget','/api/forget-history','/api/wake','/api/browser-shot']);
  const clients = new Set();
  let lastDisplay = store.gallery.current();
  let slideTimer;
  if (lastDisplay) lastDisplay.delivery = randomUUID();
  let confirmedAt = null, memoryWasEnabled = store.config.memoryEnabled;
  const broadcast = (type, data) => {
    if ((type === 'family-draft' && data?.visible !== false && data) || (type === 'display' && data.kind !== 'clear') || (type === 'web-screen' && data) || (type === 'calendar-view' && data)) home.finish(false);
    if (type === 'home-screen' || (type === 'display' && data.kind !== 'clear') || (type === 'web-screen' && data)) {
      calendarDisplay.finish(false);
    }
    if (type === 'family-draft' && data && data.visible !== false) {
      if (screen.state) screen.home().catch(() => {});
      if (lastDisplay) broadcast('display', {kind:'clear'});
    }
    if (type === 'web-screen' && data?.phase === 'loading' && lastDisplay) broadcast('display',{kind:'clear'});
    if (type === 'display') {
      clearInterval(slideTimer);
      confirmedAt = null;
      if (data.kind === 'photo') {
        if (screen.state) screen.home().catch(() => {});
        data.delivery = randomUUID();
        data.slideshow = store.gallery.playing;
        if (store.gallery.playing) {
          slideTimer = setInterval(() => {
            const next = store.gallery.nextSlide();
            if (next) broadcast('display', {...next, automatic:true});
          }, 15000);
        }
      } else store.gallery.clear();
      lastDisplay = data.kind === 'clear' ? null : data;
    }
    const message = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of clients) client.write(type === 'config' && !client.management
      ? `event: config\ndata: ${JSON.stringify(kioskConfig(data))}\n\n` : message);
    if (type === 'config' && memoryWasEnabled !== data.memoryEnabled) {
      memoryWasEnabled = data.memoryEnabled;
      agent.histories.clear(); tools.completed.clear();
      if (!memoryWasEnabled) {
        activeText?.abort(); releaseLiveSession();
        broadcast('end-conversation', {});
      }
    }
  };
  const eleven = createElevenSampler(store, fetcher);
  const recordings=new Recordings(store,recordingOptions);
  function presentGallery(photo, origin) {
    if (!photo) return;
    tools.draft.hide();
    broadcast('display', {...photo, galleryOrigin:origin});
  }
  const telegram = new FamilyTelegram(store, fetcher, id => presentGallery(store.gallery.incomingPhoto(id), 'telegram'));
  const screen = new WebScreen(broadcast);
  const home = new HomeDisplay(broadcast);
  const calendarDisplay = new HomeDisplay(broadcast, 5000,'calendar-view', [
    'Displej potvrdil změnu kalendáře.', 'Změnu kalendáře na displeji se nepodařilo potvrdit.',
  ]);
  const tools = new ToolRunner(store, browser, broadcast, telegram, fetcher, screen);
  tools.home = home;
  tools.calendarDisplay = calendarDisplay;
  const medicineDisplay=new HomeDisplay(broadcast,5000,'medicine-view',['Displej potvrdil změnu přehledu léků.','Změnu přehledu léků se nepodařilo potvrdit.']);
  tools.medicineDisplay=medicineDisplay;
  const notebookDisplay=new HomeDisplay(broadcast,5000,'notebook-view',['Displej potvrdil změnu zápisníku.','Změnu zápisníku se nepodařilo potvrdit.']);
  tools.notebookDisplay=notebookDisplay;
  const agent = new Agent(store, tools, fetcher);
  let preparingWake = false;
  async function onWake(type, data) {
    if ((phone.active || emergency.state?.active) && (type === 'wake' || type === 'local-command')) return;
    if (type === 'local-command') {
      if (liveExpires > Date.now() || wake.paused || wake.answer) return;
      if (data.action === 'play_meteor') return broadcast('play-meteor',{});
      if (data.action === 'open_calendar') return tools.run('calendar_view',{action:'show'});
      if (data.action === 'close_calendar') return tools.run('calendar_view',{action:'close'});
      if (['snooze_calendar','dismiss_calendar'].includes(data.action) && reminders.notice) {
        try {
          reminders.answer(data.action === 'snooze_calendar' ? 'snooze' : 'dismiss');
        } catch (error) { broadcast('calendar-error', {message:error.message}); }
        return;
      }
      if (data.action === 'pause_media') return broadcast('pause-media',{});
      if (data.action === 'close_gallery' && lastDisplay?.kind === 'photo') return tools.run('web_home',{});
      if (data.action === 'open_gallery') {
        const photo = store.gallery.startSlideshow();
        if (photo) presentGallery(photo,'voice');
        else broadcast('gallery-empty',{});
      }
      return;
    }
    if (type !== 'wake') return broadcast(type, data);
    if (!data.profile && !wake.czech) return broadcast(type, data);
    if (preparingWake || liveExpires > Date.now()) return;
    preparingWake = true;
    try {
      if (!['emil', 'sisi'].includes(data.profile)) return;
      if (['call_david','call_honza','call_third'].includes(data.direction)) {
        if (!activeChat && !reminders.timer && !familyPlayback && !synthesizingFamily && !wake.answer) phone.start(data.direction.slice(5));
        return;
      }
      if (data.direction === 'pause_media') return broadcast('pause-media', {});
      if (data.direction === 'home') { await tools.run('web_home', {}); return; }
      await tools.run('select_profile', {profile: data.profile});
      if (['louder', 'quieter'].includes(data.direction)) {
        const result = await tools.run('adjust_volume', {direction: data.direction});
        data.volumePercent = result.percent;
      }
      data.greeting = store.history.wake(store.config.name, !Number.isInteger(data.volumePercent));
      if (data.greeting) data.greeting = {...data.greeting, profile:data.profile};
      broadcast('wake', data);
    } catch {
      store.event('wake', 'Oslovení se nepodařilo připravit.');
    } finally {
      preparingWake = false;
    }
  }
  const wake = new WakeService(onWake, store);
  const phone = new FamilyPhone(phoneSettings, wake, (type,state) => {
    if (state.status === 'incoming') {
      activeText?.abort();releaseLiveSession();endFamilyPlayback();reminders.release();
    }
    store.event('phone',state.message);
    broadcast(type,state);
  }, tools.volume);
  const reminders = new CalendarReminders(store, wake, broadcast);
  tools.calendarReminders = reminders;
  phone.recordings=recordings;
  const emergency=new Emergency(store.db,phone,(type,data)=>{if(type==='emergency')wake.pause(!!data.active,'emergency');broadcast(type,data);});
  let activeChat = false, activeText = null;
  const recentVoice=new Map();
  let liveOwner = null, liveConnected = false, liveBirthday = null;
  let liveExpires = 0;
  let liveExpiryTimer;
  let familyPlayback, familyTimer, synthesizingFamily = false;
  const photoDescriptions = new PhotoDescriptions(store,{fetcher,idle:()=>!activeChat && !liveOwner && !familyPlayback && !synthesizingFamily});
  store.gallery.onAdded=()=>photoDescriptions.schedule();
  function endFamilyPlayback() {
    clearTimeout(familyTimer);
    familyPlayback = null;
    wake.pause(false, 'family');
  }
  function releaseLiveSession() {
    clearTimeout(liveExpiryTimer);
    tools.notebookDeletion.cancel();
    recentVoice.clear();
    if (liveOwner && liveConnected) store.history.record('Konec rozhovoru', liveName, liveOwner);
    liveConnected = false;
    liveOwner = null;
    liveBirthday = null;
    liveExpires = 0;
    wake.pause(false, 'live');
  }
  let actualPort = null;
  let liveName = '';
  const json = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
  async function bytes(req, max) {
    let size = 0; const chunks = [];
    for await (const chunk of req) { size += chunk.length; if (size > max) throw new Error('Požadavek je příliš velký.'); chunks.push(chunk); }
    return Buffer.concat(chunks);
  }
  async function body(req, max = 256000) {
    return JSON.parse((await bytes(req, max)).toString('utf8') || '{}');
  }
  function authorized(req) {
    const expected = managementAllowed(req) ? managementToken : token;
    return req.headers['x-sisi-token'] === expected || req.headers['x-eva-token'] === expected;
  }
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    const allowed = [`127.0.0.1:${actualPort}`, `localhost:${actualPort}`, '127.0.0.1:4320'];
    if (!allowed.includes(req.headers.host)) return json(res, 403, { error: 'Nepovolený host.' });
    if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) return json(res, 403, { error: 'Nepovolený původ požadavku.' });
    if (req.headers['sec-fetch-site'] === 'cross-site') return json(res, 403, { error: 'Přístup z jiné stránky není povolen.' });
    const url = new URL(req.url, `http://${allowed[0]}`);
    const path = url.pathname;
    try {
      const management = managementAllowed(req);
      if (!management && managementPages.has(path)) {
        if (path === '/sprava' || path === '/rodina') { res.writeHead(303,{'Location':'/','Cache-Control':'no-store'}); return res.end(); }
        return json(res,404,{error:'Nenalezeno.'});
      }
      if (!management && (managementAPIs.has(path) || path.startsWith('/api/telegram/') || path.startsWith('/api/elevenlabs/'))) return json(res,403,{error:'Správa je dostupná pouze rodině přes soukromé spojení.'});
      if (req.method === 'GET' && path === '/api/bootstrap') return json(res, 200, { token:management ? managementToken : token, config: management ? store.publicConfig() : kioskConfig(store.publicConfig()), wake: wake.getState(), display: lastDisplay, webScreen:screen.state, familyDraft:tools.draft.view(), homeRequest:home.pending?.id, lastBook: store.books.resumeInfo(), phoneCall:phone.active ? phone.state : null, version: appVersion });
      if (req.method === 'GET' && path === '/api/health') return json(res, 200, { ok: true, service: 'sisi', version: appVersion });
      if (req.method === 'GET' && path === '/scene') {
        res.setHeader('X-Frame-Options', 'SAMEORIGIN');
        res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'; sandbox; frame-ancestors 'self'");
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(sceneDocument(lastDisplay?.kind === 'scene' ? lastDisplay.html : '<p>Žádná scéna.</p>'));
      }
      if (req.method === 'GET' && path === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        res.management = management;
        res.write(': connected\n\n'); clients.add(res);
        const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 15000);
        req.on('close', () => { clearInterval(heartbeat); clients.delete(res); }); return;
      }
      if (path.startsWith('/api/') && !authorized(req)) return json(res, 403, { error: 'Obnovte stránku; chybí přístupový token.' });
      if(path==='/api/setup'&&req.method==='GET')return json(res,200,{configured:store.config.setupComplete,aiKey:!!store.secrets.openai,person:!!store.config.vocative,wake:wake.getState(),telegram:telegram.info().linked,phone:phone.availability(),recordings:Object.keys(recordingCatalogue(store.config))});
      if(path==='/api/setup/audio'&&req.method==='POST'){
        const {id}=await body(req,512);if(typeof id!=='string'||!Object.hasOwn(recordingCatalogue(store.config),id))throw Error('Neznámá nahrávka.');
        const controller=new AbortController();res.once('close',()=>controller.abort());
        await recordings.ensure(id,{natural:true,signal:controller.signal});return json(res,200,{ok:true});
      }
      if(path==='/api/emergency'&&req.method==='GET')return json(res,200,emergency.state);
      if(['/api/emergency/start','/api/emergency/cancel'].includes(path)&&req.method==='POST'){
        if(req.headers.host==='127.0.0.1:4320')return json(res,403,{error:'Pouze místní displej.'});
        if(path.endsWith('/cancel'))return json(res,200,await emergency.cancel());
        if(phone.active)throw Error('Právě probíhá telefonní hovor.');
        activeText?.abort();releaseLiveSession();endFamilyPlayback();reminders.release();
        return json(res,200,emergency.start());
      }
      if(path==='/api/weather'&&req.method==='GET')return json(res,200,await store.weather.forecast());
      if(path==='/api/weather-search'&&req.method==='GET')return json(res,200,{places:await store.weather.search(url.searchParams.get('query'))});
      if(path==='/api/weather-settings'){
        if(req.method==='GET')return json(res,200,store.weather.location());
        if(req.method==='POST'){const location=store.weather.save(await body(req,2048));broadcast('weather-updated',{});return json(res,200,location);}
        return json(res,405,{error:'Nepodporovaný požadavek.'});
      }
      if(path==='/api/calendar-settings') {
        const version=entry=>createHash('sha256').update(JSON.stringify(entry)).digest('hex');
        if(req.method==='GET') {
          const agenda=store.calendar.agenda();
          const entries=store.calendar.items().map(entry=>({...entry,version:version(entry),nextDate:agenda.entries.find(n=>n.id===entry.id)?.startsOn||null}));
          return json(res,200,{today:agenda.today,entries});
        }
        if(req.method!=='POST')return json(res,405,{error:'Nepodporovaný požadavek.'});
        const input=await body(req,4096);
        if(!['save','cancel'].includes(input.action))throw Error('Neznámá úprava kalendáře.');
        const id=input.entry?.id;
        if(typeof id!=='string')throw Error('Neplatná položka kalendáře.');
        if(id){
          const current=store.calendar.items().find(n=>n.id===id);
          if(!current||input.version!==version(current))return json(res,409,{error:'Položka se mezitím změnila. Obnovte seznam a otevřete ji znovu; váš rozepsaný formulář zůstal zachovaný.'});
        }else if(input.action==='cancel')throw Error('Vyberte položku ke zrušení.');
        const result=input.action==='save'?store.calendar.save(input.entry):(store.calendar.cancel(id),{ok:true});
        if(id&&reminders.notice?.id===id)reminders.answer('release');
        broadcast('calendar-updated',{});broadcast('reminders-updated',{});
        return json(res,200,{...result,ok:true});
      }
      if(path==='/api/medicine-settings') {
        if(req.method==='POST'){store.medicines.save(await body(req,2048));broadcast('reminders-updated',{});return json(res,200,{ok:true});}
        return json(res,200,{medicines:store.medicines.settings(),history:store.medicines.view(Date.now(),true).entries});
      }
      if(path==='/api/notebook'&&req.method==='GET') {
        const id=url.searchParams.get('id');
        return json(res,200,id?{note:store.notebook.read(id)}:store.notebook.list({query:url.searchParams.get('query') || '',archived:url.searchParams.get('archived')==='true',offset:Number(url.searchParams.get('offset') || 0)}));
      }
      if(['/api/notebook/delete-ready','/api/notebook/delete-cancel'].includes(path)&&req.method==='POST') {
        if(managementHost&&management)return json(res,403,{error:'Pouze místní displej.'});
        const input=await body(req,1024);
        if(path.endsWith('cancel'))return json(res,200,{ok:tools.notebookDeletion.cancel(input.token)});
        const scope=input.owner&&input.owner===liveOwner&&Date.now()<liveExpires?input.owner:!input.owner&&typeof input.sessionId==='string'?'text:'+input.sessionId:'';
        return json(res,200,{ok:!!scope&&tools.notebookDeletion.ready(input.token,scope)});
      }
      if(path==='/api/notebook/delete' &&req.method==='POST') {
        if(managementHost&&management)return json(res,403,{error:'Mazání potvrďte na domácí obrazovce.'});
        const input=await body(req,1024);
        if(input.confirmed!==true)return json(res,400,{error:'Nejprve potvrďte smazání poznámky.'});
        const result=input.confirmation?tools.notebookDeletion.touch(input.confirmation,input.id,input.version):store.notebook.remove(input.id,input.version);
        broadcast('notebook-updated',{});return json(res,200,result);
      }
      if(['/api/notebook/focus' ,'/api/notebook/seen'].includes(path)&&req.method==='POST') {
        if(managementHost&&management)return json(res,403,{error:'Zápisník se ovládá na domácí obrazovce.'});
        const input=await body(req,1024);
        return json(res,200,path.endsWith('/seen')?{ok:notebookDisplay.receive(input.id,input.displayed)}:store.notebook.focus(input));
      }
      if(path==='/api/medicines'&&req.method==='GET')return json(res,200,store.medicines.view());
      if(path==='/api/medicines/seen'&&req.method==='POST') {
        if(req.headers.host==='127.0.0.1:4320')return json(res,403,{error:'Pouze místní displej.'});
        const {id,displayed}=await body(req,512);return json(res,200,{ok:medicineDisplay.receive(id,displayed)});
      }
      if(path==='/api/medicines/confirm'&&req.method==='POST') {
        if(req.headers.host==='127.0.0.1:4320')return json(res,403,{error:'Potvrzuje pouze uživatelka.'});
        const {ids}=await body(req,2048),result=store.medicines.confirm(ids);
        reminders.medicinesConfirmed(result.confirmed.map(d=>d.id));return json(res,200,result);
      }
      if(path==='/api/calendar/dismiss'&&req.method==='POST') {
        const n=await body(req,1024);
        const notice=store.calendar.pending().find(p=>p.id===n.id&&p.date===n.date&&p.revision===n.revision);
        if(!notice)throw Error('Připomínka už není aktuální.');
        store.calendar.acknowledge(notice,'dismiss');
        if(reminders.notice?.id===notice.id&&reminders.notice.date===notice.date)reminders.answer('release');
        broadcast('reminders-updated',{});return json(res,200,{ok:true});
      }
      if (path === '/api/phone-settings') {
        if (req.method === 'GET') return json(res,200,{...phoneSettings.status(),contacts:phoneSettings.contacts(),helpText:store.config.helpText});
        if (req.method === 'POST') {
          if (phone.active || emergency.state?.active) return json(res,409,{error:'Počkejte na konec telefonního hovoru nebo volání o pomoc.'});
          const input=await body(req,4096);const contacts=input.contacts===undefined?store.config.contacts:validateContacts(input.contacts);
          const helpText=input.helpText??store.config.helpText; if(typeof helpText!=='string'||!helpText.trim()||helpText.length>200)throw Error('Zadejte krátkou zprávu pro volání o pomoc.');
          const saved=phoneSettings.save(input);await store.update({contacts,helpText});broadcast('config',store.publicConfig());phone.configure();return json(res,200,{...saved,contacts,helpText});
        }
        return json(res,405,{error:'Nepodporovaný požadavek.'});
      }
      if (req.method === 'POST' && path === '/api/phone-start') {
        if (req.headers.host === '127.0.0.1:4320') return json(res,403,{error:'Pouze místní displej.'});
        const {owner,text} = await body(req,1024);
        if (!owner || owner !== liveOwner || !liveConnected || liveExpires <= Date.now()) {
          return json(res,409,{error:'Hlasový rozhovor už skončil.'});
        }
        const contact = requestedPhoneContact(text,store.config);
        if (!contact) return json(res,400,{error:'Vyslovte jméno člověka, kterému mám zavolat.'});
        if (phone.active || activeChat || reminders.timer || familyPlayback || synthesizingFamily || wake.answer) {
          return json(res,409,{error:'Telefon právě není připravený. Zkuste to znovu za chvíli.'});
        }
        if (!phoneSettings.credentials()?.[contact]) {
          return json(res,409,{error:'Telefonní číslo pro tento kontakt zatím není uložené.'});
        }
        phone.start(contact);
        return json(res,200,{ok:true});
      }
      if (req.method === 'POST' && ['/api/phone-ready','/api/phone-end','/api/phone-answer','/api/phone-listen','/api/phone-notify'].includes(path)) {
        if (req.headers.host === '127.0.0.1:4320') return json(res,403,{error:'Pouze místní displej.'});
        const {id} = await body(req,512);
        if (typeof id !== 'string') return json(res,400,{error:'Neplatný telefonní hovor.'});
        if (path === '/api/phone-ready' && liveOwner) return json(res,409,{error:'Předchozí zvukové spojení se neuvolnilo.'});
        if (path === '/api/phone-notify') {
          if (!phone.silenceForAnnouncement(id)) return json(res,200,{ok:false});
          try {await tools.volume.ring(id);}
          catch {await tools.volume.restoreRing(id).catch(()=>{});return json(res,503,{error:'Hlasitost zvonění se nepodařilo nastavit.'});}
          if(phone.session?.id!==id || phone.state.status!=='incoming') {
            await tools.volume.restoreRing(id).catch(()=>{});return json(res,200,{ok:false});
          }
          return json(res,200,{ok:true});
        }
        if (path === '/api/phone-listen') {
          // Start recognition only after the kiosk has finished its announcement.
          const ok=phone.session?.id===id && phone.state?.status==='incoming' && phone.session.started;
          if (ok) phone.listenForAcceptance(id).catch(()=>{});
          return json(res,200,{ok:!!ok});
        }
        return json(res,200,{ok:path === '/api/phone-ready' ? phone.ready(id) :
          path === '/api/phone-answer' ? phone.accept(id) : phone.hangup(id)});
      }
      if (path === '/api/photo-descriptions') {
        if (req.method === 'POST') {
          const change=await body(req,512);
          if(typeof change.enabled!=='boolean' || (change.retry!==undefined && typeof change.retry!=='boolean')) throw Error('Neplatná volba popisování fotek.');
          if(!change.enabled)await photoDescriptions.stop();
          broadcast('config',await store.update({photoDescriptionsEnabled:change.enabled}));
          if(change.retry)photoDescriptions.retry();
          if(change.enabled){photoDescriptions.start();photoDescriptions.schedule();}
        } else if(req.method !== 'GET') return json(res,405,{error:'Nepodporovaný požadavek.'});
        return json(res,200,photoDescriptions.status());
      }
      if (req.method === 'GET' && path === '/api/calendar') {
        return json(res,200,store.calendar.agenda({from:url.searchParams.get('from') || '',to:url.searchParams.get('to') || ''}));
      }
      if (req.method === 'POST' && path === '/api/calendar/seen') {
        if (req.headers.host === '127.0.0.1:4320') return json(res,403,{error:'Pouze místní displej.'});
        const {id,displayed} = await body(req,512);
        return json(res,200,{ok:calendarDisplay.receive(id,displayed)});
      }
      if (path.startsWith('/api/calendar/') && req.method === 'POST') {
        if (req.headers.host === '127.0.0.1:4320') return json(res,403,{error:'Pouze místní displej.'});
        if (path === '/api/calendar/claim') {
          const busy = phone.active || emergency.state?.active || activeChat || liveOwner || familyPlayback || synthesizingFamily || wake.answer;
          return json(res,200,{notice:busy ? null : reminders.claim()});
        }
        const {lease,action} = await body(req, 1024);
        if (typeof lease !== 'string') throw Error('Neplatná připomínka.');
        if (path === '/api/calendar/answer') return json(res,200,reminders.answer(action,lease));
        if (path === '/api/calendar/speech') {
          const controller = new AbortController();
          res.on('close', () => { if (!res.writableEnded) controller.abort(); });
          const wav = await reminders.speech(lease,controller.signal);
          if (res.destroyed) return;
          res.writeHead(200,{'Content-Type':'audio/wav','Cache-Control':'no-store'});
          return res.end(wav);
        }
      }
      if (path === '/api/wifi' && req.method === 'GET') return json(res,200,await wifi.status());
      if (path.startsWith('/api/wifi/') && req.method === 'POST') {
        if (req.headers.host === '127.0.0.1:4320') return json(res,403,{error:'Wi-Fi připojte přímo na displeji Raspberry.'});
        if (path === '/api/wifi/scan') return json(res,200,await wifi.status(true));
        if (path === '/api/wifi/connect') {
          if (activeChat || liveExpires > Date.now() || familyPlayback) return json(res,409,{error:'Nejprve ukončete rozhovor nebo počkejte na dočtení vzkazu.'});
          return json(res,200,await wifi.connect(await body(req,2048)));
        }
      }
      if (req.method === 'POST' && path === '/api/home-seen') {
        if (req.headers.host === '127.0.0.1:4320') return json(res,403,{error:'Pouze místní displej.'});
        const {id, displayed} = await body(req, 512);
        return json(res,200,{ok:home.receive(id, displayed)});
      }
      if (req.method === 'GET' && path === '/api/web/frame') {
        const {image,view} = await screen.frame(url.searchParams.get('id'));
        res.writeHead(200, {'Content-Type':'image/jpeg', 'X-Web-View':view, 'Cache-Control':'no-store'});
        return res.end(image);
      }
      if (req.method === 'POST' && path === '/api/web/input') {
        const input = await body(req, 2048);
        if (!['tap','back','forward','scroll_up','scroll_down'].includes(input.action)) throw Error('Neznámý pokyn z displeje.');
        return json(res, 200, await screen.act({...input,touch:true}));
      }
      if (req.method === 'POST' && path === '/api/audiobooks/progress') return json(res, 200, store.books.progress(await body(req, 2048)));
      if (req.method === 'GET' && path.startsWith('/api/audiobooks/audio/')) {
        const match = /^\/api\/audiobooks\/audio\/([a-z]+)\/(\d+)$/.exec(path);
        const book = match && store.books.book(match[1]);
        if (!book) return json(res,404,{error:'Kniha nebyla nalezena.'});
        const file = await store.books.chapter(book, Number(match[2]));
        if (res.destroyed) return;
        const size = (await stat(file)).size;
        res.writeHead(200, {'Content-Type':'audio/mpeg', 'Content-Length':size, 'Cache-Control':'no-store'});
        const stream = createReadStream(file);
        stream.on('error', error => res.destroy(error));
        res.on('close', () => stream.destroy());
        return stream.pipe(res);
      }
      if (req.method === 'POST' && path === '/api/telegram/config') return json(res,200,await telegram.configure((await body(req,1024)).token));
      if (req.method === 'POST' && path === '/api/telegram/pair') return json(res,200,telegram.pairing());
      if (req.method === 'POST' && path === '/api/telegram/disconnect') return json(res,200,await telegram.disconnect());
      if ((path.startsWith('/api/family/') || path === '/api/photo-seen') && req.headers.host === '127.0.0.1:4320') return json(res,403,{error:'Pouze místní displej.'});
      if (req.method === 'POST' && path === '/api/family/claim') {
        const message = phone.active || emergency.state?.active || activeChat || liveExpires > Date.now() || reminders.timer ? null : telegram.claim();
        if (message && lastDisplay?.kind === 'photo') broadcast('display', {kind:'clear'});
        return json(res, 200, {message});
      }
      if (req.method === 'POST' && path === '/api/family/presented') {
        const {id,lease,mode}=await body(req,1024);
        const ok = telegram.complete(id, lease, mode);
        if (ok) store.history.record(mode === 'spoken' ? 'Přehrání rodinného vzkazu' : 'Zobrazení rodinného vzkazu', store.config.name, lease);
        if (ok && familyPlayback === lease) {
          clearTimeout(familyTimer);
          familyTimer = setTimeout(endFamilyPlayback, 300);
        }
        return json(res,200,{ok});
      }
      if (req.method === 'POST' && path === '/api/family/speech') {
        const {id, lease} = await body(req,1024);
        const message = store.db.prepare('SELECT body,until_ms FROM family_inbox WHERE id=? AND lease=? AND until_ms>? AND presented IS NULL').get(id,lease,Date.now());
        if (!message) return json(res,404,{error:'Vzkaz není připravený.'});
        if (!store.secrets.openai || store.config.provider === 'demo') return json(res,503,{error:'Hlas asistenta není připojený.'});
        if (phone.active || emergency.state?.active || synthesizingFamily || familyPlayback || liveOwner || activeChat || reminders.timer) return json(res,409,{error:'Právě probíhá rozhovor nebo předčítání.'});
        const controller = new AbortController();
        res.on('close', () => { if (!res.writableEnded) controller.abort(); });
        synthesizingFamily = true;
        try {
          const wav = await synthesizeFamily(message.body, store.config, store.secrets.openai, controller.signal);
          if (res.destroyed) return;
          if (liveOwner || activeChat || message.until_ms <= Date.now()) return json(res,409,{error:'Předčítání skončilo.'});
          familyPlayback = lease;
          wake.pause(true, 'family');
          // The timer releases the local wake detector if the kiosk disappears before its receipt.
          familyTimer = setTimeout(endFamilyPlayback, Math.min(message.until_ms - Date.now(), 15000 + wav.length / 48));
          res.writeHead(200,{'Content-Type':'audio/wav','Cache-Control':'no-store'}); return res.end(wav);
        } finally { synthesizingFamily = false; }
      }
      if (req.method === 'GET' && path === '/api/photo-status') return json(res, 200, {id:lastDisplay?.kind === 'photo' ? lastDisplay.id : null, confirmedAt});
      if (req.method === 'POST' && path === '/api/photo-seen') {
        const seen = await body(req, 512);
        if (lastDisplay?.kind === 'photo' && seen.delivery === lastDisplay.delivery && seen.id === lastDisplay.id) confirmedAt ??= new Date().toISOString();
        return json(res, 200, {ok:true});
      }
      if (req.method === 'GET' && path === '/api/photos') return json(res, 200, store.gallery.list());
      if (req.method === 'GET' && path.startsWith('/api/photos/')) {
        const image = store.gallery.image(path.slice('/api/photos/'.length));
        if (!image) return json(res, 404, {error: 'Fotka v galerii chybí.'});
        res.writeHead(200, {'Content-Type':'image/jpeg', 'Content-Length':image.length, 'Cache-Control':'private, no-store'});
        return res.end(image);
      }
      if (req.method === 'POST' && path === '/api/photos') {
        const data = await new Response(await bytes(req, 4_100_000), {headers:{'Content-Type':req.headers['content-type'] || ''}}).formData();
        const file = data.get('photo');
        if (!file || typeof file.arrayBuffer !== 'function') throw new Error('Chybí fotka.');
        const photo = store.gallery.add(data.get('id'), data.get('title') ?? '', Buffer.from(await file.arrayBuffer()));
        broadcast('display', photo);
        return json(res, 201, photo);
      }
      if (req.method === 'POST' && path === '/api/photos/show') {
        const {id} = await body(req);
        const photo = store.gallery.show(id);
        broadcast('display', photo);
        return json(res, 200, photo);
      }
      if (req.method === 'POST' && path === '/api/birthday-played') {
        const {owner, day} = await body(req, 512);
        if (!liveBirthday || liveOwner !== owner || day !== liveBirthday || Date.now() >= liveExpires)
          return json(res, 409, {error:'Toto přání nepatří k právě otevřenému rozhovoru.'});
        store.history.birthdayPlayed(day);
        return json(res, 200, {ok:true});
      }
      if (req.method === 'POST' && path === '/api/voice-memory') {
        const {owner,item,role,text} = await body(req, 48000);
        if (!liveOwner || owner !== liveOwner || Date.now() >= liveExpires) return json(res, 409, {error:'Hlasová relace skončila.'});
        if (!['user','assistant'].includes(role) || typeof item !== 'string' || !item || item.length > 160)
          return json(res,400,{error:'Neplatná replika.'});
        if(role==='user'&&typeof text==='string'&&text.length<=16000){tools.notebookDeletion.observe(owner+'/'+item,text);recentVoice.set(item,text);if(recentVoice.size>20)recentVoice.delete(recentVoice.keys().next().value);}
        if (store.config.memoryEnabled && typeof text === 'string') store.history.add(owner, item, role, liveName, text);
        store.history.record(role === 'user' ? 'Hlasový vstup' : 'Hlasová odpověď', liveName, owner + '/' + item);
        return json(res, 200, {ok:true});
      }
      if (req.method === 'POST' && path === '/api/forget-history') {
        releaseLiveSession();
        store.history.clear(); agent.histories.clear(); tools.completed.clear(); activeText?.abort();
        broadcast('end-conversation', {});
        return json(res, 200, {ok:true});
      }
      if (req.method === 'GET' && path === '/api/elevenlabs/voices') return json(res, 200, eleven.catalogue());
      if (req.method === 'POST' && path === '/api/elevenlabs/sample') {
        const { voiceId } = await body(req, 1024);
        const audio = await eleven.play(voiceId);
        res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': audio.length, 'Cache-Control': 'no-store' });
        return res.end(audio);
      }
      if (req.method === 'GET' && path === '/api/status') return json(res, 200, { config: store.publicConfig(), wake: wake.getState(), events: store.events.slice(-30), interactions:store.history.recentInteractions(), memories: store.memories, helpRequests: store.helpRequests, telegram:telegram.info(), phoneCall:phone.active, emergencyActive:!!emergency.state?.active, phone:phone.availability(), activeChat, liveSession: liveExpires > Date.now() });
      if (path === '/api/guidance') {
        const fields = [...Object.keys(guidanceDefaults), 'autoFactsEnabled', 'followupEnabled'];
        const values = () => Object.fromEntries(fields.map(key=>[key,store.config[key]]));
        const version = () => createHash('sha256').update(JSON.stringify(values())).digest('hex');
        if (req.method === 'POST') {
          const input=await body(req);
          if (input.version !== version()) return json(res,409,{error:'Pokyny se mezitím změnily. Načtěte je znovu; rozepsané změny zatím zůstanou v polích.'});
          const patch=Object.fromEntries(fields.map(key=>[key,input.values?.[key]]));
          const updated=await store.update(patch);broadcast('config',updated);
        } else if (req.method !== 'GET') return json(res,405,{error:'Nepovolený požadavek.'});
        const profile=url.searchParams.get('profile') === 'sisi' ? 'sisi' : 'emil';
        const effective=instructions({...store.config,...profiles[profile]},store.memories,store.config.memoryEnabled ? store.history.recent() : [],!!store.gallery.current(),!!screen.state,tools.draft.view(),store.knowledge.context(), store.notebook.context());
        return json(res,200,{values:values(),defaults:guidanceDefaults,version:version(),operatingGuide:assistantGuide,effective,profile});
      }
      if (path === '/api/knowledge') {
        if (req.method === 'GET') return json(res,200,{facts:store.knowledge.list(),candidate:store.knowledge.candidate()});
        if (req.method !== 'POST') return json(res,405,{error:'Nepovolený požadavek.'});
        const input=await body(req);
        if (input.action==='forget') {
          if (store.knowledge.get(input.topic)?.version !== input.version) return json(res,409,{error:'Fakt se mezitím změnil. Načtěte paměť znovu.'});
          return json(res,200,store.knowledge.forget(input.topic));
        }
        if (input.action==='save') return json(res,200,{ok:true,fact:store.knowledge.learn(input.fact,{manual:true})});
        return json(res,400,{error:'Neznámá změna paměti.'});
      }
      if (req.method === 'POST' && path === '/api/config') {
        const input=await body(req); if((input.contacts!==undefined||input.helpText!==undefined)&&(phone.active||emergency.state?.active))return json(res,409,{error:'Počkejte na konec telefonního hovoru nebo volání o pomoc.'});
        const result = await store.update(input); broadcast('config', result); return json(res, 200, result);
      }
      if (req.method === 'POST' && path === '/api/forget') {
        const { id } = await body(req); store.commit({ memories: store.memories.filter(x => x.id !== id) }); return json(res, 200, { ok: true });
      }
      if (req.method === 'POST' && path === '/api/chat') {
        if (phone.active || emergency.state?.active) return json(res,409,{error:'Probíhá telefonní hovor nebo volání o pomoc.'});
        if (activeChat) return json(res, 409, { error: 'Ještě dokončuji předchozí odpověď.' });
        const { text, sessionId } = await body(req);
        if (typeof sessionId !== 'string' || sessionId.length > 100) return json(res, 400, { error: 'Neplatná relace.' });
        const controller = new AbortController();
        res.on('close', () => { if (!res.writableEnded) controller.abort(); });
        activeChat = true; activeText=controller;
        try {
          if (typeof text === 'string' && text.trim() && text.length <= 4000) store.history.record('Psaný dotaz', store.config.name);
          const result = await agent.respond(sessionId, text, { signal: controller.signal, emit: broadcast });
          store.history.record('Textová odpověď', store.config.name);
          if (!res.destroyed) json(res, 200, result);
        } finally { activeChat = false; activeText = null; }
        return;
      }
      if (req.method === 'POST' && path === '/api/family-draft/send') {
        const {revision} = await body(req, 512);
        const draft = tools.draft.view();
        if (!draft || revision !== draft.revision) return json(res,409,{error:'Vzkaz se změnil. Nejprve si přečtěte nový návrh.'});
        return json(res,200,await tools.run('send_family_message',{message:draft.message},{turn:'touch/'+randomUUID()}));
      }
      if (req.method === 'POST' && path === '/api/callback/listen') {
        if (req.headers.host === '127.0.0.1:4320') return json(res,403,{error:'Pouze místní displej.'});
        const {requestId}=await body(req,512);
        if (typeof requestId!=='string' || !/^[a-f0-9-]{36}$/.test(requestId)) return json(res,400,{error:'Neplatné potvrzení.'});
        const controller = new AbortController();
        res.once('close', () => controller.abort());
        if (res.destroyed) return;
        const answer = await wake.listenForAnswer(controller.signal,{
          onReady:()=>broadcast('callback-listening',{requestId,ready:true}),
          onUnclear:()=>broadcast('callback-listening',{requestId,ready:true,unclear:true}),
        });
        if (!res.destroyed) return json(res,200,{answer});
        return;
      }
      if (req.method === 'POST' && path === '/api/help') {
        const { reason = 'Žádost o spojení s rodinou', requestId } = await body(req);
        const callId = typeof requestId === 'string' && /^[a-f0-9-]{36}$/.test(requestId) ? 'callback/'+requestId : undefined;
        return json(res, 200, await tools.run('request_help', { reason }, {callId}));
      }
      if (req.method === 'POST' && path === '/api/volume') {
        return json(res, 200, await tools.run('set_volume', await body(req)));
      }
      if (req.method === 'POST' && path === '/api/tools') {
        const { name, args, callId, owner, turn: inputTurn } = await body(req);
        const turn = owner === liveOwner && Date.now() < liveExpires && typeof inputTurn === 'string' && inputTurn.length <= 160 ? owner+'/'+inputTurn : '';
        if (typeof callId !== 'string' || callId.length > 150) return json(res, 400, { error: 'Neplatné ID nástroje.' });
        const controller = new AbortController();
        res.on('close', () => { if (!res.writableEnded) controller.abort(); });
        const userText = turn && recentVoice.has(inputTurn) ? recentVoice.get(inputTurn) : turn && store.config.memoryEnabled ? store.db.prepare("SELECT text FROM conversation_turns WHERE session=? AND event=? AND role='user'").get(owner,inputTurn)?.text || '' : '';
        const result = await tools.run(name, args, { callId, signal: controller.signal, turn, userText });
        if (!res.destroyed) json(res, 200, result);
        return;
      }
      if (req.method === 'GET' && path === '/api/browser-shot') {
        const image = await browser.screenshot();
        if (!image) return json(res, 404, { error: 'Browser zatím nemá otevřenou stránku.' });
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' }); return res.end(image);
      }
      if (req.method === 'POST' && path === '/api/wake') {
        const { action } = await body(req);
        if (action === 'start' && !wake.getState().configured) throw new Error('Chybí konfigurace místního modelu oslovení.');
        if (action === 'start' || action === 'stop') await store.update({ wakeEnabled: action === 'start' });
        const state = action === 'start' ? wake.start() : action === 'stop' ? wake.stop() : action === 'pause' ? wake.pause(true) : action === 'resume' ? wake.pause(false) : null;
        if (!state) return json(res, 400, { error: 'Neplatná akce.' });
        broadcast('wake-status', state); return json(res, 200, state);
      }
      if (req.method === 'POST' && path === '/api/realtime') {
        const { sdp, owner, needsGreeting, greetingProfile, shortGreeting } = await body(req, 128000);
        if (phone.active || emergency.state?.active) return json(res,409,{error:'Probíhá telefonní hovor nebo volání o pomoc.'});
        if (!store.secrets.openai) return json(res, 400, { error: 'Pro živý hlas vložte OpenAI API klíč ve správě.' });
        if (store.config.provider === 'demo') return json(res, 400, { error: 'Nejprve ve správě přepněte z ukázky na AI.' });
        if (typeof sdp !== 'string' || !sdp.startsWith('v=0') || typeof owner !== 'string' || !owner || owner.length > 100) return json(res, 400, { error: 'Neplatná hlasová relace.' });
        if (liveOwner && liveExpires > Date.now()) return json(res, 409, { error: 'Hlasový rozhovor už běží v jiném okně.' });
        liveOwner = owner; liveExpires = Date.now() + 60000;
        const connectionAbort = new AbortController();
        res.on('close', () => {
          if (!res.writableEnded) {
            connectionAbort.abort();
            if (liveOwner === owner) { releaseLiveSession(); }
          }
        });
        const {name, voice} = store.config; liveName = name;
        const fd = new FormData();
        fd.set('sdp', sdp);
        fd.set('session', JSON.stringify({
          type: 'realtime', model: store.config.realtimeModel,
          instructions: instructions(store.config, store.memories, store.config.memoryEnabled ? store.history.recent() : [], !!store.gallery.current(), !!screen.state, tools.draft.view(), store.knowledge.context(), store.notebook.context()) + '\nMluv přirozenou současnou češtinou. Dodržuj délky samohlásek a českou větnou melodii. Čas a čísla vyslov jako v běžném rozhovoru. Mezi myšlenkami nech krátkou pauzu.',
          tools: toolDefinitions.map(t => ({ type: 'function', ...t })), tool_choice: 'auto',
          audio: { input: openingAudioInput, output: { voice, speed: speechSpeed(store.config) } },
          max_output_tokens: 1500,
        }));
        try {
          const response = await connectVoice(fetcher, { method: 'POST', headers: { Authorization: `Bearer ${store.secrets.openai}` }, body: fd, signal: AbortSignal.any([connectionAbort.signal, AbortSignal.timeout(30000)]) });
          if (!response.ok) { if (liveOwner === owner) releaseLiveSession(); return json(res, 502, { error: `Hlasová služba odmítla připojení (${response.status}). Zkontrolujte model, klíč a kredit.` }); }
          const answer = await response.text();
          if (connectionAbort.signal.aborted || res.destroyed) return;
          if (liveOwner !== owner) return json(res, 409, {error:'Hlasová relace skončila.'});
          const maxDuration = store.config.maxSessionMinutes * 60000;
          liveExpires = Date.now() + maxDuration;
          clearTimeout(liveExpiryTimer);
          // A closed or crashed kiosk may never deliver /api/realtime-end.
          liveExpiryTimer = setTimeout(() => {
            if (liveOwner === owner) releaseLiveSession();
          }, maxDuration);
          liveExpiryTimer.unref();
          liveConnected = true;
          const profile = profileId({name, voice});
          let greeting = null;
          if (needsGreeting === true && profile) {
            const birthday = store.history.birthdayGreeting(name);
            if (shortGreeting === true) greeting = {id:'ano',text:'Ano?',personalized:true,profile};
            else if (birthday) greeting = {...birthday, profile};
            else if (greetingProfile !== profile) greeting = {...store.history.nextGreeting(name), profile};
          }
          liveBirthday = greeting?.day ?? null;
          store.history.record('Začátek rozhovoru', name, owner, Date.now(), greeting?.id);
          wake.pause(true, 'live'); store.event('voice', 'Hlasová relace připojena.');
          return json(res, 200, { sdp: answer, expiresAt: liveExpires, name, voice, greeting });
        } catch (error) {
          if (liveOwner === owner) releaseLiveSession();
          if (connectionAbort.signal.aborted || res.destroyed) return;
          if (error instanceof TypeError || error.name === 'TimeoutError') {
            store.event('voice', 'Spojení s hlasovou službou se nepodařilo navázat.');
            return json(res, 503, { error: 'Teď se nemohu spojit s hlasovou službou. Za chvilku mě zkuste znovu oslovit.' });
          }
          throw error;
        }
      }
      if (req.method === 'POST' && path === '/api/realtime-end') {
        const { owner } = await body(req);
        if (owner === liveOwner) { releaseLiveSession(); store.event('voice', 'Hlasová relace ukončena.'); }
        return json(res, 200, { ok: true });
      }
      if (req.method === 'GET') {
        if (/^\/(?:voice-[a-z]{2,12}|pozdrav-(?:emil|sisi)-[a-z]{2,12})\.mp3$/.test(path)) {
          const recording=await recordings.read(path.slice(1,-4));
          res.writeHead(200,{'Content-Type':'audio/wav','Content-Length':recording.length,'Cache-Control':'no-store'});return res.end(recording);
        }
        const files = { '/setup.js':['setup.js','text/javascript'], '/contacts.js':['contacts.js','text/javascript'], '/callback-confirmation.js':['callback-confirmation.js','text/javascript'], '/poslech-pripraven.wav':['poslech-pripraven.wav','audio/wav'], '/ui-icons.js':['ui-icons.js','text/javascript'], '/notebook.js':['notebook.js','text/javascript'], '/weather.js':['weather.js','text/javascript'],'/weather-admin.js':['weather-admin.js','text/javascript'],'/emergency.js':['emergency.js','text/javascript'],'/medicines.js':['medicines.js','text/javascript'],'/calendar-admin.js':['calendar-admin.js','text/javascript'],'/medicine-admin.js':['medicine-admin.js','text/javascript'],'/phone-ringing.js':['phone-ringing.js','text/javascript'], '/calendar.js':['calendar.js','text/javascript'], '/wifi.js':['wifi.js','text/javascript'], '/screen-idle.js':['screen-idle.js','text/javascript'], '/guidance.js':['guidance.js','text/javascript'], '/family-draft.js':['family-draft.js','text/javascript'], '/dashboard.css':['dashboard.css','text/css'], '/keyboard.js':['keyboard.js','text/javascript'], '/web-screen.js':['web-screen.js','text/javascript'], '/audiobook.js': ['audiobook.js', 'text/javascript'], '/': ['index.html', 'text/html'], '/sprava': ['admin.html', 'text/html'], '/rodina': ['family.html', 'text/html'], '/family.js': ['family.js', 'text/javascript'], '/inbox.js':['inbox.js','text/javascript'], '/app.js': ['app.js', 'text/javascript'], '/admin.js': ['admin.js', 'text/javascript'], '/styles.css': ['styles.css', 'text/css'], '/core.js': ['core.js', 'text/javascript'] };
        if (files[path]) {
          const [file, mime] = files[path];
          const audioOrigins = path === '/sprava' ? ' https://api.us.elevenlabs.io https://storage.googleapis.com/eleven-public-prod/' : ' https://dts.podtrac.com https://croaod.cz https://portal.rozhlas.cz';
          res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; media-src 'self' blob:" + audioOrigins + "; img-src 'self' data: blob:; frame-src 'self' about:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
          res.writeHead(200, { 'Content-Type': mime==='audio/wav'?mime:`${mime}; charset=utf-8`, 'Cache-Control': 'no-store' }); return res.end(await readFile(join(root, 'public', file)));
        }
      }
      json(res, 404, { error: 'Nenalezeno.' });
    } catch (error) {
      const message = error.name === 'TimeoutError' ? 'Služba neodpověděla včas.' : error.message;
      if (!res.destroyed && !res.headersSent) json(res, 400, { error: message });
    }
  });
  return {
    server, store, tools, agent, wake, telegram, photoDescriptions, phone, emergency,
    async listen(port = 4317) { await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); }); actualPort = server.address().port; await tools.volume.restoreRing().catch(()=>{}); if(autoPhone)phone.listen(); telegram.start(); if(autoDescribePhotos)photoDescriptions.start(); if (store.config.wakeEnabled && wake.getState().configured) wake.start(); return `http://127.0.0.1:${actualPort}`; },
    async close() { tools.notebookDeletion.cancel(); await store.weather.close(); await emergency.close(); await photoDescriptions.stop(); home.finish(false); calendarDisplay.finish(false); medicineDisplay.finish(false); notebookDisplay.finish(false); await screen.home(); await store.radio.close(); await store.books.close(); clearInterval(slideTimer); await phone.close(); await tools.volume.close(); reminders.release(); endFamilyPlayback(); clearTimeout(liveExpiryTimer); await telegram.stop(); wake.stop(); for (const client of clients) client.end(); await browser.close(); await new Promise(resolve => server.close(resolve)); store.close(); },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const app = await createApp();
  const address = await app.listen(Number(process.env.PORT || 4317));
  console.log(`Sisi — domácí asistent\nLocal: ${address}\nSpráva: ${address}/sprava\nRežim: ${app.store.config.provider}`);
  const stop = async () => { await app.close(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
