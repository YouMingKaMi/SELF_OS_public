import CryptoKit
import Darwin
import Foundation

// All wire timestamps are Unix seconds. Only the native clock grants access.
enum LockFailure: String, Error {
  case invalidRule, protectedApp, duplicateApp, stale, invalidProgress, unavailable
  case notLocked, needReason, waitPending, waitExpired, wrongKey, alreadySetup, setupRequired
  case reviewPending, reviewDenied, reviewUnavailable, consentRequired, cardUsed, noLockedAI
  case reviewTask, reviewTiming, reviewAction, reviewLeisure
  case denied, wrongSite, busy, backgroundApproval, cancelled
}

enum LockClock {
  static let calendar: Calendar = {
    var c = Calendar(identifier: .gregorian)
    c.timeZone = TimeZone(identifier: "Asia/Shanghai")!
    return c
  }()

  static func start(_ now: Int) -> Int {
    Int(calendar.startOfDay(for: Date(timeIntervalSince1970: Double(now))).timeIntervalSince1970)
  }

  static func tomorrow(_ now: Int) -> Int {
    Int(
      calendar.date(byAdding: .day, value: 1, to: Date(timeIntervalSince1970: Double(start(now))))!
        .timeIntervalSince1970)
  }
}

enum LockKey {
  static func generate() -> String {
    let alphabet = Array("ABCDEFGHJKLMNPQRSTUVWXYZ23456789")
    return (0..<6).map { _ in String((0..<5).map { _ in alphabet.randomElement()! }) }.joined(
      separator: "-")
  }

  static func digest(_ key: String) -> Data {
    let value = key.uppercased().filter { !$0.isWhitespace && $0 != "-" }
    return Data(SHA256.hash(data: Data(("SELFOS-AppLock-v1/" + value).utf8)))
  }

  static func matches(_ key: String, _ digest: Data) -> Bool {
    let candidate = self.digest(key)
    return digest.count == candidate.count
      && zip(candidate, digest).reduce(UInt8(0)) { $0 | ($1.0 ^ $1.1) } == 0
  }
}

struct LockProgress: Codable, Equatable {
  var pomodoros = 0
  var seconds = 0
}

struct LockRule: Codable, Equatable {
  enum Mode: String, Codable { case all, any }
  let appID: String
  let domains: [String]  // empty = all practice domains
  let mode: Mode
  let pomodoros: Int?
  let minutes: Int?
  let clockMinute: Int?

  static func allowed(_ id: String) -> Bool {
    let id = id.lowercased()
    return id.count <= 255 && id.contains(".") && !id.contains("..")
      && id.range(of: #"^[a-z0-9][a-z0-9.-]*[a-z0-9]$"#, options: .regularExpression) != nil
      && !["com.apple.", "org.personalcouncil.", "com.selfos."].contains(where: id.hasPrefix)
      && ![
        "com.googlecode.iterm2", "com.1password.1password", "com.bitwarden.desktop",
        "net.kovidgoyal.kitty", "com.mitchellh.ghostty",
      ].contains(id)
  }

  // Each key is a monotone threshold. Prove that satisfying this rule
  // implies satisfying the previous rule, even when changing all/any.
  private var gates: [String: Int] {
    ["p": pomodoros, "m": minutes, "t": clockMinute].compactMapValues { $0 }
  }

  func validate() throws {
    guard Self.allowed(appID), appID == appID.lowercased() else { throw LockFailure.protectedApp }
    guard !gates.isEmpty, (1...57).contains(pomodoros ?? 1), (1...1440).contains(minutes ?? 1),
      (1...1439).contains(clockMinute ?? 1), domains.count <= 128,
      Set(domains).count == domains.count,
      domains.allSatisfy({ !$0.isEmpty && $0.utf8.count <= 128 })
    else { throw LockFailure.invalidRule }
  }

  func atLeastAsStrict(as previous: LockRule) -> Bool {
    let narrower =
      previous.domains.isEmpty || (!domains.isEmpty && Set(domains).isSubset(of: previous.domains))
    let alternatives = mode == .all ? [gates] : gates.map { [$0.key: $0.value] }
    return alternatives.allSatisfy { available in
      let tests = previous.gates.map { key, target in
        (key == "t" || narrower) && (available[key] ?? -1) >= target
      }
      return previous.mode == .all ? tests.allSatisfy { $0 } : tests.contains(true)
    }
  }

  func met(_ progress: LockProgress, at now: Int) -> Bool {
    let tests = [
      pomodoros.map { progress.pomodoros >= $0 }, minutes.map { progress.seconds >= $0 * 60 },
      clockMinute.map { now - LockClock.start(now) >= $0 * 60 },
    ].compactMap { $0 }
    return !tests.isEmpty && (mode == .all ? tests.allSatisfy { $0 } : tests.contains(true))
  }
}

struct LockPlan: Codable, Equatable {
  var enabled = false
  var rules: [LockRule] = []

