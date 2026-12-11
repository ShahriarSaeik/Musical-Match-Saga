
// Board and match logic
import {
  SYMBOL_TO_CLASS,
  SYMBOL_TO_NAME,
  SPECIAL_TYPES,
  SPECIAL_TO_CLASS,
  SPECIAL_TO_LABEL
} from './constants.js';

/**
 * Creates a tile data object.
 * @param {string} [symbol]
 * @param {string|null} [special]
 * @returns {{symbol: string, special: string|null}}
 */
export function createTile(symbol = '', special = null) {
  return { symbol, special: special || null };
}

/**
 * Reads tile data { symbol, special } from a board cell element.
 * @param {HTMLElement} cell
 * @returns {{symbol: string, special: string|null}}
 */
export function getTileData(cell) {
  return {
    symbol: (cell?.textContent || '').trim(),
    special: cell?.dataset?.special || null
  };
}

/**
 * Writes tile data { symbol, special } to a board cell element and refreshes classes/labels.
 * @param {HTMLElement} cell
 * @param {{symbol: string, special: string|null}} tile
 */
export function setTileData(cell, tile) {
  if (!cell) return;
  const symbol = tile?.symbol || '';
  const special = symbol && tile?.special ? tile.special : null;
  cell.textContent = symbol;
  if (cell.dataset) {
    if (special) {
      cell.dataset.special = special;
    } else {
      delete cell.dataset.special;
    }
  }
  updateCellClass(cell);
}

/**
 * Applies the symbol-specific and special classes + aria-label to a cell, clearing any prior ones.
 * @param {HTMLElement} cell
 */
export function updateCellClass(cell) {
  Object.values(SYMBOL_TO_CLASS).forEach(cls => cell.classList.remove(cls));
  cell.classList.remove('cell-special', ...Object.values(SPECIAL_TO_CLASS));

  const { symbol, special } = getTileData(cell);
  const symbolClass = SYMBOL_TO_CLASS[symbol];
  if (symbolClass) cell.classList.add(symbolClass);

  const specialClass = symbol && special ? SPECIAL_TO_CLASS[special] : null;
  if (specialClass) {
    cell.classList.add('cell-special', specialClass);
  }

  const parent = cell.parentElement;
  if (parent) {
    const cells = Array.from(parent.children);
    const index = cells.indexOf(cell);
    const boardSize = Math.ceil(Math.sqrt(cells.length));

    if (index !== -1 && boardSize > 0) {
      const row = cell.dataset.row !== undefined
        ? Number(cell.dataset.row) + 1
        : Math.floor(index / boardSize) + 1;
      const col = cell.dataset.col !== undefined
        ? Number(cell.dataset.col) + 1
        : (index % boardSize) + 1;
      const name = symbol ? (SYMBOL_TO_NAME[symbol] || 'Unknown instrument') : 'Empty';
      const specialLabel = symbol && special ? SPECIAL_TO_LABEL[special] : '';
      const tileDesc = specialLabel ? `${name}, ${specialLabel}` : name;
      cell.setAttribute('aria-label', `Game tile: ${tileDesc}, row ${row}, column ${col}`);
    }
  }
}

/**
 * Returns all cell elements from the game board.
 * @param {HTMLElement} gameBoard
 * @returns {HTMLElement[]}
 */
function getBoardCells(gameBoard) {
  const cells = Array.from(gameBoard.querySelectorAll('.cell'));
  return cells.length > 0 ? cells : Array.from(gameBoard.children);
}


/**
 * Returns a 2D grid of cell elements.
 * @param {HTMLElement} gameBoard
 * @param {number} BOARD_SIZE
 * @returns {HTMLElement[][]}
 */
export function getCellGrid(gameBoard, BOARD_SIZE) {
  const allCells = getBoardCells(gameBoard);
  const grid = [];
  for (let row = 0; row < BOARD_SIZE; row++) {
    grid.push(allCells.slice(row * BOARD_SIZE, (row + 1) * BOARD_SIZE));
  }
  return grid;
}

/**
 * Returns a 2D grid of { symbol, special } tile objects from the board.
 * @param {HTMLElement} gameBoard
 * @param {number} BOARD_SIZE
 * @returns {{symbol: string, special: string|null}[][]}
 */
