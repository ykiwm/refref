// ボードの一覧：開く・新しく作る・名前を変える・消す・控えを書き出す・控えから戻す。

const DATE_FORMAT = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short' });

/** onExport(id) と onImport(file) は、控えの書き出しと読み込みをする関数。 */
export function setUpBoardsDialog({ dialog, openButton, workspace, notify, onExport, onImport }) {
  const list = dialog.querySelector('#boards-list');
  const backupInput = dialog.querySelector('#backup-input');
  let records = [];
  let asking = null; // 名前の変更や削除の確認をしている行：{ id, kind: 'rename' | 'remove' }
  let busy = false;

  openButton.addEventListener('click', () =>
    run(async () => {
      asking = null;
      await reload();
      dialog.showModal();
    }),
  );
  dialog.querySelector('#boards-close').addEventListener('click', () => dialog.close());
  dialog.querySelector('#boards-new').addEventListener('click', () =>
    run(async () => {
      await workspace.create();
      dialog.close();
    }),
  );
  dialog.querySelector('#boards-restore').addEventListener('click', () => backupInput.click());
  backupInput.addEventListener('change', () => {
    const [file] = backupInput.files;
    dialog.close();
    if (file) onImport(file);
    backupInput.value = ''; // 同じファイルをもう一度選べるように
  });
  // 一覧の外側の暗い所を押したら閉じる
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const { left, right, top, bottom } = dialog.getBoundingClientRect();
    const { clientX: x, clientY: y } = event;
    if (x < left || x > right || y < top || y > bottom) dialog.close();
  });

  // 二度押しで処理が重ならないよう、終わるまで次を受け付けない
  async function run(task) {
    if (busy) return;
    busy = true;
    try {
      await task();
    } catch (error) {
      console.error(error);
      dialog.close();
      notify('うまくいきませんでした。ページを開き直してみてください。');
    } finally {
      busy = false;
    }
  }

  async function reload() {
    records = await workspace.list();
    render();
  }

  function ask(id, kind) {
    asking = kind && { id, kind };
    render();
  }

  function render() {
    list.replaceChildren(
      ...records.map((record) => {
        const kind = asking?.id === record.id ? asking.kind : 'normal';
        const row = { normal: normalRow, rename: renameRow, remove: removeRow }[kind](record);
        const li = document.createElement('li');
        li.append(row);
        return li;
      }),
    );
    const input = list.querySelector('input');
    input?.focus();
    input?.select();
  }

  function normalRow(record) {
    const isCurrent = record.id === workspace.current.id;
    const name = element('span', 'name', record.name);
    const detail = element(
      'span',
      'detail',
      `${isCurrent ? '表示中・' : ''}${record.items.length}枚・${DATE_FORMAT.format(record.updatedAt)}`,
    );
    const open = button('', () =>
      run(async () => {
        if (!isCurrent) await workspace.open(record.id);
        dialog.close();
      }),
    );
    open.className = 'open';
    open.append(name, detail);

    // 時間がかかるので、一覧は閉じて、進み具合のお知らせが見えるようにする
    const backup = button('控えを作る', () => {
      if (busy) return;
      dialog.close();
      onExport(record.id);
    });
    const rename = button('名前を変更', () => ask(record.id, 'rename'));
    const remove = button('削除', () => ask(record.id, 'remove'));
    backup.setAttribute('aria-label', `${record.name}の控えを書き出す`);
    rename.setAttribute('aria-label', `${record.name}の名前を変更`);
    remove.setAttribute('aria-label', `${record.name}を削除`);
    return row('div', open, backup, rename, remove);
  }

  function renameRow(record) {
    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 40;
    input.value = record.name;
    input.setAttribute('aria-label', 'ボードの名前');
    const decide = element('button', '', '決定');
    const form = row('form', input, decide, button('やめる', () => ask(null)));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const name = input.value.trim();
      if (!name || name === record.name) return ask(null);
      run(async () => {
        await workspace.rename(record.id, name);
        asking = null;
        await reload();
      });
    });
    return form;
  }

  function removeRow(record) {
    const remove = button('削除する', () =>
      run(async () => {
        await workspace.remove(record.id);
        asking = null;
        await reload();
      }),
    );
    remove.className = 'danger';
    const question = element('p', 'question', `「${record.name}」を削除しますか？元には戻せません。`);
    return row('div', question, remove, button('やめる', () => ask(null)));
  }
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function button(text, onClick) {
  const node = element('button', '', text);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

function row(tag, ...children) {
  const node = element(tag, 'row', '');
  node.append(...children);
  return node;
}
