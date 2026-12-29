import CouncilCore
import Observation
import Security
import SwiftUI
import WidgetKit

/// Live records of one entity type. A screen that reads it re-renders only when that table changes.
@MainActor @Observable final class Feed {
  fileprivate(set) var records: [Record] = []
  fileprivate(set) var revision = 0
}

/// The one object views talk to. Views never touch SQLite or the network.
@MainActor @Observable final class Studio {
  static let shared = Studio()
  var pending: [PendingOperation] = []
  var syncState: SyncState = .idle
  var wechatPayStatus: WeChatPayStatus?
  private var wechatPayStatusSeq = 0
  var treasuryConnections: TreasuryConnectionsLoadState = .idle
  var treasuryConnectionsLoading = false
  private var treasuryConnectionsSeq = 0
  var error: String?
  enum PomodoroNotice { case completed, pauseExpired }
  var pomodoroNotice: PomodoroNotice?
  private var syncing = false
  private var syncAgain = false
  private var scheduled: Task<Void, Never>?
  @ObservationIgnored private var feeds: [String: Feed] = [:]
  @ObservationIgnored private var observers: [Task<Void, Never>] = []
  let store: CouncilStore
  let coordinator: SyncCoordinator
  private let demoMode: Bool
  var endpoint: String { didSet { if !demoMode { UserDefaults.standard.set(endpoint, forKey: "studio-endpoint") } } }
  var token: String { didSet { if !demoMode { Keychain.save(token) } } }
  var releaseChannel: String = UserDefaults.standard.string(forKey: "studio-release-channel") ?? "stable" {
    didSet {
      let clean = releaseChannel == "beta" ? "beta" : "stable"
      if releaseChannel != clean { releaseChannel = clean; return }
      UserDefaults.standard.set(clean, forKey: "studio-release-channel")
    }
  }
  var isBetaMode: Bool { releaseChannel == "beta" }
  static let betaFeatures: Set<String> = ["focus", "excerpts", "sprint"]

  var homePracticeDomainId: String {
    didSet {
      if !demoMode { UserDefaults.standard.set(homePracticeDomainId, forKey: "studio-home-practice-domain") }
    }
  }
  var homePracticeActivityId: String {
    didSet {
      if !demoMode { UserDefaults.standard.set(homePracticeActivityId, forKey: "studio-home-practice-activity") }
    }
  }
  private var startingSession = false
  private var changingSessions: Set<String> = []

  func rememberHomePracticeTarget(domainId: String, activityId: String = "") {
    guard !domainId.isEmpty else { return }
    homePracticeDomainId = domainId
    homePracticeActivityId = activityId
  }

  enum SyncState: Equatable {
    case idle, syncing, synced, offline, unauthorized, unreachable, attention, upgradeRequired, local
    var label: String {
      switch self {
      case .idle: "准备同步"
      case .syncing: "同步中"
      case .synced: "已同步"
      case .offline: "未联网 · 已存本机"
      case .unauthorized: "需重新连接"
      case .unreachable: "服务不可达 · 已存本机"
      case .attention: "有记录待处理"
      case .upgradeRequired: "请更新 App 后继续同步"
      case .local: "仅本机"
      }
    }
    var symbol: String {
      switch self {
      case .synced: "checkmark.circle"
      case .syncing, .idle: "arrow.triangle.2.circlepath"
      case .attention, .unauthorized, .upgradeRequired: "exclamationmark.circle"
      case .local: "iphone"
      default: "icloud.slash"
      }
    }
  }

  init() {
    let env = ProcessInfo.processInfo.environment
    let demo = env["STUDIO_DEMO"]
    demoMode = demo != nil
    if demoMode {
      homePracticeDomainId = ""
      homePracticeActivityId = ""
    } else {
      let defaults = UserDefaults.standard
      if !defaults.bool(forKey: "studio-home-practice-migrated") {
        let legacyDomain = defaults.string(forKey: "studio-practice-domain") ?? ""
        let legacyActivity = defaults.string(forKey: "studio-practice-activity") ?? ""
        if !legacyDomain.isEmpty {
          defaults.set(legacyDomain, forKey: "studio-home-practice-domain")
          defaults.set(legacyActivity, forKey: "studio-home-practice-activity")
        }
        defaults.set(true, forKey: "studio-home-practice-migrated")
      }
      homePracticeDomainId = defaults.string(forKey: "studio-home-practice-domain") ?? ""
      homePracticeActivityId = defaults.string(forKey: "studio-home-practice-activity") ?? ""
    }
    let folder = URL.applicationSupportDirectory.appendingPathComponent(
      "CouncilStudio", isDirectory: true)
    do {
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      // Real data lives in council.sqlite; the synthetic demo has its own file and never mixes in.
      // STUDIO_DEMO=<name> opens its own database (studio-<name>.sqlite), so a new fixture set starts clean.
      store = try CouncilStore(path: folder.appendingPathComponent(demo.map { "studio-\($0).sqlite" } ?? "council.sqlite").path)
    } catch { fatalError("无法打开本机数据库：\(error.localizedDescription)") }
    coordinator = SyncCoordinator(store: store)
    if demoMode {
      endpoint = env["COUNCIL_API_URL"] ?? ""
      token = env["COUNCIL_DEV_TOKEN"] ?? ""
      return
    }
    endpoint = env["COUNCIL_API_URL"] ?? UserDefaults.standard.string(forKey: "studio-endpoint") ?? Studio.defaultEndpoint
    token = env["COUNCIL_DEV_TOKEN"] ?? Keychain.read()
    // One-time move from the local development server to the deployed one; the old shared token is not a device credential.
    if env["COUNCIL_API_URL"] == nil, [":8799", ":8899"].contains(where: endpoint.contains) {
      endpoint = Studio.defaultEndpoint
      token = ""
      // Property observers do not run during init: persist explicitly.
      UserDefaults.standard.set(endpoint, forKey: "studio-endpoint")
      Keychain.save("")
    }
    if env["COUNCIL_DEV_TOKEN"] != nil {
      Keychain.save(token)
      UserDefaults.standard.set(endpoint, forKey: "studio-endpoint")
    }
  }

  // MARK: Reading

