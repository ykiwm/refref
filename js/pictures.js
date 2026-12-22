// 絵の置き場：画像の id と、実際に描く絵（canvas や ImageBitmap など）を結びつける。
// 依頼②の読み込みや、依頼③の「縮小版を使う」工夫は、ここに足していく。

export class Pictures {
  #sources = new Map();

  set(id, source) {
    this.#sources.set(id, source);
  }

  get(id) {
    return this.#sources.get(id);
  }

  delete(id) {
    this.#sources.delete(id);
  }
}
