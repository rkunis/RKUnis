import Foundation

/// Die Klasse (und bei 11/12 die Kurse), die der Schüler gewählt hat.
struct Auswahl: Codable, Hashable {
    var klasse: String?
    var kurse: [String] = []
    /// 2. Fremdsprache (7–10): "F", "S" oder "T". "" = alles zeigen, nil = noch nicht gefragt.
    var sprache: String?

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

// MARK: - 2. Fremdsprache (7–10)

/// In 7–10 ist jede Klasse in Gruppen der 2. Fremdsprache geteilt: "7a (F/T)" = Französisch oder
/// Türkisch, "7b (S)" = ganze Klasse Spanisch. Die Gruppen einer Sprache sind meist jahrgangsweise
/// gemischt (Türkisch 10a und 10b haben zusammen Unterricht).
enum Sprachen {
    static let namen = ["F": "Französisch", "S": "Spanisch", "T": "Türkisch"]

    static func name(_ s: String) -> String { namen[s] ?? s }

    /// Die Sprache, um die es in einem Eintrag geht (nach dem ursprünglichen Fach), sonst nil.
    static func von(_ e: Eintrag) -> String? {
        if let alt = e.fachAlt { return namen[alt] != nil ? alt : nil }
        if let neu = e.fach, namen[neu] != nil { return neu }
        return nil
    }

    /// Sprachen einer Klasse, z. B. ["F", "T"]. Leer, wenn unbekannt.
    static func vonKlasse(_ k: String, plan: Plan?) -> [String] {
        if let s = plan?.sprachen?[k] { return s }
        for t in plan?.tage ?? [] {
            for e in t.eintraege where e.klassen == [k] {
                if let g = e.gruppe {
                    let s = g.split(separator: "/").map(String.init).filter { namen[$0] != nil }
                    if !s.isEmpty { return s }
                }
            }
        }
        return []
    }

    /// Ist die Klasse in Sprachgruppen geteilt (mehr als eine Sprache)?
    static func geteilt(_ k: String, plan: Plan?, gruppe: String? = nil) -> Bool {
        let s = vonKlasse(k, plan: plan)
        if !s.isEmpty { return s.count > 1 }
        return gruppe?.contains("/") == true
    }
}

// MARK: - Filter

enum Filter {
    /// Einträge, die die eigene Klasse betreffen. In 7–10 mit gewählter Sprache: Stunden der anderen
    /// Sprache weg, dazu Stunden der eigenen Sprache aus geteilten Nachbarklassen des Jahrgangs.
    static func meine(_ tag: Tag, _ a: Auswahl, plan: Plan? = nil, nachbarn: Bool = true) -> [Eintrag] {
        guard let k = a.klasse else { return [] }
        var liste = tag.eintraege.filter { $0.klassen.contains(k) }
        if a.istOberstufe {
            guard !a.kurse.isEmpty else { return sortiert(liste) }
            return sortiert(liste.filter { e in
                let codes = [e.fach, e.fachAlt].compactMap { $0 }.flatMap { $0.split(separator: " ").map(String.init) }
                return codes.contains { a.kurse.contains($0) }
            })
        }
        guard let s = a.sprache, !s.isEmpty else { return sortiert(liste) }
        liste = liste.filter { e in Sprachen.von(e).map { $0 == s } ?? true }
        if nachbarn {
            let stufe = Klassen.stufe(k)
            var gesehen = Set<String>()
            for e in tag.eintraege where !e.klassen.contains(k) && Sprachen.von(e) == s {
                guard let n = e.klassen.first(where: { Klassen.stufe($0) == stufe }),
                      Sprachen.geteilt(n, plan: plan, gruppe: e.gruppe) else { continue }
                // dieselbe Stunde steht schon bei der eigenen Klasse oder bei einer anderen Nachbarklasse
                let schluessel = "\(e.stunde)|\(e.fachAlt ?? "")|\(e.fach ?? "")|\(e.art)"
                if liste.contains(where: { $0.stunde == e.stunde && Sprachen.von($0) == s }) { continue }
                if gesehen.insert(schluessel).inserted { liste.append(e) }
            }
        }
        return sortiert(liste)
    }

    /// Kommt der Eintrag aus einer Nachbarklasse (Sprachgruppe)? Dann "aus 10a · Türkisch-Gruppe".
    static func herkunft(_ e: Eintrag, _ a: Auswahl) -> String? {
        guard let k = a.klasse, !e.klassen.contains(k), let s = Sprachen.von(e) else { return nil }
        return "aus \(e.klassen.joined(separator: ", ")) · \(Sprachen.name(s))-Gruppe"
    }

    /// Klassenübergreifende Einträge derselben Stufe ("9a (F/T), …"), bei denen im Bild
    /// nicht alle Klassen zu sehen sind. Die könnten die eigene Klasse auch betreffen.
    static func vielleicht(_ tag: Tag, _ a: Auswahl, ohne meine: [Eintrag] = []) -> [Eintrag] {
        guard let k = a.klasse, !a.istOberstufe else { return [] }
        let stufe = Klassen.stufe(k)
        let s = a.sprache ?? ""
        return sortiert(tag.eintraege.filter { e in
            e.weitereKlassen && !e.klassen.contains(k) && e.klassen.contains { Klassen.stufe($0) == stufe }
                && !meine.contains(e)
                && (s.isEmpty || Sprachen.von(e).map { $0 == s } ?? true)
        })
    }

    static func sortiert(_ l: [Eintrag]) -> [Eintrag] {
        l.enumerated().sorted { x, y in
            let a = x.element.von ?? 99, b = y.element.von ?? 99
            return a != b ? a < b : x.offset < y.offset
        }.map(\.element)
    }
}
