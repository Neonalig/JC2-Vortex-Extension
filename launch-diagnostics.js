const fs = require('node:fs/promises');
const path = require('node:path');
const { dxvk } = require('./packages.json');

const exe = 'JustCause2.exe';
const shortLaunch = 10_000;
const reportDelay = 3_000;
const steamTimeout = 60_000;
const nativeFailure = '8000dead';
const firstChance = /^JustCause2\.exe\.\d+\.\d+(?:\.\d+)?\.dmp$/i;
const zeroDump = /^JustCause2\.exe\.\d+\.\d+(?:\.\d+)?\.(?:zero|clean)\.dmp$/i;

async function entries(folder) {
  if (!folder) return [];
  try {
    return await fs.readdir(folder, { withFileTypes: true });
  } catch (error) {
    if (['ENOENT', 'EACCES', 'EPERM', 'ENOTDIR'].includes(error.code)) return [];
    throw error;
  }
}

async function modifiedBetween(file, start, end) {
  try {
    const stat = await fs.stat(file);
    return stat.isFile() && stat.mtimeMs >= start && stat.mtimeMs <= end;
  } catch (error) {
    if (['ENOENT', 'EACCES', 'EPERM', 'ENOTDIR'].includes(error.code)) return false;
    throw error;
  }
}

async function freshFiles(folder, match, start, end) {
  const candidates = (await entries(folder))
    .filter(entry => entry.isFile() && match.test(entry.name))
    .map(entry => path.join(folder, entry.name));
  return (await Promise.all(candidates.map(async file =>
    await modifiedBetween(file, start, end) ? file : undefined))).filter(Boolean);
}

async function readEvidence(file, pattern) {
  if (!file) return '';
  try {
    const stream = require('node:fs').createReadStream(file, { encoding: 'utf8' });
    const reader = require('node:readline').createInterface({ input: stream, crlfDelay: Infinity });
    const lines = [];
    for await (const line of reader) {
      if (pattern.test(line)) lines.push(line);
    }
    return lines.join('\n');
  } catch (error) {
    if (['ENOENT', 'EACCES', 'EPERM'].includes(error.code)) return '';
    throw error;
  }
}

function childExit(log, start, stop) {
  const codes = new Set();
  for (const match of log.matchAll(/^(\S+) .*child process exited with code:\s*(?:0x)?([0-9a-f]+)\b/gmi)) {
    const time = Date.parse(match[1]);
    if (time >= start && time <= stop) codes.add(match[2].toLowerCase());
  }
  if (codes.has(nativeFailure)) return nativeFailure;
  return codes.size === 1 ? [...codes][0] : undefined;
}

async function windowsReports(data, start, end) {
  if (!data) return [];
  const root = path.join(data, 'Microsoft', 'Windows', 'WER');
  const results = await Promise.all(['ReportQueue', 'ReportArchive'].map(async directory => {
    const folder = path.join(root, directory);
    const reports = (await entries(folder))
      .filter(entry => entry.isDirectory() && /^AppCrash_JustCause2\.exe_/i.test(entry.name))
      .map(entry => path.join(folder, entry.name, 'Report.wer'));
    return (await Promise.all(reports.map(async file =>
      await modifiedBetween(file, start, end) ? file : undefined))).filter(Boolean);
  }));
  return results.flat();
}

