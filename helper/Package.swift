// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "moki-helper",
    platforms: [.macOS("26.0")],
    products: [
        .executable(name: "moki-helper", targets: ["moki-helper"]),
        .library(name: "MokiHelperCore", targets: ["MokiHelperCore"]),
        .library(name: "MokiMessages", targets: ["MokiMessages"]),
        .executable(name: "moki-imessage", targets: ["moki-imessage"]),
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
        .executableTarget(
            name: "moki-imessage",
            dependencies: ["MokiMessages"]
        ),
        .testTarget(
            name: "MokiMessagesTests",
            dependencies: ["MokiMessages"]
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
