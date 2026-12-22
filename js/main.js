// 入口：部品を作ってつなぎ合わせる。

import { Board } from './board.js';
import { setUpBoardsDialog } from './boards-dialog.js';
import { Camera } from './camera.js';
import { GroupTools } from './group-tools.js';
import { contentBounds, headerSpace } from './group-view.js';
import { History } from './history.js';
import { importFiles } from './importer.js';
import { attachInput } from './input.js';
import { Pictures } from './pictures.js';
import { Renderer } from './renderer.js';
import { Selection } from './selection.js';
import { takeSharedFiles } from './share-inbox.js';
import { Storage } from './storage.js';
import { Workspace } from './workspace.js';
import { ZoomBar } from './zoom-bar.js';

const $ = (selector) => document.querySelector(selector);
const canvas = $('#board');
const controls = $('#controls');
const boardsButton = $('#boards-button');
const boardsDialog = $('#boards-dialog');
const addButton = $('#add-button');
const fitButton = $('#fit-button');
const multiButton = $('#multi-button');
const groupButton = $('#group-button');
const deleteButton = $('#delete-button');
const undoButton = $('#undo-button');
const redoButton = $('#redo-button');
const fileInput = $('#file-input');
const emptyHint = $('#empty-hint');
const message = $('#message');

const FIT_MARGIN = 24; // 「全体を表示」で、まわりに空けるすき間
const MESSAGE_TIME = 6000;

const board = new Board();
const camera = new Camera();
const selection = new Selection(board);
const pictures = new Pictures();
const pointers = new Map(); // 今キャンバスに触れている指など（input.js が出し入れする）
const history = new History({ board, pictures, isBusy: () => pointers.size > 0 });
const renderer = new Renderer(canvas);
const groupTools = new GroupTools({
  palette: $('#group-palette'),
  nameInput: $('#group-name'),
  board,
  camera,
});
const zoomBar = new ZoomBar({ slider: $('#zoom-slider'), label: $('#zoom-label'), camera });
const workspace = new Workspace({
  board,
  camera,
  selection,
  pictures,
  history,
  storage: new Storage(),
  notify,
});

// ---- 画面の更新 ----

function refresh() {
  renderer.draw(camera, board, selection, pictures);
  zoomBar.show(camera.scale);
  groupTools.place();
  const { items, groupId } = selection;
  multiButton.setAttribute('aria-pressed', selection.isMulti);
  groupButton.textContent = groupId ? 'グループ解除' : 'グループ化';
  groupButton.disabled = items.length < 2;
  deleteButton.disabled = items.length === 0;
  undoButton.disabled = !isReady || !history.canUndo;
  redoButton.disabled = !isReady || !history.canRedo;
  emptyHint.hidden = !workspace.current || board.items.length > 0;
  if (workspace.current) document.title = `${workspace.current.name} - 参考画像ボード`;
}

// 何度変わっても、描き直しは画面の書き換え1回につき1度だけにまとめる
let refreshRequested = false;
function requestRefresh() {
  if (refreshRequested) return;
  refreshRequested = true;
  requestAnimationFrame(() => {
    refreshRequested = false;
    refresh();
  });
}

let messageTimer = null;
function notify(text, { stay = false } = {}) {
  clearTimeout(messageTimer);
  message.textContent = text;
  message.hidden = !text;
  if (text && !stay) messageTimer = setTimeout(() => notify(''), MESSAGE_TIME);
}

// ---- ボタンとキーの操作 ----

function showArea(bounds, maxScale) {
  // 下のボタンに画像が隠れないよう、その上までを使う
  const bottom = controls.getBoundingClientRect().top;
  const top = FIT_MARGIN + headerSpace(board);
  const area = {
    x: FIT_MARGIN,
    y: top,
    width: Math.max(1, camera.width - FIT_MARGIN * 2),
    height: Math.max(1, bottom - FIT_MARGIN - top),
  };
  camera.fit(bounds, area, maxScale);
}

let isReady = false; // 画像の読み込み中などは false
function setReady(ready) {
  isReady = ready;
  addButton.disabled = !ready;
  boardsButton.disabled = !ready;
  requestRefresh();
}

/** 画像を今のボードに加える。isShared は「共有」から届いた画像のとき true。 */
async function addFiles(files, { isShared = false } = {}) {
  if (files.length === 0) return;
  // 読み込みの途中で別のボードに切り替わらないようにする
  setReady(false);
  try {
    const { area, failed } = await importFiles(files, board, pictures, (done, total) =>
      notify(`読み込み中… ${done} / ${total}`, { stay: true }),
    );
    const added = files.length - failed;
    const report = [];
    // 共有のときはどのボードに入ったか分かりにくいので、名前を知らせる
    if (isShared && added) report.push(`「${workspace.current.name}」に${added}枚加えました。`);
    if (failed) report.push(`${failed}枚は、画像として読み込めませんでした。`);
    notify(report.join(''));
    if (area) {
      showArea(area, 1);
      await workspace.flush();
      // 空き容量が減っても勝手に消されにくくするよう、ブラウザに頼んでおく
      navigator.storage?.persist?.();
    }
  } finally {
    setReady(true);
  }
}

