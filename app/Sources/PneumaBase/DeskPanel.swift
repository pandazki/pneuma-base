import AppKit
import SwiftUI

/// The desktop panel: the library's latest items and the latest rows of what happened, drawn natively
/// in pieces of the system's liquid glass, on the desktop at the system widgets' level: under every
/// window, on every space, out of the window cycle. It draws the kernel's `desk` page, asked of the
/// library's server: a table's rows as item tiles (each its Quick Look thumbnail, a site its
/// index.html's), a feed's rows as lines. It comes in three sizes, chosen in its context menu; the
/// pieces flow into their places, out of and into each other, as the size changes. Any part of it that
/// is not a control or a tile moves it, and it opens where it was left. Files dropped on it go to the library;
/// a tile dragged out gives other applications a copy; a click opens what it names in the main window.
/// It asks the server again when the library changes while it can be seen, and once it is seen again.
/// The glass is macOS 26's: before that there is no desktop panel.
@MainActor
final class DeskPanel: NSObject, NSWindowDelegate {
  static var supported: Bool { if #available(macOS 26.0, *) { true } else { false } }
  /// The window holds the largest size; a smaller one stands in its top-right corner, the rest of it clear.
  static let room = NSSize(width: DeskSize.large.width, height: DeskSize.large.height)
  /// Above the desktop's icons and under every window.
  private static let level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopIconWindow)) + 1)
  private static let autosave = "PneumaBaseDesk"
  private var panel: NSPanel?
  private let model: DeskModel

  /// Files dropped on the panel.
  var onFiles: (([URL]) -> Void)? {
    get { model.onFiles }
    set { model.onFiles = newValue }
  }
  /// Where files dropped now would go, as the panel says it while they are over it.
  var dropTarget: (() -> String)? {
    get { model.dropTarget }
    set { model.dropTarget = newValue }
  }
  /// What the panel asks of the app: open the main window, on a link when one is given; choose files to add.
  var onMessage: (([String: Any]) -> Void)? {
    get { model.onMessage }
    set { model.onMessage = newValue }
  }
  /// Library paths as files of this machine, for the thumbnails and a drag out.
  var resolve: (([String]) async -> [LocalFile])? {
    get { model.resolve }
    set { model.resolve = newValue }
  }
  /// The current library's folder: its name heads the panel, and the thumbnails are kept by it.
  var library: (() -> URL?)? {
    get { model.library }
    set { model.library = newValue }
  }
  /// The size shown, and what is told when the context menu chooses another.
  var size: DeskSize {
    get { model.size }
    set { model.size = newValue }
  }
  var onSize: ((DeskSize) -> Void)? {
    get { model.onSize }
    set { model.onSize = newValue }
  }
  /// With hooks a drag out is only logged: a check has no pointer to drag with.
  var hooks: Bool {
    get { model.hooks }
    set { model.hooks = newValue }
  }

  init(config: Config) {
    model = DeskModel(thumbnails: Thumbnails(config: config))
  }

  var isShown: Bool { panel?.isVisible ?? false }
  var windowForTest: NSWindow? { panel }

  func show() {
    guard #available(macOS 26.0, *) else { return }
    let panel = self.panel ?? makePanel()
    panel.appearance = NSApp.appearance
    panel.orderFrontRegardless()
    Log.line("desk: shown")
    model.reload()
  }

  func hide() {
    guard let panel, panel.isVisible else { return }
    panel.orderOut(nil)
    Log.line("desk: hidden")
  }

  /// The server of the current library, at a new address: the panel asks it from now on.
  func serverReady(_ address: URL) {
    model.address = address
    if isShown { model.reload() }
  }

  /// No library any more: nothing to show until there is one.
  func forget() {
    hide()
    model.address = nil
    model.clear()
  }

  /// The library changed: asked again now if the panel can be seen, else once it is.
  func changed() {
    guard isShown else { return }
    if panel?.occlusionState.contains(.visible) == true { model.reload() } else { model.stale = true }
  }

  func followAppearance() { panel?.appearance = NSApp.appearance }

  func windowDidChangeOcclusionState(_ notification: Notification) {
    guard panel?.occlusionState.contains(.visible) == true, model.stale else { return }
    model.reload()
  }

  /// With hooks: the panel's bottom-left corner at a point of the screens, as dragging it would put it.
  func moveForTest(to point: NSPoint) { panel?.setFrameOrigin(point) }

  /// With hooks: the size chosen as its context menu chooses it.
  func sizeForTest(_ word: String) { if let size = DeskSize(rawValue: word) { model.size = size } }

  /// What the panel shows, in words, for verify.sh: its size, the library, each tile and each line.
  func textForTest(to file: URL) {
    let lines = [model.size.rawValue, model.name] + model.tiles.map { "\($0.path) · \($0.mark.name) · \($0.origin)" } + model.lines.map { "\($0.mark.name) · \($0.act ?? "") · \($0.title)" }
    try? (lines.joined(separator: "\n") + "\n").write(to: file, atomically: true, encoding: .utf8)
    Log.line("text: wrote \(file.lastPathComponent)")
  }

  @available(macOS 26.0, *)
  private func makePanel() -> NSPanel {
    let frame = NSRect(origin: .zero, size: Self.room)
    let panel = NSPanel(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    panel.isOpaque = false
    panel.backgroundColor = .clear
    // The glass draws its own depth; a window shadow would not follow the pieces as they flow.
    panel.hasShadow = false
    panel.level = Self.level
    panel.isReleasedWhenClosed = false
    panel.hidesOnDeactivate = false
    panel.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle]
    panel.delegate = self
    let host = DeskHost(rootView: AnyView(DeskView(model: model)))
    host.model = model
    host.sizingOptions = []
    host.frame = frame
    model.host = host
    panel.contentView = host
    if panel.setFrameUsingName(Self.autosave) {
      // A frame kept at another size keeps its top-right corner, where the panel's pieces stand.
      let kept = panel.frame
      panel.setFrame(NSRect(x: kept.maxX - Self.room.width, y: kept.maxY - Self.room.height, width: Self.room.width, height: Self.room.height), display: false)
    } else if let screen = NSScreen.main {
      let visible = screen.visibleFrame
      panel.setFrameOrigin(NSPoint(x: visible.maxX - Self.room.width - 24, y: visible.maxY - Self.room.height - 24))
    }
    panel.setFrameAutosaveName(Self.autosave)
    self.panel = panel
    return panel
  }
}

