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
            // buttons, and MailloViewController's strip along the top moves the window.
            if let titlebar = windowScene.titlebar {
                titlebar.titleVisibility = .hidden
                // An empty toolbar in the unified style makes the title bar taller, so macOS sets the window buttons
                // further in from the top and left (about 26pt), like Mac apps with a sidebar. The page still runs
                // up under it (the band a scroll view draws there is off, MailloViewController).
                let toolbar = NSToolbar(identifier: "maillo.window")
                titlebar.toolbar = toolbar
                titlebar.toolbarStyle = .unifiedCompact
                titlebar.separatorStyle = .none
            }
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
