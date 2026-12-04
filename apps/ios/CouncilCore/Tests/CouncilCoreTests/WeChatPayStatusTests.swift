import XCTest

@testable import CouncilCore

@MainActor
final class WeChatPayStatusTests: XCTestCase {
  func testFetchDecodesStatusWithDeviceAuthorization() async throws {
    let body = Data("""
      {"status":"paused","reasonCode":"restore_paused","reason":"账本已恢复",
       "incidentId":"incident-fixture","occurredAt":"2026-12-04T10:00:00Z",
       "lastOkAt":"2026-12-04T09:55:00Z","updatedAt":"2026-12-04T10:00:01Z"}
      """.utf8)
    let coordinator = SyncCoordinator(store: try CouncilStore(path: ":memory:")) { request in
      XCTAssertEqual(request.url?.path, "/v1/wechat-pay/status")
      XCTAssertEqual(request.httpMethod, "GET")
      XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer fixture-token")
      return (body, 200)
    }
    let site = try XCTUnwrap(URL(string: "https://example.invalid"))
    let fetched = await coordinator.fetchWeChatPayStatus(baseURL: site, token: "fixture-token")
    let status = try XCTUnwrap(fetched)
    XCTAssertEqual(status.status, .paused)
    XCTAssertEqual(status.reasonCode, .restorePaused)
    XCTAssertEqual(status.reason, "账本已恢复")
    XCTAssertEqual(status.incidentId, "incident-fixture")
    XCTAssertEqual(status.occurredAt, "2026-12-04T10:00:00Z")
    XCTAssertEqual(status.lastOkAt, "2026-12-04T09:55:00Z")
    XCTAssertEqual(status.updatedAt, "2026-12-04T10:00:01Z")
    let unconfigured = try JSONDecoder().decode(WeChatPayStatus.self, from: Data(#"{"status":"unconfigured"}"#.utf8))
    XCTAssertEqual(unconfigured.status, .unconfigured)
    XCTAssertNil(unconfigured.incidentId)
  }

  func testOldServerAndOfflineReturnNil() async throws {
    let store = try CouncilStore(path: ":memory:")
    let site = try XCTUnwrap(URL(string: "https://example.invalid"))
    let oldServer = SyncCoordinator(store: store) { _ in (Data(), 404) }
    let offline = SyncCoordinator(store: store) { _ in throw URLError(.notConnectedToInternet) }
    let missing = await oldServer.fetchWeChatPayStatus(baseURL: site, token: "fixture-token")
    let unreachable = await offline.fetchWeChatPayStatus(baseURL: site, token: "fixture-token")
    XCTAssertNil(missing)
    XCTAssertNil(unreachable)
  }
}
