export interface Hotspot {
  id: string;
  type: 'navigation' | 'info' | 'artifact';
  title: string;
  description?: string;
  targetRoomId?: string;
  artifactId?: string;
  pitch: number; // -85 đến 85 (độ)
  yaw: number;   // -180 đến 180 (độ)
}

export interface RoomTranslation {
  name?: string;
  period?: string;
  category?: string;
  description?: string;
  narrationScript?: string;
  audioUrl?: string;
  aiKnowledgePrompt?: string;
}

export interface MuseumRoom {
  id: string;
  code: string;
  name: string;
  period: string;
  category?: string;
  description: string;
  panoramaUrl: string;
  thumbnailUrl: string;
  initialView: {
    pitch: number;
    yaw: number;
    fov: number;
  };
  hotspots: Hotspot[];
  orderIndex: number;
  active: boolean;
  aiVoiceEnabled?: boolean;
  aiKnowledgePrompt?: string;
  aiScript?: string;
  aiVoiceLang?: string;
  qrScanCount?: number;
  scenesCount?: number;
  audioUrl?: string;
  translations?: Record<string, RoomTranslation>;
  createdAt: string;
  updatedAt: string;
}

export interface LanguageItem {
  _id?: string;
  code: string;
  name: string;
  nativeName: string;
  flagIcon: string;
  isDefault: boolean;
  isActive: boolean;
  order: number;
  ttsVoiceConfig?: {
    provider: string;
    voiceName: string;
    gender: 'female' | 'male';
    speed: number;
    pitch: number;
  };
  createdAt?: string;
  updatedAt?: string;
}

export interface TopicItem {
  id: string;
  name: string;
  description?: string;
  orderIndex?: number;
  active?: boolean;
  roomCount?: number;
  createdAt?: string;
  updatedAt?: string;
}

export type AdminTab = 'rooms' | 'studio' | 'poc_stitching' | 'artifacts' | 'showcase' | 'homepage_cms' | 'guide' | 'languages' | 'users' | 'tickets' | 'support_chat' | 'analytics' | 'settings' | 'logs';

export interface SupportChatAttachment {
  url: string;
  type: 'image' | 'video';
  name?: string;
  size?: number;
}

export interface SupportChatMessage {
  id: string;
  senderRole: 'visitor' | 'admin';
  senderId: string;
  senderName: string;
  text: string;
  attachments?: SupportChatAttachment[];
  createdAt: string;
  isRead?: boolean;
  readAt?: string;
  hiddenByAdmin?: boolean;
}

export interface SupportConversation {
  userId: string;
  userName: string;
  userEmail: string;
  status: 'open' | 'resolved';
  hiddenByAdmin?: boolean;
  unreadByAdmin: number;
  unreadByUser: number;
  lastMessageText: string;
  lastMessageSender: 'visitor' | 'admin';
  lastMessageAt: string;
  messages: SupportChatMessage[];
}

export type LogLevel = 'INFO' | 'WARN' | 'ERROR' | 'SUCCESS';
export type LogModule =
  | 'ROOMS'
  | 'ARTIFACTS'
  | 'STITCHING'
  | 'FLOOR_PLAN'
  | 'TICKETS'
  | 'AUTH'
  | 'SYSTEM'
  | 'AI_VOICE'
  | 'DATABASE'
  | 'SHOWCASE';

