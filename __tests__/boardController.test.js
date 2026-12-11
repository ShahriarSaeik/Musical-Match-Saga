import {
    trySwap,
    setBoardControllerDeps,
    getComboLevel,
    getComboBonus,
    updateScoreAndObjectives,
    checkWinCondition,
    showScorePopup
} from '../src/boardController.js';
import { gameState } from '../src/gameState.js';
import * as board from '../src/board.js';
import * as gameController from '../src/gameController.js';
import {
    BOARD_SIZE,
    MATCH_CLEAR_DURATION_MS,
    TILE_DROP_DURATION_MS
} from '../src/constants.js';

describe('boardController', () => {
    beforeEach(() => {
        gameState.isResolving = false;
        gameState.levelComplete = false;
        gameState.timerActive = true;

        setBoardControllerDeps({
            gameBoard: null,
            movesDisplay: null,
            scoreDisplay: null,
            restartContainer: null,
            nextLevelBtn: null,
            restartBtn: null
        });
    });

    test('trySwap returns early when resolving', async () => {
        gameState.isResolving = true;

        const result = await trySwap(null, null);

        expect(result).toBeUndefined();
    });

    test('trySwap returns early when level is complete', async () => {
        gameState.levelComplete = true;

        const result = await trySwap(null, null);

        expect(result).toBeUndefined();
    });

    test('trySwap returns early when timer is inactive', async () => {
        gameState.timerActive = false;

        const result = await trySwap(null, null);

        expect(result).toBeUndefined();
    });
});

describe('getComboLevel', () => {
    test('returns the match count when it exceeds the chain count', () => {
        expect(getComboLevel([[1], [2], [3]], 1)).toBe(3);
    });

    test('returns the chain count when it exceeds the match count', () => {
        expect(getComboLevel([[1]], 4)).toBe(4);
    });
});

describe('getComboBonus', () => {
    test('is zero for a single match with no chain', () => {
        expect(getComboBonus([[1]], 1)).toBe(0);
    });

    test('rewards multiple simultaneous matches', () => {
        expect(getComboBonus([[1], [2], [3]], 1)).toBe(40); // (3 - 1) * 20
    });

    test('rewards chained matches', () => {
        expect(getComboBonus([[1]], 3)).toBe(60); // 3 * 20
    });

    test('stacks the simultaneous-match and chain bonuses', () => {
        expect(getComboBonus([[1], [2]], 2)).toBe(20 + 40); // (2-1)*20 + 2*20
    });
});

describe('checkWinCondition', () => {
    test('is true when every objective is complete', () => {
        gameState.violinLeft = 0;
        gameState.pianoLeft = 0;
        const config = {
            objectives: [
                { label: 'violin', count: 5 },
                { label: 'piano', count: 5 }
            ]
        };
        expect(checkWinCondition(config)).toBe(true);
    });

    test('is false when any objective is incomplete', () => {
        gameState.violinLeft = 2;
        gameState.pianoLeft = 0;
        const config = {
            objectives: [
                { label: 'violin', count: 5 },
                { label: 'piano', count: 5 }
            ]
        };
        expect(checkWinCondition(config)).toBe(false);
    });
});

describe('updateScoreAndObjectives', () => {
    beforeEach(() => {
        gameState.score = 0;
        gameState.totalScore = 0;
        delete gameState.violinLeft;
        setBoardControllerDeps({
            scoreDisplay: document.createElement('div'),
            totalScoreDisplay: document.createElement('div')
        });
    });

    test('adds score to both the level score and running total', () => {
        updateScoreAndObjectives(30, {}, { objectives: [] });
        expect(gameState.score).toBe(30);
        expect(gameState.totalScore).toBe(30);
    });

    test('decrements objective counters by the matched amount, floored at zero', () => {
        const objectiveCounters = document.createElement('div');
        objectiveCounters.id = 'objective-counters';
        objectiveCounters.innerHTML = '<span data-value="5">🎻: 5</span>';
        document.body.appendChild(objectiveCounters);

        gameState.violinLeft = 5;
        const config = { objectives: [{ label: 'violin', count: 5 }] };
        updateScoreAndObjectives(0, { violin: 2 }, config);
        expect(gameState.violinLeft).toBe(3);
        expect(objectiveCounters.children[0].classList.contains('objective-counter-pulse')).toBe(true);

        updateScoreAndObjectives(0, { violin: 10 }, config);
        expect(gameState.violinLeft).toBe(0);
        expect(objectiveCounters.children[0].classList.contains('objective-counter-complete-pop')).toBe(true);

        objectiveCounters.remove();
    });
});

