const fs = require('fs').promises;
const path = require('path');

async function readIni(file) {
  try {
    const bytes = await fs.readFile(file);
    return bytes.toString(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf16le' : 'utf8').replace(/^\uFEFF/, '');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
}

function fields(text, section) {
  const result = new Map();
  let current = '';
  for (const line of (text ?? '').split(/\r?\n/)) {
    const header = line.match(/^\s*\[([^\]]+)\]/);
    if (header) current = header[1].toLowerCase();
    const field = line.match(/^\s*(\w+)\s*=\s*([^;#\r\n]+?)[ \t]*(?:[;#].*)?$/);
    if (field && current === section.toLowerCase()) result.set(field[1].toLowerCase(), field[2]);
  }
  return result;
}

async function preserveLegacySettings(root, profile) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(profile ?? '')) return;
  // Asset Composition moves JC2AssetComposition\config into AssetComposition at its next start.
  if (await fs.stat(path.join(root, 'JC2AssetComposition', 'config')).catch(() => undefined)) return;
  const framework = path.join(root, 'AssetComposition');
  const deployed = (await readIni(path.join(framework, 'profile.txt')))?.trim();
  if (deployed && deployed !== profile) return;
  const target = path.join(framework, 'config', profile);
  const names = await fs.readdir(framework).catch(err => {
    if (err.code !== 'ENOENT') throw err;
    return [];
  });
  const pendingSliders = names.includes('legacy-sliders-imported') ? [] : names.filter(name => /^slider-[a-z0-9.-]+-[A-Z0-9_]+\.txt$/.test(name));
  for (const name of pendingSliders) {
    const legacy = await readIni(path.join(framework, name));
    if (!legacy || !/^\s*\d+(?:\.\d+)?\s*$/.test(legacy)) continue;
    await fs.mkdir(target, { recursive: true });
    await fs.writeFile(path.join(target, name), legacy, { flag: 'wx' }).catch(err => {
      if (err.code !== 'EEXIST') throw err;
    });
  }
  if (pendingSliders.length) await fs.writeFile(path.join(framework, 'legacy-sliders-imported'), profile);
  for (const [name, id] of [
    ['JC2AssetComposition', 'jc2.asset-composition'],
    ['JC2PanauMapTools', 'jc2.panau-map-tools'],
    ['JC2BlackMarketWeaponIcons', 'jc2.black-market-weapon-icons'],
    ['JC2CutContentBlackMarket', 'jc2.cut-content-black-market'],
    ['JC2CutContentCombat', 'jc2.cut-content-combat'],
    ['JC2CutContentMovement', 'jc2.cut-content-movement'],
    ['JC2CutContentTransport', 'jc2.cut-content-transport'],
    ['JC2CutContentWorld', 'jc2.cut-content-world'],
    ['JC2FallingControl', 'jc2.falling-control'],
    ['JC2GrappleAimAssist', 'jc2.grapple-aim-assist'],
    ['JC2Hoverboard', 'jc2.hoverboard'],
    ['JC2IndependentTether', 'jc2.independent-tether'],
    ['JC2BugFixes', 'jc2.bug-fixes'],
    ['JC2PanauRadio', 'jc2.panau-radio'],
    ['JC2ParachuteMomentumFix', 'jc2.parachute-improvements'],
    ['JC2SpawnHelper', 'jc2.spawn-helper'],
    ['JC2UITweaks', 'jc2.ui-tweaks'],
    ['JC2VehicleCameraModes', 'jc2.vehicle-camera-modes'],
    ['JC2VehicleHijacking', 'jc2.vehicle-hijacking'],
    ['JC2VehicleImpacts', 'jc2.vehicle-impacts'],
    ['JC2Wingsuit', 'jc2.wingsuit'],
  ]) {
    const legacy = await readIni(path.join(root, name + '.ini'));
    let ini = legacy;
    if (name === 'JC2AssetComposition') {
      const section = 'Composition';
      const values = fields(legacy, section);
      if (values.size) ini = '[' + section + ']\r\n' + [...values].map(([key, value]) => key + '=' + value + '\r\n').join('');
    }
    if (name === 'JC2PanauMapTools') {
      const section = 'Map';
      const values = fields(legacy, section);
      for (const key of ['FastTravel', 'RooftopMarkers']) {
        const lower = key.toLowerCase();
        if (values.has(lower)) continue;
        const value = fields(await readIni(path.join(root, name, key + '.ini')), section).get(lower);
        if (value !== undefined) values.set(lower, value);
      }
      if (values.size) ini = '[' + section + ']\r\n' + [...values].map(([key, value]) => key + '=' + value + '\r\n').join('');
    }
    if (!ini?.trim()) continue;
    await fs.mkdir(target, { recursive: true });
    await fs.writeFile(path.join(target, id + '.ini'), ini, { flag: 'wx' }).catch(err => {
      if (err.code !== 'EEXIST') throw err;
    });
  }
}

module.exports = { preserveLegacySettings };
