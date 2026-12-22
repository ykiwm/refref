// 選択：今どの画像を選んでいるか。
//
// グループの1枚を選ぶと、同じグループの全部が選ばれる。
// 例外が「個別」（isSolo）で、グループの中の1枚だけを選んだ状態。

import { boundsOf } from './board.js';

export class Selection {
  #ids = new Set();

  constructor(board) {
    this.board = board;
    this.isSolo = false;
    this.isMulti = false; // 複数選択のモードか
    this.area = null; // 範囲選択でなぞっている途中の範囲（ボード座標）
    this.onChange = () => {};
  }

  /** 選んでいる画像。奥から手前の順。 */
  get items() {
    return this.#ids.size === 0 ? [] : this.board.items.filter((item) => this.#ids.has(item.id));
  }

  /** 選んでいる画像すべてを囲む範囲。何も選んでいなければ null。 */
  get bounds() {
    return boundsOf(this.items);
  }

  /** 選んでいる画像がちょうど1つのグループなら、その id。違えば null。 */
  get groupId() {
    const [first, ...rest] = this.items;
    if (this.isSolo || !first?.groupId) return null;
    return rest.every((item) => item.groupId === first.groupId) ? first.groupId : null;
  }

  /** そのグループの全部を選んでいるか。 */
  hasGroup(group) {
    return !this.isSolo && this.items.some((item) => item.groupId === group.id);
  }

  has(item) {
    return this.#ids.has(item.id);
  }

  clear() {
    this.#set([]);
  }

  /** 「元に戻す」などでボードの中身が入れ替わったあと、選び方のつじつまを合わせる。 */
  refresh() {
    const { items } = this;
    this.isSolo &&= items.length === 1 && items[0].groupId !== null;
    const selected = this.isSolo ? items : this.#wholeUnits();
    this.#ids = new Set(selected.map((item) => item.id));
    this.onChange();
  }

  /** その画像（グループならその全部）だけを選ぶ。 */
  select(item) {
    this.#set(this.board.unitOf(item));
  }

  /** グループの中の1枚だけを選ぶ。 */
  selectSolo(item) {
    this.#set([item], true);
  }

  /** その画像（グループならその全部）を、選択に加える。すでに選んでいたら外す。 */
  toggle(item) {
    const unit = this.board.unitOf(item);
    const others = this.#wholeUnits().filter((selected) => !unit.includes(selected));
    this.#set(this.has(item) ? others : [...others, ...unit]);
  }

  /** 範囲に少しでもかかっている画像を、すべて選択に加える。 */
  addArea(area) {
    this.#set([...this.#wholeUnits(), ...this.itemsIn(area)]);
  }

  itemsIn(area) {
    const touched = this.board.items.filter((item) => overlaps(item, area));
    return this.#withGroups(touched);
  }

  setArea(area) {
    this.area = area;
    this.onChange();
  }

  setMulti(isMulti) {
    this.isMulti = isMulti;
    this.onChange();
  }

  // 「個別」で選んでいた1枚は、ほかの画像と一緒に選ぶときにはグループ全部に広げる
  #wholeUnits() {
    return this.#withGroups(this.items);
  }

  #withGroups(items) {
    const ids = new Set(items.map((item) => item.id));
    const groupIds = new Set(items.map((item) => item.groupId).filter(Boolean));
    return this.board.items.filter((item) => ids.has(item.id) || groupIds.has(item.groupId));
  }

  #set(items, isSolo = false) {
    this.#ids = new Set(items.map((item) => item.id));
    this.isSolo = isSolo;
    this.board.bringToFront(this.items);
    this.onChange();
  }
}

function overlaps(a, b) {
  return (
    a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height
  );
}
