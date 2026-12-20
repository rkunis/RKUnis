import SwiftUI

/// Eine Änderung als Karte (Inhaltsebene: kein Glas).
struct EintragKarte: View {
    var eintrag: Eintrag
    var zeigeKlasse = false
    /// z. B. "aus 10a · Türkisch-Gruppe" für Stunden aus einer Nachbarklasse
    var hinweis: String? = nil

    var body: some View {
        let stil = eintrag.stil
        HStack(alignment: .top, spacing: 14) {
            // Stunde
            VStack(spacing: 0) {
                Text(eintrag.stundeText)
                    .font(.system(.title2, design: .rounded).weight(.bold))
                    .minimumScaleFactor(0.6)
                    .lineLimit(1)
                Text("Std.")
                    .font(.caption2.weight(.medium))
                    .foregroundStyle(stil.farbe.opacity(0.9))
            }
            .frame(width: 52, height: 56)
            .background(stil.farbe.opacity(0.14), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .foregroundStyle(stil.farbe)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(eintrag.stundeText). Stunde")

            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .firstTextBaseline) {
                    AenderungText(alt: eintrag.fachAlt, neu: eintrag.fach, leer: "")
                        .font(.headline)
                    Spacer(minLength: 8)
                    Label(eintrag.art.isEmpty ? stil.kurz : eintrag.art, systemImage: stil.symbol)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(stil.farbe)
                        .lineLimit(1)
                }
                if let hinweis {
                    Label(hinweis, systemImage: "person.2.fill")
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(.secondary)
                } else if zeigeKlasse {
                    Text(eintrag.klasseRaw)
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(.secondary)
                }
                HStack(spacing: 16) {
                    if eintrag.raum != nil || eintrag.raumAlt != nil {
                        HStack(spacing: 5) {
                            Image(systemName: "door.left.hand.closed").foregroundStyle(.secondary)
                            AenderungText(alt: eintrag.raumAlt, neu: eintrag.raum)
                        }
                        .accessibilityElement(children: .combine)
                    }
                    if eintrag.lehrer != nil || eintrag.lehrerAlt != nil {
                        HStack(spacing: 5) {
                            Image(systemName: "person.fill").foregroundStyle(.secondary)
                            AenderungText(alt: eintrag.lehrerAlt, neu: eintrag.lehrer)
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
                .font(.subheadline)
                if let t = eintrag.text {
                    Text(t)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .italic()
                }
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .overlay(alignment: .leading) {
            // Farbstreifen = Art der Änderung (zusätzlich zu Text und Symbol, nie allein)
            Capsule().fill(stil.farbe).frame(width: 4).padding(.vertical, 14)
        }
        .accessibilityElement(children: .combine)
    }
}

/// Kompakte Zeile für die Gesamtliste.
struct EintragZeile: View {
    var eintrag: Eintrag

    var body: some View {
        let stil = eintrag.stil
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(eintrag.stundeText)
                .font(.system(.body, design: .rounded).weight(.bold))
                .foregroundStyle(stil.farbe)
                .frame(minWidth: 34, alignment: .leading)
            VStack(alignment: .leading, spacing: 3) {
                HStack {
                    AenderungText(alt: eintrag.fachAlt, neu: eintrag.fach, leer: "")
                    Spacer()
                    Text(eintrag.art).font(.caption.weight(.semibold)).foregroundStyle(stil.farbe)
                }
                HStack(spacing: 12) {
                    if eintrag.raum != nil || eintrag.raumAlt != nil {
                        AenderungText(alt: eintrag.raumAlt, neu: eintrag.raum)
                    }
                    if eintrag.lehrer != nil || eintrag.lehrerAlt != nil {
                        AenderungText(alt: eintrag.lehrerAlt, neu: eintrag.lehrer)
                    }
                    if let t = eintrag.text { Text(t).italic().lineLimit(1) }
                }
                .font(.footnote)
                .foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .combine)
    }
}
