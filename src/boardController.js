
// boardController.js - Handles board swapping and match resolution logic
import { swapCellContents, scoreForMatch } from './game.js';
import { getLevelConfig } from './levels.js';
import {
  findMatches,
  dropAndRefill,
  hasPossibleMoves,
  updateCellClass,
  getSafeSymbol,
  getCellGrid,
  getTileData,
  setTileData,
  createTile,
  getSpecialForMatch,
  prefersReducedMotion,
  clearDropClasses
} from './board.js';
import { updateMovesDisplay, updateScoreDisplay, updateObjectiveCounters, updateTotalScoreDisplay } from './ui.js';
import { gameState, setSelectedCell } from './gameState.js';
import {
  BOARD_SIZE,
  SYMBOLS,
  SYMBOL_TO_NAME,
  SPECIAL_TYPES,
  SPECIAL_TO_LABEL,
  SPECIAL_BONUS,
  SPECIAL_TILE_BONUS,
  MATCH_CLEAR_DURATION_MS,
  TILE_DROP_DURATION_MS
} from './constants.js';
import { wireUpCellEvents } from './events.js';
import { boardEventHandlers } from './boardEventHandlers.js';
import { autoSaveProgress } from './gameController.js';
import { readStore } from './storage.js';
import { announce } from './utils.js';
import { pauseTimerForModal, resumeTimerAfterModal } from './timer.js';

// These will be injected from script.js
let gameBoard, movesDisplay, scoreDisplay, totalScoreDisplay;

/**
 * Injects DOM and UI dependencies for the board controller.
 * @param {Object} deps
 */
export function setBoardControllerDeps(deps) {
  gameBoard = deps.gameBoard;
  movesDisplay = deps.movesDisplay;
  scoreDisplay = deps.scoreDisplay;
  totalScoreDisplay = deps.totalScoreDisplay;
}

function getGroupCells(group) {
  return Array.isArray(group) ? group : (group?.cells || []);
}

function getAllBoardCells() {
  if (!gameBoard) return [];
  const cells = Array.from(gameBoard.querySelectorAll('.cell'));
  return cells.length > 0 ? cells : Array.from(gameBoard.children);
}

function findCellPosition(cellGrid, target) {
  for (let row = 0; row < cellGrid.length; row++) {
    const rowCells = cellGrid[row] || [];
    for (let col = 0; col < rowCells.length; col++) {
      if (rowCells[col] === target) return { row, col };
    }
  }
  return null;
}

/**
 * Expands a set of matched/triggered cells by activating any special pieces
 * and chaining into additional specials hit along the way.
 */
function collectSpecialClears(initialCells, initialQueue, cellGrid, allCells, preActivated = []) {
  const cellsToClear = new Set(initialCells);
  const activatedSet = new Set(preActivated);
  const activatedSpecials = [];
  const queue = [...initialQueue];

  while (queue.length > 0) {
    const item = queue.shift();
    const cell = item.cell || item;
    if (!cell || activatedSet.has(cell)) continue;

    const tile = getTileData(cell);
    const special = item.special || tile.special;
    if (!special) continue;

    activatedSet.add(cell);
    const pos = findCellPosition(cellGrid, cell);
    activatedSpecials.push({
      cell,
      symbol: tile.symbol,
      special,
      row: pos?.row ?? 0,
      col: pos?.col ?? 0
    });

    const affected = [];
    if (special === 'board-clear') {
      allCells.forEach(c => {
        if (getTileData(c).symbol) affected.push(c);
      });
    } else if (special === 'cross-clear') {
      if (pos) {
        (cellGrid[pos.row] || []).forEach(c => { if (c) affected.push(c); });
        cellGrid.forEach(rowCells => { if (rowCells[pos.col]) affected.push(rowCells[pos.col]); });
      }
    } else if (special === SPECIAL_TYPES.ROW_CLEAR) {
      if (pos) {
        (cellGrid[pos.row] || []).forEach(c => { if (c) affected.push(c); });
      }
    } else if (special === SPECIAL_TYPES.COL_CLEAR) {
      if (pos) {
        cellGrid.forEach(rowCells => { if (rowCells[pos.col]) affected.push(rowCells[pos.col]); });
      }
    } else if (special === SPECIAL_TYPES.COLOR_BOMB) {
      const targetSymbol = item.targetSymbol ?? tile.symbol;
      affected.push(cell);
      if (targetSymbol) {
        allCells.forEach(c => {
          if (getTileData(c).symbol === targetSymbol) affected.push(c);
        });
      }
    }

    for (const affCell of affected) {
      if (!affCell) continue;
      cellsToClear.add(affCell);
      if (!activatedSet.has(affCell) && getTileData(affCell).special) {
        queue.push({ cell: affCell });
      }
    }
  }

  return { cellsToClear, activatedSpecials };
}


