export const DECK_WIDTH = 544;

export type Point = [number, number];

const INK = '#30212a';
const GOLD = '#ffd183';

function box(ctx: CanvasRenderingContext2D, color: string, x: number, y: number, w: number, h: number): void {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

function shape(ctx: CanvasRenderingContext2D, color: string, points: Point[]): void {
  const top = Math.min(...points.map(([, y]) => y));
  const bottom = Math.max(...points.map(([, y]) => y));
  ctx.fillStyle = color;

  for (let y = top; y < bottom; y += 1) {
    const crossings: number[] = [];

    for (let i = 0; i < points.length; i += 1) {
      const [x1, y1] = points[i]!;
      const [x2, y2] = points[(i + 1) % points.length]!;
      const middle = y + 0.5;
      if ((middle < y1) !== (middle < y2)) {
        crossings.push(Math.round(x1 + (middle - y1) / (y2 - y1) * (x2 - x1)));
      }
    }

    crossings.sort((a, b) => a - b);
    for (let i = 0; i < crossings.length; i += 2) {
      ctx.fillRect(crossings[i]!, y, crossings[i + 1]! - crossings[i]!, 1);
    }
  }
}

function line(ctx: CanvasRenderingContext2D, color: string, from: Point, to: Point, thickness = 1): void {
  const length = Math.max(Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1]), 1);
  ctx.fillStyle = color;
  for (let i = 0; i <= length; i += 1) {
    const x = Math.round(from[0] + (to[0] - from[0]) * i / length);
    const y = Math.round(from[1] + (to[1] - from[1]) * i / length);
    ctx.fillRect(x, y, thickness, thickness);
  }
}

function scatter(seed: number): (limit: number) => number {
  return (limit) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 4294967296 * limit);
  };
}

export interface Berth {
  x: number;
  y: number;
  route: Point[];
}

interface DeckPlan {
  crew: { rest: Berth; work: Berth }[];
  loungeSign: Point;
  workSign: Point;
  loungeBottom: number;
  bottom: number;
}

const SEAT_COLUMNS = [112, 176, 240, 336, 400] as const;
const DOOR_X = 288;
const LOUNGE_TOP = 58;
const FIRST_SEAT_Y = 110;
const LOUNGE_ROW_HEIGHT = 50;
const WORK_ROW_HEIGHT = 58;

function planDeck(count: number): DeckPlan {
  const rows = Math.max(1, Math.ceil(count / SEAT_COLUMNS.length));
  const loungeBottom = FIRST_SEAT_Y + (rows - 1) * LOUNGE_ROW_HEIGHT + 22;
  const passageY = loungeBottom + 18;
  const firstWorkY = passageY + 53;
  const bottom = firstWorkY + (rows - 1) * WORK_ROW_HEIGHT + 51;
  const crew = Array.from({ length: count }, (_, index) => {
    const column = index % SEAT_COLUMNS.length;
    const row = Math.floor(index / SEAT_COLUMNS.length);
    const x = SEAT_COLUMNS[column]!;
    const seatY = FIRST_SEAT_Y + row * LOUNGE_ROW_HEIGHT;
    const workY = firstWorkY + row * WORK_ROW_HEIGHT;
    const seatAisle = seatY + 13;
    const workAisle = workY + 14;
    const rest: Berth = { x, y: seatY, route: [[x, seatAisle], [DOOR_X, seatAisle], [DOOR_X, passageY]] };
    const work: Berth = { x, y: workY, route: [[x, workAisle], [DOOR_X, workAisle], [DOOR_X, passageY]] };
    return { rest, work };
  });
  return { crew, loungeSign: [255, LOUNGE_TOP - 1], workSign: [151, passageY + 6], loungeBottom, bottom };
}

function oval(ctx: CanvasRenderingContext2D, color: string, cx: number, cy: number, rx: number, ry: number): void {
  for (let dy = -ry; dy <= ry; dy += 1) {
    const halfWidth = Math.round(rx * Math.sqrt(1 - (dy / ry) ** 2));
    box(ctx, color, cx - halfWidth, cy + dy, halfWidth * 2 + 1, 1);
  }
}

function outline(ctx: CanvasRenderingContext2D, color: string, points: Point[], thickness: number): void {
  for (let i = 1; i < points.length; i += 1) {
    line(ctx, color, points[i - 1]!, points[i]!, thickness);
  }
}

