import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  MessageSquare,
  Send,
  Search,
  CheckCircle2,
  RotateCcw,
  User,
  Mail,
  Clock,
  ShieldCheck,
  Loader2,
  Inbox,
  ArrowLeft,
  Check,
  CheckCheck,
  ImagePlus,
  X,
  Trash2,
  Eye,
  EyeOff
} from 'lucide-react';
import { API_BASE, api, resolveMediaUrl } from '../../services/api';
import { SupportChatAttachment, SupportConversation } from '../../types';
import { useToast } from '../../components/Toast';
import {
  compressImageForChat,
  formatSystemDividerDateTime,
  formatSystemMessageDateTime,
  shouldShowTimeDivider
} from '../../utils/chatMedia';

interface AdminSupportChatPageProps {
  onUnreadTotalChange?: (total: number) => void;
}

export const AdminSupportChatPage: React.FC<AdminSupportChatPageProps> = ({
  onUnreadTotalChange
}) => {
  const { showToast } = useToast();
  const [conversations, setConversations] = useState<SupportConversation[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [activeConvo, setActiveConvo] = useState<SupportConversation | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'resolved' | 'hidden'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [replyText, setReplyText] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<SupportChatAttachment[]>([]);
  const [isUploadingMedia, setIsUploadingMedia] = useState(false);
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [isLoadingList, setIsLoadingList] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [isMobileThreadOpen, setIsMobileThreadOpen] = useState(false);
  const [showHiddenMessages, setShowHiddenMessages] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyMsgId, setBusyMsgId] = useState<string | null>(null);
  const streamRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const skipNextAutoScrollRef = useRef(false);

  const loadList = async () => {
    try {
      const res = await api.getAdminSupportConversations();
      setConversations(res.conversations);
      onUnreadTotalChange?.(res.totalUnread || 0);
    } catch (err: any) {
      showToast(err?.message || 'Lỗi tải danh sách tin nhắn', 'error');
    } finally {
      setIsLoadingList(false);
    }
  };

  const openConversation = async (userId: string, openOnMobile = false) => {
    setSelectedUserId(userId);
    if (openOnMobile) {
      setIsMobileThreadOpen(true);
    }
    try {
      const page = await api.getAdminSupportConversationPage(userId, false, 30);
      setActiveConvo(page.conversation);
      setHasMore(page.hasMore);
      setConversations((prev) => {
        const next = prev.map((c) => (c.userId === userId ? { ...c, unreadByAdmin: 0 } : c));
        const nextTotal = next.reduce((sum, c) => sum + (c.unreadByAdmin || 0), 0);
        onUnreadTotalChange?.(nextTotal);
        return next;
      });
    } catch (err: any) {
      showToast(err?.message || 'Không thể mở hội thoại', 'error');
    }
  };

  const handleLoadOlder = async () => {
    if (!selectedUserId || isLoadingOlder || !hasMore || !activeConvo?.messages?.length) return;
    const oldestId = activeConvo.messages[0].id;
    const streamEl = streamRef.current;
    const prevScrollHeight = streamEl ? streamEl.scrollHeight : 0;

    setIsLoadingOlder(true);
    try {
      const page = await api.getAdminSupportConversationPage(selectedUserId, true, 30, oldestId);
      skipNextAutoScrollRef.current = true;
      setActiveConvo((prev) => {
        if (!prev) return page.conversation;
        const existingIds = new Set(prev.messages.map((m) => m.id));
        const older = page.conversation.messages.filter((m) => !existingIds.has(m.id));
        return { ...prev, messages: [...older, ...prev.messages] };
      });
      setHasMore(page.hasMore);
      requestAnimationFrame(() => {
        if (streamEl) {
          streamEl.scrollTop = streamEl.scrollHeight - prevScrollHeight;
        }
      });
    } catch (err: any) {
      showToast(err?.message || 'Không thể tải thêm tin nhắn cũ', 'error');
    } finally {
      setIsLoadingOlder(false);
    }
  };

  useEffect(() => {
    void loadList();
  }, []);

  // Lắng nghe SSE realtime (dùng peek=1 để KHÔNG tự đánh dấu đã xem nếu Admin chưa click vào xem)
  useEffect(() => {
    const es = new EventSource(`${API_BASE}/system/realtime-stream`);
    const handleUpdate = (ev: MessageEvent) => {
      void loadList();
      try {
        const payload = JSON.parse(ev.data || '{}');
        if (payload?.userId && selectedUserId && payload.userId === selectedUserId) {
          void api
            .getAdminSupportConversationPage(selectedUserId, true, 30)
            .then((page) => {
              setActiveConvo((prev) => {
                if (!prev || prev.messages.length <= page.conversation.messages.length) {
                  setHasMore(page.hasMore);
                  return page.conversation;
                }
                const latestMap = new Map(page.conversation.messages.map((m) => [m.id, m]));
                const keptOlder = prev.messages.filter((m) => !latestMap.has(m.id));
                return {
                  ...page.conversation,
                  messages: [...keptOlder, ...page.conversation.messages]
                };
              });
            })
            .catch(() => {});
        }
      } catch {}
    };
    es.addEventListener('support_chat_updated', handleUpdate as EventListener);
    return () => {
      es.removeEventListener('support_chat_updated', handleUpdate as EventListener);
      es.close();
    };
  }, [selectedUserId]);

  useEffect(() => {
    if (skipNextAutoScrollRef.current) {
      skipNextAutoScrollRef.current = false;
      return;
    }
    requestAnimationFrame(() => {
      if (streamRef.current) {
        streamRef.current.scrollTop = streamRef.current.scrollHeight;
      }
    });
  }, [activeConvo?.messages?.length, activeConvo?.userId, isMobileThreadOpen]);

  const hiddenConversationsCount = useMemo(
    () => conversations.filter((c) => Boolean(c.hiddenByAdmin)).length,
    [conversations]
  );

  const filteredConversations = useMemo(() => {
    return conversations.filter((c) => {
      const isHidden = Boolean(c.hiddenByAdmin);
      if (statusFilter === 'hidden') {
        if (!isHidden) return false;
      } else {
        if (isHidden) return false;
        if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          (c.userName || '').toLowerCase().includes(q) ||
          (c.userEmail || '').toLowerCase().includes(q) ||
          (c.lastMessageText || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [conversations, statusFilter, searchQuery]);

  const totalUnread = useMemo(
    () => conversations.filter((c) => !c.hiddenByAdmin).reduce((sum, c) => sum + (c.unreadByAdmin || 0), 0),
    [conversations]
  );

  const hiddenCount = useMemo(
    () => (activeConvo?.messages || []).filter((m) => m.hiddenByAdmin).length,
    [activeConvo?.messages]
  );

  const visibleMessages = useMemo(
    () => (activeConvo?.messages || []).filter((m) => showHiddenMessages || !m.hiddenByAdmin),
    [activeConvo?.messages, showHiddenMessages]
  );

  const handleSelectFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    setIsUploadingMedia(true);
    try {
      const uploaded: SupportChatAttachment[] = [];
      for (const rawFile of files.slice(0, 4)) {
        if (!rawFile.type.startsWith('image/') && !rawFile.type.startsWith('video/')) {
          throw new Error('Chỉ hỗ trợ gửi hình ảnh hoặc video.');
        }
        if (rawFile.type.startsWith('video/') && rawFile.size > 25 * 1024 * 1024) {
          throw new Error('Video tối đa 25MB để đảm bảo tốc độ tải.');
        }
        const prepared = rawFile.type.startsWith('image/')
          ? await compressImageForChat(rawFile)
          : rawFile;
        const media = await api.uploadSupportChatMedia(prepared);
        uploaded.push(media);
      }
      setPendingAttachments((prev) => [...prev, ...uploaded].slice(0, 5));
    } catch (err: any) {
      showToast(err?.message || 'Lỗi tải lên tệp đính kèm', 'error');
    } finally {
      setIsUploadingMedia(false);
    }
  };

  const handleReply = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!selectedUserId || (!replyText.trim() && pendingAttachments.length === 0) || isSending || isUploadingMedia) return;
    setIsSending(true);
    try {
      const updated = await api.replyAdminSupportConversation(selectedUserId, replyText.trim(), pendingAttachments);
      setActiveConvo(updated);
      setReplyText('');
      setPendingAttachments([]);
      void loadList();
    } catch (err: any) {
      showToast(err?.message || 'Lỗi gửi phản hồi', 'error');
    } finally {
      setIsSending(false);
    }
  };

  const handleToggleStatus = async () => {
    if (!activeConvo) return;
    const nextStatus = activeConvo.status === 'resolved' ? 'open' : 'resolved';
    try {
      const updated = await api.updateSupportConversationStatus(activeConvo.userId, nextStatus);
      setActiveConvo(updated);
      setConversations((prev) =>
        prev.map((c) => (c.userId === updated.userId ? { ...c, status: updated.status } : c))
      );
      showToast(
        nextStatus === 'resolved' ? 'Đã đánh dấu hội thoại hoàn tất' : 'Đã mở lại hội thoại',
        'success'
      );
    } catch (err: any) {
      showToast(err?.message || 'Không thể đổi trạng thái', 'error');
    }
  };

  const handleDeleteMessage = async (messageId: string) => {
    if (!selectedUserId || busyMsgId) return;
    setBusyMsgId(messageId);
    try {
      const updated = await api.deleteAdminSupportMessage(selectedUserId, messageId);
      setActiveConvo(updated);
      setConfirmDeleteId(null);
      void loadList();
    } catch (err: any) {
      showToast(err?.message || 'Không thể xóa tin nhắn', 'error');
    } finally {
      setBusyMsgId(null);
    }
  };

  const handleToggleHideConversation = async () => {
    if (!activeConvo) return;
    const nextHidden = !activeConvo.hiddenByAdmin;
    try {
      const updated = await api.toggleHideAdminConversation(activeConvo.userId, nextHidden);
      setConversations((prev) =>
        prev.map((c) => (c.userId === updated.userId ? { ...c, hiddenByAdmin: updated.hiddenByAdmin } : c))
      );
      if (nextHidden && statusFilter !== 'hidden') {
        setActiveConvo(null);
        setSelectedUserId(null);
        setIsMobileThreadOpen(false);
      } else if (!nextHidden && statusFilter === 'hidden') {
        setActiveConvo(null);
        setSelectedUserId(null);
        setIsMobileThreadOpen(false);
      } else {
        setActiveConvo(updated);
      }
      showToast(nextHidden ? 'Đã chuyển hội thoại vào mục Đã ẩn' : 'Đã bỏ ẩn hội thoại', 'success');
    } catch (err: any) {
      showToast(err?.message || 'Không thể ẩn/bỏ ẩn hội thoại', 'error');
    }
  };

  return (
    <div className={`admin-content admin-support-shell ${isMobileThreadOpen ? 'is-mobile-thread' : ''}`}>
      {/* Header stats */}
      <div className="admin-support-page-header">
        <div>
          <h1 className="admin-logs-title">
            <MessageSquare size={18} style={{ color: 'var(--primary)', flexShrink: 0 }} />
            <span>Hộp thư Hỗ trợ Khách hàng</span>
          </h1>
          <p className="admin-logs-subtitle">
            {conversations.length} hội thoại • {totalUnread > 9 ? '9+' : totalUnread} tin nhắn chưa đọc
          </p>
        </div>
      </div>

      {/* 2-pane Inbox (Desktop) / Master-Detail (Mobile) */}
      <div className={`admin-support-grid ${isMobileThreadOpen ? 'is-mobile-thread' : ''}`}>
        {/* Left pane: Conversation List */}
        <div className="admin-support-list-pane">
          <div
            style={{
              padding: '12px',
              background: 'var(--bg-card-header)',
              borderBottom: '1px solid var(--border-color)',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px'
            }}
          >
            <div style={{ position: 'relative' }}>
              <Search
                size={14}
                style={{
                  position: 'absolute',
                  left: 10,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--text-muted)'
                }}
              />
              <input
                type="text"
                placeholder="Tìm tên, email hoặc nội dung..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  padding: '8px 10px 8px 32px',
                  borderRadius: 8,
                  border: '1px solid var(--border-color)',
                  background: 'var(--bg-subtle)',
                  color: 'var(--text-main)',
                  fontSize: '0.84rem',
                  outline: 'none'
                }}
              />
            </div>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              {([
                ['all', 'Tất cả'],
                ['open', 'Đang mở'],
                ['resolved', 'Đã xử lý'],
                ['hidden', hiddenConversationsCount > 0 ? `Đã ẩn (${hiddenConversationsCount})` : 'Đã ẩn']
              ] as const).map(([val, label]) => {
                const isActive = statusFilter === val;
                return (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setStatusFilter(val)}
                    style={{
                      flex: '1 1 auto',
                      padding: '5px 8px',
                      borderRadius: 6,
                      fontSize: '0.76rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                      border: isActive ? '1px solid var(--accent-gold-border)' : '1px solid var(--border-color)',
                      background: isActive ? 'var(--accent-gold-light)' : 'var(--bg-subtle)',
                      color: isActive ? 'var(--accent-gold)' : 'var(--text-muted)'
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          <div style={{ flex: 1, overflowY: 'auto' }}>
            {isLoadingList ? (
              <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)' }}>
                <Loader2 size={20} className="spin" />
              </div>
            ) : filteredConversations.length === 0 ? (
              <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                <Inbox size={28} style={{ opacity: 0.4, marginBottom: 8 }} />
                <div>Chưa có tin nhắn nào</div>
              </div>
            ) : (
              filteredConversations.map((c) => {
                const isSelected = c.userId === selectedUserId;
                return (
                  <button
                    key={c.userId}
                    type="button"
                    onClick={() => void openConversation(c.userId, true)}
                    style={{
                      width: '100%',
                      boxSizing: 'border-box',
                      textAlign: 'left',
                      padding: '12px 14px',
                      border: 'none',
                      borderBottom: '1px solid var(--border-color)',
                      background: isSelected ? 'var(--bg-subtle)' : 'transparent',
                      borderLeft: isSelected ? '3px solid var(--accent-gold)' : '3px solid transparent',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '4px'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <span
                        className="notranslate"
                        data-no-auto-translate="true"
                        translate="no"
                        style={{
                          fontWeight: 600,
                          fontSize: '0.88rem',
                          color: 'var(--text-main)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap'
                        }}
                      >
                        {c.userName || 'Khách tham quan'}
                      </span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                        {c.unreadByAdmin > 0 && (
                          <span
                            style={{
                              background: 'var(--primary)',
                              color: '#FFFFFF',
                              borderRadius: 999,
                              padding: '1px 7px',
                              fontSize: '0.72rem',
                              fontWeight: 700
                            }}
                          >
                            {c.unreadByAdmin > 9 ? '9+' : c.unreadByAdmin}
                          </span>
                        )}
                        <span
                          className="notranslate"
                          data-no-auto-translate="true"
                          translate="no"
                          style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}
                        >
                          {formatSystemMessageDateTime(c.lastMessageAt)}
                        </span>
                      </div>
                    </div>
                    <div
                      className="notranslate"
                      data-no-auto-translate="true"
                      translate="no"
                      style={{
                        fontSize: '0.76rem',
                        color: 'var(--text-muted)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {c.userEmail || 'Thành viên đã đăng nhập'}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <span
                        className="notranslate"
                        data-no-auto-translate="true"
                        translate="no"
                        style={{
                          fontSize: '0.8rem',
                          color: c.unreadByAdmin > 0 ? 'var(--text-main)' : 'var(--text-muted)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap'
                        }}
                      >
                        {c.lastMessageSender === 'admin' ? 'Bạn: ' : ''}
                        {c.lastMessageText}
                      </span>
                      <span
                        style={{
                          fontSize: '0.68rem',
                          padding: '1px 6px',
                          borderRadius: 4,
                          border: '1px solid var(--border-color)',
                          background: c.status === 'resolved' ? 'var(--bg-subtle)' : 'var(--accent-gold-light)',
                          color: c.status === 'resolved' ? 'var(--text-muted)' : 'var(--accent-gold)',
                          flexShrink: 0
                        }}
                      >
                        {c.status === 'resolved' ? 'Đã xử lý' : 'Đang mở'}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right pane: Active Thread */}
        <div className="admin-support-thread-pane">
          {!activeConvo ? (
            <div
              style={{
                flex: 1,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--text-muted)',
                gap: 10,
                padding: 24,
                textAlign: 'center'
              }}
            >
              <MessageSquare size={34} style={{ opacity: 0.4, color: 'var(--accent-gold)' }} />
              <span>Chọn một cuộc trò chuyện bên trái để xem và phản hồi</span>
            </div>
          ) : (
            <>
              <div className="admin-support-thread-header">
                <div className="admin-support-thread-topbar">
                  <button
                    type="button"
                    className="admin-support-mobile-back"
                    onClick={() => setIsMobileThreadOpen(false)}
                    aria-label="Quay lại danh sách"
                  >
                    <ArrowLeft size={14} />
                    <span>Danh sách</span>
                  </button>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    {hiddenCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowHiddenMessages((v) => !v)}
                        className="admin-support-status-btn"
                        title={showHiddenMessages ? 'Thu gọn các tin nhắn đã ẩn' : 'Xem các tin nhắn đã ẩn'}
                      >
                        {showHiddenMessages ? <EyeOff size={13} /> : <Eye size={13} />}
                        <span>{showHiddenMessages ? `Thu gọn (${hiddenCount})` : `Tin đã ẩn (${hiddenCount})`}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleToggleHideConversation()}
                      className="admin-support-status-btn"
                      title={activeConvo.hiddenByAdmin ? 'Bỏ ẩn cuộc trò chuyện này' : 'Ẩn người dùng này vào mục Đã ẩn'}
                    >
                      {activeConvo.hiddenByAdmin ? <Eye size={14} /> : <EyeOff size={14} />}
                      <span>{activeConvo.hiddenByAdmin ? 'Bỏ ẩn' : 'Ẩn'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleStatus}
                      className="admin-support-status-btn"
                    >
                      {activeConvo.status === 'resolved' ? <RotateCcw size={14} /> : <CheckCircle2 size={14} />}
                      <span>{activeConvo.status === 'resolved' ? 'Mở lại hội thoại' : 'Đánh dấu đã xử lý'}</span>
                    </button>
                  </div>
                </div>
                <div className="admin-support-thread-meta" style={{ order: -1 }}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      className="notranslate"
                      data-no-auto-translate="true"
                      translate="no"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        fontWeight: 700,
                        fontSize: '0.94rem',
                        color: 'var(--text-main)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      <User size={15} style={{ color: 'var(--accent-gold)', flexShrink: 0 }} />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {activeConvo.userName || 'Khách tham quan'}
                      </span>
                    </div>
                    <div
                      className="notranslate"
                      data-no-auto-translate="true"
                      translate="no"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '4px 10px',
                        fontSize: '0.76rem',
                        color: 'var(--text-muted)',
                        marginTop: 2
                      }}
                    >
                      {activeConvo.userEmail && (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <Mail size={11} /> {activeConvo.userEmail}
                        </span>
                      )}
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <Clock size={11} /> {formatSystemMessageDateTime(activeConvo.lastMessageAt)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <div
                ref={streamRef}
                onClick={() => {
                  if (selectedUserId && (activeConvo.unreadByAdmin || 0) > 0) {
                    void openConversation(selectedUserId);
                  }
                }}
                style={{
                  flex: 1,
                  overflowY: 'auto',
                  padding: '16px',
                  background: 'var(--bg-page)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                  minWidth: 0
                }}
              >
                {hasMore && (
                  <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 4 }}>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => void handleLoadOlder()}
                      disabled={isLoadingOlder}
                      style={{ padding: '4px 12px', fontSize: '0.76rem', display: 'inline-flex', alignItems: 'center', gap: 6 }}
                    >
                      {isLoadingOlder && <Loader2 size={12} className="spin" />}
                      <span>Tải thêm tin nhắn cũ</span>
                    </button>
                  </div>
                )}

                {visibleMessages.map((msg, idx) => {
                  const prevMsg = idx > 0 ? visibleMessages[idx - 1] : undefined;
                  const showDivider = shouldShowTimeDivider(prevMsg?.createdAt, msg.createdAt);
                  const isAdmin = msg.senderRole === 'admin';
                  return (
                    <React.Fragment key={msg.id}>
                      {showDivider && (
                        <div
                          className="notranslate"
                          data-no-auto-translate="true"
                          translate="no"
                          style={{ display: 'flex', justifyContent: 'center', margin: '8px 0 4px' }}
                        >
                          <span
                            style={{
                              fontSize: '0.72rem',
                              color: 'var(--text-muted)',
                              background: 'var(--bg-surface)',
                              border: '1px solid var(--border-color)',
                              borderRadius: 999,
                              padding: '3px 12px'
                            }}
                          >
                            {formatSystemDividerDateTime(msg.createdAt)}
                          </span>
                        </div>
                      )}

                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: isAdmin ? 'flex-end' : 'flex-start',
                          gap: 4,
                          minWidth: 0,
                          opacity: msg.hiddenByAdmin ? 0.62 : 1
                        }}
                      >
                        <span
                          className="notranslate"
                          data-no-auto-translate="true"
                          translate="no"
                          style={{
                            fontSize: '0.73rem',
                            color: 'var(--text-muted)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4
                          }}
                        >
                          {isAdmin && <ShieldCheck size={12} style={{ color: 'var(--accent-gold)' }} />}
                          {msg.senderName} • {formatSystemMessageDateTime(msg.createdAt)}
                        </span>
                        <div
                          style={{
                            maxWidth: '72%',
                            padding: !msg.text && msg.attachments && msg.attachments.length > 0 ? 0 : '10px 14px',
                            borderRadius: 10,
                            fontSize: '0.88rem',
                            lineHeight: 1.5,
                            whiteSpace: 'pre-wrap',
                            wordBreak: 'break-word',
                            background:
                              !msg.text && msg.attachments && msg.attachments.length > 0
                                ? 'transparent'
                                : isAdmin
                                  ? 'var(--accent-gold-light)'
                                  : 'var(--bg-surface)',
                            border:
                              !msg.text && msg.attachments && msg.attachments.length > 0
                                ? 'none'
                                : isAdmin
                                  ? '1px solid var(--accent-gold-border)'
                                  : '1px solid var(--border-color)',
                            color: 'var(--text-main)'
                          }}
                        >
                          {msg.attachments && msg.attachments.length > 0 && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: msg.text ? 6 : 0 }}>
                              {msg.attachments.map((att, aIdx) => {
                                const src = resolveMediaUrl(att.url);
                                return att.type === 'video' ? (
                                  <video
                                    key={`${msg.id}-att-${aIdx}`}
                                    src={src}
                                    controls
                                    preload="metadata"
                                    playsInline
                                    style={{
                                      display: 'block',
                                      width: '100%',
                                      maxWidth: 300,
                                      maxHeight: 260,
                                      borderRadius: 10,
                                      background: '#000'
                                    }}
                                  />
                                ) : (
                                  <img
                                    key={`${msg.id}-att-${aIdx}`}
                                    src={src}
                                    alt={att.name || 'Ảnh đính kèm'}
                                    loading="lazy"
                                    onLoad={() => {
                                      if (!skipNextAutoScrollRef.current && streamRef.current) {
                                        streamRef.current.scrollTop = streamRef.current.scrollHeight;
                                      }
                                    }}
                                    onClick={() => setPreviewImageUrl(src)}
                                    style={{
                                      display: 'block',
                                      width: 'auto',
                                      height: 'auto',
                                      maxWidth: '100%',
                                      maxHeight: 260,
                                      borderRadius: 10,
                                      objectFit: 'contain',
                                      cursor: 'zoom-in'
                                    }}
                                  />
                                );
                              })}
                            </div>
                          )}
                          {msg.text && (
                            <div className="notranslate" data-no-auto-translate="true" translate="no">
                              {msg.text}
                            </div>
                          )}
                        </div>
                        <div
                          className="notranslate"
                          data-no-auto-translate="true"
                          translate="no"
                          style={{
                            fontSize: '0.69rem',
                            color: 'var(--text-muted)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 8,
                            flexWrap: 'wrap'
                          }}
                        >
                          {isAdmin && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              {msg.isRead ? <CheckCheck size={12} style={{ color: 'var(--accent-gold)' }} /> : <Check size={12} />}
                              {msg.isRead ? 'Đã xem' : 'Đã gửi'}
                            </span>
                          )}
                          {confirmDeleteId === msg.id ? (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <button
                                type="button"
                                onClick={() => void handleDeleteMessage(msg.id)}
                                disabled={busyMsgId === msg.id}
                                style={{
                                  border: '1px solid var(--border-color)',
                                  background: 'var(--primary-light)',
                                  color: 'var(--text-main)',
                                  borderRadius: 4,
                                  padding: '1px 6px',
                                  fontSize: '0.66rem',
                                  cursor: 'pointer'
                                }}
                              >
                                {busyMsgId === msg.id ? 'Đang xóa...' : 'Xóa'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                style={{
                                  border: '1px solid var(--border-color)',
                                  background: 'transparent',
                                  color: 'var(--text-muted)',
                                  borderRadius: 4,
                                  padding: '1px 6px',
                                  fontSize: '0.66rem',
                                  cursor: 'pointer'
                                }}
                              >
                                Hủy
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(msg.id)}
                              title="Xóa vĩnh viễn tin nhắn này"
                              style={{
                                border: 'none',
                                background: 'transparent',
                                color: 'var(--text-muted)',
                                padding: 2,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 3,
                                cursor: 'pointer',
                                fontSize: '0.68rem',
                                opacity: 0.78
                              }}
                            >
                              <Trash2 size={11} />
                              <span>Xóa</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </React.Fragment>
                  );
                })}
              </div>

              {pendingAttachments.length > 0 && (
                <div
                  style={{
                    display: 'flex',
                    gap: 8,
                    padding: '8px 16px 4px',
                    background: 'var(--bg-card-header)',
                    borderTop: '1px solid var(--border-color)',
                    flexWrap: 'wrap'
                  }}
                >
                  {pendingAttachments.map((att, idx) => (
                    <div
                      key={`${att.url}-${idx}`}
                      style={{
                        position: 'relative',
                        width: 56,
                        height: 56,
                        borderRadius: 8,
                        overflow: 'hidden',
                        border: '1px solid var(--border-color)',
                        background: 'var(--bg-subtle)'
                      }}
                    >
                      {att.type === 'video' ? (
                        <video
                          src={resolveMediaUrl(att.url)}
                          preload="metadata"
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        />
                      ) : (
                        <img
                          src={resolveMediaUrl(att.url)}
                          alt=""
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => setPendingAttachments((prev) => prev.filter((_, i) => i !== idx))}
                        aria-label="Xóa tệp đính kèm"
                        style={{
                          position: 'absolute',
                          top: 2,
                          right: 2,
                          width: 18,
                          height: 18,
                          borderRadius: 999,
                          border: 'none',
                          background: 'rgba(0,0,0,0.72)',
                          color: '#F9FAFB',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer'
                        }}
                      >
                        <X size={11} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <form
                onSubmit={handleReply}
                style={{
                  padding: '12px 16px',
                  background: 'var(--bg-card-header)',
                  borderTop: '1px solid var(--border-color)',
                  display: 'flex',
                  gap: 8,
                  alignItems: 'center',
                  minWidth: 0
                }}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,video/mp4,video/webm,video/quicktime"
                  multiple
                  style={{ display: 'none' }}
                  onChange={handleSelectFiles}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isUploadingMedia || isSending}
                  title="Đính kèm hình ảnh hoặc video"
                  aria-label="Đính kèm hình ảnh hoặc video"
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 8,
                    border: '1px solid var(--border-color)',
                    background: 'var(--bg-subtle)',
                    color: 'var(--text-muted)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    flexShrink: 0
                  }}
                >
                  {isUploadingMedia ? <Loader2 size={15} className="spin" /> : <ImagePlus size={15} />}
                </button>
                <input
                  type="text"
                  placeholder="Nhập phản hồi gửi khách tham quan..."
                  value={replyText}
                  onFocus={() => {
                    if (selectedUserId && (activeConvo.unreadByAdmin || 0) > 0) {
                      void openConversation(selectedUserId);
                    }
                  }}
                  onChange={(e) => setReplyText(e.target.value)}
                  disabled={isSending}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    padding: '9px 14px',
                    borderRadius: 8,
                    border: '1px solid var(--border-color)',
                    background: 'var(--bg-subtle)',
                    color: 'var(--text-main)',
                    fontSize: '0.88rem',
                    outline: 'none'
                  }}
                />
                <button
                  type="submit"
                  className="admin-support-send-btn"
                  disabled={(!replyText.trim() && pendingAttachments.length === 0) || isSending || isUploadingMedia}
                  aria-label="Gửi phản hồi"
                >
                  {isSending ? <Loader2 size={15} className="spin" /> : <Send size={15} />}
                  <span className="admin-support-send-label">Gửi</span>
                </button>
              </form>
            </>
          )}
        </div>
      </div>

      {previewImageUrl && (
        <div
          onClick={() => setPreviewImageUrl(null)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 10050,
            background: 'rgba(0,0,0,0.86)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20
          }}
        >
          <img
            src={previewImageUrl}
            alt="Xem ảnh lớn"
            style={{ maxWidth: '92vw', maxHeight: '88vh', borderRadius: 10, objectFit: 'contain' }}
          />
        </div>
      )}
    </div>
  );
};
