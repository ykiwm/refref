// 作業場：今どのボードを開いているかを覚え、自動で保存し、別のボードに切り替える。

import { newId } from './board.js';
import { ConflictError } from './storage.js';

const SAVE_INTERVAL = 300; // 変わり続けている間も、この間隔（ミリ秒）で保存する
const LAST_BOARD_KEY = 'refboard:last-board';
const START_VIEW = { x: 0, y: 0, scale: 1 };

export class Workspace {
  #dirty = false; // まだ保存していない変更があるか
  #timer = null;
  #queue = Promise.resolve();

  constructor({ board, camera, selection, pictures, history, storage, notify }) {
    Object.assign(this, { board, camera, selection, pictures, history, storage, notify });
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

  /** 控えを作るための、ボードの記録と絵。isLatest は、最後の変更まで入っているか。 */
  readForBackup(id) {
    return this.#enqueue(async () => {
      const isLatest = await this.#save();
      const saved = await this.storage.load(id);
      if (!saved) throw new Error('ボードが見つからない');
      return { ...saved, isLatest };
    });
  }

  /** 控えから読んだボードを、新しいボードとして加えて開く。うまくいけば true。 */
  restore({ pictures, ...board }) {
    return this.#enqueue(async () => {
      if (!(await this.#save())) return false;
      const id = newId();
      const name = await this.#unusedName((number) => (number === 1 ? board.name : `${board.name} (${number})`));
      try {
        await this.storage.save({ ...board, id, name, revision: 0 }, pictures);
      } catch (error) {
        console.error(error);
        this.notify(saveErrorMessage(error));
        return false;
      }
      await this.#load(id);
      return true;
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
    const record = { ...this.current, ...this.board.snapshot(), view: this.camera.view };
    const pictures = this.pictures.dataOf(record.items.map((item) => item.id));
    try {
      this.current.revision = await this.storage.save(record, this.pictures.unsaved(pictures));
      this.pictures.markSaved(pictures);
      return true;
    } catch (error) {
      if (error instanceof ConflictError) {
        await this.#load(this.current.id);
        this.notify('別のタブで変更されていたので、新しいほうを読み直しました。');
        return true;
      }
      console.error(error);
      this.#dirty = true; // 次に何か変わったとき、もう一度試す
      this.notify(saveErrorMessage(error));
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

    this.current = { id: record.id, name: record.name, revision: record.revision };
    this.pictures.replace(pictures);
    this.board.replace(record.items, record.groups);
    this.selection.clear();
    this.history.reset();
    this.camera.view = record.view;
    this.#dirty = false; // 開いただけなので、保存し直す必要はない
    localStorage.setItem(LAST_BOARD_KEY, record.id);
  }

  /** 空のボードを保管庫に作り、その id を返す。 */
  async #createRecord() {
    const id = newId();
    const name = await this.#unusedName((number) => `ボード ${number}`);
    await this.storage.save({ id, name, items: [], view: START_VIEW, revision: 0 });
    return id;
  }

  /** まだ使われていない名前。makeName は、番号（1から）を名前にする関数。 */
  async #unusedName(makeName) {
    const names = new Set((await this.storage.list()).map((record) => record.name));
    let number = 1;
    while (names.has(makeName(number))) number++;
    return makeName(number);
  }
}

function saveErrorMessage(error) {
  return error?.name === 'QuotaExceededError'
    ? '保存場所がいっぱいで、保存できませんでした。いらない画像やボードを消してください。'
    : '保存できませんでした。';
}
