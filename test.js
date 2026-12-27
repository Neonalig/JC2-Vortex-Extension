const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs').promises;
const { plan, install, marker } = require('./installer');
const { scan } = require('./scan');
const { dependencyReducer, deployedFiles, diagnosticsMarker } = require('./fomod-dependencies');
const patch = require('./patch');
const { headers, enable } = require('./pe');
const { inspectLaunch, watchLaunches } = require('./launch-diagnostics');
const { preserveLegacySettings } = require('./mod-settings');

test('Nexus catalogue metadata and landscape artwork', async () => {
  const root = path.resolve(process.env.JC2_PACKAGE || '.');
  const info = JSON.parse(await fs.readFile(path.join(root, 'info.json'), 'utf8'));
  assert.equal(info.name, 'Just Cause 2');
  assert.equal(info.gameId, 294);
  assert.match(info.version, /^\d+\.\d+\.\d+$/);
  const art = await fs.readFile(path.join(root, 'gameart.png'));
  assert.equal(art.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(art.readUInt32BE(16), 640);
  assert.equal(art.readUInt32BE(20), 360);
  assert.ok(art.length <= 1000000);
});

async function fixture(t) {
  await fs.mkdir('build', { recursive: true });
  const dir = await fs.mkdtemp(path.resolve('build', 'test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dir, 'JustCause2.exe'), 'unknown');
  return dir;
}

test('legacy settings migrate once into the matching Vortex profile', async t => {
  const root = await fixture(t);
  const framework = path.join(root, 'AssetComposition');
  const map = path.join(root, 'JC2PanauMapTools');
  await fs.mkdir(framework);
  await fs.mkdir(map);
  await fs.writeFile(path.join(framework, 'profile.txt'), 'one\n');
  await fs.writeFile(path.join(root, 'JC2AssetComposition.ini'), '[Composition]\nLogging=Errors\n');
  await fs.writeFile(path.join(root, 'JC2PanauMapTools.ini'), '[Map]\nFogOfWar=0\nFastTravel=0\n');
  await fs.writeFile(path.join(map, 'FastTravel.ini'), '[Map]\nFastTravel=1\n');
  await fs.writeFile(path.join(map, 'RooftopMarkers.ini'), '[Map]\nRooftopMarkers=0\n');
  await fs.writeFile(path.join(framework, 'slider-jc2.panau-radio-VOLUME.txt'), '37');
  await fs.writeFile(path.join(root, 'JC2Wingsuit.ini'), '[Wingsuit]\nEnabled=1\n[WingsuitBooster]\nEnabled=0\n');
  await preserveLegacySettings(root, 'two');
  await assert.rejects(fs.stat(path.join(framework, 'config')), { code: 'ENOENT' });
  await preserveLegacySettings(root, 'one');
  const config = path.join(framework, 'config', 'one');
  const saved = path.join(config, 'jc2.panau-map-tools.ini');
  assert.equal(await fs.readFile(saved, 'utf8'), '[Map]\r\nfogofwar=0\r\nfasttravel=0\r\nrooftopmarkers=0\r\n');
  assert.equal(await fs.readFile(path.join(config, 'jc2.asset-composition.ini'), 'utf8'), '[Composition]\r\nlogging=Errors\r\n');
  assert.equal(await fs.readFile(path.join(config, 'slider-jc2.panau-radio-VOLUME.txt'), 'utf8'), '37');
  assert.equal(await fs.readFile(path.join(config, 'jc2.wingsuit.ini'), 'utf8'), '[Wingsuit]\nEnabled=1\n[WingsuitBooster]\nEnabled=0\n');
  await fs.writeFile(saved, '[Map]\nFogOfWar=1\n');
  await preserveLegacySettings(root, 'one');
  assert.equal(await fs.readFile(saved, 'utf8'), '[Map]\nFogOfWar=1\n');
});

test('launch diagnostics report fresh JC2 evidence and the Steam startup exit', async t => {
  const root = await fixture(t);
  const localAppData = path.join(root, 'Local');
  const vortexLog = path.join(root, 'vortex.log');
  const start = Date.now() - 5000;
  const stop = start + 2000;
  const fresh = new Date(start + 500);
  const stale = new Date(start - 500);
  const logs = path.join(root, 'GrappleAimAssist.log');
  const dump = path.join(localAppData, 'CrashDumps', 'JustCause2.exe.812.dmp');
  const oldDump = path.join(localAppData, 'CrashDumps', 'JustCause2.exe.713.dmp');
  const report = path.join(localAppData, 'Microsoft', 'Windows', 'WER', 'ReportArchive',
    'AppCrash_JustCause2.exe_example', 'Report.wer');
  for (const file of [dump, oldDump, report, logs, path.join(path.dirname(dump), 'another_game.exe.55.dmp')]) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, 'fixture');
    await fs.utimes(file, file === oldDump ? stale : fresh, file === oldDump ? stale : fresh);
  }
  await fs.writeFile(vortexLog, [
    `${stale.toISOString()} [WARN] [RENDERER] child process exited with code: c0000005 {}`,
    `${fresh.toISOString()} [WARN] [RENDERER] child process exited with code: 8000dead {}`,
  ].join('\n'));

  const result = await inspectLaunch({ root, vortexLog, start, stop, localAppData });
  assert.deepEqual(result.logs, [logs]);
  assert.deepEqual(result.dumps, [dump]);
  assert.deepEqual(result.reports, [report]);
  assert.equal(result.code, '8000dead');
});

test('launch diagnostics distinguish a quick close from an uneventful session', async t => {
  const root = await fixture(t);
  const start = Date.now() - 1000;
  const early = await inspectLaunch({ root, start, stop: start + 500 });
  assert.equal(early.code, undefined);
  assert.deepEqual(early.dumps, []);
  assert.equal(await inspectLaunch({ root, start, stop: start + 60_000 }), undefined);
});

test('launch diagnostics report a delayed failure and all four plugin logs', async t => {
  const root = await fixture(t);
  const start = Date.now() - 31_000;
  const stop = Date.now();
  const vortexLog = path.join(root, 'Vortex', 'vortex.log');
  await fs.mkdir(path.dirname(vortexLog));
  await fs.writeFile(vortexLog, `${new Date(stop + 100).toISOString()} [WARN] child process exited with code: ffffffff {}`);
  const logs = ['PanauMapTools', 'BlackMarketImprovements', 'AssetComposition', 'VehicleCameraModes']
    .map(name => path.join(root, name + '.log'));
  await Promise.all(logs.map(file => fs.writeFile(file, 'Loaded')));
  await fs.writeFile(path.join(root, 'JustCause2_d3d11.log'), 'DXVK');
  const failure = await inspectLaunch({ root, vortexLog, start, stop });
  assert.equal(failure.code, 'ffffffff');
  assert.deepEqual(failure.logs.sort(), logs.sort());
  assert.deepEqual(failure.dumps, []);
  const dump = path.join(root, 'CrashDumps', 'JustCause2.exe.123.dmp');
  await fs.mkdir(path.dirname(dump));
  await fs.writeFile(dump, 'dump');
  await fs.appendFile(logs[0], '\n[10] Native exit 0x8000DEAD from JustCause2.exe\n' +
    '[10] Recent first-chance exception 0xC0000005 at JustCause2.exe+0x006289AB.');
  const crash = await inspectLaunch({ root, vortexLog, start, stop });
  assert.equal(crash.code, '8000dead');
  assert.match(crash.exception, /C0000005/);
  assert.deepEqual(crash.dumps, [dump]);
});

test('Steam starts before DXVK with the client open and keeps game arguments', async t => {
  const root = await fixture(t);
  const api = { events: { on() {} }, onStateChange() {}, dismissNotification() {} };
  t.mock.method(global, 'setTimeout', () => undefined);
  const { prepareLaunch } = watchLaunches(api, () => root, () => root, null,
    (_, message) => assert.fail(message), null, name => name === 'steam.exe' ? { processID: 123 } : undefined);
  const args = ['/dxadapter=0', '/windowed'];
  const expected = { launcher: 'steam', addInfo: { appId: '8190', launchType: 'gamestore', parameters: args } };
  await fs.writeFile(path.join(root, 'DXGI.DLL'), '');
  await fs.writeFile(path.join(root, 'd3d11.dll'), '');
  assert.equal(await prepareLaunch(root, 'steam', args), undefined);
  await fs.writeFile(path.join(root, 'd3d10core.dll'), '');
  assert.deepEqual(await prepareLaunch(root, 'steam', args), expected);
  assert.equal(await prepareLaunch(root, 'gog', args), undefined);
  assert.equal(await prepareLaunch(root, undefined, args), undefined);
  await fs.writeFile(path.join(root, 'steam_api.dll'), '');
  assert.deepEqual(await prepareLaunch(root, undefined, args), expected);
});

test('cold Steam handoff waits for the game, reports a timeout and hands tracking back to Vortex', async t => {
  const root = await fixture(t);
  const notices = [];
  const processes = new Set();
  let change, pending, dialog;
  let now = Date.now();
  const key = 'justcause2.exe';
  let game = { [key]: { started: now } };
  const actions = {
    setToolRunning: (exePath, started, exclusive) => ({ type: 'running', exePath, started, exclusive }),
    setToolPid: (exePath, pid, exclusive) => ({ type: 'pid', exePath, pid, exclusive }),
  };
  const api = {
    events: { on() {} },
    getState: () => ({ session: { base: { toolsRunning: game } } }),
    store: { dispatch: action => {
      if (action.type === 'running') game[key] = { exePath: action.exePath, started: action.started, exclusive: action.exclusive };
      if (action.type === 'pid') game[key].pid = action.pid;
    } },
    onStateChange: (_, callback) => change = callback,
    sendNotification: notice => notices.push(notice),
    dismissNotification() {},
    showDialog: (_, title, content) => { dialog = content.text; return { action: 'Close' }; },
  };
  t.mock.method(Date, 'now', () => now);
  t.mock.method(global, 'setTimeout', (fn, delay) => pending = { fn, delay });
  t.mock.method(global, 'clearTimeout', timer => { if (pending === timer) pending = undefined; });
  const { prepareLaunch: prepare } = watchLaunches(api, () => root, () => root, null,
    (_, message) => assert.fail(message), actions, name => processes.has(name) ? { processID: 123 } : undefined);
  assert.equal(await prepare(root, 'gog'), undefined);
  processes.add('steam.exe');
  assert.equal(await prepare(root, 'steam'), undefined);
  processes.clear();
  assert.deepEqual(await prepare(root, 'steam'), {
    launcher: 'steam', addInfo: { appId: '8190', launchType: 'gamestore', parameters: [] },
  });
  change({}, game);
  change(game, {});
  now += 15_000;
  pending.fn();
  assert.equal(notices.length, 0);
  now += 45_000;
  pending.fn();
  await pending.fn();
  assert.match(notices[0].message, /60 seconds/);
  await notices[0].actions[0].action();
  assert.match(dialog, /No new JC2 crash dump/);
  assert.match(dialog, /Steam sign-in/);
  await prepare(root, 'steam');
  game = {};
  processes.add('justcause2.exe');
  pending.fn();
  assert.equal(pending, undefined);
  assert.equal(game[key].pid, 123);
  assert.equal(game[key].started, now);
  assert.equal(game[key].exePath, path.join(root, 'JustCause2.exe'));
  change(game, {});
  await pending.fn();
  assert.match(notices[1].message, /closed shortly/);

  now += 20_000;
  await prepare(root, 'steam');
  game = { [key]: { pid: 123, exclusive: true } };
  pending.fn();
  assert.equal(game[key].started, now);
  assert.equal(game[key].pid, 123);
  assert.equal(pending, undefined);
});

test('first-chance captures only accompany other exit evidence after a long session', async t => {
  const root = await fixture(t);
  const start = Date.now() - 120_000;
  const stop = Date.now();
  const folder = path.join(root, 'CrashDumps');
  await fs.mkdir(folder);
  const captures = ['JustCause2.exe.123.456.dmp', 'JustCause2.exe.123.789.2.dmp'].map(name => path.join(folder, name));
  for (const file of captures) await fs.writeFile(file, 'first chance');
  await fs.writeFile(path.join(root, 'AssetComposition.log'),
    '[2897031] First-chance exception 0xc0000005 at JustCause2.exe+0x6289ab, thread 23296.');
  assert.equal(await inspectLaunch({ root, start, stop }), undefined);
  await fs.writeFile(path.join(root, 'GrappleAimAssist.log'),
    '[2940265] Native exit 0x8000DEAD from JustCause2.exe+0x0008DA68');
  const failure = await inspectLaunch({ root, start, stop });
  assert.match(failure.exception, /43234 ms before exit/);
  assert.deepEqual(failure.dumps, []);
  assert.deepEqual(failure.captures.sort(), captures);
  const crash = path.join(folder, 'JustCause2.exe.123.dmp');
  await fs.writeFile(crash, 'fatal');
  const result = await inspectLaunch({ root, start, stop });
  assert.deepEqual(result.dumps, [crash]);
  assert.deepEqual(result.captures.sort(), captures);
});

test('zero-code snapshots require menu confirmation and never mask a crash dump', async t => {
  const root = await fixture(t);
  const stop = Date.now();
  const launch = { root, start: stop - 2000, stop };
  const folder = path.join(root, 'CrashDumps');
  await fs.mkdir(folder);
  const capture = path.join(folder, 'JustCause2.exe.123.789.2.dmp');
  const snapshot = path.join(folder, 'JustCause2.exe.123.789.zero.dmp');
  await fs.writeFile(capture, 'handled');
  await fs.writeFile(snapshot, 'zero');
  const early = await inspectLaunch(launch);
  assert.equal(early.unexpected, true);
  assert.equal(early.confirmed, false);
  assert.deepEqual(early.snapshots, [snapshot]);
  assert.deepEqual(early.dumps, []);
  const stale = new Date(launch.start - 1000);
  await fs.utimes(snapshot, stale, stale);
  assert.deepEqual((await inspectLaunch(launch)).snapshots, []);
  const log = path.join(root, 'AssetComposition.log');
  await fs.writeFile(log, '[2000] Confirmed menu exit.\n[3000] Zero-code exit 0x00000000 from JustCause2.exe');
  await fs.writeFile(snapshot, 'zero');
  assert.equal(await inspectLaunch(launch), undefined);
  const dump = path.join(folder, 'JustCause2.exe.123.789.unhandled.dmp');
  await fs.writeFile(dump, 'unhandled');
  const result = await inspectLaunch(launch);
  assert.deepEqual(result.dumps, [dump]);
  assert.deepEqual(result.captures, [capture]);
  assert.deepEqual(result.snapshots, [snapshot]);
  assert.equal(result.confirmed, true);
});

test('only monitored exits without menu confirmation warn after long sessions with no failure evidence', async t => {
  const root = await fixture(t);
  const stop = Date.now();
  const vortexLog = path.join(root, 'vortex.log');
  const launch = { root, start: stop - 120_000, stop, vortexLog };
  const log = path.join(root, 'AssetComposition.log');
  await fs.writeFile(vortexLog, new Date(stop).toISOString() + ' [INFO] child process exited with code: 0');
  await fs.writeFile(log, '[1] Asset Composition');
  assert.equal(await inspectLaunch(launch), undefined);
  await fs.appendFile(log, '\n[2] Exit monitoring enabled.\n' + 'diagnostic detail\n'.repeat(10000));
  const missing = await inspectLaunch(launch);
  assert.equal(missing.unexpected, true);
  assert.equal(missing.confirmed, false);
  await fs.appendFile(log, '\n[3] Confirmed menu exit.');
  assert.equal(await inspectLaunch(launch), undefined);
  await fs.appendFile(log, '\n[4] Native exit 0x8000DEAD from JustCause2.exe\n[5] Zero-code exit 0x00000000 from Steam');
  const result = await inspectLaunch(launch);
  assert.equal(result.code, '8000dead');
  assert.equal(result.confirmed, true);
});

test('a fresh session marker works without logging and overrides conflicting menu intent in logs', async t => {
  const root = await fixture(t);
  const stop = Date.now();
  const launch = { root, start: stop - 120_000, stop };
  const session = path.join(root, 'AssetComposition.session');
  const log = path.join(root, 'AssetComposition.log');
  const snapshot = path.join(root, 'JustCause2.exe.123.456.5.zero.dmp');
  await fs.writeFile(session, 'Exit monitoring enabled.\r\n');
  assert.equal((await inspectLaunch(launch)).unexpected, true);
  await fs.writeFile(session, 'Confirmed menu exit.\r\n');
  await fs.writeFile(snapshot, 'zero');
  assert.equal(await inspectLaunch(launch), undefined);
  assert.deepEqual((await inspectLaunch(launch, true)).snapshots, [snapshot]);
  await fs.writeFile(log, 'Exit monitoring enabled.\n[1000] Zero-code exit 0x00000000 from JustCause2.exe');
  assert.equal(await inspectLaunch(launch), undefined);
  const stale = new Date(launch.start - 1000);
  await fs.utimes(session, stale, stale);
  assert.equal((await inspectLaunch(launch)).unexpected, true);
  await fs.writeFile(log, '[900] Confirmed menu exit.');
  await fs.writeFile(session, 'Exit monitoring enabled.');
  assert.equal((await inspectLaunch(launch)).unexpected, true);
  await fs.writeFile(session, 'Confirmed menu exit.');
  await fs.appendFile(log, '\n[1001] Unhandled exception 0xc0000005 at JustCause2.exe+0x1');
  const failure = await inspectLaunch(launch);
  assert.equal(failure.confirmed, true);
  assert.equal(failure.code, 'c0000005');
});

test('Last Launch shows zero-code snapshots for normal exits and explains unexpected exits', async t => {
  const root = await fixture(t);
  let change, pending, dialog, notification;
  const api = {
    events: { on() {} },
    onStateChange: (_, callback) => change = callback,
    sendNotification: notice => notification = notice,
    dismissNotification() {},
    showDialog: (_, title, content) => { dialog = content.text; return { action: 'Close' }; },
  };
  t.mock.method(global, 'setTimeout', fn => pending = fn);
  t.mock.method(global, 'clearTimeout', () => {});
  const launches = watchLaunches(api, () => root, () => root, null, (_, message) => assert.fail(message));
  await launches.showLast();
  assert.match(dialog, /No completed launch/);
  const log = path.join(root, 'AssetComposition.log');
  const exit = '[4] Zero-code exit 0x00000000 from JustCause2.exe';
  await fs.writeFile(log, '[3] Confirmed menu exit.\n' + exit);
  await fs.writeFile(path.join(root, 'JustCause2.exe.123.789.zero.dmp'), 'zero');
  const started = Date.now() - 20_000;
  change({ 'justcause2.exe': { started } }, {});
  await pending();
  assert.equal(notification, undefined);
  await launches.showLast();
  assert.match(dialog, /Confirmed menu exit/);
  assert.match(dialog, /Zero-code snapshots[\s\S]+789\.zero\.dmp/);
  await fs.writeFile(log, exit);
  change({ 'justcause2.exe': { started: started + 1 } }, {});
  await pending();
  assert.match(notification.message, /exited unexpectedly/);
  await notification.actions[0].action();
  assert.match(dialog, /crash is unconfirmed/);
});

test('exit dumps report the last first-chance exception preceding the native exit in the same log', async t => {
  const root = await fixture(t);
  const stop = Date.now();
  const launch = { root, start: stop - 120_000, stop };
  const dump = path.join(root, 'JustCause2.exe.123.789.exit.dmp');
  await fs.writeFile(dump, 'native exit');
  assert.deepEqual((await inspectLaunch(launch)).dumps, [dump]);
  await fs.writeFile(path.join(root, 'AssetComposition.log'), [
    '[400] First-chance exception 0xC0000005 at JustCause2.exe+0x1',
    '[600] First-chance exception 0xC0000005 at JustCause2.exe+0x2',
    '[850] Native exit 0x8000DEAD from JustCause2.exe+0x3',
    'Event thread 23 active handler: Test::Update.',
    'Loaded ASI mods: JC2Test.asi ThirdPartyExample.asi',
    'ASI return address: ThirdPartyExample.asi+0x17.',
    '[900] First-chance exception 0xC0000005 at JustCause2.exe+0x4',
  ].join('\r\n'));
  const result = await inspectLaunch(launch);
  assert.equal(result.code, '8000dead');
  assert.match(result.exception, /\+0x2\n250 ms before exit/);
  assert.equal(result.handlers, 'Event thread 23 active handler: Test::Update.\nLoaded ASI mods: JC2Test.asi ThirdPartyExample.asi\nASI return address: ThirdPartyExample.asi+0x17.');
  assert.deepEqual(result.captures, []);
});

test('Last Launch shows managed callbacks and only the event thread history', async t => {
  const root = await fixture(t);
  const stop = Date.now();
  await fs.writeFile(path.join(root, 'AssetComposition.log'), [
    '[850] Native exit 0x8000DEAD from JustCause2.exe+0x3',
    'Startup stage: Test::Install.',
    'Active startup callback: Test::Install (5012 ms, timed out).',
    'Window transition 400 ms ago: HUD 4, pending 2.',
    'Window input 200 ms ago: HUD 2, pending 15.',
    'Window input 100 ms ago: HUD 2, pending 15.',
    'Event thread 23 role: Game window.',
    'Thread 23 sampled at Test::Input 90 ms ago: JC2Test.asi+0x123',
    'Thread 15 sampled at Test::Other 50 ms ago: JC2Other.asi+0x456',
    ...['Radar', 'Toast', 'Paint'].map(name => 'Thread 23 completed Test::' + name + ' 10 ms ago (1 us).'),
    'Event thread 23 managed callback: JC2Test.asi+0x204.',
    'Event thread 23 active handler: Test::Update (20 us, innermost).',
    'Thread 23 completed Test::Start 200 ms ago (20 us).',
    'Other thread 15 role: Asset Composition scheduler.',
    'Thread 15 completed Test::Other 100 ms ago (22 us).',
  ].join('\n'));
  const result = await inspectLaunch({ root, start: stop - 120_000, stop });
  assert.match(result.handlers, /Game window/);
  assert.match(result.handlers, /Window transition 400 ms ago/);
  assert.match(result.handlers, /Window input 100 ms ago/);
  assert.doesNotMatch(result.handlers, /Window input 200 ms ago/);
  assert.match(result.handlers, /sampled at Test::Input/);
  assert.match(result.handlers, /Startup stage: Test::Install/);
  assert.match(result.handlers, /Active startup callback: Test::Install .*5012 ms, timed out/);
  assert.match(result.handlers, /JC2Test.asi\+0x204/);
  assert.match(result.handlers, /Test::Update/);
  assert.match(result.handlers, /Test::Start/);
  assert.match(result.handlers, /Asset Composition scheduler/);
  assert.doesNotMatch(result.handlers, /Test::Other/);
});

test('a separate crash dump preserves the last first-chance context without attributing an exit', async t => {
  const root = await fixture(t);
  const stop = Date.now();
  const launch = { root, start: stop - 120_000, stop };
  await fs.writeFile(path.join(root, 'AssetComposition.log'), [
    '[100] First-chance exception 0xC0000005 at JustCause2.exe+0x1',
    'Event thread 1 active handler: Old::Update.',
    '[500] First-chance exception 0xC0000005 at JustCause2.exe+0x2',
    'Event thread 2 active handler: Example::Update.',
  ].join('\n'));
  assert.equal(await inspectLaunch(launch), undefined);
  await fs.writeFile(path.join(root, 'JustCause2.exe.20261216140333.dmp'), 'external dump');
  const result = await inspectLaunch(launch);
  assert.equal(result.handlers, undefined);
  assert.equal(result.faultHandlers, 'Event thread 2 active handler: Example::Update.');
});

test('launch diagnostics report a native exit after a long session', async t => {
  const root = await fixture(t);
  const log = path.join(root, 'GrappleAimAssist.log');
  const start = Date.now() - 120_000;
  const stop = start + 110_000;
  const line = '[12345] Native exit 0x8000DEAD from JustCause2.exe+0x0001BF60, PID 16168, thread 44, stage outside grapple callback.';
  await fs.writeFile(log, line + '\n');
  await fs.utimes(log, new Date(stop), new Date(stop));
  const result = await inspectLaunch({ root, start, stop });
  assert.equal(result.code, '8000dead');
  assert.equal(result.nativeExit, line);
  assert.deepEqual(result.logs, [log]);
  await fs.utimes(log, new Date(start - 1000), new Date(start - 1000));
  assert.equal(await inspectLaunch({ root, start, stop }), undefined);
});

test('one failure warning per launch, cleared by deployment, timeout or restart', async t => {
  const root = await fixture(t);
  const events = {};
  const notices = [];
  let change, pending, current;
  const api = {
    events: { on: (event, callback) => events[event] = callback },
    onStateChange: (_, callback) => change = callback,
    sendNotification: notice => { current = notice; notices.push(notice); },
    dismissNotification: id => { if (current?.id === id) current = undefined; },
  };
  t.mock.method(global, 'setTimeout', (fn, delay) => pending = { fn, delay });
  t.mock.method(global, 'clearTimeout', timer => { if (pending === timer) pending = undefined; });
  watchLaunches(api, () => root, () => root, null, (_, message) => assert.fail(message));
  const game = { 'justcause2.exe': { started: Date.now() - 4000 } };
  await fs.writeFile(path.join(root, 'JC2Example.log'), '[1] Native exit 0xC0000005 from JustCause2.exe');
  change(game, {});
  await pending.fn();
  assert.equal(current.message, 'Just Cause 2 failed');
  events['will-deploy']();
  change(game, {});
  assert.equal(current, undefined);
  assert.equal(pending, undefined);
  game['justcause2.exe'].started++;
  change(game, {});
  const previous = pending;
  change({}, game);
  await previous.fn();
  assert.equal(notices.length, 1);
  game['justcause2.exe'].started++;
  change(game, {});
  await pending.fn();
  assert.equal(notices.length, 2);
  assert.equal(pending.delay, 30000);
  pending.fn();
  assert.equal(current, undefined);
});

test('FOMOD dependencies include only present deployment files and loader-visible manual ASIs', async t => {
  const root = await fixture(t);
  for (const folder of ['scripts', 'AssetComposition', 'dropzone/skins', 'dropzone/extra']) {
    await fs.mkdir(path.join(root, folder), { recursive: true });
  }
  for (const file of [
    'scripts/Radio.asi', 'AssetComposition/compose.enabled', 'dropzone/skins/Sky.dds',
    'dropzone/extra/Effects.ee', 'dropzone/Unmanaged.dds', diagnosticsMarker,
  ]) await fs.writeFile(path.join(root, file), '');
  const files = await deployedFiles(root, [
    { files: [
      { relPath: 'dropzone\\skins\\Sky.dds', source: 'sky' },
      { relPath: 'dropzone/Deleted.dds', source: 'deleted' },
      { relPath: '../elsewhere.asi', source: 'outside' },
      { target: '../../outside', relPath: 'Elsewhere.asi', source: 'outside' },
    ] },
    { targetPath: path.join(root, 'dropzone'), files: [{ relPath: 'extra/Effects.ee', source: 'effects' }] },
    { targetPath: path.resolve(root, '..'), files: [{ relPath: 'outside.asi', source: 'outside' }] },
  ]);
  assert.deepEqual(Object.keys(files).sort(), [
    'dropzone/extra/effects.ee', 'dropzone/skins/sky.dds', 'dropzone\\extra\\effects.ee',
    'dropzone\\skins\\sky.dds', 'assetcomposition/compose.enabled', 'assetcomposition\\compose.enabled',
    'radio.asi', 'scripts/radio.asi', 'scripts\\radio.asi', diagnosticsMarker.toLowerCase(),
  ].sort());
  assert.equal(files['dropzone/skins/sky.dds'].modId, 'sky');
  assert.equal(files['dropzone/extra/effects.ee'].isNative, true);
  assert.equal(files['radio.asi'], files['scripts/radio.asi']);
  await fs.unlink(path.join(root, diagnosticsMarker));
  assert.equal((await deployedFiles(root, []))[diagnosticsMarker.toLowerCase()], undefined);
  const put = dependencyReducer.reducers.JC2_SET_FOMOD_FILES;
  const bethesda = { 'fo4.esm': { isNative: true } };
  const before = { pluginList: bethesda, pluginInfo: { example: true } };
  const published = put(before, files);
  assert.equal(published.pluginList['fo4.esm'], bethesda['fo4.esm']);
  assert.equal(published.pluginList['radio.asi'], files['radio.asi']);
  assert.deepEqual(put(published, {}), before);
});

test('wrapped and loose assets have identical conflict paths', () => {
  for (const name of ['Car.EEZ', 'ZIP/Just Cause 2/DropZone/blue/CAR.eez', 'skins\\car.eez']) {
    assert.deepEqual([...plan([name]).keys()], ['dropzone\\car.eez']);
  }
});

test('mixed mods retain plugin and texture destinations, skip caches and backups', () => {
  const files = ['Readme.md', 'dropzone/', 'dropzone/separate_files.arc', 'separate_files.tab',
    'AssetComposition-generated/frontend.blz', 'backup/old.dds', 'old.asi.disabled',
    'JustCause2.exe', 'steam_api.dll', 'build/JC2Test.asi', 'build/JC2Test.ini',
    'AssetComposition/mods/jc2.test/a.dds', 'mods/test.jc2mod.json', 'sky.dds'];
  assert.deepEqual([...plan(files).keys()], ['jc2test.asi', 'jc2test.ini',
    'AssetComposition\\mods\\jc2.test\\a.dds', 'AssetComposition\\mods\\test.jc2mod.json', 'dropzone\\sky.dds']);
});

test('a unified archive exposes only the manual payload to the JC2 router', () => {
  const groups = plan([
    'Wingsuit.asi', 'JC2Wingsuit.ini', 'AssetComposition/mods/wingsuit.jc2mod.json',
    'fomod/Options/1.ini', 'fomod/ModuleConfig.xml', 'fomod/info.xml', 'fomod/cover.png',
  ]);
  assert.deepEqual([...groups.keys()], [
    'wingsuit.asi', 'jc2wingsuit.ini', 'AssetComposition\\mods\\wingsuit.jc2mod.json',
  ]);
});

test('unsafe paths and stock archive overwrites stop installation', () => {
  for (const file of ['../a.dds', 'C:\\x.asi', '/a.dds', 'NUL.ini', 'dir./a.bin',
    'x:foo.bin', 'archives_win32/pc0.arc', 'DLC/pc_00.tab', 'x_half.tab']) {
    assert.throws(() => plan(['good.dds', file]));
  }
  assert.throws(() => plan(['readme.txt', 'JustCause2.exe']));
});

test('variant choice applies to the entire matching pair', async () => {
  const files = ['A/x_test.arc', 'B/x_test.arc', 'B/x_test.tab', 'A/x_test.tab'];
  let calls = 0;
  const { instructions } = await install(plan(files), units => { calls++; return [units[1]]; });
  assert.equal(calls, 1);
  assert.deepEqual(instructions.filter(i => i.type === 'copy').map(i => i.source), files.slice(1, 3));
  assert.equal(instructions[0].destination, 'archives_win32\\x_test.arc');
});

test('framework owns the shared marker, disabled manifests require consent', async () => {
  assert.equal((await install(plan(['AssetComposition.asi']))).instructions.length, 1);
  const { instructions } = await install(plan(['AssetComposition.asi', marker]));
  assert.equal(instructions[1].destination, marker);
  assert.equal(instructions[1].type, 'copy');
  for (const enabled of [true, false]) {
    const result = await install(plan([marker, 'a.jc2mod.json.disabled']), null, () => enabled);
    assert.equal(result.instructions.length, 1);
    assert.equal(result.instructions[0].destination.endsWith('.disabled'), !enabled);
  }
});

test('nested Vortex folder markers are ignored while duplicate PDA files are reported', async t => {
  const root = await fixture(t);
  const folder = path.join(root, 'dropzone', 'MapTools');
  const gui = path.join(folder, 'gui');
  await fs.mkdir(gui, { recursive: true });
  for (const dir of [folder, gui]) await fs.writeFile(path.join(dir, '__folder_managed_by_vortex'), '');
  await fs.writeFile(path.join(gui, 'pda.blz'), '');
  const first = await scan(root);
  assert.doesNotMatch(first.report, /Duplicate override|__folder_managed_by_vortex/);
  assert.match(first.report, /1 loose assets/);
  await fs.writeFile(path.join(root, 'dropzone', 'PDA.blz'), '');
  assert.match((await scan(root)).report, /Duplicate override: .*pda\.blz.*pda\.blz/i);
});

const frontendEdit = {
  asset: 'gui/frontend.blz', schema: 'jc2.frontend.controls/1',
  operations: [{ op: 'set-label', action: 'GUI_PDA', label: 'PDA' }],
};

test('loose installation keeps BLZ payloads under the mod ID and INIs at the game root', () => {
  const file = 'a'.repeat(64) + '.bin';
  const base = 'AssetComposition/mods/jc2.map/';
  assert.ok(plan(['PanauMapTools/settlements.csv']).has('PanauMapTools\\settlements.csv'));
  assert.deepEqual([...plan(['JC2PanauMapTools.ini', 'JC2BlackMarketWeaponIcons.ini', base + file, base + 'other.bin']).keys()],
    ['jc2panaumaptools.ini', 'jc2blackmarketweaponicons.ini', 'AssetComposition\\mods\\jc2.map\\' + file,
      'AssetComposition\\mods\\jc2.map\\other.bin']);
});

test('scan selects the installed BLZ variant by sorted flags, dependencies and numeric choices', async t => {
  const root = await fixture(t);
  const mods = path.join(root, 'AssetComposition', 'mods');
  const dir = path.join(mods, 'jc2.map');
  await fs.mkdir(dir, { recursive: true });
  await fs.mkdir(path.join(root, 'dropzone'));
  await fs.writeFile(path.join(root, 'dropzone', 'pda.blz'), '');
  const payload = patch.hash(Buffer.from('payload'));
  const binary = path.join(dir, payload + '.bin');
  await fs.writeFile(binary, 'payload');
  const edit = { asset: 'pda.blz', schema: 'jc2.blz/1', operations: [
    { op: 'replace-block', member: 'pda.agui', expect_sha256: 'b'.repeat(64), payload_sha256: payload },
  ] };
  const file = path.join(mods, 'test.jc2mod.json');
  const mod = {
    id: 'jc2.map', version: 1,
    settings: { file: 'JC2PanauMapTools', section: 'Map',
      flags: { InvertWheel: false, CloserZoom: true, EdgePan: true, FogOfWar: true },
      choices: { ZoomSensitivity: [200, 25, 50, 100, 400] }, requires: { FogOfWar: 'CloserZoom' } },
    contributions: { '11100': [frontendEdit], '01014': [frontendEdit], '11114': [edit] },
  };
  await fs.writeFile(file, JSON.stringify(mod));
  assert.doesNotMatch((await scan(root)).report, /Overrides composition|test\.jc2mod/);
  const ini = path.join(root, 'JC2PanauMapTools.ini');
  await fs.writeFile(ini, '[map]\nCloserZoom=0\nFogOfWar=0\nInvertWheel=1\nzoomsensitivity=400\n');
  assert.doesNotMatch((await scan(root)).report, /Overrides composition|test\.jc2mod/);
  await fs.writeFile(ini, '[map]\nCloserZoom=0\nFogOfWar=1\nInvertWheel=1\nzoomsensitivity=400\n');
  const selected = (await scan(root)).report;
  assert.doesNotMatch(selected, /test\.jc2mod/);
  assert.match(selected, /Overrides composition: dropzone\\pda\.blz/);
  const profile = path.join(root, 'AssetComposition/config/profile-one');
  await fs.mkdir(profile, { recursive: true });
  await fs.writeFile(path.join(root, 'AssetComposition/profile.txt'), 'profile-one\n');
  await fs.writeFile(path.join(profile, 'jc2.map.ini'), '[Map]\nCloserZoom=0\nFogOfWar=0\nInvertWheel=1\nZoomSensitivity=400\n');
  assert.doesNotMatch((await scan(root)).report, /Overrides composition|test\.jc2mod/);
  edit.operations[0].op = 'patch-block';
  await fs.writeFile(path.join(root, 'AssetComposition/profile.txt'), 'profile-two\n');
  await fs.writeFile(file, JSON.stringify(mod));
  assert.match((await scan(root)).report, /Overrides composition: dropzone\\pda\.blz/);
  delete mod.settings.choices;
  delete mod.settings.requires;
  mod.contributions = { '0111': [edit] };
  await fs.writeFile(file, JSON.stringify(mod));
  assert.match((await scan(root)).report, /Overrides composition: dropzone\\pda\.blz/);
  Object.assign(mod.settings.flags, { A: false, B: false, C: true, D: true, E: true });
  mod.settings.requires = { B: 'A', C: 'B' };
  mod.settings.choices = { First: Array.from({ length: 12 }, (_, i) => i),
    ZoomSensitivity: [...Array.from({ length: 10 }, (_, i) => i), 400] };
  mod.contributions = { '1110111110010': [edit] };
  await fs.writeFile(file, ' '.repeat(65537) + JSON.stringify(mod));
  assert.match((await scan(root)).report, /Overrides composition: dropzone\\pda\.blz/);
});

test('reports manual collisions, missing dependencies, duplicate IDs and shadowed edits', async t => {
  const dir = await fixture(t);
  for (const folder of ['dropzone/ui', 'dropzone/AssetComposition-generated', 'AssetComposition/mods']) {
    await fs.mkdir(path.join(dir, folder), { recursive: true });
  }
  for (const file of ['ui/FrontEnd.blz', 'frontend.blz', 'AssetComposition-generated/frontend.blz']) {
    await fs.writeFile(path.join(dir, 'dropzone', file), '');
  }
  for (const name of ['one', 'two']) {
    await fs.writeFile(path.join(dir, 'AssetComposition/mods', name + '.jc2mod.json'),
      JSON.stringify({ id: 'test.mod', version: 1, contributions: [frontendEdit] }));
  }
  const { report } = await scan(dir);
  for (const term of ['Duplicate override', 'Duplicate ID', 'Install Asset Composition', 'Win32 ASI', 'Overrides composition']) {
    assert.ok(report.includes(term));
  }
  assert.doesNotMatch(report, /generated/);
  await assert.rejects(patch.prepare(dir, false));
  assert.deepEqual(await fs.readFile(path.join(dir, 'JustCause2.exe'), 'utf8'), 'unknown');
});

test('compatible loose asset recipes only suppress exact matching overrides', async t => {
  const root = await fixture(t);
  const mods = path.join(root, 'AssetComposition', 'mods');
  const folder = path.join(mods, 'test.loose');
  await fs.mkdir(folder, { recursive: true });
  await fs.mkdir(path.join(root, 'dropzone'));
  await fs.writeFile(path.join(root, 'AssetComposition.asi'), '');
  await fs.writeFile(path.join(root, 'AssetComposition', 'compose.enabled'), '');
  const descriptor = path.join(mods, 'jc2.asset-composition.jc2settings.json');
  await fs.writeFile(descriptor, JSON.stringify({ assetComposition: { 'jc2.asset-delta/1': { loose: true } } }));
  const payload = patch.hash(Buffer.from('test patch'));
  await fs.writeFile(path.join(folder, payload + '.bin'), 'test patch');
  const original = Buffer.from('known override');
  const file = path.join(root, 'dropzone', 'heatspawn.bin');
  await fs.writeFile(file, original);
  await fs.writeFile(path.join(mods, 'test.jc2mod.json'), JSON.stringify({
    id: 'test.loose', version: 1, contributions: [{
      asset: 'heatspawn.bin', schema: 'jc2.asset-delta/1', operations: [{
        op: 'patch-asset', sources: [{ hash: 1 }], expect_sha256: 'b'.repeat(64),
        payload_sha256: payload, loose: [{ expect_sha256: patch.hash(original),
          replace: [{ before: '6b6e6f776e', after: '6e6577' }] }]
      }]
    }]
  }));
  assert.doesNotMatch((await scan(root)).report, /Overrides composition/);
  await fs.writeFile(descriptor, JSON.stringify({ modVersion: '99.0.0' }));
  assert.match((await scan(root)).report, /Overrides composition/);
  await fs.writeFile(descriptor, JSON.stringify({ assetComposition: { 'jc2.asset-delta/1': { loose: true } } }));
  await fs.writeFile(file, 'unknown override');
  assert.match((await scan(root)).report, /Overrides composition/);
});

test('mip rebuild recipes accept any loose texture when Asset Composition declares dds-mips', async t => {
  const root = await fixture(t);
  const mods = path.join(root, 'AssetComposition', 'mods');
  await fs.mkdir(mods, { recursive: true });
  await fs.mkdir(path.join(root, 'dropzone'));
  await fs.writeFile(path.join(root, 'AssetComposition.asi'), '');
  await fs.writeFile(path.join(root, 'AssetComposition', 'compose.enabled'), '');
  const descriptor = path.join(mods, 'jc2.asset-composition.jc2settings.json');
  const delta = { loose: true, looseOperations: { 'dds-mips': { extensions: ['.dds'], integers: { fade_tiles: [0, 64] } } } };
  await fs.writeFile(descriptor, JSON.stringify({ assetComposition: { 'jc2.asset-delta/1': delta } }));
  await fs.writeFile(path.join(root, 'dropzone', 'base_atlas_dif.dds'), 'any texture');
  const manifest = (id, loose) => fs.writeFile(path.join(mods, id + '.jc2mod.json'), JSON.stringify({
    id, version: 1, contributions: [{
      asset: 'base_atlas_dif.dds', schema: 'jc2.asset-delta/1', operations: [{
        op: 'patch-asset', sources: [{ hash: 1 }], expect_sha256: 'b'.repeat(64),
        payload_sha256: 'c'.repeat(64), loose,
      }],
    }],
  }));
  await manifest('test.one', [{ rebuild: 'dds-mips', fade_tiles: 4 }]);
  let { report } = await scan(root);
  assert.doesNotMatch(report, /Overrides composition|Unsupported executable\./);
  await manifest('test.two', [{ rebuild: 'dds-mips' }]);
  assert.doesNotMatch((await scan(root)).report, /Overrides composition/);
  await manifest('test.three', [{ expect_sha256: patch.hash(Buffer.from('any texture')), replace: [] }]);
  assert.doesNotMatch((await scan(root)).report, /Overrides composition/);
  await manifest('test.three', [{ expect_sha256: 'd'.repeat(64), replace: [] }]);
  assert.match((await scan(root)).report, /Overrides composition: dropzone\\base_atlas_dif\.dds/);
  await fs.rm(path.join(mods, 'test.three.jc2mod.json'));
  delete delta.looseOperations;
  await fs.writeFile(descriptor, JSON.stringify({ assetComposition: { 'jc2.asset-delta/1': delta } }));
  ({ report } = await scan(root));
  assert.match(report, /Overrides composition: dropzone\\base_atlas_dif\.dds/);
});

test('direct operations follow the installed framework capabilities', async t => {
  const root = await fixture(t);
  const ac = path.join(root, 'AssetComposition');
  const mods = path.join(ac, 'mods');
  const dropzone = path.join(root, 'dropzone');
  await fs.mkdir(mods, { recursive: true });
  await fs.mkdir(dropzone);
  await fs.writeFile(path.join(root, 'AssetComposition.asi'), '');
  await fs.writeFile(path.join(ac, 'compose.enabled'), '');
  const descriptor = (looseOperations, loose = true) =>
    fs.writeFile(path.join(mods, 'jc2.asset-composition.jc2settings.json'), JSON.stringify({
      assetComposition: { 'jc2.asset-delta/1': { loose, looseOperations } },
    }));
  const texture = 'base_atlas_dif.dds';
  await fs.writeFile(path.join(dropzone, texture), 'loose texture');
  const manifest = (id, extra = {}) => fs.writeFile(path.join(mods, id + '.jc2mod.json'), JSON.stringify({
    id, version: 1, contributions: [{
      asset: texture, schema: 'jc2.asset-delta/1', operations: [{
        op: 'dds-mips', sources: [{ hash: 107835501 }], expect_sha256: 'd'.repeat(64), fade_tiles: 4, ...extra,
      }],
    }],
  }));
  await manifest('test.direct');
  const rules = { 'dds-mips': { extensions: ['.dds'], integers: { fade_tiles: [0, 64] } } };
  await descriptor({});
  assert.match((await scan(root)).report, /Overrides composition/);
  await descriptor(rules, false);
  assert.match((await scan(root)).report, /Overrides composition/);
  await descriptor({ 'test-rebuild': { extensions: ['.bin'] } });
  await manifest('test.direct', { op: 'test-rebuild', level: 3 });
  assert.match((await scan(root)).report, /Overrides composition/);
  await descriptor({ 'test-rebuild': { extensions: ['.dds'], integers: { level: [1, 3] } } });
  assert.doesNotMatch((await scan(root)).report, /Overrides composition/);
  await manifest('test.direct', { op: 'test-rebuild', level: 4 });
  assert.match((await scan(root)).report, /Overrides composition/);
  await manifest('test.direct');
  await descriptor(rules);
  assert.doesNotMatch((await scan(root)).report, /Overrides composition/);
  await manifest('test.direct', { fade_tiles: 65 });
  assert.match((await scan(root)).report, /Overrides composition/);
  await manifest('test.direct', { fade_tiles: 0 });
  await manifest('test.other', { op: 'patch-asset', payload_sha256: 'b'.repeat(64) });
  assert.match((await scan(root)).report, /Overrides composition/);
  await fs.rm(path.join(mods, 'test.other.jc2mod.json'));
  await fs.mkdir(path.join(dropzone, 'other'));
  await fs.writeFile(path.join(dropzone, 'other', texture), 'duplicate');
  const { report } = await scan(root);
  assert.match(report, /Duplicate override/);
  assert.match(report, /Overrides composition/);
});

test('manifests with large or unusual composition data scan without manifest errors', async t => {
  const root = await fixture(t);
  const mods = path.join(root, 'AssetComposition', 'mods');
  await fs.mkdir(mods, { recursive: true });
  await fs.mkdir(path.join(root, 'dropzone'));
  await fs.writeFile(path.join(root, 'AssetComposition.asi'), '');
  await fs.writeFile(path.join(root, 'AssetComposition', 'compose.enabled'), '');
  await fs.writeFile(path.join(mods, 'jc2.asset-composition.jc2settings.json'),
    JSON.stringify({ assetComposition: { 'jc2.asset-delta/1': { loose: true } } }));
  const original = Buffer.from('known override');
  await fs.writeFile(path.join(root, 'dropzone', 'heatspawn.bin'), original);
  const variants = Array.from({ length: 50 }, (_, i) => ({
    expect_sha256: patch.hash(Buffer.from('variant ' + i)),
    replace: Array.from({ length: 100 }, (_, j) => ({ before: (j + 256).toString(16), after: 'ab'.repeat(j + 1) })),
  }));
  variants.push({ expect_sha256: patch.hash(original), replace: [{ before: '6b6e6f776e', after: 'ab'.repeat(1 << 20) }] });
  await fs.writeFile(path.join(mods, 'large.jc2mod.json'), JSON.stringify({
    id: 'test.large', version: 1, contributions: [{
      asset: 'heatspawn.bin', schema: 'jc2.asset-delta/1', operations: [{
        op: 'patch-asset', sources: Array.from({ length: 40 }, (_, i) => ({ hash: i + 1 })),
        expect_sha256: 'b'.repeat(64), payload_sha256: 'c'.repeat(64), loose: variants,
      }],
    }],
  }));
  await fs.writeFile(path.join(mods, 'unusual.jc2mod.json'), JSON.stringify({
    id: 'Test Unusual', version: 2, future: { field: true }, contributions: [
      { asset: 'ui/Custom.BLZ', schema: 'jc2.future/9', operations: [{ op: 'unknown', member: '\u00e9' }] },
      { asset: 42 }, null, { schema: 'jc2.asset-delta/1', operations: 'odd' },
      { asset: 'heatspawn.bin', schema: 'jc2.asset-delta/1', operations: [{ loose: [{ expect_sha256: 7 }, null] }] },
    ],
  }));
  await fs.writeFile(path.join(mods, 'settings.jc2mod.json'), JSON.stringify({
    id: 'test.settings', version: 1, settings: { file: '../escape', section: 7 }, contributions: { 1: [frontendEdit] },
  }));
  await fs.writeFile(path.join(mods, 'broken.jc2mod.json'), '{ not json');
  const { report } = await scan(root);
  assert.doesNotMatch(report, /large|unusual|settings\.jc2mod|broken|Invalid/);
  assert.match(report, /Overrides composition: dropzone\\heatspawn\.bin/);
  await fs.rm(path.join(mods, 'unusual.jc2mod.json'));
  assert.doesNotMatch((await scan(root)).report, /Overrides composition/);
});

test('archive checks detect shared entries, incomplete pairs and bad offsets', async t => {
  const dir = await fixture(t);
  const folder = path.join(dir, 'archives_win32');
  await fs.mkdir(folder);
  const table = Buffer.alloc(16);
  table.writeUInt32LE(0x800);
  table.writeUInt32LE(123, 4);
  table.writeUInt32LE(1, 12);
  for (const name of ['x_a', 'x_b', 'x_c', 'x_d']) {
    await fs.writeFile(path.join(folder, name + '.tab'), table);
    if (name !== 'x_d') await fs.writeFile(path.join(folder, name + '.arc'), name === 'x_c' ? '' : 'a');
  }
  const large = Buffer.alloc(4 + 12 * 1400000);
  large.writeUInt32LE(0x800);
  large.writeUInt32LE(2, large.length - 4);
  await fs.writeFile(path.join(folder, 'x_large.tab'), large);
  await fs.writeFile(path.join(folder, 'x_large.arc'), 'a');
  const { report } = await scan(dir);
  assert.match(report, /exceeds file size: x_large/);
  assert.match(report, /Shared archive entries \(1\)/);
  assert.match(report, /exceeds file size: x_c/);
  assert.match(report, /Missing archive partner for x_d/);
  assert.throws(() => plan(['a/x_a.arc', 'b/x_a.tab']));
});

test('PE parser rejects truncated, non-Windows and non-x86 files', () => {
  assert.equal(headers(Buffer.alloc(3)), undefined);
  const data = Buffer.alloc(256);
  assert.equal(headers(data), undefined);
  data.writeUInt16LE(0x5a4d);
  data.writeUInt32LE(240, 60);
  assert.equal(headers(data), undefined);
  data.writeUInt32LE(64, 60);
  data.writeUInt32LE(0x4550, 64);
  data.writeUInt16LE(0x8664, 68);
  assert.throws(() => enable(data));
});

test('Steam executable round trip and backup protection', { skip: !process.env.JC2_STOCK }, async t => {
  const dir = await fixture(t);
  const exe = path.join(dir, 'JustCause2.exe');
  await fs.copyFile(process.env.JC2_STOCK, exe);
  const stock = await patch.inspect(dir);
  assert.equal(stock.patch, 'Available');
  const staged = await patch.prepare(dir, stock.digest);
  assert.deepEqual(await patch.inspect(dir), stock);
  await fs.copyFile(exe, exe + '.Backup');
  await fs.writeFile(exe, staged);
  const patched = await patch.inspect(dir);
  assert.ok(['c97a90372d62a2e099fff0ea9e852308cffc4f4b26bc62b252d9faefbebaf0e5',
    '205806a00d6ef79cc7542cfdc3a48b14a45f7c3d225c55ce158b927952ff3cb4'].includes(patched.digest));
  assert.equal(patched.patch, 'Patched (restorable)');
  await assert.rejects(patch.prepare(dir, patched.digest));
  await patch.restoreLegacy(dir, patched.digest);
  assert.deepEqual(await patch.inspect(dir), stock);
});

test('patch follows relocated PE headers and only updates flags and checksum', { skip: !process.env.JC2_STOCK }, async () => {
  const data = await fs.readFile(process.env.JC2_STOCK);
  const pe = data.readUInt32LE(60);
  const end = data.readUInt32LE(pe + 24 + 60);
  data.copyWithin(pe - 4, pe, end);
  data.writeUInt32LE(pe - 4, 60);
  const info = headers(data);
  assert.equal(info.flags, pe - 4 + 22);
  const result = enable(data);
  assert.ok(headers(result).enabled);
  result.writeUInt16LE(data.readUInt16LE(info.flags), info.flags);
  result.writeUInt32LE(data.readUInt32LE(info.checksum), info.checksum);
  assert.ok(data.equals(result));
  assert.equal(headers(data.subarray(0, end)), undefined);
});

test('different JC2 build requires the reviewed hash and a matching backup', { skip: !process.env.JC2_STOCK }, async t => {
  const dir = await fixture(t);
  const exe = path.join(dir, 'JustCause2.exe');
  const data = await fs.readFile(process.env.JC2_STOCK);
  const variant = Buffer.concat([data, Buffer.from([0xab])]);
  await fs.writeFile(exe, variant);
  const before = await patch.inspect(dir);
  assert.equal(before.build, undefined);
  assert.equal(before.patch, 'Available');
  await assert.rejects(patch.prepare(dir, patch.hash(data)));
  await fs.writeFile(exe + '.Backup', variant);
  await fs.writeFile(exe, await patch.prepare(dir, before.digest));
  const after = await patch.inspect(dir);
  assert.equal(after.patch, 'Patched (restorable)');
  await fs.writeFile(exe + '.Backup', data);
  assert.equal((await patch.inspect(dir)).patch, 'Already enabled');
  await assert.rejects(patch.restoreLegacy(dir, after.digest));
  await fs.writeFile(exe + '.Backup', variant);
  await patch.restoreLegacy(dir, after.digest);
  assert.ok(variant.equals(await fs.readFile(exe)));
});

test('Vortex registration, installer, deployment and optional dependency flow', async t => {
  const dir = await fixture(t);
  let game, installer, action, lastLaunch, sheet, opened, buttons, extract, pluginReducer;
  const packages = require('./packages.json');
  const record = { state: 'finished', localPath: packages.loader.name, game: ['justcause2'] };
  const mods = {};
  const profile = { id: 'profile', gameId: 'justcause2', modState: {} };
  const state = { session: { plugins: { pluginList: {} } },
    persistent: { downloads: { files: { downloaded: record } }, mods: { justcause2: mods } } };
  const events = {}, checks = {}, hooks = {};
  const staging = path.join(dir, 'stage');
  await fs.mkdir(staging);
  const exe = path.join(dir, 'JustCause2.exe');
  const dll = path.join(dir, 'dinput8.dll');
  const backup = exe + '.vortex_backup';
  let choice = 'Close', existing = false, triggered = 0;
  let confirmDXVK = false, both = false, downloads = 0, deployments = 0;
  async function deploy() {
    await hooks['will-deploy'](profile.id);
    for (const mod of Object.values(mods)) {
      if (!profile.modState[mod.id]?.enabled) continue;
      const target = mod.attributes.jc2Setup === 'patch' ? exe : dll;
      if (target === exe && !(await fs.stat(backup).catch(() => false))) await fs.rename(exe, backup);
      await fs.copyFile(path.join(staging, mod.id, path.basename(target)), target);
    }
    await hooks['did-deploy'](profile.id);
  }
  const api = {
    getState: () => state,
    onAsync: (name, f) => hooks[name] = f,
    store: { dispatch: action => {
      if (typeof action === 'function') action();
      else state.session.plugins = pluginReducer.reducers[action.type](state.session.plugins, action.payload);
    } },
    setStylesheet: (_, file) => sheet = file,
    events: { on: (event, f) => events[event] = f, emit: (name, ...args) => {
      const done = args.at(-1);
      if (name === 'trigger-test-run') {
        assert.equal(args[0], 'jc2-setup-check');
        triggered++;
      } else if (name === 'start-download') {
        const [urls, info, file, callback, mode, options] = args;
        downloads++;
        const pkg = file === packages.cudavk.name ? packages.cudavk :
          choice === 'Create DXVK Mod' ? packages.dxvk : packages.loader;
        assert.deepEqual(urls, [pkg.url]);
        assert.equal(info.game, game.id);
        assert.equal(file, pkg.name);
        assert.equal(mode, 'never');
        assert.equal(options.allowInstall, false);
        const downloadId = pkg === packages.cudavk ? 'cudaZip' : pkg === packages.dxvk ? 'dxvkRaw' : 'downloaded';
        if (existing) callback({ name: 'AlreadyDownloaded', downloadId });
        else callback(null, downloadId);
      } else if (name === 'start-install-download') {
        if (args[0] === 'cudaZip') {
          assert.deepEqual(args[1], { allowAutoEnable: false, profileId: profile.id });
          const target = path.join(staging, 'cuda');
          mods.cuda = { id: 'cuda', installationPath: 'cuda', attributes: {}, archiveId: args[0] };
          fs.mkdir(target, { recursive: true }).then(() => {
            require('node:child_process').execFileSync('tar', ['-xf', path.join(dir, packages.cudavk.name),
              '-C', target, ...Object.keys(packages.cudavk.files)]);
          }).then(() => done(null, 'cuda'), done);
          return true;
        }
        assert.equal(args[0], 'downloaded');
        mods.loader = { id: 'loader', installationPath: 'loader', attributes: {}, archiveId: args[0] };
        fs.mkdir(path.join(staging, 'loader')).then(() =>
          fs.copyFile(process.env.JC2_DLL, path.join(staging, 'loader/dinput8.dll'))).then(() => done(null, 'loader'), done);
      } else if (name === 'import-downloads') {
        const [[archive], callback, silent] = args;
        assert.equal(silent, true);
        const localPath = path.basename(archive);
        fs.copyFile(archive, path.join(dir, localPath)).then(() => {
          state.persistent.downloads.files.dxvkZip = { state: 'finished', localPath, game: [game.id] };
          callback(['dxvkZip']);
        }, () => callback([]));
      } else if (name === 'remove-download') {
        assert.equal(args[0], 'dxvkRaw');
        fs.unlink(path.join(dir, packages.dxvk.name)).then(() => {
          delete state.persistent.downloads.files.dxvkRaw;
          done(null);
        }, done);
      } else if (name === 'create-mod') {
        mods[args[1].id] = args[1];
        done(null);
      } else {
        assert.equal(name, 'deploy-mods');
        deployments++;
        deploy().then(() => done(null), done);
      }
      return true;
    } },
    showDialog: async (_, title, body, actions) => {
      buttons = actions.map(a => a.label);
      assert.ok(buttons.includes(choice));
      if (title === 'Create DXVK Mod') {
        assert.match(body.text, /disabled mod/);
        if (!confirmDXVK) return { action: 'Cancel' };
        if (both) {
          assert.ok(buttons.includes('Create Both Mods'));
          assert.match(body.text, /Bug Fixes.*decals/);
          assert.match(body.text, /experimental.*AMD and Intel/);
          return { action: 'Create Both Mods' };
        }
      }
      return { action: choice };
    },
    showErrorNotification: (_, err) => { throw err; },
  };
  const mock = {
    log() {}, selectors: { activeGameId: () => game.id, discoveryByGame: () => ({ path: dir }),
      installPathForGame: () => staging, activeProfile: () => profile, downloadPathForGame: () => dir,
      profileById: (_, pid) => pid === profile.id ? profile : undefined },
    actions: { addModRule: (gameId, id, rule) => () => {
      assert.equal(gameId, game.id);
      mods[id].rules.push(rule);
    }, setCategory: (gameId, id, value) => () => {
      state.persistent.categories ??= {};
      state.persistent.categories[gameId] ??= {};
      state.persistent.categories[gameId][id] = value;
    }, setModAttribute: (_, id, key, value) => () => mods[id].attributes[key] = value,
      setModArchiveId: (_, id, archiveId) => () => mods[id].archiveId = archiveId,
      setModEnabled: (_, id, enabled) => () => profile.modState[id] = { enabled } },
    util: { DataInvalid: Error, ProcessCanceled: Error, getVortexPath: () => dir,
      SevenZip: class {
        add(archive, files) {
          const sevenZip = process.env.JC2_7Z;
          const args = sevenZip ? ['a', archive, ...files] :
            ['-a', '-cf', archive, '-C', path.dirname(files[0]), ...files.map(file => path.basename(file))];
          require('node:child_process').execFileSync(sevenZip || 'tar', args);
        }
      },
      getManifest: async () => ({ targetPath: dir, files: [{ relPath: 'dropzone/radio.dds', source: 'radio' }] }),
      UserCanceled: class extends Error {}, opn: url => opened = url },
  };
  const Module = require('module');
  const load = Module._load;
  t.mock.method(Module, '_load', function (name, ...args) {
    return name === 'vortex-api' ? mock : load.call(this, name, ...args);
  });
  const base = path.resolve(process.env.JC2_PACKAGE || '.');
  let extractImage;
  require(path.join(base, 'index.js')).default({
    api, registerGame: g => game = g, registerAction: (...args) => {
      if (args[4] === 'Check Setup') action = args[5];
      if (args[4] === 'Last Launch') lastLaunch = args[5];
    },
    registerAttributeExtractor: (priority, f) => {
      if (priority === 200) extractImage = f;
      else extract = f;
    },
    registerReducer: (slice, reducer) => {
      assert.deepEqual(slice, ['session', 'plugins']);
      pluginReducer = reducer;
    },
    registerTest: (key, event, callback) => checks[key] = callback,
    registerInstaller: (...args) => installer = args, once: f => f(),
  });
  assert.equal(game.queryArgs.steam[0].id, '8190');
  assert.equal(typeof lastLaunch, 'function');
  assert.equal(game.queryArgs.gog[0].id, '1833855510');
  assert.ok(game.queryArgs.registry.some(r => r.id.endsWith('Steam App 8190:InstallLocation')));
  assert.ok(game.queryArgs.registry.some(r => r.id.endsWith('GOG.com\\Games\\1833855510:path')));
  assert.deepEqual(game.requiredFiles, ['JustCause2.exe', 'archives_win32/pc0.tab']);
  assert.equal(game.queryModPath(), '.');
  state.app = { appVersion: '2.12.0' };
  const installInfo = {};
  await hooks['will-install-mod'](game.id, undefined, 'JC2-Wingsuit-1.0.1-preview', installInfo);
  assert.deepEqual(installInfo, {});
  const otherGame = {};
  await hooks['will-install-mod']('other', undefined, 'JC2-Wingsuit-1.0.1-preview', otherGame);
  assert.equal(otherGame.choices, undefined);
  await fs.mkdir(path.join(dir, 'dropzone'), { recursive: true });
  await fs.writeFile(path.join(dir, 'dropzone', 'radio.dds'), '');
  const saved = { type: 'fomod', options: [] };
  const arbitraryInstaller = { choices: saved };
  await hooks['will-install-mod'](game.id, undefined, 'Other-JC2-Mod', arbitraryInstaller);
  assert.equal(arbitraryInstaller.choices, saved);
  assert.equal(state.session.plugins.pluginList['dropzone/radio.dds'].modId, 'radio');
  events['gamemode-activated']('other');
  assert.equal(state.session.plugins.pluginList['dropzone/radio.dds'], undefined);
  await Promise.resolve();
  const categories = state.persistent.categories.justcause2;
  for (const name of ['Vehicles', 'Weapons', 'Models and Textures', 'Gameplay', 'Weather and Lighting']) {
    assert.ok(Object.values(categories).some(c => c.name === name && c.parentCategory === '1'));
  }
  const download = { game: [game.id], localPath: 'Renamed download (2).zip' };
  const folder = path.join(dir, 'wrapper', 'FOMOD');
  await fs.mkdir(folder, { recursive: true });
  await fs.copyFile('gameart.png', path.join(folder, 'Cover.jpg'));
  await fs.writeFile(path.join(folder, 'ModuleConfig.xml'),
    '<config><moduleImage path="fomod\\cover.jpg"/></config>');
  await fs.writeFile(path.join(folder, 'Info.xml'), '<fomod>' + ' '.repeat(200000) + '<Name>Music &amp; Talk</Name>' +
    '<Author>Test</Author><Version>3.5-preview</Version><Description><![CDATA[Music & more]]></Description>' +
    '<Groups><element>Unknown</element><element>Audio</element></Groups></fomod>');
  require('node:child_process').execFileSync('tar', ['-a', '-cf', download.localPath, 'wrapper'], { cwd: dir });
  assert.deepEqual(await extract({ download }), {
    name: 'Music & Talk', customFileName: 'Music & Talk', logicalFileName: 'Music & Talk', author: 'Test', version: '3.5-preview',
    description: 'Music & more', shortDescription: 'Music & more', category: '4', source: 'user-generated',
  });
  const { pictureUrl } = await extractImage({ download });
  assert.deepEqual(await fs.readFile(new URL(pictureUrl)), await fs.readFile('gameart.png'));
  assert.deepEqual(await extractImage({ download, meta: { pictureUrl: 'existing' } }), {});
  assert.deepEqual(await extractImage({ download, meta: { source: 'nexus' } }), {});
  assert.deepEqual(await extract({ download, meta: { source: 'nexus' } }), {});
  assert.deepEqual(await extract({ download: { ...download, game: ['other'] } }), {});
  assert.deepEqual(await extract({ download: { ...download, modInfo: { nexus: { ids: {} } } } }), {});
  await fs.writeFile(path.join(folder, 'Info.xml'), '<fomod><Name>Example</Name>' +
    '<Requires name="Music &amp; Talk" versionMatch="&gt;=3.5.0"/>' +
    '<Requires name="Sky" versionMatch="1.2.0"/></fomod>');
  require('node:child_process').execFileSync('tar', ['-a', '-cf', download.localPath, 'wrapper'], { cwd: dir });
  const metadata = await extract({ download });
  mods.example = { attributes: {}, rules: [] };
  events['did-install-mod']('other', 'download', 'example', metadata);
  assert.deepEqual(mods.example.rules, []);
  assert.deepEqual(mods.example.attributes, {});
  events['did-install-mod'](game.id, 'download', 'example', metadata);
  assert.deepEqual(mods.example.rules, []);
  await hooks['did-deploy'](profile.id);
  assert.deepEqual(mods.example.rules, []);
  profile.modState.example = { enabled: true };
  await hooks['did-purge'](profile.id);
  assert.deepEqual(mods.example.rules, []);
  await hooks['did-deploy'](profile.id);
  events['did-install-mod'](game.id, 'download', 'example', metadata);
  await hooks['did-deploy'](profile.id);
  assert.deepEqual(mods.example.attributes.jc2Requirements, []);
  delete profile.modState.example;
  assert.deepEqual(mods.example.rules, [
    { type: 'requires', reference: { logicalFileName: 'Music & Talk', versionMatch: '>=3.5.0' } },
    { type: 'requires', reference: { logicalFileName: 'Sky', versionMatch: '1.2.0' } },
  ]);
  assert.deepEqual(await extract({ download, meta: { source: 'nexus' } }),
    { jc2Requirements: metadata.jc2Requirements });
  delete mods.example;
  await fs.writeFile(path.join(dir, download.localPath), 'broken archive');
  assert.deepEqual(await extract({ download }), {});
  const refreshed = { 1: { name: 'Just Cause 2' }, 5: { name: 'My Textures' }, 25: { name: 'Performance' } };
  state.persistent.categories.justcause2 = refreshed;
  events['update-categories']('other');
  await Promise.resolve();
  assert.equal(Object.keys(refreshed).length, 3);
  events['update-categories'](game.id);
  await Promise.resolve();
  assert.equal(refreshed[5].name, 'My Textures');
  assert.equal(Object.values(refreshed).filter(c => c.name === 'Performance').length, 1);
  assert.deepEqual(await extract({ download: { game: [game.id], localPath: 'other-1.0.0-FOMOD-preview2.zip' } }), {});
  assert.equal((await installer[2]([], 'other')).supported, false);
  assert.equal((await installer[2]([], 'justcause2')).supported, true);
  for (const config of ['fomod/ModuleConfig.xml', 'Wrapper\\FOMOD\\moduleconfig.XML']) {
    assert.equal((await installer[2]([config, 'Options/1.ini', 'mod.asi'], 'justcause2')).supported, false);
  }
  assert.equal((await installer[3](['mod/test.dds'])).instructions[0].destination, 'dropzone\\test.dds');
  assert.equal(triggered, 6);
  choice = 'Cancel';
  await events['gamemode-activated']('justcause2');
  assert.deepEqual(buttons, ['Cancel', 'Create DXVK Mod', 'Create Both Mods']);
  assert.equal(downloads, 0);
  choice = 'Close';
  await events['gamemode-activated']('justcause2');
  await hooks['did-deploy']('other');
  assert.equal(triggered, 9);
  const frameworkPlugin = path.join(dir, 'AssetComposition.asi');
  const settings = path.join(dir, 'AssetComposition', 'mods', 'custom.jc2settings.json');
  await fs.mkdir(path.dirname(settings), { recursive: true });
  await fs.writeFile(frameworkPlugin, '');
  await fs.writeFile(path.join(dir, 'Survey.ini'), '[Survey]\nEnabled=1');
  await fs.writeFile(settings, JSON.stringify({ version: 1, id: 'custom.survey', section: 'Survey',
    legacy: 'Survey.ini', settings: [{ key: 'Enabled' }] }));
  await hooks['did-deploy'](profile.id);
  const imported = path.join(dir, 'AssetComposition', 'config', profile.id, 'custom.survey.ini');
  assert.equal(await fs.readFile(imported, 'utf8'), '[Survey]\nEnabled=1');
  await fs.unlink(settings);
  await fs.unlink(frameworkPlugin);
  assert.equal(triggered, 10);
  const large = { ...download, state: 'finished', localPath: 'Large installer.zip' };
  await fs.writeFile(path.join(folder, 'ModuleConfig.xml'),
    '<config>' + ' '.repeat(200000) + '<moduleImage path="fomod\\cover.jpg"/><conditionalFileInstalls>' +
    '<pattern/>'.repeat(50000) + '</conditionalFileInstalls></config>');
  require('node:child_process').execFileSync('tar', ['-a', '-cf', large.localPath, 'wrapper'], { cwd: dir });
  assert.deepEqual(await extractImage({ download: large }), { pictureUrl });
  state.persistent.downloads.files.large = large;
  mods.local = { id: 'local', archiveId: 'large', attributes: { source: 'user-generated' } };
  mods.custom = { id: 'custom', archiveId: 'large', attributes: { pictureUrl: 'custom' } };
  mods.nexus = { id: 'nexus', archiveId: 'large', attributes: { source: 'nexus' } };
  await events.startup();
  assert.equal(mods.local.attributes.pictureUrl, pictureUrl);
  assert.equal(mods.custom.attributes.pictureUrl, 'custom');
  assert.equal(mods.nexus.attributes.pictureUrl, undefined);
  delete mods.local;
  delete mods.custom;
  delete mods.nexus;
  delete state.persistent.downloads.files.large;
  const cover = Buffer.alloc(9 * 1024 * 1024, 42);
  await fs.writeFile(path.join(folder, 'Cover.jpg'), cover);
  const big = { ...large, localPath: 'Large cover.zip' };
  require('node:child_process').execFileSync('tar', ['-a', '-cf', big.localPath, 'wrapper'], { cwd: dir });
  const image = await extractImage({ download: big });
  assert.ok(cover.equals(await fs.readFile(new URL(image.pictureUrl))));
  await action();
  assert.ok(!buttons.includes('Find Framework'));
  const manifests = path.join(dir, 'AssetComposition', 'mods');
  await fs.mkdir(manifests, { recursive: true });
  await fs.writeFile(path.join(manifests, 'example.jc2mod.json'), JSON.stringify({
    version: 1, id: 'test.mod', contributions: [frontendEdit],
  }));
  choice = 'Find Framework';
  await action();
  assert.equal(opened, packages.frameworkUrl);
  assert.equal(new URL(opened).hostname, 'www.nexusmods.com');
  choice = 'Install ASI Loader';
  const zip = path.join(dir, record.localPath);
  await fs.writeFile(zip, 'invalid');
  await assert.rejects(action(), /verification failed/);
  assert.deepEqual(mods, {});
  if (process.env.JC2_LOADER && process.env.JC2_DLL && process.env.JC2_STOCK) {
    await fs.copyFile(process.env.JC2_STOCK, exe);
    const stock = await fs.readFile(exe);
    await fs.copyFile(process.env.JC2_LOADER, zip);
    const loaderFix = await checks['justcause2-loader']();
    const patchFix = await checks['justcause2-patch']();
    assert.match(patchFix.description.long, /2 GB to 4 GB/);
    assert.equal(loaderFix.description.short, 'Ultimate ASI Loader missing');
    assert.match(loaderFix.description.long, /run custom code/);
    assert.doesNotMatch(loaderFix.description.long, /dropzone|Wingsuit|Bug Fixes/i);
    existing = true;
    await loaderFix.automaticFix();
    assert.equal(mods.loader.attributes.version, '9.7.4');
    assert.equal(mods.loader.attributes.author, 'ThirteenAG');
    assert.equal(refreshed[mods.loader.attributes.category].name, 'Utilities');
    assert.equal(mods.loader.attributes.modSize, (await fs.stat(dll)).size);
    assert.equal(mods.loader.attributes.description, loaderFix.description.long);
    assert.equal(mods.loader.attributes.source, 'website');
    assert.equal(mods.loader.attributes.url, 'https://github.com/ThirteenAG/Ultimate-ASI-Loader');
    assert.equal(mods.loader.attributes.homepage, mods.loader.attributes.url);
    choice = 'Cancel';
    await patchFix.automaticFix();
    assert.equal(Object.keys(mods).length, 1);
    choice = 'Generate Patch';
    await patchFix.automaticFix();
    assert.equal(Object.keys(mods).length, 2);
    const patchMod = Object.values(mods).find(m => m.attributes.jc2Setup === 'patch');
    assert.equal(patchMod.attributes.category, '25');
    assert.equal(patchMod.attributes.author, require('./info.json').author);
    assert.equal(patchMod.attributes.modSize, stock.length);
    assert.equal(patchMod.attributes.description, patchFix.description.long);
    assert.equal(patchMod.attributes.source, 'user-generated');
    for (const { attributes } of Object.values(mods)) {
      const cover = attributes.jc2Setup === 'patch' ? '4gb-patch-cover.png' : 'ultimate-asi-loader-cover.png';
      assert.deepEqual(await fs.readFile(new URL(attributes.pictureUrl)), await fs.readFile(path.join('artwork', cover)));
      assert.ok(attributes.installTime);
      assert.equal(attributes.name, attributes.customFileName);
      assert.ok(attributes.variant && attributes.version);
    }
    delete patchMod.attributes.category;
    delete patchMod.attributes.source;
    mods.loader.attributes.source = 'unsupported';
    const patchPicture = patchMod.attributes.pictureUrl;
    delete patchMod.attributes.pictureUrl;
    mods.loader.attributes.pictureUrl = 'custom-cover';
    await events.startup();
    assert.equal(patchMod.attributes.pictureUrl, patchPicture);
    assert.equal(mods.loader.attributes.pictureUrl, 'custom-cover');
    events['gamemode-activated'](game.id);
    assert.equal(patchMod.attributes.category, undefined);
    assert.equal(patchMod.attributes.source, undefined);
    assert.equal(mods.loader.attributes.source, 'unsupported');
    assert.equal((await patch.inspect(dir)).patch, 'Enabled via Vortex');
    const output = await fs.readFile(exe);
    assert.ok(output.equals(enable(stock)));
    assert.ok((await fs.readFile(backup)).equals(stock));
    await assert.rejects(patch.restoreLegacy(dir, patch.hash(output)));
    await fs.unlink(dll);
    await fs.rename(backup, exe);
    await hooks['did-purge'](profile.id);
    assert.ok(stock.equals(await fs.readFile(exe)));
    assert.equal(await checks['justcause2-patch'](), undefined);
    assert.equal(await checks['justcause2-loader'](), undefined);
    await deploy();
    assert.ok(output.equals(await fs.readFile(exe)));
    assert.equal(patch.hash(await fs.readFile(dll)), packages.loader.dllSha256);
    await fs.writeFile(exe, 'changed build');
    await assert.rejects(deploy(), /changed/);
    assert.equal(await fs.readFile(exe, 'utf8'), 'changed build');
  }
  assert.equal(checks['justcause2-dxvk'], undefined);
  const before = { downloads, deployments };
  const wrapper = path.join(dir, 'dxgi.dll');
  await fs.writeFile(wrapper, 'custom wrapper');
  choice = 'Close';
  await action();
  assert.ok(!buttons.includes('Create DXVK Mod'));
  await fs.unlink(wrapper);
  choice = 'Create DXVK Mod';
  await action();
  assert.equal(downloads, before.downloads);
  confirmDXVK = true;
  const dxvkSource = { ...record, localPath: packages.dxvk.name };
  state.persistent.downloads.files.dxvkRaw = dxvkSource;
  const dxvkArchive = path.join(dir, dxvkSource.localPath);
  await fs.writeFile(dxvkArchive, 'invalid');
  await assert.rejects(action(), /verification failed/);
  const dxvkId = 'jc2-dxvk-' + packages.dxvk.version;
  assert.equal(mods[dxvkId], undefined);
  if (process.env.JC2_DXVK) {
    await fs.copyFile(process.env.JC2_DXVK, dxvkArchive);
    dxvkSource.modInfo = { jc2SetupSource: 'dxvk' };
    const cudaZip = path.join(dir, packages.cudavk.name);
    state.persistent.downloads.files.cudaZip = { ...record, localPath: packages.cudavk.name };
    if (process.env.JC2_CUDAVK) {
      await fs.copyFile(process.env.JC2_CUDAVK, cudaZip);
      both = true;
    }
    await action();
    if (both) {
      const cuda = mods.cuda.attributes;
      assert.equal(cuda.jc2Setup, 'cudavk');
      assert.equal(cuda.name, 'CUDAVK');
      assert.equal(cuda.author, 'Neonalig');
      assert.equal(cuda.version, packages.cudavk.version);
      assert.equal(cuda.category, '25');
      assert.equal(cuda.source, 'website');
      assert.ok(cuda.modSize > 0);
      assert.match(cuda.description, /AMD and Intel/);
      assert.match(cuda.description, /GPU, driver version and results/);
      assert.match(cuda.pictureUrl, /^file:/);
      assert.ok((await fs.stat(new URL(cuda.pictureUrl))).size > 0);
      delete cuda.pictureUrl;
      await events.startup();
      assert.match(cuda.pictureUrl, /^file:/);
      assert.equal(profile.modState.cuda.enabled, false);
      choice = 'Close';
      await action();
      assert.ok(!buttons.includes('Install CUDAVK'));
      delete mods.cuda;
      both = false;
    }
    const dxvk = mods[dxvkId];
    assert.equal(dxvk.archiveId, 'dxvkZip');
    await assert.rejects(fs.stat(dxvkArchive), { code: 'ENOENT' });
    const download = state.persistent.downloads.files.dxvkZip;
    const zipMetadata = await extract({ download });
    assert.equal(zipMetadata.name, 'DXVK');
    assert.equal(zipMetadata.author, 'doitsujin');
    assert.equal(zipMetadata.version, packages.dxvk.version);
    assert.equal(zipMetadata.jc2Setup, 'dxvk');
    assert.match(zipMetadata.description, /Bug Fixes.*decals/);
    assert.equal((await extractImage({ download })).pictureUrl, dxvk.attributes.pictureUrl);
    assert.equal(dxvk.attributes.jc2Setup, 'dxvk');
    assert.equal(dxvk.attributes.category, '25');
    assert.equal(dxvk.attributes.version, packages.dxvk.version);
    const currentCover = dxvk.attributes.pictureUrl;
    assert.ok(currentCover);
    dxvk.attributes.pictureUrl = new URL(
      '32e9190076e4985b7c5f2a6cdbba870f3663bb822e2d1fb4d298123b70e97acb.png', currentCover).href;
    await events.startup();
    assert.equal(dxvk.attributes.pictureUrl, currentCover);
    dxvk.attributes.pictureUrl = 'custom-cover';
    await events.startup();
    assert.equal(dxvk.attributes.pictureUrl, 'custom-cover');
    assert.equal(profile.modState[dxvkId].enabled, false);
    assert.equal(deployments, before.deployments);
    choice = 'Close';
    await action();
    assert.ok(!buttons.includes('Create DXVK Mod'));
    const source = path.join(staging, dxvk.installationPath);
    assert.deepEqual((await fs.readdir(source)).sort(), Object.keys(packages.dxvk.files).sort());
    for (const [file, hash] of Object.entries(packages.dxvk.files)) {
      assert.equal(patch.hash(await fs.readFile(path.join(source, file))), hash);
      await assert.rejects(fs.stat(path.join(dir, file)), { code: 'ENOENT' });
    }
    assert.ok(buttons.includes('Install CUDAVK'));
    choice = 'Install CUDAVK';
    await fs.writeFile(cudaZip, 'invalid');
    await assert.rejects(action(), /verification failed/);
    assert.equal(mods.cuda, undefined);
    if (process.env.JC2_CUDAVK) {
      await fs.copyFile(process.env.JC2_CUDAVK, cudaZip);
      await action();
      assert.equal(mods.cuda.attributes.jc2Setup, 'cudavk');
      assert.equal(profile.modState.cuda.enabled, false);
      assert.equal(profile.modState[dxvkId].enabled, false);
      assert.equal(deployments, before.deployments);
      mods.cuda.attributes = await extract({ download: state.persistent.downloads.files.cudaZip });
      choice = 'Close';
      await action();
      assert.ok(!buttons.includes('Install CUDAVK'));
      delete mods.cuda;
    }
    choice = 'Close';
    delete mods[dxvkId];
    for (const file of Object.keys(packages.dxvk.files))
      await fs.copyFile(path.join(source, file), path.join(dir, file));
    await action();
    assert.ok(buttons.includes('Install CUDAVK'));
    await fs.writeFile(wrapper, 'different wrapper');
    await action();
    assert.ok(!buttons.includes('Install CUDAVK'));
    for (const file of Object.keys(packages.dxvk.files)) await fs.unlink(path.join(dir, file));
    mods[dxvkId] = dxvk;
    delete dxvk.archiveId;
    delete state.persistent.downloads.files.dxvkZip;
    await fs.unlink(path.join(dir, download.localPath));
    profile.modState[dxvkId] = { enabled: true };
    choice = 'Package DXVK Mod';
    const beforeRepack = downloads;
    await action();
    assert.equal(dxvk.archiveId, 'dxvkZip');
    assert.equal(downloads, beforeRepack);
    assert.equal(profile.modState[dxvkId].enabled, true);
    assert.equal(deployments, before.deployments);
    await hooks['will-deploy-single-mod'](game.id, dxvkId, true);
    profile.modState[dxvkId] = { enabled: true };
    await fs.writeFile(wrapper, 'custom wrapper');
    await assert.rejects(hooks['will-deploy'](profile.id), /graphics wrapper/);
    assert.equal(profile.modState[dxvkId].enabled, false);
    assert.equal(await fs.readFile(wrapper, 'utf8'), 'custom wrapper');
    await fs.copyFile(path.join(source, 'dxgi.dll'), wrapper);
    await hooks['will-deploy-single-mod'](game.id, dxvkId, true);
    await fs.writeFile(path.join(source, 'dxgi.dll'), 'changed');
    await assert.rejects(hooks['will-deploy-single-mod'](game.id, dxvkId, true), /DXVK changed/);
  }
  if (process.env.JC2_PACKAGE) {
    assert.deepEqual((await fs.readdir(path.join(base, 'artwork'))).sort(),
      ['4gb-patch-cover.png', 'dxvk-cover.png', 'ultimate-asi-loader-cover.png']);
    assert.equal((await fs.readdir(base)).some(n => /\.(zip|asi|dll|exe)$/i.test(n)), false);
    const styles = await fs.readFile(sheet, 'ascii');
    const rules = styles.split('}');
    for (const [selector, image] of [
      ['/294/tile.jpg', 'artwork/portrait.png'],
      ['/294/thumbnail.jpg', 'icon.png'],
      ['img[src$="/icon_cache/justcause2.jpg"]', 'icon.png'],
      ['button[aria-label="Just Cause 2"] > img.object-cover', 'icon.png'],
    ]) {
      const rule = rules.find(s => s.includes(selector));
      assert.ok(rule?.includes((await fs.readFile(image)).toString('base64')), selector);
    }
  }
});
