// The size the game is drawn at: the window, with its sides swapped while the page is drawn turned (see mobile.ts).
export type PageTurn = 0 | 90 | 270;
let turn: PageTurn = 0;

/** Degrees clockwise the page is drawn turned inside the window. */
export const pageTurn = (): PageTurn => turn;
export const setPageTurn = (t: PageTurn): void => { turn = t; };
export const viewWidth = (): number => (turn ? window.innerHeight : window.innerWidth);
export const viewHeight = (): number => (turn ? window.innerWidth : window.innerHeight);
