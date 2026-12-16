'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {createHash} = require('node:crypto');
const {test} = require('node:test');
const {existsSync} = require('node:fs');
const source = __dirname;
const {createServer} = require(path.join(source, 'server.js'));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
async function waitFor(fn, label) {
  for (let i = 0; i < 200; i++) { const result = await fn(); if (result) return result; await sleep(100); }
  throw new Error('Timed out: ' + label);
}
async function connect(url) {
  const socket = new WebSocket(url), pending = new Map(); let id = 0;
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, {once:true}); socket.addEventListener('error', reject, {once:true}); });
  socket.addEventListener('message', event => {
    const data = JSON.parse(event.data), task = pending.get(data.id);
    if (task) { pending.delete(data.id); data.error ? task.reject(Error(JSON.stringify(data.error))) : task.resolve(data.result); }
  });
  return {socket, send(method, params = {}) { return new Promise((resolve, reject) => { const n = ++id; pending.set(n, {resolve,reject}); socket.send(JSON.stringify({id:n,method,params})); }); }};
}
const browserPath = process.env.XML_EDITOR_TEST_BROWSER || [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
].find(existsSync);

// Run with runtime/node.exe --test browser-save.test.cjs (no npm packages needed).
const browserOptions = {
  skip: !browserPath || typeof WebSocket === 'undefined' ? 'Requires Edge/Chrome and Node.js with built-in WebSocket' : false,
  timeout:60000
};
async function withEditorBrowser(run) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'xml-editor-root-save-'));
  const fixtures = [
    {name:'template.xml',bom:true,declaration:"<?xml version='1.0' encoding='utf-8' standalone='yes'?>",pi:true},
    {name:'선언 있음.xml',bom:false,declaration:'<?xml version="1.0" encoding="UTF-8"?>',pi:false},
    {name:'선언 없음.xml',bom:false,declaration:'',pi:false},
    {name:'스타일시트.xml',bom:false,declaration:'',pi:true},
    {name:'BOM만.xml',bom:true,declaration:'',pi:true}
  ];
  for (const file of fixtures) {
    file.text = (file.bom ? '\ufeff' : '') + file.declaration + (file.pi ? '<?xml-stylesheet type="text/xsl" href="layout.xsl"?>' : '')
      + '<!-- before root -->\r\n<Service xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">\r\n  <User name="'+file.name+'">\r\n    <RoleBtn name="기본" pos="1" visible="X">\r\n'
      + '      <FuncBtn name="내보내기" pos="3" visible="X">\r\n        <FuncBtn name="하위" pos="1" visible="X" />\r\n'
      + (file.name === '선언 있음.xml' ? '        <FuncBtn name="파일 전용 하위" pos="2" visible="X" />\r\n' : '')
      + '      </FuncBtn>\r\n'
      + (file.name === '선언 없음.xml' ? '' : '      <FuncBtn name="설정" pos="2" visible="X" />\r\n')
      + '      <FuncBtn name="문서" pos="1" visible="X" />\r\n'
      + (file.name === '선언 있음.xml' ? '      <FuncBtn name="충돌" pos="4" visible="X" />\r\n' : '')
      + '    </RoleBtn>\r\n    <RoleBtn name="보조" pos="2" visible="X">\r\n      <FuncBtn name="기록" pos="1" visible="X" />\r\n    </RoleBtn>\r\n  </User>\r\n</Service><!-- after root -->\r\n';
    await fs.writeFile(path.join(directory,file.name),file.text);
  }
  for (const name of ['index.html','app.js','style.css']) await fs.copyFile(path.join(source,name),path.join(directory,name));
  await fs.mkdir(path.join(directory,'output'));
  for (const file of ['output/xml-glance.html','.xml-editor-preview.xml']) await fs.copyFile(path.join(source,file),path.join(directory,file));
  const server = createServer(directory); await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const origin = `http://127.0.0.1:${server.address().port}`, profile = path.join(directory,'edge-profile');
  const edge = spawn(browserPath, ['--headless=new','--disable-gpu','--disable-background-networking','--disable-extensions','--no-first-run','--no-default-browser-check',`--user-data-dir=${profile}`,'--remote-debugging-port=0','about:blank'], {windowsHide:true,stdio:'ignore'});
  let browser, page;
  try {
    const portText = await waitFor(() => fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8').catch(() => null),'Edge CDP');
    const [debugPort,endpoint] = portText.trim().split(/\r?\n/);
    browser = await connect(`ws://127.0.0.1:${debugPort}${endpoint}`);
    const {targetId} = await browser.send('Target.createTarget',{url:origin});
    const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
    page = await connect(targets.find(target => target.id === targetId).webSocketDebuggerUrl);
    const evaluate = async expression => {
      const result = await page.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
      if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    };
    console.log('Browser:', (await browser.send('Browser.getVersion')).product);
    await waitFor(() => evaluate(`!!document.querySelector('#body [data-r="0"][data-c="0"]') && !document.getElementById('addRole').disabled`),'app load');
    await run({evaluate,page,directory,server,origin,fixtures});
  } finally {
    if(browser) await browser.send('Browser.close').catch(()=>{});
    page?.socket.close(); browser?.socket.close(); edge.kill();
    await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});
    const resolved = await fs.realpath(directory), temporaryRoot = await fs.realpath(os.tmpdir());
    assert.equal(path.dirname(resolved),temporaryRoot);
    assert(path.basename(resolved).startsWith('xml-editor-root-save-'));
    await fs.rm(resolved,{recursive:true,force:true,maxRetries:8,retryDelay:250});
  }
}

test('real browser saves XML with exactly one root and preserves declaration, BOM, comments and processing instructions', browserOptions, () =>
  withEditorBrowser(async ({evaluate,page,directory,server,origin,fixtures}) => {
    assert.equal(await evaluate('(' + verifyRoleLayout.toString() + ')()'),'PASS');
    for (const [width,height] of [[1280,720],[1440,960]]) {
      await page.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
      assert.equal(await evaluate('(' + verifyRoleGridGeometry.toString() + ')()'),'PASS');
      if (process.env.XML_EDITOR_TEST_SCREENSHOT_DIR) {
        const screenshotDirectory = path.resolve(process.env.XML_EDITOR_TEST_SCREENSHOT_DIR);
        await fs.mkdir(screenshotDirectory,{recursive:true});
        const {data} = await page.send('Page.captureScreenshot',{format:'png'});
        await fs.writeFile(path.join(screenshotDirectory,`role-8x2-${width}x${height}.png`),Buffer.from(data,'base64'));
      }
    }
    assert(await evaluate(`(() => {
      for(let i=0;i<4;i++) document.getElementById('undo').click();
      return document.getElementById('download').disabled && document.querySelectorAll('#roleLayout [data-layout-key]').length===2;
    })()`));
    console.log('PASS: 8x2 role grid, positions 15/16 add and edit, position 17 rejected, undo, aligned 7x7 functions and no clipping at 720p/960p');
    assert.equal(await evaluate('(' + verifyPositionOrdering.toString() + ')()'),'PASS');
    console.log('PASS: numeric sibling sorting, nested/role movement, selection, paste, blur, additions and undo/redo');
    const preservationResult = await evaluate('(' + verifyPreservation.toString() + ')()');
    assert.equal(preservationResult,'PASS');
    for (let round = 1; round <= 3; round++) {
      const edited = await evaluate(`(() => {
        const columns = [...document.querySelectorAll('#body [data-r="0"][data-c]')].map(cell=>cell.dataset.c);
        for (const column of columns) {
          const cell=document.querySelector('#body [data-r="0"][data-c="'+column+'"]');
          cell.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
          const input=document.querySelector('.cell-editor');
          if(!input) throw new Error('No editor for '+column);
          input.value=input.value==='O'?'X':'O';
          input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
        }
        const save=document.getElementById('download');
        if(save.disabled) throw new Error('Save disabled');
        save.click(); return columns.length;
      })()`);
      await waitFor(() => evaluate(`document.getElementById('download').getAttribute('aria-busy')==='false'`),'save complete');
      const notice = await evaluate(`document.getElementById('message').textContent`);
      const entries = await (await fetch(origin+'/api/files')).json();
      assert.equal(edited,fixtures.length);
      assert.equal(entries.length,fixtures.length);
      for (const file of entries) {
        const text = Buffer.from(file.data,'base64').toString('utf8');
        const fixture = fixtures.find(item=>item.name===file.name);
        assert.equal(text,fixture.text.replace('pos="1" visible="X"','pos="1" visible="'+(round%2?'O':'X')+'"'),'Only the edited value may change');
        assert.equal(text.startsWith('\ufeff'),fixture.bom,file.name+' BOM');
        assert(text.startsWith((fixture.bom?'\ufeff':'')+fixture.declaration),file.name+' original declaration');
        assert.equal((text.match(/<\?xml-stylesheet\s/g)||[]).length,fixture.pi?1:0,file.name+' stylesheet PI');
        assert.equal(hash(await fs.readFile(path.join(directory,file.name))),file.version,'Reload reads saved bytes');
        const parsed = await evaluate(`(() => {
          const text=${JSON.stringify(text)},doc=new DOMParser().parseFromString(text,'application/xml');
          return {valid:!doc.querySelector('parsererror'),roots:[...doc.childNodes].filter(n=>n.nodeType===1).length,
            services:doc.getElementsByTagName('Service').length,declarations:(text.match(/<\\?xml\\s/g)||[]).length,
            comments:[...doc.childNodes].filter(n=>n.nodeType===8).map(n=>n.data),
            namespace:doc.documentElement.getAttribute('xmlns:xsi'),visible:doc.querySelector('RoleBtn')?.getAttribute('visible')};
        })()`);
        assert(parsed.valid,file.name);
        assert.equal(parsed.roots,1,file.name);
        assert.equal(parsed.services,1,file.name);
        assert.equal(parsed.declarations,fixture.declaration?1:0,file.name);
        assert.deepEqual(parsed.comments,[' before root ',' after root ']);
        assert.equal(parsed.namespace,'http://www.w3.org/2001/XMLSchema-instance');
        assert.equal(parsed.visible,round%2?'O':'X');
      }
      assert(notice.includes('자동으로 다시 불러왔'),notice);
    }
    console.log('PASS: 5 XML variants, 3 saves each, with automatic reload and preserved XML metadata');
    assert.equal(await evaluate('(' + verifyTargetPathEditing.toString() + ')()'),'PASS');
    // A changed/deleted destination must block disk writes before save begins.
    assert.equal(await evaluate('(' + verifyBrokenTargetSave.toString() + ')()'),'PASS');
    for (const file of fixtures) assert.equal(await fs.readFile(path.join(directory,file.name),'utf8'),file.text.replace('pos="1" visible="X"','pos="1" visible="O"'));
    await evaluate("document.getElementById('download').click()");
    await waitFor(() => evaluate("document.getElementById('download').getAttribute('aria-busy')==='false'"),'target path save');
    for (const file of fixtures) {
      const saved = await fs.readFile(path.join(directory,file.name),'utf8');
      assert.equal(saved,file.text.replace('pos="1" visible="X"','pos="1" visible="O"').replace('name="문서" pos="1" visible="X"','name="문서" pos="1" visible="X" targetPath="1/3"'));
    }
    assert.equal(await evaluate("document.getElementById('targetPathInput').value"),'1/3');
    if (process.env.XML_EDITOR_TEST_SCREENSHOT_DIR) {
      const {data} = await page.send('Page.captureScreenshot',{format:'png'});
      await fs.writeFile(path.join(path.resolve(process.env.XML_EDITOR_TEST_SCREENSHOT_DIR),'target-path-editor.png'),Buffer.from(data,'base64'));
    }
    await evaluate("document.getElementById('clearTargetPath').click(); document.getElementById('attributesView').click(); document.getElementById('download').click()");
    await waitFor(() => evaluate("document.getElementById('download').getAttribute('aria-busy')==='false'"),'target path removal save');
    for (const file of fixtures) assert.equal(await fs.readFile(path.join(directory,file.name),'utf8'),file.text.replace('pos="1" visible="X"','pos="1" visible="O"'));
    console.log('PASS: path/depth display, target preview, common edits/clipboard, invalid and broken targets block save, undo/redo, exact save/reload/removal across 5 files');
    const nameResult = await evaluate('(' + verifyNameClipboard.toString() + ')()');
    assert.equal(nameResult,'PASS');
    await evaluate(`document.getElementById('download').click()`);
    await waitFor(() => evaluate(`document.getElementById('download').getAttribute('aria-busy')==='false'`),'name save complete');
    assert((await evaluate(`document.getElementById('message').textContent`)).includes('자동으로 다시 불러왔'));
    const renamed = {'기본':'공통 역할','문서':'문서 &amp; 조회','설정':'새 설정','내보내기':'도구 &quot;모음&quot;','하위':'하위 새이름'};
    for (const fixture of fixtures) {
      let expected = fixture.text.replace('pos="1" visible="X"','pos="1" visible="O"');
      for (const [before, after] of Object.entries(renamed)) expected = expected.replace('name="'+before+'"','name="'+after+'"');
      assert.equal(await fs.readFile(path.join(directory,fixture.name),'utf8'),expected,'Bulk rename preserves every other byte: '+fixture.name);
    }
    assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('#body [data-row]')).slice(0,5).map(cell=>cell.textContent.replace(/\\s*(RoleBtn|FuncBtn)$/,'').replace(/^[▾▸]/,'').trim())`),['공통 역할','문서 & 조회','새 설정','도구 "모음"','하위 새이름']);
    console.log('PASS: name clipboard, atomic validation, undo/redo, visible clipboard and saved/reloaded names across 5 files');
    if (process.env.XML_EDITOR_TEST_SCREENSHOT_DIR) {
      const screenshotDirectory = path.resolve(process.env.XML_EDITOR_TEST_SCREENSHOT_DIR);
      await fs.mkdir(screenshotDirectory,{recursive:true});
      await page.send('Emulation.setDeviceMetricsOverride',{width:1440,height:960,deviceScaleFactor:1,mobile:false});
      await evaluate(`document.querySelector('#body [data-row="0"]').click();`);
      for (const name of ['delete-main.png','delete-panel.png']) {
        const {data} = await page.send('Page.captureScreenshot',{format:'png'});
        await fs.writeFile(path.join(screenshotDirectory,name),Buffer.from(data,'base64'));
      }
    }
    const beforeDeletion = new Map(await Promise.all(fixtures.map(async file => [file.name,await fs.readFile(path.join(directory,file.name),'utf8')])));
    assert.equal(await evaluate('(' + verifyButtonDeletion.toString() + ')()'),'PASS');
    // UI changes must not write any original until the save button is pressed.
    for (const file of fixtures) assert.equal(await fs.readFile(path.join(directory,file.name),'utf8'),beforeDeletion.get(file.name));
    await evaluate(`document.getElementById('download').click()`);
    await waitFor(() => evaluate(`document.getElementById('download').getAttribute('aria-busy')==='false'`),'delete save complete');
    assert((await evaluate(`document.getElementById('message').textContent`)).includes('자동으로 다시 불러왔'));
    for (const file of fixtures) {
      const expected = beforeDeletion.get(file.name)
        .replace(/<FuncBtn name="새 설정"[^>]*\/>/,'')
        .replace(/<FuncBtn name="도구 &quot;모음&quot;"[^>]*>[\s\S]*?<\/FuncBtn>/,'')
        .replace(/<RoleBtn name="보조"[^>]*>[\s\S]*?<\/RoleBtn>/,'');
      assert.equal(await fs.readFile(path.join(directory,file.name),'utf8'),expected,'Delete preserves every remaining byte: '+file.name);
    }
    assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('#body [data-row]')).map(cell=>cell.textContent.replace(/\\s*(RoleBtn|FuncBtn)$/,'').replace(/^[▾▸]/,'').trim())`),['공통 역할','문서 & 조회']);
    assert(await evaluate(`document.getElementById('download').disabled && document.getElementById('undo').disabled`));
    console.log('PASS: row/cell/panel deletion, nested and role-only descendants, missing counterparts, undo/redo, added-then-deleted buttons, exact bytes on save/reload');
    await verifyServiceCatalog(evaluate,directory);
    console.log('PASS: service view, category and ID lookup, missing/malformed file recovery, browser navigation and unsaved editor state');
    await verifyLegacyCatalog(server,evaluate,directory);
    await verifyDirectWorkspace(evaluate,directory);
    await verifyLocalServiceChanges(evaluate,directory);
    await verifyModelRegistration(evaluate,directory);
    await verifyTemplateTransfer(evaluate,directory);
    await verifyDisplayPreferences(evaluate,directory,page);
    await verifyUserButtonDeletion(evaluate,directory);
    await verifyMixedServiceDeletion(evaluate,directory);
  }));

