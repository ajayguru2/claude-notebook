import Foundation
import Observation

// MARK: - Instance State

public enum InstanceState: String, Sendable {
    case starting
    case ready
    case busy
    case dead
    case error
}

// MARK: - Chat Message

public enum MessageRole: String, Sendable {
    case user
    case assistant
    case tool
}

public struct ChatMessage: Identifiable, Sendable {
    public let id: String
    public let turnId: String
    public let role: MessageRole
    public var content: String
    public let toolName: String?
    public let timestamp: Date

    public init(turnId: String, role: MessageRole, content: String, toolName: String? = nil) {
        self.id = UUID().uuidString
        self.turnId = turnId
        self.role = role
        self.content = content
        self.toolName = toolName
        self.timestamp = Date()
    }
}

// MARK: - Claude Instance Model

@Observable
public final class ClaudeInstanceModel: Identifiable, @unchecked Sendable {
    public let id: String
    public let instanceId: String
    public let sessionId: String
    public let cwd: String

    public private(set) var state: InstanceState = .starting
    public private(set) var messages: [ChatMessage] = []
    public private(set) var totalCostUsd: Double = 0
    public private(set) var currentTurnId: String?
    public private(set) var activityVersion: Int = 0

    public init(instanceId: String, sessionId: String, cwd: String) {
        self.id = instanceId
        self.instanceId = instanceId
        self.sessionId = sessionId
        self.cwd = cwd
    }

    // MARK: - State

    public var isAlive: Bool {
        state == .starting || state == .ready || state == .busy
    }

    public var displayName: String {
        let trimmedPath = cwd.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedPath.isEmpty else { return "Claude Instance" }

        let name = URL(fileURLWithPath: trimmedPath).lastPathComponent
        return name.isEmpty ? trimmedPath : name
    }

    public var hasReceivedResponseForCurrentTurn: Bool {
        guard let currentTurnId else { return false }
        return messages.contains {
            $0.turnId == currentTurnId && ($0.role == .assistant || $0.role == .tool)
        }
    }

    public var showsLiveActivity: Bool {
        state == .starting || state == .busy
    }

    public var isStreamingResponse: Bool {
        state == .busy && hasReceivedResponseForCurrentTurn
    }

    public var canSendPrompt: Bool {
        switch state {
        case .ready:
            return true
        case .starting:
            return currentTurnId == nil
        case .busy, .dead, .error:
            return false
        }
    }

    public var compactStatusText: String {
        switch state {
        case .starting:
            return currentTurnId == nil ? "Starting Claude" : "Sending prompt"
        case .ready:
            return "Ready"
        case .busy:
            return isStreamingResponse ? "Receiving reply" : "Thinking"
        case .dead:
            return "Stopped"
        case .error:
            return "Needs attention"
        }
    }

    public var activityTitle: String {
        switch state {
        case .starting:
            if currentTurnId == nil {
                return "Starting Claude on your Mac"
            }
            return "Starting Claude and sending your prompt"
        case .ready:
            return messages.isEmpty ? "Claude is ready" : "Ready for the next prompt"
        case .busy:
            return isStreamingResponse ? "Receiving response" : "Claude is thinking"
        case .dead:
            return "Claude has stopped"
        case .error:
            return "Claude hit an error"
        }
    }

    public var activitySubtitle: String {
        switch state {
        case .starting:
            if currentTurnId == nil {
                return "The Mac session is spinning up so the conversation can begin."
            }
            return "Your prompt is queued while the session finishes starting."
        case .ready:
            return messages.isEmpty
                ? "Send a prompt whenever you're ready."
                : "Everything is synced and waiting for your next message."
        case .busy:
            return isStreamingResponse
                ? "Tokens are arriving from your Mac right now."
                : "Your prompt was delivered. The first tokens should arrive soon."
        case .dead:
            return "Start a fresh instance to continue."
        case .error:
            return "Check the Mac server logs for the underlying issue."
        }
    }

    public func updateState(_ newState: InstanceState) {
        state = newState
        if newState == .dead || newState == .error {
            currentTurnId = nil
        }
        markActivity()
    }

    public func syncStatus(state newState: InstanceState, currentTurnId: String?, totalCostUsd: Double) {
        state = newState
        self.currentTurnId = (newState == .dead || newState == .error) ? nil : currentTurnId
        self.totalCostUsd = totalCostUsd
        markActivity()
    }

    // MARK: - Messages

    public func appendUserMessage(turnId: String, content: String) {
        let message = ChatMessage(turnId: turnId, role: .user, content: content)
        messages.append(message)
        currentTurnId = turnId
        if state == .ready {
            state = .busy
        }
        markActivity()
    }

    public func appendStreamDelta(turnId: String, text: String) {
        currentTurnId = turnId
        if state != .dead && state != .error {
            state = .busy
        }

        // If the last message is an assistant message for this turn, append to it
        if let lastIndex = messages.indices.last,
           messages[lastIndex].role == .assistant,
           messages[lastIndex].turnId == turnId {
            messages[lastIndex].content += text
        } else {
            // Create new assistant message
            let message = ChatMessage(turnId: turnId, role: .assistant, content: text)
            messages.append(message)
        }

        markActivity()
    }

    public func appendToolUse(turnId: String, toolName: String, toolInput: [String: Any]) {
        currentTurnId = turnId
        if state != .dead && state != .error {
            state = .busy
        }
        let content = "Using \(toolName)"
        let message = ChatMessage(turnId: turnId, role: .tool, content: content, toolName: toolName)
        messages.append(message)
        markActivity()
    }

    // MARK: - Cost

    public func addCost(_ cost: Double) {
        totalCostUsd += cost
        markActivity()
    }

    public func finishCurrentTurn(cost: Double) {
        totalCostUsd += cost
        currentTurnId = nil
        state = .ready
        markActivity()
    }

    private func markActivity() {
        activityVersion &+= 1
    }
}
