import AppKit
import AVFoundation
import Carbon
import QuartzCore

@MainActor
protocol PracticeAlarmPlayer: AnyObject {
    var numberOfLoops: Int { get set }
    func play() -> Bool
    func stop()
}

extension AVAudioPlayer: PracticeAlarmPlayer {}

private final class PracticeCompletionButton: NSButton {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

@MainActor
final class MacPracticeControls: NSObject {
    enum State: String {
        case idle, running, paused
    }

    struct PomodoroAlarm: Equatable {
        let sessionID: String
        let deadline: Date
        let sound: Bool
        let pauseLimit: Bool

        init?(message: [String: Any]) {
            guard let id = message["sessionID"] as? String, !id.isEmpty, id.count <= 128,
                  let instant = message["deadline"] as? Double, instant.isFinite, instant > 0,
                  let sound = message["sound"] as? Bool else { return nil }
            sessionID = id
            deadline = Date(timeIntervalSince1970: instant / 1000)
            self.sound = sound
            pauseLimit = message["pauseLimit"] as? Bool ?? false
        }

        func matches(_ other: PomodoroAlarm?) -> Bool {
            sessionID == other?.sessionID && deadline == other?.deadline && pauseLimit == other?.pauseLimit
        }
    }

    private let toggle: () -> Void
    private let loadAlarm: @MainActor () -> (any PracticeAlarmPlayer)?
    private let onPomodoroDeadline: () -> Void
    private let alarmMaxDuration: TimeInterval
    private var hotKey: EventHotKeyRef?
    private var hotKeyHandler: EventHandlerRef?
    private var statusItem: NSStatusItem?
    private var panel: NSPanel?
    private var dismiss: DispatchWorkItem?
    private var alarmStop: DispatchWorkItem?
    private var alarm: (any PracticeAlarmPlayer)?
    private var pinnedKind: String?
    private var completionVisible: Bool { pinnedKind == "completed" }
    private var pinnedVisible: Bool { pinnedKind != nil }
    private var pendingAlarm: PomodoroAlarm?
    private var deadlineWork: DispatchWorkItem?
    private var lastCompleted: PomodoroAlarm?
    private var activity: NSObjectProtocol?
    private var keyHeld = false
    private static let signature: OSType = 0x534F5054 // SOPT

    init(loadAlarm: (@MainActor () -> (any PracticeAlarmPlayer)?)? = nil,
         onPomodoroDeadline: @escaping () -> Void = {},
         alarmMaxDuration: TimeInterval = 120.0,
         toggle: @escaping () -> Void) {
        self.loadAlarm = loadAlarm ?? { MacPracticeControls.systemAlarm() }
        self.onPomodoroDeadline = onPomodoroDeadline
        self.alarmMaxDuration = alarmMaxDuration
        self.toggle = toggle
    }

    static func systemAlarm() -> AVAudioPlayer? {
        let paths = [
            "/System/Library/PrivateFrameworks/ToneLibrary.framework/Versions/A/Resources/Ringtones/Radar.m4r",
            "/System/Library/Sounds/Glass.aiff",
        ]
        for path in paths {
            if let player = try? AVAudioPlayer(contentsOf: URL(fileURLWithPath: path)) { return player }
        }
        return nil
    }

