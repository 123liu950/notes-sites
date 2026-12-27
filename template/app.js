'use strict';

/* __SITE_NAME__ — 笔记阅读界面（通用模板，sync_template.py 注入站名）
   数据契约见 README.md：
   - data/index.json          [{slug, title, meta:{duration,size,createdAt}}]
   - data/notes/<slug>.json   {slug, title, meta, html, headings:[{level,text,id}]}
   - data/search.json         [{slug, title, text}]（首次搜索时才加载）
   路由：#/<slug>，默认第一篇。 */

const SITE_NAME = '__SITE_NAME__';
const SITE_ID = '__SITE_ID__';
const $ = (id) => document.getElementById(id);

const els = {
  main: $('mainScroll'),
  title: $('noteTitle'),
  meta: $('noteMeta'),
  body: $('noteBody'),
  drawer: $('drawer'),
  drawerTitle: $('drawerTitle'),
  drawerCount: $('drawerCount'),
  docList: $('docList'),
  outlineList: $('outlineList'),
  floatingBar: $('floatingBar'),
  btnDoc: $('btnDocDrawer'),
  btnOutline: $('btnOutlineDrawer'),
  searchInput: $('searchInput'),
  searchResults: $('searchResults'),
  toast: $('toast'),
};

const state = {
  index: [],            // data/index.json
  currentSlug: null,
  headings: [],         // 当前笔记大纲
  drawerMode: null,     // null | 'doc' | 'outline'
  searchIndex: null,    // data/search.json（懒加载）
  searchLoading: null,
  searchActive: -1,     // 搜索结果键盘高亮下标
  loadSeq: 0,           // 防止快速切换时旧请求覆盖新内容
  currentMarkdown: '',  // 当前篇 Markdown 原文（编辑用）
};

/* ---------------- 工具 ---------------- */

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

async function fetchJson(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(url + ' -> HTTP ' + res.status);
  return res.json();
}

let toastTimer = null;
function toast(msg) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, 1800);
}

