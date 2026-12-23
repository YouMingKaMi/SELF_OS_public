import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

test("backup copy verifies each published hash, survives interrupted cloud access and prunes by snapshot date", (t) => {
  const root = mkdtempSync(join(tmpdir(), "backup-copy-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dest = join(root, "iCloud folder");
  const script = join(root, "pull-backup.sh");
  const latest = join(
    root,
    "Library/Application Support/SELF OS Backup/latest",
  );
  copyFileSync("infra/deploy/pull-backup.sh", script);
  writeFileSync(join(root, "site.env"), "COUNCIL_SSH=fixture\n");
  writeFileSync(join(root, "ssh"), '#!/bin/sh\ncat "$HOME/manifest"\n', {
    mode: 0o700,
  });
  writeFileSync(
    join(root, "scp"),
    '#!/bin/sh\nfor target do :; done\ncp "$HOME/data" "$target"\n',
    { mode: 0o700 },
  );
  function run(keep = "2", dir = dest) {
    const result = spawnSync("/bin/sh", [script], {
      env: {
        PATH: root + ":/usr/bin:/bin",
        HOME: root,
        COUNCIL_BACKUP_DIR: dir,
        COUNCIL_BACKUP_KEEP: keep,
      },
      cwd: root,
      encoding: "utf8",
    });
    return result.status;
  }
  const name = (day: number) => "council-202612" + day + "T042100Z.dump";
  function publish(day: number) {
    const data = "snapshot " + day;
    const hash = createHash("sha256").update(data).digest("hex");
    writeFileSync(join(root, "data"), data);
    writeFileSync(join(root, "manifest"), hash + "  " + name(day) + "\n");
  }
  publish(12);
  assert.equal(run("0"), 2);
  assert.equal(run(), 0);
  writeFileSync(join(dest, name(12)), "bad local");
  assert.equal(run(), 0);
  assert.equal(readFileSync(join(dest, name(12)), "utf8"), "snapshot 12");
  publish(13);
  writeFileSync(join(root, "data"), "bad remote");
  assert.equal(run(), 1);
  assert.ok(existsSync(join(latest, name(12))));
  assert.ok(!existsSync(join(dest, name(13))));
  publish(13);
  assert.notEqual(run("2", join(root, "manifest")), 0);
  assert.equal(readFileSync(join(latest, name(13)), "utf8"), "snapshot 13");
  assert.equal(run(), 0);
  const unrelated = join(dest, name(11));
  writeFileSync(unrelated, "unmanaged");
  publish(14);
  assert.equal(run(), 0);
  assert.ok(!existsSync(join(dest, name(12))));
  assert.ok(existsSync(unrelated));
  assert.ok(existsSync(join(dest, name(13))));
  assert.ok(existsSync(join(dest, name(14))));
  assert.equal(
    readFileSync(join(dest, "SHA256SUMS"), "utf8").trim().split("\n").length,
    2,
  );
  writeFileSync(join(root, "manifest"), "a".repeat(64) + "  ../unsafe\n");
  assert.equal(run(), 1);
});

test(
  "backup agent stages a self-contained script without a Documents path or unrelated site secrets",
  {
    skip: process.platform !== "darwin",
  },
  (t) => {
    const root = mkdtempSync(join(tmpdir(), "backup installer & space-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const label = "org.personalcouncil.next.backup";
    const repo = join(root, "Documents/infra/deploy");
    mkdirSync(repo, { recursive: true });
    for (const file of [
      "install-backup-agent.sh",
      "pull-backup.sh",
      label + ".plist",
    ])
      copyFileSync("infra/deploy/" + file, join(repo, file));
    writeFileSync(
      join(repo, "site.env"),
      "COUNCIL_SSH=fixture\nCOUNCIL_SSH_PORT=2222\nCOUNCIL_SITE=secret\n",
    );
    writeFileSync(
      join(root, "launchctl"),
      '#!/bin/sh\necho "$1" >> "$HOME/mock"\n',
      { mode: 0o700 },
    );
    const result = spawnSync(
      "/bin/sh",
      [join(repo, "install-backup-agent.sh")],
      {
        cwd: root,
        env: { HOME: root, PATH: root + ":/usr/bin:/bin" },
        encoding: "utf8",
      },
    );
    assert.equal(result.status, 0, result.stderr);
    const dir = join(root, "Library/Application Support/SELF OS Backup");
    const plist = readFileSync(
      join(root, "Library/LaunchAgents/" + label + ".plist"),
      "utf8",
    );
    assert.doesNotMatch(plist, /Documents|secret/);
    assert.deepEqual(
      [...plist.matchAll(/<key>Hour<\/key>\s*<integer>(\d+)<\/integer>/g)].map((m) => Number(m[1])),
      [13, 19],
    );
    assert.ok(
      plist.includes("Application Support/SELF OS Backup/pull-backup.sh"),
    );
    assert.equal(
      readFileSync(join(dir, "site.env"), "utf8"),
      "COUNCIL_SSH=fixture\nCOUNCIL_SSH_PORT=2222\n",
    );
    assert.equal(
      readFileSync(join(root, "mock"), "utf8"),
      "bootout\nbootstrap\n",
    );
  },
);
