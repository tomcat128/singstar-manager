#!/usr/bin/env bash
# Richtet einen RunPod-Server (Vorlage "RunPod PyTorch") für upscale.py ein.
# Läuft auf dem Server, wird von runpod-upscale.sh aufgerufen. Mehrfach aufrufbar.
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v ffmpeg >/dev/null || ! command -v rsync >/dev/null; then
  echo "Installiere ffmpeg und rsync ..."
  apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq ffmpeg rsync >/dev/null
fi
encoders=$(ffmpeg -hide_banner -encoders 2>/dev/null)
grep -q libx264 <<<"$encoders" || { echo "ffmpeg ohne libx264" >&2; exit 1; }

python3 -c "import numpy" 2>/dev/null || python3 -m pip install -q numpy

# Modelle mit Prüfsumme (Stand 16.12.2026)
mkdir -p models
while read -r sha name url; do
  if [ ! -f "models/$name" ] || ! echo "$sha  models/$name" | sha256sum -c --status; then
    echo "Lade $name ..."
    curl -fsSL -o "models/$name" "$url"
    echo "$sha  models/$name" | sha256sum -c --quiet
  fi
done <<'EOF'
8dc7edb9ac80ccdc30c3a5dca6616509367f05fbc184ad95b731f05bece96292 realesr-general-x4v3.pth https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesr-general-x4v3.pth
1641f8c4464b9f097c9fdda5589273713f67cf59f3d909e0bd688f0cee269dca realesr-general-wdn-x4v3.pth https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesr-general-wdn-x4v3.pth
008646e761f0e67cb77f0c6c44cfe3c3e5a05d9d9465311b9681ca650ce030db flownet_v4.6.pkl https://github.com/HolyWu/vs-rife/releases/download/model/flownet_v4.6.pkl
EOF

python3 - <<'EOF'
import torch
if not torch.cuda.is_available():
    raise SystemExit("PyTorch findet keine CUDA-Grafikkarte")
print(f"OK: PyTorch {torch.__version__}, {torch.cuda.get_device_name(0)}")
EOF
