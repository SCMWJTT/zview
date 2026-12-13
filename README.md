# Zview

Zview is a fast viewer for examining details in high-resolution JPEG images. It is driven mostly by the mouse. It never changes your original images.

## Version 0.3

- **Timing & narration** for a show. Open it with ⏱ on the show, or the **Timing & narration** button while a show is selected.
  - The show's images sit end to end on a timeline; each image is as wide as the seconds it shows (5 s to start).
  - **Drag an image** sideways to change the order. **Click an image** and type its **Length**; later images move along. **Set all** gives every image the same length.
  - **Cue list…** saves a text file with each image's number, start time, length and name, to record the narration against in another program.
  - **Import narration…** adds a sound file (MP3, WAV, M4A, OGG, FLAC). Its outline is drawn under the images on the same time scale. The file stays where it is.
  - **Play** (Space) plays the narration with a moving play line; click the ruler or the sound track to jump.
  - **Drag a gold line** to move a slide change (the images either side share the time). Shift+drag moves all later images too. Lines snap to the play line.
  - **Start here (M)**: the selected image starts at the play line, then the next image is selected, so you can listen and press M at each change.
  - **Fit to narration length** stretches or shrinks all lengths so the images end with the sound. **Undo** (Ctrl+Z) and redo (Ctrl+Y).
  - **Play show** / **Play from this image** (or double-click an image) runs it full screen.
- **Video clips (test, 0.3.1)**: **Add clip…** puts clips (MP4, MOV, M4V, WEBM, MKV) at the play line, in their own lane under the images. Each clip shows a small picture from it and is as wide as its length. Drag to move it (snaps to the play line and slide changes); Delete or **Remove clip** takes it off. While a clip's time runs, it plays full screen with no sound instead of the image, then the images carry on. Clips are read whole into memory, so keep them short.
- A show with narration (marked ♪) plays **on its own**: images change at your times while the narration plays. Zoom and look-around work as always. Left/right click go to the next/previous image and move the narration with it; Space pauses; Esc or middle click exits. Shows without narration are clicked through as before.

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