function deckShape(bottom: number, inset: number): Point[] {
  const middle = Math.round((24 + bottom) / 2);
  return [
    [24 + inset, 75], [45 + inset, 49 + inset], [80, 31 + inset], [111, 24 + inset],
    [329, 24 + inset], [379, 30 + inset], [431, 49 + inset], [469, 77 + inset],
    [495 - inset, 110 + inset], [522 - inset, middle],
    [497 - inset, bottom - 82 - inset], [470, bottom - 52 - inset], [430, bottom - 25 - inset],
    [382, bottom - 7 - inset], [330, bottom - inset], [109, bottom - inset],
    [76, bottom - 8 - inset], [46 + inset, bottom - 27 - inset], [24 + inset, bottom - 52 - inset],
  ];
}

function drawWater(ctx: CanvasRenderingContext2D, height: number, hull: Point[]): void {
  box(ctx, '#172f3d', 0, 0, DECK_WIDTH, height);
  const random = scatter(45);

  for (let i = 0; i < height; i += 6) {
    box(ctx, i % 12 === 0 ? '#193643' : '#173340', 0, i, DECK_WIDTH, 3);
  }

  for (let i = 0; i < 260; i += 1) {
    const x = random(DECK_WIDTH);
    const y = random(height);
    const width = 5 + random(24);
    box(ctx, i % 5 === 0 ? '#335b62' : '#244650', x, y, width, 1);
    if (i % 5 === 0) box(ctx, '#2a4d56', x + 3, y + 2, Math.floor(width / 2), 1);
  }

  shape(ctx, '#102831', hull.map(([x, y]) => [x + 4, y + 9]));
  outline(ctx, '#36656a', hull.map(([x, y]) => [x - 3, y + 4]), 2);
  outline(ctx, '#4d7878', hull.slice(8, 15).map(([x, y]) => [x + 8, y + 4]), 1);
}

function drawFloor(ctx: CanvasRenderingContext2D, floor: Point[], bottom: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(...floor[0]!);
  for (const point of floor.slice(1)) ctx.lineTo(...point);
  ctx.closePath();
  ctx.clip();

  const random = scatter(508);
  const boards = ['#d3a26b', '#dcb177', '#d5a873', '#e4b782', '#d8a876'];
  for (let y = 32, row = 0; y < bottom; y += 9, row += 1) {
    box(ctx, boards[row % boards.length]!, 22, y, 500, 9);
    box(ctx, '#aa7750', 22, y + 8, 500, 1);
    box(ctx, '#ecc495', 22, y, 500, 1);
    for (let x = 21 + (row * 31) % 66; x < 516; x += 67) {
      box(ctx, '#b17d55', x, y + 1, 1, 7);
      box(ctx, '#986343', x + 2, y + 2, 1, 1);
      box(ctx, '#9d6c48', x - 2, y + 6, 1, 1);
    }
    for (let i = 0; i < 16; i += 1) {
      box(ctx, i % 3 === 0 ? '#c28f5b' : '#e4b987', 26 + random(490), y + 2 + random(5), 3 + random(14), 1);
    }
  }

  // The inside of the rail casts a thin shadow over the first planks.
  outline(ctx, '#9b6244', [...floor, floor[0]!], 2);
  ctx.restore();
}

function rug(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, green: boolean): void {
  const base = green ? '#436c65' : '#96564e';
  const inner = green ? '#59816e' : '#ac6859';
  box(ctx, '#865a45', x + 1, y + 3, w, h);
  box(ctx, '#4f3736', x, y, w, h);
  box(ctx, base, x + 2, y + 2, w - 4, h - 4);
  box(ctx, '#d4a36a', x + 4, y + 4, w - 8, h - 8);
  box(ctx, base, x + 5, y + 5, w - 10, h - 10);
  box(ctx, inner, x + 8, y + 7, w - 16, h - 14);

  for (let cx = x + 15; cx < x + w - 8; cx += 14) {
    const cy = y + Math.floor(h / 2);
    shape(ctx, base, [[cx, cy - 5], [cx + 6, cy], [cx, cy + 5], [cx - 6, cy]]);
    box(ctx, '#d4a36a', cx, cy, 1, 1);
  }
  for (let dx = 3; dx < w - 2; dx += 4) {
    box(ctx, '#865144', x + dx, y + h, 2, 2);
    box(ctx, '#997050', x + dx, y - 2, 2, 2);
  }
}

