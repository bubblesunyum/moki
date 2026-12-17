// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "moki-helper",
    platforms: [.macOS("26.0")],
    products: [
        .executable(name: "moki-helper", targets: ["moki-helper"]),
        .library(name: "MokiHelperCore", targets: ["MokiHelperCore"]),
        .library(name: "MokiMessages", targets: ["MokiMessages"]),
        .library(name: "MokiMessagesMCP", targets: ["MokiMessagesMCP"]),
        .executable(name: "moki-imessage", targets: ["moki-imessage"]),
        .executable(name: "moki-messages-agent", targets: ["moki-messages-agent"]),
    ],
    dependencies: [
        .package(path: "../../psymail-mini"),
    ],
    targets: [
        .target(
            name: "MokiHelperCore",
            dependencies: [.product(name: "PsymailKit", package: "psymail-mini")]
        ),
        .executableTarget(
            name: "moki-helper",
            dependencies: ["MokiHelperCore"]
        ),
        // Read-only iMessage access. No dependencies on purpose: nothing in
        // this target or its CLI can reach the network.
        .target(
            name: "MokiMessages",
            linkerSettings: [.linkedLibrary("sqlite3")]
        ),
        // The MCP server over stdio (`moki-imessage mcp`) and the image
        // conversion `save --jpeg` shares with it. Depends on MokiMessages
        // only — no package dependencies, no networking.
        .target(
            name: "MokiMessagesMCP",
            dependencies: ["MokiMessages"],
            linkerSettings: [
                .linkedFramework("ImageIO"),
                .linkedFramework("PDFKit"),
                .linkedFramework("UniformTypeIdentifiers"),
            ]
        ),
        .executableTarget(
            name: "moki-imessage",
            dependencies: ["MokiMessages", "MokiMessagesMCP"]
        ),
        // The only process that ever holds Full Disk Access: launchd starts it
        // on demand from its socket; it answers read-only queries and exits.
        .executableTarget(
            name: "moki-messages-agent",
            dependencies: ["MokiMessages"],
            linkerSettings: [.linkedFramework("Security")]
        ),
        .testTarget(
            name: "MokiMessagesTests",
            dependencies: [
                "MokiMessages",
                // The MCP tests live here (not a separate target) so they
                // reuse the Fixtures helpers the attachment tests built.
                "MokiMessagesMCP",
            ],
            linkerSettings: [
                .linkedFramework("PDFKit"),
                .linkedFramework("ImageIO"),
            ]
        ),
        .testTarget(
            name: "MokiHelperCoreTests",
            dependencies: [
                "MokiHelperCore",
                .product(name: "PsymailKit", package: "psymail-mini"),
            ]
        ),
    ]
)
