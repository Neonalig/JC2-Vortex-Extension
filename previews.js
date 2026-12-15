const { author } = require('./info.json');

const mods = {
  'JC2-Wingsuit': ['Wingsuit', 'Glide, dive and grapple in a wingsuit. Customize parachute momentum, rope swings and powered flight.'],
  JC2IndependentTether: ['Independent Tether', 'Connect two anchors, retract the tether or release it without losing your own grapple.'],
  JC2FallingControl: ['Falling Control', 'Set the speed at which Rico enters freefall and unlock full camera rotation during a fall.'],
  JC2BugFixes: ['JC2 Bug Fixes', 'Fix crashes caused by invalid decal geometry, missing tree effects and expired weapon references.'],
};

function metadata(id, version) {
  const [name, summary] = mods[id];
  const controls = id === 'JC2-Wingsuit' || id === 'JC2IndependentTether';
  const description = summary + ' Requires a Win32 ASI loader.' +
    (controls ? ' Install JC2 Asset Composition for custom controls.' : '');
  return { name, author, version, description };
}

async function previewAttributes(input) {
  const download = input?.download;
  if (!download?.game?.includes('justcause2') || download.modInfo?.nexus || input.meta?.source === 'nexus') return {};
  const match = /^([\w-]+)-(\d+\.\d+\.\d+)-FOMOD-preview2(?: \(\d+\))?\.zip$/i.exec(download.localPath);
  if (!match || !Object.hasOwn(mods, match[1])) return {};
  const data = metadata(match[1], match[2]);
  return { ...data, customFileName: data.name, category: '2', source: 'user-generated' };
}

module.exports = { metadata, previewAttributes };
