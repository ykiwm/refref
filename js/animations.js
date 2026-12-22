// 動く画像（GIF・動くWebP・APNG）の再生。
//
// コマは全部をためておくとメモリを使いすぎるので、「今のコマ」と「次のコマ」だけを持つ。
// 動かすのは画面に写っているものだけ。写らなくなったら手放す。
//
// 止めているかどうかは、画像のデータの stillFrame（board.js）が持つ：
//   null … 再生中   数 … そのコマ（0から数える）で止めている
//
// GIFのコマは前のコマとの違いだけを記録しているので、1つ戻るには最初から作り直すことになる。
// 長いGIFでは遅いため、戻るときは手前の何コマかをまとめて作り、取り置いておく。
//
// ブラウザにコマを取り出す機能（ImageDecoder）がなければ、これまでどおり止まった絵になる。

import { animatedTypeOf } from './animated-type.js';

const CAN_PLAY = 'ImageDecoder' in window;
const MAX_CHECKS = 6; // 動く画像かどうかを、同時に調べる数
const MEMORY_BUDGET = 256 * 1024 * 1024; // 再生に使うメモリの目安（バイト）
const FRAMES_IN_MEMORY = 4; // 1枚を再生する間にメモリに載る、おおよそのコマ数
const BACK_FRAMES = 8; // 戻るときに、まとめて作るコマ数
const RELEASE_AFTER = 3000; // 写らなくなってから手放すまで（ミリ秒）

export class Animations {
  #entries = new Map(); // 画像の id → { blob, type, bytes, player, ... }
  #frame = 0; // 今が何回目の描画か
  #focused = new Set(); // 選んでいる動く画像の id
  #checking = 0;
  #isTicking = false;

  constructor() {
    this.onFrame = () => {}; // コマが変わったので、描き直してほしい
    this.onFound = () => {}; // 動く画像が見つかった
  }

  /** ボードの画像の一覧に合わせる。初めて見る画像は、動く画像かどうかを裏で調べる。 */
  watch(items, pictures) {
    if (!CAN_PLAY) return;
    const data = pictures.dataOf(items.map((item) => item.id));
    for (const [id, entry] of this.#entries) {
      if (data.has(id)) continue;
      entry.player?.close();
      this.#entries.delete(id);
    }
    for (const [id, { blob, width = 0, height = 0 }] of data) {
      const entry = this.#entries.get(id);
      const bytes = width * height * 4 * FRAMES_IN_MEMORY + blob.size;
      if (entry) entry.bytes = bytes;
      else this.#entries.set(id, { blob, bytes, ...NEW_ENTRY });
    }
    this.#checkNext();
  }

