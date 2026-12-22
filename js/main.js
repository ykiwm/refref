// 入口：部品を作ってつなぎ合わせる。

import { Board } from './board.js';
import { Camera } from './camera.js';
import { attachInput } from './input.js';
import { Pictures } from './pictures.js';
import { Renderer } from './renderer.js';
import { addSamples } from './samples.js';

const canvas = document.querySelector('#board');
const toolbar = document.querySelector('#toolbar');
const fitButton = document.querySelector('#fit-button');
const deleteButton = document.querySelector('#delete-button');
const zoomLabel = document.querySelector('#zoom-label');

const FIT_MARGIN = 24; // 「全体を表示」で、まわりに空けるすき間

const board = new Board();
const camera = new Camera();
const pictures = new Pictures();
const renderer = new Renderer(canvas);

// ---- 画面の更新 ----

function refresh() {
  renderer.draw(camera, board, pictures);
  deleteButton.disabled = board.selected === null;
  const percent = camera.scale * 100;
  zoomLabel.value = `${percent < 10 ? percent.toFixed(1) : Math.round(percent)}%`;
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

// ---- ボタンとキーの操作 ----

function fitAll() {
  const bounds = board.bounds();
  if (!bounds) return;
  // 下のボタンに画像が隠れないよう、その上までを使う
  const bottom = toolbar.getBoundingClientRect().top;
  camera.fit(bounds, {
    x: FIT_MARGIN,
    y: FIT_MARGIN,
    width: Math.max(1, renderer.width - FIT_MARGIN * 2),
    height: Math.max(1, bottom - FIT_MARGIN * 2),
  });
}

function deleteSelected() {
  const id = board.selectedId;
  if (id === null) return;
  board.remove(id);
  pictures.delete(id);
}

fitButton.addEventListener('click', fitAll);
deleteButton.addEventListener('click', deleteSelected);
window.addEventListener('keydown', (event) => {
  if (event.key === 'Delete') deleteSelected();
});

// ---- 画面の大きさが変わったとき（タブレットの回転など） ----

function onResize() {
  const { width, height } = renderer;
  renderer.resize();
  // 画面の真ん中に見えていたものが、真ん中のままになるようにする
  camera.panBy((renderer.width - width) / 2, (renderer.height - height) / 2);
  refresh();
}

// ---- 開始 ----

board.onChange = requestRefresh;
camera.onChange = requestRefresh;
attachInput({ canvas, camera, board });

renderer.resize();
addSamples(board, pictures);
fitAll();
refresh();
window.addEventListener('resize', onResize);
