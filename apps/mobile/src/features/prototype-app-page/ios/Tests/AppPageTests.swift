import ObjectiveC
import XCTest

// PROTOTYPE, throwaway. Real touches on the app page's screen: every step writes a line and a picture to the Mac's own
// folder ($OUT). Nothing is asserted: what happened is read in the app's log afterwards.
@MainActor
final class AppPageTests: XCTestCase {
  private var env: [String: String] { ProcessInfo.processInfo.environment }
  private var out: URL { URL(fileURLWithPath: env["OUT"] ?? "/tmp/out") }
  private var logFile: URL { URL(fileURLWithPath: (env["DOCS"] ?? "/tmp") + "/apppage.txt") }
  private var app: XCUIApplication { XCUIApplication(bundleIdentifier: env["BUNDLE"] ?? "chat.agentes.app") }
  private var web: XCUIElement { app.webViews.firstMatch }

  // MARK: Helpers

  private func mark(_ text: String) {
    let line = "\(Int(Date().timeIntervalSince1970 * 1000)) [test] \(text)\n"
    let file = out.appendingPathComponent("marks.txt")
    if let handle = try? FileHandle(forWritingTo: file) {
      handle.seekToEndOfFile()
      handle.write(line.data(using: .utf8)!)
      try? handle.close()
    } else {
      try? line.write(to: file, atomically: true, encoding: .utf8)
    }
  }

  private func shot(_ name: String) {
    let png = XCUIScreen.main.screenshot().pngRepresentation
    try? png.write(to: out.appendingPathComponent(name + ".png"))
    mark("shot " + name)
  }

  private func tree(_ name: String) {
    try? app.debugDescription.write(to: out.appendingPathComponent(name + "-tree.txt"), atomically: true, encoding: .utf8)
  }

  private func logSize() -> Int { ((try? Data(contentsOf: logFile)) ?? Data()).count }

  /// Waits for a line of the app's log written after `from`.
  @discardableResult
  private func wait(_ text: String, from: Int, _ seconds: Double = 12) -> Bool {
    let until = Date().addingTimeInterval(seconds)
    while Date() < until {
      if let data = try? Data(contentsOf: logFile), data.count > from,
        String(decoding: data.dropFirst(from), as: UTF8.self).contains(text)
      {
        return true
      }
      Thread.sleep(forTimeInterval: 0.1)
    }
    mark("NOT SEEN: " + text)
    return false
  }

  /// The app draws all the time (a sky, faces), and XCTest would wait a minute for it to stand still before each touch.
  private static var quieted = false
  private func quiet() {
    if Self.quieted { return }
    Self.quieted = true
    guard let process: AnyClass = NSClassFromString("XCUIApplicationProcess") else { return mark("no XCUIApplicationProcess") }
    let one: @convention(block) (AnyObject, Bool) -> Void = { _, _ in }
    let two: @convention(block) (AnyObject, Bool, Bool) -> Void = { _, _, _ in }
    if let m = class_getInstanceMethod(process, NSSelectorFromString("waitForQuiescenceIncludingAnimationsIdle:")) {
      method_setImplementation(m, imp_implementationWithBlock(one))
      mark("quiescence off (1)")
    }
    if let m = class_getInstanceMethod(process, NSSelectorFromString("waitForQuiescenceIncludingAnimationsIdle:isPreEvent:")) {
      method_setImplementation(m, imp_implementationWithBlock(two))
      mark("quiescence off (2)")
    }
  }

  private func open(_ query: String) {
    continueAfterFailure = true
    quiet()
    mark("open " + query)
    let from = logSize()
    let a = app
    a.terminate()
    a.launchArguments = ["-perfOpen", "agenteschat://preview/app-page?" + query]
    a.launch()
    wait("painted", from: from, 40)
    Thread.sleep(forTimeInterval: 1.2)
  }

