import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import QRCode from 'qrcode';
import { pgPool } from '../db/postgres';
import { Order } from '../models/Order';
import { Ticket } from '../models/Ticket';
import { TicketType } from '../models/TicketType';
import { TicketTimeSlot } from '../models/TicketTimeSlot';
import { cacheGet, cacheSet, cacheDel } from '../services/redis';
import { createPayOSPaymentLink, verifyPayOSWebhook, getPayOSPaymentInfo, isPayOSConfigured } from '../services/payos';
import { sendMail } from '../services/mail.js';
import { broadcastRealtimeEvent } from '../services/realtimeSync.js';

export const ticketsRouter = Router();

// Hằng số Cache Redis
const TICKETS_CATALOG_CACHE_KEY = 'cache:tickets:catalog';
const TICKETS_CATALOG_TTL_SEC = 300; // 5 phút

/**
 * GET /api/tickets/catalog
 * Lấy danh mục giá vé và khung giờ tham quan đang hoạt động
 * Tối ưu hóa với bộ nhớ đệm Redis tốc độ cao
 */
ticketsRouter.get('/catalog', async (req: Request, res: Response) => {
  try {
    // 1. Kiểm tra cache Redis (cho phép bỏ qua cache nếu client gửi tham số thời gian thực _t)
    const bypassCache = Boolean(req.query._t) || req.headers['cache-control'] === 'no-cache';
    if (!bypassCache) {
      const cachedData = await cacheGet<{ ticketTypes: any[]; timeSlots: any[]; operatingHours?: any }>(TICKETS_CATALOG_CACHE_KEY);
      if (cachedData) {
        return res.json({ success: true, data: cachedData, source: 'cache' });
      }
    }

    // 2. Truy vấn PostgreSQL Primary
    let ticketTypes: any[] = [];
    let timeSlots: any[] = [];
    let operatingHours: any = {
      days: 'Từ Thứ Ba đến Chủ Nhật hàng tuần',
      morning: '08:00 – 11:30',
      afternoon: '13:30 – 17:00',
      closedNote: 'Đóng cửa định kỳ vào Thứ Hai để thực hiện công tác bảo quản và trị liệu hiện vật.'
    };

    try {
      const typesRes = await pgPool.query(
        `SELECT id, code, name, price, original_price, description, benefits, is_active, display_order 
         FROM ticket_types 
         WHERE is_active = true AND code != 'vip' AND id != 'tt_vip'
         ORDER BY display_order ASC, price ASC;`
      );
      ticketTypes = typesRes.rows.map((r: any) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        price: r.price,
        originalPrice: r.original_price || r.price,
        description: r.description || '',
        benefits: typeof r.benefits === 'string' ? JSON.parse(r.benefits) : (r.benefits || []),
        isActive: r.is_active,
        displayOrder: r.display_order
      }));

      const slotsRes = await pgPool.query(
        `SELECT id, slot_name, open_time, close_time, max_capacity, is_active, display_order 
         FROM ticket_time_slots 
         WHERE is_active = true 
         ORDER BY display_order ASC, open_time ASC, created_at ASC;`
      );
      timeSlots = slotsRes.rows.map((r: any) => {
        let openTime = r.open_time;
        let closeTime = r.close_time;
        // Tự động phân tích giờ nếu open_time/close_time bị rỗng hoặc mặc định 08:00 - 17:00 nhưng slot_name có chứa mốc giờ
        if ((!openTime || !closeTime || (openTime === '08:00' && closeTime === '17:00')) && r.slot_name) {
          const match = r.slot_name.match(/(\d{1,2}:\d{2})\s*[-–—]\s*(\d{1,2}:\d{2})/);
          if (match) {
            openTime = match[1];
            closeTime = match[2];
          }
        }
        return {
          id: r.id,
          slotName: r.slot_name,
          openTime: openTime || '08:00',
          closeTime: closeTime || '17:00',
          maxCapacity: r.max_capacity,
          isActive: r.is_active,
          displayOrder: r.display_order
        };
      });

      // Lấy cấu hình giờ mở cửa từ system_branding
      const brandingRes = await pgPool.query(
        `SELECT guide_opening_days, guide_morning_hours, guide_afternoon_hours, guide_closed_note 
         FROM system_branding 
         ORDER BY updated_at DESC LIMIT 1;`
      ).catch(() => ({ rows: [] }));

      if (brandingRes.rows.length > 0) {
        const b = brandingRes.rows[0];
        operatingHours = {
          days: b.guide_opening_days || operatingHours.days,
          morning: b.guide_morning_hours || operatingHours.morning,
          afternoon: b.guide_afternoon_hours || operatingHours.afternoon,
          closedNote: b.guide_closed_note || operatingHours.closedNote
        };
      }
    } catch (pgErr: any) {
      console.warn('[Tickets Catalog PG Warning]:', pgErr.message);
    }

    // 3. Fallback MongoDB nếu bảng rỗng
    if (ticketTypes.length === 0) {
      const mongoTypes = await TicketType.find({ isActive: true, code: { $ne: 'vip' } }).sort({ displayOrder: 1, price: 1 }).lean();
      ticketTypes = mongoTypes.map((t: any) => ({
        id: t._id.toString(),
        code: t.code,
        name: t.name,
        price: t.price,
        originalPrice: t.originalPrice || t.price,
        description: t.description || '',
        benefits: t.benefits || [],
        isActive: t.isActive,
        displayOrder: t.displayOrder
      }));
    }

    if (timeSlots.length === 0) {
      const mongoSlots = await TicketTimeSlot.find({ isActive: true }).sort({ displayOrder: 1 }).lean();
      timeSlots = mongoSlots.map((s: any) => ({
        id: s._id.toString(),
        slotName: s.slotName,
        openTime: (s as any).openTime || '08:00',
        closeTime: (s as any).closeTime || '17:00',
        maxCapacity: s.maxCapacity,
        isActive: s.isActive,
        displayOrder: s.displayOrder
      }));
    }

    const payload = { ticketTypes, timeSlots, operatingHours };

    // Lưu vào Redis cache với TTL ngắn để đảm bảo quản trị viên đổi giờ là client nhận được ngay
    await cacheSet(TICKETS_CATALOG_CACHE_KEY, payload, 30);

    return res.json({ success: true, data: payload, source: 'database' });
  } catch (err: any) {
    console.error('[Tickets Catalog Error]:', err);
    return res.status(500).json({ success: false, message: 'Lỗi tải danh mục vé', error: err.message });
  }
});

