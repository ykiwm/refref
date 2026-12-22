// 履歴：「元に戻す」「やり直す」のために、操作が1つ終わるたびにボードの写しを取っておく。
//
// 写しに入るのは位置や大きさなどの文字と数字だけなので、何十回ぶん取っても軽い。
// 絵そのものは pictures.js が、写しに残っている間は消さずに持っておく。
//
// 履歴は保存しない。アプリを閉じるか、別のボードを開くと空になる。

const LIMIT = 100; // さかのぼれる回数

export class History {
  #past = []; // 前の写し。古い順
  #future = []; // 元に戻した写し。次にやり直すものが最後
  #present;
  #isScheduled = false;

  /** isBusy は、画像をなぞっている途中など、操作がまだ終わっていないとき true を返す関数。 */
  constructor({ board, pictures, isBusy }) {
    Object.assign(this, { board, pictures, isBusy });
    this.#present = board.snapshot();
    this.onChange = () => {}; // 操作が1つ、履歴に加わった
  }

  get canUndo() {
    return this.#past.length > 0;
  }

  get canRedo() {
    return this.#future.length > 0;
  }

  /** 履歴を空にして、今のボードから始める（ボードを開いたとき）。 */
  reset() {
    this.#past = [];
    this.#future = [];
    this.#present = this.board.snapshot();
  }

  /**
   * ボードが変わったときと、指を離したときに呼ぶ。
   * 何枚も続けて加えたときなどに1回の操作として数えるよう、今の処理が全部終わってから写しを取る。
   */
  schedule() {
    if (this.#isScheduled) return;
    this.#isScheduled = true;
    queueMicrotask(() => {
      this.#isScheduled = false;
      if (!this.isBusy()) this.#record();
    });
  }

  /** 元に戻す。戻せたら true。 */
  undo() {
    return this.#move(this.#past, this.#future);
  }

  /** やり直す。やり直せたら true。 */
  redo() {
    return this.#move(this.#future, this.#past);
  }

  #move(from, to) {
    if (this.isBusy()) return false;
    this.#record();
    if (from.length === 0) return false;
    to.push(this.#present);
    const { items, groups } = from.pop();
    // 再生のしかた（停止・コマ・速さ）は、戻す対象にしない。画像を動かしたのを戻しただけで、止めたGIFが動き出さないように
    const now = new Map(this.#present.items.map((item) => [item.id, item]));
    this.board.replace(
      items.map((item) => {
        const { stillFrame, speed } = now.get(item.id) ?? item;
        return { ...item, stillFrame, speed };
      }),
      groups,
    );
    this.#present = this.board.snapshot();
    return true;
  }

  #record() {
    const now = this.board.snapshot();
    // 画像は選ぶだけで一番手前に出る。それを1回と数えると、「元に戻す」を押しても
    // 何も起きないように見えるので、重なり順だけの違いは数えない。再生のしかたも数えない
    const isStep = !isSame(this.#present, now);
    if (isStep) {
      this.#past.push(this.#present);
      if (this.#past.length > LIMIT) this.#past.shift();
      this.#future = [];
    }
    this.#present = now;
    if (!isStep) return;
    this.#forgetPictures();
    this.onChange();
  }

  /** もう戻ってくることのない絵を手放す。 */
  #forgetPictures() {
    const ids = new Set();
    for (const { items } of [...this.#past, this.#present]) for (const { id } of items) ids.add(id);
    this.pictures.keepOnly(ids);
  }
}

/** 重なり順と、再生のしかたのほかは、すべて同じか。 */
function isSame(a, b) {
  return (
    isSameList(a.items, b.items, ['x', 'y', 'width', 'height', 'groupId']) &&
    isSameList(a.groups, b.groups, ['name', 'color'])
  );
}

function isSameList(a, b, keys) {
  if (a.length !== b.length) return false;
  const byId = new Map(b.map((entry) => [entry.id, entry]));
  return a.every((entry) => {
    const other = byId.get(entry.id);
    return other && keys.every((key) => entry[key] === other[key]);
  });
}
