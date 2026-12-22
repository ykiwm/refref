// 画像の読み込み：選ばれたファイルを絵にして、ボードの空いている所に並べる。

import { decodePicture } from './pictures.js';

// 元の大きさがばらばらでも見やすく並ぶよう、長いほうの辺をこの範囲にそろえる。
// 小さくするのは置いたときの見た目だけで、絵そのものは元の細かさのまま残る
const LONG_SIDE_MAX = 400;
const LONG_SIDE_MIN = 200;
const GAP = 40;

/**
 * ファイルを順に読み込んでボードに加える。
 * 戻り値は、並べた範囲（1枚も読めなければ null）と、読めなかった枚数。
 */
export async function importFiles(files, board, pictures, onProgress) {
  const loaded = [];
  for (const [index, file] of files.entries()) {
    onProgress(index + 1, files.length);
    try {
      // 動画などの大きなファイルを、むだに読み込まないようにする（種類が不明なら試す）
      if (file.type && !file.type.startsWith('image/')) throw new Error('画像ではない');
      // 選んだファイルは後から読めなくなることがあるので、中身を先に写し取る
      const blob = new Blob([await file.arrayBuffer()], { type: file.type });
      loaded.push(await decodePicture(blob));
    } catch (error) {
      console.warn('読み込めなかった画像:', file.name, error);
    }
  }

  const failed = files.length - loaded.length;
  if (loaded.length === 0) return { area: null, failed };

  const { rects, width, height } = arrange(loaded.map(({ image }) => initialSize(image)));
  const origin = freePlace(board.bounds(), width, height);
  loaded.forEach((picture, i) => {
    const { x, y, ...size } = rects[i];
    const item = board.add({ x: origin.x + x, y: origin.y + y, ...size });
    pictures.add(item.id, picture);
  });
  return { area: { ...origin, width, height }, failed };
}

function initialSize({ naturalWidth: width, naturalHeight: height }) {
  const longSide = Math.max(width, height);
  let ratio = 1;
  if (longSide > LONG_SIDE_MAX) ratio = LONG_SIDE_MAX / longSide;
  // 小さなドット絵は、ドットの形がくずれないよう整数倍で大きくする
  else if (longSide < LONG_SIDE_MIN) ratio = Math.ceil(LONG_SIDE_MIN / longSide);
  return { width: width * ratio, height: height * ratio };
}

/** 正方形に近います目に並べる。1ますの幅と高さは、その列・行で一番大きい画像に合わせる。 */
function arrange(sizes) {
  const columns = Math.ceil(Math.sqrt(sizes.length));
  const columnWidths = [];
  const rowHeights = [];
  sizes.forEach(({ width, height }, i) => {
    const column = i % columns;
    const row = Math.floor(i / columns);
    columnWidths[column] = Math.max(columnWidths[column] ?? 0, width);
    rowHeights[row] = Math.max(rowHeights[row] ?? 0, height);
  });

  const total = (lengths) => lengths.reduce((sum, length) => sum + length + GAP, -GAP);
  const startOf = (lengths, index) =>
    lengths.slice(0, index).reduce((sum, length) => sum + length + GAP, 0);

  const rects = sizes.map(({ width, height }, i) => {
    const column = i % columns;
    const row = Math.floor(i / columns);
    return {
      x: startOf(columnWidths, column) + (columnWidths[column] - width) / 2,
      y: startOf(rowHeights, row) + (rowHeights[row] - height) / 2,
      width,
      height,
    };
  });
  return { rects, width: total(columnWidths), height: total(rowHeights) };
}

/** 今ある画像と重ならない場所。全体が細長くならないよう、下か右の短くなるほうを選ぶ。 */
function freePlace(existing, width, height) {
  if (!existing) return { x: -width / 2, y: -height / 2 };
  return existing.width > existing.height
    ? { x: existing.x, y: existing.y + existing.height + GAP }
    : { x: existing.x + existing.width + GAP, y: existing.y };
}