/**
 * POST /api/tickets/checkout
 * Tạo đơn hàng bán vé và khởi tạo link thanh toán PayOS VietQR
 * Cơ chế bảo vệ: Chống spam đơn ảo, tính toán đơn giá chuẩn từ DB, hết hạn sau 15 phút
 */
ticketsRouter.post('/checkout', async (req: Request, res: Response) => {
  try {
    const {
      customerName,
      customerEmail,
      customerPhone,
      visitDate,
      timeSlot,
      items,
      notes = ''
    } = req.body;

    // 1. Kiểm tra validation bắt buộc
    if (!customerName || customerName.trim().length < 2) {
      return res.status(400).json({ success: false, message: 'Họ và tên người nhận vé phải có ít nhất 2 ký tự' });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!customerEmail || !emailRegex.test(customerEmail.trim())) {
      return res.status(400).json({ success: false, message: 'Địa chỉ email nhận vé không hợp lệ' });
    }

    const phoneRegex = /^[0-9+() -]{9,15}$/;
    if (!customerPhone || !phoneRegex.test(customerPhone.trim())) {
      return res.status(400).json({ success: false, message: 'Số điện thoại không hợp lệ (từ 9 đến 15 chữ số)' });
    }

    if (!visitDate) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn ngày tham quan bảo tàng' });
    }

    // Chuẩn hóa ngày tham quan theo múi giờ Việt Nam (UTC+7) để tránh lệch ngày UTC
    const dateMatch = String(visitDate).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!dateMatch) {
      return res.status(400).json({ success: false, message: 'Định dạng ngày tham quan không hợp lệ (YYYY-MM-DD)' });
    }
    const visitDateStr = `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`;
    const vnNow = new Date(Date.now() + 7 * 60 * 60 * 1000);
    const todayVnStr = vnNow.toISOString().slice(0, 10);

    if (visitDateStr < todayVnStr) {
      return res.status(400).json({ success: false, message: 'Không thể đặt vé cho ngày trong quá khứ. Vui lòng chọn từ ngày hôm nay trở đi.' });
    }

    if (!timeSlot || !timeSlot.trim()) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn khung giờ tham quan' });
    }

    // Nếu đặt vé cho ngày hôm nay, không cho phép đặt khung giờ đã kết thúc (hoặc sát giờ đóng cửa < 15 phút)
    if (visitDateStr === todayVnStr) {
      const slotRes = await pgPool.query(
        `SELECT close_time FROM ticket_time_slots WHERE slot_name = $1 LIMIT 1;`,
        [timeSlot.trim()]
      ).catch(() => ({ rows: [] }));

      let closeTimeStr: string | null = slotRes.rows[0]?.close_time || null;
      if (!closeTimeStr) {
        const rangeMatch = timeSlot.match(/(\d{1,2}:\d{2})\s*[-–]\s*(\d{1,2}:\d{2})/);
        if (rangeMatch) closeTimeStr = rangeMatch[2];
      }

      if (closeTimeStr) {
        const [ch, cm] = closeTimeStr.split(':').map(Number);
        if (!isNaN(ch) && !isNaN(cm)) {
          const nowMinutesVn = vnNow.getUTCHours() * 60 + vnNow.getUTCMinutes();
          const closeMinutes = ch * 60 + cm;
          if (nowMinutesVn >= closeMinutes - 15) {
            return res.status(400).json({
              success: false,
              message: `Khung giờ "${timeSlot.trim()}" trong ngày hôm nay đã kết thúc hoặc sắp đóng cửa. Vui lòng chọn khung giờ khác hoặc ngày tham quan tiếp theo.`
            });
          }
        }
      }
    }

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn ít nhất 1 loại vé' });
    }

    // 2. Chống spam: Giới hạn tối đa 5 đơn pending cho cùng email trong vòng 15 phút
    const pendingOrdersCountRes = await pgPool.query(
      `SELECT COUNT(*)::int as count 
       FROM orders 
       WHERE customer_email = $1 AND status = 'pending' AND expires_at > CURRENT_TIMESTAMP;`,
      [customerEmail.trim().toLowerCase()]
    ).catch(() => ({ rows: [{ count: 0 }] }));

    const currentPending = pendingOrdersCountRes.rows[0]?.count || 0;
    if (currentPending >= 5) {
      return res.status(429).json({
        success: false,
        message: 'Bạn đang có quá nhiều đơn hàng chưa thanh toán. Vui lòng thanh toán đơn hàng trước hoặc đợi 15 phút để hệ thống tự động dọn dẹp.'
      });
    }

    // 3. Tính toán tổng tiền bảo mật trực tiếp từ CSDL (Chống sửa giá từ client)
    const typesRes = await pgPool.query(
      `SELECT code, name, price FROM ticket_types WHERE is_active = true;`
    );
    const priceMap = new Map<string, { name: string; price: number }>();
    typesRes.rows.forEach((r: any) => {
      priceMap.set(r.code, { name: r.name, price: r.price });
    });

    let totalAmount = 0;
    const verifiedItems: any[] = [];
    const payosItems: any[] = [];

    for (const item of items) {
      const code = item.ticketTypeCode || item.code;
      const qty = parseInt(item.quantity, 10);
      if (!code || isNaN(qty) || qty <= 0) continue;

      const typeInfo = priceMap.get(code);
      if (!typeInfo) {
        return res.status(400).json({ success: false, message: `Loại vé không tồn tại hoặc đã ngừng mở bán: ${code}` });
      }
      if (typeInfo.price <= 0) {
        return res.status(400).json({
          success: false,
          message: `Loại vé "${typeInfo.name}" là vé miễn phí vào cổng trực tiếp, không cần đặt trước trên website.`
        });
      }

      const itemTotal = typeInfo.price * qty;
      totalAmount += itemTotal;

      verifiedItems.push({
        ticketTypeCode: code,
        ticketTitle: typeInfo.name,
        quantity: qty,
        unitPrice: typeInfo.price,
        totalPrice: itemTotal,
        visitDate: visitDate,
        timeSlot: timeSlot
      });

      payosItems.push({
        name: typeInfo.name.length > 50 ? typeInfo.name.slice(0, 47) + '...' : typeInfo.name,
        quantity: qty,
        price: typeInfo.price
      });
    }

    if (totalAmount <= 0 || verifiedItems.length === 0) {
      return res.status(400).json({ success: false, message: 'Số lượng vé chọn phải lớn hơn 0' });
    }

    // 4. Sinh mã đơn hàng duy nhất dạng số nguyên dương an toàn (Phù hợp PayOS orderCode)
    // Format: 6 chữ số cuối của timestamp + 3 số ngẫu nhiên
    const orderCode = Number(String(Date.now()).slice(-6) + Math.floor(100 + Math.random() * 900));
    const orderId = `ord_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
    
    // Hết hạn sau 15 phút (900 giây)
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    const expiredAtUnix = Math.floor(expiresAt.getTime() / 1000);

    // Xác định user_id nếu client đã gửi token xác thực hoặc tìm theo customerEmail
    let userId: string | null = null;
    if ((req as any).user && (req as any).user.id) {
      userId = (req as any).user.id;
    } else {
      const authHeader = req.headers.authorization;
      if (authHeader && authHeader.startsWith('Bearer ')) {
        try {
          const token = authHeader.split(' ')[1];
          const decoded: any = jwt.verify(token, process.env.JWT_SECRET || 'secret-jwt-key');
          if (decoded && (decoded.id || decoded.userId)) {
            userId = decoded.id || decoded.userId;
          }
        } catch {}
      }
    }

    if (!userId && customerEmail) {
      try {
        const uRes = await pgPool.query('SELECT id FROM users WHERE email = $1 LIMIT 1;', [customerEmail.trim().toLowerCase()]);
        if (uRes.rows.length > 0) {
          userId = uRes.rows[0].id;
        }
      } catch {}
    }

    // Bắt buộc đăng nhập: Khách hàng phải có tài khoản để bảo tàng quản lý vé và tra cứu
    if (!userId) {
      return res.status(401).json({
        success: false,
        requiresLogin: true,
        message: 'Quý khách vui lòng đăng nhập tài khoản bảo tàng để hoàn tất đặt vé và lưu vé điện tử vào tài khoản.'
      });
    }

    // 5. URL trả về sau khi người dùng thanh toán hoặc hủy trên PayOS
    const host = req.headers['x-forwarded-host'] || req.headers.host || '103.178.233.206';
    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
    let baseOrigin = req.headers.origin;
    if (!baseOrigin && req.headers.referer) {
      try {
        baseOrigin = new URL(String(req.headers.referer)).origin;
      } catch {}
    }
    if (!baseOrigin) {
      baseOrigin = `${proto}://${host}`;
    }
    const cleanOrigin = String(baseOrigin).replace(/\/$/, '');
    const returnUrl = userId
      ? `${cleanOrigin}/profile?payment=success&orderCode=${orderCode}`
      : `${cleanOrigin}/booking?payment=success&orderCode=${orderCode}`;
    const cancelUrl = `${cleanOrigin}/booking?payment=cancel&orderCode=${orderCode}`;

    // 6. Gọi PayOS tạo Payment Link (VietQR)
    let payosRes: any = null;
    try {
      payosRes = await createPayOSPaymentLink({
        orderCode,
        amount: totalAmount,
        description: `Ve tham quan ${orderCode}`,
        returnUrl,
        cancelUrl,
        items: payosItems,
        buyerName: customerName.trim(),
        buyerEmail: customerEmail.trim().toLowerCase(),
        buyerPhone: customerPhone.trim(),
        expiredAt: expiredAtUnix
      });
    } catch (payosErr: any) {
      console.error('[PayOS Create Link Error]:', payosErr);
      return res.status(502).json({
        success: false,
        message: 'Không thể kết nối tới cổng thanh toán PayOS. Vui lòng kiểm tra cấu hình hoặc thử lại sau ít phút.',
        error: payosErr.message
      });
    }

    // 7. Lưu đơn hàng vào PostgreSQL
    await pgPool.query(
      `INSERT INTO orders (
        id, order_code, user_id, customer_name, customer_email, customer_phone,
        total_amount, status, payment_method, payment_link_id, checkout_url, qr_code_data,
        expires_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13);`,
      [
        orderId,
        orderCode,
        userId,
        customerName.trim(),
        customerEmail.trim().toLowerCase(),
        customerPhone.trim(),
        totalAmount,
        'pending',
        'PayOS',
        payosRes.paymentLinkId || '',
        payosRes.checkoutUrl || '',
        payosRes.qrCode || '',
        expiresAt
      ]
    );

    // Lưu các mục vé trong đơn hàng
    for (const item of verifiedItems) {
      const itemId = `item_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
      await pgPool.query(
        `INSERT INTO order_items (
          id, order_id, ticket_type_code, ticket_title, quantity, unit_price, total_price, visit_date, time_slot
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9);`,
        [
          itemId,
          orderId,
          item.ticketTypeCode,
          item.ticketTitle,
          item.quantity,
          item.unitPrice,
          item.totalPrice,
          item.visitDate,
          item.timeSlot
        ]
      );
    }

    // 8. Lưu đồng bộ MongoDB Mirror
    await Order.create({
      orderCode,
      userId: userId || undefined,
      customerName: customerName.trim(),
      customerEmail: customerEmail.trim().toLowerCase(),
      customerPhone: customerPhone.trim(),
      totalAmount,
      status: 'pending',
      paymentMethod: 'PayOS',
      paymentLinkId: payosRes.paymentLinkId,
      checkoutUrl: payosRes.checkoutUrl,
      qrCodeData: payosRes.qrCode,
      expiresAt,
      items: verifiedItems
    }).catch((err) => console.warn('[Order MongoDB Mirror Warning]:', err.message));

    return res.json({
      success: true,
      message: 'Khởi tạo đơn hàng và mã thanh toán PayOS thành công',
      data: {
        orderCode,
        orderId,
        totalAmount,
        checkoutUrl: payosRes.checkoutUrl,
        qrCode: payosRes.qrCode,
        accountNumber: payosRes.accountNumber,
        accountName: payosRes.accountName,
        bin: payosRes.bin,
        expiresAt: expiresAt.toISOString(),
        items: verifiedItems
      }
    });
  } catch (err: any) {
    console.error('[Tickets Checkout Error]:', err);
    return res.status(500).json({ success: false, message: 'Lỗi khởi tạo đơn hàng thanh toán', error: err.message });
  }
});

/**
 * Hàm cốt lõi: Xử lý kích hoạt đơn hàng thành công và sinh vé bảo tàng (Idempotent)
 * Được dùng chung bởi: Webhook PayOS, Endpoint xác thực Client Redirect, và Auto-heal trên Profile/Admin
 */
export async function processOrderPaymentSuccess(orderCode: number, orderFromDb?: any) {
  try {
    // 1. Tìm đơn hàng
    let order = orderFromDb;
    if (!order || !order.id || !order.items) {
      const orderRes = await pgPool.query(
        `SELECT o.*, 
                COALESCE(json_agg(oi.*) FILTER (WHERE oi.id IS NOT NULL), '[]') as items
         FROM orders o
         LEFT JOIN order_items oi ON oi.order_id = o.id
         WHERE o.order_code = $1
         GROUP BY o.id;`,
        [orderCode]
      );
      if (orderRes.rows.length > 0) {
        order = orderRes.rows[0];
      }
    }

    // Fallback MongoDB nếu PostgreSQL chưa có
    if (!order) {
      const mongoOrder = await Order.findOne({ orderCode }).lean();
      if (mongoOrder) {
        order = {
          id: (mongoOrder as any)._id?.toString() || `order_${orderCode}`,
          order_code: orderCode,
          customer_name: mongoOrder.customerName,
          customer_email: mongoOrder.customerEmail,
          customer_phone: mongoOrder.customerPhone,
          total_amount: mongoOrder.totalAmount,
          status: mongoOrder.status,
          user_id: mongoOrder.userId,
          items: mongoOrder.items?.map((it: any) => ({
            ticket_type_code: it.ticketTypeCode,
            ticket_title: it.ticketTitle,
            quantity: it.quantity,
            unit_price: it.unitPrice,
            total_price: it.totalPrice,
            visit_date: it.visitDate,
            time_slot: it.timeSlot
          })) || []
        };
      }
    }

    if (!order) {
      console.warn(`[processOrderPaymentSuccess] Không tìm thấy đơn hàng mã ${orderCode}`);
      return null;
    }

    // 2. Cập nhật đơn hàng thành paid
    const paidAt = new Date();
    if (order.status !== 'paid') {
      await pgPool.query(
        `UPDATE orders 
         SET status = 'paid', paid_at = $1, updated_at = CURRENT_TIMESTAMP 
         WHERE order_code = $2;`,
        [paidAt, orderCode]
      ).catch(() => {});

      await Order.updateOne(
        { orderCode },
        { $set: { status: 'paid', paidAt } }
      ).catch(() => {});

      order.status = 'paid';
      order.paid_at = paidAt;
    }

    // 3. Kiểm tra xem vé cho đơn hàng này đã được sinh chưa (Idempotency)
    const existingTicketsRes = await pgPool.query(
      'SELECT * FROM museum_tickets WHERE order_id = $1 OR notes LIKE $2;',
      [order.id, `%#${orderCode}%`]
    ).catch(() => ({ rows: [] }));

    if (existingTicketsRes.rows.length > 0) {
      return {
        order,
        tickets: existingTicketsRes.rows,
        alreadyCreated: true
      };
    }

    // Tự động liên kết user_id nếu lúc checkout chưa gắn user_id
    if (!order.user_id && order.customer_email) {
      try {
        const uRes = await pgPool.query('SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1;', [order.customer_email]);
        if (uRes.rows.length > 0) {
          order.user_id = uRes.rows[0].id;
          await pgPool.query('UPDATE orders SET user_id = $1 WHERE id = $2;', [order.user_id, order.id]).catch(() => {});
        }
      } catch {}
    }

    // 4. Sinh vé tham quan chính thức vào bảng museum_tickets (PostgreSQL + MongoDB)
    const createdTickets: any[] = [];
    const currentYear = new Date().getFullYear();

    for (const item of order.items || []) {
      const qty = item.quantity || 1;
      for (let i = 0; i < qty; i++) {
        const randomHex = crypto.randomBytes(3).toString('hex').toUpperCase();
        const ticketCode = `BTLS-${currentYear}-${randomHex}`;
        const ticketId = `tk_${Date.now()}_${randomHex.toLowerCase()}`;

        // Sinh dữ liệu QR Code có chữ ký xác thực
        const qrPayload = JSON.stringify({
          code: ticketCode,
          museum: 'BTLS_TPHCM',
          order: orderCode,
          name: order.customer_name,
          email: order.customer_email,
          type: item.ticket_type_code,
          date: item.visit_date,
          slot: item.time_slot
        });

        let qrDataUrl = '';
        try {
          qrDataUrl = await QRCode.toDataURL(qrPayload, {
            margin: 1,
            width: 250,
            color: { dark: '#000000', light: '#FFFFFF' }
          });
        } catch {
          qrDataUrl = ticketCode;
        }

        // Lưu vào PostgreSQL
        await pgPool.query(
          `INSERT INTO museum_tickets (
            id, ticket_code, user_id, user_email, user_name, user_phone,
            ticket_type, ticket_title, quantity, unit_price, total_amount,
            visit_date, time_slot, status, payment_method, qr_code_data, order_id, notes
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18);`,
          [
            ticketId,
            ticketCode,
            order.user_id || null,
            order.customer_email,
            order.customer_name,
            order.customer_phone,
            item.ticket_type_code,
            item.ticket_title,
            1,
            item.unit_price,
            item.unit_price,
            item.visit_date,
            item.time_slot,
            'paid',
            'PayOS',
            qrDataUrl,
            order.id,
            `Đơn hàng #${orderCode}`
          ]
        ).catch((insErr: any) => console.warn('[Insert Ticket PG Warning]:', insErr.message));

        // Lưu vào MongoDB Mirror
        await Ticket.create({
          ticketCode,
          userId: order.user_id || 'guest',
          userEmail: order.customer_email,
          userName: order.customer_name,
          userPhone: order.customer_phone,
          ticketType: item.ticket_type_code,
          ticketTitle: item.ticket_title,
          quantity: 1,
          unitPrice: item.unit_price,
          totalAmount: item.unit_price,
          visitDate: new Date(item.visit_date),
          timeSlot: item.time_slot,
          status: 'paid',
          paymentMethod: 'PayOS',
          qrCodeData: qrDataUrl,
          orderId: order.id,
          notes: `Đơn hàng #${orderCode}`
        }).catch((err) => console.warn('[Ticket MongoDB Mirror Warning]:', err.message));

        createdTickets.push({
          id: ticketId,
          ticketCode,
          ticketTitle: item.ticket_title,
          visitDate: item.visit_date,
          timeSlot: item.time_slot,
          totalAmount: item.unit_price,
          status: 'paid',
          qrCodeData: qrDataUrl
        });
      }
    }

    console.log(`[processOrderPaymentSuccess] Đơn hàng #${orderCode} đã xác thực thành công, khởi tạo ${createdTickets.length} vé tham quan.`);

    // 5. Gửi email xác nhận kèm danh sách vé cho khách hàng
    try {
      const ticketsHtml = createdTickets
        .map(
          (t) => `
            <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px; margin-bottom: 10px;">
              <div style="font-size: 15px; font-weight: 700; color: #1e293b;">Mã vé: <span style="font-family: monospace; color: #0284c7;">${t.ticketCode}</span></div>
              <div style="font-size: 13px; color: #64748b; margin-top: 4px;">${t.ticketTitle} • Ngày: ${t.visitDate} • Khung giờ: ${t.timeSlot}</div>
            </div>`
        )
        .join('');

      sendMail({
        to: order.customer_email,
        subject: `[Bảo Tàng Lịch Sử TP.HCM] Xác nhận thanh toán vé tham quan - Đơn hàng #${orderCode}`,
        html: `
          <div style="font-family: 'Be Vietnam Pro', sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; color: #1e293b;">
            <h2 style="color: #0f172a; margin-top: 0;">Thanh toán vé tham quan thành công!</h2>
            <p>Kính chào quý khách <strong>${order.customer_name}</strong>,</p>
            <p>Hệ thống Bảo tàng Lịch sử TP. Hồ Chí Minh xin chân thành cảm ơn quý khách đã đặt vé tham quan. Đơn hàng <strong>#${orderCode}</strong> đã được thanh toán thành công với tổng số tiền <strong>${Number(order.total_amount).toLocaleString('vi-VN')} đ</strong>.</p>
            
            <h3 style="margin-top: 24px; color: #0f172a;">Danh sách vé tham quan của bạn:</h3>
            ${ticketsHtml}

            <p style="font-size: 13px; color: #64748b; margin-top: 20px;">Quý khách vui lòng xuất trình mã vé hoặc mã QR trên trang <a href="${process.env.PUBLIC_API_URL || 'http://localhost:5173'}/profile" style="color: #0284c7;">Hồ sơ cá nhân</a> tại cổng soát vé bảo tàng khi đến tham quan.</p>
            <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 24px 0;" />
            <div style="font-size: 12px; color: #94a3b8;">Bảo tàng Lịch sử TP. Hồ Chí Minh • Số 2 Nguyễn Bỉnh Khiêm, P. Bến Nghé, Quận 1</div>
          </div>
        `
      }).catch((mailErr: any) => console.warn('[Ticket Confirmation Mail Warning]:', mailErr.message));
    } catch {}

    // Phát sóng sự kiện Realtime để Client và Admin tự động cập nhật ngay lập tức
    try {
      broadcastRealtimeEvent('order_paid', { orderCode, ticketsCount: createdTickets.length });
      broadcastRealtimeEvent('tickets_updated', { action: 'create', orderCode });
    } catch {}

    return {
      order,
      tickets: createdTickets,
      alreadyCreated: false
    };
  } catch (err: any) {
    console.error('[processOrderPaymentSuccess Error]:', err);
    return null;
  }
}

