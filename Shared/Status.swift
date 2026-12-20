import Foundation

/// status.json im Daten-Branch, gesetzt in der Admin-Ansicht der App.
/// Gilt für Website und App.
struct PlanStatus: Codable, Hashable {
    /// Website und App zeigen statt des Plans eine Wartungsseite (außer für den Admin).
    var wartung: Bool?
    var wartungText: String?
    /// Kurzer Hinweis über dem Plan, z. B. „Plan für morgen kommt später“.
    var hinweis: String?
    /// Der Parser holt keine neuen Posts (Korrekturen werden weiter eingespielt).
    var pause: Bool?
    /// Sprachstunden aus Nachbarklassen desselben Jahrgangs zeigen (nil = an).
    var sprachgruppen: Bool?
    /// Wann der Admin gespeichert hat (ISO 8601). Bei mehreren Quellen gewinnt der neueste Stand.
    var geaendert: String?

    var istWartung: Bool { wartung == true }
    var nachbarSprachen: Bool { sprachgruppen != false }
    var hinweisText: String? {
        let h = hinweis?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return h.isEmpty ? nil : h
    }
}
