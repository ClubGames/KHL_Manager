import React from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/index.css';
import { Coaching } from '../../src/components/Coaching';
import { parseRosterText } from '../../src/game/roster';
import { createGameState, loadCareer, saveNow, store } from '../../src/game/state';
import { stepTeamManagement } from '../../src/game/coaching';
import { nextUserGame } from '../../src/game/schedule';

const saved = sessionStorage.getItem('season-desk-test-save');
if (!saved || await loadCareer(saved)) {
  const roster = parseRosterText(await (await fetch('/scripts/fixtures/test-roster.json')).text());
  store.set(createGameState(roster, roster.teams[0].id));
}
(window as any).seasonDesk = {
  state: () => store.get(),
  upcoming: () => nextUserGame(store.get()!, store.get()!.userTeamId),
  advance: (days: number) => store.update(s => stepTeamManagement(s, days)),
  save: async () => { const ok = await saveNow(); if (ok) sessionStorage.setItem('season-desk-test-save', store.get()!.saveId); return ok; },
};
createRoot(document.getElementById('root')!).render(<main className="max-w-5xl mx-auto p-3"><Coaching /></main>);
