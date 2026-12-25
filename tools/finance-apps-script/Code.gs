/**
 * Damar Finance bridge for FinancialFlow Google Sheets.
 *
 * Deploy as a Web App (Execute as: Me, Who has access: Anyone) and put the
 * /exec URL into Damar Control, Finance, Apps Script. Damar Core pulls this
 * endpoint with the shared token; Core itself stays loopback only.
 *
 * Setup, once:
 * 1. In this Apps Script project open Project Settings, Script Properties.
 * 2. Add DAMAR_FINANCE_TOKEN with the token shown once by Damar Control.
 *    Never paste the token into this code.
 * 3. Optional: DAMAR_CORE_PUSH_URL, only if the owner exposes Damar Core
 *    through a private tunnel and wants push instead of pull. Then run
 *    installPushTrigger() once.
 *
 * Sheet names expected (first row is the header):
 * Transactions, Accounts, Categories, Budgets, Assets, Goals, Bills,
 * Settings. Header names match the FinancialFlow export columns.
 */

var TABLES = {
  transactions: 'Transactions',
  accounts: 'Accounts',
  categories: 'Categories',
  budgets: 'Budgets',
  assets: 'Assets',
  goals: 'Goals',
  bills: 'Bills'
};

var HEADER_MAP = {
  'ID': 'id', 'Date': 'date', 'Type': 'type', 'Amount': 'amount',
  'Category': 'category', 'Account': 'account', 'Notes': 'notes',
  'Account Name': 'name', 'Name': 'name', 'Balance': 'balance',
  'Currency': 'currency', 'Category Name': 'name', 'Budget': 'amount',
  'Budget Amount': 'amount', 'Asset': 'name', 'Quantity': 'quantity',
  'Buy Price': 'buyPrice', 'Current Price': 'currentPrice',
  'Current Value': 'currentValue', 'Profit/Loss': 'profitLoss',
  'ROI %': 'roiPct', 'Goal Name': 'name', 'Target Amount': 'targetAmount',
  'Current Amount': 'currentAmount', 'Deadline': 'deadline',
  'Bill Name': 'name', 'Due Date': 'dueDate', 'Status': 'status',
  'Frequency': 'frequency', 'Key': 'key', 'Value': 'value'
};

function expectedToken_() {
  return PropertiesService.getScriptProperties().getProperty('DAMAR_FINANCE_TOKEN') || '';
}

function tokenOk_(provided) {
  var expected = expectedToken_();
  if (!expected || !provided) return false;
  var diff = expected.length ^ provided.length;
  for (var i = 0; i < Math.max(expected.length, provided.length); i++) {
    diff |= (expected.charCodeAt(i % expected.length) || 0) ^
            (provided.charCodeAt(i % provided.length) || 0);
  }
  return diff === 0;
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function readTable_(sheetName) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet) return [];
  var values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];
  var headers = values[0].map(function (h) {
    var name = String(h).trim();
    return HEADER_MAP[name] || name.replace(/\s+(.)/g, function (_, c) {
      return c.toUpperCase();
    }).replace(/^./, function (c) { return c.toLowerCase(); });
  });
  var rows = [];
  for (var r = 1; r < values.length; r++) {
    var row = {};
    var empty = true;
    for (var c = 0; c < headers.length; c++) {
      var v = values[r][c];
      if (v instanceof Date) {
        v = Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm:ss');
      }
      if (v !== '' && v !== null && v !== undefined) empty = false;
      row[headers[c]] = v;
    }
    if (!empty) rows.push(row);
  }
  return rows;
}

function readSettings_() {
  var rows = readTable_('Settings');
  var out = {};
  rows.forEach(function (r) {
    if (r.key) out[String(r.key)] = r.value;
  });
  return out;
}

function collect_() {
  var payload = { ok: true, source: 'financialflow-apps-script', settings: readSettings_() };
  Object.keys(TABLES).forEach(function (key) {
    payload[key] = readTable_(TABLES[key]);
  });
  return payload;
}

/** Damar Core pull endpoint. Token arrives in the X-Damar-Token header via
 *  the web app URL query fallback because Apps Script cannot read headers;
 *  Core sends it as ?token= only over HTTPS to script.google.com. */
function doGet(e) {
  var provided = (e && e.parameter && e.parameter.token) || '';
  if (!tokenOk_(provided)) return jsonOut_({ ok: false, error: 'TOKEN_INVALID' });
  return jsonOut_(collect_());
}

function doPost(e) {
  var provided = (e && e.parameter && e.parameter.token) || '';
  if (!tokenOk_(provided)) return jsonOut_({ ok: false, error: 'TOKEN_INVALID' });
  return jsonOut_(collect_());
}

/** Optional push mode for owners who expose Core through their own tunnel. */
function pushToDamar() {
  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty('DAMAR_CORE_PUSH_URL');
  var token = expectedToken_();
  if (!url || !token) throw new Error('Set DAMAR_CORE_PUSH_URL and DAMAR_FINANCE_TOKEN first');
  var response = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: { 'X-Damar-Token': token },
    payload: JSON.stringify(collect_()),
    muteHttpExceptions: true
  });
  Logger.log('Damar push HTTP ' + response.getResponseCode());
}

function installPushTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'pushToDamar') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('pushToDamar').timeBased().everyHours(6).create();
}
