import Foundation

// MARK: - Message Type Constants

public enum MessageType {
    public static let launchInstance = "launch_instance"
    public static let killInstance = "kill_instance"
    public static let sendPrompt = "send_prompt"
    public static let sendMultimodal = "send_multimodal"
    public static let browseDirectory = "browse_directory"

    public static let instanceLaunched = "instance_launched"
    public static let instanceKilled = "instance_killed"
    public static let instanceStatus = "instance_status"
    public static let streamDelta = "stream_delta"
    public static let streamToolUse = "stream_tool_use"
    public static let turnComplete = "turn_complete"
    public static let directoryListing = "directory_listing"
    public static let suggestedRepos = "suggested_repos"
    public static let error = "error"
}

// MARK: - Message Envelope

public struct MessageEnvelope: Codable, Sendable {
    public let type: String
    public let requestId: String?
    public let seq: Int?
    public let timestamp: Int64
    public let payload: [String: AnyCodable]

    public init(type: String, requestId: String? = nil, seq: Int? = nil, timestamp: Int64, payload: [String: AnyCodable]) {
        self.type = type
        self.requestId = requestId
        self.seq = seq
        self.timestamp = timestamp
        self.payload = payload
    }
}

// MARK: - AnyCodable (for dynamic payload)

public struct AnyCodable: Codable, Sendable {
    public let value: Any

    public init(_ value: Any) {
        self.value = value
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()

        if container.decodeNil() {
            value = NSNull()
        } else if let bool = try? container.decode(Bool.self) {
            value = bool
        } else if let int = try? container.decode(Int.self) {
            value = int
        } else if let double = try? container.decode(Double.self) {
            value = double
        } else if let string = try? container.decode(String.self) {
            value = string
        } else if let array = try? container.decode([AnyCodable].self) {
            value = array.map { $0.value }
        } else if let dict = try? container.decode([String: AnyCodable].self) {
            value = dict.mapValues { $0.value }
        } else {
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Unsupported value type")
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()

        switch value {
        case is NSNull:
            try container.encodeNil()
        case let bool as Bool:
            try container.encode(bool)
        case let int as Int:
            try container.encode(int)
        case let double as Double:
            try container.encode(double)
        case let string as String:
            try container.encode(string)
        case let array as [Any]:
            try container.encode(array.map { AnyCodable($0) })
        case let dict as [String: Any]:
            try container.encode(dict.mapValues { AnyCodable($0) })
        default:
            throw EncodingError.invalidValue(value, .init(codingPath: encoder.codingPath, debugDescription: "Unsupported type"))
        }
    }
}

// MARK: - Inbound Payloads (iPad → Mac)

public struct LaunchInstancePayload: Codable, Sendable {
    public let cwd: String
    public let scopedDirs: [String]?
    public let model: String?
    public let systemPrompt: String?
    public let maxBudgetUsd: Double?
    public let permissionMode: String?

    public init(
        cwd: String,
        scopedDirs: [String]? = nil,
        model: String? = nil,
        systemPrompt: String? = nil,
        maxBudgetUsd: Double? = nil,
        permissionMode: String? = nil
    ) {
        self.cwd = cwd
        self.scopedDirs = scopedDirs
        self.model = model
        self.systemPrompt = systemPrompt
        self.maxBudgetUsd = maxBudgetUsd
        self.permissionMode = permissionMode
    }
}

public struct KillInstancePayload: Codable, Sendable {
    public let instanceId: String

    public init(instanceId: String) {
        self.instanceId = instanceId
    }
}

public struct SendPromptPayload: Codable, Sendable {
    public let instanceId: String
    public let turnId: String
    public let content: String

    public init(instanceId: String, turnId: String, content: String) {
        self.instanceId = instanceId
        self.turnId = turnId
        self.content = content
    }
}

// MARK: - Outbound Payloads (Mac → iPad)

public struct InstanceLaunchedPayload: Codable, Sendable {
    public let instanceId: String
    public let sessionId: String
    public let cwd: String
    public let state: String
    public let model: String?

    public init(instanceId: String, sessionId: String, cwd: String, state: String, model: String? = nil) {
        self.instanceId = instanceId
        self.sessionId = sessionId
        self.cwd = cwd
        self.state = state
        self.model = model
    }
}

public struct InstanceKilledPayload: Codable, Sendable {
    public let instanceId: String
    public let finalCostUsd: Double
}

public struct InstanceStatusPayload: Codable, Sendable {
    public let instanceId: String
    public let state: String
    public let currentTurnId: String?
    public let totalCostUsd: Double
    public let errorMessage: String?