async function inspectLaunch({ root, vortexLog, start, stop, localAppData, programData, timedOut = false }, manual = false) {
  const end = stop + reportDelay;
  const dumpFolder = localAppData && path.join(localAppData, 'CrashDumps');
  const [log, logs, localDumps, gameDumps, localReports, sharedReports] = await Promise.all([
    readEvidence(vortexLog, /child process exited with code:/i),
    Promise.all([root, path.join(root, 'scripts'), path.join(root, 'plugins')].map(folder =>
      freshFiles(folder, /^(?!JustCause2_).*\.log$/i, start, end))),
    freshFiles(dumpFolder, /^JustCause2(?:\.exe)?[._-].*\.dmp$/i, start, end),
    Promise.all([root, path.join(root, 'CrashDumps')].map(folder =>
      freshFiles(folder, /\.(?:dmp|mdmp)$/i, start, end))),
    windowsReports(localAppData, start, end),
    windowsReports(programData, start, end),
  ]);
  const fresh = [...localDumps, ...gameDumps.flat()];
  const dumps = fresh.filter(file => !firstChance.test(path.basename(file)) && !zeroDump.test(path.basename(file)));
  const snapshots = fresh.filter(file => zeroDump.test(path.basename(file)));
  const captures = fresh.filter(file => firstChance.test(path.basename(file)));
  const reports = [...localReports, ...sharedReports];
  const files = logs.flat();
  const traces = await Promise.all(files.map(async file => {
    const text = await readEvidence(file, /^(?:\[\d+\] |Exit monitoring|Confirmed menu|Startup stage:|(?:Last|Active) startup callback:|Loaded ASI mods:|Event site in ASI:|ASI return address:|(?:Event|Other) thread |Window (?:input|timer|transition) |Thread \d+ (?:completed |sampled at )|No tracked handler)/i);
    const exits = [...text.matchAll(/^\[(\d+)\] (?:(?:Native|Zero-code|Clean) exit|Unhandled exception) 0x([0-9a-f]{8}) (?:from|at) .+/gmi)];
    const exit = exits.reverse().find(match => failedExit(match[2])) ?? exits[0];
    const fault = [...text.slice(0, exit?.index).matchAll(/^\[(\d+)\] First-chance exception .+/gmi)].pop();
    const framework = path.basename(file).toLowerCase() === 'assetcomposition.log';
    const result = {
      fault: fault?.[0], tick: Number(fault?.[1]),
      monitored: framework && /^(?:\[\d+\] )?Exit monitoring enabled\.\s*$/mi.test(text),
      menu: framework && /^(?:\[\d+\] )?Confirmed menu exit\.\s*$/mi.test(text),
    };
    const event = exit ?? fault;
    if (framework && event) {
      const block = text.slice(event.index).split(/^\[\d+\] /m)[1] || '';
      const eventThread = block.match(/^Event thread (\d+) /m)?.[1];
      const lines = block.split(/\r?\n/);
      const lastWindow = lines.findLast(line => line.startsWith('Window '));
      const transition = lines.findLast(line => line.startsWith('Window transition '));
      result.handlers = lines.filter(line => {
        if (line === transition || line === lastWindow) return true;
        if (eventThread && (line.startsWith('Thread ' + eventThread + ' completed ') ||
            line.startsWith('Thread ' + eventThread + ' sampled at '))) return true;
        return /^(?:Startup stage:|(?:Last|Active) startup callback:|Loaded ASI mods:|Event site in ASI:|ASI return address:|(?:Event|Other) thread \d+ (?:role|managed callback|active handler):|No tracked handler active)/.test(line);
      }).join('\n');
    }
    if (!exit) return result;
    const code = exit[2].toLowerCase();
    if (!failedExit(code)) return { ...result, zero: true, exitTick: Number(exit[1]) };
    const exception = text.slice(exit.index).match(/^\[\d+\] Recent first-chance exception .+/mi)?.[0];
    return { ...result, code, nativeExit: exit[0], exitTick: Number(exit[1]), exception };
  }));
  const trace = traces.find(t => t.nativeExit && t.handlers) ?? traces.find(t => t.exception) ?? traces.find(t => t.nativeExit);
  const zero = traces.find(t => t.zero);
  const exitTick = trace?.exitTick ?? zero?.exitTick;
  const fault = traces.filter(t => t.fault && (exitTick === undefined || t.tick <= exitTick)).sort((a, b) => b.tick - a.tick)[0];
  const elapsed = exitTick - fault?.tick;
  const exception = trace?.exception ?? (elapsed >= 0 ? fault.fault + '\n' + elapsed + ' ms before exit.' : fault?.fault);
  // Vortex does not identify the child in this log line. Ignore unrelated tools earlier in the session.
  const code = trace?.code ?? childExit(log, Math.max(start, stop - shortLaunch), end)
    ?? (zero || snapshots.length ? '00000000' : undefined);
  const session = path.join(root, 'AssetComposition.session');
  const marker = await modifiedBetween(session, start, end) ? (await readEvidence(session, /./)).trim() : '';
  const menu = marker ? marker === 'Confirmed menu exit.' : traces.some(t => t.menu);
  const monitored = marker ? marker === 'Exit monitoring enabled.' : traces.some(t => t.monitored);
  const confirmed = Boolean(dumps.length || reports.length || trace || failedExit(code));
  const unexpected = !confirmed && !menu && Boolean(zero || snapshots.length || monitored);
  const early = !menu && stop - start <= shortLaunch;
  if (!manual && !confirmed && !unexpected && !early && !timedOut) return;
  return { root, vortexLog, logs: files, dumps, captures, snapshots, reports, nativeExit: trace?.nativeExit,
    handlers: trace?.handlers || zero?.handlers,
    faultHandlers: !trace && !zero && confirmed ? fault?.handlers : undefined,
    exception, code, timedOut, start, stop, confirmed, unexpected, menu };
}

