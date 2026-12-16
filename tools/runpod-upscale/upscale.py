#!/usr/bin/env python3
"""Song-Videos hochskalieren (Real-ESRGAN) und auf 60 fps bringen (RIFE 4.6).

Läuft auf einem gemieteten Server mit Nvidia-Grafikkarte (RunPod), ohne Vulkan:
beide Netze laufen in PyTorch mit CUDA. Gleiche Modelle und Einstellungen wie
auf dem DeskMini (siehe docs/video-upscaling.md):

  - Real-ESRGAN realesr-general-x4v3 (x4), danach auf die Zielgröße verkleinert
    (Standard: doppelte Größe, höchstens 1280 breit, ~16:9 wird 1280x720)
  - RIFE v4.6, Quell-Bildrate -> 60 fps
  - H.264, CRF 18, preset slow, BT.709, ohne Tonspur

Aufruf:
  upscale.py EIN.mp4 AUS.mp4 [--size 1280x672]
  upscale.py EIN_ORDNER AUS_ORDNER      (alle *.mp4, Unterordner werden gespiegelt)

Fertige Ausgaben werden übersprungen; ein abgebrochener Lauf kann also einfach
neu gestartet werden. Für einen Test ohne Grafikkarte: --cpu.

Netz-Code übernommen aus:
  - Real-ESRGAN, SRVGGNetCompact (BSD-3-Clause), github.com/xinntao/Real-ESRGAN
  - vs-rife, IFNet_HDv3_v4_6 + warplayer (MIT), github.com/HolyWu/vs-rife
    (RIFE: github.com/hzwer/Practical-RIFE, MIT)
"""

import argparse
import json
import math
import os
import queue
import subprocess
import sys
import threading
import time
from fractions import Fraction
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

MODEL_DIR = Path(os.environ.get("UPSCALE_MODEL_DIR", Path(__file__).resolve().parent / "models"))
ESRGAN_WEIGHTS = "realesr-general-x4v3.pth"
ESRGAN_WDN_WEIGHTS = "realesr-general-wdn-x4v3.pth"
RIFE_WEIGHTS = "flownet_v4.6.pkl"
PRE_PAD = 10  # wie RealESRGANer: Rand rechts/unten spiegeln, gegen Randfehler


# --------------------------------------------------------------------------
# Real-ESRGAN: SRVGGNetCompact (aus Real-ESRGAN, ohne basicsr-Abhängigkeit)
# --------------------------------------------------------------------------
class SRVGGNetCompact(nn.Module):
    def __init__(self, num_in_ch=3, num_out_ch=3, num_feat=64, num_conv=32, upscale=4):
        super().__init__()
        self.upscale = upscale
        self.body = nn.ModuleList()
        self.body.append(nn.Conv2d(num_in_ch, num_feat, 3, 1, 1))
        self.body.append(nn.PReLU(num_parameters=num_feat))
        for _ in range(num_conv):
            self.body.append(nn.Conv2d(num_feat, num_feat, 3, 1, 1))
            self.body.append(nn.PReLU(num_parameters=num_feat))
        self.body.append(nn.Conv2d(num_feat, num_out_ch * upscale * upscale, 3, 1, 1))
        self.upsampler = nn.PixelShuffle(upscale)

    def forward(self, x):
        out = x
        for layer in self.body:
            out = layer(out)
        out = self.upsampler(out)
        return out + F.interpolate(x, scale_factor=self.upscale, mode="nearest")


def load_esrgan_state(path):
    sd = torch.load(path, map_location="cpu", weights_only=True)
    if "params_ema" in sd:
        return sd["params_ema"]
    return sd.get("params", sd)


