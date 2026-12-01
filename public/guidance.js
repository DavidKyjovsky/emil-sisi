export async function guidanceEditor(api) {
  const $=id=>document.getElementById(id), form=$('guidance-form'), editor=$('knowledge-form');
  let loaded, editing=null;
  for (const button of form.querySelectorAll('button')) button.disabled=true;
  const say=(id,text)=>$(id).textContent=text;
  function fill(values) {
    for (const key of ['commonGuidance','emilPersonality','sisiPersonality']) form.elements[key].value=values[key];
    for (const key of ['autoFactsEnabled','followupEnabled']) form.elements[key].checked=values[key];
  }
  async function preview() {
    const value=await api('/api/guidance?profile='+$('guidance-profile').value);
    say('effective-guide',value.effective);say('operating-guide',value.operatingGuide);
    return value;
  }
  form.onsubmit=async event=>{
    event.preventDefault();say('guidance-status','Ukládám…');
    const values=Object.fromEntries(['commonGuidance','emilPersonality','sisiPersonality'].map(key=>[key,form.elements[key].value]));
    for (const key of ['autoFactsEnabled','followupEnabled']) values[key]=form.elements[key].checked;
    try { loaded=await api('/api/guidance',{version:loaded.version,values});say('guidance-status','Pokyny jsou uložené. Použijí se v příštím hlasovém rozhovoru a při dalším psaném dotazu.');await preview(); }
    catch(error){say('guidance-status',error.message);}
  };
  $('guidance-defaults').onclick=()=>{for(const [key,value] of Object.entries(loaded.defaults))form.elements[key].value=value;say('guidance-status','Výchozí texty jsou vyplněné. Uložte je, pokud je chcete používat.');};
  $('guidance-preview').onclick=()=>preview().catch(error=>say('guidance-status',error.message));
  $('guidance-profile').onchange=$('guidance-preview').onclick;
  function edit(fact=null) {
    editing=fact;editor.reset();editor.hidden=false;
    for (const key of ['topic','text','eventDate','followupOn','question']) editor.elements[key].value=fact?.[key] || '';
    editor.elements.state.value=fact?.state || 'active';editor.elements.topic.readOnly=!!fact;
    say('knowledge-editor-title',fact?'Upravit fakt':'Přidat fakt');say('knowledge-editor-status','');editor.scrollIntoView({block:'nearest'});editor.elements.text.focus();
  }
  async function refreshFacts() {
    const {facts}=await api('/api/knowledge');const list=$('knowledge-list');list.replaceChildren();
    say('knowledge-status',facts.length ? 'Uloženo témat: '+facts.length : 'Zatím tu nejsou naučená fakta. Začnou přibývat z dalších rozhovorů.');
    for (const fact of facts) {
      const card=document.createElement('article');card.className='knowledge-card';
      const title=document.createElement('h3');title.textContent=fact.topic;card.append(title);
      for (const text of [fact.text,({active:'Aktuální / otevřené',resolved:'Vyřešené',avoid:'Toto téma neotvírat'})[fact.state],
        (fact.source==='rodina'?'Zápis ve správě':'Výrok uživatelky')+' · '+new Date(fact.updatedAt).toLocaleString('cs-CZ'),
        fact.eventDate?'Datum události: '+fact.eventDate:'',fact.question && fact.state==='active' && !fact.askedAt ? 'Navázání nejdříve '+fact.followupOn+': '+fact.question : '',fact.state!=='active' ? 'Navazování je pro toto téma uzavřené.' : fact.askedAt ? 'Na toto téma už se asistent zeptal. Automaticky otázku neopakuje.' : '']) {
        if (!text) continue;const p=document.createElement('p');p.textContent=text;card.append(p);
      }
      if (fact.quote) {const quote=document.createElement('blockquote');quote.textContent=fact.quote;card.append(quote);}
      const actions=document.createElement('div');actions.className='admin-buttons';
      const change=document.createElement('button');change.type='button';change.className='admin-button admin-secondary';change.textContent='Upravit';change.onclick=()=>edit(fact);
      const forget=document.createElement('button');forget.type='button';forget.className='admin-button admin-secondary';forget.textContent='Zapomenout';
      forget.onclick=async()=>{if(!confirm('Zapomenout fakt „'+fact.topic+'“? Přepis původního rozhovoru tím nebude smazaný.'))return;try {await api('/api/knowledge',{action:'forget',topic:fact.topic,version:fact.version});await refreshFacts();}catch(error){say('knowledge-status',error.message);}};
      actions.append(change,forget);card.append(actions);list.append(card);
    }
  }
  $('knowledge-new').onclick=()=>edit();$('knowledge-cancel').onclick=()=>editor.hidden=true;
  $('knowledge-refresh').onclick=()=>refreshFacts().catch(error=>say('knowledge-status',error.message));
  editor.onsubmit=async event=>{
    event.preventDefault();const fact=Object.fromEntries(['topic','text','eventDate','followupOn','question','state'].map(key=>[key,editor.elements[key].value]));fact.version=editing?.version || 0;
    try {await api('/api/knowledge',{action:'save',fact});editor.hidden=true;await refreshFacts();}
    catch(error){say('knowledge-editor-status',error.message);}
  };
  try {loaded=await preview();fill(loaded.values);for (const button of form.querySelectorAll('button')) button.disabled=false;await refreshFacts();}
  catch(error){say('guidance-status',error.message);}
}
