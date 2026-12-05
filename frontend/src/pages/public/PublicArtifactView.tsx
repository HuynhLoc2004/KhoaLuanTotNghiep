import React, { useState, useEffect } from 'react';
import {
  Compass,
  Volume2,
  VolumeX,
  Play,
  Pause,
  RotateCw,
  Share2,
  QrCode,
  ArrowLeft,
  Calendar,
  MapPin,
  Tag,
  Info,
  Layers,
  ChevronRight,
  ChevronLeft,
  X,
  Check,
  RefreshCw,
  Loader2
} from 'lucide-react';
import { api, API_ROOT, resolveMediaUrl } from '../../services/api';
import { Artifact, LanguageItem } from '../../types';
import { Turntable360Viewer } from '../../components/Turntable360Viewer';
import { useSystemBranding } from '../../context/SystemBrandingContext';
import { useClientTranslation } from '../../context/ClientTranslationContext';
import { ARTIFACT_PRESET_TRANSLATIONS, BUILTIN_DICTIONARIES } from '../../locales/dictionaries';
import '../../styles/artifacts.css';

interface PublicArtifactViewProps {
  artifactId?: string;
  onBackToTour?: () => void;
}

export const PublicArtifactView: React.FC<PublicArtifactViewProps> = ({
  artifactId: propArtifactId,
  onBackToTour
}) => {
  const { branding } = useSystemBranding();
  const { currentLang, changeLanguage, t, activeLanguages } = useClientTranslation();
  const [logoError, setLogoError] = useState(false);

  useEffect(() => {
    setLogoError(false);
  }, [branding.logoUrl]);
  const [artifact, setArtifact] = useState<Artifact | null>(null);
  const [systemLanguages, setSystemLanguages] = useState<LanguageItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryTrigger, setRetryTrigger] = useState(0);


  // Audio player state & Multi-voice selection
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [audioCurrentTime, setAudioCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const [isAudioMuted, setIsAudioMuted] = useState(false);
  const [audioRef, setAudioRef] = useState<HTMLAudioElement | null>(null);
  const [selectedVoiceLang, setSelectedVoiceLang] = useState<string>('auto');

  // Gallery lightbox
  const [lightboxList, setLightboxList] = useState<Array<{ url: string; label?: string }>>([]);
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [isLightboxOpen, setIsLightboxOpen] = useState(false);

  // QR Modal
  const [isQRModalOpen, setIsQRModalOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  // Danh sách ảnh lưu trữ tư liệu gốc (ưu tiên ảnh gốc tải lên, loại bỏ ảnh đã tách nền)
  const displayArchiveImages = React.useMemo(() => {
    if (!artifact) return [];
    const list: string[] = [];
    const orig = artifact.originalPhotoUrl || (artifact.images && artifact.images.find((img) => img && !img.includes('isolated_')));
    if (orig) {
      list.push(orig);
    } else if (artifact.images && artifact.images.length > 0) {
      list.push(artifact.images[0]);
    }
    if (Array.isArray(artifact.images)) {
      artifact.images.forEach((img) => {
        if (img && !list.includes(img) && !img.includes('isolated_')) {
          list.push(img);
        }
      });
    }
    return list;
  }, [artifact]);

  // Lắng nghe bàn phím ESC, ArrowLeft, ArrowRight để điều hướng ảnh trong lightbox
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isLightboxOpen) return;
      if (e.key === 'Escape') {
        setIsLightboxOpen(false);
      } else if (e.key === 'ArrowLeft') {
        setActiveImageIndex((prev) => (prev > 0 ? prev - 1 : (lightboxList.length > 0 ? lightboxList.length - 1 : 0)));
      } else if (e.key === 'ArrowRight') {
        setActiveImageIndex((prev) => (prev < lightboxList.length - 1 ? prev + 1 : 0));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isLightboxOpen, lightboxList.length]);

  // Determine artifact ID from props or URL
  const targetId = React.useMemo(() => {
    if (propArtifactId) return propArtifactId;
    try {
      const searchParams = new URLSearchParams(window.location.search);
      const qArtifact = searchParams.get('artifact') || searchParams.get('id') || searchParams.get('code');
      if (qArtifact) return qArtifact;

      const path = window.location.pathname;
      if (path.startsWith('/artifact/')) {
        const segments = path.split('/artifact/');
        if (segments[1]) return segments[1].split('/')[0];
      }
    } catch { }
    return null;
  }, [propArtifactId]);

  useEffect(() => {
    if (!targetId) {
      setError('Không tìm thấy mã hiện vật trong đường dẫn');
      setLoading(false);
      return;
    }

    const loadData = async () => {
      try {
        setLoading(true);
        setError(null);

        let data: Artifact | null = null;
        try {
          data = await api.getArtifact(targetId);
        } catch (singleErr: any) {
          console.warn('[PublicArtifactView] Direct getArtifact failed, attempting list fallback lookup:', singleErr);
          try {
            const allArtifacts = await api.getArtifacts();
            const cleanTarget = targetId.trim().toLowerCase();
            const found = allArtifacts.find((item: any) =>
              (item.id && String(item.id).toLowerCase() === cleanTarget) ||
              (item._id && String(item._id).toLowerCase() === cleanTarget) ||
              (item.code && String(item.code).toLowerCase() === cleanTarget)
            );
            if (found) {
              data = found;
            } else {
              throw singleErr;
            }
          } catch {
            throw singleErr;
          }
        }

        const langs = await api.getLanguages().catch(() => [] as LanguageItem[]);
        setArtifact(data);
        if (langs && langs.length > 0) {
          setSystemLanguages(langs.filter((l) => l.isActive));
        }
      } catch (err: any) {
        const raw = err.message || '';
        if (raw.includes('<!DOCTYPE') || raw.includes('JSON') || raw.includes('Unexpected token')) {
          setError('Hệ thống máy chủ đang khởi động hoặc cập nhật. Vui lòng bấm "Thử tải lại".');
        } else {
          setError(raw || 'Không thể tải dữ liệu hiện vật');
        }
      } finally {
        setLoading(false);
      }
    };

    loadData();
  }, [targetId, retryTrigger]);

  // Danh sách ngôn ngữ hiển thị: hợp nhất giữa API và context
  const displayLanguages = React.useMemo(() => {
    if (systemLanguages.length > 0) return systemLanguages;
    if (activeLanguages.length > 0) return activeLanguages;
    return [
      { code: 'vi', name: 'Tiếng Việt', nativeName: 'Tiếng Việt', flagIcon: '🇻🇳', isDefault: true, isActive: true, order: 1 },
      { code: 'en', name: 'English', nativeName: 'English', flagIcon: '🇬🇧', isDefault: false, isActive: true, order: 2 },
      { code: 'fr', name: 'French', nativeName: 'Français', flagIcon: '🇫🇷', isDefault: false, isActive: true, order: 3 },
      { code: 'zh', name: 'Chinese', nativeName: '中文', flagIcon: '🇨🇳', isDefault: false, isActive: true, order: 4 }
    ];
  }, [systemLanguages, activeLanguages]);

  // Ngôn ngữ hiển thị riêng cho hiện vật này (mặc định theo ngôn ngữ site nếu hiện vật có hỗ trợ, không thì 'vi')
  const [artifactLang, setArtifactLang] = useState<string>(() => {
    return currentLang === 'en' ? 'en' : 'vi';
  });

  // Chuẩn hóa và bóc tách an toàn translations (hỗ trợ cả JSON string và Object từ CSDL)
  const safeTranslations = React.useMemo<Record<string, any>>(() => {
    if (!artifact?.translations) return {};
    if (typeof artifact.translations === 'string') {
      try {
        const p = JSON.parse(artifact.translations);
        if (p && typeof p === 'object' && !Array.isArray(p)) return p;
      } catch { }
      return {};
    }
    if (typeof artifact.translations === 'object' && !Array.isArray(artifact.translations)) {
      return artifact.translations;
    }
    return {};
  }, [artifact]);

  // Danh sách các ngôn ngữ mà hiện vật này THỰC SỰ HỖ TRỢ (được admin dịch nội dung hoặc có bản thu âm trong DB/Preset)
  const artifactSupportedLanguages = React.useMemo(() => {
    if (!artifact) return [];
    return displayLanguages.filter((lang) => {
      // 1. Tiếng Việt là ngôn ngữ gốc luôn luôn được hỗ trợ
      if (lang.code === 'vi') return true;

      // 2. Các ngôn ngữ khác: Hỗ trợ nếu có bản dịch (text hoặc voice) trong DB hoặc tiếng Anh trong Preset
      const trans = safeTranslations[lang.code];
      const hasDbData = Boolean(
        trans &&
        ((trans.name && trans.name.trim()) ||
          (trans.description && trans.description.trim()) ||
          (trans.narrationScript && trans.narrationScript.trim()) ||
          (trans.audioNarrationUrl && trans.audioNarrationUrl.trim()))
      );

      const code = artifact.code || '';
      // Chỉ tự nhận preset cho tiếng Anh (en). Tuyệt đối không tự động kích hoạt FR/ZH nếu hiện vật chưa có DB
      const hasPreset = Boolean(lang.code === 'en' && code && ARTIFACT_PRESET_TRANSLATIONS[code]?.en);

      return hasDbData || hasPreset;
    });
  }, [artifact, displayLanguages, safeTranslations]);

  // Cờ nhận biết người dùng có muốn tự động phát tiếp voice khi chuyển ngôn ngữ không
  const shouldAutoPlayRef = React.useRef<boolean>(false);

  // Khởi tạo ngôn ngữ khi mở hiện vật:
  // CHỈ chạy MỘT LẦN khi hiện vật lần đầu được nạp (hoặc khi đổi artifactId)
  // Tuyệt đối KHÔNG chạy lại khi người dùng chủ động bấm chọn ngôn ngữ khác!
  const lastLoadedArtifactIdRef = React.useRef<string | null>(null);

  useEffect(() => {
    if (!artifact) return;
    const currentId = String(artifact.id || (artifact as any)._id || artifact.code || '');
    if (lastLoadedArtifactIdRef.current !== currentId) {
      lastLoadedArtifactIdRef.current = currentId;
      // Khởi tạo theo ngôn ngữ website nếu hiện vật đó có hỗ trợ, không thì mặc định tiếng Việt
      const initialLang = artifactSupportedLanguages.some((l) => l.code === currentLang) ? currentLang : 'vi';
      setArtifactLang(initialLang);
      setSelectedVoiceLang(initialLang);
    }
  }, [artifact, currentLang, artifactSupportedLanguages]);

  // Hàm dịch chuyên biệt cho toàn bộ giao diện hiện vật: dịch 100% theo artifactLang
  const artifactT = React.useCallback(
    (key: string, fallback?: string): string => {
      if (artifactLang === 'vi') {
        const viDict = BUILTIN_DICTIONARIES.vi;
        return viDict?.[key] || fallback || key;
      }
      const targetDict = BUILTIN_DICTIONARIES[artifactLang] || BUILTIN_DICTIONARIES.en;
      return targetDict?.[key] || fallback || key;
    },
    [artifactLang]
  );

  // Chọn ngôn ngữ hiển thị RIÊNG CHO HIỆN VẬT NÀY (Tuyệt đối KHÔNG thay đổi ngôn ngữ toàn website)
  const handleSelectArtifactLanguage = React.useCallback(
    (langCode: string) => {
      // Nếu đang nghe thì khi đổi ngôn ngữ, ghi nhớ để tự động phát ngay giọng đọc của ngôn ngữ mới
      const wasPlaying = isPlayingAudio;
      shouldAutoPlayRef.current = wasPlaying;

      if (audioRef) {
        audioRef.pause();
        audioRef.currentTime = 0;
      }
      setIsPlayingAudio(false);
      setAudioCurrentTime(0);
      setArtifactLang(langCode);
      setSelectedVoiceLang(langCode);
    },
    [audioRef, isPlayingAudio]
  );

  // Bản dịch hiện tại của hiện vật theo artifactLang (từ DB hoặc Preset)
  const activeTranslation = React.useMemo(() => {
    if (!artifact || artifactLang === 'vi') return null;
    const fromSafe = safeTranslations[artifactLang];
    if (fromSafe && (fromSafe.name || fromSafe.description || fromSafe.narrationScript)) {
      return fromSafe;
    }
    const code = artifact.code || '';
    if (code && ARTIFACT_PRESET_TRANSLATIONS[code]?.[artifactLang]) {
      return ARTIFACT_PRESET_TRANSLATIONS[code][artifactLang];
    }
    return null;
  }, [artifact, artifactLang, safeTranslations]);

  const displayName =
    artifactLang === 'vi'
      ? (safeTranslations?.vi?.name || artifact?.name || '')
      : (activeTranslation?.name || (artifact?.name ? artifactT(artifact.name, artifact.name) : '') || artifact?.name || '');

  const displayPeriod =
    artifactLang === 'vi'
      ? (safeTranslations?.vi?.period || artifact?.period || '')
      : (activeTranslation?.period || (artifact?.period ? artifactT(artifact.period, artifact.period) : '') || artifact?.period || '');

  const displayDescription =
    artifactLang === 'vi'
      ? (safeTranslations?.vi?.narrationScript || safeTranslations?.vi?.description || artifact?.description || '')
      : ((activeTranslation as any)?.narrationScript || activeTranslation?.description || (artifact?.description ? artifactT(artifact.description, artifact.description) : '') || artifact?.description || '');

  // Định nghĩa cấu trúc lựa chọn giọng đọc Voice AI
  interface VoiceOption {
    code: string;
    label: string;
    flag: string;
    url: string;
  }

  // Tổng hợp tất cả các bản thu âm Voice AI hiện vật thực sự có sẵn (chỉ hiển thị ngôn ngữ đang bật trong Admin)
  const availableVoices = React.useMemo<VoiceOption[]>(() => {
    if (!artifact) return [];
    const list: VoiceOption[] = [];
    const seenCodes = new Set<string>();
    const activeCodes = new Set(displayLanguages.map((l) => l.code.toLowerCase()));
    const isLangAllowed = (code: string) => activeCodes.size === 0 || activeCodes.has(code.toLowerCase());

    // 1. Kiểm tra audio tiếng Việt
    let viRaw = safeTranslations.vi?.audioNarrationUrl || '';
    if (!viRaw && artifact.audioNarrationUrl) {
      const lower = artifact.audioNarrationUrl.toLowerCase();
      if (!lower.includes('_en_') && !lower.includes('_fr_') && !lower.includes('_zh_') && !lower.includes('_ja_')) {
        viRaw = artifact.audioNarrationUrl;
      }
    }
    if (isLangAllowed('vi') && viRaw && typeof viRaw === 'string' && viRaw.trim()) {
      const u = viRaw.trim();
      list.push({
        code: 'vi',
        label: 'Tiếng Việt',
        flag: '🇻🇳',
        url: u.startsWith('http') ? u : `${API_ROOT}${u.startsWith('/') ? '' : '/'}${u}`
      });
      seenCodes.add('vi');
    }

    // 2. Kiểm tra audio tiếng Anh
    let enRaw = safeTranslations.en?.audioNarrationUrl || '';
    if (!enRaw && artifact.audioNarrationUrl && artifact.audioNarrationUrl.toLowerCase().includes('_en_')) {
      enRaw = artifact.audioNarrationUrl;
    }
    if (isLangAllowed('en') && enRaw && typeof enRaw === 'string' && enRaw.trim()) {
      const u = enRaw.trim();
      list.push({
        code: 'en',
        label: 'English',
        flag: '🇬🇧',
        url: u.startsWith('http') ? u : `${API_ROOT}${u.startsWith('/') ? '' : '/'}${u}`
      });
      seenCodes.add('en');
    }

    // 3. Kiểm tra các ngôn ngữ khác trong safeTranslations (chỉ giữ lại ngôn ngữ đang bật)
    Object.entries(safeTranslations).forEach(([langCode, trans]: [string, any]) => {
      if (seenCodes.has(langCode) || !isLangAllowed(langCode)) return;
      if (
        trans &&
        trans.audioNarrationUrl &&
        typeof trans.audioNarrationUrl === 'string' &&
        trans.audioNarrationUrl.trim()
      ) {
        const u = trans.audioNarrationUrl.trim();
        const langMeta = displayLanguages.find((l) => l.code.toLowerCase() === langCode.toLowerCase());
        list.push({
          code: langCode,
          label: langMeta?.nativeName || langMeta?.name || langCode.toUpperCase(),
          flag: langMeta?.flagIcon || '🌐',
          url: u.startsWith('http') ? u : `${API_ROOT}${u.startsWith('/') ? '' : '/'}${u}`
        });
        seenCodes.add(langCode);
      }
    });

    return list;
  }, [artifact, safeTranslations, displayLanguages]);

  // Giọng đọc tương ứng với ngôn ngữ hiện vật đang xem
  const matchingArtifactVoice = React.useMemo(() => {
    return availableVoices.find((v) => v.code === artifactLang) || null;
  }, [availableVoices, artifactLang]);

  // Xác định giọng đọc đang được kích hoạt:
  // - Nếu người dùng bấm chọn một giọng đọc cụ thể trong Voice Player -> phát giọng đó
  // - Nếu ở chế độ 'auto': Ưu tiên giọng đọc khớp với ngôn ngữ hiện vật đang xem (artifactLang).
  //   Nếu ngôn ngữ đang xem chưa có voice riêng (ví dụ EN chưa tạo voice), vẫn hiển thị voice có sẵn (ví dụ tiếng Việt) với cờ rõ ràng để khách vẫn nghe được giới thiệu.
  const activeVoice = React.useMemo<VoiceOption | null>(() => {
    if (availableVoices.length === 0) return null;

    if (selectedVoiceLang !== 'auto') {
      const found = availableVoices.find((v) => v.code === selectedVoiceLang);
      if (found) return found;
    }

    return matchingArtifactVoice || availableVoices[0] || null;
  }, [availableVoices, selectedVoiceLang, matchingArtifactVoice]);

  const activeAudioUrl = activeVoice?.url || null;

  // Quản lý audio element khi activeAudioUrl thay đổi
  useEffect(() => {
    if (audioRef) {
      audioRef.pause();
    }
    setIsPlayingAudio(false);
    setAudioCurrentTime(0);

    if (!activeAudioUrl) {
      setAudioRef(null);
      setAudioDuration(0);
      shouldAutoPlayRef.current = false;
      return;
    }

    const audio = new Audio(activeAudioUrl);
    setAudioRef(audio);

    const tryAutoPlay = () => {
      if (shouldAutoPlayRef.current) {
        shouldAutoPlayRef.current = false;
        audio
          .play()
          .then(() => setIsPlayingAudio(true))
          .catch((err) => {
            console.warn('[PublicArtifactView] audio auto-play failed:', err);
            setIsPlayingAudio(false);
          });
      }
    };

    const onTimeUpdate = () => setAudioCurrentTime(audio.currentTime);
    const onLoadedMetadata = () => {
      setAudioDuration(audio.duration);
      tryAutoPlay();
    };
    const onCanPlay = () => {
      tryAutoPlay();
    };
    const onEnded = () => {
      setIsPlayingAudio(false);
      setAudioCurrentTime(0);
    };
    const onPlay = () => setIsPlayingAudio(true);
    const onPause = () => setIsPlayingAudio(false);

    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('canplay', onCanPlay);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);

    audio.load();

    return () => {
      audio.pause();
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('canplay', onCanPlay);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
    };
  }, [activeAudioUrl]);

  // Bật / tạm dừng phát âm thanh
  const toggleAudio = () => {
    if (!activeAudioUrl || !audioRef) return;

    if (isPlayingAudio) {
      audioRef.pause();
      setIsPlayingAudio(false);
      return;
    }

    audioRef
      .play()
      .then(() => setIsPlayingAudio(true))
      .catch((err) => {
        console.warn('[PublicArtifactView] audio play failed:', err);
        setIsPlayingAudio(false);
      });
  };

  // Chọn giọng đọc riêng mà KHÔNG đổi ngôn ngữ toàn trang web
  const handleSelectVoiceLang = React.useCallback(
    (voiceCode: string) => {
      const wasPlaying = isPlayingAudio;
      shouldAutoPlayRef.current = wasPlaying;

      if (audioRef) {
        audioRef.pause();
        audioRef.currentTime = 0;
      }
      setIsPlayingAudio(false);
      setAudioCurrentTime(0);
      setSelectedVoiceLang(voiceCode);
      setArtifactLang(voiceCode);
    },
    [audioRef, isPlayingAudio]
  );

  const handleAudioSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!audioRef) return;
    const time = Number(e.target.value);
    audioRef.currentTime = time;
    setAudioCurrentTime(time);
  };

  const toggleAudioMute = () => {
    if (!audioRef) return;
    audioRef.muted = !isAudioMuted;
    setIsAudioMuted(!isAudioMuted);
  };

  const formatTime = (secs: number) => {
    if (isNaN(secs) || secs < 0) return '0:00';
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  const handleCopyLink = () => {
    const text = window.location.href;
    let copied = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(text);
        copied = true;
      } else {
        const textArea = document.createElement('textarea');
        textArea.value = text;
        textArea.style.position = 'fixed';
        textArea.style.left = '-999999px';
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        copied = document.execCommand('copy');
        document.body.removeChild(textArea);
      }
    } catch {
      copied = false;
    }
    if (copied) {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    }
  };

  if (loading) {
    return (
      <div className="public-artifact-loading-screen">
        <div className="loading-emblem-wrap">
          {branding.logoUrl && !logoError ? (
            <img
              src={resolveMediaUrl(branding.logoUrl)}
              alt={branding.shortName || 'Museum'}
              className="loading-emblem-img"
              onError={() => setLogoError(true)}
            />
          ) : (
            <div className="loading-emblem-icon">
              <Layers size={36} />
            </div>
          )}
          <div className="loading-pulse-ring" />
        </div>

        <div className="loading-spinner-wrapper">
          <div className="loading-spinner-ring" />
          <div className="loading-spinner-core" />
        </div>

        <h3 className="loading-text">
          {t('artifact.loading', 'Đang tải không gian di sản 3D...')}
        </h3>

        <span className="loading-subtext">
          {branding.museumName || 'Bảo tàng Lịch sử TP. Hồ Chí Minh'}
        </span>

        <div className="loading-progress-track">
          <div className="loading-progress-bar" />
        </div>

        <p className="loading-hint">
          {t('artifact.loadingHint', 'Đang chuẩn bị mô hình số hóa đa chiều & hệ thống thuyết minh...')}
        </p>
      </div>
    );
  }

  if (error || !artifact) {
    return (
      <div className="public-artifact-error-screen">
        <div className="error-card">
          <div className="error-icon-wrap">
            <Info size={36} />
          </div>
          <h2 className="error-title">{t('artifact.notFound', 'Không tìm thấy cổ vật')}</h2>
          <p className="error-desc">
            {error || t('artifact.notFoundDesc', 'Hiện vật không tồn tại hoặc đã được chuyển vào kho lưu trữ bảo quản.')}
          </p>
          <div className="error-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setError(null);
                setRetryTrigger((prev) => prev + 1);
              }}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '10px 18px', borderRadius: '8px', cursor: 'pointer' }}
            >
              <RefreshCw size={16} />
              <span>{t('artifact.retry', 'Thử tải lại')}</span>
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={onBackToTour || (() => (window.location.href = '/'))}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '10px 18px', borderRadius: '8px', cursor: 'pointer' }}
            >
              <Compass size={16} />
              <span>{t('artifact.backToTour', 'Quay lại tham quan gian phòng')}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="public-artifact-viewport" data-no-auto-translate="true">
      {/* Top Navigation Bar */}
      <header className="public-artifact-header">
        <div className="header-left">
          <button
            className="back-btn"
            onClick={onBackToTour || (() => (window.location.href = '/'))}
            title={artifactT('artifact.backToRooms', 'Không gian trưng bày')}
          >
            <ArrowLeft size={18} />
            <span className="back-text">{artifactT('artifact.backToRooms', 'Không gian trưng bày')}</span>
          </button>
          <div className="divider-vertical" />
          <div className="brand-group">
            <span className="museum-name">{artifactT('nav.museumTitle', branding.museumName || 'BẢO TÀNG LỊCH SỬ TP. HỒ CHÍ MINH')}</span>
            <span className="artifact-code-badge" data-no-auto-translate="true">{artifact.code}</span>
          </div>
        </div>

        <div className="header-right">
          {/* Language Switcher (Chọn ngôn ngữ hiển thị riêng cho hiện vật này) */}
          <div className="lang-selector-group" data-no-auto-translate="true">
            {artifactSupportedLanguages.map((lang) => {
              const isCurrent = artifactLang === lang.code;

              return (
                <button
                  key={lang.code}
                  className={`lang-btn ${isCurrent ? 'active' : ''}`}
                  onClick={() => handleSelectArtifactLanguage(lang.code)}
                  title={`${lang.nativeName} (${lang.name})`}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                >
                  <span>{lang.flagIcon || lang.code.toUpperCase()}</span>
                  <span style={{ fontSize: '11px', fontWeight: 600 }}>{lang.code.toUpperCase()}</span>
                </button>
              );
            })}
          </div>

          <button
            className="action-icon-btn"
            onClick={() => setIsQRModalOpen(true)}
            title={artifactT('artifact.shareQr', 'Chia sẻ hoặc quét mã QR')}
          >
            <QrCode size={18} />
          </button>
          <button
            className="action-icon-btn"
            onClick={handleCopyLink}
            title={artifactT('artifact.copyLinkSuccess', 'Sao chép liên kết')}
          >
            {copiedLink ? <Check size={18} color="#10B981" /> : <Share2 size={18} />}
          </button>
        </div>
      </header>

      {/* Main Content Layout */}
      <main className="public-artifact-main">
        {/* Left Column: 3D Turntable / Visual Presentation */}
        <section className="artifact-visual-stage">
          {artifact.model3dUrl ? (
            <div className="turntable-360-wrapper">
              <Turntable360Viewer
                modelUrl={
                  artifact.model3dUrl.startsWith('http')
                    ? artifact.model3dUrl
                    : `${API_ROOT}${artifact.model3dUrl.startsWith('/') ? '' : '/'}${artifact.model3dUrl}`
                }
                imageUrl={
                  artifact.thumbnailUrl ||
                  artifact.images?.[0] ||
                  undefined
                }
                artifactName={displayName}
                artifactPeriod={displayPeriod || artifactT('nav.museumTitle', 'Bảo tàng Lịch sử TP.HCM')}
                autoRotateSpeed={0.8}
                audioNarrationUrl={undefined}
                translations={undefined}
                autoPlayAudio={false}
                height="100%"
              />
            </div>
          ) : (
            <div className="artifact-static-hero">
              <img
                src={
                  artifact.thumbnailUrl
                    ? (artifact.thumbnailUrl.startsWith('http')
                      ? artifact.thumbnailUrl
                      : `${API_ROOT}${artifact.thumbnailUrl}`)
                    : artifact.images?.[0]
                      ? (artifact.images[0].startsWith('http')
                        ? artifact.images[0]
                        : `${API_ROOT}${artifact.images[0]}`)
                      : '/placeholder.jpg'
                }
                alt={displayName}
                className="hero-image"
              />
              <div className="hero-gradient-overlay" />
              <div className="no-3d-notice">
                <Layers size={20} />
                <span>{artifactT('artifact.model3dCreating', 'Hiện vật đang được số hóa tạo lập mô hình 3D')}</span>
              </div>
            </div>
          )}
        </section>

        {/* Right Column: Information, Heritage Context & Audio Guide */}
        <aside className="artifact-info-sidebar">
          {/* Category & Status Badges */}
          <div className="meta-badge-row">
            <span className="category-pill">{artifactLang === 'vi' ? artifact.category : artifactT(artifact.category, artifact.category)}</span>
            {displayPeriod && (
              <span className="period-pill">
                <Calendar size={13} />
                {displayPeriod}
              </span>
            )}
            {artifact.origin && (
              <span className="origin-pill">
                <MapPin size={13} />
                {artifactLang === 'vi' ? artifact.origin : artifactT(artifact.origin, artifact.origin)}
              </span>
            )}
          </div>

          {/* Title & Name */}
          <h1 className="artifact-title">{displayName}</h1>

          {/* AI Voice Narration Guide Player: Chỉ hiển thị khi có bản thu âm voice được hỗ trợ */}
          {activeVoice && activeAudioUrl && (
            <div
              className={`voice-guide-player ${isPlayingAudio ? 'is-playing' : ''}`}
              data-no-auto-translate="true"
            >
              <div className="player-top">
                <div className="player-info" style={{ width: '100%' }}>
                  <div className={`guide-icon-pulse ${isPlayingAudio ? 'anim-pulse' : ''}`}>
                    <Volume2 size={20} />
                  </div>
                  <div className="guide-meta-texts" style={{ flex: 1 }}>
                    <div className="guide-title-row">
                      <span className="guide-label">{artifactT('artifact.narrationGuide', 'Giới thiệu hiện vật')}</span>
                      <span className="guide-badge-ai">Voice AI</span>
                    </div>

                    <div className="guide-lang-sub" style={{ marginTop: 2 }}>
                      <span
                        className="lang-status-dot"
                        style={{ backgroundColor: '#10B981' }}
                      />
                      <span>
                        {artifactT('artifact.voiceLanguage', 'Giọng đọc')}:{' '}
                        <strong className="lang-highlight">
                          {activeVoice.flag} {activeVoice.label}
                        </strong>
                        {activeVoice.code !== artifactLang && (
                          <span style={{ opacity: 0.8, fontSize: '0.78rem', marginLeft: 6 }}>
                            ({artifactT('artifact.fallbackVoiceNote', 'Bản thu mặc định')})
                          </span>
                        )}
                      </span>
                    </div>

                    {/* Bộ chọn giọng đọc độc lập nếu hiện vật có từ 2 bản thu âm trở lên */}
                    {availableVoices.length > 1 && (
                      <div
                        className="voice-picker-inline"
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                          marginTop: 8,
                          flexWrap: 'wrap'
                        }}
                      >
                        <span style={{ fontSize: '0.72rem', color: '#d4a86a', fontWeight: 600 }}>
                          {artifactT('artifact.chooseVoice', 'Chọn giọng đọc')}:
                        </span>
                        {availableVoices.map((v) => {
                          const isSelected = activeVoice?.code === v.code;
                          return (
                            <button
                              key={v.code}
                              type="button"
                              onClick={() => handleSelectVoiceLang(v.code)}
                              className={`voice-pill-btn ${isSelected ? 'active' : ''}`}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                                padding: '2px 8px',
                                borderRadius: '12px',
                                fontSize: '0.72rem',
                                fontWeight: isSelected ? 700 : 500,
                                cursor: 'pointer',
                                border: isSelected ? '1px solid #d4a86a' : '1px solid rgba(255, 255, 255, 0.18)',
                                background: isSelected ? 'rgba(212, 168, 106, 0.25)' : 'rgba(255, 255, 255, 0.06)',
                                color: isSelected ? '#f5d398' : 'rgba(255, 255, 255, 0.8)',
                                transition: 'all 0.15s ease'
                              }}
                              title={`Nghe giọng ${v.label}`}
                            >
                              <span>{v.flag}</span>
                              <span>{v.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  className={`mute-btn ${isAudioMuted ? 'muted' : ''}`}
                  onClick={toggleAudioMute}
                  title={isAudioMuted ? 'Bật âm thanh' : 'Tắt tiếng'}
                >
                  {isAudioMuted ? <VolumeX size={18} /> : <Volume2 size={18} />}
                </button>
              </div>

              {/* Progress Bar & Slider */}
              <div className="player-progress-row">
                <span className="player-time current">{formatTime(audioCurrentTime)}</span>
                <div className="slider-wrapper">
                  <input
                    type="range"
                    min="0"
                    max={audioDuration || 100}
                    step="0.1"
                    value={audioCurrentTime}
                    onChange={handleAudioSeek}
                    className="player-slider"
                  />
                </div>
                <span className="player-time total">{formatTime(audioDuration)}</span>
              </div>

              <div className="player-actions">
                <button
                  type="button"
                  className={`btn-play-pause ${isPlayingAudio ? 'playing' : ''}`}
                  onClick={toggleAudio}
                >
                  {isPlayingAudio ? (
                    <>
                      <Pause size={17} />
                      <span>{artifactT('artifact.pauseAudio', 'Tạm dừng nghe')}</span>
                    </>
                  ) : (
                    <>
                      <Play size={17} />
                      <span>{artifactT('artifact.playAudio', 'Nghe giới thiệu hiện vật')}</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Technical Specifications Matrix */}
          <div className="specifications-box">
            <h3 className="section-heading">
              <Tag size={15} />
              <span>{artifactT('artifact.specsTitle', 'Thông số di sản & Hồ sơ khoa học')}</span>
            </h3>
            <div className="specs-grid">
              <div className="spec-item">
                <span className="spec-label">{artifactT('artifact.identifier', 'Mã định danh')}</span>
                <span className="spec-val highlight-gold" data-no-auto-translate="true">{artifact.code}</span>
              </div>
              <div className="spec-item">
                <span className="spec-label">{artifactT('artifact.chronology', 'Niên đại lịch sử')}</span>
                <span className="spec-val">{displayPeriod || (artifact.period ? (artifactLang === 'vi' ? artifact.period : artifactT(artifact.period, artifact.period)) : artifactT('common.updating', 'Chưa cập nhật'))}</span>
              </div>
              <div className="spec-item">
                <span className="spec-label">{artifactT('artifact.originDiscovery', 'Nguồn gốc phát hiện')}</span>
                <span className="spec-val">{artifact.origin ? (artifactLang === 'vi' ? artifact.origin : artifactT(artifact.origin, artifact.origin)) : artifactT('nav.museumTitle', 'Bảo tàng Lịch sử TP.HCM')}</span>
              </div>
              {artifact.dimensions && (
                <div className="spec-item">
                  <span className="spec-label">{artifactT('artifact.measurements', 'Kích thước đo đạc')}</span>
                  <span className="spec-val" data-no-auto-translate="true">{artifact.dimensions}</span>
                </div>
              )}
              {artifact.modelMetadata && (
                <>
                  <div className="spec-item">
                    <span className="spec-label">{artifactT('artifact.meshResolution', 'Độ phân giải lưới 3D')}</span>
                    <span className="spec-val">
                      <span data-no-auto-translate="true">{artifact.modelMetadata.vertices?.toLocaleString()}</span>{' '}
                      <span>{artifactT('artifact.vertices', 'đỉnh (Vertices)')}</span>
                    </span>
                  </div>
                  <div className="spec-item">
                    <span className="spec-label">{artifactT('artifact.geometricStructure', 'Cấu trúc hình học')}</span>
                    <span className="spec-val">{artifactT('artifact.manifoldHousing', 'Vỏ kín đa diện Manifold')}</span>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Narrative / History Description */}
          <div className="description-box">
            <h3 className="section-heading">
              <Info size={15} />
              <span>{artifactT('artifact.significanceTitle', 'Giá trị lịch sử & Ý nghĩa văn hóa')}</span>
            </h3>
            <div className="description-text">
              {displayDescription ? (
                displayDescription.split('\n\n').map((paragraph: string, idx: number) => (
                  <p key={idx}>{paragraph}</p>
                ))
              ) : (
                <p className="empty-text">{artifactT('artifact.emptyStory', 'Đang cập nhật câu chuyện lịch sử cho cổ vật này...')}</p>
              )}
            </div>
          </div>

          {/* Photographic Archive Gallery (Ảnh tư liệu gốc) */}
          {displayArchiveImages.length > 0 && (
            <div className="photo-gallery-section">
              <h3 className="section-heading">
                <Layers size={15} />
                <span>{artifactT('artifact.archivedImages', 'Hình ảnh lưu trữ tư liệu')}</span>
                <span className="spec-count" data-no-auto-translate="true">({displayArchiveImages.length})</span>
              </h3>
              <div className="photo-grid">
                {displayArchiveImages.map((imgUrl, i) => {
                  const fullUrl = imgUrl.startsWith('http') ? imgUrl : `${API_ROOT}${imgUrl}`;
                  return (
                    <div
                      key={i}
                      className="photo-thumb"
                      onClick={() => {
                        setLightboxList(
                          displayArchiveImages.map((u, idx) => ({
                            url: u,
                            label: `${displayName} - ${artifactT('artifact.archivedImages', 'Ảnh tư liệu gốc')} (${idx + 1}/${displayArchiveImages.length})`
                          }))
                        );
                        setActiveImageIndex(i);
                        setIsLightboxOpen(true);
                      }}
                      title={`${displayName} - ${artifactT('artifact.viewOriginal', 'Bấm để xem ảnh gốc nguyên bản')}`}
                    >
                      <img src={fullUrl} alt={`${displayName} ${i + 1}`} loading="lazy" />
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Angle / Perspective Photos Gallery (Xem xung quanh hiện vật dựa trên ảnh gốc) */}
          {artifact.anglePhotos && artifact.anglePhotos.length > 0 && (
            <div className="photo-gallery-section angle-photos-section">
              <h3 className="section-heading">
                <Compass size={15} />
                <span>{artifactT('artifact.aroundPhotos', 'Ảnh chụp các hướng xung quanh')}</span>
                <span className="spec-count" data-no-auto-translate="true">({artifact.anglePhotos.length})</span>
              </h3>
              <p className="section-subtext">
                {artifactT('artifact.aroundPhotosHint', 'Khám phá chi tiết hiện vật qua ảnh chụp thực tế các góc (trái, phải, trước, sau, trên, dưới...)')}
              </p>
              <div className="photo-grid">
                {artifact.anglePhotos.map((item, idx) => {
                  const fullUrl = item.url.startsWith('http') ? item.url : `${API_ROOT}${item.url}`;
                  return (
                    <div
                      key={item.id || idx}
                      className="photo-thumb angle-thumb"
                      onClick={() => {
                        setLightboxList(
                          artifact.anglePhotos!.map((p, pIdx) => ({
                            url: p.url,
                            label: `${displayName} - ${p.label || 'Ảnh góc chụp'} (${pIdx + 1}/${artifact.anglePhotos!.length})`
                          }))
                        );
                        setActiveImageIndex(idx);
                        setIsLightboxOpen(true);
                      }}
                      title={`Xem ảnh góc: ${item.label}`}
                    >
                      <img src={fullUrl} alt={item.label} loading="lazy" />
                      <span className="angle-thumb-badge">{item.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </aside>
      </main>

      {/* Lightbox Modal (Xem ảnh gốc độ phân giải cao + lướt chuyển mượt mà) */}
      {isLightboxOpen && lightboxList.length > 0 && (
        <div className="artifact-lightbox-modal" onClick={() => setIsLightboxOpen(false)}>
          <div className="lightbox-content" onClick={(e) => e.stopPropagation()}>
            <div className="lightbox-header">
              <span className="lightbox-title">
                {lightboxList[activeImageIndex]?.label || `${displayName} (${activeImageIndex + 1}/${lightboxList.length})`}
              </span>
              <button
                className="lightbox-close"
                onClick={() => setIsLightboxOpen(false)}
                title="Đóng xem ảnh (ESC)"
              >
                <X size={20} />
              </button>
            </div>

            <div className="lightbox-image-wrap">
              <img
                src={
                  lightboxList[activeImageIndex]?.url?.startsWith('http')
                    ? lightboxList[activeImageIndex].url
                    : `${API_ROOT}${lightboxList[activeImageIndex]?.url || ''}`
                }
                alt={lightboxList[activeImageIndex]?.label || displayName}
              />
            </div>

            {lightboxList.length > 1 && (
              <>
                <button
                  className="lightbox-nav-btn prev"
                  onClick={() =>
                    setActiveImageIndex((prev) =>
                      prev > 0 ? prev - 1 : lightboxList.length - 1
                    )
                  }
                  title="Ảnh trước (Phím mũi tên trái)"
                >
                  <ChevronLeft size={30} />
                </button>
                <button
                  className="lightbox-nav-btn next"
                  onClick={() =>
                    setActiveImageIndex((prev) =>
                      prev < lightboxList.length - 1 ? prev + 1 : 0
                    )
                  }
                  title="Ảnh tiếp theo (Phím mũi tên phải)"
                >
                  <ChevronRight size={30} />
                </button>

                {/* Dải thumbnail xem nhanh các góc ảnh */}
                <div className="lightbox-thumbnails">
                  {lightboxList.map((item, idx) => (
                    <div
                      key={idx}
                      className={`lightbox-thumb-mini ${idx === activeImageIndex ? 'active' : ''}`}
                      onClick={() => setActiveImageIndex(idx)}
                      title={item.label}
                    >
                      <img
                        src={item.url.startsWith('http') ? item.url : `${API_ROOT}${item.url}`}
                        alt=""
                      />
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* QR Code Share Modal */}
      {isQRModalOpen && (
        <div className="artifact-qr-modal-overlay" onClick={() => setIsQRModalOpen(false)}>
          <div className="artifact-qr-modal-card" onClick={(e) => e.stopPropagation()}>
            <button className="modal-close-btn" onClick={() => setIsQRModalOpen(false)}>
              <X size={20} />
            </button>
            <div className="qr-card-header">
              <QrCode size={28} className="gold-icon" />
              <h3>{artifactT('rooms.qrModalTitle', 'Mã QR Khám Phá Cổ Vật')}</h3>
              <p>{artifactT('rooms.scanToExplore', 'Quét mã bằng camera điện thoại để chiêm ngưỡng mô hình 3D và nghe giới thiệu hiện vật')}</p>
            </div>

            <div className="qr-image-wrapper">
              <img
                src={`https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=${encodeURIComponent(`${window.location.origin}/?artifact=${encodeURIComponent(artifact.code || artifact.id)}`)}`}
                alt={`QR ${artifact.code}`}
                className="qr-img"
              />
            </div>

            <div className="qr-artifact-meta">
              <strong>{displayName}</strong>
              <span data-no-auto-translate="true">{artifactT('artifact.identifier', 'Mã')}: {artifact.code}</span>
            </div>

            <div className="qr-modal-actions">
              <button className="btn btn-secondary" onClick={handleCopyLink}>
                {copiedLink ? <Check size={16} /> : <Share2 size={16} />}
                {copiedLink ? t('common.copied', 'Đã sao chép') : t('common.copyLink', 'Sao chép liên kết')}
              </button>
              <a
                href={api.getArtifactQRDownloadUrl(artifact.code || artifact.id)}
                download={`QR_${artifact.code}.png`}
                className="btn btn-primary"
              >
                {t('rooms.downloadQR', 'Tải ảnh mã QR')}
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
