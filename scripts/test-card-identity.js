#!/usr/bin/env node
"use strict";
const assert=require("node:assert/strict"),fs=require("fs"),path=require("path"),vm=require("vm"),{JSDOM}=require("jsdom");
const root=path.join(__dirname,".."),U=require("../docs/settle-tools");

const coupang={date:"2026-11-08 22:01",merchant:"쿠팡(쿠페이)",amount:203000,approval_no:"30063685",cardRef:"(신) 쿠팡 와우 카드",cardLabel:"(신) 쿠팡 와우 카드"};
const bev={date:"2026-11-21 22:58",merchant:"크림주식회사",amount:1191500,approval_no:"30063737",cardRef:"BeV Ⅴ(베브 5)카드(포인트형)",cardLabel:"BeV Ⅴ(베브 5)카드(포인트형)"};
const oldCoupang={id:1,card:"kb",date:coupang.date,orig:coupang.merchant,amount:203000,sourceAmount:203000,approval_no:coupang.approval_no,cardRef:"KB ALL",sourceCardRef:"KB ALL",cardLabel:"kb KB ALL",note:"사용자 메모",category:"데이트",virtual:false};
const oldBev={id:2,card:"kb",date:bev.date,orig:bev.merchant,amount:1191500,sourceAmount:1191500,approval_no:bev.approval_no,cardRef:"KB ALL",sourceCardRef:"KB ALL",cardLabel:"kb KB ALL",category:"크림",virtual:false};
const settledBev={...oldBev,id:undefined,lid:"led-bev",settledAt:"2026-11-29T10:00:00+09:00",cardName:"국민"};

// Same approval+date+amount is the same source even if the card key was relabeled.
assert.equal(U.newRows([coupang],[{...oldCoupang}]).length,0);
assert.equal(U.newRows([coupang,bev],[oldCoupang]).length,1);
assert.equal(U.newRows([coupang,bev],[oldCoupang,oldBev]).length,0);
assert.equal(U.newRows([coupang,bev],[settledBev,oldCoupang]).length,0);
// Different amount still counts as a new row; different approval too.
assert.equal(U.newRows([{...coupang,amount:1}],[oldCoupang]).length,1);
assert.equal(U.newRows([{...coupang,approval_no:"other"}],[oldCoupang]).length,1);

const openAndSettled={
  txs:[{...oldCoupang,note:"사용자 메모",label:"수정한 이름",amount:203000,sourceAmount:203000}],
  ledger:[{...settledBev}],
  learnedRules:[{issuer:"kb",cardRef:"KB ALL",merchant:"쿠팡(쿠페이)",category:"개인"}],
  learningConflicts:[],
  cardAliases:{kb:{"KB ALL":"KB ALL"}}
};
const updated=U.applyImportedCardIdentity([coupang,bev],openAndSettled,"kb");
assert.ok(updated>=1);
assert.equal(openAndSettled.txs.length,1);
assert.equal(openAndSettled.txs[0].cardRef,"(신) 쿠팡 와우 카드");
assert.equal(openAndSettled.txs[0].sourceCardRef,"(신) 쿠팡 와우 카드");
assert.equal(openAndSettled.txs[0].cardLabel,"(신) 쿠팡 와우 카드");
assert.equal(openAndSettled.txs[0].note,"사용자 메모");
assert.equal(openAndSettled.txs[0].label,"수정한 이름");
assert.equal(openAndSettled.ledger[0].cardRef,"BeV Ⅴ(베브 5)카드(포인트형)");
assert.equal(openAndSettled.ledger[0].sourceCardRef,"BeV Ⅴ(베브 5)카드(포인트형)");
assert.equal(openAndSettled.learnedRules[0].cardRef,"(신) 쿠팡 와우 카드");
assert.equal(openAndSettled.cardAliases.kb["KB ALL"],undefined);
assert.equal(U.newRows([coupang,bev],[...openAndSettled.txs,...openAndSettled.ledger]).length,0,"migrated open and settled rows are not duplicated");

