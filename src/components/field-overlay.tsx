'use client';

import React, { useRef } from 'react';
import {
  Calendar,
  CheckSquare,
  ChevronDown,
  GripVertical,
  Lock,
  Mail,
  PenTool,
  Stamp,
  Trash2,
  Type,
  User,
} from 'lucide-react';
import { clampNormalizedBox } from '@/lib/coordinates';
import {
  FIELD_TYPE_LABELS,
  FieldKind,
  FieldMetaOptions,
  RECIPIENT_COLOR_THEMES,
} from '@/lib/format';

export type { FieldKind, FieldMetaOptions };

export interface OverlayFieldItem {
  id: string;
  recipient_id: string;
  type: FieldKind;
  page_number: number;
  pos_x: number;
  pos_y: number;
  width: number;
  height: number;
  label?: string | null;
  placeholder?: string | null;
  value?: string | null;
  required?: boolean;
  read_only?: boolean;
  field_meta?: FieldMetaOptions | null;
}

export interface OverlayRecipientInfo {
  id: string;
  name: string;
  email: string;
  signing_order: number;
  colorIndex: number;
}

export interface FieldOverlayProps {
  mode: 'editor' | 'readonly' | 'signing';
  pageNumber: number;
  pageDimensions: { width: number; height: number };
  fields: OverlayFieldItem[];
  recipientsMap: Map<string, OverlayRecipientInfo>;
  selectedFieldId?: string | null;
  highlightedFieldId?: string | null;
  activeRecipientId?: string | null;
  signingValues?: Record<string, string>;
  onSelectField?: (fieldId: string) => void;
  onUpdateFieldBox?: (
    fieldId: string,
    nextBox: { pos_x: number; pos_y: number; width: number; height: number }
  ) => void;
  onDeleteField?: (fieldId: string) => void;
  onSignFieldClick?: (field: OverlayFieldItem) => void;
  onSignTextChange?: (fieldId: string, value: string) => void;
}

