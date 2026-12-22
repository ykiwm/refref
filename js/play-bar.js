// 再生のバー：動く画像の再生・停止、コマ送り、速さの変更、コマの一覧の開け閉め。
//
// 相手は、選んでいる中の動く画像。1枚も選んでいなければ、ボードの動く画像すべて。
// コマ送りと速さは、動く画像を選んでいるときだけ出す。コマの番号と一覧は、1枚だけのとき。

import { FrameStrip } from './frame-strip.js';

const SPEEDS = [1, 0.5, 0.25, 2]; // 速さのボタンを押すと、この順に切り替わる

export class PlayBar {
  constructor({ bar, strip, board, selection, animations }) {
    Object.assign(this, { bar, board, selection, animations });
    this.speedButton = bar.querySelector('#speed-button');
    this.backButton = bar.querySelector('#frame-back-button');
    this.playButton = bar.querySelector('#play-button');
    this.nextButton = bar.querySelector('#frame-next-button');
    this.counter = bar.querySelector('#frame-counter');
    this.stripButton = bar.querySelector('#strip-button');
    this.strip = new FrameStrip({ strip, onPick: (index) => this.goTo(index) });
    this.isStripOpen = false; // 一覧を開いているか。別のGIFを選んでも開いたまま
    this.items = []; // 相手の画像
    this.isAll = true; // 何も選んでいないので、全部が相手か

    this.speedButton.addEventListener('click', () => this.changeSpeed());
    this.backButton.addEventListener('click', () => this.step(-1));
    this.playButton.addEventListener('click', () => this.toggle());
    this.nextButton.addEventListener('click', () => this.step(1));
    this.stripButton.addEventListener('click', () => this.toggleStrip());
  }

  #chooseItems() {
    const isAnimated = (item) => this.animations.isAnimated(item);
    const selected = this.selection.items.filter(isAnimated);
    this.isAll = selected.length === 0;
    this.items = this.isAll ? this.board.items.filter(isAnimated) : selected;
  }

  /** 相手を選び直し、ボタンの見た目を合わせる。何かが変わるたびに、描き直しの前に呼ぶ。 */
  update() {
    this.#chooseItems();
    this.animations.focus(this.isAll ? [] : this.items);

    this.bar.hidden = this.items.length === 0;
    this.playButton.textContent = (this.isAll ? 'すべて' : '') + (this.#isPlaying ? '停止' : '再生');
    for (const part of [this.speedButton, this.backButton, this.nextButton]) part.hidden = this.isAll;
    const isSingle = this.items.length === 1 && !this.isAll;
    this.counter.hidden = !isSingle;
    this.stripButton.hidden = !isSingle;
    this.#updateStrip(isSingle);
    if (this.isAll) return;

    this.speedButton.textContent = `x${this.items[0].speed}`;
    this.speedButton.setAttribute('aria-label', `再生の速さ：${this.items[0].speed}倍`);
    const canStep = this.items.some((item) => this.animations.countOf(item) > 0);
    this.backButton.disabled = !canStep;
    this.nextButton.disabled = !canStep;
  }

  #updateStrip(isSingle) {
    this.stripButton.setAttribute('aria-pressed', this.isStripOpen);
    const [item] = this.items;
    const count = isSingle ? this.animations.countOf(item) : 0;
    if (!this.isStripOpen || !count) {
      this.strip.hide();
      return;
    }
    const ratio = item.width / item.height;
    this.strip.show({ id: item.id, ...this.animations.sourceOf(item), count, ratio });
  }

  /** 「今のコマ / 全部のコマ数」と、一覧の枠を書き直す。再生中はコマが変わるたびに呼ばれる。 */
  showFrame() {
    if (this.counter.hidden) return;
    const [item] = this.items;
    const count = this.animations.countOf(item);
    const frame = this.animations.frameOf(item);
    const text = count ? `${frame + 1} / ${count}` : '';
    if (this.counter.textContent !== text) this.counter.textContent = text;
    this.strip.follow(frame, item.stillFrame === null);
  }

  // 選び直した直後の、まだ描き直していないうちに押されることもあるので、どの操作でも相手を選び直す

  toggle() {
    this.#chooseItems();
    if (this.items.length === 0) return;
    const willStop = this.#isPlaying;
    // すでに止めている画像は、止めたコマのままにする
    const changed = this.items.filter((item) => (item.stillFrame === null) === willStop);
    this.board.setPlayback(
      changed.map((item) => [item, { stillFrame: willStop ? this.animations.frameOf(item) : null }]),
    );
  }

  /** 1コマ進める（1）・戻す（-1）。再生中なら止める。端まで行ったら反対の端に回る。 */
  step(direction) {
    this.#chooseItems();
    if (this.isAll) return;
    const changes = [];
    for (const item of this.items) {
      const count = this.animations.countOf(item);
      if (!count) continue;
      const stillFrame = (this.animations.frameOf(item) + direction + count) % count;
      changes.push([item, { stillFrame }]);
    }
    if (changes.length > 0) this.board.setPlayback(changes);
  }

  /** 一覧で押されたコマに飛んで、そこで止める。 */
  goTo(stillFrame) {
    this.#chooseItems();
    if (this.items.length === 1) this.board.setPlayback([[this.items[0], { stillFrame }]]);
  }

  toggleStrip() {
    this.isStripOpen = !this.isStripOpen;
    if (!this.isStripOpen) this.strip.clear();
    this.update();
    this.showFrame();
  }

  /** 次の速さにする。何枚か選んでいるときは、全部を同じ速さにそろえる。 */
  changeSpeed() {
    this.#chooseItems();
    if (this.isAll) return;
    const speed = SPEEDS[(SPEEDS.indexOf(this.items[0].speed) + 1) % SPEEDS.length];
    this.board.setPlayback(this.items.map((item) => [item, { speed }]));
  }

  get #isPlaying() {
    return this.items.some((item) => item.stillFrame === null);
  }
}
