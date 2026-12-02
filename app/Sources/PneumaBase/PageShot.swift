import AppKit
import WebKit

/// A web page of the library as a browser draws it, for its thumbnail. Quick Look draws a page without
/// its scripts and often without its styles; here it is loaded in a web view the size of a laptop's
/// window, its scripts run, and it is drawn once it has settled. For a still picture, what the page
/// reveals as it scrolls into view shows at once and nothing moves. It reads only its own folder and
/// nothing off the network: a web font or a script from elsewhere can keep a page from drawing for as
/// long as the network takes to give up (45 seconds for a font from a host that does not answer), and a
/// thumbnail asks nothing of anyone; the page's own fonts fall back to the system's. Two views are kept,
/// reused page after page, and let go once nothing has been asked for a while; a page that has not
/// finished loading by the deadline is drawn as far as it got.
@MainActor
final class PageShot: NSObject, WKNavigationDelegate {
  static let shared = PageShot()

  /// The window the page is laid out for.
  private static let size = NSSize(width: 1280, height: 800)
  /// How long a page is given to load, and to settle after.
  private static let deadline: Duration = .seconds(4)
  private static let settle: Duration = .milliseconds(600)
  /// How many pages are drawn at once, and how long an idle view is kept.
  private static let views = 2
  private static let idle: Duration = .seconds(20)

  /// What makes a page still: an element observed for coming into view is in view at once, and no
  /// transition or animation is under way.
  private static let still = """
    window.IntersectionObserver = class {
      constructor(cb) { this.cb = cb }
      observe(el) { setTimeout(() => { const r = el.getBoundingClientRect(); this.cb([{ target: el, isIntersecting: true, intersectionRatio: 1, boundingClientRect: r, intersectionRect: r, rootBounds: null, time: 0 }], this) }) }
      unobserve() {}
      disconnect() {}
      takeRecords() { return [] }
    };
    document.addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style');
      style.textContent = '*, *::before, *::after { transition: none !important; animation-duration: 0s !important; animation-delay: 0s !important; scroll-behavior: auto !important }';
      document.head.append(style);
    });
    """

  /// Every request to the network refused, compiled once.
  private static let offline = #"[{"trigger":{"url-filter":"^https?://"},"action":{"type":"block"}},{"trigger":{"url-filter":"^wss?://"},"action":{"type":"block"}}]"#
  private var rules: WKContentRuleList?
  private var compiled = false
  private var compiling: [CheckedContinuation<Void, Never>] = []

  private var free: [WKWebView] = []
  private var made = 0
  private var waiting: [CheckedContinuation<WKWebView, Never>] = []
  /// Each view's load under way, the navigation it waits for.
  private var loads: [ObjectIdentifier: (navigation: WKNavigation?, done: CheckedContinuation<Void, Never>)] = [:]
  private var release: Task<Void, Never>?

  /// The page at `url` drawn `px` pixels wide, as a PNG; it may read the files under `root`. Nil when
  /// it draws nothing.
  func png(of url: URL, root: URL, px: Int) async -> Data? {
    let view = await take()
    defer { give(view) }
    await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
      let navigation = view.loadFileURL(url, allowingReadAccessTo: root)
      loads[ObjectIdentifier(view)] = (navigation, done)
      Task { @MainActor [weak self] in
        try? await Task.sleep(for: Self.deadline)
        self?.loaded(view, navigation)
      }
    }
    try? await Task.sleep(for: Self.settle)
    let config = WKSnapshotConfiguration()
    config.snapshotWidth = NSNumber(value: px)
    let image = try? await view.takeSnapshot(configuration: config)
    // The page's scripts stop until the view draws the next one.
    view.loadHTMLString("", baseURL: nil)
    guard let cg = image?.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return nil }
    return NSBitmapImageRep(cgImage: cg).representation(using: .png, properties: [:])
  }

  /// The load of `navigation` in `view` is over, by its end or its deadline; another of the view's is not.
  private func loaded(_ view: WKWebView, _ navigation: WKNavigation?) {
    let key = ObjectIdentifier(view)
    guard let load = loads[key], load.navigation === navigation else { return }
    loads[key] = nil
    load.done.resume()
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { loaded(webView, navigation) }
  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { loaded(webView, navigation) }
  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { loaded(webView, navigation) }

  /// The page stays itself: it may not take the view to another address.
  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
    guard action.targetFrame?.isMainFrame == true else { return .allow }
    return ["file", "about"].contains(action.request.url?.scheme ?? "") ? .allow : .cancel
  }

  /// A view to draw with: a free one, a new one while fewer than `views` are made, else the next one given back.
  private func take() async -> WKWebView {
    release?.cancel()
    if let view = free.popLast() { return view }
    if made < Self.views {
      made += 1
      return makeView(await offlineRules())
    }
    return await withCheckedContinuation { waiting.append($0) }
  }

  private func give(_ view: WKWebView) {
    if !waiting.isEmpty { return waiting.removeFirst().resume(returning: view) }
    free.append(view)
    release?.cancel()
    release = Task { @MainActor [weak self] in
      try? await Task.sleep(for: Self.idle)
      guard let self, !Task.isCancelled else { return }
      self.made -= self.free.count
      self.free.removeAll()
    }
  }

  /// The rules that keep a view off the network, compiled the first time a view is made; those asking meanwhile wait for it.
  private func offlineRules() async -> WKContentRuleList? {
    if compiled { return rules }
    await withCheckedContinuation { (ready: CheckedContinuation<Void, Never>) in
      compiling.append(ready)
      guard compiling.count == 1 else { return }
      WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "page-shot-offline", encodedContentRuleList: Self.offline) { [weak self] list, _ in
        MainActor.assumeIsolated {
          guard let self else { return }
          self.rules = list
          self.compiled = true
          let all = self.compiling
          self.compiling = []
          for one in all { one.resume() }
        }
      }
    }
    return rules
  }

  private func makeView(_ rules: WKContentRuleList?) -> WKWebView {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    if let rules { config.userContentController.add(rules) }
    config.mediaTypesRequiringUserActionForPlayback = .all
    config.userContentController.addUserScript(WKUserScript(source: Self.still, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    let view = WKWebView(frame: NSRect(origin: .zero, size: Self.size), configuration: config)
    view.navigationDelegate = self
    return view
  }
}
