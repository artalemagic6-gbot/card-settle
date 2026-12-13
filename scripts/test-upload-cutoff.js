#!/usr/bin/env node
"use strict";
// 최근 정리일 is derived from the workbook upload history in public staging meta.
const assert=require("node:assert/strict"),fs=require("fs"),path=require("path"),vm=require("vm"),os=require("os"),{spawnSync}=require("child_process"),{JSDOM}=require("jsdom");
const root=path.join(__dirname,".."),U=require("../docs/settle-tools"),fixture=require("./fixtures/ui-example.json"),FG=require("./fixtures/fake-github.js");
const clone=o=>JSON.parse(JSON.stringify(o));
const H=[{uploadedAt:"2026-11-29T17:12:00+09:00"},{uploadedAt:"2026-12-11T18:44:00+09:00"}];

// Pure helpers
assert.deepEqual(U.uploadHistory(H),H.map(h=>h.uploadedAt));
assert.deepEqual(U.uploadHistory([H[1],H[0].uploadedAt,"bad",null,{},"2026-12-11T09:44:00Z"]),[H[0].uploadedAt,H[1].uploadedAt],"sorted, strings accepted, invalid ignored, same instant deduped");
assert.deepEqual(U.uploadHistory(undefined),[]);
assert.equal(U.reconciledAt([]),U.BASE_CUTOFF);assert.equal(U.reconciledAt(H),H[1].uploadedAt);
assert.deepEqual(U.reconciledTimeline(H),[U.BASE_CUTOFF,H[0].uploadedAt,H[1].uploadedAt]);
assert.equal(U.cutoffLabel(U.reconciledAt(H)),"12.11 18:44 (한국시간)");
// Deployed meta carries only timestamps.
const liveMeta=JSON.parse(fs.readFileSync(path.join(root,"docs/data/staging/meta.json"),"utf8"));
assert.deepEqual(liveMeta.uploads.slice(0,H.length),H,"earlier upload history is preserved");assert.ok(liveMeta.uploads.length>=H.length);assert.deepEqual(liveMeta.uploads.map(u=>u.uploadedAt),U.uploadHistory(liveMeta.uploads),"history is sorted and valid");for(const u of liveMeta.uploads)assert.deepEqual(Object.keys(u),["uploadedAt"]);