// Custom physical assignment is kept; a default KB ALL physicalRef is retargeted.
const custom={txs:[{...oldCoupang,physicalRef:"내가붙인별칭"}],ledger:[],cardAliases:{kb:{"내가붙인별칭":"생활"}},learnedRules:[],learningConflicts:[]};
U.applyImportedCardIdentity([coupang],custom,"kb");
assert.equal(custom.txs[0].physicalRef,"내가붙인별칭");
assert.equal(custom.txs[0].cardRef,"(신) 쿠팡 와우 카드");
assert.equal(U.cardLabel(custom.txs[0],custom),"생활");

const legacyPhysical={txs:[{...oldCoupang,physicalRef:"KB ALL"}],ledger:[],cardAliases:{},learnedRules:[],learningConflicts:[]};
U.applyImportedCardIdentity([coupang],legacyPhysical,"kb");
assert.equal(legacyPhysical.txs[0].physicalRef,"(신) 쿠팡 와우 카드");

// Nickname is the display label; the key stays. Ledger follows the live alias.
const nick={cardAliases:{kb:{"(신) 쿠팡 와우 카드":"쿠팡와우"}},txs:[],ledger:[{card:"kb",cardRef:"(신) 쿠팡 와우 카드",cardLabel:"(신) 쿠팡 와우 카드",physicalRef:"(신) 쿠팡 와우 카드"}]};
assert.equal(U.cardLabel(nick.ledger[0],nick),"쿠팡와우");
nick.cardAliases.kb["(신) 쿠팡 와우 카드"]="와우카드";
assert.equal(U.cardLabel(nick.ledger[0],nick),"와우카드");
assert.deepEqual(U.physicalCards(nick,"kb").map(r=>r.ref),["(신) 쿠팡 와우 카드"]);
assert.equal(U.physicalCards(nick,"kb")[0].label,"와우카드");