/// The panel's three sizes, each laid out for itself.
enum DeskSize: String, CaseIterable, Codable {
  case small, medium, large

  var width: CGFloat { self == .small ? 220 : 360 }
  var height: CGFloat {
    switch self {
    case .small: 244
    case .medium: 268
    case .large: 560
    }
  }
  var word: String {
    switch self {
    case .small: L("小")
    case .medium: L("中")
    case .large: L("大")
    }
  }
  /// How many tiles stand in it, and how many columns they make.
  var tiles: Int { self == .small ? 1 : self == .medium ? 3 : 4 }
  var columns: Int { self == .small ? 1 : self == .medium ? 3 : 2 }
  /// How many lines of what happened it has.
  var lines: Int { self == .small ? 1 : self == .medium ? 2 : 4 }
  var thumbnail: CGFloat { self == .small ? 104 : self == .medium ? 62 : 92 }
}

/// Who did something, as the panel draws them: an agent's product icon, its letters, or the owner.
struct DeskMark {
  let name: String
  let owner: Bool
  let product: String?
}

struct DeskTile: Identifiable {
  let id: String
  let path: String
  let bundle: Bool
  let token: String?
  let mark: DeskMark
  let origin: String
  let at: Date?
  let link: [String: Any]?
  var name: String { (path as NSString).lastPathComponent }
}

struct DeskLine: Identifiable {
  let id: String
  let mark: DeskMark
  let act: String?
  /// The item's name, or what the row is about, or its whole sentence.
  let title: String
  let sentence: String
  let at: Date?
  let link: [String: Any]?
}

@MainActor
final class DeskModel: ObservableObject {
  @Published var size: DeskSize = .large {
    didSet { if size != oldValue { onSize?(size) } }
  }
  @Published private(set) var name = ""
  @Published private(set) var tiles: [DeskTile] = []
  @Published private(set) var lines: [DeskLine] = []
  @Published private(set) var tilesEmpty = ""
  @Published private(set) var linesEmpty = ""
  @Published private(set) var images: [String: NSImage] = [:]
  @Published var dropping = false

