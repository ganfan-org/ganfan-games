import { createSlice, PayloadAction, ThunkAction, AnyAction } from '@reduxjs/toolkit';
import { MineItem, MineSweeperStatus, MineItemStatus, ClickButtonType } from '../../types/mine-sweeper';
import { shuffle } from 'lodash';
import { store } from '../../state/store';
import { BOARD, CELL_COUNT, NEIGHBORS, findNextMove } from './MineSweeper.solver';

export { BOARD };

// Selectable auto-sweep step delays, in milliseconds.
export const AUTO_SWEEP_DELAY_OPTIONS = [50, 100, 150, 200] as const;
export const DEFAULT_AUTO_SWEEP_DELAY = 100;

export const MINE_SWEEPER_SETTINGS_KEY = 'ganfan-games:minesweeper:settings';

export interface MineSweeperSettings {
  autoGuess: boolean;
  autoSweepDelay: number;
  // Animate a cursor and apply one click per step instead of batches
  simulateMouse: boolean;
}

const DEFAULT_SETTINGS: MineSweeperSettings = {
  autoGuess: false,
  autoSweepDelay: DEFAULT_AUTO_SWEEP_DELAY,
  simulateMouse: true,
};

const readStoredSettings = (): MineSweeperSettings => {
  try {
    const raw = window.localStorage.getItem(MINE_SWEEPER_SETTINGS_KEY);
    if (raw === null) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<MineSweeperSettings>;
    const autoSweepDelay = parsed.autoSweepDelay;
    return {
      autoGuess: typeof parsed.autoGuess === 'boolean' ? parsed.autoGuess : DEFAULT_SETTINGS.autoGuess,
      autoSweepDelay:
        typeof autoSweepDelay === 'number' && (AUTO_SWEEP_DELAY_OPTIONS as readonly number[]).includes(autoSweepDelay)
          ? autoSweepDelay
          : DEFAULT_SETTINGS.autoSweepDelay,
      simulateMouse: typeof parsed.simulateMouse === 'boolean' ? parsed.simulateMouse : DEFAULT_SETTINGS.simulateMouse,
    };
  } catch {
    // Storage may be unavailable or contain stale data
    return DEFAULT_SETTINGS;
  }
};

// Settings are read once at module load and restored after a page refresh.
const storedSettings = readStoredSettings();

export interface MineSweeperGameState {
  gameStatus: MineSweeperStatus;
  mines_initial: MineItem[];
  mines_actual: MineItem[];
  start_time: Date | null;
  // Incremented whenever an auto-sweep step makes progress; the thunk stops when it stays unchanged.
  autoSweepProgress: number;
  // Guess the safest cell when no certain move exists (otherwise stop and hint).
  autoGuess: boolean;
  // Delay between two auto-sweep steps, in milliseconds.
  autoSweepDelay: number;
  // Animate a cursor and apply exactly one click per step
  simulateMouse: boolean;
  // Cell the sweep is currently working around; keeps moves spatially local
  autoSweepFocus: number | null;
  // Simulated mouse cursor position and travel time, for human-like playback
  autoCursor: number | null;
  // True while the cursor is sitting on the reset button and about to start a game
  autoCursorReset: boolean;
  autoCursorTravel: number;
  // True when auto-sweep stopped because nothing could be deduced.
  autoSweepStuck: boolean;
}

const createInitialState: () => MineSweeperGameState = () => {
  let id = 0;
  const mines_initial: MineItem[] = [];
  for (let i = 0; i < CELL_COUNT; i++) {
    mines_initial[i] = {
      is_mine: id < BOARD.mines ? 1 : 0,
      index: id,
      id: id++,
      status: MineItemStatus.close,
      around_mine_count: 0,
    };
  }
  const mines_actual: MineItem[] = [...mines_initial];

  return {
    gameStatus: MineSweeperStatus.init,
    mines_initial,
    mines_actual,
    start_time: null,
    autoSweepProgress: 0,
    autoGuess: storedSettings.autoGuess,
    autoSweepDelay: storedSettings.autoSweepDelay,
    simulateMouse: storedSettings.simulateMouse,
    autoSweepFocus: null,
    autoCursor: null,
    autoCursorReset: false,
    autoCursorTravel: 0,
    autoSweepStuck: false,
  };
};

