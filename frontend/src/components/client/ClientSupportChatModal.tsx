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
}

export const ClientSupportChatModal: React.FC<ClientSupportChatModalProps> = ({
  isOpen,
  onClose,
  user,
  onRequestLogin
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
      const convo = await api.getMySupportChat();
      setConversation(convo);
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

  // Lắng nghe SSE thời gian thực khi Quản lý phản hồi
  useEffect(() => {
    if (!isOpen || !user) return;
    const es = new EventSource(`${API_BASE}/system/events`);
    const onSupportUpdate = (ev: MessageEvent) => {
      try {
        const data = JSON.parse(ev.data || '{}');
        if (!data?.userId || String(data.userId) === String(user.id)) {
          void api.getMySupportChat().then(setConversation).catch(() => {});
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

  const museumTitle = branding.shortName || branding.museumName || 'Bảo tàng Lịch sử';
  const messages = conversation?.messages || [];

  return (
    <div
      className="ai-widget-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ai-widget-window" role="dialog" aria-label="Nhắn tin với Quản lý Bảo tàng">
        {/* Header đồng bộ giao diện Dark-Gold */}
        <div className="ai-widget-header">
          <div className="ai-widget-header-info">
            <div className="ai-widget-avatar">
              <MessageSquare size={18} />
              <span className="ai-widget-online-dot" />
            </div>
            <div>
              <h3 className="ai-widget-title">Hỗ trợ trực tiếp Quản lý</h3>
              <p className="ai-widget-subtitle">
                {museumTitle} • {conversation?.status === 'resolved' ? 'Đã xử lý' : 'Phản hồi trực tuyến'}
              </p>
            </div>
          </div>
          <div className="ai-widget-header-actions">
            <button
              type="button"
              className="ai-widget-icon-btn"
              onClick={onClose}
              title="Đóng cửa sổ"
              aria-label="Đóng"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Nội dung chính */}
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
          <>
            <div className="ai-widget-stream" ref={streamRef}>
              {isLoading ? (
                <div className="support-chat-empty">
                  <Loader2 size={22} className="spin" />
                  <span>Đang tải cuộc trò chuyện...</span>
                </div>
              ) : messages.length === 0 ? (
                <div className="ai-msg ai-msg-model">
                  <div className="ai-msg-avatar">
                    <ShieldCheck size={15} />
                  </div>
                  <div className="ai-msg-content">
                    <div className="ai-msg-bubble">
                      Xin chào <strong>{user.fullName || user.username || user.email}</strong>!
                      Bạn cần hỗ trợ đặt vé đoàn, tham quan thực tế hay góp ý về nội dung trưng bày?
                      Hãy gửi tin nhắn để Quản lý Bảo tàng phản hồi trực tiếp nhé.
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
                    <div key={msg.id} className={`ai-msg ${isVisitor ? 'ai-msg-user' : 'ai-msg-model'}`}>
                      {!isVisitor && (
                        <div className="ai-msg-avatar" title={msg.senderName}>
                          <ShieldCheck size={15} />
                        </div>
                      )}
                      <div className="ai-msg-content">
                        {!isVisitor && (
                          <span className="support-chat-sender-tag">
                            <UserCheck size={11} /> {msg.senderName || 'Quản lý Bảo tàng'}
                          </span>
                        )}
                        <div className="ai-msg-bubble">{msg.text}</div>
                        <span className="ai-msg-time">{timeStr}</span>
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
            </div>

            {errorMsg && (
              <div className="support-chat-error-bar">
                <AlertCircle size={14} />
                <span>{errorMsg}</span>
              </div>
            )}

            <form className="ai-widget-composer" onSubmit={handleSend}>
              <input
                type="text"
                className="ai-widget-input"
                placeholder="Nhập tin nhắn gửi Quản lý bảo tàng..."
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                disabled={isSending}
                maxLength={2000}
              />
              <button
                type="submit"
                className="ai-widget-send-btn"
                disabled={!inputText.trim() || isSending}
                aria-label="Gửi tin nhắn"
              >
                {isSending ? <Loader2 size={16} className="spin" /> : <Send size={16} />}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
};
