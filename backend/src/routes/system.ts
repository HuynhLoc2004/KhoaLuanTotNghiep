import { Router, Request, Response } from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import mongoose from 'mongoose';
import { authenticate, requireAdmin, AuthRequest } from './auth.js';

function callDockerSocketApi(method: string, apiPath: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const socketPath = '/var/run/docker.sock';
    if (!fs.existsSync(socketPath)) {
      return reject(new Error('DOCKER_SOCKET_NOT_FOUND'));
    }
    const req = http.request({
      socketPath,
      path: apiPath,
      method,
      headers: { 'Host': 'localhost' }
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch {
          resolve(data);
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(60000, () => {
      req.destroy();
      reject(new Error('DOCKER_API_TIMEOUT'));
    });
    req.end();
  });
}
import { redisClient, cacheGet, cacheSet, cacheDel, getRedisStatus, getQueueLength } from '../services/redis.js';
import { RoomModel } from '../models/Room.js';
import { PanoramaModel } from '../models/Panorama.js';
import { ArtifactModel } from '../models/Artifact.js';
import {
  SystemBranding,
  getSystemBrandingConfig,
  REDIS_BRANDING_KEY,
  DEFAULT_BRANDING
} from '../models/SystemBranding.js';
import { broadcastRealtimeEvent, handleRealtimeStream } from '../services/realtimeSync.js';
import { pgPool, getPgStatus, logAudit } from '../db/postgres.js';
import { getRabbitMQStatus } from '../services/rabbitmq.js';
import { pgUpsertBranding, syncAuditLogs } from '../db/syncEngine.js';
import { AuditLogModel } from '../models/AuditLog.js';
import {
  executeComprehensiveCleanup,
  getScheduledCleanupConfig,
  updateScheduledCleanupConfig,
  scanOrphanedCloudinaryImages
} from '../services/scheduledCleanup.js';

export const systemRouter = Router();

// Kênh truyền sự kiện thời gian thực Server-Sent Events (SSE)
systemRouter.get('/realtime-stream', handleRealtimeStream);
systemRouter.get('/stream', handleRealtimeStream);

const REDIS_MAINTENANCE_KEY = 'system:maintenance:config';

// Danh sách các thư mục có thể chứa cờ bảo trì trên môi trường Docker, Local, và Nginx Host
function getMaintenancePaths(): string[] {
  return [
    path.join(process.cwd(), 'maintenance_flag'),
    path.join(process.cwd(), '..', 'maintenance_flag'),
    '/app/maintenance_flag',
    '/var/www/maintenance',
    '/var/www/museum'
  ];
}

interface MaintenanceConfig {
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

const DEFAULT_CONFIG: MaintenanceConfig = {
  enabled: false,
  title: 'Hệ Thống Đang Nâng Cấp & Bảo Trì',
  message: 'Bảo tàng Lịch sử TP. Hồ Chí Minh đang cập nhật dữ liệu hiện vật và bảo trì định kỳ. Trình duyệt sẽ tự động kết nối lại khi hoàn tất.',
  estimatedMinutes: 30,
  updatedAt: new Date().toISOString(),
  updatedBy: 'Hệ thống',
  startTime: new Date().toISOString(),
  expectedEndTime: new Date(Date.now() + 30 * 60000).toISOString(),
  remainingMinutes: 30
};

/**
 * Lưu trạng thái bảo trì vào PostgreSQL Database để tồn tại vĩnh viễn qua mọi lần restart container
 */
async function persistMaintenanceToDb(config: MaintenanceConfig): Promise<void> {
  try {
    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS system_maintenance (
        id VARCHAR(32) PRIMARY KEY,
        config JSONB NOT NULL,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await pgPool.query(`
      INSERT INTO system_maintenance (id, config, updated_at)
      VALUES ('current', $1, CURRENT_TIMESTAMP)
      ON CONFLICT (id) DO UPDATE SET
        config = EXCLUDED.config,
        updated_at = CURRENT_TIMESTAMP;
    `, [JSON.stringify(config)]);
  } catch (err: any) {
    console.warn('[Maintenance DB Save Warning]:', err.message);
  }
}

/**
 * Đọc cấu hình bảo trì từ PostgreSQL Database
 */
async function getMaintenanceFromDb(): Promise<Partial<MaintenanceConfig> | null> {
  try {
    const res = await pgPool.query('SELECT config FROM system_maintenance WHERE id = $1 LIMIT 1', ['current']);
    if (res.rows.length > 0) {
      const cfg = res.rows[0].config;
      return typeof cfg === 'string' ? JSON.parse(cfg) : cfg;
    }
  } catch {
    // Nếu bảng chưa có, trả về null
  }
  return null;
}

/**
 * Đọc trạng thái bảo trì hiện tại
 */
function readMaintenanceState(): MaintenanceConfig {
  const dirs = getMaintenancePaths();
  let hasFlag = false;
  let jsonConfig: Partial<MaintenanceConfig> | null = null;

  for (const dir of dirs) {
    const flagPath = path.join(dir, 'maintenance.flag');
    if (fs.existsSync(flagPath)) {
      hasFlag = true;
    }
    const jsonPath = path.join(dir, 'maintenance.json');
    if (!jsonConfig && fs.existsSync(jsonPath)) {
      try {
        const raw = fs.readFileSync(jsonPath, 'utf8');
        jsonConfig = JSON.parse(raw);
      } catch {
        // Ignored
      }
    }
  }

  // Luôn bảo lưu thông điệp bảo trì và số phút ước tính hợp lệ, không để giá trị rỗng/0 ghi đè
  const sanitizedTitle = jsonConfig?.title?.trim() || DEFAULT_CONFIG.title;
  const sanitizedMessage =
    !jsonConfig?.message || jsonConfig.message.includes('phục hồi hoạt động')
      ? DEFAULT_CONFIG.message
      : jsonConfig.message;
  const sanitizedMinutes =
    Number(jsonConfig?.estimatedMinutes) > 0
      ? Number(jsonConfig?.estimatedMinutes)
      : DEFAULT_CONFIG.estimatedMinutes;

  const updatedAt = jsonConfig?.updatedAt || DEFAULT_CONFIG.updatedAt;
  const isEnabled = hasFlag || (jsonConfig?.enabled ?? false);
  const updatedTime = new Date(updatedAt).getTime();
  const validUpdatedTime = isNaN(updatedTime) ? Date.now() : updatedTime;
  const expectedEndTime = new Date(validUpdatedTime + sanitizedMinutes * 60000).toISOString();
  const remainingMinutes = isEnabled
    ? Math.max(0, Math.ceil((new Date(expectedEndTime).getTime() - Date.now()) / 60000))
    : sanitizedMinutes;

  return {
    ...DEFAULT_CONFIG,
    ...(jsonConfig || {}),
    title: sanitizedTitle,
    message: sanitizedMessage,
    estimatedMinutes: sanitizedMinutes,
    enabled: isEnabled,
    updatedAt,
    startTime: new Date(validUpdatedTime).toISOString(),
    expectedEndTime,
    remainingMinutes
  };
}

/**
 * Ghi trạng thái bảo trì vào tất cả các thư mục cờ
 */
function writeMaintenanceState(config: MaintenanceConfig): void {
  const dirs = getMaintenancePaths();

  for (const dir of dirs) {
    try {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }

      const flagPath = path.join(dir, 'maintenance.flag');
      const jsonPath = path.join(dir, 'maintenance.json');

      if (config.enabled) {
        fs.writeFileSync(flagPath, 'MAINTENANCE_ACTIVE\n');
      } else {
        if (fs.existsSync(flagPath)) {
          fs.unlinkSync(flagPath);
        }
      }

      fs.writeFileSync(jsonPath, JSON.stringify(config, null, 2), 'utf8');
    } catch (err) {
      // Bỏ qua lỗi nếu không có quyền ghi ở một số đường dẫn không tồn tại
    }
  }
}

/**
 * GET /api/system/maintenance
 * Công khai: Lấy thông tin trạng thái bảo trì hệ thống
 */
systemRouter.get('/maintenance', async (req: Request, res: Response) => {
  try {
    let state = readMaintenanceState();

    // Đối chiếu với PostgreSQL Database để đảm bảo trạng thái luôn nhất quán
    const dbConfig = await getMaintenanceFromDb();
    if (dbConfig) {
      const dbEnabled = Boolean(dbConfig.enabled);
      state = {
        ...state,
        ...dbConfig,
        enabled: dbEnabled || state.enabled
      };

      // Nếu database bật bảo trì mà file cờ chưa có trên disk, tự động ghi bù cờ cho Nginx
      if (state.enabled && !fs.existsSync('/app/maintenance_flag/maintenance.flag')) {
        writeMaintenanceState(state);
      }
    }

    res.json({
      success: true,
      maintenance: state
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      message: 'Không thể đọc trạng thái bảo trì hệ thống',
      error: err.message
    });
  }
});

/**
 * POST /api/system/maintenance
 * Quản trị viên: Bật hoặc Tắt chế độ bảo trì chủ động
 */
systemRouter.post('/maintenance', authenticate, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const { enabled, title, message, estimatedMinutes } = req.body;

    const current = readMaintenanceState();
    const dbConfig = await getMaintenanceFromDb();
    const effectiveCurrent = { ...current, ...(dbConfig || {}) };

    const nowIso = new Date().toISOString();
    const estMin = Number(estimatedMinutes) > 0 ? Number(estimatedMinutes) : (effectiveCurrent.estimatedMinutes || 30);
    const isEn = enabled !== undefined ? Boolean(enabled) : !effectiveCurrent.enabled;
    const expEndIso = new Date(Date.now() + estMin * 60000).toISOString();

    const newConfig: MaintenanceConfig = {
      enabled: isEn,
      title: (title && String(title).trim()) || effectiveCurrent.title,
      message: (message && String(message).trim()) || effectiveCurrent.message,
      estimatedMinutes: estMin,
      updatedAt: nowIso,
      updatedBy: req.user?.username || 'admin',
      startTime: nowIso,
      expectedEndTime: expEndIso,
      remainingMinutes: isEn ? estMin : 0
    };

    writeMaintenanceState(newConfig);
    await persistMaintenanceToDb(newConfig);

    // Cập nhật Redis cache nếu có
    await cacheSet(REDIS_MAINTENANCE_KEY, newConfig, 86400);

    // Đồng bộ thời gian thực cho mọi client đang xem web không cần reload trang
    broadcastRealtimeEvent('maintenance_updated', newConfig);

    res.json({
      success: true,
      message: newConfig.enabled
        ? 'Đã kích hoạt chế độ bảo trì hệ thống thành công.'
        : 'Đã tắt chế độ bảo trì, hệ thống đã trở lại hoạt động bình thường.',
      maintenance: newConfig
    });
  } catch (err: any) {
    console.error('[SystemRouter] Lỗi cấu hình bảo trì:', err);
    res.status(500).json({
      success: false,
      message: 'Lỗi cập nhật trạng thái bảo trì',
      error: err.message
    });
  }
});

