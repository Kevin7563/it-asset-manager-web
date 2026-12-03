// =====================================================================
// Web 版前端：分頁導覽 + 各模組 CRUD（管理者）／查詢（一般使用者）
// =====================================================================
(function () {
    'use strict';

    const FALLBACK_CAT = {
        hardware: '硬體設備 (HW)', software: '軟體授權 (SW)', network: '網路設備 (NET)',
        peripheral: '資訊周邊 (DEV)', credentials: '資訊與資料庫帳密 (SEC)'
    };
    const FALLBACK_DEPT = {
        IT: '資訊部門', DR: '院長室,醫師辦公室', TL: '督導', GA: '總務', MO: '行政', PT: '主任',
        AC: '人事,會計', CK: '廚房', SM: '倉庫', WO: '工務', LA: '檢驗室', OP: '婦科', IN: '兒科',
        PO: '警衛', OR: '產房', WA: '病房', HE: '申報', BR: '嬰兒室', CH: '病歷室', CO: '櫃台', P1: '藥局'
    };
    const STATUS = {
        active: { text: '使用中', cls: 'badge-active' },
        inventory: { text: '庫存備用', cls: 'badge-inventory' },
        repair: { text: '維修中', cls: 'badge-repair' },
        scrapped: { text: '已報廢', cls: 'badge-scrapped' }
    };
    const PAGE_TITLES = {
        dashboard: '📊 總覽看板首頁', 'asset-new': '➕ 新增資訊資產', repairs: '🔧 資訊資產維修',
        transfers: '🔄 資訊資產轉移', recycle: '🗑️ 資源回收桶',
        'vendor-board': '📊 廠商管理看板', vendors: '➕ 新增廠商資訊', 'vendor-edit': '✏️ 廠商資料維護',
        'vendor-maint-log': '🗂️ 廠商維護歷程看板', 'vendor-maint-add': '📝 新增廠商維護紀錄',
        fields: '🧩 欄位管理', users: '👥 帳號管理', logs: '📜 使用日誌', update: '🔄 版本與更新', tools: '📥 匯入／備份', password: '🔒 修改我的密碼'
    };

    // 🎛️ 權限：all 全功能／query 一般查詢與報表匯出／vendor 廠商管理／asset 資產管理
    const PERM_LABELS = { all: '全功能', query: '一般查詢與報表匯出', vendor: '廠商管理', asset: '資產管理' };
    const PERM_BADGE = { all: 'role-admin', query: 'role-user', vendor: 'role-vendor', asset: 'role-asset' };
    const PAGE_PERMS = {
        'asset-new': ['asset'], repairs: ['asset'], transfers: ['asset'], recycle: ['asset'],
        'vendor-board': ['vendor'], vendors: ['vendor'], 'vendor-edit': ['vendor'],
        'vendor-maint-log': ['vendor'], 'vendor-maint-add': ['vendor'],
        fields: ['all'], users: ['all'], logs: ['all'], update: ['all'], tools: ['all']
    };

    const state = {
        user: null, isAdmin: false,
        assets: [], vendors: [], repairs: [], transfers: [], maint: [], recycle: [], users: [],
        catOpts: [], depOpts: [], categories: {}, departments: {},
        locks: { asset: {}, vendor: {} }, lockedAsset: 0, lockedVendor: 0,
        perms: [],
        logs: { rows: [], total: 0, offset: 0, limit: 30 },
        vendorKeyword: '', maintKeyword: '', pendingVendorId: 0, vendorModalId: 0,
        maintSort: 'desc', maintModalId: 0,
        keyword: '', page: 'dashboard', editingAssetId: 0, editingUserId: 0, editingUpdatedAt: '',
        recycleKeyword: '', maintVendorFilter: ''
    };

    const $ = (id) => document.getElementById(id);
    const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    // 附件路徑以分號分隔；清單顯示時只取檔名
    const splitPaths = (s) => String(s == null ? '' : s).split(';').map(x => x.trim()).filter(Boolean);
    const fileBaseName = (p) => String(p || '').split(/[\\/]/).pop();

    // ── 分頁（所有看板共用；每頁 10/30/50/100）───────────
    const PAGE_SIZES = [10, 30, 50, 100];
    const paging = {};
    function pager(key) {
        if (!paging[key]) paging[key] = { size: 30, page: 1 };
        return paging[key];
    }
    function resetPage(key) { pager(key).page = 1; }
    function pageSlice(key, list) {
        const st = pager(key);
        const total = list.length;
        const pages = Math.max(1, Math.ceil(total / st.size));
        if (st.page > pages) st.page = pages;
        if (st.page < 1) st.page = 1;
        const start = (st.page - 1) * st.size;
        return { rows: list.slice(start, start + st.size), total: total, pages: pages, page: st.page, size: st.size };
    }
    function renderPager(elId, key, info, onGo) {
        const el = $(elId);
        if (!el) return;
        if (!info || !info.total) { el.innerHTML = ''; return; }
        const startIdx = (info.page - 1) * info.size + 1;
        const endIdx = Math.min(info.total, info.page * info.size);
        el.innerHTML = '<div class="pager-bar">'
            + '<span class="count">第 ' + startIdx + '–' + endIdx + ' 筆 / 共 ' + info.total + ' 筆</span>'
            + '<label class="pager-size">每頁 <select data-size>'
            + PAGE_SIZES.map(s => '<option value="' + s + '"' + (s === info.size ? ' selected' : '') + '>' + s + '</option>').join('')
            + '</select> 筆</label>'
            + '<span class="pager-nav">'
            + '<button type="button" class="btn btn-ghost btn-sm" data-go="1"' + (info.page <= 1 ? ' disabled' : '') + '>«</button>'
            + '<button type="button" class="btn btn-ghost btn-sm" data-go="' + (info.page - 1) + '"' + (info.page <= 1 ? ' disabled' : '') + '>◀ 上一頁</button>'
            + '<span class="pager-info">第 ' + info.page + ' / ' + info.pages + ' 頁</span>'
            + '<button type="button" class="btn btn-ghost btn-sm" data-go="' + (info.page + 1) + '"' + (info.page >= info.pages ? ' disabled' : '') + '>下一頁 ▶</button>'
            + '<button type="button" class="btn btn-ghost btn-sm" data-go="' + info.pages + '"' + (info.page >= info.pages ? ' disabled' : '') + '>»</button>'
            + '</span></div>';
        const sel = el.querySelector('[data-size]');
        if (sel) sel.addEventListener('change', () => {
            pager(key).size = parseInt(sel.value, 10) || 30;
            pager(key).page = 1;
            onGo();
        });
        el.querySelectorAll('[data-go]').forEach(btn => btn.addEventListener('click', () => {
            const n = parseInt(btn.getAttribute('data-go'), 10);
            if (!n || n < 1) return;
            pager(key).page = n;
            onGo();
        }));
    }
    const dash = (v) => (v != null && String(v).trim() !== '') ? esc(v) : '<span class="muted">—</span>';
    const money = (n) => (Number(n) || 0).toLocaleString();

    function toast(msg, type) {
        const box = $('toast-box');
        if (!box) return;
        const el = document.createElement('div');
        el.className = 'toast toast-' + (type || 'info');
        el.textContent = String(msg);
        box.appendChild(el);
        setTimeout(() => { el.style.transition = 'opacity .3s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 320); }, 4200);
    }

    async function api(path, options) {
        const opts = Object.assign({ credentials: 'same-origin' }, options || {});
        if (opts.body && !opts.headers) opts.headers = { 'Content-Type': 'application/json' };
        const res = await fetch(path, opts);
        let data = null;
        try { data = await res.json(); } catch (e) { data = null; }
        if (!res.ok) {
            const err = new Error((data && data.message) || ('HTTP ' + res.status));
            err.status = res.status;
            throw err;
        }
        return data;
    }
    const post = (p, b) => api(p, { method: 'POST', body: JSON.stringify(b || {}) });
    const put = (p, b) => api(p, { method: 'PUT', body: JSON.stringify(b || {}) });
    const del = (p) => api(p, { method: 'DELETE' });
    const confirmBox = (msg) => window.confirm(msg);

    // ── 登入 / 登出 ─────────────────────────────────────
    function showLogin() {
        $('app-view').classList.add('hidden');
        $('login-view').classList.remove('hidden');
        $('login-password').value = '';
        setTimeout(() => { try { $('login-username').focus(); } catch (e) {} }, 80);
    }

    function showApp(user) {
        state.user = user;
        state.perms = (Array.isArray(user.perms) && user.perms.length)
            ? user.perms
            : (user.role === 'admin' ? ['all'] : ['query']);
        state.isAdmin = can('all');
        $('login-view').classList.add('hidden');
        $('app-view').classList.remove('hidden');
        applyRoleUI();
        showPage('dashboard');
    }

    async function doLogin(e) {
        if (e) e.preventDefault();
        const username = $('login-username').value.trim();
        const password = $('login-password').value;
        const errBox = $('login-error');
        const btn = $('login-btn');
        errBox.classList.add('hidden');
        if (!username || !password) { errBox.textContent = '請輸入帳號與密碼。'; errBox.classList.remove('hidden'); return; }
        btn.disabled = true; btn.textContent = '登入中...';
        try {
            const res = await post('/api/login', { username: username, password: password });
            await loadFieldOptions();
            showApp(res.user);
            toast('👋 歡迎回來，' + (res.user.displayName || res.user.username), 'ok');
        } catch (err) {
            errBox.textContent = err.message || '登入失敗。';
            errBox.classList.remove('hidden');
        } finally {
            btn.disabled = false; btn.textContent = '登入系統';
        }
    }

    async function doLogout() {
        try { await post('/api/logout'); } catch (e) {}
        state.user = null; state.isAdmin = false; state.perms = [];
        state.assets = []; state.users = [];
        document.querySelectorAll('table tbody').forEach(tb => { tb.innerHTML = ''; });
        ['detail-modal', 'edit-modal', 'vendor-modal', 'maint-modal', 'files-modal'].forEach(id => { const m = $(id); if (m) m.classList.add('hidden'); });
        toast('👋 您已登出系統。', 'ok');
        showLogin();
    }

    // ── 導覽 / 權限 ─────────────────────────────────────
    function can(perm) {
        const list = Array.isArray(state.perms) ? state.perms : [];
        return list.indexOf('all') >= 0 || list.indexOf(perm) >= 0;
    }
    const canAny = (list) => (list || []).some(can);

    function applyRoleUI() {
        document.querySelectorAll('[data-admin]').forEach(el => el.classList.toggle('hidden', !can('all')));
        // 側邊選單：依 data-perm 顯示（含群組標題）
        document.querySelectorAll('#side-nav [data-perm]').forEach(el => {
            el.classList.toggle('hidden', !can(el.getAttribute('data-perm')));
        });
        // 保險：再依頁面需求校正一次（沒有 data-perm 的項目，例如密碼）
        document.querySelectorAll('#side-nav .nav-item').forEach(el => {
            const page = el.getAttribute('data-page');
            const req = PAGE_PERMS[page];
            if (req) el.classList.toggle('hidden', !canAny(req));
        });
        const icon = can('all') ? '👑 ' : '👤 ';
        const label = state.user ? (icon + (state.user.displayName || state.user.username)) : '—';
        const chip = $('user-chip'); if (chip) { chip.textContent = label; chip.title = '權限：' + (state.perms.map(p => PERM_LABELS[p] || p).join('、') || '—'); }
        const side = $('side-user'); if (side) side.textContent = label;
    }

    // ── 側邊選單收合（比照單機版：群組 ▼ 可展開／收合）────
    const NAV_STATE_KEY = 'itamNavCollapsed';
    function readNavCollapsed() {
        try { const raw = localStorage.getItem(NAV_STATE_KEY); const arr = raw ? JSON.parse(raw) : []; return Array.isArray(arr) ? arr : []; } catch (e) { return []; }
    }
    function writeNavCollapsed(list) {
        try { localStorage.setItem(NAV_STATE_KEY, JSON.stringify(list)); } catch (e) {}
    }
    function setNavCollapsed(key, collapsed) {
        const box = document.querySelector('#side-nav [data-children="' + key + '"]');
        if (!box) return;
        box.classList.toggle('collapsed', !!collapsed);
        const group = document.querySelector('#side-nav .nav-group[data-group="' + key + '"]');
        if (group) group.classList.toggle('collapsed', !!collapsed);
        const caret = document.querySelector('#side-nav [data-caret="' + key + '"]');
        if (caret) caret.classList.toggle('is-collapsed', !!collapsed);
    }
    function saveNavCollapsed() {
        const list = Array.from(document.querySelectorAll('#side-nav .nav-children.collapsed')).map(el => el.getAttribute('data-children'));
        writeNavCollapsed(list);
    }
    function restoreNavCollapsed() {
        const list = readNavCollapsed();
        document.querySelectorAll('#side-nav .nav-children').forEach(box => {
            setNavCollapsed(box.getAttribute('data-children'), list.indexOf(box.getAttribute('data-children')) >= 0);
        });
    }
    function initNavTree() {
        document.querySelectorAll('#side-nav .nav-group').forEach(g => {
            g.addEventListener('click', () => {
                const key = g.getAttribute('data-group');
                const box = document.querySelector('#side-nav [data-children="' + key + '"]');
                if (!box) return;
                setNavCollapsed(key, !box.classList.contains('collapsed'));
                saveNavCollapsed();
            });
        });
        document.querySelectorAll('#side-nav [data-caret]').forEach(c => {
            c.addEventListener('click', (e) => {
                e.stopPropagation();
                const key = c.getAttribute('data-caret');
                const box = document.querySelector('#side-nav [data-children="' + key + '"]');
                if (!box) return;
                setNavCollapsed(key, !box.classList.contains('collapsed'));
                saveNavCollapsed();
            });
        });
        restoreNavCollapsed();
    }
    function expandNavFor(page) {
        const item = document.querySelector('#side-nav .nav-item[data-page="' + page + '"]');
        if (!item) return;
        let box = item.parentElement ? item.parentElement.closest('.nav-children') : null;
        let guard = 0;
        while (box && guard++ < 5) {
            setNavCollapsed(box.getAttribute('data-children'), false);
            box = box.parentElement ? box.parentElement.closest('.nav-children') : null;
        }
        // 若目前頁面本身是「有子項」的家長，順便展開它的子項
        if (document.querySelector('#side-nav [data-children="' + page + '"]')) setNavCollapsed(page, false);
    }

    async function showPage(name) {
        if (!PAGE_TITLES[name]) name = 'dashboard';
        const req = PAGE_PERMS[name];
        if (req && !canAny(req)) {
            toast('⛔ 權限不足：需要「' + req.map(p => PERM_LABELS[p] || p).join(' 或 ') + '」權限。', 'warn');
            return;
        }
        // 離開廠商維護頁時釋放編輯鎖
        if (state.lockedVendor && name !== 'vendor-edit') {
            post('/api/locks/release', { entity: 'vendor', id: state.lockedVendor }).catch(() => {});
            state.lockedVendor = 0;
        }
        state.page = name;
        document.querySelectorAll('.page').forEach(el => el.classList.add('hidden'));
        const target = $('page-' + name);
        if (target) target.classList.remove('hidden');
        document.querySelectorAll('#side-nav .nav-item').forEach(el => el.classList.toggle('active', el.getAttribute('data-page') === name));
        expandNavFor(name);
        const title = $('page-title'); if (title) title.textContent = PAGE_TITLES[name] || '';
        try { await refreshPage(name); } catch (e) { toast('載入失敗：' + e.message, 'err'); }
    }

    async function refreshPage(name) {
        if (name === 'dashboard') { await Promise.all([loadStats(), loadAssets()]); }
        if (name === 'asset-new') { await loadVendors(); }
        if (name === 'repairs') { await Promise.all([loadAssets(), loadRepairs()]); }
        if (name === 'transfers') { await Promise.all([loadAssets(), loadTransfers()]); }
        if (name === 'recycle') { await loadRecycle(); }
        if (name === 'vendor-board') { await loadVendors(); renderVendorStats(); }
        if (name === 'vendors') { await loadVendors(); clearVendorForm(); }
        if (name === 'vendor-edit') { await loadVendors(); renderVendorPicker(); }
        if (name === 'vendor-maint-log') { await loadMaint(); }
        if (name === 'vendor-maint-add') { await loadVendors(); }
        if (name === 'fields') { await loadFieldOptions(); renderFields(); }
        if (name === 'users') { await loadUsers(); }
        if (name === 'tools') { await loadAttachmentStatus(); }
        if (name === 'update') { await loadVersionInfo(); }
        if (name === 'logs') { await loadLogs(0); }
    }

    // ── 對照表 / 選單 ───────────────────────────────────
    const catText = (v) => state.categories[v] || FALLBACK_CAT[v] || String(v || '—');
    const deptText = (code) => {
        const c = String(code || 'IT').toUpperCase();
        return state.departments[c] ? c + ' ' + state.departments[c] : (FALLBACK_DEPT[c] ? c + ' ' + FALLBACK_DEPT[c] : c);
    };
    const statusBadge = (code) => {
        const st = STATUS[code] || { text: code || '—', cls: '' };
        return '<span class="badge ' + st.cls + '">' + esc(st.text) + '</span>';
    };
    const lockIcon = (id, entity) => {
        const who = state.locks[entity] && state.locks[entity][id];
        return who ? '<span title="' + esc(who) + ' 編輯中" style="color:#b45309;">🔒</span> ' : '';
    };

    async function loadFieldOptions() {
        try {
            const res = await api('/api/field-options');
            state.catOpts = res.categories || [];
            state.depOpts = res.departments || [];
            state.categories = {};
            state.departments = {};
            state.catOpts.forEach(o => { state.categories[o.value] = o.label + ' (' + o.code + ')'; });
            state.depOpts.forEach(o => { state.departments[o.code] = o.label; });
            fillFieldSelects();
        } catch (e) { /* 使用預設對照 */ }
    }

    function fillFieldSelects() {
        const catSel = $('a-category');
        if (catSel) catSel.innerHTML = '<option value="">-- 請選擇 --</option>' + state.catOpts.map(o => `<option value="${esc(o.value)}">${esc(o.label)} (${esc(o.code)})</option>`).join('');
        const depOptions = state.depOpts.map(o => `<option value="${esc(o.code)}">${esc(o.label)} (${esc(o.code)})</option>`).join('');
        const aDep = $('a-department');
        if (aDep) aDep.innerHTML = depOptions;
        const tDep = $('t-to-dept');
        if (tDep) tDep.innerHTML = '<option value="">-- 請選擇新部門 --</option>' + depOptions;
    }

    function fillVendorSelects() {
        const opts = state.vendors.map(v => `<option value="${v.id}">${esc(v.name)}</option>`).join('');
        const aV = $('a-vendor'); if (aV) aV.innerHTML = '<option value="0">其他 (預設)</option>' + opts;
        const eV = $('e-vendor'); if (eV) eV.innerHTML = '<option value="0">其他 (預設)</option>' + opts;
        refreshCombos();      // m-vendor 等「可輸入關鍵字」的廠商選擇器
    }

    // ── 🔍 通用「可輸入關鍵字」下拉選擇器 ────────────────
    //   HTML（見 index.html）：
    //     <div class="combo" data-combo-for="欄位id">
    //       <input class="combo-input">        ← 輸入關鍵字／顯示已選名稱
    //       <button class="combo-toggle">▾</button>
    //       <input type="hidden" id="欄位id">  ← 實際值（既有程式直接讀 .value）
    //       <ul class="combo-list" id="欄位id-list"></ul>
    //       <div class="combo-hint" id="欄位id-hint"></div>
    //     </div>
    //   cfg：{ id, source(), label(), title(), sub(), search(), key()=item.id,
    //          emptyLabel, unit, hintSuffix, onPick() }
    const combos = {};
    const COMBO_MAX = 200;

    function setupCombo(cfg) {
        const wrap = document.querySelector('[data-combo-for="' + cfg.id + '"]');
        if (!wrap) return;
        const input = wrap.querySelector('.combo-input');
        const list = wrap.querySelector('.combo-list');
        const toggle = wrap.querySelector('.combo-toggle');
        const hint = document.getElementById(cfg.id + '-hint');
        if (!input || !list) return;
        const st = Object.assign({ wrap: wrap, input: input, list: list, hint: hint, rows: [], active: -1 }, cfg);
        combos[cfg.id] = st;

        input.addEventListener('focus', () => {
            if (comboSelectedLabel(cfg.id)) { try { input.select(); } catch (e) {} }
            renderCombo(cfg.id);
        });
        input.addEventListener('click', () => renderCombo(cfg.id));
        input.addEventListener('input', () => {
            const hidden = $(cfg.id);
            if (hidden) hidden.value = '';          // 重新輸入關鍵字＝取消先前選擇
            renderCombo(cfg.id);
            if (typeof st.onInput === 'function') { try { st.onInput(input.value || ''); } catch (e) { console.error(e); } }
        });
        input.addEventListener('keydown', (e) => handleComboKey(e, cfg.id));
        input.addEventListener('blur', () => setTimeout(() => hideCombo(cfg.id), 180));
        list.addEventListener('mousedown', (e) => e.preventDefault());
        if (toggle) toggle.addEventListener('click', () => {
            if (list.classList.contains('hidden')) { input.focus(); renderCombo(cfg.id); }
            else hideCombo(cfg.id);
        });
    }

    function comboItems(id) {
        const st = combos[id];
        if (!st) return [];
        let list = [];
        try { list = st.source() || []; } catch (e) { list = []; }
        return list.filter(x => x != null);
    }

    function comboKey(st, item) {
        const v = (typeof st.key === 'function') ? st.key(item) : item.id;
        return v == null ? '' : String(v);
    }

    function comboItemById(id, value) {
        const st = combos[id];
        if (!st) return null;
        const v = String(value == null ? '' : value);
        return comboItems(id).find(x => comboKey(st, x) === v) || null;
    }

    function comboSelectedLabel(id) {
        const st = combos[id];
        if (!st) return '';
        const hidden = $(id);
        const v = hidden ? String(hidden.value || '') : '';
        if (!v) return '';
        const item = comboItemById(id, v);
        return item ? st.label(item) : '';
    }

    function renderCombo(id) {
        const st = combos[id];
        if (!st) return;
        const hidden = $(id);
        const selectedValue = hidden ? String(hidden.value || '') : '';
        const items = comboItems(id);
        let raw = String(st.input.value || '').trim();
        if (selectedValue && raw && raw === comboSelectedLabel(id)) raw = '';   // 已選取時再點開＝顯示全部
        const tokens = raw ? raw.toLowerCase().split(/\s+/) : [];
        const matches = items.filter(item => {
            if (!tokens.length) return true;
            const hay = String((typeof st.search === 'function' ? st.search(item) : st.label(item)) || '').toLowerCase();
            return tokens.every(t => hay.indexOf(t) >= 0);
        });
        st.rows = matches.slice(0, COMBO_MAX);
        st.active = st.rows.length ? 0 : -1;

        if (!st.rows.length) {
            const noItemText = (typeof st.emptyText === 'function')
                ? st.emptyText(raw, items.length)
                : (items.length ? '找不到符合「' + raw + '」的' + (st.emptyLabel || '資料') : '目前沒有可選的' + (st.emptyLabel || '資料'));
            st.list.innerHTML = '<li class="combo-empty">' + esc(noItemText) + '</li>';
        } else {
            st.list.innerHTML = st.rows.map((item, i) => {
                const key = comboKey(st, item);
                const sub = (typeof st.sub === 'function') ? String(st.sub(item) || '') : '';
                return '<li class="combo-item' + (i === 0 ? ' active' : '') + (key === selectedValue ? ' selected' : '') + '" data-key="' + esc(key) + '" role="option">'
                    + '<span class="combo-name">' + esc(typeof st.title === 'function' ? st.title(item) : st.label(item)) + '</span>'
                    + (sub ? '<span class="combo-sub">' + esc(sub) + '</span>' : '') + '</li>';
            }).join('')
                + (matches.length > COMBO_MAX ? '<li class="combo-more">符合 ' + matches.length + ' 筆，僅顯示前 ' + COMBO_MAX + ' 筆，請輸入更多關鍵字</li>' : '');
        }

        st.list.querySelectorAll('.combo-item').forEach(li => {
            li.addEventListener('click', () => pickCombo(id, li.getAttribute('data-key')));
        });
        st.list.classList.remove('hidden');
        st.input.setAttribute('aria-expanded', 'true');
        if (st.hint) {
            const unit = st.unit || '筆';
            st.hint.classList.remove('hidden');
            st.hint.textContent = '符合 ' + matches.length + ' ' + unit + '／共 ' + items.length + ' ' + unit
                + (raw ? '' : (st.hintSuffix || '（可直接輸入關鍵字篩選）'));
        }
    }

    function hideCombo(id) {
        const st = combos[id];
        if (!st) return;
        st.list.classList.add('hidden');
        st.input.setAttribute('aria-expanded', 'false');
        if (st.hint) st.hint.classList.add('hidden');
        st.active = -1;
    }

    function pickCombo(id, key) {
        const st = combos[id];
        if (!st) return;
        const item = comboItemById(id, key);
        if (!item) return;
        const hidden = $(id);
        if (hidden) hidden.value = comboKey(st, item);
        st.input.value = st.label(item);
        hideCombo(id);
        if (hidden) hidden.dispatchEvent(new Event('change'));   // 既有 change 邏輯（例如轉移帶入）照常運作
        if (typeof st.onPick === 'function') { try { st.onPick(item); } catch (e) { console.error(e); } }
    }

    function handleComboKey(e, id) {
        const st = combos[id];
        if (!st) return;
        const open = !st.list.classList.contains('hidden');
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (!open) { renderCombo(id); return; }
            if (!st.rows.length) return;
            st.active = e.key === 'ArrowDown'
                ? Math.min(st.rows.length - 1, st.active + 1)
                : Math.max(0, st.active - 1);
            const items = st.list.querySelectorAll('.combo-item');
            items.forEach((li, i) => li.classList.toggle('active', i === st.active));
            if (items[st.active]) items[st.active].scrollIntoView({ block: 'nearest' });
        } else if (e.key === 'Enter') {
            if (!open) return;
            e.preventDefault();                                    // 避免直接送出表單
            if (st.active >= 0 && st.rows[st.active]) pickCombo(id, comboKey(st, st.rows[st.active]));
        } else if (e.key === 'Escape' || e.key === 'Tab') {
            hideCombo(id);
        }
    }

    function resetCombo(id) {
        const hidden = $(id);
        if (hidden) hidden.value = '';
        const st = combos[id];
        if (st) { st.input.value = ''; hideCombo(id); }
    }

    // 設定值但不觸發 onPick（例如由別處帶入既有資料）
    function setComboValue(id, value) {
        const st = combos[id];
        const hidden = $(id);
        if (!hidden) return;
        hidden.value = value == null ? '' : String(value);
        if (!st) return;
        const item = comboItemById(id, hidden.value);
        st.input.value = item ? st.label(item) : '';
        hideCombo(id);
    }

    // 資料來源更新後：保留仍存在的選擇，否則清空（已選項的名稱／部門也會跟著更新）
    function refreshCombos() {
        Object.keys(combos).forEach(id => {
            const st = combos[id];
            const hidden = $(id);
            const cur = hidden ? String(hidden.value || '') : '';
            if (!cur) return;
            const item = comboItemById(id, cur);
            if (!item) { resetCombo(id); return; }
            st.input.value = st.label(item);
        });
    }

    // ── 各頁面的選擇器設定 ──────────────────────────────
    function assetComboConfig(id) {
        return {
            id: id,
            source: () => state.assets,
            label: (a) => '[' + (a.asset_no || '') + '] ' + (a.name || '') + '（' + deptText(a.department) + '）',
            title: (a) => '[' + (a.asset_no || '') + '] ' + (a.name || ''),
            sub: (a) => [deptText(a.department), a.custodian ? '👤 ' + a.custodian : '', a.location ? '📍 ' + a.location : ''].filter(Boolean).join('　'),
            search: (a) => [a.asset_no, a.name, a.custodian, a.sn, a.location, a.category, catText(a.category), a.department, deptText(a.department)].join(' '),
            emptyLabel: '資產',
            unit: '筆',
            hintSuffix: '（輸入編號、名稱、保管窗口、位置可再篩選）'
        };
    }

    function vendorComboConfig(id, extra) {
        const base = {
            id: id,
            source: () => state.vendors,
            key: (v) => v.id,
            label: (v) => v.name || '',
            title: (v) => v.name || '',
            sub: (v) => [v.representative ? '👤 ' + v.representative : '', v.phone ? '📞 ' + v.phone : '', v.address ? '📍 ' + v.address : ''].filter(Boolean).join('　'),
            search: (v) => [v.name, v.representative, v.phone, v.address, v.service_items]
                .concat(vendorContractList(v).reduce((arr, c) => arr.concat([c.name, c.service_items]), []))
                .join(' '),
            emptyLabel: '廠商',
            unit: '家',
            hintSuffix: '（輸入名稱、服務專員、電話、地址可再篩選）'
        };
        return Object.assign(base, extra || {});
    }

    // 維護歷程「匯出廠商」：來源為維護紀錄中實際出現的廠商名稱
    function maintVendorNames() {
        const names = [];
        state.maint.forEach(r => {
            const n = String(r.vendor_name || '').trim();
            if (n && names.indexOf(n) < 0) names.push(n);
        });
        return names.sort((a, b) => a.localeCompare(b, 'zh-Hant'));
    }

    // 維護歷程看板：同一欄位同時做「篩選紀錄」與「選擇匯出廠商」
    function maintRecordComboConfig() {
        return {
            id: 'maint-export-vendor',
            source: () => maintVendorNames(),
            key: (n) => n,
            label: (n) => n,
            title: (n) => n,
            search: (n) => n,
            emptyLabel: '廠商',
            unit: '家',
            hintSuffix: '（直接輸入＝篩選紀錄；選取廠商＝鎖定該廠商並作為匯出對象）',
            emptyText: (raw) => (raw
                ? '找不到符合「' + raw + '」的廠商（已用此關鍵字篩選下方紀錄）'
                : '目前沒有可選的廠商。'),
            onInput: (raw) => {
                state.maintKeyword = raw || '';
                state.maintVendorFilter = '';
                resetPage('maint');
                renderMaint();
            },
            onPick: (name) => {
                state.maintVendorFilter = String(name || '');
                state.maintKeyword = '';
                resetPage('maint');
                renderMaint();
            }
        };
    }

    function fillAssetSelects() {
        refreshCombos();
    }

    // ── 資料載入 ───────────────────────────────────────
    async function loadAssets() {
        const res = await api('/api/assets');
        state.assets = res.assets || [];
        try {
            const l = await api('/api/locks?entity=asset');
            state.locks.asset = {};
            (l.locks || []).forEach(x => { state.locks.asset[x.id] = x.username; });
        } catch (e) { state.locks.asset = {}; }
        fillAssetSelects();
        renderAssetTable();
    }

    async function loadStats() {
        const s = await api('/api/stats');
        const cnt = (k) => { const f = (s.byStatus || []).find(x => x.status === k); return f ? f.c : 0; };
        const cards = [
            { label: '資產總數', value: s.total, cls: 'stat-blue' },
            { label: '使用中', value: cnt('active'), cls: 'stat-green' },
            { label: '庫存備用', value: cnt('inventory'), cls: 'stat-cyan' },
            { label: '維修中', value: cnt('repair'), cls: 'stat-orange' },
            { label: '已報廢', value: cnt('scrapped'), cls: 'stat-red' },
            { label: '待處理維修', value: s.pendingRepairs, cls: 'stat-orange' },
            { label: '廠商數', value: s.vendors, cls: 'stat-blue' },
            { label: '回收桶', value: s.recycle, cls: 'stat-gray' }
        ];
        const box = $('stat-cards');
        if (box) box.innerHTML = cards.map(c => `<div class="stat-card ${c.cls}"><div class="stat-value">${c.value}</div><div class="stat-label">${c.label}</div></div>`).join('');
    }

    async function loadVendors() {
        const res = await api('/api/vendors');
        state.vendors = res.vendors || [];
        try {
            const l = await api('/api/locks?entity=vendor');
            state.locks.vendor = {};
            (l.locks || []).forEach(x => { state.locks.vendor[x.id] = x.username; });
        } catch (e) { state.locks.vendor = {}; }
        fillVendorSelects();
        renderVendors();
    }

    async function loadRepairs() {
        const res = await api('/api/repairs');
        state.repairs = res.repairs || [];
        renderRepairs();
    }

    async function loadTransfers() {
        const res = await api('/api/transfers');
        state.transfers = res.transfers || [];
        renderTransfers();
    }

    async function loadMaint() {
        const res = await api('/api/vendor-maint');
        state.maint = res.records || [];
        renderMaint();
    }

    async function loadRecycle() {
        const res = await api('/api/recycle');
        state.recycle = res.assets || [];
        renderRecycle();
    }

    async function loadUsers() {
        const res = await api('/api/users');
        state.users = res.users || [];
        renderUsers();
    }

    // ── 總覽表格 ───────────────────────────────────────
    function assetMatches(a, kw) {
        if (!kw) return true;
        const hay = [a.asset_no, a.name, a.custodian, a.location, a.sn, a.spec_note, a.notes, a.vendor_name,
            deptText(a.department), catText(a.category)].join(' ').toLowerCase();
        return hay.indexOf(kw) >= 0;
    }

    function renderAssetTable() {
        const tbody = document.querySelector('#asset-table tbody');
        if (!tbody) return;
        const kw = state.keyword.trim().toLowerCase();
        const list = state.assets.filter(a => assetMatches(a, kw));
        const info = pageSlice('assets', list);
        tbody.innerHTML = '';
        const label = $('count-label');
        if (label) label.textContent = kw ? ('符合 ' + list.length + ' / ' + state.assets.length + ' 筆') : ('共 ' + state.assets.length + ' 筆');
        const empty = $('empty-state'); if (empty) empty.classList.toggle('hidden', list.length > 0);
        info.rows.forEach(item => {
            let notesHtml = item.notes ? esc(item.notes) : '<span class="muted">—</span>';
            if (item.status === 'scrapped' && item.scrap_reason) notesHtml += '<div style="color:#b91c1c;font-size:12px;margin-top:4px;">🚨 ' + esc(item.scrap_reason) + '</div>';
            const tr = document.createElement('tr');
            tr.innerHTML =
                '<td><span class="asset-no">' + esc(item.asset_no) + '</span></td>'
                + '<td><span class="dept">' + esc(deptText(item.department)) + '</span></td>'
                + '<td>' + lockIcon(item.id, 'asset') + '<a href="#" class="name-link">' + esc(item.name || '') + '</a></td>'
                + '<td>' + esc(catText(item.category)) + '</td>'
                + '<td>' + dash(item.custodian) + '</td>'
                + '<td>' + (item.vendor_name ? '🏢 ' + esc(item.vendor_name) : '<span class="muted">其他 (預設)</span>') + '</td>'
                + '<td style="text-align:center;">' + statusBadge(item.status) + '</td>'
                + '<td>' + (item.location ? '📍 ' + esc(item.location) : '<span class="muted">未標註</span>') + '</td>'
                + '<td style="font-size:12.5px;">' + dash(item.spec_note) + '</td>'
                + '<td style="font-size:12.5px;">' + notesHtml + '</td>';
            tr.querySelector('.name-link').addEventListener('click', (e) => { e.preventDefault(); openDetail(item.id); });
            tbody.appendChild(tr);
        });
        renderPager('pager-assets', 'assets', info, renderAssetTable);
    }

    function closeDetail() { $('detail-modal').classList.add('hidden'); }
    function closeEdit() {
        const id = state.lockedAsset;
        if (id) { post('/api/locks/release', { entity: 'asset', id: id }).catch(() => {}); state.lockedAsset = 0; }
        $('edit-modal').classList.add('hidden');
    }

    async function openDetail(id) {
        try {
            const res = await api('/api/assets/' + id);
            const a = res.asset || {};
            state.editingAssetId = a.id;
            $('modal-title').textContent = '📋 資產維運履歷 ｜ ' + (a.asset_no || '');
            $('modal-info').innerHTML =
                '<div><b>📦 設備名稱：</b>' + dash(a.name) + '</div>'
                + '<div><b>🏷️ 資產大類：</b>' + esc(catText(a.category)) + '</div>'
                + '<div><b>🏢 所屬部門：</b><span class="dept">' + esc(deptText(a.department)) + '</span></div>'
                + '<div><b>👤 保管窗口：</b>' + dash(a.custodian) + '</div>'
                + '<div><b>🏢 購買廠商：</b>' + (a.vendor_name ? esc(a.vendor_name) : '<span class="muted">其他 (預設)</span>') + '</div>'
                + '<div><b>🔢 原廠序列號：</b>' + dash(a.sn) + '</div>'
                + '<div><b>📊 當前狀態：</b>' + statusBadge(a.status) + '</div>'
                + '<div><b>📅 購置日期：</b>' + dash(a.purchase_date) + '</div>'
                + '<div><b>🛡️ 保固到期：</b>' + dash(a.warranty_date) + '</div>'
                + '<div><b>📍 實體擺放地點：</b>' + dash(a.location) + '</div>'
                + (a.spec_note ? '<div class="full"><b>🧾 資產規格/備註：</b>' + esc(a.spec_note) + '</div>' : '')
                + (a.notes ? '<div class="full"><b>📝 維運備註：</b>' + esc(a.notes) + '</div>' : '')
                + ((a.status === 'scrapped' && a.scrap_reason) ? '<div class="full" style="color:#b91c1c;"><b>🚨 報廢原因：</b>' + esc(a.scrap_reason) + '</div>' : '');

            const rep = res.repairs || [];
            $('modal-repairs').innerHTML = rep.length === 0 ? '<div class="mini-empty">本資產尚無維修紀錄。</div>' :
                rep.map(r => {
                    const stText = r.status === 'completed' ? '✅ 已完工' : (r.status === 'scrapped' ? '🚨 因報廢結案' : '🟡 維修中');
                    const cost = (r.cost && Number(r.cost) > 0) ? ('　｜　💰 ' + money(r.cost) + ' 元') : '';
                    return '<div class="mini-item"><div class="row1"><span>' + esc(r.fault_description || '(未填寫)') + '</span><span>' + stText + '</span></div>'
                        + '<div class="sub">🔧 ' + esc(r.repair_vendor || '未指定') + cost + '　｜　📅 送修 ' + esc(r.reported_date || '—') + '　完工 ' + esc(r.completed_date || '—') + '</div>'
                        + (r.notes ? '<div class="sub">📝 ' + esc(r.notes) + '</div>' : '') + '</div>';
                }).join('');

            const trs = res.transfers || [];
            $('modal-transfers').innerHTML = trs.length === 0 ? '<div class="mini-empty">本資產尚無轉移紀錄。</div>' :
                trs.map(t => {
                    const reason = [t.reason, t.notes].filter(x => x && String(x).trim()).join('　');
                    return '<div class="mini-item"><div class="row1"><span>🏢 ' + esc(deptText(t.from_department)) + ' → ' + esc(deptText(t.to_department)) + '</span><span>📅 ' + esc(t.transfer_date || '—') + '</span></div>'
                        + '<div class="sub">👤 ' + esc(t.from_custodian || '—') + ' → ' + esc(t.to_custodian || '—') + '　｜　📍 ' + esc(t.from_location || '—') + ' → ' + esc(t.to_location || '—') + '</div>'
                        + (reason ? '<div class="sub">📝 ' + esc(reason) + '</div>' : '') + '</div>';
                }).join('');

            const editBtn = $('modal-edit-btn');
            if (editBtn) editBtn.style.display = can('asset') ? '' : 'none';
            $('detail-modal').classList.remove('hidden');
        } catch (err) { toast('❌ 載入履歷失敗：' + err.message, 'err'); }
    }

    async function openEditFromDetail() {
        const a = state.assets.find(x => x.id === state.editingAssetId);
        if (!a) return;
        try {
            await post('/api/locks/acquire', { entity: 'asset', id: a.id });
            state.lockedAsset = a.id;
        } catch (err) {
            toast(err.message || '目前無法編輯（可能有人正在編輯）。', 'warn');
            return;
        }
        closeDetail();
        state.editingUpdatedAt = a.updated_at || '';
        $('edit-title').textContent = '✏️ 編輯資產 ｜ ' + a.asset_no;
        $('e-no').value = a.asset_no || '';
        $('e-name').value = a.name || '';
        $('e-sn').value = a.sn || '';
        $('e-vendor').value = String(a.vendor_id || 0);
        $('e-status').value = a.status || 'active';
        $('e-scrap').value = a.scrap_reason || '';
        $('e-purchase').value = (a.purchase_date || '').slice(0, 10);
        $('e-warranty').value = (a.warranty_date || '').slice(0, 10);
        $('e-spec').value = a.spec_note || '';
        $('e-notes').value = a.notes || '';
        $('edit-modal').classList.remove('hidden');
    }

    async function submitEditAsset(e) {
        e.preventDefault();
        const id = state.editingAssetId;
        if (!id) return;
        try {
            await put('/api/assets/' + id, {
                name: $('e-name').value.trim(), sn: $('e-sn').value.trim(),
                vendor_id: parseInt($('e-vendor').value, 10) || 0,
                status: $('e-status').value, scrap_reason: $('e-scrap').value.trim(),
                purchase_date: $('e-purchase').value, warranty_date: $('e-warranty').value,
                spec_note: $('e-spec').value.trim(), notes: $('e-notes').value.trim(),
                expectedUpdatedAt: state.editingUpdatedAt
            });
            closeEdit();
            toast('💾 資產已更新。', 'ok');
            await loadAssets();
        } catch (err) { toast('❌ ' + err.message, 'err'); }
    }

    async function deleteCurrentAsset() {
        const id = state.editingAssetId;
        if (!id) return;
        if (!confirmBox('🗑️ 確定要將此資產移至資源回收桶嗎？')) return;
        try {
            await del('/api/assets/' + id);
            closeEdit();
            toast('🗑️ 已移至資源回收桶。', 'ok');
            await loadAssets();
        } catch (err) { toast('❌ ' + err.message, 'err'); }
    }

    // ── 匯出 Excel ─────────────────────────────────────
    async function doExport() {
        const btn = $('export-btn');
        const old = btn.textContent;
        btn.disabled = true; btn.textContent = '⏳ 產生中...';
        try {
            const res = await fetch('/api/export/inventory.xlsx', { credentials: 'same-origin' });
            if (!res.ok) {
                let msg = '匯出失敗（HTTP ' + res.status + '）';
                try { const d = await res.json(); if (d && d.message) msg = d.message; } catch (e) {}
                throw new Error(msg);
            }
            const blob = await res.blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url; a.download = 'IT_資產盤點總表.xlsx';
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 8000);
            toast('✅ 盤點總表已開始下載（含條碼貼紙欄）', 'ok');
        } catch (err) {
            toast('❌ ' + (err.message || '匯出失敗'), 'err');
        } finally {
            btn.disabled = false; btn.textContent = old;
        }
    }

    // ── 維修 / 轉移列表 ────────────────────────────────
    function renderRepairs() {
        const tbody = document.querySelector('#repairs-table tbody');
        if (!tbody) return;
        const info = pageSlice('repairs', state.repairs);
        tbody.innerHTML = '';
        if (!state.repairs.length) { tbody.innerHTML = '<tr><td colspan="8" class="empty">目前沒有維修紀錄。</td></tr>'; renderPager('pager-repairs', 'repairs', info, renderRepairs); return; }
        info.rows.forEach(r => {
            const stText = r.status === 'completed' ? '<span class="badge badge-active">已完工</span>'
                : (r.status === 'scrapped' ? '<span class="badge badge-scrapped">因報廢結案</span>' : '<span class="badge badge-repair">維修中</span>');
            const tr = document.createElement('tr');
            tr.innerHTML = '<td><span class="asset-no">' + esc(r.asset_no) + '</span></td>'
                + '<td><strong>' + esc(r.asset_name || '') + '</strong><div class="sub">' + esc(r.fault_description || '') + (r.notes ? '　📝 ' + esc(r.notes) : '') + '</div></td>'
                + '<td>' + esc(r.repair_vendor || '未指定') + '</td>'
                + '<td>' + esc(r.reported_date || '—') + '</td>'
                + '<td>' + esc(r.completed_date || '—') + '</td>'
                + '<td style="text-align:right;">' + (Number(r.cost) > 0 ? money(r.cost) : '—') + '</td>'
                + '<td style="text-align:center;">' + stText + '</td>'
                + '<td style="text-align:center;white-space:nowrap;">'
                + (r.status === 'pending' ? '<button class="btn btn-success btn-sm" data-complete="' + r.id + '">✅ 完工</button> ' : '')
                + '<button class="btn btn-danger btn-sm" data-del-repair="' + r.id + '">🗑️</button></td>';
            tbody.appendChild(tr);
        });
        tbody.querySelectorAll('[data-complete]').forEach(btn => btn.addEventListener('click', () => completeRepair(Number(btn.getAttribute('data-complete')))));
        tbody.querySelectorAll('[data-del-repair]').forEach(btn => btn.addEventListener('click', () => removeRepair(Number(btn.getAttribute('data-del-repair')))));
        renderPager('pager-repairs', 'repairs', info, renderRepairs);
    }

    async function completeRepair(id) {
        if (!confirmBox('✅ 確認此維修已完工？資產狀態會回復為「使用中」。')) return;
        try { await post('/api/repairs/' + id + '/complete'); toast('✅ 已完工，資產回復使用中。', 'ok'); await Promise.all([loadRepairs(), loadAssets()]); }
        catch (err) { toast('❌ ' + err.message, 'err'); }
    }

    async function removeRepair(id) {
        if (!confirmBox('🗑️ 確定刪除此維修紀錄？')) return;
        try { await del('/api/repairs/' + id); toast('🗑️ 已刪除維修紀錄。', 'ok'); await loadRepairs(); }
        catch (err) { toast('❌ ' + err.message, 'err'); }
    }

    function renderTransfers() {
        const tbody = document.querySelector('#transfers-table tbody');
        if (!tbody) return;
        const info = pageSlice('transfers', state.transfers);
        tbody.innerHTML = '';
        if (!state.transfers.length) { tbody.innerHTML = '<tr><td colspan="7" class="empty">目前沒有轉移紀錄。</td></tr>'; renderPager('pager-transfers', 'transfers', info, renderTransfers); return; }
        info.rows.forEach(t => {
            const tr = document.createElement('tr');
            const reason = [t.reason, t.notes].filter(x => x && String(x).trim()).join('　');
            tr.innerHTML = '<td><span class="asset-no">' + esc(t.asset_no) + '</span></td>'
                + '<td>' + esc(t.asset_name || '') + '</td>'
                + '<td>' + esc(deptText(t.from_department)) + ' → <strong>' + esc(deptText(t.to_department)) + '</strong></td>'
                + '<td>' + esc(t.from_custodian || '—') + ' → <strong>' + esc(t.to_custodian || '—') + '</strong></td>'
                + '<td>' + esc(t.transfer_date || '—') + '</td>'
                + '<td class="sub">' + (reason ? esc(reason) : '—') + '</td>'
                + '<td style="text-align:center;"><button class="btn btn-danger btn-sm" data-del-transfer="' + t.id + '">🗑️ 刪除</button></td>';
            tbody.appendChild(tr);
        });
        tbody.querySelectorAll('[data-del-transfer]').forEach(btn => btn.addEventListener('click', () => removeTransfer(Number(btn.getAttribute('data-del-transfer')))));
        renderPager('pager-transfers', 'transfers', info, renderTransfers);
    }

    async function removeTransfer(id) {
        if (!confirmBox('🗑️ 確定刪除此轉移紀錄？（不會還原資產目前狀態）')) return;
        try { await del('/api/transfers/' + id); toast('🗑️ 已刪除轉移紀錄。', 'ok'); await loadTransfers(); }
        catch (err) { toast('❌ ' + err.message, 'err'); }
    }

    // ── 廠商 / 維護紀錄 / 回收桶 ───────────────────────
    // ── 廠商管理看板 ────────────────────────────────────
    // 取得廠商的所有合約（含舊資料相容）
    function vendorContractList(v) {
        if (!v) return [];
        if (Array.isArray(v.contracts) && v.contracts.length) return v.contracts;
        if (v.service_items || v.maint_start || v.maint_end) {
            return [{ name: '維護合約', service_items: v.service_items, maint_start: v.maint_start, maint_end: v.maint_end }];
        }
        return [];
    }

    function vendorMatches(v, kw) {
        if (!kw) return true;
        const hay = [v.name, v.representative, v.phone, v.address, v.service_items]
            .concat(vendorContractList(v).reduce((arr, c) => arr.concat([c.name, c.service_items]), []))
            .join(' ').toLowerCase();
        return hay.indexOf(kw) >= 0;
    }

    function vendorMaintBadge(start, end) {
        if (!end) return '<span class="badge badge-inventory">未設定截止日</span>';
        const today = new Date().toISOString().slice(0, 10);
        if (end < today) return '<span class="badge badge-scrapped">⚠️ 合約已到期</span>';
        const soonLimit = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);
        if (end <= soonLimit) return '<span class="badge badge-repair">🕒 60 天內到期</span>';
        return '<span class="badge badge-active">✅ 合約有效</span>';
    }

    // ── 多筆維護合約編輯列（每筆合約各自附加採購文件）──────
    //   row 元素 → 尚未上傳的 File[]（新增廠商時或合約列尚未存檔時）
    const pendingContractFiles = new WeakMap();

    function contractFileChipHtml(p) {
        return '<span class="c-file-chip" data-file-path="' + esc(p) + '" title="' + esc(fileBaseName(p)) + '">'
            + '<a href="/api/files?path=' + encodeURIComponent(p) + '" target="_blank" rel="noopener">📄 ' + esc(fileBaseName(p)) + '</a>'
            + '<button type="button" class="c-file-del" data-del-contract-file title="移除此附件">✕</button>'
            + '</span>';
    }

    function pendingContractChipHtml(f, idx) {
        const name = (f && f.name) ? f.name : ('檔案 ' + (idx + 1));
        return '<span class="c-file-chip pending" data-pending-index="' + idx + '" title="' + esc(name) + '（儲存後上傳）">'
            + '<span>⏳ ' + esc(name) + '</span>'
            + '<button type="button" class="c-file-del" data-del-pending-file="' + idx + '" title="取消此檔案">✕</button>'
            + '</span>';
    }

    function contractFileListHtml(paths, pending) {
        const list = Array.isArray(paths) ? paths : [];
        const wait = Array.isArray(pending) ? pending : [];
        if (!list.length && !wait.length) return '<span class="c-file-none">尚未附加文件</span>';
        return list.map(contractFileChipHtml).join('') + wait.map(pendingContractChipHtml).join('');
    }

    function renderContractFiles(row) {
        if (!row) return;
        const box = row.querySelector('.c-file-list');
        if (!box) return;
        box.innerHTML = contractFileListHtml(splitPaths(row.getAttribute('data-files')), pendingContractFiles.get(row) || []);
    }

    function contractRowHtml(c) {
        const d = c || {};
        const id = parseInt(d.id, 10) || 0;
        const start = String(d.maint_start || '').slice(0, 10);
        const end = String(d.maint_end || '').slice(0, 10);
        const files = splitPaths(d.files);
        return '<div class="contract-item" data-contract-row data-contract-id="' + (id || '') + '" data-files="' + esc(files.join(';')) + '">'
            + '<div class="contract-fields">'
            + '<div class="contract-field"><label>合約名稱</label><input type="text" class="c-name" placeholder="例：伺服器年度維護合約" value="' + esc(d.name || '') + '"></div>'
            + '<div class="contract-field"><label>維護範圍</label><input type="text" class="c-scope" placeholder="例：機房伺服器與網路設備" value="' + esc(d.service_items || '') + '"></div>'
            + '<div class="contract-field"><label>開始日</label><input type="date" class="c-start" value="' + esc(start) + '"></div>'
            + '<div class="contract-field"><label>截止日</label><input type="date" class="c-end" value="' + esc(end) + '"></div>'
            + '<div class="contract-actions"><button type="button" class="btn btn-danger btn-sm" data-remove-contract title="移除此筆合約">🗑️ 移除</button></div>'
            + '</div>'
            + '<div class="contract-files">'
            + '<div class="contract-files-head">'
            + '<span class="contract-files-title">📎 合約採購文件</span>'
            + '<button type="button" class="btn btn-ghost btn-sm" data-pick-contract-files title="選擇此筆合約的採購文件">＋ 選擇檔案</button>'
            + '<input type="file" class="c-file-input" multiple hidden>'
            + '</div>'
            + '<div class="c-file-list">' + contractFileListHtml(files, []) + '</div>'
            + '</div>'
            + '</div>';
    }

    function updateContractEmpty(box) {
        if (!box) return;
        const rows = box.querySelectorAll('[data-contract-row]');
        const empty = box.querySelector('.contract-empty');
        if (!rows.length) {
            if (!empty) box.insertAdjacentHTML('beforeend', '<div class="contract-empty">尚未新增合約；按「➕ 新增合約」即可建立第 1 筆。</div>');
        } else if (empty) empty.remove();
    }

    function renderContractRows(containerId, list) {
        const box = $(containerId);
        if (!box) return;
        const arr = Array.isArray(list) ? list : [];
        box.innerHTML = arr.map(c => contractRowHtml(c)).join('');
        updateContractEmpty(box);
    }

    function addContractRow(containerId, c) {
        const box = $(containerId);
        if (!box) return;
        const empty = box.querySelector('.contract-empty');
        if (empty) empty.remove();
        box.insertAdjacentHTML('beforeend', contractRowHtml(c || {}));
        const rows = box.querySelectorAll('[data-contract-row]');
        const last = rows[rows.length - 1];
        if (last) { const input = last.querySelector('.c-name'); if (input) input.focus(); }
    }

    // 收集合約欄位（含合約 id）與各列尚未上傳的檔案（順序與 contracts 一致）
    function collectContractDrafts(containerId) {
        const box = $(containerId);
        if (!box) return { contracts: [], pending: [] };
        const contracts = [];
        const pending = [];
        Array.prototype.slice.call(box.querySelectorAll('[data-contract-row]')).forEach(row => {
            const c = {
                name: String((row.querySelector('.c-name') || {}).value || '').trim(),
                service_items: String((row.querySelector('.c-scope') || {}).value || '').trim(),
                maint_start: String((row.querySelector('.c-start') || {}).value || ''),
                maint_end: String((row.querySelector('.c-end') || {}).value || '')
            };
            const id = parseInt(row.getAttribute('data-contract-id'), 10) || 0;
            if (id) c.id = id;
            const wait = (pendingContractFiles.get(row) || []).slice();
            if (!c.name && !c.service_items && !c.maint_start && !c.maint_end) return;
            contracts.push(c);
            pending.push(wait);
        });
        return { contracts: contracts, pending: pending };
    }

    // 有選附件卻沒填任何合約欄位 → 擋下儲存（否則檔案會無處可放）
    function findContractRowMissingFields(containerId) {
        const box = $(containerId);
        if (!box) return false;
        const rows = Array.prototype.slice.call(box.querySelectorAll('[data-contract-row]'));
        for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            if (!(pendingContractFiles.get(row) || []).length) continue;
            const hasAny = ['c-name', 'c-scope', 'c-start', 'c-end'].some(cls => {
                const el = row.querySelector('.' + cls);
                return el && String(el.value || '').trim() !== '';
            });
            if (!hasAny) return true;
        }
        return false;
    }

    // 儲存後把「尚未上傳」的合約附件送到對應的合約（依回傳的 contract_ids 對應）
    async function uploadPendingContractFiles(res, pending) {
        const ids = (res && Array.isArray(res.contract_ids)) ? res.contract_ids : [];
        const vendorId = (res && res.id) || 0;
        let uploaded = 0;
        let failed = 0;
        const tasks = Array.isArray(pending) ? pending : [];
        for (let i = 0; i < tasks.length; i++) {
            const files = tasks[i] || [];
            if (!files.length) continue;
            const cid = parseInt(ids[i], 10) || 0;
            if (!vendorId || !cid) { failed += files.length; continue; }
            try {
                const list = await readFilesAsBase64(files);
                await post('/api/vendors/' + vendorId + '/contracts/' + cid + '/files', { files: list });
                uploaded += list.length;
            } catch (err) {
                failed += files.length;
            }
        }
        return { uploaded: uploaded, failed: failed };
    }

    // 合約列的事件（選擇／取消附件、刪除既有附件、移除合約）
    function bindContractBox(containerId) {
        const box = $(containerId);
        if (!box) return;
        const boxVendorId = () => (containerId === 've-contracts') ? (parseInt($('ve-id').value, 10) || 0) : 0;

        box.addEventListener('click', async (e) => {
            const t = e.target;
            if (!t || !t.closest) return;
            const row = t.closest('[data-contract-row]');
            if (!row) return;

            if (t.closest('[data-remove-contract]')) {
                const pendingCount = (pendingContractFiles.get(row) || []).length;
                const existCount = splitPaths(row.getAttribute('data-files')).length;
                if (pendingCount + existCount > 0
                    && !confirmBox('此筆合約已附加 ' + (pendingCount + existCount) + ' 個檔案；移除並儲存後會一併刪除該合約與附件紀錄。確定移除？')) return;
                pendingContractFiles.delete(row);
                row.remove();
                updateContractEmpty(box);
                return;
            }

            if (t.closest('[data-pick-contract-files]')) {
                const input = row.querySelector('.c-file-input');
                if (input) input.click();
                return;
            }

            if (t.closest('[data-del-pending-file]')) {
                const idx = parseInt(t.closest('[data-del-pending-file]').getAttribute('data-del-pending-file'), 10) || 0;
                const list = (pendingContractFiles.get(row) || []).slice();
                list.splice(idx, 1);
                if (list.length) pendingContractFiles.set(row, list); else pendingContractFiles.delete(row);
                renderContractFiles(row);
                return;
            }

            const delBtn = t.closest('[data-del-contract-file]');
            if (delBtn) {
                const path = delBtn.getAttribute('data-file-path');
                const vendorId = boxVendorId();
                const contractId = parseInt(row.getAttribute('data-contract-id'), 10) || 0;
                if (!vendorId || !contractId) { toast('⚠️ 請先儲存廠商資料，再刪除附件。', 'warn'); return; }
                if (!confirmBox('🗑️ 確定要刪除此筆合約的附件檔案？')) return;
                try {
                    const res = await post('/api/vendors/' + vendorId + '/contracts/' + contractId + '/files/delete', { path: path });
                    row.setAttribute('data-files', ((res && res.files) || []).join(';'));
                    renderContractFiles(row);
                    await loadVendors();
                    toast('🗑️ 已刪除合約附件。', 'ok');
                } catch (err) { toast('❌ ' + err.message, 'err'); }
            }
        });

        box.addEventListener('change', async (e) => {
            const input = e.target && e.target.closest ? e.target.closest('.c-file-input') : null;
            if (!input || !input.files || !input.files.length) return;
            const row = input.closest('[data-contract-row]');
            const picked = Array.prototype.slice.call(input.files);
            input.value = '';
            if (!row) return;
            const vendorId = boxVendorId();
            const contractId = parseInt(row.getAttribute('data-contract-id'), 10) || 0;
            if (vendorId && contractId) {
                try {
                    const list = await readFilesAsBase64(picked);
                    const res = await post('/api/vendors/' + vendorId + '/contracts/' + contractId + '/files', { files: list });
                    row.setAttribute('data-files', ((res && res.files) || []).join(';'));
                    renderContractFiles(row);
                    await loadVendors();
                    toast('📎 已上傳 ' + list.length + ' 個合約附件。', 'ok');
                } catch (err) { toast('❌ 上傳失敗：' + err.message, 'err'); }
                return;
            }
            const cur = (pendingContractFiles.get(row) || []).concat(picked);
            pendingContractFiles.set(row, cur);
            renderContractFiles(row);
            toast('📎 已選擇 ' + picked.length + ' 個檔案，按「儲存」後會自動上傳。', 'info');
        });
    }

    function vendorContractCell(v) {
        const list = vendorContractList(v);
        if (!list.length) return '<span class="badge badge-inventory">未設定合約</span>';
        return '<div class="vendor-contract-list">' + list.map(c => {
            const name = c.name ? esc(c.name) : '<span class="muted">（未命名合約）</span>';
            const period = (c.maint_start || c.maint_end)
                ? (esc(c.maint_start || '未設定') + ' ~ ' + esc(c.maint_end || '未設定'))
                : '<span class="muted">未設定</span>';
            const fileCount = splitPaths(c.files).length;
            return '<div class="vendor-contract">'
                + '<div class="vendor-contract-head"><span>' + name + '</span>' + vendorMaintBadge(c.maint_start, c.maint_end) + '</div>'
                + '<div class="sub">📅 ' + period + '</div>'
                + (c.service_items ? '<div class="sub">💡 ' + esc(c.service_items) + '</div>' : '')
                + (fileCount ? '<div class="sub">📎 採購文件 ' + fileCount + ' 份</div>' : '')
                + '</div>';
        }).join('') + '</div>';
    }

    function renderVendors() {
        const tbody = document.querySelector('#vendors-table tbody');
        if (!tbody) return;
        const kw = String(state.vendorKeyword || '').trim().toLowerCase();
        const list = state.vendors.filter(v => vendorMatches(v, kw));
        const info = pageSlice('vendors', list);
        tbody.innerHTML = '';
        const label = $('vendor-count-label');
        if (label) label.textContent = kw ? ('符合 ' + list.length + ' / ' + state.vendors.length + ' 家') : ('共 ' + state.vendors.length + ' 家');
        const empty = $('vendors-empty'); if (empty) empty.classList.toggle('hidden', list.length > 0);
        if (!list.length) { renderPager('pager-vendors', 'vendors', info, renderVendors); return; }
        info.rows.forEach(v => {
            const nda = v.has_nda ? '<span class="badge badge-active">已簽署</span>' : '<span class="badge badge-scrapped">未簽署</span>';
            const tr = document.createElement('tr');
            tr.innerHTML = '<td>' + lockIcon(v.id, 'vendor') + '<a href="#" class="name-link" data-view-vendor="' + v.id + '" title="點擊查看完整資訊">' + esc(v.name) + '</a>' + (v.address ? '<div class="sub">' + esc(v.address) + '</div>' : '') + '</td>'
                + '<td>' + dash(v.representative) + '</td>'
                + '<td>' + dash(v.phone) + '</td>'
                + '<td style="text-align:center;">' + nda + '</td>'
                + '<td style="font-size:12px;">' + vendorContractCell(v) + '</td>'
                + '<td style="text-align:center;white-space:nowrap;">'
                + '<button class="btn btn-primary btn-sm" data-view-vendor="' + v.id + '" title="查看廠商完整資訊與附件">🔍 檢視</button> '
                + '<button class="btn btn-ghost btn-sm" data-goto-edit="' + v.id + '" title="帶入廠商資料維護頁">✏️ 維護</button> '
                + '<button class="btn btn-danger btn-sm" data-del-vendor="' + v.id + '" title="刪除廠商">🗑️</button></td>';
            tbody.appendChild(tr);
        });
        tbody.querySelectorAll('[data-view-vendor]').forEach(a => a.addEventListener('click', (e) => { e.preventDefault(); openVendorDetail(Number(a.getAttribute('data-view-vendor'))); }));
        tbody.querySelectorAll('[data-goto-edit]').forEach(btn => btn.addEventListener('click', () => gotoVendorEdit(Number(btn.getAttribute('data-goto-edit')))));
        tbody.querySelectorAll('[data-files-vendor]').forEach(btn => btn.addEventListener('click', () => openVendorFiles(Number(btn.getAttribute('data-files-vendor')))));
        tbody.querySelectorAll('[data-del-vendor]').forEach(btn => btn.addEventListener('click', () => removeVendor(Number(btn.getAttribute('data-del-vendor')))));
        renderPager('pager-vendors', 'vendors', info, renderVendors);
    }

    function renderVendorStats() {
        const box = $('vendor-stats');
        if (!box) return;
        const total = state.vendors.length;
        const noNda = state.vendors.filter(v => !v.has_nda).length;
        const today = new Date().toISOString().slice(0, 10);
        const soonLimit = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);
        const allContracts = state.vendors.reduce((arr, v) => arr.concat(vendorContractList(v)), []);
        const soon = allContracts.filter(c => c.maint_end && c.maint_end >= today && c.maint_end <= soonLimit).length;
        const expired = allContracts.filter(c => c.maint_end && c.maint_end < today).length;
        const cards = [
            { label: '廠商總數', value: total, cls: 'stat-blue' },
            { label: '未簽 NDA', value: noNda, cls: 'stat-red' },
            { label: '合約 60 天內到期（筆）', value: soon, cls: 'stat-orange' },
            { label: '合約已到期（筆）', value: expired, cls: 'stat-gray' }
        ];
        box.innerHTML = cards.map(c => '<div class="stat-card ' + c.cls + '"><div class="stat-value">' + c.value + '</div><div class="stat-label">' + c.label + '</div></div>').join('');
    }

    // ── 廠商資料維護（獨立頁面）────────────────────────
    async function gotoVendorEdit(id) {
        state.pendingVendorId = id;
        await showPage('vendor-edit');
    }

    // 清單更新後同步選擇器；若由「廠商管理看板」帶入，自動載入該廠商
    function renderVendorPicker() {
        refreshCombos();
        const target = state.pendingVendorId;
        if (!target) return;
        state.pendingVendorId = 0;
        const v = state.vendors.find(x => x.id === Number(target));
        if (!v) return;
        setComboValue('vendor-edit-select', v.id);
        loadVendorIntoEdit(v.id);
    }

    async function loadVendorIntoEdit(id) {
        const v = state.vendors.find(x => x.id === Number(id));
        if (!v) { toast('⚠️ 請先選擇廠商。', 'warn'); return; }
        if (state.lockedVendor && state.lockedVendor !== v.id) {
            await post('/api/locks/release', { entity: 'vendor', id: state.lockedVendor }).catch(() => {});
            state.lockedVendor = 0;
        }
        try {
            await post('/api/locks/acquire', { entity: 'vendor', id: v.id });
            state.lockedVendor = v.id;
        } catch (err) { toast(err.message, 'warn'); return; }
        $('ve-id').value = v.id;
        $('ve-name').value = v.name || '';
        $('ve-rep').value = v.representative || '';
        $('ve-phone').value = v.phone || '';
        $('ve-address').value = v.address || '';
        $('ve-nda').value = String(v.has_nda ? 1 : 0);
        const list = vendorContractList(v);
        renderContractRows('ve-contracts', list.length ? list : [{}]);
        $('form-vendor-edit').classList.remove('hidden');
        const note = $('vendor-edit-note');
        if (note) { note.className = 'tip-mini'; note.textContent = '✏️ 正在維護：' + v.name + '（已取得編輯鎖，其他人無法同時編輯）'; }
        setComboValue('vendor-edit-select', v.id);
    }

    function clearVendorEditForm() {
        if (state.lockedVendor) {
            post('/api/locks/release', { entity: 'vendor', id: state.lockedVendor }).catch(() => {});
            state.lockedVendor = 0;
        }
        ['ve-id', 've-name', 've-rep', 've-phone', 've-address'].forEach(id => { const el = $(id); if (el) el.value = ''; });
        const nda = $('ve-nda'); if (nda) nda.value = '1';
        renderContractRows('ve-contracts', []);
        const f = $('form-vendor-edit'); if (f) f.classList.add('hidden');
        const note = $('vendor-edit-note');
        if (note) { note.className = 'tip-mini'; note.textContent = 'ℹ️ 請先選擇要維護的廠商（也可從「📊 廠商管理看板」按 ✏️ 直接帶入）。'; }
    }

    async function submitVendorEdit(e) {
        e.preventDefault();
        const id = parseInt($('ve-id').value, 10) || 0;
        if (!id) { toast('⚠️ 請先選擇廠商。', 'warn'); return; }
        if (findContractRowMissingFields('ve-contracts')) {
            toast('⚠️ 有合約只選了附件、尚未填寫合約名稱／維護範圍，請先補上合約資料再儲存。', 'warn');
            return;
        }
        const draft = collectContractDrafts('ve-contracts');
        try {
            const res = await put('/api/vendors/' + id, {
                name: $('ve-name').value.trim(),
                representative: $('ve-rep').value.trim(),
                phone: $('ve-phone').value.trim(),
                address: $('ve-address').value.trim(),
                has_nda: $('ve-nda').value === '1',
                contracts: draft.contracts
            });
            const up = await uploadPendingContractFiles(res, draft.pending);
            toast('💾 廠商資料已更新。' + (up.uploaded ? '（已上傳 ' + up.uploaded + ' 個合約附件）' : ''), 'ok');
            if (up.failed) toast('⚠️ 有 ' + up.failed + ' 個合約附件上傳失敗，請重新選擇後再儲存。', 'warn');
            state.lockedVendor = 0;
            await loadVendors();
            clearVendorEditForm();
        } catch (err) { toast('❌ ' + err.message, 'err'); }
    }

    async function deleteVendorFromEdit() {
        const id = parseInt($('ve-id').value, 10) || 0;
        if (!id) return;
        const v = state.vendors.find(x => x.id === id);
        if (!confirmBox('🗑️ 確定要註銷「' + (v ? v.name : '') + '」？\n（相關資產會改為「其他 (預設)」，維護紀錄一併刪除）')) return;
        try {
            await del('/api/vendors/' + id);
            toast('🗑️ 已註銷廠商。', 'ok');
            state.lockedVendor = 0;
            clearVendorEditForm();
            await loadVendors();
            await showPage('vendor-board');
        } catch (err) { toast('❌ ' + err.message, 'err'); }
    }

    function clearVendorForm() {
        ['v-name', 'v-rep', 'v-phone', 'v-address'].forEach(id => { const el = $(id); if (el) el.value = ''; });
        const nda = $('v-nda'); if (nda) nda.value = '1';
        renderContractRows('v-contracts', [{}]);
    }


    async function removeVendor(id) {
        if (!confirmBox('🗑️ 確定要刪除此廠商？\n（相關資產會改為「其他 (預設)」，維護紀錄一併刪除）')) return;
        try { await del('/api/vendors/' + id); toast('🗑️ 已刪除廠商。', 'ok'); await Promise.all([loadVendors(), loadMaint()]); }
        catch (err) { toast('❌ ' + err.message, 'err'); }
    }

    function renderMaintStats() {
        const now = new Date();
        const ym = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
        const set = (id, val) => { const el = $(id); if (el) el.textContent = String(val); };
        set('maint-stat-total', state.maint.length);
        set('maint-stat-month', state.maint.filter(r => String(r.maint_date || '').startsWith(ym)).length);
        set('maint-stat-signed', state.maint.filter(r => Number(r.signed) === 1).length);
        set('maint-stat-unsigned', state.maint.filter(r => Number(r.signed) !== 1).length);
        set('maint-stat-cost', money(state.maint.reduce((s, r) => s + (parseFloat(r.cost) || 0), 0)));
    }

    function renderMaintExportVendors() {
        refreshCombos();      // 匯出廠商（與搜尋共用同一欄位）
    }

    function renderMaint() {
        const tbody = document.querySelector('#maint-table tbody');
        if (!tbody) return;
        const kw = String(state.maintKeyword || '').trim().toLowerCase();
        const tokens = kw ? kw.split(/\s+/) : [];
        const vendorFilter = String(state.maintVendorFilter || '').trim();
        const list = state.maint.filter(r => {
            if (vendorFilter) return String(r.vendor_name || '').trim() === vendorFilter;
            if (!tokens.length) return true;
            const hay = [r.vendor_name, r.equipment, r.equipment_sn, r.maint_type, r.content, r.notes, r.handler]
                .map(v => String(v == null ? '' : v).toLowerCase()).join(' ');
            return tokens.every(t => hay.indexOf(t) >= 0);
        }).sort((a, b) => {
            const da = String(a.maint_date || ''), db = String(b.maint_date || '');
            const cmp = da.localeCompare(db);
            return state.maintSort === 'asc' ? cmp : -cmp;
        });
        const info = pageSlice('maint', list);
        const sortBtn = $('maint-sort-btn');
        if (sortBtn) sortBtn.textContent = state.maintSort === 'asc' ? '▲' : '▼';

        tbody.innerHTML = '';
        const label = $('maint-count-label');
        if (label) {
            label.textContent = (vendorFilter || kw)
                ? ('符合 ' + list.length + ' / ' + state.maint.length + ' 筆')
                : ('共 ' + state.maint.length + ' 筆');
        }
        const empty = $('maint-empty');
        if (empty) {
            empty.classList.toggle('hidden', list.length > 0);
            empty.textContent = (vendorFilter || kw)
                ? ('找不到符合「' + (vendorFilter || kw) + '」的維護紀錄。')
                : '目前沒有維護紀錄。';
        }
        renderMaintStats();
        renderMaintExportVendors();
        if (!list.length) { renderPager('pager-maint', 'maint', info, renderMaint); return; }

        info.rows.forEach(r => {
            const tr = document.createElement('tr');
            const docCnt = splitPaths(r.doc_files).length;
            const content = [r.content, r.notes].filter(x => x && String(x).trim()).join('　');
            const signed = Number(r.signed) === 1
                ? '<span class="badge badge-active" style="white-space:nowrap;">✍️ 已簽收</span>'
                : '<span class="badge badge-scrapped" style="white-space:nowrap;">⏳ 未簽收</span>';
            const docBadge = docCnt
                ? '<span class="badge badge-inventory" style="white-space:nowrap;">📎 ' + docCnt + ' 份</span>'
                : '<span class="muted" style="font-size:12px;white-space:nowrap;">無單據</span>';
            tr.innerHTML = '<td><strong>' + esc(r.maint_date || '—') + '</strong></td>'
                + '<td>' + ((r.vendor_id && state.vendors.some(x => x.id === r.vendor_id))
                    ? '<a href="#" class="name-link" data-view-vendor="' + r.vendor_id + '" title="點擊查看廠商完整資訊">' + esc(r.vendor_name || '') + '</a>'
                    : esc(r.vendor_name || '')) + '</td>'
                + '<td><strong>' + esc(r.equipment || '') + '</strong>' + (r.equipment_sn ? ' <span class="sub">(' + esc(r.equipment_sn) + ')</span>' : '')
                + (content ? '<div class="sub">' + esc(content) + '</div>' : '') + '</td>'
                + '<td><span class="sub" style="font-size:12.5px;">' + esc(r.maint_type || '—') + '</span></td>'
                + '<td>' + dash(r.handler) + '</td>'
                + '<td style="text-align:right;">' + (Number(r.cost) > 0 ? money(r.cost) : '0') + '</td>'
                + '<td style="text-align:center;">' + signed + '</td>'
                + '<td style="text-align:center;">' + docBadge + '</td>'
                + '<td style="text-align:center;white-space:nowrap;">'
                + '<button class="btn btn-primary btn-sm" data-maint-view="' + r.id + '" title="查看維護紀錄明細與單據">🔍 檢視</button> '
                + '<button class="btn btn-danger btn-sm" data-del-maint="' + r.id + '" title="刪除維護紀錄">🗑️</button></td>';
            tbody.appendChild(tr);
        });
        tbody.querySelectorAll('[data-maint-view]').forEach(btn => btn.addEventListener('click', () => openMaintDetail(Number(btn.getAttribute('data-maint-view')))));
        tbody.querySelectorAll('[data-files-maint]').forEach(btn => btn.addEventListener('click', () => openMaintDocs(Number(btn.getAttribute('data-files-maint')))));
        tbody.querySelectorAll('[data-view-vendor]').forEach(a => a.addEventListener('click', (e) => { e.preventDefault(); openVendorDetail(Number(a.getAttribute('data-view-vendor'))); }));
        tbody.querySelectorAll('[data-del-maint]').forEach(btn => btn.addEventListener('click', () => removeMaint(Number(btn.getAttribute('data-del-maint')))));
        renderPager('pager-maint', 'maint', info, renderMaint);
    }

    async function exportMaintByVendor() {
        const sel = $('maint-export-vendor');
        const name = sel ? String(sel.value || '').trim() : '';
        const url = '/api/export/vendor-maint.xlsx' + (name ? '?name=' + encodeURIComponent(name) : '');
        const fallback = '廠商維護歷程' + (name ? '_' + name : '') + '.xlsx';
        try { await downloadBlob(url, fallback); toast('📥 維護歷程已開始下載' + (name ? '（' + name + '）' : ''), 'ok'); }
        catch (err) { toast('❌ ' + err.message, 'err'); }
    }


    async function removeMaint(id) {
        if (!confirmBox('🗑️ 確定刪除此維護紀錄？')) return;
        try { await del('/api/vendor-maint/' + id); toast('🗑️ 已刪除維護紀錄。', 'ok'); await loadMaint(); }
        catch (err) { toast('❌ ' + err.message, 'err'); }
    }

    function renderRecycle() {
        const tbody = document.querySelector('#recycle-table tbody');
        if (!tbody) return;
        const kw = String(state.recycleKeyword || '').trim().toLowerCase();
        const tokens = kw ? kw.split(/\s+/) : [];
        const list = state.recycle.filter(a => {
            if (!tokens.length) return true;
            const hay = [a.asset_no, a.name, a.custodian, a.sn, a.location, a.department, deptText(a.department), a.category, catText(a.category)]
                .map(v => String(v == null ? '' : v).toLowerCase()).join(' ');
            return tokens.every(t => hay.indexOf(t) >= 0);
        });
        const info = pageSlice('recycle', list);
        tbody.innerHTML = '';
        const countLabel = $('recycle-count-label');
        if (countLabel) {
            countLabel.textContent = state.recycle.length
                ? (kw ? ('符合 ' + list.length + ' / ' + state.recycle.length + ' 筆') : ('共 ' + state.recycle.length + ' 筆'))
                : '—';
        }
        const purgeAllBtn = $('purge-all-btn');
        if (purgeAllBtn && !purgeAllBtn.classList.contains('hidden')) purgeAllBtn.disabled = !state.recycle.length;
        const empty = $('recycle-empty');
        if (empty) {
            empty.classList.toggle('hidden', list.length > 0);
            empty.textContent = state.recycle.length ? ('找不到符合「' + kw + '」的資產。') : '回收桶目前是空的。';
        }
        if (!list.length) { renderPager('pager-recycle', 'recycle', info, renderRecycle); return; }
        info.rows.forEach(a => {
            const tr = document.createElement('tr');
            tr.innerHTML = '<td><span class="asset-no">' + esc(a.asset_no) + '</span></td>'
                + '<td>' + esc(a.name || '') + '</td>'
                + '<td><span class="dept">' + esc(deptText(a.department)) + '</span></td>'
                + '<td>' + esc(catText(a.category)) + '</td>'
                + '<td>' + dash(a.custodian) + '</td>'
                + '<td style="text-align:center;white-space:nowrap;">'
                + '<button class="btn btn-success btn-sm" data-restore="' + a.id + '" title="還原到總覽">🔄 還原</button> '
                + '<button class="btn btn-danger btn-sm" data-purge="' + a.id + '" title="永久刪除（無法復原）">🗑️ 永久刪除</button></td>';
            tbody.appendChild(tr);
        });
        tbody.querySelectorAll('[data-restore]').forEach(btn => btn.addEventListener('click', () => restoreAsset(Number(btn.getAttribute('data-restore')))));
        tbody.querySelectorAll('[data-purge]').forEach(btn => btn.addEventListener('click', () => purgeAsset(Number(btn.getAttribute('data-purge')))));
        renderPager('pager-recycle', 'recycle', info, renderRecycle);
    }

    async function restoreAsset(id) {
        if (!confirmBox('🔄 確定要將此資產還原到總覽？')) return;
        try { await post('/api/assets/' + id + '/restore'); toast('🔄 已還原資產。', 'ok'); await loadRecycle(); loadStats().catch(() => {}); }
        catch (err) { toast('❌ ' + err.message, 'err'); }
    }

    // 🗑️ 回收桶：個別永久刪除
    async function purgeAsset(id) {
        const a = state.recycle.find(x => x.id === id);
        const who = a ? (a.asset_no + '（' + (a.name || '') + '）') : ('#' + id);
        if (!confirmBox('🗑️ 確定「永久刪除」這筆資產？\n\n' + who + '\n\n該資產的維修／轉移／履歷紀錄會一併刪除，且無法復原。\n（若只是要隱藏，請保留在回收桶或按「🔄 還原」）')) return;
        try {
            await del('/api/assets/' + id + '/purge');
            toast('🗑️ 已永久刪除資產。', 'ok');
            await loadRecycle();
            loadStats().catch(() => {});
        } catch (err) { toast('❌ ' + err.message, 'err'); }
    }

    // 🧹 回收桶：全部清空（僅系統管理員）
    async function purgeAllRecycle() {
        const n = state.recycle.length;
        if (!n) { toast('ℹ️ 回收桶目前是空的。', 'info'); return; }
        if (!confirmBox('🧹 確定要「清空資源回收桶」？\n\n共 ' + n + ' 筆資產會被永久刪除，其維修／轉移／履歷紀錄也會一併刪除。')) return;
        if (!confirmBox('⚠️ 最後確認：永久刪除 ' + n + ' 筆資產，此操作無法復原，確定執行？')) return;
        const btn = $('purge-all-btn');
        const old = btn ? btn.textContent : '';
        if (btn) { btn.disabled = true; btn.textContent = '⏳ 清除中...'; }
        try {
            const res = await post('/api/recycle/purge-all', { confirm: 'PURGE' });
            toast('🧹 已清空回收桶（刪除 ' + (res.purged || 0) + ' 筆）。', 'ok');
            await loadRecycle();
            loadStats().catch(() => {});
        } catch (err) {
            toast('❌ ' + err.message, 'err');
        } finally {
            if (btn) { btn.textContent = old; btn.disabled = !state.recycle.length; }
        }
    }

    // ── 欄位管理 ───────────────────────────────────────
    function renderFields() {
        const catBody = document.querySelector('#fields-cat-table tbody');
        if (catBody) {
            catBody.innerHTML = state.catOpts.length ? '' : '<tr><td colspan="3" class="empty">尚無選項。</td></tr>';
            state.catOpts.forEach(o => {
                const tr = document.createElement('tr');
                tr.innerHTML = '<td>' + esc(o.label) + '</td><td>' + esc(o.code) + '</td>'
                    + '<td style="text-align:center;"><button class="btn btn-danger btn-sm" data-del-field="' + o.id + '">🗑️</button></td>';
                catBody.appendChild(tr);
            });
            catBody.querySelectorAll('[data-del-field]').forEach(btn => btn.addEventListener('click', () => removeField(Number(btn.getAttribute('data-del-field')))));
        }
        const depBody = document.querySelector('#fields-dep-table tbody');
        if (depBody) {
            depBody.innerHTML = state.depOpts.length ? '' : '<tr><td colspan="3" class="empty">尚無選項。</td></tr>';
            state.depOpts.forEach(o => {
                const tr = document.createElement('tr');
                tr.innerHTML = '<td>' + esc(o.label) + '</td><td>' + esc(o.code) + '</td>'
                    + '<td style="text-align:center;"><button class="btn btn-danger btn-sm" data-del-field="' + o.id + '">🗑️</button></td>';
                depBody.appendChild(tr);
            });
            depBody.querySelectorAll('[data-del-field]').forEach(btn => btn.addEventListener('click', () => removeField(Number(btn.getAttribute('data-del-field')))));
        }
    }

    async function addField(type) {
        const label = $(type === 'category' ? 'fc-label' : 'fd-label').value.trim();
        const code = $(type === 'category' ? 'fc-code' : 'fd-code').value.trim().toUpperCase();
        if (!label || !code) { toast('⚠️ 請填寫名稱與代號。', 'warn'); return; }
        try {
            await post('/api/field-options', { type: type, label: label, code: code });
            toast('✅ 已新增' + (type === 'category' ? '資產大類' : '部門') + '：' + label + '（' + code + '）', 'ok');
            $(type === 'category' ? 'fc-label' : 'fd-label').value = '';
            $(type === 'category' ? 'fc-code' : 'fd-code').value = '';
            await loadFieldOptions();
            renderFields();
        } catch (err) { toast('❌ ' + err.message, 'err'); }
    }

    async function removeField(id) {
        if (!confirmBox('🗑️ 確定刪除此選項？（既有資產不受影響，但之後新增時無法再選用）')) return;
        try { await del('/api/field-options/' + id); toast('🗑️ 已刪除選項。', 'ok'); await loadFieldOptions(); renderFields(); }
        catch (err) { toast('❌ ' + err.message, 'err'); }
    }

    // ── 帳號管理 ───────────────────────────────────────
    function renderUsers() {
        const tbody = document.querySelector('#users-table tbody');
        if (!tbody) return;
        const info = pageSlice('users', state.users);
        tbody.innerHTML = '';
        if (!state.users.length) { tbody.innerHTML = '<tr><td colspan="6" class="empty">尚無帳號。</td></tr>'; renderPager('pager-users', 'users', info, renderUsers); return; }
        info.rows.forEach(u => {
            const self = state.user && u.id === state.user.id;
            const perms = (Array.isArray(u.perms) && u.perms.length) ? u.perms : (u.role === 'admin' ? ['all'] : ['query']);
            const roleBadge = perms.map(p => '<span class="role-pill ' + (PERM_BADGE[p] || 'role-user') + '">' + (PERM_LABELS[p] || p) + '</span>').join(' ');
            const activeBadge = u.is_active ? '<span class="badge badge-active">啟用</span>' : '<span class="badge badge-scrapped">停用</span>';
            const tr = document.createElement('tr');
            tr.innerHTML = '<td><strong>' + esc(u.username) + '</strong>' + (self ? '<div class="sub" style="color:#2563eb;">（目前登入）</div>' : '') + '</td>'
                + '<td>' + esc(u.display_name || '') + '</td>'
                + '<td style="text-align:center;line-height:1.9;">' + roleBadge + '</td>'
                + '<td style="text-align:center;">' + activeBadge + '</td>'
                + '<td style="font-size:12px;" class="sub">' + (u.last_login ? esc(String(u.last_login).slice(0, 19).replace('T', ' ')) : '—') + '</td>'
                + '<td style="text-align:center;white-space:nowrap;">'
                + '<button class="btn btn-ghost btn-sm" data-edit-user="' + u.id + '">✏️</button> '
                + '<button class="btn btn-primary btn-sm" data-reset-pw="' + u.id + '">🔑</button> '
                + '<button class="btn btn-sm" style="background:' + (u.is_active ? '#f59e0b' : '#10b981') + ';color:#fff;" data-toggle-active="' + u.id + '">' + (u.is_active ? '⛔' : '✅') + '</button> '
                + '<button class="btn btn-danger btn-sm" data-del-user="' + u.id + '">🗑️</button></td>';
            tbody.appendChild(tr);
        });
        tbody.querySelectorAll('[data-edit-user]').forEach(b => b.addEventListener('click', () => startEditUser(Number(b.getAttribute('data-edit-user')))));
        tbody.querySelectorAll('[data-reset-pw]').forEach(b => b.addEventListener('click', () => resetUserPassword(Number(b.getAttribute('data-reset-pw')))));
        tbody.querySelectorAll('[data-toggle-active]').forEach(b => b.addEventListener('click', () => toggleActive(Number(b.getAttribute('data-toggle-active')))));
        tbody.querySelectorAll('[data-del-user]').forEach(b => b.addEventListener('click', () => removeUser(Number(b.getAttribute('data-del-user')))));
        renderPager('pager-users', 'users', info, renderUsers);
    }

    // 權限勾選：全功能 與 其他項目互斥
    function setUserPermChecks(list) {
        const perms = Array.isArray(list) ? list : String(list || '').split(',');
        ['all', 'query', 'vendor', 'asset'].forEach(p => {
            const el = $('u-perm-' + p);
            if (el) el.checked = perms.indexOf(p) >= 0;
        });
    }
    function getCheckedPerms() {
        const out = [];
        ['all', 'query', 'vendor', 'asset'].forEach(p => { const el = $('u-perm-' + p); if (el && el.checked) out.push(p); });
        if (out.indexOf('all') >= 0) return ['all'];
        return out;
    }
    function bindPermChecks() {
        const ids = ['all', 'query', 'vendor', 'asset'];
        ids.forEach(p => {
            const el = $('u-perm-' + p);
            if (!el) return;
            el.addEventListener('change', () => {
                if (p === 'all' && el.checked) {
                    ids.filter(x => x !== 'all').forEach(x => { const o = $('u-perm-' + x); if (o) o.checked = false; });
                } else if (p !== 'all' && el.checked) {
                    const a = $('u-perm-all'); if (a) a.checked = false;
                }
                if (!getCheckedPerms().length) el.checked = true;   // 至少保留一項
            });
        });
    }

    function startEditUser(id) {
        if (!can('all')) return;
        const u = state.users.find(x => x.id === id);
        if (!u) return;
        state.editingUserId = u.id;
        $('u-id').value = u.id;
        $('u-username').value = u.username;
        $('u-username').readOnly = true;
        $('u-display').value = u.display_name || '';
        $('u-password').value = '';
        $('u-password').placeholder = '留空＝不變更密碼';
        setUserPermChecks(u.perms && u.perms.length ? u.perms : (u.role === 'admin' ? ['all'] : ['query']));
        $('u-active').value = u.is_active ? '1' : '0';
        $('u-submit').textContent = '💾 儲存修改';
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function clearUserForm() {
        state.editingUserId = 0;
        $('u-id').value = '';
        $('u-username').value = '';
        $('u-username').readOnly = false;
        $('u-display').value = '';
        $('u-password').value = '';
        $('u-password').placeholder = '至少 4 碼';
        setUserPermChecks(['query']);
        $('u-active').value = '1';
        $('u-submit').textContent = '➕ 新增帳號';
    }

    async function submitUserForm(e) {
        e.preventDefault();
        const username = $('u-username').value.trim();
        const displayName = $('u-display').value.trim();
        const password = $('u-password').value;
        const perms = getCheckedPerms();
        const isActive = $('u-active').value === '1';
        if (!perms.length) { toast('⚠️ 請至少勾選一種權限。', 'warn'); return; }
        try {
            if (state.editingUserId) {
                await put('/api/users/' + state.editingUserId, { displayName: displayName, perms: perms, isActive: isActive });
                if (password) await post('/api/users/' + state.editingUserId + '/password', { newPassword: password });
                toast('✅ 帳號已更新（權限即刻生效）。', 'ok');
            } else {
                if (!password) { toast('⚠️ 新增帳號需設定密碼（至少 4 碼）。', 'warn'); return; }
                await post('/api/users', { username: username, displayName: displayName, password: password, perms: perms, isActive: isActive });
                toast('✅ 已新增帳號：' + username, 'ok');
            }
            clearUserForm();
            await loadUsers();
        } catch (err) { toast('❌ ' + err.message, 'err'); }
    }

    async function resetUserPassword(id) {
        const u = state.users.find(x => x.id === id);
        const pw = window.prompt('🔑 請輸入「' + (u ? u.username : '') + '」的新密碼（至少 4 碼）');
        if (pw === null) return;
        if (String(pw).length < 4) { toast('⚠️ 密碼長度至少 4 碼。', 'warn'); return; }
        try { await post('/api/users/' + id + '/password', { newPassword: pw }); toast('🔑 已重設密碼。', 'ok'); }
        catch (err) { toast('❌ ' + err.message, 'err'); }
    }

    async function toggleActive(id) {
        const u = state.users.find(x => x.id === id);
        if (!u) return;
        const next = !u.is_active;
        if (!confirmBox((next ? '✅ 啟用' : '⛔ 停用') + '帳號「' + u.username + '」？')) return;
        try { await put('/api/users/' + id, { isActive: next }); toast('✅ 狀態已更新。', 'ok'); await loadUsers(); }
        catch (err) { toast('❌ ' + err.message, 'err'); }
    }

    async function removeUser(id) {
        const u = state.users.find(x => x.id === id);
        if (!u) return;
        if (!confirmBox('🗑️ 確定刪除帳號「' + u.username + '」？此動作無法復原。')) return;
        try { await del('/api/users/' + id); toast('🗑️ 已刪除帳號。', 'ok'); await loadUsers(); }
        catch (err) { toast('❌ ' + err.message, 'err'); }
    }

    // ── 新增資產 ───────────────────────────────────────
    async function submitAssetForm(e) {
        e.preventDefault();
        try {
            const res = await post('/api/assets', {
                category: $('a-category').value,
                department: $('a-department').value || 'IT',
                name: $('a-name').value.trim(),
                sn: $('a-sn').value.trim(),
                custodian: $('a-custodian').value.trim(),
                location: $('a-location').value.trim(),
                vendor_id: parseInt($('a-vendor').value, 10) || 0,
                status: $('a-status').value,
                purchase_date: $('a-purchase').value,
                warranty_date: $('a-warranty').value,
                spec_note: $('a-spec').value.trim(),
                notes: $('a-notes').value.trim()
            });
            toast('💾 已新增資產：' + (res.asset_no || ''), 'ok');
            ['a-name', 'a-sn', 'a-custodian', 'a-location', 'a-purchase', 'a-warranty', 'a-spec', 'a-notes'].forEach(id => { const el = $(id); if (el) el.value = ''; });
            await loadAssets();
        } catch (err) { toast('❌ ' + err.message, 'err'); }
    }

    // ── 維修 ───────────────────────────────────────────
    async function submitRepairForm(e) {
        e.preventDefault();
        const assetId = parseInt($('r-asset').value, 10) || 0;
        if (!assetId) { toast('⚠️ 請選擇要維修的資產。', 'warn'); return; }
        try {
            await post('/api/repairs', {
                asset_id: assetId,
                fault_description: $('r-fault').value.trim(),
                repair_vendor: $('r-vendor').value.trim(),
                reported_date: $('r-date').value,
                cost: parseFloat($('r-cost').value) || 0,
                notes: $('r-notes').value.trim()
            });
            toast('🔧 已登記維修，資產轉為「維修中」。', 'ok');
            ['r-vendor', 'r-fault', 'r-date', 'r-cost', 'r-notes'].forEach(id => { const el = $(id); if (el) el.value = ''; });
            resetCombo('r-asset');
            await Promise.all([loadRepairs(), loadAssets()]);
        } catch (err) { toast('❌ ' + err.message, 'err'); }
    }

    // ── 轉移 ───────────────────────────────────────────
    function updateTransferHint() {
        const id = parseInt($('t-asset').value, 10) || 0;
        const a = state.assets.find(x => x.id === id);
        const hint = $('t-hint');
        const from = $('t-from');
        if (!a) {
            if (from) from.value = '';
            if (hint) { hint.className = 'form-full tip-mini'; hint.textContent = 'ℹ️ 選擇不同部門時，資產編號會依「類別-新部門-日期-流水號」重新產生。'; }
            return;
        }
        if (from) from.value = deptText(a.department) + ' / ' + (a.custodian || '—') + ' / ' + (a.location || '—');
        const toDept = $('t-to-dept').value;
        if (hint) {
            if (toDept && toDept !== String(a.department || 'IT').toUpperCase()) {
                hint.className = 'form-full tip-mini warn';
                hint.textContent = '⚠️ 部門變更：儲存後會自動重新編號（原編號 ' + a.asset_no + '）。';
            } else {
                hint.className = 'form-full tip-mini';
                hint.textContent = 'ℹ️ 同部門轉移：僅更新保管人／位置，資產編號不變。';
            }
        }
    }

    async function submitTransferForm(e) {
        e.preventDefault();
        const assetId = parseInt($('t-asset').value, 10) || 0;
        if (!assetId) { toast('⚠️ 請選擇要轉移的資產。', 'warn'); return; }
        try {
            const res = await post('/api/transfers', {
                asset_id: assetId,
                to_department: $('t-to-dept').value,
                to_custodian: $('t-custodian').value.trim(),
                to_location: $('t-location').value.trim(),
                transfer_date: $('t-date').value,
                reason: $('t-reason').value.trim(),
                notes: $('t-notes').value.trim()
            });
            toast(res.renumbered ? ('🔄 轉移完成，已重新編號為 ' + res.asset_no) : '🔄 轉移完成（編號不變）', 'ok');
            ['t-custodian', 't-location', 't-date', 't-reason', 't-notes'].forEach(id => { const el = $(id); if (el) el.value = ''; });
            resetCombo('t-asset'); $('t-to-dept').value = '';
            updateTransferHint();
            await Promise.all([loadTransfers(), loadAssets()]);
        } catch (err) { toast('❌ ' + err.message, 'err'); }
    }

    // ── 廠商 / 維護紀錄 ────────────────────────────────
    async function submitCreateVendor(e) {
        e.preventDefault();
        if (!String($('v-name').value || '').trim()) { toast('⚠️ 請填寫廠商公司名稱。', 'warn'); return; }
        if (findContractRowMissingFields('v-contracts')) {
            toast('⚠️ 有合約只選了附件、尚未填寫合約名稱／維護範圍，請先補上合約資料再新增。', 'warn');
            return;
        }
        const draft = collectContractDrafts('v-contracts');
        const payload = {
            name: $('v-name').value.trim(),
            representative: $('v-rep').value.trim(),
            phone: $('v-phone').value.trim(),
            address: $('v-address').value.trim(),
            has_nda: $('v-nda').value === '1',
            contracts: draft.contracts
        };
        try {
            const res = await post('/api/vendors', payload);
            const up = await uploadPendingContractFiles(res, draft.pending);
            toast((res.created ? '✅ 已新增廠商：' : '💾 已更新既有廠商：') + payload.name
                + '（' + draft.contracts.length + ' 筆合約' + (up.uploaded ? '、' + up.uploaded + ' 個合約附件' : '') + '）', 'ok');
            if (up.failed) toast('⚠️ 有 ' + up.failed + ' 個合約附件上傳失敗，請到「✏️ 廠商資料維護」重新上傳。', 'warn');
            clearVendorForm();
            await loadVendors();
        } catch (err) { toast('❌ ' + err.message, 'err'); }
    }

    async function submitMaintForm(e) {
        e.preventDefault();
        const vendorName = String($('m-vendor').value || '').trim();
        if (!vendorName) { toast('⚠️ 請選擇維護廠商。', 'warn'); return; }
        try {
            await post('/api/vendor-maint', {
                vendor_name: vendorName,
                maint_date: $('m-date').value,
                equipment: $('m-equipment').value.trim(),
                equipment_sn: $('m-sn').value.trim(),
                maint_type: $('m-type').value.trim(),
                handler: $('m-handler').value.trim(),
                cost: parseFloat($('m-cost').value) || 0,
                signed: $('m-signed').value,
                content: $('m-content').value.trim(),
                notes: $('m-notes').value.trim()
            });
            toast('🗂️ 維護紀錄已儲存。', 'ok');
            ['m-date', 'm-equipment', 'm-sn', 'm-type', 'm-handler', 'm-cost', 'm-content', 'm-notes'].forEach(id => { const el = $(id); if (el) el.value = ''; });
            await showPage('vendor-maint-log');
        } catch (err) { toast('❌ ' + err.message, 'err'); }
    }

    // ── 我的密碼 ───────────────────────────────────────
    async function submitMyPassword(e) {
        e.preventDefault();
        const cur = $('mp-current').value;
        const n1 = $('mp-new').value;
        const n2 = $('mp-confirm').value;
        if (String(n1).length < 4) { toast('⚠️ 新密碼長度至少 4 碼。', 'warn'); return; }
        if (n1 !== n2) { toast('⚠️ 兩次輸入的新密碼不一致。', 'warn'); return; }
        try {
            await post('/api/me/password', { currentPassword: cur, newPassword: n1 });
            toast('🔒 密碼已更新，下次登入請使用新密碼。', 'ok');
            ['mp-current', 'mp-new', 'mp-confirm'].forEach(id => { const el = $(id); if (el) el.value = ''; });
        } catch (err) { toast('❌ ' + err.message, 'err'); }
    }

    // ── 匯入 / 備份 ────────────────────────────────────
    async function importAssets() {
        const input = $('import-file');
        const file = input && input.files && input.files[0];
        if (!file) { toast('⚠️ 請先選擇 .xlsx 檔案。', 'warn'); return; }
        if (!/\.xlsx$/i.test(file.name)) { toast('⚠️ 僅支援 .xlsx 格式。', 'warn'); return; }
        const btn = $('import-btn');
        btn.disabled = true; btn.textContent = '⏳ 匯入中...';
        const box = $('import-result');
        try {
            const dataBase64 = await new Promise((resolve, reject) => {
                const fr = new FileReader();
                fr.onload = () => {
                    const s = String(fr.result || '');
                    resolve(s.indexOf(',') >= 0 ? s.slice(s.indexOf(',') + 1) : s);
                };
                fr.onerror = () => reject(new Error('讀取檔案失敗。'));
                fr.readAsDataURL(file);
            });
            const res = await post('/api/import/assets', { fileName: file.name, dataBase64: dataBase64 });
            const errs = res.errors || [];
            if (box) {
                box.classList.remove('hidden');
                box.innerHTML = '<strong>✅ 匯入完成</strong><div>檔案：' + esc(res.fileName || file.name) + '</div>'
                    + '<div>新增 <b>' + (res.inserted || 0) + '</b> 筆　｜　更新 <b>' + (res.updated || 0) + '</b> 筆　｜　失敗 <b>' + errs.length + '</b> 筆</div>'
                    + (errs.length ? '<div style="margin-top:8px;color:#b91c1c;">' + errs.slice(0, 10).map(x => '第 ' + x.row + ' 列：' + esc(x.message)).join('<br>') + (errs.length > 10 ? '<br>…還有 ' + (errs.length - 10) + ' 筆' : '') + '</div>' : '');
            }
            toast('✅ 匯入完成：新增 ' + (res.inserted || 0) + ' 筆、更新 ' + (res.updated || 0) + ' 筆', 'ok');
            input.value = '';
            await Promise.all([loadAssets(), loadStats()]).catch(() => {});
        } catch (err) {
            if (box) { box.classList.remove('hidden'); box.innerHTML = '<strong style="color:#b91c1c;">❌ 匯入失敗</strong><div>' + esc(err.message) + '</div>'; }
            toast('❌ 匯入失敗：' + err.message, 'err');
        } finally {
            btn.disabled = false; btn.textContent = '📂 匯入（新增／更新）';
        }
    }

    // ── 資料表匯出（可直接修改後重新匯入）──────────────
    async function exportAssetSheet() {
        const btn = $('export-asset-sheet-btn');
        const old = btn.textContent;
        btn.disabled = true; btn.textContent = '⏳ 匯出中...';
        try {
            await downloadBlob('/api/export/assets-sheet.xlsx', '資產資料表.xlsx');
            toast('📤 資產資料表已開始下載（可修改後重新匯入）', 'ok');
        } catch (err) { toast('❌ ' + err.message, 'err'); }
        finally { btn.disabled = false; btn.textContent = old; }
    }

    async function exportVendorSheet() {
        const btn = $('export-vendor-sheet-btn');
        const old = btn.textContent;
        btn.disabled = true; btn.textContent = '⏳ 匯出中...';
        try {
            await downloadBlob('/api/export/vendors-sheet.xlsx', '廠商資料表.xlsx');
            toast('📤 廠商資料表已開始下載（可修改後重新匯入）', 'ok');
        } catch (err) { toast('❌ ' + err.message, 'err'); }
        finally { btn.disabled = false; btn.textContent = old; }
    }

    async function downloadBackup() {
        const btn = $('backup-btn');
        const old = btn.textContent;
        btn.disabled = true; btn.textContent = '⏳ 準備中...';
        try {
            const res = await fetch('/api/backup/db', { credentials: 'same-origin' });
            if (!res.ok) {
                let msg = '備份失敗（HTTP ' + res.status + '）';
                try { const d = await res.json(); if (d && d.message) msg = d.message; } catch (e) {}
                throw new Error(msg);
            }
            const blob = await res.blob();
            const url = URL.createObjectURL(blob);
            const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
            const a = document.createElement('a');
            a.href = url; a.download = 'asset_data_backup_' + stamp + '.db';
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 8000);
            toast('💾 資料庫備份已開始下載。', 'ok');
        } catch (err) {
            toast('❌ ' + (err.message || '備份失敗'), 'err');
        } finally {
            btn.disabled = false; btn.textContent = old;
        }
    }

    // ── 附件管理（廠商 NDA、維護單據；採購文件在各筆合約內）──────

    function readFilesAsBase64(fileList) {
        const list = Array.prototype.slice.call(fileList || []);
        return Promise.all(list.map(f => new Promise((resolve, reject) => {
            const fr = new FileReader();
            fr.onload = () => {
                const s = String(fr.result || '');
                resolve({ name: f.name, dataBase64: s.indexOf(',') >= 0 ? s.slice(s.indexOf(',') + 1) : s });
            };
            fr.onerror = () => reject(new Error('讀取檔案失敗：' + f.name));
            fr.readAsDataURL(f);
        })));
    }

    async function openVendorFiles(id) {
        const v = state.vendors.find(x => x.id === id);
        if (!v) return;
        // 採購文件已改為「每筆合約各自管理」；此彈窗保留 NDA 與舊版未綁定合約的檔案
        const contracts = vendorContractList(v);
        const assigned = contracts.reduce((arr, c) => arr.concat(splitPaths(c.files)), []);
        const legacy = splitPaths(v.contract_files).filter(p => assigned.indexOf(p) < 0);
        const groups = [{ kind: 'nda', title: '🔒 NDA 資安條款文件', files: splitPaths(v.nda_files) }];
        if (legacy.length) groups.push({ kind: 'contract', title: '📄 其他採購文件（未綁定合約）', files: legacy });
        renderFilesModal('📎 NDA／其他附件 ｜ ' + v.name, 'vendor', id, groups);
        $('files-modal').classList.remove('hidden');
    }

    // ── 廠商完整資訊彈窗（唯讀檢視，點廠商名稱開啟）────
    function closeVendorModal() {
        const m = $('vendor-modal'); if (m) m.classList.add('hidden');
        state.vendorModalId = 0;
    }

    function vendorFileLinks(list) {
        if (!list.length) return '<span class="muted">未上傳</span>';
        return '<div style="display:flex;flex-direction:column;gap:6px;margin-top:6px;">' + list.map(p => {
            const name = '📄 ' + esc(fileBaseName(p));
            const title = ' title="' + esc(fileBaseName(p)) + '"';
            return can('vendor')
                ? '<a class="file-chip" href="/api/files?path=' + encodeURIComponent(p) + '" target="_blank" rel="noopener"' + title + '>' + name + '</a>'
                : '<span class="file-chip plain"' + title + '>' + name + '</span>';
        }).join('') + '</div>';
    }

    async function openVendorDetail(id) {
        const v = state.vendors.find(x => x.id === Number(id));
        if (!v) { toast('⚠️ 找不到廠商資料（可能已被刪除）。', 'warn'); return; }
        state.vendorModalId = v.id;
        const ndaFiles = splitPaths(v.nda_files);
        const contracts = vendorContractList(v);
        const assigned = contracts.reduce((arr, c) => arr.concat(splitPaths(c.files)), []);
        const legacyFiles = splitPaths(v.contract_files).filter(p => assigned.indexOf(p) < 0);
        const contractHtml = contracts.length
            ? contracts.map((c, i) => {
                const period = (c.maint_start || c.maint_end)
                    ? (esc(c.maint_start || '未設定') + ' ~ ' + esc(c.maint_end || '未設定'))
                    : '<span class="muted">未設定</span>';
                const files = splitPaths(c.files);
                return '<div class="full"><b>🗂️ 合約 ' + (i + 1) + '：</b>'
                    + (c.name ? esc(c.name) : '<span class="muted">（未命名合約）</span>') + '　' + vendorMaintBadge(c.maint_start, c.maint_end)
                    + '<div class="sub" style="margin-top:3px;">📅 ' + period + '　｜　💡 維護範圍：' + dash(c.service_items) + '</div>'
                    + '<div class="contract-doc-title">📄 採購文件：' + (files.length ? '<span class="sub">（' + files.length + ' 份）</span>' : '') + '</div>'
                    + (files.length ? vendorFileLinks(files) : '<span class="muted" style="font-size:12px;">未附加採購文件</span>')
                    + '</div>';
            }).join('')
            : '<div class="full"><b>🗂️ 維護合約：</b><span class="muted">未設定</span></div>';
        const archived = ndaFiles.length + assigned.length + legacyFiles.length;
        const purchaseCount = assigned.length + legacyFiles.length;

        const title = $('vendor-modal-title');
        if (title) title.textContent = '🏢 合作廠商詳細資訊 ｜ ' + (v.name || '');
        $('vendor-modal-info').innerHTML =
            '<div class="full"><b>🏢 廠商公司名稱：</b>' + esc(v.name || '') + '</div>'
            + '<div><b>👤 主要服務專員：</b>' + dash(v.representative) + '</div>'
            + '<div><b>📞 聯絡窗口電話：</b>' + (v.phone ? '<a href="tel:' + esc(v.phone) + '" class="name-link">' + esc(v.phone) + '</a>' : '<span class="muted">—</span>') + '</div>'
            + '<div class="full"><b>📍 通訊地址：</b>' + dash(v.address) + '</div>'
            + contractHtml
            + '<div><b>🔒 資安 NDA 狀態：</b>' + (v.has_nda ? '<span class="badge badge-active">🔒 已簽署</span>' : '<span class="badge badge-scrapped">⚠️ 未簽署</span>') + '</div>'
            + '<div><b>📁 附件歸檔：</b>' + (archived ? '<span class="badge badge-inventory">已歸檔 ' + ndaFiles.length + ' 份 NDA／' + purchaseCount + ' 份採購文件</span>' : '<span class="muted">無隨附文件</span>') + '</div>'
            + '<div class="full"><b>🔒 NDA 資安條款文件：</b>' + vendorFileLinks(ndaFiles) + '</div>'
            + (legacyFiles.length ? '<div class="full"><b>📄 其他採購文件（未綁定合約）：</b>' + vendorFileLinks(legacyFiles) + '</div>' : '');

        const box = $('vendor-modal-maint');
        box.innerHTML = '<div class="mini-empty">載入維護紀錄中...</div>';
        $('vendor-modal').classList.remove('hidden');

        try {
            if (!state.maint.length) {
                const res = await api('/api/vendor-maint');
                state.maint = res.records || [];
                renderMaint();
            }
            const rows = state.maint.filter(r => (r.vendor_id && r.vendor_id === v.id) || r.vendor_name === v.name);
            box.innerHTML = rows.length ? rows.slice(0, 10).map(r => {
                const meta = [r.maint_type, r.handler ? '👤 ' + r.handler : '', Number(r.cost) > 0 ? '💰 ' + money(r.cost) + ' 元' : ''].filter(x => x && String(x).trim()).join('　｜　');
                const content = [r.content, r.notes].filter(x => x && String(x).trim()).join('　');
                return '<div class="mini-item"><div class="row1"><span><strong>' + esc(r.equipment || '(未填設備)') + '</strong>'
                    + (r.equipment_sn ? ' <span class="sub">(' + esc(r.equipment_sn) + ')</span>' : '') + '</span>'
                    + '<span>📅 ' + esc(r.maint_date || '—') + '</span></div>'
                    + (meta ? '<div class="sub">' + esc(meta) + '</div>' : '')
                    + (content ? '<div class="sub">📝 ' + esc(content) + '</div>' : '') + '</div>';
            }).join('') + (rows.length > 10 ? '<div class="sub">（僅顯示最近 10 筆，共 ' + rows.length + ' 筆）</div>' : '')
                : '<div class="mini-empty">此廠商尚無維護紀錄。</div>';
        } catch (err) {
            box.innerHTML = '<div class="mini-empty">無法載入維護紀錄：' + esc(err.message) + '</div>';
        }
    }

    async function openMaintDocs(id) {
        const rec = state.maint.find(x => x.id === id);
        if (!rec) return;
        const groups = [{ kind: 'maint', title: '📎 維護單據', files: splitPaths(rec.doc_files) }];
        renderFilesModal('🗂️ 維護單據 ｜ ' + (rec.equipment || ''), 'maint', id, groups);
        $('files-modal').classList.remove('hidden');
    }

    // ── 🗂️ 廠商維護紀錄明細彈窗（🔍 檢視）──────────────
    function closeMaintDetail() {
        const m = $('maint-modal'); if (m) m.classList.add('hidden');
        state.maintModalId = 0;
    }

    function renderMaintDocs() {
        const box = $('maint-modal-docs');
        if (!box) return;
        const r = state.maint.find(x => x.id === state.maintModalId);
        if (!r) { box.innerHTML = ''; return; }
        const docs = splitPaths(r.doc_files);
        if (!docs.length) {
            box.innerHTML = '<div class="mini-empty">尚未上傳維護單據（可按右上「📎 單據管理」上傳）。</div>';
            return;
        }
        box.innerHTML = docs.map((p, i) => '<div class="mini-item" style="display:flex;justify-content:space-between;gap:10px;align-items:center;">'
            + (can('vendor')
                ? '<a class="file-chip" href="/api/files?path=' + encodeURIComponent(p) + '" target="_blank" rel="noopener" title="' + esc(fileBaseName(p)) + '">📄 ' + (i + 1) + '. ' + esc(fileBaseName(p)) + '</a>'
                : '<span class="file-chip plain">📄 ' + (i + 1) + '. ' + esc(fileBaseName(p)) + '</span>')
            + '<button type="button" class="btn btn-danger btn-sm" data-del-maint-doc="' + esc(p) + '" style="white-space:nowrap;">🗑️</button></div>').join('');

        box.querySelectorAll('[data-del-maint-doc]').forEach(btn => btn.addEventListener('click', async () => {
            const p = btn.getAttribute('data-del-maint-doc');
            if (!confirmBox('🗑️ 確定要刪除此維護單據檔案？')) return;
            try {
                await post('/api/vendor-maint/' + state.maintModalId + '/docs/delete', { path: p });
                toast('🗑️ 已刪除單據。', 'ok');
                await loadMaint();
                renderMaintDocs();
            } catch (err) { toast('❌ ' + err.message, 'err'); }
        }));
    }

    function openMaintDetail(id) {
        const r = state.maint.find(x => x.id === Number(id));
        if (!r) { toast('⚠️ 找不到該筆維護紀錄，請重新整理。', 'warn'); return; }
        state.maintModalId = r.id;
        const title = $('maint-modal-title');
        if (title) title.textContent = '🗂️ 廠商維護紀錄明細 ｜ ' + (r.vendor_name || '') + ' ｜ ' + (r.maint_date || '');
        const signed = Number(r.signed) === 1
            ? '<span class="badge badge-active">✍️ 已簽收</span>'
            : '<span class="badge badge-scrapped">⏳ 未簽收</span>';
        const cost = Number(r.cost) > 0 ? (money(r.cost) + ' 元') : '0 元';
        $('maint-modal-info').innerHTML =
            '<div><b>🏢 維護廠商：</b>' + dash(r.vendor_name) + '</div>'
            + '<div><b>📅 維護日期：</b>' + dash(r.maint_date) + '</div>'
            + '<div><b>🖥️ 維護設備：</b>' + dash(r.equipment) + '</div>'
            + '<div><b>🔢 設備序號：</b>' + dash(r.equipment_sn) + '</div>'
            + '<div><b>🏷️ 維護類型：</b>' + dash(r.maint_type) + '</div>'
            + '<div><b>👤 維護人員：</b>' + dash(r.handler) + '</div>'
            + '<div><b>💰 維護費用：</b>' + cost + '</div>'
            + '<div><b>✍️ 簽收狀態：</b>' + signed + '</div>'
            + '<div class="full"><b>🧾 維護內容：</b><br>' + (r.content ? esc(r.content).replace(/\n/g, '<br>') : '<span class="muted">無</span>') + '</div>'
            + '<div class="full"><b>📝 備註：</b><br>' + (r.notes ? esc(r.notes).replace(/\n/g, '<br>') : '<span class="muted">無</span>') + '</div>';
        renderMaintDocs();
        $('maint-modal').classList.remove('hidden');
    }

    function renderFilesModal(title, type, id, groups) {
        $('files-title').textContent = title;
        const body = $('files-body');
        body.innerHTML = groups.map(g => {
            const list = g.files.length
                ? g.files.map(p => '<div class="mini-item" style="display:flex;justify-content:space-between;gap:10px;align-items:center;">'
                    + '<a href="/api/files?path=' + encodeURIComponent(p) + '" target="_blank" style="color:#2563eb;font-weight:bold;text-decoration:none;">📄 ' + esc(fileBaseName(p)) + '</a>'
                    + '<button type="button" class="btn btn-danger btn-sm" data-del-file="' + esc(p) + '" data-kind="' + g.kind + '">🗑️</button></div>').join('')
                : '<div class="mini-empty">尚無檔案。</div>';
            return '<div style="margin-bottom:18px;">'
                + '<div style="font-weight:bold;color:#334155;margin-bottom:8px;">' + g.title + '</div>'
                + '<div class="mini-list" style="margin-bottom:10px;">' + list + '</div>'
                + '<div class="inline-form"><input type="file" multiple data-upload="' + g.kind + '" style="flex-grow:1;"></div>'
                + '</div>';
        }).join('');

        body.querySelectorAll('[data-del-file]').forEach(btn => {
            btn.addEventListener('click', async () => {
                const p = btn.getAttribute('data-del-file');
                const kind = btn.getAttribute('data-kind') || 'nda';
                if (!confirmBox('🗑️ 確定要刪除此附件檔案？')) return;
                try {
                    if (type === 'vendor') await post('/api/vendors/' + id + '/files/delete', { kind: kind, path: p });
                    else await post('/api/vendor-maint/' + id + '/docs/delete', { path: p });
                    toast('🗑️ 已刪除附件。', 'ok');
                    await reloadFilesContext(type, id);
                } catch (err) { toast('❌ ' + err.message, 'err'); }
            });
        });

        body.querySelectorAll('[data-upload]').forEach(input => {
            input.addEventListener('change', async () => {
                if (!input.files || !input.files.length) return;
                const kind = input.getAttribute('data-upload');
                try {
                    const files = await readFilesAsBase64(input.files);
                    if (type === 'vendor') await post('/api/vendors/' + id + '/files', { kind: kind, files: files });
                    else await post('/api/vendor-maint/' + id + '/docs', { files: files });
                    toast('📎 已上傳 ' + files.length + ' 個檔案。', 'ok');
                    await reloadFilesContext(type, id);
                } catch (err) { toast('❌ 上傳失敗：' + err.message, 'err'); }
            });
        });
    }

    async function reloadFilesContext(type, id) {
        if (type === 'vendor') { await loadVendors(); await openVendorFiles(id); }
        else { await loadMaint(); await openMaintDocs(id); }
    }

    function closeFilesModal() { $('files-modal').classList.add('hidden'); }

    // ── 報表下載 / 工具 ────────────────────────────────
    async function downloadBlob(url, fallbackName) {
        const res = await fetch(url, { credentials: 'same-origin' });
        if (!res.ok) {
            let msg = '下載失敗（HTTP ' + res.status + '）';
            try { const d = await res.json(); if (d && d.message) msg = d.message; } catch (e) {}
            throw new Error(msg);
        }
        const blob = await res.blob();
        const u = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = u; a.download = fallbackName || 'download';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(u), 8000);
    }

    async function exportAssetHistory(id) {
        if (!id) return;
        try { await downloadBlob('/api/export/asset-history/' + id + '.xlsx', '資產履歷.xlsx'); toast('📤 資產履歷已開始下載。', 'ok'); }
        catch (err) { toast('❌ ' + err.message, 'err'); }
    }
    async function exportVendors() {
        try { await downloadBlob('/api/export/vendors.xlsx', '合作廠商清單.xlsx'); toast('📥 廠商清單已開始下載。', 'ok'); }
        catch (err) { toast('❌ ' + err.message, 'err'); }
    }
    async function importVendorsExcel() {
        const input = $('import-vendor-file');
        const file = input && input.files && input.files[0];
        if (!file) { toast('⚠️ 請先選擇 .xlsx 檔案。', 'warn'); return; }
        const btn = $('import-vendor-btn');
        const box = $('import-vendor-result');
        btn.disabled = true; btn.textContent = '⏳ 匯入中...';
        try {
            const files = await readFilesAsBase64([file]);
            const res = await post('/api/import/vendors', { fileName: file.name, dataBase64: files[0].dataBase64 });
            const errs = res.errors || [];
            if (box) {
                box.classList.remove('hidden');
                box.innerHTML = '<strong>✅ 匯入完成</strong><div>檔案：' + esc(res.fileName || file.name) + '</div>'
                    + '<div>新增 <b>' + res.inserted + '</b> 家　｜　更新 <b>' + res.updated + '</b> 家　｜　略過（重複）<b>' + res.skipped + '</b> 家　｜　失敗 <b>' + errs.length + '</b> 家</div>'
                    + (errs.length ? '<div style="margin-top:8px;color:#b91c1c;">' + errs.slice(0, 10).map(x => '第 ' + x.row + ' 列：' + esc(x.message)).join('<br>') + '</div>' : '');
            }
            toast('✅ 廠商匯入完成：新增 ' + res.inserted + '、更新 ' + res.updated, 'ok');
            input.value = '';
            await loadVendors();
        } catch (err) {
            if (box) { box.classList.remove('hidden'); box.innerHTML = '<strong style="color:#b91c1c;">❌ 匯入失敗</strong><div>' + esc(err.message) + '</div>'; }
            toast('❌ 匯入失敗：' + err.message, 'err');
        } finally {
            btn.disabled = false; btn.textContent = '📂 匯入（新增／更新）';
        }
    }

    async function downloadAttachmentsZip() {
        try { await downloadBlob('/api/backup/files', 'vendor_files.zip'); toast('🗜️ 附件 ZIP 已開始下載。', 'ok'); }
        catch (err) { toast('❌ ' + err.message, 'err'); }
    }

    async function restoreDatabase() {
        const input = $('restore-file');
        const box = $('restore-result');
        const file = input && input.files && input.files[0];
        if (!file) { toast('⚠️ 請先選擇 .db 備份檔。', 'warn'); return; }
        if (String($('restore-confirm').value || '').trim().toUpperCase() !== 'RESTORE') {
            toast('⚠️ 請在確認欄輸入 RESTORE。', 'warn'); return;
        }
        if (!confirmBox('♻️ 確定要還原資料庫嗎？\n目前所有資料將被此備份檔覆蓋！\n（系統會先自動備份目前資料庫）')) return;
        const btn = $('restore-btn');
        btn.disabled = true; btn.textContent = '⏳ 還原中...';
        try {
            const files = await readFilesAsBase64([file]);
            const res = await post('/api/backup/restore', { fileName: file.name, dataBase64: files[0].dataBase64, confirm: 'RESTORE' });
            if (box) {
                box.classList.remove('hidden');
                box.innerHTML = '<strong style="color:#15803d;">✅ 資料庫已還原</strong><div>還原前備份：<code>' + esc(res.safety || '') + '</code></div><div>頁面將重新載入...</div>';
            }
            toast('✅ 資料庫已還原，重新載入中...', 'ok');
            setTimeout(() => window.location.reload(), 1800);
        } catch (err) {
            if (box) { box.classList.remove('hidden'); box.innerHTML = '<strong style="color:#b91c1c;">❌ 還原失敗</strong><div>' + esc(err.message) + '</div>'; }
            toast('❌ 還原失敗：' + err.message, 'err');
        } finally {
            btn.disabled = false; btn.textContent = '♻️ 執行還原';
        }
    }

    async function importDesktopBackupFiles() {
        const input = $('import-backup-files');
        const box = $('import-backup-result');
        const btn = $('import-backup-btn');
        const list = (input && input.files) ? Array.prototype.slice.call(input.files) : [];
        if (!list.length) { toast('⚠️ 請先選擇 .zip 或 .db 備份檔。', 'warn'); return; }
        if (!confirmBox('📥 確定要匯入單機版備份？\n目前資產／廠商／維修／轉移／維護紀錄會被覆蓋（帳號密碼不受影響）。\n系統會先自動備份目前資料庫。')) return;
        btn.disabled = true;
        const old = btn.textContent;
        btn.textContent = '⏳ 匯入中...';
        try {
            const files = await readFilesAsBase64(list);
            const res = await post('/api/import/desktop-backup', {
                files: files,
                importFields: $('import-backup-fields') ? $('import-backup-fields').checked : true
            });
            const names = Object.keys(res.tables || {});
            if (box) {
                box.classList.remove('hidden');
                box.innerHTML = '<strong style="color:#15803d;">✅ 匯入完成</strong>'
                    + '<div>資料來源：' + esc(res.dbName || '（僅附件）') + '</div>'
                    + '<div>資料表：' + (names.length ? names.map(k => esc(k) + ' ' + (res.tables[k] || 0) + ' 筆').join('　｜　') : '未匯入任何資料表') + '</div>'
                    + '<div>附件檔：' + (res.attachments || 0) + ' 個　｜　附件路徑修正：' + (res.repointed || 0) + ' 個路徑</div>'
                    + (res.safety ? '<div>匯入前備份：<code>' + esc(res.safety) + '</code></div>' : '')
                    + ((res.warnings && res.warnings.length) ? '<div style="color:#b45309;">⚠️ ' + esc(res.warnings.join('；')) + '</div>' : '')
                    + '<div>資料已寫入，按下方按鈕重新載入頁面以查看最新資料。</div>'
                    + '<button type="button" class="btn btn-primary btn-sm" id="import-backup-reload" style="margin-top:8px;">🔄 重新載入頁面</button>';
                const reloadBtn = box.querySelector('#import-backup-reload');
                if (reloadBtn) reloadBtn.addEventListener('click', () => window.location.reload());
            }
            toast('✅ 備份匯入完成。', 'ok');
        } catch (err) {
            if (box) {
                box.classList.remove('hidden');
                box.innerHTML = '<strong style="color:#b91c1c;">❌ 匯入失敗</strong><div>' + esc(err.message) + '</div>'
                    + '<div style="font-size:12px;color:#64748b;">常見原因：選到 .wal/.shm 檔、ZIP 內沒有備份資料，或檔案不是單機版備份。</div>';
            }
            toast('❌ 匯入失敗：' + err.message, 'err');
        } finally {
            btn.disabled = false;
            btn.textContent = old;
            if (input) input.value = '';
        }
    }

    async function loadAttachmentStatus() {
        const box = $('att-status');
        if (!box) return;
        try {
            const s = await api('/api/attachments/status');
            if (!s.total) { box.innerHTML = '附件狀態：目前沒有附件紀錄。'; box.title = ''; return; }
            box.innerHTML = '附件狀態：可用 <b style="color:#15803d;">' + s.existing + '</b> ／ 缺少 <b style="color:#b91c1c;">' + s.missing + '</b>（共 ' + s.total + ' 個路徑）';
            box.title = (s.samples && s.samples.length) ? ('缺少範例：\n' + s.samples.join('\n')) : '';
        } catch (err) {
            box.textContent = '附件狀態：無法取得（' + err.message + '）';
        }
    }

    async function repairAttachmentFiles() {
        const input = $('att-fix-files');
        const box = $('att-fix-result');
        const btn = $('att-fix-btn');
        const list = (input && input.files) ? Array.prototype.slice.call(input.files) : [];
        const confirmMsg = list.length
            ? '🔧 要解壓並修復附件路徑嗎？\n檔案會存到資料庫旁的 imported_files 資料夾，並改寫資料庫內的附件路徑。'
            : '🔧 未選擇 ZIP：將只重新掃描已放在 vendor_files／imported_files 內的附件並重新對應，要繼續嗎？';
        if (!confirmBox(confirmMsg)) return;
        btn.disabled = true;
        const old = btn.textContent;
        btn.textContent = '⏳ 處理中...';
        try {
            const files = await readFilesAsBase64(list);
            const res = await post('/api/import/attachments', { files: files });
            if (box) {
                box.classList.remove('hidden');
                box.innerHTML = '<strong style="color:#15803d;">✅ 附件修復完成</strong>'
                    + '<div>解壓檔案：' + (res.extracted || 0) + ' 個　｜　可對應檔案：' + (res.placed || 0) + ' 個　｜　路徑修正：' + (res.repointed || 0) + ' 個</div>'
                    + '<div>修復前：可用 ' + ((res.before || {}).existing || 0) + ' ／ 缺少 ' + ((res.before || {}).missing || 0) + '</div>'
                    + '<div>修復後：可用 <b style="color:#15803d;">' + ((res.after || {}).existing || 0) + '</b> ／ 缺少 ' + ((res.after || {}).missing || 0) + '</div>'
                    + (((res.after || {}).samples || []).length ? '<div style="font-size:12px;color:#b45309;margin-top:6px;">仍缺少（前 5 筆）：<br>' + (res.after.samples || []).map(esc).join('<br>') + '</div>' : '')
                    + ((res.warnings && res.warnings.length) ? '<div style="color:#b45309;">⚠️ ' + esc(res.warnings.join('；')) + '</div>' : '')
                    + '<div style="font-size:12px;color:#64748b;">請按 F5 重新整理後再點附件確認。</div>';
            }
            toast('✅ 附件路徑修復完成。', 'ok');
            await loadAttachmentStatus();
        } catch (err) {
            if (box) { box.classList.remove('hidden'); box.innerHTML = '<strong style="color:#b91c1c;">❌ 修復失敗</strong><div>' + esc(err.message) + '</div>'; }
            toast('❌ 修復失敗：' + err.message, 'err');
        } finally {
            btn.disabled = false;
            btn.textContent = old;
            if (input) input.value = '';
        }
    }

    // ── 線上更新（GitHub Releases）──────────────────────
    const updateState = { latest: '', hasUpdate: false };

    async function checkUpdate() {
        const box = $('update-result');
        const btn = $('update-check-btn');
        btn.disabled = true;
        const old = btn.textContent;
        btn.textContent = '⏳ 檢查中...';
        try {
            const r = await api('/api/update/check');
            updateState.latest = r.latest;
            updateState.hasUpdate = !!r.hasUpdate;
            const dl = $('update-download-btn'); if (dl) dl.disabled = !r.hasUpdate;
            const ap = $('update-apply-btn'); if (ap) ap.disabled = true;
            if (box) {
                box.classList.remove('hidden');
                box.innerHTML = '<strong style="color:' + (r.hasUpdate ? '#b45309' : '#15803d') + ';">'
                    + (r.hasUpdate ? '⬆️ 有新版本可用' : '✅ 目前已是最新版本') + '</strong>'
                    + '<div>目前版本：<b>v' + esc(r.current) + '</b>　｜　最新版本：<b>v' + esc(r.latest) + '</b>'
                    + (r.publishedAt ? '（' + esc(String(r.publishedAt).slice(0, 10)) + '）' : '') + '</div>'
                    + (r.asset ? '<div>更新檔：' + esc(r.asset.name) + '（' + Math.max(1, Math.round((r.asset.size || 0) / 1024)) + ' KB）</div>'
                        : '<div style="color:#b45309;">⚠️ 此版本沒有 .zip 更新檔，請改用 Release 的原始碼 ZIP 或手動更新</div>')
                    + (r.notes ? '<div style="white-space:pre-wrap;margin-top:6px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:8px;font-size:12px;color:#334155;">' + esc(r.notes) + '</div>' : '')
                    + '<div style="font-size:12px;color:#64748b;margin-top:6px;">來源：<code>' + esc(r.repo) + '</code>　'
                    + '<a href="' + esc(r.pageUrl) + '" target="_blank" rel="noopener" style="color:#2563eb;">查看 Releases</a></div>';
            }
            toast(r.hasUpdate ? ('⬆️ 有新版本 v' + r.latest + ' 可更新') : ('✅ 已是最新版本 v' + r.current), r.hasUpdate ? 'warn' : 'ok');
        } catch (err) {
            if (box) { box.classList.remove('hidden'); box.innerHTML = '<strong style="color:#b91c1c;">❌ 檢查更新失敗</strong><div>' + esc(err.message) + '</div>'; }
            toast('❌ 檢查更新失敗：' + err.message, 'err');
        } finally {
            btn.disabled = false;
            btn.textContent = old;
        }
    }

    async function downloadUpdate() {
        const box = $('update-result');
        const btn = $('update-download-btn');
        btn.disabled = true;
        const old = btn.textContent;
        btn.textContent = '⏳ 下載中...';
        try {
            const r = await post('/api/update/download', {});
            const ap = $('update-apply-btn'); if (ap) ap.disabled = false;
            if (box) {
                box.classList.remove('hidden');
                box.innerHTML = '<strong style="color:#15803d;">✅ 已下載更新檔 v' + esc(r.version) + '</strong>'
                    + '<div>檔案數：' + (r.files || 0) + ' 個　｜　大小：' + Math.max(1, Math.round((r.size || 0) / 1024)) + ' KB</div>'
                    + '<div style="font-size:12px;color:#64748b;">已暫存於 updates\\staged，按「✅ 套用並重新啟動」才會生效。</div>';
            }
            toast('⬇️ 更新檔已下載，請按「套用並重新啟動」。', 'ok');
        } catch (err) {
            if (box) { box.classList.remove('hidden'); box.innerHTML = '<strong style="color:#b91c1c;">❌ 下載失敗</strong><div>' + esc(err.message) + '</div>'; }
            toast('❌ 下載更新失敗：' + err.message, 'err');
            btn.disabled = false;
        } finally {
            btn.textContent = old;
        }
    }

    async function applyUpdate() {
        if (!confirmBox('✅ 確定要套用更新嗎？\n\n• 系統會先自動備份目前程式檔（backups\\）\n• 資料庫、附件、config.json 不會被更動\n• 套用後服務會重新啟動（約 5～10 秒無法使用）')) return;
        const box = $('update-result');
        const btn = $('update-apply-btn');
        btn.disabled = true;
        const old = btn.textContent;
        btn.textContent = '⏳ 套用中...';
        try {
            const r = await post('/api/update/apply', { confirm: 'UPDATE' });
            if (box) {
                box.classList.remove('hidden');
                box.innerHTML = '<strong style="color:#15803d;">✅ 已套用更新 v' + esc(r.to) + '</strong>'
                    + '<div>更新檔案：' + (r.applied || 0) + ' 個　｜　來源版本：v' + esc(r.from) + '</div>'
                    + '<div style="font-size:12px;">更新前備份：<code>' + esc(r.backup || '') + '</code></div>'
                    + '<div>🔄 正在重新啟動服務，完成後頁面會自動重新載入...</div>';
            }
            toast('🔄 已套用更新，服務重新啟動中...', 'info');
            await restartAndWait();
        } catch (err) {
            if (box) { box.classList.remove('hidden'); box.innerHTML = '<strong style="color:#b91c1c;">❌ 套用失敗</strong><div>' + esc(err.message) + '</div>'; }
            toast('❌ 套用更新失敗：' + err.message, 'err');
            btn.disabled = false;
        } finally {
            btn.textContent = old;
        }
    }

    async function restartAndWait() {
        try { await post('/api/update/restart', {}); } catch (e) {}
        for (let i = 0; i < 45; i++) {
            await new Promise(r => setTimeout(r, 1000));
            try {
                const res = await fetch('/api/health', { cache: 'no-store' });
                if (res.ok) {
                    const d = await res.json();
                    toast('✅ 更新完成，目前版本 v' + (d.version || ''), 'ok');
                    setTimeout(() => window.location.reload(), 900);
                    return;
                }
            } catch (e) { /* 服務重啟中，繼續等 */ }
        }
        toast('⚠️ 服務未自動重新啟動，請手動執行 npm start', 'warn');
    }

    // ── 資料修復（一次性）────────────────────────────────
    function repairPayload(extra) {
        return Object.assign({
            renumber: $('repair-renumber') ? $('repair-renumber').checked : true,
            fixNotes: $('repair-fixnotes') ? $('repair-fixnotes').checked : true
        }, extra || {});
    }

    function renderRepairResult(r, isDry) {
        const box = $('repair-result');
        if (!box) return;
        const sample = (r.sample || []).map(x => esc(x.oldNo) + ' → <b>' + esc(x.newNo) + '</b>').join('<br>');
        box.classList.remove('hidden');
        box.innerHTML = '<strong style="color:' + (isDry ? '#b45309' : '#15803d') + ';">'
            + (isDry ? '🔍 預覽結果（尚未變更資料）' : '✅ 資料修復完成') + '</strong>'
            + '<div>資產總數：' + (r.totalAssets || 0) + ' 筆</div>'
            + '<div>需重新編號：<b>' + (r.renumbered || 0) + '</b> 筆　｜　重複備註可清除：<b>' + (r.notesCleared || 0) + '</b> 筆</div>'
            + (sample ? '<div style="margin-top:6px;font-size:12px;color:#334155;line-height:1.8;">編號變更範例：<br>' + sample + '</div>' : '')
            + (r.safety ? '<div style="font-size:12px;margin-top:6px;">修復前備份：<code>' + esc(r.safety) + '</code></div>' : '')
            + (isDry ? '<div style="font-size:12px;color:#64748b;">確認無誤後按「✅ 執行修復」。</div>'
                : '<div style="font-size:12px;color:#64748b;">請按 F5 重新整理，或按「🔄 重新整理」查看最新編號。</div>');
    }

    async function previewRepair() {
        const btn = $('repair-preview-btn');
        btn.disabled = true;
        const old = btn.textContent;
        btn.textContent = '⏳ 檢查中...';
        try {
            const r = await post('/api/maintenance/repair-data', repairPayload({ dryRun: true }));
            renderRepairResult(r, true);
            toast('🔍 預覽完成：編號 ' + (r.renumbered || 0) + ' 筆、備註 ' + (r.notesCleared || 0) + ' 筆', 'info');
        } catch (err) {
            toast('❌ 預覽失敗：' + err.message, 'err');
        } finally { btn.disabled = false; btn.textContent = old; }
    }

    async function runRepair() {
        if (!confirmBox('🧰 確定要執行資料修復嗎？\n\n• 會依「採購日期」重新產生所有資產編號\n• 會清除與「資產規格/備註」相同的「維運備註說明」\n• 系統會先自動備份資料庫到 backups\\\n\n此動作無法復原（可用備份還原）。')) return;
        const btn = $('repair-run-btn');
        btn.disabled = true;
        const old = btn.textContent;
        btn.textContent = '⏳ 修復中...';
        try {
            const r = await post('/api/maintenance/repair-data', repairPayload({ confirm: 'REPAIR' }));
            renderRepairResult(r, false);
            toast('✅ 資料修復完成：編號 ' + (r.renumbered || 0) + ' 筆、備註 ' + (r.notesCleared || 0) + ' 筆', 'ok');
            await Promise.all([loadAssets(), loadStats()]).catch(() => {});
        } catch (err) {
            toast('❌ 修復失敗：' + err.message, 'err');
        } finally { btn.disabled = false; btn.textContent = old; }
    }

    // ── 📜 使用日誌 ─────────────────────────────────────
    const LOG_ACTION_LABELS = {
        'login': '登入系統', 'login.fail': '登入失敗', 'logout': '登出系統',
        'password.change': '修改自己的密碼', 'password.reset': '重設他人密碼',
        'asset.create': '新增資產', 'asset.update': '修改資產', 'asset.delete': '移至回收桶', 'asset.restore': '還原資產',
        'asset.purge': '永久刪除資產', 'recycle.purge_all': '清空資源回收桶',
        'repair.create': '登記維修', 'repair.complete': '維修完工', 'repair.delete': '刪除維修紀錄',
        'transfer.create': '資產轉移', 'transfer.delete': '刪除轉移紀錄',
        'vendor.create': '新增廠商', 'vendor.update': '修改廠商', 'vendor.delete': '刪除廠商',
        'maint.create': '新增維護紀錄', 'maint.delete': '刪除維護紀錄',
        'vendor.file.upload': '上傳廠商附件', 'vendor.file.delete': '刪除廠商附件',
        'maint.doc.upload': '上傳維護單據', 'maint.doc.delete': '刪除維護單據',
        'field.create': '新增欄位選項', 'field.delete': '刪除欄位選項',
        'user.create': '新增帳號', 'user.update': '修改帳號權限／狀態', 'user.delete': '刪除帳號',
        'import.assets': '匯入資產資料', 'import.vendors': '匯入廠商資料', 'import.desktop': '匯入單機版備份',
        'attachment.repair': '附件路徑修復',
        'export.assets_sheet': '匯出資產資料表', 'export.vendors_sheet': '匯出廠商資料表',
        'export.inventory': '匯出盤點總表', 'export.vendor_list': '匯出廠商清單',
        'export.vendor_maint': '匯出維護歷程', 'export.asset_history': '匯出資產履歷', 'export.logs': '匯出使用日誌',
        'backup.db': '下載資料庫備份', 'backup.files': '下載附件 ZIP', 'restore.db': '還原資料庫',
        'repair.data': '資料修復（重編號／清備註）',
        'update.download': '下載更新檔', 'update.apply': '套用更新', 'update.restart': '重新啟動服務'
    };
    const logActionLabel = (code) => LOG_ACTION_LABELS[code] || code || '—';
    const logTime = (iso) => {
        const d = new Date(String(iso || ''));
        if (isNaN(d.getTime())) return String(iso || '');
        const p = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    };
    const isFailLog = (code) => String(code || '').indexOf('fail') >= 0;

    function logQuery() {
        return {
            from: ($('logs-from') || {}).value || '',
            to: ($('logs-to') || {}).value || '',
            username: ($('logs-user') || {}).value || '',
            action: ($('logs-action') || {}).value || '',
            keyword: ($('logs-keyword') || {}).value || ''
        };
    }

    function renderLogs(data) {
        const tbody = document.querySelector('#logs-table tbody');
        if (!tbody) return;
        const rows = (data && data.rows) || [];
        state.logs.rows = rows;
        state.logs.total = (data && data.total) || 0;
        state.logs.offset = (data && data.offset) || 0;
        state.logs.limit = (data && data.limit) || 200;

        tbody.innerHTML = '';
        const empty = $('logs-empty'); if (empty) empty.classList.toggle('hidden', rows.length > 0);
        rows.forEach(r => {
            const tr = document.createElement('tr');
            tr.innerHTML = '<td style="font-size:12.5px;white-space:nowrap;">' + esc(logTime(r.at)) + '</td>'
                + '<td><strong>' + esc(r.username || '—') + '</strong></td>'
                + '<td>' + esc(r.display_name || '') + '</td>'
                + '<td><span class="badge ' + (isFailLog(r.action) ? 'badge-scrapped' : 'badge-inventory') + '" style="white-space:nowrap;">' + esc(logActionLabel(r.action)) + '</span></td>'
                + '<td style="font-size:12.5px;">' + esc(r.detail || '') + '</td>'
                + '<td style="font-size:12px;">' + esc(r.target_no || '') + '</td>'
                + '<td style="font-size:12px;" class="sub">' + esc(r.ip || '—') + '</td>';
            tbody.appendChild(tr);
        });

        const from = rows.length ? (state.logs.offset + 1) : 0;
        const to = state.logs.offset + rows.length;
        const size = state.logs.limit || 30;
        const page = Math.floor((state.logs.offset || 0) / size) + 1;
        const pages = Math.max(1, Math.ceil((state.logs.total || 0) / size));
        pager('logs').size = size;
        pager('logs').page = page;
        renderPager('pager-logs', 'logs', { total: state.logs.total, pages: pages, page: page, size: size }, () => {
            const st = pager('logs');
            state.logs.limit = st.size;
            loadLogs((st.page - 1) * st.size);
        });

        const userSel = $('logs-user');
        if (userSel && Array.isArray(data.users)) {
            const cur = userSel.value;
            userSel.innerHTML = '<option value="">全部帳號</option>' + data.users.map(u => '<option value="' + esc(u) + '">' + esc(u) + '</option>').join('');
            if (cur) userSel.value = cur;
        }
        const actSel = $('logs-action');
        if (actSel && Array.isArray(data.actions)) {
            const cur = actSel.value;
            actSel.innerHTML = '<option value="">全部動作</option>' + data.actions.map(a => '<option value="' + esc(a.code) + '">' + esc(logActionLabel(a.code)) + '（' + a.count + '）</option>').join('');
            if (cur) actSel.value = cur;
        }
    }

    async function loadLogs(offset) {
        const q = logQuery();
        const params = new URLSearchParams(q);
        params.set('limit', String(state.logs.limit || 200));
        params.set('offset', String(Math.max(0, offset || 0)));
        try {
            const data = await api('/api/logs?' + params.toString());
            renderLogs(data);
        } catch (err) {
            toast('❌ 載入使用日誌失敗：' + err.message, 'err');
        }
    }

    async function exportLogs() {
        const btn = $('logs-export-btn');
        const old = btn.textContent;
        btn.disabled = true; btn.textContent = '⏳ 匯出中...';
        try {
            const params = new URLSearchParams(logQuery());
            await downloadBlob('/api/export/logs.xlsx?' + params.toString(), '使用日誌.xlsx');
            toast('📥 使用日誌報表已開始下載（依目前篩選條件）', 'ok');
        } catch (err) { toast('❌ ' + err.message, 'err'); }
        finally { btn.disabled = false; btn.textContent = old; }
    }

    function resetLogFilters() {
        ['logs-from', 'logs-to', 'logs-keyword'].forEach(id => { const el = $(id); if (el) el.value = ''; });
        ['logs-user', 'logs-action'].forEach(id => { const el = $(id); if (el) el.value = ''; });
        loadLogs(0);
    }

    async function loadVersionInfo() {
        const box = $('version-info');
        if (!box) return;
        try {
            const v = await api('/api/version');
            const c = v.counts || {};
            box.innerHTML = '<div><strong>系統版本：</strong>v' + esc(v.version) + '（Web 版）</div>'
                + '<div><strong>執行環境：</strong>' + esc(v.server) + '</div>'
                + '<div><strong>啟動時間：</strong>' + esc(String(v.startedAt || '').slice(0, 19).replace('T', ' ')) + '</div>'
                + '<div><strong>資料庫：</strong><code>' + esc(v.dbPath) + '</code></div>'
                + '<div><strong>資料筆數：</strong>資產 ' + (c.assets || 0) + '　廠商 ' + (c.vendors || 0) + '　維修 ' + (c.repairs || 0) + '　轉移 ' + (c.transfers || 0) + '　帳號 ' + (c.users || 0) + '</div>'
                + '<div><strong>更新來源：</strong><code>' + esc(v.repo || '') + '</code>（GitHub Releases）</div>'
                + '<div><strong>版本紀錄：</strong><a href="' + esc(v.releasesUrl || v.github || '') + '" target="_blank" rel="noopener" style="color:#2563eb;">GitHub Releases</a></div>';
            const link = $('update-releases-link');
            if (link && (v.releasesUrl || v.github)) link.href = v.releasesUrl || v.github;
        } catch (e) {
            box.textContent = '無法取得版本資訊：' + e.message;
        }
    }


    function bind() {
        $('login-form').addEventListener('submit', doLogin);
        $('logout-btn').addEventListener('click', doLogout);

        document.querySelectorAll('#side-nav .nav-item').forEach(el => {
            el.addEventListener('click', () => showPage(el.getAttribute('data-page')));
        });
        initNavTree();

        const search = $('search');
        if (search) search.addEventListener('input', (e) => { state.keyword = e.target.value || ''; resetPage('assets'); renderAssetTable(); });
        // 🔍 資產選擇器（可輸入關鍵字過濾）
        // 🔍 可輸入關鍵字的選擇器（資產／廠商）
        setupCombo(assetComboConfig('r-asset'));           // 維修：選擇資產
        setupCombo(assetComboConfig('t-asset'));           // 轉移：選擇資產
        setupCombo(vendorComboConfig('vendor-edit-select', { onPick: (v) => loadVendorIntoEdit(v.id) }));  // 廠商資料維護
        setupCombo(vendorComboConfig('m-vendor', { key: (v) => v.name }));                                  // 新增維護紀錄
        setupCombo(maintRecordComboConfig());                                                                // 維護歷程：搜尋＋匯出廠商（同一欄位）
        const recycleSearch = $('recycle-search');
        if (recycleSearch) recycleSearch.addEventListener('input', (e) => { state.recycleKeyword = e.target.value || ''; resetPage('recycle'); renderRecycle(); });
        const refresh = $('refresh-btn');
        if (refresh) refresh.addEventListener('click', async () => { toast('🔄 重新載入資料...', 'info'); await refreshPage(state.page); });
        const exportBtn = $('export-btn');
        if (exportBtn) exportBtn.addEventListener('click', doExport);
        const purgeAllBtn = $('purge-all-btn');
        if (purgeAllBtn) purgeAllBtn.addEventListener('click', purgeAllRecycle);

        // 彈窗
        $('modal-close').addEventListener('click', closeDetail);
        $('modal-edit-btn').addEventListener('click', openEditFromDetail);
        $('edit-close').addEventListener('click', closeEdit);
        $('form-edit-asset').addEventListener('submit', submitEditAsset);
        $('e-delete').addEventListener('click', deleteCurrentAsset);
        $('detail-modal').addEventListener('click', (e) => { if (e.target && e.target.id === 'detail-modal') closeDetail(); });
        $('edit-modal').addEventListener('click', (e) => { if (e.target && e.target.id === 'edit-modal') closeEdit(); });
        $('vendor-modal-close').addEventListener('click', closeVendorModal);
        $('vendor-modal').addEventListener('click', (e) => { if (e.target && e.target.id === 'vendor-modal') closeVendorModal(); });
        $('vendor-modal-edit').addEventListener('click', () => {
            const id = state.vendorModalId;
            closeVendorModal();
            if (id) gotoVendorEdit(id);
        });
        $('vendor-modal-files').addEventListener('click', () => {
            const id = state.vendorModalId;
            closeVendorModal();
            if (id) openVendorFiles(id);
        });
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeDetail(); closeEdit(); closeVendorModal(); closeMaintDetail(); closeFilesModal(); } });

        // 表單
        $('form-asset').addEventListener('submit', submitAssetForm);
        $('form-repair').addEventListener('submit', submitRepairForm);
        $('form-transfer').addEventListener('submit', submitTransferForm);
        $('t-asset').addEventListener('change', updateTransferHint);
        $('t-to-dept').addEventListener('change', updateTransferHint);
        $('form-vendor').addEventListener('submit', submitCreateVendor);
        $('v-cancel').addEventListener('click', clearVendorForm);
        $('v-add-contract').addEventListener('click', () => addContractRow('v-contracts'));
        $('ve-add-contract').addEventListener('click', () => addContractRow('ve-contracts'));
        bindContractBox('v-contracts');
        bindContractBox('ve-contracts');
        renderContractRows('v-contracts', [{}]);
        renderContractRows('ve-contracts', []);
        $('form-vendor-edit').addEventListener('submit', submitVendorEdit);
        $('ve-delete').addEventListener('click', deleteVendorFromEdit);
        $('ve-cancel').addEventListener('click', clearVendorEditForm);
        $('ve-files').addEventListener('click', () => { const id = parseInt($('ve-id').value, 10) || 0; if (!id) { toast('⚠️ 請先選擇廠商。', 'warn'); return; } openVendorFiles(id); });
        $('vendor-edit-load').addEventListener('click', () => loadVendorIntoEdit($('vendor-edit-select').value));
        $('vendor-search').addEventListener('input', (e) => { state.vendorKeyword = e.target.value; resetPage('vendors'); renderVendors(); });
        $('goto-vendor-add').addEventListener('click', () => showPage('vendors'));
        $('goto-maint-add').addEventListener('click', () => showPage('vendor-maint-add'));
        $('goto-vendor-board').addEventListener('click', () => showPage('vendor-board'));
        $('maint-sort-btn').addEventListener('click', (e) => {
            e.preventDefault();
            state.maintSort = state.maintSort === 'asc' ? 'desc' : 'asc';
            renderMaint();
        });
        $('export-maint-vendor-btn').addEventListener('click', exportMaintByVendor);
        $('maint-modal-close').addEventListener('click', closeMaintDetail);
        $('maint-modal').addEventListener('click', (e) => { if (e.target && e.target.id === 'maint-modal') closeMaintDetail(); });
        $('maint-modal-files').addEventListener('click', () => { const id = state.maintModalId; if (id) openMaintDocs(id); });
        $('m-cancel').addEventListener('click', () => { ['m-date', 'm-equipment', 'm-sn', 'm-type', 'm-handler', 'm-cost', 'm-content', 'm-notes'].forEach(id => { const el = $(id); if (el) el.value = ''; }); });
        $('form-maint').addEventListener('submit', submitMaintForm);
        $('form-field-cat').addEventListener('submit', (e) => { e.preventDefault(); addField('category'); });
        $('form-field-dep').addEventListener('submit', (e) => { e.preventDefault(); addField('department'); });
        $('form-user').addEventListener('submit', submitUserForm);
        bindPermChecks();
        $('u-cancel').addEventListener('click', clearUserForm);
        $('form-my-password').addEventListener('submit', submitMyPassword);

        // 工具
        $('import-btn').addEventListener('click', importAssets);
        $('import-vendor-btn').addEventListener('click', importVendorsExcel);
        $('export-asset-sheet-btn').addEventListener('click', exportAssetSheet);
        $('export-vendor-sheet-btn').addEventListener('click', exportVendorSheet);
        $('backup-btn').addEventListener('click', downloadBackup);
        $('backup-files-btn').addEventListener('click', downloadAttachmentsZip);
        $('restore-btn').addEventListener('click', restoreDatabase);
        $('import-backup-btn').addEventListener('click', importDesktopBackupFiles);
        $('att-status-btn').addEventListener('click', loadAttachmentStatus);
        $('att-fix-btn').addEventListener('click', repairAttachmentFiles);
        $('tpl-assets-btn').addEventListener('click', () => { downloadBlob('/api/template/assets.xlsx', '資產資料匯入範本.xlsx').catch(e => toast('❌ ' + e.message, 'err')); });
        $('tpl-vendors-btn').addEventListener('click', () => { downloadBlob('/api/template/vendors.xlsx', '廠商資料匯入範本.xlsx').catch(e => toast('❌ ' + e.message, 'err')); });
        $('update-check-btn').addEventListener('click', checkUpdate);
        $('update-download-btn').addEventListener('click', downloadUpdate);
        $('update-apply-btn').addEventListener('click', applyUpdate);
        $('repair-preview-btn').addEventListener('click', previewRepair);
        $('repair-run-btn').addEventListener('click', runRepair);
        // 📜 使用日誌
        $('logs-search-btn').addEventListener('click', () => loadLogs(0));
        $('logs-reset-btn').addEventListener('click', resetLogFilters);
        $('logs-export-btn').addEventListener('click', exportLogs);
        ['logs-from', 'logs-to', 'logs-user', 'logs-action'].forEach(id => {
            const el = $(id); if (el) el.addEventListener('change', () => loadLogs(0));
        });
        const logsKw = $('logs-keyword');
        if (logsKw) logsKw.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); loadLogs(0); } });

        // 報表與附件
        $('export-vendors-btn').addEventListener('click', exportVendors);
        $('modal-export-btn').addEventListener('click', () => exportAssetHistory(state.editingAssetId));
        $('files-close').addEventListener('click', closeFilesModal);
        $('files-modal').addEventListener('click', (e) => { if (e.target && e.target.id === 'files-modal') closeFilesModal(); });
    }

    async function boot() {
        try {
            const me = await api('/api/me');
            if (me && me.user) {
                await loadFieldOptions();
                showApp(me.user);
                return;
            }
        } catch (e) { /* 未登入 */ }
        showLogin();
    }

    document.addEventListener('DOMContentLoaded', () => {
        try { bind(); } catch (e) { console.error('bind failed', e); }
        boot();
    });
})();














