import { useEffect, useRef } from "react";

import {
  cellAt,
  drawMatrix,
  drawMatrixOverlay,
  type MatrixCell,
} from "./drawMatrix";
import { type MatrixLayout } from "./dsmLayout";

type MatrixCanvasProps = {
  layout: MatrixLayout;
  cellWidth: number;
  // The tree's height: the rows' area.
  height: number;
  showDiagonal: boolean;
  hovered: MatrixCell | null;
  selected: MatrixCell | null;
  onHover: (cell: MatrixCell | null) => void;
  onSelect: (cell: MatrixCell | null) => void;
};

// The matrix beside the tree, on two canvases: the cells below, what follows
// the pointer (the hovered and the selected cell) above.
export function MatrixCanvas({
  layout,
  cellWidth,
  height,
  showDiagonal,
  hovered,
  selected,
  onHover,
  onSelect,
}: MatrixCanvasProps) {
  const base = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (base.current) {
      drawMatrix(base.current, layout, cellWidth, height, showDiagonal);
    }
  }, [layout, cellWidth, height, showDiagonal]);

  useEffect(() => {
    if (overlay.current) {
      drawMatrixOverlay(
        overlay.current,
        layout,
        cellWidth,
        height,
        hovered,
        selected,
      );
    }
  }, [layout, cellWidth, height, hovered, selected]);

  const at = (event: React.MouseEvent<HTMLCanvasElement>) =>
    cellAt(
      layout,
      event.nativeEvent.offsetX,
      event.nativeEvent.offsetY,
      cellWidth,
    );

  return (
    <div className="relative shrink-0">
      <canvas ref={base} className="block" />
      <canvas
        ref={overlay}
        aria-label="Dependency matrix"
        data-testid="dsm-overlay-canvas"
        className="absolute top-0 left-0"
        onMouseMove={(event) => {
          const cell = at(event);
          if (cell?.column !== hovered?.column || cell?.row !== hovered?.row) {
            onHover(cell);
          }
        }}
        onMouseLeave={() => onHover(null)}
        onClick={(event) => onSelect(at(event))}
      />
    </div>
  );
}