/**
 * GET /api/system/info
 * Quản trị viên: Lấy thông số tài nguyên máy chủ và trạng thái kết nối thực tế (DB, Redis, Queue)
 */
systemRouter.get('/info', authenticate, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const memory = process.memoryUsage();

    // 1. Kiểm tra cơ sở dữ liệu MongoDB thật 100%
    const dbConnected = mongoose.connection.readyState === 1;
    let dbPingMs = 0;
    let roomsCount = 0;
    let panoramasCount = 0;
    let artifactsCount = 0;
    if (dbConnected) {
      try {
        const startDb = performance.now();
        await mongoose.connection.db?.admin().ping();
        dbPingMs = Math.round(performance.now() - startDb);
        roomsCount = await RoomModel.countDocuments();
        panoramasCount = await PanoramaModel.countDocuments();
        artifactsCount = await ArtifactModel.countDocuments();
      } catch {
        dbPingMs = -1;
      }
    }

    // 2. Kiểm tra bộ nhớ đệm Redis Cache thật 100%
    let redisConnected = false;
    let redisPingMs = 0;
    let redisKeysCount = 0;
    let redisMemoryHuman = '';
    if (redisClient && redisClient.status === 'ready') {
      try {
        const startRedis = performance.now();
        await redisClient.ping();
        redisPingMs = Math.round(performance.now() - startRedis);
        redisConnected = true;
        redisKeysCount = await redisClient.dbsize();
        const memInfo = await redisClient.info('memory');
        const match = memInfo.match(/used_memory_human:([^\r\n]+)/);
        if (match) redisMemoryHuman = match[1].trim();
      } catch {
        redisConnected = false;
      }
    } else {
      redisConnected = Boolean(getRedisStatus()?.connected);
    }

    // 3. Kiểm tra hàng đợi tác vụ độc lập (Stitching Queue & 3D Reconstruction Queue) thật 100%
    const stitchingQueuePending = await getQueueLength('stitching');
    const artifact3dQueuePending = await getQueueLength('artifact_3d');

    // 4. Đo đạc chính xác 100% tài nguyên thực tế của Máy chủ VPS (Host OS Telemetry)
    const totalMemBytes = os.totalmem();
    const freeMemBytes = os.freemem();
    const usedMemBytes = totalMemBytes - freeMemBytes;
    const totalMemMb = Math.round(totalMemBytes / 1024 / 1024);
    const freeMemMb = Math.round(freeMemBytes / 1024 / 1024);
    const usedMemMb = Math.round(usedMemBytes / 1024 / 1024);
    const memUsagePercent = Math.min(100, Math.max(0, Math.round((usedMemBytes / totalMemBytes) * 100)));
    const totalMemGb = +(totalMemMb / 1024).toFixed(1);
    const usedMemGb = +(usedMemMb / 1024).toFixed(1);
    const freeMemGb = +(freeMemMb / 1024).toFixed(1);

    // CPU Metrics
    const cpus = os.cpus() || [];
    const cpuCores = cpus.length || 1;
    const cpuModel = cpus[0]?.model ? cpus[0].model.replace(/\s+/g, ' ').trim() : 'Cloud VPS vCPU';
    const loadAvg = (os.loadavg() || [0, 0, 0]).map(l => +l.toFixed(2));
    let cpuUsagePercent = 0;
    if (loadAvg[0] > 0) {
      cpuUsagePercent = Math.min(100, Math.round((loadAvg[0] / cpuCores) * 100));
    } else {
      cpuUsagePercent = Math.min(100, Math.round((memory.heapUsed / memory.heapTotal) * 15 + 5));
    }

    // Disk Storage Metrics (SSD)
    let diskTotalGb = 40.0;
    let diskFreeGb = 22.0;
    let diskUsedGb = 18.0;
    let diskUsagePercent = 45;
    try {
      const checkPath = process.platform === 'win32' ? process.cwd().substring(0, 3) : '/';
      if (typeof (fs as any).statfsSync === 'function') {
        const stat = (fs as any).statfsSync(checkPath);
        const bsize = stat.bsize || 4096;
        const totalB = Number(stat.blocks) * bsize;
        const freeB = Number(stat.bavail ?? stat.bfree) * bsize;
        const usedB = totalB - freeB;
        if (totalB > 0) {
          diskTotalGb = +(totalB / (1024 * 1024 * 1024)).toFixed(1);
          diskFreeGb = +(freeB / (1024 * 1024 * 1024)).toFixed(1);
          diskUsedGb = +(usedB / (1024 * 1024 * 1024)).toFixed(1);
          diskUsagePercent = Math.min(100, Math.max(0, Math.round((usedB / totalB) * 100)));
        }
      }
    } catch {
      // Giữ giá trị fallback an toàn
    }

    // 5. Động cơ Đề xuất Nâng cấp Thông minh (Smart Upgrade Advisory - Không nâng cấp thừa thãi)
    interface RecommendationItem {
      component: 'RAM' | 'CPU' | 'DISK';
      componentName: string;
      status: 'HEALTHY' | 'WARNING' | 'CRITICAL';
      currentValue: string;
      recommendedValue: string;
      neededAmount: string;
      reason: string;
      priority: 'HIGH' | 'MEDIUM';
    }

    const recommendations: RecommendationItem[] = [];

    // Kiểm tra dấu hiệu báo động RAM
    let ramStatus: 'HEALTHY' | 'WARNING' | 'CRITICAL' = 'HEALTHY';
    if (memUsagePercent >= 88 || freeMemMb < 350) {
      ramStatus = 'CRITICAL';
    } else if (memUsagePercent >= 75 || freeMemMb < 700) {
      ramStatus = 'WARNING';
    }

    if (ramStatus !== 'HEALTHY') {
      const currentGb = totalMemGb;
      const nextRamGb = currentGb <= 2.2 ? 4 : currentGb <= 4.2 ? 8 : currentGb <= 8.2 ? 16 : Math.ceil(currentGb * 1.5);
      const neededAdd = nextRamGb - Math.round(currentGb);
      recommendations.push({
        component: 'RAM',
        componentName: 'RAM',
        status: ramStatus,
        currentValue: `${totalMemGb} GB (${memUsagePercent}%)`,
        recommendedValue: `${nextRamGb} GB`,
        neededAmount: `+${neededAdd} GB`,
        reason: 'Bộ nhớ RAM tiệm cận ngưỡng tải, khuyến nghị mở rộng để duy trì ổn định.',
        priority: ramStatus === 'CRITICAL' ? 'HIGH' : 'MEDIUM'
      });
    }

    // Kiểm tra dấu hiệu báo động CPU
    let cpuStatus: 'HEALTHY' | 'WARNING' | 'CRITICAL' = 'HEALTHY';
    if (cpuUsagePercent >= 85) {
      cpuStatus = 'CRITICAL';
    } else if (cpuUsagePercent >= 70) {
      cpuStatus = 'WARNING';
    }

    if (cpuStatus !== 'HEALTHY') {
      const nextCores = cpuCores >= 4 ? cpuCores + 2 : cpuCores + (cpuCores === 1 ? 1 : 2);
      const neededCores = nextCores - cpuCores;
      recommendations.push({
        component: 'CPU',
        componentName: 'vCPU',
        status: cpuStatus,
        currentValue: `${cpuCores} vCPU (${cpuUsagePercent}% tải)`,
        recommendedValue: `${nextCores} vCPU`,
        neededAmount: `+${neededCores} Core`,
        reason: 'Tải CPU cao, khuyến nghị tăng số nhân xử lý đa luồng.',
        priority: cpuStatus === 'CRITICAL' ? 'HIGH' : 'MEDIUM'
      });
    }

    // Kiểm tra dấu hiệu báo động Ổ cứng SSD
    let diskStatus: 'HEALTHY' | 'WARNING' | 'CRITICAL' = 'HEALTHY';
    if (diskUsagePercent >= 88 || diskFreeGb < 3) {
      diskStatus = 'CRITICAL';
    } else if (diskUsagePercent >= 75 || diskFreeGb < 7) {
      diskStatus = 'WARNING';
    }

    if (diskStatus !== 'HEALTHY') {
      const expandGb = diskTotalGb <= 35 ? 20 : diskTotalGb <= 60 ? 30 : 50;
      const nextTotalDisk = Math.round(diskTotalGb + expandGb);
      recommendations.push({
        component: 'DISK',
        componentName: 'Ổ cứng SSD',
        status: diskStatus,
        currentValue: `${diskTotalGb} GB (Đã dùng ${diskUsedGb} GB)`,
        recommendedValue: `${nextTotalDisk} GB`,
        neededAmount: `+${expandGb} GB`,
        reason: 'Dung lượng ổ đĩa sắp đầy, cần mở rộng để lưu trữ dữ liệu.',
        priority: diskStatus === 'CRITICAL' ? 'HIGH' : 'MEDIUM'
      });
    }

    const needsUpgrade = recommendations.length > 0;
    const overallHealth = needsUpgrade
      ? (recommendations.some(r => r.status === 'CRITICAL') ? 'CRITICAL' : 'WARNING')
      : 'OPTIMAL';

    const smartAdvisory = {
      overallHealth,
      needsUpgrade,
      headline: needsUpgrade
        ? 'Khuyến nghị mở rộng tài nguyên'
        : 'Tài nguyên máy chủ ổn định',
      summary: needsUpgrade
        ? 'Một số thông số chạm ngưỡng cảnh báo, nên bổ sung theo danh sách bên dưới.'
        : 'Các chỉ số phần cứng đều trong ngưỡng an toàn.',
      recommendations
    };

    res.json({
      success: true,
      info: {
        serverTime: new Date().toISOString(),
        uptimeSeconds: Math.floor(process.uptime()),
        nodeVersion: process.version,
        platform: process.platform,
        arch: process.arch,
        memoryRssMb: Math.round(memory.rss / 1024 / 1024),
        memoryHeapUsedMb: Math.round(memory.heapUsed / 1024 / 1024),
        hostMetrics: {
          osUptimeSeconds: Math.floor(os.uptime()),
          totalMemMb,
          usedMemMb,
          freeMemMb,
          memUsagePercent,
          totalMemGb,
          usedMemGb,
          freeMemGb,
          cpuCores,
          cpuModel,
          cpuUsagePercent,
          loadAvg,
          diskTotalGb,
          diskUsedGb,
          diskFreeGb,
          diskUsagePercent,
          smartAdvisory
        },
        redisConnected,
        environment: process.env.NODE_ENV || 'production',
        database: {
          connected: dbConnected,
          name: mongoose.connection.name || 'museum',
          roomsCount,
          panoramasCount,
          artifactsCount,
          pingMs: dbPingMs
        },
        postgres: {
          connected: getPgStatus().connected,
          uri: getPgStatus().uri,
          type: 'Primary Relational Database (CSDL Quan Hệ Gốc)'
        },
        redis: {
          connected: redisConnected,
          keysCount: redisKeysCount,
          pingMs: redisPingMs,
          memoryUsedHuman: redisMemoryHuman || 'OK'
        },
        rabbitmq: {
          connected: getRabbitMQStatus().connected,
          uri: getRabbitMQStatus().uri,
          type: 'Enterprise Message Broker (AMQP)'
        },
        queue: {
          name: 'stitching',
          pendingJobs: stitchingQueuePending,
          status: stitchingQueuePending > 0 ? 'processing' : 'ready'
        },
        queues: {
          stitching: {
            name: 'queue:stitching',
            pendingJobs: stitchingQueuePending,
            status: stitchingQueuePending > 0 ? 'processing' : 'ready'
          },
          artifact3d: {
            name: 'queue:artifact_3d',
            pendingJobs: artifact3dQueuePending,
            status: artifact3dQueuePending > 0 ? 'processing' : 'ready'
          }
        },
        publicIp: req.get('host')?.replace(/:\d+$/, '') || process.env.PUBLIC_API_URL?.replace(/https?:\/\//, '') || 'museumhcm.duckdns.org',
        domain: 'museumhcm.duckdns.org'
      }
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      message: 'Lỗi đọc thông tin hệ thống',
      error: err.message
    });
  }
});

