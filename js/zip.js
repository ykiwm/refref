// ZIP：いくつものファイルを1つにまとめる形式の読み書き。
//
// 画像はもともと縮めてある形式なので、ここでは縮めずにそのまま詰める（速く、作りも単純）。
// 読めるのも、縮めずに詰めたZIPだけ。
//
// ZIPの並び：[見出し + 中身] をファイルの数だけ → 目次 → 目次の場所を示す「しおり」

const LOCAL_HEADER = 0x04034b50;
const INDEX_ENTRY = 0x02014b50;
const END_MARK = 0x06054b50;
const LOCAL_SIZE = 30; // それぞれの、名前を除いた長さ（バイト）
const INDEX_SIZE = 46;
const END_SIZE = 22;
const NAME_IS_UTF8 = 0x0800;
const MAX_BYTES = 0xffffffff; // ZIPの基本の形で書ける上限（約4GB）
const MAX_FILES = 0xffff;

export class ZipTooLargeError extends Error {}
export class ZipDamagedError extends Error {}

export class ZipWriter {
  #parts = [];
  #index = [];
  #size = 0;
  #time = dosTime(new Date());

  /** ファイルを1つ加える。blob が読めなければ、何も加えずに失敗する。 */
  async add(name, blob) {
    const crc = crc32(new Uint8Array(await blob.arrayBuffer()));
    const nameBytes = new TextEncoder().encode(name);
    // 見出しと目次に、同じ並びで入る部分
    const writeCommon = (view, at) => {
      view.setUint16(at, 20, true); // 読むのに必要な版：2.0
      view.setUint16(at + 2, NAME_IS_UTF8, true);
      view.setUint16(at + 4, 0, true); // 縮めていない
      view.setUint32(at + 6, this.#time, true);
      view.setUint32(at + 10, crc, true);
      view.setUint32(at + 14, blob.size, true); // 縮めたあとの大きさ
      view.setUint32(at + 18, blob.size, true); // 元の大きさ
      view.setUint16(at + 22, nameBytes.length, true);
    };

    const header = new DataView(new ArrayBuffer(LOCAL_SIZE));
    header.setUint32(0, LOCAL_HEADER, true);
    writeCommon(header, 4);

    const entry = new DataView(new ArrayBuffer(INDEX_SIZE));
    entry.setUint32(0, INDEX_ENTRY, true);
    entry.setUint16(4, 20, true); // 作った側の版：2.0
    writeCommon(entry, 6);
    entry.setUint32(42, this.#size, true); // 見出しの場所

    this.#parts.push(header, nameBytes, blob);
    this.#index.push(entry, nameBytes);
    this.#size += LOCAL_SIZE + nameBytes.length + blob.size;
    if (this.#size > MAX_BYTES) throw new ZipTooLargeError();
  }

  finish() {
    const count = this.#index.length / 2;
    const indexSize = this.#index.reduce((sum, part) => sum + part.byteLength, 0);
    if (this.#size + indexSize > MAX_BYTES || count > MAX_FILES) throw new ZipTooLargeError();
    const end = new DataView(new ArrayBuffer(END_SIZE));
    end.setUint32(0, END_MARK, true);
    end.setUint16(8, count, true);
    end.setUint16(10, count, true);
    end.setUint32(12, indexSize, true);
    end.setUint32(16, this.#size, true);
    return new Blob([...this.#parts, ...this.#index, end], { type: 'application/zip' });
  }
}

export class ZipReader {
  #file;
  #entries; // 名前 → { start（見出しの場所）, size, crc }

  constructor(file, entries) {
    this.#file = file;
    this.#entries = entries;
  }

  /** 目次を読む。ZIPでないか、壊れていて目次が読めなければ ZipDamagedError。 */
  static async open(file) {
    // しおりは一番うしろにある。後ろに注釈（最大65535バイト）が付くことがあるので、その分も探す
    const tail = await viewOf(file, Math.max(0, file.size - END_SIZE - 0xffff), file.size);
    let at = tail.byteLength - END_SIZE;
    while (at >= 0 && tail.getUint32(at, true) !== END_MARK) at--;
    if (at < 0) throw new ZipDamagedError();
    const count = tail.getUint16(at + 10, true);
    const indexSize = tail.getUint32(at + 12, true);
    const indexStart = tail.getUint32(at + 16, true);

    const index = await viewOf(file, indexStart, indexStart + indexSize);
    const entries = new Map();
    let from = 0;
    for (let i = 0; i < count; i++) {
      if (from + INDEX_SIZE > index.byteLength || index.getUint32(from, true) !== INDEX_ENTRY) {
        throw new ZipDamagedError();
      }
      const nameLength = index.getUint16(from + 28, true);
      const extraLength = index.getUint16(from + 30, true) + index.getUint16(from + 32, true);
      const nameBytes = new Uint8Array(index.buffer, from + INDEX_SIZE).subarray(0, nameLength);
      entries.set(new TextDecoder().decode(nameBytes), {
        method: index.getUint16(from + 10, true),
        crc: index.getUint32(from + 16, true),
        size: index.getUint32(from + 20, true),
        start: index.getUint32(from + 42, true),
      });
      from += INDEX_SIZE + nameLength + extraLength;
    }
    return new ZipReader(file, entries);
  }

  has(name) {
    return this.#entries.has(name);
  }

  /** ファイルを1つ取り出す（バイトの並び）。中身が1か所でも変わっていたら ZipDamagedError。 */
  async read(name) {
    const entry = this.#entries.get(name);
    if (!entry || entry.method !== 0) throw new ZipDamagedError();
    const header = await viewOf(this.#file, entry.start, entry.start + LOCAL_SIZE);
    if (header.byteLength < LOCAL_SIZE || header.getUint32(0, true) !== LOCAL_HEADER) {
      throw new ZipDamagedError();
    }
    const start =
      entry.start + LOCAL_SIZE + header.getUint16(26, true) + header.getUint16(28, true);
    const bytes = new Uint8Array(await this.#file.slice(start, start + entry.size).arrayBuffer());
    if (bytes.length !== entry.size || crc32(bytes) !== entry.crc) throw new ZipDamagedError();
    return bytes;
  }
}

async function viewOf(file, start, end) {
  return new DataView(await file.slice(start, end).arrayBuffer());
}

/** ZIPでの日時の表し方（下16ビットが時刻、上16ビットが日付）。 */
function dosTime(date) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return ((day << 16) | time) >>> 0;
}

// CRC-32：中身から計算する照合用の番号。1か所でも変わると、番号も変わる
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
