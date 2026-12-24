'use client';

import { cleanCreditNames } from '@notegruva/core/credit-names';
import { displayTitle } from '@/lib/display-title';
import Link from 'next/link';
import { BackgroundSavesIndicator } from '@/app/_components/background-saves-indicator';
import { saveQueue, useSaveStatus } from '@/app/_components/use-save-queue';
import { setViewKey, useBackgroundSavesContext } from './use-background-saves';
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Flex, Text } from '@radix-ui/themes';
import { updateNoteSetMetadata, type NoteSetMetadataUpdate } from '../actions';

const METADATA_LABELS: Record<string, string> = {
  year: 'År',
  publisher: 'Forlag',
  copyright: 'Opphavsrett',
  tempo: 'Tempo',
  genre: 'Sjanger',
  difficulty: 'Vanskelighetsgrad',
  catalog_number: 'Katalognummer',
  duration: 'Varighet',
  notes: 'Notater',
};

type CreditField = 'composer' | 'lyricist' | 'arranger' | 'recordingArtist';

const CREDIT_LABELS: Record<CreditField, string> = {
  composer: 'Komponist',
  lyricist: 'Tekstforfatter',
  arranger: 'Arrangør',
  recordingArtist: 'Originalartist',
};

const CREDIT_ORDER: CreditField[] = ['composer', 'lyricist', 'arranger', 'recordingArtist'];

function arrayToString(value: string[] | null): string {
  return cleanCreditNames(value ?? []).join(', ');
}

function stringToArray(value: string): string[] {
  return cleanCreditNames(value.split(','));
}

interface MetadataHeaderProps {
  noteSetId: string;
  initialTitle: string | null;
  initialComposer: string[] | null;
  initialLyricist: string[] | null;
  initialArranger: string[] | null;
  initialRecordingArtist: string[] | null;
  initialMetadata: Record<string, string> | null;
}

/**
 * Editable hero metadata block: large title on top, compact label+input grid
 * for credits, then read-only chips for the long-tail publisher metadata.
 * Auto-saves with a 500ms debounce. The "what the user just typed" state
 * wins over an incoming server-fetched value until they stop typing.
 */