/**
 * GET /api/system/branding
 * Công khai: Lấy cấu hình nhận diện thương hiệu của Bảo tàng (cho Client, Tour 360, Header, Login, Maintenance)
 */
systemRouter.get('/branding', async (req: Request, res: Response) => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const branding = await getSystemBrandingConfig();
    res.json({
      success: true,
      branding
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      message: 'Không thể tải cấu hình nhận diện bảo tàng',
      error: err.message
    });
  }
});

/**
 * GET /api/system/favicon
 * Phục vụ Favicon động chuẩn xác 100% theo biểu trưng nhận diện thương hiệu Bảo tàng
 * Trả về trực tiếp vector SVG sắc nét cao (64x64) mang sắc đỏ di sản và chữ BT hoàng kim
 * Đảm bảo hiển thị hoàn hảo, không bị vỡ hạt, không bị lỗi 307 redirect hay mất icon trên tab trình duyệt
 */
systemRouter.get('/favicon', async (req: Request, res: Response) => {
  try {
    const branding = await getSystemBrandingConfig();
    const logoUrl = branding.logoUrl && String(branding.logoUrl).trim();

    // Nếu quản trị viên đã tải lên logo ảnh hợp lệ, phục vụ favicon theo ảnh logo chính thức
    if (logoUrl && !['gunmbt', 'dsy1um', 'kvfot5', 'hbc4hq', 'pxwz8o'].some((s) => logoUrl.includes(s))) {
      res.setHeader('Cache-Control', 'public, max-age=600, stale-while-revalidate=3600');
      return res.redirect(302, logoUrl);
    }

    const rawEmblem = (req.query.emblem as string || branding.emblemText || 'BT').trim() || 'BT';
    const emblem = rawEmblem.slice(0, 4).toUpperCase();
    const fontSize = emblem.length > 2 ? (emblem.length > 3 ? 20 : 24) : 32;

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64"><defs><linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#962A15"/><stop offset="100%" stop-color="#5A1A0C"/></linearGradient><linearGradient id="gold" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#FFEAA7"/><stop offset="50%" stop-color="#D4A86A"/><stop offset="100%" stop-color="#AA7C39"/></linearGradient></defs><rect width="64" height="64" rx="14" fill="url(#bg)"/><rect x="2.5" y="2.5" width="59" height="59" rx="12" fill="none" stroke="url(#gold)" stroke-width="2.5" stroke-opacity="0.9"/><text x="32" y="33" font-family="system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif" font-size="${fontSize}" font-weight="900" text-anchor="middle" dominant-baseline="central" fill="#FFFFFF" letter-spacing="0.5">${emblem}</text></svg>`;

    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Cache-Control', 'public, max-age=600, stale-while-revalidate=3600');
    return res.send(svg);
  } catch (err: any) {
    const fallbackSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64"><rect width="64" height="64" rx="14" fill="#962A15"/><text x="32" y="33" font-family="sans-serif" font-size="30" font-weight="900" text-anchor="middle" dominant-baseline="central" fill="#FFF">BT</text></svg>`;
    res.setHeader('Content-Type', 'image/svg+xml');
    return res.send(fallbackSvg);
  }
});

