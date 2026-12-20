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

    /// Wartung und Hinweis vom Admin (status.json), mit der Website veröffentlicht.
    /// raw.githubusercontent.com nur als Ersatz: hält Dateien bis zu 5 Minuten.
    static let statusUrls = [
        URL(string: "https://rkunis.de/status.json")!,
        URL(string: "https://raw.githubusercontent.com/rkunis/RKUnis/data/status.json")!,
    ]

    static func status() async -> PlanStatus? {
        for url in statusUrls {
            var c = URLComponents(url: url, resolvingAgainstBaseURL: false)!
            c.queryItems = [URLQueryItem(name: "t", value: String(Int(Date().timeIntervalSince1970 / 60)))]
            let req = URLRequest(url: c.url!, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10)
            guard let antwort = try? await URLSession.shared.data(for: req),
                  (antwort.1 as? HTTPURLResponse)?.statusCode == 200,
                  let s = try? JSONDecoder().decode(PlanStatus.self, from: antwort.0) else { continue }
            return s
        }
        return nil
    }

    /// Zuletzt geladener Plan (offline).
    static func gespeichert() -> Plan? {
        guard let data = try? Data(contentsOf: cacheFile) else { return nil }
        return try? JSONDecoder().decode(Plan.self, from: data)
    }
}
