import { Router, Response } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { authenticate, requireAdmin, AuthRequest } from './auth.js';
import { ISupportChatAttachment, SupportConversationModel } from '../models/SupportChat.js';
import { broadcastRealtimeEvent } from '../services/realtimeSync.js';
import { uploadToCloudinary } from '../services/cloudinary.js';

export const supportChatRouter = Router();

const SUPPORT_UPLOAD_DIR = path.join(process.cwd(), 'public', 'uploads', 'support_chat');
if (!fs.existsSync(SUPPORT_UPLOAD_DIR)) {
  fs.mkdirSync(SUPPORT_UPLOAD_DIR, { recursive: true });
}

const supportUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, SUPPORT_UPLOAD_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.bin';
      const safeBase = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
      cb(null, `sc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}_${safeBase}${ext}`);
    },
  }),
  limits: { fileSize: 25 * 1024 * 1024 }, // Tối đa 25MB/file để tối ưu lưu trữ & tốc độ tải
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('image/') || file.mimetype.startsWith('video/')) {
      cb(null, true);
    } else {
      cb(new Error('Chỉ hỗ trợ gửi hình ảnh (JPEG, PNG, WebP) hoặc video (MP4, WebM, MOV).'));
    }
  },
});

function getUserIdFromReq(req: AuthRequest): string {
  const u: any = req.user;
  return String(u?.id || u?._id || '');
}

function sanitizeAttachments(raw: any): ISupportChatAttachment[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item) => item && typeof item.url === 'string' && item.url.trim())
    .slice(0, 5)
    .map((item) => ({
      url: String(item.url).trim(),
      type: item.type === 'video' ? ('video' as const) : ('image' as const),
      name: item.name ? String(item.name).slice(0, 120) : undefined,
      size: typeof item.size === 'number' ? item.size : undefined,
    }));
}

function buildPreviewText(text: string, attachments: ISupportChatAttachment[]): string {
  if (text) return text.slice(0, 140);
  if (attachments.length === 0) return '';
  const hasVideo = attachments.some((a) => a.type === 'video');
  const hasImage = attachments.some((a) => a.type === 'image');
  if (hasVideo && hasImage) return '[Hình ảnh & Video]';
  if (hasVideo) return attachments.length > 1 ? `[${attachments.length} Video]` : '[Video]';
  return attachments.length > 1 ? `[${attachments.length} Hình ảnh]` : '[Hình ảnh]';
}

function paginateMessages(messages: any[] = [], limitRaw: any, beforeIdRaw: any) {
  const totalMessages = messages.length;
  const parsedLimit = Number.parseInt(String(limitRaw || '30'), 10);
  const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 100) : 30;
  const beforeId = typeof beforeIdRaw === 'string' ? beforeIdRaw.trim() : '';

  let endIndex = totalMessages;
  if (beforeId) {
    const idx = messages.findIndex((m) => String(m?.id) === beforeId);
    if (idx !== -1) {
      endIndex = idx;
    }
  }

  const startIndex = Math.max(0, endIndex - limit);
  const sliced = messages.slice(startIndex, endIndex);
  return {
    messages: sliced,
    hasMore: startIndex > 0,
    totalMessages,
  };
}

/**
 * POST /api/support-chat/upload
 * Upload tối ưu hình ảnh hoặc video cho tin nhắn hỗ trợ (tối đa 25MB)
 */
supportChatRouter.post(
  '/upload',
  authenticate,
  supportUpload.single('file'),
  async (req: AuthRequest, res: Response) => {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn tệp hình ảnh hoặc video.' });
    }
    const localFilePath = req.file.path;
    const mediaType: 'image' | 'video' = req.file.mimetype.startsWith('video/') ? 'video' : 'image';

    try {
      const result = await uploadToCloudinary(localFilePath, 'museum/support_chat');
      try {
        fs.unlinkSync(localFilePath);
      } catch {}
      return res.json({
        success: true,
        media: {
          url: result.secure_url,
          type: mediaType,
          name: req.file.originalname,
          size: result.bytes || req.file.size,
        },
      });
    } catch {
      return res.json({
        success: true,
        media: {
          url: `/uploads/support_chat/${req.file.filename}`,
          type: mediaType,
          name: req.file.originalname,
          size: req.file.size,
        },
      });
    }
  }
);

