import AVFoundation
import AppKit
import ImageIO
import PDFKit
import QuickLookThumbnailing
import SwiftUI
import UniformTypeIdentifiers

/// What was copied last, as the panel shows it until it is added, set aside, or its minute has passed.
struct DeskClip {
  enum Content {
    case text(String)
    /// A web address: added as a link.
    case web(URL)
    /// A folder of this machine: added as a link.
    case folder(URL)
    /// Files of this machine: added as they are.
    case files([URL])
    /// A picture that is no file, such as a screenshot: added as a PNG.
    case picture(NSImage, Data)
    /// Not read: the system asks before the app reads the clipboard without being pasted into. What it
    /// is, as far as the system tells without reading it: a file's type, or that it is a web address.
    case unread(UTType?, web: Bool)

    var word: String {
      switch self {
      case .text: "text"
      case .web: "web"
      case .folder: "folder"
      case .files: "files"
      case .picture: "picture"
      case .unread: "unread"
      }
    }

    /// What it becomes once saved, in a word or two.
    var kind: String {
      switch self {
      case .text: L("文字")
      case .web: L("网页链接")
      case .folder: L("本机文件夹链接")
      case .files(let urls): urls.count == 1 ? L("文件") : L("{0} 个文件", urls.count)
      case .picture: L("图片")
      case .unread(let type, let web): web ? L("网址") : type?.localizedDescription ?? L("剪贴板内容")
      }
    }

    var symbol: String {
      switch self {
      case .text: "text.alignleft"
      case .web: "link"
      case .folder: "folder.badge.plus"
      case .files: "doc"
      case .picture: "photo"
      case .unread: "doc.on.clipboard"
      }
    }

    /// What it is in a few words, for the checks.
    var said: String {
      switch self {
      case .text(let text): L("{0} 个字符", text.count)
      case .web(let url): url.absoluteString
      case .folder(let url): url.path
      case .files(let urls): urls.count == 1 ? urls[0].lastPathComponent : L("{0} 项", urls.count)
      case .picture(let image, _): "\(Int(image.size.width)) × \(Int(image.size.height))"
      case .unread: kind
      }
    }
  }

  /// The clipboard's change it is of.
  let change: Int
  let content: Content
  /// When it is no longer shown, unless the pointer is on it.
  var until: Date
}

/// How the system lets the app read the clipboard without a paste (`NSPasteboard.AccessBehavior`): it
/// asks the owner each time, and lists the app in its settings once it has asked (`unasked` before);
/// or the owner let it always, or never.
enum DeskClipAccess: String { case unasked = "default", ask, allow, deny }

/// What is added of what was copied: files as they are (`made` when the panel wrote them from the
/// clipboard's text or picture), or a link to a web address or a folder, named.
enum DeskClipSave {
  case files([URL], made: Bool)
  case link(String, name: String)
}

/// What the panel learns of what was copied, to show it whole: a web page's title, description,
/// icon and preview; a file's thumbnail and facts; a folder's first entries and what it holds; text's
/// counts and links.
struct DeskClipMeta {
  /// One line of what is known, with its symbol, or an icon of its own.
  struct Line {
    var symbol: String?
    var icon: NSImage?
    var text: String
  }

  var title: String?
  var icon: NSImage?
  var image: NSImage?
  /// The header's line: facts in a few words each, the most telling first.
  var facts: [String] = []
  /// A web page's own description of itself.
  var about: String?
  /// More, where there is room.
  var lines: [Line] = []
  /// A folder's first entries, by name.
  var entries: [(name: String, icon: NSImage)] = []
  /// Several files' thumbnails, the first four.
  var pictures: [NSImage] = []

  /// What is known at once, from what was read.
  @MainActor static func first(_ content: DeskClip.Content) -> DeskClipMeta {
    var meta = DeskClipMeta()
    switch content {
    case .text(let text):
      let lines = text.split(whereSeparator: \.isNewline).count
      let links = links(text)
      meta.facts = [L("{0} 个字符", text.count), L("{0} 行", max(lines, 1))] + (links.isEmpty ? [] : [L("{0} 个链接", links.count)])
      meta.lines = links.prefix(3).map { Line(symbol: "link", text: place($0)) }
    case .web(let url):
      meta.facts = [place(url)]
      meta.lines = [Line(symbol: "link", text: url.absoluteString)]
    case .folder(let url):
      meta.title = url.lastPathComponent
      meta.icon = NSWorkspace.shared.icon(forFile: url.path)
      meta.facts = [(url.path as NSString).abbreviatingWithTildeInPath]
    case .files(let urls):
      meta.title = urls.count == 1 ? urls[0].lastPathComponent : L("{0} 个文件", urls.count)
      meta.icon = NSWorkspace.shared.icon(forFiles: urls.map(\.path))
    case .picture(let image, let png):
      meta.image = image
      meta.facts = ["\(Int(image.size.width)) × \(Int(image.size.height))", "PNG", bytes(png.count)]
    case .unread: break
    }
    return meta
  }