function slugFromHash() {
  const m = location.hash.match(/^#\/(.+)$/);
  return m ? decodeURIComponent(m[1]) : null;
}

function navigate(slug) {
  if (slugFromHash() === slug) {
    loadNote(slug);
  } else {
    location.hash = '#/' + encodeURIComponent(slug);
  }
}

/* ---------------- 文档目录 ---------------- */

function renderDocList() {
  els.docList.innerHTML = state.index.map((item) =>
    '<button type="button" class="doc-item' +
      (item.slug === state.currentSlug ? ' active' : '') +
      '" data-slug="' + escapeHtml(item.slug) + '">' +
      escapeHtml(item.title) +
    '</button>'
  ).join('');
}

els.docList.addEventListener('click', (e) => {
  const btn = e.target.closest('.doc-item');
  if (btn) navigate(btn.dataset.slug);
});

function markActiveDoc(scrollIntoView) {
  let activeEl = null;
  els.docList.querySelectorAll('.doc-item').forEach((el) => {
    const on = el.dataset.slug === state.currentSlug;
    el.classList.toggle('active', on);
    if (on) activeEl = el;
  });
  if (scrollIntoView && activeEl && state.drawerMode === 'doc') {
    activeEl.scrollIntoView({ block: 'nearest' });
  }
}

/* ---------------- 笔记目录（大纲） ---------------- */

function renderOutline() {
  if (!state.headings.length) {
    els.outlineList.innerHTML = '<div class="outline-empty">本篇暂无标题大纲</div>';
    return;
  }
  els.outlineList.innerHTML = state.headings.map((h) =>
    '<button type="button" class="outline-item level-' + (h.level || 2) +
      '" data-target="' + escapeHtml(h.id) + '">' +
      escapeHtml(h.text) +
    '</button>'
  ).join('');
}

els.outlineList.addEventListener('click', (e) => {
  const btn = e.target.closest('.outline-item');
  if (!btn) return;
  const target = document.getElementById(btn.dataset.target);
  if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  setActiveOutline(btn.dataset.target);
});

function setActiveOutline(id) {
  els.outlineList.querySelectorAll('.outline-item').forEach((el) => {
    el.classList.toggle('active', el.dataset.target === id);
  });
}

/* 滚动时高亮当前章节 */
let spyRaf = null;
els.main.addEventListener('scroll', () => {
  if (spyRaf) return;
  spyRaf = requestAnimationFrame(() => {
    spyRaf = null;
    if (!state.headings.length) return;
    const mainTop = els.main.getBoundingClientRect().top;
    let current = state.headings[0].id;
    for (const h of state.headings) {
      const el = document.getElementById(h.id);
      if (!el) continue;
      if (el.getBoundingClientRect().top - mainTop <= 90) current = h.id;
      else break;
    }
    setActiveOutline(current);
  });
});

/* ---------------- 抽屉（文档目录 / 笔记目录互斥） ---------------- */

function setDrawer(mode) {
  state.drawerMode = mode;
  const open = mode !== null;
  els.drawer.hidden = !open;
  updateFloatingBar();
  els.docList.hidden = mode !== 'doc';
  els.outlineList.hidden = mode !== 'outline';
  els.btnDoc.setAttribute('aria-pressed', String(mode === 'doc'));
  els.btnOutline.setAttribute('aria-pressed', String(mode === 'outline'));
  if (mode === 'doc') {
    els.drawerTitle.textContent = '文档目录';
    els.drawerCount.textContent = '共 ' + state.index.length + ' 篇';
    markActiveDoc(true);
  } else if (mode === 'outline') {
    els.drawerTitle.textContent = '笔记目录';
    els.drawerCount.textContent = state.headings.length
      ? '共 ' + state.headings.length + ' 节' : '';
  }
}


/* 滚动超过顶部按钮区后，左侧竖排浮动按钮出现；抽屉打开时隐藏 */
function updateFloatingBar() {
  els.floatingBar.hidden = state.drawerMode !== null || els.main.scrollTop < 240;
}
els.main.addEventListener('scroll', updateFloatingBar, { passive: true });

function toggleDrawer(mode) {
  setDrawer(state.drawerMode === mode ? null : mode);
}

els.btnDoc.addEventListener('click', () => toggleDrawer('doc'));
els.btnOutline.addEventListener('click', () => toggleDrawer('outline'));
$('floatDoc').addEventListener('click', () => setDrawer('doc'));
$('floatOutline').addEventListener('click', () => setDrawer('outline'));
$('floatEdit').addEventListener('click', () => $('btnEdit').click());
$('floatRedeploy').addEventListener('click', () => $('btnRedeploy').click());
$('drawerClose').addEventListener('click', () => setDrawer(null));

/* highlight:start — 零依赖语法高亮（运行时对代码块做，不改数据、不改原文）
   顺序扫描：注释/字符串先于关键字判定，字符串里的 #、注释里的引号不会误判。
   输出仅在原文外包 <span class="tok-*">，textContent 与原文逐字一致。 */

function escapeCodeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const HL_KEYWORDS = {
  python: new Set(('and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case').split(' ')),
  bash: new Set(('if then else elif fi for while until do done case esac function select in time coproc').split(' ')),
  sql: new Set(('SELECT FROM WHERE INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE DROP ALTER ADD PRIMARY KEY NOT NULL DEFAULT AS JOIN LEFT RIGHT INNER OUTER FULL ON GROUP BY ORDER HAVING LIMIT OFFSET UNION ALL DISTINCT AND OR IN IS LIKE BETWEEN EXISTS CASE WHEN THEN ELSE END INDEX VIEW CONSTRAINT REFERENCES UNIQUE CHECK RETURNING WITH RECURSIVE OVER PARTITION').split(' ')),
  powershell: new Set(('if else elseif foreach for while do switch function param return break continue try catch finally throw class enum using in begin process end filter workflow').split(' ')),
  mermaid: new Set(('graph flowchart sequenceDiagram classDiagram stateDiagram erDiagram gantt pie journey gitGraph mindmap timeline subgraph end participant actor note loop alt opt par and rect activate deactivate LR RL TB BT TD direction').split(' ')),
};
const HL_BUILTINS = {
  python: new Set(('print len range str int float bool list dict set tuple type isinstance issubclass super object open enumerate zip map filter sorted reversed min max sum abs round repr id hash iter next getattr setattr hasattr callable input format vars dir help Exception ValueError TypeError KeyError IndexError RuntimeError StopIteration NotImplementedError True False None Ellipsis NotImplemented').split(' ')),
  bash: new Set(('echo cd pwd ls mkdir rm cp mv cat grep sed awk curl wget tar chmod chown export source alias set unset shift exit return local declare readonly test printf read sleep touch head tail find xargs sort uniq wc env which python python3 pip pip3 node npm npx git docker kubectl ssh scp rsync systemctl service journalctl ps kill top df du free uname hostname whoami sudo apt apt-get yum brew make gcc java go cargo').split(' ')),
  sql: new Set(('INT INTEGER BIGINT SMALLINT VARCHAR CHAR TEXT BOOLEAN BOOL DATE TIMESTAMP DATETIME FLOAT DOUBLE DECIMAL NUMERIC SERIAL BIGSERIAL UUID JSON JSONB BLOB').split(' ')),
};
const HL_LANG_ALIAS = { py: 'python', python3: 'python', sh: 'bash', shell: 'bash', zsh: 'bash', ps1: 'powershell', ps: 'powershell', pwsh: 'powershell', dotenv: 'env' };

function highlightCode(source, langRaw) {
  const lang = HL_LANG_ALIAS[String(langRaw || '').toLowerCase()] || String(langRaw || '').toLowerCase();
  const known = ['python', 'bash', 'sql', 'powershell', 'mermaid', 'env', 'gitignore'];
  if (!source || !known.includes(lang)) return escapeCodeHtml(source);

  let out = '';
  let i = 0;
  let prev = ''; // 上一个有意义 token 的文本（小写），用于 def/class 后命名判定
  const n = source.length;

  function emit(type, text) {
    out += type ? '<span class="tok-' + type + '">' + escapeCodeHtml(text) + '</span>'
                : escapeCodeHtml(text);
    if (text.trim()) prev = text.toLowerCase();
  }
  function matchAt(re) {
    const m = re.exec(source.slice(i));
    return m ? m[0] : null;
  }
  // 从 i 处的引号开始扫描字符串，返回结束下标（不含）；处理转义与三引号
  function scanQuoted(quote, allowEscape, doubleEscape) {
    let j = i + quote.length;
    while (j < n) {
      if (allowEscape && source[j] === '\\') { j += 2; continue; }
      if (source.startsWith(quote, j)) {
        if (doubleEscape && source[j + quote.length] === quote) { j += quote.length * 2; continue; }
        return j + quote.length;
      }
      if (quote.length === 1 && source[j] === '\n') return j; // 未闭合，到行尾为止
      j++;
    }
    return n;
  }

  while (i < n) {
    const ch = source[i];
    let m;

    // 空白
    if ((m = matchAt(/^[ \t\r\n]+/))) { emit(null, m); i += m.length; continue; }

    // 注释（先于字符串/关键字）
    if (lang === 'powershell' && source.startsWith('<#', i)) {
      const end = source.indexOf('#>', i + 2);
      const text = source.slice(i, end < 0 ? n : end + 2);
      emit('com', text); i += text.length; continue;
    }
    if (lang === 'sql' && source.startsWith('/*', i)) {
      const end = source.indexOf('*/', i + 2);
      const text = source.slice(i, end < 0 ? n : end + 2);
      emit('com', text); i += text.length; continue;
    }
    if (lang === 'sql' && source.startsWith('--', i) && /[\s]/.test(source[i + 2] || ' ')) {
      m = matchAt(/^--[^\n]*/); emit('com', m); i += m.length; continue;
    }
    if (lang === 'mermaid' && source.startsWith('%%', i)) {
      m = matchAt(/^%%[^\n]*/); emit('com', m); i += m.length; continue;
    }
    if (ch === '#' && ['python', 'powershell', 'env', 'gitignore'].includes(lang)) {
      m = matchAt(/^#[^\n]*/); emit('com', m); i += m.length; continue;
    }
    if (ch === '#' && lang === 'bash' && (i === 0 || /[\s;|&()]/.test(source[i - 1]))) {
      m = matchAt(/^#[^\n]*/); emit('com', m); i += m.length; continue;
    }

    // 字符串（Python 带 r/b/f/u 前缀与三引号）
    if (lang === 'python' && (m = matchAt(/^([rRbBfFuU]{0,3})('''|"""|'|")/))) {
      const prefix = m.slice(0, m.length - (m.endsWith("'''") || m.endsWith('"""') ? 3 : 1));
      const quote = m.slice(prefix.length);
      i += prefix.length;
      const end = scanQuoted(quote, !/[rR]/.test(prefix), false);
      emit('str', prefix + source.slice(i, end)); i = end; continue;
    }
    if (ch === "'" || ch === '"' || (lang === 'sql' && ch === '`')) {
      const isSingle = ch === "'";
      const end = scanQuoted(ch,
        lang === 'bash' || lang === 'powershell' ? !isSingle : lang !== 'sql',
        (lang === 'sql' || lang === 'powershell') && isSingle);
      emit('str', source.slice(i, end)); i = end; continue;
    }

    // Python 装饰器 @name.attr
    if (lang === 'python' && ch === '@' && (m = matchAt(/^@[\w]+(?:\.[\w]+)*/))) {
      emit('deco', m); i += m.length; continue;
    }

    // 变量 $VAR / ${VAR} / $1（bash、powershell、env）
    if (ch === '$' && ['bash', 'powershell', 'env'].includes(lang) &&
        (m = matchAt(/^\$\{[^}]*\}/) || matchAt(/^\$[\w:]+/) || matchAt(/^\$[@#?*!$-]/))) {
      emit('var', m); i += m.length; continue;
    }

    // PowerShell 参数 -Name（仅跟在命令/标识符之后，避免误伤减法）
    if (lang === 'powershell' && ch === '-' && /[a-z]/.test(prev) &&
        (m = matchAt(/^-[A-Za-z][\w-]*/))) {
      emit('prop', m); i += m.length; continue;
    }

    // 数字
    if (/[0-9]/.test(ch) &&
        (m = matchAt(/^0[xX][0-9a-fA-F_]+/) || matchAt(/^\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?/))) {
      emit('num', m); i += m.length; continue;
    }

    // 标识符 / 关键字
    const identRe = ['bash', 'powershell', 'mermaid'].includes(lang)
      ? /^[^\W\d][\w-]*/u : /^[^\W\d]\w*/u;
    if ((m = matchAt(identRe))) {
      const word = m;
      const lower = word.toLowerCase();
      const after = source.slice(i + word.length);
      const nextNonSpace = (after.match(/^\s*(\S)/) || [])[1] || '';
      let type = null;
      if (lang === 'env') {
        if (/^\s*=/.test(after)) type = 'prop';
      } else if (lang === 'gitignore') {
        type = null;
      } else if (lang === 'python') {
        if (prev === 'def') type = 'fn';
        else if (prev === 'class') type = 'type';
        else if (HL_KEYWORDS.python.has(word)) type = 'kw';
        else if (word === 'self' || word === 'cls') type = 'var';
        else if (HL_BUILTINS.python.has(word)) type = 'builtin';
        else if (nextNonSpace === '(') type = 'fn';
        else if (/^[A-Z]/.test(word)) type = 'type';
      } else if (lang === 'bash') {
        if (HL_KEYWORDS.bash.has(word)) type = 'kw';
        else if (/^\s*=/.test(after) && !after.startsWith('==')) type = 'var';
        else if (HL_BUILTINS.bash.has(word)) type = 'builtin';
        else if (nextNonSpace === '(') type = 'fn';
      } else if (lang === 'sql') {
        if (HL_KEYWORDS.sql.has(word.toUpperCase())) type = 'kw';
        else if (HL_BUILTINS.sql.has(word.toUpperCase())) type = 'type';
        else if (nextNonSpace === '(') type = 'fn';
      } else if (lang === 'powershell') {
        if (HL_KEYWORDS.powershell.has(lower)) type = 'kw';
        else if (/^[A-Z][a-z]+-[A-Z]/.test(word)) type = 'fn'; // Verb-Noun cmdlet
        else if (nextNonSpace === '(') type = 'fn';
      } else if (lang === 'mermaid') {
        if (HL_KEYWORDS.mermaid.has(word)) type = 'kw';
        else if (/^[A-Z]/.test(word)) type = 'type';
      }
      emit(type, word); i += word.length; continue;
    }

    // 其余单字符（运算符/标点）原样输出
    emit(null, ch); i += 1;
  }
  return out;
}
/* highlight:end */

/* ---------------- 代码块：折叠 + 复制 ----------------
   数据里只需裸 <pre><code class="language-python">…</code></pre>，
   这里自动包装出语言标识、折叠与复制按钮。 */

const CHEV = '<svg class="chev" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 9 6 6 6-6"/></svg>';
const COPY_ICON = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';

function enhanceCodeBlocks(root) {
  root.querySelectorAll('pre').forEach((pre) => {
    if (pre.parentElement && pre.parentElement.classList.contains('code-block')) return;
    const code = pre.querySelector('code');
    let lang = '';
    if (code) {
      const m = (code.className || '').match(/language-([\w+-]+)/);
      if (m) lang = m[1];
    }
    // 先保存原文再高亮：复制永远用原文，高亮只包 span 不改文本
    const originalText = code ? code.textContent : pre.textContent;
    if (code && lang) code.innerHTML = highlightCode(originalText, lang);
    const wrap = document.createElement('div');
    wrap.className = 'code-block';
    const head = document.createElement('div');
    head.className = 'code-head';
    head.innerHTML =
      '<span class="code-lang">' + escapeHtml(lang || 'code') + '</span>' +
      '<button type="button" class="code-tool-btn code-copy">' + COPY_ICON + '复制</button>' +
      '<button type="button" class="code-tool-btn code-fold" aria-expanded="true">' + CHEV + '折叠</button>';
    pre.parentNode.insertBefore(wrap, pre);
    wrap.appendChild(head);
    wrap.appendChild(pre);

    head.querySelector('.code-fold').addEventListener('click', (e) => {
      const collapsed = wrap.classList.toggle('collapsed');
      const btn = e.currentTarget;
      btn.setAttribute('aria-expanded', String(!collapsed));
      btn.innerHTML = CHEV + (collapsed ? '展开' : '折叠');
    });
    head.querySelector('.code-copy').addEventListener('click', async () => {
      const text = originalText;
      try {
        await navigator.clipboard.writeText(text);
        toast('代码已复制');
      } catch (err) {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); toast('代码已复制'); }
        catch (e2) { toast('复制失败，请手动选择'); }
        ta.remove();
      }
    });
  });
}

/* ---------------- 笔记加载与渲染 ---------------- */

function renderMeta(meta) {
  if (!meta) { els.meta.innerHTML = ''; return; }
  const parts = [];
  if (meta.duration) parts.push('<span class="meta-item">时长 <b>' + escapeHtml(meta.duration) + '</b></span>');
  if (meta.size) parts.push('<span class="meta-item">大小 <b>' + escapeHtml(meta.size) + '</b></span>');
  if (meta.createdAt) parts.push('<span class="meta-item">创建时间 <b>' + escapeHtml(meta.createdAt) + '</b></span>');
  els.meta.innerHTML = parts.join('');
}

async function loadNote(slug) {
  const seq = ++state.loadSeq;
  state.currentSlug = slug;
  markActiveDoc(true);
  els.body.innerHTML = '<p class="loading">正在加载笔记…</p>';
  try {
    const note = await fetchJson('data/notes/' + encodeURIComponent(slug) + '.json');
    if (seq !== state.loadSeq) return; // 已切换到别的篇目
    els.title.textContent = note.title || slug;
    document.title = (note.title || slug) + ' · ' + SITE_NAME;
    state.currentMarkdown = typeof note.markdown === 'string' ? note.markdown : '';
    renderMeta(note.meta);
    els.body.innerHTML = note.html || '<p class="loading">本篇笔记为空。</p>';
    enhanceCodeBlocks(els.body);

    state.headings = Array.isArray(note.headings) && note.headings.length
      ? note.headings
      : Array.from(els.body.querySelectorAll('h1[id],h2[id],h3[id],h4[id],h5[id],h6[id]'))
          .map((h) => ({ level: Number(h.tagName[1]), text: h.textContent.trim(), id: h.id }));
    renderOutline();
    if (state.drawerMode === 'outline') setDrawer('outline'); // 刷新计数
    if (state.headings.length) setActiveOutline(state.headings[0].id);
    els.main.scrollTop = 0;
  } catch (err) {
    if (seq !== state.loadSeq) return;
    els.title.textContent = '加载失败';
    renderMeta(null);
    els.body.innerHTML = '<p class="load-error">笔记加载失败（' +
      escapeHtml(err.message) + '）。请确认 data/notes/' +
      escapeHtml(slug) + '.json 存在，且页面是通过 http(s) 打开的（本地预览见 README）。</p>';
    state.headings = [];
    renderOutline();
  }
}

function route() {
  const slug = slugFromHash();
  if (slug) {
    if (slug !== state.currentSlug) loadNote(slug);
  } else if (state.index.length) {
    history.replaceState(null, '', '#/' + encodeURIComponent(state.index[0].slug));
    loadNote(state.index[0].slug);
  }
}

window.addEventListener('hashchange', route);

/* ---------------- 搜索（标题 + 正文，索引懒加载） ---------------- */

function ensureSearchIndex() {
  if (state.searchIndex) return Promise.resolve(state.searchIndex);
  if (!state.searchLoading) {
    state.searchLoading = fetchJson('data/search.json')
      .then((data) => { state.searchIndex = Array.isArray(data) ? data : []; return state.searchIndex; })
      .catch((err) => { state.searchLoading = null; throw err; });
  }
  return state.searchLoading;
}

function highlight(text, query) {
  const i = text.toLowerCase().indexOf(query.toLowerCase());
  if (i < 0) return escapeHtml(text);
  return escapeHtml(text.slice(0, i)) + '<mark>' +
    escapeHtml(text.slice(i, i + query.length)) + '</mark>' +
    escapeHtml(text.slice(i + query.length));
}

function snippetAround(text, query) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  const i = flat.toLowerCase().indexOf(query.toLowerCase());
  if (i < 0) return flat.slice(0, 90);
  const start = Math.max(0, i - 32);
  const end = Math.min(flat.length, i + query.length + 58);
  return (start > 0 ? '…' : '') + flat.slice(start, end) + (end < flat.length ? '…' : '');
}

function closeSearch() {
  els.searchResults.hidden = true;
  els.searchResults.innerHTML = '';
  state.searchActive = -1;
}

async function runSearch(query) {
  query = query.trim();
  if (!query) { closeSearch(); return; }
  let index;
  try {
    index = await ensureSearchIndex();
  } catch (err) {
    els.searchResults.innerHTML = '<div class="search-empty">搜索索引加载失败</div>';
    els.searchResults.hidden = false;
    return;
  }
  if (els.searchInput.value.trim() !== query) return; // 输入已变化
  const q = query.toLowerCase();
  const hits = [];
  for (const item of index) {
    const inTitle = (item.title || '').toLowerCase().includes(q);
    const inText = (item.text || '').toLowerCase().includes(q);
    if (inTitle || inText) hits.push({ item, inTitle });
    if (hits.length >= 40) break;
  }
  hits.sort((a, b) => Number(b.inTitle) - Number(a.inTitle));
  const top = hits.slice(0, 20);

  if (!top.length) {
    els.searchResults.innerHTML = '<div class="search-empty">没有找到「' + escapeHtml(query) + '」</div>';
  } else {
    els.searchResults.innerHTML = top.map(({ item }) =>
      '<button type="button" class="search-item" data-slug="' + escapeHtml(item.slug) + '">' +
        '<div class="s-title">' + highlight(item.title || item.slug, query) + '</div>' +
        '<div class="s-snippet">' + highlight(snippetAround(item.text, query), query) + '</div>' +
      '</button>'
    ).join('');
  }
  state.searchActive = top.length ? 0 : -1;
  markSearchActive();
  els.searchResults.hidden = false;
}

function markSearchActive() {
  els.searchResults.querySelectorAll('.search-item').forEach((el, i) => {
    el.classList.toggle('active', i === state.searchActive);
    if (i === state.searchActive) el.scrollIntoView({ block: 'nearest' });
  });
}

let searchTimer = null;
els.searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => runSearch(els.searchInput.value), 150);
});
els.searchInput.addEventListener('focus', () => {
  if (els.searchInput.value.trim()) runSearch(els.searchInput.value);
});
els.searchInput.addEventListener('keydown', (e) => {
  const items = els.searchResults.querySelectorAll('.search-item');
  if (e.key === 'Escape') { closeSearch(); els.searchInput.blur(); }
  else if (e.key === 'ArrowDown' && items.length) {
    e.preventDefault();
    state.searchActive = Math.min(items.length - 1, state.searchActive + 1);
    markSearchActive();
  } else if (e.key === 'ArrowUp' && items.length) {
    e.preventDefault();
    state.searchActive = Math.max(0, state.searchActive - 1);
    markSearchActive();
  } else if (e.key === 'Enter' && items.length && state.searchActive >= 0) {
    e.preventDefault();
    items[state.searchActive].click();
  }
});
els.searchResults.addEventListener('click', (e) => {
  const btn = e.target.closest('.search-item');
  if (!btn) return;
  closeSearch();
  els.searchInput.value = '';
  els.searchInput.blur();
  navigate(btn.dataset.slug);
});
document.addEventListener('click', (e) => {
  if (!e.target.closest('.search-wrap')) closeSearch();
});

/* ---------------- 主题切换 ---------------- */

$('themeToggle').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('notes-theme-' + SITE_ID, next); } catch (e) {}
});

