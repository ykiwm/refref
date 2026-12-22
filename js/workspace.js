// 作業場：今どのボードを開いているかを覚え、自動で保存し、別のボードに切り替える。

import { newId } from './board.js';
import { decodePicture } from './pictures.js';
import { ConflictError } from './storage.js';

const SAVE_INTERVAL = 300; // 変わり続けている間も、この間隔（ミリ秒）で保存する
const LAST_BOARD_KEY = 'refboard:last-board';
const START_VIEW = { x: 0, y: 0, scale: 1 };

export class Workspace {
  #dirty = false; // まだ保存していない変更があるか
  #timer = null;
  #queue = Promise.resolve();

  constructor({ board, camera, pictures, storage, notify }) {
    Object.assign(this, { board, camera, pictures, storage, notify });
    this.current = null; // 開いているボードの { id, name, revision }
  }

  /** 前回のボードを開く。1つもなければ新しく作る。 */
  start() {
    return this.#enqueue(async () => {
      try {
        await this.#load(localStorage.getItem(LAST_BOARD_KEY));
      } catch (error) {
        console.error(error);
        this.current = { id: newId(), name: 'ボード 1', revision: 0 };
        this.notify('保存した内容を読み込めませんでした。開き直してみてください。');
      }
    });
  }

  /** ボードや見え方が変わったときに呼ぶ。少しあとで自動保存する。 */
  markChanged() {
    this.#dirty = true;
    this.#timer ??= setTimeout(() => this.flush(), SAVE_INTERVAL);
  }

  /** まだ保存していない変更を、今すぐ保存する。 */
  flush() {
    clearTimeout(this.#timer);
    this.#timer = null;
    return this.#enqueue(() => this.#save());
  }

  /** 別のタブで変更されていたら読み直す。画面に戻ってきたときに呼ぶ。 */
  checkForUpdates() {
    return this.#enqueue(async () => {
      if (!this.current?.revision) return;
      const revision = await this.storage.revisionOf(this.current.id);
      if (revision !== this.current.revision) await this.#load(this.current.id);
    });
  }

  list() {
    return this.#enqueue(async () => {
      await this.#save();
      return this.storage.list();
    });
  }

  open(id) {
    return this.#enqueue(async () => {
      if (await this.#save()) await this.#load(id);
    });
  }

  create() {
    return this.#enqueue(async () => {
      if (await this.#save()) await this.#load(await this.#createRecord());
    });
  }

  rename(id, name) {
    return this.#enqueue(async () => {
      await this.#save();
      const revision = await this.storage.rename(id, name);
      if (id === this.current.id) Object.assign(this.current, { name, revision });
    });
  }

  remove(id) {
    return this.#enqueue(async () => {
      await this.storage.remove(id);
      if (id === this.current.id) await this.#load(null);
    });
  }

  // 保存や読み込みが入り乱れないよう、1つずつ順番に行う
  #enqueue(task) {
    const done = this.#queue.then(task);
    this.#queue = done.catch(() => {});
    return done;
  }

  /** 保存する。うまくいけば true。 */
  async #save() {
    if (!this.#dirty || !this.current) return true;
    this.#dirty = false;
    const newPictures = this.pictures.unsaved();
    const record = {
      ...this.current,
      items: this.board.items.map((item) => ({ ...item })),
      view: this.camera.view,
    };
    try {
      this.current.revision = await this.storage.save(record, newPictures);
      this.pictures.markSaved(newPictures);
      return true;
    } catch (error) {
      if (error instanceof ConflictError) {
        await this.#load(this.current.id);
        this.notify('別のタブで変更されていたので、新しいほうを読み直しました。');
        return true;
      }
      console.error(error);
      this.#dirty = true; // 次に何か変わったとき、もう一度試す
      this.notify(
        error?.name === 'QuotaExceededError'
          ? '保存場所がいっぱいで、保存できませんでした。いらない画像やボードを消してください。'
          : '保存できませんでした。',
      );
      return false;
    }
  }

  /** ボードを開く。見つからなければ、最後に使ったもの、それもなければ新しいものを開く。 */
  async #load(id) {
    let saved = id && (await this.storage.load(id));
    if (!saved) {
      const [latest] = await this.storage.list();
      saved = await this.storage.load(latest?.id ?? (await this.#createRecord()));
    }
    const { record, pictures } = saved;

    // 大きな写真を一度に開くとメモリが足りなくなるので、1枚ずつ順に開く
    const entries = new Map();
    for (const [index, { id: pictureId, blob }] of pictures.entries()) {
      this.notify(`開いています… ${index + 1} / ${pictures.length}`, { stay: true });
      try {
        entries.set(pictureId, await decodePicture(blob));
      } catch (error) {
        console.warn('開けなかった絵:', pictureId, error);
      }
    }
    this.notify('');

    this.current = { id: record.id, name: record.name, revision: record.revision };
    this.pictures.replace(entries);
    this.board.replace(record.items);
    this.camera.view = record.view;
    this.#dirty = false; // 開いただけなので、保存し直す必要はない
    localStorage.setItem(LAST_BOARD_KEY, record.id);
  }

  /** 空のボードを保管庫に作り、その id を返す。 */
  async #createRecord() {
    const names = new Set((await this.storage.list()).map((record) => record.name));
    let number = 1;
    while (names.has(`ボード ${number}`)) number++;
    const id = newId();
    await this.storage.save({ id, name: `ボード ${number}`, items: [], view: START_VIEW, revision: 0 });
    return id;
  }
}
