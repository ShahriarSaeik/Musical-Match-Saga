// script.test.js - Tests for the entry point, src/script.js (#163)
//
// Loads the real index.html body, mocks gameController.js, then starts
// script.js the way the browser does (DOMContentLoaded) and checks that
// every menu and modal button is wired to the right controller function
// or shows and hides the right modal.

import fs from 'fs';
import path from 'path';
import { canSave } from '../src/storage.js';
import { gameState } from '../src/gameState.js';
import * as timer from '../src/timer.js';

jest.mock('../src/storage.js', () => ({
  ...jest.requireActual('../src/storage.js'),
  canSave: jest.fn(() => true),
}));

jest.mock('../src/gameController.js', () => ({
  showMenu: jest.fn(),
  hideGameOver: jest.fn(),
  startGame: jest.fn(),
  continueGame: jest.fn(),
  restartLevel: jest.fn(),
  nextLevel: jest.fn(),
  goHome: jest.fn(),
  restartGameFromBeginning: jest.fn(),
  handleSavedGameChangedElsewhere: jest.fn(),
  setTimerMode: jest.fn(),
  useThisTab: jest.fn(),
  leaveForOtherTab: jest.fn(),
  restartTimerForLevel: jest.fn(),
  autoSaveProgress: jest.fn(),
}));

let gc;

function loadRealPage() {
  const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
  const body = html.match(/<body>([\s\S]*)<\/body>/)[1];
  document.body.innerHTML = body;
}

function byId(id) {
  return document.getElementById(id);
}

function isHidden(id) {
  return byId(id).classList.contains('hidden');
}

function storageEvent(key) {
  const event = new Event('storage');
  event.key = key;
  return event;
}