    enum CodingKeys: String, CodingKey {
        case instanceId, state, currentTurnId, totalCostUsd, errorMessage
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        instanceId = try container.decode(String.self, forKey: .instanceId)
        state = try container.decode(String.self, forKey: .state)
        currentTurnId = try container.decodeIfPresent(String.self, forKey: .currentTurnId)
        totalCostUsd = try container.decode(Double.self, forKey: .totalCostUsd)
        errorMessage = try container.decodeIfPresent(String.self, forKey: .errorMessage)
    }
}

public struct StreamDeltaPayload: Codable, Sendable {
    public let instanceId: String
    public let turnId: String
    public let blockIndex: Int
    public let blockType: String
    public let delta: String
}

public struct StreamToolUsePayload: Codable, Sendable {
    public let instanceId: String
    public let turnId: String
    public let blockIndex: Int
    public let toolName: String
    public let toolInput: [String: AnyCodable]
}

public struct TurnCompletePayload: Codable, Sendable {
    public let instanceId: String
    public let turnId: String
    public let costUsd: Double
    public let durationMs: Int
    public let inputTokens: Int
    public let outputTokens: Int
    public let stopReason: String
}

public struct ErrorPayload: Codable, Sendable {
    public let instanceId: String?
    public let code: String
    public let message: String
}

// MARK: - Directory / Repo Payloads

public struct DirectoryEntry: Codable, Sendable, Identifiable {
    public var id: String { path }
    public let name: String
    public let path: String
    public let type: String
    public let isGitRepo: Bool
    public let childCount: Int?
}

public struct DirectoryListingPayload: Codable, Sendable {
    public let path: String
    public let entries: [DirectoryEntry]
}

public struct SuggestedRepo: Codable, Sendable, Identifiable {
    public var id: String { path }
    public let name: String
    public let path: String
    public let hasClaudeMd: Bool
}

public struct SuggestedReposPayload: Codable, Sendable {
    public let repos: [SuggestedRepo]
}

public struct BrowseDirectoryPayload: Codable, Sendable {
    public let path: String

    public init(path: String) {
        self.path = path
    }
}

// MARK: - OutboundMessage (iPad → Mac convenience)

public struct OutboundMessage: Encodable, Sendable {
    public let type: String
    public let requestId: String?
    public let timestamp: Int64
    public let payload: EncodablePayload

    public enum EncodablePayload: Encodable, Sendable {
        case launch(LaunchInstancePayload)
        case kill(KillInstancePayload)
        case prompt(SendPromptPayload)
        case browse(BrowseDirectoryPayload)

        public func encode(to encoder: Encoder) throws {
            var container = encoder.singleValueContainer()
            switch self {
            case .launch(let p): try container.encode(p)
            case .kill(let p): try container.encode(p)
            case .prompt(let p): try container.encode(p)
            case .browse(let p): try container.encode(p)
            }
        }
    }

    public static func launchInstance(payload: LaunchInstancePayload, requestId: String) -> OutboundMessage {
        OutboundMessage(
            type: MessageType.launchInstance,
            requestId: requestId,
            timestamp: Int64(Date().timeIntervalSince1970 * 1000),
            payload: .launch(payload)
        )
    }

    public static func killInstance(payload: KillInstancePayload, requestId: String) -> OutboundMessage {
        OutboundMessage(
            type: MessageType.killInstance,
            requestId: requestId,
            timestamp: Int64(Date().timeIntervalSince1970 * 1000),
            payload: .kill(payload)
        )
    }

    public static func sendPrompt(payload: SendPromptPayload, requestId: String) -> OutboundMessage {
        OutboundMessage(
            type: MessageType.sendPrompt,
            requestId: requestId,
            timestamp: Int64(Date().timeIntervalSince1970 * 1000),
            payload: .prompt(payload)
        )
    }

    public static func browseDirectory(path: String, requestId: String) -> OutboundMessage {
        OutboundMessage(
            type: MessageType.browseDirectory,
            requestId: requestId,
            timestamp: Int64(Date().timeIntervalSince1970 * 1000),
            payload: .browse(BrowseDirectoryPayload(path: path))
        )
    }
}

// MARK: - ServerMessage (Mac → iPad parsed)

public enum ServerMessage: Sendable {
    case instanceLaunched(InstanceLaunchedPayload)
    case instanceKilled(InstanceKilledPayload)
    case instanceStatus(InstanceStatusPayload)
    case streamDelta(StreamDeltaPayload)
    case streamToolUse(StreamToolUsePayload)
    case turnComplete(TurnCompletePayload)
    case directoryListing(DirectoryListingPayload)
    case suggestedRepos(SuggestedReposPayload)
    case error(ErrorPayload)
    case unknown(String)

    public static func parse(from data: Data) throws -> ServerMessage {
        let envelope = try JSONDecoder().decode(MessageEnvelope.self, from: data)
        let payloadData = try JSONSerialization.data(withJSONObject: envelope.payload.mapValues { $0.value })

        switch envelope.type {
        case MessageType.instanceLaunched:
            return .instanceLaunched(try JSONDecoder().decode(InstanceLaunchedPayload.self, from: payloadData))
        case MessageType.instanceKilled:
            return .instanceKilled(try JSONDecoder().decode(InstanceKilledPayload.self, from: payloadData))
        case MessageType.instanceStatus:
            return .instanceStatus(try JSONDecoder().decode(InstanceStatusPayload.self, from: payloadData))
        case MessageType.streamDelta:
            return .streamDelta(try JSONDecoder().decode(StreamDeltaPayload.self, from: payloadData))
        case MessageType.streamToolUse:
            return .streamToolUse(try JSONDecoder().decode(StreamToolUsePayload.self, from: payloadData))
        case MessageType.turnComplete:
            return .turnComplete(try JSONDecoder().decode(TurnCompletePayload.self, from: payloadData))
        case MessageType.directoryListing:
            return .directoryListing(try JSONDecoder().decode(DirectoryListingPayload.self, from: payloadData))
        case MessageType.suggestedRepos:
            return .suggestedRepos(try JSONDecoder().decode(SuggestedReposPayload.self, from: payloadData))
        case MessageType.error:
            return .error(try JSONDecoder().decode(ErrorPayload.self, from: payloadData))
        default:
            return .unknown(envelope.type)
        }
    }
}
