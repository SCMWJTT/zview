# Zview

Zview is a fast viewer for examining details in high-resolution JPEG images. It is driven mostly by the mouse. It never changes your original images.

## Version 0.2

- The window opens at normal size and remembers its size and position.
- Thumbnails are fixed-size squares with gaps; large collections no longer squash or crop them.
- **Grid / List** switch above the thumbnails. The list shows name, size, folder and the shows each image is in.
- **Shows.** The panel on the left lists *All images*, *Not in a show*, and your named shows. Select images and use **Add to show ▾** (or drag them onto a show) to group them. Click a show to see only its images; **Play show** (or double-click the show, or ▶) runs it as a slideshow. **Remove from show** or the Delete key takes images out of a show without touching the collection. Shows are saved with the collection and follow edited files when you run **Update**.
- **More ▾** holds *Save selection as new collection* and *Update from folder*.
- Middle click (wheel click) exits the viewer reliably.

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