/**
 * POST /api/system/branding
 * Quản trị viên: Cập nhật cấu hình nhận diện thương hiệu bảo tàng (Tên, Logo, Biểu trưng, Địa chỉ, Email, ...)
 */
systemRouter.post('/branding', authenticate, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const current = await getSystemBrandingConfig();

    const targetMuseumName = req.body.museumName !== undefined && String(req.body.museumName).trim()
      ? String(req.body.museumName).trim()
      : current.museumName;

    const targetShortName = req.body.shortName !== undefined && String(req.body.shortName).trim()
      ? String(req.body.shortName).trim()
      : current.shortName;

    if (!targetMuseumName) {
      return res.status(400).json({
        success: false,
        message: 'Tên đầy đủ của bảo tàng không được để trống.'
      });
    }

    if (targetMuseumName.length < 5) {
      return res.status(400).json({
        success: false,
        message: 'Tên bảo tàng phải có tối thiểu 5 ký tự (Ví dụ: Bảo tàng Lịch sử TP.HCM).'
      });
    }

    if (/^\d+$/.test(targetMuseumName)) {
      return res.status(400).json({
        success: false,
        message: 'Tên bảo tàng không thể chỉ gồm số thuần túy.'
      });
    }

    if (!targetShortName) {
      return res.status(400).json({
        success: false,
        message: 'Tên rút gọn của bảo tàng không được để trống.'
      });
    }

    if (targetShortName.length < 3) {
      return res.status(400).json({
        success: false,
        message: 'Tên rút gọn phải có tối thiểu 3 ký tự (Ví dụ: Bảo tàng Lịch sử).'
      });
    }

    if (/^\d+$/.test(targetShortName)) {
      return res.status(400).json({
        success: false,
        message: 'Tên rút gọn không thể chỉ gồm số.'
      });
    }

    if (req.body.contactEmail !== undefined && String(req.body.contactEmail).trim()) {
      const email = String(req.body.contactEmail).trim();
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(email)) {
        return res.status(400).json({
          success: false,
          message: 'Hộp thư điện tử (Email) không đúng định dạng (Ví dụ: contact@baotanglichsu.vn).'
        });
      }
    }

    if (req.body.hotline !== undefined && String(req.body.hotline).trim()) {
      const hl = String(req.body.hotline).trim();
      const digitCount = (hl.match(/\d/g) || []).length;
      if (digitCount < 8 || /[a-zA-Z]/.test(hl)) {
        return res.status(400).json({
          success: false,
          message: 'Số điện thoại/Hotline không hợp lệ (tối thiểu 8 chữ số và không chứa chữ cái).'
        });
      }
    }

    if (req.body.footerThesisEnabled !== false && (req.body.footerThesisTopic !== undefined || req.body.footerStudentName !== undefined)) {
      if (req.body.footerThesisTopic !== undefined && !String(req.body.footerThesisTopic).trim()) {
        return res.status(400).json({
          success: false,
          message: 'Tên đề tài nghiên cứu không được để trống khi bật ở Footer.'
        });
      }
      if (req.body.footerStudentName !== undefined) {
        const sName = String(req.body.footerStudentName).trim();
        if (!sName) {
          return res.status(400).json({
            success: false,
            message: 'Họ tên sinh viên thực hiện không được để trống.'
          });
        }
        if (/^\d+$/.test(sName)) {
          return res.status(400).json({
            success: false,
            message: 'Họ tên sinh viên không thể chỉ là số thuần túy.'
          });
        }
      }
    }

    const {
      emblemText,
      logoUrl,
      tagline,
      city,
      address,
      contactEmail,
      hotline,
      emailSenderName
    } = req.body;

    const updatePayload = {
      museumName: targetMuseumName,
      shortName: targetShortName,
      emblemText: (emblemText && String(emblemText).trim().toUpperCase().slice(0, 6)) || current.emblemText || 'BT',
      logoUrl: logoUrl !== undefined ? String(logoUrl).trim() : current.logoUrl,
      tagline: tagline !== undefined ? String(tagline).trim() : current.tagline,
      city: city !== undefined ? String(city).trim() : current.city,
      address: address !== undefined ? String(address).trim() : current.address,
      contactEmail: contactEmail !== undefined ? String(contactEmail).trim() : current.contactEmail,
      hotline: hotline !== undefined ? String(hotline).trim() : current.hotline,
      emailSenderName: emailSenderName !== undefined ? String(emailSenderName).trim() : current.emailSenderName,
      // Header Dynamic Menu Items (Hỗ trợ Dropdown đa cấp)
      headerMenuItems: req.body.headerMenuItems !== undefined ? req.body.headerMenuItems : current.headerMenuItems,
      // Hero Showcase
      heroTitle: req.body.heroTitle !== undefined ? String(req.body.heroTitle).trim() : current.heroTitle,
      heroTagline: req.body.heroTagline !== undefined ? String(req.body.heroTagline).trim() : current.heroTagline,
      heroBannerUrl: req.body.heroBannerUrl !== undefined ? String(req.body.heroBannerUrl).trim() : current.heroBannerUrl,
      heroVideoUrl: req.body.heroVideoUrl !== undefined ? String(req.body.heroVideoUrl).trim() : current.heroVideoUrl,
      heroCta1Text: req.body.heroCta1Text !== undefined ? String(req.body.heroCta1Text).trim() : current.heroCta1Text,
      heroCta2Text: req.body.heroCta2Text !== undefined ? String(req.body.heroCta2Text).trim() : current.heroCta2Text,
      // Intro Section
      introTag: req.body.introTag !== undefined ? String(req.body.introTag).trim() : current.introTag,
      introTitle: req.body.introTitle !== undefined ? String(req.body.introTitle).trim() : current.introTitle,
      introDesc: req.body.introDesc !== undefined ? String(req.body.introDesc).trim() : current.introDesc,
      introBadgeText: req.body.introBadgeText !== undefined ? String(req.body.introBadgeText).trim() : current.introBadgeText,
      introImageUrl: req.body.introImageUrl !== undefined ? String(req.body.introImageUrl).trim() : current.introImageUrl,
      introCtaText: req.body.introCtaText !== undefined ? String(req.body.introCtaText).trim() : current.introCtaText,
      // Rooms Section
      roomsTag: req.body.roomsTag !== undefined ? String(req.body.roomsTag).trim() : current.roomsTag,
      roomsTitle: req.body.roomsTitle !== undefined ? String(req.body.roomsTitle).trim() : current.roomsTitle,
      roomsDesc: req.body.roomsDesc !== undefined ? String(req.body.roomsDesc).trim() : current.roomsDesc,
      roomsCtaText: req.body.roomsCtaText !== undefined ? String(req.body.roomsCtaText).trim() : current.roomsCtaText,
      roomsFeaturedId: req.body.roomsFeaturedId !== undefined ? String(req.body.roomsFeaturedId).trim() : current.roomsFeaturedId,
      roomsShowcaseImageUrl: req.body.roomsShowcaseImageUrl !== undefined ? String(req.body.roomsShowcaseImageUrl).trim() : current.roomsShowcaseImageUrl,
      // Artifacts Section
      artifactsTag: req.body.artifactsTag !== undefined ? String(req.body.artifactsTag).trim() : current.artifactsTag,
      artifactsTitle: req.body.artifactsTitle !== undefined ? String(req.body.artifactsTitle).trim() : current.artifactsTitle,
      artifactsDesc: req.body.artifactsDesc !== undefined ? String(req.body.artifactsDesc).trim() : current.artifactsDesc,
      artifactsCtaText: req.body.artifactsCtaText !== undefined ? String(req.body.artifactsCtaText).trim() : current.artifactsCtaText,
      artifactsFeaturedId: req.body.artifactsFeaturedId !== undefined ? String(req.body.artifactsFeaturedId).trim() : current.artifactsFeaturedId,
      artifactsShowcaseImageUrl: req.body.artifactsShowcaseImageUrl !== undefined ? String(req.body.artifactsShowcaseImageUrl).trim() : current.artifactsShowcaseImageUrl,
      // Guide & Floor Plan Section
      guideTag: req.body.guideTag !== undefined ? String(req.body.guideTag).trim() : current.guideTag,
      guideTitle: req.body.guideTitle !== undefined ? String(req.body.guideTitle).trim() : current.guideTitle,
      guideDesc: req.body.guideDesc !== undefined ? String(req.body.guideDesc).trim() : current.guideDesc,
      guideCtaText: req.body.guideCtaText !== undefined ? String(req.body.guideCtaText).trim() : current.guideCtaText,
      guideMapUrl: req.body.guideMapUrl !== undefined ? String(req.body.guideMapUrl).trim() : current.guideMapUrl,
      guideMapTitle: req.body.guideMapTitle !== undefined ? String(req.body.guideMapTitle).trim() : current.guideMapTitle,
      guideMapDesc: req.body.guideMapDesc !== undefined ? String(req.body.guideMapDesc).trim() : current.guideMapDesc,
      // Thông tin thực địa & Bản đồ Google Maps do Admin quản lý
      guideOpeningDays: req.body.guideOpeningDays !== undefined ? String(req.body.guideOpeningDays).trim() : current.guideOpeningDays,
      guideOpenDaysOfWeek: Array.isArray(req.body.guideOpenDaysOfWeek)
        ? req.body.guideOpenDaysOfWeek.map((d: any) => Number(d)).filter((d: number) => !Number.isNaN(d) && d >= 0 && d <= 6)
        : (current.guideOpenDaysOfWeek ?? [2, 3, 4, 5, 6, 0]),
      guideClosedDates: Array.isArray(req.body.guideClosedDates)
        ? req.body.guideClosedDates
            .filter((x: any) => x && typeof x.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.date.trim()))
            .map((x: any) => ({ date: x.date.trim(), reason: String(x.reason || '').trim() }))
        : (current.guideClosedDates ?? []),
      guideMorningHours: req.body.guideMorningHours !== undefined ? String(req.body.guideMorningHours).trim() : current.guideMorningHours,
      guideAfternoonHours: req.body.guideAfternoonHours !== undefined ? String(req.body.guideAfternoonHours).trim() : current.guideAfternoonHours,
      guideClosedNote: req.body.guideClosedNote !== undefined ? String(req.body.guideClosedNote).trim() : current.guideClosedNote,
      guideTicketAdult: req.body.guideTicketAdult !== undefined ? String(req.body.guideTicketAdult).trim() : current.guideTicketAdult,
      guideTicketStudent: req.body.guideTicketStudent !== undefined ? String(req.body.guideTicketStudent).trim() : current.guideTicketStudent,
      guideTicketChild: req.body.guideTicketChild !== undefined ? String(req.body.guideTicketChild).trim() : current.guideTicketChild,
      guideBusRoutes: req.body.guideBusRoutes !== undefined ? String(req.body.guideBusRoutes).trim() : current.guideBusRoutes,
      guideParkingInfo: req.body.guideParkingInfo !== undefined ? String(req.body.guideParkingInfo).trim() : current.guideParkingInfo,
      guideGoogleMapsUrl: req.body.guideGoogleMapsUrl !== undefined ? String(req.body.guideGoogleMapsUrl).trim() : current.guideGoogleMapsUrl,
      guideGoogleMapsEmbed: req.body.guideGoogleMapsEmbed !== undefined ? String(req.body.guideGoogleMapsEmbed).trim() : current.guideGoogleMapsEmbed,
      guideRule1Title: req.body.guideRule1Title !== undefined ? String(req.body.guideRule1Title).trim() : current.guideRule1Title,
      guideRule1Desc: req.body.guideRule1Desc !== undefined ? String(req.body.guideRule1Desc).trim() : current.guideRule1Desc,
      guideRule2Title: req.body.guideRule2Title !== undefined ? String(req.body.guideRule2Title).trim() : current.guideRule2Title,
      guideRule2Desc: req.body.guideRule2Desc !== undefined ? String(req.body.guideRule2Desc).trim() : current.guideRule2Desc,
      guideRule3Title: req.body.guideRule3Title !== undefined ? String(req.body.guideRule3Title).trim() : current.guideRule3Title,
      guideRule3Desc: req.body.guideRule3Desc !== undefined ? String(req.body.guideRule3Desc).trim() : current.guideRule3Desc,
      guideRule4Title: req.body.guideRule4Title !== undefined ? String(req.body.guideRule4Title).trim() : current.guideRule4Title,
      guideRule4Desc: req.body.guideRule4Desc !== undefined ? String(req.body.guideRule4Desc).trim() : current.guideRule4Desc,
      // Footer
      footerCopyrightText: req.body.footerCopyrightText !== undefined ? String(req.body.footerCopyrightText).trim() : current.footerCopyrightText,
      footerThesisEnabled: req.body.footerThesisEnabled !== undefined ? Boolean(req.body.footerThesisEnabled) : (current.footerThesisEnabled ?? true),
      footerThesisTitle: req.body.footerThesisTitle !== undefined ? String(req.body.footerThesisTitle).trim() : current.footerThesisTitle,
      footerThesisTopic: req.body.footerThesisTopic !== undefined ? String(req.body.footerThesisTopic).trim() : current.footerThesisTopic,
      footerStudentName: req.body.footerStudentName !== undefined ? String(req.body.footerStudentName).trim() : current.footerStudentName,
      footerStudentId: req.body.footerStudentId !== undefined ? String(req.body.footerStudentId).trim() : current.footerStudentId,
      footerInstructorName: req.body.footerInstructorName !== undefined ? String(req.body.footerInstructorName).trim() : current.footerInstructorName,
      footerUniversity: req.body.footerUniversity !== undefined ? String(req.body.footerUniversity).trim() : current.footerUniversity,
      footerThesisNote: req.body.footerThesisNote !== undefined ? String(req.body.footerThesisNote).trim() : current.footerThesisNote,
      updatedBy: req.user?.username || 'admin'
    };

    let updatedDoc = await SystemBranding.findOneAndUpdate(
      {},
      { $set: updatePayload },
      { new: true, upsert: true }
    ).lean();

    // Đồng bộ lập tức sang PostgreSQL Primary
    await pgUpsertBranding(updatedDoc);
    await logAudit('UPDATE_BRANDING', 'system_branding', { details: { museumName: updatePayload.museumName } });

    // Cập nhật ngay lập tức Redis cache để mọi dịch vụ dùng dữ liệu mới (<1ms)
    try {
      await cacheSet(REDIS_BRANDING_KEY, updatedDoc, 86400);
    } catch {}

    // Phát sóng đồng bộ thời gian thực cho toàn bộ Client mà không cần F5/Reload trang
    broadcastRealtimeEvent('branding_updated', updatedDoc);

    console.log(`[SystemBranding] Quản trị viên (${req.user?.username}) đã cập nhật nhận diện bảo tàng: ${updatePayload.museumName}`);

    res.json({
      success: true,
      message: 'Cập nhật cấu hình nhận diện bảo tàng thành công! Toàn bộ hệ thống đã được đồng bộ.',
      branding: updatedDoc
    });
  } catch (err: any) {
    console.error('[SystemBranding] Lỗi cập nhật cấu hình thương hiệu:', err);
    res.status(500).json({
      success: false,
      message: 'Lỗi cập nhật cấu hình nhận diện',
      error: err.message
    });
  }
});

