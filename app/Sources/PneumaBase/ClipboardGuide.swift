import AppKit
import SwiftUI

/// Whether the app may read what other apps copied without the owner pasting it (`NSPasteboard.accessBehavior`,
/// macOS 15.4), as the desktop panel goes by it. The system lists the app in its settings only once it
/// has asked the owner, and a change there takes effect once the app is opened again: while the app
/// runs with leave it got only since it opened, the panel does not read on its own.
@MainActor
final class ClipboardAccess: ObservableObject {
  /// As the system says, looked at again by `refresh`.
  @Published private(set) var state: DeskClipAccess
  private var atLaunch: DeskClipAccess
  /// With hooks: what a check says the system says, now and when the app opened.
  var override: DeskClipAccess? { didSet { refresh() } }
  func pretendForTest(now: DeskClipAccess?, atLaunch: DeskClipAccess?) {
    if let atLaunch { self.atLaunch = atLaunch }
    override = now
  }

  init() {
    let now = Self.system()
    state = now
    atLaunch = now
  }

  /// Allowed since the app opened: in effect once it is opened again.
  var needsReopen: Bool { state == .allow && atLaunch != .allow }

  /// What the desktop panel goes by, as the system says it now.
  var effective: DeskClipAccess {
    let now = override ?? Self.system()
    return now == .allow && atLaunch != .allow ? .ask : now
  }

  func refresh() {
    let now = override ?? Self.system()
    if now != state { state = now }
  }

  /// The state in a few words, for the settings window.
  var word: String {
    if needsReopen { return L("重新打开后生效") }
    switch state {
    case .allow: return L("已允许")
    case .deny: return L("已拒绝")
    case .ask, .unasked: return L("未允许")
    }
  }

  private static func system() -> DeskClipAccess {
    guard #available(macOS 15.4, *) else { return .allow }
    switch NSPasteboard.general.accessBehavior {
    case .alwaysAllow: return .allow
    case .alwaysDeny: return .deny
    case .ask: return .ask
    default: return .unasked
    }
  }
}

/// The window that leads the owner to let the app read the clipboard, a step at a time, each checked as
/// the system's answer changes: ask once, so the system asks the owner and lists the app; allow it in
/// the system's settings; open the app again.
@MainActor
final class ClipboardGuide: NSObject, NSWindowDelegate {
  private var window: NSWindow?
  private var watch: Timer?
  let access: ClipboardAccess
  /// Reads the clipboard once, so the system asks the owner.
  var onAsk: (() -> Void)?
  var onSettings: (() -> Void)?
  var onReopen: (() -> Void)?
  /// 以后再说: not shown when the app opens any more.
  var onLater: (() -> Void)?
  var onClose: (() -> Void)?

  init(access: ClipboardAccess) {
    self.access = access
  }

  var isOpen: Bool { window?.isVisible ?? false }
  var windowForTest: NSWindow? { window }

  func show() {
    access.refresh()
    let window = self.window ?? make()
    NSApp.setActivationPolicy(.regular)
    if !window.isVisible { window.center() }
    window.makeKeyAndOrderFront(nil)
    NSApp.activate()
    // The owner answers in the system's settings, in another app: the steps follow what the system says.
    watch?.invalidate()
    watch = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.access.refresh() } }
    Log.line("clipboard guide: shown, \(access.state.rawValue)\(access.needsReopen ? ", reopen" : "")")
  }

  func close() { window?.close() }

  func windowWillClose(_ notification: Notification) {
    watch?.invalidate()
    watch = nil
    onClose?()
  }

  func ask() {
    onAsk?()
    access.refresh()
    onSettings?()
  }

  func later() {
    onLater?()
    close()
  }

  /// The steps in words, for the checks.
  var textForTest: String {
    let view = ClipboardGuideView(guide: self, access: access)
    return view.steps.map { "\($0.state) · \($0.text)" }.joined(separator: "\n") + "\n"
  }

  private func make() -> NSWindow {
    let window = NSWindow(contentViewController: NSHostingController(rootView: ClipboardGuideView(guide: self, access: access)))
    window.styleMask = [.titled, .closable, .fullSizeContentView]
    window.titlebarAppearsTransparent = true
    window.titleVisibility = .hidden
    window.title = L("允许读取剪贴板")
    window.isReleasedWhenClosed = false
    window.delegate = self
    self.window = window
    return window
  }
}

