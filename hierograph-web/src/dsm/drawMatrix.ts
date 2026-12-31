import { type DsmColors, resolveDsmColors } from "./colorScheme";
import { setupCanvas } from "./dpiFixer";
import {
  cellKey,
  inOneCycle,
  type MatrixLayout,
  type MatrixRow,
} from "./dsmLayout";

// The strip above the cells with the column numbers, and the one left of them
// with the row numbers.
export const HEADER_HEIGHT = 28;
export const GUTTER_WIDTH = 32;

const FONT = '11px "IBM Plex Mono", ui-monospace, monospace';

// A cell, as grid coordinates: its column, and the frontier row it is on.
export type MatrixCell = { column: number; row: string };

export function matrixSize(
  layout: MatrixLayout,
  cellWidth: number,
  height: number,
) {
  return {
    width: GUTTER_WIDTH + cellWidth * layout.columns.length + 1,
    height: HEADER_HEIGHT + height + 1,
  };
}

function prepare(
  canvas: HTMLCanvasElement,
  layout: MatrixLayout,
  cellWidth: number,
  height: number,
): CanvasRenderingContext2D | null {
  const size = matrixSize(layout, cellWidth, height);
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  setupCanvas(canvas, ctx);
  return ctx;
}

const columnX = (index: number, cellWidth: number) =>
  GUTTER_WIDTH + cellWidth * index;
const rowTop = (row: MatrixRow) => HEADER_HEIGHT + row.y;

function centredText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
) {
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y);
}

// The cells, the numbers and the containers' bands and boxes.
export function drawMatrix(
  canvas: HTMLCanvasElement,
  layout: MatrixLayout,
  cellWidth: number,
  height: number,
  showDiagonal: boolean,
): void {
  const ctx = prepare(canvas, layout, cellWidth, height);
  if (!ctx) return;
  const colors = resolveDsmColors();
  const { columns, rows } = layout;
  const right = columnX(columns.length, cellWidth);
  ctx.font = FONT;

  for (const row of rows) {
    const top = rowTop(row);
    // A container's band: no cells of its own, its children's below.
    ctx.fillStyle = row.frontier ? colors.empty : colors.diagonal;
    ctx.fillRect(GUTTER_WIDTH, top, right - GUTTER_WIDTH, row.height);
    if (!row.frontier) continue;
    const index = layout.columnOf.get(row.id) ?? 0;
    for (const [column, from] of columns.entries()) {
      const x = columnX(column, cellWidth);
      const diagonal = column === index;
      if (diagonal || inOneCycle(layout, from.id, row.id)) {
        ctx.fillStyle = diagonal ? colors.diagonal : colors.cycle;
        ctx.fillRect(x, top, cellWidth, row.height);
      }
      const weight = layout.weights.get(cellKey(from.id, row.id));
      if (weight && (!diagonal || showDiagonal)) {
        ctx.fillStyle = colors.label;
        centredText(
          ctx,
          String(weight),
          x + cellWidth / 2,
          top + row.height / 2,
        );
      }
    }
  }

  // The numbers: a column's above it, a frontier row's left of it; a cycle's
  // members in the cycle colour.
  for (const [index, row] of columns.entries()) {
    drawColumnNumber(ctx, layout, index, cellWidth, colors, null);
    drawRowNumber(ctx, layout, row, colors, null);
  }

  // The grid.
  ctx.strokeStyle = colors.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let index = 0; index <= columns.length; index++) {
    const x = columnX(index, cellWidth) + 0.5;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, HEADER_HEIGHT + height);
  }
  ctx.moveTo(0, HEADER_HEIGHT + 0.5);
  ctx.lineTo(right, HEADER_HEIGHT + 0.5);
  for (const row of rows) {
    const bottom = rowTop(row) + row.height + 0.5;
    ctx.moveTo(0, bottom);
    ctx.lineTo(right, bottom);
  }
  ctx.stroke();

  // Each expanded container's block, boxed.
  ctx.strokeStyle = colors.outline;
  ctx.lineWidth = 1.5;
  for (const group of layout.groups) {
    const first = columns[group.first];
    const last = columns[group.last];
    const x = columnX(group.first, cellWidth);
    const top = rowTop(first);
    ctx.strokeRect(
      x + 0.75,
      top + 0.75,
      columnX(group.last + 1, cellWidth) - x - 1.5,
      rowTop(last) + last.height - top - 1.5,
    );
  }
}