export function getTileGrid(gameBoard, BOARD_SIZE) {
  return getCellGrid(gameBoard, BOARD_SIZE).map(row => row.map(getTileData));
}

/**
 * Finds all straight horizontal and vertical match runs (3+ in a row) in a tile grid.
 * Each straight line is reported with its positions, direction, length, and symbol,
 * so T and L shapes score each straight line separately without merging into a 5-match.
 * @param {{symbol: string, special: string|null}[][]} tileGrid
 * @returns {Array<{positions: {row: number, col: number}[], direction: 'horizontal'|'vertical', length: number, symbol: string}>}
 */
export function findMatchesInGrid(tileGrid) {
  const rows = tileGrid.length;
  const matchedGroups = [];

  for (let row = 0; row < rows; row++) {
    const rowTiles = tileGrid[row] || [];
    const cols = rowTiles.length;
    let col = 0;
    while (col <= cols - 3) {
      const symbol = rowTiles[col]?.symbol;
      if (!symbol) { col++; continue; }
      let endCol = col + 1;
      while (endCol < cols && rowTiles[endCol]?.symbol === symbol) endCol++;
      const length = endCol - col;
      if (length >= 3) {
        const positions = [];
        for (let c = col; c < endCol; c++) positions.push({ row, col: c });
        matchedGroups.push({ positions, direction: 'horizontal', length, symbol });
      }
      col = endCol;
    }
  }

  const maxCols = tileGrid.reduce((max, row) => Math.max(max, row.length), 0);
  for (let col = 0; col < maxCols; col++) {
    let row = 0;
    while (row <= rows - 3) {
      const symbol = tileGrid[row]?.[col]?.symbol;
      if (!symbol) { row++; continue; }
      let endRow = row + 1;
      while (endRow < rows && tileGrid[endRow]?.[col]?.symbol === symbol) endRow++;
      const length = endRow - row;
      if (length >= 3) {
        const positions = [];
        for (let r = row; r < endRow; r++) positions.push({ row: r, col });
        matchedGroups.push({ positions, direction: 'vertical', length, symbol });
      }
      row = endRow;
    }
  }

  return matchedGroups;
}

/**
 * Determines the special piece type produced by a match group, if any.
 * @param {{length: number, direction: string}|Array} match
 * @returns {string|null}
 */
export function getSpecialForMatch(match) {
  if (!match || Array.isArray(match) || match.length < 4) return null;
  if (match.length >= 5) return SPECIAL_TYPES.COLOR_BOMB;
  return match.direction === 'vertical'
    ? SPECIAL_TYPES.COL_CLEAR
    : SPECIAL_TYPES.ROW_CLEAR;
}

/**
 * Finds all horizontal and vertical match groups (3+ in a row) on the board.
 * @param {HTMLElement} gameBoard
 * @param {number} BOARD_SIZE
 * @returns {Array<{cells: HTMLElement[], positions: {row: number, col: number}[], direction: 'horizontal'|'vertical', length: number, symbol: string}>}
 */
export function findMatches(gameBoard, BOARD_SIZE) {
  const cellGrid = getCellGrid(gameBoard, BOARD_SIZE);
  const tileGrid = cellGrid.map(row => row.map(getTileData));
  return findMatchesInGrid(tileGrid).map(match => ({
    ...match,
    cells: match.positions.map(({ row, col }) => cellGrid[row][col])
  }));
}


/**
 * Returns a random symbol that won't create an immediate match at (row, col).
 * @param {(string|{symbol: string})[][]} grid
 * @param {number} row
 * @param {number} col
 * @param {string[]} SYMBOLS
 * @returns {string}
 */
export function getSafeSymbol(grid, row, col, SYMBOLS) {
  const symbolAt = (r, c) => {
    const entry = grid[r]?.[c];
    return typeof entry === 'string' ? entry : entry?.symbol;
  };
  const forbiddenSymbols = new Set();
  if (col >= 2 && symbolAt(row, col - 1) === symbolAt(row, col - 2)) forbiddenSymbols.add(symbolAt(row, col - 1));
  if (row >= 2 && symbolAt(row - 1, col) === symbolAt(row - 2, col)) forbiddenSymbols.add(symbolAt(row - 1, col));
  const availableSymbols = SYMBOLS.filter(symbol => !forbiddenSymbols.has(symbol));
  return availableSymbols[Math.floor(Math.random() * availableSymbols.length)];
}


