import assert from "node:assert/strict";
import { execFileSync, spawnSync, type SpawnSyncReturns } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";

const script = "infra/deploy/deploy.sh";
const targets = ["web", "api"] as const;

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "deploy-guard-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, "repo");
  const remote = join(root, "remote");
  const bin = join(root, "bin");
  const tmp = join(root, "tmp");
  mkdirSync(tmp);
  const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: root, TMPDIR: tmp, GIT_CONFIG_NOSYSTEM: "1", REMOTE: remote };
  function put(path: string, data: string, mode?: number) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data, { mode });
  }
  function fake(name: string, body: string) {
    put(join(bin, name), `#!/bin/sh\nset -eu\n${body}\n`, 0o755);
  }
  function git(...args: string[]) {
    return execFileSync("git", args, { cwd: repo, env, encoding: "utf8" }).trim();
  }

  put(join(repo, ".gitignore"), ".env\nnode_modules/\ninfra/deploy/site.env\n");
  put(join(repo, "package-lock.json"), "{}\n");
  put(join(repo, "services/release"), "first");
  mkdirSync(join(repo, "infra/deploy"), { recursive: true });
  copyFileSync(new URL(`../../${script}`, import.meta.url), join(repo, script));
  git("init", "-q", "--template=");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.invalid");
  git("add", ".");
  git("commit", "-qm", "first");
  const first = git("rev-parse", "HEAD");
  put(join(repo, "services/release"), "second");
  git("commit", "-qam", "second");
  const head = git("rev-parse", "HEAD");
  const divergent = git("commit-tree", "HEAD^{tree}", "-p", first, "-m", "divergent");
  put(join(repo, "infra/deploy/site.env"), "COUNCIL_SSH=fixture\n");
  put(join(repo, "services/.env"), "ignored local config");
  put(join(repo, ".env"), "ignored local config");
  mkdirSync(join(repo, "node_modules"));

  put(join(remote, "etc/api.env"), "fixture");
  put(join(remote, "app/services/release"), "old API");
  put(join(remote, "web/index.html"), "old HTML");
  put(join(remote, "web/sw.js"), "old worker");
  put(join(remote, "web/favicon.svg"), "old icon");
  put(join(remote, "web/assets/old.js"), "old hashed asset");

  fake("ssh", `
[ "$1 $2 $3 $4 $5 $6 $7 $8" = '-p 22 -o BatchMode=yes fixture sh -s --' ]
shift 8
touch "$REMOTE/ssh-called"
case "$1:\${SSH_READ:-}" in read:fail) exit 255 ;; read:empty) exit 0 ;; esac
body=$(sed -e "s|/opt/council-next|$REMOTE|g" -e "s|/etc/council-next|$REMOTE/etc|g")
export TARGET=$2
case "$1" in
  switch|discard)
    action=$1
    candidate="$REMOTE/\${3##*/}"
    shift 3
    set -- "$action" "$TARGET" "$candidate" "$@"
    ;;
esac
out=$(sh -c "$body" remote "$@")
if [ "$1" = stage ]; then printf '/opt/council-next/%s\\n' "\${out##*/}"
elif [ -n "$out" ]; then printf '%s\\n' "$out"; fi`);

  fake("rsync", `
while [ "$#" -gt 2 ]; do
  case "$1" in -e) shift ;; esac
  shift
done
case "$2" in
  fixture:/opt/council-next/web.next.*/|fixture:/opt/council-next/api.next.*/)
    destination="$REMOTE/\${2#fixture:/opt/council-next/}"
    [ -d "$destination" ]
    case "$2" in
      */web.next.*) cp -R "$1". "$destination" ;;
      */api.next.*)
        [ ! -e "$1/.env" ] && [ ! -e "$1/services/.env" ] && [ ! -d "$1/.git" ]
        cp -R "$1/services" "$1/package-lock.json" "$destination"
        ;;
    esac
    ;;
  ./)
    [ -f "$REMOTE/.deployed-web-rev.in-progress" ]
    cp -R "$1/assets" "$1/favicon.svg" .
    ;;
  *) exit 2 ;;
esac`);

  fake("npm", `if [ "$1" = ci ]; then mkdir node_modules; exit; fi
[ "$*" = 'run build:web' ] && [ -L node_modules ] && [ ! -e .env ] && [ ! -d .git ]
mkdir -p apps/web/dist/assets
for file in index.html sw.js favicon.svg assets/new.js; do cp services/release "apps/web/dist/$file"; done`);
  fake("flock", `test "$1" = 9
test -e "$REMOTE/.$TARGET-release.lock"
if [ -n "\${RACE_REV:-}" ]; then
  printf '%s\\n' "$RACE_REV" > "$REMOTE/.deployed-$TARGET-rev"
fi`);
  fake("chown", "exit 0");
  fake("systemctl", `test "$1" != is-enabled`);
  fake("sleep", "exit 0");
  fake("curl", `if [ "\${FAIL_API_HEALTH:-0}" = 1 ] && [ "$(cat "$REMOTE/app/services/release")" = second ]; then
  printf 503
else
  printf 401
fi`);

  return {
    repo, remote, tmp, first, head, divergent, git,
    marker: (target: string) => join(remote, `.deployed-${target}-rev`),
    deploy(target: string, flags: Record<string, string> = {}) {
      const result = spawnSync("sh", [join(repo, script), target], {
        cwd: root, env: { ...env, ...flags }, encoding: "utf8", timeout: 10000,
      });
      if (result.error) throw result.error;
      return result;
    },
  };
}

