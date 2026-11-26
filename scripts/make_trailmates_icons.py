from PIL import Image
from pathlib import Path

candidates = [
    Path(r"C:\Users\andyw\Projects\buddytracker\assets\images\trailmates-icon-source.png"),
    Path(r"C:\Users\andyw\.cursor\projects\c-Users-andyw-Projects-buddytracker\assets\trailmates-icon-source.png"),
]
src = next(p for p in candidates if p.exists())
out = Path(r"C:\Users\andyw\Projects\buddytracker\assets\images")
out.mkdir(parents=True, exist_ok=True)

img = Image.open(src).convert("RGBA")
w, h = img.size
side = max(w, h)
canvas = Image.new("RGBA", (side, side), (11, 15, 20, 255))
canvas.paste(img, ((side - w) // 2, (side - h) // 2), img)
base = canvas.resize((1024, 1024), Image.Resampling.LANCZOS)


def save_rgb(im: Image.Image, path: Path, size: int | None = None, bg=(11, 15, 20)):
    x = im if size is None else im.resize((size, size), Image.Resampling.LANCZOS)
    rgb = Image.new("RGB", x.size, bg)
    rgb.paste(x, mask=x.split()[-1] if x.mode == "RGBA" else None)
    rgb.save(path, "PNG")


save_rgb(base, out / "icon.png", 1024)
save_rgb(base, out / "favicon.png", 48)
save_rgb(base, out / "splash-icon.png", 512)
Image.new("RGB", (1024, 1024), (11, 15, 20)).save(out / "android-icon-background.png", "PNG")
base.save(out / "android-icon-foreground.png", "PNG")

mono = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
px = mono.load()
bpx = base.load()
assert px is not None and bpx is not None
for y in range(1024):
    for x in range(1024):
        r, g, b, _a = bpx[x, y]
        if r + g + b > 80:
            px[x, y] = (255, 255, 255, 255)
mono.save(out / "android-icon-monochrome.png", "PNG")
base.save(out / "trailmates-icon-source.png", "PNG")
print("ok", src)
