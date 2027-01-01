# Third-party notices

These files are not under the PolyForm licence of this repository. They keep the licence of the projects they come from, which is MIT except for the fonts.

## urbit/urbit

`desk/lib/dbug.hoon`, `default-agent.hoon`, `skeleton.hoon` and `test.hoon` in the same folder, and `bill.hoon`, `hoon.hoon`, `json.hoon`, `kelvin.hoon`, `mime.hoon`, `noun.hoon` and `txt.hoon` in `desk/mar/`.

```
The MIT License (MIT)

Copyright (c) 2015 Urbit

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## tloncorp/tlon-apps

`desk/lib/test-agent.hoon`.

```
The MIT License (MIT)

Copyright (c) 2022-present Tlon Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

```

## hoon-test-kit

Everything in `scripts/hoon-test-kit/`. Its licence is in that folder.

## Photo libraries

Kinora calls these programs. It does not include them.

- libvips (LGPL 2.1 or later), run as `vips` and `vipsheader` to make thumbnails. It is installed by the owner.
- SigLIP 2 base patch16 224, by Google, as ONNX files from `onnx-community/siglip2-base-patch16-224-ONNX` at revision `dedd1e35000301332db9d8d769b3c0f9d5af72ad` (Apache License 2.0). `scripts/photo-ai.sh` fetches it, and only when the owner runs that script.
- onnxruntime 1.32.0 (MIT), tokenizers 1.0.1 (Apache License 2.0), numpy 2.6.0 (BSD 3-Clause) and Pillow 13.0.0 (MIT-CMU), installed from PyPI by the same script into `<data>/ai/venv`.

## Fonts

Space Grotesk and IBM Plex Mono, in `site/fonts/` and `client/src/fonts/`, are under the SIL Open Font License 1.1. The licence texts are in `site/fonts/` and `client/public/fonts/`, so they travel with the website and with both builds of the client.
