# Zview

Zview is a fast viewer for examining details in high-resolution JPEG images. It is driven mostly by the mouse. It never changes your original images.

## Version 0.1

- **Collections.** Choose a folder (subfolders optional) and give the collection a name. Zview builds a thumbnail and a screen-sized preview for each image in the cache, then saves the collection. Open saved collections from the Collections page.
- **Cache.** The cache is `G:\Cache\Zview`. If the G: drive is missing, Zview uses its own app-data folder instead. You can change this with **Change…** on the Collections page. Images are cached once, even if they appear in several collections.
- **Thumbnails.** Click to select or unselect a photo. Shift-click selects a range. Double-click opens the viewer. **View all** or **View selected** starts the slideshow. **Save selection as collection…** makes a smaller collection from the selected photos. **Update** rescans the folder for new or removed images and builds any missing previews.
- **Viewer** (opens full screen):
  - Mouse wheel: zoom in and out at the cursor
  - Moving the mouse: look around the zoomed image (no dragging needed)
  - Left click: next image (the set loops round)
  - Right click: previous image
  - Middle click or Esc: back to the thumbnails
  - The preview shows straight away. The full-resolution original replaces it as soon as it is loaded. The next two images load in the background.
  - Keys (optional): arrows, Space, F for full screen, Z to keep the zoom between images, 0 to fit, 1 for 100%.

Not in this version: password-protected collections and an encrypted cache.

## Installing on Windows

Run `Zview-Setup-x.y.z.exe`. It installs for your user only, with a desktop shortcut and a Start menu entry.

Every version tag pushed to GitHub (for example `v0.1.0`) builds the installer on a Windows machine and attaches it to the release under **Releases**.

© Cynmark Systems Limited
