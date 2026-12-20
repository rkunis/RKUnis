import SwiftUI

/// Admin-Tab: unsichere Stellen prüfen, Korrekturen an alle senden, Website steuern.
struct AdminView: View {
    @Environment(PlanStore.self) private var store
    @Environment(AdminStore.self) private var admin
    @State private var status = PlanStatus()
    @State private var statusGeladen = false
    @State private var abmeldenFragen = false

    var body: some View {
        let offen = admin.offen(in: store.plan)
        NavigationStack {
            List {
                if let m = admin.fehler {
                    Label(m, systemImage: "exclamationmark.triangle.fill")
                        .foregroundStyle(.orange)
                }
                if let m = admin.meldung {
                    Label(m, systemImage: "checkmark.circle.fill")
                        .foregroundStyle(.green)
                }

                pruefen(offen)
                senden
                website
                plan
                Section {
                    Link(destination: GitHub.actionsSeite) {
                        Label("Abläufe auf GitHub", systemImage: "arrow.up.forward.app")
                    }
                    Button("Admin-Zugang entfernen", role: .destructive) { abmeldenFragen = true }
                } footer: {
                    Text("Der Zugang liegt nur im Schlüsselbund dieses iPhones.")
                }
            }
            .navigationTitle("Admin")
            .scrollDismissesKeyboard(.immediately)
            .refreshable {
                await store.aktualisieren()
                await admin.laden()
            }
            .task {
                if admin.pruefung == nil { await admin.laden() }
                if !statusGeladen { status = admin.status; statusGeladen = true }
            }
            .onChange(of: admin.status) { _, neu in status = neu }
            .confirmationDialog("Admin-Zugang auf diesem iPhone entfernen?", isPresented: $abmeldenFragen, titleVisibility: .visible) {
                Button("Entfernen", role: .destructive) { admin.abmelden() }
            } message: {
                Text("Der Token wird aus dem Schlüsselbund gelöscht. Auf GitHub bleibt er gültig, bis du ihn dort löschst.")
            }
        }
    }

    // MARK: Prüfen

    @ViewBuilder
    private func pruefen(_ offen: [AdminStore.Offen]) -> some View {
        Section {
            if admin.pruefung == nil && admin.laedt {
                ProgressView()
            } else if offen.isEmpty {
                Label("Alles geprüft", systemImage: "checkmark.seal.fill")
                    .foregroundStyle(.green)
            } else {
                ForEach(offen) { o in
                    NavigationLink {
                        KorrekturView(tag: o.tag, eintrag: o.eintrag)
                    } label: {
                        PruefZeile(tag: o.tag, eintrag: o.eintrag, felder: o.felder)
                    }
                }
            }
        } header: {
            Text("Zu prüfen")
        } footer: {
            Text("Stellen, bei denen sich der Parser nicht sicher ist. Neben jedem Eintrag siehst du den Ausschnitt aus dem Originalbild.")
        }

        if let p = store.plan {
            Section("Alle Einträge") {
                ForEach(p.tage.filter { $0.datum >= Berlin.heute() }) { t in
                    NavigationLink {
                        TagKorrekturListe(tag: t)
                    } label: {
                        LabeledContent("\(t.relativName()), \(t.kurzDatum)", value: "\(t.eintraege.count)")
                    }
                }
            }
        }
    }

    // MARK: Senden

    @ViewBuilder
    private var senden: some View {
        if !admin.ausstehend.isEmpty {
            Section {
                ForEach(admin.ausstehend) { a in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(a.titel).font(.body.weight(.medium))
                        Text(a.korrektur.werte.isEmpty
                             ? "Stimmt so"
                             : a.korrektur.werte.sorted { $0.key < $1.key }
                                .map { "\(Feld(rawValue: $0.key)?.name ?? $0.key): \($0.value.isEmpty ? "leer" : $0.value)" }
                                .joined(separator: " · "))
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                    .swipeActions {
                        Button("Verwerfen", role: .destructive) { admin.verwerfen(a.id) }
                    }
                }
                Button {
                    Task {
                        await admin.senden(plan: store.plan)
                    }
                } label: {
                    HStack {
                        Label(admin.sendet ? "Wird gesendet …" : "An alle senden", systemImage: "paperplane.fill")
                            .font(.body.weight(.semibold))
                        Spacer()
                        if admin.sendet { ProgressView() }
                    }
                }
                .disabled(admin.sendet)
            } header: {
                Text("Bereit zum Senden (\(admin.ausstehend.count))")
            } footer: {
                Text("GitHub baut den Plan danach neu. Kürzel, die du korrigierst, merkt sich der Parser für alle kommenden Pläne.")
            }
        }
    }

    // MARK: Website und App