  /// What takes a moment: the web page itself, a file's thumbnail and facts, a folder's entries.
  @MainActor static func more(_ content: DeskClip.Content, _ meta: DeskClipMeta) async -> DeskClipMeta {
    var meta = meta
    switch content {
    case .text(let text):
      for (i, link) in links(text).prefix(3).enumerated() {
        if let host = link.host, let icon = await favicon(host) { meta.lines[i] = Line(icon: icon, text: meta.lines[i].text) }
      }
    case .web(let url):
      if let host = url.host { meta.icon = await favicon(host) }
      guard pageFetchable(url) else { break }
      let page = await PageLook.look(url)
      meta.title = page.title ?? meta.title
      meta.about = page.about
      if let site = page.site, !site.isEmpty { meta.facts = [site, place(url)] }
      meta.image = page.image.flatMap(NSImage.init(data:))
      if let icon = page.icon.flatMap(NSImage.init(data:)), pixels(icon) > meta.icon.map(pixels) ?? 0 { meta.icon = icon }
    case .files(let urls) where urls.count == 1:
      let file = urls[0]
      meta.image = await thumbnail(file)
      (meta.facts, meta.lines) = await facts(file)
    case .files(let urls):
      let sizes = urls.map { (try? $0.resourceValues(forKeys: [.fileSizeKey]))?.fileSize }
      let kinds = Set(urls.compactMap { (try? $0.resourceValues(forKeys: [.localizedTypeDescriptionKey]))?.localizedTypeDescription })
      meta.facts = [bytes(sizes.compactMap { $0 }.reduce(0, +))] + kinds.sorted().prefix(3)
      var pictures: [NSImage] = []
      for url in urls.prefix(4) { pictures.append(await thumbnail(url) ?? NSWorkspace.shared.icon(forFile: url.path)) }
      meta.pictures = pictures
      meta.lines = zip(urls, sizes).prefix(6).map { url, size in
        Line(icon: NSWorkspace.shared.icon(forFile: url.path), text: [url.lastPathComponent, size.map(bytes)].compactMap { $0 }.joined(separator: " · "))
      }
    case .folder(let url):
      let found = await FolderLook.look(url)
      meta.entries = found.first.map { ($0, NSWorkspace.shared.icon(forFile: url.appendingPathComponent($0).path)) }
      meta.facts.insert(found.count >= FolderLook.counted ? L("{0}+ 项", FolderLook.counted) : L("{0} 项", found.count), at: 0)
      if !found.kinds.isEmpty { meta.lines.append(Line(symbol: "square.grid.2x2", text: found.kinds.map { L("{0} × {1}", $0.kind, $0.count) }.joined(separator: " · "))) }
      if let latest = found.latest { meta.lines.append(Line(symbol: "clock", text: L("最近修改：{0}，{1}", latest.name, ago(latest.at)))) }
    default: break
    }
    return meta
  }

  /// A web address as a place: its host without www., and its path.
  static func place(_ url: URL) -> String {
    let host = (url.host ?? "").replacingOccurrences(of: "^www\\.", with: "", options: .regularExpression)
    let path = url.path == "/" ? "" : url.path
    return host + path
  }

  static func pixels(_ image: NSImage) -> Int { image.representations.map(\.pixelsWide).max() ?? Int(image.size.width) }

