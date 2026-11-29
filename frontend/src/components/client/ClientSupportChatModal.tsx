import React, { useEffect, useRef, useState } from 'react';
import {
  MessageSquare,
  Send,
  X,
  Lock,
  LogIn,
  ShieldCheck,
  Loader2,
  CheckCircle2,
  UserCheck,
  AlertCircle
} from 'lucide-react';
import { API_BASE, api } from '../../services/api';
import { AuthUser, SupportConversation } from '../../types';
import { useSystemBranding } from '../../context/SystemBrandingContext';

interface ClientSupportChatModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: AuthUser | null;
  onRequestLogin: () => void;
  onUnreadChange?: (count: number) => void;
}

export const ClientSupportChatModal: React.FC<ClientSupportChatModalProps> = ({
  isOpen,
  onClose,
  user,
  onRequestLogin,
  onUnreadChange
}) => {
  const { branding } = useSystemBranding();
  const [conversation, setConversation] = useState<SupportConversation | null>(null);
  const [inputText, setInputText] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const streamRef = useRef<HTMLDivElement>(null);

  const loadConversation = async () => {
    if (!user) return;
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const convo = await api.getMySupportChat(false);
      setConversation(convo);
      onUnreadChange?.(0);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không thể tải lịch sử trò chuyện.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && user) {
      void loadConversation();
    }
  }, [isOpen, user?.id]);

  useEffect(() => {
    if (!isOpen || !user) return;
    const es = new EventSource(`${API_BASE}/system/realtime-stream`);
    const onSupportUpdate = (ev: MessageEvent) => {
      try {
        const data = JSON.parse(ev.data || '{}');
        if (!data?.userId || String(data.userId) === String(user.id)) {
          void api
            .getMySupportChat(false)
            .then((convo) => {
              setConversation(convo);
              onUnreadChange?.(0);
            })
            .catch(() => {});
        }
      } catch {}
    };
    es.addEventListener('support_chat_updated', onSupportUpdate as EventListener);
    return () => {
      es.removeEventListener('support_chat_updated', onSupportUpdate as EventListener);
      es.close();
    };
  }, [isOpen, user?.id]);

  useEffect(() => {
    if (streamRef.current) {
      streamRef.current.scrollTop = streamRef.current.scrollHeight;
    }
  }, [conversation?.messages?.length, isOpen]);

  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const text = inputText.trim();
    if (!text || isSending || !user) return;
    setIsSending(true);
    setErrorMsg(null);
    try {
      const updated = await api.sendMySupportMessage(text);
      setConversation(updated);
      setInputText('');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không thể gửi tin nhắn.');
    } finally {
      setIsSending(false);
    }
  };

  if (!isOpen) return null;

  const museumTitle = branding.shortName || branding.museumName || 'Bảo tàng Lịch sử TP.HCM';
  const messages = conversation?.messages || [];

  return (
    <div className="ai-widget-backdrop" onClick={onClose}>
      <div
        className="ai-widget-window"
        role="dialog"
        aria-label="Hỗ trợ trực tiếp Quản lý Bảo tàng"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ai-widget-mobile-handle" />

        {/* HEADER ĐỒNG BỘ 100% VỚI TRỢ LÝ AI */}
        <div className="ai-widget-header">
          <div className="ai-widget-header-brand">
            <div className="ai-brand-avatar">
              <MessageSquare size={15} />
            </div>
            <div className="ai-brand-text">
              <span className="ai-brand-title">Hỗ trợ trực tiếp Quản lý</span>
              <span className="ai-brand-desc">
                {museumTitle} • {conversation?.status === 'resolved' ? 'Đã xử lý' : 'Phản hồi trực tuyến'}
              </span>
            </div>
          </div>

          <div className="ai-widget-header-controls">
            <button
              type="button"
              className="ai-ctrl-btn ai-ctrl-close"
              onClick={onClose}
              title="Thu nhỏ cửa sổ"
              aria-label="Đóng"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* NỘI DUNG HỘI THOẠI */}
        {!user ? (
          <div className="support-chat-login-gate">
            <div className="support-chat-gate-icon">
              <Lock size={28} />
            </div>
            <h4>Đăng nhập để nhắn tin với Quản lý</h4>
            <p>
              Khác với Trợ lý AI tự động, kênh nhắn tin trực tiếp với Ban Quản lý Bảo tàng yêu cầu
              đăng nhập tài khoản để xác thực danh tính và lưu lịch sử hỗ trợ của bạn.
            </p>
            <button
              type="button"
              className="support-chat-login-btn"
              onClick={onRequestLogin}
            >
              <LogIn size={16} />
              <span>Đăng nhập ngay</span>
            </button>
          </div>
        ) : (
          <div className="ai-widget-chat-pane">
            <div ref={streamRef} className="ai-chat-stream">
              {isLoading ? (
                <div className="support-chat-empty">
                  <Loader2 size={22} className="spin" />
                  <span>Đang tải cuộc trò chuyện...</span>
                </div>
              ) : messages.length === 0 ? (
                <div className="ai-stream-row is-bot-msg">
                  <div className="ai-bot-avatar-tiny">
                    <ShieldCheck size={13} />
                  </div>
                  <div className="ai-bubble-col">
                    <div className="ai-chat-bubble">
                      <div className="ai-bubble-content">
                        Xin chào <strong>{user.fullName || user.username || user.email}</strong>!
                        Bạn cần hỗ trợ đặt vé đoàn, tham quan thực tế hay góp ý về nội dung trưng bày?
                        Hãy gửi tin nhắn để Quản lý Bảo tàng phản hồi trực tiếp nhé.
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                messages.map((msg) => {
                  const isVisitor = msg.senderRole === 'visitor';
                  const timeStr = msg.createdAt
                    ? new Date(msg.createdAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
                    : '';
                  return (
                    <div
                      key={msg.id}
                      className={`ai-stream-row ${isVisitor ? 'is-user-msg' : 'is-bot-msg'}`}
                    >
                      {!isVisitor && (
                        <div className="ai-bot-avatar-tiny" title={msg.senderName}>
                          <ShieldCheck size={13} />
                        </div>
                      )}
                      <div className="ai-bubble-col">
                        {!isVisitor && (
                          <span className="support-chat-sender-tag">
                            <UserCheck size={11} /> {msg.senderName || 'Quản lý Bảo tàng'}
                          </span>
                        )}
                        <div className="ai-chat-bubble">
                          <div className="ai-bubble-content">{msg.text}</div>
                        </div>
                        <span className="ai-time-label">
                          {timeStr}
                          {isVisitor && (
                            <span style={{ marginLeft: 6, opacity: 0.85 }}>
                              • {msg.isRead ? 'Đã xem' : 'Đã gửi'}
                            </span>
                          )}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}

              {conversation?.status === 'resolved' && messages.length > 0 && (
                <div className="support-chat-resolved-pill">
                  <CheckCircle2 size={13} />
                  <span>Cuộc trò chuyện đã được đánh dấu hoàn tất (gửi tin mới để mở lại)</span>
                </div>
              )}

              {errorMsg && (
                <div className="ai-status-alert is-error" style={{ margin: '6px 0' }}>
                  <AlertCircle size={13} />
                  <span>{errorMsg}</span>
                </div>
              )}
            </div>

            <div className="ai-widget-input-footer">
              <form onSubmit={handleSend} className="ai-footer-form">
                <input
                  type="text"
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  placeholder="Nhập tin nhắn gửi Quản lý bảo tàng..."
                  className="ai-footer-input"
                  disabled={isSending}
                  maxLength={2000}
                />
                <button
                  type="submit"
                  disabled={!inputText.trim() || isSending}
                  className="ai-footer-send-btn"
                  aria-label="Gửi tin nhắn"
                >
                  {isSending ? <Loader2 size={15} className="spin" /> : <Send size={15} />}
                </button>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
