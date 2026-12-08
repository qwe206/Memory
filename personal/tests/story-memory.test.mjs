import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
const { parse } = createRequire(import.meta.url)('acorn');
const read = file => fs.readFile(new URL('../../' + file, import.meta.url), 'utf8');
const url = text => 'data:text/javascript;base64,' + Buffer.from(text).toString('base64');
const bindingsURL = url(await read('personal/chat-memory-bindings.js'));
const binding = await import(bindingsURL);
const story = await import(url((await read('personal/story-memory.js')).replace("'./chat-memory-bindings.js'", JSON.stringify(bindingsURL))));
const recovery = await import(url(await read('personal/recovery.js')));
const ledger = await import(url(await read('personal/ledger.js')));
const names = await import(url(await read('personal/names.js')));
const fileProgress = await import(url((await read('personal/file-summary-progress.js')).replace("'./ledger.js'",JSON.stringify('data:text/javascript;base64,'+Buffer.from(await read('personal/ledger.js')).toString('base64')))) );
const regeneration = await import(url(await read('personal/regeneration.js')));
const chatSource = await import(url(await read('personal/story-chat-source.js')));

async function harness() {
  const state = { chats: {}, knowledgeBases: { role: {}, _global: {} } }, books = { book: { entries: { 0: { uid: 0, comment: names.SUMMARY_NAME, content: ledger.appendMicroSummaryBlock('', 'A剧情', 1, 30, 128000).content } } } };
  const chats = { A: Array.from({ length: 35 }, (_, n) => ({ mes: `A-${n}`, is_user: false, name: '角色' })), B: Array.from({ length: 35 }, (_, n) => ({ mes: `B-${n}`, is_user: false, name: '角色' })), C: Array.from({ length: 35 }, (_, n) => ({ mes: `C-${n}`, is_user: false, name: '角色' })) };
  let chatId = 'A', generation = 0, failSave = false, failList = false, failVisibility = false, changeOnSave, failRead = false, failGeneration = false, onGenerate, failIngest = false;
  const requests = [], backups = [];
  const ragSettings = { chatMemoryBindings: state, knowledgeBases: state.knowledgeBases };
  const rootSettings = { ngmsEnabled: true, historiographySilent: true, lorebookTarget: 'character_main', historiographySmallAutoEnable: true, historiographySmallTriggerThreshold: 30, historiographyRetentionCount: 5 };
  const ctx = () => ({ characterId: 0, chatId, getCurrentChatId: () => chatId, characters: [{ name: 'role', avatar: 'role.png' }], chat: chats[chatId], getRequestHeaders: () => ({}), extensionSettings: { 'hanlinyuan-rag-core': ragSettings } });
  const chunks = new Map();
  const owner = binding.bindingOwner(ctx());
  const funcs = ['getChatMemoryBindingContext','getMemoryStoryContext','resolveMemoryStoryWorldbook','setMemoryStoryWorldbook','recordMemorySummaryVisibility','captureMemoryStoryState','archiveMemoryStory','restoreMemoryStory','bindingFingerprint'];
  const ragSource = await read('core/rag-processor.js'), ast = parse(ragSource, { ecmaVersion: 'latest', sourceType: 'module' });
  const declarations = ast.body.map(n => n.declaration || n).filter(n => n.type === 'FunctionDeclaration' && funcs.includes(n.id.name)).map(n => ragSource.slice(n.start,n.end)).join('\n');
  const ragFixture = { ...binding, ...story, GLOBAL_SCOPE_ID:'_global',getLocalKnowledgeBases:()=>state.knowledgeBases.role,getGlobalKnowledgeBases:()=>state.knowledgeBases._global,getCharacterStableId:()=> 'role',settings: ragSettings, context: ctx(), SillyTavern: { getContext: ctx }, getChatId: () => chatId, saveSettings() {},
    fetch: async (_url, options) => { if (failList) { failList=false; return {ok:false}; } return { ok: true, json: async () => chunks.get(JSON.parse(options.body).collectionId) || [] }; } };
  const keys = Object.keys(ragFixture);
  const rag = new Function(...keys, declarations + ';return {' + funcs.join(',') + '};')(...keys.map(key => ragFixture[key]));
  const fixture = { ...ledger,...fileProgress,...names,...recovery,...rag,...regeneration,...story,...chatSource,
    default: { worldInfoCache: new Map() },
    confirmStoryLedgerWrite:async(_context,name,content,_invalidate,files)=>{const entry=names.findActiveSummary(books[name]);assert.equal(entry?.content,content);if(files)assert.deepEqual(entry.memorySummaryFiles,files);},
    readStoryChat: async (_context, file) => { if (failRead && file !== chatId) throw new Error('historical chat unavailable'); return chats[file]; },
    extensionName: 'test', extension_settings: { test: rootSettings }, getContext: ctx,
    characters: [{ data: { extensions: { world: 'book' } } }], world_names: ['book'],
    notify: { info() {}, warning(...args) { console.warn(...args); }, error(...args) { console.error(...args); }, success() {} },
    loadWorldInfo: async name => structuredClone(books[name] || null),
    createWorldInfoEntry: (_name, book) => { const uid = Math.max(-1, ...Object.keys(book.entries).map(Number)) + 1; return book.entries[uid] = { uid }; },
    saveWorldInfo: async (name, book) => { if (failSave) { failSave = false; return false; } books[name] = structuredClone(book); if (changeOnSave) { chatId = changeOnSave; changeOnSave = null; } return true; },
    withLoreLock: async (_name, action) => action(), saveLedgerBackup: async (...args) => {backups.push(structuredClone(args));},
    captureMemoryVisibility: () => recovery.captureVisibility(ctx()),
    planMemoryVisibility: (snapshot, progress) => recovery.visibilityPlan(ctx(),snapshot,progress),
    restoreMemoryVisibility: async (snapshot, progress) => { if (failVisibility) { failVisibility=false; throw new Error('visibility failure'); } const flags = recovery.visibilityPlan(ctx(),snapshot,progress); flags.forEach((flag,n) => { chats[chatId][n].is_system = flag; }); },
    captureMemoryKnowledgeState: () => [], restoreMemoryKnowledgeState: () => { throw new Error('new archives must restore exact bindings, not global KB switches'); },
    ingestTextToHanlinyuan: async () => failIngest ? { success: false, error: 'vector save failed' } : { success: true, count: 1 },
    getPresetPrompts: async () => [], getMixedOrder: () => [{type:'conditional',id:'coreContent'}], generateRandomSeed: () => 'seed', timelineReference: () => '',
    callNgmsAI: async messages => { requests.push(messages); if (onGenerate) await onGenerate(messages); if (failGeneration) throw new Error('generation unavailable'); return `generated-${++generation}`; }, executeAutoHide: async () => {}, applyExclusionRules: text => text,
    compatibleWriteToLorebook: async (name, comment, update, options = {}) => {
      if (failSave) { failSave = false; return false; }
      books[name] ||= { entries: {} }; if (!fixture.world_names.includes(name)) fixture.world_names.push(name);
      const entry = names.findActiveSummary(books[name]);
      if (entry) entry.content = update(entry.content);
      else { const uid = Object.keys(books[name].entries).length; books[name].entries[uid] = { uid, comment, content: update(null) }; }
      if (options.memorySummaryFiles) names.findActiveSummary(books[name]).memorySummaryFiles = structuredClone(options.memorySummaryFiles);
      return true;
    },
  };
  let source = await read('core/historiographer.js'), tree = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
  globalThis.__storyFixture = fixture;
  globalThis.localStorage = { getItem: () => null }; globalThis.document = { getElementById: () => ({ checked: false }), dispatchEvent() {} };
  for (const node of [...tree.body].reverse()) if (node.type === 'ImportDeclaration') {
    source = source.slice(0,node.start) + node.specifiers.map(spec => `const ${spec.local.name}=globalThis.__storyFixture[${JSON.stringify(spec.imported?.name || 'default')}];`).join('\n') + source.slice(node.end);
  }
  source = source.replace('await import("/scripts/world-info.js")','({reloadEditor:()=>{}})');
  const hist = await import(url(source + '\n//# sourceURL=story-host-test-' + Math.random() + '.js'));
  const add = (id, hashes = [1]) => { chunks.set(id, hashes); state.knowledgeBases.role[id]={id,owner:'role',enabled:true}; // Use explicit collection names in this host fixture.
    ragFixture.getLocalKnowledgeBases=()=>state.knowledgeBases.role;
    binding.updateChatBindings(state,owner,[chatId],[{collectionId:'role_'+id,name:id,hashes:null}]); chunks.set('role_'+id,hashes); };
  return { state, books, chats, rag, hist, owner, chunks, requests, backups, fixture, settings: rootSettings,
    blockReads(value) { failRead = value; }, blockGeneration(value) { failGeneration = value; }, onGenerate(fn) { onGenerate = fn; },
    blockIngest(value) { failIngest = value; },
    change(id) { rag.getMemoryStoryContext(); chatId = id; rag.getMemoryStoryContext(); }, add,
    failSave() { failSave = true; }, changeOnSave(id) { changeOnSave=id; }, failList() { failList = true; }, failVisibility() { failVisibility = true; }, current: () => rag.getMemoryStoryContext().story };
}

