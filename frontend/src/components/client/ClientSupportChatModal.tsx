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
  AlertCircle,
  ImagePlus,
  Trash2
} from 'lucide-react';
import { API_BASE, api, resolveMediaUrl } from '../../services/api';
import { AuthUser, SupportChatAttachment, SupportConversation } from '../../types';
import { useSystemBranding } from '../../context/SystemBrandingContext';
import {
  compressImageForChat,
  formatSystemDividerDateTime,
  formatSystemMessageDateTime,
  shouldShowTimeDivider
} from '../../utils/chatMedia';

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
  const [hasMore, setHasMore] = useState(false);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [inputText, setInputText] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<SupportChatAttachment[]>([]);
  const [isUploadingMedia, setIsUploadingMedia] = useState(false);
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const streamRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const skipNextAutoScrollRef = useRef(false);

  const loadConversation = async () => {
    if (!user) return;
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const page = await api.getMySupportChatPage(false, 30);
      setConversation(page.conversation);
      setHasMore(page.hasMore);
      onUnreadChange?.(0);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không thể tải lịch sử trò chuyện.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleLoadOlder = async () => {
    if (!user || isLoadingOlder || !hasMore || !conversation?.messages?.length) return;
    const oldestId = conversation.messages[0].id;
    const streamEl = streamRef.current;
    const prevScrollHeight = streamEl ? streamEl.scrollHeight : 0;

    setIsLoadingOlder(true);
    try {
      const page = await api.getMySupportChatPage(false, 30, oldestId);
      skipNextAutoScrollRef.current = true;
      setConversation((prev) => {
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
      setErrorMsg(err?.message || 'Không thể tải thêm tin nhắn cũ.');
    } finally {
      setIsLoadingOlder(false);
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
            .getMySupportChatPage(false, 30)
            .then((page) => {
              setConversation((prev) => {
                if (!prev || prev.messages.length <= page.conversation.messages.length) {
                  setHasMore(page.hasMore);
                  return page.conversation;
                }
                // Merge latest 30 messages while preserving already-loaded older messages
                const latestMap = new Map(page.conversation.messages.map((m) => [m.id, m]));
                const keptOlder = prev.messages
                  .filter((m) => !latestMap.has(m.id))
                  .map((m) => ({ ...m, isRead: true }));
                return {
                  ...page.conversation,
                  messages: [...keptOlder, ...page.conversation.messages]
                };
              });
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
    if (skipNextAutoScrollRef.current) {
      skipNextAutoScrollRef.current = false;
      return;
    }
    requestAnimationFrame(() => {
      if (streamRef.current) {
        streamRef.current.scrollTop = streamRef.current.scrollHeight;
      }
    });
  }, [conversation?.messages?.length, isOpen]);

  const handleSelectFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    setIsUploadingMedia(true);
    setErrorMsg(null);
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
      setErrorMsg(err?.message || 'Không thể tải tệp đính kèm.');
    } finally {
      setIsUploadingMedia(false);
    }
  };

  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const text = inputText.trim();
    if ((!text && pendingAttachments.length === 0) || isSending || isUploadingMedia || !user) return;
    setIsSending(true);
    setErrorMsg(null);
    try {
      const updated = await api.sendMySupportMessage(text, pendingAttachments);
      setConversation(updated);
      setInputText('');
      setPendingAttachments([]);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không thể gửi tin nhắn.');
    } finally {
      setIsSending(false);
    }
  };

  const handleDeleteMessage = async (messageId: string) => {
    if (deletingId) return;
    setDeletingId(messageId);
    setErrorMsg(null);
    try {
      const updated = await api.deleteMySupportMessage(messageId);
      setConversation(updated);
      setConfirmDeleteId(null);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không thể xóa tin nhắn.');
    } finally {
      setDeletingId(null);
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

        {/* HEADER */}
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
              {hasMore && (
                <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 8 }}>
                  <button
                    type="button"
                    onClick={() => void handleLoadOlder()}
                    disabled={isLoadingOlder}
                    style={{
                      padding: '4px 12px',
                      borderRadius: 9999,
                      border: '1px solid rgba(255,255,255,0.12)',
                      background: 'rgba(255,255,255,0.04)',
                      color: '#9CA3AF',
                      fontSize: '0.73rem',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6
                    }}
                  >
                    {isLoadingOlder && <Loader2 size={12} className="spin" />}
                    <span>Tải thêm tin nhắn cũ</span>
                  </button>
                </div>
              )}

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
                        Xin chào <strong data-no-auto-translate="true" translate="no">{user.fullName || user.username || user.email}</strong>!
                        Bạn cần hỗ trợ đặt vé đoàn, tham quan thực tế hay góp ý về nội dung trưng bày?
                        Hãy gửi tin nhắn, hình ảnh hoặc video để Quản lý Bảo tàng phản hồi trực tiếp nhé.
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                messages.map((msg, idx) => {
                  const prevMsg = idx > 0 ? messages[idx - 1] : undefined;
                  const showDivider = shouldShowTimeDivider(prevMsg?.createdAt, msg.createdAt);
                  const isVisitor = msg.senderRole === 'visitor';
                  const timeDateStr = formatSystemMessageDateTime(msg.createdAt);

                  return (
                    <React.Fragment key={msg.id}>
                      {showDivider && (
                        <div
                          data-no-auto-translate="true"
                          translate="no"
                          className="notranslate"
                          style={{
                            display: 'flex',
                            justifyContent: 'center',
                            margin: '10px 0 6px'
                          }}
                        >
                          <span
                            style={{
                              fontSize: '0.7rem',
                              color: '#9CA3AF',
                              background: 'rgba(255,255,255,0.04)',
                              border: '1px solid rgba(255,255,255,0.08)',
                              borderRadius: 9999,
                              padding: '3px 10px'
                            }}
                          >
                            {formatSystemDividerDateTime(msg.createdAt)}
                          </span>
                        </div>
                      )}

                      <div className={`ai-stream-row ${isVisitor ? 'is-user-msg' : 'is-bot-msg'}`}>
                        {!isVisitor && (
                          <div className="ai-bot-avatar-tiny" title={msg.senderName}>
                            <ShieldCheck size={13} />
                          </div>
                        )}
                        <div className="ai-bubble-col">
                          {!isVisitor && (
                            <span
                              className="support-chat-sender-tag notranslate"
                              data-no-auto-translate="true"
                              translate="no"
                            >
                              <UserCheck size={11} /> {msg.senderName || 'Quản lý Bảo tàng'}
                            </span>
                          )}
                          <div
                            className="ai-chat-bubble"
                            style={
                              !msg.text && msg.attachments && msg.attachments.length > 0
                                ? { padding: 0, background: 'transparent', border: 'none', boxShadow: 'none' }
                                : undefined
                            }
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
                                        maxWidth: 260,
                                        maxHeight: 260,
                                        borderRadius: 12,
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
                                        borderRadius: 12,
                                        objectFit: 'contain',
                                        cursor: 'zoom-in'
                                      }}
                                    />
                                  );
                                })}
                              </div>
                            )}
                            {msg.text && (
                              <div
                                className="ai-bubble-content notranslate"
                                data-no-auto-translate="true"
                                translate="no"
                              >
                                {msg.text}
                              </div>
                            )}
                          </div>
                          <span className="ai-time-label" data-no-auto-translate="true" translate="no" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <span>{timeDateStr}</span>
                            {isVisitor && (
                              <span style={{ opacity: 0.85 }}>
                                • {msg.isRead ? 'Đã xem' : 'Đã gửi'}
                              </span>
                            )}
                            {isVisitor && (
                              confirmDeleteId === msg.id ? (
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteMessage(msg.id)}
                                    disabled={deletingId === msg.id}
                                    style={{
                                      border: '1px solid rgba(255,255,255,0.18)',
                                      background: 'rgba(158,47,35,0.35)',
                                      color: '#F9FAFB',
                                      borderRadius: 4,
                                      padding: '1px 6px',
                                      fontSize: '0.66rem',
                                      cursor: 'pointer'
                                    }}
                                  >
                                    {deletingId === msg.id ? 'Đang xóa...' : 'Xóa'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    style={{
                                      border: '1px solid rgba(255,255,255,0.12)',
                                      background: 'transparent',
                                      color: '#9CA3AF',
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
                                  title="Xóa tin nhắn này"
                                  aria-label="Xóa tin nhắn"
                                  style={{
                                    border: 'none',
                                    background: 'transparent',
                                    color: '#9CA3AF',
                                    padding: 2,
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    cursor: 'pointer',
                                    opacity: 0.7
                                  }}
                                >
                                  <Trash2 size={11} />
                                </button>
                              )
                            )}
                          </span>
                        </div>
                      </div>
                    </React.Fragment>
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

            {pendingAttachments.length > 0 && (
              <div
                style={{
                  display: 'flex',
                  gap: 8,
                  padding: '8px 14px 2px',
                  flexWrap: 'wrap',
                  borderTop: '1px solid rgba(255,255,255,0.06)'
                }}
              >
                {pendingAttachments.map((att, idx) => (
                  <div
                    key={`${att.url}-${idx}`}
                    style={{
                      position: 'relative',
                      width: 54,
                      height: 54,
                      borderRadius: 8,
                      overflow: 'hidden',
                      border: '1px solid rgba(255,255,255,0.14)',
                      background: '#111827'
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
                        borderRadius: 9999,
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

            <div className="ai-widget-input-footer">
              <form onSubmit={handleSend} className="ai-footer-form" style={{ gap: 6 }}>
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
                    width: 34,
                    height: 34,
                    borderRadius: 9999,
                    border: '1px solid rgba(255,255,255,0.12)',
                    background: 'rgba(255,255,255,0.04)',
                    color: '#9CA3AF',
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
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  placeholder="Nhập tin nhắn gửi Quản lý bảo tàng..."
                  className="ai-footer-input"
                  disabled={isSending}
                  maxLength={2000}
                />
                <button
                  type="submit"
                  disabled={(!inputText.trim() && pendingAttachments.length === 0) || isSending || isUploadingMedia}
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
