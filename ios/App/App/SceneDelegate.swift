import UIKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    /// A window opened by File > New Window or Message > Open in New Window, with the page's address in "hash".
    static let windowActivity = "app.maillo.window"

    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        let controller = MailloViewController()
        let activity = connectionOptions.userActivities.first { $0.activityType == Self.windowActivity }
        controller.startHash = activity?.userInfo?["hash"] as? String

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = controller
        window?.makeKeyAndVisible()

        let compose = activity?.userInfo?["compose"] as? Bool ?? false
        if MailloViewController.onMac {
            windowScene.title = "Maillo"
            if compose {
                // A message in a window of its own: opens at about the web's popup size, then can be resized freely
                // (the size is fixed for a moment so the window opens at it).
                let size = CGSize(width: 680, height: 760)
                windowScene.sizeRestrictions?.minimumSize = size
                windowScene.sizeRestrictions?.maximumSize = size
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                    windowScene.sizeRestrictions?.minimumSize = CGSize(width: 480, height: 420)
                    windowScene.sizeRestrictions?.maximumSize = CGSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
                }
            } else {
                // Narrower than this, the page switches to its tablet layout, made for touch.
                windowScene.sizeRestrictions?.minimumSize = CGSize(width: 920, height: 560)
                isMainWindow = true
                restoreFrame(windowScene)
            }
            #if targetEnvironment(macCatalyst)
            // No title bar, like Mail and Messages: the page goes up to the top of the window, under the window
            // buttons, and MailloViewController's strip along the top moves the window. The window buttons are set
            // further in (MacWindowButtons), and the title bar only keeps their corner, so the page takes clicks
            // everywhere else along the top.
            if let titlebar = windowScene.titlebar {
                titlebar.titleVisibility = .hidden
                titlebar.toolbar = nil
                titlebar.separatorStyle = .none
            }
            MacWindowButtons.start()
            #endif
        }

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
        // A mailto: link that launched the app (MailloNativePlugin keeps it until the page listens).
        openMailto(connectionOptions.urlContexts)
    }

    // MARK: Window size and position (Mac)

    /// Mail windows (not message windows) keep the size and place they were last left at: saved when one is moved
    /// or resized, or the app goes to the background or quits; the first one opened again starts there.
    private static let frameKey = "macWindowFrame"
    private var isMainWindow = false

    // The window's frame on screen (systemFrame) only exists in the Mac SDK: the iPhone and iPad app doesn't compile with it.
    private func restoreFrame(_ windowScene: UIWindowScene) {
        #if targetEnvironment(macCatalyst)
        guard let saved = UserDefaults.standard.string(forKey: Self.frameKey) else { return }
        let frame = NSCoder.cgRect(for: saved)
        guard frame.width >= 920, frame.height >= 560 else { return }
        // A second mail window (File > New Window) opens where macOS puts it, not over the first.
        let others = UIApplication.shared.connectedScenes.contains { other in
            other !== windowScene && ((other.delegate as? SceneDelegate)?.isMainWindow ?? false)
        }
        if others { return }
        DispatchQueue.main.async {
            windowScene.requestGeometryUpdate(UIWindowScene.GeometryPreferences.Mac(systemFrame: frame)) { error in
                NSLog("Maillo: window frame not restored: \(error.localizedDescription)")
            }
        }
        #endif
    }

    private func saveFrame(_ scene: UIScene) {
        #if targetEnvironment(macCatalyst)
        guard isMainWindow, let windowScene = scene as? UIWindowScene else { return }
        let frame = windowScene.effectiveGeometry.systemFrame
        guard frame.width >= 920, frame.height >= 560 else { return }
        UserDefaults.standard.set(NSCoder.string(for: frame), forKey: Self.frameKey)
        #endif
    }

    func windowScene(_ windowScene: UIWindowScene, didUpdate previousCoordinateSpace: UICoordinateSpace,
                     interfaceOrientation previousInterfaceOrientation: UIInterfaceOrientation,
                     traitCollection previousTraitCollection: UITraitCollection) {
        if MailloViewController.onMac { saveFrame(windowScene) }
    }

    func sceneWillResignActive(_ scene: UIScene) {
        if MailloViewController.onMac { saveFrame(scene) }
    }

    func sceneDidEnterBackground(_ scene: UIScene) {
        if MailloViewController.onMac { saveFrame(scene) }
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
        openMailto(URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }

    /// mailto: links (on a Mac, once Maillo is the default email app in Mail's settings) open a new message.
    private func openMailto(_ contexts: Set<UIOpenURLContext>) {
        let controller = window?.rootViewController as? MailloViewController
        for context in contexts where context.url.scheme?.lowercased() == "mailto" {
            controller?.native?.openMailto(context.url)
        }
    }
}

