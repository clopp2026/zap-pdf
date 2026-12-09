/* ZAP PDF — 모든 처리는 브라우저 안에서만 */
(() => {
    const $ = id => document.getElementById(id);
    const BASE = (document.currentScript && document.currentScript.dataset.base) || '';
    const EN = document.documentElement.lang === 'en';
    const tx = (k, e) => EN ? e : k;
    const TOOL = document.body.dataset.tool;
    const IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const fmt = b => b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toFixed(0) + ' KB' : (b / 1048576).toFixed(b < 10485760 ? 2 : 1) + ' MB';
    const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const T = {
        loading: tx('PDF 도구를 불러오는 중…', 'Loading PDF tools…'), libfail: tx('도구를 불러오지 못했어요. 새로고침해 주세요.', 'Could not load the PDF tools. Please refresh.'),
        locked: tx('암호가 걸려 있거나 손상된 PDF라서 열 수 없어요.', 'This PDF is password-protected or damaged.'), notpdf: tx('PDF 파일만 넣을 수 있어요.', 'Only PDF files can be added.'),
        notimg: tx('이 사진은 열 수 없어요.', 'This photo cannot be opened.'), pages: n => tx(n + '쪽', n + (n === 1 ? ' page' : ' pages')),
        working: (a, b) => tx(b ? a + ' / ' + b + ' 처리 중…' : '처리 중…', b ? 'Working ' + a + ' / ' + b + '…' : 'Working…'),
        saved: tx('저장했어요.', 'Saved.'), need2: tx('PDF를 2개 이상 넣어 주세요.', 'Add at least 2 PDFs.'),
        total: (n, s) => tx('파일 ' + n + '개 · ' + s, n + (n === 1 ? ' file · ' : ' files · ') + s), selN: (n, t) => tx(n + ' / ' + t + '쪽 선택', n + ' / ' + t + ' pages selected'),
        nosel: tx('먼저 페이지를 골라 주세요.', 'Select some pages first.'), allsel: tx('모든 페이지를 빼면 남는 게 없어요.', 'You cannot remove every page.'),
        bigger: tx('줄여도 원본보다 커서 원본을 그대로 뒀어요.', 'The result was bigger, so the original was kept.'),
        shrink: (a, b, p) => tx(a + ' → ' + b + ' (' + p + '% 감소)', a + ' → ' + b + ' (' + p + '% smaller)'),
        up: tx('위로', 'Move up'), down: tx('아래로', 'Move down'), rm: tx('빼기', 'Remove'), save: tx('저장', 'Save'),
        hold: tx('사진을 꾹 눌러 저장하세요', 'Press and hold to save')
    };
    function toast(t) { const el = $('toast'); if (!el) return; el.textContent = t; el.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('show'), 2600); }
    const bar = t => { const b = $('bar'); if (b) b.textContent = t || ''; };

    /* ---------- 라이브러리 지연 로딩 ---------- */
    let libP = null, jsP = null;
    function pdfLib() {
        if (window.PDFLib) return Promise.resolve(window.PDFLib);
        return libP = libP || new Promise((ok, no) => { const s = document.createElement('script'); s.src = BASE + 'lib/pdf-lib.min.js'; s.onload = () => ok(window.PDFLib); s.onerror = () => { libP = null; no(new Error('lib')); }; document.head.appendChild(s); });
    }
    function pdfjs() {
        return jsP = jsP || import(new URL(BASE + 'lib/pdf.min.mjs', location.href).href).then(m => { m.GlobalWorkerOptions.workerSrc = new URL(BASE + 'lib/pdf.worker.min.mjs', location.href).href; return m; }).catch(e => { jsP = null; throw e; });
    }
    const readBuf = f => f.arrayBuffer();
    const kill = d => { try { if (typeof d.destroy === 'function') d.destroy(); else if (d.loadingTask) d.loadingTask.destroy(); } catch (e) { } };

    /* ---------- 저장 (아이폰은 공유 시트) ---------- */
    async function saveFiles(list) {   // list: [{bytes|blob, name, type}]
        const files = list.map(x => new File([x.blob || x.bytes], x.name, { type: x.type || 'application/pdf' }));
        if (IOS || (files.length > 1 && /Android/i.test(navigator.userAgent))) {
            try { if (navigator.canShare && navigator.canShare({ files })) { await navigator.share({ files }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
        }
        for (const f of files) {
            const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; document.body.appendChild(a); a.click();
            setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
            if (files.length > 1) await new Promise(r => setTimeout(r, 350));
        }
        toast(T.saved);
    }
    const stem = n => n.replace(/\.[^.]+$/, '');

    /* ---------- 파일 넣기 공통 ---------- */
    function wireDrop(onFiles) {
        const d = $('drop'), inp = $('file');
        inp.addEventListener('change', () => { if (inp.files.length) onFiles([...inp.files]); inp.value = ''; });
        ['dragenter', 'dragover'].forEach(ev => d.addEventListener(ev, e => { e.preventDefault(); d.classList.add('over'); }));
        ['dragleave', 'drop'].forEach(ev => d.addEventListener(ev, e => { e.preventDefault(); d.classList.remove('over'); }));
        d.addEventListener('drop', e => { const f = [...(e.dataTransfer.files || [])]; if (f.length) onFiles(f); });
        const work = $('work'); if (work) { work.addEventListener('dragover', e => e.preventDefault()); work.addEventListener('drop', e => { e.preventDefault(); const f = [...(e.dataTransfer.files || [])]; if (f.length) onFiles(f); }); }
    }
    const isPdf = f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);

    async function thumbOf(buf, scale) {   // 첫 페이지 미리보기
        try {
            const lib = await pdfjs(), doc = await lib.getDocument({ data: buf.slice(0) }).promise, pg = await doc.getPage(1);
            const vp0 = pg.getViewport({ scale: 1 }), vp = pg.getViewport({ scale: (scale || 96) / Math.max(vp0.width, vp0.height) });
            const cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
            await pg.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise; kill(doc); return cv;
        } catch (e) { return null; }
    }

    /* ---------- 목록형 도구 (합치기 · 압축 · 사진→PDF) ---------- */
    function listTool(kind) {
        let items = [], busy = false;
        const go = $('go');
        function render() {
            $('work').hidden = !items.length;
            $('drop').classList.toggle('compact', items.length > 0);
            const L = $('list'); L.innerHTML = '';
            items.forEach((it, i) => {
                const row = document.createElement('div'); row.className = 'item';
                const th = document.createElement('div'); th.className = 'thumb';
                if (it.thumb) th.appendChild(it.thumb); else th.innerHTML = '<i class="fa-solid ' + (kind === 'image' ? 'fa-image' : 'fa-file-pdf') + '"></i>';
                const info = document.createElement('div');
                info.innerHTML = '<div class="nm">' + esc(it.file.name) + '</div><div class="zp-meta">' + esc(it.meta || fmt(it.file.size)) + '</div>';
                const act = document.createElement('div'); act.className = 'act';
                const btn = (ic, lab, fn, dis) => { const b = document.createElement('button'); b.type = 'button'; b.innerHTML = '<i class="fa-solid ' + ic + '"></i>'; b.setAttribute('aria-label', lab); b.title = lab; b.disabled = !!dis || busy; b.onclick = fn; act.appendChild(b); };
                if (kind === 'compress') {
                    if (it.out) btn('fa-download', T.save, () => saveFiles([{ bytes: it.out, name: stem(it.file.name) + (EN ? '-compressed' : '-압축') + '.pdf' }]));
                } else {
                    btn('fa-arrow-up', T.up, () => { [items[i - 1], items[i]] = [items[i], items[i - 1]]; render(); }, i === 0);
                    btn('fa-arrow-down', T.down, () => { [items[i + 1], items[i]] = [items[i], items[i + 1]]; render(); }, i === items.length - 1);
                }
                btn('fa-xmark', T.rm, () => { items.splice(i, 1); render(); });
                row.append(th, info, act); L.appendChild(row);
            });
            const sum = items.reduce((a, x) => a + x.file.size, 0);
            if (!busy) bar(items.length ? T.total(items.length, fmt(sum)) : '');
            go.disabled = busy || !items.length || (kind === 'merge' && items.length < 2);
        }
        async function add(files) {
            const ok = files.filter(f => kind === 'image' ? (/^image\//.test(f.type) || /\.(heic|heif|jpe?g|png|webp|gif|bmp)$/i.test(f.name)) : isPdf(f));
            if (ok.length < files.length) toast(kind === 'image' ? T.notimg : T.notpdf);
            for (const f of ok) {
                const it = { file: f }; items.push(it);
                if (kind === 'image') {
                    it.img = await loadImage(f).catch(() => null);
                    if (!it.img) { items.splice(items.indexOf(it), 1); toast(T.notimg); continue; }
                    const c = document.createElement('canvas'), r = 96 / Math.max(it.img.width, it.img.height);
                    c.width = Math.max(1, Math.round(it.img.width * r)); c.height = Math.max(1, Math.round(it.img.height * r)); c.getContext('2d').drawImage(it.img, 0, 0, c.width, c.height);
                    it.thumb = c; it.meta = it.img.width + '×' + it.img.height + ' · ' + fmt(f.size);
                } else {
                    it.buf = await readBuf(f);
                    try {
                        const lib = await pdfLib(), doc = await lib.PDFDocument.load(it.buf.slice(0), { ignoreEncryption: false, updateMetadata: false });
                        it.n = doc.getPageCount(); it.meta = T.pages(it.n) + ' · ' + fmt(f.size);
                    } catch (e) { items.splice(items.indexOf(it), 1); toast(e && e.message === 'lib' ? T.libfail : T.locked); continue; }
                    it.thumb = await thumbOf(it.buf);
                }
                render();
            }
            render();
        }
        wireDrop(add);
        $('clear').onclick = () => { if (busy) return; items = []; render(); };
        document.querySelectorAll('.zp-seg').forEach(s => s.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; s.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); items.forEach(it => { it.out = null; }); if (kind === 'compress') items.forEach(it => { it.meta = T.pages(it.n) + ' · ' + fmt(it.file.size); }); render(); }));
        const segVal = id => { const b = document.querySelector('#' + id + ' button.on'); return b ? b.dataset.v : ''; };

        go.onclick = async () => {
            if (busy || !items.length) return;
            if (kind === 'merge' && items.length < 2) { toast(T.need2); return; }
            busy = true; render();
            try {
                const lib = await pdfLib();
                if (kind === 'merge') {
                    const out = await lib.PDFDocument.create();
                    for (let i = 0; i < items.length; i++) {
                        bar(T.working(i + 1, items.length));
                        const src = await lib.PDFDocument.load(items[i].buf.slice(0));
                        (await out.copyPages(src, src.getPageIndices())).forEach(p => out.addPage(p));
                    }
                    const bytes = await out.save();
                    busy = false; render(); bar(T.pages(out.getPageCount()) + ' · ' + fmt(bytes.length));
                    await saveFiles([{ bytes, name: (EN ? 'merged' : '합친파일') + '.pdf' }]);
                } else if (kind === 'compress') {
                    const lv = { strong: [1.1, 0.45], normal: [1.5, 0.6], light: [2, 0.75] }[segVal('level') || 'normal'];
                    const js = await pdfjs(), outs = [];
                    for (const it of items) {
                        const src = await js.getDocument({ data: it.buf.slice(0) }).promise, out = await lib.PDFDocument.create();
                        for (let p = 1; p <= src.numPages; p++) {
                            bar(T.working(p, src.numPages));
                            const pg = await src.getPage(p), vp1 = pg.getViewport({ scale: 1 });
                            const sc = Math.min(lv[0], 2400 / Math.max(vp1.width, vp1.height)), vp = pg.getViewport({ scale: sc });
                            const cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
                            const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
                            await pg.render({ canvasContext: cx, viewport: vp }).promise;
                            const jpg = await new Promise(r => cv.toBlob(r, 'image/jpeg', lv[1]));
                            const img = await out.embedJpg(await jpg.arrayBuffer());
                            const page = out.addPage([vp1.width, vp1.height]); page.drawImage(img, { x: 0, y: 0, width: vp1.width, height: vp1.height });
                            cv.width = cv.height = 0;
                        }
                        kill(src);
                        const bytes = await out.save();
                        if (bytes.length >= it.file.size) { it.out = null; it.meta = T.pages(it.n) + ' · ' + T.bigger; }
                        else { it.out = bytes; it.meta = T.pages(it.n) + ' · ' + T.shrink(fmt(it.file.size), fmt(bytes.length), Math.round((1 - bytes.length / it.file.size) * 100)); outs.push({ bytes, name: stem(it.file.name) + (EN ? '-compressed' : '-압축') + '.pdf' }); }
                    }
                    busy = false; render();
                    const a = items.reduce((s, x) => s + x.file.size, 0), b = items.reduce((s, x) => s + (x.out ? x.out.length : x.file.size), 0);
                    bar(T.shrink(fmt(a), fmt(b), Math.max(0, Math.round((1 - b / a) * 100))));
                    if (outs.length) await saveFiles(outs); else toast(T.bigger);
                } else {
                    const a4 = segVal('psize') !== 'fit', mg = $('margin').checked, out = await lib.PDFDocument.create();
                    for (let i = 0; i < items.length; i++) {
                        bar(T.working(i + 1, items.length));
                        const im = items[i].img, maxPx = 2480, r = Math.min(1, maxPx / Math.max(im.width, im.height));
                        const cv = document.createElement('canvas'); cv.width = Math.round(im.width * r); cv.height = Math.round(im.height * r);
                        const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(im, 0, 0, cv.width, cv.height);
                        const jpg = await new Promise(res => cv.toBlob(res, 'image/jpeg', 0.88)), emb = await out.embedJpg(await jpg.arrayBuffer());
                        let pw, ph;
                        if (a4) { const land = cv.width > cv.height; pw = land ? 841.89 : 595.28; ph = land ? 595.28 : 841.89; }
                        else { pw = cv.width * 72 / 150; ph = cv.height * 72 / 150; }
                        const m = mg ? (a4 ? 28 : 18) : 0; if (!a4) { pw += m * 2; ph += m * 2; }
                        const s = Math.min((pw - m * 2) / cv.width, (ph - m * 2) / cv.height), w = cv.width * s, h = cv.height * s;
                        out.addPage([pw, ph]).drawImage(emb, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
                    }
                    const bytes = await out.save();
                    busy = false; render(); bar(T.pages(out.getPageCount()) + ' · ' + fmt(bytes.length));
                    await saveFiles([{ bytes, name: (EN ? 'photos' : '사진') + '.pdf' }]);
                }
            } catch (e) { console.error(e); busy = false; render(); toast(e && e.message === 'lib' ? T.libfail : T.locked); }
        };
        render();
    }
    function loadImage(f) {
        return new Promise((ok, no) => { const u = URL.createObjectURL(f), im = new Image(); im.onload = () => ok(im); im.onerror = () => { URL.revokeObjectURL(u); no(); }; im.src = u; });
    }

    /* ---------- 나누기 ---------- */
    function splitTool() {
        let file = null, buf = null, n = 0, sel = new Set(), busy = false;
        function upd() {
            document.querySelectorAll('.pg').forEach(p => p.classList.toggle('sel', sel.has(+p.dataset.i)));
            $('go-sel').disabled = $('go-del').disabled = busy || !sel.size; $('go-each').disabled = busy || !n;
            if (!busy) bar(n ? T.selN(sel.size, n) : '');
        }
        async function load(files) {
            const f = files.find(isPdf); if (!f) { toast(T.notpdf); return; }
            file = f; buf = await readBuf(f); sel = new Set();
            let doc;
            try { const js = await pdfjs(); doc = await js.getDocument({ data: buf.slice(0) }).promise; } catch (e) { toast(T.locked); return; }
            n = doc.numPages; $('fname').textContent = f.name; $('work').hidden = false; $('drop').classList.add('compact');
            const G = $('pages'); G.innerHTML = '';
            for (let i = 0; i < n; i++) {
                const d = document.createElement('div'); d.className = 'pg'; d.dataset.i = i; d.setAttribute('role', 'checkbox'); d.tabIndex = 0;
                d.innerHTML = '<b>' + (i + 1) + '</b>'; d.onclick = () => { sel.has(i) ? sel.delete(i) : sel.add(i); upd(); };
                d.onkeydown = e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); d.onclick(); } };
                G.appendChild(d);
            }
            upd();
            for (let i = 0; i < n; i++) {   // 미리보기는 하나씩 그리기
                if (!file || f !== file) break;
                try {
                    const pg = await doc.getPage(i + 1), vp0 = pg.getViewport({ scale: 1 }), vp = pg.getViewport({ scale: 220 / Math.max(vp0.width, vp0.height) });
                    const cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
                    await pg.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
                    const d = G.children[i]; if (d) d.insertBefore(cv, d.firstChild);
                } catch (e) { }
            }
            kill(doc);
        }
        function parseRange(s) {
            const out = new Set();
            s.split(/[,\s]+/).filter(Boolean).forEach(p => {
                const m = p.match(/^(\d+)(?:[-~](\d+))?$/); if (!m) return;
                let a = +m[1], b = m[2] ? +m[2] : a; if (a > b) [a, b] = [b, a];
                for (let k = Math.max(1, a); k <= Math.min(n, b); k++) out.add(k - 1);
            });
            return out;
        }
        async function build(idx) {
            const lib = await pdfLib(), src = await lib.PDFDocument.load(buf.slice(0)), out = await lib.PDFDocument.create();
            (await out.copyPages(src, idx)).forEach(p => out.addPage(p));
            return out.save();
        }
        async function run(kind) {
            if (busy || !buf) return;
            const all = [...Array(n).keys()];
            let idx = kind === 'sel' ? all.filter(i => sel.has(i)) : kind === 'del' ? all.filter(i => !sel.has(i)) : all;
            if (kind !== 'each' && !sel.size) { toast(T.nosel); return; }
            if (!idx.length) { toast(T.allsel); return; }
            busy = true; upd(); bar(T.working());
            try {
                const base = stem(file.name);
                if (kind === 'each') {
                    const outs = [];
                    for (const i of idx) { bar(T.working(i + 1, n)); outs.push({ bytes: await build([i]), name: base + '-p' + (i + 1) + '.pdf' }); }
                    busy = false; upd(); await saveFiles(outs);
                } else {
                    const bytes = await build(idx);
                    busy = false; upd();
                    await saveFiles([{ bytes, name: base + (kind === 'sel' ? (EN ? '-selected' : '-선택') : (EN ? '-edited' : '-편집')) + '.pdf' }]);
                }
            } catch (e) { console.error(e); busy = false; upd(); toast(e && e.message === 'lib' ? T.libfail : T.locked); }
        }
        wireDrop(load);
        $('go-sel').onclick = () => run('sel'); $('go-del').onclick = () => run('del'); $('go-each').onclick = () => run('each');
        $('sel-all').onclick = () => { sel = new Set([...Array(n).keys()]); upd(); };
        $('sel-none').onclick = () => { sel = new Set(); upd(); };
        $('range-go').onclick = () => { sel = parseRange($('range').value); upd(); };
        $('range').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('range-go').onclick(); } });
        $('clear').onclick = () => { if (busy) return; file = buf = null; n = 0; sel = new Set(); $('pages').innerHTML = ''; $('work').hidden = true; $('drop').classList.remove('compact'); bar(''); };
        window.ZAP_SPLIT = { parseRange: s => [...parseRange(s)] };
    }

    if (TOOL === 'split') splitTool(); else listTool(TOOL);
    window.ZAP_PDF = { pdfLib, pdfjs };
})();
function applyThemeIcon() { }
function toggleTheme() { }
