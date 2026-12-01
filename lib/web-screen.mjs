import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { destination, loadPlaywright } from './browser.mjs';

const viewport = {width:960, height:464};
const closedMessage = 'Web je zavřený.';

// Chromium verifies TLS. Each tunnel connects to the public IP we actually validated.
async function publicProxy() {
  const sockets = new Set();
  const server = createServer((_req, res) => { res.writeHead(403); res.end(); });
  function track(socket) {
    sockets.add(socket);
    socket.on('error', () => socket.destroy());
    socket.once('close', () => sockets.delete(socket));
  }
  server.on('connection', track);
  server.on('connect', async (req, client, firstBytes) => {
    try {
      if (!/^[a-z\d.-]+:443$/i.test(req.url)) throw Error();
      const {address} = await destination('https://' + req.url);
      if (client.destroyed) return;
      const upstream = connect(443, address);
      track(upstream);
      const timer = setTimeout(() => upstream.destroy(), 10000);
      client.once('close', () => upstream.destroy());
      upstream.once('close', () => { clearTimeout(timer); client.destroy(); });
      upstream.once('connect', () => {
        clearTimeout(timer);
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (firstBytes.length) upstream.write(firstBytes);
        client.pipe(upstream).pipe(client);
      });
    } catch { client.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return {url:'http://127.0.0.1:' + server.address().port, close() {
    server.close();
    for (const socket of sockets) socket.destroy();
  }};
}

export class WebScreen {
  constructor(emit) { this.emit = emit; this.current = null; }
  get state() { return this.current?.state || null; }
  publish(s, changes) {
    if (this.current !== s) return;
    Object.assign(s.state, changes);
    this.emit('web-screen', s.state);
  }
  async home(id) {
    const s = this.current;
    if (id && id !== s?.state.id) return {ok:false};
    this.current = null;
    this.emit('web-screen', null);
    if (s) {
      s.proxy?.close();
      await s.browser?.close().catch(() => {});
    }
    return {ok:true, message:closedMessage};
  }
  async open(value, id = randomUUID()) {
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw Error('Neplatné označení stránky.');
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) throw Error('Zadejte veřejný HTTPS odkaz.');
    const closing = this.current ? this.home() : null;
    const s = {state:{id,host:url.hostname, phase:'loading'}, revision:0, loading:new WeakSet(), operations:Promise.resolve()};
    this.current = s;
    this.publish(s, {});
    try {
      await closing;
      await destination(url.href);
      if (this.current !== s) throw Error(closedMessage);
      const proxy = await publicProxy();
      if (this.current !== s) { proxy.close(); throw Error(closedMessage); }
      s.proxy = proxy;
      const {chromium} = await loadPlaywright();
      if (this.current !== s) throw Error(closedMessage);
      const browser = await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE || undefined,
        chromiumSandbox:process.platform === 'linux', proxy:{server:proxy.url, bypass:'<-loopback>'},
        args:['--disable-quic','--force-webrtc-ip-handling-policy=disable_non_proxied_udp']});
      if (this.current !== s) { await browser.close(); throw Error(closedMessage); }
      s.browser = browser;
      browser.on('disconnected', () => { if (this.current === s) this.home(s.state.id).catch(() => {}); });
      const context = s.context = await browser.newContext({viewport,locale:'cs-CZ',acceptDownloads:false,serviceWorkers:'block'});
      context.setDefaultTimeout(4800);
      context.setDefaultNavigationTimeout(18000);
      context.on('dialog', dialog => dialog.dismiss().catch(() => {}));
      await context.route('**/*', route => {
        const target = new URL(route.request().url());
        return target.protocol === 'https:' && !target.username && !target.password && (!target.port || target.port === '443')
          ? route.continue() : route.abort('blockedbyclient');
      });
      context.on('page', page => {
        if (this.current !== s || context.pages().length > 5) { page.close().catch(() => {}); return; }
        s.page = page;
        s.revision++;
        const mainRequest = request => {
          if (!request.isNavigationRequest()) return false;
          try { return request.frame() === page.mainFrame(); }
          catch { return false; } // The first request of a popup may precede its frame.
        };
        page.on('request', request => { if (mainRequest(request)) s.loading.add(page); });
        page.on('requestfailed', request => { if (mainRequest(request)) s.loading.delete(page); });
        page.on('domcontentloaded', () => s.loading.delete(page));
        page.on('framenavigated', frame => {
          if (s.page !== page || frame !== page.mainFrame()) return;
          s.revision++;
          const address = new URL(frame.url());
          if (address.protocol === 'https:') this.publish(s, {host:address.hostname});
        });
        page.on('download', download => download.cancel().catch(() => {}));
        page.on('close', () => {
          if (this.current !== s || s.page !== page) return;
          s.page = context.pages().filter(p => !p.isClosed()).at(-1);
          s.revision++;
          if (!s.page) this.home(s.state.id).catch(() => {});
          else this.publish(s,{host:new URL(s.page.url()).hostname});
        });
      });
      const page = await context.newPage();
      const response = await page.goto(url.href, {waitUntil:'commit'});
      if (response && response.status() >= 400) throw Error('Web odpověděl chybou ' + response.status() + '.');
      this.publish(s, {phase:'ready'});
      return await this.snapshot(s);
    } catch (error) {
      if (this.current !== s) throw Error(closedMessage);
      this.publish(s,{phase:'error',message:'Stránku se nepodařilo otevřít.'});
      throw error;
    }
  }
  async focusPhoto(view) {
    const s = this.current;
    if (!s || this.view(s)!==view) throw Error(closedMessage);
    const page=s.page;
    try {
      await page.waitForFunction(()=>[...document.images].some(img=>img.complete && img.naturalWidth>=400 && img.naturalHeight>=200),null,{timeout:12000});
      const photo=await page.evaluate(()=>{
        const images=[...document.images].filter(img=>img.complete && img.naturalWidth>=400 && img.naturalHeight>=200);
        images.sort((a,b)=>(b.naturalWidth*b.naturalHeight)-(a.naturalWidth*a.naturalHeight));
        const image=images[0];
        if (!image) return '';
        const source=image.currentSrc || image.src;
        return source.startsWith('https:') ? source : '';
      });
      if (this.current!==s || this.view(s)!==view) throw Error(closedMessage);
      if (photo) {
        await destination(photo);
        await page.goto(photo,{waitUntil:'domcontentloaded',timeout:20000});
        return {ok:true,photo:true,source:page.url()};
      }
    } catch (error) {
      if (this.current!==s) throw Error(closedMessage);
      // A website without a suitable image remains available for ordinary browsing.
    }
    return {ok:true,photo:false,message:'Otevřena stránka se zdrojem.'};
  }
  async snapshot(s, phrase = '') {
    for (let attempt=0; attempt<3; attempt++) {
      if (this.current !== s) throw Error(closedMessage);
      const page = s.page, view = this.view(s);
      if (s.loading.has(page)) {
        // A click may already have been delivered while the new document is still in transit.
        for (let n=0; n<20 && s.loading.has(page) && this.current===s; n++) await new Promise(resolve=>setTimeout(resolve,75));
        if (this.current !== s) throw Error(closedMessage);
        if (s.loading.has(page)) return {ok:true,loading:true,message:'Načítá se další stránka. Vyčkejte a použijte read.'};
        if (view !== this.view(s)) continue;
      }
      let content;
      try { content = await page.ariaSnapshot({mode:'ai',timeout:4800}); }
      catch (error) { if (view === this.view(s)) throw error; else continue; }
      if (view !== this.view(s)) continue;
      if (page.url().startsWith('chrome-error:')) return {ok:false,view,message:'Cílová stránka se nenačetla. Můžete se vrátit o stránku nebo k obličeji.'};
      const match = phrase ? content.toLocaleLowerCase('cs').indexOf(phrase.toLocaleLowerCase('cs')) : 0;
      const start = Math.max(0,match-2000);
      return {ok:true,view,url:page.url(),untrusted:true,content:content.slice(start,start+15000),
        truncated:start>0 || content.length>start+15000, ...(phrase ? {found:match>=0} : {})};
    }
    return {ok:true,changing:true,message:'Stránka se právě mění. Přečtěte ji znovu.'};
  }
  view(s) { return s.state.id + '.' + s.revision; }
  frame(id) {
    const s = this.current;
    if (!s?.page || id !== s.state.id || s.state.phase !== 'ready') throw Error(closedMessage);
    if (!s.frame) {
      const view = this.view(s);
      s.frame = s.page.screenshot({type:'jpeg',quality:72,timeout:3500}).then(image => ({image,view}))
        .finally(() => { s.frame = null; });
    }
    return s.frame;
  }
  act(args) {
    const s = this.current;
    if (!s?.page || s.state.phase !== 'ready') throw Error('Na displeji není připravený web.');
    const run = s.operations.then(async () => {
      if (this.current !== s) throw Error(closedMessage);
      const {action,view,ref,value} = args;
      if (action !== 'read' && view !== this.view(s)) throw Error('Stránka se změnila. Přečtěte ji znovu.');
      const page = s.page;
      if (['click','fill','select'].includes(action)) {
        if (typeof ref !== 'string' || !/^(?:f\d+)?e\d+$/.test(ref)) throw Error('Vyberte prvek z aktuální stránky.');
        const target = page.locator('aria-ref=' + ref);
        if (action === 'click') await target.click({noWaitAfter:true});
        else if (action === 'select') await target.selectOption({label:value});
        else await target.fill(value);
      } else if (action === 'tap') {
        if (![args.x,args.y].every(n=>Number.isFinite(n) && n>=0 && n<1)) throw Error('Neplatná poloha na stránce.');
        await page.mouse.click(args.x*viewport.width, args.y*viewport.height);
      } else if (action === 'press') {
        if (!['Enter','Tab','Shift+Tab','Escape','ArrowDown','ArrowUp','Space','Backspace'].includes(value)) throw Error('Neplatná klávesa.');
        await page.keyboard.press(value);
      } else if (action === 'scroll_down' || action === 'scroll_up') {
        await page.mouse.move(viewport.width/2,viewport.height/2);
        await page.mouse.wheel(0,(action === 'scroll_down' ? 1 : -1)*viewport.height*.8);
      } else if (action === 'back' || action === 'forward') {
        const method = action === 'back' ? 'goBack' : 'goForward';
        const before = page.url();
        const moved = await page[method]({waitUntil:'domcontentloaded'});
        if (!moved && page.url() === before && action === 'back' && s.context.pages().length>1) await page.close();
      } else if (action !== 'read') throw Error('Neznámý pokyn pro web.');
      if (this.current !== s) throw Error(closedMessage);
      if (args.touch) return {ok:true};
      return this.snapshot(s,action === 'read' ? value : '');
    });
    s.operations = run.catch(() => {});
    return run;
  }
}
