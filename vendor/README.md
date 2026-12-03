# Mediabunny 1.65.1 (MPL-2.0)

- Upstream: https://github.com/Vanilagy/mediabunny
- Documentation: https://mediabunny.dev/guide/converting-media-files
- Exact package/source URL: https://registry.npmjs.org/mediabunny/-/mediabunny-1.65.1.tgz
- `mediabunny-1.65.1.min.js` is the **unmodified** package `dist/bundles/mediabunny.min.cjs`, renamed `.js`. It is already a classic browser bundle exposing `Mediabunny`; its optional CommonJS export also enables Node metadata tests. No generated wrapper or library modifications.
- `mediabunny-1.65.1.source.tgz` is the complete original npm package, including its TypeScript source. Source Code Form is available locally under MPL-2.0 (and at the exact package URL above). No install scripts were run.
- License and copyright notices are preserved in the bundle and `mediabunny-LICENSE.txt`. **This release is MPL-2.0, not MIT.** LockIn integration lives separately in `js/video-import.js`.
- Exact artifact byte counts and SHA256: `mediabunny.json`.

The optimizer reads a user-selected local Blob, uses native WebCodecs and this package's demux/conversion/mux APIs. No runtime CDN, network source/upload, homemade codec/muxer, ffmpeg.wasm or paid service. Source archive is not precached by the service worker. Its absence does not affect runtime but it must remain available with distribution for source/license transparency.
