const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');

const { metadata } = require('./metadata');

function toggle(name, key, on, off, vanilla = false, recommended = true) {
  const choice = enabled => [
    enabled ? 'Enabled' : 'Disabled', enabled ? on : off,
    { [key]: enabled ? '1' : '0' }, enabled === vanilla,
  ];
  return [name, [choice(recommended), choice(!recommended)]];
}

const mods = {
  'Grapple Aim Assist': {
    Grapple: [
      ['Grapple Range', [1, 2, 3, 5, 10].map(n => [
        n + 'x', n === 1 ? 'Keep the normal grapple range.' : 'Extend grapple range to ' + n + ' times normal.',
        { RangeMultiplier: String(n) }, n === 1,
      ]), 'Sets the maximum distance for a grapple.'],
      toggle('Click on Miss', 'ClickOnMiss', 'Click without deploying the hook when there is no target.',
        'Fire the hook even when there is no target.'),
    ],
    'Snap Margins': [
      ['General Margin', [
        ['Normal', 'Use the JC3 margin.', { GeneralMargin: 'Normal' }],
        ['Half', 'Halve the JC3 margin.', { GeneralMargin: 'Half' }],
        ['Double', 'Double the JC3 margin.', { GeneralMargin: 'Double' }],
      ], 'Sets the hold angle during ordinary aim and when Rico is moving quickly.'],
      ['Flick Margin', [
        ['Normal', 'Use the JC3 flick margin.', { FlickMargin: 'Normal' }],
        ['Half', 'Halve the JC3 flick margin.', { FlickMargin: 'Half' }],
        ['Double', 'Double the JC3 flick margin.', { FlickMargin: 'Double' }],
        ['Off', 'Keep the general margin during quick camera turns.', { FlickMargin: 'Off' }],
      ], 'A quick turn can widen the hold angle for up to one second.'],
    ],
    Targets: [
      toggle('Fixed Geometry', 'Geometry', 'Retain walls, roofs and terrain.', 'Use stock aim on walls, roofs and terrain.'),
      toggle('Grapple Objects', 'Objects', 'Retain destructibles and other grappleable objects.', 'Use stock aim on grappleable objects.'),
      toggle('Vehicles', 'Vehicles', 'Retain grappleable vehicles as they move.', 'Use stock aim on vehicles.'),
    ],
  },
  'Independent Tether': {
    'Tether Controls': [
      toggle('Retract Tether', 'Retraction',
        'Hold Retract Tether (B by default) to pull two anchors together. A tether can snap if you keep pulling against an obstacle.',
        'Keep the tether at its original length. Statues tug on attachment.'),
      ['Retraction Speed', [
        ['12 m/s', 'Pull at a moderate speed for moving props and vehicles.', { RetractionSpeed: '12.0' }],
        ['6 m/s', 'Halve the pull speed for precise positioning.', { RetractionSpeed: '6.0' }],
        ['18 m/s', 'Close long gaps faster with less time to stop the pull.', { RetractionSpeed: '18.0' }],
      ], 'Sets the maximum speed while holding Retract Tether.'],
      toggle('Initial Tug', 'InitialTug',
        'Tug props, vehicles and other destructibles on attachment. Statues have a separate setting.',
        'Skip the initial pull. You can still retract manually. Statues have a separate setting.', true),
      toggle('Cancel Reel', 'CancelReel',
        'Press Crouch (Left Ctrl by default) to cancel a grapple reel.',
        'Disable the Cancel Reel action and prompt added by Independent Tether.', false),
    ],
    'Statue Tethers': {
      when: ['Retraction', '1'],
      groups: [
        ['Baby Panay Statues', [
          ['Require Retraction', 'Hold Retract Tether to pull down a statue.', { StatueTug: '0' }],
          ['Tug on Attach', 'Give the statue a strong pull as soon as both anchors connect.', { StatueTug: '1' }],
        ], 'Applies only to Baby Panay statues.'],
      ],
    },
  },
  'Parachute Momentum Fix': {
    Parachute: [
      ['Launch Momentum', [
        ['Glide Carry', 'Keep forward speed between physics updates for a smoother glide.', { Mode: 'GlideCarry' }],
        ['Native', 'Let the game handle momentum, including sudden speed loss.', { Mode: 'Native' }, true],
        ['Pre-Release', 'Carry the horizontal speed measured just before the grapple releases.', { Mode: 'PreRelease' }],
        ['Threshold', 'Restore horizontal speed only if it drops below half the saved speed.', { Mode: 'Threshold' }],
      ], 'Controls speed when you open the parachute mid-reel.'],
      ['Parachute Grapple', [
        ['Stock Pull', 'Pull straight toward the anchor with the original glide controls.', { RopeGrapple: '0', BalancedGlide: '1' }, true],
        ['Rope Swing', 'Swing around fixed anchors and trade speed for height after release.', { RopeGrapple: '1', BalancedGlide: '1' }],
        ['Rope Only', 'Swing around fixed anchors and keep the original glide steering after release.', { RopeGrapple: '1', BalancedGlide: '0' }],
      ], 'With the chute open, pull back during a swing to release near the crest or hold forward to reel in. Moving targets always use the stock pull.'],
      toggle('Native Reel In', 'NativeReelIn',
        'Show the Reel In prompt and let Reel In close the chute.',
        'Hide the Reel In prompt and disable the command while parachuting. You can still hold forward during a rope swing.', true),
    ],
  },
  Wingsuit: {
    Wingsuit: [
      toggle('Wingsuit Booster', 'WingsuitBooster.Enabled',
        'Hold Deploy Wingsuit to launch. Boost in flight with limited thrust that recharges.',
        'Glide with standard wingsuit flight.', false, false),
    ],
  },
  'Falling Control': {
    Freefall: [
      toggle('Speed-Based Entry', 'SpeedBasedEntry',
        'Use downward speed to enter freefall after jumps, falls, parachute cuts and ladder drops.',
        'Use the original clearance checks.'),
      toggle('Freefall Camera', 'FreefallCamera',
        'Orbit freely around Rico and smooth automatic turns. Diving and braking leave the camera pitch under your control.',
        'Keep the original camera limits, recentering and automatic pitch changes.'),
    ],
    'Freefall Entry': {
      when: ['SpeedBasedEntry', '1'],
      groups: [
        ['Entry Speed', [
          ['10 m/s', 'Use the JC3 downward speed threshold.', { EntrySpeed: '10' }],
          ['8 m/s', 'Allow slower falls.', { EntrySpeed: '8' }],
          ['12 m/s', 'Wait for a little more speed.', { EntrySpeed: '12' }],
          ['16 m/s', 'Require a faster fall.', { EntrySpeed: '16' }],
          ['20 m/s', 'Require the fastest fall.', { EntrySpeed: '20' }],
        ], 'Minimum downward speed.'],
        ['Upright Time', [
          ['1 second', 'Use the JC3 timer.', { MinimumTimeMs: '1000' }],
          ['0.35 seconds', 'Check speed sooner.', { MinimumTimeMs: '350' }],
          ['1.5 seconds', 'Stay upright longer.', { MinimumTimeMs: '1500' }],
        ], 'Minimum time before checking speed.'],
        ['Time to Impact', [
          ['4.5 seconds', 'Use the JC3 freefall threshold.', { ImpactTime: '4.5' }],
          ['1 second', 'Include the JC3 fast fall range.', { ImpactTime: '1' }],
          ['6 seconds', 'Reserve freefall for very high drops.', { ImpactTime: '6' }],
          ['Disabled', 'Skip the impact prediction.', { ImpactTime: '0' }],
        ], 'Estimated time remaining before landing.'],
        ['Minimum Drop', [
          ['4 metres', 'Keep the extra JC2 drop guard.', { MinimumDrop: '4' }],
          ['Disabled', 'Skip the minimum drop check.', { MinimumDrop: '0' }],
          ['8 metres', 'Require a longer vertical drop.', { MinimumDrop: '8' }],
        ], 'Distance fallen from the highest point of the drop.'],
      ],
    },
  },
  'Mesh Crash Fix': {
    Audio: [
      toggle('Black Market Music Fix', 'BlackMarketMusic',
        'Stop duplicate music after Alt-Tab and lingering music after closing the Black Market.',
        'Leave music playback unchanged after Alt-Tab.'),
    ],
    Rendering: [
      toggle('Decal Vertices', 'DecalVertexReads',
        'Skip a decal triangle if its vertex data cannot be read. This prevents a crash while drawing surface marks.',
        'Use the original decal reader. Unreadable vertices can still cause a crash.'),
      toggle('Indexed Decals', 'IndexedDecalVertexReads',
        'Skip invalid triangles on indexed meshes and keep drawing the remaining decals.',
        'Use the original indexed mesh reader. Invalid vertex coordinates can still cause a crash.'),
    ],
    Gameplay: [
      toggle('Tree Resources', 'TreeResources',
        'Skip missing debris and effects when a tree breaks. The game can finish cleaning up the tree.',
        'Keep the original tree effects. Breaking a tree with missing resources can still cause a crash.'),
      toggle('Expired References', 'ExpiredWeaponReferences',
        'Skip updates for weapons the game has already released and let the game clean up the reference.',
        'Keep the original update routine. An expired reference can still cause a crash.'),
      toggle('Steady Reel Camera', 'SteadyReelCamera',
        'Keep the camera horizon steady as the grapple reels Rico in.',
        'Use the stock grapple reel camera.'),
    ],
  },
  'Asset Composition': {},
  'Panau Map Tools': {
    Map: [
      toggle('Fog of War', 'FogOfWar', 'Reveal remaining targets above 50% location completion. Full brightness at 85%. Includes Closer Zoom.',
        'Reveal remaining targets at any discovered location when zoomed in. Choose the zoom limit on the next page.'),
      toggle('Show SAMs', 'ShowSAMs', 'Mark SAM sites with purple dots.', 'Hide SAM sites.', false, false),
      ['Shrink Icons', [
        ['Player', 'Shrink only the player arrow.', { ShrinkIcons: '1' }],
        ['None', 'Keep all icons at their original size.', { ShrinkIcons: '0' }, true],
        ['Everything', 'Shrink the player arrow, map icons, waypoints and dots.', { ShrinkIcons: '2' }],
      ], 'Shrink icons to 70% of their on-screen size as you zoom past the original limit.'],
      toggle('Cursor Zoom', 'CursorZoom', 'Zoom towards the mouse pointer with the wheel.', 'Zoom around the map centre.'),
      toggle('Invert Wheel', 'InvertWheel', 'Reverse mouse wheel zoom.', 'Keep the original wheel direction.'),
      toggle('Frame Rate Fix', 'FrameRateFix', 'Keep panning and zooming consistent across frame rates.',
        'Use the original map timing.'),
      toggle('Edge Pan', 'EdgePan', 'Pan at the screen edges.', 'Use the original map controls.'),
      toggle('Drag Over Icons', 'DragOverIcons', 'Drag from an icon to pan. Click to open.', 'Open icons on mouse press.'),
    ],
    'Zoom Limit': {
      when: ['FogOfWar', '0'],
      groups: [toggle('Closer Zoom', 'CloserZoom', 'Zoom closer to the ground.', 'Keep the original zoom limit.')],
    },
  },
  'Black Market Weapon Icons': {},
  'UI Tweaks': {
    Navigation: [toggle('Menu Shortcuts', 'MenuShortcuts',
      'Go back with Ctrl, Backspace or Mouse Back. Confirm with Numpad Enter or Mouse Forward.',
      'Keep the original menu controls.'),
      toggle('Scroll Wheel', 'ScrollWheel',
        'Scroll through the main menu, pause menu and Black Market.', 'Keep the original menu scrolling.')],
  },
  'Vehicle Camera Modes': {},
  'Panau Radio': {
    Radio: [
      toggle('Live Radio', 'LiveRadio',
        'Join broadcasts in progress. Stations keep playing while you are away.',
        'Start a new song or announcement when changing stations.', null),
    ],
  },
};

