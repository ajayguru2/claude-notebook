import XCTest
@testable import ClaudeNotebookCore

final class ProtocolTypesTests: XCTestCase {

    // MARK: - MessageEnvelope

    func testDecodeMinimalEnvelope() throws {
        let json = """
        {"type":"instance_status","timestamp":1710700000000,"payload":{"instanceId":"550e8400-e29b-41d4-a716-446655440000","state":"ready","currentTurnId":null,"totalCostUsd":0}}
        """
        let envelope = try JSONDecoder().decode(MessageEnvelope.self, from: Data(json.utf8))
        XCTAssertEqual(envelope.type, "instance_status")
        XCTAssertNil(envelope.requestId)
        XCTAssertNil(envelope.seq)
    }

    func testDecodeFullEnvelope() throws {
        let json = """
        {"type":"instance_launched","requestId":"550e8400-e29b-41d4-a716-446655440000","seq":1,"timestamp":1710700000000,"payload":{"instanceId":"660e8400-e29b-41d4-a716-446655440000","sessionId":"770e8400-e29b-41d4-a716-446655440000","state":"ready"}}
        """
        let envelope = try JSONDecoder().decode(MessageEnvelope.self, from: Data(json.utf8))
        XCTAssertEqual(envelope.type, "instance_launched")
        XCTAssertEqual(envelope.requestId, "550e8400-e29b-41d4-a716-446655440000")
        XCTAssertEqual(envelope.seq, 1)
    }

    // MARK: - Outbound Payloads (Mac → iPad)

    func testDecodeInstanceLaunchedPayload() throws {
        let json = """
        {"instanceId":"550e8400-e29b-41d4-a716-446655440000","sessionId":"660e8400-e29b-41d4-a716-446655440000","cwd":"/Users/dev/project","state":"ready"}
        """
        let payload = try JSONDecoder().decode(InstanceLaunchedPayload.self, from: Data(json.utf8))
        XCTAssertEqual(payload.instanceId, "550e8400-e29b-41d4-a716-446655440000")
        XCTAssertEqual(payload.cwd, "/Users/dev/project")
        XCTAssertEqual(payload.state, "ready")
    }

    func testDecodeStreamDeltaPayload() throws {
        let json = """
        {"instanceId":"550e8400-e29b-41d4-a716-446655440000","turnId":"660e8400-e29b-41d4-a716-446655440000","blockIndex":0,"blockType":"text","delta":"Hello there"}
        """
        let payload = try JSONDecoder().decode(StreamDeltaPayload.self, from: Data(json.utf8))
        XCTAssertEqual(payload.delta, "Hello there")
        XCTAssertEqual(payload.blockIndex, 0)
        XCTAssertEqual(payload.blockType, "text")
    }

    func testDecodeTurnCompletePayload() throws {
        let json = """
        {"instanceId":"550e8400-e29b-41d4-a716-446655440000","turnId":"660e8400-e29b-41d4-a716-446655440000","costUsd":0.005,"durationMs":3000,"inputTokens":200,"outputTokens":100,"stopReason":"end_turn"}
        """
        let payload = try JSONDecoder().decode(TurnCompletePayload.self, from: Data(json.utf8))
        XCTAssertEqual(payload.costUsd, 0.005, accuracy: 0.0001)
        XCTAssertEqual(payload.inputTokens, 200)
        XCTAssertEqual(payload.stopReason, "end_turn")
    }

    func testDecodeInstanceStatusPayload() throws {
        let json = """
        {"instanceId":"550e8400-e29b-41d4-a716-446655440000","state":"busy","currentTurnId":"660e8400-e29b-41d4-a716-446655440000","totalCostUsd":0.23}
        """
        let payload = try JSONDecoder().decode(InstanceStatusPayload.self, from: Data(json.utf8))
        XCTAssertEqual(payload.state, "busy")
        XCTAssertEqual(payload.currentTurnId, "660e8400-e29b-41d4-a716-446655440000")
    }

    func testDecodeInstanceStatusWithNullTurnId() throws {
        let json = """
        {"instanceId":"550e8400-e29b-41d4-a716-446655440000","state":"ready","currentTurnId":null,"totalCostUsd":0}
        """
        let payload = try JSONDecoder().decode(InstanceStatusPayload.self, from: Data(json.utf8))
        XCTAssertNil(payload.currentTurnId)
    }

    func testDecodeStreamToolUsePayload() throws {
        let json = """
        {"instanceId":"550e8400-e29b-41d4-a716-446655440000","turnId":"660e8400-e29b-41d4-a716-446655440000","blockIndex":1,"toolName":"Edit","toolInput":{"file_path":"/tmp/test.ts","old_string":"foo","new_string":"bar"}}
        """
        let payload = try JSONDecoder().decode(StreamToolUsePayload.self, from: Data(json.utf8))
        XCTAssertEqual(payload.toolName, "Edit")
        XCTAssertEqual(payload.blockIndex, 1)
    }

    func testDecodeErrorPayload() throws {
        let json = """
        {"code":"INSTANCE_NOT_FOUND","message":"No instance with that ID"}
        """
        let payload = try JSONDecoder().decode(ErrorPayload.self, from: Data(json.utf8))
        XCTAssertEqual(payload.code, "INSTANCE_NOT_FOUND")
    }

