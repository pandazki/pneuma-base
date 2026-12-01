import AppKit
import SwiftUI
import WebKit

/// Pneuma Skills' works in the Pneuma Base desktop panel, drawn natively: a slide deck one slide at a
/// time, its canvas scaled to the panel, with the slide's title and a pager under it (the arrow keys turn
/// it too); a site as it runs, with its pages to choose from. Anything else is left to the plugin's web
/// module, `ui/preview.js`. What it is given and what it answers: PLUGINS.md 4.6.
@objc(PneumaSkillsDeskPreview)
public final class DeskPreview: NSObject {
  @MainActor @objc public func previewView(_ context: NSDictionary) -> NSView? {
    guard let data = context["data"] as? [String: Any], let base = (context["webRoot"] as? String).flatMap(URL.init(string:)),
      let pages = (data["pages"] as? [[String: Any]])?.compactMap(Page.init), !pages.isEmpty else { return nil }
    let labels = data["labels"] as? [String: String] ?? [:]
    let first = (data["initial"] as? String).flatMap { initial in pages.firstIndex { $0.file == initial } } ?? 0
    let pager = Pager(count: pages.count, at: first)
    switch data["kind"] as? String {
    case "deck":
      guard let canvas = data["canvas"] as? [String: Any], let width = (canvas["width"] as? NSNumber)?.doubleValue,
        let height = (canvas["height"] as? NSNumber)?.doubleValue, width > 0, height > 0 else { return nil }
      let query = [URLQueryItem(name: "canvas", value: "1")] + ["theme", "root"].compactMap { key in (canvas[key] as? String).map { URLQueryItem(name: key, value: $0) } }
      let site = Site(base: base, pages: pages, query: query)
      return Host(pager: pager, rootView: AnyView(DeckView(pager: pager, site: site, canvas: CGSize(width: width, height: height), labels: labels)))
    case "site":
      return Host(pager: nil, rootView: AnyView(SiteView(pager: pager, site: Site(base: base, pages: pages, query: []), labels: labels)))
    default:
      return nil
    }
  }
}

struct Page {
  let file: String
  let title: String
  init?(_ json: [String: Any]) {
    guard let file = json["file"] as? String else { return nil }
    self.file = file
    title = json["title"] as? String ?? file
  }
}

/// A work's pages under its web root, as the server's preview route serves them.
struct Site {
  let base: URL
  let pages: [Page]
  /// What the route needs to put a slide on its canvas: its theme and content folder.
  let query: [URLQueryItem]

  func url(_ index: Int) -> URL? {
    guard pages.indices.contains(index), var parts = URLComponents(url: base, resolvingAgainstBaseURL: false) else { return nil }
    let file = pages[index].file.split(separator: "/").map { $0.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? "" }
    parts.percentEncodedPath = base.path(percentEncoded: true) + file.joined(separator: "/")
    parts.queryItems = query.isEmpty ? nil : query
    return parts.url
  }
}

@MainActor
final class Pager: ObservableObject {
  let count: Int
  @Published var page: Int
  init(count: Int, at page: Int) { self.count = count; self.page = page }

  func turn(_ by: Int) {
    if (0..<count).contains(page + by) { page += by }
  }
}

/// The view the panel is given: with a pager, the left and right arrows turn it while its window has the keyboard.
final class Host: NSHostingView<AnyView> {
  private let pager: Pager?
  private var keys: Any?

  init(pager: Pager?, rootView: AnyView) {
    self.pager = pager
    super.init(rootView: rootView)
    sizingOptions = []
  }

  @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
  required init(rootView: AnyView) { fatalError() }

  /// Where the pager is, for VoiceOver and for the panel's checks.
  override func accessibilityValue() -> Any? { pager.map { "\($0.page + 1) / \($0.count)" } }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    if let keys { NSEvent.removeMonitor(keys) }
    keys = nil
    guard window != nil, let pager, pager.count > 1 else { return }
    keys = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
      let by = [123: -1, 124: 1][event.keyCode]
      guard let by, event.modifierFlags.isDisjoint(with: [.command, .option, .control, .shift]) else { return event }
      let window = event.window
      let turned = MainActor.assumeIsolated {
        guard let self, window === self.window else { return false }
        pager.turn(by)
        return true
      }
      return turned ? nil : event
    }
  }
}

/// One slide at a time, its whole canvas at the room's width, or its height when the room is short; under
/// it the slide's title and the pager.
struct DeckView: View {
  @ObservedObject var pager: Pager
  let site: Site
  let canvas: CGSize
  let labels: [String: String]

  var body: some View {
    GeometryReader { room in
      // The title and the pager under the slide, and a margin above and below.
      let foot: CGFloat = site.pages.count > 1 ? 84 : 40
      let width = max(1, min(room.size.width, (room.size.height - foot) * canvas.width / canvas.height))
      VStack(spacing: 10) {
        Spacer(minLength: 0)
        WebPage(url: site.url(pager.page), canvas: canvas, base: site.base)
          .frame(width: width, height: width * canvas.height / canvas.width)
          .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        Text(site.pages[pager.page].title)
          .font(.system(size: 12, weight: .medium)).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)
          .padding(.horizontal, 12)
        if site.pages.count > 1 {
          HStack(spacing: 2) {
            Arrow(symbol: "chevron.left", help: labels["previous"] ?? "", off: pager.page == 0) { pager.turn(-1) }
            PageMenu(pager: pager, site: site, help: labels["choose"] ?? "") {
              Text("\(pager.page + 1) / \(site.pages.count)").font(.system(size: 12, weight: .medium)).monospacedDigit().frame(minWidth: 44)
            }
            Arrow(symbol: "chevron.right", help: labels["next"] ?? "", off: pager.page == site.pages.count - 1) { pager.turn(1) }
          }
          .padding(.horizontal, 4)
          .glassEffect(.regular.interactive(), in: Capsule())
        }
        Spacer(minLength: 0)
      }
      .frame(maxWidth: .infinity)
    }
  }
}

