import AppKit
// A small floating window whose contents drag a file, as Finder's icon does.
let path = CommandLine.arguments[1]
class V: NSView, NSDraggingSource {
  func draggingSession(_ s: NSDraggingSession, sourceOperationMaskFor c: NSDraggingContext) -> NSDragOperation { .copy }
  func draggingSession(_ s: NSDraggingSession, endedAt p: NSPoint, operation o: NSDragOperation) { going = false; print("ended", o.rawValue); fflush(stdout) }
  override func acceptsFirstMouse(for e: NSEvent?) -> Bool { true }
  override func draw(_ r: NSRect) { NSColor.systemOrange.setFill(); r.fill() }
  override func mouseDown(with e: NSEvent) {}
  var going = false
  override func mouseUp(with e: NSEvent) { going = false }
  override func mouseDragged(with e: NSEvent) {
    if going { return }; going = true
    let i = NSDraggingItem(pasteboardWriter: NSURL(fileURLWithPath: path))
    i.setDraggingFrame(bounds, contents: NSImage(systemSymbolName: "doc", accessibilityDescription: nil))
    beginDraggingSession(with: [i], event: e, source: self); print("began"); fflush(stdout)
  }
}
let app = NSApplication.shared; app.setActivationPolicy(.accessory)
let h = NSScreen.main!.frame.height
let w = NSPanel(contentRect: NSRect(x: 40, y: h - 560, width: 80, height: 60), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
w.level = .floating; w.contentView = V(); w.orderFrontRegardless(); print("ready"); fflush(stdout); app.run()
