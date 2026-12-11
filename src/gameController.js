// gameController.js - Game flow and state management

import { getLevelConfig, LEVELS } from './levels.js';
import {
  showMenuPage,
  updateObjectiveCounters,
  updateMovesDisplay,
  updateScoreDisplay,
  updateLivesDisplay,
  updateTotalScoreDisplay,
  updateHighScoreDisplay,
  updateTimerDisplay
} from './ui.js';
import { getHighScore, getHighestLevel, loadGameProgress, saveGameProgress, saveLevelStart, canSave, saveTimerMode, isValidSaveExceptBoard, isValidBoardState } from './storage.js';
import {
  getSafeSymbol,
  hasPossibleMoves,
  generateGameBoard,
  setTileData
} from './board.js';
import { BOARD_SIZE, SYMBOLS, INITIAL_LIVES, TIMER_MODES } from './constants.js';
import { gameState, isObjectiveKey, setSelectedCell, resetGameState } from './gameState.js';
import { handleLevelLose } from './levelOutcomes.js';
import { setGameBoardRef, boardEventHandlers } from './boardEventHandlers.js';
import { startTimer, stopTimer, pauseTimerForModal } from './timer.js';
import { showKeepGoingModal } from './boardController.js';
import { wireUpCellEvents } from './events.js';
import { showElement, hideElement, announce } from './utils.js';
import { reportSaveFailureOnce, showNotice, clearProgressOrReport } from './saveFailureNotice.js';
import * as dom from './domElements.js';

/* -----------------------------------
   UI STATE
----------------------------------- */

// Hiding a screen drops focus on <body>, so move it onto the new screen.
// preventScroll keeps the page from jumping.
function focusOn(element) {
  if (element && !element.classList.contains('hidden')) {
    element.focus({ preventScroll: true });
  }
}

// Home: Continue if it is showing, otherwise the title.
function focusHomeScreen() {
  const continueShowing = dom.continueButton &&
    !dom.continueButton.classList.contains('hidden');
  focusOn(continueShowing ? dom.continueButton : dom.heading);
}

// Level: the level heading, once it holds the right level number.
function focusLevelScreen() {
  focusOn(dom.levelDisplay);
}

// moveFocus is false when the menu is only being refreshed (page load, or a
// change from another tab) and the player has not left anything behind.
export function showMenu({ moveFocus = true } = {}) {
  dom.container?.classList.remove('game-active');
  dom.heading?.classList.remove('sr-only');
  showMenuPage(
    dom.heading,
    dom.subtitle,
    dom.menu,
    dom.gameBoard,
    dom.movesDisplay,
    dom.scoreDisplay,
    dom.timerDisplay,
    dom.livesDisplay,
    dom.restartLevelModal
  );
  
  // Close any dialog left open so a hidden level cannot start behind the menu.
  hideElement(dom.nextLevelModal);
  hideElement(dom.gameOverModal);
  hideElement(dom.congratsModal);
  hideElement(dom.confirmHomeModal);
  hideElement(dom.otherTabModal);

  // Show high score and highest level on menu
  const highScore = getHighScore();
  const highestLevel = getHighestLevel();
  updateHighScoreDisplay(dom.highScoreDisplay, highScore);
  
  if (dom.highestLevelDisplay) {
    dom.highestLevelDisplay.textContent = `Highest Level: ${highestLevel}`;
    showElement(dom.highestLevelDisplay);
  }
  
  // Show/hide continue button, restart button, and play button based on saved progress
  const savedProgress = loadGameProgress();
  if (dom.continueDetail) {
    if (isValidSaveExceptBoard(savedProgress)) {
      const livesLabel = savedProgress.lives === 1 ? 'life' : 'lives';
      dom.continueDetail.textContent =
        `Level ${savedProgress.level} · ${savedProgress.lives} ${livesLabel}`;
    } else {
      dom.continueDetail.textContent = '';
    }
  }
  if (savedProgress) {
    // If there's saved progress, show Continue and Restart, hide Play
    if (dom.continueButton) {
      showElement(dom.continueButton);
    }
    if (dom.restartGameBtn) {
      showElement(dom.restartGameBtn);
    }
    if (dom.playButton) {
      hideElement(dom.playButton);
    }
  } else {
    // If no saved progress, show Play and hide Continue and Restart
    if (dom.continueButton) {
      hideElement(dom.continueButton);
    }
    if (dom.restartGameBtn) {
      hideElement(dom.restartGameBtn);
    }
    if (dom.playButton) {
      showElement(dom.playButton);
    }
  }
  
  // Warn if the browser is blocking storage
  if (dom.storageNotice) {
    if (canSave()) {
      hideElement(dom.storageNotice);
    } else {
      showElement(dom.storageNotice);
    }
  }

  // Hide home button on menu
  hideElement(dom.homeBtn);

  // Reveal the menu once scores and save-dependent buttons are in their final state
  document.querySelector('.home-bottom')?.classList.remove('menu-loading');

  if (moveFocus) focusHomeScreen();
}

