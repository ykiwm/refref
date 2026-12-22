// グループの色の一覧と、名前の入力欄。どちらも見出しの場所に合わせて画面に重ねる。

import { GROUP_COLORS, headerOf } from './group-view.js';

const EDGE = 8; // 画面の端とのすき間

export class GroupTools {
  constructor({ palette, nameInput, board, camera }) {
    Object.assign(this, { palette, nameInput, board, camera });
    this.coloringId = null; // 色を選んでいるグループ
    this.namingId = null; // 名前を書いているグループ

    for (const { name, value } of GROUP_COLORS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.style.backgroundColor = value;
      button.dataset.color = value;
      button.setAttribute('aria-label', name);
      button.addEventListener('click', () => {
        this.board.updateGroup(this.coloringId, { color: value });
        this.closePalette();
      });
      palette.append(button);
    }

    // 色の一覧の外を触ったら閉じる
    window.addEventListener(
      'pointerdown',
      (event) => {
        if (!palette.contains(event.target)) this.closePalette();
      },
      { capture: true },
    );
    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') this.closePalette();
    });

    nameInput.addEventListener('blur', () => this.#finishNaming(true));
    nameInput.addEventListener('keydown', (event) => {
      if (event.isComposing) return; // 漢字変換を決めるための Enter では終わらない
      if (event.key === 'Enter') this.#finishNaming(true);
      if (event.key === 'Escape') this.#finishNaming(false);
    });
  }

  openPalette(groupId) {
    this.coloringId = groupId;
    const { color } = this.board.groupById(groupId);
    for (const button of this.palette.children) {
      button.setAttribute('aria-pressed', button.dataset.color === color);
    }
    this.palette.hidden = false;
    this.place();
  }

  closePalette() {
    this.coloringId = null;
    this.palette.hidden = true;
  }

  startNaming(groupId) {
    this.namingId = groupId;
    this.nameInput.value = this.board.groupById(groupId).name;
    this.nameInput.hidden = false;
    this.place();
    this.nameInput.focus();
    this.nameInput.select();
  }

  #finishNaming(isDecided) {
    const id = this.namingId;
    if (id === null) return;
    this.namingId = null; // 先に空にする（隠すと blur が起きて、またここに来るため）
    const name = this.nameInput.value.trim();
    this.nameInput.hidden = true;
    if (isDecided && name) this.board.updateGroup(id, { name });
  }

  /** 見出しの場所に合わせて置き直す。画面を描き直すたびに呼ぶ。 */
  place() {
    if (this.coloringId !== null) {
      const header = this.#headerOf(this.coloringId);
      if (header) this.#placePalette(header);
      else this.closePalette();
    }
    if (this.namingId !== null) {
      const header = this.#headerOf(this.namingId);
      if (header) this.#placeNameInput(header);
      else this.#finishNaming(true);
    }
  }

  #headerOf(groupId) {
    const group = this.board.groupById(groupId);
    return group && headerOf(this.board, group, this.camera);
  }

  #placePalette({ rect }) {
    const { offsetWidth: width, offsetHeight: height } = this.palette;
    // ふつうは見出しの下。下に収まらなければ上に出す
    const below = rect.y + rect.height + EDGE;
    const y = below + height + EDGE <= this.camera.height ? below : rect.y - height - EDGE;
    this.palette.style.left = `${keepInside(rect.x, width, this.camera.width)}px`;
    this.palette.style.top = `${keepInside(y, height, this.camera.height)}px`;
  }

  #placeNameInput({ rect, name }) {
    const { style, offsetWidth: width, offsetHeight: height } = this.nameInput;
    const y = rect.y + (rect.height - height) / 2;
    style.left = `${keepInside(name.x, width, this.camera.width)}px`;
    style.top = `${keepInside(y, height, this.camera.height)}px`;
  }
}

function keepInside(position, size, limit) {
  return Math.max(EDGE, Math.min(position, limit - size - EDGE));
}
