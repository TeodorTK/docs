import { createUserStore } from '@blocknote/core';
import { type VersionSnapshot } from '@blocknote/core/extensions';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { AppWrapper } from '@/tests/utils';

import { type VersionHistory } from '../../hooks/useVersionHistory';
import { VersionList } from '../VersionList';

// jsdom has none, the list loads more versions when its end comes into view
vi.stubGlobal(
  'IntersectionObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

const VERSIONS: VersionSnapshot[] = [
  { id: '300-350', createdAt: Date.UTC(2026, 4, 17, 9, 20), by: ['alice'] },
  {
    id: '200-250',
    createdAt: Date.UTC(2026, 4, 16, 15, 3),
    by: ['alice', 'bob'],
  },
  { id: '100-150', createdAt: Date.UTC(2026, 4, 13, 8, 12), by: ['system'] },
];

const renderList = async ({
  canRestore = true,
  selectedId = '300-350',
}: { canRestore?: boolean; selectedId?: string } = {}) => {
  // The list reads the authors, loading them is the history's job
  const userStore = createUserStore((ids) =>
    Promise.resolve(
      ids.map((id) => ({
        id,
        username: { alice: 'Alice', bob: 'Bob' }[id] ?? id,
        avatarUrl: '',
        color: '#123456',
      })),
    ),
  );
  await userStore.loadUsers(['alice', 'bob', 'system']);

  const history = {
    versions: VERSIONS,
    selectedId,
    select: vi.fn(),
    showChanges: false,
    toggleShowChanges: vi.fn(),
    controller: { loadMore: vi.fn() },
    userStore,
    isLoading: false,
    error: undefined,
    hasMore: false,
  } as unknown as VersionHistory;
  const onRestore = vi.fn();

  render(
    <VersionList
      history={history}
      canRestore={canRestore}
      onClose={vi.fn()}
      onRestore={onRestore}
    />,
    { wrapper: AppWrapper },
  );

  return { history, onRestore };
};

describe('VersionList', () => {
  it('lists the versions with their authors, the newest as Current', async () => {
    await renderList();

    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(within(items[0]).getByText('Current')).toBeInTheDocument();
    expect(await within(items[0]).findByText('Alice')).toBeInTheDocument();
    expect(await within(items[1]).findByText('Bob')).toBeInTheDocument();
    // The imported history has no author to show
    expect(within(items[2]).queryByText('system')).not.toBeInTheDocument();
  });

  it('focuses the version previewed, the arrows browse at once', async () => {
    await renderList({ selectedId: '200-250' });

    expect(
      screen.getAllByRole('button', { name: /Show the version/ })[1],
    ).toHaveFocus();
    expect(screen.getByRole('list')).toHaveAccessibleDescription(
      'Use ↑ and ↓ to browse versions',
    );
  });

  it('offers to restore the version previewed, when allowed', async () => {
    const { onRestore } = await renderList({ selectedId: '200-250' });

    const items = screen.getAllByRole('listitem');
    // Neither Current nor a version that is not the one previewed
    [items[0], items[2]].forEach((item) =>
      expect(
        within(item).queryByRole('button', { name: /Open the options/ }),
      ).not.toBeInTheDocument(),
    );

    await userEvent.click(
      within(items[1]).getByRole('button', { name: /Open the options/ }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Restore this version' }),
    );

    expect(onRestore).toHaveBeenCalledWith('200-250');
  });

  it('offers no restore of Current', async () => {
    await renderList({ selectedId: '300-350' });

    expect(
      screen.queryByRole('button', { name: /Open the options/ }),
    ).not.toBeInTheDocument();
  });

  it('offers no restore without the right', async () => {
    await renderList({ canRestore: false, selectedId: '200-250' });

    expect(
      screen.queryByRole('button', { name: /Open the options/ }),
    ).not.toBeInTheDocument();
  });

  it('browses the versions with the arrow keys', async () => {
    const { history } = await renderList({ selectedId: '200-250' });

    await userEvent.keyboard('{ArrowDown}');
    expect(history.select).toHaveBeenLastCalledWith('100-150');

    await userEvent.keyboard('{ArrowUp}');
    expect(history.select).toHaveBeenLastCalledWith('300-350');
  });

  it('toggles the changes', async () => {
    const { history } = await renderList();

    await userEvent.click(screen.getByRole('button', { name: 'Show changes' }));

    expect(history.toggleShowChanges).toHaveBeenCalled();
  });
});