export function showGameUI() {
  dom.container?.classList.add('game-active');
  dom.heading?.classList.add('sr-only');
  hideElement(dom.subtitle);
  hideElement(dom.menu);
  hideElement(dom.highScoreDisplay);
  hideElement(dom.highestLevelDisplay);

  // Always show both the container and the board
  dom.gameBoardContainer.classList.remove('hidden');
  dom.gameBoard.classList.remove('hidden');
  showElement(dom.scoreMovesWrapper);
  showElement(dom.levelDisplay);
  showElement(dom.movesDisplay);
  showElement(dom.scoreDisplay);
  if (gameState.timerMode === 'off') {
    hideElement(dom.timerDisplay);
  } else {
    showElement(dom.timerDisplay);
  }
  showElement(dom.livesDisplay);
  showElement(dom.objectiveCounters);
  showElement(dom.totalScoreDisplay);
  showElement(dom.homeBtn);

  hideElement(dom.restartLevelModal);
}

export function showGameOver() {
  showElement(dom.gameOverModal);
}

export function hideGameOver() {
  hideElement(dom.gameOverModal);
}

export function goHome() {
  // Auto-save progress before going home
  autoSaveProgress();

  gameState.timerActive = false;
  stopTimer(gameState);

  // Return to menu
  showMenu();
}

/* -----------------------------------
   CHANGES FROM ANOTHER TAB
----------------------------------- */

let timerWasActive = false;

const OTHER_TAB_SAVED_MESSAGE =
  'Your game was saved in another tab. Which game do you want to keep?';
const OTHER_TAB_ENDED_MESSAGE =
  'Your game in another tab has ended. Keep playing this one?';

// The same modal element is reused for every change, so reset its wording and
// the choices that make sense for the current save state each time.
function setOtherTabModalState(hasSavedGame) {
  const message = hasSavedGame ? OTHER_TAB_SAVED_MESSAGE : OTHER_TAB_ENDED_MESSAGE;

  if (dom.otherTabMessage) dom.otherTabMessage.textContent = message;
  if (dom.otherTabUseThisBtn) {
    dom.otherTabUseThisBtn.textContent = hasSavedGame ? 'Keep this game' : 'Keep playing';
  }

  if (hasSavedGame) {
    // The other tab still has a game to go back to.
    showElement(dom.otherTabGoHomeBtn);
  } else {
    // There is nothing saved to go back to.
    hideElement(dom.otherTabGoHomeBtn);
  }

  return message;
}

// Called when another tab changes the saved game (the 'storage' event only
// fires in the other tabs, never in the tab that saved).
export function handleSavedGameChangedElsewhere() {
  const inLevel = dom.gameBoardContainer &&
    !dom.gameBoardContainer.classList.contains('hidden');

  if (!inLevel) {
    // Home screen: refresh Continue, Play, Best Score and Highest Level
    showMenu({ moveFocus: false });
    return;
  }

  if (dom.otherTabModal && !dom.otherTabModal.classList.contains('hidden')) {
    // The modal is already open (the timer is already paused), so keep
    // timerWasActive as it is and only refresh the wording and choices: the
    // other tab may have deleted the save it made a moment ago.
    const previousMessage = dom.otherTabMessage?.textContent;
    const message = setOtherTabModalState(Boolean(loadGameProgress()));
    if (document.activeElement === dom.otherTabGoHomeBtn && dom.otherTabGoHomeBtn.classList.contains('hidden')) {
      dom.otherTabUseThisBtn?.focus();
    }
    // Only announce a real change, so repeated saves don't re-read the same text.
    if (message !== previousMessage) announce(message);
    return;
  }

  // The timer may be paused by an open window (pauseTimerForModal() sets
  // timerActive to false while the level is still in play). Treat the timer
  // as running while a window holds the pause, so "Keep this game" restores
  // the countdown once the last window has closed.
  timerWasActive = gameState.timerActive || gameState.timerPaused || gameState.modalTimerPaused;
  gameState.timerActive = false;
  stopTimer(gameState);

  // The other tab may have saved, or it may have deleted the save (game over,
  // last level won, start again, localStorage.clear()). A storage event can't
  // tell these apart (key is null after clear()), so read the save itself.
  const message = setOtherTabModalState(Boolean(loadGameProgress()));

  showElement(dom.otherTabModal);
  dom.otherTabUseThisBtn?.focus();
  announce(message);
}

