import SwiftUI

/// Der ganze Plan eines Tages, nach Klassen gruppiert, durchsuchbar.
struct AllesView: View {
    @Environment(PlanStore.self) private var store
    @State private var tagID: String?
    /// Phase, in der der Tag von Hand gewählt wurde; danach gilt wieder der Standard-Tag.
    @State private var tagPhase: String?
    @State private var suche = ""
    @State private var zeigeBild = false

    private var tage: [Tag] { store.plan?.tage ?? [] }
    private var tag: Tag? { (tagPhase == store.phase ? tage.first(where: { $0.datum == tagID }) : nil) ?? store.plan?.standardTag() }

    private var gruppen: [(String, [Eintrag])] {
        guard let tag else { return [] }
        let q = suche.trimmingCharacters(in: .whitespaces).lowercased()
        let liste = tag.eintraege.filter { e in
            guard !q.isEmpty else { return true }
            return [e.klasseRaw, e.fach, e.fachAlt, e.lehrer, e.lehrerAlt, e.raum, e.raumAlt, e.art, e.text]
                .compactMap { $0?.lowercased() }
                .contains { $0.contains(q) }
        }
        var reihenfolge: [String] = []
        var map: [String: [Eintrag]] = [:]
        for e in liste {
            let k = e.klassen.first ?? e.klasseRaw
            if map[k] == nil { reihenfolge.append(k) }
            map[k, default: []].append(e)
        }
        return Klassen.sortiert(reihenfolge).map { ($0, map[$0]!) }
    }

    var body: some View {
        NavigationStack {
            List {
                // Tag-Wahl als erste Zeile statt schwebender Leiste: Mit Suchfeld und großem Titel
                // blieb die schwebende Leiste beim Einklappen des Titels mitten im Bild hängen (iOS 26).
                if tage.count > 1 {
                    Section {
                        TagWahl(tage: tage, auswahl: Binding(get: { tag?.datum }, set: { tagID = $0; tagPhase = store.phase }),
                                anzahl: { $0.eintraege.count })
                            .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 0))
                            .listRowBackground(Color.clear)
                    }
                    .listSectionSpacing(.compact)
                }
                if let tag {
                    Section {
                        if gruppen.isEmpty {
                            Text(suche.isEmpty ? "Keine Einträge an diesem Tag." : "Nichts gefunden für „\(suche)“.")
                                .foregroundStyle(.secondary)
                        }
                    } header: {
                        HStack {
                            Text("\(tag.relativName()), \(tag.kurzDatum)")
                            Spacer()
                            if let s = tag.standText { Text(s) }
                        }
                    }
                    ForEach(gruppen, id: \.0) { klasse, eintraege in
                        Section {
                            ForEach(Array(eintraege.enumerated()), id: \.offset) { _, e in
                                EintragZeile(eintrag: e)
                            }
                        } header: {
                            HStack {
                                Text(Klassen.istOberstufe(klasse) ? "Jahrgang \(klasse)" : "Klasse \(klasse)")
                                if klasse == store.auswahl.klasse {
                                    Image(systemName: "star.fill").foregroundStyle(.tint)
                                        .accessibilityLabel("deine Klasse")
                                }
                            }
                        }
                    }
                }
            }
            .listStyle(.insetGrouped)
            .searchable(text: $suche, prompt: "Klasse, Lehrer, Fach, Raum")
            .refreshable { await store.aktualisieren() }
            .navigationTitle("Vertretungsplan")
            .toolbar {
                if tag?.bildUrl != nil {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button { zeigeBild = true } label: { Label("Originalbild", systemImage: "photo") }
                    }
                }
            }
            .sheet(isPresented: $zeigeBild) {
                if let tag { BildView(tag: tag) }
            }
        }
    }
}
