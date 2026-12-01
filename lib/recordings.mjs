import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile,rename,access,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {greetings,sisiGreetings,formalRecordings,birthdayWishes} from './greetings.mjs';
import {profiles,spokenCzech} from '../public/core.js';
import {narrateSpeech} from './family-speech.mjs';
const exec=promisify(execFile);
export function recordingCatalogue(config){
 const result={help:{text:config.helpText,voice:'ash'}};
 for(const [id,p] of Object.entries(profiles)){
  const add=(clip,text)=>result['pozdrav-'+id+'-'+clip]={text,voice:p.voice};
  for(const g of id==='sisi'?sisiGreetings:greetings)add(g.id,g.text);
  for(const g of Object.values(formalRecordings[p.name]))add(g.clip,g.text);
  add('narozeniny',birthdayWishes[p.name].text);add('ano','Ano?');
  add('zavolat','Opravdu mám rodině napsat, aby zavolala? Stačí říct ano.');
  add('voldavid','Volá '+config.contacts[0].name+', stačí říct ano.');
  add('volhonza','Volá '+config.contacts[1].name+', stačí říct ano.');
  add('volthird','Volá '+config.contacts[2].name+', stačí říct ano.');
  add('voljiny','Někdo vám volá, stačí říct ano.');
 }
 for(const voice of ['ash','sage','alloy','echo','shimmer','marin','cedar','coral','ballad'])result['voice-'+voice]={text:'Dobrý den, sem váš domácí asistent. Jak vám mohu pomoci?',voice};
 return result;
}
export function helpWave(pcm){
 if(!pcm.length||pcm.length%2||pcm.length>30*16000)throw Error('Zpráva pomoci nemá platnou délku.');
 const gap=Buffer.alloc(16000),body=Buffer.concat([gap,pcm,gap,pcm,gap,pcm,gap]),header=Buffer.alloc(44);
 header.write('RIFF');header.writeUInt32LE(body.length+36,4);header.write('WAVEfmt ',8);
 header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22);
 header.writeUInt32LE(8000,24);header.writeUInt32LE(16000,28);header.writeUInt16LE(2,32);header.writeUInt16LE(16,34);
 header.write('data',36);header.writeUInt32LE(body.length,40);return Buffer.concat([header,body]);
}
export class Recordings {
 constructor(store,{synthesize=narrateSpeech,execute=exec}={}){Object.assign(this,{store,synthesize,execute});this.pending=new Map();}
 async ensure(id,{natural=false,signal=new AbortController().signal}={}){
  const def=recordingCatalogue(this.store.config)[id];if(!def)throw Error('Neznámá nahrávka.');
  const digest=createHash('sha256').update(JSON.stringify({...def,model:this.store.config.realtimeModel})).digest('hex');
  const folder=join(this.store.directory,'recordings');await mkdir(folder,{recursive:true,mode:0o700});
  const best=join(folder,digest+'-natural.wav'),fallback=join(folder,digest+'-local.wav');
  try{await access(best);return best;}catch{}
  if(!natural){try{await access(fallback);return fallback;}catch{}}
  const path=natural?best:fallback;if(this.pending.has(path))return this.pending.get(path);
  const work=(async()=>{
   const temporary=path+'.tmp.wav';
   try {
   if(natural){
    if(!this.store.secrets.openai)throw Error('Nejprve uložte OpenAI API klíč.');
    const audio=await this.synthesize(def.text,{...this.store.config,voice:def.voice},this.store.secrets.openai,signal);
    await writeFile(temporary,audio,{mode:0o600});
   }else await this.execute('espeak-ng',['-v','cs','-s','145','-w',temporary,spokenCzech(def.text)],{timeout:10000});
   signal.throwIfAborted();await rename(temporary,path);return path;
   } finally {await rm(temporary,{force:true});}
  })();this.pending.set(path,work);try{return await work;}finally{this.pending.delete(path);}
 }
 async read(id){return readFile(await this.ensure(id));}
 async helpAudio(){
  const path=await this.helpPath(),wave=await readFile(path);
  return {path,durationMs:Math.ceil((wave.length-44)/16)+200};
 }
 async helpPath(){
  const path=await this.ensure('help'),converted=path+'.help-v1.wav';try{await access(converted);return converted;}catch{}
  if(this.pending.has(converted))return this.pending.get(converted);
  const work=(async()=>{const temporary=converted+'.tmp.wav',raw=converted+'.tmp.pcm';try{
   await this.execute('ffmpeg',['-hide_banner','-loglevel','error','-y','-i',path,'-ar','8000','-ac','1','-c:a','pcm_s16le','-f','s16le',raw],{timeout:10000});
   await writeFile(temporary,helpWave(await readFile(raw)),{mode:0o600});
   await rename(temporary,converted);return converted;
  }finally{await rm(temporary,{force:true});await rm(raw,{force:true});}})();
  this.pending.set(converted,work);try{return await work;}finally{this.pending.delete(converted);}
 }
}
