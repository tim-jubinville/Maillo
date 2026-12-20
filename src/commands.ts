// The iOS app's menu bar and keyboard commands (ios/App/App/MailloViewController.swift). On an iPad they show in
// the menu bar and when ⌘ is held; each runs the same action as the page's own shortcut (src/ui/Keys.tsx).

export type NativeCommand =
  | 'compose'
  | 'search'
  | 'reply'
  | 'replyAll'
  | 'delete'
  | 'send'
  | 'archive'
  | 'unread'
  | 'star'
  | 'nextThread'
  | 'prevThread'
  | 'toggleSidebar'
  | 'goInbox'
  | 'goStarred'
  | 'goSent'
  | 'goDrafts'
  | 'settings';

/** Sent on window when ⌘↩ (or Message > Send) is chosen in the app: the open compose window sends. */
export const SEND_COMMAND_EVENT = 'maillo-send';
