import AVKit
import AppKit
import ImageIO
import PDFKit
import Quartz
import QuickLookThumbnailing
import SwiftUI
import UniformTypeIdentifiers

/// The desktop panel: the library's latest items and the latest rows of what happened, drawn natively
/// in pieces of the system's liquid glass, on the desktop at the system widgets' level: under every
/// window, on every space, out of the window cycle. It draws the kernel's `desk` page, asked of the
/// library's server: a table's rows as item tiles (each its Quick Look thumbnail, a site its
/// index.html's), a feed's rows as lines. It comes in three sizes, chosen in its context menu; the
/// pieces flow into their places, out of and into each other, as the size changes. Any part of it that
/// is not a control or a tile moves it, and it opens where it was left. Files dropped on it, or on the zone
/// at its foot, go to the library; what was copied last shows faintly in that zone for a minute, and is added
/// when it is clicked. Nothing is dragged out of it. A tile clicked opens in the panel, at its size: its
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
  /// What it shows, shared with the menu bar panel, which shows the same.
  let model: DeskModel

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
  /// What was copied, to add: the files as they are, or a link to a web address or a folder; the app
  /// tells each one's place once it is added, or why it could not be.
  var onClip: ((DeskClipSave, @escaping (Int, String?, String?) -> Void) -> Void)? {
    get { model.onClip }
    set { model.onClip = newValue }
  }
  /// How far the app may read the system's clipboard on its own (`ClipboardAccess.effective`).
  var readable: (() -> DeskClipAccess)? {
    get { model.readable }
    set { model.readable = newValue }
  }
  /// The clipboard the panel watches: the system's, or with hooks one of the check's own.
  var pasteboard: NSPasteboard {
    get { model.pasteboard }
    set { model.pasteboard = newValue }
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
  /// With hooks what the app copied itself shows too: a check copies from the app.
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
    model.watchClipboard()
  }

  func hide() {
    guard let panel, panel.isVisible else { return }
    panel.orderOut(nil)
    model.stopWatching()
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

  /// While the panel has the keyboard, its head shows its buttons.
  func windowDidBecomeKey(_ notification: Notification) { model.keyed = true }
  func windowDidResignKey(_ notification: Notification) {
    model.keyed = false
    // Called up over the windows, it goes back down to the desktop once the owner is elsewhere.
    model.raised = false
    if let panel, panel.level != Self.level { panel.level = Self.level }
  }

  /// The panel called up from the menu bar or just pinned: over the windows while it has the keyboard,
  /// its head's buttons shown, and a glint across it to say where it is.
  func summon() {
    guard let panel, panel.isVisible else { return }
    panel.level = .floating
    model.raised = true
    panel.orderFrontRegardless()
    NSApp.activate()
    panel.makeKey()
    model.glint += 1
    Log.line("desk: summoned")
  }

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

  /// With hooks: the left or right arrow pressed while the panel has the keyboard, as an event of the
  /// app's own queue: what a plugin's view in the panel does with it, it does.
  func keyForTest(_ word: String) {
    guard let panel, let (code, key) = ["left": (123, NSLeftArrowFunctionKey), "right": (124, NSRightArrowFunctionKey)][word],
      let event = NSEvent.keyEvent(
        with: .keyDown, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: panel.windowNumber,
        context: nil, characters: String(UnicodeScalar(key)!), charactersIgnoringModifiers: String(UnicodeScalar(key)!), isARepeat: false, keyCode: UInt16(code))
    else { return }
    NSApp.postEvent(event, atStart: false)
  }

  /// With hooks: ⌘V on the panel; a click on what was copied; how the system lets the app read the clipboard.
  func pasteForTest() { model.pasted() }
  func saveClipForTest() { model.saveClip() }
  func accessForTest(_ word: String) {
    model.access = DeskClipAccess(rawValue: word)
  }

  /// With hooks: the open tile's 在默认应用中打开.
  func launchForTest() { if let tile = model.opened { model.launch(tile) } else { Log.line("desk: nothing open") } }

  /// With hooks: the open tile's 在主窗口中打开; a line clicked, counted from 1.
  func inWindowForTest() { if let tile = model.opened { model.openInWindow(tile) } else { Log.line("desk: nothing open") } }
  func lineForTest(_ n: String) {
    guard let i = Int(n), model.lines.indices.contains(i - 1), let link = model.lines[i - 1].link else { return Log.line("desk: no line \(n)") }
    model.open(link)
  }

  /// With hooks: files dropped on the panel, through the same code as a drop; files held over it, or none.
  func dropForTest(_ files: [URL]) { model.take(files) }
  func hoverForTest(_ files: [URL]?) { model.hover(files) }

  /// What the panel shows, in words, for verify.sh: its size, the library, each tile and each line, what
  /// is open in it (a plugin's view with what it says of itself, its accessibility value, once it is in
  /// the panel and hears its keys), and how many things wait.
  func textForTest(to file: URL) {
    var said = ""
    if case .native(let view) = model.content, view.window != nil, let value = view.accessibilityValue() as? String { said = " · \(value)" }
    let opened = model.opened.map { ["opened: \($0.path) · \(model.content?.word ?? "loading")\(said)"] } ?? []
      + (model.incoming.map { ["incoming: \($0.phase) \($0.added)/\($0.items.count)" + ($0.problem.map { " · \($0)" } ?? "")] } ?? [])
      + (model.clip.map { ["clip: \($0.content.word) · \($0.content.said)"] } ?? [])
    let lines = [model.size.rawValue, model.name] + opened + model.tiles.map { "\($0.path) · \($0.mark.name) · \($0.origin)" } + model.lines.map { "\($0.mark.name) · \($0.act ?? "") · \($0.title)" } + ["waiting: \(model.waiting)"]
    try? (lines.joined(separator: "\n") + "\n").write(to: file, atomically: true, encoding: .utf8)
    Log.line("text: wrote \(file.lastPathComponent)")
  }

  @available(macOS 26.0, *)
  private func makePanel() -> NSPanel {
    let frame = NSRect(origin: .zero, size: Self.room)
    let panel = DeskWindow(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    panel.isOpaque = false
    panel.backgroundColor = .clear
    // The glass draws its own depth; a window shadow would not follow the pieces as they flow.
    panel.hasShadow = false
    panel.level = Self.level
    panel.isReleasedWhenClosed = false
    panel.hidesOnDeactivate = false
    panel.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle]
    panel.delegate = self
    let host = DeskHost(rootView: AnyView(DeskView(model: model, place: .desktop)))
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
    case .small: 300
    case .medium: 600
    case .large: 700
    }
  }
  var word: String {
    switch self {
    case .small: L("小")
    case .medium: L("中")
    case .large: L("大")
    }
  }
  /// How many tiles stand in it: rows of three in every size, so between sizes a tile only grows or
  /// shrinks where it stands and a row comes or goes; none moves to another place.
  var tiles: Int { self == .small ? 3 : 6 }
  /// How many stay while what was copied shows: it takes their room, and they flow back after.
  var tilesBesideClip: Int { self == .small ? 0 : 3 }
  /// How many lines of what happened it has.
  var lines: Int { self == .small ? 1 : self == .medium ? 4 : 5 }
  var thumbnail: CGFloat { self == .small ? 62 : self == .medium ? 76 : 116 }
  /// The height of the zone at its foot that takes files.
  var zone: CGFloat { self == .small ? 44 : self == .medium ? 50 : 54 }
}

/// Who did something, as the panel draws them: the owner, an agent (by its product when known), or a plugin.
struct DeskMark {
  let name: String
  let owner: Bool
  let agent: Bool
  let product: String?
  /// Who it is (`ActorId`), when the page says; the owner's picture is drawn for the person at this machine.
  var id: String? = nil
}

/// A directory item as the plugin that presents it draws it alone (`ItemCard`): its title, a file inside
/// it drawn in its place, and the place outside the library its default application opens.
struct DeskCard {
  let title: String
  let shows: String?
  let opens: String?
  /// Image files inside it that stand for it where it is drawn small, and what it is in a sentence or two.
  let picture: String?
  let icon: String?
  let about: String?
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
  /// 未读: an agent added it and the person at this machine has not opened it (`RowPlace.unseen`).
  var unseen = false
  var name: String { card?.title ?? (path as NSString).lastPathComponent }
  /// The picture a card shows, its thumbnail: its own picture, else what it shows when that is an image.
  var picture: String? {
    card?.picture ?? card?.shows.flatMap { UTType(filenameExtension: ($0 as NSString).pathExtension)?.conforms(to: .image) == true ? $0 : nil }
  }
  /// A directory item no plugin presents and no site: a look inside stands for it.
  var folder: Bool { bundle && card == nil }
}

/// What a tile opened in the panel shows: drawn by its plugin when it presents it and draws it, else
/// by the panel itself when it can be, else by Quick Look.
enum DeskContent {
  /// The view the plugin's bundle made for it.
  case native(NSView)
  /// The plugin's web module, on the server's host page for it.
  case web(URL)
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
  /// A folder: its first level.
  case folder([DeskEntry])
  case missing

