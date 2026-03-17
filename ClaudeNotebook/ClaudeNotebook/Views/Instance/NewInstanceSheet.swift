import SwiftUI
import ClaudeNotebookCore

struct NewInstanceSheet: View {
    @Environment(AppState.self) private var appState
    @Environment(\.dismiss) private var dismiss
    @State private var showBrowser = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {

                    // Suggested repos section
                    if !appState.suggestedRepos.isEmpty {
                        repoSection
                    }

                    // Browse section
                    if showBrowser {
                        browserSection
                    }

                    // Actions
                    if !showBrowser {
                        Button {
                            showBrowser = true
                            appState.browseDirectory(path: NSHomeDirectory())
                        } label: {
                            Label("Browse other folders", systemImage: "folder")
                        }
                        .padding(.horizontal)
                    }
                }
                .padding(.vertical)
            }
            .navigationTitle("Open Project")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
        .presentationDetents([.large])
    }

    // MARK: - Repos

    private var repoSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Your Projects")
                .font(.headline)
                .padding(.horizontal)

            LazyVStack(spacing: 2) {
                ForEach(appState.suggestedRepos) { repo in
                    Button {
                        appState.launchInstance(cwd: repo.path)
                        dismiss()
                    } label: {
                        HStack(spacing: 12) {
                            Image(systemName: repo.hasClaudeMd ? "sparkle.magnifyingglass" : "folder.fill")
                                .font(.title3)
                                .foregroundStyle(repo.hasClaudeMd ? .purple : .blue)
                                .frame(width: 32)

                            VStack(alignment: .leading, spacing: 2) {
                                Text(repo.name)
                                    .font(.body.bold())
                                    .foregroundStyle(.primary)

                                Text(repo.path)
                                    .font(.caption.monospaced())
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                            }

                            Spacer()

                            if repo.hasClaudeMd {
                                Text("CLAUDE.md")
                                    .font(.caption2.bold())
                                    .padding(.horizontal, 6)
                                    .padding(.vertical, 2)
                                    .background(.purple.opacity(0.15))
                                    .foregroundStyle(.purple)
                                    .clipShape(Capsule())
                            }

                            Image(systemName: "arrow.right.circle.fill")
                                .foregroundStyle(.secondary)
                        }
                        .padding(.horizontal)
                        .padding(.vertical, 10)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    // MARK: - Browser

    private var browserSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            // Current path breadcrumb
            HStack {
                Button {
                    // Go up one level
                    let parent = (appState.currentDirectoryPath as NSString).deletingLastPathComponent
                    appState.browseDirectory(path: parent)
                } label: {
                    Image(systemName: "chevron.left")
                }
                .disabled(appState.currentDirectoryPath == "/")

                Text(appState.currentDirectoryPath)
                    .font(.caption.monospaced())
                    .foregroundStyle(.secondary)
                    .lineLimit(1)

                Spacer()
            }
            .padding(.horizontal)

            if appState.directoryEntries.isEmpty {
                Text("No subdirectories")
                    .font(.subheadline)
                    .foregroundStyle(.tertiary)
                    .padding(.horizontal)
            } else {
                LazyVStack(spacing: 2) {
                    ForEach(appState.directoryEntries) { entry in
                        Button {
                            if entry.isGitRepo {
                                appState.launchInstance(cwd: entry.path)
                                dismiss()
                            } else {
                                appState.browseDirectory(path: entry.path)
                            }
                        } label: {
                            HStack(spacing: 12) {
                                Image(systemName: entry.isGitRepo ? "hammer.fill" : "folder")
                                    .foregroundStyle(entry.isGitRepo ? .green : .secondary)
                                    .frame(width: 24)

                                Text(entry.name)
                                    .font(.body)
                                    .foregroundStyle(.primary)

                                Spacer()

                                if entry.isGitRepo {
                                    Text("git repo")
                                        .font(.caption2)
                                        .foregroundStyle(.green)
                                }

                                if let count = entry.childCount {
                                    Text("\(count)")
                                        .font(.caption2)
                                        .foregroundStyle(.secondary)
                                }

                                Image(systemName: entry.isGitRepo ? "play.circle.fill" : "chevron.right")
                                    .foregroundStyle(entry.isGitRepo ? Color.green : Color.secondary)
                            }
                            .padding(.horizontal)
                            .padding(.vertical, 8)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
    }
}
