'use strict';
// Run from the repo root after npm ci. The preview test needs a local source branch.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const yaml=require('js-yaml');
const vm=require('node:vm');
const source=require('node:fs').readFileSync(path.join(__dirname,'main.js'),'utf8');
let reply;
const obsidian={Plugin:class{},PluginSettingTab:class{},parseYaml:yaml.load,stringifyYaml:yaml.dump,requestUrl:async()=>reply};
const api={};
vm.compileFunction(source+'\nObject.assign(api,{Studio,format,buildArticle,hash,validateChange,readAsset,checkout,apply,serve,ask});',['require','module','api'])(id=>id==='obsidian'?obsidian:require(id),{},api);
const slug='jack-image-test';
const meta={date:'2026-12-20',title:'测试',slug,lang:'zh-CN',tags:['ai-infra']};
const body='![图一](assets/a.png)';
const zh=api.format(meta,body);
const english=(b,original=zh)=>api.format({...meta,lang:'en',title:'Test',slug:slug+'-en',source_hash:api.hash(original)},b);
test('draft properties never leak and code samples keep quoted dates',()=>{
  const example="~~~yaml\ndate: '2025-01-01'\n~~~";
  const input=api.format({...meta,private_notes:'secret',status:'draft'},example);
  const out=api.buildArticle(slug,input).posts[slug].text;
  assert.ok(out.includes(example));
  assert.doesNotMatch(out,/private_notes|secret|status:|translation_url/);
});
test('successful translation keeps a single shared target',async()=>{
  reply={status:200,json:{choices:[{finish_reason:'stop',message:{content:'Figure\n![Diagram](assets/a.png)'}}]}};
  const answer=await api.ask({url:'http://localhost:8000/chat',model:'demo'},'','translate',{meta,body});
  api.validateChange(body,answer);
  assert.throws(()=>api.validateChange(body,answer.replace('a.png','b.png')));
  assert.throws(()=>api.validateChange(body,'Figure'));
});
test('pasted image names are distinct even within a single event',async()=>{
  const vault={getAbstractFileByPath:()=>true,createBinary:async()=>{}};
  const file={type:'image/webp',arrayBuffer:async()=>new ArrayBuffer(1)};
  const links=await api.Studio.prototype.paste.call({app:{vault}},{slug,dir:'draft'},[file,file]);
  assert.equal(new Set(links.split('\n')).size,2);
});
test('reject missing images, stale translations, internal links and changed code',()=>{
  assert.throws(()=>api.buildArticle(slug,zh,english('no picture')));
  assert.throws(()=>api.buildArticle(slug,zh+'x',english(body)));
  for(const b of ['![[private.png]]','![](assets/../notes.png)','%% private %%','![x](other.jpg)']){
    assert.throws(()=>api.buildArticle(slug,api.format(meta,b)));
  }
  assert.throws(()=>api.validateChange(body,''));
  assert.throws(()=>api.validateChange('~~~js\n1\n~~~','~~~js\n2\n~~~'));
  assert.equal(api.buildArticle(slug,api.format(meta,'~~~md\n'+body+'\n~~~')).files.length,0);
});
test('reject partial response',async()=>{
  reply={status:200,json:{choices:[{finish_reason:'length',message:{content:'part'}}]}};
  await assert.rejects(api.ask({url:'http://localhost:8000/chat',model:'demo'},'','edit',{meta,body}));
});
test('save backup before transaction, refuse stale edits and failed backups',async()=>{
  const file={path:'40-Writing/Drafts/test/article.md',basename:'article'};
  let text='old',saved;
  const view={file,editor:{getValue:()=>text,offsetToPos:n=>n,transaction:t=>{assert.equal(saved,text);text=t.changes[0].text;}}};
  const app={workspace:{getLeavesOfType:()=>[{view}]},vault:{getAbstractFileByPath:()=>file,create:async(p,s)=>{saved=s;},adapter:{read:async()=>saved}}};
  const change=()=>api.apply(app,view,{path:file.path,text:'old'},file.path,'old','new');
  await change();assert.equal(text,'new');
  await assert.rejects(change());
  text='old';app.vault.create=async()=>{throw Error('no space');};
  await assert.rejects(change());assert.equal(text,'old');
});
test('clipboard → single asset → both Hexo pages and HTTP preview',async t=>{
  const data=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
  const repo=path.resolve(process.env.JACK_TEST_REPO||'.');
  const assets=new Map();
  const vault={getAbstractFileByPath:()=>true,createBinary:async(p,d)=>assets.set(path.basename(p),d)};
  const link=await api.Studio.prototype.paste.call({app:{vault}},{slug,dir:'test'},[{type:'image/png',arrayBuffer:async()=>data}]);
  const original=api.format(meta,link);
  const plan=api.buildArticle(slug,original,english(link.replace('图片','Test image'),original));
  assert.equal(plan.files.length,1);
  const result=await api.checkout({repo,node:process.execPath,git:'git'},plan,assets,false);
  t.after(result.clean);
  const server=await api.serve(result.folder);
  t.after(()=>{server.close();});
  const addr='http://127.0.0.1:'+server.address().port;
  for(const {url} of Object.values(plan.posts))assert.equal((await fetch(addr+url)).status,200);
  const response=await fetch(addr+plan.posts[slug].url+plan.files[0]);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),data);
});
