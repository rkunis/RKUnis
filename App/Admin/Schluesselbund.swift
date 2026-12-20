import Foundation
import Security

/// Der GitHub-Token des Admins liegt nur im Schlüsselbund dieses iPhones, nie in der App selbst.
enum Schluesselbund {
    private static let dienst = "app.rkunis.admin"
    private static let konto = "github-token"

    private static var basis: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: dienst,
         kSecAttrAccount as String: konto]
    }

    static func lesen() -> String? {
        var q = basis
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess,
              let d = out as? Data, let s = String(data: d, encoding: .utf8), !s.isEmpty else { return nil }
        return s
    }

    @discardableResult
    static func speichern(_ token: String) -> Bool {
        loeschen()
        var q = basis
        q[kSecValueData as String] = Data(token.utf8)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
    }

    static func loeschen() {
        SecItemDelete(basis as CFDictionary)
    }
}