# --------------------------------------------------------------------------
# RIFE 4.6: IFNet (aus vs-rife IFNet_HDv3_v4_6.py und warplayer.py)
# --------------------------------------------------------------------------
def warp(ten_input, ten_flow, ten_flow_div, backwarp_ten_grid):
    dtype = ten_input.dtype
    ten_input = ten_input.to(torch.float)
    ten_flow = ten_flow.to(torch.float)
    ten_flow = torch.cat([ten_flow[:, 0:1] / ten_flow_div[0], ten_flow[:, 1:2] / ten_flow_div[1]], 1)
    g = (backwarp_ten_grid + ten_flow).permute(0, 2, 3, 1)
    return F.grid_sample(ten_input, g, mode="bilinear", padding_mode="border", align_corners=True).to(dtype)


def conv(in_planes, out_planes, kernel_size=3, stride=1, padding=1, dilation=1):
    return nn.Sequential(
        nn.Conv2d(in_planes, out_planes, kernel_size, stride, padding, dilation=dilation, bias=True),
        nn.LeakyReLU(0.2, True),
    )


class ResConv(nn.Module):
    def __init__(self, c, dilation=1):
        super().__init__()
        self.conv = nn.Conv2d(c, c, 3, 1, dilation, dilation=dilation, groups=1)
        self.beta = nn.Parameter(torch.ones((1, c, 1, 1)), requires_grad=True)
        self.relu = nn.LeakyReLU(0.2, True)

    def forward(self, x):
        return self.relu(self.conv(x) * self.beta + x)


class IFBlock(nn.Module):
    def __init__(self, in_planes, c=64):
        super().__init__()
        self.conv0 = nn.Sequential(conv(in_planes, c // 2, 3, 2, 1), conv(c // 2, c, 3, 2, 1))
        self.convblock = nn.Sequential(*[ResConv(c) for _ in range(8)])
        self.lastconv = nn.Sequential(nn.ConvTranspose2d(c, 4 * 6, 4, 2, 1), nn.PixelShuffle(2))

    def forward(self, x, flow=None, scale=1):
        x = F.interpolate(x, scale_factor=1.0 / scale, mode="bilinear")
        if flow is not None:
            flow = F.interpolate(flow, scale_factor=1.0 / scale, mode="bilinear") / scale
            x = torch.cat((x, flow), 1)
        feat = self.convblock(self.conv0(x))
        tmp = F.interpolate(self.lastconv(feat), scale_factor=scale, mode="bilinear")
        return tmp[:, :4] * scale, tmp[:, 4:5]


class IFNet(nn.Module):
    def __init__(self):
        super().__init__()
        self.block0 = IFBlock(7, c=192)
        self.block1 = IFBlock(8 + 4, c=128)
        self.block2 = IFBlock(8 + 4, c=96)
        self.block3 = IFBlock(8 + 4, c=64)
        self.scale_list = [8, 4, 2, 1]

    def forward(self, img0, img1, timestep, ten_flow_div, backwarp_ten_grid):
        img0 = img0.clamp(0.0, 1.0)
        img1 = img1.clamp(0.0, 1.0)
        warped_img0, warped_img1 = img0, img1
        flow = mask = None
        for i, block in enumerate([self.block0, self.block1, self.block2, self.block3]):
            if flow is None:
                flow, mask = block(torch.cat((img0, img1, timestep), 1), None, scale=self.scale_list[i])
            else:
                f0, m0 = block(
                    torch.cat((warped_img0, warped_img1, timestep, mask), 1), flow, scale=self.scale_list[i]
                )
                flow = flow + f0
                mask = mask + m0
            warped_img0 = warp(img0, flow[:, :2], ten_flow_div, backwarp_ten_grid)
            warped_img1 = warp(img1, flow[:, 2:4], ten_flow_div, backwarp_ten_grid)
        mask = torch.sigmoid(mask)
        return warped_img0 * mask + warped_img1 * (1 - mask)


# --------------------------------------------------------------------------
# Hilfsfunktionen
# --------------------------------------------------------------------------
def probe(path):
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
         "stream=width,height,avg_frame_rate,r_frame_rate,nb_frames:format=duration",
         "-of", "json", str(path)],
        check=True, capture_output=True, text=True,
    ).stdout
    info = json.loads(out)
    s = info["streams"][0]
    fps = None
    for key in ("avg_frame_rate", "r_frame_rate"):
        try:
            f = Fraction(s[key])
            if f > 0:
                fps = f
                break
        except (KeyError, ValueError, ZeroDivisionError):
            pass
    if fps is None:
        raise RuntimeError(f"{path}: Bildrate nicht lesbar")
    duration = float(info.get("format", {}).get("duration", 0) or 0)
    return int(s["width"]), int(s["height"]), fps, duration