  private static func links(_ text: String) -> [URL] {
    let found = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue)
    return found?.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap(\.url).filter { $0.scheme == "http" || $0.scheme == "https" } ?? []
  }

  static func bytes(_ count: Int) -> String { ByteCountFormatter.string(fromByteCount: Int64(count), countStyle: .file) }

  /// A web page whose address looks like it carries a secret or a one-time code is not fetched: a
  /// look at it could spend the link. Only its site's icon is asked for, by the site's name.
  private static func pageFetchable(_ url: URL) -> Bool {
    let names = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.map { $0.name.lowercased() } ?? []
    let secret = ["token", "code", "key", "sig", "auth", "session", "pass", "reset", "otp", "magic", "login", "verify", "ticket", "secret", "invite", "confirm"]
    return !names.contains { name in secret.contains { name.contains($0) } }
  }

  /// The site's icon from Google's favicon service, asked by the site's name alone.
  @MainActor private static func favicon(_ host: String) async -> NSImage? {
    var parts = URLComponents(string: "https://www.google.com/s2/favicons")
    parts?.queryItems = [URLQueryItem(name: "domain", value: host), URLQueryItem(name: "sz", value: "128")]
    guard let url = parts?.url, let (data, response) = try? await URLSession.shared.data(from: url), (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
    return NSImage(data: data)
  }

  @MainActor private static func thumbnail(_ file: URL) async -> NSImage? {
    let request = QLThumbnailGenerator.Request(fileAt: file, size: CGSize(width: 520, height: 520), scale: 2, representationTypes: .thumbnail)
    return try? await QLThumbnailGenerator.shared.generateBestRepresentation(for: request).nsImage
  }

  /// A file's kind, its picture's size, its length or its pages, and its size; where it is, when it
  /// changed, and for a photo the camera and when it was taken.
  @MainActor private static func facts(_ file: URL) async -> ([String], [Line]) {
    let values = try? file.resourceValues(forKeys: [.localizedTypeDescriptionKey, .fileSizeKey, .contentModificationDateKey, .contentTypeKey])
    let type = values?.contentType
    var facts: [String] = []
    var lines: [Line] = [Line(symbol: "folder", text: (file.deletingLastPathComponent().path as NSString).abbreviatingWithTildeInPath)]
    if let kind = values?.localizedTypeDescription { facts.append(kind) }
    if type?.conforms(to: .image) == true, let photo = Photo(file) {
      facts.append("\(photo.width) × \(photo.height)")
      if let camera = photo.camera { lines.append(Line(symbol: "camera", text: camera)) }
      if let taken = photo.taken { lines.append(Line(symbol: "calendar", text: L("拍摄于 {0}", taken.formatted(date: .abbreviated, time: .shortened)))) }
    }
    if type?.conforms(to: .audiovisualContent) == true, let duration = try? await AVURLAsset(url: file).load(.duration), duration.seconds.isFinite {
      facts.append(Duration.seconds(duration.seconds).formatted(.time(pattern: duration.seconds >= 3600 ? .hourMinuteSecond : .minuteSecond)))
    }
    if type?.conforms(to: .pdf) == true, let pages = await Task.detached(operation: { PDFDocument(url: file)?.pageCount }).value {
      facts.append(L("{0} 页", pages))
    }
    if let size = values?.fileSize { facts.append(bytes(size)) }
    if let date = values?.contentModificationDate { lines.append(Line(symbol: "clock", text: L("修改于 {0}", ago(date)))) }
    return (facts, lines)
  }
}

/// A photo's size, and the camera and moment its EXIF says, read from its header.
private struct Photo {
  let width: Int
  let height: Int
  let camera: String?
  let taken: Date?

  init?(_ file: URL) {
    guard let source = CGImageSourceCreateWithURL(file as CFURL, nil), let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = props[kCGImagePropertyPixelWidth] as? Int, let height = props[kCGImagePropertyPixelHeight] as? Int
    else { return nil }
    self.width = width
    self.height = height
    let tiff = props[kCGImagePropertyTIFFDictionary] as? [CFString: Any]
    let exif = props[kCGImagePropertyExifDictionary] as? [CFString: Any]
    camera = (tiff?[kCGImagePropertyTIFFModel] as? String)?.trimmingCharacters(in: .whitespaces)
    taken = (exif?[kCGImagePropertyExifDateTimeOriginal] as? String).flatMap { Self.exifDate.date(from: $0) }
  }

  private static let exifDate: DateFormatter = {
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.dateFormat = "yyyy:MM:dd HH:mm:ss"
    return f
  }()
}

/// A copied folder's first level, outside the library, read off the main thread up to a bound: its
/// first names in order, how many entries it has, what kinds they are, and the one changed last.
private enum FolderLook {
  static let counted = 1000

  struct Found: Sendable {
    var first: [String] = []
    var count = 0
    var kinds: [(kind: String, count: Int)] = []
    var latest: (name: String, at: Date)?
  }