  func validate() throws {
    guard rules.count <= 64, !enabled || !rules.isEmpty else { throw LockFailure.invalidRule }
    guard Set(rules.map(\.appID)).count == rules.count else { throw LockFailure.duplicateApp }
    try rules.forEach { try $0.validate() }
  }
}

struct LockReview: Codable, Equatable, Sendable {
  let token: UUID
  let appID: String
  let reason: String
  let deadline: Int
}

enum LockDecision: String, Sendable {
  case approved, denied, unavailable, task, timing, action, leisure

  var failure: LockFailure? {
    switch self {
    case .approved: return nil
    case .unavailable: return .reviewUnavailable
    case .denied: return .reviewDenied
    case .task: return .reviewTask
    case .timing: return .reviewTiming
    case .action: return .reviewAction
    case .leisure: return .reviewLeisure
    }
  }
}

struct LockWait: Codable, Equatable {
  // Pre-review versions had no approval marker. Never honor their unfinished requests.
  let approvedAt: Int?
  let reason: String
  let readyAt: Int
  let expiresAt: Int
}

struct LockEvent: Codable, Equatable {
  let at: Int
  let kind: String
  var appID: String?
  var reason: String?
  var until: Int?
  var reviewIssue: String?
}

struct LockView: Codable {
  let configured: Bool
  let revision: UUID
  let today: LockPlan
  let tomorrow: LockPlan?
  let midnight: Int
  let now: Int
  let locked: [String]
  let progress: [String: LockProgress]
  let observedAt: Int?
  let aiApps: [String]
  let aiCardUntil: Int?
  let reviewing: String?
  let waits: [String: LockWait]
  let passes: [String: Int]
  let recoveredUntil: Int?
  let history: [LockEvent]
  let lastBlock: LockEvent?
}

struct LockState: Codable, Equatable {
  var site: String?
  var verifier: Data?
  var revision = UUID()
  var today = LockPlan()
  var tomorrow: LockPlan?
  var betaShield: Bool?
  var day = 0
  var progress: [String: LockProgress] = [:]
  var observedAt: Int?
  // Native allowlist only. A webpage cannot turn arbitrary locked apps into AI apps.
  static let aiApps: Set<String> = [
    "com.openai.codex", "com.openai.chat", "com.google.antigravity",
    "com.deepseek.dsh", "com.anthropic.claudefordesktop", "com.google.geminimacos",
  ]
  var aiCardUntil: Int?
  var review: LockReview?
  var waits: [String: LockWait] = [:]
  var passes: [String: Int] = [:]
  var earned: Set<String> = []
  var recoveredUntil: Int?
  var history: [LockEvent] = []
  var lastBlock: LockEvent?

  mutating func advance(_ now: Int) {
    let start = LockClock.start(now)
    if start > day {
      if let next = tomorrow { today = next }
      day = start
      tomorrow = nil
      revision = UUID()
      aiCardUntil = nil
      review = nil
      progress = [:]
      earned = []
      waits = [:]
      passes = [:]
      observedAt = nil
      recoveredUntil = nil
      lastBlock = nil
    }
    if let review, now >= review.deadline { self.review = nil }
    waits = waits.filter { $0.value.approvedAt != nil && now < $0.value.expiresAt }
    passes = passes.filter { now < $0.value }
    if today.enabled {
      for rule in today.rules where rule.met(progress[rule.appID] ?? LockProgress(), at: now) {
        earned.insert(rule.appID)
        if review?.appID == rule.appID { review = nil }
        waits[rule.appID] = nil
      }
    }
  }

