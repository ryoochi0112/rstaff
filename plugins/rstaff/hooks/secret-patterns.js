// Known-prefix secret patterns, [regex, label]. secret-scan.js blocks them at the
// control boundary; lib-memory.js keeps them out of the memory store. A library,
// not a hook: nothing in hooks.json runs it.
'use strict';

module.exports = [
  [/sk-ant-[A-Za-z0-9_\-]{20,}/, 'Anthropic API key'],
  [/sk-(?:proj-)?[A-Za-z0-9]{20,}/, 'OpenAI API key'],
  // Cursor CURSOR_API_KEY: prefix `crsr_` + 64 alphanumerics (confirmed 2026-07-21).
  // KEEP even though rstaff dropped the cursor adapter (2026-08-01): this scanner
  // guards the operator's whole machine, not just backends rstaff calls. A key can
  // still sit in a dotfile or transcript long after the integration is gone —
  // which is exactly the case that motivated removing it from settings.json.
  [/crsr_[A-Za-z0-9]{32,}/, 'Cursor API key'],
  [/gh[posru]_[A-Za-z0-9]{30,}/, 'GitHub token'],
  [/github_pat_[A-Za-z0-9_]{30,}/, 'GitHub fine-grained PAT'],
  [/AKIA[0-9A-Z]{16}/, 'AWS access key id'],
  [/AIza[0-9A-Za-z_\-]{35}/, 'Google API key'],
  [/xox[baprs]-[A-Za-z0-9-]{10,}/, 'Slack token'],
  [/-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/, 'private key block'],
  // NB: deliberately no broad JWT/base64 pattern — known-prefix only, to keep
  // false positives near-zero for an always-on hook (see docs/SECURITY.md).
];