test('template tree keeps nested paths, filter state and subtree copies distinct', browserOptions, () =>
  withEditorBrowser(async ({evaluate,directory,origin,page}) => {
    const template = '<Service><User><RoleBtn name="문서">'+
      '<FuncBtn name="파일" pos="1"><FuncBtn name="변환" pos="2"><FuncBtn name="저장" pos="3"/></FuncBtn></FuncBtn>'+
      '<FuncBtn name="보기"><Group><FuncBtn name="저장" pos="4"/></Group></FuncBtn>'+
      '</RoleBtn></User></Service>';
    const user = '<Service><userservice name="작업" id="1"/></Service>';
    const catalog = '<Service><도구><a MenuName="작업" ServiceID="1"/></도구></Service>';
    for (const [name,xml] of Object.entries({'template.xml':template,'UserSKP.xml':user,'Service.xml':catalog}))
      await fs.writeFile(path.join(directory,name),xml);
    const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const search = term => evaluate(`(() => {
      const input=document.getElementById('skpTemplateSearch');
      input.value=${JSON.stringify(term)}; input.dispatchEvent(new Event('input'));
    })()`);
    const visible = () => evaluate(`[...document.querySelectorAll('#skpTemplateTree .skp-line')]
      .filter(row=>row.offsetHeight).map(row=>row.querySelector('.skp-template-select,.skp-template-label').textContent)`);
    await click('#openUserSkp');
    await waitFor(()=>evaluate("!!document.querySelector('.skp-template-toggle') && document.querySelector('#skpEditor').getAttribute('aria-busy')==='false'"),'nested template loaded');
    await click('.skp-group-select');
    assert.deepEqual(await visible(),[]);
    await click('.skp-template-heading .skp-template-select');
    assert.equal(await evaluate("document.getElementById('skpTemplateCopy').textContent"),'← 5개 추가');
    assert.deepEqual(await visible(),[]);
    await click('.skp-template-heading .skp-template-check');
    await click('.skp-template-heading .skp-template-check');
    assert.deepEqual(await visible(),[]);
    await click('#skpTemplateClear');
    await click('.skp-template-toggle');
    assert.deepEqual(await visible(),['파일','보기']);
    await click('.skp-template-branch-toggle');
    assert.deepEqual(await visible(),['파일','변환','보기']);

    await search('저장');
    assert.deepEqual(await visible(),['파일','변환','저장','보기','저장']);
    assert.equal(await evaluate("document.querySelectorAll('#skpTemplateTree .skp-line .skp-template-check:disabled').length"),3);
    assert.equal(await evaluate("document.getElementById('skpTemplateCount').textContent"),'기능 버튼 2개 · 선택 가능 2개');
    await click('.skp-template-heading .skp-template-check');
    assert.equal(await evaluate("document.getElementById('skpTemplateCopy').textContent"),'← 2개 추가');
    await click('#skpTemplateClear');
    await click('#skpAvailable'); await click('#skpAvailable');
    await click('#skpServiceTab'); await click('#skpTemplateTab');
    assert.deepEqual(await visible(),['파일','변환','저장','보기','저장']);
    await search('');
    assert.deepEqual(await visible(),['파일','변환','보기']);
    await click('#skpTemplateFold');
    const all = ['파일','변환','저장','보기','저장'];
    assert.deepEqual(await visible(),all);
    const indents = await evaluate(`[...document.querySelectorAll('#skpTemplateTree .skp-line')]
      .map(row=>row.querySelector('.skp-template-check').getBoundingClientRect().left)`);
    assert(indents[0]<indents[1] && indents[1]<indents[2] && indents[0]===indents[3] && indents[1]===indents[4]);
    await click('#skpTemplateFold');
    assert.deepEqual(await visible(),[]);
    await click('#skpTemplateFold');
    await page.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
    assert(await evaluate("document.getElementById('skpTemplateTree').scrollWidth<=document.getElementById('skpTemplateTree').clientWidth"));

    const picks = '#skpTemplateTree .skp-line .skp-template-check';
    await evaluate(`document.querySelectorAll('${picks}')[2].click()`);
    assert.equal(await evaluate("document.getElementById('skpTemplateSource').textContent"),'문서 / 파일 / 변환 / 저장');
    await click(picks);
    await search('보기');
    assert.equal(await evaluate("document.getElementById('skpTemplateCopy').textContent"),'← 3개 추가');
    await click('#skpTemplateCopy');
    assert.equal(await evaluate("document.querySelector('.skp-role-toggle').getAttribute('aria-expanded')"),'false');
    await click('#skpUndo');
    assert(await evaluate("document.getElementById('skpSave').disabled"));
    await click('#skpRedo');
    await search('저장');
    const dropped = await evaluate(`(() => {
      const src=[...document.querySelectorAll('#skpTemplateTree .skp-line[draggable=true]')].at(-1);
      const dest=document.querySelector('.skp-group-select'), dataTransfer=new DataTransfer();
      const fire=(node,type)=>node.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer}));
      fire(src,'dragstart'); fire(dest,'dragover');
      const highlighted=dest.closest('.skp-tree-head').classList.contains('skp-drop');
      fire(dest,'drop'); fire(src,'dragend');
      return highlighted;
    })()`);
    assert(dropped);
    await click('#skpSave');
    await waitFor(()=>evaluate("document.getElementById('skpSave').disabled && document.querySelector('#skpEditor').getAttribute('aria-busy')==='false'"),'save nested copies');
    const saved=await fs.readFile(path.join(directory,'UserSKP.xml'),'utf8');
    const savedPaths=await evaluate(`(() => {
      const xml=new DOMParser().parseFromString(${JSON.stringify(saved)},'application/xml');
      return [...xml.querySelectorAll('RoleBtn FuncBtn')].map(node=>[node.parentElement.getAttribute('name'),node.getAttribute('name'),node.getAttribute('pos')]);
    })()`);
    assert.deepEqual(savedPaths,[['문서','파일','1'],['파일','변환','2'],['변환','저장','3'],['문서','저장','4']]);
    assert.equal(await fs.readFile(path.join(directory,'template.xml'),'utf8'),template);
    assert.equal(await fs.readFile(path.join(directory,'Service.xml'),'utf8'),catalog);
    await page.send('Page.navigate',{url:origin+'/output/xml-glance.html'});
    await waitFor(()=>evaluate("!!document.querySelector('.skp-template-toggle')").catch(()=>false),'standalone template');
    await click('#skpTemplateFold');
    assert.deepEqual(await visible(),all);
    await fs.writeFile(path.join(directory,'template.xml'),template.replace('name="파일"','name="기록"'));
    await click('#skpReload');
    await waitFor(()=>evaluate("!!document.querySelector('#skpTemplateTree button[aria-label^=\"기록 하위\"]')"),'reload changed template');
    assert.deepEqual(await visible(),[]);
    await click('.skp-template-toggle');
    assert.deepEqual(await visible(),['기록','보기']);
  }));

test('UserSKP shows independent nested branches before and after copying, deletion and save', browserOptions, () =>
  withEditorBrowser(async ({evaluate,directory}) => {
    const button = '<FuncBtn name="파일"><Group><FuncBtn name="변환"><FuncBtn name="저장"/></FuncBtn></Group></FuncBtn>';
    const template = '<Service><User><RoleBtn name="문서">'+button+'</RoleBtn></User></Service>';
    const original = button.replace('name="파일"','name="파일" source="original"');
    const user = '<Service><userservice name="작업" id="1"><RoleBtn name="문서">'+original+'</RoleBtn></userservice></Service>';
    const userFile = path.join(directory,'UserSKP.xml');
    await fs.writeFile(userFile,user);
    await fs.writeFile(path.join(directory,'template.xml'),template);
    await fs.writeFile(path.join(directory,'Service.xml'),'<Service/>');

    const click = (selector,index=0) => evaluate(`document.querySelectorAll(${JSON.stringify(selector)})[${index}].click()`);
    const change = (id,value,event) => evaluate(`(() => {
      const el=document.getElementById(${JSON.stringify(id)});
      el.value=${JSON.stringify(value)}; el.dispatchEvent(new Event(${JSON.stringify(event)}));
    })()`);
    const rows = '#skpTree .skp-line';
    const visible = () => evaluate(`[...document.querySelectorAll('${rows}')].filter(row=>row.offsetHeight)
      .map(row=>row.querySelector('.skp-button-name').textContent)`);
    const names = ['파일','변환','저장'];
    await click('#openUserSkp');
    await waitFor(()=>evaluate("!!document.querySelector('.skp-group-select') && !document.getElementById('skpService').disabled"),'load user tree');
    assert.equal(await evaluate("document.querySelector('.skp-group-select').textContent.includes('버튼 추가 가능')"),false);
    await change('skpService','0','change');
    assert.deepEqual(await visible(),[]);
    await click('.skp-role-select');
    await click('.skp-role-head .skp-remove-check');
    assert.deepEqual(await visible(),[]);
    await click('#skpRemoveClear');
    await click('.skp-role-toggle');
    assert.deepEqual(await visible(),['파일']);
    await click('.skp-role-select');
    assert.deepEqual(await visible(),['파일']);
    await click('.skp-button-toggle');
    assert.deepEqual(await visible(),['파일','변환']);
    await click('.skp-button-toggle',1);
    assert.deepEqual(await visible(),names);
    const offsets = await evaluate(`[...document.querySelectorAll('${rows} .skp-button-name')].map(el=>el.getBoundingClientRect().left)`);
    assert(offsets[0]<offsets[1] && offsets[1]<offsets[2]);
    await click('.skp-button-toggle');
    assert.deepEqual(await visible(),['파일']);
    assert(await evaluate("document.getElementById('skpRemoveSelected').disabled"));
    await change('skpSearch','저장','input');
    assert.deepEqual(await visible(),names);
    assert.equal(await evaluate(`document.querySelectorAll('${rows} .skp-remove-check').length`),1);
    await change('skpSearch','','input');
    assert.deepEqual(await visible(),['파일']);

    for (let copy=0;copy<2;copy++) {
      await click('.skp-template-heading .skp-template-check');
      await click('#skpTemplateCopy');
    }
    assert.deepEqual(await visible(),['파일','파일','파일']);
    await click('#skpChanged');
    assert.deepEqual(await visible(),[...names,...names]);
    await click('#skpChanged');
    await click('#skpFold');
    const all = [...names,...names,...names];
    assert.deepEqual(await visible(),all);
    await click('#skpFold'); assert.deepEqual(await visible(),[]);
    await click('#skpFold'); assert.deepEqual(await visible(),all);
    // The middle branch is the first copy. Its identical sibling has its own paths and selection.
    await click('.skp-button-toggle',2);
    assert.deepEqual(await visible(),[...names,'파일',...names]);
    await click('.skp-button-toggle',2);
    await click(rows+' .skp-button-name',4);
    assert.deepEqual(await evaluate(`[...document.querySelectorAll('${rows} .skp-remove-check')].flatMap((box,i)=>box.checked?[i]:[])`),[4,5]);
    await click('#skpRemoveSelected'); await click('#skpRemoveApply');
    const remaining = [...names,'파일',...names];
    assert.deepEqual(await visible(),remaining);
    await click('#skpUndo'); assert.deepEqual(await visible(),all);
    await click('#skpRedo'); assert.deepEqual(await visible(),remaining);
    assert.equal(await fs.readFile(userFile,'utf8'),user);
    await click('#skpSave');
    await waitFor(()=>evaluate("document.getElementById('skpNotice').textContent.includes('저장하고 다시 읽었습니다')"),'save and reload user tree');
    assert.deepEqual(await visible(),[]);
    await click('#skpFold');
    assert.deepEqual(await visible(),remaining);
    assert.equal(await evaluate(`document.querySelectorAll('${rows}.skp-dirty').length`),0);
    const saved = await fs.readFile(userFile,'utf8');
    const structure = await evaluate(`(() => {
      const xml=new DOMParser().parseFromString(${JSON.stringify(saved)},'application/xml');
      return [...xml.querySelectorAll('RoleBtn > FuncBtn')].map(node=>[node.getAttribute('source'),node.querySelectorAll('Group > FuncBtn > FuncBtn[name="저장"]').length]);
    })()`);
    assert.deepEqual(structure,[['original',1],[null,0],[null,1]]);
    assert.equal(await fs.readFile(path.join(directory,'template.xml'),'utf8'),template);
  }));

test('an open eight-button draft saves formatted template content after refreshing the XML writer', browserOptions, () =>
  withEditorBrowser(async ({evaluate,directory}) => {
    const children = Array.from({length:7},(_,i)=>'      <FuncBtn name="항목 '+(i+1)+'"/>');
    const button = ['<FuncBtn name="서식">','    <!-- keep -->','    <?display compact?>',
      '    <Label xml:space="preserve">  앞 &amp; <![CDATA[<뒤>]]>  </Label>',...children,'  </FuncBtn>'].join('\r\n');
    const template = '<Service><User><RoleBtn name="문서">'+button+'</RoleBtn></User></Service>';
    const user = "\uFEFF<?xml version='1.0'?>\r\n<Service>\r\n  <!-- original -->\r\n  <userservice id='1' name='작업'><RoleBtn name='문서'></RoleBtn></userservice>\r\n</Service>\r\n";
    const userFile = path.join(directory,'UserSKP.xml');
    await fs.writeFile(userFile,user);
    await fs.writeFile(path.join(directory,'template.xml'),template);
    await fs.writeFile(path.join(directory,'Service.xml'),'<Service/>');
    const click = selector=>evaluate(`document.querySelector('${selector}').click()`);
    await click('#openUserSkp');
    await waitFor(()=>evaluate("!!document.querySelector('.skp-template-toggle') && document.getElementById('skpEditor').getAttribute('aria-busy')==='false'"),'load formatted template');
    await click('.skp-group-select'); await click('.skp-template-heading .skp-template-check');
    await click('#skpTemplateCopy');
    const oldWriter = await evaluate(`(async()=>{
      const prior=XmlPreserve, pane=document.getElementById('userSkpView');
      await import('/app.js');
      return prior!==XmlPreserve && pane===document.getElementById('userSkpView') &&
        document.getElementById('skpStatus').textContent==='변경 8건' && !document.getElementById('skpUndo').disabled;
    })()`);
    assert(oldWriter,'Refreshing the writer keeps the existing draft and undo state');
    assert.equal(await fs.readFile(userFile,'utf8'),user);
    await click('#skpSave');
    await waitFor(()=>evaluate("document.getElementById('skpNotice').textContent.includes('저장하고 다시 읽었습니다')"),'save indented subtree');
    const saved = await fs.readFile(userFile,'utf8');
    const start = user.indexOf('</RoleBtn>');
    assert(saved.startsWith(user.slice(0,start)) && saved.endsWith(user.slice(start)));
    const identical = await evaluate(`(() => {
      const parser=new DOMParser();
      const actual=parser.parseFromString(${JSON.stringify(saved)},'application/xml').querySelector('RoleBtn');
      const expected=parser.parseFromString(${JSON.stringify(button)},'application/xml').documentElement;
      return actual.children.length===1 && actual.firstElementChild.isEqualNode(expected);
    })()`);
    assert(identical,'Copied elements, whitespace, text, CDATA, comments and instructions round-trip');
    assert.equal(await fs.readFile(path.join(directory,'template.xml'),'utf8'),template);
  }));

test('UserSKP modeless template check compares role and function names without changing files', browserOptions, () =>
  withEditorBrowser(async ({evaluate,page,directory,origin}) => {
    const files = {
      'Service.xml':'<Service><사무><a MenuName="문서함" ServiceID="51"/><b MenuName="도움말" ServiceID="52"/></사무></Service>',
      'template.xml':'<Service><User><RoleBtn name="문서"><FuncBtn name="인쇄"><FuncBtn name="미리보기"/></FuncBtn></RoleBtn>'+
        '<RoleBtn name="도구"><FuncBtn name="설정"/></RoleBtn><RoleBtn name="문서"><FuncBtn name="열기"/></RoleBtn></User></Service>',
      'UserSKP.xml':'<Service><userservice name="문서함" id="51"><RoleBtn name="문서"><FuncBtn name="열기"/>'+
        '<FuncBtn name="미리보기"/><FuncBtn name="설정"/><FuncBtn name="내보내기"/></RoleBtn></userservice>'+
        '<userservice name="도움말" id="52"><RoleBtn name="기본"/></userservice>'+
        '<userservice name="기타" id="53"><RoleBtn name="별도 목록"><FuncBtn name="책갈피"/></RoleBtn></userservice></Service>'
    };
    for (const [name,xml] of Object.entries(files)) await fs.writeFile(path.join(directory,name),xml);
    const click = selector=>evaluate(`document.querySelector('${selector}').click()`);
    const ready = ()=>evaluate("document.getElementById('skpCheckTemplate')?.disabled===false && document.querySelector('#skpEditor').getAttribute('aria-busy')==='false'").catch(()=>false);
    const totals = ()=>evaluate("[...document.querySelectorAll('#skpCheckTools b')].map(el=>Number(el.textContent))");
    const rows = ()=>evaluate("[...document.querySelectorAll('#skpCheckRows tr')].map(tr=>tr.lastElementChild.textContent)");
    const query = str=>evaluate(`(() => { const el=document.getElementById('skpCheckSearch'); el.value=${JSON.stringify(str)}; el.dispatchEvent(new Event('input')); })()`);
    const open = async () => {
      await waitFor(ready,'check button');
      await click('#skpCheckTemplate');
      await waitFor(()=>evaluate("document.querySelector('#skpCheckWindow[open]') && !document.getElementById('skpCheckTools').hidden"),'inspection report');
      assert(await evaluate("!document.querySelector('#skpCheckWindow:modal') && document.getElementById('skpSave').disabled"));
    };
    await page.send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await click('#openUserSkp'); await open();
    assert.deepEqual(await totals(),[3,3,6]);
    assert(await evaluate("document.getElementById('skpCheckSummary').textContent.includes('검사 제외 2개')"));
    assert.deepEqual(await rows(),['다른 역할','기능 없음','역할 없음']);
    await click('[data-check="ok"]'); assert.deepEqual(await rows(),['일치','일치','일치']);
    await click('[data-check="all"]'); await query('미리보기');
    assert.deepEqual(await rows(),['일치']);
    await query(''); assert.equal((await rows()).length,6);
    await click('#skpFold');
    assert(await evaluate("document.getElementById('skpCheckWindow').open && document.querySelector('.skp-role-select').offsetHeight>0"));
    const caption = await evaluate("document.querySelector('#skpCheckTitle').getBoundingClientRect().toJSON()");
    const point = {x:caption.x+30,y:caption.y+10};
    await page.send('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',buttons:1,clickCount:1});
    await page.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:point.x-80,y:point.y+45,button:'left',buttons:1});
    await page.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:point.x-80,y:point.y+45,button:'left',buttons:0});
    assert(await evaluate("document.querySelector('#skpCheckTitle').getBoundingClientRect().x")<caption.x-65);
    await evaluate("document.querySelectorAll('.skp-group-select')[1].click()");
    await click('#skpDelete'); await click('#skpManageApply');
    assert.deepEqual(await totals(),[2,3,5]);
    await click('#skpUndo'); assert.deepEqual(await totals(),[3,3,6]);
    await page.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
    await waitFor(()=>evaluate(`(() => {const el=document.getElementById('skpCheckWindow'), r=el.getBoundingClientRect();
      return r.left>=0 && r.right<=innerWidth && r.bottom<=innerHeight && el.scrollWidth<=el.clientWidth+1;})()`),'clamp modeless window on resize');
    await click('#skpCheckClose');
    assert(await evaluate("!document.getElementById('skpCheckWindow').open"));
    await open(); await click('#backToEditor');
    await waitFor(()=>evaluate("!document.getElementById('skpCheckWindow').open"),'close on navigation');
    for (const [name,xml] of Object.entries(files)) assert.equal(await fs.readFile(path.join(directory,name),'utf8'),xml);
    await page.send('Page.navigate',{url:origin+'/output/xml-glance.html'});
    await waitFor(()=>evaluate("location.pathname.endsWith('xml-glance.html')").catch(()=>false),'direct page');
    await open(); assert.deepEqual(await totals(),[3,3,6]);
    await fs.writeFile(path.join(directory,'template.xml'),'<broken>');
    await click('#skpReload'); await waitFor(ready,'invalid template');
    assert(await evaluate("document.getElementById('skpCheckSummary').classList.contains('error') && !document.querySelector('#skpCheckRows tr')"));
    await fs.writeFile(path.join(directory,'template.xml'),files['template.xml']);
    await click('#skpReload'); await waitFor(ready,'restored template');
    assert.deepEqual(await totals(),[3,3,6]);
    // The check counts occurrences, not unique labels, and ignores the editor's search.
    const duplicate = '<FuncBtn name="개체_@복사"/>';
    const editing = '<RoleBtn name="모의훈련"><FuncBtn name="개체_@편집">'+duplicate+'</FuncBtn>'+
      duplicate+'<FuncBtn name="개체_@붙여넣기"/></RoleBtn>';
    const heading = '<RoleBtn name="기본"><FuncBtn name="전시설정_BMP"/></RoleBtn>';
    const draft = '<Service><userservice name="3차원 전시" id="62">'+editing+heading+'</userservice></Service>';
    await fs.writeFile(path.join(directory,'Service.xml'),'<Service><모의훈련><item MenuName="3차원 전시" ServiceID="062"/></모의훈련></Service>');
    await fs.writeFile(path.join(directory,'UserSKP.xml'),draft);
    await fs.writeFile(path.join(directory,'template.xml'),'<Service><User>'+heading+
      '<RoleBtn name="모의훈련"><FuncBtn name="개체_@편집"/>'+duplicate+'</RoleBtn></User></Service>');
    await click('#skpReload'); await waitFor(ready,'ordinary display and object editing buttons');
    await evaluate("document.getElementById('skpSearch').value='없는 항목';document.getElementById('skpSearch').dispatchEvent(new Event('input'))");
    assert.deepEqual(await totals(),[1,6,7]);
    assert(await evaluate("document.getElementById('skpCheckSummary').textContent.includes('전체 7개 중 7개 검사 · 역할 2/2 · 기능 5/5')"));
    await click('[data-check="issues"]');
    assert.deepEqual(await rows(),['기능 없음']);
    await click('[data-check="all"]'); await query('복사');
    assert.deepEqual(await rows(),['일치','일치']);
    assert.equal(await fs.readFile(path.join(directory,'UserSKP.xml'),'utf8'),draft);
  }));

