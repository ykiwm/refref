// 動く画像かどうかの見分け。ファイルの頭のほうだけを読んで決める。
// 拡張子や種類の欄は当てにせず、中身で見る（共有から届いた画像では、欄が空のことがあるため）。

const FIRST_READ = 64 * 1024;

/** 動く画像なら、その種類（'image/gif' など）。止まった画像なら null。 */
export async function animatedTypeOf(blob) {
  const head = await read(blob, FIRST_READ);
  const text = (start, end) => String.fromCharCode(...head.subarray(start, end));
  if (text(0, 4) === 'GIF8') return (await isAnimatedGif(blob, head)) ? 'image/gif' : null;
  if (text(0, 4) === 'RIFF' && text(8, 16) === 'WEBPVP8X') {
    return head[20] & 0x02 ? 'image/webp' : null; // 「動く」の印
  }
  if (text(1, 4) === 'PNG') return isAnimatedPng(head) ? 'image/png' : null;
  return null;
}

// 2コマ目が見つかれば、動くGIF。1コマ目が大きくて届かなければ、読む量を増やしてもう一度見る
async function isAnimatedGif(blob, head) {
  let bytes = head;
  while (true) {
    const frames = countGifFrames(bytes, 2);
    if (frames >= 2) return true;
    if (bytes.length >= blob.size) return false;
    bytes = await read(blob, bytes.length * 4);
  }
}

/** GIFのコマを、limit に届くか、読んだ分が尽きるまで数える。 */
function countGifFrames(bytes, limit) {
  const colorTable = (flags) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  const skipBlocks = (at) => {
    while (bytes[at] > 0) at += bytes[at] + 1;
    return at + 1;
  };
  let at = 13 + colorTable(bytes[10]);
  let frames = 0;
  while (at < bytes.length) {
    if (bytes[at] === 0x21) {
      at = skipBlocks(at + 2); // コマの長さなどの付け足し
    } else if (bytes[at] === 0x2c) {
      if (++frames === limit) break;
      at = skipBlocks(at + 11 + colorTable(bytes[at + 9]));
    } else {
      break; // 終わりの印
    }
  }
  return frames;
}

// 動くPNG（APNG）には、絵（IDAT）より前に acTL という区画がある
function isAnimatedPng(bytes) {
  const view = new DataView(bytes.buffer);
  let at = 8;
  while (at + 8 <= bytes.length) {
    const name = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (name === 'acTL') return true;
    if (name === 'IDAT') return false;
    at += view.getUint32(at) + 12;
  }
  return false;
}

async function read(blob, length) {
  return new Uint8Array(await blob.slice(0, length).arrayBuffer());
}
