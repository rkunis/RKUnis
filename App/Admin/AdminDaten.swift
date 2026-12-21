import Foundation

/// pruefung.json (vom Parser): unsichere Felder und Zeilenpositionen im Originalbild.
struct Pruefung: Codable {
    var tage: [PruefTag]
}

struct PruefTag: Codable {
    var datum: String
    var postId: Int
    var bildUrl: String?
    var bildBreite: Int?
    /// Eintrags-ID -> [y0, y1] im Originalbild
    var zeilen: [String: [Int]]
    /// Eintrags-ID -> unsichere Felder ("lehrer", "raumAlt", …)
    var offen: [String: [String]]
}

/// korrekturen.json (von der App geschrieben, vom Parser angewendet).
struct Korrekturen: Codable {
    var eintraege: [String: Korrektur] = [:]
    /// Gelernte Ersetzungen für alle kommenden Pläne, z. B. "Mgu" -> "Ngu".
    var lehrer: [String: String] = [:]
    var fach: [String: String] = [:]
    /// Bestätigte Kürzel, die selten vorkommen.
    var bekannt = Bekannt()

    struct Bekannt: Codable {
        var lehrer: [String] = []
        var fach: [String] = []

        init() {}
        init(from d: Decoder) throws {
            let c = try d.container(keyedBy: CodingKeys.self)
            lehrer = try c.decodeIfPresent([String].self, forKey: .lehrer) ?? []
            fach = try c.decodeIfPresent([String].self, forKey: .fach) ?? []
        }
    }

    init() {}
    init(from d: Decoder) throws {
        let c = try d.container(keyedBy: CodingKeys.self)
        eintraege = try c.decodeIfPresent([String: Korrektur].self, forKey: .eintraege) ?? [:]
        lehrer = try c.decodeIfPresent([String: String].self, forKey: .lehrer) ?? [:]
        fach = try c.decodeIfPresent([String: String].self, forKey: .fach) ?? [:]
        bekannt = try c.decodeIfPresent(Bekannt.self, forKey: .bekannt) ?? Bekannt()
    }

    /// Alte Einträge (Posts, die nicht mehr im Plan sind) fliegen raus, damit die Datei klein bleibt.
    mutating func aufraeumen(behalte postIds: Set<Int>) {
        eintraege = eintraege.filter { id, _ in
            guard let p = id.split(separator: "-").first.flatMap({ Int($0) }) else { return false }
            return postIds.contains(p)
        }
    }
}

struct Korrektur: Codable, Hashable {
    /// Zum Wiederfinden, falls das Bild neu gelesen wird und die Zeilennummer sich verschiebt.
    var vorher: Vorher
    /// Feld -> neuer Wert ("" = leer). Leer = „stimmt so“.
    var werte: [String: String]
    var zeit: String

    struct Vorher: Codable, Hashable {
        var klasse: String
        var stunde: String
    }
}

/// Eine Korrektur, die noch nicht an alle gesendet wurde.
struct Ausstehend: Codable, Hashable, Identifiable {
    var id: String
    var datum: String
    var titel: String
    var korrektur: Korrektur
    var lehrer: [String: String] = [:]
    var fach: [String: String] = [:]
    var bekanntLehrer: [String] = []
    var bekanntFach: [String] = []
}

/// Die Felder eines Eintrags, die man korrigieren kann.
enum Feld: String, CaseIterable, Identifiable {
    case klasse, stunde, fachAlt, fach, raumAlt, raum, art, lehrerAlt, lehrer, text

    var id: String { rawValue }

    var name: String {
        switch self {
        case .klasse: "Klasse"
        case .stunde: "Stunde"
        case .fachAlt: "Fach (durchgestrichen)"
        case .fach: "Fach"
        case .raumAlt: "Raum (durchgestrichen)"
        case .raum: "Raum"
        case .art: "Art"
        case .lehrerAlt: "Lehrer (durchgestrichen)"
        case .lehrer: "Lehrer"
        case .text: "Text"
        }
    }

    var beispiel: String {
        switch self {
        case .klasse: "11 oder 7a (F/T)"
        case .stunde: "3 oder 3-4"
        case .fachAlt, .fach: "De, ma, PW"
        case .raumAlt, .raum: "A 204"
        case .art: "Vertretung"
        case .lehrerAlt, .lehrer: "Kro"
        case .text: ""
        }
    }

    func wert(in e: Eintrag) -> String {
        switch self {
        case .klasse: e.klasseRaw
        case .stunde: e.stunde
        case .fachAlt: e.fachAlt ?? ""
        case .fach: e.fach ?? ""
        case .raumAlt: e.raumAlt ?? ""
        case .raum: e.raum ?? ""
        case .art: e.art
        case .lehrerAlt: e.lehrerAlt ?? ""
        case .lehrer: e.lehrer ?? ""
        case .text: e.text ?? ""
        }
    }

    var istLehrer: Bool { self == .lehrer || self == .lehrerAlt }
    var istFach: Bool { self == .fach || self == .fachAlt }
}
