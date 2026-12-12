import crypto from 'node:crypto';
import fs from 'node:fs';
import type http from 'node:http';
import express, { type Express, type Request, type Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { INITIAL_LIVE_STREAMS } from '../src/data/mediaCatalog';
import { DEFAULT_FIREBASE_CONFIG } from '../src/lib/firebase';
import { containsBlockedProfanity } from '../src/utils/profanityFilter';
import type {
  ChatRole,
  LiveChatMessage,
  LiveChatModerator,
  LiveChatProfile,
  LiveChatReplyRef,
} from '../src/types/liveChat';

const LIVE_CHAT_STATE_FILE = '/tmp/collabextra-live-chat.json';
const MAX_MESSAGES_PER_STREAM = 60;
const ADMIN_TOKEN_TTL_MS = 4 * 60 * 60 * 1000;
const VIEWER_HTTP_TTL_MS = 90_000;
const CHAT_RATE_LIMIT_MS = 1100;

const SERVER_ADMIN_SIGNING_KEY = crypto.randomBytes(32);

interface ClientSocketMeta {
  ws: WebSocket;
  wsKey: string;
  viewerId: string | null;
  watchedStreamId: string | null;
  chatStreamId: string | null;
  chatViewerId: string | null;
  chatViewerName: string | null;
  subscribedCounts: boolean;
}

interface PersistedLiveChatState {
  messagesByStream: Record<string, LiveChatMessage[]>;
  moderators: LiveChatModerator[];
  deletedMessageIdsByStream: Record<string, string[]>;
  profilesByViewerId: Record<string, LiveChatProfile>;
}

function getValidLiveStreamIds(): Set<string> {
  return new Set(
    INITIAL_LIVE_STREAMS.filter((s) => Boolean(s.isLive)).map((s) => s.id)
  );
}

function getStreamTitleById(streamId: string): string {
  return (
    INITIAL_LIVE_STREAMS.find((s) => s.id === streamId)?.title ||
    'Live Stream'
  );
}

function sanitizeName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
}

function sanitizeText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '')
    .replace(/\r?\n+/g, ' ')
    .trim()
    .slice(0, 300);
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function normalizeModKey(name: string): string {
  return name.trim().toLowerCase();
}

function isPersonalModViewerId(viewerId: unknown): viewerId is string {
  if (typeof viewerId !== 'string') return false;
  const trimmed = viewerId.trim();
  return (
    Boolean(trimmed) &&
    trimmed !== 'anon' &&
    trimmed !== 'admin' &&
    trimmed !== 'telegram-group' &&
    !trimmed.startsWith('tg:')
  );
}

function compareMessagesChronologically(
  a: LiveChatMessage,
  b: LiveChatMessage
): number {
  return a.createdAt - b.createdAt || a.id.localeCompare(b.id);
}

function constantTimeHashEqual(a: string, b: string): boolean {
  const hA = crypto.createHash('sha256').update(a).digest();
  const hB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hA, hB);
}

function signAdminToken(displayName: string): string {
  const exp = Date.now() + ADMIN_TOKEN_TTL_MS;
  const payload = Buffer.from(
    JSON.stringify({ role: 'admin', name: displayName, exp }),
    'utf-8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SERVER_ADMIN_SIGNING_KEY)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifyAdminToken(rawAuthHeader: string | undefined): {
  valid: boolean;
  displayName: string;
} {
  if (!rawAuthHeader || !rawAuthHeader.startsWith('Bearer ')) {
    return { valid: false, displayName: '' };
  }
  const token = rawAuthHeader.slice(7).trim();
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return { valid: false, displayName: '' };

  const payload = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  const expectedSig = crypto
    .createHmac('sha256', SERVER_ADMIN_SIGNING_KEY)
    .update(payload)
    .digest('base64url');

  if (
    !sig ||
    sig.length !== expectedSig.length ||
    !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))
  ) {
    return { valid: false, displayName: '' };
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf-8')
    ) as { role?: string; name?: string; exp?: number };
    if (
      parsed.role !== 'admin' ||
      typeof parsed.exp !== 'number' ||
      Date.now() > parsed.exp
    ) {
      return { valid: false, displayName: '' };
    }
    return { valid: true, displayName: sanitizeName(parsed.name) || 'Admin' };
  } catch {
    return { valid: false, displayName: '' };
  }
}

