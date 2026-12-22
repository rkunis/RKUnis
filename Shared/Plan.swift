import Foundation

// Datenmodell von plan.json (erzeugt vom Parser in parser/src/index.mjs).

struct Plan: Codable, Hashable {
    var version: Int
    var quelle: String?
    var tage: [Tag]
    var aktualisiert: String?
}

struct Tag: Codable, Hashable, Identifiable {
    var datum: String            // "2026-12-21"
    var wochentag: String?
    var stand: String?           // "2026-12-18T13:11" (Zeit aus Untis)
    var betroffen: [String]
    var postId: Int
    var postTitel: String?
    var postUrl: String?
    var bildUrl: String?
    var veroeffentlicht: String?
    var eintraege: [Eintrag]

    var id: String { datum }
}

struct Eintrag: Codable, Hashable {
    /// "Post-Zeile", bleibt gleich, solange das Bild gleich gelesen wird (für Korrekturen).
    var id: String?
    /// Vom Admin geprüft oder korrigiert.
    var korrigiert: Bool?
    var klassen: [String]
    var gruppe: String?
    var weitereKlassen: Bool
    var klasseRaw: String
    var stunde: String
    var von: Int?
    var bis: Int?
    var fach: String?
    var fachAlt: String?
    var raum: String?
    var raumAlt: String?
    var art: String
    var lehrer: String?
    var lehrerAlt: String?
    var text: String?
    var entfall: Bool
}

// MARK: - Datum

enum Berlin {
    static let zone = TimeZone(identifier: "Europe/Berlin")!

    /// "2026-12-21v" vor 15 Uhr, "2026-12-21n" danach. Wechselt genau dann, wenn sich der
    /// Standard-Tag ändern kann; eine Tag-Wahl von Hand gilt nur innerhalb einer Phase.
    static func phase(_ now: Date = .now) -> String {
        heute(now) + (calendar.component(.hour, from: now) >= 15 ? "n" : "v")
    }

    static let calendar: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = zone
        c.locale = Locale(identifier: "de_DE")
        return c
    }()

    private static let isoTag: DateFormatter = {
        let f = DateFormatter()
        f.calendar = calendar
        f.timeZone = zone
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    private static let isoZeit: DateFormatter = {
        let f = DateFormatter()
        f.calendar = calendar
        f.timeZone = zone
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd'T'HH:mm"
        return f
    }()

    static func tag(_ s: String) -> Date? { isoTag.date(from: s) }
    static func zeit(_ s: String) -> Date? { isoZeit.date(from: s) }
    static func heute(_ now: Date = .now) -> String { isoTag.string(from: now) }
}

extension Tag {
    var date: Date? { Berlin.tag(datum) }
    var standDate: Date? { stand.flatMap(Berlin.zeit) }

    /// "Heute", "Morgen" oder der Wochentag.
    func relativName(now: Date = .now) -> String {
        guard let d = date else { return wochentag ?? datum }
        let cal = Berlin.calendar
        if cal.isDate(d, inSameDayAs: now) { return "Heute" }
        if let m = cal.date(byAdding: .day, value: 1, to: now), cal.isDate(d, inSameDayAs: m) { return "Morgen" }
        if let g = cal.date(byAdding: .day, value: -1, to: now), cal.isDate(d, inSameDayAs: g) { return "Gestern" }
        return wochentag ?? d.formatted(.dateTime.weekday(.wide).locale(Locale(identifier: "de_DE")))
    }

    /// "Mo, 21.12."
    var kurzDatum: String {
        guard let d = date else { return datum }
        return d.formatted(.dateTime.weekday(.abbreviated).day().month(.twoDigits).locale(Locale(identifier: "de_DE")))
    }

    /// "Stand 18.12. 13:11"
    var standText: String? {
        guard let s = standDate else { return nil }
        let f = s.formatted(.dateTime.day().month(.twoDigits).hour().minute().locale(Locale(identifier: "de_DE")))
        return "Stand \(f)"
    }
}

extension Plan {
    /// Welcher Tag zuerst gezeigt wird: heute bis 15 Uhr, danach der nächste Schultag.
    func standardTag(now: Date = .now) -> Tag? {
        let heute = Berlin.heute(now)
        let kommend = tage.filter { $0.datum >= heute }
        let stunde = Berlin.calendar.component(.hour, from: now)
        if let erster = kommend.first, erster.datum == heute, stunde >= 15, kommend.count > 1 {
            return kommend[1]
        }
        return kommend.first ?? tage.last
    }

    /// Alle Klassen, die im Plan vorkommen, sortiert (7a … 10d, 11, 12, WK1).
    var klassen: [String] {
        var s = Set<String>()
        for t in tage {
            s.formUnion(t.betroffen)
            for e in t.eintraege { s.formUnion(e.klassen) }
        }
        return Klassen.sortiert(Array(s).filter(Klassen.gueltig))
    }

    /// Kurskürzel der Oberstufe aus dem Plan (für die Auswahl).
    func kurse(stufe: String) -> [String] {
        var s = Set<String>()
        for t in tage {
            for e in t.eintraege where e.klassen.contains(stufe) {
                for f in [e.fach, e.fachAlt].compactMap({ $0 }) {
                    for k in f.split(separator: " ") { s.insert(String(k)) }
                }
            }
        }
        return s.sorted { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending }
    }
}

enum Klassen {
    /// Fallback, falls der Plan gerade wenige Klassen enthält.
    static let bekannt: [String] = {
        var k: [String] = []
        for stufe in 7...10 { for b in ["a", "b", "c", "d", "e"] { k.append("\(stufe)\(b)") } }
        return k + ["11", "12", "WK1"]
    }()

    /// Willkommensklassen (WK1) haben keinen Jahrgang und stehen hinter der Oberstufe.
    static let wkStufe = 99
    static func stufe(_ k: String) -> Int { k.hasPrefix("WK") ? wkStufe : Int(k.prefix { $0.isNumber }) ?? 0 }
    /// Nur echte Klassen (7a–10e, 11, 12, WK1); "1" oder "05" sind Lesefehler.
    static func gueltig(_ k: String) -> Bool {
        k.range(of: "^(([7-9]|10)[a-e]|11|12|WK[0-9])$", options: .regularExpression) != nil
    }
    static func istOberstufe(_ k: String) -> Bool { (11...12).contains(stufe(k)) }

    static func sortiert(_ k: [String]) -> [String] {
        k.sorted { a, b in
            let sa = stufe(a), sb = stufe(b)
            return sa != sb ? sa < sb : a < b
        }
    }
}
