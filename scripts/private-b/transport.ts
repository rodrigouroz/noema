import { lookup } from "node:dns/promises";
import { get } from "node:https";
import { isIPv4, BlockList } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { createHash } from "node:crypto";
import { publicUrl } from "./catalog";

// Only pinned public IPv4 on the exact editorial host. No proxy, credentials,
// cookie jar, automatic redirects, decompression or DNS lookup by the socket.
const special = new BlockList();
for (const range of [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.0.2.0/24",
  "192.88.99.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "198.51.100.0/24",
  "203.0.113.0/24",
  "224.0.0.0/3",
]) {
  const [address, prefix] = range.split("/");
  special.addSubnet(address, Number(prefix));
}
export function pin(addresses: string[]) {
  if (
    !addresses.length ||
    addresses.some((a) => !isIPv4(a) || special.check(a))
  )
    throw Error("Non-public address");
  return addresses[0];
}
export const hash = (s: string | Uint8Array) =>
  createHash("sha256").update(s).digest("hex");
export type Kind =
  "robots" | "feed" | "listing" | "article" | "primary" | "terms";
const cap = {
  robots: 512000,
  feed: 5 * 1024 ** 2,
  listing: 2 * 1024 ** 2,
  article: 3 * 1024 ** 2,
  primary: 1024 ** 2,
  terms: 2 * 1024 ** 2,
};
const mime = {
  robots: /^text\/plain$/,
  article: /^(?:text\/html|application\/xhtml\+xml)$/,
  listing: /^text\/html$/,
  terms: /^text\/html$/,
  feed: /^(?:text\/(?:plain|xml|rss\+xml)|application\/(?:rss\+xml|atom\+xml|xml))$/,
  primary: /^application\/(?:json|[a-z0-9.-]+\+json)$/,
};
export interface Snapshot {
  url: string;
  at: string;
  status: number;
  type?: string;
  bytes?: number;
  hash?: string;
  reason?: string;
  body?: string;
  redirect?: string;
  directives?: string;
  modified?: string;
}
export function decode(bytes: Buffer, type: string, kind: Kind) {
  if (bytes.length > cap[kind]) throw Error("Size limit");
  if (!mime[kind].test(type.toLowerCase().split(";")[0].trim()))
    throw Error("Unexpected type");
  const charset = type.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1] ?? "utf-8";
  if (!/^(?:utf-?8|iso-8859-1|windows-1252|us-ascii)$/i.test(charset))
    throw Error("Unknown encoding");
  return new TextDecoder(charset, { fatal: true }).decode(bytes);
}

export async function getOne(raw: string, kind: Kind): Promise<Snapshot> {
  const url = publicUrl(raw);
  const at = new Date().toISOString();
  const signal = AbortSignal.timeout(14000);
  const stopped = new Promise<never>((_, reject) =>
    signal.addEventListener("abort", () => reject(Error("Timeout")), {
      once: true,
    }),
  );
  const dns = await Promise.race([
    lookup(url.hostname, { family: 4, all: true }),
    stopped,
  ]);
  const address = pin(dns.map((x) => x.address));
  return new Promise((resolve, reject) => {
    const req = get(
      url,
      {
        agent: false,
        signal,
        family: 4,
        lookup: (_, __, cb) => cb(null, address, 4),
        servername: url.hostname,
        rejectUnauthorized: true,
        maxHeaderSize: 32768,
        headers: {
          "user-agent": "Noema/1.0",
          "accept-encoding": "identity",
          "accept-language": "es-AR,es;q=0.9",
          accept:
            kind === "robots"
              ? "text/plain"
              : kind === "primary"
                ? "application/json"
                : kind === "feed"
                  ? "application/rss+xml, application/atom+xml, application/xml, text/xml"
                  : "text/html",
        },
      },
      (res) => {
        const status = res.statusCode ?? 0,
          type = res.headers["content-type"] ?? "";
        const meta: Snapshot = {
          url: url.href,
          at,
          status,
          type,
          directives: String(res.headers["x-robots-tag"] ?? "").slice(0, 500),
          modified: res.headers["last-modified"],
        };
        const stop = (reason: string) => {
          resolve({ ...meta, reason });
          res.destroy();
        };
        if (status !== 200) {
          if ([301, 302, 303, 307, 308].includes(status))
            meta.redirect = res.headers.location;
          return stop("HTTP " + status);
        }
        if (!mime[kind].test(type.toLowerCase().split(";")[0].trim()))
          return stop("Unexpected type");
        if (!/^(identity)?$/i.test(res.headers["content-encoding"] ?? ""))
          return stop("Encoded response");
        if (Number(res.headers["content-length"]) > cap[kind])
          return stop("Size limit");
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("error", reject);
        res.on("data", (b: Buffer) => {
          total += b.length;
          if (total > cap[kind]) return stop("Size limit");
          chunks.push(b);
        });
        res.on("end", () => {
          if (!res.complete) return stop("Truncated response");
          const bytes = Buffer.concat(chunks);
          try {
            resolve({
              ...meta,
              bytes: bytes.length,
              hash: hash(bytes),
              body: decode(bytes, type, kind),
            });
          } catch {
            stop("Decode failed");
          }
        });
      },
    );
    req.on("error", reject);
  });
}

export function failure(url: string, error: unknown): Snapshot {
  const code = String((error as NodeJS.ErrnoException)?.code ?? "");
  const msg = error instanceof Error ? error.message : "";
  const reason = /^[A-Z][A-Z0-9_]{2,60}$/.test(code)
    ? code
    : [
          "Invalid URL",
          "Not an article",
          "Outside catalog",
          "Non-public address",
          "Timeout",
        ].includes(msg)
      ? msg
      : "Fetch failed";
  return { url, status: 0, at: new Date().toISOString(), reason };
}

// Serial per host. Only a small fixed number of hosts at once.
export async function byHost<T extends { url: string }, U>(
  jobs: T[],
  run: (job: T) => Promise<U>,
) {
  const groups = new Map<string, T[]>();
  for (const job of jobs) {
    const host = publicUrl(job.url).hostname;
    if (!groups.has(host)) groups.set(host, []);
    groups.get(host)!.push(job);
  }
  const queue = [...groups.values()];
  const out: U[] = [];
  async function work() {
    let batch: T[] | undefined;
    while ((batch = queue.shift()))
      for (const job of batch) out.push(await run(job));
  }
  await Promise.all(Array.from({ length: 4 }, work));
  return out;
}

export function limitedRead(fetchOne = getOne) {
  const last = new Map<string, number>(),
    stopped = new Set<string>(),
    pending = new Set<string>();
  let requests = 0;
  return async (
    raw: string,
    kind: Kind,
    minDelay = 1500,
  ): Promise<Snapshot> => {
    const { hostname } = publicUrl(raw);
    if (
      stopped.has(hostname) ||
      requests >= 500 ||
      pending.has(hostname) ||
      pending.size >= 4 ||
      minDelay > 60000
    )
      return {
        url: raw,
        at: new Date().toISOString(),
        status: 0,
        reason: stopped.has(hostname) ? "Host paused" : "Request limit",
      };
    pending.add(hostname);
    requests++;
    try {
      const remaining =
        (last.get(hostname) ?? 0) + Math.max(1500, minDelay) - Date.now();
      if (remaining > 0) await delay(remaining);
      const result = await fetchOne(raw, kind);
      if ([401, 403, 429, 451, 503].includes(result.status))
        stopped.add(hostname);
      return result;
    } catch (err) {
      return failure(raw, err);
    } finally {
      last.set(hostname, Date.now());
      pending.delete(hostname);
    }
  };
}