function setDocumentHidden(hidden) {
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => hidden,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('index.html initial state', () => {
  test('starts in home mode with title visible, save-dependent controls hidden until ready, and noscript fallback', () => {
    const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
    const initialDocument = new DOMParser().parseFromString(html, 'text/html');
    const container = initialDocument.querySelector('.container');
    const homeTop = initialDocument.querySelector('.home-top');
    const homeBottom = initialDocument.querySelector('.home-bottom');
    const noscript = initialDocument.querySelector('noscript');
    const noscriptStylesheet = initialDocument.querySelector('noscript link[rel="stylesheet"]');
    const noscriptCss = fs.readFileSync(
      path.resolve(__dirname, '..', 'styles/noscript.css'),
      'utf8'
    );

    expect(container.classList.contains('home-active')).toBe(true);
    expect(container.classList.contains('game-active')).toBe(false);
    expect(homeTop.classList.contains('hidden')).toBe(false);
    expect(homeBottom.classList.contains('menu-loading')).toBe(true);
    expect(initialDocument.getElementById('highScoreDisplay').classList.contains('hidden')).toBe(false);
    expect(initialDocument.getElementById('highestLevelDisplay').classList.contains('hidden')).toBe(false);
    expect(noscript.textContent).toContain('Musical Match Saga needs JavaScript');
    expect(noscriptStylesheet?.getAttribute('href')).toBe('styles/noscript.css');
    expect(noscriptCss).toMatch(/\.home-bottom[\s\S]*\.menu[\s\S]*display:\s*none/);
    expect(html).not.toMatch(/\sstyle\s*=/i);
    expect(html).not.toMatch(/<style(?:\s|>)/i);
  });
});

describe('script.js entry point', () => {
  const initCalls = {};

  beforeAll(async () => {
    loadRealPage();
    // jsdom renders <dialog>, but does not implement its open/close methods.
    const dialog = byId('confirmRestartGameDialog');
    if (dialog) {
      dialog.showModal = () => { dialog.open = true; };
      dialog.close = (value = '') => {
        dialog.open = false;
        dialog.returnValue = value;
        dialog.dispatchEvent(new Event('close'));
      };
    }
    gc = await import('../src/gameController.js');
    await import('../src/script.js');
    document.dispatchEvent(new Event('DOMContentLoaded'));
    initCalls.showMenu = gc.showMenu.mock.calls.length;
    initCalls.setTimerModeArgs = gc.setTimerMode.mock.calls.map((call) => call[0]);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    canSave.mockReturnValue(true);
  });

  test('init shows the menu and applies the stored timer mode', () => {
    expect(initCalls.showMenu).toBe(1);
    expect(initCalls.setTimerModeArgs).toEqual(['normal']);
    expect(byId('timerModeSelect').value).toBe('normal');
  });

  test('Play starts a game and Continue continues one', () => {
    byId('playBtn').click();
    expect(gc.startGame).toHaveBeenCalledTimes(1);
    byId('continueBtn').click();
    expect(gc.continueGame).toHaveBeenCalledTimes(1);
  });

  test('Restart Game asks first, with a safe default and focus restored on cancel', () => {
    const trigger = byId('restartGameBtn');
    trigger.classList.remove('hidden');
    trigger.click();
    expect(gc.restartGameFromBeginning).not.toHaveBeenCalled();

    const dialog = byId('confirmRestartGameDialog');
    const cancel = byId('keepProgressBtn');
    expect(dialog.open).toBe(true);
    expect(document.activeElement).toBe(cancel);

    cancel.click();
    expect(dialog.open).toBe(false);
    expect(gc.restartGameFromBeginning).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);
  });

  test('only Start again restarts the game from the beginning', () => {
    byId('restartGameBtn').click();
    byId('startAgainBtn').click();
    expect(byId('confirmRestartGameDialog').open).toBe(false);
    expect(gc.restartGameFromBeginning).toHaveBeenCalledTimes(1);
  });

  test('How to Play opens its modal and the close button hides it', () => {
    byId('howToPlayBtn').click();
    expect(isHidden('howToPlayModal')).toBe(false);
    byId('closeHowToPlay').click();
    expect(isHidden('howToPlayModal')).toBe(true);
  });

  test('restart modal buttons restart the level or hide the modal', () => {
    byId('confirmRestartBtn').click();
    expect(gc.restartLevel).toHaveBeenCalledTimes(1);

    byId('restartLevelModal').classList.remove('hidden');
    byId('cancelRestartBtn').click();
    expect(isHidden('restartLevelModal')).toBe(true);

    byId('restartLevelModal').classList.remove('hidden');
    byId('closeRestartModal').click();
    expect(isHidden('restartLevelModal')).toBe(true);
  });

  test('next level modal buttons move on or go to the menu', () => {
    byId('nextLevelModal').classList.remove('hidden');
    byId('confirmNextLevelBtn').click();
    expect(gc.nextLevel).toHaveBeenCalledTimes(1);

    byId('nextLevelModal').classList.remove('hidden');
    byId('nextLevelHomeBtn').click();
    expect(gc.goHome).toHaveBeenCalledTimes(1);
  });

  test('game over modal buttons play again or go to the menu', () => {
    byId('gameOverPlayAgainBtn').click();
    expect(gc.hideGameOver).toHaveBeenCalledTimes(1);
    expect(gc.startGame).toHaveBeenCalledTimes(1);

    byId('gameOverHomeBtn').click();
    expect(gc.hideGameOver).toHaveBeenCalledTimes(2);
    expect(gc.showMenu).toHaveBeenCalledTimes(1);
  });

  test('Keep Going saves the current board through autoSaveProgress', () => {
    byId('keepGoingModal').classList.remove('hidden');
    byId('keepGoingKeepBtn').click();
    expect(gc.autoSaveProgress).toHaveBeenCalledTimes(1);
  });

  test('congratulations modal buttons play again or go to the menu', () => {
    byId('congratsModal').classList.remove('hidden');
    byId('congratsPlayAgainBtn').click();
    expect(isHidden('congratsModal')).toBe(true);
    expect(gc.startGame).toHaveBeenCalledTimes(1);

    byId('congratsHomeBtn').click();
    expect(isHidden('congratsModal')).toBe(true);
    expect(gc.showMenu).toHaveBeenCalledTimes(1);
  });

  test('other tab modal buttons pick a tab', () => {
    byId('otherTabUseThisBtn').click();
    expect(gc.useThisTab).toHaveBeenCalledTimes(1);
    byId('otherTabGoHomeBtn').click();
    expect(gc.leaveForOtherTab).toHaveBeenCalledTimes(1);
  });

  test('changing the timer setting applies the new mode', () => {
    const select = byId('timerModeSelect');
    select.value = 'extra';
    select.dispatchEvent(new Event('change'));
    expect(gc.setTimerMode).toHaveBeenCalledWith('extra');
  });

  test('Home goes straight home when the board is not showing', () => {
    byId('homeBtn').click();
    expect(gc.goHome).toHaveBeenCalledTimes(1);
    expect(isHidden('confirmHomeModal')).toBe(true);
  });

  test('Home asks first while a game is showing, and Cancel backs out', () => {
    byId('game-board-container').classList.remove('hidden');
    byId('homeBtn').click();
    expect(isHidden('confirmHomeModal')).toBe(false);
    expect(gc.goHome).not.toHaveBeenCalled();

    byId('cancelHomeBtn').click();
    expect(isHidden('confirmHomeModal')).toBe(true);
    expect(gc.goHome).not.toHaveBeenCalled();
    byId('game-board-container').classList.add('hidden');
  });

  test('confirming the Home modal goes home', () => {
    byId('game-board-container').classList.remove('hidden');
    byId('homeBtn').click();
    byId('confirmHomeBtn').click();
    expect(gc.goHome).toHaveBeenCalledTimes(1);
    expect(isHidden('confirmHomeModal')).toBe(true);
    byId('game-board-container').classList.add('hidden');
  });

  test('Home dialog does not promise a save when storage is blocked', () => {
    canSave.mockReturnValue(false);
    byId('game-board-container').classList.remove('hidden');
    byId('homeBtn').click();
    expect(byId('confirmHomeText').textContent).toBe("Your browser is blocking storage, so your progress won't be saved.");
    expect(byId('confirmHomeBtn').textContent).toBe('Go home');

    byId('cancelHomeBtn').click();
    byId('game-board-container').classList.add('hidden');
  });

  test('Home dialog says progress will be saved when going home', () => {
    canSave.mockReturnValue(true);
    byId('game-board-container').classList.remove('hidden');
    byId('homeBtn').click();
    expect(byId('confirmHomeText').textContent).toBe("We'll save your progress so you can carry on later.");
    expect(byId('confirmHomeBtn').textContent).toBe('Save and go home');

    byId('cancelHomeBtn').click();
    byId('game-board-container').classList.add('hidden');
  });

  test('Home dialog text resets after reopening when storage works again', () => {
    byId('game-board-container').classList.remove('hidden');

    canSave.mockReturnValue(false);
    byId('homeBtn').click();
    expect(byId('confirmHomeText').textContent).toBe("Your browser is blocking storage, so your progress won't be saved.");
    expect(byId('confirmHomeBtn').textContent).toBe('Go home');
    byId('cancelHomeBtn').click();

    canSave.mockReturnValue(true);
    byId('homeBtn').click();
    expect(byId('confirmHomeText').textContent).toBe("We'll save your progress so you can carry on later.");
    expect(byId('confirmHomeBtn').textContent).toBe('Save and go home');

    byId('cancelHomeBtn').click();
    byId('game-board-container').classList.add('hidden');
  });

  test('a saved game changed in another tab is handled', () => {
    window.dispatchEvent(storageEvent('musicalMatchSaga'));
    expect(gc.handleSavedGameChangedElsewhere).toHaveBeenCalledTimes(1);

    window.dispatchEvent(storageEvent('someOtherKey'));
    expect(gc.handleSavedGameChangedElsewhere).toHaveBeenCalledTimes(1);

    window.dispatchEvent(storageEvent(null));
    expect(gc.handleSavedGameChangedElsewhere).toHaveBeenCalledTimes(2);
  });

  describe('pausing the timer when the tab is hidden', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      // Ensure the tab is visible and clear pausedByVisibility before stopping the timer.
      setDocumentHidden(false);
      delete document.hidden;
      jest.useRealTimers();
      timer.stopTimer(gameState);
      gameState.timer = 0;
      gameState.timerActive = false;
      gameState.timerPaused = false;
      gameState.levelComplete = false;
      byId('game-board-container').classList.add('hidden');
      byId('confirmHomeModal').classList.add('hidden');
    });

    test('during a level, hiding the tab stops the countdown, and showing it again resumes from the same number of seconds', () => {
      byId('game-board-container').classList.remove('hidden');
      gameState.levelComplete = false;
      gameState.timerActive = true;
      gameState.timer = 15;
      timer.startTimer(gameState, byId('timerDisplay'), jest.fn());

      jest.advanceTimersByTime(2000);
      expect(gameState.timer).toBe(13);

      setDocumentHidden(true);
      jest.advanceTimersByTime(10000);
      expect(gameState.timer).toBe(13);
      expect(byId('timerDisplay').textContent).toBe('Time: 13s');

      setDocumentHidden(false);
      expect(gameState.timer).toBe(13);

      jest.advanceTimersByTime(1000);
      expect(gameState.timer).toBe(12);
      expect(byId('timerDisplay').textContent).toBe('Time: 12s');
    });

    test('on the home screen, hiding and showing the tab does nothing', () => {
      const pauseSpy = jest.spyOn(timer, 'pauseTimer');
      const resumeSpy = jest.spyOn(timer, 'resumeTimer');
      try {
        byId('game-board-container').classList.add('hidden');
        gameState.levelComplete = false;
        gameState.timerActive = false;
        gameState.timerPaused = false;
        gameState.timer = 15;

        setDocumentHidden(true);
        jest.advanceTimersByTime(5000);
        expect(pauseSpy).not.toHaveBeenCalled();
        expect(gameState.timerPaused).toBe(false);
        expect(gameState.timerActive).toBe(false);
        expect(gameState.timer).toBe(15);

        setDocumentHidden(false);
        jest.advanceTimersByTime(5000);
        expect(resumeSpy).not.toHaveBeenCalled();
        expect(gameState.timerPaused).toBe(false);
        expect(gameState.timerActive).toBe(false);
        expect(gameState.timer).toBe(15);
      } finally {
        pauseSpy.mockRestore();
        resumeSpy.mockRestore();
      }
    });

    test('after the level has ended, showing the tab does not restart the timer', () => {
      byId('game-board-container').classList.remove('hidden');
      gameState.levelComplete = false;
      gameState.timerActive = true;
      gameState.timer = 15;
      timer.startTimer(gameState, byId('timerDisplay'), jest.fn());

      setDocumentHidden(true);
      expect(gameState.timerPaused).toBe(true);

      gameState.levelComplete = true;
      setDocumentHidden(false);
      expect(gameState.timerPaused).toBe(true);

      jest.advanceTimersByTime(5000);
      expect(gameState.timer).toBe(15);
    });

    test('with a dialog open, hiding and showing the tab does not start the timer', () => {
      byId('game-board-container').classList.remove('hidden');
      gameState.levelComplete = false;
      gameState.timerActive = true;
      gameState.timer = 15;
      timer.startTimer(gameState, byId('timerDisplay'), jest.fn());

      // Opening the Home confirmation dialog pauses the timer via pauseTimerForModal.
      byId('homeBtn').click();
      expect(isHidden('confirmHomeModal')).toBe(false);
      expect(gameState.timerActive).toBe(false);

      setDocumentHidden(true);
      jest.advanceTimersByTime(5000);
      expect(gameState.timer).toBe(15);
      expect(gameState.timerActive).toBe(false);
      expect(gameState.timerPaused).toBe(false);

      setDocumentHidden(false);
      jest.advanceTimersByTime(5000);
      expect(gameState.timer).toBe(15);
      expect(gameState.timerActive).toBe(false);

      // Closing the dialog resumes the timer.
      byId('cancelHomeBtn').click();
      jest.advanceTimersByTime(1000);
      expect(gameState.timer).toBe(14);
    });

    test('closing the Home window after an other-tab change restarts the cleared interval', () => {
      jest.useFakeTimers();
      try {
        byId('game-board-container').classList.remove('hidden');
        gameState.levelComplete = false;
        gameState.timerActive = true;
        gameState.timer = 15;
        timer.startTimer(gameState, byId('timerDisplay'), jest.fn());

        // Home pauses the countdown; the other-tab handler then stops the interval.
        byId('homeBtn').click();
        expect(gameState.modalTimerPaused).toBe(true);
        timer.stopTimer(gameState);

        // Closing the Home window must hand control back to the controller,
        // which starts the interval again.
        byId('cancelHomeBtn').click();
        expect(gc.restartTimerForLevel).toHaveBeenCalledTimes(1);
        expect(gameState.timerActive).toBe(true);
        expect(gameState.modalTimerPaused).toBe(false);
      } finally {
        jest.useRealTimers();
        timer.stopTimer(gameState);
      }
    });
  });
});
