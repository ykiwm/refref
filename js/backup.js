// 控え：ボード1枚を1つのZIPファイルにする。また、そこからボードに戻す。
//
// ZIPの中身：
//   images/001.png など … 元の画像そのまま。このアプリがなくても取り出せる
//   board.json          … 名前・画像の位置・グループと、どの画像がどのファイルか
//
// 縮小版は入れない。戻したボードを開いたときに、pictures.js が作り直す。

import { newId } from './board.js';
import { ZipDamagedError, ZipReader, ZipTooLargeError, ZipWriter } from './zip.js';

const FORMAT = 'refboard-backup';
const VERSION = 1; // board.json の形を変えて、古いアプリで読めなくなったら増やす
const BOARD_FILE = 'board.json';

const EXTENSIONS = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/avif': '.avif',
  'image/bmp': '.bmp',
  'image/svg+xml': '.svg',
};

/** 控えを作れない・戻せないとき。message は、そのまま画面に出せる文。 */
export class BackupError extends Error {}

/**
 * 控えのファイルを作る。引数は storage.load の結果。
 * 戻り値は { file, failed }。failed は、読めなくて入れられなかった画像の枚数。
 */
export async function makeBackup({ record, pictures }, onProgress) {
  const { name, items, groups = [], view } = record;
  const saved = new Map(pictures.map((picture) => [picture.id, picture]));
  const digits = Math.max(3, String(items.length).length);
  const zip = new ZipWriter();
  const files = {}; // 画像の id → { name, type }
  let failed = 0;
  try {
    for (const [i, { id }] of items.entries()) {
      onProgress(i, items.length);
      const blob = saved.get(id)?.blob;
      const fileName = `images/${String(i + 1).padStart(digits, '0')}${EXTENSIONS[blob?.type] ?? ''}`;
      try {
        await zip.add(fileName, blob);
        files[id] = { name: fileName, type: blob.type };
      } catch (error) {
        if (error instanceof ZipTooLargeError) throw error;
        console.warn('控えに入れられなかった画像:', id, error);
        failed++;
      }
    }
    const board = { format: FORMAT, version: VERSION, name, view, items, groups, files };
    await zip.add(BOARD_FILE, new Blob([JSON.stringify(board, null, 1)]));
    return { file: new File([zip.finish()], fileNameFor(name), { type: 'application/zip' }), failed };
  } catch (error) {
    if (!(error instanceof ZipTooLargeError)) throw error;
    throw new BackupError('画像が多すぎて、1つの控えに入りません（約4GBまで）。ボードを分けてください。');
  }
}

/**
 * 控えのファイルを読む。
 * 戻り値は { board, failed }。board は workspace.restore に渡せる形、
 * failed は、壊れていて取り出せなかった画像の枚数。
 */
export async function readBackup(file, onProgress) {
  const { zip, data } = await openBackup(file);
  const items = [];
  const pictures = [];
  for (const [i, item] of data.items.entries()) {
    onProgress(i, data.items.length);
    try {
      const { name, type } = data.files[item.id];
      const blob = new Blob([await zip.read(name)], { type });
      // 同じ控えを2回戻しても絵がぶつからないよう、名札は付け直す
      const id = newId();
      items.push(cleanItem({ ...item, id }));
      pictures.push({ id, blob });
    } catch (error) {
      console.warn('控えから取り出せなかった画像:', item?.id, error);
    }
  }
  const failed = data.items.length - items.length;
  if (failed && items.length === 0) throw damaged();
  // 仲間が壊れていて1枚だけ残ったグループは、もうグループではない
  for (const item of items) {
    if (items.filter(({ groupId }) => groupId === item.groupId).length === 1) item.groupId = null;
  }
  const board = {
    name: String(data.name),
    view: cleanView(data.view),
    groups: data.groups.map(({ id, name, color }) => ({ id, name: String(name), color: String(color) })),
    items,
  };
  return { board: { ...board, pictures }, failed };
}

async function openBackup(file) {
  try {
    const zip = await ZipReader.open(file);
    if (!zip.has(BOARD_FILE)) throw notBackup();
    const data = JSON.parse(new TextDecoder().decode(await zip.read(BOARD_FILE)));
    if (data?.format !== FORMAT) throw notBackup();
    if (data.version > VERSION) {
      throw new BackupError('新しい版のアプリで作った控えです。アプリを開き直してから、もう一度試してください。');
    }
    if (!Array.isArray(data.items) || !Array.isArray(data.groups) || !data.files) throw damaged();
    return { zip, data };
  } catch (error) {
    if (error instanceof BackupError) throw error;
    console.warn(error);
    if (error instanceof SyntaxError) throw damaged();
    if (!(error instanceof ZipDamagedError)) throw error;
    // 頭がZIPの印なら、途中で切れたか壊れたZIP。そうでなければ、まったく別のファイル
    const isZip = (await file.slice(0, 2).text()) === 'PK';
    throw isZip ? damaged() : notBackup();
  }
}

function notBackup() {
  return new BackupError('このファイルは、このアプリの控えではありません。');
}

function damaged() {
  return new BackupError('控えのファイルが壊れていて、戻せませんでした。');
}

function cleanItem({ id, x, y, width, height, z, groupId, stillFrame, speed }) {
  const isValid = [x, y, width, height, z].every(Number.isFinite) && width > 0 && height > 0;
  if (!isValid) throw new Error('位置か大きさがおかしい');
  return {
    id, x, y, width, height, z,
    groupId: groupId ?? null,
    stillFrame: Number.isInteger(stillFrame) && stillFrame >= 0 ? stillFrame : null,
    speed: speed >= 0.1 && speed <= 10 ? speed : 1,
  };
}

function cleanView(view) {
  const { x, y, scale } = view ?? {};
  const isValid = [x, y, scale].every(Number.isFinite) && scale > 0;
  return isValid ? { x, y, scale } : { x: 0, y: 0, scale: 1 };
}

/** 例：「森の資料_控え_2026-12-22.zip」。ファイル名に使えない文字は _ にする。 */
function fileNameFor(boardName) {
  const now = new Date();
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((number) => String(number).padStart(2, '0'))
    .join('-');
  const safeName = boardName.replace(/[\\/:*?"<>|\p{Cc}]/gu, '_');
  return `${safeName}_控え_${date}.zip`;
}
