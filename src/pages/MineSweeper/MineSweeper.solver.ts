import { MineItem, MineItemStatus } from '../../types/mine-sweeper';

/**
 * Board configuration: 99 mines on a 16-row × 30-column grid.
 */
export const BOARD = {
  rows: 16,
  cols: 30,
  mines: 99,
} as const;

export const CELL_COUNT = BOARD.rows * BOARD.cols;

const toRow = (index: number) => Math.floor(index / BOARD.cols);
const toCol = (index: number) => index % BOARD.cols;
export const toIndex = (row: number, col: number) => row * BOARD.cols + col;

/**
 * Neighbor index table, computed once at module load.
 * Corner cells have 3 neighbors, edge cells 5, inner cells 8.
 */
export const NEIGHBORS: ReadonlyArray<ReadonlyArray<number>> = Array.from({ length: CELL_COUNT }, (_, index) => {
  const row = toRow(index);
  const col = toCol(index);
  const result: number[] = [];
  for (let dRow = -1; dRow <= 1; dRow++) {
    for (let dCol = -1; dCol <= 1; dCol++) {
      if (dRow === 0 && dCol === 0) continue;
      const nextRow = row + dRow;
      const nextCol = col + dCol;
      if (nextRow < 0 || nextRow >= BOARD.rows || nextCol < 0 || nextCol >= BOARD.cols) continue;
      result.push(toIndex(nextRow, nextCol));
    }
  }
  return result;
});

export type SweepMove = {
  // 'chord' double-clicks a satisfied number, opening all its remaining neighbors at once
  type: 'open' | 'flag' | 'chord';
  indexes: number[];
  // The revealed cell this move was deduced from, used to keep the sweep local
  from?: number;
};

/**
 * A revealed number cell: exactly `mines` of `cells` are mines.
 * `cells` only contains covered, unflagged neighbors.
 */
interface Constraint {
  cells: number[];
  mines: number;
  cellSet: Set<number>;
  // Index of the revealed number cell that produced this constraint
  origin: number;
}

const buildConstraints = (items: readonly MineItem[]): Constraint[] => {
  const constraints: Constraint[] = [];

  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    // Only revealed number cells provide information
    if (item.status !== MineItemStatus.open || item.around_mine_count === 0) continue;

    let flagged = 0;
    const cells: number[] = [];
    for (let i = 0; i < NEIGHBORS[index].length; i++) {
      const neighborIndex = NEIGHBORS[index][i];
      const neighbor = items[neighborIndex];
      if (neighbor.status === MineItemStatus.flag) flagged += 1;
      else if (neighbor.status === MineItemStatus.close) cells.push(neighborIndex);
    }
    if (cells.length === 0) continue;

    const mines = item.around_mine_count - flagged;
    // Conflicting flags make this constraint unusable
    if (mines < 0 || mines > cells.length) continue;

    constraints.push({ cells, mines, cellSet: new Set(cells), origin: index });
  }

  return constraints;
};

/**
 * If `small` is a subset of `large`, the remaining cells contain (large.mines - small.mines) mines.
 */
const subtract = (small: Constraint, large: Constraint): SweepMove | null => {
  if (small.cells.length >= large.cells.length) return null;
  for (let i = 0; i < small.cells.length; i++) {
    if (!large.cellSet.has(small.cells[i])) return null;
  }

  const rest: number[] = [];
  for (let i = 0; i < large.cells.length; i++) {
    if (!small.cellSet.has(large.cells[i])) rest.push(large.cells[i]);
  }

  const mines = large.mines - small.mines;
  if (mines < 0 || mines > rest.length) return null;
  if (mines === 0) return { type: 'open', indexes: rest, from: large.origin };
  if (mines === rest.length) return { type: 'flag', indexes: rest, from: large.origin };
  return null;
};

/**
 * Chebyshev distance from a focus cell to the closest cell of a move.
 * Without a focus (fresh board), keeps the natural scan order.
 */
