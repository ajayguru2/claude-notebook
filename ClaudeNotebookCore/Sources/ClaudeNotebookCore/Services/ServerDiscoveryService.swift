import Foundation
import Network

/// A discovered Claude Notebook server on the local network.
public struct DiscoveredServer: Identifiable, Hashable, Sendable {
    public let id: String
    public let name: String
    public let host: String
    public let port: Int

    public init(id: String, name: String, host: String, port: Int) {
        self.id = id
        self.name = name
        self.host = host
        self.port = port
    }
}

/// Discovers Claude Notebook servers on the local network via Bonjour/mDNS.
public final class ServerDiscoveryService: @unchecked Sendable {

    static let serviceType = "_claude-notebook._tcp"
    static let browserDescriptor = NWBrowser.Descriptor.bonjourWithTXTRecord(type: serviceType, domain: nil)

    private var browser: NWBrowser?
    public private(set) var servers: [DiscoveredServer] = []
    public var onServersChanged: (([DiscoveredServer]) -> Void)?

    public init() {}

    /// Start browsing for servers.
    public func startBrowsing() {
        stopBrowsing()

        let parameters = NWParameters()
        parameters.includePeerToPeer = true

        let browser = NWBrowser(for: Self.browserDescriptor, using: parameters)

        browser.browseResultsChangedHandler = { [weak self] results, _ in
            guard let self else { return }
            var found: [DiscoveredServer] = []

            for result in results {
                guard case .service(let name, _, _, _) = result.endpoint else { continue }

                // Extract IP and port from the TXT record metadata
                if case .bonjour(let txtRecord) = result.metadata {
                    let record = txtRecord.discoveryDictionary
                    let ip = record["ip"]
                    let portStr = record["port"]
                    let port = portStr.flatMap { Int($0) } ?? 9160

                    if let ip = ip, !ip.isEmpty {
                        let server = DiscoveredServer(
                            id: name,
                            name: name,
                            host: ip,
                            port: port
                        )
                        found.append(server)
                        print("[discovery] Found: \(name) at \(ip):\(port)")
                    }
                }
            }

            // Deduplicate by host (keep first)
            var seen = Set<String>()
            let unique = found.filter { server in
                if seen.contains(server.host) { return false }
                seen.insert(server.host)
                return true
            }

            self.servers = unique
            self.onServersChanged?(unique)
        }

        browser.stateUpdateHandler = { state in
            switch state {
            case .ready:
                print("[discovery] Browsing for \(Self.serviceType) servers...")
            case .failed(let error):
                print("[discovery] Browse failed: \(error)")
            default:
                break
            }
        }

        browser.start(queue: .main)
        self.browser = browser
    }

    /// Stop browsing.
    public func stopBrowsing() {
        browser?.cancel()
        browser = nil
        servers.removeAll()
    }
}

// MARK: - NWTXTRecord helpers

extension NWTXTRecord {
    func string(for key: String) -> String? {
        guard let entry = self.getEntry(for: key) else { return nil }
        switch entry {
        case .string(let value):
            return value
        case .data(let value):
            return String(data: value, encoding: .utf8)
        case .empty:
            return ""
        case .none:
            return nil
        @unknown default:
            return nil
        }
    }

    var discoveryDictionary: [String: String] {
        var dict: [String: String] = [:]
        for key in ["ip", "port", "version", "hostname"] {
            if let value = self.string(for: key) {
                dict[key] = value
            }
        }
        return dict
    }
}
