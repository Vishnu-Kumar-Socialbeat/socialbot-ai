import { connect } from 'node:net';

export interface ScanResult {
  clean: boolean;
  signature?: string;
}
export interface MalwareScanner {
  readonly name: string;
  scan(data: Buffer): Promise<ScanResult>;
}

/** No-op scanner. Config refuses it in staging/production. */
export class NoScanner implements MalwareScanner {
  readonly name = 'none';
  async scan(): Promise<ScanResult> {
    return { clean: true };
  }
}

/** clamd INSTREAM protocol over TCP: `zINSTREAM\0`, then [uint32 BE length][bytes]..., then a zero-length chunk. */
export class ClamAvScanner implements MalwareScanner {
  readonly name = 'clamav';
  constructor(
    private readonly host: string,
    private readonly port: number,
    private readonly timeoutMs = 30_000,
  ) {}

  scan(data: Buffer): Promise<ScanResult> {
    return new Promise((resolve, reject) => {
      const sock = connect({ host: this.host, port: this.port });
      const out: Buffer[] = [];
      sock.setTimeout(this.timeoutMs, () => sock.destroy(new Error('clamd timeout')));
      sock.on('error', reject);
      sock.on('data', (d) => out.push(d));
      sock.on('end', () => {
        const reply = Buffer.concat(out).toString('utf8').replace(/\0/g, '').trim();
        if (/: OK$/.test(reply)) return resolve({ clean: true });
        const m = reply.match(/: (.+) FOUND$/);
        if (m) return resolve({ clean: false, signature: m[1] });
        reject(new Error(`clamd: unexpected reply ${reply.slice(0, 120)}`));
      });
      sock.on('connect', () => {
        sock.write('zINSTREAM\0');
        const CHUNK = 64 * 1024;
        for (let i = 0; i < data.length; i += CHUNK) {
          const part = data.subarray(i, i + CHUNK);
          const len = Buffer.alloc(4);
          len.writeUInt32BE(part.length);
          sock.write(len);
          sock.write(part);
        }
        sock.end(Buffer.alloc(4));
      });
    });
  }
}
