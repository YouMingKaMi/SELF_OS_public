import AppKit
import Darwin

@MainActor
private final class LockObserver: NSObject {
  private var timer: Timer?
  private var shields: [pid_t: AppLockShield] = [:]
  private let workspace = NSWorkspace.shared
  private let store = LockStore.local
  private var updating = false

  func start() {
    for name in [
      NSWorkspace.didActivateApplicationNotification, NSWorkspace.didLaunchApplicationNotification,
      NSWorkspace.didUnhideApplicationNotification, NSWorkspace.didTerminateApplicationNotification,
      NSWorkspace.didWakeNotification, NSWorkspace.activeSpaceDidChangeNotification,
    ] {
      workspace.notificationCenter.addObserver(
        self, selector: #selector(changed), name: name, object: nil)
    }
    // Check expiry and background windows, not drag geometry.
    timer = Timer.scheduledTimer(timeInterval: 1, target: self, selector: #selector(refresh),
                                 userInfo: nil, repeats: true)
    refresh()
  }

  @objc private func changed(_ event: Notification) {
    // On Dock reopen the activation notification may precede the workspace
    // frontmost PID update, and the target can still report itself hidden.
    let foregroundEvent = event.name == NSWorkspace.didActivateApplicationNotification
      || event.name == NSWorkspace.didUnhideApplicationNotification
    let activated = foregroundEvent
      ? event.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication : nil
    reconcile(activated: activated?.processIdentifier)
    // Some applications announce activation before their first window exists.
    for delay in [0.06, 0.22] {
      DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in self?.refresh() }
    }
  }

  @objc private func refresh() { reconcile(activated: nil) }

  private func reconcile(activated: pid_t?) {
    guard !updating else { return }
    updating = true
    defer { updating = false }
    guard let status = try? store.transaction({ state, now in
      (beta: state.betaShield == true, locked: Set(state.today.rules.map(\.appID).filter {
        state.locked($0, at: now)
      }))
    }) else { return }
    for (pid, shield) in shields {
      let id = shield.target.bundleIdentifier?.lowercased() ?? ""
      if shield.target.isTerminated || !status.locked.contains(id) {
        shields.removeValue(forKey: pid)
        shield.release()
      }
    }
    guard !status.locked.isEmpty else { return }
    if let activated, let shield = shields[activated], shield.target.isHidden {
      shield.reopen()
    }
    let active = activated ?? workspace.frontmostApplication?.processIdentifier
    for app in workspace.runningApplications where app.activationPolicy == .regular && !app.isHidden {
      guard !app.isTerminated, let id = app.bundleIdentifier?.lowercased(),
            status.locked.contains(id) else { continue }
      let pid = app.processIdentifier
      if status.beta || shields[pid] != nil {
        let shield = shields[pid] ?? AppLockShield(target: app) { [weak self, weak app] in
          guard let app else { return }
          self?.bringBackHost(app)
        }
        shields[pid] = shield
        shield.protect(front: active == pid || app.isActive)
      } else if workspace.frontmostApplication?.processIdentifier == pid {
        _ = app.hide()
        bringBackHost(app)
      }
    }
  }

  private func bringBackHost(_ app: NSRunningApplication) {
    if let id = app.bundleIdentifier?.lowercased() {
      let hidden = app.isHidden || app.hide()
      try? store.transaction { state, now in
        state.lastBlock = LockEvent(at: now, kind: hidden ? "blocked" : "hideFailed", appID: id)
      }
    }
    let root = Bundle.main.executableURL!.deletingLastPathComponent().deletingLastPathComponent()
      .deletingLastPathComponent()
    guard Bundle(url: root)?.bundleIdentifier == "org.personalcouncil.next.mac" else { return }
    let config = NSWorkspace.OpenConfiguration()
    config.activates = true
    workspace.openApplication(at: root, configuration: config) { _, _ in }
  }
}

@main
enum AppLockAgent {
  @MainActor static func main() {
    if CommandLine.arguments.count > 1 {
      do {
        guard CommandLine.arguments.count == 2, CommandLine.arguments[1] == "recover" else {
          throw LockFailure.denied
        }
        var input = [CChar](repeating: 0, count: 128)
        defer {
          _ = input.withUnsafeMutableBytes { memset_s($0.baseAddress!, $0.count, 0, $0.count) }
        }
        guard readpassphrase("SELF OS recovery key: ", &input, input.count, RPP_REQUIRE_TTY) != nil
        else {
          throw LockFailure.denied
        }
        try LockStore.local.transaction { state, now in
          try state.recover(String(cString: input), now: now)
        }
        print("已紧急解锁全部受限应用，上海时间零点恢复。")
      } catch {
        fputs("恢复失败，请检查密钥或稍后重试。\n", stderr)
        exit(1)
      }
      return
    }
    guard let fd = try? LockStore.local.acquireMonitor() else { exit(1) }
    defer { close(fd) }
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    let observer = LockObserver()
    observer.start()
    withExtendedLifetime(observer) { app.run() }
  }
}
