import { randomUUID } from 'node:crypto';
import { instructions, toolDefinitions } from './prompts.mjs';
import { profileId, wantsWebHome } from '../public/core.js';

export class Agent {
  constructor(store, tools, fetcher = fetch) { this.store = store; this.tools = tools; this.fetcher = fetcher; this.histories = new Map(); }
  async respond(sessionId, message, { signal, emit = () => {} } = {}) {
    if (typeof message !== 'string' || !message.trim() || message.length > 4000) throw new Error('Zpráva musí mít 1 až 4000 znaků.');
    const notebookTurn='text:'+sessionId+'/'+randomUUID();
    this.tools.notebookDeletion.observe(notebookTurn,message);
    if (wantsWebHome(message, !!(this.tools.screen?.state || this.store.gallery.current() || this.tools.draft.view()?.visible))) {
      const result = await this.tools.run('web_home', {}, {signal});
      return {text:result.message, demo:this.store.config.provider === 'demo'};
    }
    const address = message.trim().match(/^(?:prosím[, ]+)?(?:m[ůu]že(?:te|š) mi (tykat|vykat)|(tykej(?:te)?|vykej(?:te)?) mi)(?:[, ]+prosím)?[.!?]?$/iu);
    if (address) {
      const form = (address[1] || address[2]).toLowerCase().startsWith('ty') ? 'informal' : 'formal';
      const result = await this.tools.run('set_address_form', {form}, {signal});
      return {text:result.message, demo:this.store.config.provider === 'demo'};
    }
    const choice = message.trim().toLocaleLowerCase('cs').match(/^(?:prosím[, ]+)?(?:chci mluvit (?:s|se)|přepni(?:te)? na) (sisi|emilem|emila)[.!?]?$/u);
    if (choice) {
      const selected = await this.tools.run('select_profile', { profile: choice[1] === 'sisi' ? 'sisi' : 'emil' }, { signal });
      return { text: `Tady je ${selected.name}. O čem si ${this.store.config.addressForm === 'informal' ? 'chceš' : 'chcete'} popovídat?`, demo: this.store.config.provider === 'demo' };
    }
    const turn = notebookTurn;
    const config = { ...this.store.config };
    const epoch = this.store.history.generation;
    const record = result => {
      if (config.memoryEnabled && this.store.config.memoryEnabled && epoch === this.store.history.generation) {
        this.store.history.addPair(sessionId, randomUUID(), this.store.config.name, message, result.text);
      }
      return result;
    };
    if (config.provider === 'demo') return record(await this.demo(message, emit, turn));
    const key = this.store.secrets[config.provider];
    if (!key) throw new Error('Chybí API klíč. Připojte ho ve správě asistenta.');
    const previous = this.histories.get(sessionId) || [];
    const conversation = [...previous, { role: 'user', content: message }];
    const history = config.memoryEnabled ? this.store.history.recent(this.histories.has(sessionId) ? sessionId : '') : [];
    const result = config.provider === 'openai' ? await this.openai(config, key, conversation, signal, emit, history, turn) : await this.openrouter(config, key, conversation, signal, emit, history, turn);
    if (signal?.aborted) throw new Error('Požadavek byl zrušen.');
    if (epoch === this.store.history.generation) this.histories.set(sessionId, [...conversation, { role: 'assistant', content: result.text }].slice(-24));
    if (this.histories.size > 20) this.histories.delete(this.histories.keys().next().value);
    return record(result);
  }
  async post(url, key, body, signal) {
    const response = await this.fetcher(url, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.any([signal || new AbortController().signal, AbortSignal.timeout(45000)]) });
    const data = await response.json();
    if (!response.ok) throw new Error(`AI služba odmítla požadavek (${response.status}). Zkontrolujte klíč, model a kredit.`);
    return data;
  }
  async openai(config, key, conversation, signal, emit, history, turn) {
    const input = [...conversation];
    const sources = [];
    for (let round = 0; round < 6; round++) {
      const data = await this.post('https://api.openai.com/v1/responses', key, {
        model: config.model, instructions: instructions(this.store.config, this.store.memories, history, !!this.store.gallery.current(), !!this.tools.screen?.state, this.tools.draft.view(), this.store.knowledge.context(), this.store.notebook.context()), input,
        tools: [{ type: 'web_search' }, ...toolDefinitions.map(t => ({ type: 'function', ...t, strict: true }))],
        max_output_tokens: 2200, store: false,
      }, signal);
      if (!Array.isArray(data.output)) throw new Error('AI služba vrátila neúplnou odpověď.');
      input.push(...data.output);
      const calls = data.output.filter(x => x.type === 'function_call');
      for (const item of data.output) for (const part of item.content || []) for (const annotation of part.annotations || []) {
        if (annotation.type === 'url_citation') sources.push({ title: annotation.title, url: annotation.url });
      }
      if (!calls.length) {
        const text = data.output.filter(x => x.type === 'message').flatMap(x => x.content || []).filter(x => x.type === 'output_text').map(x => x.text).join('\n');
        if (!text) throw new Error('Model nevrátil mluvenou odpověď.');
        return { text, sources, demo: false, usage: data.usage };
      }
      for (const call of calls) {
        emit('tool', { name: call.name });
        let result;
        try { result = await this.tools.run(call.name, JSON.parse(call.arguments), { signal, callId: call.call_id, turn, userText:conversation.at(-1).content }); }
        catch (error) { result = { ok: false, error: error.message }; }
        if(result.notebookConfirmation)return {text:result.message,notebookConfirmation:result.notebookConfirmation,demo:false};
        if (result.playback || result.pauseBook) return {text:result.message, playback:result.playback, pauseBook:result.pauseBook, demo:false};
        input.push({ type: 'function_call_output', call_id: call.call_id, output: JSON.stringify(result) });
      }
    }
    throw new Error('Úkol překročil limit nástrojů. Zkuste jednodušší dotaz.');
  }
  async openrouter(config, key, conversation, signal, emit, history, turn) {
    const messages = [{ role: 'system', content: instructions(this.store.config, this.store.memories, history, !!this.store.gallery.current(), !!this.tools.screen?.state, this.tools.draft.view(), this.store.knowledge.context(), this.store.notebook.context()) }, ...conversation];
    for (let round = 0; round < 6; round++) {
      const data = await this.post('https://openrouter.ai/api/v1/chat/completions', key, {
        model: config.model, messages, tools: toolDefinitions.map(t => ({ type: 'function', function: t })), max_tokens: 1500,
      }, signal);
      const reply = data.choices?.[0]?.message;
      if (!reply) throw new Error('Model nevrátil odpověď.');
      messages.push(reply);
      if (!reply.tool_calls?.length) {
        if (typeof reply.content !== 'string' || !reply.content.trim()) throw new Error('Model nevrátil textovou odpověď.');
        return { text: reply.content, sources: [], demo: false, usage: data.usage };
      }
      for (const call of reply.tool_calls) {
        emit('tool', { name: call.function.name });
        let result;
        try { result = await this.tools.run(call.function.name, JSON.parse(call.function.arguments), { signal, callId: call.id, turn, userText:conversation.at(-1).content }); }
        catch (error) { result = { ok: false, error: error.message }; }
        if(result.notebookConfirmation)return {text:result.message,notebookConfirmation:result.notebookConfirmation,demo:false};
        if (result.playback || result.pauseBook) return {text:result.message, playback:result.playback, pauseBook:result.pauseBook, demo:false};
        messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
      }
    }
    throw new Error('Úkol překročil limit nástrojů.');
  }
  async demo(message, emit, turn) {
    const normalized = message.toLocaleLowerCase('cs').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (/^(ahoj|dobry den)[.!]?$/u.test(normalized.trim()) && profileId(this.store.config)) {
      const speaker = this.store.config.name;
      const greeting = this.store.history.nextGreeting(speaker);
      this.store.history.record('Pozdrav v ukázce', speaker, randomUUID(), Date.now(), greeting.id);
      return {text:greeting.text, demo:true};
    }
    const outgoing=message.trim().match(/^(?:vzkaz|napiš|pošli) (?:prosím )?rodině[,: ]+(.+)$/iu);
    if (outgoing) return {text:(await this.tools.run('compose_family_message',{action:'start',message:outgoing[1]},{turn})).message,demo:true};
    if (/^(?:(?:prosim|emile|sisi)[, ]+)?(?:pust|prehra|stahni|stahnete|pokrac|cti|predcit|poslouch|chci poslouchat|zastav|pozastav|prerus|jake|co mas|nabidni|vyjmenuj|jakou mas)/.test(normalized) && /audioknih|kniz(?:ce|e|k)|knih[auy]|babick[au]|ceske pohadky|(?:ve? )?cteni/.test(normalized)) {
      const title = /babick[au]/.test(normalized) ? 'Babička' : /pohadk/.test(normalized) ? 'České pohádky' : '';
      let action = 'list';
      if (/od zacatku/.test(normalized)) action = 'restart';
      else if (/stahni|stahnete/.test(normalized)) action = 'download';
      else if (/zastav|pozastav|prerus/.test(normalized)) action = 'pause';
      else if (/pust|pokrac|prehra|predcit|poslouch|cti/.test(normalized)) action = 'play';
      const result = await this.tools.run('audiobook', {action,title});
      return {text:result.message || 'Na výběr je ' + result.books.map(b=>b.title).join(' a ') + '.', playback:result.playback, pauseBook:result.pauseBook, demo:true};
    }
    const shortGalleryCommand = /^(?:(?:jeste|uz|prosim) )?(?:dalsi|zpatky|predchozi|staci|nech tuhle|pozastav)(?: prosim)?[.!?]?$/u;
    if (/fotk|fotogr|galeri|promit/.test(normalized) ||
        (shortGalleryCommand.test(normalized) && this.store.gallery.current())) {
      let which = 'latest';
      if (/pozastav|nech tuhle/.test(normalized)) which = 'pause';
      else if (/zavri|schovej|staci|ukonci|zastav/.test(normalized)) which = 'close';
      else if (/predchozi|zpatky/.test(normalized)) which = 'previous';
      else if (/dalsi/.test(normalized)) which = 'next';
      else if (/promit|pust|stridej/.test(normalized)) which = 'slideshow';
      else if (/nahod|preskacku|nejak/.test(normalized)) which = 'shuffle';
      const photo = await this.tools.run('show_photo', { which });
      const reply = which === 'slideshow' ? 'Pouštím rodinné fotky.' : photo.caption || 'Galerie je zavřená.';
      return { text: photo.message || reply, demo: true };
    }
    if (/^(zavolej|spoj)/.test(normalized)) return {text:'Tento psaný požadavek telefonní hovor nespustil. Pro zavolání použijte hlasový povel „Hej Emile, zavolej prvnímu kontaktu“ nebo „Hej Sisi, zavolej druhému kontaktu“ podle požadovaného kontaktu. Žádná zpráva nevznikla, nikomu se neodeslala.',demo:true};
    if (/co (?:mi )?(?:psal|pise) david/.test(normalized)) {
      const result=await this.tools.run('read_family_message',{});
      return {text:result.message ? 'Rodina píše: '+result.message.body : 'Zatím tu není předaný vzkaz od rodiny.',demo:true};
    }
    if (/^(?:prosím )?(?:požádej o pomoc|potřebuji pomoc|potrebuji pomoc|pozadej o pomoc)/i.test(normalized)) {
      return {text:(await this.tools.run('request_help',{reason:message})).message,demo:true};
    }
    if (/kolik|hodin|datum|den je/.test(normalized)) {
      const t = await this.tools.run('get_time', {});
      await this.tools.run('show_card', { title: 'Dnes je', body: t.local, source: '' });
      return { text: `Teď je ${t.local}.`, demo: true };
    }
    if (/animac|obraz|scen|zahrad/.test(normalized)) {
      await this.tools.run('show_scene', { title: 'Malá zahrada', html: '<style>body{margin:0;display:grid;place-items:center;min-height:140px;background:#e8efe5;font:20px Georgia;color:#355745} .flower{font-size:55px;animation:sway 4s ease-in-out infinite alternate;transform-origin:bottom} p{margin:8px 0} @keyframes sway{to{transform:rotate(9deg)}} @media(prefers-reduced-motion:reduce){.flower{animation:none}}</style><main><div class="flower" role="img" aria-label="Květina">🌷</div><p>Chvilka pro radost.</p></main>' });
      return { text: 'Tady je malá animovaná zahrada. Je to ukázka toho, co může asistent připravit na obrazovce.', demo: true };
    }
    if (/hezke|dobr|zprav|povid|pribeh/.test(normalized)) {
      await this.tools.run('show_card', { title: 'Malá radost', body: 'Které místo máte nejraději na procházku?', source: '' });
      return { text: 'V této ukázce ještě nevyhledávám skutečné zprávy. Můžeme ale začít příjemnou otázkou: které místo máte nejraději na procházku?', demo: true };
    }
    if (/hlasit|potich|tiseji|zesil|ztis|pridej|uber|neslysim|nahlas/.test(normalized)) {
      const quieter = /tiseji|potich|ztis|uber|moc nahlas|prilis nahlas/.test(normalized);
      const result = await this.tools.run('adjust_volume', { direction: quieter ? 'quieter' : 'louder' });
      return { text: `Hlasitost je na ${result.percent} procentech.`, demo: true };
    }
    return { text: `Jsem ${this.store.config.name}. Teď běžím v ukázkovém režimu. Můžete vyzkoušet čas, malou animaci nebo žádost o spojení s rodinou.`, demo: true };
  }
}
