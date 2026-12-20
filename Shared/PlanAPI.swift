import Foundation

/// Lädt plan.json. Der Plan wird auf GitHub alle 5–15 Minuten aus den Bildern
/// der Schulwebsite erzeugt (siehe parser/ und .github/workflows/plan.yml).
enum PlanAPI {
    /// Die Website liefert den Plan mit aus. Fällt sie aus, direkt aus dem Daten-Branch laden.
    static let urls = [
        URL(string: "https://rkunis.de/plan.json")!,
        URL(string: "https://raw.githubusercontent.com/rkunis/RKUnis/data/plan.json")!,
    ]
    /// Website mit dem Original-Vertretungsplan
    static let website = URL(string: "https://www.robert-koch-gymnasium.berlin/11238-2/")!

    private static var cacheFile: URL {
        let base = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: AuswahlSpeicher.appGroup)
            ?? FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent("plan.json")
    }

    static func laden(timeout: TimeInterval = 15) async throws -> Plan {
        var fehler: Error = URLError(.badServerResponse)
        for url in urls {
            do { return try await laden(von: url, timeout: timeout) } catch { fehler = error }
        }
        throw fehler
    }

    private static func laden(von url: URL, timeout: TimeInterval) async throws -> Plan {
        // Zeitstempel in der URL umgeht alte Zwischenspeicher auf dem Weg.
        var c = URLComponents(url: url, resolvingAgainstBaseURL: false)!
        c.queryItems = [URLQueryItem(name: "t", value: String(Int(Date().timeIntervalSince1970 / 60)))]
        var req = URLRequest(url: c.url!, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, resp) = try await URLSession.shared.data(for: req)
        if let h = resp as? HTTPURLResponse, h.statusCode != 200 {
            throw URLError(.badServerResponse)
        }
        let plan = try JSONDecoder().decode(Plan.self, from: data)
        try? data.write(to: cacheFile, options: .atomic)
        return plan
    }

    /// Wartung und Hinweis vom Admin (status.json). Website und raw.githubusercontent.com können
    /// einige Minuten alt sein, die GitHub-API ist sofort aktuell (aber begrenzt). Alle fragen,
    /// der neueste Stand gewinnt.
    static let statusUrls = [
        URL(string: "https://rkunis.de/status.json")!,
        URL(string: "https://raw.githubusercontent.com/rkunis/RKUnis/data/status.json")!,
        URL(string: "https://api.github.com/repos/rkunis/RKUnis/contents/status.json?ref=data")!,
    ]

    static func status() async -> PlanStatus? {
        let t = String(Int(Date().timeIntervalSince1970 / 60))
        var gefunden: [(Int, PlanStatus)] = []
        await withTaskGroup(of: (Int, PlanStatus?).self) { gruppe in
            for (i, url) in statusUrls.enumerated() {
                gruppe.addTask {
                    var c = URLComponents(url: url, resolvingAgainstBaseURL: false)!
                    c.queryItems = (c.queryItems ?? []) + [URLQueryItem(name: "t", value: t)]
                    var req = URLRequest(url: c.url!, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10)
                    if url.host == "api.github.com" {
                        req.setValue("application/vnd.github.raw+json", forHTTPHeaderField: "Accept")
                    }
                    guard let antwort = try? await URLSession.shared.data(for: req),
                          (antwort.1 as? HTTPURLResponse)?.statusCode == 200 else { return (i, nil) }
                    return (i, try? JSONDecoder().decode(PlanStatus.self, from: antwort.0))
                }
            }
            for await (i, s) in gruppe { if let s { gefunden.append((i, s)) } }
        }
        // neuester Stand gewinnt; ohne Zeitangabe die erste Quelle (Website)
        return gefunden.sorted { $0.0 < $1.0 }.map(\.1)
            .reduce(nil as PlanStatus?) { a, b in
                guard let a else { return b }
                return (b.geaendert ?? "") > (a.geaendert ?? "") ? b : a
            }
    }

    /// Zuletzt geladener Plan (offline).
    static func gespeichert() -> Plan? {
        guard let data = try? Data(contentsOf: cacheFile) else { return nil }
        return try? JSONDecoder().decode(Plan.self, from: data)
    }
}
