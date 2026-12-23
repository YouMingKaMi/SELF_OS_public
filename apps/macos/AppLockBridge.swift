import AppKit
import ServiceManagement
import UniformTypeIdentifiers
import WebKit

// The web layer never receives a recovery secret, its verifier, or a file path.
private struct LockCommand: Decodable {
  var action: String
  let beta: Bool?
  let revision: UUID?
  let plan: LockPlan?
  let appID: String?
  let reason: String?
  let consent: Bool?
  let stamp: Int?
  let values: [String: LockProgress]?
}

private final class PlainKeyField: NSTextField {
  override func becomeFirstResponder() -> Bool {
    let ok = super.becomeFirstResponder()
    if let editor = currentEditor() as? NSTextView {
      editor.isAutomaticDashSubstitutionEnabled = false
      editor.isAutomaticQuoteSubstitutionEnabled = false
      editor.isAutomaticSpellingCorrectionEnabled = false
      editor.isAutomaticTextReplacementEnabled = false
    }
    return ok
  }
}

@MainActor
final class AppLockBridge: NSObject, WKScriptMessageHandlerWithReply {
  weak var controller: SelfOSWindowController?
  private var chosen = Set<String>()
  private var presenting = false
  #if SELFOS_TESTING_HARNESS
    private let store = LockStore(
      folder: URL(fileURLWithPath: ProcessInfo.processInfo.environment["HOME"]!)
        .appendingPathComponent("synthetic-lock"))
  #else
    private let store = LockStore.local
  #endif
  private lazy var service = SMAppService.agent(
    plistName: "org.personalcouncil.next.mac.applock.plist")

  func userContentController(
    _ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
    replyHandler: @escaping (Any?, String?) -> Void
  ) {
    guard let controller, message.webView === controller.webView, message.frameInfo.isMainFrame,
      let origin = OriginKey(securityOrigin: message.frameInfo.securityOrigin),
      origin == controller.appOrigin,
      controller.webView.url.flatMap(OriginKey.init(url:)) == origin,
      origin.scheme == "https" || ["localhost", "127.0.0.1", "::1"].contains(origin.host)
    else {
      replyHandler(nil, "wrongSite")
      return
    }
    do {
      guard !presenting else { throw LockFailure.busy }
      guard let body = message.body as? String, body.utf8.count <= 256_000,
        let cmd = try? JSONDecoder().decode(LockCommand.self, from: Data(body.utf8))
      else {
        throw LockFailure.invalidRule
      }
      let site = "\(origin.scheme)://\(origin.host):\(origin.port)"
      if cmd.action == "begin" {
        #if SELFOS_TESTING_HARNESS
          throw LockFailure.denied
        #else
          guard cmd.beta == true else { throw LockFailure.denied }
          // Older Beta screens did not display the provider disclosure.
          if cmd.consent != true {
            guard cmd.consent == nil else { throw LockFailure.consentRequired }
            presenting = true
            defer { presenting = false }
            let alert = NSAlert()
            alert.messageText = "提交 Codex 审核？"
            alert.informativeText = "将把这条理由和目标应用标识发送给 Codex，使用当前账号额度。请勿填写密钥或敏感信息。获批后开始等待 5 分钟。"
            alert.addButton(withTitle: "提交审核")
            alert.addButton(withTitle: "取消")
            guard alert.runModal() == .alertFirstButtonReturn else { throw LockFailure.cancelled }
          }
          let request = try store.transaction { state, now in
            guard state.site == site else { throw LockFailure.wrongSite }
            return try state.requestReview(cmd.appID ?? "", reason: cmd.reason ?? "", now: now)
          }
          // Do not hold the file lock, block the UI or pause the progress feed while waiting.
          Task { @MainActor in
            let decision = await Task.detached(priority: .userInitiated) {
              AppLockReviewer.evaluate(request)
            }.value
            do {
              try self.store.transaction { state, now in
                guard state.site == site else { throw LockFailure.wrongSite }
                try state.resolve(request, decision: decision, now: now)
              }
              if let failure = decision.failure { throw failure }
              guard controller.appOrigin == origin,
                controller.webView.url.flatMap(OriginKey.init(url:)) == origin
              else {
                throw LockFailure.wrongSite
              }
              var read = cmd
              read.action = "read"
              replyHandler(try self.perform(read, site: site), nil)
            } catch {
              replyHandler(nil, (error as? LockFailure ?? .unavailable).rawValue)
            }
          }
          return
        #endif
      }
      let result = try perform(cmd, site: site)
      replyHandler(result, nil)
    } catch {
      replyHandler(nil, (error as? LockFailure ?? .unavailable).rawValue)
    }
  }