    func install() {
        NSWorkspace.shared.notificationCenter.addObserver(
            self, selector: #selector(repositionCompletion(_:)),
            name: NSWorkspace.activeSpaceDidChangeNotification, object: nil
        )
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        item.button?.target = self
        item.button?.action = #selector(performToggle)
        statusItem = item
        setState(.idle)

        let events = [kEventHotKeyPressed, kEventHotKeyReleased].map {
            EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32($0))
        }
        let installStatus = InstallEventHandler(GetApplicationEventTarget(), { _, event, context in
            guard let event, let context else { return OSStatus(eventNotHandledErr) }
            var key = EventHotKeyID()
            let status = GetEventParameter(event, EventParamName(kEventParamDirectObject),
                                           EventParamType(typeEventHotKeyID), nil,
                                           MemoryLayout<EventHotKeyID>.size, nil, &key)
            return MainActor.assumeIsolated {
                guard status == noErr, key.signature == MacPracticeControls.signature, key.id == 1 else {
                    return OSStatus(eventNotHandledErr)
                }
                let controls = Unmanaged<MacPracticeControls>.fromOpaque(context).takeUnretainedValue()
                if GetEventKind(event) == UInt32(kEventHotKeyReleased) {
                    controls.keyHeld = false
                } else if !controls.keyHeld {
                    controls.keyHeld = true
                    controls.performToggle()
                }
                return noErr
            }
        }, events.count, events, Unmanaged.passUnretained(self).toOpaque(), &hotKeyHandler)
        if installStatus == noErr,
           RegisterEventHotKey(UInt32(kVK_ANSI_T), UInt32(controlKey | shiftKey),
                               EventHotKeyID(signature: Self.signature, id: 1),
                               GetApplicationEventTarget(), UInt32(kEventHotKeyExclusive), &hotKey) == noErr {
            return
        }
        if let hotKeyHandler { RemoveEventHandler(hotKeyHandler) }
        hotKeyHandler = nil
        show(kind: "blocked", text: "无法注册 ⌃⇧T，可点击菜单栏计时图标")
    }

    func uninstall() {
        NSWorkspace.shared.notificationCenter.removeObserver(self)
        if let hotKey { UnregisterEventHotKey(hotKey) }
        if let hotKeyHandler { RemoveEventHandler(hotKeyHandler) }
        if let statusItem { NSStatusBar.system.removeStatusItem(statusItem) }
        dismiss?.cancel()
        panel?.orderOut(nil)
        setPomodoroAlarm(nil)
        stopAlarm()
    }

    func setPomodoroAlarm(_ next: PomodoroAlarm?) {
        let next = next.flatMap { $0.matches(lastCompleted) ? nil : $0 }
        guard next != pendingAlarm else { return }
        deadlineWork?.cancel()
        deadlineWork = nil
        pendingAlarm = next
        updateBackgroundActivity()
        guard let next else { return }
        let work = DispatchWorkItem { [weak self] in
            guard let self, self.pendingAlarm == next else { return }
            if !next.pauseLimit { self.completePomodoro(next) }
            self.onPomodoroDeadline()
        }
        deadlineWork = work
        DispatchQueue.main.asyncAfter(wallDeadline: .now() + max(0, next.deadline.timeIntervalSinceNow), execute: work)
    }

    func completePomodoro(_ completed: PomodoroAlarm) {
        guard !completed.matches(lastCompleted) else { return }
        lastCompleted = completed
        if completed.matches(pendingAlarm) { setPomodoroAlarm(nil) }
        showCompletion(sound: completed.sound)
    }

    private func updateBackgroundActivity() {
        if pendingAlarm != nil || completionVisible {
            if activity == nil {
                activity = ProcessInfo.processInfo.beginActivity(
                    options: [.userInitiatedAllowingIdleSystemSleep], reason: "SELF OS Pomodoro deadline and alert"
                )
            }
        } else if let activity {
            ProcessInfo.processInfo.endActivity(activity)
            self.activity = nil
        }
    }

    @objc private func performToggle() {
        toggle()
    }

    func setState(_ state: State) {
        let symbol: String
        let label: String
        switch state {
        case .idle:
            symbol = "timer"
            label = "推进计时"
        case .running:
            symbol = "record.circle.fill"
            label = "推进计时中"
        case .paused:
            symbol = "pause.circle.fill"
            label = "推进已暂停"
        }
        let title = label + " · ⌃⇧T"
        statusItem?.button?.image = NSImage(systemSymbolName: symbol, accessibilityDescription: title)
        statusItem?.button?.toolTip = title
        if (pinnedKind == "paused" && state != .paused) || (pinnedKind == "completed" && state == .running) {
            dismissPinned()
        }
    }

    // MARK: - Hint pill (Apple Focus / Liquid Glass style)

    private static let live = NSColor(srgbRed: 0.19, green: 0.82, blue: 0.35, alpha: 1) // Apple system green
    private static let amber = NSColor(srgbRed: 1.0, green: 0.62, blue: 0.04, alpha: 1) // Apple system orange
    private static let pillHeight: CGFloat = 54
    private static let canvasPadX: CGFloat = 32
    private static let canvasPadTop: CGFloat = 36
    private static let canvasPadBottom: CGFloat = 40
    private var showGeneration: UInt64 = 0