/* ---------------- 启动 ---------------- */

(async function init() {
  try {
    state.index = await fetchJson('data/index.json');
    if (!Array.isArray(state.index)) state.index = [];
  } catch (err) {
    els.title.textContent = '目录加载失败';
    els.body.innerHTML = '<p class="load-error">data/index.json 加载失败（' +
      escapeHtml(err.message) + '）。本地预览请用静态服务器打开，见 README。</p>';
    return;
  }
  renderDocList();
  route();
})();

/* ---------------- 编辑正文 / 重新部署 ----------------
   保存：POST /api/save {slug, content, password} → 服务器校验密码后
   提交 GitHub 仓库对应 notes/<slug>.md，Vercel 自动部署。
   前端轮询本篇 data JSON，直到 markdown 与保存内容一致。 */

const editorEls = {
  card: $('editorCard'), text: $('editorText'), preview: $('editorPreview'), title: $('editorTitle'),
  status: $('editorStatus'), modal: $('passwordModal'), pw: $('passwordInput'),
};
let passwordResolve = null;

function storedPassword() {
  try { return sessionStorage.getItem('edit-password') || ''; } catch (e) { return ''; }
}
function askPassword() {
  const existing = storedPassword();
  if (existing) return Promise.resolve(existing);
  return new Promise((resolve) => {
    passwordResolve = resolve;
    editorEls.pw.value = '';
    editorEls.modal.hidden = false;
    editorEls.pw.focus();
  });
}
function closePassword(value) {
  editorEls.modal.hidden = true;
  if (passwordResolve) { passwordResolve(value); passwordResolve = null; }
}
$('btnPasswordCancel').addEventListener('click', () => closePassword(''));
$('btnPasswordOk').addEventListener('click', () => {
  const v = editorEls.pw.value;
  if (v) { try { sessionStorage.setItem('edit-password', v); } catch (e) {} }
  closePassword(v);
});
editorEls.pw.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('btnPasswordOk').click();
  if (e.key === 'Escape') closePassword('');
});
function forgetPassword() {
  try { sessionStorage.removeItem('edit-password'); } catch (e) {}
}