  isAnimated(item) {
    return Boolean(this.#entries.get(item.id)?.type);
  }

  /** 今写している（止めているなら、写すことになっている）コマの番号。 */
  frameOf(item) {
    return item.stillFrame ?? this.#entries.get(item.id)?.player?.index ?? 0;
  }

  /** 全部のコマ数。まだ分からなければ 0。 */
  countOf(item) {
    return this.#entries.get(item.id)?.count ?? 0;
  }

  /** コマを取り出すもと：{ blob, type }。動く画像でなければ null。 */
  sourceOf(item) {
    const { blob, type } = this.#entries.get(item.id) ?? {};
    return type ? { blob, type } : null;
  }

  /** コマ送りをしそうな（選んでいる）画像。止まっていても、すぐ動かせるよう用意しておく。 */
  focus(items) {
    this.#focused = new Set(items.map((item) => item.id));
  }

  // type は、undefined（まだ調べていない）→ 'image/gif' など（動く）か null（動かない）
  #checkNext() {
    for (const entry of this.#entries.values()) {
      if (this.#checking >= MAX_CHECKS) return;
      if (entry.type !== undefined || entry.isChecking) continue;
      entry.isChecking = true;
      this.#checking++;
      animatedTypeOf(entry.blob)
        .catch((error) => {
          console.warn(error);
          return null;
        })
        .then((type) => {
          entry.type = type;
          this.#checking--;
          if (type) this.onFound();
          this.#checkNext();
        });
    }
  }

  // ---- 描画。renderer.js が beginFrame → get を写っている画像の数だけ → endFrame の順に呼ぶ ----

  beginFrame() {
    this.#frame++;
  }

  /** 今のコマを { bitmap, isOriginal } で返す。動かない画像や、まだ用意できていなければ null。 */
  get(item) {
    const entry = this.#entries.get(item.id);
    if (!entry?.type) return null;
    entry.seenAt = this.#frame;
    entry.item = item;
    const bitmap = entry.player?.image;
    return bitmap ? { bitmap, isOriginal: true } : null;
  }

  endFrame() {
    const now = performance.now();
    for (const entry of this.#entries.values()) {
      if (this.#isSeen(entry)) entry.seenTime = now;
      else if (entry.player && now - entry.seenTime > RELEASE_AFTER) this.#release(entry);
    }
    for (const [id, entry] of this.#entries) {
      if (!entry.type || !this.#isSeen(entry)) continue;
      const isFocused = this.#focused.has(id);
      // 1コマ目で止まっているなら、ふだんは pictures.js の絵で足りる
      if (!entry.player && (entry.item.stillFrame !== 0 || isFocused)) {
        this.#open(entry, isFocused && this.#focused.size === 1);
      }
      entry.player?.follow(entry.item);
    }
    this.#startTicking();
  }

  #isSeen(entry) {
    return entry.seenAt === this.#frame;
  }

  /**
   * 再生の用意をする。メモリの目安を超えるなら、空くまで待つ（その間は止まった絵で描く）。
   * 1枚だけ選んでいる画像（isUrgent）は、待たずに用意する。
   */
  #open(entry, isUrgent) {
    const opened = [...this.#entries.values()].filter((other) => other.player);
    let total = opened.reduce((sum, { bytes }) => sum + bytes, entry.bytes);
    for (const other of opened) {
      if (total <= MEMORY_BUDGET) break;
      if (this.#isSeen(other)) continue;
      total -= other.bytes;
      this.#release(other);
    }
    // 1枚だけで目安を超える大きな画像は、ほかに何も再生していなければ動かす
    if (total > MEMORY_BUDGET && total > entry.bytes && !isUrgent) return;

    entry.player = new Player(entry.blob, entry.type, {
      onCount: (count) => {
        entry.count = count;
        this.onFound();
      },
      onImage: () => {
        if (this.#isSeen(entry)) this.onFrame();
      },
      onFail: (error) => {
        console.warn('再生できなかった画像:', error);
        this.#release(entry);
        entry.type = null;
        this.onFound();
      },
    });
  }

  #release(entry) {
    entry.player.close();
    entry.player = null;
  }

  // 画面の書き換えのたびに、コマを進める時刻かどうかを見る。動いているものがなければ休む
  #startTicking() {
    if (this.#isTicking || !this.#playing().length) return;
    this.#isTicking = true;
    requestAnimationFrame(() => {
      this.#isTicking = false;
      const now = performance.now();
      const changed = this.#playing().filter((player) => player.tick(now));
      if (changed.length) this.onFrame();
      this.#startTicking();
    });
  }

  #playing() {
    return [...this.#entries.values()]
      .filter((entry) => entry.player && entry.item.stillFrame === null && this.#isSeen(entry))
      .map((entry) => entry.player);
  }
}

const NEW_ENTRY = {
  type: undefined, // まだ調べていない
  count: 0, // コマ数。一度用意するまで分からない
  item: null, // board.js の画像のデータ
  player: null,
  seenAt: -1, // 最後に写ったのは何回目の描画か
  seenTime: 0,
};

/** 動く画像1枚の再生係。 */
class Player {
  image = null; // 今のコマの絵
  index = 0; // 今のコマの番号
  #next = null; // 次のコマの絵。再生中に先回りして用意しておく
  #count = 0;
  #cache = new Map(); // 止めてコマ送りをしている間の取り置き：番号 → 絵
  #still = null;
  #speed = 1;
  #dueAt = 0; // 次のコマに進む時刻
  #decoder = null;
  #isLoading = false;
  #isClosed = false;

  constructor(blob, type, { onCount, onImage, onFail }) {
    this.onCount = onCount;
    this.onImage = onImage;
    this.onFail = onFail;
    this.#open(blob, type).catch((error) => this.#fail(error));
  }

  async #open(blob, type) {
    const data = await blob.arrayBuffer();
    if (this.#isClosed) return;
    this.#decoder = new ImageDecoder({ data, type });
    await this.#decoder.tracks.ready;
    await this.#decoder.completed;
    this.#count = this.#decoder.tracks.selectedTrack.frameCount;
    if (this.#count < 2) throw new Error('コマが1つしかない');
    this.onCount(this.#count);
    this.#load();
  }

  /** 画像のデータの指示（stillFrame が null なら再生、数ならそのコマで止まる）に従う。 */
  follow({ stillFrame, speed }) {
    this.#speed = speed; // 次のコマから効く
    if (stillFrame === this.#still) return;
    this.#still = stillFrame;
    if (stillFrame === null) {
      this.#clearCache();
      this.#dueAt = performance.now() + this.#duration();
    } else if (this.#next && stillFrame === this.#nextIndex) {
      // 止めてすぐ1コマ進めたとき。先回りしてあった絵が使える
      const next = this.#next;
      this.#next = null;
      this.#show(next, stillFrame);
      this.onImage();
    }
    this.#load();
  }

  /** 時刻が来ていたら次のコマに進む。進んだら true。 */
  tick(now) {
    if (!this.#next || now < this.#dueAt) return false;
    const next = this.#next;
    this.#next = null;
    this.#show(next, this.#nextIndex);
    // 用意が間に合わずに遅れたときは、早送りで追いつこうとせず、そこから数え直す
    const isLate = now - this.#dueAt > 100;
    this.#dueAt = (isLate ? now : this.#dueAt) + this.#duration();
    this.#load();
    return true;
  }

  close() {
    this.#isClosed = true;
    this.#decoder?.close();
    this.image?.close();
    this.#next?.close();
    this.image = null;
    this.#next = null;
    this.#clearCache();
  }

  #clearCache() {
    for (const image of this.#cache.values()) image.close();
    this.#cache.clear();
  }

  /** 今のコマを見せる長さ（ミリ秒）。 */
  #duration() {
    return durationOf(this.image) / this.#speed;
  }

  get #nextIndex() {
    return (this.index + 1) % this.#count;
  }

  /** 次に取り出すべきコマの番号。足りていれば null。 */
  #wanted() {
    if (this.#still !== null) {
      const still = Math.min(this.#still, this.#count - 1);
      return this.image && this.index === still ? null : still;
    }
    if (!this.image) return this.index;
    return this.#next ? null : this.#nextIndex;
  }

  async #load() {
    if (!this.#count || this.#isLoading || this.#isClosed) return;
    const wanted = this.#wanted();
    if (wanted === null) return;
    this.#isLoading = true;
    try {
      if (this.#still === null) await this.#loadNext(wanted);
      else await this.#loadStill(wanted);
    } catch (error) {
      if (wanted < 2) {
        this.#fail(error);
        return;
      }
      if (this.#isClosed) return;
      this.#count = wanted; // 途中で切れたファイル。取り出せた所までをくり返す
      this.onCount(wanted);
    } finally {
      this.#isLoading = false;
    }
    this.#load();
  }

  /** 再生中：次のコマを先回りして用意する。まだ1枚も出していなければ、すぐに出す。 */
  async #loadNext(wanted) {
    const { image } = await this.#decoder.decode({ frameIndex: wanted });
    if (this.#isClosed || this.#wanted() !== wanted) {
      image.close(); // 待っている間に、停止に切り替わった
    } else if (this.image) {
      this.#next = image;
    } else {
      this.#show(image, wanted);
      this.#dueAt = performance.now() + this.#duration();
      this.onImage();
    }
  }

  /** 停止中：指定のコマを出す。戻るときは、手前のコマもまとめて作っておく。 */
  async #loadStill(wanted) {
    if (!this.#cache.has(wanted)) {
      const isBack = this.image && wanted < this.index;
      const first = isBack ? Math.max(0, wanted - BACK_FRAMES + 1) : wanted;
      for (let index = first; index <= wanted; index++) {
        if (this.#cache.has(index)) continue;
        const { image } = await this.#decoder.decode({ frameIndex: index });
        if (this.#isClosed || this.#still === null) {
          image.close(); // 待っている間に、再生に切り替わった
          return;
        }
        this.#cache.set(index, image);
      }
    }
    // 続けて押していると、もう先のコマを求められていることがある。それでも途中の絵として出す
    this.#next?.close();
    this.#next = null;
    this.#show(this.#cache.get(wanted).clone(), wanted);
    this.onImage();
    for (const [index, image] of this.#cache) {
      if (Math.abs(index - wanted) < BACK_FRAMES) continue;
      image.close();
      this.#cache.delete(index);
    }
  }

  #show(image, index) {
    this.image?.close();
    this.image = image;
    this.index = index;
  }

  #fail(error) {
    if (!this.#isClosed) this.onFail(error);
  }
}

/** コマを見せる長さ（ミリ秒）。短すぎる指定は、ブラウザの <img> と同じく 100 とみなす。 */
function durationOf(image) {
  const duration = (image?.duration ?? 0) / 1000;
  return duration > 10 ? duration : 100;
}