function deleteSelected() {
  const { items } = selection;
  if (items.length === 0) return;
  board.remove(items); // 絵は「元に戻す」のために残る。要らなくなったら history.js が手放す
  selection.clear();
  notify(`${items.length}枚を削除しました。「元に戻す」を押すと戻ります。`);
}

/** 元に戻す・やり直す。step は 'undo' か 'redo'。 */
function travel(step) {
  if (!isReady || !history[step]()) return;
  selection.refresh();
  notify(''); // 「削除しました」などの古いお知らせを残さない
}

function toggleMulti() {
  selection.setMulti(!selection.isMulti);
  notify(selection.isMulti ? '画像を順に押すか、なぞって囲むと、まとめて選べます。' : '');
}

function toggleGroup() {
  const { items, groupId } = selection;
  if (groupId) {
    board.ungroup(items);
    selection.clear(); // 選んだままだと一緒に動き、解除されていないように見えてしまう
    notify('グループを解除しました。');
  } else {
    board.group(items);
    selection.setMulti(false);
    notify(`${items.length}枚をグループにしました。名前を2回続けて押すと、書き直せます。`);
  }
}

// Androidでは、画像だけを求めると写真専用の選択画面が開き、フォルダから探せない。
// 画像以外（PDF）も混ぜて求めると、ふつうのファイル選択が開く。
// PDFを選んでも、importer.js が読み込まずに断る
if (/Android/.test(navigator.userAgent)) fileInput.accept = 'image/*,application/pdf';

addButton.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
  const files = [...fileInput.files];
  fileInput.value = ''; // 同じ画像をもう一度選べるように
  addFiles(files);
});
fitButton.addEventListener('click', () => {
  const bounds = contentBounds(board);
  if (bounds) showArea(bounds);
});
multiButton.addEventListener('click', toggleMulti);
groupButton.addEventListener('click', toggleGroup);
deleteButton.addEventListener('click', deleteSelected);
undoButton.addEventListener('click', () => travel('undo'));
redoButton.addEventListener('click', () => travel('redo'));
window.addEventListener('keydown', (event) => {
  // 一覧を開いているときや、名前を書いているときのキーで、ボードが変わらないようにする
  if (boardsDialog.open || event.target.matches('[type="text"]')) return;
  if (event.key === 'Delete') deleteSelected();
  if (!event.ctrlKey && !event.metaKey) return;
  const key = event.key.toLowerCase();
  if (key !== 'z' && key !== 'y') return;
  event.preventDefault();
  travel(key === 'y' || event.shiftKey ? 'redo' : 'undo');
});
setUpBoardsDialog({ dialog: boardsDialog, openButton: boardsButton, workspace, notify });

// ---- 画面の大きさ・表示の切り替わり ----

function onResize() {
  renderer.resize();
  camera.resize(renderer.width, renderer.height);
  refresh();
}

window.addEventListener('resize', onResize);
window.addEventListener('focus', () => workspace.checkForUpdates());
document.addEventListener('visibilitychange', () => {
  // 裏に回ったアプリは予告なく閉じられることがあるので、その前に保存する
  if (document.hidden) workspace.flush();
  else workspace.checkForUpdates();
});

// ---- 開始 ----

function onChange() {
  requestRefresh();
  workspace.markChanged();
}

onResize();
attachInput({ canvas, camera, board, selection, groupTools, pointers, onEnd: () => history.schedule() });
board.onChange = () => {
  history.schedule();
  onChange();
};
camera.onChange = onChange;
history.onChange = requestRefresh;
selection.onChange = requestRefresh; // 何を選んでいるかは保存しない
pictures.onLoad = requestRefresh;
pictures.onUpgrade = () => workspace.markChanged();
await workspace.start();
setReady(true);
refresh();

if (location.hash === '#share-failed') {
  window.history.replaceState(null, '', './');
  notify('共有された画像を受け取れませんでした。枚数を減らして、もう一度試してください。');
}
await addFiles(await takeSharedFiles(), { isShared: true });

// 共有の受け取りと、通信できないときの表示を受け持つ係（sw.js）を登録する
navigator.serviceWorker?.register('./sw.js').catch((error) => console.warn(error));
