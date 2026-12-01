import { useEffect, useState } from 'react';
import { Button, Modal } from './ui';

/** Leaving preparation is free; abandoning a running match is explicit and never commits a result. */
export function MatchExit({ started, onPause, onCancel, onBack, captureEscape = true, visible = true }: {
  started: boolean; onPause: () => void; onCancel: () => void; onBack?: () => void; captureEscape?: boolean; visible?: boolean;
}) {
  const [confirm, setConfirm] = useState(false);
  const leave = () => { if (!started) onCancel(); else { onPause(); setConfirm(true); } };
  useEffect(() => {
    const back = (e: Event) => {
      if (document.querySelector('[data-modal]:not([data-modal-closing])')) return;
      e.preventDefault(); leave();
    };
    const key = (e: KeyboardEvent) => {
      if (captureEscape && e.key === 'Escape' && !e.defaultPrevented) back(e);
    };
    window.addEventListener('khl-back', back);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('khl-back', back); window.removeEventListener('keydown', key); };
  });
  return <>
    {visible && <div className="fixed z-[45] bottom-[max(.5rem,env(safe-area-inset-bottom))] right-[max(.5rem,env(safe-area-inset-right))] flex gap-2 bg-panel/95 rounded border border-line p-1" data-match-navigation>
      {!started && onBack && <Button size="sm" onClick={onBack} data-match-back>← Выбор режима и формы</Button>}
      <Button size="sm" onClick={leave} data-match-exit>В меню</Button>
    </div>}
    <Modal open={confirm} onClose={() => setConfirm(false)} title="Выйти из матча?" width="max-w-md">
      <p className="text-sm">Текущий прогресс матча будет потерян. Результат не запишется, день не изменится — матч можно будет начать заново.</p>
      <div className="flex gap-2 justify-end mt-4">
        <Button onClick={() => setConfirm(false)} data-match-stay>Остаться</Button>
        <Button variant="danger" onClick={onCancel} data-match-exit-confirm>Выйти без результата</Button>
      </div>
    </Modal>
  </>;
}
