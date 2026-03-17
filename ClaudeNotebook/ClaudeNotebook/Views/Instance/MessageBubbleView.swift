import SwiftUI
import ClaudeNotebookCore

struct MessageBubbleView: View {
    let message: ChatMessage

    var body: some View {
        HStack {
            if message.role == .user {
                Spacer(minLength: 60)
            }

            VStack(alignment: message.role == .user ? .trailing : .leading, spacing: 4) {
                // Role label
                HStack(spacing: 4) {
                    if message.role == .tool {
                        Image(systemName: "wrench.fill")
                            .font(.caption2)
                    }
                    Text(roleLabel)
                        .font(.caption2.bold())
                        .foregroundStyle(roleColor)
                }

                // Content
                if message.role == .tool {
                    toolUseView
                } else {
                    textContentView
                }
            }

            if message.role != .user {
                Spacer(minLength: 60)
            }
        }
    }

    private var textContentView: some View {
        Text(message.content)
            .font(.body)
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(bubbleBackground)
            .clipShape(RoundedRectangle(cornerRadius: 12))
            .textSelection(.enabled)
    }

    private var toolUseView: some View {
        HStack(spacing: 6) {
            Image(systemName: toolIcon)
                .font(.caption)
                .foregroundStyle(.orange)

            Text(message.toolName ?? "Tool")
                .font(.caption.monospaced().bold())

            Text(message.content)
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(.orange.opacity(0.1))
        .clipShape(RoundedRectangle(cornerRadius: 8))
    }

    private var bubbleBackground: Color {
        switch message.role {
        case .user: .blue.opacity(0.15)
        case .assistant: .secondary.opacity(0.1)
        case .tool: .orange.opacity(0.1)
        }
    }

    private var roleLabel: String {
        switch message.role {
        case .user: "You"
        case .assistant: "Claude"
        case .tool: "Tool"
        }
    }

    private var roleColor: Color {
        switch message.role {
        case .user: .blue
        case .assistant: .primary
        case .tool: .orange
        }
    }

    private var toolIcon: String {
        switch message.toolName {
        case "Edit": "pencil"
        case "Write": "doc.badge.plus"
        case "Read": "doc.text"
        case "Bash": "terminal"
        case "Glob": "magnifyingglass"
        case "Grep": "text.magnifyingglass"
        default: "wrench"
        }
    }
}
