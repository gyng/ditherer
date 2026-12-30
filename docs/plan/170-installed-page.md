# 170. Opening the app after an update

GitHub Pages lets a browser reuse the home page for ten minutes. During an
upgrade the service worker can already have a newer copy of `index.html`.
The browser can still answer a navigation to the home page or an example
link with the earlier HTML and references to files that have gone away.

1. Reproduce an upgrade with an earlier home page in the HTTP cache. Check
   ordinary navigation, a link with a query and an offline visit.
2. Prefer the installed page when the fetched page has an earlier
   Last-Modified date. Keep taking newer pages and preserve the existing
   behavior when dates are missing. Avoid another request on every visit.
3. Keep the waiting worker out of the active tab. Verify a returning
   visitor's preferences and link after all earlier tabs close.
