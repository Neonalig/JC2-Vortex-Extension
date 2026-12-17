const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { diagnosticsMarker } = require('../fomod-dependencies');
const { escapeXml, writePackage, file } = require('../fomod-package');

const { metadata } = require('./metadata');

function toggle(name, key, on, off, vanilla = false, preferred = true, requires) {
  const choice = enabled => [
    enabled ? 'Enabled' : 'Disabled', enabled ? on : off,
    { [key]: enabled ? '1' : '0' }, enabled === vanilla,
  ];
  return [name, [choice(true), choice(false)], undefined, {
    preferred: preferred ? 0 : 1, ...(requires && { requires }),
  }];
}

function musicDucking(name, key, preferred) {
  const choices = [
    ['None', 'Keep the station and score at full volume.'],
    ['Duck Radio', 'Fade out the station while the score plays.'],
    ['Duck Music', 'Lower the score to 20% while the station plays.'],
  ];
  return [name, choices.map((choice, mode) => [
    ...choice, { [key]: String(mode) },
  ]), 'Choose how the station mixes with this game music.', { preferred }];
}

const mods = {
  'Grapple Aim Assist': {
    Grapple: [
      ['Grapple Range', [1, 1.5, 2, 3, 5, 10].map(n => [
        n + 'x', n === 1 ? 'Keep the normal grapple range.' : 'Extend grapple range to ' + n + ' times normal.',
        { RangeMultiplier: String(n) }, n === 1,
      ]), 'Sets the maximum distance for a grapple.', { preferred: 1 }],
      toggle('Click on Miss', 'ClickOnMiss', 'Click without deploying the hook when there is no target.',
        'Fire the hook even when there is no target.'),
      toggle('Step Over', 'StepOver', 'Hold Move Forward on a wall to jump over a clear ledge.',
        'Keep manual wall jumps.'),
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
        ['6 m/s', 'Halve the pull speed for precise positioning.', { RetractionSpeed: '6.0' }],
        ['12 m/s', 'Pull at a moderate speed for moving props and vehicles.', { RetractionSpeed: '12.0' }],
        ['18 m/s', 'Close long gaps faster with less time to stop the pull.', { RetractionSpeed: '18.0' }],
      ], 'Sets the maximum speed while holding Retract Tether.', { preferred: 1 }],
      toggle('Initial Tug', 'InitialTug',
        'Tug props, vehicles and other destructibles on attachment. Statues have a separate setting.',
        'Skip the initial pull. You can still retract manually. Statues have a separate setting.', true),
      toggle('Cancel Reel', 'CancelReel',
        'Press Crouch (Left Ctrl by default) to cancel a grapple reel.',
        'Disable the Cancel Reel action and prompt added by Independent Tether.', false),
    ],
    'Reel Weapons': [
      toggle('Reel Weapons', 'ReelWeapons',
        'Switch weapons with the stock weapon selector while reeling.', 'Keep the stock slot controls.'),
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
      toggle('Air Brake', 'AirBrake',
        'Hold Crouch (Left Ctrl by default) to slow down and cut the chute in free glide.',
        'Keep the stock glide controls.'),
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
      toggle('Impact Voice', 'ImpactVoice',
        'Play a grunt on extra impact damage. Requires Asset Composition 0.7.8 or later.',
        'Keep only the original reactions.', false, true, 'JC2AssetComposition.asi'),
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
          ['8 m/s', 'Allow slower falls.', { EntrySpeed: '8' }],
          ['10 m/s', 'Use the JC3 downward speed threshold.', { EntrySpeed: '10' }],
          ['12 m/s', 'Wait for a little more speed.', { EntrySpeed: '12' }],
          ['16 m/s', 'Require a faster fall.', { EntrySpeed: '16' }],
          ['20 m/s', 'Require the fastest fall.', { EntrySpeed: '20' }],
        ], 'Minimum downward speed.', { preferred: 1 }],
        ['Upright Time', [
          ['0.35 seconds', 'Check speed sooner.', { MinimumTimeMs: '350' }],
          ['1 second', 'Use the JC3 timer.', { MinimumTimeMs: '1000' }],
          ['1.5 seconds', 'Stay upright longer.', { MinimumTimeMs: '1500' }],
        ], 'Minimum time before checking speed.', { preferred: 1 }],
        ['Time to Impact', [
          ['Disabled', 'Skip the impact prediction.', { ImpactTime: '0' }],
          ['1 second', 'Include the JC3 fast fall range.', { ImpactTime: '1' }],
          ['4.5 seconds', 'Use the JC3 freefall threshold.', { ImpactTime: '4.5' }],
          ['6 seconds', 'Reserve freefall for very high drops.', { ImpactTime: '6' }],
        ], 'Estimated time remaining before landing.', { preferred: 1 }],
        ['Minimum Drop', [
          ['Disabled', 'Skip the minimum drop check.', { MinimumDrop: '0' }],
          ['4 metres', 'Keep the extra JC2 drop guard.', { MinimumDrop: '4' }],
          ['8 metres', 'Require a longer vertical drop.', { MinimumDrop: '8' }],
        ], 'Distance fallen from the highest point of the drop.', { preferred: 1 }],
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
      toggle('Settlement Percent', 'SettlementPercent',
        'Round down so an incomplete settlement shows at most 99%. Collecting or destroying the first target shows at least 1%.',
        'Use the original completion display.'),
      toggle('Startup Loading Fade', 'StartupLoadingFade',
        'Clear skipped publisher logos and fully show the first loading hint.', 'Use the original startup fades.'),
    ],
  },
  'Asset Composition': {},
  'Panau Map Tools': {
    'Map Markers': [
      toggle('Fog of War', 'FogOfWar', 'Reveal remaining targets above 50% location completion. Full brightness at 85%. Includes Closer Zoom.',
        'Reveal remaining targets at any discovered location when zoomed in. Set the limit on the Zoom Limit page.'),
      toggle('Show SAMs', 'ShowSAMs', 'Mark SAM sites with purple dots.', 'Hide SAM sites.'),
      toggle('Radar Dots', 'RadarDots', 'Show nearby map dots on the radar. Requires Asset Composition 0.7.15 or later.',
        'Keep dots on the PDA and beacon maps only.'),
      ['Faction Items', [
        ['Never', 'Hide faction items.', { FactionItems: '0' }, true],
        ['Discovered', 'Reveal items when you discover their nearest settlement.', { FactionItems: '1' }],
        ['With Settlement Targets', 'Fade items with nearby resources and destructibles.', { FactionItems: '3' }],
        ['100% Completion', 'Reveal items when their nearest settlement is fully complete.', { FactionItems: '4' }],
        ['Always', 'Show items even in undiscovered areas.', { FactionItems: '2' }],
      ], 'Cyan dots mark uncollected black boxes, drug drops and skulls.', { preferred: 3 }],
    ],
    'Map Zoom': [
      ['Shrink Icons', [
        ['None', 'Keep all icons at their original size.', { ShrinkIcons: '0' }, true],
        ['Player', 'Shrink only the player arrow.', { ShrinkIcons: '1' }],
        ['Everything', 'Shrink the player arrow, map icons, waypoints and dots.', { ShrinkIcons: '2' }],
      ], 'Shrink icons to 70% of their on-screen size as you zoom past the original limit.', { preferred: 2 }],
      toggle('Cursor Zoom', 'CursorZoom', 'Zoom towards the mouse pointer with the wheel.', 'Zoom around the map centre.'),
      toggle('Invert Wheel', 'InvertWheel', 'Reverse mouse wheel zoom.', 'Keep the original wheel direction.'),
    ],
    'Zoom Limit': {
      when: ['FogOfWar', '0'],
      groups: [toggle('Closer Zoom', 'CloserZoom', 'Zoom closer to the ground.', 'Keep the original zoom limit.')],
    },
    'Map Controls': [
      toggle('Frame Rate Fix', 'FrameRateFix', 'Keep panning and zooming consistent across frame rates.',
        'Use the original map timing.'),
      toggle('Edge Pan', 'EdgePan', 'Pan at the screen edges.', 'Use the original map controls.'),
      toggle('Drag Over Icons', 'DragOverIcons', 'Drag from an icon to pan. Click to open.', 'Open icons on mouse press.'),
      toggle('Precise Hover', 'PreciseHover', 'Prefer the icon nearest the pointer when icons overlap.', 'Use the original icon selection.'),
      toggle('Snap To Dots', 'SnapToDots', 'Snap GPS markers to nearby visible completion dots.', 'Place GPS markers at the pointer between map icons.'),
    ],
    'Travel Options': [
      mapOption('Fast Travel', 'FastTravel', 'Add Fast Travel to eligible settlement details.', 'Use the Black Market to extract.'),
      mapOption('Rooftop Markers', 'RooftopMarkers', 'Place GPS markers on top of static scenery.', 'Use the original GPS marker height.'),
    ],
  },
  'Black Market Weapon Icons': {},
  'UI Tweaks': {
    Gameplay: [
      toggle('Quick Aim', 'QuickAim',
        'Tap Fine Aim to draw and aim with the last slot or pair.', 'Draw before entering fine aim.'),
    ],
    Navigation: [toggle('Menu Shortcuts', 'MenuShortcuts',
      'Go back with Ctrl, Backspace or Mouse Back. Confirm with Numpad Enter or Mouse Forward.',
      'Keep the original menu controls.'),
      toggle('Scroll Wheel', 'ScrollWheel',
        'Scroll through the main menu, pause menu and Black Market.', 'Keep the original menu scrolling.')],
  },
  'Vehicle Camera Modes': {},
  'Panau Radio': {
    Radio: [
      toggle('Portable Radio', 'PortableRadio',
        'Listen on foot, in the air and in vehicles. Keep the same station when switching.',
        'Use the radio only in vehicles, with vehicle station memory.', false, false),
      toggle('Live Radio', 'LiveRadio',
        'Join broadcasts in progress. Stations keep playing while you are away.',
        'Start a new song or announcement when changing stations.', null),
    ],
    'Vehicle Radio': [
      toggle('Taxi Passenger Radio', 'TaxiPassengerRadio',
        'Use Tune Radio from a passenger seat in Cut Content Transport taxis.',
        'Require the driver seat for vehicle-only radio in Transport taxis.', true, false, 'JC2CutContentTransport.asi'),
      ['Remember Station', [
        ['Never', 'Start without a saved station.', { RememberVehicle: '0' }],
        ['Same Model', 'Recall the last setting for this model.', { RememberVehicle: '1' }],
        ['Same Vehicle Type', 'Recall the last setting for this type of vehicle.', { RememberVehicle: '2' }],
        ['Always', 'Recall the last setting from any vehicle.', { RememberVehicle: '3' }],
      ], 'Applies to regular vehicle entry and hijacks set to Same as Normal.', { preferred: 3 }],
      ['Hijack Radio', [
        ['Radio Off', 'Start with the radio off in a hijacked vehicle.', { HijackRadio: '0' }],
        ['Same as Normal', 'Use the normal Remember Station rule.', { HijackRadio: '1' }],
        ['Random', 'Start on a random station 35% of the time. Otherwise start with the radio off.', { HijackRadio: '2' }],
      ], 'Choose what plays when you hijack a vehicle in vehicle-only mode.', { preferred: 2 }],
    ],
    'Audio Mix': [
      musicDucking('Ambient Music', 'AmbientDuck', 2),
      musicDucking('Caution Music', 'CautionDuck', 2),
      musicDucking('Combat Music', 'CombatDuck', 1),
      toggle('Dialogue Ducking', 'DuckDialogue',
        'Lower the station to 20% during mission dialogue.',
        'Keep the station at full volume during mission dialogue.', null),
    ],
  },
};

