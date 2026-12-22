// グループへの画像の出し入れ。
//
// 入れる … 選んだ画像をなぞって、グループの見出しの上に指を置き、少し待ってから離す（GroupDrop）
// 外す   … グループの中の1枚だけを選び、「グループから外す」を押す（removeFromGroup）

import { boundsOf, contains, overlaps } from './board.js';
import { headerOf, panelOf } from './group-view.js';

const HOLD_TIME = 800; // 見出しの上で待つ時間（ミリ秒）
const KEEP_REACH = 20; // 見出しに入ったあとは、指がこれだけはみ出しても続ける（画面座標）
const GAP = 16; // 出し入れした画像と、ほかの画像や台紙とのすき間（ボード座標）

/** 画像をなぞっている間、どのグループの見出しの上で、どれだけ待ったか。 */
export class GroupDrop {
  #startTime = 0;

  constructor({ board, camera, selection }) {
    Object.assign(this, { board, camera, selection });
    this.group = null; // 指が見出しの上にあるグループ
    this.onChange = () => {}; // 描き直してほしい
    this.onJoin = () => {}; // 画像がグループに入った（グループ, 枚数）
  }

  /** どれだけ待ったか。0 から始まり、1 になったら、離すとグループに入る。 */
  get progress() {
    return this.group ? Math.min(1, (performance.now() - this.#startTime) / HOLD_TIME) : 0;
  }

  /** 画像をなぞっている指が動くたびに呼ぶ。 */
  hover(point) {
    this.#setGroup(this.#groupAt(point));
  }

  cancel() {
    this.#setGroup(null);
  }

  /** 指が離れたときに呼ぶ。十分に待っていれば、選んでいる画像をグループに入れる。 */
  drop() {
    const { board, selection, group } = this;
    const { items } = selection;
    const isReady = this.progress === 1 && items.length > 0;
    this.cancel();
    if (!isReady) return;

    board.setRects(placeInside(items, board.membersOf(group.id)));
    board.addToGroup(items, group.id);
    selection.setMulti(false);
    selection.select(items[0]); // 入ったことが分かるよう、グループ全部を選ぶ
    this.onJoin(group, items.length);
  }

  #setGroup(group) {
    if (group === this.group) return;
    this.group = group;
    this.#startTime = performance.now();
    this.onChange();
  }

  #groupAt(point) {
    const { items, isSolo } = this.selection;
    // グループを丸ごと、ほかのグループに合体させることはしない
    if (!isSolo && items.some((item) => item.groupId)) return null;
    if (this.group && this.#isOnHeader(this.group, point, KEEP_REACH)) return this.group;
    const others = this.board.groups.filter((group) => group.id !== items[0]?.groupId);
    return others.findLast((group) => this.#isOnHeader(group, point, 0)) ?? null;
  }

  #isOnHeader(group, point, reach) {
    const header = headerOf(this.board, group, this.camera);
    return header !== null && contains(grow(header.rect, reach), point);
  }
}

/**
 * グループの中の1枚を外す。台紙の上に残ると、まだグループの中に見えるので、
 * 台紙に重なるときは外へずらす。グループが残っていれば true。
 */
export function removeFromGroup(board, camera, item) {
  const { groupId } = item;
  board.ungroup([item]);
  const group = board.groupById(groupId);
  if (group) board.setRects([[item, placeOutside(board, camera, item, group)]]);
  return group !== null;
}

/**
 * 入れる画像の置き場所。グループの幅に収まるように寄せ、中の画像のすぐ上に置く。
 * 横に空きがあれば、グループの上端にそろうまで下げる。
 */
function placeInside(items, members) {
  const block = boundsOf(items);
  const area = boundsOf(members);
  const spare = area.width - block.width;
  const x = clamp(block.x, area.x + Math.min(0, spare), area.x + Math.max(0, spare));
  const dx = x - block.x;

  let dy = area.y - block.y;
  for (const item of items) {
    for (const member of members) {
      const left = item.x + dx;
      const isApart = left >= member.x + member.width + GAP || left + item.width + GAP <= member.x;
      if (!isApart) dy = Math.min(dy, member.y - GAP - (item.y + item.height));
    }
  }
  return items.map((item) => [item, { x: item.x + dx, y: item.y + dy }]);
}

/** 外した画像の置き場所。重なっていなければそのまま、重なっていれば上下左右の近いほうへ出す。 */
function placeOutside(board, camera, item, group) {
  const { x, y, width, height } = item;
  const frame = frameOf(board, camera, group);
  if (!overlaps(item, frame)) return { x, y };

  const places = [
    { x: frame.x - GAP - width, y },
    { x: frame.x + frame.width + GAP, y },
    { x, y: frame.y - GAP - height },
    { x, y: frame.y + frame.height + GAP },
  ];
  const distance = (place) => Math.abs(place.x - x) + Math.abs(place.y - y);
  places.sort((a, b) => distance(a) - distance(b));
  // ほかのグループの台紙に乗ると、今度はそちらの画像に見えてしまうので、できれば避ける
  const others = board.groups.filter((other) => other !== group);
  const frames = others.map((other) => frameOf(board, camera, other));
  const isFree = (place) => !frames.some((other) => overlaps({ ...place, width, height }, other));
  return places.find(isFree) ?? places[0];
}

/** 台紙と見出しを合わせた範囲（ボード座標）。 */
function frameOf(board, camera, group) {
  const { x, y, width, height } = panelOf(board, group);
  const headerHeight = (headerOf(board, group, camera)?.rect.height ?? 0) / camera.scale;
  return { x, y: y - headerHeight, width, height: height + headerHeight };
}

function grow({ x, y, width, height }, by) {
  return { x: x - by, y: y - by, width: width + by * 2, height: height + by * 2 };
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}
