import React, { createContext, useContext, useState, useEffect } from 'react';
import { AuthUser, SendOtpResponse } from '../types';
import { api } from '../services/api';

interface AuthContextType {
  user: AuthUser | null;
  token: string | null;
  isLoading: boolean;
  sendOtp: (email: string) => Promise<SendOtpResponse>;
  loginWithOtp: (email: string, otp: string) => Promise<void>;
  loginWithCredentials: (usernameOrEmail: string, password: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const TOKEN_KEY = 'museum_admin_token';
const USER_KEY = 'museum_admin_user';

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [token, setToken] = useState<string | null>(() => {
    return typeof window !== 'undefined' ? localStorage.getItem(TOKEN_KEY) : null;
  });
  const [user, setUser] = useState<AuthUser | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const savedUser = localStorage.getItem(USER_KEY);
      return savedUser ? JSON.parse(savedUser) : null;
    } catch {
      return null;
    }
  });
  const [isLoading, setIsLoading] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const savedToken = localStorage.getItem(TOKEN_KEY);
    return Boolean(savedToken);
  });

  // Xác minh phiên đăng nhập khi tải ứng dụng
  useEffect(() => {
    const verifySession = async () => {
      const savedToken = localStorage.getItem(TOKEN_KEY);
      if (!savedToken) {
        setIsLoading(false);
        return;
      }

      try {
        const currentUser = await api.getMe();
        if (currentUser) {
          setUser(currentUser);
          setToken(savedToken);
          localStorage.setItem(USER_KEY, JSON.stringify(currentUser));
          if (typeof document !== 'undefined' && (currentUser.role === 'admin' || currentUser.role?.includes('admin') || currentUser.permissions?.includes('*'))) {
            document.cookie = 'museum_admin_bypass=1; path=/; max-age=604800; SameSite=Lax';
          }
        } else {
          localStorage.removeItem(TOKEN_KEY);
          localStorage.removeItem(USER_KEY);
          if (typeof document !== 'undefined') {
            document.cookie = 'museum_admin_bypass=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
          }
          setUser(null);
          setToken(null);
        }
      } catch (err: any) {
        // Chỉ xóa token nếu máy chủ xác nhận lỗi 401 (hết hạn) hoặc 403 (không có quyền)
        if (err?.status === 401 || err?.status === 403) {
          console.warn('[AuthContext] Phiên đăng nhập hết hạn:', err);
          localStorage.removeItem(TOKEN_KEY);
          localStorage.removeItem(USER_KEY);
          if (typeof document !== 'undefined') {
            document.cookie = 'museum_admin_bypass=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
          }
          setUser(null);
          setToken(null);
        } else {
          console.warn('[AuthContext] Máy chủ đang bảo trì hoặc khởi động lại, bảo lưu phiên đăng nhập:', err);
          setToken(savedToken);
        }
      } finally {
        setIsLoading(false);
      }
    };

    verifySession();
  }, []);

  // Lắng nghe sự kiện Silent Token Refresh từ API Interceptor
  useEffect(() => {
    const handleTokenRefreshed = (e: any) => {
      if (e.detail?.token) {
        setToken(e.detail.token);
      }
      if (e.detail?.user) {
        setUser(e.detail.user);
      }
    };

    const handleAuthExpired = () => {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
      setUser(null);
      setToken(null);
    };

    window.addEventListener('museum:token_refreshed', handleTokenRefreshed);
    window.addEventListener('museum:auth_expired', handleAuthExpired);

    return () => {
      window.removeEventListener('museum:token_refreshed', handleTokenRefreshed);
      window.removeEventListener('museum:auth_expired', handleAuthExpired);
    };
  }, []);

  // 1. Gửi mã OTP qua email (có cooldown chống spam 60s)
  const sendOtp = async (email: string): Promise<SendOtpResponse> => {
    return await api.sendOtp(email);
  };

  // 2. Đăng nhập bằng OTP
  const loginWithOtp = async (email: string, otp: string) => {
    const res = await api.verifyOtp(email, otp);
    if (!res.user) {
      throw new Error('Không thể xác thực thông tin tài khoản');
    }
    localStorage.setItem(TOKEN_KEY, res.token);
    localStorage.setItem(USER_KEY, JSON.stringify(res.user));
    if (typeof document !== 'undefined' && (res.user.role === 'admin' || res.user.permissions?.includes('*'))) {
      document.cookie = 'museum_admin_bypass=1; path=/; max-age=604800; SameSite=Lax';
    }
    setToken(res.token);
    setUser(res.user);
  };

  // 3. Đăng nhập bằng Tài khoản / Mật khẩu (Dành cho Admin bảo mật)
  const loginWithCredentials = async (usernameOrEmail: string, password: string) => {
    const res = await api.loginCredentials(usernameOrEmail, password);
    if (!res.user || res.user.role !== 'admin') {
      throw new Error('Tài khoản của bạn không có quyền Quản trị viên (Admin) để truy cập trang này');
    }
    localStorage.setItem(TOKEN_KEY, res.token);
    localStorage.setItem(USER_KEY, JSON.stringify(res.user));
    if (typeof document !== 'undefined') {
      document.cookie = 'museum_admin_bypass=1; path=/; max-age=604800; SameSite=Lax';
    }
    setToken(res.token);
    setUser(res.user);
  };

  // 4. Đăng xuất an toàn và thu hồi phiên làm việc trên Redis
  const logout = async () => {
    try {
      await api.logout();
    } catch {
      // Bỏ qua lỗi mạng khi đăng xuất
    } finally {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
      localStorage.removeItem('client_profile_cache');
      try {
        sessionStorage.clear();
      } catch { }
      if (typeof document !== 'undefined') {
        document.cookie = 'museum_admin_bypass=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
      }
      setUser(null);
      setToken(null);
    }
  };

  const [sessionNotice, setSessionNotice] = useState<{ message: string; type: 'error' | 'info' } | null>(null);

  // Lắng nghe sự kiện SSE cập nhật tài khoản theo thời gian thực (khóa tài khoản hoặc đổi quyền không cần refresh)
  useEffect(() => {
    const handleUserUpdated = async (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (!detail || !user) return;

      const isSameUser =
        detail.userId === user.id ||
        (detail.pgId && detail.pgId === user.id) ||
        (detail.email && user.email && detail.email.toLowerCase() === user.email.toLowerCase());

      if (!isSameUser) return;

      if (user.role !== 'admin' && (detail.isActive === false || detail.action === 'delete')) {
        const msg =
          detail.action === 'delete'
            ? 'Tài khoản của bạn đã bị quản trị viên xóa khỏi hệ thống. Phiên đăng nhập đã kết thúc.'
            : 'Tài khoản của bạn đã bị quản trị viên tạm khóa. Hệ thống đã tự động đăng xuất.';
        setSessionNotice({ message: msg, type: 'error' });
        window.setTimeout(() => setSessionNotice(null), 6000);

        localStorage.removeItem(TOKEN_KEY);
        localStorage.removeItem(USER_KEY);
        localStorage.removeItem('client_profile_cache');
        if (typeof document !== 'undefined') {
          document.cookie = 'museum_admin_bypass=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
        }
        setUser(null);
        setToken(null);
        return;
      }

      if (detail.role && detail.role !== user.role) {
        try {
          const freshUser = await api.getMe();
          if (freshUser) {
            setUser(freshUser);
            localStorage.setItem(USER_KEY, JSON.stringify(freshUser));
            if (typeof document !== 'undefined') {
              if (freshUser.role === 'admin' || freshUser.role?.includes('admin') || freshUser.permissions?.includes('*')) {
                document.cookie = 'museum_admin_bypass=1; path=/; max-age=604800; SameSite=Lax';
              } else {
                document.cookie = 'museum_admin_bypass=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
              }
            }
            setSessionNotice({ message: 'Quyền tài khoản của bạn vừa được quản trị viên cập nhật.', type: 'info' });
            window.setTimeout(() => setSessionNotice(null), 4500);
          }
        } catch {}
      }
    };

    window.addEventListener('museum:users_updated', handleUserUpdated);
    return () => window.removeEventListener('museum:users_updated', handleUserUpdated);
  }, [user]);

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isLoading,
        sendOtp,
        loginWithOtp,
        loginWithCredentials,
        logout
      }}
    >
      {children}
      {sessionNotice && (
        <div
          role="alert"
          style={{
            position: 'fixed',
            top: 20,
            right: 20,
            zIndex: 99999,
            maxWidth: 420,
            padding: '12px 16px',
            borderRadius: 10,
            background: '#18181B',
            border: sessionNotice.type === 'error' ? '1px solid rgba(217, 83, 79, 0.55)' : '1px solid rgba(76, 175, 80, 0.55)',
            boxShadow: '0 12px 32px rgba(0, 0, 0, 0.45)',
            color: '#F8FAFC',
            fontSize: 13.5,
            lineHeight: 1.45,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12
          }}
        >
          <span style={{ color: sessionNotice.type === 'error' ? '#D9534F' : '#4CAF50', fontWeight: 600 }}>
            {sessionNotice.message}
          </span>
          <button
            type="button"
            onClick={() => setSessionNotice(null)}
            style={{
              background: 'none',
              border: 'none',
              color: '#94A3B8',
              cursor: 'pointer',
              fontSize: 16,
              lineHeight: 1,
              padding: 2
            }}
            aria-label="Đóng thông báo"
          >
            ×
          </button>
        </div>
      )}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