const distanceTo = (cells: number[], focus: number | null): number => {
  if (focus === null) return 0;

  const focusRow = Math.floor(focus / BOARD.cols);
  const focusCol = focus % BOARD.cols;
  let best = Infinity;
  for (let i = 0; i < cells.length; i++) {
    const row = Math.floor(cells[i] / BOARD.cols);
    const col = cells[i] % BOARD.cols;
    const distance = Math.max(Math.abs(row - focusRow), Math.abs(col - focusCol));
    if (distance < best) best = distance;
  }
  return best;
};

/**
 * Estimate the safest covered cell and open it.
 * Exact probabilities from component enumeration are preferred; otherwise each
 * constraint gives an upper bound of mines/cells for the cells it contains, and
 * cells outside every constraint fall back to the global remaining average.
 */
const guessMove = (
  items: readonly MineItem[],
  closed: number[],
  remainingMines: number,
  constraints: Constraint[],
  probabilities: Map<number, number>,
  focus: number | null
): SweepMove | null => {
  if (closed.length === 0) return null;

  const estimates: number[] = new Array(items.length).fill(-1);
  for (let i = 0; i < constraints.length; i++) {
    const constraint = constraints[i];
    const probability = constraint.mines / constraint.cells.length;
    for (let j = 0; j < constraint.cells.length; j++) {
      const index = constraint.cells[j];
      if (estimates[index] < 0 || probability < estimates[index]) estimates[index] = probability;
    }
  }

  const average = freeCellAverage(closed, remainingMines, probabilities);
  let bestIndex = -1;
  let bestProbability = Infinity;
  let bestDistance = Infinity;
  for (let i = 0; i < closed.length; i++) {
    const index = closed[i];
    const exact = probabilities.get(index);
    const probability = exact !== undefined ? exact : estimates[index] < 0 ? average : estimates[index];
    const distance = distanceTo([index], focus);
    if (probability < bestProbability - 1e-12) {
      bestProbability = probability;
      bestDistance = distance;
      bestIndex = index;
    } else if (Math.abs(probability - bestProbability) <= 1e-12 && distance < bestDistance) {
      // Equally safe: stay near the area currently being worked on
      bestDistance = distance;
      bestIndex = index;
    }
  }

  if (bestIndex < 0) return null;
  return { type: 'open', indexes: [bestIndex] };
};

/**
 * Average probability of the covered cells that do not belong to an enumerated component:
 * spread the mines left after the frontier over the remaining cells.
 */
const freeCellAverage = (closed: number[], remainingMines: number, probabilities: Map<number, number>): number => {
  let frontierMines = 0;
  probabilities.forEach((probability) => {
    frontierMines += probability;
  });

  const freeCells = closed.length - probabilities.size;
  if (freeCells <= 0) return 0;
  return Math.max(0, remainingMines - frontierMines) / freeCells;
};

/**
 * Larger frontier components are skipped, and runaway enumeration is aborted:
 * a partial solution set must never be treated as certainty.
 */
const MAX_COMPONENT_CELLS = 40;
const MAX_ENUM_NODES = 3000000;
// A window may not exceed this many covered cells when a whole component is too large.
const WINDOW_CELL_LIMIT = 14;

interface FrontierAnalysis {
  certainMines: number[];
  certainSafe: number[];
  // Exact mine probability per cell, from the enumerated solutions
  probabilities: Map<number, number>;
}

interface ComponentResult {
  cells: number[];
  // countsByMines[m] = number of valid layouts with exactly m mines
  countsByMines: number[];
  // mineCountsByMines[localCell][m] = layouts where that cell is a mine
  mineCountsByMines: number[][];
}

/**
 * Enumerate every mine layout that satisfies the constraints of one connected component.
 * Returns null when the component is too large or the enumeration was aborted.
 */
