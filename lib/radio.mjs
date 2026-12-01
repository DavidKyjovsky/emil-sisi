import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';

export const radioSeeds = [
  {title:'Meteor', url:'https://api.mujrozhlas.cz/rss/podcast/163bae84-57f0-3670-95b3-41cf5e2000cd.rss'},
  {title:'Stříbrný vítr', url:'https://api.mujrozhlas.cz/rss/podcast/304ab051-d1f8-3a2b-924d-b2f4ca38e70c.rss'},
];
const normalize = s => s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
const hash = s => createHash('sha256').update(s).digest('hex').slice(0,24);
const feedPattern = /^https:\/\/api\.mujrozhlas\.cz\/rss\/podcast\/[a-f0-9-]{36}\.rss$/;
// Only the publisher's public MP3 enclosures. No model-supplied arbitrary URLs.
export function radioAudioURL(value) {
  if (typeof value !== 'string') return null;
  return /^https:\/\/(?:dts\.podtrac\.com\/redirect\.mp3\/)?(?:croaod\.cz\/download\/[a-f0-9-]{36}|portal\.rozhlas\.cz\/sites\/default\/files\/audios\/[a-f0-9]{32})\.mp3$/.test(value) ? value : null;
}
export function parsePodcast(xml) {
  return new Promise((resolve,reject) => {
    const child=spawn('python3',[fileURLToPath(new URL('../scripts/read-podcast.py',import.meta.url))],{stdio:['pipe','pipe','pipe'],timeout:5000});
    let output='',size=0;
    child.stdout.on('data',chunk=>{size+=chunk.length;if(size>256000)child.kill();else output+=chunk;});
    child.stderr.resume();
    child.stdin.on('error',()=>{});
    child.on('error',()=>reject(Error('Nabídku rozhlasu se nepodařilo přečíst.')));
    child.on('close',code=>{try {if(code!==0)throw Error();resolve(JSON.parse(output));}catch {reject(Error('Rozhlas neposkytl platnou nabídku pořadu.'));}});
    child.stdin.end(xml);
  });
}

