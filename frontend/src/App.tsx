import React, { useEffect, useState, useRef, Suspense, lazy } from 'react';
import './styles/theme.css';
import './styles/admin.css';
import './styles/artifacts.css';
import { MuseumRoom, AdminTab, Artifact, TopicItem } from './types';
import { API_BASE, api, resolveMediaUrl } from './services/api';
import { initNotificationSoundUnlock, playMessageChime } from './utils/notificationSound';
import { Loader2, AlertCircle, Landmark, RefreshCw, QrCode, Bot, MessageSquare } from 'lucide-react';
import { ToastProvider, useToast } from './components/Toast';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { SystemBrandingProvider, useSystemBranding } from './context/SystemBrandingContext';
import { MaintenanceProvider, useMaintenance } from './context/MaintenanceContext';
import { ClientMaintenanceView } from './components/client/ClientMaintenanceView';
import { ClientTranslationProvider, useClientTranslation } from './context/ClientTranslationContext';
import { ClientHomePage } from './pages/client/ClientHomePage';

// Lazy-load các trang phụ & khu vực Admin/3D để giảm kích thước bundle ban đầu (tối ưu FCP/LCP Lighthouse)
const Sidebar = lazy(() => import('./components/Sidebar').then((m) => ({ default: m.Sidebar })));
const Header = lazy(() => import('./components/Header').then((m) => ({ default: m.Header })));
const AdminRoomsPage = lazy(() => import('./pages/admin/AdminRoomsPage').then((m) => ({ default: m.AdminRoomsPage })));
const AdminPanoramaStudio = lazy(() => import('./pages/admin/AdminPanoramaStudio').then((m) => ({ default: m.AdminPanoramaStudio })));
const AdminLoginPage = lazy(() => import('./pages/admin/AdminLoginPage').then((m) => ({ default: m.AdminLoginPage })));
const AdminArtifactsPage = lazy(() => import('./pages/admin/AdminArtifactsPage').then((m) => ({ default: m.AdminArtifactsPage })));
const PublicArtifactView = lazy(() => import('./pages/public/PublicArtifactView').then((m) => ({ default: m.PublicArtifactView })));
const PocStitchingPage = lazy(() => import('./pages/PocStitchingPage').then((m) => ({ default: m.PocStitchingPage })));
const AdminLanguagePage = lazy(() => import('./pages/admin/AdminLanguagePage').then((m) => ({ default: m.AdminLanguagePage })));
const AdminSettingsPage = lazy(() => import('./pages/admin/AdminSettingsPage').then((m) => ({ default: m.AdminSettingsPage })));
const AdminLogsPage = lazy(() => import('./pages/admin/AdminLogsPage').then((m) => ({ default: m.AdminLogsPage })));
const AdminHomepageCMSPage = lazy(() => import('./pages/admin/AdminHomepageCMSPage').then((m) => ({ default: m.AdminHomepageCMSPage })));
const AdminShowcasePage = lazy(() => import('./pages/admin/AdminShowcasePage').then((m) => ({ default: m.AdminShowcasePage })));
const AdminGuideCMSPage = lazy(() => import('./pages/admin/AdminGuideCMSPage').then((m) => ({ default: m.AdminGuideCMSPage })));
const AdminUsersPage = lazy(() => import('./pages/admin/AdminUsersPage').then((m) => ({ default: m.AdminUsersPage })));
const AdminTicketsPage = lazy(() => import('./pages/admin/AdminTicketsPage').then((m) => ({ default: m.AdminTicketsPage })));
const AdminAnalyticsPage = lazy(() => import('./pages/admin/AdminAnalyticsPage').then((m) => ({ default: m.AdminAnalyticsPage })));
const ClientTourView = lazy(() => import('./pages/client/ClientTourView').then((m) => ({ default: m.ClientTourView })));
const ClientRoomsPage = lazy(() => import('./pages/client/ClientRoomsPage').then((m) => ({ default: m.ClientRoomsPage })));
const ClientArtifactsPage = lazy(() => import('./pages/client/ClientArtifactsPage').then((m) => ({ default: m.ClientArtifactsPage })));
const ClientGuidePage = lazy(() => import('./pages/client/ClientGuidePage').then((m) => ({ default: m.ClientGuidePage })));
const ClientLoginOtpModal = lazy(() => import('./components/client/ClientLoginOtpModal').then((m) => ({ default: m.ClientLoginOtpModal })));
const QRScannerModal = lazy(() => import('./components/client/QRScannerModal').then((m) => ({ default: m.QRScannerModal })));
const GaussianSplatRoomViewer = lazy(() => import('./components/GaussianSplatRoomViewer').then((m) => ({ default: m.GaussianSplatRoomViewer })));
const ClientAIAssistantModal = lazy(() => import('./components/client/ClientAIAssistantModal').then((m) => ({ default: m.ClientAIAssistantModal })));
const ClientSupportChatModal = lazy(() => import('./components/client/ClientSupportChatModal').then((m) => ({ default: m.ClientSupportChatModal })));
const AdminSupportChatPage = lazy(() => import('./pages/admin/AdminSupportChatPage').then((m) => ({ default: m.AdminSupportChatPage })));
const UserProfilePage = lazy(() => import('./pages/client/UserProfilePage').then((m) => ({ default: m.UserProfilePage })));
const ClientTicketBookingPage = lazy(() => import('./pages/client/ClientTicketBookingPage').then((m) => ({ default: m.ClientTicketBookingPage })));

interface DraggableFloatingAIButtonProps {
  onClick: () => void;
}

