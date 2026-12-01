import assert from 'node:assert/strict';
import test from 'node:test';
import { handleNodeInteraction, nodeCommandSchema } from '../packages/local/node-commands.mjs';

const id = n => String(10000000000000000n+BigInt(n));
const node = {commandName:'lab-worker',applicationId:id(1),guildId:id(2),channelId:id(3),
  ownerId:id(4),resourceId:'example-node'};
const row = {id:node.resourceId,label:'Example node',endpoint:'http://example.invalid:11434',
  status:'ready',runtime:'test',models:['example-small'],loaded:['example-small']};

function setup(action='ask') {
  const events = [], replies = [], inputs = [], claimed = new Set();
  const asyncAction = name => async data => {events.push(name);replies.push(data);};
  const request = {
    id:id(6),commandId:id(5),commandName:node.commandName,commandGuildId:node.guildId,
    guildId:node.guildId,guild:{ownerId:node.ownerId},channelId:node.channelId,
    applicationId:node.applicationId,client:{user:{id:node.applicationId}},user:{id:node.ownerId,bot:false},
    isChatInputCommand:()=>true,isButton:()=>false,
    options:{getSubcommand:()=>action,getString:key=>key==='model'?'example-small':'Summarize this test.'},
    deferReply:asyncAction('defer'),editReply:asyncAction('edit'),reply:asyncAction('deny'),followUp:asyncAction('follow')
  };
  const options = {
    commandId:request.commandId,
    verify:async()=>{events.push('verify');return {id:node.channelId,guild_id:node.guildId};},
    catalog:async resource=>{events.push('catalog');assert.equal(resource,node.resourceId);return row;},
    status:async()=>{events.push('status');return 'The enrolled node is healthy.';},
    claim:async input=>{events.push('claim');if(claimed.has(input))return false;claimed.add(input);return true;},
    chat:async (input,{send,signal})=>{
      events.push('chat');inputs.push(input);assert.equal(signal.aborted,false);
      send({type:'output',text:'Test answer.'});
      return {type:'done',node:input.node,endpoint:input.endpoint,model:input.model,finishReason:'stop',
        elapsedMs:42,usageText:'8 tokens · provider fee USD 0 · electricity unmeasured.'};
    },
    sanitize:text=>text.replaceAll('fixture-secret','[redacted]')
  };
  const run = ()=>handleNodeInteraction(node,request,options);
  return {request,options,events,replies,inputs,run};
}

test('a deployment supplies the command name and named service capability',()=>{
  const base=nodeCommandSchema(node);
  assert.equal(base.name,node.commandName);assert.equal(base.type,1);assert.equal(base.default_member_permissions,'0');
  assert.deepEqual(base.options.map(v=>v.name),['status','models','ask']);
  assert.deepEqual(base.options[2].options.map(v=>v.name),['model','question']);
  const service = {command:{type:1,name:'service',description:'Check an enrolled service.'}};
  assert.deepEqual(nodeCommandSchema({...node,service}).options.at(-1),service.command);
  assert.throws(()=>nodeCommandSchema({...node,commandName:'bad command'}),/valid/);
});

test('asks one pinned local model, shows the native receipt and never repeats a claimed turn',async()=>{
  const f=setup();
  assert.equal(await f.run(),true);
  assert.deepEqual(f.events,['defer','verify','catalog','claim','chat','verify','edit']);
  assert.deepEqual(f.inputs,[{node:row.id,endpoint:row.endpoint,model:'example-small',
    messages:[{role:'user',content:'Summarize this test.'}]}]);
  assert.deepEqual(f.replies[0],{flags:64});
  assert.match(f.replies.at(-1).content,/42 ms[\s\S]*8 tokens[\s\S]*Test answer/);
  assert.deepEqual(f.replies.at(-1).allowedMentions.parse,[]);
  await f.run();
  assert.equal(f.inputs.length,1);assert.equal(f.events.filter(e=>e==='edit').length,1);
});

test('status and catalog consume no inference and expose the observations',async()=>{
  for(const [name,output] of [['status',/enrolled node is healthy/],['models',/Loaded · example-small/]]){
    const f=setup(name);await f.run();assert.match(f.replies.at(-1).content,output);
    assert.equal(f.events.includes('claim'),false);assert.equal(f.inputs.length,0);
    assert.equal(f.events.includes('catalog'),name==='models');
  }
});