interface AroundItem {
  index: number;
  item: MineItem;
}

/**
 * Neighbors of a cell in row-major order, without the cell itself.
 */
const getAroundItems = (mineArr: MineItem[], index: number): AroundItem[] =>
  NEIGHBORS[index].map((neighborIndex) => ({ index: neighborIndex, item: mineArr[neighborIndex] }));

// Open surrounding area
const openAroundItems = (mineArr: MineItem[], index: number) => {
  if (mineArr[index].around_mine_count === 0) {
    getAroundItems(mineArr, index).forEach((item) => {
      if (item.item.status === MineItemStatus.close && item.item.is_mine === 0) {
        item.item.status = MineItemStatus.open;
        openAroundItems(mineArr, item.index);
      }
    });
  }
};

const slice = createSlice({
  name: 'mineSweeper',
  initialState: createInitialState(),
  reducers: {
    initGame: (state: MineSweeperGameState) => {
      const next = createInitialState();
      // Keep the user's settings across restarts
      next.autoGuess = state.autoGuess;
      next.autoSweepDelay = state.autoSweepDelay;
      next.simulateMouse = state.simulateMouse;
      // Keep the simulated cursor where it stopped
      next.autoCursor = state.autoCursor;
      next.autoCursorReset = state.autoCursorReset;
      next.autoCursorTravel = state.autoCursorTravel;
      return next;
    },
    setAutoGuess: (state: MineSweeperGameState, action: PayloadAction<boolean>) => {
      state.autoGuess = action.payload;
      if (action.payload) state.autoSweepStuck = false;
    },
    setSimulateMouse: (state: MineSweeperGameState, action: PayloadAction<boolean>) => {
      state.simulateMouse = action.payload;
    },
    setAutoSweepDelay: (state: MineSweeperGameState, action: PayloadAction<number>) => {
      state.autoSweepDelay = action.payload;
    },
    showAutoCursor: (state: MineSweeperGameState, action: PayloadAction<{ index: number; travel: number }>) => {
      state.autoCursor = action.payload.index;
      state.autoCursorReset = false;
      state.autoCursorTravel = action.payload.travel;
    },
    setAutoCursorReset: (state: MineSweeperGameState, action: PayloadAction<{ travel: number }>) => {
      state.autoCursorReset = true;
      state.autoCursorTravel = action.payload.travel;
    },
    gameSuccess: (state: MineSweeperGameState) => {
      state.gameStatus = MineSweeperStatus.success;
    },
    gameFail: (state: MineSweeperGameState) => {
      state.gameStatus = MineSweeperStatus.fail;
    },
    startGame: (state: MineSweeperGameState, action: PayloadAction<{ clickIndex: number }>) => {
      const clickIndex = action.payload.clickIndex;
      // Shuffle
      const len = state.mines_actual.length;
      state.mines_actual = shuffle(state.mines_actual);

      // First click and its neighbors must be safe: swap every mine inside that area
      // with a non-mine cell outside it, scanning the whole board as a fallback.
      const safeIndexes = [...NEIGHBORS[clickIndex], clickIndex];
      const safeIndexSet = new Set(safeIndexes);
      safeIndexes.forEach((mineIndex) => {
        if (state.mines_actual[mineIndex].is_mine === 0) return;

        let swapIndex = -1;
        for (let i = 0; i < len; i++) {
          if (!safeIndexSet.has(i) && state.mines_actual[i].is_mine === 0) {
            swapIndex = i;
            break;
          }
        }
        if (swapIndex === -1) return;

        [state.mines_actual[swapIndex], state.mines_actual[mineIndex]] = [
          state.mines_actual[mineIndex],
          state.mines_actual[swapIndex],
        ];
      });

      // Recompute the surrounding mine count for every cell
      for (let i = 0; i < len; i++) {
        const item = state.mines_actual[i];
        item.index = i;
        const neighbors = NEIGHBORS[i];
        item.around_mine_count = neighbors.filter((neighbor) => state.mines_actual[neighbor].is_mine === 1).length;
      }
      state.gameStatus = MineSweeperStatus.doing;
      state.start_time = new Date();
      state.autoSweepStuck = false;
      state.autoSweepFocus = clickIndex;

      slice.caseReducers.clickLeft(state, action);
    },
    clickLeft: (state: MineSweeperGameState, action: PayloadAction<{ clickIndex: number }>) => {
      const clickIndex = action.payload.clickIndex;
      const clickItem = state.mines_actual[clickIndex];
      if (clickItem.status !== MineItemStatus.close) {
        // Skip when already open or flagged
        return;
      }
      if (clickItem.is_mine === 1) {
        clickItem.isTippingPoint = true;
        slice.caseReducers.gameFail(state);
        // Stop here: opening a mine must not reveal its neighbors.
        return;
      }
      // Left click
      clickItem.status = MineItemStatus.open;
      openAroundItems(state.mines_actual, clickIndex);

      // After each click check whether every non-mine cell is open
      const allOpen = state.mines_actual.every((item) => {
        if (item.is_mine === 0 && item.status === MineItemStatus.open) return true;
        if (item.is_mine === 1 && item.status !== MineItemStatus.open) return true;
      });
      if (allOpen) {
        slice.caseReducers.gameSuccess(state);
      }
    },
    // Open multiple cells
    openMulti: (state: MineSweeperGameState, action: PayloadAction<{ clickIndexes: Array<number> }>) => {
      const clickIndexes = action.payload.clickIndexes;
      for (let i = 0; i < clickIndexes.length; i++) {
        const clickIndex = clickIndexes[i];

        const clickItem = state.mines_actual[clickIndex];

        // Skip when already open or flagged
        if (clickItem.status !== MineItemStatus.close) continue;

        if (clickItem.is_mine === 1) {
          clickItem.isTippingPoint = true;
          slice.caseReducers.gameFail(state);
          return;
        }

        // Left click
        clickItem.status = MineItemStatus.open;
        openAroundItems(state.mines_actual, clickIndex);
      }

      // After each click check whether every non-mine cell is open
      const allOpen = state.mines_actual.every((item) => {
        if (item.is_mine === 0 && item.status === MineItemStatus.open) return true;
        if (item.is_mine === 1 && item.status !== MineItemStatus.open) return true;
      });
      if (allOpen) {
        slice.caseReducers.gameSuccess(state);
      }
    },
    flagMulti: (state: MineSweeperGameState, action: PayloadAction<{ clickIndexes: Array<number> }>) => {
      const clickIndexes = action.payload.clickIndexes;
      for (let i = 0; i < clickIndexes.length; i++) {
        const clickIndex = clickIndexes[i];
        const clickItem = state.mines_actual[clickIndex];
        // Skip when already open or flagged
        if (clickItem.status !== MineItemStatus.close) continue;
        // Place flag
        clickItem.status = MineItemStatus.flag;
      }
    },
    clickRight: (state: MineSweeperGameState, action: PayloadAction<{ clickIndex: number }>) => {
      // Toggle flag on/off
      // console.log(action);
      const clickIndex = action.payload.clickIndex;
      const clickItem = state.mines_actual[clickIndex];

      if (clickItem.status === MineItemStatus.close) {
        clickItem.status = MineItemStatus.flag;
      } else if (clickItem.status === MineItemStatus.flag) {
        clickItem.status = MineItemStatus.close;
      } else if (clickItem.status === MineItemStatus.open) {
        // Right-click on an open cell behaves like a middle click
        slice.caseReducers.clickMiddle(state, action);
      }
    },
    clickMiddle: (state: MineSweeperGameState, action: PayloadAction<{ clickIndex: number }>) => {
      // Check whether surrounding flag count matches the cell number
      // If matched, open the unflagged neighbors
      const clickIndex = action.payload.clickIndex;
      const clickItem = state.mines_actual[clickIndex];
      if (clickItem.status !== MineItemStatus.open) return;
      if (clickItem.around_mine_count === 0) return;

      const aroundItems = getAroundItems(state.mines_actual, clickIndex);
      const flagCount = aroundItems.filter((item) => item.item.status === MineItemStatus.flag).length;
      if (flagCount !== clickItem.around_mine_count) {
        // TODO flash the cell to give the user a hint
        return;
      }
      // Open unflagged neighbors
      const aroundItemsClose = aroundItems.filter((item) => item.item.status === MineItemStatus.close);
      for (let i = 0; i < aroundItemsClose.length; i++) {
        // Stop as soon as the game is decided (a neighbor was a mine, or the board is cleared).
        if (state.gameStatus !== MineSweeperStatus.doing) break;
        slice.caseReducers.clickLeft(state, {
          type: 'mineSweeper/clickLeft',
          payload: { clickIndex: aroundItemsClose[i].index },
        });
      }
    },
    handleMouseEvent: (
      state: MineSweeperGameState,
      action: PayloadAction<{ clickIndex: number; button: ClickButtonType }>
    ) => {
      const gameStatus = state.gameStatus;
      const { button } = action.payload;

      if (gameStatus === MineSweeperStatus.fail || gameStatus === MineSweeperStatus.success) {
        return;
      }
      if (gameStatus === MineSweeperStatus.init) {
        if (button === 0) {
          // Left click starts the game
          slice.caseReducers.startGame(state, action);
        }
        // Other buttons are ignored
        return;
      }

      // A manual action invalidates the previous "stuck" hint
      state.autoSweepStuck = false;
      state.autoSweepFocus = action.payload.clickIndex;

      if (button === ClickButtonType.left) {
        slice.caseReducers.clickLeft(state, action);
      } else if (button === ClickButtonType.middle) {
        slice.caseReducers.clickMiddle(state, action);
      } else if (button === ClickButtonType.right) {
        slice.caseReducers.clickRight(state, action);
      }

      // Click
    },

    /**
     * Auto sweep, single step (pure reducer)
     * Asks the solver for the next certain move and applies it, so the reveal keeps
     * the pace of human play: one click / one flag group per step.
     * Pacing and scheduling live in the autoSweepMine / resumeAutoSweep thunks.
     */
    autoSweepStep: (state: MineSweeperGameState) => {
      // Bail out if the game has already ended
      if (state.gameStatus !== MineSweeperStatus.doing) return;

      const move = findNextMove(state.mines_actual, BOARD.mines, state.autoGuess, state.autoSweepFocus);
      if (move === null) {
        // Nothing certain (and guessing is off): stop and let the UI show the hint
        state.autoSweepStuck = true;
        return;
      }
      state.autoSweepStuck = false;

      // Continue from the clue that produced this move, so the sweep stays local.
      state.autoSweepFocus = move.from !== undefined ? move.from : move.indexes[0];

      // With mouse simulation on, never apply a batch: one click per step.
      const clickIndexes = state.simulateMouse ? [move.indexes[0]] : move.indexes;

      if (move.type === 'chord') {
        // Double-click a number whose flags are complete: opens the rest at once
        slice.caseReducers.clickMiddle(state, {
          type: 'mineSweeper/clickMiddle',
          payload: { clickIndex: move.indexes[0] },
        });
      } else if (move.type === 'flag') {
        slice.caseReducers.flagMulti(state, {
          type: 'mineSweeper/flagMulti',
          payload: { clickIndexes },
        });
      } else {
        slice.caseReducers.openMulti(state, {
          type: 'mineSweeper/openMulti',
          payload: { clickIndexes },
        });
      }

      state.autoSweepProgress += 1;
    },
  },
});

