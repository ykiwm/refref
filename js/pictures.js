// 絵の置き場：画像の id と、実際に描く絵を結びつける。
//
// 写真をそのまま何百枚も持つと、遅くなり、メモリも足りなくなる。そこで1枚の絵を
// 何段階かの細かさで用意し、画面に写っている大きさに合うものだけを使う。
//
//   段階0 … 長いほうの辺が  256。保存してある縮小版（thumb）。いつも持っておく
//   段階1 … 長いほうの辺が 1024。保存してある縮小版（preview）
//   段階2 … 長いほうの辺が 2048。元の画像から、必要なときに作る
//   一番上 … 元の画像そのもの
//
// もともと小さい絵は段階が少ない（たとえば長辺 800 なら、段階0 の次が元の画像）。
// 段階0 以外は必要になってから裏で読み込み、使わなくなったものから手放す。
// 読み込みが終わるまでは、すでにある別の細かさの絵で代わりに描く。

const SIDES = [256, 1024, 2048];

// 同時に読み込む数。縮小版は軽いので多めに、元の画像は開くとき大きなメモリを使うので少なめに
const MAX_LIGHT_LOADS = 24;
const MAX_HEAVY_LOADS = 2;
const MEMORY_BUDGET = 256 * 1024 * 1024; // 段階1以上の絵に使うメモリの目安（バイト）

export class Pictures {
  #entries = new Map(); // id → { data, bitmaps, ... }（makeEntry を参照）
  #saved = new Map(); // 保管庫に入っている絵：id → その data
  #frame = 0; // 今が何回目の描画か
  #loading = { light: 0, heavy: 0 }; // 今読み込んでいる数

  constructor() {
    this.onLoad = () => {}; // 画面に写っている絵の読み込みが終わった
    this.onUpgrade = () => {}; // 縮小版のなかった古い絵に、縮小版を作った
  }