    private struct HintContent {
        let symbol: String
        let tint: NSColor
        let opticalOffsetX: CGFloat
        let title: String
        let subtitle: String
        let monoSubtitle: Bool
    }

    /// Map hotkey feedback into Apple Focus-style two-line copy (Action + Domain) that never truncates.
    private static func content(kind: String, text: String) -> HintContent? {
        let parts = text.components(separatedBy: " · ")
        let trailing = parts.count > 1 ? parts.dropFirst().joined(separator: " · ") : ""
        switch kind {
        case "started":
            return HintContent(
                symbol: "play.fill", tint: live, opticalOffsetX: 1,
                title: "开始计时", subtitle: trailing.isEmpty ? "推进计时" : trailing, monoSubtitle: false
            )
        case "resumed":
            return HintContent(
                symbol: "play.fill", tint: live, opticalOffsetX: 1,
                title: "继续计时", subtitle: trailing.isEmpty ? "推进计时" : trailing, monoSubtitle: false
            )
        case "paused":
            return HintContent(
                symbol: "pause.fill", tint: amber, opticalOffsetX: 0,
                title: "已暂停",
                subtitle: trailing.isEmpty ? "推进计时" : trailing,
                monoSubtitle: !trailing.isEmpty
            )
        case "bound":
            return HintContent(
                symbol: "checkmark.circle.fill", tint: .labelColor, opticalOffsetX: 0,
                title: "已绑定 ⌃⇧T", subtitle: trailing.isEmpty ? "推进快捷键" : trailing, monoSubtitle: false
            )
        case "blocked":
            return HintContent(
                symbol: "exclamationmark.circle.fill", tint: .secondaryLabelColor, opticalOffsetX: 0,
                title: "推进计时", subtitle: text, monoSubtitle: false
            )
        case "completed":
            return HintContent(
                symbol: "checkmark.circle.fill", tint: live, opticalOffsetX: 0,
                title: "番茄钟完成", subtitle: "已记录 25 分钟", monoSubtitle: false
            )
        case "pauseLimitExpired":
            return HintContent(
                symbol: "exclamationmark.circle.fill", tint: amber, opticalOffsetX: 0,
                title: "番茄钟暂停超时", subtitle: "专注时间已保留", monoSubtitle: false
            )
        default:
            return nil
        }
    }

