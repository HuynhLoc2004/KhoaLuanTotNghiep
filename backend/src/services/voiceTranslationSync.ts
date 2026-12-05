import path from 'path';
import fs from 'fs';
import { Room } from '../models/Room.js';
import { ArtifactModel } from '../models/Artifact.js';
import { pgUpsertRoom, pgUpsertArtifact } from '../db/syncEngine.js';
import { cacheDel } from './redis.js';
import { broadcastRealtimeEvent } from './realtimeSync.js';

export interface LanguageSyncProgress {
  langCode: string;
  status: 'idle' | 'running' | 'completed' | 'failed';
  total: number;
  completed: number;
  roomsDone: number;
  artifactsDone: number;
  skipped: number;
  errors: number;
  startedAt?: string;
  finishedAt?: string;
  message: string;
}

const syncJobs = new Map<string, LanguageSyncProgress>();

export function getLanguageSyncStatus(langCode: string): LanguageSyncProgress {
  const clean = langCode.toLowerCase().trim();
  return (
    syncJobs.get(clean) || {
      langCode: clean,
      status: 'idle',
      total: 0,
      completed: 0,
      roomsDone: 0,
      artifactsDone: 0,
      skipped: 0,
      errors: 0,
      message: 'Chưa đồng bộ'
    }
  );
}

export function mapToGoogleTtsLang(langCode: string): string {
  const cleanLang = (langCode || 'vi').toLowerCase().trim();
  if (cleanLang.startsWith('vi')) return 'vi';
  if (cleanLang.startsWith('en')) return 'en';
  if (cleanLang.startsWith('ja')) return 'ja';
  if (cleanLang.startsWith('th')) return 'th';
  if (cleanLang.startsWith('fr')) return 'fr';
  if (cleanLang.startsWith('zh')) return 'zh-CN';
  if (cleanLang.startsWith('ko')) return 'ko';
  if (cleanLang.startsWith('de')) return 'de';
  if (cleanLang.startsWith('es')) return 'es';
  if (cleanLang.startsWith('ru')) return 'ru';
  if (cleanLang.startsWith('it')) return 'it';
  if (cleanLang.startsWith('id')) return 'id';
  if (cleanLang.startsWith('ms')) return 'ms';
  if (cleanLang.startsWith('pt')) return 'pt';
  if (cleanLang.startsWith('ar')) return 'ar';
  if (cleanLang.startsWith('hi')) return 'hi';
  if (cleanLang.startsWith('nl')) return 'nl';
  if (cleanLang.startsWith('pl')) return 'pl';
  if (cleanLang.startsWith('sv')) return 'sv';
  if (cleanLang.startsWith('tr')) return 'tr';
  if (cleanLang.startsWith('el')) return 'el';
  if (cleanLang.startsWith('km')) return 'km';
  if (cleanLang.startsWith('lo')) return 'lo';
  return cleanLang.substring(0, 2);
}

/**
 * Tách kịch bản thành các đoạn <= 140 ký tự theo dấu câu (thuật toán chuẩn Google TTS)
 */
export function splitTextIntoTtsChunks(str: string, maxLen = 140): string[] {
  const sentences = str.match(/[^.!?\n。！？]+[.!?\n。！？]*/g) || [str];
  const chunks: string[] = [];
  let currentChunk = '';

  for (const s of sentences) {
    const trimmed = s.trim();
    if (!trimmed) continue;
    if ((currentChunk + ' ' + trimmed).trim().length <= maxLen) {
      currentChunk = (currentChunk + ' ' + trimmed).trim();
    } else {
      if (currentChunk) chunks.push(currentChunk);
      if (trimmed.length > maxLen) {
        const words = trimmed.split(/\s+/);
        let sub = '';
        for (const w of words) {
          if (w.length > maxLen) {
            if (sub) {
              chunks.push(sub);
              sub = '';
            }
            for (let k = 0; k < w.length; k += maxLen) {
              chunks.push(w.slice(k, k + maxLen));
            }
          } else if ((sub + ' ' + w).trim().length <= maxLen) {
            sub = (sub + ' ' + w).trim();
          } else {
            if (sub) chunks.push(sub);
            sub = w;
          }
        }
        currentChunk = sub;
      } else {
        currentChunk = trimmed;
      }
    }
  }
  if (currentChunk) chunks.push(currentChunk);
  return chunks.length > 0 ? chunks : [str.substring(0, maxLen)];
}