const analyzeComponent = (
  componentConstraints: number[],
  constraints: Constraint[],
  cells: number[]
): ComponentResult | null => {
  const cellIndex = new Map<number, number>();
  for (let i = 0; i < cells.length; i++) cellIndex.set(cells[i], i);

  const localConstraints = componentConstraints.map((constraintIndex) => ({
    cells: constraints[constraintIndex].cells.map((cell) => cellIndex.get(cell) as number),
    mines: constraints[constraintIndex].mines,
  }));

  const cellConstraints: number[][] = Array.from({ length: cells.length }, () => []);
  for (let i = 0; i < localConstraints.length; i++) {
    const local = localConstraints[i];
    for (let j = 0; j < local.cells.length; j++) cellConstraints[local.cells[j]].push(i);
  }

  const assignment = new Array<number>(cells.length).fill(-1);
  const countsByMines = new Array<number>(cells.length + 1).fill(0);
  const mineCountsByMines: number[][] = Array.from({ length: cells.length }, () =>
    new Array<number>(cells.length + 1).fill(0)
  );
  let solutions = 0;
  let nodes = 0;
  let aborted = false;

  // Assign the most constrained cells first so constraints get decided (and pruned) early.
  const order: number[] = Array.from({ length: cells.length }, (_, i) => i).sort(
    (a, b) => cellConstraints[b].length - cellConstraints[a].length
  );

  const feasible = (cell: number): boolean => {
    const list = cellConstraints[cell];
    for (let i = 0; i < list.length; i++) {
      const local = localConstraints[list[i]];
      let mines = 0;
      let assigned = 0;
      for (let j = 0; j < local.cells.length; j++) {
        const value = assignment[local.cells[j]];
        if (value === 1) mines += 1;
        if (value >= 0) assigned += 1;
      }
      if (mines > local.mines) return false;
      if (mines + (local.cells.length - assigned) < local.mines) return false;
    }
    return true;
  };

  const dfs = (position: number, mines: number) => {
    if (aborted) return;
    nodes += 1;
    if (nodes > MAX_ENUM_NODES) {
      aborted = true;
      return;
    }
    if (position === order.length) {
      solutions += 1;
      countsByMines[mines] += 1;
      for (let i = 0; i < cells.length; i++) {
        if (assignment[i] === 1) mineCountsByMines[i][mines] += 1;
      }
      return;
    }
    const cell = order[position];
    assignment[cell] = 0;
    if (feasible(cell)) dfs(position + 1, mines);
    assignment[cell] = 1;
    if (feasible(cell)) dfs(position + 1, mines + 1);
    assignment[cell] = -1;
  };

  dfs(0, 0);
  if (aborted || solutions === 0) return null;

  return { cells, countsByMines, mineCountsByMines };
};

/**
 * Boolean convolution truncated at `limit`: reachable sums when combining two groups.
 */
const convolve = (a: boolean[], b: boolean[], limit: number): boolean[] => {
  const out = new Array<boolean>(limit).fill(false);
  for (let i = 0; i < a.length && i < limit; i++) {
    if (!a[i]) continue;
    for (let j = 0; j < b.length && i + j < limit; j++) {
      if (b[j]) out[i + j] = true;
    }
  }
  return out;
};

/**
 * For components too large to enumerate, enumerate small local windows instead.
 * Every window drops the rest of the board, which only enlarges the solution space:
 * a cell that is forced inside a window is therefore forced on the real board.
 * Each window grows from a seed constraint through shared cells while it fits.
 */
