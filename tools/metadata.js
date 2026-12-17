const { author } = require('../info.json');

const mods = {
  'JC2-Wingsuit': ['Wingsuit', 'Movement', 'Glide, dive and grapple in a wingsuit with an optional powered booster.'],
  'JC2-Parachute-Improvements': ['Parachute Improvements', 'Movement', 'Keep momentum during grapple launches and opt into rope swings and balanced glide.'],
  JC2IndependentTether: ['Independent Tether', 'Grappling Hook', 'Connect two anchors, retract the tether or release it without losing your own grapple.'],
  JC2GrappleAimAssist: ['Grapple Aim Assist', 'Grappling Hook', 'Keep the grapple on a target as the crosshair moves past its edge.'],
  JC2FallingControl: ['Falling Control', 'Movement', 'Set the speed at which Rico enters freefall and unlock full camera rotation during a fall.'],
  JC2BugFixes: ['JC2 Bug Fixes', 'Bug Fixes', 'Fix crashes, steady the grapple reel camera and stop lingering Black Market music.'],
  'JC2-Vehicle-Camera-Modes': ['Vehicle Camera Modes', 'Vehicles', 'Cycle stock, raised chase and first-person vehicle views.'],
  'JC2-Panau-Radio': ['Panau Radio', 'Audio', 'Tune into live radio stations in vehicles. Requires a station pack.'],
  'JC2-Panau-Radio-Example-Stations': ['Panau Radio Example Stations', 'Audio', 'Music, mixed and talk stations for Panau Radio.', ' Requires Panau Radio.'],
  'JC2-Panau-Map-Tools': ['Panau Map Tools', 'User Interface', 'Zoom in on remaining settlement targets on the PDA and beacon maps.', ' Requires JC2 Asset Composition 0.7.15 or later.'],
  'JC2-UI-Tweaks': ['UI Tweaks', 'User Interface', 'Add menu shortcuts, wheel scrolling, quick aim and slot selection during grapple reels.'],
  'JC2-Black-Market-Improvements': ['Black Market Improvements', 'User Interface', 'Show weapon and vehicle types beside the lock.', ' Requires JC2 Asset Composition 0.7.6 or later.'],
  'JC2-Asset-Composition': ['JC2 Asset Composition', 'Frameworks', 'Merge BLZ assets, controls, audio sliders and keyboard bindings from multiple mods at launch.'],
};

function metadata(id, version) {
  const [name, category, summary, requirements = ' Requires a Win32 ASI loader.'] = mods[id];
  const minimum = {
    'JC2-Wingsuit': '0.7.6', JC2IndependentTether: '0.7.6', 'JC2-Parachute-Improvements': '0.7.5',
    'JC2-Black-Market-Improvements': '0.7.6', 'JC2-Panau-Map-Tools': '0.7.15',
    JC2GrappleAimAssist: '0.7.12', JC2FallingControl: '0.7.15', JC2BugFixes: '0.7.12',
    'JC2-Vehicle-Camera-Modes': '0.7.15', 'JC2-Panau-Radio': '0.7.12', 'JC2-UI-Tweaks': '0.7.15',
  };
  const versionNeeded = minimum[id];
  const requires = versionNeeded ? { 'JC2 Asset Composition': '>=' + versionNeeded } : {};
  const description = summary + requirements + (versionNeeded && !requirements.includes('Asset Composition')
    ? ' Requires JC2 Asset Composition ' + versionNeeded + ' or later.' : '');
  return { name, author, version, description, category, requires, framework: Boolean(versionNeeded) };
}

module.exports = { metadata };
