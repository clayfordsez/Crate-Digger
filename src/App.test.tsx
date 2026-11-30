import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// Demo mode must be on before the db/runtime modules are imported.
async function renderDemoApp(hash = '#/') {
  localStorage.setItem('cd.demo', '1');
  window.location.hash = hash;
  vi.resetModules();
  const { App } = await import('./App');
  const { db } = await import('./lib/db');
  render(<App />);
  return { db };
}

afterEach(async () => {
  const { db } = await import('./lib/db');
  db.close();
  await db.delete();
  localStorage.clear();
});

describe('Crate Digger (demo mode)', () => {
  it('saves an artist from listening history with one tap, without duplicates', async () => {
    const user = userEvent.setup();
    const { db } = await renderDemoApp();

    // Autoplay track after an album session shows up with a save chip.
    await screen.findByText('Riptide Choir', {}, { timeout: 3000 });
    expect(screen.getAllByText(/Album session/).length).toBeGreaterThan(0);

    await user.click(screen.getAllByRole('button', { name: 'Save Hollow Coast to crate' })[0]);
    await screen.findByText('Added Hollow Coast to your crate');
    const entry = await db.crate.get('demo-hollow-coast');
    expect(entry).toMatchObject({ status: 'to_explore', origin: 'history', discovery: { trackName: 'Riptide Choir' } });

    // The chip flips to an "in crate" indicator; no second entry can be created.
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Save Hollow Coast to crate' })).not.toBeInTheDocument(),
    );
    expect(screen.getAllByRole('button', { name: /Hollow Coast: To Explore/ }).length).toBeGreaterThan(0);
    expect(await db.crate.where('artistId').equals('demo-hollow-coast').count()).toBe(1);
  });

  it('flags previously archived artists in the history feed', async () => {
    await renderDemoApp();
    // The demo seed archived "The Quiet Fourths"; its chip shows that status instead of "+".
    await screen.findByText('Riptide Choir', {}, { timeout: 3000 });
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: /The Quiet Fourths: Archived/ }).length).toBeGreaterThan(0),
    );
  });

  it('filters the crate by status and opens an artist to mark a release heard', async () => {
    const user = userEvent.setup();
    const { db } = await renderDemoApp('#/crate');
    await screen.findByText('Dust Ballroom', {}, { timeout: 3000 });
    expect(screen.queryByText('Analog Sister')).not.toBeInTheDocument(); // explored → not "Up next"

    await user.click(screen.getByRole('button', { name: /^Explored/ }));
    await screen.findByText('Analog Sister');

    await user.click(screen.getByRole('button', { name: /Up next/ }));
    await user.click(await screen.findByText('Dust Ballroom'));
    const btn = await screen.findByRole('button', { name: 'Mark Concrete Valentines explored' }, { timeout: 3000 });
    await user.click(btn);
    await waitFor(async () => expect((await db.releases.get('demo-dust-ballroom:demo-dust-ballroom-r0'))?.explored).toBe(true));

    const picker = screen.getByRole('group', { name: 'Discovery status' });
    await user.click(within(picker).getByRole('button', { name: /Explored/ }));
    await waitFor(async () => expect((await db.crate.get('demo-dust-ballroom'))?.status).toBe('explored'));
  });
});