export class Radio {
  constructor(store, fetcher=fetch) {
    this.db=store.db;this.books=store.books;this.fetcher=fetcher;this.pending=new Map();this.stop=new AbortController();
    this.db.exec(`CREATE TABLE IF NOT EXISTS radio_feeds (id TEXT PRIMARY KEY,title TEXT NOT NULL,url TEXT UNIQUE NOT NULL,updated INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS radio_episodes (id TEXT PRIMARY KEY,feed TEXT NOT NULL,title TEXT NOT NULL,description TEXT NOT NULL,url TEXT NOT NULL,published INTEGER NOT NULL,available INTEGER NOT NULL DEFAULT 1);`);
    for(const seed of radioSeeds)this.db.prepare('INSERT OR IGNORE INTO radio_feeds(id,title,url) VALUES(?,?,?)').run(hash(seed.url),seed.title,seed.url);
  }
  async close(){this.stop.abort();await Promise.allSettled(this.pending.values());}
  programs(){return this.db.prepare('SELECT id,title,url FROM radio_feeds ORDER BY title').all();}
  book(id){
    if(typeof id!=='string' || !/^radio-[a-f0-9]{24}$/.test(id))return;
    const row=this.db.prepare('SELECT e.*,f.title AS program FROM radio_episodes e JOIN radio_feeds f ON f.id=e.feed WHERE e.id=?').get(id);
    if(!row || !radioAudioURL(row.url))return;
    return {id:row.id,title:row.program+' · '+row.title,author:'Český rozhlas',kind:'radio',program:row.program,source:row.url,feed:row.feed,
      chapters:[{title:row.title,url:row.url}],available:!!row.available};
  }
  async refresh(feed) {
    if(Date.now()-feed.updated<10*60*1000)return;
    if(this.pending.has(feed.id))return this.pending.get(feed.id);
    const job=this.load(feed).finally(()=>this.pending.delete(feed.id));
    this.pending.set(feed.id,job);return job;
  }
  async load(feed) {
    if(!feedPattern.test(feed.url))throw Error('Přidat lze jen oficiální podcastový zdroj Českého rozhlasu.');
    let response;
    try {
      response=await this.fetcher(feed.url,{redirect:'error',signal:AbortSignal.any([this.stop.signal,AbortSignal.timeout(25000)])});
      if(!response.ok || !response.body)throw Error();
      const chunks=[];let size=0;
      for await(const chunk of response.body){size+=chunk.length;if(size>2*1024*1024)throw Error();chunks.push(chunk);}
      const data=await parsePodcast(Buffer.concat(chunks));
      const episodes=data.episodes.filter(e=>e.guid && e.title && radioAudioURL(e.url));
      if(!data.title || !episodes.length)throw Error();
      this.db.exec('BEGIN');
      try {
        this.db.prepare('INSERT INTO radio_feeds(id,title,url,updated) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,updated=excluded.updated').run(feed.id,data.title,feed.url,Date.now());
        this.db.prepare('UPDATE radio_episodes SET available=0 WHERE feed=?').run(feed.id);
        const insert=this.db.prepare(`INSERT INTO radio_episodes(id,feed,title,description,url,published,available) VALUES(?,?,?,?,?,?,1)
          ON CONFLICT(id) DO UPDATE SET title=excluded.title,description=excluded.description,url=excluded.url,published=excluded.published,available=1`);
        for(const e of episodes)insert.run('radio-'+hash(feed.id+':'+e.guid),feed.id,e.title,e.description,e.url,Date.parse(e.published)||0);
        this.db.exec('COMMIT');
      }catch(error){this.db.exec('ROLLBACK');throw error;}
    }catch {throw Error('Nabídku rozhlasu se nepodařilo aktualizovat. Zkuste to prosím později.');}
  }
  async ensureAvailable(id){
    const book=this.book(id);if(!book)throw Error('Nahrávka nebyla nalezena.');
    const feed=this.db.prepare('SELECT * FROM radio_feeds WHERE id=?').get(book.feed);
    await this.refresh(feed);
    if(!this.book(id)?.available)throw Error('Tento díl už není v dostupné nabídce rozhlasu. Záložka zůstala uložená; vyberte prosím jiný díl.');
  }
  episodes(feed){
    return this.db.prepare(`SELECT e.id,e.title,e.description,e.published,COALESCE(m.seconds,0) AS seconds,COALESCE(m.finished,0) AS finished
      FROM radio_episodes e LEFT JOIN audiobook_marks m ON m.book=e.id WHERE e.feed=? AND e.available=1 ORDER BY e.published DESC,e.id LIMIT 50`).all(feed);
  }
  async command(action,query,signal) {
    if(typeof query!=='string' || query.length>500)throw Error('Neplatný název pořadu.');
    query=query.trim();
    if(!['list','play','latest','pause','restart','add'].includes(action))throw Error('Neznámý pokyn k rozhlasu.');
    if(action==='pause')return this.books.command('pause','');
    if(action==='add'){
      if(!feedPattern.test(query))throw Error('Použijte oficiální odkaz RSS podcastu z api.mujrozhlas.cz.');
      const id=hash(query);await this.refresh({id,url:query,updated:0});
      return {ok:true,program:this.programs().find(f=>f.id===id),episodes:this.episodes(id),message:'Pořad je přidaný do nabídky poslechu.'};
    }
    if(!query && action==='list')return {ok:true,programs:this.programs(),last:this.books.resumeInfo()};
    if(!query && ['play','restart'].includes(action))return this.books.command(action,'',signal);
    const feeds=this.db.prepare('SELECT * FROM radio_feeds').all();
    const feed=feeds.find(f=>f.id===query || normalize(f.title)===normalize(query));
    if(feed){
      await this.refresh(feed);
      const episodes=this.episodes(feed.id);
      if(action==='list')return {ok:true,program:feed.title,episodes};
      const unfinished=this.db.prepare(`SELECT m.book FROM audiobook_marks m JOIN radio_episodes e ON e.id=m.book
        WHERE e.feed=? AND e.available=1 AND m.finished=0 ORDER BY m.touched DESC LIMIT 1`).get(feed.id);
      const id=action==='latest' ? episodes[0]?.id : unfinished?.book || episodes[0]?.id;
      if(id)return this.books.command(action==='restart'?'restart':'play',id,signal);
      return {ok:false,message:'V tomto pořadu teď nejsou dostupné nahrávky.'};
    }
    const exact=this.book(query);
    if(exact && action!=='list')return this.books.command(action==='restart'?'restart':'play',query,signal);
    return {ok:false,message:'Pořad zatím není v nabídce. Vyberte některý z uvedených, nebo přidejte jeho oficiální podcastový RSS zdroj.',programs:this.programs()};
  }
}