const DraggableFloatingAIButton: React.FC<DraggableFloatingAIButtonProps> = ({ onClick }) => {
  const [positionY, setPositionY] = useState<number | null>(null);
  const dragStartY = useRef<number | null>(null);
  const startPosY = useRef<number | null>(null);
  const isDragging = useRef<boolean>(false);

  const handleTouchStart = (e: React.TouchEvent) => {
    dragStartY.current = e.touches[0].clientY;
    const btnRect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    startPosY.current = btnRect.top;
    isDragging.current = false;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (dragStartY.current === null || startPosY.current === null) return;
    const deltaY = e.touches[0].clientY - dragStartY.current;
    if (Math.abs(deltaY) > 5) {
      isDragging.current = true;
    }
    const maxTop = window.innerHeight - 70;
    const minTop = 60;
    const newY = Math.max(minTop, Math.min(maxTop, startPosY.current + deltaY));
    setPositionY(newY);
  };

  const handleTouchEnd = () => {
    dragStartY.current = null;
    startPosY.current = null;
  };

  const handleClick = (e: React.MouseEvent) => {
    if (isDragging.current) {
      e.preventDefault();
      e.stopPropagation();
      isDragging.current = false;
      return;
    }
    onClick();
  };

  return (
    <button
      type="button"
      className="client-floating-ai-btn"
      onClick={handleClick}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      style={
        positionY !== null
          ? { top: `${positionY}px`, bottom: 'auto' }
          : undefined
      }
      title="Trò chuyện và hỏi đáp cùng Trợ lý Di sản Ảo AI (Chạm để mở, vuốt kéo để di chuyển)"
      aria-label="Trợ lý AI"
    >
      <div className="client-floating-ai-icon-wrap">
        <Bot size={20} />
        <span className="client-floating-ai-pulse" />
      </div>
      <span className="client-floating-ai-label">Trợ lý AI</span>
    </button>
  );
};