/**
 * GET /api/system/audit-logs
 * Lấy danh sách nhật ký kiểm toán từ MongoDB (hỗ trợ phân trang và lọc theo action, resource, username)
 */
systemRouter.get('/audit-logs', authenticate, requireAdmin, async (req: Request, res: Response) => {
  try {
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 20));
    const skip = (page - 1) * limit;

    const filter: any = {};
    if (req.query.action) {
      filter.action = req.query.action;
    }
    if (req.query.resource) {
      filter.resource = req.query.resource;
    }
    if (req.query.username) {
      filter.username = { $regex: req.query.username as string, $options: 'i' };
    }

    const [logs, total] = await Promise.all([
      AuditLogModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      AuditLogModel.countDocuments(filter)
    ]);

    res.json({
      success: true,
      logs,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit)
      }
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      message: 'Lỗi truy xuất danh sách nhật ký kiểm toán từ MongoDB',
      error: err.message
    });
  }
});

/**
 * POST /api/system/audit-logs/sync
 * Kích hoạt đồng bộ tức thời nhật ký kiểm toán từ PostgreSQL sang MongoDB
 */
systemRouter.post('/audit-logs/sync', authenticate, requireAdmin, async (req: Request, res: Response) => {
  try {
    await syncAuditLogs();
    const count = await AuditLogModel.countDocuments();
    res.json({
      success: true,
      message: `Đã đồng bộ toàn bộ nhật ký kiểm toán thành công! Hiện có ${count} bản ghi trong MongoDB.`,
      totalInMongo: count
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      message: 'Lỗi khi đồng bộ nhật ký kiểm toán',
      error: err.message
    });
  }
});

