// 入口：部品を作ってつなぎ合わせる。

import { Animations } from './animations.js';
import { BackupError, makeBackup, readBackup } from './backup.js';
import { Board } from './board.js';
import { setUpBoardsDialog } from './boards-dialog.js';
import { Camera } from './camera.js';
import { GroupDrop, removeFromGroup } from './group-member.js';
import { GroupTools } from './group-tools.js';
import { contentBounds, headerSpace } from './group-view.js';
import { History } from './history.js';
import { importFiles } from './importer.js';
import { attachInput } from './input.js';
import { Pictures } from './pictures.js';
import { PlayBar } from './play-bar.js';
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
const animations = new Animations();
const pointers = new Map(); // 今キャンバスに触れている指など（input.js が出し入れする）
const history = new History({ board, pictures, isBusy: () => pointers.size > 0 });
const renderer = new Renderer(canvas);
const groupTools = new GroupTools({
  palette: $('#group-palette'),
  nameInput: $('#group-name'),
  board,
  camera,
});
const groupDrop = new GroupDrop({ board, camera, selection });
const zoomBar = new ZoomBar({ slider: $('#zoom-slider'), label: $('#zoom-label'), camera });
const playBar = new PlayBar({ bar: $('#play-bar'), strip: $('#frame-strip'), board, selection, animations });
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

function draw() {
  renderer.draw(camera, board, selection, pictures, animations, groupDrop);
  playBar.showFrame();
  // グループの見出しの上で待っている間は、指が止まっていても色を満たしていく
  if (groupDrop.group && groupDrop.progress < 1) requestDraw();
}

function refresh() {
  animations.watch(board.items, pictures);
  playBar.update();
  draw();
  zoomBar.show(camera.scale);
  groupTools.place();
  const { items, groupId, isSolo } = selection;
  multiButton.setAttribute('aria-pressed', selection.isMulti);
  groupButton.textContent = isSolo ? 'グループから外す' : groupId ? 'グループ解除' : 'グループ化';
  groupButton.disabled = items.length < 2 && !isSolo;
  deleteButton.disabled = items.length === 0;
  undoButton.disabled = !isReady || !history.canUndo;
  redoButton.disabled = !isReady || !history.canRedo;
  emptyHint.hidden = !workspace.current || board.items.length > 0;
  if (workspace.current) document.title = `${workspace.current.name} - 参考画像ボード`;
}

// 何度変わっても、描き直しは画面の書き換え1回につき1度だけにまとめる
let drawRequested = false;
let needsRefresh = false;
function requestRefresh() {
  needsRefresh = true;
  requestDraw();
}

/** キャンバスだけを描き直す。動く画像のコマが変わっただけのときは、ボタンなどに触れずに済ませる。 */
function requestDraw() {
  if (drawRequested) return;
  drawRequested = true;
  requestAnimationFrame(() => {
    drawRequested = false;
    const isFull = needsRefresh;
    needsRefresh = false;
    if (isFull) refresh();
    else draw();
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

/** 控えの書き出しや読み込みをする。終わるまで、ほかのボードに切り替わらないようにする。 */
async function runBackupTask(task, failMessage) {
  if (!isReady) return;
  setReady(false);
  try {
    await task();
  } catch (error) {
    if (!(error instanceof BackupError)) console.error(error);
    notify(error instanceof BackupError ? error.message : failMessage);
  } finally {
    setReady(true);
  }
}

function exportBoard(id) {
  return runBackupTask(async () => {
    notify('控えを作っています…', { stay: true });
    const saved = await workspace.readForBackup(id);
    const { file, failed } = await makeBackup(saved, (done, total) =>
      notify(`控えを作っています… ${done} / ${total}`, { stay: true }),
    );
    download(file);
    const report = [`「${saved.record.name}」の控えを書き出しました。「ダウンロード」のフォルダに入ります。`];
    if (failed) report.push(`${failed}枚は、読めなくて入れられませんでした。`);
    if (!saved.isLatest) report.push('保存できていない最近の変更は、入っていません。');
    notify(report.join(''));
  }, '控えを作れませんでした。');
}

function importBoard(file) {
  return runBackupTask(async () => {
    notify('控えを読んでいます…', { stay: true });
    const { board: restored, failed } = await readBackup(file, (done, total) =>
      notify(`控えを読んでいます… ${done} / ${total}`, { stay: true }),
    );
    notify('保存しています…', { stay: true });
    if (!(await workspace.restore(restored))) return; // わけは workspace が知らせている
    const report = [`控えから「${workspace.current.name}」を戻しました。`];
    if (failed) report.push(`${failed}枚は、壊れていて戻せませんでした。`);
    notify(report.join(''));
    navigator.storage?.persist?.();
  }, '控えを読み込めませんでした。');
}

function download(file) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  link.click();
  // 保存が終わる前に片付けると失敗するので、十分に待ってから
  setTimeout(() => URL.revokeObjectURL(link.href), 10 * 60 * 1000);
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

/** グループ化・グループ解除・グループから外す。どれになるかは、選んでいるもので決まる。 */
function toggleGroup() {
  const { items, groupId, isSolo } = selection;
  if (isSolo) {
    const { name } = board.groupById(items[0].groupId);
    const isLeft = removeFromGroup(board, camera, items[0]);
    selection.refresh();
    notify(isLeft ? `「${name}」から外しました。` : `「${name}」から外しました。残りが1枚なので、グループもなくなりました。`);
  } else if (groupId) {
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
  // ボタンを選んでいるときのスペースキーは、そのボタンを押すのに使われる
  if (event.key === ' ' && event.target === document.body) playBar.toggle();
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    // ズームのツマミを選んでいるときの矢印キーは、ツマミを動かすのに使われる
    if (!event.target.matches('input')) playBar.step(event.key === 'ArrowLeft' ? -1 : 1);
  }
  if (!event.ctrlKey && !event.metaKey) return;
  const key = event.key.toLowerCase();
  if (key !== 'z' && key !== 'y') return;
  event.preventDefault();
  travel(key === 'y' || event.shiftKey ? 'redo' : 'undo');
});
setUpBoardsDialog({
  dialog: boardsDialog,
  openButton: boardsButton,
  workspace,
  notify,
  onExport: exportBoard,
  onImport: importBoard,
});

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
attachInput({ canvas, camera, board, selection, groupTools, groupDrop, pointers, onEnd: () => history.schedule() });
groupDrop.onChange = requestDraw;
groupDrop.onJoin = ({ name }, count) => notify(`${count}枚を「${name}」に入れました。`);
board.onChange = () => {
  history.schedule();
  onChange();
};
camera.onChange = onChange;
history.onChange = requestRefresh;
selection.onChange = requestRefresh; // 何を選んでいるかは保存しない
pictures.onLoad = requestRefresh;
animations.onFrame = requestDraw;
animations.onFound = requestRefresh;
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