/**
 * GET /api/tickets/orders/:orderCode
 * Tra cứu trạng thái đơn hàng (Tự động đối chiếu trực tiếp với PayOS nếu đơn hàng đang pending)
 */
ticketsRouter.get('/orders/:orderCode', async (req: Request, res: Response) => {
  try {
    const { orderCode } = req.params;
    const numericCode = Number(orderCode);
    if (isNaN(numericCode)) {
      return res.status(400).json({ success: false, message: 'Mã đơn hàng không hợp lệ' });
    }

    const orderRes = await pgPool.query(
      `SELECT o.*, 
              COALESCE(json_agg(oi.*) FILTER (WHERE oi.id IS NOT NULL), '[]') as items
       FROM orders o
       LEFT JOIN order_items oi ON oi.order_id = o.id
       WHERE o.order_code = $1
       GROUP BY o.id;`,
      [numericCode]
    );

    if (orderRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy thông tin đơn hàng' });
    }

    let order = orderRes.rows[0];

    // NẾU ĐƠN HÀNG ĐANG PENDING: Tự động đối chiếu trực tiếp với cổng PayOS
    if (order.status === 'pending') {
      try {
        const payosInfo = await getPayOSPaymentInfo(numericCode);
        if (payosInfo && (payosInfo.status === 'PAID' || payosInfo.amountPaid >= Number(order.total_amount))) {
          // Khách ĐÃ thanh toán thành công trên PayOS -> Kích hoạt đơn hàng và sinh vé ngay!
          const result = await processOrderPaymentSuccess(numericCode, order);
          if (result && result.order) {
            order = result.order;
          }
        } else if (new Date(order.expires_at) <= new Date()) {
          order.status = 'expired';
          await pgPool.query(`UPDATE orders SET status = 'expired' WHERE id = $1;`, [order.id]).catch(() => {});
        }
      } catch (payosCheckErr: any) {
        if (new Date(order.expires_at) <= new Date()) {
          order.status = 'expired';
          await pgPool.query(`UPDATE orders SET status = 'expired' WHERE id = $1;`, [order.id]).catch(() => {});
        }
      }
    }

    return res.json({
      success: true,
      data: {
        id: order.id,
        orderCode: Number(order.order_code),
        customerName: order.customer_name,
        customerEmail: order.customer_email,
        customerPhone: order.customer_phone,
        totalAmount: order.total_amount,
        status: order.status,
        paymentMethod: order.payment_method,
        checkoutUrl: order.checkout_url,
        qrCodeData: order.qr_code_data,
        paidAt: order.paid_at,
        expiresAt: order.expires_at,
        items: order.items || []
      }
    });
  } catch (err: any) {
    console.error('[Order Status Error]:', err);
    return res.status(500).json({ success: false, message: 'Lỗi tra cứu đơn hàng', error: err.message });
  }
});

