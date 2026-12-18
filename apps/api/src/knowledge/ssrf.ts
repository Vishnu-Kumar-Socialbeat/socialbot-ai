import ipaddr from 'ipaddr.js';
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { Agent } from 'undici';

export class BlockedUrlError extends Error {}

/** Only public unicast addresses are reachable. Blocks loopback, private, link-local (cloud metadata), CGNAT, multicast, etc. */
export function isPublicAddress(ip: string): boolean {
  if (!ipaddr.isValid(ip)) return false;
  let addr = ipaddr.parse(ip);
  if (addr.kind() === 'ipv6' && (addr as ipaddr.IPv6).isIPv4MappedAddress())
    addr = (addr as ipaddr.IPv6).toIPv4Address();
  return addr.range() === 'unicast';
}

/** Validates the URL shape before any network call. */
export function assertFetchableUrl(raw: string, allowPrivate = false): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new BlockedUrlError('Enter a valid URL starting with https:// or http://');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:')
    throw new BlockedUrlError('Only http and https URLs can be crawled');
  if (u.username || u.password) throw new BlockedUrlError('URLs with credentials are not allowed');
  if (u.port && !['80', '443'].includes(u.port) && !allowPrivate)
    throw new BlockedUrlError('Only standard web ports (80, 443) are allowed');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (ipaddr.isValid(host) && !allowPrivate && !isPublicAddress(host))
    throw new BlockedUrlError('This address is not publicly reachable');
  if (
    !allowPrivate &&
    (host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.internal') ||
      host.endsWith('.local'))
  )
    throw new BlockedUrlError('This address is not publicly reachable');
  return u;
}

/**
 * undici dispatcher whose DNS lookup rejects non-public addresses. The check runs on the address the
 * socket actually connects to, so DNS rebinding between "validate" and "fetch" cannot bypass it.
 */
export function guardedAgent(allowPrivate = false) {
  return new Agent({
    connect: {
      timeout: 10_000,
      lookup: (hostname, options, cb) => {
        dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
          if (err) return cb(err, '', 0);
          const list = (addresses as LookupAddress[]).filter(
            (a) => allowPrivate || isPublicAddress(a.address),
          );
          if (!list.length)
            return cb(new BlockedUrlError(`Blocked non-public address for ${hostname}`), '', 0);
          if ((options as { all?: boolean }).all)
            return (cb as unknown as (e: null, a: LookupAddress[]) => void)(null, list);
          cb(null, list[0]!.address, list[0]!.family);
        });
      },
    },
    headersTimeout: 15_000,
    bodyTimeout: 15_000,
  });
}
