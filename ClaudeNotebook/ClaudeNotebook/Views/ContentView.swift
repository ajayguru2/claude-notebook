import SwiftUI
import ClaudeNotebookCore

struct ContentView: View {
    @Environment(AppState.self) private var appState

    var body: some View {
        Group {
            if appState.isConnected {
                MainView()
            } else {
                ConnectionView()
            }
        }
    }
}

// MARK: - Main View (Connected State)

struct MainView: View {
    @Environment(AppState.self) private var appState
    @State private var showNewInstanceSheet = false

    var body: some View {
        NavigationSplitView {
            // Sidebar: Instance list
            instanceSidebar
        } detail: {
            // Detail: Active instance conversation
            if let instance = appState.activeInstance {
                InstanceDetailView(instance: instance)
                    .id(instance.instanceId)
            } else {
                emptyState
            }
        }
        .sheet(isPresented: $showNewInstanceSheet) {
            NewInstanceSheet()
        }
    }

    private var instanceSidebar: some View {
        List(selection: Binding(
            get: { appState.activeInstanceId },
            set: { id in
                if let id { appState.selectInstance(id) }
            }
        )) {
            Section("Instances") {
                ForEach(appState.instances) { instance in
                    InstanceRowView(instance: instance)
                        .tag(instance.instanceId)
                        .swipeActions(edge: .trailing) {
                            Button(role: .destructive) {
                                appState.killInstance(instance.instanceId)
                            } label: {
                                Label("Kill", systemImage: "xmark.circle")
                            }
                        }
                }
            }
        }
        .navigationTitle("Claude Notebook")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button {
                    showNewInstanceSheet = true
                } label: {
                    Image(systemName: "plus")
                }
            }
            ToolbarItem(placement: .status) {
                connectionIndicator
            }
        }
    }

    private var connectionIndicator: some View {
        HStack(spacing: 4) {
            Circle()
                .fill(.green)
                .frame(width: 8, height: 8)
            Text("Connected")
                .font(.caption2)
                .foregroundStyle(.secondary)
        }
    }

    private var emptyState: some View {
        VStack(spacing: 16) {
            Image(systemName: "bubble.left.and.text.bubble.right")
                .font(.system(size: 48))
                .foregroundStyle(.tertiary)
            Text("No Instance Selected")
                .font(.title2)
            Text("Tap + to launch a new Claude Code instance,\nor select one from the sidebar.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            Button {
                showNewInstanceSheet = true
            } label: {
                Label("New Instance", systemImage: "plus")
            }
            .buttonStyle(.borderedProminent)
        }
        .padding()
    }
}