async function boot({meta,local,remote}){
 const gh=FG.makeFakeGitHub();
 const dom=new JSDOM(fs.readFileSync(path.join(root,"docs/index.html"),"utf8"),{url:"https://upload-cutoff.example.test/",runScripts:"outside-only",pretendToBeVisual:true}),w=dom.window,d=w.document,ctx=dom.getInternalVMContext();
 Object.defineProperty(w,"crypto",{value:require("node:crypto").webcrypto,configurable:true});if(!w.TextEncoder)w.TextEncoder=TextEncoder;if(!w.TextDecoder)w.TextDecoder=TextDecoder;
 const resp=(status,body)=>({ok:status>=200&&status<300,status,json:async()=>clone(body),text:async()=>JSON.stringify(body)});
 w.fetch=async(url,opts)=>{const s=String(url);if(s.startsWith("https://api.github.com/"))return gh.fetch(s,opts);if(s.includes("remote.json"))return resp(200,FG.REMOTE_CFG);if(s.includes("staging/meta.json")){if(meta==="fail")throw new Error("offline");return resp(200,meta)}return resp(200,fixture.config)};
 w.alert=()=>{};w.confirm=()=>true;w.HTMLDialogElement.prototype.showModal=function(){this.setAttribute("open","")};w.HTMLDialogElement.prototype.close=function(){this.removeAttribute("open")};
 if(local)w.localStorage.setItem("card-settle-pages-v2",JSON.stringify(local));
 for(const m of fs.readFileSync(path.join(root,"docs/index.html"),"utf8").matchAll(/<script src="\.\/([^?]+)\?/g))vm.runInContext(fs.readFileSync(path.join(root,"docs",m[1]),"utf8"),ctx);
 const run=s=>vm.runInContext(s,ctx),el=s=>d.querySelector(s);
 run(`PASS=${JSON.stringify(FG.PASS)}`);await run("start()");
 return {dom,run,el,gh,history(){run('view="history";render()');const t=el("#app").textContent;run('view="settle";render()');return t}};
}

(async()=>{
 // 1. Old saved state with a manually set date and manual history: display follows uploads, saved value untouched.
 const old={...clone(fixture.state),lastReconciledAt:"2026-10-18T02:30:00+09:00",cutoffHistory:[{previous:U.BASE_CUTOFF,current:"2026-10-18T02:30:00+09:00",savedAt:"x"}]};
 let app=await boot({meta:{...liveMeta,uploads:H},local:old});
 assert.equal(app.el("#cutoff-label").textContent,"12.11 18:44 (한국시간)");
 assert.equal(app.el("#cutoff-edit"),null);assert.equal(app.el("#cutoff-dialog"),null);assert.equal(app.el("#cutoff-form"),null);
 assert.equal(app.run("S.lastReconciledAt"),"2026-10-18T02:30:00+09:00","saved value is not rewritten on load");
 let h=app.history();assert.match(h,/현재 12\.11 18:44/);assert.match(h,/10\.17 01:00 \(한국시간\) → 11\.29 17:12/);assert.match(h,/11\.29 17:12 \(한국시간\) → 12\.11 18:44/);assert.ok(!/10\.18 02:30/.test(h),"manual history is not shown");
 assert.ok(h.indexOf("11.29 17:12 (한국시간) → 12.11")<h.indexOf("10.17 01:00 (한국시간) → 11.29"),"newest change first");
 // Saving keeps working and does not change the displayed date.
 assert.equal(await FG.connectAndMigrate(app.run,app.el),"migrated");app.el("#save").click();await app.run("saveTask");
 assert.equal(app.el("#cutoff-label").textContent,"12.11 18:44 (한국시간)");assert.equal(app.run("S.lastReconciledAt"),"2026-10-18T02:30:00+09:00");
 app.dom.window.close();
 // 2. No upload history in meta -> baseline; meta unreadable -> baseline.
 app=await boot({meta:{...liveMeta,uploads:undefined},local:old});assert.equal(app.el("#cutoff-label").textContent,"10.17 01:00 (한국시간)");app.dom.window.close();
 app=await boot({meta:"fail",local:old});assert.equal(app.el("#cutoff-label").textContent,"10.17 01:00 (한국시간)");app.dom.window.close();
 // 3. Fresh browser without saved state.
 app=await boot({meta:{...liveMeta,uploads:H}});assert.equal(app.el("#cutoff-label").textContent,"12.11 18:44 (한국시간)");app.dom.window.close();

 // 4. Exporter keeps the upload history and appends --uploaded-at.
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"settle-upload-test-")),out=path.join(dir,"out"),source=path.join(dir,"source.json"),exporter=path.join(root,"scripts/export-staging-to-docs.js"),env={...process.env,CARD_SETTLE_PASS:"synthetic-fixture-only"};
 fs.mkdirSync(out);fs.writeFileSync(path.join(out,"meta.json"),JSON.stringify({...liveMeta,file:"missing.enc",uploads:H}));
 // previous encrypted file missing would fail; seed via a first export without previous instead.
 fs.rmSync(path.join(out,"meta.json"));
 const exec=extra=>{fs.writeFileSync(source,JSON.stringify({cards:{shinhan:[{date:"2026-10-19",merchant:"예시",amount:100,cardRef:"A"}]}}));return spawnSync(process.execPath,[exporter,"--json",source,"--out",out,...extra],{env,encoding:"utf8"})};
 let r=exec([]);assert.equal(r.status,0,r.stderr);let m=JSON.parse(fs.readFileSync(path.join(out,"meta.json"),"utf8"));assert.equal(m.uploads,undefined);
 r=exec(["--uploaded-at","2026-11-29T17:12:00+09:00"]);assert.equal(r.status,0,r.stderr);m=JSON.parse(fs.readFileSync(path.join(out,"meta.json"),"utf8"));assert.deepEqual(m.uploads,[H[0]]);
 r=exec([]);assert.equal(r.status,0,r.stderr);m=JSON.parse(fs.readFileSync(path.join(out,"meta.json"),"utf8"));assert.deepEqual(m.uploads,[H[0]],"history preserved without option");
 r=exec(["--uploaded-at","2026-12-11T18:44:00+09:00"]);assert.equal(r.status,0,r.stderr);m=JSON.parse(fs.readFileSync(path.join(out,"meta.json"),"utf8"));assert.deepEqual(m.uploads,H);
 const before=fs.readFileSync(path.join(out,"meta.json"),"utf8");r=exec(["--uploaded-at","yesterday"]);assert.notEqual(r.status,0);assert.equal(fs.readFileSync(path.join(out,"meta.json"),"utf8"),before);
 fs.rmSync(dir,{recursive:true,force:true});
 console.log("test-upload-cutoff: ok (derived 최근 정리일 from upload history, no 일자 설정, history card timeline, old saved states untouched, exporter preserves/appends uploads)");
})().catch(e=>{console.error(e);process.exitCode=1});
