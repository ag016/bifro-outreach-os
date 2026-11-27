#!/usr/bin/env node
/**
 * Runs the Bifro Outreach OS test suite under Node.
 *
 * The Apps Script sources are evaluated in a fresh vm context per test, with the
 * in-memory stubs from appsScriptStubs.js standing in for Google's services.
 * Each test therefore starts from an empty workbook, which is what makes
 * "does it send exactly once" style assertions meaningful.
 *
 *   node tests/run.js            run everything
 *   node tests/run.js <filter>   run tests whose name contains <filter>
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createEnv } = require('./appsScriptStubs');

const root = path.resolve(__dirname, '..');
const FILTER = process.argv[2] || '';

const gsFiles = fs.readdirSync(root)
  .filter(function (f) { return f.endsWith('.gs'); })
  .sort();

if (!gsFiles.length) {
  console.error('No .gs sources found in ' + root);
  process.exit(2);
}

const sources = gsFiles.map(function (f) {
  return { name: f, text: fs.readFileSync(path.join(root, f), 'utf8') };
});

const bundle = sources.map(function (s) { return s.text; }).join('\n;\n') +
  '\n;\n' + fs.readFileSync(path.join(__dirname, 'suite.js'), 'utf8');

/**
 * The manifest and the raw sources are handed to the suite so it can guard the
 * promises made to clients: which OAuth scopes they are asked for, and that the
 * engine never reaches for Drive, a public endpoint or a second workbook.
 */
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'appsscript.json'), 'utf8'));

const COLORS = process.stdout.isTTY
  ? { green: '\x1b[32m', red: '\x1b[31m', dim: '\x1b[2m', bold: '\x1b[1m', reset: '\x1b[0m' }
  : { green: '', red: '', dim: '', bold: '', reset: '' };

function buildContext(env) {
  const contextObject = Object.assign({}, env.globals, {
    __env: env,
    __manifest: manifest,
    __sources: sources.map(function (s) { return { name: s.name, text: s.text }; })
  });
  vm.createContext(contextObject);
  vm.runInContext(bundle, contextObject, { filename: 'bifro-outreach-bundle.js' });
  return contextObject;
}

function collectTestNames() {
  const ctx = buildContext(createEnv());
  return vm.runInContext('runAllTests(null, "__collect__")', ctx);
}

function runOne(name) {
  const env = createEnv();
  const ctx = buildContext(env);
  let results;
  try {
    results = vm.runInContext('runAllTests(__env, ' + JSON.stringify(name) + ')', ctx);
  } catch (e) {
    results = [{ name: name, ok: false, detail: 'threw while running: ' + (e && e.message) }];
  }
  return { results: results, env: env };
}

let names;
try {
  names = collectTestNames();
} catch (e) {
  console.error(COLORS.red + 'Failed to load the Apps Script sources:' + COLORS.reset);
  console.error(e && e.stack ? e.stack : e);
  process.exit(2);
}

const selected = names.filter(function (n) { return !FILTER || n.indexOf(FILTER) !== -1; });
if (!selected.length) {
  console.error('No tests matched "' + FILTER + '"');
  process.exit(2);
}

console.log(COLORS.bold + 'Bifro Outreach OS — test suite' + COLORS.reset);
console.log(COLORS.dim + gsFiles.length + ' source files, ' + selected.length + ' tests' + COLORS.reset + '\n');

let passed = 0;
const failures = [];

selected.forEach(function (name, index) {
  const started = Date.now();
  const out = runOne(name);
  const result = out.results && out.results[0];
  const ms = Date.now() - started;
  if (result && result.ok) {
    passed++;
    console.log(COLORS.green + '  PASS' + COLORS.reset + '  ' + name +
      (result.detail ? COLORS.dim + '  (' + result.detail + ')' + COLORS.reset : '') +
      COLORS.dim + '  ' + ms + 'ms' + COLORS.reset);
  } else {
    const detail = (result && result.detail) || 'no result returned';
    failures.push({ name: name, detail: detail });
    console.log(COLORS.red + '  FAIL' + COLORS.reset + '  ' + name);
    console.log('        ' + COLORS.red + detail.split('\n').join('\n        ') + COLORS.reset);
    const logs = (out.env.state.logs || []).slice(-6);
    if (logs.length) {
      console.log(COLORS.dim + '        last logs:' + COLORS.reset);
      logs.forEach(function (l) { console.log(COLORS.dim + '          ' + l + COLORS.reset); });
    }
  }
});

console.log('');
if (failures.length) {
  console.log(COLORS.red + failures.length + ' of ' + selected.length + ' tests failed' + COLORS.reset);
  process.exit(1);
}
console.log(COLORS.green + 'All ' + selected.length + ' tests passed' + COLORS.reset);
