const weekday = new Intl.DateTimeFormat('cs-CZ', {
  weekday:'long', day:'numeric', month:'long', timeZone:'UTC',
});
const shortDay = new Intl.DateTimeFormat('cs-CZ', {day:'numeric',month:'numeric',timeZone:'UTC'});

function dayLabel(date, {today, tomorrow}) {
  if (date === today) return 'Dnes';
  if (date === tomorrow) return 'Zítra';
  const label = weekday.format(new Date(date));
  return label[0].toLocaleUpperCase('cs') + label.slice(1);
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function renderAgenda(container, agenda) {
  const content = document.createDocumentFragment();
  let date, list;
  for (const entry of agenda.entries) {
    if (date !== entry.startsOn) {
      date = entry.startsOn;
      const group = element('section', '', 'calendar-day');
      group.dataset.day = date === agenda.today ? 'today' : date === agenda.tomorrow ? 'tomorrow' : 'other';
      list = document.createElement('ol');
      group.append(element('h3', dayLabel(date,agenda)),list);
      content.append(group);
    }
    const row = document.createElement('li');
    const time = element('time', entry.time || 'Celý den');
    time.dateTime = date + (entry.time ? 'T' + entry.time : '');
    const details = element('div', entry.title, 'calendar-entry');
    if (entry.location) details.append(element('span',entry.location,'calendar-location'));
    if (entry.missed) details.append(element('span','Zmeškaná připomínka','calendar-location calendar-missed'));
    row.append(time,details);
    list.append(row);
  }
  if (!agenda.entries.length) content.append(element('p','V tomto období nic naplánováno.'));
  container.replaceChildren(content);
}

export function calendarScreen({api, token, ready, beforeOpen, holdMedia, volume, toast}) {
  const $ = id => document.getElementById(id);
  const dialog = $('calendar-dialog');
  const list = $('calendar-agenda');
  const banner = $('calendar-notice');
  let range = {}, viewVersion = 0, checkRunning = false, visibleNotice = null;
  let audioController, nextCheck = 0;

  async function refresh() {
    const version = ++viewVersion;
    const home = await api('/api/calendar');
    if (version !== viewVersion) return false;
    if(visibleNotice?.kind==='medicine') {
      const notice=visibleNotice, medicines=await api('/api/medicines');
      if(visibleNotice===notice && medicines.entries.some(d=>d.id===notice.id && d.status==='confirmed'))hideNotice(notice);
      if(version!==viewVersion)return false;
    }
    $('calendar-open').classList.toggle('notice-pending',!!home.pending?.length);
    const upcoming = home.entries.find(entry => !entry.time || entry.startsOn > home.today || entry.time >= home.time);
    $('calendar-next').textContent = upcoming
      ? [upcoming.startsOn <= home.tomorrow ? dayLabel(upcoming.startsOn,home) : shortDay.format(new Date(upcoming.startsOn)),upcoming.time,upcoming.title].filter(Boolean).join(' · ')
      : 'Události a připomínky';
    if (!dialog.open) return true;
    const displayed = range.from || range.to ? await api('/api/calendar?' + new URLSearchParams(range)) : home;
    if (!dialog.open || version !== viewVersion) return false;
    renderAgenda(list,displayed);
    for(const notice of [...(displayed.pending||[])].reverse()) {
      const row=element('section','','pending-reminder');row.append(element('strong',notice.title),element('p',[notice.date,notice.time].filter(Boolean).join(' · ')));
      const button=element('button','Beru na vědomí','home-button');button.onclick=async()=>{button.disabled=true;try{await api('/api/calendar/dismiss',notice);await refresh();}catch(e){toast(e.message);button.disabled=false;}};
      row.append(button);list.prepend(row);
    }
    return true;
  }

  async function open(from = '', to = '') {
    beforeOpen();
    range = {from,to};
    list.replaceChildren(element('p','Načítám kalendář…'));
    if (!dialog.open) dialog.showModal();
    try { return await refresh(); }
    catch (error) {
      if (dialog.open) list.replaceChildren(element('p',error.message));
      return false;
    }
  }

  function close() {
    if (dialog.open) dialog.close();
    viewVersion++;
  }

  async function setView({action,id,from,to}) {
    const changed = action === 'show' ? await open(from,to) : (close(),true);
    if (location.port === '4320') return;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const displayed = changed && !document.hidden && dialog.open === (action === 'show');
    await api('/api/calendar/seen',{id,displayed});
  }

  async function answer(action, notice) {
    const result = await api('/api/calendar/answer',{lease:notice.lease,action});
    if (!result.ok && action !== 'release') throw Error(result.message);
  }

  function hideNotice({lease} = {}) {
    if (!visibleNotice || (lease && visibleNotice.lease !== lease)) return;
    visibleNotice = null;
    banner.hidden = true;
    audioController?.abort();
  }

  async function playNotice(notice, signal) {
    const response = await fetch('/api/calendar/speech',{
      method:'POST',headers:{'Content-Type':'application/json','X-Sisi-Token':token()},
      body:JSON.stringify({lease:notice.lease}),signal,
    });
    if (!response.ok) throw Error('Hlasové připomenutí se nepodařilo načíst.');
    const blob = await response.blob();
    signal.throwIfAborted();
    if (!ready() || !volume()) return;
    const resume = holdMedia();
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    audio.volume = volume();
    try {
      await new Promise((resolve,reject) => {
        audio.onended = resolve;
        audio.onerror = reject;
        signal.addEventListener('abort',resolve,{once:true});
        audio.play().catch(reject);
      });
    } finally {
      audio.pause();
      URL.revokeObjectURL(url);
      resume();
    }
  }

  async function check() {
    if (checkRunning || !ready() || Date.now() < nextCheck || location.port === '4320') return;
    checkRunning = true;
    let notice;
    try {
      ({notice} = await api('/api/calendar/claim',{}));
      if (!notice) return;
      if (!ready()) { await answer('release',notice); return; }
      visibleNotice = notice;
      $('calendar-notice-title').textContent = notice.title;
      $('calendar-dismiss').hidden=notice.kind==='medicine';
      $('calendar-snooze').hidden=notice.kind==='medicine';
      $('medicine-notice-open').hidden=notice.kind!=='medicine';
      $('medicine-notice-confirm').hidden=notice.kind!=='medicine';
      $('calendar-notice-details').textContent = [
        ['event','medicine'].includes(notice.kind) && [shortDay.format(new Date(notice.date)),notice.time].filter(Boolean).join(' · '),
        notice.location,
      ].filter(Boolean).join(' · ');
      banner.hidden = false;
      audioController = new AbortController();
      const signal = AbortSignal.any([audioController.signal,AbortSignal.timeout(40000)]);
      if (volume()) await playNotice(notice,signal).catch(()=>{});
      if (visibleNotice === notice && !document.hidden) await answer('shown',notice);
      else if (visibleNotice === notice) { hideNotice(notice); await answer('release',notice); }
      nextCheck = Date.now() + 60000;
    } catch { /* If transport fails, the local lease expires and the reminder is retried. */ }
    finally { audioController = null; checkRunning = false; }
  }
  $('medicine-notice-confirm').addEventListener('click',async()=>{
    const notice=visibleNotice,button=$('medicine-notice-confirm');
    if(notice?.kind!=='medicine'||button.disabled)return;
    button.disabled=true;
    try {
      const result=await api('/api/medicines/confirm',{ids:[notice.id]});
      if(!result.ok)throw Error(result.message || 'Potvrzení se nepodařilo uložit.');
      hideNotice(notice);
    }catch(error){toast(error.message);}
    finally{button.disabled=false;}
  });

  for (const action of ['dismiss','snooze']) {
    $('calendar-' + action).addEventListener('click', async () => {
      if (!visibleNotice) return;
      const notice = visibleNotice;
      try { await answer(action,notice); hideNotice(notice); }
      catch (error) { toast(error.message); }
    });
  }
  $('calendar-open').addEventListener('click',() => open());
  $('calendar-close').addEventListener('click',close);
  document.addEventListener('visibilitychange',() => { if (document.hidden) audioController?.abort(); });
  setInterval(check,3000);
  setInterval(() => refresh().catch(()=>{}),10000);

  return {refresh,setView,hideNotice,medicinesConfirmed:ids=>{
    if(visibleNotice?.kind==='medicine' && ids?.includes(visibleNotice.id))hideNotice(visibleNotice);
  },interrupt:() => audioController?.abort(),get busy(){return checkRunning;}};
}
