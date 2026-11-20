// Builds a preview and a thumbnail for one image. Runs off the main thread.
async function scaled(source, sw, sh, max, quality) {
  const s = Math.min(1, max / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * s));
  const h = Math.max(1, Math.round(sh * s));
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(source, 0, 0, w, h);
  const blob = await c.convertToBlob({ type: 'image/jpeg', quality });
  return { canvas: c, w, h, buf: await blob.arrayBuffer() };
}

self.onmessage = async (e) => {
  const { id, url, previewMax, thumbMax } = e.data;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error('Could not read file (' + res.status + ')');
    const bmp = await createImageBitmap(await res.blob());
    const w = bmp.width, h = bmp.height;
    const p = await scaled(bmp, w, h, previewMax, 0.88);
    bmp.close();
    const t = await scaled(p.canvas, p.w, p.h, thumbMax, 0.8);
    self.postMessage({ id, ok: true, w, h, preview: p.buf, thumb: t.buf }, [p.buf, t.buf]);
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err && err.message || err) });
  }
};
