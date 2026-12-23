import AppKit
import Foundation
import WebKit

private func check(_ condition: @autoclosure () -> Bool, _ message: String, file: StaticString = #file, line: UInt = #line) {
    if !condition() {
        fputs("FAIL [\(file):\(line)]: \(message)\n", stderr)
        exit(1)
    }
}

@MainActor
private func waitUntil(timeout: TimeInterval = 8.0, _ predicate: () -> Bool) -> Bool {
    let deadline = Date().addingTimeInterval(timeout)
    while Date() < deadline {
        if predicate() { return true }
        RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(0.02))
    }
    return predicate()
}

@MainActor
private func sleepRunLoop(_ seconds: TimeInterval) {
    let deadline = Date().addingTimeInterval(seconds)
    while Date() < deadline {
        RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(0.02))
    }
}

@MainActor
private func evalJS(_ webView: WKWebView, _ script: String) -> Any? {
    var done = false
    var value: Any?
    var err: Error?
    webView.evaluateJavaScript(script) { res, e in
        value = res
        err = e
        done = true
    }
    _ = waitUntil(timeout: 5.0) { done }
    if let err {
        fputs("JS Error for `\(script)`: \(err)\n", stderr)
    }
    return value
}

// MARK: - 1. Pure Policy & Staging Unit Checks

