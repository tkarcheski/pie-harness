import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';

const snowflake = value => typeof value === 'string' && /^[1-9]\d{15,19}$/.test(value);

// Discord can omit false flags and empty option arrays in its readback.
function optionShape(options = []) {
  return options.map(o => ({
    type:o.type, name:o.name, description:o.description, required:o.required ?? false,
    autocomplete:o.autocomplete ?? false, min_length:o.min_length, max_length:o.max_length,
    min_value:o.min_value, max_value:o.max_value, channel_types:o.channel_types ?? [],
    choices:(o.choices ?? []).map(c => ({name:c.name,value:c.value})), options:optionShape(o.options)
  }));
}

// The caller supplies authenticated REST and a fresh check of the installation and its audience.
// Inspection never writes. Registration changes only this application's named guild command.
export async function syncGuildCommand({applicationId, guildId, spec, mode = 'inspect', request, verify}) {
  if (!snowflake(applicationId) || !snowflake(guildId) || spec?.type !== 1 ||
      !/^[a-z0-9_-]{1,32}$/.test(spec.name) || spec.default_member_permissions !== '0' ||
      !['inspect','register'].includes(mode) || typeof verify !== 'function')
    throw Error('Select a bound application, guild and restricted slash command.');
  await verify();
  const root = '/applications/' + applicationId + '/guilds/' + guildId + '/commands';
  async function inspect() {
    const list = await request('GET',root);
    if (!Array.isArray(list)) throw Error('Discord returned an invalid guild command list.');
    const matches = list.filter(c => c?.name === spec.name && (c.type === spec.type || c.type == null));
    if (matches.length === 0) return {name:spec.name,state:'missing'};
    const [c] = matches;
    if (matches.length !== 1 || c.application_id !== applicationId || c.guild_id !== guildId ||
        c.type !== spec.type || !snowflake(c.id))
      throw Error('Discord returned an ambiguous command or a different application or guild.');
    const exact = c.description === spec.description && c.default_member_permissions === spec.default_member_permissions &&
      (c.nsfw ?? false) === (spec.nsfw ?? false) && isDeepStrictEqual(optionShape(c.options),optionShape(spec.options));
    return {name:spec.name,id:c.id,state:exact ? 'verified' : 'outdated'};
  }
  const current = await inspect();
  if (mode === 'inspect' || current.state === 'verified') return current;
  const {type, ...edit} = spec;
  let written, writeError;
  try {
    written = current.id ? await request('PATCH',root+'/'+current.id,edit) : await request('POST',root,spec);
  } catch (error) {
    // A timeout may follow a successful write. Reconcile before anyone retries it.
    writeError = error;
  }
  const after = await inspect();
  if (after.state !== 'verified' || (current.id && after.id !== current.id))
    throw writeError || Error('Discord did not confirm the requested guild command and options.');
  if (!writeError && !(written?.id === after.id && written.type === type && written.name === spec.name &&
      written.guild_id === guildId && written.application_id === applicationId))
    throw Error('Discord returned a different command registration receipt.');
  return after;
}

// Use one private state directory per enrolled application on its chosen gateway host.
export function openCommandClaims(directory, applicationId, guildId) {
  if (!snowflake(applicationId) || !snowflake(guildId)) throw Error('Invalid command claim scope.');
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  const lock = new DatabaseSync(path.join(directory,'command-gateway.lock.sqlite'));
  let db;
  try {
    lock.exec('BEGIN IMMEDIATE');
    db = new DatabaseSync(path.join(directory,'command-claims.sqlite'));
    db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS claims (' +
      'app TEXT NOT NULL,guild TEXT NOT NULL,interaction TEXT NOT NULL,claimed_at INTEGER NOT NULL,' +
      'PRIMARY KEY(app,guild,interaction))');
    const insert = db.prepare('INSERT INTO claims VALUES (?,?,?,?) ON CONFLICT(app,guild,interaction) DO NOTHING');
    return {
      claim(id) {
        if (!snowflake(id)) throw Error('Discord did not provide a valid interaction ID.');
        return insert.run(applicationId,guildId,id,Date.now()).changes === 1;
      },
      close() { try {db.close();} finally {lock.close();} }
    };
  } catch (error) {
    db?.close(); lock.close();
    if (error.errcode === 5) throw Error('Another command gateway holds this application state directory.');
    throw error;
  }
}
