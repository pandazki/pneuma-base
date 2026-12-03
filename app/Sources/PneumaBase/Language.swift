import Foundation

/// The language the app and everything it starts speak: the owner's choice in 设置, or the system's.
/// The command line reads the same from `$PNEUMA_BASE_HOME/language`, which the app writes, so a
/// connected agent's answers, the pages and the menus speak one language. ARCHITECTURE.md「语言」.
enum Language: String, CaseIterable, Codable {
  case system, zh, ja, en

  /// Each language by its own name; the system's choice in the language spoken now.
  var word: String {
    switch self {
    case .system: L("跟随系统")
    case .zh: "简体中文"
    case .ja: "日本語"
    case .en: "English"
    }
  }

  /// The language this choice speaks now: `PNEUMA_BASE_LANG` when set (the checks pin it), else the
  /// choice, else the first of the system's preferred languages the product speaks, else English.
  var spoken: Language {
    if let pinned = ProcessInfo.processInfo.environment["PNEUMA_BASE_LANG"].flatMap(Language.of) { return pinned }
    if self != .system { return self }
    return Self.systemLanguages.lazy.compactMap(Language.of).first ?? .en
  }

  /// The system's preferred languages, as they were before `speakToSystem` gave the process its own.
  nonisolated(unsafe) private static var systemLanguages = Locale.preferredLanguages

  /// Before the application starts: what the system draws in the app itself (the open panel, alerts'
  /// buttons, text menus) speaks the language the app speaks, through the process's own
  /// `AppleLanguages` in its argument domain, as `-AppleLanguages` on its command line would give it.
  /// Nothing is written to any defaults domain. A language chosen later reaches it when the app opens again.
  static func speakToSystem(_ choice: Language) {
    systemLanguages = Locale.preferredLanguages
    let spoken = choice.spoken
    var arguments = UserDefaults.standard.volatileDomain(forName: UserDefaults.argumentDomain)
    arguments["AppleLanguages"] = [spoken == .zh ? "zh-Hans" : spoken.rawValue]
    UserDefaults.standard.setVolatileDomain(arguments, forName: UserDefaults.argumentDomain)
  }

  /// The language a locale tag names, `zh-Hans-CN`, `ja-JP` or `en`; nil for one the product does not speak.
  static func of(_ tag: String) -> Language? {
    let code = tag.lowercased().prefix { $0.isLetter }
    return [.zh, .ja, .en].first { $0.rawValue == code }
  }
}

/// The app's own text in the spoken language. The Chinese in the code is the key, as in the command
/// line: `L("已添加 {0}", path)` looks up 「已添加 {0}」 in `Resources/locales/<language>.json`. Set on
/// the main thread, at launch and when the owner changes the language; read from anywhere.
enum Speech {
  nonisolated(unsafe) private(set) static var spoken: Language = .zh
  nonisolated(unsafe) private static var catalog: [String: String] = [:]

  static func speak(_ language: Language) {
    spoken = language
    let url = Bundle.main.url(forResource: language.rawValue, withExtension: "json", subdirectory: "locales")
    catalog = language == .zh ? [:] : url.flatMap { try? JSONDecoder().decode([String: String].self, from: Data(contentsOf: $0)) } ?? [:]
  }

  /// Writes the spoken language to `$PNEUMA_BASE_HOME/language`, where every command line on this machine reads it.
  static func tell(_ config: Config) {
    try? FileManager.default.createDirectory(at: config.home, withIntermediateDirectories: true)
    try? Data("\(spoken.rawValue)\n".utf8).write(to: config.home.appendingPathComponent("language"), options: .atomic)
  }

  static func text(_ key: String, _ args: [Any]) -> String {
    let said = catalog[key].flatMap { $0.isEmpty ? nil : $0 } ?? key
    return fill(said, args)
  }

  /// `{n}` replaced by its value, `{n|one|other}` by the word the value takes.
  private static func fill(_ text: String, _ args: [Any]) -> String {
    let pattern = try! NSRegularExpression(pattern: "\\{(\\d+)(?:\\|([^|}]*)\\|([^}]*))?\\}")
    var out = text
    for match in pattern.matches(in: text, range: NSRange(text.startIndex..., in: text)).reversed() {
      guard let whole = Range(match.range, in: text), let i = Range(match.range(at: 1), in: text).flatMap({ Int(text[$0]) }), i < args.count else { continue }
      let value = "\(args[i])"
      let word: String
      if let one = Range(match.range(at: 2), in: text), let other = Range(match.range(at: 3), in: text) {
        word = String(Double(value) == 1 ? text[one] : text[other])
      } else {
        word = value
      }
      out.replaceSubrange(Range(match.range, in: out) ?? whole, with: word)
    }
    return out
  }
}

/// The app's text in the spoken language; see `Speech`.
func L(_ key: String, _ args: Any...) -> String { Speech.text(key, args) }

/// Sentences as one text: Chinese and Japanese set them side by side, English with a space between.
func sentences(_ parts: [String]) -> String { parts.joined(separator: Speech.spoken == .en ? " " : "") }
