import AppKit
import WebKit

/// The desktop panel: the page's desk layout (`?shell=mac&panel=desk`) on the system's glass, in a
/// panel that stays on the desktop as the system's widgets do: under every window, on every space, out
/// of the window cycle. Its head moves it, and it opens where it was left. Files dropped on it go to
/// the library; an item dragged out of it gives other applications a copy. The app shows it while
/// 在桌面上显示面板 is on and a library is open. The glass needs macOS 26; before that the panel is
/// the system's frosted material.
@MainActor
final class DeskPanel: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
  static let size = NSSize(width: 340, height: 460)
  static let radius: CGFloat = 24
  /// Above the desktop's icons and under every window.
  private static let level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopIconWindow)) + 1)
  private var panel: NSPanel?
  private var web: ShellWebView?
  private var address: URL?
  private let dragSource = FileDragSource()
  /// Files dropped on the panel.
  var onFiles: (([URL]) -> Void)?
  /// Where files dropped now would go, as the overlay says it.
  var dropTarget: (() -> String)?
  /// The page's messages other than its drag areas and its drags out: open, and the like.
  var onMessage: (([String: Any]) -> Void)?
  /// Library paths as files of this machine, for a drag out.
  var resolve: (([String]) async -> [LocalFile])?
  /// With hooks a drag out is only logged: a check has no pointer to drag with.
  var hooks = false

  var isShown: Bool { panel?.isVisible ?? false }
  var webView: WKWebView? { web }
  var windowForTest: NSWindow? { panel }

  func show() {
    let panel = self.panel ?? makePanel()
    panel.appearance = NSApp.appearance
    if web?.url == nil, let address { load(address) }
    panel.orderFrontRegardless()
    Log.line("desk: shown")
  }

  func hide() {
    guard let panel, panel.isVisible else { return }
    panel.orderOut(nil)
    Log.line("desk: hidden")
  }

  /// The server of the current library, at a new address: the page loads from it now if the panel was made, else when it is.
  func serverReady(_ address: URL) {
    self.address = address
    if web != nil { load(address) }
  }

  /// No library any more: nothing to show until there is one.
  func forget() {
    hide()
    address = nil
    web?.loadHTMLString("", baseURL: nil)
  }

  func followAppearance() { panel?.appearance = NSApp.appearance }

  /// With hooks: the panel's bottom-left corner at a point of the screens, as dragging its head would put it.
  func moveForTest(to point: NSPoint) { panel?.setFrameOrigin(point) }

  private func load(_ address: URL) {
    guard var components = URLComponents(url: address, resolvingAgainstBaseURL: false) else { return }
    components.queryItems = (components.queryItems ?? []) + [URLQueryItem(name: "shell", value: "mac"), URLQueryItem(name: "panel", value: "desk")]
    if let url = components.url { web?.load(URLRequest(url: url)) }
  }

  private func makePanel() -> NSPanel {
    let frame = NSRect(origin: .zero, size: Self.size)
    let panel = NSPanel(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    panel.isOpaque = false
    panel.backgroundColor = .clear
    panel.hasShadow = true
    panel.level = Self.level
    panel.isReleasedWhenClosed = false
    panel.hidesOnDeactivate = false
    panel.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle]

    let web = makeWebView(frame: frame)
    let holder = NSView(frame: frame)
    holder.wantsLayer = true
    holder.layer?.cornerRadius = Self.radius
    holder.layer?.cornerCurve = .continuous
    holder.layer?.masksToBounds = true
    web.autoresizingMask = [.width, .height]
    holder.addSubview(web)
    panel.contentView = Self.ground(holding: holder, frame: frame)

    if !panel.setFrameUsingName(Self.autosave), let screen = NSScreen.main {
      let visible = screen.visibleFrame
      panel.setFrameOrigin(NSPoint(x: visible.maxX - Self.size.width - 32, y: visible.maxY - Self.size.height - 32))
    }
    panel.setFrameAutosaveName(Self.autosave)
    self.panel = panel
    return panel
  }

  private static let autosave = "PneumaBaseDesk"

  /// The glass, or the frosted material before macOS 26, rounded, with the page in it.
  private static func ground(holding content: NSView, frame: NSRect) -> NSView {
    if #available(macOS 26.0, *) {
      let glass = NSGlassEffectView(frame: frame)
      glass.cornerRadius = radius
      glass.contentView = content
      return glass
    }
    let frosted = NSVisualEffectView(frame: frame)
    frosted.material = .popover
    frosted.blendingMode = .behindWindow
    frosted.state = .active
    frosted.wantsLayer = true
    frosted.layer?.cornerRadius = radius
    frosted.layer?.cornerCurve = .continuous
    frosted.layer?.masksToBounds = true
    content.frame = frosted.bounds
    content.autoresizingMask = [.width, .height]
    frosted.addSubview(content)
    return frosted
  }

  private func makeWebView(frame: NSRect) -> ShellWebView {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = pageStore
    let content = config.userContentController
    if let shellScript { content.addUserScript(shellScript) }
    content.add(WeakHandler(self), name: "shell")
    let web = ShellWebView(frame: frame, configuration: config)
    // The page has no ground of its own: the glass is it.
    web.setValue(false, forKey: "drawsBackground")
    web.underPageBackgroundColor = .clear
    web.allowsMagnification = false
    web.allowsBackForwardNavigationGestures = false
    web.navigationDelegate = self
    web.clicksThrough = true
    web.dropRadius = Self.radius
    web.onFiles = { [weak self] urls in self?.onFiles?(urls) }
    web.dropTarget = { [weak self] in self?.dropTarget?() ?? "inbox/" }
    self.web = web
    return web
  }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    // Only the app's own page speaks to the shell: a plugin's view runs in a frame of it, and must not open files.
    guard message.frameInfo.isMainFrame, let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
    switch type {
    case "regions": web?.setRegions(drag: rects(body["drag"]), noDrag: rects(body["nodrag"]))
    case "ready", "painted": break
    case "drag":
      let paths = body["paths"] as? [String] ?? []
      Task { await dragOut(paths) }
    default: onMessage?(body)
    }
  }

  private func dragOut(_ paths: [String]) async {
    let urls = (await resolve?(paths) ?? []).map(\.url)
    guard !urls.isEmpty else { return }
    Log.line("desk drag: offers \(urls.map(\.absoluteString).joined(separator: " ")) as copy")
    if hooks { return }
    if web?.dragFiles(urls, source: dragSource) != true { Log.line("desk drag: no mouse event to start from") }
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    Log.line("desk: web content process ended, reloading")
    if let address { load(address) }
  }
}