def default_size(w, h, max_w=1280):
    """Doppelte Größe; breiter als max_w wird verkleinert; fast 16:9 wird 1280x720."""
    tw, th = 2 * w, 2 * h
    if tw > max_w:
        tw = max_w
        th = round(max_w * h / w / 2) * 2
    if tw == 1280 and abs(th - 720) <= 4:
        th = 720
    return tw, th


def parse_size(text):
    w, h = text.lower().split("x")
    return int(w), int(h)


def fmt_time(seconds):
    seconds = int(seconds)
    return f"{seconds // 3600}:{seconds // 60 % 60:02d}:{seconds % 60:02d}"


class Models:
    def __init__(self, device, denoise):
        self.device = device
        self.dtype = torch.half if device.type == "cuda" else torch.float

        sd = load_esrgan_state(MODEL_DIR / ESRGAN_WEIGHTS)
        if denoise != 1.0:
            # wie Real-ESRGAN --denoise_strength: Mischung mit dem "wdn"-Modell
            sd_wdn = load_esrgan_state(MODEL_DIR / ESRGAN_WDN_WEIGHTS)
            sd = {k: denoise * v + (1 - denoise) * sd_wdn[k] for k, v in sd.items()}
        self.esrgan = SRVGGNetCompact()
        self.esrgan.load_state_dict(sd, strict=True)
        self.esrgan.eval().to(device, self.dtype)

        sd = torch.load(MODEL_DIR / RIFE_WEIGHTS, map_location="cpu", weights_only=True)
        sd = {k.replace("module.", ""): v for k, v in sd.items() if "module." in k}
        self.rife = IFNet()
        missing, unexpected = self.rife.load_state_dict(sd, strict=False)
        if missing:
            raise RuntimeError(f"RIFE-Gewichte unvollständig: {missing[:5]} ...")
        self.rife.eval().to(device, self.dtype)


