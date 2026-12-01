import {homeFace} from './ui-icons.js';
export function familyDraft({api, talk, context, home}) {
  const $ = id => document.getElementById(id);
  let draft = null, item = '', words = '', busy = false, errorText = '';
  const labels = {draft:'Návrh · zatím neodesláno',sending:'Odesílám vzkaz…',accepted:'Vzkaz byl odeslán rodině',unknown:'Odeslání se nepodařilo potvrdit',not_delivered:'Vzkaz se nepodařilo odeslat'};
  function render() {
    $('draft-panel').hidden = !draft || draft.visible === false;
    if ($('draft-panel').hidden) return;
    $('draft-status').textContent = labels[draft.status] || 'Návrh vzkazu';
    $('draft-message').textContent = draft.message || 'Nadiktujte mi, co chcete rodině napsat.';
    $('draft-message').classList.toggle('empty', !draft.message);
    $('draft-hint').textContent = errorText || (draft.status === 'draft' || draft.status === 'not_delivered'
      ? 'Můžete říct „oprav…“, „zruš vzkaz“ nebo „pošli to“.'
      : draft.status === 'unknown' ? 'Nevím, zda zpráva dorazila. Automaticky ji znovu neposílám.' : draft.status === 'accepted' ? 'Přijetí zprávy Telegramem nepotvrzuje její přečtení.' : 'Chvilku, prosím.');
    $('draft-send').disabled = busy || !draft.message || !['draft','not_delivered'].includes(draft.status);
    $('draft-cancel').disabled = busy || draft.status === 'sending';
    homeFace($('draft-cancel'),!['draft','not_delivered','sending'].includes(draft.status),'Zrušit vzkaz');
    $('draft-talk').hidden = !['draft','not_delivered'].includes(draft.status);
  }
  function clearPreview() { words=''; $('draft-live').textContent=''; $('draft-live').hidden=true; }
  function update(value) { draft=value; errorText=''; clearPreview(); render(); }
  function preview(event) {
    if (draft?.visible === false || draft?.status !== 'draft' || event.item_id !== item || draft.turn?.endsWith('/'+item)) return;
    if (event.type.endsWith('.failed')) { clearPreview(); return; }
    words = event.type.endsWith('.completed') ? event.transcript || '' : words+(event.delta || '');
    $('draft-live').textContent = 'Právě říkáte: '+words;
    $('draft-live').hidden = !words;
  }
  async function action(send) {
    if (busy || !draft) return;
    busy=true; render();
    try {
      const result = send ? await api('/api/family-draft/send',{revision:draft.revision})
        : await api('/api/tools',{name:'compose_family_message',args:{action:'cancel',message:''},callId:crypto.randomUUID(),...context()});
      if (result.ok === false) errorText=result.message || 'Vzkaz se nepodařilo odeslat.';
    } catch(error) {errorText=error.message;}
    finally {busy=false;render();}
  }
  $('draft-send').addEventListener('click',()=>action(true));
  $('draft-cancel').addEventListener('click',()=>['accepted','unknown'].includes(draft?.status) ? home() : action(false));
  $('draft-talk').addEventListener('click',talk);
  return {update,preview,start(id){item=id;clearPreview();},hide(){ if (draft) draft={...draft,visible:false}; render(); clearPreview(); },get awaitingConfirmation(){return draft?.visible!==false && !!draft?.message && ['draft','not_delivered'].includes(draft.status);},get visible(){return !$('draft-panel').hidden;}};
}
