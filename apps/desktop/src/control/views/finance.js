// DAMAR Control, Finance view. FinancialFlow tables owned by Core:
// transactions, accounts, categories, budgets, assets, goals, bills,
// settings. Full CRUD per table through /api/finance/tables/<table>, summary
// from /api/finance/summary, Apps Script bridge panel for Google Sheets
// sync. No external account is invented; every number comes from Core rows.
(function (root) {
  'use strict';
  var fin = { data: null, error: null, loading: false, lastLoad: 0, busy: false,
              notice: null, noticeOk: false, tab: 'dashboard', editId: null,
              tokenOnce: null, aiAnswer: null, aiBusy: false, aiQuestion: '',
              pf: null, pfError: null, pfLoading: false, pfLastLoad: 0,
              pfNotice: null, pfNoticeOk: false };
  var H = null;

  // Struktur dan label persis sheet FinancialFlow owner, Dashboard di depan.
  var TABLES = {
    dashboard: { label: 'Dashboard', fields: [], cols: [] },
    portfolio: { label: 'Portofolio', fields: [], cols: [] },
    transactions: { label: 'Transaksi', fields: [
      ['date', 'Date', 'text'], ['type', 'Type (Income/Expense)', 'text'],
      ['amount', 'Amount', 'number'], ['category', 'Category', 'text'],
      ['account', 'Account', 'text'], ['notes', 'Notes', 'text']],
      cols: [['id', 'ID'], ['date', 'Date'], ['type', 'Type'], ['amount', 'Amount', 'money'],
             ['category', 'Category'], ['account', 'Account'], ['notes', 'Notes']] },
    accounts: { label: 'Akun', fields: [
      ['name', 'Account Name', 'text'], ['type', 'Type (Cash/Bank/E-Wallet)', 'text'],
      ['balance', 'Balance', 'number'], ['currency', 'Currency', 'text'],
      ['notes', 'Notes', 'text']],
      cols: [['name', 'Account Name'], ['type', 'Type'], ['balance', 'Balance', 'money'],
             ['currency', 'Currency'], ['notes', 'Notes']] },
    categories: { label: 'Kategori', fields: [
      ['name', 'Category Name', 'text'], ['type', 'Type (Income/Expense)', 'text']],
      cols: [['name', 'Category Name'], ['type', 'Type']] },
    budgets: { label: 'Anggaran', fields: [
      ['category', 'Category', 'text'], ['amount', 'Budget Amount', 'number']],
      cols: [['category', 'Category'], ['amount', 'Budget Amount', 'money'],
             ['spent', 'Spent', 'money'], ['remaining', 'Remaining', 'money'],
             ['pct', '%', 'pct']] },
    assets: { label: 'Investasi', fields: [
      ['name', 'Asset', 'text'], ['type', 'Type', 'text'], ['platform', 'Platform', 'text'],
      ['quantity', 'Quantity', 'number'], ['buyPrice', 'Buy Price', 'number'],
      ['currentPrice', 'Current Price', 'number'], ['currentValue', 'Current Value', 'number'],
      ['date', 'Date', 'text'], ['notes', 'Notes', 'text']],
      cols: [['name', 'Asset'], ['type', 'Type'], ['platform', 'Platform'],
             ['quantity', 'Quantity'], ['buyPrice', 'Buy Price', 'money'],
             ['currentPrice', 'Current Price', 'money'],
             ['currentValue', 'Current Value', 'money'],
             ['profit', 'Profit/Loss', 'money'], ['roi', 'ROI %', 'pct2']] },
    goals: { label: 'Tabungan', fields: [
      ['name', 'Goal Name', 'text'], ['targetAmount', 'Target Amount', 'number'],
      ['currentAmount', 'Current Amount', 'number'], ['deadline', 'Deadline', 'text']],
      cols: [['name', 'Goal Name'], ['targetAmount', 'Target Amount', 'money'],
             ['currentAmount', 'Current Amount', 'money'],
             ['progress', 'Progress', 'pct'], ['deadline', 'Deadline']] },
    bills: { label: 'Utang & Cicilan', fields: [
      ['name', 'Bill Name', 'text'], ['amount', 'Amount', 'number'],
      ['dueDate', 'Due Date', 'text'], ['status', 'Status (Pending/Paid/Overdue)', 'text'],
      ['frequency', 'Frequency', 'text']],
      cols: [['name', 'Bill Name'], ['amount', 'Amount', 'money'],
             ['dueDate', 'Due Date'], ['status', 'Status'], ['frequency', 'Frequency']] },
    settings: { label: 'Pengaturan', fields: [], cols: [] }
  };

  function esc(v) { return H.escapeHtml(v == null ? '' : String(v)); }
  function money(amount, currency) {
    try { return new Intl.NumberFormat('id-ID', { style: 'currency', currency: currency || 'IDR', maximumFractionDigits: 0 }).format(amount || 0); }
    catch (e) { return (currency || 'IDR') + ' ' + amount; }
  }
  // Presence palette, surface, accent, and typography tokens, scoped to
  // Finance so Control matches the Presence card exactly.
  var PRESENCE_STYLE = '<style>'
    + '.fin-presence{--bg-obsidian:#070709;--bg-deep:#0d0d11;--surface-graphite:#131217;'
    + '--surface-elevated:#1a1820;--ember-orange:#e5a83b;--gold-ember:#d4af37;'
    + '--gold-imperial:#e5c158;--gold-pale:#f9e498;--text-primary:#faf6ee;'
    + '--text-secondary:#a69d8e;--text-muted:#6e6659;'
    + '--panel-bg:linear-gradient(160deg,rgba(19,18,23,.88) 0%,rgba(10,10,13,.92) 58%,rgba(7,7,9,.96) 100%);'
    + '--panel-border:rgba(212,175,55,.24);--panel-border-bright:rgba(249,228,152,.54);'
    + '--panel-shadow:0 10px 26px rgba(0,0,0,.72),inset 0 1px 0 rgba(249,228,152,.09);'
    + '--radius-panel:12px;--radius-sm:6px;'
    + '--font-sans:"Segoe UI Variable Display","Segoe UI",-apple-system,BlinkMacSystemFont,sans-serif;'
    + '--font-mono:"Cascadia Code","Consolas",ui-monospace,SFMono-Regular,monospace;'
    + 'font-family:var(--font-sans);color:var(--text-primary);}'
    + '.fin-presence .panel,.fin-presence .grafana-panel{background:var(--panel-bg);'
    + 'border:1px solid var(--panel-border);border-radius:var(--radius-panel);box-shadow:var(--panel-shadow);}'
    + '.fin-presence .panel:hover,.fin-presence .grafana-panel:hover{border-color:var(--panel-border-bright);}'
    + '.fin-presence .panel-title,.fin-presence .grafana-title{color:var(--gold-imperial);'
    + 'font-family:var(--font-sans);letter-spacing:.08em;text-transform:uppercase;}'
    + '.fin-presence .grafana-stat-value{font-family:var(--font-mono);font-variant-numeric:tabular-nums;color:var(--gold-pale);font-size:clamp(18px,1.6vw,26px);white-space:normal;overflow-wrap:anywhere;}'
    + '.fin-presence .grafana-sub,.fin-presence .panel-subtitle{color:var(--text-secondary);}'
    + '.fin-presence .input-field{background:var(--surface-graphite);border:1px solid var(--panel-border);'
    + 'border-radius:var(--radius-sm);color:var(--text-primary);font-family:var(--font-sans);}'
    + '.fin-presence .input-field:focus{border-color:var(--panel-border-bright);outline:none;}'
    + '.fin-presence .btn{background:var(--surface-elevated);border:1px solid var(--panel-border);'
    + 'border-radius:var(--radius-sm);color:var(--gold-pale);font-family:var(--font-sans);}'
    + '.fin-presence .btn:hover{border-color:var(--panel-border-bright);color:var(--gold-imperial);}'
    + '.fin-presence .btn-primary{background:var(--surface-elevated);color:var(--gold-imperial);'
    + 'border-color:var(--panel-border-bright);}'
    + '.fin-presence .data-table th{color:var(--gold-imperial);font-family:var(--font-sans);}'
    + '.fin-presence .data-table td{color:var(--text-secondary);font-family:var(--font-mono);'
    + 'font-variant-numeric:tabular-nums;}'
    + '.fin-presence .fin-greeting{color:var(--gold-pale);font-family:var(--font-sans);}'
    + '.fin-presence *{scrollbar-width:thin;scrollbar-color:rgba(212,175,55,.45) rgba(8,8,11,.55);}'
    + '.fin-presence *::-webkit-scrollbar{width:4px;height:4px;}'
    + '.fin-presence *::-webkit-scrollbar-track{background:transparent;}'
    + '.fin-presence *::-webkit-scrollbar-thumb{background:rgba(212,175,55,.45);border-radius:4px;}.fin-presence *::-webkit-scrollbar-button{display:none;width:0;height:0;}'
    + '.fin-presence .is-scrolling::-webkit-scrollbar-thumb,.fin-presence .is-hovering::-webkit-scrollbar-thumb{background:rgba(212,175,55,.42);}'
    + '.fin-presence .pf-scroll{overflow-x:auto;max-width:100%;}'
    + '.fin-presence .pf-table{width:100%;min-width:1480px;border-collapse:collapse;font-size:11px;}'
    + '.fin-presence .pf-table th{padding:7px 6px;color:var(--gold-imperial);font-size:9.5px;text-align:left;'
    + 'text-transform:uppercase;letter-spacing:.06em;border-bottom:1px solid var(--panel-border);white-space:nowrap;}'
    + '.fin-presence .pf-table td{padding:5px 4px;border-bottom:1px solid rgba(212,175,55,.10);vertical-align:middle;}'
    + '.fin-presence .pf-table .input-field{height:29px;min-width:66px;padding:0 6px;font-size:10.5px;border-radius:5px;}'
    + '.fin-presence .pf-table .pf-wide{min-width:118px;}.fin-presence .pf-table .pf-name{min-width:140px;}'
    + '.fin-presence .pf-table .pf-act{white-space:nowrap;}.fin-presence .pf-table .pf-act .btn{padding:4px 7px;font-size:10px;}'
    + '.fin-presence .pf-add{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px;}'
    + '.fin-presence .pf-add label{display:flex;flex-direction:column;gap:4px;font-size:11px;color:var(--text-secondary);}'
    + '.fin-presence .pf-add .input-field{width:100%;height:32px;}'
    + '.fin-presence .pf-sum{display:grid;grid-template-columns:repeat(auto-fit,minmax(165px,1fr));gap:8px;}'
    + '.fin-presence .pf-sum div{padding:9px 10px;border:1px solid var(--panel-border);border-radius:8px;background:rgba(7,7,9,.42);overflow-wrap:anywhere;}'
    + '.fin-presence .pf-sum span{display:block;font-size:10px;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.05em;}'
    + '.fin-presence .pf-sum b{display:block;margin-top:3px;font-family:var(--font-mono);font-size:13px;color:var(--gold-pale);}'
    + '.fin-presence .pf-note{font-size:11px;color:var(--text-secondary);line-height:1.5;margin-top:7px;overflow-wrap:anywhere;}'
    + '</style>';
  function greeting() {
    var name = (fin.data && fin.data.greetingName) || '';
    var hour = new Date().getHours();
    var daypart = hour < 11 ? 'Selamat pagi' : hour < 15 ? 'Selamat siang'
      : hour < 19 ? 'Selamat sore' : 'Selamat malam';
    return daypart + (name ? ', ' + name : '');
  }
  function askDamar(mode) {
    if (!H || fin.aiBusy) return;
    fin.aiQuestion = val('finAiQ');
    fin.aiBusy = true; fin.aiAnswer = 'Damar membaca ringkasan Finance.';
    if (H) H.refresh();
    H.post('/api/finance/ai', { mode: mode, question: fin.aiQuestion }).then(function (r) {
      fin.aiBusy = false;
      fin.aiAnswer = (r.ok && r.data && r.data.answer) || r.error || 'Damar belum menjawab.';
      if (H) H.refresh();
    });
  }
  function aiHtml() {
    var ai = (fin.data && fin.data.ai) || {};
    return ''
      + '<textarea id="finAiQ" class="input-field" rows="2" style="width:100%;margin-top:10px;"'
      + ' placeholder="Tanya soal keuanganmu">' + esc(fin.aiQuestion) + '</textarea>'
      + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">'
      + H.btn('Analisis', 'data-fin-action="ai-analysis"', 'btn-primary')
      + H.btn('Saran', 'data-fin-action="ai-advice"')
      + H.btn('Tanya Damar', 'data-fin-action="ai-qa"')
      + '</div>'
      + (fin.aiAnswer ? '<div style="white-space:pre-wrap;font-size:12px;line-height:1.6;'
        + 'color:var(--text-secondary);margin-top:10px;">' + esc(fin.aiAnswer) + '</div>' : '');
  }
  function load() {
    if (!H || fin.loading) return;
    fin.loading = true;
    H.get('/api/finance/summary').then(function (r) {
      fin.loading = false; fin.lastLoad = Date.now();
      if (r.ok && r.data) { fin.data = r.data; fin.error = null; }
      else fin.error = r.error || ('HTTP ' + r.status);
      if (H) H.refresh();
    });
  }
  function val(id) { var el = document.getElementById(id); return el ? el.value : ''; }
  function notice(ok, text) { fin.noticeOk = ok; fin.notice = text; }
  function afterChange(r, okText) {
    fin.busy = false;
    if (r.ok) { notice(true, okText); fin.editId = null; }
    else notice(false, (r && r.error) || 'Gagal.');
    fin.lastLoad = 0; load(); if (H) H.refresh();
  }

  function submit() {
    if (!H || fin.busy) return;
    var table = fin.tab;
    var payload = {};
    if (fin.editId) payload.id = fin.editId;
    if (table === 'settings') {
      payload = { INCLUDE_INVESTMENTS: val('finSetInvest') || 'TRUE',
                  Theme: val('finSetTheme') || 'Dark',
                  Currency: val('finSetCurrency') || 'IDR' };
    } else {
      TABLES[table].fields.forEach(function (f) {
        var v = val('finF_' + f[0]);
        payload[f[0]] = f[2] === 'number' ? Number(v) : v;
      });
    }
    fin.busy = true; fin.notice = null;
    H.post('/api/finance/tables/' + table, payload).then(function (r) {
      afterChange(r, fin.editId ? 'Baris diperbarui.' : 'Baris tersimpan.');
    });
  }
  function remove(id) {
    if (!H || fin.busy || !id) return;
    fin.busy = true;
    H.post('/api/finance/tables/' + fin.tab + '/' + encodeURIComponent(id) + '/delete', {})
      .then(function (r) { afterChange(r, 'Baris dihapus.'); });
  }
  function edit(id) {
    var rows = (fin.data && fin.data.tables && fin.data.tables[fin.tab]) || [];
    var row = rows.filter(function (x) { return x.id === id; })[0];
    if (!row) return;
    fin.editId = id;
    if (H) H.refresh();
    setTimeout(function () {
      TABLES[fin.tab].fields.forEach(function (f) {
        var el = document.getElementById('finF_' + f[0]);
        if (el) el.value = row[f[0]] == null ? '' : row[f[0]];
      });
    }, 0);
  }
  function rotateToken() {
    if (!H || fin.busy) return;
    fin.busy = true;
    H.post('/api/finance/sync/token', {}).then(function (r) {
      fin.busy = false;
      if (r.ok && r.data && r.data.token) {
        fin.tokenOnce = r.data.token;
        notice(true, 'Token baru dibuat. Salin sekarang, token tidak ditampilkan lagi.');
      } else notice(false, (r && r.error) || 'Gagal membuat token.');
      fin.lastLoad = 0; load(); if (H) H.refresh();
    });
  }
  function saveScriptUrl() {
    if (!H || fin.busy) return;
    fin.busy = true;
    H.post('/api/finance/sync/script-url', { url: val('finScriptUrl') }).then(function (r) {
      afterChange(r, 'URL Apps Script tersimpan.');
    });
  }
  function pullSync() {
    if (!H || fin.busy) return;
    fin.busy = true; notice(true, 'Sinkron dari Google Sheets berjalan.');
    if (H) H.refresh();
    H.post('/api/finance/sync/pull', { token: val('finSyncToken') }).then(function (r) {
      afterChange(r, 'Sinkron selesai. Baris yang sama tidak diduplikat.');
    });
  }

  var bound = false;
  function bind() {
    if (bound || typeof document === 'undefined') return;
    bound = true;
    document.addEventListener('click', function (ev) {
      var el = ev.target && ev.target.closest ? ev.target.closest('[data-fin-action]') : null;
      if (!el) return;
      var a = el.getAttribute('data-fin-action'), id = el.getAttribute('data-fin-id');
      if (a === 'save') submit();
      else if (a === 'delete') remove(id);
      else if (a === 'edit') edit(id);
      else if (a === 'cancel-edit') { fin.editId = null; if (H) H.refresh(); }
      else if (a === 'tab') { fin.tab = id; fin.editId = null; if (H) H.refresh(); }
      else if (a === 'rotate-token') rotateToken();
      else if (a === 'save-script-url') saveScriptUrl();
      else if (a === 'pull-sync') pullSync();
      else if (a === 'ai-analysis') askDamar('analysis');
      else if (a === 'ai-advice') askDamar('advice');
      else if (a === 'ai-qa') askDamar('qa');
      else if (a === 'pf-refresh') loadPortfolio();
      else if (a === 'pf-add') addPf();
      else if (a === 'pf-save') savePf(id);
      else if (a === 'pf-delete') removePf(id);
      else if (a === 'pf-type-add') addPfType();
      else if (a === 'pf-type-delete') removePfType(id);
    });
  }

  function formHtml() {
    var input = function (id, label, type, value) {
      return '<label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">' + esc(label) +
        '<input id="' + id + '" type="' + type + '" class="input-field" value="' + esc(value || '') + '"></label>';
    };
    var fields;
    if (fin.tab === 'settings') {
      var s = (fin.data && fin.data.tables && fin.data.tables.settings) || {};
      fields = input('finSetInvest', 'INCLUDE_INVESTMENTS (TRUE/FALSE)', 'text', s.INCLUDE_INVESTMENTS || 'TRUE')
        + input('finSetTheme', 'Theme', 'text', s.Theme || 'Dark')
        + input('finSetCurrency', 'Currency', 'text', s.Currency || 'IDR');
    } else {
      fields = TABLES[fin.tab].fields.map(function (f) {
        return input('finF_' + f[0], f[1], f[2]);
      }).join('');
    }
    return '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;">' + fields + '</div>'
      + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">'
      + H.btn(fin.editId ? 'Simpan perubahan' : 'Tambah baris', 'data-fin-action="save"', 'btn-primary')
      + (fin.editId ? H.btn('Batal edit', 'data-fin-action="cancel-edit"') : '')
      + '</div>'
      + (fin.notice ? '<div style="font-size:12px;margin-top:8px;color:' + (fin.noticeOk ? 'var(--text-secondary)' : 'var(--danger, #c0392b)') + ';">' + esc(fin.notice) + '</div>' : '');
  }

  function appsScriptHtml() {
    var sync = (fin.data && fin.data.sync) || {};
    var last = sync.lastSyncAtMs ? new Date(sync.lastSyncAtMs).toLocaleString('id-ID') : 'belum pernah';
    var html = '<div style="font-size:12px;line-height:1.6;">'
      + 'Jembatan Google Sheets lewat Apps Script. Core tetap lokal, Core yang menarik data dari web app Apps Script milik owner dengan token bersama. Token hanya disimpan sebagai hash di Core dan di Script Properties Apps Script, tidak di kode.'
      + '<ol style="margin:8px 0 8px 18px;padding:0;">'
      + '<li>Unduh <a href="/api/finance/apps-script/Code.gs" download="Code.gs">Code.gs</a>, tempel ke Apps Script spreadsheet FinancialFlow.</li>'
      + '<li>Buat token di sini, simpan di Project Settings, Script Properties, nama DAMAR_FINANCE_TOKEN.</li>'
      + '<li>Deploy web app, Execute as Me, akses Anyone, salin URL /exec ke bawah.</li>'
      + '<li>Tempel token yang sama di kolom sinkron, lalu tekan Sinkron sekarang.</li></ol>'
      + 'Status token: ' + (sync.tokenSet ? 'terpasang' : 'belum dibuat')
      + '. URL script: ' + (sync.scriptUrlSet ? 'terpasang' : 'belum diisi')
      + '. Sinkron terakhir: ' + esc(last) + '.</div>';
    if (fin.tokenOnce) {
      html += '<div style="margin-top:10px;font-size:12px;">Token sekali tampil, salin sekarang:'
        + '<input class="input-field" readonly value="' + esc(fin.tokenOnce) + '" style="width:100%;margin-top:4px;font-family:monospace;"></div>';
    }
    html += '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;margin-top:10px;">'
      + '<label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">URL web app Apps Script'
      + '<input id="finScriptUrl" type="text" class="input-field" placeholder="https://script.google.com/macros/s/.../exec"></label>'
      + '<label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">Token sinkron'
      + '<input id="finSyncToken" type="password" class="input-field" autocomplete="off"></label></div>'
      + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">'
      + H.btn('Buat token baru', 'data-fin-action="rotate-token"')
      + H.btn('Simpan URL script', 'data-fin-action="save-script-url"')
      + H.btn('Sinkron sekarang', 'data-fin-action="pull-sync"', 'btn-primary')
      + '</div>';
    return html;
  }


  function dashboardHtml(d, cur) {
    var t = d.tables || {};
    var line = function (label, value) {
      return '<div style="display:flex;justify-content:space-between;gap:10px;font-size:12px;padding:3px 0;">'
        + '<span>' + esc(label) + '</span><b>' + esc(value) + '</b></div>';
    };
    var bar = function (pct) {
      return '<div style="height:5px;border-radius:3px;background:rgba(212,175,55,.15);margin:3px 0 7px;">'
        + '<i style="display:block;height:100%;border-radius:3px;width:' + Math.min(100, Math.max(0, pct || 0))
        + '%;background:linear-gradient(90deg,var(--ember-orange),var(--gold-imperial));"></i></div>';
    };
    var expenseByCat = {};
    (t.transactions || []).filter(function (x) { return x.type !== 'Income'; })
      .forEach(function (x) { expenseByCat[x.category || '-'] =
        (expenseByCat[x.category || '-'] || 0) + (Number(x.amount) || 0); });
    var catEntries = Object.keys(expenseByCat).map(function (k) { return [k, expenseByCat[k]]; })
      .sort(function (a, b) { return b[1] - a[1]; }).slice(0, 8);
    var catMax = catEntries.length ? catEntries[0][1] : 1;
    var accounts = (t.accounts || []).map(function (a) {
      return line(a.name + ' · ' + a.type, money(a.balance, a.currency || cur)); }).join('')
      || line('Accounts', 'kosong');
    var cats = catEntries.map(function (e) {
      return line(e[0], money(e[1], cur)) + bar(e[1] / catMax * 100); }).join('')
      || line('Expense by Category', 'kosong');
    var budgets = (t.budgets || []).filter(function (b) { return b.amount > 0; }).slice(0, 8)
      .map(function (b) { return line(b.category,
        money(b.spent, cur) + ' / ' + money(b.amount, cur)) + bar(b.pct); }).join('')
      || line('Budgets', 'kosong');
    var bills = (t.bills || []).map(function (b) {
      return line(b.name + ' · ' + b.status + ' · ' + b.frequency, money(b.amount, cur))
        + line('Due Date', b.dueDate || '-'); }).join('') || line('Bills', 'kosong');
    var goals = (t.goals || []).map(function (g) {
      var pct = g.targetAmount > 0 ? g.currentAmount / g.targetAmount * 100 : 0;
      return line(g.name, money(g.currentAmount, cur) + ' / ' + money(g.targetAmount, cur)) + bar(pct);
    }).join('') || line('Goals', 'kosong');
    var recent = (d.recent || []).map(function (x) {
      return line(x.category + ' · ' + x.account,
        (x.type === 'Income' ? '+' : '-') + money(x.amount, cur)); }).join('')
      || line('Recent Transactions', 'kosong');
    return H.panel('Akun', accounts, { span: 6 })
      + H.panel('Pengeluaran per Kategori', cats, { span: 6 })
      + H.panel('Anggaran Bulan Ini', budgets, { span: 6 })
      + H.panel('Tagihan', bills, { span: 6 })
      + H.panel('Tabungan', goals, { span: 6 })
      + H.panel('Transaksi Terakhir', recent, { span: 6 });
  }

  function loadPortfolio() {
    if (!H || fin.pfLoading) return;
    fin.pfLoading = true;
    H.get('/api/finance/portfolio').then(function (r) {
      fin.pfLoading = false; fin.pfLastLoad = Date.now();
      if (r.ok && r.data) { fin.pf = r.data; fin.pfError = null; }
      else fin.pfError = r.error || ('HTTP ' + r.status);
      if (H) H.refresh();
    });
  }
  function pfMoney(v, c) {
    if (v == null || !isFinite(Number(v))) return '-';
    c = c || 'IDR';
    try { return new Intl.NumberFormat('id-ID', { style: 'currency', currency: c, maximumFractionDigits: c === 'IDR' ? 0 : 2 }).format(Number(v)); }
    catch (e) { return c + ' ' + Number(v); }
  }
  function pfTypeOptions(selected) {
    var types = (fin.pf && fin.pf.types) || [];
    return types.map(function (t) {
      return '<option value="' + esc(t.id) + '"' + (t.id === selected ? ' selected' : '') + '>' + esc(t.label) + '</option>';
    }).join('');
  }
  function pfFrequencyOptions(selected) {
    return [['0', 'Tidak ada'], ['1', 'Bulanan'], ['3', 'Triwulanan'], ['6', 'Semesteran'], ['12', 'Tahunan']]
      .map(function (o) { return '<option value="' + o[0] + '"' + (String(selected || 0) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('');
  }
  function pfNum(id) {
    var v = val(id);
    return String(v).trim() === '' ? null : Number(v);
  }
  function pfPayloadFromPrefix(prefix) {
    return {
      type: val(prefix + 'type'), symbol: val(prefix + 'symbol'), name: val(prefix + 'name'),
      quantity: pfNum(prefix + 'quantity'), avgPrice: pfNum(prefix + 'avgPrice'),
      principal: pfNum(prefix + 'principal'), currency: String(val(prefix + 'currency') || 'IDR').toUpperCase(),
      purchaseDate: val(prefix + 'purchaseDate'), maturityDate: val(prefix + 'maturityDate'),
      couponRate: pfNum(prefix + 'couponRate'), couponFrequencyMonths: pfNum(prefix + 'couponFrequencyMonths'),
      nextCouponDate: val(prefix + 'nextCouponDate'), manualPrice: pfNum(prefix + 'manualPrice'),
      manualValue: pfNum(prefix + 'manualValue'), manualDate: val(prefix + 'manualDate'),
      platform: val(prefix + 'platform'), notes: val(prefix + 'notes')
    };
  }
  function pfPost(url, payload, okText) {
    if (!H || fin.busy) return;
    fin.busy = true;
    H.post(url, payload).then(function (r) {
      fin.busy = false;
      fin.pfNoticeOk = r.ok;
      fin.pfNotice = r.ok ? okText : ((r && r.error) || 'Gagal.');
      if (r.ok) { fin.pfLastLoad = 0; loadPortfolio(); }
      else if (H) H.refresh();
    });
  }
  function addPf() {
    pfPost('/api/finance/portfolio', pfPayloadFromPrefix('finPfNew_'), 'Posisi ditambahkan.');
  }
  function addPfType() {
    var label = val('finPfNewType');
    if (!String(label).trim()) return;
    pfPost('/api/finance/portfolio/types', { label: label }, 'Jenis ditambahkan.');
  }
  function portfolioSummaryHtml(pf) {
    var c = pf.reportCurrency || 'IDR', t = pf.totals || {}, net = pf.netWorth || {};
    var flags = [net.stale ? 'STALE' : '', net.manual ? 'MANUAL' : '',
      (net.partial || t.partial) ? 'PARSIAL' : '', (net.hasEstimate || t.hasEstimate) ? 'PERKIRAAN' : ''].filter(Boolean).join(' · ');
    var sum = '<div class="pf-sum">'
      + '<div><span>Total Portofolio</span><b>' + esc(pfMoney(t.totalValue, c)) + '</b></div>'
      + '<div><span>Total Modal</span><b>' + esc(pfMoney(t.totalCost, c)) + '</b></div>'
      + '<div><span>Untung / Rugi</span><b>' + esc(pfMoney(t.totalProfit, c)) + ' · ' + Number(t.totalProfitPct || 0).toFixed(2) + '%</b></div>'
      + '<div><span>Kekayaan Bersih</span><b>' + esc(pfMoney(net.netWorth, c)) + '</b></div>'
      + '</div>';
    var comps = (net.components || []).map(function (x) {
      return esc(x.label) + ': ' + (x.sign < 0 ? '−' : '') + pfMoney(x.amount, c);
    }).join(' · ');
    var types = (pf.byType || []).map(function (g) {
      return esc(g.label) + ' ' + esc(pfMoney(g.total, c)) + ' (' + Number(g.allocationPct || 0).toFixed(1) + '%)';
    }).join(' · ');
    return H.panel('Ringkasan Kekayaan Bersih', sum
      + '<div class="pf-note">Penyusun: ' + esc(comps || '-') + '</div>'
      + '<div class="pf-note">Per jenis: ' + esc(types || 'belum ada posisi') + '</div>'
      + (flags ? '<div class="pf-note">Penanda total: ' + esc(flags) + '</div>' : '')
      + (pf.generatedAtMs ? '<div class="pf-note">Nilai diambil ' + esc(new Date(pf.generatedAtMs).toLocaleString('id-ID')) + ' · cache 60 dtk · polling hanya saat tampil.</div>' : ''),
      { span: 12, badge: H.statusBadgeHtml('READY', 'Portofolio Core') });
  }
  function portfolioAddHtml(pf) {
    var f = function (id, label, type, val0, extra) {
      return '<label>' + esc(label) + '<input id="' + id + '" class="input-field" type="' + type + '" value="' + esc(val0 || '') + '" ' + (extra || '') + '></label>';
    };
    return H.panel('Tambah Posisi Portofolio',
      '<div class="pf-add">'
      + '<label>Jenis<select id="finPfNew_type" class="input-field">' + pfTypeOptions('stock') + '</select></label>'
      + f('finPfNew_symbol', 'Simbol / Kode', 'text', '')
      + f('finPfNew_name', 'Nama', 'text', '')
      + f('finPfNew_quantity', 'Jumlah Unit', 'number', '', 'min="0" step="any"')
      + f('finPfNew_avgPrice', 'Harga Beli Rata-rata', 'number', '', 'min="0" step="any"')
      + f('finPfNew_principal', 'Nilai Pokok', 'number', '', 'min="0" step="any"')
      + f('finPfNew_currency', 'Mata Uang', 'text', 'IDR', 'maxlength="8"')
      + f('finPfNew_purchaseDate', 'Tanggal Beli', 'date', '')
      + f('finPfNew_maturityDate', 'Jatuh Tempo', 'date', '')
      + f('finPfNew_couponRate', 'Kupon / Bunga Tahunan %', 'number', '', 'min="0" step="any"')
      + '<label>Frekuensi Kupon<select id="finPfNew_couponFrequencyMonths" class="input-field">' + pfFrequencyOptions(0) + '</select></label>'
      + f('finPfNew_nextCouponDate', 'Kupon Berikutnya', 'date', '')
      + f('finPfNew_manualPrice', 'Harga Manual / Unit', 'number', '', 'min="0" step="any"')
      + f('finPfNew_manualValue', 'Nilai Taksiran Manual', 'number', '', 'min="0" step="any"')
      + f('finPfNew_manualDate', 'Tanggal Manual', 'date', '')
      + f('finPfNew_platform', 'Platform / Tempat', 'text', '')
      + f('finPfNew_notes', 'Catatan', 'text', '')
      + '</div><div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">'
      + H.btn('Tambah Posisi', 'data-fin-action="pf-add"', 'btn-primary')
      + H.btn('Muat Ulang Nilai', 'data-fin-action="pf-refresh"') + '</div>'
      + '<div class="pf-note">Jenis kustom</div>'
      + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:5px;">'
      + '<input id="finPfNewType" class="input-field" placeholder="Jenis kepemilikan baru" style="flex:1 1 180px;min-width:0;">'
      + H.btn('Tambah Jenis', 'data-fin-action="pf-type-add"') + '</div>'
      + '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:7px;">'
      + ((pf.types || []).filter(function (x) { return x.custom; }).map(function (x) {
          return '<span class="badge">' + esc(x.label) + ' <button type="button" data-fin-action="pf-type-delete" data-fin-id="' + esc(x.id)
            + '" style="border:0;background:none;color:inherit;cursor:pointer;">×</button></span>'; }).join('') || '')
      + '</div>'
      + (fin.pfNotice ? '<div class="pf-note" style="color:' + (fin.pfNoticeOk ? 'var(--gold-pale)' : '#c98b76') + ';">' + esc(fin.pfNotice) + '</div>' : ''),
      { span: 12 });
  }
  function pfCellInput(id, field, value, type, cls) {
    return '<td><input class="input-field ' + (cls || '') + '" data-pf-row="' + esc(id) + '" data-pf-field="' + field
      + '" type="' + (type || 'text') + '" value="' + esc(value == null ? '' : value) + '"></td>';
  }
  function pfCellSelect(id, field, value, options) {
    return '<td><select class="input-field" data-pf-row="' + esc(id) + '" data-pf-field="' + field + '">' + options + '</select></td>';
  }
  function pfRowPayload(id) {
    var get = function (field) {
      var el = document.querySelector('[data-pf-row="' + id + '"][data-pf-field="' + field + '"]');
      return el ? el.value : '';
    };
    var num = function (field) { var v = get(field); return String(v).trim() === '' ? null : Number(v); };
    return {
      type: get('type'), symbol: get('symbol'), name: get('name'), quantity: num('quantity'),
      avgPrice: num('avgPrice'), principal: num('principal'), currency: String(get('currency') || 'IDR').toUpperCase(),
      purchaseDate: get('purchaseDate'), maturityDate: get('maturityDate'), couponRate: num('couponRate'),
      couponFrequencyMonths: num('couponFrequencyMonths'), nextCouponDate: get('nextCouponDate'),
      manualPrice: num('manualPrice'), manualValue: num('manualValue'), manualDate: get('manualDate'),
      platform: get('platform')
    };
  }
  function savePf(id) {
    pfPost('/api/finance/portfolio/' + encodeURIComponent(id), pfRowPayload(id), 'Posisi diperbarui.');
  }
  function removePf(id) {
    if (!confirm('Hapus posisi portofolio ini?')) return;
    pfPost('/api/finance/portfolio/' + encodeURIComponent(id) + '/delete', {}, 'Posisi dihapus.');
  }
  function removePfType(id) {
    if (!confirm('Hapus jenis kustom ini?')) return;
    pfPost('/api/finance/portfolio/types/' + encodeURIComponent(id) + '/delete', {}, 'Jenis dihapus.');
  }
  function pfTableHtml(pf) {
    var c = pf.reportCurrency || 'IDR';
    var heads = ['Jenis', 'Simbol', 'Nama', 'Unit', 'Harga Beli', 'Pokok', 'Mata Uang', 'Tgl Beli', 'Jatuh Tempo',
      'Kupon %', 'Frekuensi', 'Harga Manual', 'Nilai Manual', 'Tgl Manual', 'Platform', 'Nilai', 'Status', 'Aksi'];
    var rows = (pf.items || []).map(function (it) {
      var st = { live: 'LIVE', stale: 'STALE', manual: 'MANUAL', fixed: 'NILAI TETAP', unavailable: 'GAGAL' }[it.status] || String(it.status || '-').toUpperCase();
      var flags = st + (it.estimated ? ' · PERKIRAAN' : '') + (it.partial ? ' · PARSIAL' : '');
      return '<tr>'
        + pfCellSelect(it.id, 'type', it.type, pfTypeOptions(it.type))
        + pfCellInput(it.id, 'symbol', it.symbol, 'text', 'pf-wide')
        + pfCellInput(it.id, 'name', it.name, 'text', 'pf-name')
        + pfCellInput(it.id, 'quantity', it.quantity, 'number', '')
        + pfCellInput(it.id, 'avgPrice', it.avgPrice, 'number', '')
        + pfCellInput(it.id, 'principal', it.principal, 'number', '')
        + pfCellInput(it.id, 'currency', it.currency, 'text', '')
        + pfCellInput(it.id, 'purchaseDate', it.purchaseDate, 'date', '')
        + pfCellInput(it.id, 'maturityDate', it.maturityDate, 'date', '')
        + pfCellInput(it.id, 'couponRate', it.couponRate, 'number', '')
        + pfCellSelect(it.id, 'couponFrequencyMonths', it.couponFrequencyMonths, pfFrequencyOptions(it.couponFrequencyMonths))
        + pfCellInput(it.id, 'manualPrice', it.manualPrice, 'number', '')
        + pfCellInput(it.id, 'manualValue', it.manualValue, 'number', '')
        + pfCellInput(it.id, 'manualDate', it.manualDate, 'date', '')
        + pfCellInput(it.id, 'platform', it.platform, 'text', 'pf-wide')
        + '<td title="' + esc(it.conversionNote || it.staleReason || '') + '">' + esc(pfMoney(it.value, it.valueCurrency || c)) + '</td>'
        + '<td><span class="badge">' + esc(flags) + '</span></td>'
        + '<td class="pf-act">' + H.btn('Simpan', 'data-fin-action="pf-save" data-fin-id="' + esc(it.id) + '"', 'btn-primary')
        + ' ' + H.btn('Hapus', 'data-fin-action="pf-delete" data-fin-id="' + esc(it.id) + '"') + '</td></tr>';
    }).join('');
    var body = rows || '<tr><td colspan="' + heads.length + '" style="padding:14px;color:var(--text-secondary);">Portofolio masih kosong.</td></tr>';
    return '<div class="pf-scroll"><table class="pf-table"><thead><tr>'
      + heads.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('')
      + '</tr></thead><tbody>' + body + '</tbody></table></div>'
      + '<div class="pf-note">Edit langsung di tabel lalu tekan Simpan per baris. Nilai dan status dihitung Core dari harga live, perkiraan, atau taksiran manual bertanggal.</div>';
  }
  function portfolioHtml() {
    var pf = fin.pf;
    if (!pf) {
      return H.panel('Portofolio', fin.pfError ? H.statusBadgeHtml('UNAVAILABLE', 'Core · ' + fin.pfError)
        : '<div style="font-size:12px;color:var(--text-muted);">Memuat portofolio dari Core.</div>', { span: 12 });
    }
    return portfolioSummaryHtml(pf) + portfolioAddHtml(pf)
      + H.panel('Tabel Portofolio (' + ((pf.items || []).length) + ')', pfTableHtml(pf),
        { span: 12, badge: H.statusBadgeHtml('READY', 'Editable · Core') });
  }

  function render(helpers) {
    H = helpers; bind();
    if (Date.now() - fin.lastLoad > 15000) load();
    if (fin.tab === 'portfolio' && !fin.pfLoading && (!fin.pf || Date.now() - fin.pfLastLoad > 15000)) loadPortfolio();
    var head = PRESENCE_STYLE + '<div class="fin-presence">'
      + H.pageHeader('WORKSPACE · FINANCE', 'FinancialFlow',
      greeting() + '. Finance Core: Dashboard, Portofolio, transaksi, akun, kategori, anggaran, aset, tabungan, tagihan, pengaturan. Semua angka dari baris asli Core.');
    if (!fin.data && fin.tab !== 'portfolio') return head + H.panel('Finance',
      fin.error ? H.statusBadgeHtml('UNAVAILABLE', 'Core · ' + fin.error)
                : '<div style="font-size:12px;color:var(--text-muted);">Memuat dari Core.</div>', { span: 12 }) + '</div>';
    var d = fin.data || { currency: 'IDR', counts: {}, tables: {}, month: { key: '', income: 0, expense: 0, net: 0 },
      netWorth: 0, accountsTotal: 0, assetsTotal: 0, includeInvestments: false };
    var cur = d.currency || (fin.pf && fin.pf.reportCurrency) || 'IDR';
    var stat = function (title, v, sub, tone) {
      return H.grafanaStatPanel ? H.grafanaStatPanel({ span: 3, title: title, value: v,
        subtitle: sub, source: 'FINANCIALFLOW CORE', tone: tone || '' }) : '';
    };
    var html = head + '<div class="grafana-grid">'
      + stat('Saldo Total', money(d.netWorth, cur),
             d.includeInvestments ? 'Accounts plus Assets, INCLUDE_INVESTMENTS TRUE' : 'Accounts saja, INCLUDE_INVESTMENTS FALSE', 'ok')
      + stat('Saldo Akun', money(d.accountsTotal, cur), (d.counts.accounts || 0) + ' accounts')
      + stat('Investasi', money(d.assetsTotal, cur), (d.counts.assets || 0) + ' assets')
      + stat('Bersih ' + (d.month.key || ''), money(d.month.net, cur),
             'Income ' + money(d.month.income, cur) + ', Expense ' + money(d.month.expense, cur),
             d.month.net >= 0 ? 'ok' : 'warn')
      + '</div>';

    html += '<div style="display:flex;gap:6px;flex-wrap:wrap;margin:12px 0;">'
      + Object.keys(TABLES).map(function (key) {
          var count = '';
          if (key === 'portfolio') count = fin.pf && fin.pf.items ? ' (' + fin.pf.items.length + ')' : '';
          else if (key !== 'settings' && key !== 'dashboard') count = ' (' + ((d.counts || {})[key] || 0) + ')';
          return H.btn(TABLES[key].label + count,
            'data-fin-action="tab" data-fin-id="' + key + '"',
            fin.tab === key ? 'btn-primary' : '');
        }).join('')
      + '</div><div class="workspace-grid-12">';

    if (fin.tab === 'dashboard') {
      html += dashboardHtml(d, cur);
    } else if (fin.tab === 'portfolio') {
      html += portfolioHtml();
    } else {
    html += H.panel((fin.editId ? 'Edit ' : 'Tambah ') + TABLES[fin.tab].label, formHtml(), { span: 12 });

    if (fin.tab !== 'settings') {
      var def = TABLES[fin.tab];
      var rows = ((d.tables || {})[fin.tab] || []).map(function (origRow) {
        var row = Object.assign({}, origRow);
        if (fin.tab === 'assets') {
          var cost = (Number(row.buyPrice) || 0) * (Number(row.quantity) || 1);
          var value = Number(row.currentValue) || Number(row.currentPrice) || 0;
          row.profit = value - cost;
          row.roi = cost > 0 ? row.profit / cost * 100 : 0;
        }
        if (fin.tab === 'goals') {
          row.progress = row.targetAmount > 0
            ? Math.round(row.currentAmount / row.targetAmount * 100) : 0;
        }
        var cells = def.cols.map(function (c) {
          var v = row[c[0]];
          if (c[2] === 'money') return esc(money(v, cur));
          if (c[2] === 'pct') return esc((v || 0) + '%');
          if (c[2] === 'pct2') return esc((Number(v) || 0).toFixed(2) + '%');
          return esc(v == null || v === '' ? '-' : v);
        });
        cells.push(H.btn('Edit', 'data-fin-action="edit" data-fin-id="' + esc(row.id) + '"')
          + ' ' + H.btn('Hapus', 'data-fin-action="delete" data-fin-id="' + esc(row.id) + '"'));
        return cells;
      });
      html += H.panel(def.label + ' (' + rows.length + ')',
        H.table(def.cols.map(function (c) { return c[1]; }).concat(['Aksi']), rows,
          'Tabel ini masih kosong di Core.'),
        { span: 12, flush: true, badge: H.statusBadgeHtml('READY', 'Terhubung · FinancialFlow Core') });
    } else {
      var s = (d.tables || {}).settings || {};
      html += H.panel('Pengaturan · Kunci dan Nilai',
        H.table(['Key', 'Value'], Object.keys(s).map(function (k) { return [esc(k), esc(s[k])]; }),
          'Belum ada pengaturan.'), { span: 12, flush: true });
    }

    }
    html += H.panel('Wawasan AI · Tanya Damar', aiHtml(), { span: 12 });
    html += H.panel('Pengaturan · Apps Script Google Sheets', appsScriptHtml(), { span: 12 });
    return html + '</div></div>';
  }

  var def = { label: 'Finance', group: 'Damar Organs',
    icon: '<circle cx="12" cy="12" r="9"/><path d="M12 7v10M15 9.5c-.6-1-1.7-1.5-3-1.5-1.7 0-3 .9-3 2.2 0 3 6 1.6 6 4 0 1.3-1.3 2.3-3 2.3-1.4 0-2.6-.6-3.2-1.7"/>',
    render: render };
  if (root.DamarControl && root.DamarControl.registerView) root.DamarControl.registerView('finance', def);
  if (typeof module !== 'undefined' && module.exports) module.exports = { def: def, state: fin };
})(typeof window !== 'undefined' ? window : globalThis);
