import AVKit
import AppKit
import ImageIO
import PDFKit
import Quartz
import SwiftUI
import UniformTypeIdentifiers

/// The desktop panel: the library's latest items and the latest rows of what happened, drawn natively
/// in pieces of the system's liquid glass, on the desktop at the system widgets' level: under every
/// window, on every space, out of the window cycle. It draws the kernel's `desk` page, asked of the
/// library's server: a table's rows as item tiles (each its Quick Look thumbnail, a site its
/// index.html's), a feed's rows as lines. It comes in three sizes, chosen in its context menu; the
/// pieces flow into their places, out of and into each other, as the size changes. Any part of it that
/// is not a control or a tile moves it, and it opens where it was left. Files dropped on it go to the library;
/// a tile dragged out gives other applications a copy. A tile clicked opens in the panel, at its size: its
/// glass grows over the others, which flow into it; from there it goes back, or on to the main window or
/// its default application, and no further.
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

  /// Files to add, dropped on the panel or chosen from it: the app tells each file's place in the library
  /// once it is added, nil when it could not be, in their order.
  var onFiles: (([URL], @escaping (Int, String?) -> Void) -> Void)? {
    get { model.onFiles }
    set { model.onFiles = newValue }
  }
  /// The system's panel for choosing files to add, which hands back the ones chosen.
  var chooseFiles: ((@escaping ([URL]) -> Void) -> Void)? {
    get { model.chooseFiles }
    set { model.chooseFiles = newValue }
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

  /// With hooks: a tile opened in the panel as a click opens it, by its path; `back` as its back button.
  func openForTest(_ path: String) {
    if let tile = model.tiles.first(where: { $0.path == path }) { model.show(tile) } else { Log.line("desk: no tile \(path)") }
  }

  func backForTest() { model.close() }

  /// With hooks: the open tile's 在默认应用中打开.
  func launchForTest() { if let tile = model.opened { model.launch(tile) } else { Log.line("desk: nothing open") } }

  /// With hooks: files dropped on the panel, through the same code as a drop; files held over it, or none.
  func dropForTest(_ files: [URL]) { model.take(files) }
  func hoverForTest(_ files: [URL]?) { model.hover(files) }

  /// What the panel shows, in words, for verify.sh: its size, the library, each tile and each line, and
  /// what is open in it.
  func textForTest(to file: URL) {
    let opened = model.opened.map { ["opened: \($0.path) · \(model.content?.word ?? "loading")"] } ?? []
      + (model.incoming.map { ["incoming: \($0.phase) \($0.added)/\($0.files.count)"] } ?? [])
    let lines = [model.size.rawValue, model.name] + opened + model.tiles.map { "\($0.path) · \($0.mark.name) · \($0.origin)" } + model.lines.map { "\($0.mark.name) · \($0.act ?? "") · \($0.title)" }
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
    // With hooks the panel keeps no frame: a check run beside the owner's app shares its defaults.
    let keeps = Config.hooksName == nil
    if keeps, panel.setFrameUsingName(Self.autosave) {
      // A frame kept at another size keeps its top-right corner, where the panel's pieces stand.
      let kept = panel.frame
      panel.setFrame(NSRect(x: kept.maxX - Self.room.width, y: kept.maxY - Self.room.height, width: Self.room.width, height: Self.room.height), display: false)
    } else if let screen = NSScreen.main {
      let visible = screen.visibleFrame
      panel.setFrameOrigin(NSPoint(x: visible.maxX - Self.room.width - 24, y: visible.maxY - Self.room.height - 24))
    }
    if keeps { panel.setFrameAutosaveName(Self.autosave) }
    self.panel = panel
    return panel
  }
}

/// The panel's three sizes, each laid out for itself.
enum DeskSize: String, CaseIterable, Codable {
  case small, medium, large

