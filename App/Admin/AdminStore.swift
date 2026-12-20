import SwiftUI
import UIKit

/// Admin-Modus: nur aktiv, wenn ein GitHub-Token im Schlüsselbund liegt.
@MainActor
@Observable
final class AdminStore {
    private(set) var token: String? = Schluesselbund.lesen()
    var aktiv: Bool { token != nil }

    var pruefung: Pruefung?
    var status = PlanStatus()
    var laeufe: [GitHub.Lauf] = []
    var laedt = false
    var sendet = false
    var fehler: String?
    var meldung: String?

    /// Korrekturen, die noch nicht gesendet wurden. Bleiben gespeichert, falls die App geschlossen wird.
    private(set) var ausstehend: [Ausstehend] = AdminStore.ladeAusstehend()

    private func setzeAusstehend(_ a: [Ausstehend]) {
        ausstehend = a
        AdminStore.speichereAusstehend(a)
    }

    private var bilder: [String: UIImage] = [:]
    private var github: GitHub? { token.map(GitHub.init) }

    // MARK: Zugang

    func anmelden(_ t: String) async throws {
        let t = t.trimmingCharacters(in: .whitespacesAndNewlines)
        try await GitHub(token: t).pruefen()
        Schluesselbund.speichern(t)
        token = t
        await laden()
    }

    func abmelden() {
        Schluesselbund.loeschen()
        token = nil
        pruefung = nil
        laeufe = []
    }

    // MARK: Laden

    func laden() async {
        guard let gh = github, !laedt else { return }
        laedt = true
        defer { laedt = false }
        do {
            async let p = gh.datei("pruefung.json")
            async let s = gh.datei("status.json")
            async let l = gh.laeufe()
            if let d = try await p { pruefung = try JSONDecoder().decode(Pruefung.self, from: d.inhalt) }
            if let d = try await s { status = (try? JSONDecoder().decode(PlanStatus.self, from: d.inhalt)) ?? PlanStatus() }
            laeufe = try await l
            fehler = nil
        } catch {
            fehler = error.localizedDescription
        }
    }

    // MARK: Prüfen

    struct Offen: Identifiable, Hashable {
        var tag: Tag
        var eintrag: Eintrag
        var felder: [String]
        var id: String { eintrag.id ?? "" }
    }

    /// Unsichere Einträge ab heute, die noch nicht (lokal) korrigiert sind.
    func offen(in plan: Plan?) -> [Offen] {
        guard let plan, let pruefung else { return [] }
        let heute = Berlin.heute()
        let erledigt = Set(ausstehend.map(\.id))
        var liste: [Offen] = []
        for t in plan.tage where t.datum >= heute {
            guard let pt = pruefung.tage.first(where: { $0.datum == t.datum && $0.postId == t.postId }) else { continue }
            for e in t.eintraege {
                guard let id = e.id, let f = pt.offen[id], !f.isEmpty, !erledigt.contains(id), e.korrigiert != true else { continue }
                liste.append(Offen(tag: t, eintrag: e, felder: f))
            }
        }
        return liste
    }

    func unsicher(_ e: Eintrag, in t: Tag) -> [String] {
        guard let id = e.id else { return [] }
        return pruefung?.tage.first { $0.datum == t.datum }?.offen[id] ?? []
    }

    /// Ausschnitt der Zeile aus dem Originalbild (mit etwas Rand darüber und darunter).
    func ausschnitt(_ e: Eintrag, in t: Tag) async -> UIImage? {
        guard let id = e.id, let url = t.bildUrl,
              let pt = pruefung?.tage.first(where: { $0.datum == t.datum }),
              let y = pt.zeilen[id], y.count == 2 else { return nil }
        let bild: UIImage
        if let b = bilder[url] {
            bild = b
        } else {
            guard let u = URL(string: url),
                  let antwort = try? await URLSession.shared.data(from: u),
                  let b = UIImage(data: antwort.0) else { return nil }
            bilder[url] = b
            bild = b
        }
        guard let cg = bild.cgImage else { return nil }
        let f = CGFloat(cg.width) / CGFloat(pt.bildBreite ?? cg.width)
        let h = CGFloat(y[1] - y[0]) * f
        let rect = CGRect(x: 0, y: CGFloat(y[0]) * f - h * 0.6, width: CGFloat(cg.width), height: h * 2.2)
            .integral
            .intersection(CGRect(x: 0, y: 0, width: cg.width, height: cg.height))
        guard let c = cg.cropping(to: rect) else { return nil }
        return UIImage(cgImage: c)
    }