/**
 * GET /api/support-chat/my
 * Lấy lịch sử hội thoại của khách đã đăng nhập (hỗ trợ phân trang ?limit=30&before=msgId & ?peek=1)
 */
supportChatRouter.get('/my', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const userId = getUserIdFromReq(req);
    if (!userId) {
      return res.status(401).json({ success: false, message: 'Vui lòng đăng nhập để sử dụng hỗ trợ trực tuyến.' });
    }

    const isPeek = req.query.peek === '1' || req.query.peek === 'true';
    let convo: any;
    if (isPeek) {
      convo = await SupportConversationModel.findOne({ userId }).lean();
    } else {
      const existing = await SupportConversationModel.findOne({ userId }).lean();
      const hasUnreadAdminMsgs = Boolean(
        existing &&
          ((existing.unreadByUser || 0) > 0 ||
            (existing.messages || []).some((m: any) => m.senderRole === 'admin' && !m.isRead))
      );
      const now = new Date();
      convo = await SupportConversationModel.findOneAndUpdate(
        { userId },
        {
          $set: {
            unreadByUser: 0,
            'messages.$[m].isRead': true,
            'messages.$[m].readAt': now,
          },
        },
        {
          arrayFilters: [{ 'm.senderRole': 'admin', 'm.isRead': { $ne: true } }],
          returnDocument: 'after',
        }
      ).lean();

      if (hasUnreadAdminMsgs) {
        broadcastRealtimeEvent('support_chat_updated', {
          userId,
          readReceipt: true,
          readerRole: 'visitor',
        });
      }
    }

    const baseConvo = convo || {
      userId,
      userName: (req.user as any)?.fullName || (req.user as any)?.username || 'Khách tham quan',
      userEmail: (req.user as any)?.email || '',
      status: 'open',
      unreadByAdmin: 0,
      unreadByUser: 0,
      messages: [],
    };

    const paged = paginateMessages(baseConvo.messages || [], req.query.limit, req.query.before);
    return res.json({
      success: true,
      conversation: { ...baseConvo, messages: paged.messages },
      hasMore: paged.hasMore,
      totalMessages: paged.totalMessages,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Lỗi tải cuộc trò chuyện.' });
  }
});

/**
 * POST /api/support-chat/my/messages
 * Khách đã đăng nhập gửi tin nhắn (text và/hoặc hình ảnh/video) tới Quản lý bảo tàng
 */
supportChatRouter.post('/my/messages', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const userId = getUserIdFromReq(req);
    if (!userId) {
      return res.status(401).json({ success: false, message: 'Vui lòng đăng nhập để nhắn tin với Quản lý.' });
    }

    const text = String(req.body?.text || '').trim();
    const attachments = sanitizeAttachments(req.body?.attachments);
    if (!text && attachments.length === 0) {
      return res.status(400).json({ success: false, message: 'Nội dung tin nhắn hoặc tệp đính kèm không được để trống.' });
    }
    if (text.length > 2000) {
      return res.status(400).json({ success: false, message: 'Tin nhắn tối đa 2000 ký tự.' });
    }

    const u: any = req.user;
    const senderName = u?.fullName || u?.username || u?.email || 'Khách tham quan';
    const userEmail = u?.email || '';
    const now = new Date();
    const msgItem = {
      id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      senderRole: 'visitor' as const,
      senderId: userId,
      senderName,
      text,
      attachments,
      createdAt: now,
      isRead: false,
    };

    const convo = await SupportConversationModel.findOneAndUpdate(
      { userId },
      {
        $set: {
          userName: senderName,
          userEmail,
          status: 'open',
          lastMessageText: buildPreviewText(text, attachments),
          lastMessageSender: 'visitor',
          lastMessageAt: now,
          unreadByUser: 0,
        },
        $inc: { unreadByAdmin: 1 },
        $push: { messages: msgItem },
      },
      { upsert: true, returnDocument: 'after' }
    ).lean();

    broadcastRealtimeEvent('support_chat_updated', {
      userId,
      senderRole: 'visitor',
      lastMessageAt: now.toISOString(),
    });

    const paged = paginateMessages(convo?.messages || [], req.query.limit || 30, undefined);
    return res.status(201).json({
      success: true,
      message: msgItem,
      conversation: convo ? { ...convo, messages: paged.messages } : null,
      hasMore: paged.hasMore,
      totalMessages: paged.totalMessages,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Lỗi gửi tin nhắn.' });
  }
});

