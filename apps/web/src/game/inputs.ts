// Board inputs: each groups the devices a lap can be set with (a phone screen and a phone as controller are both phone).
export type BoardInput = 'keyboard' | 'controller' | 'wheel' | 'phone';
export const INPUT_LABEL: Record<BoardInput, string> = { keyboard: 'Keyboard', controller: 'Controller', phone: 'Phone', wheel: 'Wheel' };
export const BOARD_INPUTS = Object.keys(INPUT_LABEL) as BoardInput[];
export const inputOf = (device: string | null | undefined): BoardInput | null =>
  device === 'keyboard' ? 'keyboard' : device === 'gamepad' ? 'controller' : device === 'wheel' ? 'wheel'
    : device === 'touch' || device === 'phone' ? 'phone' : null;