const AppContent: React.FC = () => {
  const { user, isLoading: isAuthLoading } = useAuth();
  const { branding } = useSystemBranding();
  const { maintenance, refreshMaintenance } = useMaintenance();
  const { showToast } = useToast();
  const { t } = useClientTranslation();
  const [logoError, setLogoError] = useState(false);

  useEffect(() => {
    setLogoError(false);
  }, [branding.logoUrl]);
  const [currentTab, setCurrentTab] = useState<AdminTab>('rooms');
  const [homepageSection, setHomepageSection] = useState<string>('panel-brand');
  const [rooms, setRooms] = useState<MuseumRoom[]>([]);
  const [artifacts, setArtifacts] = useState<Artifact[]>([]);
  const [topics, setTopics] = useState<TopicItem[]>([]);
  const [activeRoom, setActiveRoom] = useState<MuseumRoom | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isLagging, setIsLagging] = useState(false);
  const [isClientLoginModalOpen, setIsClientLoginModalOpen] = useState(false);
  const [isQRScannerOpen, setIsQRScannerOpen] = useState(false);
  const [isAIAssistantOpen, setIsAIAssistantOpen] = useState(false);
  const [isSupportChatOpen, setIsSupportChatOpen] = useState(false);
  const [clientSupportUnread, setClientSupportUnread] = useState(0);
  const [adminSupportUnread, setAdminSupportUnread] = useState(0);

  useEffect(() => {
    initNotificationSoundUnlock();
  }, []);

  // Client Portal luôn hoạt động ở chế độ Dark Mode di sản sang trọng (loại bỏ hoàn toàn Light Mode)
  const clientTheme = 'dark';
  const toggleClientTheme = () => { };
  useEffect(() => {
    try {
      localStorage.setItem('client_theme_v2', 'dark');
    } catch { }
  }, []);

  // Khóa tự động trôi vị trí cuộn khi refresh trang (ngăn trình duyệt nhớ vị trí cuộn cũ và trôi xuống)
  useEffect(() => {
    if ('scrollRestoration' in window.history) {
      window.history.scrollRestoration = 'manual';
    }
    window.scrollTo(0, 0);

    const handleBeforeUnload = () => {
      window.scrollTo(0, 0);
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, []);

  // Tuyến trang con hiện tại của Client: 'home' | 'rooms' | 'artifacts' | 'guide' | 'profile' | 'booking'
  const [clientActivePage, setClientActivePage] = useState<'home' | 'rooms' | 'artifacts' | 'guide' | 'profile' | 'booking'>(() => {
    try {
      const path = window.location.pathname;
      if (path === '/profile' || path.startsWith('/profile')) return 'profile';
      if (path === '/booking' || path.startsWith('/booking')) return 'booking';
      const params = new URLSearchParams(window.location.search);
      const p = params.get('page');
      if (p === 'rooms' || p === 'artifacts' || p === 'guide' || p === 'profile' || p === 'booking') {
        return p;
      }
    } catch { }
    return 'home';
  });

  const handleNavigateClientPage = (page: 'home' | 'rooms' | 'artifacts' | 'guide' | 'profile' | 'booking') => {
    setClientActivePage(page);
    try {
      const url = page === 'home' ? '/' : page === 'profile' ? '/profile' : page === 'booking' ? '/booking' : `?page=${page}`;
      window.history.pushState({}, '', url);
    } catch { }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  useEffect(() => {
    const handlePopState = () => {
      const path = window.location.pathname;
      if (path === '/profile' || path.startsWith('/profile')) {
        setClientActivePage('profile');
        return;
      }
      if (path === '/booking' || path.startsWith('/booking')) {
        setClientActivePage('booking');
        return;
      }
      const params = new URLSearchParams(window.location.search);
      const p = params.get('page');
      if (p === 'rooms' || p === 'artifacts' || p === 'guide' || p === 'profile' || p === 'booking') {
        setClientActivePage(p);
      } else {
        setClientActivePage('home');
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Xác định đang truy cập tuyến Quản trị (/admin) hay Cổng thông tin Khách tham quan
  const [isAdminRoute, setIsAdminRoute] = useState<boolean>(() => {
    try {
      const path = window.location.pathname;
      const search = window.location.search;
      return path.startsWith('/admin') || search.includes('admin');
    } catch {
      return false;
    }
  });

  // Chế độ xem Tour 360 trực tiếp cho khách tham quan
  const [publicTourRoom, setPublicTourRoom] = useState<MuseumRoom | null>(null);

  // Client: theo dõi tin nhắn phản hồi từ Quản lý realtime (kể cả khi đang đóng khung chat) + phát âm thanh
  useEffect(() => {
    if (isAdminRoute || !user?.id) {
      setClientSupportUnread(0);
      return;
    }

    let cancelled = false;
    void api
      .getMySupportChat(true)
      .then((convo) => {
        if (!cancelled) {
          setClientSupportUnread(convo?.unreadByUser || 0);
        }
      })
      .catch(() => {});

    const es = new EventSource(`${API_BASE}/system/realtime-stream`);
    const onSupportUpdate = (ev: MessageEvent) => {
      try {
        const data = JSON.parse(ev.data || '{}');
        if (data?.userId && String(data.userId) === String(user.id)) {
          if (!data.readReceipt && data.senderRole === 'admin') {
            playMessageChime();
          }
          if (!isSupportChatOpen) {
            void api
              .getMySupportChat(true)
              .then((convo) => {
                if (!cancelled) {
                  setClientSupportUnread(convo?.unreadByUser || 0);
                }
              })
              .catch(() => {});
          }
        }
      } catch { }
    };

    es.addEventListener('support_chat_updated', onSupportUpdate as EventListener);
    return () => {
      cancelled = true;
      es.removeEventListener('support_chat_updated', onSupportUpdate as EventListener);
      es.close();
    };
  }, [isAdminRoute, user?.id, isSupportChatOpen]);

  // Admin: theo dõi tổng số tin nhắn khách hàng chưa đọc realtime (mọi trang admin) + phát âm thanh
  useEffect(() => {
    if (!isAdminRoute || user?.role !== 'admin') {
      setAdminSupportUnread(0);
      return;
    }

    let cancelled = false;
    const refreshAdminUnread = () => {
      void api
        .getAdminSupportConversations()
        .then((res) => {
          if (!cancelled) {
            setAdminSupportUnread(res.totalUnread || 0);
          }
        })
        .catch(() => {});
    };

    refreshAdminUnread();
    const es = new EventSource(`${API_BASE}/system/realtime-stream`);
    const onSupportUpdate = (ev: MessageEvent) => {
      try {
        const data = JSON.parse(ev.data || '{}');
        if (!data?.readReceipt && data?.senderRole === 'visitor') {
          playMessageChime();
        }
      } catch { }
      refreshAdminUnread();
    };

    es.addEventListener('support_chat_updated', onSupportUpdate as EventListener);
    return () => {
      cancelled = true;
      es.removeEventListener('support_chat_updated', onSupportUpdate as EventListener);
      es.close();
    };
  }, [isAdminRoute, user?.role]);

  // Kiểm tra nếu khách truy cập trực tiếp trang Hiện vật 3D (Quét mã QR hoặc URL /artifact/ID hoặc ?artifact=ID)
  const [publicArtifactId, setPublicArtifactId] = useState<string | null>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const q = params.get('artifact');
      if (q && q !== 'undefined' && q !== 'null' && q.trim()) return q.trim();
      const path = window.location.pathname;
      if (path.startsWith('/artifact/')) {
        const seg = path.split('/artifact/')[1];
        if (seg && seg !== 'undefined' && seg !== 'null' && seg.trim()) return seg.split('/')[0].trim();
      }
      // Tự động làm sạch URL nếu dính ?artifact=undefined
      if (q === 'undefined' || q === 'null') {
        window.history.replaceState({}, '', window.location.pathname);
      }
    } catch { }
    return null;
  });

  // Kiểm tra chế độ xem 3D Gaussian Splatting (?splat hoặc ?3dgs)
  const [publicSplatOpen, setPublicSplatOpen] = useState<boolean>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return params.has('splat') || params.has('3dgs');
    } catch {
      return false;
    }
  });
  const [publicSplatUrl, setPublicSplatUrl] = useState<string | null>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const val = params.get('splat') || params.get('3dgs');
      if (val && val !== 'true' && val !== '1' && (val.endsWith('.ply') || val.endsWith('.splat') || val.includes('/uploads/'))) {
        return val;
      }
      return null;
    } catch {
      return null;
    }
  });


  // Fetch all data from API (sử dụng chung cho cả Tour khách, các trang con và Quản trị viên)
  const fetchRooms = async () => {
    try {
      setLoading(true);
      setError(null);
      setIsLagging(false);
      const [roomsData, artifactsData, topicsData] = await Promise.all([
        api.getRooms().catch(() => null),
        api.getArtifacts().catch(() => null),
        api.getTopics().catch(() => null)
      ]);
      if (roomsData && Array.isArray(roomsData) && roomsData.length > 0) {
        setRooms(roomsData);
      } else if (roomsData) {
        setRooms([]);
      }
      if (artifactsData && Array.isArray(artifactsData) && artifactsData.length > 0) {
        setArtifacts(artifactsData);
      } else if (artifactsData) {
        setArtifacts([]);
      }
      if (topicsData && Array.isArray(topicsData) && topicsData.length > 0) {
        setTopics(topicsData);
      } else if (topicsData) {
        setTopics([]);
      }
    } catch (err: any) {
      console.error('Lỗi khi tải dữ liệu hệ thống:', err);
      if (isAdminRoute) {
        setError('Không thể kết nối đến máy chủ API. Vui lòng kiểm tra backend.');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let timer: any;
    if (loading && user) {
      timer = setTimeout(() => setIsLagging(true), 4000);
    } else {
      setIsLagging(false);
    }
    return () => clearTimeout(timer);
  }, [loading, user]);

  // Nạp danh sách dữ liệu khi khởi tạo hoặc khi user đăng nhập thành công
  useEffect(() => {
    fetchRooms();
  }, [user, isAdminRoute]);

  // Tự động tải lại dữ liệu thật nếu đang ở trang admin mà danh sách còn rỗng
  useEffect(() => {
    if (isAdminRoute && user && rooms.length === 0) {
      fetchRooms();
    }
  }, [currentTab, isAdminRoute, user]);

  // Lắng nghe sự kiện đồng bộ thời gian thực cho Rooms và Artifacts (không cần reload trang)
  useEffect(() => {
    const handleRoomsSync = (e?: any) => {
      const detail = e?.detail;
      if (Array.isArray(detail)) {
        setRooms(detail);
        return;
      }
      if (detail && detail.action === 'delete') {
        const targetIds = [detail.roomId, detail.id, detail.mongoId, detail.roomCode].filter(Boolean);
        setRooms((prev) => prev.filter((r) => !targetIds.includes(r.id) && !targetIds.includes((r as any).code)));
      } else if (detail && detail.action === 'create' && detail.room) {
        setRooms((prev) => {
          if (prev.some((r) => r.id === detail.room.id)) return prev;
          return [...prev, detail.room];
        });
      } else if (detail && detail.action === 'update' && detail.room) {
        setRooms((prev) => prev.map((r) => (r.id === detail.room.id ? detail.room : r)));
      } else if (detail && detail.action === 'delete_all') {
        setRooms([]);
      }
      api.getRooms().then((data) => {
        if (data) setRooms(data);
      }).catch(() => { });
    };

    const handleArtifactsSync = () => {
      api.getArtifacts().then((data) => setArtifacts(data || [])).catch(() => { });
    };

    window.addEventListener('museum:rooms_updated', handleRoomsSync);
    window.addEventListener('museum:artifacts_updated', handleArtifactsSync);

    return () => {
      window.removeEventListener('museum:rooms_updated', handleRoomsSync);
      window.removeEventListener('museum:artifacts_updated', handleArtifactsSync);
    };
  }, []);

  // Lắng nghe thay đổi URL khi người dùng nhấn nút Back / Forward trên trình duyệt
  useEffect(() => {
    const handlePopState = () => {
      try {
        const path = window.location.pathname;
        const search = window.location.search;
        setIsAdminRoute(path.startsWith('/admin') || search.includes('admin'));
        const params = new URLSearchParams(search);
        const q = params.get('artifact');
        if (q && q !== 'undefined' && q !== 'null' && q.trim()) {
          setPublicArtifactId(q.trim());
        } else if (path.startsWith('/artifact/')) {
          const seg = path.split('/artifact/')[1];
          const cleanSeg = seg ? seg.split('/')[0].trim() : '';
          setPublicArtifactId(cleanSeg && cleanSeg !== 'undefined' && cleanSeg !== 'null' ? cleanSeg : null);
        } else {
          setPublicArtifactId(null);
        }

        const p = params.get('page');
        if (p === 'rooms' || p === 'artifacts' || p === 'guide') {
          setClientActivePage(p);
        } else {
          setClientActivePage('home');
        }
      } catch { }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Tự động kiểm tra sức khỏe máy chủ và kết nối lại khi gặp sự cố mất kết nối / bảo trì
  useEffect(() => {
    if (!error) return;
    const interval = setInterval(async () => {
      const isOnline = await api.checkHealth();
      if (isOnline) {
        fetchRooms();
      }
    }, 3000);
    return () => clearInterval(interval);
  }, [error]);

  // Xử lý deep link: Quét QR hoặc mở liên kết ?room=CODE hoặc ?room=ID hoặc /tour/CODE hoặc /rooms/CODE
  useEffect(() => {
    const handleCheckRoomUrl = () => {
      const params = new URLSearchParams(window.location.search);
      let roomQuery = params.get('room');
      if (!roomQuery) {
        const path = window.location.pathname;
        if (path.startsWith('/tour/')) {
          roomQuery = path.split('/tour/')[1]?.split('/')[0];
        } else if (path.startsWith('/rooms/')) {
          roomQuery = path.split('/rooms/')[1]?.split('/')[0];
        }
      }

      // Bỏ qua nếu roomQuery không có hoặc là giá trị rác
      if (!roomQuery || roomQuery === 'undefined' || roomQuery === 'null' || !roomQuery.trim()) {
        return;
      }

      // Nếu danh sách phòng đang tải (chưa có phần tử), không xoá URL mà đợi nạp xong
      if (rooms.length === 0) {
        return;
      }

      const cleanQuery = roomQuery.trim().toLowerCase();
      const matched = rooms.find(
        (r) =>
          r.code?.toLowerCase() === cleanQuery ||
          r.id?.toLowerCase() === cleanQuery ||
          (r as any)._id?.toString().toLowerCase() === cleanQuery
      );

      if (matched) {
        // Sau khi đã khớp và chuẩn bị mở gian phòng, dọn sạch URL để reload trang không bị kẹt
        try {
          window.history.replaceState({}, '', window.location.pathname);
        } catch { }

        if (isAdminRoute && user && user.role === 'admin') {
          setActiveRoom(matched);
          setCurrentTab('studio');
        } else {
          setPublicTourRoom(matched);
        }
      }
    };

    handleCheckRoomUrl();
    window.addEventListener('popstate', handleCheckRoomUrl);
    return () => window.removeEventListener('popstate', handleCheckRoomUrl);
  }, [rooms, isAdminRoute, user]);

  // Open Studio for a room (không chèn ?room vào URL để tránh kẹt F5)
  const handleOpenStudio = (room: MuseumRoom) => {
    setActiveRoom(room);
    setCurrentTab('studio');
  };

  // Back from Studio to Rooms list
  const handleBackToRooms = () => {
    setActiveRoom(null);
    setCurrentTab('rooms');
    try {
      window.history.replaceState({}, '', window.location.pathname);
    } catch {
      // Ignored
    }
  };

  // Room created
  const handleRoomCreated = (newRoom: MuseumRoom) => {
    setRooms((prev) => {
      const next = [...prev, newRoom];
      window.dispatchEvent(new CustomEvent('museum:rooms_updated', { detail: { action: 'create', room: newRoom } }));
      return next;
    });
    showToast(`Đã thêm gian phòng "${newRoom.name}" thành công`, 'success');
  };

  // Room updated
  const handleRoomUpdated = (updated: MuseumRoom) => {
    setRooms((prev) => {
      const next = prev.map((r) => (r.id === updated.id ? updated : r));
      window.dispatchEvent(new CustomEvent('museum:rooms_updated', { detail: { action: 'update', room: updated } }));
      return next;
    });
    if (activeRoom && activeRoom.id === updated.id) {
      setActiveRoom(updated);
    }
    showToast(`Đã cập nhật dữ liệu "${updated.name}" thành công`, 'success');
  };

  // Room deleted
  const handleDeleteRoom = async (roomId: string) => {
    try {
      await api.deleteRoom(roomId);
      setRooms((prev) => {
        const next = prev.filter((r) => r.id !== roomId);
        window.dispatchEvent(new CustomEvent('museum:rooms_updated', { detail: { action: 'delete', roomId } }));
        return next;
      });
      showToast('Đã xóa gian phòng thành công', 'success');
      if (activeRoom && activeRoom.id === roomId) {
        handleBackToRooms();
      }
    } catch (err: any) {
      showToast(err.message || 'Lỗi khi xóa gian phòng', 'error');
    }
  };

  // Hotspot jump navigation inside studio
  const handleNavigateRoom = (targetRoomId: string) => {
    console.log('[handleNavigateRoom targetRoomId]:', targetRoomId, 'available rooms:', rooms.map(r => ({ id: r.id, name: r.name })));
    const target = rooms.find(
      (r) => r.id === targetRoomId || String(r.id) === String(targetRoomId) || r.name === targetRoomId
    );
    if (target) {
      setActiveRoom(target);
    } else {
      showToast(`Không tìm thấy phòng đích (Mã phòng: ${targetRoomId})`, 'warning');
    }
  };

  // Quản lý trạng thái trượt ra / trượt vô của thanh Sidebar (Hỗ trợ cả Desktop & Mobile)
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('admin_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });

  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  const handleToggleSidebar = () => {
    if (typeof window !== 'undefined' && window.innerWidth <= 1024) {
      setIsMobileSidebarOpen((prev) => !prev);
    } else {
      setIsSidebarCollapsed((prev) => {
        const next = !prev;
        try {
          localStorage.setItem('admin_sidebar_collapsed', String(next));
        } catch {
          // Ignored
        }
        return next;
      });
    }
  };

  // Phím tắt Ctrl + B / Cmd + B để trượt thanh điều hướng ra / vô
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        handleToggleSidebar();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Chế độ bảo trì hệ thống: Chỉ áp dụng cho giao diện Khách tham quan (Client), Quản trị viên (isAdminRoute) không bị chặn
  if (!isAdminRoute && maintenance.enabled) {
    return (
      <ClientMaintenanceView
        maintenance={maintenance}
        onRetry={refreshMaintenance}
        onNavigateAdmin={() => {
          setIsAdminRoute(true);
          try {
            window.history.pushState({}, '', '/admin');
          } catch { }
        }}
      />
    );
  }

  // Khách tham quan quét mã QR xem Hiện vật 3D trực tiếp (Không yêu cầu đăng nhập quản trị viên)
  if (publicArtifactId) {
    return (
      <PublicArtifactView
        artifactId={publicArtifactId}
        onBackToTour={() => {
          setPublicArtifactId(null);
          try {
            window.history.replaceState({}, '', '/');
          } catch { }
        }}
      />
    );
  }

  // Chế độ xem 3D Gaussian Splatting
  if (publicSplatOpen) {
    return (
      <GaussianSplatRoomViewer
        initialPlyUrl={publicSplatUrl || undefined}
        onClose={() => {
          setPublicSplatOpen(false);
          try {
            const url = new URL(window.location.href);
            url.searchParams.delete('splat');
            url.searchParams.delete('3dgs');
            window.history.pushState({}, '', url.pathname + url.search);
          } catch { }
        }}
      />
    );
  }


  // Khách tham quan mở Tour 360 từ Trang chủ hoặc quét mã QR gian phòng
  if (publicTourRoom) {
    return (
      <ClientTourView
        currentRoom={publicTourRoom}
        allRooms={rooms}
        artifacts={artifacts}
        onBackToHome={() => {
          setPublicTourRoom(null);
          try {
            window.history.replaceState({}, '', '/');
          } catch { }
        }}
        onNavigateRoom={(room) => setPublicTourRoom(room)}
      />
    );
  }

  // Nếu người dùng truy cập trang công khai của Cổng thông tin (không phải /admin)
  if (!isAdminRoute) {
    let activeClientView = (
      <ClientHomePage
        onNavigateAdmin={() => {
          setIsAdminRoute(true);
          try {
            window.history.pushState({}, '', '/admin');
          } catch { }
        }}
        onSelectRoomForTour={(room) => {
          setPublicTourRoom(room);
        }}
        onSelectArtifactDetail={(artifactId) => {
          if (!artifactId || artifactId === 'undefined' || artifactId === 'null') return;
          setPublicArtifactId(artifactId);
          try {
            window.history.pushState({}, '', `?artifact=${artifactId}`);
          } catch { }
        }}
        onNavigatePage={handleNavigateClientPage}
        onOpenQRScanner={() => setIsQRScannerOpen(true)}
      />
    );

    if (clientActivePage === 'rooms') {
      activeClientView = (
        <ClientRoomsPage
          rooms={rooms}
          onSelectRoomForTour={(room) => setPublicTourRoom(room)}
          onNavigateHome={() => handleNavigateClientPage('home')}
          onNavigatePage={handleNavigateClientPage}
          clientTheme={clientTheme}
          onToggleClientTheme={toggleClientTheme}
          onOpenLoginModal={() => setIsClientLoginModalOpen(true)}
          onNavigateAdmin={() => {
            setIsAdminRoute(true);
            try {
              window.history.pushState({}, '', '/admin');
            } catch { }
          }}
          onOpenQRScanner={() => setIsQRScannerOpen(true)}
        />
      );
    } else if (clientActivePage === 'artifacts') {
      activeClientView = (
        <ClientArtifactsPage
          artifacts={artifacts}
          onSelectArtifactDetail={(artifactId) => {
            setPublicArtifactId(artifactId);
            try {
              window.history.pushState({}, '', `?artifact=${artifactId}`);
            } catch { }
          }}
          onNavigateHome={() => handleNavigateClientPage('home')}
          onNavigatePage={handleNavigateClientPage}
          clientTheme={clientTheme}
          onToggleClientTheme={toggleClientTheme}
          onOpenLoginModal={() => setIsClientLoginModalOpen(true)}
          onNavigateAdmin={() => {
            setIsAdminRoute(true);
            try {
              window.history.pushState({}, '', '/admin');
            } catch { }
          }}
          onOpenQRScanner={() => setIsQRScannerOpen(true)}
        />
      );

    } else if (clientActivePage === 'guide') {
      activeClientView = (
        <ClientGuidePage
          onNavigateHome={() => handleNavigateClientPage('home')}
          onNavigatePage={handleNavigateClientPage}
          clientTheme={clientTheme}
          onToggleClientTheme={toggleClientTheme}
          onOpenLoginModal={() => setIsClientLoginModalOpen(true)}
          onNavigateAdmin={() => {
            setIsAdminRoute(true);
            try {
              window.history.pushState({}, '', '/admin');
            } catch { }
          }}
          onSelectRoom360={(roomId) => {
            const room = rooms.find((r) => r.id === roomId || r.code === roomId);
            if (room) {
              setPublicTourRoom(room);
            } else {
              handleNavigateClientPage('rooms');
            }
          }}
          onOpenQRScanner={() => setIsQRScannerOpen(true)}
        />
      );
    } else if (clientActivePage === 'profile') {
      activeClientView = (
        <UserProfilePage
          onNavigateHome={() => handleNavigateClientPage('home')}
          onNavigatePage={handleNavigateClientPage}
          onNavigateAdmin={() => {
            setIsAdminRoute(true);
            try {
              window.history.pushState({}, '', '/admin');
            } catch { }
          }}
          onOpenLoginModal={() => setIsClientLoginModalOpen(true)}
          onOpenQRScanner={() => setIsQRScannerOpen(true)}
        />
      );
    } else if (clientActivePage === 'booking') {
      activeClientView = (
        <ClientTicketBookingPage
          onNavigateHome={() => handleNavigateClientPage('home')}
          onNavigatePage={handleNavigateClientPage}
          onNavigateAdmin={() => {
            setIsAdminRoute(true);
            try {
              window.history.pushState({}, '', '/admin');
            } catch { }
          }}
          onOpenLoginModal={() => setIsClientLoginModalOpen(true)}
          onOpenQRScanner={() => setIsQRScannerOpen(true)}
        />
      );
    }

    return (
      <>
        {activeClientView}
        <ClientLoginOtpModal
          isOpen={isClientLoginModalOpen}
          onClose={() => setIsClientLoginModalOpen(false)}
          onSuccess={() => {
            showToast('Đăng nhập thành công', 'success');
            setIsClientLoginModalOpen(false);
          }}
        />

        {/* Modal Quét Mã QR Hiện Vật & Gian Phòng Bằng Camera Trình Duyệt */}
        <QRScannerModal
          isOpen={isQRScannerOpen}
          onClose={() => setIsQRScannerOpen(false)}
          artifacts={artifacts}
          rooms={rooms}
          onSelectArtifactDetail={(artifactId) => {
            if (!artifactId || artifactId === 'undefined' || artifactId === 'null') return;
            setPublicArtifactId(artifactId);
            try {
              window.history.pushState({}, '', `?artifact=${artifactId}`);
            } catch { }
          }}
          onSelectRoomForTour={(room) => {
            setPublicTourRoom(room);
          }}
        />

        {/* Nút nổi Trợ lý Di sản Ảo AI & Hỗ trợ Quản lý ở góc dưới màn hình */}
        {!isAIAssistantOpen && !isSupportChatOpen && !publicTourRoom && (
          <>
            <button
              type="button"
              className="client-floating-ai-btn client-floating-support-btn"
              onClick={() => setIsSupportChatOpen(true)}
              title="Nhắn tin trực tiếp với Quản lý Bảo tàng (Yêu cầu đăng nhập)"
              aria-label="Hỗ trợ quản lý"
            >
              <div className="client-floating-ai-icon-wrap">
                <MessageSquare size={19} />
              </div>
              <span className="client-floating-ai-label">Hỗ trợ quản lý</span>
              {clientSupportUnread > 0 && (
                <span className="client-support-unread-badge" aria-label={`${clientSupportUnread} tin nhắn chưa đọc`}>
                  {clientSupportUnread > 9 ? '9+' : clientSupportUnread}
                </span>
              )}
            </button>
            <DraggableFloatingAIButton onClick={() => setIsAIAssistantOpen(true)} />
          </>
        )}

        {/* Cửa sổ Nhắn tin trực tiếp Quản lý Bảo tàng (Login-gated) */}
        <Suspense fallback={null}>
          <ClientSupportChatModal
            isOpen={isSupportChatOpen}
            onClose={() => setIsSupportChatOpen(false)}
            user={user}
            onRequestLogin={() => {
              setIsSupportChatOpen(false);
              setIsClientLoginModalOpen(true);
            }}
            onUnreadChange={setClientSupportUnread}
          />
        </Suspense>

        {/* Cửa sổ Trợ lý Di sản Ảo AI */}
        <Suspense fallback={null}>
          <ClientAIAssistantModal
            isOpen={isAIAssistantOpen}
            onClose={() => setIsAIAssistantOpen(false)}
            allRooms={rooms}
            onOpenRoomTour={(roomId) => {
              const targetRoom = rooms.find((r) => r.id === roomId);
              if (targetRoom) {
                setPublicTourRoom(targetRoom);
              }
            }}
          />
        </Suspense>
      </>
    );
  }

  // Dưới đây là các tuyến đường Quản Trị Viên (Admin Route)
  // Màn hình chờ xác thực phiên đăng nhập
  if (isAuthLoading) {
    return (
      <div className="admin-auth-loading">
        {branding.logoUrl && !logoError ? (
          <img
            src={resolveMediaUrl(branding.logoUrl)}
            alt={branding.shortName}
            style={{
              width: 48,
              height: 48,
              objectFit: 'contain',
              borderRadius: 8,
              marginBottom: 8
            }}
            onError={() => setLogoError(true)}
          />
        ) : (
          <div
            style={{
              width: 46,
              height: 46,
              borderRadius: 10,
              background: 'linear-gradient(135deg, var(--primary) 0%, #5a1a0c 100%)',
              border: '1px solid var(--accent-gold)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: 8,
              boxShadow: '0 4px 12px rgba(140, 45, 25, 0.35)'
            }}
          >
            <span
              style={{
                fontFamily: 'serif',
                fontWeight: 800,
                fontSize: 16,
                color: '#FFF8F0',
                letterSpacing: '0.05em'
              }}
            >
              {branding.emblemText || 'BT'}
            </span>
          </div>
        )}
        <Loader2 size={24} className="spin" style={{ color: 'var(--primary)', marginBottom: 4 }} />
        <div className="auth-loading-title">{branding.museumName?.toUpperCase() || 'HỆ THỐNG TOUR 360 BẢO TÀNG'}</div>
        <p className="auth-loading-text">Đang xác thực bảo mật hệ thống quản trị...</p>
      </div>
    );
  }

  // Chặn người dùng chưa đăng nhập hoặc không có quyền Admin
  const isUserAdmin = Boolean(
    user && (
      user.role === 'admin' ||
      user.role === 'role-superadmin' ||
      (user as any).roleId === 'role-superadmin' ||
      user.permissions?.includes('*') ||
      user.role?.toLowerCase().includes('admin') ||
      user.role?.toLowerCase().includes('quản trị')
    )
  );

  if (!isUserAdmin) {
    return (
      <AdminLoginPage
        onBackToHome={() => {
          setIsAdminRoute(false);
          try {
            window.history.replaceState({}, '', '/');
          } catch { }
        }}
      />
    );
  }

  return (
    <div className={`admin-app ${isSidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      {/* Mobile Backdrop Overlay */}
      {isMobileSidebarOpen && (
        <div
          className="sidebar-overlay"
          onClick={() => setIsMobileSidebarOpen(false)}
        />
      )}

      <Sidebar
        currentTab={currentTab}
        isOpen={isMobileSidebarOpen}
        onClose={() => setIsMobileSidebarOpen(false)}
        onToggle={handleToggleSidebar}
        supportUnreadCount={adminSupportUnread}
        homepageSection={homepageSection}
        onHomepageSectionChange={setHomepageSection}
        onTabChange={(tab, sectionId) => {
          setCurrentTab(tab);
          if (sectionId) {
            setHomepageSection(sectionId);
          }
          if (tab !== 'studio') {
            setActiveRoom(null);
            try {
              window.history.replaceState({}, '', window.location.pathname);
            } catch {
              // Ignored
            }
          }
        }}
        roomCount={rooms.length}
      />

      <div className="admin-main">
        <Header
          currentTab={currentTab}
          activeRoom={activeRoom}
          onBackToRooms={handleBackToRooms}
          onToggleSidebar={handleToggleSidebar}
        />

        {loading ? (
          <div
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 14,
              padding: 32,
              color: 'var(--text-muted)'
            }}
          >
            <Loader2 size={32} className="spin" style={{ color: 'var(--primary)' }} />
            <div style={{ fontSize: 14, fontWeight: 500, color: 'var(--text-main)' }}>
              Đang tải dữ liệu không gian bảo tàng...
            </div>
            {isLagging && (
              <div style={{ textAlign: 'center', maxWidth: 360, marginTop: 4 }}>
                <p style={{ fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 12 }}>
                  Kết nối máy chủ đang mất nhiều thời gian hơn dự kiến do đường truyền mạng.
                </p>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={fetchRooms}
                >
                  Tải lại dữ liệu
                </button>
              </div>
            )}
          </div>
        ) : error ? (
          <div
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '40px 24px',
              textAlign: 'center'
            }}
          >
            <div
              style={{
                maxWidth: 520,
                width: '100%',
                background: 'var(--bg-card)',
                border: '1px solid var(--border-color)',
                borderRadius: 16,
                padding: '36px 28px',
                boxShadow: '0 16px 40px rgba(0, 0, 0, 0.4)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center'
              }}
            >
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '4px 12px',
                  borderRadius: 9999,
                  background: 'rgba(217, 119, 6, 0.12)',
                  border: '1px solid rgba(217, 119, 6, 0.3)',
                  color: '#FBBF24',
                  fontSize: 12,
                  fontWeight: 600,
                  marginBottom: 20
                }}
              >
                <span
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: '50%',
                    background: '#FBBF24',
                    display: 'inline-block'
                  }}
                />
                {t('app.maintenanceBadge', 'MÁY CHỦ ĐANG KHỞI ĐỘNG LẠI HOẶC BẢO TRÌ')}
              </div>

              <div
                style={{
                  width: 64,
                  height: 64,
                  borderRadius: 16,
                  background: 'rgba(140, 45, 25, 0.15)',
                  border: '1px solid rgba(140, 45, 25, 0.3)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'var(--primary)',
                  marginBottom: 16
                }}
              >
                <Landmark size={32} />
              </div>

              <h2
                style={{
                  fontSize: 19,
                  fontWeight: 700,
                  color: 'var(--text-main)',
                  marginBottom: 10
                }}
              >
                {t('app.maintenanceTitle', 'Hệ Thống Đang Nâng Cấp & Khởi Động Lại')}
              </h2>

              <p
                style={{
                  fontSize: 13.5,
                  color: 'var(--text-muted)',
                  lineHeight: 1.6,
                  marginBottom: 24,
                  maxWidth: 420
                }}
              >
                {t('app.maintenanceDesc', 'Máy chủ vừa được triển khai mã nguồn mới hoặc đang khởi động lại dịch vụ. Trang sẽ tự động đồng bộ và nạp lại dữ liệu ngay khi hệ thống trực tuyến.')}
              </p>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 13,
                  color: '#FBBF24',
                  marginBottom: 20
                }}
              >
                <Loader2 size={16} className="spin" />
                <span>{t('app.pollingServer', 'Đang tự động thăm dò tín hiệu máy chủ (mỗi 3s)...')}</span>
              </div>

              <button
                type="button"
                className="btn btn-primary"
                onClick={fetchRooms}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '10px 24px',
                  fontWeight: 600
                }}
              >
                <RefreshCw size={16} />
                {t('app.reconnectNow', 'Thử kết nối lại ngay')}
              </button>
            </div>
          </div>
        ) : (
          <Suspense
            fallback={
              <div
                style={{
                  flex: 1,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 12,
                  padding: 32,
                  color: 'var(--text-muted)'
                }}
              >
                <Loader2 size={28} className="spin" style={{ color: 'var(--accent-gold, var(--primary))' }} />
                <span style={{ fontSize: 13.5, color: 'var(--text-muted)' }}>Đang tải giao diện...</span>
              </div>
            }
          >
            {currentTab === 'studio' && activeRoom ? (
          <AdminPanoramaStudio
            currentRoom={activeRoom}
            allRooms={rooms}
            onBack={handleBackToRooms}
            onRoomUpdated={handleRoomUpdated}
            onNavigateRoom={handleNavigateRoom}
          />
        ) : currentTab === 'poc_stitching' ? (
          <PocStitchingPage />
        ) : currentTab === 'rooms' ? (
          <AdminRoomsPage
            rooms={rooms}
            onOpenStudio={handleOpenStudio}
            onRoomCreated={handleRoomCreated}
            onRoomUpdated={handleRoomUpdated}
            onDeleteRoom={handleDeleteRoom}
            onNavigateTab={(tab) => setCurrentTab(tab as any)}
          />
        ) : currentTab === 'artifacts' ? (
          <AdminArtifactsPage />
        ) : currentTab === 'showcase' ? (
          <AdminShowcasePage onNavigateTab={(tab) => setCurrentTab(tab as any)} />
        ) : currentTab === 'homepage_cms' ? (
          <AdminHomepageCMSPage
            activeSection={homepageSection}
            onSectionChange={setHomepageSection}
            onNavigateTab={(tab) => setCurrentTab(tab as any)}
          />
        ) : currentTab === 'guide' ? (
          <AdminGuideCMSPage />
        ) : currentTab === 'languages' ? (
          <AdminLanguagePage />
        ) : currentTab === 'users' ? (
          <AdminUsersPage />
        ) : currentTab === 'tickets' ? (
          <AdminTicketsPage />
        ) : currentTab === 'support_chat' ? (
          <AdminSupportChatPage onUnreadTotalChange={setAdminSupportUnread} />
        ) : currentTab === 'analytics' ? (
          <AdminAnalyticsPage />
        ) : currentTab === 'settings' ? (
          <AdminSettingsPage />
        ) : currentTab === 'logs' ? (
          <AdminLogsPage />
        ) : (
          <div className="admin-content">
            <div className="panel" style={{ padding: 40, textAlign: 'center' }}>
              <h3 style={{ fontSize: 16, fontWeight: 600, marginBottom: 8, color: 'var(--primary)' }}>
                {t('app.fallbackTitle', 'Tính năng đang được cập nhật')}
              </h3>
              <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                {t('app.fallbackDesc', 'Chức năng này đang liên kết trực tiếp với dữ liệu Tour 360 hiện hành của Bảo tàng.')}
              </p>
              <button
                className="btn btn-primary"
                onClick={() => setCurrentTab('rooms')}
                style={{ marginTop: 16 }}
              >
                {t('app.backToRooms', 'Trở về Quản lý Tour 360')}
              </button>
            </div>
          </div>
        )}
          </Suspense>
        )}
      </div>
    </div>
  );
};

const GlobalLoadingFallback: React.FC = () => (
  <div
    style={{
      minHeight: '100vh',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 14,
      background: '#12100E',
      color: '#E5DFD5'
    }}
  >
    <Loader2 size={34} className="spin" style={{ color: '#D4A86A' }} />
    <span style={{ fontSize: 13.5, color: '#B8AFA4', letterSpacing: '0.02em' }}>
      Đang tải không gian Bảo tàng...
    </span>
  </div>
);

export const App: React.FC = () => {
  return (
    <ThemeProvider>
      <ClientTranslationProvider>
        <ToastProvider>
          <SystemBrandingProvider>
            <MaintenanceProvider>
              <AuthProvider>
                <Suspense fallback={<GlobalLoadingFallback />}>
                  <AppContent />
                </Suspense>
              </AuthProvider>
            </MaintenanceProvider>
          </SystemBrandingProvider>
        </ToastProvider>
      </ClientTranslationProvider>
    </ThemeProvider>
  );
};

export default App;