  func all(_ type: String) -> [Record] { feed(type).records }
  func feed(_ type: String) -> Feed {
    if let feed = feeds[type] { return feed }
    let feed = Feed()
    feeds[type] = feed
    let updates = store.observe(Query(type))
    observers.append(
      Task { [weak self] in
        do {
          for try await records in updates {
            feed.records = records
            feed.revision += 1
            if type == "task" { WidgetTasks.publish(records) }
          }
        } catch { self?.error = error.localizedDescription }
      })
    return feed
  }
  /// Changes whenever any of the named tables changes: a `.task(id:)` key for derived work.
  func revision(_ types: String...) -> String {
    types.map { String(feed($0).revision) }.joined(separator: ".")
  }
  func record(_ id: String?, in type: String) -> Record? {
    guard let id, !id.isEmpty else { return nil }
    return all(type).first { $0.id == id }
  }
  var habitRecords: [Record] { all("habit") + all("habitRule") + all("habitLog") }

  func bootstrap() async {
    do {
      if ProcessInfo.processInfo.environment["STUDIO_DEMO"] != nil,
        try await store.metadata("demo-seeded") == nil
      {
        if let url = Bundle.main.url(forResource: "demo-fixtures", withExtension: "json") {
          let fixtures = try JSONDecoder().decode([Record].self, from: Data(contentsOf: url))
          try await store.apply(fixtures, cursor: "0")
        }
        try await store.metadata("demo-seeded", value: "true")
      }
    } catch { self.error = error.localizedDescription }
    for type in ["workspaceConfig", "focus", "sprint", "sprintLine", "sprintStage", "sprintNode", "sprintEntry", "calendarEvent", "task", "achievement", "habit", "habitRule", "habitLog", "session", "domain", "journal", "expense"] {
      let feed = feed(type)
      if feed.revision == 0, let rows = try? await store.records(type: type) { feed.records = rows }
    }
    let operations = store.observeOperations()
    observers.append(
      Task { [weak self] in
        do { for try await rows in operations { self?.pending = rows } } catch {}
      })
  }

  // MARK: Sync

  var canSync: Bool {
    !token.isEmpty && URL(string: endpoint).map { ["http", "https"].contains($0.scheme ?? "") }
      == true
  }
  func sync() async {
    guard canSync, let url = URL(string: endpoint) else {
      syncState = .local
      return
    }
    if syncing {
      syncAgain = true
      return
    }
    syncing = true
    defer { syncing = false }
    repeat {
      syncAgain = false
      syncState = .syncing
      do {
        try await coordinator.synchronize(baseURL: url, token: token)
        let stuck = (try? await store.operations())?.contains {
          ["conflict", "error"].contains($0.state)
        }
        syncState = stuck == true ? .attention : .synced
      } catch {
        if case SyncCoordinator.SyncError.response(let code) = error, [401, 403].contains(code) {
          syncState = .unauthorized
        } else if case CouncilStore.StoreError.unknownType = error {
          syncState = .upgradeRequired
        } else if let e = error as? URLError, e.code == .notConnectedToInternet {
          syncState = .offline
        } else {
          syncState = .unreachable
        }
        return
      }
    } while syncAgain && !Task.isCancelled
  }
  /// Re-plan important-day notifications from the stored records.
  func scheduleReminders() async {
    let days = (try? await store.records(type: "importantDay")) ?? all("importantDay")
    await Reminders.schedule(days)
  }

  // MARK: Market data — live quotes, the last good answer kept on the phone for offline use.

  var quotes: [String: Quote] = (try? JSONDecoder().decode(
    [String: Quote].self, from: UserDefaults.standard.data(forKey: "studio-quotes") ?? Data())) ?? [:]
  private var returnedQuotes: [String: Quote] = [:]
  func quoteStatus(_ id: String) -> String? {
    guard !id.isEmpty else { return nil }
    guard quotes[id] != nil else { return "缺报价" }
    let time = ISO8601DateFormatter()
    time.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    guard let quote = returnedQuotes[id], let at = time.date(from: quote.at),
      Date().timeIntervalSince(at) <= 300 else { return "最近报价" }
    return quote.timeSource == "market" ? "市场报价" : "最近获取"
  }
  @discardableResult
  func refreshQuotes() async -> [String: Quote] {
    // Read from the store: the observed feed may not have loaded yet on first open.
    let assets = (try? await store.records(type: "asset")) ?? all("asset")
    let ids = Set(assets.filter { !$0.deleted }.map { $0.text("quoteId") }.filter { !$0.isEmpty })
    guard canSync, let url = URL(string: endpoint), !ids.isEmpty else { returnedQuotes = [:]; return [:] }
    let fresh = (try? await SyncCoordinator.quotes(baseURL: url, token: token, ids: Array(ids))) ?? [:]
    returnedQuotes = fresh
    quotes.merge(fresh) { $1 }
    if let data = try? JSONEncoder().encode(quotes) { UserDefaults.standard.set(data, forKey: "studio-quotes") }
    return fresh
  }
  /// Fetch live quotes and keep one price observation per quoted asset, so the history chart moves with the market.
  func recordPrices() async -> Int {
    let fresh = await refreshQuotes()
    var count = 0
    for asset in all("asset") where !asset.deleted {
      guard let q = fresh[asset.text("quoteId")], Decimal(string: q.priceCNY) != nil else { continue }
      let key = StableID.forKey("assetPrice:" + asset.id + ":" + q.at)
      if await save("assetPrice", ["assetId": .string(asset.id), "at": .string(q.at), "price": .string(q.priceCNY)], id: key) != nil {
        count += 1
      }
    }
    return count
  }
  func searchQuotes(_ query: String, kind: String) async throws -> [QuoteMatch] {
    guard canSync, let url = URL(string: endpoint) else { throw SyncCoordinator.SyncError.invalidURL }
    return try await SyncCoordinator.searchQuotes(baseURL: url, token: token, query: query, kind: kind)
  }
  /// assetId → live CNY price.
  var livePrices: [String: Decimal] {
    var result: [String: Decimal] = [:]
    for asset in all("asset") {
      if let q = quotes[asset.text("quoteId")], let p = Decimal(string: q.priceCNY) { result[asset.id] = p }
    }
    return result
  }
  func treasuryReport(assets: [Record]? = nil, entries: [Record]? = nil, walletId: String? = nil) -> TreasuryReport {
    TreasuryRules.report(
      wallets: all("wallet"), assets: assets ?? all("asset"), entries: entries ?? all("walletEntry"),
      prices: all("assetPrice"), live: livePrices, now: Date(), walletId: walletId)
  }