/**
 * Attempts to swap two cells and resolve matches if valid.
 * @param {HTMLElement} sourceCell
 * @param {HTMLElement} targetCell
 */
export async function trySwap(sourceCell, targetCell) {
  if (gameState.isResolving || gameState.levelComplete || !gameState.timerActive || gameState.movesLeft <= 0) return;
  gameState.isResolving = true;

  try {
    // Clear any tap selection, including a stale copy no longer in gameState
    gameBoard.querySelectorAll('.selected').forEach(el => {
      el.classList.remove('selected');
      el.removeAttribute('aria-pressed');
    });
    setSelectedCell(null);

    const swapResult = await swapAndCheckMatch(sourceCell, targetCell);
    if (gameState.levelComplete) return;

    if (swapResult) {
      const result = await resolveAllMatchesAndDrop(swapResult);
      if (gameState.levelComplete) return;
      const { scoreGained, matchedCounts, config } = result;
      updateScoreAndObjectives(scoreGained, matchedCounts, config);

      // Auto-save progress after each valid move
      autoSaveProgress();

      if (checkWinCondition(config)) {
        await wait(250); // Animation delay for match clear
        if (gameState.levelComplete) return;
        const { handleLevelWin } = await import('./levelOutcomes.js');
        if (!gameState.levelComplete) handleLevelWin();
        return;
      }
    }

    // Timeout also applies to a reverted swap. A valid last-second move
    // gets its win check first, even when it used the final move.
    const timedOut = gameState.timerMode !== 'off' && gameState.timer <= 0;
    if (gameState.movesLeft <= 0 || timedOut) {
      if (!timedOut && !isKeepGoingUsed()) {
        gameState.modalWasRunning = pauseTimerForModal(gameState);
        showKeepGoingModal();
        return;
      }
      const { handleLevelLose } = await import('./levelOutcomes.js');
      if (gameState.levelComplete) return;
      const restartLevelModal = document.getElementById('restartLevelModal');
      const confirmRestartBtn = document.getElementById('confirmRestartBtn');
      const confirmNextLevelBtn = document.getElementById('confirmNextLevelBtn');
      handleLevelLose(restartLevelModal, confirmRestartBtn, confirmNextLevelBtn);
    }
  } finally {
    gameState.isResolving = false;
  }
}


/**
 * Swaps two cells, checks for a match or special swap, and reverts if invalid.
 * @param {HTMLElement} sourceCell
 * @param {HTMLElement} targetCell
 * @returns {Promise<{sourceCell: HTMLElement, targetCell: HTMLElement, specialSwap: boolean}|null>}
 */
