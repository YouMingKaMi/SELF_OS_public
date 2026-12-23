import AppKit
import Darwin
import Foundation

@main
enum CheckAppLock {
  static func expect(_ failure: LockFailure, _ action: () throws -> Void) {
    do {
      try action()
      fatalError("accepted \(failure)")
    } catch { precondition((error as? LockFailure) == failure) }
  }
  static func main() throws {
    let content = AppLockShieldGeometry.windowFrame(
      windowBounds: CGRect(x: 100, y: 100, width: 800, height: 600), primaryScreenHeight: 1000)
    precondition(content == CGRect(x: 100, y: 300, width: 800, height: 600))
    let small = AppLockShieldGeometry.windowFrame(
      windowBounds: CGRect(x: -200, y: 40, width: 480, height: 320), primaryScreenHeight: 1000)
    precondition(small == CGRect(x: -200, y: 640, width: 480, height: 320))
    let folder = URL(fileURLWithPath: CommandLine.arguments[1]).appendingPathComponent("isolated")
    let store = LockStore(folder: folder)
    let day = Int(ISO8601DateFormatter().date(from: "2026-12-16T16:00:00Z")!.timeIntervalSince1970)
    let now = day + 3600
    let midnight = day + 86400
    let id = "org.example.a"
    let b = "org.example.b"
    func rule(
      _ n: Int?, _ m: Int?, _ mode: LockRule.Mode = .all, domains: [String] = [],
      app: String = "org.example.a", clock: Int? = nil
    ) -> LockRule {
      LockRule(
        appID: app, domains: domains, mode: mode, pomodoros: n, minutes: m, clockMinute: clock)
    }
    let regular = rule(8, 300)
    let time = rule(nil, nil, app: b, clock: 1260)
    let plan = LockPlan(enabled: true, rules: [regular, time])
    let secret = LockKey.generate()
    precondition(!store.monitorRunning)
    let fd = try store.acquireMonitor()
    precondition(store.monitorRunning)
    expect(.busy) { _ = try store.acquireMonitor() }
    close(fd)
    precondition(!store.monitorRunning)
    let mutex = open(folder.appendingPathComponent("mutex").path, O_CREAT | O_RDWR, 0o600)
    precondition(mutex >= 0 && flock(mutex, LOCK_EX) == 0)
    var calls = 0
    expect(.busy) { try store.transaction(now: now) { _, _ in calls += 1 } }
    precondition(calls == 0)
    DispatchQueue.global().asyncAfter(deadline: .now() + .milliseconds(2)) {
      close(mutex)
    }
    try store.transaction(now: now) { _, _ in calls += 1 }
    precondition(calls == 1)
    for bad in [
      "com.apple.finder", "com.apple.terminal", "ORG.PERSONALCOUNCIL.next.mac",
      "com.apple.systempreferences", "",
    ] {
      expect(.protectedApp) { try rule(1, nil, app: bad).validate() }
    }
    expect(.invalidRule) { try rule(nil, nil).validate() }
    expect(.invalidRule) { try rule(0, nil).validate() }
    expect(.duplicateApp) { try LockPlan(enabled: true, rules: [regular, regular]).validate() }
    precondition(!rule(8, 300, .any).atLeastAsStrict(as: regular))
    precondition(regular.atLeastAsStrict(as: rule(8, 300, .any)))
    precondition(rule(8, 300, domains: ["a"]).atLeastAsStrict(as: regular))
    precondition(!regular.atLeastAsStrict(as: rule(8, 300, domains: ["a"])))
    precondition(!rule(10, 200).atLeastAsStrict(as: regular))
    precondition(!rule(8, 200, .any).atLeastAsStrict(as: rule(8, nil)))
    precondition(rule(9, nil).atLeastAsStrict(as: rule(8, 300, .any)))
    let revision = try store.transaction(now: now) { s, t in
      precondition(s.day == day && s.view(t).locked.isEmpty)
      s.verifier = LockKey.digest(secret)
      try s.save(plan, expected: s.revision, now: t)
      precondition(s.view(t).locked == [id, b])
      precondition(!s.locked(b, at: day + 21 * 3600))
      precondition(!s.locked("org.example.unlisted", at: t))
      return s.revision
    }
    let request = try store.transaction(now: now) { s, t in
      try s.requestReview(id, reason: "urgent", now: t)
    }
    expect(.waitExpired) {
      try store.transaction(now: now + 1) { s, t in try s.confirm(id, now: t) }
    }
    try store.transaction(now: now + 20) { s, t in
      try s.resolve(request, decision: .approved, now: t)
    }
    expect(.waitPending) {
      try store.transaction(now: now + 319) { s, t in try s.confirm(id, now: t) }
    }
    expect(.wrongKey) {
      try store.transaction(now: now + 319) { s, t in try s.recover("incorrect", now: t) }
    }
    try store.transaction(now: now + 320) { s, t in
      try s.confirm(id, now: t)
      precondition(!s.locked(id, at: t) && s.locked(b, at: t))
      precondition(s.locked(id, at: t + 1800))
      precondition(s.history.last?.reason == "urgent")
    }
    try store.transaction(now: now + 2120) { s, t in
      precondition(s.locked(id, at: t))
      let later = try s.requestReview(id, reason: "later", now: t)
      try s.resolve(later, decision: .approved, now: t)
    }
    expect(.waitExpired) {
      try store.transaction(now: now + 3020) { s, t in try s.confirm(id, now: t) }
    }
    try store.transaction(now: now + 3100) { s, t in
      try s.update(
        [id: .init(pomodoros: 8, seconds: 17999), b: .init()], expected: revision, at: t, now: t)
      precondition(s.locked(id, at: t))
      try s.update(
        [id: .init(pomodoros: 8, seconds: 18000), b: .init()], expected: revision, at: t, now: t)
      precondition(!s.locked(id, at: t))
      try s.save(LockPlan(enabled: true, rules: [rule(9, 300)]), expected: revision, now: t)
      precondition(s.today.rules.count == 2 && s.tomorrow?.rules.count == 1 && s.locked(id, at: t))
    }
    expect(.stale) {
      try store.transaction(now: now + 3101) { s, t in try s.save(plan, expected: revision, now: t)
      }
    }
    try store.transaction(now: now + 3200) { s, t in
      try s.save(LockPlan(enabled: true, rules: [rule(3, nil)]), expected: s.revision, now: t)
      precondition(s.today.rules.first?.pomodoros == 9 && s.tomorrow?.rules.first?.pomodoros == 3)
      try s.recover(secret.lowercased(), now: t)
      precondition(s.view(t).locked.isEmpty && s.recoveredUntil == midnight)
      s.cancelRecovery()
      precondition(s.recoveredUntil == nil && s.locked(id, at: t))
    }
    try store.transaction(now: midnight) { s, t in
      precondition(
        s.view(t).locked == [id] && s.today.rules.first?.pomodoros == 3 && s.tomorrow == nil)
      precondition(s.progress.isEmpty && s.passes.isEmpty && s.recoveredUntil == nil)
      try s.save(LockPlan(), expected: s.revision, now: t)
      precondition(s.today.enabled && s.tomorrow?.enabled == false)
    }
    try store.transaction(now: midnight + 86400) { s, t in
      precondition(
        !s.today.enabled && s.view(t).locked.isEmpty && s.history.last?.kind == "recovery")
      let data = try JSONEncoder().encode(s.view(t))
      precondition(!String(decoding: data, as: UTF8.self).contains("verifier"))
    }
    let file = folder.appendingPathComponent("state.json")
    let data = try Data(contentsOf: file)
    precondition(!String(decoding: data, as: UTF8.self).contains(secret))
    let attrs = try FileManager.default.attributesOfItem(atPath: file.path)
    precondition((attrs[.posixPermissions] as? NSNumber)?.intValue == 0o600)
    let ai = "com.openai.codex"
    let other = "com.google.antigravity"
    let aiPlan = LockPlan(
      enabled: true, rules: [regular, rule(3, nil, app: ai), rule(2, nil, app: other)])
    let daily = LockStore(folder: folder.appendingPathComponent("daily"))
    // Removing an app changes tomorrow only. Re-adding it with a lower bar
    // must still compare against today's effective rule, even after a restart.
    let reorder = LockStore(folder: folder.appendingPathComponent("readd"))
    try reorder.transaction(now: now) { s, t in
      s.verifier = LockKey.digest(secret)
      try s.save(LockPlan(enabled: true, rules: [rule(8, nil, app: ai), regular]), expected: s.revision, now: t)
      try s.save(LockPlan(enabled: true, rules: [regular]), expected: s.revision, now: t)
      precondition(s.locked(ai, at: t))
    }
    try reorder.transaction(now: now + 1) { s, t in
      try s.save(LockPlan(enabled: true, rules: [regular, rule(1, nil, app: ai)]), expected: s.revision, now: t)
      s.progress[ai] = LockProgress(pomodoros: 1, seconds: 1500)
      s.advance(t)
      precondition(s.locked(ai, at: t) && s.today.rules.first?.pomodoros == 8)
      precondition(s.tomorrow?.rules.last?.pomodoros == 1)
      let r = try s.requestReview(ai, reason: "test", now: t)
      try s.resolve(r, decision: .timing, now: t)
      precondition(s.history.last?.reviewIssue == "reviewTiming" && s.waits.isEmpty)
    }
    try reorder.transaction(now: midnight) { s, t in
      precondition(s.today.rules.last?.pomodoros == 1 && s.locked(ai, at: t))
    }
    precondition(AppLockReviewer.parse(Data(#"{"decision":"timing"}"#.utf8)) == .timing)
    let original = try daily.transaction(now: now) { s, t in
      s.verifier = LockKey.digest(secret)
      try s.save(aiPlan, expected: s.revision, now: t)
      precondition(s.view(t).aiApps == [ai, other] && s.view(t).locked.count == 3)
      return s.revision
    }
    try daily.transaction(now: now + 10) { s, t in
      let task = try s.requestReview(ai, reason: "太累", now: t)
      try s.resolve(task, decision: .denied, now: t)
      precondition(s.waits.isEmpty && s.review == nil && s.history.last?.kind == "denied")
      let offline = try s.requestReview(ai, reason: "outage", now: t)
      try s.resolve(offline, decision: .unavailable, now: t)
      precondition(s.waits.isEmpty && s.locked(ai, at: t))
    }
    let cancelled = try daily.transaction(now: now + 11) { s, t in
      try s.requestReview(ai, reason: "example", now: t)
    }
    expect(.reviewPending) {
      _ = try daily.transaction(now: now + 12) { s, t in
        try s.requestReview(other, reason: "second", now: t)
      }
    }
    try daily.transaction(now: now + 13) { s, _ in s.cancel(ai) }
    expect(.stale) {
      try daily.transaction(now: now + 14) { s, t in
        try s.resolve(cancelled, decision: .approved, now: t)
      }
    }
    try daily.transaction(now: now + 15) { s, t in
      try s.useCard(expected: original, now: t)
      precondition(s.view(t).locked == [id] && s.aiCardUntil == t + 900)
    }
    try daily.transaction(now: now + 914) { s, t in
      precondition(!s.locked(ai, at: t) && !s.locked(other, at: t) && s.locked(id, at: t))
    }
    expect(.cardUsed) {
      try daily.transaction(now: now + 915) { s, t in try s.useCard(expected: original, now: t) }
    }
    try daily.transaction(now: now + 915) { s, t in
      precondition(s.locked(ai, at: t) && s.locked(other, at: t))
      precondition(s.history.filter { $0.kind == "aiCard" }.count == 1)
      // Old pending requests persisted by the first release cannot skip AI.
      s.waits[ai] = LockWait(approvedAt: nil, reason: "old", readyAt: t, expiresAt: t + 600)
    }
    expect(.waitExpired) {
      try daily.transaction(now: now + 916) { s, t in try s.confirm(ai, now: t) }
    }
    try daily.transaction(now: now + 917) { s, t in
      let pending = try s.requestReview(ai, reason: "urgent", now: t)
      s.progress[ai] = LockProgress(pomodoros: 3, seconds: 4500)
      s.advance(t)
      precondition(s.review == nil && !s.locked(ai, at: t))
      expect(.stale) { try s.resolve(pending, decision: .approved, now: t) }
      _ = try s.requestReview(other, reason: "urgent", now: t)
    }
    expect(.stale) {
      try daily.transaction(now: midnight) { s, t in try s.useCard(expected: original, now: t) }
    }
    try daily.transaction(now: midnight + 3 * 86400 - 60) { s, t in
      precondition(s.aiCardUntil == nil)
      try s.useCard(expected: s.revision, now: t)
      precondition(s.aiCardUntil == t + 60)
    }
    try daily.transaction(now: midnight + 3 * 86400) { s, t in
      precondition(s.aiCardUntil == nil && s.locked(ai, at: t))
    }
    for bad in [
      "approve", "true", #"{"decision":"approve","extra":true}"#,
      #"{"decision":"deny","decision":"approve"}"#,
    ] {
      precondition(AppLockReviewer.parse(Data(bad.utf8)) == .unavailable)
    }
    try daily.transaction(now: midnight + 3 * 86400 + 10) { s, t in
      for i in 1...260 {
        let r = try s.requestReview(ai, reason: "example-\(i)", now: t)
        try s.resolve(r, decision: .denied, now: t)
      }
      precondition(s.view(t, includeHistory: false).history.isEmpty)
    }
    try daily.transaction(now: midnight + 4 * 86400) { s, t in
      let reasons = s.view(t).history.filter { $0.kind == "requested" }.compactMap(\.reason)
      precondition(reasons.first == "太累" && reasons.last == "example-260")
    }
    // Synthetic CLI only. No user account, API key or host login job.
    func runFake(_ result: String, timeout: TimeInterval = 10) throws -> LockDecision {
      let fake = folder.appendingPathComponent(UUID().uuidString)
      let script = """
        #!/bin/sh
        set -eu
        case "$*" in *urgent*) exit 9;; esac
        while [ "$1" != "--output-last-message" ]; do shift; done
        grep -q urgent
        \(result)
        """
      try Data(script.utf8).write(to: fake)
      try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: fake.path)
      return AppLockReviewer.run(request, executable: fake, timeout: timeout)
    }
    let good = try runFake(#"echo '{"decision":"approve"}' > "$2""#)
    let bad = try runFake(#"echo '{"decision":"deny"}' > "$2""#)
    let error = try runFake(#"echo '{"decision":"approve"}' > "$2"; exit 2"#)
    let timeout = try runFake("exec sleep 5", timeout: 0.25)
    precondition(good == .approved)
    precondition(bad == .denied)
    precondition(error == .unavailable)
    precondition(timeout == .unavailable)
    print("APP_LOCK_OK")
  }
}
