# Third-Party Notices

FabPoser is in the research and initial implementation stage. This file records upstream attribution obligations for planned adaptations. Update it as dependencies and model assets are actually integrated.

## Tiefling

FabPoser plans to adapt portions of the Tiefling renderer and workflow:

- Project: https://github.com/combatwombat/tiefling
- Inspected revision: 90095524e6f7b7b806e67a7379054c66d1b64a44
- Original author notice: Copyright (c) 2024 Robert Gerlach
- License: MIT
- Original source paths inspected:
  - site/public/js/tiefling/tiefling.js
  - site/public/js/worker.js
  - site/public/js/main.js

MIT License text:

    MIT License

    Copyright (c) 2024 Robert Gerlach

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

No Tiefling source code has been copied into the FabPoser application by this documentation change. When code is adapted, retain this notice and add source/provenance comments to the applicable modules.

## Other planned components

| Component | Planned role | Notice / license action |
|---|---|---|
| Three.js | Viewport and renderer | MIT notice |
| ONNX Runtime Web | Browser/WebView inference | MIT notice |
| Depth Anything V2 Small weights | Generic depth model | Apache-2.0 model notice, exact checkpoint/revision |
| DepthAnything-on-Browser | ONNX model preprocessing or model adaptation reference | MIT notice if code is adapted |
| See-through | Anime-specific layer decomposition | Apache-2.0 code notice, plus separate notice/conditions for each model checkpoint and inherited weights |
| FigCraft | External UI design/prototyping tool | Not a runtime dependency; no code bundling implied |

Do not treat a project's source-code license as the license for its model weights, datasets, training data, bundled binaries, sample artwork or third-party dependencies. Record exact versions, hashes, license files and distribution decisions in the model/dependency registry before shipping.
