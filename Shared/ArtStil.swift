import SwiftUI

/// Farbe und Symbol je Art der Änderung. Eine Farbe bedeutet überall dasselbe.
struct ArtStil {
    let farbe: Color
    let symbol: String
    let kurz: String

    init(_ art: String) {
        let a = art.lowercased()
        if a.contains("entfall") {
            self.init(.red, "xmark.circle.fill", "Entfall")
        } else if a.contains("raum") {
            self.init(.blue, "door.left.hand.open", "Raum")
        } else if a.contains("klausur") {
            self.init(.purple, "pencil.line", "Klausur")
        } else if a.contains("betreuung") {
            self.init(.teal, "person.fill.checkmark", "Betreuung")
        } else if a.contains("verlegung") || a.contains("tausch") {
            self.init(.indigo, "calendar.badge.clock", "Verlegt")
        } else if a.contains("vertretung") || a.contains("statt") || a.contains("vtr") {
            self.init(.orange, "arrow.triangle.swap", "Vertretung")
        } else {
            self.init(.gray, "info.circle.fill", art.isEmpty ? "Info" : art)
        }
    }

    private init(_ f: Color, _ s: String, _ k: String) {
        farbe = f; symbol = s; kurz = k
    }
}

extension Eintrag {
    var stil: ArtStil { ArtStil(art) }

    /// "4." oder "2.–3."
    var stundeText: String {
        if let v = von, let b = bis, b != v { return "\(v)–\(b)" }
        if let v = von { return "\(v)" }
        return stunde
    }

    /// Ein Satz für Widget und Bedienungshilfen: "4. Stunde: E statt De, Raum A 204, Kro"
    var zusammenfassung: String {
        var teile: [String] = []
        if entfall {
            teile.append("\(fachAlt ?? fach ?? "Unterricht") entfällt")
        } else if let n = fach, let a = fachAlt {
            teile.append("\(n) statt \(a)")
        } else if let n = fach ?? fachAlt {
            teile.append("\(n) · \(art)")
        } else {
            teile.append(art)
        }
        if let r = raum { teile.append(raumAlt != nil ? "Raum \(r) (neu)" : "Raum \(r)") }
        if let l = lehrer { teile.append(l) }
        return "\(stundeText). Std: " + teile.joined(separator: ", ")
    }
}
