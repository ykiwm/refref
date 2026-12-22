// 絵の置き場：画像の id と、実際に描く絵を結びつける。
//
// 写真をそのまま何十枚も描くと、動かすたびに数秒待たされる。そこで大きな絵には
// 小さい控え（preview）を作っておき、画面に小さく写っている間はそちらを描く。
// 依頼③の「縮小版」の工夫（控えの保存など）は、ここに足していく。

const PREVIEW_SIDE = 1024; // 控えの長いほうの辺（ピクセル）

export class Pictures {
  #entries = new Map(); // id → { blob, image, preview }
  #unsaved = new Set(); // まだ保存していない絵の id

  /** 新しく読み込んだ絵を加える。次の保存で一緒に書き込まれる。 */
  add(id, picture) {
    this.#entries.set(id, picture);
    this.#unsaved.add(id);
  }

  /** 描くための絵。なければ undefined。pixelWidth は、画面に写る幅（画面のピクセル数）。 */
  get(id, pixelWidth) {
    const entry = this.#entries.get(id);
    return entry?.preview && pixelWidth <= entry.preview.width ? entry.preview : entry?.image;
  }

  delete(id) {
    const entry = this.#entries.get(id);
    if (entry) releasePicture(entry);
    this.#entries.delete(id);
    this.#unsaved.delete(id);
  }

  /** 中身をまるごと、保存済みの絵に入れ替える（ボードを開くとき）。 */
  replace(entries) {
    for (const entry of this.#entries.values()) releasePicture(entry);
    this.#entries = entries;
    this.#unsaved.clear();
  }

  /** まだ保存していない絵の一覧。 */
  unsaved() {
    return [...this.#unsaved].map((id) => ({ id, blob: this.#entries.get(id).blob }));
  }

  markSaved(saved) {
    for (const { id } of saved) this.#unsaved.delete(id);
  }
}

/** 画像ファイルの中身（blob）を、描ける絵にする。画像でなければ失敗する。 */
export async function decodePicture(blob) {
  const image = new Image();
  image.src = URL.createObjectURL(blob);
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('画像として読み込めない'));
    });
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('大きさが分からない');
    return { blob, image, preview: makePreview(image) };
  } catch (error) {
    releasePicture({ image });
    throw error;
  }
}

/** 小さい控えを作る。もともと小さい絵なら null。 */
function makePreview(image) {
  const { naturalWidth, naturalHeight } = image;
  const ratio = PREVIEW_SIDE / Math.max(naturalWidth, naturalHeight);
  if (ratio >= 1) return null;
  const width = Math.max(1, Math.round(naturalWidth * ratio));
  const height = Math.max(1, Math.round(naturalHeight * ratio));
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, width, height);
  return canvas.transferToImageBitmap();
}

function releasePicture({ image, preview }) {
  preview?.close();
  URL.revokeObjectURL(image.src);
}
