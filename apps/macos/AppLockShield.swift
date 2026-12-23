import AppKit
import SwiftUI
import ApplicationServices

private struct LockScreen: View {
  let name: String
  let unlock: () -> Void

  var body: some View {
    ZStack {
      Color(white: 0.11)
      RadialGradient(colors: [.white.opacity(0.035), .clear], center: .center,
                     startRadius: 0, endRadius: 350)
      VStack(spacing: 13) {
        Image(systemName: "lock").font(.system(size: 47, weight: .light))
          .foregroundStyle(.white.opacity(0.77))
        Text(name + " 已锁定").font(.system(size: 16, weight: .medium))
          .foregroundStyle(.white.opacity(0.68)).lineLimit(1)
      }
      .padding(.horizontal, 18)
      .contentShape(Rectangle())
      .onTapGesture(perform: unlock)
      .accessibilityElement(children: .ignore)
      .accessibilityAddTraits(.isButton)
      .accessibilityAction { unlock() }
      .help("前往 SELF OS 解锁")
      .accessibilityLabel("前往 SELF OS 解锁" + name)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .preferredColorScheme(.dark)
  }
}

// An accessory helper cannot rely on becoming the active application. Keep
// only its key panel above the app macOS reactivates on hide. A click in the
// editor immediately restores normal stacking, even if it was already active.
@MainActor
private final class LockPanel: NSPanel {
  override func becomeKey() {
    super.becomeKey()
    level = .floating
  }