test('only the bound application, operator, guild and registered command may read or generate',async()=>{
  for(const [key,value,handled] of [
    ['applicationId',id(8),false],['client',{user:{id:id(8)}},false],['commandName','other',false],
    ['channelId',id(8),true],['guildId',null,true],['guild',{ownerId:id(8)},true],
    ['user',{id:id(8),bot:false},true],['user',{id:node.ownerId,bot:true},true],
    ['commandGuildId',id(8),true],['commandId',id(8),true],['id','invalid',true]
  ]){
    const f=setup();f.request[key]=value;
    assert.equal(await f.run(),handled,key);
    assert.deepEqual(f.events,handled?['deny']:[],key);
    if(handled)assert.equal(f.replies[0].flags,64);
  }
  const noGuild=setup('status');noGuild.request.commandGuildId=null;
  await noGuild.run();assert.ok(noGuild.events.includes('status'));
  delete noGuild.options.commandId;
  await noGuild.run();assert.equal(noGuild.events.at(-1),'deny');
});

test('unsafe scope, invalid inputs and unverified replies cannot dispatch or disclose private text',async()=>{
  const wrong=setup();wrong.options.verify=async()=>({id:id(9),guild_id:node.guildId});
  await wrong.run();assert.equal(wrong.inputs.length,0);assert.match(wrong.replies.at(-1).content,/withheld/);
  const revoked=setup();let reads=0;revoked.options.verify=async()=>{
    if(++reads>1)throw Error('Room changed.');return {id:node.channelId,guild_id:node.guildId};};
  await revoked.run();assert.equal(revoked.inputs.length,1);assert.match(revoked.replies.at(-1).content,/withheld/);
  for(const override of [
    {catalog:async()=>({...row,id:'other-node'})},{catalog:async()=>null},
    {catalog:async()=>({...row,models:[],status:'auth',detail:'HTTP 401'})},{claim:null}
  ]){
    const f=setup();Object.assign(f.options,override);await f.run();assert.equal(f.inputs.length,0);
    assert.match(f.replies.at(-1).content,/failed/);
  }
  for(const [model,question] of [['alias:cloud','Hi'],['example-small',' '],['example-small','x'.repeat(1801)]]){
    const f=setup();f.request.options.getString=k=>k==='model'?model:question;await f.run();
    assert.equal(f.events.includes('claim'),false);
  }
  const f=setup();await handleNodeInteraction({...node,resourceId:null},f.request,f.options);
  assert.equal(f.events.includes('catalog'),false);
});

test('inference failures preserve a safe cause and mark missing usage, and incomplete answers stay private',async()=>{
  const f=setup();f.options.chat=async()=>{throw Error('Timeout fixture-secret Summarize this test.');};
  await f.run();const out=f.replies.at(-1).content;
  assert.match(out,/Timeout \[redacted\] \[question omitted\]/);assert.match(out,/cost are unknown/);
  for(const change of [{model:'other-model'},{endpoint:'http://alternate.invalid'},{finishReason:'length'}]){
    const g=setup();const chat=g.options.chat;g.options.chat=async(...args)=>({...await chat(...args),...change});
    await g.run();assert.doesNotMatch(g.replies.at(-1).content,/Test answer/);
  }
});

test('long output stays ephemeral with no ping and preserves the reply when Attach Files is unavailable',async()=>{
  for(const attach of [false,true]){
    const f=setup();f.request.appPermissions={has:()=>attach};
    const long='test line @everyone\n'.repeat(215);
    const chat=f.options.chat;
    f.options.chat=async(input,context)=>{context.send({type:'output',text:long});return chat(input,context);};
    await f.run();const sent=f.replies.slice(1);
    assert.ok(sent.every(r=>r.content.length<=2000 && r.allowedMentions.parse.length===0));
    if(attach){assert.equal(sent.length,1);assert.match(sent[0].files[0].attachment.toString(),/test line @everyone/);}
    else {assert.ok(sent.length>1);assert.ok(sent.slice(1).every(r=>(r.flags & 64)===64));
      assert.ok(sent.map(r=>r.content).join('').includes(long));}
  }
});

test('buttons require the original application author and use the named service adapter',async()=>{
  const f=setup('service');let calls=0;
  const scoped={...node,service:{buttonPrefix:'fixture:service:',handle:async()=>{calls++;return {
    content:'Approved operation receipt.',components:[]};}}};
  f.request.isButton=()=>true;f.request.isChatInputCommand=()=>false;f.request.customId='fixture:service:confirm';
  f.request.message={author:{id:id(8),bot:true}};await handleNodeInteraction(scoped,f.request,f.options);
  assert.equal(calls,0);f.request.message.author.id=node.applicationId;
  await handleNodeInteraction(scoped,f.request,f.options);assert.equal(calls,1);
  assert.deepEqual(f.replies.at(-1).components,[]);
  assert.deepEqual(f.replies.at(-1).allowedMentions.parse,[]);
});
