// コマの一覧：動く画像のすべてのコマを、小さな絵にして横に並べる。
//
// 小さな絵は、最初のコマから順に裏で作り、できたものから出す。
// 何百コマあっても軽いよう、コマごとに部品は作らず、見えている分だけを1枚の canvas に描く。
// 横送りはブラウザのスクロールに任せる。canvas の上に、全コマ分の幅を持つ透明な枠
// （scroller）を重ねておき、その動いた量を見て描く。

const CELL_HEIGHT = 64;
const CELL_WIDTH = { min: 40, max: 160 };
const GAP = 6;
const CURRENT_COLOR = '#4db2ff';
const EMPTY_COLOR = '#262626';

// 小さな絵は、何コマかずつ1枚の大きな絵（シート）に並べて持つ
const FRAMES_PER_SHEET = 32;
const SHARP_LIMIT = 300; // コマがこれより多いときは、メモリを節約して粗めに作る

const USER_SCROLL_TIME = 2000; // 手で送ったあと、この間（ミリ秒）は再生に合わせて動かさない

export class FrameStrip {
  #source = null; // 今並べている画像：{ id, blob, type, count, ratio }
  #sheets = [];
  #done = 0; // 小さな絵ができたコマ数
  #decoder = null;
  #isLoading = false;
  #round = 0; // 何回目の作り直しか。作った絵を手放すたびに増える
  #current = -1; // 今写しているコマ
  #autoScrollLeft = 0; // こちらで動かした位置。これと違えば、手で送られたということ
  #userScrollTime = -Infinity;
  #drawRequested = false;

