// 押した場所の判定：画面上の点に何があるか。
//
// 描く順（奥から、台紙 → 画像 → 見出し）と逆に、手前から調べる。
// 結果は次のどれか。何もなければ null。
//   { kind: 'item', item }     … 画像
//   { kind: 'swatch', group }  … 見出しの色ボタン
//   { kind: 'name', group }    … 見出しのグループ名
//   { kind: 'panel', group }   … 台紙

import { contains } from './board.js';
import { headerOf, panelOf } from './group-view.js';

export function hitTest(board, camera, point) {
  const groups = board.groups.toReversed();
  for (const group of groups) {
    const header = headerOf(board, group, camera);
    if (header && contains(header.swatch, point)) return { kind: 'swatch', group };
    if (header && contains(header.name, point)) return { kind: 'name', group };
  }

  const boardPoint = camera.toBoard(point);
  const item = board.items.findLast((candidate) => contains(candidate, boardPoint));
  if (item) return { kind: 'item', item };

  const group = groups.find((candidate) => contains(panelOf(board, candidate), boardPoint));
  return group ? { kind: 'panel', group } : null;
}