export function useThisTab() {
  hideElement(dom.otherTabModal);
  if (gameState.levelComplete) {
    // autoSaveProgress() does nothing once the level is over, so re-save what
    // the result dialog saved. A null save means the game ended (Game Over or
    // the final level), so there is nothing to save.
    const levelEndSave = gameState.levelEndSave;
    if (levelEndSave) {
      if (!saveLevelStart(levelEndSave.level, levelEndSave.lives, levelEndSave.totalScore, gameState.timerMode)) {
        reportSaveFailureOnce();
      }
    } else {
      // The other tab may have saved after this game ended; drop that save so
      // Continue cannot reopen it, and say so if it can't be removed.
      clearProgressOrReport();
    }
  } else {
    autoSaveProgress();
  }
  if (timerWasActive) {
    gameState.timerActive = true;
    // While a window that pauses the timer (e.g. the Home confirmation) is
    // still open, keep the countdown paused; resumeTimerAfterModal() starts
    // the interval again when that window closes.
    if (gameState.timerMode !== 'off' && !gameState.modalTimerPaused) restartTimerForLevel();
  }
  timerWasActive = false;
}

// Starts (or restarts) the countdown for the level in play. Used both when
// "Keep this game" resumes the tab and when a modal that had paused the
// timer closes after the interval was cleared.
export function restartTimerForLevel() {
  if (gameState.timerMode === 'off') return;
  startTimer(
    gameState,
    dom.timerDisplay,
    () => handleLevelLose(dom.restartLevelModal, dom.confirmRestartBtn, dom.confirmNextLevelBtn)
  );
}

export function leaveForOtherTab() {
  hideElement(dom.otherTabModal);
  timerWasActive = false;
  gameState.timerActive = false;
  stopTimer(gameState);
  // Keep the other tab's save: do not auto-save here
  showMenu();
}

/* -----------------------------------
   TIMER SETTING
----------------------------------- */

// Applies to the next level that starts (or is continued), not the one in play.
export function setTimerMode(mode) {
  if (!Object.prototype.hasOwnProperty.call(TIMER_MODES, mode)) return;
  gameState.timerMode = mode;
  saveTimerMode(mode);
}

/* -----------------------------------
   STATE HELPERS
----------------------------------- */

export function resetGame() {
  gameState.level = 1;
  gameState.lives = INITIAL_LIVES;
  gameState.score = 0;
  gameState.totalScore = 0;
}

function clearObjectives() {
  Object.keys(gameState).forEach((key) => {
    if (isObjectiveKey(key)) {
      delete gameState[key];
    }
  });
}

function getCurrentBoardState() {
  const board = [];
  // Cells aren't tagged with dataset.row/col during normal play (only
  // restoreBoardState() sets those, when rebuilding from a save) — read
  // position from DOM order instead, which board.js always keeps row-major.
  const cells = Array.from(dom.gameBoard.querySelectorAll('.cell'));

  for (let i = 0; i < BOARD_SIZE; i++) {
    board[i] = [];
    for (let j = 0; j < BOARD_SIZE; j++) {
      const cell = cells[i * BOARD_SIZE + j];
      board[i][j] = {
        symbol: cell ? cell.textContent : '',
        special: cell?.dataset?.special || null
      };
    }
  }

  return board;
}


export function autoSaveProgress() {
  // Only save if game is active and not at menu
  if (!gameState.levelComplete && gameState.level > 0) {
    const boardState = getCurrentBoardState();
    if (!saveGameProgress(gameState, boardState)) {
      reportSaveFailureOnce();
    }
  }
}

function loadObjectives(config) {
  clearObjectives();

  if (!config.objectives) return;

  config.objectives.forEach((objective) => {
    gameState[objective.label + 'Left'] = objective.count;
  });
}

