// ボード：並んでいる画像のデータ。どれを選んでいるかは selection.js が持つ。
//
// 画像1枚のデータ（item）の形：
//   id      … 画像ごとの名札
//   x, y    … 左上の位置（ボード座標）
//   width, height … 大きさ（ボード座標）
//   z       … 重なり順。大きいほど手前
//   groupId … 所属するグループの名札。どこにも入っていなければ null
//
// 絵そのもの（ピクセル）はここに入れず、pictures.js に id で預ける。
// item は文字と数字だけなので、そのまま保存できる（storage.js）。

export class Board {
  constructor() {
    this.items = []; // いつも奥から手前の順（z の小さい順）に並べておく
    this.onChange = () => {};
  }

  /** 中身をまるごと入れ替える（保存したボードを開くとき）。 */
  replace(items) {
    this.items = items.toSorted((a, b) => a.z - b.z);
    this.onChange();
  }

  /** 画像を一番手前に加える。 */
  add({ id = newId(), x, y, width, height, groupId = null }) {
    const item = { id, x, y, width, height, z: this.#nextZ(), groupId };
    this.items.push(item);
    this.onChange();
    return item;
  }

  remove(items) {
    const removed = new Set(items);
    this.items = this.items.filter((item) => !removed.has(item));
    // 残りが1枚になったグループは、もうグループではない
    for (const item of this.items) if (this.unitOf(item).length === 1) item.groupId = null;
    this.onChange();
  }

  /** 画像を一番手前に出す。何枚かあるときは、その中での重なり順を保つ。 */
  bringToFront(items) {
    const moved = new Set(items);
    const front = this.items.filter((item) => moved.has(item));
    const back = this.items.filter((item) => !moved.has(item));
    const alreadyFront = front.every((item, i) => item === this.items[back.length + i]);
    if (alreadyFront) return;

    let z = this.#nextZ();
    for (const item of front) item.z = z++;
    this.items = [...back, ...front];
    this.onChange();
  }

  /** 位置や大きさを変える。changes は [画像, { x, y など変えたい欄 }] の一覧。 */
  setRects(changes) {
    for (const [item, rect] of changes) Object.assign(item, rect);
    this.onChange();
  }

  /** ひとまとまりで扱う画像の一覧：グループならその全部、そうでなければその1枚。 */
  unitOf(item) {
    if (!item.groupId) return [item];
    return this.items.filter((other) => other.groupId === item.groupId);
  }

  /** 1つのグループにまとめる。別のグループの画像が混ざっていたら、新しいほうに入れ直す。 */
  group(items) {
    const groupId = newId();
    for (const item of items) item.groupId = groupId;
    this.onChange();
  }

  ungroup(items) {
    for (const item of items) item.groupId = null;
    this.onChange();
  }

  /** ボード上の点にある、一番手前の画像。なければ null。 */
  itemAt(point) {
    return this.items.findLast((item) => contains(item, point)) ?? null;
  }

  /** すべての画像を囲む範囲。1枚もなければ null。 */
  bounds() {
    return boundsOf(this.items);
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

/** 渡した画像すべてを囲む範囲。1枚もなければ null。 */
export function boundsOf(items) {
  if (items.length === 0) return null;
  const left = Math.min(...items.map((item) => item.x));
  const top = Math.min(...items.map((item) => item.y));
  const right = Math.max(...items.map((item) => item.x + item.width));
  const bottom = Math.max(...items.map((item) => item.y + item.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function contains(rect, point) {
  return (
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height
  );
}
