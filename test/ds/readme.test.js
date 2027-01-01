'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const ROOT = path.resolve(__dirname, '../..');

function dsSection() {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const start = readme.indexOf('## Data scientist quick start');
  assert.ok(start >= 0, 'README has the DS quick start heading');
  const rest = readme.slice(start + 1);
  const end = rest.indexOf('\n## ');
  return end < 0 ? rest : rest.slice(0, end);
}

test('README DS quick start installs the plugin and names the gate without a control repo', () => {
  const section = dsSection();
  const installAt = section.indexOf('claude plugin install rstaff-ds@rstaff');
  const startAt = section.indexOf('cd <analysis-path> && claude');
  assert.ok(installAt >= 0, 'DS section installs rstaff-ds');
  assert.ok(startAt > installAt, 'DS section starts claude in the analysis folder after the install');
  assert.match(section, /notebook gate/);
  assert.doesNotMatch(section, /RSTAFF_HOME|\/rstaff:setup/);
});
