# Local HEIC/HEIF decoder

The browser runs libheif 1.23.7 with libde265 1.1.3 in one disposable Worker.
The bridge accepts HEVC-coded still images and HEVC grids. It rejects image
sequences, unsupported item types and unsupported HDR color encodings. AVIF,
GIF, BMP and video are outside this local feature. The bridge checks signalled
dimensions, libheif checks coded dimensions before invoking libde265, and the
bridge compares the decoded plane to the signalled display size. The original
file stays available for download. The browser encodes separate PNG display
derivatives from bounded RGBA output.

The implementation uses one single-threaded decode per tab. The Worker stops
on cancellation, when startup exceeds 45 seconds, or after 15 seconds of decoding. The container and decoder enforce 10 MiB
input, 8192 pixels per edge, 24 million source pixels, 256 items, 128 tiles,
224 MiB of libheif-accounted memory, and 320 MiB maximum Wasm memory.
Preview output is limited to 768 pixels for thumbnails and 3072 pixels for
the viewer, with the displayed and original dimensions shown when they differ.

## Source, security and relinking

- [libheif 1.23.7 security release](https://github.com/strukturag/libheif/releases/tag/v1.23.7)
- [libde265 1.1.3](https://github.com/strukturag/libde265/releases/tag/v1.1.3)
- [Build recipes and patches for the decoder archives](https://github.com/ai-ecoverse/homescoop/tree/8a4b62d61afe69210b206ab51c0669f57b8480b1/packages/libheif)
- [LGPL, GPL, and other license texts](./THIRD-PARTY-NOTICES.txt)

The pinned development package `@ai-ecoverse/wasm-libheif@1.23.7-1` supplies
the static libraries and headers only. Rebuild or relink using the corresponding
library sources above, Node 24.22.1, and Emscripten 4.0.23:

```sh
npm ci
bash lib/assets/heif-decoder/build.sh
```

Set `HEIF_ARCHIVES` to a compatible package layout to relink against modified
libraries. The publicly available application bridge is `decode.c`. Its
generated Emscripten glue and Wasm are checked in so normal app builds do not
download a compiler or compile dependencies. App builds publish the fingerprinted
Wasm separately as a client asset. The Worker verifies the content type and
digest before instantiation. CI exercises the checked-in Wasm
against synthetic photos generated with Apple Image I/O.

HEIF is a local browser format here. A later Storage format upgrade requires
its own upload, validation, Verifier, and access-control acceptance.
