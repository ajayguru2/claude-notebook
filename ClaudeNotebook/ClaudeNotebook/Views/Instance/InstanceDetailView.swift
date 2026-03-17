import SwiftUI
import ClaudeNotebookCore

struct InstanceDetailView: View {
    let instance: ClaudeInstanceModel
    @Environment(AppState.self) private var appState
    @State private var inputText = ""
    @FocusState private var isInputFocused: Bool

    var body: some View {
        VStack(spacing: 0) {
            // Header
            instanceHeader

            Divider()

            // Messages
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 12) {
                        if instance.messages.isEmpty {
                            emptyStateCard
                        } else {
                            ForEach(Array(instance.messages.enumerated()), id: \.element.id) { _, message in
                                MessageBubbleView(message: message)
                            }
                        }

                        if instance.showsLiveActivity {
                            liveActivityCard
                        }

                        // Anchor for auto-scroll
                        Color.clear
                            .frame(height: 1)
                            .id("bottom")
                    }
                    .padding()
                }
                .onChange(of: instance.activityVersion) {
                    if instance.isStreamingResponse {
                        proxy.scrollTo("bottom", anchor: .bottom)
                    } else {
                        withAnimation(.easeOut(duration: 0.18)) {
                            proxy.scrollTo("bottom", anchor: .bottom)
                        }
                    }
                }
            }

            Divider()

            // Input
            inputBar
        }
        .navigationTitle(instance.cwd)
        .navigationBarTitleDisplayMode(.inline)
    }

    // MARK: - Header

    private var instanceHeader: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                headerStatusIndicator

                VStack(alignment: .leading, spacing: 2) {
                    Text(instance.activityTitle)
                        .font(.caption.weight(.semibold))

                    Text(instance.activitySubtitle)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }

                Spacer()

                if instance.totalCostUsd > 0 {
                    Text("$\(instance.totalCostUsd, specifier: "%.4f")")
                        .font(.caption.monospaced())
                        .foregroundStyle(.secondary)
                }

                Button(role: .destructive) {
                    appState.killInstance(instance.instanceId)
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .foregroundStyle(.secondary)
                }
            }
        }
        .padding(.horizontal)
        .padding(.vertical, 8)
        .background(.bar)
    }

    // MARK: - Input

    private var inputBar: some View {
        HStack(spacing: 8) {
            TextField(inputPlaceholder, text: $inputText, axis: .vertical)
                .textFieldStyle(.roundedBorder)
                .lineLimit(1...5)
                .focused($isInputFocused)
                .submitLabel(.send)
                .onSubmit {
                    send()
                }

            Button {
                send()
            } label: {
                Image(systemName: "arrow.up.circle.fill")
                    .font(.title2)
            }
            .disabled(trimmedInputText.isEmpty || !instance.canSendPrompt)
        }
        .padding()
        .background(.bar)
        .onAppear {
            isInputFocused = instance.canSendPrompt
        }
    }

    // MARK: - Thinking

    private var emptyStateCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label(instance.activityTitle, systemImage: emptyStateSymbol)
                .font(.headline)

            Text(instance.activitySubtitle)
                .font(.subheadline)
                .foregroundStyle(.secondary)

            if instance.state == .ready {
                Text("Tip: send a short prompt like \"Summarize this repo\" to confirm everything is live.")
                    .font(.caption)
                    .foregroundStyle(.tertiary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .background(.fill.tertiary)
        .clipShape(RoundedRectangle(cornerRadius: 16))
    }

    private var liveActivityCard: some View {
        HStack(alignment: .top, spacing: 10) {
            if instance.isStreamingResponse {
                Image(systemName: "waveform")
                    .font(.title3)
                    .foregroundStyle(statusColor)
                    .symbolEffect(.pulse, options: .repeating)
            } else {
                ProgressView()
                    .controlSize(.small)
                    .padding(.top, 2)
            }

            VStack(alignment: .leading, spacing: 4) {
                Text(instance.activityTitle)
                    .font(.subheadline.weight(.semibold))

                Text(instance.activitySubtitle)
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            Spacer()
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .background(.fill.tertiary)
        .clipShape(RoundedRectangle(cornerRadius: 14))
    }

    // MARK: - Actions

    private func send() {
        guard instance.canSendPrompt else { return }
        let text = trimmedInputText
        guard !text.isEmpty else { return }

        inputText = ""
        appState.sendPrompt(instanceId: instance.instanceId, content: text)
        isInputFocused = true
    }

    private var trimmedInputText: String {
        inputText.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var inputPlaceholder: String {
        switch instance.state {
        case .starting:
            return "Claude is finishing setup..."
        case .ready:
            return instance.messages.isEmpty ? "Ask Claude about this project..." : "Send your next message..."
        case .busy:
            return "Claude is replying. Your draft will stay here."
        case .dead:
            return "Start a new instance to continue."
        case .error:
            return "Check the Mac server, then restart this instance."
        }
    }

    @ViewBuilder
    private var headerStatusIndicator: some View {
        if instance.showsLiveActivity {
            ProgressView()
                .controlSize(.small)
        } else {
            Circle()
                .fill(statusColor)
                .frame(width: 10, height: 10)
        }
    }

    private var emptyStateSymbol: String {
        switch instance.state {
        case .starting: "bolt.horizontal.circle"
        case .ready: "checkmark.circle"
        case .busy: instance.isStreamingResponse ? "waveform" : "brain"
        case .dead: "stop.circle"
        case .error: "exclamationmark.triangle"
        }
    }

    private var statusColor: Color {
        switch instance.state {
        case .starting: .orange
        case .ready: .green
        case .busy: .yellow
        case .dead: .gray
        case .error: .red
        }
    }
}
