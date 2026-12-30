// swift-tools-version: 6.2
import PackageDescription

let package = Package(
  name: "ContextASR",
  platforms: [.macOS(.v14)],
  products: [.library(name: "ContextASR", type: .dynamic, targets: ["ContextASR"])],
  dependencies: [
    .package(url: "https://github.com/FluidInference/FluidAudio.git",
             revision: "7e73ea3099706a21cf06e478c4440d1e9cdd0830", traits: [])
  ],
  targets: [.target(name: "ContextASR", dependencies: [
    .product(name: "FluidAudio", package: "FluidAudio")
  ])],
  swiftLanguageModes: [.v5]
)
