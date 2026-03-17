import Foundation

// MARK: - Connection State

public enum ConnectionState: String, Sendable {
    case disconnected
    case connecting
    case connected
    case reconnecting
}

// MARK: - WebSocket Service

/// Manages the WebSocket connection to the Mac relay server.
/// Handles connection lifecycle, message queueing, and reconnection.
public final class WebSocketService: @unchecked Sendable {

    public private(set) var connectionState: ConnectionState = .disconnected
    public private(set) var reconnectAttempts: Int = 0
    public private(set) var disconnectReason: String?

    private let maxReconnectAttempts: Int
    private var pendingMessages: [OutboundMessage] = []
    private var webSocketTask: URLSessionWebSocketTask?
    private let session: URLSession
    private let codec = MessageCodec()

    public var onServerMessage: ((ServerMessage) -> Void)?
    public var onConnectionStateChange: ((ConnectionState) -> Void)?

    public init(maxReconnectAttempts: Int = 10) {
        self.maxReconnectAttempts = maxReconnectAttempts
        self.session = URLSession(configuration: .default)
    }

    // MARK: - URL

    public static func buildURL(host: String, port: Int) -> URL? {
        let trimmed = host.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        return URL(string: "ws://\(trimmed):\(port)/ws")
    }

    // MARK: - Connection

    public func connect(host: String, port: Int) {
        guard let url = Self.buildURL(host: host, port: port) else {
            setDisconnectReason("Invalid host: \(host)")
            setConnectionState(.disconnected)
            return
        }
        setConnectionState(.connecting)
        disconnectReason = nil

        webSocketTask = session.webSocketTask(with: url)
        webSocketTask?.resume()

        setConnectionState(.connected)
        resetReconnectAttempts()
        receiveMessage()
        flushPendingMessages()
    }

    public func disconnect() {
        webSocketTask?.cancel(with: .normalClosure, reason: nil)
        webSocketTask = nil
        setConnectionState(.disconnected)
    }

    // MARK: - Sending

    public func send(_ message: OutboundMessage) throws {
        let data = try JSONEncoder().encode(message)
        guard let text = String(data: data, encoding: .utf8) else {
            throw WebSocketError.encodingFailed
        }

        guard connectionState == .connected, let task = webSocketTask else {
            queueMessage(message)
            return
        }

        task.send(.string(text)) { [weak self] error in
            if let error {
                self?.handleError(error)
            }
        }
    }

    // MARK: - Message Queueing

    public func queueMessage(_ message: OutboundMessage) {
        pendingMessages.append(message)
    }

    public var pendingMessageCount: Int {
        pendingMessages.count
    }

    public func clearPendingMessages() {
        pendingMessages.removeAll()
    }

    // MARK: - Reconnection

    public var hasExceededMaxReconnectAttempts: Bool {
        reconnectAttempts >= maxReconnectAttempts
    }

    public func incrementReconnectAttempts() {
        reconnectAttempts += 1
    }

    public func resetReconnectAttempts() {
        reconnectAttempts = 0
    }

    // MARK: - State

    public func setConnectionState(_ state: ConnectionState) {
        connectionState = state
        onConnectionStateChange?(state)
    }

    public func setDisconnectReason(_ reason: String) {
        disconnectReason = reason
    }

    // MARK: - Internal

    private func receiveMessage() {
        webSocketTask?.receive { [weak self] result in
            guard let self else { return }

            switch result {
            case .success(let message):
                switch message {
                case .string(let text):
                    self.handleIncomingMessage(Data(text.utf8))
                case .data(let data):
                    self.handleIncomingMessage(data)
                @unknown default:
                    break
                }
                // Continue receiving
                self.receiveMessage()

            case .failure(let error):
                self.handleError(error)
            }
        }
    }

    private func handleIncomingMessage(_ data: Data) {
        do {
            let serverMessage = try codec.decodeServerMessage(from: data)
            onServerMessage?(serverMessage)
        } catch {
            // Log but don't crash on decode errors
            print("[WebSocketService] Failed to decode message: \(error)")
        }
    }

    private func handleError(_ error: Error) {
        setDisconnectReason(error.localizedDescription)
        setConnectionState(.disconnected)
    }

    private func flushPendingMessages() {
        let pending = pendingMessages
        pendingMessages.removeAll()
        for message in pending {
            try? send(message)
        }
    }
}

// MARK: - Errors

public enum WebSocketError: Error, Sendable {
    case encodingFailed
    case notConnected
    case connectionFailed(String)
}
