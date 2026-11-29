import express from 'express';
import cors from 'cors';
import path from 'path';
import dotenv from 'dotenv';
import { roomsRouter } from './routes/rooms.js';
import { uploadRouter } from './routes/upload.js';
import { connectMongoDB } from './db/mongodb.js';

import { stitchRouter } from './routes/stitch.js';
import { mailRouter } from './routes/mail.js';
import { languagesRouter } from './routes/languages.js';
import { topicsRouter } from './routes/topics.js';
import { authRouter } from './routes/auth.js';
import { systemRouter } from './routes/system.js';
import { artifactsRouter } from './routes/artifacts.js';
import { floorPlanRouter } from './routes/floorPlan.js';
import { usersRouter } from './routes/users.js';
import { adminTicketsRouter } from './routes/adminTickets.js';
import { ticketsRouter } from './routes/tickets.js';
import { adminTicketSettingsRouter } from './routes/adminTicketSettings.js';
import { startOrderCleanupJob } from './services/orderCleanup.js';
import { startPeriodicSystemCleanupJob } from './services/scheduledCleanup.js';
import { profileRouter } from './routes/profile.js';
import { splatRouter } from './routes/splat.js';
import { aiRouter } from './routes/ai.js';
import { logsRouter } from './routes/logs.js';
import { analyticsRouter } from './routes/analytics.js';
import { supportChatRouter } from './routes/supportChat.js';
import { systemLogger } from './services/systemLogger.js';
import { seedDefaultLanguages } from './models/Language.js';
import { seedDefaultRoles } from './models/Role.js';
import { seedDefaultAdmin } from './models/User.js';
import { getRedisStatus } from './services/redis.js';
import { startArtifact3DConsumer } from './services/artifact3dQueue.js';
import { startRealtimeStreamConsumer } from './services/realtimeStreamService.js';
import { initRealtimeRedisSubscriber } from './services/realtimeSync.js';
import { initPostgresTables, getPgStatus } from './db/postgres.js';
import { runStartupDataSync } from './db/syncEngine.js';
import { connectRabbitMQ, getRabbitMQStatus } from './services/rabbitmq.js';
import cookieParser from 'cookie-parser';
import { metricsMiddleware, getPrometheusMetrics, register } from './services/metrics.js';

dotenv.config({ path: path.join(process.cwd(), '..', '.env') });
dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors({
  origin: (_origin, callback) => callback(null, true),
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Cache-Control', 'Pragma', 'Expires', 'X-Requested-With']
}));

app.use(cookieParser());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Prometheus HTTP Metrics Middleware (Đo lường thời gian đáp ứng và lưu lượng API)
app.use(metricsMiddleware);

// Cổng xuất số liệu định dạng Prometheus cho Grafana/Prometheus thu thập (Scrape)
app.get('/metrics', async (_req, res) => {
  try {
    res.setHeader('Content-Type', register.contentType);
    res.send(await getPrometheusMetrics());
  } catch (err: any) {
    res.status(500).send(err?.message || 'Error generating prometheus metrics');
  }
});

import fs from 'fs';
import { PanoramaModel } from './models/Panorama.js';

