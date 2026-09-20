# GodsZealot.com

A single document, hosted at its own address: [God's Binding Contract](https://godszealot.com/),
recognized as binding by the Cosmic Government.

The page is one self-contained `index.html` with no build step, and `server.js` is a
zero-dependency Node host that serves it at root and nowhere else — so the document people
are told to save always has exactly one URL.

## Run

```sh
npm start              # http://localhost:3000
```

## Deploy

```sh
CANONICAL_HOST=godszealot.com FORCE_HTTPS=1 PORT=8080 node server.js
```

| Variable         | Default   | Effect                                                     |
| ---------------- | --------- | ---------------------------------------------------------- |
| `PORT`           | `3000`    | Listen port                                                 |
| `HOST`           | `0.0.0.0` | Listen address                                              |
| `DOC`            | `index.html` | Document to serve at `/`                                 |
| `CANONICAL_HOST` | unset     | Redirect any other Host to this one                         |
| `FORCE_HTTPS`    | unset     | Redirect on `X-Forwarded-Proto: http`, send HSTS            |
| `QUIET`          | unset     | Silence the access log                                      |

The server speaks plain HTTP and does not terminate TLS. Put nginx, Caddy or a CDN in front
of it and let that hold the certificate; `FORCE_HTTPS=1` reads `X-Forwarded-Proto` from the
proxy. Set it only once a certificate is actually serving, or visitors get redirected to a
scheme the host cannot answer.

## Routes

| Path           | Response                                                    |
| -------------- | ----------------------------------------------------------- |
| `/`            | The contract                                                 |
| `/index.html`  | 301 to `/`                                                   |
| `/favicon.ico` | The page's star, decoded from its own `<link>` data URI       |
| `/robots.txt`  | Generated, pointing at the sitemap                            |
| `/sitemap.xml` | Generated, one entry: the [contract at root](https://godszealot.com/) |
| `/health`      | `ok`                                                          |
| anything else  | 404                                                           |

## Notes

Brotli and gzip are precomputed once at boot and served by negotiation, with an ETag for
conditional GETs. The `Content-Security-Policy` is pinned to this exact page: the inline
`<style>` and `<script>` are allowed by SHA-256 hash, with no `unsafe-inline` anywhere, and
the hashes are recomputed whenever `index.html` changes on disk — so editing the page can
never silently break the policy.

## License

Apache 2.0. The license covers the server code; it makes no claim on the contract itself.
