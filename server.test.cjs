'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {createHash} = require('node:crypto');
const {createServer} = require('./server');

const versionOf = text => createHash('sha256').update(text).digest('hex');
const xml = name => `\ufeff<?xml version="1.0" encoding="UTF-8"?><Service><User name="${name}"><RoleBtn name="기본" pos="1" visible="X"/></User></Service>`;

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'xml-editor-save-test-'));
  const original = new Map(['template.xml', '문서 관리자.xml', '로그인전.xml'].map(name => [name, xml(name)]));
  for (const [name, content] of original) await fs.writeFile(path.join(root, name), content);
  await fs.writeFile(path.join(root, 'index.html'), '<!doctype html><title>test</title>');
  const server = createServer(root);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    const relative = path.relative(path.resolve(os.tmpdir()), path.resolve(root));
    assert(!relative.startsWith('..') && !path.isAbsolute(relative) && path.basename(root).startsWith('xml-editor-save-test-'));
    await fs.rm(root, {recursive:true, force:true});
  });
  const list = async () => (await fetch(origin + '/api/files')).json();
  const save = async (files, headers = {}) => {
    const response = await fetch(origin + '/api/save', {method:'POST', headers:{Origin:origin, 'Content-Type':'application/json', ...headers}, body:JSON.stringify({files})});
    return {status:response.status, ...await response.json()};
  };
  const request = (file, content = original.get(file.name).replace('visible="X"', 'visible="O"')) => ({name:file.name, version:file.version, content});
  return {root, original, origin, list, save, request};
}

test('the glance page can read only Service.xml through its preview request without enabling saves', async t => {
  const f = await fixture(t);
  const page = '<!doctype html><title>XML</title>';
  await fs.mkdir(path.join(f.root, 'output'));
  await fs.writeFile(path.join(f.root, 'output', 'xml-glance.html'), page);
  assert.equal(await (await fetch(f.origin + '/output/xml-glance.html')).text(), page);
  const file = path.join(f.root, 'Service.xml');
  for (const name of ['도움말', '메모장']) {
    const content = '<Service><일반><item MenuName="' + name + '" ServiceID="1"/></일반></Service>';
    await fs.writeFile(file, content);
    const response = await fetch(f.origin + '/api/files?name=Service.xml');
    assert.equal(response.status, 200);
    const records = await response.json();
    assert.deepEqual(records.map(f => f.name), ['Service.xml']);
    assert.equal(Buffer.from(records[0].data, 'base64').toString('utf8'), content);
    assert.equal((await f.save([f.request(records[0], '<Service/>')])).status, 400);
    assert.equal(await fs.readFile(file, 'utf8'), content);
  }
});

test('preview settings are available to the viewer but excluded from XML editing',async t=>{
  const f=await fixture(t);
  const name='.xml-editor-preview.xml',content='<Preview/>';
  await fs.writeFile(path.join(f.root,name),content);
  const response=await fetch(f.origin+'/output/preview-scope.xml');
  assert.equal(response.status,200);
  assert.equal(await response.text(),content);
  assert(!(await f.list()).some(entry=>entry.name===name));
  assert.equal((await f.save([{name,version:versionOf(content),content:'<Service/>'}])).status,400);
  assert.equal(await fs.readFile(path.join(f.root,name),'utf8'),content);
});

test('comparison preview reads current XML files without granting save access',async t=>{
  const f=await fixture(t);
  const userPath=path.join(f.root,'UserSKP.xml');
  await fs.writeFile(userPath,'<Service/>');
  const get=async()=> (await fetch(f.origin+'/api/preview/buttons')).json();
  const records=await get();
  assert.deepEqual(records.map(file=>file.name),['template.xml','UserSKP.xml']);
  assert.equal((await f.save([f.request(records[1],'<Service></Service>')])).status,400);
  await fs.writeFile(userPath,'<Service><userservice/></Service>');
  assert.equal(Buffer.from((await get())[1].data,'base64').toString(),'<Service><userservice/></Service>');
});

