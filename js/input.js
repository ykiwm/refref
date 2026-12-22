// 指・ペン・マウスの操作を読み取り、カメラ・ボード・選択を動かす。
//
// 1本目が触れた時点では、軽く押したのか、なぞるのか、まだ分からない。
// そこでまず 'press'（様子見）とし、少し動いたら、触れた場所に応じて
//   'move'（画像の移動） 'resize'（大きさ変更） 'pan'（キャンバスの移動）
//   'area'（範囲選択。複数選択のモードか、Shiftキーを押しているとき）
// に切り替える。動かないまま離れたら「軽く押した」とみなす。
// 2本目が触れたら 'pinch'（2本指の移動と拡大縮小）になる。

import { contains } from './board.js';
import { cornerAt, resizeRect } from './handles.js';
import { hitTest } from './hit-test.js';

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

// この時間（ミリ秒）以内に同じ画像を2回押したら、ダブルクリックとみなす
const DOUBLE_TAP_TIME = 400;

// 画像はこれより小さくできない（長いほうの辺の長さ・ボード座標）
const MIN_SIDE = 8;

/**
 * pointers は、今触れている指などの一覧（pointerId → 画面座標）。空の Map を渡すと、ここで出し入れする。
 * groupDrop は、なぞった画像をグループの見出しに置いたかどうかを見張る（group-member.js）。
 * onEnd は、すべての指が離れて操作が終わったときに呼ばれる。
 */
