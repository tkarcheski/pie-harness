import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const operations = new Set(['start','stop','restart']);
const sameTarget = (row, scope) => ['application','guild','channel','owner','command','message','resource']
  .every(key => row[key] === scope[key]);

// A Discord confirmation is a one-use authorization for one enrolled service revision.
// Claim before calling the adapter. A process crash leaves an observable, non-replayable action.
export class ServiceIntents {
  constructor(file) {
    this.db = new DatabaseSync(file,{timeout:5000});
    this.db.exec(`CREATE TABLE IF NOT EXISTS service_intents (
      id TEXT PRIMARY KEY, request TEXT NOT NULL, application TEXT NOT NULL, guild TEXT NOT NULL,
      channel TEXT NOT NULL, owner TEXT NOT NULL, command TEXT NOT NULL, message TEXT NOT NULL,
      resource TEXT NOT NULL, revision INTEGER NOT NULL, operation TEXT NOT NULL,
      expires INTEGER NOT NULL, state TEXT NOT NULL, result TEXT,
      UNIQUE(application,request))`);
  }
  close() { this.db.close(); }
  preview(scope, request, revision, operation, now=Date.now()) {
    if (!operations.has(operation) || !Number.isSafeInteger(revision) || revision<1 ||
        !request || ['application','guild','channel','owner','command','message','resource'].some(k=>typeof scope[k]!=='string' || !scope[k]))
      throw Error('Cannot identify the confirmed operation.');
    this.db.prepare(`INSERT INTO service_intents
      (id,request,application,guild,channel,owner,command,message,resource,revision,operation,expires,state)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'preview') ON CONFLICT(application,request) DO NOTHING`)
      .run(randomUUID(),request,scope.application,scope.guild,scope.channel,scope.owner,scope.command,scope.message,scope.resource,
        revision,operation,now+300000);
    const row=this.db.prepare('SELECT * FROM service_intents WHERE application=? AND request=?').get(scope.application,request);
    if (!sameTarget(row,scope) || row.revision!==revision || row.operation!==operation)
      throw Error('This request already belongs to another preview.');
    return row;
  }
  select(id,scope,decision,currentRevision,now=Date.now()) {
    if (!['confirm','cancel'].includes(decision)) throw Error('Unknown service decision.');
    if (!Number.isSafeInteger(currentRevision) || currentRevision<1) throw Error('The current service revision is required.');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row=this.db.prepare('SELECT * FROM service_intents WHERE id=?').get(id);
      if (!row || !sameTarget(row,scope)) throw Error('This service preview does not belong to this interaction.');
      let authorized=false;
      if (row.state==='preview') {
        if (row.expires<=now) row.state='expired';
        else if (decision==='cancel') row.state='canceled';
        else row.state=row.revision===currentRevision ? 'claimed' : 'stale';
        this.db.prepare('UPDATE service_intents SET state=? WHERE id=?').run(row.state,id);
        authorized=row.state==='claimed';
      }
      this.db.exec('COMMIT');
      return {row,authorized};
    } catch(error) { this.db.exec('ROLLBACK');throw error; }
  }
  finish(id,result) {
    if (typeof result!=='string' || !result.trim() || result.length>4000) throw Error('Invalid service receipt.');
    const written=this.db.prepare("UPDATE service_intents SET state='complete',result=? WHERE id=? AND state='claimed'").run(result,id);
    if (!written.changes) throw Error('This action has no outstanding confirmation.');
  }
}