private func runPurePolicyAndStagingChecks(externalVolumeDir: URL?) throws {
    // Endpoint normalization & credential rejection
    check(SelfOSEndpoint.normalize("example.com:9443")?.absoluteString == "https://example.com:9443", "normalize bare host")
    check(SelfOSEndpoint.normalize("https://user:pass@example.com:9443") == nil, "reject embedded credentials")
    check(SelfOSEndpoint.normalize("http://example.com:9443") == nil, "reject plain HTTP on remote host")
    check(SelfOSEndpoint.normalize("http://127.0.0.1:8900/some/path?x=1")?.absoluteString == "http://127.0.0.1:8900", "allow loopback HTTP and strip path")

    let app = OriginKey(scheme: "https", host: "selfos.example", port: 9443)
    let bridge = OriginKey(scheme: "http", host: "127.0.0.1", port: 18766)

    // Prefix spoofing check
    let spoofURL = URL(string: "https://selfos.example.attacker.tld:9443/steal")!
    check(
        SelfOSSecurityPolicy.decideAction(
            appOrigin: app,
            wechatOrigin: bridge,
            url: spoofURL,
            shouldPerformDownload: false,
            sourceIsMainFrame: true,
            sourceOrigin: app,
            targetFrameExists: true,
            targetIsMainFrame: true,
            isLinkActivated: true
        ) == .openExternal(spoofURL),
        "prefix-spoofed host must not match appOrigin"
    )

    // Blob restrictions
    let goodBlob = URL(string: "blob:https://selfos.example:9443/1234-5678")!
    let evilBlob = URL(string: "blob:https://evil.example/1234-5678")!
    check(
        SelfOSSecurityPolicy.decideAction(
            appOrigin: app,
            url: goodBlob,
            shouldPerformDownload: true,
            sourceIsMainFrame: true,
            sourceOrigin: app,
            targetFrameExists: true,
            targetIsMainFrame: true,
            isLinkActivated: false
        ) == .download,
        "trusted main-frame same-origin blob download allowed"
    )
    check(
        SelfOSSecurityPolicy.decideAction(
            appOrigin: app,
            url: goodBlob,
            shouldPerformDownload: true,
            sourceIsMainFrame: false,
            sourceOrigin: bridge,
            targetFrameExists: true,
            targetIsMainFrame: false,
            isLinkActivated: false
        ) == .cancel,
        "subframe must not trigger blob download"
    )
    check(
        SelfOSSecurityPolicy.decideAction(
            appOrigin: app,
            url: evilBlob,
            shouldPerformDownload: true,
            sourceIsMainFrame: true,
            sourceOrigin: app,
            targetFrameExists: true,
            targetIsMainFrame: true,
            isLinkActivated: false
        ) == .cancel,
        "cross-origin blob must be cancelled"
    )

    // about: restrictions
    check(
        SelfOSSecurityPolicy.decideAction(
            appOrigin: app,
            url: URL(string: "about:blank"),
            shouldPerformDownload: true,
            sourceIsMainFrame: true,
            sourceOrigin: app,
            targetFrameExists: true,
            targetIsMainFrame: true,
            isLinkActivated: false
        ) == .cancel,
        "about:blank download must be cancelled"
    )
    check(
        SelfOSSecurityPolicy.decideAction(
            appOrigin: app,
            url: URL(string: "about:srcdoc"),
            shouldPerformDownload: false,
            sourceIsMainFrame: true,
            sourceOrigin: app,
            targetFrameExists: true,
            targetIsMainFrame: true,
            isLinkActivated: false
        ) == .cancel,
        "non-blank about URL must be cancelled"
    )

    // Cross-origin download attribute & redirects
    let evilDownload = URL(string: "https://evil.example/payload.dmg")!
    for targetFrameExists in [true, false] {
        check(
            SelfOSSecurityPolicy.decideAction(
                appOrigin: app, url: evilDownload, shouldPerformDownload: false,
                sourceIsMainFrame: true, sourceOrigin: app, targetFrameExists: targetFrameExists,
                targetIsMainFrame: true, isLinkActivated: false
            ) == .cancel,
            "automatic external navigation must not open the system browser"
        )
    }
    check(
        SelfOSSecurityPolicy.decideAction(
            appOrigin: app,
            url: evilDownload,
            shouldPerformDownload: true,
            sourceIsMainFrame: true,
            sourceOrigin: app,
            targetFrameExists: true,
            targetIsMainFrame: true,
            isLinkActivated: false
        ) == .cancel,
        "cross-origin automatic download must be cancelled"
    )
    check(
        !SelfOSSecurityPolicy.allowDownloadRedirect(appOrigin: app, newRequestURL: evilDownload),
        "cross-origin download redirect must be rejected"
    )
    check(
        SelfOSSecurityPolicy.allowDownloadRedirect(
            appOrigin: app,
            newRequestURL: URL(string: "https://selfos.example:9443/exports/2.json")
        ),
        "same-origin download redirect allowed"
    )
    check(
        SelfOSSecurityPolicy.decideResponse(
            appOrigin: app,
            wechatOrigin: bridge,
            responseURL: URL(string: "http://127.0.0.1:18766/embedded"),
            isForMainFrame: false,
            canShowMIMEType: false
        ) == .cancel,
        "subframe binary response must not enter download flow"
    )

    // Staging permissions, stale dead-PID cleanup, live-PID preservation, and cross-volume commit
    let fm = FileManager.default
    let testRoot = fm.temporaryDirectory.appendingPathComponent("selfos-verify-\(UUID().uuidString)", isDirectory: true)
    defer { try? fm.removeItem(at: testRoot) }
    try fm.createDirectory(at: testRoot, withIntermediateDirectories: true)

    let deadDir = testRoot.appendingPathComponent("pid-424242-dead", isDirectory: true)
    let liveDir = testRoot.appendingPathComponent("pid-434343-live", isDirectory: true)
    try fm.createDirectory(at: deadDir, withIntermediateDirectories: true)
    try fm.createDirectory(at: liveDir, withIntermediateDirectories: true)

    ExportStagingManager.cleanupStaleProcessDirectories(
        in: testRoot,
        currentPID: 100,
        isProcessAlive: { pid in pid == 434343 }
    )
    check(!fm.fileExists(atPath: deadDir.path), "dead PID staging directory removed")
    check(fm.fileExists(atPath: liveDir.path), "live parallel PID staging directory preserved")

    let manager = try ExportStagingManager(baseRootDir: testRoot, pid: 100, cleanupStaleOnInit: false)
    let perms = (try fm.attributesOfItem(atPath: manager.instanceDir.path)[.posixPermissions] as? NSNumber)?.intValue ?? 0
    check(perms == 0o700, "instance staging directory must have 0700 permissions, got \(String(perms, radix: 8))")

    check(ExportStagingManager.sanitizeFilename("../../secret.json") == "secret.json", "path traversal stripped")
    check(ExportStagingManager.sanitizeFilename("..") == "self-os-export.dat", "dot-dot fallback")

    let conflictExport = try manager.createStagedExport(suggestedFilename: "conflict.json")
    let exportBytes = Data("NEW_EXPORT".utf8)
    let competingBytes = Data("KEEP_THIS_FILE".utf8)
    try exportBytes.write(to: conflictExport.tempFile)
    for existed in [false, true] {
        let target = testRoot.appendingPathComponent("conflict-\(existed).json")
        if existed { try Data("PREVIOUS_TARGET".utf8).write(to: target) }
        let approved = try ExportDestination(target)
        try competingBytes.write(to: target, options: .atomic)
        do {
            try manager.commitStagedExport(conflictExport, to: approved)
            check(false, "a new or replaced file may not be overwritten without confirmation")
        } catch {
            let current = try Data(contentsOf: target)
            let staged = try Data(contentsOf: conflictExport.tempFile)
            check(current == competingBytes, "file created or replaced after approval is preserved")
            check(staged == exportBytes, "conflict retains the original export for retry")
        }
    }
    manager.discardStagedExport(conflictExport)

    if let extVol = externalVolumeDir {
        let staged = try manager.createStagedExport(suggestedFilename: "cross-vol.json")
        let expected = Data("{\"crossVolume\":true,\"count\":42}\n".utf8)
        try expected.write(to: staged.tempFile)

        let existingDest = extVol.appendingPathComponent("existing-export.json")
        try Data("OLD_CONTENT".utf8).write(to: existingDest)

        try manager.commitStagedExport(staged, to: ExportDestination(existingDest))
        let saved = try Data(contentsOf: existingDest)
        check(saved == expected, "cross-volume overwrite must write exact new bytes")
        check(!fm.fileExists(atPath: staged.exportDir.path), "staged export cleaned up after cross-volume commit")
        print("SELFOS_CROSS_VOLUME_OK")
    }

    // Treasury Mac local pause preservation across manual confirm, auto-continuation, and cross-wallet opt-in isolation
    let t0 = Date(timeIntervalSince1970: 1_700_000_000)
    let afterOneInterval = t0.addingTimeInterval(901)
    let pausedA = CollectorAccount(
        walletName: "OKX A",
        walletId: "wallet-a",
        collectorCredential: "grant-a-old",
        interval: 15,
        paused: true,
        lastRun: t0
    )
    let pausedB = CollectorAccount(
        walletName: "OKX B",
        walletId: "wallet-b",
        collectorCredential: "grant-b-old",
        interval: 15,
        paused: true,
        lastRun: t0
    )

    // 1. Existing paused config without resume opt-in stays paused and is skipped after 901s
    var reconfirmedA = pausedA
    reconfirmedA.collectorCredential = "grant-a-new"
    reconfirmedA.paused = TreasuryManager.resolvedPauseAfterManualConfirm(
        item: pausedA,
        existingAccounts: [pausedA],
        committedWalletId: "wallet-a",
        resumeAfterConfirm: false,
        resumeTargetWalletId: "wallet-a"
    )
    reconfirmedA.lastRun = t0
    check(reconfirmedA.paused, "existing paused config must remain paused when unchecked")
    let rows1 = TreasuryManager.mergeCommittedAccount(reconfirmedA, into: [pausedA])
    check(rows1.count == 1 && rows1[0].walletId == "wallet-a", "merge replaces existing wallet row")
    check(TreasuryManager.dueAutomaticAccounts(in: rows1, now: afterOneInterval).isEmpty, "paused config skipped after 901s")

    // 2. Existing paused config WITH explicit resume opt-in enters schedule after 901s
    var resumedA = pausedA
    resumedA.collectorCredential = "grant-a-resumed"
    resumedA.paused = TreasuryManager.resolvedPauseAfterManualConfirm(
        item: pausedA,
        existingAccounts: [pausedA],
        committedWalletId: "wallet-a",
        resumeAfterConfirm: true,
        resumeTargetWalletId: "wallet-a"
    )
    resumedA.lastRun = t0
    check(!resumedA.paused, "explicit opt-in resume clears pause for matching wallet")
    check(TreasuryManager.dueAutomaticAccounts(in: [resumedA], now: afterOneInterval).count == 1, "resumed config due after 901s")

    // 3. New connection (walletId == nil) auto-continuing paused wallet A preserves pause until explicitly resumed
    var autoContinued = CollectorAccount(
        walletName: "OKX A",
        walletId: nil,
        collectorCredential: "grant-a-auto",
        interval: 15,
        paused: false,
        lastRun: t0
    )
    autoContinued.paused = TreasuryManager.resolvedPauseAfterManualConfirm(
        item: autoContinued,
        existingAccounts: [pausedA],
        committedWalletId: "wallet-a",
        resumeAfterConfirm: false,
        resumeTargetWalletId: nil
    )
    autoContinued.walletId = "wallet-a"
    check(autoContinued.paused, "auto-continuation into paused wallet must preserve local pause")
    let rowsAuto = TreasuryManager.mergeCommittedAccount(autoContinued, into: [pausedA])
    check(rowsAuto.count == 1 && rowsAuto[0].walletId == "wallet-a" && rowsAuto[0].paused, "merged auto-continued row stays paused")
    check(TreasuryManager.dueAutomaticAccounts(in: rowsAuto, now: afterOneInterval).isEmpty, "auto-continued paused wallet must not re-enter schedule after 901s")
    var explicitlyResumed = rowsAuto[0]
    explicitlyResumed.paused = false
    check(TreasuryManager.dueAutomaticAccounts(in: [explicitlyResumed], now: afterOneInterval).count == 1, "explicit resume re-enables schedule")

    // 4. Cross-wallet isolation: resume opt-in for wallet A must never unpause wallet B
    let pausedForB = TreasuryManager.resolvedPauseAfterManualConfirm(
        item: pausedA,
        existingAccounts: [pausedA, pausedB],
        committedWalletId: "wallet-b",
        resumeAfterConfirm: true,
        resumeTargetWalletId: "wallet-a"
    )
    check(pausedForB, "wallet A resume choice must never apply to wallet B")

    // 5. Brand-new wallet first connect is active and enters schedule after 901s
    var freshC = CollectorAccount(
        walletName: "Binance C",
        walletId: nil,
        collectorCredential: "grant-c",
        interval: 15,
        paused: false,
        lastRun: t0
    )
    freshC.paused = TreasuryManager.resolvedPauseAfterManualConfirm(
        item: freshC,
        existingAccounts: [pausedA],
        committedWalletId: "wallet-c",
        resumeAfterConfirm: false,
        resumeTargetWalletId: nil
    )
    freshC.walletId = "wallet-c"
    check(!freshC.paused, "brand-new wallet first connect starts unpaused")
    let rowsWithFresh = TreasuryManager.mergeCommittedAccount(freshC, into: [pausedA])
    check(rowsWithFresh.count == 2, "new wallet does not overwrite paused wallet A")
    let dueFresh = TreasuryManager.dueAutomaticAccounts(in: rowsWithFresh, now: afterOneInterval)
    check(dueFresh.count == 1 && dueFresh[0].walletId == "wallet-c", "only new unpaused wallet C is due after 901s")
}

