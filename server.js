// =====================================================================
// IT 資產管理系統 — Web 版（獨立專案）
//   · 直接讀取 SQLite（預設 data/asset_data.db，可用 WEB_DB 指定）
//   · 不引入任何額外 npm 套件（Node 內建 http + sqlite3 / exceljs）
//   · 啟動：npm start（或 node server.js）
//   · 環境變數：WEB_PORT（預設 3010）、WEB_HOST、WEB_DB、WEB_DATA_DIR
// =====================================================================
const http = require('http');
const fs = require('fs');
const path = require('path');

const dbLib = require('./lib/db');
const auth = require('./lib/auth');
const service = require('./lib/service');
const { buildInventoryXlsx } = require('./lib/export-inventory');
const extras = require('./lib/export-extras');
const filesLib = require('./lib/files');
const importer = require('./lib/importer');
const repair = require('./lib/repair');
const audit = require('./lib/audit');
const updater = require('./lib/updater');

const APP_ROOT = __dirname;
const PUBLIC_DIR = path.join(APP_ROOT, 'public');
const APP_NAME = 'IT 資產管理系統';
const APP_VERSION = (() => { try { return require('./package.json').version; } catch (e) { return '0.0.0'; } })();

// ── 設定 ───────────────────────────────────────────────
function loadConfig() {
    let fileCfg = {};
    try { fileCfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf-8')); } catch (e) {}
    const envPort = parseInt(process.env.WEB_PORT, 10);
    const envDb = String(process.env.WEB_DB || '').trim();
    const cfgDb = String(fileCfg.dbPath || '').trim();
    let dbPath = '', dbSource = '';
    if (envDb !== '') { dbPath = envDb; dbSource = 'env'; }
    else if (cfgDb !== '') { dbPath = cfgDb; dbSource = 'config'; }
    else { dbPath = path.join(APP_ROOT, 'data', 'asset_data.db'); dbSource = 'default'; }
    return {
        port: envPort || parseInt(fileCfg.port, 10) || 3010,
        host: process.env.WEB_HOST || fileCfg.host || '0.0.0.0',
        dbPath: dbPath,
        dbSource: dbSource,
        readOnly: false
    };
}
const CONFIG = loadConfig();
const DEFAULT_DB_PATH = path.join(APP_ROOT, 'data', 'asset_data.db');
const DB_SOURCE_LABEL = { env: '環境變數 WEB_DB', config: 'config.json', default: '預設（專案內 data）', new: '新建資料庫' };

let db = null;
let ctx = null;
let dbq = null;

// ── HTTP 小工具 ─────────────────────────────────────────
const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.ico': 'image/x-icon',
    '.png': 'image/png',
    '.svg': 'image/svg+xml'
};

function baseHeaders(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Cache-Control', 'no-store');
}

function sendJson(res, status, obj) {
    const body = Buffer.from(JSON.stringify(obj), 'utf-8');
    baseHeaders(res);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length });
    res.end(body);
}

function readJsonBody(req, limit) {
    return new Promise((resolve, reject) => {
        let size = 0;
        const chunks = [];
        req.on('data', (c) => {
            size += c.length;
            if (size > (limit || 65536)) { reject(new Error('請求內容過大。')); try { req.destroy(); } catch (e) {} return; }
            chunks.push(c);
        });
        req.on('end', () => {
            if (!chunks.length) return resolve({});
            try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8'))); }
            catch (e) { reject(new Error('請求內容格式錯誤（需為 JSON）。')); }
        });
        req.on('error', (err) => reject(err));
    });
}

function clientIp(req) {
    const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    return fwd || (req.socket && req.socket.remoteAddress) || 'unknown';
}

const publicUser = (s) => ({
    username: s.username,
    displayName: s.displayName,
    role: (s.perms || []).indexOf('all') >= 0 ? 'admin' : 'user',
    perms: Array.isArray(s.perms) && s.perms.length ? s.perms : ((s.role === 'admin') ? ['all'] : ['query'])
});

// ── 靜態檔案（白名單，避免路徑穿越）────────────────────
const STATIC_FILES = {
    '/': 'index.html',
    '/index.html': 'index.html',
    '/app.js': 'app.js',
    '/styles.css': 'styles.css',
    '/app.ico': 'app.ico'
};

function serveStatic(req, res, pathname) {
    const name = STATIC_FILES[pathname];
    if (!name) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('404 Not Found'); return; }
    const full = path.join(PUBLIC_DIR, name);
    fs.readFile(full, (err, data) => {
        if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('404 Not Found'); return; }
        baseHeaders(res);
        res.writeHead(200, {
            'Content-Type': MIME[path.extname(name)] || 'application/octet-stream',
            'Content-Length': data.length,
            // 一律重新驗證：避免更新後瀏覽器仍使用舊版 app.js / index.html（會造成新舊前端不一致）
            'Cache-Control': 'no-cache, must-revalidate'
        });
        res.end(data);
    });
}

// ── API：登入 / 登出 ─────────────────────────────────────
async function handleLogin(req, res) {
    const ip = clientIp(req);
    if (auth.isBlocked(ip)) {
        const sec = auth.remainingBlockSeconds(ip);
        return sendJson(res, 429, { ok: false, message: `嘗試次數過多，請於 ${sec} 秒後再試。` });
    }
    let body = null;
    try { body = await readJsonBody(req, 8192); } catch (e) { return sendJson(res, 400, { ok: false, message: e.message }); }
    const username = String((body && body.username) || '').trim();
    const password = String((body && body.password) || '');
    if (!username || !password) return sendJson(res, 400, { ok: false, message: '請輸入帳號與密碼。' });

    let row = null;
    try {
        const rows = await dbq.all(`SELECT * FROM app_users WHERE username = ? COLLATE NOCASE LIMIT 1`, [username]);
        row = rows[0] || null;
    } catch (e) {
        return sendJson(res, 500, { ok: false, message: '讀取帳號資料失敗：' + (e.message || e) });
    }
    if (!row || !row.is_active || !auth.verifyPassword(password, row.password_salt, row.password_hash)) {
        const blocked = auth.recordFailure(ip);
        audit.write(ctx, { username: username, action: 'login.fail', detail: '帳號或密碼錯誤（' + ip + '）', ip: ip });
        return sendJson(res, 401, { ok: false, message: blocked ? '嘗試次數過多，請稍後再試。' : '帳號或密碼錯誤。' });
    }
    auth.clearFailures(ip);
    const session = auth.createSession(row);
    session.ip = ip;
    auditLog(session, 'login', { detail: '登入成功（' + ip + '）' });
    baseHeaders(res);
    res.setHeader('Set-Cookie', auth.cookieHeader(session.sid));
    console.log(`[login] ${session.username} (${session.role}) from ${ip}`);
    return sendJson(res, 200, { ok: true, user: publicUser(session) });
}

function handleLogout(req, res) {
    const s = auth.getSession(req);
    if (s) {
        s.ip = clientIp(req);
        auditLog(s, 'logout', { detail: '登出系統' });
        auth.destroySession(s.sid);
        console.log(`[logout] ${s.username}`);
    }
    baseHeaders(res);
    res.setHeader('Set-Cookie', auth.clearCookieHeader());
    return sendJson(res, 200, { ok: true });
}