struct ClipboardGuideView: View {
  let guide: ClipboardGuide
  @ObservedObject var access: ClipboardAccess

  enum StepState: String { case done, now, later }

  struct Step {
    let text: String
    let button: String
    let state: StepState
    let action: () -> Void
  }

  var steps: [Step] {
    let listed = access.state != .unasked
    let allowed = access.state == .allow
    return [
      Step(text: L("请求访问。系统询问时，选择允许。"), button: L("请求访问"), state: listed ? .done : .now, action: guide.ask),
      Step(
        text: L("在系统设置的「隐私与安全性」›「从其他App粘贴」中，将 Pneuma Base 设为「允许」。"), button: L("打开系统设置"),
        state: allowed ? .done : listed ? .now : .later, action: { guide.onSettings?() }),
      Step(text: L("重新打开 Pneuma Base 后生效。"), button: L("重新打开"), state: allowed && !access.needsReopen ? .done : access.needsReopen ? .now : .later, action: { guide.onReopen?() }),
    ]
  }

  var body: some View {
    let steps = self.steps
    VStack(spacing: 0) {
      Image(systemName: "doc.on.clipboard")
        .font(.system(size: 34, weight: .light))
        .foregroundStyle(.tint)
        .padding(.top, 34)
      Text(L("允许读取剪贴板")).font(.system(size: 20, weight: .medium)).padding(.top, 12)
      Text(L("复制的内容显示在桌面面板底部，点一下保存到资料库。自动显示其他应用复制的内容，需要系统允许 Pneuma Base 读取剪贴板。"))
        .font(.system(size: 13))
        .foregroundStyle(.secondary)
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .frame(width: 380)
        .padding(.top, 8)
      VStack(alignment: .leading, spacing: 16) {
        ForEach(Array(steps.enumerated()), id: \.offset) { i, step in row(i + 1, step) }
      }
      .padding(18)
      .background(Color.primary.opacity(0.05), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
      .padding(.top, 22)
      .padding(.horizontal, 28)
      HStack {
        if steps.allSatisfy({ $0.state == .done }) {
          Spacer()
          Button(L("完成")) { guide.close() }.keyboardShortcut(.defaultAction).controlSize(.large)
        } else {
          Button(L("以后再说")) { guide.later() }.controlSize(.large)
          Spacer()
        }
      }
      .padding(.horizontal, 28)
      .padding(.vertical, 22)
    }
    .frame(width: 480)
    .animation(.easeOut(duration: 0.2), value: access.state)
  }

  private func row(_ n: Int, _ step: Step) -> some View {
    HStack(alignment: .center, spacing: 12) {
      ZStack {
        if step.state == .done {
          Image(systemName: "checkmark.circle.fill").font(.system(size: 20)).foregroundStyle(.green)
        } else {
          Text("\(n)").font(.system(size: 12, weight: .semibold)).frame(width: 20, height: 20)
            .background(Circle().fill(step.state == .now ? Color.accentColor : Color.secondary.opacity(0.3)))
            .foregroundStyle(step.state == .now ? Color.white : Color.secondary)
        }
      }
      .frame(width: 22)
      Text(step.text)
        .font(.system(size: 12.5))
        .foregroundStyle(step.state == .later ? .secondary : .primary)
        .fixedSize(horizontal: false, vertical: true)
      Spacer(minLength: 8)
      if step.state == .done {
        Text(L("已完成")).font(.system(size: 12)).foregroundStyle(.secondary)
      } else if step.state == .now {
        Button(step.button, action: step.action).buttonStyle(.borderedProminent)
      } else {
        Button(step.button, action: step.action).disabled(true)
      }
    }
  }
}
