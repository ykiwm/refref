// サービスワーカー：ページの裏で働く係。仕事は2つ。
//
// 1. 共有の受け取り … ギャラリーなどの「共有」から届いた画像を「受け取り箱」に入れ、
//    アプリを開く。箱の中身は、開いたアプリ（js/share-inbox.js）がボードに加える。
// 2. オフライン対応 … アプリのファイルを控えておき、通信できないときはそれを使う。
//    通信できるときはいつも最新を取りに行くので、古い画面が残ることはない。
//
// 控えと箱の置き場は、同じ ykiwm.github.io で公開しているほかのアプリと共用なので、
// 名前の頭に refboard- を付け、ほかの名前のものには触れない。

const FILES_CACHE = 'refboard-files';
const INBOX_CACHE = 'refboard-inbox'; // js/share-inbox.js と同じ名前にすること
const SCOPE = self.registration.scope;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method === 'POST' && request.url === `${SCOPE}share`) {
    event.respondWith(receiveShare(request));
  } else if (request.method === 'GET' && request.url.startsWith(SCOPE)) {
    event.respondWith(latestOrSaved(event));
  }
});

async function receiveShare(request) {
  try {
    const form = await request.formData();
    const inbox = await caches.open(INBOX_CACHE);
    const time = Date.now();
    for (const [index, file] of form.getAll('images').entries()) {
      const headers = { 'content-type': file.type, 'x-file-name': encodeURIComponent(file.name) };
      await inbox.put(`${SCOPE}inbox/${time}-${index}`, new Response(file, { headers }));
    }
    return Response.redirect(SCOPE, 303);
  } catch (error) {
    console.error(error);
    return Response.redirect(`${SCOPE}#share-failed`, 303);
  }
}

async function latestOrSaved(event) {
  const { request } = event;
  const files = await caches.open(FILES_CACHE);
  try {
    // no-cache：ブラウザの手元の控えをそのまま信じず、新しくなっていないか確かめる
    const response = await fetch(request, { cache: 'no-cache' });
    if (response.ok) event.waitUntil(files.put(request, response.clone()));
    return response;
  } catch (error) {
    const saved = await files.match(request, { ignoreSearch: true });
    if (saved) return saved;
    throw error;
  }
}
