const fs = require('node:fs');
const path = require('node:path');

function escapeXml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function writePackage(dir, name, body, info, cover) {
  const folder = path.join(dir, 'fomod');
  fs.mkdirSync(folder, { recursive: true });
  const details = info ? [
    '<Author>' + escapeXml(info.author) + '</Author>',
    ...Object.entries(info.requires ?? {}).map(([name, range]) =>
      '<Requires name="' + escapeXml(name) + '" versionMatch="' + escapeXml(range) + '"/>'),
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

module.exports = { escapeXml, writePackage, file };