function table(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, d: number): void {
  box(ctx, '#95664c', x + 4, y + 6, w, d + 6);
  box(ctx, INK, x, y + 3, w, d + 8);
  box(ctx, '#5e382c', x + 3, y + 6, w - 6, d + 3);
  box(ctx, '#754c35', x + 3, y + d + 3, 4, 8);
  box(ctx, '#754c35', x + w - 7, y + d + 3, 4, 8);
  box(ctx, INK, x + 2, y, w - 4, d + 3);
  box(ctx, '#b97a4e', x + 2, y + 2, w - 4, d - 1);
  box(ctx, '#d99d62', x + 4, y + 2, w - 8, d - 4);
  box(ctx, '#f0bc7d', x + 4, y + 2, w - 8, 2);
  box(ctx, '#946140', x + 2, y + d - 1, w - 4, 2);
}

function chart(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  box(ctx, '#9b714d', x + 2, y + 2, 26, 13);
  box(ctx, '#826140', x, y, 26, 13);
  box(ctx, '#f6db9d', x + 1, y + 1, 24, 11);
  shape(ctx, '#9aac76', [[x + 3, y + 3], [x + 11, y + 3], [x + 13, y + 7], [x + 8, y + 10], [x + 3, y + 8]]);
  shape(ctx, '#a7b383', [[x + 20, y + 2], [x + 24, y + 4], [x + 23, y + 8], [x + 17, y + 7], [x + 17, y + 4]]);
  line(ctx, '#ad7360', [x + 10, y + 9], [x + 20, y + 5]);
  box(ctx, '#704442', x + 19, y + 4, 2, 2);
}

function book(ctx: CanvasRenderingContext2D, x: number, y: number, cover: string): void {
  box(ctx, '#593932', x, y, 9, 7);
  box(ctx, cover, x + 1, y + 1, 7, 4);
  box(ctx, '#e8c59d', x + 2, y + 5, 6, 1);
}

function cup(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  box(ctx, '#693f38', x, y, 6, 5);
  box(ctx, '#f1d09a', x + 1, y + 1, 3, 3);
  box(ctx, '#6d473a', x + 1, y + 1, 3, 1);
  box(ctx, '#f1d09a', x + 5, y + 1, 1, 2);
}

function shelf(ctx: CanvasRenderingContext2D, x: number, y: number, w: number): void {
  box(ctx, '#976446', x + 3, y + 5, w, 24);
  box(ctx, INK, x, y, w, 26);
  box(ctx, '#754933', x + 2, y + 2, w - 4, 22);
  box(ctx, '#cb8d55', x + 2, y + 2, w - 4, 4);
  for (let i = 0; i < w - 7; i += 4) {
    const palette = ['#b77859', '#577f73', '#ae8f56', '#c09066', '#8e5956'];
    box(ctx, INK, x + 3 + i, y + 8, 4, 12);
    box(ctx, palette[i % palette.length]!, x + 3 + i, y + 8 + i % 3, 3, 12 - i % 3);
    box(ctx, '#d3a069', x + 4 + i, y + 11 + i % 3, 2, 1);
  }
  box(ctx, '#ce905c', x + 2, y + 20, w - 4, 3);
}

function stool(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  oval(ctx, '#986648', x + 1, y + 3, 8, 5);
  oval(ctx, INK, x, y, 7, 5);
  oval(ctx, '#98623e', x, y, 6, 4);
  oval(ctx, '#dbad74', x - 1, y - 1, 5, 3);
  box(ctx, '#6e4634', x - 4, y + 3, 2, 3);
  box(ctx, '#6e4634', x + 3, y + 3, 2, 3);
}

function armchair(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  box(ctx, '#32554f', x - 12, y - 17, 26, 22);
  box(ctx, INK, x - 12, y - 22, 24, 23);
  box(ctx, '#744249', x - 10, y - 20, 20, 18);
  box(ctx, '#a4605a', x - 8, y - 19, 16, 8);
  box(ctx, '#c47c67', x - 8, y - 9, 16, 7);
  box(ctx, '#edab7c', x - 10, y - 11, 3, 9);
  box(ctx, '#edab7c', x + 7, y - 11, 3, 9);
  box(ctx, '#ddaa71', x - 9, y, 3, 2);
  box(ctx, '#ddaa71', x + 6, y, 3, 2);
}