  var word: String {
    switch self {
    case .native: "native"
    case .web: "web"
    case .image: "image"
    case .pdf: "pdf"
    case .video: "video"
    case .markdown: "markdown"
    case .text: "text"
    case .preview: "preview"
    case .card: "card"
    case .folder: "folder"
    case .missing: "missing"
    }
  }
}

/// One entry of a folder opened in the panel, and its file on this machine when there is one.
struct DeskEntry: Identifiable {
  let path: String
  let file: Bool
  let local: LocalFile?
  var id: String { path }
  var name: String { (path as NSString).lastPathComponent }
}

/// Things coming into the library through the panel: files over it, or files or a link on their way
/// in, added one at a time, then added.
struct DeskIncoming {
  enum Phase { case over, adding, done }

  /// One thing coming in, as the panel draws it: its name and its icon.
  struct Item {
    let name: String
    let icon: NSImage
    init(name: String, icon: NSImage) { self.name = name; self.icon = icon }
    init(file: URL) { self.init(name: file.lastPathComponent, icon: NSWorkspace.shared.icon(forFile: file.path)) }
  }

  let items: [Item]
  /// The files over the panel, when they are files.
  let files: [URL]
  var phase: Phase
  /// Each one's place in the library once it is added, by its index; "" for one that could not be.
  var placed: [Int: String] = [:]
  /// Why the last that could not be added was not, when the app says.
  var problem: String?

  init(files: [URL], phase: Phase) { self.init(items: files.map(Item.init(file:)), files: files, phase: phase) }
  init(items: [Item], files: [URL] = [], phase: Phase) { self.items = items; self.files = files; self.phase = phase }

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
  /// How the owner brought the item (`FeedRow.via`), and the icon of its kind when a plugin presents it.
  let via: String?
  let kind: String?
  /// The item's name, or what the row is about, or its whole sentence.
  let title: String
  /// The item's path, when the row is about one.
  let path: String?
  let sentence: String
  let at: Date?
  let link: [String: Any]?
  /// 未读: the item is one an agent added that the person at this machine has not opened.
  var unseen = false
}

@MainActor
final class DeskModel: ObservableObject {
  @Published var size: DeskSize = .medium {
    didSet { if size != oldValue { onSize?(size) } }
  }
  /// The size the panel is drawn at: a step behind `size` while a row of tiles goes, so the menu bar
  /// panel's window closes over the room only once the row has left it.
  @Published var drawn: DeskSize?
  @Published private(set) var name = ""
  @Published private(set) var tiles: [DeskTile] = []
  @Published private(set) var lines: [DeskLine] = []
  @Published private(set) var tilesEmpty = ""
  @Published private(set) var linesEmpty = ""
  @Published private(set) var images: [String: NSImage] = [:]
  /// A card's icon, by tile: its picture when it has none, and beside its name.
  @Published private(set) var icons: [String: NSImage] = [:]
  /// A folder tile's newest entries, as their thumbnails.
  @Published private(set) var insides: [String: [NSImage]] = [:]
  /// The thumbnails of the entries of the folder open in the panel, by path.
  @Published private(set) var entryImages: [String: NSImage] = [:]
  /// Files over the panel or being added through it: while there are, they fill it.
  @Published private(set) var incoming: DeskIncoming?
  /// What was copied last, while it is shown, and what is learnt of it.
  @Published private(set) var clip: DeskClip?
  @Published private(set) var clipMeta = DeskClipMeta()
  /// The tile open in the panel, and what it shows once it is read.
  @Published private(set) var opened: DeskTile?
  @Published private(set) var content: DeskContent?

  var address: URL?
  var stale = false
  var onFiles: (([URL], @escaping (Int, String?) -> Void) -> Void)?
  var onClip: ((DeskClipSave, @escaping (Int, String?, String?) -> Void) -> Void)?
  var pasteboard = NSPasteboard.general
  /// How the system lets the app read the clipboard; with hooks, as a check says.
  var access: DeskClipAccess?
  var readable: (() -> DeskClipAccess)?
  var chooseFiles: ((@escaping ([URL]) -> Void) -> Void)?
  var dropTarget: (() -> String)?
  var onMessage: (([String: Any]) -> Void)?
  var resolve: (([String]) async -> [LocalFile])?
  var library: (() -> URL?)?
  var onSize: ((DeskSize) -> Void)?
  var hooks = false
  weak var host: NSView?
  /// How many things wait for the owner, as the icon's dot counts them.
  @Published var waiting = 0
  /// Whether the panel is on the desktop: the pin in its head says which way it goes.
  @Published var onDesk = false
  /// Whether the desktop panel has the keyboard: its head shows its buttons.
  @Published var keyed = false
  /// The pin in the head: to the desktop, or off it and back to the menu bar.
  var onPlace: ((DeskPlace) -> Void)?
  /// Counts the times the panel asked to be looked at: each one glints across it.
  @Published var glint = 0
  /// Called up over the windows: its glass is frosted there, as text behind clear glass would show through.
  @Published var raised = false

  private let thumbnails: Thumbnails
  /// The agent products and the names they go by, from the server's state.
  private var products: [(product: String, names: [String])] = []
  /// The owner's picture as this machine's pages show it (设置 › 名称和头像), by its version; nil for the outline.
  @Published var ownerPicture: NSImage?
  private var ownerVersion: String?
  /// The person at this machine, by their key, whose picture `ownerPicture` is, and the name they set.
  private var ownerId: String?
  private var ownerName: String?

  /// The picture of a mark: the owner's, for the person at this machine (or a mark without a key).
  func picture(of mark: DeskMark) -> NSImage? {
    isMe(mark.id) ? ownerPicture : nil
  }