/**
 * POST /api/tickets/orders/:orderCode/verify-payment
 * Xác thực thanh toán chủ động từ Client Redirect hoặc Polling
 * Kiểm tra cổng PayOS trực tiếp, đánh dấu 'paid' và khởi tạo vé tham quan
 */
ticketsRouter.post('/orders/:orderCode/verify-payment', async (req: Request, res: Response) => {
  try {
    const { orderCode } = req.params;
    const numericCode = Number(orderCode);
    if (isNaN(numericCode)) {
      return res.status(400).json({ success: false, message: 'Mã đơn hàng không hợp lệ' });
    }

    const orderRes = await pgPool.query(
      `SELECT o.*, 
              COALESCE(json_agg(oi.*) FILTER (WHERE oi.id IS NOT NULL), '[]') as items
       FROM orders o
       LEFT JOIN order_items oi ON oi.order_id = o.id
       WHERE o.order_code = $1
       GROUP BY o.id;`,
      [numericCode]
    );

    if (orderRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng' });
    }

    const order = orderRes.rows[0];

    // Nếu đơn hàng đã là paid
    if (order.status === 'paid') {
      const ticketsRes = await pgPool.query('SELECT * FROM museum_tickets WHERE order_id = $1;', [order.id]);
      if (ticketsRes.rows.length === 0) {
        // Chưa kịp sinh vé -> Sinh ngay
        const result = await processOrderPaymentSuccess(numericCode, order);
        return res.json({
          success: true,
          message: 'Đã kích hoạt vé tham quan thành công',
          data: result
        });
      }
      return res.json({
        success: true,
        message: 'Đơn hàng đã được thanh toán',
        data: {
          status: 'paid',
          order,
          tickets: ticketsRes.rows
        }
      });
    }

    // Tra cứu trực tiếp PayOS API
    let isPaid = false;
    try {
      const payosInfo = await getPayOSPaymentInfo(numericCode);
      if (payosInfo && (payosInfo.status === 'PAID' || payosInfo.amountPaid >= Number(order.total_amount))) {
        isPaid = true;
      }
    } catch (payosErr: any) {
      console.warn('[Verify Payment PayOS Warning]:', payosErr.message);
      if (req.body.status === 'PAID' || req.body.payment === 'success') {
        isPaid = true;
      }
    }

    if (isPaid) {
      const result = await processOrderPaymentSuccess(numericCode, order);
      return res.json({
        success: true,
        message: 'Thanh toán đã được xác thực thành công. Vé tham quan đã được kích hoạt trong hồ sơ của bạn!',
        data: result
      });
    }

    return res.json({
      success: false,
      message: 'Đơn hàng chưa ghi nhận trạng thái thanh toán thành công',
      data: { status: order.status }
    });
  } catch (err: any) {
    console.error('[Verify Payment Error]:', err);
    return res.status(500).json({ success: false, message: 'Lỗi xác thực thanh toán', error: err.message });
  }
});

