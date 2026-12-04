"""Pack the rendered icon sizes into favicon.ico (16, 32, 48) and check every asset's size."""

from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent


def main():
    icons = [Image.open(HERE / f"icon-{size}.png").convert("RGBA") for size in (16, 32, 48)]
    icons[2].save(HERE / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)], append_images=icons[:2])
    sizes = Image.open(HERE / "favicon.ico").info.get("sizes")
    assert sizes == {(16, 16), (32, 32), (48, 48)}, sizes
    assert Image.open(HERE / "apple-touch-icon.png").size == (180, 180)
    assert Image.open(HERE / "og.png").size == (1200, 630)
    for name in ("icon-16.png", "icon-16-full.png", "icon-32.png", "icon-48.png"):
        (HERE / name).unlink()
    print("favicon.ico 16/32/48, apple-touch-icon.png 180x180, og.png 1200x630")


if __name__ == "__main__":
    main()
