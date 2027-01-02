'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { manifestPath } = require('./lib-eval-copy.js');

// Trigger cases run beside the skills a real install competes with: every plugin in
// this repo's marketplace, every peer any rstaff manifest lists in `dependencies`, and
// every peer a case names in a `sibling:<plugin>:<skill>` tag, minus the plugin under test. Marketplace plugins with a local source resolve from
// this tree; peers resolve from the Claude plugin cache. A missing one fails the run.

// Where a peer named only in a sibling tag comes from.
const PEER_MARKETPLACES = { superpowers: 'superpowers-marketplace', pstack: 'cursor-plugins' };

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function pluginsHome(env) {
  if (env.RSTAFF_PLUGINS_HOME) return path.resolve(env.RSTAFF_PLUGINS_HOME);
  return path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'plugins');
}

// [{ id, name, marketplace, sourceDir? }] sorted by id; sourceDir only for local sources.
function competitorSet(repo, underTest) {
  const market = readJson(path.join(repo, '.claude-plugin', 'marketplace.json'));
  if (!market || !Array.isArray(market.plugins)) throw new Error('competitors: .claude-plugin/marketplace.json is missing or unreadable');
  const byId = new Map();
  const add = (name, marketplace, sourceDir) => {
    const id = `${name}@${marketplace}`;
    if (name !== underTest && !byId.has(id)) byId.set(id, { id, name, marketplace, ...(sourceDir ? { sourceDir } : {}) });
  };
  for (const p of market.plugins) {
    const local = typeof p.source === 'string' && p.source.startsWith('./');
    add(p.name, market.name, local ? path.resolve(repo, p.source) : undefined);
  }
  const pluginsDir = path.join(repo, 'plugins');
  const dirs = fs.existsSync(pluginsDir) ? fs.readdirSync(pluginsDir).sort() : [];
  for (const d of dirs) {
    for (const dep of readJson(path.join(pluginsDir, d, '.claude-plugin', 'plugin.json'))?.dependencies || []) {
      const [name, marketplace = market.name] = String(dep).split('@');
      if (marketplace !== market.name) add(name, marketplace);
    }
  }
  const local = new Set([...dirs, ...market.plugins.map((p) => p.name)]);
  for (const file of fs.globSync('plugins/*/evals/*/*/case.yaml', { cwd: repo })) {
    for (const tag of readJson(path.join(repo, file))?.tags || []) {
      const [, name] = /^sibling:([^:]+):/.exec(tag) || [];
      if (!name || local.has(name)) continue;
      if (!PEER_MARKETPLACES[name]) throw new Error(`competitors: ${file} has the tag ${tag}, but PEER_MARKETPLACES does not say where ${name} comes from`);
      add(name, PEER_MARKETPLACES[name]);
    }
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
}

// Splits the set into found ({ ...entry, dir, version }) and missing ({ ...entry, reason }).
function resolveCompetitors(set, home) {
  const installed = readJson(path.join(home, 'installed_plugins.json'))?.plugins || {};
  const found = [];
  const missing = [];
  for (const c of set) {
    if (c.sourceDir) {
      const manifest = readJson(manifestPath(c.sourceDir));
      if (manifest) found.push({ ...c, dir: c.sourceDir, version: manifest.version || 'unversioned' });
      else missing.push({ ...c, reason: `no plugin manifest at ${c.sourceDir}` });
      continue;
    }
    const entry = (installed[c.id] || []).find((e) => e.installPath && fs.existsSync(e.installPath));
    if (!entry) { missing.push({ ...c, reason: `not in the plugin cache at ${home}` }); continue; }
    const version = entry.version || readJson(manifestPath(entry.installPath))?.version || 'unversioned';
    found.push({ ...c, dir: entry.installPath, version });
  }
  return { found, missing };
}

function describe(found) {
  return found.map((c) => `${c.id} ${c.version}`).join(', ');
}

function missingMessage(missing) {
  return missing.map((c) => `competitor ${c.id} is missing (${c.reason}); install it with: /plugin install ${c.id}`);
}

// The Skill tool calls in a stream-json trace, in order: [{ skill, denied }]. A call is
// denied when a permission_denied event names its tool_use_id.
function skillCalls(traceText) {
  const calls = [];
  const denied = new Set();
  for (const line of traceText.split('\n')) {
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (event?.type === 'system' && event.subtype === 'permission_denied') denied.add(event.tool_use_id);
    if (event?.type !== 'assistant' || !Array.isArray(event.message?.content)) continue;
    for (const c of event.message.content) {
      if (c.type === 'tool_use' && c.name === 'Skill') calls.push({ id: c.id, skill: String(c.input?.skill ?? c.input?.command ?? 'unknown') });
    }
  }
  return calls.map((c) => ({ skill: c.skill, denied: denied.has(c.id) }));
}

// The first Skill call that was not denied: a denied call never ran, so it did not win.
// With no granted call the result is 'none', plus the denied skills if there were any.
function winner(calls) {
  const granted = calls.find((c) => !c.denied);
  if (granted) return granted.skill;
  const refused = calls.filter((c) => c.denied).map((c) => c.skill);
  return refused.length ? `none (denied: ${refused.join(', ')})` : 'none';
}

const firstSkillCall = (traceText) => winner(skillCalls(traceText));

// Appends the run's first granted Skill call to every Skill tool_used grader explanation,
// so a run where the target skill did not fire names the skill that did (or none). Text
// only: no verdict or score changes. Returns [{ before, after }] in report order (cases,
// runs, graders) for every explanation.
function annotateWinners(aggregate, readTrace) {
  const explanations = [];
  for (const c of aggregate?.cases || []) {
    const skillGraders = new Set((c.graders || [])
      .filter((g) => g.type === 'tool_used' && g.config?.tool === 'Skill').map((g) => g.name));
    for (const run of c.arms?.with || []) {
      let won = null;
      for (const g of run.graders || []) {
        const before = g.explanation ?? '';
        if (skillGraders.has(g.name)) {
          if (won === null) {
            let trace = null;
            try { trace = readTrace(run.tracePath); } catch { /* reported below */ }
            won = trace === null ? 'unknown (trace unreadable)' : firstSkillCall(trace);
          }
          g.explanation = `${before}; first Skill call: ${won}`;
        }
        explanations.push({ before, after: g.explanation ?? '' });
      }
    }
  }
  return explanations;
}

const ENTITIES = { lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", amp: '&' };
const unescapeHtml = (s) => s.replace(/&(lt|gt|quot|apos|#39|amp);/g, (_, e) => ENTITIES[e]);
const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Rewrites the report's explanation paragraphs only when they match the aggregate one
// for one, in order. Returns null, so the caller leaves the report alone, otherwise.
function patchReport(html, explanations) {
  const re = /<p class="explanation">([\s\S]*?)<\/p>/g;
  const found = [...html.matchAll(re)];
  if (found.length !== explanations.length) return null;
  if (found.some((m, i) => unescapeHtml(m[1]) !== explanations[i].before)) return null;
  let i = 0;
  return html.replace(re, (whole, text) => {
    const { before, after } = explanations[i++];
    return after === before ? whole : `<p class="explanation">${text}${escapeHtml(after.slice(before.length))}</p>`;
  });
}

module.exports = {
  pluginsHome, competitorSet, resolveCompetitors, describe, missingMessage,
  firstSkillCall, annotateWinners, patchReport,
};