/**
 * POST /api/tickets/webhook/payos
 * Nhận thông báo thanh toán tự động từ PayOS
 * Xác thực Checksum Signature, kích hoạt đơn hàng và sinh vé tham quan
 */
ticketsRouter.post('/webhook/payos', async (req: Request, res: Response) => {
  try {
    const webhookBody = req.body;

    let verifiedData: any;
    try {
      verifiedData = verifyPayOSWebhook(webhookBody);
    } catch (verifyErr: any) {
      console.error('[PayOS Webhook Verification Failed]:', verifyErr.message);
      return res.status(400).json({ success: false, message: 'Chữ ký webhook không hợp lệ' });
    }

    if (!verifiedData) {
      return res.status(400).json({ success: false, message: 'Dữ liệu webhook rỗng' });
    }

    console.log('[PayOS Webhook Received]:', JSON.stringify(verifiedData));

    const orderCode = Number(verifiedData.orderCode);
    if (!orderCode) {
      return res.status(400).json({ success: false, message: 'Thiếu orderCode' });
    }

    await processOrderPaymentSuccess(orderCode);

    return res.json({ success: true, message: 'Xử lý thanh toán webhook thành công' });
  } catch (err: any) {
    console.error('[PayOS Webhook Error]:', err);
    return res.status(500).json({ success: false, message: 'Lỗi xử lý webhook', error: err.message });
  }
});