export function attachInput({ canvas, camera, board, selection, groupTools, groupDrop, pointers, onEnd }) {
  let gesture = null; // 今している操作
  let lastTap = { target: null, time: -Infinity }; // 直前に軽く押した画像かグループ

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onCancel);
  canvas.addEventListener('lostpointercapture', onCancel);

  // ブラウザが元から持っている動きを止める
  canvas.addEventListener('mousedown', (event) => {
    // ホイールボタンの自動スクロールと、開いたばかりの名前の入力欄が閉じてしまうのを防ぐ
    event.preventDefault();
  });
  window.addEventListener('contextmenu', (event) => {
    if (!event.target.closest('input[type="text"]')) event.preventDefault(); // 長押しメニュー
  });
  window.addEventListener('wheel', onWheel, { passive: false }); // Ctrl＋ホイールのページ拡大

  function onDown(event) {
    const isMiddle = event.button === 1;
    if (event.button !== 0 && !isMiddle) return;

    document.activeElement?.blur(); // 名前を書いている途中なら、そこで決定する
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
        target: isMiddle ? { kind: 'pan' } : targetAt(point, feel.reach, event.shiftKey),
        withShift: event.shiftKey,
        canTap: !isMiddle,
      };
    } else if (pointers.size === 2) {
      if (event.timeStamp - gesture.startTime < SECOND_FINGER_DELAY) undoItemChange();
      selection.setArea(null);
      groupDrop.cancel();
      gesture = { kind: 'pinch' };
    }
  }

  function onMove(event) {
    const point = pointOf(event);
    if (!pointers.has(event.pointerId)) {
      if (event.pointerType === 'mouse') showCursor(point, event.shiftKey);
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
    if (gesture.kind === 'press' && gesture.canTap) tap(gesture, event.timeStamp);
    if (gesture.kind === 'area') {
      const { area } = selection;
      selection.setArea(null);
      selection.addArea(area);
    }
    if (gesture.kind === 'move') groupDrop.drop();
    release(event.pointerId);
  }

  // 電話の着信やAndroidの画面端スワイプなどで、操作が途中で打ち切られたとき
  function onCancel(event) {
    if (!pointers.has(event.pointerId)) return;
    undoItemChange();
    selection.setArea(null);
    groupDrop.cancel();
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
  function targetAt(point, reach, withShift) {
    const { items, bounds } = selection;
    if (bounds) {
      const corner = cornerAt(camera.rectToScreen(bounds), point, reach);
      if (corner) return { kind: 'resize', corner };
      const boardPoint = camera.toBoard(point);
      if (items.some((item) => contains(item, boardPoint))) return { kind: 'move' };
      // 選んでいるグループは、台紙や見出しをつかんでも動かせる
      const { group } = hitTest(board, camera, point) ?? {};
      if (group && selection.hasGroup(group)) return { kind: 'move' };
    }
    return { kind: selection.isMulti || withShift ? 'area' : 'pan' };
  }

  function beginDrag() {
    const { target, start, startTime } = gesture;
    gesture = { ...target, startTime, last: start, startBoard: camera.toBoard(start) };
    if (target.kind === 'move' || target.kind === 'resize') {
      gesture.startBounds = selection.bounds;
      gesture.startRects = selection.items.map((item) => {
        const { x, y, width, height } = item;
        return [item, { x, y, width, height }];
      });
    }
  }

  function drag(point) {
    if (gesture.kind === 'pan') {
      camera.panBy(point.x - gesture.last.x, point.y - gesture.last.y);
      gesture.last = point;
      return;
    }
    const { startBoard } = gesture;
    const now = camera.toBoard(point);
    const dx = now.x - startBoard.x;
    const dy = now.y - startBoard.y;
    if (gesture.kind === 'area') {
      selection.setArea({
        x: Math.min(startBoard.x, now.x),
        y: Math.min(startBoard.y, now.y),
        width: Math.abs(dx),
        height: Math.abs(dy),
      });
    } else if (gesture.kind === 'move') {
      board.setRects(gesture.startRects.map(([item, { x, y }]) => [item, { x: x + dx, y: y + dy }]));
      groupDrop.hover(point);
    } else {
      resizeSelection(dx, dy);
    }
  }

  /** 選んでいる画像を囲む枠の大きさを変え、中の画像も同じ倍率で変える。 */
  function resizeSelection(dx, dy) {
    const { startBounds, startRects, corner } = gesture;
    // 一番小さい画像が、小さくなりすぎない倍率まで
    const longSides = startRects.map(([, { width, height }]) => Math.max(width, height));
    const minRatio = Math.min(1, MIN_SIDE / Math.min(...longSides));
    const bounds = resizeRect(startBounds, corner, dx, dy, minRatio);
    const ratio = bounds.width / startBounds.width;
    board.setRects(
      startRects.map(([item, { x, y, width, height }]) => [
        item,
        {
          x: bounds.x + (x - startBounds.x) * ratio,
          y: bounds.y + (y - startBounds.y) * ratio,
          width: width * ratio,
          height: height * ratio,
        },
      ]),
    );
  }

  function tap({ start, target, withShift }, time) {
    const hit = hitTest(board, camera, start);
    const tapped = hit && (hit.item ?? hit.group);
    const isDouble = hit && tapped === lastTap.target && time - lastTap.time < DOUBLE_TAP_TIME;
    lastTap = { target: tapped, time };

    if (!hit) {
      // 持ち手は枠の外側にもはみ出しているので、そこを押しただけでは選択を外さない。
      // Shiftキーで選び足している途中の押しまちがいでも外さない
      if (target.kind !== 'resize' && !withShift) selection.clear();
      return;
    }
    if (hit.kind === 'swatch') {
      groupTools.openPalette(hit.group.id);
      return;
    }

    const item = hit.item ?? board.membersOf(hit.group.id)[0];
    if (selection.isMulti || withShift) {
      selection.toggle(item);
    } else if (isDouble && hit.kind === 'name') {
      groupTools.startNaming(hit.group.id);
    } else if (isDouble && hit.kind === 'item' && item.groupId) {
      selection.selectSolo(item);
    } else if (!(hit.kind === 'item' && selection.isSolo && selection.has(item))) {
      selection.select(item);
    }
  }

  function release(pointerId) {
    pointers.delete(pointerId);
    if (pointers.size === 0) {
      gesture = null;
      onEnd();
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
    if (gesture.startRects) board.setRects(gesture.startRects);
  }

  /** 先に触れた2本の指の、間の点と間隔。 */
  function fingerPair() {
    const [a, b] = pointers.values();
    return {
      middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      gap: Math.max(distance(a, b), MIN_FINGER_GAP),
    };
  }

  function showCursor(point, withShift) {
    if (hitTest(board, camera, point)?.kind === 'swatch') {
      canvas.style.cursor = 'pointer';
      return;
    }
    const { kind, corner } = targetAt(point, FEEL.mouse.reach, withShift);
    canvas.style.cursor = { resize: corner?.cursor, move: 'move', area: 'crosshair', pan: 'default' }[kind];
  }
}

// canvas は画面の左上から全面に広がっているので、clientX / clientY がそのまま画面座標になる
function pointOf(event) {
  return { x: event.clientX, y: event.clientY };
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
