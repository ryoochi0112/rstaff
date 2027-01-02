#!/usr/bin/env bash
# Online end-to-end install check (AC6'): a plain install, then the
# repo's own installer. Needs network and the claude CLI. NOT part of make verify.
# Runs entirely in a temp HOME / CLAUDE_CONFIG_DIR; never touches the real ~/.claude.
set -euo pipefail

if ! command -v claude >/dev/null 2>&1; then
  echo "e2e-install: claude CLI not found on PATH (this is an online check, not a silent pass)" >&2
  exit 1
fi

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)
tmp=$(cd "$(mktemp -d "${TMPDIR:-/tmp}/rstaff-e2e.XXXXXX")" && pwd -P)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/home" "$tmp/claude-config"
export HOME="$tmp/home" USERPROFILE="$tmp/home" CLAUDE_CONFIG_DIR="$tmp/claude-config"
unset RSTAFF_HOME

fail() { echo "e2e-install FAIL [$1]: $2" >&2; exit 1; }

# Prints "<name> <enabled|disabled>" per installed plugin (name without @marketplace).
list_installed() {
  claude plugin list --json | node -e '
    let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
      const j = JSON.parse(s);
      const arr = Array.isArray(j) ? j : (j.installed || j.plugins || []);
      for (const p of arr) {
        const id = String(p.id || p.name || "");
        console.log(id.split("@")[0] + " " + (p.enabled === false ? "disabled" : "enabled") + " " + id);
      }
    });'
}

echo "== step A: claude plugin install =="
claude plugin marketplace add "$root" || fail "A1 marketplace add (repo)" "could not add $root"
claude plugin install rstaff@rstaff || fail "A2 install rstaff@rstaff" "install failed"
listA=$(list_installed)
echo "$listA"
grep -q '^rstaff enabled ' <<<"$listA" || fail "A3 core enabled" "rstaff is not listed as enabled"
[ "$(grep -c '^rstaff' <<<"$listA")" = 1 ] || fail "A4 exactly one" "expected exactly one rstaff* entry"
if grep -q '^superpowers ' <<<"$listA"; then fail "A5 alone" "superpowers present; rstaff must not need it"; fi

# Step C runs install-apply.sh --install end to end in its own fresh
# HOME + CLAUDE_CONFIG_DIR.
fresh_env() {
  mkdir -p "$tmp/home-$1" "$tmp/claude-config-$1"
  export HOME="$tmp/home-$1" USERPROFILE="$tmp/home-$1" CLAUDE_CONFIG_DIR="$tmp/claude-config-$1"
}

echo "== step C: install-apply.sh --install installs the default plugins =="
fresh_env C
outC=$(bash "$root/install/install-apply.sh" --install 2>&1) || { echo "$outC" >&2; fail "C1 install-apply --install" "installer exited non-zero"; }
listC=$(list_installed)
echo "$listC"
for p in rstaff; do
  grep -q "^$p enabled " <<<"$listC" || fail "C2 all enabled" "$p is not listed as enabled after --install"
done
plugin_list=$(claude plugin list 2>&1) || true
if grep -qi "failed to load" <<<"$plugin_list"; then fail "C4 load" "plugin list reports 'failed to load'"; fi

echo "e2e-install OK"