  /** 新しく読み込んだ絵（preparePicture の結果）を加える。次の保存で一緒に書き込まれる。 */
  add(id, { data, bitmap }) {
    const entry = makeEntry(data);
    entry.bitmaps[0] = { bitmap, usedAt: this.#frame };
    this.#entries.set(id, entry);
  }

  /** ids にない絵を手放す。ボードから消した絵も、「元に戻す」で戻せる間は ids に入っている。 */
  keepOnly(ids) {
    for (const [id, entry] of this.#entries) {
      if (ids.has(id)) continue;
      release(entry);
      this.#entries.delete(id);
    }
  }

  /** 中身をまるごと、保存済みの絵に入れ替える（ボードを開くとき）。絵は後から裏で読む。 */
  replace(saved) {
    for (const entry of this.#entries.values()) release(entry);
    this.#entries = new Map(saved.map(({ id, ...data }) => [id, makeEntry(data)]));
    this.#saved = this.dataOf(this.#entries.keys());
  }

  // ---- 保存。保管庫には、ボードに並んでいる絵だけを入れる ----
  // 消した画像の絵は保管庫からも消えるので、「元に戻す」で戻ったら、もう一度書き込む

  /** 保存するデータの一覧（id → data）。 */
  dataOf(ids) {
    const data = new Map();
    for (const id of ids) if (this.#entries.has(id)) data.set(id, this.#entries.get(id).data);
    return data;
  }

  /** dataOf の結果のうち、まだ保管庫にない絵や、縮小版を作り足した絵。 */
  unsaved(data) {
    return [...data].filter(([id, it]) => this.#saved.get(id) !== it).map(([id, it]) => ({ id, ...it }));
  }

  /** 保管庫の中身が、ちょうど data のとおりになった。 */
  markSaved(data) {
    this.#saved = data;
  }

  // ---- 描画。renderer.js が beginFrame → get を画像の数だけ → endFrame の順に呼ぶ ----

  beginFrame() {
    this.#frame++;
  }

  /**
   * 描くための絵を { bitmap, isOriginal } で返す。まだ読み込めていなければ null。
   * pixelSide は、画面に写る長いほうの辺（画面のピクセル数）。
   */
  get(id, pixelSide) {
    const entry = this.#entries.get(id);
    if (!entry) return null;
    entry.seenAt = this.#frame;
    entry.wanted = levelFor(entry.data, pixelSide);

    const level = nearestLoaded(entry);
    if (level === null) return null;
    entry.bitmaps[level].usedAt = this.#frame;
    return { bitmap: entry.bitmaps[level].bitmap, isOriginal: level === topLevel(entry.data) };
  }

  endFrame() {
    this.#evict();
    this.#loadNext();
  }

  /** 足りない絵の読み込みを始める。1つ終わるたびにまた呼ばれる。 */
  #loadNext() {
    let next;
    while ((next = this.#chooseNext())) this.#load(...next);
  }

  /** 次に読み込む絵 [id, entry, 段階]。写っているもの、粗いものを先にする。なければ null。 */
  #chooseNext() {
    const canLoad = {
      light: this.#loading.light < MAX_LIGHT_LOADS,
      heavy: this.#loading.heavy < MAX_HEAVY_LOADS,
    };
    if (!canLoad.light && !canLoad.heavy) return null;

    let best = null;
    let bestOrder = Infinity;
    for (const [id, entry] of this.#entries) {
      if (entry.isLoading || entry.isBroken) continue;
      const isVisible = entry.seenAt === this.#frame;
      const level = !entry.bitmaps[0] ? 0 : isVisible ? entry.wanted : 0;
      if (entry.bitmaps[level] || !canLoad[weightOf(entry.data, level)]) continue;
      const order = isVisible ? level : SIDES.length + 1;
      if (order < bestOrder) {
        best = [id, entry, level];
        bestOrder = order;
      }
    }
    return best;
  }

  async #load(id, entry, level) {
    entry.isLoading = true;
    const weight = weightOf(entry.data, level);
    this.#loading[weight]++;
    const isCurrent = () => this.#entries.get(id) === entry; // 途中で消されていないか
    try {
      let bitmap;
      if (entry.data.width) {
        bitmap = await decodeLevel(entry.data, level);
      } else {
        // 縮小版を保存していなかったころの絵。ここで作り、次の保存で書き足す
        const prepared = await preparePicture(entry.data.blob);
        bitmap = prepared.bitmap;
        if (isCurrent()) {
          entry.data = prepared.data;
          this.onUpgrade();
        }
      }
      if (isCurrent()) entry.bitmaps[level] = { bitmap, usedAt: this.#frame };
      else bitmap.close();
    } catch (error) {
      console.warn('開けなかった絵:', id, error);
      entry.isBroken = true; // 何度も試し続けないようにする
    }
    entry.isLoading = false;
    this.#loading[weight]--;
    if (isCurrent() && entry.seenAt === this.#frame) this.onLoad();
    this.#loadNext();
  }

  /** 使うメモリが目安を超えたら、長く使っていない絵から手放す。写っている絵は残す。 */
  #evict() {
    const loaded = [];
    let total = 0;
    for (const { bitmaps } of this.#entries.values()) {
      for (let level = 1; level < bitmaps.length; level++) {
        if (!bitmaps[level]) continue;
        const { bitmap, usedAt } = bitmaps[level];
        const bytes = bitmap.width * bitmap.height * 4;
        total += bytes;
        if (usedAt < this.#frame) loaded.push({ bitmaps, level, usedAt, bytes });
      }
    }
    if (total <= MEMORY_BUDGET) return;

    loaded.sort((a, b) => a.usedAt - b.usedAt);
    for (const { bitmaps, level, bytes } of loaded) {
      if (total <= MEMORY_BUDGET) return;
      bitmaps[level].bitmap.close();
      bitmaps[level] = undefined;
      total -= bytes;
    }
  }
}

/**
 * 画像ファイルの中身（blob）から、保存するデータ（data）と、すぐ描ける段階0の絵（bitmap）を作る。
 * 画像でなければ失敗する。
 *
 * data の形：{ blob, width, height, thumb, preview }
 *   thumb と preview は縮小版のファイル。もともと小さくて要らなければ null
 */
export async function preparePicture(blob) {
  const original = await decode(blob);
  const { width, height } = original;
  const data = { blob, width, height, thumb: null, preview: null };
  if (Math.max(width, height) <= SIDES[0]) return { data, bitmap: original };

  let source = original;
  if (Math.max(width, height) > SIDES[1]) {
    source = shrink(original, SIDES[1]);
    data.preview = await toFile(source);
  }
  const thumb = shrink(source, SIDES[0]);
  data.thumb = await toFile(thumb);
  original.close();
  return { data, bitmap: thumb.transferToImageBitmap() };
}

function makeEntry(data) {
  return {
    data,
    bitmaps: [], // 段階 → { bitmap, usedAt }
    wanted: 0, // 今の写り方に合う段階
    seenAt: -1, // 最後に画面に写ったのは何回目の描画か
    isLoading: false,
    isBroken: false,
  };
}

function release({ bitmaps }) {
  for (const loaded of bitmaps) loaded?.bitmap.close();
}

/** その絵の一番上の段階（元の画像そのもの）。 */
function topLevel({ width, height }) {
  const longSide = Math.max(width, height);
  return SIDES.filter((side) => side < longSide).length;
}

function levelFor(data, pixelSide) {
  if (!data.width) return 0;
  const level = SIDES.findIndex((side) => pixelSide <= side);
  return level === -1 ? topLevel(data) : Math.min(level, topLevel(data));
}

/** 保存してある縮小版や小さい絵なら light、大きな元の画像を開く必要があれば heavy。 */
function weightOf(data, level) {
  if (!data.width) return 'heavy';
  const isStored = level < 2 && level < topLevel(data);
  return isStored || Math.max(data.width, data.height) <= SIDES[1] ? 'light' : 'heavy';
}

/** 読み込み済みの中で、ほしい段階に一番合うもの。細かいほうを優先する。 */
function nearestLoaded({ bitmaps, wanted }) {
  for (let level = wanted; level < bitmaps.length; level++) if (bitmaps[level]) return level;
  for (let level = wanted - 1; level >= 0; level--) if (bitmaps[level]) return level;
  return null;
}

function decodeLevel(data, level) {
  if (level === topLevel(data)) return decode(data.blob);
  if (level === 0) return decode(data.thumb);
  if (level === 1) return decode(data.preview);
  const ratio = SIDES[level] / Math.max(data.width, data.height);
  return decode(data.blob, {
    resizeWidth: Math.round(data.width * ratio),
    resizeHeight: Math.round(data.height * ratio),
    resizeQuality: 'high',
  });
}

async function decode(blob, options = {}) {
  try {
    return await createImageBitmap(blob, options);
  } catch {
    // SVG など、直接は開けない形式がある。<img> を通すと開けることがある
    return decodeWithElement(blob, options);
  }
}

async function decodeWithElement(blob, options) {
  const image = new Image();
  image.src = URL.createObjectURL(blob);
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('画像として読み込めない'));
    });
    return await createImageBitmap(image, options);
  } finally {
    URL.revokeObjectURL(image.src);
  }
}

function shrink(source, side) {
  const ratio = side / Math.max(source.width, source.height);
  const width = Math.max(1, Math.round(source.width * ratio));
  const height = Math.max(1, Math.round(source.height * ratio));
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, 0, 0, width, height);
  return canvas;
}

function toFile(canvas) {
  return canvas.convertToBlob({ type: 'image/webp', quality: 0.9 }); // 透明も残せる形式
}
