import {NotebookDeletion} from './notebook-delete.mjs';
import { FamilyDraft } from './family-draft.mjs';
import { VolumeControl } from './volume.mjs';
import { randomUUID } from 'node:crypto';
import { profiles, profileId } from '../public/core.js';
import { webLookup } from './web-lookup.mjs';

function text(value, max, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`Neplatné pole ${label}.`);
  return value.trim();
}
export function safeSource(value) {
  if (value === '') return '';
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Zdroj musí být HTTPS odkaz.');
  return url.href;
}

export class ToolRunner {
  constructor(store, browser, emit = () => {}, telegram = null, fetcher = fetch, screen = null) { this.notebookDeletion = new NotebookDeletion(store.notebook,emit); store.notebook.deletion=this.notebookDeletion; this.draft = new FamilyDraft(store.db, emit); this.screen = screen; this.volume = new VolumeControl(store, emit); this.telegram=telegram; this.store = store; this.browser = browser; this.emit = emit; this.fetcher = fetcher; this.completed = new Map(); this.pending = new Map(); }
  async run(name, args, { signal, callId, turn = '', userText = '' } = {}) {
    if (signal?.aborted) throw new Error('Požadavek byl zrušen.');
    if (callId && this.completed.has(callId)) return this.completed.get(callId);
    if (callId && this.pending.has(callId)) return this.pending.get(callId);
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Neplatné argumenty nástroje.');
    const operation = this.execute(name, args, signal, callId, turn, userText);
    if (callId) this.pending.set(callId, operation);
    let result;
    try { result = await operation; } finally { if (callId) this.pending.delete(callId); }
    this.store.event('tool', name, { ok: result.ok !== false });
    if (callId) {
      this.completed.set(callId, result);
      if (this.completed.size > 200) this.completed.delete(this.completed.keys().next().value);
    }
    return result;
  }
  async execute(name, args, signal, callId, turn, userText) {
    if(this.notebookDeletion.pending&&(name!=='notebook'||!['request_delete','confirm_delete','cancel_delete','read','list'].includes(args.action)))this.notebookDeletion.cancel();
    switch (name) {
      case 'notebook': {
        const book=this.store.notebook;
        if(args.action==='request_delete') {
          const confirmation=this.notebookDeletion.begin(args.id,args.version,turn);
          await this.screen?.home();this.draft.hide();this.emit('display',{kind:'clear'});book.focus({mode:'read',id:args.id});
          this.notebookDisplay.finish(false);
          const shown=await this.notebookDisplay.request({action:'delete',noteId:args.id,confirmation:confirmation.token});
          if(!shown.displayed){this.notebookDeletion.cancel(confirmation.token);return {ok:false,message:'Potvrzení smazání se nepodařilo otevřít. Poznámka zůstává.'};}
          return {ok:true,needs_confirmation:true,notebookConfirmation:confirmation,message:confirmation.question};
        }
        if(args.action==='confirm_delete')return this.notebookDeletion.confirm(args.id,args.version,turn,userText);
        if(args.action==='cancel_delete'){this.notebookDeletion.cancel();return {ok:true,message:'Poznámka zůstává.'};}
        if(args.action==='list')return {ok:true,...book.list(args)};
        if(args.action==='read') {
          const note=book.read(args.id || undefined);
          return {ok:!!note,note,context:book.context(),message:note?'Poznámka načtena.':'Nejprve vyberte poznámku nebo ji vyhledejte.'};
        }
        if(['save','archive','restore'].includes(args.action)) {
          const note=args.action==='save'?book.save(args,callId || null):book.archive(args.id,args.version,args.action==='archive');
          book.focus({mode:'read',id:note.id});this.emit('notebook-updated',{});
          await this.screen?.home();this.draft.hide();this.emit('display',{kind:'clear'});
          this.notebookDisplay.finish(false);
          const shown=await this.notebookDisplay.request({action:'show',noteId:note.id});
          return {ok:true,saved:true,note,displayed:shown.displayed,message:args.action==='save'?'Poznámka je uložená v zápisníku.':args.action==='archive'?'Poznámka je odložená. Lze ji znovu obnovit.':'Poznámka je obnovená.'};
        }
        if(!['show','close'].includes(args.action))throw Error('Neznámý pokyn pro zápisník.');
        if(args.id&&!book.read(args.id))return {ok:false,message:'Poznámku se nepodařilo najít.'};
        if(args.action==='show') {await this.screen?.home();this.draft.hide();this.emit('display',{kind:'clear'});book.focus({mode:args.id?'read':'browse',id:args.id || ''});}
        this.notebookDisplay.finish(false);
        return this.notebookDisplay.request({action:args.action,noteId:args.id || '',query:args.query || '',archived:!!args.archived});
      }
      case 'get_weather': return this.store.weather.forecast();
      case 'medicines': {
        if(args.action==='confirm') {
          const result=this.store.medicines.voiceConfirm(args,userText);
          if(result.ok)this.calendarReminders.medicinesConfirmed(result.confirmed.map(d=>d.id));
          return result;
        }
        if(!['list','show','close'].includes(args.action))throw Error('Neznámý pokyn pro léky.');
        const view=this.store.medicines.view();
        if(args.action==='list')return {ok:true,...view};
        await this.screen?.home();this.draft.hide();this.emit('display',{kind:'clear'});
        this.medicineDisplay.finish(false);
        return {...view,...await this.medicineDisplay.request({action:args.action})};
      }
      case 'calendar_view': {
        if (args.action === 'close') {
          this.calendarDisplay.finish(false);
          return this.calendarDisplay.request({action:'close'});
        }
        if (!['list','show'].includes(args.action)) throw Error('Neznámý pokyn pro kalendář.');
        const agenda = this.store.calendar.agenda(args);
        if (args.action === 'show') {
          await this.screen?.home();
          this.draft.hide();
          this.emit('display', {kind:'clear'});
          this.calendarDisplay.finish(false);
          const receipt = await this.calendarDisplay.request({action:'show',from:agenda.from,to:agenda.to});
          return {...agenda, entries:agenda.entries.slice(0,40), total:agenda.entries.length, ...receipt};
        }
        return {...agenda, entries:agenda.entries.slice(0, 40), total:agenda.entries.length, ok:true};
      }
      case 'calendar_save': {
        const saved = this.store.calendar.save(args);
        this.emit('calendar-updated', {});
        return {...saved,ok:true};
      }
      case 'calendar_cancel':
        this.store.calendar.cancel(args.id);
        this.emit('calendar-updated', {});
        return {ok:true};
      case 'calendar_reminder':
        if (!['dismiss','snooze'].includes(args.action)) throw Error('Neznámý pokyn pro připomínku.');
        if(args.id){
          const notice=this.store.calendar.pending().find(n=>n.id===args.id&&n.date===args.date);
          if(!notice)return {ok:false,message:'Připomínka už není aktuální.'};
          this.store.calendar.acknowledge(notice,args.action);
          if(this.calendarReminders.notice?.id===notice.id&&this.calendarReminders.notice.date===notice.date)this.calendarReminders.answer('release');
          this.emit('reminders-updated',{});return {ok:true};
        }
        return this.calendarReminders.answer(args.action);
      case 'audiobook': return this.store.books.command(args.action, args.title, signal);
      case 'radio': return this.store.radio.command(args.action, args.query, signal);
      case 'recall_conversations':
        if (typeof args.query !== 'string' || args.query.length > 240) throw new Error('Neplatný dotaz do paměti.');
        return this.store.config.memoryEnabled ? { ok: true, results: this.store.history.search(args.query) } : { ok: false, message: 'Paměť rozhovorů je vypnutá.' };
      case 'set_conversation_memory':
        if (typeof args.enabled !== 'boolean') throw new Error('Neplatná volba paměti.');
        this.emit('config', await this.store.update({ memoryEnabled: args.enabled }));
        return { ok: true, enabled: args.enabled };
      case 'set_address_form':
        if (!['formal','informal'].includes(args.form)) throw new Error('Neznámá forma oslovení.');
        this.emit('config', await this.store.update({addressForm:args.form}));
        return {ok:true, form:args.form, message:args.form === 'informal' ? 'Dobře, budu ti tykat.' : 'Dobře, budu vám vykat.'};
      case 'search_photos': {
        const {photo,...result}=this.store.gallery.search(args);
        if (!photo) return {ok:true,...result,displayed:false,message:args.query?.trim() && (result.indexing.pending || result.indexing.failed) ? 'V dostupných popiscích jsem nic nenašel. Část fotografií ještě nemá automatický popis; výsledek podle obsahu nemusí být úplný. Zobrazení zůstalo beze změny.' : 'Pro toto téma a období jsem v galerii žádnou fotku nenašel. Zobrazení zůstalo beze změny.'};
        this.emit('display',photo);
        return {ok:true,...result,displayed:true,id:photo.id,caption:photo.title,addedAt:photo.at,automaticDescription:this.store.gallery.description(photo.id)};
      }
      case 'show_photo': {
        const photo = this.store.gallery.navigate(args.which);
        if (!photo && args.which === 'pause') return {ok:false, message:'Promítání právě neběží.'};
        if (!photo && args.which !== 'close') return { ok: false, message: 'V galerii zatím nejsou žádné fotky.' };
        this.emit('display', photo || { kind: 'clear' });
        return { ok: true, id:photo?.id || null, caption: photo?.title || '', addedAt:photo?.at || null, automaticDescription:photo?this.store.gallery.description(photo.id):null, closed: !photo, slideshow: this.store.gallery.playing, ...this.store.gallery.selectionInfo() };
      }
      case 'select_profile': {
        const id = args.profile;
        if (typeof id !== 'string' || !Object.hasOwn(profiles, id)) throw new Error('Vyberte Emila nebo Sisi.');
        if (profileId(this.store.config) !== id) {
          this.emit('config', await this.store.update(profiles[id]));
        }
        return { ok: true, ...profiles[id] };
      }
      case 'end_conversation':
        if (this.store.gallery.current()) this.emit('display', {kind:'clear'});
        this.emit('end-conversation', {}); return { ok: true, ended: true };
      case 'get_time': return { iso: new Date().toISOString(), local: new Intl.DateTimeFormat('cs-CZ', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Europe/Prague' }).format(new Date()), timezone: 'Europe/Prague' };
      case 'show_card': {
        const card = { kind: 'card', title: text(args.title, 90, 'title'), body: text(args.body, 900, 'body'), source: safeSource(args.source) };
        this.emit('display', card); return { ok: true, displayed: true };
      }
      case 'show_scene': {
        const scene = { kind: 'scene', title: text(args.title, 90, 'title'), html: text(args.html, 16000, 'html') };
        this.emit('display', scene); return { ok: true, displayed: true, scripts: false, network: false };
      }
      case 'set_volume': return this.volume.change({ level: args.level });
      case 'adjust_volume': return this.volume.change({ direction: args.direction });
      case 'learn_fact': {
        try { return {ok:true,fact:this.store.knowledge.learn(args,{userText,source:turn})}; }
        catch(error) { return {ok:false,error:error.message,actualUserStatement:userText.slice(0,4000)}; }
      }
      case 'recall_facts': return {ok:true,facts:this.store.knowledge.search(args.query)};
      case 'ask_followup': return this.store.knowledge.claim(args.topic);
      case 'forget_fact':
        if (args.explicitly_requested !== true) throw Error('Zapomenutí musí paní výslovně požadovat.');
        return this.store.knowledge.forget(args.topic);
      case 'remember': {
        if (args.explicitly_requested !== true) throw new Error('Poznámku lze uložit jen na výslovné přání.');
        const memory = { id: randomUUID(), text: text(args.text, 400, 'text'), at: new Date().toISOString() };
        this.store.commit({ memories: [...this.store.memories, memory].slice(-50) });
        return { ok: true, memory };
      }
      case 'read_family_message': return {message:this.telegram?.last() || null};
      case 'compose_family_message': return this.draft.edit(args.action, args.message, turn);
      case 'send_family_message': {
        const message = text(args.message, 2000, 'vzkaz');
        return this.draft.send(message, turn, id => this.telegram ? this.telegram.send('Vzkaz z domácího asistenta: '+message, id)
          : {ok:false,status:'not_delivered',channel:null,message:'Telegram není připojený. Vzkaz nebyl odeslán.'});
      }
      case 'request_help': {
        const help=name==='request_help';
        const body=text(help ? args.reason : args.message, help ? 500 : 2000, 'vzkaz');
        const result=this.telegram ? await this.telegram.send((help ? 'Prosba o spojení z domácího asistenta: ' : 'Vzkaz z domácího asistenta: ')+body,callId || randomUUID()) :
          {ok:false,status:'not_delivered',channel:null,message:'Rodinný kanál není připojený. Zpráva nebyla odeslána.'};
        this.store.history.record(help ? 'Žádost o spojení' : 'Požadavek na odeslání vzkazu', this.store.config.name, callId || randomUUID());
        if (help) {
          const request={id:randomUUID(),reason:body,at:new Date().toISOString(),status:result.status,channel:result.channel};
          this.store.commit({helpRequests:[...this.store.helpRequests,request].slice(-50)}); this.emit('help',request);
          const message = result.status === 'accepted' ? 'Žádost o zavolání byla rodině odeslána.' : result.message;
          return {...request,...result,message};
        }
        return result;
      }
      case 'web_lookup': return webLookup(text(args.query, 400, 'query'), this.store, signal, this.fetcher);
      case 'calculate': {
        const { a, b, operation } = args;
        if (!Number.isFinite(a) || !Number.isFinite(b)) throw new Error('Neplatné číslo.');
        const operations = { add: () => a + b, subtract: () => a - b, multiply: () => a * b, divide: () => a / b };
        if (!Object.hasOwn(operations, operation)) throw new Error('Neplatná operace.');
        const value = operations[operation]();
        if (!Number.isFinite(value)) throw new Error('Výsledek nelze vypočítat.');
        return { ok:true, value };
      }
      case 'web_open_visible': {
        const result = await this.screen.open(text(args.url,2048,'url'),args.id);
        const current = this.screen.current;
        if (args.photo === true && current?.state.id === args.id) return this.screen.focusPhoto(this.screen.view(current));
        return result;
      }
      case 'web_act': {
        if (typeof args.value !== 'string' || args.value.length > 4000) throw Error('Neplatná hodnota pro web.');
        return this.screen.act({action:args.action, view:args.view, ref:args.ref, value:args.value});
      }
      case 'web_home': {
        if (args.id && args.id !== this.screen?.state?.id) return {ok:false,displayed:false,message:'Zobrazená stránka se mezitím změnila.'};
        const closing = this.screen?.home(args.id);
        this.draft.hide();
        this.emit('display', {kind:'clear'});
        const receipt = this.home?.request() || {ok:false,displayed:false,message:'Návrat na hlavní obrazovku se nepodařilo potvrdit.'};
        await closing;
        return receipt;
      }
      case 'browser_find': return this.browser.find(text(args.phrase, 160, 'phrase'));
      case 'browser_open': return this.browser.open(text(args.url, 2048, 'url'), signal);
      case 'browser_search': return this.browser.search(text(args.query, 200, 'query'), signal);
      case 'browser_click': return this.browser.click(args.index, signal);
      case 'browser_read': return this.browser.read();
      default: throw new Error('Tento nástroj není povolen.');
    }
  }
}
