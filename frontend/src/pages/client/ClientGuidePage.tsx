import React, { useState, useEffect } from 'react';
import { ArrowLeft, ArrowRight, Clock, Ticket, MapPin, Maximize2, X, ZoomIn, ZoomOut, RotateCcw } from 'lucide-react';
import { useSystemBranding } from '../../context/SystemBrandingContext';
import { useClientTranslation } from '../../context/ClientTranslationContext';
import { ClientNavbar } from '../../components/client/ClientNavbar';
import { ClientFooter } from '../../components/client/ClientFooter';
import { InteractiveFloorPlanMap } from '../../components/client/InteractiveFloorPlanMap';
import { API_ROOT, api } from '../../services/api';
import { FloorPlanMap, MuseumRoom, TicketTimeSlotItem, TicketTypeItem } from '../../types';
import { getSlotRealtimeStatus, isMuseumOpenNow, formatDateTimeVN } from '../../utils/museumHours';

interface ClientGuidePageProps {
  onNavigateHome: () => void;
  onNavigatePage: (page: 'home' | 'rooms' | 'artifacts' | 'guide') => void;
  clientTheme: 'light' | 'dark';
  onToggleClientTheme: () => void;
  onOpenLoginModal: () => void;
  onNavigateAdmin: () => void;
  onSelectRoom360?: (roomId: string) => void;
  onOpenQRScanner?: () => void;
}

const extractGoogleMapsEmbedUrl = (input?: string): string => {
  if (!input) return '';
  const trimmed = input.trim();
  const match = trimmed.match(/src=["']([^"']+)["']/i);
  if (match && match[1]) {
    return match[1];
  }
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  return '';
};

