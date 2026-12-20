import SwiftUI

struct EinstellungenView: View {
    @Environment(PlanStore.self) private var store
    @Environment(AdminStore.self) private var admin
    @State private var tipps = 0
    @State private var zugang = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Deine Klasse") {
                    NavigationLink {
                        ScrollView {
                            KlassenGitter(ausgewaehlt: store.auswahl.klasse) { k in
                                let gleich = k == store.auswahl.klasse
                                store.auswahl = Auswahl(klasse: k, kurse: gleich ? store.auswahl.kurse : [],
                                                        sprache: gleich ? store.auswahl.sprache : nil)
                            }
                            .padding(16)
                        }
                        .background(Color(.systemGroupedBackground))
                        .navigationTitle("Klasse wählen")
                    } label: {
                        LabeledContent("Klasse", value: store.auswahl.klasse ?? "–")
                    }
                    if let k = store.auswahl.klasse, !store.auswahl.istOberstufe {
                        let sprachen = Sprachen.vonKlasse(k, plan: store.plan)
                        if sprachen.count > 1 {
                            Picker("2. Fremdsprache", selection: Binding(
                                get: { store.auswahl.sprache ?? "" },
                                set: { store.auswahl.sprache = $0 }
                            )) {
                                ForEach(sprachen, id: \.self) { Text(Sprachen.name($0)).tag($0) }
                                Text("Alles anzeigen").tag("")
                            }
                        }
                    }
                    if store.auswahl.istOberstufe {
                        NavigationLink {
                            KursWahlView()
                        } label: {
                            LabeledContent("Meine Kurse",
                                           value: store.auswahl.kurse.isEmpty ? "Alle" : store.auswahl.kurse.joined(separator: ", "))
                        }
                    }
                }

                Section {
                    Label {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Widget einrichten")
                            Text("Home-Bildschirm lange drücken, „Bearbeiten“, „Widget hinzufügen“, RK Unis wählen. Danach das Widget lange drücken, „Widget bearbeiten“ und deine Klasse eintragen.")
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                    } icon: {
                        Image(systemName: "square.grid.2x2.fill")
                    }
                }

                Section("Daten") {
                    if let a = store.plan?.aktualisiert, let d = isoDatum(a) {
                        LabeledContent("Plan geprüft", value: d.formatted(date: .abbreviated, time: .shortened))
                    }
                    Link(destination: PlanAPI.website) {
                        Label("Vertretungsplan auf der Website", systemImage: "safari")
                    }
                    Button {
                        Task { await store.aktualisieren() }
                    } label: {
                        Label(store.laedt ? "Lädt …" : "Jetzt aktualisieren", systemImage: "arrow.clockwise")
                    }
                    .disabled(store.laedt)
                }

                Section {
                    Text("Unsere Schule hat seit Jahren keine richtige Vertretungsplan-App. Deshalb habe ich RK Unis für euch gebaut, damit ihr eure Vertretungen mit einem Blick seht.")
                } header: {
                    Text("Über")
                } footer: {
                    // Fünfmal tippen öffnet den Admin-Zugang.
                    Text("Version \(Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "?")")
                        .onTapGesture {
                            tipps += 1
                            if tipps >= 5 { tipps = 0; zugang = !admin.aktiv }
                        }
                }
            }
            .navigationTitle("Einstellungen")
            .sheet(isPresented: $zugang) { ZugangView() }
        }
    }
}

/// Kurse für 11/12 auswählen. Großbuchstaben = Leistungskurs, klein = Grundkurs (so steht es im Plan).
struct KursWahlView: View {
    @Environment(PlanStore.self) private var store
    @State private var neu = ""

    private var vorschlaege: [String] {
        let ausPlan = store.plan?.kurse(stufe: store.auswahl.klasse ?? "") ?? []
        let standard = ["de", "en", "ma", "ph", "ch", "bi", "ge", "pw", "ek", "ku", "mu", "sp", "fr", "sn", "pl", "et", "inf",
                        "DE", "EN", "MA", "PH", "CH", "BI", "GE", "PW"]
        return Array(Set(ausPlan + standard + store.auswahl.kurse))
            .sorted { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending }
    }

    var body: some View {
        Form {
            Section {
                TextField("Kürzel hinzufügen, z. B. ma", text: $neu)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .onSubmit {
                        let k = neu.trimmingCharacters(in: .whitespaces)
                        if !k.isEmpty, !store.auswahl.kurse.contains(k) { store.auswahl.kurse.append(k) }
                        neu = ""
                    }
            } footer: {
                Text("Wähle keine Kurse, um alles für deinen Jahrgang zu sehen. Großgeschrieben (MA) = Leistungskurs, klein (ma) = Grundkurs.")
            }
            Section("Kurse") {
                ForEach(vorschlaege, id: \.self) { k in
                    Button {
                        if let i = store.auswahl.kurse.firstIndex(of: k) { store.auswahl.kurse.remove(at: i) }
                        else { store.auswahl.kurse.append(k) }
                    } label: {
                        HStack {
                            Text(k).foregroundStyle(.primary)
                            Text(k == k.uppercased() ? "LK" : "GK").font(.caption).foregroundStyle(.secondary)
                            Spacer()
                            if store.auswahl.kurse.contains(k) {
                                Image(systemName: "checkmark").foregroundStyle(.tint)
                            }
                        }
                    }
                    .accessibilityAddTraits(store.auswahl.kurse.contains(k) ? .isSelected : [])
                }
            }
        }
        .navigationTitle("Meine Kurse")
    }
}

private func isoDatum(_ s: String) -> Date? {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return f.date(from: s) ?? ISO8601DateFormatter().date(from: s)
}
