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
            }
            #if targetEnvironment(macCatalyst)
            // No title bar, like Mail and Messages: the page goes up to the top of the window, under the window
            // buttons, and MailloViewController's strip along the top moves the window.
            if let titlebar = windowScene.titlebar {
                titlebar.titleVisibility = .hidden
                titlebar.toolbar = nil
                titlebar.separatorStyle = .none
            }
            // macOS 26 still paints a title bar band over the top of the page; AppKit's own settings clear it.
            for delay in [0.0, 1.0, 3.0] {
                DispatchQueue.main.asyncAfter(deadline: .now() + delay) { MacWindowChrome.clearTitlebars() }
            }
            #endif
        }

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
        // A mailto: link that launched the app (MailloNativePlugin keeps it until the page listens).
        openMailto(connectionOptions.urlContexts)
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        #if targetEnvironment(macCatalyst)
        // The window's AppKit side may not have existed yet when the scene connected.
        MacWindowChrome.clearTitlebars()
        #endif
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
/// The Mac app's windows have no title bar: the page runs up to the top, under the window buttons. UIKit hides the
/// title but macOS 26 still paints the title bar's background over the page, a band with a line under it. AppKit's
/// public NSWindow settings make that background clear; UIKit doesn't offer them, so they're set at run time on
/// the app's windows (not panels such as the Save dialog). Nothing happens if AppKit ever stops answering to them.
enum MacWindowChrome {
    static func clearTitlebars() {
        guard let appClass = NSClassFromString("NSApplication") else { NSLog("MAILLO-WIN no NSApplication"); return }
        guard let app = (appClass as AnyObject).perform(NSSelectorFromString("sharedApplication"))?.takeUnretainedValue() as? NSObject else {
            NSLog("MAILLO-WIN no sharedApplication"); return
        }
        guard let windows = app.value(forKey: "windows") as? [NSObject] else { NSLog("MAILLO-WIN no windows list"); return }
        let panel: AnyClass? = NSClassFromString("NSPanel")
        NSLog("MAILLO-WIN %d windows", windows.count)
        for window in windows {
            NSLog("MAILLO-WIN before %@ styleMask=%@ transparent=%@ titleVisibility=%@ toolbar=%@ frame=%@ contentLayoutRect=%@",
                  String(describing: type(of: window)),
                  String(describing: window.value(forKey: "styleMask") ?? "?"),
                  String(describing: window.value(forKey: "titlebarAppearsTransparent") ?? "?"),
                  String(describing: window.value(forKey: "titleVisibility") ?? "?"),
                  String(describing: window.value(forKey: "toolbar") ?? "nil"),
                  String(describing: window.value(forKey: "frame") ?? "?"),
                  String(describing: window.value(forKey: "contentLayoutRect") ?? "?"))
            if let panel = panel, window.isKind(of: panel) { continue }
            guard window.responds(to: NSSelectorFromString("setTitlebarAppearsTransparent:")) else { continue }
            window.setValue(true, forKey: "titlebarAppearsTransparent")
            if window.responds(to: NSSelectorFromString("setTitlebarSeparatorStyle:")) {
                window.setValue(1, forKey: "titlebarSeparatorStyle") // NSTitlebarSeparatorStyleNone
            }
            let fullSizeContent: UInt = 1 << 15 // NSWindowStyleMaskFullSizeContentView
            if let mask = window.value(forKey: "styleMask") as? UInt, mask & fullSizeContent == 0 {
                window.setValue(mask | fullSizeContent, forKey: "styleMask")
            }
            NSLog("MAILLO-WIN after styleMask=%@ transparent=%@ contentLayoutRect=%@",
                  String(describing: window.value(forKey: "styleMask") ?? "?"),
                  String(describing: window.value(forKey: "titlebarAppearsTransparent") ?? "?"),
                  String(describing: window.value(forKey: "contentLayoutRect") ?? "?"))
        }
    }
}
#endif
