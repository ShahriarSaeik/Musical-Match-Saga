// levelOutcomes.js - Handles win/lose outcomes for levels
import { gameState } from './gameState.js';
import { LEVELS } from './levels.js';
import { getHighScore, saveHighScore, saveHighestLevel, saveLevelStart } from './storage.js';
import { announce, formatScore } from './utils.js';
import { reportSaveFailureOnce, clearProgressOrReport } from './saveFailureNotice.js';
import { stopTimer } from './timer.js';
import { MOVE_BONUS, TIME_BONUS } from './constants.js';
import { updateLivesDisplay, updateScoreDisplay, updateTotalScoreDisplay } from './ui.js';

// The Best Score from when the current game started. Best Score is now saved
// after every level won, so by the end of a game it already holds this run's
// score. This lets Game Over and Congratulations still say "New best score!".
let bestScoreAtStart = null;

export function resetBestScoreAtStart() {
    bestScoreAtStart = null;
}

// Call before saving a score. A new game starts at level 1, and nothing in a
// game changes the saved best before its first level win, so level 1 refreshes it.
function rememberBestScore() {
    if (bestScoreAtStart === null || gameState.level === 1) {
        bestScoreAtStart = getHighScore();
    }
}

// Show the "New best score!" line of a result modal only when a record was set.
function toggleNewBest(id, isNewBest) {
    const line = document.getElementById(id);
    if (line) line.classList.toggle('hidden', !isNewBest);
}

const WIN_CELEBRATION_NOTES = ['🎵', '🎶', '🎵', '🎶', '🎼', '🎵', '🎶', '✨'];
const FINAL_CELEBRATION_NOTES = ['🎵', '🎶', '🎼', '✨', '🎉', '🎵', '🎶', '🎺', '🎻', '🎹', '🎶', '🎵', '✨', '🎉'];