async function swapAndCheckMatch(sourceCell, targetCell) {
  const sourceBefore = getTileData(sourceCell);
  const targetBefore = getTileData(targetCell);
  const isBothSpecial = Boolean(sourceBefore.special && targetBefore.special);
  const isColorBombSwap =
    (sourceBefore.special === SPECIAL_TYPES.COLOR_BOMB && Boolean(targetBefore.symbol)) ||
    (targetBefore.special === SPECIAL_TYPES.COLOR_BOMB && Boolean(sourceBefore.symbol));
  const specialSwap = isBothSpecial || isColorBombSwap;

  swapCellContents(sourceCell, targetCell);
  updateCellClass(sourceCell);
  updateCellClass(targetCell);
  await wait(180);
  if (gameState.levelComplete) return null;

  if (!specialSwap) {
    const matches = findMatches(gameBoard, BOARD_SIZE);
    const swappedInMatch = matches.some(group => {
      const cells = getGroupCells(group);
      return cells.includes(sourceCell) || cells.includes(targetCell);
    });
    if (matches.length === 0 || !swappedInMatch) {
      swapCellContents(sourceCell, targetCell);
      updateCellClass(sourceCell);
      updateCellClass(targetCell);
      return null;
    }
  }

  // Decrement movesLeft and update display for a valid swap
  gameState.movesLeft = Math.max(0, gameState.movesLeft - 1);
  updateMovesDisplay(movesDisplay, gameState.movesLeft);
  return { sourceCell, targetCell, specialSwap };
}

function chooseSpawnCell(cells, swapContext) {
  if (swapContext) {
    if (cells.includes(swapContext.targetCell)) return swapContext.targetCell;
    if (cells.includes(swapContext.sourceCell)) return swapContext.sourceCell;
  }
  return cells[Math.floor(cells.length / 2)];
}

function formatSpecialAnnouncement(specialInfo) {
  const name = SYMBOL_TO_NAME[specialInfo.symbol] || 'Tile';
  const label = SPECIAL_TO_LABEL[specialInfo.special] || specialInfo.special;
  return `${name} ${label}`;
}

function resolveSpecialSwapClears(sourceCell, targetCell, cellGrid, allCells) {
  const tileA = getTileData(sourceCell);
  const tileB = getTileData(targetCell);
  const initialCells = new Set([sourceCell, targetCell]);
  const queue = [];

  if (tileA.special === SPECIAL_TYPES.COLOR_BOMB && tileB.special === SPECIAL_TYPES.COLOR_BOMB) {
    queue.push({ cell: targetCell, special: 'board-clear' });
    const result = collectSpecialClears(initialCells, queue, cellGrid, allCells, [sourceCell]);
    return {
      ...result,
      bonusOverride: SPECIAL_BONUS[SPECIAL_TYPES.COLOR_BOMB] * 2
    };
  }

  if (tileA.special === SPECIAL_TYPES.COLOR_BOMB || tileB.special === SPECIAL_TYPES.COLOR_BOMB) {
    const bombCell = tileA.special === SPECIAL_TYPES.COLOR_BOMB ? sourceCell : targetCell;
    const otherCell = bombCell === sourceCell ? targetCell : sourceCell;
    const otherTile = getTileData(otherCell);
    queue.push({ cell: bombCell, special: SPECIAL_TYPES.COLOR_BOMB, targetSymbol: otherTile.symbol });
    if (otherTile.special) {
      queue.push({ cell: otherCell, special: otherTile.special });
    }
    return collectSpecialClears(initialCells, queue, cellGrid, allCells);
  }

  // Line-clear + line-clear swap: trigger a row+column cross clear at targetCell
  queue.push({ cell: targetCell, special: 'cross-clear' });
  const result = collectSpecialClears(initialCells, queue, cellGrid, allCells, [sourceCell]);
  return {
    ...result,
    bonusOverride: (SPECIAL_BONUS[tileA.special] || 30) + (SPECIAL_BONUS[tileB.special] || 30)
  };
}


/**
 * Resolves all matches, special piece activations, drops, combos, and reshuffles.
 * @param {{sourceCell: HTMLElement, targetCell: HTMLElement, specialSwap: boolean}} [swapContext]
 * @returns {Promise<{scoreGained: number, matchedCounts: Object, config: Object}>}
 */