    private static func pillMask(size: NSSize) -> NSImage {
        let radius = size.height / 2
        return NSImage(size: size, flipped: false) { rect in
            NSColor.black.setFill()
            NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius).fill()
            return true
        }
    }

    private static func singleLineLabel(_ string: String, font: NSFont, color: NSColor) -> NSTextField {
        let field = NSTextField(labelWithString: string)
        field.font = font
        field.textColor = color
        field.alignment = .center
        field.isSelectable = false
        field.maximumNumberOfLines = 1
        field.lineBreakMode = .byTruncatingTail
        field.sizeToFit()
        return field
    }

    private static func makeGlassSurface(frame: NSRect, contentView: NSView) -> NSView {
        let radius = frame.height / 2
        if #available(macOS 26.0, *) {
            let glass = NSGlassEffectView(frame: frame)
            glass.style = .regular
            glass.cornerRadius = radius
            glass.tintColor = nil
            glass.contentView = contentView
            return glass
        }
        // Graceful fallback for macOS 14–15: smoked glass capsule with exact pill mask.
        let blur = NSVisualEffectView(frame: frame)
        blur.material = .hudWindow
        blur.blendingMode = .behindWindow
        blur.state = .active
        blur.maskImage = pillMask(size: frame.size)
        let rim = NSView(frame: NSRect(origin: .zero, size: frame.size))
        rim.wantsLayer = true
        rim.layer?.cornerRadius = radius
        rim.layer?.cornerCurve = .circular
        rim.layer?.borderWidth = 0.75
        rim.layer?.borderColor = NSColor(white: 1, alpha: 0.16).cgColor
        rim.addSubview(contentView)
        blur.addSubview(rim)
        return blur
    }

    private func anchorScreenAndCenterX(pillWidth: CGFloat) -> (NSRect, CGFloat) {
        let activeScreen = NSScreen.screens.first { $0.frame.contains(NSEvent.mouseLocation) } ?? NSScreen.main
        let area = activeScreen?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1280, height: 800)
        if let activeScreen,
           let button = statusItem?.button,
           let buttonWindow = button.window,
           buttonWindow.isVisible,
           buttonWindow.isOnActiveSpace {
            let rectInWindow = button.convert(button.bounds, to: nil)
            let buttonRect = buttonWindow.convertToScreen(rectInWindow)
            let center = NSPoint(x: buttonRect.midX, y: buttonRect.midY)
            if buttonRect.width > 0, buttonRect.height > 0,
               activeScreen.frame.contains(center),
               buttonRect.minY >= area.maxY - 2 {
                let minCenter = area.minX + 12 + pillWidth / 2
                let maxCenter = area.maxX - 12 - pillWidth / 2
                return (area, min(max(buttonRect.midX, minCenter), maxCenter))
            }
        }
        return (area, area.midX)
    }

    private static func anchoredTransform(size: NSSize, scale: CGFloat, translateY: CGFloat) -> CATransform3D {
        let cx = size.width / 2
        let cy = size.height
        var t = CATransform3DIdentity
        t = CATransform3DTranslate(t, cx, cy + translateY, 0)
        t = CATransform3DScale(t, scale, scale, 1)
        t = CATransform3DTranslate(t, -cx, -cy, 0)
        return t
    }

    private static func springTransform(from: CATransform3D, to: CATransform3D) -> CASpringAnimation {
        let anim = CASpringAnimation(keyPath: "transform")
        anim.fromValue = NSValue(caTransform3D: from)
        anim.toValue = NSValue(caTransform3D: to)
        anim.mass = 1.0
        anim.stiffness = 380
        anim.damping = 27
        anim.initialVelocity = 0
        anim.duration = anim.settlingDuration
        return anim
    }

    func showCompletion(sound: Bool) {
        show(kind: "completed", text: "番茄钟完成 · 已记录 25 分钟", sound: sound)
    }

    @objc func dismissCompletion() {
        dismissPinned()
    }

    @objc private func dismissPinned() {
        guard pinnedVisible else { return }
        showGeneration &+= 1
        dismiss?.cancel()
        dismiss = nil
        panel?.orderOut(nil)
        panel = nil
        stopAlarm()
    }

    private func stopAlarmAudio() {
        alarmStop?.cancel()
        alarmStop = nil
        alarm?.stop()
        alarm = nil
    }

    private func stopAlarm() {
        stopAlarmAudio()
        pinnedKind = nil
        updateBackgroundActivity()
    }

    private func positionCompletion(_ hint: NSWindow) {
        guard let screen = NSScreen.screens.first(where: { $0.frame.contains(NSEvent.mouseLocation) })
                ?? NSScreen.main else { return }
        let safeTop = min(screen.visibleFrame.maxY, screen.frame.maxY - screen.safeAreaInsets.top)
        hint.setFrameOrigin(NSPoint(
            x: round(screen.frame.midX - hint.frame.width / 2),
            y: round(safeTop - Self.pillHeight - Self.canvasPadBottom - 8)
        ))
    }

    @objc private func repositionCompletion(_ notification: Notification) {
        guard pinnedVisible, let panel else { return }
        positionCompletion(panel)
        panel.orderFrontRegardless()
    }

    func show(kind: String, text: String, sound: Bool = false) {
        let completed = kind == "completed"
        let paused = kind == "paused"
        let pinned = completed || paused
        if completionVisible && !completed && (kind == "bound" || kind == "blocked") { return }
        let fullText = String(text.prefix(120))
        guard let content = Self.content(kind: kind, text: fullText) else { return }

        showGeneration &+= 1
        let generation = showGeneration
        dismiss?.cancel()
        dismiss = nil
        stopAlarm()
        if let old = panel {
            old.orderOut(nil)
            panel = nil
        }

        let height = Self.pillHeight
        let titleFont = NSFont.systemFont(ofSize: 13.5, weight: .semibold)
        let subFont = content.monoSubtitle
            ? NSFont.monospacedDigitSystemFont(ofSize: 12.5, weight: .medium)
            : NSFont.systemFont(ofSize: 12.5, weight: .medium)
        let titleField = Self.singleLineLabel(content.title, font: titleFont, color: .labelColor)
        let subtitleField = Self.singleLineLabel(content.subtitle, font: subFont, color: .secondaryLabelColor)

        // Reserve symmetric side zones around the centered 2-line stack, matching Apple's Focus pill geometry.
        let iconLeading: CGFloat = 18
        let iconSlotWidth: CGFloat = 22
        let sideZone = iconLeading + iconSlotWidth + 14 // 54pt on left & right so text stays optically centered
        let rawTextWidth = max(ceil(titleField.frame.width), ceil(subtitleField.frame.width))
        let maxPillWidth: CGFloat = 420
        let textWidth = min(rawTextWidth, max(100, maxPillWidth - sideZone * 2))
        let pillSize = NSSize(width: max(224, ceil(textWidth + sideZone * 2)), height: height)
        let pillRect = NSRect(origin: .zero, size: pillSize)

        let inner = NSView(frame: pillRect)
        let glyphConfig = NSImage.SymbolConfiguration(pointSize: 19, weight: .medium)
        let glyphImage = NSImage(systemSymbolName: content.symbol, accessibilityDescription: content.title)?
            .withSymbolConfiguration(glyphConfig)
        let glyphSize = glyphImage?.size ?? NSSize(width: 20, height: 20)
        let glyph = NSImageView(frame: NSRect(
            x: iconLeading + round((iconSlotWidth - glyphSize.width) / 2) + content.opticalOffsetX,
            y: round((height - glyphSize.height) / 2),
            width: glyphSize.width,
            height: glyphSize.height
        ))
        glyph.image = glyphImage
        glyph.contentTintColor = content.tint
        inner.addSubview(glyph)

        let titleH = ceil(titleField.frame.height)
        let subH = ceil(subtitleField.frame.height)
        let lineGap: CGFloat = 2
        let blockH = titleH + lineGap + subH
        let blockBottom = round((height - blockH) / 2)
        let textX = round((pillSize.width - textWidth) / 2)
        subtitleField.frame = NSRect(x: textX, y: blockBottom, width: textWidth, height: subH)
        titleField.frame = NSRect(x: textX, y: blockBottom + subH + lineGap, width: textWidth, height: titleH)
        inner.addSubview(titleField)
        inner.addSubview(subtitleField)
        if pinned {
            let close = PracticeCompletionButton(frame: pillRect)
            close.setButtonType(.momentaryPushIn)
            close.isBordered = false
            close.title = ""
            close.target = self
            close.action = #selector(dismissPinned)
            close.setAccessibilityLabel(completed ? "关闭番茄钟提醒" : "关闭暂停提醒")
            inner.addSubview(close)
        }

        // Oversized transparent canvas gives Liquid Glass shadow & spring overshoot room without clipping.
        let padX = Self.canvasPadX
        let padBottom = Self.canvasPadBottom
        let padTop = Self.canvasPadTop
        let canvasSize = NSSize(width: pillSize.width + padX * 2, height: pillSize.height + padTop + padBottom)
        let canvas = NSView(frame: NSRect(origin: .zero, size: canvasSize))
        canvas.wantsLayer = true

        let pillFrame = NSRect(x: padX, y: padBottom, width: pillSize.width, height: pillSize.height)
        let pillHost = NSView(frame: pillFrame)
        pillHost.wantsLayer = true
        let surface = Self.makeGlassSurface(frame: pillRect, contentView: inner)
        pillHost.addSubview(surface)
        canvas.addSubview(pillHost)

        let hint = NSPanel(
            contentRect: NSRect(origin: .zero, size: canvasSize),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        hint.title = fullText
        hint.isOpaque = false
        hint.backgroundColor = .clear
        hint.hasShadow = false // Native Liquid Glass renders its own optical shadow; fallback gets layer shadow below.
        if #unavailable(macOS 26.0) {
            pillHost.layer?.shadowColor = NSColor.black.cgColor
            pillHost.layer?.shadowOpacity = 0.36
            pillHost.layer?.shadowRadius = 14
            pillHost.layer?.shadowOffset = CGSize(width: 0, height: -4)
        }
        hint.level = .statusBar
        hint.collectionBehavior = pinned
            ? [.canJoinAllSpaces, .canJoinAllApplications, .fullScreenAuxiliary, .ignoresCycle]
            : [.moveToActiveSpace, .fullScreenAuxiliary, .transient, .ignoresCycle]
        hint.ignoresMouseEvents = !pinned
        hint.hidesOnDeactivate = false
        hint.contentView = canvas
        hint.setAccessibilityLabel(fullText)

        if pinned {
            positionCompletion(hint)
        } else {
            let (area, centerX) = anchorScreenAndCenterX(pillWidth: pillSize.width)
            let pillOriginX = round(centerX - pillSize.width / 2)
            let pillOriginY = round(area.maxY - pillSize.height - 8)
            hint.setFrameOrigin(NSPoint(x: pillOriginX - padX, y: pillOriginY - padBottom))
        }

        panel = hint
        pinnedKind = pinned ? kind : nil
        updateBackgroundActivity()
        hint.orderFrontRegardless()
        if completed && sound, let player = loadAlarm() {
            player.numberOfLoops = -1
            if player.play() {
                alarm = player
                let stopWork = DispatchWorkItem { [weak self] in
                    guard let self, self.showGeneration == generation else { return }
                    self.stopAlarmAudio()
                }
                alarmStop = stopWork
                DispatchQueue.main.asyncAfter(deadline: .now() + alarmMaxDuration, execute: stopWork)
            }
        }

        // Animate around top-center pivot (keeping default AppKit anchorPoint intact) so it emerges out from under the menu bar.
        if let layer = pillHost.layer {
            let startTransform = Self.anchoredTransform(size: pillSize, scale: 0.72, translateY: 16)
            CATransaction.begin()
            layer.transform = CATransform3DIdentity
            layer.opacity = 1
            layer.add(Self.springTransform(from: startTransform, to: CATransform3DIdentity), forKey: "enterTransform")
            let fade = CABasicAnimation(keyPath: "opacity")
            fade.fromValue = 0
            fade.toValue = 1
            fade.duration = 0.16
            fade.timingFunction = CAMediaTimingFunction(name: .easeOut)
            layer.add(fade, forKey: "enterOpacity")
            CATransaction.commit()
        }

        NSAccessibility.post(
            element: NSApp as Any,
            notification: .announcementRequested,
            userInfo: [
                .announcement: fullText,
                .priority: NSAccessibilityPriorityLevel.high.rawValue,
            ]
        )

        if pinned { return }

        let hide = DispatchWorkItem { [weak self, weak hint, weak pillHost] in
            guard let self, let hint, self.showGeneration == generation else { return }
            guard let layer = pillHost?.layer else {
                hint.orderOut(nil)
                if self.panel === hint { self.panel = nil }
                return
            }
            let endTransform = Self.anchoredTransform(size: pillSize, scale: 0.78, translateY: 14)
            let curve = CAMediaTimingFunction(controlPoints: 0.4, 0, 0.2, 1)

            CATransaction.begin()
            CATransaction.setCompletionBlock { [weak self, weak hint] in
                MainActor.assumeIsolated {
                    hint?.orderOut(nil)
                    if let self, let hint, self.panel === hint {
                        self.panel = nil
                    }
                }
            }
            let move = CABasicAnimation(keyPath: "transform")
            move.fromValue = NSValue(caTransform3D: layer.presentation()?.transform ?? CATransform3DIdentity)
            move.toValue = NSValue(caTransform3D: endTransform)
            move.duration = 0.24
            move.timingFunction = curve

            let fade = CABasicAnimation(keyPath: "opacity")
            fade.fromValue = layer.presentation()?.opacity ?? 1
            fade.toValue = 0
            fade.duration = 0.22
            fade.timingFunction = curve

            layer.transform = endTransform
            layer.opacity = 0
            layer.add(move, forKey: "exitTransform")
            layer.add(fade, forKey: "exitOpacity")
            CATransaction.commit()
        }
        dismiss = hide
        let seconds = kind == "blocked" ? 2.4 : 1.6
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: hide)
    }
}