  override func resignKey() {
    super.resignKey()
    level = .normal
  }
}

@MainActor
func lockWindow(name: String, frame: CGRect, unlock: @escaping () -> Void) -> NSWindow {
  let window = LockPanel(
    contentRect: frame, styleMask: [.nonactivatingPanel, .titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
    backing: .buffered, defer: false)
  window.hidesOnDeactivate = false
  window.isFloatingPanel = false
  window.becomesKeyOnlyIfNeeded = false
  window.level = .normal
  window.title = name + " · SELF OS"
  window.titleVisibility = .hidden
  window.titlebarAppearsTransparent = true
  window.isReleasedWhenClosed = false
  window.isOpaque = true
  window.backgroundColor = NSColor(white: 0.11, alpha: 1)
  window.appearance = NSAppearance(named: .darkAqua)
  window.animationBehavior = .none
  window.collectionBehavior = [.fullScreenPrimary, .moveToActiveSpace]
  window.minSize = NSSize(width: 200, height: 160)
  window.contentView = NSHostingView(rootView: LockScreen(name: name, unlock: unlock))
  window.setFrame(frame, display: true)
  return window
}

enum AppLockShieldGeometry {
  // CGWindow bounds include the title bar. Replace the entire frame including
  // the traffic lights, never an estimated content rectangle.
  static func windowFrame(windowBounds: CGRect, primaryScreenHeight: CGFloat) -> CGRect {
    CGRect(x: windowBounds.minX, y: primaryScreenHeight - windowBounds.maxY,
           width: windowBounds.width, height: windowBounds.height)
  }

  @MainActor static func frames(pid: pid_t) -> [(CGWindowID, CGRect)] {
    guard let height = NSScreen.screens.first?.frame.height,
          let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements],
            kCGNullWindowID) as? [[String: Any]] else { return [] }
    return windows.compactMap { row in
      guard (row[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value == pid,
            (row[kCGWindowLayer as String] as? Int) == 0,
            let number = row[kCGWindowNumber as String] as? CGWindowID,
            let rect = row[kCGWindowBounds as String] as? [String: Any],
            let frame = CGRect(dictionaryRepresentation: rect as CFDictionary),
            frame.width >= 160, frame.height >= 110 else { return nil }
      return (number, windowFrame(windowBounds: frame, primaryScreenHeight: height))
    }
  }
}

// The proxy, its title bar, and its content are a single ordinary AppKit window.
// Never chase a moving foreign window, and never keep a floating panel above
// the user's editor. Only a successful hide allows moving the proxy.
@MainActor
final class AppLockShield {
  let target: NSRunningApplication
  private var windows: [NSWindow] = []
  private var originalFrames: [CGRect] = []

  // Only use accessibility when already granted. Never infer identity by title
  // or index. Skip ambiguous matches (e.g. two maximized windows).
  private func restoreGeometry() {
    guard let height = NSScreen.screens.first?.frame.height,
          zip(windows, originalFrames).contains(where: { $0.frame != $1 }),
          AXIsProcessTrusted() else { return }
    let app = AXUIElementCreateApplication(target.processIdentifier)
    AXUIElementSetMessagingTimeout(app, 0.12)
    var result: CFTypeRef?
    guard AXUIElementCopyAttributeValue(app, kAXWindowsAttribute as CFString, &result) == .success,
          let elements = result as? [AXUIElement] else { return }
    func read(_ e: AXUIElement, _ key: String, _ type: AXValueType, _ address: UnsafeMutableRawPointer) -> Bool {
      var value: CFTypeRef?
      guard AXUIElementCopyAttributeValue(e, key as CFString, &value) == .success,
            let value, CFGetTypeID(value) == AXValueGetTypeID() else { return false }
      return AXValueGetValue(value as! AXValue, type, address)
    }
    let pairs: [(AXUIElement, CGRect)] = elements.compactMap { element in
      var origin = CGPoint.zero
      var size = CGSize.zero
      guard read(element, kAXPositionAttribute, .cgPoint, &origin),
            read(element, kAXSizeAttribute, .cgSize, &size) else { return nil }
      return (element, AppLockShieldGeometry.windowFrame(
        windowBounds: CGRect(origin: origin, size: size), primaryScreenHeight: height))
    }
    for (window, original) in zip(windows, originalFrames) {
      guard window.isVisible, !window.styleMask.contains(.fullScreen),
            window.frame != original, originalFrames.filter({$0 == original}).count == 1 else { continue }
      let matches = pairs.filter { $0.1 == original }
      guard matches.count == 1, let element = matches.first?.0 else { continue }
      var origin = CGPoint(x: window.frame.minX, y: height - window.frame.maxY)
      var size = window.frame.size
      if let pos = AXValueCreate(.cgPoint, &origin) {
        AXUIElementSetAttributeValue(element, kAXPositionAttribute as CFString, pos)
      }
      if size != original.size, let dimensions = AXValueCreate(.cgSize, &size) {
        AXUIElementSetAttributeValue(element, kAXSizeAttribute as CFString, dimensions)
      }
    }
  }
  private let onUnlock: () -> Void
  private var restoring = false
  private var waiting = false
  private var raised = false

  init(target: NSRunningApplication, onUnlock: @escaping () -> Void) {
    self.target = target
    self.onUnlock = onUnlock
  }

  func reopen() {
    guard !restoring, !target.isTerminated else { return }
    if waiting { raised = true }
    showLockedWindow()
  }

  private func showLockedWindow() {
    guard let main = windows.first(where: { $0.isVisible }) ?? windows.first else { return }
    if main.isMiniaturized { main.deminiaturize(nil) }
    main.orderFrontRegardless()
    main.makeKeyAndOrderFront(nil)
  }

  func protect(front: Bool) {
    guard !restoring, !target.isTerminated else { return }
    if waiting || target.isHidden {
      if front { reopen() }
      return
    }
    let frames = windows.isEmpty ? AppLockShieldGeometry.frames(pid: target.processIdentifier) : []
    // A launch notification may precede creation of the first window.
    guard !frames.isEmpty || !windows.isEmpty else { return }
    waiting = true
    raised = front
    let initial = windows.isEmpty
    if initial {
      originalFrames = frames.map { $0.1 }
      windows = frames.map { _, frame in
        lockWindow(name: target.localizedName ?? "应用", frame: frame, unlock: onUnlock)
      }
    }
    for (i, window) in windows.enumerated().reversed() {
      window.isMovable = false
      window.styleMask.remove(.resizable)
      if initial {
        if front { window.orderFrontRegardless() }
        else { window.order(.above, relativeTo: Int(frames[i].0)) }
      }
    }
    _ = target.hide()
    if front { showLockedWindow() }
    verifyHidden(attempt: 0)
  }

  private func verifyHidden(attempt: Int) {
    guard !restoring else { return }
    if target.isHidden {
      for w in windows { w.styleMask.insert(.resizable); w.isMovable = true }
      waiting = false
      if raised {
        showLockedWindow()
        // The system can briefly return focus to the app that was behind
        // the hidden target while completing the Dock transition.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.10) { [weak self] in
          guard let self, !self.restoring, self.target.isHidden,
            let w = self.windows.first(where: { $0.isVisible && !$0.isMiniaturized }),
            !w.isKeyWindow else { return }
          w.orderFrontRegardless()
          w.makeKeyAndOrderFront(nil)
        }
      }
      raised = false
      return
    }
    guard attempt < 10 else { waiting = false; raised = false; return }
    if attempt == 1 || attempt == 4 { _ = target.hide() }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.04) { [weak self] in
      self?.verifyHidden(attempt: attempt + 1)
    }
  }

  func release() {
    restoring = true
    let visible = windows.contains { $0.isVisible && !$0.isMiniaturized }
    let key = windows.contains { $0.isKeyWindow }
    if visible && !target.isTerminated && target.isHidden {
      restoreGeometry()
      _ = target.unhide()
      if key { target.activate(options: []) }
    }
    for window in windows { window.orderOut(nil); window.contentView = nil }
    windows.removeAll()
  }
}
