(() => {
  'use strict';
  const space = /^[\t\r\n ]*$/;
  const fail = () => { throw new Error('원본 XML 구조와 편집 내용이 일치하지 않아 서식을 보존할 수 없습니다.'); };
  const attributesOf = element => new Map([...element.attributes].map(attr => [attr.name, attr.value]));
  const escapeValue = (value, quote) => String(value).replace(/[&<>"'\t\r\n]/g, char => {
    if (char === '"' || char === "'") return char === quote ? (char === '"' ? '&quot;' : '&apos;') : char;
    return {'&':'&amp;', '<':'&lt;', '>':'&gt;', '\t':'&#9;', '\r':'&#13;', '\n':'&#10;'}[char];
  });
  function apply(source, edits, start = 0, end = source.length) {
    let result = '', cursor = start;
    for (const edit of edits.sort((a, b) => a.start - b.start || a.end - b.end)) {
      if (edit.start < cursor || edit.end > end) fail();
      result += source.slice(cursor, edit.start) + edit.text;
      cursor = edit.end;
    }
    return result + source.slice(cursor, end);
  }
  function capture(text, doc) {
    const records = [], stack = [], elements = [...doc.getElementsByTagName('*')];
    let position = 0;
    while ((position = text.indexOf('<', position)) !== -1) {
      const terminator = text.startsWith('<!--', position) ? '-->' : text.startsWith('<![CDATA[', position) ? ']]>' : text.startsWith('<?', position) ? '?>' : null;
      if (terminator) {
        const end = text.indexOf(terminator, position + 2);
        if (end < 0) fail();
        position = end + terminator.length;
        continue;
      }
      if (text.startsWith('<!', position)) fail();
      let end = position + 1, quote = '';
      for (; end < text.length; end++) {
        const char = text[end];
        if (quote) { if (char === quote) quote = ''; }
        else if (char === '"' || char === "'") quote = char;
        else if (char === '>') break;
      }
      if (end === text.length) fail();
      const token = text.slice(position, end + 1);
      if (token.startsWith('</')) {
        const record = stack.pop();
        if (!record || /^<\/([^\s>]+)\s*>$/.exec(token)?.[1] !== record.name) fail();
        record.closeStart = position; record.end = end + 1;
      } else {
        const name = /^<([^\s/>]+)/.exec(token)?.[1], element = elements[records.length];
        if (!name || !element || element.tagName !== name) fail();
        const record = {start:position, openEnd:end + 1, name, element, original:attributesOf(element), attrs:[], children:[], parent:stack.at(-1), selfClosing:/\/\s*>$/.test(token)};
        const attrPattern = /([\t\r\n ]+)([^\s=/>]+)([\t\r\n ]*=[\t\r\n ]*)(["'])([\s\S]*?)\4/g;
        attrPattern.lastIndex = name.length + 1;
        let attr;
        while ((attr = attrPattern.exec(token))) {
          const valueStart = position + attr.index + attr[1].length + attr[2].length + attr[3].length + 1;
          record.attrs.push({name:attr[2], start:position + attr.index, end:position + attrPattern.lastIndex, valueStart, valueEnd:valueStart + attr[5].length, quote:attr[4]});
        }
        if (record.attrs.length !== element.attributes.length) fail();
        record.parent?.children.push(record);
        records.push(record);
        if (record.selfClosing) { record.closeStart = end + 1; record.end = end + 1; }
        else stack.push(record);
      }
      position = end + 1;
    }
    if (stack.length || records.length !== elements.length || !records.length) fail();
    return {text, doc, records, byElement:new Map(records.map(record => [record.element, record])), newline:text.match(/\r\n|\r|\n/)?.[0] || '\r\n'};
  }
  function serialize(source, doc) {
    if (doc !== source.doc) fail();
    const {text, records, byElement, newline} = source;
    const indentAt = offset => {
      const start = Math.max(text.lastIndexOf('\n', offset - 1), text.lastIndexOf('\r', offset - 1)) + 1;
      const prefix = text.slice(start, offset);
      return /^[\t ]*$/.test(prefix) ? prefix : null;
    };
    const styleFor = record => {
      const sample = record.children.at(-1) || record.parent?.children.find(child => child !== record) || record;
      const ownIndent = indentAt(record.start), childIndent = record.children.map(child => indentAt(child.start)).find(indent => indent !== null && ownIndent !== null && indent.startsWith(ownIndent) && indent.length > ownIndent.length);
      let step = childIndent?.slice(ownIndent.length);
      if (!step) {
        const reference = records.find(child => child.parent && indentAt(child.start) !== null && indentAt(child.parent.start) !== null && indentAt(child.start).startsWith(indentAt(child.parent.start)) && indentAt(child.start).length > indentAt(child.parent.start).length);
        step = reference ? indentAt(reference.start).slice(indentAt(reference.parent.start).length) : '  ';
      }
      const hasText = [...record.element.childNodes].some(node => (node.nodeType === 3 || node.nodeType === 4) && !space.test(node.data));
      const multiline = !hasText && (/[\r\n]/.test(text.slice(record.openEnd, record.closeStart)) || (record.selfClosing && ownIndent !== null));
      return {quote:sample.attrs[0]?.quote || record.attrs[0]?.quote || '"', close:/\s\/\s*>$/.test(text.slice(sample.start,sample.openEnd)) ? ' />' : '/>', indent:ownIndent || '', step, multiline};
    };
    function newElement(element, style, indent) {
      if (byElement.has(element)) fail();
      // Imported subtrees can include indentation, mixed text, comments, CDATA and processing instructions.
      // Preserve their node order and whitespace instead of inserting our own indentation between them.
      const children = [...element.childNodes];
      if (children.some(child => child.nodeType !== 1)) return new XMLSerializer().serializeToString(element);
      const attrs = [...element.attributes].map(attr => ` ${attr.name}=${style.quote}${escapeValue(attr.value,style.quote)}${style.quote}`).join('');
      if (!children.length) return `<${element.tagName}${attrs}${style.close}`;
      const body = children.map(child => newElement(child,style,indent + style.step));
      return `<${element.tagName}${attrs}>` + (style.multiline ? newline + indent + style.step + body.join(newline + indent + style.step) + newline + indent : body.join('')) + `</${element.tagName}>`;
    }
    const removed = new Set(records.filter(record => !doc.contains(record.element)));
    if (removed.has(records[0])) fail();
    const edits = [];
    for (const record of records) {
      if (removed.has(record)) {
        // Remove each detached subtree once. Keep surrounding whitespace/comments.
        if (!removed.has(record.parent)) edits.push({start:record.start,end:record.end,text:''});
        continue;
      }
      if (record.element.parentNode !== (record.parent?.element || doc)) fail();
      const current = attributesOf(record.element), openingEdits = [];
      for (const attr of record.attrs) {
        if (!current.has(attr.name)) openingEdits.push({start:attr.start,end:attr.end,text:''});
        else if (current.get(attr.name) !== record.original.get(attr.name)) openingEdits.push({start:attr.valueStart,end:attr.valueEnd,text:escapeValue(current.get(attr.name),attr.quote)});
      }
      const additions = [...current].filter(([name]) => !record.original.has(name));
      if (additions.length) {
        const anchor = record.attrs.at(-1)?.end ?? record.start + 1 + record.name.length;
        const quote = record.attrs[0]?.quote || '"';
        const separator = record.attrs.length ? text.slice(record.attrs.at(-1).start).match(/^[\t\r\n ]+/)[0] : ' ';
        openingEdits.push({start:anchor,end:anchor,text:additions.map(([name,value]) => `${separator}${name}=${quote}${escapeValue(value,quote)}${quote}`).join('')});
      }
      const children = [...record.element.children], oldChildren = children.filter(child => byElement.has(child));
      const keptChildren = record.children.filter(child => !removed.has(child));
      if (oldChildren.length !== keptChildren.length || oldChildren.some((child,index) => child !== keptChildren[index].element)) fail();
      const added = children.filter(child => !byElement.has(child));
      if (children.some((child,index) => index < oldChildren.length && !byElement.has(child))) fail();
      let opening = apply(text,openingEdits,record.start,record.openEnd);
      if (added.length) {
        const style = styleFor(record), childIndent = style.indent + style.step;
        const body = added.map(child => newElement(child,style,childIndent)).join(style.multiline ? newline + childIndent : '');
        if (record.selfClosing) {
          opening = opening.replace(/\/\s*>$/, '>');
          opening += (style.multiline ? newline + childIndent + body + newline + style.indent : body) + `</${record.name}>`;
        } else {
          const tail = text.slice(record.children.at(-1)?.end || record.openEnd,record.closeStart).match(/[\t\r\n ]*$/)[0];
          const anchor = record.closeStart - tail.length;
          edits.push({start:anchor,end:anchor,text:(style.multiline ? newline + childIndent : '') + body});
        }
      }
      if (opening !== text.slice(record.start,record.openEnd)) edits.push({start:record.start,end:record.openEnd,text:opening});
    }
    return apply(text,edits);
  }

  // Move entire XML elements into newly appended slots after normal edits.
  // Capture the updated offsets so edits inside a moved element travel with it.
  function relocate(text,doc,moves) {
    const {byElement} = capture(text,doc);
    const edits = [];
    for (const {node,slot} of moves) {
      const from = byElement.get(node), to = byElement.get(slot);
      if (!from || !to || from.name !== to.name || slot.hasChildNodes()) fail();
      edits.push({start:from.start,end:from.end,text:''},
        {start:to.start,end:to.end,text:text.slice(from.start,from.end)});
    }
    return apply(text,edits);
  }

  // Shared XML transport and byte-preserving serialization for both screens.
  async function readFile(file) {
    const bytes = await file.arrayBuffer();
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { throw new Error(`${file.name}: UTF-8 파일만 열 수 있습니다.`); }
    const declaration = text.match(/^\s*<\?xml\s[^?]*\?>/i)?.[0] || '';
    const encoding = declaration.match(/encoding\s*=\s*['"]([^'"]+)/i)?.[1];
    if (encoding && !/^utf-?8$/i.test(encoding)) throw new Error(`${file.name}: UTF-8 인코딩만 지원합니다.`);
    if (/<!DOCTYPE/i.test(text)) throw new Error(`${file.name}: DOCTYPE이 있는 파일은 지원하지 않습니다.`);
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error(`${file.name}: 올바른 XML 형식이 아닙니다.`);
    return { name: file.name, version: file.sourceVersion, sourceData: file.sourceData, doc, declaration, source:XmlPreserve.capture(text,doc), bom: new Uint8Array(bytes).slice(0,3).join(',') === '239,187,191' };
  }
  function serializeFile(role) {
    // Patch the original text instead of reserializing unchanged XML.
    const content = (role.bom ? '\ufeff' : '') + XmlPreserve.serialize(role.source,role.doc);
    const check = new DOMParser().parseFromString(content, 'application/xml');
    if (check.querySelector('parsererror')) throw new Error(`${role.name}: 저장할 XML 형식이 올바르지 않아 저장을 중단했습니다.`);
    return content;
  }
  async function fetchLocalEntries() {
    const response = await fetch('/api/files', {cache:'no-store'});
    if (!response.ok) throw new Error('파일 목록을 불러오지 못했습니다. 서버 연결을 확인하세요.');
    const entries = await response.json();
    if (!Array.isArray(entries) || entries.some(file => typeof file?.name !== 'string' || typeof file.data !== 'string')) throw new Error('파일 목록 응답이 올바르지 않습니다.');
    return entries.filter(file => !['로그인전.xml','.xml-editor-preview.xml'].includes(file.name.toLowerCase()));
  }
  function localFile({name, data, version}) {
    const bytes = Uint8Array.from(atob(data), char => char.charCodeAt(0));
    return Object.assign(new File([bytes], name, {type:'application/xml'}), {sourceVersion:version, sourceData:data});
  }
  globalThis.XmlFiles = Object.freeze({readFile,serializeFile,fetchLocalEntries,localFile});
  const api = {capture,serialize,relocate};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.XmlPreserve = api;
})();

(() => {
  'use strict';
  // Loading app.js as a module refreshes the shared XML functions in a tab with an unsaved draft.
  // Only the page's classic script should initialize the editor and register UI handlers.
  if (!globalThis.document?.currentScript || !document.getElementById("editorView")) return;
  const {fetchLocalEntries,localFile,serializeFile} = XmlFiles;
  const $ = id => document.getElementById(id);
  const ui = Object.fromEntries(['message','undo','redo','download','attributesView','expand','collapse','addRole','addFunction','deleteButtons','layoutDelete','layoutPanel','layoutPagePath','layoutDepth','layoutButtonPath','layoutButtonDepth','targetPathForm','targetPathInput','targetPageOptions','applyTargetPath','clearTargetPath','previewTargetPath','targetPathStatus','roleLayout','functionLayout','layoutRoleName','layoutUp','layoutDown','layoutBreadcrumb','addDialog','addForm','addTitle','addDescription','cancelAdd','cancelAddBottom','newName','newPos','newVisible','addError','changedOnly','selectionInfo','bulkValue','apply','remove','copy','paste','empty','grid','head','body','status'].map(id => [id, $(id)]));
  const state = { template: null, roles: [], rows: [], expanded: new Set(), selectedRows: new Set(), selection: null, anchorRow: null, focus: null, copied: null, undo: [], redo: [], dragging: false, loading: true, saving: false, reloadPending: false };
  const expandedAttributes = ['visible', 'pos', 'cmdId', 'popupBtn', 'pwrCtl', 'sliderBtn', 'switchBtn', 'pressed', 'backBtn', 'safeBtn', 'targetPath'];
  const oxAttributes = new Set(['visible', 'popupBtn', 'pwrCtl', 'sliderBtn', 'switchBtn', 'pressed', 'backBtn', 'safeBtn']);
  const numericAttributes = new Set(['pos', 'cmdId']);
  const mixedValue = Symbol('mixed');
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function updateLayout({roles: updateRoles = true, functions: updateFunctions = true} = {}) {
    const template = state.roles.find(role => role.isTemplate);
    const selected = state.rowsByKey?.get(state.layoutRoleKey);
    const layoutParent = state.rowsByKey?.get(state.layoutParentKey) || selected;
    const roles = state.rows.filter(row => row.tag === 'RoleBtn' && state.rowsByKey?.get(row.parentKey)?.tag === 'User');
    const functions = layoutParent && ['RoleBtn','FuncBtn'].includes(layoutParent.tag) ? state.rows.filter(row => row.parentKey === layoutParent.key && row.tag === 'FuncBtn') : [];
    const fill = (container, count, rows) => {
      const positions = new Map();
      for (const row of rows) {
        const element = template?.elements.get(row.key);
        const posText = element?.getAttribute('pos');
        if (!posText || !/^[0-9]+$/.test(posText)) continue;
        const pos = Number(posText);
        if (pos < 1 || pos > count) continue;
        if (!positions.has(pos)) positions.set(pos, []);
        positions.get(pos).push({name:element.getAttribute('name') || row.tag, key:row.key});
      }
      container.innerHTML = Array.from({length:count}, (_, index) => {
        const pos = index + 1, entries = positions.get(pos) || [];
        return `<div class="layout-position ${entries.length ? '' : 'layout-empty'} ${entries.some(entry => entry.key === state.layoutRoleKey) ? 'current-role' : ''}" data-layout-position="${pos}" title="${esc(entries.map(entry => entry.name).join(' / ') || `더블클릭하여 위치 ${pos}에 버튼 추가`)}"><span class="layout-number" title="${entries.length ? '더블클릭하여 위치 수정' : '더블클릭하여 버튼 추가'}">${pos}</span>${entries.map(entry => `<button type="button" class="layout-text layout-entry ${entry.key === state.layoutSelectedKey ? 'layout-selected' : ''}" data-layout-key="${esc(entry.key)}" title="클릭하여 선택 · 더블클릭하여 이름 수정">${esc(entry.name)}</button>`).join('')}</div>`;
      }).join('');
    };
    if (updateRoles) fill(ui.roleLayout, 16, roles);
    if (updateFunctions) fill(ui.functionLayout, 49, functions);
    syncLayoutSelection();
    ui.layoutRoleName.textContent = layoutParent ? layoutParent.label : '역할 버튼을 선택하세요';
    ui.layoutBreadcrumb.textContent = layoutParent ? layoutParent.path.slice(state.startDepth || 0).join(' › ') : '역할 버튼을 선택하세요';
    ui.layoutBreadcrumb.title = ui.layoutBreadcrumb.textContent;
    ui.layoutUp.disabled = !layoutParent || layoutParent.tag !== 'FuncBtn';
    const selectedItem = state.rowsByKey?.get(state.layoutSelectedKey);
    ui.layoutDown.disabled = !selectedItem || selectedItem.tag !== 'FuncBtn' || selectedItem.key === layoutParent?.key || !selectedItem.children.some(key => state.rowsByKey?.get(key)?.tag === 'FuncBtn');
    updateDeleteButtons();
    updatePathDetails();
  }
  function syncLayoutSelection() {
    for (const entry of ui.layoutPanel.querySelectorAll('[data-layout-key]')) {
      entry.classList.toggle('layout-selected', entry.dataset.layoutKey === state.layoutSelectedKey);
      entry.closest('.layout-position')?.classList.toggle('current-role', [...entry.parentElement.querySelectorAll('[data-layout-key]')].some(item => item.dataset.layoutKey === state.layoutRoleKey));
    }
  }
  function containingRole(row) {
    let current = row;
    while (current && current.tag !== 'RoleBtn') current = state.rowsByKey.get(current.parentKey);
    return current;
  }
  const trueAttribute = value => /^(o|true)$/i.test((value || '').trim());
  function positivePosition(value, maximum) {
    if (!/^[0-9]+$/.test(value || '')) return 0;
    const pos = Number(value);
    return Number.isInteger(pos) && pos >= 1 && pos <= maximum ? pos : 0;
  }
  function parseTargetPath(value) {
    if (!/^[0-9]+(?:\/[0-9]+)*$/.test(value)) return null;
    const parts = value.split('/').map((part, i) => positivePosition(part, i ? 49 : 2147483647));
    return parts.every(Boolean) ? parts : null;
  }
  function buttonPath(element) {
    const path = [];
    for (let node = element; node; node = node.parentElement) {
      if (!['RoleBtn','FuncBtn'].includes(node.tagName)) return null;
      const pos = positivePosition(node.getAttribute('pos'), node.tagName === 'RoleBtn' ? 2147483647 : 49);
      if (!pos) return null;
      path.unshift(pos);
      if (node.tagName === 'RoleBtn') return node.parentElement?.tagName === 'User' ? path : null;
    }
    return null;
  }
  function pageIndex(role) {
    const unique = (nodes, maximum) => {
      const slots = new Map();
      for (const node of nodes) {
        const pos = positivePosition(node.getAttribute('pos'), maximum);
        if (pos) slots.set(pos, slots.has(pos) ? null : node);
      }
      return [...slots].filter(([,node]) => node).sort(([a],[b]) => a - b);
    };
    const roles = unique([...role.doc.getElementsByTagName('RoleBtn')].filter(el => el.parentElement?.tagName === 'User'), 2147483647);
    const pending = roles.map(([pos, element]) => ({element, path:[pos]})).reverse(), pages = new Map();
    while (pending.length) {
      const page = pending.pop();
      pages.set(page.path.join('/'), page);
      const children = unique([...page.element.children].filter(el => el.tagName === 'FuncBtn'), 49);
      for (const [pos, element] of children.reverse()) {
        if (!trueAttribute(element.getAttribute('backBtn')) && [...element.children].some(el => el.tagName === 'FuncBtn'))
          pending.push({element, path:[...page.path,pos]});
      }
    }
    return pages;
  }
  function targetPathIssues(role) {
    const pages = pageIndex(role), issues = [];
    for (const el of role.doc.getElementsByTagName('*')) {
      const target = el.getAttribute('targetPath');
      if (!target) continue;
      const path = parseTargetPath(target);
      if (el.tagName !== 'FuncBtn' || !path || !pages.has(path.join('/')))
        issues.push(`${role.name} · ${el.getAttribute('name') || el.tagName}: targetPath="${target}"의 목적지 페이지가 없거나 번호가 중복되었습니다.`);
    }
    return issues;
  }
  function updatePathDetails() {
    const template = state.roles.find(role => role.isTemplate);
    const row = state.rowsByKey?.get(state.layoutSelectedKey);
    const element = template?.elements.get(row?.key);
    const parent = template?.elements.get(state.layoutParentKey);
    const path = buttonPath(element), currentPath = buttonPath(parent);
    ui.layoutPagePath.value = currentPath?.join('/') || '';
    ui.layoutDepth.textContent = `표시 중 페이지${currentPath ? ` · 뎁스 ${currentPath.length - 1}` : ''}`;
    ui.layoutButtonPath.value = path?.join('/') || '';
    ui.layoutButtonDepth.textContent = `선택 버튼 경로${path ? ` · 소속 페이지 뎁스 ${Math.max(0, path.length - 2)}` : ''}`;
    const canEdit = row?.tag === 'FuncBtn' && !state.loading && !state.saving;
    ui.targetPathInput.disabled = ui.applyTargetPath.disabled = ui.clearTargetPath.disabled = !canEdit;
    const values = row ? state.roles.filter(role => role.elements.has(row.key)).map(role => role.elements.get(row.key).getAttribute('targetPath') || '') : [];
    const mixed = values.some(value => value !== values[0]);
    ui.targetPathInput.value = mixed ? '' : (values[0] || '');
    ui.targetPathInput.placeholder = mixed ? '파일별 값 다름 · 입력하면 공통 적용' : '예: 6/28/2';
    const pages = template ? pageIndex(template) : new Map();
    ui.targetPageOptions.innerHTML = [...pages].map(([path, page]) => `<option value="${path}">${esc(page.element.getAttribute('name') || page.element.tagName)} · 뎁스 ${page.path.length - 1}</option>`).join('');
    const target = element?.getAttribute('targetPath') || '', parsed = parseTargetPath(target);
    const destination = parsed && pages.get(parsed.join('/'));
    ui.previewTargetPath.disabled = !destination || !canEdit;
    const issues = state.roles.flatMap(targetPathIssues);
    ui.targetPathStatus.classList.toggle('path-error', issues.length > 0);
    if (issues.length) ui.targetPathStatus.textContent = `이동 경로 오류 ${issues.length}건 · ${issues[0]}`;
    else if (destination) ui.targetPathStatus.textContent = trueAttribute(element.getAttribute('backBtn'))
      ? 'backBtn이 참이므로 실행 시 targetPath보다 상위 이동이 우선합니다.'
      : `이동 목적지: ${destination.element.getAttribute('name') || destination.element.tagName} · 뎁스 ${destination.path.length - 1} · 전체 대응 파일에 적용`;
    else ui.targetPathStatus.textContent = 'template.xml 기준 · 경로를 복사해 targetPath에 입력하세요. 끝단 버튼 경로는 목적지로 사용할 수 없습니다.';
    ui.targetPathStatus.title = ui.targetPathStatus.textContent;
  }
  ui.targetPathForm.addEventListener('submit', event => {
    event.preventDefault();
    if (ui.targetPathInput.disabled) return;
    const row = state.rowsByKey.get(state.layoutSelectedKey), value = ui.targetPathInput.value;
    const path = value ? parseTargetPath(value) : null;
    const roles = state.roles.filter(role => role.elements.has(row.key));
    if (value) {
      const invalid = roles.find(role => !path || !pageIndex(role).has(path.join('/')));
      if (invalid) { announce(`${invalid.name}: 목적지 페이지를 찾을 수 없습니다. 경로와 pos 중복을 확인하세요.`, true); return; }
    }
    edit(roles.map(role => ({role,key:row.key,attr:'targetPath',value:value || null})));
  });
  ui.clearTargetPath.addEventListener('click', () => {
    ui.targetPathInput.value = ''; ui.targetPathForm.requestSubmit();
  });
  ui.previewTargetPath.addEventListener('click', () => {
    const template = state.roles.find(role => role.isTemplate);
    const element = template?.elements.get(state.layoutSelectedKey);
    const path = parseTargetPath(element?.getAttribute('targetPath') || '');
    const destination = path && pageIndex(template).get(path.join('/'));
    if (!destination) return;
    const row = state.rows.find(row => template.elements.get(row.key) === destination.element);
    if (!row) return;
    selectFromLayout(row);
    state.layoutParentKey = row.key;
    updateLayout();
  });
  function setLayoutSelection(row) {
    if (!row || !['RoleBtn','FuncBtn'].includes(row.tag)) return;
    state.layoutSelectedKey = row.key;
    state.layoutRoleKey = containingRole(row)?.key;
    state.layoutParentKey = row.tag === 'RoleBtn' ? row.key : row.parentKey;
    updateLayout();
  }
  ui.layoutUp.addEventListener('click', () => {
    const parent = state.rowsByKey.get(state.layoutParentKey);
    if (parent?.tag === 'FuncBtn') selectFromLayout(parent);
  });
  ui.layoutDown.addEventListener('click', () => {
    const selected = state.rowsByKey.get(state.layoutSelectedKey);
    if (selected?.tag === 'FuncBtn') { state.layoutParentKey = selected.key; updateLayout(); }
  });
  const announce = (text, error = false) => { ui.message.hidden = !text; ui.message.textContent = text; ui.message.classList.toggle('error', error); };
  const display = value => value === null ? '없음' : value === '' ? '(빈 값)' : value;
  const attribute = () => 'visible';
  const valueAt = (role, row, attr = attribute()) => { const el = role?.elements.get(row.key); return el ? el.getAttribute(attr) : undefined; };
  const originalAt = (role, row, attr = attribute()) => role.original.get(row.key)?.get(attr) ?? null;
  const isChanged = (role, row, attr = attribute()) => role.elements.has(row.key) && valueAt(role, row, attr) !== originalAt(role, row, attr);
  const columnRoles = column => column.roles || [column.role];
  function columnValue(column, row) {
    const values = columnRoles(column).map(role => valueAt(role, row, column.attr)).filter(value => value !== undefined);
    if (!values.length) return undefined;
    return values.every(value => value === values[0]) ? values[0] : mixedValue;
  }

  function indexDocument(doc) {
    const elements = new Map(), rows = [];
    function walk(el, parentKey, depth, siblings, path) {
      // User names vary between files; structural wrappers identify the same tree.
      const name = el.getAttribute('name');
      const identity = el.tagName === 'User' ? '' : (name ?? '');
      const base = JSON.stringify([el.tagName, identity]);
      const count = siblings.get(base) || 0; siblings.set(base, count + 1);
      const key = parentKey + '/' + JSON.stringify([el.tagName, identity, count]);
      const label = name || el.tagName;
      const row = { key, parentKey, depth, label, tag: el.tagName, path: [...path, label], children: [] };
      elements.set(key, el); rows.push(row);
      const childCounts = new Map();
      for (const child of el.children) row.children.push(walk(child, key, depth + 1, childCounts, row.path).key);
      return row;
    }
    walk(doc.documentElement, '', 0, new Map(), []);
    return { elements, rows };
  }
  async function readFile(file) {
    const parsed = await XmlFiles.readFile(file);
    const doc = parsed.doc;
    const {elements, rows} = indexDocument(doc);
    const original = new Map([...elements].map(([key, el]) => [key, new Map([...el.attributes].map(a => [a.name, a.value]))]));
    return {...parsed, elements, rows, original, added:new Set(), deleted:new Set()};
  }
  function resetSelection() { state.selection = null; state.selectedRows.clear(); state.anchorRow = null; state.focus = null; }
  function orderedRows() {
    const template = state.roles.find(role => role.isTemplate), positions = new Map();
    for (const row of state.rows) {
      const value = valueAt(template, row, 'pos');
      positions.set(row.key, /^[0-9]+$/.test(value ?? '') ? Number(value) : Infinity);
    }
    const ordered = [];
    function visit(siblings) {
      // Sort the view only: XML order and identity keys must remain unchanged.
      const isButton = row => ['RoleBtn', 'FuncBtn'].includes(row.tag);
      const buttons = siblings.filter(isButton).sort((a, b) => positions.get(a.key) - positions.get(b.key));
      let index = 0;
      for (const sibling of siblings) {
        const row = isButton(sibling) ? buttons[index++] : sibling;
        ordered.push(row);
        visit(row.children.map(key => state.rowsByKey.get(key)));
      }
    }
    visit(state.rows.filter(row => !row.parentKey));
    return ordered;
  }
  function captureCellSelection() {
    const s = state.selection;
    return s && {...s, keys:state.visible.slice(Math.min(s.r1,s.r2),Math.max(s.r1,s.r2)+1).map(row => row.key), activeKey:state.visible[s.r2]?.key};
  }
  function restoreCellSelection(snapshot) {
    if (!snapshot) return;
    const indices = new Map(state.visible.map((row, index) => [row.key, index]));
    const selected = snapshot.keys.map(key => indices.get(key)).filter(index => index !== undefined);
    const active = indices.get(snapshot.activeKey);
    if (!selected.length || active === undefined) { state.selection = null; return; }
    const first = Math.min(...selected), last = Math.max(...selected);
    if (selected.length === snapshot.keys.length && last - first + 1 === selected.length && (active === first || active === last)) {
      state.selection = {r1:active === first ? last : first,r2:active,c1:snapshot.c1,c2:snapshot.c2};
    } else {
      // A reordered range may no longer be rectangular. Keep its active cell,
      // rather than accidentally including unrelated rows in the next edit.
      state.selection = {r1:active,r2:active,c1:snapshot.c2,c2:snapshot.c2};
    }
  }
  function visibleRows() {
    const matches = new Set();
    if (ui.changedOnly.checked) {
      for (const row of state.rows) {
        const changed = state.roles.some(role => role.added.has(row.key) || isChanged(role, row, 'name') || (state.showAttributes ? expandedAttributes : [attribute(), 'targetPath']).some(attr => isChanged(role, row, attr)));
        if (changed) { let k = row.key; while (k) { matches.add(k); k = state.rowsByKey.get(k)?.parentKey; } }
      }
    }
    return orderedRows().filter(row => {
      if (row.depth < (state.startDepth || 0)) return false;
      if (ui.changedOnly.checked) return matches.has(row.key);
      let parent = row.parentKey;
      while (parent) { const parentRow = state.rowsByKey.get(parent); if (parentRow.depth >= (state.startDepth || 0) && !state.expanded.has(parent)) return false; parent = parentRow.parentKey; }
      return true;
    });
  }
  function selectedCell(rowIndex, colIndex) {
    const s = state.selection;
    return !!s && rowIndex >= Math.min(s.r1,s.r2) && rowIndex <= Math.max(s.r1,s.r2) && colIndex >= Math.min(s.c1,s.c2) && colIndex <= Math.max(s.c1,s.c2);
  }
  function refreshCellSelection() {
    updateDeleteButtons();
    for (const cell of ui.body.querySelectorAll('[data-r][data-c]')) cell.classList.toggle('selected', selectedCell(+cell.dataset.r, +cell.dataset.c));
    for (const row of ui.body.querySelectorAll('.row-selected')) row.classList.remove('row-selected');
    const s = state.selection;
    const mixed = s && new Set(state.columns.slice(Math.min(s.c1,s.c2),Math.max(s.c1,s.c2)+1).map(column => column.attr)).size > 1;
    ui.selectionInfo.textContent = s ? `${Math.abs(s.r2-s.r1)+1}개 행 × ${Math.abs(s.c2-s.c1)+1}개 열 선택됨${mixed ? ' · 여러 속성에 같은 값을 적용합니다' : ''}` : '셀을 드래그해 범위를 선택하거나 요소 이름을 클릭하세요.';
    ui.apply.disabled = ui.remove.disabled = !s;
    ui.copy.disabled = true;
    ui.paste.disabled = true;
  }
  function refreshRowSelection() {
    updateDeleteButtons();
    for (const cell of ui.body.querySelectorAll('[data-r][data-c].selected')) cell.classList.remove('selected');
    for (const cell of ui.body.querySelectorAll('[data-row]')) {
      const row = state.visible[+cell.dataset.row];
      cell.parentElement.classList.toggle('row-selected', !!row && state.selectedRows.has(row.key));
    }
    const count = state.selectedRows.size;
    ui.selectionInfo.textContent = count ? `${count}개 행 선택됨 · 이름 복사/붙여넣기: Ctrl+C / Ctrl+V · 값 적용: visible` : '셀을 드래그해 범위를 선택하거나 요소 이름을 클릭하세요.';
    ui.apply.disabled = ui.remove.disabled = !count;
    ui.copy.disabled = count !== 1 || !state.roles.length || !attribute();
    ui.paste.disabled = !state.copied || !count || state.copied.attr !== attribute();
  }
  function refreshRowNames() {
    const template = state.roles.find(role => role.isTemplate);
    if (!template) return;
    for (const row of state.rows) {
      const element = template.elements.get(row.key);
      if (element) row.label = element.getAttribute('name') || element.tagName;
      const parent = state.rowsByKey.get(row.parentKey);
      row.path = parent ? [...parent.path, row.label] : [row.label];
    }
  }
  function renameRow(row, name) {
    return renameRows([{row, name}]);
  }
  function renameRows(entries) {
    if (state.loading || state.saving) return '파일 처리 중에는 이름을 변경할 수 없습니다.';
    for (const {row, name} of entries) {
      if (!row || !['RoleBtn','FuncBtn'].includes(row.tag)) return '역할 버튼과 기능 버튼의 이름만 변경할 수 있습니다.';
      if (typeof name !== 'string' || !name.trim()) return '빈 버튼 이름은 붙여넣거나 적용할 수 없습니다.';
      if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u.test(name)) return '버튼 이름에 XML에서 사용할 수 없는 문자가 있습니다.';
    }
    const changes = [];
    for (const role of state.roles) {
      const planned = new Map();
      for (const {row, name} of entries) {
        const element = role.elements.get(row.key);
        if (element) { planned.set(element, name); changes.push({role, key:row.key, attr:'name', value:name}); }
      }
      // Validate the final set of sibling names before applying any change, including swaps.
      for (const [element, name] of planned) {
        if (element.getAttribute('name') === name) continue;
        if ([...element.parentElement.children].some(sibling => sibling !== element && sibling.tagName === element.tagName && (planned.get(sibling) ?? sibling.getAttribute('name')) === name)) {
          return `${role.name}: 같은 부모 아래에 "${name}" 이름의 버튼이 중복됩니다. 전체 변경을 취소했습니다.`;
        }
      }
    }
    edit(changes);
    return null;
  }
  function selectedNameRows() {
    return (state.visible || []).filter(row => state.selectedRows.has(row.key));
  }
  function parseNameColumn(text) {
    const input = text.replace(/\r\n?/g, '\n'), names = [];
    let i = 0;
    do {
      let name = '';
      if (input[i] === '"') {
        i++;
        let closed = false;
        while (i < input.length) {
          const char = input[i++];
          if (char !== '"') { name += char; continue; }
          if (input[i] === '"') { name += '"'; i++; }
          else { closed = true; break; }
        }
        if (!closed || (i < input.length && input[i] !== '\n' && input[i] !== '\t')) throw new Error('붙여넣을 이름의 따옴표 형식이 올바르지 않습니다. 엑셀의 한 열을 복사해 붙여넣으세요.');
      } else {
        while (i < input.length && input[i] !== '\n' && input[i] !== '\t') name += input[i++];
      }
      if (input[i] === '\t') throw new Error('버튼 이름은 여러 열을 붙여넣을 수 없습니다. 한 열만 복사하세요.');
      names.push(name);
      if (i === input.length) break;
      i++;
    } while (i < input.length);
    return names;
  }
  function pasteNames(names) {
    if (!names.length || names.some(name => typeof name !== 'string' || /[\t\r\n]/.test(name))) {
      announce('이름은 한 열에 한 행당 하나씩 붙여넣으세요. 탭이나 줄바꿈이 포함된 이름은 사용할 수 없습니다.', true); return;
    }
    let rows = selectedNameRows();
    if (!rows.length) return;
    if (rows.length === 1) {
      const start = state.visible.indexOf(rows[0]);
      rows = state.visible.slice(start, start + names.length);
      if (rows.length !== names.length) { announce('붙여넣을 이름 수가 남은 화면 행 수보다 많습니다. 전체 붙여넣기를 취소했습니다.', true); return; }
    } else if (rows.length !== names.length) {
      announce(`선택한 ${rows.length}개 행과 붙여넣을 이름 ${names.length}개의 수가 다릅니다. 전체 붙여넣기를 취소했습니다.`, true); return;
    }
    const error = renameRows(rows.map((row, i) => ({row, name:names[i]})));
    if (error) { announce(error, true); return; }
    const pastedKeys = new Set(rows.map(row => row.key));
    state.selectedRows = new Set(state.visible.filter(row => pastedKeys.has(row.key)).map(row => row.key));
    const anchorIndex = state.visible.findIndex(row => state.selectedRows.has(row.key));
    state.anchorRow = anchorIndex < 0 ? null : anchorIndex;
    refreshRowSelection();
  }
  function selectFromLayout(row) {
    const oldRoleKey = state.layoutRoleKey;
    const oldParentKey = state.layoutParentKey;
    state.layoutRoleKey = containingRole(row)?.key;
    state.layoutParentKey = row.tag === 'RoleBtn' ? row.key : row.parentKey;
    state.layoutSelectedKey = row.key;
    let parentKey = row.parentKey;
    while (parentKey) { state.expanded.add(parentKey); parentKey = state.rowsByKey.get(parentKey)?.parentKey; }
    ui.changedOnly.checked = false;
    state.selection = null; state.selectedRows = new Set([row.key]); state.anchorRow = null;
    render(true);
    if (state.layoutRoleKey !== oldRoleKey || state.layoutParentKey !== oldParentKey) updateLayout({roles:false}); else { syncLayoutSelection(); updateLayout({roles:false, functions:false}); }
    const index = state.visible.findIndex(item => item.key === row.key);
    const cell = ui.body.querySelector(`[data-row="${index}"]`), scroller = $('tableWrap');
    if (cell && scroller) {
      const rect = cell.getBoundingClientRect(), viewport = scroller.getBoundingClientRect();
      const top = viewport.top + ui.head.getBoundingClientRect().height, bottom = viewport.top + scroller.clientHeight;
      if (rect.top < top) scroller.scrollTop += rect.top - top;
      else if (rect.bottom > bottom) scroller.scrollTop += rect.bottom - bottom;
    }
  }
  for (const container of [ui.roleLayout, ui.functionLayout]) {
    container.addEventListener('click', e => {
      const entry = e.target.closest('[data-layout-key]');
      if (!entry) return;
      const row = state.rowsByKey.get(entry.dataset.layoutKey);
      if (row) selectFromLayout(row);
    });
    container.addEventListener('dblclick', e => {
      const entry = e.target.closest('[data-layout-key]');
      const position = e.target.closest('.layout-number');
      const box = e.target.closest('[data-layout-position]');
      if (!box || box.querySelector('.layout-editor')) return;
      if (!box.querySelector('[data-layout-key]')) {
        if (state.loading || !state.template || !state.roles.length) return;
        const kind = container === ui.roleLayout ? 'RoleBtn' : 'FuncBtn';
        const parent = kind === 'RoleBtn'
          ? state.rows.find(row => row.tag === 'User' && row.parentKey === state.rows[0]?.key)
          : state.rowsByKey.get(state.layoutParentKey) || state.rowsByKey.get(state.layoutRoleKey);
        if (!parent || (kind === 'FuncBtn' && !['RoleBtn','FuncBtn'].includes(parent.tag))) {
          announce(kind === 'RoleBtn' ? '기준 파일에서 User 요소를 찾을 수 없습니다.' : '기능 버튼을 추가할 역할 버튼을 먼저 선택하세요.', true);
          return;
        }
        e.preventDefault();
        const error = addDefaultButton(kind, parent, box.dataset.layoutPosition, true);
        if (error) announce(error, true);
        return;
      }
      let key = entry?.dataset.layoutKey;
      if (position) {
        const keys = [...box.querySelectorAll('[data-layout-key]')].map(item => item.dataset.layoutKey);
        key = keys.includes(state.layoutSelectedKey) ? state.layoutSelectedKey : keys.length === 1 ? keys[0] : null;
        if (!key) { if (keys.length > 1) announce('위치에 버튼이 여러 개 있습니다. 먼저 수정할 버튼 이름을 선택하세요.', true); return; }
      }
      const row = state.rowsByKey.get(key);
      if (!row || (!entry && !position)) return;
      if (position && state.layoutSelectedKey !== row.key) selectFromLayout(row);
      const target = entry || position;
      const input = document.createElement('input'); input.className = 'layout-editor';
      input.value = entry ? row.label : box.dataset.layoutPosition;
      input.setAttribute('aria-label', `${row.label} ${entry ? '이름' : '위치'}`);
      target.replaceWith(input); input.focus(); input.select();
      let finished = false;
      const finish = (commit, byKeyboard = false) => {
        if (finished) return;
        if (commit && entry && input.value !== row.label) {
          finished = true;
          const error = renameRow(row, input.value);
          if (error) { finished = false; announce(error, true); if (!byKeyboard) { finished = true; updateLayout(); } return; }
        } else if (commit && position && input.value !== box.dataset.layoutPosition) {
          const maximum = row.tag === 'RoleBtn' ? 16 : 49;
          if (!/^[0-9]+$/.test(input.value) || Number(input.value) < 1 || Number(input.value) > maximum) {
            announce(`위치는 1부터 ${maximum}까지의 숫자로 입력하세요.`, true);
            if (!byKeyboard) { finished = true; updateLayout(); }
            return;
          }
          finished = true;
          edit(state.roles.filter(role => role.elements.has(row.key)).map(role => ({role,key:row.key,attr:'pos',value:input.value})));
        } else { finished = true; updateLayout(); }
      };
      input.addEventListener('keydown', event => {
        if (event.key === 'Enter') { event.preventDefault(); finish(true, true); }
        if (event.key === 'Escape') { event.preventDefault(); finish(false, true); }
      });
      input.addEventListener('blur', () => finish(true));
    });
  }
  function revealCell(row, column) {
    const cell = ui.body.querySelector(`[data-r="${row}"][data-c="${column}"]`);
    const scroller = $('tableWrap');
    if (!cell || !scroller) return;
    const cellRect = cell.getBoundingClientRect(), viewport = scroller.getBoundingClientRect();
    const headerHeight = ui.head.getBoundingClientRect().height;
    const labelWidth = ui.head.querySelector('tr:first-child th')?.getBoundingClientRect().width || 0;
    const left = viewport.left + labelWidth, right = viewport.left + scroller.clientWidth;
    const top = viewport.top + headerHeight, bottom = viewport.top + scroller.clientHeight;
    if (cellRect.left < left) scroller.scrollLeft += cellRect.left - left;
    else if (cellRect.right > right) scroller.scrollLeft += cellRect.right - right;
    if (cellRect.top < top) scroller.scrollTop += cellRect.top - top;
    else if (cellRect.bottom > bottom) scroller.scrollTop += cellRect.bottom - bottom;
  }
  function render(skipLayout = false, cellSelection = null) {
    state.rowsByKey = new Map(state.rows.map(r => [r.key, r]));
    if (!skipLayout) updateLayout();
    const ready = !!state.template; ui.empty.hidden = ready; ui.grid.hidden = !ready;
    ui.expand.disabled = ui.collapse.disabled = !ready || state.loading; ui.attributesView.disabled = !ready || state.loading; ui.addRole.disabled = ui.addFunction.disabled = !ready || state.loading || !state.roles.length; ui.changedOnly.disabled = state.loading; ui.grid.inert = state.loading;
    document.querySelector('.workspace').inert = state.saving;
    ui.layoutPanel.inert = ui.addDialog.inert = state.saving;
    ui.undo.disabled = state.saving || !state.undo.length; ui.redo.disabled = state.saving || !state.redo.length;
    const changes = state.roles.reduce((sum, role) => sum + [...role.elements].reduce((n, [key, el]) => {
      const before = role.original.get(key); const names = new Set([...before.keys(), ...[...el.attributes].map(a => a.name)]);
      return n + [...names].filter(a => el.getAttribute(a) !== (before.get(a) ?? null)).length;
    }, role.added.size + role.deleted.size), 0);
    ui.download.disabled = state.loading || state.saving || (!changes && !state.reloadPending);
    ui.download.textContent = state.saving ? '처리 중…' : !changes && state.reloadPending ? '파일 다시 불러오기' : '변경 파일 저장';
    ui.download.setAttribute('aria-busy', String(state.saving));
    ui.status.textContent = `변경 ${changes}건 · ${state.roles.length}개 파일`;
    if (ready) {
      const anchorKey = state.visible?.[state.anchorRow]?.key;
      state.visible = visibleRows();
      restoreCellSelection(cellSelection);
      const visibleKeys = new Set(state.visible.map(row => row.key));
      state.selectedRows = new Set([...state.selectedRows].filter(key => visibleKeys.has(key)));
      const anchorIndex = state.visible.findIndex(row => row.key === anchorKey);
      state.anchorRow = anchorIndex < 0 ? null : anchorIndex;
    }
    ui.copy.disabled = state.selectedRows.size !== 1 || !state.roles.length || !attribute();
    ui.paste.disabled = !state.copied || !state.selectedRows.size || state.copied.attr !== attribute();
    ui.apply.disabled = ui.remove.disabled = !state.selection && !state.selectedRows.size;
    updateDeleteButtons();
    const rowCount = state.selectedRows.size, sel = state.selection;
    const mixedAttributes = sel && state.showAttributes && new Set(state.columns?.slice(Math.min(sel.c1,sel.c2),Math.max(sel.c1,sel.c2)+1).map(c => c.attr)).size > 1;
    ui.selectionInfo.textContent = sel ? `${Math.abs(sel.r2-sel.r1)+1}개 행 × ${Math.abs(sel.c2-sel.c1)+1}개 열 선택됨${mixedAttributes ? ' · 여러 속성에 같은 값을 적용합니다' : ''}` : rowCount ? `${rowCount}개 행 선택됨 · 이름 복사/붙여넣기: Ctrl+C / Ctrl+V · 값 적용: visible` : '셀을 드래그해 범위를 선택하거나 요소 이름을 클릭하세요.';
    if (!ready) return;
    state.columns = state.showAttributes
      ? [...expandedAttributes.slice(1).map(attr => ({roles:state.roles, attr})), ...state.roles.map(role => ({role, attr:'visible'}))]
      : state.roles.map(role => ({role, attr:attribute()}));
    ui.grid.classList.toggle('expanded-attributes', !!state.showAttributes);
    ui.attributesView.textContent = state.showAttributes ? '속성 열 접기' : '속성 열 펼치기';
    ui.attributesView.setAttribute('aria-pressed', String(!!state.showAttributes));
    ui.head.innerHTML = state.showAttributes
      ? `<tr><th rowspan="2">요소 계층</th><th colspan="${expandedAttributes.length - 1}" class="role-group">공통 속성 · 전체 파일에 적용</th>${state.roles.map(r => `<th rowspan="2" class="role-visible" title="${esc(r.name)} · visible">${esc(r.name)}${r.isTemplate ? ' <span class="tag">기준</span>' : ''}<br><span class="tag">visible</span></th>`).join('')}</tr><tr>${expandedAttributes.slice(1).map(attr => `<th class="attribute-heading">${esc(attr)}</th>`).join('')}</tr>`
      : `<tr><th>요소 계층 <span class="tag">${esc(attribute())}</span></th>${state.roles.map(r => `<th title="${esc(r.name)}">${esc(r.name)}${r.isTemplate ? ' <span class="tag">기준</span>' : ''}</th>`).join('')}</tr>`;
    ui.body.innerHTML = state.visible.map((row, ri) => `<tr class="${state.selectedRows.has(row.key) ? 'row-selected' : ''}"><td data-row="${ri}" class="${state.roles.some(role => isChanged(role,row,'name')) ? 'name-changed' : ''}" title="${esc(row.path.slice(state.startDepth || 0).join(' / '))}"><span style="padding-left:${Math.min((row.depth - (state.startDepth || 0)) * 17, 160)}px"></span>${row.children.length ? `<button class="tree-toggle" data-toggle="${ri}" aria-label="${state.expanded.has(row.key) ? '접기' : '펼치기'}">${state.expanded.has(row.key) ? '▾' : '▸'}</button>` : '<span class="tree-toggle"></span>'}${esc(row.label)} <span class="tag">${esc(row.tag)}</span></td>${state.columns.map((column, ci) => {
      const value = columnValue(column,row); const missing = value === undefined, mixed = value === mixedValue;
      const label = mixed ? '값 다름' : display(value);
      return `<td data-attr="${esc(column.attr)}" data-r="${ri}" data-c="${ci}" class="cell ${missing ? 'missing' : ''} ${columnRoles(column).some(role => isChanged(role,row,column.attr)) ? 'changed' : ''} ${selectedCell(ri,ci) ? 'selected' : ''}" title="${missing ? '대응하는 요소가 없습니다' : esc(column.attr + ': ' + label)}">${missing ? '—' : esc(label)}</td>`;
    }).join('')}</tr>`).join('');
  }
  function edit(changes) {
    if (state.saving) return;
    const unique = new Map();
    for (const c of changes) {
      const el = c.role.elements.get(c.key); if (!el) continue;
      if (oxAttributes.has(c.attr) && c.value !== null && c.value !== 'O' && c.value !== 'X') {
        announce(`${c.attr} 속성에는 O 또는 X만 입력할 수 있습니다.`, true);
        render();
        return;
      }
      if (numericAttributes.has(c.attr) && c.value !== null && !/^[0-9]+$/.test(c.value)) {
        announce(`${c.attr} 속성에는 숫자만 입력할 수 있습니다.`, true);
        render();
        return;
      }
      if (c.attr === 'targetPath' && c.value !== null && c.value !== '' && (el.tagName !== 'FuncBtn' || !parseTargetPath(c.value))) {
        announce('targetPath는 기능 버튼에 역할/기능/… 형식의 양수 경로로 입력하세요. 기능 번호는 1~49입니다.', true);
        render(); return;
      }
      if (c.attr === 'targetPath' && c.value === '') c.value = null;
      const id = JSON.stringify([c.role.name,c.key,c.attr]);
      const before = el.getAttribute(c.attr); if (before !== c.value) unique.set(id, {...c,before});
    }
    const batch = [...unique.values()]; if (!batch.length) { announce('변경할 값이 없습니다.'); return; }
    const selection = captureCellSelection();
    for (const c of batch) setValue(c, c.value);
    refreshRowNames();
    state.undo.push(batch); state.redo = []; announce(`${batch.length}개 속성을 변경했습니다.`); render(false, selection);
  }
  function setValue(c, value) { const el = c.role.elements.get(c.key); if (value === null) el.removeAttribute(c.attr); else el.setAttribute(c.attr, value); }
  function undo() { if (state.saving) return; const batch = state.undo.pop(); if (!batch) return; const selection = !batch.kind && captureCellSelection(); if (batch.kind === 'insert') removeInserted(batch); else if (batch.kind === 'delete') restoreDeleted(batch); else for (const c of batch) setValue(c,c.before); refreshRowNames(); state.redo.push(batch); render(false, selection); }
  function redo() { if (state.saving) return; const batch = state.redo.pop(); if (!batch) return; const selection = batch.kind !== 'delete' && captureCellSelection(); if (batch.kind === 'insert') insertElements(batch); else if (batch.kind === 'delete') removeButtons(batch); else for (const c of batch) setValue(c,c.value); refreshRowNames(); state.undo.push(batch); render(false, selection); }
  function selectedButtons() {
    const rows = state.selection
      ? (state.visible || []).slice(Math.min(state.selection.r1,state.selection.r2),Math.max(state.selection.r1,state.selection.r2)+1)
      : state.rows.filter(row => state.selectedRows.has(row.key));
    return rows.filter(row => ['RoleBtn','FuncBtn'].includes(row.tag));
  }
  function updateDeleteButtons() {
    const blocked = state.loading || state.saving || !state.template;
    ui.deleteButtons.disabled = blocked || !selectedButtons().length;
    ui.layoutDelete.disabled = blocked || !['RoleBtn','FuncBtn'].includes(state.rowsByKey?.get(state.layoutSelectedKey)?.tag);
  }
  function deleteButtons(rows) {
    if (state.loading || state.saving) return;
    const selected = new Set(rows.filter(row => ['RoleBtn','FuncBtn'].includes(row.tag)).map(row => row.key));
    const roots = state.rows.filter(row => {
      if (!selected.has(row.key)) return false;
      for (let key = row.parentKey; key; key = state.rowsByKey.get(key)?.parentKey) if (selected.has(key)) return false;
      return true;
    });
    if (!roots.length) return;
    const removedKeys = new Set();
    const visit = row => { removedKeys.add(row.key); row.children.forEach(key => visit(state.rowsByKey.get(key))); };
    roots.forEach(visit);
    const items = [], mappings = [];
    for (const role of state.roles) {
      const elements = roots.map(row => role.elements.get(row.key)).filter(Boolean);
      for (const element of elements) items.push({role,element,parent:element.parentNode,next:element.nextSibling});
      for (const [key,element] of role.elements) {
        if (elements.some(root => root === element || root.contains(element)))
          mappings.push({role,key,element,original:role.original.get(key),added:role.added.has(key)});
      }
    }
    const command = {kind:'delete', items, mappings, removedKeys, rows:state.rows.slice(),
      parents:new Map(roots.map(row => { const parent = state.rowsByKey.get(row.parentKey); return [parent,parent.children.slice()]; })),
      view:{selectedRows:new Set(state.selectedRows),selection:state.selection ? {...state.selection} : null,expanded:new Set(state.expanded),
        layoutRoleKey:state.layoutRoleKey,layoutParentKey:state.layoutParentKey,layoutSelectedKey:state.layoutSelectedKey}};
    removeButtons(command); state.undo.push(command); state.redo = [];
    announce(`선택한 버튼 ${roots.length}개와 하위 항목을 ${new Set(items.map(item => item.role)).size}개 파일에서 삭제했습니다. 실행 취소로 복원할 수 있으며, 저장하면 원본에 반영됩니다.`);
    render();
  }
  function removeButtons(command) {
    for (const item of command.items) item.element.remove();
    for (const item of command.mappings) {
      item.role.elements.delete(item.key); item.role.original.delete(item.key); item.role.added.delete(item.key);
      if (!item.added) item.role.deleted.add(item.key);
    }
    for (const [parent,children] of command.parents) parent.children = children.filter(key => !command.removedKeys.has(key));
    state.rows = state.rows.filter(row => !command.removedKeys.has(row.key));
    // When the displayed submenu disappears, go back to its surviving ancestor.
    let parent = state.rowsByKey.get(state.layoutParentKey);
    while (parent && command.removedKeys.has(parent.key)) parent = state.rowsByKey.get(parent.parentKey);
    state.layoutParentKey = ['RoleBtn','FuncBtn'].includes(parent?.tag) ? parent.key : undefined;
    for (const key of ['layoutRoleKey','layoutSelectedKey']) if (command.removedKeys.has(state[key])) state[key] = undefined;
    state.rowsByKey = new Map(state.rows.map(row => [row.key,row]));
    state.expanded = new Set([...state.expanded].filter(key => !command.removedKeys.has(key)));
    resetSelection();
  }
  function restoreDeleted(command) {
    // Restore right-to-left so a removed next sibling exists before inserting.
    for (const item of [...command.items].reverse()) item.parent.insertBefore(item.element,item.next);
    for (const item of command.mappings) {
      item.role.elements.set(item.key,item.element); item.role.original.set(item.key,item.original);
      if (item.added) item.role.added.add(item.key); else item.role.deleted.delete(item.key);
    }
    for (const [parent,children] of command.parents) parent.children = children.slice();
    state.rows = command.rows.slice(); state.rowsByKey = new Map(state.rows.map(row => [row.key,row]));
    resetSelection();
    Object.assign(state,command.view,{selectedRows:new Set(command.view.selectedRows),expanded:new Set(command.view.expanded),selection:command.view.selection ? {...command.view.selection} : null});
  }
  ui.deleteButtons.addEventListener('click', () => deleteButtons(selectedButtons()));
  ui.layoutDelete.addEventListener('click', () => {
    const row = state.rowsByKey.get(state.layoutSelectedKey);
    if (row) deleteButtons([row]);
  });
  function insertElements(command) {
    const parent = state.rowsByKey.get(command.row.parentKey);
    for (const item of command.items) {
      item.role.elements.get(command.row.parentKey).appendChild(item.element);
      item.role.elements.set(command.row.key, item.element);
      item.role.original.set(command.row.key, new Map());
      item.role.added.add(command.row.key);
    }
    let index = state.rows.findIndex(row => row.key === parent.key) + 1;
    while (index < state.rows.length && state.rows[index].depth > parent.depth) index++;
    state.rows.splice(index, 0, command.row);
    parent.children.push(command.row.key);
    state.rowsByKey.set(command.row.key, command.row);
    state.expanded.add(parent.key);
  }
  function removeInserted(command) {
    for (const item of command.items) {
      item.element.remove();
      item.role.elements.delete(command.row.key);
      item.role.original.delete(command.row.key);
      item.role.added.delete(command.row.key);
    }
    const parent = state.rowsByKey.get(command.row.parentKey);
    parent.children = parent.children.filter(key => key !== command.row.key);
    state.rows = state.rows.filter(row => row.key !== command.row.key);
    state.rowsByKey.delete(command.row.key);
    resetSelection();
  }
  function selectedFunctionParent() {
    let key;
    if (state.selectedRows.size === 1) key = [...state.selectedRows][0];
    else if (!state.selectedRows.size && state.selection && state.selection.r1 === state.selection.r2) key = state.visible[state.selection.r1]?.key;
    const row = state.rowsByKey.get(key);
    return row && ['RoleBtn','FuncBtn'].includes(row.tag) ? row : null;
  }
  let addContext = null;
  function nextPosition(parent, kind) {
    const positions = state.roles.flatMap(role => [...role.elements.get(parent.key).children].filter(el => el.tagName === kind).map(el => Number(el.getAttribute('pos'))).filter(Number.isSafeInteger));
    return Math.max(0, ...positions) + 1;
  }
  function openAddDialog() {
    const parent = state.rows.find(row => row.tag === 'User' && row.parentKey === state.rows[0]?.key);
    if (!parent) { announce('기준 파일에서 User 요소를 찾을 수 없습니다.', true); return; }
    const missing = state.roles.find(role => !role.elements.has(parent.key));
    if (missing) { announce(`${missing.name}에 해당 상위 요소가 없어 추가할 수 없습니다.`, true); return; }
    addContext = {kind:'RoleBtn', parent}; ui.addForm.reset(); ui.addError.hidden = true;
    ui.addTitle.textContent = '역할 버튼 추가';
    ui.addDescription.textContent = '모든 파일의 최상위에 같은 역할 버튼을 추가합니다.';
    ui.newPos.value = String(nextPosition(parent, 'RoleBtn'));
    ui.addDialog.showModal(); ui.newName.focus();
  }
  function createButton(kind, parent, attrs, selectNew = false) {
    if (state.saving) return '파일을 저장 중입니다.';
    const name = attrs.name, pos = attrs.pos;
    for (const role of state.roles) {
      if (!role.elements.has(parent.key)) return `${role.name}에 해당 상위 요소가 없어 추가할 수 없습니다.`;
      const siblings = [...role.elements.get(parent.key).children].filter(el => el.tagName === kind);
      if (siblings.some(el => el.getAttribute('name') === name)) return `${role.name}에 같은 이름의 버튼이 있습니다.`;
      if (siblings.some(el => Number(el.getAttribute('pos')) === Number(pos))) return `${role.name}에서 이미 사용 중인 위치입니다.`;
    }
    const key = parent.key + '/' + JSON.stringify([kind, name, 0]);
    if (state.rowsByKey.has(key)) return '기존 항목과 충돌하는 이름입니다. 파일을 저장하고 다시 불러온 뒤 시도하세요.';
    const row = {key, parentKey:parent.key, depth:parent.depth+1, label:name, tag:kind, path:[...parent.path,name], children:[]};
    const items = state.roles.map(role => {
      const element = role.doc.createElement(kind);
      for (const [attr,value] of Object.entries(attrs)) element.setAttribute(attr,value);
      return {role,element};
    });
    const command = {kind:'insert', row, items};
    insertElements(command); state.undo.push(command); state.redo = []; resetSelection();
    if (kind === 'FuncBtn') {
      state.selectedRows.add(parent.key);
      state.layoutSelectedKey = parent.key;
      state.layoutRoleKey = containingRole(parent)?.key;
      state.layoutParentKey = parent.key;
    }
    announce(`${name} 버튼을 ${items.length}개 파일에 추가했습니다.${kind === 'FuncBtn' ? ' 기본 cmdId는 0입니다. 필요한 값으로 수정하세요.' : ''}`); render();
    if (selectNew) selectFromLayout(row);
    return null;
  }
  function addDefaultButton(kind, parent, pos, selectNew = false) {
    const missing = state.roles.find(role => !role.elements.has(parent.key));
    if (missing) return `${missing.name}에 해당 상위 요소가 없어 추가할 수 없습니다.`;
    const siblings = state.roles.flatMap(role => [...role.elements.get(parent.key).children].filter(el => el.tagName === kind));
    const baseName = kind === 'RoleBtn' ? '새 역할 버튼' : '새 기능 버튼';
    let name = baseName, suffix = 2;
    while (siblings.some(el => el.getAttribute('name') === name) || state.rowsByKey.has(parent.key + '/' + JSON.stringify([kind, name, 0]))) name = `${baseName} ${suffix++}`;
    const attrs = {name, pos:pos ?? String(nextPosition(parent, kind)), visible:'X'};
    if (kind === 'FuncBtn') Object.assign(attrs, {cmdId:'0', popupBtn:'X', pwrCtl:'X', sliderBtn:'X', switchBtn:'X', pressed:'X', backBtn:'X', safeBtn:'X'});
    return createButton(kind, parent, attrs, selectNew);
  }
  ui.addRole.addEventListener('click', openAddDialog);
  ui.addFunction.addEventListener('click', () => {
    const parent = selectedFunctionParent();
    if (!parent) { announce('기능 버튼을 추가할 역할 버튼이나 기능 버튼을 하나 선택하세요.', true); return; }
    const error = addDefaultButton('FuncBtn', parent);
    if (error) announce(error, true);
  });
  ui.cancelAdd.addEventListener('click', () => ui.addDialog.close());
  ui.cancelAddBottom.addEventListener('click', () => ui.addDialog.close());
  ui.addForm.addEventListener('submit', e => {
    e.preventDefault();
    if (!addContext) return;
    const {kind, parent} = addContext, name = ui.newName.value.trim(), pos = ui.newPos.value;
    const error = message => { ui.addError.textContent = message; ui.addError.hidden = false; };
    if (!name) { error('버튼 이름을 입력하세요.'); return; }
    if (!Number.isSafeInteger(Number(pos)) || Number(pos) < 1) { error('위치는 1 이상의 정수여야 합니다.'); return; }
    const createError = createButton(kind, parent, {name, pos, visible:ui.newVisible.value});
    if (createError) { error(createError); return; }
    ui.addDialog.close(); addContext = null;
  });
  function targets() {
    const out = [];
    if (state.selection) {
      const s = state.selection;
      for (let r = Math.min(s.r1,s.r2); r <= Math.max(s.r1,s.r2); r++) for (let c = Math.min(s.c1,s.c2); c <= Math.max(s.c1,s.c2); c++) if (state.visible[r] && state.columns[c]) for (const role of columnRoles(state.columns[c])) out.push({key:state.visible[r].key, role, attr:state.columns[c].attr});
    } else for (const key of state.selectedRows) for (const role of state.roles) out.push({key,role,attr:attribute()});
    return out;
  }
  function copyRow() {
    if (state.selectedRows.size !== 1) return;
    const key = [...state.selectedRows][0];
    state.copied = {attr:attribute(), values:new Map(state.roles.filter(r => r.elements.has(key)).map(r => [r.name,r.elements.get(key).getAttribute(attribute())]))};
    announce(`${state.rowsByKey.get(key).label}의 ${attribute()} 값을 복사했습니다. 붙여넣을 행을 선택하세요.`); render();
  }
  function pasteRows() {
    if (!state.copied || state.copied.attr !== attribute() || !state.selectedRows.size) return;
    const changes = [];
    for (const key of state.selectedRows) for (const role of state.roles) if (state.copied.values.has(role.name)) changes.push({key,role,attr:attribute(),value:state.copied.values.get(role.name)});
    edit(changes);
  }
  ui.changedOnly.addEventListener('change', () => { state.selection = null; render(); });
  ui.attributesView.addEventListener('click', () => { state.showAttributes = !state.showAttributes; state.selection = null; render(); });
  ui.expand.addEventListener('click', () => { state.expanded = new Set(state.rows.map(r => r.key)); state.selection = null; render(); });
  ui.collapse.addEventListener('click', () => { state.expanded.clear(); state.selection = null; render(); });
  ui.body.addEventListener('click', e => {
    if (e.target.closest('.row-name-editor')) return;
    const toggle = e.target.closest('[data-toggle]');
    if (toggle) { const row = state.visible[+toggle.dataset.toggle]; state.expanded.has(row.key) ? state.expanded.delete(row.key) : state.expanded.add(row.key); state.selection = null; render(); return; }
    const cell = e.target.closest('[data-row]'); if (!cell) return;
    ui.grid.focus({preventScroll:true});
    const index = +cell.dataset.row, row = state.visible[index]; state.selection = null;
    if (e.shiftKey && state.anchorRow !== null) { state.selectedRows.clear(); for (let i = Math.min(state.anchorRow,index); i <= Math.max(state.anchorRow,index); i++) state.selectedRows.add(state.visible[i].key); }
    else if (e.ctrlKey || e.metaKey) { state.selectedRows.has(row.key) ? state.selectedRows.delete(row.key) : state.selectedRows.add(row.key); state.anchorRow = index; }
    else { state.selectedRows = new Set([row.key]); state.anchorRow = index; }
    refreshRowSelection();
    if (!e.ctrlKey && !e.metaKey && !e.shiftKey) {
      setLayoutSelection(row);
    }
  });
  ui.body.addEventListener('mousedown', e => {
    if (e.target.closest('.cell-editor')) return;
    const cell = e.target.closest('[data-r]'); if (!cell || e.button !== 0) return;
    e.preventDefault(); const key = state.visible[+cell.dataset.r]?.key, c = +cell.dataset.c;
    if (document.activeElement instanceof HTMLElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) document.activeElement.blur();
    const r = state.visible.findIndex(row => row.key === key); if (r < 0) return;
    ui.grid.focus({preventScroll:true});
    state.selection = {r1:r,r2:r,c1:c,c2:c}; state.selectedRows.clear(); state.dragging = true;
    state.focus = {key:state.visible[r].key, role:columnRoles(state.columns[c])[0]?.name}; refreshCellSelection();
    setLayoutSelection(state.visible[r]);
  });
  ui.body.addEventListener('mouseover', e => {
    const cell = e.target.closest('[data-r]'); if (!state.dragging || !cell || !state.selection) return;
    const r = +cell.dataset.r, c = +cell.dataset.c; if (r === state.selection.r2 && c === state.selection.c2) return;
    state.selection.r2 = r; state.selection.c2 = c; refreshCellSelection();
    setLayoutSelection(state.visible[r]);
  });
  document.addEventListener('mouseup', () => { state.dragging = false; });
  ui.body.addEventListener('dblclick', e => {
    const labelCell = e.target.closest('[data-row]');
    if (labelCell) {
      const row = state.visible[+labelCell.dataset.row];
      if (!row || !['RoleBtn', 'FuncBtn'].includes(row.tag) || labelCell.querySelector('input')) return;
      const input = document.createElement('input');
      input.className = 'row-name-editor'; input.value = row.label;
      input.setAttribute('aria-label', `${row.label} 이름`);
      input.title = '기준 파일과 역할 파일의 이름을 함께 변경합니다';
      labelCell.textContent = ''; labelCell.appendChild(input); input.focus(); input.select();
      announce('이름은 기준 파일과 해당 역할 파일에 함께 적용됩니다. 연결 속성은 자동으로 바뀌지 않습니다.');
      let finished = false;
      const finish = (commit, refocus = false) => {
        if (finished) return;
        const name = input.value;
        if (commit && name !== row.label) {
          finished = true;
          const error = renameRow(row, name);
          if (error) { finished = false; announce(error, true); if (!refocus) { finished = true; render(); } return; }
        } else { finished = true; render(); }
        if (refocus) ui.grid.focus({preventScroll:true});
      };
      input.addEventListener('keydown', event => {
        if (event.key === 'Enter') { event.preventDefault(); finish(true, true); }
        if (event.key === 'Escape') { event.preventDefault(); finish(false, true); }
      });
      input.addEventListener('blur', () => finish(true));
      return;
    }
    const cell = e.target.closest('[data-r][data-c]');
    if (!cell || cell.classList.contains('missing') || cell.querySelector('input')) return;
    const row = state.visible[+cell.dataset.r], column = state.columns[+cell.dataset.c];
    if (!row || !column || !columnRoles(column).some(role => role.elements.has(row.key))) return;
    const before = columnValue(column, row);
    const input = document.createElement('input');
    input.className = 'cell-editor'; input.value = before === mixedValue ? '' : before ?? '';
    if (before === mixedValue) input.placeholder = '값 다름';
    input.setAttribute('aria-label', `${row.label} ${column.role?.name || '공통'} ${column.attr}`);
    cell.textContent = ''; cell.appendChild(input); input.focus(); input.select();
    let finished = false;
    const finish = (commit, refocus = false) => {
      if (finished) return; finished = true;
      if (commit && input.value !== (before === mixedValue ? '' : before ?? '')) edit(columnRoles(column).map(role => ({role,key:row.key,attr:column.attr,value:input.value})));
      else render();
      if (refocus) ui.grid.focus({preventScroll:true});
    };
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter') { event.preventDefault(); finish(true, true); }
      if (event.key === 'Escape') { event.preventDefault(); finish(false, true); }
    });
    input.addEventListener('blur', () => finish(true));
  });
  ui.apply.addEventListener('click', () => edit(targets().map(t => ({...t,value:ui.bulkValue.value}))));
  ui.remove.addEventListener('click', () => edit(targets().map(t => ({...t,value:null}))));
  ui.copy.addEventListener('click', copyRow); ui.paste.addEventListener('click', pasteRows);
  ui.undo.addEventListener('click', undo); ui.redo.addEventListener('click', redo);
  ui.grid.addEventListener('keydown', e => {
    if (e.target !== ui.grid || e.ctrlKey || e.metaKey || e.altKey) return;
    const directions = {ArrowUp:[-1,0], ArrowDown:[1,0], ArrowLeft:[0,-1], ArrowRight:[0,1]};
    const direction = directions[e.key];
    if (!direction || !state.visible.length || !state.columns.length) return;
    e.preventDefault();
    if (!state.selection) {
      const selectedKey = state.selectedRows.values().next().value;
      const selectedIndex = state.visible.findIndex(row => row.key === selectedKey);
      const r = Math.max(0, selectedIndex);
      state.selection = {r1:r,r2:r,c1:0,c2:0};
    } else {
      const s = state.selection;
      const r = Math.max(0, Math.min(state.visible.length-1, s.r2 + direction[0]));
      const c = Math.max(0, Math.min(state.columns.length-1, s.c2 + direction[1]));
      state.selection = e.shiftKey ? {...s,r2:r,c2:c} : {r1:r,r2:r,c1:c,c2:c};
    }
    state.selectedRows.clear();
    const {r2,c2} = state.selection;
    state.focus = {key:state.visible[r2].key, role:columnRoles(state.columns[c2])[0]?.name};
    refreshCellSelection();
    setLayoutSelection(state.visible[r2]);
    revealCell(r2,c2);
  });
  document.addEventListener('keydown', e => {
    if ($('editorView').hidden) return;
    if (!(e.ctrlKey || e.metaKey) || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    const k = e.key.toLowerCase();
    if (k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    if (k === 'y') { e.preventDefault(); redo(); }
    if (e.shiftKey && k === 'c' && state.selectedRows.size === 1) { e.preventDefault(); copyRow(); }
    if (e.shiftKey && k === 'v' && state.copied && state.selectedRows.size) { e.preventDefault(); pasteRows(); }
  });
  const gridClipboardType = 'application/x-xml-editor-cells';
  const namesClipboardType = 'application/x-xml-editor-names';
  document.addEventListener('copy', e => {
    if ($('editorView').hidden) return;
    if (!e.clipboardData || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    if (!state.selection) {
      const rows = selectedNameRows();
      if (!rows.length) return;
      e.preventDefault();
      if (rows.some(row => !['RoleBtn','FuncBtn'].includes(row.tag))) { announce('역할 버튼과 기능 버튼의 이름만 복사할 수 있습니다.', true); return; }
      const names = rows.map(row => row.label);
      e.clipboardData.setData('text/plain', names.map(name => /["\t\r\n]/.test(name) ? '"' + name.replace(/"/g, '""') + '"' : name).join('\r\n'));
      try { e.clipboardData.setData(namesClipboardType, JSON.stringify(names)); } catch { /* Plain text remains available. */ }
      announce(`${names.length}개 버튼 이름을 화면 순서대로 복사했습니다.`);
      return;
    }
    const s = state.selection, values = [];
    for (let r = Math.min(s.r1,s.r2); r <= Math.max(s.r1,s.r2); r++) {
      const line = [];
      for (let c = Math.min(s.c1,s.c2); c <= Math.max(s.c1,s.c2); c++) {
        const row = state.visible[r], column = state.columns[c];
        const value = row && column ? columnValue(column, row) : undefined;
        line.push(value === undefined || value === mixedValue ? {missing:true} : {value});
      }
      values.push(line);
    }
    const text = values.map(line => line.map(cell => cell.missing || cell.value === null ? '' : cell.value.replace(/[\t\r\n]/g, ' ')).join('\t')).join('\r\n');
    e.clipboardData.setData('text/plain', text);
    try { e.clipboardData.setData(gridClipboardType, JSON.stringify(values)); } catch { /* Plain text remains available. */ }
    e.preventDefault(); announce(`${values.length}개 행의 셀을 복사했습니다.`);
  });
  document.addEventListener('paste', e => {
    if ($('editorView').hidden) return;
    if (!e.clipboardData || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    if (state.loading || state.saving) { e.preventDefault(); return; }
    if (!state.selection) {
      if (!selectedNameRows().length) return;
      let names;
      try {
        const parsed = JSON.parse(e.clipboardData.getData(namesClipboardType));
        if (Array.isArray(parsed) && parsed.every(name => typeof name === 'string')) names = parsed;
      } catch { /* Accept a one-column list from Excel or a text editor. */ }
      if (!names) {
        if (!e.clipboardData.types.includes('text/plain')) return;
        try { names = parseNameColumn(e.clipboardData.getData('text/plain')); }
        catch (error) { e.preventDefault(); announce(error.message, true); return; }
      }
      e.preventDefault(); pasteNames(names); return;
    }
    let values;
    try {
      const raw = e.clipboardData.getData(gridClipboardType);
      const parsed = raw && JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.every(line => Array.isArray(line) && line.every(cell => cell && (cell.missing === true || cell.value === null || typeof cell.value === 'string')))) values = parsed;
    } catch { /* Read the plain-text clipboard instead. */ }
    if (!values) {
      const text = e.clipboardData.getData('text/plain');
      if (!text && !e.clipboardData.types.includes('text/plain')) return;
      const lines = text.replace(/\r\n?/g, '\n').split('\n');
      if (lines.length > 1 && lines.at(-1) === '') lines.pop();
      values = lines.map(line => line.split('\t').map(value => ({value})));
    }
    if (!values.length || !values[0].length) return;
    e.preventDefault();
    const s = state.selection, startRow = Math.min(s.r1,s.r2), startCol = Math.min(s.c1,s.c2);
    const scalar = values.length === 1 && values[0].length === 1;
    const height = scalar ? Math.abs(s.r2-s.r1)+1 : values.length;
    const width = scalar ? Math.abs(s.c2-s.c1)+1 : Math.max(...values.map(line => line.length));
    const changes = [];
    for (let r = 0; r < height; r++) for (let c = 0; c < width; c++) {
      const row = state.visible[startRow+r], column = state.columns[startCol+c], cell = scalar ? values[0][0] : values[r]?.[c];
      if (row && column && cell && !cell.missing) for (const role of columnRoles(column)) changes.push({key:row.key,role,attr:column.attr,value:cell.value});
    }
    edit(changes);
  });
  ui.download.addEventListener('click', async () => {
    if (state.loading || state.saving) return;
    if (document.activeElement?.matches('.cell-editor, .row-name-editor, .layout-editor')) document.activeElement.blur();
    const roles = state.roles.filter(role => role.added.size > 0 || role.deleted.size > 0 || [...role.elements].some(([key,el]) => {
      const before = role.original.get(key);
      return [...new Set([...before.keys(), ...[...el.attributes].map(a => a.name)])].some(a => el.getAttribute(a) !== (before.get(a) ?? null));
    }));
    if (!roles.length && !state.reloadPending) return;
    for (const role of roles) {
      const issues = targetPathIssues(role);
      if (issues.length) { announce(issues[0] + ' targetPath를 수정하거나 지운 뒤 저장하세요.', true); return; }
    }
    state.saving = true; state.dragging = false;
    announce(roles.length ? `${roles.length}개 변경 파일을 원본에 저장 중입니다…` : '원본 XML을 다시 불러오는 중입니다…'); render();
    try {
      if (!roles.length) {
        try { await reloadLocalFiles(); announce('원본 XML을 다시 불러왔습니다.'); }
        catch (error) { announce(`다시 불러오기 실패: ${error.message} 현재 화면을 유지합니다. 파일 다시 불러오기를 눌러 재시도하세요.`, true); }
        return;
      }
      // Register files with a restarted server without replacing unsaved documents.
      const entries = await fetchLocalEntries();
      const currentFiles = new Map(entries.map(file => [file.name, file]));
      for (const role of roles) {
        const current = currentFiles.get(role.name);
        if (!current) throw new Error(`${role.name}: 원본 파일을 찾을 수 없습니다.`);
        if (!/^[a-f0-9]{64}$/.test(current.version || '')) throw new Error('이전 서버가 실행 중입니다. 서버 창을 닫고 시작.bat을 한 번 다시 실행한 뒤, 이 화면에서 변경 파일 저장을 다시 누르세요. 새로고침은 필요하지 않습니다.');
        if (!role.version) {
          if (!role.sourceData || role.sourceData !== current.data) throw new Error(`${role.name}: 불러온 뒤 원본이 변경되어 저장을 중단했습니다. 원본을 확인하세요.`);
          role.version = current.version;
        }
      }
      const files = roles.map(role => ({
        name:role.name, version:role.version,
        content:serializeFile(role)
      }));
      const response = await fetch('/api/save', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({files})});
      const result = (await response.json().catch(() => null)) || {};
      const saved = new Map((Array.isArray(result.saved) ? result.saved : []).filter(file => typeof file?.name === 'string' && /^[a-f0-9]{64}$/.test(file.version)).map(file => [file.name, file.version]));
      let count = 0;
      for (const role of roles) {
        if (!saved.has(role.name)) continue;
        role.version = saved.get(role.name);
        role.original = new Map([...role.elements].map(([key, el]) => [key, new Map([...el.attributes].map(a => [a.name, a.value]))]));
        role.added.clear(); role.deleted.clear(); count++;
      }
      if (count) { state.undo = []; state.redo = []; }
      if (!response.ok || count !== files.length) {
        const reason = result.error || (response.status === 404 || response.status === 405 ? '서버 창을 닫고 시작.bat을 한 번 다시 실행한 뒤, 이 화면에서 저장을 다시 누르세요. 새로고침은 필요하지 않습니다.' : '서버의 저장 결과를 확인할 수 없습니다.');
        announce(`${count ? `${count}개 파일 저장 완료. ` : ''}저장 실패: ${reason} 저장되지 않은 변경 사항은 화면에 유지됩니다.`, true);
      } else {
        state.reloadPending = true;
        announce(`${count}개 파일 저장 완료. 원본 XML을 다시 불러오는 중입니다…`);
        try {
          await reloadLocalFiles();
          announce(`${count}개 파일을 원본에 저장하고 자동으로 다시 불러왔습니다.${result.backupDirectory ? ` 이전 파일 백업: ${result.backupDirectory}` : ''}`);
        } catch (error) {
          announce(`${count}개 파일은 원본에 저장되었습니다. 자동 다시 불러오기 실패: ${error.message} 현재 화면을 유지합니다. 파일 다시 불러오기를 눌러 재시도하세요.`, true);
        }
      }
    } catch (error) {
      announce(`저장을 완료하지 못했습니다: ${error.message} 변경 사항은 화면에 유지됩니다. 연결을 확인한 뒤 이 화면에서 다시 저장하세요.`, true);
    } finally {
      state.saving = false; render();
    }
  });
  function captureWorkspaceView() {
    const template = state.roles.find(role => role.isTemplate);
    const currentKeys = template ? new Map([...indexDocument(template.doc).elements].map(([key, element]) => [element, key])) : new Map();
    // Renames change XML paths on reload, while the current editor keeps its old keys.
    const keyOf = key => currentKeys.get(template?.elements.get(key));
    const scroller = $('tableWrap');
    return {
      expanded:[...state.expanded].map(keyOf), selectedRows:[...state.selectedRows].map(keyOf),
      layoutRoleKey:keyOf(state.layoutRoleKey), layoutParentKey:keyOf(state.layoutParentKey), layoutSelectedKey:keyOf(state.layoutSelectedKey),
      focus:state.focus ? {...state.focus, key:keyOf(state.focus.key)} : null,
      selection:state.selection ? {...state.selection, first:keyOf(state.visible[state.selection.r1]?.key), last:keyOf(state.visible[state.selection.r2]?.key)} : null,
      scrollTop:scroller.scrollTop, scrollLeft:scroller.scrollLeft
    };
  }
  async function reloadLocalFiles(preserveView = true) {
    const view = preserveView ? captureWorkspaceView() : null;
    const required = new Set(preserveView ? state.roles.map(role => role.name) : []);
    const entries = await fetchLocalEntries();
    const files = entries.filter(file => !['userskp.xml','service.xml'].includes(file.name.toLowerCase())).map(localFile);
    for (const name of required) if (!files.some(file => file.name === name)) throw new Error(`${name}: 원본 파일을 찾을 수 없습니다.`);
    if (new Set(files.map(file => file.name)).size !== files.length) throw new Error('파일 목록에 중복된 이름이 있습니다.');
    const templateFile = files.find(file => file.name.toLowerCase() === 'template.xml');
    if (!templateFile) throw new Error('현재 폴더에 template.xml이 없습니다.');
    const template = await readFile(templateFile), editableTemplate = await readFile(templateFile);
    editableTemplate.isTemplate = true;
    const roles = [editableTemplate];
    for (const file of files) {
      if (file === templateFile) continue;
      try {
        const parsed = await readFile(file);
        const isRole = parsed.doc.documentElement.tagName === 'Service' && [...parsed.doc.documentElement.children].some(el => el.tagName === 'User');
        if (isRole) roles.push(parsed);
        else if (required.has(file.name)) throw new Error(`${file.name}: 역할 XML 구조가 변경되었습니다.`);
      } catch (error) { if (required.has(file.name)) throw error; }
    }
    // Swap the workspace only after every required file has parsed successfully.
    state.template = template; state.roles = roles; state.rows = template.rows;
    state.rowsByKey = new Map(state.rows.map(row => [row.key, row]));
    const root = template.doc.documentElement;
    state.startDepth = root.tagName === 'Service' && root.children.length === 1 && root.firstElementChild.tagName === 'User' ? 2 : 0;
    const existing = key => state.rowsByKey.has(key);
    state.expanded = new Set([...(view?.expanded || []).filter(existing), ...state.rows.filter(row => row.depth < state.startDepth).map(row => row.key)]);
    state.undo = []; state.redo = []; state.copied = null; resetSelection();
    state.selectedRows = new Set((view?.selectedRows || []).filter(existing));
    for (const name of ['layoutRoleKey', 'layoutParentKey', 'layoutSelectedKey']) state[name] = existing(view?.[name]) ? view[name] : undefined;
    if (view?.focus && existing(view.focus.key)) state.focus = view.focus;
    if (view?.selection) {
      const visible = visibleRows(), previous = view.selection;
      const r1 = visible.findIndex(row => row.key === previous.first), r2 = visible.findIndex(row => row.key === previous.last);
      const columnCount = roles.length + (state.showAttributes ? expandedAttributes.length - 1 : 0);
      if (r1 >= 0 && r2 >= 0) state.selection = {r1,r2,c1:Math.min(previous.c1,columnCount-1),c2:Math.min(previous.c2,columnCount-1)};
    }
    state.reloadPending = false;
    render();
    if (view) { $('tableWrap').scrollTop = view.scrollTop; $('tableWrap').scrollLeft = view.scrollLeft; }
  }
  async function loadLocalFiles() {
    if (location.protocol === 'file:') { state.loading = false; announce('자동으로 파일을 읽으려면 시작.bat을 실행하세요.', true); render(); return; }
    try {
      await reloadLocalFiles(false);
      announce(`현재 폴더에서 기준 파일과 역할 XML ${state.roles.length - 1}개를 불러왔습니다.`);
    } catch (error) { announce(`자동 불러오기 실패: ${error.message}`, true); }
    finally { state.loading = false; render(); }
  }
  state.rowsByKey = new Map(); render(); loadLocalFiles();

  // Mount the packaged page on first use. Keep both screens alive while switching
  // so their selection, undo history and unsaved XML stay in this browser tab.
  const editor = $('editorView'), open = $('openUserSkp'), title = document.title;
  let pending, view, scrollY = 0, navigation = 0;
  async function mountGlance() {
    const response = await fetch('/output/xml-glance.html',{cache:'no-store',redirect:'error'});
    if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) {
      throw Error('UserSKP 편집 화면을 불러오지 못했습니다.');
    }
    const page = new DOMParser().parseFromString(await response.text(),'text/html');
    const screen = page.getElementById('userSkpView'), controller = page.getElementById('glance-controller');
    if (!screen || !controller || controller.src) throw Error('UserSKP 편집 화면 파일을 확인하세요.');
    const pane = document.importNode(screen,true);
    // Mount only the controller from our fixed application page, never XML content.
    const script = document.createElement('script');
    script.textContent = controller.textContent;
    document.body.append(pane,script);
    script.remove();
    if (!pane.openWorkspace) {
      pane.remove();
      throw Error('UserSKP 편집기를 시작하지 못했습니다.');
    }
    pane.addEventListener('return-to-editor',returnToEditor);
    return pane;
  }
  function returnToEditor() {
    if (history.state?.fromEditor) history.back();
    else {
      history.replaceState(null,'',location.pathname + location.search);
      showScreen();
    }
  }
  async function showScreen() {
    const ticket = ++navigation;
    const serviceView = location.hash === '#userskp/service';
    if (!serviceView && location.hash !== '#userskp') {
      if (!editor.hidden) return;
      view.closeWorkspace();
      editor.hidden = false;
      document.title = title;
      open.focus({preventScroll:true});
      window.scrollTo(0,scrollY);
      return;
    }
    if (!view) {
      open.disabled = true;
      try {
        pending ||= mountGlance();
        view = await pending;
      } catch (error) {
        pending = null;
        if (ticket === navigation) {
          history.replaceState(null,'',location.pathname + location.search);
          announce(error.message,true);
        }
        return;
      } finally { open.disabled = false; }
    }
    if (ticket !== navigation) return;
    if (!editor.hidden) scrollY = window.scrollY;
    editor.hidden = true;
    view.openWorkspace(serviceView);
  }
  open.addEventListener('click', () => {
    history.pushState({fromEditor:true}, '', '#userskp');
    showScreen();
  });
  window.addEventListener('hashchange', showScreen);
  showScreen();

})();

(() => {
  'use strict';
  if (!globalThis.document?.currentScript) return;
  const container = document.querySelector('.editor-split');
  if (!container) return;
  const splitter = document.getElementById('workspaceSplitter');
  const workspace = document.getElementById('xmlWorkspace');
  const stacked = window.matchMedia('(max-width:1050px)');
  const storageKey = 'xml-editor.workspace-split-ratio';
  let ratio = 0.5, drag = null;
  try {
    const stored = localStorage.getItem(storageKey);
    const value = Number(stored);
    if (stored !== null && stored.trim() && Number.isFinite(value) && value >= 0 && value <= 1) ratio = value;
  } catch { /* Resizing still works when browser storage is unavailable. */ }
  function limits() {
    if (stacked.matches) return null;
    const rect = container.getBoundingClientRect();
    const available = rect.width - splitter.getBoundingClientRect().width;
    if (available <= 0) return null;
    const style = getComputedStyle(container);
    return {left:rect.left, available,
      minimum:parseFloat(style.getPropertyValue('--editor-min-width')),
      maximum:available - parseFloat(style.getPropertyValue('--panel-min-width'))};
  }
  const clamp = (value, range) => Math.max(range.minimum, Math.min(value, range.maximum));
  function applyRatio() {
    const range = limits();
    if (!range) return;
    const width = clamp(range.available * ratio, range);
    container.style.setProperty('--editor-width', `${width}px`);
    const percent = Math.round(width / range.available * 100);
    splitter.setAttribute('aria-valuemin', String(Math.floor(range.minimum / range.available * 100)));
    splitter.setAttribute('aria-valuemax', String(Math.ceil(range.maximum / range.available * 100)));
    splitter.setAttribute('aria-valuenow', String(percent));
    splitter.setAttribute('aria-valuetext', `XML 편집 ${percent}% · 소프트키판넬 ${100 - percent}%`);
  }
  function persist() {
    try { localStorage.setItem(storageKey, String(ratio)); } catch { /* Optional preference. */ }
  }
  function moveTo(width, range) {
    ratio = clamp(width, range) / range.available;
    applyRatio();
  }
  function finishDrag(commit = true) {
    if (!drag) return;
    const previous = drag; drag = null;
    if (!commit) { ratio = previous.ratio; applyRatio(); }
    else persist();
    document.body.classList.remove('splitter-dragging');
    if (splitter.hasPointerCapture(previous.id)) splitter.releasePointerCapture(previous.id);
  }
  splitter.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.isPrimary === false || drag || !limits()) return;
    event.preventDefault();
    splitter.focus({preventScroll:true});
    drag = {id:event.pointerId, offset:event.clientX - splitter.getBoundingClientRect().left, ratio};
    splitter.setPointerCapture(event.pointerId);
    document.body.classList.add('splitter-dragging');
  });
  splitter.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.id) return;
    const range = limits();
    if (range) moveTo(event.clientX - range.left - drag.offset, range);
  });
  splitter.addEventListener('pointerup', event => { if (drag?.id === event.pointerId) finishDrag(); });
  splitter.addEventListener('pointercancel', event => { if (drag?.id === event.pointerId) finishDrag(false); });
  splitter.addEventListener('lostpointercapture', () => finishDrag());
  splitter.addEventListener('dblclick', () => { finishDrag(); ratio = 0.5; applyRatio(); persist(); });
  splitter.addEventListener('keydown', event => {
    if (event.key === 'Escape' && drag) { event.preventDefault(); finishDrag(false); return; }
    const range = limits();
    if (!range || event.ctrlKey || event.metaKey || event.altKey) return;
    let width = workspace.getBoundingClientRect().width;
    const step = event.shiftKey ? 50 : 10;
    if (event.key === 'ArrowLeft') width -= step;
    else if (event.key === 'ArrowRight') width += step;
    else if (event.key === 'Home') width = range.minimum;
    else if (event.key === 'End') width = range.maximum;
    else return;
    event.preventDefault();
    moveTo(width, range); persist();
  });
  window.addEventListener('blur', () => finishDrag());
  window.addEventListener('resize', () => { finishDrag(); applyRatio(); });
  new ResizeObserver(applyRatio).observe(container);
  applyRatio();
})();
