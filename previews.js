const { author } = require('./info.json');
const { categoryId } = require('./categories');

const mods = {
  'JC2-Wingsuit': ['Wingsuit', 'Movement', 'Glide, dive and grapple in a wingsuit with an optional powered booster.'],
  'JC2-Parachute-Improvements': ['Parachute Improvements', 'Movement', 'Keep momentum during grapple launches and opt into rope swings and balanced glide.'],
  JC2IndependentTether: ['Independent Tether', 'Grappling Hook', 'Connect two anchors, retract the tether or release it without losing your own grapple.'],
  JC2GrappleAimAssist: ['Grapple Aim Assist', 'Grappling Hook', 'Keep the grapple on a target as the crosshair moves past its edge.'],
  JC2FallingControl: ['Falling Control', 'Movement', 'Set the speed at which Rico enters freefall and unlock full camera rotation during a fall.'],
  JC2BugFixes: ['JC2 Bug Fixes', 'Bug Fixes', 'Fix decal, tree and weapon crashes, and steady the grapple reel camera.'],
  'JC2-Vehicle-Camera-Modes': ['Vehicle Camera Modes', 'Vehicles', 'Cycle stock, raised chase and first-person vehicle views.'],
  'JC2-Panau-Radio': ['Panau Radio', 'Audio', 'Tune into live radio stations in vehicles. Requires a station pack.'],
  'JC2-Panau-Radio-Example-Stations': ['Panau Radio Example Stations', 'Audio', 'Music, mixed and talk stations for Panau Radio.', ' Requires Panau Radio.'],
  'JC2-Panau-Radio-JC4-Stations': ['Panau Radio - JC4 Stations', 'Audio', 'Radio stations and announcers from Just Cause 4.', ' Requires Panau Radio.'],
  'JC2-Panau-Radio-JC4-Theme': ['Panau Radio - JC4 Theme', 'Audio', 'Radio HUD, off icon and tuning sounds from Just Cause 4.', ' Requires Panau Radio.'],
  'PanauRadio-JC4-Importer': ['Panau Radio - JC4 Importer', 'Utilities', 'Build station and theme packs from Just Cause 4.', ' Extract manually and run the PowerShell script.'],
  'JC2-Panau-Map-Tools': ['Panau Map Tools', 'User Interface', 'Add edge panning and drag controls to the PDA and beacon maps.', ''],
  'JC2-Black-Market-Weapon-Icons': ['Black Market Weapon Icons', 'User Interface', 'Show weapon grip markers in the Black Market.', ''],
  'JC2-Panau-Map-Tools-and-Weapon-Icons': ['Panau Map Tools and Weapon Icons', 'User Interface', 'Use both PDA mods in one bundle.', ''],
  'JC2-Asset-Composition': ['JC2 Asset Composition', 'Frameworks', 'Merge controls and keyboard bindings from multiple mods at launch.'],
};

function metadata(id, version) {
  const [name, category, summary, requirements = ' Requires a Win32 ASI loader.'] = mods[id];
  const controls = id === 'JC2-Wingsuit' || id === 'JC2IndependentTether' ||
    (id === 'JC2-Panau-Radio' && !/^0\.1\.0(?:-|$)/.test(version));
  const description = summary + requirements +
    (controls ? ' Install JC2 Asset Composition for custom controls.' : '');
  return { name, author, version, description, category };
}

async function previewAttributes(input, state) {
  const download = input?.download;
  if (!download?.game?.includes('justcause2') || download.modInfo?.nexus || input.meta?.source === 'nexus') return {};
  if (/^JC2-Enhanced-Edition-Active-FOMOD(?: \(\d+\))?\.zip$/i.test(download.localPath)) {
    return { category: categoryId(state, 'Overhauls') };
  }
  const match = /^([\w-]+)-(\d+\.\d+\.\d+)(-FOMOD-preview[23]?|-standalone-preview|-manual-preview|-preview)?(?: \(\d+\))?\.zip$/i.exec(download.localPath);
  const legacy = /^(Panau-Radio-JC4-(?:Stations|Theme))(?: \(\d+\))?\.zip$/i.exec(download.localPath);
  if (!match && !legacy) return {};
  const name = match ? match[1] : 'JC2-' + legacy[1];
  const id = Object.keys(mods).find(key => key.toLowerCase() === name.toLowerCase());
  if (!id) return {};
  const version = match?.[3]?.toLowerCase() === '-preview' ? match[2] + '-preview' : match?.[2];
  const data = metadata(id, version);
  return { ...data, customFileName: data.name, category: categoryId(state, data.category), source: 'user-generated' };
}

module.exports = { metadata, previewAttributes };