const analyzeWindows = (componentConstraints: number[], constraints: Constraint[], result: FrontierAnalysis) => {
  const cellToConstraints = new Map<number, number[]>();
  for (let i = 0; i < componentConstraints.length; i++) {
    const constraintIndex = componentConstraints[i];
    const cells = constraints[constraintIndex].cells;
    for (let j = 0; j < cells.length; j++) {
      const list = cellToConstraints.get(cells[j]);
      if (list) list.push(constraintIndex);
      else cellToConstraints.set(cells[j], [constraintIndex]);
    }
  }

  const seen = new Set<string>();

  for (let s = 0; s < componentConstraints.length; s++) {
    const seed = componentConstraints[s];
    const windowConstraints: number[] = [seed];
    const keyParts: number[] = [seed];
    const cellSet = new Set<number>(constraints[seed].cells);
    const included = new Set<number>([seed]);
    const queue: number[] = [];

    for (let i = 0; i < constraints[seed].cells.length; i++) {
      const linked = cellToConstraints.get(constraints[seed].cells[i]) as number[];
      for (let j = 0; j < linked.length; j++) if (linked[j] !== seed) queue.push(linked[j]);
    }

    while (queue.length > 0) {
      const constraintIndex = queue.shift() as number;
      if (included.has(constraintIndex)) continue;

      const cells = constraints[constraintIndex].cells;
      let newCells = 0;
      for (let i = 0; i < cells.length; i++) if (!cellSet.has(cells[i])) newCells += 1;

      included.add(constraintIndex);
      if (cellSet.size + newCells > WINDOW_CELL_LIMIT) continue;

      windowConstraints.push(constraintIndex);
      keyParts.push(constraintIndex);
      for (let i = 0; i < cells.length; i++) cellSet.add(cells[i]);

      for (let i = 0; i < cells.length; i++) {
        const linked = cellToConstraints.get(cells[i]) as number[];
        for (let j = 0; j < linked.length; j++) if (!included.has(linked[j])) queue.push(linked[j]);
      }
    }

    keyParts.sort((a, b) => a - b);
    const key = keyParts.join(',');
    if (seen.has(key)) continue;
    seen.add(key);

    const cells = Array.from(cellSet).sort((a, b) => a - b);
    const window = analyzeComponent(windowConstraints, constraints, cells);
    if (window === null) continue;

    let total = 0;
    for (let m = 0; m < window.countsByMines.length; m++) total += window.countsByMines[m];
    if (total === 0) continue;

    for (let i = 0; i < cells.length; i++) {
      let mines = 0;
      for (let m = 0; m < window.countsByMines.length; m++) mines += window.mineCountsByMines[i][m];
      if (mines === total) result.certainMines.push(cells[i]);
      else if (mines === 0) result.certainSafe.push(cells[i]);
    }

    if (result.certainMines.length > 0 || result.certainSafe.length > 0) return;
  }
};

/**
 * Split the frontier into connected components, enumerate each one, then combine them
 * with the global remaining-mine count. Components that are too large or aborted are
 * treated as unconstrained cells, which only weakens (never invalidates) conclusions.
 */