/* 轻量 Markdown 预览渲染（覆盖笔记常用语法；正式渲染在构建时完成） */
function renderInlinePreview(text) {
  const codes = [];
  text = text.replace(/(`+)(.+?)\1/g, (m, ticks, code) => {
    codes.push('<code>' + escapeHtml(code) + '</code>');
    return '\x00' + (codes.length - 1) + '\x00';
  });
  text = escapeHtml(text);
  text = text.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img src="$2" alt="$1">');
  text = text.replace(/\[([^\]]+)\]\((https?:[^)]+|#[^)]*|\/[^)]*)\)/g,
    '<a href="$2" target="_blank" rel="noopener">$1</a>');
  text = text.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/~~(.+?)~~/g, '<del>$1</del>');
  text = text.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>');
  codes.forEach((c, i) => { text = text.replace('\x00' + i + '\x00', c); });
  return text;
}

function renderMarkdownPreview(md) {
  const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  const isTableSep = (s) => /^\|?[\s:|-]+\|?$/.test(s) && s.includes('-');
  while (i < lines.length) {
    const line = lines[i];
    const t = line.trim();
    if (!t) { i++; continue; }
    const fence = line.match(/^\s*(```+|~~~+)\s*([\w+-]*)\s*$/);
    if (fence) {
      const buf = []; i++;
      while (i < lines.length && !/^\s*(```+|~~~+)\s*$/.test(lines[i])) buf.push(lines[i++]);
      i++;
      const cls = fence[2] ? ' class="language-' + escapeHtml(fence[2]) + '"' : '';
      out.push('<pre><code' + cls + '>' + escapeHtml(buf.join('\n')) + '</code></pre>');
      continue;
    }
    const h = t.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (h) { out.push('<h' + h[1].length + '>' + renderInlinePreview(h[2]) + '</h' + h[1].length + '>'); i++; continue; }
    if (/^(\*\*\*+|---+|___+)$/.test(t) && !(i + 1 < lines.length && isTableSep(lines[i + 1].trim()))) {
      out.push('<hr>'); i++; continue;
    }
    if (t.startsWith('>')) {
      const buf = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) buf.push(lines[i++].trim().replace(/^>\s?/, ''));
      out.push('<blockquote>' + renderMarkdownPreview(buf.join('\n')) + '</blockquote>');
      continue;
    }
    if (t.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1].trim())) {
      const row = (s) => s.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = row(t); i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(row(lines[i++].trim()));
      out.push('<table><thead><tr>' + head.map((c) => '<th>' + renderInlinePreview(c) + '</th>').join('') +
        '</tr></thead><tbody>' + rows.map((r) => '<tr>' + head.map((_, k) =>
          '<td>' + renderInlinePreview(r[k] || '') + '</td>').join('') + '</tr>').join('') + '</tbody></table>');
      continue;
    }
    const listItem = line.match(/^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/);
    if (listItem) {
      const ordered = /\d/.test(listItem[2][0]);
      const items = [];
      while (i < lines.length) {
        const m = lines[i].match(/^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/);
        if (!m) break;
        items.push({ indent: m[1].length, text: m[3] }); i++;
      }
      const base = items[0].indent;
      out.push('<' + (ordered ? 'ol' : 'ul') + '>' + items.map((it) =>
        '<li' + (it.indent > base ? ' style="margin-left:' + (it.indent - base) * 10 + 'px"' : '') + '>' +
        renderInlinePreview(it.text) + '</li>').join('') + '</' + (ordered ? 'ol' : 'ul') + '>');
      continue;
    }
    const buf = [t]; i++;
    while (i < lines.length && lines[i].trim() &&
           !/^\s*(```|~~~)/.test(lines[i]) && !/^#{1,6}\s/.test(lines[i].trim()) &&
           !lines[i].trim().startsWith('>') && !/^(\s*)([-*+]|\d{1,3}[.)])\s+/.test(lines[i])) {
      buf.push(lines[i++].trim());
    }
    out.push('<p>' + renderInlinePreview(buf.join(' ')) + '</p>');
  }
  return out.join('\n');
}