/**
 * Generates a new game board with random symbols, ensuring at least one possible move.
 * @param {HTMLElement} gameBoard
 * @param {number} BOARD_SIZE
 * @param {string[]} SYMBOLS
 * @param {Function} getSafeSymbol
 * @param {Function} hasPossibleMoves
 * @param {Function} wireUpCellEvents
 * @param {{symbol: string, special: string|null}[]} [specialTiles] special pieces to carry over
 */
export function generateGameBoard(gameBoard, BOARD_SIZE, SYMBOLS, getSafeSymbol, hasPossibleMoves, wireUpCellEvents, specialTiles = []) {
  const specials = specialTiles.filter(tile => tile?.symbol && tile?.special);
  const positions = [];
  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let col = 0; col < BOARD_SIZE; col++) {
      positions.push({ row, col });
    }
  }
  let attempts = 0;
  let hasMove;
  let hasImmediateMatch;
  do {
    gameBoard.innerHTML = '';
    const grid = Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(null));
    const specialAt = new Map();

    for (let i = positions.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [positions[i], positions[j]] = [positions[j], positions[i]];
    }
    specials.forEach((tile, index) => {
      const position = positions[index];
      if (!position) return;
      grid[position.row][position.col] = tile.symbol;
      specialAt.set(`${position.row},${position.col}`, tile);
    });

    for (let row = 0; row < BOARD_SIZE; row++) {
      for (let col = 0; col < BOARD_SIZE; col++) {
        const specialTile = specialAt.get(`${row},${col}`);
        const symbol = specialTile?.symbol || getSafeSymbol(grid, row, col, SYMBOLS);
        if (!specialTile) grid[row][col] = symbol;
        const cell = document.createElement('div');
        cell.className = 'cell';
        cell.draggable = true;
        cell.tabIndex = 0;
        cell.setAttribute('role', 'button');
        cell.dataset.row = row;
        cell.dataset.col = col;
        gameBoard.appendChild(cell);
        setTileData(cell, createTile(symbol, specialTile?.special || null));
      }
    }
    // Check for at least one possible move and no ready-made matches
    hasMove = hasPossibleMoves(gameBoard, BOARD_SIZE);
    hasImmediateMatch = findMatchesInGrid(getTileGrid(gameBoard, BOARD_SIZE)).length > 0;
    attempts++;
  } while ((!hasMove || hasImmediateMatch) && attempts < 20);
  // Always re-attach listeners after board generation
  if (typeof wireUpCellEvents === 'function') {
    wireUpCellEvents();
  }
}


/**
 * Checks if there is at least one possible move on the board (operating on tile data).
 * @param {HTMLElement} gameBoard
 * @param {number} BOARD_SIZE
 * @returns {boolean}
 */
export function hasPossibleMoves(gameBoard, BOARD_SIZE) {
  const tileGrid = getTileGrid(gameBoard, BOARD_SIZE);

  function canActivatePair(tileA, tileB) {
    if (!tileA?.symbol || !tileB?.symbol) return false;
    if (tileA.special === SPECIAL_TYPES.COLOR_BOMB || tileB.special === SPECIAL_TYPES.COLOR_BOMB) {
      return true;
    }
    return Boolean(tileA.special && tileB.special);
  }

  function trySwapAndCheck(r1, c1, r2, c2) {
    const tileA = tileGrid[r1]?.[c1];
    const tileB = tileGrid[r2]?.[c2];
    if (!tileA || !tileB) return false;
    if (canActivatePair(tileA, tileB)) return true;
    [tileGrid[r1][c1], tileGrid[r2][c2]] = [tileB, tileA];
    const hasMatch = findMatchesInGrid(tileGrid).length > 0;
    [tileGrid[r1][c1], tileGrid[r2][c2]] = [tileA, tileB];
    return hasMatch;
  }

  for (let row = 0; row < tileGrid.length; row++) {
    for (let col = 0; col < tileGrid[row].length; col++) {
      if (col + 1 < tileGrid[row].length && trySwapAndCheck(row, col, row, col + 1)) return true;
      if (row + 1 < tileGrid.length && trySwapAndCheck(row, col, row + 1, col)) return true;
    }
  }
  return false;
}


