// Only deliberate interaction renews a slideshow. Advancing its photos does not.
export class ScreenIdle {
  constructor(home, now = () => Date.now()) {
    this.home = home;
    this.now = now;
    this.mode = null;
    this.touchedAt = now();
  }
  activity() { this.touchedAt = this.now(); }
  update(mode, {busy = false, hidden = false} = {}) {
    if (mode !== this.mode) { this.mode = mode; this.activity(); }
    if (!mode || busy || hidden) { this.activity(); return; }
    const limit = mode === 'slideshow' ? 30 * 60000 : 60000;
    if (this.now() - this.touchedAt < limit) return;
    this.mode = null;
    this.activity();
    this.home();
  }
}
