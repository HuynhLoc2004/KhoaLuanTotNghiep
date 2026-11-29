import { Router, Response } from 'express';
import { authenticate, requireAdmin, AuthRequest } from './auth.js';
import { SupportConversationModel } from '../models/SupportChat.js';
import { broadcastRealtimeEvent } from '../services/realtimeSync.js';

export const supportChatRouter = Router();

function getUserIdFromReq(req: AuthRequest): string {
  const u: any = req.user;
  return String(u?.id || u?._id || '');
}

/**
 * GET /api/support-chat/my
 * Lấy lịch sử hội thoại của khách đã đăng nhập với Quản lý bảo tàng (và đánh dấu đã đọc phía khách)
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

    return res.json({
      success: true,
      conversation: convo || {
        userId,
        userName: (req.user as any)?.fullName || (req.user as any)?.username || 'Khách tham quan',
        userEmail: (req.user as any)?.email || '',
        status: 'open',
        unreadByAdmin: 0,
        unreadByUser: 0,
        messages: [],
      },
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Lỗi tải cuộc trò chuyện.' });
  }
});

/**
 * POST /api/support-chat/my/messages
 * Khách đã đăng nhập gửi tin nhắn tới Quản lý bảo tàng
 */
supportChatRouter.post('/my/messages', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const userId = getUserIdFromReq(req);
    if (!userId) {
      return res.status(401).json({ success: false, message: 'Vui lòng đăng nhập để nhắn tin với Quản lý.' });
    }

    const text = String(req.body?.text || '').trim();
    if (!text) {
      return res.status(400).json({ success: false, message: 'Nội dung tin nhắn không được để trống.' });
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
          lastMessageText: text.slice(0, 140),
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

    return res.status(201).json({ success: true, message: msgItem, conversation: convo });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Lỗi gửi tin nhắn.' });
  }
});

/**
 * GET /api/support-chat/admin/conversations
 * Admin lấy danh sách toàn bộ hội thoại hỗ trợ khách hàng
 */
supportChatRouter.get('/admin/conversations', authenticate, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const conversations = await SupportConversationModel.find({})
      .sort({ lastMessageAt: -1 })
      .lean();
    const totalUnread = conversations.reduce((sum, c) => sum + (c.unreadByAdmin || 0), 0);
    return res.json({ success: true, conversations, totalUnread });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Lỗi tải danh sách tin nhắn.' });
  }
});

/**
 * GET /api/support-chat/admin/conversations/:userId
 * Admin mở xem chi tiết hội thoại và đánh dấu đã đọc
 */
supportChatRouter.get('/admin/conversations/:userId', authenticate, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const userId = String(req.params.userId || '');
    const isPeek = req.query.peek === '1' || req.query.peek === 'true';

    if (isPeek) {
      const convo = await SupportConversationModel.findOne({ userId }).lean();
      if (!convo) {
        return res.status(404).json({ success: false, message: 'Không tìm thấy cuộc trò chuyện.' });
      }
      return res.json({ success: true, conversation: convo });
    }

    const existing = await SupportConversationModel.findOne({ userId }).lean();
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy cuộc trò chuyện.' });
    }

    const hasUnreadVisitorMsgs = Boolean(
      (existing.unreadByAdmin || 0) > 0 ||
        (existing.messages || []).some((m: any) => m.senderRole === 'visitor' && !m.isRead)
    );
    const now = new Date();
    const convo = await SupportConversationModel.findOneAndUpdate(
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

    return res.json({ success: true, conversation: convo });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Lỗi tải hội thoại.' });
  }
});

/**
 * POST /api/support-chat/admin/conversations/:userId/reply
 * Admin phản hồi tin nhắn của khách hàng
 */
supportChatRouter.post('/admin/conversations/:userId/reply', authenticate, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const userId = String(req.params.userId || '');
    const text = String(req.body?.text || '').trim();
    if (!text) {
      return res.status(400).json({ success: false, message: 'Nội dung phản hồi không được để trống.' });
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
      createdAt: now,
      isRead: false,
    };

    const convo = await SupportConversationModel.findOneAndUpdate(
      { userId },
      {
        $set: {
          status: 'open',
          lastMessageText: text.slice(0, 140),
          lastMessageSender: 'admin',
          lastMessageAt: now,
          unreadByAdmin: 0,
          'messages.$[m].isRead': true,
          'messages.$[m].readAt': now,
        },
        $inc: { unreadByUser: 1 },
        $push: { messages: msgItem },
      },
      {
        arrayFilters: [{ 'm.senderRole': 'visitor', 'm.isRead': { $ne: true } }],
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

    return res.status(201).json({ success: true, message: msgItem, conversation: convo });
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
    return res.json({ success: true, conversation: convo });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'Lỗi cập nhật trạng thái.' });
  }
});
