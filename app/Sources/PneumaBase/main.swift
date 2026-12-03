import AppKit

// A write to a program that has exited, such as the storage provider, fails instead of ending the app.
signal(SIGPIPE, SIG_IGN)
Language.speakToSystem(Prefs.load(Config.load()).language ?? .system)
let app = NSApplication.shared
let delegate = MainActor.assumeIsolated { AppDelegate() }
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
