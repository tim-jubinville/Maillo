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
        Item(id: "send", en: "Send", fr: "Envoyer", input: "\r", modifiers: .command)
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

    /// File > New Message, Edit > Search Mail, and a Message menu (Reply, Reply All, Delete, Send) after View.
    static func build(_ builder: UIMenuBuilder) {
        guard builder.system == .main else { return }
        var message: [UIMenuElement] = commands(["reply", "replyAll", "delete", "send"])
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