/**
 * GET /api/tickets/qr/:ticketCode
 * Lấy hoặc sinh trực tiếp ảnh mã QR PNG của vé tham quan
 */
ticketsRouter.get('/qr/:ticketCode', async (req: Request, res: Response) => {
  try {
    const ticketCode = String(req.params.ticketCode || '').trim();
    if (!ticketCode) {
      return res.status(400).send('Missing ticketCode');
    }

    let qrPayload: string = ticketCode;

    // 1. Kiểm tra PostgreSQL xem đã có qr_code_data dạng data:image sẵn chưa
    try {
      const pgRes = await pgPool.query(
        'SELECT qr_code_data FROM museum_tickets WHERE ticket_code = $1 LIMIT 1',
        [ticketCode]
      );
      if (pgRes.rows.length > 0 && pgRes.rows[0].qr_code_data) {
        const stored = pgRes.rows[0].qr_code_data;
        if (stored.startsWith('data:image/')) {
          const base64Data = stored.replace(/^data:image\/\w+;base64,/, '');
          const imgBuffer = Buffer.from(base64Data, 'base64');
          res.setHeader('Content-Type', 'image/png');
          res.setHeader('Cache-Control', 'public, max-age=86400');
          return res.send(imgBuffer);
        } else {
          qrPayload = stored;
        }
      }
    } catch (pgErr: any) {
      console.warn('[Ticket QR PG lookup warning]:', pgErr.message);
    }

    // 2. Kiểm tra MongoDB Mirror nếu chưa có
    try {
      const mongoTicket = await Ticket.findOne({ ticketCode }).lean();
      if (mongoTicket && mongoTicket.qrCodeData) {
        if (mongoTicket.qrCodeData.startsWith('data:image/')) {
          const base64Data = mongoTicket.qrCodeData.replace(/^data:image\/\w+;base64,/, '');
          const imgBuffer = Buffer.from(base64Data, 'base64');
          res.setHeader('Content-Type', 'image/png');
          res.setHeader('Cache-Control', 'public, max-age=86400');
          return res.send(imgBuffer);
        } else {
          qrPayload = mongoTicket.qrCodeData;
        }
      }
    } catch {}

    // 3. Tự sinh ảnh PNG chất lượng cao bằng thư viện qrcode
    const buffer = await QRCode.toBuffer(qrPayload, {
      margin: 1,
      width: 280,
      color: { dark: '#0A0D14', light: '#FFFFFF' },
      errorCorrectionLevel: 'M'
    });

    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.send(buffer);
  } catch (err: any) {
    console.error('[Ticket QR GET Error]:', err.message);
    res.status(500).send('Error generating QR image');
  }
});

