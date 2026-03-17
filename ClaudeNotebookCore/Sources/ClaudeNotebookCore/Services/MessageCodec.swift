import Foundation

/// Encodes outbound messages and decodes inbound server messages.
public final class MessageCodec: Sendable {

    public init() {}

    // MARK: - Encoding (iPad → Mac)

    public func encodeLaunchInstance(payload: LaunchInstancePayload, requestId: String) throws -> Data {
        let message = OutboundMessage.launchInstance(payload: payload, requestId: requestId)
        return try JSONEncoder().encode(message)
    }

    public func encodeKillInstance(payload: KillInstancePayload, requestId: String) throws -> Data {
        let message = OutboundMessage.killInstance(payload: payload, requestId: requestId)
        return try JSONEncoder().encode(message)
    }

    public func encodeSendPrompt(payload: SendPromptPayload, requestId: String) throws -> Data {
        let message = OutboundMessage.sendPrompt(payload: payload, requestId: requestId)
        return try JSONEncoder().encode(message)
    }

    // MARK: - Decoding (Mac → iPad)

    public func decodeServerMessage(from data: Data) throws -> ServerMessage {
        try ServerMessage.parse(from: data)
    }
}