test('A archive, B fresh, C automatically inherits B, archive C and restore exact memory with summary', async () => {
  const h = await harness();
  const aBook = await h.hist.getTargetLorebookName(); h.add('A-memory',[1,2]);
  assert.equal(await h.hist.archiveCurrentLedger(),true);
  const archivedA = structuredClone(h.books[aBook].entries[0].amily3Archive);
  h.change('B'); const bBook = await h.hist.getTargetLorebookName(); assert.equal(bBook,aBook);
  assert.deepEqual(h.current().references,[]); assert.equal(await h.hist.executeManualSummary(1,30,true),true);
  h.add('B-memory',[11,12]); const bStoryId = h.current().id;
  h.change('C'); assert.equal(h.current().id,bStoryId); assert.equal(await h.hist.getTargetLorebookName(),bBook);
  assert.equal(h.rag.getMemoryStoryContext().chatFile,'C'); assert.equal(h.current().references[0].collectionId,'role_B-memory');
  h.chats.C.push(...Array.from({length:35},()=>({mes:'continued raw message',is_user:false})));
  await h.hist.checkAndTriggerAutoSummary();
  assert(h.requests[0].some(message => /【第 1 楼】/.test(message.content)));
  assert.equal(h.requests.length,2);
  assert(h.requests[1].some(message => /【第 31 楼】/.test(message.content)));
  assert.match(names.findActiveSummary(h.books[bBook]).content,/【31楼至60楼详细总结记录】/);
  assert.doesNotMatch(names.findActiveSummary(h.books[bBook]).content,/来源聊天文件|MemoryFiles/);
  h.add('C-memory',[21]); assert.equal(await h.hist.archiveCurrentLedger(),true);
  const archive = Object.values(h.books[bBook].entries).find(row=>row.amily3Archive?.story?.archiveChat === 'C');
  assert.equal(archive.amily3Archive.story.archiveChat,'C');
  assert.deepEqual(archive.amily3Archive.story.references.map(ref=>ref.collectionId),['role_B-memory','role_C-memory']);
  h.chunks.get('B-memory').push(999);
  h.change('A'); const archives = await h.hist.getArchivedLedgers();
  const cArchive = archives.find(item=>item.comment.includes(' · C')); assert(cArchive);
  assert.equal(await h.hist.restoreArchivedLedger(cArchive.key),true);
  assert.equal(await h.hist.getTargetLorebookName(),bBook);
  assert.deepEqual(h.current().references[0].hashes,['11','12']);
  assert(!h.current().references.some(ref=>ref.collectionId==='role_A-memory'));
  assert(h.chats.A.every(message=>message.is_system),'unrelated existing raw messages are hidden on cross-file recovery');
  const requestsBefore = names.findActiveSummary(h.books[bBook]).content;
  await h.hist.checkAndTriggerAutoSummary();
  assert.equal(names.findActiveSummary(h.books[bBook]).content,requestsBefore,'old raw messages are not summarized again after cross-file recovery');
  assert.deepEqual(h.books[aBook].entries[0].amily3Archive, archivedA);
  assert(h.current().id!==bStoryId,'restore creates a branch and preserves old files');
  assert.deepEqual(Object.keys(h.books[bBook].entries),['0','1'],'cross-file recovery reuses the archived entry and preserves the previous archive');
  assert.equal(h.books[bBook].entries[0].disable,true);
  assert.equal(h.books[bBook].entries[1].disable,false);
  assert.equal(h.books[bBook].entries[1].uid,archive.uid);
});