type RootState = ReturnType<typeof store.getState>;
type AppThunk = ThunkAction<void, RootState, unknown, AnyAction>;

// Timer and generation of the auto-sweep loop.
// Resetting or restarting bumps the generation, so an in-flight timer chain cannot touch a new game.
let autoSweepTimer: ReturnType<typeof setTimeout> | null = null;
let autoSweepGeneration = 0;

const clearAutoSweepTimer = () => {
  if (autoSweepTimer !== null) {
    clearTimeout(autoSweepTimer);
    autoSweepTimer = null;
  }
};

/**
 * Time the simulated cursor needs to move from one cell to another, in milliseconds.
 */
const cursorTravelTime = (from: number | null, to: number): number => {
  if (from === null) return 0;
  const distance = Math.max(
    Math.abs(Math.floor(from / BOARD.cols) - Math.floor(to / BOARD.cols)),
    Math.abs((from % BOARD.cols) - (to % BOARD.cols))
  );
  return Math.min(200, 40 + distance * 12);
};

/**
 * One sweep step: preview the move, let the fake cursor travel there, then apply it.
 * Without mouse simulation the step is applied immediately.
 */
const scheduleAutoSweep = (generation: number) => {
  autoSweepTimer = setTimeout(() => {
    autoSweepTimer = null;
    if (generation !== autoSweepGeneration) return;

    const before = store.getState().mineSweeper;
    if (before.gameStatus !== MineSweeperStatus.doing) return;

    const move = findNextMove(before.mines_actual, BOARD.mines, before.autoGuess, before.autoSweepFocus);
    if (move === null) {
      // Let the reducer record the stuck state, then stop
      store.dispatch(autoSweepStep());
      return;
    }

    const applyStep = () => {
      autoSweepTimer = null;
      if (generation !== autoSweepGeneration) return;

      const current = store.getState().mineSweeper;
      if (current.gameStatus !== MineSweeperStatus.doing) return;

      store.dispatch(autoSweepStep());

      const after = store.getState().mineSweeper;
      if (after.gameStatus !== MineSweeperStatus.doing) return;
      // No progress means the solver is stuck; stop the loop.
      if (after.autoSweepProgress === current.autoSweepProgress) return;

      scheduleAutoSweep(generation);
    };

    if (!before.simulateMouse) {
      applyStep();
      return;
    }

    const target = move.indexes[0];
    const travel = cursorTravelTime(before.autoCursor, target);
    store.dispatch(showAutoCursor({ index: target, travel }));
    autoSweepTimer = setTimeout(applyStep, travel);
  }, store.getState().mineSweeper.autoSweepDelay);
};

