# The window a person sees when they open the download, for `dmgbuild`.
#
# The picture is the Electron app's (`apps/desktop/build/dmg-background.html`),
# and the two icon positions are the ones it was drawn around. `ULMO` is Apple's
# LZMA image, which macOS 10.15 and later open; it is the smallest there is.
import os.path

app = defines["app"]  # noqa: F821
name = os.path.basename(app)

format = "ULMO"
filesystem = "HFS+"
files = [app]
symlinks = {"Applications": "/Applications"}
background = defines["background"]  # noqa: F821
window_rect = ((200, 200), (660, 400))
icon_size = 112
icon_locations = {name: (170, 206), "Applications": (490, 206)}
