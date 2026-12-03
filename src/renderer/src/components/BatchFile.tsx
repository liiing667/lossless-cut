import type { CSSProperties, MouseEventHandler } from 'react';
import { memo, useRef, useMemo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { FaCheckCircle, FaExclamationTriangle, FaFile, FaRedo, FaSpinner, FaTimes } from 'react-icons/fa';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

import useContextMenu from '../hooks/useContextMenu';
import { dangerColor, primaryColor, primaryTextColor, saveColor } from '../colors';
import type { BatchTaskStatus } from '../../common/batchTasks.js';

function BatchFile({ path, index, isOpen, isSelected, name, status = 'pending', error, onSelect, onDelete, onRetry, dragging }: {
  path: string,
  index: number,
  isOpen?: boolean,
  isSelected?: boolean,
  name: string,
  status?: BatchTaskStatus,
  error?: string,
  onSelect?: (a: string) => void,
  onDelete?: (a: string) => void,
  onRetry?: (a: string) => void,
  dragging?: boolean,
}) {
  const ref = useRef<HTMLDivElement | null>(null);

  const { t } = useTranslation();
  const contextMenuTemplate = useMemo(() => [
    { label: t('Remove'), click: () => onDelete?.(path) },
  ], [t, onDelete, path]);

  useContextMenu(ref, contextMenuTemplate);

  const sortable = useSortable({
    id: path,
    transition: {
      duration: 150,
      easing: 'ease-in-out',
    },
  });

  const setRef = useCallback((node: HTMLDivElement | null) => {
    sortable.setNodeRef(node);
    ref.current = node;
  }, [sortable]);

  const style = useMemo<CSSProperties>(() => ({
    visibility: sortable.isDragging ? 'hidden' : undefined,
    opacity: dragging ? 0.6 : 1,
    transform: CSS.Transform.toString(sortable.transform),
    transition: sortable.transition,
    background: isSelected ? 'var(--gray-7)' : undefined,
    cursor: dragging ? 'grabbing' : 'default',
    fontSize: 13,
    padding: '.2em .2em .2em .4em',
    display: 'flex',
    alignItems: 'center',
    alignContent: 'flex-start',
    borderRight: `.3em solid ${isOpen ? primaryColor : 'transparent'}`,
  }), [sortable.isDragging, sortable.transform, sortable.transition, dragging, isSelected, isOpen]);

  const handleClick = useCallback<MouseEventHandler<HTMLDivElement>>((e) => {
    onSelect?.(path);
    e.currentTarget.blur();
  }, [onSelect, path]);

  const handleDeleteClick = useCallback<MouseEventHandler<SVGElement>>((e) => {
    e.stopPropagation();
    onDelete?.(path);
    e.currentTarget.blur();
  }, [onDelete, path]);

  const handleRetryClick = useCallback<MouseEventHandler<SVGElement>>((e) => {
    e.stopPropagation();
    onRetry?.(path);
    e.currentTarget.blur();
  }, [onRetry, path]);

  const statusTitle = status === 'failed'
    ? error || t('Failed to export')
    : status === 'completed'
      ? t('Batch export completed')
      : status === 'running'
        ? t('Exporting')
        : t('Waiting to export');

  return (
    <div
      {...sortable.attributes}
      {...sortable.listeners}
      ref={setRef}
      role="button"
      tabIndex={-1}
      style={style}
      title={path}
      onClick={handleClick}
    >
      <FaFile style={{ color: isSelected ? primaryTextColor : undefined, flexShrink: 0, fontSize: '1em', marginRight: '.1em' }} />
      <div style={{ flexShrink: 0, marginRight: '.1em' }}>{index + 1}.</div>
      <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', direction: 'rtl' }}>
        <span style={{ direction: 'ltr', unicodeBidi: 'isolate', display: 'inline-block' }}>{name}</span>
      </div>
      <div style={{ flexGrow: 1 }} />
      {status === 'completed' && (
        <FaCheckCircle title={statusTitle} style={{ color: saveColor, fontSize: '.95em', flexShrink: 0, marginRight: '.3em' }} />
      )}
      {status === 'running' && (
        <FaSpinner title={statusTitle} className="spinner-animation" style={{ color: primaryColor, fontSize: '.95em', flexShrink: 0, marginRight: '.3em' }} />
      )}
      {status === 'failed' && (
        <FaExclamationTriangle title={statusTitle} style={{ color: dangerColor, fontSize: '.95em', flexShrink: 0, marginRight: '.3em' }} />
      )}
      {status === 'failed' && onRetry != null && (
        <FaRedo role="button" title={t('Retry failed item')} style={{ color: 'var(--gray-12)', fontSize: '.9em', flexShrink: 0, cursor: 'pointer', padding: '.3em', marginRight: '-.3em' }} onClick={handleRetryClick} />
      )}
      {onDelete && <FaTimes style={{ color: dangerColor, fontSize: '.9em', marginRight: '-.3em', flexShrink: 0, cursor: 'pointer', padding: '.3em' }} role="button" onClick={handleDeleteClick} />}
    </div>
  );
}

export default memo(BatchFile);
