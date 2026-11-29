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
  Inbox
} from 'lucide-react';
import { API_BASE, api } from '../../services/api';
import { SupportConversation } from '../../types';
import { useToast } from '../../components/Toast';

export const AdminSupportChatPage: React.FC = () => {
  const { showToast } = useToast();
  const [conversations, setConversations] = useState<SupportConversation[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [activeConvo, setActiveConvo] = useState<SupportConversation | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [replyText, setReplyText] = useState('');
  const [isLoadingList, setIsLoadingList] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const streamRef = useRef<HTMLDivElement>(null);

  const loadList = async (keepSelection = true) => {
    try {
      const res = await api.getAdminSupportConversations();
      setConversations(res.conversations);
      if (!keepSelection && res.conversations.length > 0 && !selectedUserId) {
        setSelectedUserId(res.conversations[0].userId);
      }
    } catch (err: any) {
      showToast(err?.message || 'Lỗi tải danh sách tin nhắn', 'error');
    } finally {
      setIsLoadingList(false);
    }
  };

  const openConversation = async (userId: string) => {
    setSelectedUserId(userId);
    try {
      const convo = await api.getAdminSupportConversation(userId);
      setActiveConvo(convo);
      setConversations((prev) =>
        prev.map((c) => (c.userId === userId ? { ...c, unreadByAdmin: 0 } : c))
      );
    } catch (err: any) {
      showToast(err?.message || 'Không thể mở hội thoại', 'error');
    }
  };

  useEffect(() => {
    void loadList(false);
  }, []);

  useEffect(() => {
    if (selectedUserId) {
      void openConversation(selectedUserId);
    }
  }, [selectedUserId]);

  // Lắng nghe SSE khi có tin nhắn mới từ khách hàng
  useEffect(() => {
    const es = new EventSource(`${API_BASE}/system/events`);
    const handleUpdate = (ev: MessageEvent) => {
      void loadList(true);
      try {
        const payload = JSON.parse(ev.data || '{}');
        if (payload?.userId && selectedUserId && payload.userId === selectedUserId) {
          void api.getAdminSupportConversation(selectedUserId).then(setActiveConvo).catch(() => {});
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
      void loadList(true);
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
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', height: 'calc(100vh - 110px)' }}>
      {/* Header stats */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div style={{ width: 40, height: 40, borderRadius: 10, background: 'rgba(212,175,55,0.14)', border: '1px solid rgba(212,175,55,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#D4AF37' }}>
            <MessageSquare size={20} />
          </div>
          <div>
            <h2 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 700, color: '#F9FAFB' }}>
              Hộp thư Hỗ trợ Khách hàng
            </h2>
            <p style={{ margin: 0, fontSize: '0.82rem', color: '#9CA3AF' }}>
              {conversations.length} hội thoại • {totalUnread} tin nhắn chưa đọc
            </p>
          </div>
        </div>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => void loadList(true)}
          style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
        >
          <RefreshCw size={14} /> Làm mới
        </button>
      </div>

      {/* 2-pane Inbox */}
      <div style={{ display: 'grid', gridTemplateColumns: '340px 1fr', gap: '16px', flex: 1, minHeight: 0 }}>
        {/* Left pane: Conversation List */}
        <div style={{ background: 'var(--bg-card, #111520)', border: '1px solid rgba(212,175,55,0.18)', borderRadius: 12, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <div style={{ padding: '12px', borderBottom: '1px solid rgba(255,255,255,0.06)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ position: 'relative' }}>
              <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: '#9CA3AF' }} />
              <input
                type="text"
                placeholder="Tìm tên, email hoặc nội dung..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{ width: '100%', padding: '8px 10px 8px 32px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.1)', background: 'rgba(255,255,255,0.04)', color: '#F9FAFB', fontSize: '0.84rem', outline: 'none' }}
              />
            </div>
            <div style={{ display: 'flex', gap: '6px' }}>
              {([
                ['all', 'Tất cả'],
                ['open', 'Đang mở'],
                ['resolved', 'Đã xử lý']
              ] as const).map(([val, label]) => (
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
                    border: statusFilter === val ? '1px solid #D4AF37' : '1px solid rgba(255,255,255,0.08)',
                    background: statusFilter === val ? 'rgba(212,175,55,0.18)' : 'transparent',
                    color: statusFilter === val ? '#FDE68A' : '#9CA3AF'
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div style={{ flex: 1, overflowY: 'auto' }}>
            {isLoadingList ? (
              <div style={{ padding: 24, textAlign: 'center', color: '#9CA3AF' }}>
                <Loader2 size={20} className="spin" />
              </div>
            ) : filteredConversations.length === 0 ? (
              <div style={{ padding: 28, textAlign: 'center', color: '#9CA3AF', fontSize: '0.85rem' }}>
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
                    onClick={() => void openConversation(c.userId)}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      padding: '12px 14px',
                      border: 'none',
                      borderBottom: '1px solid rgba(255,255,255,0.05)',
                      background: isSelected ? 'rgba(212,175,55,0.12)' : 'transparent',
                      borderLeft: isSelected ? '3px solid #D4AF37' : '3px solid transparent',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '4px'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontWeight: 600, fontSize: '0.88rem', color: '#F9FAFB', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {c.userName || 'Khách tham quan'}
                      </span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        {c.unreadByAdmin > 0 && (
                          <span style={{ background: '#D4AF37', color: '#0A0D14', borderRadius: 999, padding: '1px 7px', fontSize: '0.72rem', fontWeight: 700 }}>
                            {c.unreadByAdmin}
                          </span>
                        )}
                        <span style={{ fontSize: '0.72rem', color: '#9CA3AF' }}>
                          {c.lastMessageAt ? new Date(c.lastMessageAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : ''}
                        </span>
                      </div>
                    </div>
                    <div style={{ fontSize: '0.76rem', color: '#9CA3AF', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {c.userEmail || 'Thành viên đã đăng nhập'}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontSize: '0.8rem', color: c.unreadByAdmin > 0 ? '#F3F4F6' : '#9CA3AF', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {c.lastMessageSender === 'admin' ? 'Bạn: ' : ''}{c.lastMessageText}
                      </span>
                      <span style={{ fontSize: '0.68rem', padding: '1px 6px', borderRadius: 4, background: c.status === 'resolved' ? 'rgba(16,185,129,0.15)' : 'rgba(212,175,55,0.15)', color: c.status === 'resolved' ? '#34D399' : '#FCD34D', flexShrink: 0 }}>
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
        <div style={{ background: 'var(--bg-card, #111520)', border: '1px solid rgba(212,175,55,0.18)', borderRadius: 12, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          {!activeConvo ? (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: '#9CA3AF', gap: 10 }}>
              <MessageSquare size={36} style={{ opacity: 0.35, color: '#D4AF37' }} />
              <span>Chọn một cuộc trò chuyện bên trái để xem và phản hồi</span>
            </div>
          ) : (
            <>
              <div style={{ padding: '14px 18px', borderBottom: '1px solid rgba(255,255,255,0.07)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: '0.96rem', color: '#F9FAFB' }}>
                    <User size={15} style={{ color: '#D4AF37' }} />
                    <span>{activeConvo.userName || 'Khách tham quan'}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: '0.78rem', color: '#9CA3AF', marginTop: 2 }}>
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
                <button
                  type="button"
                  onClick={handleToggleStatus}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '7px 12px',
                    borderRadius: 8,
                    fontSize: '0.82rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                    border: activeConvo.status === 'resolved' ? '1px solid rgba(212,175,55,0.4)' : '1px solid rgba(16,185,129,0.45)',
                    background: activeConvo.status === 'resolved' ? 'rgba(212,175,55,0.12)' : 'rgba(16,185,129,0.14)',
                    color: activeConvo.status === 'resolved' ? '#FDE68A' : '#34D399'
                  }}
                >
                  {activeConvo.status === 'resolved' ? <RotateCcw size={14} /> : <CheckCircle2 size={14} />}
                  <span>{activeConvo.status === 'resolved' ? 'Mở lại hội thoại' : 'Đánh dấu đã xử lý'}</span>
                </button>
              </div>

              <div ref={streamRef} style={{ flex: 1, overflowY: 'auto', padding: '18px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {activeConvo.messages.map((msg) => {
                  const isAdmin = msg.senderRole === 'admin';
                  return (
                    <div
                      key={msg.id}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: isAdmin ? 'flex-end' : 'flex-start',
                        gap: 4
                      }}
                    >
                      <span style={{ fontSize: '0.73rem', color: '#9CA3AF', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        {isAdmin && <ShieldCheck size={12} style={{ color: '#D4AF37' }} />}
                        {msg.senderName} • {new Date(msg.createdAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                      <div
                        style={{
                          maxWidth: '72%',
                          padding: '10px 14px',
                          borderRadius: 12,
                          fontSize: '0.88rem',
                          lineHeight: 1.5,
                          whiteSpace: 'pre-wrap',
                          background: isAdmin
                            ? 'linear-gradient(135deg, rgba(212,175,55,0.25), rgba(180,140,30,0.18))'
                            : 'rgba(255,255,255,0.06)',
                          border: isAdmin
                            ? '1px solid rgba(212,175,55,0.45)'
                            : '1px solid rgba(255,255,255,0.1)',
                          color: '#F9FAFB'
                        }}
                      >
                        {msg.text}
                      </div>
                    </div>
                  );
                })}
              </div>

              <form
                onSubmit={handleReply}
                style={{ padding: '12px 16px', borderTop: '1px solid rgba(255,255,255,0.07)', display: 'flex', gap: 10, alignItems: 'center' }}
              >
                <input
                  type="text"
                  placeholder="Nhập phản hồi gửi khách tham quan..."
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  disabled={isSending}
                  style={{ flex: 1, padding: '10px 14px', borderRadius: 10, border: '1px solid rgba(212,175,55,0.28)', background: 'rgba(255,255,255,0.04)', color: '#F9FAFB', fontSize: '0.88rem', outline: 'none' }}
                />
                <button
                  type="submit"
                  disabled={!replyText.trim() || isSending}
                  style={{
                    padding: '10px 18px',
                    borderRadius: 10,
                    border: 'none',
                    background: 'linear-gradient(135deg, #D4AF37 0%, #B5891E 100%)',
                    color: '#0A0D14',
                    fontWeight: 700,
                    fontSize: '0.86rem',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    opacity: !replyText.trim() || isSending ? 0.5 : 1
                  }}
                >
                  {isSending ? <Loader2 size={15} className="spin" /> : <Send size={15} />}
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