/**
 * GET /api/support-chat/admin/conversations
 * Admin lấy danh sách hội thoại (tối ưu projection: không tải mảng messages để load danh sách tức thì)
 */
supportChatRouter.get('/admin/conversations', authenticate, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const conversations = await SupportConversationModel.find({})
      .select('-messages')
      .sort({ lastMessageAt: -1 })
      .lean();
    const totalUnread = conversations
      .filter((c) => !c.hiddenByAdmin)
      .reduce((sum, c) => sum + (c.unreadByAdmin || 0), 0);
    return res.json({ success: true, conversations, totalUnread });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Lỗi tải danh sách tin nhắn.' });
  }
});

/**
 * GET /api/support-chat/admin/conversations/:userId
 * Admin mở xem chi tiết hội thoại (hỗ trợ phân trang ?limit=30&before=msgId & ?peek=1)
 */
supportChatRouter.get('/admin/conversations/:userId', authenticate, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const userId = String(req.params.userId || '');
    const isPeek = req.query.peek === '1' || req.query.peek === 'true';

    let convo: any;
    if (isPeek) {
      convo = await SupportConversationModel.findOne({ userId }).lean();
      if (!convo) {
        return res.status(404).json({ success: false, message: 'Không tìm thấy cuộc trò chuyện.' });
      }
    } else {
      const existing = await SupportConversationModel.findOne({ userId }).lean();
      if (!existing) {
        return res.status(404).json({ success: false, message: 'Không tìm thấy cuộc trò chuyện.' });
      }

      const hasUnreadVisitorMsgs = Boolean(
        (existing.unreadByAdmin || 0) > 0 ||
          (existing.messages || []).some((m: any) => m.senderRole === 'visitor' && !m.isRead)
      );
      const now = new Date();
      convo = await SupportConversationModel.findOneAndUpdate(
        { userId },
        {
          $set: {
            unreadByAdmin: 0,
            'messages.$[m].isRead': true,
            'messages.$[m].readAt': now,
          },
        },
        {
          arrayFilters: [{ 'm.senderRole': 'visitor', 'm.isRead': { $ne: true } }],
          returnDocument: 'after',
        }
      ).lean();

      if (hasUnreadVisitorMsgs) {
        broadcastRealtimeEvent('support_chat_updated', {
          userId,
          readReceipt: true,
          readerRole: 'admin',
        });
      }
    }

    const paged = paginateMessages(convo?.messages || [], req.query.limit, req.query.before);
    return res.json({
      success: true,
      conversation: { ...convo, messages: paged.messages },
      hasMore: paged.hasMore,
      totalMessages: paged.totalMessages,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Lỗi tải hội thoại.' });
  }
});

/**
 * POST /api/support-chat/admin/conversations/:userId/reply
 * Admin phản hồi tin nhắn (text và/hoặc hình ảnh/video) của khách hàng
 */