  /// Injected at build time (`COUNCIL_ENDPOINT=https://…` on the xcodebuild command line, via Info.plist);
  /// the server address is never committed. Empty means: type it in Settings.
  static let defaultEndpoint = (Bundle.main.object(forInfoDictionaryKey: "CouncilEndpoint") as? String) ?? ""

  /// Pair with a one-time code shown on the server. Returns a message on failure.
  func pair(code: String) async -> String? {
    guard let url = URL(string: endpoint) else { return "服务地址不正确" }
    do {
      token = try await SyncCoordinator.pair(baseURL: url, code: code)
      await sync()
      return nil
    } catch SyncCoordinator.SyncError.response(let code) {
      return code == 429 ? "尝试太频繁，请稍后再试" : "连接码无效或已过期"
    } catch {
      return "连不上服务器，请检查网络"
    }
  }
  /// Disconnect this phone. Local records stay; unsent edits wait for the next pairing.
  func unpair() async {
    if let url = URL(string: endpoint), !token.isEmpty {
      try? await SyncCoordinator.revoke(baseURL: url, token: token)
    }
    token = ""
    syncState = .local
  }

  /// While the app is in the foreground, keep a hint stream open; reconnect with backoff and jitter.
  func listen() async {
    var failures = 0
    while !Task.isCancelled {
      guard canSync, let url = URL(string: endpoint), syncState != .unauthorized else {
        try? await Task.sleep(for: .seconds(5))
        continue
      }
      do {
        for try await _ in SyncCoordinator.hints(baseURL: url, token: token) {
          failures = 0
          requestSync()
        }
      } catch SyncCoordinator.SyncError.response(let code) where [401, 403].contains(code) {
        syncState = .unauthorized
      } catch {}
      failures += 1
      let ceiling = min(60.0, pow(2, Double(min(failures, 6))))
      try? await Task.sleep(for: .seconds(ceiling / 2 + Double.random(in: 0...(ceiling / 2))))
    }
  }

  private func requestSync() {
    guard scheduled == nil else { return }
    scheduled = Task {
      try? await Task.sleep(for: .milliseconds(300))
      scheduled = nil
      await sync()
    }
  }

  // MARK: Writing — one row and one outbox entry each; observing screens update themselves.

  @discardableResult
  func save(
    _ type: String, _ data: [String: JSONValue], id: String? = nil, editBase: Record? = nil
  ) async -> String? {
    error = nil
    do {
      let daily = ["habitLog": "habitId", "metricLog": "metricId", "checklistRun": "checklistId", "sprintEntry": "lineId"]
      let stable = daily[type].flatMap { data[$0]?.text }.map {
        StableID.forKey(type + ":" + $0 + ":" + (data["day"]?.text ?? ""))
      }
      let saved = try await store.put(
        type: type, data: data, id: id ?? stable ?? UUID().uuidString.lowercased(), editBase: editBase)
      requestSync()
      return saved
    } catch {
      self.error = error.localizedDescription
      return nil
    }
  }
  func update(_ record: Record, _ fields: [String: JSONValue]) async {
    var data = record.data
    for (key, value) in fields {
      if value == .null { data.removeValue(forKey: key) } else { data[key] = value }
    }
    await save(record.type, data, id: record.id)
  }
  func saveTogether(_ writes: [BatchPut]) async -> Bool {
    error = nil
    do {
      try await store.putTogether(writes)
      requestSync()
      return true
    } catch {
      self.error = error.localizedDescription
      return false
    }
  }
  @discardableResult
  func commitTogether(_ writes: [BatchWrite]) async -> Bool {
    guard !writes.isEmpty else { return true }
    error = nil
    do {
      try await store.commitTogether(writes)
      requestSync()
      return true
    } catch {
      self.error = error.localizedDescription
      return false
    }
  }
  func achievementProgress(_ record: Record, now: Date = Date()) -> AchievementProgress {
    FocusRules.achievementProgress(
      achievement: record,
      focuses: all("focus"),
      sessions: all("session"),
      tasks: all("task"),
      habits: all("habit"),
      habitRules: all("habitRule"),
      habitLogs: all("habitLog"),
      now: now
    )
  }
  func removeTogether(_ records: [Record]) async -> Bool {
    error = nil
    do {
      if records.count == 1 { try await store.remove(records[0]) }
      else { try await store.removeTogether(records) }
      requestSync()
      return true
    } catch {
      self.error = error.localizedDescription
      return false
    }
  }
  func remove(_ record: Record) async {
    error = nil
    do {
      try await store.remove(record)
      requestSync()
    } catch { self.error = error.localizedDescription }
  }
  func loadTrashRecords() async -> [Record] {
    do {
      return try await store.deletedRecords(includePending: !canSync)
    } catch {
      return []
    }
  }
  func purgeTrash(targets: [(entityType: String, entityId: String)]? = nil) async throws -> PurgeTrashResponse {
    if canSync, let url = URL(string: endpoint) {
      let res = try await coordinator.purgeTrash(baseURL: url, token: token, targets: targets)
      return res
    }
    return try await store.purgeLocalTrash(targets: targets)
  }
  func refreshWeChatPayStatus() async {
    wechatPayStatusSeq += 1
    let seq = wechatPayStatusSeq
    guard canSync, let url = URL(string: endpoint) else {
      wechatPayStatus = nil
      return
    }
    if let status = await coordinator.fetchWeChatPayStatus(baseURL: url, token: token),
      seq == wechatPayStatusSeq
    {
      wechatPayStatus = status
    }
  }

