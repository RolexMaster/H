'use strict';

const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');

const host = '127.0.0.1';
const port = 39392;
const previewSettings = '.xml-editor-preview.xml';
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/output/xml-glance.html', ['output/xml-glance.html', 'text/html; charset=utf-8']],
  ['/output/preview-scope.xml', [previewSettings, 'application/xml; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
]);

const versionOf = bytes => createHash('sha256').update(bytes).digest('hex');
const isXmlName = name => typeof name === 'string' && !/[\\/:\0]/.test(name) && /\.xml$/i.test(name)
  && !['로그인전.xml',previewSettings].includes(name.toLowerCase());
const failure = (status, message) => Object.assign(new Error(message), {status});
const sendJson = (res, status, value) => res.writeHead(status, {'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify(value));

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 64 * 1024 * 1024) throw failure(413, '저장할 파일의 전체 크기는 64MB 이하여야 합니다.');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw failure(400, '올바른 저장 요청이 아닙니다.'); }
}

function createServer(root = __dirname) {
  root = path.resolve(root);
  const loadedFiles = new Set();
  let saving = false;
  async function xmlPath(name) {
    if (!isXmlName(name)) throw failure(400, '현재 폴더의 XML 파일만 저장할 수 있습니다.');
    const filename = path.join(root, name);
    let stat;
    try { stat = await fs.lstat(filename); }
    catch (error) {
      if (error.code === 'ENOENT') throw failure(409, `${name}: 원본 파일이 없어 저장하지 않았습니다.`);
      throw error;
    }
    if (!stat.isFile() || stat.isSymbolicLink()) throw failure(400, `${name}: 일반 XML 파일만 사용할 수 있습니다.`);
    return filename;
  }
  async function saveFiles(req, res) {
    if (saving) throw failure(409, '다른 저장을 처리 중입니다. 잠시 후 다시 저장하세요.');
    saving = true;
    const prepared = [], saved = [];
    let backupDirectory;
    try {
      const body = await readJson(req);
      if (!Array.isArray(body?.files) || !body.files.length || body.files.length > loadedFiles.size) throw failure(400, '저장할 파일 목록이 올바르지 않습니다.');
      const names = new Set();
      for (const file of body.files) {
        if (!file || !isXmlName(file.name) || !loadedFiles.has(file.name) || names.has(file.name.toLowerCase())) throw failure(400, '불러온 XML 파일만 한 번씩 저장할 수 있습니다.');
        names.add(file.name.toLowerCase());
        if (typeof file.content !== 'string' || !file.content.trim() || typeof file.version !== 'string' || !/^[a-f0-9]{64}$/.test(file.version)) throw failure(400, `${file.name}: 저장할 내용이나 원본 정보가 올바르지 않습니다.`);
        const filename = await xmlPath(file.name);
        const before = await fs.readFile(filename);
        const bytes = Buffer.from(file.content, 'utf8');
        // A retry after a lost response is successful if the exact content is already on disk.
        if (versionOf(before) !== file.version && !before.equals(bytes)) throw failure(409, `${file.name}: 불러온 뒤 원본이 다른 곳에서 변경되었습니다. 원본을 확인하세요. 편집 내용은 화면에 유지됩니다.`);
        prepared.push({name:file.name, filename, before, bytes, version:versionOf(bytes), originalVersion:versionOf(before)});
      }
      const changed = prepared.filter(file => !file.before.equals(file.bytes));
      if (changed.length) {
        const backupRoot = path.join(root, '.xml-editor-backups');
        await fs.mkdir(backupRoot, {recursive:true});
        const backupStat = await fs.lstat(backupRoot);
        if (backupStat.isSymbolicLink() || !backupStat.isDirectory()) throw failure(400, '백업 폴더는 실제 디렉터리여야 합니다.');
        backupDirectory = path.join('.xml-editor-backups', `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}`);
        await fs.mkdir(path.join(root, backupDirectory));
        for (const file of changed) {
          await fs.writeFile(path.join(root, backupDirectory, file.name), file.before, {flag:'wx'});
          file.temporary = path.join(root, `.xml-editor-${randomUUID()}.tmp`);
          await fs.writeFile(file.temporary, file.bytes, {flag:'wx'});
        }
      }
      for (const file of prepared) {
        const filename = await xmlPath(file.name);
        if (versionOf(await fs.readFile(filename)) !== file.originalVersion) throw failure(409, `${file.name}: 저장 중 원본이 변경되어 해당 파일을 저장하지 않았습니다.`);
        if (file.temporary) {
          await fs.rename(file.temporary, filename);
          file.temporary = null;
        }
        saved.push({name:file.name, version:file.version});
      }
      sendJson(res, 200, {saved, backupDirectory});
    } catch (error) {
      console.error(error.message);
      sendJson(res, error.status || 500, {saved, backupDirectory, error:error.status ? error.message : '파일을 저장하지 못했습니다. 파일 권한과 디스크 공간을 확인한 뒤 다시 저장하세요.'});
    } finally {
      for (const file of prepared) {
        if (file.temporary) await fs.unlink(file.temporary).catch(() => {});
      }
      saving = false;
    }
  }
  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const authority = `${host}:${server.address().port}`;
    if (req.headers.host !== authority) { sendJson(res, 403, {error:'로컬 편집기 주소로 접속하세요.'}); return; }
    try {
      if (req.url === '/api/save' && req.method === 'POST') {
        if (req.headers.origin !== `http://${authority}` || !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) throw failure(403, '편집기에서 요청한 저장만 허용됩니다.');
        await saveFiles(req, res);
        return;
      }
      if (req.method !== 'GET') { res.writeHead(405).end(); return; }
      const servicePreview = req.url === '/api/files?name=Service.xml';
      const buttonPreview = req.url === '/api/preview/buttons';
      if (req.url === '/api/files' || servicePreview || buttonPreview) {
        const names = servicePreview ? ['Service.xml'] : buttonPreview ? ['template.xml','UserSKP.xml'] :
          (await fs.readdir(root, {withFileTypes:true})).filter(entry => entry.isFile() && isXmlName(entry.name)).map(entry => entry.name).sort((a, b) => a.localeCompare(b, 'ko'));
        const files = await Promise.all(names.map(async name => {
          const bytes = await fs.readFile(await xmlPath(name));
          if (!servicePreview && !buttonPreview) loadedFiles.add(name);
          return {name, data:bytes.toString('base64'), version:versionOf(bytes)};
        }));
        sendJson(res, 200, files);
        return;
      }
      const asset = assets.get(req.url);
      if (!asset) { res.writeHead(404).end(); return; }
      const bytes = await fs.readFile(path.join(root, asset[0]));
      res.writeHead(200, {'Content-Type':asset[1], 'Cache-Control':'no-store'}).end(bytes);
    } catch (error) {
      console.error(error.message);
      sendJson(res, error.status || 500, {error:error.status ? error.message : '파일을 읽을 수 없습니다.'});
    }
  });
  return server;
}

if (require.main === module) {
  const server = createServer();
  server.on('error', error => {
    console.error(`서버를 시작할 수 없습니다: ${error.message}`);
    process.exitCode = 1;
  });
  server.listen(port, host, () => {
    const url = `http://${host}:${port}/`;
    console.log(`XML 편집기: ${url}`);
    console.log('변경 파일 저장을 누르면 원본에 저장하며 이전 파일은 .xml-editor-backups에 백업합니다.');
    console.log('이 창을 닫으면 편집기가 종료됩니다.');
    if (!process.argv.includes('--no-open') && process.platform === 'win32') {
      const opener = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], {detached:true, stdio:'ignore', windowsHide:true});
      opener.on('error', error => console.error(`브라우저를 열 수 없습니다: ${error.message}`));
      opener.unref();
    }
  });
}

module.exports = {createServer};
