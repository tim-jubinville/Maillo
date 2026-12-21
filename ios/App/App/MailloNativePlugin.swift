import AuthenticationServices
import Capacitor
import Foundation
import QuickLook
import Security
import UIKit
import UniformTypeIdentifiers
import UserNotifications

/// Google sign-in for the iOS app (src/native.ts): the system sign-in sheet, PKCE with the iOS OAuth client
/// (no secret), and the refresh token kept in the Keychain. The refresh token never goes to the web view.
@objc(MailloNativePlugin)
public class MailloNativePlugin: CAPPlugin, CAPBridgedPlugin, ASWebAuthenticationPresentationContextProviding, NotificationHandlerProtocol {
    public let identifier = "MailloNativePlugin"
    public let jsName = "MailloNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "authorize", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "exchange", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "refresh", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "hasSession", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "signOut", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "haptic", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "registerPush", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setBadge", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setCommands", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "armMenu", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disarmMenu", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setBar", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearBar", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setGlass", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearGlass", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pickSheet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "armFileDrag", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disarmFileDrag", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "provideFileDrag", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openWindow", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "closeWindow", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setTitlebarHoles", returnType: CAPPluginReturnPromise)
    ]

    private var authSession: ASWebAuthenticationSession?
    private let refreshKey = "google.refresh"
    private let tokenURL = URL(string: "https://oauth2.googleapis.com/token")!
    private let revokeURL = URL(string: "https://oauth2.googleapis.com/revoke")!

    // MARK: Sign-in sheet

    @objc func authorize(_ call: CAPPluginCall) {
        guard let raw = call.getString("url"), let url = URL(string: raw), url.scheme == "https", url.host == "accounts.google.com",
              let scheme = call.getString("callbackScheme"), !scheme.isEmpty else {
            call.reject("auth_failed")
            return
        }
        DispatchQueue.main.async {
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: scheme) { [weak self] callback, error in
                self?.authSession = nil
                if let callback = callback {
                    call.resolve(["url": callback.absoluteString])
                } else if let e = error as? ASWebAuthenticationSessionError, e.code == .canceledLogin {
                    call.reject("cancelled")
                } else {
                    call.reject("auth_failed")
                }
            }
            session.presentationContextProvider = self
            self.authSession = session
            if !session.start() {
                self.authSession = nil
                call.reject("auth_failed")
            }
        }
    }

    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        return bridge?.viewController?.view.window ?? ASPresentationAnchor()
    }

    // MARK: Notifications (src/push.ts): the device token for push.php, taps, and the icon badge

    private var pushCalls: [CAPPluginCall] = []

    override public func load() {
        bridge?.notificationRouter.pushNotificationHandler = self
        NotificationCenter.default.addObserver(self, selector: #selector(didRegisterForPush(_:)), name: .capacitorDidRegisterForRemoteNotifications, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(didFailToRegisterForPush(_:)), name: .capacitorDidFailToRegisterForRemoteNotifications, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardWillShow(_:)), name: UIResponder.keyboardWillShowNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardWillHide(_:)), name: UIResponder.keyboardWillHideNotification, object: nil)
    }

    /// Resolves with this device's APNs token. With ask false, never shows the permission prompt (for refreshing at launch).
    @objc func registerPush(_ call: CAPPluginCall) {
        let ask = call.getBool("ask") ?? true
        let center = UNUserNotificationCenter.current()
        let register = {
            DispatchQueue.main.async {
                self.pushCalls.append(call)
                UIApplication.shared.registerForRemoteNotifications()
            }
        }
        center.getNotificationSettings { settings in
            switch settings.authorizationStatus {
            case .authorized, .provisional, .ephemeral:
                register()
            case .notDetermined where ask:
                center.requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
                    if granted { register() } else { call.reject("permission") }
                }
            default:
                call.reject("permission")
            }
        }
    }

    @objc private func didRegisterForPush(_ note: Notification) {
        guard let token = note.object as? Data else { return }
        // Debug builds (Xcode) get sandbox tokens; archives for TestFlight get production ones.
        #if DEBUG
        let env = "sandbox"
        #else
        let env = "production"
        #endif
        let hex = token.map { String(format: "%02x", $0) }.joined()
        pushCalls.forEach { $0.resolve(["token": hex, "env": env]) }
        pushCalls.removeAll()
    }

    @objc private func didFailToRegisterForPush(_ note: Notification) {
        pushCalls.forEach { $0.reject("register_failed") }
        pushCalls.removeAll()
    }

    @objc func setBadge(_ call: CAPPluginCall) {
        let count = max(0, call.getInt("count") ?? 0)
        DispatchQueue.main.async {
            if #available(iOS 16.0, *) {
                UNUserNotificationCenter.current().setBadgeCount(count)
            } else {
                UIApplication.shared.applicationIconBadgeNumber = count
            }
            call.resolve()
        }
    }

    /// While Maillo is open it shows new mail itself, so pushed banners stay quiet; the badge still updates.
    public func willPresent(notification: UNNotification) -> UNNotificationPresentationOptions {
        return [.badge]
    }

    /// A tapped notification opens its conversation. Kept until the web view listens, for taps that launch the app.
    public func didReceive(response: UNNotificationResponse) {
        let threadId = response.notification.request.content.userInfo["threadId"] as? String ?? ""
        notifyListeners("notificationTap", data: ["threadId": threadId], retainUntilConsumed: true)
    }

    // MARK: Menu bar and keyboard commands (MailloViewController.swift, src/ui/Keys.tsx)

    /// The commands that apply right now, as the page last said. Read and written on the main thread only.
    private var enabledCommands = Set<String>()

    @objc func setCommands(_ call: CAPPluginCall) {
        let ids = call.getArray("enabled", String.self) ?? []
        DispatchQueue.main.async {
            self.enabledCommands = Set(ids)
            UIMenuSystem.main.setNeedsRevalidate()
            call.resolve()
        }
    }

    func commandEnabled(_ id: String) -> Bool {
        return enabledCommands.contains(id)
    }

    func sendCommand(_ id: String) {
        notifyListeners("command", data: ["id": id])
    }

    // MARK: Windows (the Mac app's compose windows, src/macWindows.ts)

    @objc func openWindow(_ call: CAPPluginCall) {
        guard UIApplication.shared.supportsMultipleScenes, let hash = call.getString("hash"), hash.hasPrefix("/") else {
            call.reject("unavailable")
            return
        }
        let compose = call.getBool("compose") ?? false
        DispatchQueue.main.async {
            MailloViewController.openWindow(hash: hash, compose: compose)
            call.resolve()
        }
    }

    /// The page's buttons in the strip at the top of a Mac window (src/macTitlebar.ts): clicks there aren't drags.
    @objc func setTitlebarHoles(_ call: CAPPluginCall) {
        let rects = (call.getArray("rects") ?? []).compactMap { $0 as? JSObject }.map {
            CGRect(x: Self.number($0["x"]), y: Self.number($0["y"]), width: Self.number($0["width"]), height: Self.number($0["height"]))
        }
        DispatchQueue.main.async {
            #if targetEnvironment(macCatalyst)
            (self.bridge?.viewController as? MailloViewController)?.dragStrip?.holes = rects
            #endif
            _ = rects
            call.resolve()
        }
    }

    @objc func closeWindow(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let session = self.bridge?.viewController?.view.window?.windowScene?.session else {
                call.reject("no_window")
                return
            }
            UIApplication.shared.requestSceneSessionDestruction(session, options: nil, errorHandler: nil)
            call.resolve()
        }
    }

    /// A mailto: link opened with the app (SceneDelegate.swift): a new message in the page (src/ui/Keys.tsx).
    /// Kept until the page listens, for links that launch the app.
    func openMailto(_ url: URL) {
        notifyListeners("mailto", data: ["url": url.absoluteString], retainUntilConsumed: true)
    }

    // MARK: Context menus (src/nativeMenu.ts)

    /// A menu the page got ready as a finger landed on a conversation: shown if the press inside `rect` lasts long
    /// enough. `rect` is in the web view's coordinates, which are the page's CSS pixels. Main thread only.
    fileprivate struct ArmedMenu {
        let id: String
        let rect: CGRect
        let items: [JSObject]
    }

    fileprivate var armedMenu: ArmedMenu?
    /// The menu on screen, for its lifted preview, even if the page arms another one meanwhile.
    fileprivate var shownMenu: ArmedMenu?
    private var menuInteraction: UIContextMenuInteraction?

    @objc func armMenu(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), let r = call.getObject("rect") else {
            call.reject("bad_menu")
            return
        }
        let items = (call.getArray("items") ?? []).compactMap { $0 as? JSObject }
        let rect = CGRect(x: Self.number(r["x"]), y: Self.number(r["y"]), width: Self.number(r["width"]), height: Self.number(r["height"]))
        DispatchQueue.main.async {
            self.armedMenu = ArmedMenu(id: id, rect: rect, items: items)
            // Added the first time it's needed, so the web view is left alone when native menus are off.
            if self.menuInteraction == nil, let webView = self.bridge?.webView {
                let interaction = UIContextMenuInteraction(delegate: self)
                webView.addInteraction(interaction)
                self.menuInteraction = interaction
            }
            call.resolve()
        }
    }

    @objc func disarmMenu(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.armedMenu = nil
            call.resolve()
        }
    }

    fileprivate func menuElements(_ items: [JSObject], menu: String) -> [UIMenuElement] {
        return menuElements(items) { [weak self] id in
            self?.notifyListeners("menuPick", data: ["menu": menu, "item": id])
        }
    }

    /// Native menu elements from the page's items (src/nativeMenu.ts); `pick` gets the id of the item chosen.
    fileprivate func menuElements(_ items: [JSObject], pick: @escaping (String) -> Void) -> [UIMenuElement] {
        return items.compactMap { item -> UIMenuElement? in
            guard let id = item["id"] as? String else { return nil }
            let title = item["title"] as? String ?? ""
            var image: UIImage?
            if let symbol = item["symbol"] as? String {
                image = UIImage(systemName: symbol)
                if let hex = item["color"] as? String, let color = Self.color(hex) {
                    image = image?.withTintColor(color, renderingMode: .alwaysOriginal)
                }
            }
            if let children = item["children"] as? JSArray {
                let elements = menuElements(children.compactMap { $0 as? JSObject }, pick: pick)
                if elements.isEmpty { return nil }
                let inline = item["inline"] as? Bool ?? false
                return UIMenu(title: title, image: image, options: inline ? .displayInline : [], children: elements)
            }
            var attributes: UIMenuElement.Attributes = []
            if item["destructive"] as? Bool == true { attributes.insert(.destructive) }
            if item["disabled"] as? Bool == true { attributes.insert(.disabled) }
            let state: UIMenuElement.State = item["checked"] as? Bool == true ? .on : .off
            return UIAction(title: title, image: image, attributes: attributes, state: state) { _ in pick(id) }
        }
    }

    /// The conversation's row, lifted out of the page while its menu is open.
    fileprivate func menuPreview() -> UITargetedPreview? {
        guard let menu = shownMenu, let webView = bridge?.webView, menu.rect.width > 0, menu.rect.height > 0,
              let snapshot = webView.resizableSnapshotView(from: menu.rect, afterScreenUpdates: false, withCapInsets: .zero) else { return nil }
        snapshot.frame = CGRect(origin: .zero, size: menu.rect.size)
        let parameters = UIPreviewParameters()
        parameters.visiblePath = UIBezierPath(roundedRect: snapshot.bounds, cornerRadius: 14)
        let target = UIPreviewTarget(container: webView, center: CGPoint(x: menu.rect.midX, y: menu.rect.midY))
        return UITargetedPreview(view: snapshot, parameters: parameters, target: target)
    }

    private static func number(_ v: JSValue?) -> CGFloat {
        if let d = v as? Double { return CGFloat(d) }
        if let i = v as? Int { return CGFloat(i) }
        if let n = v as? NSNumber { return CGFloat(truncating: n) }
        return 0
    }

    /// "#rrggbb", as label colours come from the page.
    static func color(_ hex: String) -> UIColor? {
        var s = hex.trimmingCharacters(in: .whitespaces)
        if s.hasPrefix("#") { s.removeFirst() }
        guard s.count == 6, let n = UInt32(s, radix: 16) else { return nil }
        return UIColor(red: CGFloat((n >> 16) & 255) / 255, green: CGFloat((n >> 8) & 255) / 255, blue: CGFloat(n & 255) / 255, alpha: 1)
    }

    // MARK: Native toolbar (src/nativeBar.ts)

    /// The bottom toolbar standing in for a web ribbon. Built with the iOS 26 SDK or later, it's Liquid Glass.
    private var toolbar: MailloToolbar?
    private var barId: String?
    private var keyboardUp = false
    private var lastBarHeight: CGFloat = -1

    @objc func setBar(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else {
            call.reject("bad_bar")
            return
        }
        let items = (call.getArray("items") ?? []).compactMap { $0 as? JSObject }
        let align = call.getString("align") ?? "center"
        DispatchQueue.main.async {
            guard let view = self.bridge?.viewController?.view else {
                call.reject("no_view")
                return
            }
            let bar = self.toolbar ?? self.makeToolbar(in: view)
            let appearing = self.barId == nil
            self.barId = id
            // No spaces between the buttons: on iOS 26 and later, adjacent items share one Liquid Glass background,
            // so the actions read as a single toolbar instead of a row of separate round buttons.
            // "trailing" puts them at the right end instead of the middle, like Compose under Mail's list. "spread"
            // puts space between each, so each has its own glass, like Mail's filter, search field and Compose.
            let made = items.map { self.barButton($0, bar: id, width: view.bounds.width) }
            var buttons: [UIBarButtonItem] = []
            switch align {
            case "spread":
                for (i, b) in made.enumerated() {
                    if i > 0 { buttons.append(.flexibleSpace()) }
                    buttons.append(b)
                }
            case "trailing":
                buttons = [.flexibleSpace()] + made
            default:
                buttons = [.flexibleSpace()] + made + [.flexibleSpace()]
            }
            bar.setItems(buttons, animated: !appearing)
            view.layoutIfNeeded()
            if appearing {
                bar.alpha = 0
                bar.isHidden = self.keyboardUp
                UIView.animate(withDuration: 0.2) { bar.alpha = 1 }
            }
            self.reportBarHeight()
            call.resolve()
        }
    }

    @objc func clearBar(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.barId = nil
            if let bar = self.toolbar {
                UIView.animate(withDuration: 0.15, animations: { bar.alpha = 0 }, completion: { _ in
                    if self.barId == nil { bar.setItems([], animated: false) }
                })
            }
            self.reportBarHeight()
            call.resolve()
        }
    }

    // MARK: Glass toolbars (src/nativeGlass.ts): on the iPad, toolbars laid over the page where its own bars are

    /// Toolbars that stand in for the page's own bars on the iPad (the list's top row, its ribbon, the conversation's
    /// toolbar), each at the rect the page gives, over a clear background, so their buttons are Liquid Glass.
    private var glassBars: [String: MailloToolbar] = [:]

    @objc func setGlass(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), let r = call.getObject("rect") else {
            call.reject("bad_glass")
            return
        }
        let rect = CGRect(x: Self.number(r["x"]), y: Self.number(r["y"]), width: Self.number(r["width"]), height: Self.number(r["height"]))
        let items = (call.getArray("items") ?? []).compactMap { $0 as? JSObject }
        let align = call.getString("align") ?? "center"
        let itemsChanged = call.getBool("itemsChanged") ?? true
        DispatchQueue.main.async {
            guard let view = self.bridge?.viewController?.view else {
                call.reject("no_view")
                return
            }
            var bar = self.glassBars[id]
            let appearing = bar == nil
            if bar == nil {
                let made = MailloToolbar()
                let look = UIToolbarAppearance()
                look.configureWithTransparentBackground()
                made.standardAppearance = look
                made.compactAppearance = look
                made.scrollEdgeAppearance = look
                made.compactScrollEdgeAppearance = look
                view.addSubview(made)
                self.glassBars[id] = made
                bar = made
            }
            guard let bar = bar else { return }
            bar.frame = rect
            if itemsChanged || appearing {
                var buttons: [UIBarButtonItem] = []
                // "space" items push what follows to the far end; neighbours without one share one glass capsule.
                for item in items {
                    if item["kind"] as? String == "space" {
                        buttons.append(.flexibleSpace())
                    } else {
                        buttons.append(self.barButton(item, bar: id, width: rect.width))
                    }
                }
                switch align {
                case "trailing": buttons = [.flexibleSpace()] + buttons
                case "center": buttons = [.flexibleSpace()] + buttons + [.flexibleSpace()]
                default: break
                }
                bar.setItems(buttons, animated: !appearing)
            }
            if appearing {
                bar.alpha = 0
                UIView.animate(withDuration: 0.2) { bar.alpha = 1 }
            }
            call.resolve()
        }
    }

    @objc func clearGlass(_ call: CAPPluginCall) {
        let id = call.getString("id") ?? ""
        DispatchQueue.main.async {
            if let bar = self.glassBars.removeValue(forKey: id) {
                UIView.animate(withDuration: 0.12, animations: { bar.alpha = 0 }, completion: { _ in bar.removeFromSuperview() })
            }
            call.resolve()
        }
    }

    private func makeToolbar(in view: UIView) -> MailloToolbar {
        let bar = MailloToolbar()
        bar.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(bar)
        NSLayoutConstraint.activate([
            bar.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            bar.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            bar.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor)
        ])
        bar.onLayout = { [weak self] in self?.reportBarHeight() }
        toolbar = bar
        return bar
    }

    private func barButton(_ item: JSObject, bar: String, width: CGFloat) -> UIBarButtonItem {
        let id = item["id"] as? String ?? ""
        let title = item["title"] as? String ?? ""
        let image = UIImage(systemName: item["symbol"] as? String ?? "circle")
        let pick: (String) -> Void = { [weak self] picked in
            self?.notifyListeners("barPick", data: ["bar": bar, "item": picked])
        }
        // A search field look-alike (kind "search"): a wide capsule with the magnifying glass and a placeholder that
        // opens the page's search, like the field at the bottom of Mail's list.
        if item["kind"] as? String == "search" {
            var config = UIButton.Configuration.plain()
            config.image = image
            config.title = title
            config.imagePadding = 8
            config.baseForegroundColor = .secondaryLabel
            config.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: 14, bottom: 0, trailing: 14)
            let button = UIButton(configuration: config, primaryAction: UIAction { _ in pick(id) })
            button.contentHorizontalAlignment = .leading
            button.accessibilityLabel = title
            button.translatesAutoresizingMaskIntoConstraints = false
            // The room left between the two round buttons either side.
            button.widthAnchor.constraint(equalToConstant: max(120, width - 170)).isActive = true
            button.heightAnchor.constraint(equalToConstant: 44).isActive = true
            return UIBarButtonItem(customView: button)
        }
        let button: UIBarButtonItem
        if let menu = item["menu"] as? JSArray {
            button = UIBarButtonItem(title: title, image: image, primaryAction: nil, menu: UIMenu(children: menuElements(menu.compactMap { $0 as? JSObject }, pick: pick)))
        } else {
            button = UIBarButtonItem(title: title, image: image, primaryAction: UIAction(title: title, image: image) { _ in pick(id) }, menu: nil)
        }
        button.accessibilityLabel = title
        button.isSelected = item["pressed"] as? Bool == true
        button.isEnabled = item["disabled"] as? Bool != true
        return button
    }

    /// Tells the page how much of the bottom of the screen the bar covers (home indicator area included).
    private func reportBarHeight() {
        guard let view = bridge?.viewController?.view else { return }
        var height: CGFloat = 0
        if let bar = toolbar, barId != nil, !bar.isHidden {
            height = max(0, view.bounds.maxY - bar.frame.minY)
        }
        if height == lastBarHeight { return }
        lastBarHeight = height
        notifyListeners("barMetrics", data: ["height": Double(height)])
    }

    @objc private func keyboardWillShow(_ note: Notification) {
        keyboardUp = true
        toolbar?.isHidden = true
        reportBarHeight()
    }

    @objc private func keyboardWillHide(_ note: Notification) {
        keyboardUp = false
        toolbar?.isHidden = barId == nil
        reportBarHeight()
    }

    // MARK: Picker sheets (src/nativeSheet.ts): Move to and Label as

    /// A list in a sheet that rests at half height and drags up to full, with a search field, like Mail's Move sheet.
    /// `items` use the menus' shape: an item with `children` makes a section. With `multi`, rows tick on and off and
    /// Done resolves with the ticked ids; otherwise a tap resolves with that row's id. Swiping it away rejects "cancelled".
    @objc func pickSheet(_ call: CAPPluginCall) {
        let title = call.getString("title") ?? ""
        let multi = call.getBool("multi") ?? false
        let items = call.getArray("items", JSObject.self) ?? []
        DispatchQueue.main.async {
            guard let vc = self.bridge?.viewController else {
                call.reject("no_view")
                return
            }
            var sections: [PickerSheet.Section] = []
            var loose: [PickerSheet.Row] = []
            func row(_ o: JSObject) -> PickerSheet.Row? {
                guard let id = o["id"] as? String, let t = o["title"] as? String, !t.isEmpty else { return nil }
                return PickerSheet.Row(id: id, title: t, symbol: o["symbol"] as? String, color: (o["color"] as? String).flatMap(Self.color), checked: o["checked"] as? Bool ?? false, destructive: o["destructive"] as? Bool ?? false)
            }
            for o in items {
                if let children = o["children"] as? [JSObject] {
                    if !loose.isEmpty {
                        sections.append(.init(title: nil, rows: loose))
                        loose = []
                    }
                    let rows = children.compactMap(row)
                    if !rows.isEmpty { sections.append(.init(title: (o["title"] as? String).flatMap { $0.isEmpty ? nil : $0 }, rows: rows)) }
                } else if let r = row(o) {
                    loose.append(r)
                }
            }
            if !loose.isEmpty { sections.append(.init(title: nil, rows: loose)) }
            let picker = PickerSheet(title: title, sections: sections, multi: multi) { picked in
                if let picked = picked {
                    call.resolve(["picked": picked])
                } else {
                    call.reject("cancelled")
                }
            }
            let nav = UINavigationController(rootViewController: picker)
            if let sheet = nav.sheetPresentationController {
                sheet.detents = [.medium(), .large()]
                sheet.prefersGrabberVisible = true
                sheet.prefersScrollingExpandsWhenScrolledToEdge = true
            }
            nav.presentationController?.delegate = picker
            (vc.presentedViewController ?? vc).present(nav, animated: true)
        }
    }

    // MARK: Attachments (src/ui/files.ts): Quick Look and the share sheet

    /// Keeps the open preview's file for Quick Look's data source. Main thread only.
    private var filePreview: FilePreview?

    /// Writes an attachment to a temporary folder of its own and opens it in Quick Look ("preview"), in the share
    /// sheet ("share": Save to Files, AirDrop, other apps), or in the Save dialog ("save", the Mac's Download). `rect` (page coordinates) anchors the share sheet's popover on iPad.
    @objc func openFile(_ call: CAPPluginCall) {
        guard let b64 = call.getString("data"), let data = Data(base64Encoded: b64, options: .ignoreUnknownCharacters) else {
            call.reject("bad_data")
            return
        }
        // Only the last path component, so a name can't leave the folder.
        var name = (call.getString("name") ?? "").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: ":", with: "_")
        if name.isEmpty || name == "." || name == ".." { name = "attachment" }
        let action = call.getString("action") ?? "preview"
        let rect = CGRect(
            x: call.getDouble("x") ?? 0, y: call.getDouble("y") ?? 0,
            width: max(1, call.getDouble("width") ?? 1), height: max(1, call.getDouble("height") ?? 1)
        )
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("attachments", isDirectory: true)
        let dir = folder.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let url = dir.appendingPathComponent(name)
        do {
            // Files shared or previewed earlier aren't needed any more.
            try? FileManager.default.removeItem(at: folder)
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            try data.write(to: url, options: [.atomic, .completeFileProtection])
        } catch {
            call.reject("write_failed")
            return
        }
        DispatchQueue.main.async {
            guard let vc = self.bridge?.viewController, let webView = self.bridge?.webView else {
                call.reject("no_view")
                return
            }
            if action == "save" {
                let picker = UIDocumentPickerViewController(forExporting: [url], asCopy: true)
                vc.present(picker, animated: true)
            } else if action == "share" {
                let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
                if let pop = sheet.popoverPresentationController {
                    pop.sourceView = webView
                    pop.sourceRect = rect.width > 1 || rect.origin != .zero ? rect : CGRect(x: webView.bounds.midX, y: webView.bounds.midY, width: 1, height: 1)
                }
                vc.present(sheet, animated: true)
            } else {
                let preview = FilePreview(url: url)
                self.filePreview = preview
                let ql = QLPreviewController()
                ql.dataSource = preview
                vc.present(ql, animated: true)
            }
            call.resolve()
        }
    }

    // MARK: Dragging attachments out (the Mac app, src/ui/files.ts)

    /// The attachment card under the pointer, in the web view's coordinates (the page's CSS pixels). Main thread only.
    fileprivate struct ArmedFile {
        let id: String
        let rect: CGRect
        let name: String
        let mime: String
    }

    fileprivate var armedFile: ArmedFile?
    /// Drags waiting for the page to send a file's bytes, by the page's id. Main thread only.
    fileprivate var fileDragWaits: [String: (URL?, Bool, Error?) -> Void] = [:]
    private var fileDragInteraction: UIDragInteraction?

    @objc func armFileDrag(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), let r = call.getObject("rect") else {
            call.reject("bad_file")
            return
        }
        let rect = CGRect(x: Self.number(r["x"]), y: Self.number(r["y"]), width: Self.number(r["width"]), height: Self.number(r["height"]))
        let file = ArmedFile(id: id, rect: rect, name: call.getString("name") ?? "", mime: call.getString("mime") ?? "")
        DispatchQueue.main.async {
            self.armedFile = file
            // Added the first time a card is armed; elsewhere WebKit keeps its own drags (text, links, images).
            if self.fileDragInteraction == nil, let webView = self.bridge?.webView {
                let interaction = UIDragInteraction(delegate: self)
                interaction.isEnabled = true
                webView.addInteraction(interaction)
                self.fileDragInteraction = interaction
            }
            call.resolve()
        }
    }

    @objc func disarmFileDrag(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.armedFile = nil
            call.resolve()
        }
    }

    /// The bytes for a drag that started (fileDragData), written to a file of its own for the Finder to copy.
    @objc func provideFileDrag(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else {
            call.reject("bad_file")
            return
        }
        let b64 = call.getString("data") ?? ""
        DispatchQueue.main.async {
            guard let done = self.fileDragWaits.removeValue(forKey: id) else {
                call.resolve()
                return
            }
            let name = self.fileDragNames.removeValue(forKey: id) ?? "attachment"
            guard !b64.isEmpty, let data = Data(base64Encoded: b64, options: .ignoreUnknownCharacters) else {
                done(nil, false, CocoaError(.fileReadUnknown))
                call.resolve()
                return
            }
            let dir = FileManager.default.temporaryDirectory
                .appendingPathComponent("drags", isDirectory: true)
                .appendingPathComponent(UUID().uuidString, isDirectory: true)
            let url = dir.appendingPathComponent(name)
            do {
                try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                try data.write(to: url, options: .atomic)
                // The file is copied by the receiver before this returns.
                done(url, false, nil)
            } catch {
                done(nil, false, error)
            }
            try? FileManager.default.removeItem(at: dir)
            call.resolve()
        }
    }

    /// Safe file names for drags waiting on the page, by id. Main thread only.
    fileprivate var fileDragNames: [String: String] = [:]

    fileprivate static func safeFileName(_ raw: String) -> String {
        let name = raw.replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: ":", with: "_")
        return name.isEmpty || name == "." || name == ".." ? "attachment" : name
    }

    // MARK: Haptics

    /// A tap from the Taptic Engine (src/haptics.ts). iOS skips it by itself when System Haptics is off.
    @objc func haptic(_ call: CAPPluginCall) {
        let kind = call.getString("kind") ?? "light"
        // Macs have nothing to tap with.
        if MailloViewController.onMac {
            call.resolve()
            return
        }
        DispatchQueue.main.async {
            switch kind {
            case "success": UINotificationFeedbackGenerator().notificationOccurred(.success)
            case "warning": UINotificationFeedbackGenerator().notificationOccurred(.warning)
            case "selection": UISelectionFeedbackGenerator().selectionChanged()
            case "medium": UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            case "soft": UIImpactFeedbackGenerator(style: .soft).impactOccurred()
            default: UIImpactFeedbackGenerator(style: .light).impactOccurred()
            }
            call.resolve()
        }
    }

    // MARK: Tokens

    @objc func exchange(_ call: CAPPluginCall) {
        guard let clientId = call.getString("clientId"), let code = call.getString("code"),
              let verifier = call.getString("verifier"), let redirectUri = call.getString("redirectUri") else {
            call.reject("auth_failed")
            return
        }
        post(tokenURL, [
            "client_id": clientId,
            "code": code,
            "code_verifier": verifier,
            "grant_type": "authorization_code",
            "redirect_uri": redirectUri
        ]) { [weak self] status, json in
            guard let self = self else { return }
            guard status == 200, let access = json?["access_token"] as? String else {
                call.reject(status == 0 ? "network" : "auth_failed")
                return
            }
            if let refresh = json?["refresh_token"] as? String { self.keychainSet(refresh) }
            call.resolve(["access_token": access, "expires_in": Self.expiresIn(json)])
        }
    }

    @objc func refresh(_ call: CAPPluginCall) {
        guard let clientId = call.getString("clientId") else {
            call.reject("auth_failed")
            return
        }
        guard let refresh = keychainGet() else {
            call.reject("no_session")
            return
        }
        post(tokenURL, ["client_id": clientId, "refresh_token": refresh, "grant_type": "refresh_token"]) { [weak self] status, json in
            if status == 200, let access = json?["access_token"] as? String {
                call.resolve(["access_token": access, "expires_in": Self.expiresIn(json)])
                return
            }
            // Revoked, expired or for another client: this sign-in is over.
            let error = json?["error"] as? String ?? ""
            if status == 400 || status == 401, ["invalid_grant", "invalid_client", "unauthorized_client"].contains(error) {
                self?.keychainRemove()
                call.reject("ended")
            } else {
                call.reject("network")
            }
        }
    }

    @objc func hasSession(_ call: CAPPluginCall) {
        call.resolve(["value": keychainGet() != nil])
    }

    @objc func signOut(_ call: CAPPluginCall) {
        let refresh = keychainGet()
        keychainRemove()
        // Revoking ends Google's whole grant (every device), so only "sign out everywhere" does it.
        guard let token = refresh, call.getBool("revoke") ?? false else {
            call.resolve()
            return
        }
        post(revokeURL, ["token": token]) { _, _ in call.resolve() }
    }

    private static func expiresIn(_ json: [String: Any]?) -> Int {
        if let n = json?["expires_in"] as? Int { return n }
        if let d = json?["expires_in"] as? Double { return Int(d) }
        return 3600
    }

    /// POSTs a form; status 0 means no answer (offline).
    private func post(_ url: URL, _ form: [String: String], done: @escaping (Int, [String: Any]?) -> Void) {
        var allowed = CharacterSet.alphanumerics
        allowed.insert(charactersIn: "-._~")
        let body = form.map { key, value in
            "\(key.addingPercentEncoding(withAllowedCharacters: allowed) ?? key)=\(value.addingPercentEncoding(withAllowedCharacters: allowed) ?? "")"
        }.joined(separator: "&")
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data(body.utf8)
        request.timeoutInterval = 30
        URLSession.shared.dataTask(with: request) { data, response, _ in
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            let json = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
            done(status, json)
        }.resume()
    }

    // MARK: Keychain

    private var keychainQuery: [String: Any] {
        return [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: (Bundle.main.bundleIdentifier ?? "maillo") + ".google",
            kSecAttrAccount as String: refreshKey
        ]
    }

    private func keychainGet() -> String? {
        var query = keychainQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private func keychainSet(_ value: String) {
        keychainRemove()
        var query = keychainQuery
        query[kSecValueData as String] = Data(value.utf8)
        // Readable once the phone has been unlocked after a restart; never synced or restored to another device.
        query[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(query as CFDictionary, nil)
    }

    private func keychainRemove() {
        SecItemDelete(keychainQuery as CFDictionary)
    }
}

extension MailloNativePlugin: UIDragInteractionDelegate {
    /// Only from the armed attachment card: anywhere else the drag is WebKit's own.
    public func dragInteraction(_ interaction: UIDragInteraction, itemsForBeginning session: any UIDragSession) -> [UIDragItem] {
        guard let file = armedFile, let webView = bridge?.webView, file.rect.contains(session.location(in: webView)) else { return [] }
        let name = Self.safeFileName(file.name)
        let type = UTType(mimeType: file.mime) ?? UTType(filenameExtension: (name as NSString).pathExtension) ?? .data
        let provider = NSItemProvider()
        provider.suggestedName = name
        provider.registerFileRepresentation(forTypeIdentifier: type.identifier, fileOptions: [], visibility: .all) { [weak self] done in
            let progress = Progress(totalUnitCount: 1)
            DispatchQueue.main.async {
                guard let self = self else {
                    done(nil, false, CocoaError(.fileReadUnknown))
                    return
                }
                // A second request for the same drag replaces the first.
                self.fileDragWaits.removeValue(forKey: file.id)?(nil, false, CocoaError(.userCancelled))
                self.fileDragWaits[file.id] = { url, inPlace, error in
                    progress.completedUnitCount = 1
                    done(url, inPlace, error)
                }
                self.fileDragNames[file.id] = name
                self.notifyListeners("fileDragData", data: ["id": file.id])
            }
            return progress
        }
        return [UIDragItem(itemProvider: provider)]
    }
}

extension MailloNativePlugin: UIContextMenuInteractionDelegate {
    /// Only inside the armed conversation: elsewhere WebKit keeps its own menus (links in a message, text).
    public func contextMenuInteraction(_ interaction: UIContextMenuInteraction, configurationForMenuAtLocation location: CGPoint) -> UIContextMenuConfiguration? {
        guard let menu = armedMenu, menu.rect.contains(location) else { return nil }
        shownMenu = menu
        return UIContextMenuConfiguration(identifier: menu.id as NSString, previewProvider: nil) { [weak self] _ in
            UIMenu(children: self?.menuElements(menu.items, menu: menu.id) ?? [])
        }
    }

    public func contextMenuInteraction(_ interaction: UIContextMenuInteraction, configuration: UIContextMenuConfiguration,
                                       highlightPreviewForItemWithIdentifier identifier: any NSCopying) -> UITargetedPreview? {
        return menuPreview()
    }

    public func contextMenuInteraction(_ interaction: UIContextMenuInteraction, configuration: UIContextMenuConfiguration,
                                       dismissalPreviewForItemWithIdentifier identifier: any NSCopying) -> UITargetedPreview? {
        return menuPreview()
    }

    public func contextMenuInteraction(_ interaction: UIContextMenuInteraction, willEndFor configuration: UIContextMenuConfiguration,
                                       animator: (any UIContextMenuInteractionAnimating)?) {
        armedMenu = nil
        animator?.addCompletion { [weak self] in self?.shownMenu = nil }
    }
}

/// A toolbar that says when its size changes (rotation, safe area), so the page can make room for it.
fileprivate class MailloToolbar: UIToolbar {
    var onLayout: (() -> Void)?

    override func layoutSubviews() {
        super.layoutSubviews()
        onLayout?()
    }
}

/// The list of a picker sheet (MailloNativePlugin.pickSheet).
final class PickerSheet: UITableViewController, UISearchResultsUpdating, UIAdaptivePresentationControllerDelegate {
    struct Row {
        let id: String
        let title: String
        let symbol: String?
        let color: UIColor?
        var checked: Bool
        let destructive: Bool
    }

    struct Section {
        let title: String?
        var rows: [Row]
    }

    private var sections: [Section]
    private let multi: Bool
    private var done: (([String]?) -> Void)?
    private var query = ""
    private var ticked: Set<String>

    init(title: String, sections: [Section], multi: Bool, done: @escaping ([String]?) -> Void) {
        self.sections = sections
        self.multi = multi
        self.done = done
        ticked = Set(sections.flatMap { $0.rows }.filter { $0.checked }.map { $0.id })
        super.init(style: .insetGrouped)
        self.title = title
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not used")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        tableView.register(UITableViewCell.self, forCellReuseIdentifier: "row")
        navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .cancel, primaryAction: UIAction { [weak self] _ in self?.finish(nil) })
        if multi {
            navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .done, primaryAction: UIAction { [weak self] _ in
                guard let self = self else { return }
                self.finish(Array(self.ticked))
            })
        }
        let search = UISearchController(searchResultsController: nil)
        search.searchResultsUpdater = self
        search.obscuresBackgroundDuringPresentation = false
        navigationItem.searchController = search
        navigationItem.hidesSearchBarWhenScrolling = false
    }

    /// What's listed: everything, or while searching one section of the rows whose title has the words typed.
    private var shown: [Section] {
        let q = query.trimmingCharacters(in: .whitespaces)
        if q.isEmpty { return sections }
        let rows = sections.flatMap { $0.rows }.filter { $0.title.localizedStandardContains(q) }
        return rows.isEmpty ? [] : [Section(title: nil, rows: rows)]
    }

    private func finish(_ picked: [String]?) {
        let callback = done
        done = nil
        dismiss(animated: true) { callback?(picked) }
    }

    func updateSearchResults(for searchController: UISearchController) {
        query = searchController.searchBar.text ?? ""
        tableView.reloadData()
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        let callback = done
        done = nil
        callback?(nil)
    }

    override func numberOfSections(in tableView: UITableView) -> Int {
        return shown.count
    }

    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        return shown[section].rows.count
    }

    override func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
        return shown[section].title
    }

    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let row = shown[indexPath.section].rows[indexPath.row]
        let cell = tableView.dequeueReusableCell(withIdentifier: "row", for: indexPath)
        var content = cell.defaultContentConfiguration()
        content.text = row.title
        if let symbol = row.symbol {
            content.image = UIImage(systemName: symbol)
            content.imageProperties.tintColor = row.destructive ? .systemRed : row.color ?? .tintColor
        }
        if row.destructive { content.textProperties.color = .systemRed }
        cell.contentConfiguration = content
        cell.accessoryType = multi && ticked.contains(row.id) ? .checkmark : .none
        return cell
    }

    override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        let row = shown[indexPath.section].rows[indexPath.row]
        tableView.deselectRow(at: indexPath, animated: true)
        UISelectionFeedbackGenerator().selectionChanged()
        if multi {
            if ticked.contains(row.id) { ticked.remove(row.id) } else { ticked.insert(row.id) }
            tableView.reloadRows(at: [indexPath], with: .none)
        } else {
            finish([row.id])
        }
    }
}

/// Quick Look's data source: one file.
final class FilePreview: NSObject, QLPreviewControllerDataSource {
    let url: URL

    init(url: URL) {
        self.url = url
    }

    func numberOfPreviewItems(in controller: QLPreviewController) -> Int {
        return 1
    }

    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
        return url as NSURL
    }
}