// MARK: - 2. Real AppKit + WKWebView + WKDownload End-to-End Verification

@MainActor
private func runWebKitAndWindowChecks(
    appURL: URL,
    bridgeURL: URL,
    evilURL: URL,
    externalVolumeDir: URL?
) throws {
    let fm = FileManager.default
    let workDir = fm.temporaryDirectory.appendingPathComponent("selfos-e2e-\(UUID().uuidString)", isDirectory: true)
    try fm.createDirectory(at: workDir, withIntermediateDirectories: true)
    defer { try? fm.removeItem(at: workDir) }

    let stagingRoot = workDir.appendingPathComponent("staging", isDirectory: true)
    let delegate = SelfOSAppDelegate()
    NSApp.delegate = delegate

    let controller = SelfOSWindowController(
        websiteDataStore: .nonPersistent(),
        exportBaseRootDir: stagingRoot
    )
    controller.endpointOverrideForTesting = appURL
    controller.wechatBridgeOrigin = OriginKey(url: bridgeURL)!

    var openedExternal: [URL] = []
    controller.externalURLOpener = { url in
        openedExternal.append(url)
    }
    delegate.installController(controller)
    controller.showAndLoadIfNeeded()

    // 1. Same-origin load + WeChat bridge subframe allowed + evil subframe blocked + theme sync
    let loaded = waitUntil(timeout: 8.0) {
        (evalJS(controller.webView, "document.readyState") as? String) == "complete"
            && (evalJS(controller.webView, "window.__pageReady === true") as? Bool) == true
    }
    check(loaded, "main synthetic page loaded")
    _ = evalJS(controller.webView, """
        (async () => {
          const port = window.webkit.messageHandlers.selfOSAppLock;
          const read = () => port.postMessage(JSON.stringify({action:"read",beta:true}));
          const first = await read();
          const second = await read();
          const denied = await port.postMessage('{"action":"read"}').then(()=>false,()=>true);
          window.__lockVerified = denied && first.revision === second.revision && !first.configured &&
            first.locked.length === 0 && !first.monitorRunning && !("verifier" in first);
        })(); true;
        """)
    check(waitUntil { evalJS(controller.webView, "window.__lockVerified") as? Bool == true },
          "isolated AppLock read and beta gate over WKScriptMessageHandlerWithReply")

    // Give subframes a brief moment to settle
    sleepRunLoop(0.4)
    check(controller.webView.url?.host == appURL.host && controller.webView.url?.port == appURL.port, "stayed on appOrigin")
    check(
        (evalJS(controller.webView, "document.documentElement.getAttribute('data-shell')") as? String) == "macos",
        "data-shell=macos injected at document start"
    )
    check(controller.window.styleMask.contains(.fullSizeContentView), "window uses fullSizeContentView unified chrome")
    check(controller.window.toolbarStyle == .unifiedCompact, "window uses unifiedCompact toolbar style")
    _ = evalJS(controller.webView, """
        window.__selfOSPracticeShortcut = async () => {
          window.__practicePresses = (window.__practicePresses || 0) + 1;
          return [
            {kind: "started", text: "开始计时 · 自动化"},
            {kind: "paused", text: "已暂停 · 自动化 · 00:00:12"},
            {kind: "resumed", text: "继续计时 · 自动化"}
          ][window.__practicePresses - 1];
        };
        true;
        """)
    let priorKeyWindow = NSApp.keyWindow
    controller.togglePracticeTimer()
    let hint = { NSApp.windows.first { $0 is NSPanel && $0.isVisible && $0.ignoresMouseEvents } }
    check(waitUntil { hint() != nil }, "WKWebView async acknowledgement shows a mouse-transparent hint")
    check(hint()?.styleMask.contains(.nonactivatingPanel) == true, "practice hint does not activate app")
    check(NSApp.keyWindow === priorKeyWindow, "practice hint preserves the key window")
    check(evalJS(controller.webView, "window.__practicePresses") as? Int == 1, "one invocation per action")
    let labelsIn: (NSWindow?) -> [String] = { window in
        func collect(_ view: NSView?) -> [String] {
            guard let view else { return [] }
            let own = (view as? NSTextField).map { [$0.stringValue] } ?? []
            return own + view.subviews.flatMap { collect($0) }
        }
        return collect(window?.contentView)
    }
    check(waitUntil { labelsIn(hint()) == ["开始计时", "自动化"] }, "start acknowledgement renders action and domain")
    controller.togglePracticeTimer()
    let pinnedPaused = { NSApp.windows.first { $0 is NSPanel && $0.isVisible && !$0.ignoresMouseEvents && $0.title.contains("已暂停") } }
    check(waitUntil { labelsIn(pinnedPaused()) == ["已暂停", "自动化 · 00:00:12"] }, "pause acknowledgement renders domain and elapsed time")
    check(pinnedPaused()?.collectionBehavior.contains(.canJoinAllSpaces) == true, "paused pill stays pinned across spaces")
    controller.togglePracticeTimer()
    check(waitUntil { labelsIn(hint()) == ["继续计时", "自动化"] }, "resume acknowledgement renders action and domain")
    check(waitUntil(timeout: 3) { hint() == nil }, "practice hint dismisses itself")
    let completion = {
        NSApp.windows.first { $0.isVisible && $0.title == "番茄钟完成 · 已记录 25 分钟" }
    }
    _ = evalJS(controller.webView, """
        window.addEventListener("selfos-pomodoro-deadline", () => { window.__nativeDeadlineFired = true; });
        window.__alarm = {sessionID: "native-fixture", deadline: Date.now() + 250, sound: false};
        window.webkit.messageHandlers.selfOSPractice.postMessage({kind: "pomodoroSchedule", alarm: window.__alarm});
        true;
        """)
    check(waitUntil { completion() != nil }, "native deadline presents the hint without a web completion")
    check(waitUntil { evalJS(controller.webView, "window.__nativeDeadlineFired === true") as? Bool == true },
          "native deadline also asks the web store to reconcile")
    check(completion()?.collectionBehavior.contains(.canJoinAllSpaces) == true &&
          completion()?.collectionBehavior.contains(.canJoinAllApplications) == true &&
          completion()?.collectionBehavior.contains(.fullScreenAuxiliary) == true,
          "completion participates in other spaces and fullscreen applications")
    check(completion()?.ignoresMouseEvents == false, "completion is clickable")
    check(NSApp.keyWindow === priorKeyWindow, "completion does not take keyboard focus")
    sleepRunLoop(2)
    check(completion() != nil, "completion remains after regular hints would have disappeared")
    func closeButton(_ view: NSView?) -> NSButton? {
        guard let view else { return nil }
        if let button = view as? NSButton, button.accessibilityLabel() == "关闭番茄钟提醒" { return button }
        return view.subviews.lazy.compactMap(closeButton).first
    }
    if let button = closeButton(completion()?.contentView) {
        button.performClick(nil)
    } else {
        check(false, "completion exposes a close button")
    }
    check(waitUntil { completion() == nil }, "clicking the completion dismisses it")
    _ = evalJS(controller.webView, """
        window.webkit.messageHandlers.selfOSPractice.postMessage({kind: "pomodoroExpired", ...window.__alarm});
        true;
        """)
    sleepRunLoop(0.25)
    check(completion() == nil, "late web acknowledgement does not repeat a dismissed native completion")
    _ = evalJS(controller.webView, """
        window.webkit.messageHandlers.selfOSPractice.postMessage({
          kind: "pomodoroSchedule", alarm: {sessionID: "paused-fixture", deadline: Date.now() + 350, sound: false}
        });
        window.webkit.messageHandlers.selfOSPractice.postMessage({kind: "pomodoroSchedule", alarm: null});
        true;
        """)
    sleepRunLoop(0.6)
    check(completion() == nil, "clearing a paused countdown cancels its native alarm")
    final class TestAlarm: PracticeAlarmPlayer {
        var numberOfLoops = 0
        var playing = false
        func play() -> Bool { playing = true; return true }
        func stop() { playing = false }
    }
    let alarm = TestAlarm()
    let controls = MacPracticeControls(loadAlarm: { alarm }, alarmMaxDuration: 0.15) {}
    controls.showCompletion(sound: true)
    check(alarm.playing && alarm.numberOfLoops == -1, "with sound selected, the alarm loops")
    let alarmStopped = waitUntil(timeout: 1.0) { !alarm.playing }
    check(alarmStopped && completion() != nil, "alarm stops after max duration while completion pill stays visible")
    closeButton(completion()?.contentView)?.performClick(nil)
    check(!alarm.playing && completion() == nil, "clicking stops the alarm and closes the window")
    controls.showCompletion(sound: false)
    check(!alarm.playing && completion() != nil, "silent mode still displays the completion")
    controls.dismissCompletion()
    let pausedPanel = { NSApp.windows.first { $0.isVisible && $0.title.contains("已暂停") } }
    controls.show(kind: "paused", text: "已暂停 · 自动化 · 00:05:00")
    check(pausedPanel() != nil, "paused shortcut pill appears pinned at top center")
    controls.setState(.running)
    check(pausedPanel() == nil, "resuming clears the pinned paused pill automatically")
    let fsOptions = controller.window(controller.window, willUseFullScreenPresentationOptions: [.fullScreen])
    check(
        fsOptions.contains(.fullScreen) && fsOptions.contains(.autoHideMenuBar) && fsOptions.contains(.autoHideToolbar),
        "full-screen presentation auto-hides menu bar and toolbar"
    )

    // Theme sync message check
    _ = evalJS(controller.webView, "document.documentElement.setAttribute('data-theme', 'light')")
    let lightSynced = waitUntil(timeout: 3.0) {
        controller.window.appearance?.name == .aqua
    }
    check(lightSynced, "light theme synchronized to NSWindow")
    _ = evalJS(controller.webView, "document.documentElement.setAttribute('data-theme', 'dark')")
    let darkSynced = waitUntil(timeout: 3.0) {
        controller.window.appearance?.name == .darkAqua
    }
    check(darkSynced, "dark theme synchronized to NSWindow")

    // 2. External link & target="_blank" handed to externalURLOpener without navigating main frame
    _ = evalJS(controller.webView, "document.getElementById('ext-link').click()")
    _ = evalJS(controller.webView, "document.getElementById('blank-bridge-link').click()")
    let extHandled = waitUntil(timeout: 3.0) { openedExternal.count >= 2 }
    check(extHandled, "external link and target=_blank routed to externalURLOpener")
    check(openedExternal.contains(where: { $0.host == evilURL.host && $0.port == evilURL.port }), "evil link opened externally")
    check(openedExternal.contains(where: { $0.port == bridgeURL.port }), "target=_blank bridge link opened externally")
    check(OriginKey(url: controller.webView.url!) == OriginKey(url: appURL), "main frame did not leave appOrigin")

    // 3. Cross-origin download redirect MUST be rejected before save panel
    var unexpectedRedirectSaveCalled = false
    controller.savePanelHandler = { _, decide in
        unexpectedRedirectSaveCalled = true
        decide(.cancel)
    }
    _ = evalJS(controller.webView, "document.getElementById('redirect-dl').click()")
    sleepRunLoop(0.6)
    check(!unexpectedRedirectSaveCalled, "cross-origin download redirect must never reach save panel")

    // 4. Blob download waiting > 1.2s (exceeding download.ts 1000ms URL.revokeObjectURL) + cross-volume overwrite
    let targetSaveDir = externalVolumeDir ?? workDir
    let overwriteTarget = targetSaveDir.appendingPathComponent("delayed-blob.json")
    try Data("STALE_FILE".utf8).write(to: overwriteTarget)

    var delayedSaved = false
    controller.savePanelHandler = { staged, decide in
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.25) {
            decide(.save(Result { try ExportDestination(overwriteTarget) }))
            delayedSaved = true
        }
    }
    _ = evalJS(controller.webView, "window.triggerBlobDownload('delayed-blob.json', '{\"ok\":1250}')")
    let blobDone = waitUntil(timeout: 6.0) { delayedSaved }
    check(blobDone, "blob download completed after >1.2s panel wait")
    sleepRunLoop(0.1)
    check(
        (try? String(contentsOf: overwriteTarget, encoding: .utf8)) == "{\"ok\":1250}",
        "delayed blob overwrite saved exact bytes across volume"
    )
    check(controller.exportStaging?.trackedExports.isEmpty == true, "staged export cleaned after delayed save")

    // 5. Cancel removes temp export
    var cancelledExportDir: URL?
    var cancelFinished = false
    controller.savePanelHandler = { staged, decide in
        cancelledExportDir = staged.exportDir
        decide(.cancel)
        cancelFinished = true
    }
    _ = evalJS(controller.webView, "window.triggerBlobDownload('cancel-me.md', '# cancelled')")
    _ = waitUntil(timeout: 4.0) { cancelFinished }
    sleepRunLoop(0.1)
    check(cancelledExportDir != nil && !fm.fileExists(atPath: cancelledExportDir!.path), "cancelled export temp dir deleted")

    // 6. Save failure into read-only directory preserves staged export & succeeds on retry
    let readOnlyDir = workDir.appendingPathComponent("readonly", isDirectory: true)
    try fm.createDirectory(at: readOnlyDir, withIntermediateDirectories: true)
    try fm.setAttributes([.posixPermissions: 0o500], ofItemAtPath: readOnlyDir.path)
    defer { try? fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: readOnlyDir.path) }

    let retrySuccessDest = workDir.appendingPathComponent("retried-ok.json")
    var attemptCount = 0
    var sawIntactTempOnFailure = false
    var retryDone = false

    controller.savePanelHandler = { _, decide in
        attemptCount += 1
        if attemptCount == 1 {
            decide(.save(Result { try ExportDestination(readOnlyDir.appendingPathComponent("blocked.json")) }))
        } else {
            decide(.save(Result { try ExportDestination(retrySuccessDest) }))
            retryDone = true
        }
    }
    controller.saveFailureHandler = { _, staged, onRetry in
        sawIntactTempOnFailure = fm.fileExists(atPath: staged.tempFile.path)
        onRetry(.retry)
    }
    _ = evalJS(controller.webView, "window.triggerBlobDownload('retried.json', '{\"retried\":true}')")
    _ = waitUntil(timeout: 5.0) { retryDone }
    sleepRunLoop(0.1)
    check(sawIntactTempOnFailure, "temp export preserved intact after failed write")
    check((try? String(contentsOf: retrySuccessDest, encoding: .utf8)) == "{\"retried\":true}", "retry save wrote exact bytes")
    check(controller.exportStaging?.trackedExports.isEmpty == true, "staged export cleaned after retry success")
    controller.saveFailureHandler = nil

    // 7. Concurrent two exports (second initiated while first save panel is still open) queued & both saved cleanly
    let concDest1 = workDir.appendingPathComponent("conc-1.txt")
    let concDest2 = workDir.appendingPathComponent("conc-2.txt")
    var concSavedCount = 0
    var triggeredSecondWhileFirstOpen = false
    controller.savePanelHandler = { [weak controller] staged, decide in
        if !triggeredSecondWhileFirstOpen, let webView = controller?.webView {
            triggeredSecondWhileFirstOpen = true
            webView.evaluateJavaScript("window.triggerBlobDownload('conc-2.txt', 'SECOND')", completionHandler: nil)
        }
        let dest = staged.suggestedFilename == "conc-1.txt" ? concDest1 : concDest2
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
            decide(.save(Result { try ExportDestination(dest) }))
            concSavedCount += 1
        }
    }
    _ = evalJS(controller.webView, "window.triggerBlobDownload('conc-1.txt', 'FIRST')")
    _ = waitUntil(timeout: 6.0) { concSavedCount == 2 }
    sleepRunLoop(0.1)
    check((try? String(contentsOf: concDest1, encoding: .utf8)) == "FIRST", "first concurrent export saved")
    check((try? String(contentsOf: concDest2, encoding: .utf8)) == "SECOND", "second concurrent export saved")
    check(controller.exportStaging?.trackedExports.isEmpty == true, "no leftover tracked exports after concurrent saves")

    // 8. Window close/reopen, minimize, menu validation (Back/Forward/Force Reload), and input editing
    let viewMenu = NSApp.mainMenu?.item(withTitle: "显示")?.submenu
    let backItem = viewMenu?.item(withTitle: "后退")
    let forwardItem = viewMenu?.item(withTitle: "前进")
    let forceReloadItem = viewMenu?.item(withTitle: "忽略缓存重新加载")
    check(backItem != nil && forwardItem != nil && forceReloadItem != nil, "View menu items present")
    check(
        forceReloadItem?.keyEquivalent == "R" && forceReloadItem?.keyEquivalentModifierMask == [.command, .shift],
        "Force reload shortcut is Shift+Cmd+R"
    )
    check(controller.validateMenuItem(backItem!) == false, "Back disabled before second navigation")
    check(controller.validateMenuItem(forwardItem!) == false, "Forward disabled initially")

    _ = evalJS(controller.webView, "document.getElementById('page2-link').click()")
    let onPage2 = waitUntil(timeout: 5.0) {
        controller.webView.url?.path == "/page2" && !controller.webView.isLoading && controller.webView.canGoBack
    }
    check(onPage2, "navigated to /page2")
    check(controller.validateMenuItem(backItem!) == true, "Back enabled after navigating to /page2")

    controller.goBack()
    let backOnHome = waitUntil(timeout: 5.0) {
        (controller.webView.url?.path == "/" || controller.webView.url?.path == "")
            && !controller.webView.isLoading
            && controller.webView.canGoForward
    }
    check(backOnHome, "goBack returned to /")
    check(controller.validateMenuItem(forwardItem!) == true, "Forward enabled after goBack")

    // Window miniaturize/deminiaturize, close & Dock reopen reuse
    controller.window.miniaturize(nil)
    _ = waitUntil(timeout: 2.0) { controller.window.isMiniaturized }
    controller.window.deminiaturize(nil)
    _ = waitUntil(timeout: 2.0) { !controller.window.isMiniaturized && controller.window.isVisible }

    check(delegate.applicationShouldTerminateAfterLastWindowClosed(NSApp) == false, "app stays running when window closes")
    controller.window.performClose(nil)
    sleepRunLoop(0.1)
    check(!controller.window.isVisible, "window hidden after performClose")
    _ = delegate.applicationShouldHandleReopen(NSApp, hasVisibleWindows: false)
    sleepRunLoop(0.1)
    check(controller.window.isVisible, "Dock reopen restored the existing window")

    // 9. Waiting-for-save export cleaned up on exit
    var waitingStaged: StagedExport?
    controller.savePanelHandler = { staged, _ in
        waitingStaged = staged
        // Intentionally leave waiting without calling decide()
    }
    _ = evalJS(controller.webView, "window.triggerBlobDownload('left-open.json', '{}')")
    _ = waitUntil(timeout: 4.0) { waitingStaged != nil }
    let instanceDir = controller.exportStaging!.instanceDir
    check(fm.fileExists(atPath: waitingStaged!.tempFile.path), "waiting export exists before exit")
    controller.cleanupTemporaryDownloads()
    check(!fm.fileExists(atPath: instanceDir.path), "exit cleanup removed waiting-for-save export directory")
    controller.window.orderOut(nil)
}