function rejected(result: SpawnSyncReturns<string>, reason: RegExp) {
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, reason);
  assert.doesNotMatch(result.stdout, /^deployed /m);
}

const read = (path: string) => readFileSync(path, "utf8");

test("deploy rejects untracked, unstaged and staged changes before SSH", (t) => {
  const { repo, remote, deploy, git } = fixture(t);
  const path = join(repo, "untracked");
  writeFileSync(path, "dirty");
  rejected(deploy("web"), /clean Git worktree/);
  rmSync(path);
  writeFileSync(join(repo, "services/release"), "dirty");
  rejected(deploy("api"), /clean Git worktree/);
  git("add", "services/release");
  rejected(deploy("all"), /clean Git worktree/);
  assert.equal(existsSync(join(remote, "ssh-called")), false);
});

test("deploy initializes missing target markers only with opt-in", (t) => {
  const { deploy, marker, head } = fixture(t);
  for (const target of targets) {
    rejected(deploy(target), /marker missing.*INIT_DEPLOY_REV=1/);
    const result = deploy(target, { INIT_DEPLOY_REV: "1" });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes(`deployed ${target} (${head})\n`));
    assert.equal(read(marker(target)), `${head}\n`);
  }
});

test("deploy fails closed on SSH errors, invalid SHA or an in-progress marker", (t) => {
  const { deploy, marker, first } = fixture(t);
  const options = { INIT_DEPLOY_REV: "1", ALLOW_ROLLBACK: "1" };
  rejected(deploy("web", { ...options, SSH_READ: "fail" }), /could not verify/);
  rejected(deploy("web", { ...options, SSH_READ: "empty" }), /invalid live revision/);
  for (const invalid of ["", "short", "g".repeat(40), `${first}\n\n`]) {
    writeFileSync(marker("web"), invalid);
    rejected(deploy("web", options), /invalid SHA/);
  }
  writeFileSync(marker("web"), `${first}\n`);
  writeFileSync(`${marker("web")}.in-progress`, "interrupted");
  rejected(deploy("web", options), /in-progress exists; verify/);
});

test("only a single-target rollback can bypass the ancestor check", (t) => {
  const { deploy, marker, head, divergent } = fixture(t);
  rejected(deploy("all", { ALLOW_ROLLBACK: "1" }), /requires a single target/);
  for (const target of targets) {
    writeFileSync(marker(target), `${divergent}\n`);
    rejected(deploy(target), new RegExp(`${divergent}.*merge or rebase`));
    const result = deploy(target, { ALLOW_ROLLBACK: "1" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(read(marker(target)), `${head}\n`);
  }
});

test("deploy promotes a snapshot built from the descendant and clears progress markers", (t) => {
  const { deploy, marker, first, head, remote, tmp } = fixture(t);
  for (const target of targets) {
    writeFileSync(marker(target), `${first}\n`);
    const result = deploy(target);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes(`deployed ${target} (${head})\n`));
    assert.equal(read(marker(target)), `${head}\n`);
    assert.equal(existsSync(`${marker(target)}.in-progress`), false);
  }
  assert.equal(read(join(remote, "web/index.html")), "second");
  assert.equal(read(join(remote, "web/sw.js")), "second");
  assert.equal(read(join(remote, "web/assets/old.js")), "old hashed asset");
  assert.equal(read(join(remote, "app/services/release")), "second");
  assert.deepEqual(readdirSync(tmp), []);
});

test("deploy compares the revision under each target lock after upload", (t) => {
  const { deploy, marker, first, divergent, remote } = fixture(t);
  for (const target of targets) {
    writeFileSync(marker(target), `${first}\n`);
    rejected(deploy(target, { RACE_REV: divergent }), new RegExp(`live revision changed.*${divergent}`));
    assert.equal(read(marker(target)), `${divergent}\n`);
    assert.equal(existsSync(`${marker(target)}.in-progress`), false);
    assert.equal(readdirSync(remote).some((file) => file.startsWith(`${target}.next.`)), false);
  }
  assert.equal(read(join(remote, "web/index.html")), "old HTML");
  assert.equal(read(join(remote, "web/favicon.svg")), "old icon");
  assert.equal(read(join(remote, "app/services/release")), "old API");
});

test("unhealthy API release restores the previous app and revision", (t) => {
  const { deploy, marker, first, remote } = fixture(t);
  writeFileSync(marker("api"), `${first}\n`);
  rejected(deploy("api", { FAIL_API_HEALTH: "1" }), /previous release restored/);
  assert.equal(read(marker("api")), `${first}\n`);
  assert.equal(read(join(remote, "app/services/release")), "old API");
  assert.equal(existsSync(`${marker("api")}.in-progress`), false);
});
