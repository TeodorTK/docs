import { Store } from '@blocknote/core';
import {
  type VersionOperationResult,
  type VersionSnapshot,
  type VersioningController,
  type VersioningState,
} from '@blocknote/core/extensions';
import { YVersioningExtension } from '@blocknote/core/y';
import { useStore } from '@blocknote/react';
import * as Y from '@y/y';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useConfig } from '@/core/config/api';
import { useCollaborationTarget } from '@/core/config/hooks/useCollaborationUrl';
import { useBlockNoteReader } from '@/docs/doc-editor/components/BlockNoteEditor';
import { Doc, useProviderStore } from '@/docs/doc-management';

import {
  createDocsVersionStorage,
  getVersionIdBefore,
} from '../api/createDocsVersionStorage';
import { getAuthorIds } from '../utils';

import { useDocUserStore } from './useDocUserStore';

/** Changes closer than this become one version, when not configured. */
const VERSION_GRANULARITY_MS_FALLBACK = 60_000;

const FRAGMENT = 'document-store';

/** The state of a history whose editor is not ready yet. */
const LIVE_STORE = new Store<VersioningState>({ mode: 'live' });

const NO_VERSIONS: VersionSnapshot[] = [];

/**
 * The version history of a document, driven by BlockNote's versioning
 * controller on a read-only preview editor.
 *
 * The preview editor is bound to a copy of the live document, which the
 * controller forks to show the versions: the live editor is left alone. The
 * storage keeps the live fragment, which a restore is applied to.
 */
export const useVersionHistory = (doc: Doc) => {
  const { provider } = useProviderStore();
  const target = useCollaborationTarget();
  const { data: conf } = useConfig();
  const granularityMs =
    conf?.COLLABORATION_VERSION_GRANULARITY_MS ??
    VERSION_GRANULARITY_MS_FALLBACK;
  // The versions loaded so far, which the user store finds the window of the
  // authors to ask for in.
  const versionsRef = useRef<VersionSnapshot[]>(NO_VERSIONS);
  const userStore = useDocUserStore(doc.id, versionsRef);
  const liveDoc = provider?.doc;
  const [showChanges, setShowChanges] = useState(false);

  const previewFragment = useMemo(() => {
    const copy = new Y.Doc();
    if (liveDoc) {
      Y.applyUpdate(copy, Y.encodeStateAsUpdate(liveDoc));
    }
    return copy.get(FRAGMENT);
  }, [liveDoc]);

  // The target is a new object on each render: a new extension would
  // recreate the preview editor.
  const serverUrl = target?.serverUrl;
  const org = target?.org;
  const extensions = useMemo(
    () =>
      liveDoc && serverUrl && org
        ? [
            YVersioningExtension({
              storage: createDocsVersionStorage({
                target: { serverUrl, org },
                docId: doc.id,
                fragment: liveDoc.get(FRAGMENT),
                granularityMs,
              }),
            }),
          ]
        : [],
    [liveDoc, serverUrl, org, doc.id, granularityMs],
  );

  const editor = useBlockNoteReader({
    docId: doc.id,
    initialContent: previewFragment,
    resolveUsers: userStore,
    extensions,
  });
  const controller = editor.getExtension<VersioningController>('versioning');
  const state = useStore(controller?.store ?? LIVE_STORE);

  const versions =
    (state.mode === 'versions' ? state.history.data : undefined) ?? NO_VERSIONS;

  // The authors of a page of versions, asked for at once rather than row by row
  useEffect(() => {
    versionsRef.current = versions;
    void userStore.loadUsers([...new Set(versions.flatMap(getAuthorIds))]);
  }, [versions, userStore]);
  const shown =
    state.mode === 'versions' ? (state.pending ?? state.displayed) : undefined;
  const selectedId = shown?.type === 'snapshot' ? shown.id : undefined;

  const select = useCallback(
    (id: string, withChanges = showChanges) =>
      controller?.select(
        { type: 'snapshot', id },
        // The document just before the version is the previous version.
        withChanges ? { compareTo: getVersionIdBefore(id) } : undefined,
      ),
    [controller, showChanges],
  );

  const toggleShowChanges = useCallback(() => {
    setShowChanges(!showChanges);
    if (selectedId) {
      void select(selectedId, !showChanges);
    }
  }, [select, selectedId, showChanges]);

  const restore = useCallback(
    (id: string): Promise<VersionOperationResult> =>
      controller?.restore(id) ?? Promise.resolve({ status: 'unavailable' }),
    [controller],
  );

  return {
    editor,
    controller,
    userStore,
    versions,
    selectedId,
    showChanges,
    toggleShowChanges,
    select,
    restore,
    isLoading:
      state.mode === 'live' ||
      (state.history.status === 'pending' && !state.history.data),
    error: state.mode === 'versions' ? state.history.error : undefined,
    hasMore: state.mode === 'versions' && state.nextCursor !== undefined,
    isRestoring: !!state.restoring,
  };
};

export type VersionHistory = ReturnType<typeof useVersionHistory>;
