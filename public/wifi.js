export function wifiScreen({api,ready,prepare}) {
  const $=id=>document.getElementById(id);
  const dialog=$('wifi-dialog'),input=$('wifi-password');
  let state=null,network=null,busy=false,upper=false,numeric=false;
  function note(text) {$('wifi-status').textContent=text;}
  function indicator(value) {
    const connected=value?.connected;
    const active=value?.networks?.find(item=>item.active);
    const signal=active?.signal;
    const known=typeof signal==='number' && Number.isFinite(signal);
    const level=connected && known ? (signal>=70?3:signal>=40?2:1) : 0;
    const status=connected===true?'connected':connected===false?'disconnected':'unknown';
    const label=connected===false?'Připojit Wi-Fi':'Wi-Fi';
    const description=status==='connected'
      ? 'Wi-Fi připojena'+(value.ssid?' k '+value.ssid:'')+'. '+(level ? 'Signál '+['','slabý','střední','silný'][level]+'.' : 'Sílu signálu zatím neznám.')
      : status==='disconnected'?'Wi-Fi odpojena. Připojit k síti.':'Stav Wi-Fi se nepodařilo ověřit.';
    $('wifi-open').dataset.connection=status;
    $('wifi-open').dataset.signal=String(level);
    $('wifi-label').textContent=label;
    $('wifi-open').setAttribute('aria-label',description);
    $('wifi-open').title=description;
    $('wifi-open').classList.toggle('needs-wifi',status==='disconnected');
    for(const arc of $('wifi-open').querySelectorAll('[data-wifi-arc]'))arc.toggleAttribute('hidden',Number(arc.dataset.wifiArc)>level);
    $('wifi-signal-dot').toggleAttribute('hidden',!level);
    $('wifi-signal-cross').toggleAttribute('hidden',status!=='disconnected');
    $('wifi-signal-unknown').toggleAttribute('hidden',status==='disconnected' || level>0);
  }
  function buttons() {
    $('wifi-refresh').disabled=busy;$('wifi-close').disabled=busy;$('wifi-back').disabled=busy;
    $('wifi-submit').disabled=busy;input.disabled=busy;
    for(const button of dialog.querySelectorAll('[data-key],.wifi-key-actions button'))button.disabled=busy;
  }
  function renderState(value) {
    state=value;
    $('wifi-open').hidden=!value.available || location.port==='4320';
    indicator(value);
    $('wifi-current').textContent=value.connected ? 'Připojeno k '+(value.ssid || 'Wi-Fi') : 'Vyberte síť, ke které se má asistent připojit.';
    $('wifi-networks').replaceChildren();
    for(const item of value.networks || []) {
      const button=document.createElement('button');button.type='button';button.className='wifi-network';
      const name=document.createElement('span'),detail=document.createElement('span');
      name.textContent=item.ssid;detail.className='wifi-network-detail';
      detail.textContent=item.active?'Připojeno':!item.supported?'Zvláštní přihlášení':(item.saved?'Uložená síť · ':'')+(item.security==='open'?'Bez hesla':'S heslem');
      button.append(name,detail);button.disabled=busy || item.active || !item.supported;
      button.addEventListener('click',()=>choose(item));$('wifi-networks').append(button);
    }
  }
  async function refresh(rescan=false) {
    if(!ready() || busy || (dialog.open && network))return;
    if(rescan){busy=true;buttons();note('Hledám dostupné sítě…');}
    try {
      const value=await api(rescan?'/api/wifi/scan':'/api/wifi',rescan?{}:undefined);
      busy=false;renderState(value);
      if(dialog.open)note(value.networks?.length ? '' : 'Žádná síť zatím není vidět. Zkuste Najít sítě znovu.');
    } catch {indicator(null);if(dialog.open)note('Seznam Wi-Fi se nepodařilo načíst. Zkuste Najít sítě znovu.');}
    finally{busy=false;buttons();}
  }
  function list() {
    network=null;input.value='';input.type='password';$('wifi-show').checked=false;
    $('wifi-list').hidden=false;$('wifi-entry').hidden=true;note('');
  }
  function choose(value) {
    network=value;input.value='';input.type='password';$('wifi-show').checked=false;
    $('wifi-selected').textContent=value.ssid;
    $('wifi-password-area').hidden=value.security==='open';
    $('wifi-password-hint').textContent=value.security==='open'?'Tato síť je bez hesla. Připojte ji jen tehdy, pokud ji znáte.':value.saved?'Heslo je uložené. Pro jiné heslo jej zadejte znovu.':'Zadejte heslo k Wi-Fi. Velká a malá písmena se rozlišují.';
    $('wifi-list').hidden=true;$('wifi-entry').hidden=false;
    note('');upper=false;numeric=false;keys();buttons();
    if(value.security!=='open')input.focus();
  }
  function insert(text) {
    if(busy)return;
    const start=input.selectionStart ?? input.value.length,end=input.selectionEnd ?? start;
    if(input.value.length-end+start+text.length>64)return;
    input.setRangeText(text,start,end,'end');input.focus();
  }
  function erase() {
    if(busy)return;
    const start=input.selectionStart ?? input.value.length,end=input.selectionEnd ?? start;
    input.setRangeText('',start===end?Math.max(0,start-1):start,end,'end');input.focus();
  }
  function keys() {
    const rows=numeric?['1234567890','!@#$%^&*()','-_=+[]{}<>','.,:;?/\\\'"`~|']:['qwertzuiop','asdfghjkl','yxcvbnm'];
    $('wifi-keys').replaceChildren();
    for(const row of rows) {
      const line=document.createElement('div');line.className='keyboard-row';
      for(const char of row) {
        const button=document.createElement('button');button.type='button';button.dataset.key=char;
        button.textContent=upper?char.toUpperCase():char;button.addEventListener('click',()=>insert(button.textContent));line.append(button);
      }
      $('wifi-keys').append(line);
    }
    $('wifi-case').textContent=upper?'A → a':'a → A';$('wifi-case').setAttribute('aria-pressed',String(upper));
    $('wifi-symbols').textContent=numeric?'Písmena':'123 / #';
  }
  function close() {
    if(busy)return;
    dialog.close();list();$('wifi-open').focus({preventScroll:true});
  }
  $('wifi-open').addEventListener('click',async()=>{await prepare();list();dialog.showModal();if(state)renderState(state);await refresh(true);});
  $('wifi-close').addEventListener('click',close);
  dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
  // Also clear credentials if a generic home command closes the dialog.
  dialog.addEventListener('close',()=>{input.value='';input.type='password';$('wifi-show').checked=false;});
  $('wifi-refresh').addEventListener('click',()=>refresh(true));
  $('wifi-back').addEventListener('click',()=>{if(!busy){list();refresh();}});
  $('wifi-show').addEventListener('change',()=>{
    const start=input.selectionStart,end=input.selectionEnd;
    input.type=$('wifi-show').checked?'text':'password';input.focus();input.setSelectionRange(start,end);
  });
  $('wifi-case').addEventListener('click',()=>{upper=!upper;keys();input.focus();});
  $('wifi-symbols').addEventListener('click',()=>{numeric=!numeric;keys();input.focus();});
  $('wifi-space').addEventListener('click',()=>insert(' '));$('wifi-erase').addEventListener('click',erase);
  for(const el of [$('wifi-keys'),$('wifi-key-actions')])el.addEventListener('pointerdown',event=>{if(event.target.closest('button'))event.preventDefault();});
  $('wifi-entry').addEventListener('submit',async event=>{
    event.preventDefault();if(busy || !network)return;
    const payload={ssid:network.ssid,password:input.value,allowOpen:network.security==='open'};
    input.value='';input.type='password';$('wifi-show').checked=false;
    busy=true;buttons();note('Připojuji k Wi-Fi… Může to trvat přibližně minutu.');
    try {
      const result=await api('/api/wifi/connect',payload);
      busy=false;
      if(result.ok){list();if(result.state)renderState(result.state);else await refresh();}
      note(result.message || 'Připojení se nepodařilo. Zkuste to znovu.');
    } catch(error) {note(error.message || 'Připojení se nepodařilo. Zkuste to znovu.');}
    finally{payload.password='';busy=false;buttons();}
  });
  setInterval(()=>refresh(),10000);
  return {refresh,get busy(){return busy;}};
}