let previewTimer = null;
function refreshPreview() {
  editorEls.preview.innerHTML = renderMarkdownPreview(editorEls.text.value) ||
    '<p class="loading">（空）</p>';
  enhanceCodeBlocks(editorEls.preview);
}
editorEls.text.addEventListener('input', () => {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(refreshPreview, 200);
});

$('btnEdit').addEventListener('click', async () => {
  if (!state.currentSlug) { toast('笔记尚未加载完成'); return; }
  const pw = await askPassword();
  if (!pw) return;
  editorEls.text.value = state.currentMarkdown || '';
  editorEls.status.textContent = '';
  editorEls.title.textContent = els.title.textContent || '编辑正文';
  editorEls.card.hidden = false;
  document.body.style.overflow = 'hidden';
  refreshPreview();
  editorEls.text.focus();
});
function closeEditor() {
  editorEls.card.hidden = true;
  document.body.style.overflow = '';
}
$('btnEditorCancel').addEventListener('click', closeEditor);
$('btnEditorClose').addEventListener('click', closeEditor);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !editorEls.card.hidden && editorEls.modal.hidden) closeEditor();
});

async function postJson(url, payload) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  let data = {};
  try { data = await res.json(); } catch (e) {}
  return { status: res.status, data };
}

const normalizeMd = (s) => String(s || '').replace(/\r\n?/g, '\n').replace(/\n+$/, '\n');

