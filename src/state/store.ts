import { Action, configureStore } from '@reduxjs/toolkit';
import app from '../App/App.slice';
import mineSweeper, { MINE_SWEEPER_SETTINGS_KEY } from '../pages/MineSweeper/MineSweeper.slice';

const middlewareConfiguration = { serializableCheck: false };

export const store = configureStore({
  reducer: { app, mineSweeper },
  devTools: {
    name: 'Ganfan Games',
  },
  middleware: (getDefaultMiddleware) => getDefaultMiddleware(middlewareConfiguration),
});
export type State = ReturnType<typeof store.getState>;

// Persist the minesweeper settings so they survive a page refresh.
let savedMineSweeperSettings = JSON.stringify({
  autoGuess: store.getState().mineSweeper.autoGuess,
  autoSweepDelay: store.getState().mineSweeper.autoSweepDelay,
  simulateMouse: store.getState().mineSweeper.simulateMouse,
});

store.subscribe(() => {
  const { autoGuess, autoSweepDelay, simulateMouse } = store.getState().mineSweeper;
  const serialized = JSON.stringify({ autoGuess, autoSweepDelay, simulateMouse });
  if (serialized === savedMineSweeperSettings) return;
  savedMineSweeperSettings = serialized;
  try {
    window.localStorage.setItem(MINE_SWEEPER_SETTINGS_KEY, serialized);
  } catch {
    // Ignore unavailable storage
  }
});

export function dispatchOnCall(action: Action) {
  return () => store.dispatch(action);
}
