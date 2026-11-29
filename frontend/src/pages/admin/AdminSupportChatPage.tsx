import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  MessageSquare,
  Send,
  Search,
  CheckCircle2,
  RotateCcw,
  RefreshCw,
  User,
  Mail,
  Clock,
  ShieldCheck,
  Loader2,
  Inbox,
  ArrowLeft,
  Check,
  CheckCheck
} from 'lucide-react';
import { API_BASE, api } from '../../services/api';
import { SupportConversation } from '../../types';
import { useToast } from '../../components/Toast';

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
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [replyText, setReplyText] = useState('');
  const [isLoadingList, setIsLoadingList] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [isMobileThreadOpen, setIsMobileThreadOpen] = useState(false);
  const streamRef = useRef<HTMLDivElement>(null);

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
      const convo = await api.getAdminSupportConversation(userId, false);
      setActiveConvo(convo);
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

  useEffect(() => {
    void loadList();
  }, []);

  // Lắng nghe SSE realtime khi có tin nhắn mới hoặc trạng thái đã xem
  // Dùng peek=1 để KHÔNG tự đánh dấu đã xem nếu Admin chưa click vào hội thoại/khung chat
  useEffect(() => {
    const es = new EventSource(`${API_BASE}/system/realtime-stream`);
    const handleUpdate = (ev: MessageEvent) => {
      void loadList();
      try {
        const payload = JSON.parse(ev.data || '{}');
        if (payload?.userId && selectedUserId && payload.userId === selectedUserId) {
          void api
            .getAdminSupportConversation(selectedUserId, true)
            .then((convo) => {
              setActiveConvo(convo);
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
    if (streamRef.current) {
      streamRef.current.scrollTop = streamRef.current.scrollHeight;
    }
  }, [activeConvo?.messages?.length]);

  const filteredConversations = useMemo(() => {
    return conversations.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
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
    () => conversations.reduce((sum, c) => sum + (c.unreadByAdmin || 0), 0),
    [conversations]
  );

  const handleReply = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!selectedUserId || !replyText.trim() || isSending) return;
    setIsSending(true);
    try {
      const updated = await api.replyAdminSupportConversation(selectedUserId, replyText.trim());
      setActiveConvo(updated);
      setReplyText('');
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

  return (
    <div className="admin-support-shell">
      {/* Header stats */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px',
          minWidth: 0
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
          <div
            style={{
              width: 38,
              height: 38,
              borderRadius: 8,
              background: 'var(--accent-gold-light)',
              border: '1px solid var(--accent-gold-border)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--accent-gold)',
              flexShrink: 0
            }}
          >
            <MessageSquare size={18} />
          </div>
          <div style={{ minWidth: 0 }}>
            <h2 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 700, color: 'var(--heading-color, var(--text-main))' }}>
              Hộp thư Hỗ trợ Khách hàng
            </h2>
            <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-muted)' }}>
              {conversations.length} hội thoại • {totalUnread > 9 ? '9+' : totalUnread} tin nhắn chưa đọc
            </p>
          </div>
        </div>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => void loadList()}
          style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexShrink: 0, padding: '6px 12px', fontSize: '0.82rem' }}
        >
          <RefreshCw size={14} /> Làm mới
        </button>
      </div>

      {/* 2-pane Inbox (Desktop) / Master-Detail (Mobile) */}
      <div className={`admin-support-grid ${isMobileThreadOpen ? 'is-mobile-thread' : ''}`}>
        {/* Left pane: Conversation List */}
        <div
          className="admin-support-list-pane"
          style={{
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-color)',
            borderRadius: 10,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            minWidth: 0
          }}
        >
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
            <div style={{ display: 'flex', gap: '6px' }}>
              {([
                ['all', 'Tất cả'],
                ['open', 'Đang mở'],
                ['resolved', 'Đã xử lý']
              ] as const).map(([val, label]) => {
                const isActive = statusFilter === val;
                return (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setStatusFilter(val)}
                    style={{
                      flex: 1,
                      padding: '5px 8px',
                      borderRadius: 6,
                      fontSize: '0.78rem',
                      fontWeight: 600,
                      cursor: 'pointer',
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
                        <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                          {c.lastMessageAt
                            ? new Date(c.lastMessageAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
                            : ''}
                        </span>
                      </div>
                    </div>
                    <div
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
        <div
          className="admin-support-thread-pane"
          style={{
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-color)',
            borderRadius: 10,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            minWidth: 0
          }}
        >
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
              <div
                style={{
                  padding: '12px 16px',
                  background: 'var(--bg-card-header)',
                  borderBottom: '1px solid var(--border-color)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 12,
                  flexWrap: 'wrap',
                  minWidth: 0
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <button
                    type="button"
                    className="admin-support-mobile-back"
                    onClick={() => setIsMobileThreadOpen(false)}
                    aria-label="Quay lại danh sách"
                  >
                    <ArrowLeft size={14} />
                    <span>Danh sách</span>
                  </button>
                  <div style={{ minWidth: 0 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontWeight: 700,
                      fontSize: '0.95rem',
                      color: 'var(--text-main)'
                    }}
                  >
                    <User size={15} style={{ color: 'var(--accent-gold)', flexShrink: 0 }} />
                    <span>{activeConvo.userName || 'Khách tham quan'}</span>
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: 12,
                      fontSize: '0.78rem',
                      color: 'var(--text-muted)',
                      marginTop: 2
                    }}
                  >
                    {activeConvo.userEmail && (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <Mail size={12} /> {activeConvo.userEmail}
                      </span>
                    )}
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <Clock size={12} /> Cập nhật {new Date(activeConvo.lastMessageAt).toLocaleString('vi-VN')}
                    </span>
                  </div>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={handleToggleStatus}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: '0.82rem',
                    flexShrink: 0
                  }}
                >
                  {activeConvo.status === 'resolved' ? <RotateCcw size={14} /> : <CheckCircle2 size={14} />}
                  <span>{activeConvo.status === 'resolved' ? 'Mở lại hội thoại' : 'Đánh dấu đã xử lý'}</span>
                </button>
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
                {activeConvo.messages.map((msg) => {
                  const isAdmin = msg.senderRole === 'admin';
                  return (
                    <div
                      key={msg.id}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: isAdmin ? 'flex-end' : 'flex-start',
                        gap: 4,
                        minWidth: 0
                      }}
                    >
                      <span
                        style={{
                          fontSize: '0.73rem',
                          color: 'var(--text-muted)',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4
                        }}
                      >
                        {isAdmin && <ShieldCheck size={12} style={{ color: 'var(--accent-gold)' }} />}
                        {msg.senderName} •{' '}
                        {new Date(msg.createdAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                      <div
                        style={{
                          maxWidth: '72%',
                          padding: '10px 14px',
                          borderRadius: 10,
                          fontSize: '0.88rem',
                          lineHeight: 1.5,
                          whiteSpace: 'pre-wrap',
                          wordBreak: 'break-word',
                          background: isAdmin ? 'var(--accent-gold-light)' : 'var(--bg-surface)',
                          border: isAdmin ? '1px solid var(--accent-gold-border)' : '1px solid var(--border-color)',
                          color: 'var(--text-main)'
                        }}
                      >
                        {msg.text}
                      </div>
                      {isAdmin && (
                        <span
                          style={{
                            fontSize: '0.69rem',
                            color: 'var(--text-muted)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4
                          }}
                        >
                          {msg.isRead ? <CheckCheck size={12} style={{ color: 'var(--accent-gold)' }} /> : <Check size={12} />}
                          {msg.isRead ? 'Đã xem' : 'Đã gửi'}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              <form
                onSubmit={handleReply}
                style={{
                  padding: '12px 16px',
                  background: 'var(--bg-card-header)',
                  borderTop: '1px solid var(--border-color)',
                  display: 'flex',
                  gap: 10,
                  alignItems: 'center',
                  minWidth: 0
                }}
              >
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
                  disabled={!replyText.trim() || isSending}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    flexShrink: 0,
                    padding: '9px 16px',
                    borderRadius: 8,
                    border: '1px solid var(--accent-gold-border)',
                    background: 'var(--accent-gold-light)',
                    color: 'var(--text-main)',
                    fontSize: '0.84rem',
                    fontWeight: 600,
                    cursor: !replyText.trim() || isSending ? 'not-allowed' : 'pointer',
                    opacity: !replyText.trim() || isSending ? 0.45 : 1,
                    transition: 'all 0.2s ease'
                  }}
                >
                  {isSending ? <Loader2 size={15} className="spin" /> : <Send size={15} style={{ color: 'var(--accent-gold)' }} />}
                  <span>Gửi phản hồi</span>
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
