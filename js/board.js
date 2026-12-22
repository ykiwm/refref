// ボード：並んでいる画像のデータ。どれを選んでいるかは selection.js が持つ。
//
// 画像1枚のデータ（item）の形：
//   id      … 画像ごとの名札
//   x, y    … 左上の位置（ボード座標）
//   width, height … 大きさ（ボード座標）
//   z       … 重なり順。大きいほど手前
//   groupId … 所属するグループの名札。どこにも入っていなければ null
//   stillFrame … 動く画像を止めているコマの番号。再生中なら null（animations.js）
//   speed   … 動く画像の再生の速さ。1 が元の速さ
//
// グループ1つのデータ（group）の形：
//   id … グループの名札   name … 名前   color … 台紙の色
//
// 絵そのもの（ピクセル）はここに入れず、pictures.js に id で預ける。
// item は文字と数字だけなので、そのまま保存できる（storage.js）。

export const DEFAULT_GROUP_COLOR = '#5c5c5c';

export class Board {
  #groups = new Map(); // id → group

  constructor() {
    this.items = []; // いつも奥から手前の順（z の小さい順）に並べておく
    this.onChange = () => {};
  }

  /** 今の中身の写し。あとで replace に渡すと、この時点に戻る。 */
  snapshot() {
    return {
      items: this.items.map((item) => ({ ...item })),
      groups: this.groups.map((group) => ({ ...group })),
    };
  }

  /** 中身をまるごと入れ替える（保存したボードを開くときや、元に戻すとき）。 */
  replace(items, groups = []) {
    this.items = items.map((item) => ({ stillFrame: null, speed: 1, ...item })).sort((a, b) => a.z - b.z);
    this.#groups = new Map(groups.map((group) => [group.id, { ...group }]));
    // 名前や色を持つ前に作ったグループには、ここで付ける
    for (const { groupId } of this.items) {
      if (groupId && !this.#groups.has(groupId)) this.#addGroup({ id: groupId });
    }
    this.onChange();
  }

  /** 画像を一番手前に加える。 */
  add({ id = newId(), x, y, width, height, groupId = null }) {
    const item = { id, x, y, width, height, z: this.#nextZ(), groupId, stillFrame: null, speed: 1 };
    this.items.push(item);
    this.onChange();
    return item;
  }

  remove(items) {
    const removed = new Set(items);
    this.items = this.items.filter((item) => !removed.has(item));
    this.#tidyGroups();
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

  /** 動く画像の再生のしかたを変える。changes は [画像, { stillFrame, speed のうち変えたい欄 }] の一覧。 */
  setPlayback(changes) {
    for (const [item, playback] of changes) Object.assign(item, playback);
    this.onChange();
  }

  // ---- グループ ----

  /** すべてのグループ。奥から手前の順（一番手前の画像どうしで比べる）。 */
  get groups() {
    const ids = new Set(this.items.toReversed().map((item) => item.groupId).filter(Boolean));
    return [...ids].reverse().map((id) => this.#groups.get(id));
  }

  groupById(id) {
    return this.#groups.get(id) ?? null;
  }

  membersOf(groupId) {
    return this.items.filter((item) => item.groupId === groupId);
  }

  /** ひとまとまりで扱う画像の一覧：グループならその全部、そうでなければその1枚。 */
  unitOf(item) {
    return item.groupId ? this.membersOf(item.groupId) : [item];
  }

  /**
   * 1つのグループにまとめる。すでにグループの画像が混ざっていたら、その名前と色を引き継ぐ
   * （グループに画像を足したいときのため）。
   */
  group(items) {
    const source = this.#groups.get(items.find((item) => item.groupId)?.groupId);
    const id = newId();
    this.#addGroup({ ...source, id });
    for (const item of items) item.groupId = id;
    this.#tidyGroups();
    this.onChange();
  }

  /** すでにあるグループに画像を加える。ほかのグループにいた画像は、そちらから移る。 */
  addToGroup(items, groupId) {
    for (const item of items) item.groupId = groupId;
    this.#tidyGroups();
    this.onChange();
  }

  ungroup(items) {
    for (const item of items) item.groupId = null;
    this.#tidyGroups();
    this.onChange();
  }

  /** グループの名前や色を変える。changes には変えたい欄だけ入れればよい。 */
  updateGroup(id, changes) {
    const group = this.#groups.get(id);
    if (!group) return;
    Object.assign(group, changes);
    this.onChange();
  }

  #addGroup({ id, name = this.#nextGroupName(), color = DEFAULT_GROUP_COLOR }) {
    this.#groups.set(id, { id, name, color });
  }

  #nextGroupName() {
    const names = new Set([...this.#groups.values()].map((group) => group.name));
    let number = 1;
    while (names.has(`グループ ${number}`)) number++;
    return `グループ ${number}`;
  }

  /** 残りが1枚になったグループは、もうグループではない。使われなくなった名前と色も片付ける。 */
  #tidyGroups() {
    for (const item of this.items) if (this.unitOf(item).length === 1) item.groupId = null;
    const used = new Set(this.items.map((item) => item.groupId));
    for (const id of this.#groups.keys()) if (!used.has(id)) this.#groups.delete(id);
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

/** 2つの範囲が、少しでも重なっているか。 */
export function overlaps(a, b) {
  return (
    a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height
  );
}