  @discardableResult
  func refreshTreasuryConnections() async -> TreasuryConnectionsLoadState {
    treasuryConnectionsSeq += 1
    let seq = treasuryConnectionsSeq
    guard canSync, let baseURL = URL(string: endpoint),
      let url = URL(string: "/v1/treasury/connections", relativeTo: baseURL)
    else {
      treasuryConnections = .local
      treasuryConnectionsLoading = false
      return treasuryConnections
    }
    treasuryConnectionsLoading = true
    var req = URLRequest(url: url)
    req.httpMethod = "GET"
    req.cachePolicy = .reloadIgnoringLocalCacheData
    req.timeoutInterval = 10
    req.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
    req.setValue("1", forHTTPHeaderField: "x-council-request")
    do {
      let (data, response) = try await URLSession.shared.data(for: req)
      guard seq == treasuryConnectionsSeq else { return treasuryConnections }
      treasuryConnectionsLoading = false
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      if status == 200, let payload = try? JSONDecoder().decode(TreasuryConnectionsPayload.self, from: data) {
        treasuryConnections = .loaded(payload)
        return treasuryConnections
      }
      let errCode = (try? JSONDecoder().decode(ServerErrorBody.self, from: data))?.error
      if status == 401 {
        treasuryConnections = .failed(code: "UNAUTHORIZED", message: Studio.treasuryErrorMessage("UNAUTHORIZED"))
      } else if status == 403 {
        treasuryConnections = .failed(code: errCode ?? "COLLECTOR_SCOPE", message: Studio.treasuryErrorMessage(errCode ?? "COLLECTOR_SCOPE"))
      } else if [404, 405, 501].contains(status) {
        treasuryConnections = .failed(
          code: "UPGRADE_REQUIRED",
          message: "当前同步服务版本较旧，缺少连接状态接口；请先升级服务，手工记账仍可正常使用。"
        )
      } else {
        treasuryConnections = .failed(
          code: errCode ?? "UNAVAILABLE",
          message: Studio.treasuryErrorMessage(errCode, fallback: "暂时无法读取连接状态，手工记账仍可正常使用。")
        )
      }
    } catch {
      guard seq == treasuryConnectionsSeq else { return treasuryConnections }
      treasuryConnectionsLoading = false
      treasuryConnections = .failed(
        code: "NETWORK",
        message: "当前无法连接同步服务，暂时无法读取交易所连接状态；手工记账仍可正常使用。"
      )
    }
    return treasuryConnections
  }

  enum TreasuryPauseSubmitResult: Equatable {
    case queued
    case alreadyMatches
    case failed(String)
  }

  /// Minimal `patch` toggling only `syncPaused` against the current confirmed wallet record.
  func toggleTreasuryWalletPause(walletId: String, paused: Bool) async -> TreasuryPauseSubmitResult {
    guard canSync else {
      return .failed("当前未配对同步服务，无法修改远端停收状态。")
    }
    if let stuck = pending.first(where: { $0.entityId == walletId && ["error", "conflict"].contains($0.state) }) {
      return .failed(Studio.treasuryErrorMessage(stuck.error, fallback: "该钱包存在未处理的同步冲突，请先处理冲突。"))
    }
    guard let wallet = record(walletId, in: "wallet") else {
      await sync()
      _ = await refreshTreasuryConnections()
      return .failed("正在同步钱包记录，请稍候重试。")
    }
    if wallet.flag("syncPaused") == paused {
      await sync()
      _ = await refreshTreasuryConnections()
      return .alreadyMatches
    }
    var nextData = wallet.data
    nextData["syncPaused"] = .bool(paused)
    let saved = await save("wallet", nextData, id: wallet.id, editBase: wallet)
    if saved == nil {
      return .failed(Studio.treasuryErrorMessage(error, fallback: "提交停收设置失败。"))
    }
    return .queued
  }

  /// Revoke server-side collection grant while preserving wallet, binding, and history.
  func disconnectTreasuryConnection(walletId: String, version: Int) async -> (ok: Bool, message: String, stale: Bool) {
    guard canSync, let baseURL = URL(string: endpoint),
      let url = URL(string: "/v1/treasury/connections", relativeTo: baseURL)
    else {
      return (false, "当前未配对同步服务，无法撤销服务端授权。", false)
    }
    struct DisconnectBody: Encodable {
      let action = "disconnect"
      let walletId: String
      let version: Int
    }
    var req = URLRequest(url: url)
    req.httpMethod = "POST"
    req.cachePolicy = .reloadIgnoringLocalCacheData
    req.timeoutInterval = 10
    req.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
    req.setValue("application/json", forHTTPHeaderField: "Content-Type")
    req.setValue("1", forHTTPHeaderField: "x-council-request")
    req.httpBody = try? JSONEncoder().encode(DisconnectBody(walletId: walletId, version: version))
    do {
      let (data, response) = try await URLSession.shared.data(for: req)
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      if status == 200 {
        requestSync()
        await refreshTreasuryConnections()
        return (true, "已撤销服务端采集授权（钱包与历史已保留）。如不再使用密钥，请另行到交易所作废。", false)
      }
      let errCode = (try? JSONDecoder().decode(ServerErrorBody.self, from: data))?.error
      if status == 409 || errCode == "STALE_SYNC_PLAN" {
        await refreshTreasuryConnections()
        return (false, Studio.treasuryErrorMessage("STALE_SYNC_PLAN"), true)
      }
      if [404, 405, 501].contains(status) {
        return (false, "当前同步服务版本较旧，不支持远端撤销采集授权，请先升级服务。", false)
      }
      let code = errCode ?? (status == 401 ? "UNAUTHORIZED" : status == 403 ? "COLLECTOR_SCOPE" : "UNAVAILABLE")
      return (false, Studio.treasuryErrorMessage(code, fallback: "撤销采集授权失败，请稍后重试。"), false)
    } catch {
      return (false, "网络不可达，暂时无法撤销采集授权，请稍后重试。", false)
    }
  }

