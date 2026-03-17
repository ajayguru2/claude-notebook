import SwiftUI
import ClaudeNotebookCore

struct ConnectionView: View {
    @Environment(AppState.self) private var appState
    @State private var showManualEntry = false
    @State private var manualHost = ""
    @State private var manualPort = "9160"

    var body: some View {
        VStack(spacing: 32) {
            // Header
            VStack(spacing: 8) {
                Image(systemName: "app.connected.to.app.below.fill")
                    .font(.system(size: 56))
                    .foregroundStyle(.tint)

                Text("Claude Notebook")
                    .font(.largeTitle.bold())

                Text("Looking for your Mac...")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            .padding(.top, 60)

            // Discovery status
            if appState.connectionState == .connecting {
                connectingView
            } else if appState.discoveredServers.isEmpty {
                searchingView
            } else {
                serverListView
            }

            Spacer()

            // Manual fallback
            VStack(spacing: 12) {
                if let reason = appState.disconnectReason {
                    Label(reason, systemImage: "exclamationmark.triangle")
                        .font(.caption)
                        .foregroundStyle(.red)
                }

                Button {
                    showManualEntry.toggle()
                } label: {
                    Text(showManualEntry ? "Hide manual entry" : "Enter IP manually")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                if showManualEntry {
                    manualEntryView
                }
            }
            .padding(.bottom, 30)
        }
        .padding(.horizontal, 40)
    }

    // MARK: - Searching

    private var searchingView: some View {
        VStack(spacing: 16) {
            ProgressView()
                .controlSize(.large)

            Text("Scanning local network...")
                .font(.subheadline)
                .foregroundStyle(.secondary)

            Text("Make sure the Mac server is running:")
                .font(.caption)
                .foregroundStyle(.tertiary)
            Text("cd mac-server && bun run dev")
                .font(.caption.monospaced())
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
                .background(.fill.tertiary)
                .clipShape(RoundedRectangle(cornerRadius: 8))
        }
    }

    // MARK: - Connecting

    private var connectingView: some View {
        VStack(spacing: 16) {
            ProgressView()
                .controlSize(.large)
            Text("Connecting to \(appState.serverHost)...")
                .font(.subheadline)
                .foregroundStyle(.secondary)
        }
    }

    // MARK: - Server List

    private var serverListView: some View {
        VStack(spacing: 16) {
            Text("Found \(appState.discoveredServers.count) server\(appState.discoveredServers.count == 1 ? "" : "s")")
                .font(.subheadline)
                .foregroundStyle(.secondary)

            ForEach(appState.discoveredServers) { server in
                Button {
                    appState.connectToServer(server)
                } label: {
                    HStack {
                        Image(systemName: "desktopcomputer")
                            .font(.title2)

                        VStack(alignment: .leading, spacing: 2) {
                            Text(server.name)
                                .font(.headline)
                            Text("\(server.host):\(server.port)")
                                .font(.caption.monospaced())
                                .foregroundStyle(.secondary)
                        }

                        Spacer()

                        Image(systemName: "arrow.right.circle.fill")
                            .font(.title3)
                    }
                    .padding()
                    .background(.fill.tertiary)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                }
                .buttonStyle(.plain)
                .frame(maxWidth: 400)
            }
        }
    }

    // MARK: - Manual Entry

    private var manualEntryView: some View {
        VStack(spacing: 12) {
            HStack(spacing: 8) {
                TextField("IP Address", text: $manualHost)
                    .textFieldStyle(.roundedBorder)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                    .frame(maxWidth: 250)

                TextField("Port", text: $manualPort)
                    .textFieldStyle(.roundedBorder)
                    .keyboardType(.numberPad)
                    .frame(width: 80)

                Button("Connect") {
                    if let port = Int(manualPort) {
                        appState.connect(host: manualHost, port: port)
                    }
                }
                .buttonStyle(.borderedProminent)
                .disabled(manualHost.isEmpty)
            }
        }
        .frame(maxWidth: 450)
    }
}
