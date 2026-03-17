// swift-tools-version: 5.10
import PackageDescription

let package = Package(
    name: "ClaudeNotebookCore",
    platforms: [
        .iOS(.v17),
        .macOS(.v14),
    ],
    products: [
        .library(
            name: "ClaudeNotebookCore",
            targets: ["ClaudeNotebookCore"]
        ),
    ],
    targets: [
        .target(
            name: "ClaudeNotebookCore",
            swiftSettings: [
                .enableExperimentalFeature("StrictConcurrency"),
            ]
        ),
        .testTarget(
            name: "ClaudeNotebookCoreTests",
            dependencies: ["ClaudeNotebookCore"]
        ),
    ]
)