function configure(ini, changes) {
  const keys = new Set(Object.keys(changes));
  let section;
  const result = ini.replace(/^(\[([^\]]+)\]|(\w+)=([^\r\n]*))/gm, (line, _, header, key) => {
    if (header) section = header;
    if (!key) return line;
    const id = Object.hasOwn(changes, key) ? key : section + '.' + key;
    if (!Object.hasOwn(changes, id)) return line;
    assert(keys.delete(id), 'Ambiguous option ' + id);
    return key + '=' + changes[id];
  });
  assert.equal(keys.size, 0, 'Missing INI settings: ' + [...keys]);
  return result;
}

function escapeXml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function writePackage(dir, name, body, info, cover) {
  const folder = path.join(dir, 'fomod');
  fs.mkdirSync(folder, { recursive: true });
  const details = info ? [
    '<Author>' + escapeXml(info.author) + '</Author>',
    '<Version>' + escapeXml(info.version) + '</Version>',
    '<Description>' + escapeXml(info.description) + '</Description>',
    '<Groups><element>' + escapeXml(info.category) + '</element></Groups>',
  ] : [];
  fs.writeFileSync(path.join(folder, 'info.xml'),
    ['<fomod>', '<Name>' + escapeXml(name) + '</Name>', ...details, '</fomod>'].join('\n'));
  fs.writeFileSync(path.join(folder, 'ModuleConfig.xml'),
    '<config xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://qconsulting.ca/fo3/ModConfig5.0.xsd">\n' +
    '<moduleName>' + escapeXml(name) + '</moduleName>\n' +
    (cover ? '<moduleImage path="' + cover + '" showImage="true" showFade="false"/>\n' : '') + body + '\n</config>');
}