test('archiving in place and refreshing or auto-checking does not recreate a summary entry', async () => {
  const h = await harness();
  const book = await h.hist.getTargetLorebookName(); h.add('A-memory',[1,2]);
  const original = structuredClone(h.books[book].entries[0]);
  assert.equal(await h.hist.archiveCurrentLedger(),true);
  const archived = structuredClone(h.books[book]);
  assert.deepEqual(Object.keys(archived.entries),['0']);
  assert.equal(archived.entries[0].uid,original.uid);
  assert.equal(archived.entries[0].content,original.content);
  assert.equal(archived.entries[0].disable,true);
  assert.equal(names.findActiveSummary(archived),null);
  for (let n=0;n<2;n++) {
    assert.equal((await h.hist.getArchivedLedgers()).length,1);
    await h.hist.checkAndTriggerAutoSummary();
    assert.equal(await h.hist.executeManualSummary(1,30,true),false);
  }
  assert.equal(await h.hist.archiveCurrentLedger(),false);
  assert.deepEqual(h.books[book],archived);
  assert.equal(h.requests.length,0);
});

test('new chat after archive saves all three batches through 90 in the main book and retries a failed final batch', async () => {
  const h = await harness();
  await h.hist.getTargetLorebookName();
  assert.equal(await h.hist.archiveCurrentLedger(), true);
  const archived = structuredClone(h.books.book.entries[0]);
  h.change('B');
  h.chats.B = Array.from({ length: 95 }, (_, n) => ({ mes: `new-story-floor-${n + 1}`, is_user: false }));
  const notifications = [];
  h.fixture.notify.success = message => notifications.push(['success', message]);
  h.fixture.notify.error = (message, title, options) => notifications.push(['error', message, options]);
  h.onGenerate(() => { if (h.requests.length === 3) h.failSave(); });
  await h.hist.checkAndTriggerAutoSummary();
  assert.equal(await h.hist.readGoldenLedgerProgress('book'), 60);
  assert(notifications.some(([kind, message, options]) => kind === 'error' && /61～90/.test(message) && options?.timeOut === 0));
  assert(!notifications.some(([kind, message]) => kind === 'success' && /61～90/.test(message)));
  await h.hist.checkAndTriggerAutoSummary();
  const active = names.findActiveSummary(h.books.book);
  for (const range of ['1楼至30楼', '31楼至60楼', '61楼至90楼']) assert(active.content.includes(range));
  assert.equal(await h.hist.readGoldenLedgerProgress('book'), 90);
  assert(notifications.some(([kind, message]) => kind === 'success' && /61～90.*《book》/.test(message)));
  assert.deepEqual(h.books.book.entries[0], archived);
  assert.deepEqual(Object.keys(h.books), ['book']);
});

test('already assigned separate story books remain accessible after the routing fix', () => {
  const existing = { fresh: true, afterArchive: true, id: 'existing', worldbook: 'book · 剧情-existing' };
  assert.equal(story.storyWorldbook(existing, 'book'), 'book · 剧情-existing');
  assert.equal(story.storyWorldbook({ fresh: true, afterArchive: true, id: 'new' }, 'book'), 'book');
});

test('failed worldbook archive leaves storyline open and next file still inherits it', async () => {
  const h = await harness(); await h.hist.getTargetLorebookName(); h.add('A-memory');
  h.failSave(); assert.equal(await h.hist.archiveCurrentLedger(),false);
  assert.equal(h.current().archived,false);
  const original = h.current().id; h.change('B'); assert.equal(h.current().id,original);
  assert.equal(h.current().references[0].collectionId,'role_A-memory');
});

test('existing chat-specific bindings migrate separately; inspecting another file never joins a storyline', () => {
  const state = { chats: {} }, owner = 'character:role.png';
  binding.updateChatBindings(state,owner,['old-B'],[{collectionId:'B',hashes:null}]);
  const a = story.enterStory(state,owner,'A',10,()=> 'A-story');
  assert.equal(story.storyForChat(state,owner,'unopened'),null);
  const b = story.enterStory(state,owner,'old-B',15,()=> 'B-story'); assert.notEqual(a.id,b.id);
  story.archiveStory(state,owner,'old-B',{references:structuredClone(b.references)});
  const c = story.enterStory(state,owner,'C',2,()=> 'C-story'); assert.deepEqual(c.references,[]);
});

test('vector snapshot failure does not archive the worldbook or close the storyline', async () => {
  const h = await harness(); const book = await h.hist.getTargetLorebookName(); h.add('A-memory');
  const before = structuredClone(h.books[book]); h.failList();
  assert.equal(await h.hist.archiveCurrentLedger(),false);
  assert.deepEqual(h.books[book],before); assert.equal(h.current().archived,false);
  assert.equal(await h.hist.archiveCurrentLedger(),true);
});

test('failed recovery rolls back both storyline bindings and worldbook, then restores the same entry', async () => {
  const h = await harness(); const book = await h.hist.getTargetLorebookName(); h.add('A-memory',[1,2]);
  assert(await h.hist.archiveCurrentLedger());
  const beforeState=structuredClone(h.state), beforeBook=structuredClone(h.books[book]);
  h.failVisibility(); assert.equal(await h.hist.restoreArchivedLedger('0'),false);
  assert.deepEqual(h.state,beforeState); assert.deepEqual(h.books[book],beforeBook);
  assert.equal(await h.hist.restoreArchivedLedger('0'),true);
  assert.deepEqual(Object.keys(h.books[book].entries),['0']);
  assert.equal(h.books[book].entries[0].disable,false);
  assert.equal(h.books[book].entries[0].comment,names.SUMMARY_NAME);
  assert.equal(h.books[book].entries[0].amily3Archive,undefined);
  const restored = structuredClone(h.books[book]);
  assert.equal(await h.hist.restoreArchivedLedger('0'),false);
  assert.deepEqual(h.books[book],restored,'repeated clicks must not create or overwrite entries');
  assert.deepEqual(h.current().references[0].hashes,['1','2']);
});

test('repeated archive and restore cycles keep the entry UID and capture the latest memory', async () => {
  const h = await harness(); const book = await h.hist.getTargetLorebookName();
  const uid = h.books[book].entries[0].uid;
  for (let cycle=1;cycle<=3;cycle++) {
    const content = ledger.appendMicroSummaryBlock('',`剧情第${cycle}版`,1,30,128000).content;
    h.books[book].entries[0].content = content;
    h.add(`memory-${cycle}`,[cycle]);
    assert.equal(await h.hist.archiveCurrentLedger(),true);
    assert.equal((await h.hist.getArchivedLedgers()).length,1);
    assert.equal(await h.hist.restoreArchivedLedger('0'),true);
    assert.deepEqual(Object.keys(h.books[book].entries),['0']);
    assert.equal(h.books[book].entries[0].uid,uid);
    assert.equal(h.books[book].entries[0].content,content);
    assert.equal(h.books[book].entries[0].disable,false);
    assert.equal((await h.hist.getArchivedLedgers()).length,0);
    assert(h.current().references.some(ref=>ref.collectionId===`role_memory-${cycle}`&&ref.hashes.includes(String(cycle))));
  }
});