  var width: CGFloat { self == .large ? 560 : 360 }
  var height: CGFloat {
    switch self {
    case .small: 268
    case .medium: 560
    case .large: 660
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
  var tiles: Int { self == .small ? 3 : self == .medium ? 4 : 6 }
  var columns: Int { self == .medium ? 2 : 3 }
  /// How many lines of what happened it has.
  var lines: Int { self == .small ? 2 : self == .medium ? 4 : 6 }
  var thumbnail: CGFloat { self == .small ? 62 : self == .medium ? 92 : 116 }
  /// The add button's diameter.
  var well: CGFloat { self == .large ? 76 : 64 }
}

/// Who did something, as the panel draws them: an agent's product icon, its letters, or the owner.
struct DeskMark {
  let name: String
  let owner: Bool
  let product: String?
}

/// A directory item as the plugin that presents it draws it alone (`ItemCard`): its title, a file inside
/// it drawn in its place, and the place outside the library its default application opens.
struct DeskCard {
  let title: String
  let shows: String?
  let opens: String?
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
  /// The icon of its kind, when a plugin presents it.
  let icon: String?
  let card: DeskCard?
  var name: String { card?.title ?? (path as NSString).lastPathComponent }
  /// The picture a card shows, its thumbnail.
  var picture: String? {
    card?.shows.flatMap { UTType(filenameExtension: ($0 as NSString).pathExtension)?.conforms(to: .image) == true ? $0 : nil }
  }
}

/// What a tile opened in the panel shows: drawn by the panel itself when it can be, else by Quick Look.
enum DeskContent {
  case image(NSImage)
  case pdf(PDFDocument)
  case video(AVPlayer)
  case markdown([MarkdownBlock])
  /// Plain text, by its lines: only those in sight are laid out.
  case text([String])
  /// The file on this machine, for Quick Look: a site's index.html, a PDF, anything else.
  case preview(URL)
  /// A presented item with no file to show: its kind, its title and where it points.
  case card(DeskCard)
  case missing

  var word: String {
    switch self {
    case .image: "image"
    case .pdf: "pdf"
    case .video: "video"
    case .markdown: "markdown"
    case .text: "text"
    case .preview: "preview"
    case .card: "card"
    case .missing: "missing"
    }
  }
}

/// Files coming into the library through the panel: over it, then added one at a time, then added.
struct DeskIncoming {
  enum Phase { case over, adding, done }

  let files: [URL]
  var phase: Phase
  /// Each file's place in the library once it is added, by its index; "" for one that could not be.
  var placed: [Int: String] = [:]

  var added: Int { placed.values.filter { !$0.isEmpty }.count }

  enum State { case waiting, adding, added, failed }

  /// Files are added in their order: the first not yet told is the one being added.
  func state(_ i: Int) -> State {
    if let place = placed[i] { return place.isEmpty ? .failed : .added }
    return phase == .adding && i == placed.count ? .adding : .waiting
  }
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
  @Published var size: DeskSize = .medium {
    didSet { if size != oldValue { onSize?(size) } }
  }
  @Published private(set) var name = ""
  @Published private(set) var tiles: [DeskTile] = []
  @Published private(set) var lines: [DeskLine] = []
  @Published private(set) var tilesEmpty = ""
  @Published private(set) var linesEmpty = ""
  @Published private(set) var images: [String: NSImage] = [:]
  /// Files over the panel or being added through it: while there are, they fill it.
  @Published private(set) var incoming: DeskIncoming?
  /// The tile open in the panel, and what it shows once it is read.
  @Published private(set) var opened: DeskTile?
  @Published private(set) var content: DeskContent?

  var address: URL?
  var stale = false
  var onFiles: (([URL], @escaping (Int, String?) -> Void) -> Void)?
  var chooseFiles: ((@escaping ([URL]) -> Void) -> Void)?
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
  /// Counts the tiles opened: a read that finishes after another tile was opened is dropped.
  private var openings = 0
  /// What the panel reads itself, through the server, and draws: more than this is Quick Look's.
  private static let readLimit = 2 << 20
  private static let pdfLimit = 64 << 20

  init(thumbnails: Thumbnails) { self.thumbnails = thumbnails }

  func clear() {
    close()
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

  /// The tiles' files on this machine, and their thumbnails: a site's from its index.html when it has one,
  /// a card's from its picture; a card without one has its kind's icon.
  private func look() async {
    guard let resolve, let library = library?() else { return }
    let sites = tiles.filter { $0.bundle && $0.card == nil }.map { "\($0.path)/index.html" }
    let found = Dictionary(await resolve(tiles.map(\.path) + sites + tiles.compactMap(\.picture)).map { ($0.place, $0) }) { a, _ in a }
    files = Dictionary(uniqueKeysWithValues: tiles.compactMap { t in found[t.path].map { (t.path, $0.url) } })
    let jobs = tiles.compactMap { t -> Thumbnails.Job? in
      let pictured = t.card != nil ? t.picture.flatMap { found[$0] } : (t.bundle ? found["\(t.path)/index.html"] : nil) ?? found[t.path]
      guard images[key(t)] == nil, let file = pictured else { return nil }
      return Thumbnails.Job(path: key(t), token: t.token, file: file)
    }
    guard !jobs.isEmpty else { return }
    _ = await thumbnails.make(jobs, library: realPath(library), px: 480) { [weak self] job, src in
      guard let comma = src.firstIndex(of: ","), let data = Data(base64Encoded: String(src[src.index(after: comma)...])), let image = NSImage(data: data) else { return }
      self?.images[job.path] = image
    }
  }

  func key(_ tile: DeskTile) -> String { "\(tile.path)\u{0}\(tile.token ?? "")" }

  // MARK: A tile open in the panel

  /// The glass grows with what the tile shows when that is read soon enough; else with its thumbnail,
  /// and what it shows comes in once it is read.
  func show(_ tile: DeskTile) {
    close()
    let opening = openings
    Log.line("desk: open \(tile.path)")
    Task {
      try? await Task.sleep(for: Self.readWait)
      if opening == openings, opened == nil { opened = tile }
    }
    Task {
      let content = await read(tile)
      guard opening == openings else { return }
      self.content = content
      opened = tile
    }
  }

  private static let readWait: Duration = .milliseconds(120)

  func close() {
    openings += 1
    if case .video(let player) = content { player.pause() }
    opened = nil
    content = nil
  }

  /// The tile in the main window, on its item's panel.
  func openInWindow(_ tile: DeskTile) { open(tile.link) }

  /// The tile's file in its default application, as the window's 打开 opens it; a card's, the place it points at.
  func launch(_ tile: DeskTile) {
    if let opens = tile.card?.opens {
      onMessage?(["type": "open-target", "target": opens])
    } else {
      onMessage?(["type": "launch", "paths": [tile.path]])
    }
  }

  /// A card shows its file, or itself; a site is its index.html by Quick Look; a file is read as `read(file:)` reads it.
  private func read(_ tile: DeskTile) async -> DeskContent {
    if let card = tile.card {
      guard let shows = card.shows else { return .card(card) }
      return await read(file: shows)
    }
    if tile.bundle, let index = await local("\(tile.path)/index.html") { return .preview(index) }
    if tile.bundle { return await local(tile.path).map(DeskContent.preview) ?? .missing }
    return await read(file: tile.path)
  }

  /// An image, Markdown or text is read through the server and drawn; a video plays from the file on this
  /// machine; anything else is Quick Look's.
  private func read(file path: String) async -> DeskContent {
    let ext = (path as NSString).pathExtension.lowercased()
    if let type = UTType(filenameExtension: ext) {
      let markdown = type.conforms(to: UTType("net.daringfireball.markdown") ?? .plainText) || ["md", "markdown"].contains(ext)
      // Decoded and parsed off the main thread: the glass is moving while they are.
      if type.conforms(to: .image), let data = await bytes(path), let image = await Self.decoded(data) ?? NSImage(data: data) { return .image(image) }
      if type.conforms(to: .pdf), let data = await bytes(path, upTo: Self.pdfLimit), let document = PDFDocument(data: data) { return .pdf(document) }
      if markdown, let data = await bytes(path), let text = String(data: data, encoding: .utf8) { return .markdown(await Task.detached { MarkdownBlock.parse(text) }.value) }
      if type.conforms(to: .text), !type.conforms(to: .html), let data = await bytes(path), let text = String(data: data, encoding: .utf8) {
        return .text(await Task.detached { text.split(separator: "\n", omittingEmptySubsequences: false).map(String.init) }.value)
      }
      if type.conforms(to: .audiovisualContent), let file = await local(path) { return .video(AVPlayer(url: file)) }
    }
    return await local(path).map(DeskContent.preview) ?? .missing
  }

  /// A file's bytes as the server reads them through storage, when they are few enough to draw.
  private func bytes(_ path: String, upTo limit: Int = readLimit) async -> Data? {
    guard let address, let data = await fetch(address, "/api/file", ["path": path]), data.count <= limit else { return nil }
    return data
  }

  /// An image decoded at no more pixels than the panel draws it with; nil for what ImageIO cannot read.
  private static func decoded(_ data: Data) async -> NSImage? {
    let image = await Task.detached { () -> CGImage? in
      guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
      let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceShouldCacheImmediately: true,
        kCGImageSourceThumbnailMaxPixelSize: 1600,
      ]
      return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    }.value
    return image.map { NSImage(cgImage: $0, size: NSSize(width: $0.width, height: $0.height)) }
  }

  private func local(_ path: String) async -> URL? {
    await resolve?([path]).first { $0.place == path }?.url
  }

  func open(_ link: [String: Any]?) {
    onMessage?(link.map { ["type": "open", "link": $0] } ?? ["type": "open"])
  }

  func choose() {
    chooseFiles? { [weak self] files in self?.take(files) }
  }

  // MARK: Files coming in

  /// Files over the panel, or none any more: while files are over it they show in it.
  func hover(_ files: [URL]?) {
    guard incoming == nil || incoming?.phase == .over else { return }
    if let files {
      if incoming?.files != files { incoming = DeskIncoming(files: files, phase: .over) }
    } else if incoming != nil {
      incoming = nil
    }
  }

  /// Whether files can be dropped now: not while others are being added.
  var takesFiles: Bool { incoming == nil || incoming?.phase == .over }

  /// Files dropped or chosen: added one at a time, each shown as it is; once all are, the panel says so
  /// and goes back to what it showed.
  func take(_ files: [URL]) {
    guard !files.isEmpty, takesFiles else { return }
    close()
    incoming = DeskIncoming(files: files, phase: .adding)
    guard let onFiles else { return finish() }
    onFiles(files) { [weak self] i, place in self?.added(i, place) }
  }

  private func added(_ i: Int, _ place: String?) {
    guard var incoming, incoming.phase == .adding else { return }
    incoming.placed[i] = place ?? ""
    self.incoming = incoming
    if incoming.placed.count == incoming.files.count { finish() }
  }

  /// How long the panel says the files were added before it goes back.
  private static let doneFor: Duration = .milliseconds(1600)

  private func finish() {
    incoming?.phase = .done
    Task {
      try? await Task.sleep(for: Self.doneFor)
      if incoming?.phase == .done { incoming = nil }
    }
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
    let card = (place["card"] as? [String: Any]).flatMap { c in
      (c["title"] as? String).map { DeskCard(title: $0, shows: c["shows"] as? String, opens: c["opens"] as? String) }
    }
    return DeskTile(
      id: row["key"] as? String ?? path, path: path, bundle: place["kind"] as? String == "bundle", token: place["token"] as? String,
      mark: mark(cells["who"]?["actor"], text: cells["who"]?["text"] as? String), origin: cells["origin"]?["text"] as? String ?? "",
      at: Self.date(cells["at"]?["at"]), link: row["link"] as? [String: Any], icon: cells["path"]?["icon"] as? String, card: card)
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
    guard let data = await fetch(address, path, query) else { return nil }
    return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
  }

  /// What the server answers with 200, the server's token kept.
  private func fetch(_ address: URL, _ path: String, _ query: [String: String]) async -> Data? {
    guard var parts = URLComponents(url: address, resolvingAgainstBaseURL: false) else { return nil }
    let token = parts.queryItems?.first { $0.name == "token" }
    parts.path = path
    parts.queryItems = query.map { URLQueryItem(name: $0.key, value: $0.value) } + (token.map { [$0] } ?? [])
    guard let url = parts.url, let (data, response) = try? await URLSession.shared.data(from: url), (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
    return data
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

  /// Files over the size shown, from outside, while the panel takes files: a tile's own drag coming back
  /// over it is no drop.
  private func takes(_ info: NSDraggingInfo) -> Bool {
    guard !(info.draggingSource is FileDragSource), !files(info).isEmpty, let model, model.takesFiles else { return false }
    let size = model.size
    let p = convert(info.draggingLocation, from: nil)
    let top = isFlipped ? p.y : bounds.height - p.y
    return p.x >= bounds.width - size.width && top <= size.height
  }

  private func over(_ info: NSDraggingInfo) -> NSDragOperation {
    let takes = takes(info)
    model?.hover(takes ? files(info) : nil)
    return takes ? .copy : []
  }

  override func draggingEntered(_ info: NSDraggingInfo) -> NSDragOperation { over(info) }
  override func draggingUpdated(_ info: NSDraggingInfo) -> NSDragOperation { over(info) }
  override func draggingExited(_ info: NSDraggingInfo?) { model?.hover(nil) }
  override func prepareForDragOperation(_ info: NSDraggingInfo) -> Bool { takes(info) }

  override func performDragOperation(_ info: NSDraggingInfo) -> Bool {
    guard takes(info) else { return false }
    model?.take(files(info))
    return true
  }
}

// MARK: The pieces

private let spacing: CGFloat = 12
private let pad: CGFloat = 12
/// How the pieces move, between sizes, into a tile opened and out of it: quick, with a little give.
private let flow = Animation.spring(duration: 0.32, bounce: 0.22)

@available(macOS 26.0, *)
struct DeskView: View {
  @ObservedObject var model: DeskModel
  @Namespace private var glass

  var body: some View {
    let size = model.size
    ZStack(alignment: .topTrailing) {
      Color.clear
      TimelineView(.everyMinute) { _ in
        GlassEffectContainer(spacing: spacing) {
          VStack(alignment: .trailing, spacing: spacing) {
            header
            if let incoming = model.incoming {
              IncomingView(incoming: incoming, target: model.dropTarget?() ?? "inbox/")
                .glassEffectID("well", in: glass)
            } else if let opened = model.opened {
              OpenedView(model: model, tile: opened)
                .glassEffectID(opened.id, in: glass)
            } else {
              tilesPart(size)
              bottom(size)
            }
          }
          .padding(pad)
          .frame(width: size.width, height: size.height, alignment: .top)
        }
        .background(Color.white.opacity(0.001))
        .contentShape(Rectangle())
        .gesture(DragGesture(minimumDistance: 3).onChanged { _ in model.follow() }.onEnded { _ in model.release() })
        .contextMenu { menu }
      }
    }
    .animation(flow, value: model.size)
    .animation(flow, value: model.opened?.id)
    .animation(flow, value: model.incoming?.phase)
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
      if let opened = model.opened {
        openedHeader(opened)
      } else {
        libraryHeader
      }
    }
    .padding(.horizontal, 18)
    .frame(height: 46)
    .glassEffect(.clear, in: Capsule())
    .glassEffectID("header", in: glass)
  }

  /// Over a tile open in the panel: back, its name, and on to the main window or its default application.
  @ViewBuilder private func openedHeader(_ tile: DeskTile) -> some View {
    HeaderButton(symbol: "chevron.left", help: L("返回")) { model.close() }
    Text(tile.name).font(.system(size: 14, weight: .semibold)).lineLimit(1).truncationMode(.middle)
    Spacer(minLength: 6)
    HeaderButton(symbol: "macwindow", help: L("在主窗口中打开")) { model.openInWindow(tile) }
    HeaderButton(symbol: "arrow.up.forward.app", help: L("在默认应用中打开")) { model.launch(tile) }
  }

  @ViewBuilder private var libraryHeader: some View {
    Text(model.name).font(.system(size: 15, weight: .semibold)).lineLimit(1)
      .help(L("打开主窗口"))
      .accessibilityAddTraits(.isButton)
      .onTapGesture { model.open(["view": "home", "params": [String: String](), "target": "main"]) }
    Spacer(minLength: 6)
    HStack(spacing: -6) {
      ForEach(agents, id: \.name) { Avatar(mark: $0, size: 24).overlay(Circle().stroke(.white.opacity(0.45), lineWidth: 1)) }
    }
    HeaderButton(symbol: "macwindow", help: L("打开主窗口")) { model.open(nil) }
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
          TileView(model: model, tile: tile, thumbnail: size.thumbnail, compact: size == .small)
            .glassEffectID(tile.id, in: glass)
        }
      }
    }
  }

