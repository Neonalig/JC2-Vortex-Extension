const fs = require('fs').promises;
const path = require('path');
const { framework } = require('./installer');

const controlsGroup = 'Controls Integration';
const compositionChoice = 'Asset Composition';
const standaloneChoice = 'Standalone';
const installers = {
  'jc2-panau-radio': { step: 'Radio', version: '0.1.10' },
  'jc2-wingsuit': { step: 'Wingsuit', version: '1.0.1' },
  jc2independenttether: { step: 'Tether Controls', version: '2.0.14' },
};

function atLeast(version, minimum) {
  const parts = /^([0-9]+)\.([0-9]+)\.([0-9]+)/.exec(version)?.slice(1).map(Number);
  if (!parts) return false;
  for (let i = 0; i < minimum.length; i++) {
    if (parts[i] !== minimum[i]) return parts[i] > minimum[i];
  }
  return true;
}

async function hasComposition(root) {
  const isFile = (...parts) => fs.stat(path.join(root, ...parts)).then(stat => stat.isFile(), () => false);
  if (!await isFile(framework, 'compose.enabled')) return false;
  const asi = 'JC2AssetComposition.asi';
  return (await Promise.all([isFile(asi), isFile('scripts', asi), isFile('plugins', asi)])).some(Boolean);
}

async function preselectControls(state, root, archiveName, info) {
  if (!root || !info || info.choices != null || !atLeast(state.app?.appVersion, [2, 12, 0])) return;
  const match = /^(JC2-Wingsuit|JC2IndependentTether|JC2-Panau-Radio)-(\d+\.\d+\.\d+)-preview(?:[.\s()-].*)?$/i
    .exec(path.win32.basename(archiveName ?? '').replace(/\.zip$/i, ''));
  if (!match) return;
  const installer = installers[match[1].toLowerCase()];
  if (match[2] !== installer.version) return;

  const composition = await hasComposition(root);
  if (info.choices != null) return;
  info.choices = { type: 'fomod', options: [{
    name: installer.step,
    groups: [{
      name: controlsGroup,
      choices: [{ name: composition ? compositionChoice + ' (recommended)' : standaloneChoice,
        idx: composition ? 0 : 1 }],
    }],
  }] };
}

module.exports = { controlsGroup, compositionChoice, standaloneChoice, preselectControls };