  func locked(_ id: String, at now: Int) -> Bool {
    guard today.enabled, verifier != nil, LockRule.allowed(id),
      let rule = today.rules.first(where: { $0.appID == id })
    else { return false }
    if Self.aiApps.contains(id), (aiCardUntil ?? 0) > now { return false }
    return (recoveredUntil ?? 0) <= now && (passes[id] ?? 0) <= now && !earned.contains(id)
      && !rule.met(progress[id] ?? LockProgress(), at: now)
  }

  func view(_ now: Int, includeHistory: Bool = true) -> LockView {
    LockView(
      configured: verifier != nil, revision: revision, today: today, tomorrow: tomorrow,
      midnight: LockClock.tomorrow(now), now: now,
      locked: today.rules.map(\.appID).filter { locked($0, at: now) },
      progress: progress, observedAt: observedAt,
      aiApps: today.rules.map(\.appID).filter(Self.aiApps.contains), aiCardUntil: aiCardUntil,
      reviewing: review?.appID, waits: waits, passes: passes,
      recoveredUntil: recoveredUntil, history: includeHistory ? history : [], lastBlock: lastBlock)
  }

  mutating func save(_ plan: LockPlan, expected: UUID, now: Int) throws {
    guard verifier != nil else { throw LockFailure.setupRequired }
    guard expected == revision else { throw LockFailure.stale }
    try plan.validate()
    if !today.enabled {
      today = plan
    } else if plan.enabled {
      for rule in plan.rules {
        if let i = today.rules.firstIndex(where: { $0.appID == rule.appID }) {
          let prior = today.rules[i]
          guard rule != prior, rule.atLeastAsStrict(as: prior) else { continue }
          today.rules[i] = rule
          earned.remove(rule.appID)
          if Set(prior.domains) != Set(rule.domains) { progress[rule.appID] = nil }
        } else {
          today.rules.append(rule)
        }
      }
    }
    try today.validate()
    tomorrow = today == plan ? nil : plan
    review = nil
    revision = UUID()
    advance(now)
  }

  mutating func update(_ values: [String: LockProgress], expected: UUID, at stamp: Int, now: Int)
    throws
  {
    guard today.enabled, expected == revision, stamp >= day, stamp <= now,
      stamp >= (observedAt ?? day), now - stamp <= 90
    else { throw LockFailure.stale }
    guard Set(values.keys) == Set(today.rules.map(\.appID)),
      values.values.allSatisfy({
        (0...58).contains($0.pomodoros) && (0...86400).contains($0.seconds)
      })
    else { throw LockFailure.invalidProgress }
    progress = values
    observedAt = stamp
    advance(now)
  }

  private mutating func record(_ event: LockEvent) {
    history.append(event)
  }

  mutating func useCard(expected: UUID, now: Int) throws {
    guard expected == revision else { throw LockFailure.stale }
    guard aiCardUntil == nil else { throw LockFailure.cardUsed }
    guard Self.aiApps.contains(where: { locked($0, at: now) }) else { throw LockFailure.noLockedAI }
    // Keep the spent timestamp even after expiry. Only advance() can reset the card.
    aiCardUntil = min(now + 900, LockClock.tomorrow(now))
    if let review, Self.aiApps.contains(review.appID) { self.review = nil }
    record(LockEvent(at: now, kind: "aiCard", until: aiCardUntil))
  }

  mutating func requestReview(_ id: String, reason: String, now: Int) throws -> LockReview {
    guard review == nil else { throw LockFailure.reviewPending }
    guard locked(id, at: now) else { throw LockFailure.notLocked }
    let text = reason.trimmingCharacters(in: .whitespacesAndNewlines)
    guard (1...300).contains(text.count), text.utf8.count <= 1800 else {
      throw LockFailure.needReason
    }
    guard now + 300 < LockClock.tomorrow(now) else { throw LockFailure.waitExpired }
    guard waits[id] == nil else { throw LockFailure.waitPending }
    let request = LockReview(token: UUID(), appID: id, reason: text, deadline: now + 90)
    review = request
    record(LockEvent(at: now, kind: "requested", appID: id, reason: text))
    return request
  }

  mutating func cancel(_ id: String) {
    if review?.appID == id { review = nil }
    waits[id] = nil
  }