  var address: URL?
  var stale = false
  var onFiles: (([URL]) -> Void)?
  var dropTarget: (() -> String)?
  var onMessage: (([String: Any]) -> Void)?
  var resolve: (([String]) async -> [LocalFile])?
  var library: (() -> URL?)?
  var onSize: ((DeskSize) -> Void)?
  var hooks = false
  weak var host: NSView?

  private let thumbnails: Thumbnails
  private let dragSource = FileDragSource()
  /// Each tile's file on this machine, by its path, for a drag out.
  private var files: [String: URL] = [:]
  /// The agent products and the names they go by, from the server's state.
  private var products: [(product: String, names: [String])] = []
  private var loading = false
  private var again = false
  /// Where the pointer holds the panel while it is moved, from its bottom-left corner.
  private var held: NSPoint?

  init(thumbnails: Thumbnails) { self.thumbnails = thumbnails }

  func clear() {
    tiles = []
    lines = []
    images = [:]
    files = [:]
    products = []
  }

  /// Asks the server for the desk page; a reload asked while one runs runs once after it.
  func reload() {
    stale = false
    if loading { again = true; return }
    loading = true
    Task {
      await load()
      loading = false
      if again {
        again = false
        reload()
      }
    }
  }

  private func load() async {
    guard let address else { return }
    name = library?()?.lastPathComponent ?? ""
    if products.isEmpty, let state = await get(address, "/api/state"), let marks = state["agentMarks"] as? [[String: Any]] {
      products = marks.compactMap { m in (m["product"] as? String).map { ($0, (m["names"] as? [String]) ?? []) } }
    }
    guard let page = await get(address, "/api/view", ["view": "desk"]), page["outcome"] as? String == "shown" else { return }
    let blocks = Self.flat(page["blocks"] as? [[String: Any]] ?? [])
    let table = blocks.first { $0["kind"] as? String == "table" }
    let feed = blocks.first { $0["kind"] as? String == "feed" }
    tilesEmpty = table?["empty"] as? String ?? ""
    linesEmpty = feed?["empty"] as? String ?? ""
    tiles = (table?["rows"] as? [[String: Any]] ?? []).compactMap(tile)
    lines = (feed?["groups"] as? [[String: Any]] ?? []).flatMap(Self.rows).compactMap(line)
    await look()
  }

  /// The tiles' files on this machine, and their thumbnails: a site's from its index.html when it has one.
  private func look() async {
    guard let resolve, let library = library?() else { return }
    let sites = tiles.filter(\.bundle).map { "\($0.path)/index.html" }
    let found = Dictionary(await resolve(tiles.map(\.path) + sites).map { ($0.place, $0) }) { a, _ in a }
    files = Dictionary(uniqueKeysWithValues: tiles.compactMap { t in found[t.path].map { (t.path, $0.url) } })
    let jobs = tiles.compactMap { t -> Thumbnails.Job? in
      guard images[key(t)] == nil, let file = (t.bundle ? found["\(t.path)/index.html"] : nil) ?? found[t.path] else { return nil }
      return Thumbnails.Job(path: key(t), token: t.token, file: file)
    }
    guard !jobs.isEmpty else { return }
    _ = await thumbnails.make(jobs, library: realPath(library), px: 480) { [weak self] job, src in
      guard let comma = src.firstIndex(of: ","), let data = Data(base64Encoded: String(src[src.index(after: comma)...])), let image = NSImage(data: data) else { return }
      self?.images[job.path] = image
    }
  }

  func key(_ tile: DeskTile) -> String { "\(tile.path)\u{0}\(tile.token ?? "")" }

  func open(_ link: [String: Any]?) {
    onMessage?(link.map { ["type": "open", "link": $0] } ?? ["type": "open"])
  }

  func choose() {
    onMessage?(["type": "choose", "to": (dropTarget?() ?? "inbox/").trimmingCharacters(in: CharacterSet(charactersIn: "/"))])
  }

  /// A press dragged where no piece takes it moves the panel: it follows the pointer from where it was held.
  func follow() {
    guard let window = host?.window else { return }
    let pointer = NSEvent.mouseLocation
    let held = self.held ?? NSPoint(x: pointer.x - window.frame.minX, y: pointer.y - window.frame.minY)
    self.held = held
    window.setFrameOrigin(NSPoint(x: pointer.x - held.x, y: pointer.y - held.y))
  }

