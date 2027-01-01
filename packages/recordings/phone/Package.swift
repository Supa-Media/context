// swift-tools-version: 6.2
import PackageDescription

// Runs the phone's own Parakeet code in an iPhone simulator (.github/workflows/phone-speech.yml).
// Sources/Parakeet/Parakeet.swift is a link to ../ios/Parakeet.swift, the file the app builds.
let package = Package(
  name: "Parakeet",
  platforms: [.iOS(.v17)],
  products: [.library(name: "Parakeet", targets: ["Parakeet"])],
  dependencies: [
    .package(url: "https://github.com/FluidInference/FluidAudio.git",
             revision: "7e73ea3099706a21cf06e478c4440d1e9cdd0830", traits: [])
  ],
  targets: [
    .target(name: "Parakeet", dependencies: [.product(name: "FluidAudio", package: "FluidAudio")]),
    .testTarget(name: "ParakeetTests", dependencies: ["Parakeet"]),
  ],
  swiftLanguageModes: [.v5]
)