// ── API：資產清單 ────────────────────────────────────────
async function handleAssets(res) {
    const rows = await dbq.all(`
        SELECT a.id, a.asset_no, a.name, a.category, a.sn, a.custodian, a.location,
               a.vendor_id, a.status, a.purchase_date, a.warranty_date, a.scrap_reason,
               a.spec_note, a.notes, a.department, COALESCE(v.name, '') AS vendor_name
        FROM assets_new a
        LEFT JOIN vendors_new v ON a.vendor_id = v.id
        WHERE a.is_deleted = 0
        ORDER BY COALESCE(NULLIF(a.department, ''), 'IT') ASC, a.asset_no ASC`);
    return sendJson(res, 200, { ok: true, count: rows.length, assets: rows });
}

// ── API：欄位選項（大類／部門中文名稱）──────────────────
async function handleFieldOptions(res) {
    let categories = [], departments = [];
    try { categories = await dbq.all(`SELECT value, label, code, sort_order FROM field_options WHERE field_type = 'category' ORDER BY sort_order ASC, id ASC`); } catch (e) {}
    try { departments = await dbq.all(`SELECT value, label, code, sort_order FROM field_options WHERE field_type = 'department' ORDER BY sort_order ASC, id ASC`); } catch (e) {}
    return sendJson(res, 200, { ok: true, categories: categories, departments: departments });
}

// ── API：單一資產履歷（基本資料 + 維修 + 轉移）───────────
async function handleAssetDetail(res, id) {
    const rows = await dbq.all(`
        SELECT a.*, COALESCE(v.name, '') AS vendor_name
        FROM assets_new a LEFT JOIN vendors_new v ON a.vendor_id = v.id
        WHERE a.id = ? AND a.is_deleted = 0`, [id]);
    const asset = rows[0] || null;
    if (!asset) return sendJson(res, 404, { ok: false, message: '找不到該資產。' });
    const repairs = await dbq.all(`SELECT id, asset_no, fault_description, repair_vendor, reported_date, completed_date, cost, status, notes FROM repairs_new WHERE asset_id = ? ORDER BY id DESC`, [id]);
    const transfers = await dbq.all(`SELECT id, asset_no, from_custodian, to_custodian, from_location, to_location, from_department, to_department, transfer_date, reason, notes FROM transfers_new WHERE asset_id = ? ORDER BY id DESC`, [id]);
    return sendJson(res, 200, { ok: true, asset: asset, repairs: repairs, transfers: transfers });
}

// ── API：匯出盤點總表（xlsx 直接下載）────────────────────
async function handleExportInventory(res, session) {
    const result = await buildInventoryXlsx(dbq);
    const asciiName = 'IT_Asset_Inventory_' + result.stamp + '.xlsx';
    const cnName = 'IT_資產盤點總表_' + result.stamp + '.xlsx';
    baseHeaders(res);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="' + asciiName + '"; filename*=UTF-8\'\'' + encodeURIComponent(cnName));
    res.setHeader('Content-Length', result.buffer.length);
    console.log(`[export] inventory by ${session.username}: ${result.count} assets, ${result.buffer.length} bytes`);
    res.end(result.buffer);
}