test('failed in-place restore save preserves the disabled entry and can retry', async () => {
  const h = await harness(); const book = await h.hist.getTargetLorebookName(); h.add('A-memory',[1,2]);
  assert.equal(await h.hist.archiveCurrentLedger(),true);
  const originalBook = structuredClone(h.books[book]), originalState = structuredClone(h.state);
  h.failSave();
  assert.equal(await h.hist.restoreArchivedLedger('0'),false);
  assert.deepEqual(h.books[book],originalBook);
  assert.deepEqual(h.state,originalState);
  assert.equal(await h.hist.restoreArchivedLedger('0'),true);
  assert.deepEqual(Object.keys(h.books[book].entries),['0']);
  assert.equal(h.books[book].entries[0].disable,false);
});

test('restoring an older entry archives the active entry without adding or deleting any entry', async () => {
  const h = await harness(); const book = await h.hist.getTargetLorebookName(); h.add('A-memory',[1]);
  assert.equal(await h.hist.archiveCurrentLedger(),true);
  const archived = structuredClone(h.books[book].entries[0]);
  h.books[book].entries[7] = {uid:7,comment:names.SUMMARY_NAME,disable:false,content:ledger.appendMicroSummaryBlock('','其他剧情',1,30,128000).content};
  h.books[book].entries[9] = {uid:9,comment:'其他条目',disable:false,content:'用户资料'};
  const priorContent = h.books[book].entries[7].content;
  const other = structuredClone(h.books[book].entries[9]);
  assert.equal(await h.hist.restoreArchivedLedger('0'),true);
  assert.deepEqual(Object.keys(h.books[book].entries),['0','7','9']);
  assert.equal(h.books[book].entries[0].uid,archived.uid);
  assert.equal(h.books[book].entries[0].content,archived.content);
  assert.equal(h.books[book].entries[0].disable,false);
  assert(names.isArchivedSummary(h.books[book].entries[7]));
  assert.equal(h.books[book].entries[7].disable,true);
  assert.equal(h.books[book].entries[7].content,priorContent);
  assert.deepEqual(h.books[book].entries[9],other);
});

test('switching chat while archive save is pending restores the original worldbook and leaves the storyline open', async () => {
  const h = await harness(); const book = await h.hist.getTargetLorebookName(); h.add('A-memory');
  const original = structuredClone(h.books[book]); h.changeOnSave('B');
  assert.equal(await h.hist.archiveCurrentLedger(),false);
  assert.deepEqual(h.books[book],original); assert.equal(h.current().archived,false);
});

test('missing bound hashes cannot silently produce a successful archive', async () => {
  const h = await harness(); await h.hist.getTargetLorebookName(); h.add('A-memory',[1]);
  binding.updateChatBindings(h.state,h.owner,['A'],[{collectionId:'role_A-memory',hashes:['1','missing']}]);
  // Convert an existing whole-library choice to a fixed selection for this check.
  h.current().references[0].hashes=['1','missing'];
  assert.equal(await h.hist.archiveCurrentLedger(),false); assert.equal(h.current().archived,false);
});

function savedLedger(progress) {
  return `【最新大总结｜1-${progress}楼】\n保留的剧情事实\n\n【前${progress}楼篇章编撰已完成】\n\n本条勿动【前${progress}楼总结已完成】否则后续总结无法进行。`;
}
async function rollbackHarness(length=605) {
  const h=await harness();await h.hist.getTargetLorebookName();
  h.chats.A=Array.from({length},(_,n)=>({mes:`raw-floor-${n+1}`,is_user:false,name:'角色'}));h.rag.getMemoryStoryContext();
  h.current().files.A.summarizedThrough=900;h.current().files.A.skipThrough=900;h.current().progress=900;
  h.books.book.entries[0].content=savedLedger(600);
  assert.equal(await h.hist.readGoldenLedgerProgress('book'),600);
  return h;
}

test('editing both worldbook seals from 600 to 570 resumes automatic summary at 571 despite stale file state',async()=>{
  const h=await rollbackHarness();
  h.books.book.entries[0].content=savedLedger(570).replace('保留的剧情事实','来源聊天文件："手动改过的聊天来源.jsonl"；本地第1至570楼。\n保留的剧情事实').replace('本条勿动','<!--MemoryFiles {"A":900,"other":1200} -->\n本条勿动');
  const edited=h.books.book.entries[0].content;
  assert.equal(await h.hist.readGoldenLedgerProgress('book'),570);await h.hist.checkAndTriggerAutoSummary();
  assert.equal(h.requests.length,1);assert(h.requests[0].some(message=>message.content.includes('【第 571 楼】')));
  assert(h.requests[0].some(message=>message.content.includes('raw-floor-600')));
  assert(!h.requests[0].some(message=>message.content.includes('手动改过的聊天来源.jsonl')));
  const saved=names.findActiveSummary(h.books.book).content;assert.match(saved,/【571楼至600楼详细总结记录】/);
  assert.match(saved,/【前570楼篇章编撰已完成】/);assert.match(saved,/保留的剧情事实/);
  assert.doesNotMatch(saved,/来源聊天文件|来源文件|MemoryFiles|MemorySource/);
  assert.equal(await h.hist.readGoldenLedgerProgress('book'),600);
  assert(h.backups.some(args=>args[2].content===edited),'cleanup first backs up the exact manually edited summary');
  assert.equal(h.current().files.A.summarizedThrough,900,'stale values are ignored rather than silently rewritten');
});

test('570 rollback still observes the configured 30-floor batch and five retained floors',async()=>{
  const h=await rollbackHarness(604);h.books.book.entries[0].content=savedLedger(570);
  await h.hist.checkAndTriggerAutoSummary();assert.equal(h.requests.length,0);assert.equal(await h.hist.readGoldenLedgerProgress('book'),570);
  h.chats.A.push({mes:'floor-605',is_user:false});await h.hist.checkAndTriggerAutoSummary();assert.equal(h.requests.length,1);
  await h.hist.checkAndTriggerAutoSummary();assert.equal(h.requests.length,1,'no repeated or short final batch');
});

test('manual batch summary also follows 570 rather than saved per-file progress',async()=>{
  const h=await rollbackHarness();h.books.book.entries[0].content=savedLedger(570);
  await h.hist.executeExpedition();assert.equal(h.requests.length,1);assert.equal(await h.hist.readGoldenLedgerProgress('book'),600);
  assert.match(h.books.book.entries[0].content,/【571楼至600楼详细总结记录】/);
});

