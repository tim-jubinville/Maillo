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

        if MailloViewController.onMac {
            // No title text: the bar stays as quiet as an iPad app on the Mac allows (only Mac Catalyst apps can
            // hide it).
            windowScene.title = ""
            // Narrower than about 760 by 520 on screen, the page would switch to its phone layout. In the iPad
            // app's points, which macOS shows at 77%.
            windowScene.sizeRestrictions?.minimumSize = CGSize(width: 760 * MailloViewController.macZoom, height: 520 * MailloViewController.macZoom)
        }

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
        // A mailto: link that launched the app (MailloNativePlugin keeps it until the page listens).
        openMailto(connectionOptions.urlContexts)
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
