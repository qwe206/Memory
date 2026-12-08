import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
const {parse}=createRequire(import.meta.url)('acorn');
const source=await fs.readFile(new URL('../../core/autoHideManager.js',import.meta.url),'utf8');
const tree=parse(source,{ecmaVersion:'latest',sourceType:'module'});
const bindingURL='data:text/javascript;base64,'+Buffer.from(await fs.readFile(new URL('../chat-memory-bindings.js',import.meta.url),'utf8')).toString('base64');
const storySource=(await fs.readFile(new URL('../story-memory.js',import.meta.url),'utf8')).replace("'./chat-memory-bindings.js'",JSON.stringify(bindingURL));
const {storyHideProgress}=await import('data:text/javascript;base64,'+Buffer.from(storySource).toString('base64'));
const code=tree.body.filter(node=>node.type!=='ImportDeclaration').map(node=>source.slice(node.start,node.end)).join('\n');

async function harness(length=605) {
  const chat=Array.from({length},()=>({mes:'raw',is_system:false})),commands=[],notices=[];
  const settings={autoHideEnabled:false,autoHideSummarizedEnabled:false};
  let chatId='A',revision=0,recovering=false,book='book',progress=570,onRead;
  const context=()=>({chat,characterId:0,chatId});
  const story={archived:false,files:{A:{length},B:{length}}};
  const fixture={storyHideProgress,getMemoryStoryContext:()=>({story,chatFile:chatId}),getContext:context,extension_settings:{test:settings},extensionName:'test',
    chatKey:ctx=>ctx.chatId,isMemoryRecovering:()=>recovering,getRecoveryRevision:()=>revision,
    getTargetLorebookName:async()=>book,readGoldenLedgerProgress:async()=>{await onRead?.();return progress;},
    SlashCommandParser:class {parse(command){return{execute:async()=>{commands.push(command);const [,type,start,end]=command.match(/^\/(hide|unhide) (\d+)-(\d+)$/);for(let i=+start;i<=+end;i++)chat[i].is_system=type==='hide';}};}},
    notify:{info:message=>notices.push(message),success:message=>notices.push(message),error:message=>notices.push(message)}};
  globalThis.__floorFixture=fixture;
  const declarations=tree.body.filter(node=>node.type==='ImportDeclaration').flatMap(node=>node.specifiers.map(spec=>`const ${spec.local.name}=globalThis.__floorFixture[${JSON.stringify(spec.imported?.name||'default')}];`)).join('\n');
  const module=await import('data:text/javascript;base64,'+Buffer.from(declarations+'\n'+code+'\n//# sourceURL=manual-floor-test-'+Math.random()+'.js').toString('base64'));
  return{module,chat,commands,settings,notices,story,progress:value=>{progress=value;},book:value=>{book=value;},onRead:fn=>{onRead=fn;},switchChat:()=>{chatId='B';},recover:()=>{revision++;},busy:()=>{recovering=true;}};
}

test('one click hides the complete summarized prefix without DOM requirements or changing settings and tail',async()=>{
  const h=await harness();h.chat[580].is_system=true;const tail=structuredClone(h.chat.slice(570)),settings=structuredClone(h.settings);
  await h.module.executeManualCommand('hide_summarized');assert.deepEqual(h.commands,['/hide 0-569']);
  assert(h.chat.slice(0,570).every(message=>message.is_system));assert.deepEqual(h.chat.slice(570),tail);assert.deepEqual(h.settings,settings);
  await h.module.executeManualCommand('unhide_all');assert(h.chat.every(message=>!message.is_system));
});

test('each click reads current worldbook progress and clamps to available messages',async()=>{
  const h=await harness(5);h.progress(1);await h.module.executeManualCommand('hide_summarized');
  assert.deepEqual(h.commands,['/hide 0-0']);h.progress(100);await h.module.executeManualCommand('hide_summarized');assert.equal(h.commands.at(-1),'/hide 0-4');
});

test('missing progress, missing worldbook and empty chat do not execute hiding',async()=>{
  const h=await harness();h.progress(0);await h.module.executeManualCommand('hide_summarized');h.book(null);await h.module.executeManualCommand('hide_summarized');
  assert.deepEqual(h.commands,[]);assert(h.notices.length>=2);const empty=await harness(0);await empty.module.executeManualCommand('hide_summarized');assert.deepEqual(empty.commands,[]);
});

