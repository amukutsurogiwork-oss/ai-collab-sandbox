'use strict';
const t=require('node:test'), a=require('node:assert/strict');
const {parseWake,pickLatestWake,verifyCurrentWake}=require('../scripts/mone-door');
const mark='[AMANELIA-WAKE-MONE]';
const good=mark+' from=amu id=OLD-1';
const bad=mark+' from=amu id=undefined';
const row=(id,body,at='2026-12-13T00:00:00Z',who='OWNER')=>({id,body,author_association:who,created_at:at,updated_at:at,issue_url:'https://api.github.com/repos/example/repo/issues/44'});
t('reject placeholders, duplicates and empty or malformed values',()=>{
 for(const value of [bad,good+' id=SECOND',good+' from=someone',good.replace('OLD-1',''),good.replace('OLD-1','nUlL'),good.replace('OLD-1','NaN'),good.replace('id=','')]) a.equal(parseWake(value),null,value);
 a.deepEqual(parseWake(good+'\nsecond line'),{from:'amu',id:'OLD-1'});
 a.deepEqual(parseWake(mark+' from=アムChat id=M-001122334455'),{from:'アムChat',id:'M-001122334455'});
});
t('invalid newest owner signal never causes replay of any past valid signal',()=>{
 const old=row(1,good);
 a.equal(pickLatestWake([old,row(2,bad,'2026-12-13T00:01:00Z')]),null);
 a.equal(pickLatestWake([old,row(2,mark+' from=amu','2026-12-13T00:01:00Z')]),null);
 a.deepEqual(pickLatestWake([old,row(2,bad,'2026-12-13T00:01:00Z','NONE')]),{from:'amu',id:'OLD-1',at:old.created_at});
 a.equal(pickLatestWake([old,row(2,good)]),null);
 a.equal(pickLatestWake([old,{...row(2,good,'2026-12-13T00:01:00Z'),updated_at:'2026-12-13T00:02:00Z'}]),null);
});
t('current proof is bound to the original event body and ID, owner, and thread',()=>{
 const expected={id:'17',body:good,repository:'example/repo',issue:'44'};
 const actual=row(17,good);
 a.deepEqual(verifyCurrentWake(actual,expected),{from:'amu',id:'OLD-1'});
 for(const wrong of [{body:bad},{id:18},{author_association:'NONE'},{in_reply_to_id:1},{updated_at:'2026-12-13T00:01:00Z'},{issue_url:'https://api.github.com/repos/example/repo/issues/45'}]) a.equal(verifyCurrentWake({...actual,...wrong},expected),null);
 a.equal(verifyCurrentWake({...actual,body:bad},{...expected,body:bad}),null);
});