  static func look(_ folder: URL) async -> Found {
    await Task.detached {
      let keys: [URLResourceKey] = [.contentModificationDateKey, .localizedTypeDescriptionKey]
      guard let entries = FileManager.default.enumerator(at: folder, includingPropertiesForKeys: keys, options: [.skipsSubdirectoryDescendants, .skipsHiddenFiles, .skipsPackageDescendants]) else { return Found() }
      var names: [String] = []
      var kinds: [String: Int] = [:]
      var latest: (name: String, at: Date)?
      while let entry = entries.nextObject() as? URL, names.count < counted {
        names.append(entry.lastPathComponent)
        let values = try? entry.resourceValues(forKeys: Set(keys))
        if let kind = values?.localizedTypeDescription { kinds[kind, default: 0] += 1 }
        if let at = values?.contentModificationDate, at > (latest?.at ?? .distantPast) { latest = (entry.lastPathComponent, at) }
      }
      let first = names.sorted { $0.localizedStandardCompare($1) == .orderedAscending }.prefix(8)
      let ranked = kinds.sorted { $0.value > $1.value }.prefix(3).map { (kind: $0.key, count: $0.value) }
      return Found(first: Array(first), count: names.count, kinds: ranked, latest: latest)
    }.value
  }
}

/// A web page's own words about itself, from its head: its title, description, site name, preview
/// picture (Open Graph, else the plain tags) and home-screen icon. One request for the page, at most
/// 512 KB of it, and one each for the picture and the icon.
private enum PageLook {
  struct Found: Sendable {
    var title: String?
    var about: String?
    var site: String?
    var image: Data?
    /// The icon the site gives for a home screen: larger than its favicon.
    var icon: Data?
  }

  private static let pageBytes = 512 << 10
  private static let imageBytes = 6 << 20

  static func look(_ url: URL) async -> Found {
    var request = URLRequest(url: url, timeoutInterval: 8)
    request.setValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15", forHTTPHeaderField: "User-Agent")
    request.setValue("text/html,application/xhtml+xml", forHTTPHeaderField: "Accept")
    guard let (stream, response) = try? await URLSession.shared.bytes(for: request), let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
      http.mimeType?.contains("html") == true
    else { return Found() }
    var data = Data()
    do {
      for try await byte in stream {
        data.append(byte)
        if data.count >= pageBytes { break }
      }
    } catch {}
    let html = String(decoding: data, as: UTF8.self)
    let title = meta(html, "og:title") ?? meta(html, "twitter:title") ?? tag(html, "title")
    let about = meta(html, "og:description") ?? meta(html, "description") ?? meta(html, "twitter:description")
    let base = http.url ?? url
    let picture = (meta(html, "og:image") ?? meta(html, "twitter:image")).flatMap { URL(string: $0, relativeTo: base)?.absoluteURL }
    let icon = (link(html, "apple-touch-icon") ?? link(html, "apple-touch-icon-precomposed")).flatMap { URL(string: $0, relativeTo: base)?.absoluteURL }
    async let image = fetched(picture, upTo: imageBytes)
    async let iconData = fetched(icon, upTo: 1 << 20)
    return Found(title: title, about: about, site: meta(html, "og:site_name"), image: await image, icon: await iconData)
  }

  private static func fetched(_ url: URL?, upTo limit: Int) async -> Data? {
    guard let url, ["http", "https"].contains(url.scheme ?? ""), let (bytes, answer) = try? await URLSession.shared.data(from: url),
      (answer as? HTTPURLResponse)?.statusCode == 200, answer.mimeType?.hasPrefix("image/") == true, bytes.count <= limit
    else { return nil }
    return bytes
  }

  /// A `<link>` tag's address, by its rel, whichever order its attributes come in.
  private static func link(_ html: String, _ rel: String) -> String? {
    let r = NSRegularExpression.escapedPattern(for: rel)
    return first(html, "<link[^>]+rel\\s*=\\s*[\"']\(r)[\"'][^>]*href\\s*=\\s*[\"']([^\"']+)[\"']")
      ?? first(html, "<link[^>]+href\\s*=\\s*[\"']([^\"']+)[\"'][^>]*rel\\s*=\\s*[\"']\(r)[\"']")
  }

