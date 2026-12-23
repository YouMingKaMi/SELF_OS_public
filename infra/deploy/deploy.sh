#!/bin/sh
#   sh infra/deploy/deploy.sh [all|api|web|gemini|infra|monitor]
# Server details live in infra/deploy/site.env (git-ignored), e.g.
#   COUNCIL_SSH=root@203.0.113.10  COUNCIL_SSH_PORT=22  COUNCIL_SITE=council.example.com:443
set -eu
mode=${1:-all}
gemini=false
case "$mode" in
  all) api=true; web=true; infra=true; monitor=false ;;
  api) api=true; web=false; infra=false; monitor=false ;;
  web) api=false; web=true; infra=false; monitor=false ;;
  gemini) api=false; web=false; infra=false; monitor=false; gemini=true ;;
  infra) api=false; web=false; infra=true; monitor=false ;;
  monitor) api=false; web=false; infra=false; monitor=true ;;
  *) echo "usage: $0 [all|api|web|gemini|infra|monitor]" >&2; exit 2 ;;
esac

fail() { echo "$*" >&2; exit 1; }

cd "$(dirname "$0")/../.."
repo=$(pwd -P)
if "$web" || "$api" || "$gemini"; then
  target_rev=$(git rev-parse --verify HEAD)
  [ "${#target_rev}" -eq 40 ] || fail 'Deployment requires a full 40-character Git SHA.'
  status=$(git status --porcelain --untracked-files=normal)
  [ -z "$status" ] || fail 'Deployment requires a clean Git worktree (including untracked files).'
fi
if [ -f infra/deploy/site.env ]; then . infra/deploy/site.env; fi
if [ "${ALLOW_ROLLBACK:-0}" = 1 ]; then
  case "$mode" in web|api) ;; *) fail 'ALLOW_ROLLBACK=1 requires a single target: web or api.' ;; esac
fi
: "${COUNCIL_SSH:?set COUNCIL_SSH, e.g. root@example.org}"
PORT=${COUNCIL_SSH_PORT:-22}
SSH="ssh -p $PORT -o BatchMode=yes"

remote_release() {
  $SSH "$COUNCIL_SSH" sh -s -- "$@" <<'REMOTE'
set -eu
action=$1
target=$2
base=/opt/council-next
marker=$base/.deployed-$target-rev
pending=$marker.in-progress

fail() { echo "$*" >&2; exit 1; }
read_live_rev() {
  if [ -e "$pending" ] || [ -L "$pending" ]; then
    fail "$target: $pending exists; verify the live release and marker before retrying."
  fi
  if [ ! -e "$marker" ] && [ ! -L "$marker" ]; then
    echo missing
    return
  fi
  [ -f "$marker" ] || fail "$target: invalid marker $marker."
  rev=$(LC_ALL=C awk '
    NR == 1 && length($0) == 40 && $0 ~ /^[0-9a-fA-F]+$/ { rev = $0 }
    END { if (NR != 1 || rev == "") exit 1; print rev }
  ' "$marker") || fail "$target: invalid SHA in $marker."
  printf '%s\n' "$rev"
}

case "$action" in
  read) read_live_rev; exit ;;
  stage) mktemp -d "$base/$target.next.XXXXXXXX"; exit ;;
  discard) rm -rf -- "$3"; exit ;;
esac