async function verifyDirectWorkspace(evaluate,directory) {
  const user=path.join(directory,'UserSKP.xml'), service=path.join(directory,'Service.xml'), template=path.join(directory,'template.xml');
  const userText='<Service><userservice name="회의록" id="0099"/></Service>';
  const templateText='<Service><User><RoleBtn name="기본"><FuncBtn name="전시화면저장좌"/></RoleBtn></User></Service>';
  const serviceText=await fs.readFile(service,'utf8');
  await fs.writeFile(user,userText);
  await fs.writeFile(template,templateText);
  await evaluate("history.replaceState(null,'','/output/xml-glance.html');location.reload()");
  await waitFor(()=>evaluate("location.pathname.endsWith('xml-glance.html') && document.querySelector('#skpService')?.options.length===2 && !document.querySelector('#skpService').disabled").catch(()=>false),'direct service list');
  assert(await evaluate("document.getElementById('skpService').value==='-1' && document.getElementById('skpSelection').hidden && document.getElementById('skpEditId').hidden"));
  await evaluate("document.getElementById('skpService').selectedIndex=1;document.getElementById('skpService').dispatchEvent(new Event('change'))");
  assert(await evaluate("document.querySelector('.skp-service #skpEditId:not(:disabled)')?.offsetHeight>0 && document.querySelector('#skpTemplateTree .skp-import:not(:disabled)')?.offsetHeight>0"));
  assert(await evaluate("!document.querySelector('#editorView,iframe') && document.getElementById('skpServiceName').textContent==='회의록'"));
  await evaluate("document.querySelector('.skp-template-toggle').click();document.querySelector('#skpTemplateTree .skp-line .skp-import').click();document.getElementById('skpServiceTab').click()");
  await waitFor(()=>evaluate("document.querySelector('#catalogRows td')?.textContent==='회의록'"),'direct catalog');
  assert(await evaluate("!document.getElementById('skpUndo').disabled && !document.getElementById('skpSave').disabled"));
  await evaluate("document.getElementById('skpSave').click()");
  await waitFor(()=>evaluate("document.getElementById('skpEditor').getAttribute('aria-busy')==='false' && document.getElementById('skpSave').disabled"),'direct save');
  assert.match(await fs.readFile(user,'utf8'),/<RoleBtn name="기본">\s*<FuncBtn name="전시화면저장좌"/);
  assert.equal(await fs.readFile(template,'utf8'),templateText);
  assert.equal(await fs.readFile(service,'utf8'),serviceText);
  console.log('PASS: independent xml-glance editor loads, edits and saves only UserSKP without an iframe');
}

async function chooseRegisteredName(evaluate,name,code) {
  await waitFor(()=>evaluate("document.getElementById('skpManageDialog').open && !document.getElementById('skpNameInput').disabled"),'load registered names');
  await evaluate(`(() => {
    const list=document.getElementById('skpNameInput');
    list.value=${JSON.stringify(code)};
    if(!list.selectedOptions[0]?.textContent.startsWith(${JSON.stringify(name+' · ID '+code+' · ')})) throw Error('Incorrect service pair');
    list.dispatchEvent(new Event('change'));
  })()`);
  assert(await evaluate("!document.getElementById('skpManageApply').disabled"));
}

async function verifyLocalServiceChanges(evaluate,directory) {
  const file=path.join(directory,'UserSKP.xml'), catalog=path.join(directory,'Service.xml');
  const template=path.join(directory,'template.xml'), beforeTemplate=await fs.readFile(template);
  const base='<Service><사무><x MenuName="회의록" ServiceID="021"/><y MenuName="문서함" ServiceID="22"/><z MenuName="일정표" ServiceID="23"/></사무></Service>';
  const menu=base.replace('</사무>',`<a MenuName="업무 &amp; 개인 '자료'" ServiceID="0034"/><b MenuName="내 서류" ServiceID="35"/><c MenuName="  " ServiceID="36"/><d MenuName="내 서류" ServiceID="37"/><e MenuName="번호 없음" ServiceID=""/><f MenuName="중복" ServiceID="42"/><g MenuName="중복2" ServiceID="042"/><h MenuName="오류" ServiceID="X"/><i MenuName="공용" ServiceID="0"/></사무>`);
  const role='<RoleBtn name="기본"><FuncBtn name="전시화면저장좌" visible="X"/></RoleBtn>';
  const first='<userservice id="021" name="회의록">'+role+'</userservice>';
  const second="<userservice name = '문서함' id='22'><!--keep--></userservice>";
  const initial='\ufeff<?xml version="1.0"?>\r\n<Service>\r\n  '+first+'\r\n  <!-- separator -->'+second+'\r\n</Service>';
  await fs.writeFile(file,initial); await fs.writeFile(catalog,base);
  const click=id=>evaluate(`document.getElementById('${id}').click()`);
  const select=index=>evaluate(`document.querySelectorAll('.skp-group-select')[${index}].click()`);
  const idle=()=>evaluate("document.getElementById('skpEditor').getAttribute('aria-busy')==='false'");
  const searchName=text=>evaluate(`(() => {
    const input=document.getElementById('skpNameSearch');
    input.value=${JSON.stringify(text)};input.dispatchEvent(new Event('input'));
  })()`);
  const codes=()=>evaluate("[...document.getElementById('skpNameInput').options].map(option=>option.value)");
  const pair=()=>evaluate("['skpServiceName','skpId'].map(id=>document.getElementById(id).textContent)");
  const save=async()=>{await click('skpSave'); await waitFor(idle,'save local service changes');};
  await click('skpReload'); await waitFor(idle,'load office services');
  await select(1); await click('skpRename');
  await waitFor(()=>evaluate("!document.getElementById('skpNameInput').disabled"),'registered names');
  assert(await evaluate("document.getElementById('skpManageDialog').open && document.activeElement.id==='skpNameSearch' && document.getElementById('skpNameInput').tagName==='SELECT'"));
  assert.deepEqual(await codes(),['22','23']);
  assert(await evaluate("document.getElementById('skpManageApply').disabled"));
  await searchName('등록되지 않은 이름');
  assert.deepEqual(await codes(),[]);
  assert(await evaluate("document.getElementById('skpManageApply').disabled && document.getElementById('skpNameInput').disabled"));
  await searchName('');
  await evaluate(`(() => {
    const list=document.getElementById('skpNameInput');
    list.add(new Option('다른 이름','다른 이름',false,true));
    list.dispatchEvent(new Event('change'));
    document.getElementById('skpManageForm').requestSubmit();
  })()`);
  assert(await evaluate("document.getElementById('skpManageApply').disabled && document.getElementById('skpManageDialog').open"));
  await click('skpManageCancel');
  assert(await evaluate("document.getElementById('skpSave').disabled"));
  await fs.writeFile(catalog,'<broken>');
  await click('skpRename');
  await waitFor(()=>evaluate("!document.getElementById('skpNameError').hidden"),'broken name catalog');
  assert.deepEqual(await codes(),[]);
  assert(await evaluate("document.getElementById('skpManageApply').disabled"));
  await click('skpManageCancel');
  await fs.writeFile(catalog,menu);
  const title="업무 & 개인 '자료'";
  await click('skpRename');
  await waitFor(()=>evaluate("!document.getElementById('skpNameInput').disabled"),'updated names');
  assert.deepEqual(await codes(),['22','23','0034','35','37']);
  await searchName('0034');
  assert.deepEqual(await codes(),['0034']);
  await searchName('업무&개인');
  assert.deepEqual(await codes(),['0034']);
  assert(await evaluate("document.getElementById('skpManageApply').disabled"));
  await chooseRegisteredName(evaluate,title,'0034');
  assert(await evaluate("document.getElementById('skpManageNote').textContent.includes('ID 0034')"));
  await click('skpManageApply');
  assert.deepEqual(await pair(),[title,'0034']);
  await click('skpUndo'); assert(await evaluate("document.getElementById('skpSave').disabled && document.getElementById('skpUserName').hidden"));
  assert.deepEqual(await pair(),['문서함','22']);
  await click('skpRedo');
  assert.deepEqual(await pair(),[title,'0034']);
  // Swapping two IDs retains both names and both numbers but changes the selected pair.
  await fs.writeFile(catalog,menu.replace('"0034"','"tmp"').replace('"35"','"0034"').replace('"tmp"','"35"'));
  await save();
  assert(await evaluate("document.getElementById('skpNotice').textContent.includes('서비스 정보가 변경') && !document.getElementById('skpSave').disabled"));
  assert.equal(await fs.readFile(file,'utf8'),initial);
  await fs.writeFile(catalog,menu); await save();
  const renamed=initial.replace('문서함','업무 &amp; 개인 &apos;자료&apos;').replace("id='22'","id='0034'");
  assert.equal(await fs.readFile(file,'utf8'),renamed);
  assert.deepEqual(await pair(),[title,'0034']);
  assert(await evaluate("document.querySelector('.skp-group-select[aria-pressed=true]').textContent.includes('개인') && document.querySelector('#skpService option:last-child').textContent.includes('개인')"));
  await select(0); await click('skpDelete');
  assert(await evaluate("document.activeElement.id==='skpManageCancel' && document.getElementById('skpManageNote').textContent.includes('역할 1개, 기능 버튼 1개')"));
  await click('skpManageCancel');
  assert(await evaluate("document.getElementById('skpSave').disabled"));
  await click('skpDelete'); await click('skpManageApply');
  assert.equal(await evaluate("document.querySelectorAll('.skp-group').length"),1);
  assert.equal(await fs.readFile(file,'utf8'),renamed);
  await click('skpUndo');
  assert(await evaluate("document.getElementById('skpId').textContent==='021' && document.getElementById('skpSave').disabled"));
  await click('skpRedo'); await select(0);
  await click('skpRename'); await chooseRegisteredName(evaluate,'내 서류','37'); await click('skpManageApply');
  assert.deepEqual(await pair(),['내 서류','37']);
  await fs.writeFile(file,renamed+'\r\n'); await save();
  assert(await evaluate("document.getElementById('skpNotice').classList.contains('error') && !document.getElementById('skpSave').disabled"));
  assert.equal(await fs.readFile(file,'utf8'),renamed+'\r\n');
  await fs.writeFile(file,renamed); await save();
  const after=initial.replace(first,'').replace('문서함','내 서류').replace("id='22'","id='37'");
  assert.equal(await fs.readFile(file,'utf8'),after);
  assert.deepEqual(await pair(),['내 서류','37']);
  await click('skpRename'); await chooseRegisteredName(evaluate,'내 서류','35'); await click('skpManageApply');
  assert.deepEqual(await pair(),['내 서류','35']);
  await click('skpUndo');
  assert.deepEqual(await pair(),['내 서류','37']);
  await click('skpNew');
  await waitFor(()=>evaluate("!document.getElementById('skpConfirm').disabled"),'deleted ID available again');
  assert(await evaluate("document.querySelector('#skpNewId option[value=\"021\"]')!==null"));
  await click('skpConfirm'); await click('skpDelete'); await click('skpManageApply');
  assert(await evaluate("document.getElementById('skpSave').disabled && document.getElementById('skpService').options.length===2"));
  assert.equal(await fs.readFile(file,'utf8'),after);
  // Moving a role and then deleting a group must follow the draft membership.
  for (const removeSource of [true,false]) {
    await fs.writeFile(file,initial);
    await click('skpReload'); await waitFor(idle,'reload for combined edits');
    const filter = value => evaluate(`(() => {const f=document.getElementById('skpService');f.value='${value}';f.dispatchEvent(new Event('change'));})()`);
    await filter(0); await click('skpMoveRole');
    await waitFor(()=>evaluate("!document.getElementById('skpConfirm').disabled"),'move before deletion');
    await evaluate("document.getElementById('skpNewId').value='22'");
    await click('skpConfirm');
    if (removeSource) await filter(0);
    await click('skpDelete'); await click('skpManageApply'); await save();
    const expected=removeSource
      ? initial.replace(first,'').replace(second,second.replace('</userservice>',role+'</userservice>'))
      : initial.replace(second,'').replace(role,'');
    assert.equal(await fs.readFile(file,'utf8'),expected);
  }
  assert.equal(await fs.readFile(catalog,'utf8'),menu);
  assert.deepEqual(await fs.readFile(template),beforeTemplate);
  console.log('PASS: matched service names and IDs, duplicate names, invalid and occupied IDs, stale pair rejection, undo and exact user-only save');
}

async function verifyModelRegistration(evaluate,directory) {
  const user=path.join(directory,'UserSKP.xml'), catalog=path.join(directory,'Service.xml');
  const menu='<Service><모의훈련><b MenuName="다른 예제" ServiceID="89"/><a MenuName="개체모델 등록" ServiceID="0088"/></모의훈련><도구><c MenuName="내 모델 보관함" ServiceID="90"/></도구></Service>';
  const contents='<RoleBtn name="모의훈련" visible="X"><FuncBtn name="개체모델_@등록" visible="O"/><!--keep--><FuncBtn name="개체_@복사" visible="X"/></RoleBtn>';
  const group=(id,name)=>'<userservice id="'+id+'" name="'+name+'">'+contents+'</userservice>';
  const documentText=entry=>'\ufeff<Service>\r\n'+entry+'\r\n'+group('89','개체모델 등록')+'\r\n</Service>';
  const initial=documentText(group('88','개체모델등록'));
  await fs.writeFile(catalog,menu);
  await fs.writeFile(user,initial);
  const click=id=>evaluate(`document.getElementById('${id}').click()`);
  const select=index=>evaluate(`document.querySelectorAll('.skp-group-select')[${index}].click()`);
  const idle=()=>evaluate("document.getElementById('skpEditor').getAttribute('aria-busy')==='false'");
  const enabled=()=>evaluate("['skpRename','skpDelete'].every(id=>{const b=document.getElementById(id);return b.offsetWidth>0 && !b.disabled;})");
  await click('skpReload'); await waitFor(idle,'load model registration');
  assert(await evaluate("document.getElementById('skpService').value==='-1'"));
  await select(1); assert.equal(await enabled(),false,'a matching local name alone is not the registered service');
  await select(0); assert(await enabled());
  await click('skpRename');
  await waitFor(()=>evaluate("!document.getElementById('skpNameInput').disabled"),'model catalog names');
  assert(await evaluate("document.getElementById('skpNameInput').options[0].value==='0088' && document.getElementById('skpNameInput').selectedIndex===-1 && document.getElementById('skpManageApply').disabled"));
  await chooseRegisteredName(evaluate,'개체모델 등록','0088');
  await click('skpManageApply');
  assert.equal(await evaluate("document.getElementById('skpId').textContent"),'0088');
  await click('skpUndo');
  assert(await evaluate("document.getElementById('skpUserName').textContent==='개체모델등록' && document.getElementById('skpSave').disabled"));
  await click('skpRename');
  await chooseRegisteredName(evaluate,'내 모델 보관함','90');
  await click('skpManageApply');
  assert.equal(await fs.readFile(user,'utf8'),initial);
  await click('skpSave'); await waitFor(idle,'save local model name');
  const renamed=documentText(group('90','내 모델 보관함'));
  assert.equal(await fs.readFile(user,'utf8'),renamed);
  assert(await enabled());
  assert.equal(await evaluate("document.getElementById('skpId').textContent"),'90');
  assert.equal(await evaluate("document.getElementById('skpServiceName').textContent"),'내 모델 보관함');
  await click('skpRename'); await chooseRegisteredName(evaluate,'개체모델 등록','0088');
  await click('skpManageApply'); await click('skpUndo');
  await click('skpOverview'); assert(await enabled());
  await click('skpDelete'); await click('skpManageApply'); await click('skpUndo');
  assert(await enabled());
  assert.equal(await fs.readFile(user,'utf8'),renamed);
  await click('skpRedo'); await click('skpSave'); await waitFor(idle,'save removal from user list');
  assert.equal(await fs.readFile(user,'utf8'),documentText(''));
  assert.equal(await fs.readFile(catalog,'utf8'),menu);
  await select(0); assert.equal(await enabled(),false);
  console.log('PASS: model registration local rename, reload, delete, undo, sibling isolation and unchanged Service.xml');
}