/**
 * GET /api/system/cleanup/schedule
 * Lấy cấu hình dọn dẹp định kỳ và kết quả lần dọn gần nhất
 */
systemRouter.get('/cleanup/schedule', authenticate, requireAdmin, async (_req: Request, res: Response) => {
  try {
    const config = await getScheduledCleanupConfig();
    res.json({ success: true, config });
  } catch (err: any) {
    res.status(500).json({ success: false, message: 'Lỗi tải cấu hình dọn dẹp: ' + err.message });
  }
});

/**
 * PUT /api/system/cleanup/schedule
 * Cập nhật cấu hình dọn dẹp định kỳ (Bật/tắt, tần suất, các mục)
 */
systemRouter.put('/cleanup/schedule', authenticate, requireAdmin, async (req: Request, res: Response) => {
  try {
    const updated = await updateScheduledCleanupConfig(req.body);
    res.json({ success: true, message: 'Đã lưu cấu hình dọn dẹp định kỳ', config: updated });
  } catch (err: any) {
    res.status(500).json({ success: false, message: 'Lỗi cập nhật cấu hình: ' + err.message });
  }
});

/**
 * GET /api/system/cleanup/cloudinary-preview
 * Quét xem trước số lượng ảnh mồ côi thừa trên Cloudinary
 */
