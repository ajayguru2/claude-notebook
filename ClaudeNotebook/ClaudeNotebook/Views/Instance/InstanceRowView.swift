import SwiftUI
import ClaudeNotebookCore

struct InstanceRowView: View {
    let instance: ClaudeInstanceModel

    var body: some View {
        HStack(spacing: 10) {
            // Status indicator
            statusIndicator

            VStack(alignment: .leading, spacing: 2) {
                Text(instance.displayName)
                    .font(.subheadline.bold())

                Text(instance.cwd)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)

                Text(instance.compactStatusText)
                    .font(.caption2.weight(.medium))
                    .foregroundStyle(statusColor)
            }

            Spacer()

            // Message count + cost
            VStack(alignment: .trailing, spacing: 2) {
                Text("\(instance.messages.count) msgs")
                    .font(.caption2)
                    .foregroundStyle(.secondary)

                if instance.totalCostUsd > 0 {
                    Text("$\(instance.totalCostUsd, specifier: "%.4f")")
                        .font(.caption2.monospaced())
                        .foregroundStyle(.secondary)
                }
            }
        }
        .padding(.vertical, 4)
    }

    @ViewBuilder
    private var statusIndicator: some View {
        if instance.showsLiveActivity {
            ProgressView()
                .controlSize(.small)
                .frame(width: 12, height: 12)
        } else {
            Circle()
                .fill(statusColor)
                .frame(width: 10, height: 10)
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
