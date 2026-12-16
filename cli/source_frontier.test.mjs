import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import os from 'node:os';
const cli=fileURLToPath(new URL('./smart-connections.mjs',import.meta.url));
const run=promisify(execFile);
test('source-only coverage matches canonical index, applies tombstones, ignores dead paths',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'sc-frontier-'));
 try{
  const multi=path.join(root,'.smart-env','multi');await mkdir(multi,{recursive:true});
  const source=(name,vec)=>({path:name,embeddings:{fixture:{vec}}});
  for(const n of ['A.md','B.md','C.md'])await writeFile(path.join(root,n),'fixture');
  await writeFile(path.join(root,'.smart-env','smart_env.json'),JSON.stringify({smart_sources:{embed_model:{adapter:'fixture',fixture:{model_key:'fixture'}}}}));
  const records=[['smart_sources:A.md',source('A.md',[1,0])],['smart_blocks:A.md#1',{path:'A.md',embeddings:{fixture:{vec:[1,0]}}}],['smart_sources:B.md',source('B.md',[0,1])],['smart_sources:B.md',null],['SmartSource:C.md',source('C.md',[1,1])],['smart_sources:Missing.md',source('Missing.md',[1,1])]];
  await writeFile(path.join(multi,'records.ajson'),records.map(([key,value])=>JSON.stringify(key)+':'+JSON.stringify(value)).join(',\n'));
  const full=JSON.parse((await run(process.execPath,['--preserve-symlinks',cli,'status','--vault',root])).stdout);
  const lean=JSON.parse((await run(process.execPath,['--preserve-symlinks',cli,'status','--vault',root,'--source-frontier'])).stdout);
  assert.equal(full.embedded_sources,2);
  assert.deepEqual(lean.coverage.indexed_paths.sort(),['A.md','C.md']);
  assert.equal(lean.coverage.parse_errors,0);
  assert.equal(lean.embedded_sources,full.embedded_sources);
  const child=spawn(process.execPath,['--preserve-symlinks',cli,'lookup-stream','--vault',root],{stdio:['pipe','pipe','pipe']});
  let stdout='';child.stdout.setEncoding('utf8');child.stdout.on('data',c=>stdout+=c);
  child.stdin.end(JSON.stringify({id:'invalid',query:'',limit:5})+'\n');
  const code=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',resolve)});
  assert.equal(code,0);assert.deepEqual(JSON.parse(stdout),{id:'invalid',ok:false,error:'Smart Connections lookup failed'});
 }finally{await rm(root,{recursive:true,force:true});}
});