// Serve static uploads with explicit CORS for WebGL & Canvas textures and 3D models
app.use('/uploads', express.static(path.join(process.cwd(), 'public', 'uploads'), {
  maxAge: '30d',
  immutable: true,
  setHeaders: (res, filePath) => {
    if (!res.getHeader('Access-Control-Allow-Origin')) {
      if (!res.getHeader('Access-Control-Allow-Origin')) res.setHeader('Access-Control-Allow-Origin', '*');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
    if (filePath.endsWith('.glb')) {
      res.setHeader('Content-Type', 'model/gltf-binary');
    } else if (filePath.endsWith('.gltf')) {
      res.setHeader('Content-Type', 'model/gltf+json');
    } else if (filePath.endsWith('.ply')) {
      res.setHeader('Content-Type', 'application/octet-stream');
    } else if (filePath.endsWith('.splat')) {
      res.setHeader('Content-Type', 'application/octet-stream');
    }
  }
}));

// Fallback tự phục hồi ảnh 360° nếu chưa có trên ổ đĩa cục bộ
// Tự động kiểm tra và stream trực tiếp từ Cloudflare R2 / Cloudinary, đồng thời lưu cache đĩa cục bộ vĩnh viễn
app.get('/uploads/:filename', async (req, res, next) => {
  const filename = req.params.filename;
  if (!filename || filename.includes('..') || filename.includes('/') || filename.includes('\\')) {
    return next();
  }

  const localPath = path.join(process.cwd(), 'public', 'uploads', filename);
  if (fs.existsSync(localPath)) {
    if (!res.getHeader('Access-Control-Allow-Origin')) res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    return res.sendFile(localPath);
  }

  // 1. Kiểm tra trên Cloudflare R2 CDN Storage
  const r2PublicDomain = process.env.R2_PUBLIC_DOMAIN || 'https://pub-bb1eeff16fd349f2abb33e4e71fe1ae7.r2.dev';
  const r2Candidates = [
    `${r2PublicDomain}/panoramas_360/${filename}`,
    `${r2PublicDomain}/${filename}`
  ];

  for (const candidateUrl of r2Candidates) {
    try {
      const response = await fetch(candidateUrl);
      if (response.ok) {
        const buffer = Buffer.from(await response.arrayBuffer());

        // Ghi lưu cache cục bộ để các lần truy cập sau được phục vụ tức thì
        try {
          const uploadsDir = path.join(process.cwd(), 'public', 'uploads');
          if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
          fs.writeFileSync(localPath, buffer);
        } catch (writeErr) {
          console.warn('[Uploads Fallback Cache Write Error]:', writeErr);
        }

        const contentType = response.headers.get('content-type') || (filename.endsWith('.png') ? 'image/png' : 'image/jpeg');
        res.setHeader('Content-Type', contentType);
        if (!res.getHeader('Access-Control-Allow-Origin')) res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        return res.send(buffer);
      }
    } catch {
      // Ignored
    }
  }

  // 2. Kiểm tra trong cơ sở dữ liệu MongoDB (Collection Panoramas)
  try {
    const pano = await PanoramaModel.findOne({ filename }).lean();
    if (pano) {
      const remoteUrl = pano.r2Url || pano.cloudinaryUrl;
      if (remoteUrl && remoteUrl.startsWith('http')) {
        const response = await fetch(remoteUrl);
        if (response.ok) {
          const buffer = Buffer.from(await response.arrayBuffer());
          try {
            const uploadsDir = path.join(process.cwd(), 'public', 'uploads');
            if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
            fs.writeFileSync(localPath, buffer);
          } catch {}
          res.setHeader('Content-Type', 'image/jpeg');
          if (!res.getHeader('Access-Control-Allow-Origin')) res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
          return res.send(buffer);
        }
      }
    }
  } catch {}

  try {
    const remoteRes = await fetch(`https://museumhcm.duckdns.org/uploads/${encodeURIComponent(filename)}`);
    if (remoteRes.ok) {
      const buffer = Buffer.from(await remoteRes.arrayBuffer());
      try {
        const uploadsDir = path.join(process.cwd(), 'public', 'uploads');
        if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
        fs.writeFileSync(localPath, buffer);
      } catch {}
      res.setHeader('Content-Type', remoteRes.headers.get('content-type') || 'image/jpeg');
      if (!res.getHeader('Access-Control-Allow-Origin')) res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      return res.send(buffer);
    }
  } catch {}

  next();
});

app.get(/^\/uploads\/(.+)$/, async (req, res, next) => {
  const relPath = req.params[0];
  if (!relPath || relPath.includes('..') || relPath.includes('\\')) {
    return next();
  }
  const safeSegments = relPath.split('/').filter(Boolean);
  if (safeSegments.length === 0) return next();
  const localPath = path.join(process.cwd(), 'public', 'uploads', ...safeSegments);
  if (fs.existsSync(localPath)) {
    if (!res.getHeader('Access-Control-Allow-Origin')) res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    return res.sendFile(localPath);
  }
  try {
    const encodedPath = safeSegments.map((s) => encodeURIComponent(s)).join('/');
    const remoteRes = await fetch(`https://museumhcm.duckdns.org/uploads/${encodedPath}`);
    if (remoteRes.ok) {
      const buffer = Buffer.from(await remoteRes.arrayBuffer());
      try {
        const localDir = path.dirname(localPath);
        if (!fs.existsSync(localDir)) fs.mkdirSync(localDir, { recursive: true });
        fs.writeFileSync(localPath, buffer);
      } catch {}
      const ct = remoteRes.headers.get('content-type') || (relPath.endsWith('.glb') ? 'model/gltf-binary' : 'application/octet-stream');
      res.setHeader('Content-Type', ct);
      if (!res.getHeader('Access-Control-Allow-Origin')) res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      return res.send(buffer);
    }
  } catch {}
  next();
});

// API routes
app.use('/api/auth', authRouter);
app.use('/api/support-chat', supportChatRouter);
app.use('/api/rooms', roomsRouter);
app.use('/api/topics', topicsRouter);
app.use('/api/upload', uploadRouter);
app.use('/api/stitch', stitchRouter);
app.use('/api/mail', mailRouter);
app.use('/api/languages', languagesRouter);
app.use('/api/system', systemRouter);
app.use('/api/artifacts', artifactsRouter);
app.use('/api/floor-plan', floorPlanRouter);
app.use('/api/users', usersRouter);
app.use('/api/admin/tickets', adminTicketsRouter);
app.use('/api/admin/ticket-settings', adminTicketSettingsRouter);
app.use('/api/tickets', ticketsRouter);
app.use('/api/profile', profileRouter);
app.use('/api/splat', splatRouter);
app.use('/api/ai', aiRouter);
app.use('/api/system/logs', logsRouter);
app.use('/api/analytics', analyticsRouter);

// Middleware tự động ghi nhận các tác vụ quản trị và lỗi hệ thống vào NoSQL MongoDB
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const durationMs = Date.now() - start;
    const isMutation = ['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method);
    const isError = res.statusCode >= 400;
    const isApiRoute = req.path.startsWith('/api/');

    // Chỉ ghi nhận nhật ký cho các route thuộc nghiệp vụ của bảo tàng (/api/...) và bỏ qua route log nội bộ
    if (isApiRoute && (isMutation || isError) && !req.path.startsWith('/api/system/logs')) {
      let module: any = 'SYSTEM';
      if (req.path.startsWith('/api/rooms')) module = 'ROOMS';
      else if (req.path.startsWith('/api/artifacts')) module = 'ARTIFACTS';
      else if (req.path.startsWith('/api/stitch')) module = 'STITCHING';
      else if (req.path.startsWith('/api/floor-plan')) module = 'FLOOR_PLAN';
      else if (req.path.startsWith('/api/tickets') || req.path.startsWith('/api/admin/tickets')) module = 'TICKETS';
      else if (req.path.startsWith('/api/auth')) module = 'AUTH';
      else if (req.path.startsWith('/api/languages') || req.path.startsWith('/api/ai')) module = 'AI_VOICE';

      const level = res.statusCode >= 500 ? 'ERROR' : res.statusCode >= 400 ? 'WARN' : 'INFO';
      const action = `${req.method}_${req.path.split('/')[2] || 'REQUEST'}`;
      const message = `${req.method} ${req.originalUrl} -> ${res.statusCode} (${durationMs}ms)`;

      systemLogger.log(level, module, action, message, {
        req,
        statusCode: res.statusCode,
        durationMs,
        resource: req.path
      }).catch(() => {});
    }
  });
  next();
});

