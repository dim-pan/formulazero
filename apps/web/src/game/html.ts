// Small HTML helpers shared by the menus and the leaderboard.
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