function failedExit(code) {
  return code && !/^0+$/.test(code);
}

function findProcess(name) {
  return require('winapi-bindings').GetProcessList().find(p => p.exeFile.toLowerCase() === name);
}

function watchLaunches(api, getRoot, getUserData, open, log, actions, processFor = findProcess) {
  if (typeof api.onStateChange !== 'function') return;
  const id = 'jc2-launch-diagnostics';
  let last;
  let timer;
  let waitingForSteam = false;
  let generation = 0;
  function clear() {
    generation++;
    waitingForSteam = false;
    clearTimeout(timer);
    api.dismissNotification(id);
  }
  clear();
  for (const event of ['will-deploy', 'will-deploy-single-mod', 'will-purge', 'profile-will-change', 'gamemode-activated'])
    api.events.on(event, clear);
  api.onStateChange(['session', 'base', 'toolsRunning'], (previous, current) => {
    if (waitingForSteam) return;
    const key = exe.toLowerCase();
    if (current?.[key] && !previous?.[key]) clear();
    const stopped = previous?.[key];
    const root = getRoot();
    if (!root || !stopped || current?.[key] || !Number.isFinite(stopped.started) ||
        (stopped.exePath && path.resolve(stopped.exePath).toLowerCase() !== path.resolve(root, exe).toLowerCase())) return;

    stoppedGame(root, stopped.started);
  });

  function stoppedGame(root, start, timedOut = false) {
    if (last && start <= last.start) return;
    clear();
    const run = generation;
    const stop = Date.now();
    const userData = getUserData();
    const vortexLog = userData && path.join(userData, 'vortex.log');
    const launch = {
      root, vortexLog, start, stop, timedOut,
      localAppData: process.env.LOCALAPPDATA, programData: process.env.ProgramData ?? process.env.PROGRAMDATA,
    };
    last = launch;
    timer = setTimeout(async () => {
      try {
        const result = await inspectLaunch(launch);
        if (!result || getRoot()?.toLowerCase() !== root.toLowerCase() || generation !== run) return;
        api.sendNotification({
          id,
          type: 'warning',
          message: result.confirmed ? 'Just Cause 2 failed' :
            result.unexpected ? 'Just Cause 2 exited unexpectedly' :
            timedOut ? 'Steam did not start Just Cause 2 within 60 seconds' : 'Just Cause 2 closed shortly after launch',
          actions: [{ title: 'View Diagnostics', action: () => {
            clear();
            return showDiagnostics(api, open, result).catch(error =>
              log('warn', 'Could not open JC2 launch diagnostics', { error: error.message }));
          } }],
        });
        timer = setTimeout(clear, 30_000);
      } catch (error) {
        log('warn', 'Could not check for JC2 launch diagnostics', { error: error.message });
      }
    }, reportDelay);
  }

  async function showLast() {
    if (!last || getRoot()?.toLowerCase() !== last.root.toLowerCase()) {
      return api.showDialog('info', 'Just Cause 2 Launch Diagnostics', {
        text: 'No completed launch recorded for this installation since Vortex started.',
      }, [{ label: 'Close' }]);
    }
    try {
      return await showDiagnostics(api, open, await inspectLaunch(last, true));
    } catch (error) {
      api.showErrorNotification('Could not open JC2 launch diagnostics', error, { allowReport: false });
    }
  }

  async function prepareLaunch(root, store, parameters = []) {
    if (store && store !== 'steam') return;
    const files = new Set((await entries(root)).filter(e => !e.isDirectory()).map(e => e.name.toLowerCase()));
    if (!store && !files.has('steam_api.dll')) return;
    // Steam must attach its overlay before DXVK creates the Vulkan instance.
    const useDXVK = Object.keys(dxvk.files).every(name => files.has(name));
    try {
      if (!useDXVK && processFor('steam.exe')) return;
    } catch (error) {
      log('warn', 'Could not check whether Steam is running', { error: error.message });
      return;
    }
    clear();
    const start = Date.now();
    waitingForSteam = true;
    // Vortex can stop tracking the launcher before Steam starts the game.
    let seen = false;
    function check() {
      if (getRoot()?.toLowerCase() !== root.toLowerCase()) return clear();
      try {
        const process = processFor(exe.toLowerCase());
        if (process) {
          seen = true;
          const tracked = api.getState().session.base.toolsRunning?.[exe.toLowerCase()];
          if (tracked?.pid === process.processID && Number.isFinite(tracked.started)) return clear();
          if (Number.isInteger(process.processID) && actions?.setToolRunning && actions?.setToolPid) {
            const game = path.join(root, exe);
            if (!Number.isFinite(tracked?.started)) api.store.dispatch(actions.setToolRunning(game, start, true));
            api.store.dispatch(actions.setToolPid(game, process.processID, true));
            return clear();
          }
        } else if (seen || Date.now() - start >= steamTimeout) {
          return stoppedGame(root, start, !seen);
        }
        timer = setTimeout(check, 2000);
      } catch (error) {
        clear();
        log('warn', 'Could not track JC2 during Steam startup', { error: error.message });
      }
    }
    timer = setTimeout(check, 2000);
    return { launcher: 'steam', addInfo: { appId: '8190', parameters, launchType: 'gamestore' } };
  }
  return { prepareLaunch, showLast };
}