test('saves Korean filenames, preserves bytes in backup, reloads and permits an idempotent retry', async t => {
  const f = await fixture(t);
  assert.equal((await fetch(f.origin + '/')).status, 200);
  const files = await f.list();
  assert.equal(files.length, 2);
  assert(files.every(file => file.version === versionOf(Buffer.from(file.data, 'base64'))));
  const requests = files.map(file => f.request(file));
  const result = await f.save(requests);
  assert.equal(result.status, 200);
  assert.equal(result.saved.length, 2);
  for (const file of requests) {
    assert.equal(await fs.readFile(path.join(f.root, file.name), 'utf8'), file.content);
    assert.equal(await fs.readFile(path.join(f.root, result.backupDirectory, file.name), 'utf8'), f.original.get(file.name));
  }
  assert.equal(await fs.readFile(path.join(f.root, '로그인전.xml'), 'utf8'), f.original.get('로그인전.xml'));
  assert.equal((await f.list()).length, 2, 'backups are not loaded');
  const retry = await f.save(requests);
  assert.equal(retry.status, 200);
  assert.equal(retry.backupDirectory, undefined, 'retry does not create redundant backups');
  const current = await f.list();
  const second = f.request(current[0], requests.find(file => file.name === current[0].name).content.replace('pos="1"', 'pos="7"'));
  assert.equal((await f.save([second])).status, 200, 'returned version permits subsequent save');
});

test('preflights the whole batch and rejects external changes without writing any file', async t => {
  const f = await fixture(t);
  const files = await f.list();
  await fs.writeFile(path.join(f.root, files[1].name), xml('외부 변경'));
  const result = await f.save(files.map(file => f.request(file)));
  assert.equal(result.status, 409);
  assert.deepEqual(result.saved, []);
  assert.equal(await fs.readFile(path.join(f.root, files[0].name), 'utf8'), f.original.get(files[0].name));
  assert.equal(await fs.readFile(path.join(f.root, files[1].name), 'utf8'), xml('외부 변경'));
});

test('rejects unrelated origins, paths, excluded files, duplicates and missing versions', async t => {
  const f = await fixture(t);
  const files = await f.list();
  const valid = f.request(files[0]);
  assert.equal((await f.save([valid], {Origin:'https://unrelated.invalid'})).status, 403);
  assert.equal((await f.save([valid], {Origin:''})).status, 403);
  assert.equal((await f.save([valid], {'Content-Type':'text/plain'})).status, 403);
  for (const name of ['../outside.xml', '..\\outside.xml', 'C:\\outside.xml', 'template.xml:stream', '로그인전.xml', 'new.xml']) {
    assert.equal((await f.save([{...valid, name}])).status, 400, name);
  }
  assert.equal((await f.save([valid, valid])).status, 400);
  assert.equal((await f.save([{...valid, version:undefined}])).status, 400);
  assert.equal((await f.save([{...valid, content:''}])).status, 400);
  for (const [name, content] of f.original) assert.equal(await fs.readFile(path.join(f.root, name), 'utf8'), content);
});

test('reports files already saved on a replacement failure and retries the rest', async t => {
  const f = await fixture(t);
  const files = await f.list();
  const requests = files.map(file => f.request(file));
  const rename = fs.rename;
  let calls = 0, result;
  try {
    fs.rename = async (...args) => { if (++calls === 2) throw Object.assign(new Error('simulated file lock'), {code:'EACCES'}); return rename(...args); };
    result = await f.save(requests);
  } finally { fs.rename = rename; }
  assert.equal(result.status, 500);
  assert.deepEqual(result.saved.map(file => file.name), [files[0].name]);
  assert.equal(await fs.readFile(path.join(f.root, files[0].name), 'utf8'), requests[0].content);
  assert.equal(await fs.readFile(path.join(f.root, files[1].name), 'utf8'), f.original.get(files[1].name));
  for (const file of files) assert.equal(await fs.readFile(path.join(f.root, result.backupDirectory, file.name), 'utf8'), f.original.get(file.name));
  for (let i = 0; i < 50 && (await fs.readdir(f.root)).some(name => name.endsWith('.tmp')); i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert(!(await fs.readdir(f.root)).some(name => name.endsWith('.tmp')));
  assert.equal((await f.save(requests)).status, 200, 'old request safely completes remaining files');
});

test('backup failure leaves originals intact', async t => {
  const f = await fixture(t);
  const files = await f.list();
  await fs.writeFile(path.join(f.root, '.xml-editor-backups'), 'not a directory');
  const result = await f.save(files.map(file => f.request(file)));
  assert.equal(result.status, 500);
  assert.deepEqual(result.saved, []);
  for (const file of files) assert.equal(await fs.readFile(path.join(f.root, file.name), 'utf8'), f.original.get(file.name));
});
