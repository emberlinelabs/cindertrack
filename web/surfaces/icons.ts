import {
  ArrowLeft, ArrowRight, Bell, BellOff, Calendar, CalendarClock, Camera, Check, CircleAlert, CircleHelp, CircleUser, CreditCard, Download, Ellipsis, EllipsisVertical, Eye, EyeOff, FastForward, Folder, Heart, HeartOff, House, Image, Info, Lock,
  LockOpen, Mail, MapPin, Menu, Paperclip, Pause, Pencil, Phone, Play, Plus, Printer, RefreshCw, Rewind, Search, Send, Settings, Share2, ShoppingCart, SkipBack, SkipForward, Square, Star, StarHalf, StarOff, Trash2, TriangleAlert, Upload, User, Volume,
  Volume1, Volume2, VolumeX, X, type LucideIcon,
} from 'lucide-react';

/** The names of A2UI's basic catalogue, drawn with our own icons. */
export const icons: Record<string, LucideIcon> = {
  accountCircle: CircleUser, add: Plus, arrowBack: ArrowLeft, arrowForward: ArrowRight, attachFile: Paperclip, calendarToday: Calendar, call: Phone, camera: Camera, check: Check, close: X, delete: Trash2, download: Download, edit: Pencil,
  event: CalendarClock, error: CircleAlert, fastForward: FastForward, favorite: Heart, favoriteOff: HeartOff, folder: Folder, help: CircleHelp, home: House, info: Info, locationOn: MapPin, lock: Lock, lockOpen: LockOpen, mail: Mail, menu: Menu,
  moreVert: EllipsisVertical, moreHoriz: Ellipsis, notificationsOff: BellOff, notifications: Bell, pause: Pause, payment: CreditCard, person: User, phone: Phone, photo: Image, play: Play, print: Printer, refresh: RefreshCw, rewind: Rewind,
  search: Search, send: Send, settings: Settings, share: Share2, shoppingCart: ShoppingCart, skipNext: SkipForward, skipPrevious: SkipBack, star: Star, starHalf: StarHalf, starOff: StarOff, stop: Square, upload: Upload, visibility: Eye,
  visibilityOff: EyeOff, volumeDown: Volume1, volumeMute: Volume, volumeOff: VolumeX, volumeUp: Volume2, warning: TriangleAlert,
};
/** Those that point along the line of reading. */
export const pointing = new Set(['arrowBack', 'arrowForward']);
