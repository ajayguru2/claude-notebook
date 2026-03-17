import XCTest
@testable import ClaudeNotebookCore

final class MessageCodecTests: XCTestCase {

    private let codec = MessageCodec()

    // MARK: - Encoding

    func testEncodeLaunchInstance() throws {
        let payload = LaunchInstancePayload(cwd: "/tmp/project")
        let data = try codec.encodeLaunchInstance(payload: payload, requestId: "req-1")
        let json = try JSONSerialization.jsonObject(with: data) as! [String: Any]

        XCTAssertEqual(json["type"] as? String, MessageType.launchInstance)
        XCTAssertEqual(json["requestId"] as? String, "req-1")
        XCTAssertNotNil(json["timestamp"])

        let payloadDict = json["payload"] as! [String: Any]
        XCTAssertEqual(payloadDict["cwd"] as? String, "/tmp/project")
    }

    func testEncodeKillInstance() throws {
        let payload = KillInstancePayload(instanceId: "inst-1")
        let data = try codec.encodeKillInstance(payload: payload, requestId: "req-2")
        let json = try JSONSerialization.jsonObject(with: data) as! [String: Any]

        XCTAssertEqual(json["type"] as? String, MessageType.killInstance)
    }

    func testEncodeSendPrompt() throws {
        let payload = SendPromptPayload(
            instanceId: "inst-1",
            turnId: "turn-1",
            content: "Fix the bug"
        )
        let data = try codec.encodeSendPrompt(payload: payload, requestId: "req-3")
        let json = try JSONSerialization.jsonObject(with: data) as! [String: Any]

        XCTAssertEqual(json["type"] as? String, MessageType.sendPrompt)
    }

    // MARK: - Decoding

    func testDecodeStreamDelta() throws {
        let json = """
        {"type":"stream_delta","seq":1,"timestamp":1710700000000,"payload":{"instanceId":"i","turnId":"t","blockIndex":0,"blockType":"text","delta":"Hello"}}
        """
        let message = try codec.decodeServerMessage(from: Data(json.utf8))
        if case .streamDelta(let payload) = message {
            XCTAssertEqual(payload.delta, "Hello")
        } else {
            XCTFail("Expected streamDelta")
        }
    }

    func testDecodeInstanceLaunched() throws {
        let json = """
        {"type":"instance_launched","requestId":"r","timestamp":1710700000000,"payload":{"instanceId":"i","sessionId":"s","cwd":"/tmp/project","state":"ready"}}
        """
        let message = try codec.decodeServerMessage(from: Data(json.utf8))
        if case .instanceLaunched(let payload) = message {
            XCTAssertEqual(payload.instanceId, "i")
            XCTAssertEqual(payload.cwd, "/tmp/project")
        } else {
            XCTFail("Expected instanceLaunched")
        }
    }

    func testDecodeInvalidJSON() {
        let data = Data("not json".utf8)
        XCTAssertThrowsError(try codec.decodeServerMessage(from: data))
    }

    func testDecodeUnknownMessageType() throws {
        let json = """
        {"type":"future_type","timestamp":1710700000000,"payload":{}}
        """
        let message = try codec.decodeServerMessage(from: Data(json.utf8))
        if case .unknown(let type) = message {
            XCTAssertEqual(type, "future_type")
        } else {
            XCTFail("Expected unknown")
        }
    }

    // MARK: - Round-trip

    func testRoundTripLaunchInstance() throws {
        let original = LaunchInstancePayload(
            cwd: "/tmp/project",
            scopedDirs: ["src/auth"],
            model: "sonnet",
            maxBudgetUsd: 5.0
        )
        let data = try codec.encodeLaunchInstance(payload: original, requestId: "req-rt")

        // Verify the encoded JSON contains the expected values
        let json = try JSONSerialization.jsonObject(with: data) as! [String: Any]
        let payloadDict = json["payload"] as! [String: Any]

        XCTAssertEqual(payloadDict["cwd"] as? String, original.cwd)
        XCTAssertEqual(payloadDict["scopedDirs"] as? [String], original.scopedDirs)
        XCTAssertEqual(payloadDict["model"] as? String, original.model)
        XCTAssertEqual(payloadDict["maxBudgetUsd"] as? Double, original.maxBudgetUsd)
    }
}