async function fetchTtsChunkWithFallback(chunkText: string, googleLang: string): Promise<Buffer | null> {
  const endpoints = [
    `https://translate.google.com/translate_tts?ie=UTF-8&tl=${encodeURIComponent(googleLang)}&client=tw-ob&q=${encodeURIComponent(chunkText)}`,
    `https://translate.googleapis.com/translate_tts?ie=UTF-8&tl=${encodeURIComponent(googleLang)}&client=gtx&q=${encodeURIComponent(chunkText)}`,
    `https://translate.google.com.vn/translate_tts?ie=UTF-8&tl=${encodeURIComponent(googleLang)}&client=tw-ob&q=${encodeURIComponent(chunkText)}`
  ];

  for (const ttsUrl of endpoints) {
    try {
      const fetchAudio = await fetch(ttsUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
          'Referer': 'https://translate.google.com/'
        },
        signal: AbortSignal.timeout(7000)
      });
      if (fetchAudio.ok) {
        const arrayBuf = await fetchAudio.arrayBuffer();
        if (arrayBuf.byteLength > 100) {
          return Buffer.from(arrayBuf);
        }
      }
    } catch {
      // Fallback sang endpoint tiếp theo
    }
  }
  return null;
}

/**
 * Tổng hợp file .MP3 tĩnh từ Google TTS với xử lý song song theo lô (giữ nguyên thứ tự các đoạn)
 */
export async function synthesizeStaticMp3File(
  text: string,
  langCode: string,
  slugPrefix: string
): Promise<{ audioUrl: string; filename: string; duration: number }> {
  const cleanLang = langCode.toLowerCase().trim();
  const googleLang = mapToGoogleTtsLang(cleanLang);
  const safeSlug = slugPrefix.toLowerCase().replace(/[^a-z0-9_-]/g, '_');

  const audioDir = path.join(process.cwd(), 'public', 'uploads', 'audio');
  if (!fs.existsSync(audioDir)) {
    fs.mkdirSync(audioDir, { recursive: true });
  }

  const filename = `voice_${safeSlug}_${cleanLang}_${Date.now()}.mp3`;
  const filePath = path.join(audioDir, filename);

  const textChunks = splitTextIntoTtsChunks(text, 140).filter((c) => c.trim().length > 0);
  const orderedBuffers: Array<Buffer | null> = new Array(textChunks.length).fill(null);

  const CONCURRENCY = 4;
  for (let i = 0; i < textChunks.length; i += CONCURRENCY) {
    const batch = textChunks.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (chunk, offset) => {
        const buf = await fetchTtsChunkWithFallback(chunk.trim(), googleLang);
        orderedBuffers[i + offset] = buf;
      })
    );
  }

  const validBuffers = orderedBuffers.filter((b): b is Buffer => b !== null);
  if (validBuffers.length === 0) {
    throw new Error(`Không thể kết nối dịch vụ Google TTS cho ngôn ngữ [${cleanLang.toUpperCase()}].`);
  }

  fs.writeFileSync(filePath, Buffer.concat(validBuffers));
  return {
    audioUrl: `/uploads/audio/${filename}`,
    filename,
    duration: Math.max(5, Math.round(text.length / 15))
  };
}

function hasValidAudioFile(audioUrl?: string): boolean {
  if (!audioUrl || typeof audioUrl !== 'string' || !audioUrl.trim()) return false;
  const trimmed = audioUrl.trim();
  if (trimmed.startsWith('/uploads/')) {
    const localPath = path.join(process.cwd(), 'public', trimmed);
    return fs.existsSync(localPath);
  }
  return trimmed.startsWith('http');
}

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  let index = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      const curr = index++;
      await worker(items[curr]);
    }
  });
  await Promise.all(workers);
}