# --------------------------------------------------------------------------
# Ein Video umwandeln
# --------------------------------------------------------------------------
def process_video(models, src, dst, size, out_fps, crf, preset, batch, log_every):
    device, dtype = models.device, models.dtype
    w, h, src_fps, duration = probe(src)
    tw, th = size or default_size(w, h)
    factor = Fraction(out_fps) / src_fps
    num, den = factor.numerator, factor.denominator
    est_out = round(duration * out_fps) if duration else 0
    print(f"{src}: {w}x{h} @ {float(src_fps):.3f} fps -> {tw}x{th} @ {out_fps} fps", flush=True)

    dst.parent.mkdir(parents=True, exist_ok=True)
    part = dst.with_name(dst.name + ".part.mp4")

    sws = "bicubic+accurate_rnd+full_chroma_int"
    dec = subprocess.Popen(
        ["ffmpeg", "-v", "error", "-nostdin", "-i", str(src), "-map", "0:v:0",
         "-vf", f"fps={src_fps.numerator}/{src_fps.denominator}",
         "-sws_flags", sws, "-pix_fmt", "rgb24", "-f", "rawvideo", "-"],
        stdout=subprocess.PIPE,
    )
    enc = subprocess.Popen(
        ["ffmpeg", "-v", "error", "-nostdin", "-y",
         "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{tw}x{th}", "-r", str(out_fps), "-i", "-",
         "-vf", f"scale=out_color_matrix=bt709:out_range=tv:flags={sws},format=yuv420p",
         "-c:v", "libx264", "-preset", preset, "-crf", str(crf),
         "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
         "-an", "-movflags", "+faststart", str(part)],
        stdin=subprocess.PIPE,
    )

    # Lesen und Schreiben in eigenen Threads, damit Grafikkarte und x264 parallel arbeiten
    frame_bytes = w * h * 3
    in_q = queue.Queue(maxsize=64)
    out_q = queue.Queue(maxsize=64)

    def reader():
        while True:
            buf = dec.stdout.read(frame_bytes)
            if len(buf) < frame_bytes:
                in_q.put(None)
                return
            in_q.put(buf)

    write_error = []

    def writer():
        try:
            while True:
                item = out_q.get()
                if item is None:
                    break
                enc.stdin.write(item)
        except BrokenPipeError as e:
            write_error.append(e)
        finally:
            try:
                enc.stdin.close()
            except BrokenPipeError:
                pass

    threading.Thread(target=reader, daemon=True).start()
    wt = threading.Thread(target=writer, daemon=True)
    wt.start()

    # RIFE-Raster (Größe auf Vielfache von 32 auffüllen)
    pw, ph = math.ceil(tw / 32) * 32, math.ceil(th / 32) * 32
    padding = (0, pw - tw, 0, ph - th)
    ten_flow_div = torch.tensor([(pw - 1.0) / 2.0, (ph - 1.0) / 2.0], dtype=torch.float, device=device)
    hor = torch.linspace(-1.0, 1.0, pw, dtype=torch.float, device=device).view(1, 1, 1, pw).expand(-1, -1, ph, -1)
    ver = torch.linspace(-1.0, 1.0, ph, dtype=torch.float, device=device).view(1, 1, ph, 1).expand(-1, -1, -1, pw)
    backwarp_ten_grid = torch.cat([hor, ver], 1)

    frames = {}       # Quellbild-Nr. -> hochskaliertes Bild (uint8, H x W x 3, auf der Grafikkarte)
    n_src = 0         # Anzahl bisher hochskalierter Quellbilder
    n_out = 0         # nächstes Ausgabebild
    eof = False
    t0 = time.time()

    def to_rife(img_u8):
        x = img_u8.permute(2, 0, 1).unsqueeze(0).to(dtype) / 255.0
        return F.pad(x, padding) if any(padding) else x

    def emit(img_u8):
        out_q.put(img_u8.cpu().numpy().tobytes())

    @torch.inference_mode()
    def upscale(bufs):
        arr = np.frombuffer(bytearray(b"".join(bufs)), dtype=np.uint8).reshape(len(bufs), h, w, 3)
        x = torch.from_numpy(arr).to(device).permute(0, 3, 1, 2).to(dtype) / 255.0
        x = F.pad(x, (0, PRE_PAD, 0, PRE_PAD), mode="reflect")
        y = models.esrgan(x)[:, :, : 4 * h, : 4 * w].float().clamp_(0, 1)
        y = F.interpolate(y, size=(th, tw), mode="bicubic", antialias=True, align_corners=False)
        y = (y.clamp_(0, 1) * 255.0).round_().to(torch.uint8)
        return list(y.permute(0, 2, 3, 1).contiguous())

    @torch.inference_mode()
    def interpolate(a, b, t):
        ts = torch.full((1, 1, ph, pw), t, dtype=dtype, device=device)
        y = models.rife(to_rife(a), to_rife(b), ts, ten_flow_div, backwarp_ten_grid)
        y = y[:, :, :th, :tw].float().clamp_(0, 1)
        return (y[0].permute(1, 2, 0) * 255.0).round_().to(torch.uint8).contiguous()

    while True:
        if not eof:
            bufs = []
            while len(bufs) < batch:
                item = in_q.get()
                if item is None:
                    eof = True
                    break
                bufs.append(item)
            for img in (upscale(bufs) if bufs else []):
                frames[n_src] = img
                n_src += 1

        # Ausgabebild n liegt bei Quellposition n*den/num zwischen Bild i und i+1
        total_out = math.ceil(n_src * num / den) if eof else None
        while True:
            if total_out is not None and n_out >= total_out:
                break
            i, rem = divmod(n_out * den, num)
            j = min(i + 1, n_src - 1) if eof else i + 1
            if j >= n_src:
                break
            emit(frames[i] if rem == 0 else interpolate(frames[i], frames[j], rem / num))
            n_out += 1
            for k in [k for k in frames if k < i]:
                del frames[k]
            if n_out % log_every == 0:
                el = time.time() - t0
                rate = n_out / el
                eta = f", noch ca. {fmt_time((est_out - n_out) / rate)}" if est_out > n_out else ""
                print(f"  {n_out}/{est_out or '?'} Bilder, {rate:.1f} Bilder/s{eta}", flush=True)

        if eof and total_out is not None and n_out >= total_out:
            break
        if write_error:
            break

    out_q.put(None)
    wt.join()
    dec.wait()
    enc.wait()
    if dec.returncode != 0 or enc.returncode != 0 or write_error or n_src == 0:
        part.unlink(missing_ok=True)
        raise RuntimeError(f"{src}: ffmpeg fehlgeschlagen (Lesen {dec.returncode}, Schreiben {enc.returncode})")
    os.replace(part, dst)

    _, _, _, out_duration = probe(dst)
    el = time.time() - t0
    print(f"  fertig: {n_src} -> {n_out} Bilder in {fmt_time(el)}, "
          f"Länge {duration:.2f} s -> {out_duration:.2f} s", flush=True)
    return el


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("input", type=Path, help="Video oder Ordner mit *.mp4")
    p.add_argument("output", type=Path, help="Zielvideo oder Zielordner")
    p.add_argument("--size", type=parse_size, help="Zielgröße BxH, z. B. 1280x672 (Standard: automatisch)")
    p.add_argument("--fps", type=int, default=60)
    p.add_argument("--crf", type=int, default=18)
    p.add_argument("--preset", default="slow")
    p.add_argument("--denoise", type=float, default=1.0,
                   help="Real-ESRGAN denoise_strength; 1.0 = Modell unverändert (wie bisher)")
    p.add_argument("--batch", type=int, default=8, help="Bilder je Durchgang beim Hochskalieren")
    p.add_argument("--log-every", type=int, default=600, help="Fortschritt alle N Ausgabebilder")
    p.add_argument("--cpu", action="store_true", help="ohne Grafikkarte (nur zum Testen, sehr langsam)")
    args = p.parse_args()

    if args.cpu:
        device = torch.device("cpu")
    elif torch.cuda.is_available():
        device = torch.device("cuda:0")
        torch.backends.cudnn.benchmark = True
        print(f"Grafikkarte: {torch.cuda.get_device_name(0)}", flush=True)
    else:
        sys.exit("Keine CUDA-Grafikkarte gefunden (zum Testen: --cpu)")

    if args.input.is_dir():
        jobs = [(src, args.output / src.relative_to(args.input)) for src in sorted(args.input.rglob("*.mp4"))
                if not src.name.endswith(".part.mp4")]
    else:
        jobs = [(args.input, args.output)]
    todo = [(s, d) for s, d in jobs if not d.exists()]
    print(f"{len(jobs)} Video(s), davon {len(jobs) - len(todo)} schon fertig", flush=True)
    if not todo:
        return

    models = Models(device, args.denoise)
    failed = 0
    for n, (src, dst) in enumerate(todo, 1):
        print(f"[{n}/{len(todo)}]", end=" ", flush=True)
        try:
            process_video(models, src, dst, args.size, args.fps, args.crf, args.preset, args.batch, args.log_every)
        except Exception as e:  # nächstes Video trotzdem versuchen
            failed += 1
            print(f"  FEHLER: {e}", flush=True)
    if failed:
        sys.exit(f"{failed} Video(s) fehlgeschlagen")
    print("Alle Videos fertig.", flush=True)


if __name__ == "__main__":
    main()