export function FieldOverlay({
  mode,
  pageNumber,
  pageDimensions,
  fields,
  recipientsMap,
  selectedFieldId,
  highlightedFieldId,
  activeRecipientId,
  signingValues,
  onSelectField,
  onUpdateFieldBox,
  onDeleteField,
  onSignFieldClick,
  onSignTextChange,
}: FieldOverlayProps) {
  const dragStateRef = useRef<{
    fieldId: string;
    action: 'move' | 'resize';
    startClientX: number;
    startClientY: number;
    initialPosX: number;
    initialPosY: number;
    initialWidth: number;
    initialHeight: number;
  } | null>(null);

  const pageFields = fields.filter((f) => f.page_number === pageNumber);

  const handlePointerDown = (
    e: React.PointerEvent<HTMLElement>,
    field: OverlayFieldItem,
    action: 'move' | 'resize'
  ) => {
    if (mode !== 'editor') return;
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    onSelectField?.(field.id);

    dragStateRef.current = {
      fieldId: field.id,
      action,
      startClientX: e.clientX,
      startClientY: e.clientY,
      initialPosX: field.pos_x,
      initialPosY: field.pos_y,
      initialWidth: field.width,
      initialHeight: field.height,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const state = dragStateRef.current;
    if (!state || mode !== 'editor' || !onUpdateFieldBox) return;
    e.stopPropagation();

    const deltaXPercent = ((e.clientX - state.startClientX) / pageDimensions.width) * 100;
    const deltaYPercent = ((e.clientY - state.startClientY) / pageDimensions.height) * 100;

    if (state.action === 'move') {
      const clamped = clampNormalizedBox({
        pos_x: state.initialPosX + deltaXPercent,
        pos_y: state.initialPosY + deltaYPercent,
        width: state.initialWidth,
        height: state.initialHeight,
      });
      onUpdateFieldBox(state.fieldId, clamped);
    } else {
      const minW = 3;
      const minH = 2.5;
      const clamped = clampNormalizedBox({
        pos_x: state.initialPosX,
        pos_y: state.initialPosY,
        width: Math.max(minW, state.initialWidth + deltaXPercent),
        height: Math.max(minH, state.initialHeight + deltaYPercent),
      });
      onUpdateFieldBox(state.fieldId, clamped);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLElement>) => {
    if (dragStateRef.current) {
      try {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      dragStateRef.current = null;
    }
  };

  const renderFieldIcon = (type: FieldKind) => {
    switch (type) {
      case 'SIGNATURE':
        return <PenTool className="h-3 w-3 shrink-0" />;
      case 'INITIAL':
        return <Stamp className="h-3 w-3 shrink-0" />;
      case 'NAME':
        return <User className="h-3 w-3 shrink-0" />;
      case 'EMAIL':
        return <Mail className="h-3 w-3 shrink-0" />;
      case 'DATE':
        return <Calendar className="h-3 w-3 shrink-0" />;
      case 'CHECKBOX':
        return <CheckSquare className="h-3 w-3 shrink-0" />;
      case 'DROPDOWN':
        return <ChevronDown className="h-3 w-3 shrink-0" />;
      case 'TEXT':
      default:
        return <Type className="h-3 w-3 shrink-0" />;
    }
  };

  return (
    <>
      {pageFields.map((field) => {
        const recipient = recipientsMap.get(field.recipient_id);
        const palette =
          RECIPIENT_COLOR_THEMES[(recipient?.colorIndex ?? 0) % RECIPIENT_COLOR_THEMES.length];
        const isSelected = selectedFieldId === field.id;
        const isHighlighted = highlightedFieldId === field.id;
        const isMineInSigning =
          mode === 'signing' && field.recipient_id === activeRecipientId && !field.read_only;
        const effectiveValue = signingValues?.[field.id] ?? field.value ?? '';
        const dropdownOptions = field.field_meta?.options?.length
          ? field.field_meta.options
          : ['Pilihan 1', 'Pilihan 2'];
        const isChecked = effectiveValue === 'true' || effectiveValue === '1';

        return (
          <div
            key={field.id}
            data-field-id={field.id}
            style={{
              left: `${field.pos_x}%`,
              top: `${field.pos_y}%`,
              width: `${field.width}%`,
              height: `${field.height}%`,
            }}
            onClick={(e) => {
              e.stopPropagation();
              if (mode === 'editor') {
                onSelectField?.(field.id);
              } else if (isMineInSigning) {
                if (field.type === 'SIGNATURE' || field.type === 'INITIAL') {
                  onSignFieldClick?.(field);
                } else if (field.type === 'CHECKBOX') {
                  onSignTextChange?.(field.id, isChecked ? '' : 'true');
                }
              }
            }}
            onPointerDown={(e) => {
              if (mode === 'editor') handlePointerDown(e, field, 'move');
            }}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            className={[
              'pointer-events-auto absolute flex flex-col justify-center rounded-md border-[1.5px] transition-all',
              field.read_only ? 'border-zinc-300 bg-zinc-100/85' : `${palette.border} ${palette.bg}`,
              mode === 'editor' ? 'cursor-move hover:shadow-sm' : '',
              isSelected ? `ring-2 ${palette.ring} shadow-md z-20` : '',
              isHighlighted ? 'ring-4 ring-[#A2E771] shadow-lg z-20' : '',
              mode === 'signing' && field.recipient_id !== activeRecipientId
                ? 'opacity-45 pointer-events-none'
                : '',
              isMineInSigning ? 'cursor-pointer shadow-xs hover:shadow-sm' : '',
            ].join(' ')}
          >
            {/* Recipient Pill in Editor */}
            {mode === 'editor' && (
              <div
                className={`absolute -top-5 left-0 flex max-w-[190px] items-center gap-1 truncate rounded-t-md px-1.5 py-0.5 text-[10px] font-medium shadow-xs ${
                  field.read_only ? 'bg-zinc-600 text-white' : palette.badge
                }`}
              >
                <GripVertical className="h-2.5 w-2.5 shrink-0" />
                <span className="truncate">
                  {recipient?.name ?? 'Penerima'} • {field.label || FIELD_TYPE_LABELS[field.type]}
                </span>
                {field.read_only && <Lock className="h-2.5 w-2.5 shrink-0" />}
              </div>
            )}

            {/* Delete Button in Editor */}
            {mode === 'editor' && onDeleteField && isSelected && (
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteField(field.id);
                }}
                className="absolute -right-2 -top-2 z-30 rounded-full bg-zinc-900 p-1 text-white shadow hover:bg-red-600"
                title="Hapus kolom"
              >
                <Trash2 className="h-2.5 w-2.5" />
              </button>
            )}

            {/* Field Inner Content */}
            {field.type === 'CHECKBOX' ? (
              <div className="flex h-full w-full items-center justify-center">
                <input
                  type="checkbox"
                  checked={isChecked}
                  readOnly
                  className="pointer-events-none h-4 w-4 rounded border-zinc-400 accent-zinc-900"
                />
              </div>
            ) : effectiveValue && (field.type === 'SIGNATURE' || field.type === 'INITIAL') ? (
              <div className="relative flex h-full w-full items-center justify-center p-0.5">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={effectiveValue}
                  alt={field.type}
                  className="max-h-full max-w-full object-contain"
                />
                {isMineInSigning && (
                  <span className="absolute bottom-0.5 right-1 rounded bg-zinc-900/80 px-1 py-0.2 text-[9px] font-medium text-white">
                    Ubah
                  </span>
                )}
              </div>
            ) : isMineInSigning && field.type === 'DROPDOWN' ? (
              <select
                value={effectiveValue}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => onSignTextChange?.(field.id, e.target.value)}
                className="h-full w-full rounded bg-white/90 px-1.5 text-[11px] font-medium text-zinc-900 outline-none"
              >
                <option value="">{field.placeholder || 'Pilih...'}</option>
                {dropdownOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            ) : isMineInSigning &&
              (field.type === 'TEXT' ||
                field.type === 'NAME' ||
                field.type === 'EMAIL' ||
                field.type === 'DATE') ? (
              <input
                type={field.type === 'EMAIL' ? 'email' : 'text'}
                value={effectiveValue}
                placeholder={
                  field.placeholder ||
                  field.label ||
                  FIELD_TYPE_LABELS[field.type]
                }
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => onSignTextChange?.(field.id, e.target.value)}
                className="h-full w-full rounded bg-white/90 px-2 text-xs font-medium text-zinc-900 outline-none focus:bg-white"
              />
            ) : effectiveValue ? (
              <div className="truncate px-2 text-xs font-medium text-zinc-900">
                {effectiveValue}
              </div>
            ) : (
              <div
                className={`flex items-center justify-center gap-1 px-1.5 text-center text-[11px] font-medium text-zinc-700 ${
                  field.type === 'SIGNATURE' ? 'font-signature text-base' : ''
                }`}
              >
                {renderFieldIcon(field.type)}
                <span className="truncate">
                  {field.label || FIELD_TYPE_LABELS[field.type]}
                  {field.required && mode === 'signing' ? ' *' : ''}
                </span>
              </div>
            )}

            {/* Bottom-right resize handle in Editor */}
            {mode === 'editor' && (
              <div
                onPointerDown={(e) => handlePointerDown(e, field, 'resize')}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                className="absolute bottom-0 right-0 h-3 w-3 cursor-se-resize rounded-tl bg-zinc-800/70 hover:bg-zinc-900"
                title="Ubah ukuran"
              />
            )}
          </div>
        );
      })}
    </>
  );
}