  /** onPick(番号) は、コマが押されたときに呼ばれる。 */
  constructor({ strip, onPick }) {
    this.strip = strip;
    this.panel = strip.querySelector('.panel');
    this.canvas = strip.querySelector('canvas');
    this.scroller = strip.querySelector('.scroller');
    this.spacer = strip.querySelector('.spacer');
    this.context = this.canvas.getContext('2d');

    this.scroller.addEventListener('scroll', () => {
      if (Math.abs(this.scroller.scrollLeft - this.#autoScrollLeft) > 1) {
        this.#userScrollTime = performance.now();
      }
      this.#requestDraw();
    });
    this.scroller.addEventListener('wheel', (event) => {
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : 40;
      this.scroller.scrollLeft += (event.deltaX || event.deltaY) * unit;
    });
    this.scroller.addEventListener('click', (event) => {
      const { left } = this.scroller.getBoundingClientRect();
      const index = Math.floor((event.clientX - left + this.scroller.scrollLeft) / this.#step);
      if (this.#source && index >= 0 && index < this.#source.count) onPick(index);
    });
    // 矢印キーがスクロールではなくコマ送りに使われるよう、キーの相手にならないようにする
    this.scroller.addEventListener('focus', () => this.scroller.blur());
    window.addEventListener('resize', () => this.#requestDraw());
  }

  /** 並べて見せる。source は { id, blob, type, count, ratio（横 ÷ 縦） }。 */
  show(source) {
    const isNew = source.id !== this.#source?.id;
    if (isNew) this.clear();
    if (isNew || source.count !== this.#source.count) {
      this.#source = source;
      const width = source.count * this.#step - GAP;
      this.spacer.style.width = `${width}px`;
      this.panel.style.setProperty('--content-width', `${width}px`);
    }
    if (this.strip.hidden) {
      this.strip.hidden = false;
      this.#current = -1; // 開いたときに、今のコマが見える所まで送る
    }
    this.#load();
    this.#requestDraw();
  }

  /** 隠す。作った絵は、また開くときのために残す。 */
  hide() {
    this.strip.hidden = true;
  }

  /** 作った絵を手放す。 */
  clear() {
    this.#decoder?.close();
    this.#decoder = null;
    this.#round++;
    this.#source = null;
    this.#sheets = [];
    this.#done = 0;
    this.#current = -1;
  }

  /** 今のコマに枠を付ける。isPlaying は再生中か。描き直すたびに呼ばれる。 */
  follow(index, isPlaying) {
    if (this.strip.hidden || index === this.#current) return;
    const isFirst = this.#current < 0;
    this.#current = index;
    const isUserScrolling = performance.now() - this.#userScrollTime < USER_SCROLL_TIME;
    if (isFirst || !isPlaying || !isUserScrolling) this.#scrollTo(index);
    this.#requestDraw();
  }

  /** コマが見えていなければ、真ん中に来るように送る。 */
  #scrollTo(index) {
    const { scrollLeft, clientWidth } = this.scroller;
    const left = index * this.#step;
    const right = left + this.#cellWidth;
    if (left >= scrollLeft && right <= scrollLeft + clientWidth) return;
    this.scroller.scrollLeft = (left + right - clientWidth) / 2;
    this.#autoScrollLeft = this.scroller.scrollLeft; // 端では、頼んだとおりの位置にならない
  }

  get #cellWidth() {
    const width = Math.round(CELL_HEIGHT * (this.#source?.ratio ?? 1));
    return Math.max(CELL_WIDTH.min, Math.min(width, CELL_WIDTH.max));
  }

  /** コマ1つ分の、すき間も入れた幅。 */
  get #step() {
    return this.#cellWidth + GAP;
  }

  // ---- 小さな絵を作る ----

  /** まだの分を順に作る。途中で隠されたら休み、また開いたら続きから作る。 */
  async #load() {
    if (this.#isLoading) return;
    this.#isLoading = true;
    try {
      while (!this.strip.hidden && this.#source && this.#done < this.#source.count) {
        await this.#loadNext(this.#source);
      }
    } finally {
      this.#isLoading = false;
    }
  }

  async #loadNext(source) {
    // 待っている間に、別の画像に替わったり閉じられたりすることがある。そのときは結果を捨てる
    const round = this.#round;
    const isStale = () => this.#round !== round;
    try {
      if (!this.#decoder) {
        const data = await source.blob.arrayBuffer();
        if (isStale()) return;
        // 再生用（animations.js）とは別に用意し、再生のじゃまをしないようにする
        const decoder = new ImageDecoder({ data, type: source.type });
        this.#decoder = decoder;
        await decoder.tracks.ready;
        await decoder.completed;
        if (isStale()) return;
      }
      const { image } = await this.#decoder.decode({ frameIndex: this.#done });
      if (!isStale()) {
        this.#store(image, this.#done++);
        this.#requestDraw();
      }
      image.close();
    } catch (error) {
      if (isStale()) return;
      console.warn('一覧にできなかったコマ:', this.#done, error);
      this.#done = Infinity; // 途中で切れたファイル。残りは空のままにする
    }
    if (!isStale() && this.#done >= this.#source.count) {
      this.#decoder?.close();
      this.#decoder = null;
    }
  }

  #store(image, index) {
    const { count } = this.#source;
    const sheetIndex = Math.floor(index / FRAMES_PER_SHEET);
    if (!this.#sheets[sheetIndex]) {
      const pixelRatio = count > SHARP_LIMIT ? 1 : Math.min(2, window.devicePixelRatio || 1);
      const width = Math.round(this.#cellWidth * pixelRatio);
      const frames = Math.min(FRAMES_PER_SHEET, count - sheetIndex * FRAMES_PER_SHEET);
      const canvas = new OffscreenCanvas(width * frames, Math.round(CELL_HEIGHT * pixelRatio));
      this.#sheets[sheetIndex] = { canvas, width, context: canvas.getContext('2d') };
    }
    const { canvas, width, context } = this.#sheets[sheetIndex];
    const { displayWidth, displayHeight } = image;
    // 縦横の比率を保って、ますの真ん中に収める
    const ratio = Math.min(width / displayWidth, canvas.height / displayHeight);
    const w = displayWidth * ratio;
    const h = displayHeight * ratio;
    context.imageSmoothingEnabled = ratio < 1; // 小さなドット絵は、ぼかさずに大きくする
    context.imageSmoothingQuality = 'medium';
    const left = (index % FRAMES_PER_SHEET) * width;
    context.drawImage(image, left + (width - w) / 2, (canvas.height - h) / 2, w, h);
  }

  // ---- 描く ----

  #requestDraw() {
    if (this.#drawRequested) return;
    this.#drawRequested = true;
    requestAnimationFrame(() => {
      this.#drawRequested = false;
      if (!this.strip.hidden && this.#source) this.#draw();
    });
  }

  #draw() {
    const { canvas, context, scroller } = this;
    const pixelRatio = window.devicePixelRatio || 1;
    const viewWidth = scroller.clientWidth;
    const width = Math.round(viewWidth * pixelRatio);
    const height = Math.round(CELL_HEIGHT * pixelRatio);
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.clearRect(0, 0, viewWidth, CELL_HEIGHT);

    const { scrollLeft } = scroller;
    const first = Math.max(0, Math.floor(scrollLeft / this.#step));
    const last = Math.min(this.#source.count - 1, Math.floor((scrollLeft + viewWidth) / this.#step));
    for (let index = first; index <= last; index++) {
      this.#drawCell(index, index * this.#step - scrollLeft);
    }
  }

  #drawCell(index, x) {
    const { context } = this;
    const width = this.#cellWidth;
    context.fillStyle = EMPTY_COLOR;
    context.fillRect(x, 0, width, CELL_HEIGHT);
    const sheet = this.#sheets[Math.floor(index / FRAMES_PER_SHEET)];
    if (sheet && index < this.#done) {
      const from = (index % FRAMES_PER_SHEET) * sheet.width;
      context.drawImage(
        sheet.canvas, from, 0, sheet.width, sheet.canvas.height, x, 0, width, CELL_HEIGHT,
      );
    }

    const isCurrent = index === this.#current;
    context.font = '600 12px system-ui, sans-serif';
    context.textBaseline = 'middle';
    context.textAlign = 'center';
    const text = String(index + 1);
    const badge = context.measureText(text).width + 8;
    context.fillStyle = isCurrent ? CURRENT_COLOR : 'rgb(0 0 0 / 65%)';
    context.fillRect(x + width - badge, CELL_HEIGHT - 18, badge, 18);
    context.fillStyle = isCurrent ? '#10202c' : '#fff';
    context.fillText(text, x + width - badge / 2, CELL_HEIGHT - 8.5);

    if (!isCurrent) return;
    context.lineWidth = 4;
    context.strokeStyle = CURRENT_COLOR;
    context.strokeRect(x + 2, 2, width - 4, CELL_HEIGHT - 4);
  }
}