test('chat switches and archive recovery while reading progress cancel the action',async()=>{
  const h=await harness();h.onRead(h.switchChat);await h.module.executeManualCommand('hide_summarized');assert.deepEqual(h.commands,[]);
  const recovered=await harness();recovered.onRead(recovered.recover);await recovered.module.executeManualCommand('hide_summarized');assert.deepEqual(recovered.commands,[]);
  const busy=await harness();busy.busy();await busy.module.executeManualCommand('hide_summarized');assert.deepEqual(busy.commands,[]);
});

test('invalid or unreadable worldbook progress never hides messages',async()=>{
  const h=await harness();h.progress(NaN);await assert.rejects(h.module.executeManualCommand('hide_summarized'),/进度无效/);assert.deepEqual(h.commands,[]);
  h.onRead(()=>{throw new Error('worldbook failed');});await assert.rejects(h.module.executeManualCommand('hide_summarized'),/worldbook failed/);assert.deepEqual(h.commands,[]);
});

test('new unarchived chat inherits memory but neither automatic nor manual summarized hiding hides its messages',async()=>{
 const h=await harness(10);h.settings.autoHideSummarizedEnabled=true;h.progress(570);h.switchChat();
 await h.module.executeAutoHide();await h.module.executeManualCommand('hide_summarized');
 assert.deepEqual(h.commands,[]);assert(h.chat.every(m=>!m.is_system));
});
test('another file needs a contiguous verified prefix and respects a rolled-back seal',()=>{
 const story={files:{A:{},B:{summarizedThrough:900,skipThrough:900}}};
 assert.equal(storyHideProgress(story,'B',570),0);
 story.files.B.verifiedHideThrough=30;
 assert.equal(storyHideProgress(story,'B',570),30);
 assert.equal(storyHideProgress(story,'B',20),20);
});

test('one-message new chat keeps floor zero despite inherited progress 120',async()=>{
 const h=await harness(1);h.settings.autoHideSummarizedEnabled=true;h.progress(120);h.switchChat();
 await h.module.executeAutoHide();await h.module.executeManualCommand('hide_summarized');
 assert.deepEqual(h.commands,[]);assert.equal(h.chat[0].is_system,false);
});
test('archived chat ignores another active summary and automatic threshold hiding',async()=>{
 const h=await harness(31);h.story.archived=true;h.progress(120);
 h.settings.autoHideSummarizedEnabled=true;h.settings.autoHideEnabled=true;h.settings.autoHideThreshold=30;
 await h.module.executeAutoHide();await h.module.executeManualCommand('hide_summarized');
 assert.deepEqual(h.commands,[]);assert(h.chat.every(m=>!m.is_system));
 await h.module.executeManualCommand('manual_hide',{from:'0',to:'0'});
 assert.deepEqual(h.commands,['/hide 0-0']);
 await h.module.executeManualCommand('unhide_all');assert(h.chat.every(m=>!m.is_system));
});
test('verified current-file prefix hides only its confirmed range and honors rollback',async()=>{
 const h=await harness(40);h.switchChat();h.story.files.B.verifiedHideThrough=30;
 h.settings.autoHideSummarizedEnabled=true;h.progress(120);
 await h.module.executeAutoHide();assert.deepEqual(h.commands,['/hide 0-29']);
 assert(h.chat.slice(30).every(m=>!m.is_system));
 h.progress(20);await h.module.executeManualCommand('hide_summarized');assert.equal(h.commands.at(-1),'/hide 0-19');
});
test('active chat threshold mode still retains the configured last thirty messages',async()=>{
 const h=await harness(31);h.settings.autoHideEnabled=true;h.settings.autoHideThreshold=30;
 await h.module.executeAutoHide();assert.deepEqual(h.commands,['/hide 0-0']);
});
test('archiving during a progress read cancels automatic hiding',async()=>{
 const h=await harness(1);h.settings.autoHideSummarizedEnabled=true;
 h.onRead(()=>{h.story.archived=true;});await h.module.executeAutoHide();assert.deepEqual(h.commands,[]);
});