async function verifyTemplateTransfer(evaluate,directory) {
  const user = path.join(directory,'UserSKP.xml'), catalog = path.join(directory,'Service.xml');
  const template = path.join(directory,'template.xml');
  const catalogText = '<Service><도구><a MenuName="메모장" ServiceID="31"/><b MenuName="계산기" ServiceID="32"/></도구></Service>';
  const left = '<FuncBtn name="전시화면저장좌"/>', right = '<FuncBtn name="전시화면저장우"/>';
  const role = '<RoleBtn name="기본">'+left+right+'</RoleBtn>';
  const other = '<RoleBtn name="전시설정"><FuncBtn name="전시기밝기_BMP"/></RoleBtn>';
  const templateText = '<Service><User>'+role.replace('</RoleBtn>','<FuncBtn name="기타"/><FuncBtn name="메뉴"><FuncBtn name="하위"/></FuncBtn></RoleBtn>')+other+'</User></Service>';
  const first = '<userservice name="메모장" id="31"><RoleBtn name="기본">'+left+'</RoleBtn></userservice>';
  const second = '<userservice name="계산기" id="32"></userservice>';
  const fixed = '<userservice name="항상전시" id="0"/>';
  const xml = '<Service>'+first+second+fixed+'</Service>';
  await fs.writeFile(catalog,catalogText);
  await fs.writeFile(template,templateText);
  await fs.writeFile(user,xml);
  await evaluate("history.replaceState(null,'','/output/xml-glance.html');location.reload()");
  const ready = () => evaluate("document.querySelectorAll('.skp-template-toggle').length===2 && document.getElementById('skpEditor').getAttribute('aria-busy')==='false'").catch(()=>false);
  await waitFor(ready,'load template transfer');
  const click = (selector,index=0) => evaluate(`document.querySelectorAll('${selector}')[${index}].click()`);
  const states = () => evaluate(`[...document.querySelectorAll('.skp-template-toggle')].map(el=>{
    const open=el.getAttribute('aria-expanded')==='true';
    if (open===document.getElementById(el.getAttribute('aria-controls')).hidden) throw Error('Template disclosure mismatch');
    return open;
  })`);
  const find = value => evaluate(`(() => {const el=document.getElementById('skpTemplateSearch'); el.value='${value}'; el.dispatchEvent(new Event('input'));})()`);
  const additions = () => evaluate("[...document.querySelectorAll('#skpTree .skp-group')].map(group=>[...group.querySelectorAll('.skp-dirty .skp-button-name')].map(el=>el.textContent))");
  const disabled = () => evaluate("document.getElementById('skpTemplateCopy').disabled");
  assert.deepEqual(await states(),[false,false]);
  assert(await evaluate(`[...document.querySelectorAll('#skpTemplateTree .skp-template-heading, #skpTemplateTree .skp-line')]
    .every(row=>row.querySelectorAll(':scope > input[type=checkbox]').length===1)`));
  assert.equal(await evaluate("document.querySelectorAll('.skp-template-items .skp-template-check').length"),6);
  assert.equal(await evaluate("document.querySelectorAll('.skp-template-items .skp-template-check:disabled').length"),3);
  await find('기타');
  assert(await evaluate("document.querySelector('.skp-template-heading .skp-template-check').disabled && !document.querySelector('#skpTemplateTree [draggable=true]')"));
  await click('.skp-template-items .skp-template-check');
  assert(await evaluate("document.getElementById('skpTemplateClear').hidden && document.getElementById('skpSave').disabled"));
  await find('');
  await click('#skpAvailable');
  assert.deepEqual(await states(),[true,true]);
  assert(await evaluate("document.querySelectorAll('.skp-template-items .skp-template-check').length===3 && !document.querySelector('.skp-template-check:disabled')"));
  await click('#skpAvailable'); assert.deepEqual(await states(),[false,false]);
  await click('.skp-template-heading .skp-template-check');
  assert.deepEqual(await states(),[false,false]);
  assert(await evaluate("document.querySelectorAll('.skp-template-items .skp-template-check:checked').length===2 && !document.querySelector('.skp-template-check:disabled:checked')"));
  await click('#skpTemplateClear');
  await click('#skpTemplateFold'); assert.deepEqual(await states(),[true,true]);
  await click('#skpTemplateFold'); assert.deepEqual(await states(),[false,false]);
  await click('.skp-template-toggle'); assert.deepEqual(await states(),[true,false]);
  await find('전시기밝기'); assert.deepEqual(await states(),[true]);
  await find(''); assert.deepEqual(await states(),[true,false]);
  await click('.skp-template-heading .skp-template-select');
  assert(await disabled());
  await click('.skp-group-select',2); assert(await disabled());
  await click('.skp-group-select',1);
  assert(await evaluate("document.querySelector('.skp-template-heading [aria-pressed=true]') && document.getElementById('skpTemplateCopy').textContent.includes('2개') && document.getElementById('skpTemplateTarget').textContent.includes('계산기 / 기본')"));
  await click('#skpRefCompact');
  assert(await evaluate("document.getElementById('skpTemplateCopy').offsetHeight>0 && document.getElementById('skpTemplateTools').hidden"));
  await click('#skpTemplateCopy');
  assert(await evaluate("!document.getElementById('skpTemplateCopy').offsetHeight && document.getElementById('skpTemplateCount').offsetHeight>0"));
  await click('#skpRefCompact');
  assert.deepEqual(await additions(),[[],['전시화면저장좌','전시화면저장우'],[]]);
  assert(await disabled());
  await click('#skpUndo'); assert.deepEqual(await additions(),[[],[],[]]);
  await click('#skpRedo'); assert.deepEqual(await states(),[true,false]);
  await click('.skp-group-toggle');
  await click('.skp-role-select');
  await click('.skp-template-items .skp-template-select',1);
  assert(await evaluate("document.querySelector('.skp-template-items [aria-pressed=true]') && document.getElementById('skpTemplateTarget').textContent.includes('메모장 / 기본')"));
  await click('#skpTemplateCopy');
  assert.deepEqual(await additions(),[['전시화면저장우'],['전시화면저장좌','전시화면저장우'],[]]);
  assert(await disabled());
  await click('.skp-template-toggle',1);
  await click('.skp-template-items .skp-template-select',2);
  assert(await disabled(),'incompatible role must not redirect a single button');
  const drop = index => evaluate(`(() => {
    const source=document.querySelectorAll('.skp-template-items .skp-template-select')[2].closest('.skp-line');
    const dest=document.querySelectorAll('.skp-group-select')[${index}], dataTransfer=new DataTransfer();
    const fire=(node,type)=>node.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer}));
    fire(source,'dragstart');fire(dest,'dragover');
    const highlighted=dest.closest('.skp-tree-head').classList.contains('skp-drop');
    fire(dest,'drop');fire(source,'dragend');return highlighted;
  })()`);
  assert.equal(await drop(2),false);
  assert.equal(await drop(1),true);
  assert.deepEqual(await additions(),[['전시화면저장우'],['전시화면저장좌','전시화면저장우','전시기밝기_BMP'],[]]);
  assert.equal(await fs.readFile(user,'utf8'),xml);
  await click('#skpSave'); await waitFor(ready,'save template selection');
  assert.equal(await fs.readFile(user,'utf8'),xml.replace(left,left+right).replace(second,second.replace('</userservice>',role+other+'</userservice>')));
  assert.equal(await fs.readFile(catalog,'utf8'),catalogText);
  assert.equal(await fs.readFile(template,'utf8'),templateText);
  assert(await evaluate("document.getElementById('skpService').value==='-1' && document.getElementById('skpRoleName').textContent==='전시설정' && document.getElementById('skpId').textContent==='32' && document.getElementById('skpSave').disabled"));
  // With no eligible destination, creating a utility must preserve the chosen source.
  const empty = '<Service>'+fixed+'</Service>';
  await fs.writeFile(user,empty);
  await click('#skpReload'); await waitFor(ready,'reload without a general destination');
  await click('.skp-template-heading .skp-template-select');
  assert(await evaluate("!document.querySelector('#skpTemplate [aria-haspopup=dialog]') && document.querySelector('#skpEditor #skpNew').offsetHeight>0"));
  assert(await disabled());
  await click('#skpNew');
  await waitFor(()=>evaluate("document.getElementById('skpNewId').options.length===2"),'available services on the left');
  await click('#skpConfirm');
  assert(await evaluate("document.querySelectorAll('.skp-template-items .skp-template-check:checked').length===2"));
  assert.equal(await disabled(),false);
  await click('#skpTemplateCopy');
  assert.equal(await evaluate("document.querySelectorAll('#skpTree .skp-dirty').length"),2);
  await click('#skpUndo'); await click('#skpUndo');
  assert.equal(await fs.readFile(user,'utf8'),empty);
  console.log('PASS: template disclosure, search restore, role and function selection, row drop, duplicates, undo and exact UserSKP-only save');

  // Mix role and leaf picks, including a duplicate and a hidden search result.
  await fs.writeFile(user,xml);
  await click('#skpReload'); await waitFor(ready,'reload for batch copy');
  const roleCheck = '.skp-template-heading .skp-template-check';
  const funcCheck = '.skp-template-items .skp-template-check:enabled';
  const picked = () => evaluate("document.querySelectorAll('.skp-template-items .skp-template-check:checked').length");
  assert.equal(await evaluate("document.querySelectorAll('.skp-template-check:enabled').length"),5);
  await click(roleCheck); assert.equal(await picked(),2);
  await click(funcCheck); assert.equal(await picked(),1);
  assert(await evaluate("document.querySelector('.skp-template-heading .skp-template-check').indeterminate"));
  await find('전시기밝기');
  await click(funcCheck);
  assert(await evaluate("document.getElementById('skpTemplateSource').textContent.includes('필터 밖 1개')"));
  await find(''); assert.equal(await picked(),2);
  await click('#skpServiceTab'); await click('#skpTemplateTab');
  await click('.skp-group-select',1);
  assert.equal(await picked(),2);
  await click('#skpTemplateClear'); assert.equal(await picked(),0);
  await click(roleCheck,1); await click(roleCheck,0);
  assert.equal(await picked(),3);
  assert(await evaluate("document.getElementById('skpTemplateCopy').textContent.includes('3개') && document.getElementById('skpSave').disabled"));
  await click('#skpTemplateCopy');
  assert.deepEqual(await additions(),[[],['전시화면저장좌','전시화면저장우','전시기밝기_BMP'],[]]);
  assert.equal(await picked(),0);
  await click('#skpUndo');
  assert.deepEqual(await additions(),[[],[],[]]);
  await click('#skpRedo');
  assert.deepEqual(await additions(),[[],['전시화면저장좌','전시화면저장우','전시기밝기_BMP'],[]]);
  await click('#skpUndo');
  await click('.skp-group-select',0);
  await click(roleCheck); await click(funcCheck,2);
  assert(await evaluate("document.getElementById('skpTemplateCopy').textContent.includes('2개') && document.getElementById('skpTemplateTarget').textContent.includes('중복 1개')"));
  assert.equal(await drop(2),false);
  assert.equal(await picked(),3,'a rejected drop retains the entire selection');
  assert.equal(await drop(0),true);
  assert.deepEqual(await additions(),[['전시화면저장우','전시기밝기_BMP'],[],[]]);
  assert.equal(await picked(),0);
  assert.equal(await fs.readFile(user,'utf8'),xml);
  await click('#skpSave'); await waitFor(ready,'save batch transfer');
  const expected = xml.replace(first,first.replace(left,left+right).replace('</userservice>',other+'</userservice>'));
  assert.equal(await fs.readFile(user,'utf8'),expected);
  assert.equal(await fs.readFile(catalog,'utf8'),catalogText);
  assert.equal(await fs.readFile(template,'utf8'),templateText);
  console.log('PASS: checkbox batches, mixed selection, filters, clear, single-step undo, grouped drag and byte-identical references');
}

async function verifyDisplayPreferences(evaluate,directory,page) {
  const user = path.join(directory,'UserSKP.xml'), catalog = path.join(directory,'Service.xml');
  const template = path.join(directory,'template.xml');
  const entries = [
    ['0081','3차원 전시','3차원_@전시'],
    ['82','시나리오 변환','시나리오_@변환'],
    ['83','개체모델 등록','개체모델_@등록'],
    ['84','기타','기타']
  ];
  const menu = '<Service><모의훈련>'+entries.map(([id,name])=>'<item MenuName="'+name+'" ServiceID="'+id+'"/>').join('')+'</모의훈련></Service>';
  const left = '<FuncBtn name="전시화면저장좌"/>', right = '<FuncBtn name="전시화면저장우"/>';
  const basic = '<RoleBtn name="기본">'+left+'</RoleBtn>';
  const display = '<RoleBtn name="전시설정"><FuncBtn name="전시기밝기_BMP"/></RoleBtn>';
  const templateText = '<Service><User>'+basic.replace(left,left+right)+display+'</User></Service>';
  const xml = additions => '<Service>'+entries.map(([id,name,label],i)=>
    '<userservice id="'+id+'" name="'+name.replaceAll(' ','')+'"><RoleBtn name="모의훈련" visible="X">'+
    '<FuncBtn name="'+label+'" visible="O"/><!-- keep --><FuncBtn name="복사"/></RoleBtn>'+
    (additions[i] || '')+'</userservice>').join('')+'</Service>';
  await fs.writeFile(user,xml([]));
  await fs.writeFile(catalog,menu);
  await fs.writeFile(template,templateText);
  const click = (selector,index=0) => evaluate(`document.querySelectorAll('${selector}')[${index}].click()`);
  const ready = () => evaluate("document.getElementById('skpEditor').getAttribute('aria-busy')==='false'");
  const enabled = () => evaluate("!document.getElementById('skpTemplateCopy').disabled");
  await click('#skpReload'); await waitFor(ready,'load display preferences');
  await click('#skpTemplateFold');
  const leaf = '.skp-template-items .skp-template-check';
  await click(leaf);
  await click('.skp-group-select',3); assert.equal(await enabled(),false);
  for (const i of [0,1,2]) {
    await click('.skp-group-select',i);
    if (i) await click(leaf);
    if (i===2) await click(leaf,2);
    assert(await enabled());
    await click('#skpTemplateCopy');
  }
  await verifyCompactWorkspace(evaluate,page);
  await click('#skpUndo');
  assert.equal(await evaluate("document.querySelectorAll('#skpTree .skp-dirty').length"),2);
  await click('#skpRedo');
  assert.equal(await fs.readFile(user,'utf8'),xml([]));
  await click('#skpSave'); await waitFor(ready,'save three display groups');
  assert.equal(await fs.readFile(user,'utf8'),xml([basic,basic,basic+display]));
  await click('.skp-group-select',2);
  assert(await evaluate("!document.getElementById('skpRename').disabled"));
  await click(leaf);
  assert.equal(await enabled(),false,'skip an already saved preference');
  await click(leaf,1);
  assert(await enabled());
  await click('#skpTemplateCopy');
  await click('#skpSave'); await waitFor(ready,'extend previous display role');
  assert.equal(await fs.readFile(user,'utf8'),xml([basic,basic,basic.replace(left,left+right)+display]));
  assert.equal(await fs.readFile(catalog,'utf8'),menu);
  assert.equal(await fs.readFile(template,'utf8'),templateText);
  console.log('PASS: existing display destinations, unchanged original role bytes, duplicate handling, undo, save and re-add');
}

