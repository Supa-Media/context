const { withPodfileProperties, withXcodeProject } = require("@expo/config-plugins");

/**
 * Parakeet, the Mac's speech model, in the iPhone app (packages/recordings/ios/Parakeet.swift). Its engine needs
 * iOS 17, so the app does too. The engine's own pod, packages/recordings/phone/FluidAudio.podspec, needs no line here: Expo's
 * autolinking adds every podspec it finds in a native package, and a second line stops `pod install`.
 */

const MINIMUM = "17.0";

// The widgets and the Messages card set their own minimum, which may stay lower.
function raiseMinimum(configurations) {
  for (const item of Object.values(configurations)) {
    const settings = item?.buildSettings;
    if (settings?.IPHONEOS_DEPLOYMENT_TARGET && Number.parseFloat(settings.IPHONEOS_DEPLOYMENT_TARGET) < 16) {
      settings.IPHONEOS_DEPLOYMENT_TARGET = MINIMUM;
    }
  }
}

function withPhoneSpeech(config) {
  config = withPodfileProperties(config, (mod) => {
    mod.modResults["ios.deploymentTarget"] = MINIMUM;
    return mod;
  });
  config = withXcodeProject(config, (mod) => {
    raiseMinimum(mod.modResults.pbxXCBuildConfigurationSection());
    return mod;
  });
  return config;
}

module.exports = withPhoneSpeech;
Object.assign(module.exports, { raiseMinimum, MINIMUM });
