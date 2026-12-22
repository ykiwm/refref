// 選択枠の四隅の持ち手：当たり判定と、大きさ変更の計算。

// fx, fy は、枠の中での位置（左上が 0, 0 で、右下が 1, 1）
export const CORNERS = [
  { fx: 0, fy: 0, cursor: 'nwse-resize' },
  { fx: 1, fy: 0, cursor: 'nesw-resize' },
  { fx: 0, fy: 1, cursor: 'nesw-resize' },
  { fx: 1, fy: 1, cursor: 'nwse-resize' },
];

// これより小さくはできない（長いほうの辺の長さ・ボード座標）
const MIN_SIDE = 8;

export function cornerPoint(rect, corner) {
  return {
    x: rect.x + rect.width * corner.fx,
    y: rect.y + rect.height * corner.fy,
  };
}

/**
 * 画面上の点が、どの持ち手に触れているか。触れていなければ null。
 * 枠の外側へは reach の長さまで反応する。内側は枠の1/3までにとどめ、
 * 小さく見えている画像でも、真ん中をつかんで動かせるようにする。
 */
export function cornerAt(screenRect, point, reach) {
  const reachInX = Math.min(reach, screenRect.width / 3);
  const reachInY = Math.min(reach, screenRect.height / 3);
  const hit = CORNERS.find((corner) => {
    const at = cornerPoint(screenRect, corner);
    // 枠の外へ向かう向きを正とした、持ち手からのずれ
    const outX = (point.x - at.x) * (corner.fx ? 1 : -1);
    const outY = (point.y - at.y) * (corner.fy ? 1 : -1);
    return outX >= -reachInX && outX <= reach && outY >= -reachInY && outY <= reach;
  });
  return hit ?? null;
}

/**
 * 持ち手を (dx, dy) だけ動かしたときの、新しい位置と大きさ。
 * 向かい側の角は動かさず、縦横の比率を保つ。
 */
export function resizeRect(start, corner, dx, dy) {
  // 向かい側の角から、つかんだ角へ向かう対角線
  const diagonalX = start.width * (corner.fx ? 1 : -1);
  const diagonalY = start.height * (corner.fy ? 1 : -1);
  // 指の動きのうち、対角線に沿ったぶんだけを倍率に使う
  const along = dx * diagonalX + dy * diagonalY;
  const wanted = 1 + along / (diagonalX ** 2 + diagonalY ** 2);
  const smallest = Math.min(1, MIN_SIDE / Math.max(start.width, start.height));
  const ratio = Math.max(wanted, smallest);

  const width = start.width * ratio;
  const height = start.height * ratio;
  return {
    x: corner.fx ? start.x : start.x + start.width - width,
    y: corner.fy ? start.y : start.y + start.height - height,
    width,
    height,
  };
}