async function resolveAllMatchesAndDrop(swapContext = null) {
  let scoreGained = 0;
  let chainCount = 0;
  const config = getLevelConfig(gameState.level);
  const matchedCounts = {};
  config.objectives.forEach(obj => { matchedCounts[obj.label] = 0; });

  let pendingSpecialSwap = Boolean(swapContext?.specialSwap);
  let matches = pendingSpecialSwap ? [] : findMatches(gameBoard, BOARD_SIZE);
  let currentSwapContext = swapContext;

  while (pendingSpecialSwap || matches.length > 0) {
    chainCount++;
    const cellGrid = getCellGrid(gameBoard, BOARD_SIZE);
    const allCells = getAllBoardCells();
    const spawnMap = new Map();
    const matchedCells = new Set();
    let waveMatchScore = 0;
    let specialResult;

    if (pendingSpecialSwap) {
      pendingSpecialSwap = false;
      specialResult = resolveSpecialSwapClears(
        currentSwapContext.sourceCell,
        currentSwapContext.targetCell,
        cellGrid,
        allCells
      );
      // Clear initialCells exclude matchedCells unless also matched; base bonus covers the swap activation.
    } else {
      for (const group of matches) {
        const cells = getGroupCells(group);
        const matchScore = scoreForMatch(cells.length);
        scoreGained += matchScore;
        waveMatchScore += matchScore;
        cells.forEach(cell => matchedCells.add(cell));

        const newSpecial = getSpecialForMatch(group);
        if (newSpecial) {
          const spawnCell = chooseSpawnCell(cells, currentSwapContext);
          const existing = spawnMap.get(spawnCell);
          if (!existing || newSpecial === SPECIAL_TYPES.COLOR_BOMB) {
            spawnMap.set(
              spawnCell,
              createTile(group.symbol || getTileData(spawnCell).symbol, newSpecial)
            );
          }
        }
      }

      const initialSpecialQueue = [];
      for (const cell of matchedCells) {
        if (getTileData(cell).special) {
          initialSpecialQueue.push({ cell });
        }
      }
      specialResult = collectSpecialClears(matchedCells, initialSpecialQueue, cellGrid, allCells);
    }

    currentSwapContext = null;

    const { cellsToClear, activatedSpecials, bonusOverride } = specialResult;
    let specialBonus = 0;
    if (activatedSpecials.length > 0) {
      if (typeof bonusOverride === 'number') {
        specialBonus += bonusOverride;
        // Include bonuses from any additional chained specials beyond the initial swap pair
        for (let i = 1; i < activatedSpecials.length; i++) {
          const chained = activatedSpecials[i];
          if (chained.special !== 'board-clear' && chained.special !== 'cross-clear') {
            specialBonus += SPECIAL_BONUS[chained.special] || 0;
          }
        }
      } else {
        for (const act of activatedSpecials) {
          specialBonus += SPECIAL_BONUS[act.special] || 0;
        }
      }

      let extraCleared = 0;
      for (const cell of cellsToClear) {
        if (!matchedCells.has(cell) && !spawnMap.has(cell) && getTileData(cell).symbol) {
          extraCleared++;
        }
      }
      specialBonus += extraCleared * SPECIAL_TILE_BONUS;
      scoreGained += specialBonus;
    }

    const reduceMotion = prefersReducedMotion();

    // Mark cleared cells and count them toward objectives (newly spawned specials stay on the board).
    const clearedCellsList = [];
    for (const cell of cellsToClear) {
      if (spawnMap.has(cell)) continue;
      clearedCellsList.push(cell);
      if (!reduceMotion) cell.classList.add('matched');
      const { symbol } = getTileData(cell);
      config.objectives.forEach(obj => {
        if (symbol === obj.symbol) matchedCounts[obj.label]++;
      });
    }

    const totalWavePoints = waveMatchScore + specialBonus;
    if (totalWavePoints > 0) {
      showScorePopup(totalWavePoints, clearedCellsList.length ? clearedCellsList : Array.from(cellsToClear));
    }

    const comboLevel = matches.length > 0 ? getComboLevel(matches, chainCount) : (chainCount > 1 ? chainCount : 1);
    const comboBonus = matches.length > 0 ? getComboBonus(matches, chainCount) : (chainCount > 1 ? chainCount * 20 : 0);
    if (comboBonus > 0) {
      scoreGained += comboBonus;
      showScorePopup(comboBonus, clearedCellsList.length ? clearedCellsList : Array.from(cellsToClear), 'combo', comboLevel);
    }

    // Build a single combined screen-reader announcement so nothing is overwritten.
    const announcementParts = [];
    if (comboBonus > 0) {
      announcementParts.push(`Combo times ${comboLevel}! Plus ${comboBonus} points.`);
    } else if (matches.length > 0 && waveMatchScore > 0) {
      const matchCount = matches.length;
      announcementParts.push(`${matchCount} match${matchCount > 1 ? 'es' : ''} found! Plus ${waveMatchScore} points.`);
    }
    if (activatedSpecials.length > 0) {
      const activatedDesc = activatedSpecials
        .map(s => (s.special === 'board-clear'
          ? 'Double clear all'
          : s.special === 'cross-clear'
            ? 'Cross line clear'
            : formatSpecialAnnouncement(s)))
        .join(', ');
      announcementParts.push(`${activatedDesc} activated! Plus ${specialBonus} bonus points.`);
    }
    if (spawnMap.size > 0) {
      for (const [cell, tile] of spawnMap.entries()) {
        const pos = findCellPosition(cellGrid, cell);
        const posText = pos ? ` at row ${pos.row + 1}, column ${pos.col + 1}` : '';
        announcementParts.push(`Special piece created: ${formatSpecialAnnouncement(tile)}${posText}.`);
      }
    }
    if (announcementParts.length > 0) {
      announce(announcementParts.join(' '));
    }

    if (!reduceMotion) {
      await wait(MATCH_CLEAR_DURATION_MS);
      if (gameState.levelComplete) return { scoreGained, matchedCounts, config };
    }

    for (const cell of cellsToClear) {
      cell.classList.remove('matched');
      if (spawnMap.has(cell)) {
        setTileData(cell, spawnMap.get(cell));
      } else {
        setTileData(cell, createTile('', null));
      }
    }

    dropAndRefill(gameBoard, BOARD_SIZE, SYMBOLS, getSafeSymbol);
    if (!reduceMotion) {
      await wait(TILE_DROP_DURATION_MS);
      clearDropClasses(gameBoard);
      if (gameState.levelComplete) return { scoreGained, matchedCounts, config };
    }
    wireUpCellEvents(
      gameBoard,
      BOARD_SIZE,
      boardEventHandlers.onDragStart,
      boardEventHandlers.onDrop,
      boardEventHandlers.onTouchStart,
      boardEventHandlers.onTouchEnd,
      boardEventHandlers.onActivate
    );

    matches = findMatches(gameBoard, BOARD_SIZE);
    if (matches.length === 0 && !hasPossibleMoves(gameBoard, BOARD_SIZE)) {
      const { reshuffleBoard } = await import('./board.js');
      if (gameState.levelComplete) return { scoreGained, matchedCounts, config };
      reshuffleBoard(gameBoard, BOARD_SIZE, SYMBOLS, getSafeSymbol, hasPossibleMoves, () => wireUpCellEvents(
        gameBoard,
        BOARD_SIZE,
        boardEventHandlers.onDragStart,
        boardEventHandlers.onDrop,
        boardEventHandlers.onTouchStart,
        boardEventHandlers.onTouchEnd,
        boardEventHandlers.onActivate
      ));
      break;
    }
  }
  return { scoreGained, matchedCounts, config };
}