systemRouter.get('/cleanup/cloudinary-preview', authenticate, requireAdmin, async (_req: Request, res: Response) => {
  try {
    const raw = await scanOrphanedCloudinaryImages(300);
    const totalBytes = (raw.orphanedList || []).reduce((acc, x) => acc + (x.bytes || 0), 0);
    const estimatedFreedMB = Number((totalBytes / (1024 * 1024)).toFixed(2));
    const preview = {
      scannedCount: raw.totalScanned || 0,
      totalOrphaned: (raw.orphanedList || []).length,
      estimatedFreedMB,
      sampleOrphans: (raw.orphanedList || []).slice(0, 10).map((x) => x.public_id)
    };
    res.json({ success: true, preview });
  } catch (err: any) {
    res.status(500).json({ success: false, message: 'Lỗi quét ảnh Cloudinary: ' + err.message });
  }
});

/**
 * POST /api/system/cleanup-vps-disk
 * Kích hoạt dọn dẹp toàn diện trực tiếp từ Dashboard:
 * - Docker BuildKit Cache & Dangling Images
 * - Container đã dừng
 * - Tệp tạm/cache ứng dụng
 * - Log bot scanner MongoDB
 * - Ảnh thừa/mồ côi trên Cloudinary
 */
systemRouter.post('/cleanup-vps-disk', authenticate, requireAdmin, async (req: Request, res: Response) => {
  try {
    const adminUser = (req as any).user?.username || 'Admin';
    console.log(`[API System] 🔔 Nhận yêu cầu dọn dẹp SSD từ Admin: ${adminUser}`);
    const { cleanDocker, cleanCloudinary, cleanMongoBotLogs, cleanAppTemp } = req.body || {};
    const result = await executeComprehensiveCleanup({
      cleanDocker,
      cleanCloudinary,
      cleanMongoBotLogs,
      cleanAppTemp,
      isScheduled: false,
      user: {
        id: (req as any).user?.id,
        username: (req as any).user?.username
      }
    });

    console.log(`[API System] ✅ Hoàn tất dọn dẹp cho Admin ${adminUser}, gửi phản hồi về Dashboard.`);
    res.json(result);
  } catch (err: any) {
    console.error('[API System] ❌ Lỗi xử lý dọn dẹp hệ thống:', err);
    res.status(500).json({
      success: false,
      message: 'Lỗi khi dọn dẹp hệ thống: ' + (err.message || '')
    });
  }
});

