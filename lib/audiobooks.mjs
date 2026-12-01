import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { catalog } from './audiobook-catalog.mjs';

const maxBytes = 96 * 1024 * 1024;
const freeReserve = 128 * 1024 * 1024;
const normalize = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

export class Audiobooks {
  constructor(store, fetcher = fetch) {
    this.db = store.db;
    this.directory = join(store.directory, 'audioknihy');
    this.fetcher = fetcher;
    this.pending = new Map();
    this.jobs = new Map();
    this.errors = new Map();
    this.stop = new AbortController();
    this.db.exec(`CREATE TABLE IF NOT EXISTS audiobook_marks (
      book TEXT PRIMARY KEY, chapter INTEGER NOT NULL, seconds REAL NOT NULL,
      finished INTEGER NOT NULL, touched INTEGER NOT NULL)`);
  }
  async init() {
    await mkdir(this.directory, {recursive:true, mode:0o700});
    for (const file of await readdir(this.directory)) {
      if (file.endsWith('.part')) await rm(join(this.directory, file), {force:true});
    }
  }
  async close() {
    this.stop.abort();
    await Promise.allSettled([...this.jobs.values(), ...this.pending.values()]);
  }
  book(id) { return catalog.find(book => book.id === id) || this.radio?.book(id); }
  last() { return this.db.prepare('SELECT book FROM audiobook_marks ORDER BY touched DESC LIMIT 1').get()?.book; }
  resumeInfo() {
    const book = this.book(this.last());
    return book && !this.mark(book.id).finished ? {id:book.id, title:book.title} : null;
  }
  mark(id) {
    return this.db.prepare('SELECT chapter,seconds,finished FROM audiobook_marks WHERE book=?').get(id)
      || {chapter:0, seconds:0, finished:0};
  }
  save(id, chapter, seconds, finished = false) {
    this.db.prepare(`INSERT OR REPLACE INTO audiobook_marks (book,chapter,seconds,finished,touched)
      SELECT ?,?,?,?,COALESCE(MAX(touched),0)+1 FROM audiobook_marks`).run(id, chapter, seconds, Number(finished));
  }
  file(book, chapter) {
    if (!book || !Number.isInteger(chapter) || !book.chapters[chapter]) throw new Error('Neznámá kapitola.');
    return join(this.directory, book.id + '-' + chapter + '.mp3');
  }
  async catalog() {
    const files = new Set(await readdir(this.directory));
    return catalog.map(book => ({
      id:book.id, title:book.title, author:book.author, source:book.source, chapters:book.chapters.length,
      cached:book.chapters.filter((_,i) => files.has(book.id + '-' + i + '.mp3')).length,
      downloading:this.jobs.has(book.id), error:this.errors.get(book.id), ...this.mark(book.id)
    }));
  }
  resolve(query) {
    if (!query) return this.book(this.last());
    const text = normalize(query);
    return this.radio?.book(query) || catalog.find(b => b.id === text || normalize(b.title) === text);
  }
  async command(action, query, signal) {
    if (typeof query !== 'string' || query.length > 160) throw new Error('Neplatný název knihy.');
    if (action === 'list') return {ok:true, books:await this.catalog()};
    if (action === 'pause') return {ok:true, pauseBook:true, message:'Poslech je pozastavený.'};
    const book = this.resolve(query);
    if (!book) return {ok:false, message:'Kterou knihu si přejete? V nabídce je Babička a České pohádky.', books:await this.catalog()};
    if (action === 'download') {
      if (book.kind === 'radio') return {ok:false,message:'Rozhlasové pořady se přehrávají přes internet; jejich ukládání pro poslech bez internetu zatím není dostupné.'};
      const entry = (await this.catalog()).find(b => b.id === book.id);
      if (entry.cached === entry.chapters) return {ok:true, message:'Celá kniha ' + book.title + ' už je uložená.'};
      this.downloadBook(book);
      return {ok:true, message:'Stahuji knihu ' + book.title + ' na pozadí.'};
    }
    if (action !== 'play' && action !== 'restart') throw new Error('Neznámý pokyn ke knize.');
    if (book.kind === 'radio') await this.radio.ensureAvailable(book.id);
    signal?.throwIfAborted();
    const mark = this.mark(book.id);
    if (mark.finished && action !== 'restart') return {ok:false, message:'Nahrávka už dohrála. Přejete si ji pustit od začátku?'};
    if (action === 'restart') Object.assign(mark,{chapter:0,seconds:0});
    this.save(book.id, mark.chapter, mark.seconds);
    this.session = {book:book.id, lease:randomUUID()};
    return {ok:true, playback:this.plan(this.book(book.id)), message:'Připraveno k poslechu: ' + book.title + '.'};
  }
  plan(book) {
    const {chapter,seconds} = this.mark(book.id);
    return {...this.session, chapter, seconds, title:book.title, label:book.chapters[chapter].title,
      ...(book.kind==='radio' ? {kind:'radio',program:book.program,streamUrl:book.chapters[chapter].url} : {})};
  }
  progress({book:id, lease, chapter, seconds, ended = false}) {
    if (!this.session || this.session.lease !== lease || this.session.book !== id) return {ok:false};
    const mark = this.mark(id);
    if (mark.chapter !== chapter || !Number.isFinite(seconds) || seconds < 0 || seconds > 86400) return {ok:false};
    if (!ended) {
      // Checkpoints can arrive out of order when the display is closing.
      this.save(id, chapter, Math.max(mark.seconds, seconds));
      return {ok:true};
    }
    const book = this.book(id);
    if (chapter + 1 < book.chapters.length) {
      this.save(id, chapter+1, 0);
      return {ok:true, next:this.plan(book)};
    }
    this.save(id, chapter, seconds, true);
    this.session = null;
    return {ok:true, finished:true};
  }
  downloadBook(book) {
    if (this.jobs.has(book.id)) return;
    this.errors.delete(book.id);
    const job = (async () => {
      for (let i=0; i<book.chapters.length; i++) await this.chapter(book, i);
    })().catch(error => this.errors.set(book.id,error.message)).finally(() => this.jobs.delete(book.id));
    this.jobs.set(book.id, job);
  }
  chapter(book, chapter) {
    const file = this.file(book, chapter);
    if (!this.pending.has(file)) {
      const job = this.fetchChapter(file, book.chapters[chapter].url).finally(() => this.pending.delete(file));
      this.pending.set(file, job);
    }
    return this.pending.get(file);
  }
  async fetchChapter(file, url) {
    try { await stat(file); return file; } catch (error) { if (error.code !== 'ENOENT') throw error; }
    const stalled = new AbortController();
    const idleTimer = setTimeout(() => stalled.abort(), 120000);
    idleTimer.unref();
    const signal = AbortSignal.any([this.stop.signal, stalled.signal]);
    try {
      const response = await this.fetcher(url, {signal, redirect:'error'});
      const size = Number(response.headers.get('content-length'));
      if (response.status !== 200 || !response.body || !/^audio\/mpeg\b/i.test(response.headers.get('content-type') || '') ||
          !Number.isSafeInteger(size) || size <= 0 || size > maxBytes) {
        await response.body?.cancel();
        throw new Error('Vydavatel neposkytl očekávanou zvukovou nahrávku.');
      }
      const space = await statfs(this.directory);
      if (space.bavail * space.bsize < size + freeReserve) {
        await response.body.cancel();
        throw new Error('Na zařízení není dost místa pro další kapitolu.');
      }
      let received = 0;
      const limit = new Transform({transform(chunk, encoding, callback) {
        idleTimer.refresh();
        received += chunk.length;
        callback(received > size ? new Error('Nahrávka je větší než ohlášená velikost.') : null, chunk);
      }});
      await pipeline(response.body, limit, createWriteStream(file + '.part', {mode:0o600}), {signal});
      if (received !== size) throw new Error('Kapitola se nestáhla celá.');
      await rename(file + '.part', file);
      return file;
    } catch (error) {
      await rm(file + '.part', {force:true});
      if (error instanceof TypeError || signal.aborted) throw new Error('Stažení kapitoly se přerušilo. Zkuste to prosím později.');
      throw error;
    } finally {
      clearTimeout(idleTimer);
    }
  }
}
