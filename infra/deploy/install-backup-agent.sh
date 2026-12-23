#!/bin/sh
# Reinstall the current user's existing daily backup job from a reviewed checkout.
set -eu
umask 077
cd "$(dirname "$0")"
label=org.personalcouncil.next.backup
target="$HOME/Library/LaunchAgents/$label.plist"
dir="$HOME/Library/Application Support/SELF OS Backup"
mkdir -p "$dir" "$HOME/Library/Logs/CouncilNext" "$HOME/Library/LaunchAgents"
. ./site.env
: "${COUNCIL_SSH:?missing backup host}"
stage=$(mktemp -d "$dir/.install.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
# Persist only the SSH destination, never keys, application secrets, or the site address.
export COUNCIL_SSH COUNCIL_SSH_PORT="${COUNCIL_SSH_PORT:-22}"
/usr/bin/python3 - "$label.plist" "$stage" "$dir" <<'PY'
import os, plistlib, shlex, sys
from pathlib import Path
template, stage, directory = map(Path, sys.argv[1:])
(stage / "site.env").write_text("".join(f"{k}={shlex.quote(os.environ[k])}\n" for k in ("COUNCIL_SSH","COUNCIL_SSH_PORT")))
agent = plistlib.loads(template.read_bytes())
agent["ProgramArguments"] = ["/bin/sh", str(directory / "pull-backup.sh")]
for key in ("StandardOutPath", "StandardErrorPath"):
    agent[key] = agent[key].replace("HOME/", str(Path.home()) + "/", 1)
(stage / "agent.plist").write_bytes(plistlib.dumps(agent))
PY
cp pull-backup.sh "$stage/pull-backup.sh"
plutil -lint "$stage/agent.plist" >/dev/null
/bin/sh -n "$stage/pull-backup.sh"
for name in pull-backup.sh site.env; do mv "$stage/$name" "$dir/$name"; done
if [ -f "$target" ]; then cp "$target" "$stage/prior"; fi
gui="gui/$(id -u)"
launchctl bootout "$gui/$label" 2>/dev/null || true
mv "$stage/agent.plist" "$target"
if ! launchctl bootstrap "$gui" "$target"; then
  if [ -f "$stage/prior" ]; then
    mv "$stage/prior" "$target"
    launchctl bootstrap "$gui" "$target"
  fi
  exit 1
fi
echo "Installed $label"