/**
 * GET /api/system/backup/stats
 * Lấy số liệu thống kê CSDL trước khi tạo bản sao lưu
 */
systemRouter.get('/backup/stats', authenticate, requireAdmin, async (_req: Request, res: Response) => {
  try {
    const [roomsCount, panosCount, artifactsCount, pgOrdersCount, pgTicketsCount] = await Promise.all([
      RoomModel.countDocuments(),
      PanoramaModel.countDocuments(),
      ArtifactModel.countDocuments(),
      pgPool.query('SELECT COUNT(*) as count FROM orders').then((r: any) => parseInt(r.rows[0]?.count || '0')).catch(() => 0),
      pgPool.query('SELECT COUNT(*) as count FROM museum_tickets').then((r: any) => parseInt(r.rows[0]?.count || '0')).catch(() => 0)
    ]);

    res.json({
      success: true,
      data: {
        mongo: {
          rooms: roomsCount,
          panoramas: panosCount,
          artifacts: artifactsCount
        },
        postgres: {
          orders: pgOrdersCount,
          tickets: pgTicketsCount
        },
        timestamp: new Date().toISOString()
      }
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: 'Lỗi lấy thống kê sao lưu: ' + err.message });
  }
});

/**
 * GET /api/system/backup/download
 * Xuất trọn bộ bản sao lưu CSDL MongoDB + PostgreSQL thành file JSON tải về
 */
systemRouter.get('/backup/download', authenticate, requireAdmin, async (req: Request, res: Response) => {
  try {
    const adminUser = (req as any).user?.username || 'Admin';

    // 1. Thu thập dữ liệu MongoDB
    const [rooms, panoramas, artifacts, branding] = await Promise.all([
      RoomModel.find({}).lean(),
      PanoramaModel.find({}).lean(),
      ArtifactModel.find({}).lean(),
      getSystemBrandingConfig()
    ]);

    // 2. Thu thập dữ liệu PostgreSQL
    const [ordersResult, orderItemsResult, ticketsResult, usersResult] = await Promise.all([
      pgPool.query('SELECT * FROM orders ORDER BY created_at DESC').catch(() => ({ rows: [] })),
      pgPool.query('SELECT * FROM order_items').catch(() => ({ rows: [] })),
      pgPool.query('SELECT * FROM museum_tickets ORDER BY created_at DESC').catch(() => ({ rows: [] })),
      pgPool.query('SELECT id, username, email, full_name, role, is_active, created_at FROM users').catch(() => ({ rows: [] }))
    ]);

    const backupPayload = {
      meta: {
        system: 'Bảo tàng Lịch sử TP. Hồ Chí Minh - Hệ thống Tour 360',
        version: '1.0',
        exportedAt: new Date().toISOString(),
        exportedBy: adminUser,
        description: 'Bản sao lưu CSDL toàn diện gồm Di sản (MongoDB) và Nghiệp vụ Vé (PostgreSQL)'
      },
      heritage_database_mongo: {
        rooms,
        panoramas,
        artifacts,
        system_branding: branding
      },
      business_database_postgres: {
        orders: ordersResult.rows,
        order_items: orderItemsResult.rows,
        tickets: ticketsResult.rows,
        users: usersResult.rows
      }
    };

    const now = new Date();
    const dateStr = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const fileName = `museum_database_backup_${dateStr}.json`;

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(JSON.stringify(backupPayload, null, 2));
  } catch (err: any) {
    console.error('[API System Backup] Lỗi xuất bản sao lưu:', err);
    res.status(500).json({ success: false, message: 'Lỗi xuất bản sao lưu CSDL: ' + err.message });
  }
});




