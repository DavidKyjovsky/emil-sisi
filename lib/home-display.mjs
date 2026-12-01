import { randomUUID } from 'node:crypto';

// Sending an event is not proof that the appliance actually changed its screen.
export class HomeDisplay {
  constructor(emit, timeout = 5000, event = 'home-screen', messages = [
    'Hotovo.', 'Návrat se nepodařilo ověřit.',
  ]) {
    Object.assign(this, {emit, timeout, event, messages});
  }
  request(payload = {}) {
    if (this.pending) return this.pending.promise;
    const id = randomUUID();
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    this.pending = { id, promise, resolve, timer:setTimeout(() => this.finish(false), this.timeout) };
    this.emit(this.event, {...payload,id});
    return promise;
  }
  receive(id, displayed) {
    if (!this.pending || id !== this.pending.id) return false;
    this.finish(displayed === true);
    return true;
  }
  finish(displayed = false) {
    if (!this.pending) return;
    const {resolve, timer} = this.pending;
    this.pending = null;
    clearTimeout(timer);
    resolve({ok:displayed, displayed, message:this.messages[displayed ? 0 : 1]});
  }
}
