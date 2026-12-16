const fs = require('node:fs/promises');
const path = require('node:path');

const exe = 'JustCause2.exe';
const shortLaunch = 10_000;
const reportDelay = 3_000;
const steamTimeout = 60_000;
const nativeFailure = '8000dead';
const firstChance = /^JustCause2\.exe\.\d+\.\d+(?:\.\d+)?\.dmp$/i;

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

async function tail(file) {
  if (!file) return '';
  let handle;
  try {
    handle = await fs.open(file, 'r');
    const { size } = await handle.stat();
    const chunk = Buffer.alloc(Math.min(size, 128 * 1024));
    const { bytesRead } = await handle.read(chunk, 0, chunk.length, size - chunk.length);
    return chunk.toString('utf8', 0, bytesRead);
  } catch (error) {
    if (['ENOENT', 'EACCES', 'EPERM'].includes(error.code)) return '';
    throw error;
  } finally {
    await handle?.close();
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

async function inspectLaunch({ root, vortexLog, start, stop, localAppData, programData, timedOut = false }) {
  const end = stop + reportDelay;
  const dumpFolder = localAppData && path.join(localAppData, 'CrashDumps');
  const [log, logs, localDumps, gameDumps, localReports, sharedReports] = await Promise.all([
    tail(vortexLog),
    Promise.all([root, path.join(root, 'scripts'), path.join(root, 'plugins')].map(folder =>
      freshFiles(folder, /^(?:JC2.*|dinput8|asiloader)\.log$/i, start, end))),
    freshFiles(dumpFolder, /^JustCause2(?:\.exe)?[._-].*\.dmp$/i, start, end),
    Promise.all([root, path.join(root, 'CrashDumps')].map(folder =>
      freshFiles(folder, /\.(?:dmp|mdmp)$/i, start, end))),
    windowsReports(localAppData, start, end),
    windowsReports(programData, start, end),
  ]);
  const fresh = [...localDumps, ...gameDumps.flat()];
  const dumps = fresh.filter(file => !firstChance.test(path.basename(file)));
  const captures = fresh.filter(file => firstChance.test(path.basename(file)));
  const reports = [...localReports, ...sharedReports];
  const files = logs.flat();
  const traces = await Promise.all(files.map(async file => {
    const text = await tail(file);
    const exit = [...text.matchAll(/^\[\d+\] Native exit 0x([0-9a-f]{8}) from .+/gmi)].pop();
    if (!exit) {
      const fault = [...text.matchAll(/^\[(\d+)\] First-chance exception .+/gmi)].pop();
      if (fault) return { fault: fault[0], tick: Number(fault[1]) };
      return;
    }
    const exception = text.slice(exit.index).match(/^\[\d+\] Recent first-chance exception .+/mi)?.[0];
    return { code: exit[1].toLowerCase(), nativeExit: exit[0], exception };
  }));
  const trace = traces.find(t => t?.exception) ?? traces.find(t => t?.nativeExit);
  const fault = traces.filter(t => t?.fault).sort((a, b) => b.tick - a.tick)[0];
  const elapsed = Number(trace?.nativeExit.match(/^\[(\d+)\]/)?.[1]) - fault?.tick;
  const exception = trace?.exception ?? (elapsed >= 0 ? fault.fault + '\n' + elapsed + ' ms before exit.' : fault?.fault);
  // Vortex does not identify the child in this log line. Ignore unrelated tools earlier in the session.
  const code = trace?.code ?? childExit(log, Math.max(start, stop - shortLaunch), end);
  const early = stop - start <= shortLaunch;
  if (!dumps.length && !reports.length && !trace && !failedExit(code) && !early && !timedOut) return;
  return { root, vortexLog, logs: files, dumps, captures, reports, nativeExit: trace?.nativeExit, exception, code, timedOut };
}

function failedExit(code) {
  return code && !/^0+$/.test(code);
}

function running(name) {
  return require('winapi-bindings').GetProcessList().some(p => p.exeFile.toLowerCase() === name);
}

function watchLaunches(api, getRoot, getUserData, open, log, isRunning = running) {
  if (typeof api.onStateChange !== 'function') return;
  const id = 'jc2-launch-diagnostics';
  let lastStart = -1;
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
    if (start <= lastStart) return;
    lastStart = start;
    clear();
    const run = generation;
    const stop = Date.now();
    const userData = getUserData();
    const vortexLog = userData && path.join(userData, 'vortex.log');
    timer = setTimeout(async () => {
      try {
        const result = await inspectLaunch({
          root, vortexLog, start, stop, timedOut,
          localAppData: process.env.LOCALAPPDATA, programData: process.env.ProgramData ?? process.env.PROGRAMDATA,
        });
        if (!result || getRoot()?.toLowerCase() !== root.toLowerCase() || generation !== run) return;
        const confirmed = result.dumps.length || result.reports.length || result.nativeExit || failedExit(result.code);
        api.sendNotification({
          id,
          type: 'warning',
          message: confirmed ? 'Just Cause 2 failed' :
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

  return async (root, store) => {
    if (store && store !== 'steam') return;
    if (!store && !(await entries(root)).some(e => e.name.toLowerCase() === 'steam_api.dll')) return;
    try {
      if (isRunning('steam.exe')) return;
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
        if (isRunning(exe.toLowerCase())) {
          seen = true;
          if (api.getState().session.base.toolsRunning?.[exe.toLowerCase()]) return clear();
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
    return { launcher: 'steam', addInfo: { appId: '8190', parameters: [], launchType: 'gamestore' } };
  };
}

async function showDiagnostics(api, open, { root, vortexLog, logs, dumps, captures, reports, code, nativeExit, exception, timedOut }) {
  const text = [
    timedOut ? 'JC2 was not detected within 60 seconds. Check Steam sign-in and updates before retrying.' : null,
    code === nativeFailure ? 'JC2 exited with 0x8000DEAD. The exit code alone does not identify the cause.' :
      code === 'ffffffff' ? 'Exit 0xFFFFFFFF. For a Steam copy, check that Steam is running and signed in.' :
      code === 'c0000005' ? 'Access violation (0xC0000005).' :
      code && !nativeExit ? 'Vortex recorded a child process exit during this run (0x' + code.toUpperCase() + ').' : null,
    nativeExit ? 'Native exit trace\n' + nativeExit : null,
    exception ? 'Earlier exception (possibly handled)\n' + exception : null,
    dumps.length ? 'Crash dumps\n' + dumps.join('\n') : 'No new JC2 crash dump was found.',
    captures.length ? 'First-chance dumps (possibly handled)\n' + captures.join('\n') : null,
    reports.length ? 'Windows Error Reporting\n' + reports.join('\n') : null,
    logs.length ? 'Game logs updated during this run\n' + logs.join('\n') : 'No fresh game logs. Check plugin logging settings.',
    vortexLog ? 'Vortex log\n' + vortexLog : null,
  ].filter(Boolean).join('\n\n');
  const paths = {
    'Open Game Folder': root,
    ...(dumps.length ? { 'Open Dump Folder': path.dirname(dumps[0]) } : {}),
    ...(captures.length ? { 'Open Capture Folder': path.dirname(captures[0]) } : {}),
    ...(reports.length ? { 'Open Report Folder': path.dirname(reports[0]) } : {}),
    ...(vortexLog ? { 'Open Vortex Log': vortexLog } : {}),
  };
  const buttons = [{ label: 'Close' }, ...Object.keys(paths).map(label => ({ label }))];
  const { action } = await api.showDialog('info', 'Just Cause 2 Launch Diagnostics', { text }, buttons);
  if (paths[action]) await open(paths[action]);
}

module.exports = { inspectLaunch, watchLaunches };
