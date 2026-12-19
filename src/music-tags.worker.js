import { parseBlob, selectCover } from 'music-metadata';

// Only send bounded, decoded thumbnails back to the app. No image URLs from tags.
self.onmessage = async ({ data: blob }) => {
  const tags = {};
  try {
    const { common } = await parseBlob(blob, { skipPostHeaders: true });
    tags.name = common.title?.slice(0, 120);
    tags.artist = common.artist?.slice(0, 80);
    const picture = selectCover(common.picture);
    if (picture?.data.length <= 3 * 1024 * 1024 && /^image\/(jpeg|png|webp)$/i.test(picture.format)) {
      const source = new Blob([picture.data], { type: picture.format });
      const bitmap = await createImageBitmap(source, { resizeWidth: 144, resizeHeight: 144 });
      const canvas = new OffscreenCanvas(144, 144);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      const pixels = ctx.getImageData(0, 0, 144, 144).data;
      const rgb = [0, 0, 0];
      for (let i = 0; i < pixels.length; i += 4) {
        for (let j = 0; j < 3; j++) rgb[j] += pixels[i+j];
      }
      tags.color = 'rgb(' + rgb.map(v => Math.round(v / (144 * 144))).join(' ') + ')';
      const cover = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
      tags.cover = new FileReaderSync().readAsDataURL(cover);
    }
  } catch {
    // Malformed or unsupported tags never prevent playback.
  }
  self.postMessage(tags);
};