  private func isMe(_ id: String?) -> Bool { id == nil || ownerId == nil || id == ownerId }
  private var loading = false
  private var again = false
  private var looking = false
  private var lookAgain = false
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
    setClipAside()
    tiles = []
    lines = []
    images = [:]
    icons = [:]
    insides = [:]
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
    if let state = await get(address, "/api/state") {
      if products.isEmpty, let marks = state["agentMarks"] as? [[String: Any]] {
        products = marks.compactMap { m in (m["product"] as? String).map { ($0, (m["names"] as? [String]) ?? []) } }
      }
      let owner = state["owner"] as? [String: Any]
      ownerId = owner?["id"] as? String
      ownerName = owner?["name"] as? String
      let version = owner?["avatar"] as? String
      if version != ownerVersion {
        // Kept only once its picture is read, so a failed read is tried again on the next load.
        if let version {
          if let picture = await fetch(address, "/api/owner-avatar", ["v": version]).flatMap(NSImage.init(data:)) {
            ownerPicture = picture
            ownerVersion = version
          }
        } else {
          ownerPicture = nil
          ownerVersion = nil
        }
      }
    }
    guard let page = await get(address, "/api/view", ["view": "desk"]), page["outcome"] as? String == "shown" else { return }
    let blocks = Self.flat(page["blocks"] as? [[String: Any]] ?? [])
    let table = blocks.first { $0["kind"] as? String == "table" }
    let feed = blocks.first { $0["kind"] as? String == "feed" }
    tilesEmpty = table?["empty"] as? String ?? ""
    linesEmpty = feed?["empty"] as? String ?? ""
    tiles = (table?["rows"] as? [[String: Any]] ?? []).compactMap(tile)
    lines = (feed?["groups"] as? [[String: Any]] ?? []).flatMap(Self.rows).compactMap(line)
    let shown = Set(tiles.map(key))
    images = images.filter { shown.contains($0.key) }
    icons = icons.filter { shown.contains($0.key) }
    insides = insides.filter { shown.contains($0.key) }
    pictures()
  }

  /// The tiles show without waiting for their pictures, which come as they are made: one look at a
  /// time, and once more after it when a load asked meanwhile.
  private func pictures() {
    if looking { lookAgain = true; return }
    looking = true
    Task {
      await look()
      looking = false
      if lookAgain {
        lookAgain = false
        pictures()
      }
    }
  }

  /// The tiles' thumbnails: a site's from its index.html when it has one,
  /// a card's from its picture, else its icon; a card without either has its kind's symbol. A folder's
  /// own thumbnail is the system's folder; its newest entries are looked at too.
  private func look() async {
    guard let resolve, let library = library?() else { return }
    let sites = tiles.filter(\.folder).map { "\($0.path)/index.html" }
    let found = Dictionary(await resolve(tiles.map(\.path) + sites + tiles.compactMap(\.picture) + tiles.compactMap(\.card?.icon)).map { ($0.place, $0) }) { a, _ in a }
    let jobs = tiles.compactMap { t -> Thumbnails.Job? in
      let pictured = t.card != nil ? t.picture.flatMap { found[$0] } : (t.bundle ? found["\(t.path)/index.html"] : nil) ?? found[t.path]
      guard images[key(t)] == nil, let file = pictured else { return nil }
      return Thumbnails.Job(path: key(t), token: t.token, file: file)
    }
    let iconJobs = tiles.compactMap { t -> Thumbnails.Job? in
      guard icons[key(t)] == nil, let file = t.card?.icon.flatMap({ found[$0] }) else { return nil }
      return Thumbnails.Job(path: key(t), token: t.token, file: file)
    }
    let root = realPath(library)
    _ = await thumbnails.make(jobs, library: root, px: 480) { [weak self] job, src in self?.images[job.path] = Self.image(src) }
    _ = await thumbnails.make(iconJobs, library: root, px: 256) { [weak self] job, src in self?.icons[job.path] = Self.image(src) }
    for tile in tiles where tile.folder && found["\(tile.path)/index.html"] == nil && insides[key(tile)] == nil {
      await lookInside(tile, root: root)
    }
  }

  /// How many of a folder tile's entries it shows.
  private static let insideCount = 4

  /// A folder tile's newest entries, files before folders, as the files page lists them; their thumbnails by the system.
  private func lookInside(_ tile: DeskTile, root: String) async {
    guard let address, let resolve, let page = await get(address, "/api/view", ["view": "files", "dir": tile.path, "sort": "-modified"]) else { return }
    let rows = Self.flat(page["blocks"] as? [[String: Any]] ?? []).first { $0["kind"] as? String == "table" }?["rows"] as? [[String: Any]] ?? []
    let places = rows.compactMap { $0["place"] as? [String: Any] }.compactMap { p -> (path: String, file: Bool)? in
      (p["path"] as? String).map { ($0, p["kind"] as? String == "file") }
    }
    let chosen = (places.filter(\.file) + places.filter { !$0.file }).prefix(Self.insideCount).map(\.path)
    let found = Dictionary(await resolve(Array(chosen)).map { ($0.place, $0) }) { a, _ in a }
    let jobs = chosen.enumerated().compactMap { i, path in found[path].map { Thumbnails.Job(path: "\(i)", token: $0.token, file: $0) } }
    var made: [Int: NSImage] = [:]
    _ = await thumbnails.make(jobs, library: root, px: 240) { job, src in made[Int(job.path) ?? 0] = Self.image(src) }
    insides[key(tile)] = made.keys.sorted().compactMap { made[$0] }
  }

  private static func image(_ src: String) -> NSImage? {
    guard let comma = src.firstIndex(of: ","), let data = Data(base64Encoded: String(src[src.index(after: comma)...])) else { return nil }
    return NSImage(data: data)
  }

  func key(_ tile: DeskTile) -> String { "\(tile.path)\u{0}\(tile.token ?? "")" }

  /// The icon of the item a line is about, when it is a tile's with one.
  func icon(of line: DeskLine) -> NSImage? {
    tiles.first { $0.path == line.path }.flatMap { icons[key($0)] }
  }

  // MARK: A tile open in the panel

  /// The glass grows with what the tile shows when that is read soon enough; else with its thumbnail,
  /// and what it shows comes in once it is read.
  func show(_ tile: DeskTile) {
    close()
    let opening = openings
    Log.line("desk: open \(tile.path)")
    look(tile)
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
    entryImages = [:]
  }

  /// The tile in the main window, on its item's panel.
  func openInWindow(_ tile: DeskTile) { open(tile.link) }

  /// A link that leaves a plugin's page in the panel, in the browser.
  func follow(_ url: URL) { onMessage?(["type": "open-target", "target": url.absoluteString]) }

  /// An entry of the open folder in its default application: the panel opens one level and no deeper.
  func launch(_ entry: DeskEntry) {
    onMessage?(["type": "launch", "paths": [entry.path]])
  }

  /// The tile's file in its default application, as the window's 打开 opens it; a card's, the place it points at.
  func launch(_ tile: DeskTile) {
    look(tile)
    if let opens = tile.card?.opens {
      onMessage?(["type": "open-target", "target": opens])
    } else {
      onMessage?(["type": "launch", "paths": [tile.path]])
    }
  }

  /// A presented item its plugin draws is drawn by the plugin's bundle, else by its web module; else a
  /// card shows its file, or itself; a site is its index.html by Quick Look; a file is read as `read(file:)` reads it.
  private func read(_ tile: DeskTile) async -> DeskContent {
    if tile.bundle, let address, let answer = await get(address, "/api/item-preview", ["path": tile.path]), let preview = PluginPreview(answer, address: address) {
      if let mac = preview.mac, let view = PreviewBundles.view(mac, context: preview.context(path: tile.path)) { return .native(view) }
      if preview.web != nil, let page = Self.hostPage(tile.path, on: address) { return .web(page) }
    }
    if let card = tile.card {
      guard let shows = card.shows else { return .card(card) }
      return await read(file: shows)
    }
    if tile.bundle, let index = await local("\(tile.path)/index.html") { return .preview(index) }
    if tile.folder, let entries = await entries(of: tile) { return .folder(entries) }
    if tile.bundle { return await local(tile.path).map(DeskContent.preview) ?? .missing }
    return await read(file: tile.path)
  }

  /// The server's page that draws an item with its plugin's web module, for the panel: the token in its
  /// query, the item, the language and the appearance in its fragment.
  private static func hostPage(_ path: String, on address: URL) -> URL? {
    guard var parts = URLComponents(url: address, resolvingAgainstBaseURL: false) else { return nil }
    let token = parts.queryItems?.first { $0.name == "token" }
    parts.path = "/plugin-kit/preview.html"
    parts.queryItems = token.map { [$0] }
    let dark = NSApp.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
    let said: [(String, String)] = [("path", path), ("lang", Speech.spoken.rawValue), ("scheme", dark ? "dark" : "light")]
    parts.percentEncodedFragment = said.map { "\($0)=\($1.addingPercentEncoding(withAllowedCharacters: formSafe) ?? "")" }.joined(separator: "&")
    return parts.url
  }

  /// What a value keeps unescaped in a fragment read as `URLSearchParams` reads one.
  private static let formSafe = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~")

  /// A folder's first level, as the first page of the files page lists it; the thumbnails come after, one by one.
  private func entries(of tile: DeskTile) async -> [DeskEntry]? {
    guard let address, let resolve, let page = await get(address, "/api/view", ["view": "files", "dir": tile.path]) else { return nil }
    let rows = Self.flat(page["blocks"] as? [[String: Any]] ?? []).first { $0["kind"] as? String == "table" }?["rows"] as? [[String: Any]] ?? []
    let places = rows.compactMap { $0["place"] as? [String: Any] }.compactMap { p -> (path: String, file: Bool)? in
      (p["path"] as? String).map { ($0, p["kind"] as? String == "file") }
    }
    let found = Dictionary(await resolve(places.map(\.path)).map { ($0.place, $0) }) { a, _ in a }
    let entries = places.map { DeskEntry(path: $0.path, file: $0.file, local: found[$0.path]) }
    let opening = openings
    Task {
      guard let library = library?() else { return }
      let jobs = entries.compactMap { e in e.local.map { Thumbnails.Job(path: e.path, token: $0.token, file: $0) } }
      _ = await thumbnails.make(jobs, library: realPath(library), px: 240) { [weak self] job, src in
        guard let self, self.openings == opening else { return }
        self.entryImages[job.path] = Self.image(src)
      }
    }
    return entries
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

  // MARK: What was copied

  /// The clipboard's change last seen, and the watch on it while the panel is on the desktop.
  private var seenChange = 0
  private var watching: Task<Void, Never>?
  /// Whether the pointer is on what was copied: it stays while it is.
  private var clipHeld = false
  /// How long what was copied shows; how long it stays once the pointer leaves it after that.
  static let clipFor: TimeInterval = 60
  private static let clipGrace: TimeInterval = 4
  /// Items the apps that wrote them mark as not to be kept or shown: a password, something passing through.
  private static let unkept: Set<NSPasteboard.PasteboardType> = [
    NSPasteboard.PasteboardType("org.nspasteboard.ConcealedType"), NSPasteboard.PasteboardType("org.nspasteboard.TransientType"),
    NSPasteboard.PasteboardType("org.nspasteboard.AutoGeneratedType"),
  ]

  /// Looks at the clipboard's change count, which reads nothing of it, a few times a second while the
  /// panel is on the desktop. What was there before it was shown is not new.
  func watchClipboard() {
    guard watching == nil else { return }
    seenChange = pasteboard.changeCount
    watching = Task { [weak self] in
      while !Task.isCancelled {
        try? await Task.sleep(for: .milliseconds(700))
        self?.tick()
      }
    }
  }

  func stopWatching() {
    watching?.cancel()
    watching = nil
    setClipAside()
  }

  private func tick() {
    let change = pasteboard.changeCount
    if change != seenChange {
      seenChange = change
      // What was shown is no longer what is on the clipboard.
      if clip != nil { setClipAside() }
      // What this app copied, such as a path from its own page, is not news to the owner.
      if hooks || NSWorkspace.shared.frontmostApplication != NSRunningApplication.current { Task { await copied(change, pasted: false) } }
    }
    if let clip, !clipHeld, Date() >= clip.until { setClipAside() }
  }

  /// ⌘V on the panel: what is on the clipboard now, shown for another minute. A paste the owner made
  /// reads the clipboard without the system asking.
  func pasted() {
    seenChange = pasteboard.changeCount
    Task { await copied(seenChange, pasted: true) }
  }

  /// Something new on the clipboard: read when the owner pasted it or lets the app read the clipboard;
  /// else only what the system tells without reading it, and nothing when the owner refused.
  private func copied(_ change: Int, pasted: Bool) async {
    let content: DeskClip.Content?
    if pasted || clipAccess == .allow {
      content = read()
    } else if clipAccess == .deny {
      content = nil
    } else {
      content = await detected()
    }
    guard let content, change == pasteboard.changeCount, takesFiles else { return }
    Log.line("desk: copied \(content.word)")
    let first = DeskClipMeta.first(content)
    clipMeta = first
    clip = DeskClip(change: change, content: content, until: Date().addingTimeInterval(Self.clipFor))
    let more = await DeskClipMeta.more(content, first)
    if clip?.change == change { clipMeta = more }
  }

  /// The clipboard's first item: files, a folder, a picture, a web address or text; nothing for an item
  /// its app marks as private.
  private func read() -> DeskClip.Content? {
    let types = Set(pasteboard.types ?? [])
    guard types.isDisjoint(with: Self.unkept) else { return nil }
    if let urls = pasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL], !urls.isEmpty {
      let values = urls.count == 1 ? try? urls[0].resourceValues(forKeys: [.isDirectoryKey, .isPackageKey]) : nil
      return values?.isDirectory == true && values?.isPackage != true ? .folder(urls[0]) : .files(urls)
    }
    if !types.isDisjoint(with: [.png, .tiff, NSPasteboard.PasteboardType(UTType.jpeg.identifier)]), let image = NSImage(pasteboard: pasteboard),
      let tiff = image.tiffRepresentation, let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) {
      return .picture(image, png)
    }
    guard let text = pasteboard.string(forType: .string), !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
    let word = text.trimmingCharacters(in: .whitespacesAndNewlines)
    if !word.contains(where: \.isWhitespace), let url = URL(string: word), ["http", "https"].contains(url.scheme?.lowercased() ?? ""), url.host != nil { return .web(url) }
    return .text(text)
  }

  /// What the system tells of the clipboard without reading it, and without asking the owner.
  private func detected() async -> DeskClip.Content? {
    guard #available(macOS 15.4, *) else { return nil }
    // The system's pasteboard object, asked from here alone.
    nonisolated(unsafe) let board = pasteboard
    let type = try? await board.detectedMetadata(for: [\.contentType]).contentType
    guard type == nil else { return .unread(type, web: false) }
    let patterns = try? await board.detectedPatterns(for: [\.probableWebURL])
    return .unread(nil, web: patterns?.contains(\.probableWebURL) ?? false)
  }

  /// The pointer on what was copied, or off it: it stays while the pointer is on it, and a little after.
  func holdClip(_ on: Bool) {
    clipHeld = on
    if !on, let clip, clip.until < Date().addingTimeInterval(Self.clipGrace) { self.clip?.until = Date().addingTimeInterval(Self.clipGrace) }
  }

  /// A check's own clipboard is always readable.
  var clipAccess: DeskClipAccess { access ?? readable?() ?? .allow }

  /// The guide that leads the owner to let the app read the clipboard.
  func allowClipboard() { onMessage?(["type": "clipboard-guide"]) }

  func setClipAside() {
    clip = nil
    clipMeta = DeskClipMeta()
    clipHeld = false
  }

  /// What was copied, added: files as they are, a folder or a web address as a link, text and a picture
  /// as a file written from them. Not read yet, it is read now: the owner asked, and the system may ask them first.
  func saveClip() {
    guard let clip, takesFiles, clip.change == pasteboard.changeCount else { return setClipAside() }
    var content = clip.content
    if case .unread = content {
      guard let read = read() else { return setClipAside() }
      content = read
    }
    setClipAside()
    close()
    switch content {
    case .files(let urls): bring(.files(urls, made: false), urls.map(DeskIncoming.Item.init(file:)))
    case .folder(let url): bring(.link(url.path, name: url.lastPathComponent), [DeskIncoming.Item(name: "\(url.lastPathComponent).link", icon: NSWorkspace.shared.icon(forFile: url.path))])
    case .web(let url):
      let name = (url.host ?? "link").replacingOccurrences(of: "^www\\.", with: "", options: .regularExpression)
      bring(.link(url.absoluteString, name: name), [DeskIncoming.Item(name: "\(name).link", icon: NSWorkspace.shared.icon(for: .internetLocation))])
    case .text(let text): staged(Data(text.utf8), named: "\(Self.textName(text)).txt").map { bring(.files([$0], made: true), [DeskIncoming.Item(file: $0)]) }
    case .picture(_, let png): staged(png, named: "\(L("粘贴的图片 {0}", Self.stamp.string(from: Date()))).png").map { bring(.files([$0], made: true), [DeskIncoming.Item(file: $0)]) }
    case .unread: break
    }
  }

  private func bring(_ save: DeskClipSave, _ items: [DeskIncoming.Item]) {
    incoming = DeskIncoming(items: items, phase: .adding)
    guard let onClip else { return finish() }
    onClip(save) { [weak self] i, place, problem in self?.added(i, place, problem) }
  }

  /// The clipboard's text or picture as a file in a folder of its own under the system's temporary
  /// folder, named as it will be in the library.
  private func staged(_ data: Data, named name: String) -> URL? {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent("PneumaBaseClip-\(UUID().uuidString)", isDirectory: true)
    let file = folder.appendingPathComponent(name)
    do {
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      try data.write(to: file)
      return file
    } catch {
      Log.line("desk: clip not written: \(error.localizedDescription)")
      return nil
    }
  }

  /// Text's file name: its first line, short, without what a path cannot hold.
  private static func textName(_ text: String) -> String {
    let line = text.split(whereSeparator: \.isNewline).first.map(String.init)?.trimmingCharacters(in: .whitespaces) ?? ""
    let cleaned = line.replacingOccurrences(of: "[/:\\\\]", with: " ", options: .regularExpression).replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
    let short = String(cleaned.prefix(30)).trimmingCharacters(in: .whitespaces.union(.punctuationCharacters))
    return short.isEmpty ? L("粘贴的文字") : short
  }

  private static let stamp: DateFormatter = {
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.dateFormat = "yyyy-MM-dd HH.mm.ss"
    return f
  }()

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
    onFiles(files) { [weak self] i, place in self?.added(i, place, nil) }
  }

  private func added(_ i: Int, _ place: String?, _ problem: String?) {
    guard var incoming, incoming.phase == .adding else { return }
    incoming.placed[i] = place ?? ""
    if place == nil, let problem { incoming.problem = problem }
    self.incoming = incoming
    if incoming.placed.count == incoming.items.count { finish() }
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
      (c["title"] as? String).map {
        DeskCard(title: $0, shows: c["shows"] as? String, opens: c["opens"] as? String, picture: c["picture"] as? String, icon: c["icon"] as? String, about: c["about"] as? String)
      }
    }
    return DeskTile(
      id: row["key"] as? String ?? path, path: path, bundle: place["kind"] as? String == "bundle", token: place["token"] as? String,
      mark: mark(cells["who"]?["actor"], text: cells["who"]?["text"] as? String), origin: cells["origin"]?["text"] as? String ?? "",
      at: Self.date(cells["at"]?["at"]), link: row["link"] as? [String: Any], icon: cells["path"]?["icon"] as? String, card: card,
      unseen: place["unseen"] as? Bool == true)
  }

  private func line(_ row: [String: Any]) -> DeskLine? {
    guard let key = row["key"] as? String else { return nil }
    let sentence = row["text"] as? String ?? ""
    let title = row["title"] as? String ?? (row["path"] as? String).map { ($0 as NSString).lastPathComponent } ?? row["name"] as? String ?? sentence
    return DeskLine(
      id: key, mark: mark(row["actor"], text: nil), act: row["act"] as? String, via: row["via"] as? String, kind: row["icon"] as? String, title: title,
      path: row["path"] as? String, sentence: sentence, at: Self.date(row["at"]),
      link: row["link"] as? [String: Any], unseen: (row["place"] as? [String: Any])?["unseen"] as? Bool == true)
  }

  /// An actor as the page marks it: the owner, an agent by its product when its name names one, or a plugin by its name.
  private func mark(_ actor: Any?, text: String?) -> DeskMark {
    guard let actor = actor as? [String: Any] else { return DeskMark(name: (actor as? String) ?? text ?? "", owner: false, agent: false, product: nil) }
    let name = actor["name"] as? String ?? text ?? ""
    if actor["kind"] as? String == "owner" {
      let id = actor["id"] as? String
      // The person at this machine by the name they set, as the pages name them.
      return DeskMark(name: isMe(id) ? ownerName ?? name : name, owner: true, agent: false, product: nil, id: id)
    }
    return DeskMark(name: text ?? name, owner: false, agent: true, product: product(of: name))
  }

  /// The product a name goes by, matched whole, then by its first word, as the page matches it.
  private func product(of name: String) -> String? {
    let lower = name.lowercased()
    let first = lower.split(whereSeparator: { !($0.isLetter || $0.isNumber) }).first.map(String.init) ?? ""
    return products.first { $0.names.contains(lower) }?.product ?? products.first { $0.names.contains(first) }?.product
  }

  /// Opening an item is the person's look at it, their `inspect` of it: what an agent added is no longer
  /// 未读 to them. Only an item that is asks; the panel loads again to show it read.
  private func look(_ tile: DeskTile) {
    guard tile.unseen, let address, var parts = URLComponents(url: address, resolvingAgainstBaseURL: false) else { return }
    let token = parts.queryItems?.first { $0.name == "token" }
    parts.path = "/api/call"
    parts.queryItems = token.map { [$0] }
    guard let url = parts.url, let body = try? JSONSerialization.data(withJSONObject: ["call": ["face": "agent", "verb": "inspect", "request": ["target": tile.path]], "confirmed": false]) else { return }
    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "content-type")
    request.httpBody = body
    Task {
      _ = try? await URLSession.shared.data(for: request)
      await load()
    }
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

