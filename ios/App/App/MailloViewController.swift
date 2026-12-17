import Capacitor
import UIKit

/// Maillo's web view, with Maillo's own plugin registered, and the commands of the iPad's menu bar and hardware
/// keyboard (holding ⌘ lists them). A command goes to the page (src/ui/Keys.tsx), which runs the same action as its
/// own shortcut. The page says which commands apply right now; the others are left alone, so ⌘⌫ still deletes
/// text while typing.
class MailloViewController: CAPBridgeViewController {
    private(set) var native: MailloNativePlugin?

    override func capacitorDidLoad() {
        let plugin = MailloNativePlugin()
        bridge?.registerPluginInstance(plugin)
        native = plugin
        hideFormAccessoryBar()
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
        native?.sendCommand(id)
    }

    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        if action == #selector(runMailloCommand(_:)) {
            guard let id = (sender as? UICommand)?.propertyList as? String else { return false }
            return native?.commandEnabled(id) ?? false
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
        Item(id: "goInbox", en: "Go to Inbox", fr: "Aller à la boîte de réception", input: "1", modifiers: .command)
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

    /// File > New Message, Edit > Search Mail, View > Show or Hide Sidebar and Go to Inbox, and a Message menu
    /// (Reply, Reply All, Archive, Delete, Mark as Unread, Star, Next and Previous Conversation, Send) after View.
    static func build(_ builder: UIMenuBuilder) {
        guard builder.system == .main else { return }
        var message: [UIMenuElement] = [
            UIMenu(title: "", options: .displayInline, children: commands(["reply", "replyAll"])),
            UIMenu(title: "", options: .displayInline, children: commands(["archive", "delete", "unread", "star"])),
            UIMenu(title: "", options: .displayInline, children: commands(["nextThread", "prevThread"])),
            UIMenu(title: "", options: .displayInline, children: commands(["send"]))
        ]
        // The system's own sidebar command (also ⌃⌘S) is for split view controllers; the page has its own sidebar.
        builder.remove(menu: .sidebar)
        let view = UIMenu(title: "", options: .displayInline, children: commands(["toggleSidebar", "goInbox"]))
        // Without a View menu, those commands go in the Message menu.
        if builder.menu(for: .view) != nil {
            builder.insertChild(view, atStartOfMenu: .view)
        } else {
            message.insert(view, at: 0)
        }
        let compose = UIMenu(title: "", options: .displayInline, children: commands(["compose"]))
        let search = UIMenu(title: "", options: .displayInline, children: commands(["search"]))
        // Without a File or Edit menu, those commands go in the Message menu.
        if builder.menu(for: .file) != nil {
            builder.insertChild(compose, atStartOfMenu: .file)
        } else {
            message.insert(compose, at: 0)
        }
        if builder.menu(for: .edit) != nil {
            builder.insertChild(search, atEndOfMenu: .edit)
        } else {
            message.append(search)
        }
        let menu = UIMenu(title: "Message", identifier: UIMenu.Identifier(rawValue: "maillo.message"), children: message)
        if builder.menu(for: .view) != nil {
            builder.insertSibling(menu, afterMenu: .view)
        } else if builder.menu(for: .edit) != nil {
            builder.insertSibling(menu, afterMenu: .edit)
        } else {
            builder.insertChild(menu, atEndOfMenu: .root)
        }
    }
}
