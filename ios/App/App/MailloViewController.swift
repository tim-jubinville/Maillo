import Capacitor
import UIKit
import WebKit

/// Maillo's web view, with Maillo's own plugin registered, and the commands of the iPad's menu bar and hardware
/// keyboard (holding ⌘ lists them). A command goes to the page (src/ui/Keys.tsx), which runs the same action as its
/// own shortcut. The page says which commands apply right now; the others are left alone, so ⌘⌫ still deletes
/// text while typing.
class MailloViewController: CAPBridgeViewController {
    private(set) var native: MailloNativePlugin?
    /// Where a new window starts (File > New Window, Message > Open in New Window): the page's address after #.
    var startHash: String?

    /// The iPad app running on a Mac with Apple silicon (or a Mac Catalyst build).
    static var onMac: Bool {
        ProcessInfo.processInfo.isiOSAppOnMac || ProcessInfo.processInfo.isMacCatalystApp
    }

    #if targetEnvironment(macCatalyst)
    /// The Mac app has no title bar (SceneDelegate.swift): a clear strip along the top of the window moves it when
    /// dragged, as a title bar would. Buttons the page puts in the strip (Write, beside the window buttons) are
    /// holes in it (src/macTitlebar.ts), so clicks there reach the page.
    static let dragStripHeight: CGFloat = 28
    private(set) var dragStrip: DragStrip?

    override func viewDidLoad() {
        super.viewDidLoad()
        let strip = DragStrip()
        dragStrip = strip
        strip.backgroundColor = .clear
        strip.translatesAutoresizingMaskIntoConstraints = false
        strip.addInteraction(UIWindowSceneDragInteraction())
        view.addSubview(strip)
        NSLayoutConstraint.activate([
            strip.topAnchor.constraint(equalTo: view.topAnchor),
            strip.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            strip.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            strip.heightAnchor.constraint(equalToConstant: Self.dragStripHeight)
        ])
    }
    #endif

    override func capacitorDidLoad() {
        let plugin = MailloNativePlugin()
        bridge?.registerPluginInstance(plugin)
        native = plugin
        hideFormAccessoryBar()
        addStartScripts()
        hideScrollEdgeEffect()
    }

    /// The Mac app: since macOS 26 a scroll view draws a "scroll edge effect" under the title bar, a solid band with
    /// a line under it on the Mac, over the top of the page. The page runs up under the window buttons itself and
    /// needs no band there.
    private func hideScrollEdgeEffect() {
        #if targetEnvironment(macCatalyst)
        guard let scrollView = webView?.scrollView else { return }
        if #available(macCatalyst 26.0, *) {
            scrollView.topEdgeEffect.isHidden = true
            scrollView.leftEdgeEffect.isHidden = true
            scrollView.rightEdgeEffect.isHidden = true
            scrollView.bottomEdgeEffect.isHidden = true
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self] in
            guard let self = self, let webView = self.webView else { return }
            NSLog("MAILLO-WIN view=%@ safe=%@ web=%@ inset=%@ windowSubviews=%@", NSCoder.string(for: self.view.frame),
                  NSCoder.string(for: self.view.safeAreaInsets), NSCoder.string(for: webView.frame),
                  NSCoder.string(for: webView.scrollView.adjustedContentInset),
                  (self.view.window?.subviews ?? []).map { "\(type(of: $0)) \(NSCoder.string(for: $0.frame))" }.joined(separator: ", "))
        }
        #endif
    }

    /// Runs before the page's own scripts: tells it it's on a Mac (src/config.ts, isMac), and opens a new window
    /// at its address. The address only applies when the page has none yet, so reloading keeps where it is.
    private func addStartScripts() {
        guard let content = webView?.configuration.userContentController else { return }
        var js = ""
        if Self.onMac { js += "window.MAILLO_MAC = true;\n" }
        #if targetEnvironment(macCatalyst)
        // No title bar: the page leaves room for the window buttons (src/workspace.css, :root.mac-titlebar).
        js += "window.MAILLO_MAC_TITLEBAR = true;\n"
        #endif
        if let hash = startHash, hash.hasPrefix("/"), let json = try? JSONSerialization.data(withJSONObject: ["#" + hash]),
           let literal = String(data: json, encoding: .utf8) {
            js += "if (!location.hash) history.replaceState(null, '', \(literal)[0]);\n"
        }
        guard !js.isEmpty else { return }
        content.addUserScript(WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }

    /// The page's address after #, e.g. /inbox/t/18c2… when a conversation is open.
    var currentHash: String? {
        guard let fragment = webView?.url?.fragment, !fragment.isEmpty else { return nil }
        return fragment
    }

    /// A new window of the app, at hash (or the Inbox). Each window is its own copy of the page, signed in with
    /// the same Keychain session.
    /// With compose, a smaller window for one message being written (src/macWindows.ts).
    static func openWindow(hash: String?, compose: Bool = false) {
        guard UIApplication.shared.supportsMultipleScenes else { return }
        let activity = NSUserActivity(activityType: SceneDelegate.windowActivity)
        var info: [String: Any] = ["compose": compose]
        if let hash { info["hash"] = hash }
        activity.userInfo = info
        UIApplication.shared.requestSceneSessionActivation(nil, userActivity: activity, options: nil, errorHandler: nil)
    }

    /// The web view puts a bar with ‹ › and Done above the keyboard for every field. System apps such as Mail don't
    /// have it, so it goes: the web view's content view gets a subclass whose inputAccessoryView is nil (the same
    /// approach as Capacitor's Keyboard plugin).
    private func hideFormAccessoryBar() {
        guard let content = webView?.scrollView.subviews.first(where: { String(describing: type(of: $0)).hasPrefix("WKContent") }) else { return }
        let base: AnyClass = type(of: content)
        let name = "\(NSStringFromClass(base))_MailloNoAccessory"
        var subclass: AnyClass? = NSClassFromString(name)
        if subclass == nil, let made = objc_allocateClassPair(base, name, 0) {
            let selector = #selector(getter: UIResponder.inputAccessoryView)
            let none: @convention(block) (AnyObject) -> AnyObject? = { _ in nil }
            if let method = class_getInstanceMethod(UIView.self, selector) {
                class_addMethod(made, selector, imp_implementationWithBlock(none), method_getTypeEncoding(method))
            }
            objc_registerClassPair(made)
            subclass = made
        }
        if let subclass { object_setClass(content, subclass) }
    }

    @objc func runMailloCommand(_ sender: UICommand) {
        guard let id = sender.propertyList as? String else { return }
        switch id {
        // The app's own commands: the page doesn't need to know.
        case "newWindow": Self.openWindow(hash: nil)
        case "openInWindow": Self.openWindow(hash: currentHash)
        default: native?.sendCommand(id)
        }
    }

    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        if action == #selector(runMailloCommand(_:)) {
            guard let id = (sender as? UICommand)?.propertyList as? String else { return false }
            switch id {
            case "newWindow": return UIApplication.shared.supportsMultipleScenes
            case "openInWindow": return UIApplication.shared.supportsMultipleScenes && (currentHash?.contains("/t/") ?? false)
            default: return native?.commandEnabled(id) ?? false
            }
        }
        return super.canPerformAction(action, withSender: sender)
    }
}

