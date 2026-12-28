async function hash(buffer) {
  const d = await crypto.subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function decode(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    const done = (fn, v) => { URL.revokeObjectURL(url); fn(v); };
    img.onload = () => done(resolve, img);
    img.onerror = () => done(reject, new Error('The picture could not be read'));
    img.src = url;
  });
}

function square(img, max) {
  const side = Math.min(img.naturalWidth, img.naturalHeight);
  const size = Math.min(max, side);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, size, size);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
  return new Promise((resolve, reject) => {
    canvas.toBlob(async (b) => {
      canvas.width = canvas.height = 0; // iOS frees canvas memory only when it is emptied
      if (b) resolve(await b.arrayBuffer()); else reject(new Error('The picture could not be converted'));
    }, 'image/jpeg', 0.85);
  });
}

/**
 * Turns an embedded picture into a stored record with a small and a large version.
 * The id is the picture's hash, so songs of one album share a single stored picture.
 */
export async function makeArtwork(blob, isStored = () => false) {
  const id = await hash(await blob.arrayBuffer());
  if (isStored(id)) return { id, record: null };
  const img = await decode(blob);
  const full = await square(img, 600);
  const thumb = await square(img, 132);
  return { id, record: { id, type: 'image/jpeg', full, thumb } };
}