  /// A `<meta>` tag's content, by its property or name, whichever order its attributes come in.
  private static func meta(_ html: String, _ key: String) -> String? {
    let k = NSRegularExpression.escapedPattern(for: key)
    for pattern in [
      "<meta[^>]+(?:property|name)\\s*=\\s*[\"']\(k)[\"'][^>]*content\\s*=\\s*[\"']([^\"']*)[\"']",
      "<meta[^>]+content\\s*=\\s*[\"']([^\"']*)[\"'][^>]*(?:property|name)\\s*=\\s*[\"']\(k)[\"']",
    ] {
      if let found = first(html, pattern) { return found }
    }
    return nil
  }

  private static func tag(_ html: String, _ name: String) -> String? { first(html, "<\(name)[^>]*>([^<]*)</\(name)>") }

  private static func first(_ html: String, _ pattern: String) -> String? {
    guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]),
      let match = regex.firstMatch(in: html, range: NSRange(html.startIndex..., in: html)), let range = Range(match.range(at: 1), in: html)
    else { return nil }
    let text = decoded(String(html[range])).trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
    return text.isEmpty ? nil : text
  }

  /// The HTML entities a title or description carries most.
  private static func decoded(_ text: String) -> String {
    var out = text
    for (entity, char) in [("&amp;", "&"), ("&quot;", "\""), ("&#39;", "'"), ("&#x27;", "'"), ("&apos;", "'"), ("&lt;", "<"), ("&gt;", ">"), ("&nbsp;", " "), ("&middot;", "·"), ("&ndash;", "–"), ("&mdash;", "—")] {
      out = out.replacingOccurrences(of: entity, with: char)
    }
    return out
  }
}

/// A site's icon, large, over a wash of its own colours: a web page with no picture of its own.
struct IconWash: View {
  let icon: NSImage
  let side: CGFloat

  var body: some View {
    Color.primary.opacity(0.05)
      .overlay { Image(nsImage: icon).resizable().scaledToFill().blur(radius: side * 0.6).opacity(0.35) }
      .overlay { SiteIcon(icon: icon, side: side).shadow(color: .black.opacity(0.25), radius: side * 0.15, y: side * 0.06) }
  }
}

/// A site's icon at a size: on white when its own ground is clear, as a dark mark would be lost on the panel.
struct SiteIcon: View {
  let icon: NSImage
  let side: CGFloat

  var body: some View {
    let clear = icon.clearCorner
    Image(nsImage: icon).resizable().interpolation(.high).scaledToFit()
      .padding(clear ? side * 0.14 : 0)
      .frame(width: side, height: side)
      .background(clear ? Color.white : Color.clear)
      .clipShape(RoundedRectangle(cornerRadius: side * 0.22, style: .continuous))
  }
}

extension NSImage {
  /// Whether its top-left corner is see-through: an icon drawn on no ground of its own.
  var clearCorner: Bool {
    guard let image = cgImage(forProposedRect: nil, context: nil, hints: nil) else { return false }
    return (NSBitmapImageRep(cgImage: image).colorAt(x: 0, y: 0)?.alphaComponent ?? 1) < 0.5
  }
}

/// What was copied last, across the panel's foot until it is added: a card of what it is and what it
/// becomes. A picture of it (a page's preview or its site's icon, a file's thumbnail, a folder's first
/// entries, the text itself) fills what room there is; under it its icon, its name and its facts (text
/// has only its facts, the text being its picture); at the foot what it becomes, where it goes, a ring
/// around × with what is left of its minute, and 保存. Faint until the pointer is on it; a click
/// anywhere adds it.
@available(macOS 26.0, *)
struct ClipView: View {
  @ObservedObject var model: DeskModel
  let clip: DeskClip
  let target: String
  let size: DeskSize
  @State private var hovering = false

