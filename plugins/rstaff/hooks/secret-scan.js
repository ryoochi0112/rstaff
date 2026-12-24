#!/usr/bin/env node
// Secret detection at the control boundary.
//   mode "file"   -> PreToolUse(Write|Edit|MultiEdit|Bash): deny writing or running known secrets.
//   mode "prompt" -> UserPromptSubmit: block sending a prompt containing secrets.
// Known-prefix patterns only (low false-positive). Adapted from ECC's
// before-submit-prompt secret scan. See THIRD_PARTY.md.
'use strict';
// Errors thrown at run time (including a failure to load ./lib): file mode asks,
// as for a malformed event; prompt mode cannot ask, so it warns and passes.
// Written without ./lib so it works when ./lib is the failure. A syntax error in
// this file, or a throw inside the handler, still fails open (SECURITY.md).
process.on('uncaughtException', (e) => {
  const why = `secret-scan internal error (${e && e.message})`;
  if ((process.argv[2] || 'file') === 'prompt') {
    try { process.stderr.write(`rstaff: ${why}; passing without scanning\n`); } catch (_) {}
  } else {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: {
      hookEventName: 'PreToolUse', permissionDecision: 'ask',
      permissionDecisionReason: `rstaff ${why}; confirm the tool request before continuing.`,
    } }));
  }
  process.exit(0);
});
const { readEventStrict, warn, denyTool, askTool, blockPrompt, pass } = require('./lib');
const PATTERNS = require('./secret-patterns');

const mode = process.argv[2] || 'file';
const { event: ev, malformed } = readEventStrict();
if (malformed) {
  if (mode === 'prompt') {
    // Deliberate documented residual (spec §7): UserPromptSubmit cannot ask,
    // and blocking malformed input would lock the operator out.
    warn('secret-scan received a malformed event in prompt mode; passing without scanning');
    pass();
  }
  askTool('rstaff: malformed event input; confirm the tool request before continuing.');
}

let text = '';
if (mode === 'prompt') {
  text = ev.prompt || ev.user_prompt || '';
} else {
  const ti = ev.tool_input || {};
  text = [ti.content, ti.new_string, ti.replacement, ti.text, ti.command].filter(Boolean).join('\n');
  if (Array.isArray(ti.edits)) text += '\n' + ti.edits.map((e) => e && e.new_string).filter(Boolean).join('\n');
}
if (!text) pass();

for (const [re, label] of PATTERNS) {
  if (re.test(text)) {
    const reason = `rstaff secret-scan: a possible ${label} was detected. Do not commit or send live credentials — use an env var or secret manager. If this is a false positive (placeholder/example), rephrase so it doesn't match a real key format.`;
    if (mode === 'prompt') blockPrompt(reason);
    denyTool(reason);
  }
}
pass();
