import assert from 'node:assert/strict';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ServiceIntents } from '../packages/local/node-service-intents.mjs';

const scope={application:'app',guild:'guild',channel:'room',owner:'owner',command:'registered-command',
  message:'original-reply',resource:'hardware:example'};
test('a service confirmation is scoped, durable and single use across worker restarts',t=>{
  const dir=mkdtempSync(path.join(tmpdir(),'service-confirmation-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'intents.db');
  const first=new ServiceIntents(file);
  const intent=first.preview(scope,'event',3,'restart',1000);
  assert.equal(first.preview(scope,'event',3,'restart',1000).id,intent.id);
  assert.throws(()=>first.preview(scope,'event',3,'stop'),/another preview/);
  for(const key of Object.keys(scope)) assert.throws(()=>first.select(intent.id,{...scope,[key]:'different'},'confirm',3,1100),/does not belong/);
  const other=new ServiceIntents(file);
  assert.equal(first.select(intent.id,scope,'confirm',3,1100).authorized,true);
  assert.equal(other.select(intent.id,scope,'confirm',3,1101).authorized,false);
  first.close();other.close();
  const next=new ServiceIntents(file);
  try {
    const prior=next.select(intent.id,scope,'confirm',3,2000);
    assert.equal(prior.authorized,false);assert.equal(prior.row.state,'claimed');
    next.finish(intent.id,'Verified running');assert.equal(next.select(intent.id,scope,'cancel',3,2001).row.result,'Verified running');
  } finally {next.close();}
});
test('expired and canceled previews never authorize a change',()=>{
  const store=new ServiceIntents(':memory:');
  try {
    for (const [id,decision,when,state] of [['first','cancel',1,'canceled'],['second','confirm',300000,'expired']]) {
      const intent=store.preview(scope,id,2,'start',0);
      assert.equal(store.select(intent.id,scope,decision,2,when).row.state,state);
      assert.equal(store.select(intent.id,scope,'confirm',2,when+1).authorized,false);
    }
    assert.throws(()=>store.preview(scope,'three',2,'custom'),/operation/);
    assert.throws(()=>store.preview({...scope,owner:''},'four',2,'stop'),/identify/);
    const stale=store.preview(scope,'old-revision',2,'restart',1);
    assert.throws(()=>store.select(stale.id,scope,'confirm'),/revision/);
    const rejected=store.select(stale.id,scope,'confirm',3,2);
    assert.equal(rejected.row.state,'stale');assert.equal(rejected.authorized,false);
    assert.equal(store.select(stale.id,scope,'confirm',2,3).authorized,false);
  } finally {store.close();}
});