test('editing only compilation marker does not change small-summary progress: the terminal seal is authoritative',async()=>{
  const h=await rollbackHarness();h.books.book.entries[0].content=savedLedger(600).replace('前600楼篇章编撰已完成','前570楼篇章编撰已完成');
  assert.equal(await h.hist.readGoldenLedgerProgress('book'),600);await h.hist.checkAndTriggerAutoSummary();assert.equal(h.requests.length,0);
});

test('rollback during generation discards the obsolete draft and respects the next 570-based attempt',async()=>{
  const h=await rollbackHarness(635);h.onGenerate(()=>{h.books.book.entries[0].content=savedLedger(570);});
  await h.hist.checkAndTriggerAutoSummary();assert.equal(h.books.book.entries[0].content,savedLedger(570));
  assert.equal(h.requests.length,1);h.onGenerate(null);await h.hist.checkAndTriggerAutoSummary();
  assert.match(h.books.book.entries[0].content,/【571楼至600楼详细总结记录】/);assert.match(h.books.book.entries[0].content,/【601楼至630楼详细总结记录】/);
});

test('generation failure and write failure preserve manually edited 570 and allow retry',async()=>{
  const h=await rollbackHarness();h.books.book.entries[0].content=savedLedger(570);h.blockGeneration(true);
  await h.hist.checkAndTriggerAutoSummary();assert.equal(await h.hist.readGoldenLedgerProgress('book'),570);
  h.blockGeneration(false);h.failSave();await h.hist.checkAndTriggerAutoSummary();assert.equal(await h.hist.readGoldenLedgerProgress('book'),570);
  await h.hist.checkAndTriggerAutoSummary();assert.equal(await h.hist.readGoldenLedgerProgress('book'),600);
});

test('source cleanup runs even below threshold and leaves both edited progress seals unchanged',async()=>{
  const h=await rollbackHarness(570);h.books.book.entries[0].content=savedLedger(570).replace('保留的剧情事实','来源聊天文件："obsolete.jsonl"；本地第1至570楼。\n保留的剧情事实').replace('本条勿动','<!--MemoryFiles {"A":999} -->\n本条勿动');
  await h.hist.checkAndTriggerAutoSummary();assert.equal(h.requests.length,0);assert.equal(await h.hist.readGoldenLedgerProgress('book'),570);
  assert.doesNotMatch(h.books.book.entries[0].content,/obsolete.jsonl|MemoryFiles/);assert.match(h.books.book.entries[0].content,/【前570楼篇章编撰已完成】/);
});

test('deleting the active summary never recovers progress from an old file cache',async()=>{
  const h=await rollbackHarness();h.books.book.entries={};assert.equal(await h.hist.readGoldenLedgerProgress('book'),0);
  await h.hist.checkAndTriggerAutoSummary();assert.match(h.books.book.entries[0].content,/【1楼至30楼详细总结记录】/);
});

test('cleanup failure never modifies the retained body or seals',async()=>{
  const h=await rollbackHarness();const edited=savedLedger(570).replace('保留的剧情事实','来源聊天文件："obsolete.jsonl"；本地第1至570楼。\n保留的剧情事实');h.books.book.entries[0].content=edited;h.failSave();
  await assert.rejects(h.hist.checkAndTriggerAutoSummary(),/保存失败/);assert.equal(h.books.book.entries[0].content,edited);assert.equal(h.requests.length,0);
});

test('parser and renderer remove only generated provenance and metadata, retaining ordinary filenames in story text',()=>{
  const text='【最新大总结】\n来源聊天文件："old.jsonl"；本地第1至30楼。\n角色提到了 report.txt，这是剧情事实。\n【以上小总结篇章编撰已完成】\n\n【31楼至60楼详细总结记录】\n来源聊天文件："other.jsonl"；本地第31至60楼；剧情第31至60楼。\n新事件\n<!--MemorySource {"rangeId":"old"} -->\n<!--MemoryFiles {"A":999} -->\n本条勿动【前60楼总结已完成】否则后续总结无法进行。';
  const parsed=ledger.parseLedgerForRefinement(text);assert(parsed.valid);assert.equal(parsed.totalFloors,60);assert.equal(parsed.pendingBlockCount,1);
  const merged=ledger.buildRollingLedgerContent('合并后的新事件',parsed,1);assert.doesNotMatch(merged,/来源聊天文件|old.jsonl|other.jsonl|MemoryFiles|MemorySource/);
  assert.match(merged,/report.txt/);assert.match(merged,/【最新大总结｜31-60楼】/);assert.match(merged,/【前60楼篇章编撰已完成】/);
  assert(ledger.parseLedgerForRefinement(merged).valid);
});

test('actual large-summary save after rollback carries neither provenance nor cached file progress',async()=>{
  const h=await rollbackHarness(635);h.books.book.entries[0].content=savedLedger(570);h.settings.historiographyLargeAutoEvery=2;
  await h.hist.checkAndTriggerAutoSummary();await h.hist.checkAndTriggerAutoSummary();
  const content=h.books.book.entries[0].content;assert.match(content,/【最新大总结｜571-630楼】/);assert.match(content,/【前630楼篇章编撰已完成】/);
  assert.doesNotMatch(content,/来源聊天文件|MemoryFiles|MemorySource/);assert.equal(await h.hist.readGoldenLedgerProgress('book'),630);
});

test('auto hide follows the edited worldbook progress rather than stale per-file completion',async()=>{
  const h=await rollbackHarness();h.books.book.entries[0].content=savedLedger(570);const commands=[];
  const fixture={...recovery,...story,getMemoryStoryContext:h.rag.getMemoryStoryContext,getContext:h.fixture.getContext,extensionName:'test',extension_settings:{test:{autoHideSummarizedEnabled:true}},readGoldenLedgerProgress:h.hist.readGoldenLedgerProgress,getTargetLorebookName:h.hist.getTargetLorebookName,SlashCommandParser:class{parse(command){commands.push(command);return{execute:async()=>{}};}},notify:{info(){},error(){},success(){}}};
  let source=await read('core/autoHideManager.js');const tree=parse(source,{ecmaVersion:'latest',sourceType:'module'});globalThis.__hideFixture=fixture;
  for(const node of [...tree.body].reverse())if(node.type==='ImportDeclaration')source=source.slice(0,node.start)+node.specifiers.map(spec=>`const ${spec.local.name}=globalThis.__hideFixture[${JSON.stringify(spec.imported?.name||'default')}];`).join('\n')+source.slice(node.end);
  const hide=await import(url(source+'\n//# sourceURL=worldbook-hide-test.js'));await hide.executeAutoHide();assert.deepEqual(commands,['/hide 0-569']);
});

