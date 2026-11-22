import dns from "node:dns";
import net from "node:net";
import { MAX_URL_LENGTH } from "@/lib/shared/limits";
import { ApiError } from "./errors";

/**
 * SSRF protection.
 *
 * Two layers, both required:
 *  1. `assertPublicHttpUrl` rejects bad schemes, credentials, odd ports,
 *     internal host names and private IP literals before any request is made.
 *  2. `pinnedLookup` is handed to the socket as its DNS resolver, so the address
 *     that was vetted is the address that gets connected to. That closes the
 *     DNS-rebinding gap a "resolve, check, then fetch" approach leaves open.
 *
 * Redirects are followed manually (see safeFetch.ts) so every hop passes both.
 */

const blocked = new net.BlockList();

const BLOCKED_V4: Array<[string, number]> = [
  ["0.0.0.0", 8], // "this network"
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, cloud metadata
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // documentation
  ["192.88.99.0", 24], // 6to4 relay
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation
  ["203.0.113.0", 24], // documentation
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved + broadcast
];

const BLOCKED_V6: Array<[string, number]> = [
  ["::", 128], // unspecified
  ["::1", 128], // loopback
  ["64:ff9b::", 96], // NAT64 (wraps an IPv4 address)
  ["64:ff9b:1::", 48], // local-use NAT64
  ["100::", 64], // discard-only
  ["2001::", 23], // IETF protocol assignments, Teredo
  ["2001:db8::", 32], // documentation
  ["2002::", 16], // 6to4 (wraps an IPv4 address)
  ["fc00::", 7], // unique local
  ["fe80::", 10], // link-local
  ["fec0::", 10], // site-local (deprecated)
  ["ff00::", 8], // multicast
];

for (const [prefix, bits] of BLOCKED_V4) blocked.addSubnet(prefix, bits, "ipv4");
for (const [prefix, bits] of BLOCKED_V6) blocked.addSubnet(prefix, bits, "ipv6");

/** IPv4-mapped IPv6 (::ffff:a.b.c.d or ::ffff:hhhh:hhhh) -> dotted IPv4, else null. */
function unmapV4(address: string): string | null {
  const lower = address.toLowerCase();
  const dotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(lower);
  if (dotted) return dotted[1];
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (hex) {
    const hi = parseInt(hex[1], 16);
    const lo = parseInt(hex[2], 16);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  return null;
}

/** True when an IP address must never be contacted. Unparseable input is blocked. */
export function isBlockedAddress(rawAddress: string): boolean {
  const address = rawAddress.replace(/^\[|\]$/g, "").split("%")[0];
  const family = net.isIP(address);
  if (family === 4) return blocked.check(address, "ipv4");
  if (family === 6) {
    const mapped = unmapV4(address);
    if (mapped) return blocked.check(mapped, "ipv4");
    return blocked.check(address, "ipv6");
  }
  return true;
}

const INTERNAL_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".intranet",
  ".lan",
  ".home",
  ".corp",
  ".home.arpa",
  ".onion",
];

/**
 * Parse and vet a user-supplied URL. Throws ApiError for anything that is not
 * a plain http(s) URL pointing at a public host on a standard port.
 */
export function assertPublicHttpUrl(raw: string): URL {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_URL_LENGTH) {
    throw new ApiError("INVALID_URL", "That doesn't look like a valid link.");
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ApiError("INVALID_URL", "That doesn't look like a valid link.");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ApiError("INVALID_URL", "Only http and https links are supported.");
  }
  if (url.username || url.password) {
    throw new ApiError("BLOCKED_URL", "Links containing credentials are not allowed.");
  }
  if (url.port && url.port !== "80" && url.port !== "443") {
    throw new ApiError("BLOCKED_URL", "Links on non-standard ports are not allowed.");
  }

  // WHATWG URL parsing has already normalised exotic IPv4 forms (0x7f.1, 2130706433).
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) throw new ApiError("INVALID_URL", "That link has no host name.");

  const literal = host.replace(/^\[|\]$/g, "");
  if (net.isIP(literal)) {
    if (isBlockedAddress(literal)) {
      throw new ApiError("BLOCKED_URL", "That address is not allowed.");
    }
    return url;
  }

  if (
    host === "localhost" ||
    !host.includes(".") ||
    INTERNAL_SUFFIXES.some((suffix) => host.endsWith(suffix))
  ) {
    throw new ApiError("BLOCKED_URL", "That address is not allowed.");
  }

  return url;
}

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | dns.LookupAddress[],
  family?: number,
) => void;

/**
 * Drop-in replacement for dns.lookup that refuses any host name resolving to a
 * blocked address. Used as the `lookup` option of http(s).request, so the check
 * happens on the exact address the socket connects to.
 */
export function pinnedLookup(
  hostname: string,
  options: dns.LookupOptions | number | LookupCallback,
  maybeCallback?: LookupCallback,
): void {
  const callback = (typeof options === "function" ? options : maybeCallback) as LookupCallback;
  const opts: dns.LookupOptions =
    typeof options === "object" && options !== null
      ? options
      : typeof options === "number"
        ? { family: options }
        : {};

  dns.lookup(hostname, { ...opts, all: true }, (err, result) => {
    if (err) return callback(err, []);
    const addresses = result as dns.LookupAddress[];
    if (addresses.length === 0 || addresses.some((entry) => isBlockedAddress(entry.address))) {
      const blockedError: NodeJS.ErrnoException = new Error(
        `Refusing to connect to ${hostname}: resolves to a non-public address`,
      );
      blockedError.code = "EBLOCKED";
      return callback(blockedError, []);
    }
    if (opts.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
}
