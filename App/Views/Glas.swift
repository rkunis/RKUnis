import SwiftUI

// Liquid Glass ab iOS 26, darunter ein Material als Ersatz.
// Glas nur für schwebende Bedienelemente, nie für Inhalte (HIG: Materials › Liquid Glass).

extension View {
    @ViewBuilder
    func glasFlaeche<S: Shape>(in form: S, interaktiv: Bool = false) -> some View {
        if #available(iOS 26.0, *) {
            self.glassEffect(interaktiv ? .regular.interactive() : .regular, in: form)
        } else {
            self.background(.regularMaterial, in: form)
                .overlay(form.stroke(.white.opacity(0.15), lineWidth: 0.5))
        }
    }

    @ViewBuilder
    func glasKnopf(prominent: Bool) -> some View {
        if #available(iOS 26.0, *) {
            if prominent { self.buttonStyle(.glassProminent) } else { self.buttonStyle(.glass) }
        } else {
            if prominent { self.buttonStyle(.borderedProminent) } else { self.buttonStyle(.bordered) }
        }
    }
}

extension View {
    /// Leiste unter der Navigationsleiste. Ab iOS 26 als echte Bar (bekommt den Scroll-Kanten-Effekt
    /// und bleibt beim Suchen sichtbar), darunter als Inset.
    @ViewBuilder
    func obereLeiste<C: View>(@ViewBuilder _ inhalt: () -> C) -> some View {
        if #available(iOS 26.0, *) {
            self.safeAreaBar(edge: .top, spacing: 0) { inhalt() }
        } else {
            self.safeAreaInset(edge: .top, spacing: 0) { inhalt() }
        }
    }
}

/// Gruppiert Glas-Elemente, damit sie unter iOS 26 ineinanderfließen.
struct GlasGruppe<Content: View>: View {
    var abstand: CGFloat = 8
    @ViewBuilder var content: Content

    var body: some View {
        if #available(iOS 26.0, *) {
            GlassEffectContainer(spacing: abstand) { content }
        } else {
            content
        }
    }
}
