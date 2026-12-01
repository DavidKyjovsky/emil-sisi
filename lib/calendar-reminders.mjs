import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { spokenCzech } from '../public/core.js';
import { calendarToday } from './calendar.mjs';
import { narrateSpeech } from './family-speech.mjs';

const shortDate = new Intl.DateTimeFormat('cs-CZ', {day:'numeric',month:'long',timeZone:'UTC'});

function announcement(notice) {
  if(notice.kind==='medicine')return 'Připomínka léků. '+notice.title+'. Až budete mít užití za sebou, oslovte mě a řekněte mi to, nebo stiskněte Lék podán přímo v připomínce.';
  const when = notice.kind === 'event' && notice.time
    ? (notice.date === calendarToday() ? ' Dnes' : ' ' + shortDate.format(new Date(notice.date))) +
      ' v ' + notice.time + (notice.location ? ', ' + notice.location : '') + '.'
    : notice.location ? ' Místo: ' + notice.location + '.' : '';
  return 'Připomínka. ' + notice.title.replace(/[.!?]$/u, '') + '.' + when;
}

function offlineVoice(text, signal) {
  return new Promise((resolve, reject) => {
    const voice = spawn('espeak-ng', ['-v', 'cs', '-s', '145', '--stdout', '--stdin'], {
      signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]),
    });
    const chunks = [];
    voice.stdout.on('data', bytes => chunks.push(bytes));
    voice.stderr.resume();
    voice.stdin.on('error', reject);
    voice.on('error', reject);
    voice.on('close', code => {
      const wav = Buffer.concat(chunks);
      if (code !== 0 || wav.length < 44 || wav.toString('ascii',36,40) !== 'data') {
        return reject(Error('Místní hlas není dostupný.'));
      }
      // eSpeak writes an open-ended WAV header when the output is a pipe.
      wav.writeUInt32LE(wav.length - 8, 4);
      wav.writeUInt32LE(wav.length - 44, 40);
      resolve(wav);
    });
    voice.stdin.end(spokenCzech(text));
  });
}

export class CalendarReminders {
  constructor(store, wake, broadcast) {
    this.store = store;
    this.wake = wake;
    this.broadcast = broadcast;
    this.notice = null;
    this.timer = null;
  }

  claim() {
    if (this.timer) return null;
    const due = this.store.medicines?.due() || this.store.calendar.due();
    if (!due) return null;
    this.notice = {...due, lease:randomUUID()};
    this.wake.pause(true, 'calendar');
    this.timer = setTimeout(() => {
      this.notice = null;
      this.release();
    }, 55000);
    this.timer.unref();
    return this.notice;
  }

  release() {
    clearTimeout(this.timer);
    this.timer = null;
    this.wake.pause(false, 'calendar');
  }

  medicinesConfirmed(ids) {
    if(this.notice?.kind==='medicine' && ids.includes(this.notice.id))this.answer('release');
    // The display can retain a notice after its speech lease expires or is replaced.
    this.broadcast('reminders-updated',{confirmedMedicines:ids});
  }

  async speech(lease, signal) {
    if (!this.timer || this.notice?.lease !== lease) throw Error('Připomínka už není připravená.');
    const text = announcement(this.notice);
    if (this.store.secrets.openai && this.store.config.provider !== 'demo') {
      try {
        return await narrateSpeech(text, this.store.config, this.store.secrets.openai,
          AbortSignal.any([signal, AbortSignal.timeout(9000)]));
      } catch { signal.throwIfAborted(); }
    }
    return offlineVoice(text, signal);
  }

  answer(action, lease) {
    if(!this.notice && lease===undefined && ['dismiss','snooze'].includes(action)) {
      const pending=this.store.calendar.pending();
      if(pending.length!==1)return {ok:false,message:'Upřesněte, kterou připomínku chcete potvrdit.',pending};
      this.notice={...pending[0],lease:randomUUID()};
    }
    if (!this.notice || (lease !== undefined && lease !== this.notice.lease) ||
        !['shown','dismiss','snooze','release'].includes(action)) {
      return {ok:false,message:'Žádná platná připomínka právě není otevřená.'};
    }
    const notice = this.notice;
    if (action === 'shown' && !this.timer) return {ok:true};
    if (action !== 'release') {
      try {
        if(notice.kind==='medicine') {
          if(action==='shown')this.store.medicines.shown(notice.id);
          else if(action==='dismiss')return {ok:false,message:'Užití léku potvrďte v přehledu Léky nebo výslovným potvrzením užití.'};
        } else this.store.calendar.acknowledge(notice, action);
        this.broadcast('reminders-updated',{});
      }
      catch (error) {
        if (action !== 'shown') throw error;
        this.notice = null;
        this.release();
        return {ok:false,message:error.message};
      }
    }
    if (action !== 'shown') {
      this.notice = null;
      this.broadcast('calendar-notice-close', {lease:notice.lease});
    }
    this.release();
    return {ok:true,message:action === 'snooze' ? 'Připomenu se za deset minut.' : 'Připomínka je potvrzená.'};
  }
}