export function attachLiveHub(
  app: Express,
  httpServer: http.Server,
  serverPort = 3000
): void {
  const validStreamIds = getValidLiveStreamIds();

  // State: live chat, persisted moderators, and deleted message tombstones
  const state: PersistedLiveChatState = (() => {
    try {
      if (fs.existsSync(LIVE_CHAT_STATE_FILE)) {
        const parsed = JSON.parse(
          fs.readFileSync(LIVE_CHAT_STATE_FILE, 'utf-8')
        ) as Partial<PersistedLiveChatState>;
        return {
          messagesByStream:
            parsed.messagesByStream && typeof parsed.messagesByStream === 'object'
              ? parsed.messagesByStream
              : {},
          moderators: Array.isArray(parsed.moderators) ? parsed.moderators : [],
          deletedMessageIdsByStream:
            parsed.deletedMessageIdsByStream &&
            typeof parsed.deletedMessageIdsByStream === 'object'
              ? parsed.deletedMessageIdsByStream
              : {},
          profilesByViewerId:
            parsed.profilesByViewerId && typeof parsed.profilesByViewerId === 'object'
              ? parsed.profilesByViewerId
              : {},
        };
      }
    } catch {
      // Ignore corrupt cache file
    }
    return {
      messagesByStream: {},
      moderators: [],
      deletedMessageIdsByStream: {},
      profilesByViewerId: {},
    };
  })();

  const deletedIdsByStream = new Map<string, Set<string>>();
  for (const [streamId, ids] of Object.entries(state.deletedMessageIdsByStream)) {
    if (Array.isArray(ids)) {
      deletedIdsByStream.set(
        streamId,
        new Set(ids.filter((id): id is string => typeof id === 'string' && id.length > 0))
      );
    }
  }

  function isMessageDeleted(streamId: string, messageId: string): boolean {
    return Boolean(deletedIdsByStream.get(streamId)?.has(messageId));
  }

  function markMessageDeleted(streamId: string, messageId: string): void {
    let set = deletedIdsByStream.get(streamId);
    if (!set) {
      set = new Set<string>();
      deletedIdsByStream.set(streamId, set);
    }
    set.add(messageId);
    state.deletedMessageIdsByStream[streamId] = Array.from(set);
  }

  const telegramMessageMap = new Map<
    number,
    { streamId: string; messageId: string; senderName: string; text: string }
  >();

  for (const [streamId, list] of Object.entries(state.messagesByStream)) {
    if (!Array.isArray(list)) {
      state.messagesByStream[streamId] = [];
      continue;
    }
    const filtered = list.filter((msg) => !isMessageDeleted(streamId, msg.id));
    filtered.sort(compareMessagesChronologically);
    const trimmed =
      filtered.length > MAX_MESSAGES_PER_STREAM
        ? filtered.slice(-MAX_MESSAGES_PER_STREAM)
        : filtered;
    state.messagesByStream[streamId] = trimmed;
    for (const msg of trimmed) {
      if (typeof msg.telegramMessageId === 'number') {
        telegramMessageMap.set(msg.telegramMessageId, {
          streamId,
          messageId: msg.id,
          senderName: msg.senderName,
          text: msg.text,
        });
      }
    }
  }

  let persistTimer: NodeJS.Timeout | null = null;
  const persistStateNow = () => {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    try {
      fs.writeFileSync(LIVE_CHAT_STATE_FILE, JSON.stringify(state), 'utf-8');
    } catch {
      // Ignore disk write errors
    }
  };
  const schedulePersistState = () => {
    if (persistTimer) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      try {
        fs.writeFileSync(LIVE_CHAT_STATE_FILE, JSON.stringify(state), 'utf-8');
      } catch {
        // Ignore disk write errors
      }
    }, 400);
  };

  // Firebase Realtime Database REST mirror (1 stateless HTTP call per write/delete, 0 persistent connections)
  const firebaseDatabaseUrl = (
    process.env.FIREBASE_DATABASE_URL ||
    process.env.VITE_FIREBASE_DATABASE_URL ||
    DEFAULT_FIREBASE_CONFIG.databaseURL
  )
    .trim()
    .replace(/\/+$/, '');

  function toRtdbSafeKey(rawKey: string): string {
    return encodeURIComponent(rawKey).replace(/\./g, '%2E');
  }

  async function syncMessageToFirestoreRest(
    msg: LiveChatMessage,
    prevMsgId = ''
  ): Promise<void> {
    if (!firebaseDatabaseUrl || isMessageDeleted(msg.streamId, msg.id)) return;
    try {
      const encodedStream = encodeURIComponent(msg.streamId);
      const url = `${firebaseDatabaseUrl}/live_chats/${encodedStream}/messages/${toRtdbSafeKey(
        msg.id
      )}.json`;
      const metaUrl = `${firebaseDatabaseUrl}/live_chats/${encodedStream}/meta.json`;

      const record: Record<string, unknown> = {
        id: msg.id,
        streamId: msg.streamId,
        viewerId: msg.viewerId,
        senderName: msg.senderName,
        role: msg.role,
        text: msg.text,
        createdAt: msg.createdAt,
      };
      if (msg.replyTo) {
        record.replyTo = {
          messageId: msg.replyTo.messageId,
          senderName: msg.replyTo.senderName,
          text: msg.replyTo.text,
        };
      }
      if (typeof msg.telegramMessageId === 'number') {
        record.telegramMessageId = msg.telegramMessageId;
      }

      await fetch(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(record),
        signal: AbortSignal.timeout(5000),
      });

      if (isMessageDeleted(msg.streamId, msg.id)) {
        await fetch(url, {
          method: 'DELETE',
          signal: AbortSignal.timeout(5000),
        }).catch(() => {});
        return;
      }

      await fetch(metaUrl, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          seq: msg.createdAt,
          lastId: msg.id,
          prevId: prevMsgId,
          last: record,
        }),
        signal: AbortSignal.timeout(5000),
      }).catch(() => {});
    } catch {
      // Non-blocking best-effort Firebase RTDB sync
    }
  }

  async function deleteMessageFromFirestoreRest(
    streamId: string,
    messageId: string
  ): Promise<void> {
    if (!firebaseDatabaseUrl) return;
    const encodedStream = encodeURIComponent(streamId);
    const safeKey = toRtdbSafeKey(messageId);
    try {
      const msgUrl = `${firebaseDatabaseUrl}/live_chats/${encodedStream}/messages/${safeKey}.json`;
      const tombstoneUrl = `${firebaseDatabaseUrl}/live_chats/${encodedStream}/deleted/${safeKey}.json`;
      const metaUrl = `${firebaseDatabaseUrl}/live_chats/${encodedStream}/meta.json`;
      const delNow = Date.now();
      await Promise.all([
        fetch(tombstoneUrl, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: 'true',
          signal: AbortSignal.timeout(5000),
        }).catch(() => {}),
        fetch(msgUrl, {
          method: 'DELETE',
          signal: AbortSignal.timeout(5000),
        }).catch(() => {}),
        fetch(metaUrl, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            seq: delNow,
            delAt: delNow,
            delId: messageId,
          }),
          signal: AbortSignal.timeout(5000),
        }).catch(() => {}),
      ]);

      // Also clean up any RTDB entry stored under an alternate key whose .id matches messageId
      try {
        const listRes = await fetch(
          `${firebaseDatabaseUrl}/live_chats/${encodedStream}/messages.json`,
          { signal: AbortSignal.timeout(5000) }
        );
        if (listRes.ok) {
          const rawMsgs = (await listRes.json()) as Record<string, { id?: unknown }> | null;
          if (rawMsgs && typeof rawMsgs === 'object') {
            const matchingKeys = Object.entries(rawMsgs)
              .filter(
                ([k, v]) =>
                  k === messageId ||
                  k === safeKey ||
                  (v && typeof v === 'object' && v.id === messageId)
              )
              .map(([k]) => k);
            await Promise.all(
              matchingKeys.map((k) =>
                fetch(
                  `${firebaseDatabaseUrl}/live_chats/${encodedStream}/messages/${toRtdbSafeKey(
                    k
                  )}.json`,
                  { method: 'DELETE', signal: AbortSignal.timeout(5000) }
                ).catch(() => {})
              )
            );
          }
        }
      } catch {
        // Ignore secondary scan failure
      }
    } catch {
      // Non-blocking best-effort Firebase RTDB sync
    }
  }

  async function deletePrunedMessageFromRtdb(
    streamId: string,
    messageId: string
  ): Promise<void> {
    if (!firebaseDatabaseUrl) return;
    const encodedStream = encodeURIComponent(streamId);
    const safeKey = toRtdbSafeKey(messageId);
    try {
      await fetch(
        `${firebaseDatabaseUrl}/live_chats/${encodedStream}/messages/${safeKey}.json`,
        {
          method: 'DELETE',
          signal: AbortSignal.timeout(5000),
        }
      );
    } catch {
      // Non-blocking best-effort Firebase RTDB prune
    }
  }

  async function syncModeratorToFirestoreRest(
    mod: LiveChatModerator,
    action: 'upsert' | 'delete'
  ): Promise<void> {
    if (!firebaseDatabaseUrl) return;
    try {
      const url = `${firebaseDatabaseUrl}/live_chat_moderators/${toRtdbSafeKey(mod.key)}.json`;

      if (action === 'delete') {
        await fetch(url, { method: 'DELETE', signal: AbortSignal.timeout(5000) });
        return;
      }

      const record: Record<string, unknown> = {
        key: mod.key,
        name: mod.name,
        addedAt: mod.addedAt,
        addedBy: mod.addedBy,
      };
      if (mod.viewerId) {
        record.viewerId = mod.viewerId;
      }
      await fetch(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(record),
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      // Non-blocking best-effort Firebase RTDB sync
    }
  }

  async function syncProfileToRtdbRest(profile: LiveChatProfile): Promise<void> {
    if (!firebaseDatabaseUrl || !profile.viewerId) return;
    try {
      await fetch(
        `${firebaseDatabaseUrl}/live_chat_profiles/${toRtdbSafeKey(profile.viewerId)}.json`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(profile),
          signal: AbortSignal.timeout(5000),
        }
      );
    } catch {
      // Non-blocking best-effort Firebase RTDB profile sync
    }
  }

  async function fetchProfileFromRtdbRest(viewerId: string): Promise<LiveChatProfile | null> {
    if (!firebaseDatabaseUrl || !viewerId) return null;
    try {
      const res = await fetch(
        `${firebaseDatabaseUrl}/live_chat_profiles/${toRtdbSafeKey(viewerId)}.json`,
        { signal: AbortSignal.timeout(4000) }
      );
      if (!res.ok) return null;
      const raw = (await res.json()) as Partial<LiveChatProfile> | null;
      if (!raw || typeof raw.name !== 'string' || !raw.name.trim()) return null;
      const cleanName = sanitizeName(raw.name);
      if (!cleanName) return null;
      return {
        viewerId,
        name: cleanName,
        locked: true,
        savedAt: typeof raw.savedAt === 'number' ? raw.savedAt : Date.now(),
      };
    } catch {
      return null;
    }
  }

  function parseRequestCookies(cookieHeader: string | undefined): Record<string, string> {
    const out: Record<string, string> = {};
    if (!cookieHeader) return out;
    for (const part of cookieHeader.split(';')) {
      const eq = part.indexOf('=');
      if (eq <= 0) continue;
      const rawKey = part.slice(0, eq).trim();
      const rawVal = part.slice(eq + 1).trim();
      try {
        const key = decodeURIComponent(rawKey);
        const val = decodeURIComponent(rawVal);
        if (key && val) out[key] = val;
      } catch {
        // Ignore malformed cookie entry
      }
    }
    return out;
  }

  function setProfileResponseCookies(
    req: Request,
    res: Response,
    profile: LiveChatProfile
  ): void {
    const isHttps =
      req.secure ||
      String(req.headers['x-forwarded-proto'] || '').toLowerCase().includes('https');
    const serialized = encodeURIComponent(JSON.stringify(profile));
    const encodedVid = encodeURIComponent(profile.viewerId);
    const attrs = isHttps
      ? 'Path=/; Max-Age=31536000; SameSite=None; Secure'
      : 'Path=/; Max-Age=31536000; SameSite=Lax';
    const cookies = [
      `collabextra_live_chat_profile=${serialized}; ${attrs}`,
      `collabextra_live_viewer_id=${encodedVid}; ${attrs}`,
    ];
    if (isHttps) {
      cookies.push(
        `collabextra_live_chat_profile_p=${serialized}; Path=/; Max-Age=31536000; SameSite=None; Secure; Partitioned`,
        `collabextra_live_viewer_id_p=${encodedVid}; Path=/; Max-Age=31536000; SameSite=None; Secure; Partitioned`
      );
    }
    res.setHeader('Set-Cookie', cookies);
  }

  async function hydrateFromRtdbOnBoot(): Promise<void> {
    if (!firebaseDatabaseUrl) return;
    try {
      const modsRes = await fetch(`${firebaseDatabaseUrl}/live_chat_moderators.json`, {
        signal: AbortSignal.timeout(5000),
      });
      if (modsRes.ok) {
        const rawMods = (await modsRes.json()) as Record<string, Partial<LiveChatModerator>> | null;
        if (rawMods && typeof rawMods === 'object') {
          for (const [docKey, item] of Object.entries(rawMods)) {
            if (!item || typeof item.name !== 'string') continue;
            const key = typeof item.key === 'string' ? item.key : decodeURIComponent(docKey);
            if (!state.moderators.some((m) => m.key === key)) {
              state.moderators.push({
                key,
                name: item.name,
                viewerId: typeof item.viewerId === 'string' ? item.viewerId : undefined,
                addedAt: typeof item.addedAt === 'number' ? item.addedAt : Date.now(),
                addedBy: typeof item.addedBy === 'string' ? item.addedBy : 'Admin',
              });
            }
          }
          schedulePersistState();
        }
      }

      for (const streamId of validStreamIds) {
        const encodedStream = encodeURIComponent(streamId);
        const [deletedRes, msgsRes] = await Promise.all([
          fetch(`${firebaseDatabaseUrl}/live_chats/${encodedStream}/deleted.json`, {
            signal: AbortSignal.timeout(5000),
          }).catch(() => null),
          fetch(`${firebaseDatabaseUrl}/live_chats/${encodedStream}/messages.json`, {
            signal: AbortSignal.timeout(5000),
          }).catch(() => null),
        ]);

        if (deletedRes && deletedRes.ok) {
          const rawDeleted = (await deletedRes.json()) as Record<string, unknown> | null;
          if (rawDeleted && typeof rawDeleted === 'object') {
            for (const [delKey, val] of Object.entries(rawDeleted)) {
              if (val) {
                markMessageDeleted(streamId, decodeURIComponent(delKey));
              }
            }
          }
        }

        const currentList = (state.messagesByStream[streamId] || []).filter(
          (m) => !isMessageDeleted(streamId, m.id)
        );
        state.messagesByStream[streamId] = currentList;

        if (!msgsRes || !msgsRes.ok) continue;
        const rawMsgs = (await msgsRes.json()) as Record<string, Partial<LiveChatMessage>> | null;
        if (!rawMsgs || typeof rawMsgs !== 'object') continue;
        const existingIds = new Set(currentList.map((m) => m.id));
        const loaded: LiveChatMessage[] = [];
        for (const [msgKey, m] of Object.entries(rawMsgs)) {
          if (!m || typeof m.text !== 'string' || typeof m.senderName !== 'string') continue;
          const id = typeof m.id === 'string' ? m.id : msgKey;
          if (isMessageDeleted(streamId, id) || isMessageDeleted(streamId, msgKey)) {
            void fetch(
              `${firebaseDatabaseUrl}/live_chats/${encodedStream}/messages/${toRtdbSafeKey(
                msgKey
              )}.json`,
              { method: 'DELETE', signal: AbortSignal.timeout(5000) }
            ).catch(() => {});
            continue;
          }
          if (existingIds.has(id)) continue;
          loaded.push({
            id,
            streamId,
            viewerId: typeof m.viewerId === 'string' ? m.viewerId : 'anon',
            senderName: m.senderName,
            role: (m.role as ChatRole) || 'viewer',
            text: m.text,
            ...(m.replyTo ? { replyTo: m.replyTo } : {}),
            ...(typeof m.telegramMessageId === 'number'
              ? { telegramMessageId: m.telegramMessageId }
              : {}),
            createdAt: typeof m.createdAt === 'number' ? m.createdAt : 0,
          });
        }
        const merged = [...currentList, ...loaded].sort(compareMessagesChronologically);
        if (merged.length > MAX_MESSAGES_PER_STREAM) {
          const overflow = merged.slice(0, merged.length - MAX_MESSAGES_PER_STREAM);
          state.messagesByStream[streamId] = merged.slice(-MAX_MESSAGES_PER_STREAM);
          schedulePersistState();
          for (const old of overflow) {
            void deletePrunedMessageFromRtdb(streamId, old.id);
          }
        } else if (loaded.length > 0) {
          state.messagesByStream[streamId] = merged;
          schedulePersistState();
        }
      }
      persistStateNow();
    } catch {
      // Ignore boot hydration failures
    }
  }

  void hydrateFromRtdbOnBoot();

  // Moderator helpers
  function isViewerModerator(viewerId?: string, name?: string): boolean {
    const cleanId = isPersonalModViewerId(viewerId) ? viewerId.trim().slice(0, 80) : '';
    const cleanKey = typeof name === 'string' ? normalizeModKey(name) : '';
    const found = state.moderators.find(
      (m) =>
        (Boolean(cleanId) && isPersonalModViewerId(m.viewerId) && m.viewerId === cleanId) ||
        (Boolean(cleanKey) && m.key === cleanKey)
    );
    if (found && cleanId && !isPersonalModViewerId(found.viewerId)) {
      found.viewerId = cleanId;
      schedulePersistState();
      void syncModeratorToFirestoreRest(found, 'upsert');
    }
    return Boolean(found);
  }

  // Telegram Bot API helpers
  let migratedTelegramGroupId: string | null = null;

  function getTelegramConfig(): { token: string; groupId: string } | null {
    const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
    const groupId = migratedTelegramGroupId || (process.env.TELEGRAM_GROUP_ID || '').trim();
    if (!token || !groupId) return null;
    return { token, groupId };
  }

  async function sendToTelegramGroup(msg: LiveChatMessage): Promise<void> {
    const tg = getTelegramConfig();
    if (!tg) return;
    try {
      const streamLabel = escapeHtml(getStreamTitleById(msg.streamId));
      const roleTag =
        msg.role === 'admin'
          ? ' <b>[ADMIN]</b>'
          : msg.role === 'moderator'
            ? ' <b>[MOD]</b>'
            : '';
      const senderLabel = escapeHtml(msg.senderName);
      const replyLine = msg.replyTo
        ? `\n<i>↩ Replying to ${escapeHtml(msg.replyTo.senderName)}: ${escapeHtml(
            msg.replyTo.text.slice(0, 80)
          )}</i>`
        : '';
      const bodyText = escapeHtml(msg.text);

      const text = `<b>[${streamLabel}]</b> <b>${senderLabel}</b>${roleTag}${replyLine}\n${bodyText}`;

      let replyToTgMsgId: number | undefined;
      if (msg.replyTo) {
        const list = state.messagesByStream[msg.streamId] || [];
        const parentMsg = list.find((m) => m.id === msg.replyTo?.messageId);
        if (parentMsg && typeof parentMsg.telegramMessageId === 'number') {
          replyToTgMsgId = parentMsg.telegramMessageId;
        }
      }

      const sendOnce = async (
        targetChatId: string,
        replyMsgId?: number
      ): Promise<{
        ok?: boolean;
        result?: { message_id?: number };
        parameters?: { migrate_to_chat_id?: number | string };
      } | null> => {
        const payload: Record<string, unknown> = {
          chat_id: targetChatId,
          text,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        };
        if (typeof replyMsgId === 'number' && replyMsgId > 0) {
          payload.reply_to_message_id = replyMsgId;
        }
        const res = await fetch(
          `https://api.telegram.org/bot${tg.token}/sendMessage`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(6000),
          }
        );
        return (await res.json().catch(() => null)) as {
          ok?: boolean;
          result?: { message_id?: number };
          parameters?: { migrate_to_chat_id?: number | string };
        } | null;
      };

      let targetChatId = tg.groupId;
      let json = await sendOnce(targetChatId, replyToTgMsgId);
      if (json && !json.ok && json.parameters?.migrate_to_chat_id !== undefined) {
        migratedTelegramGroupId = String(json.parameters.migrate_to_chat_id);
        targetChatId = migratedTelegramGroupId;
        json = await sendOnce(targetChatId, replyToTgMsgId);
      }
      if (json && !json.ok && typeof replyToTgMsgId === 'number') {
        json = await sendOnce(targetChatId, undefined);
      }

      const tgMsgId = json?.ok ? json.result?.message_id : undefined;
      if (typeof tgMsgId === 'number') {
        if (isMessageDeleted(msg.streamId, msg.id)) {
          void deleteTelegramMessage(tgMsgId);
          return;
        }
        msg.telegramMessageId = tgMsgId;
        telegramMessageMap.set(tgMsgId, {
          streamId: msg.streamId,
          messageId: msg.id,
          senderName: msg.senderName,
          text: msg.text,
        });
        schedulePersistState();
        void syncMessageToFirestoreRest(msg);
      }
    } catch {
      // Non-blocking Telegram send
    }
  }

  async function deleteTelegramMessage(telegramMessageId?: number): Promise<void> {
    if (typeof telegramMessageId !== 'number') return;
    const tg = getTelegramConfig();
    if (!tg) return;
    try {
      await fetch(`https://api.telegram.org/bot${tg.token}/deleteMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: tg.groupId,
          message_id: telegramMessageId,
        }),
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      // Non-blocking Telegram delete
    }
  }

  // Live Viewer Tracking (supports 1,000+ concurrent WebSockets + HTTP fallback + cross-instance RTDB sync)
  const SERVER_INSTANCE_ID = `srv-${crypto.randomBytes(6).toString('hex')}`;
  const RTDB_VIEWER_TTL_MS = 135_000;
  const RTDB_BUCKET_TTL_MS = 75_000;
  const RTDB_LEGACY_SKEW_GUARD_MS = 15_000;

  const clients = new Set<ClientSocketMeta>();
  const httpViewersByStream = new Map<string, Map<string, number>>();
  const rateLimitMap = new Map<string, number>();

  const rtdbOtherCountByStream = new Map<string, number>();
  const lastSyncedBucketByStream = new Map<string, { c: number; t: number }>();
  const rtdbRefreshInFlight = new Set<string>();
  let rtdbServerOffsetMs = 0;
  let hasExactRtdbClock = false;
  let rtdbCountsEtag: string | null = null;
  let rtdbPollInFlight = false;
  let rtdbLastPolledAt = 0;
  let didBootstrapRtdbV2 = false;
  let rtdbSyncTimer: NodeJS.Timeout | null = null;
  let rtdbPollTimer: NodeJS.Timeout | null = null;
  let rtdbBucketHeartbeatTimer: NodeJS.Timeout | null = null;

  function getRtdbNow(): number {
    return Date.now() + rtdbServerOffsetMs;
  }

  function syncRtdbClockFromServerTs(ts: unknown): number | null {
    if (typeof ts === 'number' && Number.isFinite(ts) && ts > 1_700_000_000_000) {
      rtdbServerOffsetMs = ts - Date.now();
      hasExactRtdbClock = true;
      return ts;
    }
    return null;
  }

  function syncRtdbClockFromHeaders(res: globalThis.Response): void {
    const dateHeader = res.headers.get('date');
    if (!dateHeader) return;
    const parsed = Date.parse(dateHeader);
    if (!Number.isFinite(parsed) || parsed <= 1_700_000_000_000) return;
    if (!hasExactRtdbClock || Math.abs(parsed - getRtdbNow()) > 10_000) {
      rtdbServerOffsetMs = parsed - Date.now();
    }
  }

  function computeLocalViewerCounts(): Record<string, number> {
    const now = Date.now();
    const setsByStream = new Map<string, Set<string>>();

    for (const meta of clients) {
      if (meta.watchedStreamId && meta.viewerId) {
        let set = setsByStream.get(meta.watchedStreamId);
        if (!set) {
          set = new Set();
          setsByStream.set(meta.watchedStreamId, set);
        }
        set.add(meta.viewerId);
      }
    }

    for (const [streamId, viewerMap] of httpViewersByStream.entries()) {
      let set = setsByStream.get(streamId);
      for (const [viewerId, lastSeen] of viewerMap.entries()) {
        if (now - lastSeen > VIEWER_HTTP_TTL_MS) {
          viewerMap.delete(viewerId);
          continue;
        }
        if (!set) {
          set = new Set();
          setsByStream.set(streamId, set);
        }
        set.add(viewerId);
      }
    }

    const out: Record<string, number> = {};
    for (const [streamId, set] of setsByStream.entries()) {
      out[streamId] = set.size;
    }
    return out;
  }

  function computeViewerCounts(): Record<string, number> {
    const local = computeLocalViewerCounts();
    const out: Record<string, number> = {};
    for (const streamId of validStreamIds) {
      const localCount = local[streamId] ?? 0;
      const otherCount = rtdbOtherCountByStream.get(streamId) ?? 0;
      const total = localCount + otherCount;
      if (total > 0) {
        out[streamId] = total;
      }
    }
    return out;
  }

  let lastBroadcastCountsJson = '';
  let countsBroadcastTimer: NodeJS.Timeout | null = null;

  function flushViewerCountsBroadcast(): void {
    if (countsBroadcastTimer) {
      clearTimeout(countsBroadcastTimer);
      countsBroadcastTimer = null;
    }
    const counts = computeViewerCounts();
    const serialized = JSON.stringify({ type: 'viewer_counts', counts });
    if (serialized === lastBroadcastCountsJson) return;
    lastBroadcastCountsJson = serialized;

    for (const meta of clients) {
      if (meta.ws.readyState === WebSocket.OPEN) {
        meta.ws.send(serialized);
      }
    }
  }

  function broadcastViewerCountsSoon(immediate = false): void {
    if (immediate) {
      flushViewerCountsBroadcast();
      return;
    }
    if (countsBroadcastTimer) return;
    countsBroadcastTimer = setTimeout(() => {
      countsBroadcastTimer = null;
      flushViewerCountsBroadcast();
    }, 250);
  }

  async function refreshRtdbStreamSummary(streamId: string): Promise<void> {
    if (!firebaseDatabaseUrl || rtdbRefreshInFlight.has(streamId)) return;
    rtdbRefreshInFlight.add(streamId);
    try {
      const encodedStream = encodeURIComponent(streamId);
      const [v2Res, bucketsRes, legacyRes] = await Promise.all([
        fetch(`${firebaseDatabaseUrl}/live_viewers_v2/${encodedStream}.json`, {
          signal: AbortSignal.timeout(4500),
        }).catch(() => null),
        fetch(`${firebaseDatabaseUrl}/live_server_buckets/${encodedStream}.json`, {
          signal: AbortSignal.timeout(4500),
        }).catch(() => null),
        fetch(`${firebaseDatabaseUrl}/live_viewers/${encodedStream}.json`, {
          signal: AbortSignal.timeout(4500),
        }).catch(() => null),
      ]);

      if (!v2Res || !v2Res.ok) return;
      syncRtdbClockFromHeaders(v2Res);
      if (bucketsRes?.ok) syncRtdbClockFromHeaders(bucketsRes);

      const [rawV2, rawBuckets, rawLegacy] = await Promise.all([
        v2Res.json().catch(() => null) as Promise<Record<string, unknown> | null>,
        bucketsRes && bucketsRes.ok
          ? (bucketsRes.json().catch(() => null) as Promise<
              Record<string, { c?: unknown; t?: unknown }> | null
            >)
          : Promise.resolve(null),
        legacyRes && legacyRes.ok
          ? (legacyRes.json().catch(() => null) as Promise<Record<string, unknown> | null>)
          : Promise.resolve(null),
      ]);

      const rtdbNow = getRtdbNow();
      const activeDirectIds = new Set<string>();
      const staleV2Keys: string[] = [];

      if (rawV2 && typeof rawV2 === 'object') {
        for (const [key, val] of Object.entries(rawV2)) {
          if (
            typeof val === 'number' &&
            Number.isFinite(val) &&
            rtdbNow - val <= RTDB_VIEWER_TTL_MS &&
            val <= rtdbNow + 60_000
          ) {
            activeDirectIds.add(key);
          } else {
            staleV2Keys.push(key);
          }
        }
      }

      if (rawLegacy && typeof rawLegacy === 'object') {
        for (const [key, val] of Object.entries(rawLegacy)) {
          if (activeDirectIds.has(key)) continue;
          if (
            typeof val === 'number' &&
            Number.isFinite(val) &&
            rtdbNow - val <= RTDB_VIEWER_TTL_MS &&
            val <= rtdbNow + RTDB_LEGACY_SKEW_GUARD_MS
          ) {
            activeDirectIds.add(key);
          }
        }
      }

      let otherServerCount = 0;
      const staleServerKeys: string[] = [];
      if (rawBuckets && typeof rawBuckets === 'object') {
        for (const [srvId, entry] of Object.entries(rawBuckets)) {
          if (srvId === SERVER_INSTANCE_ID) continue;
          const c =
            entry && typeof entry === 'object' && typeof entry.c === 'number' && Number.isFinite(entry.c)
              ? Math.max(0, Math.floor(entry.c))
              : 0;
          const t =
            entry && typeof entry === 'object' && typeof entry.t === 'number' && Number.isFinite(entry.t)
              ? entry.t
              : 0;
          if (
            c > 0 &&
            t > 1_700_000_000_000 &&
            rtdbNow - t <= RTDB_BUCKET_TTL_MS &&
            t <= rtdbNow + 60_000
          ) {
            otherServerCount += c;
          } else {
            staleServerKeys.push(srvId);
          }
        }
      }

      for (const staleKey of staleV2Keys.slice(0, 8)) {
        void fetch(
          `${firebaseDatabaseUrl}/live_viewers_v2/${encodedStream}/${toRtdbSafeKey(staleKey)}.json`,
          { method: 'DELETE', signal: AbortSignal.timeout(4000) }
        ).catch(() => {});
      }
      for (const staleSrv of staleServerKeys.slice(0, 4)) {
        void fetch(
          `${firebaseDatabaseUrl}/live_server_buckets/${encodedStream}/${toRtdbSafeKey(staleSrv)}.json`,
          { method: 'DELETE', signal: AbortSignal.timeout(4000) }
        ).catch(() => {});
      }

      const otherCount = activeDirectIds.size + otherServerCount;
      rtdbOtherCountByStream.set(streamId, otherCount);

      const currentLocalCount = computeLocalViewerCounts()[streamId] ?? 0;
      const total = currentLocalCount + otherCount;

      const putRes = await fetch(
        `${firebaseDatabaseUrl}/live_viewer_counts_v2/${encodedStream}.json`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ c: total, t: { '.sv': 'timestamp' } }),
          signal: AbortSignal.timeout(4500),
        }
      ).catch(() => null);
      if (putRes?.ok) {
        const saved = (await putRes.json().catch(() => null)) as { t?: unknown } | null;
        syncRtdbClockFromServerTs(saved?.t);
      }

      rtdbCountsEtag = null;
      broadcastViewerCountsSoon(true);
    } catch {
      // Ignore transient RTDB summary refresh failures
    } finally {
      rtdbRefreshInFlight.delete(streamId);
    }
  }

  async function syncBucketsToRtdb(forceHeartbeat = false): Promise<void> {
    if (!firebaseDatabaseUrl) return;
    const local = computeLocalViewerCounts();
    const affectedStreams = new Set<string>([
      ...Object.keys(local),
      ...lastSyncedBucketByStream.keys(),
    ]);

    const changedStreams: string[] = [];
    await Promise.all(
      Array.from(affectedStreams).map(async (streamId) => {
        const localCount = local[streamId] ?? 0;
        const prev = lastSyncedBucketByStream.get(streamId);
        const prevCount = prev?.c ?? 0;
        const countChanged = localCount !== prevCount;
        const needsBeat = forceHeartbeat && localCount > 0;
        if (!countChanged && !needsBeat) return;

        const encodedStream = encodeURIComponent(streamId);
        const bucketUrl = `${firebaseDatabaseUrl}/live_server_buckets/${encodedStream}/${toRtdbSafeKey(
          SERVER_INSTANCE_ID
        )}.json`;

        if (localCount > 0) {
          try {
            const res = await fetch(bucketUrl, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ c: localCount, t: { '.sv': 'timestamp' } }),
              signal: AbortSignal.timeout(4000),
            });
            if (res.ok) {
              syncRtdbClockFromHeaders(res);
              const saved = (await res.json().catch(() => null)) as { t?: unknown } | null;
              const savedT = syncRtdbClockFromServerTs(saved?.t) ?? getRtdbNow();
              lastSyncedBucketByStream.set(streamId, { c: localCount, t: savedT });
            }
          } catch {
            // Ignore transient bucket PUT failure
          }
        } else {
          lastSyncedBucketByStream.delete(streamId);
          try {
            await fetch(bucketUrl, {
              method: 'DELETE',
              signal: AbortSignal.timeout(4000),
            });
          } catch {
            // Ignore transient bucket DELETE failure
          }
        }

        if (countChanged) {
          changedStreams.push(streamId);
        }
      })
    );

    if (changedStreams.length > 0) {
      await Promise.all(changedStreams.map((sid) => refreshRtdbStreamSummary(sid)));
    }
  }

  function scheduleRtdbBucketSync(): void {
    if (!firebaseDatabaseUrl || rtdbSyncTimer) return;
    rtdbSyncTimer = setTimeout(() => {
      rtdbSyncTimer = null;
      void syncBucketsToRtdb(false);
    }, 300);
  }

  async function pollRtdbViewerCounts(force = false): Promise<void> {
    if (!firebaseDatabaseUrl || rtdbPollInFlight) return;
    if (!force && Date.now() - rtdbLastPolledAt < 2_000) return;
    rtdbPollInFlight = true;
    rtdbLastPolledAt = Date.now();
    try {
      const headers: Record<string, string> = { 'X-Firebase-ETag': 'true' };
      if (rtdbCountsEtag) headers['If-None-Match'] = rtdbCountsEtag;
      const res = await fetch(`${firebaseDatabaseUrl}/live_viewer_counts_v2.json`, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(4500),
      });
      if (res.status === 304) {
        syncRtdbClockFromHeaders(res);
        return;
      }
      if (!res.ok) return;
      syncRtdbClockFromHeaders(res);
      const nextTag = res.headers.get('ETag');
      if (nextTag) rtdbCountsEtag = nextTag;

      const raw = (await res.json().catch(() => null)) as Record<
        string,
        { c?: unknown; t?: unknown }
      > | null;
      const rtdbNow = getRtdbNow();
      const staleNonZeroStreams: string[] = [];

      if (raw && typeof raw === 'object') {
        for (const streamId of validStreamIds) {
          const entry = raw[streamId];
          if (!entry || typeof entry !== 'object') {
            rtdbOtherCountByStream.set(streamId, 0);
            continue;
          }
          const c =
            typeof entry.c === 'number' && Number.isFinite(entry.c) && entry.c >= 0
              ? Math.floor(entry.c)
              : 0;
          const t = typeof entry.t === 'number' && Number.isFinite(entry.t) ? entry.t : 0;
          const isValid =
            t > 1_700_000_000_000 &&
            t <= rtdbNow + RTDB_LEGACY_SKEW_GUARD_MS &&
            rtdbNow - t <= RTDB_VIEWER_TTL_MS * 2;
          const syncedBucket = lastSyncedBucketByStream.get(streamId);

          if (!rtdbRefreshInFlight.has(streamId) && (!syncedBucket || t >= syncedBucket.t)) {
            const other = isValid ? Math.max(0, c - (syncedBucket?.c ?? 0)) : 0;
            rtdbOtherCountByStream.set(streamId, other);
          }

          if (c > 0 && (!isValid || rtdbNow - t > 35_000)) {
            staleNonZeroStreams.push(streamId);
          }
        }
      } else {
        for (const streamId of validStreamIds) {
          rtdbOtherCountByStream.set(streamId, 0);
        }
      }

      broadcastViewerCountsSoon(true);

      if (staleNonZeroStreams.length > 0) {
        await Promise.all(staleNonZeroStreams.slice(0, 3).map((sid) => refreshRtdbStreamSummary(sid)));
      } else if (!didBootstrapRtdbV2 && (!raw || !raw['live-pbb-extra'])) {
        didBootstrapRtdbV2 = true;
        await refreshRtdbStreamSummary('live-pbb-extra');
      }
    } catch {
      // Ignore transient RTDB count poll errors
    } finally {
      rtdbPollInFlight = false;
    }
  }

  function ensureRtdbBackgroundTimers(): void {
    if (!firebaseDatabaseUrl) return;
    if (!rtdbPollTimer) {
      rtdbPollTimer = setInterval(() => {
        if (clients.size === 0 && httpViewersByStream.size === 0) {
          if (rtdbPollTimer) {
            clearInterval(rtdbPollTimer);
            rtdbPollTimer = null;
          }
          return;
        }
        void pollRtdbViewerCounts(false);
      }, 4_500);
    }
    if (!rtdbBucketHeartbeatTimer) {
      rtdbBucketHeartbeatTimer = setInterval(() => {
        if (clients.size === 0 && httpViewersByStream.size === 0) {
          if (rtdbBucketHeartbeatTimer) {
            clearInterval(rtdbBucketHeartbeatTimer);
            rtdbBucketHeartbeatTimer = null;
          }
          return;
        }
        void syncBucketsToRtdb(true);
      }, 25_000);
    }
  }

  httpServer.on('close', () => {
    if (!firebaseDatabaseUrl) return;
    for (const streamId of lastSyncedBucketByStream.keys()) {
      void fetch(
        `${firebaseDatabaseUrl}/live_server_buckets/${encodeURIComponent(streamId)}/${toRtdbSafeKey(
          SERVER_INSTANCE_ID
        )}.json`,
        { method: 'DELETE' }
      ).catch(() => {});
    }
  });

  function broadcastToChatRoom(streamId: string, payload: unknown): void {
    const serialized = JSON.stringify(payload);
    for (const meta of clients) {
      if (meta.chatStreamId === streamId && meta.ws.readyState === WebSocket.OPEN) {
        meta.ws.send(serialized);
      }
    }
  }

  function broadcastModsUpdated(): void {
    for (const meta of clients) {
      if (meta.chatStreamId && meta.ws.readyState === WebSocket.OPEN) {
        meta.ws.send(
          JSON.stringify({
            type: 'mods_updated',
            moderators: state.moderators,
            isMod: isViewerModerator(
              meta.chatViewerId || undefined,
              meta.chatViewerName || undefined
            ),
          })
        );
      }
    }
  }

  function appendAndBroadcastMessage(msg: LiveChatMessage): void {
    if (isMessageDeleted(msg.streamId, msg.id)) return;
    const existing = state.messagesByStream[msg.streamId] || [];
    if (existing.some((m) => m.id === msg.id)) return;
    const lastOther = [...existing].reverse().find((m) => m.id !== msg.id) || null;
    const prevMsgId = lastOther ? lastOther.id : '';
    const lastCreatedAt =
      existing.length > 0 ? existing[existing.length - 1].createdAt : 0;
    if (msg.createdAt <= lastCreatedAt) {
      msg.createdAt = lastCreatedAt + 1;
    }
    existing.push(msg);
    existing.sort(compareMessagesChronologically);
    let prunedOld: LiveChatMessage[] = [];
    if (existing.length > MAX_MESSAGES_PER_STREAM) {
      prunedOld = existing.splice(0, existing.length - MAX_MESSAGES_PER_STREAM);
    }
    state.messagesByStream[msg.streamId] = existing;
    schedulePersistState();
    for (const old of prunedOld) {
      broadcastToChatRoom(msg.streamId, {
        type: 'chat_delete',
        streamId: msg.streamId,
        messageId: old.id,
      });
      void deletePrunedMessageFromRtdb(msg.streamId, old.id);
    }
    broadcastToChatRoom(msg.streamId, { type: 'chat_message', message: msg });
    void syncMessageToFirestoreRest(msg, prevMsgId);
  }

  async function deleteAndBroadcastMessage(
    streamId: string,
    messageId: string
  ): Promise<LiveChatMessage | null> {
    markMessageDeleted(streamId, messageId);
    const list = state.messagesByStream[streamId] || [];
    const idx = list.findIndex((m) => m.id === messageId);
    const [removed] = idx !== -1 ? list.splice(idx, 1) : [null];
    state.messagesByStream[streamId] = list.filter((m) => !isMessageDeleted(streamId, m.id));
    persistStateNow();
    broadcastToChatRoom(streamId, {
      type: 'chat_delete',
      streamId,
      messageId,
    });
    await Promise.all([
      deleteMessageFromFirestoreRest(streamId, messageId),
      deleteTelegramMessage(removed?.telegramMessageId),
    ]);
    return removed;
  }

  function handleIncomingTelegramUpdate(update: {
    message?: {
      message_id?: number;
      chat?: { id?: number | string };
      from?: { is_bot?: boolean; first_name?: string; username?: string };
      text?: string;
      reply_to_message?: { message_id?: number; text?: string };
    };
  }): void {
    const tg = getTelegramConfig();
    if (!tg || !update.message) return;

    const m = update.message;
    if (m.from?.is_bot) return;
    if (String(m.chat?.id ?? '') !== tg.groupId) return;

    const cleanText = sanitizeText(m.text);
    if (!cleanText || containsBlockedProfanity(cleanText)) return;

    let targetStreamId = INITIAL_LIVE_STREAMS.find((s) => s.isLive && !s.isOffline)?.id || 'live-prime-time';
    let replyTo: LiveChatReplyRef | undefined;

    if (typeof m.reply_to_message?.message_id === 'number') {
      const mapped = telegramMessageMap.get(m.reply_to_message.message_id);
      if (mapped) {
        targetStreamId = mapped.streamId;
        replyTo = {
          messageId: mapped.messageId,
          senderName: mapped.senderName,
          text: mapped.text.slice(0, 90),
        };
      }
    }

    const now = Date.now();
    const senderName =
      sanitizeName(m.from?.first_name || m.from?.username || 'Telegram') || 'Telegram';
    const msg: LiveChatMessage = {
      id: `m_${now.toString(36)}_tg_${m.message_id ?? crypto.randomBytes(4).toString('hex')}`,
      streamId: targetStreamId,
      viewerId: 'telegram-group',
      senderName,
      role: 'telegram',
      text: cleanText,
      replyTo,
      telegramMessageId: m.message_id,
      createdAt: now,
    };

    if (typeof m.message_id === 'number') {
      telegramMessageMap.set(m.message_id, {
        streamId: targetStreamId,
        messageId: msg.id,
        senderName: msg.senderName,
        text: msg.text,
      });
    }

    appendAndBroadcastMessage(msg);
  }

  // Optional background Telegram long-polling (auto-stops if webhook is configured)
  let lastTgUpdateOffset = 0;
  let tgPollingStopped = false;
  async function pollTelegramUpdatesLoop(): Promise<void> {
    while (!tgPollingStopped) {
      const tg = getTelegramConfig();
      if (!tg) {
        await new Promise((r) => setTimeout(r, 15_000));
        continue;
      }
      try {
        const res = await fetch(
          `https://api.telegram.org/bot${tg.token}/getUpdates?offset=${lastTgUpdateOffset}&timeout=20&allowed_updates=${encodeURIComponent('["message"]')}`,
          { signal: AbortSignal.timeout(25_000) }
        );
        if (res.status === 409) {
          // Webhook is active on Telegram — stop polling gracefully
          tgPollingStopped = true;
          return;
        }
        if (res.ok) {
          const data = (await res.json()) as {
            ok?: boolean;
            result?: Array<{ update_id: number; message?: Record<string, unknown> }>;
          };
          if (data.ok && Array.isArray(data.result)) {
            for (const upd of data.result) {
              if (typeof upd.update_id === 'number') {
                lastTgUpdateOffset = Math.max(lastTgUpdateOffset, upd.update_id + 1);
              }
              handleIncomingTelegramUpdate(upd as Parameters<typeof handleIncomingTelegramUpdate>[0]);
            }
          }
        }
      } catch {
        await new Promise((r) => setTimeout(r, 4000));
      }
    }
  }
  void pollTelegramUpdatesLoop();

  // Periodic stale HTTP viewer cleanup
  setInterval(() => {
    const now = Date.now();
    let changed = false;
    for (const viewerMap of httpViewersByStream.values()) {
      for (const [id, lastSeen] of viewerMap.entries()) {
        if (now - lastSeen > VIEWER_HTTP_TTL_MS) {
          viewerMap.delete(id);
          changed = true;
        }
      }
    }
    if (changed) {
      broadcastViewerCountsSoon();
      scheduleRtdbBucketSync();
    }
  }, 30_000);

  // WebSocket server (/ws/live)
  const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 });

  httpServer.on('upgrade', (request, socket, head) => {
    try {
      const reqUrl = new URL(request.url || '/', 'http://localhost');
      if (reqUrl.pathname !== '/ws/live') {
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (ws) => {
    const meta: ClientSocketMeta = {
      ws,
      wsKey: `ws:${crypto.randomBytes(6).toString('hex')}`,
      viewerId: null,
      watchedStreamId: null,
      chatStreamId: null,
      chatViewerId: null,
      chatViewerName: null,
      subscribedCounts: false,
    };
    const wasEmpty = clients.size === 0;
    clients.add(meta);
    ensureRtdbBackgroundTimers();
    if (wasEmpty) {
      void pollRtdbViewerCounts(true);
    }

    ws.on('message', (raw) => {
      try {
        const data = JSON.parse(String(raw)) as {
          type?: string;
          streamId?: unknown;
          viewerId?: unknown;
          name?: unknown;
        };

        if (data.type === 'ping') {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'pong' }));
          }
          return;
        }

        if (data.type === 'subscribe_counts') {
          meta.subscribedCounts = true;
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                type: 'viewer_counts',
                counts: computeViewerCounts(),
              })
            );
          }
          void pollRtdbViewerCounts(false);
          return;
        }

        if (data.type === 'watch') {
          const streamId = typeof data.streamId === 'string' ? data.streamId.trim() : '';
          const viewerId = typeof data.viewerId === 'string' ? data.viewerId.trim().slice(0, 80) : '';
          if (validStreamIds.has(streamId) && viewerId) {
            meta.watchedStreamId = streamId;
            meta.viewerId = viewerId;
            broadcastViewerCountsSoon();
            scheduleRtdbBucketSync();
            void pollRtdbViewerCounts(false);
          }
          return;
        }

        if (data.type === 'unwatch') {
          if (meta.watchedStreamId !== null) {
            meta.watchedStreamId = null;
            broadcastViewerCountsSoon();
            scheduleRtdbBucketSync();
          }
          return;
        }

        if (data.type === 'join_chat') {
          const streamId = typeof data.streamId === 'string' ? data.streamId.trim() : '';
          if (!validStreamIds.has(streamId)) return;
          const viewerId =
            typeof data.viewerId === 'string' ? data.viewerId.trim().slice(0, 80) : '';
          const viewerName = sanitizeName(data.name);

          meta.chatStreamId = streamId;
          meta.chatViewerId = viewerId || null;
          meta.chatViewerName = viewerName || null;

          if (ws.readyState === WebSocket.OPEN) {
            const visibleMessages = (state.messagesByStream[streamId] || []).filter(
              (m) => !isMessageDeleted(streamId, m.id)
            );
            ws.send(
              JSON.stringify({
                type: 'chat_init',
                streamId,
                messages: visibleMessages,
                moderators: state.moderators,
                isMod: isViewerModerator(viewerId, viewerName),
              })
            );
          }
          return;
        }

        if (data.type === 'leave_chat') {
          meta.chatStreamId = null;
        }
      } catch {
        // Ignore malformed client WS messages
      }
    });

    ws.on('close', () => {
      const hadWatch = meta.watchedStreamId !== null;
      clients.delete(meta);
      if (hadWatch) {
        broadcastViewerCountsSoon();
        scheduleRtdbBucketSync();
      }
    });
  });

  // HTTP API Routes for Live Viewers & Live Chat
  app.use('/api/viewers', express.json({ limit: '8kb' }));
  app.use('/api/live-chat', express.json({ limit: '64kb' }));

  app.get('/api/viewers', async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    await pollRtdbViewerCounts(false);
    res.json({ counts: computeViewerCounts() });
  });

  app.post('/api/viewers/heartbeat', async (req: Request, res: Response) => {
    const streamId = typeof req.body?.streamId === 'string' ? req.body.streamId.trim() : '';
    const viewerId = typeof req.body?.viewerId === 'string' ? req.body.viewerId.trim().slice(0, 80) : '';
    if (!validStreamIds.has(streamId) || !viewerId) {
      res.status(400).json({ error: 'Invalid streamId or viewerId' });
      return;
    }
    let map = httpViewersByStream.get(streamId);
    if (!map) {
      map = new Map();
      httpViewersByStream.set(streamId, map);
    }
    map.set(viewerId, Date.now());
    ensureRtdbBackgroundTimers();
    broadcastViewerCountsSoon();
    scheduleRtdbBucketSync();
    await pollRtdbViewerCounts(false);
    res.json({ counts: computeViewerCounts() });
  });

  app.get('/api/live-chat/messages', (req: Request, res: Response) => {
    const streamId = typeof req.query.streamId === 'string' ? req.query.streamId.trim() : '';
    if (!validStreamIds.has(streamId)) {
      res.status(400).json({ error: 'Invalid live streamId' });
      return;
    }
    const viewerId = typeof req.query.viewerId === 'string' ? req.query.viewerId.trim() : '';
    const name = sanitizeName(req.query.name);

    res.setHeader('Cache-Control', 'no-store');
    const visibleMessages = (state.messagesByStream[streamId] || []).filter(
      (m) => !isMessageDeleted(streamId, m.id)
    );
    res.json({
      messages: visibleMessages,
      moderators: state.moderators,
      isMod: isViewerModerator(viewerId, name),
    });
  });

  app.post('/api/live-chat/messages', (req: Request, res: Response) => {
    const streamId = typeof req.body?.streamId === 'string' ? req.body.streamId.trim() : '';
    if (!validStreamIds.has(streamId)) {
      res.status(400).json({ error: 'Invalid live streamId' });
      return;
    }

    const adminAuth = verifyAdminToken(req.headers.authorization);
    const viewerId =
      typeof req.body?.viewerId === 'string' && req.body.viewerId.trim()
        ? req.body.viewerId.trim().slice(0, 80)
        : 'anon';
    const rawSenderName = sanitizeName(req.body?.senderName);
    const senderName = adminAuth.valid
      ? adminAuth.displayName || 'Admin'
      : rawSenderName;

    if (!senderName) {
      res.status(400).json({ error: 'Display name is required.' });
      return;
    }
    if (!adminAuth.valid && containsBlockedProfanity(senderName)) {
      res.status(400).json({ error: 'Display name contains blocked words.' });
      return;
    }

    const cleanText = sanitizeText(req.body?.text);
    if (!cleanText) {
      res.status(400).json({ error: 'Message cannot be empty.' });
      return;
    }
    if (containsBlockedProfanity(cleanText)) {
      res.status(400).json({ error: 'Message blocked: inappropriate language is not allowed.' });
      return;
    }

    const rateKey = `${streamId}:${viewerId}`;
    const now = Date.now();
    const lastSent = rateLimitMap.get(rateKey) || 0;
    if (!adminAuth.valid && now - lastSent < CHAT_RATE_LIMIT_MS) {
      res.status(429).json({ error: 'You are sending messages too fast.' });
      return;
    }
    rateLimitMap.set(rateKey, now);

    const role: ChatRole = adminAuth.valid
      ? 'admin'
      : isViewerModerator(viewerId, senderName)
        ? 'moderator'
        : 'viewer';

    let replyTo: LiveChatReplyRef | undefined;
    if (req.body?.replyTo && typeof req.body.replyTo === 'object') {
      const rId =
        typeof req.body.replyTo.messageId === 'string'
          ? req.body.replyTo.messageId.trim().slice(0, 80)
          : '';
      const rName = sanitizeName(req.body.replyTo.senderName);
      const rText = sanitizeText(req.body.replyTo.text).slice(0, 100);
      if (rId && rName && rText) {
        replyTo = { messageId: rId, senderName: rName, text: rText };
      }
    }

    const message: LiveChatMessage = {
      id: `m_${now.toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
      streamId,
      viewerId: adminAuth.valid ? 'admin' : viewerId,
      senderName,
      role,
      text: cleanText,
      ...(replyTo ? { replyTo } : {}),
      createdAt: now,
    };

    appendAndBroadcastMessage(message);
    void sendToTelegramGroup(message);

    res.status(201).json({ ok: true, message });
  });

  app.delete('/api/live-chat/messages/:messageId', async (req: Request, res: Response) => {
    const streamId = typeof req.query.streamId === 'string' ? req.query.streamId.trim() : '';
    const messageId = String(req.params.messageId || '').trim();
    if (!validStreamIds.has(streamId) || !messageId) {
      res.status(400).json({ error: 'Invalid streamId or messageId' });
      return;
    }

    const adminAuth = verifyAdminToken(req.headers.authorization);
    const viewerId =
      typeof req.body?.viewerId === 'string' && req.body.viewerId.trim()
        ? req.body.viewerId.trim()
        : typeof req.query.viewerId === 'string'
          ? req.query.viewerId.trim()
          : '';
    const senderName = sanitizeName(
      typeof req.body?.senderName === 'string' && req.body.senderName.trim()
        ? req.body.senderName
        : req.query.senderName
    );
    const isMod = isViewerModerator(viewerId, senderName);

    if (!adminAuth.valid && !isMod) {
      res.status(403).json({ error: 'Only admin or moderators can delete messages.' });
      return;
    }

    const list = state.messagesByStream[streamId] || [];
    const target = list.find((m) => m.id === messageId);
    if (target && !adminAuth.valid && target.role === 'admin') {
      res.status(403).json({ error: 'Moderators cannot delete admin messages.' });
      return;
    }

    await deleteAndBroadcastMessage(streamId, messageId);
    res.json({ ok: true });
  });

  app.post('/api/live-chat/admin/verify', (req: Request, res: Response) => {
    const configuredCode = (process.env.LIVE_CHAT_ADMIN_CODE || '').trim();
    if (!configuredCode) {
      res.status(503).json({
        error: 'Admin code is not configured yet (set LIVE_CHAT_ADMIN_CODE).',
      });
      return;
    }

    const submittedCode = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    if (!submittedCode || !constantTimeHashEqual(submittedCode, configuredCode)) {
      res.status(403).json({ error: 'Incorrect admin code.' });
      return;
    }

    const displayName = sanitizeName(req.body?.displayName) || 'Admin';
    const adminToken = signAdminToken(displayName);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, adminToken, displayName });
  });

  app.get('/api/live-chat/moderators', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ moderators: state.moderators });
  });

  app.post('/api/live-chat/moderators', (req: Request, res: Response) => {
    const adminAuth = verifyAdminToken(req.headers.authorization);
    if (!adminAuth.valid) {
      res.status(403).json({ error: 'Admin authorization required.' });
      return;
    }

    const name = sanitizeName(req.body?.name);
    if (!name) {
      res.status(400).json({ error: 'Moderator name is required.' });
      return;
    }
    const viewerId = isPersonalModViewerId(req.body?.viewerId)
      ? req.body.viewerId.trim().slice(0, 80)
      : undefined;
    const key = normalizeModKey(name);

    const existing = state.moderators.find((m) => m.key === key);
    if (existing) {
      if (viewerId && !isPersonalModViewerId(existing.viewerId)) {
        existing.viewerId = viewerId;
      }
      schedulePersistState();
      void syncModeratorToFirestoreRest(existing, 'upsert');
      broadcastModsUpdated();
      res.json({ ok: true, moderators: state.moderators });
      return;
    }

    const mod: LiveChatModerator = {
      key,
      name,
      ...(viewerId ? { viewerId } : {}),
      addedAt: Date.now(),
      addedBy: adminAuth.displayName || 'Admin',
    };
    state.moderators.push(mod);
    schedulePersistState();
    void syncModeratorToFirestoreRest(mod, 'upsert');
    broadcastModsUpdated();
    res.status(201).json({ ok: true, moderators: state.moderators });
  });

  app.delete('/api/live-chat/moderators/:key', (req: Request, res: Response) => {
    const adminAuth = verifyAdminToken(req.headers.authorization);
    if (!adminAuth.valid) {
      res.status(403).json({ error: 'Admin authorization required.' });
      return;
    }

    const rawKey = decodeURIComponent(String(req.params.key || '')).trim().toLowerCase();
    const idx = state.moderators.findIndex((m) => m.key === rawKey);
    if (idx === -1) {
      res.status(404).json({ error: 'Moderator not found' });
      return;
    }
    const [removed] = state.moderators.splice(idx, 1);
    schedulePersistState();
    void syncModeratorToFirestoreRest(removed, 'delete');
    broadcastModsUpdated();
    res.json({ ok: true, moderators: state.moderators });
  });

  app.get('/api/live-chat/profile', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const cookies = parseRequestCookies(req.headers.cookie);

    const cookieProfileRaw =
      cookies.collabextra_live_chat_profile || cookies.collabextra_live_chat_profile_p;
    let cookieProfile: LiveChatProfile | null = null;
    if (cookieProfileRaw) {
      try {
        const parsed = JSON.parse(cookieProfileRaw) as Partial<LiveChatProfile>;
        const cleanName = sanitizeName(parsed.name);
        const cleanId =
          typeof parsed.viewerId === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(parsed.viewerId.trim())
            ? parsed.viewerId.trim()
            : '';
        if (cleanName && cleanId) {
          cookieProfile = {
            viewerId: cleanId,
            name: cleanName,
            locked: true,
            savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
          };
        }
      } catch {
        // Ignore malformed cookie profile
      }
    }

    const queryViewerId =
      typeof req.query.viewerId === 'string' &&
      /^[a-zA-Z0-9_-]{8,80}$/.test(req.query.viewerId.trim())
        ? req.query.viewerId.trim()
        : '';
    const cookieViewerId =
      cookies.collabextra_live_viewer_id || cookies.collabextra_live_viewer_id_p || '';
    const validCookieVid = /^[a-zA-Z0-9_-]{8,80}$/.test(cookieViewerId)
      ? cookieViewerId
      : '';

    const lookupId = cookieProfile?.viewerId || validCookieVid || queryViewerId;
    let found: LiveChatProfile | null = lookupId
      ? state.profilesByViewerId[lookupId] || null
      : null;

    if (!found && lookupId) {
      found = await fetchProfileFromRtdbRest(lookupId);
      if (found) {
        state.profilesByViewerId[lookupId] = found;
        schedulePersistState();
      }
    }

    if (!found && cookieProfile) {
      found = cookieProfile;
      state.profilesByViewerId[cookieProfile.viewerId] = cookieProfile;
      schedulePersistState();
      void syncProfileToRtdbRest(cookieProfile);
    }

    if (found) {
      setProfileResponseCookies(req, res, found);
    }
    res.json({ profile: found });
  });

  app.post('/api/live-chat/profile', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const rawViewerId =
      typeof req.body?.viewerId === 'string' ? req.body.viewerId.trim() : '';
    const viewerId = /^[a-zA-Z0-9_-]{8,80}$/.test(rawViewerId) ? rawViewerId : '';
    const name = sanitizeName(req.body?.name);

    if (!viewerId || !name) {
      res.status(400).json({ error: 'Valid viewerId and display name are required.' });
      return;
    }
    if (containsBlockedProfanity(name)) {
      res.status(400).json({ error: 'Display name contains blocked words.' });
      return;
    }

    const existing = state.profilesByViewerId[viewerId];
    const profile: LiveChatProfile = existing
      ? existing
      : {
          viewerId,
          name,
          locked: true,
          savedAt:
            typeof req.body?.savedAt === 'number' && Number.isFinite(req.body.savedAt)
              ? req.body.savedAt
              : Date.now(),
        };

    if (!existing) {
      state.profilesByViewerId[viewerId] = profile;
      persistStateNow();
      void syncProfileToRtdbRest(profile);
    }

    setProfileResponseCookies(req, res, profile);
    res.json({ ok: true, profile });
  });

  app.post('/api/live-chat/telegram-webhook', (req: Request, res: Response) => {
    const expectedSecret = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
    if (expectedSecret) {
      const provided = String(req.headers['x-telegram-bot-api-secret-token'] || '').trim();
      if (!provided || !constantTimeHashEqual(provided, expectedSecret)) {
        res.status(403).json({ error: 'Invalid webhook secret' });
        return;
      }
    }
    handleIncomingTelegramUpdate(
      req.body as Parameters<typeof handleIncomingTelegramUpdate>[0]
    );
    res.json({ ok: true });
  });
}