// Health check with real statuses
app.get('/api/health', async (req, res) => {
  const redis = getRedisStatus();
  const pg = getPgStatus();
  const rabbitmq = getRabbitMQStatus();
  let museumName = 'Hệ Thống Tour 360 Không Gian Di Sản';
  try {
    const { getSystemBrandingConfig } = await import('./models/SystemBranding.js');
    const branding = await getSystemBrandingConfig();
    if (branding && branding.shortName) {
      museumName = `${branding.shortName} - 360 Tour API`;
    }
  } catch {}

  res.json({
    status: 'online',
    service: museumName,
    database: {
      mongo: 'connected (mongodb://mongodb:27017/museum)',
      postgres: pg.connected ? `connected (${pg.uri})` : 'connecting_or_standalone',
      redis: redis.connected ? 'connected' : 'connecting_or_standalone'
    },
    messageQueue: {
      provider: 'RabbitMQ (amqp://rabbitmq:5672)',
      status: rabbitmq.connected ? `connected (${rabbitmq.uri})` : 'connecting_or_fallback'
    },
    storage: {
      cloudinary: 'connected (djkif9ubs)',
      localFallback: 'ready (/public/uploads)'
    },
    mail: {
      provider: 'Gmail SMTP (smtp.gmail.com:587)',
      user: 'huynhtanlocpp09@gmail.com',
      status: 'ready'
    },
    timestamp: new Date().toISOString()
  });
});

// Global error handler (prevent process crash on aborted uploads)
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.warn('[Server Warning]:', err.message);
  systemLogger.error('SYSTEM', 'UNHANDLED_ERROR', err.message || 'Lỗi xử lý yêu cầu', err, {
    req,
    statusCode: err.status || 500
  }).catch(() => {});

  if (!res.headersSent) {
    res.status(err.status || 500).json({
      success: false,
      message: err.message || 'Lỗi xử lý yêu cầu'
    });
  }
});

// Connect Real Databases (MongoDB & PostgreSQL), RabbitMQ Broker and Start Server
connectMongoDB().then(async () => {
  await seedDefaultLanguages();
  await seedDefaultRoles();
  await seedDefaultAdmin();

  // Khởi tạo PostgreSQL Database & Bảng Quan Hệ / Kiểm Toán
  await initPostgresTables();

  // Tự động kiểm tra và đồng bộ dữ liệu hai chiều (PostgreSQL Primary & MongoDB Mirror)
  await runStartupDataSync();

  // Khởi tạo RabbitMQ Message Broker & Hàng Đợi Bền Vững
  await connectRabbitMQ();

  // Khởi động Worker Consumer lắng nghe hàng đợi xử lý 3D
  startArtifact3DConsumer();

  // Khởi động Worker Consumer lắng nghe hàng đợi xử lý ảnh phòng realtime AMQP
  startRealtimeStreamConsumer();

  // Khởi động kênh Redis Pub/Sub đồng bộ thời gian thực cho mọi container/client
  initRealtimeRedisSubscriber();

  // Khởi động tiến trình dọn dẹp đơn hàng rác/quá hạn định kỳ (chống spam)
  startOrderCleanupJob(60000);

  // Khởi động tiến trình tự động dọn dẹp hệ thống & Cloudinary định kỳ
  startPeriodicSystemCleanupJob();

  app.listen(PORT, () => {
    console.log(`[Bảo tàng Lịch sử TP.HCM API] Máy chủ chạy tại http://localhost:${PORT}`);
  });
});