test('new summaries preserve source and worldbook edit guards without writing filenames',async()=>{
  const h=await rollbackHarness();h.books.book.entries[0].content=savedLedger(570);h.onGenerate(()=>{h.chats.A[570].mes='edited raw';});
  await h.hist.checkAndTriggerAutoSummary();assert.equal(await h.hist.readGoldenLedgerProgress('book'),570);
  h.onGenerate(null);await h.hist.checkAndTriggerAutoSummary();assert.equal(await h.hist.readGoldenLedgerProgress('book'),600);
  assert(!h.requests.at(-1).some(message=>message.content.includes('来源文件 "A"')));
});

test('legacy independent-chat toggle cannot change current collection selection or remove existing bindings', async () => {
  const source=await read('core/rag-processor.js'),tree=parse(source,{ecmaVersion:'latest',sourceType:'module'});
  const node=tree.body.map(node=>node.declaration||node).find(node=>node.type==='FunctionDeclaration'&&node.id.name==='getCollectionId');
  const settings={retrieval:{independentChatMemoryEnabled:true},chatMemoryBindings:{chats:{old:[{collectionId:'preserved',hashes:null}]}}};
  const before=structuredClone(settings.chatMemoryBindings);
  const get=new Function('settings','lockedCollectionId','getDynamicCollectionId',source.slice(node.start,node.end)+';return getCollectionId;')(settings,null,async()=> 'same-collection');
  assert.equal(await get(),'same-collection');settings.retrieval.independentChatMemoryEnabled=false;assert.equal(await get(),'same-collection');
  assert.deepEqual(settings.chatMemoryBindings,before);
  const html=await read('assets/memory-knowledge/hanlinyuan.html');assert.doesNotMatch(html,/hly-independent-chat-memory|独立聊天记忆/);
});

async function misplacedSummary() {
  const h = await harness();
  await h.hist.getTargetLorebookName();
  await h.hist.archiveCurrentLedger();
  h.change('B');
  h.current().worldbook = 'book · 剧情-old';
  delete h.current().afterArchive;
  h.books[h.current().worldbook] = { entries: { 7: { uid: 7, comment: names.SUMMARY_NAME, disable: false, content: savedLedger(60) } } };
  h.fixture.world_names.push(h.current().worldbook);
  return h;
}
test('legacy assigned book migrates saved progress into main book and continues 61-90', async () => {
  const h = await misplacedSummary();
  const old = structuredClone(h.books['book · 剧情-old']), archive = structuredClone(h.books.book.entries[0]);
  h.chats.B = Array.from({length:95}, (_,n) => ({mes:`floor-${n+1}`,is_user:false}));
  assert.equal(await h.hist.getTargetLorebookName(), 'book');
  assert.equal(h.current().worldbook, 'book');
  assert.equal(await h.hist.readGoldenLedgerProgress('book'), 60);
  await h.hist.checkAndTriggerAutoSummary();
  assert.match(names.findActiveSummary(h.books.book).content, /【61楼至90楼详细总结记录】/);
  assert.deepEqual(h.books['book · 剧情-old'],old);
  assert.deepEqual(h.books.book.entries[0],archive);
  assert.equal(Object.keys(h.books.book.entries).length,2);
});
test('migration save failure keeps old binding and retries without losing progress', async () => {
  const h = await misplacedSummary(); h.failSave();
  await assert.rejects(h.hist.getTargetLorebookName(), /失败/);
  assert.equal(h.current().worldbook,'book · 剧情-old');
  assert.equal(names.findActiveSummary(h.books.book),null);
  assert.equal(await h.hist.getTargetLorebookName(),'book');
  assert.equal(await h.hist.readGoldenLedgerProgress('book'),60);
});
test('conflicting active summaries are preserved instead of overwritten', async () => {
  const h = await misplacedSummary();
  h.books.book.entries[4]={uid:4,comment:names.SUMMARY_NAME,content:savedLedger(30)};
  const before=structuredClone(h.books);
  await assert.rejects(h.hist.getTargetLorebookName(),/不同的活动总结/);
  assert.deepEqual(h.books,before);
  assert.equal(h.current().worldbook,'book · 剧情-old');
});
test('legacy fresh stories without afterArchive no longer create a story book', () => {
  assert.equal(story.storyWorldbook({fresh:true,id:'legacy'},'book'),'book');
});


test('one automatic event drains full batches and keeps the partial tail plus retention', async () => {
  const h=await rollbackHarness(674); h.books.book.entries[0].content=savedLedger(570);
  await h.hist.checkAndTriggerAutoSummary();
  assert.equal(h.requests.length,3);
  assert.equal(await h.hist.readGoldenLedgerProgress('book'),660);
  await h.hist.checkAndTriggerAutoSummary(); assert.equal(h.requests.length,3);
});
test('automatic catch-up rejects overlapping events and stops when disabled during a batch', async () => {
  const h=await rollbackHarness(695); h.books.book.entries[0].content=savedLedger(570);
  h.onGenerate(async()=>{ await h.hist.checkAndTriggerAutoSummary(); h.settings.historiographySmallAutoEnable=false; });
  await h.hist.checkAndTriggerAutoSummary();
  assert.equal(h.requests.length,1); assert.equal(await h.hist.readGoldenLedgerProgress('book'),600);
  h.onGenerate(null); h.settings.historiographySmallAutoEnable=true;
  await h.hist.checkAndTriggerAutoSummary();
  assert.equal(await h.hist.readGoldenLedgerProgress('book'),690);
});
test('chat switch stops catch-up without saving the old draft to another chat', async () => {
  const h=await rollbackHarness(695); h.books.book.entries[0].content=savedLedger(570);
  h.onGenerate(()=>h.change('B'));
  await assert.rejects(h.hist.checkAndTriggerAutoSummary(),/聊天或归档状态/);
  assert.equal(h.requests.length,1); assert.equal(await h.hist.readGoldenLedgerProgress('book'),570);
  h.change('A'); assert.equal(await h.hist.readGoldenLedgerProgress('book'),570);
});
test('vector-only saves do not loop over an unchanged worldbook cursor', async () => {
  const h=await rollbackHarness(695); h.books.book.entries[0].content=savedLedger(570);
  h.settings.historiographyWriteToLorebook=false; h.settings.historiographyIngestToRag=true;
  await h.hist.checkAndTriggerAutoSummary();
  assert.equal(h.requests.length,1); assert.equal(await h.hist.readGoldenLedgerProgress('book'),570);
});


