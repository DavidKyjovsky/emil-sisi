// A visible draft is separate from conversation history. Nothing is sent by
// creating/editing it; a later user turn must approve the unchanged version.
export class FamilyDraft {
  constructor(db, emit = () => {}) {
    this.db = db; this.emit = emit;
    db.exec('CREATE TABLE IF NOT EXISTS family_draft (id INTEGER PRIMARY KEY CHECK(id=1), state TEXT NOT NULL)');
    this.state = JSON.parse(db.prepare('SELECT state FROM family_draft WHERE id=1').get()?.state || 'null');
    if (this.state?.status === 'sending') this.save({...this.state, status:'unknown', receipt:{ok:false,status:'unknown',message:'Odeslání před restartem není potvrzené.'}});
  }
  view() {
    if (!this.state || this.state.status === 'cancelled') return null;
    const {message, revision, status, turn} = this.state;
    return {message, revision, status, turn, visible:this.state.visible !== false};
  }
  save(state) {
    this.db.prepare('INSERT INTO family_draft(id,state) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state').run(JSON.stringify(state));
    this.state = state; this.emit('family-draft', this.view());
  }
  hide() {
    if (this.view()) this.save({...this.state, visible:false});
  }
  edit(action, message, turn = '') {
    if (action === 'read') { if (this.view()) this.save({...this.state, visible:true}); return {ok:true,draft:this.view()}; }
    if (!['start','update','cancel'].includes(action)) throw Error('Neznámá úprava vzkazu.');
    if (this.state?.status === 'sending') return {ok:false,message:'Vzkaz se právě odesílá, už jej nelze změnit.'};
    if (action === 'update' && ['accepted','unknown'].includes(this.state?.status))
      return {ok:false,message:'Odeslaný nebo nepotvrzený vzkaz nelze upravit. Pro nový vzkaz nejprve začni nový návrh.'};
    if (action !== 'cancel' && (typeof message !== 'string' || message.length > 2000)) throw Error('Vzkaz může mít nejvýše 2000 znaků.');
    if (action !== 'cancel' && this.state?.status === 'cancelled' && this.state.turn === turn)
      return {ok:false,message:'Tento vzkaz už byl zrušen.'};
    message = action === 'cancel' ? '' : message.trim();
    if (action === 'update' && this.state?.status === 'draft' && message === this.state.message) {
      this.save({...this.state,visible:true});
      return {ok:true,draft:this.view(),message:'Návrh je na obrazovce, ještě nebyl odeslán.'};
    }
    const wasSent = this.state?.status === 'accepted', wasUnknown = this.state?.status === 'unknown';
    this.save({message,turn,revision:(this.state?.revision || 0)+1,status:action === 'cancel' ? 'cancelled' : 'draft'});
    return {ok:true,draft:this.view(),message:action === 'cancel'
      ? wasSent ? 'Náhled je zavřený. Již odeslanou zprávu tím nelze vzít zpět.' : wasUnknown ? 'Náhled je zavřený. Předchozí odeslání zůstává nepotvrzené.' : 'Vzkaz je zrušený, nic se neodeslalo.'
      : 'Návrh je na obrazovce. Lze jej hlasem opravit, zrušit nebo po kontrole říct „pošli to“. Zatím nebyl odeslán.'};
  }
  async send(message, turn, send) {
    const old = this.state;
    if (old?.message === message && ['accepted','unknown','sending'].includes(old.status))
      return old.receipt || {ok:false,status:'unknown',message:'Odesílání už začalo; neopakuj ho.'};
    if (old?.status === 'cancelled') return {ok:false,status:'cancelled',message:'Vzkaz je zrušený. Pro nový vzkaz nejprve vytvoř nový návrh.'};
    if (!old || old.message !== message) {
      const result = this.edit('update', message, turn);
      return {...result,ok:false,status:'needs_confirmation'};
    }
    if (!turn || turn === old.turn) return {ok:false,status:'needs_confirmation',draft:this.view(),message:'Vzkaz je zatím jen na obrazovce. Počkej na další pokyn paní k odeslání.'};
    this.save({...old,status:'sending',turn});
    let receipt;
    try { receipt = await send('family-draft-'+old.revision); }
    catch { receipt = {ok:false,status:'unknown',message:'Nevím, zda zpráva dorazila. Odeslání není potvrzené.'}; }
    this.save({...this.state,status:receipt.status,receipt});
    return receipt;
  }
}