/// The menu bar and keyboard commands. Titles follow the device's language, in English or French like the app.
enum MailloCommands {
    struct Item {
        let id: String
        let en: String
        let fr: String
        let input: String
        let modifiers: UIKeyModifierFlags
    }

    static let items: [Item] = [
        Item(id: "compose", en: "New Message", fr: "Nouveau message", input: "n", modifiers: .command),
        Item(id: "search", en: "Search Mail", fr: "Rechercher", input: "k", modifiers: .command),
        Item(id: "reply", en: "Reply", fr: "Répondre", input: "r", modifiers: .command),
        Item(id: "replyAll", en: "Reply All", fr: "Répondre à tous", input: "r", modifiers: [.command, .shift]),
        Item(id: "delete", en: "Delete", fr: "Supprimer", input: "\u{8}", modifiers: .command),
        Item(id: "send", en: "Send", fr: "Envoyer", input: "\r", modifiers: .command),
        Item(id: "archive", en: "Archive", fr: "Archiver", input: "a", modifiers: [.command, .control]),
        Item(id: "unread", en: "Mark as Unread", fr: "Marquer comme non lu", input: "u", modifiers: [.command, .shift]),
        Item(id: "star", en: "Star", fr: "Suivre", input: "l", modifiers: [.command, .shift]),
        Item(id: "nextThread", en: "Next Conversation", fr: "Conversation suivante", input: UIKeyCommand.inputDownArrow, modifiers: [.command, .control]),
        Item(id: "prevThread", en: "Previous Conversation", fr: "Conversation précédente", input: UIKeyCommand.inputUpArrow, modifiers: [.command, .control]),
        Item(id: "toggleSidebar", en: "Show or Hide Sidebar", fr: "Afficher ou masquer la barre latérale", input: "s", modifiers: [.command, .control]),
        Item(id: "goInbox", en: "Inbox", fr: "Boîte de réception", input: "1", modifiers: .command),
        Item(id: "goStarred", en: "Starred", fr: "Suivis", input: "2", modifiers: .command),
        Item(id: "goSent", en: "Sent", fr: "Envoyés", input: "3", modifiers: .command),
        Item(id: "goDrafts", en: "Drafts", fr: "Brouillons", input: "4", modifiers: .command),
        Item(id: "settings", en: "Settings…", fr: "Réglages…", input: ",", modifiers: .command),
        Item(id: "newWindow", en: "New Window", fr: "Nouvelle fenêtre", input: "n", modifiers: [.command, .alternate]),
        Item(id: "openInWindow", en: "Open in New Window", fr: "Ouvrir dans une nouvelle fenêtre", input: "o", modifiers: [.command, .alternate])
    ]

