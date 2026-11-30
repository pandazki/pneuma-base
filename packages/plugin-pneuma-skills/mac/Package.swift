// swift-tools-version: 6.0
import PackageDescription

// The plugin's preview for the Pneuma Base desktop panel, as a library `build.sh` makes into SkillsDesk.bundle.
let package = Package(
  name: "SkillsDesk",
  platforms: [.macOS("26.0")],
  products: [.library(name: "SkillsDesk", type: .dynamic, targets: ["SkillsDesk"])],
  targets: [.target(name: "SkillsDesk", path: "Sources/SkillsDesk")]
)