export const ClientGuidePage: React.FC<ClientGuidePageProps> = ({
  onNavigateHome,
  onNavigatePage,
  clientTheme,
  onToggleClientTheme,
  onOpenLoginModal,
  onNavigateAdmin,
  onSelectRoom360,
  onOpenQRScanner
}) => {
  const { branding } = useSystemBranding();
  const { t } = useClientTranslation();

  const address = branding.address || 'Số 2 Nguyễn Bỉnh Khiêm, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh';
  const hotline = branding.hotline || '(028) 3829 8146';
  const mapsUrl = branding.guideGoogleMapsUrl || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
  const embedMapUrl = extractGoogleMapsEmbedUrl(branding.guideGoogleMapsEmbed);

  // Quản lý Modal Lightbox phóng to sơ đồ mặt bằng
  const [isMapLightboxOpen, setIsMapLightboxOpen] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(1);

  // Dữ liệu Sơ đồ mặt bằng & Mạng Topo Không gian thực tế từ CSDL (Ưu tiên cache để render tức thì không giật lag)
  const [floorPlan, setFloorPlan] = useState<FloorPlanMap | null>(() => {
    try {
      const cached = sessionStorage.getItem('museum_cached_floor_plan');
      if (cached) return JSON.parse(cached);
    } catch {}
    return null;
  });
  const [allRooms, setAllRooms] = useState<MuseumRoom[]>([]);
  const [ticketTypes, setTicketTypes] = useState<TicketTypeItem[]>([]);
  const [timeSlots, setTimeSlots] = useState<TicketTimeSlotItem[]>([]);
  const [systemNow, setSystemNow] = useState<Date>(() => new Date());
  const [loadingFloorPlan, setLoadingFloorPlan] = useState<boolean>(() => {
    try {
      return !sessionStorage.getItem('museum_cached_floor_plan');
    } catch {
      return true;
    }
  });

  useEffect(() => {
    let isMounted = true;
    const fetchFloorPlanAndRooms = () => {
      Promise.all([
        api.getFloorPlan().catch((err) => {
          console.warn('[ClientGuidePage] Không tải được sơ đồ mặt bằng:', err);
          return null;
        }),
        api.getRooms().catch((err) => {
          console.warn('[ClientGuidePage] Không tải được danh sách phòng 360°:', err);
          return [];
        }),
        api.getTicketCatalog().catch((err) => {
          console.warn('[ClientGuidePage] Không tải được danh mục vé & khung giờ:', err);
          return null;
        })
      ])
        .then(([dataFp, dataRooms, dataCatalog]) => {
          if (isMounted) {
            if (dataFp) {
              setFloorPlan(dataFp);
              try {
                sessionStorage.setItem('museum_cached_floor_plan', JSON.stringify(dataFp));
              } catch {}
            } else if (!floorPlan) {
              setFloorPlan(null);
            }
            if (Array.isArray(dataRooms)) {
              setAllRooms(dataRooms);
            }
            if (dataCatalog) {
              setTicketTypes((dataCatalog.ticketTypes || []).filter((item) => item.isActive));
              setTimeSlots((dataCatalog.timeSlots || []).filter((item) => item.isActive));
            }
          }
        })
        .finally(() => {
          if (isMounted) setLoadingFloorPlan(false);
        });
    };

    fetchFloorPlanAndRooms();

    const handleDataUpdated = () => {
      fetchFloorPlanAndRooms();
    };

    window.addEventListener('museum:floor_plan_updated', handleDataUpdated);
    window.addEventListener('museum:branding_updated', handleDataUpdated);
    window.addEventListener('museum:rooms_updated', handleDataUpdated);
    window.addEventListener('museum:ticket_catalog_updated', handleDataUpdated);
    const clockTimer = window.setInterval(() => setSystemNow(new Date()), 15000);

    return () => {
      isMounted = false;
      window.removeEventListener('museum:floor_plan_updated', handleDataUpdated);
      window.removeEventListener('museum:branding_updated', handleDataUpdated);
      window.removeEventListener('museum:rooms_updated', handleDataUpdated);
      window.removeEventListener('museum:ticket_catalog_updated', handleDataUpdated);
      window.clearInterval(clockTimer);
    };
  }, []);

  // Đường dẫn sơ đồ mặt bằng: Ưu tiên sơ đồ từ FloorPlan active, nếu chưa có thì dùng ảnh sơ đồ từ Branding
  const rawMapUrl = (floorPlan && floorPlan.imageUrl) ? floorPlan.imageUrl : (branding.guideMapUrl || '');
  const serverMapUrl = rawMapUrl
    ? (rawMapUrl.startsWith('http') || rawMapUrl.startsWith('data:')
      ? rawMapUrl
      : `${API_ROOT}${rawMapUrl.startsWith('/') ? '' : '/'}${rawMapUrl}`)
    : '';



  return (
    <div className="client-portal" data-client-theme="dark">
      <ClientNavbar
        clientTheme="dark"
        onOpenLoginModal={onOpenLoginModal}
        onNavigateAdmin={onNavigateAdmin}
        activeSection="guide"
        onNavigatePage={onNavigatePage}
        onOpenQRScanner={onOpenQRScanner}
      />

      <main className="client-subpage">
        <div className="client-container">
          {/* Tiêu đề trang - Tinh gọn, uy nghiêm, không rườm rà */}
          <div className="client-subpage-hero" style={{ maxWidth: 840, margin: '0 auto clamp(28px, 3.5vw, 44px) auto', textAlign: 'center' }}>
            <div className="client-subpage-breadcrumb" style={{ justifyContent: 'center' }}>
              <button
                type="button"
                className="client-breadcrumb-btn"
                onClick={onNavigateHome}
              >
                <ArrowLeft size={14} />
                <span>{t('nav.home', 'Trang chủ')}</span>
              </button>
              <span className="client-breadcrumb-sep">/</span>
              <span className="client-breadcrumb-current">
                {t('guide.pageTitle', 'Cẩm nang tham quan')}
              </span>
            </div>

            <h1 className="client-subpage-title" style={{ fontSize: 'clamp(2rem, 3.2vw, 2.75rem)', letterSpacing: '-0.02em', margin: '14px 0 10px 0' }}>
              {t(branding.guideTitle || 'guide.pageHeading', branding.guideTitle || 'Cẩm Nang & Sơ Đồ Tham Quan')}
            </h1>

            <p className="client-subpage-lead" style={{ margin: '0 auto', fontSize: '1.02rem', lineHeight: 1.7, color: 'var(--c-text-secondary)', maxWidth: 680 }}>
              {t(
                branding.guideDesc || 'guide.pageLead',
                branding.guideDesc ||
                  'Thông tin chính thức về thời gian mở cửa, biểu phí vé, hướng dẫn di chuyển và sơ đồ liên kết các gian trưng bày tại Bảo tàng Lịch sử TP. Hồ Chí Minh.'
              )}
            </p>
          </div>

          {/* =========================================================================
              PHẦN 1: TÂM ĐIỂM SƠ ĐỒ MẶT BẰNG BẢO TÀNG (MUSEUM FLOOR PLAN SHOWCASE)
              Ưu tiên hiển thị ngay đầu trang cho khách quan sát sơ đồ
              ========================================================================= */}
          <section className="client-guide-floorplan-showcase" style={{ marginBottom: 48 }}>
            <div className="client-guide-floorplan-header">
              <div>
                <h2 className="client-guide-floorplan-title" style={{ fontSize: 'clamp(1.4rem, 2.2vw, 1.85rem)' }}>
                  {t(branding.guideMapTitle || 'guide.mapTitle', branding.guideMapTitle || 'Sơ Đồ Mặt Bằng & Vị Trí Các Gian Trưng Bày')}
                </h2>
                <p className="client-guide-floorplan-desc" style={{ maxWidth: 720 }}>
                  {t(
                    branding.guideMapDesc || 'guide.mapDesc',
                    branding.guideMapDesc ||
                      'Chọn từng gian phòng trên sơ đồ để tra cứu tên hiện vật, quan sát hướng đi và các lối thông phòng liên kết thực tế.'
                  )}
                </p>
              </div>

              <div className="client-guide-floorplan-actions">
                <button
                  type="button"
                  className="client-zigzag-btn-primary"
                  onClick={() => {
                    setZoomLevel(1);
                    setIsMapLightboxOpen(true);
                  }}
                  title={t('guide.zoomMap', 'Phóng to sơ đồ')}
                >
                  <Maximize2 size={15} />
                  <span>{t('guide.zoomMap', 'Phóng to sơ đồ')}</span>
                </button>
              </div>
            </div>

            {/* Khung hiển thị Bản đồ mặt bằng & Mạng Topo Thông phòng */}
            <div style={{ marginTop: 20 }}>
              {floorPlan && floorPlan.nodes && floorPlan.nodes.length > 0 ? (
                <InteractiveFloorPlanMap
                  floorPlan={floorPlan}
                  onSelectRoom360={onSelectRoom360}
                  clientTheme={clientTheme}
                  rooms={allRooms}
                />
              ) : loadingFloorPlan ? (
                <div
                  style={{
                    padding: '60px 20px',
                    textAlign: 'center',
                    background: clientTheme === 'light' ? '#FFFFFF' : '#0D111A',
                    borderRadius: 14,
                    border: `1px solid ${clientTheme === 'light' ? 'rgba(0, 0, 0, 0.08)' : 'rgba(255, 255, 255, 0.08)'}`,
                    color: clientTheme === 'light' ? '#64748B' : '#94A3B8'
                  }}
                >
                  <div style={{ fontSize: 13, color: '#C5A059', marginBottom: 6 }}>
                    {t('guide.loadingMap', 'Đang nạp sơ đồ mặt bằng từ máy chủ...')}
                  </div>
                </div>
              ) : serverMapUrl ? (
                <div
                  className="client-guide-map-stage"
                  onClick={() => {
                    setZoomLevel(1);
                    setIsMapLightboxOpen(true);
                  }}
                  role="button"
                  tabIndex={0}
                  title="Bấm để phóng to sơ đồ chi tiết"
                >
                  <img
                    src={serverMapUrl}
                    alt={branding.guideMapTitle || 'Sơ đồ mặt bằng bảo tàng'}
                    className="client-guide-map-img"
                    loading="lazy"
                  />
                </div>
              ) : (
                <div
                  style={{
                    padding: '50px 20px',
                    textAlign: 'center',
                    background: clientTheme === 'light' ? '#FFFFFF' : '#0D111A',
                    borderRadius: 14,
                    border: `1px dashed ${clientTheme === 'light' ? 'rgba(0, 0, 0, 0.12)' : 'rgba(255, 255, 255, 0.1)'}`,
                    color: clientTheme === 'light' ? '#64748B' : '#94A3B8'
                  }}
                >
                  <div style={{ fontSize: 15, fontWeight: 600, color: clientTheme === 'light' ? '#0F172A' : '#F1F5F9', marginBottom: 4 }}>
                    {t('guide.noMap', 'Chưa bổ sung sơ đồ mặt bằng tham quan')}
                  </div>
                  <div style={{ fontSize: 13, maxWidth: 480, margin: '0 auto' }}>
                    {t('guide.noMapDesc', 'Sơ đồ mặt bằng và lộ trình tham quan sẽ được cập nhật khi ban quản lý hoàn tất thiết lập danh sách gian phòng trưng bày.')}
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* =========================================================================
              PHẦN 2: THÔNG TIN THIẾT YẾU CHO KHÁCH THAM QUAN
              Bố cục 2 cột đồng bộ 100% từ Admin CMS kết hợp khung bản đồ Google Maps tương tác
              ========================================================================= */}
          <section className="client-guide-essentials-section" style={{ marginBottom: 48 }}>
            <h3 style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--c-text-primary)', marginBottom: 20 }}>
              {t('guide.essentialsTitle', 'Thông Tin Cần Biết Khi Đến Tham Quan')}
            </h3>

            <div className="client-guide-essentials-layout">
              {/* Cột 1 (Bên trái): Giờ mở cửa & Bảng giá vé niêm yết */}
              <div className="client-guide-essentials-col-left">
                {/* Thẻ 1: Giờ mở cửa */}
                <div className="client-guide-essential-card">
                  <div className="client-guide-essential-header">
                    <div className="client-guide-essential-icon">
                      <Clock size={18} />
                    </div>
                    <div style={{ flex: 1 }}>
                      <h3 className="client-guide-essential-title">{t('guide.openingHours', 'Giờ Mở Cửa')}</h3>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 2 }}>
                        <span className="client-guide-essential-badge">
                          {t(branding.guideOpeningDays || 'Thứ Ba – Chủ Nhật', branding.guideOpeningDays || 'Thứ Ba – Chủ Nhật')}
                        </span>
                        {timeSlots.length > 0 && (() => {
                          const openNow = isMuseumOpenNow(timeSlots, systemNow, branding.guideOpeningDays, branding.guideOpenDaysOfWeek, branding.guideClosedDates);
                          return (
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 5,
                                fontSize: '0.72rem',
                                fontWeight: 600,
                                padding: '2px 8px',
                                borderRadius: 999,
                                background: openNow ? 'rgba(16, 185, 129, 0.14)' : 'rgba(239, 68, 68, 0.14)',
                                border: openNow ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid rgba(239, 68, 68, 0.35)',
                                color: openNow ? '#34D399' : '#F87171'
                              }}
                            >
                              <span style={{ width: 6, height: 6, borderRadius: '50%', background: openNow ? '#34D399' : '#F87171' }} />
                              {formatDateTimeVN(systemNow)}: {openNow ? 'Đang mở cửa' : 'Đang đóng cửa'}
                            </span>
                          );
                        })()}
                      </div>
                    </div>
                  </div>

                  <div className="client-guide-essential-body">
                    <div className="client-guide-hours-display">
                      {timeSlots.length > 0 ? (
                        timeSlots.map((slot, idx) => {
                          const start = slot.openTime || slot.startTime || '';
                          const end = slot.closeTime || slot.endTime || '';
                          const rangeText = start && end ? `${start} – ${end}` : slot.slotName;
                          const labelText = slot.slotName.split(':')[0].trim() || slot.slotName;
                          const slotStatus = getSlotRealtimeStatus(slot, systemNow, branding.guideOpeningDays, branding.guideOpenDaysOfWeek, branding.guideClosedDates, timeSlots);
                          return (
                            <React.Fragment key={slot.id}>
                              {idx > 0 && <div className="client-guide-hour-divider" />}
                              <div className="client-guide-hour-slot">
                                <span className="client-guide-hour-period">{labelText}</span>
                                <strong className="client-guide-hour-time">{rangeText}</strong>
                                <span
                                  style={{
                                    fontSize: '0.7rem',
                                    fontWeight: 600,
                                    marginTop: 4,
                                    color: slotStatus.isOpen ? '#34D399' : '#94A3B8'
                                  }}
                                >
                                  ● {slotStatus.label}
                                </span>
                              </div>
                            </React.Fragment>
                          );
                        })
                      ) : (
                        <>
                          <div className="client-guide-hour-slot">
                            <span className="client-guide-hour-period">{t('guide.morning', 'Sáng')}</span>
                            <strong className="client-guide-hour-time">
                              {t(branding.guideMorningHours || '08:00 – 11:30', branding.guideMorningHours || '08:00 – 11:30')}
                            </strong>
                          </div>
                          <div className="client-guide-hour-divider" />
                          <div className="client-guide-hour-slot">
                            <span className="client-guide-hour-period">{t('guide.afternoon', 'Chiều')}</span>
                            <strong className="client-guide-hour-time">
                              {t(branding.guideAfternoonHours || '13:30 – 17:00', branding.guideAfternoonHours || '13:30 – 17:00')}
                            </strong>
                          </div>
                        </>
                      )}
                    </div>

                    <ul className="client-guide-essential-list">
                      <li>
                        <span className="bullet">•</span>
                        <span>
                          {t(
                            branding.guideClosedNote || 'Thứ Hai: Đóng cửa định kỳ để bảo quản hiện vật.',
                            branding.guideClosedNote || 'Thứ Hai: Đóng cửa định kỳ để bảo quản hiện vật.'
                          )}
                        </span>
                      </li>
                      <li>
                        <span className="bullet">•</span>
                        <span>{t('Quầy vé ngưng nhận khách trước giờ đóng cửa 30 phút.', 'Quầy vé ngưng nhận khách trước giờ đóng cửa 30 phút.')}</span>
                      </li>
                    </ul>
                  </div>
                </div>

                {/* Thẻ 2: Bảng giá vé niêm yết */}
                <div className="client-guide-essential-card">
                  <div className="client-guide-essential-header">
                    <div className="client-guide-essential-icon">
                      <Ticket size={18} />
                    </div>
                    <div>
                      <h3 className="client-guide-essential-title">{t('guide.ticketPrices', 'Giá Vé Niêm Yết')}</h3>
                      <span className="client-guide-essential-badge">{t('guide.regulations', 'Quy định hiện hành')}</span>
                    </div>
                  </div>

                  <div className="client-guide-essential-body">
                    <div className="client-guide-price-rows">
                      {ticketTypes.length > 0 ? (
                        ticketTypes.map((tt) => (
                          <div key={tt.id} className="client-guide-price-row">
                            <div className="client-guide-price-target">
                              <strong>{tt.name}</strong>
                              {tt.description && <span>{tt.description}</span>}
                            </div>
                            <div className="client-guide-price-amount">
                              {tt.price <= 0
                                ? t('guide.free', 'Miễn phí')
                                : `${new Intl.NumberFormat('vi-VN').format(tt.price)} ₫`}
                            </div>
                          </div>
                        ))
                      ) : (
                        <>
                          <div className="client-guide-price-row">
                            <div className="client-guide-price-target">
                              <strong>{t('guide.adult', 'Người lớn')}</strong>
                              <span>{t('guide.adultSub', 'Khách Việt Nam & Quốc tế')}</span>
                            </div>
                            <div className="client-guide-price-amount">
                              {branding.guideTicketAdult || '30.000 ₫'}
                            </div>
                          </div>

                          <div className="client-guide-price-row">
                            <div className="client-guide-price-target">
                              <strong>{t('guide.student', 'Học sinh, Sinh viên')}</strong>
                              <span>{t('guide.studentSub', 'Xuất trình thẻ HSSV còn hạn')}</span>
                            </div>
                            <div className="client-guide-price-amount">
                              {branding.guideTicketStudent || '15.000 ₫'}
                            </div>
                          </div>

                          <div className="client-guide-price-row">
                            <div className="client-guide-price-target">
                              <strong>{t('guide.child', 'Trẻ em < 6 tuổi, Người cao tuổi')}</strong>
                              <span>{t('guide.childSub', 'Người khuyết tật, diện chính sách')}</span>
                            </div>
                            <div className="client-guide-price-amount">
                              {branding.guideTicketChild || t('guide.free', 'Miễn phí')}
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Cột 2 (Bên phải): Vị trí, Di chuyển & Khung Bản đồ Google Maps tương tác */}
              <div className="client-guide-essentials-col-right">
                <div className="client-guide-essential-card" style={{ height: '100%' }}>
                  <div className="client-guide-essential-header">
                    <div className="client-guide-essential-icon">
                      <MapPin size={18} />
                    </div>
                    <div>
                      <h3 className="client-guide-essential-title">{t('guide.locationTitle', 'Vị Trí & Bản Đồ Chỉ Đường')}</h3>
                      <span className="client-guide-essential-badge">{t('guide.directGPS', 'Định vị trực tiếp')}</span>
                    </div>
                  </div>

                  <div className="client-guide-essential-body">
                    <p className="client-guide-address-text">
                      <strong>{address}</strong>
                    </p>

                    <ul className="client-guide-essential-list" style={{ marginBottom: 12 }}>
                      <li>
                        <span className="bullet">•</span>
                        <span>
                          <strong>{t('guide.bus', 'Xe buýt')}:</strong>{' '}
                          {t(
                            branding.guideBusRoutes || 'Tuyến 05, 06, 14, 19, 52 dừng ngay cổng đường Nguyễn Bỉnh Khiêm.',
                            branding.guideBusRoutes || 'Tuyến 05, 06, 14, 19, 52 dừng ngay cổng đường Nguyễn Bỉnh Khiêm.'
                          )}
                        </span>
                      </li>
                      <li>
                        <span className="bullet">•</span>
                        <span>
                          <strong>{t('guide.parking', 'Gửi xe')}:</strong>{' '}
                          {t(
                            branding.guideParkingInfo || 'Bãi đỗ xe máy và ô tô thuận tiện ngay trong sân bảo tàng.',
                            branding.guideParkingInfo || 'Bãi đỗ xe máy và ô tô thuận tiện ngay trong sân bảo tàng.'
                          )}
                        </span>
                      </li>
                      <li>
                        <span className="bullet">•</span>
                        <span>
                          <strong>{t('guide.hotline', 'Hotline hỗ trợ')}:</strong> <strong style={{ color: 'var(--c-text-primary)' }}>{hotline}</strong>
                        </span>
                      </li>
                    </ul>

                    {/* Khung nhúng Bản đồ tương tác Google Maps */}
                    <div className="client-guide-map-embed-wrapper">
                      {embedMapUrl ? (
                        <iframe
                          title="Bản đồ chỉ đường Google Maps Bảo tàng"
                          src={embedMapUrl}
                          className="client-guide-map-embed-iframe"
                          loading="lazy"
                          referrerPolicy="no-referrer-when-downgrade"
                          allowFullScreen
                        />
                      ) : (
                        <div className="client-guide-map-embed-empty">
                          <MapPin size={26} style={{ color: '#C5A059' }} />
                          <strong style={{ color: 'var(--c-text-primary)', fontSize: '0.88rem' }}>
                            {t('Chưa cấu hình mã nhúng bản đồ trực tiếp', 'Chưa cấu hình mã nhúng bản đồ trực tiếp')}
                          </strong>
                          <span style={{ fontSize: '0.78rem', color: '#64748B', maxWidth: 360 }}>
                            {t(
                              'Quản trị viên có thể dán mã nhúng Iframe hoặc URL Google Maps trong CMS để hiển thị bản đồ trực tiếp tại đây.',
                              'Quản trị viên có thể dán mã nhúng Iframe hoặc URL Google Maps trong CMS để hiển thị bản đồ trực tiếp tại đây.'
                            )}
                          </span>
                        </div>
                      )}
                    </div>

                    <a
                      href={mapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="client-guide-maps-btn"
                    >
                      <span>{t('guide.openGoogleMaps', 'Mở chỉ đường trên ứng dụng Google Maps')}</span>
                      <ArrowRight size={14} />
                    </a>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* =========================================================================
              PHẦN 3: LƯU Ý & TIỆN ÍCH DÀNH CHO KHÁCH THAM QUAN
              Đồng bộ 100% từ cấu hình Admin CMS (Quy tắc 1-4)
              ========================================================================= */}
          <section className="client-guide-amenities-section" style={{ marginBottom: 60 }}>
            <h3 style={{ fontSize: '1.2rem', fontWeight: 700, color: 'var(--c-text-primary)', marginBottom: 16 }}>
              {t('guide.amenitiesTitle', 'Tiện Ích & Quy Định Tham Quan')}
            </h3>

            <div className="client-guide-amenities-grid">
              <div className="client-guide-amenity-card">
                <div className="client-guide-amenity-num">01</div>
                <h4>{t(branding.guideRule1Title || 'Quét mã QR tại tủ hiện vật', branding.guideRule1Title || 'Quét mã QR tại tủ hiện vật')}</h4>
                <p>
                  {t(
                    branding.guideRule1Desc ||
                      'Mỗi tủ trưng bày đều trang bị mã QR để mở mô hình 3D xoay 360° và hồ sơ khảo cứu chi tiết ngay trên điện thoại.',
                    branding.guideRule1Desc ||
                      'Mỗi tủ trưng bày đều trang bị mã QR để mở mô hình 3D xoay 360° và hồ sơ khảo cứu chi tiết ngay trên điện thoại.'
                  )}
                </p>
              </div>

              <div className="client-guide-amenity-card">
                <div className="client-guide-amenity-num">02</div>
                <h4>{t(branding.guideRule2Title || 'Thuyết minh Audio Guide song ngữ', branding.guideRule2Title || 'Thuyết minh Audio Guide song ngữ')}</h4>
                <p>
                  {t(
                    branding.guideRule2Desc ||
                      'Khách tham quan có thể nghe giọng đọc thuyết minh tự động bằng tiếng Việt hoặc tiếng Anh trực tiếp trên trình duyệt.',
                    branding.guideRule2Desc ||
                      'Khách tham quan có thể nghe giọng đọc thuyết minh tự động bằng tiếng Việt hoặc tiếng Anh trực tiếp trên trình duyệt.'
                  )}
                </p>
              </div>

              <div className="client-guide-amenity-card">
                <div className="client-guide-amenity-num">03</div>
                <h4>{t(branding.guideRule3Title || 'Bảo quản di sản & Hiện vật', branding.guideRule3Title || 'Bảo quản di sản & Hiện vật')}</h4>
                <p>
                  {t(
                    branding.guideRule3Desc ||
                      'Vui lòng không chạm tay vào hiện vật, không sử dụng đèn flash khi chụp ảnh tại các gian trưng bày cổ vật nhạy cảm.',
                    branding.guideRule3Desc ||
                      'Vui lòng không chạm tay vào hiện vật, không sử dụng đèn flash khi chụp ảnh tại các gian trưng bày cổ vật nhạy cảm.'
                  )}
                </p>
              </div>

              <div className="client-guide-amenity-card">
                <div className="client-guide-amenity-num">04</div>
                <h4>{t(branding.guideRule4Title || 'Trang phục & Văn minh tham quan', branding.guideRule4Title || 'Trang phục & Văn minh tham quan')}</h4>
                <p>
                  {t(
                    branding.guideRule4Desc ||
                      'Trang phục lịch sự, giữ trật tự chung trong không gian trưng bày. Trẻ em dưới 12 tuổi cần có người lớn đi kèm.',
                    branding.guideRule4Desc ||
                      'Trang phục lịch sự, giữ trật tự chung trong không gian trưng bày. Trẻ em dưới 12 tuổi cần có người lớn đi kèm.'
                  )}
                </p>
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* =========================================================================
          MODAL LIGHTBOX: PHÓNG TO SƠ ĐỒ MẶT BẰNG TOÀN CẢNH
          ========================================================================= */}
      {isMapLightboxOpen && (
        <div
          className="client-guide-lightbox-overlay"
          onClick={() => setIsMapLightboxOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="client-guide-lightbox-content"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header thanh điều khiển */}
            <div className="client-guide-lightbox-header">
              <div>
                <h3 className="client-guide-lightbox-title">
                  {t(branding.guideMapTitle || 'guide.mapTitle', branding.guideMapTitle || 'Sơ Đồ Mặt Bằng & Không Gian Trưng Bày')}
                </h3>
                <span className="client-guide-lightbox-sub">
                  {t('intro.title', 'Bảo tàng Lịch sử TP. Hồ Chí Minh')} • {t(address, address)}
                </span>
              </div>

              <div className="client-guide-lightbox-controls">
                <button
                  type="button"
                  className="client-guide-ctrl-btn"
                  onClick={() => setZoomLevel((prev) => Math.min(prev + 0.25, 2.5))}
                  title={t('guide.zoomIn', 'Phóng to')}
                >
                  <ZoomIn size={16} />
                </button>
                <button
                  type="button"
                  className="client-guide-ctrl-btn"
                  onClick={() => setZoomLevel((prev) => Math.max(prev - 0.25, 0.75))}
                  title={t('guide.zoomOut', 'Thu nhỏ')}
                >
                  <ZoomOut size={16} />
                </button>
                <button
                  type="button"
                  className="client-guide-ctrl-btn"
                  onClick={() => setZoomLevel(1)}
                  title={t('guide.resetZoom', 'Đặt lại kích thước')}
                >
                  <RotateCcw size={16} />
                </button>
                <button
                  type="button"
                  className="client-guide-ctrl-btn close"
                  onClick={() => setIsMapLightboxOpen(false)}
                  title={t('guide.closeModal', 'Đóng (Esc)')}
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {/* Vùng hiển thị ảnh có thể zoom */}
            <div className="client-guide-lightbox-body">
              <div
                style={{
                  transform: `scale(${zoomLevel})`,
                  transition: 'transform 0.2s ease',
                  width: '100%',
                  display: 'flex',
                  justifyContent: 'center'
                }}
              >
                {serverMapUrl ? (
                  <img
                    src={serverMapUrl}
                    alt={branding.guideMapTitle || 'Sơ đồ mặt bằng chi tiết'}
                    style={{ maxWidth: '100%', maxHeight: '75vh', objectFit: 'contain' }}
                  />
                ) : floorPlan ? (
                  <div style={{ width: '100%', maxWidth: 960 }}>
                    <InteractiveFloorPlanMap
                      floorPlan={floorPlan}
                      onSelectRoom360={(roomId) => {
                        setIsMapLightboxOpen(false);
                        if (onSelectRoom360) onSelectRoom360(roomId);
                      }}
                      clientTheme={clientTheme}
                      rooms={allRooms}
                    />
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      )}

      <ClientFooter onNavigatePage={onNavigatePage} />
    </div>
  );
};