/* -----------------------------------
   BOARD
----------------------------------- */

function generateBoard() {
  setGameBoardRef(dom.gameBoard);
  generateGameBoard(
    dom.gameBoard,
    BOARD_SIZE,
    SYMBOLS,
    getSafeSymbol,
    hasPossibleMoves,
    setupBoardEvents
  );
}

function setupBoardEvents() {
  wireUpCellEvents(
    dom.gameBoard,
    BOARD_SIZE,
    boardEventHandlers.onDragStart,
    boardEventHandlers.onDrop,
    boardEventHandlers.onTouchStart,
    boardEventHandlers.onTouchEnd,
    boardEventHandlers.onActivate
  );
}

/* -----------------------------------
   GAME FLOW
----------------------------------- */

export function startGame() {
  hideGameOver();

  resetGame();
  const cleared = clearProgressOrReport(); // Clear any saved progress when starting new game
  showGameUI();

  updateLivesDisplay(dom.livesDisplay, gameState.lives);

  startLevel(1);
  focusLevelScreen();
  return cleared;
}

export function restartGameFromBeginning() {
  // startGame() clears any saved progress and starts fresh
  startGame();
}

export function continueGame() {
  // A reopened Keep Going dialog owns the focus, so skip the level screen.
  if (continueSavedGame()) return;
  focusLevelScreen();
}

function continueSavedGame() {
  const savedProgress = loadGameProgress();
  
  if (!savedProgress) {
    // No saved progress, start new game
    startGame();
    return;
  }

  // A damaged or outdated save must never break the game
  if (!isValidSaveExceptBoard(savedProgress)) {
    // If the broken save could not be cleared, startGame() already told the
    // player so; do not replace that warning with this one.
    if (startGame()) {
      showNotice("Your saved game couldn't be loaded, so a new game was started.");
    }
    return;
  }

  // Only the board is bad: keep the progress and make a fresh board
  const boardState = isValidBoardState(savedProgress.boardState) ? savedProgress.boardState : null;

  // Restore game state
  gameState.level = savedProgress.level;
  gameState.lives = savedProgress.lives;
  gameState.score = savedProgress.score;
  gameState.totalScore = savedProgress.totalScore;
  gameState.movesLeft = savedProgress.movesLeft;
  gameState.timer = savedProgress.timer;
  gameState.levelComplete = false;
  gameState.timerActive = false;
  
  hideGameOver();
  showGameUI();
  
  const config = getLevelConfig(savedProgress.level);
  if (!config) {
    startGame();
    return;
  }

  // Older versions saved the final move before recording the loss. Restart
  // these saves and persist the repair so subsequent reloads stay playable,
  // but only if the keep-going offer was already handled (keepGoingUsed).
  if (savedProgress.movesLeft === 0 && savedProgress.keepGoingUsed) {
    gameState.totalScore = Math.max(0, savedProgress.totalScore - savedProgress.score);
    startLevel(savedProgress.level);
    if (!saveLevelStart(gameState.level, gameState.lives, gameState.totalScore, gameState.timerMode)) reportSaveFailureOnce();
    return;
  }
  
  // Load objectives structure from config first
  loadObjectives(config);
  
  // Then restore saved objective progress (overwrite with actual progress)
  if (savedProgress.objectives) {
    for (const key in savedProgress.objectives) {
      gameState[key] = savedProgress.objectives[key];
    }
  }
  
  // Restore board state
  restoreBoardState(boardState);
  
  // Update UI
  renderLevel(config);

  // The tab was closed while the Keep Going dialog was open: reopen it
  // (timer paused) instead of leaving a playable-looking board with 0 moves.
  if (savedProgress.movesLeft === 0 && !savedProgress.keepGoingUsed) {
    if (gameState.timerMode === 'off') gameState.timer = 0;
    // The save was taken while this dialog was open, so the level was in play
    // behind it. Restore that state before pausing, otherwise
    // pauseTimerForModal() records nothing as running and
    // resumeTimerAfterModal() leaves timerActive false after Keep Going, which
    // makes trySwap() reject every swap even with No timer.
    gameState.timerActive = true;
    gameState.modalWasRunning = pauseTimerForModal(gameState);
    showKeepGoingModal();
    return true;
  }
  
  // Start timer if needed
  if (gameState.timerMode === 'off') {
    // No timer: the level is only lost by running out of moves
    gameState.timer = 0;
    gameState.timerActive = true;
    return;
  }
  if (config.timer && gameState.timer <= 0) {
    // Saved while the timer was off: give the level its full time
    gameState.timer = config.timer * TIMER_MODES[gameState.timerMode].factor;
  }
  updateTimerDisplay(dom.timerDisplay, gameState.timer);
  if (config.timer && gameState.timer > 0) {
    gameState.timerActive = true;
    startTimer(
      gameState,
      dom.timerDisplay,
      () => handleLevelLose(dom.restartLevelModal, dom.confirmRestartBtn, dom.confirmNextLevelBtn)
    );
  }
}

