import type { RunTone } from '../../runs';

/** German texts: runs. Every key needs its English twin in ../en/runs.ts. */
export const runs = {
  status: {
    in_progress: 'Läuft',
    queued: 'Eingereiht',
    waiting: 'Wartet',
    success: 'Erfolgreich',
    failure: 'Fehlgeschlagen',
    cancelled: 'Abgebrochen',
    stuck: 'Hängt',
  },
  /** A repository row with several open runs: „2 aktiv“. */
  active: (n: number) => `${n} aktiv`,
  /** Run strip summary, e.g. „Letzte 8 Runs: 6 erfolgreich, 1 läuft“. */
  strip: {
    none: 'Noch keine Runs',
    last: (word: string) => `Letzter Run: ${word}`,
    lastN: (n: number, parts: string) => `Letzte ${n} Runs: ${parts}`,
    /** Singular and plural word per tone, in the order the summary names them. */
    tones: {
      ok: ['erfolgreich', 'erfolgreich'],
      fail: ['fehlgeschlagen', 'fehlgeschlagen'],
      cancel: ['abgebrochen', 'abgebrochen'],
      run: ['läuft', 'laufen'],
      wait: ['wartet', 'warten'],
      queue: ['eingereiht', 'eingereiht'],
      stuck: ['hängt', 'hängen'],
    } as Record<RunTone, [one: string, many: string]>,
  },
  activity: {
    filters: 'Aktivitätsfilter',
    all: 'Alle',
    active: 'Aktiv',
    failed: 'Fehlgeschlagen',
    recent: 'Abgeschlossen',
    now: 'Jetzt',
    done: 'Abgeschlossen',
    note: 'Hinweis zum Verlauf',
    noteLive: 'Offene Runs werden automatisch aktualisiert.',
    noteLimit: (n: number) =>
      `Bis zu ${n} abgeschlossene Runs bleiben im Verlauf.`,
    noMatches: 'Keine passenden Runs',
    quiet: 'Hier ist gerade Ruhe',
    noneForFilter: 'Für diesen Filter gibt es keine Runs.',
    showAll: 'Alle anzeigen',
  },
  /**
   * How long a workflow usually runs: tooltip, end of a row's name, fact;
   * when a running one should end by it: tooltip, fact; and by how much it
   * exceeds it: tooltip, fact.
   */
  usual: {
    title: (time: string) => `Meist ${time}`,
    spoken: (time: string) => `meist ${time}`,
    fact: 'Übliche Dauer',
    end: (time: string) => `Fertig gegen ${time}`,
    endFact: 'Fertig gegen',
    over: (time: string) => `${time} länger als üblich`,
    overFact: 'Länger als üblich',
  },
  cancel: {
    run: 'Run abbrechen',
    pending: 'Wird abgebrochen',
    pendingTitle: 'Wird abgebrochen …',
    confirmTitle: 'Zum Abbrechen erneut klicken',
    armed: 'Abbrechen?',
    armedLong: 'Wirklich abbrechen?',
    label: (run: string) => `${run} abbrechen`,
    armedLabel: (run: string) => `${run} wirklich abbrechen?`,
    pendingLabel: (run: string) => `${run} wird abgebrochen`,
  },
  row: {
    since: (elapsed: string) => `seit ${elapsed}`,
    account: 'Konto',
    updated: 'Aktualisiert',
    /** Tooltip on a stuck run's status: why it stays and what to do. */
    stuckHint:
      'Seit über 24 h eingereiht – GitHub startet den Run nicht und nimmt keinen Abbruch an. Auf GitHub löschen.',
    open: 'Auf GitHub öffnen',
    copy: 'Link kopieren',
    noLinkDemo: 'Demo-Runs haben keinen GitHub-Link',
    noLink: 'Für diesen Run gibt es keinen gültigen GitHub-Link',
    copyFailed:
      'Link konnte nicht kopiert werden. Öffne den Run auf GitHub und kopiere ihn dort.',
  },
};