// ── Session 持久化介面（web_sessions 表）────────────────
function makeSessionStore(c) {
    return {
        loadAll: async (now) => {
            try { await c.run(`DELETE FROM web_sessions WHERE expires <= ?`, [now]); } catch (e) {}
            const rows = await c.all(`SELECT sid, user_id, username, display_name, role, perms, created_at, expires FROM web_sessions`);
            return rows.map(r => ({ sid: r.sid, id: r.user_id, username: r.username, displayName: r.display_name, role: r.role, perms: service.parsePerms(r.perms || (r.role === 'admin' ? 'all' : 'query')), createdAt: r.created_at, expires: r.expires }));
        },
        insert: (s) => c.run(`INSERT OR REPLACE INTO web_sessions (sid, user_id, username, display_name, role, perms, created_at, expires) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [s.sid, s.id, s.username, s.displayName, s.role, service.permsToText(s.perms || []), s.createdAt, s.expires]),
        remove: (sid) => c.run(`DELETE FROM web_sessions WHERE sid = ?`, [sid]),
        removeByUser: (id) => c.run(`DELETE FROM web_sessions WHERE user_id = ?`, [id])
    };
}

// ── 資料庫還原 / 重新開啟 ───────────────────────────────
async function reopenDb() {
    const dbPath = path.resolve(CONFIG.dbPath);
    db = await dbLib.openDb(dbPath, { readOnly: false });
    ctx = dbLib.makeCtx(db);
    dbq = ctx;
    try { await ctx.exec('PRAGMA journal_mode = WAL'); } catch (e) {}
    await service.ensureSchema(ctx);
    await audit.ensureSchema(ctx);
    await auth.init(makeSessionStore(ctx));   // 重新載入（還原後同步）
}

async function handleRestoreDb(req, res, session) {
    if (!isAdmin(session)) return denyReadOnly(res);
    const d = await body(req, 300 * 1024 * 1024);
    if (String(d.confirm || '').trim().toUpperCase() !== 'RESTORE') throw new Error('請在確認欄輸入 RESTORE 才會執行還原。');
    const buf = Buffer.from(String(d.dataBase64 || ''), 'base64');
    if (buf.length < 512) throw new Error('檔案內容為空或過小。');
    if (buf.slice(0, 16).toString('latin1') !== 'SQLite format 3\u0000') throw new Error('檔案不是有效的 SQLite 資料庫。');

    const dbPath = path.resolve(CONFIG.dbPath);
    const dir = path.dirname(dbPath);
    const backupsDir = path.join(dir, 'backups');
    filesLib.ensureDir(backupsDir);
    const stampTxt = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '');
    const safety = path.join(backupsDir, 'asset_data_before_restore_' + stampTxt + '.db');

    try { await ctx.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch (e) {}
    fs.copyFileSync(dbPath, safety);
    await dbLib.close(db);
    ['-wal', '-shm'].forEach(s => { try { const p = dbPath + s; if (fs.existsSync(p)) fs.unlinkSync(p); } catch (e) {} });
    fs.writeFileSync(dbPath, buf);
    await reopenDb();
    audit.write(ctx, { session: session, action: 'restore.db', target: 'system', detail: '還原資料庫；還原前備份:' + safety });
    console.log(`[restore] db restored by ${session.username}; safety backup: ${safety}`);
    return ok(res, { restored: true, safety: safety });
}

// ── 匯入單機版備份（.zip／.db）────────────────────────────
async function handleImportDesktopBackup(req, res, session) {
    if (!isAdmin(session)) return denyReadOnly(res);
    const d = await body(req, 400 * 1024 * 1024);
    const list = Array.isArray(d.files) ? d.files : [];
    if (!list.length) throw new Error('請選擇要匯入的檔案（.zip 或 .db）。');
    const files = list
        .map(f => ({ name: String((f && f.name) || ''), buffer: Buffer.from(String((f && f.dataBase64) || ''), 'base64') }))
        .filter(f => f.buffer.length);
    if (!files.length) throw new Error('檔案內容為空。');

    const dbPath = path.resolve(CONFIG.dbPath);
    const dataDir = path.dirname(dbPath);
    const result = await importer.importDesktopBackup({
        ctx: ctx, dataDir: dataDir, dbPath: dbPath,
        files: files, importFields: d.importFields !== false
    });
    // 舊備份可能只有單筆合約欄位 → 匯入後升級成多筆合約
    if (result.dbImported) {
        try { await service.migrateLegacyVendorContracts(ctx); } catch (e) { console.error('[import] contract migration failed: ' + (e && e.message)); }
        // 舊備份的廠商層級採購合約檔案 → 分配到各筆維護合約
        try { await service.migrateVendorContractFiles(ctx); } catch (e) { console.error('[import] contract file migration failed: ' + (e && e.message)); }
    }
    console.log(`[import] desktop backup by ${session.username}: db=${result.dbImported ? result.dbName : '(none)'} tables=${JSON.stringify(result.tables)} attachments=${result.attachments} repointed=${result.repointed}`);
    auditLog(session, 'import.desktop', { target: 'system', detail: '來源:' + (result.dbName || '(僅附件)') + ' ｜ 附件:' + result.attachments + ' ｜ 路徑修正:' + result.repointed });
    return ok(res, result);
}

// ── 附件路徑狀態／修復（上傳單機版附件資料夾 ZIP）──────────
async function handleAttachmentsStatus(res, session) {
    if (!isAdmin(session)) return denyReadOnly(res);
    const dataDir = path.dirname(path.resolve(CONFIG.dbPath));
    return ok(res, await importer.checkStoredPaths(ctx, dataDir));
}

async function handleRepairAttachments(req, res, session) {
    if (!isAdmin(session)) return denyReadOnly(res);
    const d = await body(req, 400 * 1024 * 1024);
    const list = Array.isArray(d.files) ? d.files : [];
    const files = list
        .map(f => ({ name: String((f && f.name) || ''), buffer: Buffer.from(String((f && f.dataBase64) || ''), 'base64') }))
        .filter(f => f.buffer.length);
    if (list.length && !files.length) throw new Error('檔案內容為空。');
    const dataDir = path.dirname(path.resolve(CONFIG.dbPath));
    const result = await importer.repairAttachments({ ctx: ctx, dataDir: dataDir, files: files });
    console.log(`[attachments] repair by ${session.username}: extracted=${result.extracted} repointed=${result.repointed} valid=${result.after.existing}/${result.after.total}`);
    auditLog(session, 'attachment.repair', { target: 'system', detail: '解壓:' + result.extracted + ' ｜ 路徑修正:' + result.repointed + ' ｜ 可用:' + result.after.existing + '/' + result.after.total });
    return ok(res, result);
}

// ── 線上更新（GitHub Releases）──────────────────────────
async function handleUpdateCheck(res, session) {
    if (!isAdmin(session)) return denyReadOnly(res);
    const rel = await updater.fetchLatest(true);
    const hasUpdate = updater.compareVersions(rel.version, APP_VERSION) > 0;
    const asset = updater.pickAsset(rel);
    return ok(res, {
        current: APP_VERSION,
        latest: rel.version,
        hasUpdate: hasUpdate,
        notes: rel.notes,
        publishedAt: rel.publishedAt,
        pageUrl: rel.pageUrl || updater.releasesPageUrl(),
        repo: updater.repoSlug(),
        asset: asset ? { name: asset.name, size: asset.size } : null
    });
}

async function handleUpdateDownload(res, session) {
    if (!isAdmin(session)) return denyReadOnly(res);
    const rel = await updater.fetchLatest(false);
    const staged = await updater.stage(rel);
    console.log(`[update] downloaded v${rel.version} (${staged.files} files, ${staged.size} bytes) by ${session.username}`);
    auditLog(session, 'update.download', { target: 'system', detail: '版本 v' + rel.version + ' ｜ 檔案數:' + staged.files });
    return ok(res, {
        version: rel.version, files: staged.files, size: staged.size,
        versionInPkg: staged.versionInPkg, stagedDir: staged.stagedDir
    });
}

async function handleUpdateApply(req, res, session) {
    if (!isAdmin(session)) return denyReadOnly(res);
    const d = await body(req);
    if (String(d.confirm || '').trim().toUpperCase() !== 'UPDATE') throw new Error('請在確認欄輸入 UPDATE 才會套用更新。');
    const rel = await updater.fetchLatest(false);
    const stagedDir = path.join(APP_ROOT, 'updates', 'staged');
    if (!fs.existsSync(stagedDir)) throw new Error('尚未下載更新檔，請先按「⬇️ 下載更新檔」。');
    const out = updater.applyStaged(stagedDir, APP_VERSION, rel.version);
    console.log(`[update] applied v${rel.version} (${out.applied} files) by ${session.username}; backup: ${out.backup}`);
    auditLog(session, 'update.apply', { target: 'system', detail: 'v' + APP_VERSION + ' → v' + rel.version + ' ｜ 檔案:' + out.applied + ' ｜ 備份:' + out.backup });
    return ok(res, { applied: out.applied, from: APP_VERSION, to: rel.version, backup: out.backup, restartRequired: true });
}

async function handleUpdateRestart(res, session) {
    if (!isAdmin(session)) return denyReadOnly(res);
    console.log(`[update] restart requested by ${session.username}`);
    auditLog(session, 'update.restart', { target: 'system', detail: '重新啟動服務' });
    ok(res, { restarting: true });
    setTimeout(() => { try { updater.scheduleRestart(); } catch (e) { console.error('[update] restart failed: ' + (e.message || e)); } }, 300);
}

// ── 資料修復（一次性：重新編號／清除重複備註）──────────
async function handleRepairData(req, res, session) {
    if (!isAdmin(session)) return denyReadOnly(res);
    const d = await body(req);
    const dryRun = !!d.dryRun;
    if (!dryRun && String(d.confirm || '').trim().toUpperCase() !== 'REPAIR') {
        throw new Error('請在確認欄輸入 REPAIR 才會執行修復。');
    }
    let safety = '';
    if (!dryRun) {
        const dbPath = path.resolve(CONFIG.dbPath);
        const dir = path.dirname(dbPath);
        const backupsDir = path.join(dir, 'backups');
        filesLib.ensureDir(backupsDir);
        try { await ctx.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch (e) {}
        safety = path.join(backupsDir, 'repair_before_' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '') + '.db');
        fs.copyFileSync(dbPath, safety);
    }
    const out = await repair.repairData(ctx, {
        dryRun: dryRun,
        fixNotes: d.fixNotes !== false,
        renumber: d.renumber !== false
    });
    if (!dryRun) {
        console.log(`[repair] by ${session.username}: notes=${out.notesCleared} renumbered=${out.renumbered} backup=${safety}`);
        auditLog(session, 'repair.data', { target: 'system', detail: '重新編號:' + out.renumbered + ' ｜ 清除重複備註:' + out.notesCleared + ' ｜ 備份:' + safety });
    }
    return ok(res, Object.assign({}, out, { safety: safety }));
}

// ── 版本資訊 ───────────────────────────────────────────
async function handleVersionInfo(res, session) {
    if (!isAdmin(session)) return denyReadOnly(res);
    let counts = {};
    try {
        counts.assets = (await ctx.get(`SELECT COUNT(*) AS c FROM assets_new WHERE is_deleted = 0`)).c;
        counts.vendors = (await ctx.get(`SELECT COUNT(*) AS c FROM vendors_new`)).c;
        counts.repairs = (await ctx.get(`SELECT COUNT(*) AS c FROM repairs_new`)).c;
        counts.transfers = (await ctx.get(`SELECT COUNT(*) AS c FROM transfers_new`)).c;
        counts.users = (await ctx.get(`SELECT COUNT(*) AS c FROM app_users`)).c;
    } catch (e) {}
    return ok(res, {
        version: APP_VERSION,
        server: 'Node ' + process.version,
        startedAt: STARTED_AT,
        dataDir: path.dirname(path.resolve(CONFIG.dbPath)),
        dbPath: path.resolve(CONFIG.dbPath),
        counts: counts,
        repo: updater.repoSlug(),
        releasesUrl: updater.releasesPageUrl(),
        github: updater.releasesPageUrl()
    });
}

// ── 附件下載 / ZIP 備份 ────────────────────────────────
async function handleFileDownload(req, res, session, query) {
    const target = String(query.get('path') || '');
    const info = filesLib.readFileForDownload(path.dirname(path.resolve(CONFIG.dbPath)), target);
    baseHeaders(res);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', 'attachment; filename*=UTF-8\'\'' + encodeURIComponent(info.name));
    res.setHeader('Content-Length', info.size);
    fs.createReadStream(info.fullPath).pipe(res);
}

async function handleFilesZip(res, session) {
    if (!isAdmin(session)) return denyReadOnly(res);
    const dataDir = path.dirname(path.resolve(CONFIG.dbPath));
    const zip = filesLib.zipFolder(dataDir, 'vendor_files');
    if (!zip.count) return sendJson(res, 404, { ok: false, message: '目前沒有附件檔可備份。' });
    const stampTxt = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    baseHeaders(res);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="vendor_files_' + stampTxt + '.zip"');
    res.setHeader('Content-Length', zip.buffer.length);
    console.log(`[backup] attachments zip by ${session.username}: ${zip.count} files, ${zip.buffer.length} bytes`);
    auditLog(session, 'backup.files', { target: 'system', detail: '下載附件 ZIP：' + zip.count + ' 個檔案' });
    res.end(zip.buffer);
}

const STARTED_AT = new Date().toISOString();

function sendXlsx(res, buffer, cnName, asciiName) {
    baseHeaders(res);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="' + (asciiName || 'export.xlsx') + '"; filename*=UTF-8\'\'' + encodeURIComponent(cnName || 'export.xlsx'));
    res.setHeader('Content-Length', buffer.length);
    res.end(buffer);
}

// ── 權限判斷（勾選式：all / query / vendor / asset）──────
function permsOf(session) {
    if (session && Array.isArray(session.perms) && session.perms.length) return session.perms;
    return (session && session.role === 'admin') ? ['all'] : ['query'];
}
function hasPerm(session, perm) {
    const list = permsOf(session);
    return list.indexOf('all') >= 0 || list.indexOf(perm) >= 0;
}
// 「全功能」＝系統管理員（帳號管理、欄位管理、備份還原／版本資訊）
function isAdmin(session) { return hasPerm(session, 'all'); }
function denyPerm(res, label) {
    return sendJson(res, 403, { ok: false, message: '權限不足：需要「' + label + '」權限。' });
}
function need(res, session, perm, label) {
    if (hasPerm(session, perm)) return true;
    denyPerm(res, label);
    return false;
}
function denyReadOnly(res) { return denyPerm(res, '全功能'); }

// 使用日誌（不影響主流程）
function auditLog(session, action, opts) {
    try { audit.log(ctx, session, action, opts || {}); } catch (e) { console.error('[audit] ' + (e && e.message)); }
}
function ok(res, data) { return sendJson(res, 200, Object.assign({ ok: true }, data || {})); }
async function body(req, limit) {
    try { return await readJsonBody(req, limit || (4 * 1024 * 1024)); }
    catch (e) { throw new Error(e.message || '請求內容格式錯誤。'); }
}

// ── 寫入 API（依權限勾選判斷）───────────────────────────
async function handleWriteApi(req, res, session, p) {
    const m = req.method;
    let mm;
    const canAsset = () => need(res, session, 'asset', '資產管理');
    const canVendor = () => need(res, session, 'vendor', '廠商管理');
    const canAdmin = () => need(res, session, 'all', '全功能');

    // 資產（資產管理權限）
    if (m === 'POST' && p === '/api/assets') {
        if (!canAsset()) return;
        const d = await body(req);
        const r = await service.createAsset(ctx, d, session);
        auditLog(session, 'asset.create', { target: 'asset', targetId: r.id, targetNo: r.asset_no, detail: '設備:' + (d.name || '') + ' ｜ 大類:' + (d.category || '') + ' ｜ 部門:' + (d.department || 'IT') });
        return ok(res, r);
    }
    if (m === 'PUT' && (mm = /^\/api\/assets\/(\d+)$/.exec(p))) {
        if (!canAsset()) return;
        const d = await body(req);
        const r = await service.updateAsset(ctx, mm[1], d, session);
        auditLog(session, 'asset.update', { target: 'asset', targetId: mm[1], detail: '設備:' + (d.name || '') + (d.status ? ' ｜ 狀態:' + d.status : '') });
        return ok(res, r);
    }
    if (m === 'DELETE' && (mm = /^\/api\/assets\/(\d+)$/.exec(p))) {
        if (!canAsset()) return;
        const r = await service.deleteAsset(ctx, mm[1], session);
        auditLog(session, 'asset.delete', { target: 'asset', targetId: mm[1], targetNo: (r && (r.asset_no || r.assetNo)) || '', detail: '移至回收桶' });
        return ok(res, { asset: r });
    }
    if (m === 'POST' && (mm = /^\/api\/assets\/(\d+)\/restore$/.exec(p))) {
        if (!canAsset()) return;
        const r = await service.restoreAsset(ctx, mm[1], session);
        auditLog(session, 'asset.restore', { target: 'asset', targetId: mm[1], targetNo: (r && r.asset_no) || '', detail: '從回收桶還原' });
        return ok(res, { asset: r });
    }
    // 🗑️ 回收桶：永久刪除單筆（含維修／轉移／履歷）
    if (m === 'DELETE' && (mm = /^\/api\/assets\/(\d+)\/purge$/.exec(p))) {
        if (!canAsset()) return;
        const r = await service.purgeAsset(ctx, mm[1], session);
        auditLog(session, 'asset.purge', { target: 'asset', targetId: mm[1], targetNo: (r && r.asset_no) || '', detail: '永久刪除（含維修／轉移／履歷）' + ((r && r.name) ? '：' + r.name : '') });
        return ok(res, { purged: true, asset: r });
    }
    // 🧹 回收桶：全部清空（全功能）
    if (m === 'POST' && p === '/api/recycle/purge-all') {
        if (!canAdmin()) return;
        const d = await body(req);
        if (String(d.confirm || '').trim().toUpperCase() !== 'PURGE') throw new Error('請在確認欄輸入 PURGE 才會清空回收桶。');
        const r = await service.purgeRecycleAll(ctx, session);
        const nos = (r.assetNos || []).slice(0, 20).join('、') + ((r.assetNos || []).length > 20 ? '…' : '');
        auditLog(session, 'recycle.purge_all', { target: 'system', detail: '清空回收桶：' + r.purged + ' 筆' + (nos ? '（' + nos + '）' : '') });
        return ok(res, { purged: r.purged });
    }

    // 維修（資產管理權限）
    if (m === 'POST' && p === '/api/repairs') {
        if (!canAsset()) return;
        const d = await body(req);
        const r = await service.createRepair(ctx, d, session);
        auditLog(session, 'repair.create', { target: 'asset', targetId: d.asset_id, detail: '送修:' + (d.fault_description || '') + ' ｜ 廠商:' + (d.repair_vendor || '') });
        return ok(res, r);
    }
    if (m === 'POST' && (mm = /^\/api\/repairs\/(\d+)\/complete$/.exec(p))) {
        if (!canAsset()) return;
        const r = await service.completeRepair(ctx, mm[1], session);
        auditLog(session, 'repair.complete', { target: 'repair', targetId: mm[1], detail: '維修完工' });
        return ok(res, r);
    }
    if (m === 'DELETE' && (mm = /^\/api\/repairs\/(\d+)$/.exec(p))) {
        if (!canAsset()) return;
        const r = await service.deleteRepair(ctx, mm[1]);
        auditLog(session, 'repair.delete', { target: 'repair', targetId: mm[1], detail: '刪除維修紀錄' });
        return ok(res, { repair: r });
    }

    // 轉移（資產管理權限）
    if (m === 'POST' && p === '/api/transfers') {
        if (!canAsset()) return;
        const d = await body(req);
        const r = await service.createTransfer(ctx, d, session);
        auditLog(session, 'transfer.create', { target: 'asset', targetId: d.asset_id, detail: '轉移至部門:' + (d.to_department || '') + ' ｜ 保管人:' + (d.to_custodian || '') });
        return ok(res, r);
    }
    if (m === 'DELETE' && (mm = /^\/api\/transfers\/(\d+)$/.exec(p))) {
        if (!canAsset()) return;
        const r = await service.deleteTransfer(ctx, mm[1]);
        auditLog(session, 'transfer.delete', { target: 'transfer', targetId: mm[1], detail: '刪除轉移紀錄' });
        return ok(res, { transfer: r });
    }

    // 廠商（廠商管理權限）
    if (m === 'POST' && p === '/api/vendors') {
        if (!canVendor()) return;
        const d = await body(req);
        const r = await service.saveVendor(ctx, d, session);
        auditLog(session, (r && r.created ? 'vendor.create' : 'vendor.update'), { target: 'vendor', targetId: r && r.id, targetNo: d.name || '', detail: '廠商:' + (d.name || '') + (r && r.contracts !== undefined ? ' ｜ 合約:' + r.contracts + ' 筆' : '') });
        return ok(res, r);
    }
    if (m === 'PUT' && (mm = /^\/api\/vendors\/(\d+)$/.exec(p))) {
        if (!canVendor()) return;
        const d = await body(req); d.id = parseInt(mm[1], 10);
        const r = await service.saveVendor(ctx, d, session);
        auditLog(session, 'vendor.update', { target: 'vendor', targetId: d.id, targetNo: d.name || '', detail: '廠商:' + (d.name || '') + (r && r.contracts !== undefined ? ' ｜ 合約:' + r.contracts + ' 筆' : '') });
        return ok(res, r);
    }
    if (m === 'DELETE' && (mm = /^\/api\/vendors\/(\d+)$/.exec(p))) {
        if (!canVendor()) return;
        const r = await service.deleteVendor(ctx, mm[1]);
        auditLog(session, 'vendor.delete', { target: 'vendor', targetId: mm[1], targetNo: (r && r.name) || '', detail: '刪除廠商' + ((r && r.name) ? '：' + r.name : '') });
        return ok(res, { vendor: r });
    }

    // 廠商維護紀錄（廠商管理權限）
    if (m === 'POST' && p === '/api/vendor-maint') {
        if (!canVendor()) return;
        const d = await body(req);
        const r = await service.createVendorMaint(ctx, d, session);
        auditLog(session, 'maint.create', { target: 'vendor_maint', targetId: r && r.id, targetNo: d.vendor_name || '', detail: '廠商:' + (d.vendor_name || '') + ' ｜ 設備:' + (d.equipment || '') + ' ｜ 日期:' + (d.maint_date || '') });
        return ok(res, r);
    }
    if (m === 'DELETE' && (mm = /^\/api\/vendor-maint\/(\d+)$/.exec(p))) {
        if (!canVendor()) return;
        const r = await service.deleteVendorMaint(ctx, mm[1]);
        auditLog(session, 'maint.delete', { target: 'vendor_maint', targetId: mm[1], targetNo: (r && r.vendor_name) || '', detail: '刪除維護紀錄' });
        return ok(res, { record: r });
    }

    // 欄位管理（全功能）
    if (m === 'POST' && p === '/api/field-options') {
        if (!canAdmin()) return;
        const d = await body(req);
        const r = await service.addFieldOption(ctx, d);
        auditLog(session, 'field.create', { target: 'field', detail: (d.type === 'department' ? '部門' : '大類') + '：' + (d.label || '') + '（' + (d.code || '') + '）' });
        return ok(res, r);
    }
    if (m === 'DELETE' && (mm = /^\/api\/field-options\/(\d+)$/.exec(p))) {
        if (!canAdmin()) return;
        const r = await service.deleteFieldOption(ctx, mm[1]);
        auditLog(session, 'field.delete', { target: 'field', targetId: mm[1], detail: '刪除欄位選項' });
        return ok(res, { option: r });
    }

    // 帳號管理（全功能）
    if (m === 'POST' && p === '/api/users') {
        if (!canAdmin()) return;
        const d = await body(req);
        const r = await service.createUserAccount(ctx, d);
        auditLog(session, 'user.create', { target: 'user', targetNo: d.username, detail: '帳號:' + (d.username || '') + ' ｜ 權限:' + (Array.isArray(d.perms) ? d.perms.join(',') : (d.role || '')) });
        return ok(res, r);
    }
    if (m === 'PUT' && (mm = /^\/api\/users\/(\d+)$/.exec(p))) {
        if (!canAdmin()) return;
        const uid = parseInt(mm[1], 10);
        const d = await body(req);
        const out = await service.updateUserAccount(ctx, uid, d, { id: session.id });
        if (out && out.isActive === false) auth.invalidateUser(uid);            // 停用 → 立即踢出
        else auth.updateUserSessions(uid, { perms: out.perms, role: out.role }); // 改權限 → 直接生效
        auditLog(session, 'user.update', { target: 'user', targetId: uid, targetNo: out && out.username, detail: '帳號:' + ((out && out.username) || uid) + ' ｜ 權限:' + ((out && out.perms) || []).join(',') + ((out && out.isActive === false) ? ' ｜ 已停用' : '') });
        return ok(res, out);
    }
    if (m === 'POST' && (mm = /^\/api\/users\/(\d+)\/password$/.exec(p))) {
        if (!canAdmin()) return;
        const uid = parseInt(mm[1], 10);
        const d = await body(req);
        const out = await service.resetUserPassword(ctx, uid, d.newPassword);
        if (uid !== session.id) auth.invalidateUser(uid);   // 重設密碼 → 舊登入失效
        auditLog(session, 'password.reset', { target: 'user', targetId: uid, targetNo: out && out.username, detail: '重設帳號密碼:' + ((out && out.username) || uid) });
        return ok(res, out);
    }
    if (m === 'DELETE' && (mm = /^\/api\/users\/(\d+)$/.exec(p))) {
        if (!canAdmin()) return;
        const uid = parseInt(mm[1], 10);
        const out = await service.deleteUserAccount(ctx, uid, { id: session.id });
        auth.invalidateUser(uid);
        auditLog(session, 'user.delete', { target: 'user', targetId: uid, targetNo: out && out.username, detail: '刪除帳號:' + ((out && out.username) || uid) });
        return ok(res, out);
    }

    // 匯入資產（Excel，base64）→ 資產管理
    if (m === 'POST' && p === '/api/import/assets') {
        if (!canAsset()) return;
        const d = await body(req, 24 * 1024 * 1024);
        const b64 = String(d.dataBase64 || '');
        if (!b64) throw new Error('沒有收到檔案內容。');
        const buf = Buffer.from(b64, 'base64');
        if (!buf.length) throw new Error('檔案內容為空。');
        const result = await service.importAssetsFromXlsx(ctx, buf, d.fileName || 'import.xlsx', session);
        auditLog(session, 'import.assets', { target: 'asset', detail: '檔案:' + (d.fileName || '') + ' ｜ 新增:' + result.inserted + ' ｜ 更新:' + result.updated + ' ｜ 失敗:' + result.errors.length });
        console.log(`[import] assets by ${session.username}: +${result.inserted}, updated ${result.updated}, errors ${result.errors.length}`);
        return ok(res, result);
    }

    // 匯入廠商（Excel，base64）→ 廠商管理
    if (m === 'POST' && p === '/api/import/vendors') {
        if (!canVendor()) return;
        const d = await body(req, 24 * 1024 * 1024);
        const buf = Buffer.from(String(d.dataBase64 || ''), 'base64');
        if (!buf.length) throw new Error('沒有收到檔案內容。');
        const result = await service.importVendorsFromXlsx(ctx, buf, d.fileName || 'vendors.xlsx', session);
        auditLog(session, 'import.vendors', { target: 'vendor', detail: '檔案:' + (d.fileName || '') + ' ｜ 新增:' + result.inserted + ' ｜ 更新:' + result.updated + ' ｜ 合約:' + (result.contracts || 0) + ' ｜ 失敗:' + result.errors.length });
        console.log(`[import] vendors by ${session.username}: +${result.inserted}, updated ${result.updated}, errors ${result.errors.length}`);
        return ok(res, result);
    }

    // 廠商附件（NDA / 合約）→ 廠商管理
    const dataDir = path.dirname(path.resolve(CONFIG.dbPath));
    if (m === 'POST' && (mm = /^\/api\/vendors\/(\d+)\/files$/.exec(p))) {
        if (!canVendor()) return;
        const d = await body(req, 60 * 1024 * 1024);
        const kind = (d.kind === 'contract') ? 'contract' : 'nda';
        const result = await service.addVendorFiles(ctx, dataDir, mm[1], kind, d.files || []);
        auditLog(session, 'vendor.file.upload', { target: 'vendor', targetId: mm[1], detail: '類型:' + (kind === 'contract' ? '採購合約' : 'NDA') + ' ｜ 檔案數:' + ((d.files || []).length) });
        return ok(res, result);
    }
    if (m === 'POST' && (mm = /^\/api\/vendors\/(\d+)\/files\/delete$/.exec(p))) {
        if (!canVendor()) return;
        const d = await body(req);
        const kind = (d.kind === 'contract') ? 'contract' : 'nda';
        const out = await service.removeVendorFile(ctx, dataDir, mm[1], kind, d.path);
        auditLog(session, 'vendor.file.delete', { target: 'vendor', targetId: mm[1], detail: '刪除附件:' + ((d.path || '').split(/[\\/]/).pop() || '') });
        return ok(res, out);
    }

    // 📎 單筆維護合約的採購文件（每筆合約各自上傳／刪除）
    if (m === 'POST' && (mm = /^\/api\/vendors\/(\d+)\/contracts\/(\d+)\/files$/.exec(p))) {
        if (!canVendor()) return;
        const d = await body(req, 60 * 1024 * 1024);
        const result = await service.addContractFiles(ctx, dataDir, mm[1], mm[2], d.files || []);
        auditLog(session, 'vendor.contract.file.upload', { target: 'vendor', targetId: mm[1], detail: '合約 #' + mm[2] + ' ｜ 檔案數:' + ((d.files || []).length) });
        return ok(res, result);
    }
    if (m === 'POST' && (mm = /^\/api\/vendors\/(\d+)\/contracts\/(\d+)\/files\/delete$/.exec(p))) {
        if (!canVendor()) return;
        const d = await body(req);
        const out = await service.removeContractFile(ctx, dataDir, mm[1], mm[2], d.path);
        auditLog(session, 'vendor.contract.file.delete', { target: 'vendor', targetId: mm[1], detail: '合約 #' + mm[2] + ' ｜ 刪除附件:' + ((d.path || '').split(/[\\/]/).pop() || '') });
        return ok(res, out);
    }

    // 廠商維護單據 → 廠商管理
    if (m === 'POST' && (mm = /^\/api\/vendor-maint\/(\d+)\/docs$/.exec(p))) {
        if (!canVendor()) return;
        const d = await body(req, 60 * 1024 * 1024);
        const out = await service.addMaintDocs(ctx, dataDir, mm[1], d.files || []);
        auditLog(session, 'maint.doc.upload', { target: 'vendor_maint', targetId: mm[1], detail: '上傳維護單據:' + ((d.files || []).length) + ' 個' });
        return ok(res, out);
    }
    if (m === 'POST' && (mm = /^\/api\/vendor-maint\/(\d+)\/docs\/delete$/.exec(p))) {
        if (!canVendor()) return;
        const d = await body(req);
        const out = await service.removeMaintDoc(ctx, dataDir, mm[1], d.path);
        auditLog(session, 'maint.doc.delete', { target: 'vendor_maint', targetId: mm[1], detail: '刪除維護單據:' + ((d.path || '').split(/[\\/]/).pop() || '') });
        return ok(res, out);
    }

    // 編輯鎖定（依實體對應權限）
    if (m === 'POST' && p === '/api/locks/acquire') {
        const d = await body(req);
        if (!need(res, session, d.entity === 'vendor' ? 'vendor' : 'asset', d.entity === 'vendor' ? '廠商管理' : '資產管理')) return;
        return ok(res, await service.acquireLock(ctx, d.entity, d.id, session));
    }
    if (m === 'POST' && p === '/api/locks/release') {
        const d = await body(req);
        return ok(res, await service.releaseLock(ctx, d.entity, d.id, session));
    }

    // 資料庫還原（全功能）
    if (m === 'POST' && p === '/api/backup/restore') { if (!canAdmin()) return; const out = await handleRestoreDb(req, res, session); return out; }

    // 📥 匯入單機版備份（.zip／.db）（全功能）
    if (m === 'POST' && p === '/api/import/desktop-backup') { if (!canAdmin()) return; return await handleImportDesktopBackup(req, res, session); }
    // 🔧 附件路徑修復（全功能）
    if (m === 'POST' && p === '/api/import/attachments') { if (!canAdmin()) return; return await handleRepairAttachments(req, res, session); }

    // 🔧 資料修復（全功能）
    if (m === 'POST' && p === '/api/maintenance/repair-data') { if (!canAdmin()) return; return await handleRepairData(req, res, session); }

    // 🔄 線上更新（全功能）
    if (m === 'POST' && p === '/api/update/download') { if (!canAdmin()) return; return await handleUpdateDownload(res, session); }
    if (m === 'POST' && p === '/api/update/apply') { if (!canAdmin()) return; return await handleUpdateApply(req, res, session); }
    if (m === 'POST' && p === '/api/update/restart') { if (!canAdmin()) return; return await handleUpdateRestart(res, session); }

    return sendJson(res, 404, { ok: false, message: '找不到 API。' });
}

// ── 備份下載（管理者）──────────────────────────────────
async function handleBackupDownload(res, session) {
    if (!isAdmin(session)) return denyReadOnly(res);
    try { await ctx.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch (e) {}
    const dbPath = path.resolve(CONFIG.dbPath);
    if (!fs.existsSync(dbPath)) { return sendJson(res, 404, { ok: false, message: '找不到資料庫檔案。' }); }
    const stat = fs.statSync(dbPath);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '').replace(/-/g, '');
    const ascii = 'asset_data_backup_' + stamp + '.db';
    baseHeaders(res);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', 'attachment; filename="' + ascii + '"');
    res.setHeader('Content-Length', stat.size);
    console.log(`[backup] db download by ${session.username} (${stat.size} bytes)`);
    auditLog(session, 'backup.db', { target: 'system', detail: '下載資料庫備份（' + Math.round(stat.size / 1024) + ' KB）' });
    fs.createReadStream(dbPath).pipe(res);
}



// ── 路由 ────────────────────────────────────────────────
async function requestHandler(req, res) {
    let parsed = null;
    try { parsed = new URL(req.url, 'http://' + (req.headers.host || 'localhost')); }
    catch (e) { return sendJson(res, 400, { ok: false, message: '網址格式錯誤。' }); }
    const p = parsed.pathname;

    try {
        if (p === '/api/health') {
            return sendJson(res, 200, { ok: true, app: APP_NAME, version: APP_VERSION, db: !!db, mode: 'read-write', time: new Date().toISOString() });
        }
        if (p === '/api/login') {
            if (req.method !== 'POST') return sendJson(res, 405, { ok: false, message: '請使用 POST。' });
            return await handleLogin(req, res);
        }
        if (p === '/api/logout') return handleLogout(req, res);

        if (p.indexOf('/api/') === 0) {
            const session = auth.getSession(req);
            if (!session) return sendJson(res, 401, { ok: false, error: 'unauthenticated', message: '請先登入。' });
            session.ip = clientIp(req);

            // ── 讀取 ──
            if (req.method === 'GET') {
                if (p === '/api/me') return sendJson(res, 200, { ok: true, user: publicUser(session) });
                if (p === '/api/assets') { const assets = await service.listAssets(ctx); return ok(res, { count: assets.length, assets: assets }); }
                if (p === '/api/recycle') { if (!need(res, session, 'asset', '資產管理')) return; const list = await service.listRecycle(ctx); return ok(res, { count: list.length, assets: list }); }
                if (p === '/api/stats') return ok(res, await service.getStats(ctx));
                if (p === '/api/field-options') return ok(res, await service.listFieldOptions(ctx));
                if (p === '/api/repairs') return ok(res, { repairs: await service.listRepairs(ctx) });
                if (p === '/api/transfers') return ok(res, { transfers: await service.listTransfers(ctx) });
                if (p === '/api/vendors') {
                    if (!hasPerm(session, 'vendor') && !hasPerm(session, 'asset')) return denyPerm(res, '廠商管理 或 資產管理');
                    return ok(res, { vendors: await service.listVendors(ctx) });
                }
                if (p === '/api/vendor-maint') { if (!need(res, session, 'vendor', '廠商管理')) return; return ok(res, { records: await service.listVendorMaint(ctx) }); }
                if (p === '/api/users') { if (!isAdmin(session)) return denyReadOnly(res); return ok(res, { users: await service.listUsers(ctx) }); }
                // 📜 使用日誌（全功能）
                if (p === '/api/logs') {
                    if (!isAdmin(session)) return denyReadOnly(res);
                    const q = {
                        from: parsed.searchParams.get('from') || '',
                        to: parsed.searchParams.get('to') || '',
                        username: parsed.searchParams.get('username') || '',
                        action: parsed.searchParams.get('action') || '',
                        keyword: parsed.searchParams.get('keyword') || '',
                        limit: parsed.searchParams.get('limit') || 200,
                        offset: parsed.searchParams.get('offset') || 0
                    };
                    return ok(res, await audit.list(ctx, q));
                }
                if (p === '/api/export/logs.xlsx') {
                    if (!isAdmin(session)) return denyReadOnly(res);
                    const q = {
                        from: parsed.searchParams.get('from') || '',
                        to: parsed.searchParams.get('to') || '',
                        username: parsed.searchParams.get('username') || '',
                        action: parsed.searchParams.get('action') || '',
                        keyword: parsed.searchParams.get('keyword') || ''
                    };
                    const rows = await audit.listAll(ctx, q);
                    const range = (q.from || q.to) ? ((q.from || '最早') + ' ~ ' + (q.to || '最新')) : '';
                    const r2 = await audit.buildXlsx(rows, { range: range });
                    auditLog(session, 'export.logs', { target: 'system', detail: '匯出使用日誌 ' + r2.count + ' 筆' });
                    return sendXlsx(res, r2.buffer, '使用日誌_' + r2.stamp + '.xlsx', 'Activity_Logs_' + r2.stamp + '.xlsx');
                }
                if (p === '/api/export/inventory.xlsx') {
                    if (!hasPerm(session, 'query') && !hasPerm(session, 'asset')) return denyPerm(res, '一般查詢與報表匯出 或 資產管理');
                    auditLog(session, 'export.inventory', { target: 'report', detail: '匯出盤點總表' });
                    return await handleExportInventory(res, session);
                }
                if (p === '/api/export/assets-sheet.xlsx') {
                    if (!hasPerm(session, 'query') && !hasPerm(session, 'asset')) return denyPerm(res, '一般查詢與報表匯出 或 資產管理');
                    const r2 = await extras.buildAssetDataXlsx(ctx);
                    auditLog(session, 'export.assets_sheet', { target: 'report', detail: '匯出資產資料表 ' + r2.count + ' 筆' });
                    return sendXlsx(res, r2.buffer, 'IT_資產資料表_' + r2.stamp + '.xlsx', 'IT_Asset_Data_Sheet_' + r2.stamp + '.xlsx');
                }
                if (p === '/api/export/vendors-sheet.xlsx') {
                    if (!hasPerm(session, 'query') && !hasPerm(session, 'vendor')) return denyPerm(res, '一般查詢與報表匯出 或 廠商管理');
                    const r2 = await extras.buildVendorDataXlsx(ctx);
                    auditLog(session, 'export.vendors_sheet', { target: 'report', detail: '匯出廠商資料表 ' + r2.count + ' 家' });
                    return sendXlsx(res, r2.buffer, 'IT_廠商資料表_' + r2.stamp + '.xlsx', 'IT_Vendor_Data_Sheet_' + r2.stamp + '.xlsx');
                }
                if (p === '/api/backup/db') return await handleBackupDownload(res, session);
                if (p === '/api/backup/files') return await handleFilesZip(res, session);
                if (p === '/api/version') return await handleVersionInfo(res, session);
                if (p === '/api/update/check') return await handleUpdateCheck(res, session);
                if (p === '/api/attachments/status') return await handleAttachmentsStatus(res, session);
                if (p === '/api/files') {
                    if (!need(res, session, 'vendor', '廠商管理')) return;
                    return await handleFileDownload(req, res, session, parsed.searchParams);
                }
                if (p === '/api/export/vendors.xlsx') {
                    if (!hasPerm(session, 'query') && !hasPerm(session, 'vendor')) return denyPerm(res, '一般查詢與報表匯出 或 廠商管理');
                    const r2 = await extras.buildVendorListXlsx(ctx);
                    auditLog(session, 'export.vendor_list', { target: 'report', detail: '匯出廠商清單 ' + r2.count + ' 家（' + (r2.contracts || 0) + ' 筆合約）' });
                    return sendXlsx(res, r2.buffer, 'IT_合作廠商清單_' + r2.stamp + '.xlsx', 'IT_Vendor_List_' + r2.stamp + '.xlsx');
                }
                if (p === '/api/export/vendor-maint.xlsx') {
                    if (!hasPerm(session, 'query') && !hasPerm(session, 'vendor')) return denyPerm(res, '一般查詢與報表匯出 或 廠商管理');
                    const name = String(parsed.searchParams.get('name') || '');
                    const r2 = await extras.buildVendorMaintXlsx(ctx, name);
                    auditLog(session, 'export.vendor_maint', { target: 'report', detail: '匯出維護歷程' + (name ? '：' + name : '（全部）') });
                    return sendXlsx(res, r2.buffer, '廠商維護歷程' + (name ? '_' + name : '') + '_' + r2.stamp + '.xlsx', 'Vendor_Maint_' + r2.stamp + '.xlsx');
                }
                if (p === '/api/template/assets.xlsx') {
                    if (!need(res, session, 'asset', '資產管理')) return;
                    const r2 = await extras.buildAssetTemplateXlsx();
                    return sendXlsx(res, r2.buffer, '資產資料匯入範本.xlsx', 'Asset_Import_Template.xlsx');
                }
                if (p === '/api/template/vendors.xlsx') {
                    if (!need(res, session, 'vendor', '廠商管理')) return;
                    const r2 = await extras.buildVendorTemplateXlsx();
                    return sendXlsx(res, r2.buffer, '廠商資料匯入範本.xlsx', 'Vendor_Import_Template.xlsx');
                }
                const mHist = /^\/api\/export\/asset-history\/(\d+)\.xlsx$/.exec(p);
                if (mHist) {
                    if (!hasPerm(session, 'query') && !hasPerm(session, 'asset')) return denyPerm(res, '一般查詢與報表匯出 或 資產管理');
                    const r2 = await extras.buildAssetHistoryXlsx(ctx, mHist[1]);
                    auditLog(session, 'export.asset_history', { target: 'asset', targetId: mHist[1], targetNo: r2.assetNo, detail: '匯出資產履歷：' + (r2.assetNo || '') });
                    return sendXlsx(res, r2.buffer, '資產履歷_' + r2.assetNo + '.xlsx', 'Asset_History_' + r2.stamp + '.xlsx');
                }
                const mDetail = /^\/api\/assets\/(\d+)$/.exec(p);
                if (mDetail) return ok(res, await service.getAssetDetail(ctx, mDetail[1]));
                if (p === '/api/locks') return ok(res, { locks: await service.listLocks(ctx, parsed.searchParams.get('entity') || 'asset') });
                return sendJson(res, 404, { ok: false, message: '找不到 API。' });
            }

            // ── 修改自己的密碼（一般使用者也可）──
            if (req.method === 'POST' && p === '/api/me/password') {
                const d = await body(req);
                const out = await service.changeOwnPassword(ctx, session.id, d.currentPassword, d.newPassword);
                auditLog(session, 'password.change', { target: 'user', targetId: session.id, targetNo: session.username, detail: '修改自己的密碼' });
                return ok(res, out);
            }

            // ── 其他寫入（需管理者）──
            return await handleWriteApi(req, res, session, p);
        }

        return serveStatic(req, res, p);
    } catch (err) {
        const msg = String(err && err.message ? err.message : err);
        const status = (err && err.status) ? err.status : 500;
        console.error('[error] ' + p + ' -> ' + msg);
        if (!res.headersSent) return sendJson(res, status, { ok: false, message: msg });
        try { res.end(); } catch (e) {}
    }
}

// ── 啟動 ────────────────────────────────────────────────
async function start() {
    let dbPath = path.resolve(CONFIG.dbPath);
    if (!fs.existsSync(dbPath)) {
        const fallback = path.resolve(DEFAULT_DB_PATH);
        if (process.env.WEB_DB_STRICT === '1') {
            console.error('❌ 找不到資料庫檔案：' + dbPath + '（WEB_DB_STRICT=1：不自動建立）');
            process.exit(1);
        }
        if (CONFIG.dbSource !== 'default' && fs.existsSync(fallback)) {
            console.warn('⚠️ 指定的資料庫不存在，已自動改用預設資料庫：' + fallback);
            console.warn('   （若這是舊的環境變數，可清除：Remove-Item Env:WEB_DB）');
            CONFIG.dbPath = fallback;
            CONFIG.dbSource = 'default';
            dbPath = fallback;
        } else {
            filesLib.ensureDir(path.dirname(dbPath));
            console.warn('🆕 找不到資料庫，將建立新資料庫：' + dbPath);
            CONFIG.dbSource = 'new';
        }
    }
    db = await dbLib.openDb(dbPath, { readOnly: false, create: true });
    ctx = dbLib.makeCtx(db);
    dbq = ctx;
    try { await ctx.exec('PRAGMA journal_mode = WAL'); } catch (e) {}
    await service.ensureSchema(ctx);
    await audit.ensureSchema(ctx);
    const sessionCount = await auth.init(makeSessionStore(ctx));

    const server = http.createServer((req, res) => { requestHandler(req, res); });
    server.on('error', (err) => {
        const code = err && err.code;
        if (code === 'EADDRINUSE') {
            console.error('');
            console.error('❌ 啟動失敗：連接埠 ' + CONFIG.port + ' 已經被占用。');
            console.error('   通常是「已經有一個服務在執行」（例如先前開著的命令視窗或 start.bat）。');
            console.error('');
            console.error('   建議做法：');
            console.error('   ① 先開瀏覽器確認：http://localhost:' + CONFIG.port);
            console.error('      → 若打得開，代表服務已在跑，直接使用即可（不必再啟動）。');
            console.error('   ② 或關閉舊的服務視窗（該視窗按 Ctrl+C 或直接關閉）後，再執行 npm start。');
            console.error('   ③ 或改用其他連接埠：set WEB_PORT=3011 後再 npm start');
            console.error('      （若改過連接埠，瀏覽器要改成 http://localhost:3011）');
            console.error('');
            process.exit(1);
        }
        console.error('❌ 伺服器啟動失敗：' + (err && err.message ? err.message : err));
        process.exit(1);
    });
    server.listen(CONFIG.port, CONFIG.host, () => {
        console.log('=========================================================');
        console.log('  ' + APP_NAME + ' — Web 版（完整功能）v' + APP_VERSION);
        const envNotes = [];
        if (String(process.env.WEB_PORT || '').trim()) envNotes.push('WEB_PORT=' + process.env.WEB_PORT);
        if (String(process.env.WEB_HOST || '').trim()) envNotes.push('WEB_HOST=' + process.env.WEB_HOST);
        if (String(process.env.WEB_DB || '').trim()) envNotes.push('WEB_DB=' + process.env.WEB_DB);
        if (envNotes.length) {
            console.log('  ⚠️ 環境變數覆寫中：' + envNotes.join('、'));
            console.log('     （若這不是你要的設定，請關閉本視窗後「新開終端機」再啟動，或執行 Remove-Item Env:WEB_PORT）');
        }
        console.log('  本機網址：http://localhost:' + CONFIG.port);
        console.log('  區網網址：http://<本機IP>:' + CONFIG.port);
        console.log('  資料庫  ：' + dbPath + '（' + (DB_SOURCE_LABEL[CONFIG.dbSource] || CONFIG.dbSource) + '）');
        console.log('  預設帳號：admin / 5508888（管理者）、User / 1234（一般使用者）');
        console.log('  登入狀態：已載入 ' + sessionCount + ' 筆有效 Session（重啟不掉登入）');
        console.log('  更新來源：' + updater.repoSlug() + '（GitHub Releases）');
        console.log('=========================================================');
    });

    const shutdown = async () => {
        console.log('\n正在關閉 Web 服務...');
        try { server.close(); } catch (e) {}
        try { await dbLib.close(db); } catch (e) {}
        process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
}

process.on('uncaughtException', (err) => { console.error('[uncaught]', err && err.message ? err.message : err); });
process.on('unhandledRejection', (err) => { console.error('[unhandledRejection]', err && err.message ? err.message : err); });

start().catch((err) => {
    console.error('❌ 啟動失敗：' + (err && err.message ? err.message : err));
    process.exit(1);
});


