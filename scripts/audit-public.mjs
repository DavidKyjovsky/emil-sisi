// Basic publication guard, not a substitute for reviewing the staged diff.
import {execFileSync} from 'node:child_process';
import {readFileSync,lstatSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname,resolve,extname} from 'node:path';
import {createHash} from 'node:crypto';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const files=execFileSync('git',['ls-files','-z','--cached','--others','--exclude-standard'],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean);
const problems=[];
const allowed=new Set(['.mjs','.js','.py','.sh','.ps1','.md','.html','.css','.json','.in','.txt','.yml']);
for(const path of new Set(files)){
 const full=resolve(root,path);
 if(!full.startsWith(root+'/')||lstatSync(full).isSymbolicLink()){problems.push([path,'invalid file']);continue;}
 const data=readFileSync(full);
 if(['test/fixtures/tiny.jpg','docs/assets/home.png'].includes(path)){
  const expected=readFileSync(resolve(root,path.replace(/\.(?:jpg|png)$/u,'.sha256')),'utf8').trim();
  if(createHash('sha256').update(data).digest('hex')!==expected)problems.push([path,'fixture changed; review synthetic origin']);
  continue;
 }
 if(['test/fixtures/tiny.sha256','docs/assets/home.sha256'].includes(path))continue;
 if(!allowed.has(extname(path))&&!['LICENSE','.gitignore'].includes(path))problems.push([path,'unexpected file type']);
 if(/(^|\/)(data|recordings|node_modules|\.env)(\/|$)|\.(sqlite|db|pem|key|log|mp3|wav|zip|gz)$/i.test(path))problems.push([path,'private or generated path']);
 const text=data.toString('utf8');
 const rules=[
  ['private key',/-----BEGIN (?:OPENSSH |RSA |EC )?PRIVATE KEY-----/],
  ['provider key',/\bsk-(?:proj-|or-v1-)?[A-Za-z0-9_-]{32,}/],
  ['bot token',/\b\d{7,13}:[A-Za-z0-9_-]{30,}/],
  ['github token',/\b(?:ghp_|github_pat_)[A-Za-z0-9_]{25,}/],
  ['machine-specific path',/\/(?:Users|home)\/[A-Za-z][A-Za-z0-9_-]*\//],
  ['embedded preview identity',/previews\/audio\?payload=/],
 ];
 for(const [label,pattern] of rules)if(pattern.test(text))problems.push([path,label]);
}
if(problems.length){for(const [path,label] of problems)console.error(`${path}: ${label}`);process.exit(1);}
console.log(`Public file audit passed (${new Set(files).size} files). Review personal text and media separately.`);
