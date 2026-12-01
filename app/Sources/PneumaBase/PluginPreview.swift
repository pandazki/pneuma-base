import AppKit
import SwiftUI
import WebKit

/// How a presenting plugin draws one of its items itself (`PresentedKind.preview`), as the server's
/// `/api/item-preview` answers for it: its web module, its compiled bundle for the desktop panel when it
/// has one, what both draw from, and the item's web root.
struct PluginPreview {
  let plugin: String
  let web: String?
  /// The bundle's place on this machine, when the plugin has one and it is there.
  let mac: String?
  /// What the plugin's `preview.data` gave, as JSON reads it.
  let data: Any
  /// The signed address of the item's web root, ending in a slash.
  let webRoot: URL?
  let text: String

  init?(_ answer: [String: Any], address: URL) {
    guard let plugin = answer["plugin"] as? String, let data = answer["data"], !(data is NSNull) else { return nil }
    self.plugin = plugin
    web = answer["web"] as? String
    mac = (answer["mac"] as? String).flatMap { FileManager.default.fileExists(atPath: $0) ? $0 : nil }
    self.data = data
    webRoot = (answer["webRoot"] as? String).flatMap { URL(string: $0, relativeTo: address)?.absoluteURL }
    text = answer["text"] as? String ?? ""
  }

  /// What a bundle's `previewView:` is given: the item, what it draws from, its web root, the language
  /// spoken and where it is drawn. PLUGINS.md 4.6.
  func context(path: String) -> [String: Any] {
    var context: [String: Any] = ["path": path, "data": data, "lang": Speech.spoken.rawValue, "where": "desk", "text": text]
    if let webRoot { context["webRoot"] = webRoot.absoluteString }
    return context
  }
}

/// Plugins' compiled previews for the desktop panel: a bundle's principal class, an `NSObject`, made
/// once, answers `previewView:` with a view for one item, or nil to leave it to the plugin's web
/// module. A bundle is loaded into the app the first time one of its items opens, and stays: it cannot
/// be unloaded, so a bundle updated while the app runs draws once the app opens again. One that does not
/// load, or whose principal does not answer, is left to the web module too, and not tried again.
@MainActor
enum PreviewBundles {
  private static var principals: [String: NSObject] = [:]
  private static var failed: Set<String> = []
  private static let selector = NSSelectorFromString("previewView:")

  static func view(_ path: String, context: [String: Any]) -> NSView? {
    guard let principal = principal(path) else { return nil }
    return principal.perform(selector, with: context as NSDictionary)?.takeUnretainedValue() as? NSView
  }

  private static func principal(_ path: String) -> NSObject? {
    if let principal = principals[path] { return principal }
    guard !failed.contains(path) else { return nil }
    do {
      guard let bundle = Bundle(path: path) else { throw CocoaError(.fileReadNoSuchFile) }
      try bundle.loadAndReturnError()
      guard let type = bundle.principalClass as? NSObject.Type else { throw CocoaError(.executableNotLoadable) }
      let principal = type.init()
      guard principal.responds(to: selector) else { throw CocoaError(.executableNotLoadable) }
      principals[path] = principal
      Log.line("desk: loaded \(path)")
      return principal
    } catch {
      failed.insert(path)
      Log.line("desk: \(path) not loaded: \(error.localizedDescription)")
      return nil
    }
  }
}

/// A plugin's view from its bundle, as it made it.
struct BundleView: NSViewRepresentable {
  let view: NSView
  func makeNSView(context: Context) -> NSView { view }
  func updateNSView(_ view: NSView, context: Context) {}
}

/// A plugin's web module on the server's host page for it, on a clear ground so the glass shows through.
/// The page and the item's web root load in it; a link that leaves them goes to `leave`, for the browser.
/// Nothing is dragged out of it, as nothing is out of the panel.
struct PluginWebView: NSViewRepresentable {
  let url: URL
  /// Told once the page has drawn the module, or shown its text in its place.
  let drawn: () -> Void
  let leave: (URL) -> Void

  func makeCoordinator() -> Guard { Guard(url: url, drawn: drawn, leave: leave) }

  func makeNSView(context: Context) -> WKWebView {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    config.userContentController.add(context.coordinator, name: "preview")
    config.userContentController.addUserScript(WKUserScript(source: "addEventListener('dragstart', e => e.preventDefault(), true)", injectionTime: .atDocumentStart, forMainFrameOnly: false))
    let view = WKWebView(frame: .zero, configuration: config)
    view.navigationDelegate = context.coordinator
    view.uiDelegate = context.coordinator
    view.setValue(false, forKey: "drawsBackground")
    view.allowsMagnification = false
    view.load(URLRequest(url: url))
    return view
  }

  func updateNSView(_ view: WKWebView, context: Context) {}

  static func dismantleNSView(_ view: WKWebView, coordinator: Guard) {
    view.configuration.userContentController.removeScriptMessageHandler(forName: "preview")
  }

  @MainActor final class Guard: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    let url: URL
    let drawn: () -> Void
    let leaving: (URL) -> Void
    init(url: URL, drawn: @escaping () -> Void, leave: @escaping (URL) -> Void) { self.url = url; self.drawn = drawn; leaving = leave }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
      guard let to = action.request.url else { return .cancel }
      let inside = action.targetFrame?.isMainFrame == false
      // The host page itself, the server's pages in the frames inside it, and what those pages embed.
      if to.host == url.host, to.port == url.port, inside || to.path == url.path { return .allow }
      if inside, action.navigationType != .linkActivated, ["http", "https", "about"].contains(to.scheme ?? "") { return .allow }
      leave(to, action)
      return .cancel
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
      if let to = action.request.url { leave(to, action) }
      return nil
    }

    /// A page whose script never says it drew shows itself a moment after it has loaded.
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
      Task { try? await Task.sleep(for: .seconds(1)); drawn() }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
      if message.body as? String == "drawn" { drawn() }
    }

    private func leave(_ to: URL, _ action: WKNavigationAction) {
      guard action.navigationType == .linkActivated, ["http", "https"].contains(to.scheme ?? "") else { return }
      leaving(to)
    }
  }
}