function prefersReducedMotion() {
    return typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function launchWinCelebration(isFinalLevel) {
    if (typeof document === 'undefined' || !document.body || prefersReducedMotion()) return;

    const symbols = isFinalLevel ? FINAL_CELEBRATION_NOTES : WIN_CELEBRATION_NOTES;
    const container = document.createElement('div');
    container.className = `win-celebration${isFinalLevel ? ' win-celebration-final' : ''}`;
    container.setAttribute('aria-hidden', 'true');

    const baseDurationMs = isFinalLevel ? 1250 : 1000;
    const stepDelayMs = isFinalLevel ? 35 : 40;
    const totalCleanupMs = baseDurationMs + symbols.length * stepDelayMs + 100;

    symbols.forEach((symbol, index) => {
        const note = document.createElement('span');
        note.className = 'win-celebration-note';
        note.textContent = symbol;
        const spread = symbols.length > 1 ? index / (symbols.length - 1) : 0.5;
        const leftPct = (isFinalLevel ? 12 : 20) + spread * (isFinalLevel ? 76 : 60);
        const driftPx = (index % 2 === 0 ? -1 : 1) * (14 + (index % 3) * 10);
        note.style.left = `${leftPct.toFixed(1)}%`;
        note.style.animationDelay = `${index * stepDelayMs}ms`;
        note.style.setProperty('--drift-x', `${driftPx}px`);
        container.appendChild(note);
    });

    document.body.appendChild(container);

    let remaining = symbols.length;
    let timerId = null;
    const cleanup = () => {
        if (timerId !== null) {
            window.clearTimeout(timerId);
            timerId = null;
        }
        container.remove();
    };

    container.addEventListener('animationend', (event) => {
        event.target?.remove?.();
        remaining -= 1;
        if (remaining <= 0) cleanup();
    });

    timerId = window.setTimeout(cleanup, totalCleanupMs);
}

// Adds points for moves and seconds left to the score and total score, and updates the display.
function applyWinBonus() {
    const movesLeft = Math.max(0, Number(gameState.movesLeft) || 0);
    // No time bonus when the timer is off
    const timerOff = gameState.timerMode === 'off';
    const timeLeft = timerOff ? 0 : Math.max(0, Number(gameState.timer) || 0);
    const moveBonus = movesLeft * MOVE_BONUS;
    const timeBonus = timeLeft * TIME_BONUS;
    const total = moveBonus + timeBonus;
    gameState.score += total;
    gameState.totalScore += total;

    const scoreEl = document.getElementById('scoreDisplay');
    const totalEl = document.getElementById('totalScoreDisplay');
    if (scoreEl) updateScoreDisplay(scoreEl, gameState.score);
    if (totalEl) updateTotalScoreDisplay(totalEl, gameState.totalScore);
}

export function handleLevelWin() {
    gameState.levelComplete = true;
    gameState.timerActive = false;
    stopTimer(gameState);
    const isFinalLevel = gameState.level >= LEVELS.length;
    applyWinBonus();
    // gameState.totalScore is already kept live in sync with each
    // match's score gain (see boardController.js's
    // updateScoreAndObjectives), so it already includes gameState.score.
    // Save the best score after every level won, not only the last. It is
    // saved silently: only the final results announce a new best.
    rememberBestScore();
    if (!saveHighScore(gameState.totalScore).saved) reportSaveFailureOnce();

    if (isFinalLevel) {
        const finalScore = gameState.totalScore;
        gameState.score = 0;

        // The score is already saved, so compare with the best from the start.
        const isNewBest = finalScore > bestScoreAtStart;
        resetBestScoreAtStart();
        if (!saveHighestLevel(LEVELS.length).saved) reportSaveFailureOnce();
        clearProgressOrReport();
        // The game is over, so there is no save for useThisTab() to re-apply.
        gameState.levelEndSave = null;

        const congratsModal = document.getElementById('congratsModal');
        const congratsFinalScore = document.getElementById('congratsFinalScore');
        if (congratsFinalScore) {
            congratsFinalScore.textContent = `Total Score: ${formatScore(finalScore)}`;
        }
        toggleNewBest('congratsNewBest', isNewBest);
        if (congratsModal) congratsModal.classList.remove('hidden');
        launchWinCelebration(true);
        announce(isNewBest
            ? `Congratulations! You completed all levels. New best score: ${formatScore(finalScore)}!`
            : `Congratulations! You completed all levels with a total score of ${formatScore(finalScore)}.`);
        return;
    }

    // Save before showing the modal, so leaving now resumes the next level.
    // Keep the live state on the completed level until Next Level is pressed.
    if (!saveHighestLevel(gameState.level).saved) reportSaveFailureOnce();
    if (!saveLevelStart(gameState.level + 1, gameState.lives, gameState.totalScore, gameState.timerMode)) reportSaveFailureOnce();
    // Remember what the result dialog saved, so useThisTab() can re-apply it;
    // autoSaveProgress() does nothing once levelComplete is true.
    gameState.levelEndSave = { level: gameState.level + 1, lives: gameState.lives, totalScore: gameState.totalScore };

    // Show next level modal and ensure Next Level button is visible
    const nextLevelModal = document.getElementById('nextLevelModal');
    const nextLevelTitle = document.getElementById('nextLevelTitle');
    if (nextLevelTitle) {
        nextLevelTitle.textContent = `Level ${gameState.level} complete!`;
    }
    const confirmNextLevelBtn = document.getElementById('confirmNextLevelBtn');
    const levelScore = document.getElementById('levelScore');
    if (levelScore) {
        levelScore.textContent = `Score: ${formatScore(gameState.score)}`;
        levelScore.classList.remove('hidden');
    }
    if (nextLevelModal) nextLevelModal.classList.remove('hidden');
    if (confirmNextLevelBtn) confirmNextLevelBtn.classList.remove('hidden');
    launchWinCelebration(false);
    announce(`Level ${gameState.level} complete! Score: ${formatScore(gameState.score)}. Ready for the next challenge.`);
}

export function handleLevelLose(restartContainer, restartBtn, nextLevelBtn) {
    gameState.levelComplete = true;
    gameState.timerActive = false;
    stopTimer(gameState);

    // Decrement lives and update display
    if (Number.isFinite(gameState.lives) && gameState.lives > 0) {
        gameState.lives--;
        const livesDisplay = document.getElementById('livesDisplay');
        if (livesDisplay) {
            updateLivesDisplay(livesDisplay, gameState.lives);
        }
    }

    // If out of lives, show game over modal instead of restart modal
    if (gameState.lives <= 0) {
        const level = gameState.level;
        // gameState.totalScore already includes gameState.score — see the
        // matching comment in handleLevelWin above.
        const finalScore = gameState.totalScore;
        gameState.score = 0;

        // Save the score if it's a record. Earlier levels may have saved it
        // already, so compare with the best from when the game started.
        rememberBestScore();
        if (!saveHighScore(finalScore).saved) reportSaveFailureOnce();
        const isNewBest = finalScore > bestScoreAtStart;
        resetBestScoreAtStart();
        clearProgressOrReport();
        // The game is over, so there is no save for useThisTab() to re-apply.
        gameState.levelEndSave = null;

        const gameOverModal = document.getElementById('gameOverModal');
        const gameOverFinalScore = document.getElementById('gameOverFinalScore');
        if (gameOverFinalScore) {
            gameOverFinalScore.textContent = `Total Score: ${formatScore(finalScore)}`;
        }
        const gameOverLevel = document.getElementById('gameOverLevel');
        if (gameOverLevel) {
            gameOverLevel.textContent = `You reached level ${level} of ${LEVELS.length}`;
        }
        toggleNewBest('gameOverNewBest', isNewBest);
        if (gameOverModal) {
            gameOverModal.classList.remove('hidden');
        }
        announce(isNewBest
            ? `Game over on level ${level}. New best score: ${formatScore(finalScore)}!`
            : `Game over on level ${level}. You've run out of lives. Total score: ${formatScore(finalScore)}.`);
        return;
    }

    // totalScore includes the current attempt's score. Discard that attempt
    // before saving or retrying, while preserving the completed levels' total.
    gameState.totalScore = Math.max(0, gameState.totalScore - gameState.score);
    gameState.score = 0;
    const scoreEl = document.getElementById('scoreDisplay');
    const totalEl = document.getElementById('totalScoreDisplay');
    if (scoreEl) updateScoreDisplay(scoreEl, gameState.score);
    if (totalEl) updateTotalScoreDisplay(totalEl, gameState.totalScore);
    if (!saveLevelStart(gameState.level, gameState.lives, gameState.totalScore, gameState.timerMode)) reportSaveFailureOnce();
    // Remember what the result dialog saved, so useThisTab() can re-apply it;
    // autoSaveProgress() does nothing once levelComplete is true.
    gameState.levelEndSave = { level: gameState.level, lives: gameState.lives, totalScore: gameState.totalScore };

    // Toggle UI elements for restart
    if (restartContainer) {
        restartContainer.classList.remove('hidden');
    }
    if (restartBtn) {
        restartBtn.classList.remove('hidden');
    }
    if (nextLevelBtn) {
        nextLevelBtn.classList.add('hidden');
    }
    announce(`Level failed. You have ${gameState.lives} ${gameState.lives === 1 ? 'life' : 'lives'} remaining.`);
}
