import SwiftUI
import WebKit
import CryptoKit
import Security

struct CollectorAccount: Codable, Equatable, Identifiable {
    var id = UUID()
    var provider = "okx"
    var walletName = ""
    var alias = ""
    var walletId: String?
    var apiKey = ""
    var secretKey = ""
    var passphrase = ""
    var costs = ""
    var earn = ""
    var spot = ""
    var collectorCredential: String?
    var spotThrough: [String: Int64]?
    var interval = 15
    var paused = false
    var lastRun: Date?
    var status = ""
}

// One local vault per paired browser session. No exchange secrets in WebKit or defaults.
private enum TreasuryVault {
    static func query(_ key: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: "org.personalcouncil.next.mac.treasury",
         kSecAttrAccount as String: key]
    }
    static func read(_ key: String) throws -> [CollectorAccount] {
        var result: CFTypeRef?
        var attrs = query(key)
        attrs[kSecReturnData as String] = true
        let status = SecItemCopyMatching(attrs as CFDictionary, &result)
        if status == errSecItemNotFound { return [] }
        guard status == errSecSuccess, let data = result as? Data else { throw CocoaError(.fileReadNoPermission) }
        return try JSONDecoder().decode([CollectorAccount].self, from: data)
    }
    static func write(_ accounts: [CollectorAccount], _ key: String) throws {
        let attrs = query(key)
        let changes = [kSecValueData as String: try JSONEncoder().encode(accounts)]
        var status = SecItemUpdate(attrs as CFDictionary, changes as CFDictionary)
        if status == errSecItemNotFound {
            var item = attrs
            item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            item[kSecValueData as String] = changes[kSecValueData as String]
            status = SecItemAdd(item as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw CocoaError(.fileWriteNoPermission) }
    }
}

