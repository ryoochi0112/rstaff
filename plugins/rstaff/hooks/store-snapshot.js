#!/usr/bin/env node
// PreToolUse(Bash): when var/store/ changed since the last copy, copy it into a
// new generation under <git dir>/rstaff-store-snapshots/, so a store that a
// command removes, however the command was spelled, can be copied back. It never
// reads the command and never decides anything. It fails open: an error is one
// stderr line and exit 0, because a backup must never block a Bash call.
'use strict';
const fs = require('fs');
const path = require('path');

const KEEP = 30;
const STALE_TMP_MS = 60 * 60 * 1000;

// { relpath: "size:mtimeNs" } for every regular file and { "relpath/": "dir" } for
// every folder, so an empty folder is copied too, as JSON with sorted keys.
function manifest(store) {
  const entries = [];
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        entries.push([`${r}/`, 'dir']);
        walk(path.join(dir, e.name), r);
      } else if (e.isFile()) {
        const s = fs.statSync(path.join(dir, e.name), { bigint: true });
        entries.push([r, `${s.size}:${s.mtimeNs}`]);
      }
    }
  };
  walk(store, '');
  entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return { entries: entries.map(([r]) => r), json: `{${entries.map(([r, v]) => `${JSON.stringify(r)}:${JSON.stringify(v)}`).join(',')}}` };
}


function snapshot(home, { storeDir, backlogDir, snapshotDir, snapshotGenerations }) {
  const root = snapshotDir(home);
  // A store that is gone must never replace the last good generation.
  if (!root || !fs.statSync(backlogDir(home), { throwIfNoEntry: false })?.isDirectory()) return;
  const store = storeDir(home);
  const { entries, json } = manifest(store);
  const latest = path.join(root, 'latest.json');
  try { if (fs.readFileSync(latest, 'utf8') === json) return; } catch (_) {}

  fs.mkdirSync(root, { recursive: true });
  const name = `${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}`;
  const tmp = path.join(root, `.tmp-${name}`);
  try {
    for (const r of entries) {
      if (r.endsWith('/')) { fs.mkdirSync(path.join(tmp, r), { recursive: true }); continue; }
      fs.mkdirSync(path.dirname(path.join(tmp, r)), { recursive: true });
      fs.copyFileSync(path.join(store, r), path.join(tmp, r), fs.constants.COPYFILE_FICLONE);
    }
    fs.mkdirSync(tmp, { recursive: true });
    fs.renameSync(tmp, path.join(root, name));
  } catch (e) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw e;
  }
  const tmpLatest = path.join(root, `.tmp-latest-${process.pid}.json`);
  fs.writeFileSync(tmpLatest, json);
  fs.renameSync(tmpLatest, latest);

  const gens = snapshotGenerations(root);
  for (const old of gens.slice(0, Math.max(0, gens.length - KEEP))) fs.rmSync(path.join(root, old), { recursive: true, force: true });
  const now = Date.now();
  for (const n of fs.readdirSync(root)) {
    if (!n.startsWith('.tmp-')) continue;
    const p = path.join(root, n);
    if (now - fs.statSync(p, { throwIfNoEntry: false })?.mtimeMs > STALE_TMP_MS) fs.rmSync(p, { recursive: true, force: true });
  }
}

// The requires sit inside the try so that a library that fails to load is one
// warning and exit 0 too.
try {
  const { readEvent, resolveHome } = require('./lib');
  snapshot(resolveHome(readEvent().cwd), require('../scripts/lib-backlog.js'));
} catch (e) {
  try { process.stderr.write(`rstaff: store snapshot skipped: ${e.code || e.message}\n`); } catch (_) {}
}
process.exit(0);
