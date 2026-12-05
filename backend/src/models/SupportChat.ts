import mongoose, { Schema, Document } from 'mongoose';

export interface ISupportChatAttachment {
  url: string;
  type: 'image' | 'video';
  name?: string;
  size?: number;
}

export interface ISupportChatMessage {
  id: string;
  senderRole: 'visitor' | 'admin';
  senderId: string;
  senderName: string;
  text: string;
  attachments?: ISupportChatAttachment[];
  createdAt: Date;
  isRead?: boolean;
  readAt?: Date;
  hiddenByAdmin?: boolean;
}

export interface ISupportConversation extends Document {
  userId: string;
  userName: string;
  userEmail: string;
  status: 'open' | 'resolved';
  hiddenByAdmin?: boolean;
  unreadByAdmin: number;
  unreadByUser: number;
  lastMessageText: string;
  lastMessageSender: 'visitor' | 'admin';
  lastMessageAt: Date;
  messages: ISupportChatMessage[];
  createdAt: Date;
  updatedAt: Date;
}

const SupportChatAttachmentSchema = new Schema<ISupportChatAttachment>(
  {
    url: { type: String, required: true },
    type: { type: String, enum: ['image', 'video'], required: true },
    name: { type: String },
    size: { type: Number },
  },
  { _id: false }
);

const SupportChatMessageSchema = new Schema<ISupportChatMessage>(
  {
    id: { type: String, required: true },
    senderRole: { type: String, enum: ['visitor', 'admin'], required: true },
    senderId: { type: String, required: true },
    senderName: { type: String, required: true },
    text: { type: String, default: '' },
    attachments: { type: [SupportChatAttachmentSchema], default: [] },
    createdAt: { type: Date, default: Date.now },
    isRead: { type: Boolean, default: false },
    readAt: { type: Date },
    hiddenByAdmin: { type: Boolean, default: false },
  },
  { _id: false }
);

const SupportConversationSchema = new Schema<ISupportConversation>(
  {
    userId: { type: String, required: true, unique: true, index: true },
    userName: { type: String, default: 'Khách tham quan' },
    userEmail: { type: String, default: '' },
    status: { type: String, enum: ['open', 'resolved'], default: 'open', index: true },
    hiddenByAdmin: { type: Boolean, default: false, index: true },
    unreadByAdmin: { type: Number, default: 0 },
    unreadByUser: { type: Number, default: 0 },
    lastMessageText: { type: String, default: '' },
    lastMessageSender: { type: String, enum: ['visitor', 'admin'], default: 'visitor' },
    lastMessageAt: { type: Date, default: Date.now, index: true },
    messages: { type: [SupportChatMessageSchema], default: [] },
  },
  {
    timestamps: true,
    collection: 'support_chats',
  }
);

export const SupportConversationModel = mongoose.model<ISupportConversation>(
  'SupportConversation',
  SupportConversationSchema
);