@MainActor
final class TreasuryManager: ObservableObject {
    weak var owner: SelfOSWindowController?
    private var timer: Timer?
    private var vault = ""
    private var panel: NSWindow?
    @Published fileprivate var accounts: [CollectorAccount] = []
    @Published fileprivate var draft = CollectorAccount()
    @Published fileprivate var unlink = false
    @Published fileprivate var busy = false
    @Published fileprivate var message = ""
    @Published fileprivate var messageIsError = false
    @Published fileprivate var pairedHost = ""
    init(_ owner: SelfOSWindowController) { self.owner = owner }
    func start() {
        #if !SELFOS_TESTING_HARNESS
        guard timer == nil else { return }
        timer = Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in
            Task { @MainActor in await self?.tick() }
        }
        #endif
    }
    private func session() async -> (String, String, String)? {
        guard let owner, let url = owner.webView.url, url.scheme == "https",
              let host = url.host, let configured = owner.currentEndpointURL,
              OriginKey(url: url) == OriginKey(url: configured) else { return nil }
        let cookies = await owner.webView.configuration.websiteDataStore.httpCookieStore.allCookies()
        guard let cookie = cookies.first(where: { $0.domain == host && $0.path == "/v1" && $0.name == "council_device" && $0.isHTTPOnly }),
              let endpoint = URL(string: "/", relativeTo: url)?.absoluteString else { return nil }
        let hash = SHA256.hash(data: Data((endpoint + "|" + cookie.value).utf8)).map { String(format: "%02x", $0) }.joined()
        return (endpoint, cookie.value, hash)
    }
    private func load(_ key: String) throws {
        if key != vault {
            accounts = try TreasuryVault.read(key)
            vault = key
        }
    }
    private func notifyWebConnectionsChanged() {
        owner?.webView.evaluateJavaScript(
            "window.dispatchEvent(new Event('selfos-treasury-connections-changed'))",
            completionHandler: nil
        )
    }
    fileprivate var candidates: [[String: String]] = []
    func show(_ wallets: [[String: String]], selectedWalletId: String? = nil) {
        Task {
            guard let owner, panel == nil else { return }
            guard let (endpoint, _, key) = await session(), !busy, panel == nil else {
                let alert = NSAlert()
                alert.messageText = busy ? "正在同步，请稍后再试" : "请先在 HTTPS 站点配对 Mac 客户端"
                alert.informativeText = busy
                    ? "请等待当前后台检查完成后再打开账户连接。"
                    : "交易所只读接入仅在已配对的 HTTPS 站点上可用。"
                alert.beginSheetModal(for: owner.window, completionHandler: nil)
                return
            }
            do { try load(key) } catch {
                NSAlert(error: error).runModal()
                return
            }
            pairedHost = URL(string: endpoint)?.host ?? ""
            candidates = wallets.filter { UUID(uuidString: $0["id"] ?? "") != nil }
            message = ""
            messageIsError = false
            if let rawSelected = selectedWalletId, !rawSelected.isEmpty {
                let targetId = UUID(uuidString: rawSelected) != nil ? rawSelected : nil
                if let targetId, let matchedSaved = accounts.first(where: { $0.walletId == targetId }) {
                    draft = matchedSaved
                } else if let targetId, let matchedCandidate = candidates.first(where: { $0["id"] == targetId }) {
                    var prefilled = CollectorAccount()
                    prefilled.walletId = targetId
                    prefilled.walletName = matchedCandidate["name"] ?? ""
                    prefilled.alias = matchedCandidate["alias"] ?? ""
                    if let p = matchedCandidate["provider"], ["okx", "binance"].contains(p) {
                        prefilled.provider = p
                    }
                    draft = prefilled
                } else {
                    draft = CollectorAccount()
                    message = "未在本机配置中匹配到指定钱包，请手动选择目标钱包或切换已保存配置。"
                }
            } else {
                draft = accounts.first ?? CollectorAccount()
            }
            let sheet = NSWindow(contentViewController: NSHostingController(rootView: TreasurySetup(model: self)))
            panel = sheet
            owner.window.beginSheet(sheet, completionHandler: nil)
        }
    }
    fileprivate func close() {
        guard let panel, !busy else { return }
        owner?.window.endSheet(panel)
        self.panel = nil
        candidates = []
        draft = CollectorAccount()
        message = ""
        messageIsError = false
    }
    @discardableResult
    fileprivate func store(_ rows: [CollectorAccount]) -> Bool {
        do {
            try TreasuryVault.write(rows, vault)
            accounts = rows
            return true
        } catch {
            message = "无法保存到本机钥匙串，请检查系统授权。"
            messageIsError = true
            return false
        }
    }
    /// Resolve whether a committed account must remain locally paused after a manual confirm.
    /// Checks the committed wallet ID against existing local records (covering auto-continuation when
    /// the draft started without `walletId`) and never applies one wallet's resume choice to another.
    nonisolated static func resolvedPauseAfterManualConfirm(
        item: CollectorAccount,
        existingAccounts: [CollectorAccount],
        committedWalletId: String,
        resumeAfterConfirm: Bool,
        resumeTargetWalletId: String?
    ) -> Bool {
        let matchedByWallet = existingAccounts.first(where: { $0.walletId == committedWalletId })
        let matchedById = existingAccounts.first(where: { $0.id == item.id })
        let wasPausedForWallet = (matchedByWallet?.paused ?? false)
            || (matchedByWallet == nil && (matchedById?.paused ?? false))
            || (item.paused && (item.walletId == nil || item.walletId == committedWalletId))
        let optedInForThisWallet = resumeAfterConfirm && resumeTargetWalletId == committedWalletId
        return wasPausedForWallet && !optedInForThisWallet
    }

    nonisolated static func mergeCommittedAccount(
        _ item: CollectorAccount,
        into existingAccounts: [CollectorAccount]
    ) -> [CollectorAccount] {
        existingAccounts.filter {
            $0.id != item.id && (item.walletId == nil || $0.walletId != item.walletId)
        } + [item]
    }

    nonisolated static func dueAutomaticAccounts(
        in accounts: [CollectorAccount],
        now: Date = Date()
    ) -> [CollectorAccount] {
        accounts.filter {
            !$0.paused &&
            $0.walletId != nil &&
            !($0.collectorCredential ?? "").isEmpty &&
            now.timeIntervalSince($0.lastRun ?? .distantPast) >= Double($0.interval * 60)
        }
    }

    private func tick() async {
        guard !busy, panel == nil, let (_, _, key) = await session(), !busy, panel == nil else { return }
        do { try load(key) } catch { return }
        // Automatic scheduled sync strictly requires a per-wallet scoped collectorCredential; never fall back to cookie.
        let eligible = TreasuryManager.dueAutomaticAccounts(in: accounts)
        guard let due = eligible.min(by: { ($0.lastRun ?? .distantPast) < ($1.lastRun ?? .distantPast) }) else { return }
        await run(due, automatic: true)
    }
    private nonisolated static func invoke(_ input: Data) throws -> Data {
        guard let script = Bundle.main.url(forResource: "treasury", withExtension: "mjs") else { throw CocoaError(.fileNoSuchFile) }
        let p = Process(), stdin = Pipe(), stdout = Pipe()
        p.executableURL = Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/treasury-node")
        p.environment = [:]
        p.arguments = ["--no-addons", "--disable-proto=throw", script.path]
        p.standardInput = stdin
        p.standardOutput = stdout
        p.standardError = FileHandle.nullDevice
        try p.run()
        try stdin.fileHandleForWriting.write(contentsOf: input)
        try stdin.fileHandleForWriting.close()
        let data = stdout.fileHandleForReading.readDataToEndOfFile()
        p.waitUntilExit()
        return data
    }
    private func sendLocalStateReport(
        _ record: CollectorAccount,
        endpoint: String,
        localState: String
    ) async throws {
        let settings = try JSONSerialization.jsonObject(with: JSONEncoder().encode(record))
        // Automatic status report uses ONLY walletId + collectorCredential; never pass cookie or approved.
        let job: [String: Any] = [
            "endpoint": endpoint,
            "automatic": true,
            "localState": localState,
            "settings": settings,
        ]
        let bytes = try JSONSerialization.data(withJSONObject: job)
        let raw = try await Task.detached { try TreasuryManager.invoke(bytes) }.value
        guard let decoded = try JSONSerialization.jsonObject(with: raw) as? [String: Any] else {
            throw CocoaError(.fileReadCorruptFile)
        }
        if let failure = decoded["error"] as? String {
            throw NSError(domain: "SelfOSTreasury", code: 1, userInfo: [NSLocalizedDescriptionKey: failure])
        }
        guard decoded["reported"] as? String == localState else {
            throw CocoaError(.fileReadCorruptFile)
        }
    }
    fileprivate func toggleLocalPause(_ saved: CollectorAccount) async {
        guard !busy else { return }
        var changed = saved
        changed.paused.toggle()
        let localState = changed.paused ? "local_paused" : "resuming"
        let baseStatus = changed.paused ? "本机已暂停采集" : "本机已恢复采集"
        changed.status = baseStatus
        guard store(accounts.map { $0.id == saved.id ? changed : $0 }) else { return }
        draft = changed
        messageIsError = false

        guard let walletId = changed.walletId, !walletId.isEmpty,
              let credential = changed.collectorCredential, !credential.isEmpty else {
            let note = changed.paused
                ? "本机已暂停；旧版配置缺少专用授权，请重新预览确认一次。"
                : "本机已恢复；旧版配置缺少专用授权，需重新预览确认后才能定时采集。"
            changed.status = note
            _ = store(accounts.map { $0.id == saved.id ? changed : $0 })
            draft = changed
            message = note
            return
        }

        busy = true
        message = changed.paused ? "本机已暂停，正在向服务器同步状态…" : "本机已恢复，正在向服务器同步状态…"
        defer { busy = false }

        do {
            guard let (endpoint, _, key) = await session(), key == vault else {
                throw NSError(domain: "SelfOSTreasury", code: 2, userInfo: [NSLocalizedDescriptionKey: "会话已变化"])
            }
            try await sendLocalStateReport(changed, endpoint: endpoint, localState: localState)
            let syncedText = changed.paused
                ? "本机已暂停采集，状态已同步到服务器"
                : "本机已恢复采集，正在等待下一次核对"
            changed.status = syncedText
            _ = store(accounts.map { $0.id == saved.id ? changed : $0 })
            draft = changed
            message = syncedText
            messageIsError = false
            notifyWebConnectionsChanged()
        } catch {
            // Preserve the local Keychain pause/resume state and explain clearly that server reporting failed.
            let reason = (error as NSError).domain == "SelfOSTreasury" ? error.localizedDescription : "网络或服务不可用"
            let fallbackText = changed.paused
                ? "本机已暂停，但状态尚未同步到服务器（\(reason)）"
                : "本机已恢复，但状态尚未同步到服务器（\(reason)）"
            changed.status = fallbackText
            _ = store(accounts.map { $0.id == saved.id ? changed : $0 })
            draft = changed
            message = fallbackText
            messageIsError = true
        }
    }
    fileprivate func unlinkLocal(_ saved: CollectorAccount) {
        guard !busy else { return }
        if store(accounts.filter { $0.id != saved.id }) {
            draft = accounts.first ?? CollectorAccount()
            message = "已从本机钥匙串移除该配置（国库历史与服务端绑定保留；如需停止服务端授权请在国库页面撤销）。"
            messageIsError = false
            notifyWebConnectionsChanged()
        }
    }
    fileprivate func run(_ record: CollectorAccount, automatic: Bool = false) async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        var item = record
        do {
            guard let (endpoint, cookie, key) = await session(), key == vault else {
                message = "会话已变化，请关闭后重新打开账户连接。"
                messageIsError = true
                return
            }
            let settings = try JSONSerialization.jsonObject(with: JSONEncoder().encode(item))
            func send(_ approval: [String: Any]? = nil) async throws -> [String: Any] {
                var job: [String: Any] = ["endpoint": endpoint, "settings": settings, "automatic": automatic]
                if !automatic { job["cookie"] = cookie }
                job["approved"] = approval
                let bytes = try JSONSerialization.data(withJSONObject: job)
                let result = try await Task.detached { try TreasuryManager.invoke(bytes) }.value
                guard let decoded = try JSONSerialization.jsonObject(with: result) as? [String: Any] else { throw CocoaError(.fileReadCorruptFile) }
                if let failure = decoded["error"] as? String {
                    throw NSError(domain: "SelfOSTreasury", code: 1, userInfo: [NSLocalizedDescriptionKey: failure])
                }
                return decoded
            }
            if !automatic {
                message = "正在验证只读权限、核对账户身份并获取余额预览…"
                messageIsError = false
            }
            var result = try await send()
            let matchedBefore = accounts.first(where: {
                (item.walletId != nil && $0.walletId == item.walletId) || $0.id == item.id
            })
            let wasPausedBefore = item.paused || (matchedBefore?.paused ?? false)
            let resumeTargetWalletId = matchedBefore?.walletId ?? item.walletId
            var resumeAfterConfirm = false
            if !automatic {
                guard let panel, let summary = result["summary"] as? String else { throw CocoaError(.fileReadCorruptFile) }
                let hostLine = pairedHost.isEmpty ? "" : "目标站点：\(pairedHost)\n"
                let pauseLine: String
                if wasPausedBefore {
                    pauseLine = "本机暂停说明：当前账户已暂停本机定时采集；本次仅做单次确认写入，确认后仍保持本机暂停，不会自动恢复定时任务。\n"
                } else if item.walletId == nil && accounts.contains(where: { $0.paused }) {
                    pauseLine = "本机暂停说明：若本次自动续接到本机已暂停的同一钱包，确认后将继续保持本机暂停，不会自动恢复定时任务。\n"
                } else {
                    pauseLine = ""
                }
                let alert = NSAlert()
                alert.messageText = "确认本次交易所同步"
                alert.informativeText = hostLine
                    + pauseLine
                    + "确认后将写入当前工作区国库，配置与只读密钥仅保存在本机钥匙串。\n"
                    + "若该账户此前在另一台设备自动采集，确认接管后原设备会自动停写。请仔细核对目标钱包、增减项、归零项、缺价及成本缺口。"
                if wasPausedBefore {
                    alert.showsSuppressionButton = true
                    alert.suppressionButton?.title = "本次写入后同时恢复本机定时采集"
                    alert.suppressionButton?.state = .off
                }
                let scroll = NSScrollView(frame: NSRect(x: 0, y: 0, width: 460, height: 250))
                scroll.hasVerticalScroller = true
                scroll.borderType = .bezelBorder
                let text = NSTextView(frame: scroll.bounds)
                text.isEditable = false
                text.isVerticallyResizable = true
                text.font = NSFont.monospacedSystemFont(ofSize: 12, weight: .regular)
                text.textContainerInset = NSSize(width: 8, height: 8)
                text.string = summary
                scroll.documentView = text
                alert.accessoryView = scroll
                alert.addButton(withTitle: "确认写入国库").keyEquivalent = ""
                alert.addButton(withTitle: "取消，不保存").keyEquivalent = "\u{1b}"
                guard await alert.beginSheetModal(for: panel) == .alertFirstButtonReturn else {
                    message = "已取消，未写入国库，也未改变本机配置。"
                    messageIsError = false
                    return
                }
                if wasPausedBefore {
                    resumeAfterConfirm = alert.suppressionButton?.state == .on
                }
                guard await session()?.2 == vault else {
                    message = "配对会话已变化，请重新获取预览后再确认。"
                    messageIsError = true
                    return
                }
                message = "正在按原预览写入国库并签发本机专用采集凭证…"
                result = try await send(result)
            }
            guard let wallet = result["walletId"] as? String else { throw CocoaError(.fileReadCorruptFile) }
            if !automatic {
                guard let grant = result["collectorCredential"] as? String, !grant.isEmpty else {
                    throw CocoaError(.fileReadCorruptFile)
                }
                item.collectorCredential = grant
                // Preserve local pause for the committed wallet (including auto-continuation) unless the user
                // explicitly opted in to resume this exact wallet.
                item.paused = TreasuryManager.resolvedPauseAfterManualConfirm(
                    item: item,
                    existingAccounts: accounts,
                    committedWalletId: wallet,
                    resumeAfterConfirm: resumeAfterConfirm,
                    resumeTargetWalletId: resumeTargetWalletId
                )
            }
            item.walletId = wallet
            item.spotThrough = result["spotThrough"] as? [String: Int64]
            let baseSummary = result["summary"] as? String ?? "已核对同步"
            item.status = item.paused ? "\(baseSummary) · 保持本机暂停" : baseSummary
            item.lastRun = Date()
            let updatedRows = TreasuryManager.mergeCommittedAccount(item, into: accounts)
            if !store(updatedRows) {
                if !automatic {
                    message = "服务端已确认写入国库并签发新授权（原采集设备可能已停写），但本机钥匙串保存失败。请检查钥匙串访问权限后，重新点击「测试连接并预览」再次确认以保存本机配置。"
                    messageIsError = true
                    notifyWebConnectionsChanged()
                }
                return
            }
            if !automatic && item.paused {
                // Keep server state accurate by reporting `local_paused` using the newly issued collectorCredential.
                do {
                    try await sendLocalStateReport(item, endpoint: endpoint, localState: "local_paused")
                    item.status = "\(baseSummary) · 已保持本机暂停并同步状态"
                    messageIsError = false
                } catch {
                    item.status = "\(baseSummary) · 已保持本机暂停（暂停状态尚未同步到服务器）"
                    messageIsError = true
                }
                _ = store(accounts.map { $0.id == item.id ? item : $0 })
            } else if !automatic {
                messageIsError = false
            }
            if !automatic {
                draft = item
                message = item.status
            }
            notifyWebConnectionsChanged()
        } catch {
            let reason = (error as NSError).domain == "SelfOSTreasury"
                ? error.localizedDescription
                : "采集失败，请检查网络连接、站点版本或重新预览"
            item.status = reason
            if !automatic {
                message = reason
                messageIsError = true
                return
            }
            item.lastRun = Date()
            _ = store(accounts.filter { $0.id != item.id && (item.walletId == nil || $0.walletId != item.walletId) } + [item])
            notifyWebConnectionsChanged()
        }
    }
}

