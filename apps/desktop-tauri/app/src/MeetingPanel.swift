import AppKit
import AVFoundation
import CoreAudio
import WebKit

// A local hint only. No input is opened and no window or browser contents
// are requested. Require both directions of audio from a calling process.
private func usingCallAudio() -> Bool {
    guard #available(macOS 14.2, *) else { return false }
    let system = AudioObjectID(kAudioObjectSystemObject)
    func address(_ selector: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress(mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal,
                                   mElement: kAudioObjectPropertyElementMain)
    }
    func number(_ process: AudioObjectID, _ selector: AudioObjectPropertySelector) -> UInt32 {
        var property = address(selector)
        var value: UInt32 = 0, size: UInt32 = 4
        guard AudioObjectGetPropertyData(process, &property, 0, nil, &size, &value) == noErr else { return 0 }
        return value
    }
    var list = address(kAudioHardwarePropertyProcessObjectList)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(system, &list, 0, nil, &size) == noErr, size > 0 else { return false }
    var processes = [AudioObjectID](repeating: 0, count: Int(size) / 4)
    guard AudioObjectGetPropertyData(system, &list, 0, nil, &size, &processes) == noErr else { return false }
    for process in processes where number(process, kAudioProcessPropertyIsRunningInput) != 0
        && number(process, kAudioProcessPropertyIsRunningOutput) != 0 {
        let pid = pid_t(bitPattern: number(process, kAudioProcessPropertyPID))
        guard pid > 0, let app = NSRunningApplication(processIdentifier: pid),
              let bundle = app.bundleIdentifier?.lowercased() else { continue }
        let callers = ["us.zoom", "com.microsoft.teams", "com.apple.facetime", "com.tinyspeck.slackmacgap",
                       "com.google.chrome", "com.apple.safari", "com.apple.webkit", "org.mozilla.firefox",
                       "company.thebrowser.browser", "com.microsoft.edgemac", "com.brave.browser",
                       "com.cisco.webex", "com.hnc.discord"]
        if callers.contains(where: { bundle == $0 || bundle.hasPrefix($0 + ".") }) { return true }
    }
    return false
}

private final class Floating: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
}

