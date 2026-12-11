// gameController.flow.test.js - Covers the game-flow/state-transition logic
// in gameController.js (startGame, continueGame, startLevel, restartLevel,
// nextLevel, autoSaveProgress) that gameController.test.js does not exercise.
// Dependency modules are mocked so gameController's own branching is what's
// under test, while dom.* elements are real jsdom nodes so classList/
// textContent assertions reflect actual behavior.

// Defined inline (not hoisted out) so the mock factory is self-contained -
// referencing an outer "mock"-prefixed const here resolves to undefined
// under Jest's module hoisting, even though jest.fn() closures over it work.
jest.mock('../src/levels.js', () => {
  const LEVELS = [
    { moves: 10, timer: 30, objectives: [{ symbol: 'A', label: 'alpha', count: 2 }] },
    { moves: 12, timer: 40, objectives: [{ symbol: 'B', label: 'beta', count: 3 }] },
  ];
  return {
    LEVELS,
    getLevelConfig: jest.fn((n) => LEVELS[n - 1]),
  };
});

jest.mock('../src/storage.js', () => ({
  getHighScore: jest.fn(() => 0),
  saveHighScore: jest.fn(),
  getHighestLevel: jest.fn(() => 0),
  saveHighestLevel: jest.fn(),
  loadGameProgress: jest.fn(() => null),
  clearGameProgress: jest.fn(),
  saveGameProgress: jest.fn(),
  saveLevelStart: jest.fn(() => true),
  saveTimerMode: jest.fn(() => true),
  canSave: jest.fn(() => true),
  // Real validators, so continueGame's handling of bad saves is tested for real.
  isValidSaveExceptBoard: jest.requireActual('../src/storage.js').isValidSaveExceptBoard,
  isValidBoardState: jest.requireActual('../src/storage.js').isValidBoardState,
}));

jest.mock('../src/board.js', () => ({
  getSafeSymbol: jest.fn(),
  hasPossibleMoves: jest.fn(() => true),
  generateGameBoard: jest.fn(),
  setTileData: jest.requireActual('../src/board.js').setTileData,
  updateCellClass: jest.fn(),
}));

jest.mock('../src/timer.js', () => ({
  startTimer: jest.fn(),
  stopTimer: jest.fn(),
  // Real modal pause and resume, so a reopened Keep Going dialog records and
  // restores the timer state exactly as the game does.
  pauseTimerForModal: jest.requireActual('../src/timer.js').pauseTimerForModal,
  resumeTimerAfterModal: jest.requireActual('../src/timer.js').resumeTimerAfterModal,
}));

jest.mock('../src/events.js', () => ({
  wireUpCellEvents: jest.fn(),
}));

jest.mock('../src/boardEventHandlers.js', () => ({
  setGameBoardRef: jest.fn(),
  boardEventHandlers: {
    onDragStart: jest.fn(),
    onDrop: jest.fn(),
    onTouchStart: jest.fn(),
    onTouchEnd: jest.fn(),
    onActivate: jest.fn(),
  },
}));

jest.mock('../src/ui.js', () => ({
  // Real implementation so timer-display assertions reflect actual DOM behavior.
  updateTimerDisplay: (timerDisplay, timer) => {
    if (!timerDisplay) return;
    timerDisplay.textContent = `Time: ${timer}s`;
    if (timerDisplay.classList) {
      timerDisplay.classList.toggle('low-time', timer <= 10 && timer > 0);
    }
  },
  showMenuPage: jest.fn(),
  updateLivesDisplay: jest.fn(),
  updateMovesDisplay: jest.fn(),
  updateScoreDisplay: jest.fn(),
  updateTotalScoreDisplay: jest.fn(),
  updateHighScoreDisplay: jest.fn(),
  updateObjectiveCounters: jest.fn(),
}));

jest.mock('../src/levelOutcomes.js', () => ({
  handleLevelWin: jest.fn(),
  handleLevelLose: jest.fn(),
}));

import * as storageMock from '../src/storage.js';
import * as boardMock from '../src/board.js';
import * as timerMock from '../src/timer.js';
import * as levelOutcomesMock from '../src/levelOutcomes.js';
import { LEVELS as mockLevels } from '../src/levels.js';
import { gameState } from '../src/gameState.js';
import { resetSaveFailureNotice } from '../src/saveFailureNotice.js';
import { INITIAL_LIVES, BOARD_SIZE, SYMBOLS, TIMER_MODES } from '../src/constants.js';
import * as dom from '../src/domElements.js';
import {
  resetGame,
  startGame,
  restartGameFromBeginning,
  continueGame,
  startLevel,
  restartLevel,
  nextLevel,
  autoSaveProgress,
  handleSavedGameChangedElsewhere,
  useThisTab,
  leaveForOtherTab,
  showGameUI,
  showMenu,
  setTimerMode,
} from '../src/gameController.js';

function validBoard(symbol = SYMBOLS[0]) {
  return Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(symbol));
}

function el(startHidden = false) {
  const e = document.createElement('div');
  if (startHidden) e.classList.add('hidden');
  return e;
}

