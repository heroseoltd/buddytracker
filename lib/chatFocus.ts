/**
 * Whether Chat is the focused tab — used to suppress in-app chat banners.
 */

let chatFocused = false;

export function setChatFocused(value: boolean): void {
  chatFocused = value;
}

export function isChatFocused(): boolean {
  return chatFocused;
}