/**
 * Chạy tiến trình nền đồng bộ dịch đa ngôn ngữ (NMT + Heritage Glossary) & sinh file .MP3 Voice AI
 * cho toàn bộ Gian phòng (Rooms) và Cổ vật (Artifacts) sang ngôn ngữ mới được bật/tạo.
 */
export function startLanguageSyncJob(
  langCode: string,
  translateFn: (text: string, targetLang: string) => Promise<string>,
  glossaryFn: (text: string, targetLang: string) => string,
  force = false
): LanguageSyncProgress {
  const cleanLang = langCode.toLowerCase().trim();
  const existing = syncJobs.get(cleanLang);
  if (existing && existing.status === 'running') {
    return existing;
  }

  if (cleanLang === 'vi') {
    const done: LanguageSyncProgress = {
      langCode: cleanLang,
      status: 'completed',
      total: 0,
      completed: 0,
      roomsDone: 0,
      artifactsDone: 0,
      skipped: 0,
      errors: 0,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      message: 'Tiếng Việt là ngôn ngữ gốc mặc định.'
    };
    syncJobs.set(cleanLang, done);
    return done;
  }

  const progress: LanguageSyncProgress = {
    langCode: cleanLang,
    status: 'running',
    total: 0,
    completed: 0,
    roomsDone: 0,
    artifactsDone: 0,
    skipped: 0,
    errors: 0,
    startedAt: new Date().toISOString(),
    message: `Đang khởi tạo đồng bộ dịch & Voice AI cho [${cleanLang.toUpperCase()}]...`
  };
  syncJobs.set(cleanLang, progress);

  (async () => {
    try {
      const [rooms, artifacts] = await Promise.all([
        Room.find().sort({ orderIndex: 1 }),
        ArtifactModel.find().sort({ orderIndex: 1 })
      ]);

      progress.total = rooms.length + artifacts.length;
      progress.message = `Đang dịch & tạo Voice AI cho ${rooms.length} gian phòng và ${artifacts.length} cổ vật...`;

      // 1. Đồng bộ toàn bộ Gian phòng
      await runWithConcurrency(rooms, 3, async (room: any) => {
        try {
          const existingTrans = room.translations?.get ? room.translations.get(cleanLang) : room.translations?.[cleanLang];
          if (!force && existingTrans?.narrationScript && hasValidAudioFile(existingTrans?.audioUrl)) {
            progress.skipped += 1;
            progress.roomsDone += 1;
            progress.completed += 1;
            return;
          }

          const baseScript = (room.narrationScript || room.aiScript || '').trim() ||
            `Kính chào quý khách đến với ${room.name} tại Bảo tàng Lịch sử TP.HCM. ${room.description || ''}`.trim();

          const [tName, tPeriod, tCategory, tDesc, tScript] = await Promise.all([
            room.name ? translateFn(room.name, cleanLang).then((s) => glossaryFn(s, cleanLang)) : Promise.resolve(''),
            room.period ? translateFn(room.period, cleanLang).then((s) => glossaryFn(s, cleanLang)) : Promise.resolve(''),
            room.category ? translateFn(room.category, cleanLang).then((s) => glossaryFn(s, cleanLang)) : Promise.resolve(''),
            room.description ? translateFn(room.description, cleanLang).then((s) => glossaryFn(s, cleanLang)) : Promise.resolve(''),
            baseScript ? translateFn(baseScript, cleanLang).then((s) => glossaryFn(s, cleanLang)) : Promise.resolve('')
          ]);

          let audioUrl = existingTrans?.audioUrl || '';
          if (tScript && (force || !hasValidAudioFile(audioUrl))) {
            const ttsRes = await synthesizeStaticMp3File(tScript, cleanLang, `room_${room.code || room.id}`);
            audioUrl = ttsRes.audioUrl;
          }

          const transPayload = {
            name: tName || room.name,
            period: tPeriod || room.period,
            category: tCategory || room.category,
            description: tDesc || room.description,
            narrationScript: tScript || baseScript,
            audioUrl
          };

          if (room.translations instanceof Map) {
            room.translations.set(cleanLang, transPayload);
          } else {
            room.translations = { ...(room.translations || {}), [cleanLang]: transPayload };
          }
          room.markModified('translations');
          await room.save();
          await pgUpsertRoom(room.toObject ? room.toObject() : room);

          progress.roomsDone += 1;
        } catch (err: any) {
          console.warn(`[VoiceSync Room ${room.id} -> ${cleanLang}]:`, err?.message || err);
          progress.errors += 1;
        } finally {
          progress.completed += 1;
        }
      });

      // 2. Đồng bộ toàn bộ Cổ vật 3D
      await runWithConcurrency(artifacts, 3, async (art: any) => {
        try {
          const existingTrans = art.translations?.[cleanLang];
          if (!force && existingTrans?.narrationScript && hasValidAudioFile(existingTrans?.audioNarrationUrl)) {
            progress.skipped += 1;
            progress.artifactsDone += 1;
            progress.completed += 1;
            return;
          }

          const baseScript = (art.narrationScript || '').trim() ||
            `Giới thiệu hiện vật ${art.name} (${art.period || 'di sản'}). ${art.description || ''}`.trim();

          const [tName, tPeriod, tCategory, tOrigin, tDesc, tScript] = await Promise.all([
            art.name ? translateFn(art.name, cleanLang).then((s) => glossaryFn(s, cleanLang)) : Promise.resolve(''),
            art.period ? translateFn(art.period, cleanLang).then((s) => glossaryFn(s, cleanLang)) : Promise.resolve(''),
            art.category ? translateFn(art.category, cleanLang).then((s) => glossaryFn(s, cleanLang)) : Promise.resolve(''),
            art.origin ? translateFn(art.origin, cleanLang).then((s) => glossaryFn(s, cleanLang)) : Promise.resolve(''),
            art.description ? translateFn(art.description, cleanLang).then((s) => glossaryFn(s, cleanLang)) : Promise.resolve(''),
            baseScript ? translateFn(baseScript, cleanLang).then((s) => glossaryFn(s, cleanLang)) : Promise.resolve('')
          ]);

          let audioNarrationUrl = existingTrans?.audioNarrationUrl || '';
          if (tScript && (force || !hasValidAudioFile(audioNarrationUrl))) {
            const ttsRes = await synthesizeStaticMp3File(tScript, cleanLang, `art_${art.code || art.id}`);
            audioNarrationUrl = ttsRes.audioUrl;
          }

          const transPayload = {
            name: tName || art.name,
            period: tPeriod || art.period,
            category: tCategory || art.category,
            origin: tOrigin || art.origin,
            description: tDesc || art.description,
            narrationScript: tScript || baseScript,
            audioNarrationUrl
          };

          art.translations = { ...(art.translations || {}), [cleanLang]: transPayload };
          art.markModified('translations');
          await art.save();
          await pgUpsertArtifact(art.toObject ? art.toObject() : art);

          progress.artifactsDone += 1;
        } catch (err: any) {
          console.warn(`[VoiceSync Artifact ${art.id} -> ${cleanLang}]:`, err?.message || err);
          progress.errors += 1;
        } finally {
          progress.completed += 1;
        }
      });

      await cacheDel('cache:rooms:all');
      await cacheDel('cache:artifacts:all');
      broadcastRealtimeEvent('rooms_updated', { langCode: cleanLang });
      broadcastRealtimeEvent('artifacts_updated', { langCode: cleanLang });

      progress.status = 'completed';
      progress.finishedAt = new Date().toISOString();
      progress.message = `Hoàn tất đồng bộ [${cleanLang.toUpperCase()}]: ${progress.roomsDone} phòng, ${progress.artifactsDone} cổ vật (bỏ qua ${progress.skipped} mục đã có sẵn${progress.errors > 0 ? `, ${progress.errors} lỗi` : ''}).`;
      console.log('[VoiceSync]', progress.message);
    } catch (err: any) {
      progress.status = 'failed';
      progress.finishedAt = new Date().toISOString();
      progress.message = `Lỗi đồng bộ [${cleanLang.toUpperCase()}]: ${err?.message || err}`;
      console.error('[VoiceSync Error]:', err);
    }
  })();

  return progress;
}