private final class Panel: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    let window = Floating(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel],
                          backing: .buffered, defer: false)
    var view: WKWebView?
    var ready = false
    var key = ""
    var pending: [String: Any]?
    var lastCheck = Date.distantPast
    var hits = 0, misses = 0
    var call = false
    var ignored = ""
    var lastFrame = ""
    var dragOrigin: NSPoint?
    var anchor: NSPoint?
    var panelHeight: Double = 80
    var settingsPane = "Privacy_Microphone"

    func create() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.add(self, name: "panel")
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.setValue(false, forKey: "drawsBackground")
        window.contentView = web
        window.backgroundColor = .clear
        window.isOpaque = false
        window.level = .floating
        window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        window.hidesOnDeactivate = false
        window.isMovableByWindowBackground = false
        window.sharingType = .none
        view = web
        web.loadHTMLString(panelHTML, baseURL: nil)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { ready = true }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        ready = false
        dragOrigin = nil
        lastFrame = ""
        webView.loadHTMLString(panelHTML, baseURL: nil)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let data = message.body as? [String: Any],
              !key.isEmpty, data["key"] as? String == key else { return }
        if let phase = data["drag"] as? String {
            if phase == "move", let dx = data["dx"] as? Double, let dy = data["dy"] as? Double {
                let origin = dragOrigin ?? window.frame.origin
                dragOrigin = origin
                // WebKit screen Y grows down. AppKit screen Y grows up.
                window.setFrameOrigin(NSPoint(x: origin.x + dx, y: origin.y - dy))
            } else if phase == "end" {
                anchor = NSPoint(x: window.frame.maxX, y: window.frame.maxY)
                dragOrigin = nil
                resize(panelHeight)
            }
        } else if data["action"] as? String == "settings" {
            if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?" + settingsPane) {
                NSWorkspace.shared.open(url)
            }
        } else if let height = data["height"] as? Double {
            resize(height)
        } else if data["action"] as? String == "dismiss" {
            ignored = key
            window.orderOut(nil)
        } else if pending == nil {
            if data["action"] as? String == "start" || data["action"] as? String == "open" {
                NSApp.activate(ignoringOtherApps: true)
            }
            pending = data
        }
    }

    func resize(_ height: Double) {
        panelHeight = height
        guard dragOrigin == nil, let visible = (window.screen ?? NSScreen.main)?.visibleFrame else { return }
        let width: CGFloat = height > 80 ? 360 : 44
        let h = min(450, max(80, height))
        let corner = anchor ?? NSPoint(x: visible.maxX - 24, y: visible.maxY - 40)
        let frame = NSRect(x: max(visible.minX, min(corner.x, visible.maxX) - width),
                           y: max(visible.minY, min(corner.y, visible.maxY) - h),
                           width: width, height: h)
        if window.frame != frame { window.setFrame(frame, display: true) }
    }

    func draw(_ data: [String: Any]) -> UnsafeMutablePointer<CChar>? {
        let live = data["live"] as? [String: Any]
        let scheduled = data["scheduled"] as? String
        let episode = data["episode"] as? String
        if data["watch"] as? Bool != true {
            call = false
            hits = 0
        } else if Date().timeIntervalSince(lastCheck) >= 2 {
            lastCheck = Date()
            if usingCallAudio() {
                hits += 1
                misses = 0
                if hits >= 2 { call = true }
            } else {
                hits = 0
                misses += 1
                if misses >= 4 { call = false }
            }
        }
        let offer = scheduled ?? episode ?? (call ? "call" : "")
        let recording = data["recording"] as? Bool == true
        if offer != ignored { ignored = "" }
        if recording && !offer.isEmpty { ignored = offer }
        let id = live?["id"] as? String ?? ""
        let next = id.isEmpty ? (recording || ignored == offer ? "" : offer) : "live:" + id
        if next != key {
            pending = nil
            dragOrigin = nil
            window.orderOut(nil)
            if next.isEmpty {
                view?.evaluateJavaScript("clearPanel()", completionHandler: nil)
            } else {
                if view == nil { create() }
                resize(80)
            }
            key = next
            lastFrame = ""
        }
        guard !key.isEmpty, let web = view, ready else { return nil }
        var state = live ?? [:]
        let mic = AVCaptureDevice.authorizationStatus(for: .audio)
        state["denied"] = mic == .denied || mic == .restricted
        settingsPane = state["limited"] as? String == "system" ? "Privacy_ScreenCapture" : "Privacy_Microphone"
        state["key"] = key
        state["id"] = id
        state["dark"] = data["dark"] as? Bool ?? (NSApp.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua)
        let frame = (try? JSONSerialization.data(withJSONObject: state, options: [.sortedKeys]))?.base64EncodedString() ?? ""
        if frame != lastFrame {
            lastFrame = frame
            web.callAsyncJavaScript("render(state)", arguments: ["state": state], in: nil, in: .page, completionHandler: nil)
        }
        if !window.isVisible { window.orderFrontRegardless() }
        guard var action = pending else { return nil }
        pending = nil
        if action["action"] as? String == "start" {
            if let event = scheduled { action["event"] = event }
        }
        guard let bytes = try? JSONSerialization.data(withJSONObject: action),
              let text = String(data: bytes, encoding: .utf8) else { return nil }
        return strdup(text)
    }
}

private let panel = Panel()

// Numeric levels stay on the Mac. Avoid re-rendering the transcript at audio cadence.
@_cdecl("context_panel_level")
public func panelLevel(_ value: Float) {
    DispatchQueue.main.async {
        guard value.isFinite, panel.ready, panel.key.hasPrefix("live:"), panel.window.isVisible else { return }
        panel.view?.callAsyncJavaScript("meter(value)", arguments: ["value": value],
                                      in: nil, in: .page, completionHandler: nil)
    }
}

@_cdecl("context_panel")
public func contextPanel(_ input: UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>? {
    guard let data = String(cString: input).data(using: .utf8),
          let state = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return nil }
    return panel.draw(state)
}
