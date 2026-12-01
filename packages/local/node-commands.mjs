// The deployment supplies the enrolled identities, health probe, inference source and service adapter.
const privateReply = 64;
const suppressEmbeds = 4;
const quiet = {parse: [], repliedUser: false};
const snowflake = id => typeof id === 'string' && /^[1-9]\d{15,19}$/.test(id);
const maxReply = 2000, maxAnswer = 32768;
const inputError = message => Object.assign(new Error(message), {nodeCommandInput: true});

export function nodeCommandSchema({commandName, service}) {
  if (typeof commandName !== 'string' || !/^[a-z0-9_-]{1,32}$/.test(commandName))
    throw Error('Set a valid Discord command name for this node.');
  const options = [
    {type:1, name:'status', description:'Check this node and its inference service.'},
    {type:1, name:'models', description:'List the available and loaded models on this node.'},
    {type:1, name:'ask', description:'Send one question to a model on this node.', options:[
      {type:3, name:'model', description:'Enter the exact model name from models.', required:true, min_length:1, max_length:256},
      {type:3, name:'question', description:'Enter the text to send to this model.', required:true, min_length:1, max_length:1800}
    ]}
  ];
  if (service) options.push(service.command);
  return {name:commandName, type:1, description:'Check this node or ask a local model.',
    default_member_permissions:'0', options};
}

function failure(error, sanitize) {
  const reason = error?.nodeCommandInput ? error.message :
    sanitize ? sanitize(error?.message || String(error)) : 'The operation did not complete.';
  return String(reason).slice(0,1200);
}

async function checkRoom(scope, verify) {
  const room = await verify();
  if (room?.id !== scope.channelId || room.guild_id !== scope.guildId)
    throw inputError('Discord did not confirm the enrolled private channel.');
}

function listModels(node) {
  const names = node.models.join('\n') || 'None reported';
  const loaded = node.loaded == null ? 'Unknown' : node.loaded.join(', ') || 'None';
  return [node.label+' · '+node.runtime+' · '+node.status, node.endpoint || 'Endpoint unconfigured',
    'Loaded · '+loaded, ...(node.detail ? [node.detail] : []), 'Available models', names].join('\n');
}

// Prefer a single response. A guild can permit text commands without granting attachment access.
async function sendResult(i, result) {
  if (typeof result !== 'string') return i.editReply({...result, allowedMentions:quiet});
  const message = {content:result, allowedMentions:quiet, flags:suppressEmbeds};
  if (result.length <= maxReply) return i.editReply(message);
  if (i.appPermissions?.has('AttachFiles') && Buffer.byteLength(result) <= (i.attachmentSizeLimit ?? Infinity))
    return i.editReply({...message, content:'Open the attached result for the full text.',
      files:[{name:'node-result.txt', attachment:Buffer.from(result,'utf8')}]});

  // Keep below the response size and follow-up count limits, even without Attach Files.
  const partSize = 1900, maxLength = partSize * 5 - 5;
  let rest = result.length <= maxLength ? result :
    result.slice(0,maxLength-90)+'\n[Display limit reached. Ask for a shorter result or enable Attach Files.]';
  let first = true;
  while (rest) {
    let end = Math.min(partSize,rest.length);
    if (end < rest.length && /[\uD800-\uDBFF]/.test(rest[end-1])) end--;
    const content = rest.slice(0,end);
    rest = rest.slice(end);
    if (first) await i.editReply({...message,content});
    else await i.followUp({...message,content,flags:privateReply | suppressEmbeds});
    first = false;
  }
}