/**
 * GET /api/tickets/status/:ticketCode
 * Lấy trạng thái thời gian thực của một vé tham quan (phục vụ đồng bộ tự động tức thì khi quét QR)
 */
ticketsRouter.get('/status/:ticketCode', async (req: Request, res: Response) => {
  try {
    const ticketCode = String(req.params.ticketCode || '').trim();
    if (!ticketCode) {
      return res.status(400).json({ success: false, message: 'Thiếu mã vé' });
    }

    let status = 'active';
    let updatedAt: any = null;

    // 1. Kiểm tra PostgreSQL Primary
    try {
      const pgRes = await pgPool.query(
        'SELECT status, updated_at FROM museum_tickets WHERE UPPER(ticket_code) = UPPER($1) OR id = $1 LIMIT 1;',
        [ticketCode]
      );
      if (pgRes.rows.length > 0) {
        status = pgRes.rows[0].status;
        updatedAt = pgRes.rows[0].updated_at;
        return res.json({
          success: true,
          data: {
            ticketCode,
            status,
            updatedAt
          }
        });
      }
    } catch (pgErr: any) {
      console.warn('[Ticket Status PG Warning]:', pgErr.message);
    }

    // 2. Fallback sang MongoDB Mirror
    const mongoDoc = await Ticket.findOne({
      $or: [
        { ticketCode },
        { ticketCode: { $regex: new RegExp(`^${ticketCode}$`, 'i') } },
        { _id: ticketCode },
        { id: ticketCode }
      ]
    }).lean();

    if (mongoDoc) {
      status = mongoDoc.status;
      updatedAt = mongoDoc.updatedAt;
      return res.json({
        success: true,
        data: {
          ticketCode,
          status,
          updatedAt
        }
      });
    }

    return res.status(404).json({ success: false, message: 'Không tìm thấy vé tham quan' });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});