const file = (src, dest = src) => '<file source="' + src + '" destination="' + dest + '"/>';

function frameworkOptions(preview) {
  const groups = [
    ['Asset Mode', [
      ['Normal', 'Merge assets and apply control bindings.', { DiagnosticsOnly: '0' }],
      ['Diagnostics Only', 'Skip asset edits and profile changes. Native plugins remain active.', { DiagnosticsOnly: '1' }],
    ]],
  ];
  if (!preview) groups.push(['Diagnostic Logging', [
    ['Off', 'Do not write a framework log.', { Logging: '0' }],
    ['Errors Only', 'Report failed edits, faults and unexpected exits.', { Logging: 'Errors' }],
    ['Verbose', 'Include startup, asset edits, bindings and fault details.', { Logging: '1' }],
  ], 'Choose what to record in JC2AssetComposition.log.']);
  groups.push(['Frame Profiler', [
    ['Off', 'Disable the profiler hotkey.', { Profiler: '0' }],
    ['Enable Hotkey', 'Press F10 in game to start or stop a capture. Save short sessions to JC2AssetComposition/Profiles.', { Profiler: '1' }],
  ]]);
  const dumps = retention => ({ FaultDump: '1', DumpRetention: retention, SampleWorkers: '1' });
  groups.push(['Crash Dumps', [
    ['Disabled', 'Leave dump collection to Windows.', { FaultDump: '0', DumpRetention: 'Latest', SampleWorkers: '0' }],
    ['Keep Latest', 'Replace the previous dump each time.', dumps('Latest')],
    ['Keep Multiple', 'Keep up to 10 dumps per session.', dumps('Multiple')],
    ['Keep All', 'Uncapped. Repeated faults can fill the drive. Not recommended.', dumps('All')],
  ], 'Dumps include worker samples when available and may contain private data. Saved locally per session.']);
  return { Diagnostics: groups };
}