const analyzeFrontier = (constraints: Constraint[], closed: number[], remainingMines: number): FrontierAnalysis => {
  const result: FrontierAnalysis = { certainMines: [], certainSafe: [], probabilities: new Map() };
  if (constraints.length === 0) return result;

  // Cell -> constraints that mention it
  const cellConstraints = new Map<number, number[]>();
  for (let i = 0; i < constraints.length; i++) {
    const cells = constraints[i].cells;
    for (let j = 0; j < cells.length; j++) {
      const list = cellConstraints.get(cells[j]);
      if (list) list.push(i);
      else cellConstraints.set(cells[j], [i]);
    }
  }

  const visited: boolean[] = new Array(constraints.length).fill(false);
  const components: ComponentResult[] = [];
  const analyzedCells = new Set<number>();

  for (let start = 0; start < constraints.length; start++) {
    if (visited[start]) continue;

    const componentConstraints: number[] = [];
    const stack = [start];
    visited[start] = true;
    const cellSet = new Set<number>();

    while (stack.length > 0) {
      const constraintIndex = stack.pop() as number;
      componentConstraints.push(constraintIndex);
      const cells = constraints[constraintIndex].cells;
      for (let i = 0; i < cells.length; i++) {
        if (cellSet.has(cells[i])) continue;
        cellSet.add(cells[i]);
        const linked = cellConstraints.get(cells[i]) as number[];
        for (let j = 0; j < linked.length; j++) {
          if (!visited[linked[j]]) {
            visited[linked[j]] = true;
            stack.push(linked[j]);
          }
        }
      }
    }

    if (cellSet.size > MAX_COMPONENT_CELLS) {
      analyzeWindows(componentConstraints, constraints, result);
      continue;
    }

    const cells = Array.from(cellSet).sort((a, b) => a - b);
    const component = analyzeComponent(componentConstraints, constraints, cells);
    if (component === null) {
      analyzeWindows(componentConstraints, constraints, result);
      continue;
    }

    components.push(component);
    for (let i = 0; i < cells.length; i++) {
      analyzedCells.add(cells[i]);
      let mines = 0;
      let total = 0;
      for (let m = 0; m < component.countsByMines.length; m++) {
        mines += component.mineCountsByMines[i][m];
        total += component.countsByMines[m];
      }
      if (total > 0) result.probabilities.set(cells[i], mines / total);
    }
  }

  if (components.length === 0) return result;

  const freeCells: number[] = [];
  for (let i = 0; i < closed.length; i++) {
    if (!analyzedCells.has(closed[i])) freeCells.push(closed[i]);
  }
  const freeCount = freeCells.length;

  const limit = Math.max(0, remainingMines) + 1;

  // Possible mine totals per component
  const possibleByComponent: boolean[][] = components.map((component) => {
    const size = Math.min(limit, component.countsByMines.length);
    const possible = new Array<boolean>(size).fill(false);
    for (let m = 0; m < size; m++) possible[m] = component.countsByMines[m] > 0;
    return possible;
  });

  const prefix: boolean[][] = new Array(components.length + 1);
  prefix[0] = new Array<boolean>(limit).fill(false);
  prefix[0][0] = true;
  for (let k = 0; k < components.length; k++) {
    prefix[k + 1] = convolve(prefix[k], possibleByComponent[k], limit);
  }

  const suffix: boolean[][] = new Array(components.length + 1);
  suffix[components.length] = new Array<boolean>(limit).fill(false);
  suffix[components.length][0] = true;
  for (let k = components.length - 1; k >= 0; k--) {
    suffix[k] = convolve(possibleByComponent[k], suffix[k + 1], limit);
  }

  // Is the global mine count reachable at all?
  let reachable = false;
  for (let t = 0; t < limit; t++) {
    if (!prefix[components.length][t]) continue;
    const free = remainingMines - t;
    if (free >= 0 && free <= freeCount) {
      reachable = true;
      break;
    }
  }

  if (!reachable) {
    // Flags are inconsistent with the constraints; fall back to local conclusions only.
    for (let k = 0; k < components.length; k++) {
      const component = components[k];
      let total = 0;
      for (let m = 0; m < component.countsByMines.length; m++) total += component.countsByMines[m];
      for (let i = 0; i < component.cells.length; i++) {
        let mines = 0;
        for (let m = 0; m < component.countsByMines.length; m++) mines += component.mineCountsByMines[i][m];
        if (mines === total) result.certainMines.push(component.cells[i]);
        else if (mines === 0) result.certainSafe.push(component.cells[i]);
      }
    }
    return result;
  }

  // Cells whose value is the same in every globally feasible layout
  for (let k = 0; k < components.length; k++) {
    const others = convolve(prefix[k], suffix[k + 1], limit);
    const component = components[k];

    const feasibleMines = new Array<boolean>(component.countsByMines.length).fill(false);
    for (let m = 0; m < component.countsByMines.length; m++) {
      if (component.countsByMines[m] === 0) continue;
      for (let t = 0; t < limit; t++) {
        if (!others[t]) continue;
        const free = remainingMines - m - t;
        if (free >= 0 && free <= freeCount) {
          feasibleMines[m] = true;
          break;
        }
      }
    }

    for (let i = 0; i < component.cells.length; i++) {
      let minePossible = false;
      let safePossible = false;
      for (let m = 0; m < feasibleMines.length; m++) {
        if (!feasibleMines[m]) continue;
        const mineCount = component.mineCountsByMines[i][m];
        if (mineCount > 0) minePossible = true;
        if (mineCount < component.countsByMines[m]) safePossible = true;
      }
      if (!minePossible) result.certainSafe.push(component.cells[i]);
      else if (!safePossible) result.certainMines.push(component.cells[i]);
    }
  }

  // Unanalysed covered cells: certain only when every feasible layout forces the same
  if (freeCount > 0) {
    let minFree = Infinity;
    let maxFree = -Infinity;
    for (let t = 0; t < limit; t++) {
      if (!prefix[components.length][t]) continue;
      const free = remainingMines - t;
      if (free < 0 || free > freeCount) continue;
      if (free < minFree) minFree = free;
      if (free > maxFree) maxFree = free;
    }
    if (maxFree === 0) result.certainSafe.push(...freeCells);
    else if (minFree === freeCount) result.certainMines.push(...freeCells);
  }

  return result;
};