async function verifyCompactWorkspace(evaluate,page) {
  const check = () => evaluate(`(() => {
    const get = id => document.getElementById(id);
    const editor=get('skpEditor'), list=editor.querySelector('.skp-scroll');
    const result = {
      header: Math.round(list.getBoundingClientRect().top-editor.getBoundingClientRect().top),
      height: list.clientHeight,
      overflow: [editor,get('skpToolbar'),get('skpSelection'),editor.querySelector('.skp-heading')].some(el=>el.scrollWidth>el.clientWidth+1),
      noticeBelow: get('skpNotice').getBoundingClientRect().top>=list.getBoundingClientRect().bottom,
      fields: ['skpRoleName','skpUserName','skpId','skpStatus','skpNotice'].map(id=>get(id).textContent),
      alias: !!get('skpServiceName').offsetHeight,
      hint: !!get('skpHint').offsetHeight,
      tools: !!get('skpToolbar').offsetHeight,
      filterLine: get('skpSearch').getBoundingClientRect().top===get('skpService').getBoundingClientRect().top,
    };
    return result;
  })()`);
  const toggle = id=>evaluate(`document.getElementById('${id}').click()`);
  const reference = () => evaluate(`(() => {
    const get=id=>document.getElementById(id), pane=document.querySelector('.skp-reference');
    const template=!get('skpTemplate').hidden;
    const tools=get(template?'skpTemplateTools':'catalogTools');
    const list=get(template?'skpTemplateTree':'catalogRows');
    return {
      header: Math.round(list.getBoundingClientRect().top-pane.getBoundingClientRect().top),
      tools: !!tools.offsetHeight,
      overflow: [pane,tools,pane.querySelector('.skp-ref-heading'),pane.querySelector('.skp-transfer')].some(el=>el.scrollWidth>el.clientWidth+1),
      leftOpen: !get('skpToolbar').hidden,
      checks: pane.querySelectorAll('.skp-line .skp-template-check:checked').length,
      query: get(template?'skpTemplateSearch':'catalogSearch').value
    };
  })()`);
  const query = (id,value) => evaluate(`(() => {
    const input=document.getElementById('${id}');input.value='${value}';input.dispatchEvent(new Event('input'));
  })()`);
  await query('skpTemplateSearch','전시화면저장우');
  await evaluate("document.querySelector('.skp-template-items .skp-template-check:enabled').click()");
  for (const [width,height] of [[1912,948],[1280,720],[390,844]]) {
    await page.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    const before = await check();
    assert(before.tools && before.filterLine && !before.alias && !before.hint && before.noticeBelow && !before.overflow,JSON.stringify(before));
    assert(before.header<=(width===390?265:156) && before.height>height*0.34,JSON.stringify(before));
    await toggle('skpDetails');
    const detail = await check();
    assert(detail.alias && detail.hint && !detail.overflow,JSON.stringify(detail));
    await toggle('skpCompact');
    const folded = await check();
    assert(!folded.tools && folded.header<=50 && folded.height>before.height,JSON.stringify(folded));
    await toggle('skpCompact'); await toggle('skpDetails');
    assert.deepEqual(await check(),before);

    const open = await reference();
    assert(open.tools && !open.overflow && open.header<=(width===390?220:145) && open.checks===1,JSON.stringify(open));
    if(width===1912)assert.equal(open.header,before.header);
    await toggle('skpRefDetails');
    assert(await evaluate("document.getElementById('skpRefDetails').getAttribute('aria-expanded')==='true' && document.getElementById('skpTemplateTarget').scrollWidth<=document.getElementById('skpTemplateTarget').clientWidth+1"));
    await toggle('skpRefDetails');
    await toggle('skpRefCompact');
    const compact = await reference();
    assert(!compact.tools && compact.leftOpen && compact.header<=50 && !compact.overflow,JSON.stringify(compact));
    await toggle('skpServiceTab');
    await waitFor(()=>evaluate("document.getElementById('catalogRows').rows.length>0 && !document.getElementById('catalogSearch').disabled"),'read compact service tab');
    const table = await reference();
    assert(!table.tools && table.header<=90 && !table.overflow,JSON.stringify(table));
    await toggle('skpRefCompact');
    const catalog = await reference();
    assert(catalog.tools && !catalog.overflow && catalog.header<=140,JSON.stringify(catalog));
    if(width===1912)assert.equal(catalog.header,before.header);
    await query('catalogSearch','모델');
    await toggle('skpRefCompact'); await toggle('skpRefCompact');
    assert.equal((await reference()).query,'모델');
    await query('catalogSearch','');
    await toggle('skpTemplateTab');
    assert.deepEqual(await reference(),open);
  }
  await toggle('skpTemplateClear'); await query('skpTemplateSearch','');
  await page.send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  console.log('PASS: compact reference tabs, aligned list headers, independent folding, search and checkbox retention');
  console.log('PASS: compact UserSKP header, footer notice, expanded names, collapse and selection retention across desktop and mobile');
}

async function verifyUserButtonDeletion(evaluate,directory) {
  const user = path.join(directory,'UserSKP.xml'), service = path.join(directory,'Service.xml');
  const template = path.join(directory,'template.xml');
  const catalog = '<Service><도구><item MenuName="계산기" ServiceID="071"/></도구><모의훈련><item MenuName="개체모델 등록" ServiceID="81"/></모의훈련></Service>';
  const first = '<FuncBtn name="전시화면저장좌" visible="X"/>';
  const middle = '<FuncBtn name="전시화면저장우" visible="O"/>';
  const last = '<FuncBtn name="전시화면저장좌" visible="O"/>';
  const basic = '<RoleBtn name="기본">'+first+'<!--keep-->'+middle+last+'</RoleBtn>';
  const display = '<RoleBtn name="전시설정"><FuncBtn name="전시기밝기_BMP"/><FuncBtn name="전시기명암_BMP"/></RoleBtn>';
  const primary = '<RoleBtn name="모의훈련"><FuncBtn name="개체모델_@등록"/></RoleBtn>';
  const original = '\ufeff<Service>\r\n<userservice name="계산기" id="071">'+basic+'</userservice>\r\n'+
    '<userservice name="개체모델등록" id="81">'+primary+display+'</userservice>\r\n</Service>';
  const library = '<Service><User><RoleBtn name="기본">'+first+middle+'</RoleBtn></User></Service>';
  await fs.writeFile(user,original); await fs.writeFile(service,catalog); await fs.writeFile(template,library);
  const click = (selector,index=0) => evaluate(`document.querySelectorAll('${selector}')[${index}].click()`);
  const idle = () => evaluate("document.getElementById('skpEditor').getAttribute('aria-busy')==='false'");
  const search = term => evaluate(`(() => {const input=document.getElementById('skpSearch');input.value='${term}';input.dispatchEvent(new Event('input'));})()`);
  const count = selector => evaluate(`document.querySelectorAll('${selector}').length`);
  const save = async () => {
    await click('#skpSave'); await waitFor(idle,'save removals');
    assert(await evaluate("document.getElementById('skpSave').disabled"),await evaluate("document.getElementById('skpNotice').textContent"));
  };
  const leaf = '#skpTree .skp-line .skp-remove-check', role = '#skpTree .skp-role-head .skp-remove-check';
  const confirm = async () => { await click('#skpRemoveSelected'); await click('#skpRemoveApply'); };
  await click('#skpReload'); await waitFor(idle,'load deletion fixture');
  assert.equal(await count(role),2);
  assert.equal(await count(leaf),5);
  await search('전시화면저장좌');
  await click(leaf,1);
  assert(await evaluate("document.querySelector('.skp-role-head .skp-remove-check').indeterminate"));
  await click('#skpRemoveSelected');
  assert(await evaluate("document.getElementById('skpRemoveList').textContent.includes('3번째')"));
  await click('#skpRemoveCancel');
  assert(await evaluate("document.getElementById('skpSave').disabled && !document.getElementById('skpRemoveSelected').disabled"));
  await click('#skpRemoveClear');
  assert(await evaluate("document.getElementById('skpRemoveSelected').disabled"));
  await click(leaf,1); await confirm();
  await search('');
  assert.equal(await count(leaf),4);
  await click('#skpUndo'); assert.equal(await count(leaf),5);
  await click('#skpRedo'); assert.equal(await count(leaf),4);
  await search('전시');
  await click(leaf,1); await click(role,1);
  await click('#skpRemoveSelected');
  assert.equal(await evaluate("document.getElementById('skpRemoveSummary').textContent"),'역할 1개 · 기능 버튼 3개');
  await click('#skpRemoveApply');
  assert.equal(await count(leaf),1);
  await click('#skpUndo'); assert.equal(await count(leaf),4);
  await click('#skpRedo'); assert.equal(await count(leaf),1);
  assert.equal(await fs.readFile(user,'utf8'),original);
  await search(''); await save();
  const after = original.replace(last,'').replace(middle,'').replace(display,'');
  assert.equal(await fs.readFile(user,'utf8'),after);
  assert.equal(await count(role),1);
  await click('.skp-group-select',1);
  await click('.skp-template-heading .skp-import');
  assert.equal(await count(leaf),3);
  await click(role,1); await confirm();
  assert(await evaluate("document.getElementById('skpSave').disabled"),'deleting a draft role cancels its addition');
  await click('.skp-group-select',0);
  await click('.skp-template-heading .skp-import');
  await click(leaf,1); await confirm();
  assert(await evaluate("document.getElementById('skpSave').disabled"),'deleting a new child cancels its addition');
  await click(leaf); await confirm(); await save();
  assert.equal(await fs.readFile(user,'utf8'),after.replace(first,''));
  assert.equal(await count(role),1,'removing the last saved function keeps its role');
  await click(role); await confirm(); await save();
  assert.equal(await fs.readFile(user,'utf8'),after.replace('<RoleBtn name="기본">'+first+'<!--keep--></RoleBtn>',''));
  assert.equal(await count('.skp-group-select'),2);
  assert.equal(await fs.readFile(service,'utf8'),catalog);
  assert.equal(await fs.readFile(template,'utf8'),library);
  console.log('PASS: UserSKP button deletion, filtered duplicates, mixed cascade, cancellation, undo/redo, pending additions and empty roles');
}

async function verifyMixedServiceDeletion(evaluate,directory) {
  const user = path.join(directory,'UserSKP.xml'), service = path.join(directory,'Service.xml');
  const template = path.join(directory,'template.xml');
  const names = ['메모장','계산기','달력','주소록'];
  const catalog = '<Service><도구>'+names.map((name,i)=>'<a MenuName="'+name+'" ServiceID="'+(51+i)+'"/>').join('')+'</도구></Service>';
  const left = '<FuncBtn name="전시화면저장좌" visible="O"/>';
  const right = '<FuncBtn name="전시화면저장우" visible="X"/>';
  const basic = '<RoleBtn name="기본">'+left+right+'</RoleBtn>';
  const display = '<RoleBtn name="전시설정"><FuncBtn name="전시기밝기_BMP"/></RoleBtn>';
  const library = '<Service><User>'+basic+display+'</User></Service>';
  const group = (i,roles)=>'<userservice name="'+names[i]+'" id="'+(51+i)+'">'+roles+'</userservice>';
  const fixed = '<userservice name="항상전시" id="0">'+basic+'</userservice>';
  const content = [group(0,basic+display),group(1,basic+display),group(2,basic),group(3,''),fixed];
  const wrap = items=>'\ufeff<Service><!--retain-->'+items.join('')+'</Service>';
  const original = wrap(content);
  await fs.writeFile(user,original); await fs.writeFile(service,catalog); await fs.writeFile(template,library);
  const click = (selector,index=0,ctrl=false) => evaluate(`document.querySelectorAll('${selector}')[${index}].`+
    (ctrl ? "dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,ctrlKey:true}))" : 'click()'));
  const ready = () => evaluate("document.getElementById('skpEditor').getAttribute('aria-busy')==='false'");
  const summary = () => evaluate("document.getElementById('skpRemoveSummary').textContent");
  const enabled = () => evaluate("!document.getElementById('skpRemoveSelected').disabled");
  const groups = '.skp-group-select', roles = '.skp-role-select', leaves = '#skpTree .skp-button-name';
  const groupCheck = '#skpTree .skp-group-head .skp-remove-check', leafCheck = '#skpTree .skp-line .skp-remove-check';
  await click('#skpReload'); await waitFor(ready,'load mixed deletion fixture');
  await click('#skpFold');
  assert.equal(await enabled(),false,'expanding is not selecting');
  assert.equal(await evaluate("document.querySelectorAll('#skpTree .skp-group-head .skp-remove-check').length"),4);
  await click(groups);
  assert(await enabled());
  assert.equal(await summary(),'서비스 1개 · 역할 2개 · 기능 버튼 3개');
  await click(leafCheck);
  assert.equal(await summary(),'역할 1개 · 기능 버튼 2개','unchecking a child cancels deletion of both ancestors');
  assert(await evaluate("document.querySelector('.skp-group-head .skp-remove-check').indeterminate"));
  await click(roles);
  assert(await enabled()); assert.equal(await summary(),'역할 1개 · 기능 버튼 2개');
  await click(leaves);
  assert(await enabled()); assert.equal(await summary(),'기능 버튼 1개');
  await click(groups,4);
  assert.equal(await enabled(),false,'fixed service cannot leave a previous deletion active');
  assert(await evaluate("document.querySelector('#skpRemoveHint').offsetHeight>0 && document.querySelector('#skpRemoveHint').textContent.includes('공용')"));
  await click(leafCheck,0); await click(leafCheck,1);
  assert.equal(await summary(),'기능 버튼 2개','checkboxes on sibling buttons accumulate');
  await click(groupCheck,0); await click(groupCheck,3);
  assert.equal(await summary(),'서비스 2개 · 역할 2개 · 기능 버튼 3개','services subsume child picks without double counting');
  await click('#skpRemoveSelected'); await click('#skpRemoveApply');
  assert.equal(await evaluate("document.querySelectorAll('.skp-group-select').length"),3);
  await click('#skpUndo');
  await click('#skpFold');
  await click(leaves,7);
  await click(leaves,6,true); assert.equal(await summary(),'기능 버튼 2개');
  await click(leaves,6,true); assert.equal(await summary(),'기능 버튼 1개');
  await click(roles,2,true);
  await click(groupCheck,0);
  await click(groups,3,true);
  await click(groups,3,true);
  assert.equal(await summary(),'서비스 1개 · 역할 3개 · 기능 버튼 6개');
  await click('#skpRemoveSelected');
  assert.equal(await evaluate("document.querySelectorAll('#skpRemoveList li').length"),3);
  assert(await evaluate("document.querySelector('#skpRemoveNote').textContent.includes('모든 하위')"));
  await click('#skpRemoveCancel'); assert(await enabled());
  await click('#skpRemoveSelected'); await click('#skpRemoveApply');
  assert.equal(await enabled(),false);
  assert.equal(await evaluate("document.querySelectorAll('.skp-group-select').length"),4);
  await click('#skpUndo');
  assert.equal(await evaluate("document.querySelectorAll('.skp-group-select').length"),5);
  assert.equal(await enabled(),false,'restoring the focused row is safe');
  await click('#skpRedo');
  assert.equal(await fs.readFile(user,'utf8'),original);
  await click('#skpSave'); await waitFor(ready,'save mixed deletions');
  assert.equal(await fs.readFile(user,'utf8'),wrap([group(1,display),group(2,basic.replace(right,'')),content[3],fixed]));
  assert.equal(await fs.readFile(service,'utf8'),catalog);
  assert.equal(await fs.readFile(template,'utf8'),library);
  console.log('PASS: mixed service, role and function removal by name, Ctrl-click and checkboxes, undo and exact save');
}

async function verifyLegacyCatalog(server,evaluate,directory) {
  // The already-running server predates both dedicated preview routes.
  const [serve]=server.listeners('request');
  await fs.writeFile(path.join(directory,'Service.xml'),'<Service><일반><item MenuName="회의록" ServiceID="0099"/></일반></Service>');
  const records=await Promise.all(['Service.xml','template.xml','UserSKP.xml','.xml-editor-preview.xml'].map(async name=>({
    name,data:(await fs.readFile(path.join(directory,name))).toString('base64')
  })));
  let missing=true;
  function legacy(req,res){
    if(req.url==='/output/preview-scope.xml'||req.url==='/api/preview/buttons')return res.writeHead(404).end();
    if(req.url==='/api/files?name=Service.xml' && missing)return res.writeHead(404).end();
    if(req.url==='/api/files')return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(missing?records.slice(1):records));
    return serve(req,res);
  }
  server.off('request',serve).on('request',legacy);
  try{
    const catalog=expression=>evaluate(`(() => {
      const doc=document;
      if(!doc?.getElementById('catalogRows'))return null;
      return ${expression};
    })()`);
    await evaluate("location.assign('/output/xml-glance.html#catalog')");
    await waitFor(()=>catalog("location.pathname.endsWith('xml-glance.html') && !doc.getElementById('catalogError').hidden").catch(()=>false),'missing catalog alert');
    assert(await evaluate("!document.getElementById('catalogHost').hidden"));
    assert.equal(await catalog("doc.getElementById('catalogRows').rows.length"),0);
    missing=false;
    await catalog("doc.getElementById('catalogReload').click()");
    await waitFor(()=>catalog("doc.querySelector('#catalogRows tr')?.offsetHeight>0"),'legacy server retry');
    assert.deepEqual(await catalog("[...doc.querySelectorAll('#catalogRows td')].map(c=>c.textContent)"),['회의록','0099','일반']);
    assert(await catalog("doc.getElementById('catalogError').hidden"));
    console.log('PASS: service tab link, missing catalog alert and retry without preview endpoints');
  }finally{
    server.off('request',legacy).on('request',serve);
  }
}

