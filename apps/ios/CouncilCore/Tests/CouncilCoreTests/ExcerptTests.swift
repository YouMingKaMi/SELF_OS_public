import XCTest

@testable import CouncilCore

@MainActor
final class ExcerptTests: XCTestCase {
  func testExcerptFieldsRoundTripThroughSQLiteAndWire() async throws {
    let type = ExcerptFields.entityType
    let spec = try XCTUnwrap(EntitySchema.byType[type])
    XCTAssertEqual(type, EntityType.excerpt.rawValue)
    XCTAssertEqual(spec.module, "journal")
    XCTAssertEqual(spec.table, "reading_excerpts")
    XCTAssertEqual(spec.fields.filter(\.required).map(\.name), ["text"])

    let store = try CouncilStore(path: ":memory:")
    let full = ExcerptFields(
      text: "走过的路会留下线索。", source: "合成读本", author: "测试作者",
      location: "第 12 页", thought: "记下读后想法。", tags: ["阅读", "实践"],
      starred: false, day: "2026-11-07")
    let minimal = ExcerptFields(text: "一行书摘。")
    XCTAssertEqual(minimal.data, ["text": .string("一行书摘。")])
    for fields in [full, minimal] {
      let id = try await store.put(type: type, data: fields.data)
      let saved = try await store.record(type: type, id: id)
      let record = try XCTUnwrap(saved)
      XCTAssertEqual(ExcerptFields(record), fields)
      let wire = try JSONDecoder().decode(Record.self, from: JSONEncoder().encode(record))
      XCTAssertEqual(ExcerptFields(wire), fields)
    }
  }
}