/**
 * Updates the score, total score, and objectives after matches.
 * @param {number} scoreGained
 * @param {Object} matchedCounts
 * @param {Object} config
 */
function updateScoreAndObjectives(scoreGained, matchedCounts, config) {
  gameState.score += scoreGained;
  gameState.totalScore += scoreGained;
  updateScoreDisplay(scoreDisplay, gameState.score);
  updateTotalScoreDisplay(totalScoreDisplay, gameState.totalScore);
  config.objectives.forEach(obj => {
    const key = obj.label + 'Left';
    if (typeof gameState[key] !== 'number') gameState[key] = obj.count;
    if (matchedCounts[obj.label] > 0) {
      gameState[key] = Math.max(0, gameState[key] - matchedCounts[obj.label]);
    }
  });
  updateObjectiveCounters(document.getElementById('objective-counters'), config.objectives, gameState, true);
}


/**
 * Checks if all objectives are complete for the current level.
 * @param {Object} config
 * @returns {boolean}
 */
function checkWinCondition(config) {
  return config.objectives.every(obj => {
    const key = obj.label + 'Left';
    return gameState[key] === 0;
  });
}


/**
 * Waits for a specified number of milliseconds.
 * @param {number} ms
 * @returns {Promise<void>}
 */
function wait(ms) {
  return new Promise(res => setTimeout(res, ms));
}