  private var meta: DeskClipMeta { model.clipMeta }

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      if hasPicture { picture.frame(maxWidth: .infinity, maxHeight: .infinity) }
      if !isText { header }
      details
      if !hasPicture { Spacer(minLength: 0) }
      foot
    }
    .padding(14)
    .opacity(hovering ? 1 : 0.78)
    .background {
      RoundedRectangle(cornerRadius: 19, style: .continuous)
        .strokeBorder(style: StrokeStyle(lineWidth: 1, dash: [4, 4]))
        .foregroundStyle(.secondary.opacity(hovering ? 0.55 : 0.35))
        .padding(5)
    }
    .contentShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
    .pane(in: RoundedRectangle(cornerRadius: 24, style: .continuous), interactive: true)
    .onHover { on in
      withAnimation(.easeOut(duration: 0.15)) { hovering = on }
      model.holdClip(on)
    }
    .onTapGesture { model.saveClip() }
    .help(L("保存到 {0}", target))
    .accessibilityElement(children: .contain)
    .animation(.easeOut(duration: 0.2), value: meta.title)
    .animation(.easeOut(duration: 0.25), value: meta.image != nil)
  }

  // MARK: The picture

  private var isText: Bool { clip.content.word == "text" }

  private var hasPicture: Bool {
    switch clip.content {
    case .web: return (meta.image != nil || meta.icon != nil) && size != .small
    case .files(let urls): return urls.count > 1 || meta.image != nil
    case .picture, .text: return true
    case .folder: return !meta.entries.isEmpty
    case .unread: return false
    }
  }

  @ViewBuilder private var picture: some View {
    switch clip.content {
    case .web where meta.image == nil:
      if let icon = meta.icon {
        IconWash(icon: icon, side: DeskClipMeta.pixels(icon) >= 96 ? 64 : 40).clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
      }
    case .web, .picture:
      if let image = meta.image {
        if clip.content.word == "web" {
          Color.clear
            .overlay { Image(nsImage: image).resizable().scaledToFill() }
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        } else {
          Image(nsImage: image).resizable().scaledToFit()
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
      }
    case .files(let urls) where urls.count == 1:
      if let image = meta.image {
        Image(nsImage: image).resizable().scaledToFit().clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous)).frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    case .files(let urls):
      let pictures = meta.pictures.isEmpty ? urls.prefix(4).map { NSWorkspace.shared.icon(forFile: $0.path) } : meta.pictures
      // In a row, each square as large as the room lets it be.
      HStack(spacing: 8) {
        ForEach(Array(pictures.enumerated()), id: \.offset) { _, picture in
          Color.primary.opacity(0.05)
            .aspectRatio(1, contentMode: .fit)
            .overlay { Image(nsImage: picture).resizable().scaledToFit().padding(4) }
            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
      }
      .padding(10)
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(Color.primary.opacity(0.05))
      .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    case .folder:
      // A look into the folder: its first entries, as large as the room lets them be.
      let icon: CGFloat = size == .small ? 32 : 44
      LazyVGrid(columns: [GridItem(.adaptive(minimum: icon + 22), spacing: 8)], spacing: 10) {
        ForEach(Array(meta.entries.enumerated()), id: \.offset) { _, entry in
          VStack(spacing: 4) {
            Image(nsImage: entry.icon).resizable().scaledToFit().frame(width: icon, height: icon)
            Text(entry.name).font(.system(size: 10.5)).lineLimit(1).truncationMode(.middle).foregroundStyle(.secondary)
          }
        }
      }
      .padding(.horizontal, 10)
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(Color.primary.opacity(0.05))
      .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    case .text(let text):
      // The words themselves, larger when they are few: in the middle when they fit, from the top when not.
      let words = Text(String(text.prefix(1600))).font(.system(size: textSize(text.count))).lineSpacing(size == .small ? 3 : 4)
      ViewThatFits(in: .vertical) {
        words.fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        words.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
          .clipped()
          .mask(LinearGradient(stops: [.init(color: .black, location: 0.75), .init(color: .clear, location: 1)], startPoint: .top, endPoint: .bottom))
      }
      .padding(12)
      .background(Color.primary.opacity(0.05), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    default:
      EmptyView()
    }
  }

  private func textSize(_ count: Int) -> CGFloat {
    switch size {
    case .small: 12
    case .medium: count < 60 ? 19 : count < 200 ? 15 : 13
    case .large: count < 60 ? 22 : count < 200 ? 17 : 14
    }
  }

  // MARK: Its name and facts

  private var header: some View {
    HStack(alignment: .center, spacing: 10) {
      tile
      VStack(alignment: .leading, spacing: 2) {
        Text(title).font(.system(size: 13, weight: .semibold)).lineLimit(size == .large && clip.content.word == "web" ? 2 : 1).truncationMode(.tail)
        Text(subtitle).font(.system(size: 11.5)).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private var tile: some View {
    ZStack {
      RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Color.primary.opacity(0.07))
      if let icon = meta.icon, clip.content.word == "web" {
        SiteIcon(icon: icon, side: 34)
      } else if let icon = meta.icon {
        Image(nsImage: icon).resizable().interpolation(.high).scaledToFit().padding(2)
      } else if case .unread(let type?, _) = clip.content {
        Image(nsImage: NSWorkspace.shared.icon(for: type)).resizable().scaledToFit().padding(2)
      } else {
        Image(systemName: clip.content.word == "web" ? "globe" : clip.content.symbol).font(.system(size: 15)).foregroundStyle(.secondary)
      }
    }
    .frame(width: 34, height: 34)
  }

  private var title: String {
    switch clip.content {
    case .web(let url): meta.title ?? url.host ?? url.absoluteString
    case .picture: L("图片")
    case .unread: clip.content.kind
    default: meta.title ?? clip.content.kind
    }
  }

  private var subtitle: String {
    if case .unread = clip.content { return L("未读取内容") }
    return meta.facts.prefix(size == .small ? 2 : 3).joined(separator: " · ")
  }

  /// Room for more than two lines of facts: in the large panel, or with no picture.
  private var roomy: Bool { size == .large || !hasPicture }

  /// More of what is known, where there is room: a page's description, then lines of facts.
  @ViewBuilder private var details: some View {
    if case .unread = clip.content {
      Button(L("允许读取剪贴板")) { model.allowClipboard() }.buttonStyle(.link).font(.system(size: 12))
    } else {
      VStack(alignment: .leading, spacing: 7) {
        if isText {
          Text(subtitle).font(.system(size: 11.5)).foregroundStyle(.secondary).lineLimit(1)
        }
        if let about = meta.about {
          Text(about).font(.system(size: 12)).foregroundStyle(.primary.opacity(0.85)).lineLimit(roomy ? 4 : 2).fixedSize(horizontal: false, vertical: true)
        }
        ForEach(Array(meta.lines.prefix(roomy ? 6 : 2).enumerated()), id: \.offset) { _, line in
          HStack(spacing: 7) {
            if let icon = line.icon {
              Image(nsImage: icon).resizable().scaledToFit().frame(width: 16, height: 16)
            } else if let symbol = line.symbol {
              Image(systemName: symbol).font(.system(size: 10.5)).foregroundStyle(.secondary).frame(width: 16)
            }
            Text(line.text).font(.system(size: 11.5)).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)
          }
        }
      }
    }
  }

  /// The minute's ring around ×: full when copied, empty when it goes; it stops while the pointer is on the card.
  /// Drawn afresh twenty times a second rather than animated between ticks: an animation of the ring
  /// would carry its place too, and when the panel changes size the ring would trail its button.
  private var closeRing: some View {
    TimelineView(.animation(minimumInterval: 1.0 / 20)) { context in
      let left = min(1, max(0, clip.until.timeIntervalSince(context.date) / DeskModel.clipFor))
      Button { model.setClipAside() } label: {
        ZStack {
          Circle().stroke(Color.secondary.opacity(0.22), lineWidth: 2)
          Circle().trim(from: 0, to: left).stroke(Color.secondary, style: StrokeStyle(lineWidth: 2, lineCap: .round)).rotationEffect(.degrees(-90))
          Image(systemName: "xmark").font(.system(size: 8.5, weight: .bold))
        }
        .frame(width: 22, height: 22)
        .contentShape(Circle())
      }
      .buttonStyle(.plain)
      .foregroundStyle(.secondary)
      .help(L("关闭"))
      .accessibilityLabel(L("关闭"))
    }
  }

  // MARK: The foot

  private var foot: some View {
    HStack(spacing: 8) {
      Label(clip.content.kind, systemImage: clip.content.symbol)
        .font(.system(size: 11, weight: .medium))
        .lineLimit(1)
        .fixedSize()
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(Color.primary.opacity(0.07), in: Capsule())
      if size == .large {
        Text(L("保存到 {0}", target)).font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle).layoutPriority(-1)
      }
      Spacer(minLength: 6)
      closeRing
      HeaderButton(symbol: "plus", help: L("添加到资料库")) { model.choose() }
      Button { model.saveClip() } label: {
        Label(L("保存"), systemImage: "arrow.down.to.line")
          .font(.system(size: 12, weight: .semibold))
          .padding(.horizontal, 12)
          .padding(.vertical, 5)
          .foregroundStyle(.white)
          .background(Color.accentColor.opacity(hovering ? 1 : 0.85), in: Capsule())
          .contentShape(Capsule())
      }
      .buttonStyle(.plain)
    }
  }
}