  @ViewBuilder private func bottom(_ size: DeskSize) -> some View {
    HStack(alignment: .bottom, spacing: spacing) {
      let shown = Array(model.lines.prefix(size.lines))
      VStack(alignment: .leading, spacing: 9) {
        if shown.isEmpty { Text(model.linesEmpty).font(.system(size: 12)).foregroundStyle(.secondary) }
        ForEach(shown) { LineView(model: model, line: $0) }
      }
      .padding(14)
      .frame(maxWidth: .infinity, alignment: .leading)
      .glassEffect(.clear, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
      .glassEffectID("lines", in: glass)
      well(size.well)
    }
  }

  /// The add button: files dragged over the panel, or chosen with it, grow it into the box that shows them.
  private func well(_ diameter: CGFloat) -> some View {
    Button { model.choose() } label: {
      Image(systemName: "plus")
        .font(.system(size: diameter * 0.34, weight: .medium))
        .frame(width: diameter, height: diameter)
        .contentShape(Circle())
        .glassEffect(.clear.interactive(), in: Circle())
        .glassEffectID("well", in: glass)
    }
    .buttonStyle(.plain)
    .help(L("添加到资料库"))
    .accessibilityLabel(L("添加到资料库"))
  }
}

/// The check that draws itself once the files are added; a mark of what went wrong when none was.
@available(macOS 26.0, *)
private struct DoneMark: View {
  let added: Bool
  @State private var drawn = false