private struct TreasurySetup: View {
    @ObservedObject var model: TreasuryManager

    private var savedAccount: CollectorAccount? {
        model.accounts.first(where: { $0.id == model.draft.id })
    }

    private var missingScopedGrant: Bool {
        guard let saved = savedAccount else { return false }
        return saved.walletId == nil || (saved.collectorCredential ?? "").isEmpty
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("交易所只读连接").font(.title3.bold())
                    Text(
                        (model.pairedHost.isEmpty ? "当前已配对工作区" : "已配对站点：\(model.pairedHost)")
                            + " · 密钥仅存本机钥匙串"
                    )
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                Spacer()
                Button("新增连接") {
                    model.draft = CollectorAccount()
                    model.message = ""
                    model.messageIsError = false
                }
                Button("关闭") { model.close() }.keyboardShortcut(.cancelAction)
            }

            if !model.accounts.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(model.accounts) { account in
                            let selected = account.id == model.draft.id
                            let needsUpgrade = account.walletId == nil || (account.collectorCredential ?? "").isEmpty
                            Button {
                                model.draft = account
                                model.message = ""
                                model.messageIsError = false
                            } label: {
                                HStack(spacing: 6) {
                                    Circle()
                                        .fill(needsUpgrade ? Color.orange : account.paused ? Color.secondary : Color.green)
                                        .frame(width: 6, height: 6)
                                    Text(account.walletName.isEmpty ? account.provider.uppercased() : account.walletName)
                                        .font(.caption.weight(selected ? .semibold : .regular))
                                    if account.paused {
                                        Text("已暂停").font(.caption2).foregroundStyle(.secondary)
                                    } else if needsUpgrade {
                                        Text("需重确认").font(.caption2).foregroundStyle(.orange)
                                    }
                                }
                                .padding(.horizontal, 10)
                                .padding(.vertical, 5)
                                .background(
                                    RoundedRectangle(cornerRadius: 7)
                                        .fill(selected ? Color.primary.opacity(0.14) : Color.primary.opacity(0.05))
                                )
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }

            if missingScopedGrant {
                HStack(alignment: .top, spacing: 8) {
                    Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.orange)
                    Text("该旧版配置缺少单钱包专用采集授权，定时同步已停用。请直接点击下方「测试连接并预览」重新确认一次，即可恢复自动检查。")
                        .font(.caption)
                        .foregroundStyle(.primary)
                }
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.orange.opacity(0.12), in: RoundedRectangle(cornerRadius: 8))
            }

            Form {
                Section("1. 交易所与目标钱包") {
                    Picker("交易所平台", selection: Binding(get: { model.draft.provider }, set: { provider in
                        model.draft.provider = provider
                        model.draft.apiKey = ""
                        model.draft.secretKey = ""
                        model.draft.passphrase = ""
                        model.draft.costs = ""
                        model.draft.earn = ""
                    })) {
                        Text("欧易 OKX").tag("okx")
                        Text("币安 Binance").tag("binance")
                    }.disabled(model.draft.walletId != nil)

                    if savedAccount == nil {
                        Picker("目标钱包", selection: Binding(get: { model.draft.walletId ?? "" }, set: { id in
                            let target = model.candidates.first { $0["id"] == id }
                            model.draft.walletId = target?["id"]
                            model.draft.walletName = target?["name"] ?? ""
                            model.draft.alias = target?["alias"] ?? ""
                        })) {
                            Text("新建钱包，或按同一账户自动续接").tag("")
                            ForEach(model.candidates.indices, id: \.self) { i in
                                let wallet = model.candidates[i]
                                if wallet["provider"] == "" || wallet["provider"] == model.draft.provider {
                                    Text(wallet["name"] ?? "").tag(wallet["id"] ?? "")
                                }
                            }
                        }
                    }

                    TextField("钱包名称", text: $model.draft.walletName, prompt: Text("例如 欧易现货、币安主账户"))
                        .disabled(model.draft.walletId != nil)

                    if model.draft.walletId != nil {
                        Text("接管提示：仅接管同一交易所账户的专用钱包；确认后原采集设备自动停写，未返回的加密资产可能归零。")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }

                    SecureField("API Key（仅需只读权限）", text: $model.draft.apiKey)
                    SecureField("Secret Key", text: $model.draft.secretKey)
                    if model.draft.provider == "okx" {
                        SecureField("Passphrase", text: $model.draft.passphrase)
                    }
                }

                Section("2. 追踪范围与周期（币种代码用逗号分隔）") {
                    if model.draft.provider == "okx" {
                        TextField("定投与生息", text: $model.draft.costs, prompt: Text("BTC, ETH"))
                        TextField("稳定币利息", text: $model.draft.earn, prompt: Text("USDT, USDC"))
                    }
                    TextField("现货成交（可选）", text: $model.draft.spot, prompt: Text("BTC, ETH"))
                    Text(
                        model.draft.provider == "okx"
                            ? "说明：现货最多回看近 89 天、活期利息近 31 天；请先设成本基线。仅在 Mac 客户端运行、已配对且本窗口关闭时自动检查。"
                            : "说明：每币最近 1000 笔 USDT 交易，其他交易对或第三币手续费需手动核对。仅在 Mac 客户端运行、已配对且本窗口关闭时自动检查。"
                    )
                    .font(.caption)
                    .foregroundStyle(.secondary)

                    Picker("检查间隔", selection: $model.draft.interval) {
                        ForEach([5, 15, 30, 60], id: \.self) { Text("每 \($0) 分钟").tag($0) }
                    }
                }

                if let saved = savedAccount {
                    Section("3. 本机采集状态与控制") {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(
                                (saved.lastRun.map { "最近检查：\($0.formatted(date: .numeric, time: .shortened))" } ?? "尚未执行后台检查")
                                    + (saved.status.isEmpty ? "" : " · \(saved.status)")
                            )
                            .font(.caption)
                            if !saved.paused && !missingScopedGrant, let last = saved.lastRun {
                                Text("预计下次检查：约 \(last.addingTimeInterval(Double(saved.interval * 60)).formatted(date: .omitted, time: .shortened))")
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                            }
                        }
                        HStack(spacing: 10) {
                            Button(saved.paused ? "恢复本机采集" : "暂停本机采集") {
                                Task { await model.toggleLocalPause(saved) }
                            }
                            Spacer()
                            Button("移出本机钥匙串", role: .destructive) { model.unlink = true }
                                .confirmationDialog(
                                    "移出本机钥匙串与定时采集？",
                                    isPresented: $model.unlink,
                                    titleVisibility: .visible
                                ) {
                                    Button("确认移出本机配置", role: .destructive) {
                                        model.unlinkLocal(saved)
                                    }
                                    Button("取消", role: .cancel) {}
                                } message: {
                                    Text("仅删除这台 Mac 上的密钥配置，国库历史记录与钱包均保留。如需撤销服务端采集授权请在国库页面操作；彻底作废密钥请前往交易所后台。")
                                }
                        }
                        Text("暂停仅停止本机定时检查并同步上报状态；彻底撤销服务端授权请在国库「交易所连接」面板操作。")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                }
            }.formStyle(.grouped)

            HStack(spacing: 10) {
                if model.busy {
                    ProgressView().controlSize(.small)
                }
                Text(model.message)
                    .font(.caption)
                    .foregroundStyle(model.messageIsError ? .red : .secondary)
                    .lineLimit(2)
                Spacer()
                Button("测试连接并预览") {
                    Task {
                        await model.run(model.draft)
                    }
                }
                .buttonStyle(.borderedProminent)
                .disabled(
                    model.draft.walletName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
                    model.draft.apiKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
                    model.draft.secretKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
                    (model.draft.provider == "okx" && model.draft.passphrase.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                )
            }
        }
        .padding(20)
        .frame(width: 620, height: 700)
        .disabled(model.busy)
    }
}