    private var website: some View {
        Section {
            Toggle("Wartungsmodus", isOn: Binding(get: { status.wartung == true }, set: { status.wartung = $0 }))
            if status.wartung == true {
                TextField("Text auf der Wartungsseite", text: Binding(get: { status.wartungText ?? "" }, set: { status.wartungText = $0 }), axis: .vertical)
            }
            TextField("Hinweis über dem Plan (leer = keiner)", text: Binding(get: { status.hinweis ?? "" }, set: { status.hinweis = $0 }), axis: .vertical)
            Toggle("Sprachgruppen jahrgangsweise", isOn: Binding(get: { status.sprachgruppen != false },
                                                                 set: { status.sprachgruppen = $0 ? nil : false }))
            Toggle("Automatik pausieren", isOn: Binding(get: { status.pause == true }, set: { status.pause = $0 }))
            Button {
                Task { await admin.statusSpeichern(status) }
            } label: {
                Label("Speichern", systemImage: "square.and.arrow.down")
            }
            .disabled(admin.sendet || status == admin.status)
        } header: {
            Text("Website und App")
        } footer: {
            Text("Im Wartungsmodus sehen alle außer dir eine Wartungsseite. Sprachgruppen: Türkisch-Kinder aus 10b sehen z. B. auch Türkisch-Stunden aus 10a. Pausiert holt GitHub keine neuen Pläne, deine Korrekturen kommen trotzdem an.")
        }
    }

    // MARK: Plan

    private var plan: some View {
        Section("Plan") {
            Button {
                Task { await admin.neuEinlesen() }
            } label: {
                Label("Jetzt nach neuem Plan suchen", systemImage: "arrow.triangle.2.circlepath")
            }
            ForEach(admin.laeufe) { l in
                HStack(spacing: 10) {
                    Image(systemName: symbol(l))
                        .foregroundStyle(farbe(l))
                        .frame(width: 22)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(anlass(l))
                        if let d = l.created_at.flatMap({ ISO8601DateFormatter().date(from: $0) }) {
                            Text(d.formatted(date: .abbreviated, time: .shortened))
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                    }
                }
                .accessibilityElement(children: .combine)
            }
        }
    }

    private func symbol(_ l: GitHub.Lauf) -> String {
        if l.status != "completed" { return "clock.fill" }
        return l.conclusion == "success" ? "checkmark.circle.fill" : "xmark.octagon.fill"
    }

    private func farbe(_ l: GitHub.Lauf) -> Color {
        if l.status != "completed" { return .orange }
        return l.conclusion == "success" ? .green : .red
    }

    private func anlass(_ l: GitHub.Lauf) -> String {
        switch l.event {
        case "schedule": "Automatisch"
        case "push": "Korrektur oder Update"
        case "workflow_dispatch": "Von Hand gestartet"
        default: l.event ?? "Lauf"
        }
    }
}

/// Zeile in Listen: Klasse, Stunde und was unsicher ist.
struct PruefZeile: View {
    var tag: Tag
    var eintrag: Eintrag
    var felder: [String]

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack {
                Text("\(eintrag.klasseRaw) · \(eintrag.stunde). Std.")
                    .font(.body.weight(.medium))
                Spacer()
                Text(tag.kurzDatum)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            Text(zusammenfassung)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .lineLimit(1)
            if !felder.isEmpty {
                Text("Unsicher: " + felder.compactMap { Feld(rawValue: $0)?.name ?? $0 }.joined(separator: ", "))
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(.orange)
            }
        }
    }
}

extension PruefZeile {
    /// "De → E · A 101 → A 204 · Msf → Kro · Vertretung"
    var zusammenfassung: String {
        func paar(_ a: String?, _ n: String?) -> String? {
            switch (a, n) {
            case let (a?, n?): "\(a) → \(n)"
            case let (a?, nil): "\(a) entfällt"
            case let (nil, n?): n
            default: nil
            }
        }
        return [paar(eintrag.fachAlt, eintrag.fach), paar(eintrag.raumAlt, eintrag.raum),
                paar(eintrag.lehrerAlt, eintrag.lehrer), eintrag.art]
            .compactMap { $0 }
            .filter { !$0.isEmpty }
            .joined(separator: " · ")
    }
}

/// Alle Einträge eines Tages, um auch Stellen zu korrigieren, die der Parser für sicher hält.
struct TagKorrekturListe: View {
    @Environment(AdminStore.self) private var admin
    var tag: Tag

    var body: some View {
        List(tag.eintraege, id: \.self) { e in
            NavigationLink {
                KorrekturView(tag: tag, eintrag: e)
            } label: {
                PruefZeile(tag: tag, eintrag: e, felder: e.korrigiert == true ? [] : admin.unsicher(e, in: tag))
            }
            .disabled(e.id == nil)
        }
        .navigationTitle("\(tag.relativName()), \(tag.kurzDatum)")
    }
}
