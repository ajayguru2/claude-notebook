import XCTest
@testable import ClaudeNotebookCore

final class WebSocketServiceTests: XCTestCase {

    // MARK: - Connection State

    func testInitialStateIsDisconnected() {
        let service = WebSocketService()
        XCTAssertEqual(service.connectionState, .disconnected)
    }

    func testConnectionStateTransitions() {
        let service = WebSocketService()
        XCTAssertEqual(service.connectionState, .disconnected)

        service.setConnectionState(.connecting)
        XCTAssertEqual(service.connectionState, .connecting)

        service.setConnectionState(.connected)
        XCTAssertEqual(service.connectionState, .connected)

        service.setConnectionState(.disconnected)
        XCTAssertEqual(service.connectionState, .disconnected)
    }

    // MARK: - URL Construction

    func testBuildWebSocketURL() {
        let url = WebSocketService.buildURL(host: "192.168.1.42", port: 9160)
        XCTAssertEqual(url?.absoluteString, "ws://192.168.1.42:9160/ws")
    }

    func testBuildWebSocketURLWithDifferentPort() {
        let url = WebSocketService.buildURL(host: "10.0.0.1", port: 8080)
        XCTAssertEqual(url?.absoluteString, "ws://10.0.0.1:8080/ws")
    }

    func testBuildWebSocketURLWithEmptyHost() {
        let url = WebSocketService.buildURL(host: "", port: 9160)
        XCTAssertNil(url)
    }

    func testBuildWebSocketURLTrimsWhitespace() {
        let url = WebSocketService.buildURL(host: " 192.168.1.42 ", port: 9160)
        XCTAssertEqual(url?.absoluteString, "ws://192.168.1.42:9160/ws")
    }

    // MARK: - Message Queueing

    func testQueueMessageWhenDisconnected() {
        let service = WebSocketService()
        let payload = SendPromptPayload(instanceId: "i", turnId: "t", content: "hello")
        let message = OutboundMessage.sendPrompt(payload: payload, requestId: "r")
        service.queueMessage(message)

        XCTAssertEqual(service.pendingMessageCount, 1)
    }

    func testClearPendingMessages() {
        let service = WebSocketService()
        let payload = SendPromptPayload(instanceId: "i", turnId: "t", content: "hello")
        service.queueMessage(OutboundMessage.sendPrompt(payload: payload, requestId: "r1"))
        service.queueMessage(OutboundMessage.sendPrompt(payload: payload, requestId: "r2"))
        XCTAssertEqual(service.pendingMessageCount, 2)

        service.clearPendingMessages()
        XCTAssertEqual(service.pendingMessageCount, 0)
    }

    // MARK: - Reconnection

    func testReconnectionAttemptCount() {
        let service = WebSocketService()
        XCTAssertEqual(service.reconnectAttempts, 0)

        service.incrementReconnectAttempts()
        XCTAssertEqual(service.reconnectAttempts, 1)

        service.incrementReconnectAttempts()
        XCTAssertEqual(service.reconnectAttempts, 2)

        service.resetReconnectAttempts()
        XCTAssertEqual(service.reconnectAttempts, 0)
    }

    func testMaxReconnectAttempts() {
        let service = WebSocketService(maxReconnectAttempts: 3)
        XCTAssertFalse(service.hasExceededMaxReconnectAttempts)

        service.incrementReconnectAttempts()
        service.incrementReconnectAttempts()
        service.incrementReconnectAttempts()
        XCTAssertTrue(service.hasExceededMaxReconnectAttempts)
    }

    // MARK: - Disconnect reason

    func testDisconnectReasonNilByDefault() {
        let service = WebSocketService()
        XCTAssertNil(service.disconnectReason)
    }

    func testSetDisconnectReason() {
        let service = WebSocketService()
        service.setDisconnectReason("Server shutting down")
        XCTAssertEqual(service.disconnectReason, "Server shutting down")
    }
}