function cargo(ctx: CanvasRenderingContext2D, x: number, y: number, size = 17): void {
  box(ctx, '#a67552', x + 3, y + 5, size, size);
  box(ctx, INK, x, y, size, size);
  box(ctx, '#9e6641', x + 1, y + 1, size - 2, size - 2);
  box(ctx, '#d49b5c', x + 2, y + 2, size - 4, 3);
  box(ctx, '#c38a53', x + 2, y + 6, 2, size - 8);
  box(ctx, '#d29757', x + size - 4, y + 4, 2, size - 6);
  line(ctx, '#cf9459', [x + 4, y + 6], [x + size - 5, y + size - 4], 2);
  box(ctx, '#75492e', x + 3, y + 5, size - 6, 1);
}

function barrel(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  oval(ctx, '#a27350', x + 3, y + 5, r + 1, r - 2);
  oval(ctx, INK, x, y + 3, r, r - 1);
  oval(ctx, '#835134', x, y + 3, r - 1, r - 2);
  oval(ctx, '#674638', x, y, r, r - 2);
  oval(ctx, '#c88d51', x, y - 1, r - 2, r - 3);
  box(ctx, '#9b6239', x - r + 3, y - 1, r * 2 - 5, 1);
  box(ctx, '#e5ac67', x - 2, y - 4, 5, 1);
  box(ctx, '#9c6a42', x + 1, y + 1, 2, 2);
}

function lantern(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  box(ctx, '#835740', x - 4, y + 5, 9, 3);
  box(ctx, INK, x - 4, y - 3, 8, 10);
  box(ctx, '#a36d46', x - 3, y - 1, 6, 6);
  box(ctx, GOLD, x - 2, y, 4, 5);
  box(ctx, '#fff0b8', x - 1, y + 1, 2, 2);
  box(ctx, '#865a43', x - 1, y - 5, 2, 2);
}

function partition(ctx: CanvasRenderingContext2D, x: number, top: number, bottom: number): void {
  box(ctx, '#a57550', x + 3, top + 2, 9, bottom - top);
  box(ctx, INK, x, top, 8, bottom - top);
  box(ctx, '#945f3c', x + 1, top, 6, bottom - top - 2);
  box(ctx, '#ebbd81', x + 3, top, 2, bottom - top - 2);
  for (let y = top + 10; y < bottom; y += 18) box(ctx, '#664737', x + 2, y, 4, 1);
}

function hatch(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  box(ctx, '#ab7b52', x + 3, y + 4, 34, 20);
  box(ctx, INK, x, y, 34, 20);
  box(ctx, '#a16b46', x + 1, y + 1, 32, 18);
  box(ctx, '#573b33', x + 3, y + 3, 28, 14);
  for (let i = 5; i < 30; i += 4) box(ctx, '#906142', x + i, y + 4, 2, 12);
  box(ctx, '#b88755', x + 3, y + 9, 28, 2);
  box(ctx, '#e6ab64', x + 3, y + 1, 28, 1);
  box(ctx, GOLD, x + 15, y + 15, 5, 2);
}

function helm(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  oval(ctx, '#ab7950', x + 1, y + 11, 19, 10);
  box(ctx, INK, x - 5, y - 1, 10, 16);
  box(ctx, '#a77348', x - 3, y + 1, 6, 13);
  oval(ctx, INK, x, y, 15, 12);
  oval(ctx, '#a5673e', x, y - 1, 13, 10);
  oval(ctx, '#d09456', x, y - 2, 12, 8);
  oval(ctx, '#845038', x, y - 1, 9, 6);
  oval(ctx, '#bd8857', x, y - 1, 7, 5);

  for (const [dx, dy] of [[-18, 0], [18, 0], [0, -13], [0, 12], [-13, -9], [13, -9], [-13, 9], [13, 9]] as Point[]) {
    line(ctx, '#684332', [x, y - 1], [x + dx, y + dy], 2);
    box(ctx, '#e9b46b', x + dx, y + dy, 2, 2);
  }
  oval(ctx, '#f1bf73', x, y - 1, 4, 3);
  box(ctx, '#96603e', x, y - 2, 2, 2);
}

