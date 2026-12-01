import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';

const helper = '/usr/local/libexec/sisi-wifi';
export function runWiFi(payload) {
  return new Promise((resolve,reject)=>{
    const child=spawn('/usr/bin/sudo',['-n',helper],{stdio:['pipe','pipe','ignore']});
    let output='',done=false;
    const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);error?reject(error):resolve(value);};
    const error=()=>new Error('Wi-Fi teď neodpovídá. Zkuste to za chvilku.');
    const timer=setTimeout(()=>{child.kill();finish(error());},110000);
    child.on('error',()=>finish(error()));
    child.stdout.on('data',data=>{output+=data;if(output.length>100000){child.kill();finish(error());}});
    child.on('close',code=>{try{if(code!==0)throw error();finish(null,JSON.parse(output));}catch{finish(error());}});
    child.stdin.on('error',()=>finish(error()));
    child.stdin.end(JSON.stringify(payload));
  });
}

export class WiFi {
  constructor({run=runWiFi,available=process.platform==='linux' && existsSync(helper)}={}) {
    this.run=run;this.available=available;this.busy=false;this.cache=null;this.checked=0;
  }
  async status(rescan=false) {
    if(!this.available)return {available:false,connected:false,networks:[]};
    if(this.busy)return {...(this.cache || {available:true,connected:false,networks:[]}),busy:true};
    if(!rescan && this.cache && Date.now()-this.checked<8000)return this.cache;
    this.busy=true;
    try {
      const state=await this.run({action:rescan?'scan':'status'});
      if(state.ok===false)throw Error(state.message);
      this.cache=state;this.checked=Date.now();return state;
    } finally {this.busy=false;}
  }
  async connect(input) {
    if(!this.available)throw Error('Připojení Wi-Fi zde není dostupné.');
    if(this.busy)throw Error('Wi-Fi ještě dokončuje předchozí požadavek.');
    if(typeof input.ssid!=='string' || !input.ssid || Buffer.byteLength(input.ssid)>32 || /[\x00-\x1f\x7f]/u.test(input.ssid) || typeof input.password!=='string' || input.password.length>64 || /[\x00-\x1f\x7f]/u.test(input.password))throw Error('Vyberte síť a zkontrolujte heslo.');
    this.busy=true;
    try {
      const result=await this.run({action:'connect',ssid:input.ssid,password:input.password,allowOpen:input.allowOpen===true});
      this.cache=result.state || null;this.checked=Date.now();return result;
    } finally {this.busy=false;}
  }
}