async function pollUntilLive(slug, savedContent) {
  const deadline = Date.now() + 3 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 5000));
    try {
      const res = await fetch('data/notes/' + encodeURIComponent(slug) + '.json?t=' + Date.now(),
        { cache: 'no-store' });
      if (res.ok) {
        const note = await res.json();
        if (normalizeMd(note.markdown) === normalizeMd(savedContent)) return true;
      }
    } catch (e) { /* 部署期间短暂失败，继续轮询 */ }
  }
  return false;
}

$('btnEditorSave').addEventListener('click', async () => {
  const slug = state.currentSlug;
  const content = editorEls.text.value;
  const pw = await askPassword();
  if (!pw) return;
  const btn = $('btnEditorSave');
  btn.disabled = true;
  editorEls.status.textContent = '正在提交…';
  try {
    const { status, data } = await postJson('/api/save', { slug, content, password: pw });
    if (status === 401) {
      forgetPassword();
      editorEls.status.textContent = '密码错误，请重新输入后保存（内容未丢失）';
      return;
    }
    if (status !== 200 || !data.ok) {
      editorEls.status.textContent = '保存失败：' + (data.error || ('HTTP ' + status));
      return;
    }
    editorEls.status.textContent = '已提交，部署中…（约 30–60 秒）';
    const live = await pollUntilLive(slug, content);
    if (live) {
      editorEls.status.textContent = '已上线';
      closeEditor();
      toast('修改已上线');
      loadNote(slug);
    } else {
      editorEls.status.textContent = '已提交，但 3 分钟内未确认上线，请稍后刷新页面查看';
    }
  } catch (err) {
    editorEls.status.textContent = '保存失败：网络错误';
  } finally {
    btn.disabled = false;
  }
});

$('btnRedeploy').addEventListener('click', async () => {
  const pw = await askPassword();
  if (!pw) return;
  try {
    const { status, data } = await postJson('/api/redeploy', { password: pw });
    if (status === 401) { forgetPassword(); toast('密码错误'); return; }
    toast(status === 200 && data.ok ? '已触发重新部署' : '重新部署失败：' + (data.error || status));
  } catch (err) {
    toast('重新部署失败：网络错误');
  }
});
