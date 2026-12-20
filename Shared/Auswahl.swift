import Foundation

/// Die Klasse (und bei 11/12 die Kurse), die der Schüler gewählt hat.
struct Auswahl: Codable, Hashable {
    var klasse: String?
    var kurse: [String] = []

    var istOberstufe: Bool { klasse.map(Klassen.istOberstufe) ?? false }

    /// Kurzer Titel: "7a" oder "12 · 4 Kurse"
    var titel: String {
        guard let k = klasse else { return "Keine Klasse" }
        if istOberstufe, !kurse.isEmpty { return "\(k) · \(kurse.count) Kurse" }
        return k
    }
}

/// Speicher für die Auswahl. Nutzt die App Group, wenn die Signatur sie erlaubt,
/// damit das Widget dieselbe Klasse sieht. Sonst stellt man die Klasse im Widget selbst ein.
enum AuswahlSpeicher {
    static let appGroup = "group.app.rkunis"
    private static let key = "auswahl.v1"

    static var defaults: UserDefaults { UserDefaults(suiteName: appGroup) ?? .standard }

    static func laden() -> Auswahl {
        for d in [defaults, UserDefaults.standard] {
            if let data = d.data(forKey: key), let a = try? JSONDecoder().decode(Auswahl.self, from: data) {
                return a
            }
        }
        return Auswahl()
    }

    static func speichern(_ a: Auswahl) {
        guard let data = try? JSONEncoder().encode(a) else { return }
        defaults.set(data, forKey: key)
        UserDefaults.standard.set(data, forKey: key)
    }
}

// MARK: - Filter

enum Filter {
    /// Einträge, die sicher die eigene Klasse betreffen.
    static func meine(_ tag: Tag, _ a: Auswahl) -> [Eintrag] {
        guard let k = a.klasse else { return [] }
        let liste = tag.eintraege.filter { $0.klassen.contains(k) }
        guard a.istOberstufe, !a.kurse.isEmpty else { return sortiert(liste) }
        return sortiert(liste.filter { e in
            let codes = [e.fach, e.fachAlt].compactMap { $0 }.flatMap { $0.split(separator: " ").map(String.init) }
            return codes.contains { a.kurse.contains($0) }
        })
    }

    /// Klassenübergreifende Einträge derselben Stufe ("9a (F/T), …"), bei denen im Bild
    /// nicht alle Klassen zu sehen sind. Die könnten die eigene Klasse auch betreffen.
    static func vielleicht(_ tag: Tag, _ a: Auswahl) -> [Eintrag] {
        guard let k = a.klasse, !a.istOberstufe else { return [] }
        let stufe = Klassen.stufe(k)
        return sortiert(tag.eintraege.filter { e in
            e.weitereKlassen && !e.klassen.contains(k) && e.klassen.contains { Klassen.stufe($0) == stufe }
        })
    }

    static func sortiert(_ l: [Eintrag]) -> [Eintrag] {
        l.enumerated().sorted { x, y in
            let a = x.element.von ?? 99, b = y.element.von ?? 99
            return a != b ? a < b : x.offset < y.offset
        }.map(\.element)
    }
}