test('manual ranges cannot skip unsummarized floors or advance the seal past a gap', async () => {
 const h=await harness();await h.hist.getTargetLorebookName();
 h.chats.A=Array.from({length:95},(_,n)=>({mes:`floor-${n+1}`,is_user:false}));
 const before=structuredClone(h.books);
 assert.equal(await h.hist.executeManualSummary(61,90,true),false);
 assert.deepEqual(h.books,before);assert.equal(h.requests.length,0);
 assert.equal(await h.hist.executeManualSummary(31,60,true),true);
 assert.equal(await h.hist.executeManualSummary(61,90,true),true);
});
test('batch initialization stops if the chat switches while worldbook progress is loading', async () => {
 const h=await rollbackHarness(695);h.books.book.entries[0].content=savedLedger(570);
 const src=await read('core/historiographer.js');const ast=parse(src,{ecmaVersion:'latest',sourceType:'module'});
 const node=ast.body.map(n=>n.declaration||n).find(n=>n.type==='FunctionDeclaration'&&n.id.name==='executeExpedition');
 let active='A',calls=0;const notices=[];
 const fixture={isExpeditionRunning:false,manualStopRequested:false,captureMemoryContext:()=>{const start=active;return()=>{if(active!==start)throw new Error('chat changed');};},document:{dispatchEvent(){}},CustomEvent:class{},extension_settings:{test:h.settings},extensionName:'test',getContext:()=>({chat:h.chats.A}),getTargetLorebookName:async()=> 'book',readGoldenLedgerProgress:async()=>{active='B';return 570;},executeManualSummary:async()=>{calls++;return true;},toastr:{info(){},warning(){},success(){},error:m=>notices.push(m)},console};
 const keys=Object.keys(fixture);const execute=new Function(...keys,src.slice(node.start,node.end)+';return executeExpedition;')(...keys.map(k=>fixture[k]));
 await execute();assert.equal(calls,0);assert(notices.some(m=>m.includes('chat changed')));
});
test('failed large-summary save does not mutate the loaded cached entry and invalidates cache', async () => {
 const src=await read('core/historiographer.js');const ast=parse(src,{ecmaVersion:'latest',sourceType:'module'});
 const node=ast.body.find(n=>n.type==='FunctionDeclaration'&&n.id.name==='saveLedgerIfUnchanged');
 const book={entries:{0:{content:'original'}}},invalidated=[];
 const fixture={withLoreLock:async(_,fn)=>fn(),loadWorldInfo:async()=>book,saveWorldInfo:async()=>false,confirmStoryLedgerWrite:async()=>{throw new Error('unexpected confirmation');},WorldInfo:{worldInfoCache:{delete:name=>invalidated.push(name)}}};
 const keys=Object.keys(fixture);const save=new Function(...keys,src.slice(node.start,node.end)+';return saveLedgerIfUnchanged;')(...keys.map(k=>fixture[k]));
 await assert.rejects(save('book',0,'original','replacement',()=>{}),/保存失败/);
 assert.equal(book.entries[0].content,'original');assert.deepEqual(invalidated,['book']);
});

test('switching chat during the inter-batch delay prevents the second batch', async () => {
 const src=await read('core/historiographer.js'),ast=parse(src,{ecmaVersion:'latest',sourceType:'module'});
 const node=ast.body.map(n=>n.declaration||n).find(n=>n.type==='FunctionDeclaration'&&n.id.name==='executeExpedition');
 let chat='A',progress=0,calls=0;const notices=[];
 const fixture={isExpeditionRunning:false,manualStopRequested:false,captureMemoryContext:()=>{const initial=chat;return()=>{if(chat!==initial)throw new Error('chat changed during delay');};},document:{dispatchEvent(){}},CustomEvent:class{},extension_settings:{test:{historiographySmallTriggerThreshold:30,historiographyRetentionCount:5}},extensionName:'test',getContext:()=>({chat:Array(95)}),getTargetLorebookName:async()=> 'book',readGoldenLedgerProgress:async()=>progress,executeManualSummary:async(start,end)=>{calls++;progress=end;return true;},setTimeout:fn=>{chat='B';fn();},toastr:{info(){},warning(){},success(){},error:m=>notices.push(m)},console};
 const keys=Object.keys(fixture),run=new Function(...keys,src.slice(node.start,node.end)+';return executeExpedition;')(...keys.map(k=>fixture[k]));
 await run();assert.equal(calls,1);assert.equal(progress,30);assert(notices.some(m=>m.includes('chat changed during delay')));
});

test('opening during character loading does not report an unbound book or cache a missing target', async () => {
 const h=await harness();const character=h.fixture.characters[0];
 delete h.fixture.characters[0];
 assert.equal(await h.hist.getTargetLorebookName(),null);
 await h.hist.checkAndTriggerAutoSummary();assert.equal(h.requests.length,0);
 assert.equal(await h.hist.executeManualSummary(1,30,true),false);
 assert.equal(h.requests.length,0);
 h.fixture.characters[0]=character;
 assert.equal(await h.hist.getTargetLorebookName(),'book');
 assert.equal(await h.hist.executeManualSummary(31,35,true),true);
});
test('live character binding takes precedence over an older imported character list', async () => {
 const h=await harness();const context=h.fixture.getContext();
 context.characters[0].data={extensions:{world:'live-book'}};
 // The harness context returns fresh objects; use an isolated resolver with real code.
 const src=await read('core/historiographer.js'),ast=parse(src,{ecmaVersion:'latest',sourceType:'module'});
 const node=ast.body.map(n=>n.declaration||n).find(n=>n.type==='FunctionDeclaration'&&n.id.name==='getTargetLorebookName');
 const fixture={extension_settings:{test:{lorebookTarget:'character_main'}},extensionName:'test',getContext:()=>context,characters:[{data:{extensions:{world:'stale-book'}}}],chatKey:()=> 'chat',resolveMainSummaryWorldbook:async name=>name};
 const keys=Object.keys(fixture),resolve=new Function(...keys,src.slice(node.start,node.end)+';return getTargetLorebookName;')(...keys.map(k=>fixture[k]));
 assert.equal(await resolve(),'live-book');
});

async function old55New39() {
 const h=await harness(); await h.hist.getTargetLorebookName();
 h.books.book.entries[0].content=savedLedger(55);
 h.chats.A=Array.from({length:60},(_,n)=>({mes:`old-${n+1}`,is_user:false}));
 h.chats.B=Array.from({length:39},(_,n)=>({mes:`new-${n+1}`,is_user:false}));
 h.change('B'); return h;
}
test('switching to a shorter chat preserves the worldbook progress without regenerating history', async()=>{
 const h=await old55New39();const before=structuredClone(h.books.book);
 assert.equal(await h.hist.readGoldenLedgerProgress('book'),55);
 await h.hist.checkAndTriggerAutoSummary();
 assert.equal(h.requests.length,0);assert.deepEqual(h.books.book,before);
 h.books.book=JSON.parse(JSON.stringify(h.books.book));
 h.change('A');assert.equal(await h.hist.readGoldenLedgerProgress('book'),55);
 h.change('B');assert.equal(await h.hist.readGoldenLedgerProgress('book'),55);
});

