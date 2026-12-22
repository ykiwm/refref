// ボード：並んでいる画像のデータと、選択中の画像。
//
// 画像1枚のデータ（item）の形：
//   id      … 画像ごとの名札
//   x, y    … 左上の位置（ボード座標）
//   width, height … 大きさ（ボード座標）
//   z       … 重なり順。大きいほど手前
//   groupId … 所属するグループ。今は常に null（依頼④で使う）
//
// 絵そのもの（ピクセル）はここに入れず、pictures.js に id で預ける。
// item は文字と数字だけなので、そのまま保存できる（storage.js）。

export class Board {
  constructor() {
    this.items = []; // いつも奥から手前の順（z の小さい順）に並べておく
    this.selectedId = null;
    this.onChange = () => {};
  }

  get selected() {
    return this.items.find((item) => item.id === this.selectedId) ?? null;
  }

  /** 中身をまるごと入れ替える（保存したボードを開くとき）。 */
  replace(items) {
    this.items = items.toSorted((a, b) => a.z - b.z);
    this.selectedId = null;
    this.onChange();
  }

  /** 画像を一番手前に加える。 */
  add({ id = newId(), x, y, width, height, groupId = null }) {
    const item = { id, x, y, width, height, z: this.#nextZ(), groupId };
    this.items.push(item);
    this.onChange();
    return item;
  }

  remove(id) {
    this.items = this.items.filter((item) => item.id !== id);
    if (this.selectedId === id) this.selectedId = null;
    this.onChange();
  }

  /** 画像を選択し、一番手前に出す。null を渡すと選択を外す。 */
  select(id) {
    this.selectedId = id;
    const item = this.selected;
    if (item && item !== this.items.at(-1)) {
      item.z = this.#nextZ();
      this.items.sort((a, b) => a.z - b.z);
    }
    this.onChange();
  }

  /** 位置や大きさを変える。rect には変えたい欄だけ入れればよい。 */
  setRect(item, rect) {
    Object.assign(item, rect);
    this.onChange();
  }

  /** ボード上の点にある、一番手前の画像。なければ null。 */
  itemAt(point) {
    return this.items.findLast((item) => contains(item, point)) ?? null;
  }

  /** すべての画像を囲む範囲。1枚もなければ null。 */
  bounds() {
    if (this.items.length === 0) return null;
    const left = Math.min(...this.items.map((item) => item.x));
    const top = Math.min(...this.items.map((item) => item.y));
    const right = Math.max(...this.items.map((item) => item.x + item.width));
    const bottom = Math.max(...this.items.map((item) => item.y + item.height));
    return { x: left, y: top, width: right - left, height: bottom - top };
  }

  #nextZ() {
    return (this.items.at(-1)?.z ?? 0) + 1;
  }
}

// crypto.randomUUID は https でしか使えないため、家の中の http でも動くよう自前で作る
export function newId() {
  const random = Math.random().toString(36).slice(2, 10);
  return `${Date.now().toString(36)}-${random}`;
}

export function contains(rect, point) {
  return (
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height
  );
}