#if targetEnvironment(macCatalyst)
/// The Mac window's close, minimise and zoom buttons, moved in from the corner (centred `inset` from the top left of
/// the window, about where Mac apps with a sidebar have them), and the title bar cut down to the corner they sit in:
/// the rest of the top of the window is the page's, and takes clicks. UIKit can't do this, so it reaches the AppKit
/// window through the Objective-C runtime (public AppKit methods, as other apps with their own title bars do).
/// macOS lays the title bar out again on resizes and full screen, so the buttons are put back each time.
enum MacWindowButtons {
    /// The red button's left edge and the buttons' centre line, from the window's top left.
    static let left: CGFloat = 19
    static let centreY: CGFloat = 25
    private static var started = false

    static func start() {
        if started { return }
        started = true
        let names = ["NSWindowDidResizeNotification", "NSWindowDidBecomeKeyNotification", "NSWindowDidBecomeMainNotification",
                     "NSWindowDidExitFullScreenNotification", "NSWindowDidEndLiveResizeNotification"]
        for name in names {
            NotificationCenter.default.addObserver(forName: Notification.Name(name), object: nil, queue: .main) { note in
                if let window = note.object as? NSObject { place(window) }
            }
        }
        for delay in [0.05, 0.3, 1.0] {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) { placeAll() }
        }
    }

    static func placeAll() {
        guard let appClass = NSClassFromString("NSApplication") as? NSObject.Type,
              let app = appClass.value(forKey: "sharedApplication") as? NSObject,
              let windows = app.value(forKey: "windows") as? [NSObject] else { return }
        windows.forEach(place)
    }

    private typealias ButtonFn = @convention(c) (AnyObject, Selector, Int) -> AnyObject?

    private static func button(_ window: NSObject, _ kind: Int) -> NSObject? {
        let sel = NSSelectorFromString("standardWindowButton:")
        guard window.responds(to: sel) else { return nil }
        let fn = unsafeBitCast(window.method(for: sel), to: ButtonFn.self)
        return fn(window, sel, kind) as? NSObject
    }

    private static func frame(_ view: NSObject) -> CGRect? {
        (view.value(forKey: "frame") as? NSValue)?.cgRectValue
    }

    private static func setFrame(_ view: NSObject, _ rect: CGRect) {
        view.setValue(NSValue(cgRect: rect), forKey: "frame")
    }

    static func place(_ window: NSObject) {
        // Panels (open and save sheets) and windows in full screen keep their own buttons.
        if String(describing: type(of: window)).contains("Panel") { return }
        let fullScreen: UInt = 1 << 14
        if let mask = window.value(forKey: "styleMask") as? UInt, mask & fullScreen != 0 { return }
        let buttons = (0...2).compactMap { button(window, $0) }
        guard buttons.count == 3,
              let titlebar = buttons[0].value(forKey: "superview") as? NSObject,
              let container = titlebar.value(forKey: "superview") as? NSObject,
              let frameView = container.value(forKey: "superview") as? NSObject,
              let outer = (frameView.value(forKey: "bounds") as? NSValue)?.cgRectValue,
              let first = frame(buttons[0]), let second = frame(buttons[1]) else { return }
        let size = first.size
        let spacing = max(second.minX - first.minX, size.width + 6)
        // The title bar: as tall as the buttons are low, as wide as they reach (AppKit's y runs up from the bottom).
        let height = (centreY * 2).rounded()
        let width = left + spacing * 2 + size.width + left
        let bar = CGRect(x: 0, y: outer.height - height, width: width, height: height)
        if frame(container) != bar { setFrame(container, bar) }
        let inner = CGRect(x: 0, y: 0, width: width, height: height)
        if frame(titlebar) != inner { setFrame(titlebar, inner) }
        for (i, b) in buttons.enumerated() {
            let origin = CGPoint(x: left + spacing * CGFloat(i), y: ((height - size.height) / 2).rounded())
            if frame(b)?.origin != origin { setFrame(b, CGRect(origin: origin, size: size)) }
        }
    }
}
#endif
