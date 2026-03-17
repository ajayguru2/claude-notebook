import { Bonjour } from 'bonjour-service';
import { hostname, networkInterfaces } from 'node:os';

const SERVICE_TYPE = 'claude-notebook';

/**
 * Advertises the Claude Notebook server on the local network via Bonjour/mDNS.
 * iPads discover this service automatically using NWBrowser.
 */
export class BonjourAdvertiser {
  private readonly port: number;
  private readonly bonjour: Bonjour;
  private published = false;

  constructor(port: number) {
    this.port = port;
    this.bonjour = new Bonjour();
  }

  /**
   * Start advertising the service on the local network.
   */
  publish(): void {
    if (this.published) return;

    const ip = getLocalIP();
    const name = `Claude Notebook - ${hostname()}`;

    this.bonjour.publish({
      name,
      type: SERVICE_TYPE,
      port: this.port,
      txt: {
        version: '1',
        hostname: hostname(),
        ip,
        port: String(this.port),
      },
    });

    this.published = true;
    console.log(`[bonjour] Advertising _${SERVICE_TYPE}._tcp on port ${this.port} as "${name}" (IP: ${ip})`);
  }

  /**
   * Stop advertising.
   */
  unpublish(): void {
    if (!this.published) return;
    this.bonjour.unpublishAll();
    this.bonjour.destroy();
    this.published = false;
    console.log('[bonjour] Stopped advertising');
  }
}

function getLocalIP(): string {
  const interfaces = networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    const addrs = interfaces[name];
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        return addr.address;
      }
    }
  }
  return '127.0.0.1';
}