export function MetadataHeader({
  noteSetId,
  initialTitle,
  initialComposer,
  initialLyricist,
  initialArranger,
  initialRecordingArtist,
  initialMetadata,
}: MetadataHeaderProps) {
  const saves = useBackgroundSavesContext();
  const saveStatus = useSaveStatus();
  const [title, setTitle] = useState(initialTitle ?? '');
  const [credits, setCredits] = useState<Record<CreditField, string>>({
    composer: arrayToString(initialComposer),
    lyricist: arrayToString(initialLyricist),
    arranger: arrayToString(initialArranger),
    recordingArtist: arrayToString(initialRecordingArtist),
  });
  const [userEdited, setUserEdited] = useState<Record<string, boolean>>({});
  // On a phone, empty credit fields fold into one "+ Legg til" line until
  // tapped (globals.css, .credit-empty).
  const [showEmpty, setShowEmpty] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const { main, subtitle } = displayTitle(title);
  /** Every field typed in since the last save. */
  const typedRef = useRef<NoteSetMetadataUpdate | null>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);

  // Grow the title field to fit its text, again when the width changes.
  useLayoutEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    if (editingTitle && document.activeElement !== el) el.focus();
    const fit = () => {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    if (el.parentElement) observer.observe(el.parentElement);
    return () => observer.disconnect();
  }, [title, editingTitle]);

  const initialByField: Record<CreditField, string[] | null> = {
    composer: initialComposer,
    lyricist: initialLyricist,
    arranger: initialArranger,
    recordingArtist: initialRecordingArtist,
  };

  useEffect(() => {
    if (!userEdited.title) setTitle(initialTitle ?? '');
  }, [initialTitle, userEdited.title]);

  useEffect(() => {
    setCredits((prev) => {
      const next = { ...prev };
      for (const field of CREDIT_ORDER) {
        if (!userEdited[field]) {
          next[field] = arrayToString(initialByField[field]);
        }
      }
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    initialComposer,
    initialLyricist,
    initialArranger,
    initialRecordingArtist,
    userEdited,
  ]);

  const flush = useCallback(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const data = typedRef.current;
    if (!data) return;
    typedRef.current = null;
    const run = () => updateNoteSetMetadata(noteSetId, data);
    if (saves) saves.save({ failText: 'Kunne ikke lagre teksten.', run });
    else void run().catch(() => undefined);
  }, [noteSetId, saves]);

  const save = useCallback(
    (data: NoteSetMetadataUpdate) => {
      typedRef.current = { ...typedRef.current, ...data };
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(flush, 500);
    },
    [flush]
  );

  // Leaving within the half second still saves what was typed. A layout
  // effect: its cleanup runs before the page tells the queue it is gone
  // (useSaveView), so the save counts as this page's.
  useLayoutEffect(() => flush, [flush]);

  // A field the user is typing in never folds away, even when cleared.
  const isEmpty = (field: CreditField) => !credits[field] && !userEdited[field];
  const emptyFields = CREDIT_ORDER.filter(isEmpty);

  const metadataEntries = initialMetadata
    ? Object.entries(initialMetadata).filter(([, v]) => v)
    : [];

  return (
    <Flex direction="column" gap="3" className="set-hero-meta" style={{ flex: 1, minWidth: 0, position: "relative" }}>
      {saves && (
        // On the eyebrow line, to the right: it covers nothing and moves nothing.
        // Hides the one in the top bar (globals.css, .top-bar-saves).
        <div className="set-hero-saves" style={{ position: "absolute", top: 0, right: 0 }}>
          <BackgroundSavesIndicator
            status={saveStatus}
            view={setViewKey(noteSetId)}
            onDismiss={saveQueue.dismissError}
            LinkComponent={Link}
          />
        </div>
      )}
      <Flex asChild direction="column" gap="1" className="set-hero-title">
        <div>
          <span className="editorial-eyebrow set-hero-title-eyebrow">Tittel</span>
          {/* A textarea that grows with the text, so a long title wraps
              instead of running out of a narrow screen. Enter does not add
              a line: a title is one line. */}
          {subtitle && !editingTitle ? (
            <button type="button" className="editorial-input editorial-title-input set-title-display"
              aria-label={`Rediger tittel: ${title}`} onClick={() => setEditingTitle(true)}>
              {main}
              <span className="set-title-subtitle">{subtitle}</span>
            </button>
          ) : (
            <textarea
              aria-label="Tittel"
              onFocus={() => setEditingTitle(true)}
              onBlur={() => { flush(); setEditingTitle(false); }}
              ref={titleRef}
              rows={1}
              value={title}
              placeholder="Uten tittel"
              onChange={(e) => {
                const value = e.target.value.replace(/\s*\n\s*/g, ' ');
                setTitle(value);
                setUserEdited((prev) => ({ ...prev, title: true }));
                save({ title: value });
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.currentTarget.blur();
                }
              }}
              className="editorial-input editorial-title-input"
              style={{ resize: 'none', overflow: 'hidden', display: 'block' }}
            />
          )}
        </div>
      </Flex>

      <div
        className="set-hero-credits"
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(120px, max-content) minmax(0, 1fr)',
          rowGap: 'var(--space-1)',
          columnGap: 'var(--space-3)',
          alignItems: 'baseline',
        }}
      >
        {CREDIT_ORDER.map((field) => {
          const folded = !showEmpty && isEmpty(field);
          return (
          <Fragment key={field}>
            <span
              className={folded ? 'editorial-eyebrow credit-empty' : 'editorial-eyebrow'}
              style={{ fontSize: 10, letterSpacing: '0.18em' }}
            >
              {CREDIT_LABELS[field]}
            </span>
            <input
              type="text"
              aria-label={CREDIT_LABELS[field]}
              value={credits[field]}
              onBlur={() => setCredits(prev => ({
                ...prev,
                [field]: arrayToString(stringToArray(prev[field])),
              }))}
              placeholder={`Legg til ${CREDIT_LABELS[field].toLowerCase()}…`}
              onChange={(e) => {
                const raw = e.target.value;
                setCredits((prev) => ({ ...prev, [field]: raw }));
                setUserEdited((prev) => ({ ...prev, [field]: true }));
                save({ [field]: stringToArray(raw) });
              }}
              className={folded ? 'editorial-input credit-empty' : 'editorial-input'}
              style={{
                fontSize: 'var(--font-size-2)',
                padding: 'var(--space-1) 0',
              }}
            />
          </Fragment>
          );
        })}
        {!showEmpty && emptyFields.length > 0 && (
          <button
            type="button"
            className="credit-add"
            onClick={() => setShowEmpty(true)}
          >
            + Legg til {emptyFields.map((f) => CREDIT_LABELS[f].toLowerCase()).join(', ')}
          </button>
        )}
      </div>

      {metadataEntries.length > 0 && (
        <Flex gap="4" wrap="wrap" mt="1" className="set-hero-extra">
          {metadataEntries.map(([key, value]) => (
            <Flex key={key} direction="column" gap="0">
              <span
                className="editorial-eyebrow"
                style={{ fontSize: 10, letterSpacing: '0.18em' }}
              >
                {METADATA_LABELS[key] ?? key}
              </span>
              <Text size="1">{value}</Text>
            </Flex>
          ))}
        </Flex>
      )}
    </Flex>
  );
}
