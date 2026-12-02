import { useEffect, useRef, useState, type ReactNode } from 'react';
import { applyUpdate, buildLabel, checkUpdateStatus, currentBuild, dismissUpdate, type UpdateCheckResult } from '../update';
import { GAME_NAME_EN } from '../brand';
import './startupGate.css';

const TIPS = [
  ['Хоккей начинается с решения', 'Снайперу нужен пас, силовику — место на пятаке. Ищите сочетания, а не только высокий рейтинг.'],
  ['У каждого плана есть цена', 'Высокий прессинг давит на первый пас, но оставляет пространство за спиной. Держите запасной план.'],
  ['Свежая смена решает', 'Усталость влияет не только на скорость: затянувшаяся смена ухудшает реакцию и точность передач.'],
  ['Счёт — не вся история', 'После матча посмотрите на качество моментов. Хорошая игра без гола — ещё не повод ломать звено.'],
  ['Готовьтесь к сопернику', 'Доклад о ближайшем сопернике доступен на главной. При недостатке данных лучше не спешить с выводами.'],
];

// One request per page launch, including React StrictMode's effect replay.
let launchCheck: Promise<UpdateCheckResult> | null = null;
function checkLaunch(): Promise<UpdateCheckResult> {
  if (!launchCheck) launchCheck = new Promise(resolve => {
    // Bounds the whole check, including a native bridge that may never answer.
    const timer = window.setTimeout(() => resolve({ status: 'unavailable', info: null }), 6000);
    void checkUpdateStatus().then(result => { clearTimeout(timer); resolve(result); }, () => {
      clearTimeout(timer); resolve({ status: 'unavailable', info: null });
    });
  });
  return launchCheck;
}

