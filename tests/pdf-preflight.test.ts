import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {executeFlowTask,type FlowTaskExecutionHost} from '../src/backend/project-flow-task-execution';
import {inspectPdfs} from '../src/backend/pdf-preflight';
import type {Task} from '../src/shared/project-flow';

test('skip deleted PDFs and non-PDF changes',async()=>{
  assert.deepEqual(await inspectPdfs('.', [{path:'a.pdf',kind:'deleted'},{path:'a.md',kind:'modified'}]),{errors:[],notes:[]});
});
test('broken PDF gets one repair in the original session and one decision',async t=>{
  const root=mkdtempSync(join(tmpdir(),'pdf-test-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  writeFileSync(join(root,'a.pdf'),'broken');
  const changes=[{path:'a.pdf',kind:'added' as const}];
  const probe=await inspectPdfs(root,changes);
  if(probe.notes[0]?.includes('PyMuPDF'))return t.skip('requires Python and PyMuPDF');
  assert.equal(probe.errors.length,1);
  const task={id:'t',flowId:'f',mode:'blind',sessionId:'s',memberId:'m',allowedPaths:['a.pdf'],completionCriteria:[],executionBase:{artifactId:'base'}} as unknown as Task;
  let runs=0,decisions=0;
  const host={
    flow:()=>({id:'f',projectId:'p',dispatchMode:'running'}),
    need:(table:string)=>table==='flow_tasks'?task:{id:'s',workspace:root},
    store:{get:(table:string)=>table==='projects'?{id:'p',directory:root}:undefined,list:()=>[],profile:()=>({name:'owner'}),put:()=>{},transaction:(fn:()=>void)=>fn()},
    artifacts:{capture:()=>({root}),get:()=>({root}),changes:()=>changes,remove:()=>{},version:()=>({})},
    operation:(_:unknown,_k:string,_t:unknown,id:string)=>{assert.equal(id,'s');return {}},
    protocol:(_:unknown,_k:string,prompt:string)=>{
      assert.ok(++runs<=2);
      if(runs===2)assert.match(prompt,/pdfRepairInstruction/);
      return {payload:{summary:'done'},runId:String(runs)};
    },
    update:(_:string,target:object,patch:object)=>Object.assign(target,patch),
    validOperation:()=>true,settleSupplements:()=>{},record:()=>({id:'sub'}),bindEvidence:()=>[],taskLevel:()=> 'none',
    pdfDecision:()=>decisions++,supersededOperation:()=>false,failOperation:()=>{},
  } as unknown as FlowTaskExecutionHost;
  await executeFlowTask(host,task);
  assert.equal(runs,2);
  assert.equal(decisions,1);
  assert.equal(task.status,'blocked');
});
