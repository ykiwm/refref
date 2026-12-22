// 共有の受け取り箱：「共有」から届き、sw.js が箱に入れておいた画像を取り出す。

const INBOX_CACHE = 'refboard-inbox'; // sw.js と同じ名前にすること

/** 箱の中の画像を、届いた順にすべて取り出す。箱は空になる。 */
export async function takeSharedFiles() {
  if (!('caches' in window) || !(await caches.has(INBOX_CACHE))) return [];
  const inbox = await caches.open(INBOX_CACHE);
  const files = [];
  for (const key of await inbox.keys()) {
    const response = await inbox.match(key);
    const name = decodeURIComponent(response.headers.get('x-file-name'));
    files.push(new File([await response.blob()], name, { type: response.headers.get('content-type') }));
  }
  // 加える前に箱を空にする。もし画像が原因でアプリが落ちても、開くたびに落ち続けないように
  await caches.delete(INBOX_CACHE);
  return files;
}