/// The panel's window: it takes the keyboard when it is clicked, so ⌘V reaches it, without making the
/// app active.
private final class DeskWindow: NSPanel {
  override var canBecomeKey: Bool { true }
}

/// The panel's view: it takes drops and ⌘V, and acts on the first click.
final class DeskHost: NSHostingView<AnyView> {
  weak var model: DeskModel?

  required init(rootView: AnyView) {
    super.init(rootView: rootView)
    registerForDraggedTypes([.fileURL])
  }

  @MainActor @preconcurrency required dynamic init?(coder: NSCoder) { nil }

  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

  /// ⌘V while the panel has the keyboard, the app active or not: what is on the clipboard shows again.
  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    guard event.modifierFlags.intersection(.deviceIndependentFlagsMask) == .command, event.charactersIgnoringModifiers == "v" else { return super.performKeyEquivalent(with: event) }
    model?.pasted()
    return true
  }

  /// 粘贴 in the app's menu while the panel has the keyboard.
  @objc func paste(_ sender: Any?) { model?.pasted() }

  private func files(_ info: NSDraggingInfo) -> [URL] {
    info.draggingPasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
  }

  /// Files over the size shown, from outside, while the panel takes files: a drag out of the main window
  /// is no drop.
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

/// Where the panel's view is: on the desktop, or in the menu bar panel.
enum DeskPlace { case desktop, tray }

