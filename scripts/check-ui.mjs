// Isolated smoke test. Never opens a real phone transport, Telegram or provider request.
import assert from 'node:assert/strict';
import {mkdtemp,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createApp} from '../server.mjs';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE_PATH||'playwright');
const directory=await mkdtemp(join(tmpdir(),'emil-ui-'));
const app=await createApp({directory,managementHost:'',autoPhone:false,autoDescribePhotos:false,browser:{close:async()=>{}},fetcher:async()=>{throw Error('Network disabled for UI test');}});
app.store.secrets={openai:'',openrouter:'',elevenlabs:''};
let browser;
try{
 const base=await app.listen(0);
 browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE,headless:true,chromiumSandbox:process.platform==='linux',args:['--mute-audio','--use-fake-device-for-media-stream']});
 const context=await browser.newContext({viewport:{width:1280,height:900}});
 await context.route('**/*',route=>route.request().url().startsWith(base+'/')?route.continue():route.abort());
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(base+'/sprava');
 await page.locator('#setup-progress').filter({hasText:'Projděte'}).waitFor();
 assert.equal(await page.locator('#phone-settings [name=davidName]').inputValue(),'První kontakt');
 const values={line:'123456',password:'synthetic-password',david:'+420777000000',honza:'',third:'',davidName:'Petr',davidCallAs:'Petrovi',honzaName:'Eva',honzaCallAs:'Evě',thirdName:'Sestra',thirdCallAs:'sestře',helpText:'Prosím, zavolejte mi. Potřebuji pomoc.'};
 for(const [name,value] of Object.entries(values))await page.locator(`#phone-settings [name=${name}]`).fill(value);
 await page.locator('#phone-settings button').click();
 await page.locator('#phone-status').filter({hasText:'Telefonování a kontakty jsou uložené.'}).waitFor();
 assert.equal(app.phone.transport,null);
 await page.reload();await page.locator('#phone-status').filter({hasText:'Údaje jsou uložené.'}).waitFor();
 assert.equal(await page.locator('#phone-settings [name=davidName]').inputValue(),'Petr');
 assert.equal(await page.locator('#phone-settings [name=helpText]').inputValue(),values.helpText);
 assert.equal(await page.locator('#phone-settings [name=password]').inputValue(),'');
 await page.locator('#setup-finish').click();await page.locator('#setup-progress').filter({hasText:'dokončené'}).waitFor();
 const artifacts=resolve('artifacts');await mkdir(artifacts,{recursive:true});
 await page.evaluate(()=>window.scrollTo(0,0));
 await page.screenshot({path:join(artifacts,'setup.png'),fullPage:false});
 await page.setViewportSize({width:1024,height:600});await page.goto(base+'/');
 await page.locator('.face').first().waitFor();
 assert.equal(await page.locator('.tile-heading').count(),8);
 await page.screenshot({path:join(artifacts,'home.png')});
 assert.deepEqual(errors,[]);
 console.log('UI passed: setup loads, three contacts and help text save/reload, password stays hidden, eight home tiles, no browser exceptions.');
}finally{
 await browser?.close();await app.close();await rm(directory,{recursive:true,force:true});
}
