import React, { useState, useEffect } from 'react';
import {
  ArrowLeft,
  X,
  RefreshCw,
  CheckCircle2
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useClientTranslation } from '../../context/ClientTranslationContext';
import { useToast } from '../../components/Toast';
import { api, API_BASE } from '../../services/api';
import { UserProfile, UserTicket } from '../../types';
import { ClientNavbar } from '../../components/client/ClientNavbar';
import { ClientFooter } from '../../components/client/ClientFooter';

interface UserProfilePageProps {
  onNavigateHome: () => void;
  onNavigatePage: (page: any) => void;
  onNavigateAdmin: () => void;
  onOpenLoginModal: () => void;
  onOpenQRScanner?: () => void;
  initialTab?: 'profile' | 'tickets';
}

export const UserProfilePage: React.FC<UserProfilePageProps> = ({
  onNavigateHome,
  onNavigatePage,
  onNavigateAdmin,
  onOpenLoginModal,
  onOpenQRScanner,
  initialTab = 'profile'
}) => {
  const { user, logout } = useAuth();
  const isAuthenticated = Boolean(user);
  const { t } = useClientTranslation();
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState<'profile' | 'tickets'>(initialTab);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [tickets, setTickets] = useState<UserTicket[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [ticketFilter, setTicketFilter] = useState<'all' | 'active' | 'expired'>('all');
  const [selectedTicket, setSelectedTicket] = useState<UserTicket | null>(null);

  // Form Profile State
  const [fullName, setFullName] = useState<string>('');
  const [phone, setPhone] = useState<string>('');
  const [isUpdatingProfile, setIsUpdatingProfile] = useState<boolean>(false);

  // Định dạng ngày tháng
  const formatDate = (dateStr?: string) => {
    if (!dateStr) return '—';
    try {
      const d = new Date(dateStr);
      if (isNaN(d.getTime())) return '—';
      return d.toLocaleDateString('vi-VN', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
      });
    } catch {
      return '—';
    }
  };

  // Tải dữ liệu thật từ Backend (PostgreSQL Primary + MongoDB Mirror)
  const loadData = async () => {
    if (!isAuthenticated) {
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const [profileRes, ticketsRes] = await Promise.all([
        api.getUserProfile().catch(() => null),
        api.getMyTickets().catch(() => [])
      ]);

      if (profileRes) {
        setProfile(profileRes);
        setFullName(profileRes.fullName || '');
        setPhone(profileRes.phone || '');
      }

      setTickets(ticketsRes || []);
    } catch (err: any) {
      showToast(err.message || 'Không thể tải thông tin hồ sơ', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [isAuthenticated]);

  // Lắng nghe callback redirect từ cổng thanh toán PayOS
  useEffect(() => {
    try {
      const queryParams = new URLSearchParams(window.location.search);
      const payment = queryParams.get('payment');
      const status = queryParams.get('status');
      const orderCode = queryParams.get('orderCode');
      const cancel = queryParams.get('cancel');

      if (payment === 'success' || status === 'PAID') {
        setActiveTab('tickets');
        window.history.replaceState({}, document.title, window.location.pathname);

        if (orderCode) {
          showToast(`Đang xác thực thanh toán đơn hàng #${orderCode}...`, 'info');
          api.verifyPayment(orderCode)
            .then((res: any) => {
              if (res && res.success) {
                showToast(res.message || `Thanh toán đơn hàng #${orderCode} thành công! Vé tham quan đã được kích hoạt.`, 'success');
              } else {
                showToast(`Đã nhận giao dịch #${orderCode}. Đang tải vé tham quan...`, 'success');
              }
            })
            .catch(() => {
              showToast(`Đã nhận giao dịch #${orderCode}. Đang tải vé tham quan...`, 'info');
            })
            .finally(() => {
              loadData();
            });
        } else {
          showToast('Thanh toán thành công! Vé tham quan đã được kích hoạt trong hồ sơ của bạn.', 'success');
          loadData();
        }
      } else if (payment === 'cancel' || cancel === 'true' || status === 'CANCELLED') {
        showToast(`Giao dịch thanh toán #${orderCode || ''} đã bị huỷ. Quý khách có thể mua lại vé bất cứ lúc nào.`, 'warning');
        window.history.replaceState({}, document.title, window.location.pathname);
      }
    } catch {}
  }, []);

  // 1. Đồng bộ Realtime tức thì qua Server-Sent Events (SSE): Quét cái là chuyển trạng thái ngay <1ms
  useEffect(() => {
    const handleRealtimeTicketUpdate = (e: any) => {
      const detail = e.detail;
      if (!detail) return;

      const updatedCode = detail.ticketCode ? String(detail.ticketCode).trim().toUpperCase() : null;
      const newStatus = (detail.status || 'used') as UserTicket['status'];

      // Cập nhật vé đang xem trong modal nếu khớp mã vé
      setSelectedTicket((prev) => {
        if (prev && (!updatedCode || prev.ticketCode.trim().toUpperCase() === updatedCode)) {
          return { ...prev, status: newStatus };
        }
        return prev;
      });

      // Cập nhật vé trong danh sách
      setTickets((prevList) =>
        prevList.map((t) => {
          if (!updatedCode || t.ticketCode.trim().toUpperCase() === updatedCode) {
            return { ...t, status: newStatus };
          }
          return t;
        })
      );

      // Thông báo cho khách biết đã vào cổng thành công
      if (detail.action === 'checkin' || newStatus === 'used') {
        showToast(detail.message || `Vé [${detail.ticketCode || ''}] đã được soát vé vào cổng thành công!`, 'success');
        try {
          if (navigator.vibrate) navigator.vibrate([100, 50, 100]);
        } catch {}
      }
    };

    window.addEventListener('museum:tickets_updated', handleRealtimeTicketUpdate);
    return () => {
      window.removeEventListener('museum:tickets_updated', handleRealtimeTicketUpdate);
    };
  }, []);

  // 2. Polling chốt chặn: Khi khách mở modal QR đưa cho nhân viên soát vé, tự động kiểm tra mỗi 2s để đổi trạng thái tức thì không cần refresh
  useEffect(() => {
    if (!selectedTicket || selectedTicket.status === 'used' || selectedTicket.status === 'cancelled') {
      return;
    }

    const currentTicketCode = selectedTicket.ticketCode;

    const intervalId = setInterval(async () => {
      try {
        const res = await api.checkTicketStatus(currentTicketCode);
        if (res && res.success && res.data) {
          const remoteStatus = (res.data.status || 'used') as UserTicket['status'];
          if (remoteStatus && remoteStatus !== selectedTicket.status) {
            setSelectedTicket((prev) => (prev && prev.ticketCode === currentTicketCode ? { ...prev, status: remoteStatus } : prev));
            setTickets((prevList) =>
              prevList.map((t) =>
                t.ticketCode.toUpperCase() === currentTicketCode.toUpperCase()
                  ? { ...t, status: remoteStatus }
                  : t
              )
            );
            if (remoteStatus === 'used') {
              showToast(`Vé [${currentTicketCode}] đã được xác nhận vào cổng thành công!`, 'success');
              try {
                if (navigator.vibrate) navigator.vibrate([100, 50, 100]);
              } catch {}
            }
          }
        }
      } catch {}
    }, 2000);

    return () => clearInterval(intervalId);
  }, [selectedTicket?.ticketCode, selectedTicket?.status]);

  // Cập nhật thông tin cơ bản
  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim()) {
      showToast('Họ và tên không được để trống', 'error');
      return;
    }
    try {
      setIsUpdatingProfile(true);
      const res = await api.updateUserProfile({
        fullName: fullName.trim(),
        phone: phone.trim()
      });
      showToast(res.message || 'Cập nhật thành công', 'success');
      loadData();
    } catch (err: any) {
      showToast(err.message || 'Lỗi cập nhật hồ sơ', 'error');
    } finally {
      setIsUpdatingProfile(false);
    }
  };

  // Hủy vé
  const handleCancelTicket = async (ticketCode: string) => {
    if (!window.confirm(`Xác nhận hủy vé [${ticketCode}]?`)) {
      return;
    }
    try {
      const res = await api.cancelTicket(ticketCode);
      showToast(res.message || 'Hủy vé thành công', 'success');
      if (selectedTicket?.ticketCode === ticketCode) {
        setSelectedTicket(null);
      }
      loadData();
    } catch (err: any) {
      showToast(err.message || 'Không thể hủy vé', 'error');
    }
  };

  // Đóng modal khi nhấn Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedTicket(null);
    };
    if (selectedTicket) {
      window.addEventListener('keydown', handleKeyDown);
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = '';
    };
  }, [selectedTicket]);

  // Phân loại trạng thái vé theo ngày (chuẩn giờ địa phương) và khung giờ
  const nowDate = new Date();
  const todayLocalStr = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, '0')}-${String(nowDate.getDate()).padStart(2, '0')}`;
  const nowMinutes = nowDate.getHours() * 60 + nowDate.getMinutes();

  const getTicketStatusInfo = (t: UserTicket) => {
    const rawDateStr = String(t.visitDate || '').slice(0, 10);
    let isPast = false;
    if (/^\d{4}-\d{2}-\d{2}$/.test(rawDateStr)) {
      if (rawDateStr < todayLocalStr) {
        isPast = true;
      } else if (rawDateStr === todayLocalStr && t.timeSlot) {
        const m = String(t.timeSlot).match(/(\d{1,2}:\d{2})\s*[-–]\s*(\d{1,2}:\d{2})/);
        if (m) {
          const [ch, cm] = m[2].split(':').map(Number);
          if (!isNaN(ch) && !isNaN(cm) && nowMinutes > ch * 60 + cm) {
            isPast = true;
          }
        }
      }
    } else {
      const todayTs = new Date().setHours(0, 0, 0, 0);
      isPast = new Date(t.visitDate).setHours(0, 0, 0, 0) < todayTs;
    }

    if (t.status === 'cancelled') {
      return { label: 'Đã hủy', isDimmed: true, state: 'cancelled', color: '#EF4444' };
    }
    if (t.status === 'used') {
      return { label: 'Đã qua sử dụng', isDimmed: true, state: 'used', color: '#10B981' };
    }
    if (isPast) {
      return { label: 'Hết hạn', isDimmed: true, state: 'expired', color: '#94A3B8' };
    }
    return { label: 'Còn hiệu lực', isDimmed: false, state: 'active', color: 'var(--c-gold, #D4AF37)' };
  };

  const activeTicketsCount = tickets.filter((t) => {
    const info = getTicketStatusInfo(t);
    return info.state === 'active';
  }).length;

  const expiredTicketsCount = tickets.length - activeTicketsCount;

  const filteredTickets = tickets.filter((t) => {
    const info = getTicketStatusInfo(t);
    if (ticketFilter === 'active') return info.state === 'active';
    if (ticketFilter === 'expired') return info.isDimmed;
    return true;
  });

  return (
    <div
      className="client-portal"
      style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        background: '#0A0D14',
        color: '#EDE5DF',
        fontFamily: "'Be Vietnam Pro', -apple-system, BlinkMacSystemFont, sans-serif"
      }}
    >
      <ClientNavbar
        onOpenLoginModal={onOpenLoginModal}
        onNavigateAdmin={onNavigateAdmin}
        activeSection="profile"
        onNavigatePage={onNavigatePage}
        onOpenQRScanner={onOpenQRScanner}
      />

      <main className="client-container" style={{ flex: 1, paddingTop: '108px', paddingBottom: '64px' }}>
        {/* Nút quay lại */}
        <div style={{ marginBottom: 20 }}>
          <button
            type="button"
            onClick={onNavigateHome}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              background: 'transparent',
              border: 'none',
              color: 'var(--c-gold, #D4AF37)',
              fontSize: '0.88rem',
              cursor: 'pointer',
              padding: 0,
              fontWeight: 500
            }}
          >
            <ArrowLeft size={16} />
            <span>Quay lại trang chủ</span>
          </button>
        </div>

        {!isAuthenticated ? (
          <div
            style={{
              background: 'var(--c-bg-card, #151A26)',
              border: '1px solid var(--c-border-subtle, rgba(255, 255, 255, 0.08))',
              borderRadius: '12px',
              padding: '48px 24px',
              textAlign: 'center',
              maxWidth: 480,
              margin: '40px auto'
            }}
          >
            <h2 style={{ fontFamily: 'Lora, serif', fontSize: '1.4rem', marginBottom: 12, color: '#FFF', fontWeight: 600 }}>
              Yêu cầu đăng nhập
            </h2>
            <p style={{ color: 'var(--c-text-muted, #94A3B8)', fontSize: '0.9rem', lineHeight: 1.6, marginBottom: 24 }}>
              Vui lòng đăng nhập để xem thông tin hồ sơ và quản lý vé tham quan của bạn.
            </p>
            <button
              type="button"
              onClick={onOpenLoginModal}
              style={{
                padding: '10px 24px',
                borderRadius: '8px',
                background: 'var(--c-gold, #D4AF37)',
                color: '#0A0D14',
                border: 'none',
                fontWeight: 600,
                fontSize: '0.9rem',
                cursor: 'pointer'
              }}
            >
              Đăng nhập
            </button>
          </div>
        ) : (
          <>
            {/* Header thông tin người dùng tối giản */}
            <div
              style={{
                background: 'var(--c-bg-card, #151A26)',
                border: '1px solid var(--c-border-subtle, rgba(255, 255, 255, 0.08))',
                borderRadius: '12px',
                padding: '20px 24px',
                marginBottom: 24,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 16
              }}
            >
              <div>
                <h1 style={{ fontFamily: 'Lora, serif', fontSize: '1.3rem', margin: '0 0 4px 0', color: '#FFF', fontWeight: 600 }}>
                  {profile?.fullName || user?.username || 'Hồ sơ người dùng'}
                </h1>
                <div style={{ fontSize: '0.85rem', color: '#94A3B8' }}>
                  {profile?.email || user?.email}
                </div>
              </div>

              {/* Thống kê vé gọn gàng */}
              <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: '0.75rem', color: '#94A3B8', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                    Vé hiệu lực
                  </div>
                  <div style={{ fontSize: '1.25rem', fontWeight: 700, color: '#FFF' }}>
                    {activeTicketsCount}
                  </div>
                </div>
                <div style={{ width: 1, height: 32, background: 'rgba(255, 255, 255, 0.08)' }} />
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: '0.75rem', color: '#94A3B8', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                    Tổng vé
                  </div>
                  <div style={{ fontSize: '1.25rem', fontWeight: 700, color: '#FFF' }}>
                    {tickets.length}
                  </div>
                </div>
              </div>
            </div>

            {/* Thanh Tab điều hướng chỉ có 2 mục */}
            <div
              style={{
                display: 'flex',
                gap: 4,
                borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
                marginBottom: 24
              }}
            >
              <button
                type="button"
                onClick={() => setActiveTab('profile')}
                style={{
                  padding: '10px 18px',
                  background: 'transparent',
                  border: 'none',
                  borderBottom: activeTab === 'profile' ? '2px solid var(--c-gold, #D4AF37)' : '2px solid transparent',
                  color: activeTab === 'profile' ? '#FFF' : '#94A3B8',
                  fontSize: '0.9rem',
                  fontWeight: activeTab === 'profile' ? 600 : 500,
                  cursor: 'pointer'
                }}
              >
                Thông tin tài khoản
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('tickets')}
                style={{
                  padding: '10px 18px',
                  background: 'transparent',
                  border: 'none',
                  borderBottom: activeTab === 'tickets' ? '2px solid var(--c-gold, #D4AF37)' : '2px solid transparent',
                  color: activeTab === 'tickets' ? '#FFF' : '#94A3B8',
                  fontSize: '0.9rem',
                  fontWeight: activeTab === 'tickets' ? 600 : 500,
                  cursor: 'pointer'
                }}
              >
                Vé của tôi ({tickets.length})
              </button>
            </div>

            {/* TAB 1: THÔNG TIN TÀI KHOẢN */}
            {activeTab === 'profile' && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))', gap: 24 }}>
                {/* Cập nhật thông tin cá nhân */}
                <div
                  style={{
                    background: 'var(--c-bg-card, #151A26)',
                    border: '1px solid var(--c-border-subtle, rgba(255, 255, 255, 0.08))',
                    borderRadius: '12px',
                    padding: '24px'
                  }}
                >
                  <h2 style={{ fontSize: '1rem', color: '#FFF', margin: '0 0 16px 0', fontWeight: 600 }}>
                    Thông tin cá nhân
                  </h2>

                  <form onSubmit={handleUpdateProfile} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '0.82rem', color: '#CBD5E1', marginBottom: 5 }}>
                        Họ và tên
                      </label>
                      <input
                        type="text"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Nhập họ và tên"
                        required
                        style={{
                          width: '100%',
                          padding: '9px 12px',
                          borderRadius: '6px',
                          background: 'rgba(0, 0, 0, 0.25)',
                          border: '1px solid rgba(255, 255, 255, 0.1)',
                          color: '#FFF',
                          fontSize: '0.88rem',
                          boxSizing: 'border-box'
                        }}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '0.82rem', color: '#CBD5E1', marginBottom: 5 }}>
                        Số điện thoại
                      </label>
                      <input
                        type="tel"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="Nhập số điện thoại"
                        style={{
                          width: '100%',
                          padding: '9px 12px',
                          borderRadius: '6px',
                          background: 'rgba(0, 0, 0, 0.25)',
                          border: '1px solid rgba(255, 255, 255, 0.1)',
                          color: '#FFF',
                          fontSize: '0.88rem',
                          boxSizing: 'border-box'
                        }}
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={isUpdatingProfile}
                      style={{
                        marginTop: 6,
                        padding: '10px 18px',
                        borderRadius: '6px',
                        background: 'var(--c-gold, #D4AF37)',
                        color: '#0A0D14',
                        border: 'none',
                        fontWeight: 600,
                        fontSize: '0.88rem',
                        cursor: isUpdatingProfile ? 'wait' : 'pointer',
                        alignSelf: 'flex-start'
                      }}
                    >
                      {isUpdatingProfile ? 'Đang lưu...' : 'Lưu thông tin'}
                    </button>
                  </form>
                </div>

                {/* Chi tiết tài khoản & Phương thức đăng nhập */}
                <div
                  style={{
                    background: 'var(--c-bg-card, #151A26)',
                    border: '1px solid var(--c-border-subtle, rgba(255, 255, 255, 0.08))',
                    borderRadius: '12px',
                    padding: '24px'
                  }}
                >
                  <h2 style={{ fontSize: '1rem', color: '#FFF', margin: '0 0 16px 0', fontWeight: 600 }}>
                    Chi tiết tài khoản
                  </h2>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                    <div>
                      <span style={{ display: 'block', fontSize: '0.82rem', color: '#94A3B8', marginBottom: 4 }}>
                        Địa chỉ Email
                      </span>
                      <div style={{ fontSize: '0.88rem', color: '#FFF', fontWeight: 500 }}>
                        {profile?.email || user?.email || '—'}
                      </div>
                      <div style={{ fontSize: '0.78rem', color: '#64748B', marginTop: 2 }}>
                        Email dùng để nhận thông tin vé tham quan và mã OTP đăng nhập
                      </div>
                    </div>

                    <div>
                      <span style={{ display: 'block', fontSize: '0.82rem', color: '#94A3B8', marginBottom: 4 }}>
                        Phương thức đăng nhập
                      </span>
                      <div style={{ fontSize: '0.88rem', color: '#FFF', display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#22C55E', display: 'inline-block' }} />
                        <span>Mã xác thực OTP gửi qua Email</span>
                      </div>
                      <div style={{ fontSize: '0.78rem', color: '#64748B', marginTop: 2 }}>
                        Đăng nhập an toàn không cần mật khẩu tĩnh
                      </div>
                    </div>

                    <div>
                      <span style={{ display: 'block', fontSize: '0.82rem', color: '#94A3B8', marginBottom: 4 }}>
                        Trạng thái tài khoản
                      </span>
                      <div style={{ fontSize: '0.88rem', color: '#22C55E', fontWeight: 500 }}>
                        Đang hoạt động
                      </div>
                    </div>

                    <div>
                      <span style={{ display: 'block', fontSize: '0.82rem', color: '#94A3B8', marginBottom: 4 }}>
                        Ngày tham gia
                      </span>
                      <div style={{ fontSize: '0.88rem', color: '#CBD5E1' }}>
                        {formatDate(profile?.createdAt || (user as any)?.createdAt)}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: VÉ CỦA TÔI */}
            {activeTab === 'tickets' && (
              <div>
                {/* Bộ lọc đơn giản */}
                <div style={{ display: 'flex', gap: 8, marginBottom: 18, flexWrap: 'wrap' }}>
                  {[
                    { key: 'all', label: `Tất cả (${tickets.length})` },
                    { key: 'active', label: `Còn hiệu lực (${activeTicketsCount})` },
                    { key: 'expired', label: `Hết hạn / Đã dùng (${expiredTicketsCount})` }
                  ].map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => setTicketFilter(f.key as any)}
                      style={{
                        padding: '6px 14px',
                        borderRadius: '6px',
                        border: ticketFilter === f.key ? '1px solid var(--c-gold, #D4AF37)' : '1px solid rgba(255, 255, 255, 0.08)',
                        background: ticketFilter === f.key ? 'rgba(212, 175, 55, 0.1)' : 'transparent',
                        color: ticketFilter === f.key ? 'var(--c-gold, #D4AF37)' : '#94A3B8',
                        fontSize: '0.82rem',
                        fontWeight: ticketFilter === f.key ? 600 : 400,
                        cursor: 'pointer'
                      }}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                {loading ? (
                  <div style={{ textAlign: 'center', padding: '48px 0', color: '#94A3B8', fontSize: '0.9rem' }}>
                    Đang tải danh sách vé...
                  </div>
                ) : filteredTickets.length === 0 ? (
                  <div
                    style={{
                      background: 'var(--c-bg-card, #151A26)',
                      border: '1px solid rgba(255, 255, 255, 0.08)',
                      borderRadius: '12px',
                      padding: '40px 24px',
                      textAlign: 'center'
                    }}
                  >
                    <div style={{ fontSize: '0.95rem', color: '#94A3B8', marginBottom: 4 }}>
                      Không có vé nào trong mục này.
                    </div>
                    <div style={{ fontSize: '0.82rem', color: '#64748B' }}>
                      Các vé tham quan bạn đã mua sẽ hiển thị tại đây kèm mã QR để quét vào cổng.
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 320px), 1fr))', gap: 20 }}>
                    {filteredTickets.map((tk) => {
                      const statusInfo = getTicketStatusInfo(tk);

                      return (
                        <div
                          key={tk.id || tk.ticketCode}
                          onClick={() => setSelectedTicket(tk)}
                          style={{
                            background: 'var(--c-bg-card, #151A26)',
                            border: '1px solid rgba(255, 255, 255, 0.08)',
                            borderRadius: '12px',
                            padding: '16px',
                            cursor: 'pointer',
                            opacity: statusInfo.isDimmed ? 0.55 : 1,
                            transition: 'all 0.2s ease',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 12
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span style={{ fontSize: '0.88rem', fontWeight: 700, color: '#FFF' }}>
                              {tk.ticketCode}
                            </span>
                            <span
                              style={{
                                fontSize: '0.75rem',
                                padding: '2px 8px',
                                borderRadius: '4px',
                                border: statusInfo.isDimmed ? '1px solid rgba(255, 255, 255, 0.15)' : '1px solid rgba(212, 175, 55, 0.4)',
                                color: statusInfo.isDimmed ? '#94A3B8' : 'var(--c-gold, #D4AF37)',
                                background: 'rgba(0, 0, 0, 0.2)'
                              }}
                            >
                              {statusInfo.label}
                            </span>
                          </div>

                          <div>
                            <div style={{ fontSize: '0.92rem', fontWeight: 600, color: '#EDE5DF' }}>
                              {tk.ticketTitle || 'Vé Tham Quan Tiêu Chuẩn'}
                            </div>
                            <div style={{ fontSize: '0.82rem', color: '#94A3B8', marginTop: 4 }}>
                              Ngày: {tk.visitDate} ({tk.timeSlot})
                            </div>
                          </div>

                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 10, borderTop: '1px solid rgba(255, 255, 255, 0.05)', fontSize: '0.82rem' }}>
                            <span style={{ color: '#94A3B8' }}>{tk.quantity} vé</span>
                            <span style={{ fontWeight: 600, color: '#FFF' }}>
                              {(tk.totalAmount || 0).toLocaleString('vi-VN')} đ
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {/* Modal Xem Chi Tiết Vé (Căn giữa hoàn hảo, Responsive đa màn hình) */}
        {selectedTicket && (
          <div
            className="user-ticket-modal-overlay"
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 9999,
              background: 'rgba(5, 7, 12, 0.82)',
              backdropFilter: 'blur(8px)',
              WebkitBackdropFilter: 'blur(8px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px',
              overflowY: 'auto',
              boxSizing: 'border-box'
            }}
            onClick={() => setSelectedTicket(null)}
          >
            <div
              className="user-ticket-modal-card"
              style={{
                margin: 'auto',
                background: '#151A26',
                border: '1px solid rgba(255, 255, 255, 0.12)',
                borderRadius: '16px',
                padding: '24px',
                maxWidth: 420,
                width: '100%',
                position: 'relative',
                boxShadow: '0 24px 60px rgba(0, 0, 0, 0.75)',
                boxSizing: 'border-box',
                maxHeight: 'calc(100dvh - 32px)',
                overflowY: 'auto'
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Nút đóng modal cố định ở góc trên bên phải */}
              <button
                type="button"
                onClick={() => setSelectedTicket(null)}
                aria-label="Đóng chi tiết vé"
                className="user-ticket-modal-close"
                style={{
                  position: 'absolute',
                  top: 16,
                  right: 16,
                  width: 32,
                  height: 32,
                  borderRadius: '50%',
                  background: 'rgba(255, 255, 255, 0.06)',
                  border: '1px solid rgba(255, 255, 255, 0.08)',
                  color: '#CBD5E1',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  zIndex: 10,
                  transition: 'all 0.2s ease'
                }}
              >
                <X size={18} />
              </button>

              <div style={{ marginBottom: 18, paddingRight: 36 }}>
                <div style={{ fontSize: '0.75rem', color: '#94A3B8', textTransform: 'uppercase', letterSpacing: '0.06em', fontWeight: 600 }}>
                  Chi tiết vé tham quan
                </div>
                <h3 style={{ fontSize: '1.2rem', color: '#FFF', margin: '4px 0 0 0', fontWeight: 700, fontFamily: 'monospace', letterSpacing: '0.5px' }}>
                  {selectedTicket.ticketCode}
                </h3>
              </div>

              {/* Thông tin vé dạng danh sách tối giản */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: '0.86rem', marginBottom: 20 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, paddingBottom: 7, borderBottom: '1px solid rgba(255, 255, 255, 0.06)' }}>
                  <span style={{ color: '#94A3B8', flexShrink: 0 }}>Họ tên khách:</span>
                  <span style={{ color: '#FFF', fontWeight: 500, textAlign: 'right', wordBreak: 'break-word' }}>{selectedTicket.userName || profile?.fullName}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, paddingBottom: 7, borderBottom: '1px solid rgba(255, 255, 255, 0.06)' }}>
                  <span style={{ color: '#94A3B8', flexShrink: 0 }}>Loại vé:</span>
                  <span style={{ color: '#FFF', fontWeight: 500, textAlign: 'right' }}>{selectedTicket.ticketTitle}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, paddingBottom: 7, borderBottom: '1px solid rgba(255, 255, 255, 0.06)' }}>
                  <span style={{ color: '#94A3B8', flexShrink: 0 }}>Ngày tham quan:</span>
                  <span style={{ color: '#FFF', fontWeight: 500, textAlign: 'right' }}>{selectedTicket.visitDate}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, paddingBottom: 7, borderBottom: '1px solid rgba(255, 255, 255, 0.06)' }}>
                  <span style={{ color: '#94A3B8', flexShrink: 0 }}>Khung giờ:</span>
                  <span style={{ color: '#FFF', fontWeight: 500, textAlign: 'right' }}>{selectedTicket.timeSlot}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, paddingBottom: 7, borderBottom: '1px solid rgba(255, 255, 255, 0.06)' }}>
                  <span style={{ color: '#94A3B8', flexShrink: 0 }}>Số lượng:</span>
                  <span style={{ color: '#FFF', fontWeight: 500, textAlign: 'right' }}>{selectedTicket.quantity} người</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, paddingBottom: 7, borderBottom: '1px solid rgba(255, 255, 255, 0.06)' }}>
                  <span style={{ color: '#94A3B8', flexShrink: 0 }}>Tổng tiền:</span>
                  <span style={{ color: '#FFF', fontWeight: 600, textAlign: 'right' }}>{(selectedTicket.totalAmount || 0).toLocaleString('vi-VN')} đ</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, paddingBottom: 4 }}>
                  <span style={{ color: '#94A3B8', flexShrink: 0 }}>Trạng thái:</span>
                  <span
                    style={{
                      color: getTicketStatusInfo(selectedTicket).color,
                      fontWeight: 600,
                      textAlign: 'right',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5
                    }}
                  >
                    {selectedTicket.status === 'used' && <CheckCircle2 size={15} style={{ color: '#10B981' }} />}
                    {getTicketStatusInfo(selectedTicket).label}
                  </span>
                </div>
              </div>

              {/* Mã QR soát vé */}
              <div style={{ textAlign: 'center', background: '#0D111A', padding: '16px', borderRadius: '12px', border: '1px solid rgba(255, 255, 255, 0.05)', marginBottom: 18 }}>
                <div style={{ position: 'relative', background: '#FFF', padding: '10px', borderRadius: '10px', display: 'inline-block', boxShadow: '0 4px 12px rgba(0, 0, 0, 0.25)', overflow: 'hidden' }}>
                  <img
                    src={
                      selectedTicket.qrCodeData && selectedTicket.qrCodeData.startsWith('data:image/')
                        ? selectedTicket.qrCodeData
                        : selectedTicket.qrCodeData && (selectedTicket.qrCodeData.startsWith('http://') || selectedTicket.qrCodeData.startsWith('https://'))
                        ? selectedTicket.qrCodeData
                        : `${API_BASE}/tickets/qr/${encodeURIComponent(selectedTicket.ticketCode)}`
                    }
                    onError={(e) => {
                      const target = e.currentTarget;
                      if (!target.src.includes('qrserver.com')) {
                        target.src = `https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(selectedTicket.ticketCode)}&bgcolor=FFFFFF&color=0A0D14`;
                      }
                    }}
                    alt={`Mã QR ${selectedTicket.ticketCode}`}
                    style={{ width: '100%', maxWidth: 160, aspectRatio: '1 / 1', display: 'block', objectFit: 'contain', opacity: selectedTicket.status === 'used' ? 0.35 : 1 }}
                  />
                  {selectedTicket.status === 'used' && (
                    <div
                      style={{
                        position: 'absolute',
                        inset: 0,
                        background: 'rgba(6, 78, 59, 0.88)',
                        backdropFilter: 'blur(2px)',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: 8,
                        animation: 'ticketModalPop 0.25s ease-out'
                      }}
                    >
                      <CheckCircle2 size={40} style={{ color: '#34D399', marginBottom: 4 }} />
                      <span style={{ fontSize: '0.82rem', fontWeight: 800, color: '#FFFFFF', letterSpacing: '0.5px' }}>ĐÃ VÀO CỔNG</span>
                      <span style={{ fontSize: '0.68rem', color: '#A7F3D0', marginTop: 2 }}>Vé đã qua sử dụng</span>
                    </div>
                  )}
                </div>
                <div style={{ fontSize: '0.78rem', color: selectedTicket.status === 'used' ? '#34D399' : '#94A3B8', marginTop: 10, fontWeight: selectedTicket.status === 'used' ? 600 : 400 }}>
                  {selectedTicket.status === 'used' ? '✓ Vé đã được soát vào cổng bảo tàng thành công' : 'Quét mã này tại cổng soát vé bảo tàng'}
                </div>
              </div>

              {/* Nút hủy vé nếu vé còn hiệu lực */}
              {!getTicketStatusInfo(selectedTicket).isDimmed && (
                <button
                  type="button"
                  onClick={() => handleCancelTicket(selectedTicket.ticketCode)}
                  style={{
                    width: '100%',
                    padding: '9px 16px',
                    borderRadius: '8px',
                    background: 'transparent',
                    border: '1px solid rgba(239, 68, 68, 0.4)',
                    color: '#EF4444',
                    fontSize: '0.85rem',
                    cursor: 'pointer',
                    fontWeight: 500,
                    transition: 'all 0.2s ease'
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = 'rgba(239, 68, 68, 0.1)')}
                  onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                >
                  Hủy vé tham quan này
                </button>
              )}
            </div>
          </div>
        )}
      </main>

      <ClientFooter onNavigatePage={onNavigatePage} />

      <style>{`
        @keyframes ticketModalPop {
          0% {
            opacity: 0;
            transform: scale(0.96) translateY(8px);
          }
          100% {
            opacity: 1;
            transform: scale(1) translateY(0);
          }
        }
        .user-ticket-modal-card {
          animation: ticketModalPop 0.22s cubic-bezier(0.16, 1, 0.3, 1);
        }
        .user-ticket-modal-close:hover {
          background: rgba(255, 255, 255, 0.12) !important;
          color: #FFF !important;
          transform: scale(1.05);
        }
        @media (max-width: 480px) {
          .user-ticket-modal-overlay {
            padding: 12px !important;
          }
          .user-ticket-modal-card {
            padding: 18px 16px !important;
            border-radius: 14px !important;
            max-height: calc(100dvh - 24px) !important;
          }
        }
      `}</style>
    </div>
  );
};