  static func treasuryErrorMessage(_ raw: String?, fallback: String = "操作未能完成，请稍后重试。") -> String {
    guard let raw, !raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return fallback }
    let map: [(String, String)] = [
      ("UNAUTHORIZED", "当前设备配对凭证已失效，请前往设置重新配对。"),
      ("COLLECTOR_SCOPE", "当前凭证权限受限，无法执行该操作；请使用已配对设备重试。"),
      ("STALE_SYNC_PLAN", "账户数据刚刚变化，已重新获取最新状态，请核对后再确认。"),
      ("LEGACY_COLLECTOR", "旧连接缺少设备身份，无法直接远端撤销；请先点击「暂停接收」，并在原采集端停用旧任务。"),
      ("COLLECTOR_PAUSED", "该钱包当前已暂停接收，请先点击「恢复接收」。"),
      ("COLLECTOR_DISCONNECTED", "该钱包的采集授权已撤销，请在 Mac 客户端重新预览并接入。"),
      ("EXCHANGE_IDENTITY_MISMATCH", "交易所账户身份与原钱包绑定不一致，系统已拦截，不会自动接管或另建钱包。"),
      ("EXPLICIT_WALLET_REQUIRED", "请明确指定要绑定的目标钱包，系统不会自动接管或另建钱包。"),
      ("AMBIGUOUS_ASSET", "已存在相同代码或行情的标的，请刷新并定位已有标的核对。"),
      ("ASSET_HISTORY_LOCKED", "该标的已有行情、成本或流水记录，代码与币种已锁定以保护原账。"),
      ("INSUFFICIENT_TREASURY_BALANCE", "扣款侧当时或后续时刻余额不足，整组记录已被拒绝；请刷新核对两侧历史余额与时间。"),
      ("BEFORE_COST_BASIS", "该笔成交早于或落在成本起点内，已计入起算基线，无需重复补记。"),
      ("DUPLICATE_COST_ENTRY", "相同时间、钱包和数量疑似已有重复成交，请先核对流水。"),
      ("TRANSFER_LINK_IMMUTABLE", "关联流水不允许直接编辑单边金额或时间；如需修改，请先撤销两笔关联流水。"),
      ("TRANSFER_BEFORE_BALANCE", "成交或划转时间之后已有余额盘点，请先核对盘点记录。"),
    ]
    for (code, text) in map where raw.contains(code) { return text }
    return raw.range(of: #"[\u4e00-\u9fff]"#, options: .regularExpression) != nil ? raw : fallback
  }
  enum JournalTransferFailure: Error {
    case changed(String)
    case invalid(String)
    var message: String {
      switch self {
      case .changed(let text), .invalid(let text): return text
      }
    }
  }
  func transferJournalText(_ source: Record, selection: Range<Int>? = nil) async -> Result<String, JournalTransferFailure> {
    error = nil
    do {
      let id = try await store.transferJournalText(source, selection: selection)
      requestSync()
      return .success(id)
    } catch CouncilStore.StoreError.editChanged {
      return .failure(.changed("另一台设备刚修改了这条原文，请先载入最新内容再重新选段。"))
    } catch CouncilStore.StoreError.transferTooLong {
      return .failure(.invalid("选段超过想法暂存单条长度上限（100,000 字符），请缩小选区后再移动。"))
    } catch CouncilStore.StoreError.invalidTransfer {
      return .failure(.invalid("选中的正文范围无效，或当前记录已被移除，请重新选择非空文字。"))
    } catch {
      return .failure(.invalid(error.localizedDescription))
    }
  }
  @discardableResult
  func task(
    _ record: Record?, _ action: String, title: String? = nil, schedule: Schedule? = nil,
    fields: [String: JSONValue] = [:]
  ) async -> Bool {
    if action == "complete", let record, title == nil, schedule == nil, fields.isEmpty {
      error = nil
      do {
        try await store.completeTask(id: record.id)
        requestSync()
        return true
      } catch {
        self.error = error.localizedDescription
        return false
      }
    }
    var latest = record
    if let record, let shown = try? await store.record(type: "task", id: record.id) {
      latest = shown
    }
    if action == "complete", let latest {
      if latest.text("status") == "discarded" {
        error = "请先恢复待办。"
        return false
      }
      for id in TaskRules.prerequisites(latest) {
        guard let item = try? await store.record(type: "task", id: id),
          !item.deleted, item.text("status") == "completed" else {
          error = "请先完成前置任务。"
          return false
        }
      }
    }
    var data = TaskRules.apply(
      action, to: latest, title: title, schedule: schedule,
      now: ISO8601DateFormatter().string(from: Date()))
    for (key, value) in fields {
      if value == .null { data.removeValue(forKey: key) } else { data[key] = value }
    }
    return await save("task", data, id: record?.id) != nil
  }

  func completeWidgetTask(_ id: String) async throws {
    guard ProcessInfo.processInfo.environment["STUDIO_DEMO"] == nil else {
      throw WidgetTaskActionError.openApp
    }
    guard UUID(uuidString: id) != nil else { throw CouncilStore.StoreError.missingTask }
    try await store.completeTask(id: id)
    WidgetTasks.clearCompletion(id)
    WidgetTasks.publish(try await store.records(type: "task"))
    await sync()
  }

