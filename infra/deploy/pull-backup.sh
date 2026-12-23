#!/bin/sh
# Fetch the latest verified server snapshot. The installed copy and its site.env
# live together in Application Support so the background job never needs Documents.
set -eu
umask 077
cd "$(dirname "$0")"
[ ! -f ./site.env ] || . ./site.env
: "${COUNCIL_SSH:?set COUNCIL_SSH in infra/deploy/site.env}"
PORT=${COUNCIL_SSH_PORT:-22}
# Keep background archives separate from files owned by interactive tools.
DEST=${COUNCIL_BACKUP_DIR:-"$HOME/Library/Mobile Documents/com~apple~CloudDocs/个人决策团备份/新版数据库/每日已验证"}
KEEP=${COUNCIL_BACKUP_KEEP:-7}
case "$KEEP" in ''|0*|*[!0-9]*) echo "Invalid backup retention" >&2; exit 2 ;; esac
cache="$HOME/Library/Application Support/SELF OS Backup/latest"
mkdir -p "$cache"
stamp() { date "+%Y-%m-%d %H:%M:%S"; }
checksum() { digest=$(shasum -a 256 < "$1") || return 1; printf '%s\n' "${digest%% *}"; }

# Validate against the hash published by the restore job, including on retries.
remote=$(ssh -p "$PORT" -o BatchMode=yes -o ConnectTimeout=20 "$COUNCIL_SSH" '
  set -eu
  cd /var/backups/council-next
  latest=$(ls -1 council-????????T??????Z.dump | LC_ALL=C sort | tail -1)
  test -s "$latest"
  sha256sum -c "$latest.sha256" >/dev/null
  cat "$latest.sha256"
')
printf '%s\n' "$remote" | LC_ALL=C grep -Eq '^[0-9a-f]{64}  council-[0-9]{8}T[0-9]{6}Z\.dump$' &&
  [ "$(printf '%s\n' "$remote" | wc -l)" -eq 1 ] || { echo "Invalid server archive manifest" >&2; exit 1; }
name=${remote##* }
hash=${remote%% *}
stage=$(mktemp -d "$cache/.pull.XXXXXXXX")
tmp=
trap 'rm -rf "$stage"; if [ -n "$tmp" ]; then rm -f "$tmp"; fi' EXIT
trap 'exit 1' HUP INT TERM
if [ ! -s "$cache/$name" ] || [ "$(checksum "$cache/$name")" != "$hash" ]; then
  scp -q -P "$PORT" -o BatchMode=yes -o ConnectTimeout=20 "$COUNCIL_SSH:/var/backups/council-next/$name" "$stage/data"
  test -s "$stage/data"
  [ "$(checksum "$stage/data")" = "$hash" ] || { echo "Backup checksum mismatch" >&2; exit 1; }
  mv "$stage/data" "$cache/$name"
fi
printf '%s\n' "$remote" > "$stage/manifest"
mv "$stage/manifest" "$cache/SHA256SUMS"
for prior in "$cache"/council-????????T??????Z.dump; do
  if [ -f "$prior" ] && [ "$prior" != "$cache/$name" ]; then rm -f "$prior"; fi
done

# Keep the private local copy even if iCloud is temporarily unavailable.
mkdir -p "$DEST"
cd "$DEST"
local_hash=
if [ -s "$name" ]; then local_hash=$(checksum "$name") || exit 1; fi
if [ "$local_hash" != "$hash" ]; then
  tmp=$(mktemp "./.copy.XXXXXXXX")
  cp "$cache/$name" "$tmp"
  [ "$(checksum "$tmp")" = "$hash" ] || { echo "Local copy checksum mismatch" >&2; exit 1; }
  mv -f "$tmp" "$name"
  tmp=
  echo "$(stamp) copied $name"
else
  echo "$(stamp) verified $name"
fi
# Retain by snapshot date, not the time iCloud last downloaded a file.
tmp=$(mktemp "./.sums.XXXXXXXX")
if [ -f SHA256SUMS ]; then
  awk -v name="$name" '$2 != name && NF == 2' SHA256SUMS > "$tmp"
fi
printf '%s\n' "$remote" >> "$tmp"
LC_ALL=C sort -k2,2r -u "$tmp" > "$stage/all"
head -n "$KEEP" "$stage/all" > "$tmp"
mv "$tmp" SHA256SUMS
tmp=
# Only prune copies previously verified and recorded by this job.
tail -n +$((KEEP + 1)) "$stage/all" | while read -r old_hash old; do
  printf '%s\n' "$old" | LC_ALL=C grep -Eq '^council-[0-9]{8}T[0-9]{6}Z\.dump$' || continue
  if [ -f "$old" ] && [ "$(checksum "$old")" = "$old_hash" ]; then rm -f "./$old"; fi
done