function drawRooms(ctx: CanvasRenderingContext2D, plan: DeckPlan): void {
  const { loungeBottom, bottom } = plan;
  const loungeHeight = loungeBottom - LOUNGE_TOP;
  rug(ctx, 85, LOUNGE_TOP, 341, loungeHeight, true);
  partition(ctx, 82, LOUNGE_TOP, loungeBottom);
  partition(ctx, 423, LOUNGE_TOP, loungeBottom);
  for (const [left, right] of [[85, DOOR_X - 20], [DOOR_X + 20, 429]] as const) {
    box(ctx, INK, left, loungeBottom - 2, right - left, 5);
    box(ctx, '#ca9258', left + 1, loungeBottom - 2, right - left - 2, 2);
  }
  lantern(ctx, DOOR_X - 20, loungeBottom - 1);
  lantern(ctx, DOOR_X + 20, loungeBottom - 1);
  shelf(ctx, 90, LOUNGE_TOP + 6, 40);
  shelf(ctx, 377, LOUNGE_TOP + 6, 41);
  table(ctx, DOOR_X - 14, LOUNGE_TOP + 17, 28, 13);
  cup(ctx, DOOR_X - 9, LOUNGE_TOP + 21);
  book(ctx, DOOR_X + 2, LOUNGE_TOP + 20, '#a95b48');
  lantern(ctx, 153, LOUNGE_TOP + 9);
  lantern(ctx, 352, LOUNGE_TOP + 9);

  for (const [index, { rest, work }] of plan.crew.entries()) {
    const { x, y } = rest;
    armchair(ctx, x, y);
    if (index % SEAT_COLUMNS.length < SEAT_COLUMNS.length - 1 && x !== 240) {
      table(ctx, x + 23, y - 11, 19, 11);
      cup(ctx, x + 30, y - 7);
    }

    const palette = ['#567c68', '#a45d4e', '#91709b'];
    const { x: deskX, y: deskY } = work;
    rug(ctx, deskX - 27, deskY - 37, 54, 46, index % 2 === 0);
    stool(ctx, deskX - 7, deskY - 22);
    table(ctx, deskX - 22, deskY - 13, 46, 14);
    if (index % 3 === 0) chart(ctx, deskX - 19, deskY - 11);
    else book(ctx, deskX - 18, deskY - 8, palette[index % palette.length]!);
    cup(ctx, deskX + 13, deskY - 8);
  }

  const passageY = loungeBottom + 18;
  helm(ctx, 479, passageY);
  hatch(ctx, 453, passageY + 27);
  lantern(ctx, 448, passageY - 21);
  lantern(ctx, 55, passageY);
  cargo(ctx, 50, passageY + 17, 16);
  barrel(ctx, 66, bottom - 30, 8);
}

export function drawShip(canvas: HTMLCanvasElement, count: number): DeckPlan {
  const plan = planDeck(count);
  const { bottom } = plan;
  canvas.width = DECK_WIDTH;
  canvas.height = bottom + 22;
  const ctx = canvas.getContext('2d');
  if (ctx === null) return plan;

  const hull = deckShape(bottom, 0);
  drawWater(ctx, canvas.height, hull);
  shape(ctx, INK, hull);
  shape(ctx, '#825136', deckShape(bottom, 3));
  shape(ctx, '#e2ab6a', deckShape(bottom, 5));
  shape(ctx, '#865639', deckShape(bottom, 8));
  const floor = deckShape(bottom, 12);
  drawFloor(ctx, floor, bottom);

  outline(ctx, '#f5cb88', deckShape(bottom, 5).slice(1, 9), 1);
  outline(ctx, '#ae7046', deckShape(bottom, 6).slice(10, 19), 2);
  for (let x = 113; x <= 333; x += 27) {
    for (const y of [30, bottom - 7]) {
      box(ctx, '#59382c', x, y, 4, 5);
      box(ctx, '#eac081', x, y - 1, 4, 2);
    }
  }
  drawRooms(ctx, plan);
  return plan;
}

const OUTFITS = [
  ['#98615b', '#e89885', '#543b50'],
  ['#657c89', '#a8d7ce', '#443d58'],
  ['#725778', '#bb90c6', '#503a55'],
  ['#71845d', '#c4c487', '#4b4d48'],
  ['#a97153', '#f3bb76', '#5b3c43'],
  ['#585e90', '#93a8dc', '#383953'],
  ['#9a596c', '#f2a0a9', '#673c56'],
] as const;