  func applyWidgetCompletions() async {
    guard ProcessInfo.processInfo.environment["STUDIO_DEMO"] == nil else { return }
    let requests = WidgetTasks.queuedCompletions()
    guard !requests.isEmpty else { return }
    for (id, date) in requests.sorted(by: { ($0.value, $0.key) < ($1.value, $1.key) }) {
      do {
        try await store.completeTask(id: id, at: date)
        WidgetTasks.clearCompletion(id)
      } catch let error as CouncilStore.StoreError {
        // The current database rules win over the projection used by the widget.
        WidgetTasks.clearCompletion(id)
        self.error = error.localizedDescription
      } catch {
        // A temporary database failure leaves the request queued for the next activation.
        self.error = error.localizedDescription
      }
    }
    if let tasks = try? await store.records(type: "task") { WidgetTasks.publish(tasks) }
    WidgetCenter.shared.reloadTimelines(ofKind: WidgetTasks.kind)
  }
  func undo(_ op: PendingOperation) async {
    do { try await store.undo(op.id) } catch { self.error = error.localizedDescription }
  }
  func resolve(_ op: PendingOperation, keep: Bool) async {
    do {
      try await store.settle(op.entityId, keepLocal: keep)
      requestSync()
    } catch { self.error = error.localizedDescription }
  }
  func pendingSummary(for op: PendingOperation) -> (
    title: String, metadata: String, local: [String], server: (metadata: String, lines: [String])?
  ) {
    let command = try? JSONDecoder().decode(Command.self, from: op.data)
    let sources = [command?.data, op.recoveryDraft?.data, op.server?.data]
    let title = Self.pendingTitle(in: sources, keys: Self.pendingTitleKeys)
    let localData = title == nil ? record(op.entityId, in: op.entityType)?.data : nil
    let name = title ?? Self.pendingTitle(in: [localData], keys: Self.pendingTitleKeys)
      ?? Self.pendingTitle(in: sources + [localData], keys: ["day", "startDay"])
    let kind = op.entityType == "session" ? "计时记录" : Self.recordKindLabels[op.entityType] ?? "记录"

    let deleting = command?.action == "delete" || command?.action == "batch-delete" || op.recoveryDraft?.deleted == true
    let action = deleting ? "删除" : command?.baseVersion == 0 ? "新建" : "修改"
    let metadata = command.map { "\(action) · \(Self.pendingTime($0.occurredAt))" } ?? action
    var data = op.recoveryDraft?.data ?? command?.data ?? [:]
    if op.entityType == "sprintEntry" {
      for key in ["day", "amount", "recordedUnit"] where data[key] == nil {
        data[key] = localData?[key] ?? .null
      }
    }
    let keys = deleting ? [] : Self.pendingKeys(in: data, type: op.entityType)
    let local = deleting ? ["删除此记录"] : Self.pendingLines(data, type: op.entityType, keys: keys)

    let server = op.server.map { current in
      var serverKeys = keys
      if keys.isEmpty {
        serverKeys = Self.pendingKeys(in: current.data, type: op.entityType)
      } else if op.entityType == "session", current.data["elapsedSeconds"] != nil, !keys.contains("elapsedSeconds") {
        serverKeys.insert("elapsedSeconds", at: min(3, serverKeys.count))
      }
      let lines = current.deleted ? ["已移入回收站"] : Self.pendingLines(current.data, type: op.entityType, keys: serverKeys)
      return (metadata: "v\(current.version) · \(Self.pendingTime(current.updatedAt))", lines: lines)
    }
    return (name.map { "\(kind) · \($0)" } ?? kind, metadata, local, server)
  }

  static let recordKindLabels: [String: String] = [
    "sprint": "Sprint 计划", "sprintLine": "Sprint 线路", "sprintStage": "Sprint 阶段",
    "sprintEntry": "Sprint 打卡", "sprintNode": "Sprint 节点",
    "department": "文件夹", "workspaceConfig": "工作区配置", "domain": "领域", "activity": "子领域",
    "problem": "问题", "solution": "方案", "practiceEvent": "推进事件", "session": "计时",
    "progress": "进展", "taskList": "清单", "task": "任务", "checklist": "准备清单",
    "checklistRun": "清单勾选", "focus": "当下焦点", "achievement": "成就", "habit": "习惯",
    "habitRule": "习惯规则", "habitLog": "习惯打卡", "budget": "月度预算", "category": "消费分类",
    "expense": "消费", "recurringExpense": "固定支出", "wallet": "国库账户", "asset": "资产",
    "assetPrice": "资产行情", "walletEntry": "国库记录", "document": "文章", "journal": "记录",
    "idea": "想法", "memoir": "回忆录", "excerpt": "书摘金句", "readingItem": "收藏",
    "metric": "指标", "metricLog": "指标记录", "importantDay": "重要日子", "calendarEvent": "日程",
    "storageBox": "储物箱", "storageItem": "储物物品",
  ]
  private static let pendingTitleKeys = ["title", "name", "text", "body"]
  private static let pendingFieldLabels = [
    "amount": "当日数量", "recordedUnit": "记录单位", "completedOn": "实际完成日", "completedDay": "完成日偏移",
    "closedDay": "实际结束日", "result": "复盘", "planDay": "计划日偏移", "total": "总目标", "weight": "权重",
    "daily": "每日目标", "unit": "单位", "goal": "阶段目标", "why": "初衷", "order": "顺序", "meta": "说明",
    "title": "标题", "name": "名称", "body": "内容", "text": "内容", "note": "备注", "status": "状态",
    "day": "日期", "startDay": "日期", "scheduleDate": "日期", "endDay": "结束日期", "scheduleTime": "时间",
    "startedAt": "开始时间", "endedAt": "结束时间", "elapsedSeconds": "时长", "timerMode": "计时模式",
    "archived": "归档", "checked": "勾选", "value": "数值", "amountMinor": "金额", "quantity": "数量", "location": "地点",
  ]
  private static let pendingStatuses = [
    "pending": "待办", "done": "已完成", "running": "进行中", "paused": "已暂停",
    "finished": "已完成", "cancelled": "已取消", "active": "进行中", "resolved": "已解决",
    "discarded": "已废弃", "completed": "已完成", "archived": "已归档",
  ]

  private static func pendingTitle(in sources: [[String: JSONValue]?], keys: [String]) -> String? {
    for data in sources {
      for key in keys {
        if let text = data?[key]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty {
          return String(text.prefix(60))
        }
      }
    }
    return nil
  }

  private static func pendingKeys(in data: [String: JSONValue], type: String) -> [String] {
    let priority: [String]
    switch type {
    case "session": priority = ["status", "endedAt", "elapsedSeconds"] + pendingTitleKeys
    case "sprintEntry": priority = ["day", "amount", "recordedUnit", "note"]
    case "sprint": priority = ["name", "status", "closedDay", "result", "goal"]
    case "sprintNode": priority = ["title", "completedOn", "planDay", "meta"]
    default: priority = pendingTitleKeys
    }
    let keys = priority.filter { data[$0] != nil } + data.keys.filter { !priority.contains($0) }.sorted()
    guard type.hasPrefix("sprint") else { return keys }
    return keys.filter {
      $0 != "closeBasis" && !$0.hasSuffix("Id") && !($0 == "completedDay" && data["completedOn"] != nil)
    }
  }

  private static func pendingTime(_ text: String) -> String {
    guard let date = Clock.parse(text) else { return text }
    let format = DateFormatter()
    format.locale = Locale(identifier: "en_US_POSIX")
    format.dateFormat = "MM-dd HH:mm"
    return format.string(from: date)
  }