describe('gameController flow', () => {
  beforeEach(() => {
    // Fresh real DOM nodes each test, mirroring index.html's initial classes.
    dom.container = el();
    dom.heading = el();
    dom.heading.tabIndex = -1; // index.html: <h1 tabindex="-1">
    dom.subtitle = el();
    dom.menu = el();
    dom.gameBoard = el();
    dom.gameBoardContainer = el(true);
    dom.scoreMovesWrapper = el();
    dom.levelDisplay = el(true);
    dom.levelDisplay.tabIndex = -1; // index.html: #levelDisplay tabindex="-1"
    dom.movesDisplay = el(true);
    dom.scoreDisplay = el(true);
    dom.timerDisplay = el(true);
    dom.livesDisplay = el();
    dom.saveFailedNotice = el(true);
    dom.storageNotice = el(true);
    dom.objectiveCounters = el();
    dom.highScoreDisplay = el(true);
    dom.highestLevelDisplay = el(true);
    dom.continueButton = document.createElement('button');
    dom.continueButton.classList.add('hidden');
    dom.restartGameBtn = el(true);
    dom.playButton = el();
    dom.homeBtn = el(true);
    dom.restartLevelModal = el(true);
    dom.confirmRestartBtn = el();
    dom.nextLevelModal = el(true);
    dom.confirmNextLevelBtn = el();
    dom.gameOverModal = el(true);
    dom.congratsModal = el(true);
    dom.congratsFinalScore = el();
    dom.confirmHomeModal = el(true);
    dom.otherTabModal = el(true);
    dom.otherTabMessage = document.createElement('p');
    dom.otherTabUseThisBtn = el();
    dom.otherTabUseThisBtn.textContent = 'Keep this game';
    dom.otherTabGoHomeBtn = el();
    dom.otherTabGoHomeBtn.textContent = "Keep the other tab's game";

    // Reset the shared gameState singleton to a known baseline.
    Object.assign(gameState, {
      movesLeft: 0,
      score: 0,
      totalScore: 0,
      isResolving: false,
      level: 1,
      levelComplete: false,
      levelEndSave: null,
      timer: 0,
      timerInterval: null,
      timerActive: false,
      timerPaused: false,
      modalTimerPaused: false,
      timerMode: 'normal',
      lives: INITIAL_LIVES,
      draggedCell: null,
      touchStartCell: null,
      touchStartX: null,
      touchStartY: null,
      selectedCell: null,
      alphaLeft: undefined,
      betaLeft: undefined,
    });
    delete gameState.alphaLeft;
    delete gameState.betaLeft;

    jest.clearAllMocks();
    resetSaveFailureNotice();
    storageMock.loadGameProgress.mockReturnValue(null);
    storageMock.clearGameProgress.mockReturnValue(undefined);
    storageMock.saveLevelStart.mockReturnValue(true);
    storageMock.canSave.mockReturnValue(true);
    storageMock.saveGameProgress.mockReturnValue(true);
    resetSaveFailureNotice();
  });

  test('resetGame resets level, lives, score, and totalScore', () => {
    gameState.level = 5;
    gameState.lives = 1;
    gameState.score = 999;
    gameState.totalScore = 500;
    resetGame();
    expect(gameState.level).toBe(1);
    expect(gameState.lives).toBe(INITIAL_LIVES);
    expect(gameState.score).toBe(0);
    expect(gameState.totalScore).toBe(0);
  });

  test('startLevel configures gameState and renders the level', () => {
    startLevel(1);
    expect(gameState.level).toBe(1);
    expect(gameState.levelComplete).toBe(false);
    expect(gameState.movesLeft).toBe(mockLevels[0].moves);
    expect(gameState.timer).toBe(mockLevels[0].timer);
    expect(gameState.timerActive).toBe(true);
    expect(gameState.score).toBe(0);
    expect(gameState.alphaLeft).toBe(2);
    expect(dom.levelDisplay.textContent).toBe('Level 1');
    expect(boardMock.generateGameBoard).toHaveBeenCalled();
    expect(timerMock.startTimer).toHaveBeenCalled();
  });

  test('startLevel with Extra time doubles the level timer', () => {
    gameState.timerMode = 'extra';
    startLevel(1);
    expect(gameState.timer).toBe(mockLevels[0].timer * 2);
    expect(timerMock.startTimer).toHaveBeenCalled();
    expect(dom.timerDisplay.classList.contains('hidden')).toBe(false);
  });

  test('startLevel with No timer hides the timer and never starts it', () => {
    gameState.timerMode = 'off';
    startLevel(1);
    expect(gameState.timer).toBe(0);
    expect(gameState.timerActive).toBe(true); // the player can still move
    expect(timerMock.startTimer).not.toHaveBeenCalled();
    expect(dom.timerDisplay.classList.contains('hidden')).toBe(true);
    expect(levelOutcomesMock.handleLevelLose).not.toHaveBeenCalled();
  });

  test('continueGame with No timer does not start the timer', () => {
    gameState.timerMode = 'off';
    storageMock.loadGameProgress.mockReturnValueOnce({
      level: 1, lives: 3, score: 0, totalScore: 0, movesLeft: 8, timer: 20,
      objectives: { alphaLeft: 2 }, boardState: [],
    });
    continueGame();
    expect(timerMock.startTimer).not.toHaveBeenCalled();
    expect(gameState.timerActive).toBe(true);
    expect(dom.timerDisplay.classList.contains('hidden')).toBe(true);
  });

  test('continueGame gives a level saved with no timer its full time once the timer is back on', () => {
    gameState.timerMode = 'normal';
    storageMock.loadGameProgress.mockReturnValueOnce({
      level: 1, lives: 3, score: 0, totalScore: 0, movesLeft: 8, timer: 0,
      objectives: { alphaLeft: 2 }, boardState: [],
    });
    continueGame();
    expect(gameState.timer).toBe(mockLevels[0].timer);
    expect(timerMock.startTimer).toHaveBeenCalled();
  });

  test('startLevel falls back to the menu when the level config is missing', () => {
    dom.container.classList.add('game-active');
    startLevel(999);
    expect(dom.container.classList.contains('game-active')).toBe(false);
    // No saved progress -> Play shown, Continue/Restart hidden.
    expect(dom.playButton.classList.contains('hidden')).toBe(false);
    expect(dom.continueButton.classList.contains('hidden')).toBe(true);
  });

  test('startGame resets state, clears saved progress, and starts level 1', () => {
    gameState.level = 3;
    storageMock.loadGameProgress.mockReturnValueOnce({ level: 1 });
    storageMock.clearGameProgress.mockReturnValue(true);
    startGame();
    expect(storageMock.clearGameProgress).toHaveBeenCalled();
    expect(gameState.level).toBe(1);
    expect(dom.gameBoardContainer.classList.contains('hidden')).toBe(false);
  });

  test('game UI activates game mode and returning to the menu restores home mode', () => {
    showGameUI();
    expect(dom.container.classList.contains('game-active')).toBe(true);

    showMenu();
    expect(dom.container.classList.contains('game-active')).toBe(false);
  });

  describe('focus moves to the new screen', () => {
    beforeEach(() => {
      document.body.append(dom.heading, dom.continueButton, dom.levelDisplay);
      document.body.focus();
    });
    afterEach(() => {
      document.body.replaceChildren();
    });

    test('startGame focuses the level heading', () => {
      startGame();
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement).toBe(dom.levelDisplay);
    });

    test('the level heading already shows the new level when it is focused', () => {
      gameState.level = 7;
      dom.levelDisplay.textContent = 'Level 7';
      let textAtFocus;
      dom.levelDisplay.addEventListener('focus', () => { textAtFocus = dom.levelDisplay.textContent; });
      startGame();
      expect(textAtFocus).toBe('Level 1');
    });

    test('continueGame focuses the level heading', () => {
      storageMock.loadGameProgress.mockReturnValue({
        level: 2, lives: 3, score: 40, totalScore: 100, movesLeft: 5, timer: 20,
        boardState: validBoard(),
      });
      continueGame();
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement).toBe(dom.levelDisplay);
    });

    test('continueGame with no save still ends on the level heading', () => {
      continueGame();
      expect(document.activeElement).toBe(dom.levelDisplay);
    });

    test('showMenu focuses the title when there is no saved game', () => {
      showGameUI();
      showMenu();
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement).toBe(dom.heading);
    });

    test('showMenu focuses Continue when it is showing', () => {
      storageMock.loadGameProgress.mockReturnValue({ level: 2, lives: 3 });
      showMenu();
      expect(document.activeElement).toBe(dom.continueButton);
    });

    test('showMenu with moveFocus false leaves focus where it was', () => {
      showMenu({ moveFocus: false });
      expect(document.activeElement).toBe(document.body);
    });

    test('an other-tab refresh on the home screen does not take focus', () => {
      handleSavedGameChangedElsewhere();
      expect(document.activeElement).toBe(document.body);
    });

    test('Game Over Play Again and Home land on the new screen', () => {
      dom.gameOverModal.classList.remove('hidden');
      startGame();
      expect(document.activeElement).toBe(dom.levelDisplay);
      expect(dom.gameOverModal.classList.contains('hidden')).toBe(true);

      dom.gameOverModal.classList.remove('hidden');
      showMenu();
      expect(document.activeElement).toBe(dom.heading);
    });
  });

  test('restartGameFromBeginning clears progress then starts a new game', () => {
    gameState.level = 2;
    storageMock.loadGameProgress.mockReturnValue({ level: 1 });
    storageMock.clearGameProgress.mockReturnValue(true);
    restartGameFromBeginning();
    expect(storageMock.clearGameProgress).toHaveBeenCalled();
    expect(gameState.level).toBe(1);
  });

  test('continueGame starts a new game when there is no saved progress', () => {
    gameState.level = 5;
    continueGame();
    expect(gameState.level).toBe(1);
  });

  test('continueGame restores saved state and generates a fresh board when none was saved', () => {
    storageMock.loadGameProgress.mockReturnValueOnce({
      level: 2,
      lives: 2,
      score: 40,
      totalScore: 100,
      movesLeft: 5,
      timer: 20,
      objectives: { betaLeft: 1 },
      boardState: [],
    });
    continueGame();
    expect(gameState.level).toBe(2);
    expect(gameState.lives).toBe(2);
    expect(gameState.totalScore).toBe(100);
    // Config default (3) is overwritten by the saved progress value (1).
    expect(gameState.betaLeft).toBe(1);
    expect(boardMock.generateGameBoard).toHaveBeenCalled();
    expect(timerMock.startTimer).toHaveBeenCalled();
  });

  test('continueGame falls back to a new game when the saved level no longer exists', () => {
    storageMock.loadGameProgress.mockReturnValue({
      level: 999,
      lives: 1,
      score: 0,
      totalScore: 0,
      movesLeft: 0,
      timer: 0,
      objectives: {},
      boardState: [],
    });
    storageMock.clearGameProgress.mockReturnValue(true);
    continueGame();
    expect(gameState.level).toBe(1);
    expect(storageMock.clearGameProgress).toHaveBeenCalled();
  });

  const goodSave = () => ({
    level: 2,
    lives: 2,
    score: 40,
    totalScore: 100,
    movesLeft: 5,
    timer: 20,
    objectives: { betaLeft: 1 },
    boardState: validBoard(),
  });

  test.each(Object.keys(TIMER_MODES))('continueGame reopens the Keep Going dialog for a zero-move save in timer mode %s', timerMode => {
    gameState.timerMode = timerMode;
    storageMock.loadGameProgress.mockReturnValueOnce({ ...goodSave(), movesLeft: 0 });

    continueGame();

    expect(gameState.level).toBe(2);
    expect(gameState.lives).toBe(2);
    expect(gameState.score).toBe(40);
    expect(gameState.totalScore).toBe(100);
    expect(gameState.movesLeft).toBe(0);
    // The Keep Going dialog reopens with the timer paused instead of
    // resuming play at 0 moves.
    expect(gameState.timerActive).toBe(false);
    if (timerMode === 'off') {
      expect(gameState.timer).toBe(0);
    } else {
      expect(gameState.timer).toBe(20);
    }
    // loadObjectives sets betaLeft from config, then saved objectives overwrite it to 1
    expect(gameState.betaLeft).toBe(1);
    // Board is restored from saved state; generateGameBoard is not called
    expect(boardMock.generateGameBoard).not.toHaveBeenCalled();
    expect(dom.gameBoard.children.length).toBeGreaterThan(0);
    expect(storageMock.saveLevelStart).not.toHaveBeenCalled();
  });

  test.each([
    ['lives is missing', (s) => { delete s.lives; }],
    ['lives is a string', (s) => { s.lives = '5'; }],
    ['lives is too high', (s) => { s.lives = INITIAL_LIVES + 1; }],
    ['level is 99', (s) => { s.level = 99; }],
    ['movesLeft is negative', (s) => { s.movesLeft = -1; }],
    ['timer is not a number', (s) => { s.timer = NaN; }],
    ['objectives do not match the level', (s) => { s.objectives = { alphaLeft: 1 }; }],
    ['objectives are missing', (s) => { delete s.objectives; }],
    ])('continueGame starts a new game and says so when %s', (_name, damage) => {
    const save = goodSave();
    damage(save);
    storageMock.loadGameProgress.mockReturnValue(save);
    storageMock.clearGameProgress.mockReturnValue(true);
    continueGame();
    expect(gameState.level).toBe(1);
    expect(gameState.lives).toBe(INITIAL_LIVES);
    expect(storageMock.clearGameProgress).toHaveBeenCalled();
    // 👇 paste the two lines HERE
    expect(dom.saveFailedNotice.textContent).toBe("Your saved game couldn't be loaded, so a new game was started.");
    expect(dom.saveFailedNotice.classList.contains('hidden')).toBe(false);
  });

  test('restartGameFromBeginning shows the notice when clearing saved progress fails', () => {
    storageMock.loadGameProgress.mockReturnValue({ level: 1 });
    storageMock.clearGameProgress.mockReturnValue(false);

    restartGameFromBeginning();

    expect(storageMock.clearGameProgress).toHaveBeenCalledTimes(1);
    expect(dom.saveFailedNotice.textContent).toBe("Couldn't save your progress. Your browser may be blocking storage.");
    expect(dom.saveFailedNotice.classList.contains('hidden')).toBe(false);
  });

  test('continueGame keeps the clear-failed notice when a damaged save cannot be removed', () => {
    storageMock.loadGameProgress.mockReturnValue({ ...goodSave(), lives: 99 });
    storageMock.clearGameProgress.mockReturnValue(false);

    continueGame();

    expect(gameState.level).toBe(1);
    expect(dom.saveFailedNotice.textContent).toBe("Couldn't save your progress. Your browser may be blocking storage.");
    expect(dom.saveFailedNotice.classList.contains('hidden')).toBe(false);
  });

  test('startGame does not show the notice when there is no saved progress to clear', () => {
    storageMock.loadGameProgress.mockReturnValue(null);
    storageMock.clearGameProgress.mockReturnValue(false);

    startGame();

    expect(storageMock.clearGameProgress).not.toHaveBeenCalled();
    expect(dom.saveFailedNotice.classList.contains('hidden')).toBe(true);
  });

  test('continueGame restores a fresh zero-move save without repair when keepGoingUsed is not set', () => {
    storageMock.loadGameProgress.mockReturnValue({ ...goodSave(), movesLeft: 0 });

    continueGame();

    expect(storageMock.saveLevelStart).not.toHaveBeenCalled();
    // When keepGoingUsed is not set, the zero-move save is restored fresh
    // without the repair path, so no save-failed notice is shown.
    expect(dom.saveFailedNotice.textContent).toBe('');
    expect(dom.saveFailedNotice.classList.contains('hidden')).toBe(true);
  });

  test('continueGame reopens the Keep Going dialog for a zero-move save when the tab was closed mid-dialog', () => {
    const modal = document.createElement('div');
    modal.id = 'keepGoingModal';
    modal.classList.add('hidden');
    const keepBtn = document.createElement('button');
    keepBtn.id = 'keepGoingKeepBtn';
    modal.appendChild(keepBtn);
    document.body.appendChild(modal);
    // A level screen in the document, so a focus change would be visible.
    document.body.appendChild(dom.levelDisplay);
    try {
      gameState.timerMode = 'off';
      storageMock.loadGameProgress.mockReturnValue({ ...goodSave(), movesLeft: 0 });

      continueGame();

      expect(gameState.movesLeft).toBe(0);
      expect(modal.classList.contains('hidden')).toBe(false);
      // The reopened dialog owns the focus: continueGame() must not move it to
      // the level screen, or keyboard and screen-reader users leave the window.
      expect(document.activeElement).toBe(keepBtn);
      // The save was taken with the dialog open, so the timer counts as running
      // behind it; without this Keep Going leaves every swap rejected.
      expect(gameState.modalWasRunning).toBe(true);
      expect(gameState.timerActive).toBe(false);

      // The player chooses Keep Going, the way src/script.js handles the click:
      // +5 moves, then resume with the state recorded when the dialog reopened.
      gameState.movesLeft += 5;
      gameState.keepGoingUsed = true;
      modal.classList.add('hidden');
      const wasRunning = gameState.modalWasRunning;
      gameState.modalWasRunning = false;
      timerMock.resumeTimerAfterModal(gameState, wasRunning, jest.fn());

      // Swaps are playable again: trySwap() rejects a move unless timerActive
      // is true and moves remain, and No timer levels rely on the same flag.
      expect(gameState.timerActive).toBe(true);
      expect(gameState.movesLeft).toBe(5);
    } finally {
      modal.remove();
      dom.levelDisplay.remove();
    }
  });

  test.each([
    ['the wrong size', [['🎻', '🎹'], ['🎷', '🎺']]],
    ['an unknown symbol', (() => { const b = validBoard(); b[3][3] = 'X'; return b; })()],
    ['not an array', 'nope'],
  ])('continueGame keeps the progress and makes a fresh board when the board is %s', (_name, board) => {
    const save = goodSave();
    save.boardState = board;
    storageMock.loadGameProgress.mockReturnValueOnce(save);
    continueGame();
    expect(gameState.level).toBe(2);
    expect(gameState.lives).toBe(2);
    expect(gameState.totalScore).toBe(100);
    expect(storageMock.clearGameProgress).not.toHaveBeenCalled();
    expect(boardMock.generateGameBoard).toHaveBeenCalled();
  });

  test('continueGame recreates the board from saved cell content instead of generating a new one', () => {
    storageMock.loadGameProgress.mockReturnValueOnce({
      level: 1,
      lives: 3,
      score: 10,
      totalScore: 10,
      movesLeft: 8,
      timer: 0,
      objectives: { alphaLeft: 2 },
      boardState: validBoard('🎻'),
    });
    continueGame();
    expect(boardMock.generateGameBoard).not.toHaveBeenCalled();
    expect(dom.gameBoard.children.length).toBe(BOARD_SIZE * BOARD_SIZE);
    expect(dom.gameBoard.children[0].textContent).toBe('🎻');
  });

  test('continueGame restores special properties on saved tile objects', () => {
    const boardState = validBoard('🎻').map(row => row.map(symbol => ({ symbol, special: null })));
    boardState[0][0] = { symbol: '🎹', special: 'row-clear' };
    boardState[1][2] = { symbol: '🎺', special: 'color-bomb' };

    storageMock.loadGameProgress.mockReturnValueOnce({
      level: 1,
      lives: 3,
      score: 10,
      totalScore: 10,
      movesLeft: 8,
      timer: 20,
      objectives: { alphaLeft: 2 },
      boardState,
    });
    continueGame();
    expect(dom.gameBoard.children[0].textContent).toBe('🎹');
    expect(dom.gameBoard.children[0].dataset.special).toBe('row-clear');
    expect(dom.gameBoard.children[BOARD_SIZE + 2].textContent).toBe('🎺');
    expect(dom.gameBoard.children[BOARD_SIZE + 2].dataset.special).toBe('color-bomb');
  });

  test('continueGame rejects a saved empty cell that carries a special', () => {
    const boardState = validBoard('🎻').map(row => row.map(symbol => ({ symbol, special: null })));
    boardState[0][0] = { symbol: '', special: 'row-clear' };

    storageMock.loadGameProgress.mockReturnValueOnce({
      level: 1,
      lives: 3,
      score: 10,
      totalScore: 10,
      movesLeft: 8,
      timer: 20,
      objectives: { alphaLeft: 2 },
      boardState,
    });
    continueGame();
    expect(boardMock.generateGameBoard).toHaveBeenCalled();
    expect(dom.gameBoard.querySelectorAll('[data-special]')).toHaveLength(0);
  });

  test('restartLevel hides modals and restarts the current level', () => {
    gameState.level = 2;
    dom.gameOverModal.classList.remove('hidden');
    restartLevel();
    expect(dom.gameOverModal.classList.contains('hidden')).toBe(true);
    expect(dom.restartLevelModal.classList.contains('hidden')).toBe(true);
    expect(gameState.level).toBe(2);
    expect(gameState.movesLeft).toBe(mockLevels[1].moves);
  });

  test('nextLevel advances without saving the result again, which handleLevelWin owns', () => {
    gameState.level = 1;
    // totalScore is kept live in sync with score during play (see
    // boardController.js), so by the time nextLevel() runs it already
    // reflects the level just completed — nextLevel() must not add score again.
    gameState.score = 50;
    gameState.totalScore = 50;
    dom.nextLevelModal.classList.remove('hidden');
    nextLevel();
    expect(gameState.totalScore).toBe(50);
    expect(storageMock.saveHighestLevel).not.toHaveBeenCalled();
    expect(storageMock.saveGameProgress).not.toHaveBeenCalled();
    expect(gameState.level).toBe(2);
    expect(dom.nextLevelModal.classList.contains('hidden')).toBe(true);
    expect(storageMock.saveHighScore).not.toHaveBeenCalled();
  });

  test('nextLevel does nothing on the final level, which handleLevelWin owns', () => {
    gameState.level = mockLevels.length;
    gameState.score = 30;
    gameState.totalScore = 70;
    dom.nextLevelModal.classList.remove('hidden');
    nextLevel();
    // The end-of-game flow lives in handleLevelWin(): nextLevel() must not
    // save the high score, clear progress or show the congratulations modal.
    expect(gameState.level).toBe(mockLevels.length);
    expect(gameState.totalScore).toBe(70);
    expect(storageMock.saveHighScore).not.toHaveBeenCalled();
    expect(storageMock.saveHighestLevel).not.toHaveBeenCalled();
    expect(storageMock.clearGameProgress).not.toHaveBeenCalled();
    expect(dom.congratsModal.classList.contains('hidden')).toBe(true);
    expect(dom.nextLevelModal.classList.contains('hidden')).toBe(false);
  });

  test('autoSaveProgress saves while a level is in progress', () => {
    gameState.level = 1;
    gameState.levelComplete = false;
    autoSaveProgress();
    expect(storageMock.saveGameProgress).toHaveBeenCalled();
  });

  test('autoSaveProgress does not save once the level is complete', () => {
    gameState.level = 1;
    gameState.levelComplete = true;
    autoSaveProgress();
    expect(storageMock.saveGameProgress).not.toHaveBeenCalled();
  });

  test('autoSaveProgress does not save at the menu (level 0)', () => {
    gameState.level = 0;
    gameState.levelComplete = false;
    autoSaveProgress();
    expect(storageMock.saveGameProgress).not.toHaveBeenCalled();
  });

  test('autoSaveProgress saves the board that is on screen', () => {
    gameState.level = 1;
    gameState.levelComplete = false;
    const symbols = [SYMBOLS[0], SYMBOLS[1]];
    const expected = [];
    for (let i = 0; i < BOARD_SIZE; i++) {
      expected[i] = [];
      for (let j = 0; j < BOARD_SIZE; j++) {
        const symbol = symbols[(i + j) % symbols.length];
        const special = i === 0 && j === 0 ? 'row-clear' : null;
        expected[i][j] = { symbol, special };
        const cell = document.createElement('div');
        cell.className = 'cell';
        cell.textContent = symbol;
        if (special) cell.dataset.special = special;
        dom.gameBoard.appendChild(cell);
      }
    }
    storageMock.saveGameProgress.mockReturnValueOnce(true);

    autoSaveProgress();

    expect(storageMock.saveGameProgress).toHaveBeenCalledWith(gameState, expected);
  });

  test('autoSaveProgress shows the save-failed notice when the save fails', () => {
    gameState.level = 1;
    gameState.levelComplete = false;
    storageMock.saveGameProgress.mockReturnValueOnce(false);

    autoSaveProgress();

    expect(dom.saveFailedNotice.textContent).toBe("Couldn't save your progress. Your browser may be blocking storage.");
    expect(dom.saveFailedNotice.classList.contains('hidden')).toBe(false);
  });

  describe('timer display is set as soon as a level starts', () => {
    test('startLevel shows the full level time before the first tick, with no low-time style', () => {
      startLevel(1);
      expect(dom.timerDisplay.textContent).toBe(`Time: ${mockLevels[0].timer}s`);
      expect(dom.timerDisplay.classList.contains('low-time')).toBe(false);
    });

    test('a new level clears a stale low-time display left by the previous level', () => {
      dom.timerDisplay.textContent = 'Time: 6s';
      dom.timerDisplay.classList.add('low-time');
      startLevel(2);
      expect(dom.timerDisplay.textContent).toBe(`Time: ${mockLevels[1].timer}s`);
      expect(dom.timerDisplay.classList.contains('low-time')).toBe(false);
    });

    test('continueGame shows the restored timer immediately', () => {
      storageMock.loadGameProgress.mockReturnValueOnce({
        level: 1, lives: 3, score: 0, totalScore: 0, movesLeft: 8, timer: 15,
        objectives: { alphaLeft: 2 }, boardState: [],
      });
      continueGame();
      expect(dom.timerDisplay.textContent).toBe('Time: 15s');
      expect(dom.timerDisplay.classList.contains('low-time')).toBe(false);
    });

    test('continueGame shows the full time when a saved no-timer level is resumed with the timer on', () => {
      storageMock.loadGameProgress.mockReturnValueOnce({
        level: 1, lives: 3, score: 0, totalScore: 0, movesLeft: 8, timer: 0,
        objectives: { alphaLeft: 2 }, boardState: [],
      });
      continueGame();
      expect(gameState.timer).toBe(mockLevels[0].timer);
      expect(dom.timerDisplay.textContent).toBe(`Time: ${mockLevels[0].timer}s`);
    });
  });

  describe('saved game changed in another tab', () => {
    test('on the home screen it refreshes the menu and shows no modal', () => {
      storageMock.loadGameProgress.mockReturnValue({ level: 1 });
      handleSavedGameChangedElsewhere();
      expect(dom.otherTabModal.classList.contains('hidden')).toBe(true);
      expect(dom.continueButton.classList.contains('hidden')).toBe(false);
      storageMock.loadGameProgress.mockReturnValue(null);
    });

    test('during a level it stops the timer and opens the modal', () => {
      dom.gameBoardContainer.classList.remove('hidden');
      gameState.timerActive = true;
      handleSavedGameChangedElsewhere();
      expect(timerMock.stopTimer).toHaveBeenCalled();
      expect(gameState.timerActive).toBe(false);
      expect(dom.otherTabModal.classList.contains('hidden')).toBe(false);
    });

    test('Use this tab saves this tab game and resumes the timer', () => {
      dom.gameBoardContainer.classList.remove('hidden');
      gameState.timerActive = true;
      handleSavedGameChangedElsewhere();
      useThisTab();
      expect(storageMock.saveGameProgress).toHaveBeenCalled();
      expect(timerMock.startTimer).toHaveBeenCalled();
      expect(gameState.timerActive).toBe(true);
      expect(dom.otherTabModal.classList.contains('hidden')).toBe(true);
    });

    test('with the Home window open, an other-tab change keeps the timer paused until the window closes', () => {
      dom.gameBoardContainer.classList.remove('hidden');
      // pauseTimerForModal() set timerActive to false while the Home window is open.
      gameState.timerActive = false;
      gameState.modalTimerPaused = true;
      handleSavedGameChangedElsewhere();
      expect(timerMock.stopTimer).toHaveBeenCalled();
      useThisTab();
      expect(storageMock.saveGameProgress).toHaveBeenCalled();
      expect(gameState.timerActive).toBe(true);
      // The Home window is still open: the countdown must not run yet.
      expect(timerMock.startTimer).not.toHaveBeenCalled();
      expect(dom.otherTabModal.classList.contains('hidden')).toBe(true);
    });

    test('with the timer set to off, nothing starts a countdown', () => {
      dom.gameBoardContainer.classList.remove('hidden');
      gameState.timerMode = 'off';
      gameState.timerActive = true; // 'off' keeps timerActive true so moves stay allowed
      handleSavedGameChangedElsewhere();
      useThisTab();
      expect(timerMock.startTimer).not.toHaveBeenCalled();
      expect(gameState.timerActive).toBe(true);
    });

    test('Go home keeps the other tab save and shows the menu', () => {
      dom.gameBoardContainer.classList.remove('hidden');
      handleSavedGameChangedElsewhere();
      leaveForOtherTab();
      expect(storageMock.saveGameProgress).not.toHaveBeenCalled();
      expect(dom.otherTabModal.classList.contains('hidden')).toBe(true);
    });

    test('with a save in another tab it offers to keep either game', () => {
      dom.gameBoardContainer.classList.remove('hidden');
      storageMock.loadGameProgress.mockReturnValue({ level: 1 });

      handleSavedGameChangedElsewhere();

      expect(dom.otherTabMessage.textContent).toBe(
        'Your game was saved in another tab. Which game do you want to keep?'
      );
      expect(dom.otherTabGoHomeBtn.classList.contains('hidden')).toBe(false);
      expect(dom.otherTabUseThisBtn.textContent).toBe('Keep this game');
      storageMock.loadGameProgress.mockReturnValue(null);
    });

    test('when the other tab deleted the save it offers to keep playing this game', () => {
      dom.gameBoardContainer.classList.remove('hidden');
      storageMock.loadGameProgress.mockReturnValue(null);

      handleSavedGameChangedElsewhere();

      expect(dom.otherTabMessage.textContent).toBe(
        'Your game in another tab has ended. Keep playing this one?'
      );
      expect(dom.otherTabGoHomeBtn.classList.contains('hidden')).toBe(true);
      expect(dom.otherTabUseThisBtn.textContent).toBe('Keep playing');

      useThisTab();
      expect(storageMock.saveGameProgress).toHaveBeenCalled();
    });

    test('announces the same message it displays', () => {
      const announcer = document.createElement('div');
      announcer.id = 'sr-announcer';
      document.body.appendChild(announcer);
      jest.useFakeTimers();
      try {
        dom.gameBoardContainer.classList.remove('hidden');

        storageMock.loadGameProgress.mockReturnValue({ level: 1 });
        handleSavedGameChangedElsewhere();
        jest.runAllTimers();
        expect(announcer.textContent).toBe(
          'Your game was saved in another tab. Which game do you want to keep?'
        );

        dom.otherTabModal.classList.add('hidden');
        storageMock.loadGameProgress.mockReturnValue(null);
        handleSavedGameChangedElsewhere();
        jest.runAllTimers();
        expect(announcer.textContent).toBe(
          'Your game in another tab has ended. Keep playing this one?'
        );
      } finally {
        jest.useRealTimers();
        announcer.remove();
        storageMock.loadGameProgress.mockReturnValue(null);
      }
    });

    test('updates the open modal when the other tab then deletes its save, without restarting the timer', () => {
      jest.useFakeTimers();
      try {
        dom.gameBoardContainer.classList.remove('hidden');
        gameState.timerActive = true;
        storageMock.loadGameProgress.mockReturnValue({ level: 1 });
        handleSavedGameChangedElsewhere();
        expect(dom.otherTabGoHomeBtn.classList.contains('hidden')).toBe(false);
        timerMock.stopTimer.mockClear();
        timerMock.startTimer.mockClear();

        storageMock.loadGameProgress.mockReturnValue(null);
        handleSavedGameChangedElsewhere();

        expect(dom.otherTabMessage.textContent).toBe(
          'Your game in another tab has ended. Keep playing this one?'
        );
        expect(dom.otherTabGoHomeBtn.classList.contains('hidden')).toBe(true);
        expect(dom.otherTabUseThisBtn.textContent).toBe('Keep playing');
        expect(timerMock.startTimer).not.toHaveBeenCalled();
        expect(timerMock.stopTimer).not.toHaveBeenCalled();

        // timerWasActive was kept from the first event, so the timer resumes
        useThisTab();
        expect(gameState.timerActive).toBe(true);
        expect(timerMock.startTimer).toHaveBeenCalledTimes(1);
      } finally {
        jest.useRealTimers();
        storageMock.loadGameProgress.mockReturnValue(null);
      }
    });

    test('Use this tab after a win re-saves the next level', () => {
      gameState.levelComplete = true;
      gameState.levelEndSave = { level: 2, lives: 3, totalScore: 940 };
      useThisTab();
      expect(storageMock.saveLevelStart).toHaveBeenCalledWith(2, 3, 940, gameState.timerMode);
      expect(storageMock.saveGameProgress).not.toHaveBeenCalled();
    });

    test('Use this tab after a loss re-saves the retry', () => {
      gameState.levelComplete = true;
      gameState.levelEndSave = { level: 1, lives: 2, totalScore: 500 };
      useThisTab();
      expect(storageMock.saveLevelStart).toHaveBeenCalledWith(1, 2, 500, gameState.timerMode);
      expect(storageMock.saveGameProgress).not.toHaveBeenCalled();
    });

    test('Use this tab once the game has ended saves nothing', () => {
      gameState.levelComplete = true;
      gameState.levelEndSave = null;
      useThisTab();
      expect(storageMock.saveLevelStart).not.toHaveBeenCalled();
      expect(storageMock.saveGameProgress).not.toHaveBeenCalled();
    });

    test('Use this tab once the game has ended clears a save the other tab wrote', () => {
      gameState.levelComplete = true;
      gameState.levelEndSave = null;
      storageMock.loadGameProgress.mockReturnValue({ level: 3 });
      storageMock.clearGameProgress.mockReturnValue(true);
      useThisTab();
      expect(storageMock.clearGameProgress).toHaveBeenCalledTimes(1);
      expect(dom.saveFailedNotice.classList.contains('hidden')).toBe(true);
    });

    test('Use this tab once the game has ended shows the notice when that save cannot be cleared', () => {
      gameState.levelComplete = true;
      gameState.levelEndSave = null;
      storageMock.loadGameProgress.mockReturnValue({ level: 3 });
      storageMock.clearGameProgress.mockReturnValue(false);
      useThisTab();
      expect(dom.saveFailedNotice.classList.contains('hidden')).toBe(false);
    });

    test('Use this tab shows the save-failure notice when re-saving fails', () => {
      gameState.levelComplete = true;
      gameState.levelEndSave = { level: 2, lives: 3, totalScore: 940 };
      storageMock.saveLevelStart.mockReturnValueOnce(false);
      useThisTab();
      expect(dom.saveFailedNotice.classList.contains('hidden')).toBe(false);
    });
  });

  describe('returning to the home screen', () => {
    afterEach(() => {
      // loadGameProgress is mocked per-test in this block; clear any
      // unconsumed mockReturnValueOnce so a failing assertion cannot
      // leak a save into the next test.
      storageMock.loadGameProgress.mockReset();
      storageMock.loadGameProgress.mockReturnValue(null);
    });

    test('showMenu reveals .home-bottom by removing menu-loading', () => {
      const homeBottom = el();
      homeBottom.classList.add('home-bottom', 'menu-loading');
      document.body.appendChild(homeBottom);
      try {
        showMenu();
        expect(homeBottom.classList.contains('menu-loading')).toBe(false);
      } finally {
        homeBottom.remove();
      }
    });

    test('showMenu displays the storage warning when storage is unavailable', () => {
      storageMock.canSave.mockReturnValue(false);

      showMenu();

      expect(dom.storageNotice.classList.contains('hidden')).toBe(false);
    });

    test('showMenu hides the storage warning when storage is available', () => {
      storageMock.canSave.mockReturnValue(true);

      showMenu();

      expect(dom.storageNotice.classList.contains('hidden')).toBe(true);
    });

    test.each([
      ['next level', 'nextLevelModal'],
      ['game over', 'gameOverModal'],
      ['congratulations', 'congratsModal'],
      ['return to home', 'confirmHomeModal'],
      ['changed in another tab', 'otherTabModal'],
    ])('showMenu hides the %s dialog that is open', (_name, dialog) => {
      dom[dialog].classList.remove('hidden');
      showMenu();
      expect(dom[dialog].classList.contains('hidden')).toBe(true);
    });

    test('leaveForOtherTab with Level Complete open leaves no dialog open', () => {
      dom.gameBoardContainer.classList.remove('hidden');
      dom.nextLevelModal.classList.remove('hidden');
      handleSavedGameChangedElsewhere();
      expect(dom.otherTabModal.classList.contains('hidden')).toBe(false);

      leaveForOtherTab();

      [
        dom.nextLevelModal,
        dom.gameOverModal,
        dom.congratsModal,
        dom.confirmHomeModal,
        dom.otherTabModal,
      ].forEach(dialog => {
        expect(dialog.classList.contains('hidden')).toBe(true);
      });
    });

    test('win, then Home, then Continue starts the next level', () => {
      startGame();
      expect(gameState.level).toBe(1);

      // Simulate level 1 win: board locked, Level Complete modal open, next level saved
      gameState.levelComplete = true;
      dom.nextLevelModal.classList.remove('hidden');
      // showMenu() reads the save to decide whether to offer Continue, so the
      // mock value must survive that read; the afterEach in this block resets it.
      storageMock.loadGameProgress.mockReturnValue({
        level: 2,
        lives: INITIAL_LIVES,
        score: 0,
        totalScore: 100,
        movesLeft: mockLevels[1].moves,
        timer: mockLevels[1].timer,
        objectives: { betaLeft: 3 },
        boardState: null,
      });

      showMenu();
      expect(dom.nextLevelModal.classList.contains('hidden')).toBe(true);

      continueGame();
      expect(gameState.level).toBe(2);
      expect(gameState.levelComplete).toBe(false);
    });
  });

  describe('setTimerMode', () => {
    test.each(['unknown', 'toString'])('leaves gameState.timerMode unchanged and saves nothing for unknown mode %s', (mode) => {
      gameState.timerMode = 'normal';

      setTimerMode(mode);

      expect(gameState.timerMode).toBe('normal');
      expect(storageMock.saveTimerMode).not.toHaveBeenCalled();
    });

    test('sets gameState.timerMode to extra and calls saveTimerMode', () => {
      gameState.timerMode = 'normal';

      setTimerMode('extra');

      expect(gameState.timerMode).toBe('extra');
      expect(storageMock.saveTimerMode).toHaveBeenCalledTimes(1);
      expect(storageMock.saveTimerMode).toHaveBeenCalledWith('extra');
    });
  });
});
