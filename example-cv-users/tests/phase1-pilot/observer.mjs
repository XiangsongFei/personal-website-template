// Only accepts a dedicated, already admitted observer. Never opens a connection.
// The controller owns target verification, read-only ACLs, TLS and disposal.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const sql=name=>readFileSync(new URL(name,import.meta.url),'utf8');
const workspace=sql('observe-private.sql'),windowQuery=sql('observe-window.sql');
export async function observePrivate(observer,owner){
  assert.match(owner,/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  await observer.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    const {rows:windows}=await observer.query(windowQuery,[owner]);
    const {rows:sites}=await observer.query(workspace,[owner]);
    assert.ok(windows.length,'owner not visible');
    const digest=createHash('sha256').update(owner).digest('hex');
    for(const row of windows){
      assert.equal(row.owner,digest);
      assert.equal(row.workspaces,sites.length);
    }
    for(const site of sites)assert.equal(site.owner,digest);
    return {windows,sites};
  }finally{
    await observer.query('ROLLBACK');
  }
}