const SKIN = ['#e7b687', '#bd815c', '#edc49e', '#cf956d'];

export function drawCrewSprite(canvas: HTMLCanvasElement, seed: number, silhouette: number): void {
  canvas.width = 132;
  canvas.height = 27;
  const ctx = canvas.getContext('2d');
  if (ctx === null) return;

  const [coat, light, hat] = OUTFITS[seed % OUTFITS.length]!;
  const skin = SKIN[(seed >>> 4) % SKIN.length]!;

  for (let frame = 0; frame < 6; frame += 1) {
    const sitting = frame === 3;
    const working = frame >= 4;
    ctx.save();
    ctx.translate(frame * 22, sitting ? 2 : 0);
    box(ctx, '#7b513e', 3, 25, 16, 2);
    const leftFoot = sitting ? 20 : frame === 1 ? 21 : 22;
    const rightFoot = sitting ? 20 : frame === 2 ? 21 : 22;
    box(ctx, '#19121e', sitting ? 3 : 5, leftFoot, sitting ? 7 : 5, 4);
    box(ctx, '#19121e', 12, rightFoot, sitting ? 7 : 5, 4);
    box(ctx, '#694a4a', sitting ? 4 : 6, leftFoot + 1, 3, 2);
    box(ctx, '#694a4a', 13, rightFoot + 1, 3, 2);
    box(ctx, '#19121e', 3, 13, 16, 9);
    box(ctx, coat, 4, 15, 14, 6);
    box(ctx, light, 6, 15, 2, 6);
    box(ctx, hat, 14, 16, 3, 5);
    box(ctx, '#e2a36f', 3, 18 + Number(frame === 2), 3, 2);
    if (working) {
      const handX = frame === 4 ? 17 : 18;
      const handY = frame === 4 ? 18 : 20;
      box(ctx, coat, 15, handY - 1, 4, 3);
      box(ctx, skin, handX, handY, 3, 2);
      line(ctx, '#f4d09e', [handX + 1, handY], [handX + 3, handY - 3]);
    } else {
      box(ctx, '#e2a36f', 16, 18 + Number(frame === 1), 3, 2);
    }
    box(ctx, '#49303c', 7, 20, 8, 2);
    box(ctx, GOLD, 10, 20, 2, 1);
    box(ctx, '#19121e', 5, 5, 12, 11);
    box(ctx, skin, 6, 7, 10, 7);
    box(ctx, '#4e3440', 7, 10, 2, 1);
    box(ctx, '#4e3440', 13, 10, 2, 1);
    box(ctx, '#19121e', 8, 10, 1, 2);
    box(ctx, '#19121e', 13, 10, 1, 2);
    box(ctx, '#a36959', 10, 13, 3, 1);

    if (silhouette % 3 === 0) {
      box(ctx, '#19121e', 6, 2, 10, 5);
      box(ctx, '#19121e', 2, 5, 18, 4);
      box(ctx, hat, 7, 3, 8, 3);
      box(ctx, light, 3, 6, 16, 1);
      box(ctx, GOLD, 10, 4, 2, 2);
    } else if (silhouette % 3 === 1) {
      box(ctx, '#19121e', 4, 3, 14, 6);
      box(ctx, coat, 5, 4, 12, 4);
      box(ctx, light, 5, 6, 12, 1);
      box(ctx, coat, 16, 8, 3, 4);
    } else {
      box(ctx, '#19121e', 5, 2, 12, 5);
      box(ctx, '#19121e', 3, 5, 16, 4);
      box(ctx, hat, 6, 3, 10, 3);
      box(ctx, light, 4, 6, 14, 1);
      box(ctx, coat, 15, 1, 3, 3);
    }

    if (silhouette % 4 === 1) {
      box(ctx, '#19121e', 6, 10, 5, 3);
      box(ctx, '#19121e', 10, 9, 6, 1);
    } else if (silhouette % 4 === 2) {
      box(ctx, hat, 6, 12, 2, 3);
      box(ctx, hat, 14, 12, 2, 3);
      box(ctx, hat, 8, 14, 6, 2);
    }

    ctx.restore();
  }
}
