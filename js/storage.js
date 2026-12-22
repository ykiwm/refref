// 保存場所：ブラウザの中の保管庫（IndexedDB）への読み書き。
//
//   boards   … ボード1枚ごとの記録
//              { id, name, items, groups, view, revision, updatedAt }
//   pictures … 画像ファイルの中身
//              { id（item と同じ）, boardId, blob, width, height, thumb, preview }
//              blob は元の画像、thumb と preview は縮小版（pictures.js）。
//              依頼②のころに保存した絵には blob しかなく、開いたときに残りを書き足す
//
// revision は保存のたびに1ずつ増える番号。自分の知っている番号と違っていたら、
// 別のタブが先に書きかえたということなので、上書きせずに ConflictError を出す。

const DATABASE = 'refboard';

export class ConflictError extends Error {}

export class Storage {
  #opening = null;

  /** ボードの一覧。最後に使ったものから順に並ぶ。 */
  async list() {
    const { boards } = await this.#begin('readonly');
    const records = await result(boards.getAll());
    return records.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /** ボードの記録と、その絵の一覧。なければ null。 */
  async load(id) {
    const { boards, pictures } = await this.#begin('readonly');
    const [record, saved] = await Promise.all([
      result(boards.get(id)),
      result(pictures.index('boardId').getAll(id)),
    ]);
    return record ? { record, pictures: saved } : null;
  }

  /** 今の保存番号。ボードがなければ 0。 */
  async revisionOf(id) {
    const { boards } = await this.#begin('readonly');
    return (await result(boards.get(id)))?.revision ?? 0;
  }

  /**
   * ボードの記録と新しい絵を書き込み、使われなくなった絵を消す。
   * ひとまとまりの処理なので、途中で失敗したら何も変わらない。
   * 戻り値は新しい保存番号。
   */
  async save(record, newPictures = []) {
    const { transaction, boards, pictures, finished } = await this.#begin('readwrite');
    const stored = await result(boards.get(record.id));
    if ((stored?.revision ?? 0) !== record.revision) {
      transaction.abort();
      throw new ConflictError();
    }

    const used = new Set(record.items.map((item) => item.id));
    const ids = await result(pictures.index('boardId').getAllKeys(record.id));
    for (const id of ids) if (!used.has(id)) pictures.delete(id);

    const revision = record.revision + 1;
    boards.put({ ...record, revision, updatedAt: Date.now() });
    for (const picture of newPictures) pictures.put({ ...picture, boardId: record.id });
    await finished;
    return revision;
  }

  /** 名前を変える。戻り値は新しい保存番号。 */
  async rename(id, name) {
    const { boards, finished } = await this.#begin('readwrite');
    const record = await result(boards.get(id));
    if (!record) throw new ConflictError();
    const revision = record.revision + 1;
    boards.put({ ...record, name, revision });
    await finished;
    return revision;
  }

  async remove(id) {
    const { boards, pictures, finished } = await this.#begin('readwrite');
    boards.delete(id);
    for (const key of await result(pictures.index('boardId').getAllKeys(id))) pictures.delete(key);
    await finished;
  }

  async #begin(mode) {
    this.#opening ??= openDatabase();
    const database = await this.#opening;
    const transaction = database.transaction(['boards', 'pictures'], mode);
    const finished = new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error);
    });
    finished.catch(() => {}); // 途中で投げ出したときに「未処理のエラー」とされないように
    return {
      transaction,
      finished,
      boards: transaction.objectStore('boards'),
      pictures: transaction.objectStore('pictures'),
    };
  }
}

function openDatabase() {
  const request = indexedDB.open(DATABASE, 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore('boards', { keyPath: 'id' });
    request.result.createObjectStore('pictures', { keyPath: 'id' }).createIndex('boardId', 'boardId');
  };
  return result(request);
}

function result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
