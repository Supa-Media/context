import Carbon
import Foundation
// ime list | ime select <id substring>
let all = TISCreateInputSourceList(nil, true).takeRetainedValue() as! [TISInputSource]
func id(_ s: TISInputSource) -> String { guard let p = TISGetInputSourceProperty(s, kTISPropertyInputSourceID) else { return "" }; return Unmanaged<CFString>.fromOpaque(p).takeUnretainedValue() as String }
let a = CommandLine.arguments
if a[1] == "list" { for s in all where id(s).contains("inputmethod") { print(id(s)) } }
else {
  let want = a[2...]
  for w in want { for s in all where id(s) == w { print("enable", w, TISEnableInputSource(s)); usleep(400000); print("select", w, TISSelectInputSource(s)) } }
  usleep(500000)
  print("now", id(TISCopyCurrentKeyboardInputSource().takeRetainedValue()))
}
