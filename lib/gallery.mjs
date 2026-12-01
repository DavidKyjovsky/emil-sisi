import { photoCriteria, photoMatcher } from './photo-search.mjs';

// The family page decodes the source and sends a resized JPEG with its metadata stripped.
function validJPEG(bytes) {
  if (bytes.length < 16 || bytes.length > 4_000_000 || bytes.readUInt16BE(0) !== 0xffd8 ||
      bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return false;
  let frame = false;
  for (let p = 2; p + 4 < bytes.length;) {
    if (bytes[p++] !== 255) return false;
    while (bytes[p] === 255) p++;
    const tag = bytes[p++];
    if (p + 2 > bytes.length) return false;
    const size = bytes.readUInt16BE(p);
    if (size < 2 || p + size > bytes.length) return false;
    if (tag === 0xc0 || tag === 0xc2) {
      if (size < 11) return false;
      const height = bytes.readUInt16BE(p + 3), width = bytes.readUInt16BE(p + 5);
      frame = height > 0 && width > 0 && height <= 2400 && width <= 2400;
    }
    if (tag === 0xda) return frame && p + size < bytes.length - 2;
    p += size;
  }
  return false;
}
// Old uploads used these placeholders; keep the stored data and omit the label.
const captioned = photo => photo ? {...photo, title:['Fotka od rodiny','Rodinná fotka'].includes(photo.title) ? '' : photo.title} : null;
export class Gallery {
  constructor(db) {
    this.db = db;
    this.shuffle = null;
    this.playing = false;
    db.exec(`CREATE TABLE IF NOT EXISTS photos (
      seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, title TEXT NOT NULL, at TEXT NOT NULL, jpeg BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS gallery_display (slot INTEGER PRIMARY KEY CHECK(slot=1), photo TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS gallery_selection (slot INTEGER PRIMARY KEY CHECK(slot=1), ids TEXT NOT NULL, criteria TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS photo_descriptions (
        photo TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'pending', description TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]',
        model TEXT NOT NULL DEFAULT '', image_hash TEXT NOT NULL DEFAULT '', attempts INTEGER NOT NULL DEFAULT 0, retry_at INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '');
      CREATE INDEX IF NOT EXISTS photo_description_hash ON photo_descriptions(image_hash);`);
    const saved=db.prepare('SELECT ids,criteria FROM gallery_selection WHERE slot=1').get();
    this.selection=saved ? {ids:JSON.parse(saved.ids),criteria:JSON.parse(saved.criteria)} : null;
    if (this.selection && !this.selection.ids.includes(this.current()?.id)) this.resetPlayback();
  }
  list() { return this.db.prepare('SELECT id,title,at FROM photos ORDER BY seq DESC').all().map(captioned); }
  description(id) {
    const row=this.db.prepare("SELECT description,tags FROM photo_descriptions WHERE photo=? AND status='done'").get(id);
    return row ? {source:'automatic',description:row.description,tags:JSON.parse(row.tags)} : null;
  }
  descriptionCoverage() {
    const counts=this.db.prepare("SELECT count(*) AS total,coalesce(sum(d.status='done'),0) AS ready,coalesce(sum(d.status='failed'),0) AS failed FROM photos p LEFT JOIN photo_descriptions d ON d.photo=p.id").get();
    return {...counts,pending:counts.total-counts.ready-counts.failed};
  }
  current() { return captioned(this.db.prepare("SELECT 'photo' AS kind,id,title,at FROM photos JOIN gallery_display ON photos.id=gallery_display.photo").get()); }
  ids() { return this.selection?.ids || this.db.prepare('SELECT id FROM photos ORDER BY seq DESC').all().map(p=>p.id); }
  nextSlide() {
    if (this.ids().length > 1) return this.navigate('next');
    if (this.shuffle) delete this.shuffle.incoming;
    return null;
  }
  selectionInfo() { return this.selection ? {filtered:true,total:this.selection.ids.length,criteria:this.selection.criteria} : {filtered:false}; }
  search(args, now = new Date()) {
    const criteria=photoCriteria(args,now);
    const photos=this.db.prepare("SELECT p.id,p.title,p.at,d.description AS visualDescription,d.tags AS visualTags FROM photos p LEFT JOIN photo_descriptions d ON d.photo=p.id AND d.status='done' ORDER BY p.seq DESC").all()
      .map(p=>({...captioned(p),visualDescription:p.visualDescription || '',visualTags:JSON.parse(p.visualTags || '[]')})).filter(photoMatcher(criteria));
    const result={criteria,total:photos.length,photos:photos.slice(0,12),truncated:photos.length>12,indexing:this.descriptionCoverage()};
    if (!photos.length) return {...result,photo:null};
    const selection={ids:photos.map(p=>p.id),criteria};
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('INSERT OR REPLACE INTO gallery_selection(slot,ids,criteria) VALUES(1,?,?)').run(JSON.stringify(selection.ids),JSON.stringify(criteria));
      const photo=this.select(photos[0].id);
      this.db.exec('COMMIT');
      this.selection=selection; this.shuffle=null; this.playing=false;
      return {...result,photo};
    } catch(error) { this.db.exec('ROLLBACK'); throw error; }
  }
  resetPlayback() {
    this.shuffle = null;
    this.playing = false;
    this.selection = null;
    this.db.exec('DELETE FROM gallery_selection');
  }
  clear() {
    this.db.exec('DELETE FROM gallery_display');
    this.resetPlayback();
  }
  show(id) {
    const photo = this.select(id);
    this.resetPlayback();
    return photo;
  }
  startSlideshow(id) {
    const photo = id ? this.show(id) : this.navigate('latest');
    if (!photo) return null;
    this.playing = true;
    this.shuffle = {seen:new Set([photo.id]), history:[photo.id], index:0};
    return photo;
  }
  incomingPhoto(id) {
    // Give each arrival its full slide interval, including bursts and albums.
    if (this.playing && this.shuffle?.incoming) {
      this.shuffle.incoming.push(id);
      return null;
    }
    const photo = this.startSlideshow(id);
    this.shuffle.incoming = [];
    return photo;
  }
  select(id) {
    const photo = this.db.prepare("SELECT 'photo' AS kind,id,title,at FROM photos WHERE id=?").get(id);
    if (!photo) throw new Error('Fotka v galerii chybí.');
    this.db.prepare('INSERT OR REPLACE INTO gallery_display(slot, photo) VALUES(1,?)').run(id);
    return captioned(photo);
  }
  navigate(which) {
    if (which === 'close') { this.clear(); return null; }
    const current = this.current();
    if (which === 'pause') { this.playing = false; return current; }
    if (!['latest','next','previous','shuffle','slideshow'].includes(which)) throw new Error('Neplatný pohyb v galerii.');
    if (which === 'latest') {
      const latest=this.db.prepare('SELECT id FROM photos ORDER BY seq DESC LIMIT 1').get();
      return latest ? this.show(latest.id) : null;
    }
    const ids = this.ids();
    if (!ids.length) return null;
    if (which === 'shuffle' || which === 'slideshow') {
      if (!this.shuffle) this.shuffle = {seen: new Set(), history: current ? [current.id] : [], index: current ? 0 : -1};
      if (which === 'slideshow' && this.playing) return current;
      this.playing = which === 'slideshow';
    }
    if (this.shuffle) return this.select(this.shuffledId(ids, which, current?.id));
    const index = ids.indexOf(current?.id);
    return this.select(ids[index < 0 ? 0 : (index + (which === 'next' ? 1 : -1) + ids.length) % ids.length]);
  }
  shuffledId(ids, which, currentId) {
    const s = this.shuffle;
    if (which === 'previous') {
      s.index = Math.max(0, s.index - 1);
      return s.history[s.index];
    }
    if (s.index + 1 < s.history.length) return s.history[++s.index];
    const incoming = this.playing && s.incoming?.shift();
    if (!incoming) delete s.incoming;
    if (s.seen.size === ids.length) s.seen.clear();
    let choices = ids.filter(id => !s.seen.has(id));
    if (choices.length > 1) choices = choices.filter(id => id !== currentId);
    const id = incoming || choices[Math.floor(Math.random() * choices.length)];
    s.seen.add(id);
    s.history.push(id);
    if (s.history.length > Math.max(64, ids.length + 1)) s.history.shift();
    s.index = s.history.length - 1;
    return id;
  }
  add(id, title, jpeg, {display = true} = {}) {
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id) || typeof title !== 'string' || title.length > 180 || !validJPEG(jpeg)) throw new Error('Vyberte platnou fotku a krátký popisek.');
    this.db.exec('BEGIN IMMEDIATE');
    let photo;
    try {
      this.db.prepare('INSERT INTO photos(id,title,at,jpeg) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING').run(id,title.trim(),new Date().toISOString(),jpeg);
      photo = display ? this.show(id) : null;
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    this.onAdded?.();
    return photo;
  }
  image(id) { return this.db.prepare('SELECT jpeg FROM photos WHERE id=?').get(id)?.jpeg; }
}