function build(project, stage, output, id, version) {
  assert(Object.hasOwn(mods, project), 'Unsupported FOMOD project: ' + project);
  const info = metadata(id, version);
  const title = info.name;
  const preview = version.endsWith('-preview');
  const logging = preview;
  const contents = fs.readdirSync(stage, { recursive: true });
  const asi = contents.find(f => f.endsWith('.asi'));
  const assets = ['Asset Composition', 'Panau Map Tools', 'Black Market Weapon Icons'].includes(project);
  const ini = contents.find(f => f.endsWith('.ini') && path.dirname(f) === '.');
  assert(ini, 'Missing root INI');
  const manifest = !assets && contents.find(f => f.endsWith('.jc2mod.json'));
  assert.equal(Boolean(manifest), ['Independent Tether', 'Wingsuit', 'Panau Radio'].includes(project));
  const coverPath = path.join(project, 'artwork', 'cover.png');
  assert(fs.existsSync(coverPath), 'Missing FOMOD cover: ' + coverPath);
  const cover = 'fomod\\cover.png';
  const template = configure(fs.readFileSync(path.join(stage, ini), 'utf8'), {
    Logging: logging ? '1' : '0',
  });
  fs.cpSync(stage, output, { recursive: true });
  fs.writeFileSync(path.join(output, ini), template);
  fs.mkdirSync(path.join(output, 'fomod', 'Options'), { recursive: true });
  fs.copyFileSync(coverPath, path.join(output, 'fomod', 'cover.png'));
  if (contents.includes('INSTALL.md')) {
    fs.renameSync(path.join(output, 'INSTALL.md'), path.join(output, asi.replace(/\.asi$/, '-Install.md')));
  }
  let rows = [{ conditions: '', changes: {} }];
  let nextFlag = 0;
  const flags = new Map();
  function groupXml([name, options, intro], when) {
    const i = nextFlag++;
    const comparison = intro && options.map(([label, note]) => label + ' - ' + note).join('\n');
    const plugins = options.map(([label, note, , vanilla], j) => {
      const suffix = (j ? '' : ' (recommended)') + (vanilla ? ' (vanilla)' : '');
      const description = intro ? intro + '\n\n' + comparison : note;
      return '<plugin name="' + escapeXml(label + suffix) + '"><description>' + escapeXml(description) + '</description>' +
        '<image path="' + cover + '"/>' +
        '<conditionFlags><flag name="choice' + i + '">option' + j + '</flag></conditionFlags>' +
        '<typeDescriptor><type name="' + (j ? 'Optional' : 'Recommended') + '"/></typeDescriptor>' + '</plugin>';
    });
    options.forEach(([, , changes], j) => {
      for (const [key, value] of Object.entries(changes))
        flags.set(key + '=' + value, '<flagDependency flag="choice' + i + '" value="option' + j + '"/>');
    });
    rows = rows.flatMap(row => when && row.changes[when[0]] !== when[1] ? [row] :
      options.map(([, , changes], j) => ({
      conditions: row.conditions + '<flagDependency flag="choice' + i + '" value="option' + j + '"/>',
      changes: { ...row.changes, ...changes },
    })));
    return '<group name="' + escapeXml(name) + '" type="SelectExactlyOne"><plugins order="Explicit">' +
      plugins.join('\n') + '</plugins></group>';
  }
  const diagnostics = toggle('Diagnostic Logging', 'Logging',
    'Record diagnostic messages in the mod log.', 'Disable diagnostic logging.', null, logging);
  const pages = project === 'Asset Composition' ? frameworkOptions(preview) : preview ? mods[project] : { ...mods[project], Diagnostics: [diagnostics] };
  const steps = Object.entries(pages).map(([page, spec]) => {
    const { when, groups } = Array.isArray(spec) ? { groups: spec } : spec;
    const dependency = when && flags.get(when.join('='));
    assert(!when || dependency, 'Unknown condition for ' + page);
    const visible = when ? '<visible operator="And">' + dependency + '</visible>' : '';
    return '<installStep name="' + escapeXml(page) + '">' + visible + '<optionalFileGroups order="Explicit">' +
      groups.map(group => groupXml(group, when)).join('\n') + '</optionalFileGroups></installStep>';
  });
  const patterns = rows.map(({ conditions, changes }, i) => {
    const settings = configure(template, changes);
    if (!i) assert.equal(settings, template, 'Recommended settings must match source defaults');
    const source = settings === template ? ini : 'fomod\\Options\\' + i + '.ini';
    if (source !== ini) fs.writeFileSync(path.join(output, 'fomod', 'Options', i + '.ini'), settings);
    return '<pattern><dependencies operator="And">' + conditions + '</dependencies><files>' +
      file(source, ini) + '</files></pattern>';
  });
  const required = assets ? contents.filter(f => f !== ini && fs.statSync(path.join(stage, f)).isFile())
    .map(f => f.replaceAll(path.sep, '\\')) : [asi];
  if (project === 'Panau Radio') {
    required.push(...['icon-off.png', 'arc.png', 'title.png', 'station.png', 'selection.png',
      'power-on.wav', 'power-off.wav', 'station-change.wav', 'tune.wav']
      .map(name => 'PanauRadio\\Theme\\Default\\' + name));
  }
  if (manifest) required.push(manifest);
  if (!steps.length) required.push(ini);
  const needsFramework = manifest || ['Vehicle Camera Modes', 'Grapple Aim Assist', 'Parachute Momentum Fix', 'Panau Map Tools', 'Black Market Weapon Icons'].includes(project);
  const requirements = needsFramework ? '<moduleDependencies operator="And">' +
    ['JC2AssetComposition.asi', 'JC2AssetComposition\\compose.enabled'].map(name =>
      '<fileDependency file="' + name + '" state="Active"/>').join('') + '</moduleDependencies>\n' : '';
  writePackage(output, title, requirements +
    '<requiredInstallFiles>' + required.map(name => file(name)).join('') + '</requiredInstallFiles>\n' +
    (steps.length ? '<installSteps order="Explicit">' + steps.join('\n') + '</installSteps>\n' +
    '<conditionalFileInstalls><patterns>' + patterns.join('\n') + '</patterns></conditionalFileInstalls>' : ''),
    info, cover);
  console.log(title + ': ' + rows.length + ' combinations');
}

function buildAssets(project, stage, output, id, version) {
  const info = metadata(id, version);
  const files = fs.readdirSync(stage, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => path.relative(stage, path.join(entry.parentPath, entry.name)).replaceAll(path.sep, '\\'))
    .sort();
  assert(files.length, 'Missing install assets');
  const cover = 'fomod\\cover.png';
  fs.cpSync(stage, output, { recursive: true });
  fs.mkdirSync(path.join(output, 'fomod'), { recursive: true });
  fs.copyFileSync(path.join(project, 'artwork', 'cover.png'), path.join(output, 'fomod', 'cover.png'));
  writePackage(output, info.name, '<requiredInstallFiles>' +
    files.map(name => file(escapeXml(name))).join('') + '</requiredInstallFiles>', info, cover);
}

if (require.main === module) {
  const [mode, ...args] = process.argv.slice(2);
  if (mode === '--assets') buildAssets(...args);
  else build(mode, ...args);
}
module.exports = { writePackage, file };