  private func plainKeyInput(
    _ title: String,
    informativeText: String,
    initialValue: String = "",
    allowBack: Bool = false
  ) throws -> String? {
    let alert = NSAlert()
    alert.messageText = title
    alert.informativeText = informativeText
    let field = PlainKeyField(frame: NSRect(x: 0, y: 0, width: 420, height: 26))
    field.font = .monospacedSystemFont(ofSize: 13, weight: .regular)
    field.placeholderString = "XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX"
    field.stringValue = initialValue
    alert.accessoryView = field
    alert.window.initialFirstResponder = field
    alert.addButton(withTitle: "确认")
    if allowBack {
      alert.addButton(withTitle: "返回查看密钥")
    }
    alert.addButton(withTitle: "取消")
    let response = alert.runModal()
    if response == .alertFirstButtonReturn {
      return field.stringValue
    }
    if allowBack && response == .alertSecondButtonReturn {
      return nil
    }
    throw LockFailure.cancelled
  }

  private func newVerifier() throws -> Data {
    let code = LockKey.generate()
    let digest = LockKey.digest(code)
    var typed = ""
    while true {
      let alert = NSAlert()
      alert.messageText = "保存自律锁恢复密钥"
      alert.informativeText = "请离线抄写并妥善保管。下一步将以明文输入核对，可随时返回查看同一份密钥。密钥可立即放行所有受限应用至上海时间零点。"
      let field = NSTextField(labelWithString: code)
      field.font = .monospacedSystemFont(ofSize: 14, weight: .medium)
      field.isSelectable = true
      field.sizeToFit()
      alert.accessoryView = field
      alert.addButton(withTitle: "已抄写，下一步核对")
      alert.addButton(withTitle: "取消")
      guard alert.runModal() == .alertFirstButtonReturn else { throw LockFailure.cancelled }

      var mismatch = false
      while true {
        let prompt = mismatch
          ? "输入与刚才显示的密钥不一致，请对照修改后重试（不区分大小写，可省略短横线）。"
          : "请重新输入刚才抄写的恢复密钥（明文显示方便核对；不区分大小写，可省略短横线）。"
        guard let candidate = try plainKeyInput(
          "核对恢复密钥以启用自律锁",
          informativeText: prompt,
          initialValue: typed,
          allowBack: true
        ) else {
          break
        }
        if LockKey.matches(candidate, digest) {
          return digest
        }
        typed = candidate
        mismatch = true
      }
    }
  }

  private func choose() throws -> [String: String] {
    let panel = NSOpenPanel()
    panel.allowedContentTypes = [.applicationBundle]
    panel.directoryURL = URL(fileURLWithPath: "/Applications")
    panel.allowsMultipleSelection = false
    guard panel.runModal() == .OK, let url = panel.url else { throw LockFailure.cancelled }
    guard let bundle = Bundle(url: url), let id = bundle.bundleIdentifier?.lowercased(),
      LockRule.allowed(id), bundle.executableURL != nil,
      !url.resolvingSymlinksInPath().path.hasPrefix("/System/"),
      bundle.object(forInfoDictionaryKey: "LSUIElement") as? Bool != true,
      bundle.object(forInfoDictionaryKey: "LSBackgroundOnly") as? Bool != true
    else { throw LockFailure.protectedApp }
    chosen.insert(id)
    return ["appID": id, "name": url.deletingPathExtension().lastPathComponent]
  }