function mapOption(name, key, on, off) {
  const group = toggle(name, key, on, off);
  group[3].installIni = { section: 'Map', folder: 'JC2PanauMapTools' };
  return group;
}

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

function diagnosticsOptions(framework) {
  const enabled = ['Enabled', 'Record diagnostic messages in the mod log.', { Logging: '1' }];
  const disabled = ['Disabled', 'Disable diagnostic logging.', { Logging: '0' }];
  if (!framework) return ['Diagnostic Logging', [disabled, enabled], undefined, { defaultFile: diagnosticsMarker }];
  return ['Diagnostic Logging', [
    disabled,
    ['Errors Only', 'Report failed edits, faults and unexpected exits.', { Logging: 'Errors' }],
    ['Enabled', 'Include startup, asset edits, bindings and fault details.', { Logging: '1' }],
  ], 'Choose what to record in JC2AssetComposition.log.', { defaultFile: diagnosticsMarker }];
}

function frameworkOptions(preview, ini) {
  const settings = [
    ['Asset Mode', [
      ['Normal', 'Merge assets and apply control bindings.', { DiagnosticsOnly: '0' }],
      ['Diagnostics Only', 'Skip asset edits and profile changes. Native plugins remain active.', { DiagnosticsOnly: '1' }],
    ]],
  ];
  settings.push(['Frame Profiler', [
    ['Off', 'Disable the profiler hotkey.', { Profiler: '0' }],
    ['Enable Hotkey', 'Press F10 in game to start or stop a capture. Save short sessions to JC2AssetComposition/Profiles.', { Profiler: '1' }],
  ]]);
  if (/^StagedStartup=/m.test(ini)) settings.push(['Gameplay Startup', [
    ['Normal', 'Start gameplay mods together when the local player is ready.', { StagedStartup: '0' }],
      ['Staged', 'Start workers first, then one gameplay installer every four seconds.', { StagedStartup: '1' }],
  ]]);
  if (/^StartupToasts=/m.test(ini)) settings.push(['Startup Toasts', [
    ['Off', 'Show only failures and timeouts.', { StartupToasts: '0' }],
    ['On', 'Show gameplay mods in startup order with load times.', { StartupToasts: '1' }],
  ]]);
  const dumps = retention => ({ FaultDump: '1', DumpRetention: retention, SampleWorkers: '1' });
  settings.push(['Crash Dumps', [
    ['Disabled', 'Leave dump collection to Windows.', { FaultDump: '0', DumpRetention: 'Latest', SampleWorkers: '0' }],
    ['Keep Latest', 'Replace the previous dump each time.', dumps('Latest')],
    ['Keep Multiple', 'Keep up to 10 dumps per session.', dumps('Multiple')],
    ['Keep All', 'Uncapped. Repeated faults can fill the drive. Not recommended.', dumps('All')],
  ], 'Dumps include worker samples when available and may contain private data. Saved locally per session.']);
  return { Settings: settings, Diagnostics: [preview ? previewDiagnostics() : diagnosticsOptions(true)] };
}

