// 描画：カメラとボードの今の状態を、画面の canvas に描く。

import { boundsOf } from './board.js';
import { headerOf, panelOf, textColorOn } from './group-view.js';
import { CORNERS, cornerPoint } from './handles.js';

const FRAME_COLOR = '#4db2ff';
const AREA_COLOR = 'rgb(77 178 255 / 20%)';
const MEMBER_LINE = 5; // まとめて選んだ画像の、1枚ずつの縁の太さ
const SWATCH_COLORS = ['#e5554f', '#f2c230', '#4fb356', '#4a8fe7'];
const HANDLE_SIZE = 14;
const DROP_COLOR = '#ffd84d'; // 「今離せばグループに入る」の合図
const DROP_LINE = 6;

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

  draw(camera, board, selection, pictures, animations, groupDrop) {
    const { context } = this;
    context.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, 0, 0);
    context.fillStyle = this.background;
    context.fillRect(0, 0, this.width, this.height);

    // 台紙はすべての画像より奥に敷く。グループでない画像を隠してしまわないように
    const { groups } = board;
    for (const group of groups) this.#drawPanel(camera.rectToScreen(panelOf(board, group)), group);

    pictures.beginFrame();
    animations.beginFrame();
    for (const item of board.items) {
      const rect = camera.rectToScreen(item);
      if (!this.#isVisible(rect)) continue;
      const picture =
        animations.get(item) ??
        pictures.get(item.id, Math.max(rect.width, rect.height) * this.pixelRatio);
      if (picture) this.#drawPicture(picture, rect);
      else this.#drawMissing(rect);
    }
    pictures.endFrame();
    animations.endFrame();

    for (const group of groups) {
      const header = headerOf(board, group, camera);
      if (header && this.#isVisible(header.rect)) this.#drawHeader(header, group);
    }

    this.#drawSelection(camera, board, selection);
    if (groupDrop.group) this.#drawDrop(camera, board, groupDrop);
  }

  #drawSelection(camera, board, selection) {
    const { items, area } = selection;
    if (items.length > 1) {
      for (const item of items) this.#drawOutline(camera.rectToScreen(item), MEMBER_LINE);
    }
    if (selection.isSolo && items.length === 1) {
      // 1枚だけを選んでいても、どのグループの中かが分かるようにする
      this.#drawOutline(camera.rectToScreen(boundsOf(board.unitOf(items[0]))), 2, [6, 6]);
    }
    if (items.length > 0) this.#drawFrame(camera.rectToScreen(boundsOf(items)));

    if (area) {
      for (const item of selection.itemsIn(area)) {
        this.#drawOutline(camera.rectToScreen(item), MEMBER_LINE);
      }
      const rect = camera.rectToScreen(area);
      this.context.fillStyle = AREA_COLOR;
      this.context.fillRect(rect.x, rect.y, rect.width, rect.height);
      this.#drawOutline(rect, 1);
    }
  }

  /** 見出しの上で待っている間、色を左から満たしていく。満ちたら、グループ全体を光る枠で囲む。 */
  #drawDrop(camera, board, { group, progress }) {
    const header = headerOf(board, group, camera);
    if (!header) return;
    const { context } = this;
    const { x, y, width, height } = header.rect;
    const panel = camera.rectToScreen(panelOf(board, group));
    context.save();
    context.beginPath();
    context.roundRect(x, y, width, height, [8, 8, 0, 0]);
    context.clip();
    context.globalAlpha = 0.4; // 名前が透けて読めるように
    context.fillStyle = DROP_COLOR;
    context.fillRect(x, y, width * progress, height);
    context.restore();

    context.save();
    context.beginPath();
    context.roundRect(x, y, width, height + panel.height, [8, 8, 0, 0]);
    context.strokeStyle = DROP_COLOR;
    context.lineWidth = progress === 1 ? DROP_LINE : 2;
    if (progress === 1) {
      context.shadowColor = DROP_COLOR;
      context.shadowBlur = 24 * this.pixelRatio;
    }
    context.stroke();
    context.restore();
  }

  #isVisible({ x, y, width, height }) {
    return x < this.width && y < this.height && x + width > 0 && y + height > 0;
  }

  #drawPanel(rect, { color }) {
    if (!this.#isVisible(rect)) return;
    this.context.fillStyle = color;
    this.context.fillRect(rect.x, rect.y, rect.width, rect.height);
  }

  #drawHeader({ rect, swatch, name, fontSize }, group) {
    const { context } = this;
    const textColor = textColorOn(group.color);
    context.save();
    context.beginPath();
    // 台紙に1ピクセル重ねる（ぴったり並べると、境目にうっすら線が見えるため）
    context.roundRect(rect.x, rect.y, rect.width, rect.height + 1, [8, 8, 0, 0]);
    context.clip(); // 長い名前が、帯の外へはみ出さないように
    context.fillStyle = group.color;
    context.fill();

    this.#drawSwatch(swatch, textColor);

    context.fillStyle = textColor;
    context.font = `600 ${fontSize}px system-ui, sans-serif`;
    context.textBaseline = 'middle';
    context.fillText(group.name, name.x, name.y + name.height / 2);
    context.restore();
  }

  // 色を選ぶボタン。押すと色が選べると分かるよう、4色に塗り分けた丸にする
  #drawSwatch(rect, ringColor) {
    const { context } = this;
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    const radius = rect.height * 0.28;
    SWATCH_COLORS.forEach((color, i) => {
      context.beginPath();
      context.moveTo(x, y);
      context.arc(x, y, radius, (i * Math.PI) / 2, ((i + 1) * Math.PI) / 2);
      context.fillStyle = color;
      context.fill();
    });
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.lineWidth = 2;
    context.strokeStyle = ringColor;
    context.stroke();
  }

  #drawPicture({ bitmap, isOriginal }, rect) {
    const { context } = this;
    const width = bitmap.displayWidth ?? bitmap.width; // 動く画像のコマは、欄の名前が違う
    context.imageSmoothingEnabled = !isOriginal || rect.width / width < CRISP_FROM;
    context.imageSmoothingQuality = 'medium';
    context.drawImage(bitmap, rect.x, rect.y, rect.width, rect.height);
  }

  // まだ読み込めていない画像や、読み込めなかった画像は、灰色の四角で場所を示す
  #drawMissing(rect) {
    this.context.fillStyle = '#4a4a4a';
    this.context.fillRect(rect.x, rect.y, rect.width, rect.height);
  }

  // 線や持ち手は、拡大率に関係なくいつも同じ太さ・大きさで描く

  #drawOutline(rect, lineWidth, dash = []) {
    const { context } = this;
    context.lineWidth = lineWidth;
    context.strokeStyle = FRAME_COLOR;
    context.setLineDash(dash);
    context.strokeRect(rect.x, rect.y, rect.width, rect.height);
    context.setLineDash([]);
  }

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
