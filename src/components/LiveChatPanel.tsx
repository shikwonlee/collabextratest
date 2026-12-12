import {
  CornerUpLeft,
  Send,
  Shield,
  ShieldOff,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { FormEvent, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addLiveChatModerator,
  deleteLiveChatMessage,
  getAdminSession,
  getPersistentViewerId,
  hydrateSavedChatProfileAsync,
  isAdminTriggerName,
  loadSavedChatProfile,
  persistChatProfileEverywhere,
  removeLiveChatModerator,
  sanitizeChatText,
  sanitizeDisplayName,
  saveLockedChatProfile,
  sendLiveChatMessage,
  sortLiveChatMessages,
  subscribeLiveChatRoom,
  updateLiveChatIdentity,
  verifyLiveChatAdminCode,
} from '../services/liveRealtime';
import { containsBlockedProfanity } from '../utils/profanityFilter';
import type {
  LiveChatMessage,
  LiveChatModerator,
  LiveChatProfile,
  LiveChatReplyRef,
} from '../types/liveChat';

interface LiveChatPanelProps {
  streamId: string;
  streamTitle: string;
  viewerCount: number | null;
  onClose: () => void;
}

const AVATAR_TONES = [
  'bg-stone-200 text-stone-700 dark:bg-stone-800 dark:text-stone-200',
  'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200',
  'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200',
  'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200',
  'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200',
];

function getAvatarTone(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

function getInitial(name: string): string {
  const clean = name.trim();
  return clean ? clean.charAt(0).toUpperCase() : '?';
}

function formatChatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

const MAX_RENDERED_MESSAGES = 60;

interface LiveChatRowProps {
  message: LiveChatMessage;
  canDelete: boolean;
  isAdmin: boolean;
  isSenderMod: boolean;
  isHighlighted: boolean;
  registerMessageRef: (messageId: string, el: HTMLDivElement | null) => void;
  onReply: (msg: LiveChatMessage) => void;
  onDelete: (msg: LiveChatMessage) => void;
  onToggleModerator: (msg: LiveChatMessage, currentlyMod: boolean) => void;
  onJumpToMessage: (targetMessageId: string) => void;
}

function isAssignableModTarget(msg: LiveChatMessage): boolean {
  if (msg.role === 'admin' || msg.role === 'telegram') return false;
  if (msg.viewerId === 'admin' || msg.viewerId === 'telegram-group') return false;
  if (msg.viewerId?.startsWith('tg:')) return false;
  return Boolean(msg.senderName.trim());
}

const LiveChatRow = memo(function LiveChatRow({
  message,
  canDelete,
  isAdmin,
  isSenderMod,
  isHighlighted,
  registerMessageRef,
  onReply,
  onDelete,
  onToggleModerator,
  onJumpToMessage,
}: LiveChatRowProps) {
  const isMsgAdmin = message.role === 'admin';
  const isMsgMod = message.role === 'moderator' || isSenderMod;
  const isMsgTelegram = message.role === 'telegram';
  const canToggleMod = isAdmin && isAssignableModTarget(message);

  const avatarClass = isMsgAdmin
    ? 'bg-amber-600 text-white dark:bg-amber-500 dark:text-[#141413]'
    : isMsgMod
      ? 'bg-[#1D4ED8] text-white dark:bg-sky-500 dark:text-[#141413]'
      : getAvatarTone(message.senderName);

  const surfaceClass = isHighlighted
    ? 'bg-[#1D4ED8]/[0.11] dark:bg-sky-400/[0.15] border-[#1D4ED8]/50 dark:border-sky-400/55 ring-2 ring-[#1D4ED8]/30 dark:ring-sky-400/35 shadow-sm'
    : isMsgAdmin
      ? 'bg-amber-500/[0.08] dark:bg-amber-400/[0.09] border-amber-600/20 dark:border-amber-400/25 hover:bg-amber-500/[0.11] dark:hover:bg-amber-400/[0.12]'
      : isMsgMod
        ? 'bg-[#1D4ED8]/[0.055] dark:bg-sky-400/[0.075] border-[#1D4ED8]/15 dark:border-sky-400/20 hover:bg-[#1D4ED8]/[0.08] dark:hover:bg-sky-400/[0.1]'
        : 'bg-white/90 dark:bg-white/[0.04] border-[#161614]/[0.07] dark:border-white/[0.07] hover:bg-white dark:hover:bg-white/[0.065]';

  return (
    <div
      ref={(el) => registerMessageRef(message.id, el)}
      data-message-id={message.id}
      className={`group rounded-xl border px-2.5 py-2 md:px-3 md:py-2.5 transition-all duration-200 ${surfaceClass}`}
    >
      <div className="flex items-start gap-2 md:gap-2.5">
        <span
          aria-hidden="true"
          className={`mt-0.5 w-6 h-6 md:w-7 md:h-7 rounded-full shrink-0 inline-flex items-center justify-center text-[10.5px] md:text-xs font-semibold select-none ${avatarClass}`}
        >
          {getInitial(message.senderName)}
        </span>

        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-start justify-between gap-1.5">
            <div className="min-w-0 flex-1 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
              <span
                className={`truncate max-w-full text-[11.5px] md:text-[12.5px] font-semibold leading-snug ${
                  isMsgAdmin
                    ? 'text-amber-700 dark:text-amber-300'
                    : isMsgMod
                      ? 'text-[#1D4ED8] dark:text-sky-300'
                      : 'text-[#161614] dark:text-[#F3F3EF]'
                }`}
              >
                {message.senderName}
              </span>
              {isMsgAdmin && (
                <span className="shrink-0 text-[10px] font-semibold text-amber-700/90 dark:text-amber-300/90">
                  · Admin
                </span>
              )}
              {!isMsgAdmin && isMsgMod && (
                <span className="shrink-0 text-[10px] font-semibold text-[#1D4ED8]/90 dark:text-sky-300/90">
                  · Mod
                </span>
              )}
              {!isMsgAdmin && !isMsgMod && isMsgTelegram && (
                <span className="shrink-0 text-[10px] font-medium text-[#161614]/50 dark:text-white/45">
                  · TG
                </span>
              )}
              <span className="shrink-0 whitespace-nowrap text-[10px] text-[#161614]/45 dark:text-white/40 tabular-nums select-none">
                {formatChatTime(message.createdAt)}
              </span>
            </div>

            <div className="shrink-0 flex items-center gap-0.5 -mr-1 -mt-0.5 opacity-100">
              <button
                type="button"
                onClick={() => onReply(message)}
                title={`Reply to ${message.senderName}`}
                aria-label={`Reply to ${message.senderName}`}
                className="p-1 md:p-1.5 rounded-lg text-[#161614]/55 hover:text-[#161614] hover:bg-[#161614]/8 dark:text-white/55 dark:hover:text-white dark:hover:bg-white/10 cursor-pointer"
              >
                <CornerUpLeft className="w-3 h-3 md:w-3.5 md:h-3.5" />
              </button>

              {canToggleMod && (
                <button
                  type="button"
                  onClick={() => onToggleModerator(message, isSenderMod)}
                  title={
                    isSenderMod
                      ? `Remove mod ${message.senderName}`
                      : `Make ${message.senderName} moderator`
                  }
                  aria-label={
                    isSenderMod
                      ? `Remove moderator ${message.senderName}`
                      : `Add moderator ${message.senderName}`
                  }
                  className={`p-1 md:p-1.5 rounded-lg hover:bg-[#161614]/8 dark:hover:bg-white/10 cursor-pointer ${
                    isSenderMod
                      ? 'text-[#1D4ED8] dark:text-sky-300'
                      : 'text-[#161614]/55 hover:text-[#1D4ED8] dark:text-white/55 dark:hover:text-sky-300'
                  }`}
                >
                  {isSenderMod ? (
                    <ShieldOff className="w-3 h-3 md:w-3.5 md:h-3.5" />
                  ) : (
                    <Shield className="w-3 h-3 md:w-3.5 md:h-3.5" />
                  )}
                </button>
              )}

              {canDelete && (
                <button
                  type="button"
                  onClick={() => onDelete(message)}
                  title="Delete message"
                  aria-label="Delete message"
                  className="p-1 md:p-1.5 rounded-lg text-[#161614]/60 hover:text-red-600 hover:bg-red-500/10 dark:text-white/60 dark:hover:text-red-400 dark:hover:bg-red-500/15 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3 md:w-3.5 md:h-3.5" />
                </button>
              )}
            </div>
          </div>

          {message.replyTo && (
            <button
              type="button"
              onClick={() => onJumpToMessage(message.replyTo!.messageId)}
              title="Jump to replied message"
              aria-label={`Jump to message from ${message.replyTo.senderName}`}
              className="w-full text-left rounded-lg border border-[#161614]/10 dark:border-white/10 bg-[#161614]/[0.03] dark:bg-white/[0.045] hover:bg-[#1D4ED8]/[0.07] dark:hover:bg-sky-400/[0.1] hover:border-[#1D4ED8]/25 dark:hover:border-sky-400/30 px-2 py-1 md:px-2.5 md:py-1.5 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-1 text-[10px] md:text-[10.5px] font-semibold text-[#1D4ED8] dark:text-sky-300">
                <CornerUpLeft className="w-2.5 h-2.5 shrink-0 opacity-80" />
                <span className="truncate">Replying to {message.replyTo.senderName}</span>
              </div>
              <p className="mt-0.5 text-[10.5px] md:text-[11.5px] leading-snug text-[#161614]/65 dark:text-white/60 line-clamp-1 break-words">
                {message.replyTo.text}
              </p>
            </button>
          )}

          <p className="text-[12.5px] md:text-[13.5px] leading-[1.45] text-[#161614] dark:text-[#F3F3EF] break-words whitespace-pre-wrap">
            {message.text}
          </p>
        </div>
      </div>
    </div>
  );
});

export function LiveChatPanel({
  streamId,
  streamTitle,
  viewerCount,
  onClose,
}: LiveChatPanelProps) {
  const fallbackViewerId = useMemo(() => getPersistentViewerId(), []);
  const [profile, setProfile] = useState<LiveChatProfile | null>(() => loadSavedChatProfile());
  const viewerId = profile?.viewerId || fallbackViewerId;
  const [nameInput, setNameInput] = useState('');

  const initialAdmin = getAdminSession();
  const [isAdmin, setIsAdmin] = useState(Boolean(initialAdmin.token));
  const [adminDisplayName, setAdminDisplayName] = useState(initialAdmin.displayName || 'Admin');
  const [adminGateOpen, setAdminGateOpen] = useState(false);
  const [adminCodeInput, setAdminCodeInput] = useState('');
  const [adminLabelInput, setAdminLabelInput] = useState('Admin');
  const [adminVerifying, setAdminVerifying] = useState(false);

  const [messages, setMessages] = useState<LiveChatMessage[]>([]);
  const [moderators, setModerators] = useState<LiveChatModerator[]>([]);
  const [isMod, setIsMod] = useState(false);

  const [textInput, setTextInput] = useState('');
  const [replyingTo, setReplyingTo] = useState<LiveChatReplyRef | null>(null);
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [modDrawerOpen, setModDrawerOpen] = useState(false);
  const [newModNameInput, setNewModNameInput] = useState('');
  const [modBusy, setModBusy] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  const deletedIdsRef = useRef<Set<string>>(new Set());
  const recentLocalMessagesRef = useRef<
    Map<string, { msg: LiveChatMessage; savedAt: number }>
  >(new Map());
  const messageRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const highlightTimerRef = useRef<number | null>(null);
  const jumpNoticeTimerRef = useRef<number | null>(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const [jumpNotice, setJumpNotice] = useState<string | null>(null);
  const [showJumpToBottom, setShowJumpToBottom] = useState(false);

  const effectiveName = isAdmin ? adminDisplayName : profile?.name || '';

  const registerMessageRef = useCallback(
    (messageId: string, el: HTMLDivElement | null) => {
      if (el) {
        messageRefs.current.set(messageId, el);
      } else {
        messageRefs.current.delete(messageId);
      }
    },
    []
  );

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
      if (jumpNoticeTimerRef.current !== null) {
        window.clearTimeout(jumpNoticeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let active = true;
    const syncProfile = loadSavedChatProfile();
    if (syncProfile) {
      void persistChatProfileEverywhere(syncProfile);
    } else {
      void hydrateSavedChatProfileAsync().then((restored) => {
        if (active && restored) {
          setProfile((prev) => prev || restored);
        }
      });
    }

    const onStorage = (e: StorageEvent) => {
      if (e.key === 'collabextra_live_chat_profile') {
        const latest = loadSavedChatProfile();
        if (latest) {
          setProfile(latest);
        }
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      active = false;
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => {
    setReplyingTo(null);
    setErrorMsg(null);
    setJumpNotice(null);
    setHighlightedMessageId(null);
    deletedIdsRef.current.clear();
    recentLocalMessagesRef.current.clear();
    messageRefs.current.clear();
    stickToBottomRef.current = true;
    setShowJumpToBottom(false);

    const unsubscribe = subscribeLiveChatRoom(
      streamId,
      viewerId,
      profile?.name || (isAdmin ? adminDisplayName : ''),
      {
        onInit: (payload) => {
          const visible = payload.messages.filter(
            (m) => !deletedIdsRef.current.has(m.id)
          );
          const remoteIds = new Set(visible.map((m) => m.id));
          const now = Date.now();
          for (const [id, entry] of recentLocalMessagesRef.current.entries()) {
            if (deletedIdsRef.current.has(id) || remoteIds.has(id) || now - entry.savedAt > 30_000) {
              recentLocalMessagesRef.current.delete(id);
            } else if (entry.msg.streamId === streamId) {
              visible.push(entry.msg);
            }
          }
          setMessages(sortLiveChatMessages(visible).slice(-MAX_RENDERED_MESSAGES));
          setModerators(payload.moderators);
          setIsMod(payload.isMod);
        },
        onMessage: (msg) => {
          if (deletedIdsRef.current.has(msg.id)) return;
          recentLocalMessagesRef.current.delete(msg.id);
          setMessages((prev) => {
            if (prev.some((m) => m.id === msg.id)) return prev;
            return sortLiveChatMessages([...prev, msg]).slice(-MAX_RENDERED_MESSAGES);
          });
        },
        onDelete: (messageId) => {
          deletedIdsRef.current.add(messageId);
          recentLocalMessagesRef.current.delete(messageId);
          setMessages((prev) => prev.filter((m) => m.id !== messageId));
        },
        onModsUpdated: (nextMods, nextIsMod) => {
          setModerators(nextMods);
          setIsMod(nextIsMod);
        },
      }
    );

    return () => {
      unsubscribe();
    };
  }, [streamId, viewerId]);

  useEffect(() => {
    if (effectiveName) {
      updateLiveChatIdentity(viewerId, effectiveName);
    }
  }, [effectiveName, viewerId]);

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    stickToBottomRef.current = true;
    setShowJumpToBottom(false);
  }, []);

  useEffect(() => {
    if (stickToBottomRef.current) {
      const raf = window.requestAnimationFrame(scrollToBottom);
      return () => window.cancelAnimationFrame(raf);
    }
    if (messages.length > 0) {
      setShowJumpToBottom(true);
    }
  }, [messages, scrollToBottom]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atBottom = distanceFromBottom < 48;
    stickToBottomRef.current = atBottom;
    if (atBottom) {
      setShowJumpToBottom(false);
    }
  }, []);

  const handleNameChange = useCallback(async (val: string) => {
    setNameInput(val);
    setErrorMsg(null);
    if (await isAdminTriggerName(val)) {
      setAdminGateOpen(true);
      setNameInput('');
    }
  }, []);

  const handleSaveName = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      if (profile) return;
      const clean = sanitizeDisplayName(nameInput);
      if (!clean) {
        setErrorMsg('Please enter a name to join chat.');
        return;
      }
      if (await isAdminTriggerName(clean)) {
        setAdminGateOpen(true);
        setNameInput('');
        setErrorMsg(null);
        return;
      }
      if (containsBlockedProfanity(clean)) {
        setErrorMsg('Please choose a respectful display name.');
        return;
      }
      try {
        const saved = saveLockedChatProfile(clean);
        setProfile(saved);
        setNameInput('');
        setErrorMsg(null);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to save name.');
      }
    },
    [nameInput, profile]
  );

  const handleVerifyAdmin = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      if (adminVerifying) return;
      const trimmedCode = adminCodeInput.trim();
      if (!trimmedCode) {
        setErrorMsg('Enter the admin code.');
        return;
      }
      setAdminVerifying(true);
      setErrorMsg(null);
      try {
        const verified = await verifyLiveChatAdminCode(
          trimmedCode,
          sanitizeDisplayName(adminLabelInput) || 'Admin'
        );
        setIsAdmin(true);
        setAdminDisplayName(verified.displayName);
        setAdminGateOpen(false);
        setAdminCodeInput('');
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Verification failed.');
      } finally {
        setAdminVerifying(false);
      }
    },
    [adminCodeInput, adminLabelInput, adminVerifying]
  );

  const handleSend = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      if (sending) return;
      if (!effectiveName) {
        setErrorMsg('Save your name first to send messages.');
        return;
      }
      const cleanText = sanitizeChatText(textInput);
      if (!cleanText) return;
      if (containsBlockedProfanity(cleanText)) {
        setErrorMsg('Message blocked: inappropriate words or slurs are not allowed.');
        return;
      }

      setSending(true);
      setErrorMsg(null);
      try {
        const created = await sendLiveChatMessage({
          streamId,
          streamTitle,
          viewerId,
          senderName: effectiveName,
          text: cleanText,
          replyTo: replyingTo || undefined,
        });
        recentLocalMessagesRef.current.set(created.id, { msg: created, savedAt: Date.now() });
        setMessages((prev) => {
          if (deletedIdsRef.current.has(created.id)) return prev;
          if (prev.some((m) => m.id === created.id)) return prev;
          return sortLiveChatMessages([...prev, created]).slice(-MAX_RENDERED_MESSAGES);
        });
        setTextInput('');
        setReplyingTo(null);
        stickToBottomRef.current = true;
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Could not send message.');
      } finally {
        setSending(false);
      }
    },
    [effectiveName, replyingTo, sending, streamId, streamTitle, textInput, viewerId]
  );

  const handleReplyClick = useCallback((msg: LiveChatMessage) => {
    setReplyingTo({
      messageId: msg.id,
      senderName: msg.senderName,
      text: msg.text.slice(0, 120),
    });
  }, []);

  const handleJumpToMessage = useCallback((targetMessageId: string) => {
    const targetEl = messageRefs.current.get(targetMessageId);
    if (!targetEl) {
      setJumpNotice('Original message is no longer in chat.');
      if (jumpNoticeTimerRef.current !== null) {
        window.clearTimeout(jumpNoticeTimerRef.current);
      }
      jumpNoticeTimerRef.current = window.setTimeout(() => {
        setJumpNotice(null);
        jumpNoticeTimerRef.current = null;
      }, 2500);
      return;
    }

    setJumpNotice(null);
    stickToBottomRef.current = false;

    const container = scrollRef.current;
    if (container) {
      const containerRect = container.getBoundingClientRect();
      const targetRect = targetEl.getBoundingClientRect();
      const relativeTop = targetRect.top - containerRect.top + container.scrollTop;
      const centeredTop = Math.max(
        0,
        relativeTop - container.clientHeight / 2 + targetRect.height / 2
      );
      container.scrollTo({ top: centeredTop, behavior: 'smooth' });
    } else {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    setHighlightedMessageId(targetMessageId);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedMessageId((current) =>
        current === targetMessageId ? null : current
      );
      highlightTimerRef.current = null;
    }, 1800);
  }, []);

  const handleDeleteClick = useCallback(
    async (msg: LiveChatMessage) => {
      setErrorMsg(null);
      deletedIdsRef.current.add(msg.id);
      recentLocalMessagesRef.current.delete(msg.id);
      setMessages((prev) => prev.filter((m) => m.id !== msg.id));
      try {
        await deleteLiveChatMessage({
          streamId,
          messageId: msg.id,
          viewerId,
          senderName: effectiveName,
        });
      } catch (err) {
        deletedIdsRef.current.delete(msg.id);
        setMessages((prev) => {
          if (prev.some((m) => m.id === msg.id)) return prev;
          return sortLiveChatMessages([...prev, msg]).slice(-MAX_RENDERED_MESSAGES);
        });
        setErrorMsg(err instanceof Error ? err.message : 'Unable to delete message.');
      }
    },
    [effectiveName, streamId, viewerId]
  );

  const modKeySet = useMemo(() => {
    const keys = new Set<string>();
    const ids = new Set<string>();
    for (const m of moderators) {
      keys.add(m.key.toLowerCase());
      if (m.viewerId && m.viewerId !== 'anon' && m.viewerId !== 'admin') {
        ids.add(m.viewerId);
      }
    }
    return { keys, ids };
  }, [moderators]);

  const effectiveIsMod = useMemo(() => {
    if (isAdmin) return false;
    if (isMod) return true;
    const cleanName = effectiveName.trim().toLowerCase();
    return (
      (Boolean(viewerId) && viewerId !== 'anon' && modKeySet.ids.has(viewerId)) ||
      (Boolean(cleanName) && modKeySet.keys.has(cleanName))
    );
  }, [effectiveName, isAdmin, isMod, modKeySet, viewerId]);

  const handleToggleMsgMod = useCallback(
    async (msg: LiveChatMessage, currentlyMod: boolean) => {
      if (!isAdmin || modBusy) return;
      setModBusy(true);
      setErrorMsg(null);
      try {
        const cleanSenderKey = msg.senderName.trim().toLowerCase();
        const safeViewerId =
          msg.viewerId &&
          msg.viewerId !== 'anon' &&
          msg.viewerId !== 'admin' &&
          !msg.viewerId.startsWith('tg:')
            ? msg.viewerId
            : undefined;
        const updated = currentlyMod
          ? await removeLiveChatModerator(cleanSenderKey)
          : await addLiveChatModerator({ name: msg.senderName, viewerId: safeViewerId });
        setModerators(updated);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to update moderator.');
      } finally {
        setModBusy(false);
      }
    },
    [isAdmin, modBusy]
  );

  const handleAddModByName = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      if (!isAdmin || modBusy) return;
      const clean = sanitizeDisplayName(newModNameInput);
      if (!clean) return;
      setModBusy(true);
      setErrorMsg(null);
      try {
        const updated = await addLiveChatModerator({ name: clean });
        setModerators(updated);
        setNewModNameInput('');
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to add moderator.');
      } finally {
        setModBusy(false);
      }
    },
    [isAdmin, modBusy, newModNameInput]
  );

  const handleRemoveMod = useCallback(
    async (key: string) => {
      if (!isAdmin || modBusy) return;
      setModBusy(true);
      setErrorMsg(null);
      try {
        const updated = await removeLiveChatModerator(key);
        setModerators(updated);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to remove moderator.');
      } finally {
        setModBusy(false);
      }
    },
    [isAdmin, modBusy]
  );

  return (
    <aside
      data-player-controls="true"
      aria-label="Live chat"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onMouseUp={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onKeyUp={(e) => e.stopPropagation()}
      className="
        shrink-0 h-full
        w-[43vw] min-w-[205px] max-w-[280px] md:w-[340px] md:max-w-none lg:w-[410px] xl:w-[450px]
        [@media(max-height:500px)]:w-[275px] [@media(max-height:500px)]:max-w-[43vw]
        flex flex-col
        rounded-tl-xl md:rounded-tl-2xl rounded-bl-xl md:rounded-bl-2xl rounded-tr-none rounded-br-none overflow-hidden
        bg-[#F7F7F5] dark:bg-[#141413]
        text-[#161614] dark:text-[#F3F3EF]
        border-l border-[#161614]/12 dark:border-white/10
        select-text
      "
    >
      {/* Header */}
      <div className="shrink-0 flex items-center justify-between gap-1.5 px-2.5 py-1.5 md:px-3.5 md:py-2.5 border-b border-[#161614]/10 dark:border-white/10 bg-white dark:bg-[#191917]">
        <div className="min-w-0 flex items-baseline gap-1.5">
          <h2 className="font-display text-xs md:text-sm font-semibold tracking-tight truncate">
            Live chat
          </h2>
          {viewerCount !== null && viewerCount > 0 && (
            <span className="text-[10px] md:text-[11px] text-[#161614]/55 dark:text-white/50 tabular-nums shrink-0">
              {viewerCount.toLocaleString()}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {isAdmin && (
            <button
              type="button"
              onClick={() => setModDrawerOpen((prev) => !prev)}
              className={`px-1.5 py-0.5 md:px-2 md:py-1 rounded-md text-[10.5px] md:text-xs font-medium transition-colors cursor-pointer ${
                modDrawerOpen
                  ? 'bg-[#161614] text-white dark:bg-[#F3F3EF] dark:text-[#141413]'
                  : 'text-[#161614]/75 hover:bg-[#161614]/8 dark:text-white/75 dark:hover:bg-white/10'
              }`}
            >
              Mods ({moderators.length})
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close live chat"
            className="p-1 md:p-1.5 rounded-lg text-[#161614]/65 hover:text-[#161614] hover:bg-[#161614]/8 dark:text-white/65 dark:hover:text-white dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5 md:w-4 md:h-4" />
          </button>
        </div>
      </div>

      {/* Admin Moderator Manager */}
      {isAdmin && modDrawerOpen && (
        <div className="shrink-0 px-3.5 py-2.5 border-b border-[#161614]/10 dark:border-white/10 bg-[#EFEFEA] dark:bg-[#1B1B18] space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-[#161614]/80 dark:text-white/80">
            <span>Moderators</span>
            <span className="text-[11px] text-[#161614]/50 dark:text-white/45">
              Saved across sessions
            </span>
          </div>

          <form onSubmit={handleAddModByName} className="flex items-center gap-1.5">
            <input
              type="text"
              value={newModNameInput}
              onChange={(e) => setNewModNameInput(e.target.value)}
              maxLength={24}
              placeholder="Username..."
              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#121210] border border-[#161614]/15 dark:border-white/12 text-xs text-[#161614] dark:text-[#F3F3EF] placeholder:text-[#161614]/40 dark:placeholder:text-white/35 focus:outline-none focus:border-[#1D4ED8] dark:focus:border-sky-400"
            />
            <button
              type="submit"
              disabled={modBusy || !newModNameInput.trim()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#161614] text-white dark:bg-[#F3F3EF] dark:text-[#141413] disabled:opacity-40 text-xs font-medium cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Add</span>
            </button>
          </form>

          {moderators.length > 0 ? (
            <div className="max-h-28 overflow-y-auto divide-y divide-[#161614]/8 dark:divide-white/8">
              {moderators.map((m) => (
                <div
                  key={m.key}
                  className="flex items-center justify-between gap-2 py-1 text-xs"
                >
                  <span className="truncate font-medium text-[#1D4ED8] dark:text-sky-300">
                    {m.name}
                  </span>
                  <button
                    type="button"
                    disabled={modBusy}
                    onClick={() => void handleRemoveMod(m.key)}
                    className="text-[11px] text-red-600 dark:text-red-400 hover:underline px-1 cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-[#161614]/55 dark:text-white/45">
              Add by name or use the shield icon on a viewer message.
            </p>
          )}
        </div>
      )}

      {/* Messages Feed */}
      <div className="relative flex-1 min-h-0">
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className="h-full overflow-y-auto overscroll-contain px-2 py-2.5 md:px-3 md:py-3 space-y-2"
        >
          {messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-4 text-[#161614]/50 dark:text-white/45 text-xs gap-1">
              <p className="font-medium text-[#161614]/75 dark:text-white/70">
                Welcome to live chat
              </p>
              <p>Say hello to viewers watching {streamTitle}.</p>
            </div>
          ) : (
            messages.map((msg) => {
              const senderMod =
                msg.role === 'moderator' ||
                (msg.viewerId !== 'anon' && modKeySet.ids.has(msg.viewerId)) ||
                modKeySet.keys.has(msg.senderName.trim().toLowerCase());
              const canDelete = isAdmin || (effectiveIsMod && msg.role !== 'admin');

              return (
                <LiveChatRow
                  key={msg.id}
                  message={msg}
                  canDelete={canDelete}
                  isAdmin={isAdmin}
                  isSenderMod={senderMod}
                  isHighlighted={highlightedMessageId === msg.id}
                  registerMessageRef={registerMessageRef}
                  onReply={handleReplyClick}
                  onDelete={handleDeleteClick}
                  onToggleModerator={handleToggleMsgMod}
                  onJumpToMessage={handleJumpToMessage}
                />
              );
            })
          )}
        </div>

        {showJumpToBottom && (
          <button
            type="button"
            onClick={scrollToBottom}
            className="absolute bottom-2.5 left-1/2 -translate-x-1/2 px-3 py-1 rounded-md bg-[#161614] text-white dark:bg-[#F3F3EF] dark:text-[#141413] text-[11px] font-medium shadow-md cursor-pointer"
          >
            Jump to latest
          </button>
        )}
      </div>

      {/* Footer Composer */}
      <div className="shrink-0 border-t border-[#161614]/10 dark:border-white/10 bg-white dark:bg-[#191917] p-1.5 md:p-2.5 space-y-1.5 md:space-y-2">
        {jumpNotice && (
          <div className="px-2 py-1 md:px-2.5 md:py-1.5 rounded-lg bg-[#161614]/[0.06] dark:bg-white/[0.08] border border-[#161614]/10 dark:border-white/12 text-[10.5px] md:text-[11px] text-[#161614]/80 dark:text-white/80 flex items-center justify-between gap-1.5">
            <span className="truncate">{jumpNotice}</span>
            <button
              type="button"
              onClick={() => setJumpNotice(null)}
              aria-label="Dismiss notice"
              className="opacity-70 hover:opacity-100 shrink-0 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="px-2 py-1 md:px-2.5 md:py-1.5 rounded-lg bg-red-500/10 border border-red-500/25 text-[10.5px] md:text-[11px] text-red-700 dark:text-red-300 flex items-center justify-between gap-1.5">
            <span className="truncate">{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="opacity-70 hover:opacity-100 shrink-0 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        {adminGateOpen && !isAdmin ? (
          <form onSubmit={handleVerifyAdmin} className="space-y-1.5 md:space-y-2">
            <div className="flex items-center justify-between text-[10.5px] md:text-[11px] font-semibold text-amber-700 dark:text-amber-300">
              <span>Admin verification</span>
              <button
                type="button"
                onClick={() => {
                  setAdminGateOpen(false);
                  setAdminCodeInput('');
                  setErrorMsg(null);
                }}
                className="font-normal text-[#161614]/60 hover:text-[#161614] dark:text-white/55 dark:hover:text-white cursor-pointer"
              >
                Cancel
              </button>
            </div>
            <input
              type="text"
              value={adminLabelInput}
              onChange={(e) => setAdminLabelInput(e.target.value)}
              maxLength={24}
              placeholder="Display name"
              className="w-full px-2 py-1 md:px-2.5 md:py-1.5 rounded-lg bg-[#F7F7F5] dark:bg-[#121210] border border-[#161614]/15 dark:border-white/12 text-[11px] md:text-xs text-[#161614] dark:text-[#F3F3EF] placeholder:text-[#161614]/40 dark:placeholder:text-white/35 focus:outline-none focus:border-[#1D4ED8] dark:focus:border-amber-400"
            />
            <div className="flex items-center gap-1 md:gap-1.5">
              <input
                type="password"
                value={adminCodeInput}
                onChange={(e) => setAdminCodeInput(e.target.value)}
                autoFocus
                placeholder="Admin code"
                className="flex-1 min-w-0 px-2 py-1 md:px-2.5 md:py-1.5 rounded-lg bg-[#F7F7F5] dark:bg-[#121210] border border-[#161614]/20 dark:border-amber-400/40 text-[11px] md:text-xs text-[#161614] dark:text-[#F3F3EF] placeholder:text-[#161614]/40 dark:placeholder:text-white/35 focus:outline-none focus:border-amber-600 dark:focus:border-amber-300"
              />
              <button
                type="submit"
                disabled={adminVerifying}
                className="px-2.5 py-1 md:px-3 md:py-1.5 rounded-lg bg-[#161614] text-white dark:bg-amber-400 dark:text-[#141413] disabled:opacity-45 text-[11px] md:text-xs font-semibold cursor-pointer"
              >
                {adminVerifying ? '...' : 'Unlock'}
              </button>
            </div>
          </form>
        ) : !effectiveName ? (
          <form onSubmit={handleSaveName} className="space-y-1">
            <div className="text-[10.5px] md:text-[11px] text-[#161614]/65 dark:text-white/60">
              Enter your name to chat
            </div>
            <div className="flex items-center gap-1 md:gap-1.5">
              <input
                type="text"
                value={nameInput}
                onChange={(e) => void handleNameChange(e.target.value)}
                maxLength={24}
                placeholder="Your name..."
                className="flex-1 min-w-0 px-2 py-1 md:px-2.5 md:py-1.5 rounded-lg bg-[#F7F7F5] dark:bg-[#121210] border border-[#161614]/15 dark:border-white/12 text-[11px] md:text-xs text-[#161614] dark:text-[#F3F3EF] placeholder:text-[#161614]/40 dark:placeholder:text-white/35 focus:outline-none focus:border-[#1D4ED8] dark:focus:border-white/40"
              />
              <button
                type="submit"
                disabled={!nameInput.trim()}
                className="px-2.5 py-1 md:px-3 md:py-1.5 rounded-lg bg-[#161614] text-white dark:bg-[#F3F3EF] dark:text-[#141413] hover:opacity-90 disabled:opacity-40 text-[11px] md:text-xs font-semibold cursor-pointer"
              >
                Save
              </button>
            </div>
          </form>
        ) : (
          <>
            {replyingTo && (
              <div className="flex items-center justify-between gap-1.5 px-2 py-1 md:px-2.5 md:py-1.5 rounded-lg border border-[#1D4ED8]/25 dark:border-sky-400/25 bg-[#1D4ED8]/[0.05] dark:bg-sky-400/[0.08] text-[10px] md:text-[11px] text-[#161614]/80 dark:text-white/80">
                <div className="min-w-0 truncate">
                  <span className="text-[#1D4ED8] dark:text-sky-300 font-medium">Replying to </span>
                  <span className="font-semibold text-[#161614] dark:text-white">
                    {replyingTo.senderName}
                  </span>
                  <span className="opacity-65">: {replyingTo.text}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyingTo(null)}
                  aria-label="Cancel reply"
                  className="opacity-60 hover:opacity-100 shrink-0 cursor-pointer"
                >
                  <X className="w-3 h-3 md:w-3.5 md:h-3.5" />
                </button>
              </div>
            )}

            <div className="flex items-center justify-between text-[10px] md:text-[11px] text-[#161614]/65 dark:text-white/60 px-0.5">
              <span className="truncate font-medium text-[#161614]/85 dark:text-white/85">
                {effectiveName}
                {isAdmin && (
                  <span className="ml-1 text-amber-700 dark:text-amber-300">· Admin</span>
                )}
                {!isAdmin && effectiveIsMod && (
                  <span className="ml-1 text-[#1D4ED8] dark:text-sky-300">
                    · Mod (can delete)
                  </span>
                )}
              </span>
            </div>

            <form onSubmit={handleSend} className="flex items-center gap-1 md:gap-1.5">
              <input
                type="text"
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                maxLength={300}
                placeholder="Say something..."
                className="flex-1 min-w-0 px-2 py-1 md:px-2.5 md:py-1.5 rounded-lg bg-[#F7F7F5] dark:bg-[#121210] border border-[#161614]/15 dark:border-white/12 text-[11px] md:text-xs text-[#161614] dark:text-[#F3F3EF] placeholder:text-[#161614]/40 dark:placeholder:text-white/35 focus:outline-none focus:border-[#1D4ED8] dark:focus:border-white/40"
              />
              <button
                type="submit"
                disabled={sending || !textInput.trim()}
                aria-label="Send message"
                className="p-1.5 md:p-2 rounded-lg bg-[#161614] text-white dark:bg-[#F3F3EF] dark:text-[#141413] hover:opacity-90 disabled:opacity-35 transition-opacity cursor-pointer shrink-0"
              >
                <Send className="w-3 h-3 md:w-3.5 md:h-3.5" />
              </button>
            </form>
          </>
        )}
      </div>
    </aside>
  );
}
