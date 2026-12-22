// 試し用の画像：色と番号の付いた四角形を作って並べる。
// 依頼②で本物の画像を読み込めるようになったら、このファイルは消してよい。

const COUNT = 30;
const COLUMNS = 6;
const CELL = 320; // 1枚ごとに割り当てる場所の広さ

// 縦横の比率が保たれているか確かめやすいよう、いろいろな形を混ぜる
const SHAPES = [
  [240, 240],
  [280, 180],
  [180, 280],
  [280, 140],
  [200, 260],
];

export function addSamples(board, pictures) {
  for (let i = 0; i < COUNT; i++) {
    const [width, height] = SHAPES[i % SHAPES.length];
    const column = i % COLUMNS;
    const row = Math.floor(i / COLUMNS);
    const item = board.add({
      x: column * CELL + (CELL - width) / 2,
      y: row * CELL + (CELL - height) / 2,
      width,
      height,
    });
    pictures.set(item.id, drawSample(i, width, height));
  }
}

function drawSample(index, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');

  const hue = (index * 137.5) % 360; // となりどうしの色が似ないように散らす
  context.fillStyle = `hsl(${hue} 60% 45%)`;
  context.fillRect(0, 0, width, height);
  context.strokeStyle = `hsl(${hue} 60% 75%)`;
  context.lineWidth = 8;
  context.strokeRect(4, 4, width - 8, height - 8);

  context.font = 'bold 96px system-ui, sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.lineJoin = 'round';
  context.lineWidth = 10;
  context.strokeStyle = 'rgb(0 0 0 / 60%)';
  context.strokeText(index + 1, width / 2, height / 2);
  context.fillStyle = '#fff';
  context.fillText(index + 1, width / 2, height / 2);
  return canvas;
}
