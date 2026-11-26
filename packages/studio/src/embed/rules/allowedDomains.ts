/** leadingWww is the `www.` the API drops from an allowed-domain entry before reading its host. */
const leadingWww = /^www\./;

/**
 * loopbackIpv4 is an IPv4 address in 127.0.0.0/8, written as four decimal bytes with no leading
 * zero, the only spelling the API reads as an address.
 */
const loopbackIpv4 = /^127(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

/** ipv6Text is what an IPv6 address may be written with, an embedded IPv4 included. */
const ipv6Text = /^[0-9a-f:.]+$/;

/**
 * loopbackIpv6 is the loopback as the URL parser writes an IPv6 address back: `::1` itself, or
 * an IPv4 address of 127.0.0.0/8 mapped into IPv6.
 */
const loopbackIpv6 = /^\[(?:::1|::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4})\]$/;

/**
 * isLoopbackHost reports whether a host, with no brackets and no port, names the machine it is
 * read on: `localhost` or a name under it, which a browser resolves to the loopback, or a
 * loopback address.
 */
const isLoopbackHost = (host: string): boolean => {
  if (host === "localhost" || host.endsWith(".localhost") || loopbackIpv4.test(host)) {
    return true;
  }

  if (!host.includes(":") || !ipv6Text.test(host)) {
    return false;
  }

  // The URL parser writes an IPv6 address in its one shortest form, so every spelling of the
  // loopback reads the same.
  try {
    return loopbackIpv6.test(new URL(`http://[${host}]`).hostname);
  } catch {
    return false;
  }
};

/**
 * isLoopbackDomain reports whether an entry of an organization's allowed domains names a loopback
 * host, whatever its port: `localhost`, a name ending in `.localhost`, an IPv4 address in
 * 127.0.0.0/8, or `::1`. Letter case and a leading `www.` are ignored, as the API reads an entry.
 *
 * Such an entry admits only pages served from the visitor's own machine, a developer's server,
 * so the API does not count it toward the organization's `allowed-domains` limit, and a list
 * holding such entries alone lets the publishable key and the embedded map work on no live site.
 *
 * @param entry An allowed-domain entry, `host[:port]` or `[ipv6][:port]`.
 * @returns True for `localhost:5173`, `app.localhost`, `127.0.0.1:4173` and `[::1]:3000`; false
 *   for `maps.example.com` and `localhost.example.com`.
 */
export const isLoopbackDomain = (entry: string): boolean => {
  const text = entry.toLowerCase().replace(leadingWww, "");

  if (text.startsWith("[")) {
    const close = text.indexOf("]");
    const rest = close === -1 ? "" : text.slice(close + 1);

    return (
      close !== -1 && (rest === "" || rest.startsWith(":")) && isLoopbackHost(text.slice(1, close))
    );
  }

  // One colon parts a host from its port; more than one is an IPv6 address written bare.
  const colons = text.split(":").length - 1;

  return isLoopbackHost(colons === 1 ? text.slice(0, text.indexOf(":")) : text);
};