/** The game is not mounted until the version check or the player's explicit skip completes. */
export function StartupGate({ children }: { children: ReactNode }) {
  const [entered, setEntered] = useState(false);
  const [result, setResult] = useState<UpdateCheckResult | null>(null);
  const [tip, setTip] = useState(0);
  const [download, setDownload] = useState(false);
  const [error, setError] = useState('');
  const skip = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let alive = true;
    const minimum = new Promise<void>(resolve => setTimeout(resolve, 1400));
    void Promise.all([checkLaunch(), minimum]).then(([r]) => { if (alive) setResult(r); });
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (!result || result.info) return;
    // Give offline/current status a brief readable finish, then enter automatically.
    const timer = window.setTimeout(() => setEntered(true), 650);
    return () => clearTimeout(timer);
  }, [result]);
  useEffect(() => {
    if (entered) return;
    const timer = window.setInterval(() => setTip(t => (t + 1) % TIPS.length), 4500);
    return () => clearInterval(timer);
  }, [entered]);
  useEffect(() => { if (result?.info) skip.current?.focus(); }, [result]);
  if (entered) return <>{children}</>;
  const info = result?.info, current = currentBuild();
  const enter = () => { if (info) dismissUpdate(info); setEntered(true); };
  return <main className="launch-screen" data-startup-screen>
    <div className="launch-glow" aria-hidden="true" />
    <section inert={!!info} aria-hidden={info ? true : undefined} className="launch-content" aria-label="Запуск игры">
      <div className="launch-topline"><span className="launch-live-dot" /> НОВЫЙ СЕЗОН НАЧИНАЕТСЯ ЗДЕСЬ</div>
      <h1>ХОККЕЙНЫЙ<br /><span>СИМУЛЯТОР МЕНЕДЖЕРА</span></h1>
      <p className="launch-english">{GAME_NAME_EN}</p>
      <div className="launch-rink" aria-hidden="true">
        <svg viewBox="0 0 600 260" fill="none">
          <rect x="12" y="12" width="576" height="236" rx="72" stroke="currentColor" strokeWidth="2" />
          <path d="M300 12v236" stroke="#e65360" strokeWidth="3" /><path d="M202 12v236M398 12v236" stroke="#559ce1" strokeWidth="4" />
          <circle cx="300" cy="130" r="36" stroke="#e65360" strokeWidth="2" />
          <path d="M68 30v200M532 30v200" stroke="#e65360" />
          {[112, 488].flatMap(x => [76, 184].map(y => <g key={`${x}/${y}`}><circle cx={x} cy={y} r="27" stroke="#e65360" /><circle cx={x} cy={y} r="3" fill="#e65360" /></g>))}
          <path d="M105 184 Q242 210 300 130 T494 76" stroke="#8fd8f0" strokeWidth="2" strokeDasharray="5 8" className="launch-pass" />
          <circle cx="105" cy="184" r="9" fill="#8fd8f0" /><circle cx="300" cy="130" r="9" fill="#8fd8f0" /><circle cx="494" cy="76" r="9" fill="#e65360" />
          <circle r="6" fill="white" className="launch-puck" />
        </svg>
        <span className="launch-rink-label">ВИДЕТЬ ПЛОЩАДКУ. УПРАВЛЯТЬ ИГРОЙ.</span>
      </div>
      <div className="launch-status" role="status" aria-live="polite" data-startup-status>
        <span>{!result ? 'Проверяем версию игры…' : info ? 'Новая версия готова к выходу на лёд' : result.status === 'current' ? 'Версия актуальна · выходим на лёд' : 'Не удалось проверить версию · запускаем игру'}</span>
        <span className={`launch-track ${result ? 'launch-track-done' : ''}`} aria-hidden="true"><i /></span>
      </div>
      <div className="launch-tip"><span>ЗАМЕТКА ТРЕНЕРА · {String(tip + 1).padStart(2, '0')}</span><h2>{TIPS[tip][0]}</h2><p>{TIPS[tip][1]}</p>
        <button type="button" disabled={!!info} onClick={() => setTip(t => (t + 1) % TIPS.length)}>Другой совет →</button>
      </div>
      <footer>{current ? buildLabel(current) : 'Подготовка игры'}<span>Ваш следующий матч — новая история</span></footer>
    </section>
    {info && <div className="launch-modal-backdrop">
      <section className="launch-update" role="dialog" aria-modal="true" aria-labelledby="launch-update-title" aria-describedby="launch-update-description" data-startup-update
        onKeyDown={e => {
          if (e.key === 'Escape') { e.preventDefault(); enter(); }
          if (e.key === 'Tab') {
            const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
            const first = buttons[0], last = buttons[buttons.length - 1];
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
          }
        }}>
        <div className="launch-update-kicker">ОБНОВЛЕНИЕ ИГРЫ</div>
        <h2 id="launch-update-title">Свежий лёд.<br />Новая версия.</h2>
        <p id="launch-update-description">Доступна более новая сборка игры. Обновитесь сейчас или продолжайте играть в установленную версию.</p>
        <dl><div><dt>Установлена</dt><dd>{buildLabel(info.current)}</dd></div><div><dt>Доступна</dt><dd>{buildLabel(info.latest)}</dd></div></dl>
        <p>{info.action === 'reload' ? 'Обновление перезагрузит страницу. Существующие карьеры останутся в хранилище этого браузера.' : info.platform === 'android' ? 'Скачайте APK и установите поверх приложения, не удаляя старую игру — так карьеры сохранятся.' : 'Скачайте новую версию и установите поверх старой. Не удаляйте данные игры, чтобы сохранить карьеры.'}</p>
        {download && <p role="status">Ссылка на загрузку открыта. После скачивания установите обновление или продолжите игру сейчас.</p>}
        {error && <p role="alert">{error}</p>}
        <div className="launch-update-actions">
          <button type="button" className="launch-primary" onClick={() => {
            try { applyUpdate(info); if (info.action === 'download') setDownload(true); }
            catch { setError('Не удалось открыть обновление. Можно пропустить его и запустить игру.'); }
          }}>{info.action === 'reload' ? 'Обновить игру' : download ? 'Открыть загрузку ещё раз' : 'Скачать обновление'}</button>
          <button type="button" ref={skip} onClick={enter}>Пропустить обновление</button>
        </div>
        <small>Обновление необязательное. Пропуск сразу откроет игру.</small>
      </section>
    </div>}
  </main>;
}
