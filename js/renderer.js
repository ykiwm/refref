// 描画：カメラとボードの今の状態を、画面の canvas に描く。

import { CORNERS, cornerPoint } from './handles.js';

const FRAME_COLOR = '#4db2ff';
const HANDLE_SIZE = 14;

// 絵の1ドットが画面でこの大きさ以上になったら、ぼかさずくっきり描く
const CRISP_FROM = 2;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.context = canvas.getContext('2d', { alpha: false });
    this.background = getComputedStyle(document.body).backgroundColor;
    this.width = 0;
    this.height = 0;
  }

  /** canvas の細かさを、画面の大きさと解像度に合わせる。 */
  resize() {
    this.pixelRatio = window.devicePixelRatio || 1;
    this.width = this.canvas.clientWidth;
    this.height = this.canvas.clientHeight;
    this.canvas.width = Math.round(this.width * this.pixelRatio);
    this.canvas.height = Math.round(this.height * this.pixelRatio);
  }

  draw(camera, board, pictures) {
    const { context } = this;
    context.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, 0, 0);
    context.fillStyle = this.background;
    context.fillRect(0, 0, this.width, this.height);

    pictures.beginFrame();
    for (const item of board.items) {
      const rect = camera.rectToScreen(item);
      if (!this.#isVisible(rect)) continue;
      const picture = pictures.get(item.id, Math.max(rect.width, rect.height) * this.pixelRatio);
      if (picture) this.#drawPicture(picture, rect);
      else this.#drawMissing(rect);
    }
    pictures.endFrame();

    if (board.selected) this.#drawFrame(camera.rectToScreen(board.selected));
  }

  #isVisible({ x, y, width, height }) {
    return x < this.width && y < this.height && x + width > 0 && y + height > 0;
  }

  #drawPicture({ bitmap, isOriginal }, rect) {
    const { context } = this;
    context.imageSmoothingEnabled = !isOriginal || rect.width / bitmap.width < CRISP_FROM;
    context.imageSmoothingQuality = 'medium';
    context.drawImage(bitmap, rect.x, rect.y, rect.width, rect.height);
  }

  // まだ読み込めていない画像や、読み込めなかった画像は、灰色の四角で場所を示す
  #drawMissing(rect) {
    this.context.fillStyle = '#4a4a4a';
    this.context.fillRect(rect.x, rect.y, rect.width, rect.height);
  }

  // 枠と持ち手は、拡大率に関係なくいつも同じ太さ・大きさで描く
  #drawFrame(rect) {
    const { context } = this;
    context.lineWidth = 2;
    context.strokeStyle = FRAME_COLOR;
    context.strokeRect(rect.x, rect.y, rect.width, rect.height);

    context.fillStyle = '#fff';
    for (const corner of CORNERS) {
      const at = cornerPoint(rect, corner);
      const left = at.x - HANDLE_SIZE / 2;
      const top = at.y - HANDLE_SIZE / 2;
      context.fillRect(left, top, HANDLE_SIZE, HANDLE_SIZE);
      context.strokeRect(left, top, HANDLE_SIZE, HANDLE_SIZE);
    }
  }
}