  private func at(_ x: CGFloat, _ y: CGFloat) -> XCUICoordinate {
    app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: x, dy: y))
  }
  private var size: CGSize { XCUIScreen.main.screenshot().image.size }

  /// A swipe to the right starting `x` points from the left edge.
  private func swipe(from x: CGFloat, y: CGFloat? = nil, to: CGFloat? = nil, _ name: String) {
    let s = size
    let line = y ?? s.height * 0.55
    mark("swipe from x=\(Int(x)) y=\(Int(line))")
    at(x, line).press(forDuration: 0.05, thenDragTo: at(to ?? s.width * 0.85, line), withVelocity: XCUIGestureVelocity(rawValue: 900), thenHoldForDuration: 0)
    Thread.sleep(forTimeInterval: 1.4)
    shot(name)
  }

  private func press(_ label: String, _ wait: Double = 0.8) {
    let b = web.buttons[label]
    if b.waitForExistence(timeout: 4) {
      if b.isHittable {
        b.tap()
        mark("tap " + label)
      } else {
        mark("OUT OF REACH: \(label) at \(b.frame)")
        shot("out-of-reach-" + label.replacingOccurrences(of: " ", with: "-") + "-" + name.filter { $0.isNumber })
      }
    } else {
      mark("NOT FOUND: " + label)
      tree("missing-" + label.replacingOccurrences(of: " ", with: "-"))
    }
    Thread.sleep(forTimeInterval: wait)
  }

  private func openMarta() {
    let row = web.buttons.matching(NSPredicate(format: "label CONTAINS 'Marta'")).firstMatch
    if row.waitForExistence(timeout: 5) { row.tap() } else { mark("NOT FOUND: Marta"); tree("missing-marta") }
    Thread.sleep(forTimeInterval: 0.9)
  }

  /// The system bar's own back button.
  private func barBack(_ name: String) {
    let b = app.navigationBars.buttons.firstMatch
    if b.exists { b.tap(); mark("tap the bar's back") } else { mark("NOT FOUND: bar back"); tree("missing-bar-back") }
    Thread.sleep(forTimeInterval: 1.3)
    shot(name)
  }

  private func focusReply(_ name: String) {
    let field = web.textViews.firstMatch
    if field.waitForExistence(timeout: 4) { field.tap() } else { mark("NOT FOUND: reply"); tree("missing-reply") }
    Thread.sleep(forTimeInterval: 1.6)
    let go = app.buttons["Continue"]
    if go.exists { go.tap(); Thread.sleep(forTimeInterval: 0.8) }
    let keys = app.keyboards.firstMatch
    mark("keyboard shown=\(keys.exists) frame=\(keys.exists ? "\(keys.frame)" : "-") field=\(field.exists ? "\(field.frame)" : "-")")
    shot(name)
  }

  private func dismissKeyboard() {
    // The bar the system puts over the keys for a web page's field.
    for label in ["Done", "done", "Hide keyboard", "Dismiss"] where app.toolbars.buttons[label].exists {
      app.toolbars.buttons[label].tap()
      mark("keyboard closed by " + label)
      Thread.sleep(forTimeInterval: 1.2)
      return
    }
    mark("no Done over the keyboard")
    tree("keyboard")
    at(size.width / 2, size.height * 0.3).tap()
    Thread.sleep(forTimeInterval: 1.2)
  }

  // MARK: The page, its foot and the keyboard

  func test01Look() {
    open("kit=small&kb=avoid&inset=tell&back=prevent")
    shot("01-list")
    openMarta()
    shot("01-detail-inset-told")
  }

  func test02InsetNotTold() {
    open("kit=small&inset=none&back=none&start=/c/c1")
    shot("02-detail-inset-not-told")
  }

  func test03KeyboardAlone() {
    open("kit=small&kb=none&inset=none&back=none&start=/c/c1")
    focusReply("03-keyboard-left-alone")
    app.typeText("Hello")
    Thread.sleep(forTimeInterval: 0.5)
    shot("03-keyboard-left-alone-typed")
    dismissKeyboard()
    shot("03-keyboard-left-alone-after")
  }

  func test04KeyboardRoom() {
    open("kit=small&kb=avoid&inset=tell&back=none&start=/c/c1")
    focusReply("04-keyboard-room-given")
    app.typeText("Hello")
    Thread.sleep(forTimeInterval: 0.5)
    press("Send")
    shot("04-keyboard-room-given-sent")
    dismissKeyboard()
    shot("04-keyboard-room-given-after")
  }

  /// The same, with a scale limit in the page's viewport, then with a field of 16px.
  func test04aScaleLimit() { room("max") }
  func test04bField16() { room("16") }
  /// The web view told to leave the keyboard to the host, then the page keeping to what is in sight on its own.
  func test04cObserverOff() { room("off14", "&kb=avoid&obs=off") }
  func test04dObserverOff16() { room("off16", "&kb=avoid&obs=off&fit=16") }
  func test04ePageFollows() { room("follows", "&kb=none&vv=1&fit=16") }
  private func room(_ fit: String, _ how: String? = nil) {
    open("kit=small&inset=tell&back=none&start=/c/c1" + (how ?? "&kb=avoid&fit=" + fit))
    focusReply("04-fit-\(fit)-keyboard")
    app.typeText("Hello")
    Thread.sleep(forTimeInterval: 0.5)
    press("Send")
    shot("04-fit-\(fit)-sent")
    dismissKeyboard()
    shot("04-fit-\(fit)-after")
  }

  // MARK: Back

  func test05BackNothingDone() {
    open("kit=small&kb=avoid&inset=tell&back=none&start=/c/c1")
    swipe(from: 1, "05-nothing-done-after-edge-swipe")
  }

  func test06BackAsAndroid() {
    open("kit=small&kb=avoid&inset=tell&back=host&start=/c/c1")
    swipe(from: 1, "06-android-way-after-edge-swipe")
  }

  func test07BackRefused() {
    open("kit=small&kb=avoid&inset=tell&back=prevent&start=/c/c1")
    // Slow, so the recording shows what the screen does on the way.
    let s = size
    mark("slow swipe")
    at(1, s.height * 0.55).press(forDuration: 0.05, thenDragTo: at(s.width * 0.8, s.height * 0.55), withVelocity: XCUIGestureVelocity(rawValue: 260), thenHoldForDuration: 0.3)
    Thread.sleep(forTimeInterval: 0.15)
    shot("07-refused-just-after")
    Thread.sleep(forTimeInterval: 1.5)
    shot("07-refused-after-first-swipe")
    swipe(from: 1, "07-refused-after-second-swipe")
  }

  /// How often the bar is lost with a refused swipe: one route under each time, from the edge and from the middle.
  func test08bBarLost() {
    for (i, x) in [1, 150, 1, 150, 1, 150].enumerated() {
      open("kit=small&kb=avoid&inset=tell&back=prevent&start=/c/c1&n=lost\(i)")
      swipe(from: CGFloat(x), "08b-\(i)-from-\(x)")
      Thread.sleep(forTimeInterval: 2)
      shot("08b-\(i)-from-\(x)-later")
    }
  }

  func test08BackRefusedBar() {
    open("kit=small&kb=avoid&inset=tell&back=prevent&start=/c/c1")
    barBack("08-refused-after-bar-back")
    openMarta()
    swipe(from: 150, "08-refused-after-middle-swipe")
    barBack("08-refused-after-second-bar-back")
  }

  func test09BackStrip() {
    open("kit=small&kb=avoid&inset=tell&back=edge&start=/c/c1")
    swipe(from: 150, "09-strip-after-middle-swipe")
    swipe(from: 1, "09-strip-after-first-swipe")
    openMarta()
    barBack("09-strip-after-bar-back")
    swipe(from: 1, "09-strip-after-last-swipe")
  }

  func test10BackWebHistory() {
    open("kit=small&kb=avoid&inset=tell&back=web")
    openMarta()
    let s = size
    mark("slow swipe")
    at(1, s.height * 0.55).press(forDuration: 0.05, thenDragTo: at(s.width * 0.8, s.height * 0.55), withVelocity: XCUIGestureVelocity(rawValue: 260), thenHoldForDuration: 0.3)
    Thread.sleep(forTimeInterval: 1.5)
    shot("10-web-history-after-first-swipe")
    openMarta()
    press("Back")
    shot("10-web-history-after-page-back")
    swipe(from: 1, "10-web-history-after-last-swipe")
  }

  func test11BackMessage() {
    open("kit=small&kb=avoid&inset=tell&back=prevent&start=/c/c1&own=1")
    press("Back")
    shot("11-back-message-fallback")
    openMarta()
    press("Back")
    shot("11-back-message-popped")
    swipe(from: 1, "11-back-message-then-swipe")
  }

  func test12SidewaysTable() {
    open("kit=small&kb=avoid&inset=tell&back=none&lab=1")
    let table = web.staticTexts["Column 3"]
    guard table.waitForExistence(timeout: 5) else { mark("NOT FOUND: table"); tree("missing-table"); return }
    let y = table.frame.midY
    let s = size
    mark("scroll the table")
    at(s.width * 0.8, y).press(forDuration: 0.05, thenDragTo: at(s.width * 0.2, y), withVelocity: XCUIGestureVelocity(rawValue: 900), thenHoldForDuration: 0.1)
    Thread.sleep(forTimeInterval: 1)
    shot("12-table-scrolled")
    swipe(from: 120, y: y, "12-table-scrolled-back")
    swipe(from: 120, y: y, "12-table-at-its-start-swiped")
  }

  func test13EdgeOnly() {
    open("kit=small&kb=avoid&inset=tell&back=none&start=/c/c1&swipe=edge")
    swipe(from: 150, "13-edge-only-after-middle-swipe")
    swipe(from: 1, "13-edge-only-after-edge-swipe")
  }

  // MARK: The bar and the theme

  func test14DimColor() {
    open("kit=small&kb=avoid&inset=tell&back=prevent&dim=bar&start=/c/c1")
    press("Dialog")
    shot("14-dim-bar-color")
    press("Got it")
    shot("14-dim-bar-color-closed")
  }

  func test15DimScrim() {
    open("kit=small&kb=avoid&inset=tell&back=prevent&dim=over&start=/c/c1")
    press("Dialog")
    shot("15-dim-scrim")
    // Where the bar's back button is: the scrim takes the press and clears the dialog.
    at(36, 84).tap()
    Thread.sleep(forTimeInterval: 0.9)
    shot("15-dim-scrim-pressed")
    look("dark")
    shot("15-dark")
    press("Dialog")
    shot("15-dim-scrim-dark")
    press("Got it")
    look("light")
  }

  /// The Mac turns the simulator dark or light when it finds this file.
  private func look(_ to: String) {
    try? to.write(to: out.appendingPathComponent("look"), atomically: true, encoding: .utf8)
    Thread.sleep(forTimeInterval: 5)
    mark("look " + to)
  }

  func test16DimSystemBar() {
    open("kit=small&kb=avoid&inset=tell&back=prevent&dim=over&bar=system&start=/c/c1")
    shot("16-system-bar")
    press("Dialog")
    shot("16-system-bar-dim-scrim")
    look("dark")
    shot("16-system-bar-dim-scrim-dark")
    look("light")
  }

  // MARK: Files, sound, copying

  func test17Lab() {
    open("kit=small&kb=avoid&inset=tell&back=prevent&lab=1")
    shot("17-blob-pictures")
    press("Host copy", 1.2)
    press("Clipboard API", 1.2)
    press("execCommand", 1.2)
    shot("17-copying")
    var from = logSize()
    press("Play Ogg")
    wait("sound", from: from, 10)
    from = logSize()
    press("Play AAC")
    wait("sound", from: from, 10)
    shot("17-sounds")
    press("Own file input", 1.5)
    shot("17-own-file-input")
    tree("17-own-file-input")
  }

  func test18Record() {
    open("kit=small&kb=avoid&inset=tell&back=prevent&lab=1")
    let from = logSize()
    press("Record", 1.5)
    shot("18-microphone-asked")
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    for label in ["Allow", "OK"] where springboard.alerts.buttons[label].firstMatch.exists {
      springboard.alerts.buttons[label].firstMatch.tap()
      mark("microphone: " + label)
      break
    }
    wait("record", from: from, 6)
    Thread.sleep(forTimeInterval: 6)
    shot("18-recorded")
  }

  func test19PickFile() {
    open("kit=small&kb=avoid&inset=tell&back=prevent&lab=1")
    let from = logSize()
    press("Pick a file", 3)
    shot("19-file-picker")
    tree("19-file-picker")
    // The picker is another process's, and slow here: each step waits, and touches the middle of what it finds.
    for step in ["Browse", "On My iPhone", "Price list"] {
      let kind = step == "Browse" ? app.buttons : app.descendants(matching: .any)
      let found = kind.matching(NSPredicate(format: "label CONTAINS %@", step)).firstMatch
      let there = found.waitForExistence(timeout: 20)
      if there {
        let f = found.frame
        at(f.midX, f.midY).tap()
        mark("\(step) at \(f)")
      } else {
        mark("NOT FOUND: " + step)
        tree("19-missing-" + step.replacingOccurrences(of: " ", with: "-"))
      }
      Thread.sleep(forTimeInterval: 3)
      shot("19-after-" + step.replacingOccurrences(of: " ", with: "-"))
    }
    Thread.sleep(forTimeInterval: 1.2)
    let openIt = app.buttons["Open"].firstMatch
    if openIt.exists { openIt.tap(); mark("tap Open") }
    if !wait("picked", from: from, 6), app.buttons["Cancel"].firstMatch.exists { app.buttons["Cancel"].firstMatch.tap() }
    Thread.sleep(forTimeInterval: 1.2)
    shot("19-after-the-file-picker")
  }

  func test20PickPhoto() {
    open("kit=small&kb=avoid&inset=tell&back=prevent&lab=1")
    let from = logSize()
    press("Pick a photo", 3.5)
    shot("20-photo-picker")
    tree("20-photo-picker")
    let photo = app.images.matching(NSPredicate(format: "label BEGINSWITH 'Photo'")).firstMatch
    if photo.waitForExistence(timeout: 4) { photo.tap(); mark("picked a photo") } else { mark("NOT FOUND: a photo") }
    if !wait("picked", from: from, 8), app.buttons["Cancel"].firstMatch.exists { app.buttons["Cancel"].firstMatch.tap() }
    Thread.sleep(forTimeInterval: 1.2)
    shot("20-after-the-photo-picker")
  }

  // MARK: The product's viewer (the made-up workspace's build)

  func test30Viewer() {
    open("kit=small&kb=avoid&inset=tell&back=prevent&lab=1")
    shot("30-before-the-viewer")
    press("Open it", 2.5)
    shot("30-viewer")
    tree("30-viewer")
    for label in ["Close", "Back"] where app.buttons[label].firstMatch.exists {
      app.buttons[label].firstMatch.tap()
      mark("viewer: " + label)
      break
    }
    Thread.sleep(forTimeInterval: 1.5)
    shot("30-after-the-viewer")
  }
}