test('failed continuation preserves the worldbook seal and retries 56-85',async()=>{
 const h=await old55New39();
 h.chats.B=Array.from({length:90},(_,n)=>({mes:`continued-${n+1}`,is_user:false}));
 const before=structuredClone(h.books.book);h.failSave();
 await h.hist.checkAndTriggerAutoSummary();assert.deepEqual(h.books.book,before);
 assert.equal(await h.hist.readGoldenLedgerProgress('book'),55);
 await h.hist.checkAndTriggerAutoSummary();assert.equal(await h.hist.readGoldenLedgerProgress('book'),85);
 assert.equal(h.requests.length,2);
 for(const messages of h.requests){
  const text=messages.map(m=>m.content).join('\n');
  assert.match(text,/【第 56 楼】/);assert.doesNotMatch(text,/【第 1 楼】/);
 }
});

test('legacy file ranges and restored cursors cannot override a manually rolled back seal',async()=>{
 const h=await old55New39();const entry=h.books.book.entries[0];
 entry.memorySummaryFiles={version:1,ranges:[{file:'unmatched',localStart:1,globalStart:1,count:900}]};
 h.current().files.B.restoredThrough=900;
 assert.equal(await h.hist.readGoldenLedgerProgress('book'),55);
 entry.content=savedLedger(30);
 assert.equal(await h.hist.readGoldenLedgerProgress('book'),30);
 h.change('A');assert.equal(await h.hist.readGoldenLedgerProgress('book'),30);
 h.change('B');await h.hist.checkAndTriggerAutoSummary();assert.equal(h.requests.length,0);
});

test('archive restore with mismatched file metadata continues from 121 once, including manual guards',async()=>{
 const h=await harness();await h.hist.getTargetLorebookName();
 h.chats.A=Array.from({length:155},(_,n)=>({mes:`restored-${n+1}`,is_user:false}));
 const entry=h.books.book.entries[0];entry.content=savedLedger(120);
 entry.memorySummaryFiles={version:1,ranges:[{file:'old-chat-name',localStart:1,globalStart:1,count:120}]};
 assert.equal(await h.hist.archiveCurrentLedger(),true);
 const archive=(await h.hist.getArchivedLedgers())[0];
 assert.equal(await h.hist.restoreArchivedLedger(archive.key),true);
 assert.equal(await h.hist.readGoldenLedgerProgress('book'),120);
 assert.equal(await h.hist.executeManualSummary(1,30,true),false);
 assert.equal(h.requests.length,0);
 await h.hist.checkAndTriggerAutoSummary();
 assert.equal(h.requests.length,1);
 const text=h.requests[0].map(m=>m.content).join('\n');
 assert.match(text,/【第 121 楼】/);assert.match(text,/【第 150 楼】/);
 assert.doesNotMatch(text,/【第 1 楼】|【第 120 楼】/);
 assert.equal(await h.hist.readGoldenLedgerProgress('book'),150);
 assert.match(names.findActiveSummary(h.books.book).content,/【121楼至150楼详细总结记录】/);
 await h.hist.checkAndTriggerAutoSummary();assert.equal(h.requests.length,1);
});

test('native worldbook writer saves source file cursors in the same save as summary content',async()=>{
 const src=await read('core/tavernhelper-compatibility.js'),ast=parse(src,{ecmaVersion:'latest',sourceType:'module'});
 const node=ast.body.map(n=>n.declaration||n).find(n=>n.type==='FunctionDeclaration'&&n.id.name==='compatibleWriteToLorebook');
 let persisted={entries:{0:{uid:0,comment:'summary',content:'old',disable:false}}},saves=0;
 const fixture={withLoreLock:async(_,fn)=>fn(),isTavernHelperAvailable:()=>true,amilyHelper:{getLorebookEntries:()=>{throw new Error('must use native metadata-preserving path');}},loadWorldInfo:async()=>persisted,saveWorldInfo:async(_,book)=>{saves++;persisted=structuredClone(book);return true;},reloadEditor(){},document:{dispatchEvent(){}},CustomEvent:class{},console,toastr:{error(){},warning(){}}};
 const keys=Object.keys(fixture),write=new Function(...keys,src.slice(node.start,node.end)+';return compatibleWriteToLorebook;')(...keys.map(k=>fixture[k]));
 const files={version:1,ranges:[{file:'B',localStart:1,globalStart:56,count:30}]};
 assert.equal(await write('book','summary',()=> 'new',{memorySummaryFiles:files}),true);
 assert.equal(saves,1);assert.equal(persisted.entries[0].content,'new');assert.deepEqual(persisted.entries[0].memorySummaryFiles,files);
});

test('archive disables summary and vector retrieval together and restore re-enables the same saved data',async()=>{
 const h=await harness();const book=await h.hist.getTargetLorebookName();h.add('A-memory',[1,2]);
 const original=structuredClone(h.books[book].entries[0]);
 const bases=[{collectionId:'role_A-memory',enabled:true}];
 const available=()=>binding.restrictBasesToChat(bases,h.state,h.owner,'A');
 const status=()=>binding.knowledgeBindingState(h.state,h.owner,'A','role_A-memory',true);
 assert.equal(available().length,1);assert.equal(status().active,true);
 assert.equal(await h.hist.archiveCurrentLedger(),true);
 assert.equal(h.books[book].entries[0].disable,true);
 assert.equal(h.books[book].entries[0].uid,original.uid);
 assert.equal(h.books[book].entries[0].content,original.content);
 assert.deepEqual(available(),[]);assert.equal(status().active,false);assert.equal(status().label,'剧情已归档');
 assert.deepEqual(h.chunks.get('role_A-memory'),[1,2]);
 h.change('B');h.change('A');assert.deepEqual(available(),[]);
 assert.equal(await h.hist.restoreArchivedLedger('0'),true);
 assert.equal(h.books[book].entries[0].disable,false);
 assert.equal(h.books[book].entries[0].uid,original.uid);
 assert.equal(h.books[book].entries[0].content,original.content);
 assert.equal(available().length,1);assert.deepEqual(available()[0].boundHashes,['1','2']);
 assert.equal(status().active,true);assert.deepEqual(h.chunks.get('role_A-memory'),[1,2]);
});