@available(macOS 26.0, *)
struct DeskView: View {
  @ObservedObject var model: DeskModel
  let place: DeskPlace
  @Namespace private var glass
  @State private var hovering = false
  /// How much the glass has swollen: a little, and back, each time the panel glints.
  @State private var swell: CGFloat = 1
  /// How many tiles show. With the size the panel is drawn at (`DeskModel.drawn`) it follows the size
  /// chosen in two steps, so a row of tiles never crosses the pane under it: growing, the room opens and
  /// then the row forms in it; shrinking, the row goes and then the room closes.
  @State private var tileCount: Int?

  /// The head's buttons: always in the menu bar panel; on the desktop while the pointer is on the panel or it has the keyboard.
  private var controlsShown: Bool { place == .tray || hovering || model.keyed }

  var body: some View {
    let size = model.drawn ?? model.size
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
              OpenedView(model: model, tile: opened, place: place)
                .glassEffectID(opened.id, in: glass)
            } else {
              tilesPart(size)
              foot(size).frame(maxHeight: .infinity)
            }
          }
          .padding(pad)
          .frame(width: size.width, height: size.height, alignment: .top)
          .environment(\.glint, Glint(count: model.glint, size: CGSize(width: size.width, height: size.height)))
          .coordinateSpace(.named(Glint.space))
          .environment(\.raised, place == .desktop && model.raised)
          .animation(.easeInOut(duration: 0.3), value: model.raised)
        }
        // Asked to be looked at: the glass swells a little and settles, as a glint crosses it. A plain
        // scale, so what the drag below covers is the same view as without it.
        .scaleEffect(swell)
        .onChange(of: model.glint) {
          withAnimation(.easeOut(duration: 0.3)) { swell = 1.007 } completion: {
            withAnimation(.smooth(duration: 0.9)) { swell = 1 }
          }
        }
        .background(Color.white.opacity(0.001))
        .contentShape(Rectangle())
        .gesture(DragGesture(minimumDistance: 3).onChanged { _ in if place == .desktop { model.follow() } }.onEnded { _ in model.release() })
        .contextMenu { menu }
        .onHover { on in withAnimation(.easeOut(duration: 0.18)) { hovering = on } }
      }
    }
    .onAppear { model.drawn = model.size }
    .onChange(of: model.size) { old, new in
      // The tiles that show, which are fewer beside what was copied.
      let shows = { (size: DeskSize) in model.clip == nil ? size.tiles : size.tilesBesideClip }
      let grows = shows(new) > shows(old), shrinks = shows(new) < shows(old)
      if shrinks {
        withAnimation(.easeOut(duration: 0.12)) { tileCount = shows(new) }
      } else {
        withAnimation(flow) {
          model.drawn = new
          if grows { tileCount = shows(old) }
        }
      }
      guard grows || shrinks else { return }
      Task {
        try? await Task.sleep(for: .seconds(shrinks ? 0.12 : 0.2))
        guard shows(model.size) == shows(new) else { return }
        withAnimation(shrinks ? flow : .smooth(duration: 0.26)) {
          model.drawn = model.size
          tileCount = nil
        }
      }
    }
    .animation(flow, value: model.opened?.id)
    .animation(flow, value: model.incoming?.phase)
    .animation(flow, value: model.clip?.change)
  }

  @ViewBuilder private var menu: some View {
    Picker(L("尺寸"), selection: $model.size) {
      ForEach(DeskSize.allCases, id: \.self) { Text($0.word).tag($0) }
    }
    .pickerStyle(.inline)
    Divider()
    Button(L("打开主窗口")) { model.open(nil) }
    Button(L("设置…")) { model.open(["view": "settings", "params": [String: String](), "target": "main"]) }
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
    .pane(in: Capsule())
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
      .onTapGesture { model.open(home) }
    if model.waiting > 0 {
      Button { model.open(home) } label: {
        HStack(spacing: 5) {
          Circle().fill(Color.orange).frame(width: 6, height: 6)
          Text(L("{0} 项待处理", model.waiting)).font(.system(size: 11.5, weight: .medium)).lineLimit(1).fixedSize()
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 3)
        .background(Color.orange.opacity(0.16), in: Capsule())
      }
      .buttonStyle(.plain)
      .help(L("在主窗口中查看"))
    }
    Spacer(minLength: 6)
    if controlsShown {
      controls.transition(.opacity)
    } else {
      HStack(spacing: -6) {
        ForEach(agents, id: \.name) { Avatar(mark: $0, size: 24, grounded: true).overlay(Circle().stroke(.white.opacity(0.45), lineWidth: 1)) }
      }
      .transition(.opacity)
    }
  }

  private var home: [String: Any] { ["view": "home", "params": [String: String](), "target": "main"] }

  /// Pin it to the desktop or take it off, its size, and the main window.
  private var controls: some View {
    HStack(spacing: 6) {
      HeaderButton(symbol: model.onDesk ? "pin.slash" : "pin", help: model.onDesk ? L("从桌面移除") : L("固定到桌面")) {
        model.onPlace?(model.onDesk ? .tray : .desktop)
      }
      SizeSwitch(size: $model.size)
      HeaderButton(symbol: "macwindow", help: L("打开主窗口")) { model.open(nil) }
    }
  }

  /// The agents of the tiles and lines shown, each once, at most three.
  private var agents: [DeskMark] {
    var seen = Set<String>()
    return (model.tiles.map(\.mark) + model.lines.map(\.mark)).filter { !$0.owner && seen.insert($0.name).inserted }.prefix(3).map { $0 }
  }

  @ViewBuilder private func tilesPart(_ size: DeskSize) -> some View {
    let room = Array(model.tiles.prefix(model.clip == nil ? size.tiles : size.tilesBesideClip))
    let shown = tileCount ?? room.count
    if model.clip != nil && room.isEmpty {
      EmptyView()
    } else if room.isEmpty {
      Text(model.tilesEmpty).font(.system(size: 12)).foregroundStyle(.secondary)
        .frame(maxWidth: .infinity, minHeight: 80)
        .pane(in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .glassEffectID("empty", in: glass)
    } else {
      TileRows(gap: spacing) {
        ForEach(Array(room.enumerated()), id: \.element.id) { i, tile in
          let view = TileView(model: model, tile: tile, thumbnail: size.thumbnail, compact: size != .large)
          if i < shown {
            // A tile that comes or goes with a row forms where it stands, not out of the pane beside it.
            view.glassEffectID(tile.id, in: glass).glassEffectTransition(.materialize)
          } else {
            // The room of a tile whose row is coming or has just gone.
            view.hidden()
          }
        }
      }
    }
  }

  /// The panel's foot: what happened, and under it the zone that takes files; what was copied last
  /// takes all of it while it shows.
  @ViewBuilder private func foot(_ size: DeskSize) -> some View {
    if let clip = model.clip {
      ClipView(model: model, clip: clip, target: model.dropTarget?() ?? "inbox/", size: size)
        .frame(maxHeight: .infinity)
        .glassEffectID("well", in: glass)
        .transition(.opacity)
    } else {
      VStack(spacing: spacing) {
        lines(size)
        zone(size)
      }
    }
  }

  private func lines(_ size: DeskSize) -> some View {
    let shown = Array(model.lines.prefix(size.lines))
    return VStack(alignment: .leading, spacing: 9) {
      if shown.isEmpty { Text(model.linesEmpty).font(.system(size: 12)).foregroundStyle(.secondary) }
      ForEach(shown) { LineView(model: model, line: $0) }
    }
    .padding(14)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .clipped()
    .pane(in: RoundedRectangle(cornerRadius: 24, style: .continuous))
    .glassEffectID("lines", in: glass)
    .glassEffectTransition(.materialize)
  }

  /// The zone that takes files, across the foot: dropped on the panel, or chosen with it. Files held
  /// over the panel, or added, grow it into the box that shows them.
  private func zone(_ size: DeskSize) -> some View {
    Button { model.choose() } label: {
      HStack(spacing: 8) {
        Image(systemName: "plus").font(.system(size: 14, weight: .semibold))
        Text(L("添加到 {0}", model.dropTarget?() ?? "inbox/")).font(.system(size: 12.5, weight: .medium)).lineLimit(1).truncationMode(.middle)
      }
      .foregroundStyle(.secondary)
      .frame(maxWidth: .infinity)
      .frame(height: size.zone)
      .contentShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
      .pane(in: RoundedRectangle(cornerRadius: 22, style: .continuous), interactive: true)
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
    .glinting(in: RoundedRectangle(cornerRadius: 26, style: .continuous))
    .glassEffect(.regular.tint(.accentColor.opacity(incoming.phase == .done ? 0.32 : 0.18)).interactive(), in: RoundedRectangle(cornerRadius: 26, style: .continuous))
  }

  private var name: String {
    incoming.items.count == 1 ? incoming.items[0].name : L("{0} 项", incoming.items.count)
  }

  private var over: some View {
    VStack(spacing: 14) {
      ZStack {
        ForEach(Array(incoming.items.prefix(3).enumerated().reversed()), id: \.offset) { i, item in
          Image(nsImage: item.icon).resizable().frame(width: 58, height: 58)
            .rotationEffect(.degrees(Double(i) * 9 - Double(min(incoming.items.count, 3) - 1) * 4.5))
            .offset(x: CGFloat(i) * 14 - CGFloat(min(incoming.items.count, 3) - 1) * 7)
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
          ForEach(Array(incoming.items.enumerated()), id: \.offset) { i, item in
            HStack(spacing: 9) {
              Image(nsImage: item.icon).resizable().frame(width: 22, height: 22)
              Text(item.name).font(.system(size: 12, weight: .medium)).lineLimit(1).truncationMode(.middle)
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
    let failed = incoming.items.count - incoming.added
    return VStack(spacing: 10) {
      DoneMark(added: incoming.added > 0)
      if incoming.added > 0 {
        Text(incoming.added == 1 ? L("已添加 {0}，标记为我导入", incoming.placed.values.first { !$0.isEmpty } ?? "") : L("已添加到 {0}/：{1} 个条目，标记为我导入", target.trimmingCharacters(in: CharacterSet(charactersIn: "/")), incoming.added))
          .font(.system(size: 12.5, weight: .semibold)).multilineTextAlignment(.center).lineLimit(2)
      }
      if failed > 0 { Text(L("{0} 项未能添加", failed)).font(.system(size: 11.5)).foregroundStyle(.secondary) }
      if let problem = incoming.problem { Text(problem).font(.system(size: 11)).foregroundStyle(.secondary).multilineTextAlignment(.center).lineLimit(3) }
    }
  }
}

/// A glint across the panel each time it asks to be looked at: one soft band of light, slanted, crossing
/// from its top left to its bottom right as light runs over glass, brightest where it catches the edges.
/// Every piece of glass shows the part of the band that crosses it, measured in the panel's space, so the
/// pieces light up together and nothing is drawn on the desktop between them.
struct Glint: Equatable {
  static let space = "desk"
  static let duration: TimeInterval = 1.6
  /// The band's slant: it runs along this direction, 25 degrees below the horizontal.
  static let along = CGVector(dx: cos(25 * Double.pi / 180), dy: sin(25 * Double.pi / 180))
  var count = 0
  var size = CGSize.zero
}

extension EnvironmentValues {
  @Entry var glint = Glint()
  /// The panel is over the windows (`DeskModel.raised`).
  @Entry var raised = false
}

extension View {
  /// The panel's glint, on a piece of glass of this shape.
  func glinting<S: Shape>(in shape: S) -> some View {
    overlay { GlintLight(shape: shape).clipShape(shape).allowsHitTesting(false) }
  }

  /// One of the panel's pieces of glass, glinting with it: clear on the desktop, where the wallpaper is behind
  /// it; the system's regular, frosted glass over the windows, so their text does not show through its own.
  @available(macOS 26.0, *)
  func pane<S: Shape>(in shape: S, interactive: Bool = false) -> some View {
    modifier(Pane(shape: shape, interactive: interactive))
  }
}

@available(macOS 26.0, *)
private struct Pane<S: Shape>: ViewModifier {
  let shape: S
  let interactive: Bool
  @Environment(\.raised) private var raised

  func body(content: Content) -> some View {
    let glass: Glass = raised ? .regular : .clear
    content.glinting(in: shape).glassEffect(interactive ? glass.interactive() : glass, in: shape)
  }
}

private struct GlintLight<S: Shape>: View {
  let shape: S
  @Environment(\.glint) private var glint
  @Environment(\.colorScheme) private var scheme
  @State private var start: Date?

  var body: some View {
    TimelineView(.animation(paused: start == nil)) { context in
      GeometryReader { geo in
        let frame = geo.frame(in: .named(Glint.space))
        Canvas { g, size in
          guard let start else { return }
          let p = min(1, max(0, context.date.timeIntervalSince(start) / Glint.duration))
          let eased = 0.5 - 0.5 * cos(Double.pi * p)
          let along = Glint.along
          // How far the panel reaches along the slant, and the band's half width on it.
          let span = glint.size.width * along.dx + glint.size.height * along.dy
          let half = max(80, span * 0.22)
          let at = -half + (span + 2 * half) * eased
          let mid = CGPoint(x: along.dx * at - frame.minX, y: along.dy * at - frame.minY)
          let from = CGPoint(x: mid.x - along.dx * half, y: mid.y - along.dy * half)
          let to = CGPoint(x: mid.x + along.dx * half, y: mid.y + along.dy * half)
          let strength = pow(sin(Double.pi * p), 1.5)
          let dark = scheme == .dark
          let band = { (peak: Double) in
            GraphicsContext.Shading.linearGradient(
              Gradient(stops: [.init(color: .white.opacity(0), location: 0), .init(color: .white.opacity(peak * strength), location: 0.5), .init(color: .white.opacity(0), location: 1)]),
              startPoint: from, endPoint: to)
          }
          var light = g
          if dark { light.blendMode = .plusLighter }
          light.fill(Path(CGRect(origin: .zero, size: size)), with: band(dark ? 0.05 : 0.10))
          light.stroke(shape.path(in: CGRect(origin: .zero, size: size).insetBy(dx: 0.5, dy: 0.5)), with: band(dark ? 0.4 : 0.5), lineWidth: 1)
        }
      }
    }
    .onChange(of: glint.count) {
      let now = Date.now
      start = now
      DispatchQueue.main.asyncAfter(deadline: .now() + Glint.duration + 0.3) { if start == now { start = nil } }
    }
  }
}

/// The panel's size as one button: drawn as the panel's own shape at that size (wide and low, narrow and
/// tall, large), which flows into the next with the panel; a click goes small, medium, large, and round again.
struct SizeSwitch: View {
  @Binding var size: DeskSize

  /// The panel's shape at each size, in points: its width and height, scaled down to fit a button.
  private var shape: CGSize {
    switch size {
    case .small: CGSize(width: 12, height: 9)
    case .medium: CGSize(width: 10, height: 15)
    case .large: CGSize(width: 15, height: 17)
    }
  }

  private var next: DeskSize {
    let all = DeskSize.allCases
    return all[(all.firstIndex(of: size)! + 1) % all.count]
  }

  var body: some View {
    Button {
      size = next
    } label: {
      RoundedRectangle(cornerRadius: 3, style: .continuous)
        .strokeBorder(lineWidth: 1.5)
        .frame(width: shape.width, height: shape.height)
        .frame(width: 24, height: 24)
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .foregroundStyle(.secondary)
    .help(L("尺寸：{0}", size.word))
    .accessibilityLabel(L("尺寸：{0}", size.word))
  }
}

struct HeaderButton: View {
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
  let place: DeskPlace

  var body: some View {
    ZStack {
      shown.transition(.opacity)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .padding(8)
    .glinting(in: RoundedRectangle(cornerRadius: 26, style: .continuous))
    .glassEffect(.regular, in: RoundedRectangle(cornerRadius: 26, style: .continuous))
    .animation(.easeOut(duration: 0.16), value: model.content?.word)
  }

  @ViewBuilder private var shown: some View {
    switch model.content {
    case nil:
      // Until it is read: its thumbnail, else its kind; never a spinner.
      if let image = model.images[model.key(tile)] { picture(image).opacity(0.6) } else { Image(systemName: kindSymbol(tile)).font(.system(size: 34, weight: .light)).foregroundStyle(.tertiary) }
    case .native(let view):
      // The plugin made one view, which one window holds: the panel that is shown, on the desktop or under the icon.
      if place == (model.onDesk ? .desktop : .tray) { BundleView(view: view).clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous)) }
    case .web(let url): PluginPage(url: url, poster: model.images[model.key(tile)], leave: model.follow)
    case .image(let image): picture(image)
    case .pdf(let document): PDFPages(document: document).clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
    case .video(let player): VideoView(player: player, poster: model.images[model.key(tile)]).clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
    case .folder(let entries): FolderGrid(model: model, entries: entries)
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
      // What the item says of itself: its picture, its icon and title, where it points, and its description.
      let key = model.key(tile)
      paper(
        VStack(alignment: .leading, spacing: 14) {
          if let image = model.images[key] {
            Color.clear.aspectRatio(1.91, contentMode: .fit)
              .overlay { Image(nsImage: image).resizable().scaledToFill() }
              .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
          } else if let icon = model.icons[key] {
            IconWash(icon: icon, side: 72).aspectRatio(1.91, contentMode: .fit).clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
          }
          HStack(spacing: 12) {
            if let icon = model.icons[key] {
              SiteIcon(icon: icon, side: 40)
            } else {
              Image(systemName: kindSymbol(tile)).font(.system(size: 18)).foregroundStyle(.secondary)
                .frame(width: 40, height: 40).background(Color.primary.opacity(0.07), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
            VStack(alignment: .leading, spacing: 3) {
              Text(card.title).font(.system(size: 14, weight: .semibold)).lineLimit(3)
              if let opens = card.opens {
                Text(opens).font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle).textSelection(.enabled)
              }
            }
          }
          if let about = card.about {
            Text(about).font(.system(size: 12.5)).foregroundStyle(.secondary).lineSpacing(3).fixedSize(horizontal: false, vertical: true)
          }
          Spacer(minLength: 0)
        }
        .padding(18)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading))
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

/// A plugin's web module in the panel: the tile's thumbnail stands in for it until the page has drawn it.
@available(macOS 26.0, *)
private struct PluginPage: View {
  let url: URL
  let poster: NSImage?
  let leave: (URL) -> Void
  @State private var drawn = false

  var body: some View {
    ZStack {
      if !drawn, let poster { Image(nsImage: poster).resizable().scaledToFit().opacity(0.6).transition(.opacity) }
      PluginWebView(url: url, drawn: { withAnimation(.easeOut(duration: 0.16)) { drawn = true } }, leave: leave)
        .opacity(drawn ? 1 : 0)
    }
    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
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
/// A video and its first frame: the system's thumbnail of it stands in until the player can draw the frame
/// itself, so nothing spins and nothing is black while it loads.
private struct VideoView: View {
  let player: AVPlayer
  let poster: NSImage?
  @State private var ready = false

  var body: some View {
    PlayerView(player: player)
      .overlay {
        if !ready, let poster { Image(nsImage: poster).resizable().scaledToFit().transition(.opacity) }
      }
      .onReceive(player.publisher(for: \.currentItem?.status).filter { $0 == .readyToPlay }.first().delay(for: .milliseconds(150), scheduler: RunLoop.main)) { _ in
        withAnimation(.easeOut(duration: 0.2)) { ready = true }
      }
      // As wide and tall as the video, so no black bars fill the rest of the glass.
      .aspectRatio(poster.map { $0.size.width / max($0.size.height, 1) }, contentMode: .fit)
  }
}

/// A folder opened in the panel: its first level as the files page lists it, each entry its thumbnail by
/// the system (its icon until that comes) over its name, as Finder's icon view shows a folder; a few
/// entries are drawn large, two to a row, many small. A click opens an entry in its default application.
private struct FolderGrid: View {
  @ObservedObject var model: DeskModel
  let entries: [DeskEntry]

  var body: some View {
    let few = entries.count <= 4
    if entries.isEmpty {
      Text(L("文件夹为空。")).font(.system(size: 12)).foregroundStyle(.secondary)
    } else {
      ScrollView {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: few ? 140 : 88, maximum: few ? 220 : 124), spacing: 6)], spacing: 10) {
          ForEach(entries) { entry in
            EntryCell(entry: entry, image: model.entryImages[entry.path], side: few ? 120 : 64) { model.launch(entry) }
          }
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 12)
      }
      .scrollIndicators(.automatic)
    }
  }
}

private struct EntryCell: View {
  let entry: DeskEntry
  let image: NSImage?
  let side: CGFloat
  let open: () -> Void
  @State private var hovering = false

  var body: some View {
    Button(action: open) {
      VStack(spacing: 6) {
        Group {
          if let image {
            Image(nsImage: image).resizable().scaledToFit()
              .clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous))
              .shadow(color: .black.opacity(0.2), radius: 2, y: 1)
          } else if let url = entry.local?.url {
            Image(nsImage: NSWorkspace.shared.icon(forFile: url.path)).resizable().scaledToFit()
          } else {
            Image(systemName: entry.file ? "doc" : "folder").font(.system(size: side * 0.44, weight: .light)).foregroundStyle(.secondary)
          }
        }
        .frame(width: side, height: side)
        Text(entry.name).font(.system(size: 11)).lineLimit(2).multilineTextAlignment(.center).truncationMode(.middle)
          .frame(maxWidth: .infinity)
      }
      .padding(.vertical, 8)
      .padding(.horizontal, 4)
      .background(Color.primary.opacity(hovering ? 0.08 : 0), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
      .contentShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
    .buttonStyle(.plain)
    .help(entry.name)
    .onHover { on in withAnimation(.easeOut(duration: 0.12)) { hovering = on } }
  }
}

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
    // As in the main window: a web address or a mail address opens; a file, a share or an app's address does not.
    .environment(\.openURL, OpenURLAction { url in ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? "") ? .systemAction : .discarded })
  }
}

/// Rows of three tiles of one width, the last from the left. Laid out at once, unlike a lazy grid, so
/// while the panel changes size the rows and what stands under them move together.
private struct TileRows: Layout {
  let gap: CGFloat

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let width = proposal.width ?? 0
    let heights = rows(subviews, width)
    let gaps = gap * CGFloat(max(heights.count - 1, 0))
    return CGSize(width: width, height: heights.reduce(0, +) + gaps)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    let side = cell(bounds.width)
    var y = bounds.minY
    for (row, height) in rows(subviews, bounds.width).enumerated() {
      for (column, view) in subviews.dropFirst(row * 3).prefix(3).enumerated() {
        view.place(at: CGPoint(x: bounds.minX + CGFloat(column) * (side + gap), y: y), proposal: ProposedViewSize(width: side, height: height))
      }
      y += height + gap
    }
  }

  private func cell(_ width: CGFloat) -> CGFloat { (width - 2 * gap) / 3 }

  private func rows(_ subviews: Subviews, _ width: CGFloat) -> [CGFloat] {
    stride(from: 0, to: subviews.count, by: 3).map { start in
      subviews.dropFirst(start).prefix(3).map { $0.sizeThatFits(ProposedViewSize(width: cell(width), height: nil)).height }.max() ?? 0
    }
  }
}

@available(macOS 26.0, *)
private struct TileView: View {
  @ObservedObject var model: DeskModel
  let tile: DeskTile
  let thumbnail: CGFloat
  let compact: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: compact ? 5 : 7) {
      // The tile's width decides; a picture wider than it is cut, not let to widen the tile.
      Color.clear
        .frame(height: thumbnail)
        .overlay { picture }
        .clipShape(RoundedRectangle(cornerRadius: compact ? 11 : 14, style: .continuous))
        // Whose it is where an agent's or a plugin's: the owner's own need no mark.
        .overlay(alignment: .bottomTrailing) { if !tile.mark.owner { Avatar(mark: tile.mark, size: compact ? 18 : 22, grounded: true).padding(compact ? 4 : 6) } }
        .overlay(alignment: .topLeading) { if tile.unseen { UnseenDot(size: compact ? 7 : 8).padding(compact ? 5 : 7) } }
      Text(tile.name).font(.system(size: compact ? 11 : 12.5, weight: .semibold)).lineLimit(1)
      if !compact {
        Text([tile.origin, tile.at.map(ago)].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
          .font(.system(size: 10.5)).foregroundStyle(.secondary).lineLimit(1)
      }
    }
    .padding(compact ? 7 : 9)
    .pane(in: RoundedRectangle(cornerRadius: compact ? 18 : 22, style: .continuous), interactive: true)
    .contentShape(RoundedRectangle(cornerRadius: 22))
    .help(tile.path)
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isButton)
    .onTapGesture { model.show(tile) }
  }

  @ViewBuilder private var picture: some View {
    let key = model.key(tile)
    if let inside = model.insides[key], !inside.isEmpty {
      InsideGrid(images: inside)
    } else if let image = model.images[key] {
      Image(nsImage: image).resizable().aspectRatio(contentMode: .fill)
    } else if let icon = model.icons[key] {
      IconWash(icon: icon, side: thumbnail * 0.42)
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
      Avatar(mark: line.mark, size: 20, picture: model.picture(of: line.mark))
      Image(systemName: line.mark.owner ? ownerSymbol(line) : ACT_ICONS[line.act ?? ""] ?? "circle.fill").font(.system(size: 10, weight: .semibold)).foregroundStyle(.secondary)
      if let icon = model.icon(of: line) { SiteIcon(icon: icon, side: 15) }
      Text(line.title).font(.system(size: 12, weight: .medium)).lineLimit(1)
      if line.unseen { UnseenDot(size: 6) }
      Spacer(minLength: 4)
      if let at = line.at { Text(ago(at)).font(.system(size: 10.5)).foregroundStyle(.secondary).lineLimit(1).fixedSize() }
    }
    .contentShape(Rectangle())
    .help(line.sentence)
    .onTapGesture { if let link = line.link { model.open(link) } }
  }
}

/// 未读, as the pages draw it: a small blue dot, set off by a light ring, that asks nothing of the person.
private struct UnseenDot: View {
  let size: CGFloat

  var body: some View {
    Circle().fill(Color(nsColor: .systemBlue)).frame(width: size, height: size)
      .overlay(Circle().strokeBorder(.white.opacity(0.85), lineWidth: 1.5).padding(-1.5))
      .help(L("未读"))
      .accessibilityLabel(L("未读"))
  }
}

/// Who did something, as the pages draw them: the owner their picture, else a person's outline on a grey
/// disc; an agent its product's glyph, else a face, each drawn to look as large as the others; a plugin a
/// puzzle piece; all in one colour on nothing. `grounded`: on a light round ground, where it stands over
/// a picture or over other marks.
private struct Avatar: View {
  let mark: DeskMark
  let size: CGFloat
  var picture: NSImage? = nil
  var grounded = false

  var body: some View {
    // Flattened: on glass the system blends what is drawn toward the glass's own tone, and a mark over a
    // white thumbnail would fade into it in the dark appearance.
    face.frame(width: size, height: size).drawingGroup(opaque: false, colorMode: .nonLinear).help(mark.name)
  }

  @ViewBuilder private var face: some View {
    if mark.owner {
      if let picture {
        Image(nsImage: picture).resizable().scaledToFill().clipShape(Circle()).overlay(Circle().strokeBorder(.secondary.opacity(0.35), lineWidth: 0.5))
      } else {
        Image(systemName: "person").font(.system(size: size * 0.5, weight: .medium)).foregroundStyle(.secondary)
          .frame(width: size, height: size).background(Circle().fill(.secondary.opacity(0.18)))
      }
    } else {
      glyph
        .foregroundStyle(grounded ? Color.black.opacity(0.72) : Color.secondary)
        .padding(grounded ? size * 0.16 : 0)
        .background { if grounded { Circle().fill(.white) } }
    }
  }

  /// Each glyph, read once: a mark is drawn again whenever the panel is.
  @MainActor private static var images: [String: NSImage] = [:]

  /// A glyph of the pages' icons (`agent` is the face of any other agent), drawn in the mark's colour.
  private static func image(_ name: String) -> NSImage? {
    if let image = images[name] { return image }
    guard let url = Bundle.main.url(forResource: name, withExtension: "svg", subdirectory: "agents"), let image = NSImage(contentsOf: url) else { return nil }
    image.isTemplate = true
    images[name] = image
    return image
  }

  @ViewBuilder private var glyph: some View {
    if let image = mark.product.flatMap(Self.image) ?? (mark.agent ? Self.image("agent") : nil) {
      Image(nsImage: image).renderingMode(.template).resizable().scaledToFit()
    } else {
      Image(systemName: "puzzlepiece.extension").resizable().scaledToFit().fontWeight(.medium).padding(size * 0.08)
    }
  }
}

/// The icon of what the owner did in a line: an import by how they brought it (an item of a kind a plugin
/// presents, such as a link, by that kind), any other act by its icon, a line without one as a command.
private func ownerSymbol(_ line: DeskLine) -> String {
  guard line.act == "imported" else { return ACT_ICONS[line.act ?? "command"] ?? "terminal" }
  switch line.via {
  case "paste", "clipboard": return "document.on.clipboard"
  case "upload": return "tray.and.arrow.up"
  default: return line.kind.flatMap { KIND_SYMBOLS[$0] } ?? "tray.and.arrow.up"
  }
}

/// A folder's newest entries side by side, a look inside it: one fills it, two share it, three are one
/// beside two, four are two by two.
struct InsideGrid: View {
  let images: [NSImage]

  var body: some View {
    Group {
      switch images.count {
      case 1: cell(0)
      case 2: HStack(spacing: 3) { cell(0); cell(1) }
      case 3: HStack(spacing: 3) { cell(0); VStack(spacing: 3) { cell(1); cell(2) } }
      default: VStack(spacing: 3) { HStack(spacing: 3) { cell(0); cell(1) }; HStack(spacing: 3) { cell(2); cell(3) } }
      }
    }
    .padding(4)
    .background(Color.primary.opacity(0.06))
  }

  private func cell(_ i: Int) -> some View {
    Color.primary.opacity(0.04)
      .overlay(alignment: .top) { Image(nsImage: images[i]).resizable().scaledToFill() }
      .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
  }
}

/// Each act of a feed row as its symbol.
/// The symbol of a tile's kind: a presented item's icon, else a site's globe or a file's page.
private func kindSymbol(_ tile: DeskTile) -> String {
  tile.icon.flatMap { KIND_SYMBOLS[$0] } ?? (tile.bundle ? "globe" : "doc.text")
}

/// The icons a plugin may give its kind (`PresentedKind.icon`), as symbols.
private let KIND_SYMBOLS: [String: String] = ["link": "link", "globe": "globe", "folder": "folder", "package": "shippingbox", "box": "shippingbox", "file": "doc"]

private let ACT_ICONS: [String: String] = [
  "generated": "sparkles", "imported": "arrow.down.to.line", "changed": "pencil", "moved": "arrow.right", "archived": "archivebox",
  "restored": "arrow.uturn.backward", "note": "text.bubble", "decision": "checkmark.seal", "task": "flag", "basis": "link",
  "removed": "trash", "command": "terminal", "request": "questionmark.bubble", "created": "plus", "on": "globe",
  "off": "network.slash", "connected": "link", "disconnected": "bolt.horizontal", "granted": "key", "revoked": "lock",
  "installed": "square.and.arrow.down", "uninstalled": "trash", "set": "gearshape", "synced": "arrow.triangle.2.circlepath",
  "exported": "square.and.arrow.up", "declined": "xmark", "hidden": "eye.slash", "shown": "eye",
]

/// How long ago, in the app's language: 「3 分钟前」, 「3 min. ago」, 「3 分前」.
@MainActor func ago(_ date: Date) -> String {
  relative.locale = Locale(identifier: Speech.spoken == .zh ? "zh-Hans" : Speech.spoken.rawValue)
  return relative.localizedString(for: date, relativeTo: .now)
}

@MainActor private let relative: RelativeDateTimeFormatter = {
  let f = RelativeDateTimeFormatter()
  f.unitsStyle = .short
  f.dateTimeStyle = .named
  return f
}()
