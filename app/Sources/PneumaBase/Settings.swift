import AppKit
import ServiceManagement
import Combine

/// This machine's settings, as rows of the window's settings page (⌘,). The two conveniences are off
/// until the owner turns them on: `pneuma-base` on the PATH of the owner's own terminal, and opening at
/// login. 外观, 语言, 直接拷入的文件记为我导入 and 在桌面上显示面板 are in the menus too.
@MainActor
final class MachineSettings: ObservableObject {
  let launcher: URL
  @Published var appearance: Appearance { didSet { if appearance != oldValue { onAppearance?(appearance) } } }
  @Published var language: Language { didSet { if language != oldValue { onLanguage?(language) } } }
  @Published var ownerFiles: Bool { didSet { if ownerFiles != oldValue { onOwnerFiles?(ownerFiles) } } }
  @Published var desk: Bool { didSet { if desk != oldValue { onDesk?(desk) } } }
  /// The symbolic link to the launcher the app put in a folder on the owner's PATH, if it did.
  @Published private(set) var link: String?
  /// The folders on the owner's PATH that the owner can write, in PATH order; nil until looked up.
  @Published private(set) var folders: [String]?
  @Published var folder = ""
  /// The launcher's own folder is on the owner's PATH already: nothing to link.
  @Published private(set) var launcherOnPath = false
  @Published private(set) var pathNote: String?
  @Published private(set) var login = SMAppService.mainApp.status
  @Published private(set) var loginNote: String?
  var onAppearance: ((Appearance) -> Void)?
  var onLanguage: ((Language) -> Void)?
  var onOwnerFiles: ((Bool) -> Void)?
  var onDesk: ((Bool) -> Void)?
  var onLink: ((String?) -> Void)?

  init(launcher: URL, appearance: Appearance, language: Language, ownerFiles: Bool, desk: Bool, link: String?) {
    self.launcher = launcher
    self.appearance = appearance
    self.language = language
    self.ownerFiles = ownerFiles
    self.desk = desk
    self.link = link.flatMap { (try? FileManager.default.destinationOfSymbolicLink(atPath: $0)) == launcher.path ? $0 : nil }
  }

  /// Looks the owner's PATH up again: their login shell's, as their terminal has it.
  func refresh() {
    login = SMAppService.mainApp.status
    let launcherDir = launcher.deletingLastPathComponent().path
    Task {
      let path = await Self.ownersPath()
      launcherOnPath = path.contains(launcherDir)
      let found = path.filter { $0 != launcherDir && Self.writableFolder($0) }
      folders = found
      if !found.contains(folder) { folder = found.first ?? "" }
      Log.line("settings: PATH folders \(found)")
    }
  }

  // MARK: pneuma-base on PATH

  /// The line to add to the owner's shell profile when no folder on their PATH can be written.
  var profileLine: String { "export PATH=\"\(launcher.deletingLastPathComponent().path):$PATH\"" }

  var profileFile: String {
    switch (ProcessInfo.processInfo.environment["SHELL"].map { ($0 as NSString).lastPathComponent }) ?? "zsh" {
    case "bash": "~/.bash_profile"
    case "zsh": "~/.zshrc"
    default: L("shell 配置文件")
    }
  }

  /// Puts a symbolic link named `pneuma-base` to the launcher in `dir`, unless something else has that name there.
  @discardableResult
  func link(in dir: String) -> Bool {
    let path = (dir as NSString).appendingPathComponent("pneuma-base")
    let fm = FileManager.default
    if let to = try? fm.destinationOfSymbolicLink(atPath: path) {
      guard to == launcher.path else { return refuse(L("{0} 已存在指向其他位置的 pneuma-base，未修改。", path)) }
    } else if fm.fileExists(atPath: path) {
      return refuse(L("{0} 已存在非本应用创建的 pneuma-base，未修改。", path))
    } else {
      do { try fm.createSymbolicLink(atPath: path, withDestinationPath: launcher.path) } catch { return refuse(L("无法在 {0} 中创建链接：{1}", dir, error.localizedDescription)) }
    }
    link = path
    pathNote = nil
    onLink?(path)
    Log.line("settings: linked \(path)")
    return true
  }

