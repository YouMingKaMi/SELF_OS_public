import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (file: string) => readFileSync(new URL("../../" + file, import.meta.url), "utf8");

test("native versions agree across Android, Mac, iPhone, widget and project generator", () => {
  const build = read("apps/android/app/build.gradle.kts");
  const version = build.match(/versionName = "(\d+\.\d+\.\d+)"/)?.[1];
  const number = build.match(/versionCode = (\d+)/)?.[1];
  assert.ok(version && number);
  assert.equal(read("scripts/build-android-apk.sh").match(/^version=(.+)$/m)?.[1], version);
  const mac = read("apps/macos/Info.plist");
  assert.equal(mac.match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)/)?.[1], version);
  assert.equal(mac.match(/<key>CFBundleVersion<\/key>\s*<string>([^<]+)/)?.[1], number);
  for (const [file, count] of [
    ["scripts/generate-ios-studio-project.py", 2],
    ["apps/ios/CouncilStudio.xcodeproj/project.pbxproj", 4],
  ] as const) {
    const values = [...read(file).matchAll(/MARKETING_VERSION = ([^;]+); CURRENT_PROJECT_VERSION = (\d+);/g)];
    assert.equal(values.length, count, file);
    for (const match of values) assert.deepEqual(match.slice(1), [version, number], file);
  }
});