export const cancelAutoSweep = (): AppThunk => () => {
  autoSweepGeneration += 1;
  clearAutoSweepTimer();
};

export const resetGame = (): AppThunk => (dispatch) => {
  dispatch(cancelAutoSweep());
  dispatch(initGame());
};

/**
 * Pause after resetting, so the fresh board is visible before the opening click.
 */
const OPENING_DELAY = 400;
const RESET_CLICK_TRAVEL = 220;
const OPENING_TRAVEL = 260;

/**
 * Auto sweep: click the reset button like a human, then open a random cell and sweep.
 */
export const autoSweepMine = (): AppThunk => (dispatch) => {
  dispatch(cancelAutoSweep());
  const generation = autoSweepGeneration;

  // 1) Move the cursor to the smiley and click it to start a fresh game
  dispatch(setAutoCursorReset({ travel: RESET_CLICK_TRAVEL }));

  autoSweepTimer = setTimeout(() => {
    autoSweepTimer = null;
    if (generation !== autoSweepGeneration) return;

    dispatch(initGame());

    autoSweepTimer = setTimeout(() => {
      autoSweepTimer = null;
      if (generation !== autoSweepGeneration) return;
      // The user started the game manually in the meantime
      if (store.getState().mineSweeper.gameStatus !== MineSweeperStatus.init) return;

      // 2) Move to a random cell and click it
      const clickIndex = Math.floor(Math.random() * CELL_COUNT);
      dispatch(showAutoCursor({ index: clickIndex, travel: OPENING_TRAVEL }));

      autoSweepTimer = setTimeout(() => {
        autoSweepTimer = null;
        if (generation !== autoSweepGeneration) return;
        if (store.getState().mineSweeper.gameStatus !== MineSweeperStatus.init) return;

        dispatch(handleMouseEvent({ clickIndex, button: ClickButtonType.left }));
        scheduleAutoSweep(generation);
      }, OPENING_TRAVEL);
    }, OPENING_DELAY);
  }, RESET_CLICK_TRAVEL);
};

/**
 * Resume a paused or stuck auto sweep from the current board
 */
export const resumeAutoSweep = (): AppThunk => (dispatch) => {
  dispatch(cancelAutoSweep());
  const generation = autoSweepGeneration;
  scheduleAutoSweep(generation);
};

export const {
  initGame,
  handleMouseEvent,
  autoSweepStep,
  setAutoGuess,
  setAutoSweepDelay,
  setSimulateMouse,
  showAutoCursor,
  setAutoCursorReset,
} = slice.actions;

export default slice.reducer;
