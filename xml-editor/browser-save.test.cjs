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
test('real browser saves XML with exactly one root and preserves declaration, BOM, comments and processing instructions', {
  skip: !browserPath || typeof WebSocket === 'undefined' ? 'Requires Edge/Chrome and Node.js with built-in WebSocket' : false,
  timeout:60000
}, async () => {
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
      + '<!-- before root -->\r\n<Service xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">\r\n  <User name="'+file.name+'">\r\n    <RoleBtn name="기본" pos="1" visible="X">\r\n      <FuncBtn name="문서" pos="1" visible="X" />\r\n'
      + (file.name === '선언 없음.xml' ? '' : '      <FuncBtn name="설정" pos="2" visible="X" />\r\n')
      + '      <FuncBtn name="내보내기" pos="3" visible="X">\r\n        <FuncBtn name="하위" pos="1" visible="X" />\r\n'
      + (file.name === '선언 있음.xml' ? '        <FuncBtn name="파일 전용 하위" pos="2" visible="X" />\r\n' : '')
      + '      </FuncBtn>\r\n'
      + (file.name === '선언 있음.xml' ? '      <FuncBtn name="충돌" pos="4" visible="X" />\r\n' : '')
      + '    </RoleBtn>\r\n    <RoleBtn name="보조" pos="2" visible="X">\r\n      <FuncBtn name="기록" pos="1" visible="X" />\r\n    </RoleBtn>\r\n  </User>\r\n</Service><!-- after root -->\r\n';
    await fs.writeFile(path.join(directory,file.name),file.text);
  }
  for (const name of ['index.html','app.js','style.css']) await fs.copyFile(path.join(source,name),path.join(directory,name));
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
  } finally {
    if(browser) await browser.send('Browser.close').catch(()=>{});
    page?.socket.close(); browser?.socket.close(); edge.kill();
    await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});
    const resolved = await fs.realpath(directory), temporaryRoot = await fs.realpath(os.tmpdir());
    assert.equal(path.dirname(resolved),temporaryRoot);
    assert(path.basename(resolved).startsWith('xml-editor-root-save-'));
    await fs.rm(resolved,{recursive:true,force:true,maxRetries:8,retryDelay:250});
  }
});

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