  mutating func resolve(_ request: LockReview, decision: LockDecision, now: Int) throws {
    guard review == request, now < request.deadline, now >= request.deadline - 90 else {
      throw LockFailure.stale
    }
    let id = request.appID
    guard locked(id, at: now) else { throw LockFailure.notLocked }
    guard now + 300 < LockClock.tomorrow(now) else { throw LockFailure.waitExpired }
    review = nil
    let kind = decision == .approved || decision == .unavailable ? decision.rawValue : "denied"
    record(LockEvent(at: now, kind: kind, appID: id, reviewIssue: decision.failure?.rawValue))
    guard decision == .approved else { return }
    waits[id] = LockWait(
      approvedAt: now, reason: request.reason,
      readyAt: now + 300, expiresAt: min(now + 900, LockClock.tomorrow(now)))
  }

  mutating func confirm(_ id: String, now: Int) throws {
    guard let wait = waits[id], let approved = wait.approvedAt, wait.readyAt == approved + 300,
      now < wait.expiresAt
    else { throw LockFailure.waitExpired }
    guard now >= wait.readyAt else { throw LockFailure.waitPending }
    guard locked(id, at: now) else { throw LockFailure.notLocked }
    waits[id] = nil
    let until = min(now + 1800, LockClock.tomorrow(now))
    passes[id] = until
    record(LockEvent(at: now, kind: "temporary", appID: id, reason: wait.reason, until: until))
  }

  mutating func recover(_ key: String, now: Int) throws {
    guard let verifier, LockKey.matches(key, verifier) else { throw LockFailure.wrongKey }
    review = nil
    recoveredUntil = LockClock.tomorrow(now)
    waits = [:]
    record(LockEvent(at: now, kind: "recovery", until: recoveredUntil))
  }

  mutating func cancelRecovery() {
    recoveredUntil = nil
  }
}

// Shared by the app, agent and offline recovery. Serialize read/modify/replace,
// so a delayed progress callback cannot overwrite a pass or a new rule.
struct LockStore {
  let folder: URL
  static var local: LockStore {
    LockStore(
      folder: FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Library/Application Support/SELF OS/AppLock", isDirectory: true))
  }

  // A service marked enabled may have crashed or failed to launch.
  // The agent holds this descriptor for its lifetime; no heartbeat polling writes.
  func acquireMonitor() throws -> Int32 {
    try FileManager.default.createDirectory(
      at: folder, withIntermediateDirectories: true,
      attributes: [.posixPermissions: 0o700])
    let fd = open(
      folder.appendingPathComponent("monitor").path, O_CREAT | O_RDWR | O_NOFOLLOW | O_CLOEXEC,
      0o600)
    guard fd >= 0 else { throw LockFailure.unavailable }
    guard flock(fd, LOCK_EX | LOCK_NB) == 0 else {
      close(fd)
      throw LockFailure.busy
    }
    return fd
  }

  var monitorRunning: Bool {
    let fd = open(folder.appendingPathComponent("monitor").path, O_RDONLY | O_NOFOLLOW | O_CLOEXEC)
    guard fd >= 0 else { return false }
    defer { close(fd) }
    return flock(fd, LOCK_SH | LOCK_NB) != 0 && errno == EWOULDBLOCK
  }

  func transaction<T>(
    now: Int = Int(Date().timeIntervalSince1970),
    _ body: (inout LockState, Int) throws -> T
  ) throws -> T {
    try FileManager.default.createDirectory(
      at: folder, withIntermediateDirectories: true,
      attributes: [.posixPermissions: 0o700])
    let fd = open(
      folder.appendingPathComponent("mutex").path, O_CREAT | O_RDWR | O_NOFOLLOW | O_CLOEXEC, 0o600)
    guard fd >= 0 else { throw LockFailure.unavailable }
    defer { close(fd) }
    // A workspace notification and a settings read often land together.
    // Retry only acquisition (15 ms total backoff), never the transaction body.
    var delay: useconds_t = 1_000
    while flock(fd, LOCK_EX | LOCK_NB) != 0 {
      guard errno == EWOULDBLOCK, delay <= 8_000 else { throw LockFailure.busy }
      usleep(delay)
      delay *= 2
    }
    let file = folder.appendingPathComponent("state.json")
    let exists = FileManager.default.fileExists(atPath: file.path)
    var state =
      exists ? try JSONDecoder().decode(LockState.self, from: Data(contentsOf: file)) : LockState()
    let old = state
    state.advance(now)
    let result = try body(&state, now)
    if state != old || !exists {
      let data = try JSONEncoder().encode(state)
      try data.write(to: file, options: .atomic)
      try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
    }
    return result
  }
}
