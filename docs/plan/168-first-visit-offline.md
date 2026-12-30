# 168. Shared examples on the first offline reload

A fresh browser can open a shared video before the service worker finishes installing. The worker keeps the app and its two default examples, but it never sees the request for the video. Reloading the same link without a network can then leave the stage blank.

1. Reproduce the order in a fresh browser by waiting until the shared example draws before allowing worker registration.
2. Track the bundled examples that start opening before the worker takes control. Use the existing list of bundled files and deduplicate repeated choices. A new selection can still be loading when installation finishes, so the address bar might name the previous file. Keep installation and the first draw independent of this request. Leave local files and other URLs alone.
3. Have the player start with network bytes and seek into a range served by the worker. Keep the video readable by the filters during that switch.
4. Check that both pictures and whole videos reopen offline. Stop guessing which random example to preload. The guess is independent of the next random choice and can fail offline even if the browser still reports a connection. Keep the default image ready. Recheck the original startup example, file sharing and the published site.