async function verifyServiceCatalog(evaluate,directory) {
  const catalog = expression => evaluate(`(() => {
    const doc = document;
    if (!doc?.getElementById('serviceCatalog')) return null;
    const get = id => doc.getElementById('catalog'+id);
    return ${expression};
  })()`);
  const list = () => catalog(`[...get('Rows').rows].map(row => [...row.cells].map(cell => cell.textContent))`);
  const query = value => catalog(`(get('Search').value=${JSON.stringify(value)},get('Search').dispatchEvent(new Event('input')))`);
  const failed = () => catalog(`!get('Error').hidden && !get('Reload').disabled`);
  const servicePath = path.join(directory,'Service.xml');
  const xml = '<Service><일반><a MenuName="메모 &amp; 기록" ServiceID="002"/><b MenuName="설정" ServiceID=""/></일반><도구><c MenuName="계산기" ServiceID="23"/></도구></Service>';
  await evaluate(`(() => {
    document.querySelector('#body [data-row="0"]').click();
    document.getElementById('bulkValue').value='X';
    document.getElementById('apply').click();
    document.getElementById('openUserSkp').click();
  })()`);
  await waitFor(()=>evaluate("document.getElementById('skpEditor')?.getAttribute('aria-busy')==='false'"),'load workspace controller');
  assert(await evaluate("!document.querySelector('iframe') && !document.getElementById('userSkpView').hidden"));
  await evaluate("document.getElementById('skpServiceTab').click()");
  await waitFor(failed,'No bundled sample when Service.xml is missing');
  assert.deepEqual(await list(),[]);
  await fs.writeFile(servicePath,xml);
  await catalog("get('Reload').click()");
  await waitFor(async () => (await list())?.length===3,'Read current folder after retry');
  assert.deepEqual(await list(),[['메모 & 기록','002','일반'],['설정','—','일반'],['계산기','23','도구']]);
  await query('00'); assert.deepEqual(await list(),[['메모 & 기록','002','일반']]);
  await query('메모&기록'); assert.equal((await list()).length,1);
  await query('없음'); assert(await catalog("!get('Empty').hidden"));
  await query(''); await catalog("(get('Select').value='도구',get('Select').dispatchEvent(new Event('change')))");
  assert.deepEqual(await list(),[['계산기','23','도구']]);
  await fs.writeFile(servicePath,'<broken>');
  await catalog("get('Reload').click()"); await waitFor(failed,'XML parse error');
  assert.deepEqual(await list(),[]);
  assert(await catalog("get('Select').disabled && get('Search').disabled && !get('Total').textContent"));
  await fs.writeFile(servicePath,xml.replace('23','45'));
  await catalog("get('Reload').click()");
  await waitFor(async () => (await list())?.[0]?.[1]==='45','Live Service.xml update');
  await fs.writeFile(servicePath,xml.replace('계산기','회의실 현황').replace('23','0015'));
  await evaluate("document.getElementById('skpTemplateTab').click();document.getElementById('skpServiceTab').click()");
  await waitFor(async () => (await list())?.[0]?.[0]==='회의실 현황','Tab reads latest catalog from disk');
  assert.deepEqual(await list(),[['회의실 현황','0015','도구']]);
  await fs.writeFile(servicePath,xml.replace('23','45'));
  await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown',{ctrlKey:true,key:'z',bubbles:true}));`);
  assert.equal(await fs.readFile(servicePath,'utf8'),xml.replace('23','45'));
  await verifyUserSkp(evaluate,directory);
  await evaluate("document.getElementById('backToEditor').click()");
  await waitFor(()=>evaluate("!document.getElementById('editorView').hidden"),'return to editor');
  assert(await evaluate(`!!document.querySelector('#body .row-selected .changed') && !document.getElementById('undo').disabled`));
  await evaluate('history.forward()');
  await waitFor(()=>evaluate("!document.getElementById('userSkpView').hidden && document.getElementById('skpEditor').getAttribute('aria-busy')==='false'"),'browser forward opens workspace');
  await evaluate("document.getElementById('skpServiceTab').click()");
  await waitFor(()=>catalog("!get('Select').disabled"),'restore catalog filters');
  assert.equal(await catalog("get('Select').value"),'도구');
  await catalog("(get('Select').value='',get('Select').dispatchEvent(new Event('change')))");
  await waitFor(async () => (await list())?.some(row=>row[0]==='회의실 예약' && row[1]==='0086'),'browser forward reads the updated service catalog');
  await evaluate('history.back()');
  await waitFor(()=>evaluate("!document.getElementById('editorView').hidden"),'browser back to editor');
  await evaluate("document.getElementById('undo').click()");
  assert(await evaluate("document.getElementById('download').disabled"));
  await verifyStandalonePreview(evaluate,directory);
}

async function verifyStandalonePreview(evaluate,directory) {
  const file=path.join(directory,'Service.xml');
  await fs.writeFile(file,'<Service><사무><item MenuName="사내 도서관" ServiceID="0075"/></사무></Service>');
  await evaluate(`(() => {
    const preview=document.createElement('iframe');
    preview.id='previewTest';
    preview.src='output/xml-glance.html#preview';
    document.body.append(preview);
  })()`);
  const preview=expression=>evaluate(`(() => {
    const doc=document.getElementById('previewTest').contentDocument;
    if (!doc.getElementById('gl-menus')) return null;
    const get=id=>doc.getElementById('gl-'+id);
    return ${expression};
  })()`);
  await waitFor(()=>preview("get('menus').textContent.includes('사내 도서관') && get('compare').children.length"),'standalone files');
  assert.equal(await preview("doc.querySelectorAll('.gl-service').length"),1);
  assert.equal(await preview("doc.querySelectorAll('.gl-compare-row').length"),3);
  assert.equal(await preview("doc.querySelector('.gl-service span:last-child').textContent"),'0075');
  await fs.writeFile(file,'<broken>');
  await fs.writeFile(path.join(directory,'template.xml'),'<Service><User/></Service>');
  await preview("get('reload').click()");
  await waitFor(()=>preview("!get('error').hidden && get('na').textContent.includes('0개')"),'preview clears stale content');
  assert.equal(await preview("get('menus').children.length+get('compare').children.length"),0);
  await evaluate("document.getElementById('previewTest').remove()");
  console.log('PASS: standalone preview reads changed files and clears previously displayed rows after malformed XML');
}

async function verifyUserSkp(evaluate,directory) {
  const skpPath = path.join(directory,'UserSKP.xml');
  const xml = "\ufeff<?xml version='1.0' encoding='utf-8'?>\r\n<Service>\r\n" +
    '  <userservice id="0" name="항상전시"><RoleBtn name="기본" visible="0">\r\n' +
    "    <FuncBtn name='전시화면저장좌' visible = 'X' />\r\n" +
    '    <!-- unchanged --> <FuncBtn name="전시화면저장우" visible="0" />\r\n' +
    '    <FuncBtn name="기타" visible="X"/></RoleBtn></userservice>\r\n' +
    '  <userservice id="7" name="문서함"><RoleBtn name="기본"><FuncBtn name="전시화면저장좌" visible="X"/><FuncBtn name="문서 검색"><FuncBtn name="상세 검색"/></FuncBtn></RoleBtn></userservice>\r\n' +
    '  <userservice id="19" name="메모장"><RoleBtn name="전시설정"/><RoleBtn name="기본"><FuncBtn name="전시화면저장좌" visible="X" /></RoleBtn></userservice>\r\n</Service>';
  const idle = () => evaluate("document.getElementById('skpEditor').getAttribute('aria-busy')==='false'");
  const click = id => evaluate(`document.getElementById('${id}').click()`);
  const visibleRows = () => evaluate("[...document.querySelectorAll('#skpTree .skp-button-name')].filter(el=>el.getClientRects().length).map(el=>el.textContent)");
  await waitFor(idle,'missing UserSKP');
  assert(await evaluate("document.getElementById('skpNotice').textContent.includes('UserSKP.xml')"));
  const template = '<Service><User><RoleBtn name="기본"><FuncBtn name="전시화면저장좌" visible="O"/><FuncBtn name="로그인화면전시위치1" visible="X" pos="2"/></RoleBtn><RoleBtn name="전시설정"><FuncBtn name="전시기밝기_BMP" pos="1"/></RoleBtn></User></Service>';
  await fs.writeFile(path.join(directory,'template.xml'),template);
  await fs.writeFile(skpPath,xml);
  const catalogPath=path.join(directory,'Service.xml');
  const originalCatalog=await fs.readFile(catalogPath,'utf8');
  const serviceXml=originalCatalog.replace('</도구>','<d MenuName="메모장" ServiceID="19"/></도구>');
  await fs.writeFile(catalogPath,serviceXml);
  await click('skpReload'); await waitFor(idle,'load UserSKP');
  await click('skpTemplateTab');
  const selection = () => evaluate("['skpRoleName','skpServiceName','skpId'].map(id=>document.getElementById(id).textContent)");
  assert(await evaluate("document.querySelectorAll('#skpEditor select').length===1 && document.getElementById('skpEditId').hidden"));
  assert(await evaluate("document.getElementById('skpService').selectedOptions[0]?.text==='전체 서비스' && document.getElementById('skpSelection').hidden && !document.querySelector('#skpTree [aria-pressed=true]')"));
  assert.equal(await evaluate("document.getElementById('skpCount').textContent"),'서비스 3개 · 역할 4개 · 기능 7개');
  const search = value => evaluate(`(() => {const input=document.getElementById('skpSearch');input.value='${value}';input.dispatchEvent(new Event('input'));})()`);
  assert.equal(await evaluate("document.querySelectorAll('#skpTree .skp-group').length"),3);
  assert.equal(await evaluate("document.getElementById('skpScope').textContent"),'기능 버튼 7개 표시');
  const clickService = (index,part='select') => evaluate(`document.querySelectorAll('#skpTree .skp-group-${part}')[${index}].click()`);
  const serviceState = () => evaluate(`[...document.querySelectorAll('#skpTree .skp-group')].map(node=>{
    const toggle=node.querySelector('.skp-group-toggle'),button=node.querySelector('.skp-group-select');
    const open=toggle.getAttribute('aria-expanded')==='true';
    const marked=button.getAttribute('aria-pressed')==='true';
    if (open===document.getElementById(toggle.getAttribute('aria-controls')).hidden ||
        marked!==!!button.querySelector('.skp-check').getClientRects().length) throw Error('Tree state mismatch');
    return [marked,open];
  })`);
  await clickService(0);
  assert.deepEqual(await serviceState(),[[true,false],[false,false],[false,false]]);
  assert.deepEqual(await selection(),['선택 없음','항상전시','0']);
  assert(await evaluate("document.getElementById('skpRoleField').hidden && document.getElementById('skpServiceLabel').textContent==='선택한 서비스'"));
  await clickService(2,'toggle');
  assert.deepEqual(await serviceState(),[[true,false],[false,false],[false,true]]);
  await clickService(2);
  assert.deepEqual(await serviceState(),[[false,false],[false,false],[true,true]]);
  assert.deepEqual(await selection(),['선택 없음','메모장','19']);
  assert(await evaluate(`(() => {
    const heads=document.querySelectorAll('.skp-group-head');
    return getComputedStyle(heads[0]).backgroundColor!==getComputedStyle(heads[2]).backgroundColor &&
      document.getElementById('skpService').value==='-1' && document.getElementById('skpSave').disabled &&
      document.getElementById('skpOverview').textContent==='이 그룹 보기';
  })()`));
  await clickService(2,'toggle');
  assert.deepEqual(await serviceState(),[[false,false],[false,false],[true,false]]);
  await click('skpFold');
  assert.deepEqual(await serviceState(),[[false,true],[false,true],[true,true]]);
  await click('skpFold');
  assert.deepEqual(await serviceState(),[[false,false],[false,false],[true,false]]);
  await click('skpOverview');
  assert.equal(await evaluate("document.getElementById('skpServiceName').textContent"),'메모장');
  await click('skpOverview');
  await clickService(1);
  assert.deepEqual(await selection(),['선택 없음','문서함','7']);
  assert(await evaluate("document.getElementById('skpMoveRole').hidden && document.getElementById('skpEditId').hidden"));
  await search('기본');
  await evaluate("document.querySelectorAll('#skpTree .skp-role-select')[2].click()");
  assert(await evaluate("!document.getElementById('skpRoleField').hidden && document.querySelector('.skp-current-parent + .skp-group-items .skp-role-select[aria-pressed=true]')!==null"));
  assert.deepEqual(await selection(),['기본','메모장','19']);
  assert.equal(await evaluate("document.querySelectorAll('#skpTree [aria-pressed=true]').length"),1);
  assert(await evaluate("document.getElementById('skpEditId').hidden && document.getElementById('skpSave').disabled"));
  await click('skpOverview');
  assert.deepEqual(await selection(),['기본','메모장','19']);
  assert.equal(await evaluate("document.getElementById('skpService').value"),'1');
  await evaluate("document.querySelector('.skp-role-select').click()");
  assert.deepEqual(await selection(),['전시설정','메모장','19']);
  assert.deepEqual(await visibleRows(),[]);
  assert.deepEqual(await selection(),['전시설정','메모장','19']);
  await evaluate("document.querySelectorAll('.skp-role-select')[1].click()");
  assert.deepEqual(await visibleRows(),[]);
  await evaluate("document.querySelectorAll('.skp-role-toggle')[1].click()");
  assert.deepEqual(await visibleRows(),['전시화면저장좌']);
  assert.deepEqual(await selection(),['기본','메모장','19']);
  assert(await evaluate("document.querySelector('.skp-role-select[aria-pressed=true] .skp-check').getClientRects().length===1"));
  await click('skpOverview');
  await clickService(2);
  await search('메모장');
  assert.deepEqual(await serviceState(),[[true,true]]);
  await search('문서검색');
  assert(await evaluate("document.getElementById('skpSelection').hidden && !document.querySelector('#skpTree [aria-pressed=true]')"));
  assert.deepEqual(await visibleRows(),['문서 검색']);
  await evaluate("document.querySelector('.skp-role-select').click()");
  assert.deepEqual(await selection(),['기본','문서함','7']);
  assert(await evaluate("document.getElementById('skpMoveRole').disabled && document.getElementById('skpHint').textContent.includes('조회 전용')"));
  await search('없는 문서');
  assert(await evaluate("document.getElementById('skpSelection').hidden"));
  assert.equal(await evaluate("document.querySelectorAll('#skpTree .skp-group').length"),0);
  await evaluate("const testService=document.getElementById('skpService');testService.selectedIndex=2;testService.dispatchEvent(new Event('change'))");
  assert.deepEqual(await visibleRows(),['전시화면저장좌','문서 검색','상세 검색']);
  assert(await evaluate("document.getElementById('skpEditId').hidden && !document.querySelector('#skpTemplateTree [draggable=true]') && document.getElementById('skpSave').disabled"));
  await evaluate("testService.value='0';testService.dispatchEvent(new Event('change'))");
  assert.deepEqual(await selection(),['기본','항상전시','0']);
  assert(await evaluate("document.getElementById('skpMoveRole').disabled && document.getElementById('skpEditId').hidden && document.getElementById('skpHint').textContent.includes('고정')"));
  assert.deepEqual(await visibleRows(),['전시화면저장좌','전시화면저장우','기타']);
  await search('저장우'); assert.deepEqual(await visibleRows(),['전시화면저장우']);
  await search('');
  console.log('PASS: service selection, independent expand/collapse, highlighted group, search, role context and unchanged draft');
  const pickerReady = () => waitFor(()=>evaluate("document.getElementById('skpNewDialog').open && !document.getElementById('skpConfirm').disabled"),'Service.xml picker');
  const pickerCodes = () => evaluate("[...document.getElementById('skpNewId').options].map(o=>o.value)");
  const pickerSearch = term => evaluate(`(() => {const input=document.getElementById('skpChoiceSearch');input.value=${JSON.stringify(term)};input.dispatchEvent(new Event('input'));})()`);
  const updated=serviceXml.replace('</Service>','<사무><a MenuName="회의실 예약" ServiceID="0086"/><b MenuName="기록" ServiceID="0"/><c MenuName="문서" ServiceID="7"/><d MenuName="중복" ServiceID="3"/><e MenuName="중복2" ServiceID="003"/><f MenuName="" ServiceID="12"/><g MenuName="문서함" ServiceID="ID"/></사무></Service>');
  await fs.writeFile(catalogPath,updated);
  await click('skpNew'); await pickerReady();
  assert.deepEqual(await pickerCodes(),['002','45','0086']);
  assert.match(await evaluate("document.getElementById('skpExclusions').textContent"),/메뉴 11개 중 사용 중인 ID 2개.*중복 6개 제외/);
  await pickerSearch('없는 항목');
  assert(await evaluate("document.getElementById('skpConfirm').disabled"));
  await pickerSearch('사무'); assert.deepEqual(await pickerCodes(),['0086']);
  await pickerSearch('86'); assert.deepEqual(await pickerCodes(),['0086']);
  await pickerSearch('회의실예약'); assert.deepEqual(await pickerCodes(),['0086']);
  await evaluate("document.getElementById('skpNewForm').requestSubmit()");
  assert.deepEqual(await selection(),['선택 없음','회의실 예약','0086']);
  await click('skpNew'); await pickerReady();
  assert.deepEqual(await pickerCodes(),['002','45']);
  await click('skpCancel');
  await fs.writeFile(catalogPath,'<broken>');
  await click('skpNew');
  await waitFor(()=>evaluate("document.getElementById('skpChoiceStatus').classList.contains('error')"),'malformed picker source');
  assert.deepEqual(await pickerCodes(),[]);
  assert(await evaluate("document.getElementById('skpConfirm').disabled && document.getElementById('skpExclusions').hidden"));
  await click('skpCancel');
  await fs.writeFile(catalogPath,serviceXml);
  await click('skpSave'); await waitFor(idle,'removed service blocks save');
  assert(await evaluate("document.getElementById('skpNotice').textContent.includes('서비스 정보가 변경')"));
  assert.equal(await fs.readFile(skpPath,'utf8'),xml);
  await fs.writeFile(catalogPath,updated);
  await evaluate("document.querySelector('#skpTemplateTree .skp-template-heading .skp-import').click()");
  assert.deepEqual(await visibleRows(),['전시화면저장좌','로그인화면전시위치1']);
  await click('skpUndo'); await click('skpUndo');
  const choose = (id,value) => evaluate(`(() => {
    const field=document.getElementById('${id}');field.value='${value}';field.dispatchEvent(new Event('change'));
  })()`);
  await choose('skpService','1');
  assert(await evaluate("document.querySelector('.skp-service #skpEditId:not(:disabled)')?.textContent==='서비스 번호 변경'"));
  await click('skpEditId'); await pickerReady();
  assert(await evaluate("document.getElementById('skpDialogNote').textContent.includes('역할 2개')"));
  await click('skpCancel');
  await evaluate("document.querySelectorAll('.skp-role-select')[1].click()");
  assert.deepEqual(await selection(),['기본','메모장','19']);
  assert(await evaluate("document.getElementById('skpSave').disabled"));
  await click('skpEditId'); await pickerReady(); await choose('skpNewId','45'); await click('skpConfirm');
  assert.deepEqual(await selection(),['기본','계산기','45']);
  await evaluate("document.querySelector('#skpTemplateTree .skp-template-toggle[aria-expanded=false]')?.click()");
  assert(await evaluate("document.querySelector('#skpTemplateTree .skp-line .skp-import').disabled"));
  await evaluate(`(() => {
    const source=document.querySelector('#skpTemplateTree .skp-line[draggable=true]');
    const dest=document.getElementById('skpTree'), dataTransfer=new DataTransfer();
    const drag=(node,type)=>node.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer}));
    drag(source,'dragstart');drag(dest,'dragover');drag(dest,'drop');drag(source,'dragend');
  })()`);
  await click('skpChanged');
  assert.deepEqual(await visibleRows(),['로그인화면전시위치1']);
  await click('skpUndo'); assert.deepEqual(await visibleRows(),[]);
  await click('skpUndo'); assert.equal(await evaluate("document.getElementById('skpId').textContent"),'19');
  await click('skpRedo'); await click('skpRedo'); assert.deepEqual(await visibleRows(),['로그인화면전시위치1']);
  assert.equal(await fs.readFile(skpPath,'utf8'),xml);
  await click('backToEditor');
  await waitFor(()=>evaluate("!document.getElementById('editorView').hidden"),'leave draft');
  await click('openUserSkp');
  assert.deepEqual(await visibleRows(),['로그인화면전시위치1']);
  assert(await evaluate("!document.getElementById('skpSave').disabled"));
  await fs.writeFile(skpPath,xml+'\r\n');
  await click('skpSave'); await waitFor(idle,'external change');
  assert(await evaluate("document.getElementById('skpNotice').classList.contains('error') && !document.getElementById('skpSave').disabled"));
  assert.equal(await fs.readFile(skpPath,'utf8'),xml+'\r\n');
  await fs.writeFile(skpPath,xml);
  await click('skpSave'); await waitFor(idle,'save and reload UserSKP');
  const expected=xml.replace('id="19"','id="45"').replace('visible="X" /></RoleBtn></userservice>', 'visible="X" /><FuncBtn name="로그인화면전시위치1" /></RoleBtn></userservice>');
  assert.equal(await fs.readFile(skpPath,'utf8'),expected);
  assert.equal(await fs.readFile(path.join(directory,'template.xml'),'utf8'),template);
  assert(await evaluate("document.getElementById('skpSave').disabled && document.getElementById('skpUndo').disabled && document.getElementById('skpId').textContent==='45' && document.getElementById('skpServiceName').textContent==='계산기'"));
  assert.deepEqual(await selection(),['기본','계산기','45']);
  assert.deepEqual(await visibleRows(),['전시화면저장좌','로그인화면전시위치1']);
  const backupRoot = path.join(directory,'.xml-editor-backups');
  const backups = (await fs.readdir(backupRoot)).map(name=>path.join(backupRoot,name,'UserSKP.xml')).filter(existsSync);
  assert.equal(backups.length,1);
  assert.equal(await fs.readFile(backups[0],'utf8'),xml);
  assert.equal(await fs.readFile(catalogPath,'utf8'),updated);
  await click('skpNew'); await pickerReady(); await pickerSearch('회의실');
  await click('skpConfirm'); await click('skpSave'); await waitFor(idle,'save new service');
  assert.deepEqual(await selection(),['선택 없음','회의실 예약','0086']);
  assert.match(await fs.readFile(skpPath,'utf8'),/<userservice name="회의실 예약" id="0086"/);
  assert.equal(await fs.readFile(catalogPath,'utf8'),updated);
  console.log('PASS: live Service.xml picker, name/ID/category search, draft collisions, stale service rejection, new name and leading-zero ID after save');
  console.log('PASS: UserSKP role selection, service details, group ID change and cancellation, template drag, duplicate prevention, independent drafts, conflict protection and backup');

  // Use a small independent document to verify exact saved bytes, even for a
  // moved role that has comments, custom attributes and unsaved template edits.
  const role = "<RoleBtn visible = 'X' name='기본'><!-- note --><FuncBtn name='전시화면저장좌' visible='X' /></RoleBtn>";
  const sibling = '<RoleBtn name="전시설정"/>';
  const from = '<userservice name="메모장" id="19">'+sibling+role+'</userservice>';
  const target = '<userservice name="회의실 예약" id="0086"></userservice>';
  const duplicate = '<userservice name="계산기" id="45"><RoleBtn name="기본"/></userservice>';
  const initial = '\ufeff<?xml version="1.0"?>\r\n<Service>'+from+target+duplicate+'</Service>';
  await fs.writeFile(skpPath,initial);
  await click('skpReload'); await waitFor(idle,'read role fixture');
  await choose('skpService','0');
  await click('skpOverview');
  await evaluate("document.querySelectorAll('#skpTree .skp-role-select')[1].click()");
  assert.deepEqual(await selection(),['기본','메모장','19']);
  const moveTo = async id => {
    await click('skpMoveRole'); await pickerReady();
    assert((await pickerCodes()).includes(id));
    await choose('skpNewId',id); await click('skpConfirm');
  };
  await click('skpMoveRole'); await pickerReady();
  assert.deepEqual(await pickerCodes(),['002','0086','7']);
  assert(await evaluate("document.getElementById('skpDialogNote').textContent.includes('「기본」 역할과 하위 버튼 1개만')"));
  await click('skpCancel');
  assert(await evaluate("document.getElementById('skpSave').disabled"));
  await moveTo('0086');
  assert.deepEqual(await selection(),['기본','회의실 예약','0086']);
  await click('skpUndo');
  assert.deepEqual(await selection(),['기본','메모장','19']);
  await click('skpRedo');
  await click('skpChanged');
  assert.deepEqual(await visibleRows(),['전시화면저장좌']);
  await click('skpChanged');
  await evaluate("document.querySelector('#skpTemplateTree .skp-line .skp-import:not(:disabled)').click()");
  assert.deepEqual(await visibleRows(),['전시화면저장좌','로그인화면전시위치1']);
  await fs.writeFile(catalogPath,updated.replace('회의실 예약','예약 변경'));
  await click('skpSave'); await waitFor(idle,'stale existing destination');
  assert(await evaluate("document.getElementById('skpNotice').textContent.includes('서비스 정보가 변경')"));
  assert.equal(await fs.readFile(skpPath,'utf8'),initial);
  await fs.writeFile(catalogPath,updated);
  await click('skpSave'); await waitFor(idle,'save relocated role');
  const extended = role.replace('</RoleBtn>',"<FuncBtn name='로그인화면전시위치1' /></RoleBtn>");
  const after = initial.replace(role,'').replace(target,target.replace('</userservice>',extended+'</userservice>'));
  assert.equal(await fs.readFile(skpPath,'utf8'),after);
  assert.deepEqual(await selection(),['기본','회의실 예약','0086']);
  await moveTo('19');
  assert.deepEqual(await selection(),['기본','메모장','19']);
  await moveTo('0086');
  assert(await evaluate("document.getElementById('skpSave').disabled"));
  await moveTo('19');
  await click('skpSave'); await waitFor(idle,'return role to previous group');
  const together = initial.replace(role,extended);
  assert.equal(await fs.readFile(skpPath,'utf8'),together);
  assert.deepEqual(await selection(),['기본','메모장','19']);
  await moveTo('002');
  assert.equal((await selection())[2],'002');
  await moveTo('19');
  assert(await evaluate("document.getElementById('skpSave').disabled && document.getElementById('skpService').options.length===4"));
  await moveTo('002');
  await click('skpSave'); await waitFor(idle,'split role into a new service');
  const split = await fs.readFile(skpPath,'utf8');
  assert(split.startsWith(together.replace(extended,'').replace('</Service>','')));
  assert(split.includes('id="002">'+extended+'</userservice>'));
  assert.equal((await selection())[2],'002');
  await choose('skpService','0');
  assert.deepEqual(await selection(),['전시설정','메모장','19']);
  await moveTo('7');
  await click('skpSave'); await waitFor(idle,'change service for a single role');
  const reassigned = split.replace('id="19"','id="7"');
  assert.equal(await fs.readFile(skpPath,'utf8'),reassigned);
  assert.deepEqual(await selection(),['전시설정','문서','7']);
  await moveTo('002');
  await click('skpSave'); await waitFor(idle,'move empty role to another group');
  assert.deepEqual(await selection(),['전시설정','메모 & 기록','002']);
  assert.equal(await fs.readFile(skpPath,'utf8'),reassigned.replace(sibling,'').replace(extended,extended+sibling));
  assert.equal(await fs.readFile(catalogPath,'utf8'),updated);
  assert.equal(await fs.readFile(path.join(directory,'template.xml'),'utf8'),template);
  console.log('PASS: role-only reassignment in overview and group views, existing and new destinations, duplicate prevention, undo/redo, stale catalog rejection, exact XML and selection on reload');
}