async function modelResult(scope, i, options, action, signal) {
  const id = scope.resourceId;
  if (!id) throw inputError('This node has no inference endpoint on this worker.');
  const row = await options.catalog(id,{dir:options.dir, signal});
  if (!row || row.id !== id) throw inputError('The enrolled inference endpoint is unavailable for this node.');
  if (action === 'models') return listModels(row);
  const model = i.options.getString('model',true);
  const question = i.options.getString('question',true);
  if (typeof model !== 'string' || !model || model.length > 256 || model !== model.trim() ||
      /[\x00-\x1f\x7f]/.test(model) || /:cloud$/i.test(model)) throw inputError('Select a local model from the catalog.');
  if (typeof question !== 'string' || !question.trim() || question.length > 1800)
    throw inputError('Enter a question of 1 to 1,800 characters.');
  if (!row.models.includes(model) || !row.endpoint) throw inputError(
    row.label+' · '+row.status+' · '+(row.detail || 'The selected model is unavailable at this endpoint.'));
  if (!options.claim) throw inputError('The interaction ledger is unavailable. No inference request was sent.');
  if (!await options.claim(i.id)) return null; // Preserve the result of the worker that first claimed this interaction.
  const input = {node:id, endpoint:row.endpoint, model, messages:[{role:'user',content:question}]};
  let answer = '', clipped = false;
  const send = event => {
    if (event.type !== 'output' || typeof event.text !== 'string') return;
    const remaining = maxAnswer-answer.length;
    if (event.text.length > remaining) clipped=true;
    answer += event.text.slice(0,remaining);
  };
  const started = Date.now();
  let receipt;
  try { receipt = await options.chat(input,{dir:options.dir,signal,send}); }
  catch (err) {
    const reason = failure(err,options.sanitize).replaceAll(question,'[question omitted]');
    return row.label+' · '+model+' · '+row.endpoint+'\nInference failed after '+(Date.now()-started)+' ms. '+reason+
      '\nToken usage and cost are unknown for this failed request.';
  }
  if (receipt?.type !== 'done' || receipt.node !== id || receipt.endpoint !== row.endpoint ||
      receipt.model !== model || receipt.finishReason !== 'stop' || !answer.trim())
    throw inputError('The inference service did not confirm a complete answer from the requested node and model.');
  const note = clipped ? '\n[Answer exceeded the 32,768-character display limit.]' : '';
  return [row.label+' · '+model+' · '+receipt.elapsedMs+' ms',row.endpoint,
    receipt.usageText || 'Token usage and cost are unknown.',receipt.telemetryNote,'',answer+note]
    .filter(line=>line !== undefined && line !== null).join('\n');
}

// verify() must check Discord's current application, guild owner, bot permissions and private room.
// claim(id) must reserve the interaction atomically before inference, including across worker restarts.
export async function handleNodeInteraction(scope, i, options) {
  const button = i.isButton?.() && scope.service && i.customId?.startsWith(scope.service.buttonPrefix);
  const slash = i.isChatInputCommand?.() && i.commandName === scope.commandName;
  if ((!button && !slash) || !snowflake(scope.applicationId) || i.applicationId !== scope.applicationId ||
      i.client?.user?.id !== scope.applicationId) return false;
  const actorAllowed = [scope.guildId,scope.channelId,scope.ownerId,i.id].every(snowflake) &&
    i.guildId === scope.guildId && i.channelId === scope.channelId &&
    i.guild?.ownerId === scope.ownerId && i.user?.id === scope.ownerId && i.user.bot === false;
  // Discord can omit the command-registration guild in the interaction data. The guild command
  // readback supplies its exact ID in that case. The receiving guild must always match.
  const pinnedCommand = snowflake(options.commandId) && i.commandId === options.commandId;
  const sourceAllowed = button ? i.message?.author?.id === scope.applicationId && i.message.author.bot === true :
    (i.commandGuildId === scope.guildId || (i.commandGuildId == null && pinnedCommand)) &&
      (!options.commandId || pinnedCommand);
  if (!actorAllowed || !sourceAllowed) {
    await i.reply({content:'Only the enrolled server owner can use this command in its bound private channel.',
      flags:privateReply,allowedMentions:quiet});
    return true;
  }
  try { await i.deferReply({flags:privateReply}); }
  catch (err) { if (err.code === 40060) return true; throw err; } // Another delivery already acknowledged this ID.

  const deadline = (i.createdTimestamp ?? Date.now()) + 14 * 60_000;
  const timeout = AbortSignal.timeout(Math.max(1,Math.min(14*60_000,deadline-Date.now())));
  const signal = options.signal ? AbortSignal.any([options.signal,timeout]) : timeout;
  let result;
  try {
    await checkRoom(scope,options.verify);
    signal.throwIfAborted();
    const action = button ? 'service' : i.options.getSubcommand(true);
    if (action === 'status') result = await options.status();
    else if (action === 'ask' || action === 'models') result = await modelResult(scope,i,options,action,signal);
    else if (action === 'service' && scope.service) result = await scope.service.handle(i,{...options,signal});
    else throw inputError('Choose a command registered for this node.');
  } catch (err) {
    result = 'Node command failed. '+failure(err,options.sanitize);
  }
  if (result === null) return true;
  // An extended inference request can outlive a route or permission change.
  try { await checkRoom(scope,options.verify); } catch {
    await i.editReply({content:'Discord could not verify the private channel. Result withheld.',allowedMentions:quiet});
    return true;
  }
  await sendResult(i,result);
  return true;
}
