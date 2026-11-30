import AppKit
import Combine
import SwiftUI

/// The menu bar panel on macOS 26 and later: the desktop panel itself, on a piece of the system's glass
/// dropped under the icon, as the system's own menu bar extras are. It shows what the desktop panel
/// shows, from the same model and at the same size, and its head always has the three buttons that pin
/// it to the desktop, choose its size and open the main window. It closes when it stops being the key
/// window (a click anywhere else), on Escape, and on a second click on the icon. Before macOS 26 the
/// menu bar panel is the page's (`TrayPanel`).
@MainActor
final class DeskTray: NSObject, NSWindowDelegate {
  /// Between the menu bar and the panel's top, in points.
  private static let gap: CGFloat = 6
  private static let radius: CGFloat = 30
  private let model: DeskModel
  private var panel: TrayWindow?
  private var host: DeskHost?
  /// Where the panel hangs from: the icon's frame on its screen.
  private var anchor: NSRect?
  private var closedAt = Date.distantPast
  private var sizing: AnyCancellable?
  /// Whether the desktop panel is on the desktop: it keeps watching the clipboard once this closes.
  var deskShown: () -> Bool = { false }

  init(model: DeskModel) {
    self.model = model
  }

  var isShown: Bool { panel?.isVisible ?? false }
  var windowForTest: NSWindow? { panel }

  /// A click on the icon while the panel is open closes it: the mouse going down outside the panel
  /// has closed it already, so the click that follows must not open it again.
  func toggle(at button: NSStatusBarButton) {
    if isShown { return close() }
    if Date().timeIntervalSince(closedAt) < 0.3 { return }
    show(at: button)
  }

  func show(at button: NSStatusBarButton) {
    guard #available(macOS 26.0, *) else { return }
    let panel = self.panel ?? make()
    // The app's appearance, when it has one of its own, wins over the menu bar's.
    panel.appearance = NSApp.appearance
    anchor = button.window.map { $0.convertToScreen(button.convert(button.bounds, to: nil)) }
    place(animate: false)
    model.trayHost = host
    model.reload()
    model.watchClipboard()
    panel.alphaValue = 0
    panel.makeKeyAndOrderFront(nil)
    NSApp.activate()
    NSAnimationContext.runAnimationGroup { context in
      context.duration = 0.12
      panel.animator().alphaValue = 1
    }
    Log.line("tray: shown")
  }

  func close() {
    guard let panel, panel.isVisible else { return }
    panel.orderOut(nil)
    closedAt = Date()
    model.trayHost = nil
    if !deskShown() { model.stopWatching() }
    Log.line("tray: closed")
  }

  func windowDidResignKey(_ notification: Notification) { close() }

  /// The app's appearance changed while the panel is open.
  func followAppearance() { panel?.appearance = NSApp.appearance }

  /// Under the icon, centred on it, kept on its screen, at the size chosen; the top edge stays put as the size changes.
  private func place(animate: Bool) {
    guard let panel, let anchor else { return }
    let size = model.drawn ?? model.size
    let screen = NSScreen.screens.first { $0.frame.intersects(anchor) } ?? NSScreen.main
    let visible = screen?.visibleFrame ?? anchor
    let x = min(max(anchor.midX - size.width / 2, visible.minX + 8), visible.maxX - 8 - size.width)
    panel.setFrame(NSRect(x: x, y: anchor.minY - Self.gap - size.height, width: size.width, height: size.height), display: true, animate: animate)
  }

  @available(macOS 26.0, *)
  private func make() -> TrayWindow {
    let size = model.size
    let bounds = NSRect(x: 0, y: 0, width: size.width, height: size.height)
    let panel = TrayWindow(contentRect: bounds, styleMask: [.borderless], backing: .buffered, defer: true)
    panel.isOpaque = false
    panel.backgroundColor = .clear
    panel.hasShadow = true
    panel.level = .popUpMenu
    panel.isReleasedWhenClosed = false
    panel.hidesOnDeactivate = false
    panel.collectionBehavior = [.moveToActiveSpace, .transient, .ignoresCycle]
    panel.delegate = self
    panel.onEscape = { [weak self] in self?.close() }
    let host = DeskHost(rootView: AnyView(DeskView(model: model, place: .tray)))
    host.model = model
    host.sizingOptions = []
    host.frame = bounds
    host.autoresizingMask = [.width, .height]
    let glass = NSGlassEffectView(frame: bounds)
    glass.cornerRadius = Self.radius
    glass.contentView = host
    panel.contentView = glass
    sizing = model.$drawn.compactMap { $0 }.dropFirst().removeDuplicates().sink { [weak self] _ in
      DispatchQueue.main.async { MainActor.assumeIsolated { self?.place(animate: true) } }
    }
    self.host = host
    self.panel = panel
    return panel
  }
}