    /// Korrektur vormerken. `merken`: unsichere Kürzel für alle kommenden Pläne lernen.
    func vormerken(tag t: Tag, eintrag e: Eintrag, neu: [Feld: String], merken: Bool) {
        guard let id = e.id else { return }
        let markiert = Set(unsicher(e, in: t))
        var werte: [String: String] = [:]
        var a = Ausstehend(
            id: id, datum: t.datum,
            titel: "\(e.klasseRaw) · \(e.stunde). Std.",
            korrektur: Korrektur(vorher: .init(klasse: e.klasseRaw, stunde: e.stunde), werte: [:],
                                 zeit: ISO8601DateFormatter().string(from: .now))
        )
        for f in Feld.allCases {
            let alt = f.wert(in: e)
            let n = (neu[f] ?? alt).trimmingCharacters(in: .whitespaces)
            if n != alt { werte[f.rawValue] = n }
            guard merken, markiert.contains(f.rawValue) || n != alt, !n.isEmpty else { continue }
            let einzeln = !alt.isEmpty && !alt.contains(" ") && !n.contains(" ")
            if f.istLehrer {
                // nur Kürzel ersetzen, die der Parser selbst als unsicher markiert hat
                if einzeln, n != alt, markiert.contains(f.rawValue) { a.lehrer[alt] = n }
                a.bekanntLehrer += n.split(separator: " ").map(String.init).filter { $0.range(of: "^[A-ZÄÖÜ][a-zäöüß]{2}$", options: .regularExpression) != nil }
            } else if f.istFach {
                if einzeln, n != alt, markiert.contains(f.rawValue) { a.fach[alt] = n }
                a.bekanntFach += n.split(separator: " ").map(String.init)
            }
        }
        a.korrektur.werte = werte
        setzeAusstehend(ausstehend.filter { $0.id != id } + [a])
    }

    func verwerfen(_ id: String) {
        setzeAusstehend(ausstehend.filter { $0.id != id })
    }

    /// Alle vorgemerkten Korrekturen in einem Rutsch hochladen. Danach baut GitHub den Plan neu.
    func senden(plan: Plan?) async {
        guard let gh = github, !ausstehend.isEmpty, !sendet else { return }
        sendet = true
        defer { sendet = false }
        let liste = ausstehend
        do {
            for versuch in 0..<3 {
                let alt = try await gh.datei("korrekturen.json")
                var k = alt.flatMap { try? JSONDecoder().decode(Korrekturen.self, from: $0.inhalt) } ?? Korrekturen()
                for a in liste {
                    k.eintraege[a.id] = a.korrektur
                    k.lehrer.merge(a.lehrer) { _, n in n }
                    k.fach.merge(a.fach) { _, n in n }
                    k.bekannt.lehrer = Array(Set(k.bekannt.lehrer + a.bekanntLehrer)).sorted()
                    k.bekannt.fach = Array(Set(k.bekannt.fach + a.bekanntFach)).sorted()
                }
                if let plan { k.aufraeumen(behalte: Set(plan.tage.map(\.postId)).union(liste.compactMap { Int($0.id.split(separator: "-")[0]) })) }
                let enc = JSONEncoder()
                enc.outputFormatting = [.prettyPrinted, .sortedKeys]
                do {
                    try await gh.schreiben("korrekturen.json", inhalt: try enc.encode(k), sha: alt?.sha,
                                           nachricht: "Korrektur: \(liste.count == 1 ? liste[0].titel : "\(liste.count) Einträge")")
                    break
                } catch GitHub.Fehler.konflikt where versuch < 2 {
                    continue
                }
            }
            let ids = Set(liste.map(\.id))
            setzeAusstehend(ausstehend.filter { !ids.contains($0.id) })
            // Plan sofort neu bauen (ein Push auf "data" startet keinen Workflow).
            try await gh.starteLauf()
            meldung = "Gesendet. In 2–3 Minuten sehen alle den korrigierten Plan."
            fehler = nil
            try? await Task.sleep(for: .seconds(2))
            laeufe = (try? await gh.laeufe()) ?? laeufe
        } catch {
            fehler = error.localizedDescription
        }
    }

    // MARK: Website und App

    func statusSpeichern(_ neu: PlanStatus) async {
        guard let gh = github, !sendet else { return }
        sendet = true
        defer { sendet = false }
        do {
            let enc = JSONEncoder()
            enc.outputFormatting = [.prettyPrinted, .sortedKeys]
            var sauber = neu
            if sauber.hinweisText == nil { sauber.hinweis = nil }
            if sauber.wartung != true { sauber.wartung = nil }
            if sauber.pause != true { sauber.pause = nil }
            if sauber.wartungText?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty != false { sauber.wartungText = nil }
            sauber.geaendert = ISO8601DateFormatter().string(from: .now)
            let alt = try await gh.datei("status.json")
            try await gh.schreiben("status.json", inhalt: try enc.encode(sauber), sha: alt?.sha,
                                   nachricht: sauber.istWartung ? "Wartung an" : "Status geändert")
            status = sauber
            // Website mit dem neuen Status veröffentlichen (plan.yml erkennt die Änderung).
            try await gh.starteLauf()
            meldung = "Gespeichert. Website und App übernehmen es in etwa 2 Minuten."
            fehler = nil
        } catch {
            fehler = error.localizedDescription
        }
    }

    func neuEinlesen() async {
        guard let gh = github else { return }
        do {
            try await gh.starteLauf()
            meldung = "Gestartet. GitHub sucht jetzt nach einem neuen Plan."
            fehler = nil
            try? await Task.sleep(for: .seconds(3))
            laeufe = (try? await gh.laeufe()) ?? laeufe
        } catch {
            fehler = error.localizedDescription
        }
    }

    // MARK: Speicher

    private static let schluessel = "rkunis.admin.ausstehend"

    private static func ladeAusstehend() -> [Ausstehend] {
        guard let d = UserDefaults.standard.data(forKey: schluessel) else { return [] }
        return (try? JSONDecoder().decode([Ausstehend].self, from: d)) ?? []
    }

    private static func speichereAusstehend(_ a: [Ausstehend]) {
        UserDefaults.standard.set(try? JSONEncoder().encode(a), forKey: schluessel)
    }
}