/// A site as it runs, in all the room; with more than one page, the page chosen at its foot.
struct SiteView: View {
  @ObservedObject var pager: Pager
  let site: Site
  let labels: [String: String]

  var body: some View {
    WebPage(url: site.url(pager.page), canvas: nil, base: site.base)
      .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
      .overlay(alignment: .bottom) {
        if site.pages.count > 1 {
          PageMenu(pager: pager, site: site, help: labels["pages"] ?? "") {
            HStack(spacing: 6) {
              Text(site.pages[pager.page].title).lineLimit(1).truncationMode(.middle)
              Image(systemName: "chevron.up.chevron.down").font(.system(size: 9, weight: .semibold)).foregroundStyle(.secondary)
            }
            .font(.system(size: 12, weight: .medium))
            .padding(.horizontal, 10)
          }
          .frame(maxWidth: 240)
          .glassEffect(.regular.interactive(), in: Capsule())
          .padding(10)
        }
      }
  }
}

/// The work's pages by number and title, the one shown checked.
struct PageMenu<Label: View>: View {
  @ObservedObject var pager: Pager
  let site: Site
  let help: String
  @ViewBuilder let label: () -> Label

  var body: some View {
    Menu {
      ForEach(site.pages.indices, id: \.self) { i in
        Toggle("\(i + 1)  \(site.pages[i].title)", isOn: Binding(get: { pager.page == i }, set: { if $0 { pager.page = i } }))
      }
    } label: {
      label().frame(height: 28).contentShape(Rectangle())
    }
    .menuStyle(.button)
    .buttonStyle(.plain)
    .menuIndicator(.hidden)
    .fixedSize(horizontal: true, vertical: false)
    .help(help)
    .accessibilityLabel(help)
  }
}

/// A pager's arrow: at an end it stays, greyed.
struct Arrow: View {
  let symbol: String
  let help: String
  let off: Bool
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      Image(systemName: symbol).font(.system(size: 12, weight: .semibold)).frame(width: 28, height: 28).contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .disabled(off)
    .opacity(off ? 0.35 : 1)
    .help(help)
    .accessibilityLabel(help)
  }
}

/// A page of the work from the preview route, shown once it has drawn. A link inside the work's web root
/// is followed in place; one that leaves it opens in the browser.
struct WebPage: NSViewRepresentable {
  let url: URL?
  /// A slide's canvas: the page is laid out at its size and drawn at the size it is given.
  let canvas: CGSize?
  let base: URL

  func makeCoordinator() -> Guard { Guard(base: base) }

  func makeNSView(context: Context) -> NSView {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    // Nothing is dragged out of the desktop panel: a press on a picture or a link stays in the page.
    config.userContentController.addUserScript(WKUserScript(source: "addEventListener('dragstart', e => e.preventDefault(), true)", injectionTime: .atDocumentStart, forMainFrameOnly: false))
    let web = WKWebView(frame: .zero, configuration: config)
    web.navigationDelegate = context.coordinator
    web.uiDelegate = context.coordinator
    web.setValue(false, forKey: "drawsBackground")
    web.allowsMagnification = false
    web.alphaValue = 0
    context.coordinator.web = web
    return canvas.map { Scaled(web, at: $0) } ?? web
  }

  func updateNSView(_ view: NSView, context: Context) {
    if let url, let web = context.coordinator.web, context.coordinator.shown != url {
      context.coordinator.shown = url
      web.load(URLRequest(url: url))
    }
  }

  /// A web view laid out at the canvas's size and drawn at its own: the slide shrinks as a picture does.
  /// A zoomed page would not: WebKit keeps text it zooms out from shrinking under 9 points, and a small
  /// slide's text would grow out of its places.
  final class Scaled: NSView {
    private let canvas: CGSize
    init(_ web: WKWebView, at canvas: CGSize) {
      self.canvas = canvas
      super.init(frame: .zero)
      web.frame = CGRect(origin: .zero, size: canvas)
      addSubview(web)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override var isFlipped: Bool { true }

    override func setFrameSize(_ size: NSSize) {
      super.setFrameSize(size)
      setBoundsSize(canvas)
    }
  }

  @MainActor final class Guard: NSObject, WKNavigationDelegate, WKUIDelegate {
    let base: URL
    var shown: URL?
    weak var web: WKWebView?
    init(base: URL) { self.base = base }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
      guard let url = action.request.url else { return .cancel }
      if url.host == base.host, url.port == base.port, url.path(percentEncoded: true).hasPrefix(base.path(percentEncoded: true)) { return .allow }
      // What a page embeds in its own frames loads; a link followed in one leaves.
      if action.targetFrame?.isMainFrame == false, action.navigationType != .linkActivated, ["http", "https", "about"].contains(url.scheme ?? "") { return .allow }
      leave(url, action)
      return .cancel
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
      if let url = action.request.url { leave(url, action) }
      return nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
      guard webView.alphaValue == 0 else { return }
      NSAnimationContext.runAnimationGroup { $0.duration = 0.16; webView.animator().alphaValue = 1 }
    }

    private func leave(_ url: URL, _ action: WKNavigationAction) {
      if action.navigationType == .linkActivated, ["http", "https"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) }
    }
  }
}
