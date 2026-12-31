import { CELL_SIZE_MAX, CELL_SIZE_MIN, CELL_SIZE_STEP } from "./dsmSettings";

type CellWidthControlProps = {
  cellSize: number;
  onCellSizeChange: (value: number) => void;
};

// The cells' width.
export function CellWidthControl({
  cellSize,
  onCellSizeChange,
}: CellWidthControlProps) {
  return (
    <input
      type="range"
      min={CELL_SIZE_MIN}
      max={CELL_SIZE_MAX}
      step={CELL_SIZE_STEP}
      value={cellSize}
      aria-label="Cell width"
      title="Cell width"
      onChange={(event) => onCellSizeChange(Number(event.target.value))}
      className="h-6 w-20 cursor-pointer"
    />
  );
}