  func release() { held = nil }

  /// A tile dragged out, from the pointer, its file as a copy.
  func dragOut(_ tile: DeskTile) {
    guard let url = files[tile.path] else { return Log.line("desk drag: no file for \(tile.path)") }
    Log.line("desk drag: offers \(url.absoluteString) as copy")
    guard !hooks, let host, let event = NSApp.currentEvent, [.leftMouseDown, .leftMouseDragged].contains(event.type) else { return }
    let p = host.convert(event.locationInWindow, from: nil)
    let item = NSDraggingItem(pasteboardWriter: url as NSURL)
    item.setDraggingFrame(NSRect(x: p.x - 24, y: p.y - 24, width: 48, height: 48), contents: NSWorkspace.shared.icon(forFile: url.path))
    host.beginDraggingSession(with: [item], event: event, source: dragSource)
  }

  // MARK: The page's answer

  private static func flat(_ blocks: [[String: Any]]) -> [[String: Any]] {
    blocks.flatMap { b in [b] + (b["kind"] as? String == "section" ? flat(b["blocks"] as? [[String: Any]] ?? []) : []) }
  }

  private static func rows(_ group: [String: Any]) -> [[String: Any]] {
    (group["rows"] as? [[String: Any]] ?? []) + (group["groups"] as? [[String: Any]] ?? []).flatMap(rows)
  }

  private static let iso: ISO8601DateFormatter = {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return f
  }()

  private static func date(_ value: Any?) -> Date? { (value as? String).flatMap { iso.date(from: $0) } }

  private func tile(_ row: [String: Any]) -> DeskTile? {
    guard let place = row["place"] as? [String: Any], let path = place["path"] as? String else { return nil }
    let cells = row["cells"] as? [String: [String: Any]] ?? [:]
    return DeskTile(
      id: row["key"] as? String ?? path, path: path, bundle: place["kind"] as? String == "bundle", token: place["token"] as? String,
      mark: mark(cells["who"]?["actor"], text: cells["who"]?["text"] as? String), origin: cells["origin"]?["text"] as? String ?? "",
      at: Self.date(cells["at"]?["at"]), link: row["link"] as? [String: Any])
  }

  private func line(_ row: [String: Any]) -> DeskLine? {
    guard let key = row["key"] as? String else { return nil }
    let sentence = row["text"] as? String ?? ""
    let title = (row["path"] as? String).map { ($0 as NSString).lastPathComponent } ?? row["name"] as? String ?? sentence
    return DeskLine(id: key, mark: mark(row["actor"], text: nil), act: row["act"] as? String, title: title, sentence: sentence, at: Self.date(row["at"]), link: row["link"] as? [String: Any])
  }

  /// An actor as the page marks it: the owner, an agent by its product when its name names one, or a plugin by its name.
  private func mark(_ actor: Any?, text: String?) -> DeskMark {
    guard let actor = actor as? [String: Any] else { return DeskMark(name: (actor as? String) ?? text ?? "", owner: false, product: nil) }
    let name = actor["name"] as? String ?? text ?? ""
    if actor["kind"] as? String == "owner" { return DeskMark(name: name, owner: true, product: nil) }
    return DeskMark(name: text ?? name, owner: false, product: product(of: name))
  }

  /// The product a name goes by, matched whole, then by its first word, as the page matches it.
  private func product(of name: String) -> String? {
    let lower = name.lowercased()
    let first = lower.split(whereSeparator: { !($0.isLetter || $0.isNumber) }).first.map(String.init) ?? ""
    return products.first { $0.names.contains(lower) }?.product ?? products.first { $0.names.contains(first) }?.product
  }

  private func get(_ address: URL, _ path: String, _ query: [String: String] = [:]) async -> [String: Any]? {
    guard var parts = URLComponents(url: address, resolvingAgainstBaseURL: false) else { return nil }
    let token = parts.queryItems?.first { $0.name == "token" }
    parts.path = path
    parts.queryItems = query.map { URLQueryItem(name: $0.key, value: $0.value) } + (token.map { [$0] } ?? [])
    guard let url = parts.url, let (data, _) = try? await URLSession.shared.data(from: url) else { return nil }
    return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
  }
}

