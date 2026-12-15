const fs = require('node:fs/promises');
const path = require('node:path');

const exe = 'JustCause2.exe';
const shortLaunch = 10_000;
const reportDelay = 3_000;
const fatalStartup = '8000dead';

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
  if (codes.has(fatalStartup)) return fatalStartup;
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

async function inspectLaunch({ root, vortexLog, start, stop, localAppData, programData }) {
  const end = stop + reportDelay;
  const dumpFolder = localAppData && path.join(localAppData, 'CrashDumps');
  const [log, logs, localDumps, gameDumps, localReports, sharedReports] = await Promise.all([
    tail(vortexLog),
    freshFiles(root, /^(?:JC2.*|dinput8|asiloader)\.log$/i, start, end),
    freshFiles(dumpFolder, /^JustCause2(?:\.exe)?[._-].*\.dmp$/i, start, end),
    Promise.all([root, path.join(root, 'CrashDumps')].map(folder =>
      freshFiles(folder, /\.(?:dmp|mdmp)$/i, start, end))),
    windowsReports(localAppData, start, end),
    windowsReports(programData, start, end),
  ]);
  const dumps = [...localDumps, ...gameDumps.flat()];
  const reports = [...localReports, ...sharedReports];
  const nativeExit = (await Promise.all(logs.map(async file =>
    [...(await tail(file)).matchAll(/^\[\d+\] Native exit 0x([0-9a-f]{8}) from .+/gmi)].pop()
  ))).find(Boolean);
  const code = nativeExit?.[1].toLowerCase() ?? childExit(log, start, stop);
  const early = stop - start <= shortLaunch;
  if (!dumps.length && !reports.length && !nativeExit && code !== fatalStartup && !early) return;
  return { root, vortexLog, logs, dumps, reports, code, nativeExit: nativeExit?.[0] };
}

function watchLaunches(api, getRoot, getUserData, open, log) {
  if (typeof api.onStateChange !== 'function') return;
  const id = 'jc2-launch-diagnostics';
  let lastStart = -1;
  let timer;
  let generation = 0;
  function clear() {
    generation++;
    clearTimeout(timer);
    api.dismissNotification(id);
  }
  clear();
  for (const event of ['will-deploy', 'will-deploy-single-mod', 'will-purge', 'profile-will-change', 'gamemode-activated'])
    api.events.on(event, clear);
  api.onStateChange(['session', 'base', 'toolsRunning'], (previous, current) => {
    const key = exe.toLowerCase();
    if (current?.[key] && !previous?.[key]) clear();
    const stopped = previous?.[key];
    const root = getRoot();
    if (!root || !stopped || current?.[key] || !Number.isFinite(stopped.started) ||
        (stopped.exePath && path.resolve(stopped.exePath).toLowerCase() !== path.resolve(root, exe).toLowerCase())) return;

    if (stopped.started <= lastStart) return;
    lastStart = stopped.started;
    clear();
    const run = generation;
    const stop = Date.now();
    const userData = getUserData();
    const vortexLog = userData && path.join(userData, 'vortex.log');
    timer = setTimeout(async () => {
      try {
        const result = await inspectLaunch({
          root, vortexLog, start: stopped.started, stop,
          localAppData: process.env.LOCALAPPDATA, programData: process.env.ProgramData ?? process.env.PROGRAMDATA,
        });
        if (!result || getRoot() !== root || generation !== run) return;
        const confirmed = result.dumps.length || result.reports.length || result.nativeExit || result.code === fatalStartup;
        api.sendNotification({
          id,
          type: 'warning',
          message: confirmed ? 'Just Cause 2 failed' : 'Just Cause 2 closed shortly after launch',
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
  });
}

async function showDiagnostics(api, open, { root, vortexLog, logs, dumps, reports, code, nativeExit }) {
  const text = [
    code === fatalStartup ? 'JC2 exited in its Steam wrapper (0x8000DEAD).' :
      code && !nativeExit ? 'Vortex recorded a child process exit during this run (0x' + code.toUpperCase() + ').' : null,
    nativeExit ? 'Native exit trace\n' + nativeExit : null,
    dumps.length ? 'Dumps\n' + dumps.join('\n') : 'No new JC2 dump was found.',
    reports.length ? 'Windows Error Reporting\n' + reports.join('\n') : null,
    logs.length ? 'Game logs updated during this run\n' + logs.join('\n') : null,
    vortexLog ? 'Vortex log\n' + vortexLog : null,
  ].filter(Boolean).join('\n\n');
  const paths = {
    'Open Game Folder': root,
    ...(dumps.length ? { 'Open Dump Folder': path.dirname(dumps[0]) } : {}),
    ...(reports.length ? { 'Open Report Folder': path.dirname(reports[0]) } : {}),
    ...(vortexLog ? { 'Open Vortex Log': vortexLog } : {}),
  };
  const buttons = [{ label: 'Close' }, ...Object.keys(paths).map(label => ({ label }))];
  const { action } = await api.showDialog('info', 'Just Cause 2 Launch Diagnostics', { text }, buttons);
  if (paths[action]) await open(paths[action]);
}

module.exports = { inspectLaunch, watchLaunches };
