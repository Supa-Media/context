const fs = require("node:fs");
const path = require("node:path");
const { withDangerousMod, withPodfileProperties, withXcodeProject } = require("@expo/config-plugins");

/**
 * Parakeet, the Mac's speech model, in the iPhone app (packages/recordings/ios/Parakeet.swift). Its engine needs
 * iOS 17, so the app does too. CocoaPods' index has no current release of it, so the Podfile names our own spec.
 */

const MINIMUM = "17.0";
const ANCHOR = "  use_expo_modules!\n";
const LINE = "  pod 'FluidAudio', :podspec => '../../../packages/recordings/phone/FluidAudio.podspec'\n";

function addPod(podfile) {
  if (podfile.includes(LINE)) return podfile;
  if (podfile.split(ANCHOR).length !== 2) throw new Error("with-phone-speech: the Podfile has no single use_expo_modules! line");
  return podfile.replace(ANCHOR, ANCHOR + LINE);
}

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
  return withDangerousMod(config, ["ios", (mod) => {
    const file = path.join(mod.modRequest.platformProjectRoot, "Podfile");
    fs.writeFileSync(file, addPod(fs.readFileSync(file, "utf8")));
    return mod;
  }]);
}

module.exports = withPhoneSpeech;
Object.assign(module.exports, { addPod, raiseMinimum, MINIMUM });
