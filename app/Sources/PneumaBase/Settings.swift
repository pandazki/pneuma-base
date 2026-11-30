import AppKit
import ServiceManagement
import SwiftUI

/// This machine's settings, in the settings window (⌘,), and as rows of the configuration page in the
/// app. The two conveniences are off until the owner turns them on: `pneuma-base` on the PATH of the
/// owner's own terminal, and opening at login. 外观, 语言, 直接拷入的文件记为我导入 and 在桌面上显示面板 are here too, and in the menus.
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

private func tilde(_ path: String) -> String { (path as NSString).abbreviatingWithTildeInPath }

struct SettingsView: View {
  @ObservedObject var model: MachineSettings
  @ObservedObject var clipboard: ClipboardAccess
  let guide: () -> Void

  var body: some View {
    Form {
      Section {
        Picker(L("外观"), selection: $model.appearance) {
          ForEach(Appearance.allCases, id: \.self) { Text($0.word).tag($0) }
        }
        .pickerStyle(.segmented)
        Picker(L("语言"), selection: $model.language) {
          ForEach(Language.allCases, id: \.self) { Text($0.word).tag($0) }
        }
      }
      Section {
        Toggle(L("直接拷入的文件记为我导入"), isOn: $model.ownerFiles)
        note(L("启用后，在访达中拷入资料库或直接修改的文件，记为我导入或我修改（检测到）。"))
      }
      Section {
        Toggle(L("在桌面上显示面板"), isOn: $model.desk)
          .disabled(!DeskPanel.supported)
        note(DeskPanel.supported ? L("桌面上显示最新条目和最近动态，位于所有窗口之下。拖到面板上的文件记为我导入；条目可拖出为副本。面板有大、中、小三种尺寸，在右键菜单中选择。") : L("需要 macOS 26 或更高版本。"))
        if model.desk && DeskPanel.supported {
          LabeledContent(L("读取剪贴板")) {
            HStack(spacing: 10) {
              Text(clipboard.word).foregroundStyle(.secondary)
              if clipboard.effective != .allow { Button(L("允许…"), action: guide) }
            }
          }
          note(L("允许后，其他应用复制的内容自动显示在桌面面板底部。"))
        }
      }
      Section {
        Toggle(L("安装命令行工具"), isOn: Binding(get: { model.link != nil }, set: { on in
          if on { model.link(in: model.folder) } else { model.unlink() }
        }))
        .disabled(model.link == nil && (model.folders ?? []).isEmpty)
        if let link = model.link {
          note(L("已在 {0} 创建指向本机命令的链接。停用后移除该链接。", tilde(link)))
        } else if model.launcherOnPath {
          note(L("{0} 已在 PATH 中，可在终端中直接运行 pneuma-base。", tilde(model.launcher.deletingLastPathComponent().path)))
        } else if let folders = model.folders, !folders.isEmpty {
          Picker(L("安装位置"), selection: $model.folder) {
            ForEach(folders, id: \.self) { Text(tilde($0)).tag($0) }
          }
          note(L("在所选文件夹中创建名为 pneuma-base 的链接，指向本机命令。可选文件夹为 PATH 中可写入的文件夹。"))
        } else if model.folders != nil {
          note(L("PATH 中没有可写入的文件夹。请将以下一行添加到 {0}，然后打开新的终端窗口：", model.profileFile))
          HStack {
            Text(model.profileLine).font(.system(.callout, design: .monospaced)).textSelection(.enabled)
            Spacer()
            Button(L("复制")) {
              NSPasteboard.general.clearContents()
              NSPasteboard.general.setString(model.profileLine, forType: .string)
            }
          }
        }
        if let problem = model.pathNote { note(problem).foregroundStyle(.red) }
      }
      Section {
        Toggle(L("登录时启动"), isOn: Binding(get: { model.login == .enabled || model.login == .requiresApproval }, set: { model.setLogin($0) }))
        if let problem = model.loginNote { note(problem) }
      }
      Section {
        LabeledContent(L("命令路径")) { Text(tilde(model.launcher.path)).font(.system(.callout, design: .monospaced)).textSelection(.enabled) }
        note(L("已连接的 Agent 通过此路径运行 pneuma-base。应用每次启动时将其指向内置的 Node 与命令行工具，移动或更新应用后重新打开一次即可。"))
      }
    }
    .formStyle(.grouped)
    .frame(width: 480)
    .fixedSize(horizontal: false, vertical: true)
  }

  private func note(_ text: String) -> Text {
    Text(text).font(.callout).foregroundStyle(.secondary)
  }
}

/// The settings window: one, made on first use, kept.
@MainActor
final class SettingsWindow: NSObject, NSWindowDelegate {
  private var window: NSWindow?
  let model: MachineSettings
  let clipboard: ClipboardAccess
  var onClose: (() -> Void)?
  /// 允许…: the guide to reading the clipboard.
  var onGuide: (() -> Void)?

  init(model: MachineSettings, clipboard: ClipboardAccess) {
    self.model = model
    self.clipboard = clipboard
  }

  var isOpen: Bool { window?.isVisible ?? false }

  func show() {
    model.refresh()
    clipboard.refresh()
    let window = self.window ?? make()
    NSApp.setActivationPolicy(.regular)
    if !window.isVisible { window.center() }
    window.makeKeyAndOrderFront(nil)
    NSApp.activate()
    Log.line("settings: shown")
  }

  func windowWillClose(_ notification: Notification) { onClose?() }

  /// The window's title after the language changed; the form follows the model by itself.
  func retitle() { window?.title = L("设置") }

  private func make() -> NSWindow {
    let window = NSWindow(contentViewController: NSHostingController(rootView: SettingsView(model: model, clipboard: clipboard, guide: { [weak self] in self?.onGuide?() })))
    window.styleMask = [.titled, .closable]
    window.title = L("设置")
    window.isReleasedWhenClosed = false
    window.delegate = self
    self.window = window
    return window
  }

  /// A picture of the window with its title bar, for the screenshots verify.sh takes.
  func snapshotForTest(to url: URL) {
    guard let frame = window?.contentView?.superview, let rep = frame.bitmapImageRepForCachingDisplay(in: frame.bounds) else { return Log.line("snap: no settings window") }
    frame.cacheDisplay(in: frame.bounds, to: rep)
    try? rep.representation(using: .png, properties: [:])?.write(to: url)
    Log.line("snap: wrote \(url.lastPathComponent)")
  }
}