    func testDecodeErrorPayloadWithInstanceId() throws {
        let json = """
        {"instanceId":"550e8400-e29b-41d4-a716-446655440000","code":"INSTANCE_ERROR","message":"Process crashed"}
        """
        let payload = try JSONDecoder().decode(ErrorPayload.self, from: Data(json.utf8))
        XCTAssertEqual(payload.instanceId, "550e8400-e29b-41d4-a716-446655440000")
    }

    // MARK: - Inbound Payloads (iPad → Mac) Encoding

    func testEncodeLaunchInstanceMessage() throws {
        let payload = LaunchInstancePayload(cwd: "/Users/dev/project")
        let message = OutboundMessage.launchInstance(payload: payload, requestId: "req-123")

        let data = try JSONEncoder().encode(message)
        let decoded = try JSONDecoder().decode(MessageEnvelope.self, from: data)
        XCTAssertEqual(decoded.type, MessageType.launchInstance)
        XCTAssertEqual(decoded.requestId, "req-123")
    }

    func testEncodeLaunchInstanceWithAllOptions() throws {
        let payload = LaunchInstancePayload(
            cwd: "/Users/dev/project",
            scopedDirs: ["src/auth", "src/models"],
            model: "sonnet",
            systemPrompt: "You are working on auth.",
            maxBudgetUsd: 5.0,
            permissionMode: "default"
        )
        let data = try JSONEncoder().encode(payload)
        let decoded = try JSONDecoder().decode(LaunchInstancePayload.self, from: data)
        XCTAssertEqual(decoded.scopedDirs, ["src/auth", "src/models"])
        XCTAssertEqual(decoded.maxBudgetUsd, 5.0)
    }

    func testEncodeKillInstanceMessage() throws {
        let payload = KillInstancePayload(instanceId: "550e8400-e29b-41d4-a716-446655440000")
        let message = OutboundMessage.killInstance(payload: payload, requestId: "req-456")

        let data = try JSONEncoder().encode(message)
        let decoded = try JSONDecoder().decode(MessageEnvelope.self, from: data)
        XCTAssertEqual(decoded.type, MessageType.killInstance)
    }

    func testEncodeSendPromptMessage() throws {
        let payload = SendPromptPayload(
            instanceId: "550e8400-e29b-41d4-a716-446655440000",
            turnId: "660e8400-e29b-41d4-a716-446655440000",
            content: "Fix the hover bug"
        )
        let message = OutboundMessage.sendPrompt(payload: payload, requestId: "req-789")

        let data = try JSONEncoder().encode(message)
        let decoded = try JSONDecoder().decode(MessageEnvelope.self, from: data)
        XCTAssertEqual(decoded.type, MessageType.sendPrompt)
    }

    // MARK: - ServerMessage parsing

    func testParseServerMessageStreamDelta() throws {
        let json = """
        {"type":"stream_delta","seq":5,"timestamp":1710700000000,"payload":{"instanceId":"550e8400-e29b-41d4-a716-446655440000","turnId":"660e8400-e29b-41d4-a716-446655440000","blockIndex":0,"blockType":"text","delta":"Hello"}}
        """
        let message = try ServerMessage.parse(from: Data(json.utf8))
        if case .streamDelta(let payload) = message {
            XCTAssertEqual(payload.delta, "Hello")
        } else {
            XCTFail("Expected streamDelta, got \(message)")
        }
    }

    func testParseServerMessageTurnComplete() throws {
        let json = """
        {"type":"turn_complete","seq":10,"timestamp":1710700000000,"payload":{"instanceId":"550e8400-e29b-41d4-a716-446655440000","turnId":"660e8400-e29b-41d4-a716-446655440000","costUsd":0.003,"durationMs":2000,"inputTokens":150,"outputTokens":80,"stopReason":"end_turn"}}
        """
        let message = try ServerMessage.parse(from: Data(json.utf8))
        if case .turnComplete(let payload) = message {
            XCTAssertEqual(payload.costUsd, 0.003, accuracy: 0.0001)
        } else {
            XCTFail("Expected turnComplete, got \(message)")
        }
    }

    func testParseServerMessageInstanceLaunched() throws {
        let json = """
        {"type":"instance_launched","requestId":"req-1","timestamp":1710700000000,"payload":{"instanceId":"550e8400-e29b-41d4-a716-446655440000","sessionId":"660e8400-e29b-41d4-a716-446655440000","cwd":"/Users/dev/project","state":"ready"}}
        """
        let message = try ServerMessage.parse(from: Data(json.utf8))
        if case .instanceLaunched(let payload) = message {
            XCTAssertEqual(payload.cwd, "/Users/dev/project")
            XCTAssertEqual(payload.state, "ready")
        } else {
            XCTFail("Expected instanceLaunched, got \(message)")
        }
    }

    func testParseServerMessageError() throws {
        let json = """
        {"type":"error","timestamp":1710700000000,"payload":{"code":"VALIDATION_ERROR","message":"Invalid payload"}}
        """
        let message = try ServerMessage.parse(from: Data(json.utf8))
        if case .error(let payload) = message {
            XCTAssertEqual(payload.code, "VALIDATION_ERROR")
        } else {
            XCTFail("Expected error, got \(message)")
        }
    }

    func testParseServerMessageUnknownType() throws {
        let json = """
        {"type":"future_message_type","timestamp":1710700000000,"payload":{}}
        """
        let message = try ServerMessage.parse(from: Data(json.utf8))
        if case .unknown(let type) = message {
            XCTAssertEqual(type, "future_message_type")
        } else {
            XCTFail("Expected unknown, got \(message)")
        }
    }
}