describe('showScorePopup', () => {
    let gameBoard;

    beforeEach(() => {
        gameBoard = document.createElement('div');
        document.body.appendChild(gameBoard);
        setBoardControllerDeps({ gameBoard });
    });

    afterEach(() => {
        gameBoard.remove();
    });

    test('does nothing without points or matched cells', () => {
        showScorePopup(0, [document.createElement('div')]);
        showScorePopup(10, []);
        expect(gameBoard.children.length).toBe(0);
    });

    test('renders a plain score popup', () => {
        const cell = document.createElement('div');
        showScorePopup(10, [cell]);
        expect(gameBoard.querySelector('.score-popup')).not.toBeNull();
        expect(gameBoard.querySelector('.score-popup').textContent).toBe('+10');
    });

    test('renders a combo popup with the combo label', () => {
        const cell = document.createElement('div');
        showScorePopup(40, [cell], 'combo', 3);
        const popup = gameBoard.querySelector('.combo-popup');
        expect(popup).not.toBeNull();
        expect(popup.textContent).toBe('Combo x3 +40');
    });
});

describe('match clear, drop, and chain animations', () => {
    let gameBoard;
    let originalMatchMedia;

    function buildCalmBoard() {
        const el = document.createElement('div');
        const pattern = ['🎹', '🎺', '🥁', '🎷', '🎵'];
        for (let r = 0; r < BOARD_SIZE; r++) {
            for (let c = 0; c < BOARD_SIZE; c++) {
                const cell = document.createElement('div');
                cell.className = 'cell';
                cell.dataset.row = r;
                cell.dataset.col = c;
                el.appendChild(cell);
                board.setTileData(cell, board.createTile(pattern[(r * 2 + c) % pattern.length], null));
            }
        }
        return el;
    }

    function cellAt(row, col) {
        return gameBoard.children[row * BOARD_SIZE + col];
    }

    function setCell(row, col, symbol) {
        board.setTileData(cellAt(row, col), board.createTile(symbol, null));
    }

    beforeEach(() => {
        originalMatchMedia = window.matchMedia;
        jest.useFakeTimers();
        jest.spyOn(board, 'getSafeSymbol').mockImplementation((grid, row, col) => {
            const pool = ['🎵', '🎹', '🎺', '🥁', '🎷'];
            return pool.find(sym =>
                sym !== grid[row]?.[col - 1] &&
                sym !== grid[row]?.[col + 1] &&
                sym !== grid[row - 1]?.[col] &&
                sym !== grid[row + 1]?.[col]
            ) || pool[0];
        });
        jest.spyOn(board, 'hasPossibleMoves').mockReturnValue(true);
        jest.spyOn(gameController, 'autoSaveProgress').mockImplementation(() => {});

        gameBoard = buildCalmBoard();
        document.body.appendChild(gameBoard);

        setBoardControllerDeps({
            gameBoard,
            movesDisplay: document.createElement('div'),
            scoreDisplay: document.createElement('div'),
            totalScoreDisplay: document.createElement('div')
        });

        Object.assign(gameState, {
            isResolving: false,
            levelComplete: false,
            timerActive: true,
            timerMode: 'off',
            movesLeft: 10,
            timer: 0,
            level: 1,
            score: 0,
            totalScore: 0,
            violinLeft: 20,
            pianoLeft: 20
        });
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
        gameBoard.remove();
        if (originalMatchMedia === undefined) {
            delete window.matchMedia;
        } else {
            window.matchMedia = originalMatchMedia;
        }
    });

    test('animates match clear and tile drop in sequence before unlocking the board', async () => {
        // Horizontal 3-match at row 3 cols 0..2 after swapping (2, 2) -> (3, 2)
        setCell(3, 0, '🎻');
        setCell(3, 1, '🎻');
        setCell(3, 2, '🥁');
        setCell(2, 2, '🎻');
        setCell(1, 2, '🎷');

        const move = trySwap(cellAt(2, 2), cellAt(3, 2));

        // After swap check (180ms), matched cells have .matched and are not yet emptied.
        await jest.advanceTimersByTimeAsync(180);
        expect(cellAt(3, 0).classList.contains('matched')).toBe(true);
        expect(cellAt(3, 1).classList.contains('matched')).toBe(true);
        expect(cellAt(3, 2).classList.contains('matched')).toBe(true);
        expect(gameState.isResolving).toBe(true);

        // After MATCH_CLEAR_DURATION_MS, cells clear and dropAndRefill adds .dropping + --fall-rows.
        await jest.advanceTimersByTimeAsync(MATCH_CLEAR_DURATION_MS);
        expect(cellAt(3, 0).classList.contains('dropping')).toBe(true);
        expect(cellAt(3, 0).style.getPropertyValue('--fall-rows')).toBe('1');
        expect(cellAt(0, 0).classList.contains('cell-refill')).toBe(true);
        expect(gameState.isResolving).toBe(true);

        // After TILE_DROP_DURATION_MS, drop classes clean up and board unlocks.
        await jest.advanceTimersByTimeAsync(TILE_DROP_DURATION_MS);
        await move;
        expect(cellAt(3, 0).classList.contains('dropping')).toBe(false);
        expect(cellAt(0, 0).classList.contains('cell-refill')).toBe(false);
        expect(cellAt(3, 0).style.getPropertyValue('--fall-rows')).toBe('');
        expect(gameState.isResolving).toBe(false);
        expect(gameState.score).toBe(10);
    });

    test('animates each wave of a chain reaction in turn while keeping isResolving true', async () => {
        // Wave 1 clears row 2 cols 0..2; in col 1, (1, 1) 🎵 drops to (2, 1) above (3, 1) 🎵 and (4, 1) 🎵 for wave 2!
        setCell(1, 1, '🎵');
        setCell(3, 1, '🎵');
        setCell(4, 1, '🎵');
        setCell(2, 0, '🎻');
        setCell(2, 1, '🎻');
        setCell(2, 2, '🥁');
        setCell(1, 2, '🎻');
        setCell(0, 2, '🎷');

        const move = trySwap(cellAt(1, 2), cellAt(2, 2));

        // Finish swap + wave 1 clear + wave 1 drop
        await jest.advanceTimersByTimeAsync(180 + MATCH_CLEAR_DURATION_MS + TILE_DROP_DURATION_MS);
        // Wave 2 should now be marked .matched and board must still be locked.
        expect(cellAt(2, 1).classList.contains('matched')).toBe(true);
        expect(cellAt(3, 1).classList.contains('matched')).toBe(true);
        expect(cellAt(4, 1).classList.contains('matched')).toBe(true);
        expect(gameState.isResolving).toBe(true);

        // Finish wave 2 clear + drop
        await jest.advanceTimersByTimeAsync(MATCH_CLEAR_DURATION_MS + TILE_DROP_DURATION_MS);
        await move;

        expect(gameState.isResolving).toBe(false);
        // Wave 1 (10) + Wave 2 (10 + 40 chain bonus) = 60
        expect(gameState.score).toBe(60);
    });

    test('skips clear and drop animations when prefers-reduced-motion is reduce', async () => {
        window.matchMedia = jest.fn(() => ({ matches: true }));
        setCell(3, 0, '🎻');
        setCell(3, 1, '🎻');
        setCell(3, 2, '🥁');
        setCell(2, 2, '🎻');
        setCell(1, 2, '🎷');

        const move = trySwap(cellAt(2, 2), cellAt(3, 2));

        // Only swap check delay runs; no clear/drop waits or motion classes.
        await jest.advanceTimersByTimeAsync(180);
        await move;

        Array.from(gameBoard.children).forEach(cell => {
            expect(cell.classList.contains('matched')).toBe(false);
            expect(cell.classList.contains('dropping')).toBe(false);
            expect(cell.classList.contains('cell-refill')).toBe(false);
            expect(cell.style.getPropertyValue('--fall-rows')).toBe('');
        });
        expect(gameState.isResolving).toBe(false);
        expect(gameState.score).toBe(10);
    });
});