// JSDOM: re-import does not duplicate, migrates keys, and ledger shows the new nickname.
(async()=>{
  const html=fs.readFileSync(path.join(root,"docs/index.html"),"utf8");
  const dom=new JSDOM(html,{url:"https://card-identity.example.test/",runScripts:"outside-only",pretendToBeVisual:true});
  const w=dom.window,ctx=dom.getInternalVMContext();
  w.alert=()=>{};w.confirm=()=>true;
  w.HTMLDialogElement.prototype.showModal=function(){this.setAttribute("open","")};
  w.HTMLDialogElement.prototype.close=function(){this.removeAttribute("open")};
  Object.defineProperty(w,"crypto",{value:require("node:crypto").webcrypto,configurable:true});
  w.TextEncoder=TextEncoder;w.TextDecoder=TextDecoder;
  w.fetch=async()=>({ok:true,json:async()=>null});
  const run=s=>vm.runInContext(s,ctx);
  for(const m of html.matchAll(/<script src="\.\/([^?]+)\?/g))run(fs.readFileSync(path.join(root,"docs",m[1]),"utf8"));
  run("CFG="+JSON.stringify(JSON.parse(fs.readFileSync(path.join(root,"docs/data/config.json"),"utf8"))));
  run("S={v:3,acct:\"other\",cur:\"kb\",nextId:10,cards:Object.fromEntries(CFG.cards.map(c=>[c.id,{...c,used:0,cycleStart:null}])),accounts:Object.fromEntries(CFG.accounts.map(a=>[a.id,{...a}])),txs:[],ledger:[],cycles:[],cats:[...CFG.cats],catNames:Object.fromEntries(CFG.cats.map(c=>[c,c])),catAliases:Object.fromEntries(CFG.cats.map(c=>[c,c])),catColors:{},rules:[...CFG.rules],learnedRules:[],learningConflicts:[],cardAliases:{kb:{\"KB ALL\":\"예전이름\"}},lastReconciledAt:SettleTools.BASE_CUTOFF}");
  run("D=draftOf(S);dirty=false;STG=null;view='settle'");
  run(`D.txs.push({id:D.nextId++,card:"kb",date:${JSON.stringify(oldCoupang.date)},orig:${JSON.stringify(oldCoupang.orig)},label:"쿠팡",amount:203000,sourceAmount:203000,approval_no:${JSON.stringify(oldCoupang.approval_no)},cardRef:"KB ALL",sourceCardRef:"KB ALL",cardLabel:"kb KB ALL",category:"데이트",note:"열어둔 수정",chk:false,virtual:false})`);
  run(`D.ledger.push({lid:"led-1",card:"kb",cardName:"국민",date:${JSON.stringify(bev.date)},orig:${JSON.stringify(bev.merchant)},label:"크림",amount:1191500,sourceAmount:1191500,approval_no:${JSON.stringify(bev.approval_no)},cardRef:"KB ALL",sourceCardRef:"KB ALL",cardLabel:"kb KB ALL",category:"크림",settledAt:"2026-11-29T10:00:00+09:00",virtual:false})`);
  const beforeNote=run('D.txs[0].note'),beforeLedgerAmt=run('D.ledger[0].amount');
  run("STG="+JSON.stringify({cards:{kb:[coupang,bev]},issuerUsed:{kb:1191500}}));
  run('load("kb")');
  assert.equal(run("D.txs.filter(t=>t.card==='kb').length"),1,"open coupang is not duplicated");
  assert.equal(run("D.ledger.filter(t=>t.card==='kb').length"),1,"settled bev is not duplicated");
  assert.equal(run("D.txs[0].cardRef"),"(신) 쿠팡 와우 카드");
  assert.equal(run("D.ledger[0].cardRef"),"BeV Ⅴ(베브 5)카드(포인트형)");
  assert.equal(run("D.txs[0].note"),beforeNote);
  assert.equal(run("D.ledger[0].amount"),beforeLedgerAmt);
  assert.equal(run("D.cards.kb.used"),1191500);
  run('load("kb")');
  assert.equal(run("D.txs.filter(t=>t.card==='kb').length"),1);
  assert.equal(run("D.ledger.filter(t=>t.card==='kb').length"),1);
  run('D.cardAliases={kb:{"(신) 쿠팡 와우 카드":"와우","BeV Ⅴ(베브 5)카드(포인트형)":"베브5"}};S.ledger=JSON.parse(JSON.stringify(D.ledger));S.cardAliases=D.cardAliases;view="ledger";render()');
  const htmlOut=w.document.getElementById("app").textContent;
  assert.match(htmlOut,/베브5/);
  assert.doesNotMatch(htmlOut,/KB ALL/);
  assert.equal(run("SettleTools.cardLabel(D.txs[0],D)"),"와우");
  // Deleted shinhan cancel rows must not come back.
  run('STG={cards:{shinhan:[{date:"2026-11-13 00:47",merchant:"VINPEARL THANH NIEN QNAM",amount:-315600,approval_no:"440543",cardRef:"*981"}]},issuerUsed:{shinhan:0}}');
  const txsBefore=run("D.txs.length");
  run('load("shinhan")');
  assert.equal(run("D.txs.length"),txsBefore+1,"current staging would still add a leftover cancel if present");
  run('D.txs=D.txs.filter(t=>t.approval_no!=="440543")');
  run('STG={cards:{shinhan:[]},issuerUsed:{shinhan:0}}');
  const afterDelete=run("D.txs.length");
  run('load("shinhan")');
  assert.equal(run("D.txs.length"),afterDelete,"an omitted cancel is not resurrected");
  console.log("test-card-identity: ok (stable keys, reimport migration, ledger nicknames, cancel omission)");
  dom.window.close();
})().catch(e=>{console.error(e);process.exitCode=1});
