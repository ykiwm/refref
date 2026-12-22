// 指・ペン・マウスの操作を読み取り、カメラとボードを動かす。
//
// 1本目が触れた時点では、軽く押したのか、なぞるのか、まだ分からない。
// そこでまず 'press'（様子見）とし、少し動いたら、触れた場所に応じて
//   'move'（画像の移動） 'resize'（大きさ変更） 'pan'（キャンバスの移動）
// に切り替える。動かないまま離れたら「軽く押した」とみなす。
// 2本目が触れたら 'pinch'（2本指の移動と拡大縮小）になる。

import { contains } from './board.js';
import { cornerAt, resizeRect } from './handles.js';

// slop  … この長さより動いたら「なぞった」とみなす（画面座標）
// reach … 持ち手に反応する範囲（画面座標）。指は太いので広めにとる
const FEEL = {
  mouse: { slop: 3, reach: 12 },
  pen: { slop: 6, reach: 18 },
  touch: { slop: 8, reach: 26 },
};

// 2本指で触れるとき、2本目は少し遅れて届く。1本目が触れてからこの時間（ミリ秒）
// 以内なら、その間に画像が動いてしまったぶんは元に戻す
const SECOND_FINGER_DELAY = 300;

// 指どうしが近すぎると倍率が暴れるので、間隔はこれより短く数えない
const MIN_FINGER_GAP = 24;

export function attachInput({ canvas, camera, board }) {
  const pointers = new Map(); // 今触れている指など：pointerId → 画面座標
  let gesture = null; // 今している操作

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onCancel);
  canvas.addEventListener('lostpointercapture', onCancel);

  // ブラウザが元から持っている動きを止める
  canvas.addEventListener('mousedown', (event) => {
    if (event.button === 1) event.preventDefault(); // ホイールボタンの自動スクロール
  });
  window.addEventListener('contextmenu', (event) => {
    if (!event.target.closest('input[type="text"]')) event.preventDefault(); // 長押しメニュー
  });
  window.addEventListener('wheel', onWheel, { passive: false }); // Ctrl＋ホイールのページ拡大

  function onDown(event) {
    const isMiddle = event.button === 1;
    if (event.button !== 0 && !isMiddle) return;

    canvas.setPointerCapture(event.pointerId);
    const point = pointOf(event);
    pointers.set(event.pointerId, point);

    if (pointers.size === 1) {
      const feel = FEEL[event.pointerType] ?? FEEL.touch;
      gesture = {
        kind: 'press',
        start: point,
        startTime: event.timeStamp,
        slop: feel.slop,
        target: isMiddle ? { kind: 'pan' } : targetAt(point, feel.reach),
        canTap: !isMiddle,
      };
    } else if (pointers.size === 2) {
      if (event.timeStamp - gesture.startTime < SECOND_FINGER_DELAY) undoItemChange();
      gesture = { kind: 'pinch' };
    }
  }

  function onMove(event) {
    const point = pointOf(event);
    if (!pointers.has(event.pointerId)) {
      if (event.pointerType === 'mouse') showCursor(point);
      return;
    }

    if (gesture.kind === 'pinch') {
      const before = fingerPair();
      pointers.set(event.pointerId, point);
      const after = fingerPair();
      camera.zoomAt(before.middle, after.gap / before.gap, after.middle);
      return;
    }

    pointers.set(event.pointerId, point);
    if (gesture.kind === 'press') {
      if (distance(gesture.start, point) < gesture.slop) return;
      beginDrag();
    }
    drag(point);
  }

  function onUp(event) {
    if (!pointers.has(event.pointerId)) return;
    if (gesture.kind === 'press' && gesture.canTap) tap(gesture);
    release(event.pointerId);
  }

  // 電話の着信やAndroidの画面端スワイプなどで、操作が途中で打ち切られたとき
  function onCancel(event) {
    if (!pointers.has(event.pointerId)) return;
    undoItemChange();
    release(event.pointerId);
  }

  function onWheel(event) {
    // ボード一覧の中では、ふつうのスクロールを許す
    if (event.target.closest('dialog') && !event.ctrlKey) return;
    event.preventDefault();
    if (event.target !== canvas) return;
    // 回転量の単位は、ブラウザによってピクセルだったり行だったりする
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : 40;
    // タッチパッドの2本指ピンチは、ctrlKey 付きの小さな回転として届く
    const [limit, speed] = event.ctrlKey ? [20, 0.01] : [120, 0.0016];
    const amount = Math.max(-limit, Math.min(limit, event.deltaY * unit));
    camera.zoomAt(pointOf(event), Math.exp(-amount * speed));
  }

  /** その場所からなぞり始めたら、何が起きるか。 */
  function targetAt(point, reach) {
    const item = board.selected;
    if (item) {
      const corner = cornerAt(camera.rectToScreen(item), point, reach);
      if (corner) return { kind: 'resize', item, corner };
      if (contains(item, camera.toBoard(point))) return { kind: 'move', item };
    }
    return { kind: 'pan' };
  }

  function beginDrag() {
    const { target, start, startTime } = gesture;
    gesture = { ...target, startTime, last: start, startBoard: camera.toBoard(start) };
    if (target.item) {
      const { x, y, width, height } = target.item;
      gesture.startRect = { x, y, width, height };
    }
  }

  function drag(point) {
    if (gesture.kind === 'pan') {
      camera.panBy(point.x - gesture.last.x, point.y - gesture.last.y);
      gesture.last = point;
      return;
    }
    const { item, corner, startRect, startBoard } = gesture;
    const now = camera.toBoard(point);
    const dx = now.x - startBoard.x;
    const dy = now.y - startBoard.y;
    board.setRect(
      item,
      gesture.kind === 'move'
        ? { x: startRect.x + dx, y: startRect.y + dy }
        : resizeRect(startRect, corner, dx, dy),
    );
  }

  function tap({ start, target }) {
    const item = board.itemAt(camera.toBoard(start));
    if (item) board.select(item.id);
    // 持ち手は枠の外側にもはみ出しているので、そこを押しただけでは選択を外さない
    else if (target.kind !== 'resize') board.select(null);
  }

  function release(pointerId) {
    pointers.delete(pointerId);
    if (pointers.size === 0) {
      gesture = null;
    } else if (pointers.size === 1) {
      // 2本指のうち1本が離れた：残った指でそのままキャンバスを動かせる。
      // 離すときの小さな揺れでずれないよう、もう一度「様子見」から始める
      const [start] = pointers.values();
      gesture = {
        kind: 'press',
        start,
        startTime: -Infinity,
        slop: FEEL.touch.slop,
        target: { kind: 'pan' },
        canTap: false,
      };
    }
  }

  function undoItemChange() {
    if (gesture.startRect) board.setRect(gesture.item, gesture.startRect);
  }

  /** 先に触れた2本の指の、間の点と間隔。 */
  function fingerPair() {
    const [a, b] = pointers.values();
    return {
      middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      gap: Math.max(distance(a, b), MIN_FINGER_GAP),
    };
  }

  function showCursor(point) {
    const target = targetAt(point, FEEL.mouse.reach);
    canvas.style.cursor = { resize: target.corner?.cursor, move: 'move', pan: 'default' }[target.kind];
  }
}

// canvas は画面の左上から全面に広がっているので、clientX / clientY がそのまま画面座標になる
function pointOf(event) {
  return { x: event.clientX, y: event.clientY };
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
