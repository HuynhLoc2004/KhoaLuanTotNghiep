import { TicketTimeSlotItem } from '../types';

export interface ClosedDateEntry {
  date: string; // YYYY-MM-DD
  reason?: string;
}

export const WEEKDAY_OPTIONS: { day: number; short: string; full: string }[] = [
  { day: 1, short: 'T2', full: 'Thứ Hai' },
  { day: 2, short: 'T3', full: 'Thứ Ba' },
  { day: 3, short: 'T4', full: 'Thứ Tư' },
  { day: 4, short: 'T5', full: 'Thứ Năm' },
  { day: 5, short: 'T6', full: 'Thứ Sáu' },
  { day: 6, short: 'T7', full: 'Thứ Bảy' },
  { day: 0, short: 'CN', full: 'Chủ Nhật' },
];

export const DEFAULT_OPEN_DAYS_OF_WEEK = [2, 3, 4, 5, 6, 0];

/**
 * Chuyển chuỗi ngày YYYY-MM-DD hoặc Date sang định dạng YYYY-MM-DD theo giờ local.
 */
export function toLocalISODate(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Tạo nhãn hiển thị gọn gàng từ mảng các thứ mở cửa (vd: [2,3,4,5,6,0] -> "Thứ Ba – Chủ Nhật").
 */
export function formatOpenDaysLabel(days: number[]): string {
  const order = [1, 2, 3, 4, 5, 6, 0];
  const valid = order.filter((d) => days.includes(d));
  if (valid.length === 0) return 'Tạm đóng cả tuần';
  if (valid.length === 7) return 'Mở cửa tất cả các ngày trong tuần';
  if (valid.length === 6 && !valid.includes(1)) return 'Thứ Ba – Chủ Nhật';
  if (valid.length === 5 && !valid.includes(6) && !valid.includes(0)) return 'Thứ Hai – Thứ Sáu';
  const nameMap: Record<number, string> = {
    1: 'Thứ Hai', 2: 'Thứ Ba', 3: 'Thứ Tư', 4: 'Thứ Năm', 5: 'Thứ Sáu', 6: 'Thứ Bảy', 0: 'Chủ Nhật'
  };
  return valid.map((d) => nameMap[d]).join(', ');
}

/**
 * Chuyển chuỗi giờ HH:mm (vd: "08:00", "13:30") hoặc giờ nguyên ("8", "0") sang tổng số phút từ 00:00.
 */
export function parseTimeToMinutes(timeStr?: string): number | null {
  if (!timeStr) return null;
  const match = timeStr.trim().match(/^(\d{1,2})(?::(\d{2}))?$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = match[2] !== undefined ? Number(match[2]) : 0;
  if (Number.isNaN(hours) || Number.isNaN(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    return null;
  }
  return hours * 60 + minutes;
}

/**
 * Kiểm tra một ngày bất kỳ (hoặc hôm nay) có phải ngày nghỉ định kỳ hay ngày nghỉ lễ/đóng cửa đột xuất không.
 */
export function checkDateSchedule(
  dateOrNow: Date | string = new Date(),
  openingDaysText?: string,
  openDaysOfWeek?: number[],
  closedDates?: ClosedDateEntry[]
): { isOpenDay: boolean; reason?: 'closed_weekday' | 'holiday'; note?: string } {
  let targetDate: Date;
  let isoDate: string;

  if (typeof dateOrNow === 'string') {
    isoDate = dateOrNow.trim();
    const [y, m, d] = isoDate.split('-').map(Number);
    targetDate = new Date(y, (m || 1) - 1, d || 1);
  } else {
    targetDate = dateOrNow;
    isoDate = toLocalISODate(targetDate);
  }

  // 1. Ưu tiên kiểm tra danh sách ngày nghỉ lễ / đóng cửa riêng (YYYY-MM-DD)
  if (Array.isArray(closedDates) && closedDates.length > 0) {
    const matchedHoliday = closedDates.find((c) => c.date === isoDate);
    if (matchedHoliday) {
      return {
        isOpenDay: false,
        reason: 'holiday',
        note: matchedHoliday.reason || 'Ngày nghỉ lễ / đóng cửa theo lịch'
      };
    }
  }

  // 2. Kiểm tra thứ trong tuần từ cấu hình mảng [0..6]
  const day = targetDate.getDay();
  if (Array.isArray(openDaysOfWeek)) {
    if (!openDaysOfWeek.includes(day)) {
      const weekdayName = WEEKDAY_OPTIONS.find((w) => w.day === day)?.full || '';
      return {
        isOpenDay: false,
        reason: 'closed_weekday',
        note: `${weekdayName}: Ngày đóng cửa định kỳ`
      };
    }
    return { isOpenDay: true };
  }

  // 3. Fallback theo chuỗi văn bản nếu chưa có openDaysOfWeek
  const normalized = (openingDaysText || '').toLowerCase();
  if (normalized && normalized.includes('thứ ba') && !normalized.includes('thứ hai') && day === 1) {
    return { isOpenDay: false, reason: 'closed_weekday', note: 'Thứ Hai: Đóng cửa định kỳ' };
  }
  return { isOpenDay: true };
}

export function isOpeningDayToday(
  openingDaysText?: string,
  now: Date = new Date(),
  openDaysOfWeek?: number[],
  closedDates?: ClosedDateEntry[]
): boolean {
  return checkDateSchedule(now, openingDaysText, openDaysOfWeek, closedDates).isOpenDay;
}

export type SlotRealtimeStatus = {
  isOpen: boolean;
  reason: 'open' | 'outside_hours' | 'closed_day' | 'holiday' | 'disabled';
  label: string;
};

/**
 * Tính trạng thái Mở cửa / Đóng cửa theo thời gian thực của đồng hồ hệ thống cho từng khung giờ.
 * Nếu truyền allSlots (hoặc museumOpenNow), chỉ cần đang nằm trong 1 buổi mở cửa thì toàn bộ các buổi đang kích hoạt
 * trong ngày đều hiển thị "Đang mở cửa"; chỉ khi nằm ngoài mọi khung giờ (vd: nghỉ trưa, tối, ngày nghỉ) mới báo "Đang đóng cửa".
 */
export function getSlotRealtimeStatus(
  slot: Pick<TicketTimeSlotItem, 'openTime' | 'closeTime' | 'startTime' | 'endTime' | 'isActive'>,
  now: Date = new Date(),
  openingDaysText?: string,
  openDaysOfWeek?: number[],
  closedDates?: ClosedDateEntry[],
  allSlots?: TicketTimeSlotItem[]
): SlotRealtimeStatus {
  if (slot.isActive === false) {
    return { isOpen: false, reason: 'disabled', label: 'Tạm ngưng' };
  }

  const dayCheck = checkDateSchedule(now, openingDaysText, openDaysOfWeek, closedDates);
  if (!dayCheck.isOpenDay) {
    if (dayCheck.reason === 'holiday') {
      return { isOpen: false, reason: 'holiday', label: `Đang đóng cửa (${dayCheck.note})` };
    }
    return { isOpen: false, reason: 'closed_day', label: 'Đang đóng cửa (Ngày nghỉ)' };
  }

  if (Array.isArray(allSlots) && allSlots.length > 0) {
    const anyOpenNow = allSlots.some((s) => {
      if (s.isActive === false) return false;
      const sStart = parseTimeToMinutes(s.openTime || s.startTime);
      const sEnd = parseTimeToMinutes(s.closeTime || s.endTime);
      if (sStart === null || sEnd === null) return false;
      const cur = now.getHours() * 60 + now.getMinutes();
      return cur >= sStart && cur <= sEnd;
    });
    return anyOpenNow
      ? { isOpen: true, reason: 'open', label: 'Đang mở cửa' }
      : { isOpen: false, reason: 'outside_hours', label: 'Đang đóng cửa' };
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

  return { isOpen: false, reason: 'outside_hours', label: 'Đang đóng cửa' };
}

/**
 * Kiểm tra tại thời điểm hiện tại bảo tàng có ít nhất 1 khung giờ đang mở cửa hay không.
 */
export function isMuseumOpenNow(
  slots: TicketTimeSlotItem[],
  now: Date = new Date(),
  openingDaysText?: string,
  openDaysOfWeek?: number[],
  closedDates?: ClosedDateEntry[]
): boolean {
  if (!isOpeningDayToday(openingDaysText, now, openDaysOfWeek, closedDates)) return false;
  return slots.some((slot) => getSlotRealtimeStatus(slot, now, openingDaysText, openDaysOfWeek, closedDates).isOpen);
}

export function formatClockHHMM(now: Date = new Date()): string {
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatDateTimeVN(now: Date = new Date()): string {
  const weekday = WEEKDAY_OPTIONS.find((w) => w.day === now.getDay())?.full || '';
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yyyy = now.getFullYear();
  return `${weekday}, ${dd}/${mm}/${yyyy} • ${formatClockHHMM(now)}`;
}