function drawColumnNumber(
  ctx: CanvasRenderingContext2D,
  layout: MatrixLayout,
  index: number,
  cellWidth: number,
  colors: DsmColors,
  mark: string | null,
) {
  const x = columnX(index, cellWidth);
  const id = layout.columns[index].id;
  ctx.fillStyle =
    mark ?? (layout.cycleOf.has(id) ? colors.cycle : colors.empty);
  ctx.fillRect(x + 1, 0, cellWidth - 1, HEADER_HEIGHT);
  ctx.fillStyle = colors.label;
  ctx.font = FONT;
  centredText(ctx, String(index + 1), x + cellWidth / 2, HEADER_HEIGHT / 2);
}

function drawRowNumber(
  ctx: CanvasRenderingContext2D,
  layout: MatrixLayout,
  row: MatrixRow,
  colors: DsmColors,
  mark: string | null,
) {
  const top = rowTop(row);
  const index = layout.columnOf.get(row.id) ?? 0;
  ctx.fillStyle =
    mark ?? (layout.cycleOf.has(row.id) ? colors.cycle : colors.empty);
  ctx.fillRect(0, top + 1, GUTTER_WIDTH, row.height - 1);
  ctx.fillStyle = colors.label;
  ctx.font = FONT;
  centredText(ctx, String(index + 1), GUTTER_WIDTH / 2, top + row.height / 2);
}

function outlineCell(
  ctx: CanvasRenderingContext2D,
  layout: MatrixLayout,
  cell: MatrixCell,
  cellWidth: number,
  colors: DsmColors,
) {
  const row = layout.columns.find((candidate) => candidate.id === cell.row);
  if (!row) return;
  ctx.save();
  ctx.strokeStyle = colors.outline;
  ctx.lineWidth = 2;
  ctx.strokeRect(
    columnX(cell.column, cellWidth) + 1,
    rowTop(row) + 1,
    cellWidth - 2,
    row.height - 2,
  );
  ctx.restore();
}

// A cell's markings: the cell and its transpose outlined, its column's and
// its row's numbers in the marker colour.
function markCell(
  ctx: CanvasRenderingContext2D,
  layout: MatrixLayout,
  cell: MatrixCell,
  cellWidth: number,
  colors: DsmColors,
  marker: string,
) {
  const rowColumn = layout.columnOf.get(cell.row);
  const row = layout.columns[rowColumn ?? -1];
  const column = layout.columns[cell.column];
  if (rowColumn === undefined || !row || !column) return;
  outlineCell(ctx, layout, cell, cellWidth, colors);
  outlineCell(
    ctx,
    layout,
    { column: rowColumn, row: column.id },
    cellWidth,
    colors,
  );
  drawColumnNumber(ctx, layout, cell.column, cellWidth, colors, marker);
  drawRowNumber(ctx, layout, row, colors, marker);
}

// What follows the pointer: the hovered cell, quietly; the selected one,
// louder, last.
export function drawMatrixOverlay(
  canvas: HTMLCanvasElement,
  layout: MatrixLayout,
  cellWidth: number,
  height: number,
  hovered: MatrixCell | null,
  selected: MatrixCell | null,
): void {
  const ctx = prepare(canvas, layout, cellWidth, height);
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const colors = resolveDsmColors();
  if (hovered) {
    markCell(ctx, layout, hovered, cellWidth, colors, colors.markerHover);
  }
  if (selected) {
    markCell(ctx, layout, selected, cellWidth, colors, colors.marker);
  }
}

// The cell at a point of the canvas, or null outside the cells.
export function cellAt(
  layout: MatrixLayout,
  x: number,
  y: number,
  cellWidth: number,
): MatrixCell | null {
  const column = Math.floor((x - GUTTER_WIDTH) / cellWidth);
  if (x < GUTTER_WIDTH || column >= layout.columns.length) return null;
  const row = layout.columns.find(
    (candidate) =>
      y >= rowTop(candidate) && y < rowTop(candidate) + candidate.height,
  );
  return row ? { column, row: row.id } : null;
}