  var body: some View {
    ZStack {
      if drawn {
        Image(systemName: added ? "checkmark.circle" : "exclamationmark.circle")
          .font(.system(size: 46, weight: .medium))
          .foregroundStyle(added ? Color.green : Color.orange)
          .transition(.symbolEffect(.drawOn))
      }
    }
    .frame(width: 56, height: 56)
    .onAppear { withAnimation(.easeOut(duration: 0.5)) { drawn = true } }
  }
}

/// Files coming in, filling the panel: over it, their icons fanned out and where they will go; being
/// added, each with how far it is; added, a check, and how many.
@available(macOS 26.0, *)
private struct IncomingView: View {
  let incoming: DeskIncoming
  let target: String

  var body: some View {
    ZStack {
      switch incoming.phase {
      case .over: over.transition(.opacity.combined(with: .scale(scale: 0.92)))
      case .adding: adding.transition(.opacity)
      case .done: done.transition(.opacity.combined(with: .scale(scale: 0.8)))
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .padding(14)
    .glassEffect(.regular.tint(.accentColor.opacity(incoming.phase == .done ? 0.32 : 0.18)).interactive(), in: RoundedRectangle(cornerRadius: 26, style: .continuous))
  }

  private var name: String {
    incoming.files.count == 1 ? incoming.files[0].lastPathComponent : L("{0} 项", incoming.files.count)
  }

  private var over: some View {
    VStack(spacing: 14) {
      ZStack {
        ForEach(Array(incoming.files.prefix(3).enumerated().reversed()), id: \.offset) { i, file in
          Image(nsImage: NSWorkspace.shared.icon(forFile: file.path)).resizable().frame(width: 58, height: 58)
            .rotationEffect(.degrees(Double(i) * 9 - Double(min(incoming.files.count, 3) - 1) * 4.5))
            .offset(x: CGFloat(i) * 14 - CGFloat(min(incoming.files.count, 3) - 1) * 7)
            .shadow(color: .black.opacity(0.18), radius: 6, y: 3)
        }
      }
      .frame(height: 70)
      .phaseAnimator([0, -4]) { icons, lift in icons.offset(y: lift) } animation: { _ in .easeInOut(duration: 0.9) }
      VStack(spacing: 4) {
        Text(name).font(.system(size: 13, weight: .semibold)).lineLimit(1).truncationMode(.middle)
        Text(L("松开以添加到 {0}，标记为我导入", target)).font(.system(size: 11.5)).foregroundStyle(.secondary).multilineTextAlignment(.center)
      }
    }
  }

  private var adding: some View {
    VStack(alignment: .leading, spacing: 10) {
      Text(L("正在添加到 {0}", target)).font(.system(size: 12, weight: .semibold)).foregroundStyle(.secondary)
      ScrollView {
        VStack(alignment: .leading, spacing: 8) {
          ForEach(Array(incoming.files.enumerated()), id: \.offset) { i, file in
            HStack(spacing: 9) {
              Image(nsImage: NSWorkspace.shared.icon(forFile: file.path)).resizable().frame(width: 22, height: 22)
              Text(file.lastPathComponent).font(.system(size: 12, weight: .medium)).lineLimit(1).truncationMode(.middle)
              Spacer(minLength: 6)
              mark(incoming.state(i))
            }
            .opacity(incoming.state(i) == .waiting ? 0.55 : 1)
          }
        }
      }
      .scrollIndicators(.never)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .animation(flow, value: incoming.placed.count)
  }

  @ViewBuilder private func mark(_ state: DeskIncoming.State) -> some View {
    switch state {
    case .waiting: Circle().fill(.tertiary).frame(width: 6, height: 6).frame(width: 18)
    case .adding: ProgressView().controlSize(.small).frame(width: 18)
    case .added: Image(systemName: "checkmark.circle.fill").foregroundStyle(.green).transition(.scale.combined(with: .opacity)).frame(width: 18)
    case .failed: Image(systemName: "exclamationmark.circle.fill").foregroundStyle(.orange).frame(width: 18)
    }
  }

  private var done: some View {
    let failed = incoming.files.count - incoming.added
    return VStack(spacing: 10) {
      DoneMark(added: incoming.added > 0)
      if incoming.added > 0 {
        Text(incoming.added == 1 ? L("已添加 {0}，标记为我导入", incoming.placed.values.first { !$0.isEmpty } ?? "") : L("已添加到 {0}/：{1} 个条目，标记为我导入", target.trimmingCharacters(in: CharacterSet(charactersIn: "/")), incoming.added))
          .font(.system(size: 12.5, weight: .semibold)).multilineTextAlignment(.center).lineLimit(2)
      }
      if failed > 0 { Text(L("{0} 项未能添加", failed)).font(.system(size: 11.5)).foregroundStyle(.secondary) }
    }
  }
}

private struct HeaderButton: View {
  let symbol: String
  let help: String
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      Image(systemName: symbol).font(.system(size: 13, weight: .medium)).frame(width: 24, height: 24).contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .foregroundStyle(.secondary)
    .help(help)
    .accessibilityLabel(help)
  }
}

/// A tile open in the panel, filling it: while it is read, its thumbnail.
@available(macOS 26.0, *)
private struct OpenedView: View {
  @ObservedObject var model: DeskModel
  let tile: DeskTile

  var body: some View {
    ZStack {
      shown.transition(.opacity)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .padding(8)
    .glassEffect(.regular, in: RoundedRectangle(cornerRadius: 26, style: .continuous))
    .animation(.easeOut(duration: 0.16), value: model.content?.word)
  }

  @ViewBuilder private var shown: some View {
    switch model.content {
    case nil:
      if let image = model.images[model.key(tile)] { picture(image).opacity(0.6) } else { ProgressView().controlSize(.small) }
    case .image(let image): picture(image)
    case .pdf(let document): PDFPages(document: document).clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
    case .video(let player): PlayerView(player: player).clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
    case .markdown(let blocks): paper(ScrollView { MarkdownView(blocks: blocks).padding(14) }.scrollIndicators(.automatic))
    case .text(let lines):
      paper(
        ScrollView {
          LazyVStack(alignment: .leading, spacing: 0) {
            ForEach(lines.indices, id: \.self) { Text(lines[$0].isEmpty ? " " : lines[$0]) }
          }
          .font(.system(size: 11, design: .monospaced))
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(14)
        })
    case .preview(let url): QuickLookView(url: url).clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
    case .card(let card):
      paper(
        VStack(spacing: 10) {
          Image(systemName: kindSymbol(tile)).font(.system(size: 30)).foregroundStyle(.secondary)
          Text(card.title).font(.system(size: 14, weight: .semibold)).multilineTextAlignment(.center)
          if let opens = card.opens {
            Text(opens).font(.system(size: 11)).foregroundStyle(.secondary).multilineTextAlignment(.center).lineLimit(3).truncationMode(.middle).textSelection(.enabled)
          }
        }
        .padding(20)
        .frame(maxWidth: .infinity, maxHeight: .infinity))
    case .missing: Text(L("无法在面板中显示此条目")).font(.system(size: 12)).foregroundStyle(.secondary)
    }
  }

  /// Text on the page's ground, in the app's appearance, a little of the glass showing through: on the glass alone it is hard to read.
  private func paper(_ content: some View) -> some View {
    content
      .background(Color(nsColor: pageColor).opacity(0.92), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
      .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
  }

  private func picture(_ image: NSImage) -> some View {
    Image(nsImage: image).resizable().scaledToFit().clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
  }
}

/// A PDF's pages, one under another, at the panel's width.
private struct PDFPages: NSViewRepresentable {
  let document: PDFDocument

  func makeNSView(context: Context) -> PDFView {
    let view = PDFView()
    view.displayMode = .singlePageContinuous
    view.autoScales = true
    view.backgroundColor = .clear
    view.document = document
    return view
  }

  func updateNSView(_ view: PDFView, context: Context) {
    if view.document !== document { view.document = document }
  }
}

/// A video with the system's controls. AppKit's player view: SwiftUI's VideoPlayer does not load in an
/// app built without Xcode.
private struct PlayerView: NSViewRepresentable {
  let player: AVPlayer

  func makeNSView(context: Context) -> AVPlayerView {
    let view = AVPlayerView()
    view.controlsStyle = .floating
    view.videoGravity = .resizeAspect
    view.player = player
    return view
  }

  func updateNSView(_ view: AVPlayerView, context: Context) {
    if view.player !== player { view.player = player }
  }
}

/// A file as Quick Look shows it.
private struct QuickLookView: NSViewRepresentable {
  let url: URL

  func makeNSView(context: Context) -> QLPreviewView {
    let view = QLPreviewView(frame: .zero, style: .normal) ?? QLPreviewView()
    view.shouldCloseWithWindow = false
    view.previewItem = url as NSURL
    return view
  }

  func updateNSView(_ view: QLPreviewView, context: Context) {
    if (view.previewItem as? NSURL) as URL? != url { view.previewItem = url as NSURL }
  }

  static func dismantleNSView(_ view: QLPreviewView, coordinator: ()) { view.close() }
}

/// Markdown in blocks, as the panel draws it: headings, paragraphs, list items, quotes, code, rules. Their
/// inline styles and links are the parser's own, which Text draws.
struct MarkdownBlock: Identifiable {
  enum Kind {
    case heading(Int)
    case paragraph
    /// A list item: its bullet or number, and how deep its list is.
    case item(String, depth: Int)
    case quote
    case code
    case rule
  }

  let id: Int
  let kind: Kind
  let text: AttributedString

  static func parse(_ source: String) -> [MarkdownBlock] {
    let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .full, failurePolicy: .returnPartiallyParsedIfPossible)
    guard let document = try? AttributedString(markdown: source, options: options) else { return [MarkdownBlock(id: 0, kind: .code, text: AttributedString(source))] }
    return document.runs[\.presentationIntent].enumerated().compactMap { i, run in
      run.0.map { MarkdownBlock(id: i, kind: kind(of: $0), text: AttributedString(document[run.1])) }
    }
  }

  /// The innermost block a run is in decides; its lists, from the inside out, decide an item's bullet and depth.
  private static func kind(of intent: PresentationIntent) -> Kind {
    var lists: [Bool] = []
    var ordinal: Int?
    for component in intent.components {
      switch component.kind {
      case .orderedList: lists.append(true)
      case .unorderedList: lists.append(false)
      case .listItem(let n): if ordinal == nil { ordinal = n }
      default: break
      }
    }
    for component in intent.components {
      switch component.kind {
      case .header(let level): return .heading(level)
      case .codeBlock: return .code
      case .thematicBreak: return .rule
      case .blockQuote: return .quote
      default: break
      }
    }
    if let ordinal, let ordered = lists.first { return .item(ordered ? "\(ordinal)." : "•", depth: lists.count) }
    return .paragraph
  }
}

private struct MarkdownView: View {
  let blocks: [MarkdownBlock]

  var body: some View {
    LazyVStack(alignment: .leading, spacing: 8) {
      ForEach(blocks) { block in
        switch block.kind {
        case .heading(let level):
          Text(block.text).font(.system(size: level == 1 ? 19 : level == 2 ? 16 : 14, weight: .semibold)).padding(.top, level <= 2 ? 6 : 2)
        case .paragraph:
          Text(block.text).font(.system(size: 12.5)).lineSpacing(3)
        case .item(let bullet, let depth):
          HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(bullet).foregroundStyle(.secondary)
            Text(block.text).lineSpacing(3)
          }
          .font(.system(size: 12.5))
          .padding(.leading, CGFloat(depth - 1) * 14)
        case .quote:
          Text(block.text).font(.system(size: 12.5)).foregroundStyle(.secondary).padding(.leading, 12)
            .overlay(alignment: .leading) { Capsule().fill(.tertiary).frame(width: 3) }
        case .code:
          Text(block.text).font(.system(size: 11, design: .monospaced)).padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(.quaternary.opacity(0.6), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        case .rule:
          Divider()
        }
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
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
      // The tile's width decides; a picture wider than it is cut, not let to widen the tile.
      Color.clear
        .frame(height: thumbnail)
        .overlay { picture }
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
    .onTapGesture { model.show(tile) }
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
      Image(systemName: kindSymbol(tile)).font(.system(size: 26)).foregroundStyle(.secondary)
    }
  }
}

@available(macOS 26.0, *)
private struct LineView: View {
  @ObservedObject var model: DeskModel
  let line: DeskLine

  var body: some View {
    HStack(spacing: 8) {
      Avatar(mark: line.mark, size: 20)
      Image(systemName: ACT_ICONS[line.act ?? ""] ?? "circle.fill").font(.system(size: 10, weight: .semibold)).foregroundStyle(.secondary)
      Text(line.title).font(.system(size: 12, weight: .medium)).lineLimit(1)
      Spacer(minLength: 4)
      if let at = line.at { Text(ago(at)).font(.system(size: 10.5)).foregroundStyle(.secondary).lineLimit(1).fixedSize() }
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

  /// Each product's icon, read once: a mark is drawn again whenever the panel is.
  @MainActor private static var icons: [String: NSImage] = [:]

  private static func icon(_ product: String) -> NSImage? {
    if let icon = icons[product] { return icon }
    guard let url = Bundle.main.url(forResource: product, withExtension: "svg", subdirectory: "agents"), let icon = NSImage(contentsOf: url) else { return nil }
    icons[product] = icon
    return icon
  }

  @ViewBuilder private var picture: some View {
    if let product = mark.product, let icon = Self.icon(product) {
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
/// The symbol of a tile's kind: a presented item's icon, else a site's globe or a file's page.
private func kindSymbol(_ tile: DeskTile) -> String {
  tile.icon.flatMap { KIND_SYMBOLS[$0] } ?? (tile.bundle ? "globe" : "doc.text")
}

/// The icons a plugin may give its kind (`PresentedKind.icon`), as symbols.
private let KIND_SYMBOLS: [String: String] = ["link": "link", "globe": "globe", "folder": "folder", "package": "shippingbox", "file": "doc"]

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
  relative.locale = Locale(identifier: Speech.spoken == .zh ? "zh-Hans" : Speech.spoken.rawValue)
  return relative.localizedString(for: date, relativeTo: .now)
}

@MainActor private let relative: RelativeDateTimeFormatter = {
  let f = RelativeDateTimeFormatter()
  f.unitsStyle = .short
  f.dateTimeStyle = .named
  return f
}()
