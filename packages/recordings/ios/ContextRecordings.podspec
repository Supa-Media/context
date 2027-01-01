require "json"

package = JSON.parse(File.read(File.join(__dir__, "..", "package.json")))

Pod::Spec.new do |s|
  s.name           = "ContextRecordings"
  s.version        = package["version"]
  s.summary        = "Context local recording and speech"
  s.description    = "Apple speech and recording recovery for the Context recording SDK."
  s.license        = "AGPL-3.0-only"
  s.author         = "Supa Media"
  s.homepage       = "https://context.lc"
  s.platforms      = { :ios => "17.0" }
  s.source         = { :git => "https://github.com/Supa-Media/context.git" }
  s.static_framework = true
  s.dependency "ExpoModulesCore"
  s.dependency "FluidAudio"
  s.frameworks     = "Speech", "AVFoundation"
  s.source_files   = "**/*.{h,m,mm,swift}"
end