    private static var french: Bool {
        Locale.preferredLanguages.first?.hasPrefix("fr") ?? false
    }

    private static func commands(_ ids: [String]) -> [UIKeyCommand] {
        ids.compactMap { id in
            guard let item = items.first(where: { $0.id == id }) else { return nil }
            let command = UIKeyCommand(
                title: french ? item.fr : item.en,
                action: #selector(MailloViewController.runMailloCommand(_:)),
                input: item.input,
                modifierFlags: item.modifiers,
                propertyList: item.id
            )
            // ⌘⌫ and ⌘↩ are also text-editing keys. The page only enables Delete when nothing is being typed,
            // and Send while composing, so when enabled they should win.
            command.wantsPriorityOverSystemBehavior = item.id == "delete" || item.id == "send"
            return command
        }
    }

    /// File > New Message and New Window, Edit > Search Mail, View > Show or Hide Sidebar, the app menu's Settings…,
    /// then a Mailbox menu (Inbox, Starred, Sent, Drafts) and a Message menu (Reply, Reply All, Archive, Delete,
    /// Mark as Unread, Star, Next and Previous Conversation, Open in New Window, Send). On a Mac these are the
    /// menu bar; on an iPad, the menu bar and the list shown while ⌘ is held.
    static func build(_ builder: UIMenuBuilder) {
        guard builder.system == .main else { return }
        let windows = UIApplication.shared.supportsMultipleScenes
        func inline(_ ids: [String]) -> UIMenu {
            UIMenu(title: "", options: .displayInline, children: commands(ids))
        }
        var message: [UIMenuElement] = [
            inline(["reply", "replyAll"]),
            inline(["archive", "delete", "unread", "star"]),
            inline(["nextThread", "prevThread"])
        ]
        if windows { message.append(inline(["openInWindow"])) }
        message.append(inline(["send"]))
        var mailbox: [UIMenuElement] = [inline(["goInbox", "goStarred", "goSent", "goDrafts"])]

        // The system's own sidebar command (also ⌃⌘S) is for split view controllers; the page has its own sidebar.
        builder.remove(menu: .sidebar)
        // Without a View menu, the sidebar command goes in the Mailbox menu.
        if builder.menu(for: .view) != nil {
            builder.insertChild(inline(["toggleSidebar"]), atStartOfMenu: .view)
        } else {
            mailbox.append(inline(["toggleSidebar"]))
        }
        // Settings… (⌘,) in the app menu, where Macs keep it; otherwise at the end of the Mailbox menu.
        if builder.menu(for: .preferences) != nil {
            builder.replaceChildren(ofMenu: .preferences) { _ in commands(["settings"]) }
        } else {
            mailbox.append(inline(["settings"]))
        }
        // The system's New Window would take ⌘N, which is New Message here: ours is ⌥⌘N, as in Mail.
        builder.remove(menu: .newScene)
        // Without a File or Edit menu, those commands go in the Message menu.
        let file = inline(windows ? ["compose", "newWindow"] : ["compose"])
        if builder.menu(for: .file) != nil {
            builder.insertChild(file, atStartOfMenu: .file)
        } else {
            message.insert(file, at: 0)
        }
        if builder.menu(for: .edit) != nil {
            builder.insertChild(inline(["search"]), atEndOfMenu: .edit)
        } else {
            message.append(inline(["search"]))
        }
        let mailboxMenu = UIMenu(title: french ? "Boîte aux lettres" : "Mailbox", identifier: UIMenu.Identifier(rawValue: "maillo.mailbox"), children: mailbox)
        let messageMenu = UIMenu(title: "Message", identifier: UIMenu.Identifier(rawValue: "maillo.message"), children: message)
        if builder.menu(for: .view) != nil {
            builder.insertSibling(mailboxMenu, afterMenu: .view)
        } else if builder.menu(for: .edit) != nil {
            builder.insertSibling(mailboxMenu, afterMenu: .edit)
        } else {
            builder.insertChild(mailboxMenu, atEndOfMenu: .root)
        }
        builder.insertSibling(messageMenu, afterMenu: mailboxMenu.identifier)
    }
}

#if targetEnvironment(macCatalyst)
/// The strip along the top of a Mac window that moves it, except over the page's buttons (`holes`, in the web
/// view's coordinates, which start at the top left of the window like the strip's).
final class DragStrip: UIView {
    var holes: [CGRect] = []

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        return super.point(inside: point, with: event) && !holes.contains { $0.contains(point) }
    }
}
#endif
