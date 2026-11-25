import SafariServices

// Safari hides a local file tab from extensions. The popup asks here; this code asks Safari, through Apple Events,
// for the front document's address and source, and passes the source on only for a local file.
class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {

    static let readScript = "tell application \"Safari\" to tell front document to return {URL, source}"
    static let urlScript = "tell application \"Safari\" to return URL of front document"

    func beginRequest(with context: NSExtensionContext) {
        let item = context.inputItems.first as? NSExtensionItem
        let message = item?.userInfo?[SFExtensionMessageKey] as? [String: Any]
        // NSAppleScript is documented for the main thread only; requests may arrive on another one.
        DispatchQueue.main.async {
            let reply: [String: Any] = message?["op"] as? String == "read" ? self.read() : ["state": self.permissionState()]
            let response = NSExtensionItem()
            response.userInfo = [SFExtensionMessageKey: reply]
            context.completeRequest(returningItems: [response], completionHandler: nil)
        }
    }

    func permissionState() -> String {
        let safari = NSAppleEventDescriptor(bundleIdentifier: "com.apple.Safari")
        switch AEDeterminePermissionToAutomateTarget(safari.aeDesc, typeWildCard, typeWildCard, false) {
        case noErr: return "allowed"
        case -1743: return "denied"
        case -1744: return "undetermined"
        case -600: return "safari-not-running"
        case let status: return "unknown \(status)"
        }
    }

    func read() -> [String: Any] {
        var error: NSDictionary?
        if let result = NSAppleScript(source: Self.readScript)?.executeAndReturnError(&error), result.numberOfItems == 2,
           let url = result.atIndex(1)?.stringValue {
            guard url.hasPrefix("file:") else { return ["url": url, "refused": "not-local"] }
            return ["url": url, "source": result.atIndex(2)?.stringValue ?? ""]
        }
        if (error?[NSAppleScript.errorNumber] as? Int) == -1743 { return ["error": "denied"] }
        // A PDF tab has no source; its address alone lets the popup say that PDFs are not read yet.
        var urlError: NSDictionary?
        if let url = NSAppleScript(source: Self.urlScript)?.executeAndReturnError(&urlError).stringValue {
            return ["url": url, "refused": "no-source"]
        }
        return ["error": "\(error?[NSAppleScript.errorNumber] ?? "?") \(error?[NSAppleScript.errorMessage] ?? "")"]
    }

}