async function showDiagnostics(api, open, { root, vortexLog, logs, dumps, captures, snapshots, reports, code, nativeExit,
  handlers, faultHandlers, exception, timedOut, start, stop, menu, unexpected }) {
  const text = [
    new Date(start).toLocaleString() + ' (' + Math.round((stop - start) / 1000) + ' seconds)',
    timedOut ? 'JC2 was not detected within 60 seconds. Check Steam sign-in and updates before retrying.' : null,
    unexpected ? 'Unexpected exit. No menu exit was recorded. A crash is unconfirmed.' :
      menu ? 'Confirmed menu exit.' : null,
    code && !failedExit(code) ? 'Zero-code exit (0x00000000).' :
      code === nativeFailure ? 'JC2 exited with 0x8000DEAD. The exit code alone does not identify the cause.' :
      code === 'ffffffff' ? 'Exit 0xFFFFFFFF. For a Steam copy, check that Steam is running and signed in.' :
      code === 'c0000005' ? 'Access violation (0xC0000005).' :
      code && !nativeExit ? 'Vortex recorded a child process exit during this run (0x' + code.toUpperCase() + ').' : null,
    nativeExit ? 'Native exit trace\n' + nativeExit : null,
    handlers ? 'Mod activity at exit\n' + handlers : null,
    exception ? 'Earlier exception (possibly handled)\n' + exception : null,
    faultHandlers ? 'Mod activity at that exception\n' + faultHandlers : null,
    dumps.length ? 'Crash dumps\n' + dumps.join('\n') : 'No new JC2 crash dump was found.',
    captures.length ? 'First-chance dumps (possibly handled)\n' + captures.join('\n') : null,
    snapshots.length ? 'Zero-code snapshots\n' + snapshots.join('\n') : null,
    reports.length ? 'Windows Error Reporting\n' + reports.join('\n') : null,
    logs.length ? 'Game logs updated during this run\n' + logs.join('\n') : 'No fresh game logs. Check plugin logging settings.',
    vortexLog ? 'Vortex log\n' + vortexLog : null,
  ].filter(Boolean).join('\n\n');
  const paths = {
    'Open Game Folder': root,
    ...(dumps.length ? { 'Open Dump Folder': path.dirname(dumps[0]) } : {}),
    ...(captures.length ? { 'Open Capture Folder': path.dirname(captures[0]) } : {}),
    ...(snapshots.length ? { 'Open Snapshot Folder': path.dirname(snapshots[0]) } : {}),
    ...(reports.length ? { 'Open Report Folder': path.dirname(reports[0]) } : {}),
    ...(vortexLog ? { 'Open Vortex Log': vortexLog } : {}),
  };
  const buttons = [{ label: 'Close' }, ...Object.keys(paths).map(label => ({ label }))];
  const { action } = await api.showDialog('info', 'Just Cause 2 Launch Diagnostics', { text }, buttons);
  if (paths[action]) await open(paths[action]);
}

module.exports = { inspectLaunch, watchLaunches };