supportChatRouter.post('/admin/conversations/:userId/reply', authenticate, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const userId = String(req.params.userId || '');
    const text = String(req.body?.text || '').trim();
    const attachments = sanitizeAttachments(req.body?.attachments);
    if (!text && attachments.length === 0) {
      return res.status(400).json({ success: false, message: 'Nội dung phản hồi hoặc tệp đính kèm không được để trống.' });
    }

    const u: any = req.user;
    const adminId = getUserIdFromReq(req) || 'admin';
    const adminName = u?.fullName || u?.username || 'Quản lý Bảo tàng';
    const now = new Date();
    const msgItem = {
      id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      senderRole: 'admin' as const,
      senderId: adminId,
      senderName: adminName,
      text,
      attachments,
      createdAt: now,
      isRead: false,
    };

    await SupportConversationModel.updateOne(
      { userId },
      {
        $set: {
          'messages.$[m].isRead': true,
          'messages.$[m].readAt': now,
        },
      },
      {
        arrayFilters: [{ 'm.senderRole': 'visitor', 'm.isRead': { $ne: true } }],
      }
    );

    const convo = await SupportConversationModel.findOneAndUpdate(
      { userId },
      {
        $set: {
          status: 'open',
          lastMessageText: buildPreviewText(text, attachments),
          lastMessageSender: 'admin',
          lastMessageAt: now,
          unreadByAdmin: 0,
        },
        $inc: { unreadByUser: 1 },
        $push: { messages: msgItem },
      },
      {
        returnDocument: 'after',
      }
    ).lean();

    if (!convo) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy cuộc trò chuyện.' });
    }

    broadcastRealtimeEvent('support_chat_updated', {
      userId,
      senderRole: 'admin',
      lastMessageAt: now.toISOString(),
    });

    const paged = paginateMessages(convo.messages || [], req.query.limit || 30, undefined);
    return res.status(201).json({
      success: true,
      message: msgItem,
      conversation: { ...convo, messages: paged.messages },
      hasMore: paged.hasMore,
      totalMessages: paged.totalMessages,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Lỗi gửi phản hồi.' });
  }
});

/**
 * PATCH /api/support-chat/admin/conversations/:userId/status
 * Admin đánh dấu đã xử lý / mở lại hội thoại
 */
supportChatRouter.patch('/admin/conversations/:userId/status', authenticate, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const userId = String(req.params.userId || '');
    const status = req.body?.status === 'resolved' ? 'resolved' : 'open';
    const convo = await SupportConversationModel.findOneAndUpdate(
      { userId },
      { $set: { status } },
      { returnDocument: 'after' }
    ).lean();

    if (!convo) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy cuộc trò chuyện.' });
    }
    broadcastRealtimeEvent('support_chat_updated', { userId, status });
    const paged = paginateMessages(convo.messages || [], 30, undefined);
    return res.json({
      success: true,
      conversation: { ...convo, messages: paged.messages },
      hasMore: paged.hasMore,
      totalMessages: paged.totalMessages,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Không thể đổi trạng thái.' });
  }
});

/**
 * DELETE /api/support-chat/my/messages/:messageId
 * Khách tham quan xóa tin nhắn của chính mình
 */
supportChatRouter.delete('/my/messages/:messageId', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const userId = getUserIdFromReq(req);
    const messageId = String(req.params.messageId || '');
    if (!userId) {
      return res.status(401).json({ success: false, message: 'Vui lòng đăng nhập.' });
    }

    const convo = await SupportConversationModel.findOne({ userId });
    if (!convo) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy cuộc trò chuyện.' });
    }

    const target = convo.messages.find((m) => m.id === messageId);
    if (!target) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy tin nhắn.' });
    }
    if (target.senderRole !== 'visitor') {
      return res.status(403).json({ success: false, message: 'Bạn chỉ có thể xóa tin nhắn của chính mình.' });
    }

    convo.messages = convo.messages.filter((m) => m.id !== messageId);
    const last = convo.messages[convo.messages.length - 1];
    convo.lastMessageText = last ? buildPreviewText(last.text || '', last.attachments || []) : '';
    convo.lastMessageSender = last ? last.senderRole : 'visitor';
    convo.lastMessageAt = last ? last.createdAt : convo.updatedAt || new Date();
    if (!target.isRead && convo.unreadByAdmin > 0) {
      convo.unreadByAdmin = Math.max(0, convo.unreadByAdmin - 1);
    }
    await convo.save();

    broadcastRealtimeEvent('support_chat_updated', {
      userId,
      readReceipt: true,
      deletedMessageId: messageId,
    });

    const plain = convo.toObject();
    const paged = paginateMessages(plain.messages || [], req.query.limit || 30, undefined);
    return res.json({
      success: true,
      conversation: { ...plain, messages: paged.messages },
      hasMore: paged.hasMore,
      totalMessages: paged.totalMessages,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Lỗi xóa tin nhắn.' });
  }
});

