import { TicketTimeSlotItem } from '../types';

/**
 * Chuyển chuỗi giờ HH:mm (vd: "08:00", "13:30") sang tổng số phút từ 00:00.
 */
export function parseTimeToMinutes(timeStr?: string): number | null {
  if (!timeStr) return null;
  const match = timeStr.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (Number.isNaN(hours) || Number.isNaN(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    return null;
  }
  return hours * 60 + minutes;
}

/**
 * Kiểm tra hôm nay có nằm trong lịch mở cửa theo tuần (vd: "Thứ Ba – Chủ Nhật" -> nghỉ Thứ Hai).
 */
export function isOpeningDayToday(openingDaysText?: string, now: Date = new Date()): boolean {
  const day = now.getDay(); // 0 = CN, 1 = T2, ..., 6 = T7
  const normalized = (openingDaysText || '').toLowerCase();
  if (!normalized) return true;
  if (normalized.includes('mỗi ngày') || normalized.includes('hàng ngày') || normalized.includes('cả tuần')) {
    return true;
  }
  if (normalized.includes('thứ ba') && !normalized.includes('thứ hai') && day === 1) {
    return false;
  }
  return true;
}

export type SlotRealtimeStatus = {
  isOpen: boolean;
  reason: 'open' | 'outside_hours' | 'closed_day' | 'disabled';
  label: string;
};

/**
 * Tính trạng thái Mở cửa / Đóng cửa theo thời gian thực của đồng hồ hệ thống cho từng khung giờ.
 */
export function getSlotRealtimeStatus(
  slot: Pick<TicketTimeSlotItem, 'openTime' | 'closeTime' | 'startTime' | 'endTime' | 'isActive'>,
  now: Date = new Date(),
  openingDaysText?: string
): SlotRealtimeStatus {
  if (slot.isActive === false) {
    return { isOpen: false, reason: 'disabled', label: 'Tạm ngưng' };
  }

  if (!isOpeningDayToday(openingDaysText, now)) {
    return { isOpen: false, reason: 'closed_day', label: 'Đang đóng cửa (Ngày nghỉ)' };
  }

  const startMins = parseTimeToMinutes(slot.openTime || slot.startTime);
  const endMins = parseTimeToMinutes(slot.closeTime || slot.endTime);

  if (startMins !== null && endMins !== null) {
    const currentMins = now.getHours() * 60 + now.getMinutes();
    if (currentMins >= startMins && currentMins <= endMins) {
      return { isOpen: true, reason: 'open', label: 'Đang mở cửa' };
    }
    return { isOpen: false, reason: 'outside_hours', label: 'Đang đóng cửa' };
  }

  return { isOpen: true, reason: 'open', label: 'Đang mở cửa' };
}

/**
 * Kiểm tra tại thời điểm hiện tại bảo tàng có ít nhất 1 khung giờ đang mở cửa hay không.
 */
export function isMuseumOpenNow(
  slots: TicketTimeSlotItem[],
  now: Date = new Date(),
  openingDaysText?: string
): boolean {
  if (!isOpeningDayToday(openingDaysText, now)) return false;
  return slots.some((slot) => getSlotRealtimeStatus(slot, now, openingDaysText).isOpen);
}

export function formatClockHHMM(now: Date = new Date()): string {
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}
