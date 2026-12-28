import test from 'node:test';
import assert from 'node:assert/strict';
import {Engine} from '../src/backend/engine';
import {Store} from '../src/backend/store';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('tea room opens independent topics and restores archived history without compression', async ()=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),'fountain-topics-'));
  const store=new Store(directory);
  try {
    const first=store.currentRoomThread();
    store.put('room_threads',first.id,{...first,title:'Original'});
    const host={
      roomId:'global',roomStore:store,
      roomThread:(id:string)=>store.roomThread(id),
      changeRoom:(fn:()=>unknown)=>fn(),
      resetRoomSessions:async()=>{},
      setRoomState:()=>{},broadcast:()=>{},
      compressThread:()=>{throw Error('unexpected model call');},
    };
    const engine=Engine.prototype as any;
    const second=await engine.roomArchive.call(host,'Independent',false,undefined);
    assert.equal(store.currentRoomThread().id,second.id);
    assert.equal(second.title,'Independent');
    assert.equal(store.roomThread(first.id).archivedAt,undefined);
    assert.equal(store.roomThread(first.id).title,'Original');
    assert.equal(second.inherited,undefined);
    store.put('room_threads',first.id,{...store.roomThread(first.id),archivedAt:new Date().toISOString()});
    await engine.roomSelect.call(host,first.id);
    assert.equal(store.currentRoomThread().id,first.id);
    assert.equal(store.roomThread(first.id).archivedAt,undefined);
    assert.equal(store.roomThread(second.id).archivedAt,undefined);
  } finally {store.close();await rm(directory,{recursive:true,force:true});}
});