/**
 * Reshuffles the board if no moves are possible, preserving special pieces.
 * @param {HTMLElement} gameBoard
 * @param {number} BOARD_SIZE
 * @param {string[]} SYMBOLS
 * @param {Function} getSafeSymbol
 * @param {Function} hasPossibleMoves
 * @param {Function} wireUpCellEvents
 */
export function reshuffleBoard(gameBoard, BOARD_SIZE, SYMBOLS, getSafeSymbol, hasPossibleMoves, wireUpCellEvents) {
  const allCells = getBoardCells(gameBoard);
  const tiles = allCells.map(getTileData).filter(tile => tile.symbol !== '');
  let attempts = 0;
  do {
    for (let i = tiles.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [tiles[i], tiles[j]] = [tiles[j], tiles[i]];
    }
    allCells.forEach((cell, idx) => {
      setTileData(cell, tiles[idx] || createTile());
    });
    attempts++;
    if (attempts > 20) {
      const specialTiles = tiles.filter(tile => tile.special);
      generateGameBoard(gameBoard, BOARD_SIZE, SYMBOLS, getSafeSymbol, hasPossibleMoves, wireUpCellEvents, specialTiles);
      break;
    }
  } while (!hasPossibleMoves(gameBoard, BOARD_SIZE));
  if (typeof wireUpCellEvents === 'function') {
    wireUpCellEvents();
  }
}


export function prefersReducedMotion() {
  return typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function clearDropClasses(gameBoard) {
  if (!gameBoard) return;
  getBoardCells(gameBoard).forEach(cell => {
    cell.classList.remove('dropping', 'cell-refill');
    cell.style?.removeProperty('--fall-rows');
  });
}

/**
 * Drops { symbol, special } tiles down to fill empty spaces and refills the board after matches.
 * Records fall distance (--fall-rows) and dropping/refill classes unless reduced motion is active.
 * @param {HTMLElement} gameBoard
 * @param {number} BOARD_SIZE
 * @param {string[]} SYMBOLS
 * @param {Function} getSafeSymbol
 */
export function dropAndRefill(gameBoard, BOARD_SIZE, SYMBOLS, getSafeSymbol) {
  const cellGrid = getCellGrid(gameBoard, BOARD_SIZE);
  const tileGrid = cellGrid.map(row => row.map(getTileData));
  const allCells = getBoardCells(gameBoard);
  const fallDistances = Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(0));
  const refillFlags = Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(false));

  for (let col = 0; col < BOARD_SIZE; col++) {
    let emptySpots = 0;
    for (let row = BOARD_SIZE - 1; row >= 0; row--) {
      if (!tileGrid[row][col]?.symbol) {
        emptySpots++;
      } else if (emptySpots > 0) {
        tileGrid[row + emptySpots][col] = tileGrid[row][col];
        fallDistances[row + emptySpots][col] = emptySpots;
        tileGrid[row][col] = createTile();
      }
    }
    for (let row = 0; row < emptySpots; row++) {
      const symbol = getSafeSymbol(
        tileGrid.map(r => r.map(t => t.symbol)),
        row,
        col,
        SYMBOLS
      );
      tileGrid[row][col] = createTile(symbol, null);
      fallDistances[row][col] = emptySpots;
      refillFlags[row][col] = true;
    }
  }

  const animate = !prefersReducedMotion();

  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let col = 0; col < BOARD_SIZE; col++) {
      const cell = cellGrid[row]?.[col];
      if (!cell) continue;
      if (cell.dataset && cell.dataset.row === undefined) {
        const index = allCells.indexOf(cell);
        cell.dataset.row = Math.floor(index / BOARD_SIZE);
        cell.dataset.col = index % BOARD_SIZE;
      }
      setTileData(cell, tileGrid[row][col]);
      cell.classList.remove('dropping', 'cell-refill');
      cell.style?.removeProperty('--fall-rows');
      const fallRows = fallDistances[row][col];
      if (animate && fallRows > 0) {
        cell.style?.setProperty('--fall-rows', String(fallRows));
        cell.classList.add('dropping');
        if (refillFlags[row][col]) {
          cell.classList.add('cell-refill');
        }
      }
    }
  }
}

