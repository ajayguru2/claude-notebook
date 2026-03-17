import SwiftUI
import ClaudeNotebookCore

/// Root application state — manages connection, instances, and message routing.
@Observable
@MainActor
final class AppState {

    // MARK: - Connection

    private(set) var connectionState: ConnectionState = .disconnected
    private(set) var serverHost: String = ""
    private(set) var serverPort: Int = 9160
    private(set) var disconnectReason: String?

    // MARK: - Instances

    private(set) var instances: [ClaudeInstanceModel] = []
    private(set) var activeInstanceId: String?

    // MARK: - Discovery

    private(set) var discoveredServers: [DiscoveredServer] = []
    private(set) var isSearching = false

    // MARK: - Directory Browsing

    private(set) var suggestedRepos: [SuggestedRepo] = []
    private(set) var currentDirectoryPath: String = ""
    private(set) var directoryEntries: [DirectoryEntry] = []

    // MARK: - Services

    private let webSocket = WebSocketService()
    private let discovery = ServerDiscoveryService()
    private let codec = MessageCodec()

    // MARK: - Computed

    var isConnected: Bool { connectionState == .connected }

    var activeInstance: ClaudeInstanceModel? {
        instances.first { $0.instanceId == activeInstanceId }
    }

    // MARK: - Init

    init() {
        setupWebSocketHandlers()
        setupDiscovery()
        startDiscovery()
    }

    // MARK: - Connection

    func connect(host: String, port: Int) {
        serverHost = host
        serverPort = port
        connectionState = .connecting
        webSocket.connect(host: host, port: port)
    }

    func disconnect() {
        webSocket.disconnect()
        connectionState = .disconnected
    }

    // MARK: - Instance Management

    func launchInstance(cwd: String) {
        let requestId = UUID().uuidString
        let payload = LaunchInstancePayload(cwd: cwd)
        let message = OutboundMessage.launchInstance(payload: payload, requestId: requestId)
        try? webSocket.send(message)
    }

    func browseDirectory(path: String) {
        let requestId = UUID().uuidString
        let message = OutboundMessage.browseDirectory(path: path, requestId: requestId)
        try? webSocket.send(message)
    }

    func killInstance(_ instanceId: String) {
        let requestId = UUID().uuidString
        let payload = KillInstancePayload(instanceId: instanceId)
        let message = OutboundMessage.killInstance(payload: payload, requestId: requestId)
        try? webSocket.send(message)
    }

    func sendPrompt(instanceId: String, content: String) {
        guard let instance = instances.first(where: { $0.instanceId == instanceId }) else { return }

        let requestId = UUID().uuidString
        let turnId = UUID().uuidString
        let payload = SendPromptPayload(instanceId: instanceId, turnId: turnId, content: content)
        let message = OutboundMessage.sendPrompt(payload: payload, requestId: requestId)

        // Add user message locally immediately
        instance.appendUserMessage(turnId: turnId, content: content)
        try? webSocket.send(message)
    }

    func selectInstance(_ instanceId: String) {
        activeInstanceId = instanceId
    }

    // MARK: - Discovery

    private func setupDiscovery() {
        discovery.onServersChanged = { [weak self] servers in
            Task { @MainActor in
                guard let self else { return }
                self.discoveredServers = servers

                // Auto-connect to the first server found if not already connected
                if self.connectionState == .disconnected,
                   let server = servers.first {
                    self.connect(host: server.host, port: server.port)
                }
            }
        }
    }

    func startDiscovery() {
        isSearching = true
        discovery.startBrowsing()
    }

    func stopDiscovery() {
        isSearching = false
        discovery.stopBrowsing()
    }

    func connectToServer(_ server: DiscoveredServer) {
        connect(host: server.host, port: server.port)
    }

    // MARK: - WebSocket Handlers

    private func setupWebSocketHandlers() {
        webSocket.onConnectionStateChange = { [weak self] state in
            Task { @MainActor in
                self?.connectionState = state
            }
        }

        webSocket.onServerMessage = { [weak self] message in
            Task { @MainActor in
                self?.handleServerMessage(message)
            }
        }
    }

    private func handleServerMessage(_ message: ServerMessage) {
        switch message {
        case .instanceLaunched(let payload):
            let instance = ClaudeInstanceModel(
                instanceId: payload.instanceId,
                sessionId: payload.sessionId,
                cwd: payload.cwd
            )
            if let state = InstanceState(rawValue: payload.state) {
                instance.updateState(state)
            }
            instances.append(instance)
            activeInstanceId = payload.instanceId

        case .instanceKilled(let payload):
            instances.removeAll { $0.instanceId == payload.instanceId }
            if activeInstanceId == payload.instanceId {
                activeInstanceId = instances.first?.instanceId
            }

        case .instanceStatus(let payload):
            if let instance = instances.first(where: { $0.instanceId == payload.instanceId }) {
                if let state = InstanceState(rawValue: payload.state) {
                    instance.syncStatus(
                        state: state,
                        currentTurnId: payload.currentTurnId,
                        totalCostUsd: payload.totalCostUsd
                    )
                }
            }

        case .streamDelta(let payload):
            if let instance = instances.first(where: { $0.instanceId == payload.instanceId }) {
                instance.appendStreamDelta(turnId: payload.turnId, text: payload.delta)
            }

        case .streamToolUse(let payload):
            if let instance = instances.first(where: { $0.instanceId == payload.instanceId }) {
                instance.appendToolUse(
                    turnId: payload.turnId,
                    toolName: payload.toolName,
                    toolInput: payload.toolInput.mapValues { $0.value }
                )
            }

        case .turnComplete(let payload):
            if let instance = instances.first(where: { $0.instanceId == payload.instanceId }) {
                instance.finishCurrentTurn(cost: payload.costUsd)
            }

        case .directoryListing(let payload):
            currentDirectoryPath = payload.path
            directoryEntries = payload.entries

        case .suggestedRepos(let payload):
            suggestedRepos = payload.repos

        case .error(let payload):
            disconnectReason = payload.message
            if let id = payload.instanceId,
               let instance = instances.first(where: { $0.instanceId == id }) {
                instance.updateState(.error)
            }

        case .unknown:
            break
        }
    }
}
