# The speech engine the Mac uses (packages/recordings/mac/Package.swift pins the same commit), for the iPhone app. CocoaPods' own
# index stops at 0.7.8, and upstream's spec always builds its voices and speaker separation: this one leaves both out,
# as the Mac's empty `traits` does. It lives outside the recordings package because Expo
# links every podspec it finds in one as local sources, and these are fetched.
Pod::Spec.new do |s|
  s.name                  = "FluidAudio"
  s.version               = "0.18.8"
  s.summary               = "Parakeet speech recognition with Core ML"
  s.homepage              = "https://github.com/FluidInference/FluidAudio"
  s.license               = { :type => "Apache-2.0", :file => "LICENSE" }
  s.author                = "FluidInference"
  s.source                = { :git => "https://github.com/FluidInference/FluidAudio.git",
                              :commit => "7e73ea3099706a21cf06e478c4440d1e9cdd0830" }
  s.ios.deployment_target = "17.0"
  s.swift_versions        = ["6.0"]
  s.static_framework      = true
  s.frameworks            = "CoreML", "AVFoundation", "Accelerate", "UIKit"
  s.source_files          = "Sources/FluidAudio/**/*.swift",
                            "Sources/FastClusterWrapper/**/*.{cpp,h,hpp}",
                            "Sources/MachTaskSelfWrapper/**/*.{c,h}"
  s.public_header_files   = "Sources/FastClusterWrapper/include/FastClusterWrapper.h",
                            "Sources/MachTaskSelfWrapper/include/MachTaskSelf.h"
  s.pod_target_xcconfig   = { "DEFINES_MODULE" => "YES", "CLANG_CXX_LANGUAGE_STANDARD" => "c++17",
                              "OTHER_SWIFT_FLAGS" => "$(inherited) -package-name FluidAudio" }
end