/// The panel's view: it takes drops, hands a tile's drag out to the system, and acts on the first click
/// though the panel is never the key window.
final class DeskHost: NSHostingView<AnyView> {
  weak var model: DeskModel?

  required init(rootView: AnyView) {
    super.init(rootView: rootView)
    registerForDraggedTypes([.fileURL])
  }

  @MainActor @preconcurrency required dynamic init?(coder: NSCoder) { nil }

  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

  private func files(_ info: NSDraggingInfo) -> [URL] {
    info.draggingPasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
  }

  /// Files over the size shown, from outside: a tile's own drag coming back over it is no drop.
  private func takes(_ info: NSDraggingInfo) -> Bool {
    guard !(info.draggingSource is FileDragSource), !files(info).isEmpty, let size = model?.size else { return false }
    let p = convert(info.draggingLocation, from: nil)
    let top = isFlipped ? p.y : bounds.height - p.y
    return p.x >= bounds.width - size.width && top <= size.height
  }

  private func over(_ info: NSDraggingInfo) -> NSDragOperation {
    let takes = takes(info)
    if model?.dropping != takes { model?.dropping = takes }
    return takes ? .copy : []
  }

  override func draggingEntered(_ info: NSDraggingInfo) -> NSDragOperation { over(info) }
  override func draggingUpdated(_ info: NSDraggingInfo) -> NSDragOperation { over(info) }
  override func draggingExited(_ info: NSDraggingInfo?) { model?.dropping = false }
  override func prepareForDragOperation(_ info: NSDraggingInfo) -> Bool { takes(info) }

  override func performDragOperation(_ info: NSDraggingInfo) -> Bool {
    model?.dropping = false
    guard takes(info) else { return false }
    model?.onFiles?(files(info))
    return true
  }

  override func concludeDragOperation(_ info: NSDraggingInfo?) { model?.dropping = false }
}

// MARK: The pieces

private let spacing: CGFloat = 12
private let pad: CGFloat = 12

@available(macOS 26.0, *)
struct DeskView: View {
  @ObservedObject var model: DeskModel
  @Namespace private var glass

  var body: some View {
    let size = model.size
    ZStack(alignment: .topTrailing) {
      Color.clear
      TimelineView(.periodic(from: .now, by: 60)) { _ in
        GlassEffectContainer(spacing: spacing) {
          VStack(alignment: .trailing, spacing: spacing) {
            if size != .small { header }
            tilesPart(size)
            bottom(size)
          }
          .padding(pad)
          .frame(width: size.width, height: size.height, alignment: .top)
        }
        .background(Color.white.opacity(0.001))
        .contentShape(Rectangle())
        .gesture(DragGesture(minimumDistance: 3).onChanged { _ in model.follow() }.onEnded { _ in model.release() })
        .contextMenu { menu }
        .overlay(alignment: .top) { dropNote }
      }
    }
    .animation(.spring(response: 0.55, dampingFraction: 0.78), value: model.size)
    .animation(.spring(response: 0.35, dampingFraction: 0.7), value: model.dropping)
  }

  @ViewBuilder private var menu: some View {
    Picker(L("尺寸"), selection: $model.size) {
      ForEach(DeskSize.allCases, id: \.self) { Text($0.word).tag($0) }
    }
    .pickerStyle(.inline)
    Divider()
    Button(L("打开主窗口")) { model.open(nil) }
  }

  private var header: some View {
    HStack(spacing: 10) {
      Text(model.name).font(.system(size: 15, weight: .semibold)).lineLimit(1)
        .help(L("打开主窗口"))
        .accessibilityAddTraits(.isButton)
        .onTapGesture { model.open(["view": "home", "params": [String: String](), "target": "main"]) }
      Spacer(minLength: 6)
      HStack(spacing: -6) {
        ForEach(agents, id: \.name) { Avatar(mark: $0, size: 24).overlay(Circle().stroke(.white.opacity(0.45), lineWidth: 1)) }
      }
      Button { model.open(nil) } label: { Image(systemName: "macwindow").font(.system(size: 13)) }
        .buttonStyle(.plain)
        .foregroundStyle(.secondary)
        .help(L("打开主窗口"))
        .accessibilityLabel(L("打开主窗口"))
    }
    .padding(.horizontal, 18)
    .frame(height: 46)
    .glassEffect(.clear, in: Capsule())
    .glassEffectID("header", in: glass)
  }