function verifyPositionOrdering() {
  const $ = id => document.getElementById(id);
  const check = (ok, label) => { if (!ok) throw Error(label); };
  const label = cell => cell.textContent.replace(/\s*(RoleBtn|FuncBtn)$/,'').replace(/^[▾▸]/,'').trim();
  const names = () => [...document.querySelectorAll('#body [data-row]')].map(label);
  const equal = (actual, expected, message) => check(JSON.stringify(actual) === JSON.stringify(expected), message + ': ' + JSON.stringify(actual));
  const cell = (name, attr = 'pos') => [...document.querySelectorAll('#body tr')].find(row => label(row.querySelector('[data-row]')) === name).querySelector(`[data-attr="${attr}"]`);
  const select = name => {
    cell(name).dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));
    document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
  };
  const edit = (name, value) => {
    select(name); cell(name).dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
    const input = document.querySelector('.cell-editor'); input.value = value;
    input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
  };
  const selected = () => [...document.querySelectorAll('#body .cell.selected')].map(cell => label(cell.parentElement.querySelector('[data-row]')));
  const paste = text => {
    const data = new DataTransfer(); data.setData('text/plain',text);
    document.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data}));
  };
  const original = ['기본','문서','설정','내보내기','하위','보조','기록'];
  $('expand').click(); $('attributesView').click();
  equal(names(),original,'Unsorted source appears in numeric order');
  edit('문서','10');
  equal(names(),['기본','설정','내보내기','하위','문서','보조','기록'],'Numeric 2 and 3 precede 10; subtree stays together');
  equal(selected(),['문서'],'Edited cell follows the same button');
  $('undo').click(); equal(names(),original,'Undo reorders'); equal(selected(),['문서'],'Undo keeps identity');
  $('redo').click(); equal(selected(),['문서'],'Redo keeps identity'); $('undo').click();
  edit('기본','3'); equal(names(),['보조','기록','기본','문서','설정','내보내기','하위'],'Role moves with whole subtree'); $('undo').click();
  edit('내보내기','0'); equal(names(),['기본','내보내기','하위','문서','설정','보조','기록'],'Nested parent moves with children'); $('undo').click();
  edit('문서','2'); equal(names(),['기본','설정','문서','내보내기','하위','보조','기록'],'Equal pos keeps original XML order'); $('undo').click();
  select('문서'); $('remove').click(); equal(names(),['기본','설정','내보내기','하위','문서','보조','기록'],'Missing pos goes last'); $('undo').click();
  cell('문서').dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));
  cell('설정').dispatchEvent(new MouseEvent('mouseover',{bubbles:true}));
  document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
  paste('10\r\n2');
  equal(selected(),['설정'],'Split range keeps only active button');
  check(cell('문서').textContent === '10' && cell('설정').textContent === '2','Paste targets original rows atomically');
  $('undo').click(); equal(names(),original,'Bulk paste undo');
  select('문서'); cell('문서').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
  document.querySelector('.cell-editor').value = '10';
  const clicked = cell('설정'); clicked.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));
  document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
  equal(selected(),['설정'],'Blur commit cannot retarget the clicked cell'); $('undo').click();
  edit('문서','10');
  document.querySelector('#functionLayout [data-layout-position="1"]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
  equal(names().slice(0,3),['기본','새 기능 버튼','설정'],'New XML tail button sorts into its position');
  $('undo').click(); $('undo').click();
  equal(names(),original,'Original view restored'); check($('download').disabled,'All sorting edits undone');
  $('attributesView').click(); document.querySelector('#body [data-row="0"]').click();
  return 'PASS';
}

function verifyRoleLayout() {
  const check = (ok,label) => { if(!ok) throw Error(label); };
  const slot = pos => document.querySelector(`#roleLayout [data-layout-position="${pos}"]`);
  const dblclick = element => element.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
  const enter = input => input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
  check(document.querySelectorAll('#roleLayout .layout-position').length===16,'Role grid has 16 slots');
  check(document.querySelectorAll('#functionLayout .layout-position').length===49,'Function grid keeps 49 slots');
  dblclick(slot(15));
  check(slot(15).querySelector('[data-layout-key]'),'Empty role position 15 adds a button');
  dblclick(slot(15).querySelector('.layout-number'));
  let input = document.querySelector('.layout-editor');
  input.value='16'; enter(input);
  check(slot(16).querySelector('[data-layout-key]') && !slot(15).querySelector('[data-layout-key]'),'Role position can change to 16');
  dblclick(slot(16).querySelector('.layout-number'));
  input = document.querySelector('.layout-editor'); input.value='17'; enter(input);
  check(document.contains(input) && document.getElementById('message').textContent.includes('16'),'Layout position 17 is rejected');
  input.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  check(slot(16).querySelector('[data-layout-key]'),'Rejected edit preserves position 16');
  dblclick(slot(16).querySelector('.layout-number'));
  input = document.querySelector('.layout-editor'); input.value='15'; enter(input);
  check(slot(15).querySelector('[data-layout-key]'),'Role position can change to 15');
  dblclick(slot(16));
  check(slot(15).querySelector('[data-layout-key]') && slot(16).querySelector('[data-layout-key]'),'Both last-row buttons are present');
  slot(1).querySelector('[data-layout-key]').click();
  return 'PASS';
}

function verifyTargetPathEditing() {
  const $ = id => document.getElementById(id);
  const check = (ok,label) => { if (!ok) throw Error(label); };
  const select = index => document.querySelector(`#body [data-row="${index}"]`).click();
  const enter = value => { $('targetPathInput').value = value; $('targetPathForm').requestSubmit(); };
  $('expand').click(); select(1);
  check($('layoutPagePath').value === '1' && $('layoutButtonPath').value === '1/1','Button and parent paths differ');
  check($('layoutDepth').textContent.includes('뎁스 0'),'Role page depth 0');
  for (const invalid of ['1/1','1//3','1/0','1/50','1/3/','2147483648','1/999999999999999','2/1']) {
    enter(invalid); check($('message').classList.contains('error') && $('download').disabled,'Invalid destination rejected: '+invalid);
  }
  enter('1/3'); check(!$('download').disabled && !$('previewTargetPath').disabled,'Valid link editable');
  $('previewTargetPath').click();
  check($('layoutPagePath').value === '1/3' && $('layoutDepth').textContent.includes('뎁스 1'),'Preview opens target child page');
  document.querySelector('#functionLayout [data-layout-key]').click();
  check($('layoutButtonPath').value === '1/3/1' && $('layoutButtonDepth').textContent.includes('뎁스 1'),'Nested button depth matches C++ info.depth');
  $('layoutUp').click(); check($('layoutPagePath').value === '1','Preview up uses XML parent');
  select(1); $('undo').click(); check($('targetPathInput').value === '' && $('download').disabled,'Undo target');
  $('redo').click(); check($('targetPathInput').value === '1/3','Redo target');
  $('attributesView').click();
  const targetCell = () => document.querySelector('#body [data-r="1"][data-attr="targetPath"]');
  check(targetCell().textContent === '1/3','Shared targetPath column');
  targetCell().dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));
  document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
  const clipboard = new DataTransfer(); clipboard.setData('text/plain','2');
  document.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:clipboard}));
  check(targetCell().textContent === '2','Target path clipboard paste');
  $('undo').click(); select(1);
  check($('targetPathInput').value === '1/3','Shared clipboard undo');
  return 'PASS';
}

function verifyBrokenTargetSave() {
  const $ = id => document.getElementById(id);
  const check = (ok,label) => { if (!ok) throw Error(label); };
  const edit = (row, attr, value) => {
    document.querySelector(`#body [data-r="${row}"][data-attr="${attr}"]`).dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
    const input = document.querySelector('.cell-editor'); input.value = value;
    input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
  };
  // Renumbering the destination leaves a broken reference that must be repaired.
  edit(3,'pos','4'); $('download').click();
  check($('message').classList.contains('error') && $('message').textContent.includes('targetPath'),'Broken path save blocked');
  check($('download').getAttribute('aria-busy') === 'false','No save request began');
  $('undo').click();
  // Duplicate positions make the destination ambiguous in both C++ and the web editor.
  edit(2,'pos','3'); $('download').click();
  check($('message').classList.contains('error'),'Ambiguous path save blocked');
  $('undo').click();
  document.querySelector('#body [data-row="3"]').click(); $('deleteButtons').click(); $('download').click();
  check($('message').classList.contains('error'),'Deleted target save blocked');
  $('undo').click(); document.querySelector('#body [data-row="1"]').click();
  check($('targetPathInput').value === '1/3','Undo restores link and destination');
  return 'PASS';
}

function verifyRoleGridGeometry() {
  const check = (ok,label) => { if(!ok) throw Error(label); };
  const role = document.getElementById('roleLayout'), functions = document.getElementById('functionLayout');
  const dialog = document.getElementById('layoutPanel'), bounds = dialog.getBoundingClientRect();
  const editor = document.querySelector('.workspace').getBoundingClientRect();
  check(dialog.tagName === 'ASIDE' && bounds.left >= editor.right, 'Preview is an inline panel to the right of the editor');
  check(!document.querySelector('#layoutDialog') && !document.querySelector('#layoutToggle'), 'No floating panel controls');
  const slots = [...role.querySelectorAll('.layout-position')];
  check(new Set(slots.map(x=>Math.round(x.getBoundingClientRect().top))).size===8,'Roles occupy eight rows');
  check(new Set(slots.map(x=>Math.round(x.getBoundingClientRect().left))).size===2,'Roles occupy two columns');
  check(Math.abs(role.getBoundingClientRect().bottom-functions.getBoundingClientRect().bottom)<1,'Role/function grids have matching heights');
  check(functions.getBoundingClientRect().left>role.getBoundingClientRect().right,'Functions appear to the right');
  check(dialog.scrollHeight<=dialog.clientHeight+1 && bounds.bottom<=innerHeight,'Dialog fits without vertical scrolling or clipping');
  for(const slot of slots) {
    const box=slot.getBoundingClientRect();
    check(box.top>=bounds.top && box.bottom<=bounds.bottom && box.left>=bounds.left && box.right<=bounds.right,'Each role slot is fully visible');
  }
  return 'PASS';
}

