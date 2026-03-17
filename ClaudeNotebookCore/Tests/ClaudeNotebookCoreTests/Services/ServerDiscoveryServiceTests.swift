import XCTest
import Network
@testable import ClaudeNotebookCore

final class ServerDiscoveryServiceTests: XCTestCase {

    func testBrowserDescriptorRequestsTXTRecords() {
        switch ServerDiscoveryService.browserDescriptor {
        case .bonjourWithTXTRecord(let type, let domain):
            XCTAssertEqual(type, ServerDiscoveryService.serviceType)
            XCTAssertNil(domain)
        default:
            XCTFail("Expected Bonjour browsing with TXT record support")
        }
    }

    func testTXTRecordStringDecodesStringEntries() {
        var record = NWTXTRecord()
        XCTAssertTrue(record.setEntry(.string("192.168.1.42"), for: "ip"))
        XCTAssertEqual(record.string(for: "ip"), "192.168.1.42")
    }

    func testTXTRecordStringDecodesDataEntries() {
        var record = NWTXTRecord()
        XCTAssertTrue(record.setEntry(.data(Data("9160".utf8)), for: "port"))
        XCTAssertEqual(record.string(for: "port"), "9160")
    }

    func testTXTRecordDictionaryIncludesExpectedKeys() {
        var record = NWTXTRecord()
        XCTAssertTrue(record.setEntry(.string("Claude Notebook"), for: "hostname"))
        XCTAssertTrue(record.setEntry(.data(Data("192.168.1.42".utf8)), for: "ip"))
        XCTAssertTrue(record.setEntry(.string("9160"), for: "port"))

        XCTAssertEqual(record.discoveryDictionary["hostname"], "Claude Notebook")
        XCTAssertEqual(record.discoveryDictionary["ip"], "192.168.1.42")
        XCTAssertEqual(record.discoveryDictionary["port"], "9160")
        XCTAssertNil(record.discoveryDictionary["version"])
    }
}
