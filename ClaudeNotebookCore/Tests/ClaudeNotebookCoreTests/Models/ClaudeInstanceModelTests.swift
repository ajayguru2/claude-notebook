import XCTest
@testable import ClaudeNotebookCore

final class ClaudeInstanceModelTests: XCTestCase {

    // MARK: - Creation

    func testCreateInstance() {
        let instance = ClaudeInstanceModel(
            instanceId: "inst-1",
            sessionId: "sess-1",
            cwd: "/tmp/project"
        )
        XCTAssertEqual(instance.instanceId, "inst-1")
        XCTAssertEqual(instance.state, .starting)
        XCTAssertTrue(instance.messages.isEmpty)
        XCTAssertEqual(instance.totalCostUsd, 0)
    }

    // MARK: - State Transitions

    func testTransitionToReady() {
        let instance = ClaudeInstanceModel(instanceId: "i", sessionId: "s", cwd: "/tmp")
        instance.updateState(.ready)
        XCTAssertEqual(instance.state, .ready)
    }

    func testTransitionToBusy() {
        let instance = ClaudeInstanceModel(instanceId: "i", sessionId: "s", cwd: "/tmp")
        instance.updateState(.ready)
        instance.updateState(.busy)
        XCTAssertEqual(instance.state, .busy)
    }

    func testTransitionToDead() {
        let instance = ClaudeInstanceModel(instanceId: "i", sessionId: "s", cwd: "/tmp")
        instance.updateState(.dead)
        XCTAssertEqual(instance.state, .dead)
    }

    // MARK: - Messages

    func testAppendUserMessage() {
        let instance = ClaudeInstanceModel(instanceId: "i", sessionId: "s", cwd: "/tmp")
        instance.appendUserMessage(turnId: "t1", content: "Hello")

        XCTAssertEqual(instance.messages.count, 1)
        XCTAssertEqual(instance.messages[0].role, .user)
        XCTAssertEqual(instance.messages[0].content, "Hello")
        XCTAssertEqual(instance.messages[0].turnId, "t1")
    }

    func testAppendStreamDelta() {
        let instance = ClaudeInstanceModel(instanceId: "i", sessionId: "s", cwd: "/tmp")
        instance.appendUserMessage(turnId: "t1", content: "Hello")

        // First delta creates the assistant message
        instance.appendStreamDelta(turnId: "t1", text: "Hi ")
        XCTAssertEqual(instance.messages.count, 2)
        XCTAssertEqual(instance.messages[1].role, .assistant)
        XCTAssertEqual(instance.messages[1].content, "Hi ")

        // Subsequent deltas append to it
        instance.appendStreamDelta(turnId: "t1", text: "there!")
        XCTAssertEqual(instance.messages.count, 2)
        XCTAssertEqual(instance.messages[1].content, "Hi there!")
    }

    func testAppendStreamDeltaDifferentTurnCreatesNewMessage() {
        let instance = ClaudeInstanceModel(instanceId: "i", sessionId: "s", cwd: "/tmp")
        instance.appendStreamDelta(turnId: "t1", text: "First")
        instance.appendStreamDelta(turnId: "t2", text: "Second")

        XCTAssertEqual(instance.messages.count, 2)
        XCTAssertEqual(instance.messages[0].content, "First")
        XCTAssertEqual(instance.messages[1].content, "Second")
    }

    // MARK: - Tool Use

    func testAppendToolUse() {
        let instance = ClaudeInstanceModel(instanceId: "i", sessionId: "s", cwd: "/tmp")
        instance.appendToolUse(turnId: "t1", toolName: "Edit", toolInput: ["file_path": "/tmp/test.ts"])

        XCTAssertEqual(instance.messages.count, 1)
        XCTAssertEqual(instance.messages[0].role, .tool)
        XCTAssertEqual(instance.messages[0].toolName, "Edit")
        XCTAssertEqual(instance.state, .busy)
    }

    func testStreamingStateUpdatesAfterFirstAssistantDelta() {
        let instance = ClaudeInstanceModel(instanceId: "i", sessionId: "s", cwd: "/tmp")
        instance.appendUserMessage(turnId: "t1", content: "Hello")
        instance.updateState(.busy)

        XCTAssertFalse(instance.isStreamingResponse)

        instance.appendStreamDelta(turnId: "t1", text: "Hi")
        XCTAssertTrue(instance.isStreamingResponse)
        XCTAssertTrue(instance.hasReceivedResponseForCurrentTurn)
    }

    func testAppendUserMessageMarksReadyInstanceBusy() {
        let instance = ClaudeInstanceModel(instanceId: "i", sessionId: "s", cwd: "/tmp")
        instance.updateState(.ready)

        instance.appendUserMessage(turnId: "t1", content: "Hello")

        XCTAssertEqual(instance.state, .busy)
        XCTAssertEqual(instance.currentTurnId, "t1")
    }

    func testSyncStatusAppliesCurrentTurnAndCost() {
        let instance = ClaudeInstanceModel(instanceId: "i", sessionId: "s", cwd: "/tmp")

        instance.syncStatus(state: .busy, currentTurnId: "t1", totalCostUsd: 0.0123)

        XCTAssertEqual(instance.state, .busy)
        XCTAssertEqual(instance.currentTurnId, "t1")
        XCTAssertEqual(instance.totalCostUsd, 0.0123, accuracy: 0.0001)
    }

    func testDisplayNameUsesLastPathComponent() {
        let instance = ClaudeInstanceModel(instanceId: "i", sessionId: "s", cwd: "/tmp/my-project")
        XCTAssertEqual(instance.displayName, "my-project")
    }

    // MARK: - Cost Tracking

    func testAccumulateCost() {
        let instance = ClaudeInstanceModel(instanceId: "i", sessionId: "s", cwd: "/tmp")
        instance.addCost(0.003)
        instance.addCost(0.005)
        XCTAssertEqual(instance.totalCostUsd, 0.008, accuracy: 0.0001)
    }

    func testFinishCurrentTurnClearsTurnAndMarksReady() {
        let instance = ClaudeInstanceModel(instanceId: "i", sessionId: "s", cwd: "/tmp")
        instance.appendUserMessage(turnId: "t1", content: "Hello")
        instance.updateState(.busy)

        instance.finishCurrentTurn(cost: 0.003)

        XCTAssertEqual(instance.state, .ready)
        XCTAssertNil(instance.currentTurnId)
        XCTAssertEqual(instance.totalCostUsd, 0.003, accuracy: 0.0001)
    }

    // MARK: - isAlive

    func testIsAliveWhenReady() {
        let instance = ClaudeInstanceModel(instanceId: "i", sessionId: "s", cwd: "/tmp")
        instance.updateState(.ready)
        XCTAssertTrue(instance.isAlive)
    }

    func testIsAliveWhenBusy() {
        let instance = ClaudeInstanceModel(instanceId: "i", sessionId: "s", cwd: "/tmp")
        instance.updateState(.busy)
        XCTAssertTrue(instance.isAlive)
    }

    func testIsNotAliveWhenDead() {
        let instance = ClaudeInstanceModel(instanceId: "i", sessionId: "s", cwd: "/tmp")
        instance.updateState(.dead)
        XCTAssertFalse(instance.isAlive)
    }

    func testIsNotAliveWhenError() {
        let instance = ClaudeInstanceModel(instanceId: "i", sessionId: "s", cwd: "/tmp")
        instance.updateState(.error)
        XCTAssertFalse(instance.isAlive)
    }
}
