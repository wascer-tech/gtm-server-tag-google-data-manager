// Shim das APIs do sandbox do GTM server usadas pela tag, para rodar o
// template.tpl fora do container.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const FILE = process.env.TEMPLATE || path.join(__dirname, '..', 'template.tpl');

function readSection(name) {
  const parts = fs.readFileSync(FILE, 'utf8').replace(/\r/g, '').split(/^___([A-Z_]+)___\s*$/m);
  return parts[parts.indexOf(name) + 1].trim();
}

function getType(v) {
  if (v === null) return 'null';
  return Array.isArray(v) ? 'array' : typeof v;
}

function quiet(fn) {
  return (...args) => { try { return fn(...args); } catch (e) { return undefined; } };
}

const parseUrl = quiet((address) => {
  const url = new URL(address);
  const searchParams = {};
  for (const [key, value] of url.searchParams) if (!(key in searchParams)) searchParams[key] = value;
  return { href: url.href, hostname: url.hostname, searchParams };
});

// Promessa síncrona: a resposta da API sai de `request.answer`.
function answered(answer) {
  const failed = answer === 'timeout';
  const value = failed ? { reason: 'timed_out' } : answer;
  return {
    then(ok, bad) {
      if (!failed) ok(value);
      else if (bad) bad(value);
      return failed && !bad ? this : answered({});
    },
    catch(bad) {
      if (failed) bad(value);
      return answered({});
    }
  };
}

function createSandbox(event = {}, request = {}) {
  const headers = Object.assign({ 'x-user-id': 'conta', 'trace-id': 'rastro' }, request.headers);
  const cookies = request.cookies || {};
  const out = { sent: [], cookies: {}, logs: [], rows: [], success: 0, failure: 0 };
  const api = {
    BigQuery: { insert: (table, rows) => { out.rows.push({ table, rows }); } },
    JSON: { parse: quiet(JSON.parse), stringify: JSON.stringify },
    Math,
    Object,
    computeEffectiveTldPlusOne: quiet((a) => new URL(a).hostname.split('.').slice(/\.com\.br$/.test(new URL(a).hostname) ? -3 : -2).join('.')),
    createRegex: quiet((p, f) => new RegExp(p, f)),
    encodeUriComponent: quiet(encodeURIComponent),
    getAllEventData: () => JSON.parse(JSON.stringify(event)),
    getContainerVersion: () => ({ previewMode: !!request.preview }),
    getCookieValues: (name) => (name in cookies ? [cookies[name]] : []),
    getEventData: (key) => event[key],
    getGoogleAuth: (options) => ({ auth: options.scopes[0] }),
    getRequestHeader: (name) => headers[name],
    getTimestampMillis: () => request.now || 1750000000000,
    getType,
    logToConsole: (line) => { out.logs.push(JSON.parse(line)); },
    makeInteger: (v) => Math.trunc(Number(v)),
    makeNumber: Number,
    makeString: String,
    parseUrl,
    sendHttpRequest: (url, options, body) => {
      out.sent.push({ url, options, body: JSON.parse(body) });
      return answered(request.answer || { statusCode: 200, headers: {}, body: '{}' });
    },
    setCookie: (name, value, options) => { out.cookies[name] = { value, options }; },
    sha256Sync: (v, o) => crypto.createHash('sha256').update(v).digest((o || {}).outputEncoding || 'base64'),
    testRegex: (re, v) => re.test(v),
    toBase64: (v) => Buffer.from(v).toString('base64')
  };
  return { api, out };
}

function execute(api, data) {
  const require_ = (name) => {
    if (!(name in api)) throw new Error('API fora do shim: ' + name);
    return api[name];
  };
  new Function('require', 'data', readSection('SANDBOXED_JS_FOR_SERVER'))(require_, data);
}

function run(data, event, request) {
  const { api, out } = createSandbox(event, request);
  execute(api, Object.assign({ gtmOnSuccess: () => { out.success += 1; }, gtmOnFailure: () => { out.failure += 1; } }, data));
  out.body = out.sent.length ? out.sent[0].body : undefined;
  return out;
}

module.exports = { run, execute, createSandbox, readSection };
