'use strict';
// Internal paths and handoff markers that must never reach a community file such
// as CHANGELOG.md. community-files.test.js enforces it on the files, and the
// release draft keeps a merged PR title only when it does not match.
const FORBIDDEN_CONTENT = /var\/store\/|backlog\/|roadmaps\/|profiles\/|specs\/|docs\/research|HANDOFF|LEARNINGS/;

module.exports = { FORBIDDEN_CONTENT };
