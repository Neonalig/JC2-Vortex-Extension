const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');

function toggle(label, key, description, defaultOn = true) {
  const values = defaultOn ? [1, 0] : [0, 1];
  return [label, values.map(value => [value ? 'Enabled' : 'Disabled', description, { [key]: String(value) }])];
}

const logging = toggle('Diagnostic Logging', 'Logging', 'Write a plugin log beside JustCause2.exe.', false);
const mods = {
  'Independent Tether': ['Independent Tether', [
    toggle('Retract Tether', 'Retraction', 'Allow manual retraction of a dual tether.'),
    ['Retraction Speed', ['12.0', '6.0', '18.0'].map(v => [parseFloat(v) + ' m/s', 'Maximum retraction speed.', { RetractionSpeed: v }])],
    toggle('Initial Tug', 'InitialTug', 'Apply the initial impulse when tethering props and vehicles.'),
    logging,
  ]],
  'Parachute Momentum Fix': ['Wingsuit', [
    ['Momentum', [
      ['Glide Carry', 'Preserve forward momentum after a mid-reel launch.', { Mode: 'GlideCarry' }],
      ['Native', 'Keep stock momentum.', { Mode: 'Native' }],
      ['Pre-Release', 'Carry horizontal velocity from before release.', { Mode: 'PreRelease' }],
      ['Threshold', 'Restore speed only after losing more than half.', { Mode: 'Threshold' }],
    ]],
    ['Parachute Grapple', [
      ['Stock Pull', 'Use the normal pull with the chute open.', { RopeGrapple: '0', BalancedGlide: '1' }],
      ['Rope Swing', 'Swing from fixed anchors and trade speed for lift.', { RopeGrapple: '1', BalancedGlide: '1' }],
      ['Rope Only', 'Swing from fixed anchors with stock glide steering.', { RopeGrapple: '1', BalancedGlide: '0' }],
    ]],
    toggle('Native Reel In', 'NativeReelIn', 'Restore the Reel In prompt while parachuting.', false),
    ['Wingsuit', [
      ['Standard', 'Enable unpowered flight.', { 'Wingsuit.Enabled': '1', 'WingsuitBooster.Enabled': '0' }],
      ['Powered', 'Enable powered launch and boost.', { 'Wingsuit.Enabled': '1', 'WingsuitBooster.Enabled': '1' }],
      ['Disabled', 'Keep parachute changes only. Omit the Wingsuit Controls page.', { 'Wingsuit.Enabled': '0', 'WingsuitBooster.Enabled': '0' }],
    ]],
    logging,
  ]],
  'Falling Control': ['Falling Control', [
    toggle('Speed-Based Entry', 'SpeedBasedEntry', 'Enter freefall based on downward speed. Disable for stock entry.'),
    ['Entry Speed', ['16', '12', '20'].map(v => [v + ' m/s', 'Downward speed required for speed-based entry.', { EntrySpeed: v }])],
    toggle('Freefall Camera', 'FreefallCamera', 'Allow full horizontal orbit and smooth turns.'),
    logging,
  ]],
  'Mesh Crash Fix': ['JC2 Bug Fixes', [
    toggle('Decal Vertices', 'DecalVertexReads', 'Skip unreadable decal triangles.'),
    toggle('Indexed Decals', 'IndexedDecalVertexReads', 'Skip invalid indexed decal vertices.'),
    toggle('Tree Resources', 'TreeResources', 'Handle missing tree debris and effects.'),
    toggle('Expired References', 'ExpiredWeaponReferences', 'Skip expired references during game updates.'),
  ]],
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

function writePackage(dir, name, body) {
  const folder = path.join(dir, 'fomod');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'info.xml'), '<fomod><Name>' + name + '</Name></fomod>');
  fs.writeFileSync(path.join(folder, 'ModuleConfig.xml'),
    '<config xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://qconsulting.ca/fo3/ModConfig5.0.xsd">\n' +
    '<moduleName>' + name + '</moduleName>\n' + body + '\n</config>');
}

const file = (src, dest = src) => '<file source="' + src + '" destination="' + dest + '"/>';

function build(project, stage, output) {
  const [title, groups] = mods[project];
  const contents = fs.readdirSync(stage, { recursive: true });
  const asi = contents.find(f => f.endsWith('.asi'));
  const ini = asi.replace(/\.asi$/, '.ini');
  const manifest = contents.find(f => f.endsWith('.jc2mod.json'));
  assert.equal(Boolean(manifest), ['Independent Tether', 'Parachute Momentum Fix'].includes(project));
  const template = fs.readFileSync(path.join(stage, ini), 'utf8');
  fs.mkdirSync(path.join(output, 'Options'), { recursive: true });
  for (const source of [asi, manifest].filter(Boolean)) {
    fs.mkdirSync(path.dirname(path.join(output, source)), { recursive: true });
    fs.copyFileSync(path.join(stage, source), path.join(output, source));
  }
  let rows = [{ conditions: '', changes: {} }];
  const xml = groups.map(([name, options], i) => {
    const plugins = options.map(([label, description], j) =>
      '<plugin name="' + label + '"><description>' + description + '</description>' +
      '<conditionFlags><flag name="choice' + i + '">option' + j + '</flag></conditionFlags>' +
      '<typeDescriptor><type name="' + (j ? 'Optional' : 'Recommended') + '"/></typeDescriptor></plugin>');
    rows = rows.flatMap(row => options.map(([, , changes], j) => ({
      conditions: row.conditions + '<flagDependency flag="choice' + i + '" value="option' + j + '"/>',
      changes: { ...row.changes, ...changes },
    })));
    return '<group name="' + name + '" type="SelectExactlyOne"><plugins order="Explicit">' +
      plugins.join('\n') + '</plugins></group>';
  });
  const patterns = rows.map(({ conditions, changes }, i) => {
    const source = 'Options\\' + i + '.ini';
    const settings = configure(template, changes);
    if (!i) assert.equal(settings, template, 'Recommended settings must match source defaults');
    fs.writeFileSync(path.join(output, source), settings);
    const controls = manifest && changes['Wingsuit.Enabled'] !== '0' ? file(manifest) : '';
    return '<pattern><dependencies operator="And">' + conditions + '</dependencies><files>' +
      file(source, ini) + controls + '</files></pattern>';
  });
  writePackage(output, title,
    '<requiredInstallFiles>' + file(asi) + '</requiredInstallFiles>\n' +
    '<installSteps order="Explicit"><installStep name="Configure ' + title +
    '"><optionalFileGroups order="Explicit">' + xml.join('\n') + '</optionalFileGroups></installStep></installSteps>\n' +
    '<conditionalFileInstalls><patterns>' + patterns.join('\n') + '</patterns></conditionalFileInstalls>');
  console.log(title + ': ' + rows.length + ' combinations');
}

if (require.main === module) build(...process.argv.slice(2));
module.exports = { writePackage, file };
