"""Pillow reads every raster member and compares icon directories with source-resolution PNGs."""
import json
from pathlib import Path
import sys
from PIL import Image

root = Path(sys.argv[1])
images = 0
for path in sorted(root.rglob('*')):
    if path.suffix.lower() not in ('.png', '.gif', '.ico'):
        continue
    with Image.open(path) as image:
        if path.suffix == '.ico':
            assert image.format == 'ICO'
            png = Image.open(path.with_suffix('.png')).convert('RGBA')
            side = png.width
            assert image.ico.sizes() == {(side, side), (2 * side, 2 * side)}
            for size in image.ico.sizes():
                # The guide also exports a separately drawn variant at its intended size.
                variant = path.with_name(f"{path.stem}-{size[0]}.png")
                expected = Image.open(variant).convert('RGBA') if variant.exists() else png.resize(size, Image.Resampling.NEAREST)
                assert expected.size == size
                assert image.ico.getimage(size).convert('RGBA').tobytes() == expected.tobytes(), path
        else:
            assert image.format == ('GIF' if path.suffix == '.gif' else 'PNG')
            for index in range(image.n_frames):
                image.seek(index)
                image.load()
                if image.n_frames > 1:
                    assert image.info.get('duration', 0) > 0, path
        images += 1
assert images
print(json.dumps({'images': images}))