export interface SystemLogItem {
  _id: string;
  level: LogLevel;
  module: LogModule;
  action: string;
  message: string;
  statusCode?: number;
  durationMs?: number;
  ipAddress?: string;
  userAgent?: string;
  userId?: string;
  username?: string;
  role?: string;
  resource?: string;
  method?: string;
  path?: string;
  error?: {
    name?: string;
    message?: string;
    stack?: string;
    code?: string;
  };
  details?: Record<string, any>;
  tags?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface SystemLogStats {
  total: number;
  errorCount: number;
  warnCount: number;
  infoCount: number;
  successCount: number;
  errorRate: number;
  byModule: { module: string; count: number; errors: number }[];
  recentErrors: SystemLogItem[];
}

export interface AdminTicketItem {
  id: string;
  ticketCode: string;
  userId?: string;
  userEmail: string;
  userName: string;
  userPhone?: string;
  ticketType: string;
  ticketTitle?: string;
  quantity: number;
  unitPrice: number;
  totalAmount: number;
  visitDate: string;
  timeSlot: string;
  status: 'paid' | 'used' | 'cancelled' | 'pending';
  paymentMethod: string;
  qrCodeData?: string;
  notes?: string;
  usedAt?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface AdminTicketStats {
  totalTickets: number;
  activeTickets: number;
  usedTickets: number;
  cancelledTickets: number;
  totalRevenue: number;
}

export interface AdminTicketListResponse {
  success: boolean;
  data: AdminTicketItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  stats: AdminTicketStats;
}

export interface UserBookingItem {
  id: string;
  visitDate: string;
  timeSlot: string;
  ticketType: string;
  quantity: number;
  totalAmount: number;
  paymentStatus: 'paid' | 'pending' | 'cancelled';
  paymentMethod: string;
  bookingDate: string;
}

export interface UserItem {
  id: string;
  _id?: string;
  username: string;
  email: string;
  fullName: string;
  phone?: string;
  avatar?: string;
  role: 'admin' | 'staff' | 'client' | string;
  permissions?: string[];
  isActive: boolean;
  notes?: string;
  bookingStats?: {
    totalBookings: number;
    totalSpent: number;
    lastBookingDate?: string;
  };
  bookings?: UserBookingItem[];
  lastLogin?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface UserListResponse {
  data: UserItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  stats: {
    totalUsers: number;
    adminCount: number;
    staffCount: number;
    clientCount: number;
    activeCount: number;
  };
}

export interface AuthUser {
  id: string;
  username: string;
  email: string;
  fullName?: string;
  role: string;
  permissions: string[];
}

export interface UserTicket {
  id: string;
  ticketCode: string;
  userId: string;
  userEmail: string;
  userName: string;
  userPhone?: string;
  ticketType: string;
  ticketTitle: string;
  quantity: number;
  unitPrice: number;
  totalAmount: number;
  visitDate: string;
  timeSlot: string;
  status: 'paid' | 'used' | 'cancelled' | 'pending';
  paymentMethod: string;
  qrCodeData: string;
  notes?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface UserProfileStats {
  totalTickets: number;
  activeTickets: number;
  usedTickets: number;
  cancelledTickets: number;
  totalSpent: number;
}

export interface UserProfile {
  id: string;
  username: string;
  email: string;
  fullName: string;
  phone?: string;
  avatar?: string;
  role: string;
  roleName?: string;
  isActive: boolean;
  lastLogin?: string;
  createdAt: string;
  updatedAt?: string;
  stats?: UserProfileStats;
}

export interface BookTicketPayload {
  ticketType: string;
  ticketTitle: string;
  quantity: number;
  unitPrice: number;
  visitDate: string;
  timeSlot: string;
  paymentMethod?: string;
  notes?: string;
  userName?: string;
  userPhone?: string;
}

export interface RoleItem {
  _id: string;
  name: string;
  displayName: string;
  description: string;
  permissions: string[];
  isSystem: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface SendOtpResponse {
  success: boolean;
  message: string;
  email?: string;
  cooldownSeconds?: number;
  retryAfter?: number;
}

export interface AuthResponse {
  success: boolean;
  message: string;
  token: string;
  user: AuthUser;
}

export interface MaintenanceStatus {
  enabled: boolean;
  title: string;
  message: string;
  estimatedMinutes: number;
  updatedAt: string;
  updatedBy: string;
  startTime?: string;
  expectedEndTime?: string;
  remainingMinutes?: number;
}

export interface VpsRecommendation {
  component: 'RAM' | 'CPU' | 'DISK';
  componentName: string;
  status: 'HEALTHY' | 'WARNING' | 'CRITICAL';
  currentValue: string;
  recommendedValue: string;
  neededAmount: string;
  reason: string;
  priority: 'HIGH' | 'MEDIUM';
}

export interface SmartAdvisory {
  overallHealth: 'OPTIMAL' | 'WARNING' | 'CRITICAL';
  needsUpgrade: boolean;
  headline: string;
  summary: string;
  recommendations: VpsRecommendation[];
}

export interface HostMetrics {
  osUptimeSeconds: number;
  totalMemMb: number;
  usedMemMb: number;
  freeMemMb: number;
  memUsagePercent: number;
  totalMemGb: number;
  usedMemGb: number;
  freeMemGb: number;
  cpuCores: number;
  cpuModel: string;
  cpuUsagePercent: number;
  loadAvg: number[];
  diskTotalGb: number;
  diskUsedGb: number;
  diskFreeGb: number;
  diskUsagePercent: number;
  smartAdvisory: SmartAdvisory;
}

export interface SystemInfo {
  serverTime: string;
  uptimeSeconds: number;
  nodeVersion: string;
  platform: string;
  arch: string;
  memoryRssMb: number;
  memoryHeapUsedMb: number;
  hostMetrics?: HostMetrics;
  redisConnected: boolean;
  environment: string;
  database?: {
    connected: boolean;
    name: string;
    roomsCount: number;
    panoramasCount: number;
    pingMs: number;
  };
  postgres?: {
    connected: boolean;
    uri?: string;
    type?: string;
  };
  redis?: {
    connected: boolean;
    keysCount: number;
    pingMs: number;
    memoryUsedHuman?: string;
  };
  rabbitmq?: {
    connected: boolean;
    uri?: string;
    type?: string;
  };
  queue?: {
    name: string;
    pendingJobs: number;
    status: string;
  };
  publicIp?: string;
}

export interface HeaderSubMenuItem {
  id: string;
  label: string;
  linkType: 'page' | 'anchor' | 'custom';
  target: string;
  active: boolean;
  isNewTab?: boolean;
}

export interface HeaderMenuItem {
  id: string;
  label: string;
  linkType: 'page' | 'anchor' | 'custom' | 'dropdown_only';
  target: string;
  active: boolean;
  isNewTab?: boolean;
  order: number;
  children?: HeaderSubMenuItem[];
}

export interface SystemBranding {
  museumName: string;
  shortName: string;
  emblemText: string;
  logoUrl?: string;
  tagline: string;
  city: string;
  address: string;
  contactEmail: string;
  hotline: string;
  emailSenderName: string;
  // Header Dynamic Menu Items (Hỗ trợ Dropdown đa cấp)
  headerMenuItems?: HeaderMenuItem[];
  // Hero Showcase
  heroTitle?: string;
  heroTagline?: string;
  heroBannerUrl?: string;
  heroVideoUrl?: string;
  heroCta1Text?: string;
  heroCta2Text?: string;
  // Intro Section
  introTag?: string;
  introTitle?: string;
  introDesc?: string;
  introBadgeText?: string;
  introImageUrl?: string;
  introCtaText?: string;
  // Rooms Section
  roomsTag?: string;
  roomsTitle?: string;
  roomsDesc?: string;
  roomsCtaText?: string;
  roomsFeaturedId?: string;
  roomsShowcaseImageUrl?: string;
  // Artifacts Section
  artifactsTag?: string;
  artifactsTitle?: string;
  artifactsDesc?: string;
  artifactsCtaText?: string;
  artifactsFeaturedId?: string;
  artifactsShowcaseImageUrl?: string;
  // Guide & Floor Plan Section
  guideTag?: string;
  guideTitle?: string;
  guideDesc?: string;
  guideCtaText?: string;
  guideMapUrl?: string;
  guideMapTitle?: string;
  guideMapDesc?: string;
  // Thông tin thực địa & Bản đồ Google Maps do Admin quản lý
  guideOpeningDays?: string;
  guideOpenDaysOfWeek?: number[];
  guideClosedDates?: { date: string; reason?: string }[];
  guideMorningHours?: string;
  guideAfternoonHours?: string;
  guideClosedNote?: string;
  guideTicketAdult?: string;
  guideTicketStudent?: string;
  guideTicketChild?: string;
  guideBusRoutes?: string;
  guideParkingInfo?: string;
  guideGoogleMapsUrl?: string;
  guideGoogleMapsEmbed?: string;
  guideRule1Title?: string;
  guideRule1Desc?: string;
  guideRule2Title?: string;
  guideRule2Desc?: string;
  guideRule3Title?: string;
  guideRule3Desc?: string;
  guideRule4Title?: string;
  guideRule4Desc?: string;
  // Footer
  footerCopyrightText?: string;
  footerThesisEnabled?: boolean;
  footerThesisTitle?: string;
  footerThesisTopic?: string;
  footerStudentName?: string;
  footerStudentId?: string;
  footerInstructorName?: string;
  footerUniversity?: string;
  footerThesisNote?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface ArtifactTranslation {
  name?: string;
  period?: string;
  category?: string;
  origin?: string;
  description?: string;
  narrationScript?: string;
  audioNarrationUrl?: string;
}

export interface ArtifactMetadata {
  vertices?: number;
  faces?: number;
  sizeBytes?: number;
  width?: number;
  height?: number;
  depth?: number;
  generatedAt?: string;
  inputImageSha256?: string;
  reconstructionMode?: 'single' | 'front_back' | 'multiview' | string;
  inputImagesCount?: number;
  aiEngine?: string;
  generationTimeSeconds?: number;
  angleLabels?: string[];
}

export interface ArtifactAnglePhoto {
  id: string;
  angle: 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom' | 'detail' | string;
  label: string;
  url: string;
}

export interface Artifact {
  id: string;
  code: string;
  name: string;
  category: string;
  period: string;
  origin: string;
  description: string;
  dimensions?: string;
  roomId?: string;
  roomCode?: string;
  topicId?: string;
  images: string[];
  thumbnailUrl: string;
  originalPhotoUrl?: string;
  anglePhotos?: ArtifactAnglePhoto[];
  model3dUrl?: string;
  audioNarrationUrl?: string;
  voiceLanguage?: string;
  qrCodeUrl?: string;
  status: 'active' | 'archived' | 'draft';
  processingStatus: 'idle' | 'processing' | 'completed' | 'failed';
  processingError?: string;
  modelMetadata?: ArtifactMetadata;
  translations?: Record<string, ArtifactTranslation>;
  orderIndex: number;
  createdAt: string;
  updatedAt: string;
}

export type SpatialDirection = 'front' | 'back' | 'left' | 'right' | 'center';

export interface FloorPlanNode {
  id: string;
  roomId?: string;
  code: string;
  name: string;
  period?: string;
  category?: string;
  x: number;      // % (0-100)
  y: number;      // % (0-100)
  width: number;  // % (0-100)
  height: number; // % (0-100)
  isEntrance?: boolean;
  colorTag?: string;
  panoramaUrl?: string;
  thumbnailUrl?: string;
}

export interface FloorPlanEdge {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  direction: 'front' | 'back' | 'left' | 'right' | 'center' | 'up' | 'down' | 'northeast' | 'northwest' | 'southeast' | 'southwest';
  compassDirection: 'north' | 'south' | 'east' | 'west' | 'northeast' | 'northwest' | 'southeast' | 'southwest';
  doorX: number;
  doorY: number;
  label: string;
  targetRoomName?: string;
  distance?: number;
  isReturn?: boolean;
}

export interface CompassOrientation {
  detected: boolean;
  northAngleDeg: number;
  confidence: number;
  description: string;
}

export interface FloorPlanMap {
  id: string;
  title: string;
  description: string;
  imageUrl?: string;
  imageWidth: number;
  imageHeight: number;
  width?: number;
  height?: number;
  analyzedAt: string;
  analysisAlgorithm: string;
  compassOrientation?: CompassOrientation;
  nodes: FloorPlanNode[];
  edges: FloorPlanEdge[];
  active: boolean;
}

export interface NavigationStep {
  stepNumber: number;
  fromNodeId: string;
  fromNodeName: string;
  toNodeId: string;
  toNodeName: string;
  direction: FloorPlanEdge['direction'];
  compassDirection: FloorPlanEdge['compassDirection'];
  doorX: number;
  doorY: number;
  distance: number;
  instruction: string;
}

export interface NavigationResult {
  startNode: FloorPlanNode;
  endNode: FloorPlanNode;
  pathNodeIds: string[];
  pathEdgeIds: string[];
  steps: NavigationStep[];
  totalDistance: number;
  estimatedMinutes: number;
  instructionSummary: string;
  audioUrl?: string;
  lang: string;
}

export interface FloorPlanNavSettings {
  id: string;
  floorPlanId: string;
  voiceEnabled: boolean;
  autoPlayVoice: boolean;
  speechSpeed: number;
  ttsProvider: string;
  welcomeMessage: Record<string, string>;
  customRules?: any[];
  updatedAt?: string;
}

export interface FloorPlanNavLog {
  id: string;
  floorPlanId: string;
  startNodeId: string;
  startNodeName: string;
  endNodeId: string;
  endNodeName: string;
  lang: string;
  pathNodeIds: string[];
  stepCount: number;
  totalDistance: number;
  instructionText: string;
  createdAt: string;
}


export interface AISettings {
  id: string;
  isActive: boolean;
  provider: 'gemini' | 'openai' | 'custom';
  modelName: string;
  apiKeyMasked?: string;
  hasApiKey?: boolean;
  apiKey?: string;
  temperature: number;
  systemPrompt: string;
  maxTokens: number;
  antiSpamCooldownSec: number;
  maxRequestsPerMinute: number;
  updatedAt?: string;
  updatedBy?: string;
}

export interface AIChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  createdAt: string;
  suggestedQuestions?: string[];
  relatedRooms?: Array<{ id: string; name: string; tourUrl?: string }>;
  relatedArtifacts?: Array<{ id: string; name: string; period?: string; room?: string; model3dUrl?: string }>;
}

export interface AIChatResponse {
  reply: string;
  topic: string;
  modelUsed: string;
  suggestedQuestions: string[];
  relatedRooms: Array<{ id: string; name: string; tourUrl?: string }>;
  relatedArtifacts: Array<{ id: string; name: string; period?: string; room?: string; model3dUrl?: string }>;
}

export interface AITopicOption {
  id: string;
  label: string;
  description: string;
  icon: string;
}

// ================= TICKET PRICING & PAYOS CHECKOUT INTERFACES =================

export interface TicketTypeItem {
  id: string;
  code: string;
  name: string;
  price: number;
  originalPrice?: number;
  description?: string;
  benefits?: string[];
  isActive: boolean;
  displayOrder?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface TicketTimeSlotItem {
  id: string;
  slotName: string;
  openTime?: string;
  closeTime?: string;
  startTime?: string;
  endTime?: string;
  maxCapacity?: number;
  isActive: boolean;
  displayOrder?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface TicketCatalogData {
  ticketTypes: TicketTypeItem[];
  timeSlots: TicketTimeSlotItem[];
  operatingHours?: {
    days?: string;
    morning?: string;
    afternoon?: string;
    closedNote?: string;
  };
}

export interface TicketCheckoutItem {
  ticketTypeCode: string;
  quantity: number;
}

export interface TicketCheckoutPayload {
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  visitDate: string;
  timeSlot: string;
  items: TicketCheckoutItem[];
  notes?: string;
}

export interface TicketCheckoutResponse {
  orderCode: number;
  orderId: string;
  totalAmount: number;
  checkoutUrl: string;
  qrCode: string;
  accountNumber?: string;
  accountName?: string;
  bin?: string;
  expiresAt: string;
  items: any[];
}

export interface OrderItemDetail {
  id?: string;
  ticketTypeCode: string;
  ticketTitle: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  visitDate: string;
  timeSlot: string;
}

export interface AdminOrderItem {
  id: string;
  orderCode: number;
  userId?: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  totalAmount: number;
  status: 'pending' | 'paid' | 'cancelled' | 'expired';
  paymentMethod: string;
  checkoutUrl?: string;
  qrCodeData?: string;
  paidAt?: string;
  expiresAt: string;
  createdAt: string;
  items: OrderItemDetail[];
}

export interface AdminOrdersResponse {
  data: AdminOrderItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  stats: {
    totalOrders: number;
    paidOrders: number;
    pendingOrders: number;
    expiredOrders: number;
    totalRevenue: number;
  };
}

export interface AnalyticsKPIs {
  totalRevenue: number;
  totalTicketsSold: number;
  totalTicketsUsed: number;
  activeTickets: number;
  cancelledTickets: number;
  checkinRate: number;
  totalRooms: number;
  totalHotspots: number;
  totalArtifacts: number;
  total3DArtifacts: number;
  totalUsers: number;
  totalSystemLogs: number;
}

export interface AnalyticsTimelineItem {
  dateLabel: string;
  revenue: number;
  tickets: number;
  checkins: number;
}

export interface AnalyticsTicketTypeBreakdown {
  typeCode: string;
  title: string;
  count: number;
  revenue: number;
  percentage: number;
}

export interface AnalyticsPaymentMethodBreakdown {
  method: string;
  count: number;
  revenue: number;
  percentage: number;
}

export interface AnalyticsRoomItem {
  id: string;
  code: string;
  name: string;
  period: string;
  category?: string;
  hotspotsCount: number;
  qrScanCount: number;
  active: boolean;
  createdAt: string;
}

export interface AnalyticsPeriodSummary {
  period: string;
  count: number;
}

export interface AnalyticsCategorySummary {
  category: string;
  count: number;
}

export interface AnalyticsRecentTicket {
  id: string;
  ticketCode: string;
  userName: string;
  userEmail: string;
  userPhone?: string;
  ticketType: string;
  ticketTitle: string;
  quantity: number;
  unitPrice: number;
  totalAmount: number;
  visitDate: string;
  timeSlot: string;
  status: string;
  paymentMethod: string;
  createdAt: string;
}

export interface AnalyticsArtifactItem {
  id: string;
  code: string;
  name: string;
  period: string;
  category: string;
  has3D: boolean;
  status: string;
  createdAt: string;
}

export interface AnalyticsData {
  timeRange: string;
  startDate: string;
  endDate: string;
  kpis: AnalyticsKPIs;
  timeline: AnalyticsTimelineItem[];
  ticketsByType: AnalyticsTicketTypeBreakdown[];
  paymentMethods: AnalyticsPaymentMethodBreakdown[];
  rooms: AnalyticsRoomItem[];
  artifacts: AnalyticsArtifactItem[];
  artifactsByPeriod: AnalyticsPeriodSummary[];
  artifactsByCategory: AnalyticsCategorySummary[];
  recentTickets: AnalyticsRecentTicket[];
}

export interface AnalyticsResponse {
  success: boolean;
  data: AnalyticsData;
  message?: string;
}



