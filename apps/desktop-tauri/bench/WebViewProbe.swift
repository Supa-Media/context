// A bare WKWebView window, the same view the Rust app uses, for timing ways of
// starting the console before the app itself can do them.
//
//   probe <mode> <console folder> <marks.js> [settle seconds]
//
// Modes:
//   hosted   loads https://context.lc/console, as the Electron app does
//   scheme   the document at https://context.lc/console from memory, scripts from app://console
//   inline   the same document with its scripts written into it
//   app      everything from app://console, which changes the page's origin
import AppKit
import WebKit

let args = CommandLine.arguments
let mode = args[1]
let folder = URL(fileURLWithPath: args[2])
let marks = try! String(contentsOfFile: args[3], encoding: .utf8)
let settle = args.count > 4 ? Double(args[4])! : 4
let live = URL(string: "https://context.lc/console")!
func nowMs() -> Double { Date().timeIntervalSince1970 * 1000 }

final class Files: NSObject, WKURLSchemeHandler {
  func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
    let path = task.request.url!.path
    let file = folder.appendingPathComponent(path == "/" || path == "/console" ? "index.html" : path)
    let kinds = ["js": "text/javascript", "css": "text/css", "html": "text/html", "woff2": "font/woff2", "ico": "image/x-icon", "png": "image/png"]
    guard let body = try? Data(contentsOf: file) else {
      task.didReceive(HTTPURLResponse(url: task.request.url!, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: [:])!)
      task.didFinish()
      return
    }
    let headers = ["Content-Type": kinds[file.pathExtension] ?? "application/octet-stream", "Content-Length": "\(body.count)", "Access-Control-Allow-Origin": "*"]
    task.didReceive(HTTPURLResponse(url: task.request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)!)
    task.didReceive(body)
    task.didFinish()
  }
  func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

func document() -> String {
  var html = try! String(contentsOf: folder.appendingPathComponent("index.html"), encoding: .utf8)
  let pattern = try! NSRegularExpression(pattern: "<script src=\"(/_expo/[^\"]+)\" defer></script>")
  for match in pattern.matches(in: html, range: NSRange(html.startIndex..., in: html)).reversed() {
    let whole = Range(match.range, in: html)!
    let path = String(html[Range(match.range(at: 1), in: html)!])
    if mode == "scheme" {
      html.replaceSubrange(whole, with: "<script src=\"app://console\(path)\" defer></script>")
    } else {
      let code = try! String(contentsOf: folder.appendingPathComponent(path), encoding: .utf8).replacingOccurrences(of: "</script", with: "<\\/script")
      html.replaceSubrange(whole, with: "<script>\(code)</script>")
    }
  }
  return html
}

final class App: NSObject, NSApplicationDelegate {
  var window: NSWindow!
  var web: WKWebView!
  var windowAt = 0.0
  func applicationDidFinishLaunching(_ note: Notification) {
    let config = WKWebViewConfiguration()
    config.setURLSchemeHandler(Files(), forURLScheme: "app")
    config.userContentController.addUserScript(WKUserScript(source: marks, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    window = NSWindow(contentRect: NSRect(x: 100, y: 100, width: 1280, height: 800), styleMask: [.titled, .resizable, .closable], backing: .buffered, defer: false)
    web = WKWebView(frame: window.contentLayoutRect, configuration: config)
    window.contentView = web
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    windowAt = nowMs()
    switch mode {
    case "hosted": web.load(URLRequest(url: live))
    case "app": web.load(URLRequest(url: URL(string: "app://console/console")!))
    default: web.loadSimulatedRequest(URLRequest(url: live), responseHTML: document())
    }
    poll(until: nowMs() + 30_000)
  }
  func poll(until deadline: Double) {
    web.evaluateJavaScript("window.__marks && (window.__marks.words !== null)") { done, _ in
      if (done as? Bool) == true || nowMs() > deadline {
        DispatchQueue.main.asyncAfter(deadline: .now() + settle) { self.finish() }
      } else {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { self.poll(until: deadline) }
      }
    }
  }
  func finish() {
    web.evaluateJavaScript("window.__report ? window.__report() : null") { answer, error in
      print("{\"window\":\(self.windowAt),\"page\":\(answer as? String ?? "null")}")
      fflush(stdout)
      // Held open so the caller can read this process's memory, then told to go.
      if args.contains("--hold") { _ = readLine() }
      exit(0)
    }
  }
}
let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = App()
app.delegate = delegate
app.run()
