import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { openCommandClaims, syncGuildCommand } from '../packages/local/node-command-gateway.mjs';

const applicationId = '1100000000000000001', guildId = '1100000000000000002', commandId = '1100000000000000003';
const spec = {type:1,name:'sample-node',description:'Inspect this example node',default_member_permissions:'0',
  options:[{type:1,name:'health',description:'Read node health'}]};
const saved = {...spec,application_id:applicationId,guild_id:guildId,id:commandId};
const root = '/applications/'+applicationId+'/guilds/'+guildId+'/commands';

function server(initial,loseReceipt = false) {
  const rows = structuredClone(initial);
  const calls = [];
  return { rows,calls, async request(method,route,body) {
    calls.push([method,route]);
    if (method === 'GET' && route === root) return structuredClone(rows);
    if (method === 'POST' && route === root) rows.push({...saved,...body});
    else if (method === 'PATCH' && route === root+'/'+commandId) {
      const i = rows.findIndex(c => c.id === commandId); assert.ok(i >= 0);
      rows[i] = {...rows[i],...body};
    } else assert.fail('Unexpected REST write '+method+' '+route);
    if (loseReceipt) throw Error('Transport closed before the write receipt.');
    return rows.find(c => c.id === commandId);
  }};
}

const run = (api,mode = 'inspect',verify = async () => {}) =>
  syncGuildCommand({applicationId,guildId,spec,mode,verify,request:api.request});

test('read-only inspection distinguishes missing and drifted guild commands',async () => {
  const empty = server([]);
  assert.equal((await run(empty)).state,'missing');
  const drift = server([{...saved,options:[]}]);
  assert.equal((await run(drift)).state,'outdated');
  assert.deepEqual(empty.calls,[['GET',root]]);
  assert.deepEqual(drift.calls,empty.calls);
  const defaults = server([{...saved,options:[{...spec.options[0],options:[],required:false,autocomplete:false}]}]);
  assert.equal((await run(defaults,'register')).state,'verified');
  assert.deepEqual(defaults.calls,empty.calls);
});

test('writes only the named command and reads its guild identity back before reporting success',async () => {
  const sibling = {...saved,name:'existing-command',id:'1100000000000000055'};
  const initial = server([sibling],true);
  assert.deepEqual(await run(initial,'register'),{name:spec.name,id:commandId,state:'verified'});
  assert.deepEqual(initial.calls,[['GET',root],['POST',root],['GET',root]]);
  assert.deepEqual(initial.rows[0],sibling);
  const api = server([sibling,{...saved,default_member_permissions:null}]);
  assert.equal((await run(api,'register')).state,'verified');
  assert.deepEqual(api.calls,[['GET',root],['PATCH',root+'/'+commandId],['GET',root]]);
  assert.deepEqual(api.rows[0],sibling);
});

test('registration requires current privacy verification and unambiguous correct ownership',async () => {
  const api = server([]);
  await assert.rejects(run(api,'register',async () => {throw Error('Channel changed.');}),/Channel changed/);
  assert.deepEqual(api.calls,[]);
  for (const rows of [[saved,saved],[{...saved,guild_id:undefined}],[{...saved,application_id:guildId}],[{...saved,type:undefined}]]) {
    const wrong = server(rows);
    await assert.rejects(run(wrong,'register'),/ambiguous/);
    assert.deepEqual(wrong.calls,[['GET',root]]);
  }
  const missingReadback = server([]);
  missingReadback.request = async (method,route) => method === 'GET' ? [] : saved;
  await assert.rejects(run(missingReadback,'register'),/did not confirm/);
});

test('inference claims are atomic and survive a worker restart',t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'example-command-claims-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const id = '1100000000000000009';
  let journal = openCommandClaims(dir,applicationId,guildId);
  try {
    assert.throws(() => openCommandClaims(dir,applicationId,guildId),/holds this application/);
    assert.throws(() => journal.claim('a'),/interaction ID/);
    assert.equal(journal.claim(id),true);
    assert.equal(journal.claim(id),false);
  } finally {journal.close();}
  journal = openCommandClaims(dir,applicationId,guildId);
  try { assert.equal(journal.claim(id),false); }
  finally {journal.close();}
});