function restoreBoardState(boardState) {
  setSelectedCell(null);
  // Set game board reference
  setGameBoardRef(dom.gameBoard);
  
  if (!boardState || boardState.length === 0) {
    // No board state saved, generate new board
    generateBoard();
    return;
  }
  
  // Check if board has actual content
  const hasContent = boardState.some(row => row.some(entry => {
    const symbol = typeof entry === 'string' ? entry : entry?.symbol;
    return Boolean(symbol);
  }));
  
  if (!hasContent) {
    generateBoard();
    return;
  }
  
  // Clear existing board
  dom.gameBoard.innerHTML = '';
  
  // Recreate board from saved state (supports both legacy string and { symbol, special } saves)
  boardState.forEach((row, i) => {
    row.forEach((entry, j) => {
      const symbol = typeof entry === 'string' ? entry : (entry?.symbol || '');
      const special = symbol && typeof entry === 'object' && entry !== null ? (entry.special || null) : null;
      const cell = document.createElement('div');
      cell.classList.add('cell');
      cell.dataset.row = i;
      cell.dataset.col = j;
      cell.draggable = true;
      cell.tabIndex = 0;
      cell.setAttribute('role', 'button');
      dom.gameBoard.appendChild(cell);
      setTileData(cell, { symbol, special });
    });
  });
  
  // Wire up events
  wireUpCellEvents(
    dom.gameBoard,
    BOARD_SIZE,
    boardEventHandlers.onDragStart,
    boardEventHandlers.onDrop,
    boardEventHandlers.onTouchStart,
    boardEventHandlers.onTouchEnd,
    boardEventHandlers.onActivate
  );
}

export function startLevel(levelNumber) {
  const config = getLevelConfig(levelNumber);

  if (!config) {
    showMenu();
    return;
  }

  setSelectedCell(null);
  gameState.level = levelNumber;
  resetGameState(config);

  renderLevel(config);
  generateBoard();

  if (gameState.timerMode === 'off') {
    // No timer: hide it and don't start it
    stopTimer(gameState);
    hideElement(dom.timerDisplay);
    return;
  }
  showElement(dom.timerDisplay);
  startTimer(
    gameState,
    dom.timerDisplay,
    () => handleLevelLose(dom.restartLevelModal, dom.confirmRestartBtn, dom.confirmNextLevelBtn)
  );
}

function renderLevel(config) {
  dom.levelDisplay.textContent = 'Level ' + gameState.level;

  updateTimerDisplay(dom.timerDisplay, gameState.timer);
  updateMovesDisplay(dom.movesDisplay, gameState.movesLeft);
  updateScoreDisplay(dom.scoreDisplay, gameState.score);
  updateLivesDisplay(dom.livesDisplay, gameState.lives);
  updateTotalScoreDisplay(dom.totalScoreDisplay, gameState.totalScore);

  updateObjectiveCounters(
    dom.objectiveCounters,
    config.objectives,
    gameState
  );
}

export function restartLevel() {
  hideGameOver();
  startLevel(gameState.level);
  hideElement(dom.restartLevelModal);
}

export function nextLevel() {
  // gameState.totalScore is already kept live in sync with each match's
  // score gain (see boardController.js's updateScoreAndObjectives), so it
  // already reflects the level just completed — adding gameState.score
  // again here would double-count it.

  // The final level never reaches this function: handleLevelWin() shows
  // the congratulations modal instead of the Level Complete modal, and it
  // owns the end-of-game logic (high score, clearing progress).
  if (gameState.level >= LEVELS.length) return;
  
  startLevel(gameState.level + 1);
  hideElement(dom.nextLevelModal);
}
