"""Generate a standalone, dependency-free Xcode project outside the checkout."""
from pathlib import Path
import plistlib
import shutil
import sys

here = Path(__file__).resolve().parent
widgets, root = map(Path, sys.argv[1:])
project = root / 'Evidence.xcodeproj'
schemes = project / 'xcshareddata/xcschemes'
schemes.mkdir(parents=True)
original = (widgets/'ContextMeetingLiveActivity.swift').read_text()
field = 'let context: ActivityViewContext<ContextMeetingActivityAttributes>'
if original.count(field) != 2:
    raise RuntimeError("Widget inputs changed, review the fixture adapter")
(root/'Evidence.swift').write_text(original.replace(field, 'let context: FixtureContext') +
                                   '\n' + (here/'Fixture.swift').read_text())
shutil.copy(widgets/'MeetingActivityAttributes.swift', root)
shutil.copy(here/'Checks.swift', root)

objects = {}
def obj(isa, **data):
    key = f'{len(objects)+1:024X}'
    objects[key] = dict(isa=isa, **data)
    return key

def configs(**settings):
    debug = obj('XCBuildConfiguration', name='Debug', buildSettings=settings)
    return obj('XCConfigurationList', buildConfigurations=[debug],
               defaultConfigurationIsVisible='0', defaultConfigurationName='Debug')

sources = []
products = []
def target(name, files, test=False):
    builds = []
    for path in files:
        ref = obj('PBXFileReference', lastKnownFileType='sourcecode.swift',
                  path=path, sourceTree='<group>')
        sources.append(ref)
        builds.append(obj('PBXBuildFile', fileRef=ref))
    phase = obj('PBXSourcesBuildPhase', buildActionMask='2147483647', files=builds,
                runOnlyForDeploymentPostprocessing='0')
    suffix = '.xctest' if test else '.app'
    product = obj('PBXFileReference', explicitFileType='wrapper.cfbundle' if test else 'wrapper.application',
                  path=name+suffix, sourceTree='BUILT_PRODUCTS_DIR', includeInIndex='0')
    products.append(product)
    settings = dict(PRODUCT_BUNDLE_IDENTIFIER='example.synthetic.'+name,
                    GENERATE_INFOPLIST_FILE='YES', PRODUCT_NAME=name,
                    MARKETING_VERSION='1.0', CURRENT_PROJECT_VERSION='1')
    if test:
        settings.update(TEST_TARGET_NAME='Evidence')
    else:
        settings.update(INFOPLIST_KEY_UILaunchScreen_Generation='YES',
                        INFOPLIST_KEY_UIApplicationSceneManifest_Generation='YES')
    return obj('PBXNativeTarget', name=name, productName=name, productReference=product,
               productType='com.apple.product-type.'+('bundle.ui-testing' if test else 'application'),
               buildPhases=[phase], buildRules=[], dependencies=[],
               buildConfigurationList=configs(**settings))

app = target('Evidence', ['Evidence.swift','MeetingActivityAttributes.swift'])
checks = target('Checks', ['Checks.swift'], True)
group = obj('PBXGroup', name='Products', children=products, sourceTree='<group>')
main = obj('PBXGroup', children=sources+[group], sourceTree='<group>')
config = configs(SDKROOT='iphonesimulator', IPHONEOS_DEPLOYMENT_TARGET='17.0',
                 SWIFT_VERSION='5.0', TARGETED_DEVICE_FAMILY='1',
                 SWIFT_OPTIMIZATION_LEVEL='-Onone', CLANG_ENABLE_MODULES='YES',
                 SUPPORTED_PLATFORMS='iphonesimulator', ENABLE_TESTABILITY='YES')
proj = obj('PBXProject', mainGroup=main, productRefGroup=group, targets=[app,checks],
           buildConfigurationList=config, compatibilityVersion='Xcode 14.0',
           developmentRegion='en', knownRegions=['en','Base'], projectDirPath='', projectRoot='',
           attributes={'TargetAttributes':{checks:{'TestTargetID':app}}})
proxy = obj('PBXContainerItemProxy', containerPortal=proj, proxyType='1',
            remoteGlobalIDString=app, remoteInfo='Evidence')
objects[checks]['dependencies'].append(obj('PBXTargetDependency', target=app, targetProxy=proxy))
(project/'project.pbxproj').write_bytes(plistlib.dumps(dict(archiveVersion='1', classes={},
           objectVersion='56', objects=objects, rootObject=proj)))

def ref(key, name, suffix):
    return f'<BuildableReference BuildableIdentifier="primary" BlueprintIdentifier="{key}" BuildableName="{name}.{suffix}" BlueprintName="{name}" ReferencedContainer="container:Evidence.xcodeproj"/>'
a, t = ref(app, 'Evidence', 'app'), ref(checks, 'Checks', 'xctest')
(schemes/'Evidence.xcscheme').write_text(f'''<?xml version="1.0" encoding="UTF-8"?>
<Scheme version="1.7">
  <BuildAction parallelizeBuildables="YES" buildImplicitDependencies="YES">
    <BuildActionEntries>
      <BuildActionEntry buildForTesting="YES" buildForRunning="YES" buildForProfiling="NO" buildForArchiving="NO" buildForAnalyzing="YES">{a}</BuildActionEntry>
      <BuildActionEntry buildForTesting="YES" buildForRunning="NO" buildForProfiling="NO" buildForArchiving="NO" buildForAnalyzing="NO">{t}</BuildActionEntry>
    </BuildActionEntries>
  </BuildAction>
  <TestAction buildConfiguration="Debug" selectedDebuggerIdentifier="Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier="Xcode.DebuggerFoundation.Launcher.LLDB" shouldUseLaunchSchemeArgsEnv="YES">
    <Testables><TestableReference skipped="NO">{t}</TestableReference></Testables>
    <MacroExpansion>{a}</MacroExpansion>
  </TestAction>
  <LaunchAction buildConfiguration="Debug" selectedDebuggerIdentifier="Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier="Xcode.DebuggerFoundation.Launcher.LLDB">
    <BuildableProductRunnable runnableDebuggingMode="0">{a}</BuildableProductRunnable>
  </LaunchAction>
</Scheme>
''')
