import type { CSSProperties } from 'react';
import {
  AlarmClock, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpDown, Ban, Calendar, CalendarDays, Camera, ChartGantt, Check,
  ChevronDown, ChevronLeft, ChevronRight, ChevronsDownUp, ChevronsUpDown, ChevronUp, CircleAlert, Columns3, Clock, CircleCheck, CirclePause, CloudUpload, Copy, Download, Ellipsis, Eraser,
  ExternalLink, Eye, EyeOff, FileCheck, FileDown, FileSpreadsheet, FileUp, FileX, Flag, FlaskConical, FolderOpen, GitBranch, Grid3x3, GripVertical, Hourglass, Info, Layers, LayoutDashboard, Link, Link2Off, LocateFixed, ListFilter, ListTodo, Lock, LogOut,
  MessageSquare, Moon, PanelLeftClose, PanelLeftOpen, Pencil, Plug, Plus, RefreshCw, Repeat, RotateCcw, Save, Scale, ScanSearch, ScrollText, Search, Send,
  Settings, ShieldCheck, SlidersHorizontal, Smartphone, Sun, Sunrise, Timer, Trash, TrendingUp, UserPlus, Users, TriangleAlert, Undo2, Upload, WandSparkles, X, type LucideIcon,
} from 'lucide-react';

/** Lucide icons used by the app, keyed by their lucide-static names (as in the design). */
const ICONS = {
  'alarm-clock': AlarmClock, 'arrow-down': ArrowDown, 'arrow-left': ArrowLeft, 'arrow-right': ArrowRight,
  'arrow-up': ArrowUp, 'arrow-up-down': ArrowUpDown, ban: Ban, calendar: Calendar, 'calendar-days': CalendarDays,
  camera: Camera, 'chart-gantt': ChartGantt, check: Check, 'chevron-down': ChevronDown, 'chevron-left': ChevronLeft,
  'chevron-right': ChevronRight, 'chevron-up': ChevronUp, 'chevrons-down-up': ChevronsDownUp, 'chevrons-up-down': ChevronsUpDown, 'circle-alert': CircleAlert, 'columns-3': Columns3, clock: Clock, 'circle-check': CircleCheck,
  'pause-circle': CirclePause, 'upload-cloud': CloudUpload, copy: Copy, download: Download, ellipsis: Ellipsis, eraser: Eraser, 'external-link': ExternalLink, eye: Eye, 'eye-off': EyeOff,
  'file-check': FileCheck, 'file-down': FileDown, 'file-spreadsheet': FileSpreadsheet, 'file-up': FileUp, 'file-x': FileX, flag: Flag, 'flask-conical': FlaskConical, 'folder-open': FolderOpen, 'git-branch': GitBranch,
  'grid-3x3': Grid3x3, 'grip-vertical': GripVertical, hourglass: Hourglass, info: Info, layers: Layers, 'layout-dashboard': LayoutDashboard, link: Link, 'link-2-off': Link2Off, 'locate-fixed': LocateFixed, 'list-filter': ListFilter, 'list-todo': ListTodo, lock: Lock, 'log-out': LogOut,
  'message-square': MessageSquare, moon: Moon, 'panel-left-close': PanelLeftClose, 'panel-left-open': PanelLeftOpen, pencil: Pencil,
  plug: Plug, plus: Plus, 'refresh-cw': RefreshCw, repeat: Repeat, 'rotate-ccw': RotateCcw, save: Save, scale: Scale, 'scan-search': ScanSearch, 'scroll-text': ScrollText, search: Search, send: Send,
  settings: Settings, 'shield-check': ShieldCheck, 'sliders-horizontal': SlidersHorizontal, smartphone: Smartphone, sun: Sun, sunrise: Sunrise, timer: Timer, 'trash-2': Trash, 'trending-up': TrendingUp,
  'triangle-alert': TriangleAlert, 'undo-2': Undo2, upload: Upload, 'user-plus': UserPlus, users: Users, 'wand-sparkles': WandSparkles, x: X,
} satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;

export interface IconProps {
  name: IconName;
  size?: number;
  color?: string;
  label?: string;
  /** Lucide's default is 2. */
  strokeWidth?: number;
  style?: CSSProperties;
}

export function Icon({ name, size = 16, color = 'currentColor', label, strokeWidth, style }: IconProps) {
  const Cmp = ICONS[name];
  return (
    <Cmp
      size={size}
      color={color}
      strokeWidth={strokeWidth}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={{ display: 'inline-block', flex: 'none', ...style }}
    />
  );
}