@main
enum SelfOSMacVerifyMain {
    static func main() {
        var appURLStr: String?
        var bridgeURLStr: String?
        var evilURLStr: String?
        var extVolStr: String?

        var args = Array(CommandLine.arguments.dropFirst())
        while !args.isEmpty {
            let flag = args.removeFirst()
            guard !args.isEmpty else { break }
            let val = args.removeFirst()
            switch flag {
            case "--app-url": appURLStr = val
            case "--bridge-url": bridgeURLStr = val
            case "--evil-url": evilURLStr = val
            case "--external-volume-dir": extVolStr = val
            default: break
            }
        }

        let extVol = extVolStr.map { URL(fileURLWithPath: $0, isDirectory: true) }
        do {
            try runPurePolicyAndStagingChecks(externalVolumeDir: extVol)
            if let a = appURLStr, let b = bridgeURLStr, let e = evilURLStr,
               let appURL = URL(string: a), let bridgeURL = URL(string: b), let evilURL = URL(string: e) {
                let app = NSApplication.shared
                app.setActivationPolicy(.accessory)
                try MainActor.assumeIsolated {
                    try runWebKitAndWindowChecks(
                        appURL: appURL,
                        bridgeURL: bridgeURL,
                        evilURL: evilURL,
                        externalVolumeDir: extVol
                    )
                }
            }
            print("SELFOS_MAC_VERIFY_OK")
        } catch {
            fputs("Unexpected error: \(error)\n", stderr)
            exit(1)
        }
    }
}