  /// Takes the link out again, only if it still leads to the launcher.
  func unlink() {
    guard let path = link else { return }
    if (try? FileManager.default.destinationOfSymbolicLink(atPath: path)) == launcher.path { try? FileManager.default.removeItem(atPath: path) }
    link = nil
    pathNote = nil
    onLink?(nil)
    Log.line("settings: unlinked \(path)")
  }

  private func refuse(_ note: String) -> Bool {
    pathNote = note
    Log.line("settings: \(note)")
    return false
  }

  // MARK: Open at login

  func setLogin(_ on: Bool) {
    do {
      if on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
      loginNote = nil
    } catch {
      loginNote = L("无法设置：{0}", error.localizedDescription)
    }
    login = SMAppService.mainApp.status
    if login == .requiresApproval { loginNote = L("请在「系统设置 › 通用 › 登录项」中允许 Pneuma Base。") }
    Log.line("settings: login item \(login.rawValue)\(loginNote.map { " (\($0))" } ?? "")")
  }

  var loginWord: String {
    switch login {
    case .enabled: L("已启用")
    case .requiresApproval: L("需在系统设置中允许")
    default: L("已停用")
    }
  }

  // MARK: The owner's PATH

  /// The PATH the owner's terminal has: their login shell's, asked with a time limit; the app's own
  /// when the shell does not answer.
  nonisolated static func ownersPath() async -> [String] {
    await withCheckedContinuation { done in
      DispatchQueue.global().async {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: loginShell())
        p.arguments = ["-ilc", "printf '\\n%s' \"$PATH\""]
        p.standardInput = FileHandle.nullDevice
        p.standardError = FileHandle.nullDevice
        let out = Pipe()
        p.standardOutput = out
        let fallback = (ProcessInfo.processInfo.environment["PATH"] ?? "").split(separator: ":").map(String.init)
        guard (try? p.run()) != nil else { return done.resume(returning: fallback) }
        DispatchQueue.global().asyncAfter(deadline: .now() + 3) { if p.isRunning { p.terminate() } }
        let text = String(decoding: out.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
        p.waitUntilExit()
        let last = text.split(separator: "\n").last.map(String.init) ?? ""
        let dirs = last.split(separator: ":").map(String.init)
        var seen = Set<String>()
        done.resume(returning: (p.terminationStatus == 0 && !dirs.isEmpty ? dirs : fallback).filter { seen.insert($0).inserted })
      }
    }
  }

  nonisolated private static func loginShell() -> String {
    if let shell = ProcessInfo.processInfo.environment["SHELL"], !shell.isEmpty { return shell }
    if let entry = getpwuid(getuid()), let shell = entry.pointee.pw_shell { return String(cString: shell) }
    return "/bin/zsh"
  }

  nonisolated private static func writableFolder(_ path: String) -> Bool {
    var isDir: ObjCBool = false
    return path.hasPrefix("/") && FileManager.default.fileExists(atPath: path, isDirectory: &isDir) && isDir.boolValue && FileManager.default.isWritableFile(atPath: path)
  }

  /// The settings in words, for verify.sh.
  var text: String {
    [
      L("外观：{0}", appearance.word),
      L("语言：{0}", language.word),
      L("直接拷入的文件记为我导入：{0}", ownerFiles ? L("已启用") : L("已停用")),
      L("在桌面上显示面板：{0}", desk ? L("已启用") : L("已停用")),
      L("安装命令行工具：{0}", link.map { L("已启用，{0}", $0) } ?? L("已停用")),
      L("PATH 中可写入的文件夹：{0}", (folders ?? []).joined(separator: L("、"))),
      L("登录时启动：{0}", loginWord),
      L("命令路径：{0}", launcher.path),
    ].joined(separator: "\n") + "\n"
  }
}
