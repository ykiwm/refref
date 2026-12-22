// グループの見た目：後ろに敷く台紙と、その上端に付く見出しの帯の、位置と大きさ。
//
// 台紙は画像と一緒に拡大縮小する。見出しは、縮小しても名前が読めるよう、
// 画面上でほぼ同じ大きさに保つ。描画（renderer.js）、押した場所の判定（hit-test.js）、
// 名前の入力欄や色の一覧の位置（group-tools.js）は、みなここの計算を使う。

import { boundsOf, DEFAULT_GROUP_COLOR } from './board.js';

export const GROUP_COLORS = [
  { name: '灰', value: DEFAULT_GROUP_COLOR },
  { name: '赤', value: '#8f3b3b' },
  { name: '橙', value: '#96561f' },
  { name: '黄', value: '#7d6a1a' },
  { name: '緑', value: '#3d7540' },
  { name: '青緑', value: '#26736f' },
  { name: '青', value: '#335f9b' },
  { name: '紫', value: '#694a9b' },
  { name: '桃', value: '#97477a' },
  { name: '白', value: '#dcdcdc' },
];

const PADDING = 16; // 画像のまわりに台紙がはみ出す幅（ボード座標）
const HEADER_MAX = 36; // 見出しの高さ（画面座標）
const HEADER_MIN = 20;
const HEADER_MIN_WIDTH = 40; // 台紙がこれより細く写っているときは、見出しを出さない

/** 台紙の範囲（ボード座標）。 */
export function panelOf(board, group) {
  const { x, y, width, height } = boundsOf(board.membersOf(group.id));
  return {
    x: x - PADDING,
    y: y - PADDING,
    width: width + PADDING * 2,
    height: height + PADDING * 2,
  };
}

/** 見出しの範囲（画面座標）。{ rect, swatch, name, fontSize }。小さすぎて出さないときは null。 */
export function headerOf(board, group, camera) {
  const panel = camera.rectToScreen(panelOf(board, group));
  if (panel.width < HEADER_MIN_WIDTH) return null;
  const height = Math.max(HEADER_MIN, Math.min(HEADER_MAX, HEADER_MAX * camera.scale * 2));
  const rect = { x: panel.x, y: panel.y - height, width: panel.width, height };
  return {
    rect,
    swatch: { x: rect.x, y: rect.y, width: height, height },
    name: { x: rect.x + height, y: rect.y, width: rect.width - height, height },
    fontSize: height * 0.45,
  };
}

/** 「全体を表示」で見せる範囲（ボード座標）。画像がなければ null。 */
export function contentBounds(board) {
  return boundsOf([...board.items, ...board.groups.map((group) => panelOf(board, group))]);
}

/** 見出しが画像の上に出るぶん、「全体を表示」で空けておく高さ（画面座標）。 */
export function headerSpace(board) {
  return board.groups.length > 0 ? HEADER_MAX : 0;
}

/** 台紙の色の上で読みやすい文字の色。 */
export function textColorOn(color) {
  const [red, green, blue] = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
  return red * 0.299 + green * 0.587 + blue * 0.114 > 150 ? '#1c1c1c' : '#ffffff';
}