  private static func pendingLines(_ data: [String: JSONValue], type: String, keys: [String]) -> [String] {
    var lines = keys.prefix(4).map { key in
      let value = pendingValue(data[key], key: key)
      let draft = (type == "sprint" && key == "result") || (type == "sprintEntry" && key == "note")
      let preview = !draft && value.count > 160 ? String(value.prefix(160)) + "…" : value
      return "\(pendingFieldLabels[key] ?? key)：\(preview)"
    }
    if keys.count > 4 { lines.append("等 \(keys.count) 项") }
    return lines.isEmpty ? ["无字段明细"] : lines
  }

  private static func pendingValue(_ value: JSONValue?, key: String) -> String {
    switch value {
    case nil: return "未设置"
    case .null: return "已清空"
    case .bool(let flag): return flag ? "是" : "否"
    case .array(let values): return values.isEmpty ? "空列表" : values.map { pendingValue($0, key: key) }.joined(separator: "、")
    case .object(let fields):
      return fields.keys.sorted().map { "\($0)＝\(pendingValue(fields[$0], key: $0))" }.joined(separator: "、")
    case .number(let number):
      if key == "elapsedSeconds", let seconds = Int(exactly: number.rounded(.towardZero)) {
        if seconds < 60 { return "\(seconds) 秒" }
        let minutes = "\(seconds / 60) 分钟"
        return seconds % 60 == 0 ? minutes : "\(minutes) \(seconds % 60) 秒"
      }
      return Int(exactly: number).map { String($0) } ?? String(number)
    case .string(let text):
      if key == "status" { return pendingStatuses[text] ?? text }
      if key == "timerMode", text == "pomodoro" { return "番茄钟" }
      if key == "amountMinor", let amount = FinanceRules.minor(text) { return Money.format(amount) }
      return text.contains("T") ? pendingTime(text) : text
    }
  }

  // MARK: Practice sessions

  var runningSession: Record? {
    all("session").first { ["running", "paused"].contains($0.text("status")) }
  }
  func start(
    domain: Record, activity: Record? = nil, problem: Record? = nil, solution: Record? = nil,
    event: Record? = nil, focus: Record? = nil, pomodoro: Bool = false
  ) async {
    guard !startingSession else { return }
    startingSession = true
    defer { startingSession = false }
    let persistedRunning = ((try? await store.records(type: "session")) ?? []).contains {
      !$0.deleted && ["running", "paused"].contains($0.text("status"))
    }
    guard runningSession == nil && !persistedRunning else {
      error = "已有一段推进正在计时，请先结束或取消。"
      return
    }
    let now = Clock.stamp(Date())
    let rawTitle = event?.title ?? solution?.title ?? problem?.title ?? focus?.title ?? activity?.title ?? domain.title
    var data: [String: JSONValue] = [
      "domainId": .string(domain.id),
      "title": .string(String(decoding: rawTitle.utf16.prefix(500), as: UTF16.self)),
      "day": .string(BusinessDate.day()), "startedAt": .string(now), "runningSince": .string(now),
      "elapsedSeconds": .number(0), "status": .string("running"), "manual": .bool(false),
      "segments": .array([]),
    ]
    if let event { data["eventId"] = .string(event.id) }
    if let activity { data["activityId"] = .string(activity.id) }
    if let problem { data["problemId"] = .string(problem.id) }
    if let solution { data["solutionId"] = .string(solution.id) }
    if let focus { data["focusId"] = .string(focus.id) }
    if pomodoro {
      data["timerMode"] = .string("pomodoro")
      if isBetaMode { data["pomodoroPauseLimit"] = .string("enabled") }
    }
    if await save("session", data) != nil {
      rememberHomePracticeTarget(domainId: domain.id, activityId: activity?.id ?? "")
    }
  }
  /// pause · resume · finish · cancel. Elapsed time is folded into segments, never ticked into storage.
  func control(_ session: Record, _ action: String) async {
    await writeSessionControl(session, action)
  }

  @discardableResult
  private func writeSessionControl(_ session: Record, _ action: String) async -> Bool {
    guard changingSessions.insert(session.id).inserted else { return false }
    defer { changingSessions.remove(session.id) }
    guard let current = try? await store.record(type: "session", id: session.id), !current.deleted,
      current.text("status") == session.text("status"),
      current.text("runningSince") == session.text("runningSince") else { return false }
    let running = current.text("status") == "running"
    let paused = current.text("status") == "paused"
    guard (running || paused || action == "cancel"),
      (action != "pause" || running), (action != "resume" || paused) else { return false }

    var data = current.data
    let now = Date(timeIntervalSince1970: floor(Date().timeIntervalSince1970 * 1000) / 1000)
    let deadline = TimeMath.nextPomodoroDeadline(current)
    let expired = deadline.map { $0 <= now } ?? false
    let pauseExpired = expired && paused
    if action == "expire" && !expired { return false }
    let instant = min(now, deadline ?? now)
    let stamp = Clock.stamp(instant)
    if running {
      data["elapsedSeconds"] = .number(expired ? TimeMath.pomodoroSeconds : Clock.elapsed(current, instant))
      if let start = Clock.parse(current.text("runningSince")),
         start < instant || (action == "pause" && !expired &&
           current.text("pomodoroPauseLimit") == "enabled" && current.text("runningSince") == stamp) {
        data["segments"] = .array(
          (current.data["segments"]?.strings ?? []).map(JSONValue.string) + [
            .string(current.text("runningSince") + "/" + stamp)
          ])
      }
    }
    data.removeValue(forKey: "runningSince")
    let status = expired ? "finished"
      : ["pause": "paused", "resume": "running", "cancel": "cancelled"][action] ?? "finished"
    data["status"] = .string(status)
    if status == "running" { data["runningSince"] = .string(stamp) }
    if ["finished", "cancelled"].contains(status) { data["endedAt"] = .string(stamp) }
    if pauseExpired { data["pomodoroPauseLimit"] = .string("expired") }
    let saved = await save("session", data, id: current.id, editBase: current) != nil
    if saved && expired { pomodoroNotice = pauseExpired ? .pauseExpired : .completed }
    return saved
  }

