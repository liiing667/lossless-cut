import type { DragEventHandler } from 'react';
import { memo, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { motion } from 'motion/react';
import { FaCheck, FaExclamationTriangle, FaTimes, FaHatWizard, FaSortAlphaDown, FaSortAlphaUp, FaRedo } from 'react-icons/fa';
import { AiOutlineMergeCells } from 'react-icons/ai';
import type { DragEndEvent, DragStartEvent, UniqueIdentifier } from '@dnd-kit/core';
import { DndContext, closestCenter, PointerSensor, useSensor, useSensors, DragOverlay } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy, arrayMove } from '@dnd-kit/sortable';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';

import BatchFile from './BatchFile';
import { controlsBackground, darkModeTransition, primaryColor } from '../colors';
import { getBatchTaskCounts } from '../../common/batchTasks.js';
import type { BatchTask } from '../../common/batchTasks.js';
import useUserSettings from '../hooks/useUserSettings';


const iconStyle = {
  flexShrink: 0,
  color: 'var(--gray-12)',
  cursor: 'pointer',
  padding: '.2em .3em',
};

function BatchFilesList({ selectedBatchFiles, filePath, width, batchFiles, onReorderBatchFiles, onBatchFileSelect, batchListRemoveFile, closeBatch, onMergeFilesClick, onBatchConvertToSupportedFormatClick, onRetryBatchTask, onRetryFailedBatchTasks, onDrop }: {
  selectedBatchFiles: string[],
  filePath: string | undefined,
  width: number,
  batchFiles: BatchTask[],
  onReorderBatchFiles: (f: BatchTask[]) => void,
  onBatchFileSelect: (f: string) => void,
  batchListRemoveFile: (path: string | undefined) => void,
  closeBatch: () => void,
  onMergeFilesClick: () => void,
  onBatchConvertToSupportedFormatClick: () => void,
  onRetryBatchTask: (path: string) => void,
  onRetryFailedBatchTasks: () => void,
  onDrop: DragEventHandler<HTMLDivElement>,
}) {
  const { t } = useTranslation();
  const { springAnimation, simpleMode } = useUserSettings();

  const [sortDesc, setSortDesc] = useState<boolean>();
  const [draggingId, setDraggingId] = useState<UniqueIdentifier | undefined>();

  const sortableList = batchFiles.map((batchFile) => ({ id: batchFile.path, batchFile }));
  const taskCounts = useMemo(() => getBatchTaskCounts(batchFiles), [batchFiles]);
  const hasFailedTasks = taskCounts.failed > 0;

  const onSortClick = useCallback(() => {
    const newSortDesc = sortDesc == null ? false : !sortDesc;
    const sortedFiles = [...batchFiles];
    const order = newSortDesc ? -1 : 1;
    // natural language sort (numeric) https://github.com/mifi/lossless-cut/issues/844
    sortedFiles.sort((a, b) => order * a.name.localeCompare(b.name, 'en-US', { numeric: true }));
    onReorderBatchFiles(sortedFiles);
    setSortDesc(newSortDesc);
  }, [batchFiles, onReorderBatchFiles, sortDesc]);

  const SortIcon = sortDesc ? FaSortAlphaDown : FaSortAlphaUp;

  const sensors = useSensors(useSensor(PointerSensor, {
    activationConstraint: {
      distance: 10,
    },
  }));

  const handleDragStart = (event: DragStartEvent) => {
    setDraggingId(event.active.id);
  };

  const handleDragEnd = useCallback((event: DragEndEvent) => {
    setDraggingId(undefined);
    const { active, over } = event;
    if (over != null && active.id !== over?.id) {
      const ids = sortableList.map((s) => s.id);
      const oldIndex = ids.indexOf(active.id as string);
      const newIndex = ids.indexOf(over.id as string);
      const newList = arrayMove(sortableList, oldIndex, newIndex);
      onReorderBatchFiles(newList.map((item) => item.batchFile));
    }
  }, [onReorderBatchFiles, sortableList]);

  const draggingFile = useMemo(() => sortableList.find((s) => s.id === draggingId), [sortableList, draggingId]);

  return (
    <motion.div
      className="no-user-select"
      style={{ width, background: controlsBackground, color: 'var(--gray-12)', borderRight: '1px solid var(--gray-7)', transition: darkModeTransition, display: 'flex', flexDirection: 'column', overflowY: 'hidden', overflowX: 'hidden', resize: 'horizontal' }}
      initial={{ x: -width }}
      animate={{ x: 0 }}
      exit={{ x: -width }}
      transition={springAnimation}
      onDrop={onDrop}
    >
      <div style={{ paddingBottom: '.5em', paddingTop: 0, paddingLeft: '.5em', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap', gap: '.2em' }}>
        <div style={{ fontSize: '.8em', display: 'flex', alignItems: 'center', gap: '.45em', whiteSpace: 'nowrap' }}>
          <span>{t('Batch file list')}{batchFiles.length > 0 && ` (${batchFiles.length})`}</span>
          {taskCounts.completed > 0 && (
            <span title={t('Batch export completed')} style={{ color: 'var(--green-11)', display: 'inline-flex', alignItems: 'center', gap: '.15em' }}>
              <FaCheck />{taskCounts.completed}
            </span>
          )}
          {taskCounts.failed > 0 && (
            <span title={t('Retry failed items')} style={{ color: 'var(--red-11)', display: 'inline-flex', alignItems: 'center', gap: '.15em' }}>
              <FaExclamationTriangle />{taskCounts.failed}
            </span>
          )}
        </div>
        <div style={{ flexGrow: 1 }} />
        {hasFailedTasks && (
          <FaRedo role="button" title={t('Retry failed items')} style={{ ...iconStyle, color: 'var(--red-11)' }} onClick={onRetryFailedBatchTasks} />
        )}
        <FaHatWizard role="button" title={`${t('Convert to supported format')}...`} style={iconStyle} onClick={onBatchConvertToSupportedFormatClick} />
        <SortIcon role="button" title={t('Sort items')} style={iconStyle} onClick={onSortClick} />
        <AiOutlineMergeCells className={simpleMode ? 'export-animation' : undefined} role="button" title={`${t('Merge/concatenate files')}...`} style={{ ...iconStyle, color: 'white', background: primaryColor, borderRadius: '.5em' }} onClick={onMergeFilesClick} />
        <FaTimes role="button" title={t('Close batch')} style={{ ...iconStyle, fontSize: '1.1em', color: 'var(--gray-11)' }} onClick={closeBatch} />
      </div>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd} onDragStart={handleDragStart} modifiers={[restrictToVerticalAxis]}>
        <SortableContext items={sortableList} strategy={verticalListSortingStrategy}>
          <div style={{ overflowX: 'hidden', overflowY: 'auto' }}>
            {sortableList.map(({ batchFile }, index) => (
              <BatchFile
                key={batchFile.path}
                index={index}
                path={batchFile.path}
                name={batchFile.name}
                status={batchFile.status}
                error={batchFile.error}
                isSelected={selectedBatchFiles.includes(batchFile.path)}
                isOpen={filePath === batchFile.path}
                onSelect={onBatchFileSelect}
                onDelete={batchListRemoveFile}
                onRetry={onRetryBatchTask}
              />
            ))}
          </div>
        </SortableContext>

        <DragOverlay>
          {draggingFile ? <BatchFile dragging index={sortableList.indexOf(draggingFile)} path={draggingFile.batchFile.path} name={draggingFile.batchFile.name} status={draggingFile.batchFile.status} /> : null}
        </DragOverlay>
      </DndContext>
    </motion.div>
  );
}

export default memo(BatchFilesList);