/**
 * DELETE /api/support-chat/admin/conversations/:userId/messages/:messageId
 * Admin xóa một tin nhắn trong hội thoại
 */
supportChatRouter.delete('/admin/conversations/:userId/messages/:messageId', authenticate, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const userId = String(req.params.userId || '');
    const messageId = String(req.params.messageId || '');

    const convo = await SupportConversationModel.findOne({ userId });
    if (!convo) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy cuộc trò chuyện.' });
    }

    const target = convo.messages.find((m) => m.id === messageId);
    if (!target) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy tin nhắn.' });
    }

    convo.messages = convo.messages.filter((m) => m.id !== messageId);
    const last = convo.messages[convo.messages.length - 1];
    convo.lastMessageText = last ? buildPreviewText(last.text || '', last.attachments || []) : '';
    convo.lastMessageSender = last ? last.senderRole : 'visitor';
    convo.lastMessageAt = last ? last.createdAt : convo.updatedAt || new Date();
    if (!target.isRead && target.senderRole === 'admin' && convo.unreadByUser > 0) {
      convo.unreadByUser = Math.max(0, convo.unreadByUser - 1);
    }
    await convo.save();

    broadcastRealtimeEvent('support_chat_updated', {
      userId,
      readReceipt: true,
      deletedMessageId: messageId,
    });

    const plain = convo.toObject();
    const paged = paginateMessages(plain.messages || [], req.query.limit || 30, undefined);
    return res.json({
      success: true,
      conversation: { ...plain, messages: paged.messages },
      hasMore: paged.hasMore,
      totalMessages: paged.totalMessages,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Lỗi xóa tin nhắn.' });
  }
});

/**
 * PATCH /api/support-chat/admin/conversations/:userId/messages/:messageId/hide
 * Admin ẩn hoặc hiện lại một tin nhắn ở phía quản trị (không ảnh hưởng phía khách)
 */
supportChatRouter.patch('/admin/conversations/:userId/messages/:messageId/hide', authenticate, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const userId = String(req.params.userId || '');
    const messageId = String(req.params.messageId || '');
    const hidden = Boolean(req.body?.hidden);

    const convo = await SupportConversationModel.findOneAndUpdate(
      { userId },
      { $set: { 'messages.$[m].hiddenByAdmin': hidden } },
      { arrayFilters: [{ 'm.id': messageId }], returnDocument: 'after' }
    ).lean();

    if (!convo) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy cuộc trò chuyện.' });
    }

    const paged = paginateMessages(convo.messages || [], req.query.limit || 30, undefined);
    return res.json({
      success: true,
      conversation: { ...convo, messages: paged.messages },
      hasMore: paged.hasMore,
      totalMessages: paged.totalMessages,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Không thể ẩn/hiện tin nhắn.' });
  }
});

/**
 * PATCH /api/support-chat/admin/conversations/:userId/hide
 * Admin ẩn hoặc bỏ ẩn toàn bộ hội thoại của một khách vào mục "Đã ẩn"
 */
supportChatRouter.patch('/admin/conversations/:userId/hide', authenticate, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const userId = String(req.params.userId || '');
    const hidden = Boolean(req.body?.hidden);

    const convo = await SupportConversationModel.findOneAndUpdate(
      { userId },
      { $set: { hiddenByAdmin: hidden } },
      { returnDocument: 'after' }
    ).lean();

    if (!convo) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy cuộc trò chuyện.' });
    }

    const paged = paginateMessages(convo.messages || [], req.query.limit || 30, undefined);
    return res.json({
      success: true,
      conversation: { ...convo, messages: paged.messages },
      hasMore: paged.hasMore,
      totalMessages: paged.totalMessages,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Không thể ẩn/bỏ ẩn hội thoại.' });
  }
});
