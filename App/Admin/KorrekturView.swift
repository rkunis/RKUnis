import SwiftUI
import UIKit

/// Ein Eintrag mit dem passenden Ausschnitt aus dem Originalbild. Felder ändern oder „Stimmt so“.
struct KorrekturView: View {
    @Environment(AdminStore.self) private var admin
    @Environment(\.dismiss) private var dismiss
    var tag: Tag
    var eintrag: Eintrag

    @State private var werte: [Feld: String] = [:]
    @State private var bild: UIImage?
    @State private var bildLaedt = true
    @State private var merken = true
    @State private var ganzesBild = false

    private var markiert: Set<String> { Set(eintrag.korrigiert == true ? [] : admin.unsicher(eintrag, in: tag)) }
    private var geaendert: Bool { Feld.allCases.contains { (werte[$0] ?? $0.wert(in: eintrag)) != $0.wert(in: eintrag) } }

    var body: some View {
        Form {
            Section {
                Group {
                    if let bild {
                        ScrollView(.horizontal) {
                            Image(uiImage: bild)
                                .resizable()
                                .interpolation(.high)
                                .scaledToFit()
                                .frame(width: 760)
                        }
                        .scrollIndicators(.visible)
                    } else if bildLaedt {
                        ProgressView().frame(maxWidth: .infinity, minHeight: 60)
                    } else {
                        Text("Kein Ausschnitt verfügbar.").foregroundStyle(.secondary)
                    }
                }
                .listRowInsets(EdgeInsets(top: 8, leading: 0, bottom: 8, trailing: 0))
                Button("Ganzes Bild ansehen") { ganzesBild = true }
            } header: {
                Text("\(eintrag.klasseRaw) · \(tag.kurzDatum)")
            }

            Section {
                ForEach(Feld.allCases) { f in
                    let unsicher = markiert.contains(f.rawValue)
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 4) {
                            Text(f.name)
                            if unsicher {
                                Image(systemName: "questionmark.circle.fill")
                                    .accessibilityLabel("unsicher")
                            }
                        }
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(unsicher ? AnyShapeStyle(Color.orange) : AnyShapeStyle(HierarchicalShapeStyle.secondary))
                        TextField(f.beispiel, text: Binding(
                            get: { werte[f] ?? f.wert(in: eintrag) },
                            set: { werte[f] = $0 }
                        ), axis: f == .text ? .vertical : .horizontal)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .font(.body.monospaced())
                    }
                }
            } footer: {
                Text("Leer lassen, wenn das Feld im Bild leer ist. Mehrere Räume mit Komma trennen.")
            }

            Section {
                Toggle("Kürzel für kommende Pläne merken", isOn: $merken)
            } footer: {
                Text("Korrigierst du ein unsicheres Kürzel, liest der Parser es künftig gleich richtig.")
            }

            Section {
                Button {
                    admin.vormerken(tag: tag, eintrag: eintrag, neu: werte, merken: merken)
                    dismiss()
                } label: {
                    Label(geaendert ? "Korrektur vormerken" : "Stimmt so", systemImage: geaendert ? "pencil.circle.fill" : "checkmark.circle.fill")
                        .font(.body.weight(.semibold))
                }
            } footer: {
                Text("Vorgemerkte Korrekturen schickst du im Admin-Tab mit „An alle senden“ hoch.")
            }
        }
        .navigationTitle("\(eintrag.stunde). Stunde")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            bild = await admin.ausschnitt(eintrag, in: tag)
            bildLaedt = false
        }
        .sheet(isPresented: $ganzesBild) { BildView(tag: tag) }
    }
}

/// Admin-Zugang einrichten: GitHub-Token eingeben und prüfen.
struct ZugangView: View {
    @Environment(AdminStore.self) private var admin
    @Environment(\.dismiss) private var dismiss
    @State private var token = ""
    @State private var prueft = false
    @State private var fehler: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    SecureField("github_pat_…", text: $token)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .font(.body.monospaced())
                } header: {
                    Text("GitHub-Token")
                } footer: {
                    Text("Fein abgestufter Token mit Zugriff nur auf rkunis/RKUnis: „Contents“ und „Actions“ mit Lesen und Schreiben. Er wird nur im Schlüsselbund dieses iPhones gespeichert.")
                }
                if let fehler {
                    Section {
                        Label(fehler, systemImage: "exclamationmark.triangle.fill").foregroundStyle(.orange)
                    }
                }
            }
            .navigationTitle("Admin-Zugang")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Abbrechen") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    if prueft {
                        ProgressView()
                    } else {
                        Button("Prüfen") {
                            Task {
                                prueft = true
                                defer { prueft = false }
                                do {
                                    try await admin.anmelden(token)
                                    dismiss()
                                } catch {
                                    fehler = error.localizedDescription
                                }
                            }
                        }
                        .disabled(token.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                }
            }
        }
    }
}
