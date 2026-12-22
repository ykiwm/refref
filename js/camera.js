// カメラ：キャンバスのどこを、どの大きさで見ているか。
//
// 位置には2種類ある。
//   ボード座標 … 果てのないキャンバス上の位置（画像の x, y はこちら）
//   画面座標   … 画面の左上を (0, 0) とした位置（指やマウスの位置はこちら）
// 2つの変換は、必ずこのファイルの toScreen / toBoard / rectToScreen を通す。

export const MIN_SCALE = 0.05; // 5%
export const MAX_SCALE = 20; // 2000%

export class Camera {
  constructor() {
    this.scale = 1;
    // ボード座標の (0, 0) が、画面のどこに見えているか
    this.offsetX = 0;
    this.offsetY = 0;
    // 画面の大きさ
    this.width = 0;
    this.height = 0;
    this.onChange = () => {};
  }

  toScreen(point) {
    return {
      x: point.x * this.scale + this.offsetX,
      y: point.y * this.scale + this.offsetY,
    };
  }

  toBoard(point) {
    return {
      x: (point.x - this.offsetX) / this.scale,
      y: (point.y - this.offsetY) / this.scale,
    };
  }

  rectToScreen(rect) {
    const { x, y } = this.toScreen(rect);
    return { x, y, width: rect.width * this.scale, height: rect.height * this.scale };
  }

  get screenCenter() {
    return { x: this.width / 2, y: this.height / 2 };
  }

  /** 画面の大きさが変わっても（タブレットの回転など）、真ん中に見えているものを保つ。 */
  resize(width, height) {
    const center = this.toBoard(this.screenCenter);
    this.width = width;
    this.height = height;
    this.#placeAt(center, this.screenCenter);
    this.onChange();
  }

  /**
   * 今の見え方。画面の大きさが違っても同じ所を開けるよう、
   * 画面の真ん中に見えているボード上の点 (x, y) と拡大率で表す。
   */
  get view() {
    return { ...this.toBoard(this.screenCenter), scale: this.scale };
  }

  set view({ x, y, scale }) {
    this.scale = scale;
    this.#placeAt({ x, y }, this.screenCenter);
    this.onChange();
  }

  /** 画面上の長さぶんだけ、見ている場所をずらす。 */
  panBy(dx, dy) {
    this.offsetX += dx;
    this.offsetY += dy;
    this.onChange();
  }

  /**
   * 画面上の点 from を基準に、factor 倍に拡大縮小する。
   * from の下にあったボード上の点は、拡大縮小のあと to の下に来る
   * （2本指の操作では、指の間の点が from から to へ動く）。
   */
  zoomAt(from, factor, to = from) {
    const anchor = this.toBoard(from);
    // 「全体を表示」で5%より小さくなっているときは、そこを下限として扱う
    const min = Math.min(MIN_SCALE, this.scale);
    this.scale = clamp(this.scale * factor, min, MAX_SCALE);
    this.#placeAt(anchor, to);
    this.onChange();
  }

  /**
   * ボード上の範囲 bounds が、画面上の範囲 area にちょうど収まるようにする。
   * 「すべて収める」ことを優先するので、必要なら5%より小さくする。
   */
  fit(bounds, area, maxScale = MAX_SCALE) {
    this.scale = Math.min(area.width / bounds.width, area.height / bounds.height, maxScale);
    this.#placeAt(centerOf(bounds), centerOf(area));
    this.onChange();
  }

  /** ボード上の点が、画面上の点の下に来るようにする。 */
  #placeAt(boardPoint, screenPoint) {
    this.offsetX = screenPoint.x - boardPoint.x * this.scale;
    this.offsetY = screenPoint.y - boardPoint.y * this.scale;
  }
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function centerOf(rect) {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}
