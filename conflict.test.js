const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');

test('only distinct active JC2 game extensions trigger a conflict warning', async t => {
  const known = [];
  const state = { session: { gameMode: { known } }, active: 'justcause2' };
  const selectors = { activeGameId: state => state.active };
  const load = Module._load;
  t.mock.method(Module, '_load', function (name, ...args) {
    return name === 'vortex-api' ? { selectors } : load.call(this, name, ...args);
  });
  let check;
  const base = path.resolve(process.env.JC2_PACKAGE || '.');
  require(path.join(base, 'index.js')).default({
    api: { getState: () => state },
    registerGame() {}, registerReducer() {}, registerAction() {}, registerInstaller() {},
    registerAttributeExtractor() {}, once() {},
    registerTest(key, event, callback) {
      if (key === 'justcause2-extensions') check = callback;
    },
  });
  assert.equal(await check(), undefined);
  known.push({ id: 'justcause2', extensionPath: 'C:/Vortex/First' },
    { id: 'justcause2', extensionPath: 'c:\\vortex\\FIRST\\' },
    { id: 'justcause2' }, { id: 'another', extensionPath: 'C:/Vortex/Other' });
  assert.equal(await check(), undefined);
  known.push({ id: 'justcause2', extensionPath: 'C:/Vortex/Second' });
  const warning = await check();
  assert.equal(warning.severity, 'warning');
  assert.match(warning.description.long, /restart Vortex/);
  assert.match(warning.description.long, /Second/);
  state.active = 'another';
  assert.equal(await check(), undefined);
  state.active = 'justcause2';
  known.pop();
  assert.equal(await check(), undefined);
});
