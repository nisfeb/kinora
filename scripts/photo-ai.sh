#!/usr/bin/env bash
# Sets up the AI of photo search (docs/PHOTOS.md): a Python venv with pinned packages in <data>/ai/venv, and the
# SigLIP 2 model and a nudity model (both Apache 2.0) at pinned revisions in <data>/ai/model. Every model file is checked by SHA-256.
# Needs python3 (3.10 or newer), curl and sha256sum. The gateway never goes online for it.
#   scripts/photo-ai.sh <the data folder of the gateway>
set -euo pipefail
data=${1:?usage: scripts/photo-ai.sh <the data folder of the gateway>}
ai=$data/ai
REV=dedd1e35000301332db9d8d769b3c0f9d5af72ad
BASE=https://huggingface.co/onnx-community/siglip2-base-patch16-224-ONNX/resolve/$REV
NUDITY=https://huggingface.co/AdamCodd/vit-base-nsfw-detector/resolve/8587de998f441aac03fdd57a85d2e4cb808c7d64
# address | name here | SHA-256
FILES=(
  "$BASE/onnx/vision_model.onnx|vision_model.onnx|c0573e3f4140c3a7c4e9cc5912bd6b26a033b46a6a8e8af26cbea262b163bcad"
  "$BASE/onnx/text_model_quantized.onnx|text_model_quantized.onnx|3a0603d3a00c05a80a6ded4743c16aaac7b1e62cdcc7e362e7ce418659b96400"
  "$BASE/tokenizer.json|tokenizer.json|cb9140fae3ac5122c972d37adf83e1248471a38147ad76f8215c8872c6fd8322"
  "$NUDITY/onnx/model.onnx|nudity_model.onnx|dce8f5af8509fee39c453b78a66076ead5c97321ddcee0ddfa16f67dc8286384"
)

mkdir -p -m 700 "$ai"
if [ ! -x "$ai/venv/bin/python" ]; then
  python3 -m venv "$ai/venv"
fi
"$ai/venv/bin/python" -m pip install --quiet --disable-pip-version-check onnxruntime==1.32.0 tokenizers==1.0.1 numpy==2.6.0 pillow==13.0.0

if [ -d "$ai/model" ]; then
  ok=1
  for f in "${FILES[@]}"; do IFS='|' read -r _ name sum <<<"$f"; echo "$sum  $ai/model/$name" | sha256sum --check --status || ok=0; done
  if [ $ok = 1 ]; then echo "The models are there and checked."; exit 0; fi
fi

# into a new empty folder on the same disk, checked, and only then moved into place
tmp=$(mktemp -d "$ai/download.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
for f in "${FILES[@]}"; do
  IFS='|' read -r path name sum <<<"$f"
  curl --fail --location --proto '=https' --tlsv1.2 --silent --show-error --output "$tmp/$name" "$path"
  echo "$sum  $tmp/$name" | sha256sum --check --status || { echo "$name is not the file that was expected (SHA-256)." >&2; exit 1; }
done
rm -rf "$ai/model"
mv "$tmp" "$ai/model"
trap - EXIT
chmod 755 "$ai/model"
echo "Done. The gateway uses the AI when it next needs it."