function verifyButtonDeletion() {
  const $ = id => document.getElementById(id);
  const assert = (value,label) => { if (!value) throw Error(label); };
  const names = () => [...document.querySelectorAll('#body [data-row]')].map(cell=>cell.textContent.replace(/\s*(RoleBtn|FuncBtn)$/,'').replace(/^[▾▸]/,'').trim());
  const equal = (a,b,label) => assert(JSON.stringify(a)===JSON.stringify(b),label+'\n'+JSON.stringify(a));
  const click = (r,ctrlKey=false) => document.querySelector(`#body [data-row="${r}"]`).dispatchEvent(new MouseEvent('click',{bubbles:true,ctrlKey}));
  const select = rows => rows.forEach((r,i)=>click(r,i>0));
  const remove = () => { assert(!$('deleteButtons').disabled,'Delete enabled for selected buttons'); $('deleteButtons').click(); };
  const undo = () => $('undo').click();
  const redo = () => $('redo').click();
  const initial = ['공통 역할','문서 & 조회','새 설정','도구 "모음"','하위 새이름','보조','기록'];
  $('expand').click(); equal(names(),initial,'Initial saved names');
  select([1]); remove(); equal(names(),initial.filter((_,i)=>i!==1),'Single function removed');
  assert(!$('download').disabled,'Deletion-only change enables save');
  assert(!$('functionLayout').textContent.includes('문서 & 조회'),'Layout removes deleted function');
  undo(); equal(names(),initial,'Undo function delete');
  assert($('download').disabled,'Undo clears deletion dirty state');
  redo(); equal(names(),initial.filter((_,i)=>i!==1),'Redo function delete'); undo();
  select([1,2]); remove(); equal(names(),initial.filter((_,i)=>i!==1 && i!==2),'Adjacent sibling deletion');
  undo(); equal(names(),initial,'Undo restores sibling order');
  select([3,4]); remove(); equal(names(),initial.filter((_,i)=>i!==3 && i!==4),'Parent and child are deleted once');
  undo(); equal(names(),initial,'Subtree undo');
  select([3]); $('layoutDown').click();
  assert($('layoutBreadcrumb').textContent.endsWith('도구 "모음"'),'Enter submenu before deleting its parent');
  remove(); equal(names(),initial.filter((_,i)=>i!==3 && i!==4),'Delete displayed submenu parent');
  assert($('layoutBreadcrumb').textContent==='공통 역할','Deleted submenu falls back to surviving role');
  undo(); equal(names(),initial,'Undo displayed submenu deletion');
  assert($('layoutBreadcrumb').textContent.endsWith('도구 "모음"'),'Undo restores displayed submenu');
  select([4]);
  assert(!$('layoutDelete').disabled,'Panel delete enabled');
  $('layoutDelete').click(); equal(names(),initial.filter((_,i)=>i!==4),'Panel deletes nested selected function');
  undo(); equal(names(),initial,'Panel deletion undo');
  select([5]); $('layoutDelete').click(); equal(names(),initial.slice(0,5),'Panel role deletion includes all children');
  assert(!$('roleLayout').textContent.includes('보조'),'Layout removes deleted role');
  assert($('layoutBreadcrumb').textContent==='역할 버튼을 선택하세요','Deleted role clears layout context');
  undo(); equal(names(),initial,'Role subtree undo');
  // Cell-range selection deletes the corresponding rows too.
  document.querySelector('#body [data-r="1"][data-c="0"]').dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));
  document.querySelector('#body [data-r="2"][data-c="0"]').dispatchEvent(new MouseEvent('mouseover',{bubbles:true}));
  document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
  remove(); equal(names(),initial.filter((_,i)=>i!==1 && i!==2),'Cell-range deletion'); undo();
  // An insertion followed by deletion has no unsaved XML changes.
  select([3]); $('addFunction').click();
  assert(names().includes('새 기능 버튼'),'Inserted function');
  select([names().indexOf('새 기능 버튼')]); remove();
  equal(names(),initial,'New button deleted'); assert($('download').disabled,'Insert/delete cancels dirty state');
  undo(); assert(names().includes('새 기능 버튼'),'Undo restores inserted button');
  undo(); equal(names(),initial,'Undo original insertion');
  redo(); redo(); equal(names(),initial,'Redo insertion and deletion');
  undo(); undo(); equal(names(),initial,'Return to original');
  // Entire role list can be deleted and restored; wrappers remain available.
  select([0,5]); remove(); equal(names(),[],'Delete all roles');
  assert(!$('addRole').disabled && !$('download').disabled,'Empty tree still permits add/save');
  undo(); equal(names(),initial,'Undo all roles');
  // Leave three roots deleted for byte-level server-save checks. One file lacks
  // the selected settings button; another has an extra descendant in the subtree.
  select([2,3,4,5,6]); remove(); equal(names(),['공통 역할','문서 & 조회'],'Final deletion selection');
  assert(!$('download').disabled && $('deleteButtons').disabled,'Dirty with cleared selection');
  return 'PASS';
}

function verifyNameClipboard() {
  const $ = id => document.getElementById(id);
  const assert = (value, label) => { if (!value) throw Error(label); };
  const equal = (a, b, label) => assert(JSON.stringify(a) === JSON.stringify(b), label+'\n'+JSON.stringify(a)+' != '+JSON.stringify(b));
  const names = () => [...document.querySelectorAll('#body [data-row]')].map(cell=>cell.textContent.replace(/\s*(RoleBtn|FuncBtn)$/,'').replace(/^[▾▸]/,'').trim());
  const nameCell = r => document.querySelector(`#body [data-row="${r}"]`);
  const click = (r, options = {}) => nameCell(r).dispatchEvent(new MouseEvent('click',{bubbles:true,...options}));
  const select = rows => rows.forEach((r,i) => click(r, {ctrlKey:i>0}));
  const clipboard = (type, text, custom) => {
    const data = new DataTransfer();
    if (text !== undefined) data.setData('text/plain',text);
    if (custom) data.setData('application/x-xml-editor-names',JSON.stringify(custom));
    const event = new ClipboardEvent(type,{bubbles:true,cancelable:true,clipboardData:data});
    document.dispatchEvent(event);
    return {data,handled:event.defaultPrevented};
  };
  $('expand').click();
  const initial = ['기본','문서','설정','내보내기','하위','보조','기록'];
  equal(names(),initial,'Expanded button names');
  click(1); click(2,{shiftKey:true});
  const copied = clipboard('copy');
  equal(copied.data.getData('text/plain'),'문서\r\n설정','Shift selection copies names');
  equal(JSON.parse(copied.data.getData('application/x-xml-editor-names')),['문서','설정'],'Name clipboard metadata');
  assert(copied.handled,'Name copy handled');
  select([3,1]);
  equal(clipboard('copy').data.getData('text/plain'),'문서\r\n내보내기','Ctrl selection copies in display order');
  select([1]);
  const shortcut = new KeyboardEvent('keydown',{key:'c',ctrlKey:true,bubbles:true,cancelable:true});
  $('grid').dispatchEvent(shortcut);
  assert(!shortcut.defaultPrevented,'Ctrl+C reaches native copy event for names');
  clipboard('paste','문서복사\r\n설정복사\r\n');
  equal(names().slice(1,3),['문서복사','설정복사'],'One start row accepts Excel column');
  assert(document.querySelectorAll('.row-selected').length === 2,'Pasted name range remains selected');
  $('undo').click(); equal(names(),initial,'One undo reverts entire rename');
  $('redo').click(); equal(names().slice(1,3),['문서복사','설정복사'],'Redo entire rename');
  $('undo').click();
  select([1,2]); clipboard('paste','"문서 ""조회"""\r\n"설정"\r\n');
  equal(names().slice(1,3),['문서 "조회"','설정'],'Excel quoted names decode correctly');
  equal(clipboard('copy').data.getData('text/plain'),'"문서 ""조회"""\r\n설정','Names export as a single Excel column');
  $('undo').click();
  select([1,3]); clipboard('paste','ignored',['첫기능','셋째기능']);
  equal(names().slice(1,4),['첫기능','설정','셋째기능'],'Custom clipboard applies only selected rows');
  $('undo').click();
  select([1,2]); clipboard('paste','설정\n문서');
  equal(names().slice(1,3),['설정','문서'],'Atomic sibling name swap');
  $('undo').click();
  select([0,5]); clipboard('paste','보조\n기본');
  equal([names()[0],names()[5]],['보조','기본'],'Atomic role name swap');
  $('undo').click();
  const reject = (rows, text, label) => {
    select(rows);
    const status = $('status').textContent;
    assert(clipboard('paste',text).handled,label+' handled');
    assert($('message').classList.contains('error'),label+' error notice');
    equal(names(),initial,label+' leaves every name unchanged');
    equal($('status').textContent,status,label+' leaves all file changes unchanged');
  };
  reject([1,2],'중복\n중복','Duplicate in pasted list');
  reject([1],'설정','Existing sibling name');
  reject([1],'충돌','Collision found only in a role file');
  reject([1,2],'정상\n\n','Blank name');
  reject([1],'정상\t다른 열','Multiple columns');
  reject([1],'"정상"\t"다른 열"','Multiple quoted columns');
  reject([1],'"잘못된 따옴표','Unclosed quote');
  reject([1],'"여러\n줄"','Multiline Excel cell');
  reject([1,2],'하나','Too few names');
  reject([1,2],'하나\n둘\n셋','Too many names');
  reject([6],'하나\n둘','Beyond last displayed row');
  reject([1,2],'정상\n잘못된\u0001이름','Invalid XML control character');
  reject([1,2],'정상\n\ud800','Unpaired surrogate');
  // Copy ignores collapsed descendants, including previously selected descendants.
  select([1,4]); $('collapse').click();
  select([0,1]); equal(clipboard('copy').data.getData('text/plain'),'기본\r\n보조','Collapsed children are excluded');
  $('expand').click();
  // Text input copy/paste is left to the browser.
  nameCell(1).dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
  assert(document.activeElement.matches('.row-name-editor'),'Single-name editor focused');
  assert(!clipboard('paste','일반 입력').handled,'Text input native paste is untouched');
  document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  // Attribute clipboard and the separate visible row clipboard keep their behavior.
  const cell = (r,c) => document.querySelector(`#body [data-r="${r}"][data-c="${c}"]`);
  const selectCell = (r,c) => {
    cell(r,c).dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));
    document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
  };
  selectCell(1,0); equal(clipboard('copy').data.getData('text/plain'),'X','Attribute copy');
  clipboard('paste','O'); equal(cell(1,0).textContent,'O','Attribute paste');
  $('undo').click(); equal(cell(1,0).textContent,'X','Attribute paste undo');
  select([0]); $('copy').click(); select([1,2]); $('paste').click();
  for (const r of [1,2]) for (const c of document.querySelectorAll(`#body [data-r="${r}"][data-c]`)) {
    if (!c.classList.contains('missing')) equal(c.textContent,'O','Visible row paste across files');
  }
  equal(names(),initial,'Visible row paste keeps names');
  $('undo').click();
  select([0,1,2,3,4]); clipboard('paste','공통 역할\n문서 & 조회\n새 설정\n도구 "모음"\n하위 새이름');
  equal(names().slice(0,5),['공통 역할','문서 & 조회','새 설정','도구 "모음"','하위 새이름'],'Parent and child names update together');
  assert($('roleLayout').textContent.includes('공통 역할'),'Role panel reflects renamed name');
  assert($('functionLayout').textContent.includes('문서 & 조회'),'Function panel reflects renamed name');
  assert(document.querySelectorAll('td.name-changed').length === 5,'Changed names are marked');
  $('changedOnly').checked = true; $('changedOnly').dispatchEvent(new Event('change'));
  equal(names(),['공통 역할','문서 & 조회','새 설정','도구 "모음"','하위 새이름'],'Changed-only includes name-only changes');
  $('changedOnly').checked = false; $('changedOnly').dispatchEvent(new Event('change'));
  return 'PASS';
}

function verifyPreservation() {
  const parser = new DOMParser();
  function fixture(text) { const doc=parser.parseFromString(text,'application/xml'); return {text,doc,source:XmlPreserve.capture(text,doc)}; }
  function output(f) {
    const text=XmlPreserve.serialize(f.source,f.doc);
    if(parser.parseFromString(text,'application/xml').querySelector('parsererror')) throw Error('Invalid preserved XML');
    return text;
  }
  function equal(a,b,label) { if(a!==b) throw Error(label+'\nExpected: '+b+'\nActual: '+a); }
  const original = "<?xml version='1.0'?>\r\n<?xml-stylesheet href='x.xsl'?>\r\n<!-- <fake name='x'> -->\r\n<Service xmlns:x='urn:x'>\r\n\t<User name = 'A&amp;B'>\r\n\t\t<RoleBtn  visible = 'X' name=\"A&#x20;B\" note='>'>\r\n\t\t\t<![CDATA[<keep/>]]>\r\n\t\t\t<FuncBtn name='기존' visible='X' />\r\n\t\t</RoleBtn>\r\n\t</User>\r\n</Service>\r\n ";
  const f=fixture(original), role=f.doc.querySelector('RoleBtn');
  equal(output(f),original,'No edits are byte-equivalent');
  role.setAttribute('visible','O');
  equal(output(f),original.replace("visible = 'X'","visible = 'O'"),'Only attribute value changes');
  role.setAttribute('visible','X'); equal(output(f),original,'Undo preserves original text');
  role.setAttribute('name','A B'); equal(output(f),original,'Unchanged decoded entity is preserved');
  role.setAttribute('visible',"O'&\t\n\r");
  equal(output(f),original.replace("visible = 'X'","visible = 'O&apos;&amp;&#9;&#10;&#13;'"),'Escaping follows existing quote');
  role.setAttribute('visible','X'); role.removeAttribute('note');
  equal(output(f),original.replace(" note='>'",''),'Attribute removal preserves other bytes');
  role.setAttribute('note','>'); role.setAttribute('pressed','X');
  equal(output(f),original.replace("note='>'>","note='>' pressed='X'>"),'New attribute uses existing quote');
  role.removeAttribute('pressed'); equal(output(f),original,'Attribute undo is exact');
  const tree="<Service>\r\n  <User>\r\n    <RoleBtn name='기본'>\r\n      <FuncBtn name='기존' />\r\n    </RoleBtn>\r\n  </User>\r\n</Service>\r\n";
  const g=fixture(tree), parent=g.doc.querySelector('RoleBtn');
  const child=g.doc.createElement('FuncBtn'); child.setAttribute('name','새 버튼'); child.setAttribute('pressed','X'); parent.appendChild(child);
  equal(output(g),tree.replace("      <FuncBtn name='기존' />","      <FuncBtn name='기존' />\r\n      <FuncBtn name='새 버튼' pressed='X' />"),'Sibling insertion matches indentation and CRLF');
  const nested=g.doc.createElement('FuncBtn'); nested.setAttribute('name','하위'); child.appendChild(nested);
  if(!output(g).includes("      <FuncBtn name='새 버튼' pressed='X'>\r\n        <FuncBtn name='하위' />\r\n      </FuncBtn>")) throw Error('Nested new buttons');
  child.remove(); equal(output(g),tree,'Insertion undo is exact');
  const leaf=g.doc.querySelector('FuncBtn'); leaf.appendChild(child);
  if(!output(g).includes("      <FuncBtn name='기존' >\r\n        <FuncBtn name='새 버튼' pressed='X'>")) throw Error('Original empty element expands only when needed');
  child.remove(); equal(output(g),tree,'Self-closing expansion undo is exact');
  const multiline=fixture('<S\n  a = "1"\n  b="2"\n/>'); multiline.doc.documentElement.setAttribute('c','3');
  equal(output(multiline),'<S\n  a = "1"\n  b="2"\n  c="3"\n/>','Added multiline attribute');
  const inline=fixture('<S><B/></S>'); inline.doc.documentElement.appendChild(inline.doc.createElement('B'));
  equal(output(inline),'<S><B/><B/></S>','Inline style');
  const oldInline=inline.doc.querySelector('B'); oldInline.remove();
  equal(output(inline),'<S><B/></S>','Delete original and append new sibling');
  inline.doc.documentElement.insertBefore(oldInline,inline.doc.documentElement.firstChild);
  equal(output(inline),'<S><B/><B/></S>','Undo original deletion');
  const deleted=fixture("<?xml version='1.0'?>\r\n<!--keep--><S>\r\n  <B name='one'><C><![CDATA[text]]></C></B><!--between-->\r\n  <B name='two' />\r\n</S>\r\n");
  const removed=deleted.doc.querySelector('B'), next=removed.nextSibling, deletedParent=removed.parentNode;
  removed.setAttribute('name','edited'); removed.remove();
  equal(output(deleted),deleted.text.replace("<B name='one'><C><![CDATA[text]]></C></B>",''),'Subtree deletion skips edited descendants and preserves external comments/whitespace');
  deletedParent.insertBefore(removed,next); removed.setAttribute('name','one');
  equal(output(deleted),deleted.text,'Undo deletion restores exact original XML');
  const all=fixture('<S>text<B/><B/>tail</S>'); [...all.doc.querySelectorAll('B')].forEach(el=>el.remove());
  equal(output(all),'<S>texttail</S>','Delete adjacent inline siblings, preserve text');
  all.doc.documentElement.remove();
  let rejected=false;try{output(all);}catch{rejected=true;}if(!rejected)throw Error('Root deletion must fail');
  const moved=fixture('<S><A/><B/></S>'); moved.doc.documentElement.appendChild(moved.doc.querySelector('A'));
  rejected=false;try{output(moved);}catch{rejected=true;}if(!rejected)throw Error('Original reordering must still fail');
  return 'PASS';
}