candidate=$3
expected_rev=$4
target_rev=$5
next_marker=$marker.next.${candidate##*.}
trap 'rm -rf -- "$candidate"; rm -f -- "$next_marker"' 0
exec 9>"$base/.$target-release.lock"
flock 9
live_rev=$(read_live_rev)
[ "$live_rev" = "$expected_rev" ] ||
  fail "$target: live revision changed from $expected_rev to $live_rev during staging; refresh your branch and retry."
# A transfer can succeed even when the service user cannot traverse the
# uploaded source. Check the public code tree before moving any live file.
unreadable=$(find "$candidate" -mindepth 1 \( -type d ! -perm -005 -o -type f ! -perm -004 \) -print)
[ -z "$unreadable" ] || fail "$target: unreadable staged code; previous release untouched."
if [ "$target" = api ]; then
  [ -f "$candidate/services/api/server.ts" ] || fail 'api: missing entry point.'
fi
chmod 755 "$candidate"
printf '%s\n' "$target_rev" > "$next_marker"

if [ "$target" = web ]; then
  cd "$base/web"
  [ -f "$candidate/index.html" ] && [ -f "$candidate/sw.js" ] || fail 'web: staged entry files are missing.'
  if [ -f index.html ] && [ -f sw.js ]; then
    cp index.html index.html.rollback
    cp sw.js sw.js.rollback
  fi
  printf '%s\n' "$target_rev" > "$pending"
  # Keep old hashed assets available for existing tabs and service workers.
  rsync -a --checksum --exclude=/index.html --exclude=/sw.js "$candidate/" ./
  mv "$candidate/index.html" index.html
  mv "$candidate/sw.js" sw.js
  mv "$next_marker" "$marker"
else
  service=council-next-api
  active=$base/app
  health=http://127.0.0.1:8790/v1/sync-state
  if [ "$target" = gemini ]; then
    # Only update existing code. Do not bootstrap a role, edit Caddy or touch OAuth.
    exec 8>"$base/.api-release.lock"
    flock 8
    [ ! -e "$base/.deployed-api-rev.in-progress" ] &&
      [ "$(cat "$base/.deployed-api-rev")" = "$target_rev" ] &&
      [ -d "$base/app/node_modules" ] && cmp -s "$candidate/package-lock.json" "$base/app/package-lock.json" ||
      fail 'gemini: deploy this exact API revision first.'
    service=council-gemini
    active=$base/gemini
    health=http://127.0.0.1:8792/ai/gemini/mcp
    [ -d "$active" ] && [ -f "$candidate/services/council-gemini/server.ts" ] &&
      systemctl is-active --quiet "$service" || fail 'gemini: existing connector required.'
  else
    [ -f /etc/council-next/api.env ]
  fi
  prior=$active.previous.${candidate##*.}
  failed=$active.failed.${candidate##*.}
  cd "$candidate"
  if [ -d "$base/app/node_modules" ] && cmp -s package-lock.json "$base/app/package-lock.json"; then
    cp -a "$base/app/node_modules" ./
  else
    PATH=/opt/council-next/node/bin:$PATH npm ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error
  fi
  chown -R root:root "$candidate"
  service_ready() {
    attempt=0
    while [ "$attempt" -lt 30 ]; do
      code=$(curl --max-time 2 -s -o /dev/null -w '%{http_code}' "$health" || true)
      if [ "$code" = 401 ] && systemctl is-active --quiet "$service"; then return 0; fi
      attempt=$((attempt+1))
      sleep 1
    done
    return 1
  }
  restart_services() {
    systemctl restart "$service" && service_ready || return 1
    if [ "$target" = api ] && systemctl is-enabled --quiet council-next-query; then
      systemctl restart council-next-query && systemctl is-active --quiet council-next-query || return 1
    fi
  }
  cd "$base"
  printf '%s\n' "$target_rev" > "$pending"
  mv "$active" "$prior"
  if ! mv "$candidate" "$active"; then
    mv "$prior" "$active"
    rm "$pending"
    exit 1
  fi
  if ! restart_services || ! mv "$next_marker" "$marker"; then
    mv "$active" "$failed"
    mv "$prior" "$active"
    restart_services || fail "$target rollback health check failed; verify $pending before retrying."
    rm "$pending"
    fail "$target release failed; previous release restored."
  fi
  echo "Previous $target release: $prior"
fi
rm "$pending"
REMOTE
}

preflight() {
  target=$1
  live_rev=$(remote_release read "$target") || fail "$target: could not verify the live revision."
  if [ "$live_rev" = missing ]; then
    [ "${INIT_DEPLOY_REV:-0}" = 1 ] || fail "$target: live revision marker missing; set INIT_DEPLOY_REV=1 for initialization."
  else
    case "$live_rev" in *[!0123456789abcdefABCDEF]*) fail "$target: invalid live revision from SSH." ;; esac
    [ "${#live_rev}" -eq 40 ] || fail "$target: invalid live revision from SSH."
    if [ "${ALLOW_ROLLBACK:-0}" != 1 ] &&
      ! { git cat-file -e "$live_rev^{commit}" 2>/dev/null && git merge-base --is-ancestor "$live_rev" "$target_rev"; }; then
      fail "$target: live revision $live_rev is not an ancestor of $target_rev; merge or rebase the live revision before deploying."
    fi
  fi
  printf '%s\n' "$live_rev"
}

deploy_release() {
  target=$1
  expected_rev=$2
  shift 2
  candidate=$(remote_release stage "$target")
  suffix=${candidate##*.}
  case "$suffix" in *[!0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz]*) fail "$target: invalid staging path." ;; esac
  [ "${#suffix}" -eq 8 ] && [ "$candidate" = "/opt/council-next/$target.next.$suffix" ] ||
    fail "$target: invalid staging path."
  if ! rsync -az --chmod=Da+rx,Fa+r -e "$SSH" "$@" "$COUNCIL_SSH:$candidate/"; then
    remote_release discard "$target" "$candidate"
    fail "$target: release upload failed."
  fi
  remote_release switch "$target" "$candidate" "$expected_rev" "$target_rev"
  printf 'deployed %s (%s)\n' "$target" "$target_rev"
}

if "$web" || "$api" || "$gemini"; then
  if "$api"; then api_live_rev=$(preflight api); fi
  if "$gemini"; then gemini_live_rev=$(preflight gemini); fi
  if "$web"; then web_live_rev=$(preflight web); fi
  work=$(mktemp -d)
  trap 'rm -rf -- "$work"' 0
  trap 'exit 1' HUP INT TERM
  git archive --format=tar --output="$work/release.tar" "$target_rev"
  # Keep the mktemp directory private. Only the published, tracked code inside
  # it should have normal read/traverse bits, even from a private shell.
  umask 022
  mkdir "$work/source"
  tar -xf "$work/release.tar" -C "$work/source"
  cd "$work/source"
  if "$web"; then
    ln -s "$repo/node_modules" node_modules
    npm run build:web
  fi
fi

if "$monitor"; then
  rsync -az -e "$SSH" infra/deploy/monitor.ts infra/deploy/install-monitor.sh "$COUNCIL_SSH:/opt/council-next/bin/"
  rsync -az -e "$SSH" infra/deploy/council-next-monitor.service \
    infra/deploy/council-next-monitor.timer "$COUNCIL_SSH:/etc/systemd/system/"
  $SSH "$COUNCIL_SSH" '/bin/sh /opt/council-next/bin/install-monitor.sh'
fi
if "$infra"; then
  : "${COUNCIL_SITE:?set COUNCIL_SITE, e.g. council.example.com}"
  rsync -az -e "$SSH" infra/deploy/backup.sh "$COUNCIL_SSH:/opt/council-next/bin/backup.sh"
  rsync -az -e "$SSH" infra/deploy/council-next-api.service infra/deploy/council-next-backup.service \
    infra/deploy/council-next-backup.timer "$COUNCIL_SSH:/etc/systemd/system/"
  sed "s#COUNCIL_SITE#$COUNCIL_SITE#" infra/deploy/council.caddy | $SSH "$COUNCIL_SSH" '
    set -eu
    install -d -m 755 /etc/caddy/self-os-connectors
    install -d -m 750 -o caddy -g caddy /var/log/caddy
    if [ -f /var/log/caddy/council-next.log ]; then chown caddy:caddy /var/log/caddy/council-next.log; fi
    target=/etc/caddy/council.caddy
    if [ -f "$target" ]; then cp "$target" "$target.rollback"; fi
    cat > "$target.new"
    mv "$target.new" "$target"
    if ! runuser -u caddy -- caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile || ! systemctl reload caddy; then
      if [ -f "$target.rollback" ]; then mv "$target.rollback" "$target"; else rm -f "$target"; fi
      exit 1
    fi
    systemctl daemon-reload
    systemctl enable council-next-api
    systemctl enable --now council-next-backup.timer
  '
fi

if "$api"; then
  # Stage the next release while the API serves the prior one.
  deploy_release api "$api_live_rev" \
    --include='/package.json' --include='/package-lock.json' \
    --exclude='*/tests/***' \
    --include='/services/***' --include='/modules/***' --include='/packages/***' \
    --include='/infra/' --include='/infra/migrations/***' \
    --exclude='*' \
    ./
fi

if "$gemini"; then
  deploy_release gemini "$gemini_live_rev" \
    --include='/package.json' --include='/package-lock.json' --exclude='*/tests/***' \
    --include='/services/' --include='/services/council-query/***' --include='/services/council-gemini/***' \
    --include='/modules/***' --include='/packages/***' --exclude='*' ./
fi
if "$web"; then deploy_release web "$web_live_rev" apps/web/dist/; fi
if ! "$web" && ! "$api" && ! "$gemini"; then printf 'deployed %s\n' "$mode"; fi