/**
 * Find the next move.
 * Purely logical: certain moves never look at `is_mine`, so they are always correct
 * under the current flags. When several moves are available, the closest one to
 * `focus` (the area currently being worked on) wins, so the sweep expands locally
 * like a human instead of hopping around the board.
 */
export function findNextMove(
  items: readonly MineItem[],
  totalMines: number,
  allowGuess: boolean,
  focus: number | null = null
): SweepMove | null {
  const constraints = buildConstraints(items);

  let bestMove: SweepMove | null = null;
  let bestDistance = Infinity;

  // Basic rule: all cells safe, or all cells mines.
  // When the flags already match the number, a human double-clicks that number
  // instead of opening its neighbours one by one.
  for (let i = 0; i < constraints.length; i++) {
    const constraint = constraints[i];
    let candidate: SweepMove | null = null;
    if (constraint.mines === 0) {
      candidate = { type: 'chord', indexes: [constraint.origin], from: constraint.origin };
    } else if (constraint.mines === constraint.cells.length) {
      candidate = { type: 'flag', indexes: constraint.cells, from: constraint.origin };
    }
    if (candidate === null) continue;

    const distance = distanceTo(candidate.indexes, focus);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestMove = candidate;
    }
  }

  // Subset rule: A ⊆ B implies B \ A contains (minesB - minesA) mines
  for (let a = 0; a < constraints.length; a++) {
    for (let b = a + 1; b < constraints.length; b++) {
      const candidates: Array<SweepMove | null> = [
        subtract(constraints[a], constraints[b]),
        subtract(constraints[b], constraints[a]),
      ];
      for (let c = 0; c < candidates.length; c++) {
        const candidate = candidates[c];
        if (candidate === null) continue;
        const distance = distanceTo(candidate.indexes, focus);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestMove = candidate;
        }
      }
    }
  }

  // Global rule: remaining mines versus remaining covered cells
  const closed: number[] = [];
  let flags = 0;
  for (let i = 0; i < items.length; i++) {
    if (items[i].status === MineItemStatus.close) closed.push(i);
    else if (items[i].status === MineItemStatus.flag) flags += 1;
  }

  if (closed.length === 0) return bestMove;

  const remainingMines = totalMines - flags;
  if (remainingMines === 0 || remainingMines === closed.length) {
    // Start from the part of the board being worked on
    const ordered = closed.slice().sort((a, b) => distanceTo([a], focus) - distanceTo([b], focus));
    const candidate: SweepMove = { type: remainingMines === 0 ? 'open' : 'flag', indexes: ordered };
    const distance = distanceTo(ordered, focus);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestMove = candidate;
    }
  }

  // Cheap layers compete on distance; the expensive enumeration only runs when none applied.
  if (bestMove !== null) return bestMove;

  // Exact enumeration of the frontier, combined with the global mine count:
  // catches deductions the subset rule misses, including cases that only work
  // out when the remaining mines are distributed across components.
  const analysis = analyzeFrontier(constraints, closed, remainingMines);

  let nearest: number | null = null;
  let nearestDistance = Infinity;
  for (let i = 0; i < analysis.certainMines.length; i++) {
    const distance = distanceTo([analysis.certainMines[i]], focus);
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearest = analysis.certainMines[i];
    }
  }
  if (nearest !== null) return { type: 'flag', indexes: [nearest] };

  nearest = null;
  nearestDistance = Infinity;
  for (let i = 0; i < analysis.certainSafe.length; i++) {
    const distance = distanceTo([analysis.certainSafe[i]], focus);
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearest = analysis.certainSafe[i];
    }
  }
  if (nearest !== null) return { type: 'open', indexes: [nearest] };

  // Nothing certain: guess instead of stalling, when allowed
  if (!allowGuess) return null;
  return guessMove(items, closed, remainingMines, constraints, analysis.probabilities, focus);
}
