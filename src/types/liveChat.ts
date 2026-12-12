export type ChatRole = 'viewer' | 'moderator' | 'admin' | 'telegram';

export interface LiveChatReplyRef {
  messageId: string;
  senderName: string;
  text: string;
}

export interface LiveChatMessage {
  id: string;
  streamId: string;
  viewerId: string;
  senderName: string;
  role: ChatRole;
  text: string;
  replyTo?: LiveChatReplyRef;
  telegramMessageId?: number;
  createdAt: number;
}

export interface LiveChatModerator {
  key: string;
  viewerId?: string;
  name: string;
  addedAt: number;
  addedBy: string;
}

export interface LiveChatProfile {
  viewerId: string;
  name: string;
  locked: true;
  savedAt: number;
}
