import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { chunk } from 'lodash';
import { dispatchOnCall, store } from '../../state/store';
import { useStoreWithInitializer } from '../../state/storeHooks';
import { MineItemStatus, MineSweeperStatus } from '../../types/mine-sweeper';
import {
  initGame,
  autoSweepMine,
  resumeAutoSweep,
  resetGame,
  cancelAutoSweep,
  setAutoGuess,
  setAutoSweepDelay,
  setSimulateMouse,
  AUTO_SWEEP_DELAY_OPTIONS,
  BOARD,
} from './MineSweeper.slice';
import { MineItemComponent } from './MineItem';
import './mine-sweeper.less';
import { Button, Select, Switch, message } from 'antd';
import { AppShell } from '../../components/AppShell/AppShell';

// Matches the cell size defined in mine-sweeper.less
const CELL_SIZE = 30;

export function MineSweeperGame() {
  const {
    gameStatus,
    start_time,
    mines_actual,
    autoGuess,
    autoSweepDelay,
    simulateMouse,
    autoSweepStuck,
    autoCursor,
    autoCursorReset,
    autoCursorTravel,
  } = useStoreWithInitializer(({ mineSweeper }) => mineSweeper, dispatchOnCall(initGame()));

  // Derived view of the board; recomputed only when a cell actually changes.
  const mines_matrix = useMemo(() => chunk(mines_actual, BOARD.cols), [mines_actual]);

  const gameRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const startButtonRef = useRef<HTMLButtonElement>(null);
  const [cursorPosition, setCursorPosition] = useState<{ left: number; top: number } | null>(null);

  // The cursor stays parked where it stopped, even after the game ends
  const showCursor = simulateMouse && (autoCursorReset || autoCursor !== null);

  // Keep the simulated cursor aligned with the board or the reset button
  useLayoutEffect(() => {
    if (!showCursor) {
      setCursorPosition(null);
      return;
    }

    const container = gameRef.current;
    if (!container) return;
    const containerRect = container.getBoundingClientRect();

    if (autoCursorReset || autoCursor === null) {
      const button = startButtonRef.current;
      if (!button) return;
      const rect = button.getBoundingClientRect();
      setCursorPosition({
        left: rect.left - containerRect.left + rect.width / 2,
        top: rect.top - containerRect.top + rect.height / 2,
      });
      return;
    }

    const board = boardRef.current;
    if (!board) return;
    const rect = board.getBoundingClientRect();
    setCursorPosition({
      left: rect.left - containerRect.left + (autoCursor % BOARD.cols) * CELL_SIZE + CELL_SIZE / 2,
      top: rect.top - containerRect.top + Math.floor(autoCursor / BOARD.cols) * CELL_SIZE + CELL_SIZE / 2,
    });
  }, [showCursor, autoCursorReset, autoCursor]);

  // Stop the auto-sweep loop when leaving the page.
  useEffect(() => {
    return () => {
      store.dispatch(cancelAutoSweep());
    };
  }, []);

  // Tell the user (via toast) when auto-sweep cannot deduce anything else.
  useEffect(() => {
    if (autoSweepStuck && gameStatus === MineSweeperStatus.doing) {
      message.warning('Stuck: no certain move. Open a cell manually, then resume.', 4);
    }
  }, [autoSweepStuck, gameStatus]);

  /**
   * Board: 99 mines on a 16-row × 30-column grid.
   * Game states: init → doing → success | fail.
   * Cell states: covered / open / flagged.
   * First click never lands on a mine.
   */

  let btnText = '😊';
  if (gameStatus === MineSweeperStatus.success) {
    btnText = '😁';
  } else if (gameStatus === MineSweeperStatus.fail) {
    btnText = '🙄';
  }

  let timeText = '';
  if (start_time !== null) {
    timeText = 'Time: ';
    timeText += Math.floor((new Date().getTime() - start_time.getTime()) / 1000);
  }

  let flagText = '';
  const flagCount = mines_actual.filter((item) => item.status === MineItemStatus.flag).length;
  flagText = `Flags/Mines: ${flagCount}/${BOARD.mines}`;

  return (
    <AppShell title='Minesweeper' wide>
      <div className='mine-sweeper-game' ref={gameRef}>
        <div className='mine-sweeper-scroll'>
          <div className='mine-sweeper-content'>
            <div className='mine-sweeper-controller-wrapper wrapper'>
              <div className='mine-sweeper-controller'>
                <div>{flagText}</div>
                <div className='start-btn'>
                  <button
                    type='button'
                    ref={startButtonRef}
                    onClick={() => {
                      store.dispatch(resetGame());
                    }}
                  >
                    <span>{btnText}</span>
                  </button>
                </div>
                <div>{timeText}</div>
              </div>
            </div>
            <div className='mine-sweeper-body-wrapper wrapper'>
              <div className='mine-sweeper-body' ref={boardRef}>
                {mines_matrix.map((row) => {
                  return (
                    <div key={row[0].id} className='row' style={{ display: 'flex' }}>
                      {row.map((item) => {
                        return <MineItemComponent key={item.id} mine={item} />;
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
        <div className='mine-sweeper-actions'>
          <Button
            onClick={() => {
              if (gameStatus === MineSweeperStatus.doing) {
                store.dispatch(resumeAutoSweep());
              } else {
                store.dispatch(autoSweepMine());
              }
            }}
          >
            {gameStatus === MineSweeperStatus.doing ? 'Resume' : 'Start'} auto-sweep
          </Button>
        </div>
        <div className='mine-sweeper-panels'>
          <section className='mine-sweeper-panel'>
            <h2 className='mine-sweeper-panel-title'>How to play</h2>
            <ul className='mine-sweeper-rules'>
              <li>Left click opens a cell; right click places or removes a flag.</li>
              <li>
                Right-clicking an open number (or middle click) opens its neighbors when the flags match the number.
              </li>
              <li>Numbers show how many mines touch that cell.</li>
              <li>The first click and the eight cells around it are always safe.</li>
              <li>
                Auto-sweep plays by deduction; when it gets stuck it stops with a hint, or guesses the safest cell if
                enabled below.
              </li>
            </ul>
          </section>
          <section className='mine-sweeper-panel'>
            <h2 className='mine-sweeper-panel-title'>Settings</h2>
            <div className='mine-sweeper-setting'>
              <span>Simulate mouse</span>
              <Switch
                size='small'
                checked={simulateMouse}
                onChange={(checked: boolean) => store.dispatch(setSimulateMouse(checked))}
              />
            </div>
            <div className='mine-sweeper-setting'>
              <span>Auto-sweep delay</span>
              <Select
                size='small'
                value={autoSweepDelay}
                onChange={(value: number) => store.dispatch(setAutoSweepDelay(value))}
                options={AUTO_SWEEP_DELAY_OPTIONS.map((value) => ({ value, label: `${value} ms` }))}
                style={{ width: 96 }}
              />
            </div>
            <div className='mine-sweeper-setting'>
              <span>Guess when stuck</span>
              <Switch
                size='small'
                checked={autoGuess}
                onChange={(checked: boolean) => store.dispatch(setAutoGuess(checked))}
              />
            </div>
          </section>
        </div>
        {showCursor && cursorPosition !== null ? (
          <div
            className='mine-sweeper-cursor'
            style={{
              left: cursorPosition.left,
              top: cursorPosition.top,
              transitionDuration: `${autoCursorTravel}ms`,
            }}
          >
            <svg width='18' height='24' viewBox='0 0 18 24' aria-hidden='true'>
              <path
                d='M2 2 L2 18 L6.5 14 L9.5 21 L12.5 19.5 L9.5 13 L15 13 Z'
                fill='#ffffff'
                stroke='#2d3b36'
                strokeWidth='1.5'
                strokeLinejoin='round'
              />
            </svg>
          </div>
        ) : null}
      </div>
    </AppShell>
  );
}

export default MineSweeperGame;