function previewDiagnostics() {
  return ['Diagnostic Logging', [
    ['Enabled', 'Logging is locked on in preview builds.', 'Required'],
    ['Disabled', 'Available in release builds.', 'NotUsable'],
  ], undefined, { locked: true }];
}

function checkCover(file) {
  const png = fs.readFileSync(file);
  assert(png.length >= 33 && png.toString('hex', 0, 8) === '89504e470d0a1a0a' &&
    png.toString('ascii', 12, 16) === 'IHDR' && png.readUInt32BE(16) === 1280 && png.readUInt32BE(20) === 720,
    'Expected a 1280 x 720 PNG cover: ' + file);
}

function build(project, stage, output, id, version) {
  const custom = !Object.hasOwn(mods, project);
  const config = custom ? JSON.parse(fs.readFileSync(path.join(project, 'fomod.json'), 'utf8')) : null;
  const info = custom ? { name: project, version, author: require('../info.json').author,
    category: config.category, description: config.description, requires: config.requires } : metadata(id, version);
  assert(info.category && info.description, 'Missing FOMOD metadata');
  const title = info.name;
  const preview = version.endsWith('-preview');
  const logging = preview;
  const contents = fs.readdirSync(stage, { recursive: true });
  const asi = contents.find(f => f.endsWith('.asi'));
  const assets = ['Asset Composition', 'Panau Map Tools', 'Black Market Weapon Icons'].includes(project);
  const ini = contents.find(f => f.endsWith('.ini') && path.dirname(f) === '.');
  assert(ini, 'Missing root INI');
  const manifest = !assets && contents.find(f => f.endsWith('.jc2mod.json'));
  assert.equal(Boolean(manifest), custom ? Boolean(config.manifest) :
    ['Independent Tether', 'Wingsuit', 'Panau Radio', 'Mesh Crash Fix'].includes(project));
  const coverPath = path.join(project, 'artwork', 'cover.png');
  checkCover(coverPath);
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
  let rows = [{ conditions: '', changes: {}, defaults: true }];
  let nextFlag = 0;
  const flags = new Map();
  function groupXml([name, options, intro, settings = {}], when) {
    if (settings.locked) {
      const entries = options.map(([label, note, type]) =>
        '<plugin name="' + escapeXml(label) + '"><description>' + escapeXml(note) + '</description>' +
        '<image path="' + cover + '"/><typeDescriptor><type name="' +
        type + '"/></typeDescriptor></plugin>');
      return '<group name="' + escapeXml(name) + '" type="SelectExactlyOne"><plugins order="Explicit">' +
        entries.join('\n') + '</plugins></group>';
    }
    const { preferred = 0, requires, defaultFile, installIni } = settings;
    const i = installIni ? null : nextFlag++;
    assert(options[preferred], 'Missing default for ' + name);
    const comparison = intro && options.map(([label, note]) => label + ' - ' + note).join('\n');
    const plugins = options.map(([label, note, changes, vanilla], j) => {
      const selected = j === preferred;
      const suffix = (selected && !requires && !defaultFile ? ' (recommended)' : '') +
        (vanilla ? ' (vanilla)' : '');
      const description = intro ? intro + '\n\n' + comparison : note;
      const type = selected ? 'Recommended' : 'Optional';
      const dependency = requires || defaultFile;
      const fallback = requires ? (j === 0 ? 'NotUsable' : 'Required') : type;
      const active = defaultFile ? (changes.Logging === '1' ? 'Recommended' : 'Optional') : type;
      const descriptor = dependency ?
        '<dependencyType><defaultType name="' + fallback + '"/><patterns><pattern><dependencies operator="And">' +
        '<fileDependency file="' + escapeXml(dependency) + '" state="Active"/></dependencies>' +
        '<type name="' + active + '"/></pattern></patterns></dependencyType>' :
        '<type name="' + type + '"/>';
      let selection = '<conditionFlags><flag name="choice' + i + '">option' + j + '</flag></conditionFlags>';
      if (installIni) {
        const [[key, value]] = Object.entries(changes);
        const source = `fomod/Options/${key}-${value}.ini`;
        fs.writeFileSync(path.join(output, source), `[${installIni.section}]\n${key}=${value}\n`);
        selection = '<files>' + file(source.replaceAll('/', '\\'), `${installIni.folder}\\${key}.ini`) + '</files>';
      }
      return '<plugin name="' + escapeXml(label + suffix) + '"><description>' + escapeXml(description) + '</description>' +
        '<image path="' + cover + '"/>' +
        selection +
        '<typeDescriptor>' + descriptor + '</typeDescriptor></plugin>';
    });
    if (installIni) return '<group name="' + escapeXml(name) + '" type="SelectExactlyOne"><plugins order="Explicit">' +
      plugins.join('\n') + '</plugins></group>';
    options.forEach(([, , changes], j) => {
      for (const [key, value] of Object.entries(changes))
        flags.set(key + '=' + value, '<flagDependency flag="choice' + i + '" value="option' + j + '"/>');
    });
    rows = rows.flatMap(row => when && row.changes[when[0]] !== when[1] ? [row] :
      options.map(([, , changes], j) => ({
      conditions: row.conditions + '<flagDependency flag="choice' + i + '" value="option' + j + '"/>',
      changes: { ...row.changes, ...changes },
      defaults: row.defaults && j === preferred,
    })));
    return '<group name="' + escapeXml(name) + '" type="SelectExactlyOne"><plugins order="Explicit">' +
      plugins.join('\n') + '</plugins></group>';
  }
  const options = custom ? config.pages : mods[project];
  const pages = project === 'Asset Composition' ? frameworkOptions(preview, template) :
    { ...options, Diagnostics: [preview ? previewDiagnostics() : diagnosticsOptions(false)] };
  const steps = Object.entries(pages).flatMap(([page, spec]) => {
    const { when, groups } = Array.isArray(spec) ? { groups: spec } : spec;
    const retained = groups.filter(([label]) => label !== 'Enable Mod');
    if (!retained.length) return [];
    const dependency = when && flags.get(when.join('='));
    assert(!when || dependency, 'Unknown condition for ' + page);
    const visible = when ? '<visible operator="And">' + dependency + '</visible>' : '';
    return '<installStep name="' + escapeXml(page) + '">' + visible + '<optionalFileGroups order="Explicit">' +
      retained.map(group => groupXml(group, when)).join('\n') + '</optionalFileGroups></installStep>';
  });
  const patterns = nextFlag ? rows.map(({ conditions, changes, defaults }, i) => {
    const settings = configure(template, changes);
    if (defaults) assert.equal(settings, template, 'Recommended settings must match source defaults');
    const source = settings === template ? ini : 'fomod\\Options\\' + i + '.ini';
    if (source !== ini) fs.writeFileSync(path.join(output, 'fomod', 'Options', i + '.ini'), settings);
    return '<pattern><dependencies operator="And">' + conditions + '</dependencies><files>' +
      file(source, ini) + '</files></pattern>';
  }) : [];
  const required = assets ? contents.filter(f => f !== ini && fs.statSync(path.join(stage, f)).isFile())
    .map(f => f.replaceAll(path.sep, '\\')) : [asi];
  if (config?.assets) {
    required.push(...contents.filter(f => f !== manifest && path.dirname(f) !== '.' &&
      fs.statSync(path.join(stage, f)).isFile()).map(f => f.replaceAll(path.sep, '\\')));
  }
  if (project === 'Panau Radio') {
    required.push(...['icon-off.png', 'arc.png', 'title.png', 'station.png', 'selection.png',
      'power-on.wav', 'power-off.wav', 'station-change.wav', 'tune.wav']
      .map(name => 'PanauRadio\\Theme\\Default\\' + name));
  }
  if (manifest) required.push(manifest);
  if (!patterns.length) required.push(ini);
  const dependencies = new Set(config?.files ?? []);
  // Runtime dependencies can be installed in the same batch, before any files are deployed.
  if (manifest || config?.framework)
    info.requires = { 'JC2 Asset Composition': '*', ...info.requires };
  const requirements = dependencies.size ? '<moduleDependencies operator="And">' +
    [...dependencies].map(name =>
      '<fileDependency file="' + escapeXml(name) + '" state="Active"/>').join('') + '</moduleDependencies>\n' : '';
  writePackage(output, title, requirements +
    '<requiredInstallFiles>' + required.map(name => file(name)).join('') + '</requiredInstallFiles>\n' +
    (steps.length ? '<installSteps order="Explicit">' + steps.join('\n') + '</installSteps>\n' : '') +
    (patterns.length ? '<conditionalFileInstalls><patterns>' + patterns.join('\n') + '</patterns></conditionalFileInstalls>' : ''),
    info, cover);
  console.log(title + ': ' + rows.length + ' combinations');
}

function buildAssets(project, stage, output, id, version) {
  checkCover(path.join(project, 'artwork', 'cover.png'));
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
  if (mode === '--check-cover') checkCover(args[0]);
  else if (mode === '--assets') buildAssets(...args);
  else build(mode, ...args);
}
module.exports = { writePackage, file };