  /// The agents of the tiles and lines shown, each once, at most three.
  private var agents: [DeskMark] {
    var seen = Set<String>()
    return (model.tiles.map(\.mark) + model.lines.map(\.mark)).filter { !$0.owner && seen.insert($0.name).inserted }.prefix(3).map { $0 }
  }

  @ViewBuilder private func tilesPart(_ size: DeskSize) -> some View {
    let shown = Array(model.tiles.prefix(size.tiles))
    if shown.isEmpty {
      Text(model.tilesEmpty).font(.system(size: 12)).foregroundStyle(.secondary)
        .frame(maxWidth: .infinity, minHeight: 80)
        .glassEffect(.clear, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .glassEffectID("empty", in: glass)
    } else {
      LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: spacing), count: size.columns), spacing: spacing) {
        ForEach(shown) { tile in
          TileView(model: model, tile: tile, thumbnail: size.thumbnail, compact: size == .medium)
            .glassEffectID(tile.id, in: glass)
        }
      }
    }
  }

  @ViewBuilder private func bottom(_ size: DeskSize) -> some View {
    HStack(alignment: .bottom, spacing: spacing) {
      let shown = Array(model.lines.prefix(size.lines))
      if size == .small {
        if let first = shown.first {
          LineView(model: model, line: first, compact: true)
            .padding(.horizontal, 12)
            .frame(maxWidth: .infinity, minHeight: 44)
            .glassEffect(.clear.interactive(), in: Capsule())
            .glassEffectID("lines", in: glass)
        } else {
          Spacer()
        }
      } else {
        VStack(alignment: .leading, spacing: 9) {
          if shown.isEmpty { Text(model.linesEmpty).font(.system(size: 12)).foregroundStyle(.secondary) }
          ForEach(shown) { LineView(model: model, line: $0) }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .glassEffect(.clear, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
        .glassEffectID("lines", in: glass)
      }
      well(size == .small ? 44 : 64)
    }
  }

  private func well(_ diameter: CGFloat) -> some View {
    Button { model.choose() } label: {
      Image(systemName: model.dropping ? "arrow.down" : "plus")
        .font(.system(size: diameter * 0.34, weight: .medium))
        .frame(width: diameter, height: diameter)
        .contentShape(Circle())
    }
    .buttonStyle(.plain)
    .glassEffect(model.dropping ? .clear.tint(.accentColor.opacity(0.55)).interactive() : .clear.interactive(), in: Circle())
    .glassEffectID("well", in: glass)
    .scaleEffect(model.dropping ? 1.18 : 1)
    .help(L("添加到资料库"))
    .accessibilityLabel(L("添加到资料库"))
  }

  @ViewBuilder private var dropNote: some View {
    if model.dropping {
      Text(L("松开以添加到 {0}，标记为我导入", model.dropTarget?() ?? "inbox/"))
        .font(.system(size: 12, weight: .medium))
        .padding(.horizontal, 14)
        .frame(height: 32)
        .glassEffect(.clear.tint(.accentColor.opacity(0.35)), in: Capsule())
        .padding(.top, pad + 7)
        .transition(.opacity.combined(with: .scale(scale: 0.9)))
    }
  }
}

@available(macOS 26.0, *)
private struct TileView: View {
  @ObservedObject var model: DeskModel
  let tile: DeskTile
  let thumbnail: CGFloat
  let compact: Bool
  @State private var dragging = false

  var body: some View {
    VStack(alignment: .leading, spacing: compact ? 5 : 7) {
      picture
        .frame(maxWidth: .infinity)
        .frame(height: thumbnail)
        .clipShape(RoundedRectangle(cornerRadius: compact ? 11 : 14, style: .continuous))
        .overlay(alignment: .bottomTrailing) { Avatar(mark: tile.mark, size: compact ? 18 : 22).padding(compact ? 4 : 6) }
      Text(tile.name).font(.system(size: compact ? 11 : 12.5, weight: .semibold)).lineLimit(1)
      if !compact {
        Text([tile.origin, tile.at.map(ago)].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
          .font(.system(size: 10.5)).foregroundStyle(.secondary).lineLimit(1)
      }
    }
    .padding(compact ? 7 : 9)
    .glassEffect(.clear.interactive(), in: RoundedRectangle(cornerRadius: compact ? 18 : 22, style: .continuous))
    .contentShape(RoundedRectangle(cornerRadius: 22))
    .help(tile.path)
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isButton)
    .onTapGesture { model.open(tile.link) }
    .gesture(
      DragGesture(minimumDistance: 4)
        .onChanged { _ in
          if !dragging {
            dragging = true
            model.dragOut(tile)
          }
        }
        .onEnded { _ in dragging = false }
    )
  }

  @ViewBuilder private var picture: some View {
    if let image = model.images[model.key(tile)] {
      Image(nsImage: image).resizable().aspectRatio(contentMode: .fill)
    } else {
      Image(systemName: tile.bundle ? "globe" : "doc.text").font(.system(size: 26)).foregroundStyle(.secondary)
    }
  }
}

@available(macOS 26.0, *)
private struct LineView: View {
  @ObservedObject var model: DeskModel
  let line: DeskLine
  /// In the small size the line is its mark and its title; the rest is in its help.
  var compact = false

  var body: some View {
    HStack(spacing: 8) {
      Avatar(mark: line.mark, size: 20)
      if !compact { Image(systemName: ACT_ICONS[line.act ?? ""] ?? "circle.fill").font(.system(size: 10, weight: .semibold)).foregroundStyle(.secondary) }
      Text(line.title).font(.system(size: 12, weight: .medium)).lineLimit(1)
      Spacer(minLength: 4)
      if !compact, let at = line.at { Text(ago(at)).font(.system(size: 10.5)).foregroundStyle(.secondary).lineLimit(1).fixedSize() }
    }
    .contentShape(Rectangle())
    .help(line.sentence)
    .onTapGesture { if let link = line.link { model.open(link) } }
  }
}

/// A mark: the agent's product icon on white, the owner's word, or the first letters of a name.
private struct Avatar: View {
  let mark: DeskMark
  let size: CGFloat

  var body: some View {
    // Flattened: on glass the system blends what is drawn toward the glass's own tone, and a mark over a
    // white thumbnail would fade into it in the dark appearance.
    picture.drawingGroup().help(mark.name)
  }

  @ViewBuilder private var picture: some View {
    if let product = mark.product, let url = Bundle.main.url(forResource: product, withExtension: "svg", subdirectory: "agents"), let icon = NSImage(contentsOf: url) {
      Image(nsImage: icon).resizable().scaledToFit().padding(size * 0.15)
        .frame(width: size, height: size).background(Circle().fill(.white)).clipShape(Circle())
    } else {
      Text(mark.owner ? mark.name : String(mark.name.prefix(2)).uppercased())
        .font(.system(size: size * (mark.owner && mark.name.count > 1 ? 0.36 : 0.45), weight: .semibold))
        .foregroundStyle(.white)
        .frame(width: size, height: size)
        .background(Circle().fill(mark.owner ? Color.indigo : Color.teal))
    }
  }
}

/// Each act of a feed row as its symbol.
private let ACT_ICONS: [String: String] = [
  "generated": "sparkles", "imported": "arrow.down.to.line", "changed": "pencil", "moved": "arrow.right", "archived": "archivebox",
  "restored": "arrow.uturn.backward", "note": "text.bubble", "decision": "checkmark.seal", "task": "flag", "basis": "link",
  "removed": "trash", "command": "terminal", "request": "questionmark.bubble", "created": "plus", "on": "globe",
  "off": "network.slash", "connected": "link", "disconnected": "bolt.horizontal", "granted": "key", "revoked": "lock",
  "installed": "square.and.arrow.down", "uninstalled": "trash", "set": "gearshape", "synced": "arrow.triangle.2.circlepath",
  "exported": "square.and.arrow.up", "declined": "xmark", "hidden": "eye.slash", "shown": "eye",
]

/// How long ago, in the app's language: 「3 分钟前」, 「3 min. ago」, 「3 分前」.
@MainActor private func ago(_ date: Date) -> String {
  let f = RelativeDateTimeFormatter()
  f.unitsStyle = .short
  f.dateTimeStyle = .named
  f.locale = Locale(identifier: Speech.spoken == .zh ? "zh-Hans" : Speech.spoken.rawValue)
  return f.localizedString(for: date, relativeTo: .now)
}