  private func perform(_ cmd: LockCommand, site: String) throws -> Any {
    let internalSync = ["probe", "progress"].contains(cmd.action)
    guard internalSync || cmd.beta == true else { throw LockFailure.denied }
    #if SELFOS_TESTING_HARNESS
      guard ["read", "probe"].contains(cmd.action) else { throw LockFailure.denied }
    #endif
    if cmd.action == "probe",
      !FileManager.default.fileExists(
        atPath: store.folder.appendingPathComponent("state.json").path)
    {
      return NSNull()
    }
    let before = try store.transaction { state, now in
      guard state.site == nil || state.site == site else { throw LockFailure.wrongSite }
      return state.view(now, includeHistory: !internalSync)
    }
    if cmd.action == "probe" && !before.today.enabled { return NSNull() }
    presenting = true
    defer { presenting = false }
    var digest: Data?
    var recovery: String?
    var registeredNow = false
    switch cmd.action {
    case "choose": return try choose()
    case "recover":
      recovery = try plainKeyInput(
        "使用离线密钥解锁所有应用至上海时间零点",
        informativeText: "请直接输入离线保存的恢复密钥（明文显示方便核对；不区分大小写，可省略短横线）。"
      )
    case "save":
      guard let plan = cmd.plan, cmd.revision == before.revision else { throw LockFailure.stale }
      try plan.validate()
      let existing = Set((before.today.rules + (before.tomorrow?.rules ?? [])).map(\.appID))
      guard plan.rules.allSatisfy({ existing.contains($0.appID) || chosen.contains($0.appID) })
      else {
        throw LockFailure.denied
      }
      if !before.configured {
        guard plan.enabled else { throw LockFailure.setupRequired }
      }
      // Verify/register the background login agent BEFORE asking the user to transcribe a key,
      // so a missing macOS Login Items approval never wastes a freshly copied recovery key.
      if plan.enabled && service.status != .enabled {
        if service.status == .notRegistered || service.status == .notFound {
          do {
            try service.register()
            registeredNow = true
          } catch {
            NSLog("SELF OS AppLock SMAppService register failed: %@", String(describing: error))
            throw LockFailure.backgroundApproval
          }
        }
        if service.status == .requiresApproval {
          SMAppService.openSystemSettingsLoginItems()
          throw LockFailure.backgroundApproval
        }
        guard service.status == .enabled else { throw LockFailure.backgroundApproval }
      }
      if !before.configured {
        do {
          digest = try newVerifier()
        } catch {
          if registeredNow { try? service.unregister() }
          throw error
        }
      }
    case "unregister":
      guard !before.today.enabled, before.tomorrow?.enabled != true else {
        throw LockFailure.denied
      }
      if service.status != .notRegistered && service.status != .notFound {
        try service.unregister()
      }
    default: break
    }

    let view: LockView
    do {
      view = try store.transaction { state, now in
        guard state.site == nil || state.site == site else { throw LockFailure.wrongSite }
        switch cmd.action {
        case "save":
          guard let plan = cmd.plan, let revision = cmd.revision else {
            throw LockFailure.invalidRule
          }
          if let digest {
            guard state.verifier == nil else { throw LockFailure.alreadySetup }
            state.site = site
            state.verifier = digest
          }
          state.betaShield = true
          try state.save(plan, expected: revision, now: now)
        case "progress":
          guard let values = cmd.values, let revision = cmd.revision, let stamp = cmd.stamp else {
            throw LockFailure.invalidProgress
          }
          try state.update(values, expected: revision, at: stamp, now: now)
        case "useCard":
          guard let revision = cmd.revision else { throw LockFailure.stale }
          try state.useCard(expected: revision, now: now)
        case "confirm":
          try state.confirm(cmd.appID ?? "", now: now)
        case "cancel":
          state.cancel(cmd.appID ?? "")
        case "recover":
          try state.recover(recovery ?? "", now: now)
        case "cancelRecovery":
          state.cancelRecovery()
        case "probe", "read":
          if state.verifier != nil, let beta = cmd.beta { state.betaShield = beta }
        case "unregister": break
        default: throw LockFailure.denied
        }
        return state.view(now, includeHistory: !internalSync)
      }
    } catch {
      if registeredNow { try? service.unregister() }
      throw error
    }
    guard
      var result = try JSONSerialization.jsonObject(with: JSONEncoder().encode(view))
        as? [String: Any]
    else { throw LockFailure.unavailable }
    if internalSync {
      result.removeValue(forKey: "history")
      result.removeValue(forKey: "waits")
    }
    result["monitorRunning"] = store.monitorRunning
    #if SELFOS_TESTING_HARNESS
      result["background"] = "inactive"
    #else
      result["background"] =
        service.status == .enabled
        ? "enabled" : (service.status == .requiresApproval ? "requiresApproval" : "inactive")
    #endif
    if !internalSync {
      result["reviewerAvailable"] = AppLockReviewer.executable != nil
      var names: [String: String] = [:]
      for rule in view.today.rules + (view.tomorrow?.rules ?? []) {
        names[rule.appID] =
          NSWorkspace.shared.urlForApplication(withBundleIdentifier: rule.appID)?
          .deletingPathExtension().lastPathComponent ?? rule.appID
      }
      result["names"] = names
    }
    return result
  }
}