  func followPomodoroDeadline() async {
    while !Task.isCancelled {
      let next = all("session").compactMap { session in
        TimeMath.nextPomodoroDeadline(session).map { (session, $0) }
      }.min { $0.1 < $1.1 }
      guard let (session, deadline) = next else { return }
      do {
        try await Task.sleep(for: .seconds(max(0, deadline.timeIntervalSinceNow)))
        if await writeSessionControl(session, "expire") { return }
        try await Task.sleep(for: .seconds(15))
      } catch { return }
    }
  }
}

enum Clock {
  private static func fractionalISO() -> ISO8601DateFormatter {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return f
  }
  static func stamp(_ date: Date) -> String {
    fractionalISO().string(from: date)
  }
  static func parse(_ text: String) -> Date? {
    fractionalISO().date(from: text) ?? ISO8601DateFormatter().date(from: text)
  }
  static func elapsed(_ session: Record, _ now: Date = Date()) -> Double {
    TimeMath.elapsed(session, now: now)
  }
  static func digits(_ seconds: Double) -> String {
    let n = Int(max(0, seconds))
    return n >= 3600
      ? String(format: "%d:%02d:%02d", n / 3600, n / 60 % 60, n % 60)
      : String(format: "%02d:%02d", n / 60, n % 60)
  }
  /// 3h 05m reads better than a stopwatch for totals.
  static func span(_ seconds: Double) -> String {
    let m = Int((seconds / 60).rounded())
    return m < 60 ? "\(m)m" : "\(m / 60)h \(String(format: "%02d", m % 60))m"
  }
}

extension DayRule {
  static func lunarText(_ date: Date) -> String {
    let parts = lunar.dateComponents([.month, .day], from: date)
    let months = ["正", "二", "三", "四", "五", "六", "七", "八", "九", "十", "冬", "腊"]
    let tens = ["初", "十", "廿", "三"]
    let ones = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九"]
    let d = parts.day ?? 1
    let day = d == 10 ? "初十" : d == 20 ? "二十" : d == 30 ? "三十" : tens[d / 10] + ones[d % 10]
    return "农历" + (parts.isLeapMonth == true ? "闰" : "") + months[((parts.month ?? 1) - 1) % 12] + "月" + day
  }
}

enum Day {
  static func shift(_ day: String, _ by: Int) -> String {
    guard let date = CalendarDays.date(day),
      let next = CalendarDays.calendar.date(byAdding: .day, value: by, to: date)
    else { return day }
    return CalendarDays.string(next)
  }
  static func shiftMonth(_ month: String, _ by: Int) -> String {
    guard let date = CalendarDays.date(month + "-01"),
      let next = CalendarDays.calendar.date(byAdding: .month, value: by, to: date)
    else { return month }
    return String(CalendarDays.string(next).prefix(7))
  }
  static func weekday(_ day: String) -> String {
    guard let date = CalendarDays.date(day) else { return "" }
    return "日一二三四五六".map(String.init)[CalendarDays.calendar.component(.weekday, from: date) - 1]
  }
  static func short(_ day: String) -> String {
    guard day.count >= 10 else { return day }
    return "\(Int(day.dropFirst(5).prefix(2)) ?? 0)月\(Int(day.suffix(2)) ?? 0)日"
  }
  static func monthTitle(_ month: String) -> String {
    "\(month.prefix(4))年\(Int(month.suffix(2)) ?? 0)月"
  }
  static var today: String { BusinessDate.day() }
}

enum Money {
  /// "12345" minor units → "¥123.45". Exact; never via Double.
  static func format(_ minor: String) -> String {
    guard let value = FinanceRules.minor(minor) else { return "—" }
    return format(value)
  }
  static func format(_ minor: Decimal) -> String {
    let negative = minor < 0
    let cents = NSDecimalNumber(decimal: FinanceRules.rounded(negative ? -minor : minor)).int64Value
    let yuan = cents / 100
    let grouped = NumberFormatter.localizedString(from: NSNumber(value: yuan), number: .decimal)
    return (negative ? "−" : "") + "¥" + grouped + "." + String(format: "%02d", cents % 100)
  }
  /// "12.5" → "1250". Nil for anything that is not a plain amount.
  static func minor(_ text: String) -> String? {
    let value = text.trimmingCharacters(in: .whitespaces)
    guard value.range(of: #"^-?[0-9]+(\.[0-9]{1,2})?$"#, options: .regularExpression) != nil,
      let d = Decimal(string: value, locale: Locale(identifier: "en_US_POSIX"))
    else { return nil }
    return FinanceRules.string(d * 100)
  }
  static func yuan(_ minor: String) -> String {
    guard let v = FinanceRules.minor(minor) else { return "" }
    return NSDecimalNumber(decimal: v / 100).stringValue
  }
}

private struct ServerErrorBody: Decodable {
  let error: String?
}

struct TreasuryConnectionItem: Codable, Equatable, Identifiable {
  let walletId: String
  let version: Int
  let provider: String
  let name: String
  let deviceName: String?
  let suffix: String?
  let state: String
  let thisDevice: Bool
  let paused: Bool
  let scope: [String]
  let pending: [String]
  let intervalMinutes: Int?
  let observedAt: String?
  let lastSuccessAt: String?
  let lastAttemptAt: String?
  let lastResult: String?
  let nextCheckAt: String?
  let gapAt: String?
  var id: String { walletId }
}

struct TreasuryConnectionsPayload: Codable, Equatable {
  let workspaceId: String
  let deviceName: String
  let connections: [TreasuryConnectionItem]
}

enum TreasuryConnectionsLoadState: Equatable {
  case idle
  case local
  case loaded(TreasuryConnectionsPayload)
  case failed(code: String, message: String)
}

enum Keychain {
  static var query: [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "org.personalcouncil.next.studio",
      kSecAttrAccount as String: "device-token",
    ]
  }
  static func read() -> String {
    var q = query
    q[kSecReturnData as String] = true
    var result: CFTypeRef?
    guard SecItemCopyMatching(q as CFDictionary, &result) == errSecSuccess,
      let data = result as? Data
    else { return "" }
    return String(data: data, encoding: .utf8) ?? ""
  }
  static func save(_ value: String) {
    SecItemDelete(query as CFDictionary)
    guard !value.isEmpty else { return }
    var q = query
    q[kSecValueData as String] = Data(value.utf8)
    q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    SecItemAdd(q as CFDictionary, nil)
  }
}
