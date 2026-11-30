import React, { useState, useEffect, useRef } from 'react';
import {
  ArrowLeft,
  Calendar,
  Clock,
  User,
  Mail,
  Phone,
  CreditCard,
  CheckCircle,
  X,
  ExternalLink,
  ShieldCheck,
  RefreshCw,
  AlertCircle,
  QrCode,
  Info,
  PhoneCall
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useSystemBranding } from '../../context/SystemBrandingContext';
import { useToast } from '../../components/Toast';
import { checkDateSchedule } from '../../utils/museumHours';
import { api } from '../../services/api';
import { TicketTypeItem, TicketTimeSlotItem } from '../../types';
import { ClientNavbar } from '../../components/client/ClientNavbar';
import { ClientFooter } from '../../components/client/ClientFooter';

interface ClientTicketBookingPageProps {
  onNavigateHome: () => void;
  onNavigatePage: (page: any) => void;
  onNavigateAdmin: () => void;
  onOpenLoginModal: () => void;
  onOpenQRScanner?: () => void;
}

export const ClientTicketBookingPage: React.FC<ClientTicketBookingPageProps> = ({
  onNavigateHome,
  onNavigatePage,
  onNavigateAdmin,
  onOpenLoginModal,
  onOpenQRScanner
}) => {
  const { user } = useAuth();
  const { branding } = useSystemBranding();
  const { showToast } = useToast();

  const [ticketTypes, setTicketTypes] = useState<TicketTypeItem[]>([]);
  const [timeSlots, setTimeSlots] = useState<TicketTimeSlotItem[]>([]);
  const [operatingHours, setOperatingHours] = useState<{
    days?: string;
    morning?: string;
    afternoon?: string;
    closedNote?: string;
  }>({
    days: 'Từ Thứ Ba đến Chủ Nhật hàng tuần',
    morning: '08:00 – 11:30',
    afternoon: '13:30 – 17:00',
    closedNote: 'Đóng cửa định kỳ vào Thứ Hai để thực hiện công tác bảo quản và trị liệu hiện vật.'
  });
  const [isLoadingCatalog, setIsLoadingCatalog] = useState<boolean>(true);

  const getLocalDateStr = (d: Date = new Date()) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const getSlotCloseMinutes = (slot: TicketTimeSlotItem): number | null => {
    let closeStr = slot.closeTime;
    if (!closeStr && slot.slotName) {
      const m = slot.slotName.match(/(\d{1,2}:\d{2})\s*[-–]\s*(\d{1,2}:\d{2})/);
      if (m) closeStr = m[2];
    }
    if (!closeStr) return null;
    const [h, min] = closeStr.split(':').map(Number);
    return !isNaN(h) && !isNaN(min) ? h * 60 + min : null;
  };

  const isSlotExpiredForDate = (slot: TicketTimeSlotItem, dateStr: string): boolean => {
    const todayStr = getLocalDateStr();
    if (dateStr > todayStr) return false;
    if (dateStr < todayStr) return true;
    const closeMin = getSlotCloseMinutes(slot);
    if (closeMin === null) return false;
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    return nowMin >= closeMin - 15;
  };

  // Dữ liệu đặt vé
  const [visitDate, setVisitDate] = useState<string>(() => getLocalDateStr());
  const [selectedSlot, setSelectedSlot] = useState<string>('');
  const [ticketQuantities, setTicketQuantities] = useState<Record<string, number>>({});

  // Thông tin liên hệ
  const [customerName, setCustomerName] = useState<string>('');
  const [customerEmail, setCustomerEmail] = useState<string>('');
  const [customerPhone, setCustomerPhone] = useState<string>('');
  const [touched, setTouched] = useState<{ name?: boolean; email?: boolean; phone?: boolean }>({});

  // Cờ theo dõi khi người dùng bấm thanh toán nhưng chưa đăng nhập
  const pendingCheckoutRef = useRef<boolean>(false);

  // Checkout & PayOS Modal State
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [activePaymentModal, setActivePaymentModal] = useState<any | null>(null);
  const [paymentTimeRemaining, setPaymentTimeRemaining] = useState<number>(900); // 15 phút
  const [paymentSuccess, setPaymentSuccess] = useState<boolean>(false);

  const pollingTimerRef = useRef<any>(null);

  // Khôi phục booking draft từ sessionStorage (nếu có) khi người dùng quay lại trang
  useEffect(() => {
    try {
      const draft = sessionStorage.getItem('pending_booking_draft');
      if (draft) {
        const parsed = JSON.parse(draft);
        if (parsed.visitDate) setVisitDate(parsed.visitDate);
        if (parsed.selectedSlot) setSelectedSlot(parsed.selectedSlot);
        if (parsed.ticketQuantities) setTicketQuantities(parsed.ticketQuantities);
        if (parsed.customerName) setCustomerName(parsed.customerName);
        if (parsed.customerEmail) setCustomerEmail(parsed.customerEmail);
        if (parsed.customerPhone) setCustomerPhone(parsed.customerPhone);
      }
    } catch {}
  }, []);

  // Xử lý khi trạng thái đăng nhập thay đổi
  useEffect(() => {
    if (user) {
      // Tự động điền thông tin tài khoản nếu form đang trống
      if (!customerName) setCustomerName(user.fullName || user.username || '');
      if (!customerEmail) setCustomerEmail(user.email || '');
      if (!customerPhone && (user as any).phone) setCustomerPhone((user as any).phone);

      // Nếu người dùng vừa đăng nhập sau khi bấm thanh toán
      if (pendingCheckoutRef.current) {
        pendingCheckoutRef.current = false;
        showToast('Đăng nhập thành công! Đang chuyển tiếp tới cổng thanh toán...', 'success');
        const finalName = customerName || user.fullName || user.username || '';
        const finalEmail = customerEmail || user.email || '';
        const finalPhone = customerPhone || (user as any).phone || '';
        if (finalName && finalEmail && finalPhone) {
          executeCheckout(finalName, finalEmail, finalPhone);
        }
      }
    } else {
      // Khi người dùng đăng xuất (user === null), dọn sạch dữ liệu cũ để tránh cho thanh toán nhầm tài khoản
      setCustomerName('');
      setCustomerEmail('');
      setCustomerPhone('');
      setTouched({});
      pendingCheckoutRef.current = false;
    }
  }, [user]);

  // Tải danh mục loại vé & khung giờ thật từ API Backend (Bỏ qua cache bằng timestamp)
  const loadCatalog = async () => {
    try {
      setIsLoadingCatalog(true);
      const res = await api.getTicketCatalog();
      if (res && res.ticketTypes) {
        setTicketTypes(res.ticketTypes);
      }
      if (res && res.timeSlots && res.timeSlots.length > 0) {
        setTimeSlots(res.timeSlots);
        const validSlot = res.timeSlots.find((s) => !isSlotExpiredForDate(s, visitDate));
        if (!validSlot) {
          const tomorrow = new Date();
          tomorrow.setDate(tomorrow.getDate() + 1);
          setVisitDate(getLocalDateStr(tomorrow));
          setSelectedSlot(res.timeSlots[0].slotName);
        } else {
          setSelectedSlot((prev) => {
            const prevObj = res.timeSlots.find((s) => s.slotName === prev);
            if (prevObj && !isSlotExpiredForDate(prevObj, visitDate)) return prev;
            return validSlot.slotName;
          });
        }
      }
      if (res && (res as any).operatingHours) {
        setOperatingHours((res as any).operatingHours);
      }
    } catch (err: any) {
      showToast(err.message || 'Không thể tải bảng giá vé', 'error');
    } finally {
      setIsLoadingCatalog(false);
    }
  };

  useEffect(() => {
    loadCatalog();
  }, []);

  const handleQuantityChange = (code: string, delta: number) => {
    setTicketQuantities((prev) => {
      const current = prev[code] || 0;
      const next = Math.max(0, current + delta);
      return { ...prev, [code]: next };
    });
  };

  // Tính tổng số vé & tổng tiền
  const totalTicketsCount = Object.values(ticketQuantities).reduce((acc, q) => acc + q, 0);
  const totalAmount = ticketTypes.reduce((acc, type) => {
    const qty = ticketQuantities[type.code] || 0;
    return acc + (type.price || 0) * qty;
  }, 0);

  // Kiểm tra tính hợp lệ của biểu mẫu (Chuẩn hệ thống, số điện thoại VN 10-11 số)
  const isEmailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail.trim());
  const isPhoneValid = /^(0|\+84)[0-9]{9,10}$/.test(customerPhone.trim().replace(/[\s.-]/g, '')) || /^[0-9]{10,11}$/.test(customerPhone.trim().replace(/[\s.-]/g, ''));
  const isNameValid = customerName.trim().length >= 2;
  const isFormComplete =
    totalTicketsCount > 0 &&
    isNameValid &&
    isEmailValid &&
    isPhoneValid &&
    Boolean(visitDate) &&
    Boolean(selectedSlot);

  // Hàm thực thi gửi đơn hàng checkout lên Backend
  const executeCheckout = async (name: string, email: string, phone: string) => {
    const items = Object.entries(ticketQuantities)
      .filter(([_, qty]) => qty > 0)
      .map(([ticketTypeCode, quantity]) => ({
        ticketTypeCode,
        quantity
      }));

    if (items.length === 0) {
      showToast('Vui lòng chọn ít nhất 1 vé tham quan', 'warning');
      return;
    }

    if (!visitDate || visitDate < getLocalDateStr()) {
      showToast('Không thể đặt vé cho ngày trong quá khứ. Vui lòng chọn từ ngày hôm nay trở đi.', 'warning');
      return;
    }

    const chosenSlotObj = timeSlots.find((s) => s.slotName === selectedSlot);
    if (chosenSlotObj && isSlotExpiredForDate(chosenSlotObj, visitDate)) {
      showToast('Khung giờ này trong ngày hôm nay đã kết thúc hoặc sắp đóng cửa. Vui lòng chọn khung giờ khác hoặc ngày tiếp theo.', 'warning');
      return;
    }

    try {
      setIsSubmitting(true);
      const res = await api.checkoutTickets({
        customerName: name.trim(),
        customerEmail: email.trim(),
        customerPhone: phone.trim(),
        visitDate,
        timeSlot: selectedSlot,
        items
      });

      // Dọn sạch booking draft khi khởi tạo thành công
      try {
        sessionStorage.removeItem('pending_booking_draft');
      } catch {}

      // Nếu PayOS trả về checkoutUrl, lập tức chuyển hướng tới trang thanh toán PayOS
      if (res && res.checkoutUrl) {
        showToast('Đang chuyển hướng tới cổng thanh toán PayOS...', 'info');
        window.location.href = res.checkoutUrl;
        return;
      }

      if (res && res.orderCode) {
        setActivePaymentModal(res);
        setPaymentTimeRemaining(900); // 15 phút
        setPaymentSuccess(false);
      }
    } catch (err: any) {
      showToast(err.message || 'Lỗi khởi tạo đơn hàng thanh toán', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Xử lý tạo đơn hàng PayOS (Bắt buộc kiểm tra đăng nhập)
  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();

    const dateCheck = checkDateSchedule(visitDate, branding.guideOpeningDays, branding.guideOpenDaysOfWeek, branding.guideClosedDates);
    if (!dateCheck.isOpenDay) {
      showToast(`${dateCheck.note || 'Ngày này bảo tàng đóng cửa'}. Vui lòng chọn ngày tham quan khác.`, 'warning');
      return;
    }

    // 1. Kiểm tra validation form
    if (!isFormComplete) {
      setTouched({ name: true, email: true, phone: true });
      if (totalTicketsCount === 0) {
        showToast('Vui lòng chọn ít nhất 1 vé tham quan', 'warning');
      } else if (!isNameValid) {
        showToast('Vui lòng nhập họ và tên hợp lệ (tối thiểu 2 ký tự)', 'warning');
      } else if (!isPhoneValid) {
        showToast('Vui lòng nhập số điện thoại hợp lệ (10 - 11 chữ số)', 'warning');
      } else if (!isEmailValid) {
        showToast('Vui lòng nhập địa chỉ email hợp lệ để nhận vé', 'warning');
      }
      return;
    }

    // 2. Nghiệp vụ bắt buộc: Khách hàng phải đăng nhập tài khoản trước khi chuyển qua thanh toán
    if (!user) {
      pendingCheckoutRef.current = true;
      try {
        sessionStorage.setItem('pending_booking_draft', JSON.stringify({
          visitDate,
          selectedSlot,
          ticketQuantities,
          customerName,
          customerEmail,
          customerPhone
        }));
      } catch {}

      showToast('Quý khách vui lòng đăng nhập tài khoản để tiếp tục thanh toán và lưu lịch sử vé.', 'info');
      onOpenLoginModal();
      return;
    }

    // 3. Nếu đã đăng nhập, tiến hành gọi API thanh toán
    await executeCheckout(customerName, customerEmail, customerPhone);
  };

  // Lắng nghe đếm ngược 15 phút & Polling kiểm tra trạng thái thanh toán PayOS
  useEffect(() => {
    if (!activePaymentModal || paymentSuccess) {
      if (pollingTimerRef.current) clearInterval(pollingTimerRef.current);
      return;
    }

    const countdownInterval = setInterval(() => {
      setPaymentTimeRemaining((prev) => {
        if (prev <= 1) {
          clearInterval(countdownInterval);
          showToast('Giao dịch đặt vé đã hết hạn thanh toán (15 phút). Vui lòng đặt lại vé.', 'warning');
          setActivePaymentModal(null);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    pollingTimerRef.current = setInterval(async () => {
      try {
        const orderInfo = await api.getOrderStatus(activePaymentModal.orderCode);
        if (orderInfo && orderInfo.status === 'paid') {
          setPaymentSuccess(true);
          clearInterval(countdownInterval);
          if (pollingTimerRef.current) clearInterval(pollingTimerRef.current);
          showToast('Thanh toán thành công! Vé tham quan đã được phát hành.', 'success');
        } else if (orderInfo && orderInfo.status === 'expired') {
          clearInterval(countdownInterval);
          if (pollingTimerRef.current) clearInterval(pollingTimerRef.current);
          showToast('Giao dịch đặt vé đã hết hạn thanh toán.', 'warning');
          setActivePaymentModal(null);
        }
      } catch {}
    }, 2500);

    return () => {
      clearInterval(countdownInterval);
      if (pollingTimerRef.current) clearInterval(pollingTimerRef.current);
    };
  }, [activePaymentModal, paymentSuccess]);

  // Lắng nghe callback chuyển hướng từ cổng thanh toán PayOS
  useEffect(() => {
    try {
      const queryParams = new URLSearchParams(window.location.search);
      const payment = queryParams.get('payment');
      const status = queryParams.get('status');
      const orderCode = queryParams.get('orderCode');
      const cancel = queryParams.get('cancel');

      if (payment === 'success' || status === 'PAID') {
        showToast(`Thanh toán đơn hàng #${orderCode || ''} thành công! Vé tham quan đã được phát hành qua email.`, 'success');
        window.history.replaceState({}, document.title, window.location.pathname);
      } else if (payment === 'cancel' || cancel === 'true' || status === 'CANCELLED') {
        showToast(`Giao dịch đơn hàng #${orderCode || ''} đã bị huỷ. Quý khách có thể chọn lại vé bất cứ lúc nào.`, 'warning');
        window.history.replaceState({}, document.title, window.location.pathname);
      }
    } catch {}
  }, []);

  const formatVND = (num: number = 0) => {
    return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(num);
  };

  const formatCountdown = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const minSelectableDate = getLocalDateStr();

  return (
    <div
      className="client-portal"
      data-client-theme="dark"
      style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        background: '#0A0D14',
        color: '#E2E8F0',
        fontFamily: "'Be Vietnam Pro', -apple-system, BlinkMacSystemFont, sans-serif"
      }}
    >
      <ClientNavbar
        onOpenLoginModal={onOpenLoginModal}
        onNavigateAdmin={onNavigateAdmin}
        activeSection="booking"
        onNavigatePage={onNavigatePage}
        onOpenQRScanner={onOpenQRScanner}
      />

      <main className="client-subpage" style={{ flex: 1, minHeight: 'calc(100vh - 80px)', paddingBottom: '120px' }}>
        <div className="client-container">
          {/* Header & Breadcrumb đồng bộ chuẩn các subpage */}
          <div className="client-subpage-hero" style={{ padding: '0 0 24px 0' }}>
            <div className="client-subpage-breadcrumb">
              <button
                type="button"
                className="client-breadcrumb-btn"
                onClick={onNavigateHome}
              >
                <ArrowLeft size={14} />
                <span>Trang chủ</span>
              </button>
              <span className="client-breadcrumb-sep">/</span>
              <span className="client-breadcrumb-current">
                Đặt vé tham quan
              </span>
            </div>

            <h1
              className="client-subpage-title"
              style={{
                fontSize: 'clamp(1.6rem, 2.5vw, 2.2rem)',
                margin: '6px 0 8px 0',
                color: '#F8FAFC'
              }}
            >
              Đặt vé tham quan
            </h1>
            <p
              className="client-subpage-lead"
              style={{
                fontSize: '0.92rem',
                color: 'var(--c-text-secondary, #94A3B8)',
                maxWidth: 'none',
                margin: 0
              }}
            >
              Hệ thống bán vé điện tử chính thức của Bảo tàng Lịch sử Thành phố Hồ Chí Minh.
            </p>
          </div>

          {isLoadingCatalog ? (
            <div style={{ textAlign: 'center', padding: '60px 0', color: '#94A3B8' }}>
              <RefreshCw size={20} className="spin" style={{ margin: '0 auto 10px', display: 'block', color: 'var(--c-gold, #D4AF37)' }} />
              <span style={{ fontSize: '0.86rem' }}>Đang tải bảng giá vé và khung giờ...</span>
            </div>
          ) : (
            <form onSubmit={handleCheckout} style={{ width: '100%' }}>
              <div className="client-booking-grid">
                {/* CỘT TRÁI (1.6fr): LỊCH, VÉ VÀ THÔNG TIN KHÁCH */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  {/* 1. LỊCH THAM QUAN & KHUNG GIỜ */}
                  <div className="client-booking-card">
                    <div style={{ fontSize: '0.92rem', fontWeight: 600, color: '#F8FAFC', marginBottom: 14, display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Calendar size={16} style={{ color: 'var(--c-gold, #D4AF37)' }} />
                      <span>Thời gian tham quan</span>
                    </div>

                    <div className="client-booking-form-grid">
                      <div>
                        <label style={{ display: 'block', fontSize: '0.78rem', color: '#94A3B8', marginBottom: 6 }}>
                          Ngày tham quan <span style={{ color: '#EF4444' }}>*</span>
                        </label>
                        <input
                          type="date"
                          min={minSelectableDate}
                          value={visitDate}
                          onChange={(e) => {
                            const nextDate = e.target.value < minSelectableDate ? minSelectableDate : e.target.value;
                            setVisitDate(nextDate);
                            const currentObj = timeSlots.find((s) => s.slotName === selectedSlot);
                            if (currentObj && isSlotExpiredForDate(currentObj, nextDate)) {
                              const validSlot = timeSlots.find((s) => !isSlotExpiredForDate(s, nextDate));
                              if (validSlot) setSelectedSlot(validSlot.slotName);
                            }
                          }}
                          required
                          className="client-booking-input"
                        />
                      </div>

                      <div>
                        <label style={{ display: 'block', fontSize: '0.78rem', color: '#94A3B8', marginBottom: 6 }}>
                          Khung giờ đón tiếp <span style={{ color: '#EF4444' }}>*</span>
                        </label>
                        <select
                          value={selectedSlot}
                          onChange={(e) => setSelectedSlot(e.target.value)}
                          required
                          className="client-booking-input"
                        >
                          {timeSlots.map((slot) => {
                            const timeText = slot.openTime && slot.closeTime ? `${slot.openTime} – ${slot.closeTime}` : '';
                            const baseText = slot.slotName.includes('–') || slot.slotName.includes('-')
                              ? slot.slotName
                              : timeText
                                ? `${slot.slotName} (${timeText})`
                                : slot.slotName;
                            const expired = isSlotExpiredForDate(slot, visitDate);
                            const displayText = expired ? `${baseText} (Đã hết giờ)` : baseText;
                            return (
                              <option key={slot.id} value={slot.slotName} disabled={expired} style={{ background: '#0D111A', color: expired ? '#64748B' : '#F8FAFC' }}>
                                {displayText}
                              </option>
                            );
                          })}
                        </select>
                      </div>

                      <div className="client-booking-full-width" style={{ marginTop: 2 }}>
                        {(() => {
                          const dateCheck = checkDateSchedule(visitDate, branding.guideOpeningDays, branding.guideOpenDaysOfWeek, branding.guideClosedDates);
                          if (!dateCheck.isOpenDay) {
                            return (
                              <div
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: 8,
                                  padding: '8px 12px',
                                  marginBottom: 8,
                                  borderRadius: 8,
                                  background: 'rgba(239, 68, 68, 0.12)',
                                  border: '1px solid rgba(239, 68, 68, 0.3)',
                                  color: '#FCA5A5',
                                  fontSize: '0.78rem',
                                  fontWeight: 500
                                }}
                              >
                                <AlertCircle size={15} style={{ color: '#F87171', flexShrink: 0 }} />
                                <span>
                                  Ngày <strong>{visitDate}</strong> bảo tàng tạm đóng cửa ({dateCheck.note}). Vui lòng chọn ngày khác để đặt vé.
                                </span>
                              </div>
                            );
                          }
                          return null;
                        })()}
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 7, fontSize: '0.75rem', color: '#94A3B8', lineHeight: 1.45 }}>
                          <Info size={14} style={{ color: 'var(--c-gold, #D4AF37)', flexShrink: 0, marginTop: 2 }} />
                          <span>
                            Lịch mở cửa đón khách: <strong>{branding.guideOpeningDays || operatingHours.days || 'Thứ 3 – Chủ Nhật'}</strong> (Sáng: {operatingHours.morning || '08:00 – 11:30'} | Chiều: {operatingHours.afternoon || '13:30 – 17:00'}). Quý khách có thể mua vé và đến tham quan tự do trong khung giờ đã chọn.
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* 2. CHỌN LOẠI VÉ */}
                  <div className="client-booking-card">
                    <div style={{ fontSize: '0.92rem', fontWeight: 600, color: '#F8FAFC', marginBottom: 14, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <CreditCard size={16} style={{ color: 'var(--c-gold, #D4AF37)' }} />
                        <span>Chọn loại vé</span>
                      </div>
                      <span style={{ fontSize: '0.76rem', color: '#94A3B8' }}>
                        Đã chọn: <strong style={{ color: 'var(--c-gold, #D4AF37)' }}>{totalTicketsCount}</strong> vé
                      </span>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {ticketTypes.map((type) => {
                        const qty = ticketQuantities[type.code] || 0;
                        const isSelected = qty > 0;

                        return (
                          <div
                            key={type.id || type.code}
                            className={`client-ticket-item-card ${isSelected ? 'is-selected' : ''}`}
                          >
                            <div className="client-ticket-info-group">
                              <div className="client-ticket-title-row">
                                <span className="client-ticket-title">{type.name}</span>
                              </div>
                              {type.description && (
                                <div className="client-ticket-desc">
                                  {type.description}
                                </div>
                              )}
                              {type.benefits && type.benefits.length > 0 && (
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                                  {type.benefits.map((b: string, i: number) => (
                                    <span
                                      key={i}
                                      style={{
                                        fontSize: '0.72rem',
                                        background: 'rgba(255, 255, 255, 0.04)',
                                        border: '1px solid rgba(255, 255, 255, 0.08)',
                                        borderRadius: 4,
                                        padding: '2px 7px',
                                        color: '#CBD5E1'
                                      }}
                                    >
                                      ✓ {b}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>

                            <div className="client-ticket-actions-group">
                              <div className="client-ticket-price">
                                {type.price <= 0 ? (
                                  <span style={{ color: '#10B981' }}>Miễn phí</span>
                                ) : (
                                  formatVND(type.price)
                                )}
                              </div>

                              {type.price <= 0 ? (
                                <span
                                  style={{
                                    padding: '6px 12px',
                                    borderRadius: 999,
                                    background: 'rgba(16, 185, 129, 0.12)',
                                    border: '1px solid rgba(16, 185, 129, 0.3)',
                                    color: '#34D399',
                                    fontSize: '0.76rem',
                                    fontWeight: 600,
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  Không cần đặt trước
                                </span>
                              ) : (
                                /* Bộ tăng giảm số lượng gọn gàng */
                                <div className="client-ticket-stepper">
                                  <button
                                    type="button"
                                    className="client-ticket-stepper-btn"
                                    onClick={() => handleQuantityChange(type.code, -1)}
                                    disabled={qty === 0}
                                    aria-label="Giảm số lượng"
                                  >
                                    −
                                  </button>
                                  <span className="client-ticket-stepper-val">
                                    {qty}
                                  </span>
                                  <button
                                    type="button"
                                    className="client-ticket-stepper-btn"
                                    onClick={() => handleQuantityChange(type.code, 1)}
                                    aria-label="Tăng số lượng"
                                  >
                                    +
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* 3. THÔNG TIN KHÁCH NHẬN VÉ */}
                  <div className="client-booking-card">
                    <div style={{ fontSize: '0.92rem', fontWeight: 600, color: '#F8FAFC', marginBottom: 14, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <User size={16} style={{ color: 'var(--c-gold, #D4AF37)' }} />
                        <span>Thông tin người nhận vé</span>
                      </div>
                      {user ? (
                        <span style={{ fontSize: '0.74rem', color: '#10B981', display: 'flex', alignItems: 'center', gap: 4 }}>
                          <CheckCircle size={13} /> Đã liên kết tài khoản
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={onOpenLoginModal}
                          style={{
                            background: 'transparent',
                            border: 'none',
                            color: 'var(--c-gold, #D4AF37)',
                            fontSize: '0.76rem',
                            cursor: 'pointer',
                            textDecoration: 'underline'
                          }}
                        >
                          Đăng nhập ngay
                        </button>
                      )}
                    </div>

                    <div className="client-booking-form-grid">
                      <div className="client-booking-full-width">
                        <label style={{ display: 'block', fontSize: '0.78rem', color: '#94A3B8', marginBottom: 5 }}>
                          Họ và tên người nhận vé <span style={{ color: '#EF4444' }}>*</span>
                        </label>
                        <input
                          type="text"
                          value={customerName}
                          onChange={(e) => setCustomerName(e.target.value)}
                          onBlur={() => setTouched((prev) => ({ ...prev, name: true }))}
                          placeholder="Ví dụ: Nguyễn Văn A"
                          required
                          className={`client-booking-input ${touched.name && !isNameValid ? 'is-invalid' : isNameValid && customerName ? 'is-valid' : ''}`}
                        />
                        {touched.name && !isNameValid && (
                          <span className="client-booking-error-text">
                            Vui lòng nhập họ và tên hợp lệ (tối thiểu 2 ký tự)
                          </span>
                        )}
                      </div>

                      <div>
                        <label style={{ display: 'block', fontSize: '0.78rem', color: '#94A3B8', marginBottom: 5 }}>
                          Số điện thoại <span style={{ color: '#EF4444' }}>*</span>
                        </label>
                        <input
                          type="tel"
                          value={customerPhone}
                          onChange={(e) => setCustomerPhone(e.target.value)}
                          onBlur={() => setTouched((prev) => ({ ...prev, phone: true }))}
                          placeholder="Ví dụ: 0912345678"
                          required
                          className={`client-booking-input ${touched.phone && !isPhoneValid ? 'is-invalid' : isPhoneValid && customerPhone ? 'is-valid' : ''}`}
                        />
                        {touched.phone && !isPhoneValid && (
                          <span className="client-booking-error-text">
                            Số điện thoại chưa hợp lệ (10 - 11 chữ số)
                          </span>
                        )}
                      </div>

                      <div>
                        <label style={{ display: 'block', fontSize: '0.78rem', color: '#94A3B8', marginBottom: 5 }}>
                          Email nhận mã vé QR <span style={{ color: '#EF4444' }}>*</span>
                        </label>
                        <input
                          type="email"
                          value={customerEmail}
                          onChange={(e) => setCustomerEmail(e.target.value)}
                          onBlur={() => setTouched((prev) => ({ ...prev, email: true }))}
                          placeholder="name@example.com"
                          required
                          className={`client-booking-input ${touched.email && !isEmailValid ? 'is-invalid' : isEmailValid && customerEmail ? 'is-valid' : ''}`}
                        />
                        {touched.email && !isEmailValid && (
                          <span className="client-booking-error-text">
                            Email chưa đúng định dạng (Ví dụ: name@example.com)
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* CỘT PHẢI (STICKY): TÓM TẮT ĐƠN HÀNG */}
                <div
                  className="client-booking-card"
                  style={{
                    position: 'sticky',
                    top: 100
                  }}
                >
                  <div style={{ fontSize: '0.98rem', fontWeight: 600, color: '#F8FAFC', marginBottom: 14 }}>
                    Tóm tắt đơn hàng
                  </div>

                  {/* Trạng thái tài khoản người dùng */}
                  {user ? (
                    <div className="client-booking-auth-badge is-logged-in">
                      <ShieldCheck size={16} />
                      <div style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        Tài khoản: <strong>{user.fullName || user.email}</strong>
                      </div>
                    </div>
                  ) : (
                    <div className="client-booking-auth-badge is-guest">
                      <AlertCircle size={16} />
                      <div style={{ flex: 1 }}>
                        Chưa đăng nhập. Cần đăng nhập để hoàn tất thanh toán.
                      </div>
                    </div>
                  )}

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: '0.84rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid rgba(255, 255, 255, 0.06)', paddingBottom: 8 }}>
                      <span style={{ color: '#94A3B8' }}>Ngày tham quan:</span>
                      <span style={{ color: '#F8FAFC', fontWeight: 500 }}>{visitDate}</span>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid rgba(255, 255, 255, 0.06)', paddingBottom: 8 }}>
                      <span style={{ color: '#94A3B8' }}>Khung giờ:</span>
                      <span style={{ color: '#F8FAFC', fontWeight: 500, textAlign: 'right', maxWidth: '60%' }}>{selectedSlot}</span>
                    </div>

                    {/* Chi tiết từng loại vé đã chọn */}
                    {totalTicketsCount === 0 ? (
                      <div style={{ padding: '16px 0', color: '#64748B', textAlign: 'center', fontSize: '0.8rem' }}>
                        Chưa chọn loại vé nào.
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '6px 0' }}>
                        {ticketTypes.map((type) => {
                          const qty = ticketQuantities[type.code] || 0;
                          if (qty === 0) return null;
                          return (
                            <div key={type.code} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem' }}>
                              <span style={{ color: '#CBD5E1' }}>
                                {type.name} (x{qty})
                              </span>
                              <span style={{ color: '#F8FAFC', fontWeight: 600 }}>
                                {formatVND(type.price * qty)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div style={{ borderTop: '1px solid rgba(255, 255, 255, 0.08)', paddingTop: 14, marginTop: 4 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                        <span style={{ color: '#CBD5E1', fontSize: '0.9rem', fontWeight: 600 }}>Tổng thanh toán:</span>
                        <span style={{ color: 'var(--c-gold, #D4AF37)', fontSize: '1.35rem', fontWeight: 700 }}>
                          {formatVND(totalAmount)}
                        </span>
                      </div>
                      <div style={{ fontSize: '0.78rem', color: '#94A3B8', marginTop: 3 }}>
                        Tổng số lượng: {totalTicketsCount} vé
                      </div>
                    </div>

                    {/* Nút thanh toán PayOS */}
                    <button
                      type="submit"
                      disabled={!isFormComplete || isSubmitting}
                      style={{
                        width: '100%',
                        marginTop: 14,
                        padding: '12px 16px',
                        borderRadius: '6px',
                        background: isFormComplete ? 'var(--c-gold, #D4AF37)' : 'rgba(255, 255, 255, 0.06)',
                        color: isFormComplete ? '#0A0D14' : '#64748B',
                        border: 'none',
                        fontWeight: 600,
                        fontSize: '0.9rem',
                        cursor: isFormComplete && !isSubmitting ? 'pointer' : 'not-allowed',
                        transition: 'all 0.15s ease',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 8
                      }}
                    >
                      {isSubmitting ? (
                        <>
                          <RefreshCw size={15} className="spin" />
                          <span>Đang xử lý đơn hàng...</span>
                        </>
                      ) : !user ? (
                        <>
                          <User size={15} />
                          <span>Đăng nhập để thanh toán VietQR</span>
                        </>
                      ) : (
                        <>
                          <CreditCard size={15} />
                          <span>Thanh toán VietQR (PayOS)</span>
                        </>
                      )}
                    </button>

                    {!isFormComplete ? (
                      <div style={{ fontSize: '0.76rem', color: '#94A3B8', textAlign: 'center', marginTop: 4 }}>
                        Vui lòng chọn ít nhất 1 vé và điền đầy đủ thông tin hợp lệ.
                      </div>
                    ) : !user ? (
                      <div style={{ fontSize: '0.76rem', color: '#FBBF24', textAlign: 'center', marginTop: 4 }}>
                        Hệ thống sẽ mở hộp thoại đăng nhập để liên kết mã vé với tài khoản của bạn.
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>
            </form>
          )}

          {/* BẢNG NỘI QUY VÀ QUY ĐỊNH THAM QUAN (PHONG CÁCH BẢO TÀNG TRUYỀN THỐNG, MỘC MẠC, CHÂN THỰC) */}
          <div
            style={{
              marginTop: 48,
              paddingTop: 32,
              borderTop: '1px solid rgba(255, 255, 255, 0.1)'
            }}
          >
            <div style={{ marginBottom: 24, textAlign: 'center' }}>
              <h2
                style={{
                  fontFamily: "'Lora', Georgia, serif",
                  fontSize: '1.25rem',
                  fontWeight: 600,
                  color: '#F8FAFC',
                  letterSpacing: '0.04em',
                  textTransform: 'uppercase',
                  margin: '0 0 6px 0'
                }}
              >
                Nội quy & Quy định tham quan bảo tàng
              </h2>
              <div style={{ fontSize: '0.82rem', color: '#94A3B8' }}>
                Bảo tàng Lịch sử Thành phố Hồ Chí Minh — Số 2 Nguyễn Bỉnh Khiêm, Phường Bến Nghé, Quận 1
              </div>
            </div>

            <div className="client-museum-rules-grid">
              {/* CỘT 1: NỘI QUY KHÁCH THAM QUAN */}
              <div
                style={{
                  background: 'rgba(255, 255, 255, 0.02)',
                  border: '1px solid rgba(255, 255, 255, 0.07)',
                  borderRadius: '6px',
                  padding: '22px 24px'
                }}
              >
                <div
                  style={{
                    fontFamily: "'Lora', Georgia, serif",
                    fontSize: '0.98rem',
                    fontWeight: 700,
                    color: 'var(--c-gold, #D4AF37)',
                    borderBottom: '1px solid rgba(212, 175, 55, 0.25)',
                    paddingBottom: '8px',
                    marginBottom: '14px',
                    letterSpacing: '0.02em'
                  }}
                >
                  I. NỘI QUY THAM QUAN
                </div>

                <ol
                  style={{
                    margin: 0,
                    paddingLeft: '18px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '12px',
                    fontSize: '0.83rem',
                    color: '#94A3B8',
                    lineHeight: 1.65
                  }}
                >
                  <li>
                    <strong style={{ color: '#F1F5F9' }}>Thời gian đón tiếp:</strong> Mở cửa {operatingHours.days || 'từ Thứ Ba đến Chủ Nhật hàng tuần'} (Sáng: {operatingHours.morning || '08:00 – 11:30'} | Chiều: {operatingHours.afternoon || '13:30 – 17:00'}). {operatingHours.closedNote || 'Đóng cửa định kỳ vào Thứ Hai để thực hiện công tác bảo quản và trị liệu hiện vật.'}
                  </li>
                  <li>
                    <strong style={{ color: '#F1F5F9' }}>Trang phục & Tác phong:</strong> Quý khách vui lòng mặc trang phục lịch sự, kín đáo; giữ gìn trật tự chung, nói khẽ, không hút thuốc lá và không vứt rác bừa bãi trong khuôn viên bảo tàng.
                  </li>
                  <li>
                    <strong style={{ color: '#F1F5F9' }}>Bảo vệ hiện vật di sản:</strong> Tuyệt đối không chạm tay vào hiện vật, bệ đỡ, tranh ảnh hoặc tủ kính trưng bày; không tự ý dịch chuyển hiện vật và các bảng chú thích.
                  </li>
                  <li>
                    <strong style={{ color: '#F1F5F9' }}>An ninh trật tự:</strong> Không mang theo vũ khí, chất cháy, chất nổ, chất độc hại, động vật nuôi, thức ăn nước uống và hành lý cồng kềnh vào không gian các phòng trưng bày.
                  </li>
                  <li>
                    <strong style={{ color: '#F1F5F9' }}>Chụp ảnh & Quay phim:</strong> Được phép chụp ảnh lưu niệm cá nhân (tắt đèn flash, không dùng chân máy tripod). Việc ghi hình phỏng vấn, quay phim chuyên nghiệp phục vụ truyền thông cần liên hệ đăng ký trước với Ban Giám đốc.
                  </li>
                </ol>
              </div>

              {/* CỘT 2: QUY ĐỊNH VÉ ĐIỆN TỬ & CỔNG SOÁT VÉ */}
              <div
                style={{
                  background: 'rgba(255, 255, 255, 0.02)',
                  border: '1px solid rgba(255, 255, 255, 0.07)',
                  borderRadius: '6px',
                  padding: '22px 24px'
                }}
              >
                <div
                  style={{
                    fontFamily: "'Lora', Georgia, serif",
                    fontSize: '0.98rem',
                    fontWeight: 700,
                    color: 'var(--c-gold, #D4AF37)',
                    borderBottom: '1px solid rgba(212, 175, 55, 0.25)',
                    paddingBottom: '8px',
                    marginBottom: '14px',
                    letterSpacing: '0.02em'
                  }}
                >
                  II. QUY ĐỊNH VÉ & VÀO CỔNG
                </div>

                <ol
                  style={{
                    margin: 0,
                    paddingLeft: '18px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '12px',
                    fontSize: '0.83rem',
                    color: '#94A3B8',
                    lineHeight: 1.65
                  }}
                >
                  <li>
                    <strong style={{ color: '#F1F5F9' }}>Sử dụng vé điện tử (Mã QR):</strong> Sau khi thanh toán thành công, hệ thống gửi mã QR về email và lưu vào tài khoản. Khách tham quan chỉ cần xuất trình mã QR trên điện thoại tại cổng kiểm soát để nhân viên quét mã vào cổng.
                  </li>
                  <li>
                    <strong style={{ color: '#F1F5F9' }}>Giá trị sử dụng:</strong> Mỗi mã vé chỉ có giá trị cho một lượt tham quan trong đúng ngày và khung giờ đón tiếp mà quý khách đã lựa chọn khi đặt vé.
                  </li>
                  <li>
                    <strong style={{ color: '#F1F5F9' }}>Đối tượng ưu đãi, miễn giảm:</strong> Khách mua vé Học sinh - Sinh viên, Trẻ em hoặc Người cao tuổi vui lòng mang theo thẻ học sinh/sinh viên hoặc giấy tờ tùy thân có ảnh để đối chiếu khi qua cổng soát vé.
                  </li>
                  <li>
                    <strong style={{ color: '#F1F5F9' }}>Chính sách hoàn hủy vé:</strong> Vé điện tử đã thanh toán và phát hành thành công không áp dụng chính sách hoàn tiền mặt hoặc đổi trả vé sang thời gian khác.
                  </li>
                  <li>
                    <strong style={{ color: '#F1F5F9' }}>Hỗ trợ khách tham quan & Đoàn thể:</strong> Khách đoàn có nhu cầu hướng dẫn viên thuyết minh hoặc cần xuất hóa đơn tài chính vui lòng liên hệ Ban Đón tiếp qua đường dây nóng: <strong style={{ color: 'var(--c-gold, #D4AF37)' }}>(028) 3829 8146</strong>.
                  </li>
                </ol>
              </div>
            </div>
          </div>

          {/* MODAL THANH TOÁN VIETQR PAYOS */}
          {activePaymentModal && (
            <div
              style={{
                position: 'fixed',
                inset: 0,
                zIndex: 9999,
                background: 'rgba(0, 0, 0, 0.75)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '16px'
              }}
            >
              <div
                style={{
                  background: '#131824',
                  border: '1px solid rgba(255, 255, 255, 0.12)',
                  borderRadius: '10px',
                  padding: '22px 26px',
                  maxWidth: 420,
                  width: '100%',
                  position: 'relative',
                  textAlign: 'center'
                }}
              >
                {/* Nút đóng modal */}
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm('Đóng cửa sổ thanh toán? Giao dịch đặt vé vẫn được lưu và chờ thanh toán trong 15 phút.')) {
                      setActivePaymentModal(null);
                    }
                  }}
                  style={{
                    position: 'absolute',
                    top: 14,
                    right: 14,
                    background: 'transparent',
                    border: 'none',
                    color: '#94A3B8',
                    cursor: 'pointer'
                  }}
                >
                  <X size={18} />
                </button>

                {paymentSuccess ? (
                  /* Màn hình thành công */
                  <div style={{ padding: '16px 0' }}>
                    <div
                      style={{
                        width: 56,
                        height: 56,
                        borderRadius: '50%',
                        background: 'rgba(34, 197, 94, 0.12)',
                        border: '1px solid #22C55E',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        margin: '0 auto 12px'
                      }}
                    >
                      <CheckCircle size={32} style={{ color: '#22C55E' }} />
                    </div>

                    <h3 style={{ fontSize: '1.15rem', color: '#F8FAFC', fontWeight: 600, margin: '0 0 6px 0' }}>
                      Thanh toán thành công!
                    </h3>
                    <p style={{ color: '#94A3B8', fontSize: '0.84rem', margin: '0 0 16px 0' }}>
                      Vé tham quan và mã QR đã được gửi về email <b>{customerEmail}</b>.
                    </p>

                    <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
                      <button
                        type="button"
                        onClick={() => {
                          setActivePaymentModal(null);
                          onNavigatePage('profile');
                        }}
                        style={{
                          padding: '9px 18px',
                          borderRadius: '6px',
                          background: 'var(--c-gold, #D4AF37)',
                          color: '#0A0D14',
                          border: 'none',
                          fontWeight: 600,
                          fontSize: '0.86rem',
                          cursor: 'pointer'
                        }}
                      >
                        Xem vé của tôi
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActivePaymentModal(null);
                          onNavigateHome();
                        }}
                        style={{
                          padding: '9px 16px',
                          borderRadius: '6px',
                          background: 'rgba(255, 255, 255, 0.08)',
                          color: '#F8FAFC',
                          border: 'none',
                          fontSize: '0.86rem',
                          cursor: 'pointer'
                        }}
                      >
                        Về trang chủ
                      </button>
                    </div>
                  </div>
                ) : (
                  /* Màn hình quét mã QR */
                  <div>
                    <h3 style={{ fontSize: '1.05rem', color: '#F8FAFC', fontWeight: 600, margin: '0 0 4px 0' }}>
                      Quét mã VietQR để thanh toán
                    </h3>
                    <div style={{ fontSize: '0.78rem', color: '#94A3B8', marginBottom: 12 }}>
                      Mã đơn hàng: <b style={{ color: '#F8FAFC', fontFamily: 'monospace' }}>#{activePaymentModal.orderCode}</b>
                    </div>

                    {/* Mã QR */}
                    <div
                      style={{
                        background: '#FFFFFF',
                        padding: 10,
                        borderRadius: 8,
                        display: 'inline-block',
                        margin: '0 auto 12px'
                      }}
                    >
                      <img
                        src={
                          activePaymentModal.accountNumber && (activePaymentModal.bin || activePaymentModal.accountNumber)
                            ? `https://api.vietqr.io/image/${activePaymentModal.bin || '970422'}-${activePaymentModal.accountNumber}-compact2.png?amount=${activePaymentModal.totalAmount}&addInfo=${encodeURIComponent('DATVE ' + activePaymentModal.orderCode)}&accountName=${encodeURIComponent(activePaymentModal.accountName || '')}`
                            : (activePaymentModal.qrCode?.startsWith('data:') || activePaymentModal.qrCode?.startsWith('http')
                                ? activePaymentModal.qrCode
                                : `https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=${encodeURIComponent(activePaymentModal.qrCode || activePaymentModal.checkoutUrl || '')}`)
                        }
                        alt="PayOS VietQR"
                        style={{ width: 180, height: 180, display: 'block', objectFit: 'contain' }}
                      />
                    </div>

                    {/* Thông tin chuyển khoản */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: '0.8rem', background: '#0D111A', padding: '10px 14px', borderRadius: 6, textAlign: 'left', marginBottom: 12 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: '#94A3B8' }}>Số tiền:</span>
                        <span style={{ fontWeight: 700, color: 'var(--c-gold, #D4AF37)', fontSize: '0.9rem' }}>
                          {formatVND(activePaymentModal.totalAmount)}
                        </span>
                      </div>
                      {activePaymentModal.accountNumber && (
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span style={{ color: '#94A3B8' }}>Số tài khoản:</span>
                          <span style={{ color: '#F8FAFC', fontFamily: 'monospace' }}>{activePaymentModal.accountNumber}</span>
                        </div>
                      )}
                      {activePaymentModal.accountName && (
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span style={{ color: '#94A3B8' }}>Người thụ hưởng:</span>
                          <span style={{ color: '#F8FAFC' }}>{activePaymentModal.accountName}</span>
                        </div>
                      )}
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: '#94A3B8' }}>Nội dung CK:</span>
                        <span style={{ color: 'var(--c-gold, #D4AF37)', fontWeight: 600, fontFamily: 'monospace' }}>
                          DATVE {activePaymentModal.orderCode}
                        </span>
                      </div>
                    </div>

                    {/* Thời gian đếm ngược */}
                    <div style={{ fontSize: '0.78rem', color: '#94A3B8', marginBottom: 12 }}>
                      Thời gian thanh toán còn lại: <b style={{ color: '#EAB308', fontFamily: 'monospace' }}>{formatCountdown(paymentTimeRemaining)}</b>
                    </div>

                    {/* Trạng thái lắng nghe */}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, fontSize: '0.76rem', color: '#94A3B8' }}>
                      <RefreshCw size={13} className="spin" style={{ color: 'var(--c-gold, #D4AF37)' }} />
                      <span>Hệ thống tự động kích hoạt vé ngay khi nhận được tiền</span>
                    </div>

                    {/* Nút mở cổng PayOS trực tiếp nếu cần */}
                    {activePaymentModal.checkoutUrl && (
                      <div style={{ marginTop: 12, borderTop: '1px solid rgba(255, 255, 255, 0.08)', paddingTop: 10 }}>
                        <a
                          href={activePaymentModal.checkoutUrl}
                          target="_blank"
                          rel="noreferrer"
                          style={{
                            fontSize: '0.78rem',
                            color: 'var(--c-gold, #D4AF37)',
                            textDecoration: 'none',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4
                          }}
                        >
                          <span>Mở trang thanh toán PayOS</span>
                          <ExternalLink size={12} />
                        </a>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </main>

      <ClientFooter
        onNavigatePage={onNavigatePage}
      />
    </div>
  );
};
