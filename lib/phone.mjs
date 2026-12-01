import {defaultContacts} from '../public/contacts.js';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { connect } from 'node:net';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';

const host = 'sip.odorik.cz';
const contacts=Object.fromEntries(defaultContacts.map(c=>[c.id,{name:c.name,dative:c.callAs}]));
const statuses = {preparing:'Připravuji telefonní hovor.',connected:'Telefonní hovor je spojený.',
  finished:'Hovor skončil.',failed:'Telefonní hovor se nepodařilo spojit.'};

export function callerContact(uri, credentials) {
  const raw = String(uri || '').match(/^sips?:([+\d]+)@/iu)?.[1];
  if (!raw) return 'unknown';
  const number = raw.replace(/^00/u,'+').replace(/^(\d{9})$/u,'+420$1');
  return Object.keys(contacts).find(key=>credentials?.[key] === number) || 'unknown';
}

export class FamilyPhone {
  constructor(settings, wake, emit, volume) {
    Object.assign(this,{settings,wake,emit,volume});
    this.state = this.session = this.transport = null;
    this.keepRegistered = false;
    this.closed = false;
    this.retryDelay = 2000;
  }
  get active() { return !!this.session; }
  availability() { return {configured:!!this.settings.credentials(),registered:!!this.transport?.registered}; }
  publish(status,message=statuses[status]) {
    this.state = {status,message,contact:this.session?.contact.name || this.state?.contact,
      caller:this.session?.caller || this.state?.caller, direction:this.session?.direction || this.state?.direction,
      id:this.session?.id || this.state?.id,alert:!!this.session?.alert,messagePlayed:!!this.session?.messagePlayed};
    this.emit('phone-call',this.state);
  }
  listen() {
    this.keepRegistered = true;
    if (!this.closed && this.settings.credentials()) this.ensureTransport().catch(()=>{});
  }
  configure() {
    if (this.active) throw Error('Počkejte na konec telefonního hovoru.');
    if (this.transport) this.dropTransport(this.transport);
    clearTimeout(this.retry);
    if (this.keepRegistered) this.listen();
  }
  start(recipient='david', {alert=false}={}) {
    if (this.active || this.closed) return;
    const credentials=this.settings.credentials(),contact=(this.settings.contacts?.() || defaultContacts).map(c=>({...c,dative:c.callAs})).find(c=>c.id===recipient);
    if (!contact) return;
    if (!credentials?.[recipient]) return this.publish('failed','Číslo pro kontakt '+contact.name+' zatím není nastavené.');
    const session=this.session={id:randomUUID(),contact,number:credentials[recipient],alert,direction:'outgoing',controller:new AbortController()};
    this.wake.pause(true,'phone');
    this.publish('preparing');
    session.timer=setTimeout(()=>this.finish(session,'failed','Displej se nepodařilo připravit k hovoru.'),6500);
  }
  ready(id) {
    const session=this.session;
    if (!session || session.id!==id || session.started) return false;
    session.started=true;
    if (session.direction==='incoming') return true;
    clearTimeout(session.timer);
    this.dial(session).catch(()=>this.finish(session,'failed','Spojení s telefonní službou se nepodařilo.'));
    return true;
  }
  async dial(session) {
    const transport=await this.ensureTransport();
    if (this.session!==session || session.hangingUp) return;
    if(session.alert) {
      await this.request(transport,'ausrc','aufile,'+fileURLToPath(new URL('../audio/silence.wav',import.meta.url)));
      if(this.session!==session||session.hangingUp||session.finishing)return;
    }
    this.publish('calling','Volám '+session.contact.dative+'.');
    session.timer=setTimeout(()=>this.hangup(session.id,'unanswered','Telefonní hovor nikdo nepřijal.'),45000);
    this.send(transport,'dial','sip:'+session.number.replace(/^\+/u,'00')+'@'+host+';transport=tls','dial');
  }
  async ensureTransport() {
    if (this.closed) throw Error('Phone closed');
    if (this.transport) return this.transport.ready;
    clearTimeout(this.retry);
    const credentials=this.settings.credentials();
    if (!credentials) throw Error('Phone not configured');
    const transport=this.transport={credentials,controller:new AbortController(),registered:false};
    transport.ready=this.openTransport(transport).then(()=>transport).catch(error=>{
      this.dropTransport(transport);
      throw error;
    });
    return transport.ready;
  }
  async openTransport(transport) {
    await this.cleanup;
    const {line,password}=transport.credentials,signal=transport.controller.signal;
    signal.throwIfAborted();
    const path=transport.path=await mkdtemp(join(process.env.XDG_RUNTIME_DIR || tmpdir(),'sisi-odorik-'));
    if (signal.aborted) {await rm(path,{recursive:true,force:true});signal.throwIfAborted();}
    const config=[
      'sip_listen 0.0.0.0:0','sip_trans_def tls','sip_verify_server yes','sip_cafile /etc/ssl/certs/ca-certificates.crt',
      'call_local_timeout 60','call_max_calls 1','redial_attempts 0',
      'audio_path /usr/share/baresip','audio_player alsa,pulse','audio_source alsa,pulse','audio_alert alsa,pulse',
      // The kiosk announces incoming calls, then leaves quiet space for local voice acceptance.
      'ring_aufile /dev/null','callwaiting_aufile /dev/null',
      'module_path /usr/lib/baresip/modules','module g711.so','module alsa.so','module srtp.so','module aufile.so',
      'module_tmp account.so','module_app menu.so','module_app ctrl_tcp.so','ctrl_tcp_listen 127.0.0.1:4319',
    ].join('\n')+'\n';
    const account='<sip:'+line+'@'+host+';transport=tls>;auth_user='+line+';auth_pass='+password+
      ';regint=120;answermode=manual;sip_autoanswer=no;audio_codecs=PCMA/8000/1,PCMU/8000/1;mediaenc=srtp\n';
    await writeFile(join(path,'config'),config,{mode:0o600});
    await writeFile(join(path,'accounts'),account,{mode:0o600});
    signal.throwIfAborted();
    const child=transport.child=spawn('/usr/bin/baresip',['-4','-f',path],{stdio:['ignore','pipe','ignore']});
    // Never retain or log raw SIP output, which contains account and caller details.
    child.stdout.on('data',()=>{});
    child.once('error',()=>this.dropTransport(transport));
    child.once('close',()=>this.dropTransport(transport));
    transport.socket=await this.controlSocket(signal);
    this.receive(transport);
    this.send(transport,'reginfo',undefined,'registration');
    const deadline=Date.now()+13000;
    while (!transport.registered && Date.now()<deadline) {
      await delay(500,undefined,{signal});
      // Older ctrl_tcp can miss REGISTER_OK while loading its account module.
      if (!transport.registered) this.send(transport,'reginfo',undefined,'registration');
    }
    if (!transport.registered) throw Error('SIP registration failed');
  }
  async controlSocket(signal) {
    for (let attempt=0;attempt<22;attempt++) {
      signal.throwIfAborted();
      const socket=connect({port:4319,host:'127.0.0.1',signal});
      const connected=await new Promise(resolve=>{socket.once('connect',()=>resolve(true));socket.on('error',()=>resolve(false));});
      if (connected) return socket;
      socket.destroy();await delay(150,undefined,{signal});
    }
    throw Error('Telefonní klient není dostupný.');
  }
  send(transport,command,params,token) {
    if (!transport?.socket || transport.socket.destroyed) return false;
    const message=JSON.stringify({command,params,token});
    transport.socket.write(Buffer.byteLength(message)+':'+message+',');return true;
  }
  request(transport,command,params) {
    transport.requests ||= new Map();
    const token=randomUUID();
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{transport.requests.delete(token);reject(Error('Telefonní klient neodpověděl.'));},4000);
      transport.requests.set(token,{resolve:event=>{clearTimeout(timer);transport.requests.delete(token);
        if(event.ok && !/no such|no config|error|failed/iu.test(event.data||''))resolve(event);else reject(Error('Telefonní zvuk se nepodařilo připravit.'));
      },reject:()=>{clearTimeout(timer);transport.requests.delete(token);reject(Error('Telefonní spojení skončilo.'));}});
      if(!this.send(transport,command,params,token))transport.requests.get(token).reject();
    });
  }
  async playAlert(session,transport) {
    try {
      const audio=this.recordings?await this.recordings.helpAudio():{path:fileURLToPath(new URL('../audio/help.wav',import.meta.url)),durationMs:19000};
      if(this.session!==session||session.hangingUp||session.finishing)return;
      await this.request(transport,'ausrc','aufile,'+audio.path);
      if(this.session!==session||session.hangingUp||session.finishing)return;
      session.timer=setTimeout(()=>{
        session.messagePlayed=true;this.hangup(session.id,'finished','Hlasová zpráva byla přehrána do hovoru.');
      },audio.durationMs);
    }catch {if(this.session===session&&!session.finishing)this.hangup(session.id,'failed','Hlasovou zprávu se nepodařilo přehrát.');}
  }
  receive(transport) {
    let pending=Buffer.alloc(0);
    transport.socket.on('close',()=>this.dropTransport(transport));
    transport.socket.on('data',data=>{
      pending=Buffer.concat([pending,data]);
      while (pending.length) {
        const colon=pending.indexOf(58);
        if (pending.length>1_000_000 || colon>9) return this.dropTransport(transport);
        if (colon===-1) break;
        const length=Number(pending.subarray(0,colon).toString()),end=colon+1+length;
        if (!Number.isSafeInteger(length)||length<1||length>500000) return this.dropTransport(transport);
        if (pending.length<=end) break;
        if (pending[end]!==44) return this.dropTransport(transport);
        try {this.onEvent(transport,JSON.parse(pending.subarray(colon+1,end)));} catch { /* Invalid event. */ }
        pending=pending.subarray(end+1);
      }
    });
  }
  onEvent(transport,event) {
    if (transport!==this.transport) return;
    if(event.response && transport.requests?.has(event.token)){transport.requests.get(event.token).resolve(event);return;}
    if (event.type==='REGISTER_OK' || (event.token==='registration' && event.ok && /\bOK\s+Expires\s+[1-9]\d*s/iu.test(String(event.data || '').replace(/\x1b\[[0-9;]*m/gu,'')))) {
      transport.registered=true;this.retryDelay=2000;
    }
    if (event.type==='REGISTER_FAIL' || event.type==='UNREGISTERING') {
      transport.registered=false;
      // Let a connected call finish; otherwise rebuild a stale registration.
      if (!this.active) return this.dropTransport(transport);
    }
    if (event.type==='CALL_INCOMING') {
      if (this.active) {
        if (this.session.direction==='outgoing' && !this.session.sipId) this.send(transport,'hangupall','incoming');
        return; // Never replace the current call; Baresip also enforces call_max_calls=1.
      }
      if (!event.id) {this.send(transport,'hangup');return;}
      const caller=callerContact(event.peeruri,this.settings.credentials());
      const contact=(this.settings.contacts?.() || defaultContacts).find(c=>c.id===caller) || {name:'Neznámé číslo'};
      const session=this.session={id:randomUUID(),sipId:event.id,caller,contact,direction:'incoming',controller:new AbortController()};
      this.wake.pause(true,'phone');
      session.timer=setTimeout(()=>this.hangup(session.id,'unanswered','Zmeškaný telefonní hovor.'),55000);
      this.publish('incoming',caller==='unknown'?'Někdo vám volá.':'Volá '+contact.name+'.');
      return;
    }
    const session=this.session;
    if (!session) return;
    if (event.id && session.sipId && event.id!==session.sipId) return;
    if (event.direction && event.direction!==session.direction) return;
    if (!session.sipId && event.id && event.type?.startsWith('CALL_')) session.sipId=event.id;
    if (event.response && event.ok===false && ['dial','answer'].includes(event.token)) {
      this.hangup(session.id,'failed','Telefonní klient nepřijal požadavek.');return;
    }
    if (event.type==='CALL_RINGING' && this.state.status==='calling') this.publish('ringing',session.contact.dative+' zvoní telefon.');
    if (event.type==='CALL_ESTABLISHED') {
      session.connected=true;clearTimeout(session.timer);this.cancelListening(session);
      this.wake.pause(true,'phone');this.publish('connected');
      if(session.alert&&!session.announcing){session.announcing=true;this.playAlert(session,transport);}
    }
    if (event.type==='CALL_CLOSED') {
      if (session.hangingUp) this.finish(session,session.endStatus || 'finished',session.endMessage);
      else if (session.connected) this.finish(session,'finished');
      else if (session.direction==='incoming') this.finish(session,'unanswered','Zmeškaný telefonní hovor.');
      else if (this.state.status==='ringing') this.finish(session,'unanswered','Telefonní hovor nikdo nepřijal.');
      else {
        const code=String(event.param || '').match(/^(?:SIP\/2\.0 )?([3-6]\d{2})(?:\s|$)/u)?.[1];
        this.finish(session,'failed',code?'Telefonní spojení se nepodařilo (SIP '+code+').':undefined);
      }
    }
  }
  async listenForAcceptance(id) {
    const session=this.session;
    if (!session || session.id!==id || session.direction!=='incoming' || !session.started || this.state.status!=='incoming' || session.listening) return false;
    const controller=session.listening=new AbortController();
    this.wake.pause(false,'phone');
    try {
      const answer=await this.wake.listenForAnswer(controller.signal,{kind:'phone',timeoutMs:55000});
      if (!controller.signal.aborted && session.listening===controller && this.session===session && this.state.status==='incoming' && typeof answer==='boolean') {
        if (answer) this.accept(id);else this.hangup(id);
      }
    } finally {
      if (session.listening===controller) {
        session.listening=null;
        if (this.session===session) this.wake.pause(true,'phone');
      }
    }
    return true;
  }
  silenceForAnnouncement(id) {
    const session=this.session;
    if (!session || session.id!==id || session.direction!=='incoming' || !session.started || this.state.status!=='incoming' || session.hangingUp) return false;
    this.cancelListening(session);this.wake.pause(true,'phone');return true;
  }
  cancelListening(session) {session.listening?.abort();session.listening=null;}
  accept(id) {
    const session=this.session;
    if (!session || session.id!==id || session.direction!=='incoming' || !session.started || this.state.status!=='incoming' || session.hangingUp) return false;
    this.cancelListening(session);this.wake.pause(true,'phone');
    clearTimeout(session.timer);
    this.publish('answering','Spojuji hovor.');
    session.timer=setTimeout(()=>this.hangup(id,'failed','Příchozí hovor se nepodařilo přijmout.'),10000);
    const connect=()=>{
      if(this.session!==session || session.hangingUp || session.finishing) return;
      if (!this.send(this.transport,'accept',undefined,'answer')) this.finish(session,'failed');
    };
    if(this.volume) this.volume.restoreRing(id).then(connect).catch(()=>this.hangup(id,'failed','Hlasitost hovoru se nepodařilo obnovit.'));
    else connect();
    return true;
  }
  hangup(id,status='finished',message) {
    const session=this.session;
    if (!session || session.id!==id) return false;
    if (session.hangingUp) return true;
    session.hangingUp=true;session.endStatus=status;session.endMessage=message;
    this.cancelListening(session);this.wake.pause(true,'phone');clearTimeout(session.timer);
    // If SIP does not acknowledge hangup, terminate the transport so audio cannot linger.
    session.timer=setTimeout(()=>{
      this.finish(session,status,message);
      if (this.transport) this.dropTransport(this.transport);
    },1500);
    if (!this.send(this.transport,'hangup')) this.finish(session,status,message);
    return true;
  }
  finish(session,status,message) {
    if (this.session!==session || session.finishing) return;
    session.finishing=true;
    clearTimeout(session.timer);this.cancelListening(session);session.controller.abort();
    this.publish(status,message);
    const release=()=>{
      if(this.session!==session)return;
      this.session=null;this.wake.pause(false,'phone');
      if (!this.keepRegistered && this.transport) this.dropTransport(this.transport);
      else if (this.transport && !this.transport.registered) this.dropTransport(this.transport);
    };
    if(this.volume && session.direction==='incoming') {
      this.restoring=this.volume.restoreRing(session.id).catch(()=>{}).finally(release);
    } else if(session.alert&&this.transport) {
      const transport=this.transport;
      this.restoring=this.request(transport,'ausrc','alsa,pulse').catch(()=>{this.dropTransport(transport);}).finally(release);
    } else release();
  }
  dropTransport(transport) {
    if (transport!==this.transport) return;
    for(const request of transport.requests?.values()||[])request.reject();
    this.transport=null;transport.registered=false;transport.controller.abort();
    transport.socket?.destroy();
    const previousCleanup=this.cleanup;
    this.cleanup=(async()=>{
      await previousCleanup;
      const child=transport.child;
      if (child && child.exitCode===null && child.signalCode===null) await new Promise(resolve=>{
        const timer=setTimeout(()=>{child.kill('SIGKILL');resolve();},3000);
        child.once('close',()=>{clearTimeout(timer);resolve();});
        child.kill('SIGTERM');
      });
      if (transport.path) await rm(transport.path,{recursive:true,force:true});
    })().catch(()=>{});
    if (this.session) this.finish(this.session,'failed','Telefonní spojení se přerušilo.');
    if (this.keepRegistered && !this.closed && this.settings.credentials()) {
      clearTimeout(this.retry);this.retry=setTimeout(()=>this.listen(),this.retryDelay);
      this.retryDelay=Math.min(this.retryDelay*2,60000);
    }
  }
  close() {
    this.closed=true;this.keepRegistered=false;clearTimeout(this.retry);
    if (this.transport) this.dropTransport(this.transport);
    if (this.session) this.finish(this.session,'finished');
    return this.restoring;
  }
}