/**
 * Returns the combo level for a match chain.
 * @param {Array} matches
 * @param {number} chainCount
 * @returns {number}
 */
function getComboLevel(matches, chainCount) {
  return Math.max(matches.length, chainCount);
}


/**
 * Calculates the combo bonus for a match chain.
 * @param {Array} matches
 * @param {number} chainCount
 * @returns {number}
 */
function getComboBonus(matches, chainCount) {
  let bonus = 0;
  if (matches.length > 1) {
    bonus += (matches.length - 1) * 20;
  }
  if (chainCount > 1) {
    bonus += chainCount * 20;
  }
  return bonus;
}


/**
 * Shows a score popup animation at the center of matched cells.
 * @param {number} points
 * @param {HTMLElement[]} cells
 * @param {string} [type]
 * @param {number} [comboLevel]
 */
function showScorePopup(points, cells, type = 'score', comboLevel = 1) {
  if (!gameBoard || !points || !cells?.length) return;

  const popup = document.createElement('div');
  popup.className = `score-popup${type === 'combo' ? ' combo-popup' : ''}`;
  popup.textContent = type === 'combo'
    ? `Combo x${comboLevel} +${points}`
    : `+${points}`;

  const centerX = cells.reduce((sum, cell) => sum + cell.offsetLeft + (cell.offsetWidth / 2), 0) / cells.length;
  const centerY = cells.reduce((sum, cell) => sum + cell.offsetTop + (cell.offsetHeight / 2), 0) / cells.length;

  popup.style.left = `${centerX}px`;
  popup.style.top = `${centerY}px`;

  gameBoard.appendChild(popup);

  window.setTimeout(() => {
    popup.remove();
  }, 700);
}


function isKeepGoingUsed() {
  try {
    const store = readStore();
    return store.savedProgress?.keepGoingUsed === true;
  } catch {
    return false;
  }
}


function showKeepGoingModal() {
  const modal = document.getElementById('keepGoingModal');
  if (modal) {
    modal.classList.remove('hidden');
    const keepGoingKeepBtn = document.getElementById('keepGoingKeepBtn');
    const keepGoingEndBtn = document.getElementById('keepGoingEndBtn');
    if (keepGoingKeepBtn) {
      keepGoingKeepBtn.focus();
    }
    announce(
      'You have run out of moves. Choose Keep Going with +5 moves or End the Level.'
    );
  }
}


function hideKeepGoingModal() {
  const modal = document.getElementById('keepGoingModal');
  if (modal) {
    modal.classList.add('hidden');
  }
}


export {
  getComboLevel,
  getComboBonus,
  updateScoreAndObjectives,
  checkWinCondition,
  showScorePopup
};
